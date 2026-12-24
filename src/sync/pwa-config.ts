import crypto from "node:crypto";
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

export interface PwaRuntimeConfig {
  schemaVersion: 1;
  pwaUrl?: string;
  auth: PwaAuthConfig;
  llm: {
    primary: PwaLlmEndpoint;
    fallbacks: PwaLlmEndpoint[];
    retryPolicy: PwaRetryPolicy;
    allowClientModelSwitch: boolean;
  };
  features: PwaFeaturesConfig;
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

export interface PwaRuntimeConfigUpdate {
  pwaUrl?: string | null;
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
  updatedAt: string;
  updatedByDevice: string;
}

export interface PwaLlmTestResult {
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  snippet: string;
  error?: string;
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
  return {
    id,
    name: cleanString(source.name, existing?.name || id),
    baseUrl: cleanString(source.baseUrl, existing?.baseUrl || "").replace(/\/+$/, ""),
    apiKey: suppliedKey || preserved?.apiKey || "",
    model: cleanString(source.model, existing?.model || ""),
    enabled: typeof source.enabled === "boolean" ? source.enabled : (existing?.enabled ?? true)
  };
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

  const config: PwaRuntimeConfig = {
    schemaVersion: 1,
    ...(pwaUrl ? { pwaUrl } : {}),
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
  return {
    schemaVersion: 1,
    ...(optionalText(config.pwaUrl) ? { pwaUrl: optionalText(config.pwaUrl) } : {}),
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
    next.avatarAssetId = optionalText(input.avatarAssetId, 300);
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

const approvalQueues = new WeakMap<object, Promise<void>>();

async function withApprovalLock<T>(storage: ObjectStorageAdapter, task: () => Promise<T>): Promise<T> {
  const previous = approvalQueues.get(storage) ?? Promise.resolve();
  const result = previous.catch(() => undefined).then(task);
  const marker = result.then(
    () => undefined,
    () => undefined
  );
  approvalQueues.set(storage, marker);
  try {
    return await result;
  } finally {
    if (approvalQueues.get(storage) === marker) approvalQueues.delete(storage);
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

  return withApprovalLock(options.storage, async () => {
    const request = await readPwaApproval(options.storage, options.requestId);
    if (request.status !== "pending") {
      throw new PwaConfigError(
        `PWA approval request "${request.id}" has already been ${request.status}.`,
        409
      );
    }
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
