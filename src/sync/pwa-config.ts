import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  AssetRecord,
  MemoryItem,
  PersonaAutoMemoryConfig,
  PersonaCard,
  PersonaRelationship
} from "../types.js";
import type { VaultStore } from "../storage/vault-store.js";
import { createUlid } from "../utils/id.js";
import type { ObjectStorageAdapter } from "./object-storage.js";
import {
  DEFAULT_TTS_BASE_STYLE,
  buildLocalDirectedSpeech,
  type DirectedSpeechSegment
} from "./tts-emotion.js";

export const PWA_CONFIG_REL_KEY = "pwa/runtime-config.enc.json";
export const PWA_APPROVALS_PREFIX = "pwa/approvals/";

const PWA_CONFIG_KDF_PREFIX = "cloud-soul-pwa-config-v1:";
const PWA_PASSWORD_HASH_PREFIX = "cloud-soul-pwa-pw-v1:";
const PWA_ALGORITHM = "AES-256-GCM" as const;
const PWA_KDF = "SHA-256" as const;

export const PWA_APPROVAL_ACTIONS = [
  "memory.archive",
  "asset.archive",
  "asset.set_avatar",
  "persona.update",
  "persona.delete"
] as const;

export type PwaApprovalAction = (typeof PWA_APPROVAL_ACTIONS)[number];
export type PwaApprovalStatus = "pending" | "approved" | "rejected" | "cancelled";
export type PwaApprovalDecision = "approved" | "rejected";

export interface PwaLlmEndpoint {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  enabled: boolean;
}

export interface PwaRetryPolicy {
  requestTimeoutMs: number;
  retryCount: number;
  retryDelayMs: number;
  backoffMultiplier: number;
  retryStatusCodes: number[];
  cooldownMs: number;
}

export interface PwaAuthConfig {
  enabled: boolean;
  passwordSalt?: string;
  passwordHash?: string;
  authVersion: number;
}

export interface PwaFeaturesConfig {
  allowAutoMemoryCard: boolean;
  allowImageUpload: boolean;
  allowHandoffWrite: boolean;
}

export type PwaTtsProvider = "gemini-tts" | "openai-tts";
export type PwaTtsFallbackType = "none" | "gemini-tts" | "openai-tts";
export type PwaTtsEmotionMode = "local" | "llm" | "off";

export interface PwaTtsFallbackConfig {
  type: PwaTtsFallbackType;
  baseUrl?: string;
  apiKey?: string;
  voiceId?: string;
  model?: string;
}

export interface PwaTtsConfig {
  enabled: boolean;
  autoPlay: boolean;
  provider: PwaTtsProvider;
  baseUrl?: string;
  apiKey?: string;
  model: string;
  voiceId: string;
  baseStyle?: string;
  emotionMode: PwaTtsEmotionMode;
  fallback: PwaTtsFallbackConfig;
}

export interface PwaSttConfig {
  enabled: boolean;
  endpointId?: string;
}

export type PwaStageDirectionLevel = "concise" | "balanced" | "vivid";
export type PwaVoiceAutoMode = "manual" | "always" | "probability" | "emotional";
export type PwaAutoMemorySensitivity = "low" | "medium" | "high";

export interface PwaExpressionConfig {
  stickerProbability: number;
  voiceAutoMode: PwaVoiceAutoMode;
  voiceAutoProbability: number;
  stageDirectionLevel: PwaStageDirectionLevel;
  autoMemorySensitivity: PwaAutoMemorySensitivity;
  proactiveDailyCap: number;
  quietHoursStart: string;
  quietHoursEnd: string;
}

export interface PwaWebPushPrivateKeyJwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
  d: string;
}

export interface PwaWebPushConfig {
  enabled: boolean;
  subject: string;
  vapidPublicKey: string;
  vapidPrivateKeyJwk?: PwaWebPushPrivateKeyJwk;
  cooldownMinutes: number;
  timezoneOffsetMinutes: number;
  activePersonaId?: string;
}

export interface PwaRuntimeConfig {
  schemaVersion: 1;
  pwaUrl?: string;
  summaryEndpointId?: string;
  auth: PwaAuthConfig;
  llm: {
    primary: PwaLlmEndpoint;
    fallbacks: PwaLlmEndpoint[];
    retryPolicy: PwaRetryPolicy;
    allowClientModelSwitch: boolean;
  };
  features: PwaFeaturesConfig;
  tts?: PwaTtsConfig;
  stt?: PwaSttConfig;
  expression?: PwaExpressionConfig;
  webPush?: PwaWebPushConfig;
  updatedAt: string;
  updatedByDevice: string;
}

export interface PwaEncryptedConfigEnvelope {
  v: 1;
  alg: "AES-256-GCM";
  kdf: "SHA-256";
  salt: string;
  iv: string;
  ct: string;
  updatedAt: string;
  updatedByDevice: string;
}

export interface PwaApprovalRequest {
  id: string;
  personaId: string;
  action: PwaApprovalAction;
  targetId: string;
  targetTitle: string;
  targetMeta?: {
    sha256?: string;
    layer?: string;
    summary?: string;
  };
  reason?: string;
  payload?: Record<string, unknown>;
  status: PwaApprovalStatus;
  requestedByDevice: string;
  requestedAt: string;
  resolvedAt?: string;
  resolvedByDevice?: string;
  resolutionNote?: string;
}

export interface PwaLlmEndpointUpdate extends Partial<Omit<PwaLlmEndpoint, "apiKey">> {
  apiKey?: string | null;
  keepExistingKey?: boolean;
}

export interface PwaTtsFallbackUpdate extends Partial<Omit<PwaTtsFallbackConfig, "apiKey">> {
  apiKey?: string | null;
  keepExistingKey?: boolean;
}

export interface PwaTtsUpdate {
  enabled?: boolean;
  autoPlay?: boolean;
  provider?: PwaTtsProvider;
  baseUrl?: string | null;
  apiKey?: string | null;
  keepExistingKey?: boolean;
  model?: string;
  voiceId?: string;
  baseStyle?: string | null;
  emotionMode?: PwaTtsEmotionMode;
  fallback?: PwaTtsFallbackUpdate;
}

export interface PwaSttUpdate {
  enabled?: boolean;
  endpointId?: string | null;
}

export type PwaExpressionUpdate = Partial<PwaExpressionConfig>;

export interface PwaWebPushUpdate {
  enabled?: boolean;
  subject?: string | null;
  vapidPublicKey?: string | null;
  vapidPrivateKeyJwk?: PwaWebPushPrivateKeyJwk | null;
  cooldownMinutes?: number;
  timezoneOffsetMinutes?: number;
  activePersonaId?: string | null;
}

export interface PwaRuntimeConfigUpdate {
  pwaUrl?: string | null;
  summaryEndpointId?: string | null;
  auth?: {
    enabled?: boolean;
  };
  llm?: {
    primary?: PwaLlmEndpointUpdate;
    fallbacks?: PwaLlmEndpointUpdate[];
    retryPolicy?: Partial<PwaRetryPolicy>;
    allowClientModelSwitch?: boolean;
  };
  features?: Partial<PwaFeaturesConfig>;
  tts?: PwaTtsUpdate;
  stt?: PwaSttUpdate;
  expression?: PwaExpressionUpdate;
  webPush?: PwaWebPushUpdate;
  newPassword?: string;
  clearPassword?: boolean;
}

export interface PwaConfigUpdateContext {
  deviceId: string;
  now?: string;
  newPassword?: string;
  clearPassword?: boolean;
}

export interface RedactedPwaLlmEndpoint {
  id: string;
  name: string;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyHint: string;
  model: string;
  enabled: boolean;
}

export interface RedactedPwaRuntimeConfig {
  schemaVersion: 1;
  pwaUrl?: string;
  summaryEndpointId?: string;
  auth: {
    enabled: boolean;
    hasPassword: boolean;
    authVersion: number;
  };
  llm: {
    primary: RedactedPwaLlmEndpoint;
    fallbacks: RedactedPwaLlmEndpoint[];
    retryPolicy: PwaRetryPolicy;
    allowClientModelSwitch: boolean;
  };
  features: PwaFeaturesConfig;
  tts: {
    enabled: boolean;
    autoPlay: boolean;
    provider: PwaTtsProvider;
    baseUrl: string;
    hasApiKey: boolean;
    apiKeyHint: string;
    model: string;
    voiceId: string;
    baseStyle: string;
    emotionMode: PwaTtsEmotionMode;
    fallback: {
      type: PwaTtsFallbackType;
      baseUrl: string;
      hasApiKey: boolean;
      apiKeyHint: string;
      voiceId: string;
      model: string;
    };
  };
  stt: {
    enabled: boolean;
    endpointId: string;
  };
  expression: PwaExpressionConfig;
  webPush: {
    enabled: boolean;
    subject: string;
    vapidPublicKey: string;
    hasPrivateKey: boolean;
    cooldownMinutes: number;
    timezoneOffsetMinutes: number;
    activePersonaId: string;
  };
  updatedAt: string;
  updatedByDevice: string;
}

export interface VoiceClipAnalysisResult {
  ok: boolean;
  latencyMs: number;
  voiceDesignPrompt?: string;
  baseStyle?: string;
  recommendedPrebuilt?: string;
  remixInstruction?: string;
  tags?: string[];
  summary?: string;
  model?: string;
  error?: string;
}

export interface PwaTtsTestResult {
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  contentType?: string;
  bytes?: number;
  audioBase64?: string;
  moodSummary?: string;
  segmentCount?: number;
  snippet: string;
  error?: string;
}

export interface GeminiCustomVoiceSummary {
  id: string;
  displayName: string;
  baseVoice?: string;
  prompt?: string;
  expireTime?: string;
}

export interface GeminiVoiceCreateResult {
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  voiceId?: string;
  displayName?: string;
  baseVoice?: string;
  contentType?: string;
  audioBase64?: string;
  error?: string;
}

export interface PwaLlmTestResult {
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  snippet: string;
  error?: string;
}

export interface PwaDeploymentHealth {
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  checkedUrl: string;
  service: string;
  version: string;
  r2Bound: boolean;
  configSource: "r2" | "env" | "unknown";
  configError: string | null;
  authEnabled: boolean;
  llmConfigured: boolean;
  endpointCount: number;
  error?: string;
}

export interface WranglerR2Summary {
  bucketName?: string;
  vaultPrefix?: string;
}

export class PwaConfigError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400
  ) {
    super(message);
    this.name = "PwaConfigError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function cleanString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function optionalText(value: unknown, maxLength = 2000): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLength);
}

function boundedNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  integer = true
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const clamped = Math.min(max, Math.max(min, value));
  return integer ? Math.round(clamped) : clamped;
}

export function createDefaultPwaRetryPolicy(): PwaRetryPolicy {
  return {
    requestTimeoutMs: 25000,
    retryCount: 2,
    retryDelayMs: 2500,
    backoffMultiplier: 1.5,
    retryStatusCodes: [429, 502, 503, 504],
    cooldownMs: 45000
  };
}

export function createDefaultPwaTtsConfig(): PwaTtsConfig {
  return {
    enabled: false,
    autoPlay: false,
    provider: "gemini-tts",
    baseUrl: "",
    apiKey: "",
    model: "gemini-3.8-flash-tts",
    voiceId: "Leda",
    baseStyle: DEFAULT_TTS_BASE_STYLE,
    emotionMode: "local",
    fallback: {
      type: "none",
      baseUrl: "",
      apiKey: "",
      voiceId: "nova",
      model: "tts-1"
    }
  };
}

export function createDefaultPwaSttConfig(): PwaSttConfig {
  return {
    enabled: true,
    endpointId: ""
  };
}

export function createDefaultPwaExpressionConfig(): PwaExpressionConfig {
  return {
    stickerProbability: 45,
    voiceAutoMode: "manual",
    voiceAutoProbability: 60,
    stageDirectionLevel: "balanced",
    autoMemorySensitivity: "high",
    proactiveDailyCap: 2,
    quietHoursStart: "23:30",
    quietHoursEnd: "08:30"
  };
}

export function createDefaultPwaWebPushConfig(): PwaWebPushConfig {
  return {
    enabled: false,
    subject: "mailto:notifications@cloudsoul.app",
    vapidPublicKey: "",
    cooldownMinutes: 300,
    timezoneOffsetMinutes: 480
  };
}

function normalizeVapidPrivateKeyJwk(raw: unknown): PwaWebPushPrivateKeyJwk | undefined {
  if (!isRecord(raw)) return undefined;
  const kty = cleanString(raw.kty);
  const crv = cleanString(raw.crv);
  const x = cleanString(raw.x);
  const y = cleanString(raw.y);
  const d = cleanString(raw.d);
  if (kty !== "EC" || crv !== "P-256" || !x || !y || !d) return undefined;
  return { kty: "EC", crv: "P-256", x, y, d };
}

function normalizeVapidSubject(raw: unknown, fallback = "mailto:notifications@cloudsoul.app"): string {
  const s = cleanString(raw, fallback).slice(0, 180);
  if (/^mailto:[^@\s]+@localhost$/i.test(s)) return fallback;
  if (/^(mailto:|https:\/\/)/i.test(s)) return s;
  return fallback;
}

/** Generate a standards-compliant ECDSA P-256 VAPID keypair via WebCrypto (zero dependencies). */
export async function generateVapidKeyPair(): Promise<{
  vapidPublicKey: string;
  vapidPrivateKeyJwk: PwaWebPushPrivateKeyJwk;
}> {
  const pair = await crypto.webcrypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const rawPub = new Uint8Array(await crypto.webcrypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = (await crypto.webcrypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  const normalized = normalizeVapidPrivateKeyJwk(jwk);
  if (!normalized || rawPub.byteLength !== 65 || rawPub[0] !== 0x04) {
    throw new PwaConfigError("Failed to generate valid P-256 VAPID keypair.", 500);
  }
  const vapidPublicKey = Buffer.from(rawPub).toString("base64url");
  return { vapidPublicKey, vapidPrivateKeyJwk: normalized };
}

export function createDefaultPwaRuntimeConfig(options?: {
  deviceId?: string;
  now?: string;
  pwaUrl?: string;
}): PwaRuntimeConfig {
  const now = options?.now ?? new Date().toISOString();
  const pwaUrl = optionalText(options?.pwaUrl);
  return {
    schemaVersion: 1,
    ...(pwaUrl ? { pwaUrl } : {}),
    auth: {
      enabled: false,
      authVersion: 1
    },
    llm: {
      primary: {
        id: "primary",
        name: "主模型",
        baseUrl: "",
        apiKey: "",
        model: "",
        enabled: true
      },
      fallbacks: [],
      retryPolicy: createDefaultPwaRetryPolicy(),
      allowClientModelSwitch: true
    },
    features: {
      allowAutoMemoryCard: true,
      allowImageUpload: true,
      allowHandoffWrite: true
    },
    tts: createDefaultPwaTtsConfig(),
    stt: createDefaultPwaSttConfig(),
    expression: createDefaultPwaExpressionConfig(),
    updatedAt: now,
    updatedByDevice: options?.deviceId?.trim() || "local-desktop"
  };
}

export function generatePwaConfigKey(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function getPwaConfigKeyHint(configKey?: string): string {
  return secretHint(configKey);
}

export function generatePwaPasswordSalt(): string {
  return crypto.randomBytes(16).toString("base64url");
}

export function hashPwaPassword(password: string, passwordSalt: string): string {
  return crypto
    .createHash("sha256")
    .update(`${PWA_PASSWORD_HASH_PREFIX}${passwordSalt}:${password.trim()}`, "utf8")
    .digest("hex");
}

export function verifyPwaPassword(
  password: string,
  auth: Pick<PwaAuthConfig, "passwordSalt" | "passwordHash">
): boolean {
  if (!auth.passwordSalt || !/^[a-f0-9]{64}$/i.test(auth.passwordHash || "")) return false;
  const expected = Buffer.from(auth.passwordHash!, "hex");
  const actual = Buffer.from(hashPwaPassword(password, auth.passwordSalt), "hex");
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function decodeBase64UrlField(value: string, field: string, expectedBytes?: number): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new PwaConfigError(`Invalid PWA config envelope: "${field}" is not base64url.`, 400);
  }
  const bytes = Buffer.from(value, "base64url");
  if (bytes.toString("base64url") !== value) {
    throw new PwaConfigError(`Invalid PWA config envelope: "${field}" is not canonical base64url.`, 400);
  }
  if (expectedBytes !== undefined && bytes.length !== expectedBytes) {
    throw new PwaConfigError(
      `Invalid PWA config envelope: "${field}" must be ${expectedBytes} bytes.`,
      400
    );
  }
  return bytes;
}

function parsePwaEncryptedEnvelope(input: unknown): PwaEncryptedConfigEnvelope {
  if (!isRecord(input)) {
    throw new PwaConfigError("Invalid PWA config envelope: expected a JSON object.", 400);
  }
  if (
    input.v !== 1 ||
    input.alg !== PWA_ALGORITHM ||
    input.kdf !== PWA_KDF ||
    typeof input.salt !== "string" ||
    typeof input.iv !== "string" ||
    typeof input.ct !== "string" ||
    typeof input.updatedAt !== "string" ||
    typeof input.updatedByDevice !== "string"
  ) {
    throw new PwaConfigError("Invalid or unsupported PWA config envelope.", 400);
  }
  decodeBase64UrlField(input.salt, "salt", 16);
  decodeBase64UrlField(input.iv, "iv", 12);
  const ciphertextAndTag = decodeBase64UrlField(input.ct, "ct");
  if (ciphertextAndTag.length < 16) {
    throw new PwaConfigError("Invalid PWA config envelope: ciphertext is truncated.", 400);
  }
  return {
    v: 1,
    alg: PWA_ALGORITHM,
    kdf: PWA_KDF,
    salt: input.salt,
    iv: input.iv,
    ct: input.ct,
    updatedAt: input.updatedAt,
    updatedByDevice: input.updatedByDevice
  };
}

export function derivePwaConfigEncryptionKey(masterKey: string, salt: string): Buffer {
  const normalizedKey = masterKey.trim();
  if (!normalizedKey) {
    throw new PwaConfigError("PWA config key is empty.", 400);
  }
  return crypto
    .createHash("sha256")
    .update(`${PWA_CONFIG_KDF_PREFIX}${normalizedKey}:${salt}`, "utf8")
    .digest();
}

export function encryptPwaRuntimeConfig(
  config: PwaRuntimeConfig,
  masterKey: string
): PwaEncryptedConfigEnvelope {
  const normalizedKey = masterKey.trim();
  if (!normalizedKey) {
    throw new PwaConfigError("PWA config key is empty.", 400);
  }
  const salt = crypto.randomBytes(16).toString("base64url");
  const iv = crypto.randomBytes(12);
  const key = derivePwaConfigEncryptionKey(normalizedKey, salt);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  const plaintext = Buffer.from(JSON.stringify(config), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const ct = Buffer.concat([ciphertext, cipher.getAuthTag()]).toString("base64url");
  return {
    v: 1,
    alg: PWA_ALGORITHM,
    kdf: PWA_KDF,
    salt,
    iv: iv.toString("base64url"),
    ct,
    updatedAt: config.updatedAt,
    updatedByDevice: config.updatedByDevice
  };
}

export function decryptPwaRuntimeConfig(
  envelopeInput: PwaEncryptedConfigEnvelope,
  masterKey: string
): PwaRuntimeConfig {
  const normalizedKey = masterKey.trim();
  if (!normalizedKey) {
    throw new PwaConfigError("PWA config key is empty.", 400);
  }
  const envelope = parsePwaEncryptedEnvelope(envelopeInput);
  const iv = decodeBase64UrlField(envelope.iv, "iv", 12);
  const ciphertextAndTag = decodeBase64UrlField(envelope.ct, "ct");
  const key = derivePwaConfigEncryptionKey(normalizedKey, envelope.salt);
  const ciphertext = ciphertextAndTag.subarray(0, ciphertextAndTag.length - 16);
  const authTag = ciphertextAndTag.subarray(ciphertextAndTag.length - 16);
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plaintext) as unknown;
    if (!isRecord(parsed) || parsed.schemaVersion !== 1) {
      throw new PwaConfigError("Decrypted PWA runtime config has an unsupported schema.", 400);
    }
    return parsed as unknown as PwaRuntimeConfig;
  } catch (err) {
    if (err instanceof PwaConfigError) throw err;
    throw new PwaConfigError(
      "PWA runtime config could not be decrypted. Check that the local PWA config key matches the Worker secret.",
      400
    );
  }
}

export async function loadPwaRuntimeConfig(
  storage: ObjectStorageAdapter,
  masterKey: string
): Promise<{ config: PwaRuntimeConfig; envelope: PwaEncryptedConfigEnvelope } | null> {
  const stored = await storage.getObject(PWA_CONFIG_REL_KEY);
  if (!stored) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored.body.toString("utf8")) as unknown;
  } catch {
    throw new PwaConfigError("Stored PWA runtime config is not valid JSON.", 400);
  }
  const envelope = parsePwaEncryptedEnvelope(parsed);
  const config = decryptPwaRuntimeConfig(envelope, masterKey);
  return { config, envelope };
}

export async function savePwaRuntimeConfig(
  storage: ObjectStorageAdapter,
  masterKey: string,
  config: PwaRuntimeConfig
): Promise<PwaEncryptedConfigEnvelope> {
  const envelope = encryptPwaRuntimeConfig(config, masterKey);
  await storage.putObject(
    PWA_CONFIG_REL_KEY,
    JSON.stringify(envelope, null, 2) + "\n",
    "application/json"
  );
  return envelope;
}

function normalizeRetryPolicy(
  input: Partial<PwaRetryPolicy> | undefined,
  existing: PwaRetryPolicy
): PwaRetryPolicy {
  const defaults = createDefaultPwaRetryPolicy();
  const source = isRecord(input) ? input : {};
  const base = {
    ...defaults,
    ...(isRecord(existing) ? existing : {})
  };
  const next: PwaRetryPolicy = {
    requestTimeoutMs: boundedNumber(source.requestTimeoutMs, base.requestTimeoutMs, 1, 600000),
    retryCount: boundedNumber(source.retryCount, base.retryCount, 0, 20),
    retryDelayMs: boundedNumber(source.retryDelayMs, base.retryDelayMs, 0, 300000),
    backoffMultiplier: boundedNumber(source.backoffMultiplier, base.backoffMultiplier, 1, 10, false),
    retryStatusCodes: Array.isArray(source.retryStatusCodes)
      ? normalizeRetryStatusCodes(source.retryStatusCodes)
      : Array.isArray(base.retryStatusCodes)
        ? [...base.retryStatusCodes]
        : [...defaults.retryStatusCodes],
    cooldownMs: boundedNumber(source.cooldownMs, base.cooldownMs, 0, 3600000)
  };
  return next;
}

function normalizeRetryStatusCodes(values: unknown[]): number[] {
  const unique = new Set<number>();
  for (const value of values) {
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const code = Math.round(value);
    if (code >= 100 && code <= 599) unique.add(code);
  }
  return Array.from(unique);
}

function normalizeEndpoint(
  input: unknown,
  existing: PwaLlmEndpoint | undefined,
  usedIds: Set<string>,
  prefix: string,
  keepFallback?: PwaLlmEndpoint
): PwaLlmEndpoint {
  const source = isRecord(input) ? input : {};
  const requestedId = cleanString(source.id) || existing?.id || `${prefix}-${createUlid().slice(-8).toLowerCase()}`;
  let id = requestedId;
  let suffix = 2;
  while (usedIds.has(id)) {
    id = `${requestedId}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(id);

  const keepExistingKey = source.keepExistingKey === true;
  const preserved = existing ?? (keepExistingKey ? keepFallback : undefined);
  const suppliedKey = cleanString(source.apiKey);
  const baseUrl = cleanString(source.baseUrl, existing?.baseUrl || "").replace(/\/+$/, "");
  let apiKey = suppliedKey;
  if (!apiKey && preserved?.apiKey) {
    const nextOrigin = normalizedUrlOrigin(baseUrl);
    const savedOrigin = normalizedUrlOrigin(preserved.baseUrl);
    if (!nextOrigin || !savedOrigin || nextOrigin !== savedOrigin) {
      throw new PwaConfigError(
        "Base URL changed; please re-enter the API key for the new host",
        400
      );
    }
    apiKey = preserved.apiKey;
  }
  return {
    id,
    name: cleanString(source.name, existing?.name || id),
    baseUrl,
    apiKey,
    model: cleanString(source.model, existing?.model || ""),
    enabled: typeof source.enabled === "boolean" ? source.enabled : (existing?.enabled ?? true)
  };
}

function normalizedUrlOrigin(value: string | undefined | null): string | null {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;
  try {
    return new URL(raw).origin.toLowerCase();
  } catch {
    return null;
  }
}

export function buildUpdatedPwaRuntimeConfig(
  updateInput: PwaRuntimeConfigUpdate,
  existingInput: PwaRuntimeConfig,
  ctx: PwaConfigUpdateContext
): PwaRuntimeConfig {
  if (!isRecord(updateInput)) {
    throw new PwaConfigError("PWA configuration payload must be an object.", 400);
  }
  const update = updateInput;
  const existing = existingInput;
  const existingLlm = isRecord(existing.llm) ? existing.llm : undefined;
  const existingPrimary =
    existingLlm && isRecord(existingLlm.primary)
      ? (existingLlm.primary as unknown as PwaLlmEndpoint)
      : createDefaultPwaRuntimeConfig().llm.primary;
  const existingFallbacks = Array.isArray(existingLlm?.fallbacks)
    ? (existingLlm.fallbacks as unknown as PwaLlmEndpoint[])
    : [];
  const existingEndpoints = [existingPrimary, ...existingFallbacks];
  const existingById = new Map<string, PwaLlmEndpoint>();
  for (const endpoint of existingEndpoints) {
    if (endpoint && typeof endpoint.id === "string" && endpoint.id && !existingById.has(endpoint.id)) {
      existingById.set(endpoint.id, endpoint);
    }
  }

  const updateLlm = isRecord(update.llm) ? update.llm : {};
  const primaryRaw = isRecord(updateLlm.primary) ? updateLlm.primary : undefined;
  const primaryRequestedId = cleanString(primaryRaw?.id) || existingPrimary.id || "primary";
  const primaryInput: PwaLlmEndpointUpdate = primaryRaw
    ? { ...(primaryRaw as PwaLlmEndpointUpdate), id: primaryRequestedId }
    : { ...existingPrimary };
  const usedIds = new Set<string>();
  const primary = normalizeEndpoint(
    primaryInput,
    existingById.get(primaryRequestedId),
    usedIds,
    "primary",
    existingPrimary
  );
  if (primary.id === "primary" && primary.name === "primary") primary.name = "主模型";

  let fallbacks: PwaLlmEndpoint[];
  if (Array.isArray(updateLlm.fallbacks)) {
    fallbacks = [];
    for (let index = 0; index < updateLlm.fallbacks.length; index++) {
      const rawFallback = updateLlm.fallbacks[index];
      const rawObject = isRecord(rawFallback) ? rawFallback : {};
      const positionalMatch = existingFallbacks[index];
      const requestedId = cleanString(rawObject.id) || positionalMatch?.id || "";
      const existingMatch = requestedId ? existingById.get(requestedId) : undefined;
      const fallbackInput = requestedId && !cleanString(rawObject.id)
        ? { ...rawObject, id: requestedId }
        : rawFallback;
      fallbacks.push(
        normalizeEndpoint(
          fallbackInput,
          existingMatch,
          usedIds,
          "fallback",
          positionalMatch
        )
      );
    }
  } else {
    fallbacks = [];
    for (const fallback of existingFallbacks) {
      fallbacks.push(normalizeEndpoint(fallback, fallback, usedIds, "fallback", fallback));
    }
  }

  let pwaUrl: string | undefined;
  if (hasOwn(update, "pwaUrl")) {
    const rawUrl = cleanString(update.pwaUrl);
    if (rawUrl) {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawUrl);
      } catch {
        throw new PwaConfigError("PWA access URL must be a valid http(s) URL.", 400);
      }
      if ((parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") || !parsedUrl.hostname) {
        throw new PwaConfigError("PWA access URL must be a valid http(s) URL.", 400);
      }
      pwaUrl = rawUrl;
    }
  } else {
    pwaUrl = optionalText(existing.pwaUrl);
  }

  const existingAuth: Record<string, unknown> | undefined = isRecord(existing.auth)
    ? existing.auth
    : undefined;
  const updateAuth: Record<string, unknown> = isRecord(update.auth) ? update.auth : {};
  const auth: PwaAuthConfig = {
    enabled:
      typeof updateAuth.enabled === "boolean"
        ? updateAuth.enabled
        : Boolean(existingAuth?.enabled),
    authVersion:
      typeof existingAuth?.authVersion === "number" &&
      Number.isInteger(existingAuth.authVersion) &&
      existingAuth.authVersion >= 1
        ? existingAuth.authVersion
        : 1
  };
  if (
    typeof existingAuth?.passwordSalt === "string" &&
    existingAuth.passwordSalt &&
    typeof existingAuth.passwordHash === "string" &&
    existingAuth.passwordHash
  ) {
    auth.passwordSalt = existingAuth.passwordSalt;
    auth.passwordHash = existingAuth.passwordHash;
  }

  const clearPassword = ctx.clearPassword === true || update.clearPassword === true;
  const newPassword = ctx.newPassword ?? update.newPassword;
  if (clearPassword) {
    delete auth.passwordSalt;
    delete auth.passwordHash;
    auth.authVersion += 1;
  } else if (typeof newPassword === "string" && newPassword.trim().length > 0) {
    const passwordSalt = generatePwaPasswordSalt();
    auth.passwordSalt = passwordSalt;
    auth.passwordHash = hashPwaPassword(newPassword, passwordSalt);
    auth.authVersion += 1;
  }

  const existingFeatures: Record<string, unknown> = isRecord(existing.features)
    ? existing.features
    : {};
  const updateFeatures: Record<string, unknown> = isRecord(update.features) ? update.features : {};
  const features: PwaFeaturesConfig = {
    allowAutoMemoryCard:
      typeof updateFeatures.allowAutoMemoryCard === "boolean"
        ? updateFeatures.allowAutoMemoryCard
        : existingFeatures.allowAutoMemoryCard !== false,
    allowImageUpload:
      typeof updateFeatures.allowImageUpload === "boolean"
        ? updateFeatures.allowImageUpload
        : existingFeatures.allowImageUpload !== false,
    allowHandoffWrite:
      typeof updateFeatures.allowHandoffWrite === "boolean"
        ? updateFeatures.allowHandoffWrite
        : existingFeatures.allowHandoffWrite !== false
  };

  const existingRetryPolicy = normalizeRetryPolicy(
    isRecord(existingLlm?.retryPolicy) ? (existingLlm!.retryPolicy as Partial<PwaRetryPolicy>) : undefined,
    createDefaultPwaRetryPolicy()
  );
  const finalRetryPolicy = normalizeRetryPolicy(
    isRecord(updateLlm.retryPolicy) ? (updateLlm.retryPolicy as Partial<PwaRetryPolicy>) : undefined,
    existingRetryPolicy
  );

  let summaryEndpointId: string | undefined;
  if (hasOwn(update, "summaryEndpointId")) {
    summaryEndpointId = optionalText(update.summaryEndpointId, 120);
  } else {
    summaryEndpointId = optionalText(existing.summaryEndpointId, 120);
  }

  const normalizeOptionalHttpUrl = (raw: unknown, label: string): string => {
    const clean = cleanString(raw).replace(/\/+$/, "");
    if (!clean) return "";
    let parsed: URL;
    try {
      parsed = new URL(clean);
    } catch {
      throw new PwaConfigError(`${label} must be a valid http(s) URL.`, 400);
    }
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
      throw new PwaConfigError(`${label} must be a valid http(s) URL.`, 400);
    }
    return clean;
  };

  const defaultTts = createDefaultPwaTtsConfig();
  const existingTts = isRecord(existing.tts) ? (existing.tts as Record<string, unknown>) : {};
  const existingTtsFallback = isRecord(existingTts.fallback)
    ? (existingTts.fallback as unknown as Partial<PwaTtsFallbackConfig>)
    : {};
  // Backward compatibility: migrate legacy `{ primary: gpt-sovits, fallback: gemini-tts }` cleanly.
  const hasTopLevelProvider =
    existingTts.provider === "gemini-tts" || existingTts.provider === "openai-tts";
  const legacyMigratedFromFallback =
    !hasTopLevelProvider &&
    (existingTtsFallback.type === "gemini-tts" || existingTtsFallback.type === "openai-tts");

  const prevProvider: PwaTtsProvider =
    existingTts.provider === "openai-tts"
      ? "openai-tts"
      : existingTts.provider === "gemini-tts"
        ? "gemini-tts"
        : legacyMigratedFromFallback && existingTtsFallback.type === "openai-tts"
          ? "openai-tts"
          : "gemini-tts";
  const prevBaseUrl = cleanString(
    hasTopLevelProvider ? existingTts.baseUrl : legacyMigratedFromFallback ? existingTtsFallback.baseUrl : ""
  ).replace(/\/+$/, "");
  const prevApiKey = cleanString(
    hasTopLevelProvider ? existingTts.apiKey : legacyMigratedFromFallback ? existingTtsFallback.apiKey : ""
  );
  const prevModel = cleanString(
    hasTopLevelProvider ? existingTts.model : legacyMigratedFromFallback ? existingTtsFallback.model : "",
    defaultTts.model
  );
  const prevVoiceId = cleanString(
    hasTopLevelProvider ? existingTts.voiceId : legacyMigratedFromFallback ? existingTtsFallback.voiceId : "",
    defaultTts.voiceId
  );

  const updateTts = isRecord(update.tts) ? (update.tts as PwaTtsUpdate) : undefined;
  const updateTtsFallback = isRecord(updateTts?.fallback) ? updateTts!.fallback! : undefined;

  const rawProvider =
    updateTts && hasOwn(updateTts, "provider") ? cleanString(updateTts.provider) : prevProvider;
  const provider: PwaTtsProvider = rawProvider === "openai-tts" ? "openai-tts" : "gemini-tts";
  const defaultPrimaryOrigin =
    provider === "openai-tts"
      ? "https://api.openai.com"
      : "https://generativelanguage.googleapis.com";
  const prevPrimaryDefaultOrigin =
    prevProvider === "openai-tts"
      ? "https://api.openai.com"
      : "https://generativelanguage.googleapis.com";

  const ttsBaseUrl =
    updateTts && hasOwn(updateTts, "baseUrl")
      ? normalizeOptionalHttpUrl(updateTts.baseUrl, "TTS base URL")
      : prevBaseUrl;

  let ttsApiKey = prevApiKey;
  if (updateTts) {
    if (updateTts.apiKey === null) {
      ttsApiKey = "";
    } else if (typeof updateTts.apiKey === "string" && updateTts.apiKey.trim()) {
      ttsApiKey = updateTts.apiKey.trim().slice(0, 512);
    } else if (updateTts.keepExistingKey === false) {
      ttsApiKey = "";
    } else {
      const prevOrigin = normalizedUrlOrigin(prevBaseUrl || prevPrimaryDefaultOrigin);
      const nextOrigin = normalizedUrlOrigin(ttsBaseUrl || defaultPrimaryOrigin);
      if (prevOrigin && nextOrigin && prevOrigin !== nextOrigin) {
        ttsApiKey = "";
      }
    }
  }

  const rawEmotionMode =
    updateTts && hasOwn(updateTts, "emotionMode")
      ? cleanString(updateTts.emotionMode)
      : cleanString(existingTts.emotionMode, "local");
  const emotionMode: PwaTtsEmotionMode =
    rawEmotionMode === "llm" || rawEmotionMode === "off" ? rawEmotionMode : "local";

  const rawFallbackType =
    updateTtsFallback && hasOwn(updateTtsFallback, "type")
      ? cleanString(updateTtsFallback.type)
      : legacyMigratedFromFallback
        ? "none"
        : cleanString(existingTtsFallback.type, "none");
  const fallbackType: PwaTtsFallbackType =
    rawFallbackType === "gemini-tts" || rawFallbackType === "openai-tts" ? rawFallbackType : "none";
  const fallbackBaseUrl =
    updateTtsFallback && hasOwn(updateTtsFallback, "baseUrl")
      ? normalizeOptionalHttpUrl(updateTtsFallback.baseUrl, "TTS fallback base URL")
      : legacyMigratedFromFallback
        ? ""
        : cleanString(existingTtsFallback.baseUrl).replace(/\/+$/, "");

  let fallbackApiKey = legacyMigratedFromFallback ? "" : cleanString(existingTtsFallback.apiKey);
  if (updateTtsFallback) {
    if (updateTtsFallback.apiKey === null) {
      fallbackApiKey = "";
    } else if (typeof updateTtsFallback.apiKey === "string" && updateTtsFallback.apiKey.trim()) {
      fallbackApiKey = updateTtsFallback.apiKey.trim().slice(0, 512);
    } else if (updateTtsFallback.keepExistingKey === false) {
      fallbackApiKey = "";
    } else {
      const fbDefault =
        fallbackType === "openai-tts"
          ? "https://api.openai.com"
          : "https://generativelanguage.googleapis.com";
      const prevOrigin = normalizedUrlOrigin(existingTtsFallback.baseUrl || fbDefault);
      const nextOrigin = normalizedUrlOrigin(fallbackBaseUrl || fbDefault);
      if (prevOrigin && nextOrigin && prevOrigin !== nextOrigin) {
        fallbackApiKey = "";
      }
    }
  }

  const tts: PwaTtsConfig = {
    enabled:
      typeof updateTts?.enabled === "boolean"
        ? updateTts.enabled
        : Boolean(existingTts.enabled),
    autoPlay:
      typeof updateTts?.autoPlay === "boolean"
        ? updateTts.autoPlay
        : Boolean(existingTts.autoPlay),
    provider,
    baseUrl: ttsBaseUrl,
    apiKey: ttsApiKey,
    model:
      updateTts && hasOwn(updateTts, "model")
        ? cleanString(updateTts.model, provider === "openai-tts" ? "tts-1" : "gemini-3.8-flash-tts").slice(0, 120)
        : prevModel || (provider === "openai-tts" ? "tts-1" : "gemini-3.8-flash-tts"),
    voiceId:
      updateTts && hasOwn(updateTts, "voiceId")
        ? cleanString(updateTts.voiceId, provider === "openai-tts" ? "nova" : "Leda").slice(0, 120)
        : prevVoiceId || (provider === "openai-tts" ? "nova" : "Leda"),
    baseStyle:
      updateTts && hasOwn(updateTts, "baseStyle")
        ? cleanString(updateTts.baseStyle).slice(0, 320)
        : cleanString(existingTts.baseStyle, defaultTts.baseStyle || ""),
    emotionMode,
    fallback: {
      type: fallbackType,
      baseUrl: fallbackBaseUrl,
      apiKey: fallbackApiKey,
      voiceId:
        updateTtsFallback && hasOwn(updateTtsFallback, "voiceId")
          ? cleanString(updateTtsFallback.voiceId).slice(0, 120)
          : cleanString(existingTtsFallback.voiceId, fallbackType === "openai-tts" ? "nova" : "Aoede"),
      model:
        updateTtsFallback && hasOwn(updateTtsFallback, "model")
          ? cleanString(updateTtsFallback.model).slice(0, 120)
          : cleanString(
              existingTtsFallback.model,
              fallbackType === "openai-tts" ? "tts-1" : "gemini-3.8-flash-tts"
            )
    }
  };

  const existingStt = isRecord(existing.stt) ? (existing.stt as unknown as Partial<PwaSttConfig>) : {};
  const updateStt = isRecord(update.stt) ? (update.stt as PwaSttUpdate) : undefined;
  const sttEndpointId =
    updateStt && hasOwn(updateStt, "endpointId")
      ? optionalText(updateStt.endpointId, 120)
      : optionalText(existingStt.endpointId, 120);
  const stt: PwaSttConfig = {
    enabled:
      typeof updateStt?.enabled === "boolean"
        ? updateStt.enabled
        : existingStt.enabled !== false,
    ...(sttEndpointId ? { endpointId: sttEndpointId } : {})
  };

  const defaultExpr = createDefaultPwaExpressionConfig();
  const existingExpr = isRecord(existing.expression)
    ? (existing.expression as unknown as Partial<PwaExpressionConfig>)
    : {};
  const updateExpr = isRecord(update.expression) ? (update.expression as PwaExpressionUpdate) : undefined;
  const normalizeHhmm = (raw: unknown, fallback: string): string => {
    const val = cleanString(raw);
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(val) ? val : fallback;
  };
  const rawVoiceAutoMode =
    updateExpr && hasOwn(updateExpr, "voiceAutoMode")
      ? cleanString(updateExpr.voiceAutoMode)
      : cleanString(existingExpr.voiceAutoMode, tts.autoPlay ? "always" : defaultExpr.voiceAutoMode);
  const voiceAutoMode: PwaVoiceAutoMode =
    rawVoiceAutoMode === "always" ||
    rawVoiceAutoMode === "probability" ||
    rawVoiceAutoMode === "emotional"
      ? rawVoiceAutoMode
      : "manual";
  const rawStageLevel =
    updateExpr && hasOwn(updateExpr, "stageDirectionLevel")
      ? cleanString(updateExpr.stageDirectionLevel)
      : cleanString(existingExpr.stageDirectionLevel, defaultExpr.stageDirectionLevel);
  const stageDirectionLevel: PwaStageDirectionLevel =
    rawStageLevel === "concise" || rawStageLevel === "vivid" ? rawStageLevel : "balanced";
  const rawMemSens =
    updateExpr && hasOwn(updateExpr, "autoMemorySensitivity")
      ? cleanString(updateExpr.autoMemorySensitivity)
      : cleanString(existingExpr.autoMemorySensitivity, defaultExpr.autoMemorySensitivity);
  const autoMemorySensitivity: PwaAutoMemorySensitivity =
    rawMemSens === "low" || rawMemSens === "medium" ? rawMemSens : "high";

  const expression: PwaExpressionConfig = {
    stickerProbability: boundedNumber(
      updateExpr?.stickerProbability,
      boundedNumber(existingExpr.stickerProbability, defaultExpr.stickerProbability, 0, 100),
      0,
      100
    ),
    voiceAutoMode,
    voiceAutoProbability: boundedNumber(
      updateExpr?.voiceAutoProbability,
      boundedNumber(existingExpr.voiceAutoProbability, defaultExpr.voiceAutoProbability, 0, 100),
      0,
      100
    ),
    stageDirectionLevel,
    autoMemorySensitivity,
    proactiveDailyCap: boundedNumber(
      updateExpr?.proactiveDailyCap,
      boundedNumber(existingExpr.proactiveDailyCap, defaultExpr.proactiveDailyCap, 0, 5),
      0,
      5
    ),
    quietHoursStart: normalizeHhmm(
      updateExpr && hasOwn(updateExpr, "quietHoursStart")
        ? updateExpr.quietHoursStart
        : existingExpr.quietHoursStart,
      defaultExpr.quietHoursStart
    ),
    quietHoursEnd: normalizeHhmm(
      updateExpr && hasOwn(updateExpr, "quietHoursEnd")
        ? updateExpr.quietHoursEnd
        : existingExpr.quietHoursEnd,
      defaultExpr.quietHoursEnd
    )
  };
  // Keep legacy tts.autoPlay synchronized with voiceAutoMode for older clients.
  if (updateExpr && hasOwn(updateExpr, "voiceAutoMode") && (!updateTts || !hasOwn(updateTts, "autoPlay"))) {
    tts.autoPlay = voiceAutoMode !== "manual";
  }

  const defaultPush = createDefaultPwaWebPushConfig();
  const existingPush = isRecord(existing.webPush)
    ? (existing.webPush as unknown as Partial<PwaWebPushConfig>)
    : {};
  const updatePush = isRecord(update.webPush) ? (update.webPush as PwaWebPushUpdate) : undefined;
  const existingPrivateJwk = normalizeVapidPrivateKeyJwk(existingPush.vapidPrivateKeyJwk);
  const vapidPrivateKeyJwk =
    updatePush && hasOwn(updatePush, "vapidPrivateKeyJwk")
      ? updatePush.vapidPrivateKeyJwk === null
        ? undefined
        : normalizeVapidPrivateKeyJwk(updatePush.vapidPrivateKeyJwk) ?? existingPrivateJwk
      : existingPrivateJwk;
  const vapidPublicKey =
    updatePush && hasOwn(updatePush, "vapidPublicKey")
      ? cleanString(updatePush.vapidPublicKey).slice(0, 180)
      : cleanString(existingPush.vapidPublicKey).slice(0, 180);
  const activePersonaId =
    updatePush && hasOwn(updatePush, "activePersonaId")
      ? optionalText(updatePush.activePersonaId, 64)
      : optionalText(existingPush.activePersonaId, 64);
  const webPush: PwaWebPushConfig = {
    enabled:
      typeof updatePush?.enabled === "boolean"
        ? updatePush.enabled
        : Boolean(existingPush.enabled),
    subject: normalizeVapidSubject(
      updatePush && hasOwn(updatePush, "subject") ? updatePush.subject : existingPush.subject,
      defaultPush.subject
    ),
    vapidPublicKey,
    ...(vapidPrivateKeyJwk ? { vapidPrivateKeyJwk } : {}),
    cooldownMinutes: boundedNumber(
      updatePush?.cooldownMinutes,
      boundedNumber(existingPush.cooldownMinutes, defaultPush.cooldownMinutes, 30, 1440),
      30,
      1440
    ),
    timezoneOffsetMinutes: boundedNumber(
      updatePush?.timezoneOffsetMinutes,
      boundedNumber(existingPush.timezoneOffsetMinutes, defaultPush.timezoneOffsetMinutes, -720, 840),
      -720,
      840
    ),
    ...(activePersonaId ? { activePersonaId } : {})
  };

  const config: PwaRuntimeConfig = {
    schemaVersion: 1,
    ...(pwaUrl ? { pwaUrl } : {}),
    ...(summaryEndpointId ? { summaryEndpointId } : {}),
    auth,
    llm: {
      primary,
      fallbacks,
      retryPolicy: finalRetryPolicy,
      allowClientModelSwitch:
        typeof updateLlm.allowClientModelSwitch === "boolean"
          ? updateLlm.allowClientModelSwitch
          : existingLlm?.allowClientModelSwitch !== false
    },
    features,
    tts,
    stt,
    expression,
    webPush,
    updatedAt: ctx.now ?? new Date().toISOString(),
    updatedByDevice: ctx.deviceId?.trim() || existing.updatedByDevice || "local-desktop"
  };
  return config;
}

function secretHint(secret?: string): string {
  const clean = (secret || "").trim();
  if (!clean) return "";
  if (clean.length < 8) return "••••";
  return `••••${clean.slice(-4)}`;
}

function redactEndpoint(endpoint: PwaLlmEndpoint): RedactedPwaLlmEndpoint {
  return {
    id: endpoint.id,
    name: endpoint.name,
    baseUrl: endpoint.baseUrl,
    hasApiKey: Boolean(endpoint.apiKey?.trim()),
    apiKeyHint: secretHint(endpoint.apiKey),
    model: endpoint.model,
    enabled: endpoint.enabled !== false
  };
}

export function redactPwaRuntimeConfig(config: PwaRuntimeConfig): RedactedPwaRuntimeConfig {
  const primary = config.llm?.primary ?? createDefaultPwaRuntimeConfig().llm.primary;
  const fallbacks = Array.isArray(config.llm?.fallbacks) ? config.llm.fallbacks : [];
  const summaryEndpointId = optionalText(config.summaryEndpointId, 120);
  return {
    schemaVersion: 1,
    ...(optionalText(config.pwaUrl) ? { pwaUrl: optionalText(config.pwaUrl) } : {}),
    ...(summaryEndpointId ? { summaryEndpointId } : {}),
    auth: {
      enabled: Boolean(config.auth?.enabled),
      hasPassword: Boolean(config.auth?.passwordSalt && config.auth?.passwordHash),
      authVersion:
        typeof config.auth?.authVersion === "number" && config.auth.authVersion >= 1
          ? config.auth.authVersion
          : 1
    },
    llm: {
      primary: redactEndpoint(primary),
      fallbacks: fallbacks.map(redactEndpoint),
      retryPolicy: normalizeRetryPolicy(config.llm?.retryPolicy, createDefaultPwaRetryPolicy()),
      allowClientModelSwitch: config.llm?.allowClientModelSwitch !== false
    },
    features: {
      allowAutoMemoryCard: config.features?.allowAutoMemoryCard !== false,
      allowImageUpload: config.features?.allowImageUpload !== false,
      allowHandoffWrite: config.features?.allowHandoffWrite !== false
    },
    tts: (() => {
      const def = createDefaultPwaTtsConfig();
      const raw = isRecord(config.tts) ? (config.tts as Record<string, unknown>) : {};
      const fb = isRecord(raw.fallback) ? (raw.fallback as Partial<PwaTtsFallbackConfig>) : undefined;
      const hasTop = raw.provider === "gemini-tts" || raw.provider === "openai-tts";
      const legacy = !hasTop && (fb?.type === "gemini-tts" || fb?.type === "openai-tts");
      const provider: PwaTtsProvider =
        raw.provider === "openai-tts" || (legacy && fb?.type === "openai-tts")
          ? "openai-tts"
          : "gemini-tts";
      const apiKey = cleanString(hasTop ? raw.apiKey : legacy ? fb?.apiKey : "");
      const baseUrl = cleanString(hasTop ? raw.baseUrl : legacy ? fb?.baseUrl : "");
      const model = cleanString(hasTop ? raw.model : legacy ? fb?.model : "", def.model);
      const voiceId = cleanString(hasTop ? raw.voiceId : legacy ? fb?.voiceId : "", def.voiceId);
      const emotionMode: PwaTtsEmotionMode =
        raw.emotionMode === "llm" || raw.emotionMode === "off" ? raw.emotionMode : "local";
      const fbType: PwaTtsFallbackType =
        !legacy && (fb?.type === "gemini-tts" || fb?.type === "openai-tts") ? fb.type : "none";
      return {
        enabled: Boolean(raw.enabled),
        autoPlay: Boolean(raw.autoPlay),
        provider,
        baseUrl,
        hasApiKey: Boolean(apiKey),
        apiKeyHint: secretHint(apiKey),
        model,
        voiceId,
        baseStyle: cleanString(raw.baseStyle, def.baseStyle || ""),
        emotionMode,
        fallback: {
          type: fbType,
          baseUrl: legacy ? "" : cleanString(fb?.baseUrl),
          hasApiKey: legacy ? false : Boolean(fb?.apiKey?.trim()),
          apiKeyHint: legacy ? "" : secretHint(fb?.apiKey),
          voiceId: cleanString(fb?.voiceId, fbType === "openai-tts" ? "nova" : "Aoede"),
          model: cleanString(fb?.model, fbType === "openai-tts" ? "tts-1" : "gemini-3.8-flash-tts")
        }
      };
    })(),
    stt: {
      enabled: config.stt?.enabled !== false,
      endpointId: cleanString(config.stt?.endpointId)
    },
    expression: (() => {
      const def = createDefaultPwaExpressionConfig();
      const raw = config.expression;
      const mode: PwaVoiceAutoMode =
        raw?.voiceAutoMode === "always" ||
        raw?.voiceAutoMode === "probability" ||
        raw?.voiceAutoMode === "emotional"
          ? raw.voiceAutoMode
          : raw?.voiceAutoMode === "manual"
            ? "manual"
            : config.tts?.autoPlay
              ? "always"
              : def.voiceAutoMode;
      const stage: PwaStageDirectionLevel =
        raw?.stageDirectionLevel === "concise" || raw?.stageDirectionLevel === "vivid"
          ? raw.stageDirectionLevel
          : "balanced";
      const sens: PwaAutoMemorySensitivity =
        raw?.autoMemorySensitivity === "low" || raw?.autoMemorySensitivity === "medium"
          ? raw.autoMemorySensitivity
          : "high";
      return {
        stickerProbability: boundedNumber(raw?.stickerProbability, def.stickerProbability, 0, 100),
        voiceAutoMode: mode,
        voiceAutoProbability: boundedNumber(raw?.voiceAutoProbability, def.voiceAutoProbability, 0, 100),
        stageDirectionLevel: stage,
        autoMemorySensitivity: sens,
        proactiveDailyCap: boundedNumber(raw?.proactiveDailyCap, def.proactiveDailyCap, 0, 5),
        quietHoursStart:
          raw?.quietHoursStart && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.quietHoursStart)
            ? raw.quietHoursStart
            : def.quietHoursStart,
        quietHoursEnd:
          raw?.quietHoursEnd && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.quietHoursEnd)
            ? raw.quietHoursEnd
            : def.quietHoursEnd
      };
    })(),
    webPush: (() => {
      const def = createDefaultPwaWebPushConfig();
      const raw = config.webPush;
      return {
        enabled: Boolean(raw?.enabled),
        subject: normalizeVapidSubject(raw?.subject, def.subject),
        vapidPublicKey: cleanString(raw?.vapidPublicKey),
        hasPrivateKey: Boolean(normalizeVapidPrivateKeyJwk(raw?.vapidPrivateKeyJwk)),
        cooldownMinutes: boundedNumber(raw?.cooldownMinutes, def.cooldownMinutes, 30, 1440),
        timezoneOffsetMinutes: boundedNumber(
          raw?.timezoneOffsetMinutes,
          def.timezoneOffsetMinutes,
          -720,
          840
        ),
        activePersonaId: cleanString(raw?.activePersonaId)
      };
    })(),
    updatedAt: config.updatedAt,
    updatedByDevice: config.updatedByDevice
  };
}

export function isValidPwaApprovalId(id: string): boolean {
  return /^(?:req-)?[0-9A-HJKMNP-TV-Z]{26}$/i.test(id);
}

export function createPwaApprovalId(): string {
  return `req-${createUlid()}`;
}

function approvalIdMatches(requestId: string, expectedId: string): boolean {
  const strip = (value: string) => (value.startsWith("req-") ? value.slice(4) : value);
  return strip(requestId) === strip(expectedId);
}

export function pwaApprovalObjectKey(id: string): string {
  if (!isValidPwaApprovalId(id)) {
    throw new PwaConfigError("Invalid PWA approval request id.", 400);
  }
  const fileStem = id.startsWith("req-") ? id : `req-${id}`;
  return `${PWA_APPROVALS_PREFIX}${fileStem}.json`;
}

export function parsePwaApprovalRequest(input: unknown, expectedId?: string): PwaApprovalRequest {
  if (!isRecord(input)) {
    throw new PwaConfigError("Invalid PWA approval request JSON.", 400);
  }
  const id = cleanString(input.id);
  if (!isValidPwaApprovalId(id) || (expectedId && !approvalIdMatches(id, expectedId))) {
    throw new PwaConfigError("Invalid PWA approval request id.", 400);
  }
  if (!PWA_APPROVAL_ACTIONS.includes(input.action as PwaApprovalAction)) {
    throw new PwaConfigError("Unsupported PWA approval action.", 400);
  }
  if (!["pending", "approved", "rejected", "cancelled"].includes(String(input.status))) {
    throw new PwaConfigError("Unsupported PWA approval status.", 400);
  }
  const personaId = cleanString(input.personaId);
  const targetId = cleanString(input.targetId);
  const targetTitle = cleanString(input.targetTitle);
  const requestedByDevice = cleanString(input.requestedByDevice);
  const requestedAt = cleanString(input.requestedAt);
  if (!personaId || !targetId || !requestedByDevice || !requestedAt) {
    throw new PwaConfigError("PWA approval request is missing required fields.", 400);
  }
  const request: PwaApprovalRequest = {
    id,
    personaId,
    action: input.action as PwaApprovalAction,
    targetId,
    targetTitle,
    status: input.status as PwaApprovalStatus,
    requestedByDevice,
    requestedAt
  };
  if (isRecord(input.targetMeta)) {
    const targetMeta: NonNullable<PwaApprovalRequest["targetMeta"]> = {};
    const sha256 = cleanString(input.targetMeta.sha256);
    const layer = cleanString(input.targetMeta.layer);
    const summary = cleanString(input.targetMeta.summary);
    if (sha256) targetMeta.sha256 = sha256;
    if (layer) targetMeta.layer = layer;
    if (summary) targetMeta.summary = summary;
    if (Object.keys(targetMeta).length > 0) request.targetMeta = targetMeta;
  }
  const reason = optionalText(input.reason);
  if (reason) request.reason = reason;
  if (isRecord(input.payload)) request.payload = { ...input.payload };
  const resolvedAt = optionalText(input.resolvedAt);
  const resolvedByDevice = optionalText(input.resolvedByDevice);
  const resolutionNote = optionalText(input.resolutionNote);
  if (resolvedAt) request.resolvedAt = resolvedAt;
  if (resolvedByDevice) request.resolvedByDevice = resolvedByDevice;
  if (resolutionNote) request.resolutionNote = resolutionNote;
  return request;
}

export async function listPwaApprovals(storage: ObjectStorageAdapter): Promise<PwaApprovalRequest[]> {
  const objects = await storage.listObjects(PWA_APPROVALS_PREFIX);
  const approvals: PwaApprovalRequest[] = [];
  for (const obj of objects) {
    const match = obj.key.match(/^pwa\/approvals\/(req-[0-9A-HJKMNP-TV-Z]{26})\.json$/i);
    if (!match) continue;
    const stored = await storage.getObject(obj.key);
    if (!stored) continue;
    try {
      approvals.push(parsePwaApprovalRequest(JSON.parse(stored.body.toString("utf8")), match[1]));
    } catch {
      // A malformed request must not prevent the desktop from handling the rest of the queue.
    }
  }
  approvals.sort((a, b) => {
    const pendingDelta = Number(b.status === "pending") - Number(a.status === "pending");
    if (pendingDelta !== 0) return pendingDelta;
    return b.requestedAt.localeCompare(a.requestedAt);
  });
  return approvals;
}

export async function readPwaApproval(
  storage: ObjectStorageAdapter,
  requestId: string
): Promise<PwaApprovalRequest> {
  const key = pwaApprovalObjectKey(requestId);
  const stored = await storage.getObject(key);
  if (!stored) {
    throw new PwaConfigError(`PWA approval request "${requestId}" was not found.`, 404);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored.body.toString("utf8"));
  } catch {
    throw new PwaConfigError(`PWA approval request "${requestId}" is not valid JSON.`, 400);
  }
  return parsePwaApprovalRequest(parsed, requestId);
}

export async function writePwaApproval(
  storage: ObjectStorageAdapter,
  approval: PwaApprovalRequest
): Promise<void> {
  const validated = parsePwaApprovalRequest(approval);
  await storage.putObject(
    pwaApprovalObjectKey(validated.id),
    JSON.stringify(validated, null, 2) + "\n",
    "application/json"
  );
}

function requireActivePersona(store: VaultStore, personaId: string): PersonaCard {
  const persona = store.getPersona(personaId);
  if (!persona || persona.deleted) {
    throw new PwaConfigError(`Persona "${personaId}" does not exist or has been deleted.`, 409);
  }
  return persona;
}

function personaUpdateFields(
  existing: PersonaCard,
  payload: Record<string, unknown> | undefined,
  now: string
): Parameters<VaultStore["savePersona"]>[0] {
  const input = payload ?? {};
  const nextName = hasOwn(input, "name") ? cleanString(input.name) : existing.name;
  const nextPrompt = hasOwn(input, "systemPrompt") ? cleanString(input.systemPrompt, "") : existing.systemPrompt;
  if (!nextName) throw new PwaConfigError("Persona name cannot be empty.", 400);
  if (!nextPrompt.trim()) throw new PwaConfigError("Persona systemPrompt cannot be empty.", 400);

  const next: Parameters<VaultStore["savePersona"]>[0] = {
    id: existing.id,
    name: nextName,
    displayName: hasOwn(input, "displayName")
      ? cleanString(input.displayName) || existing.displayName
      : existing.displayName,
    description: hasOwn(input, "description")
      ? cleanString(input.description)
      : existing.description,
    systemPrompt: nextPrompt,
    anchorSummary: hasOwn(input, "anchorSummary")
      ? cleanString(input.anchorSummary) || existing.anchorSummary
      : existing.anchorSummary,
    avatarAssetId: existing.avatarAssetId,
    tags: existing.tags,
    autoMemory: existing.autoMemory,
    relationship: existing.relationship
  };

  if (hasOwn(input, "avatarAssetId")) {
    next.avatarAssetId =
      input.avatarAssetId === null || input.avatarAssetId === ""
        ? null
        : optionalText(input.avatarAssetId, 300);
  }
  if (Array.isArray(input.tags)) {
    next.tags = Array.from(
      new Set(input.tags.map((tag) => cleanString(tag).replace(/^#+/, "")).filter(Boolean))
    );
  }
  if (isRecord(input.autoMemory)) {
    const base: PersonaAutoMemoryConfig = existing.autoMemory ?? {
      enabled: true,
      sensitivity: "balanced"
    };
    const sensitivity = ["low", "balanced", "high"].includes(String(input.autoMemory.sensitivity))
      ? (input.autoMemory.sensitivity as PersonaAutoMemoryConfig["sensitivity"])
      : base.sensitivity;
    next.autoMemory = {
      enabled:
        typeof input.autoMemory.enabled === "boolean" ? input.autoMemory.enabled : base.enabled,
      sensitivity,
      customCriteria: optionalText(input.autoMemory.customCriteria) ?? base.customCriteria
    };
  }
  if (hasOwn(input, "relationship") && (input.relationship === null || isRecord(input.relationship))) {
    if (input.relationship === null) {
      next.relationship = undefined;
    } else {
      const relInput = input.relationship;
      const base: PersonaRelationship = existing.relationship ?? {
        intimacy: 50,
        relationshipLabel: "相识同行",
        updatedAt: now,
        updatedBy: "user"
      };
      const rawIntimacy =
        typeof relInput.intimacy === "number" && Number.isFinite(relInput.intimacy)
          ? relInput.intimacy
          : base.intimacy;
      next.relationship = {
        intimacy: Math.min(100, Math.max(0, Math.round(rawIntimacy))),
        stage: hasOwn(relInput, "stage") ? optionalText(relInput.stage) : base.stage,
        relationshipLabel: hasOwn(relInput, "relationshipLabel")
          ? optionalText(relInput.relationshipLabel) ?? base.relationshipLabel
          : base.relationshipLabel,
        userCallsign: hasOwn(relInput, "userCallsign")
          ? optionalText(relInput.userCallsign)
          : base.userCallsign,
        mood: hasOwn(relInput, "mood") ? optionalText(relInput.mood) : base.mood,
        impression: hasOwn(relInput, "impression")
          ? optionalText(relInput.impression, 4000)
          : base.impression,
        updatedAt: now,
        updatedBy: "user"
      };
    }
  }
  return next;
}

/**
 * Applies the approved mutation to the local vault projection. Cloud upload is deliberately
 * left to the caller so the queue can wait for a successful serialized sync before resolving.
 */
export function applyPwaApprovalAction(
  store: VaultStore,
  request: PwaApprovalRequest,
  now = new Date().toISOString()
): void {
  assertPersonaApprovalTarget(request);
  switch (request.action) {
    case "memory.archive": {
      const memory: MemoryItem | null = store.getMemory(request.targetId);
      if (!memory || memory.personaId !== request.personaId) {
        throw new PwaConfigError(`Memory "${request.targetId}" was not found in this persona vault.`, 409);
      }
      store.archiveMemory(request.targetId, true);
      return;
    }
    case "asset.archive": {
      const asset: AssetRecord | null = store.getAsset(request.targetId);
      if (!asset || asset.personaId !== request.personaId) {
        throw new PwaConfigError(`Asset "${request.targetId}" was not found in this persona vault.`, 409);
      }
      store.archiveAsset(request.targetId, true);
      return;
    }
    case "asset.set_avatar": {
      requireActivePersona(store, request.personaId);
      const asset = store.getAsset(request.targetId);
      if (!asset || asset.personaId !== request.personaId) {
        throw new PwaConfigError(`Asset "${request.targetId}" was not found in this persona vault.`, 409);
      }
      store.setPersonaAvatar(request.personaId, request.targetId);
      return;
    }
    case "persona.update": {
      const existing = requireActivePersona(store, request.targetId);
      store.savePersona(personaUpdateFields(existing, request.payload, now));
      return;
    }
    case "persona.delete": {
      requireActivePersona(store, request.targetId);
      store.deletePersona(request.targetId);
      return;
    }
  }
}

function assertPersonaApprovalTarget(request: PwaApprovalRequest): void {
  if (
    (request.action === "persona.update" || request.action === "persona.delete") &&
    request.targetId !== request.personaId
  ) {
    throw new PwaConfigError(
      "Persona approval request targetId must match personaId.",
      400
    );
  }
}

function normalizeApprovalLockKey(requestId: string): string {
  const trimmed = requestId.trim();
  const bare = trimmed.startsWith("req-") ? trimmed.slice(4) : trimmed;
  return bare.toUpperCase();
}

const approvalLocks = new Map<string, Promise<unknown>>();

async function withApprovalLock<T>(requestId: string, task: () => Promise<T>): Promise<T> {
  const key = normalizeApprovalLockKey(requestId);
  const previous = approvalLocks.get(key) ?? Promise.resolve();
  const result = previous.catch(() => undefined).then(task);
  const marker = result.then(
    () => undefined,
    () => undefined
  );
  approvalLocks.set(key, marker);
  try {
    return await result;
  } finally {
    if (approvalLocks.get(key) === marker) approvalLocks.delete(key);
  }
}

export interface ResolvePwaApprovalOptions {
  storage: ObjectStorageAdapter;
  requestId: string;
  decision: PwaApprovalDecision;
  note?: string;
  deviceId: string;
  store: VaultStore;
  sync: () => Promise<unknown>;
  now?: string;
}

export async function resolvePwaApprovalRequest(
  options: ResolvePwaApprovalOptions
): Promise<PwaApprovalRequest> {
  if (options.decision !== "approved" && options.decision !== "rejected") {
    throw new PwaConfigError("Approval decision must be approved or rejected.", 400);
  }
  const deviceId = options.deviceId.trim();
  if (!deviceId) throw new PwaConfigError("Resolved-by device id is required.", 400);

  return withApprovalLock(options.requestId, async () => {
    const request = await readPwaApproval(options.storage, options.requestId);
    if (request.status !== "pending") {
      throw new PwaConfigError(
        `PWA approval request "${request.id}" has already been ${request.status}.`,
        409
      );
    }
    assertPersonaApprovalTarget(request);
    if (options.decision === "approved") {
      applyPwaApprovalAction(options.store, request, options.now);
      await options.sync();
    }
    const resolved: PwaApprovalRequest = {
      ...request,
      status: options.decision,
      resolvedAt: options.now ?? new Date().toISOString(),
      resolvedByDevice: deviceId,
      resolutionNote: optionalText(options.note, 1000) ?? ""
    };
    await writePwaApproval(options.storage, resolved);
    return resolved;
  });
}

function buildChatCompletionsUrl(baseUrl: string): URL {
  const url = new URL(baseUrl.trim());
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    throw new Error("Endpoint base URL must be a valid http(s) URL.");
  }
  const cleanPath = url.pathname.replace(/\/+$/, "");
  if (!cleanPath.endsWith("/chat/completions")) {
    url.pathname = `${cleanPath}/chat/completions`.replace(/\/{2,}/g, "/");
  }
  url.hash = "";
  return url;
}

function tidySnippet(value: string, apiKey: string): string {
  let text = value;
  if (apiKey) text = text.split(apiKey).join("[redacted]");
  text = text.replace(/\s+/g, " ").trim();
  try {
    const parsed = JSON.parse(value) as unknown;
    if (isRecord(parsed)) {
      if (isRecord(parsed.error)) {
        text = cleanString(parsed.error.message) || text;
      } else if (typeof parsed.error === "string") {
        text = parsed.error;
      } else {
        const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
        const firstChoice = isRecord(choices[0]) ? choices[0] : undefined;
        const message = firstChoice && isRecord(firstChoice.message) ? firstChoice.message : undefined;
        if (message && typeof message.content === "string" && message.content.trim()) {
          text = message.content;
        }
      }
      if (apiKey) text = text.split(apiKey).join("[redacted]");
      text = text.replace(/\s+/g, " ").trim();
    }
  } catch {
    // Keep the raw (redacted) response excerpt when it is not JSON.
  }
  return text.slice(0, 280);
}

export async function testPwaLlmEndpoint(
  endpoint: Pick<PwaLlmEndpoint, "baseUrl" | "apiKey" | "model">,
  retryPolicy?: Partial<PwaRetryPolicy>,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<PwaLlmTestResult> {
  const startedAt = Date.now();
  const timeoutMs = boundedNumber(
    retryPolicy?.requestTimeoutMs,
    createDefaultPwaRetryPolicy().requestTimeoutMs,
    1,
    600000
  );
  let url: URL;
  try {
    url = buildChatCompletionsUrl(endpoint.baseUrl);
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: Date.now() - startedAt,
      snippet: "",
      error: err instanceof Error ? err.message : String(err)
    };
  }
  if (!endpoint.model.trim()) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: Date.now() - startedAt,
      snippet: "",
      error: "Model is required for the connection test."
    };
  }

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("__PWA_LLM_TIMEOUT__"));
    }, timeoutMs);
  });
  timeout.catch(() => undefined);
  const apiKey = endpoint.apiKey.trim();
  try {
    const response = await Promise.race([
      fetchImpl(url.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
        },
        body: JSON.stringify({
          model: endpoint.model.trim(),
          messages: [{ role: "user", content: "Reply with OK." }],
          max_tokens: 1,
          stream: false
        }),
        signal: controller.signal
      }),
      timeout
    ]);
    const rawText = await Promise.race([response.text(), timeout]);
    const latencyMs = Date.now() - startedAt;
    const snippet = tidySnippet(rawText, apiKey);
    if (!response.ok) {
      return {
        ok: false,
        httpStatus: response.status,
        latencyMs,
        snippet,
        error: `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`
      };
    }
    return {
      ok: true,
      httpStatus: response.status,
      latencyMs,
      snippet
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const timedOut = controller.signal.aborted || (err instanceof Error && err.message === "__PWA_LLM_TIMEOUT__");
    let message = timedOut
      ? `Request timed out after ${timeoutMs} ms.`
      : err instanceof Error
        ? err.message
        : String(err);
    if (apiKey) message = message.split(apiKey).join("[redacted]");
    return {
      ok: false,
      httpStatus: null,
      latencyMs,
      snippet: "",
      error: message.slice(0, 280)
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function wrapPcm16BufferToWav(pcm: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const header = Buffer.alloc(44);
  const bitsPerSample = 16;
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function extractGeminiAudioNode(data: unknown): { data: string; mimeType: string } | null {
  if (!isRecord(data)) return null;
  if (isRecord(data.sample_audio) && typeof data.sample_audio.data === "string" && data.sample_audio.data.trim()) {
    return {
      data: data.sample_audio.data.trim(),
      mimeType:
        typeof data.sample_audio.mime_type === "string" && data.sample_audio.mime_type.trim()
          ? data.sample_audio.mime_type.trim()
          : "audio/wav"
    };
  }
  const steps = Array.isArray(data.steps) ? data.steps : [];
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (!isRecord(step) || !Array.isArray(step.content)) continue;
    for (let j = step.content.length - 1; j >= 0; j -= 1) {
      const item = step.content[j];
      if (isRecord(item) && item.type === "audio" && typeof item.data === "string" && item.data.trim()) {
        return {
          data: item.data.trim(),
          mimeType: typeof item.mime_type === "string" && item.mime_type.trim() ? item.mime_type.trim() : "audio/wav"
        };
      }
    }
  }
  const outputs = Array.isArray(data.outputs) ? data.outputs : [];
  for (let i = outputs.length - 1; i >= 0; i -= 1) {
    const item = outputs[i];
    if (isRecord(item) && item.type === "audio" && typeof item.data === "string" && item.data.trim()) {
      return {
        data: item.data.trim(),
        mimeType: typeof item.mime_type === "string" && item.mime_type.trim() ? item.mime_type.trim() : "audio/wav"
      };
    }
  }
  const candidates = Array.isArray(data.candidates) ? data.candidates : [];
  const first = isRecord(candidates[0]) ? candidates[0] : null;
  const content = first && isRecord(first.content) ? first.content : null;
  const parts = content && Array.isArray(content.parts) ? content.parts : [];
  for (const part of parts) {
    if (!isRecord(part)) continue;
    const inlineData = isRecord(part.inlineData)
      ? part.inlineData
      : isRecord(part.inline_data)
        ? part.inline_data
        : null;
    if (inlineData && typeof inlineData.data === "string" && inlineData.data.trim()) {
      return {
        data: inlineData.data.trim(),
        mimeType:
          (typeof inlineData.mimeType === "string" && inlineData.mimeType.trim()) ||
          (typeof inlineData.mime_type === "string" && inlineData.mime_type.trim()) ||
          "audio/L16;codec=pcm;rate=24000"
      };
    }
  }
  return null;
}

function normalizeGeminiAudioBuffer(extracted: { data: string; mimeType: string }): {
  buf: Buffer;
  contentType: string;
} {
  const rawBuf = Buffer.from(extracted.data.replace(/\s+/g, ""), "base64");
  const isRiff =
    rawBuf.length >= 12 &&
    rawBuf.toString("ascii", 0, 4) === "RIFF" &&
    rawBuf.toString("ascii", 8, 12) === "WAVE";
  const lowerMime = extracted.mimeType.toLowerCase();
  const isPcm = lowerMime.includes("l16") || lowerMime.includes("pcm");
  const rateMatch = extracted.mimeType.match(/rate=(\d{4,6})/i);
  const rate = rateMatch ? Number(rateMatch[1]) || 24000 : 24000;
  const buf = isPcm && !isRiff ? wrapPcm16BufferToWav(rawBuf, rate, 1) : rawBuf;
  const contentType = isPcm || isRiff ? "audio/wav" : extracted.mimeType.split(";")[0].trim();
  return { buf, contentType };
}

export async function testPwaTtsEndpoint(
  config: {
    provider: PwaTtsProvider;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    voiceId?: string;
    baseStyle?: string;
    emotionMode?: PwaTtsEmotionMode;
  },
  sampleText = "（耳朵尖微红，压低声音凑近你）哼……都这么晚了还不睡，猫猫可是会心疼的哦～",
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<PwaTtsTestResult> {
  const startedAt = Date.now();
  const provider: PwaTtsProvider = config.provider === "openai-tts" ? "openai-tts" : "gemini-tts";
  const apiKey = cleanString(config.apiKey);
  if (!apiKey) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      snippet: "",
      error: "请先填写语音服务 API Key。"
    };
  }

  const plan = buildLocalDirectedSpeech(sampleText, {
    baseStyle: config.baseStyle,
    localHour: new Date().getHours(),
    maxChars: 360,
    enableEmotion: config.emotionMode !== "off"
  });
  if (plan.segments.length === 0) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      snippet: "",
      error: "试听台词为空，请先输入一句测试文本。"
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    if (provider === "openai-tts") {
      const baseUrl = (cleanString(config.baseUrl) || "https://api.openai.com/v1").replace(/\/+$/, "");
      const url = baseUrl.endsWith("/audio/speech") ? baseUrl : `${baseUrl}/audio/speech`;
      const model = cleanString(config.model) || "tts-1";
      const voice = cleanString(config.voiceId) || "nova";
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({ model, input: plan.plainText, voice, response_format: "mp3" }),
        signal: controller.signal
      });
      const latencyMs = Date.now() - startedAt;
      const contentType = (response.headers.get("content-type") || "audio/mpeg").split(";")[0].trim();
      if (!response.ok) {
        const rawErr = await response.text().catch(() => "");
        return {
          ok: false,
          httpStatus: response.status,
          latencyMs,
          snippet: tidySnippet(rawErr, apiKey),
          error: `OpenAI TTS HTTP ${response.status}`
        };
      }
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.length < 64) {
        return { ok: false, httpStatus: response.status, latencyMs, snippet: "", error: "返回音频为空" };
      }
      return {
        ok: true,
        httpStatus: response.status,
        latencyMs,
        contentType,
        bytes: buf.length,
        moodSummary: plan.moodSummary,
        segmentCount: plan.segments.length,
        ...(buf.length <= 2 * 1024 * 1024 ? { audioBase64: buf.toString("base64") } : {}),
        snippet: `${model} (${voice}) · 收到音频 ${(buf.length / 1024).toFixed(1)} KB`
      };
    }

    const baseUrl = (
      cleanString(config.baseUrl) || "https://generativelanguage.googleapis.com"
    ).replace(/\/+$/, "");
    const model = cleanString(config.model) || "gemini-3.8-flash-tts";
    const voice = cleanString(config.voiceId) || "Leda";

    const contentParts = plan.segments.map((seg: DirectedSpeechSegment) => ({
      type: "text",
      text: seg.text,
      ...(seg.style
        ? {
            annotations: [
              {
                type: "speech_metadata",
                style: seg.style
              }
            ]
          }
        : {})
    }));

    const callGenerateContent = () => {
      const styleHint = plan.segments[0]?.style
        ? `Say in a ${plan.segments[0].style} tone: ${plan.plainText}`
        : plan.plainText;
      return fetchImpl(`${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: styleHint }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } }
            }
          }
        }),
        signal: controller.signal
      });
    };

    let response: Response;
    if (/^gemini-2\./i.test(model)) {
      response = await callGenerateContent();
    } else {
      response = await fetchImpl(`${baseUrl}/v1beta/interactions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          model,
          input: [{ type: "user_input", content: contentParts }],
          response_format: { type: "audio" },
          generation_config: { speech_config: [{ voice }] }
        }),
        signal: controller.signal
      });
      if (response.status === 404) {
        response = await callGenerateContent();
      }
    }

    const latencyMs = Date.now() - startedAt;
    if (!response.ok) {
      const rawErr = await response.text().catch(() => "");
      return {
        ok: false,
        httpStatus: response.status,
        latencyMs,
        snippet: tidySnippet(rawErr, apiKey),
        error: `Gemini TTS HTTP ${response.status}`
      };
    }
    const payload = (await response.json()) as unknown;
    const extracted = extractGeminiAudioNode(payload);
    if (!extracted) {
      return {
        ok: false,
        httpStatus: response.status,
        latencyMs,
        snippet: tidySnippet(JSON.stringify(payload), apiKey),
        error: "Gemini TTS 响应中未找到音频数据"
      };
    }
    const { buf, contentType } = normalizeGeminiAudioBuffer(extracted);
    return {
      ok: true,
      httpStatus: response.status,
      latencyMs,
      contentType,
      bytes: buf.length,
      moodSummary: plan.moodSummary,
      segmentCount: plan.segments.length,
      ...(buf.length <= 2 * 1024 * 1024 ? { audioBase64: buf.toString("base64") } : {}),
      snippet: `${model} (${voice}) · 情绪：${plan.moodSummary || "自然"} · ${(buf.length / 1024).toFixed(1)} KB`
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      httpStatus: null,
      latencyMs,
      snippet: "",
      error: isAbort
        ? "语音请求超时（>25000ms）"
        : sanitizeHealthMessage(err instanceof Error ? err.message : String(err))
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function createGeminiCustomVoice(
  input: {
    baseUrl?: string;
    apiKey: string;
    model?: string;
    mode: "design" | "remix";
    displayName: string;
    description: string;
    baseVoice?: string;
    languageCode?: string;
    gender?: "female" | "male" | "neutral";
  },
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<GeminiVoiceCreateResult> {
  const startedAt = Date.now();
  const apiKey = cleanString(input.apiKey);
  if (!apiKey) {
    return { ok: false, httpStatus: null, latencyMs: 0, error: "请先填写 Gemini API Key。" };
  }
  const description = cleanString(input.description);
  if (!description) {
    return { ok: false, httpStatus: null, latencyMs: 0, error: "请填写声线描述或微调指令。" };
  }
  if (input.mode === "remix" && !cleanString(input.baseVoice)) {
    return { ok: false, httpStatus: null, latencyMs: 0, error: "Remix 微调需要指定基准声线（如 Leda 或已有 voice_...）。" };
  }

  const baseUrl = (
    cleanString(input.baseUrl) || "https://generativelanguage.googleapis.com"
  ).replace(/\/+$/, "");
  const model = cleanString(input.model) || "gemini-3.8-flash-tts";
  const displayName = cleanString(input.displayName, "CloudSoul Companion Voice").slice(0, 64);

  const voiceBody: Record<string, unknown> = {
    model,
    type: "prompted",
    display_name: displayName,
    prompted:
      input.mode === "remix"
        ? {
            base_voice: cleanString(input.baseVoice),
            input: description.slice(0, 800)
          }
        : {
            input: description.slice(0, 800)
          }
  };
  if (input.mode === "design") {
    voiceBody.gender = input.gender || "female";
    voiceBody.language_code = cleanString(input.languageCode, "zh-CN") || "zh-CN";
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetchImpl(`${baseUrl}/v1beta/voices`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        store: true,
        voice: voiceBody
      }),
      signal: controller.signal
    });
    const latencyMs = Date.now() - startedAt;
    if (!response.ok) {
      const rawErr = await response.text().catch(() => "");
      return {
        ok: false,
        httpStatus: response.status,
        latencyMs,
        error: `Gemini Voices HTTP ${response.status}: ${tidySnippet(rawErr, apiKey)}`
      };
    }
    const payload = (await response.json()) as unknown;
    if (!isRecord(payload)) {
      return { ok: false, httpStatus: response.status, latencyMs, error: "无效的 Voices API 响应" };
    }
    const voiceId = cleanString(payload.id);
    if (!voiceId) {
      return {
        ok: false,
        httpStatus: response.status,
        latencyMs,
        error: `未返回声线 ID：${tidySnippet(JSON.stringify(payload), apiKey)}`
      };
    }
    const extracted = extractGeminiAudioNode(payload);
    let audioBase64: string | undefined;
    let contentType: string | undefined;
    if (extracted) {
      const normalized = normalizeGeminiAudioBuffer(extracted);
      if (normalized.buf.length <= 2 * 1024 * 1024) {
        audioBase64 = normalized.buf.toString("base64");
        contentType = normalized.contentType;
      }
    }
    const promptedObj = isRecord(payload.prompted) ? payload.prompted : null;
    return {
      ok: true,
      httpStatus: response.status,
      latencyMs,
      voiceId,
      displayName: cleanString(payload.display_name, displayName),
      ...(promptedObj && typeof promptedObj.base_voice === "string"
        ? { baseVoice: promptedObj.base_voice }
        : {}),
      ...(audioBase64 ? { audioBase64, contentType } : {})
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      httpStatus: null,
      latencyMs,
      error: isAbort
        ? "声线生成超时（>30000ms）"
        : sanitizeHealthMessage(err instanceof Error ? err.message : String(err))
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function listGeminiCustomVoices(
  input: { baseUrl?: string; apiKey: string },
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<{ ok: boolean; voices: GeminiCustomVoiceSummary[]; error?: string }> {
  const apiKey = cleanString(input.apiKey);
  if (!apiKey) return { ok: false, voices: [], error: "请先填写 Gemini API Key。" };
  const baseUrl = (
    cleanString(input.baseUrl) || "https://generativelanguage.googleapis.com"
  ).replace(/\/+$/, "");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetchImpl(`${baseUrl}/v1beta/voices?type=prompted&page_size=50`, {
      method: "GET",
      headers: { "x-goog-api-key": apiKey },
      signal: controller.signal
    });
    if (!response.ok) {
      const rawErr = await response.text().catch(() => "");
      return {
        ok: false,
        voices: [],
        error: `HTTP ${response.status}: ${tidySnippet(rawErr, apiKey)}`
      };
    }
    const payload = (await response.json()) as unknown;
    const rawList = isRecord(payload) && Array.isArray(payload.voices) ? payload.voices : [];
    const voices: GeminiCustomVoiceSummary[] = [];
    for (const item of rawList) {
      if (!isRecord(item) || typeof item.id !== "string" || !item.id.trim()) continue;
      const prompted = isRecord(item.prompted) ? item.prompted : null;
      voices.push({
        id: item.id.trim(),
        displayName: cleanString(item.display_name, item.id.trim()),
        ...(prompted && typeof prompted.base_voice === "string" ? { baseVoice: prompted.base_voice } : {}),
        ...(prompted && typeof prompted.input === "string" ? { prompt: prompted.input.slice(0, 140) } : {}),
        ...(typeof item.expire_time === "string" ? { expireTime: item.expire_time } : {})
      });
    }
    return { ok: true, voices };
  } catch (err) {
    return {
      ok: false,
      voices: [],
      error: sanitizeHealthMessage(err instanceof Error ? err.message : String(err))
    };
  } finally {
    clearTimeout(timer);
  }
}

const VALID_GEMINI_PREBUILT_VOICES = [
  "Leda",
  "Aoede",
  "Achernar",
  "Vindemiatrix",
  "Zephyr",
  "Sulafat",
  "Kore",
  "Despina",
  "Callirrhoe",
  "Autonoe"
];

function parseVoiceAnalysisJson(rawText: string): Omit<VoiceClipAnalysisResult, "ok" | "latencyMs" | "model" | "error"> | null {
  let text = rawText.trim();
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) text = fenced[1].trim();
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first < 0 || last <= first) return null;
  try {
    const parsed = JSON.parse(text.slice(first, last + 1)) as unknown;
    if (!isRecord(parsed)) return null;
    const voiceDesignPrompt = cleanString(parsed.voiceDesignPrompt).slice(0, 750);
    const baseStyle = cleanString(parsed.baseStyle).slice(0, 260);
    if (!voiceDesignPrompt && !baseStyle) return null;
    const rawPrebuilt = cleanString(parsed.recommendedPrebuilt);
    const recommendedPrebuilt =
      VALID_GEMINI_PREBUILT_VOICES.find((v) => v.toLowerCase() === rawPrebuilt.toLowerCase()) || "Leda";
    const remixInstruction = cleanString(parsed.remixInstruction).slice(0, 420);
    const tags = Array.isArray(parsed.tags)
      ? parsed.tags
          .map((t) => (typeof t === "string" ? t.trim().slice(0, 18) : ""))
          .filter(Boolean)
          .slice(0, 6)
      : [];
    const summary = cleanString(parsed.summary).slice(0, 240);
    return {
      voiceDesignPrompt:
        voiceDesignPrompt ||
        `${baseStyle}. Clear, natural Chinese conversational delivery with expressive warmth.`,
      baseStyle: baseStyle || DEFAULT_TTS_BASE_STYLE,
      recommendedPrebuilt,
      remixInstruction:
        remixInstruction ||
        `Keep the core speaker identity of ${recommendedPrebuilt}, shifting closer to: ${baseStyle || "soft, sweet young female timbre"}.`,
      tags,
      summary
    };
  } catch {
    return null;
  }
}

/**
 * Analyze a short 5–15s reference audio clip using multimodal Gemini (native generateContent
 * with TTS Gemini API key, or configured OpenAI-compatible multimodal LLM endpoints) to
 * reverse-engineer a Gemini 3.8 Voice Design prompt, Remix delta, and `baseStyle`.
 */
export async function analyzeReferenceVoiceClip(
  input: {
    audioBase64: string;
    mimeType: string;
    filename?: string;
    hint?: string;
    geminiApiKey?: string;
    geminiBaseUrl?: string;
    llmEndpoints?: PwaLlmEndpoint[];
  },
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<VoiceClipAnalysisResult> {
  const startedAt = Date.now();
  const cleanB64 = cleanString(input.audioBase64).replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
  if (!cleanB64) {
    return { ok: false, latencyMs: 0, error: "音频数据为空，请重新选择 5–15 秒音频片段。" };
  }
  const approxBytes = Math.floor((cleanB64.length * 3) / 4);
  if (approxBytes > 10 * 1024 * 1024) {
    return { ok: false, latencyMs: 0, error: "参考音频过大（上限 10 MB），请截取 5–15 秒清晰干声片段。" };
  }
  const mimeType = cleanString(input.mimeType, "audio/wav").split(";")[0].trim() || "audio/wav";
  const format = mimeType.includes("mp3") || mimeType.includes("mpeg")
    ? "mp3"
    : mimeType.includes("mp4") || mimeType.includes("m4a")
      ? "mp4"
      : mimeType.includes("ogg")
        ? "ogg"
        : mimeType.includes("webm")
          ? "webm"
          : "wav";

  const prompt = [
    "You are an expert voice casting director and acoustic vocal analyst for Gemini 3.8 TTS.",
    "Carefully listen to the attached reference voice clip and describe ONLY permanent vocal identity (age impression, timbre, pitch register, breathiness, resonance, articulation, speaking cadence, warmth, emotional coloration) — never copy or reference real celebrities or copyrighted character names.",
    "Return ONLY one strict JSON object (no markdown fences):",
    '{"voiceDesignPrompt":"...","baseStyle":"...","recommendedPrebuilt":"Leda","remixInstruction":"...","tags":["..."],"summary":"..."}',
    "- voiceDesignPrompt: 2-3 vivid English sentences crafted for Gemini 3.8 Voice Design (POST /v1beta/voices) to recreate an approximate vocal persona.",
    "- baseStyle: 1 concise English line (<180 chars) for turn-level Gemini speech_metadata.style anchoring.",
    `- recommendedPrebuilt: pick the single closest Gemini studio voice from [${VALID_GEMINI_PREBUILT_VOICES.join(", ")}].`,
    "- remixInstruction: 1-2 English sentences describing relative adjustments from recommendedPrebuilt to approach this reference voice (for Voice Remixing).",
    "- tags: 4-5 short Chinese vocal trait tags (e.g. 清甜少女音, 轻气声, 温暖近耳, 语速轻快).",
    "- summary: 1 concise Chinese sentence describing this voice's character and texture.",
    ...(cleanString(input.hint) ? [`- User refinement preference: ${cleanString(input.hint).slice(0, 240)}`] : [])
  ].join("\n");

  const errors: string[] = [];

  // Path 1: Native Gemini API using the user's Gemini TTS API Key (zero extra setup).
  const gemKey = cleanString(input.geminiApiKey);
  if (gemKey) {
    const baseUrl = (
      cleanString(input.geminiBaseUrl) || "https://generativelanguage.googleapis.com"
    ).replace(/\/+$/, "");
    const geminiModels = ["gemini-2.5-flash", "gemini-2.0-flash"];
    for (const model of geminiModels) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30_000);
      try {
        const resp = await fetchImpl(
          `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-goog-api-key": gemKey
            },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    { text: prompt },
                    { inlineData: { mimeType, data: cleanB64 } }
                  ]
                }
              ],
              generationConfig: { temperature: 0.25 }
            }),
            signal: controller.signal
          }
        );
        if (!resp.ok) {
          const rawErr = await resp.text().catch(() => "");
          errors.push(`${model} HTTP ${resp.status}: ${tidySnippet(rawErr, gemKey)}`);
          continue;
        }
        const payload = (await resp.json()) as unknown;
        const candidates = isRecord(payload) && Array.isArray(payload.candidates) ? payload.candidates : [];
        const parts =
          isRecord(candidates[0]) && isRecord(candidates[0].content) && Array.isArray(candidates[0].content.parts)
            ? candidates[0].content.parts
            : [];
        const textOut = parts
          .map((p) => (isRecord(p) && typeof p.text === "string" ? p.text : ""))
          .join("");
        const parsed = parseVoiceAnalysisJson(textOut);
        if (parsed) {
          return {
            ok: true,
            latencyMs: Date.now() - startedAt,
            model,
            ...parsed
          };
        }
        errors.push(`${model} 未返回有效 JSON`);
      } catch (err) {
        errors.push(sanitizeHealthMessage(err instanceof Error ? err.message : String(err)));
      } finally {
        clearTimeout(timer);
      }
    }
  }

  // Path 2: Configured OpenAI-compatible multimodal LLM endpoints (prefers Gemini/Flash).
  const endpoints = (input.llmEndpoints || []).filter(
    (ep) => ep && ep.enabled !== false && ep.baseUrl?.trim() && ep.model?.trim()
  );
  const ordered = [
    ...endpoints.filter((ep) => /gemini|flash/i.test(ep.model)),
    ...endpoints.filter((ep) => !/gemini|flash/i.test(ep.model))
  ];
  for (const ep of ordered) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const url = buildChatCompletionsUrl(ep.baseUrl).toString();
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (ep.apiKey?.trim()) headers.authorization = `Bearer ${ep.apiKey.trim()}`;
      const resp = await fetchImpl(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: ep.model,
          stream: false,
          temperature: 0.25,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: prompt },
                { type: "input_audio", input_audio: { data: cleanB64, format } }
              ]
            }
          ]
        }),
        signal: controller.signal
      });
      if (!resp.ok) {
        const rawErr = await resp.text().catch(() => "");
        errors.push(`${ep.model} HTTP ${resp.status}: ${tidySnippet(rawErr, ep.apiKey || "")}`);
        continue;
      }
      const payload = (await resp.json()) as unknown;
      const choices = isRecord(payload) && Array.isArray(payload.choices) ? payload.choices : [];
      const msg = isRecord(choices[0]) && isRecord(choices[0].message) ? choices[0].message : null;
      const content = msg?.content;
      const textOut =
        typeof content === "string"
          ? content
          : Array.isArray(content)
            ? content.map((p) => (isRecord(p) && typeof p.text === "string" ? p.text : "")).join("")
            : "";
      const parsed = parseVoiceAnalysisJson(textOut);
      if (parsed) {
        return {
          ok: true,
          latencyMs: Date.now() - startedAt,
          model: ep.model,
          ...parsed
        };
      }
      errors.push(`${ep.model} 未返回有效 JSON`);
    } catch (err) {
      errors.push(sanitizeHealthMessage(err instanceof Error ? err.message : String(err)));
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: errors.join("；") || "请先填写 Gemini API Key 或配置支持音频输入的多模态模型端点。"
  };
}

function sanitizeHealthMessage(value: string, maxLength = 320): string {
  let text = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  text = text.replace(/(https?:\/\/)[^/\s@]+@/gi, "$1[redacted]@");
  text = text.replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [redacted]");
  text = text.replace(/\b(?:sk|pk|rk|ghp|gho|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g, "[redacted]");
  text = text.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[redacted]");
  return text.slice(0, maxLength);
}

function emptyPwaDeploymentHealth(
  checkedUrl: string,
  latencyMs: number,
  error?: string
): PwaDeploymentHealth {
  return {
    ok: false,
    httpStatus: null,
    latencyMs,
    checkedUrl,
    service: "",
    version: "",
    r2Bound: false,
    configSource: "unknown",
    configError: null,
    authEnabled: false,
    llmConfigured: false,
    endpointCount: 0,
    ...(error ? { error } : {})
  };
}

function isBlockedHealthHost(hostname: string): boolean {
  let host = hostname.trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (!host) return true;
  if (
    host === "metadata.google.internal" ||
    host.endsWith(".metadata.google.internal") ||
    host === "metadata"
  ) {
    return true;
  }

  // IPv4 literal (WHATWG URL parsing normalizes integer/hex forms to dotted-quad).
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const parts = host.split(".").map((part) => Number(part));
    if (parts.some((part) => part < 0 || part > 255)) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0 / "this" network
    if (a === 10) return true; // RFC1918
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    // Loopback (127.0.0.0/8) stays allowed for local PWA dev servers.
    return false;
  }

  if (host.includes(":")) {
    const mapped = host.match(/::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
    if (mapped) return isBlockedHealthHost(mapped[1]);
    // Strip zone identifier (fe80::1%25eth0) before hextet checks.
    const bare = host.split("%")[0];
    const first = bare.split(":")[0] || "0";
    const firstValue = parseInt(first, 16);
    if (Number.isFinite(firstValue)) {
      if ((firstValue & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
      if ((firstValue & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
      if ((firstValue & 0xff00) === 0xff00) return true; // multicast
    }
    if (bare === "::" || bare === "0:0:0:0:0:0:0:0") return true; // unspecified
    return false;
  }
  return false;
}

/**
 * Checks a deployed PWA Worker through its public, secret-free `/api/health` endpoint.
 * Only whitelisted health fields are copied into the result; response bodies and headers
 * are never exposed.
 */
export async function checkPwaDeploymentHealth(
  pwaUrl: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}
): Promise<PwaDeploymentHealth> {
  const startedAt = Date.now();
  const rawUrl = typeof pwaUrl === "string" ? pwaUrl.trim() : "";
  if (!rawUrl) {
    return emptyPwaDeploymentHealth("", 0, "PWA access URL is required.");
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return emptyPwaDeploymentHealth("", Date.now() - startedAt, "PWA URL must be a valid http(s) URL.");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    return emptyPwaDeploymentHealth("", Date.now() - startedAt, "PWA URL must be a valid http(s) URL.");
  }
  if (isBlockedHealthHost(url.hostname)) {
    return emptyPwaDeploymentHealth(
      "",
      Date.now() - startedAt,
      "PWA URL points to a private, link-local, or metadata host and is not allowed."
    );
  }

  const checkedUrl = `${url.origin}/api/health`;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return emptyPwaDeploymentHealth(checkedUrl, Date.now() - startedAt, "Fetch API is unavailable.");
  }
  const requestedTimeout = Number(options.timeoutMs);
  const timeoutMs =
    Number.isFinite(requestedTimeout) && requestedTimeout > 0
      ? Math.min(60000, Math.max(1, Math.round(requestedTimeout)))
      : 10000;

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error("__PWA_HEALTH_TIMEOUT__"));
    }, timeoutMs);
  });
  timeout.catch(() => undefined);

  try {
    const response = await Promise.race([
      fetchImpl(checkedUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal
      }),
      timeout
    ]);
    if (!response.ok) {
      const error = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
      return {
        ...emptyPwaDeploymentHealth(checkedUrl, Date.now() - startedAt, sanitizeHealthMessage(error, 280)),
        httpStatus: response.status
      };
    }

    const rawText = await Promise.race([response.text(), timeout]);
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText) as unknown;
    } catch {
      return {
        ...emptyPwaDeploymentHealth(checkedUrl, Date.now() - startedAt),
        httpStatus: response.status,
        error: "Health check returned invalid JSON."
      };
    }
    if (!isRecord(parsed)) {
      return {
        ...emptyPwaDeploymentHealth(checkedUrl, Date.now() - startedAt),
        httpStatus: response.status,
        error: "Health check returned an unexpected response."
      };
    }

    const configError =
      typeof parsed.configError === "string" && parsed.configError.trim()
        ? sanitizeHealthMessage(parsed.configError)
        : null;
    const configSource =
      parsed.configSource === "r2" || parsed.configSource === "env" ? parsed.configSource : "unknown";
    const rawEndpointCount = parsed.endpointCount;
    const endpointCount =
      typeof rawEndpointCount === "number" &&
      Number.isFinite(rawEndpointCount) &&
      rawEndpointCount >= 0
        ? Math.min(Math.floor(rawEndpointCount), 1000)
        : Array.isArray(parsed.endpoints)
          ? Math.min(parsed.endpoints.length, 1000)
          : 0;
    const result: PwaDeploymentHealth = {
      ok: parsed.ok === true,
      httpStatus: response.status,
      latencyMs: Date.now() - startedAt,
      checkedUrl,
      service:
        typeof parsed.service === "string" ? sanitizeHealthMessage(parsed.service, 120) : "",
      version:
        typeof parsed.version === "string" || typeof parsed.version === "number"
          ? sanitizeHealthMessage(String(parsed.version), 80)
          : "",
      r2Bound: parsed.r2Bound === true,
      configSource,
      configError,
      authEnabled: parsed.authEnabled === true,
      llmConfigured: parsed.llmConfigured === true,
      endpointCount
    };
    if (!result.ok) result.error = "Health endpoint reported an unhealthy status.";
    return result;
  } catch (err) {
    const isTimeout =
      timedOut || (err instanceof Error && err.message === "__PWA_HEALTH_TIMEOUT__");
    const message = isTimeout
      ? `Health check timed out after ${timeoutMs} ms.`
      : err instanceof Error
        ? err.message
        : String(err);
    return emptyPwaDeploymentHealth(
      checkedUrl,
      Date.now() - startedAt,
      sanitizeHealthMessage(message, 280)
    );
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

interface JsoncBaseNode {
  start: number;
  end: number;
}

interface JsoncStringNode extends JsoncBaseNode {
  type: "string";
  value: string;
}

interface JsoncNumberNode extends JsoncBaseNode {
  type: "number";
  value: number;
}

interface JsoncBooleanNode extends JsoncBaseNode {
  type: "boolean";
  value: boolean;
}

interface JsoncNullNode extends JsoncBaseNode {
  type: "null";
  value: null;
}

interface JsoncObjectNode extends JsoncBaseNode {
  type: "object";
  properties: Array<{ key: string; value: JsoncNode }>;
}

interface JsoncArrayNode extends JsoncBaseNode {
  type: "array";
  items: JsoncNode[];
}

type JsoncNode =
  | JsoncStringNode
  | JsoncNumberNode
  | JsoncBooleanNode
  | JsoncNullNode
  | JsoncObjectNode
  | JsoncArrayNode;

interface JsoncParserState {
  text: string;
  index: number;
}

function skipJsoncTrivia(state: JsoncParserState): void {
  const text = state.text;
  while (state.index < text.length) {
    const ch = text[state.index];
    if (
      ch === " " ||
      ch === "\t" ||
      ch === "\r" ||
      ch === "\n" ||
      (state.index === 0 && ch === "\ufeff")
    ) {
      state.index += 1;
      continue;
    }
    if (ch === "/" && text[state.index + 1] === "/") {
      state.index += 2;
      while (state.index < text.length && text[state.index] !== "\n" && text[state.index] !== "\r") {
        state.index += 1;
      }
      continue;
    }
    if (ch === "/" && text[state.index + 1] === "*") {
      state.index += 2;
      while (
        state.index < text.length &&
        !(text[state.index] === "*" && text[state.index + 1] === "/")
      ) {
        state.index += 1;
      }
      if (state.index >= text.length) throw new Error("Unterminated JSONC block comment.");
      state.index += 2;
      continue;
    }
    break;
  }
}

function parseJsoncString(state: JsoncParserState): JsoncStringNode {
  const text = state.text;
  const start = state.index;
  if (text[state.index] !== '"') throw new Error("Expected a JSONC string.");
  state.index += 1;
  let escaped = false;
  while (state.index < text.length) {
    const ch = text[state.index];
    if (escaped) {
      escaped = false;
      state.index += 1;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      state.index += 1;
      continue;
    }
    if (ch === '"') {
      state.index += 1;
      let value: unknown;
      try {
        value = JSON.parse(text.slice(start, state.index)) as unknown;
      } catch {
        throw new Error("Invalid JSONC string literal.");
      }
      if (typeof value !== "string") throw new Error("Invalid JSONC string literal.");
      return { type: "string", start, end: state.index, value };
    }
    if (ch.charCodeAt(0) < 0x20) throw new Error("Unescaped control character in JSONC string.");
    state.index += 1;
  }
  throw new Error("Unterminated JSONC string.");
}

function parseJsoncValue(state: JsoncParserState): JsoncNode {
  skipJsoncTrivia(state);
  const text = state.text;
  if (state.index >= text.length) throw new Error("Unexpected end of JSONC input.");
  const ch = text[state.index];
  if (ch === "{") return parseJsoncObject(state);
  if (ch === "[") return parseJsoncArray(state);
  if (ch === '"') return parseJsoncString(state);
  for (const literal of ["true", "false", "null"] as const) {
    if (text.startsWith(literal, state.index)) {
      const start = state.index;
      state.index += literal.length;
      if (literal === "null") return { type: "null", start, end: state.index, value: null };
      return { type: "boolean", start, end: state.index, value: literal === "true" };
    }
  }
  const numberMatch =
    /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(state.index)) ?? null;
  if (numberMatch) {
    const value = Number(numberMatch[0]);
    if (Number.isFinite(value)) {
      const start = state.index;
      state.index += numberMatch[0].length;
      return { type: "number", start, end: state.index, value };
    }
  }
  throw new Error("Unexpected token in JSONC input.");
}

function parseJsoncObject(state: JsoncParserState): JsoncObjectNode {
  const text = state.text;
  const start = state.index;
  state.index += 1;
  const properties: JsoncObjectNode["properties"] = [];
  skipJsoncTrivia(state);
  if (text[state.index] === "}") {
    state.index += 1;
    return { type: "object", start, end: state.index, properties };
  }
  while (state.index < text.length) {
    skipJsoncTrivia(state);
    const key = parseJsoncString(state).value;
    skipJsoncTrivia(state);
    if (text[state.index] !== ":") throw new Error("Expected ':' in JSONC object.");
    state.index += 1;
    const value = parseJsoncValue(state);
    properties.push({ key, value });
    skipJsoncTrivia(state);
    if (text[state.index] === ",") {
      state.index += 1;
      skipJsoncTrivia(state);
      if (text[state.index] === "}") {
        state.index += 1;
        return { type: "object", start, end: state.index, properties };
      }
      continue;
    }
    if (text[state.index] === "}") {
      state.index += 1;
      return { type: "object", start, end: state.index, properties };
    }
    throw new Error("Expected ',' or '}' in JSONC object.");
  }
  throw new Error("Unterminated JSONC object.");
}

function parseJsoncArray(state: JsoncParserState): JsoncArrayNode {
  const text = state.text;
  const start = state.index;
  state.index += 1;
  const items: JsoncNode[] = [];
  skipJsoncTrivia(state);
  if (text[state.index] === "]") {
    state.index += 1;
    return { type: "array", start, end: state.index, items };
  }
  while (state.index < text.length) {
    items.push(parseJsoncValue(state));
    skipJsoncTrivia(state);
    if (text[state.index] === ",") {
      state.index += 1;
      skipJsoncTrivia(state);
      if (text[state.index] === "]") {
        state.index += 1;
        return { type: "array", start, end: state.index, items };
      }
      continue;
    }
    if (text[state.index] === "]") {
      state.index += 1;
      return { type: "array", start, end: state.index, items };
    }
    throw new Error("Expected ',' or ']' in JSONC array.");
  }
  throw new Error("Unterminated JSONC array.");
}

function parseJsoncDocument(text: string): JsoncNode | null {
  try {
    const state: JsoncParserState = { text, index: 0 };
    const root = parseJsoncValue(state);
    skipJsoncTrivia(state);
    return state.index === text.length ? root : null;
  } catch {
    return null;
  }
}

function jsoncPropertyValue(node: JsoncNode | undefined, key: string): JsoncNode | undefined {
  if (!node || node.type !== "object") return undefined;
  for (let index = node.properties.length - 1; index >= 0; index -= 1) {
    const property = node.properties[index];
    if (property.key === key) return property.value;
  }
  return undefined;
}

function jsoncStringProperty(node: JsoncNode | undefined, key: string): string | undefined {
  const value = jsoncPropertyValue(node, key);
  return value?.type === "string" ? value.value : undefined;
}

/** Reads the managed R2 bucket and VAULT_PREFIX from wrangler.jsonc without modifying it. */
export function readWranglerR2Summary(wranglerPath: string): WranglerR2Summary | null {
  let text: string;
  try {
    text = fs.readFileSync(wranglerPath, "utf8");
  } catch {
    return null;
  }
  const root = parseJsoncDocument(text);
  if (!root || root.type !== "object") return null;

  const summary: WranglerR2Summary = {};
  const vaultPrefix =
    jsoncStringProperty(jsoncPropertyValue(root, "vars"), "VAULT_PREFIX") ??
    jsoncStringProperty(root, "VAULT_PREFIX");
  if (vaultPrefix !== undefined) summary.vaultPrefix = vaultPrefix;

  const buckets = jsoncPropertyValue(root, "r2_buckets");
  if (buckets?.type === "array") {
    const objects = buckets.items.filter(
      (item): item is JsoncObjectNode => item.type === "object"
    );
    const boundBucket = objects.find(
      (item) => jsoncStringProperty(item, "binding") === "VAULT_BUCKET"
    );
    const target =
      boundBucket ??
      objects.find((item) => jsoncStringProperty(item, "bucket_name") !== undefined);
    const bucketName = target ? jsoncStringProperty(target, "bucket_name") : undefined;
    if (bucketName !== undefined) summary.bucketName = bucketName;
  }
  return summary;
}

function writeTextFileAtomically(
  filePath: string,
  content: string,
  newFileMode?: number
): void {
  const directory = path.dirname(filePath);
  fs.mkdirSync(directory, { recursive: true });
  const tempPath = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`
  );
  try {
    let existingMode: number | undefined;
    try {
      existingMode = fs.statSync(filePath).mode & 0o777;
    } catch {
      existingMode = undefined;
    }
    fs.writeFileSync(tempPath, content, {
      encoding: "utf8",
      mode: existingMode ?? newFileMode ?? 0o666
    });
    fs.renameSync(tempPath, filePath);
  } catch (err) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // Best-effort cleanup only; never include file contents in error paths.
    }
    throw err;
  }
}

const DEV_VARS_KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function encodeDevVarsValue(value: string): string {
  return /^[A-Za-z0-9._~+/:@%=-]*$/.test(value) ? value : JSON.stringify(value);
}

function replaceDevVarsAssignment(
  line: string,
  keyName: string,
  encodedValue: string
): string | null {
  const match = new RegExp(`^(\\s*(?:export\\s+)?${keyName}(?:\\s*=\\s*))(.*)$`).exec(line);
  if (!match) return null;
  const prefix = match[1];
  const rest = match[2];

  let quote = "";
  let escaped = false;
  let commentIndex = -1;
  for (let index = 0; index < rest.length; index += 1) {
    const ch = rest[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote === '"' && ch === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (index === 0 || /\s/.test(rest[index - 1]))) {
      commentIndex = index;
      break;
    }
  }

  const beforeComment = commentIndex === -1 ? rest : rest.slice(0, commentIndex);
  const comment = commentIndex === -1 ? "" : rest.slice(commentIndex);
  const trailingWhitespace = /[ \t]*$/.exec(beforeComment)?.[0] ?? "";
  const gap = trailingWhitespace || (comment ? " " : "");
  return `${prefix}${encodedValue}${gap}${comment}`;
}

/**
 * Updates only one assignment in `.dev.vars`, preserving comments, unrelated lines and
 * line-ending style. When the target is absent, an optional example file is used as the
 * initial template. The file's contents are never returned or logged.
 */
export function upsertDevVarsKey(
  filePath: string,
  keyName: string,
  keyValue: string,
  examplePath?: string
): { created: boolean; updated: boolean } {
  if (!DEV_VARS_KEY_NAME.test(keyName)) {
    throw new Error("Invalid .dev.vars key name.");
  }
  if (typeof keyValue !== "string" || /[\r\n\0]/.test(keyValue)) {
    throw new Error("Invalid .dev.vars key value.");
  }

  let existed = true;
  let original = "";
  try {
    original = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      existed = false;
    } else {
      throw err;
    }
  }
  if (!existed && examplePath) {
    try {
      original = fs.readFileSync(examplePath, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }

  const encodedValue = encodeDevVarsValue(keyValue);
  const parts = original.split(/(\r\n|\n|\r)/);
  let replaced = false;
  for (let index = 0; index < parts.length; index += 2) {
    const replacedLine = replaceDevVarsAssignment(parts[index], keyName, encodedValue);
    if (replacedLine === null) continue;
    replaced = true;
    parts[index] = replacedLine;
  }
  let next = parts.join("");
  if (!replaced) {
    const eol = original.includes("\r\n")
      ? "\r\n"
      : original.includes("\n")
        ? "\n"
        : original.includes("\r")
          ? "\r"
          : "\n";
    const line = `${keyName}=${encodedValue}`;
    if (next.length === 0) {
      next = `${line}${eol}`;
    } else {
      const hasTrailingEol = /(?:\r\n|\n|\r)$/.test(next);
      next = `${next}${hasTrailingEol ? "" : eol}${line}${eol}`;
    }
  }

  const updated = next !== original;
  if (!existed || updated) writeTextFileAtomically(filePath, next, existed ? undefined : 0o600);
  return { created: !existed, updated };
}

/**
 * Synchronizes the VAULT_PREFIX and managed R2 bucket_name string literals while leaving
 * all comments, whitespace and unrelated JSONC text untouched.
 */
export function syncWranglerR2Config(
  wranglerPath: string,
  bucketName: string,
  vaultPrefix: string
): { changed: boolean } {
  if (typeof bucketName !== "string" || !bucketName.trim()) {
    throw new Error("R2 bucket name is required.");
  }
  if (typeof vaultPrefix !== "string" || !vaultPrefix.trim()) {
    throw new Error("VAULT_PREFIX is required.");
  }
  let text: string;
  try {
    text = fs.readFileSync(wranglerPath, "utf8");
  } catch {
    throw new Error("Could not read wrangler.jsonc.");
  }
  const root = parseJsoncDocument(text);
  if (!root || root.type !== "object") {
    throw new Error("wrangler.jsonc is not valid JSONC.");
  }

  const prefixNode =
    jsoncPropertyValue(jsoncPropertyValue(root, "vars"), "VAULT_PREFIX") ??
    jsoncPropertyValue(root, "VAULT_PREFIX");
  if (!prefixNode || prefixNode.type !== "string") {
    throw new Error("VAULT_PREFIX was not found in wrangler.jsonc.");
  }

  const buckets = jsoncPropertyValue(root, "r2_buckets");
  if (!buckets || buckets.type !== "array") {
    throw new Error("r2_buckets was not found in wrangler.jsonc.");
  }
  const bucketObjects = buckets.items.filter(
    (item): item is JsoncObjectNode => item.type === "object"
  );
  const boundBucket = bucketObjects.find(
    (item) => jsoncStringProperty(item, "binding") === "VAULT_BUCKET"
  );
  const targetBucket =
    boundBucket ??
    bucketObjects.find((item) => jsoncPropertyValue(item, "bucket_name")?.type === "string");
  const bucketNode = targetBucket ? jsoncPropertyValue(targetBucket, "bucket_name") : undefined;
  if (!bucketNode || bucketNode.type !== "string") {
    throw new Error("bucket_name was not found in wrangler.jsonc.");
  }

  const replacements = [
    { node: prefixNode, value: vaultPrefix },
    { node: bucketNode, value: bucketName }
  ].sort((a, b) => b.node.start - a.node.start);
  let next = text;
  for (const replacement of replacements) {
    next =
      next.slice(0, replacement.node.start) +
      JSON.stringify(replacement.value) +
      next.slice(replacement.node.end);
  }
  if (next === text) return { changed: false };
  writeTextFileAtomically(wranglerPath, next);
  return { changed: true };
}
