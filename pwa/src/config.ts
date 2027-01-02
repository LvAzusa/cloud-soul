import { normalizePersonaBehaviors, type PersonaBehavior, normalizeBackgroundPolicy, pushPrivacyMode, type BackgroundModelPolicy, type PushPrivacyMode } from "../../src/types.ts";
export type { BackgroundModelPolicy, BackgroundPurpose } from "../../src/types.ts";
/**
 * CloudSoul PWA runtime configuration (shared contract with desktop `src/sync/pwa-config.ts`).
 *
 * The desktop encrypts a `PwaRuntimeConfig` JSON document with AES-256-GCM and stores the
 * envelope at `<VAULT_PREFIX>/pwa/runtime-config.enc.json`. The Worker decrypts it with
 * WebCrypto using the `PWA_CONFIG_KEY` secret. When the key is unset, the object is missing,
 * or the envelope cannot be decrypted, we gracefully fall back to the legacy `.dev.vars`
 * configuration (APP_PASSWORD / LLM_*).
 *
 * IMPORTANT: never return apiKey / baseUrl / passwordHash / PWA_CONFIG_KEY from public APIs.
 */

export const PWA_CONFIG_REL_KEY = "pwa/runtime-config.enc.json";
export const PWA_APPROVALS_PREFIX = "pwa/approvals/";
export const PWA_APPROVAL_INDEX_KEY = "pwa/approvals/index.json";
export const PWA_PERSONA_DIRECTORY_KEY = "pwa/index/personas.json";
export const PWA_PROJECTIONS_PREFIX = "pwa/projections";
export const RUNTIME_CONFIG_CACHE_TTL_MS = 30_000;

const PWA_CONFIG_KDF_PREFIX = "cloud-soul-pwa-config-v1:";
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

export type PwaTtsProvider = "gemini-tts" | "qwen-tts" | "openai-tts";
export type PwaTtsFallbackType = "none" | "gemini-tts" | "qwen-tts" | "openai-tts";
export type PwaTtsEmotionMode = "local" | "llm" | "off";

export interface PwaTtsFallbackConfig {
  type: PwaTtsFallbackType;
  baseUrl?: string;
  apiKey?: string;
  voiceId?: string;
  model?: string;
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
  fallback?: PwaTtsFallbackConfig;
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

export interface RedactedVoiceCapabilities {
  ttsEnabled: boolean;
  ttsAutoPlay: boolean;
  ttsProvider: PwaTtsProvider;
  ttsEmotionMode: PwaTtsEmotionMode;
  ttsFallbackType: PwaTtsFallbackType;
  sttEnabled: boolean;
  sttEndpointId: string | null;
  expression: PwaExpressionConfig;
  webPushEnabled: boolean;
  vapidPublicKey: string | null;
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

export interface RuntimeConfigEnv {
  VAULT_BUCKET?: R2Bucket;
  VAULT_PREFIX?: string;
  PWA_CONFIG_KEY?: string;
  APP_PASSWORD?: string;
  LLM_BASE_URL?: string;
  LLM_API_KEY?: string;
  LLM_MODEL?: string;
}

export interface ResolvedRuntimeConfig {
  config: PwaRuntimeConfig;
  source: "r2" | "env";
  /** Only present when PWA_CONFIG_KEY is set and the R2 config could not be loaded/decrypted. */
  configError?: string;
  configErrorCode?: string;
  cachedAt: number;
}

/** Safe endpoint shape allowed in `/api/health` and `/api/vault` responses. */
export interface RedactedEndpointSummary {
  id: string;
  name: string;
  model: string;
  isPrimary: boolean;
  enabled: boolean;
}

export class RuntimeConfigError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = "RuntimeConfigError";
    this.code = code;
  }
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

export function normalizePrefix(prefix?: string): string {
  return (prefix || "cloud-soul").replace(/^\/+|\/+$/g, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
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

function normalizeRetryPolicy(input: unknown): PwaRetryPolicy {
  const defaults = createDefaultPwaRetryPolicy();
  const source = isRecord(input) ? input : {};
  const statusCodesRaw = Array.isArray(source.retryStatusCodes)
    ? source.retryStatusCodes
    : defaults.retryStatusCodes;
  const statusCodes: number[] = [];
  for (const value of statusCodesRaw) {
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const code = Math.round(value);
    if (code >= 100 && code <= 599 && !statusCodes.includes(code)) statusCodes.push(code);
  }
  return {
    requestTimeoutMs: boundedNumber(source.requestTimeoutMs, defaults.requestTimeoutMs, 1, 600000),
    retryCount: boundedNumber(source.retryCount, defaults.retryCount, 0, 20),
    retryDelayMs: boundedNumber(source.retryDelayMs, defaults.retryDelayMs, 0, 300000),
    backoffMultiplier: boundedNumber(source.backoffMultiplier, defaults.backoffMultiplier, 1, 10, false),
    retryStatusCodes: statusCodes,
    cooldownMs: boundedNumber(source.cooldownMs, defaults.cooldownMs, 0, 3600000)
  };
}

function normalizeEndpoint(input: unknown, fallbackId: string, fallbackName: string): PwaLlmEndpoint | null {
  if (!isRecord(input)) return null;
  const id = text(input.id) || fallbackId;
  const name = text(input.name) || fallbackName;
  return {
    id,
    name,
    baseUrl: text(input.baseUrl).replace(/\/+$/, ""),
    apiKey: typeof input.apiKey === "string" ? input.apiKey.trim() : "",
    model: text(input.model),
    enabled: input.enabled !== false
  };
}

/**
 * Normalize a decrypted runtime config defensively. Throws `RuntimeConfigError` when the
 * document is not a schemaVersion 1 CloudSoul PWA config.
 */
export function normalizePwaRuntimeConfig(input: unknown): PwaRuntimeConfig {
  if (!isRecord(input) || input.schemaVersion !== 1) {
    throw new RuntimeConfigError("云端运行时配置格式无效（schemaVersion 不受支持）", "CONFIG_SCHEMA_INVALID");
  }
  if (!isRecord(input.auth) || !isRecord(input.llm)) {
    throw new RuntimeConfigError("云端运行时配置格式无效（缺少 auth / llm 字段）", "CONFIG_SCHEMA_INVALID");
  }
  const primary = normalizeEndpoint(input.llm.primary, "primary", "主模型");
  if (!primary) {
    throw new RuntimeConfigError("云端运行时配置格式无效（缺少主模型端点）", "CONFIG_SCHEMA_INVALID");
  }
  const fallbacksRaw = Array.isArray(input.llm.fallbacks) ? input.llm.fallbacks : [];
  const fallbacks: PwaLlmEndpoint[] = [];
  fallbacksRaw.forEach((raw, index) => {
    const endpoint = normalizeEndpoint(raw, `fallback-${index + 1}`, `备用模型 ${index + 1}`);
    if (endpoint) fallbacks.push(endpoint);
  });

  const authRaw = input.auth;
  const authVersion =
    typeof authRaw.authVersion === "number" &&
    Number.isInteger(authRaw.authVersion) &&
    authRaw.authVersion >= 1
      ? authRaw.authVersion
      : 1;
  const auth: PwaAuthConfig = {
    enabled: authRaw.enabled === true,
    authVersion
  };
  const passwordSalt = text(authRaw.passwordSalt);
  const passwordHash = text(authRaw.passwordHash);
  if (passwordSalt && passwordHash) {
    auth.passwordSalt = passwordSalt;
    auth.passwordHash = passwordHash;
  }

  const featuresRaw = isRecord(input.features) ? input.features : {};
  const pwaUrl = text(input.pwaUrl);
  const summaryEndpointId = text(input.summaryEndpointId).slice(0, 120);

  const ttsRaw = isRecord(input.tts) ? input.tts : null;
  const ttsFallbackRaw = ttsRaw && isRecord(ttsRaw.fallback) ? ttsRaw.fallback : {};
  const hasTopProvider =
    ttsRaw &&
    (ttsRaw.provider === "gemini-tts" ||
      ttsRaw.provider === "qwen-tts" ||
      ttsRaw.provider === "openai-tts");
  const legacyMigrated =
    Boolean(ttsRaw) &&
    !hasTopProvider &&
    (ttsFallbackRaw.type === "gemini-tts" ||
      ttsFallbackRaw.type === "qwen-tts" ||
      ttsFallbackRaw.type === "openai-tts");
  const rawFallbackType = legacyMigrated ? "none" : text(ttsFallbackRaw.type);
  const fallbackType: PwaTtsFallbackType =
    rawFallbackType === "gemini-tts" ||
    rawFallbackType === "qwen-tts" ||
    rawFallbackType === "openai-tts"
      ? rawFallbackType
      : "none";
  const provider: PwaTtsProvider =
    ttsRaw?.provider === "openai-tts" || (legacyMigrated && ttsFallbackRaw.type === "openai-tts")
      ? "openai-tts"
      : ttsRaw?.provider === "qwen-tts" || (legacyMigrated && ttsFallbackRaw.type === "qwen-tts")
        ? "qwen-tts"
        : "gemini-tts";
  const defaultModelFor = (p: PwaTtsProvider | PwaTtsFallbackType) =>
    p === "openai-tts"
      ? "tts-1"
      : p === "qwen-tts"
        ? "qwen3-tts-instruct-flash"
        : "gemini-3.8-flash-tts";
  const defaultVoiceFor = (p: PwaTtsProvider | PwaTtsFallbackType) =>
    p === "openai-tts" ? "nova" : p === "qwen-tts" ? "Cherry" : "Leda";
  const rawEmotion = ttsRaw ? text(ttsRaw.emotionMode) : "";
  const emotionMode: PwaTtsEmotionMode =
    rawEmotion === "llm" || rawEmotion === "off" ? rawEmotion : "local";

  const rawPersonaVoices = isRecord(ttsRaw?.personaVoices) ? ttsRaw!.personaVoices : null;
  const personaVoices: Record<string, PwaPersonaVoiceOverride> = {};
  if (rawPersonaVoices) {
    for (const [pid, rawEntry] of Object.entries(rawPersonaVoices)) {
      const cleanPid = pid.trim();
      if (!cleanPid || !isRecord(rawEntry)) continue;
      const pRaw = text(rawEntry.provider);
      const oProvider: PwaTtsProvider | undefined =
        pRaw === "gemini-tts" || pRaw === "qwen-tts" || pRaw === "openai-tts" ? pRaw : undefined;
      const oBaseUrl = text(rawEntry.baseUrl).replace(/\/+$/, "");
      const oApiKey = typeof rawEntry.apiKey === "string" ? rawEntry.apiKey.trim() : "";
      const oModel = text(rawEntry.model);
      const oVoiceId = text(rawEntry.voiceId);
      const oBaseStyle = text(rawEntry.baseStyle);
      if (oProvider || oBaseUrl || oApiKey || oModel || oVoiceId || oBaseStyle) {
        personaVoices[cleanPid] = {
          ...(oProvider ? { provider: oProvider } : {}),
          ...(oBaseUrl ? { baseUrl: oBaseUrl } : {}),
          ...(oApiKey ? { apiKey: oApiKey } : {}),
          ...(oModel ? { model: oModel } : {}),
          ...(oVoiceId ? { voiceId: oVoiceId } : {}),
          ...(oBaseStyle ? { baseStyle: oBaseStyle } : {})
        };
      }
    }
  }

  const tts: PwaTtsConfig | undefined = ttsRaw
    ? {
        enabled: ttsRaw.enabled === true,
        autoPlay: ttsRaw.autoPlay === true,
        provider,
        baseUrl: text(hasTopProvider ? ttsRaw.baseUrl : legacyMigrated ? ttsFallbackRaw.baseUrl : "").replace(
          /\/+$/,
          ""
        ),
        apiKey:
          typeof (hasTopProvider ? ttsRaw.apiKey : legacyMigrated ? ttsFallbackRaw.apiKey : "") === "string"
            ? String(hasTopProvider ? ttsRaw.apiKey : legacyMigrated ? ttsFallbackRaw.apiKey : "").trim()
            : "",
        model:
          text(hasTopProvider ? ttsRaw.model : legacyMigrated ? ttsFallbackRaw.model : "") ||
          defaultModelFor(provider),
        voiceId:
          text(hasTopProvider ? ttsRaw.voiceId : legacyMigrated ? ttsFallbackRaw.voiceId : "") ||
          defaultVoiceFor(provider),
        baseStyle: text(ttsRaw.baseStyle),
        emotionMode,
        ...(Object.keys(personaVoices).length > 0 ? { personaVoices } : {}),
        fallback: {
          type: fallbackType,
          baseUrl: legacyMigrated ? "" : text(ttsFallbackRaw.baseUrl).replace(/\/+$/, ""),
          apiKey:
            !legacyMigrated && typeof ttsFallbackRaw.apiKey === "string"
              ? ttsFallbackRaw.apiKey.trim()
              : "",
          voiceId: text(ttsFallbackRaw.voiceId) || defaultVoiceFor(fallbackType),
          model: text(ttsFallbackRaw.model) || defaultModelFor(fallbackType)
        }
      }
    : undefined;

  const sttRaw = isRecord(input.stt) ? input.stt : null;
  const sttEndpointId = sttRaw ? text(sttRaw.endpointId).slice(0, 120) : "";
  const stt: PwaSttConfig | undefined = sttRaw
    ? {
        enabled: sttRaw.enabled !== false,
        ...(sttEndpointId ? { endpointId: sttEndpointId } : {})
      }
    : undefined;

  const exprRaw = isRecord(input.expression) ? input.expression : null;
  const exprVoiceMode = exprRaw ? text(exprRaw.voiceAutoMode) : "";
  const exprStage = exprRaw ? text(exprRaw.stageDirectionLevel) : "";
  const exprCadence = exprRaw ? text(exprRaw.replyCadence) : "";
  const exprLength = exprRaw ? text(exprRaw.replyLength) : "";
  const exprEmoji = exprRaw ? text(exprRaw.emojiPolicy) : "";
  const exprMemSens = exprRaw ? text(exprRaw.autoMemorySensitivity) : "";
  const hhmm = (v: unknown, fb: string) => {
    const s = text(v);
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : fb;
  };
  const expression: PwaExpressionConfig | undefined = exprRaw
    ? {
        personas: normalizePersonaBehaviors(exprRaw.personas),
        stickerProbability: boundedNumber(exprRaw.stickerProbability, 45, 0, 100),
        voiceAutoMode:
          exprVoiceMode === "always" ||
          exprVoiceMode === "probability" ||
          exprVoiceMode === "emotional"
            ? exprVoiceMode
            : "manual",
        voiceAutoProbability: boundedNumber(exprRaw.voiceAutoProbability, 60, 0, 100),
        stageDirectionLevel:
          exprStage === "none" || exprStage === "concise" || exprStage === "balanced" || exprStage === "vivid"
            ? exprStage
            : "none",
        replyCadence: exprCadence === "single" ? "single" : "burst",
        replyLength: exprLength === "short" || exprLength === "free" ? exprLength : "medium",
        emojiPolicy: exprEmoji === "ban" || exprEmoji === "allow" ? exprEmoji : "minimal",
        autoMemorySensitivity:
          exprMemSens === "low" || exprMemSens === "medium" ? exprMemSens : "high",
        proactiveDailyCap: boundedNumber(exprRaw.proactiveDailyCap, 2, 0, 5),
        quietHoursStart: hhmm(exprRaw.quietHoursStart, "23:30"),
        quietHoursEnd: hhmm(exprRaw.quietHoursEnd, "08:30")
      }
    : undefined;

  const pushRaw = isRecord(input.webPush) ? input.webPush : null;
  const parseJwk = (raw: unknown): PwaWebPushPrivateKeyJwk | undefined => {
    if (!isRecord(raw)) return undefined;
    const kty = text(raw.kty);
    const crv = text(raw.crv);
    const x = text(raw.x);
    const y = text(raw.y);
    const d = text(raw.d);
    if (kty !== "EC" || crv !== "P-256" || !x || !y || !d) return undefined;
    return { kty: "EC", crv: "P-256", x, y, d };
  };
  const pushSubjectRaw = pushRaw ? text(pushRaw.subject).slice(0, 180) : "";
  const pushSubject =
    /^(mailto:|https:\/\/)/i.test(pushSubjectRaw) && !/@localhost$/i.test(pushSubjectRaw)
      ? pushSubjectRaw
      : "mailto:notifications@cloudsoul.app";
  const pushPrivJwk = pushRaw ? parseJwk(pushRaw.vapidPrivateKeyJwk) : undefined;
  const pushActivePersonaId = pushRaw ? text(pushRaw.activePersonaId).slice(0, 64) : "";
  const webPush: PwaWebPushConfig | undefined = pushRaw
    ? {
        privacyMode: pushPrivacyMode(pushRaw.privacyMode),
        enabled: pushRaw.enabled === true,
        subject: pushSubject,
        vapidPublicKey: text(pushRaw.vapidPublicKey).slice(0, 180),
        ...(pushPrivJwk ? { vapidPrivateKeyJwk: pushPrivJwk } : {}),
        cooldownMinutes: boundedNumber(pushRaw.cooldownMinutes, 300, 30, 1440),
        timezoneOffsetMinutes: boundedNumber(pushRaw.timezoneOffsetMinutes, 480, -720, 840),
        ...(pushActivePersonaId ? { activePersonaId: pushActivePersonaId } : {})
      }
    : undefined;

  return {
    schemaVersion: 1,
    ...(pwaUrl ? { pwaUrl } : {}),
    ...(summaryEndpointId ? { summaryEndpointId } : {}),
    auth,
    llm: {
      primary,
      fallbacks,
      retryPolicy: normalizeRetryPolicy(input.llm.retryPolicy),
      allowClientModelSwitch: input.llm.allowClientModelSwitch !== false
    },
    features: {
      allowAutoMemoryCard: featuresRaw.allowAutoMemoryCard !== false,
      allowImageUpload: featuresRaw.allowImageUpload !== false,
      allowHandoffWrite: featuresRaw.allowHandoffWrite !== false
    },
    ...(tts ? { tts } : {}),
    ...(stt ? { stt } : {}),
    ...(expression ? { expression } : {}),
    backgroundPolicy: normalizeBackgroundPolicy(input.backgroundPolicy as Partial<BackgroundModelPolicy>),
    ...(webPush ? { webPush } : {}),
    updatedAt: text(input.updatedAt) || new Date().toISOString(),
    updatedByDevice: text(input.updatedByDevice) || "unknown"
  };
}

/** Backward-compatible configuration built from `.dev.vars` / Worker secrets. */
export function buildEnvFallbackConfig(
  env: Pick<RuntimeConfigEnv, "APP_PASSWORD" | "LLM_BASE_URL" | "LLM_API_KEY" | "LLM_MODEL">
): PwaRuntimeConfig {
  const now = new Date();
  return {
    schemaVersion: 1,
    auth: {
      enabled: Boolean((env.APP_PASSWORD || "").trim()),
      authVersion: 1
    },
    llm: {
      primary: {
        id: "primary",
        name: "主模型",
        baseUrl: (env.LLM_BASE_URL || "").trim().replace(/\/+$/, ""),
        apiKey: (env.LLM_API_KEY || "").trim(),
        model: (env.LLM_MODEL || "").trim(),
        enabled: true
      },
      fallbacks: [],
      retryPolicy: createDefaultPwaRetryPolicy(),
      allowClientModelSwitch: false
    },
    features: {
      allowAutoMemoryCard: false,
      allowImageUpload: true,
      allowHandoffWrite: true
    },
    updatedAt: now.toISOString(),
    updatedByDevice: "env-fallback"
  };
}

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

function decodeBase64Url(value: unknown, field: string, expectedBytes?: number): Uint8Array {
  if (typeof value !== "string" || !BASE64URL_RE.test(value)) {
    throw new RuntimeConfigError(`云端运行时配置格式无效（${field} 不是 base64url）`, "CONFIG_SCHEMA_INVALID");
  }
  let padded = value.replace(/-/g, "+").replace(/_/g, "/");
  padded += "=".repeat((4 - (padded.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new RuntimeConfigError(`云端运行时配置格式无效（${field} 无法解码）`, "CONFIG_SCHEMA_INVALID");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (expectedBytes !== undefined && bytes.length !== expectedBytes) {
    throw new RuntimeConfigError(
      `云端运行时配置格式无效（${field} 长度应为 ${expectedBytes} 字节）`,
      "CONFIG_SCHEMA_INVALID"
    );
  }
  return bytes;
}

export function parseRuntimeConfigEnvelope(input: unknown): PwaEncryptedConfigEnvelope {
  if (!isRecord(input)) {
    throw new RuntimeConfigError("云端运行时配置格式无效（信封不是 JSON 对象）", "CONFIG_SCHEMA_INVALID");
  }
  if (
    input.v !== 1 ||
    input.alg !== PWA_ALGORITHM ||
    input.kdf !== PWA_KDF ||
    typeof input.salt !== "string" ||
    typeof input.iv !== "string" ||
    typeof input.ct !== "string"
  ) {
    throw new RuntimeConfigError("云端运行时配置信封不受支持", "CONFIG_SCHEMA_INVALID");
  }
  decodeBase64Url(input.salt, "salt", 16);
  decodeBase64Url(input.iv, "iv", 12);
  const ct = decodeBase64Url(input.ct, "ct");
  if (ct.length < 16) {
    throw new RuntimeConfigError("云端运行时配置密文被截断", "CONFIG_SCHEMA_INVALID");
  }
  return {
    v: 1,
    alg: PWA_ALGORITHM,
    kdf: PWA_KDF,
    salt: input.salt,
    iv: input.iv,
    ct: input.ct,
    updatedAt: typeof input.updatedAt === "string" ? input.updatedAt : "",
    updatedByDevice: typeof input.updatedByDevice === "string" ? input.updatedByDevice : ""
  };
}

/**
 * Decrypt a `PwaEncryptedConfigEnvelope` using WebCrypto.
 * key = SHA-256(utf8("cloud-soul-pwa-config-v1:" + masterKey.trim() + ":" + salt)).
 */
export async function decryptRuntimeConfigEnvelope(
  envelopeInput: unknown,
  masterKey: string
): Promise<PwaRuntimeConfig> {
  return normalizePwaRuntimeConfig(await decryptRawConfig(envelopeInput, masterKey));
}

async function decryptRawConfig(envelopeInput: unknown, masterKey: string) {
  const normalizedKey = masterKey.trim();
  if (!normalizedKey) {
    throw new RuntimeConfigError("PWA_CONFIG_KEY 为空", "CONFIG_KEY_MISSING");
  }
  const envelope = parseRuntimeConfigEnvelope(envelopeInput);
  const saltBytes = decodeBase64Url(envelope.salt, "salt", 16);
  const iv = decodeBase64Url(envelope.iv, "iv", 12);
  const ciphertextAndTag = decodeBase64Url(envelope.ct, "ct");
  if (ciphertextAndTag.length < 16) {
    throw new RuntimeConfigError("云端运行时配置密文被截断", "CONFIG_SCHEMA_INVALID");
  }

  const encoder = new TextEncoder();
  // The contract KDF binds the master key to the base64url salt STRING (not the raw bytes).
  const keyMaterial = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(`${PWA_CONFIG_KDF_PREFIX}${normalizedKey}:${envelope.salt}`)
  );
  const key = await crypto.subtle.importKey(
    "raw",
    keyMaterial,
    { name: "AES-GCM" },
    false,
    ["decrypt"]
  );

  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, tagLength: 128 },
      key,
      ciphertextAndTag
    );
  } catch {
    throw new RuntimeConfigError(
      "云端运行时配置无法解密（请检查 Worker 的 PWA_CONFIG_KEY 是否与桌面端一致）",
      "CONFIG_DECRYPT_FAILED"
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(plaintext));
  } catch {
    throw new RuntimeConfigError("云端运行时配置解密后不是有效 JSON", "CONFIG_SCHEMA_INVALID");
  }
  void saltBytes;
  if (!isRecord(parsed)) throw new RuntimeConfigError("配置无效", "CONFIG_SCHEMA_INVALID");
  return parsed;
}

export const runtimeStorage = new WeakMap<PwaRuntimeConfig, { bucket: R2Bucket; prefix: string; etag: string }>();

export async function isRuntimeConfigCurrent(config: PwaRuntimeConfig): Promise<boolean> {
  const storage = runtimeStorage.get(config);
  if (!storage) return true;
  const latest = await storage.bucket.head(storage.prefix + "/" + PWA_CONFIG_REL_KEY).catch(() => null);
  return Boolean(latest?.etag && latest.etag === storage.etag);
}

interface CacheEntry {
  expiresAt: number;
  resolved: ResolvedRuntimeConfig;
}

let configCache = new WeakMap<object, Map<string, CacheEntry>>();
let inflightConfig = new WeakMap<object, Map<string, Promise<ResolvedRuntimeConfig>>>();

/** Test hook: forget cached runtime configs in this isolate. */
export function clearRuntimeConfigCache(): void {
  configCache = new WeakMap<object, Map<string, CacheEntry>>();
  inflightConfig = new WeakMap<object, Map<string, Promise<ResolvedRuntimeConfig>>>();
}

function cacheKeyFor(env: RuntimeConfigEnv): string {
  return `${normalizePrefix(env.VAULT_PREFIX)}\u0000${(env.PWA_CONFIG_KEY || "").trim()}`;
}

function envFallbackResolved(
  env: RuntimeConfigEnv,
  error?: { message: string; code: string }
): ResolvedRuntimeConfig {
  return {
    config: buildEnvFallbackConfig(env),
    source: "env",
    ...(error ? { configError: error.message, configErrorCode: error.code } : {}),
    cachedAt: Date.now()
  };
}

function safeConfigError(err: unknown): { message: string; code: string } {
  if (err instanceof RuntimeConfigError) {
    return { message: err.message, code: err.code };
  }
  return { message: "读取云端运行时配置失败", code: "CONFIG_READ_FAILED" };
}

/**
 * Load the effective runtime config. Decrypted R2 configs are cached for 30 seconds in the
 * Worker isolate; `forceRefresh` bypasses that cache. Falls back to env config when the key
 * is unset, the R2 object is absent, or reading/decrypting fails.
 */
export async function loadRuntimeConfig(
  env: RuntimeConfigEnv,
  options?: { forceRefresh?: boolean }
): Promise<ResolvedRuntimeConfig> {
  const bucket = env.VAULT_BUCKET;
  const masterKey = (env.PWA_CONFIG_KEY || "").trim();
  if (!bucket || !masterKey) {
    return envFallbackResolved(env);
  }

  const forceRefresh = options?.forceRefresh === true;
  const key = cacheKeyFor(env);
  const now = Date.now();

  if (!forceRefresh) {
    const cached = configCache.get(bucket)?.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.resolved;
    }
  }

  let inflightBucket = inflightConfig.get(bucket);
  if (!inflightBucket) {
    inflightBucket = new Map();
    inflightConfig.set(bucket, inflightBucket);
  }
  const existingInflight = inflightBucket.get(key);
  if (existingInflight) {
    // Coalesce concurrent loads. For a forced refresh we still want fresh data afterwards,
    // so only reuse the in-flight promise when no bypass was requested.
    if (!forceRefresh) return existingInflight;
    await existingInflight.catch(() => undefined);
  }

  const loadPromise = (async (): Promise<ResolvedRuntimeConfig> => {
    const prefix = normalizePrefix(env.VAULT_PREFIX);
    const objectKey = `${prefix}/${PWA_CONFIG_REL_KEY}`;
    let resolved: ResolvedRuntimeConfig;
    try {
      const obj = await bucket.get(objectKey);
      if (!obj) {
        // Backward-compatible: env config when the runtime config object does not exist.
        resolved = envFallbackResolved(env);
      } else {
        const rawText = await obj.text();
        let envelopeJson: unknown;
        try {
          envelopeJson = JSON.parse(rawText);
        } catch {
          throw new RuntimeConfigError("云端运行时配置不是有效 JSON", "CONFIG_SCHEMA_INVALID");
        }
        const config = await decryptRuntimeConfigEnvelope(envelopeJson, masterKey);
        runtimeStorage.set(config, { bucket, prefix, etag: obj.etag });
        resolved = { config, source: "r2", cachedAt: Date.now() };
      }
    } catch (err) {
      // A set key + unreadable/undecryptable object degrades to env config, reporting a
      // secret-free diagnostic through /api/health.
      resolved = envFallbackResolved(env, safeConfigError(err));
    }
    return resolved;
  })();

  inflightBucket.set(key, loadPromise);
  try {
    const resolved = await loadPromise;
    const bucketCache = configCache.get(bucket) ?? new Map<string, CacheEntry>();
    bucketCache.set(key, {
      expiresAt: Date.now() + RUNTIME_CONFIG_CACHE_TTL_MS,
      resolved
    });
    configCache.set(bucket, bucketCache);
    return resolved;
  } finally {
    if (inflightBucket.get(key) === loadPromise) inflightBucket.delete(key);
  }
}

/** Enabled endpoints in declared order (primary first, then fallbacks). */
export function enabledLlmEndpoints(config: PwaRuntimeConfig): PwaLlmEndpoint[] {
  return [config.llm.primary, ...config.llm.fallbacks].filter(
    (endpoint) => endpoint.enabled !== false && Boolean(endpoint.baseUrl?.trim()) && Boolean(endpoint.model?.trim())
  );
}

export function isLlmConfigured(config: PwaRuntimeConfig): boolean {
  return enabledLlmEndpoints(config).length > 0;
}

/** Redacted endpoint summaries allowed in health / vault responses. */
export function listEndpointSummaries(config: PwaRuntimeConfig): RedactedEndpointSummary[] {
  return [config.llm.primary, ...config.llm.fallbacks].map((endpoint, index) => ({
    id: endpoint.id,
    name: endpoint.name,
    model: endpoint.model,
    isPrimary: index === 0,
    enabled: endpoint.enabled !== false
  }));
}

export function resolveExpressionConfig(config: PwaRuntimeConfig, personaId?: string): PwaExpressionConfig {
  const override = personaId && config.expression?.personas?.[personaId];
  const expr = override ? { ...config.expression, ...override } : config.expression;
  return {
    stickerProbability: expr ? boundedNumber(expr.stickerProbability, 45, 0, 100) : 45,
    voiceAutoMode:
      expr?.voiceAutoMode === "always" ||
      expr?.voiceAutoMode === "probability" ||
      expr?.voiceAutoMode === "emotional"
        ? expr.voiceAutoMode
        : expr?.voiceAutoMode === "manual"
          ? "manual"
          : config.tts?.autoPlay
            ? "always"
            : "manual",
    voiceAutoProbability: expr ? boundedNumber(expr.voiceAutoProbability, 60, 0, 100) : 60,
    stageDirectionLevel:
      expr?.stageDirectionLevel === "none" ||
      expr?.stageDirectionLevel === "concise" ||
      expr?.stageDirectionLevel === "balanced" ||
      expr?.stageDirectionLevel === "vivid"
        ? expr.stageDirectionLevel
        : "none",
    replyCadence: expr?.replyCadence === "single" ? "single" : "burst",
    replyLength: expr?.replyLength === "short" || expr?.replyLength === "free" ? expr.replyLength : "medium",
    emojiPolicy: expr?.emojiPolicy === "ban" || expr?.emojiPolicy === "allow" ? expr.emojiPolicy : "minimal",
    autoMemorySensitivity:
      expr?.autoMemorySensitivity === "low" || expr?.autoMemorySensitivity === "medium"
        ? expr.autoMemorySensitivity
        : "high",
    proactiveDailyCap: expr ? boundedNumber(expr.proactiveDailyCap, 2, 0, 5) : 2,
    quietHoursStart: expr?.quietHoursStart || "23:30",
    quietHoursEnd: expr?.quietHoursEnd || "08:30"
  };
}

export function resolveWebPushConfig(config: PwaRuntimeConfig): PwaWebPushConfig {
  const raw = config.webPush;
  return {
    privacyMode: pushPrivacyMode(raw?.privacyMode),
    enabled: Boolean(raw?.enabled),
    subject:
      raw?.subject && /^(mailto:|https:\/\/)/i.test(raw.subject) && !/@localhost$/i.test(raw.subject)
        ? raw.subject
        : "mailto:notifications@cloudsoul.app",
    vapidPublicKey: (raw?.vapidPublicKey || "").trim(),
    ...(raw?.vapidPrivateKeyJwk ? { vapidPrivateKeyJwk: raw.vapidPrivateKeyJwk } : {}),
    cooldownMinutes: raw ? boundedNumber(raw.cooldownMinutes, 300, 30, 1440) : 300,
    timezoneOffsetMinutes: raw ? boundedNumber(raw.timezoneOffsetMinutes, 480, -720, 840) : 480,
    ...(raw?.activePersonaId?.trim() ? { activePersonaId: raw.activePersonaId.trim() } : {})
  };
}

/** Merge per-persona voice override cleanly onto global TTS config for speaking as a specific persona. */
export function resolvePersonaTtsConfig(
  tts: PwaTtsConfig | undefined,
  personaId?: string
): PwaTtsConfig | undefined {
  if (!tts) return undefined;
  const pid = typeof personaId === "string" ? personaId.trim() : "";
  const override = pid && tts.personaVoices ? tts.personaVoices[pid] : undefined;
  if (!override) return tts;
  const nextProvider = override.provider || tts.provider;
  const sameProvider = nextProvider === tts.provider;
  return {
    ...tts,
    provider: nextProvider,
    baseUrl: override.baseUrl !== undefined ? override.baseUrl : sameProvider ? tts.baseUrl : "",
    apiKey: override.apiKey ? override.apiKey : sameProvider ? tts.apiKey : tts.apiKey,
    model: override.model || tts.model,
    voiceId: override.voiceId || tts.voiceId,
    baseStyle: override.baseStyle !== undefined ? override.baseStyle : tts.baseStyle
  };
}

/** Secret-free voice, expression & push capability flags exposed to authenticated PWA clients. */
export function summarizeVoiceCapabilities(config: PwaRuntimeConfig, personaId?: string): RedactedVoiceCapabilities {
  const tts = resolvePersonaTtsConfig(config.tts, personaId);
  const primaryConfigured = Boolean(tts?.apiKey?.trim());
  const fbType: PwaTtsFallbackType =
    tts?.fallback?.type === "gemini-tts" ||
    tts?.fallback?.type === "qwen-tts" ||
    tts?.fallback?.type === "openai-tts"
      ? tts.fallback.type
      : "none";
  const fallbackConfigured = fbType !== "none" && Boolean(tts?.fallback?.apiKey?.trim());
  const provider: PwaTtsProvider =
    tts?.provider === "openai-tts"
      ? "openai-tts"
      : tts?.provider === "qwen-tts"
        ? "qwen-tts"
        : "gemini-tts";
  const emotionMode: PwaTtsEmotionMode =
    tts?.emotionMode === "llm" || tts?.emotionMode === "off" ? tts.emotionMode : "local";
  const expression = resolveExpressionConfig(config, personaId);
  const webPush = resolveWebPushConfig(config);
  const pushReady = Boolean(webPush.vapidPublicKey && webPush.vapidPrivateKeyJwk);
  return {
    ttsEnabled: Boolean(tts?.enabled && (primaryConfigured || fallbackConfigured)),
    ttsAutoPlay: Boolean(
      tts?.enabled &&
        expression.voiceAutoMode !== "manual" &&
        (primaryConfigured || fallbackConfigured)
    ),
    ttsProvider: provider,
    ttsEmotionMode: emotionMode,
    ttsFallbackType: fallbackConfigured ? fbType : "none",
    sttEnabled: config.stt?.enabled !== false && isLlmConfigured(config),
    sttEndpointId: config.stt?.endpointId?.trim() || null,
    expression,
    webPushEnabled: Boolean(webPush.enabled && pushReady),
    vapidPublicKey: pushReady ? webPush.vapidPublicKey : null
  };
}

function encodeBytes(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** Patch only public policy fields. Preserve desktop-only credentials and unknown keys verbatim. */
export async function saveMobilePolicies(
  env: RuntimeConfigEnv, body: Record<string, unknown>, deviceId: string
): Promise<boolean> {
  const bucket = env.VAULT_BUCKET;
  const master = env.PWA_CONFIG_KEY?.trim();
  if (!bucket || !master || !isRecord(body.backgroundPolicy)) return false;
  const path = normalizePrefix(env.VAULT_PREFIX) + "/" + PWA_CONFIG_REL_KEY;
  const obj = await bucket.get(path);
  if (!obj?.etag) return false;
  const raw = await decryptRawConfig(await obj.json(), master);
  const config = normalizePwaRuntimeConfig(raw);
  if (!config.auth.enabled || config.updatedAt !== body.updatedAt) return false;
  const policy = normalizeBackgroundPolicy(body.backgroundPolicy);
  const known = new Set(listEndpointSummaries(config).map((ep) => ep.id));
  if (Object.values(policy.allowedEndpointIds).flat().some((id) => !known.has(id))) return false;
  const updatedAt = new Date().toISOString();
  const next = {
    ...raw, updatedAt, updatedByDevice: deviceId, backgroundPolicy: policy,
    webPush: { ...(isRecord(raw.webPush) ? raw.webPush : {}), privacyMode: pushPrivacyMode(body.privacyMode) }
  };
  const encoder = new TextEncoder();
  const salt = encodeBytes(crypto.getRandomValues(new Uint8Array(16)));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const keyBytes = await crypto.subtle.digest("SHA-256", encoder.encode(PWA_CONFIG_KDF_PREFIX + master + ":" + salt));
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(next)));
  const envelope: PwaEncryptedConfigEnvelope = {
    v: 1, alg: PWA_ALGORITHM, kdf: PWA_KDF, salt, iv: encodeBytes(iv), ct: encodeBytes(new Uint8Array(encrypted)),
    updatedAt, updatedByDevice: deviceId
  };
  const result = await bucket.put(path, JSON.stringify(envelope), {
    onlyIf: { etagMatches: obj.etag }, httpMetadata: { contentType: "application/json" }
  });
  if (result) clearRuntimeConfigCache();
  return Boolean(result);
}
