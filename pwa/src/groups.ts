/**
 * CloudSoul PWA Multi-Persona Group Chat Storage, Social Hub Overview,
 * and Group -> Private Memory Bridge (unidirectional digest).
 *
 * R2 layout (strictly isolated from per-persona private vaults):
 * - `<prefix>/pwa/groups/index.json`
 * - `<prefix>/pwa/groups/<groupId>/session.json`
 */

import { normalizePrefix } from "./config.ts";
import {
  DAILY_SLOT_LABELS,
  VaultError,
  casWriteObject,
  createUlid,
  formatDateAtOffset,
  isValidId,
  joinKey,
  listPersonas,
  listSessions,
  loadPersonaVault,
  readDailyStatus,
  readOutfit,
  readSocialGraph,
  resolveDailySlotKey,
  type PersonaCard,
  type PwaSessionImageRef,
  type PwaSessionStickerRef
} from "./vault.ts";

export const PWA_GROUPS_PREFIX = "pwa/groups";
export const MAX_GROUPS = 24;
export const MAX_GROUP_MEMBERS = 8;
export const MAX_GROUP_MESSAGES = 400;
export const GROUP_DIGEST_WINDOW_MS = 72 * 60 * 60 * 1000;

export interface PwaGroupMessageQuote {
  id?: string;
  speakerName?: string;
  excerpt: string;
}

export interface PwaGroupAutoMemoryRef {
  id: string;
  title: string;
  mood?: string;
  tags?: string[];
}

export interface PwaGroupMessage {
  id: string;
  role: "user" | "assistant";
  speakerPersonaId?: string;
  speakerName?: string;
  content: string;
  ts: number;
  images?: PwaSessionImageRef[];
  stickers?: PwaSessionStickerRef[];
  quote?: PwaGroupMessageQuote;
  autoMemories?: PwaGroupAutoMemoryRef[];
}

export interface PwaGroupSummary {
  id: string;
  name: string;
  description: string;
  scenePrompt: string;
  avatarSha256?: string;
  avatarMimeType?: string;
  memberPersonaIds: string[];
  maxSpeakersPerTurn: number; // 1..3
  syncToDm: boolean;
  pinned: boolean;
  messageCount: number;
  lastSpeakerId?: string;
  lastSpeakerName?: string;
  lastPreview: string;
  createdAt: number;
  updatedAt: number;
}

export interface PwaGroupIndex {
  schemaVersion: 1;
  updatedAt: number;
  groups: PwaGroupSummary[];
}

export interface PwaGroupSession extends PwaGroupSummary {
  rollingSummary?: string;
  summarizedCount?: number;
  summarizedUpToMessageId?: string;
  lastSocialAnalyzedCount?: number;
  messages: PwaGroupMessage[];
}

export interface RecentGroupDigest {
  groupId: string;
  groupName: string;
  updatedAt: number;
  summaryText: string;
}

export interface SocialHubFriendItem {
  id: string;
  name: string;
  displayName: string;
  description: string;
  avatarAssetId?: string;
  avatarSha256?: string;
  relationship?: PersonaCard["relationship"];
  tags: string[];
  dailyStatusText?: string;
  dailyStatusSlotLabel?: string;
  lastSessionId?: string;
  lastSessionTitle?: string;
  lastPreview?: string;
  lastUpdatedAt: number;
  socialLinksCount: number;
}

export interface SocialHubOverview {
  friends: SocialHubFriendItem[];
  groups: PwaGroupSummary[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function groupIndexKey(rawPrefix: string | undefined): string {
  return joinKey(normalizePrefix(rawPrefix), PWA_GROUPS_PREFIX, "index.json");
}

function groupSessionKey(rawPrefix: string | undefined, groupId: string): string {
  return joinKey(normalizePrefix(rawPrefix), PWA_GROUPS_PREFIX, groupId, "session.json");
}

function groupAvatarKey(rawPrefix: string | undefined, sha256: string): string {
  return joinKey(normalizePrefix(rawPrefix), PWA_GROUPS_PREFIX, "avatars", sha256.toLowerCase());
}

async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function cleanMemberIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || !isValidId(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_GROUP_MEMBERS) break;
  }
  return out;
}

function clampMaxSpeakers(raw: unknown, fallback = 2): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(3, Math.round(n)));
}

function sanitizeGroupMessage(raw: unknown, fallbackIdx: number): PwaGroupMessage | null {
  if (!isRecord(raw)) return null;
  if (raw.role !== "user" && raw.role !== "assistant") return null;
  const content = typeof raw.content === "string" ? raw.content.trim().slice(0, 12_000) : "";
  const id =
    typeof raw.id === "string" && raw.id.trim()
      ? raw.id.trim().slice(0, 120)
      : `gmsg-${fallbackIdx + 1}`;
  const ts =
    typeof raw.ts === "number" && Number.isFinite(raw.ts) && raw.ts > 0 ? raw.ts : Date.now();
  const speakerPersonaId =
    raw.role === "assistant" && typeof raw.speakerPersonaId === "string" && isValidId(raw.speakerPersonaId.trim())
      ? raw.speakerPersonaId.trim()
      : undefined;
  const speakerName =
    raw.role === "assistant" && typeof raw.speakerName === "string" && raw.speakerName.trim()
      ? raw.speakerName.trim().slice(0, 60)
      : undefined;

  const stickers: PwaSessionStickerRef[] = [];
  if (Array.isArray(raw.stickers)) {
    for (const s of raw.stickers.slice(0, 4)) {
      if (!isRecord(s)) continue;
      const assetId = typeof s.assetId === "string" ? s.assetId.trim().slice(0, 200) : "";
      if (!assetId) continue;
      stickers.push({
        assetId,
        ...(typeof s.sha256 === "string" && /^[a-f0-9]{64}$/i.test(s.sha256.trim())
          ? { sha256: s.sha256.trim().toLowerCase() }
          : {}),
        ...(typeof s.label === "string" && s.label.trim()
          ? { label: s.label.trim().slice(0, 120) }
          : {})
      });
    }
  }

  const images: PwaSessionImageRef[] = [];
  if (Array.isArray(raw.images)) {
    for (const img of raw.images.slice(0, 4)) {
      if (!isRecord(img)) continue;
      images.push({
        ...(typeof img.name === "string" && img.name.trim() ? { name: img.name.trim().slice(0, 180) } : {}),
        ...(typeof img.assetId === "string" && img.assetId.trim()
          ? { assetId: img.assetId.trim().slice(0, 200) }
          : {}),
        ...(typeof img.sha256 === "string" && /^[a-f0-9]{64}$/i.test(img.sha256.trim())
          ? { sha256: img.sha256.trim().toLowerCase() }
          : {}),
        ...(typeof img.summary === "string" && img.summary.trim()
          ? { summary: img.summary.trim().slice(0, 400) }
          : {}),
        ...(img.omitted === true ? { omitted: true } : {})
      });
    }
  }

  let quote: PwaGroupMessageQuote | undefined;
  if (isRecord(raw.quote) && typeof raw.quote.excerpt === "string" && raw.quote.excerpt.trim()) {
    quote = {
      ...(typeof raw.quote.id === "string" && raw.quote.id.trim()
        ? { id: raw.quote.id.trim().slice(0, 120) }
        : {}),
      ...(typeof raw.quote.speakerName === "string" && raw.quote.speakerName.trim()
        ? { speakerName: raw.quote.speakerName.trim().slice(0, 60) }
        : {}),
      excerpt: raw.quote.excerpt.trim().slice(0, 240)
    };
  }

  const autoMemories: PwaGroupAutoMemoryRef[] = [];
  if (Array.isArray(raw.autoMemories)) {
    for (const am of raw.autoMemories.slice(0, 3)) {
      if (!isRecord(am)) continue;
      const mid = typeof am.id === "string" ? am.id.trim().slice(0, 120) : "";
      const title = typeof am.title === "string" ? am.title.trim().slice(0, 200) : "";
      if (!mid || !title) continue;
      autoMemories.push({
        id: mid,
        title,
        ...(typeof am.mood === "string" && am.mood.trim() ? { mood: am.mood.trim().slice(0, 60) } : {}),
        ...(Array.isArray(am.tags)
          ? {
              tags: am.tags
                .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
                .slice(0, 6)
            }
          : {})
      });
    }
  }

  if (!content && images.length === 0 && stickers.length === 0) return null;
  return {
    id,
    role: raw.role,
    ...(speakerPersonaId ? { speakerPersonaId } : {}),
    ...(speakerName ? { speakerName } : {}),
    content,
    ts,
    ...(images.length > 0 ? { images } : {}),
    ...(stickers.length > 0 ? { stickers } : {}),
    ...(quote ? { quote } : {}),
    ...(autoMemories.length > 0 ? { autoMemories } : {})
  };
}

function summarizeGroupSession(session: PwaGroupSession): PwaGroupSummary {
  const last = session.messages[session.messages.length - 1];
  const lastPreview = last
    ? (last.content || (last.stickers?.length ? "[表情包]" : last.images?.length ? "[图片]" : ""))
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 90)
    : session.scenePrompt.slice(0, 70) || "群聊已创建，发句话开场吧";
  return {
    id: session.id,
    name: session.name,
    description: session.description,
    scenePrompt: session.scenePrompt,
    ...(session.avatarSha256 ? { avatarSha256: session.avatarSha256 } : {}),
    ...(session.avatarMimeType ? { avatarMimeType: session.avatarMimeType } : {}),
    memberPersonaIds: session.memberPersonaIds,
    maxSpeakersPerTurn: session.maxSpeakersPerTurn,
    syncToDm: session.syncToDm,
    pinned: session.pinned,
    messageCount: session.messages.length,
    ...(last?.speakerPersonaId ? { lastSpeakerId: last.speakerPersonaId } : {}),
    ...(last?.role === "assistant" && last.speakerName
      ? { lastSpeakerName: last.speakerName }
      : last?.role === "user"
        ? { lastSpeakerName: "我" }
        : {}),
    lastPreview,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt
  };
}

function normalizeGroupSummary(raw: unknown): PwaGroupSummary | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!id || !isValidId(id)) return null;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 60) : "星云群聊";
  const now = Date.now();
  const avatarSha256 =
    typeof raw.avatarSha256 === "string" && /^[a-f0-9]{64}$/i.test(raw.avatarSha256.trim())
      ? raw.avatarSha256.trim().toLowerCase()
      : undefined;
  const avatarMimeType =
    typeof raw.avatarMimeType === "string" && raw.avatarMimeType.trim().startsWith("image/")
      ? raw.avatarMimeType.trim().slice(0, 60)
      : undefined;
  return {
    id,
    name,
    description: typeof raw.description === "string" ? raw.description.trim().slice(0, 240) : "",
    scenePrompt: typeof raw.scenePrompt === "string" ? raw.scenePrompt.trim().slice(0, 600) : "",
    ...(avatarSha256 ? { avatarSha256 } : {}),
    ...(avatarMimeType ? { avatarMimeType } : {}),
    memberPersonaIds: cleanMemberIds(raw.memberPersonaIds),
    maxSpeakersPerTurn: clampMaxSpeakers(raw.maxSpeakersPerTurn, 2),
    syncToDm: raw.syncToDm !== false,
    pinned: raw.pinned === true,
    messageCount: typeof raw.messageCount === "number" && Number.isFinite(raw.messageCount) ? Math.max(0, Math.floor(raw.messageCount)) : 0,
    ...(typeof raw.lastSpeakerId === "string" && raw.lastSpeakerId.trim() ? { lastSpeakerId: raw.lastSpeakerId.trim() } : {}),
    ...(typeof raw.lastSpeakerName === "string" && raw.lastSpeakerName.trim() ? { lastSpeakerName: raw.lastSpeakerName.trim() } : {}),
    lastPreview: typeof raw.lastPreview === "string" ? raw.lastPreview.slice(0, 100) : "",
    createdAt: typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : now
  };
}

function normalizeGroupIndex(raw: unknown): PwaGroupIndex {
  const empty: PwaGroupIndex = { schemaVersion: 1, updatedAt: 0, groups: [] };
  if (!isRecord(raw) || !Array.isArray(raw.groups)) return empty;
  const groups: PwaGroupSummary[] = [];
  const seen = new Set<string>();
  for (const item of raw.groups) {
    const parsed = normalizeGroupSummary(item);
    if (!parsed || seen.has(parsed.id)) continue;
    seen.add(parsed.id);
    groups.push(parsed);
  }
  groups.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  return {
    schemaVersion: 1,
    updatedAt: typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
    groups: groups.slice(0, MAX_GROUPS)
  };
}

function normalizeGroupSession(raw: unknown, fallbackId: string): PwaGroupSession | null {
  if (!isRecord(raw)) return null;
  const summary = normalizeGroupSummary({ ...raw, id: typeof raw.id === "string" ? raw.id : fallbackId });
  if (!summary) return null;
  const rawMessages = Array.isArray(raw.messages) ? raw.messages : [];
  const messages: PwaGroupMessage[] = [];
  for (let i = 0; i < rawMessages.length; i += 1) {
    const msg = sanitizeGroupMessage(rawMessages[i], i);
    if (msg) messages.push(msg);
  }
  const bounded = messages.slice(-MAX_GROUP_MESSAGES);
  const rollingSummary =
    typeof raw.rollingSummary === "string" && raw.rollingSummary.trim()
      ? raw.rollingSummary.trim().slice(0, 2400)
      : undefined;
  const summarizedCount =
    typeof raw.summarizedCount === "number" && Number.isFinite(raw.summarizedCount) && raw.summarizedCount >= 0
      ? Math.floor(raw.summarizedCount)
      : undefined;
  const summarizedUpToMessageId =
    typeof raw.summarizedUpToMessageId === "string" && raw.summarizedUpToMessageId.trim()
      ? raw.summarizedUpToMessageId.trim().slice(0, 120)
      : undefined;
  const lastSocialAnalyzedCount =
    typeof raw.lastSocialAnalyzedCount === "number" &&
    Number.isFinite(raw.lastSocialAnalyzedCount) &&
    raw.lastSocialAnalyzedCount >= 0
      ? Math.floor(raw.lastSocialAnalyzedCount)
      : undefined;

  return {
    ...summary,
    messageCount: bounded.length,
    ...(rollingSummary ? { rollingSummary } : {}),
    ...(summarizedCount !== undefined ? { summarizedCount } : {}),
    ...(summarizedUpToMessageId ? { summarizedUpToMessageId } : {}),
    ...(lastSocialAnalyzedCount !== undefined ? { lastSocialAnalyzedCount } : {}),
    messages: bounded
  };
}

export async function listGroups(
  bucket: R2Bucket,
  rawPrefix: string | undefined
): Promise<PwaGroupIndex> {
  const obj = await bucket.get(groupIndexKey(rawPrefix));
  if (!obj) return { schemaVersion: 1, updatedAt: 0, groups: [] };
  try {
    return normalizeGroupIndex(await obj.json());
  } catch {
    return { schemaVersion: 1, updatedAt: 0, groups: [] };
  }
}

export async function loadGroupSession(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  groupId: string
): Promise<PwaGroupSession | null> {
  if (!isValidId(groupId)) return null;
  const obj = await bucket.get(groupSessionKey(rawPrefix, groupId));
  if (!obj) return null;
  try {
    return normalizeGroupSession(await obj.json(), groupId);
  } catch {
    return null;
  }
}

async function upsertGroupIndexEntry(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  entry: PwaGroupSummary
): Promise<PwaGroupIndex> {
  const key = groupIndexKey(rawPrefix);
  return casWriteObject(
    bucket,
    key,
    (currentText) => {
      let idx: PwaGroupIndex = { schemaVersion: 1, updatedAt: Date.now(), groups: [] };
      if (currentText) {
        try {
          idx = normalizeGroupIndex(JSON.parse(currentText));
        } catch {
          idx = { schemaVersion: 1, updatedAt: Date.now(), groups: [] };
        }
      }
      const nextList = idx.groups.filter((g) => g.id !== entry.id);
      nextList.push(entry);
      nextList.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
      const next: PwaGroupIndex = {
        schemaVersion: 1,
        updatedAt: Date.now(),
        groups: nextList.slice(0, MAX_GROUPS)
      };
      return {
        body: JSON.stringify(next, null, 2) + "\n",
        result: next
      };
    },
    { contentType: "application/json; charset=utf-8" }
  );
}

export async function createGroup(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: {
    name?: string;
    description?: string;
    scenePrompt?: string;
    memberPersonaIds: unknown;
    maxSpeakersPerTurn?: number;
    syncToDm?: boolean;
    pinned?: boolean;
  }
): Promise<PwaGroupSession> {
  const members = cleanMemberIds(input.memberPersonaIds);
  if (members.length < 2) {
    throw new VaultError("创建群聊至少需要选择 2 位人设好友", 400);
  }
  const existingPersonas = await listPersonas(bucket, rawPrefix);
  const validSet = new Set(existingPersonas.map((p) => p.id));
  const verifiedMembers = members.filter((id) => validSet.has(id));
  if (verifiedMembers.length < 2) {
    throw new VaultError("所选成员中至少需要 2 位有效的人设好友", 400);
  }
  const existingIndex = await listGroups(bucket, rawPrefix);
  if (existingIndex.groups.length >= MAX_GROUPS) {
    throw new VaultError(`群聊数量已达上限（${MAX_GROUPS} 个），请先删除不常用的群聊`, 400);
  }

  const now = Date.now();
  const id = `grp-${createUlid(now).toLowerCase()}`;
  const defaultName = verifiedMembers
    .slice(0, 3)
    .map((pid) => existingPersonas.find((p) => p.id === pid)?.displayName || pid)
    .join("、");
  const name =
    typeof input.name === "string" && input.name.trim()
      ? input.name.trim().slice(0, 60)
      : `${defaultName}的星云群`.slice(0, 60);

  const session: PwaGroupSession = {
    id,
    name,
    description: typeof input.description === "string" ? input.description.trim().slice(0, 240) : "",
    scenePrompt: typeof input.scenePrompt === "string" ? input.scenePrompt.trim().slice(0, 600) : "",
    memberPersonaIds: verifiedMembers,
    maxSpeakersPerTurn: clampMaxSpeakers(input.maxSpeakersPerTurn, 2),
    syncToDm: input.syncToDm !== false,
    pinned: input.pinned === true,
    messageCount: 0,
    lastPreview: "",
    createdAt: now,
    updatedAt: now,
    messages: []
  };
  const summary = summarizeGroupSession(session);
  session.lastPreview = summary.lastPreview;

  await bucket.put(groupSessionKey(rawPrefix, id), JSON.stringify(session, null, 2) + "\n", {
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });
  await upsertGroupIndexEntry(bucket, rawPrefix, summary);
  return session;
}

export async function updateGroup(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  groupId: string,
  patch: {
    name?: string;
    description?: string;
    scenePrompt?: string;
    memberPersonaIds?: unknown;
    maxSpeakersPerTurn?: number;
    syncToDm?: boolean;
    pinned?: boolean;
    messages?: unknown;
    clearMessages?: boolean;
  }
): Promise<PwaGroupSession> {
  if (!isValidId(groupId)) throw new VaultError("无效的群聊 ID", 400);
  const existing = await loadGroupSession(bucket, rawPrefix, groupId);
  if (!existing) throw new VaultError("云端未找到该群聊", 404);

  let nextMembers = existing.memberPersonaIds;
  if (patch.memberPersonaIds !== undefined) {
    const cleaned = cleanMemberIds(patch.memberPersonaIds);
    if (cleaned.length < 2) {
      throw new VaultError("群聊至少需要保留 2 位成员", 400);
    }
    const allPersonas = await listPersonas(bucket, rawPrefix);
    const validSet = new Set(allPersonas.map((p) => p.id));
    nextMembers = cleaned.filter((id) => validSet.has(id));
    if (nextMembers.length < 2) {
      throw new VaultError("群聊至少需要保留 2 位有效成员", 400);
    }
  }

  let nextMessages = existing.messages;
  let resetSummary = false;
  if (patch.clearMessages === true) {
    nextMessages = [];
    resetSummary = true;
  } else if (Array.isArray(patch.messages)) {
    const parsed: PwaGroupMessage[] = [];
    for (let i = 0; i < patch.messages.length; i += 1) {
      const m = sanitizeGroupMessage(patch.messages[i], i);
      if (m) parsed.push(m);
    }
    nextMessages = parsed.slice(-MAX_GROUP_MESSAGES);
  }

  const now = Date.now();
  const updated: PwaGroupSession = {
    ...existing,
    name:
      typeof patch.name === "string" && patch.name.trim()
        ? patch.name.trim().slice(0, 60)
        : existing.name,
    description:
      typeof patch.description === "string"
        ? patch.description.trim().slice(0, 240)
        : existing.description,
    scenePrompt:
      typeof patch.scenePrompt === "string"
        ? patch.scenePrompt.trim().slice(0, 600)
        : existing.scenePrompt,
    memberPersonaIds: nextMembers,
    maxSpeakersPerTurn:
      patch.maxSpeakersPerTurn !== undefined
        ? clampMaxSpeakers(patch.maxSpeakersPerTurn, existing.maxSpeakersPerTurn)
        : existing.maxSpeakersPerTurn,
    syncToDm: typeof patch.syncToDm === "boolean" ? patch.syncToDm : existing.syncToDm,
    pinned: typeof patch.pinned === "boolean" ? patch.pinned : existing.pinned,
    messages: nextMessages,
    messageCount: nextMessages.length,
    updatedAt: now,
    ...(resetSummary
      ? { rollingSummary: undefined, summarizedCount: undefined, summarizedUpToMessageId: undefined }
      : {})
  };
  const summary = summarizeGroupSession(updated);
  updated.lastPreview = summary.lastPreview;
  updated.lastSpeakerId = summary.lastSpeakerId;
  updated.lastSpeakerName = summary.lastSpeakerName;

  await bucket.put(groupSessionKey(rawPrefix, groupId), JSON.stringify(updated, null, 2) + "\n", {
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });
  await upsertGroupIndexEntry(bucket, rawPrefix, summary);
  return updated;
}

export async function appendGroupMessages(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  groupId: string,
  newMessages: PwaGroupMessage[]
): Promise<PwaGroupSession> {
  if (!isValidId(groupId)) throw new VaultError("无效的群聊 ID", 400);
  const key = groupSessionKey(rawPrefix, groupId);
  const saved = await casWriteObject(
    bucket,
    key,
    (currentText) => {
      if (!currentText) throw new VaultError("云端未找到该群聊", 404);
      const current = normalizeGroupSession(JSON.parse(currentText), groupId);
      if (!current) throw new VaultError("群聊数据已损坏", 500);
      const existingIds = new Set(current.messages.map((m) => m.id));
      const merged = [...current.messages];
      for (const m of newMessages) {
        if (!existingIds.has(m.id)) {
          existingIds.add(m.id);
          merged.push(m);
        }
      }
      const bounded = merged.slice(-MAX_GROUP_MESSAGES);
      const next: PwaGroupSession = {
        ...current,
        messages: bounded,
        messageCount: bounded.length,
        updatedAt: Date.now()
      };
      const summary = summarizeGroupSession(next);
      next.lastPreview = summary.lastPreview;
      next.lastSpeakerId = summary.lastSpeakerId;
      next.lastSpeakerName = summary.lastSpeakerName;
      return {
        body: JSON.stringify(next, null, 2) + "\n",
        result: next
      };
    },
    { contentType: "application/json; charset=utf-8" }
  );
  await upsertGroupIndexEntry(bucket, rawPrefix, summarizeGroupSession(saved));
  return saved;
}

export async function applyGroupRollingSummary(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: {
    groupId: string;
    rollingSummary: string;
    summarizedCount: number;
    summarizedUpToMessageId?: string;
  }
): Promise<PwaGroupSession | null> {
  if (!isValidId(input.groupId)) return null;
  const key = groupSessionKey(rawPrefix, input.groupId);
  return casWriteObject(
    bucket,
    key,
    (currentText) => {
      if (!currentText) return { body: "", result: null, skipWrite: true } as unknown as {
        body: string;
        result: PwaGroupSession | null;
      };
      const current = normalizeGroupSession(JSON.parse(currentText), input.groupId);
      if (!current) throw new VaultError("群聊数据无效", 500);
      const next: PwaGroupSession = {
        ...current,
        rollingSummary: input.rollingSummary.trim().slice(0, 2400),
        summarizedCount: Math.max(current.summarizedCount || 0, input.summarizedCount),
        ...(input.summarizedUpToMessageId
          ? { summarizedUpToMessageId: input.summarizedUpToMessageId }
          : {})
      };
      return {
        body: JSON.stringify(next, null, 2) + "\n",
        result: next
      };
    },
    { contentType: "application/json; charset=utf-8" }
  );
}

export async function deleteGroup(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  groupId: string
): Promise<{ deleted: boolean }> {
  if (!isValidId(groupId)) throw new VaultError("无效的群聊 ID", 400);
  await bucket.delete(groupSessionKey(rawPrefix, groupId));
  const key = groupIndexKey(rawPrefix);
  let existed = false;
  await casWriteObject(
    bucket,
    key,
    (currentText) => {
      let idx: PwaGroupIndex = { schemaVersion: 1, updatedAt: Date.now(), groups: [] };
      if (currentText) {
        try {
          idx = normalizeGroupIndex(JSON.parse(currentText));
        } catch {
          idx = { schemaVersion: 1, updatedAt: Date.now(), groups: [] };
        }
      }
      const nextGroups = idx.groups.filter((g) => g.id !== groupId);
      existed = nextGroups.length !== idx.groups.length;
      const next: PwaGroupIndex = {
        schemaVersion: 1,
        updatedAt: Date.now(),
        groups: nextGroups
      };
      return {
        body: JSON.stringify(next, null, 2) + "\n",
        result: next
      };
    },
    { contentType: "application/json; charset=utf-8" }
  );
  return { deleted: existed };
}

export async function saveGroupAvatar(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  groupId: string,
  bytes: Uint8Array,
  mimeType: string
): Promise<PwaGroupSession> {
  if (!isValidId(groupId)) throw new VaultError("无效的群聊 ID", 400);
  const existing = await loadGroupSession(bucket, rawPrefix, groupId);
  if (!existing) throw new VaultError("云端未找到该群聊", 404);
  const sha256 = await sha256HexBytes(bytes);
  const blobKey = groupAvatarKey(rawPrefix, sha256);
  const already = await bucket.head(blobKey);
  if (!already) {
    await bucket.put(blobKey, bytes, {
      httpMetadata: { contentType: mimeType }
    });
  }
  const updated = await casWriteObject(
    bucket,
    groupSessionKey(rawPrefix, groupId),
    (currentText) => {
      if (!currentText) throw new VaultError("云端未找到该群聊", 404);
      const current = normalizeGroupSession(JSON.parse(currentText), groupId);
      if (!current) throw new VaultError("群聊数据无效", 500);
      const next: PwaGroupSession = {
        ...current,
        avatarSha256: sha256,
        avatarMimeType: mimeType,
        updatedAt: Date.now()
      };
      return { body: JSON.stringify(next, null, 2) + "\n", result: next };
    },
    { contentType: "application/json; charset=utf-8" }
  );
  await upsertGroupIndexEntry(bucket, rawPrefix, summarizeGroupSession(updated));
  return updated;
}

export async function clearGroupAvatar(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  groupId: string
): Promise<PwaGroupSession> {
  if (!isValidId(groupId)) throw new VaultError("无效的群聊 ID", 400);
  const updated = await casWriteObject(
    bucket,
    groupSessionKey(rawPrefix, groupId),
    (currentText) => {
      if (!currentText) throw new VaultError("云端未找到该群聊", 404);
      const current = normalizeGroupSession(JSON.parse(currentText), groupId);
      if (!current) throw new VaultError("群聊数据无效", 500);
      const next: PwaGroupSession = { ...current, updatedAt: Date.now() };
      delete next.avatarSha256;
      delete next.avatarMimeType;
      return { body: JSON.stringify(next, null, 2) + "\n", result: next };
    },
    { contentType: "application/json; charset=utf-8" }
  );
  await upsertGroupIndexEntry(bucket, rawPrefix, summarizeGroupSession(updated));
  return updated;
}

export async function readGroupAvatar(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  sha256: string
): Promise<R2ObjectBody | null> {
  if (!/^[a-f0-9]{64}$/i.test(sha256)) return null;
  return bucket.get(groupAvatarKey(rawPrefix, sha256));
}

export async function markGroupSocialAnalyzed(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  groupId: string,
  messageCount: number
): Promise<void> {
  if (!isValidId(groupId)) return;
  await casWriteObject(
    bucket,
    groupSessionKey(rawPrefix, groupId),
    (currentText) => {
      if (!currentText) {
        return { body: "", result: undefined, skipWrite: true } as unknown as {
          body: string;
          result: undefined;
        };
      }
      const current = normalizeGroupSession(JSON.parse(currentText), groupId);
      if (!current) throw new VaultError("群聊数据无效", 500);
      const next: PwaGroupSession = {
        ...current,
        lastSocialAnalyzedCount: Math.max(current.lastSocialAnalyzedCount || 0, messageCount)
      };
      return { body: JSON.stringify(next, null, 2) + "\n", result: undefined };
    },
    { contentType: "application/json; charset=utf-8" }
  );
}

/**
 * Unidirectional Group -> Private Memory Bridge:
 * When chatting privately with `personaId`, load concise recent digests from groups
 * where `personaId` is a member and `syncToDm !== false`.
 */
export async function loadRecentGroupDigestsForPersona(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  options?: { maxGroups?: number; nowMs?: number }
): Promise<RecentGroupDigest[]> {
  if (!isValidId(personaId)) return [];
  const nowMs = options?.nowMs ?? Date.now();
  const maxGroups = options?.maxGroups ?? 2;
  const index = await listGroups(bucket, rawPrefix);
  const candidates = index.groups
    .filter(
      (g) =>
        g.syncToDm !== false &&
        g.messageCount > 0 &&
        g.memberPersonaIds.includes(personaId) &&
        nowMs - g.updatedAt <= GROUP_DIGEST_WINDOW_MS
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, maxGroups);

  if (candidates.length === 0) return [];
  const sessions = await Promise.all(
    candidates.map((g) => loadGroupSession(bucket, rawPrefix, g.id))
  );

  const digests: RecentGroupDigest[] = [];
  for (const s of sessions) {
    if (!s || s.messages.length === 0) continue;
    const recentLines = s.messages
      .slice(-4)
      .map((m) => {
        const who = m.role === "user" ? "用户" : m.speakerName || m.speakerPersonaId || "成员";
        const snippet = (m.content || "[附件/表情包]").replace(/\s+/g, " ").trim().slice(0, 68);
        return `${who}：${snippet}`;
      })
      .join("；");
    const summaryPart = s.rollingSummary
      ? `前情：${s.rollingSummary.replace(/\s+/g, " ").trim().slice(0, 110)}｜近况：`
      : "";
    digests.push({
      groupId: s.id,
      groupName: s.name,
      updatedAt: s.updatedAt,
      summaryText: `${summaryPart}${recentLines}`.slice(0, 220)
    });
  }
  return digests;
}

/**
 * Single-call Social Hub overview for Proposal A (Nebula Message Stream):
 * loads all personas + latest private preview + today's cached daily status + all groups.
 */
export async function loadSocialHubOverview(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  tzOffsetMinutes = 480
): Promise<SocialHubOverview> {
  const [personas, groupIndex] = await Promise.all([
    listPersonas(bucket, rawPrefix),
    listGroups(bucket, rawPrefix)
  ]);
  const nowMs = Date.now();
  const today = formatDateAtOffset(nowMs, tzOffsetMinutes);
  const currentSlot = resolveDailySlotKey(nowMs, tzOffsetMinutes);

  const friends: SocialHubFriendItem[] = await Promise.all(
    personas.map(async (p) => {
      const [sessionsIdx, daily, social, outfit, pVault] = await Promise.all([
        listSessions(bucket, rawPrefix, p.id, { includeArchived: false }).catch(() => ({
          personaId: p.id,
          updatedAt: 0,
          sessions: []
        })),
        readDailyStatus(bucket, rawPrefix, p.id).catch(() => null),
        readSocialGraph(bucket, rawPrefix, p.id).catch(() => ({ links: [] })),
        readOutfit(bucket, rawPrefix, p.id).catch(() => null),
        loadPersonaVault(bucket, rawPrefix, p.id).catch(() => null)
      ]);
      const latest = sessionsIdx.sessions[0];
      const validDaily = daily && daily.date === today ? daily : null;
      const dailyStatusText = validDaily ? validDaily.slots[currentSlot] : undefined;
      const assets = pVault?.assets || [];
      const isSticker = (a: { category?: string; tags?: string[] }) =>
        a.category === "stickers" ||
        (Array.isArray(a.tags) && a.tags.some((t) => /^(?:sticker|表情包|贴纸)$/i.test(t)));
      const avatarAsset =
        (outfit?.outfitAssetId ? assets.find((a) => a.id === outfit.outfitAssetId && !a.archived) : null) ||
        (p.avatarAssetId ? assets.find((a) => a.id === p.avatarAssetId && !a.archived) : null) ||
        assets.find((a) => !a.archived && (a.mimeType || "").startsWith("image/") && !isSticker(a)) ||
        assets.find((a) => !a.archived && (a.mimeType || "").startsWith("image/")) ||
        null;
      return {
        id: p.id,
        name: p.name,
        displayName: p.displayName || p.name,
        description: p.description || "",
        ...(p.avatarAssetId ? { avatarAssetId: p.avatarAssetId } : {}),
        ...(avatarAsset?.sha256 ? { avatarSha256: avatarAsset.sha256 } : {}),
        ...(p.relationship ? { relationship: p.relationship } : {}),
        tags: p.tags || [],
        ...(dailyStatusText ? { dailyStatusText, dailyStatusSlotLabel: DAILY_SLOT_LABELS[currentSlot] } : {}),
        ...(latest
          ? {
              lastSessionId: latest.id,
              lastSessionTitle: latest.title,
              lastPreview: latest.lastPreview || latest.title
            }
          : {}),
        lastUpdatedAt: latest?.updatedAt || Date.parse(p.updatedAt || "") || 0,
        socialLinksCount: Array.isArray(social.links) ? social.links.length : 0
      };
    })
  );

  friends.sort((a, b) => b.lastUpdatedAt - a.lastUpdatedAt);
  return {
    friends,
    groups: groupIndex.groups
  };
}
