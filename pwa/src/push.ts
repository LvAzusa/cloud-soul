import { buildPushPayload, selectPushTargets, sameSubscription } from "../../src/types.ts";
/**
 * Pure Web Crypto Web Push engine (RFC 8291 aes128gcm + RFC 8292 VAPID ES256)
 * plus R2 subscription/state management and proactive push gating.
 *
 * Zero Node-only dependencies — runs identically on Cloudflare Workers and Node 22+.
 */

import {
  normalizePrefix,
  isRuntimeConfigCurrent,
  resolveExpressionConfig,
  resolveWebPushConfig,
  type PwaRuntimeConfig,
  type PwaWebPushPrivateKeyJwk
} from "./config.ts";
import { casWriteObject, loadPersonaCard, formatDateAtOffset } from "./vault.ts";

export const PUSH_SUBSCRIPTIONS_REL_KEY = "pwa/push-subscriptions.json";
export const PUSH_STATE_REL_KEY = "pwa/push-state.json";
const MAX_STORED_SUBSCRIPTIONS = 20;

export interface PushSubscriptionKeys {
  p256dh: string;
  auth: string;
}

export interface StoredPushSubscription {
  id: string;
  endpoint: string;
  keys: PushSubscriptionKeys;
  deviceLabel?: string;
  userAgent?: string;
  personaId?: string;
  personaIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PushDeliveryState {
  dateKey: string;
  sentToday: number;
  byPersona?: Record<string, { sentToday: number; lastPushAt?: string }>;
  lastPushAt?: string;
  lastPersonaId?: string;
  lastSessionId?: string;
  lastPreview?: string;
  lastError?: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  url: string;
  personaId?: string;
  sessionId?: string;
  tag?: string;
  icon?: string;
  badge?: string;
  ts?: string;
  kind?: "proactive" | "test";
}

export interface PushSendResult {
  subscriptionId: string;
  endpointOrigin: string;
  ok: boolean;
  status: number;
  gone: boolean;
  error?: string;
}

export interface PushBroadcastSummary {
  needsRebind: number;
  total: number;
  delivered: number;
  removedGone: number;
  results: PushSendResult[];
}

export class PushError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = "PUSH_ERROR") {
    super(message);
    this.name = "PushError";
    this.status = status;
    this.code = code;
  }
}

const encoder = new TextEncoder();

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToBytes(input: string): Uint8Array {
  const clean = input.trim().replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length === 0) {
    throw new PushError("无效的 Base64URL 密钥数据", 400, "INVALID_BASE64URL");
  }
  const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.byteLength;
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(keyBytes),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, toArrayBuffer(data));
  return new Uint8Array(sig);
}

async function hkdfExpandSingle(
  prk: Uint8Array,
  info: Uint8Array,
  length: number
): Promise<Uint8Array> {
  const block = await hmacSha256(prk, concatBytes(info, new Uint8Array([1])));
  return block.subarray(0, length);
}

/**
 * Create RFC 8292 VAPID Authorization header (`vapid t=<jwt>, k=<pubKey>`).
 */
export async function buildVapidAuthHeader(options: {
  endpoint: string;
  subject: string;
  vapidPublicKey: string;
  vapidPrivateKeyJwk: PwaWebPushPrivateKeyJwk;
  expirationSeconds?: number;
  nowMs?: number;
}): Promise<{ authorization: string; jwt: string }> {
  let origin: string;
  try {
    const parsed = new URL(options.endpoint);
    if (parsed.protocol !== "https:") {
      throw new PushError("推送端点必须是 HTTPS URL", 400, "INVALID_ENDPOINT");
    }
    origin = parsed.origin;
  } catch (err) {
    if (err instanceof PushError) throw err;
    throw new PushError("无效的推送端点 URL", 400, "INVALID_ENDPOINT");
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const ttl = Math.max(60, Math.min(20 * 3600, options.expirationSeconds ?? 12 * 3600));
  const headerB64 = bytesToBase64Url(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const safeSubject =
    options.subject && !/@localhost$/i.test(options.subject)
      ? options.subject
      : "mailto:notifications@cloudsoul.app";
  const payloadB64 = bytesToBase64Url(
    encoder.encode(
      JSON.stringify({
        aud: origin,
        exp: nowSec + ttl,
        sub: safeSubject
      })
    )
  );
  const signingInput = `${headerB64}.${payloadB64}`;

  const privateKey = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: options.vapidPrivateKeyJwk.x,
      y: options.vapidPrivateKeyJwk.y,
      d: options.vapidPrivateKeyJwk.d,
      ext: true
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      toArrayBuffer(encoder.encode(signingInput))
    )
  );
  const jwt = `${signingInput}.${bytesToBase64Url(sig)}`;
  return {
    authorization: `vapid t=${jwt}, k=${options.vapidPublicKey}`,
    jwt
  };
}

/**
 * Encrypt a Web Push payload per RFC 8291 (`aes128gcm` content encoding).
 */
export async function encryptWebPushPayload(
  keys: PushSubscriptionKeys,
  plaintextBytes: Uint8Array,
  options?: { salt?: Uint8Array }
): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlToBytes(keys.p256dh);
  const authSecret = base64UrlToBytes(keys.auth);
  if (uaPublicBytes.byteLength !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new PushError("无效的订阅 p256dh 公钥", 400, "INVALID_P256DH");
  }
  if (authSecret.byteLength !== 16) {
    throw new PushError("无效的订阅 auth 密钥", 400, "INVALID_AUTH");
  }

  const uaPublicKey = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(uaPublicBytes),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const asKeyPair = (await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  )) as CryptoKeyPair;
  const asPublicBytes = new Uint8Array(
    (await crypto.subtle.exportKey("raw", asKeyPair.publicKey)) as ArrayBuffer
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaPublicKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      asKeyPair.privateKey,
      256
    )
  );

  // RFC 8291 Section 3.3: IKM derivation
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(
    encoder.encode("WebPush: info\0"),
    uaPublicBytes,
    asPublicBytes
  );
  const ikm = await hkdfExpandSingle(prkKey, keyInfo, 32);

  // RFC 8188 content encryption key & nonce
  const salt = options?.salt && options.salt.byteLength === 16
    ? options.salt
    : crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmacSha256(salt, ikm);
  const cek = await hkdfExpandSingle(prk, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdfExpandSingle(prk, encoder.encode("Content-Encoding: nonce\0"), 12);

  const aesKey = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(cek),
    { name: "AES-GCM" },
    false,
    ["encrypt"]
  );
  // Single final record delimiter = 0x02 (RFC 8188 Section 2)
  const paddedPlaintext = concatBytes(plaintextBytes, new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: toArrayBuffer(nonce), tagLength: 128 },
      aesKey,
      toArrayBuffer(paddedPlaintext)
    )
  );

  const rs = 4096;
  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, rs, false);
  header[20] = asPublicBytes.byteLength;
  header.set(asPublicBytes, 21);

  return concatBytes(header, ciphertext);
}

/**
 * Send one encrypted Web Push notification to a single subscription endpoint.
 */
export async function sendWebPushNotification(
  subscription: StoredPushSubscription,
  payload: PushNotificationPayload,
  vapid: {
    subject: string;
    vapidPublicKey: string;
    vapidPrivateKeyJwk: PwaWebPushPrivateKeyJwk;
  },
  options?: {
    ttlSeconds?: number;
    urgency?: "very-low" | "low" | "normal" | "high";
    fetchImpl?: typeof fetch;
    nowMs?: number;
  }
): Promise<PushSendResult> {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  let origin = "";
  try {
    origin = new URL(subscription.endpoint).origin;
  } catch {
    return {
      subscriptionId: subscription.id,
      endpointOrigin: "",
      ok: false,
      status: 0,
      gone: true,
      error: "无效的订阅地址"
    };
  }

  try {
    const bodyBytes = await encryptWebPushPayload(
      subscription.keys,
      encoder.encode(JSON.stringify(payload))
    );
    const { authorization } = await buildVapidAuthHeader({
      endpoint: subscription.endpoint,
      subject: vapid.subject,
      vapidPublicKey: vapid.vapidPublicKey,
      vapidPrivateKeyJwk: vapid.vapidPrivateKeyJwk,
      nowMs: options?.nowMs
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      const resp = await fetchImpl(subscription.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream",
          "content-encoding": "aes128gcm",
          ttl: String(options?.ttlSeconds ?? 86400),
          urgency: options?.urgency ?? "normal",
          authorization
        },
        body: toArrayBuffer(bodyBytes),
        signal: controller.signal
      });
      const gone = resp.status === 404 || resp.status === 410;
      if (resp.ok || resp.status === 201 || resp.status === 202) {
        return {
          subscriptionId: subscription.id,
          endpointOrigin: origin,
          ok: true,
          status: resp.status,
          gone: false
        };
      }
      const errText = (await resp.text().catch(() => "")).trim().slice(0, 180);
      return {
        subscriptionId: subscription.id,
        endpointOrigin: origin,
        ok: false,
        status: resp.status,
        gone,
        error: `HTTP ${resp.status}${errText ? `：${errText}` : ""}`
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      subscriptionId: subscription.id,
      endpointOrigin: origin,
      ok: false,
      status: 0,
      gone: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

// ---------------------------------------------------------------------------
// R2 Subscription & State Storage
// ---------------------------------------------------------------------------

function pushSubscriptionsKey(prefix?: string): string {
  return `${normalizePrefix(prefix)}/${PUSH_SUBSCRIPTIONS_REL_KEY}`;
}

function pushStateKey(prefix?: string): string {
  return `${normalizePrefix(prefix)}/${PUSH_STATE_REL_KEY}`;
}

export async function subscriptionIdForEndpoint(endpoint: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", toArrayBuffer(encoder.encode(endpoint))));
  return Array.from(hash.subarray(0, 8))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function validatePushSubscriptionInput(raw: unknown): {
  endpoint: string;
  keys: PushSubscriptionKeys;
  deviceLabel?: string;
  personaId?: string;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new PushError("订阅数据格式无效", 400, "INVALID_SUBSCRIPTION");
  }
  const obj = raw as Record<string, unknown>;
  const sub =
    obj.subscription && typeof obj.subscription === "object"
      ? (obj.subscription as Record<string, unknown>)
      : obj;
  const endpoint = typeof sub.endpoint === "string" ? sub.endpoint.trim() : "";
  if (!endpoint || endpoint.length > 2048) {
    throw new PushError("推送端点无效", 400, "INVALID_ENDPOINT");
  }
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new PushError("推送端点 URL 格式无效", 400, "INVALID_ENDPOINT");
  }
  if (parsed.protocol !== "https:" || !parsed.hostname) {
    throw new PushError("推送端点必须是 HTTPS URL", 400, "INVALID_ENDPOINT");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".local")
  ) {
    throw new PushError("不允许本地回环地址作为推送端点", 400, "INVALID_ENDPOINT");
  }

  const keysObj =
    sub.keys && typeof sub.keys === "object" && !Array.isArray(sub.keys)
      ? (sub.keys as Record<string, unknown>)
      : null;
  const p256dh = typeof keysObj?.p256dh === "string" ? keysObj.p256dh.trim() : "";
  const auth = typeof keysObj?.auth === "string" ? keysObj.auth.trim() : "";
  const pubBytes = base64UrlToBytes(p256dh);
  const authBytes = base64UrlToBytes(auth);
  if (pubBytes.byteLength !== 65 || pubBytes[0] !== 0x04) {
    throw new PushError("订阅 p256dh 密钥长度无效", 400, "INVALID_P256DH");
  }
  if (authBytes.byteLength !== 16) {
    throw new PushError("订阅 auth 密钥长度无效", 400, "INVALID_AUTH");
  }

  const deviceLabel =
    typeof obj.deviceLabel === "string" ? obj.deviceLabel.trim().slice(0, 80) : undefined;
  const personaId =
    typeof obj.personaId === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(obj.personaId.trim())
      ? obj.personaId.trim()
      : undefined;

  return {
    endpoint,
    keys: { p256dh, auth },
    ...(deviceLabel ? { deviceLabel } : {}),
    ...(personaId ? { personaId } : {})
  };
}

export async function listPushSubscriptions(
  bucket: R2Bucket,
  prefix?: string
): Promise<StoredPushSubscription[]> {
  const obj = await bucket.get(pushSubscriptionsKey(prefix));
  if (!obj) return [];
  try {
    const parsed = (await obj.json()) as unknown;
    const rawList = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { subscriptions?: unknown }).subscriptions)
        ? (parsed as { subscriptions: unknown[] }).subscriptions
        : [];
    const out: StoredPushSubscription[] = [];
    for (const item of rawList) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const endpoint = typeof r.endpoint === "string" ? r.endpoint.trim() : "";
      const keys = r.keys as Record<string, unknown> | undefined;
      const p256dh = typeof keys?.p256dh === "string" ? keys.p256dh.trim() : "";
      const auth = typeof keys?.auth === "string" ? keys.auth.trim() : "";
      const id = typeof r.id === "string" && r.id.trim() ? r.id.trim() : "";
      if (!endpoint || !p256dh || !auth || !id) continue;
      out.push({
        id,
        endpoint,
        keys: { p256dh, auth },
        ...(typeof r.deviceLabel === "string" && r.deviceLabel ? { deviceLabel: r.deviceLabel } : {}),
        ...(typeof r.userAgent === "string" && r.userAgent ? { userAgent: r.userAgent } : {}),
        ...(typeof r.personaId === "string" && r.personaId ? { personaId: r.personaId } : {}),
        ...(Array.isArray(r.personaIds) ? { personaIds: r.personaIds.filter((id): id is string =>
          typeof id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id)) } : {}),
        createdAt: typeof r.createdAt === "string" ? r.createdAt : new Date().toISOString(),
        updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : ""
      });
    }
    return out;
  } catch {
    return [];
  }
}

function mutateSubscriptions<T>(
  bucket: R2Bucket,
  prefix: string | undefined,
  mutate: (current: StoredPushSubscription[]) => { subscriptions: StoredPushSubscription[]; result: T }
): Promise<T> {
  return casWriteObject(bucket, pushSubscriptionsKey(prefix), (text) => {
    const data = text === null ? [] : JSON.parse(text);
    const current = Array.isArray(data) ? data : data?.subscriptions;
    if (!Array.isArray(current)) throw new PushError("订阅数据无效，已停止写入");
    const { subscriptions, result } = mutate(current);
    return {
      body: JSON.stringify({ schemaVersion: 1, subscriptions, updatedAt: new Date().toISOString() }),
      result
    };
  }, { contentType: "application/json; charset=utf-8" });
}

export async function upsertPushSubscription(
  bucket: R2Bucket,
  prefix: string | undefined,
  input: {
    endpoint: string;
    keys: PushSubscriptionKeys;
    deviceLabel?: string;
    userAgent?: string;
    personaId?: string;
    personaIds?: string[];
  }
): Promise<{ subscription: StoredPushSubscription; total: number }> {
  const id = await subscriptionIdForEndpoint(input.endpoint);
  const now = new Date().toISOString();
  return mutateSubscriptions(bucket, prefix, (existing) => {
    const prev = existing.find((item) => item.id === id || item.endpoint === input.endpoint);
    const record: StoredPushSubscription = {
      id,
      endpoint: input.endpoint,
      keys: input.keys,
      ...(input.deviceLabel ? { deviceLabel: input.deviceLabel } : prev?.deviceLabel ? { deviceLabel: prev.deviceLabel } : {}),
      ...(input.userAgent ? { userAgent: input.userAgent.slice(0, 180) } : prev?.userAgent ? { userAgent: prev.userAgent } : {}),
      ...(input.personaId ? { personaId: input.personaId } : prev?.personaId ? { personaId: prev.personaId } : {}),
      ...((input.personaIds?.length ?? 0) > 1 ? { personaIds: input.personaIds } : {}),
      createdAt: prev?.createdAt || now,
      updatedAt: now
    };
    const next = [record, ...existing.filter((item) => item.id !== id && item.endpoint !== input.endpoint)].slice(
      0,
      MAX_STORED_SUBSCRIPTIONS
    );
    return { subscriptions: next, result: { subscription: record, total: next.length } };
  });
}

export async function removePushSubscription(
  bucket: R2Bucket,
  prefix: string | undefined,
  endpointOrId: string
): Promise<{ removed: boolean; total: number }> {
  const clean = endpointOrId.trim();
  return mutateSubscriptions(bucket, prefix, (existing) => {
    const next = existing.filter((item) => item.endpoint !== clean && item.id !== clean);
    return { subscriptions: next, result: { removed: next.length !== existing.length, total: next.length } };
  });
}

export async function readPushDeliveryState(
  bucket: R2Bucket,
  prefix: string | undefined,
  timezoneOffsetMinutes: number,
  nowMs = Date.now()
): Promise<PushDeliveryState> {
  const today = formatDateAtOffset(nowMs, timezoneOffsetMinutes);
  const obj = await bucket.get(pushStateKey(prefix));
  if (!obj) {
    return { dateKey: today, sentToday: 0 };
  }
  try {
    const raw = (await obj.json()) as Record<string, unknown>;
    const storedDate = typeof raw.dateKey === "string" ? raw.dateKey : "";
    const sentToday =
      storedDate === today && typeof raw.sentToday === "number" && Number.isFinite(raw.sentToday)
        ? Math.max(0, Math.round(raw.sentToday))
        : 0;
    const byPersona: NonNullable<PushDeliveryState["byPersona"]> = {};
    if (raw.byPersona && typeof raw.byPersona === "object") {
      for (const [id, entry] of Object.entries(raw.byPersona)) {
        if (!entry || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id)) continue;
        byPersona[id] = {
          sentToday: storedDate === today && Number.isFinite(entry.sentToday) ? Math.max(0, entry.sentToday) : 0,
          ...(typeof entry.lastPushAt === "string" ? { lastPushAt: entry.lastPushAt } : {})
        };
      }
    } else if (typeof raw.lastPersonaId === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(raw.lastPersonaId)) {
      byPersona[raw.lastPersonaId] = { sentToday, lastPushAt: typeof raw.lastPushAt === "string" ? raw.lastPushAt : undefined };
    }
    return {
      dateKey: today,
      sentToday,
      byPersona,
      ...(typeof raw.lastPushAt === "string" && raw.lastPushAt ? { lastPushAt: raw.lastPushAt } : {}),
      ...(typeof raw.lastPersonaId === "string" && raw.lastPersonaId ? { lastPersonaId: raw.lastPersonaId } : {}),
      ...(typeof raw.lastSessionId === "string" && raw.lastSessionId ? { lastSessionId: raw.lastSessionId } : {}),
      ...(typeof raw.lastPreview === "string" && raw.lastPreview ? { lastPreview: raw.lastPreview } : {}),
      ...(typeof raw.lastError === "string" && raw.lastError ? { lastError: raw.lastError } : {})
    };
  } catch {
    return { dateKey: today, sentToday: 0 };
  }
}

export async function savePushDeliveryState(
  bucket: R2Bucket,
  prefix: string | undefined,
  state: PushDeliveryState
): Promise<void> {
  await bucket.put(pushStateKey(prefix), JSON.stringify(state, null, 2), {
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });
}

// ---------------------------------------------------------------------------
// Quiet Hours & Proactive Eligibility Gate
// ---------------------------------------------------------------------------

function parseHhmmMinutes(hhmm: string, fallbackMinutes: number): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) return fallbackMinutes;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Determine whether local clock at `nowMs` (shifted by `timezoneOffsetMinutes`) falls inside
 * `[startHhmm, endHhmm)`. Supports overnight windows such as `23:30` -> `08:30`.
 */
export function isWithinQuietHours(
  nowMs: number,
  timezoneOffsetMinutes: number,
  startHhmm: string,
  endHhmm: string
): boolean {
  const start = parseHhmmMinutes(startHhmm, 23 * 60 + 30);
  const end = parseHhmmMinutes(endHhmm, 8 * 60 + 30);
  if (start === end) return false;
  const local = new Date(nowMs + timezoneOffsetMinutes * 60_000);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (start < end) {
    return minutes >= start && minutes < end;
  }
  // Overnight quiet window (e.g. 23:30 to 08:30)
  return minutes >= start || minutes < end;
}

export interface ProactivePushGateResult {
  eligible: boolean;
  reason?: string;
}

export function evaluateProactivePushGate(params: {
  config: PwaRuntimeConfig;
  personaId?: string;
  subscriptionsCount: number;
  deliveryState: PushDeliveryState;
  lastActivityAtMs?: number | null;
  nowMs?: number;
}): ProactivePushGateResult {
  const nowMs = params.nowMs ?? Date.now();
  const webPush = resolveWebPushConfig(params.config);
  const expr = resolveExpressionConfig(params.config);

  if (!webPush.enabled) return { eligible: false, reason: "webPush_disabled" };
  if (!webPush.vapidPublicKey || !webPush.vapidPrivateKeyJwk) {
    return { eligible: false, reason: "vapid_unconfigured" };
  }
  if (params.subscriptionsCount <= 0) return { eligible: false, reason: "no_subscriptions" };
  if (expr.proactiveDailyCap <= 0) return { eligible: false, reason: "daily_cap_zero" };

  const today = formatDateAtOffset(nowMs, webPush.timezoneOffsetMinutes);
  const sentToday = params.deliveryState.dateKey === today ? params.deliveryState.sentToday : 0;
  if (sentToday >= expr.proactiveDailyCap) {
    return { eligible: false, reason: "daily_cap_reached" };
  }

  if (
    isWithinQuietHours(
      nowMs,
      webPush.timezoneOffsetMinutes,
      expr.quietHoursStart,
      expr.quietHoursEnd
    )
  ) {
    return { eligible: false, reason: "quiet_hours" };
  }

  const id = params.personaId;
  const role = id ? params.config.expression?.personas?.[id] : undefined;
  const stats = id ? params.deliveryState.byPersona?.[id] : undefined;
  const cooldownMs = webPush.cooldownMinutes * 60_000;
  const roleCooldown = Math.max(cooldownMs, (role?.cooldownMinutes ?? 0) * 60_000);
  if (role) {
    if (role.proactiveEnabled === false) return { eligible: false, reason: "persona_disabled" };
    const count = params.deliveryState.dateKey === today ? stats?.sentToday ?? 0 : 0;
    if (count >= (role.proactiveDailyCap ?? expr.proactiveDailyCap)) return { eligible: false, reason: "persona_daily_cap" };
    if (role.quietHoursStart && role.quietHoursEnd &&
        isWithinQuietHours(nowMs, webPush.timezoneOffsetMinutes, role.quietHoursStart, role.quietHoursEnd))
      return { eligible: false, reason: "persona_quiet_hours" };
    if (stats?.lastPushAt && nowMs - Date.parse(stats.lastPushAt) < roleCooldown)
      return { eligible: false, reason: "persona_cooldown" };
  }
  if (params.deliveryState.lastPushAt) {
    const lastPushMs = Date.parse(params.deliveryState.lastPushAt);
    if (Number.isFinite(lastPushMs) && nowMs - lastPushMs < cooldownMs) {
      return { eligible: false, reason: "push_cooldown" };
    }
  }
  if (typeof params.lastActivityAtMs === "number" && Number.isFinite(params.lastActivityAtMs)) {
    if (nowMs - params.lastActivityAtMs < roleCooldown) {
      return { eligible: false, reason: "recent_chat_cooldown" };
    }
  }

  return { eligible: true };
}

/**
 * Broadcast one payload to all subscriptions and prune any 404/410 gone devices from R2.
 */
export async function broadcastWebPush(
  bucket: R2Bucket,
  prefix: string | undefined,
  config: PwaRuntimeConfig,
  payload: PushNotificationPayload,
  options?: {
    urgency?: "very-low" | "low" | "normal" | "high";
    fetchImpl?: typeof fetch;
    nowMs?: number;
  }
): Promise<PushBroadcastSummary> {
  const webPush = resolveWebPushConfig(config);
  if (!webPush.vapidPublicKey || !webPush.vapidPrivateKeyJwk) {
    throw new PushError("请先在桌面端 CloudSoul 控制台生成并保存 VAPID 推送密钥对", 400, "VAPID_NOT_CONFIGURED");
  }
  const { targets: subscriptions, needsRebind } = selectPushTargets(await listPushSubscriptions(bucket, prefix), payload.personaId);
  if (!subscriptions.length || !payload.personaId || !(await loadPersonaCard(bucket, prefix, payload.personaId)) ||
      !await isRuntimeConfigCurrent(config)) {
    return { needsRebind, total: 0, delivered: 0, removedGone: 0, results: [] };
  }

  const results = await Promise.all(
    subscriptions.map((sub) =>
      sendWebPushNotification(
        sub,
        buildPushPayload(webPush.privacyMode, payload),
        {
          subject: webPush.subject,
          vapidPublicKey: webPush.vapidPublicKey,
          vapidPrivateKeyJwk: webPush.vapidPrivateKeyJwk!
        },
        options
      )
    )
  );

  const gone = subscriptions.filter((_, index) => results[index].gone);
  const removedGone = !gone.length ? 0 : await mutateSubscriptions(bucket, prefix, (current) => {
    const remaining = current.filter((s) => !gone.some((old) => sameSubscription(old, { ...s, updatedAt: s.updatedAt || "" })));
    return { subscriptions: remaining, result: current.length - remaining.length };
  });
  return {
    needsRebind,
    total: subscriptions.length,
    delivered: results.filter((r) => r.ok).length,
    removedGone,
    results
  };
}
