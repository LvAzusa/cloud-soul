import { canonicalJson, resolveAutoMemoryPermission, memoryTitleKey } from "../../src/types.ts";
export { resolveAutoMemoryPermission };
import {
  PWA_APPROVALS_PREFIX,
  PWA_APPROVAL_ACTIONS,
  PWA_APPROVAL_INDEX_KEY,
  PWA_APPROVAL_STATUSES,
  PWA_PROJECTIONS_PREFIX,
  normalizePrefix,
  type PwaApprovalAction,
  type PwaApprovalIndex,
  type PwaApprovalIndexEntry,
  type PwaApprovalRequest,
  type PwaApprovalStatus
} from "./config.ts";

export type MemoryLayer = "core" | "topic" | "journal";

export interface PersonaRelationship {
  intimacy: number;
  stage?: string;
  relationshipLabel: string;
  userCallsign?: string;
  mood?: string;
  impression?: string;
  updatedAt: string;
  updatedBy?: "persona" | "user";
}

export interface PersonaCard {
  id: string;
  name: string;
  displayName: string;
  description: string;
  systemPrompt: string;
  chatSystemPrompt?: string;
  anchorSummary: string;
  avatarAssetId?: string;
  tags: string[];
  autoMemory?: import("../../src/types.ts").PersonaAutoMemoryConfig;
  relationshipPolicy?: { enabled: boolean };
  relationshipHistory?: Array<{ before?: PersonaRelationship; after: PersonaRelationship }>;
  relationship?: PersonaRelationship;
  memoryPolicy?: {
    autoMemoryEnabled?: boolean;
    sensitivity?: string;
    notes?: string;
  };
  version: number;
  updatedAt: string;
  updatedByDevice: string;
  deleted?: boolean;
}

export interface MemoryItem {
  id: string;
  personaId: string;
  layer: MemoryLayer;
  topic?: string;
  title: string;
  content: string;
  tags: string[];
  linkedAssetIds: string[];
  importance: number;
  source?: "user" | "auto";
  mood?: string;
  createdAt: string;
  updatedAt: string;
  deviceId: string;
  archived: boolean;
}

export interface AssetRecord {
  id: string;
  personaId: string;
  sha256: string;
  filename: string;
  mimeType: string;
  size: number;
  summary: string;
  tags: string[];
  /** Optional top-level gallery category: "wardrobe", "stickers", or a custom category ID ("cat-..."). */
  category?: string;
  linkedMemoryIds: string[];
  createdAt: string;
  updatedAt: string;
  deviceId: string;
  archived: boolean;
}

export type HandoffStatus = "active" | "completed";

export interface SessionHandoff {
  id: string;
  personaId: string;
  deviceId: string;
  deviceName: string;
  sourceSessionId?: string;
  sourceSessionTitle?: string;
  workspacePath?: string;
  summary: string;
  nextSteps: string[];
  linkedAssetIds: string[];
  status?: HandoffStatus; // missing status treated as "active" for legacy files
  completedAt?: string;
  completedByDevice?: string;
  completedBySessionId?: string;
  updatedAt: string;
}

type VaultEventOp =
  | "memory.upsert"
  | "memory.archive"
  | "asset.register"
  | "asset.update"
  | "asset.archive";

interface VaultEvent {
  id: string;
  ts: string;
  deviceId: string;
  personaId: string;
  op: VaultEventOp;
  payload: unknown;
}

export interface VaultCounts {
  memories: number;
  core: number;
  topic: number;
  journal: number;
  assets: number;
  eventFiles: number;
  archivedMemories: number;
  archivedAssets: number;
}

export interface HydratedVault {
  persona: PersonaCard;
  memories: MemoryItem[];
  assets: AssetRecord[];
  counts: VaultCounts;
}

export class VaultError extends Error {
  readonly status: number;
  readonly code?: string;
  conflict?: unknown;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = "VaultError";
    this.status = status;
    if (code !== undefined) this.code = code;
  }
}

const SAFE_ID_RE = /^[a-zA-Z0-9._-]+$/;
const SHA256_RE = /^[a-f0-9]{64}$/i;
const R2_READ_CONCURRENCY = 8;
export const PWA_SESSIONS_PREFIX = "pwa/sessions";
export const MAX_ACTIVE_SESSIONS = 30;
export const MAX_TOTAL_SESSIONS = 60;
export const MAX_SESSION_MESSAGES = 400;
export const MAX_ASSET_BYTES = 15 * 1024 * 1024;
export const MAX_THUMB_BYTES = 2 * 1024 * 1024;
export const RASTER_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/heic",
  "image/heif"
] as const;

const RASTER_MIME_SET = new Set<string>(RASTER_IMAGE_MIME_TYPES);

export function isValidId(id: string): boolean {
  return typeof id === "string" && SAFE_ID_RE.test(id) && !id.includes("..") && id.length <= 200;
}

export function isValidSha256(hash: string): boolean {
  return SHA256_RE.test(hash);
}

/** Normalize a MIME type only when it is an inert raster image type. */
export function safeRasterImageMime(value: string | undefined | null): string | null {
  if (typeof value !== "string") return null;
  const clean = value.split(";")[0].trim().toLowerCase();
  return RASTER_MIME_SET.has(clean) ? clean : null;
}

function startsWithBytes(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  if (bytes.byteLength < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[offset + i] !== signature[i]) return false;
  }
  return true;
}

function asciiAt(bytes: Uint8Array, offset: number, text: string): boolean {
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) out.push(text.charCodeAt(i));
  return startsWithBytes(bytes, out, offset);
}

/**
 * Sniff canonical raster image types from magic bytes. SVG, HTML, and arbitrary bytes
 * disguised with an image/* Content-Type are rejected (returns null).
 */
export function sniffRasterImageMime(bytes: Uint8Array): string | null {
  if (!bytes || bytes.byteLength < 3) return null;
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (asciiAt(bytes, 0, "GIF87a") || asciiAt(bytes, 0, "GIF89a")) return "image/gif";
  if (asciiAt(bytes, 0, "RIFF") && asciiAt(bytes, 8, "WEBP")) return "image/webp";

  // ISO Base Media File Format (AVIF / HEIC / HEIF): size(4) + "ftyp" + major brand.
  if (bytes.byteLength >= 12 && asciiAt(bytes, 4, "ftyp")) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
    if (brand === "avif" || brand === "avis") return "image/avif";
    if (brand === "heic" || brand === "heix" || brand === "hevc" || brand === "hevx") {
      return "image/heic";
    }
    if (brand === "mif1" || brand === "msf1" || brand === "heif" || brand === "heim" || brand === "heis") {
      return "image/heif";
    }
  }
  return null;
}

export function joinKey(prefix: string, ...parts: string[]): string {
  const clean = [prefix, ...parts].filter(Boolean).map((p) => p.replace(/^\/+|\/+$/g, ""));
  return clean.join("/");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function listAllKeys(bucket: R2Bucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor, limit: 1000 });
    for (const obj of page.objects) {
      keys.push(obj.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  const concurrency = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  async function run(): Promise<void> {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => run()));
  return results;
}

function extractObjectEtag(obj: R2Object | null | undefined): string | null {
  if (!obj) return null;
  if (typeof obj.etag === "string" && obj.etag) return obj.etag;
  if (typeof obj.httpEtag === "string" && obj.httpEtag) {
    return obj.httpEtag.replace(/^W\//i, "").replace(/^"|"$/g, "");
  }
  return null;
}

/**
 * Optimistic concurrency (ETag CAS) read-modify-write helper for R2 objects.
 * Prevents concurrent writes (e.g. parallel event appends, index updates, or async
 * rolling-summary writebacks) from silently clobbering each other.
 */
export type CasDecision<T> =
  | { kind?: "write"; body: string; result: T }
  | { kind: "noop"; result: T }
  | { kind: "conflict"; reason: string }
  | null;

export async function casWriteObject<T>(
  bucket: R2Bucket,
  key: string,
  buildNext: (currentText: string | null) => CasDecision<T> | Promise<CasDecision<T>>,
  options: { contentType: string; maxRetries?: number }
): Promise<T> {
  const maxRetries = options.maxRetries ?? 6;
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    const existing = await bucket.get(key);
    const currentText = existing ? await existing.text() : null;
    const built = await buildNext(currentText);
    if (built?.kind === "noop") return built.result;
    if (built?.kind === "conflict") throw new VaultError(built.reason, 409, "WRITE_CONFLICT");
    if (!built) {
      throw new VaultError("云端状态已变更，请重试", 409, "WRITE_CONFLICT");
    }
    const etag = extractObjectEtag(existing);
    if (existing && !etag) throw new VaultError("缺少对象版本", 409);
    const onlyIf: R2Conditional = etag ? { etagMatches: etag } : { etagDoesNotMatch: "*" };
    const written = await bucket.put(key, built.body, {
      httpMetadata: { contentType: options.contentType },
      onlyIf
    });
    if (written !== null) {
      return built.result;
    }
    const delayMs = Math.min(180, 10 * Math.pow(2, attempt)) + Math.floor(Math.random() * 10);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  throw new VaultError("云端并发写入冲突，请稍后重试", 409, "WRITE_CONFLICT");
}

function basenameFilename(name: string): string {
  const clean = (name || "image").replace(/\\/g, "/").split("/").pop() || "image";
  const trimmed = clean.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 180);
  return trimmed || "image";
}

/** Strip leading '#', trim, dedupe and bound a list of free-form strings. */
export function cleanStringList(values: unknown, maxItems = 20, maxLength = 80): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const raw of values) {
    if (typeof raw !== "string") continue;
    const value = raw.trim().replace(/^#+/, "").trim().slice(0, maxLength);
    if (value && !out.includes(value)) out.push(value);
    if (out.length >= maxItems) break;
  }
  return out;
}

/** Parse tags from either a JSON array string, a comma/space-separated string, or an array. */
export function parseTagsInput(input: unknown, maxItems = 20): string[] {
  if (Array.isArray(input)) return cleanStringList(input, maxItems);
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return cleanStringList(parsed, maxItems);
      } catch {
        // fall through to delimiter parsing
      }
    }
    return cleanStringList(trimmed.split(/[,，;；\s]+/), maxItems);
  }
  return [];
}

// ---------------------------------------------------------------------------
// ULID (monotonic within an isolate, compatible with the desktop generator)
// ---------------------------------------------------------------------------

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
let lastUlidTime = 0;
let lastUlidRandom = 0n;

function random80(): bigint {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let bits = 0n;
  for (const byte of bytes) bits = (bits << 8n) | BigInt(byte);
  return bits;
}

function encodeUlid(timeMs: number, random: bigint): string {
  const timeChars = new Array<string>(10);
  let t = timeMs;
  for (let i = 9; i >= 0; i--) {
    timeChars[i] = CROCKFORD[t % 32];
    t = Math.floor(t / 32);
  }
  const randChars = new Array<string>(16);
  let bits = random;
  for (let i = 15; i >= 0; i--) {
    randChars[i] = CROCKFORD[Number(bits & 31n)];
    bits >>= 5n;
  }
  return timeChars.join("") + randChars.join("");
}

export function createUlid(nowMs = Date.now()): string {
  let time = Math.floor(nowMs);
  let random = random80();
  if (time <= lastUlidTime) {
    time = lastUlidTime;
    random = lastUlidRandom + 1n;
    if (random >= 1n << 80n) {
      random = 0n;
      time += 1;
    }
  }
  lastUlidTime = time;
  lastUlidRandom = random;
  return encodeUlid(time, random);
}

function utcMonthKey(date = new Date()): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${yyyy}-${mm}`;
}

// ---------------------------------------------------------------------------
// Personas & vault replay
// ---------------------------------------------------------------------------

export async function listPersonas(bucket: R2Bucket, rawPrefix?: string): Promise<PersonaCard[]> {
  const prefix = normalizePrefix(rawPrefix);
  const base = joinKey(prefix, "personas") + "/";
  const keys = await listAllKeys(bucket, base);

  const profileKeys = keys.filter((key) => {
    const rel = key.slice(base.length);
    return /^[^/]+\/profile\.json$/.test(rel);
  });

  const cards = await mapWithConcurrency(profileKeys, R2_READ_CONCURRENCY, async (key) => {
    const obj = await bucket.get(key);
    if (!obj) return null;
    try {
      return (await obj.json()) as PersonaCard;
    } catch {
      return null;
    }
  });

  return cards
    .filter((card): card is PersonaCard => Boolean(card && !card.deleted))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function loadPersonaCard(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string
): Promise<PersonaCard | null> {
  if (!isValidId(personaId)) return null;
  const prefix = normalizePrefix(rawPrefix);
  const profileKey = joinKey(prefix, "personas", personaId, "profile.json");
  const profileObj = await bucket.get(profileKey);
  if (!profileObj) return null;
  try {
    const persona = (await profileObj.json()) as PersonaCard;
    return persona && persona.id === personaId && !persona.deleted ? persona : null;
  } catch {
    return null;
  }
}

function normalizeMemoryItem(item: MemoryItem): MemoryItem {
  return {
    ...item,
    tags: Array.isArray(item.tags) ? item.tags.filter((t) => typeof t === "string") : [],
    linkedAssetIds: Array.isArray(item.linkedAssetIds)
      ? item.linkedAssetIds.filter((id) => typeof id === "string")
      : [],
    archived: item.archived === true
  };
}

function normalizeAssetRecord(record: AssetRecord): AssetRecord | null {
  if (!isValidSha256(record.sha256)) return null;
  const category = cleanAssetCategory(record.category);
  const { category: _rawCategory, ...rest } = record;
  return {
    ...rest,
    sha256: record.sha256.toLowerCase(),
    tags: Array.isArray(record.tags) ? record.tags.filter((t) => typeof t === "string") : [],
    ...(category ? { category } : {}),
    linkedMemoryIds: Array.isArray(record.linkedMemoryIds)
      ? record.linkedMemoryIds.filter((id) => typeof id === "string")
      : [],
    archived: record.archived === true
  };
}

export async function loadPersonaVault(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  options?: { includeArchived?: boolean }
): Promise<HydratedVault | null> {
  const persona = await loadPersonaCard(bucket, rawPrefix, personaId);
  if (!persona) return null;

  const prefix = normalizePrefix(rawPrefix);
  const includeArchived = options?.includeArchived === true;

  // Fetch all per-device monthly JSONL event shards
  const eventsBase = joinKey(prefix, "personas", personaId, "events") + "/";
  const eventKeys = (await listAllKeys(bucket, eventsBase)).filter((k) => k.endsWith(".jsonl"));

  const allEvents: VaultEvent[] = [];
  const rawFiles = await mapWithConcurrency(eventKeys, R2_READ_CONCURRENCY, async (key) => {
    const obj = await bucket.get(key);
    return obj ? obj.text() : "";
  });

  for (const text of rawFiles) {
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as VaultEvent;
        if (parsed && parsed.id && parsed.op) {
          allEvents.push(parsed);
        }
      } catch {
        // Ignore malformed lines cleanly
      }
    }
  }

  // Deterministic replay sorted by monotonic ULID
  allEvents.sort((a, b) => a.id.localeCompare(b.id));

  const memoriesMap = new Map<string, MemoryItem>();
  const assetsMap = new Map<string, AssetRecord>();

  for (const ev of allEvents) {
    switch (ev.op) {
      case "memory.upsert": {
        const raw = ev.payload as MemoryItem;
        if (raw && raw.id) memoriesMap.set(raw.id, normalizeMemoryItem(raw));
        break;
      }
      case "memory.archive": {
        const { id, archived } = (ev.payload || {}) as { id?: string; archived?: boolean };
        if (!id) break;
        const existing = memoriesMap.get(id);
        if (existing) {
          memoriesMap.set(id, {
            ...existing,
            archived: archived !== false,
            updatedAt: ev.ts,
            deviceId: ev.deviceId
          });
        }
        break;
      }
      case "asset.register": {
        const raw = ev.payload as AssetRecord;
        if (raw && raw.id) {
          const normalized = normalizeAssetRecord(raw);
          if (normalized) assetsMap.set(raw.id, normalized);
        }
        break;
      }
      case "asset.update": {
        const patch = (ev.payload || {}) as Partial<AssetRecord> & { id?: string };
        if (!patch.id) break;
        const existing = assetsMap.get(patch.id);
        if (existing) {
          const { archived: _ignoredArchived, category: rawCategory, ...safePatch } = patch;
          const next: AssetRecord = {
            ...existing,
            ...safePatch,
            updatedAt: ev.ts,
            deviceId: ev.deviceId
          };
          if (rawCategory !== undefined) {
            const cleaned = cleanAssetCategory(rawCategory);
            if (cleaned) next.category = cleaned;
            else delete next.category;
          }
          assetsMap.set(patch.id, next);
        }
        break;
      }
      case "asset.archive": {
        const { id, archived } = (ev.payload || {}) as { id?: string; archived?: boolean };
        if (!id) break;
        const existing = assetsMap.get(id);
        if (existing) {
          assetsMap.set(id, {
            ...existing,
            archived: archived !== false,
            updatedAt: ev.ts,
            deviceId: ev.deviceId
          });
        }
        break;
      }
    }
  }

  const allMemories = Array.from(memoriesMap.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
  const allAssets = Array.from(assetsMap.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
  const activeMemories = allMemories.filter((m) => !m.archived);
  const activeAssets = allAssets.filter((a) => !a.archived);

  return {
    persona,
    memories: includeArchived ? allMemories : activeMemories,
    assets: includeArchived ? allAssets : activeAssets,
    counts: {
      memories: activeMemories.length,
      core: activeMemories.filter((m) => m.layer === "core").length,
      topic: activeMemories.filter((m) => m.layer === "topic").length,
      journal: activeMemories.filter((m) => m.layer === "journal").length,
      assets: activeAssets.length,
      eventFiles: eventKeys.length,
      archivedMemories: allMemories.length - activeMemories.length,
      archivedAssets: allAssets.length - activeAssets.length
    }
  };
}

// ---------------------------------------------------------------------------
// Event shard appends
// ---------------------------------------------------------------------------

async function appendVaultEvent(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: { personaId: string; deviceId: string; op: VaultEventOp; payload: unknown }
): Promise<{ event: VaultEvent; eventKey: string }> {
  if (!isValidId(input.personaId)) throw new VaultError("Invalid personaId", 400);
  if (!isValidId(input.deviceId)) throw new VaultError("Invalid deviceId", 400);

  const now = new Date();
  const nowIso = now.toISOString();
  const event: VaultEvent = {
    id: createUlid(now.getTime()),
    ts: nowIso,
    deviceId: input.deviceId,
    personaId: input.personaId,
    op: input.op,
    payload: input.payload
  };

  const prefix = normalizePrefix(rawPrefix);
  const eventKey = joinKey(
    prefix,
    "personas",
    input.personaId,
    "events",
    input.deviceId,
    `${utcMonthKey(now)}.jsonl`
  );

  const line = `${JSON.stringify(event)}\n`;
  await casWriteObject(
    bucket,
    eventKey,
    (currentText) => {
      const prevText = currentText ?? "";
      const separator = prevText.length > 0 && !prevText.endsWith("\n") ? "\n" : "";
      return { body: `${prevText}${separator}${line}`, result: undefined };
    },
    { contentType: "application/x-ndjson; charset=utf-8" }
  );

  return { event, eventKey };
}

// ---------------------------------------------------------------------------
// Memory create / edit
// ---------------------------------------------------------------------------

export interface SaveMemoryInput {
  personaId: string;
  deviceId: string;
  confirmCore?: boolean;
  /** When present, edits the existing memory while preserving createdAt. */
  id?: string;
  layer?: string;
  topic?: string;
  title?: string;
  content?: string;
  tags?: unknown;
  mood?: string;
  importance?: number;
  source?: "user" | "auto";
  linkedAssetIds?: unknown;
  /** Explicitly rejected: archiving must go through the desktop approval queue. */
  archived?: unknown;
}

export interface SaveMemoryResult {
  memory: MemoryItem;
  eventKey: string;
  created: boolean;
}

/**
 * Create or edit a memory by appending a `memory.upsert` event to this PWA's dedicated
 * per-device monthly JSONL shard. Editing preserves `createdAt` and never changes `archived`.
 */
export async function saveMemory(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: SaveMemoryInput,
  permission?: { globalEnabled: boolean; requestEnabled?: boolean }
): Promise<SaveMemoryResult> {
  if (input.archived === true || input.archived === "true" || input.archived === 1) {
    throw new VaultError("归档必须提交给桌面端二次确认，手机端不能直接归档记忆", 400, "ARCHIVE_REQUIRES_APPROVAL");
  }
  if (!isValidId(input.personaId)) {
    throw new VaultError("无效的人设 ID", 400);
  }

  const vault = await loadPersonaVault(bucket, rawPrefix, input.personaId, { includeArchived: true });
  if (!vault) {
    throw new VaultError("R2 金库中尚未找到该人设", 404);
  }

  const requestedId = typeof input.id === "string" ? input.id.trim() : "";
  const existing = requestedId ? vault.memories.find((m) => m.id === requestedId) : undefined;
  if (requestedId && !existing) {
    if (!isValidId(requestedId)) throw new VaultError("无效的记忆 ID", 400);
    throw new VaultError("要编辑的记忆不存在", 404);
  }
  if (existing?.archived) {
    throw new VaultError("已归档的记忆不可编辑", 409, "MEMORY_ARCHIVED");
  }

  const now = new Date();
  const nowIso = now.toISOString();

  const titleInput = typeof input.title === "string" ? input.title.trim() : undefined;
  const contentInput = typeof input.content === "string" ? input.content.trim() : undefined;
  const title = titleInput !== undefined ? titleInput : existing?.title ?? "";
  const content = contentInput !== undefined ? contentInput : existing?.content ?? "";
  if (!title || !content) {
    throw new VaultError("标题和正文不能为空", 400);
  }

  const rawLayer = input.layer ?? existing?.layer ?? "journal";
  const layer: MemoryLayer =
    rawLayer === "core" || rawLayer === "topic" || rawLayer === "journal" ? rawLayer : "journal";

  if (input.source === "auto") {
    if (layer === "core" || existing?.layer === "core") throw new VaultError("禁止自动写入核心记忆", 403, "CORE_FORBIDDEN");
    if (!resolveAutoMemoryPermission(vault.persona, permission?.globalEnabled === true, permission?.requestEnabled).effectiveEnabled) {
      throw new VaultError("自动记忆未授权", 403, "AUTO_MEMORY_DISABLED");
    }
    if (existing?.source === "user" || vault.memories.some((m) =>
      m.source === "user" && memoryTitleKey(m.title) === memoryTitleKey(title.slice(0, 300)))) {
      throw new VaultError("未覆写人工记忆，请手动确认提案", 409, "USER_MEMORY_PROTECTED");
    }
  }

  if ((layer === "core" || existing?.layer === "core") && input.confirmCore === false) {
    throw new VaultError("请明确确认核心记忆修改", 403, "CORE_CONFIRMATION_REQUIRED");
  }

  const tagsProvided = input.tags !== undefined;
  let tags = tagsProvided ? parseTagsInput(input.tags, 16) : existing?.tags ?? [];
  if (!existing && !tagsProvided) tags = ["手机端"];
  if (!existing && tags.length === 0) tags = ["手机端"];

  const importanceRaw =
    input.importance !== undefined ? Number(input.importance) : existing?.importance ?? 4;
  const importance = Math.max(1, Math.min(5, Math.round(Number.isFinite(importanceRaw) ? importanceRaw : 4)));

  let linkedAssetIds = existing?.linkedAssetIds ?? [];
  if (input.linkedAssetIds !== undefined) {
    // Like the desktop store, keep the caller's references (deduped + bounded) rather
    // than silently dropping IDs that have not synced to this Worker yet.
    linkedAssetIds = cleanStringList(input.linkedAssetIds, 50, 200);
  }

  const topicValue = layer === "topic" ? (input.topic ?? existing?.topic ?? "").trim() : "";
  const moodValue = input.mood !== undefined ? String(input.mood).trim() : existing?.mood ?? "";

  const memory: MemoryItem = {
    id: existing?.id ?? `mem-${createUlid(now.getTime() + 1).toLowerCase()}`,
    personaId: input.personaId,
    layer,
    ...(topicValue ? { topic: topicValue.slice(0, 120) } : {}),
    title: title.slice(0, 300),
    content: content.slice(0, 20000),
    tags,
    linkedAssetIds,
    importance,
    source: input.source ?? "user",
    ...(moodValue ? { mood: moodValue.slice(0, 80) } : {}),
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deviceId: input.deviceId,
    archived: existing?.archived ?? false
  };

  const { eventKey } = await appendVaultEvent(bucket, rawPrefix, {
    personaId: input.personaId,
    deviceId: input.deviceId,
    op: "memory.upsert",
    payload: memory
  });
  await invalidatePersonaOverview(bucket, rawPrefix, input.personaId);

  return { memory, eventKey, created: !existing };
}

export interface CreateMemoryInput {
  personaId: string;
  layer?: MemoryLayer;
  topic?: string;
  title: string;
  content: string;
  tags?: string[];
  mood?: string;
  importance?: number;
  deviceId: string;
}

/** Backward-compatible create-only entry point. */
export async function appendMemoryToR2(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: CreateMemoryInput
): Promise<{ memory: MemoryItem; eventKey: string }> {
  const result = await saveMemory(bucket, rawPrefix, { ...input, id: undefined });
  return { memory: result.memory, eventKey: result.eventKey };
}

// ---------------------------------------------------------------------------
// Assets: media fetch, mobile upload, metadata update
// ---------------------------------------------------------------------------

export async function fetchAssetMedia(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  sha256: string,
  kind: "thumb" | "blob"
): Promise<{ object: R2ObjectBody; contentType: string; fallbackToBlob?: boolean } | null> {
  if (!isValidId(personaId) || !isValidSha256(sha256)) return null;
  const hash = sha256.toLowerCase();
  const prefix = normalizePrefix(rawPrefix);
  const shard = hash.slice(0, 2);

  if (kind === "thumb") {
    const thumbKey = joinKey(prefix, "personas", personaId, "thumbs", shard, `${hash}.webp`);
    const thumbObj = await bucket.get(thumbKey);
    if (thumbObj) {
      return { object: thumbObj, contentType: "image/webp" };
    }
  }

  const blobKey = joinKey(prefix, "personas", personaId, "blobs", shard, hash);
  const blobObj = await bucket.get(blobKey);
  if (!blobObj) return null;

  const contentType =
    safeRasterImageMime(blobObj.httpMetadata?.contentType) ?? "application/octet-stream";
  return { object: blobObj, contentType, ...(kind === "thumb" ? { fallbackToBlob: true } : {}) };
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

export interface UploadAssetInput {
  personaId: string;
  deviceId: string;
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  summary: string;
  tags: string[];
  category?: string;
  thumbBytes?: Uint8Array | null;
}

export interface UploadAssetResult {
  asset: AssetRecord;
  deduped: boolean;
  created: boolean;
  blobReused: boolean;
  eventKey?: string;
}

/**
 * Upload a mobile image asset:
 * - rejects > 15MB / non-image payloads
 * - SHA-256 content address: `blobs/<h[0..1]>/<h>` (dedup when an active record already exists)
 * - optional WebP thumb at `thumbs/<h[0..1]>/<h>.webp`
 * - appends `asset.register` to `events/<PWA_DEVICE_ID>/<YYYY-MM>.jsonl`
 */
export async function uploadAsset(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: UploadAssetInput
): Promise<UploadAssetResult> {
  if (!isValidId(input.personaId)) throw new VaultError("无效的人设 ID", 400);
  if (input.bytes.byteLength === 0) throw new VaultError("图片内容为空", 400);
  if (input.bytes.byteLength > MAX_ASSET_BYTES) {
    throw new VaultError("图片超过 15MB 上限", 413, "ASSET_TOO_LARGE");
  }
  const sniffedMime = sniffRasterImageMime(input.bytes);
  if (!sniffedMime) {
    throw new VaultError(
      "只能上传支持的图片文件（JPEG/PNG/WebP/GIF/AVIF/HEIC）",
      400,
      "INVALID_ASSET_TYPE"
    );
  }
  if (input.thumbBytes && input.thumbBytes.byteLength > MAX_THUMB_BYTES) {
    throw new VaultError("缩略图过大", 413, "THUMB_TOO_LARGE");
  }
  if (input.thumbBytes && input.thumbBytes.byteLength > 0 && sniffRasterImageMime(input.thumbBytes) !== "image/webp") {
    throw new VaultError("缩略图格式无效（仅支持 WebP）", 400, "INVALID_THUMB_TYPE");
  }
  const canonicalMimeType = sniffedMime;

  const vault = await loadPersonaVault(bucket, rawPrefix, input.personaId, { includeArchived: true });
  if (!vault) throw new VaultError("R2 金库中尚未找到该人设", 404);

  const digest = await crypto.subtle.digest("SHA-256", input.bytes);
  const sha256 = bytesToHex(new Uint8Array(digest));
  const prefix = normalizePrefix(rawPrefix);
  const shard = sha256.slice(0, 2);
  const blobKey = joinKey(prefix, "personas", input.personaId, "blobs", shard, sha256);
  const thumbKey = joinKey(prefix, "personas", input.personaId, "thumbs", shard, `${sha256}.webp`);

  const blobExists = Boolean(await bucket.head(blobKey));
  const thumbExists = input.thumbBytes ? Boolean(await bucket.head(thumbKey)) : true;

  // Content-addressed dedup: an active record with the same digest is reused as-is.
  const existing = vault.assets.find((a) => !a.archived && a.sha256.toLowerCase() === sha256);
  if (existing) {
    if (!blobExists) {
      await bucket.put(blobKey, input.bytes, { httpMetadata: { contentType: canonicalMimeType } });
    }
    if (input.thumbBytes && input.thumbBytes.byteLength > 0 && !thumbExists) {
      await bucket.put(thumbKey, input.thumbBytes, { httpMetadata: { contentType: "image/webp" } });
    }
    return { asset: existing, deduped: true, created: false, blobReused: true };
  }

  if (!blobExists) {
    await bucket.put(blobKey, input.bytes, { httpMetadata: { contentType: canonicalMimeType } });
  }
  if (input.thumbBytes && input.thumbBytes.byteLength > 0 && !thumbExists) {
    await bucket.put(thumbKey, input.thumbBytes, { httpMetadata: { contentType: "image/webp" } });
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const cleanedCategory = cleanAssetCategory(input.category);
  const cleanedTags = cleanStringList(input.tags, 16);
  if (
    cleanedCategory === "stickers" &&
    !cleanedTags.some((t) => /^(?:sticker|表情包|贴纸)$/i.test(t))
  ) {
    cleanedTags.unshift("sticker");
  }
  const record: AssetRecord = {
    id: `ast-${createUlid(now.getTime() + 1).toLowerCase()}`,
    personaId: input.personaId,
    sha256,
    filename: basenameFilename(input.filename),
    mimeType: canonicalMimeType,
    size: input.bytes.byteLength,
    summary: input.summary.trim().slice(0, 2000),
    tags: cleanedTags.slice(0, 16),
    ...(cleanedCategory ? { category: cleanedCategory } : {}),
    linkedMemoryIds: [],
    createdAt: nowIso,
    updatedAt: nowIso,
    deviceId: input.deviceId,
    archived: false
  };

  const { eventKey } = await appendVaultEvent(bucket, rawPrefix, {
    personaId: input.personaId,
    deviceId: input.deviceId,
    op: "asset.register",
    payload: record
  });
  await invalidatePersonaOverview(bucket, rawPrefix, input.personaId);

  return { asset: record, deduped: false, created: true, blobReused: blobExists, eventKey };
}

export interface UpdateAssetInput {
  personaId: string;
  deviceId: string;
  assetId: string;
  summary?: string;
  tags?: string[];
  /** Pass "" to clear custom category back to default, or "wardrobe" / "stickers" / custom ID. */
  category?: string;
  linkedMemoryIds?: string[];
}

export interface UpdateAssetResult {
  asset: AssetRecord;
  eventKey: string;
}

export async function updateAsset(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: UpdateAssetInput
): Promise<UpdateAssetResult> {
  if (!isValidId(input.personaId)) throw new VaultError("无效的人设 ID", 400);
  const vault = await loadPersonaVault(bucket, rawPrefix, input.personaId, { includeArchived: true });
  if (!vault) throw new VaultError("R2 金库中尚未找到该人设", 404);
  const existing = vault.assets.find((a) => a.id === input.assetId);
  if (!existing) throw new VaultError("资源不存在", 404);
  if (existing.archived) throw new VaultError("已归档的资源不可编辑", 409, "ASSET_ARCHIVED");

  const patch: Partial<AssetRecord> & { id: string } = { id: existing.id };
  if (input.summary !== undefined) patch.summary = input.summary.trim().slice(0, 2000);
  if (input.tags !== undefined) patch.tags = cleanStringList(input.tags, 16);
  if (input.category !== undefined) {
    const trimmed = input.category.trim();
    if (!trimmed || trimmed === "all") {
      patch.category = "";
    } else {
      const cleaned = cleanAssetCategory(trimmed);
      if (!cleaned) throw new VaultError("无效的资源分类 ID", 400);
      patch.category = cleaned;
    }
    if (patch.category === "stickers") {
      const baseTags = patch.tags !== undefined ? [...patch.tags] : [...existing.tags];
      if (!baseTags.some((t) => /^(?:sticker|表情包|贴纸)$/i.test(t))) {
        baseTags.unshift("sticker");
      }
      patch.tags = cleanStringList(baseTags, 16);
    }
  }
  if (input.linkedMemoryIds !== undefined) {
    patch.linkedMemoryIds = cleanStringList(input.linkedMemoryIds, 100, 200);
  }
  if (Object.keys(patch).length === 1) {
    throw new VaultError("没有可更新的字段", 400);
  }

  const { event, eventKey } = await appendVaultEvent(bucket, rawPrefix, {
    personaId: input.personaId,
    deviceId: input.deviceId,
    op: "asset.update",
    payload: patch
  });

  const { category: patchCategory, ...otherPatch } = patch;
  const asset: AssetRecord = {
    ...existing,
    ...otherPatch,
    updatedAt: event.ts,
    deviceId: input.deviceId
  };
  if (patchCategory !== undefined) {
    if (patchCategory) asset.category = patchCategory;
    else delete asset.category;
  }
  await invalidatePersonaOverview(bucket, rawPrefix, input.personaId);
  return { asset, eventKey };
}

// ---------------------------------------------------------------------------
// Session handoff
// ---------------------------------------------------------------------------

export async function readHandoff(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string
): Promise<SessionHandoff | null> {
  if (!isValidId(personaId)) return null;
  const prefix = normalizePrefix(rawPrefix);
  const key = joinKey(prefix, "personas", personaId, "handoff.json");
  const obj = await bucket.get(key);
  if (!obj) return null;
  try {
    const parsed = (await obj.json()) as Partial<SessionHandoff>;
    if (!parsed || typeof parsed.summary !== "string") return null;
    const status: HandoffStatus = parsed.status === "completed" ? "completed" : "active";
    return {
      id: typeof parsed.id === "string" ? parsed.id : "",
      personaId,
      deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : "",
      deviceName: typeof parsed.deviceName === "string" ? parsed.deviceName : "",
      ...(typeof parsed.sourceSessionId === "string" && parsed.sourceSessionId.trim()
        ? { sourceSessionId: parsed.sourceSessionId.trim() }
        : {}),
      ...(typeof parsed.sourceSessionTitle === "string" && parsed.sourceSessionTitle.trim()
        ? { sourceSessionTitle: parsed.sourceSessionTitle.trim() }
        : {}),
      ...(typeof parsed.workspacePath === "string" ? { workspacePath: parsed.workspacePath } : {}),
      summary: parsed.summary,
      nextSteps: Array.isArray(parsed.nextSteps)
        ? parsed.nextSteps.filter((s): s is string => typeof s === "string")
        : [],
      linkedAssetIds: Array.isArray(parsed.linkedAssetIds)
        ? parsed.linkedAssetIds.filter((s): s is string => typeof s === "string")
        : [],
      status,
      ...(status === "completed" && typeof parsed.completedAt === "string"
        ? { completedAt: parsed.completedAt }
        : {}),
      ...(status === "completed" && typeof parsed.completedByDevice === "string"
        ? { completedByDevice: parsed.completedByDevice }
        : {}),
      ...(status === "completed" && typeof parsed.completedBySessionId === "string"
        ? { completedBySessionId: parsed.completedBySessionId }
        : {}),
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : ""
    };
  } catch {
    return null;
  }
}

export interface SaveHandoffInput {
  personaId: string;
  deviceId: string;
  deviceName: string;
  sourceSessionId?: string;
  sourceSessionTitle?: string;
  summary: string;
  nextSteps?: string[];
  linkedAssetIds?: string[];
  status?: HandoffStatus;
  completedAt?: string;
  completedByDevice?: string;
  completedBySessionId?: string;
}

export async function saveHandoff(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: SaveHandoffInput
): Promise<SessionHandoff> {
  if (!isValidId(input.personaId)) throw new VaultError("无效的人设 ID", 400);
  const summary = (input.summary || "").trim();
  if (!summary) throw new VaultError("交接摘要不能为空", 400);
  if (summary.length > 8000) throw new VaultError("交接摘要过长（最多 8000 字）", 400);

  const vault = await loadPersonaVault(bucket, rawPrefix, input.personaId, { includeArchived: true });
  if (!vault) throw new VaultError("R2 金库中尚未找到该人设", 404);

  const linkedAssetIds = cleanStringList(input.linkedAssetIds ?? [], 50, 200);
  const nextSteps = cleanStringList(input.nextSteps ?? [], 20, 500);
  const now = new Date().toISOString();
  const status: HandoffStatus = input.status === "completed" ? "completed" : "active";
  const sourceSessionId = typeof input.sourceSessionId === "string" ? input.sourceSessionId.trim() : "";
  const sourceSessionTitle = typeof input.sourceSessionTitle === "string" ? input.sourceSessionTitle.trim() : "";

  const handoff: SessionHandoff = {
    id: `ho-${createUlid().toLowerCase()}`,
    personaId: input.personaId,
    deviceId: input.deviceId,
    deviceName: (input.deviceName || "手机端 PWA").trim().slice(0, 80) || "手机端 PWA",
    ...(sourceSessionId ? { sourceSessionId: sourceSessionId.slice(0, 200) } : {}),
    ...(sourceSessionTitle ? { sourceSessionTitle: sourceSessionTitle.slice(0, 200) } : {}),
    summary: summary.slice(0, 8000),
    nextSteps,
    linkedAssetIds,
    status,
    ...(status === "completed"
      ? {
          completedAt: (input.completedAt || "").trim() || now,
          completedByDevice: (input.completedByDevice || "").trim() || input.deviceId,
          ...(input.completedBySessionId?.trim()
            ? { completedBySessionId: input.completedBySessionId.trim().slice(0, 200) }
            : {})
        }
      : {}),
    updatedAt: now
  };

  const prefix = normalizePrefix(rawPrefix);
  const key = joinKey(prefix, "personas", input.personaId, "handoff.json");
  await bucket.put(key, JSON.stringify(handoff, null, 2) + "\n", {
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });
  return handoff;
}

export interface UpdateHandoffStatusInput {
  personaId: string;
  status: HandoffStatus;
  deviceId: string;
  sessionId?: string;
}

/**
 * Flip the lifecycle status of the latest handoff snapshot. Always bumps `updatedAt`
 * so the desktop sync engine automatically picks up the status change across R2.
 * Marking completed records who/when; reactivating clears the completion metadata.
 */
export async function updateHandoffStatus(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: UpdateHandoffStatusInput
): Promise<SessionHandoff> {
  if (!isValidId(input.personaId)) throw new VaultError("无效的人设 ID", 400);
  if (input.status !== "completed" && input.status !== "active") {
    throw new VaultError("无效的接力状态", 400);
  }
  const existing = await readHandoff(bucket, rawPrefix, input.personaId);
  if (!existing) {
    throw new VaultError("尚未找到接力快照，无法更新状态", 404, "HANDOFF_NOT_FOUND");
  }
  // Ensure a strictly newer ISO timestamp even when two lifecycle changes land in the
  // same millisecond, so the desktop sync engine always sees the status change.
  const prevMs = Date.parse(existing.updatedAt || "");
  const nowMs = Date.now();
  const now = new Date(Number.isFinite(prevMs) && nowMs <= prevMs ? prevMs + 1 : nowMs).toISOString();
  const updated: SessionHandoff = {
    ...existing,
    status: input.status,
    updatedAt: now
  };
  if (input.status === "completed") {
    updated.completedAt = now;
    updated.completedByDevice = input.deviceId;
    const sessionId = input.sessionId?.trim();
    if (sessionId) {
      updated.completedBySessionId = sessionId.slice(0, 200);
    } else {
      delete updated.completedBySessionId;
    }
  } else {
    delete updated.completedAt;
    delete updated.completedByDevice;
    delete updated.completedBySessionId;
  }

  const prefix = normalizePrefix(rawPrefix);
  const key = joinKey(prefix, "personas", input.personaId, "handoff.json");
  await bucket.put(key, JSON.stringify(updated, null, 2) + "\n", {
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });
  return updated;
}

// ---------------------------------------------------------------------------
// Secondary approval queue (<prefix>/pwa/approvals/req-<ulid>.json)
// ---------------------------------------------------------------------------

const APPROVAL_ID_RE = /^(?:req-)?[0-9A-HJKMNP-TV-Z]{26}$/i;
const APPROVAL_FILE_RE = /^req-[0-9A-HJKMNP-TV-Z]{26}\.json$/i;

export function isValidApprovalId(id: string): boolean {
  return typeof id === "string" && APPROVAL_ID_RE.test(id);
}

export function normalizeApprovalId(id: string): string {
  const trimmed = id.trim();
  return trimmed.startsWith("req-") ? trimmed : `req-${trimmed}`;
}

function approvalsBase(rawPrefix: string | undefined): string {
  return joinKey(normalizePrefix(rawPrefix), PWA_APPROVALS_PREFIX.replace(/\/+$/, "")) + "/";
}

function approvalIndexKey(rawPrefix: string | undefined): string {
  return joinKey(normalizePrefix(rawPrefix), PWA_APPROVAL_INDEX_KEY);
}

function approvalKey(rawPrefix: string | undefined, approvalId: string): string {
  return `${approvalsBase(rawPrefix)}${normalizeApprovalId(approvalId)}.json`;
}

export async function computeApprovalPayloadHash(input: {
  action: PwaApprovalAction;
  personaId: string;
  targetId: string;
  payload?: Record<string, unknown>;
}): Promise<string> {
  const bytes = new TextEncoder().encode(
    canonicalJson({
      action: input.action,
      personaId: input.personaId,
      targetId: input.targetId,
      payload: input.payload ?? null
    })
  );
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

function parseApproval(input: unknown, expectedId?: string): PwaApprovalRequest | null {
  if (!isRecord(input)) return null;
  const action = input.action;
  const status = input.status;
  if (!PWA_APPROVAL_ACTIONS.includes(action as PwaApprovalAction)) return null;
  if (!PWA_APPROVAL_STATUSES.includes(String(status) as PwaApprovalStatus)) return null;
  if (
    typeof input.id !== "string" ||
    !isValidApprovalId(input.id) ||
    typeof input.personaId !== "string" ||
    typeof input.targetId !== "string" ||
    typeof input.targetTitle !== "string" ||
    typeof input.requestedByDevice !== "string" ||
    typeof input.requestedAt !== "string"
  ) {
    return null;
  }
  if (expectedId && normalizeApprovalId(input.id) !== normalizeApprovalId(expectedId)) return null;

  const request: PwaApprovalRequest = {
    id: input.id,
    personaId: input.personaId,
    action: action as PwaApprovalAction,
    targetId: input.targetId,
    targetTitle: input.targetTitle,
    status: status as PwaApprovalStatus,
    requestedByDevice: input.requestedByDevice,
    requestedAt: input.requestedAt
  };
  if (isRecord(input.targetMeta)) {
    const meta: NonNullable<PwaApprovalRequest["targetMeta"]> = {};
    if (typeof input.targetMeta.sha256 === "string" && input.targetMeta.sha256) meta.sha256 = input.targetMeta.sha256;
    if (typeof input.targetMeta.layer === "string" && input.targetMeta.layer) meta.layer = input.targetMeta.layer;
    if (typeof input.targetMeta.summary === "string" && input.targetMeta.summary) meta.summary = input.targetMeta.summary;
    if (Object.keys(meta).length > 0) request.targetMeta = meta;
  }
  if (typeof input.reason === "string" && input.reason.trim()) request.reason = input.reason.trim().slice(0, 1000);
  if (isRecord(input.payload)) request.payload = { ...input.payload };
  if (typeof input.payloadHash === "string" && input.payloadHash.trim()) request.payloadHash = input.payloadHash.trim().slice(0, 128);
  if (typeof input.clientRequestId === "string" && input.clientRequestId.trim()) {
    request.clientRequestId = input.clientRequestId.trim().slice(0, 160);
  }
  if (typeof input.clientInstallationId === "string" && input.clientInstallationId.trim()) {
    request.clientInstallationId = input.clientInstallationId.trim().slice(0, 160);
  }
  if (
    typeof input.targetBaseVersion === "number" &&
    Number.isSafeInteger(input.targetBaseVersion) &&
    input.targetBaseVersion >= 0
  ) {
    request.targetBaseVersion = input.targetBaseVersion;
  }
  if (typeof input.operationId === "string" && input.operationId.trim()) request.operationId = input.operationId.trim().slice(0, 160);
  if (typeof input.claimedByDevice === "string" && input.claimedByDevice.trim()) {
    request.claimedByDevice = input.claimedByDevice.trim().slice(0, 160);
  }
  if (typeof input.claimedAt === "string" && input.claimedAt) request.claimedAt = input.claimedAt;
  if (typeof input.localAppliedAt === "string" && input.localAppliedAt) request.localAppliedAt = input.localAppliedAt;
  if (typeof input.syncError === "string" && input.syncError) request.syncError = input.syncError.slice(0, 1000);
  if (typeof input.resolvedAt === "string" && input.resolvedAt) request.resolvedAt = input.resolvedAt;
  if (typeof input.resolvedByDevice === "string" && input.resolvedByDevice) {
    request.resolvedByDevice = input.resolvedByDevice;
  }
  if (typeof input.resolutionNote === "string" && input.resolutionNote) {
    request.resolutionNote = input.resolutionNote;
  }
  return request;
}

function toApprovalIndexEntry(approval: PwaApprovalRequest, objectEtag: string): PwaApprovalIndexEntry {
  return {
    id: approval.id,
    personaId: approval.personaId,
    action: approval.action,
    targetId: approval.targetId,
    targetTitle: approval.targetTitle.slice(0, 300),
    status: approval.status,
    requestedAt: approval.requestedAt,
    updatedAt:
      approval.resolvedAt || approval.localAppliedAt || approval.claimedAt || approval.requestedAt,
    objectEtag,
    ...(approval.payloadHash ? { payloadHash: approval.payloadHash } : {}),
    ...(approval.clientRequestId ? { clientRequestId: approval.clientRequestId } : {})
  };
}

function parseApprovalIndex(raw: unknown): PwaApprovalIndex | null {
  if (!isRecord(raw) || raw.schemaVersion !== 2 || !Array.isArray(raw.entries)) return null;
  const entries: PwaApprovalIndexEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw.entries) {
    if (!isRecord(item)) return null;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const personaId = typeof item.personaId === "string" ? item.personaId.trim() : "";
    const targetId = typeof item.targetId === "string" ? item.targetId.trim() : "";
    const requestedAt = typeof item.requestedAt === "string" ? item.requestedAt.trim() : "";
    if (
      !id ||
      seen.has(id) ||
      !isValidApprovalId(id) ||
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
      targetTitle: typeof item.targetTitle === "string" ? item.targetTitle.slice(0, 300) : "",
      status: item.status as PwaApprovalStatus,
      requestedAt,
      updatedAt: typeof item.updatedAt === "string" && item.updatedAt ? item.updatedAt : requestedAt,
      objectEtag: typeof item.objectEtag === "string" ? item.objectEtag : "",
      ...(typeof item.payloadHash === "string" && item.payloadHash ? { payloadHash: item.payloadHash.slice(0, 128) } : {}),
      ...(typeof item.clientRequestId === "string" && item.clientRequestId
        ? { clientRequestId: item.clientRequestId.slice(0, 160) }
        : {})
    });
  }
  return {
    schemaVersion: 2,
    revision: Number.isSafeInteger(raw.revision) && Number(raw.revision) >= 0 ? Number(raw.revision) : 0,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    pendingCount: entries.filter((e) => e.status === "pending").length,
    entries
  };
}

async function scanAllApprovalObjects(
  bucket: R2Bucket,
  rawPrefix: string | undefined
): Promise<Array<{ approval: PwaApprovalRequest; etag: string }>> {
  const base = approvalsBase(rawPrefix);
  const keys = (await listAllKeys(bucket, base)).filter((key) => {
    const rel = key.slice(base.length);
    return APPROVAL_FILE_RE.test(rel);
  });
  const loaded = await mapWithConcurrency(keys, R2_READ_CONCURRENCY, async (key) => {
    const obj = await bucket.get(key);
    if (!obj) return null;
    try {
      const expected = key.slice(base.length).replace(/\.json$/i, "");
      const parsed = parseApproval(await obj.json(), expected);
      return parsed ? { approval: parsed, etag: extractObjectEtag(obj) || "" } : null;
    } catch {
      return null;
    }
  });
  return loaded
    .filter((item): item is { approval: PwaApprovalRequest; etag: string } => Boolean(item))
    .sort((a, b) => b.approval.requestedAt.localeCompare(a.approval.requestedAt));
}

async function upsertApprovalIndexEntry(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  approval: PwaApprovalRequest,
  objectEtag: string
): Promise<void> {
  const idxKey = approvalIndexKey(rawPrefix);
  const entry = toApprovalIndexEntry(approval, objectEtag);
  try {
    await casWriteObject(
      bucket,
      idxKey,
      async (currentText) => {
        let current: PwaApprovalIndex | null = null;
        if (currentText) {
          try {
            current = parseApprovalIndex(JSON.parse(currentText));
          } catch {
            current = null;
          }
        }
        if (!objectEtag || extractObjectEtag(await bucket.head(approvalKey(rawPrefix, approval.id))) !== objectEtag) {
          approvalAudit.delete(bucket);
          return { kind: "noop", result: undefined };
        }
        let nextEntries: PwaApprovalIndexEntry[];
        if (current) {
          nextEntries = [entry, ...current.entries.filter((e) => e.id !== entry.id)];
        } else {
          const scanned = await scanAllApprovalObjects(bucket, rawPrefix);
          nextEntries = [
            entry,
            ...scanned
              .filter((item) => item.approval.id !== entry.id)
              .map((item) => toApprovalIndexEntry(item.approval, item.etag))
          ];
        }
        nextEntries.sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
        const next: PwaApprovalIndex = {
          schemaVersion: 2,
          revision: (current?.revision ?? 0) + 1,
          updatedAt: new Date().toISOString(),
          pendingCount: nextEntries.filter((e) => e.status === "pending").length,
          entries: nextEntries
        };
        return { kind: "write", body: JSON.stringify(next, null, 2) + "\n", result: next };
      },
      { contentType: "application/json; charset=utf-8", maxRetries: 8 }
    );
  } catch {
    approvalAudit.delete(bucket);
  }
}

const approvalAudit = new WeakMap<R2Bucket, Map<string, number>>();

/**
 * List approval requests (newest first), using `pwa/approvals/index.json` when available
 * so per-persona requests only GET matching approval objects instead of scanning all history.
 */
export async function listApprovals(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  options?: { personaId?: string; statusFilter?: PwaApprovalStatus[] }
): Promise<PwaApprovalRequest[]> {
  const idxKey = approvalIndexKey(rawPrefix);
  const idxObj = await bucket.get(idxKey);
  const audits = approvalAudit.get(bucket) ?? new Map<string, number>();
  approvalAudit.set(bucket, audits);
  if (idxObj && Date.now() < (audits.get(idxKey) ?? 0)) {
    let parsedIdx: PwaApprovalIndex | null = null;
    try {
      parsedIdx = parseApprovalIndex(await idxObj.json());
    } catch {
      parsedIdx = null;
    }
    if (parsedIdx) {
      let entries = parsedIdx.entries;
      if (options?.personaId) {
        entries = entries.filter((e) => e.personaId === options.personaId);
      }
      if (options?.statusFilter && options.statusFilter.length > 0) {
        const allow = new Set(options.statusFilter);
        entries = entries.filter((e) => allow.has(e.status));
      }
      const loaded = await mapWithConcurrency(entries, R2_READ_CONCURRENCY, async (entry) => {
        return getApproval(bucket, rawPrefix, entry.id);
      });
      return loaded
        .filter((item): item is PwaApprovalRequest => Boolean(item))
        .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
    }
  }

  // Fallback: index missing or corrupt -> controlled scan & best-effort index rebuild
  const scanned = await scanAllApprovalObjects(bucket, rawPrefix);
  if (scanned.length > 0 || idxObj) {
    const rebuilt: PwaApprovalIndex = {
      schemaVersion: 2,
      revision: 1,
      updatedAt: new Date().toISOString(),
      pendingCount: scanned.filter((item) => item.approval.status === "pending").length,
      entries: scanned.map((item) => toApprovalIndexEntry(item.approval, item.etag))
    };
    const existingEtag = extractObjectEtag(idxObj);
    const repaired = await bucket
      .put(idxKey, JSON.stringify(rebuilt, null, 2) + "\n", {
        onlyIf: existingEtag ? { etagMatches: existingEtag } : { etagDoesNotMatch: "*" },
        httpMetadata: { contentType: "application/json; charset=utf-8" }
      })
      .catch(() => undefined);
    if (repaired) audits.set(idxKey, Date.now() + 60_000);
  }
  let approvals = scanned.map((item) => item.approval);
  if (options?.personaId) {
    approvals = approvals.filter((item) => item.personaId === options.personaId);
  }
  if (options?.statusFilter && options.statusFilter.length > 0) {
    const allow = new Set(options.statusFilter);
    approvals = approvals.filter((item) => allow.has(item.status));
  }
  return approvals;
}

export async function getApproval(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  approvalId: string
): Promise<PwaApprovalRequest | null> {
  if (!isValidApprovalId(approvalId)) return null;
  const obj = await bucket.get(approvalKey(rawPrefix, approvalId));
  if (!obj) return null;
  try {
    return parseApproval(await obj.json(), normalizeApprovalId(approvalId));
  } catch {
    return null;
  }
}

export interface CreateApprovalInput {
  personaId: string;
  action: PwaApprovalAction;
  targetId: string;
  targetTitle: string;
  targetMeta?: PwaApprovalRequest["targetMeta"];
  reason?: string;
  payload?: Record<string, unknown>;
  clientRequestId?: string;
  clientInstallationId?: string;
  targetBaseVersion?: number;
  deviceId: string;
}

/**
 * Create a pending secondary-approval request.
 * Deduplicates on identical `(clientRequestId)` or identical `(personaId, action, targetId, payloadHash)`.
 * Rejects with 409 conflict when a pending request already exists for the same target with different content,
 * or when an approval for the target is currently executing on desktop.
 */
export async function createApproval(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: CreateApprovalInput
): Promise<{ approval: PwaApprovalRequest; deduped: boolean }> {
  if (!isValidId(input.personaId)) throw new VaultError("无效的人设 ID", 400);
  if (!PWA_APPROVAL_ACTIONS.includes(input.action)) {
    throw new VaultError("不支持的审批操作", 400, "INVALID_APPROVAL_ACTION");
  }
  if (!input.targetId || !input.targetTitle) throw new VaultError("审批目标不能为空", 400);
  if (!isValidId(input.deviceId)) throw new VaultError("无效的设备 ID", 400);

  let payload: Record<string, unknown> | undefined;
  if (input.payload && Object.keys(input.payload).length > 0) {
    const serialized = JSON.stringify(input.payload);
    if (serialized.length > 24000) throw new VaultError("审批附加内容过大", 413);
    payload = input.payload;
  }

  const payloadHash = await computeApprovalPayloadHash({
    action: input.action,
    personaId: input.personaId,
    targetId: input.targetId,
    payload
  });
  const clientRequestId =
    typeof input.clientRequestId === "string" && input.clientRequestId.trim()
      ? input.clientRequestId.trim().slice(0, 160)
      : undefined;
  const clientInstallationId =
    typeof input.clientInstallationId === "string" && input.clientInstallationId.trim()
      ? input.clientInstallationId.trim().slice(0, 160)
      : undefined;

  const existingList = await listApprovals(bucket, rawPrefix, clientRequestId ? {} : { personaId: input.personaId });
  if (clientRequestId) {
    const byReqId = existingList.find((item) => item.clientRequestId === clientRequestId);
    if (byReqId) {
      if (byReqId.personaId !== input.personaId || byReqId.targetId !== input.targetId ||
          byReqId.action !== input.action || byReqId.payloadHash !== payloadHash ||
          byReqId.clientInstallationId !== clientInstallationId) {
        throw new VaultError("请求编号已用于其他内容", 409, "APPROVAL_TARGET_CONFLICT");
      }
      return { approval: byReqId, deduped: true };
    }
  }

  for (const item of existingList) {
    if (item.personaId !== input.personaId || item.action !== input.action || item.targetId !== input.targetId) continue;
    if (item.status === "applying" || item.status === "local_applied" || item.status === "sync_pending") {
      throw new VaultError("该目标的审批正在桌面端处理中，请稍候刷新", 409, "APPROVAL_IN_PROGRESS");
    }
    if (item.status === "pending" || item.status === "needs_review") {
      const existingHash =
        item.payloadHash ||
        (await computeApprovalPayloadHash({
          action: item.action,
          personaId: item.personaId,
          targetId: item.targetId,
          payload: item.payload
        }));
      if (existingHash === payloadHash) {
        return { approval: item, deduped: true };
      }
      const err = new VaultError(
        "该目标已有另一份内容不同的待审批修改，请先撤回旧申请后再提交",
        409,
        "APPROVAL_TARGET_CONFLICT"
      );
      err.conflict = { existingId: item.id, existingPayloadHash: existingHash };
      throw err;
    }
  }

  const now = new Date();
  const approval: PwaApprovalRequest = {
    id: `req-${createUlid(now.getTime())}`,
    personaId: input.personaId,
    action: input.action,
    targetId: input.targetId,
    targetTitle: input.targetTitle.slice(0, 300),
    payloadHash,
    ...(clientRequestId ? { clientRequestId } : {}),
    ...(clientInstallationId ? { clientInstallationId } : {}),
    ...(typeof input.targetBaseVersion === "number" &&
    Number.isSafeInteger(input.targetBaseVersion) &&
    input.targetBaseVersion >= 0
      ? { targetBaseVersion: input.targetBaseVersion }
      : {}),
    status: "pending",
    requestedByDevice: input.deviceId,
    requestedAt: now.toISOString()
  };
  if (input.targetMeta) {
    const meta: NonNullable<PwaApprovalRequest["targetMeta"]> = {};
    if (input.targetMeta.sha256) meta.sha256 = input.targetMeta.sha256.slice(0, 128);
    if (input.targetMeta.layer) meta.layer = input.targetMeta.layer.slice(0, 40);
    if (input.targetMeta.summary) meta.summary = input.targetMeta.summary.slice(0, 500);
    if (Object.keys(meta).length > 0) approval.targetMeta = meta;
  }
  if (input.reason && input.reason.trim()) approval.reason = input.reason.trim().slice(0, 1000);
  if (payload) approval.payload = payload;
  // Reserve an immutable request ID per target. If a worker dies between writes,
  // the same request may finish publishing that ID without creating a second object.
  const slotKey = approvalsBase(rawPrefix) + "targets/" + await computeApprovalPayloadHash({
    action: input.action, targetId: input.targetId, personaId: input.personaId
  });
  if (clientRequestId) {
    await casWriteObject(bucket, approvalsBase(rawPrefix) + "requests/" + encodeURIComponent(clientRequestId), text => {
      const body = JSON.stringify({ payloadHash, clientInstallationId });
      if (text && text !== body) throw new VaultError("请求编号冲突", 409, "APPROVAL_TARGET_CONFLICT");
      return text ? { kind: "noop", result: undefined } : { kind: "write", body, result: undefined };
    }, { contentType: "application/json" });
  }
  const slot = await casWriteObject<string>(bucket, slotKey, async text => {
    if (text) {
      const prior = JSON.parse(text);
      const current = await getApproval(bucket, rawPrefix, prior.id);
      if (!current || !["approved", "cancelled", "rejected"].includes(current.status)) {
        // An abandoned reservation can be recovered after a grace period. Reuse the
        // SAME object ID so even a delayed original publisher still has to win its CAS.
        if (!current && Date.now() - Number(prior.reservedAt) > 60_000) {
          return { kind: "write", body: JSON.stringify({
            id: prior.id, payloadHash, clientInstallationId, reservedAt: Date.now()
          }), result: prior.id };
        }
        if ((current?.payloadHash ?? prior.payloadHash) !== payloadHash ||
            (!current && prior.clientInstallationId !== clientInstallationId))
          throw new VaultError("该目标已有待处理申请", 409, "APPROVAL_TARGET_CONFLICT");
        return { kind: "noop", result: prior.id };
      }
    }
    return { kind: "write", body: JSON.stringify({ id: approval.id, payloadHash, clientInstallationId, reservedAt: Date.now() }), result: approval.id };
  }, { contentType: "application/json" });
  approval.id = slot;
  const written = await bucket.put(
    approvalKey(rawPrefix, approval.id),
    JSON.stringify(approval, null, 2) + "\n",
    {
      onlyIf: { etagDoesNotMatch: "*" },
      httpMetadata: { contentType: "application/json; charset=utf-8" }
    }
  );
  if (!written) {
    const winner = await getApproval(bucket, rawPrefix, approval.id);
    if (winner?.payloadHash === payloadHash) return { approval: winner, deduped: true };
    if (winner) throw new VaultError("该目标已有待处理申请", 409, "APPROVAL_TARGET_CONFLICT");
    throw new VaultError("审批 ID 冲突，请重试", 409, "WRITE_CONFLICT");
  }
  await upsertApprovalIndexEntry(bucket, rawPrefix, approval, extractObjectEtag(written) || "");
  return { approval, deduped: false };
}

/**
 * Conditionally cancel a still-pending request via ETag CAS. Never deletes the approval object
 * and cannot cancel an approval already claimed (`applying`/`local_applied`/`sync_pending`) by desktop.
 */
export async function cancelApproval(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  approvalId: string,
  deviceId: string,
  clientInstallationId?: string
): Promise<PwaApprovalRequest> {
  if (!isValidApprovalId(approvalId)) throw new VaultError("无效的审批 ID", 400);
  const key = approvalKey(rawPrefix, approvalId);
  const normalizedId = normalizeApprovalId(approvalId);
  const result = await casWriteObject<PwaApprovalRequest>(
    bucket,
    key,
    (currentText) => {
      if (!currentText) throw new VaultError("审批申请不存在", 404);
      let parsed: PwaApprovalRequest | null = null;
      try {
        parsed = parseApproval(JSON.parse(currentText), normalizedId);
      } catch {
        parsed = null;
      }
      if (!parsed) throw new VaultError("审批记录已损坏", 500);
      if (parsed.requestedByDevice !== deviceId ||
          (parsed.clientInstallationId && parsed.clientInstallationId !== clientInstallationId)) {
        throw new VaultError("只能撤回本设备提交的申请", 403);
      }
      if (
        parsed.status === "applying" ||
        parsed.status === "local_applied" ||
        parsed.status === "sync_pending"
      ) {
        throw new VaultError("桌面端已开始执行该审批，无法撤回", 409, "APPROVAL_IN_PROGRESS");
      }
      if (parsed.status !== "pending") {
        throw new VaultError("该申请已处理，无法撤回", 409, "APPROVAL_NOT_PENDING");
      }
      const cancelled: PwaApprovalRequest = {
        ...parsed,
        status: "cancelled",
        resolvedAt: new Date().toISOString(),
        resolvedByDevice: deviceId,
        resolutionNote: "由手机端撤回"
      };
      return {
        kind: "write",
        body: JSON.stringify(cancelled, null, 2) + "\n",
        result: cancelled
      };
    },
    { contentType: "application/json; charset=utf-8", maxRetries: 6 }
  );
  const head = await bucket.head(key).catch(() => null);
  await upsertApprovalIndexEntry(bucket, rawPrefix, result, extractObjectEtag(head) || "");
  return result;
}

// ---------------------------------------------------------------------------
// Cloud chat sessions (<prefix>/pwa/sessions/<personaId>/index.json & <sessionId>.json)
// ---------------------------------------------------------------------------

export interface PwaSessionImageRef {
  name?: string;
  assetId?: string;
  sha256?: string;
  summary?: string;
  /** True when a transient image had its raw dataUrl stripped for cloud/storage safety. */
  omitted?: boolean;
}

export interface PwaSessionStickerRef {
  assetId: string;
  sha256?: string;
  label?: string;
}

export interface PwaSessionMemoryProposalHolder {
  proposal: {
    title: string;
    mood: string;
    tags: string[];
    importance: number;
    content: string;
  };
  state: "pending" | "saved" | "ignored";
}

export type PwaSessionMessageOrigin = "user" | "assistant" | "proactive";

export interface PwaSessionMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  bubbles?: string[];
  ts: number;
  origin?: PwaSessionMessageOrigin;
  images?: PwaSessionImageRef[];
  stickers?: PwaSessionStickerRef[];
  reasoning?: string;
  reasoningMs?: number;
  partial?: boolean;
  error?: string;
  endpointId?: string;
  endpointName?: string;
  model?: string;
  memoryProposal?: PwaSessionMemoryProposalHolder;
}

export interface PwaSessionHandoffContext {
  handoffId: string;
  text: string;
  injectedAt: number;
}

export interface PwaChatSession {
  schemaVersion: 2;
  revision: number;
  historyEpoch: number;
  id: string;
  personaId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  archived?: boolean;
  rollingSummary?: string;
  rollingSummaryUpdatedAt?: string;
  summarizedCount?: number;
  summarizedUpToMessageId?: string;
  dismissedHandoffIds?: string[];
  seededHandoffId?: string;
  handoffContext?: PwaSessionHandoffContext | null;
  deletedMessageIds?: string[];
  historyFloor?: number;
  messages: PwaSessionMessage[];
}

export type SessionMutation =
  | {
      type: "append";
      messages: unknown[];
      historyEpoch?: number;
      title?: string;
      archived?: boolean;
      dismissedHandoffIds?: string[];
      seededHandoffId?: string;
      handoffContext?: unknown;
    }
  | {
      type: "edit";
      messageId: string;
      content: string;
      baseRevision: number;
      historyEpoch?: number;
    }
  | {
      type: "delete";
      messageId: string;
      baseRevision: number;
      historyEpoch?: number;
    }
  | {
      type: "truncate";
      afterMessageId?: string;
      fromMessageId?: string;
      baseRevision: number;
      historyEpoch?: number;
    };

export interface PwaSessionIndexEntry {
  revision?: number;
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  lastPreview: string;
  rollingSummaryUpdatedAt?: string;
  archived?: boolean;
}

export interface PwaSessionIndex {
  schemaVersion: 1;
  personaId: string;
  updatedAt: string;
  sessions: PwaSessionIndexEntry[];
}

export function sessionIndexKey(rawPrefix: string | undefined, personaId: string): string {
  return joinKey(normalizePrefix(rawPrefix), PWA_SESSIONS_PREFIX, personaId, "index.json");
}

export function sessionObjectKey(
  rawPrefix: string | undefined,
  personaId: string,
  sessionId: string
): string {
  if (!isValidId(sessionId) || sessionId === "index") throw new VaultError("无效的会话 ID", 400);
  return joinKey(normalizePrefix(rawPrefix), PWA_SESSIONS_PREFIX, personaId, `${sessionId}.json`);
}

function sanitizeSessionImageRef(raw: unknown): PwaSessionImageRef | null {
  if (!isRecord(raw)) return null;
  const assetId =
    typeof raw.assetId === "string" && isValidId(raw.assetId.trim()) ? raw.assetId.trim() : "";
  const sha256 =
    typeof raw.sha256 === "string" && isValidSha256(raw.sha256.trim())
      ? raw.sha256.trim().toLowerCase()
      : "";
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 180) : "";
  const summary = typeof raw.summary === "string" ? raw.summary.trim().slice(0, 400) : "";
  const hadRawDataUrl = typeof raw.dataUrl === "string" && raw.dataUrl.length > 0;
  const omitted = raw.omitted === true || (!assetId && !sha256 && hadRawDataUrl);
  if (!assetId && !sha256 && !name && !summary && !omitted) return null;
  return {
    ...(name ? { name } : {}),
    ...(assetId ? { assetId } : {}),
    ...(sha256 ? { sha256 } : {}),
    ...(summary ? { summary } : {}),
    ...(omitted ? { omitted: true } : {})
  };
}

function sanitizeSessionMessage(
  raw: unknown,
  options?: { allowProactiveOrigin?: boolean }
): PwaSessionMessage | null {
  if (!isRecord(raw)) return null;
  if (raw.role !== "user" && raw.role !== "assistant") return null;
  const id =
    typeof raw.id === "string" && raw.id.trim()
      ? raw.id.trim().slice(0, 120)
      : `m-${createUlid().toLowerCase()}`;
  const content = typeof raw.content === "string" ? raw.content.slice(0, 40000) : "";
  const tsRaw = Number(raw.ts);
  const legacyCreatedMs = typeof raw.createdAt === "string" ? Date.parse(raw.createdAt) : NaN;
  const ts =
    Number.isFinite(tsRaw) && tsRaw > 0
      ? Math.round(tsRaw)
      : Number.isFinite(legacyCreatedMs) && legacyCreatedMs > 0
        ? Math.round(legacyCreatedMs)
        : Date.now();
  const origin: PwaSessionMessageOrigin | undefined =
    raw.origin === "proactive"
      ? options?.allowProactiveOrigin
        ? "proactive"
        : undefined
      : raw.origin === "user" || raw.origin === "assistant"
        ? raw.origin
        : undefined;

  let images: PwaSessionImageRef[] | undefined;
  if (raw.role === "user" && Array.isArray(raw.images) && raw.images.length > 0) {
    const cleaned = raw.images
      .slice(0, 4)
      .map(sanitizeSessionImageRef)
      .filter((item): item is PwaSessionImageRef => Boolean(item));
    if (cleaned.length > 0) images = cleaned;
  }

  let stickers: PwaSessionStickerRef[] | undefined;
  if (Array.isArray(raw.stickers) && raw.stickers.length > 0) {
    const cleanedStickers: PwaSessionStickerRef[] = [];
    for (const s of raw.stickers.slice(0, 4)) {
      if (!isRecord(s)) continue;
      const assetId =
        typeof s.assetId === "string" && isValidId(s.assetId.trim()) ? s.assetId.trim() : "";
      if (!assetId) continue;
      const sha256 =
        typeof s.sha256 === "string" && isValidSha256(s.sha256.trim())
          ? s.sha256.trim().toLowerCase()
          : "";
      const label = typeof s.label === "string" ? s.label.trim().slice(0, 120) : "";
      cleanedStickers.push({
        assetId,
        ...(sha256 ? { sha256 } : {}),
        ...(label ? { label } : {})
      });
    }
    if (cleanedStickers.length > 0) stickers = cleanedStickers;
  }

  let memoryProposal: PwaSessionMemoryProposalHolder | undefined;
  if (isRecord(raw.memoryProposal) && isRecord(raw.memoryProposal.proposal)) {
    const p = raw.memoryProposal.proposal;
    const pContent = typeof p.content === "string" ? p.content.trim().slice(0, 12000) : "";
    if (pContent) {
      const stateRaw = raw.memoryProposal.state;
      const state: "pending" | "saved" | "ignored" =
        stateRaw === "saved" || stateRaw === "ignored" ? stateRaw : "pending";
      const importanceNum = Number(p.importance);
      memoryProposal = {
        proposal: {
          title: typeof p.title === "string" ? p.title.trim().slice(0, 200) : "",
          mood: typeof p.mood === "string" ? p.mood.trim().slice(0, 80) : "",
          tags: cleanStringList(p.tags, 8, 40),
          importance: Number.isFinite(importanceNum)
            ? Math.max(1, Math.min(5, Math.round(importanceNum)))
            : 4,
          content: pContent
        },
        state
      };
    }
  }

  const reasoning = typeof raw.reasoning === "string" && raw.reasoning ? raw.reasoning.slice(0, 30000) : "";
  const reasoningMsRaw = Number(raw.reasoningMs);
  const reasoningMs = Number.isFinite(reasoningMsRaw) && reasoningMsRaw > 0 ? Math.round(reasoningMsRaw) : 0;

  let bubbles: string[] | undefined;
  if (raw.role === "assistant" && Array.isArray(raw.bubbles) && raw.bubbles.length >= 2) {
    const cleanedBubbles = raw.bubbles
      .slice(0, 6)
      .map((item) => (typeof item === "string" ? item.trim().slice(0, 8000) : ""))
      .filter(Boolean);
    if (cleanedBubbles.length >= 2) bubbles = cleanedBubbles;
  }

  return {
    id,
    role: raw.role,
    content,
    ...(bubbles ? { bubbles } : {}),
    ts,
    ...(origin ? { origin } : {}),
    ...(images ? { images } : {}),
    ...(stickers ? { stickers } : {}),
    ...(reasoning ? { reasoning } : {}),
    ...(reasoningMs > 0 ? { reasoningMs } : {}),
    ...(raw.partial === true ? { partial: true } : {}),
    ...(typeof raw.error === "string" && raw.error ? { error: raw.error.slice(0, 1000) } : {}),
    ...(typeof raw.endpointId === "string" && raw.endpointId ? { endpointId: raw.endpointId.slice(0, 120) } : {}),
    ...(typeof raw.endpointName === "string" && raw.endpointName
      ? { endpointName: raw.endpointName.slice(0, 120) }
      : {}),
    ...(typeof raw.model === "string" && raw.model ? { model: raw.model.slice(0, 160) } : {}),
    ...(memoryProposal ? { memoryProposal } : {})
  };
}

const MAX_DELETED_MESSAGE_IDS = 2000;

function trimDeletedMessageIds(ids: Iterable<string>): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id !== "string") continue;
    const clean = id.trim().slice(0, 120);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    unique.push(clean);
  }
  return unique.length > MAX_DELETED_MESSAGE_IDS
    ? unique.slice(-MAX_DELETED_MESSAGE_IDS)
    : unique;
}

export function normalizeChatSession(
  personaId: string,
  sessionId: string,
  input: unknown,
  options?: { allowProactiveOrigin?: boolean }
): PwaChatSession {
  const raw = isRecord(input) ? input : {};
  if (options?.allowProactiveOrigin && raw.deleted === true) {
    throw new VaultError("该会话已删除", 409, "SESSION_CONFLICT");
  }
  const now = Date.now();
  const rawTitle =
    typeof raw.title === "string" && raw.title.trim()
      ? raw.title.trim()
      : typeof raw.name === "string" && raw.name.trim()
        ? raw.name.trim()
        : "新对话";
  const createdAtRaw =
    typeof raw.createdAt === "number"
      ? raw.createdAt
      : typeof raw.createdAt === "string"
        ? Date.parse(raw.createdAt)
        : NaN;
  const updatedAtRaw =
    typeof raw.updatedAt === "number"
      ? raw.updatedAt
      : typeof raw.updatedAt === "string"
        ? Date.parse(raw.updatedAt)
        : NaN;
  const createdAt = Number.isFinite(createdAtRaw) && createdAtRaw > 0 ? Math.round(createdAtRaw) : now;
  const updatedAt = Number.isFinite(updatedAtRaw) && updatedAtRaw > 0 ? Math.round(updatedAtRaw) : now;
  const revision =
    typeof raw.revision === "number" && Number.isSafeInteger(raw.revision) && raw.revision >= 0
      ? raw.revision
      : 0;
  const historyEpoch =
    typeof raw.historyEpoch === "number" && Number.isSafeInteger(raw.historyEpoch) && raw.historyEpoch >= 0
      ? raw.historyEpoch
      : 0;

  const rawMessages = Array.isArray(raw.messages) ? raw.messages : [];
  const messages = rawMessages
    .slice(-MAX_SESSION_MESSAGES)
    .map((m) => sanitizeSessionMessage(m, options))
    .filter((m): m is PwaSessionMessage => Boolean(m));
  const deletedMessageIds = options?.allowProactiveOrigin && Array.isArray(raw.deletedMessageIds)
    ? trimDeletedMessageIds(raw.deletedMessageIds)
    : [];

  const rollingSummary =
    typeof raw.rollingSummary === "string" ? raw.rollingSummary.trim().slice(0, 8000) : "";
  const rollingSummaryUpdatedAt =
    typeof raw.rollingSummaryUpdatedAt === "string" && raw.rollingSummaryUpdatedAt.trim()
      ? raw.rollingSummaryUpdatedAt.trim().slice(0, 64)
      : "";
  const summarizedUpToMessageId =
    typeof raw.summarizedUpToMessageId === "string" && raw.summarizedUpToMessageId.trim()
      ? raw.summarizedUpToMessageId.trim().slice(0, 120)
      : "";
  let summarizedCount =
    typeof raw.summarizedCount === "number" && Number.isFinite(raw.summarizedCount)
      ? Math.max(0, Math.min(messages.length, Math.round(raw.summarizedCount)))
      : 0;
  if (summarizedUpToMessageId) {
    const idx = messages.findIndex((m) => m.id === summarizedUpToMessageId);
    if (idx >= 0) {
      summarizedCount = idx + 1;
    } else if (rollingSummary) {
      // Summary boundary message was removed (e.g. edit-resend/regenerate); invalidate stale summary.
      summarizedCount = 0;
    }
  }
  const summaryValid = Boolean(rollingSummary) && (!summarizedUpToMessageId || summarizedCount > 0);

  let handoffContext: PwaSessionHandoffContext | null = null;
  if (isRecord(raw.handoffContext) && typeof raw.handoffContext.text === "string") {
    const text = raw.handoffContext.text.trim().slice(0, 12000);
    if (text) {
      const injectedAtRaw = Number(raw.handoffContext.injectedAt);
      handoffContext = {
        handoffId:
          typeof raw.handoffContext.handoffId === "string"
            ? raw.handoffContext.handoffId.trim().slice(0, 120)
            : "",
        text,
        injectedAt: Number.isFinite(injectedAtRaw) && injectedAtRaw > 0 ? Math.round(injectedAtRaw) : now
      };
    }
  }

  const dismissedHandoffIds = cleanStringList(raw.dismissedHandoffIds, 50, 120);
  const seededHandoffId =
    typeof raw.seededHandoffId === "string" ? raw.seededHandoffId.trim().slice(0, 120) : "";

  return {
    schemaVersion: 2,
    revision,
    historyEpoch,
    ...(options?.allowProactiveOrigin && typeof raw.historyFloor === "number" ? { historyFloor: raw.historyFloor } : {}),
    id: sessionId,
    personaId,
    title: rawTitle.slice(0, 120),
    createdAt,
    updatedAt,
    ...(raw.archived === true ? { archived: true } : {}),
    ...(summaryValid ? { rollingSummary } : {}),
    ...(summaryValid && rollingSummaryUpdatedAt ? { rollingSummaryUpdatedAt } : {}),
    ...(summaryValid && summarizedCount > 0 ? { summarizedCount } : {}),
    ...(summaryValid && summarizedUpToMessageId ? { summarizedUpToMessageId } : {}),
    ...(dismissedHandoffIds.length > 0 ? { dismissedHandoffIds } : {}),
    ...(seededHandoffId ? { seededHandoffId } : {}),
    ...(handoffContext ? { handoffContext } : {}),
    ...(deletedMessageIds.length > 0 ? { deletedMessageIds } : {}),
    messages
  };
}

export function buildSessionIndexEntry(session: PwaChatSession): PwaSessionIndexEntry {
  let lastPreview = "";
  for (let i = session.messages.length - 1; i >= 0; i -= 1) {
    const m = session.messages[i];
    const clean = (m.content || "").replace(/\s+/g, " ").trim();
    if (clean) {
      lastPreview = clean.length > 80 ? `${clean.slice(0, 79)}…` : clean;
      break;
    }
    if (m.images && m.images.length > 0) {
      lastPreview = `[图片 × ${m.images.length}]`;
      break;
    }
    if (m.stickers && m.stickers.length > 0) {
      lastPreview = `[表情包${m.stickers[0].label ? `：${m.stickers[0].label}` : ""}]`;
      break;
    }
  }
  return {
    id: session.id,
    revision: session.revision,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messageCount: session.messages.length,
    lastPreview,
    ...(session.rollingSummaryUpdatedAt
      ? { rollingSummaryUpdatedAt: session.rollingSummaryUpdatedAt }
      : {}),
    ...(session.archived ? { archived: true } : {})
  };
}

function parseSessionIndex(
  rawText: string | null,
  personaId: string
): PwaSessionIndex {
  if (!rawText) {
    return { schemaVersion: 1, personaId, updatedAt: "", sessions: [] };
  }
  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (!isRecord(parsed) || !Array.isArray(parsed.sessions)) {
      return { schemaVersion: 1, personaId, updatedAt: "", sessions: [] };
    }
    const entries: PwaSessionIndexEntry[] = [];
    const seen = new Set<string>();
    for (const item of parsed.sessions) {
      if (!isRecord(item) || typeof item.id !== "string" || !isValidId(item.id) || item.id === 'index' || seen.has(item.id)) {
        continue;
      }
      seen.add(item.id);
      const createdAt = Number(item.createdAt);
      const updatedAt = Number(item.updatedAt);
      const messageCount = Number(item.messageCount);
      entries.push({
        id: item.id,
        revision: Number(item.revision) || 0,
        title: typeof item.title === "string" && item.title.trim() ? item.title.trim().slice(0, 120) : "新对话",
        createdAt: Number.isFinite(createdAt) && createdAt > 0 ? Math.round(createdAt) : 0,
        updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? Math.round(updatedAt) : 0,
        messageCount: Number.isFinite(messageCount) && messageCount >= 0 ? Math.round(messageCount) : 0,
        lastPreview: typeof item.lastPreview === "string" ? item.lastPreview.slice(0, 160) : "",
        ...(typeof item.rollingSummaryUpdatedAt === "string" && item.rollingSummaryUpdatedAt
          ? { rollingSummaryUpdatedAt: item.rollingSummaryUpdatedAt }
          : {}),
        ...(item.archived === true ? { archived: true } : {})
      });
    }
    entries.sort((a, b) => b.updatedAt - a.updatedAt);
    return {
      schemaVersion: 1,
      personaId,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      sessions: entries
    };
  } catch {
    return { schemaVersion: 1, personaId, updatedAt: "", sessions: [] };
  }
}

export async function listSessions(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  options?: { includeArchived?: boolean }
): Promise<PwaSessionIndex> {
  if (!isValidId(personaId)) throw new VaultError("无效的人设 ID", 400);
  const obj = await bucket.get(sessionIndexKey(rawPrefix, personaId));
  const index = parseSessionIndex(obj ? await obj.text() : null, personaId);
  if (options?.includeArchived) return index;
  return {
    ...index,
    sessions: index.sessions.filter((entry) => !entry.archived)
  };
}

export async function loadSession(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  sessionId: string
): Promise<PwaChatSession | null> {
  if (!isValidId(personaId) || !isValidId(sessionId)) return null;
  const obj = await bucket.get(sessionObjectKey(rawPrefix, personaId, sessionId));
  if (!obj) return null;
  try {
    const parsed = (await obj.json()) as unknown;
    if (!isRecord(parsed)) return null;
    return normalizeChatSession(personaId, sessionId, parsed, { allowProactiveOrigin: true });
  } catch {
    return null;
  }
}

function mergeServerRollingSummary(
  incoming: PwaChatSession,
  existing: PwaChatSession | null
): PwaChatSession {
  if (!existing || !existing.rollingSummary) return incoming;
  const existingTs = Date.parse(existing.rollingSummaryUpdatedAt || "") || 0;
  const incomingTs = Date.parse(incoming.rollingSummaryUpdatedAt || "") || 0;
  if (incoming.rollingSummary && incomingTs >= existingTs) return incoming;

  // Preserve the server's newer rolling summary as long as its watermark message is still
  // part of the incoming conversation (not truncated by edit-resend/regenerate).
  if (existing.summarizedUpToMessageId) {
    const idx = incoming.messages.findIndex((m) => m.id === existing.summarizedUpToMessageId);
    if (idx < 0) return incoming;
    return {
      ...incoming,
      rollingSummary: existing.rollingSummary,
      rollingSummaryUpdatedAt: existing.rollingSummaryUpdatedAt,
      summarizedCount: idx + 1,
      summarizedUpToMessageId: existing.summarizedUpToMessageId
    };
  }
  const existingCount = existing.summarizedCount ?? 0;
  if (existingCount > 0 && incoming.messages.length >= existingCount) {
    return {
      ...incoming,
      rollingSummary: existing.rollingSummary,
      rollingSummaryUpdatedAt: existing.rollingSummaryUpdatedAt,
      summarizedCount: existingCount
    };
  }
  return incoming;
}

export interface SaveSessionResult {
  session: PwaChatSession;
  entry: PwaSessionIndexEntry;
  activeCount: number;
  totalCount: number;
  evictedIds: string[];
}

async function syncSessionIndexEntry(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  savedSession: PwaChatSession
): Promise<SaveSessionResult> {
  const sessionId = savedSession.id;
  const entry = buildSessionIndexEntry(savedSession);
  const idxKey = sessionIndexKey(rawPrefix, personaId);
  const { activeCount, totalCount, evictedIds, autoArchivedIds, latestActiveSession } = await casWriteObject(
    bucket,
    idxKey,
    async (currentText) => {
      const index = parseSessionIndex(currentText, personaId);
      const previous = index.sessions.find(s => s.id === sessionId);
      if ((previous?.revision ?? -1) > savedSession.revision ||
          (!previous && !(await loadSession(bucket, rawPrefix, personaId, sessionId)))) {
        return { kind: "noop", result: {
          activeCount: index.sessions.filter(s => !s.archived).length, totalCount: index.sessions.length,
          evictedIds: [], autoArchivedIds: [], latestActiveSession: index.sessions.find(s => !s.archived) ?? null
        }};
      }
      const nextList = index.sessions.filter((s) => s.id !== sessionId);
      nextList.push(entry);
      nextList.sort((a, b) => b.updatedAt - a.updatedAt);

      // Enforce MAX_ACTIVE_SESSIONS by auto-archiving the oldest active sessions beyond the cap.
      const autoArchived: string[] = [];
      let seenActive = 0;
      for (const item of nextList) {
        if (item.archived) continue;
        seenActive += 1;
        if (seenActive > MAX_ACTIVE_SESSIONS && item.id !== sessionId) {
          item.archived = true;
          autoArchived.push(item.id);
        }
      }

      // Enforce MAX_TOTAL_SESSIONS by pruning the oldest archived sessions beyond the total cap.
      const evicted: string[] = [];
      while (nextList.length > MAX_TOTAL_SESSIONS) {
        let dropIdx = -1;
        for (let i = nextList.length - 1; i >= 0; i -= 1) {
          if (nextList[i].id !== sessionId && nextList[i].archived) {
            dropIdx = i;
            break;
          }
        }
        if (dropIdx === -1) {
          dropIdx = nextList.length - 1;
          if (nextList[dropIdx].id === sessionId) break;
        }
        const [removed] = nextList.splice(dropIdx, 1);
        if (removed) evicted.push(removed.id);
      }

      const nextIndex: PwaSessionIndex = {
        schemaVersion: 1,
        personaId,
        updatedAt: new Date(Math.max(Date.now(), (Date.parse(index.updatedAt) || 0) + 1)).toISOString(),
        sessions: nextList
      };
      const latestActive = nextList.find((s) => !s.archived) ?? null;
      return {
        body: JSON.stringify(nextIndex, null, 2) + "\n",
        result: {
          activeCount: nextList.filter((s) => !s.archived).length,
          totalCount: nextList.length,
          evictedIds: evicted,
          autoArchivedIds: autoArchived,
          latestActiveSession: latestActive
        }
      };
    },
    { contentType: "application/json; charset=utf-8", maxRetries: 12 }
  );

  // Best-effort cleanup of evicted session blobs and archiving flag sync on auto-archived blobs.
  if (evictedIds.length > 0) {
    await Promise.all(
      evictedIds.map((oldId) =>
        retireSession(bucket, sessionObjectKey(rawPrefix, personaId, oldId)).catch(() => undefined)
      )
    );
  }
  if (autoArchivedIds.length > 0) {
    await Promise.all(
      autoArchivedIds.map((archId) =>
        casWriteObject(
          bucket,
          sessionObjectKey(rawPrefix, personaId, archId),
          (text) => {
            if (!text) return { kind: "noop", result: undefined };
            const parsed = normalizeChatSession(personaId, archId, JSON.parse(text), {
              allowProactiveOrigin: true
            });
            if (parsed.archived) return { kind: "noop", result: undefined };
            parsed.archived = true;
            parsed.revision += 1;
            return { body: JSON.stringify(parsed, null, 2) + "\n", result: undefined };
          },
          { contentType: "application/json; charset=utf-8", maxRetries: 3 }
        ).catch(() => undefined)
      )
    );
  }

  await patchPersonaOverviewSession(bucket, rawPrefix, personaId, latestActiveSession);
  return { session: savedSession, entry, activeCount, totalCount, evictedIds };
}

function mergeSessionSnapshot(
  incoming: PwaChatSession,
  existing: PwaChatSession | null,
  rawInput: unknown
): PwaChatSession {
  const now = Date.now();
  if (!existing) {
    return {
      ...incoming,
      schemaVersion: 2,
      revision: 1,
      historyEpoch: 0,
      updatedAt: incoming.updatedAt || now
    };
  }

  const rawRec = isRecord(rawInput) ? rawInput : {};
  const hasExplicitRev =
    typeof rawRec.baseRevision === "number" && Number.isSafeInteger(rawRec.baseRevision)
      ? rawRec.baseRevision
      : null;
  const hasExplicitEpoch =
    typeof rawRec.historyEpoch === "number" && Number.isSafeInteger(rawRec.historyEpoch)
      ? rawRec.historyEpoch
      : null;
  if ((typeof rawRec.revision === "number" && rawRec.revision > existing.revision) ||
      (hasExplicitRev ?? 0) > existing.revision || (hasExplicitEpoch ?? 0) > existing.historyEpoch ||
      (hasExplicitEpoch ?? 0) < (existing.historyFloor ?? 0)) {
    throw new VaultError("会话版本无效，请重新加载", 409, "SESSION_CONFLICT");
  }
  const existingDeleted = new Set(existing.deletedMessageIds ?? []);
  const existingById = new Map(existing.messages.map((m) => [m.id, m]));
  const incomingById = new Map<string, PwaSessionMessage>();
  for (const m of incoming.messages) {
    if (existingDeleted.has(m.id)) continue;
    const prev = existingById.get(m.id);
    // Preserve authentic server-stamped proactive origin, never allow client forgery on new messages.
    incomingById.set(
      m.id,
      prev?.origin === "proactive" ? prev : m
    );
  }

  const clientIsStale = hasExplicitRev !== existing.revision || hasExplicitEpoch !== existing.historyEpoch;

  let mergedMessages: PwaSessionMessage[];
  const nextDeleted = new Set(existingDeleted);
  let nextEpoch = existing.historyEpoch;

  if (clientIsStale) {
    // Stale/offline client snapshot: preserve all current server messages (including proactive
    // appends and concurrent edits), respect server tombstones (no resurrection!), and append
    // genuinely new non-deleted client messages by stable id.
    mergedMessages = [...existing.messages];
    const mergedIds = new Set(mergedMessages.map((m) => m.id));
    const additions: PwaSessionMessage[] = [];
    for (const m of incomingById.values()) {
      if (!mergedIds.has(m.id) && !nextDeleted.has(m.id)) {
        mergedIds.add(m.id);
        additions.push(m);
      }
    }
    if (additions.length > 0) {
      mergedMessages.push(...additions);
    }
  } else {
    // Up-to-date client matching server revision: honor client edits/removals while keeping
    // any concurrent server-proactive messages and recording removed IDs as tombstones.
    mergedMessages = [];
    const seen = new Set<string>();
    for (const m of incoming.messages) {
      if (nextDeleted.has(m.id) || seen.has(m.id)) continue;
      seen.add(m.id);
      const prev = existingById.get(m.id);
      mergedMessages.push(prev?.origin === "proactive" ? prev : m);
    }
    let removedAny = false;
    for (const old of existing.messages) {
      if (seen.has(old.id)) continue;
      if (old.origin === "proactive") {
        // Never silently drop proactive messages via whole-snapshot PUT; use explicit delete mutation.
        mergedMessages.push(old);
        seen.add(old.id);
      } else {
        nextDeleted.add(old.id);
        removedAny = true;
      }
    }
    if (removedAny) {
      nextEpoch += 1;
    }
  }

  // A stale append must not implicitly evict acknowledged messages at capacity.
  if (clientIsStale && mergedMessages.length > MAX_SESSION_MESSAGES)
    throw new VaultError("会话已满，请同步后重试", 409, "SESSION_CONFLICT");
  const boundedMessages = boundClientMessages(mergedMessages);
  const deletedList = trimDeletedMessageIds(nextDeleted);
  const prefixChanged = existing.messages.some((m, i) =>
    i < (existing.summarizedCount || (existing.rollingSummary ? existing.messages.length : 0)) && canonicalJson(m) !== canonicalJson(boundedMessages[i] ?? null));
  if (!clientIsStale && nextEpoch === existing.historyEpoch && existing.messages.some((m,i) =>
      canonicalJson(m) !== canonicalJson(boundedMessages[i] ?? null))) nextEpoch++;
  const baseMerged: PwaChatSession = {
    ...(clientIsStale ? existing : incoming),
    ...(existing.historyFloor ? { historyFloor: existing.historyFloor } : {}),
    ...(nextDeleted.size > MAX_DELETED_MESSAGE_IDS ? { historyFloor: nextEpoch } : {}),
    schemaVersion: 2,
    revision: existing.revision + 1,
    historyEpoch: nextEpoch,
    createdAt: Math.min(existing.createdAt || now, incoming.createdAt || now),
    updatedAt: Math.max(existing.updatedAt || 0, incoming.updatedAt || 0) || now,
    ...(deletedList.length > 0 ? { deletedMessageIds: deletedList } : {}),
    messages: boundedMessages
  };
  clearSessionSummary(baseMerged);
  if (prefixChanged) return baseMerged;
  return mergeServerRollingSummary(baseMerged, existing);
}

function boundClientMessages(messages: PwaSessionMessage[]): PwaSessionMessage[] {
  const overflow = messages.length - MAX_SESSION_MESSAGES;
  if (overflow <= 0) return messages;
  if (messages.slice(0, overflow).some(m => m.origin === "proactive"))
    throw new VaultError("请显式删除早期主动消息或新建会话", 409, "SESSION_CONFLICT");
  return messages.slice(overflow);
}

function clearSessionSummary(session: PwaChatSession): void {
  delete session.rollingSummary;
  delete session.rollingSummaryUpdatedAt;
  delete session.summarizedCount;
  delete session.summarizedUpToMessageId;
}

async function retireSession(bucket: R2Bucket, key: string): Promise<boolean> {
  return casWriteObject(bucket, key, text => {
    if (text && JSON.parse(text)?.deleted === true) return { kind: "noop", result: false };
    return { kind: "write", body: JSON.stringify({ deleted: true, deletedAt: Date.now() }), result: !!text };
  }, { contentType: "application/json" });
}
/**
 * Authoritative server-side idempotent append (used by proactive check-ins & Cron).
 * Never overwrites concurrent user messages, skips tombstoned IDs, stamps canonical `ts` and `origin`.
 */
export async function appendSessionMessages(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  sessionId: string,
  messages: unknown[],
  options?: {
    origin?: PwaSessionMessageOrigin;
    defaultTitle?: string;
  }
): Promise<SaveSessionResult> {
  if (!isValidId(personaId)) throw new VaultError("无效的人设 ID", 400);
  if (!isValidId(sessionId)) throw new VaultError("无效的会话 ID", 400);
  const persona = await loadPersonaCard(bucket, rawPrefix, personaId);
  if (!persona) throw new VaultError("R2 金库中尚未找到该人设", 404);

  const allowProactive = options?.origin === "proactive";
  const sanitized = messages
    .map((m) => sanitizeSessionMessage(m, { allowProactiveOrigin: allowProactive }))
    .filter((m): m is PwaSessionMessage => Boolean(m))
    .map((m) => (options?.origin ? { ...m, origin: options.origin } : m));
  if (sanitized.length === 0) {
    throw new VaultError("没有可追加的有效消息", 400);
  }

  const objKey = sessionObjectKey(rawPrefix, personaId, sessionId);
  const savedSession = await casWriteObject<PwaChatSession>(
    bucket,
    objKey,
    (currentText) => {
      const now = Date.now();
      let existing: PwaChatSession | null = null;
      if (currentText) {
        try {
          existing = normalizeChatSession(personaId, sessionId, JSON.parse(currentText), {
            allowProactiveOrigin: true
          });
        } catch (error) {
          if (error instanceof VaultError) throw error;
          throw new VaultError("云端会话数据已损坏，已停止覆盖", 500);
        }
      }
      const base: PwaChatSession =
        existing ?? {
          schemaVersion: 2,
          revision: 0,
          historyEpoch: 0,
          id: sessionId,
          personaId,
          title: (options?.defaultTitle || "日常陪伴").slice(0, 120),
          createdAt: now,
          updatedAt: now,
          messages: []
        };
      const existingIds = new Set(base.messages.map((m) => m.id));
      const deletedIds = new Set(base.deletedMessageIds ?? []);
      const toAdd: PwaSessionMessage[] = [];
      for (const m of sanitized) {
        if (existingIds.has(m.id) || deletedIds.has(m.id)) continue;
        existingIds.add(m.id);
        toAdd.push(m);
      }
      if (existing && toAdd.length === 0) {
        return { kind: "noop", result: base };
      }
      const merged = [...base.messages, ...toAdd].slice(-MAX_SESSION_MESSAGES);
      const next: PwaChatSession = {
        ...base,
        schemaVersion: 2,
        revision: base.revision + 1,
        updatedAt: Math.max(base.updatedAt || 0, ...toAdd.map((m) => m.ts), now),
        messages: merged
      };
      return {
        kind: "write",
        body: JSON.stringify(next, null, 2) + "\n",
        result: next
      };
    },
    { contentType: "application/json; charset=utf-8", maxRetries: 12 }
  );

  return syncSessionIndexEntry(bucket, rawPrefix, personaId, savedSession);
}

/**
 * Versioned session mutation protocol (`append`, `edit`, `delete`, `truncate`).
 * Destructive operations require `baseRevision` and record deleted message tombstones + bump `historyEpoch`.
 */
export async function mutateSession(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  sessionId: string,
  mutation: SessionMutation
): Promise<SaveSessionResult> {
  if (!isValidId(personaId)) throw new VaultError("无效的人设 ID", 400);
  if (!isValidId(sessionId)) throw new VaultError("无效的会话 ID", 400);
  const validId = (id: unknown) => typeof id === "string" && !!id.trim() && id.length <= 120;
  const valid = mutation.type === "append"
    ? Array.isArray(mutation.messages) && mutation.messages.length > 0 &&
      mutation.messages.every(m => isRecord(m) && validId(m.id) && !!sanitizeSessionMessage(m)) &&
      (mutation.title === undefined || typeof mutation.title === "string") &&
      (mutation.archived === undefined || typeof mutation.archived === "boolean")
    : Number.isSafeInteger(mutation.baseRevision) && (
      mutation.type === "edit" ? validId(mutation.messageId) && typeof mutation.content === "string" :
      mutation.type === "delete" ? validId(mutation.messageId) :
      mutation.type === "truncate" && (validId(mutation.afterMessageId) !== validId(mutation.fromMessageId)));
  if (!valid) throw new VaultError("无效的会话变更", 400);
  const persona = await loadPersonaCard(bucket, rawPrefix, personaId);
  if (!persona) throw new VaultError("R2 金库中尚未找到该人设", 404);

  const objKey = sessionObjectKey(rawPrefix, personaId, sessionId);
  const savedSession = await casWriteObject<PwaChatSession>(
    bucket,
    objKey,
    (currentText) => {
      const now = Date.now();
      let existing: PwaChatSession | null = null;
      if (currentText) {
        try {
          existing = normalizeChatSession(personaId, sessionId, JSON.parse(currentText), {
            allowProactiveOrigin: true
          });
        } catch (error) {
          if (error instanceof VaultError) throw error;
          throw new VaultError("云端会话数据已损坏，已停止覆盖", 500);
        }
      }

      if (mutation.type === "append") {
        const base: PwaChatSession =
          existing ?? {
            schemaVersion: 2,
            revision: 0,
            historyEpoch: 0,
            id: sessionId,
            personaId,
            title: (mutation.title || "新对话").trim().slice(0, 120) || "新对话",
            createdAt: now,
            updatedAt: now,
            messages: []
          };
        if ((mutation.historyEpoch ?? 0) < (base.historyFloor ?? 0)) {
          throw new VaultError("请重新加载会话", 409, "SESSION_CONFLICT");
        }
        const existingIds = new Set(base.messages.map((m) => m.id));
        const deletedIds = new Set(base.deletedMessageIds ?? []);
        const incoming = Array.isArray(mutation.messages)
          ? mutation.messages
              .map((m) => sanitizeSessionMessage(m, { allowProactiveOrigin: false }))
              .filter((m): m is PwaSessionMessage => Boolean(m))
          : [];
        const toAdd: PwaSessionMessage[] = [];
        for (const m of incoming) {
          if (existingIds.has(m.id) || deletedIds.has(m.id)) continue;
          existingIds.add(m.id);
          toAdd.push(m);
        }
        const titleChanged = typeof mutation.title === "string" && mutation.title.trim() && mutation.title.trim().slice(0, 120) !== base.title;
        const archivedChanged = typeof mutation.archived === "boolean" && mutation.archived !== Boolean(base.archived);
        if (existing && toAdd.length === 0 && !titleChanged && !archivedChanged) {
          return { kind: "noop", result: base };
        }
        const next: PwaChatSession = {
          ...base,
          schemaVersion: 2,
          revision: base.revision + 1,
          title: titleChanged ? mutation.title!.trim().slice(0, 120) : base.title,
          ...(typeof mutation.archived === "boolean" ? (mutation.archived ? { archived: true } : { archived: undefined }) : {}),
          updatedAt: Math.max(base.updatedAt || 0, now),
          messages: boundClientMessages([...base.messages, ...toAdd])
        };
        if (next.archived === undefined) delete next.archived;
        return { kind: "write", body: JSON.stringify(next, null, 2) + "\n", result: next };
      }

      // edit / delete / truncate require existing session and matching baseRevision
      if (!existing) throw new VaultError("云端未找到该会话", 404);
      if (
        !Number.isSafeInteger(mutation.baseRevision) ||
        mutation.baseRevision !== existing.revision ||
        (mutation.historyEpoch !== undefined && mutation.historyEpoch !== existing.historyEpoch)
      ) {
        const err = new VaultError("会话已被更新，请刷新后重试", 409, "SESSION_CONFLICT");
        err.conflict = { session: existing };
        throw err;
      }

      const deletedSet = new Set(existing.deletedMessageIds ?? []);
      let nextMessages = [...existing.messages];

      if (mutation.type === "edit") {
        const idx = nextMessages.findIndex((m) => m.id === mutation.messageId);
        if (idx < 0) throw new VaultError("要编辑的消息不存在", 404);
        if (nextMessages[idx].origin === "proactive") {
          throw new VaultError("服务端主动消息不支持直接改写原文", 403);
        }
        nextMessages[idx] = {
          ...nextMessages[idx],
          content: String(mutation.content ?? "").slice(0, 40000)
        };
      } else if (mutation.type === "delete") {
        const idx = nextMessages.findIndex((m) => m.id === mutation.messageId);
        if (idx < 0) {
          if (deletedSet.has(mutation.messageId)) return { kind: "noop", result: existing };
          throw new VaultError("要删除的消息不存在", 404);
        }
        nextMessages.splice(idx, 1);
        deletedSet.add(mutation.messageId);
      } else if (mutation.type === "truncate") {
        let cutIdx = -1;
        if (mutation.fromMessageId) {
          cutIdx = nextMessages.findIndex((m) => m.id === mutation.fromMessageId);
        } else if (mutation.afterMessageId) {
          const afterIdx = nextMessages.findIndex((m) => m.id === mutation.afterMessageId);
          cutIdx = afterIdx >= 0 ? afterIdx + 1 : -1;
        }
        if (cutIdx < 0) throw new VaultError("未找到截断锚点消息", 404);
        const removed = nextMessages.slice(cutIdx);
        for (const r of removed) deletedSet.add(r.id);
        nextMessages = nextMessages.slice(0, cutIdx);
      }

      const summaryStillValid =
        Boolean(existing.rollingSummary) &&
        !existing.messages.slice(0, existing.summarizedCount || existing.messages.length)
          .some((m, i) => nextMessages[i] !== m) &&
        (!existing.summarizedUpToMessageId ||
          nextMessages.some((m) => m.id === existing.summarizedUpToMessageId));
      const deletedList = trimDeletedMessageIds(deletedSet);
      const next: PwaChatSession = {
        ...existing,
        schemaVersion: 2,
        revision: existing.revision + 1,
        historyEpoch: existing.historyEpoch + 1,
        updatedAt: now,
        ...(deletedList.length > 0 ? { deletedMessageIds: deletedList } : {}),
        ...(deletedSet.size > MAX_DELETED_MESSAGE_IDS ? { historyFloor: existing.historyEpoch + 1 } : {}),
        messages: nextMessages
      };
      if (!summaryStillValid) {
        delete next.rollingSummary;
        delete next.rollingSummaryUpdatedAt;
        delete next.summarizedCount;
        delete next.summarizedUpToMessageId;
      } else if (existing.summarizedUpToMessageId) {
        next.summarizedCount =
          nextMessages.findIndex((m) => m.id === existing.summarizedUpToMessageId) + 1;
      }
      return { kind: "write", body: JSON.stringify(next, null, 2) + "\n", result: next };
    },
    { contentType: "application/json; charset=utf-8", maxRetries: 12 }
  );

  return syncSessionIndexEntry(bucket, rawPrefix, personaId, savedSession);
}

export async function saveSession(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  sessionId: string,
  input: unknown
): Promise<SaveSessionResult> {
  if (!isValidId(personaId)) throw new VaultError("无效的人设 ID", 400);
  if (!isValidId(sessionId)) throw new VaultError("无效的会话 ID", 400);
  const persona = await loadPersonaCard(bucket, rawPrefix, personaId);
  if (!persona) throw new VaultError("R2 金库中尚未找到该人设", 404);

  const normalized = normalizeChatSession(personaId, sessionId, input, {
    allowProactiveOrigin: false
  });
  const objKey = sessionObjectKey(rawPrefix, personaId, sessionId);

  const savedSession = await casWriteObject<PwaChatSession>(
    bucket,
    objKey,
    (currentText) => {
      let existing: PwaChatSession | null = null;
      if (currentText) {
        try {
          existing = normalizeChatSession(personaId, sessionId, JSON.parse(currentText), {
            allowProactiveOrigin: true
          });
        } catch (error) {
          if (error instanceof VaultError) throw error;
          throw new VaultError("云端会话数据已损坏，已停止覆盖", 500);
        }
      }
      const merged = mergeSessionSnapshot(normalized, existing, input);
      return {
        kind: "write",
        body: JSON.stringify(merged, null, 2) + "\n",
        result: merged
      };
    },
    { contentType: "application/json; charset=utf-8", maxRetries: 12 }
  );

  return syncSessionIndexEntry(bucket, rawPrefix, personaId, savedSession);
}

export interface ApplyRollingSummaryInput {
  personaId: string;
  sessionId: string;
  rollingSummary: string;
  summarizedCount: number;
  historyEpoch: number;
  summarizedUpToMessageId?: string;
  /** Used only if the session JSON has not been PUT yet by the client. */
  fallbackSession?: Partial<PwaChatSession>;
}

/**
 * Atomically persist a newly generated rolling summary back to the R2 session file and
 * index without overwriting concurrent user/assistant messages.
 */
export async function applySessionRollingSummary(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: ApplyRollingSummaryInput
): Promise<PwaChatSession | null> {
  if (!isValidId(input.personaId) || !isValidId(input.sessionId)) return null;
  const cleanSummary = (input.rollingSummary || "").trim().slice(0, 8000);
  if (!cleanSummary) return null;
  const nowIso = new Date().toISOString();
  const objKey = sessionObjectKey(rawPrefix, input.personaId, input.sessionId);

  const updated = await casWriteObject(
    bucket,
    objKey,
    (currentText) => {
      let base: PwaChatSession | null = null;
      if (currentText) {
        try {
          base = normalizeChatSession(input.personaId, input.sessionId, JSON.parse(currentText), {
            allowProactiveOrigin: true
          });
        } catch {
          return { kind: "noop", result: null };
        }
      }
      if (!base) {
        if (!input.fallbackSession) return { kind: "noop", result: null };
        base = normalizeChatSession(input.personaId, input.sessionId, input.fallbackSession, {
          allowProactiveOrigin: true
        });
      }
      if (base.historyEpoch !== input.historyEpoch) return { kind: "noop", result: null };
      let nextCount = Math.max(0, Math.min(base.messages.length, Math.round(input.summarizedCount)));
      const nextUpToId = input.summarizedUpToMessageId?.trim() || "";
      if (nextUpToId) {
        const idx = base.messages.findIndex((m) => m.id === nextUpToId);
        if (idx >= 0 && idx + 1 === input.summarizedCount) {
          nextCount = idx + 1;
        } else {
          return { kind: "noop", result: null };
        }
      } else {
        return { kind: "noop", result: null };
      }

      // Do not regress an already further-advanced summary.
      if ((base.summarizedCount ?? 0) > nextCount && base.rollingSummary) {
        return { kind: "noop", result: base };
      }

      const nextSession: PwaChatSession = {
        ...base,
        schemaVersion: 2,
        revision: base.revision + 1,
        rollingSummary: cleanSummary,
        rollingSummaryUpdatedAt: nowIso,
        summarizedCount: nextCount,
        ...(nextUpToId ? { summarizedUpToMessageId: nextUpToId } : {})
      };
      return {
        kind: "write",
        body: JSON.stringify(nextSession, null, 2) + "\n",
        result: nextSession
      };
    },
    { contentType: "application/json; charset=utf-8" }
  );

  if (!updated) return null;

  await syncSessionIndexEntry(bucket, rawPrefix, input.personaId, updated);

  return updated;
}

export async function deleteSession(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  sessionId: string
): Promise<{ deleted: boolean }> {
  if (!isValidId(personaId)) throw new VaultError("无效的人设 ID", 400);
  if (!isValidId(sessionId)) throw new VaultError("无效的会话 ID", 400);

  const objKey = sessionObjectKey(rawPrefix, personaId, sessionId);
  const existed = await retireSession(bucket, objKey);

  const idxKey = sessionIndexKey(rawPrefix, personaId);
  const idxHead = await bucket.head(idxKey);
  let latestActive: PwaSessionIndexEntry | null = null;
  if (idxHead) {
    latestActive = await casWriteObject<PwaSessionIndexEntry | null>(
      bucket,
      idxKey,
      (currentText) => {
        const index = parseSessionIndex(currentText, personaId);
        const filtered = index.sessions.filter((s) => s.id !== sessionId);
        const nextIndex: PwaSessionIndex = {
          schemaVersion: 1,
          personaId,
          updatedAt: new Date(Math.max(Date.now(), (Date.parse(index.updatedAt) || 0) + 1)).toISOString(),
          sessions: filtered
        };
        return {
          body: JSON.stringify(nextIndex, null, 2) + "\n",
          result: filtered.find((s) => !s.archived) ?? null
        };
      },
      { contentType: "application/json; charset=utf-8" }
    );
  }
  await patchPersonaOverviewSession(bucket, rawPrefix, personaId, latestActive);
  return { deleted: existed };
}

// ---------------------------------------------------------------------------
// Outfit / Wardrobe state (<prefix>/personas/<personaId>/outfit.json)
// ---------------------------------------------------------------------------

const OUTFIT_THEME_PRESETS = new Set([
  "ethereal",
  "studio",
  "editorial",
  "neon",
  "hydrogen",
  "carbon"
]);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export interface PersonaOutfit {
  schemaVersion: 1;
  personaId: string;
  outfitAssetId: string;
  label: string;
  description?: string;
  tags?: string[];
  themePresetId?: string;
  accent?: string;
  secondary?: string;
  wallpaperAssetId?: string;
  updatedAt: string;
  updatedByDevice: string;
}

export interface SaveOutfitInput {
  personaId: string;
  deviceId: string;
  outfitAssetId: string;
  label?: string;
  description?: string;
  tags?: unknown;
  themePresetId?: string;
  accent?: string;
  secondary?: string;
  wallpaperAssetId?: string;
}

function outfitKey(rawPrefix: string | undefined, personaId: string): string {
  return joinKey(normalizePrefix(rawPrefix), "personas", personaId, "outfit.json");
}

function cleanHexColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : undefined;
}

function normalizeOutfit(personaId: string, raw: unknown): PersonaOutfit | null {
  if (!isRecord(raw)) return null;
  const outfitAssetId =
    typeof raw.outfitAssetId === "string" && isValidId(raw.outfitAssetId.trim())
      ? raw.outfitAssetId.trim()
      : "";
  const label = typeof raw.label === "string" ? raw.label.trim().slice(0, 160) : "";
  if (!outfitAssetId || !label) return null;
  const description =
    typeof raw.description === "string" && raw.description.trim()
      ? raw.description.trim().slice(0, 600)
      : undefined;
  const tags = cleanStringList(raw.tags, 12, 40);
  const presetRaw = typeof raw.themePresetId === "string" ? raw.themePresetId.trim().toLowerCase() : "";
  const themePresetId = OUTFIT_THEME_PRESETS.has(presetRaw) ? presetRaw : undefined;
  const accent = cleanHexColor(raw.accent);
  const secondary = cleanHexColor(raw.secondary);
  const wallpaperAssetId =
    typeof raw.wallpaperAssetId === "string" && isValidId(raw.wallpaperAssetId.trim())
      ? raw.wallpaperAssetId.trim()
      : undefined;

  return {
    schemaVersion: 1,
    personaId,
    outfitAssetId,
    label,
    ...(description ? { description } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(themePresetId ? { themePresetId } : {}),
    ...(accent ? { accent } : {}),
    ...(secondary ? { secondary } : {}),
    ...(wallpaperAssetId ? { wallpaperAssetId } : {}),
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : "",
    updatedByDevice:
      typeof raw.updatedByDevice === "string" && raw.updatedByDevice
        ? raw.updatedByDevice
        : "mobile-pwa"
  };
}

export async function readOutfit(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string
): Promise<PersonaOutfit | null> {
  if (!isValidId(personaId)) return null;
  const obj = await bucket.get(outfitKey(rawPrefix, personaId));
  if (!obj) return null;
  try {
    return normalizeOutfit(personaId, await obj.json());
  } catch {
    return null;
  }
}

export async function saveOutfit(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: SaveOutfitInput
): Promise<PersonaOutfit> {
  if (!isValidId(input.personaId)) throw new VaultError("无效的人设 ID", 400);
  if (!isValidId(input.deviceId)) throw new VaultError("无效的设备 ID", 400);
  const outfitAssetId = (input.outfitAssetId || "").trim();
  if (!outfitAssetId || !isValidId(outfitAssetId)) {
    throw new VaultError("无效的装扮资源 ID", 400);
  }
  const vault = await loadPersonaVault(bucket, rawPrefix, input.personaId, { includeArchived: true });
  if (!vault) throw new VaultError("R2 金库中尚未找到该人设", 404);
  const asset = vault.assets.find((a) => a.id === outfitAssetId);
  if (!asset) throw new VaultError("指定的装扮立绘不存在", 404);
  if (asset.archived) throw new VaultError("已归档的资源不能设为当前装扮", 409);

  const label =
    (input.label || "").trim().slice(0, 160) ||
    asset.summary.trim().slice(0, 80) ||
    asset.filename.replace(/\.[^.]+$/, "").slice(0, 80) ||
    "当前装扮";
  const description = (input.description ?? asset.summary ?? "").trim().slice(0, 600);
  const tags =
    input.tags !== undefined ? parseTagsInput(input.tags, 12) : cleanStringList(asset.tags, 12, 40);
  const presetRaw = (input.themePresetId || "").trim().toLowerCase();
  const themePresetId = OUTFIT_THEME_PRESETS.has(presetRaw) ? presetRaw : undefined;
  const accent = cleanHexColor(input.accent);
  const secondary = cleanHexColor(input.secondary);
  const wallpaperRaw = (input.wallpaperAssetId ?? outfitAssetId).trim();
  const wallpaperAssetId = wallpaperRaw && isValidId(wallpaperRaw) ? wallpaperRaw : undefined;

  const outfit: PersonaOutfit = {
    schemaVersion: 1,
    personaId: input.personaId,
    outfitAssetId,
    label,
    ...(description ? { description } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(themePresetId ? { themePresetId } : {}),
    ...(accent ? { accent } : {}),
    ...(secondary ? { secondary } : {}),
    ...(wallpaperAssetId ? { wallpaperAssetId } : {}),
    updatedAt: new Date().toISOString(),
    updatedByDevice: input.deviceId
  };

  await bucket.put(outfitKey(rawPrefix, input.personaId), JSON.stringify(outfit, null, 2) + "\n", {
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });
  await invalidatePersonaOverview(bucket, rawPrefix, input.personaId);
  return outfit;
}

export async function clearOutfit(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string
): Promise<boolean> {
  if (!isValidId(personaId)) throw new VaultError("无效的人设 ID", 400);
  const key = outfitKey(rawPrefix, personaId);
  const existed = Boolean(await bucket.head(key));
  await bucket.delete(key);
  await invalidatePersonaOverview(bucket, rawPrefix, personaId);
  return existed;
}

// ---------------------------------------------------------------------------
// Daily status / lightweight schedule (<prefix>/personas/<personaId>/daily-status.json)
// ---------------------------------------------------------------------------

export type DailyStatusSlotKey = "morning" | "afternoon" | "evening" | "night";

export interface PersonaDailyStatusSlots {
  morning: string;
  afternoon: string;
  evening: string;
  night: string;
}

export interface PersonaDailyStatus {
  schemaVersion: 1;
  personaId: string;
  date: string;
  timezoneOffsetMinutes: number;
  slots: PersonaDailyStatusSlots;
  generatedAt: string;
  source: "llm" | "fallback";
  endpointId?: string;
  model?: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function dailyStatusKey(rawPrefix: string | undefined, personaId: string): string {
  return joinKey(normalizePrefix(rawPrefix), "personas", personaId, "daily-status.json");
}

export function clampTimezoneOffsetMinutes(value: unknown, fallback = 480): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(-720, Math.min(840, Math.round(num)));
}

/** Calendar date YYYY-MM-DD at the given UTC offset (default +480 = UTC+8). */
export function formatDateAtOffset(nowMs = Date.now(), offsetMinutes = 480): string {
  const shifted = new Date(nowMs + offsetMinutes * 60_000);
  const yyyy = shifted.getUTCFullYear();
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(shifted.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** Current day slot key for the given UTC offset (default UTC+8). */
export function resolveDailySlotKey(nowMs = Date.now(), offsetMinutes = 480): DailyStatusSlotKey {
  const shifted = new Date(nowMs + offsetMinutes * 60_000);
  const hour = shifted.getUTCHours();
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  if (hour >= 18 && hour < 23) return "evening";
  return "night";
}

export const DAILY_SLOT_LABELS: Record<DailyStatusSlotKey, string> = {
  morning: "上午",
  afternoon: "午后",
  evening: "夜晚",
  night: "深夜"
};

function normalizeDailyStatus(personaId: string, raw: unknown): PersonaDailyStatus | null {
  if (!isRecord(raw)) return null;
  const date = typeof raw.date === "string" && ISO_DATE_RE.test(raw.date.trim()) ? raw.date.trim() : "";
  if (!date || !isRecord(raw.slots)) return null;
  const morning = typeof raw.slots.morning === "string" ? raw.slots.morning.trim().slice(0, 120) : "";
  const afternoon =
    typeof raw.slots.afternoon === "string" ? raw.slots.afternoon.trim().slice(0, 120) : "";
  const evening = typeof raw.slots.evening === "string" ? raw.slots.evening.trim().slice(0, 120) : "";
  const night = typeof raw.slots.night === "string" ? raw.slots.night.trim().slice(0, 120) : "";
  if (!morning || !afternoon || !evening || !night) return null;

  return {
    schemaVersion: 1,
    personaId,
    date,
    timezoneOffsetMinutes: clampTimezoneOffsetMinutes(raw.timezoneOffsetMinutes, 480),
    slots: { morning, afternoon, evening, night },
    generatedAt:
      typeof raw.generatedAt === "string" && raw.generatedAt
        ? raw.generatedAt
        : new Date().toISOString(),
    source: raw.source === "llm" ? "llm" : "fallback",
    ...(typeof raw.endpointId === "string" && raw.endpointId ? { endpointId: raw.endpointId } : {}),
    ...(typeof raw.model === "string" && raw.model ? { model: raw.model } : {})
  };
}

export async function readDailyStatus(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string
): Promise<PersonaDailyStatus | null> {
  if (!isValidId(personaId)) return null;
  const obj = await bucket.get(dailyStatusKey(rawPrefix, personaId));
  if (!obj) return null;
  try {
    return normalizeDailyStatus(personaId, await obj.json());
  } catch {
    return null;
  }
}

export async function saveDailyStatus(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  status: PersonaDailyStatus
): Promise<PersonaDailyStatus> {
  if (!isValidId(status.personaId)) throw new VaultError("无效的人设 ID", 400);
  const normalized = normalizeDailyStatus(status.personaId, status);
  if (!normalized) throw new VaultError("每日状态格式无效", 400);
  await bucket.put(
    dailyStatusKey(rawPrefix, status.personaId),
    JSON.stringify(normalized, null, 2) + "\n",
    { httpMetadata: { contentType: "application/json; charset=utf-8" } }
  );
  await patchPersonaOverviewDailyStatus(bucket, rawPrefix, status.personaId, normalized);
  return normalized;
}

// ---------------------------------------------------------------------------
// Gallery Categories & Sticker Moods (<prefix>/personas/<personaId>/gallery-categories.json)
// ---------------------------------------------------------------------------

export const BUILTIN_GALLERY_CATEGORY_IDS = ["all", "wardrobe", "stickers"] as const;
const BUILTIN_GALLERY_CATEGORY_SET = new Set<string>(BUILTIN_GALLERY_CATEGORY_IDS);
export const MAX_CUSTOM_GALLERY_CATEGORIES = 30;
export const MAX_STICKER_MOODS = 40;
export const DEFAULT_STICKER_MOODS = [
  "开心",
  "傲娇",
  "贴贴",
  "晚安",
  "吃醋",
  "害羞",
  "生气",
  "委屈"
] as const;

export interface GalleryCategory {
  id: string;
  name: string;
  icon?: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PersonaGalleryConfig {
  schemaVersion: 1;
  personaId: string;
  categories: GalleryCategory[];
  stickerMoods: string[];
  updatedAt: string;
  updatedByDevice: string;
}

export interface SaveGalleryConfigInput {
  personaId: string;
  deviceId: string;
  categories?: unknown;
  stickerMoods?: unknown;
}

export function cleanAssetCategory(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "all") return undefined;
  if (trimmed === "wardrobe" || trimmed === "stickers") return trimmed;
  if (isValidId(trimmed) && trimmed.length <= 80) return trimmed;
  return undefined;
}

function galleryConfigKey(rawPrefix: string | undefined, personaId: string): string {
  return joinKey(normalizePrefix(rawPrefix), "personas", personaId, "gallery-categories.json");
}

function createDefaultGalleryConfig(personaId: string): PersonaGalleryConfig {
  return {
    schemaVersion: 1,
    personaId,
    categories: [],
    stickerMoods: [...DEFAULT_STICKER_MOODS],
    updatedAt: "",
    updatedByDevice: ""
  };
}

function normalizeGalleryCategories(raw: unknown, nowIso: string): GalleryCategory[] {
  if (!Array.isArray(raw)) return [];
  const out: GalleryCategory[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 32) : "";
    if (!name) continue;
    const lowerName = name.toLowerCase();
    if (seenNames.has(lowerName)) continue;

    let id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id || BUILTIN_GALLERY_CATEGORY_SET.has(id.toLowerCase()) || !isValidId(id) || id.length > 80) {
      id = `cat-${createUlid().toLowerCase()}`;
    }
    if (seenIds.has(id)) continue;

    const icon = typeof item.icon === "string" ? item.icon.trim().slice(0, 12) : "";
    const description =
      typeof item.description === "string" ? item.description.trim().slice(0, 120) : "";
    const createdAt =
      typeof item.createdAt === "string" && item.createdAt.trim() ? item.createdAt.trim() : nowIso;
    const updatedAt =
      typeof item.updatedAt === "string" && item.updatedAt.trim() ? item.updatedAt.trim() : nowIso;

    seenIds.add(id);
    seenNames.add(lowerName);
    out.push({
      id,
      name,
      ...(icon ? { icon } : {}),
      ...(description ? { description } : {}),
      createdAt,
      updatedAt
    });
    if (out.length >= MAX_CUSTOM_GALLERY_CATEGORIES) break;
  }
  return out;
}

function normalizeGalleryConfig(personaId: string, raw: unknown): PersonaGalleryConfig {
  const fallback = createDefaultGalleryConfig(personaId);
  if (!isRecord(raw)) return fallback;
  const nowIso = new Date().toISOString();
  const categories = normalizeGalleryCategories(raw.categories, nowIso);
  const rawMoods = Array.isArray(raw.stickerMoods)
    ? cleanStringList(raw.stickerMoods, MAX_STICKER_MOODS, 24)
    : [...DEFAULT_STICKER_MOODS];
  return {
    schemaVersion: 1,
    personaId,
    categories,
    stickerMoods: rawMoods.length > 0 ? rawMoods : [...DEFAULT_STICKER_MOODS],
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    updatedByDevice: typeof raw.updatedByDevice === "string" ? raw.updatedByDevice : ""
  };
}

export async function readGalleryConfig(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string
): Promise<PersonaGalleryConfig> {
  if (!isValidId(personaId)) return createDefaultGalleryConfig(personaId || "default");
  const obj = await bucket.get(galleryConfigKey(rawPrefix, personaId));
  if (!obj) return createDefaultGalleryConfig(personaId);
  try {
    return normalizeGalleryConfig(personaId, await obj.json());
  } catch {
    return createDefaultGalleryConfig(personaId);
  }
}

export async function saveGalleryConfig(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: SaveGalleryConfigInput
): Promise<PersonaGalleryConfig> {
  if (!isValidId(input.personaId)) throw new VaultError("无效的人设 ID", 400);
  if (!isValidId(input.deviceId)) throw new VaultError("无效的设备 ID", 400);
  const persona = await loadPersonaCard(bucket, rawPrefix, input.personaId);
  if (!persona) throw new VaultError("R2 金库中尚未找到该人设", 404);

  const key = galleryConfigKey(rawPrefix, input.personaId);
  return casWriteObject(
    bucket,
    key,
    (currentText) => {
      const nowIso = new Date().toISOString();
      let current = createDefaultGalleryConfig(input.personaId);
      if (currentText) {
        try {
          current = normalizeGalleryConfig(input.personaId, JSON.parse(currentText));
        } catch {
          current = createDefaultGalleryConfig(input.personaId);
        }
      }

      const nextCategories =
        input.categories !== undefined
          ? normalizeGalleryCategories(input.categories, nowIso).map((cat) => {
              const prev = current.categories.find((c) => c.id === cat.id);
              return prev ? { ...cat, createdAt: prev.createdAt, updatedAt: nowIso } : { ...cat, updatedAt: nowIso };
            })
          : current.categories;

      const nextMoods =
        input.stickerMoods !== undefined
          ? cleanStringList(input.stickerMoods, MAX_STICKER_MOODS, 24)
          : current.stickerMoods;

      const next: PersonaGalleryConfig = {
        schemaVersion: 1,
        personaId: input.personaId,
        categories: nextCategories,
        stickerMoods: nextMoods.length > 0 ? nextMoods : [...DEFAULT_STICKER_MOODS],
        updatedAt: nowIso,
        updatedByDevice: input.deviceId
      };
      return {
        body: JSON.stringify(next, null, 2) + "\n",
        result: next
      };
    },
    { contentType: "application/json; charset=utf-8" }
  );
}

// ---------------------------------------------------------------------------
// Per-Persona Directed Relationship Graph (personas/<personaId>/social-links.json)
// Strictly isolated inside each persona's vault; directional subjective view.
// ---------------------------------------------------------------------------

export const MAX_PERSONA_SOCIAL_LINKS = 40;

export type PersonaSocialLink = PersonaSocialLinkV2;
export type PersonaSocialGraph = PersonaSocialGraphV2;
export interface SocialMutation {
  op: "upsert" | "delete" | "lock" | "unlock";
  mutationId: string;
  targetPersonaId: string;
  baseRevision: number;
  link?: Partial<PersonaSocialLink>;
}

export interface PersonaSocialLinkV2 {
  locked: boolean;
  source: "manual" | "group-ai" | "import";
  revision: number;
  updatedByDevice: string;
  deleted?: boolean;
  lastMutationId?: string;
  targetPersonaId: string;
  relationLabel: string;
  callsign?: string;
  attitude: string;
  familiarity: number; // 0-100
  updatedAt: string;
}

export interface PersonaSocialGraphV2 {
  schemaVersion: 2;
  revision: number;
  personaId: string;
  links: PersonaSocialLink[];
  updatedAt: string;
  updatedByDevice: string;
}

export interface SaveSocialGraphInput {
  personaId: string;
  deviceId: string;
  links?: unknown;
  mutations?: SocialMutation[];
}

function socialGraphKey(rawPrefix: string | undefined, personaId: string): string {
  return joinKey(normalizePrefix(rawPrefix), "personas", personaId, "social-links.json");
}

function createDefaultSocialGraph(personaId: string): PersonaSocialGraph {
  return {
    schemaVersion: 2, revision: 0,
    personaId,
    links: [],
    updatedAt: "",
    updatedByDevice: ""
  };
}

function normalizeSocialLinks(
  ownerPersonaId: string,
  raw: unknown,
  nowIso: string
): PersonaSocialLink[] {
  if (!Array.isArray(raw)) return [];
  const out: PersonaSocialLink[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const targetPersonaId =
      typeof item.targetPersonaId === "string" ? item.targetPersonaId.trim() : "";
    if (!targetPersonaId || targetPersonaId === ownerPersonaId || !isValidId(targetPersonaId)) {
      continue;
    }
    if (seen.has(targetPersonaId)) continue;
    seen.add(targetPersonaId);
    const relationLabel =
      typeof item.relationLabel === "string" && item.relationLabel.trim()
        ? item.relationLabel.trim().slice(0, 40)
        : "认识的伙伴";
    const callsign =
      typeof item.callsign === "string" && item.callsign.trim()
        ? item.callsign.trim().slice(0, 32)
        : undefined;
    const attitude =
      typeof item.attitude === "string" ? item.attitude.trim().slice(0, 280) : "";
    const rawFam = typeof item.familiarity === "number" ? item.familiarity : Number(item.familiarity);
    const familiarity = Number.isFinite(rawFam)
      ? Math.max(0, Math.min(100, Math.round(rawFam)))
      : 50;
    const updatedAt =
      typeof item.updatedAt === "string" && item.updatedAt.trim() ? item.updatedAt.trim() : nowIso;
    out.push({
      targetPersonaId,
      relationLabel,
      ...(callsign ? { callsign } : {}),
      attitude,
      familiarity,
      locked: typeof item.locked === "boolean" ? item.locked : item.source !== "group-ai",
      source: item.source === "manual" || item.source === "group-ai" ? item.source : "import",
      revision: Number.isSafeInteger(item.revision) ? Number(item.revision) : 0,
      updatedByDevice: typeof item.updatedByDevice === "string" ? item.updatedByDevice : "",
      ...(item.deleted === true ? { deleted: true } : {}),
      ...(typeof item.lastMutationId === "string" ? { lastMutationId: item.lastMutationId } : {}),
      updatedAt
    });
  }
  return out;
}

function normalizeSocialGraph(personaId: string, raw: unknown): PersonaSocialGraph {
  if (!isRecord(raw)) return createDefaultSocialGraph(personaId);
  const nowIso = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
  return {
    schemaVersion: 2, revision: Number(raw.revision) || 0,
    personaId,
    links: normalizeSocialLinks(personaId, raw.links, nowIso),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    updatedByDevice: typeof raw.updatedByDevice === "string" ? raw.updatedByDevice : ""
  };
}

export async function readSocialGraph(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  includeDeleted = false
): Promise<PersonaSocialGraph> {
  if (!isValidId(personaId)) return createDefaultSocialGraph(personaId || "default");
  const obj = await bucket.get(socialGraphKey(rawPrefix, personaId));
  if (!obj) return createDefaultSocialGraph(personaId);
  try {
    const graph = normalizeSocialGraph(personaId, await obj.json());
    if (!includeDeleted) graph.links = graph.links.filter(l => !l.deleted);
    return graph;
  } catch {
    return createDefaultSocialGraph(personaId);
  }
}

export async function saveSocialGraph(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: SaveSocialGraphInput,
  aiGuard?: () => Promise<boolean>
): Promise<PersonaSocialGraph> {
  if (!isValidId(input.personaId)) throw new VaultError("无效的人设 ID", 400);
  if (!isValidId(input.deviceId)) throw new VaultError("无效的设备 ID", 400);
  const persona = await loadPersonaCard(bucket, rawPrefix, input.personaId);
  if (!persona) throw new VaultError("R2 金库中尚未找到该人设", 404);

  const key = socialGraphKey(rawPrefix, input.personaId);
  const mutations = input.mutations ?? normalizeSocialLinks(input.personaId, input.links, "").map(link => ({
    op: "upsert" as const, targetPersonaId: link.targetPersonaId, link,
    mutationId: createUlid(), baseRevision: link.revision
  }));
  if (!Array.isArray(mutations) || !mutations.length || mutations.length > MAX_PERSONA_SOCIAL_LINKS) {
    throw new VaultError("请提交逐边变更", 400);
  }
  const graph = await casWriteObject<PersonaSocialGraph>(bucket, key, async text => {
    let raw: unknown;
    try { raw = text === null ? createDefaultSocialGraph(input.personaId) : JSON.parse(text); }
    catch { throw new VaultError("关系图损坏，已停止写入", 500); }
    const current = normalizeSocialGraph(input.personaId, raw);
    if (!isRecord(raw) || raw.personaId !== input.personaId || !Array.isArray(raw.links) || current.links.length !== raw.links.length) {
      throw new VaultError("关系图格式异常，已停止写入", 500);
    }
    const edges = new Map(current.links.map(l => [l.targetPersonaId, l]));
    const updatedAt = new Date().toISOString();
    let changed = false;
    for (const m of mutations) {
      if (!m || typeof m.targetPersonaId !== "string" || !isValidId(m.targetPersonaId) || m.targetPersonaId === input.personaId ||
          typeof m.mutationId !== "string" || !m.mutationId.trim() || m.mutationId.length > 160 ||
          !Number.isSafeInteger(m.baseRevision) || m.baseRevision < 0 || !["upsert","delete","lock","unlock"].includes(m.op)) {
        throw new VaultError("关系变更参数无效", 400);
      }
      const prev = edges.get(m.targetPersonaId);
      if (prev?.lastMutationId === m.mutationId) continue;
      const revision = prev?.revision ?? 0;
      if (aiGuard && (prev?.locked || prev?.deleted || m.op !== "upsert" || revision !== m.baseRevision)) continue;
      if ((revision !== m.baseRevision && !(prev?.source === "group-ai" && !prev.locked && revision > m.baseRevision)) ||
          ((m.op === "lock" || m.op === "unlock") && (!prev || prev.deleted))) {
        const err = new VaultError("关系版本冲突，请刷新后核对", 409, "SOCIAL_CONFLICT");
        err.conflict = { current: prev, requested: m };
        throw err;
      }
      const [edge] = normalizeSocialLinks(input.personaId, [{
        ...prev, ...(m.op === "upsert" ? m.link : {}), targetPersonaId: m.targetPersonaId,
        locked: !aiGuard && m.op !== "unlock", deleted: m.op === "delete",
        source: aiGuard ? "group-ai" : "manual", revision: revision + 1,
        updatedAt, updatedByDevice: input.deviceId, lastMutationId: m.mutationId
      }], updatedAt);
      edges.set(m.targetPersonaId, edge);
      changed = true;
    }
    if (!changed || (aiGuard && !await aiGuard())) return { kind: "noop", result: current };
    const next = { ...current, revision: current.revision + 1, links: [...edges.values()], updatedAt, updatedByDevice: input.deviceId };
    return { kind: "write", body: JSON.stringify(next), result: next };
  }, { contentType: "application/json", maxRetries: 24 });
  const activeLinks = graph.links.filter(l => !l.deleted);
  await patchPersonaOverviewSocialCount(bucket, rawPrefix, input.personaId, activeLinks.length, graph.revision);
  return { ...graph, links: activeLinks };
}

// ---------------------------------------------------------------------------
// Low-level overview projection invalidation & incremental patch helpers
// ---------------------------------------------------------------------------

export function personaOverviewKey(rawPrefix: string | undefined, personaId: string): string {
  return joinKey(normalizePrefix(rawPrefix), PWA_PROJECTIONS_PREFIX, personaId, "overview.json");
}

export async function invalidatePersonaOverview(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string
): Promise<void> {
  if (!isValidId(personaId)) return;
  try {
    await bucket.delete(personaOverviewKey(rawPrefix, personaId));
  } catch {
    // A delete-only permission failure must not leave a valid stale cache.
    await bucket.put(personaOverviewKey(rawPrefix, personaId),
      JSON.stringify({ invalidated: crypto.randomUUID() })).catch(() => undefined);
  }
}

// Never carry unknown legacy fields or chat previews across an incremental write.
const overviewFields = new Set([
  "schemaVersion", "personaId", "generatedAt", "profileVersion", "sourceRevision",
  "avatarAssetId", "avatarSha256", "outfitAssetId", "outfitSha256",
  "socialLinksCount", "socialRevision", "sessionIndexAt", "latestSessionId", "latestSessionAt",
  "activeMemoryCount", "activeAssetCount", "dailyGeneratedAt", "dailyStatusDate", "dailyStatusSlots"
]);

async function patchExistingOverview(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  mutate: (current: Record<string, unknown>) => Record<string, unknown> | null
): Promise<void> {
  if (!isValidId(personaId)) return;
  const key = personaOverviewKey(rawPrefix, personaId);
  try {
    await casWriteObject<void>(
      bucket,
      key,
      (currentText) => {
        if (!currentText) return { kind: "noop", result: undefined };
        let parsed: unknown;
        try {
          parsed = JSON.parse(currentText);
        } catch {
          return { kind: "noop", result: undefined };
        }
        if (isRecord(parsed) && parsed.rebuilding) return {
          kind: "write", body: JSON.stringify({ rebuilding: crypto.randomUUID() }), result: undefined
        };
        if (!isRecord(parsed) || parsed.schemaVersion !== 1 || parsed.personaId !== personaId) {
          return { kind: "noop", result: undefined };
        }
        for (const field of Object.keys(parsed)) {
          if (!overviewFields.has(field)) delete parsed[field];
        }
        const next = mutate(parsed);
        if (!next) return { kind: "noop", result: undefined };
        return {
          kind: "write",
          body: JSON.stringify(next, null, 2) + "\n",
          result: undefined
        };
      },
      { contentType: "application/json; charset=utf-8", maxRetries: 4 }
    );
  } catch {
    await bucket.delete(key).catch(() => undefined);
  }
}

export async function patchPersonaOverviewSession(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  latest: PwaSessionIndexEntry | null
): Promise<void> {
  const authoritative = await listSessions(bucket, rawPrefix, personaId).catch(() => null);
  if (!authoritative) return invalidatePersonaOverview(bucket, rawPrefix, personaId);
  latest = authoritative.sessions[0] ?? null;
  await patchExistingOverview(bucket, rawPrefix, personaId, (current) => {
    if (String(current.sessionIndexAt ?? "") > authoritative.updatedAt ||
        (!current.sessionIndexAt && latest && Number(current.latestSessionAt ?? 0) > latest.updatedAt)) return null;
    const next: Record<string, unknown> = {
      ...current,
      sessionIndexAt: authoritative.updatedAt, generatedAt: new Date().toISOString()
    };
    if (latest) {
      next.latestSessionId = latest.id;
      next.latestSessionAt = latest.updatedAt;
    } else {
      delete next.latestSessionId;
      delete next.latestSessionTitle;
      delete next.latestSessionAt;
      delete next.latestSessionPreview;
    }
    return next;
  });
}

export async function patchPersonaOverviewDailyStatus(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  dailyStatus: PersonaDailyStatus
): Promise<void> {
  await patchExistingOverview(bucket, rawPrefix, personaId, (current) =>
    String(current.dailyGeneratedAt ?? "") > dailyStatus.generatedAt ? null : ({
    dailyGeneratedAt: dailyStatus.generatedAt,
    ...current,
    generatedAt: new Date().toISOString(),
    dailyStatusDate: dailyStatus.date,
    dailyStatusSlots: dailyStatus.slots
  }));
}

export async function patchPersonaOverviewSocialCount(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  socialLinksCount: number,
  socialRevision: number
): Promise<void> {
  await patchExistingOverview(bucket, rawPrefix, personaId, (current) =>
    Number(current.socialRevision ?? 0) > socialRevision ? null : ({
    ...current,
    generatedAt: new Date().toISOString(),
    socialLinksCount,
    socialRevision
  }));
}
