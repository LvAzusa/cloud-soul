import { resolveAutoMemoryPermission, memoryTitleKey } from "../types.js";
export { resolveAutoMemoryPermission };
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type {
  AssetRecord,
  ContextInjectMode,
  DevicePersonaSetting,
  DeviceTonePreset,
  GalleryCategory,
  LocalConfig,
  MemoryItem,
  MemoryLayer,
  MemorySource,
  PersonaAutoMemoryConfig,
  PersonaCard,
  PersonaGalleryConfig,
  PersonaRelationship,
  PersonaSocialGraph,
  PersonaSocialLink,
  SocialMutation,
  SessionHandoff,
  SyncState,
  VaultEvent
} from "../types.js";
import { createUlid, guessMimeType, monthKey, sha256Buffer, slugifyId } from "../utils/id.js";
import {
  decodePairingCode,
  encodePairingCode,
  loadConfig,
  loadSyncState,
  resolveEffectivePersonaId,
  saveConfig,
  saveSyncState
} from "./config.js";
import { LocalSearchIndex } from "./index-db.js";
import { OperationReceiptStore } from "./operation-db.js";
import {
  assertValidPersonaId,
  blobLocalPath,
  getVaultPaths,
  isValidPersonaId,
  normalizeWorkspacePath,
  personaEventsDir,
  personaGalleryConfigPath,
  personaHandoffPath,
  personaSocialGraphPath,
  thumbLocalPath,
  type VaultPaths
} from "./paths.js";

function isInternalScratchWorkspace(rawPath: string): boolean {
  const norm = rawPath.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return (
    /\/\.gemini\/antigravity\/brain(?:\/|$)/.test(norm) ||
    /\/\.gemini\/antigravity\/scratch\/worktrees(?:\/|$)/.test(norm) ||
    /\/\.gemini\/antigravity\/scratch\/conversations(?:\/|$)/.test(norm) ||
    /\/\.gemini\/antigravity\/scratch$/.test(norm)
  );
}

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

const BUILTIN_GALLERY_CATS = new Set(["all", "wardrobe", "stickers"]);
const SAFE_CATEGORY_ID_RE = /^[a-zA-Z0-9._-]+$/;
const STICKER_TAG_RE = /^(?:sticker|表情包|贴纸)$/i;

export function cleanAssetCategory(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "all") return undefined;
  if (trimmed === "wardrobe" || trimmed === "stickers") return trimmed;
  if (SAFE_CATEGORY_ID_RE.test(trimmed) && !trimmed.includes("..") && trimmed.length <= 80) {
    return trimmed;
  }
  return undefined;
}

function cleanGalleryStrings(values: unknown, maxItems = 40, maxLen = 24): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const raw of values) {
    if (typeof raw !== "string") continue;
    const val = raw.trim().replace(/^#+/, "").trim().slice(0, maxLen);
    if (val && !out.includes(val)) out.push(val);
    if (out.length >= maxItems) break;
  }
  return out;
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
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim().slice(0, 32) : "";
    if (!name) continue;
    const lowerName = name.toLowerCase();
    if (seenNames.has(lowerName)) continue;

    let id = typeof rec.id === "string" ? rec.id.trim() : "";
    if (
      !id ||
      BUILTIN_GALLERY_CATS.has(id.toLowerCase()) ||
      !SAFE_CATEGORY_ID_RE.test(id) ||
      id.includes("..") ||
      id.length > 80
    ) {
      id = `cat-${createUlid().toLowerCase()}`;
    }
    if (seenIds.has(id)) continue;

    const icon = typeof rec.icon === "string" ? rec.icon.trim().slice(0, 24) : "";
    const description =
      typeof rec.description === "string" ? rec.description.trim().slice(0, 120) : "";
    const createdAt =
      typeof rec.createdAt === "string" && rec.createdAt.trim() ? rec.createdAt.trim() : nowIso;
    const updatedAt =
      typeof rec.updatedAt === "string" && rec.updatedAt.trim() ? rec.updatedAt.trim() : nowIso;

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
    if (out.length >= 30) break;
  }
  return out;
}

function normalizeGalleryConfig(personaId: string, raw: unknown): PersonaGalleryConfig {
  const fallback = createDefaultGalleryConfig(personaId);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fallback;
  const rec = raw as Record<string, unknown>;
  const nowIso = new Date().toISOString();
  const categories = normalizeGalleryCategories(rec.categories, nowIso);
  const moods = Array.isArray(rec.stickerMoods)
    ? cleanGalleryStrings(rec.stickerMoods, 40, 24)
    : [...DEFAULT_STICKER_MOODS];
  return {
    schemaVersion: 1,
    personaId,
    categories,
    stickerMoods: moods.length > 0 ? moods : [...DEFAULT_STICKER_MOODS],
    updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : "",
    updatedByDevice: typeof rec.updatedByDevice === "string" ? rec.updatedByDevice : ""
  };
}

function readJsonIfExists<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, filePath);
}

export class VaultStore {
  readonly paths: VaultPaths;
  readonly operations: OperationReceiptStore;
  private readonly index: LocalSearchIndex;
  private memoriesMap = new Map<string, MemoryItem>();
  private assetsMap = new Map<string, AssetRecord>();
  private operationEventIds = new Map<string, string>();
  private eventsFingerprint = "";

  constructor(dataDir?: string) {
    this.paths = getVaultPaths(dataDir);
    this.index = new LocalSearchIndex(this.paths.indexDbPath);
    this.operations = new OperationReceiptStore(this.paths.operationDbPath);
    this.migrateLegacyLocalLayout();
    this.rebuildProjection();
  }

  /**
   * Seamlessly migrate legacy v1 global directories (vault/events, vault/handoffs, blobs, thumbs)
   * into v2 strictly per-persona directories (vault/personas/<personaId>/{events,handoff.json,blobs,thumbs}).
   */
  private migrateLegacyLocalLayout(): void {
    // 1. Migrate legacy vault/events/<deviceId>/<YYYY-MM>.jsonl -> vault/personas/<personaId>/events/<deviceId>/<YYYY-MM>.jsonl
    if (fs.existsSync(this.paths.legacyEventsDir)) {
      const devDirs = fs
        .readdirSync(this.paths.legacyEventsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory());
      for (const devDir of devDirs) {
        const dirPath = path.join(this.paths.legacyEventsDir, devDir.name);
        const files = fs.readdirSync(dirPath).filter((f) => f.endsWith(".jsonl"));
        for (const filename of files) {
          const full = path.join(dirPath, filename);
          const content = fs.readFileSync(full, "utf8");
          const grouped = new Map<string, string[]>();
          for (const line of content.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const ev = JSON.parse(trimmed) as VaultEvent;
              if (!ev.personaId || !isValidPersonaId(ev.personaId)) continue;
              const arr = grouped.get(ev.personaId) ?? [];
              arr.push(trimmed);
              grouped.set(ev.personaId, arr);
            } catch {
              // Skip malformed line
            }
          }
          for (const [personaId, lines] of grouped.entries()) {
            const targetDir = path.join(personaEventsDir(this.paths, personaId), devDir.name);
            fs.mkdirSync(targetDir, { recursive: true });
            const targetPath = path.join(targetDir, filename);
            const existingIds = new Set<string>();
            if (fs.existsSync(targetPath)) {
              for (const l of fs.readFileSync(targetPath, "utf8").split(/\r?\n/)) {
                if (!l.trim()) continue;
                try {
                  existingIds.add((JSON.parse(l) as VaultEvent).id);
                } catch {
                  // Ignore
                }
              }
            }
            const toAppend = lines.filter((l) => {
              try {
                return !existingIds.has((JSON.parse(l) as VaultEvent).id);
              } catch {
                return false;
              }
            });
            if (toAppend.length > 0) {
              fs.appendFileSync(targetPath, toAppend.join("\n") + "\n", "utf8");
            }
          }
          fs.rmSync(full, { force: true });
        }
        try {
          if (fs.readdirSync(dirPath).length === 0) fs.rmdirSync(dirPath);
        } catch {
          // Ignore
        }
      }
      try {
        if (fs.readdirSync(this.paths.legacyEventsDir).length === 0) fs.rmdirSync(this.paths.legacyEventsDir);
      } catch {
        // Ignore
      }
    }

    // 2. Migrate legacy vault/handoffs/<personaId>.json -> vault/personas/<personaId>/handoff.json
    if (fs.existsSync(this.paths.legacyHandoffsDir)) {
      for (const file of fs.readdirSync(this.paths.legacyHandoffsDir).filter((f) => f.endsWith(".json"))) {
        const personaId = file.slice(0, -5);
        if (!isValidPersonaId(personaId)) continue;
        const src = path.join(this.paths.legacyHandoffsDir, file);
        const dst = personaHandoffPath(this.paths, personaId);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        if (!fs.existsSync(dst)) {
          fs.copyFileSync(src, dst);
        }
        fs.rmSync(src, { force: true });
      }
      try {
        if (fs.readdirSync(this.paths.legacyHandoffsDir).length === 0) fs.rmdirSync(this.paths.legacyHandoffsDir);
      } catch {
        // Ignore
      }
    }

    // 3. Migrate legacy blobs/ and thumbs/ into each owning persona's directory based on asset events
    const hasLegacyBlobs = fs.existsSync(this.paths.legacyBlobsDir);
    const hasLegacyThumbs = fs.existsSync(this.paths.legacyThumbsDir);
    if (hasLegacyBlobs || hasLegacyThumbs) {
      const owners = new Map<string, Set<string>>(); // sha256 -> Set<personaId>
      for (const file of this.listLocalEventFiles()) {
        const text = fs.readFileSync(file.fullPath, "utf8");
        for (const line of text.split(/\r?\n/)) {
          if (!line.trim()) continue;
          try {
            const ev = JSON.parse(line) as VaultEvent<AssetRecord>;
            if (
              ev.op === "asset.register" &&
              ev.payload?.sha256 &&
              ev.personaId &&
              isValidPersonaId(ev.personaId)
            ) {
              const set = owners.get(ev.payload.sha256) ?? new Set<string>();
              set.add(ev.personaId);
              owners.set(ev.payload.sha256, set);
            }
          } catch {
            // Ignore
          }
        }
      }

      for (const [sha256, personaIds] of owners.entries()) {
        const shard = sha256.slice(0, 2);
        const oldBlob = path.join(this.paths.legacyBlobsDir, shard, sha256);
        if (fs.existsSync(oldBlob)) {
          for (const pid of personaIds) {
            const newBlob = blobLocalPath(this.paths, pid, sha256);
            if (!fs.existsSync(newBlob)) fs.copyFileSync(oldBlob, newBlob);
          }
          fs.rmSync(oldBlob, { force: true });
        }
        const oldThumb = path.join(this.paths.legacyThumbsDir, shard, `${sha256}.webp`);
        if (fs.existsSync(oldThumb)) {
          for (const pid of personaIds) {
            const newThumb = thumbLocalPath(this.paths, pid, sha256);
            if (!fs.existsSync(newThumb)) fs.copyFileSync(oldThumb, newThumb);
          }
          fs.rmSync(oldThumb, { force: true });
        }
      }
    }
  }

  close(): void {
    this.index.close();
    this.operations.close();
  }

  // ---- Config & Pairing ----

  getConfig(): LocalConfig {
    return loadConfig(this.paths);
  }

  updateConfig(patch: Partial<LocalConfig>): LocalConfig {
    const current = this.getConfig();
    const next: LocalConfig = {
      ...current,
      ...patch,
      workspaceBindings: patch.workspaceBindings ?? current.workspaceBindings,
      devicePersonaSettings: patch.devicePersonaSettings ?? current.devicePersonaSettings ?? {},
      s3: patch.s3 !== undefined ? patch.s3 : current.s3
    };
    saveConfig(this.paths, next);
    return next;
  }

  getDevicePersonaSetting(personaId: string): DevicePersonaSetting | null {
    const cfg = this.getConfig();
    return cfg.devicePersonaSettings?.[personaId] ?? null;
  }

  setDevicePersonaSetting(
    personaId: string,
    input: {
      tonePreset: DeviceTonePreset;
      customTone?: string;
      addressOverride?: string;
    }
  ): DevicePersonaSetting {
    const cfg = this.getConfig();
    const nextSetting: DevicePersonaSetting = {
      tonePreset: input.tonePreset || "default",
      customTone: input.customTone?.trim() || undefined,
      addressOverride: input.addressOverride?.trim() || undefined,
      updatedAt: new Date().toISOString()
    };
    const map = { ...(cfg.devicePersonaSettings ?? {}) };
    if (nextSetting.tonePreset === "default" && !nextSetting.customTone && !nextSetting.addressOverride) {
      delete map[personaId];
    } else {
      map[personaId] = nextSetting;
    }
    this.updateConfig({ devicePersonaSettings: map });
    return nextSetting;
  }

  getSyncState(): SyncState {
    return loadSyncState(this.paths);
  }

  saveSyncState(state: SyncState): void {
    saveSyncState(this.paths, state);
  }

  exportPairingCode(): string {
    return encodePairingCode(this.getConfig());
  }

  importPairingCode(code: string): LocalConfig {
    const bundle = decodePairingCode(code);
    const patch: Partial<LocalConfig> = {
      vaultId: bundle.vaultId,
      activePersonaId: bundle.activePersonaId,
      s3: bundle.s3
    };
    if (bundle.pwaConfigKey !== undefined) patch.pwaConfigKey = bundle.pwaConfigKey;
    if (bundle.pwaUrl !== undefined) patch.pwaUrl = bundle.pwaUrl;
    return this.updateConfig(patch);
  }

  setActivePersona(personaId: string | null): LocalConfig {
    if (personaId && !this.getPersona(personaId)) {
      throw new Error(`Persona "${personaId}" does not exist.`);
    }
    return this.updateConfig({ activePersonaId: personaId });
  }

  bindWorkspacePersona(workspacePath: string, personaId: string | null): LocalConfig {
    if (personaId && !this.getPersona(personaId)) {
      throw new Error(`Persona "${personaId}" does not exist.`);
    }
    const cfg = this.getConfig();
    const key = normalizeWorkspacePath(workspacePath);
    const bindings = { ...cfg.workspaceBindings, [key]: personaId };
    return this.updateConfig({ workspaceBindings: bindings });
  }

  unbindWorkspacePersona(workspacePath: string): LocalConfig {
    const cfg = this.getConfig();
    const key = normalizeWorkspacePath(workspacePath);
    const bindings = { ...cfg.workspaceBindings };
    delete bindings[key];
    return this.updateConfig({ workspaceBindings: bindings });
  }

  recordRecentWorkspaces(workspacePaths: string[]): void {
    const clean = workspacePaths
      .map((p) => p.trim())
      .filter((p) => Boolean(p) && p.length > 2 && !isInternalScratchWorkspace(p));
    if (clean.length === 0) return;
    const cfg = this.getConfig();
    const map = new Map<string, string>();
    for (const p of clean) {
      map.set(normalizeWorkspacePath(p), path.resolve(p));
    }
    for (const existing of cfg.recentWorkspaces ?? []) {
      if (isInternalScratchWorkspace(existing)) continue;
      const norm = normalizeWorkspacePath(existing);
      if (!map.has(norm)) map.set(norm, existing);
    }
    const next = Array.from(map.values()).slice(0, 40);
    const prev = cfg.recentWorkspaces ?? [];
    if (next.length === prev.length && next.every((v, i) => v === prev[i])) return;
    this.updateConfig({ recentWorkspaces: next });
  }

  discoverWorkspaces(options?: { projectsDir?: string; dbPath?: string }): Array<{
    path: string;
    normalized: string;
    name: string;
    hasBinding: boolean;
    boundPersonaId: string | null;
    exists: boolean;
    source: string;
  }> {
    const cfg = this.getConfig();
    const seen = new Map<string, { path: string; source: string; displayName?: string }>();

    const addCandidate = (rawPath: string, source: string, displayName?: string) => {
      const trimmed = rawPath.trim();
      if (!trimmed) return;
      let resolved = trimmed;
      if (trimmed.startsWith("file://")) {
        try {
          resolved = fileURLToPath(trimmed);
        } catch {
          return;
        }
      }
      resolved = path.resolve(resolved);
      if (source !== "binding" && isInternalScratchWorkspace(resolved)) return;
      const norm = normalizeWorkspacePath(resolved);
      if (!seen.has(norm)) {
        seen.set(norm, { path: resolved, source, ...(displayName ? { displayName } : {}) });
      }
    };

    // 1. Antigravity registered project folders (~/.gemini/config/projects/*.json)
    const agyProjectsDir =
      options?.projectsDir ?? path.join(os.homedir(), ".gemini", "config", "projects");
    if (fs.existsSync(agyProjectsDir)) {
      try {
        const files = fs
          .readdirSync(agyProjectsDir, { withFileTypes: true })
          .filter((d) => d.isFile() && d.name.endsWith(".json"))
          .map((d) => d.name)
          .sort();
        for (const file of files) {
          const parsed = readJsonIfExists<{
            name?: string;
            sidecar?: unknown;
            projectResources?: {
              resources?: Array<{
                folderUri?: string;
                gitFolder?: { folderUri?: string };
              }>;
            };
          }>(path.join(agyProjectsDir, file));
          if (!parsed || parsed.sidecar) continue;
          const resources = parsed.projectResources?.resources;
          if (!Array.isArray(resources)) continue;
          const projectName = typeof parsed.name === "string" ? parsed.name.trim() : "";
          for (const res of resources) {
            const uri =
              (typeof res?.gitFolder?.folderUri === "string" && res.gitFolder.folderUri) ||
              (typeof res?.folderUri === "string" && res.folderUri) ||
              "";
            if (uri) addCandidate(uri, "antigravity-project", projectName || undefined);
          }
        }
      } catch {
        // Ignore unreadable projects directory
      }
    }

    // 2. Antigravity conversation_summaries.db (read-only, excluding internal brain/scratch dirs)
    const agyDbPath =
      options?.dbPath ?? path.join(os.homedir(), ".gemini", "antigravity", "conversation_summaries.db");
    if (fs.existsSync(agyDbPath)) {
      let db: DatabaseSync | null = null;
      try {
        db = new DatabaseSync(agyDbPath, { readOnly: true });
        const rows = db
          .prepare(
            "SELECT workspace_uris, MAX(last_modified_time) AS ts FROM conversation_summaries WHERE workspace_uris != '' AND workspace_uris != '[]' GROUP BY workspace_uris ORDER BY ts DESC LIMIT 50"
          )
          .all() as Array<{ workspace_uris?: string }>;
        for (const row of rows) {
          if (!row.workspace_uris) continue;
          try {
            const uris = JSON.parse(row.workspace_uris) as string[];
            if (Array.isArray(uris)) {
              for (const uri of uris) addCandidate(uri, "antigravity");
            }
          } catch {
            // Ignore malformed JSON row
          }
        }
      } catch {
        // Ignore read errors if DB is absent or locked
      } finally {
        try {
          db?.close();
        } catch {
          // Ignore close error
        }
      }
    }

    // 3. CloudSoul recorded recent workspaces (excluding internal scratch dirs)
    for (const p of cfg.recentWorkspaces ?? []) {
      addCandidate(p, "recent");
    }

    // 4. Existing workspace bindings (always kept so stale/custom bindings can still be removed)
    for (const boundNorm of Object.keys(cfg.workspaceBindings ?? {})) {
      addCandidate(boundNorm, "binding");
    }

    return Array.from(seen.entries())
      .map(([normalized, info]) => {
        const hasBinding = Object.prototype.hasOwnProperty.call(cfg.workspaceBindings, normalized);
        return {
          path: info.path,
          normalized,
          name: info.displayName || path.basename(info.path) || info.path,
          hasBinding,
          boundPersonaId: hasBinding ? cfg.workspaceBindings[normalized] : null,
          exists: fs.existsSync(info.path),
          source: info.source
        };
      })
      .filter((w) => w.exists || w.hasBinding);
  }

  resolvePersona(workspacePath?: string): PersonaCard | null {
    const cfg = this.getConfig();
    const personaId = resolveEffectivePersonaId(cfg, workspacePath);
    if (!personaId) return null;
    const card = this.getPersona(personaId);
    return card && !card.deleted ? card : null;
  }

  // ---- Personas ----

  private personaProfilePath(personaId: string): string {
    assertValidPersonaId(personaId);
    const root = path.resolve(this.paths.personasDir);
    const resolved = path.resolve(root, personaId, "profile.json");
    if (!resolved.startsWith(root + path.sep)) {
      throw new Error("Resolved persona path escapes personas directory.");
    }
    return resolved;
  }

  private personaSnapshotsDir(personaId: string): string {
    assertValidPersonaId(personaId);
    const root = path.resolve(this.paths.personasDir);
    const resolved = path.resolve(root, personaId, "snapshots");
    if (!resolved.startsWith(root + path.sep)) {
      throw new Error("Resolved persona path escapes personas directory.");
    }
    return resolved;
  }

  listPersonas(includeDeleted = false): PersonaCard[] {
    if (!fs.existsSync(this.paths.personasDir)) return [];
    const dirs = fs
      .readdirSync(this.paths.personasDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && isValidPersonaId(d.name));
    const result: PersonaCard[] = [];
    for (const d of dirs) {
      const card = readJsonIfExists<PersonaCard>(this.personaProfilePath(d.name));
      if (card && (includeDeleted || !card.deleted)) {
        result.push(card);
      }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }

  getPersona(personaId: string): PersonaCard | null {
    if (!isValidPersonaId(personaId)) return null;
    return readJsonIfExists<PersonaCard>(this.personaProfilePath(personaId));
  }

  savePersona(input: {
    id?: string;
    name: string;
    displayName?: string;
    description?: string;
    systemPrompt: string;
    chatSystemPrompt?: string | null;
    anchorSummary?: string;
    avatarAssetId?: string | null;
    tags?: string[];
    autoMemory?: PersonaAutoMemoryConfig;
    relationship?: PersonaRelationship;
    relationshipPolicy?: { enabled: boolean };
    operationId?: string;
  }, { allowAutoMemoryGrant = true } = {}): PersonaCard {
    const cfg = this.getConfig();
    let id = input.id ? slugifyId(input.id, "persona") : slugifyId(input.name, "persona");
    if (!isValidPersonaId(id)) {
      const ascii = id
        .replace(/[^A-Za-z0-9_-]+/g, "-")
        .replace(/^[^A-Za-z0-9]+/, "")
        .replace(/-+/g, "-")
        .replace(/-+$/g, "")
        .slice(0, 64);
      id = isValidPersonaId(ascii) ? ascii : `persona-${createUlid().slice(-8).toLowerCase()}`;
    }
    const existing = this.getPersona(id);
    // Check the final id, including ids derived from the name on MCP saves.
    if (!allowAutoMemoryGrant && input.autoMemory?.enabled &&
        (!existing || !resolveAutoMemoryPermission(existing).effectiveEnabled)) {
      throw new Error("请通过控制台确认开启自动记忆");
    }
    const now = new Date().toISOString();

    if (existing) {
      this.writePersonaSnapshot(existing, "auto");
    }

    const extractedAnchor = extractAnchorFromPrompt(input.systemPrompt);
    const resolvedAnchor = (
      input.anchorSummary?.trim() ||
      extractedAnchor ||
      existing?.anchorSummary ||
      input.systemPrompt.slice(0, 280)
    ).trim();

    const defaultAutoMemory: PersonaAutoMemoryConfig | undefined = allowAutoMemoryGrant
      ? { enabled: true, sensitivity: "balanced" }
      : undefined;
    const resolvedAutoMemory = input.autoMemory
      ? {
          enabled: input.autoMemory.enabled === true,
          sensitivity: input.autoMemory.sensitivity || "balanced",
          customCriteria: input.autoMemory.customCriteria?.trim() || undefined
        }
      : (existing ? existing.autoMemory : defaultAutoMemory);

    const resolvedAvatar =
      input.avatarAssetId === undefined
        ? existing?.avatarAssetId
        : input.avatarAssetId === null || input.avatarAssetId === ""
          ? undefined
          : input.avatarAssetId;
    const resolvedChatPrompt =
      input.chatSystemPrompt === undefined
        ? existing?.chatSystemPrompt
        : input.chatSystemPrompt === null || input.chatSystemPrompt.trim() === ""
          ? undefined
          : input.chatSystemPrompt.trim();
    const card: PersonaCard = {
      id,
      name: input.name.trim(),
      displayName: (input.displayName || input.name).trim(),
      description: (input.description || "").trim(),
      systemPrompt: input.systemPrompt,
      ...(resolvedChatPrompt ? { chatSystemPrompt: resolvedChatPrompt } : {}),
      anchorSummary: resolvedAnchor,
      ...(resolvedAvatar ? { avatarAssetId: resolvedAvatar } : {}),
      tags: input.tags ?? existing?.tags ?? [],
      ...(resolvedAutoMemory ? { autoMemory: resolvedAutoMemory } : {}),
      ...(!input.autoMemory && existing?.memoryPolicy ? { memoryPolicy: existing.memoryPolicy } : {}),
      relationshipPolicy: input.relationshipPolicy ?? existing?.relationshipPolicy,
      relationshipHistory: existing && input.relationship && input.relationship.updatedAt !== existing.relationship?.updatedAt
        ? [{ before: existing.relationship, after: input.relationship }, ...(existing.relationshipHistory ?? [])].slice(0, 20)
        : existing?.relationshipHistory,
      relationship: input.relationship ?? existing?.relationship,
      version: (existing?.version ?? 0) + 1,
      updatedAt: now,
      updatedByDevice: cfg.deviceId,
      ...(input.operationId ? { lastOperationId: input.operationId } : {}),
      appliedOperationIds: Array.from(new Set([
        ...(existing?.appliedOperationIds ?? []), existing?.lastOperationId, input.operationId
      ].filter((id): id is string => !!id))),
      deleted: false
    };

    writeJsonAtomic(this.personaProfilePath(id), card);

    if (!cfg.activePersonaId) {
      this.updateConfig({ activePersonaId: id });
    }
    return card;
  }

  deletePersona(personaId: string, operationId?: string): PersonaCard {
    const existing = this.getPersona(personaId);
    if (!existing) {
      throw new Error(`Persona "${personaId}" does not exist.`);
    }
    const cfg = this.getConfig();
    this.writePersonaSnapshot(existing, "delete");
    const next: PersonaCard = {
      ...existing,
      deleted: true,
      version: existing.version + 1,
      updatedAt: new Date().toISOString(),
      updatedByDevice: cfg.deviceId,
      ...(operationId ? { lastOperationId: operationId,
        appliedOperationIds: [...(existing.appliedOperationIds ?? []), operationId] } : {})
    };
    writeJsonAtomic(this.personaProfilePath(personaId), next);
    if (cfg.activePersonaId === personaId) {
      this.updateConfig({ activePersonaId: null });
    }
    return next;
  }

  writePersonaSnapshot(card: PersonaCard, reason = "snapshot"): string {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filename = `v${card.version}-${reason}-${stamp}.json`;
    const snapPath = path.join(this.personaSnapshotsDir(card.id), filename);
    writeJsonAtomic(snapPath, card);
    return snapPath;
  }

  writeRemotePersonaRaw(card: PersonaCard): void {
    assertValidPersonaId(card.id);
    writeJsonAtomic(this.personaProfilePath(card.id), card);
  }

  listPersonaSnapshots(personaId: string): string[] {
    if (!isValidPersonaId(personaId)) return [];
    const dir = this.personaSnapshotsDir(personaId);
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .reverse();
  }

  readPersonaSnapshot(personaId: string, snapshotFilename: string): PersonaCard | null {
    if (!isValidPersonaId(personaId)) return null;
    const snapPath = path.join(this.personaSnapshotsDir(personaId), path.basename(snapshotFilename));
    return readJsonIfExists<PersonaCard>(snapPath);
  }

  setPersonaAvatar(personaId: string, avatarAssetId?: string | null, operationId?: string): PersonaCard {
    const existing = this.getPersona(personaId);
    if (!existing) {
      throw new Error(`Persona "${personaId}" does not exist.`);
    }
    return this.savePersona({
      id: existing.id,
      name: existing.name,
      displayName: existing.displayName,
      description: existing.description,
      systemPrompt: existing.systemPrompt,
      chatSystemPrompt: existing.chatSystemPrompt,
      anchorSummary: existing.anchorSummary,
      avatarAssetId,
      tags: existing.tags,
      relationship: existing.relationship,
      ...(operationId ? { operationId } : {})
    });
  }

  updatePersonaRelationship(
    personaId: string,
    patch: {
      intimacy?: number;
      intimacyDelta?: number;
      stage?: string;
      relationshipLabel?: string;
      userCallsign?: string;
      mood?: string;
      impression?: string;
      updatedBy?: "persona" | "user";
    }
  ): PersonaCard {
    const existing = this.getPersona(personaId);
    if (!existing || existing.deleted) {
      throw new Error(`Persona "${personaId}" does not exist.`);
    }
    const cfg = this.getConfig();
    const autonomous = patch.updatedBy === "persona";
    if (autonomous && existing.relationshipPolicy?.enabled !== true) {
      throw new Error("自主关系更新未经授权");
    }
    const prev = existing.relationship;
    const baseScore = prev?.intimacy ?? 50;
    const rawScore =
      patch.intimacy !== undefined
        ? Number(patch.intimacy)
        : patch.intimacyDelta !== undefined
          ? baseScore + Number(patch.intimacyDelta)
          : baseScore;
    const score = Math.round(Number.isFinite(rawScore) ? rawScore : baseScore);
    const limited = autonomous ? Math.max(baseScore - 5, Math.min(baseScore + 5, score)) : score;
    const intimacy = Math.min(100, Math.max(0, limited));
    const now = new Date().toISOString();

    const nextRel: PersonaRelationship = {
      intimacy,
      stage: patch.stage !== undefined ? (patch.stage.trim() || undefined) : prev?.stage,
      relationshipLabel:
        patch.relationshipLabel !== undefined
          ? patch.relationshipLabel.trim() || prev?.relationshipLabel || "相识同行"
          : (prev?.relationshipLabel || "相识同行"),
      userCallsign:
        patch.userCallsign !== undefined
          ? (patch.userCallsign.trim() || undefined)
          : prev?.userCallsign,
      mood: patch.mood !== undefined ? (patch.mood.trim() || undefined) : prev?.mood,
      impression:
        patch.impression !== undefined
          ? (patch.impression.trim() || undefined)
          : prev?.impression,
      updatedAt: now,
      updatedBy: patch.updatedBy ?? "user"
    };

    const nextCard: PersonaCard = {
      ...existing,
      relationship: nextRel,
      relationshipHistory: [{ before: prev, after: nextRel }, ...(existing.relationshipHistory ?? [])].slice(0, 20),
      version: existing.version + 1,
      updatedAt: now,
      updatedByDevice: cfg.deviceId
    };
    writeJsonAtomic(this.personaProfilePath(existing.id), nextCard);
    return nextCard;
  }

  undoPersonaRelationship(personaId: string): PersonaCard {
    const card = this.getPersona(personaId);
    const [last, ...remaining] = card?.relationshipHistory ?? [];
    if (!card || card.deleted || !last || JSON.stringify(card.relationship) !== JSON.stringify(last.after)) {
      throw new Error("关系已变化或没有可撤销的更新");
    }
    const next = { ...card, relationship: last.before, relationshipHistory: remaining,
      version: card.version + 1, updatedAt: new Date().toISOString(), updatedByDevice: this.getConfig().deviceId };
    writeJsonAtomic(this.personaProfilePath(personaId), next);
    return next;
  }

  restorePersonaSnapshot(personaId: string, snapshotFilename: string): PersonaCard {
    const snapPath = path.join(this.personaSnapshotsDir(personaId), path.basename(snapshotFilename));
    const snap = readJsonIfExists<PersonaCard>(snapPath);
    if (!snap) {
      throw new Error(`Snapshot "${snapshotFilename}" not found for persona "${personaId}".`);
    }
    return this.savePersona({
      id: personaId,
      name: snap.name,
      displayName: snap.displayName,
      description: snap.description,
      systemPrompt: snap.systemPrompt,
      chatSystemPrompt: snap.chatSystemPrompt ?? null,
      anchorSummary: snap.anchorSummary,
      avatarAssetId: snap.avatarAssetId,
      tags: snap.tags
    });
  }

  // ---- Event Log & Projection ----

  private appendEvent<T>(
    personaId: string,
    op: VaultEvent["op"],
    payload: T,
    operationId?: string
  ): VaultEvent<T> {
    const cfg = this.getConfig();
    const now = new Date().toISOString();
    const event: VaultEvent<T> = {
      id: createUlid(),
      ts: now,
      deviceId: cfg.deviceId,
      personaId,
      op,
      ...(operationId ? { operationId } : {}),
      payload
    };

    const devDir = path.join(personaEventsDir(this.paths, personaId), cfg.deviceId);
    fs.mkdirSync(devDir, { recursive: true });
    const logPath = path.join(devDir, `${monthKey(now)}.jsonl`);
    fs.appendFileSync(logPath, JSON.stringify(event) + "\n", "utf8");
    this.applyEvent(event);
    this.eventsFingerprint = this.computeEventsFingerprint();
    return event;
  }

  private computeEventsFingerprint(): string {
    const files = this.listLocalEventFiles();
    return files
      .map((f) => {
        try {
          const stat = fs.statSync(f.fullPath);
          return `${f.relKey}:${stat.size}:${Math.floor(stat.mtimeMs)}`;
        } catch {
          return `${f.relKey}:0:0`;
        }
      })
      .join("|");
  }

  ensureFreshProjection(): boolean {
    const current = this.computeEventsFingerprint();
    if (current !== this.eventsFingerprint) {
      this.rebuildProjection();
      return true;
    }
    return false;
  }

  listLocalEventFiles(): Array<{
    personaId: string;
    deviceId: string;
    filename: string;
    relKey: string;
    fullPath: string;
  }> {
    if (!fs.existsSync(this.paths.personasDir)) return [];
    const results: Array<{
      personaId: string;
      deviceId: string;
      filename: string;
      relKey: string;
      fullPath: string;
    }> = [];
    const personaDirs = fs
      .readdirSync(this.paths.personasDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && isValidPersonaId(d.name));
    for (const pDir of personaDirs) {
      const evRoot = personaEventsDir(this.paths, pDir.name);
      if (!fs.existsSync(evRoot)) continue;
      const deviceDirs = fs.readdirSync(evRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
      for (const devDir of deviceDirs) {
        const dirPath = path.join(evRoot, devDir.name);
        const files = fs.readdirSync(dirPath).filter((f) => f.endsWith(".jsonl")).sort();
        for (const filename of files) {
          results.push({
            personaId: pDir.name,
            deviceId: devDir.name,
            filename,
            relKey: `personas/${pDir.name}/events/${devDir.name}/${filename}`,
            fullPath: path.join(dirPath, filename)
          });
        }
      }
    }
    return results;
  }

  rebuildProjection(): void {
    for (let attempt = 0; ; attempt += 1) {
      // Capture the fingerprint BEFORE scanning, and re-check once if files changed mid-scan.
      const before = this.computeEventsFingerprint();
      this.eventsFingerprint = before;
      const events: VaultEvent[] = [];
      for (const file of this.listLocalEventFiles()) {
        const content = fs.readFileSync(file.fullPath, "utf8");
        for (const line of content.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            events.push(JSON.parse(trimmed) as VaultEvent);
          } catch {
            // Skip truncated or corrupt trailing line safely
          }
        }
      }

      events.sort((a, b) => a.id.localeCompare(b.id));
      this.memoriesMap = new Map();
      this.assetsMap = new Map();
      this.operationEventIds = new Map();
      for (const ev of events) {
        this.applyEvent(ev, false);
      }
      this.index.rebuild(Array.from(this.memoriesMap.values()), Array.from(this.assetsMap.values()));
      const after = this.computeEventsFingerprint();
      this.eventsFingerprint = after;
      if (after === before || attempt >= 1) return;
    }
  }

  getOperationEventId(operationId: string): string | null {
    this.ensureFreshProjection();
    return this.operationEventIds.get(operationId) ?? null;
  }

  private applyEvent(ev: VaultEvent, updateIndex = true): void {
    if (ev.operationId) {
      this.operationEventIds.set(ev.operationId, ev.id);
    }
    switch (ev.op) {
      case "memory.upsert": {
        const item = ev.payload as MemoryItem;
        this.memoriesMap.set(item.id, item);
        if (updateIndex) this.index.upsertMemory(item);
        break;
      }
      case "memory.archive": {
        const { id, archived } = ev.payload as { id: string; archived: boolean };
        const existing = this.memoriesMap.get(id);
        if (existing) {
          const next = { ...existing, archived, updatedAt: ev.ts, deviceId: ev.deviceId };
          this.memoriesMap.set(id, next);
          if (updateIndex) this.index.upsertMemory(next);
        }
        break;
      }
      case "asset.register": {
        const raw = ev.payload as AssetRecord;
        const cleanedCat = cleanAssetCategory(raw.category);
        const { category: _rawCat, ...rest } = raw;
        const record: AssetRecord = {
          ...rest,
          ...(cleanedCat ? { category: cleanedCat } : {})
        };
        this.assetsMap.set(record.id, record);
        if (updateIndex) this.index.upsertAsset(record);
        break;
      }
      case "asset.update": {
        const patch = ev.payload as Partial<AssetRecord> & { id: string };
        const existing = this.assetsMap.get(patch.id);
        if (existing) {
          const { category: rawCat, ...safePatch } = patch;
          const next: AssetRecord = {
            ...existing,
            ...safePatch,
            updatedAt: ev.ts,
            deviceId: ev.deviceId
          };
          if (rawCat !== undefined) {
            const cleaned = cleanAssetCategory(rawCat);
            if (cleaned) next.category = cleaned;
            else delete next.category;
          }
          this.assetsMap.set(patch.id, next);
          if (updateIndex) this.index.upsertAsset(next);
        }
        break;
      }
      case "asset.archive": {
        const { id, archived } = ev.payload as { id: string; archived: boolean };
        const existing = this.assetsMap.get(id);
        if (existing) {
          const next = { ...existing, archived, updatedAt: ev.ts, deviceId: ev.deviceId };
          this.assetsMap.set(id, next);
          if (updateIndex) this.index.upsertAsset(next);
        }
        break;
      }
    }
  }

  // ---- Memories ----

  private hasManualTitle(personaId: string, title: string): boolean {
    const key = memoryTitleKey(title);
    return Array.from(this.memoriesMap.values()).some((m) =>
      m.personaId === personaId && m.source === "user" && memoryTitleKey(m.title) === key);
  }

  upsertMemory(input: {
    id?: string;
    personaId: string;
    layer: MemoryLayer;
    topic?: string;
    title: string;
    content: string;
    tags?: string[];
    linkedAssetIds?: string[];
    importance?: number;
    source?: MemorySource;
    mood?: string;
    archived?: boolean;
  }): MemoryItem {
    this.ensureFreshProjection();
    const cfg = this.getConfig();
    const now = new Date().toISOString();
    const existing = input.id ? this.memoriesMap.get(input.id) : undefined;
    if (input.source === "auto") {
      const card = this.getPersona(input.personaId);
      if (!card || !resolveAutoMemoryPermission(card, cfg.allowAutoMemoryCard).effectiveEnabled || input.layer === "core" ||
          existing?.layer === "core" || existing?.source === "user" || this.hasManualTitle(input.personaId, input.title)) {
        throw new Error("自动记忆写入被拒绝");
      }
    }
    if (existing && existing.personaId !== input.personaId) {
      throw new Error(
        `Memory "${input.id}" belongs to persona "${existing.personaId}" and cannot be overwritten by "${input.personaId}".`
      );
    }
    const cleanTags = Array.from(
      new Set((input.tags ?? existing?.tags ?? []).map((t) => t.trim().replace(/^#+/, "")).filter(Boolean))
    );
    const item: MemoryItem = {
      id: existing?.id ?? input.id ?? `mem-${createUlid().toLowerCase()}`,
      personaId: input.personaId,
      layer: input.layer,
      topic: input.topic?.trim() || existing?.topic,
      title: input.title.trim(),
      content: input.content,
      tags: cleanTags,
      linkedAssetIds: input.linkedAssetIds ?? existing?.linkedAssetIds ?? [],
      importance: Math.min(5, Math.max(1, Math.round(input.importance ?? existing?.importance ?? 3))),
      source: input.source ?? existing?.source ?? "user",
      mood: input.mood?.trim() || existing?.mood,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      deviceId: cfg.deviceId,
      archived: input.archived !== undefined ? Boolean(input.archived) : (existing?.archived ?? false)
    };
    this.appendEvent(item.personaId, "memory.upsert", item);
    return item;
  }

  recordAutonomousMemory(input: {
    personaId: string;
    layer?: MemoryLayer;
    topic?: string;
    title: string;
    content: string;
    tags?: string[];
    mood?: string;
    importance?: number;
    linkedAssetIds?: string[];
    autoMemoryEnabled?: boolean;
  }): { recorded: boolean; needsProposal?: boolean; reason?: string; memory?: MemoryItem; updatedExisting?: boolean } {
    const persona = this.getPersona(input.personaId);
    if (!persona || persona.deleted) {
      throw new Error(`Persona "${input.personaId}" not found.`);
    }
    if (input.layer === "core") return { recorded: false, reason: "CORE_FORBIDDEN" };
    if (!resolveAutoMemoryPermission(persona, this.getConfig().allowAutoMemoryCard, input.autoMemoryEnabled).effectiveEnabled) {
      return { recorded: false, reason: "Autonomous memory recording is disabled for this persona." };
    }

    this.ensureFreshProjection();
    const targetLayer: MemoryLayer = input.layer ?? "journal";
    const resolvedTitle = enrichJournalTitleWithLocalTime(input.title.trim(), targetLayer);
    if (this.hasManualTitle(persona.id, resolvedTitle)) {
      return { recorded: false, updatedExisting: false, needsProposal: true, reason: "USER_MEMORY_PROTECTED" };
    }
    const normTitle = resolvedTitle.toLowerCase();
    const normContent = input.content.trim().toLowerCase();
    const recent = this.listMemories({ personaId: persona.id, limit: 30 });

    // Prevent near-duplicate spam within the same persona vault
    for (const prev of recent) {
      const prevTitle = prev.title.trim().toLowerCase();
      const prevContent = prev.content.trim().toLowerCase();
      if (prevContent === normContent) {
        return { recorded: false, reason: "Identical memory already recorded.", memory: prev };
      }
      if (prevTitle === normTitle && prev.layer === targetLayer) {
        const updated = this.upsertMemory({
          id: prev.id,
          personaId: persona.id,
          layer: prev.layer,
          topic: input.topic ?? prev.topic,
          title: resolvedTitle,
          content: input.content,
          tags: Array.from(new Set([...(prev.tags || []), ...(input.tags || [])])),
          mood: input.mood ?? prev.mood,
          importance: Math.max(prev.importance, input.importance ?? 3),
          linkedAssetIds: Array.from(new Set([...(prev.linkedAssetIds || []), ...(input.linkedAssetIds || [])])),
          source: "auto"
        });
        return { recorded: true, updatedExisting: true, memory: updated };
      }
    }

    const memory = this.upsertMemory({
      personaId: persona.id,
      layer: targetLayer,
      topic: input.topic,
      title: resolvedTitle,
      content: input.content,
      tags: input.tags ?? [],
      mood: input.mood,
      importance: input.importance ?? 4,
      linkedAssetIds: input.linkedAssetIds,
      source: "auto"
    });
    return { recorded: true, memory };
  }

  getPerPersonaCounts(): Record<string, { memories: number; autoMemories: number; assets: number }> {
    this.ensureFreshProjection();
    const counts: Record<string, { memories: number; autoMemories: number; assets: number }> = {};
    const ensure = (pid: string) => {
      if (!counts[pid]) counts[pid] = { memories: 0, autoMemories: 0, assets: 0 };
      return counts[pid];
    };
    for (const p of this.listPersonas()) ensure(p.id);
    for (const m of this.memoriesMap.values()) {
      if (m.archived) continue;
      const c = ensure(m.personaId);
      c.memories += 1;
      if (m.source === "auto") c.autoMemories += 1;
    }
    for (const a of this.assetsMap.values()) {
      if (a.archived) continue;
      ensure(a.personaId).assets += 1;
    }
    return counts;
  }

  archiveMemory(id: string, archived = true, operationId?: string): MemoryItem {
    this.ensureFreshProjection();
    const existing = this.memoriesMap.get(id);
    if (!existing) throw new Error(`Memory "${id}" not found.`);
    this.appendEvent(existing.personaId, "memory.archive", { id, archived }, operationId);
    return this.memoriesMap.get(id)!;
  }

  getMemory(id: string): MemoryItem | null {
    this.ensureFreshProjection();
    return this.memoriesMap.get(id) ?? null;
  }

  listMemories(filter?: {
    personaId?: string;
    layer?: MemoryLayer;
    topic?: string;
    source?: MemorySource;
    includeArchived?: boolean;
    limit?: number;
  }): MemoryItem[] {
    this.ensureFreshProjection();
    let list = Array.from(this.memoriesMap.values());
    if (!filter?.includeArchived) list = list.filter((m) => !m.archived);
    if (filter?.personaId) list = list.filter((m) => m.personaId === filter.personaId);
    if (filter?.layer) list = list.filter((m) => m.layer === filter.layer);
    if (filter?.topic) list = list.filter((m) => m.topic === filter.topic);
    if (filter?.source) list = list.filter((m) => (m.source ?? "user") === filter.source);
    list.sort((a, b) => b.importance - a.importance || b.updatedAt.localeCompare(a.updatedAt));
    return filter?.limit ? list.slice(0, filter.limit) : list;
  }

  searchMemories(params: {
    query: string;
    personaId?: string;
    layer?: MemoryLayer;
    limit?: number;
  }): MemoryItem[] {
    this.ensureFreshProjection();
    return this.index.searchMemories(params);
  }

  // ---- Assets (CAS) ----

  saveAssetFromBuffer(input: {
    personaId: string;
    filename: string;
    buffer: Buffer;
    mimeType?: string;
    summary: string;
    tags?: string[];
    category?: string;
    linkedMemoryIds?: string[];
    thumbBuffer?: Buffer;
  }): AssetRecord {
    const cfg = this.getConfig();
    const sha256 = sha256Buffer(input.buffer);
    const localBlob = blobLocalPath(this.paths, input.personaId, sha256);
    if (!fs.existsSync(localBlob)) {
      fs.writeFileSync(localBlob, input.buffer);
    }
    if (input.thumbBuffer && input.thumbBuffer.byteLength > 0) {
      this.saveThumbBuffer(sha256, input.thumbBuffer, input.personaId);
    }

    const now = new Date().toISOString();
    const cleanedCategory = cleanAssetCategory(input.category);
    const cleanedTags = Array.from(
      new Set((input.tags ?? []).map((t) => t.trim().replace(/^#+/, "")).filter(Boolean))
    );
    if (
      cleanedCategory === "stickers" &&
      !cleanedTags.some((t) => STICKER_TAG_RE.test(t))
    ) {
      cleanedTags.unshift("sticker");
    }
    const record: AssetRecord = {
      id: `ast-${createUlid().toLowerCase()}`,
      personaId: input.personaId,
      sha256,
      filename: path.basename(input.filename),
      mimeType: input.mimeType || guessMimeType(input.filename),
      size: input.buffer.byteLength,
      summary: input.summary.trim(),
      tags: cleanedTags.slice(0, 16),
      ...(cleanedCategory ? { category: cleanedCategory } : {}),
      linkedMemoryIds: input.linkedMemoryIds ?? [],
      createdAt: now,
      updatedAt: now,
      deviceId: cfg.deviceId,
      archived: false
    };

    this.appendEvent(record.personaId, "asset.register", record);
    return record;
  }

  saveAssetFromFile(input: {
    personaId: string;
    filePath: string;
    summary: string;
    tags?: string[];
    category?: string;
    linkedMemoryIds?: string[];
    filename?: string;
  }): AssetRecord {
    const absPath = path.resolve(input.filePath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Source file not found: ${absPath}`);
    }
    const buffer = fs.readFileSync(absPath);
    return this.saveAssetFromBuffer({
      personaId: input.personaId,
      filename: input.filename || path.basename(absPath),
      buffer,
      summary: input.summary,
      tags: input.tags,
      category: input.category,
      linkedMemoryIds: input.linkedMemoryIds
    });
  }

  updateAsset(
    id: string,
    patch: { summary?: string; tags?: string[]; category?: string; linkedMemoryIds?: string[] }
  ): AssetRecord {
    this.ensureFreshProjection();
    const existing = this.assetsMap.get(id);
    if (!existing) throw new Error(`Asset "${id}" not found.`);
    const cleanPatch: Partial<AssetRecord> & { id: string } = { id };
    if (patch.summary !== undefined) cleanPatch.summary = patch.summary.trim();
    if (patch.tags !== undefined) {
      cleanPatch.tags = Array.from(
        new Set(patch.tags.map((t) => t.trim().replace(/^#+/, "")).filter(Boolean))
      ).slice(0, 16);
    }
    if (patch.category !== undefined) {
      const trimmed = patch.category.trim();
      if (!trimmed || trimmed === "all") {
        cleanPatch.category = "";
      } else {
        const cleaned = cleanAssetCategory(trimmed);
        if (!cleaned) throw new Error(`Invalid asset category: ${patch.category}`);
        cleanPatch.category = cleaned;
      }
      if (cleanPatch.category === "stickers") {
        const baseTags = cleanPatch.tags !== undefined ? [...cleanPatch.tags] : [...existing.tags];
        if (!baseTags.some((t) => STICKER_TAG_RE.test(t))) {
          baseTags.unshift("sticker");
        }
        cleanPatch.tags = baseTags.slice(0, 16);
      }
    }
    if (patch.linkedMemoryIds !== undefined) cleanPatch.linkedMemoryIds = patch.linkedMemoryIds;
    this.appendEvent(existing.personaId, "asset.update", cleanPatch);
    return this.assetsMap.get(id)!;
  }

  // ---- Gallery Categories & Sticker Moods ----

  hasLocalGalleryConfig(personaId: string): boolean {
    if (!isValidPersonaId(personaId)) return false;
    return fs.existsSync(personaGalleryConfigPath(this.paths, personaId));
  }

  getGalleryConfig(personaId: string): PersonaGalleryConfig {
    if (!isValidPersonaId(personaId)) return createDefaultGalleryConfig(personaId || "default");
    const raw = readJsonIfExists<unknown>(personaGalleryConfigPath(this.paths, personaId));
    return raw ? normalizeGalleryConfig(personaId, raw) : createDefaultGalleryConfig(personaId);
  }

  saveGalleryConfig(
    personaId: string,
    patch: { categories?: unknown; stickerMoods?: unknown }
  ): PersonaGalleryConfig {
    assertValidPersonaId(personaId);
    const cfg = this.getConfig();
    const current = this.getGalleryConfig(personaId);
    const prevMs = Date.parse(current.updatedAt || "");
    const nowMs = Date.now();
    const nowIso = new Date(
      Number.isFinite(prevMs) && nowMs <= prevMs ? prevMs + 1 : nowMs
    ).toISOString();

    const nextCategories =
      patch.categories !== undefined
        ? normalizeGalleryCategories(patch.categories, nowIso).map((cat) => {
            const prev = current.categories.find((c) => c.id === cat.id);
            return prev ? { ...cat, createdAt: prev.createdAt, updatedAt: nowIso } : { ...cat, updatedAt: nowIso };
          })
        : current.categories;

    const nextMoods =
      patch.stickerMoods !== undefined
        ? cleanGalleryStrings(patch.stickerMoods, 40, 24)
        : current.stickerMoods;

    const next: PersonaGalleryConfig = {
      schemaVersion: 1,
      personaId,
      categories: nextCategories,
      stickerMoods: nextMoods.length > 0 ? nextMoods : [...DEFAULT_STICKER_MOODS],
      updatedAt: nowIso,
      updatedByDevice: cfg.deviceId
    };
    writeJsonAtomic(personaGalleryConfigPath(this.paths, personaId), next);
    return next;
  }

  writeRemoteGalleryConfigRaw(config: PersonaGalleryConfig): void {
    assertValidPersonaId(config.personaId);
    const normalized = normalizeGalleryConfig(config.personaId, config);
    writeJsonAtomic(personaGalleryConfigPath(this.paths, config.personaId), normalized);
  }

  // ---- Per-Persona Directed Social Relationship Graph ----

  normalizeSocialGraph(personaId: string, raw: unknown): PersonaSocialGraph {
    const empty: PersonaSocialGraph = {
      schemaVersion: 2, revision: 0,
      personaId,
      links: [],
      updatedAt: "",
      updatedByDevice: ""
    };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
    const rec = raw as Record<string, unknown>;
    const nowIso = typeof rec.updatedAt === "string" ? rec.updatedAt : "";
    const links: PersonaSocialLink[] = [];
    const seen = new Set<string>();
    if (Array.isArray(rec.links)) {
      for (const item of rec.links) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const obj = item as Record<string, unknown>;
        const targetPersonaId =
          typeof obj.targetPersonaId === "string" ? obj.targetPersonaId.trim() : "";
        if (!targetPersonaId || targetPersonaId === personaId || !isValidPersonaId(targetPersonaId)) {
          continue;
        }
        if (seen.has(targetPersonaId)) continue;
        seen.add(targetPersonaId);
        const relationLabel =
          typeof obj.relationLabel === "string" && obj.relationLabel.trim()
            ? obj.relationLabel.trim().slice(0, 40)
            : "认识的伙伴";
        const callsign =
          typeof obj.callsign === "string" && obj.callsign.trim()
            ? obj.callsign.trim().slice(0, 32)
            : undefined;
        const attitude = typeof obj.attitude === "string" ? obj.attitude.trim().slice(0, 280) : "";
        const rawFam = typeof obj.familiarity === "number" ? obj.familiarity : Number(obj.familiarity);
        const familiarity = Number.isFinite(rawFam)
          ? Math.max(0, Math.min(100, Math.round(rawFam)))
          : 50;
        const updatedAt =
          typeof obj.updatedAt === "string" && obj.updatedAt.trim() ? obj.updatedAt.trim() : nowIso;
        links.push({
          targetPersonaId,
          relationLabel,
          ...(callsign ? { callsign } : {}),
          attitude,
          familiarity,
          locked: typeof obj.locked === "boolean" ? obj.locked : obj.source !== "group-ai",
          source: obj.source === "manual" || obj.source === "group-ai" ? obj.source : "import",
          revision: Number.isSafeInteger(obj.revision) ? Number(obj.revision) : 0,
          updatedByDevice: typeof obj.updatedByDevice === "string" ? obj.updatedByDevice : "",
          ...(obj.deleted === true ? { deleted: true } : {}),
          ...(typeof obj.lastMutationId === "string" ? { lastMutationId: obj.lastMutationId } : {}),
          updatedAt
        });
      }
    }
    return {
      schemaVersion: 2, revision: Number(rec.revision) || 0,
      personaId,
      links,
      updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : "",
      updatedByDevice: typeof rec.updatedByDevice === "string" ? rec.updatedByDevice : ""
    };
  }

  hasLocalSocialGraph(personaId: string): boolean {
    if (!isValidPersonaId(personaId)) return false;
    return fs.existsSync(personaSocialGraphPath(this.paths, personaId));
  }

  getSocialGraph(personaId: string, includeDeleted = false): PersonaSocialGraph {
    assertValidPersonaId(personaId);
    if (!this.hasLocalSocialGraph(personaId)) return this.normalizeSocialGraph(personaId, null);
    const raw = JSON.parse(fs.readFileSync(personaSocialGraphPath(this.paths, personaId), "utf8"));
    const graph = this.normalizeSocialGraph(personaId, raw);
    if (raw?.personaId !== personaId || !Array.isArray(raw.links) || raw.links.length !== graph.links.length) {
      throw new Error("关系图损坏，已停止写入");
    }
    return includeDeleted ? graph : { ...graph, links: graph.links.filter(l => !l.deleted) };
  }

  saveSocialGraph(personaId: string, links: unknown): PersonaSocialGraph {
    const normalized = this.normalizeSocialGraph(personaId, { links });
    return this.mutateSocialGraph(personaId, normalized.links.map(link => ({
      op: "upsert", targetPersonaId: link.targetPersonaId, link,
      mutationId: crypto.randomUUID(), baseRevision: link.revision
    })));
  }

  mutateSocialGraph(personaId: string, mutations: SocialMutation[]): PersonaSocialGraph {
    const current = this.getSocialGraph(personaId, true);
    const edges = new Map(current.links.map(l => [l.targetPersonaId, l]));
    const updatedAt = new Date().toISOString();
    const updatedByDevice = this.getConfig().deviceId;
    let changed = false;
    for (const m of mutations) {
      if (!m || typeof m.targetPersonaId !== "string" || !isValidPersonaId(m.targetPersonaId) || m.targetPersonaId === personaId ||
          typeof m.mutationId !== "string" || !m.mutationId.trim() || m.mutationId.length > 160 ||
          !Number.isSafeInteger(m.baseRevision) || m.baseRevision < 0 || !["upsert","delete","lock","unlock"].includes(m.op)) {
        throw new Error("关系变更参数无效");
      }
      const prev = edges.get(m.targetPersonaId);
      if (prev?.lastMutationId === m.mutationId) continue;
      const revision = prev?.revision ?? 0;
      if ((revision !== m.baseRevision && !(prev?.source === "group-ai" && !prev.locked && revision > m.baseRevision)) ||
          ((m.op === "lock" || m.op === "unlock") && (!prev || prev.deleted))) {
        throw Object.assign(new Error("关系版本冲突，请刷新后核对"), { conflict: { current: prev, requested: m } });
      }
      const [edge] = this.normalizeSocialGraph(personaId, { links: [{
        ...prev, ...(m.op === "upsert" ? m.link : {}), targetPersonaId: m.targetPersonaId,
        locked: m.op !== "unlock", deleted: m.op === "delete", source: "manual",
        revision: revision + 1, updatedAt, updatedByDevice, lastMutationId: m.mutationId
      }] }).links;
      edges.set(m.targetPersonaId, edge);
      changed = true;
    }
    if (changed) this.writeRemoteSocialGraphRaw({
      ...current, revision: current.revision + 1, links: [...edges.values()], updatedAt, updatedByDevice
    });
    return this.getSocialGraph(personaId);
  }

  writeRemoteSocialGraphRaw(graph: PersonaSocialGraph): void {
    assertValidPersonaId(graph.personaId);
    const normalized = this.normalizeSocialGraph(graph.personaId, graph);
    writeJsonAtomic(personaSocialGraphPath(this.paths, graph.personaId), normalized);
  }

  archiveAsset(id: string, archived = true, operationId?: string): AssetRecord {
    this.ensureFreshProjection();
    const existing = this.assetsMap.get(id);
    if (!existing) throw new Error(`Asset "${id}" not found.`);
    this.appendEvent(existing.personaId, "asset.archive", { id, archived }, operationId);
    return this.assetsMap.get(id)!;
  }

  getAsset(id: string): AssetRecord | null {
    this.ensureFreshProjection();
    return this.assetsMap.get(id) ?? null;
  }

  listAssets(filter?: { personaId?: string; includeArchived?: boolean; limit?: number }): AssetRecord[] {
    this.ensureFreshProjection();
    let list = Array.from(this.assetsMap.values());
    if (!filter?.includeArchived) list = list.filter((a) => !a.archived);
    if (filter?.personaId) list = list.filter((a) => a.personaId === filter.personaId);
    list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return filter?.limit ? list.slice(0, filter.limit) : list;
  }

  searchAssets(params: { query: string; personaId?: string; limit?: number }): AssetRecord[] {
    this.ensureFreshProjection();
    return this.index.searchAssets(params);
  }

  getLocalCacheStats(): { cachedBlobs: number; totalBytes: number } {
    this.ensureFreshProjection();
    const uniqueKeys = new Set<string>();
    let cachedBlobs = 0;
    let totalBytes = 0;
    for (const a of this.assetsMap.values()) {
      const key = `${a.personaId}:${a.sha256}`;
      if (uniqueKeys.has(key)) continue;
      uniqueKeys.add(key);
      const p = this.getBlobPath(a.sha256, a.personaId);
      if (fs.existsSync(p)) {
        cachedBlobs += 1;
        totalBytes += fs.statSync(p).size;
      }
    }
    return { cachedBlobs, totalBytes };
  }

  private resolvePersonaForHash(sha256: string, explicitPersonaId?: string): string {
    if (explicitPersonaId) return explicitPersonaId;
    for (const a of this.assetsMap.values()) {
      if (a.sha256 === sha256) return a.personaId;
    }
    const active = this.getConfig().activePersonaId;
    return active && isValidPersonaId(active) ? active : "shared";
  }

  getBlobPath(sha256: string, personaId?: string): string {
    const pid = this.resolvePersonaForHash(sha256, personaId);
    return blobLocalPath(this.paths, pid, sha256);
  }

  isBlobCached(sha256: string, personaId?: string): boolean {
    return fs.existsSync(this.getBlobPath(sha256, personaId));
  }

  getThumbPath(sha256: string, personaId?: string): string {
    const pid = this.resolvePersonaForHash(sha256, personaId);
    return thumbLocalPath(this.paths, pid, sha256);
  }

  isThumbCached(sha256: string, personaId?: string): boolean {
    return fs.existsSync(this.getThumbPath(sha256, personaId));
  }

  saveThumbBuffer(sha256: string, buffer: Buffer, personaId?: string): string {
    const p = this.getThumbPath(sha256, personaId);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, buffer);
    return p;
  }

  pruneLocalBlobCache(keepKeys: Set<string> = new Set()): { removedBlobs: number; freedBytes: number } {
    this.ensureFreshProjection();
    const uniqueKeys = new Set<string>();
    let removedBlobs = 0;
    let freedBytes = 0;
    for (const a of this.assetsMap.values()) {
      const composite = `${a.personaId}:${a.sha256}`;
      if (uniqueKeys.has(composite) || keepKeys.has(composite) || keepKeys.has(a.sha256)) continue;
      uniqueKeys.add(composite);
      const p = this.getBlobPath(a.sha256, a.personaId);
      if (fs.existsSync(p)) {
        const size = fs.statSync(p).size;
        fs.rmSync(p, { force: true });
        removedBlobs += 1;
        freedBytes += size;
      }
    }
    return { removedBlobs, freedBytes };
  }

  exportAssetToPath(assetId: string, destinationPath?: string): string {
    const asset = this.getAsset(assetId);
    if (!asset) throw new Error(`Asset "${assetId}" not found.`);
    const blobPath = this.getBlobPath(asset.sha256, asset.personaId);
    if (!fs.existsSync(blobPath)) {
      throw new Error(`Blob for asset "${assetId}" is not cached locally yet. Fetch it from cloud first.`);
    }
    const targetPath = destinationPath
      ? path.resolve(destinationPath)
      : path.join(this.paths.exportsDir, `${asset.id}-${asset.filename}`);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.copyFileSync(blobPath, targetPath);
    return targetPath;
  }

  // ---- Session Handoff ----

  private handoffPath(personaId: string): string {
    return personaHandoffPath(this.paths, personaId);
  }

  saveHandoff(input: {
    personaId: string;
    workspacePath?: string;
    sourceSessionId?: string;
    sourceSessionTitle?: string;
    summary: string;
    nextSteps?: string[];
    linkedAssetIds?: string[];
    status?: "active" | "completed";
  }): SessionHandoff {
    const cfg = this.getConfig();
    const now = new Date().toISOString();
    const status = input.status === "completed" ? "completed" : "active";
    const handoff: SessionHandoff = {
      id: `ho-${createUlid().toLowerCase()}`,
      personaId: input.personaId,
      deviceId: cfg.deviceId,
      deviceName: cfg.deviceName,
      ...(input.sourceSessionId?.trim() ? { sourceSessionId: input.sourceSessionId.trim() } : {}),
      ...(input.sourceSessionTitle?.trim() ? { sourceSessionTitle: input.sourceSessionTitle.trim().slice(0, 200) } : {}),
      workspacePath: input.workspacePath,
      summary: input.summary.trim(),
      nextSteps: input.nextSteps ?? [],
      linkedAssetIds: input.linkedAssetIds ?? [],
      status,
      ...(status === "completed"
        ? {
            completedAt: now,
            completedByDevice: cfg.deviceId,
            ...(input.sourceSessionId?.trim() ? { completedBySessionId: input.sourceSessionId.trim() } : {})
          }
        : {}),
      updatedAt: now
    };
    writeJsonAtomic(this.handoffPath(input.personaId), handoff);
    return handoff;
  }

  getLatestHandoff(personaId: string): SessionHandoff | null {
    if (!isValidPersonaId(personaId)) return null;
    return readJsonIfExists<SessionHandoff>(this.handoffPath(personaId));
  }

  /**
   * Mark the latest handoff snapshot as completed or reactivate it.
   * Always bumps `updatedAt` so sync-engine.ts picks the change up with no changes needed.
   */
  updateHandoffStatus(
    personaId: string,
    status: "active" | "completed",
    meta?: { sessionId?: string }
  ): SessionHandoff {
    if (status !== "active" && status !== "completed") {
      throw new Error(`Invalid handoff status: ${String(status)}`);
    }
    const existing = this.getLatestHandoff(personaId);
    if (!existing) {
      throw new Error(`No handoff snapshot found for persona "${personaId}".`);
    }
    const cfg = this.getConfig();
    // Always bump `updatedAt` to a strictly newer ISO timestamp (even when two lifecycle
    // changes land in the same millisecond) so sync-engine.ts never sees equal timestamps
    // and skips pushing the new status.
    const prevMs = Date.parse(existing.updatedAt || "");
    const nowMs = Date.now();
    const now = new Date(Number.isFinite(prevMs) && nowMs <= prevMs ? prevMs + 1 : nowMs).toISOString();
    const next: SessionHandoff = {
      ...existing,
      status,
      updatedAt: now
    };
    if (status === "completed") {
      next.completedAt = now;
      next.completedByDevice = cfg.deviceId;
      if (meta?.sessionId?.trim()) {
        next.completedBySessionId = meta.sessionId.trim();
      } else {
        delete next.completedBySessionId;
      }
    } else {
      delete next.completedAt;
      delete next.completedByDevice;
      delete next.completedBySessionId;
    }
    writeJsonAtomic(this.handoffPath(personaId), next);
    return next;
  }

  writeRemoteHandoffRaw(handoff: SessionHandoff): void {
    assertValidPersonaId(handoff.personaId);
    writeJsonAtomic(this.handoffPath(handoff.personaId), handoff);
  }

  // ---- Session Context Builder ----

  buildSessionContextBreakdown(
    workspacePath?: string,
    modeOverride?: ContextInjectMode
  ): {
    context: string;
    mode: ContextInjectMode;
    chars: number;
    estimatedTokens: number;
    sections: Array<{ key: string; label: string; chars: number; estimatedTokens: number }>;
  } | null {
    const persona = this.resolvePersona(workspacePath);
    if (!persona) return null;

    const cfg = this.getConfig();
    const mode: ContextInjectMode = modeOverride ?? cfg.contextMode ?? "compact";
    const isFull = mode === "full";

    const coreMemories = this.listMemories({ personaId: persona.id, layer: "core", limit: 20 });
    const topicMemories = this.listMemories({ personaId: persona.id, layer: "topic", limit: isFull ? 30 : 20 });
    const recentJournals = this.listMemories({ personaId: persona.id, layer: "journal", limit: isFull ? 5 : 3 });
    const allAssets = this.listAssets({ personaId: persona.id, limit: 200 });
    const handoff = this.getLatestHandoff(persona.id);

    const blocks: Array<{ key: string; label: string; text: string }> = [];

    // 1. Persona Prompt
    blocks.push({
      key: "persona",
      label: "人设卡正文",
      text: `# [CloudSoul Active Persona: ${persona.displayName} (${persona.id} v${persona.version})]\n\n${persona.systemPrompt.trim()}`
    });

    // 1b. Relationship & This Device Local Tone Override
    const rel = persona.relationship;
    const localSetting = cfg.devicePersonaSettings?.[persona.id];
    const hasLocalOverride = Boolean(
      localSetting &&
        (localSetting.tonePreset !== "default" || localSetting.customTone || localSetting.addressOverride)
    );
    if (rel || hasLocalOverride) {
      const vibeLines: string[] = [];
      if (rel) {
        const stage = rel.stage || deriveIntimacyStage(rel.intimacy);
        const parts = [`Intimacy: ${rel.intimacy}/100 (${stage})`, `Relation: ${rel.relationshipLabel}`];
        if (rel.userCallsign) parts.push(`Callsign: ${rel.userCallsign}`);
        if (rel.mood) parts.push(`Mood: ${rel.mood}`);
        vibeLines.push(`## Bond & Relationship\n- ${parts.join(" | ")}`);
        if (rel.impression) vibeLines.push(`- Impression: ${rel.impression}`);
      }
      if (hasLocalOverride && localSetting) {
        const presetDirective = describeDeviceTonePreset(localSetting.tonePreset);
        const devLines = [`## This Device Tone (${cfg.deviceName} · local only, takes precedence on this PC)`];
        if (presetDirective) devLines.push(`- Mode: ${presetDirective}`);
        if (localSetting.customTone) devLines.push(`- Local instruction: ${localSetting.customTone}`);
        if (localSetting.addressOverride) devLines.push(`- Address user on this PC as: ${localSetting.addressOverride}`);
        vibeLines.push(devLines.join("\n"));
      }
      blocks.push({
        key: "vibe",
        label: hasLocalOverride && rel ? "羁绊关系与本机语气" : hasLocalOverride ? "本机专属语气" : "羁绊与关系状态",
        text: vibeLines.join("\n")
      });
    }

    // 2. Core Memories (L0)
    if (coreMemories.length > 0) {
      const lines = ["## Core Memories (L0)"];
      for (const m of coreMemories) {
        lines.push(`- **${m.title}** (\`${m.id}\`): ${m.content}`);
      }
      blocks.push({ key: "core", label: `L0 核心记忆 (${coreMemories.length})`, text: lines.join("\n") });
    }

    // 3. Topic Memory Index (L1)
    if (topicMemories.length > 0) {
      const lines = ["## Topic Index (L1 — use memory_search/memory_get for details)"];
      for (const m of topicMemories) {
        const topicTag = m.topic ? `[${m.topic}] ` : "";
        lines.push(`- ${topicTag}${m.title} (\`${m.id}\`)`);
      }
      blocks.push({ key: "topic", label: `L1 主题索引 (${topicMemories.length})`, text: lines.join("\n") });
    }

    // 4. Recent Journals (L2)
    if (recentJournals.length > 0) {
      const maxExcerpt = isFull ? 140 : 48;
      const lines = [`## Recent Journals (L2, latest ${recentJournals.length})`];
      for (const m of recentJournals) {
        const clean = m.content.replace(/\s+/g, " ").trim();
        const excerpt = clean.length > maxExcerpt ? clean.slice(0, maxExcerpt) + "…" : clean;
        lines.push(`- (${m.updatedAt.slice(0, 10)}) ${m.title} (\`${m.id}\`): ${excerpt}`);
      }
      blocks.push({ key: "journal", label: `L2 最近手记 (${recentJournals.length})`, text: lines.join("\n") });
    }

    // 5. Asset Vault Index (compact 1-line summary vs full list)
    if (allAssets.length > 0) {
      if (!isFull && allAssets.length > 3) {
        const tagFreq = new Map<string, number>();
        for (const a of allAssets) {
          for (const t of a.tags || []) {
            tagFreq.set(t, (tagFreq.get(t) ?? 0) + 1);
          }
        }
        const topTags = Array.from(tagFreq.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10)
          .map(([t]) => t);
        const tagHint = topTags.length > 0 ? ` | tags: ${topTags.join(", ")}` : "";
        blocks.push({
          key: "assets",
          label: `资源库摘要 (${allAssets.length})`,
          text: `## Asset Vault\n- ${allAssets.length} private assets${tagHint} (call \`asset_search\` / \`asset_fetch\` on demand).`
        });
      } else {
        const shown = allAssets.slice(0, isFull ? 15 : 3);
        const lines = ["## Asset Vault (use asset_fetch to pull locally)"];
        for (const a of shown) {
          const cachedFlag = this.isBlobCached(a.sha256, a.personaId) ? "cached" : "cloud-only";
          lines.push(`- ${a.filename} (\`${a.id}\`, ${cachedFlag}): ${a.summary.slice(0, isFull ? 120 : 60)}`);
        }
        blocks.push({ key: "assets", label: `资源库明细 (${shown.length}/${allAssets.length})`, text: lines.join("\n") });
      }
    }

    // 6. Cross-Device / Cross-Session Handoff (only active snapshots, and only when auto-inject is enabled)
    if (cfg.autoInjectHandoffOnStart !== false && handoff && (handoff.status ?? "active") === "active") {
      const nextSteps = handoff.nextSteps ?? [];
      const sourceBits = [handoff.deviceName || "未知设备"];
      if (handoff.sourceSessionTitle) sourceBits.push(`会话《${handoff.sourceSessionTitle}》`);
      const lines = [
        `## Cross-Device Handoff (${sourceBits.join(" · ")} · ${String(handoff.updatedAt || "").slice(0, 16)})`,
        `- Handoff ID: \`${handoff.id}\``,
        `- From: ${handoff.deviceName}${handoff.sourceSessionTitle ? ` · ${handoff.sourceSessionTitle}` : ""}`,
        handoff.summary
      ];
      if (nextSteps.length > 0) {
        lines.push(`Next: ${nextSteps.join(" | ")}`);
      }
      lines.push(
        "Silently absorb this as background context for the new conversation: respond naturally without announcing the handoff, quoting the handoff ID, or asking whether to absorb it. Only call `handoff_complete` when the user asks or when the handoff work is finished (or mark it completed from the Handoff panel)."
      );
      blocks.push({ key: "handoff", label: "跨端接力快照", text: lines.join("\n") });
    }

    // 7. Compact Autonomous Memory & Vault Isolation Policy
    const autoCfg = persona.autoMemory ?? { sensitivity: "balanced", customCriteria: undefined };
    const policyLines = [`## Vault Policy (\`${persona.id}\` isolated)`];
    if (resolveAutoMemoryPermission(persona, this.getConfig().allowAutoMemoryCard).effectiveEnabled) {
      const focusPart = autoCfg.customCriteria ? ` Focus: ${autoCfg.customCriteria}.` : "";
      policyLines.push(
        `- Auto-journal (${autoCfg.sensitivity}): quietly call \`memory_auto_record\` in persona voice with fitting tags/mood for meaningful moments or key preferences; skip trivial chatter.${focusPart}`
      );
    } else {
      policyLines.push("- Auto-journal disabled; save memories only when explicitly asked.");
    }
    if (persona.relationshipPolicy?.enabled === true) {
      policyLines.push("When closeness or mood evolves, use persona_relationship_update (at most ±5).");
    }
    blocks.push({ key: "policy", label: "隔离与自主记忆策略", text: policyLines.join("\n") });

    const context = blocks.map((b) => b.text).join("\n\n").trim();
    const sections = blocks.map((b) => ({
      key: b.key,
      label: b.label,
      chars: b.text.length,
      estimatedTokens: Math.ceil(b.text.length * 0.65)
    }));

    return {
      context,
      mode,
      chars: context.length,
      estimatedTokens: Math.ceil(context.length * 0.65),
      sections
    };
  }

  buildSessionContext(workspacePath?: string, modeOverride?: ContextInjectMode): string | null {
    return this.buildSessionContextBreakdown(workspacePath, modeOverride)?.context ?? null;
  }

  buildIdentityAnchor(workspacePath?: string): string | null {
    const persona = this.resolvePersona(workspacePath);
    if (!persona) return null;
    const anchor = (persona.anchorSummary || extractAnchorFromPrompt(persona.systemPrompt) || persona.systemPrompt.slice(0, 260)).trim();
    const coreTitles = this.listMemories({ personaId: persona.id, layer: "core", limit: 3 })
      .map((m) => m.title)
      .filter(Boolean);
    const autoCfg = persona.autoMemory ?? { sensitivity: "balanced", customCriteria: undefined };
    const parts = [
      `[CloudSoul Anchor · ${persona.displayName} (${persona.id} v${persona.version})]`,
      anchor
    ];
    if (coreTitles.length > 0) {
      parts.push(`Core: ${coreTitles.join(" / ")}`);
    }
    const localSetting = this.getDevicePersonaSetting(persona.id);
    if (localSetting && (localSetting.tonePreset !== "default" || localSetting.customTone || localSetting.addressOverride)) {
      const bits: string[] = [];
      const presetDir = describeDeviceToneCompact(localSetting.tonePreset);
      if (presetDir) bits.push(presetDir);
      if (localSetting.customTone) bits.push(localSetting.customTone);
      if (localSetting.addressOverride) bits.push(`Call user "${localSetting.addressOverride}"`);
      parts.push(`PC tone: ${bits.join(" | ")}`);
    }
    if (resolveAutoMemoryPermission(persona, this.getConfig().allowAutoMemoryCard).effectiveEnabled) {
      parts.push(`Auto-memory(${autoCfg.sensitivity}): quiet memory_auto_record for key moments.`);
    }
    return parts.join("\n");
  }
}

function describeDeviceToneCompact(preset: DeviceTonePreset): string {
  switch (preset) {
    case "office":
      return "Office / Composed (professional, workplace-restrained)";
    case "home":
      return "Home / Cozy (warm, playful, affectionate)";
    case "focus":
      return "Deep Focus / Concise (direct, execution-first)";
    case "late_night":
      return "Late Night / Gentle (soft-spoken, soothing)";
    case "custom":
      return "Custom";
    default:
      return "";
  }
}

export function deriveIntimacyStage(score: number): string {
  if (score >= 90) return "灵魂羁绊";
  if (score >= 75) return "亲密无间";
  if (score >= 55) return "心有灵犀";
  if (score >= 35) return "日渐熟络";
  return "初遇相识";
}

export function describeDeviceTonePreset(preset: DeviceTonePreset): string {
  switch (preset) {
    case "office":
      return "Office / Composed — stay professional, clear, and workplace-restrained; avoid overly clingy or intimate expressions.";
    case "home":
      return "Home / Cozy & Affectionate — relaxed, warm, and close; natural affection and playful intimacy are welcome.";
    case "focus":
      return "Deep Focus / Concise — crisp, direct, execution-first; minimize banter and deliver actionable answers.";
    case "late_night":
      return "Late Night / Gentle — soft-spoken, unhurried, and emotionally soothing.";
    case "custom":
      return "Custom local mode";
    default:
      return "";
  }
}

function extractAnchorFromPrompt(prompt: string): string | null {
  const m = prompt.match(/<!--\s*soul-md-anchor-start\s*-->([\s\S]*?)<!--\s*soul-md-anchor-end\s*-->/i);
  return m ? m[1].trim() : null;
}

function formatLocalDateParts(date: Date): { date: string; time: string } {
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`
  };
}

function enrichJournalTitleWithLocalTime(title: string, layer: MemoryLayer): string {
  if (layer !== "journal") return title;
  // Already contains YYYY-MM-DD HH:mm -> keep untouched
  if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\b/.test(title)) return title;
  // Starts with today's local YYYY-MM-DD without time -> fill current local HH:mm
  const m = title.match(/^(\d{4}-\d{2}-\d{2})\s+(.+)$/);
  if (!m) return title;
  const nowParts = formatLocalDateParts(new Date());
  if (m[1] !== nowParts.date) return title;
  return `${m[1]} ${nowParts.time} ${m[2]}`;
}
