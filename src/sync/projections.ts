/**
 * Desktop-side management for CloudSoul v0.5 Phase 1D lightweight R2 projections:
 * - `pwa/index/personas.json`
 * - `pwa/projections/{pid}/overview.json`
 *
 * Truth sources (`personas/{pid}/profile.json`, `events/`, `social-links.json`, SQLite)
 * are NEVER mutated by projection inspection or rebuilds.
 * Sensitive fields (`systemPrompt`, `anchorSummary`, memory/message bodies) are NEVER written.
 */

import type { AssetRecord, PersonaCard } from "../types.js";
import type { VaultStore } from "../storage/vault-store.js";
import type { ObjectStorageAdapter } from "./object-storage.js";

export const PWA_PERSONA_DIRECTORY_KEY = "pwa/index/personas.json";

export function pwaPersonaOverviewKey(personaId: string): string {
  return `pwa/projections/${personaId}/overview.json`;
}

export interface DesktopPersonaDirectoryEntry {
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

export interface DesktopPersonaDirectoryIndex {
  schemaVersion: 1;
  generatedAt: string;
  updatedAt: string;
  personas: DesktopPersonaDirectoryEntry[];
}

export interface DesktopPersonaOverviewProjection {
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
  dailyStatusSlots?: Partial<Record<"morning" | "afternoon" | "evening" | "night", string>>;
}

export interface PersonaOverviewInspectionItem {
  personaId: string;
  displayName: string;
  expectedProfileVersion: number;
  exists: boolean;
  corrupt: boolean;
  fresh: boolean;
  profileVersion: number | null;
  generatedAt: string | null;
  sourceRevision: string | null;
  activeMemoryCount: number | null;
  activeAssetCount: number | null;
  socialLinksCount: number | null;
}

export interface ProjectionInspectionReport {
  directory: {
    exists: boolean;
    corrupt: boolean;
    fresh: boolean;
    count: number;
    expectedCount: number;
    generatedAt: string | null;
  };
  overviews: PersonaOverviewInspectionItem[];
}

function isStickerAsset(a: Pick<AssetRecord, "category" | "tags">): boolean {
  return (
    a.category === "stickers" ||
    (Array.isArray(a.tags) && a.tags.some((t) => /^(?:sticker|表情包|贴纸)$/i.test(t)))
  );
}

function pickLocalAvatarAsset(
  assets: AssetRecord[],
  persona: PersonaCard,
  outfitAssetId?: string
): AssetRecord | null {
  return (
    (outfitAssetId ? assets.find((a) => a.id === outfitAssetId && !a.archived) : null) ||
    (persona.avatarAssetId ? assets.find((a) => a.id === persona.avatarAssetId && !a.archived) : null) ||
    assets.find((a) => !a.archived && (a.mimeType || "").startsWith("image/") && !isStickerAsset(a)) ||
    assets.find((a) => !a.archived && (a.mimeType || "").startsWith("image/")) ||
    null
  );
}

function personaToDirectoryEntry(
  card: PersonaCard,
  avatarSha256?: string
): DesktopPersonaDirectoryEntry {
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
    ...(avatarSha256 ? { avatarSha256: avatarSha256.toLowerCase() } : {}),
    tags: Array.isArray(card.tags) ? card.tags.slice(0, 20) : [],
    ...(autoMemory ? { autoMemory } : {}),
    ...(legacyAutoMemoryEnabled !== undefined ? { legacyAutoMemoryEnabled } : {}),
    ...(relationshipPolicy ? { relationshipPolicy } : {}),
    version: card.version,
    updatedAt: card.updatedAt
  };
}

export function buildDesktopPersonaDirectory(store: VaultStore): DesktopPersonaDirectoryIndex {
  const activePersonas = store
    .listPersonas(false)
    .slice()
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const nowIso = new Date().toISOString();
  const entries = activePersonas.map((card) => {
    const assets = store.listAssets({ personaId: card.id, includeArchived: false, limit: 200 });
    const avatar = pickLocalAvatarAsset(assets, card);
    return personaToDirectoryEntry(card, avatar?.sha256);
  });
  return {
    schemaVersion: 1,
    generatedAt: nowIso,
    updatedAt: nowIso,
    personas: entries
  };
}

export async function syncDesktopPersonaDirectory(
  storage: ObjectStorageAdapter,
  store: VaultStore
): Promise<DesktopPersonaDirectoryIndex> {
  const before = await storage.headObject(PWA_PERSONA_DIRECTORY_KEY);
  const index = buildDesktopPersonaDirectory(store);
  await storage.putObject(
    PWA_PERSONA_DIRECTORY_KEY,
    JSON.stringify(index, null, 2) + "\n",
    "application/json",
    before.etag ? { ifMatch: before.etag } : { ifNoneMatch: "*" }
  );
  return index;
}

export async function invalidateDesktopPersonaOverview(
  storage: ObjectStorageAdapter,
  personaId: string
): Promise<void> {
  await storage.deleteObject(pwaPersonaOverviewKey(personaId));
}

async function readOptionalJson(
  storage: ObjectStorageAdapter,
  key: string
): Promise<Record<string, unknown> | null> {
  try {
    const obj = await storage.getObject(key);
    if (!obj) return null;
    const parsed = JSON.parse(obj.body.toString("utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function rebuildDesktopPersonaOverview(
  storage: ObjectStorageAdapter,
  store: VaultStore,
  personaId: string
): Promise<DesktopPersonaOverviewProjection | null> {
  const key = pwaPersonaOverviewKey(personaId);
  const before = await storage.headObject(key);
  const guard = before.etag ?? (await storage.putObject(key, JSON.stringify({ rebuilding: crypto.randomUUID() }),
    "application/json", { ifNoneMatch: "*" })).etag;
  const persona = store.getPersona(personaId);
  if (!persona || persona.deleted) {
    await invalidateDesktopPersonaOverview(storage, personaId);
    return null;
  }

  const memories = store.listMemories({ personaId, includeArchived: false, limit: 5000 });
  const assets = store.listAssets({ personaId, includeArchived: false, limit: 5000 });
  const socialGraph = store.getSocialGraph(personaId, false);

  const [remoteOutfit, remoteDaily, remoteSessions] = await Promise.all([
    readOptionalJson(storage, `personas/${personaId}/outfit.json`),
    readOptionalJson(storage, `personas/${personaId}/daily-status.json`),
    readOptionalJson(storage, `pwa/sessions/${personaId}/index.json`)
  ]);

  const outfitAssetId =
    typeof remoteOutfit?.outfitAssetId === "string" && remoteOutfit.outfitAssetId.trim()
      ? remoteOutfit.outfitAssetId.trim()
      : undefined;
  const outfitAsset = outfitAssetId
    ? assets.find((a) => a.id === outfitAssetId && !a.archived) ?? null
    : null;
  const avatarAsset = pickLocalAvatarAsset(assets, persona, outfitAssetId);

  const rawSessions = Array.isArray(remoteSessions?.sessions)
    ? (remoteSessions.sessions as Array<Record<string, unknown>>)
    : [];
  const latestSession = rawSessions.find((s) => s && s.archived !== true && typeof s.id === "string");

  const dailyDate =
    typeof remoteDaily?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(remoteDaily.date)
      ? remoteDaily.date
      : undefined;
  const rawSlots =
    remoteDaily?.slots && typeof remoteDaily.slots === "object" && !Array.isArray(remoteDaily.slots)
      ? (remoteDaily.slots as Record<string, unknown>)
      : null;
  const dailySlots: Partial<Record<"morning" | "afternoon" | "evening" | "night", string>> = {};
  if (rawSlots) {
    for (const slot of ["morning", "afternoon", "evening", "night"] as const) {
      if (typeof rawSlots[slot] === "string" && rawSlots[slot].trim()) {
        dailySlots[slot] = (rawSlots[slot] as string).trim().slice(0, 120);
      }
    }
  }

  const latestMemTs = memories[0]?.updatedAt || "";
  const latestAssetTs = assets[0]?.updatedAt || "";
  const outfitUpdatedAt = typeof remoteOutfit?.updatedAt === "string" ? remoteOutfit.updatedAt : "";
  const sourceRevision = [
    `v${persona.version}`,
    `m${memories.length}:${latestMemTs}`,
    `a${assets.length}:${latestAssetTs}`,
    `s${socialGraph.revision}`,
    `o${outfitUpdatedAt}`
  ].join("|");

  const overview: DesktopPersonaOverviewProjection = {
    schemaVersion: 1,
    personaId,
    generatedAt: new Date().toISOString(),
    profileVersion: persona.version,
    sourceRevision,
    ...(persona.avatarAssetId ? { avatarAssetId: persona.avatarAssetId } : {}),
    ...(avatarAsset?.sha256 ? { avatarSha256: avatarAsset.sha256 } : {}),
    ...(outfitAssetId ? { outfitAssetId } : {}),
    ...(outfitAsset?.sha256 ? { outfitSha256: outfitAsset.sha256 } : {}),
    socialLinksCount: socialGraph.links.length,
    socialRevision: socialGraph.revision,
    ...(latestSession && typeof latestSession.id === "string"
      ? {
          latestSessionId: latestSession.id,
          ...(typeof latestSession.updatedAt === "number" ? { latestSessionAt: latestSession.updatedAt } : {}),
        }
      : {}),
    activeMemoryCount: memories.length,
    activeAssetCount: assets.length,
    sessionIndexAt: typeof remoteSessions?.updatedAt === "string" ? remoteSessions.updatedAt : undefined,
    dailyGeneratedAt: typeof remoteDaily?.generatedAt === "string" ? remoteDaily.generatedAt : undefined,
    ...(dailyDate && Object.keys(dailySlots).length > 0
      ? { dailyStatusDate: dailyDate, dailyStatusSlots: dailySlots }
      : {})
  };

  await storage.putObject(
    pwaPersonaOverviewKey(personaId),
    JSON.stringify(overview, null, 2) + "\n",
    "application/json", { ifMatch: guard }
  );
  return overview;
}

export async function inspectDesktopProjections(
  storage: ObjectStorageAdapter,
  store: VaultStore
): Promise<ProjectionInspectionReport> {
  const activePersonas = store.listPersonas(false);
  const expectedById = new Map(activePersonas.map((p) => [p.id, p]));

  const dirObj = await storage.getObject(PWA_PERSONA_DIRECTORY_KEY);
  let dirExists = false;
  let dirCorrupt = false;
  let dirFresh = false;
  let dirCount = 0;
  let dirGeneratedAt: string | null = null;

  if (dirObj) {
    dirExists = true;
    try {
      const parsed = JSON.parse(dirObj.body.toString("utf8")) as Partial<DesktopPersonaDirectoryIndex>;
      if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.personas)) {
        dirCount = parsed.personas.length;
        dirGeneratedAt = typeof parsed.generatedAt === "string" ? parsed.generatedAt : null;
        const remoteMap = new Map(parsed.personas.map((e) => [e.id, e]));
        dirFresh =
          !store.getSyncState().pendingDirectorySync &&
          parsed.personas.every(entry => !("relationship" in entry || "systemPrompt" in entry || "anchorSummary" in entry)) &&
          parsed.personas.length === activePersonas.length &&
          activePersonas.every((p) => {
            const hit = remoteMap.get(p.id);
            return Boolean(hit && hit.version === p.version && hit.displayName === (p.displayName || p.name));
          });
      } else {
        dirCorrupt = true;
      }
    } catch {
      dirCorrupt = true;
    }
  }

  const overviews = await Promise.all(
    activePersonas.map(async (p): Promise<PersonaOverviewInspectionItem> => {
      const obj = await storage.getObject(pwaPersonaOverviewKey(p.id));
      if (!obj) {
        return {
          personaId: p.id,
          displayName: p.displayName || p.name,
          expectedProfileVersion: p.version,
          exists: false,
          corrupt: false,
          fresh: false,
          profileVersion: null,
          generatedAt: null,
          sourceRevision: null,
          activeMemoryCount: null,
          activeAssetCount: null,
          socialLinksCount: null
        };
      }
      try {
        const parsed = JSON.parse(obj.body.toString("utf8")) as Partial<DesktopPersonaOverviewProjection>;
        if (!parsed || parsed.schemaVersion !== 1 || parsed.personaId !== p.id) {
          return {
            personaId: p.id,
            displayName: p.displayName || p.name,
            expectedProfileVersion: p.version,
            exists: true,
            corrupt: true,
            fresh: false,
            profileVersion: null,
            generatedAt: null,
            sourceRevision: null,
            activeMemoryCount: null,
            activeAssetCount: null,
            socialLinksCount: null
          };
        }
        const profileVersion = typeof parsed.profileVersion === "number" ? parsed.profileVersion : null;
        const expected = expectedById.get(p.id);
        return {
          personaId: p.id,
          displayName: p.displayName || p.name,
          expectedProfileVersion: p.version,
          exists: true,
          corrupt: false,
          fresh: Boolean(expected && profileVersion === expected.version &&
            !("latestSessionPreview" in parsed || "latestSessionTitle" in parsed) &&
            !store.getSyncState().pendingProjectionPersonas?.includes(p.id)),
          profileVersion,
          generatedAt: typeof parsed.generatedAt === "string" ? parsed.generatedAt : null,
          sourceRevision: typeof parsed.sourceRevision === "string" ? parsed.sourceRevision : null,
          activeMemoryCount: typeof parsed.activeMemoryCount === "number" ? parsed.activeMemoryCount : null,
          activeAssetCount: typeof parsed.activeAssetCount === "number" ? parsed.activeAssetCount : null,
          socialLinksCount: typeof parsed.socialLinksCount === "number" ? parsed.socialLinksCount : null
        };
      } catch {
        return {
          personaId: p.id,
          displayName: p.displayName || p.name,
          expectedProfileVersion: p.version,
          exists: true,
          corrupt: true,
          fresh: false,
          profileVersion: null,
          generatedAt: null,
          sourceRevision: null,
          activeMemoryCount: null,
          activeAssetCount: null,
          socialLinksCount: null
        };
      }
    })
  );

  return {
    directory: {
      exists: dirExists,
      corrupt: dirCorrupt,
      fresh: dirFresh,
      count: dirCount,
      expectedCount: activePersonas.length,
      generatedAt: dirGeneratedAt
    },
    overviews
  };
}

export async function rebuildAllDesktopProjections(
  storage: ObjectStorageAdapter,
  store: VaultStore
): Promise<{
  directory: DesktopPersonaDirectoryIndex;
  overviews: DesktopPersonaOverviewProjection[];
  deletedOverviews: string[];
}> {
  const allPersonas = store.listPersonas(true);
  const activePersonas = allPersonas.filter((p) => !p.deleted);
  const deletedPersonas = allPersonas.filter((p) => p.deleted);

  const directory = await syncDesktopPersonaDirectory(storage, store);
  const overviews: DesktopPersonaOverviewProjection[] = [];
  for (const p of activePersonas) {
    const built = await rebuildDesktopPersonaOverview(storage, store, p.id);
    if (built) overviews.push(built);
  }
  const deletedOverviews: string[] = [];
  for (const p of deletedPersonas) {
    await invalidateDesktopPersonaOverview(storage, p.id);
    deletedOverviews.push(p.id);
  }
  return { directory, overviews, deletedOverviews };
}
