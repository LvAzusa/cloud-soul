import { normalizePersonaBehaviors, type PersonaBehavior, canonicalJson, normalizeBackgroundPolicy, pushPrivacyMode, type BackgroundModelPolicy, type PushPrivacyMode } from "../types.js";
export type { BackgroundModelPolicy, BackgroundPurpose } from "../types.js";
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
import {
  ObjectStoragePreconditionError,
  type ObjectStorageAdapter,
  type ObjectWriteConditions
} from "./object-storage.js";
import {
  DEFAULT_TTS_BASE_STYLE,
  buildLocalDirectedSpeech,
  type DirectedSpeechSegment
} from "./tts-emotion.js";

export const PWA_CONFIG_REL_KEY = "pwa/runtime-config.enc.json";
export const PWA_APPROVALS_PREFIX = "pwa/approvals/";
export const PWA_APPROVAL_INDEX_KEY = "pwa/approvals/index.json";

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

export const PWA_APPROVAL_STATUSES = [
  "pending",
  "applying",
  "local_applied",
  "sync_pending",
  "approved",
  "rejected",
  "cancelled",
  "needs_review"
] as const;

export type PwaApprovalAction = (typeof PWA_APPROVAL_ACTIONS)[number];
export type PwaApprovalStatus = (typeof PWA_APPROVAL_STATUSES)[number];
export type PwaApprovalDecision = "approved" | "rejected";

export type PwaApiProfileKind = "openai-compat" | "gemini" | "dashscope" | "openai";

export interface PwaApiProfile {
  id: string;
  name: string;
  kind: PwaApiProfileKind;
  baseUrl: string;
  apiKey: string;
  cachedModels?: string[];
  modelsFetchedAt?: string;
  updatedAt?: string;
}

export interface PwaApiProfileUpdate {
  id?: string;
  name?: string;
  kind?: PwaApiProfileKind;
  baseUrl?: string | null;
  apiKey?: string | null;
  keepExistingKey?: boolean;
  cachedModels?: string[];
  modelsFetchedAt?: string | null;
}

export interface RedactedPwaApiProfile {
  id: string;
  name: string;
  kind: PwaApiProfileKind;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyHint: string;
  cachedModels: string[];
  modelsFetchedAt?: string;
  updatedAt?: string;
}

export interface ProviderModelOption {
  id: string;
  group: "live" | "preset";
  tag?: string;
}

export interface ProviderModelListResult {
  ok: boolean;
  models: ProviderModelOption[];
  liveCount: number;
  latencyMs: number;
  source?: string;
  warning?: string;
  error?: string;
}

export interface PwaLlmEndpoint {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  enabled: boolean;
  credentialId?: string;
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

export type PwaTtsProvider = "gemini-tts" | "qwen-tts" | "openai-tts";
export type PwaTtsFallbackType = "none" | "gemini-tts" | "qwen-tts" | "openai-tts";
export type PwaTtsEmotionMode = "local" | "llm" | "off";

export interface PwaTtsFallbackConfig {
  type: PwaTtsFallbackType;
  baseUrl?: string;
  apiKey?: string;
  voiceId?: string;
  model?: string;
  credentialId?: string;
}

export interface PwaPersonaVoiceOverride {
  provider?: PwaTtsProvider;
  baseUrl?: string;
  apiKey?: string;
  credentialId?: string;
  model?: string;
  voiceId?: string;
  baseStyle?: string;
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
  credentialId?: string;
  fallback: PwaTtsFallbackConfig;
  personaVoices?: Record<string, PwaPersonaVoiceOverride>;
}

export interface PwaSttConfig {
  enabled: boolean;
  endpointId?: string;
}

export type PwaStageDirectionLevel = "none" | "concise" | "balanced" | "vivid";
export type PwaReplyCadence = "burst" | "single";
export type PwaReplyLength = "short" | "medium" | "free";
export type PwaEmojiPolicy = "ban" | "minimal" | "allow";
export type PwaVoiceAutoMode = "manual" | "always" | "probability" | "emotional";
export type PwaAutoMemorySensitivity = "low" | "medium" | "high";

export interface PwaExpressionConfig {
  personas?: Record<string, PersonaBehavior>;
  stickerProbability: number;
  voiceAutoMode: PwaVoiceAutoMode;
  voiceAutoProbability: number;
  stageDirectionLevel: PwaStageDirectionLevel;
  replyCadence: PwaReplyCadence;
  replyLength: PwaReplyLength;
  emojiPolicy: PwaEmojiPolicy;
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
  privacyMode?: PushPrivacyMode;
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
  apiProfiles?: PwaApiProfile[];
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
  backgroundPolicy?: BackgroundModelPolicy;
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
  payloadHash?: string;
  clientRequestId?: string;
  clientInstallationId?: string;
  targetBaseVersion?: number;
  status: PwaApprovalStatus;
  requestedByDevice: string;
  requestedAt: string;
  operationId?: string;
  claimedByDevice?: string;
  claimedAt?: string;
  localAppliedAt?: string;
  syncError?: string;
  resolvedAt?: string;
  resolvedByDevice?: string;
  resolutionNote?: string;
}

export interface PwaApprovalIndexEntry {
  id: string;
  personaId: string;
  action: PwaApprovalAction;
  targetId: string;
  targetTitle: string;
  status: PwaApprovalStatus;
  requestedAt: string;
  updatedAt: string;
  objectEtag: string;
  payloadHash?: string;
  clientRequestId?: string;
}

export interface PwaApprovalIndex {
  schemaVersion: 2;
  revision: number;
  updatedAt: string;
  pendingCount: number;
  entries: PwaApprovalIndexEntry[];
}

export interface PwaLlmEndpointUpdate extends Partial<Omit<PwaLlmEndpoint, "apiKey" | "credentialId">> {
  apiKey?: string | null;
  credentialId?: string | null;
  keepExistingKey?: boolean;
}

export interface PwaTtsFallbackUpdate extends Partial<Omit<PwaTtsFallbackConfig, "apiKey" | "credentialId">> {
  apiKey?: string | null;
  credentialId?: string | null;
  keepExistingKey?: boolean;
}

export interface PwaTtsUpdate {
  enabled?: boolean;
  autoPlay?: boolean;
  provider?: PwaTtsProvider;
  baseUrl?: string | null;
  apiKey?: string | null;
  credentialId?: string | null;
  keepExistingKey?: boolean;
  model?: string;
  voiceId?: string;
  baseStyle?: string | null;
  emotionMode?: PwaTtsEmotionMode;
  fallback?: PwaTtsFallbackUpdate;
  personaVoices?: Record<
    string,
    {
      provider?: PwaTtsProvider | null;
      baseUrl?: string | null;
      apiKey?: string | null;
      credentialId?: string | null;
      model?: string | null;
      voiceId?: string | null;
      baseStyle?: string | null;
    } | null
  >;
}

export interface PwaSttUpdate {
  enabled?: boolean;
  endpointId?: string | null;
}

export type PwaExpressionUpdate = Partial<PwaExpressionConfig>;

export interface PwaWebPushUpdate {
  privacyMode?: PushPrivacyMode;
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
  apiProfiles?: PwaApiProfileUpdate[];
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
  backgroundPolicy?: Partial<BackgroundModelPolicy>;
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
  credentialId?: string;
}

export interface RedactedPwaRuntimeConfig {
  schemaVersion: 1;
  pwaUrl?: string;
  summaryEndpointId?: string;
  apiProfiles: RedactedPwaApiProfile[];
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
    credentialId?: string;
    personaVoices?: Record<
      string,
      {
        provider?: PwaTtsProvider;
        baseUrl?: string;
        hasApiKey: boolean;
        apiKeyHint: string;
        credentialId?: string;
        model?: string;
        voiceId?: string;
        baseStyle?: string;
      }
    >;
    fallback: {
      type: PwaTtsFallbackType;
      baseUrl: string;
      hasApiKey: boolean;
      apiKeyHint: string;
      voiceId: string;
      model: string;
      credentialId?: string;
    };
  };
  stt: {
    enabled: boolean;
    endpointId: string;
  };
  expression: PwaExpressionConfig;
  backgroundPolicy: BackgroundModelPolicy;
  webPush: {
    privacyMode: PushPrivacyMode;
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
  targetModel?: string;
  kind?: "design" | "remix" | "clone";
}

export interface GeminiVoiceCreateResult {
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  voiceId?: string;
  displayName?: string;
  baseVoice?: string;
  targetModel?: string;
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
    stageDirectionLevel: "none",
    replyCadence: "burst",
    replyLength: "medium",
    emojiPolicy: "minimal",
    autoMemorySensitivity: "high",
    proactiveDailyCap: 2,
    quietHoursStart: "23:30",
    quietHoursEnd: "08:30"
  };
}

export function createDefaultPwaWebPushConfig(): PwaWebPushConfig {
  return {
    enabled: false,
    privacyMode: "private",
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
    backgroundPolicy: normalizeBackgroundPolicy(),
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
): Promise<{ config: PwaRuntimeConfig; envelope: PwaEncryptedConfigEnvelope; etag: string } | null> {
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
  return { config, envelope, etag: stored.etag };
}

export async function savePwaRuntimeConfig(
  storage: ObjectStorageAdapter,
  masterKey: string,
  config: PwaRuntimeConfig,
  conditions?: { ifMatch?: string; ifNoneMatch?: string }
): Promise<PwaEncryptedConfigEnvelope> {
  const envelope = encryptPwaRuntimeConfig(config, masterKey);
  await storage.putObject(
    PWA_CONFIG_REL_KEY,
    JSON.stringify(envelope, null, 2) + "\n",
    "application/json", conditions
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

function defaultBaseUrlForProfileKind(kind: PwaApiProfileKind): string {
  if (kind === "gemini") return "https://generativelanguage.googleapis.com";
  if (kind === "dashscope") return "https://dashscope.aliyuncs.com";
  if (kind === "openai") return "https://api.openai.com/v1";
  return "";
}

function normalizeProfileKind(raw: unknown, fallback: PwaApiProfileKind = "openai-compat"): PwaApiProfileKind {
  const val = cleanString(raw);
  if (val === "gemini" || val === "dashscope" || val === "openai" || val === "openai-compat") {
    return val;
  }
  return fallback;
}

export function resolveProfileBaseUrlForSlot(
  profile: Pick<PwaApiProfile, "kind" | "baseUrl">,
  slot: "llm" | "tts-gemini" | "tts-qwen" | "tts-openai"
): string {
  const raw = cleanString(profile.baseUrl, defaultBaseUrlForProfileKind(profile.kind)).replace(/\/+$/, "");
  if (!raw) return "";
  if (slot === "tts-qwen") return normalizeQwenDashScopeOrigin(raw);
  if (slot === "tts-gemini") {
    try {
      const u = new URL(raw);
      if (/\/v1beta\/openai(\/.*)?$/i.test(u.pathname) || /\/v1beta(\/.*)?$/i.test(u.pathname)) {
        return u.origin;
      }
    } catch {
      // keep raw
    }
    return raw;
  }
  if (slot === "llm") {
    if (profile.kind === "dashscope") {
      const origin = normalizeQwenDashScopeOrigin(raw);
      return /\/compatible-mode/i.test(raw) ? raw : `${origin}/compatible-mode/v1`;
    }
    if (profile.kind === "gemini") {
      try {
        const u = new URL(raw);
        if (!/\/openai/i.test(u.pathname)) return `${u.origin}/v1beta/openai`;
      } catch {
        // keep raw
      }
    }
  }
  return raw;
}

function normalizeApiProfile(
  input: unknown,
  existing: PwaApiProfile | undefined,
  usedIds: Set<string>,
  now: string
): PwaApiProfile {
  const source = isRecord(input) ? input : {};
  const requestedId =
    cleanString(source.id) || existing?.id || `cred-${createUlid().slice(-8).toLowerCase()}`;
  let id = requestedId;
  let suffix = 2;
  while (usedIds.has(id)) {
    id = `${requestedId}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(id);

  const kind = normalizeProfileKind(source.kind, existing?.kind ?? "openai-compat");
  const rawBase = hasOwn(source, "baseUrl")
    ? cleanString(source.baseUrl).replace(/\/+$/, "")
    : cleanString(existing?.baseUrl, defaultBaseUrlForProfileKind(kind)).replace(/\/+$/, "");
  const baseUrl = rawBase || defaultBaseUrlForProfileKind(kind);
  if (baseUrl) {
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
    } catch {
      throw new PwaConfigError("API profile baseUrl must be a valid http(s) URL.", 400);
    }
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
      throw new PwaConfigError("API profile baseUrl must be a valid http(s) URL.", 400);
    }
  }

  let apiKey = "";
  if (source.apiKey === null) {
    apiKey = "";
  } else if (typeof source.apiKey === "string" && source.apiKey.trim()) {
    apiKey = source.apiKey.trim().slice(0, 512);
  } else if (source.keepExistingKey === false) {
    apiKey = "";
  } else if (existing?.apiKey) {
    const nextOrigin = normalizedUrlOrigin(baseUrl || defaultBaseUrlForProfileKind(kind));
    const savedOrigin = normalizedUrlOrigin(
      existing.baseUrl || defaultBaseUrlForProfileKind(existing.kind)
    );
    if (!nextOrigin || !savedOrigin || nextOrigin !== savedOrigin) {
      throw new PwaConfigError(
        "API profile Base URL changed; please re-enter the API key for the new host",
        400
      );
    }
    apiKey = existing.apiKey;
  }

  const rawModels = Array.isArray(source.cachedModels)
    ? source.cachedModels
    : Array.isArray(existing?.cachedModels)
      ? existing!.cachedModels!
      : [];
  const cachedModels = Array.from(
    new Set(
      rawModels
        .map((m) => (typeof m === "string" ? m.trim().slice(0, 140) : ""))
        .filter(Boolean)
    )
  ).slice(0, 200);
  const modelsFetchedAt = hasOwn(source, "modelsFetchedAt")
    ? optionalText(source.modelsFetchedAt, 64)
    : optionalText(existing?.modelsFetchedAt, 64);

  return {
    id,
    name: cleanString(source.name, existing?.name || id).slice(0, 64),
    kind,
    baseUrl,
    apiKey,
    ...(cachedModels.length > 0 ? { cachedModels } : {}),
    ...(modelsFetchedAt ? { modelsFetchedAt } : {}),
    updatedAt: existing?.updatedAt && !hasOwn(source, "apiKey") && !hasOwn(source, "baseUrl")
      ? existing.updatedAt
      : now
  };
}

function normalizeEndpoint(
  input: unknown,
  existing: PwaLlmEndpoint | undefined,
  usedIds: Set<string>,
  prefix: string,
  keepFallback?: PwaLlmEndpoint,
  profileById?: Map<string, PwaApiProfile>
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

  const credentialId = hasOwn(source, "credentialId")
    ? optionalText(source.credentialId, 120)
    : optionalText(existing?.credentialId, 120);
  const linkedProfile = credentialId && profileById ? profileById.get(credentialId) : undefined;

  const keepExistingKey = source.keepExistingKey === true;
  const preserved = existing ?? (keepExistingKey ? keepFallback : undefined);
  const suppliedKey = cleanString(source.apiKey);
  const rawBaseUrl = hasOwn(source, "baseUrl")
    ? cleanString(source.baseUrl).replace(/\/+$/, "")
    : cleanString(existing?.baseUrl || "").replace(/\/+$/, "");
  const baseUrl =
    linkedProfile && (!rawBaseUrl || (hasOwn(source, "credentialId") && credentialId !== existing?.credentialId))
      ? resolveProfileBaseUrlForSlot(linkedProfile, "llm")
      : rawBaseUrl || (linkedProfile ? resolveProfileBaseUrlForSlot(linkedProfile, "llm") : "");
  let apiKey = suppliedKey;
  if (!apiKey && linkedProfile?.apiKey) {
    apiKey = linkedProfile.apiKey;
  } else if (!apiKey && preserved?.apiKey) {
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
    enabled: typeof source.enabled === "boolean" ? source.enabled : (existing?.enabled ?? true),
    ...(linkedProfile ? { credentialId: linkedProfile.id } : {})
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

  const now = ctx.now ?? new Date().toISOString();
  const existingProfiles = Array.isArray(existing.apiProfiles)
    ? existing.apiProfiles.filter((p): p is PwaApiProfile => isRecord(p) && typeof p.id === "string")
    : [];
  const existingProfileById = new Map<string, PwaApiProfile>();
  for (const profile of existingProfiles) {
    if (profile.id && !existingProfileById.has(profile.id)) {
      existingProfileById.set(profile.id, profile);
    }
  }
  const usedProfileIds = new Set<string>();
  const apiProfiles: PwaApiProfile[] = Array.isArray(update.apiProfiles)
    ? update.apiProfiles.map((raw) => {
        const rawObj = isRecord(raw) ? raw : {};
        const reqId = cleanString(rawObj.id);
        return normalizeApiProfile(raw, reqId ? existingProfileById.get(reqId) : undefined, usedProfileIds, now);
      })
    : existingProfiles.map((p) => normalizeApiProfile(p, p, usedProfileIds, now));
  const profileById = new Map<string, PwaApiProfile>(apiProfiles.map((p) => [p.id, p]));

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
    existingPrimary,
    profileById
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
          positionalMatch,
          profileById
        )
      );
    }
  } else {
    fallbacks = [];
    for (const fallback of existingFallbacks) {
      fallbacks.push(
        normalizeEndpoint(fallback, fallback, usedIds, "fallback", fallback, profileById)
      );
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
    existingTts.provider === "gemini-tts" ||
    existingTts.provider === "qwen-tts" ||
    existingTts.provider === "openai-tts";
  const legacyMigratedFromFallback =
    !hasTopLevelProvider &&
    (existingTtsFallback.type === "gemini-tts" ||
      existingTtsFallback.type === "qwen-tts" ||
      existingTtsFallback.type === "openai-tts");

  const prevProvider: PwaTtsProvider =
    existingTts.provider === "openai-tts"
      ? "openai-tts"
      : existingTts.provider === "qwen-tts"
        ? "qwen-tts"
        : existingTts.provider === "gemini-tts"
          ? "gemini-tts"
          : legacyMigratedFromFallback && existingTtsFallback.type === "openai-tts"
            ? "openai-tts"
            : legacyMigratedFromFallback && existingTtsFallback.type === "qwen-tts"
              ? "qwen-tts"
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
  const provider: PwaTtsProvider =
    rawProvider === "openai-tts"
      ? "openai-tts"
      : rawProvider === "qwen-tts"
        ? "qwen-tts"
        : "gemini-tts";
  const defaultOriginForProvider = (p: PwaTtsProvider | PwaTtsFallbackType) =>
    p === "openai-tts"
      ? "https://api.openai.com"
      : p === "qwen-tts"
        ? "https://dashscope.aliyuncs.com"
        : "https://generativelanguage.googleapis.com";
  const defaultModelForProvider = (p: PwaTtsProvider | PwaTtsFallbackType) =>
    p === "openai-tts"
      ? "tts-1"
      : p === "qwen-tts"
        ? "qwen3-tts-instruct-flash"
        : "gemini-3.8-flash-tts";
  const defaultVoiceForProvider = (p: PwaTtsProvider | PwaTtsFallbackType) =>
    p === "openai-tts" ? "nova" : p === "qwen-tts" ? "Cherry" : "Leda";
  const defaultPrimaryOrigin = defaultOriginForProvider(provider);
  const prevPrimaryDefaultOrigin = defaultOriginForProvider(prevProvider);

  const prevTtsCredentialId = optionalText(existingTts.credentialId, 120);
  const ttsCredentialId =
    updateTts && hasOwn(updateTts, "credentialId")
      ? optionalText(updateTts.credentialId, 120)
      : prevTtsCredentialId;
  const linkedTtsProfile = ttsCredentialId ? profileById.get(ttsCredentialId) : undefined;
  const ttsSlotKind =
    provider === "qwen-tts" ? "tts-qwen" : provider === "openai-tts" ? "tts-openai" : "tts-gemini";

  const rawTtsBaseUrl =
    updateTts && hasOwn(updateTts, "baseUrl")
      ? normalizeOptionalHttpUrl(updateTts.baseUrl, "TTS base URL")
      : prevBaseUrl;
  const ttsBaseUrl =
    linkedTtsProfile &&
    (!rawTtsBaseUrl ||
      (updateTts && hasOwn(updateTts, "credentialId") && ttsCredentialId !== prevTtsCredentialId))
      ? resolveProfileBaseUrlForSlot(linkedTtsProfile, ttsSlotKind)
      : rawTtsBaseUrl;

  let ttsApiKey = prevApiKey;
  if (updateTts) {
    if (updateTts.apiKey === null) {
      ttsApiKey = "";
    } else if (typeof updateTts.apiKey === "string" && updateTts.apiKey.trim()) {
      ttsApiKey = updateTts.apiKey.trim().slice(0, 512);
    } else if (linkedTtsProfile?.apiKey) {
      ttsApiKey = linkedTtsProfile.apiKey;
    } else if (updateTts.keepExistingKey === false) {
      ttsApiKey = "";
    } else {
      const prevOrigin = normalizedUrlOrigin(prevBaseUrl || prevPrimaryDefaultOrigin);
      const nextOrigin = normalizedUrlOrigin(ttsBaseUrl || defaultPrimaryOrigin);
      if (prevOrigin && nextOrigin && prevOrigin !== nextOrigin) {
        ttsApiKey = "";
      }
    }
  } else if (linkedTtsProfile?.apiKey) {
    ttsApiKey = linkedTtsProfile.apiKey;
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
    rawFallbackType === "gemini-tts" ||
    rawFallbackType === "qwen-tts" ||
    rawFallbackType === "openai-tts"
      ? rawFallbackType
      : "none";
  const prevFbCredentialId = legacyMigratedFromFallback
    ? undefined
    : optionalText(existingTtsFallback.credentialId, 120);
  const fbCredentialId =
    updateTtsFallback && hasOwn(updateTtsFallback, "credentialId")
      ? optionalText(updateTtsFallback.credentialId, 120)
      : prevFbCredentialId;
  const linkedFbProfile = fbCredentialId ? profileById.get(fbCredentialId) : undefined;
  const fbSlotKind =
    fallbackType === "qwen-tts"
      ? "tts-qwen"
      : fallbackType === "openai-tts"
        ? "tts-openai"
        : "tts-gemini";

  const rawFallbackBaseUrl =
    updateTtsFallback && hasOwn(updateTtsFallback, "baseUrl")
      ? normalizeOptionalHttpUrl(updateTtsFallback.baseUrl, "TTS fallback base URL")
      : legacyMigratedFromFallback
        ? ""
        : cleanString(existingTtsFallback.baseUrl).replace(/\/+$/, "");
  const fallbackBaseUrl =
    linkedFbProfile &&
    (!rawFallbackBaseUrl ||
      (updateTtsFallback &&
        hasOwn(updateTtsFallback, "credentialId") &&
        fbCredentialId !== prevFbCredentialId))
      ? resolveProfileBaseUrlForSlot(linkedFbProfile, fbSlotKind)
      : rawFallbackBaseUrl;

  let fallbackApiKey = legacyMigratedFromFallback ? "" : cleanString(existingTtsFallback.apiKey);
  if (updateTtsFallback) {
    if (updateTtsFallback.apiKey === null) {
      fallbackApiKey = "";
    } else if (typeof updateTtsFallback.apiKey === "string" && updateTtsFallback.apiKey.trim()) {
      fallbackApiKey = updateTtsFallback.apiKey.trim().slice(0, 512);
    } else if (linkedFbProfile?.apiKey) {
      fallbackApiKey = linkedFbProfile.apiKey;
    } else if (updateTtsFallback.keepExistingKey === false) {
      fallbackApiKey = "";
    } else {
      const fbDefault = defaultOriginForProvider(fallbackType);
      const prevOrigin = normalizedUrlOrigin(existingTtsFallback.baseUrl || fbDefault);
      const nextOrigin = normalizedUrlOrigin(fallbackBaseUrl || fbDefault);
      if (prevOrigin && nextOrigin && prevOrigin !== nextOrigin) {
        fallbackApiKey = "";
      }
    }
  } else if (linkedFbProfile?.apiKey) {
    fallbackApiKey = linkedFbProfile.apiKey;
  }

  const existingPersonaVoices = isRecord(existingTts.personaVoices)
    ? (existingTts.personaVoices as Record<string, PwaPersonaVoiceOverride>)
    : {};
  const nextPersonaVoices: Record<string, PwaPersonaVoiceOverride> = {};
  const rawPvMap =
    updateTts && hasOwn(updateTts, "personaVoices") && isRecord(updateTts.personaVoices)
      ? updateTts.personaVoices
      : existingPersonaVoices;
  for (const [rawPid, rawEntry] of Object.entries(rawPvMap)) {
    const pid = rawPid.trim().slice(0, 64);
    if (!pid || !rawEntry || !isRecord(rawEntry)) continue;
    const prevEntry = existingPersonaVoices[pid];
    const pRaw = hasOwn(rawEntry, "provider") ? cleanString(rawEntry.provider) : cleanString(prevEntry?.provider);
    const oProvider: PwaTtsProvider | undefined =
      pRaw === "gemini-tts" || pRaw === "qwen-tts" || pRaw === "openai-tts" ? pRaw : undefined;
    const oCredId = hasOwn(rawEntry, "credentialId")
      ? optionalText(rawEntry.credentialId, 120)
      : optionalText(prevEntry?.credentialId, 120);
    const linkedPv = oCredId ? profileById.get(oCredId) : undefined;
    const pvSlot =
      (oProvider || provider) === "qwen-tts"
        ? "tts-qwen"
        : (oProvider || provider) === "openai-tts"
          ? "tts-openai"
          : "tts-gemini";
    const oBaseUrl = hasOwn(rawEntry, "baseUrl")
      ? normalizeOptionalHttpUrl(rawEntry.baseUrl, "Persona TTS base URL")
      : linkedPv
        ? resolveProfileBaseUrlForSlot(linkedPv, pvSlot)
        : cleanString(prevEntry?.baseUrl).replace(/\/+$/, "");
    let oApiKey = cleanString(prevEntry?.apiKey);
    if (hasOwn(rawEntry, "apiKey")) {
      oApiKey = rawEntry.apiKey === null ? "" : cleanString(rawEntry.apiKey).slice(0, 512);
    }
    if (!oApiKey && linkedPv?.apiKey) oApiKey = linkedPv.apiKey;
    const oModel = hasOwn(rawEntry, "model")
      ? cleanString(rawEntry.model).slice(0, 120)
      : cleanString(prevEntry?.model).slice(0, 120);
    const oVoiceId = hasOwn(rawEntry, "voiceId")
      ? cleanString(rawEntry.voiceId).slice(0, 120)
      : cleanString(prevEntry?.voiceId).slice(0, 120);
    const oBaseStyle = hasOwn(rawEntry, "baseStyle")
      ? cleanString(rawEntry.baseStyle).slice(0, 320)
      : cleanString(prevEntry?.baseStyle).slice(0, 320);
    if (oProvider || oBaseUrl || oApiKey || linkedPv || oModel || oVoiceId || oBaseStyle) {
      nextPersonaVoices[pid] = {
        ...(oProvider ? { provider: oProvider } : {}),
        ...(oBaseUrl ? { baseUrl: oBaseUrl } : {}),
        ...(oApiKey ? { apiKey: oApiKey } : {}),
        ...(linkedPv ? { credentialId: linkedPv.id } : {}),
        ...(oModel ? { model: oModel } : {}),
        ...(oVoiceId ? { voiceId: oVoiceId } : {}),
        ...(oBaseStyle ? { baseStyle: oBaseStyle } : {})
      };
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
    ...(linkedTtsProfile ? { credentialId: linkedTtsProfile.id } : {}),
    model:
      updateTts && hasOwn(updateTts, "model")
        ? cleanString(updateTts.model, defaultModelForProvider(provider)).slice(0, 120)
        : prevModel || defaultModelForProvider(provider),
    voiceId:
      updateTts && hasOwn(updateTts, "voiceId")
        ? cleanString(updateTts.voiceId, defaultVoiceForProvider(provider)).slice(0, 120)
        : prevVoiceId || defaultVoiceForProvider(provider),
    baseStyle:
      updateTts && hasOwn(updateTts, "baseStyle")
        ? cleanString(updateTts.baseStyle).slice(0, 320)
        : cleanString(existingTts.baseStyle, defaultTts.baseStyle || ""),
    emotionMode,
    ...(Object.keys(nextPersonaVoices).length > 0 ? { personaVoices: nextPersonaVoices } : {}),
    fallback: {
      type: fallbackType,
      baseUrl: fallbackBaseUrl,
      apiKey: fallbackApiKey,
      ...(linkedFbProfile ? { credentialId: linkedFbProfile.id } : {}),
      voiceId:
        updateTtsFallback && hasOwn(updateTtsFallback, "voiceId")
          ? cleanString(updateTtsFallback.voiceId, defaultVoiceForProvider(fallbackType)).slice(0, 120)
          : cleanString(existingTtsFallback.voiceId, defaultVoiceForProvider(fallbackType)),
      model:
        updateTtsFallback && hasOwn(updateTtsFallback, "model")
          ? cleanString(updateTtsFallback.model, defaultModelForProvider(fallbackType)).slice(0, 120)
          : cleanString(existingTtsFallback.model, defaultModelForProvider(fallbackType))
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
    rawStageLevel === "none" || rawStageLevel === "concise" || rawStageLevel === "balanced" || rawStageLevel === "vivid"
      ? rawStageLevel
      : defaultExpr.stageDirectionLevel;
  const rawCadence =
    updateExpr && hasOwn(updateExpr, "replyCadence")
      ? cleanString(updateExpr.replyCadence)
      : cleanString(existingExpr.replyCadence, defaultExpr.replyCadence);
  const replyCadence: PwaReplyCadence = rawCadence === "single" ? "single" : "burst";
  const rawReplyLength =
    updateExpr && hasOwn(updateExpr, "replyLength")
      ? cleanString(updateExpr.replyLength)
      : cleanString(existingExpr.replyLength, defaultExpr.replyLength);
  const replyLength: PwaReplyLength =
    rawReplyLength === "short" || rawReplyLength === "free" ? rawReplyLength : "medium";
  const rawEmojiPolicy =
    updateExpr && hasOwn(updateExpr, "emojiPolicy")
      ? cleanString(updateExpr.emojiPolicy)
      : cleanString(existingExpr.emojiPolicy, defaultExpr.emojiPolicy);
  const emojiPolicy: PwaEmojiPolicy =
    rawEmojiPolicy === "ban" || rawEmojiPolicy === "allow" ? rawEmojiPolicy : "minimal";
  const rawMemSens =
    updateExpr && hasOwn(updateExpr, "autoMemorySensitivity")
      ? cleanString(updateExpr.autoMemorySensitivity)
      : cleanString(existingExpr.autoMemorySensitivity, defaultExpr.autoMemorySensitivity);
  const autoMemorySensitivity: PwaAutoMemorySensitivity =
    rawMemSens === "low" || rawMemSens === "medium" ? rawMemSens : "high";

  const expression: PwaExpressionConfig = {
    personas: normalizePersonaBehaviors(updateExpr?.personas ?? existingExpr.personas),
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
    replyCadence,
    replyLength,
    emojiPolicy,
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
    privacyMode: pushPrivacyMode(updatePush?.privacyMode ?? existingPush.privacyMode),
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
    ...(apiProfiles.length > 0 ? { apiProfiles } : {}),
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
    backgroundPolicy: normalizeBackgroundPolicy({ ...existing.backgroundPolicy, ...(update as PwaRuntimeConfigUpdate).backgroundPolicy }),
    webPush,
    updatedAt: now,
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

function redactApiProfile(profile: PwaApiProfile): RedactedPwaApiProfile {
  return {
    id: profile.id,
    name: profile.name,
    kind: normalizeProfileKind(profile.kind),
    baseUrl: profile.baseUrl || defaultBaseUrlForProfileKind(normalizeProfileKind(profile.kind)),
    hasApiKey: Boolean(profile.apiKey?.trim()),
    apiKeyHint: secretHint(profile.apiKey),
    cachedModels: Array.isArray(profile.cachedModels) ? profile.cachedModels : [],
    ...(profile.modelsFetchedAt ? { modelsFetchedAt: profile.modelsFetchedAt } : {}),
    ...(profile.updatedAt ? { updatedAt: profile.updatedAt } : {})
  };
}

function redactEndpoint(endpoint: PwaLlmEndpoint): RedactedPwaLlmEndpoint {
  return {
    id: endpoint.id,
    name: endpoint.name,
    baseUrl: endpoint.baseUrl,
    hasApiKey: Boolean(endpoint.apiKey?.trim()),
    apiKeyHint: secretHint(endpoint.apiKey),
    model: endpoint.model,
    enabled: endpoint.enabled !== false,
    ...(endpoint.credentialId ? { credentialId: endpoint.credentialId } : {})
  };
}

export function redactPwaRuntimeConfig(config: PwaRuntimeConfig): RedactedPwaRuntimeConfig {
  const primary = config.llm?.primary ?? createDefaultPwaRuntimeConfig().llm.primary;
  const fallbacks = Array.isArray(config.llm?.fallbacks) ? config.llm.fallbacks : [];
  const summaryEndpointId = optionalText(config.summaryEndpointId, 120);
  const apiProfiles = Array.isArray(config.apiProfiles)
    ? config.apiProfiles.map(redactApiProfile)
    : [];
  return {
    schemaVersion: 1,
    ...(optionalText(config.pwaUrl) ? { pwaUrl: optionalText(config.pwaUrl) } : {}),
    ...(summaryEndpointId ? { summaryEndpointId } : {}),
    apiProfiles,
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
      const hasTop =
        raw.provider === "gemini-tts" ||
        raw.provider === "qwen-tts" ||
        raw.provider === "openai-tts";
      const legacy =
        !hasTop &&
        (fb?.type === "gemini-tts" || fb?.type === "qwen-tts" || fb?.type === "openai-tts");
      const provider: PwaTtsProvider =
        raw.provider === "openai-tts" || (legacy && fb?.type === "openai-tts")
          ? "openai-tts"
          : raw.provider === "qwen-tts" || (legacy && fb?.type === "qwen-tts")
            ? "qwen-tts"
            : "gemini-tts";
      const apiKey = cleanString(hasTop ? raw.apiKey : legacy ? fb?.apiKey : "");
      const baseUrl = cleanString(hasTop ? raw.baseUrl : legacy ? fb?.baseUrl : "");
      const model = cleanString(hasTop ? raw.model : legacy ? fb?.model : "", def.model);
      const voiceId = cleanString(hasTop ? raw.voiceId : legacy ? fb?.voiceId : "", def.voiceId);
      const emotionMode: PwaTtsEmotionMode =
        raw.emotionMode === "llm" || raw.emotionMode === "off" ? raw.emotionMode : "local";
      const fbType: PwaTtsFallbackType =
        !legacy && (fb?.type === "gemini-tts" || fb?.type === "qwen-tts" || fb?.type === "openai-tts")
          ? fb.type
          : "none";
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
        ...(typeof raw.credentialId === "string" && raw.credentialId.trim()
          ? { credentialId: raw.credentialId.trim() }
          : {}),
        ...(isRecord(raw.personaVoices)
          ? {
              personaVoices: Object.fromEntries(
                Object.entries(raw.personaVoices)
                  .filter(([, entry]) => isRecord(entry))
                  .map(([pid, entry]) => {
                    const e = entry as Record<string, unknown>;
                    const eKey = cleanString(e.apiKey);
                    const eProv = cleanString(e.provider);
                    return [
                      pid,
                      {
                        ...(eProv === "gemini-tts" || eProv === "qwen-tts" || eProv === "openai-tts"
                          ? { provider: eProv as PwaTtsProvider }
                          : {}),
                        ...(cleanString(e.baseUrl) ? { baseUrl: cleanString(e.baseUrl) } : {}),
                        hasApiKey: Boolean(eKey),
                        apiKeyHint: secretHint(eKey),
                        ...(cleanString(e.credentialId) ? { credentialId: cleanString(e.credentialId) } : {}),
                        ...(cleanString(e.model) ? { model: cleanString(e.model) } : {}),
                        ...(cleanString(e.voiceId) ? { voiceId: cleanString(e.voiceId) } : {}),
                        ...(cleanString(e.baseStyle) ? { baseStyle: cleanString(e.baseStyle) } : {})
                      }
                    ];
                  })
              )
            }
          : {}),
        fallback: {
          type: fbType,
          baseUrl: legacy ? "" : cleanString(fb?.baseUrl),
          hasApiKey: legacy ? false : Boolean(fb?.apiKey?.trim()),
          apiKeyHint: legacy ? "" : secretHint(fb?.apiKey),
          voiceId: cleanString(fb?.voiceId, fbType === "openai-tts" ? "nova" : "Aoede"),
          model: cleanString(fb?.model, fbType === "openai-tts" ? "tts-1" : "gemini-3.8-flash-tts"),
          ...(!legacy && typeof fb?.credentialId === "string" && fb.credentialId.trim()
            ? { credentialId: fb.credentialId.trim() }
            : {})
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
        raw?.stageDirectionLevel === "none" ||
        raw?.stageDirectionLevel === "concise" ||
        raw?.stageDirectionLevel === "balanced" ||
        raw?.stageDirectionLevel === "vivid"
          ? raw.stageDirectionLevel
          : def.stageDirectionLevel;
      const cadence: PwaReplyCadence = raw?.replyCadence === "single" ? "single" : def.replyCadence;
      const replyLength: PwaReplyLength =
        raw?.replyLength === "short" || raw?.replyLength === "free" ? raw.replyLength : def.replyLength;
      const emojiPolicy: PwaEmojiPolicy =
        raw?.emojiPolicy === "ban" || raw?.emojiPolicy === "allow" ? raw.emojiPolicy : def.emojiPolicy;
      const sens: PwaAutoMemorySensitivity =
        raw?.autoMemorySensitivity === "low" || raw?.autoMemorySensitivity === "medium"
          ? raw.autoMemorySensitivity
          : "high";
      return {
        personas: normalizePersonaBehaviors(raw?.personas),
        stickerProbability: boundedNumber(raw?.stickerProbability, def.stickerProbability, 0, 100),
        voiceAutoMode: mode,
        voiceAutoProbability: boundedNumber(raw?.voiceAutoProbability, def.voiceAutoProbability, 0, 100),
        stageDirectionLevel: stage,
        replyCadence: cadence,
        replyLength,
        emojiPolicy,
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
    backgroundPolicy: normalizeBackgroundPolicy(config.backgroundPolicy),
    webPush: (() => {
      const def = createDefaultPwaWebPushConfig();
      const raw = config.webPush;
      return {
        privacyMode: pushPrivacyMode(raw?.privacyMode),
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
  if (!PWA_APPROVAL_STATUSES.includes(String(input.status) as PwaApprovalStatus)) {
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
  const payloadHash = optionalText(input.payloadHash, 128);
  const clientRequestId = optionalText(input.clientRequestId, 160);
  const clientInstallationId = optionalText(input.clientInstallationId, 160);
  const operationId = optionalText(input.operationId, 160);
  const claimedByDevice = optionalText(input.claimedByDevice, 160);
  const claimedAt = optionalText(input.claimedAt, 64);
  const localAppliedAt = optionalText(input.localAppliedAt, 64);
  const syncError = optionalText(input.syncError, 1000);
  if (payloadHash) request.payloadHash = payloadHash;
  if (clientRequestId) request.clientRequestId = clientRequestId;
  if (clientInstallationId) request.clientInstallationId = clientInstallationId;
  if (
    typeof input.targetBaseVersion === "number" &&
    Number.isSafeInteger(input.targetBaseVersion) &&
    input.targetBaseVersion >= 0
  ) {
    request.targetBaseVersion = input.targetBaseVersion;
  }
  if (operationId) request.operationId = operationId;
  if (claimedByDevice) request.claimedByDevice = claimedByDevice;
  if (claimedAt) request.claimedAt = claimedAt;
  if (localAppliedAt) request.localAppliedAt = localAppliedAt;
  if (syncError) request.syncError = syncError;
  const resolvedAt = optionalText(input.resolvedAt);
  const resolvedByDevice = optionalText(input.resolvedByDevice);
  const resolutionNote = optionalText(input.resolutionNote);
  if (resolvedAt) request.resolvedAt = resolvedAt;
  if (resolvedByDevice) request.resolvedByDevice = resolvedByDevice;
  if (resolutionNote) request.resolutionNote = resolutionNote;
  return request;
}

export function computeApprovalPayloadHash(input: {
  action: PwaApprovalAction;
  personaId: string;
  targetId: string;
  payload?: Record<string, unknown>;
}): string {
  return crypto
    .createHash("sha256")
    .update(
      canonicalJson({
        action: input.action,
        personaId: input.personaId,
        targetId: input.targetId,
        payload: input.payload ?? null
      })
    )
    .digest("hex");
}

function approvalPriority(status: PwaApprovalStatus): number {
  switch (status) {
    case "pending":
      return 3;
    case "sync_pending":
    case "local_applied":
    case "applying":
    case "needs_review":
      return 2;
    default:
      return 1;
  }
}

function sortApprovals(approvals: PwaApprovalRequest[]): PwaApprovalRequest[] {
  return approvals.sort((a, b) => {
    const prioDelta = approvalPriority(b.status) - approvalPriority(a.status);
    if (prioDelta !== 0) return prioDelta;
    return b.requestedAt.localeCompare(a.requestedAt);
  });
}

function toApprovalIndexEntry(
  request: PwaApprovalRequest,
  objectEtag: string
): PwaApprovalIndexEntry {
  return {
    id: request.id,
    personaId: request.personaId,
    action: request.action,
    targetId: request.targetId,
    targetTitle: request.targetTitle.slice(0, 300),
    status: request.status,
    requestedAt: request.requestedAt,
    updatedAt:
      request.resolvedAt ||
      request.localAppliedAt ||
      request.claimedAt ||
      request.requestedAt,
    objectEtag,
    ...(request.payloadHash ? { payloadHash: request.payloadHash } : {}),
    ...(request.clientRequestId ? { clientRequestId: request.clientRequestId } : {})
  };
}

function parseApprovalIndex(raw: unknown): PwaApprovalIndex | null {
  if (!isRecord(raw) || raw.schemaVersion !== 2 || !Array.isArray(raw.entries)) return null;
  const entries: PwaApprovalIndexEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw.entries) {
    if (!isRecord(item)) return null;
    const id = cleanString(item.id);
    const personaId = cleanString(item.personaId);
    const targetId = cleanString(item.targetId);
    const requestedAt = cleanString(item.requestedAt);
    if (
      !isValidPwaApprovalId(id) ||
      seen.has(id) ||
      !PWA_APPROVAL_ACTIONS.includes(item.action as PwaApprovalAction) ||
      !PWA_APPROVAL_STATUSES.includes(item.status as PwaApprovalStatus) ||
      !personaId ||
      !targetId ||
      !requestedAt
    ) {
      return null;
    }
    seen.add(id);
    entries.push({
      id,
      personaId,
      action: item.action as PwaApprovalAction,
      targetId,
      targetTitle: cleanString(item.targetTitle),
      status: item.status as PwaApprovalStatus,
      requestedAt,
      updatedAt: cleanString(item.updatedAt) || requestedAt,
      objectEtag: cleanString(item.objectEtag),
      ...(optionalText(item.payloadHash, 128) ? { payloadHash: optionalText(item.payloadHash, 128) } : {}),
      ...(optionalText(item.clientRequestId, 160)
        ? { clientRequestId: optionalText(item.clientRequestId, 160) }
        : {})
    });
  }
  return {
    schemaVersion: 2,
    revision: Number.isSafeInteger(raw.revision) && Number(raw.revision) >= 0 ? Number(raw.revision) : 0,
    updatedAt: cleanString(raw.updatedAt),
    pendingCount: entries.filter((e) => e.status === "pending").length,
    entries
  };
}

interface ApprovalStorageCache {
  indexEtag: string;
  detailsById: Map<string, { etag: string; request: PwaApprovalRequest }>;
  sorted: PwaApprovalRequest[];
}

const approvalStorageCaches = new WeakMap<ObjectStorageAdapter, ApprovalStorageCache>();
const approvalAuditDue = new WeakMap<ObjectStorageAdapter, number>();

export function clearPwaApprovalCache(storage: ObjectStorageAdapter): void {
  approvalStorageCaches.delete(storage);
}

async function scanAllApprovalsFromStorage(
  storage: ObjectStorageAdapter,
  existingDetails?: Map<string, { etag: string; request: PwaApprovalRequest }>
): Promise<{
  approvals: PwaApprovalRequest[];
  detailsById: Map<string, { etag: string; request: PwaApprovalRequest }>;
  entries: PwaApprovalIndexEntry[];
}> {
  const objects = await storage.listObjects(PWA_APPROVALS_PREFIX);
  const detailsById = new Map<string, { etag: string; request: PwaApprovalRequest }>();
  const approvals: PwaApprovalRequest[] = [];
  const entries: PwaApprovalIndexEntry[] = [];

  for (const obj of objects) {
    const match = obj.key.match(/^pwa\/approvals\/(req-[0-9A-HJKMNP-TV-Z]{26})\.json$/i);
    if (!match) continue;
    const id = match[1];
    const cached = existingDetails?.get(id);
    if (cached && obj.etag && cached.etag === obj.etag) {
      detailsById.set(id, cached);
      approvals.push(cached.request);
      entries.push(toApprovalIndexEntry(cached.request, cached.etag));
      continue;
    }
    const stored = await storage.getObject(obj.key);
    if (!stored) continue;
    try {
      const req = parsePwaApprovalRequest(JSON.parse(stored.body.toString("utf8")), id);
      const etag = stored.etag || obj.etag || "";
      detailsById.set(req.id, { etag, request: req });
      approvals.push(req);
      entries.push(toApprovalIndexEntry(req, etag));
    } catch {
      // A malformed request must not prevent the desktop from handling the rest of the queue.
    }
  }
  return { approvals: sortApprovals(approvals), detailsById, entries };
}

export async function upsertPwaApprovalIndexEntry(
  storage: ObjectStorageAdapter,
  approval: PwaApprovalRequest,
  objectEtag: string
): Promise<PwaApprovalIndex | null> {
  const entry = toApprovalIndexEntry(approval, objectEtag);
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      const existingObj = await storage.getObject(PWA_APPROVAL_INDEX_KEY);
      let current: PwaApprovalIndex | null = null;
      if (existingObj) {
        try {
          current = parseApprovalIndex(JSON.parse(existingObj.body.toString("utf8")));
        } catch {
          current = null;
        }
      }
      // The index CAS may retry after a newer transition already won.
      const live = await storage.headObject(pwaApprovalObjectKey(approval.id));
      if (!live.exists || live.etag !== objectEtag) return null;
      let nextEntries: PwaApprovalIndexEntry[];
      if (current) {
        nextEntries = [entry, ...current.entries.filter((e) => e.id !== entry.id)];
      } else {
        const scanned = await scanAllApprovalsFromStorage(storage);
        nextEntries = [entry, ...scanned.entries.filter((e) => e.id !== entry.id)];
      }
      nextEntries.sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
      const nextIndex: PwaApprovalIndex = {
        schemaVersion: 2,
        revision: (current?.revision ?? 0) + 1,
        updatedAt: new Date().toISOString(),
        pendingCount: nextEntries.filter((e) => e.status === "pending").length,
        entries: nextEntries
      };
      await storage.putObject(
        PWA_APPROVAL_INDEX_KEY,
        JSON.stringify(nextIndex, null, 2) + "\n",
        "application/json",
        existingObj?.etag ? { ifMatch: existingObj.etag } : { ifNoneMatch: "*" }
      );
      clearPwaApprovalCache(storage);
      return nextIndex;
    } catch (err) {
      if (err instanceof ObjectStoragePreconditionError && attempt < 5) continue;
      // Index update is derived metadata; source-of-truth approval object is already persisted.
      approvalStorageCaches.delete(storage);
      approvalAuditDue.delete(storage);
      return null;
    }
  }
  return null;
}

export async function listPwaApprovals(storage: ObjectStorageAdapter): Promise<PwaApprovalRequest[]> {
  const existingCache = approvalStorageCaches.get(storage);
  const head = await storage.headObject(PWA_APPROVAL_INDEX_KEY).catch(() => ({ exists: false, etag: undefined }));
  const audit = Date.now() >= (approvalAuditDue.get(storage) ?? 0);
  if (!audit && head.exists && head.etag && existingCache && existingCache.indexEtag === head.etag) {
    return existingCache.sorted.map((item) => ({ ...item }));
  }

  if (!audit && head.exists) {
    const indexObj = await storage.getObject(PWA_APPROVAL_INDEX_KEY);
    if (indexObj) {
      let parsedIndex: PwaApprovalIndex | null = null;
      try {
        parsedIndex = parseApprovalIndex(JSON.parse(indexObj.body.toString("utf8")));
      } catch {
        parsedIndex = null;
      }
      if (parsedIndex) {
        const nextDetails = new Map<string, { etag: string; request: PwaApprovalRequest }>();
        const approvals: PwaApprovalRequest[] = [];
        for (const entry of parsedIndex.entries) {
          const cached = existingCache?.detailsById.get(entry.id);
          if (cached && entry.objectEtag && cached.etag === entry.objectEtag) {
            nextDetails.set(entry.id, cached);
            approvals.push(cached.request);
            continue;
          }
          const stored = await storage.getObject(pwaApprovalObjectKey(entry.id));
          if (!stored) continue;
          try {
            const req = parsePwaApprovalRequest(JSON.parse(stored.body.toString("utf8")), entry.id);
            const etag = stored.etag || entry.objectEtag || "";
            nextDetails.set(req.id, { etag, request: req });
            approvals.push(req);
          } catch {
            // Skip malformed detail object
          }
        }
        const sorted = sortApprovals(approvals);
        approvalStorageCaches.set(storage, {
          indexEtag: indexObj.etag || head.etag || "",
          detailsById: nextDetails,
          sorted
        });
        return sorted.map((item) => ({ ...item }));
      }
    }
  }

  // Fallback: index missing or corrupt -> controlled scan & best-effort index seed
  const scanned = await scanAllApprovalsFromStorage(storage, existingCache?.detailsById);
  let indexEtag = "";
  if (head.exists || scanned.entries.length > 0) {
    const rebuilt: PwaApprovalIndex = {
      schemaVersion: 2,
      revision: 1,
      updatedAt: new Date().toISOString(),
      pendingCount: scanned.entries.filter((e) => e.status === "pending").length,
      entries: [...scanned.entries].sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))
    };
    try {
      const putRes = await storage.putObject(
        PWA_APPROVAL_INDEX_KEY,
        JSON.stringify(rebuilt, null, 2) + "\n",
        "application/json",
        head.exists && head.etag ? { ifMatch: head.etag } : { ifNoneMatch: "*" }
      );
      indexEtag = putRes.etag;
    } catch {
      // Best-effort index seed; concurrent writers win cleanly
    }
  }
  if (indexEtag) {
    approvalAuditDue.set(storage, Date.now() + 60_000);
    approvalStorageCaches.set(storage, {
      indexEtag,
      detailsById: scanned.detailsById,
      sorted: scanned.approvals
    });
  } else {
    approvalStorageCaches.delete(storage);
  }
  return scanned.approvals.map((item) => ({ ...item }));
}

export async function readPwaApprovalWithEtag(
  storage: ObjectStorageAdapter,
  requestId: string
): Promise<{ request: PwaApprovalRequest; etag: string }> {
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
  if (!stored.etag) throw new PwaConfigError("审批缺少对象版本", 409);
  return { request: parsePwaApprovalRequest(parsed, requestId), etag: stored.etag };
}

export async function readPwaApproval(
  storage: ObjectStorageAdapter,
  requestId: string
): Promise<PwaApprovalRequest> {
  return (await readPwaApprovalWithEtag(storage, requestId)).request;
}

export async function writePwaApproval(
  storage: ObjectStorageAdapter,
  approval: PwaApprovalRequest,
  conditions?: ObjectWriteConditions
): Promise<{ etag: string }> {
  const validated = parsePwaApprovalRequest(approval);
  const res = await storage.putObject(
    pwaApprovalObjectKey(validated.id),
    JSON.stringify(validated, null, 2) + "\n",
    "application/json",
    conditions
  );
  if (!res.etag) throw new PwaConfigError("写入审批后缺少版本", 409);
  await upsertPwaApprovalIndexEntry(storage, validated, res.etag);
  return res;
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
    ...(hasOwn(input, "chatSystemPrompt")
      ? { chatSystemPrompt: cleanString(input.chatSystemPrompt, "") || null }
      : { chatSystemPrompt: existing.chatSystemPrompt }),
    anchorSummary: hasOwn(input, "anchorSummary")
      ? cleanString(input.anchorSummary) || existing.anchorSummary
      : existing.anchorSummary,
    avatarAssetId: existing.avatarAssetId,
    tags: existing.tags,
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
  if (hasOwn(input, "autoMemory") && (!isRecord(input.autoMemory) || typeof input.autoMemory.enabled !== "boolean")) {
    throw new PwaConfigError("自动记忆修改必须包含 enabled", 400);
  }
  if (isRecord(input.autoMemory) && typeof input.autoMemory.enabled === "boolean") {
    const base: PersonaAutoMemoryConfig = existing.autoMemory ?? {
      enabled: false,
      sensitivity: "balanced"
    };
    const sensitivity = ["low", "balanced", "high"].includes(String(input.autoMemory.sensitivity))
      ? (input.autoMemory.sensitivity as PersonaAutoMemoryConfig["sensitivity"])
      : base.sensitivity;
    next.autoMemory = {
      enabled: input.autoMemory.enabled,
      sensitivity,
      customCriteria: optionalText(input.autoMemory.customCriteria) ?? base.customCriteria
    };
  }
  if (isRecord(input.relationshipPolicy) && typeof input.relationshipPolicy.enabled === "boolean") {
    next.relationshipPolicy = { enabled: input.relationshipPolicy.enabled };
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
  now = new Date().toISOString(),
  operationId?: string
): string {
  assertPersonaApprovalTarget(request);
  switch (request.action) {
    case "memory.archive": {
      const memory: MemoryItem | null = store.getMemory(request.targetId);
      if (!memory || memory.personaId !== request.personaId) {
        throw new PwaConfigError(`Memory "${request.targetId}" was not found in this persona vault.`, 409);
      }
      store.archiveMemory(request.targetId, true, operationId);
      return `memory:${request.targetId}:archived`;
    }
    case "asset.archive": {
      const asset: AssetRecord | null = store.getAsset(request.targetId);
      if (!asset || asset.personaId !== request.personaId) {
        throw new PwaConfigError(`Asset "${request.targetId}" was not found in this persona vault.`, 409);
      }
      store.archiveAsset(request.targetId, true, operationId);
      return `asset:${request.targetId}:archived`;
    }
    case "asset.set_avatar": {
      requireActivePersona(store, request.personaId);
      const asset = store.getAsset(request.targetId);
      if (!asset || asset.personaId !== request.personaId) {
        throw new PwaConfigError(`Asset "${request.targetId}" was not found in this persona vault.`, 409);
      }
      const updated = store.setPersonaAvatar(request.personaId, request.targetId, operationId);
      return `persona:${updated.id}:v${updated.version}`;
    }
    case "persona.update": {
      const existing = requireActivePersona(store, request.targetId);
      const updated = store.savePersona({
        ...personaUpdateFields(existing, request.payload, now),
        ...(operationId ? { operationId } : {})
      });
      return `persona:${updated.id}:v${updated.version}`;
    }
    case "persona.delete": {
      requireActivePersona(store, request.targetId);
      const deleted = store.deletePersona(request.targetId, operationId);
      return `persona:${deleted.id}:v${deleted.version}:deleted`;
    }
  }
}

function wasApprovalAppliedLocally(
  store: VaultStore,
  request: PwaApprovalRequest,
  operationId: string
): boolean {
  const receipt = store.operations.get(operationId);
  if (
    receipt &&
    (receipt.phase === "local_applied" ||
      receipt.phase === "sync_pending" ||
      receipt.phase === "approved")
  ) {
    return true;
  }
  switch (request.action) {
    case "memory.archive":
    case "asset.archive":
      return Boolean(store.getOperationEventId(operationId));
    case "asset.set_avatar":
    case "persona.update":
    case "persona.delete": {
      const persona = store.getPersona(request.personaId);
      return Boolean(persona && (persona.lastOperationId === operationId || persona.appliedOperationIds?.includes(operationId)));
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
  reviewedTargetVersion?: number;
}

const IN_FLIGHT_APPROVAL_STATUSES = new Set<PwaApprovalStatus>([
  "applying",
  "local_applied",
  "sync_pending"
]);

function approvalProfileDigest(profile: unknown): string {
  return crypto.createHash("sha256").update(canonicalJson(JSON.parse(JSON.stringify(profile)))).digest("hex");
}

async function verifyApprovalSync(options: ResolvePwaApprovalOptions, req: PwaApprovalRequest,
  operationId: string, report: unknown, expected?: string): Promise<boolean> {
  if (!isRecord(report) || !Array.isArray(report.conflicts) ||
      report.conflicts.some(c => c.personaId === req.personaId)) return false;
  if (req.action.endsWith(".archive")) {
    const eventId = options.store.getOperationEventId(operationId);
    if (!eventId) return false;
    for (const file of options.store.listLocalEventFiles().filter(f => f.personaId === req.personaId)) {
      const obj = await options.storage.getObject(file.relKey);
      if (obj?.body.toString("utf8").split("\n").some(line => {
        if (!line.trim()) return false;
        const ev = JSON.parse(line);
        return ev.id === eventId && ev.operationId === operationId && ev.op === req.action &&
          ev.personaId === req.personaId && ev.payload?.id === req.targetId && ev.payload.archived === true;
      })) return true;
    }
    return false;
  }
  const remote = await options.storage.getObject(`personas/${req.personaId}/profile.json`);
  if (!remote || !expected) return false;
  const card = JSON.parse(remote.body.toString("utf8"));
  return card.id === req.personaId && card.lastOperationId === operationId && approvalProfileDigest(card) === expected;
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
    const { request, etag: initialEtag } = await readPwaApprovalWithEtag(
      options.storage,
      options.requestId
    );
    const now = options.now ?? new Date().toISOString();
    const resolutionNote = optionalText(options.note, 1000) ?? "";

    // Reject path: allowed for pending or needs_review; uses conditional write to prevent race with claim/cancel.
    if (options.decision === "rejected") {
      if (request.status !== "pending" && request.status !== "needs_review") {
        throw new PwaConfigError(
          `PWA approval request "${request.id}" has already been ${request.status}.`,
          409
        );
      }
      const rejected: PwaApprovalRequest = {
        ...request,
        status: "rejected",
        resolvedAt: now,
        resolvedByDevice: deviceId,
        resolutionNote
      };
      try {
        await writePwaApproval(
          options.storage,
          rejected,
          initialEtag ? { ifMatch: initialEtag } : undefined
        );
      } catch (err) {
        if (err instanceof ObjectStoragePreconditionError) {
          throw new PwaConfigError(
            "审批状态已被其他设备或手机端变更，请刷新后重试。",
            409
          );
        }
        throw err;
      }
      return rejected;
    }

    // Approve path
    assertPersonaApprovalTarget(request);
    const operationId = request.operationId || `approval:${request.id}`;
    const inputHash =
      computeApprovalPayloadHash({
        action: request.action,
        personaId: request.personaId,
        targetId: request.targetId,
        payload: request.payload
      });
    if (request.payloadHash && request.payloadHash !== inputHash) throw new PwaConfigError("审批内容摘要不符", 409);
    const receipt = options.store.operations.get(operationId);
    if (receipt && (receipt.inputHash !== inputHash || receipt.operationType !== request.action ||
        receipt.targetId !== request.targetId || receipt.personaId !== request.personaId)) {
      throw new PwaConfigError("操作回执与申请不符", 409);
    }
    const alreadyApplied = wasApprovalAppliedLocally(options.store, request, operationId);
    const isProfile = !request.action.endsWith(".archive");
    const expectedVersion = request.status === "needs_review" ? options.reviewedTargetVersion : request.targetBaseVersion;
    if (request.status === "needs_review" && isProfile && !Number.isSafeInteger(expectedVersion)) {
      throw new PwaConfigError("请核对最新人设版本", 409);
    }
    if (request.status === "needs_review" && request.localAppliedAt && request.claimedByDevice !== deviceId) {
      throw new PwaConfigError("请在本地执行设备上复核", 409);
    }
    let working = request;
    let currentEtag = initialEtag;

    if (request.status === "pending" || request.status === "needs_review") {
      // Check persona target base version before claiming when available
      if (
        expectedVersion !== undefined && isProfile
      ) {
        const localPersona = options.store.getPersona(request.personaId);
        if (localPersona && localPersona.version !== expectedVersion) {
          const needsReview: PwaApprovalRequest = {
            ...request,
            status: "needs_review",
            resolutionNote: `目标人设版本已变化（申请时 v${request.targetBaseVersion}，当前 v${localPersona.version}），请重新核对差异后再决定`
          };
          try {
            await writePwaApproval(
              options.storage,
              needsReview,
              currentEtag ? { ifMatch: currentEtag } : undefined
            );
          } catch {
            // If concurrently modified, surface conflict anyway
          }
          throw new PwaConfigError(needsReview.resolutionNote!, 409);
        }
      }

      // Step A: Cross-device conditional pre-claim -> "applying"
      const claimed: PwaApprovalRequest = {
        ...request,
        status: "applying",
        operationId,
        ...(isProfile && expectedVersion !== undefined ? { targetBaseVersion: expectedVersion } : {}),
        payloadHash: inputHash,
        claimedByDevice: deviceId,
        claimedAt: now,
        syncError: undefined
      };
      try {
        const claimRes = await writePwaApproval(
          options.storage,
          claimed,
          currentEtag ? { ifMatch: currentEtag } : undefined
        );
        working = claimed;
        currentEtag = claimRes.etag;
      } catch (err) {
        if (err instanceof ObjectStoragePreconditionError) {
          throw new PwaConfigError(
            "审批状态已被其他设备抢占或被手机端撤回，本地未执行任何改动，请刷新队列。",
            409
          );
        }
        throw err;
      }

      // Step B: Persist local durable operation receipt before mutating Vault
      if (!alreadyApplied) options.store.operations.upsert({
        operationId,
        personaId: request.personaId,
        operationType: request.action,
        targetId: request.targetId,
        inputHash,
        phase: "applying",
        updatedAt: now
      });
    } else if (IN_FLIGHT_APPROVAL_STATUSES.has(request.status)) {
      if (request.claimedByDevice !== deviceId) {
        throw new PwaConfigError(
          `审批 "${request.id}" 正由设备 "${request.claimedByDevice}" 执行中（${request.status}），不可重复批准。`,
          409
        );
      }
      if (!options.store.operations.get(operationId)) {
        options.store.operations.upsert({
          operationId,
          personaId: request.personaId,
          operationType: request.action,
          targetId: request.targetId,
          inputHash,
          phase: "applying",
          updatedAt: now
        });
      }
    } else {
      throw new PwaConfigError(
        `PWA approval request "${request.id}" has already been ${request.status}.`,
        409
      );
    }

    // Step C: Idempotent local Vault mutation (skipped on recovery if already applied!)
    if (!alreadyApplied && !working.localAppliedAt &&
        working.status !== "sync_pending" && working.status !== "local_applied") {
      try {
        options.store.operations.withWriteLock(() => {
          if (wasApprovalAppliedLocally(options.store, working, operationId)) return;
          if (isProfile && expectedVersion !== undefined &&
              options.store.getPersona(request.personaId)?.version !== expectedVersion) {
            throw new PwaConfigError("人设版本已变化，请重新核对", 409);
          }
          const ref = applyPwaApprovalAction(options.store, working, now, operationId);
          const resultRef = isProfile ? approvalProfileDigest(options.store.getPersona(request.personaId)) : ref;
          options.store.operations.updatePhase(operationId, "local_applied", {
            resultRef, errorMessage: null, updatedAt: now
          });
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const persisted = wasApprovalAppliedLocally(options.store, working, operationId);
        options.store.operations.updatePhase(operationId, persisted ? "local_applied" : "needs_review", {
          errorMessage: message,
          updatedAt: now
        });
        const reviewReq: PwaApprovalRequest = {
          ...working,
          status: persisted ? "local_applied" : "needs_review",
          ...(persisted ? { localAppliedAt: now } : {}),
          resolutionNote: message
        };
        await writePwaApproval(
          options.storage,
          reviewReq,
          currentEtag ? { ifMatch: currentEtag } : undefined
        ).catch(() => undefined);
        throw err;
      }

      const localAppliedReq: PwaApprovalRequest = {
        ...working,
        status: "local_applied",
        localAppliedAt: now,
        syncError: undefined
      };
      try {
        const res = await writePwaApproval(
          options.storage,
          localAppliedReq,
          currentEtag ? { ifMatch: currentEtag } : undefined
        );
        working = localAppliedReq;
        currentEtag = res.etag;
      } catch {
        // Local receipt is already durable; proceed to sync.
      }
    }

    // Step D: Cloud sync (if this fails, record sync_pending so retry skips Step C!)
    const storedRef = options.store.operations.get(operationId)?.resultRef;
    const expected = (storedRef && /^[a-f0-9]{64}$/.test(storedRef) ? storedRef : undefined) ??
      (isProfile && options.store.getPersona(request.personaId)?.lastOperationId === operationId
        ? approvalProfileDigest(options.store.getPersona(request.personaId)) : undefined);
    let report: unknown;
    try {
      report = await options.sync();
    } catch (syncErr) {
      const syncMsg = syncErr instanceof Error ? syncErr.message : String(syncErr);
      options.store.operations.updatePhase(operationId, "sync_pending", {
        errorMessage: syncMsg,
        updatedAt: new Date().toISOString()
      });
      const syncPendingReq: PwaApprovalRequest = {
        ...working,
        status: "sync_pending",
        localAppliedAt: working.localAppliedAt || now,
        syncError: syncMsg
      };
      await writePwaApproval(
        options.storage,
        syncPendingReq,
        currentEtag ? { ifMatch: currentEtag } : undefined
      ).catch(() => undefined);
      throw new PwaConfigError(
        `本地变更已生效，但云端同步暂未完成（${syncMsg}）。再次点击「继续完成同步」将直接补齐云同步，不会重复执行本地变更。`,
        503
      );
    }
    if (!await verifyApprovalSync(options, working, operationId, report, expected).catch(() => false)) {
      const review: PwaApprovalRequest = { ...working, status: "needs_review",
        localAppliedAt: working.localAppliedAt || now, resolutionNote: "云端冲突或无法验证实际变更，请核对后重新同步" };
      await writePwaApproval(options.storage, review, { ifMatch: currentEtag });
      throw new PwaConfigError(review.resolutionNote!, 409);
    }

    // Step E: Final conditional write -> "approved"
    const resolved: PwaApprovalRequest = {
      ...working,
      status: "approved",
      localAppliedAt: working.localAppliedAt || now,
      syncError: undefined,
      resolvedAt: now,
      resolvedByDevice: deviceId,
      resolutionNote
    };
    try {
      await writePwaApproval(
        options.storage,
        resolved,
        currentEtag ? { ifMatch: currentEtag } : undefined
      );
    } catch (err) {
      if (err instanceof ObjectStoragePreconditionError) {
        // Re-read once to verify ownership before finalizing
        const latest = await readPwaApprovalWithEtag(options.storage, options.requestId);
        if (latest.request.operationId === operationId && latest.request.payloadHash === inputHash && latest.request.claimedByDevice === deviceId && IN_FLIGHT_APPROVAL_STATUSES.has(latest.request.status)) {
          await writePwaApproval(options.storage, resolved, { ifMatch: latest.etag });
        } else {
          throw new PwaConfigError("审批对象在最终写入前被外部修改，请刷新队列核对状态。", 409);
        }
      } else {
        throw err;
      }
    }
    options.store.operations.updatePhase(operationId, "approved", {
      errorMessage: null,
      updatedAt: now
    });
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

function formatFetchError(err: unknown, targetUrl?: string): string {
  const base = err instanceof Error ? err.message : String(err);
  const cause =
    err && typeof err === "object" && "cause" in err
      ? (err as { cause?: unknown }).cause
      : undefined;
  let causeDetail = "";
  if (cause && typeof cause === "object") {
    const c = cause as { code?: unknown; message?: unknown; hostname?: unknown };
    const parts = [
      typeof c.code === "string" ? c.code : "",
      typeof c.message === "string" && c.message !== base ? c.message : ""
    ].filter(Boolean);
    if (parts.length > 0) causeDetail = parts.join(" · ");
  } else if (typeof cause === "string" && cause && cause !== base) {
    causeDetail = cause;
  }
  let hostHint = "";
  if (targetUrl) {
    try {
      hostHint = new URL(targetUrl).host;
    } catch {
      hostHint = targetUrl.slice(0, 60);
    }
  }
  const combined = [
    hostHint ? `[${hostHint}]` : "",
    sanitizeHealthMessage(base),
    causeDetail ? `(${sanitizeHealthMessage(causeDetail)})` : ""
  ]
    .filter(Boolean)
    .join(" ");
  return combined || "网络请求失败";
}

function normalizeQwenDashScopeOrigin(rawBaseUrl?: string): string {
  const clean = cleanString(rawBaseUrl).replace(/\/+$/, "");
  if (!clean) return "https://dashscope.aliyuncs.com";
  const withScheme = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
  try {
    const u = new URL(withScheme);
    // If the user pasted /compatible-mode/v1 or /api/v1, strip to clean origin so DashScope paths resolve properly.
    if (
      /\/compatible-mode(\/v1)?$/i.test(u.pathname) ||
      /\/api\/v1(\/services\/.*)?$/i.test(u.pathname)
    ) {
      return u.origin;
    }
    return withScheme;
  } catch {
    return withScheme;
  }
}

function validateHeaderApiKey(apiKey: string): string | null {
  if (!apiKey) return "请先填写语音服务 API Key。";
  if (/[\s\r\n]/.test(apiKey) || /[^\x21-\x7E]/.test(apiKey)) {
    return "API Key 包含空格、换行或中文字符，请重新纯文本复制后再试。";
  }
  return null;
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
  const provider: PwaTtsProvider =
    config.provider === "openai-tts"
      ? "openai-tts"
      : config.provider === "qwen-tts"
        ? "qwen-tts"
        : "gemini-tts";
  const apiKey = cleanString(config.apiKey);
  const keyErr = validateHeaderApiKey(apiKey);
  if (keyErr) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      snippet: "",
      error: keyErr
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

    if (provider === "qwen-tts") {
      const baseUrl = normalizeQwenDashScopeOrigin(config.baseUrl);
      const model = cleanString(config.model) || "qwen3-tts-instruct-flash";
      const voice = cleanString(config.voiceId) || "Cherry";
      const styleInstruction =
        /instruct/i.test(model) && plan.segments[0]?.style
          ? `${plan.moodSummary ? `语气情绪：${plan.moodSummary}。` : ""}${plan.segments[0].style}`.slice(0, 320)
          : "";
      const callMultimodal = () => {
        const url = baseUrl.endsWith("/multimodal-generation/generation")
          ? baseUrl
          : `${baseUrl}/api/v1/services/aigc/multimodal-generation/generation`;
        return fetchImpl(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model,
            input: {
              text: plan.plainText,
              voice,
              language_type: "Chinese",
              ...(styleInstruction ? { instructions: styleInstruction } : {})
            }
          }),
          signal: controller.signal
        });
      };
      const callSpeechSynthesizer = () => {
        const url = baseUrl.endsWith("/SpeechSynthesizer")
          ? baseUrl
          : `${baseUrl}/api/v1/services/audio/tts/SpeechSynthesizer`;
        return fetchImpl(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model,
            input: {
              text: plan.plainText,
              voice,
              format: "mp3",
              sample_rate: 24000
            }
          }),
          signal: controller.signal
        });
      };

      let response = /^qwen-audio-/i.test(model)
        ? await callSpeechSynthesizer()
        : await callMultimodal();
      if (response.status === 404 && !/^qwen-audio-/i.test(model)) {
        response = await callSpeechSynthesizer();
      }
      const latencyMs = Date.now() - startedAt;
      if (!response.ok) {
        const rawErr = await response.text().catch(() => "");
        return {
          ok: false,
          httpStatus: response.status,
          latencyMs,
          snippet: tidySnippet(rawErr, apiKey),
          error: `Qwen3-TTS HTTP ${response.status}: ${tidySnippet(rawErr, apiKey)}`
        };
      }
      const respMime = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      let buf: Buffer | null = null;
      let contentType = "audio/wav";
      if (respMime.startsWith("audio/") || respMime === "application/octet-stream") {
        contentType = respMime === "application/octet-stream" ? "audio/mpeg" : respMime;
        buf = Buffer.from(await response.arrayBuffer());
      } else {
        const payload = (await response.json()) as unknown;
        const out = isRecord(payload) && isRecord(payload.output) ? payload.output : null;
        const audioObj = out && isRecord(out.audio) ? out.audio : null;
        if (audioObj && typeof audioObj.data === "string" && audioObj.data.trim()) {
          buf = Buffer.from(audioObj.data.trim(), "base64");
        } else if (audioObj && typeof audioObj.url === "string" && /^https?:\/\//i.test(audioObj.url)) {
          const dl = await fetchImpl(audioObj.url, { signal: controller.signal });
          if (!dl.ok) {
            return {
              ok: false,
              httpStatus: dl.status,
              latencyMs: Date.now() - startedAt,
              snippet: "",
              error: `Qwen3-TTS 音频下载失败 HTTP ${dl.status}`
            };
          }
          contentType = (dl.headers.get("content-type") || "audio/wav").split(";")[0].trim();
          buf = Buffer.from(await dl.arrayBuffer());
        }
      }
      if (!buf || buf.length < 64) {
        return {
          ok: false,
          httpStatus: response.status,
          latencyMs: Date.now() - startedAt,
          snippet: "",
          error: "Qwen3-TTS 未返回有效音频数据"
        };
      }
      return {
        ok: true,
        httpStatus: response.status,
        latencyMs: Date.now() - startedAt,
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
        : formatFetchError(
            err,
            provider === "qwen-tts"
              ? normalizeQwenDashScopeOrigin(config.baseUrl)
              : cleanString(config.baseUrl) ||
                  (provider === "openai-tts"
                    ? "https://api.openai.com/v1"
                    : "https://generativelanguage.googleapis.com")
          )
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

const QWEN_VD_TARGET_MODEL = "qwen3-tts-vd-2026-01-26";
const QWEN_VC_TARGET_MODEL = "qwen3-tts-vc-2026-01-22";

function sanitizeQwenPreferredName(raw: string, fallback: string): string {
  const ascii = raw
    .replace(/[^a-zA-Z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 16);
  return ascii || fallback;
}

function sanitizeQwenPrefix(raw: string, fallback: string): string {
  const alnum = raw.replace(/[^a-zA-Z0-9]+/g, "").slice(0, 10);
  return alnum || fallback;
}

/**
 * Create a custom Alibaba Cloud DashScope Qwen3-TTS voice via:
 * - `design` (`qwen-voice-design` / `voice-enrollment`): natural-language Chinese/English prompt -> voice_id + preview WAV
 * - `clone` (`qwen-voice-enrollment`): 3-15s reference audio -> voice_id for qwen3-tts-vc-*
 */
export async function createQwenCustomVoice(
  input: {
    baseUrl?: string;
    apiKey: string;
    mode: "design" | "clone";
    displayName?: string;
    voicePrompt?: string;
    previewText?: string;
    audioBase64?: string;
    mimeType?: string;
    targetModel?: string;
    language?: string;
  },
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<GeminiVoiceCreateResult> {
  const startedAt = Date.now();
  const apiKey = cleanString(input.apiKey);
  const keyErr = validateHeaderApiKey(apiKey);
  if (keyErr) {
    return { ok: false, httpStatus: null, latencyMs: 0, error: keyErr };
  }
  const baseUrl = normalizeQwenDashScopeOrigin(input.baseUrl);
  const endpoint = baseUrl.endsWith("/tts/customization")
    ? baseUrl
    : `${baseUrl}/api/v1/services/audio/tts/customization`;

  const isClone = input.mode === "clone";
  const customTarget = cleanString(input.targetModel);
  const preferredName = sanitizeQwenPreferredName(
    cleanString(input.displayName),
    isClone ? "neko_clone" : "neko_design"
  );
  const prefix = sanitizeQwenPrefix(
    cleanString(input.displayName),
    isClone ? "nekoclone" : "nekovd"
  );
  const language = cleanString(input.language, "zh") || "zh";

  type QwenCandidate = { label: string; targetModel: string; body: Record<string, unknown> };
  const candidates: QwenCandidate[] = [];

  if (isClone) {
    const cleanB64 = cleanString(input.audioBase64)
      .replace(/^data:[^;]+;base64,/i, "")
      .replace(/\s+/g, "");
    if (!cleanB64) {
      return { ok: false, httpStatus: null, latencyMs: 0, error: "请先上传一段 3–15 秒清晰参考音频再进行云端复刻。" };
    }
    const mime = cleanString(input.mimeType, "audio/wav").split(";")[0].trim() || "audio/wav";
    const dataUri = `data:${mime};base64,${cleanB64}`;
    const targetList = [
      ...(customTarget ? [customTarget] : []),
      QWEN_VC_TARGET_MODEL,
      "qwen3-tts-vc",
      "qwen-audio-3.1-tts-flash"
    ].filter((v, i, arr) => arr.indexOf(v) === i);
    for (const tm of targetList) {
      candidates.push({
        label: `qwen-voice-enrollment/${tm}`,
        targetModel: tm,
        body: {
          model: "qwen-voice-enrollment",
          input: {
            action: "create",
            target_model: tm,
            preferred_name: preferredName,
            language,
            audio: { data: dataUri }
          }
        }
      });
    }
  } else {
    const voicePrompt = cleanString(input.voicePrompt);
    if (!voicePrompt) {
      return { ok: false, httpStatus: null, latencyMs: 0, error: "请先填写中文或英文音色描述（voice_prompt）。" };
    }
    const previewText =
      cleanString(input.previewText) ||
      "刚才一直在帮你看着星图，时间过得真安静呀……诶？！主人回来啦！快看快看，猫猫今天也有超级认真地等你哦～";
    const clippedPrompt = voicePrompt.slice(0, 500);
    const clippedPreview = previewText.slice(0, 200);
    const vdTargets = [
      ...(customTarget ? [customTarget] : []),
      QWEN_VD_TARGET_MODEL,
      "qwen3-tts-vd"
    ].filter((v, i, arr) => arr.indexOf(v) === i);
    for (const tm of vdTargets) {
      candidates.push({
        label: `qwen-voice-design/${tm}`,
        targetModel: tm,
        body: {
          model: "qwen-voice-design",
          input: {
            action: "create",
            target_model: tm,
            voice_prompt: clippedPrompt,
            preview_text: clippedPreview,
            preferred_name: preferredName,
            language
          },
          parameters: {
            sample_rate: 24000,
            response_format: "wav"
          }
        }
      });
    }
    // Late-2026 DashScope voice-enrollment unified Voice Design fallback (qwen-audio-3.1-tts-flash)
    candidates.push({
      label: "voice-enrollment/qwen-audio-3.1-tts-flash",
      targetModel: "qwen-audio-3.1-tts-flash",
      body: {
        model: "voice-enrollment",
        input: {
          action: "create_voice",
          target_model: "qwen-audio-3.1-tts-flash",
          voice_prompt: clippedPrompt,
          preview_text: clippedPreview,
          prefix,
          language_hints: [language]
        },
        parameters: {
          sample_rate: 24000,
          response_format: "wav"
        }
      }
    });
  }

  let lastStatus: number | null = null;
  let lastError = "Qwen3-TTS 定制失败";
  const triedLabels: string[] = [];
  for (const cand of candidates) {
    triedLabels.push(cand.label);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35_000);
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify(cand.body),
        signal: controller.signal
      });
      const latencyMs = Date.now() - startedAt;
      if (!response.ok) {
        const rawErr = await response.text().catch(() => "");
        lastStatus = response.status;
        lastError = `Qwen3-TTS 定制失败 HTTP ${response.status}: ${tidySnippet(rawErr, apiKey)}`;
        // Retry next candidate only when the model name itself is unrecognized (404 / Model not exist)
        if (response.status === 404 || /model not exist|invalid.*model|not support/i.test(rawErr)) {
          continue;
        }
        return { ok: false, httpStatus: response.status, latencyMs, error: lastError };
      }
      const payload = (await response.json()) as unknown;
      const out = isRecord(payload) && isRecord(payload.output) ? payload.output : null;
      const voiceId = cleanString(out?.voice || out?.voice_id);
      if (!voiceId) {
        return {
          ok: false,
          httpStatus: response.status,
          latencyMs,
          error: "百炼接口未返回 voice_id"
        };
      }
      const previewObj = out && isRecord(out.preview_audio) ? out.preview_audio : null;
      const previewB64 =
        previewObj && typeof previewObj.data === "string"
          ? previewObj.data.trim()
          : typeof out?.preview_audio === "string"
            ? out.preview_audio.trim()
            : "";
      return {
        ok: true,
        httpStatus: response.status,
        latencyMs,
        voiceId,
        displayName: cleanString(input.displayName, preferredName),
        targetModel: cand.targetModel,
        ...(previewB64 ? { audioBase64: previewB64, contentType: "audio/wav" } : {})
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      return {
        ok: false,
        httpStatus: null,
        latencyMs: Date.now() - startedAt,
        error: isAbort
          ? "Qwen3-TTS 音色定制超时（>35000ms）"
          : formatFetchError(err, endpoint)
      };
    } finally {
      clearTimeout(timer);
    }
  }
  const regionHint =
    lastStatus === 404
      ? `（已依次尝试 ${triedLabels.join(" → ")}；若仍报 Model not exist，请检查：① API Key 是否为标准百炼通用 Key 而非 Coding/Token Plan 受限 Key；② 国际/新加坡站 Key 请把 Base URL 设为 https://dashscope-intl.aliyuncs.com）`
      : "";
  return {
    ok: false,
    httpStatus: lastStatus,
    latencyMs: Date.now() - startedAt,
    error: `${lastError}${regionHint}`
  };
}

export async function listQwenCustomVoices(
  input: { baseUrl?: string; apiKey: string },
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<{ ok: boolean; voices: GeminiCustomVoiceSummary[]; error?: string }> {
  const apiKey = cleanString(input.apiKey);
  const keyErr = validateHeaderApiKey(apiKey);
  if (keyErr) return { ok: false, voices: [], error: keyErr };
  const baseUrl = normalizeQwenDashScopeOrigin(input.baseUrl);
  const endpoint = baseUrl.endsWith("/tts/customization")
    ? baseUrl
    : `${baseUrl}/api/v1/services/audio/tts/customization`;

  const queryKind = async (
    modelName: "qwen-voice-design" | "qwen-voice-enrollment" | "voice-enrollment",
    action: "list" | "list_voice",
    kind: "design" | "clone"
  ): Promise<{ voices: GeminiCustomVoiceSummary[]; error?: string }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const resp = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: modelName,
          input: { action, page_size: 30, page_index: 0 }
        }),
        signal: controller.signal
      });
      if (!resp.ok) {
        const rawErr = await resp.text().catch(() => "");
        return { voices: [], error: `HTTP ${resp.status}: ${tidySnippet(rawErr, apiKey)}` };
      }
      const payload = (await resp.json()) as unknown;
      const out = isRecord(payload) && isRecord(payload.output) ? payload.output : null;
      const list = out && Array.isArray(out.voice_list) ? out.voice_list : [];
      const voices: GeminiCustomVoiceSummary[] = [];
      for (const item of list) {
        if (!isRecord(item)) continue;
        const id = cleanString(item.voice || item.voice_id);
        if (!id) continue;
        const defaultTarget =
          modelName === "voice-enrollment"
            ? "qwen-audio-3.1-tts-flash"
            : kind === "clone"
              ? QWEN_VC_TARGET_MODEL
              : QWEN_VD_TARGET_MODEL;
        voices.push({
          id,
          displayName: cleanString(item.preferred_name || item.prefix, id),
          targetModel: cleanString(item.target_model) || defaultTarget,
          kind,
          ...(typeof item.voice_prompt === "string" ? { prompt: item.voice_prompt.slice(0, 140) } : {})
        });
      }
      return { voices };
    } catch (err) {
      return { voices: [], error: formatFetchError(err, endpoint) };
    } finally {
      clearTimeout(timer);
    }
  };

  const [vd, vc, ve] = await Promise.all([
    queryKind("qwen-voice-design", "list", "design"),
    queryKind("qwen-voice-enrollment", "list", "clone"),
    queryKind("voice-enrollment", "list_voice", "design")
  ]);
  const dedup = new Map<string, GeminiCustomVoiceSummary>();
  for (const v of [...vd.voices, ...vc.voices, ...ve.voices]) {
    if (!dedup.has(v.id)) dedup.set(v.id, v);
  }
  const combined = Array.from(dedup.values());
  if (combined.length === 0 && vd.error && vc.error && ve.error) {
    return { ok: false, voices: [], error: vd.error };
  }
  return { ok: true, voices: combined };
}

export function getCuratedModelsForProvider(
  kind: PwaApiProfileKind,
  purpose: "llm" | "tts" | "all" = "all"
): ProviderModelOption[] {
  const ttsList: ProviderModelOption[] =
    kind === "dashscope"
      ? [
          { id: "qwen3-tts-instruct-flash", group: "preset", tag: "指令情绪 TTS" },
          { id: "qwen3-tts-flash", group: "preset", tag: "标准 TTS" },
          { id: "qwen3-tts-vd-2026-01-26", group: "preset", tag: "捏声定制 VD" },
          { id: "qwen3-tts-vc-2026-01-22", group: "preset", tag: "声音复刻 VC" },
          { id: "qwen-audio-3.1-tts-flash", group: "preset", tag: "3.1 统一语音" }
        ]
      : kind === "gemini"
        ? [
            { id: "gemini-3.8-flash-tts", group: "preset", tag: "3.8 语音推荐" },
            { id: "gemini-3.8-pro-tts", group: "preset", tag: "3.8 Pro 语音" },
            { id: "gemini-2.5-flash-preview-tts", group: "preset", tag: "2.5 Flash TTS" },
            { id: "gemini-2.5-pro-preview-tts", group: "preset", tag: "2.5 Pro TTS" }
          ]
        : kind === "openai"
          ? [
              { id: "gpt-4o-mini-tts", group: "preset", tag: "情感 TTS" },
              { id: "tts-1", group: "preset", tag: "低延迟 TTS" },
              { id: "tts-1-hd", group: "preset", tag: "高清 TTS" }
            ]
          : [
              { id: "gpt-4o-mini-tts", group: "preset", tag: "OpenAI 兼容 TTS" },
              { id: "tts-1", group: "preset", tag: "标准 TTS" }
            ];

  const llmList: ProviderModelOption[] =
    kind === "dashscope"
      ? [
          { id: "qwen-plus", group: "preset", tag: "对话推荐" },
          { id: "qwen-turbo", group: "preset", tag: "轻量摘要" },
          { id: "qwen-max", group: "preset", tag: "旗舰对话" },
          { id: "qwen-vl-max", group: "preset", tag: "多模态视觉" }
        ]
      : kind === "gemini"
        ? [
            { id: "gemini-2.5-flash", group: "preset", tag: "轻量多模态" },
            { id: "gemini-2.5-pro", group: "preset", tag: "旗舰推理" },
            { id: "gemini-2.5-flash-lite", group: "preset", tag: "省流提炼" }
          ]
        : kind === "openai"
          ? [
              { id: "gpt-4.1", group: "preset", tag: "旗舰对话" },
              { id: "gpt-4.1-mini", group: "preset", tag: "轻量提炼" },
              { id: "gpt-4o", group: "preset", tag: "多模态" },
              { id: "gpt-4o-mini", group: "preset", tag: "高速轻量" }
            ]
          : [
              { id: "gemini-2.5-flash", group: "preset", tag: "常用" },
              { id: "gpt-4o-mini", group: "preset", tag: "轻量" }
            ];

  if (purpose === "tts") return ttsList;
  if (purpose === "llm") return llmList;
  return [...llmList, ...ttsList];
}

function inferProfileKindFromUrlAndProvider(
  baseUrl: string,
  providerHint?: string
): PwaApiProfileKind {
  if (providerHint === "qwen-tts" || providerHint === "dashscope") return "dashscope";
  if (providerHint === "gemini-tts" || providerHint === "gemini") return "gemini";
  if (providerHint === "openai-tts" || providerHint === "openai") {
    if (!baseUrl || /api\.openai\.com/i.test(baseUrl)) return "openai";
    return "openai-compat";
  }
  if (/dashscope/i.test(baseUrl)) return "dashscope";
  if (/generativelanguage\.googleapis\.com/i.test(baseUrl)) return "gemini";
  if (/api\.openai\.com/i.test(baseUrl)) return "openai";
  return "openai-compat";
}

function normalizeModelListEndpoint(baseUrl: string, kind: PwaApiProfileKind): string {
  const clean = cleanString(baseUrl, defaultBaseUrlForProfileKind(kind)).replace(/\/+$/, "");
  if (!clean) return "";
  const withScheme = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
  if (kind === "gemini") {
    try {
      const u = new URL(withScheme);
      return `${u.origin}/v1beta/models?pageSize=200`;
    } catch {
      return `${withScheme}/v1beta/models?pageSize=200`;
    }
  }
  if (kind === "dashscope") {
    const origin = normalizeQwenDashScopeOrigin(withScheme);
    return `${origin}/compatible-mode/v1/models`;
  }
  const stripped = withScheme
    .replace(/\/chat\/completions$/i, "")
    .replace(/\/audio\/speech$/i, "")
    .replace(/\/models$/i, "");
  return `${stripped}/models`;
}

/**
 * Live-fetch available model IDs from Gemini, DashScope, OpenAI, or any OpenAI-compatible
 * provider, merged with curated recommended models for the chosen purpose.
 */
export async function fetchProviderModels(
  input: {
    kind?: PwaApiProfileKind;
    baseUrl?: string;
    apiKey?: string;
    purpose?: "llm" | "tts" | "all";
  },
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<ProviderModelListResult> {
  const startedAt = Date.now();
  const purpose = input.purpose || "all";
  const kind = input.kind
    ? normalizeProfileKind(input.kind)
    : inferProfileKindFromUrlAndProvider(cleanString(input.baseUrl));
  const curated = getCuratedModelsForProvider(kind, purpose);
  const apiKey = cleanString(input.apiKey);
  const endpoint = normalizeModelListEndpoint(cleanString(input.baseUrl), kind);

  if (!endpoint) {
    return {
      ok: true,
      models: curated,
      liveCount: 0,
      latencyMs: Date.now() - startedAt,
      source: "preset",
      warning: "尚未填写 Base URL，当前展示推荐预设模型。"
    };
  }
  if (!apiKey) {
    return {
      ok: true,
      models: curated,
      liveCount: 0,
      latencyMs: Date.now() - startedAt,
      source: "preset",
      warning: "尚未填写或绑定 API Key，当前展示推荐预设模型。"
    };
  }
  const keyErr = validateHeaderApiKey(apiKey);
  if (keyErr) {
    return {
      ok: false,
      models: curated,
      liveCount: 0,
      latencyMs: Date.now() - startedAt,
      error: keyErr
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (kind === "gemini") {
      headers["x-goog-api-key"] = apiKey;
    } else {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    const resp = await fetchImpl(endpoint, {
      method: "GET",
      headers,
      signal: controller.signal
    });
    const latencyMs = Date.now() - startedAt;
    if (!resp.ok) {
      const rawErr = await resp.text().catch(() => "");
      return {
        ok: true,
        models: curated,
        liveCount: 0,
        latencyMs,
        source: "preset",
        warning: `服务商未返回在线列表（HTTP ${resp.status}: ${tidySnippet(rawErr, apiKey)}），已回退推荐预设。`
      };
    }

    const payload = (await resp.json()) as unknown;
    const rawIds: string[] = [];
    if (isRecord(payload)) {
      if (Array.isArray(payload.data)) {
        for (const item of payload.data) {
          if (isRecord(item) && typeof item.id === "string" && item.id.trim()) {
            rawIds.push(item.id.trim());
          } else if (typeof item === "string" && item.trim()) {
            rawIds.push(item.trim());
          }
        }
      } else if (Array.isArray(payload.models)) {
        for (const item of payload.models) {
          if (isRecord(item)) {
            const rawName = cleanString(item.name || item.id);
            if (!rawName) continue;
            rawIds.push(rawName.replace(/^models\//, ""));
          } else if (typeof item === "string" && item.trim()) {
            rawIds.push(item.trim().replace(/^models\//, ""));
          }
        }
      }
    } else if (Array.isArray(payload)) {
      for (const item of payload) {
        if (isRecord(item) && typeof item.id === "string" && item.id.trim()) {
          rawIds.push(item.id.trim());
        } else if (typeof item === "string" && item.trim()) {
          rawIds.push(item.trim());
        }
      }
    }

    const dedupLive = Array.from(new Set(rawIds)).filter((id) => id.length <= 140);
    const scoreModel = (id: string): number => {
      const low = id.toLowerCase();
      if (purpose === "tts") {
        if (/tts|audio|speech|voice|cosyvoice/i.test(low)) return 0;
        return 2;
      }
      if (purpose === "llm") {
        if (/embedding|whisper|dall-e|imagen|veo|tts|moderation|rerank/i.test(low)) return 3;
        if (/gemini-2\.5|gemini-3|gpt-4\.1|gpt-4o|claude|deepseek|qwen3|qwen-max|qwen-plus/i.test(low)) return 0;
        return 1;
      }
      return 1;
    };
    dedupLive.sort((a, b) => {
      const diff = scoreModel(a) - scoreModel(b);
      return diff !== 0 ? diff : a.localeCompare(b);
    });

    const seen = new Set<string>();
    const merged: ProviderModelOption[] = [];
    for (const id of dedupLive.slice(0, 180)) {
      seen.add(id);
      const tag = /tts|speech|voice/i.test(id)
        ? "语音"
        : /flash|lite|mini|turbo/i.test(id)
          ? "轻量"
          : /pro|max|opus|sonnet/i.test(id)
            ? "旗舰"
            : undefined;
      merged.push({ id, group: "live", ...(tag ? { tag } : {}) });
    }
    for (const preset of curated) {
      if (!seen.has(preset.id)) {
        seen.add(preset.id);
        merged.push(preset);
      }
    }

    return {
      ok: true,
      models: merged,
      liveCount: dedupLive.length,
      latencyMs,
      source: endpoint
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: true,
      models: curated,
      liveCount: 0,
      latencyMs,
      source: "preset",
      warning: isAbort
        ? "拉取在线模型列表超时（>15s），已回退推荐预设。"
        : `拉取在线列表失败（${formatFetchError(err, endpoint)}），已回退推荐预设。`
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Zero-retype migration: scans existing decrypted LLM & TTS slots in R2 runtime config,
 * deduplicates `(kind, origin, apiKey)` into reusable `apiProfiles`, and binds `credentialId`
 * back onto every matching slot so users never need to re-enter one-time-view API keys.
 */
export function importExistingApiProfilesFromConfig(
  existing: PwaRuntimeConfig,
  now = new Date().toISOString()
): { config: PwaRuntimeConfig; importedCount: number; boundSlots: number } {
  const profiles: PwaApiProfile[] = Array.isArray(existing.apiProfiles)
    ? existing.apiProfiles.map((p) => ({ ...p }))
    : [];
  let importedCount = 0;
  let boundSlots = 0;

  const ensureProfile = (
    nameHint: string,
    kind: PwaApiProfileKind,
    rawBaseUrl: string,
    apiKey: string
  ): string | undefined => {
    const cleanKey = cleanString(apiKey);
    if (!cleanKey) return undefined;
    const canonicalBase =
      kind === "dashscope"
        ? normalizeQwenDashScopeOrigin(rawBaseUrl)
        : kind === "gemini"
          ? (() => {
              try {
                return new URL(rawBaseUrl || defaultBaseUrlForProfileKind("gemini")).origin;
              } catch {
                return defaultBaseUrlForProfileKind("gemini");
              }
            })()
          : cleanString(rawBaseUrl, defaultBaseUrlForProfileKind(kind)).replace(/\/+$/, "");
    const targetOrigin = normalizedUrlOrigin(canonicalBase) || canonicalBase.toLowerCase();

    const matched = profiles.find((p) => {
      if (p.apiKey !== cleanKey) return false;
      const pOrigin =
        normalizedUrlOrigin(p.baseUrl || defaultBaseUrlForProfileKind(p.kind)) ||
        p.baseUrl.toLowerCase();
      return p.kind === kind && pOrigin === targetOrigin;
    });
    if (matched) return matched.id;

    let label = cleanString(nameHint);
    if (kind === "dashscope") {
      label = /intl/i.test(canonicalBase) ? "阿里云百炼 (国际)" : "阿里云百炼 DashScope";
    } else if (kind === "gemini") {
      label = "Google Gemini 官方";
    } else if (kind === "openai") {
      label = "OpenAI 官方";
    } else if (!label) {
      try {
        label = new URL(canonicalBase).host;
      } catch {
        label = "自定义接口凭证";
      }
    }
    const existingNames = new Set(profiles.map((p) => p.name));
    let uniqueLabel = label.slice(0, 56);
    let idx = 2;
    while (existingNames.has(uniqueLabel)) {
      uniqueLabel = `${label.slice(0, 50)} #${idx}`;
      idx += 1;
    }

    const id = `cred-${createUlid().slice(-8).toLowerCase()}`;
    profiles.push({
      id,
      name: uniqueLabel,
      kind,
      baseUrl: canonicalBase,
      apiKey: cleanKey,
      updatedAt: now
    });
    importedCount += 1;
    return id;
  };

  const next: PwaRuntimeConfig = {
    ...existing,
    llm: {
      ...existing.llm,
      primary: { ...existing.llm.primary },
      fallbacks: (existing.llm.fallbacks || []).map((ep) => ({ ...ep }))
    },
    ...(existing.tts
      ? {
          tts: {
            ...existing.tts,
            fallback: { ...existing.tts.fallback }
          }
        }
      : {})
  };

  const bindLlm = (ep: PwaLlmEndpoint) => {
    if (!ep.apiKey?.trim()) return;
    if (ep.credentialId && profiles.some((p) => p.id === ep.credentialId)) return;
    const kind = inferProfileKindFromUrlAndProvider(ep.baseUrl);
    const id = ensureProfile(ep.name, kind, ep.baseUrl, ep.apiKey);
    if (id) {
      ep.credentialId = id;
      boundSlots += 1;
    }
  };
  bindLlm(next.llm.primary);
  for (const fb of next.llm.fallbacks) bindLlm(fb);

  if (next.tts && next.tts.apiKey?.trim()) {
    if (!next.tts.credentialId || !profiles.some((p) => p.id === next.tts!.credentialId)) {
      const kind = inferProfileKindFromUrlAndProvider(next.tts.baseUrl || "", next.tts.provider);
      const id = ensureProfile("主语音凭证", kind, next.tts.baseUrl || "", next.tts.apiKey);
      if (id) {
        next.tts.credentialId = id;
        boundSlots += 1;
      }
    }
  }
  if (next.tts?.fallback && next.tts.fallback.type !== "none" && next.tts.fallback.apiKey?.trim()) {
    if (
      !next.tts.fallback.credentialId ||
      !profiles.some((p) => p.id === next.tts!.fallback.credentialId)
    ) {
      const kind = inferProfileKindFromUrlAndProvider(
        next.tts.fallback.baseUrl || "",
        next.tts.fallback.type
      );
      const id = ensureProfile(
        "备用语音凭证",
        kind,
        next.tts.fallback.baseUrl || "",
        next.tts.fallback.apiKey
      );
      if (id) {
        next.tts.fallback.credentialId = id;
        boundSlots += 1;
      }
    }
  }

  next.apiProfiles = profiles;
  next.updatedAt = now;
  return { config: next, importedCount, boundSlots };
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
