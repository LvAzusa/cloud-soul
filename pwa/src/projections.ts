/**
 * CloudSoul v0.5 Phase 1D — Lightweight Projections (Persona Directory & Overview).
 *
 * Truth sources ALWAYS remain `personas/{pid}/profile.json`, `events/`, `social-links.json`,
 * `outfit.json`, `daily-status.json`, and `pwa/sessions/`.
 *
 * Security & privacy invariants:
 * 1. Projections NEVER store `systemPrompt`, `anchorSummary`, or memory/message bodies.
 * 2. Authorization decisions (`saveMemory`, background models, push, approvals, cron)
 *    MUST ALWAYS read authoritative `profile.json` / runtime config, never projections.
 * 3. Missing, stale (`profileVersion` mismatch), or corrupt projections transparently
 *    rebuild from truth sources without failing user requests.
 */

import { PWA_PERSONA_DIRECTORY_KEY, normalizePrefix } from "./config.ts";
import {
  isValidId,
  joinKey,
  listPersonas,
  listSessions,
  loadPersonaCard,
  loadPersonaVault,
  personaOverviewKey,
  readDailyStatus,
  readOutfit,
  readSocialGraph,
  type AssetRecord,
  type DailyStatusSlotKey,
  type PersonaCard,
  type PersonaDailyStatus,
  type PersonaOutfit
} from "./vault.ts";

export interface PersonaDirectoryEntry {
  id: string;
  name: string;
  displayName: string;
  description: string;
  avatarAssetId?: string;
  avatarSha256?: string;
  tags: string[];
  autoMemory?: {
    enabled: boolean;
    sensitivity?: "low" | "balanced" | "high";
  };
  legacyAutoMemoryEnabled?: boolean;
  relationshipPolicy?: { enabled: boolean };
  version: number;
  updatedAt: string;
}

export interface PersonaDirectoryIndex {
  schemaVersion: 1;
  generatedAt: string;
  updatedAt: string;
  personas: PersonaDirectoryEntry[];
}

export interface PersonaOverviewProjection {
  schemaVersion: 1;
  sessionIndexAt?: string;
  dailyGeneratedAt?: string;
  personaId: string;
  generatedAt: string;

  profileVersion: number;
  sourceRevision: string;

  avatarAssetId?: string;
  avatarSha256?: string;
  outfitAssetId?: string;
  outfitSha256?: string;
  socialLinksCount: number;
  socialRevision?: number;

  latestSessionId?: string;
  latestSessionAt?: number;

  activeMemoryCount: number;
  activeAssetCount: number;

  dailyStatusDate?: string;
  dailyStatusSlots?: Partial<Record<DailyStatusSlotKey, string>>;
}

export function personaDirectoryKey(rawPrefix?: string): string {
  return joinKey(normalizePrefix(rawPrefix), PWA_PERSONA_DIRECTORY_KEY);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isStickerAsset(a: { category?: string; tags?: string[] }): boolean {
  return (
    a.category === "stickers" ||
    (Array.isArray(a.tags) && a.tags.some((t) => /^(?:sticker|表情包|贴纸)$/i.test(t)))
  );
}

export function pickDisplayAvatarAsset(
  assets: AssetRecord[],
  persona: Pick<PersonaCard, "avatarAssetId">,
  outfit?: PersonaOutfit | null
): AssetRecord | null {
  return (
    (outfit?.outfitAssetId ? assets.find((a) => a.id === outfit.outfitAssetId && !a.archived) : null) ||
    (persona.avatarAssetId ? assets.find((a) => a.id === persona.avatarAssetId && !a.archived) : null) ||
    assets.find((a) => !a.archived && (a.mimeType || "").startsWith("image/") && !isStickerAsset(a)) ||
    assets.find((a) => !a.archived && (a.mimeType || "").startsWith("image/")) ||
    null
  );
}

/**
 * Strip `systemPrompt`, `anchorSummary`, `customCriteria`, and history into a compact
 * public directory entry safe for listing, hub rendering, and group speaker routing.
 */
export function personaCardToDirectoryEntry(
  card: PersonaCard,
  avatarSha256?: string
): PersonaDirectoryEntry {
  const autoMemory =
    card.autoMemory && typeof card.autoMemory.enabled === "boolean"
      ? {
          enabled: card.autoMemory.enabled,
          ...(card.autoMemory.sensitivity === "low" ||
          card.autoMemory.sensitivity === "balanced" ||
          card.autoMemory.sensitivity === "high"
            ? { sensitivity: card.autoMemory.sensitivity }
            : {})
        }
      : undefined;
  const legacyAutoMemoryEnabled =
    typeof card.memoryPolicy?.autoMemoryEnabled === "boolean"
      ? card.memoryPolicy.autoMemoryEnabled
      : undefined;
  const relationshipPolicy =
    card.relationshipPolicy && typeof card.relationshipPolicy.enabled === "boolean"
      ? { enabled: card.relationshipPolicy.enabled }
      : undefined;

  return {
    id: card.id,
    name: card.name,
    displayName: card.displayName || card.name,
    description: (card.description || "").trim().slice(0, 320),
    ...(card.avatarAssetId ? { avatarAssetId: card.avatarAssetId } : {}),
    ...(avatarSha256 && /^[a-f0-9]{64}$/i.test(avatarSha256)
      ? { avatarSha256: avatarSha256.toLowerCase() }
      : {}),
    tags: Array.isArray(card.tags)
      ? card.tags.filter((t): t is string => typeof t === "string").slice(0, 20)
      : [],
    ...(autoMemory ? { autoMemory } : {}),
    ...(legacyAutoMemoryEnabled !== undefined ? { legacyAutoMemoryEnabled } : {}),
    ...(relationshipPolicy ? { relationshipPolicy } : {}),
    version: Number.isFinite(card.version) ? card.version : 1,
    updatedAt: card.updatedAt || ""
  };
}

function normalizeDirectoryEntry(raw: unknown): PersonaDirectoryEntry | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!id || !isValidId(id) || !name) return null;
  // Never honor any stray sensitive fields if written by an unknown tool.
  const displayName =
    typeof raw.displayName === "string" && raw.displayName.trim() ? raw.displayName.trim() : name;
  const description = typeof raw.description === "string" ? raw.description.trim().slice(0, 320) : "";
  const avatarAssetId =
    typeof raw.avatarAssetId === "string" && isValidId(raw.avatarAssetId.trim())
      ? raw.avatarAssetId.trim()
      : undefined;
  const avatarSha256 =
    typeof raw.avatarSha256 === "string" && /^[a-f0-9]{64}$/i.test(raw.avatarSha256.trim())
      ? raw.avatarSha256.trim().toLowerCase()
      : undefined;
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((t): t is string => typeof t === "string").slice(0, 20)
    : [];
  const rawAuto = isRecord(raw.autoMemory) ? raw.autoMemory : null;
  const autoMemory =
    rawAuto && typeof rawAuto.enabled === "boolean"
      ? {
          enabled: rawAuto.enabled,
          ...(rawAuto.sensitivity === "low" ||
          rawAuto.sensitivity === "balanced" ||
          rawAuto.sensitivity === "high"
            ? { sensitivity: rawAuto.sensitivity as "low" | "balanced" | "high" }
            : {})
        }
      : undefined;
  const legacyAutoMemoryEnabled =
    typeof raw.legacyAutoMemoryEnabled === "boolean" ? raw.legacyAutoMemoryEnabled : undefined;
  const rawRelPol = isRecord(raw.relationshipPolicy) ? raw.relationshipPolicy : null;
  const relationshipPolicy =
    rawRelPol && typeof rawRelPol.enabled === "boolean" ? { enabled: rawRelPol.enabled } : undefined;
  const version = typeof raw.version === "number" && Number.isFinite(raw.version) ? raw.version : 1;
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
  if ("relationship" in raw || "systemPrompt" in raw || "anchorSummary" in raw ||
      "relationshipHistory" in raw || rawAuto && "customCriteria" in rawAuto) return null;

  return {
    id,
    name,
    displayName,
    description,
    ...(avatarAssetId ? { avatarAssetId } : {}),
    ...(avatarSha256 ? { avatarSha256 } : {}),
    tags,
    ...(autoMemory ? { autoMemory } : {}),
    ...(legacyAutoMemoryEnabled !== undefined ? { legacyAutoMemoryEnabled } : {}),
    ...(relationshipPolicy ? { relationshipPolicy } : {}),
    version,
    updatedAt
  };
}

// Bound drift after an interrupted writer or an older client that cannot invalidate projections.
function freshProjection(generatedAt: string): boolean {
  return Math.abs(Date.now() - Date.parse(generatedAt)) < 24 * 60 * 60 * 1000;
}

function parsePersonaDirectory(text: string): PersonaDirectoryIndex | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.schemaVersion !== 1 || !Array.isArray(parsed.personas)) {
    return null;
  }
  const seen = new Set<string>();
  const personas: PersonaDirectoryEntry[] = [];
  for (const item of parsed.personas) {
    const entry = normalizeDirectoryEntry(item);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    personas.push(entry);
  }
  if (personas.length !== parsed.personas.length) {
    // Any malformed entry invalidates the directory so it rebuilds cleanly from truth source.
    return null;
  }
  personas.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return {
    schemaVersion: 1,
    generatedAt: typeof parsed.generatedAt === "string" ? parsed.generatedAt : "",
    updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    personas
  };
}

export async function rebuildPersonaDirectory(
  bucket: R2Bucket,
  rawPrefix?: string
): Promise<PersonaDirectoryIndex> {
  const before = await bucket.head(personaDirectoryKey(rawPrefix));
  const cards = await listPersonas(bucket, rawPrefix);
  const nowIso = new Date().toISOString();
  const index: PersonaDirectoryIndex = {
    schemaVersion: 1,
    generatedAt: nowIso,
    updatedAt: nowIso,
    personas: cards.map((card) => personaCardToDirectoryEntry(card))
  };
  await bucket
    .put(personaDirectoryKey(rawPrefix), JSON.stringify(index, null, 2) + "\n", {
      onlyIf: before ? { etagMatches: before.etag } : { etagDoesNotMatch: "*" },
      httpMetadata: { contentType: "application/json; charset=utf-8" }
    })
    .catch(() => undefined);
  return index;
}

/**
 * Fast 1-GET read of `pwa/index/personas.json`.
 * Falls back to controlled truth-source rebuild when missing or corrupt.
 */
export async function readPersonaDirectory(
  bucket: R2Bucket,
  rawPrefix?: string,
  options?: { forceRebuild?: boolean }
): Promise<PersonaDirectoryIndex> {
  if (!options?.forceRebuild) {
    const obj = await bucket.get(personaDirectoryKey(rawPrefix));
    if (obj) {
      const parsed = parsePersonaDirectory(await obj.text());
      if (parsed && freshProjection(parsed.generatedAt)) return parsed;
    }
  }
  return rebuildPersonaDirectory(bucket, rawPrefix);
}

function normalizeDailySlots(
  raw: unknown
): Partial<Record<DailyStatusSlotKey, string>> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Partial<Record<DailyStatusSlotKey, string>> = {};
  for (const slot of ["morning", "afternoon", "evening", "night"] as const) {
    if (typeof raw[slot] === "string" && raw[slot].trim()) {
      out[slot] = raw[slot].trim().slice(0, 120);
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parsePersonaOverview(
  text: string,
  personaId: string
): PersonaOverviewProjection | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    !isRecord(parsed) ||
    parsed.schemaVersion !== 1 ||
    "latestSessionPreview" in parsed || "latestSessionTitle" in parsed ||
    "systemPrompt" in parsed || "anchorSummary" in parsed || "relationship" in parsed ||
    parsed.personaId !== personaId ||
    typeof parsed.profileVersion !== "number" ||
    !Number.isFinite(parsed.profileVersion) ||
    typeof parsed.sourceRevision !== "string" ||
    !parsed.sourceRevision
  ) {
    return null;
  }
  const dailyStatusSlots = normalizeDailySlots(parsed.dailyStatusSlots);
  return {
    schemaVersion: 1,
    personaId,
    generatedAt: typeof parsed.generatedAt === "string" ? parsed.generatedAt : "",
    profileVersion: parsed.profileVersion,
    sourceRevision: parsed.sourceRevision,
    ...(typeof parsed.sessionIndexAt === "string" ? { sessionIndexAt: parsed.sessionIndexAt } : {}),
    ...(typeof parsed.dailyGeneratedAt === "string" ? { dailyGeneratedAt: parsed.dailyGeneratedAt } : {}),
    ...(typeof parsed.avatarAssetId === "string" && isValidId(parsed.avatarAssetId)
      ? { avatarAssetId: parsed.avatarAssetId }
      : {}),
    ...(typeof parsed.avatarSha256 === "string" && /^[a-f0-9]{64}$/i.test(parsed.avatarSha256)
      ? { avatarSha256: parsed.avatarSha256.toLowerCase() }
      : {}),
    ...(typeof parsed.outfitAssetId === "string" && isValidId(parsed.outfitAssetId)
      ? { outfitAssetId: parsed.outfitAssetId }
      : {}),
    ...(typeof parsed.outfitSha256 === "string" && /^[a-f0-9]{64}$/i.test(parsed.outfitSha256)
      ? { outfitSha256: parsed.outfitSha256.toLowerCase() }
      : {}),
    socialLinksCount:
      typeof parsed.socialLinksCount === "number" && Number.isFinite(parsed.socialLinksCount)
        ? Math.max(0, Math.round(parsed.socialLinksCount))
        : 0,
    ...(typeof parsed.socialRevision === "number" && Number.isFinite(parsed.socialRevision)
      ? { socialRevision: parsed.socialRevision }
      : {}),
    ...(typeof parsed.latestSessionId === "string" && parsed.latestSessionId
      ? { latestSessionId: parsed.latestSessionId }
      : {}),
    ...(typeof parsed.latestSessionAt === "number" && Number.isFinite(parsed.latestSessionAt)
      ? { latestSessionAt: parsed.latestSessionAt }
      : {}),
    activeMemoryCount:
      typeof parsed.activeMemoryCount === "number" && Number.isFinite(parsed.activeMemoryCount)
        ? Math.max(0, Math.round(parsed.activeMemoryCount))
        : 0,
    activeAssetCount:
      typeof parsed.activeAssetCount === "number" && Number.isFinite(parsed.activeAssetCount)
        ? Math.max(0, Math.round(parsed.activeAssetCount))
        : 0,
    ...(typeof parsed.dailyStatusDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.dailyStatusDate)
      ? { dailyStatusDate: parsed.dailyStatusDate }
      : {}),
    ...(dailyStatusSlots ? { dailyStatusSlots } : {})
  };
}

export async function rebuildPersonaOverview(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string
): Promise<PersonaOverviewProjection | null> {
  if (!isValidId(personaId)) return null;
  const key = personaOverviewKey(rawPrefix, personaId);
  // Reserve an absent key so invalidation racing a cold rebuild changes its CAS condition.
  const guard = await bucket.head(key) ?? await bucket.put(key, JSON.stringify({ rebuilding: crypto.randomUUID() }),
    { onlyIf: { etagDoesNotMatch: "*" } });
  if (!guard) {
    const concurrent = await bucket.get(key);
    return concurrent ? parsePersonaOverview(await concurrent.text(), personaId) : null;
  }
  const vault = await loadPersonaVault(bucket, rawPrefix, personaId, { includeArchived: false });
  if (!vault) {
    await bucket.delete(personaOverviewKey(rawPrefix, personaId)).catch(() => undefined);
    return null;
  }

  const [sessionsIdx, daily, social, outfit] = await Promise.all([
    listSessions(bucket, rawPrefix, personaId, { includeArchived: false }),
    readDailyStatus(bucket, rawPrefix, personaId),
    readSocialGraph(bucket, rawPrefix, personaId),
    readOutfit(bucket, rawPrefix, personaId)
  ]);

  const latest = sessionsIdx.sessions[0];
  const avatarAsset = pickDisplayAvatarAsset(vault.assets, vault.persona, outfit);
  const outfitAsset = outfit?.outfitAssetId
    ? vault.assets.find((a) => a.id === outfit.outfitAssetId && !a.archived) ?? null
    : null;
  const latestMemTs = vault.memories[0]?.updatedAt || "";
  const latestAssetTs = vault.assets[0]?.updatedAt || "";
  const sourceRevision = [
    `v${vault.persona.version}`,
    `ef${vault.counts.eventFiles}`,
    `m${vault.counts.memories}:${latestMemTs}`,
    `a${vault.counts.assets}:${latestAssetTs}`,
    `s${social.revision}`,
    `o${outfit?.updatedAt || ""}`
  ].join("|");

  const overview: PersonaOverviewProjection = {
    schemaVersion: 1,
    personaId,
    generatedAt: new Date().toISOString(),
    profileVersion: vault.persona.version,
    sourceRevision,
    ...(vault.persona.avatarAssetId ? { avatarAssetId: vault.persona.avatarAssetId } : {}),
    ...(avatarAsset?.sha256 ? { avatarSha256: avatarAsset.sha256 } : {}),
    ...(outfit?.outfitAssetId ? { outfitAssetId: outfit.outfitAssetId } : {}),
    ...(outfitAsset?.sha256 ? { outfitSha256: outfitAsset.sha256 } : {}),
    socialLinksCount: Array.isArray(social.links) ? social.links.length : 0,
    socialRevision: social.revision,
    ...(latest
      ? {
          latestSessionId: latest.id,
          latestSessionAt: latest.updatedAt,
        }
      : {}),
    activeMemoryCount: vault.counts.memories,
    activeAssetCount: vault.counts.assets,
    sessionIndexAt: sessionsIdx.updatedAt,
    dailyGeneratedAt: daily?.generatedAt,
    ...(daily
      ? {
          dailyStatusDate: daily.date,
          dailyStatusSlots: daily.slots
        }
      : {})
  };

  const written = await bucket.put(key, JSON.stringify(overview, null, 2) + "\n", {
    onlyIf: { etagMatches: guard.etag },
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });
  if (!written) {
    const winner = await bucket.get(key);
    return winner ? parsePersonaOverview(await winner.text(), personaId) : null;
  }
  return overview;
}

/**
 * Fast 1-GET read of `pwa/projections/{pid}/overview.json`.
 * Validates schema, ownership (`personaId`), and `profileVersion` against the expected
 * persona card/directory entry; rebuilds transparently on miss, corruption, or staleness.
 */
export async function readPersonaOverview(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  persona: Pick<PersonaDirectoryEntry, "id" | "version">,
  options?: { forceRebuild?: boolean }
): Promise<PersonaOverviewProjection | null> {
  if (!isValidId(persona.id)) return null;
  if (!options?.forceRebuild) {
    const obj = await bucket.get(personaOverviewKey(rawPrefix, persona.id));
    if (obj) {
      const parsed = parsePersonaOverview(await obj.text(), persona.id);
      if (parsed && parsed.profileVersion === persona.version && freshProjection(parsed.generatedAt)) {
        return parsed;
      }
    }
  }
  return rebuildPersonaOverview(bucket, rawPrefix, persona.id);
}

/**
 * Controlled full projection rebuild (used by maintenance endpoint / recovery).
 * Never mutates any truth-source file (`profile.json`, `events/`, `social-links.json`).
 */
export async function rebuildAllProjections(
  bucket: R2Bucket,
  rawPrefix?: string
): Promise<{
  directory: PersonaDirectoryIndex;
  overviews: PersonaOverviewProjection[];
}> {
  const before = await bucket.head(personaDirectoryKey(rawPrefix));
  const cards = await listPersonas(bucket, rawPrefix);
  const overviews: PersonaOverviewProjection[] = [];
  const avatarByPersona = new Map<string, string>();
  for (const card of cards) {
    const ov = await rebuildPersonaOverview(bucket, rawPrefix, card.id);
    if (ov) {
      overviews.push(ov);
      if (ov.avatarSha256) avatarByPersona.set(card.id, ov.avatarSha256);
    }
  }
  const nowIso = new Date().toISOString();
  const directory: PersonaDirectoryIndex = {
    schemaVersion: 1,
    generatedAt: nowIso,
    updatedAt: nowIso,
    personas: cards.map((card) => personaCardToDirectoryEntry(card, avatarByPersona.get(card.id)))
  };
  await bucket
    .put(personaDirectoryKey(rawPrefix), JSON.stringify(directory, null, 2) + "\n", {
      onlyIf: before ? { etagMatches: before.etag } : { etagDoesNotMatch: "*" },
      httpMetadata: { contentType: "application/json; charset=utf-8" }
    })
    .catch(() => undefined);
  return { directory, overviews };
}

/**
 * Resolve lightweight persona descriptors for a list of member IDs using the directory
 * projection first (1 GET), falling back to targeted `loadPersonaCard` only for IDs
 * absent from the directory (never scanning all personas or event shards).
 */
export async function resolveDirectoryEntriesForIds(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaIds: string[]
): Promise<PersonaDirectoryEntry[]> {
  const uniqueIds = Array.from(new Set(personaIds.filter((id) => isValidId(id))));
  if (uniqueIds.length === 0) return [];
  const directory = await readPersonaDirectory(bucket, rawPrefix);
  const byId = new Map(directory.personas.map((entry) => [entry.id, entry]));

  const resolved: PersonaDirectoryEntry[] = [];
  for (const pid of uniqueIds) {
    const hit = byId.get(pid);
    if (hit) {
      resolved.push(hit);
      continue;
    }
    // Targeted single-object fallback if directory missed a newly synced persona.
    const card = await loadPersonaCard(bucket, rawPrefix, pid);
    if (card) {
      resolved.push(personaCardToDirectoryEntry(card));
    }
  }
  return resolved;
}
