/**
 * Pure WebCrypto RFC 8291 (aes128gcm) + RFC 8292 (VAPID ES256) Web Push sender for Desktop Sidecar.
 * Allows Desktop Console to send real test pushes directly via R2 `pwa/push-subscriptions.json`
 * without needing a mobile session cookie.
 */

import crypto from "node:crypto";
import type { ObjectStorageAdapter } from "./object-storage.js";
import type { PwaRuntimeConfig, PwaWebPushPrivateKeyJwk } from "./pwa-config.js";

const webcrypto = crypto.webcrypto;
const encoder = new TextEncoder();

export const PUSH_SUBSCRIPTIONS_REL_KEY = "pwa/push-subscriptions.json";

export interface DesktopStoredPushSubscription {
  id: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  deviceLabel?: string;
  personaId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface DesktopPushTestSummary {
  ok: boolean;
  total: number;
  delivered: number;
  removedGone: number;
  error?: string;
  results: Array<{
    subscriptionId: string;
    endpointOrigin: string;
    ok: boolean;
    status: number;
    gone: boolean;
    error?: string;
  }>;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function base64UrlToBytes(input: string): Uint8Array {
  return new Uint8Array(Buffer.from(input.trim(), "base64url"));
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
  const key = await webcrypto.subtle.importKey(
    "raw",
    toArrayBuffer(keyBytes),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await webcrypto.subtle.sign("HMAC", key, toArrayBuffer(data));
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

async function buildVapidHeader(options: {
  endpoint: string;
  subject: string;
  vapidPublicKey: string;
  vapidPrivateKeyJwk: PwaWebPushPrivateKeyJwk;
}): Promise<string> {
  const origin = new URL(options.endpoint).origin;
  const nowSec = Math.floor(Date.now() / 1000);
  const headerB64 = bytesToBase64Url(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const safeSubject =
    options.subject && !/@localhost$/i.test(options.subject)
      ? options.subject
      : "mailto:notifications@cloudsoul.app";
  const payloadB64 = bytesToBase64Url(
    encoder.encode(
      JSON.stringify({
        aud: origin,
        exp: nowSec + 12 * 3600,
        sub: safeSubject
      })
    )
  );
  const signingInput = `${headerB64}.${payloadB64}`;
  const privateKey = await webcrypto.subtle.importKey(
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
    await webcrypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      toArrayBuffer(encoder.encode(signingInput))
    )
  );
  return `vapid t=${signingInput}.${bytesToBase64Url(sig)}, k=${options.vapidPublicKey}`;
}

async function encryptPayload(
  keys: { p256dh: string; auth: string },
  plaintextBytes: Uint8Array
): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlToBytes(keys.p256dh);
  const authSecret = base64UrlToBytes(keys.auth);
  if (uaPublicBytes.byteLength !== 65 || uaPublicBytes[0] !== 0x04 || authSecret.byteLength !== 16) {
    throw new Error("订阅加密密钥格式无效");
  }
  const uaPublicKey = await webcrypto.subtle.importKey(
    "raw",
    toArrayBuffer(uaPublicBytes),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const asKeyPair = await webcrypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  );
  const asPublicBytes = new Uint8Array(await webcrypto.subtle.exportKey("raw", asKeyPair.publicKey));
  const ecdhSecret = new Uint8Array(
    await webcrypto.subtle.deriveBits(
      { name: "ECDH", public: uaPublicKey },
      asKeyPair.privateKey,
      256
    )
  );
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(encoder.encode("WebPush: info\0"), uaPublicBytes, asPublicBytes);
  const ikm = await hkdfExpandSingle(prkKey, keyInfo, 32);
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const prk = await hmacSha256(salt, ikm);
  const cek = await hkdfExpandSingle(prk, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdfExpandSingle(prk, encoder.encode("Content-Encoding: nonce\0"), 12);
  const aesKey = await webcrypto.subtle.importKey(
    "raw",
    toArrayBuffer(cek),
    { name: "AES-GCM" },
    false,
    ["encrypt"]
  );
  const ciphertext = new Uint8Array(
    await webcrypto.subtle.encrypt(
      { name: "AES-GCM", iv: toArrayBuffer(nonce), tagLength: 128 },
      aesKey,
      toArrayBuffer(concatBytes(plaintextBytes, new Uint8Array([0x02])))
    )
  );
  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublicBytes.byteLength;
  header.set(asPublicBytes, 21);
  return concatBytes(header, ciphertext);
}

export async function listDesktopPushSubscriptions(
  storage: ObjectStorageAdapter
): Promise<DesktopStoredPushSubscription[]> {
  const data = await storage.getObject(PUSH_SUBSCRIPTIONS_REL_KEY);
  if (!data) return [];
  try {
    const parsed = JSON.parse(data.body.toString("utf8")) as { subscriptions?: unknown };
    const rawList = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.subscriptions)
        ? parsed.subscriptions
        : [];
    return rawList.filter((item): item is DesktopStoredPushSubscription => {
      if (!item || typeof item !== "object") return false;
      const r = item as Record<string, unknown>;
      const k = r.keys as Record<string, unknown> | undefined;
      return (
        typeof r.id === "string" &&
        typeof r.endpoint === "string" &&
        typeof k?.p256dh === "string" &&
        typeof k?.auth === "string"
      );
    });
  } catch {
    return [];
  }
}

export async function sendDesktopTestWebPush(
  storage: ObjectStorageAdapter,
  config: PwaRuntimeConfig,
  payload: { title: string; body: string; url?: string; personaId?: string },
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<DesktopPushTestSummary> {
  const wp = config.webPush;
  if (!wp?.vapidPublicKey || !wp.vapidPrivateKeyJwk) {
    return {
      ok: false,
      total: 0,
      delivered: 0,
      removedGone: 0,
      error: "尚未生成 VAPID 推送密钥对，请先点击「生成 VAPID 密钥对」。",
      results: []
    };
  }
  const subs = await listDesktopPushSubscriptions(storage);
  if (subs.length === 0) {
    return {
      ok: false,
      total: 0,
      delivered: 0,
      removedGone: 0,
      error: "当前还没有已订阅推送的手机设备。请先在手机独立 PWA 的「我的」页开启主动消息推送。",
      results: []
    };
  }

  const notifBody = encoder.encode(
    JSON.stringify({
      title: payload.title,
      body: payload.body,
      url: payload.url || (payload.personaId ? `/?personaId=${encodeURIComponent(payload.personaId)}` : "/"),
      personaId: payload.personaId,
      tag: "cloudsoul-test",
      icon: "/icons/icon-192.png",
      ts: new Date().toISOString(),
      kind: "test"
    })
  );

  const results = await Promise.all(
    subs.map(async (sub) => {
      let origin = "";
      try {
        origin = new URL(sub.endpoint).origin;
        const encrypted = await encryptPayload(sub.keys, notifBody);
        const authorization = await buildVapidHeader({
          endpoint: sub.endpoint,
          subject: wp.subject || "mailto:cloudsoul@localhost",
          vapidPublicKey: wp.vapidPublicKey,
          vapidPrivateKeyJwk: wp.vapidPrivateKeyJwk!
        });
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12_000);
        try {
          const resp = await fetchImpl(sub.endpoint, {
            method: "POST",
            headers: {
              "content-type": "application/octet-stream",
              "content-encoding": "aes128gcm",
              ttl: "3600",
              urgency: "high",
              authorization
            },
            body: toArrayBuffer(encrypted),
            signal: controller.signal
          });
          const gone = resp.status === 404 || resp.status === 410;
          if (resp.ok || resp.status === 201 || resp.status === 202) {
            return { subscriptionId: sub.id, endpointOrigin: origin, ok: true, status: resp.status, gone: false };
          }
          const txt = (await resp.text().catch(() => "")).trim().slice(0, 140);
          return {
            subscriptionId: sub.id,
            endpointOrigin: origin,
            ok: false,
            status: resp.status,
            gone,
            error: `HTTP ${resp.status}${txt ? `：${txt}` : ""}`
          };
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        return {
          subscriptionId: sub.id,
          endpointOrigin: origin,
          ok: false,
          status: 0,
          gone: false,
          error: err instanceof Error ? err.message : String(err)
        };
      }
    })
  );

  const goneIds = new Set(results.filter((r) => r.gone).map((r) => r.subscriptionId));
  if (goneIds.size > 0) {
    const remaining = subs.filter((s) => !goneIds.has(s.id));
    await storage.putObject(
      PUSH_SUBSCRIPTIONS_REL_KEY,
      JSON.stringify({ schemaVersion: 1, subscriptions: remaining, updatedAt: new Date().toISOString() }, null, 2),
      "application/json; charset=utf-8"
    );
  }
  const delivered = results.filter((r) => r.ok).length;
  return {
    ok: delivered > 0,
    total: subs.length,
    delivered,
    removedGone: goneIds.size,
    ...(delivered === 0 ? { error: results[0]?.error || "推送未成功送达" } : {}),
    results
  };
}
