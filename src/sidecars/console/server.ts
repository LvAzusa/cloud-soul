import { resolveAutoMemoryPermission } from "../../types.js";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SocialMutation, ContextInjectMode, DeviceTonePreset, MemoryLayer, MemorySource, PersonaAutoMemoryConfig, S3Config, SyncReport, ThemeSettings } from "../../types.js";
import { decodePairingCode } from "../../storage/config.js";
import { isValidPersonaId } from "../../storage/paths.js";
import { VaultStore } from "../../storage/vault-store.js";
import { ObjectStoragePreconditionError, S3ObjectStorage } from "../../sync/object-storage.js";
import { inspectDesktopProjections, rebuildAllDesktopProjections } from "../../sync/projections.js";
import {
  PWA_CONFIG_REL_KEY,
  PwaConfigError,
  analyzeReferenceVoiceClip,
  buildUpdatedPwaRuntimeConfig,
  checkPwaDeploymentHealth,
  createDefaultPwaRuntimeConfig,
  createGeminiCustomVoice,
  createQwenCustomVoice,
  fetchProviderModels,
  generatePwaConfigKey,
  generateVapidKeyPair,
  getPwaConfigKeyHint,
  importExistingApiProfilesFromConfig,
  listGeminiCustomVoices,
  listQwenCustomVoices,
  listPwaApprovals,
  loadPwaRuntimeConfig,
  readWranglerR2Summary,
  redactPwaRuntimeConfig,
  resolveProfileBaseUrlForSlot,
  resolvePwaApprovalRequest,
  savePwaRuntimeConfig,
  syncWranglerR2Config,
  testPwaLlmEndpoint,
  testPwaTtsEndpoint,
  upsertDevVarsKey,
  type PwaApiProfile,
  type PwaApiProfileKind,
  type PwaLlmEndpoint,
  type PwaRuntimeConfig,
  type PwaRuntimeConfigUpdate,
  type PwaTtsConfig,
  type PwaTtsEmotionMode,
  type PwaTtsFallbackConfig,
  type PwaTtsProvider
} from "../../sync/pwa-config.js";
import { CloudSyncEngine } from "../../sync/sync-engine.js";
import { listDesktopPushSubscriptions, sendDesktopTestWebPush } from "../../sync/web-push.js";
import { classifyDesktopAssets, type DesktopClassifyItemInput } from "./gallery-classifier.js";
import {
  DEFAULT_RECENT_CHAT_MESSAGES,
  DEFAULT_RECENT_JOURNALS,
  extractRecentTranscriptMessages,
  readActiveConversationPointer,
  selectLatestJournals,
  summarizeDesktopHandoff,
  type CloudSessionIndexEntry,
  type CloudSessionPayloadLite
} from "./handoff-summarizer.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONSOLE_DIR = path.resolve(__dirname, "../../../sidecars/console");
const ASSETS_DIR = path.resolve(__dirname, "../../../assets");
const STATIC_FILES: Record<string, { filePath: string; contentType: string }> = {
  "/": { filePath: path.join(CONSOLE_DIR, "index.html"), contentType: "text/html; charset=utf-8" },
  "/index.html": { filePath: path.join(CONSOLE_DIR, "index.html"), contentType: "text/html; charset=utf-8" },
  "/styles.css": { filePath: path.join(CONSOLE_DIR, "styles.css"), contentType: "text/css; charset=utf-8" },
  "/theme-studio.js": { filePath: path.join(CONSOLE_DIR, "theme-studio.js"), contentType: "application/javascript; charset=utf-8" },
  "/app.js": { filePath: path.join(CONSOLE_DIR, "app.js"), contentType: "application/javascript; charset=utf-8" },
  "/logo.svg": { filePath: path.join(ASSETS_DIR, "logo.svg"), contentType: "image/svg+xml" }
};

const PORT = parseInt(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || process.env.PORT || "18920", 10);
const UI_TOKEN = (
  process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN ||
  process.env.ANTIGRAVITY_SIDECAR_AUTH_TOKEN ||
  process.env.ANTIGRAVITY_SIDECAR_WEB_TOKEN ||
  ""
).trim();

const store = new VaultStore();
const MAX_BODY_BYTES = 35 * 1024 * 1024; // 35 MB for base64 file uploads

const ALLOWED_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);
const ALLOWED_ORIGINS = new Set([
  `http://127.0.0.1:${PORT}`,
  `http://localhost:${PORT}`
]);
const INERT_RASTER_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/heic",
  "image/heif"
]);

function parseAllowedHostHeader(raw: string | undefined): string | null {
  const value = (raw || "").trim().toLowerCase();
  if (!value) return null;
  const match = value.match(/^(\[[0-9a-f:]+\]|[^:]+)(?::(\d{1,5}))?$/i);
  if (!match) return null;
  if (!ALLOWED_HOSTNAMES.has(match[1])) return null;
  if (match[2] !== undefined) {
    const port = Number(match[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  }
  return match[1];
}

function isAllowedHostHeader(header: string | string[] | undefined): boolean {
  const raw = Array.isArray(header) ? header[0] : header;
  return parseAllowedHostHeader(raw) !== null;
}

function isAllowedOrigin(origin: string | string[] | undefined): boolean {
  if (origin === undefined) return true;
  const raw = Array.isArray(origin) ? origin[0] : origin;
  return ALLOWED_ORIGINS.has(String(raw || "").trim().toLowerCase());
}

function hasRequestBody(req: http.IncomingMessage): boolean {
  const rawLength = req.headers["content-length"];
  const length = Number(Array.isArray(rawLength) ? rawLength[0] : rawLength);
  if (Number.isFinite(length) && length > 0) return true;
  const transferEncoding = req.headers["transfer-encoding"];
  return Boolean(transferEncoding && String(transferEncoding).trim());
}

function hasJsonContentType(req: http.IncomingMessage): boolean {
  const raw = req.headers["content-type"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" && value.trim().toLowerCase().startsWith("application/json");
}

function safeInertRasterMime(value: string | undefined | null): string {
  const clean = String(value || "").split(";")[0].trim().toLowerCase();
  return INERT_RASTER_MIMES.has(clean) ? clean : "application/octet-stream";
}

function safeHeaderFilename(filename: string): string {
  const cleaned = String(filename || "download")
    .replace(/[\u0000-\u001f\u007f"\\]/g, "_")
    .trim()
    .slice(0, 180) || "download";
  return encodeURIComponent(cleaned);
}

function decodePathSegment(raw: string, label = "path"): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new PwaConfigError(`Invalid URL encoding in ${label}.`, 400);
  }
}

function requireValidPersonaId(value: string, label = "personaId"): string {
  if (!isValidPersonaId(value)) {
    throw new PwaConfigError(`Invalid ${label}.`, 400);
  }
  return value;
}

function validateOptionalPersonaId(value: unknown, label = "personaId"): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || !isValidPersonaId(value)) {
    throw new PwaConfigError(`Invalid ${label}.`, 400);
  }
  return value;
}

function normalizedOrigin(value: string | undefined | null): string | null {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;
  try {
    return new URL(raw).origin.toLowerCase();
  } catch {
    return null;
  }
}

let syncInFlight: Promise<SyncReport> | null = null;
let autoSyncTimer: ReturnType<typeof setInterval> | null = null;

function runSerializedSync(): Promise<SyncReport> {
  if (syncInFlight) return syncInFlight;
  const engine = CloudSyncEngine.fromStore(store);
  syncInFlight = engine.syncAll().finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}

/**
 * Approval mutations must be followed by a sync that starts after the mutation. If an older
 * sync is still running, wait for it first instead of incorrectly reusing its promise.
 */
async function runSyncAfterMutation(): Promise<SyncReport> {
  if (syncInFlight) {
    try {
      await syncInFlight;
    } catch {
      // The new sync below will record and surface its own result.
    }
  }
  return runSerializedSync();
}

function scheduleBackgroundAutoSync(): void {
  if (autoSyncTimer) {
    clearInterval(autoSyncTimer);
    autoSyncTimer = null;
  }
  const cfg = store.getConfig();
  const minutes = Number(cfg.autoSyncIntervalMinutes ?? 5);
  if (!Number.isFinite(minutes) || minutes <= 0) return;

  const intervalMs = Math.max(60_000, Math.round(minutes * 60_000));
  autoSyncTimer = setInterval(() => {
    const latest = store.getConfig();
    if (!latest.s3 || syncInFlight) return;
    runSerializedSync().catch(() => {
      // Errors are recorded in sync-state.json automatically
    });
  }, intervalMs);
  autoSyncTimer.unref();
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  });
  res.end(JSON.stringify(data));
}

function sendError(res: http.ServerResponse, status: number, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  sendJson(res, status, { ok: false, error: message });
}

function readJsonBody<T = Record<string, unknown>>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request payload too large (max 35 MB)."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8").trim();
        resolve((text ? JSON.parse(text) : {}) as T);
      } catch {
        reject(new Error("Invalid JSON request body."));
      }
    });
    req.on("error", reject);
  });
}

function isAuthorized(req: http.IncomingMessage, url: URL): boolean {
  if (!UI_TOKEN) return true;
  const headerToken = String(req.headers["x-sidecar-token"] || req.headers["authorization"] || "")
    .replace(/^Bearer\s+/i, "")
    .trim();
  const queryToken = url.searchParams.get("token") || "";
  const safeEqual = (a: string, b: string): boolean => {
    const aBuf = Buffer.from(a, "utf8");
    const bBuf = Buffer.from(b, "utf8");
    if (aBuf.length !== bBuf.length) return false;
    return crypto.timingSafeEqual(aBuf, bBuf);
  };
  return safeEqual(headerToken, UI_TOKEN) || safeEqual(queryToken, UI_TOKEN);
}

function getRedactedStatus() {
  store.ensureFreshProjection();
  const cfg = store.getConfig();
  const state = store.getSyncState();
  const activePersona = cfg.activePersonaId ? store.getPersona(cfg.activePersonaId) : null;
  const cacheStats = store.getLocalCacheStats();
  return {
    deviceId: cfg.deviceId,
    deviceName: cfg.deviceName,
    vaultId: cfg.vaultId,
    dataDir: store.paths.rootDir,
    activePersonaId: cfg.activePersonaId,
    activePersona: activePersona && !activePersona.deleted ? activePersona : null,
    workspaceBindings: cfg.workspaceBindings,
    autoSyncOnStart: cfg.autoSyncOnStart,
    autoSyncIntervalMinutes: cfg.autoSyncIntervalMinutes ?? 5,
    contextMode: cfg.contextMode ?? "compact",
    autoInjectHandoffOnStart: cfg.autoInjectHandoffOnStart !== false,
    devicePersonaSettings: cfg.devicePersonaSettings ?? {},
    theme: cfg.theme ?? null,
    isSyncing: Boolean(syncInFlight),
    s3: cfg.s3
      ? {
          configured: true,
          endpoint: cfg.s3.endpoint,
          region: cfg.s3.region,
          bucket: cfg.s3.bucket,
          prefix: cfg.s3.prefix,
          forcePathStyle: cfg.s3.forcePathStyle,
          accessKeyIdHint: cfg.s3.accessKeyId
            ? `${cfg.s3.accessKeyId.slice(0, 4)}***${cfg.s3.accessKeyId.slice(-3)}`
            : "",
          hasSecret: Boolean(cfg.s3.secretAccessKey)
        }
      : { configured: false },
    syncState: {
      lastSyncAt: state.lastSyncAt,
      lastError: state.lastError
    },
    counts: {
      personas: store.listPersonas().length,
      memories: store.listMemories().length,
      assets: store.listAssets().length
    },
    perPersonaCounts: store.getPerPersonaCounts(),
    cacheStats
  };
}

let cachedS3Storage: { fingerprint: string; adapter: S3ObjectStorage } | null = null;

function getSharedS3Storage(s3: S3Config): S3ObjectStorage {
  const fingerprint = JSON.stringify([
    s3.endpoint,
    s3.region,
    s3.bucket,
    s3.prefix,
    s3.accessKeyId,
    s3.secretAccessKey,
    Boolean(s3.forcePathStyle)
  ]);
  if (cachedS3Storage && cachedS3Storage.fingerprint === fingerprint) {
    return cachedS3Storage.adapter;
  }
  const adapter = new S3ObjectStorage(s3);
  cachedS3Storage = { fingerprint, adapter };
  return adapter;
}

function requirePwaStorage(): { cfg: ReturnType<typeof store.getConfig>; storage: S3ObjectStorage } {
  const cfg = store.getConfig();
  if (!cfg.s3) {
    throw new PwaConfigError("Configure S3/R2 storage before using PWA cloud settings.", 400);
  }
  return { cfg, storage: getSharedS3Storage(cfg.s3) };
}

function requirePwaConfigKey(cfg: ReturnType<typeof store.getConfig>): string {
  const key = cfg.pwaConfigKey?.trim();
  if (!key) {
    throw new PwaConfigError("Generate or save the local PWA config key first.", 400);
  }
  return key;
}

interface LocalPwaProjectInfo {
  detected: boolean;
  dir?: string;
  devVarsExists?: boolean;
  wranglerBucket?: string;
  wranglerPrefix?: string;
  matchesS3?: boolean;
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function detectLocalPwaProject(s3: S3Config | null | undefined): LocalPwaProjectInfo {
  const candidates: string[] = [];
  const envRepoDir = (process.env.CLOUD_SOUL_REPO_DIR || "").trim();
  if (envRepoDir) {
    const resolvedEnv = path.resolve(envRepoDir);
    candidates.push(path.resolve(resolvedEnv, "pwa"), resolvedEnv);
  }
  candidates.push(path.resolve(__dirname, "../../../pwa"));

  let dir: string | undefined;
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (isRegularFile(path.join(candidate, "wrangler.jsonc"))) {
      dir = candidate;
      break;
    }
  }
  if (!dir) return { detected: false };

  let summary: ReturnType<typeof readWranglerR2Summary> = null;
  try {
    summary = readWranglerR2Summary(path.join(dir, "wrangler.jsonc"));
  } catch {
    summary = null;
  }
  const matchesS3 = Boolean(
    s3 &&
      summary?.bucketName !== undefined &&
      summary?.vaultPrefix !== undefined &&
      s3.bucket.trim() === summary.bucketName.trim() &&
      (s3.prefix || "").trim() === summary.vaultPrefix.trim()
  );
  return {
    detected: true,
    dir,
    devVarsExists: isRegularFile(path.join(dir, ".dev.vars")),
    ...(summary?.bucketName !== undefined ? { wranglerBucket: summary.bucketName } : {}),
    ...(summary?.vaultPrefix !== undefined ? { wranglerPrefix: summary.vaultPrefix } : {}),
    matchesS3
  };
}

function requireLocalPwaProject(
  cfg: ReturnType<typeof store.getConfig>
): LocalPwaProjectInfo & { dir: string } {
  const project = detectLocalPwaProject(cfg.s3);
  if (!project.detected || !project.dir) {
    throw new PwaConfigError(
      "Local pwa/ development project was not detected (wrangler.jsonc is missing).",
      400
    );
  }
  return project as LocalPwaProjectInfo & { dir: string };
}

async function getPwaConfigView(): Promise<Record<string, unknown>> {
  const cfg = store.getConfig();
  let runtime = createDefaultPwaRuntimeConfig({
    deviceId: cfg.deviceId,
    pwaUrl: cfg.pwaUrl
  });
  let remoteExists = false;
  let loadError: string | null = null;

  if (cfg.s3) {
    const storage = new S3ObjectStorage(cfg.s3);
    try {
      remoteExists = (await storage.headObject(PWA_CONFIG_REL_KEY)).exists;
      if (remoteExists && cfg.pwaConfigKey?.trim()) {
        const loaded = await loadPwaRuntimeConfig(storage, cfg.pwaConfigKey);
        if (loaded) {
          runtime = loaded.config;
          const allowed = runtime.features?.allowAutoMemoryCard !== false;
          if (cfg.allowAutoMemoryCard !== allowed) store.updateConfig({ allowAutoMemoryCard: allowed });
          const remoteUrl = loaded.config.pwaUrl?.trim();
          if (remoteUrl && remoteUrl !== cfg.pwaUrl) {
            store.updateConfig({ pwaUrl: remoteUrl });
          }
        }
      }
    } catch (err) {
      loadError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    storageReady: Boolean(cfg.s3),
    hasConfigKey: Boolean(cfg.pwaConfigKey?.trim()),
    configKeyHint: getPwaConfigKeyHint(cfg.pwaConfigKey),
    remoteExists,
    loadError,
    localPwaProject: detectLocalPwaProject(cfg.s3),
    config: redactPwaRuntimeConfig(runtime)
  };
}

async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
  const method = (req.method || "GET").toUpperCase();
  const pathname = url.pathname;

  if (!isAuthorized(req, url)) {
    return sendError(res, 401, "Unauthorized sidecar request.");
  }

  store.ensureFreshProjection();

  // ---- Status, Settings & Context Preview ----
  if (method === "GET" && pathname === "/api/status") {
    return sendJson(res, 200, { ok: true, status: getRedactedStatus() });
  }

  if (method === "GET" && pathname === "/api/context-preview") {
    const workspace = url.searchParams.get("workspace") || undefined;
    const rawMode = url.searchParams.get("mode");
    const modeOverride: ContextInjectMode | undefined =
      rawMode === "compact" || rawMode === "full" ? rawMode : undefined;
    const breakdown = store.buildSessionContextBreakdown(workspace, modeOverride);
    if (!breakdown) {
      return sendJson(res, 200, {
        ok: true,
        context: "",
        mode: modeOverride ?? store.getConfig().contextMode ?? "compact",
        chars: 0,
        estimatedTokens: 0,
        sections: []
      });
    }
    return sendJson(res, 200, { ok: true, ...breakdown });
  }

  if (method === "POST" && pathname === "/api/settings") {
    const body = await readJsonBody<{
      deviceName?: string;
      autoSyncOnStart?: boolean;
      autoSyncIntervalMinutes?: number;
      contextMode?: ContextInjectMode;
      autoInjectHandoffOnStart?: boolean;
    }>(req);
    const prev = store.getConfig();
    const interval =
      body.autoSyncIntervalMinutes !== undefined
        ? Math.max(0, Math.min(120, Math.round(Number(body.autoSyncIntervalMinutes))))
        : prev.autoSyncIntervalMinutes;
    const nextContextMode: ContextInjectMode =
      body.contextMode === "compact" || body.contextMode === "full"
        ? body.contextMode
        : (prev.contextMode ?? "compact");
    store.updateConfig({
      deviceName: body.deviceName?.trim() || prev.deviceName,
      autoSyncOnStart: body.autoSyncOnStart ?? prev.autoSyncOnStart,
      autoSyncIntervalMinutes: interval,
      contextMode: nextContextMode,
      autoInjectHandoffOnStart:
        typeof body.autoInjectHandoffOnStart === "boolean"
          ? body.autoInjectHandoffOnStart
          : (prev.autoInjectHandoffOnStart !== false)
    });
    scheduleBackgroundAutoSync();
    return sendJson(res, 200, { ok: true, status: getRedactedStatus() });
  }

  if (method === "POST" && pathname === "/api/theme") {
    const body = await readJsonBody<{ theme: ThemeSettings | null }>(req);
    store.updateConfig({ theme: body.theme ?? undefined });
    return sendJson(res, 200, { ok: true, theme: store.getConfig().theme ?? null });
  }

  if (method === "GET" && pathname === "/api/workspaces/discover") {
    return sendJson(res, 200, { ok: true, workspaces: store.discoverWorkspaces() });
  }

  if (method === "POST" && pathname === "/api/workspaces/bind") {
    const body = await readJsonBody<{
      workspacePath: string;
      personaId?: string | null;
      unbind?: boolean;
    }>(req);
    if (!body.workspacePath?.trim()) {
      return sendError(res, 400, "workspacePath is required.");
    }
    const personaId = validateOptionalPersonaId(body.personaId);
    const cfg = body.unbind
      ? store.unbindWorkspacePersona(body.workspacePath.trim())
      : store.bindWorkspacePersona(body.workspacePath.trim(), personaId ?? null);
    return sendJson(res, 200, { ok: true, workspaceBindings: cfg.workspaceBindings });
  }

  if (method === "POST" && pathname === "/api/cache/prune") {
    const cfg = store.getConfig();
    if (!cfg.s3) {
      return sendError(res, 400, "Cloud S3 must be configured before pruning local blob cache safely.");
    }
    const storage = new S3ObjectStorage(cfg.s3);
    const keep = new Set<string>();
    const assets = store.listAssets({ includeArchived: true });
    const checked = new Set<string>();
    for (const a of assets) {
      const composite = `${a.personaId}:${a.sha256}`;
      if (checked.has(composite)) continue;
      checked.add(composite);
      if (!store.isBlobCached(a.sha256, a.personaId)) continue;
      const head = await storage.headObject(`personas/${a.personaId}/blobs/${a.sha256.slice(0, 2)}/${a.sha256}`);
      if (!head.exists) {
        // Never prune blobs that have not been safely uploaded to cloud yet
        keep.add(composite);
      }
    }
    const result = store.pruneLocalBlobCache(keep);
    return sendJson(res, 200, {
      ok: true,
      ...result,
      keptUnsynced: keep.size,
      status: getRedactedStatus()
    });
  }

  // ---- Personas ----
  if (method === "GET" && pathname === "/api/personas") {
    const globalEnabled = store.getConfig().allowAutoMemoryCard !== false;
    return sendJson(res, 200, {
      ok: true,
      activePersonaId: store.getConfig().activePersonaId,
      workspaceBindings: store.getConfig().workspaceBindings,
      devicePersonaSettings: store.getConfig().devicePersonaSettings ?? {},
      globalEnabled,
      personas: store.listPersonas().map((p) => ({
        ...p, permission: resolveAutoMemoryPermission(p, globalEnabled), granted: resolveAutoMemoryPermission(p).effectiveEnabled
      }))
    });
  }

  if (method === "POST" && pathname === "/api/personas") {
    const body = await readJsonBody<{
      id?: string;
      name: string;
      displayName?: string;
      description?: string;
      systemPrompt: string;
      chatSystemPrompt?: string | null;
      anchorSummary?: string;
      avatarAssetId?: string;
      tags?: string[];
      autoMemory?: PersonaAutoMemoryConfig;
      relationshipPolicy?: { enabled: boolean };
      expectedVersion?: number;
    }>(req);
    if (!body.name || !body.systemPrompt) {
      return sendError(res, 400, "name and systemPrompt are required.");
    }
    if (body.id !== undefined && body.id !== null && body.id !== "") {
      if (typeof body.id !== "string") {
        return sendError(res, 400, "Invalid id.");
      }
      if (body.id.trim() !== "") requireValidPersonaId(body.id, "id");
    }
    if (body.id && body.expectedVersion !== undefined && store.getPersona(body.id)?.version !== body.expectedVersion) {
      return sendError(res, 409, "人设已更新，请刷新后重试");
    }
    const persona = store.savePersona(body);
    return sendJson(res, 200, { ok: true, persona });
  }

  if (method === "POST" && pathname === "/api/personas/active") {
    const body = await readJsonBody<{ personaId: string | null }>(req);
    const personaId = body.personaId === null || body.personaId === undefined
      ? null
      : requireValidPersonaId(String(body.personaId));
    const cfg = store.setActivePersona(personaId);
    return sendJson(res, 200, { ok: true, activePersonaId: cfg.activePersonaId });
  }

  const personaAvatarMatch = pathname.match(/^\/api\/personas\/([^/]+)\/avatar$/);
  if (method === "POST" && personaAvatarMatch) {
    const id = requireValidPersonaId(decodePathSegment(personaAvatarMatch[1], "personaId"));
    const body = await readJsonBody<{ avatarAssetId?: string | null }>(req);
    const avatarAssetId =
      body.avatarAssetId === null ? null : (body.avatarAssetId || undefined);
    const persona = store.setPersonaAvatar(id, avatarAssetId);
    return sendJson(res, 200, { ok: true, persona });
  }

  if (method === "POST" && pathname === "/api/personas/confirm-memory") {
    const { ids, enabled } = await readJsonBody<{ ids: string[]; enabled: boolean }>(req);
    if (!Array.isArray(ids)) return sendError(res, 400, "请选择待确认人设");
    if (typeof enabled !== "boolean") return sendError(res, 400, "请选择开启或保持关闭自动记忆");
    const confirmed = [];
    for (const id of ids) {
      const card = store.getPersona(requireValidPersonaId(id));
      if (!card || card.deleted || !resolveAutoMemoryPermission(card).needsConfirmation) continue;
      store.savePersona({ ...card, autoMemory: { enabled, sensitivity: "balanced" } });
      confirmed.push(card.id);
    }
    return sendJson(res, 200, { ok: true, confirmed });
  }

  if (method === "POST" && pathname === "/api/personas/undo-relationship") {
    const { id, version } = await readJsonBody<{ id: string; version: number }>(req);
    if (store.getPersona(requireValidPersonaId(id))?.version !== version) return sendError(res, 409, "请刷新人设后重试");
    return sendJson(res, 200, { ok: true, persona: store.undoPersonaRelationship(id) });
  }

  const personaRelMatch = pathname.match(/^\/api\/personas\/([^/]+)\/relationship$/);
  if (method === "POST" && personaRelMatch) {
    const id = requireValidPersonaId(decodePathSegment(personaRelMatch[1], "personaId"));
    const body = await readJsonBody<{
      intimacy?: number;
      intimacyDelta?: number;
      stage?: string;
      relationshipLabel?: string;
      userCallsign?: string;
      mood?: string;
      impression?: string;
    }>(req);
    const persona = store.updatePersonaRelationship(id, { ...body, updatedBy: "user" });
    return sendJson(res, 200, { ok: true, persona });
  }

  if (pathname === "/api/group-privacy") {
    const { storage } = requirePwaStorage();
    const indexKey = "pwa/groups/index.json";
    const readIndex = async () => {
      const obj = await storage.getObject(indexKey);
      const index = obj ? JSON.parse(obj.body.toString("utf8")) : { schemaVersion: 1, groups: [] };
      if (!Array.isArray(index.groups) || (obj && !obj.etag)) throw new Error("群索引无效");
      return { index, etag: obj?.etag };
    };
    const { index } = await readIndex();
    if (method === "GET") {
      const groups = index.groups.map((g: { id: string; name: string; privacy?: unknown; syncToDm?: boolean }) =>
        ({ id: g.id, name: g.name, privacy: g.privacy ?? { allowDmDigest: g.syncToDm === true } }));
      return sendJson(res, 200, { ok: true, groups });
    }
    if (method === "POST" || method === "PUT") {
      const body = await readJsonBody<{ id?: string; name?: string; memberPersonaIds?: string[]; privacy?: Record<string, boolean> }>(req);
      const creating = method === "POST";
      const id = creating ? "grp-" + crypto.randomUUID() : requireValidPersonaId(body.id ?? "");
      const key = `pwa/groups/${id}/session.json`;
      const now = Date.now();
      const privacy = {
        allowDmDigest: body.privacy?.allowDmDigest === true,
        allowPrivateAutoMemory: body.privacy?.allowPrivateAutoMemory === true,
        allowSocialEvolution: body.privacy?.allowSocialEvolution === true,
        allowProactiveReference: body.privacy?.allowProactiveReference === true
      };
      let entry;
      if (creating) {
        const members = [...new Set(body.memberPersonaIds ?? [])];
        const name = body.name?.trim().slice(0, 60);
        if (index.groups.length >= 24 || !name || members.length < 2 || members.length > 8 ||
            members.some(pid => !isValidPersonaId(pid) || !store.listPersonas(false).some(p => p.id === pid))) {
          return sendError(res, 400, "请填写群名，选择 2 至 8 位成员，并确认群数未达 24 个");
        }
        const profiles = await Promise.all(members.map(pid => storage.headObject(`personas/${pid}/profile.json`)));
        if (profiles.some(p => !p.exists)) return sendError(res, 400, "请先同步成员人设");
        entry = { id, name, description: "", scenePrompt: "", memberPersonaIds: members,
          maxSpeakersPerTurn: 2, privacy, pinned: false, messageCount: 0, lastPreview: "",
          createdAt: now, updatedAt: now, revision: 1 };
        await storage.putObject(key, JSON.stringify({ ...entry, schemaVersion: 2, historyEpoch: 0,
          messageSeq: 0, lastSocialAnalyzedSeq: 0, summarizedThroughSeq: 0, messages: [] }),
          "application/json", { ifNoneMatch: "*" });
      } else {
        const obj = await storage.getObject(key);
        const old = index.groups.find((g: { id: string }) => g.id === id);
        if (!obj?.etag || !old) return sendError(res, 404, "未找到该群");
        const session = JSON.parse(obj.body.toString("utf8"));
        if (session.id !== id || !Array.isArray(session.messages)) throw new Error("群记录损坏");
        entry = { ...old, privacy, revision: (Number(session.revision) || 0) + 1, updatedAt: now };
        delete entry.syncToDm;
        await storage.putObject(key, JSON.stringify({ ...session, privacy, syncToDm: undefined,
          revision: entry.revision, updatedAt: now }), "application/json", { ifMatch: obj.etag });
      }
      for (let attempt = 0; ; attempt++) {
        const { index: latest, etag } = await readIndex();
        if (!(await storage.headObject(key)).exists) return sendError(res, 404, "该群已删除");
        const pos = latest.groups.findIndex((g: { id: string }) => g.id === id);
        if (pos >= 0 && latest.groups[pos].revision >= entry.revision) break;
        if (pos < 0) latest.groups.unshift(entry);
        else latest.groups[pos] = { ...latest.groups[pos], privacy, syncToDm: undefined, revision: entry.revision, updatedAt: now };
        try {
          await storage.putObject(indexKey, JSON.stringify({ ...latest, updatedAt: Date.now() }), "application/json",
            etag ? { ifMatch: etag } : { ifNoneMatch: "*" });
          break;
        } catch (err) {
          if (!(err instanceof ObjectStoragePreconditionError) || attempt >= 4) throw err;
        }
      }
      return sendJson(res, 200, { ok: true, group: entry });
    }
  }

  const personaSocialMatch = pathname.match(/^\/api\/personas\/([^/]+)\/social-links$/);
  if (personaSocialMatch) {
    const id = requireValidPersonaId(decodePathSegment(personaSocialMatch[1], "personaId"));
    if (method === "GET") {
      return sendJson(res, 200, { ok: true, socialGraph: store.getSocialGraph(id),
        deletedRevisions: Object.fromEntries(store.getSocialGraph(id, true).links.filter(l => l.deleted).map(l => [l.targetPersonaId, l.revision])),
        conflicts: store.getSyncState().socialConflicts?.filter(c => c.personaId === id) ?? [] });
    }
    if (method === "PUT" || method === "POST") {
      const body = await readJsonBody<{ links?: unknown; mutations?: SocialMutation[]; mutation?: SocialMutation }>(req);
      const mutations = body.mutations ?? (body.mutation ? [body.mutation] : undefined);
      const socialGraph = mutations ? store.mutateSocialGraph(id, mutations) : store.saveSocialGraph(id, body.links ?? []);
      const resolvedTargets = new Set(
        mutations
          ? mutations.map((m) => m.targetPersonaId)
          : socialGraph.links.map((l) => l.targetPersonaId)
      );
      if (resolvedTargets.size > 0) {
        const syncState = store.getSyncState();
        if (syncState.socialConflicts?.length) {
          const nextConflicts = syncState.socialConflicts.filter(
            (c) => !(c.personaId === id && resolvedTargets.has(c.local.targetPersonaId))
          );
          if (nextConflicts.length !== syncState.socialConflicts.length) {
            syncState.socialConflicts = nextConflicts;
            store.saveSyncState(syncState);
          }
        }
      }
      return sendJson(res, 200, { ok: true, socialGraph });
    }
  }

  const personaLocalMatch = pathname.match(/^\/api\/personas\/([^/]+)\/local-setting$/);
  if (method === "POST" && personaLocalMatch) {
    const id = requireValidPersonaId(decodePathSegment(personaLocalMatch[1], "personaId"));
    const body = await readJsonBody<{
      tonePreset: DeviceTonePreset;
      customTone?: string;
      addressOverride?: string;
    }>(req);
    const setting = store.setDevicePersonaSetting(id, body);
    return sendJson(res, 200, {
      ok: true,
      setting,
      devicePersonaSettings: store.getConfig().devicePersonaSettings ?? {}
    });
  }

  const personaSnapDetailMatch = pathname.match(/^\/api\/personas\/([^/]+)\/snapshots\/([^/]+)$/);
  if (method === "GET" && personaSnapDetailMatch) {
    const id = requireValidPersonaId(decodePathSegment(personaSnapDetailMatch[1], "personaId"));
    const filename = decodePathSegment(personaSnapDetailMatch[2], "snapshot filename");
    const snapshot = store.readPersonaSnapshot(id, filename);
    if (!snapshot) return sendError(res, 404, "Snapshot not found.");
    return sendJson(res, 200, { ok: true, filename, snapshot });
  }

  const personaSnapMatch = pathname.match(/^\/api\/personas\/([^/]+)\/snapshots$/);
  if (method === "GET" && personaSnapMatch) {
    const id = requireValidPersonaId(decodePathSegment(personaSnapMatch[1], "personaId"));
    const files = store.listPersonaSnapshots(id);
    const snapshots = files.map((file) => {
      const card = store.readPersonaSnapshot(id, file);
      return {
        filename: file,
        version: card?.version ?? 0,
        updatedAt: card?.updatedAt ?? "",
        updatedByDevice: card?.updatedByDevice ?? "",
        preview: (card?.anchorSummary || card?.systemPrompt || "").slice(0, 140)
      };
    });
    return sendJson(res, 200, { ok: true, snapshots });
  }

  const personaRestoreMatch = pathname.match(/^\/api\/personas\/([^/]+)\/restore$/);
  if (method === "POST" && personaRestoreMatch) {
    const id = requireValidPersonaId(decodePathSegment(personaRestoreMatch[1], "personaId"));
    const body = await readJsonBody<{ snapshot: string }>(req);
    const persona = store.restorePersonaSnapshot(id, body.snapshot);
    return sendJson(res, 200, { ok: true, persona });
  }

  const personaDelMatch = pathname.match(/^\/api\/personas\/([^/]+)$/);
  if (method === "DELETE" && personaDelMatch) {
    const id = requireValidPersonaId(decodePathSegment(personaDelMatch[1], "personaId"));
    const deleted = store.deletePersona(id);
    return sendJson(res, 200, { ok: true, persona: deleted });
  }

  // ---- Memories ----
  if (method === "GET" && pathname === "/api/memories") {
    const personaId = validateOptionalPersonaId(
      url.searchParams.get("personaId") || undefined
    );
    const layer = (url.searchParams.get("layer") || undefined) as MemoryLayer | undefined;
    const source = (url.searchParams.get("source") || undefined) as MemorySource | undefined;
    const includeArchived = url.searchParams.get("includeArchived") === "true";
    const q = (url.searchParams.get("q") || "").trim();
    let memories = q
      ? store.searchMemories({ query: q, personaId, layer, limit: 80 })
      : store.listMemories({ personaId, layer, source, includeArchived, limit: 200 });
    if (q && source) {
      memories = memories.filter((m) => (m.source ?? "user") === source);
    }
    return sendJson(res, 200, { ok: true, memories });
  }

  if (method === "POST" && pathname === "/api/memories") {
    const body = await readJsonBody<{
      id?: string;
      personaId?: string;
      layer: MemoryLayer;
      topic?: string;
      title: string;
      content: string;
      tags?: string[];
      linkedAssetIds?: string[];
      importance?: number;
      source?: MemorySource;
      mood?: string;
    }>(req);
    const requestedPersonaId = validateOptionalPersonaId(body.personaId);
    const personaId = requestedPersonaId || store.getConfig().activePersonaId;
    if (!personaId) return sendError(res, 400, "Select or create a persona first.");
    requireValidPersonaId(personaId);
    if (!body.title || !body.content) return sendError(res, 400, "title and content are required.");
    if (body.id) {
      const existingMemory = store.getMemory(body.id);
      if (existingMemory && existingMemory.personaId !== personaId) {
        return sendError(
          res,
          409,
          `Memory "${body.id}" belongs to a different persona and cannot be overwritten.`
        );
      }
    }
    const memory = store.upsertMemory({ ...body, personaId });
    return sendJson(res, 200, { ok: true, memory });
  }

  const memArchiveMatch = pathname.match(/^\/api\/memories\/([^/]+)\/archive$/);
  if (method === "POST" && memArchiveMatch) {
    const id = decodePathSegment(memArchiveMatch[1], "memory id");
    const body = await readJsonBody<{ archived?: boolean }>(req);
    const memory = store.archiveMemory(id, body.archived ?? true);
    return sendJson(res, 200, { ok: true, memory });
  }

  // ---- Handoffs ----
  if (method === "GET" && pathname === "/api/handoff") {
    const personaId =
      validateOptionalPersonaId(url.searchParams.get("personaId") || undefined) ||
      store.getConfig().activePersonaId;
    if (!personaId) return sendJson(res, 200, { ok: true, handoff: null });
    requireValidPersonaId(personaId);
    return sendJson(res, 200, { ok: true, handoff: store.getLatestHandoff(personaId) });
  }

  if (method === "POST" && pathname === "/api/handoff") {
    const body = await readJsonBody<{
      personaId?: string;
      summary: string;
      nextSteps?: string[];
      linkedAssetIds?: string[];
      sourceSessionId?: string;
      sourceSessionTitle?: string;
      status?: "active" | "completed";
    }>(req);
    const personaId =
      validateOptionalPersonaId(body.personaId) || store.getConfig().activePersonaId;
    if (!personaId) return sendError(res, 400, "Select or create a persona first.");
    requireValidPersonaId(personaId);
    if (!body.summary?.trim()) return sendError(res, 400, "summary is required.");
    const handoff = store.saveHandoff({
      personaId,
      summary: body.summary,
      nextSteps: body.nextSteps,
      linkedAssetIds: body.linkedAssetIds,
      sourceSessionId: body.sourceSessionId?.trim() || undefined,
      sourceSessionTitle: body.sourceSessionTitle?.trim() || undefined,
      status: body.status === "completed" ? "completed" : "active"
    });
    return sendJson(res, 200, { ok: true, handoff });
  }

  if (method === "POST" && pathname === "/api/handoff/status") {
    const body = await readJsonBody<{
      personaId?: string;
      status?: string;
      sessionId?: string;
    }>(req);
    if (body.status !== "completed" && body.status !== "active") {
      return sendError(res, 400, "status must be \"completed\" or \"active\".");
    }
    const personaId =
      validateOptionalPersonaId(body.personaId) || store.getConfig().activePersonaId;
    if (!personaId) return sendError(res, 400, "Select or create a persona first.");
    requireValidPersonaId(personaId);
    const handoff = store.updateHandoffStatus(personaId, body.status, {
      sessionId: body.sessionId
    });
    return sendJson(res, 200, { ok: true, handoff });
  }

  if (method === "GET" && pathname === "/api/handoff/sources") {
    const personaId =
      validateOptionalPersonaId(url.searchParams.get("personaId") || undefined) ||
      store.getConfig().activePersonaId;
    if (!personaId) {
      return sendJson(res, 200, {
        ok: true,
        activeConversation: { available: false, messageCount: 0 },
        recentJournals: { count: 0, titles: [] },
        sessions: []
      });
    }
    requireValidPersonaId(personaId);

    const pointer = readActiveConversationPointer(store.paths.rootDir);
    const activeMsgs = pointer
      ? extractRecentTranscriptMessages(pointer.artifactDirectoryPath, DEFAULT_RECENT_CHAT_MESSAGES)
      : [];
    const latestJournals = selectLatestJournals(
      store.listMemories({ personaId, layer: "journal" }),
      DEFAULT_RECENT_JOURNALS
    );

    const cfg = store.getConfig();
    const sessions: CloudSessionIndexEntry[] = [];
    if (cfg.s3) {
      try {
        const storage = new S3ObjectStorage(cfg.s3);
        const obj = await storage.getObject(`pwa/sessions/${personaId}/index.json`);
        if (obj) {
          const parsed = JSON.parse(obj.body.toString("utf8")) as {
            sessions?: CloudSessionIndexEntry[];
          };
          const list = Array.isArray(parsed.sessions) ? parsed.sessions : [];
          for (const item of list) {
            if (!item || typeof item.id !== "string" || item.archived) continue;
            if ((item.messageCount || 0) <= 0) continue;
            sessions.push({
              id: item.id,
              title: item.title || "未命名对话",
              updatedAt: Number(item.updatedAt) || 0,
              messageCount: Number(item.messageCount) || 0,
              ...(typeof item.lastPreview === "string" ? { lastPreview: item.lastPreview } : {})
            });
            if (sessions.length >= 8) break;
          }
        }
      } catch {
        // Cloud sessions are optional; gracefully return empty list.
      }
    }
    return sendJson(res, 200, {
      ok: true,
      activeConversation: {
        available: activeMsgs.length > 0,
        conversationId: pointer?.conversationId,
        messageCount: activeMsgs.length,
        updatedAt: pointer?.updatedAt
      },
      recentJournals: {
        count: latestJournals.length,
        titles: latestJournals.map((j) => j.title)
      },
      sessions
    });
  }

  if (method === "POST" && pathname === "/api/handoff/summarize") {
    const body = await readJsonBody<{
      personaId?: string;
      sourceType?: "current" | "session" | "text" | "memories";
      sessionId?: string;
      rawText?: string;
      sourceSessionTitle?: string;
    }>(req);
    const personaId =
      validateOptionalPersonaId(body.personaId) || store.getConfig().activePersonaId;
    if (!personaId) return sendError(res, 400, "Select or create a persona first.");
    requireValidPersonaId(personaId);

    const sourceType: "current" | "session" | "text" | "memories" =
      body.sourceType === "current" ||
      body.sourceType === "session" ||
      body.sourceType === "text" ||
      body.sourceType === "memories"
        ? body.sourceType
        : "current";

    const cfg = store.getConfig();
    let runtimeConfig: PwaRuntimeConfig | null = null;
    const storage = cfg.s3 ? new S3ObjectStorage(cfg.s3) : null;
    if (storage && cfg.pwaConfigKey?.trim()) {
      try {
        const loaded = await loadPwaRuntimeConfig(storage, cfg.pwaConfigKey);
        if (loaded) runtimeConfig = loaded.config;
      } catch {
        runtimeConfig = null;
      }
    }

    const pointer = sourceType === "current" ? readActiveConversationPointer(store.paths.rootDir) : null;
    const activeMessages = pointer
      ? extractRecentTranscriptMessages(pointer.artifactDirectoryPath, DEFAULT_RECENT_CHAT_MESSAGES)
      : [];

    let session: CloudSessionPayloadLite | null = null;
    if (sourceType === "session") {
      const sid = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
      if (!sid || !/^[a-zA-Z0-9._-]+$/.test(sid) || sid.includes("..")) {
        return sendError(res, 400, "Invalid sessionId.");
      }
      if (!storage) {
        return sendError(res, 400, "S3/R2 storage is required to load cloud sessions.");
      }
      const obj = await storage.getObject(`pwa/sessions/${personaId}/${sid}.json`);
      if (!obj) {
        return sendError(res, 404, "Cloud session not found.");
      }
      session = JSON.parse(obj.body.toString("utf8")) as CloudSessionPayloadLite;
    }

    try {
      const result = await summarizeDesktopHandoff({
        persona: store.getPersona(personaId),
        runtimeConfig,
        sourceType,
        activeMessages,
        activeConversationId: pointer?.conversationId,
        session,
        rawText: typeof body.rawText === "string" ? body.rawText : undefined,
        memories: store.listMemories({ personaId, layer: "journal" }),
        existingHandoff: store.getLatestHandoff(personaId),
        sourceSessionTitle:
          typeof body.sourceSessionTitle === "string" ? body.sourceSessionTitle : undefined
      });
      return sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      return sendError(res, 400, err);
    }
  }

  // ---- Gallery Categories & AI Auto-Classification ----
  if (method === "GET" && pathname === "/api/gallery/config") {
    const personaId =
      validateOptionalPersonaId(url.searchParams.get("personaId") || undefined) ||
      store.getConfig().activePersonaId;
    if (!personaId) {
      return sendJson(res, 200, {
        ok: true,
        galleryConfig: store.getGalleryConfig("default")
      });
    }
    requireValidPersonaId(personaId);
    return sendJson(res, 200, {
      ok: true,
      galleryConfig: store.getGalleryConfig(personaId)
    });
  }

  if ((method === "PUT" || method === "POST") && pathname === "/api/gallery/config") {
    const body = await readJsonBody<{
      personaId?: string;
      categories?: unknown;
      stickerMoods?: unknown;
    }>(req);
    const personaId =
      validateOptionalPersonaId(body.personaId) || store.getConfig().activePersonaId;
    if (!personaId) return sendError(res, 400, "Select or create a persona first.");
    requireValidPersonaId(personaId);
    if (body.categories !== undefined && !Array.isArray(body.categories)) {
      return sendError(res, 400, "categories must be an array.");
    }
    if (body.stickerMoods !== undefined && !Array.isArray(body.stickerMoods)) {
      return sendError(res, 400, "stickerMoods must be an array.");
    }
    const galleryConfig = store.saveGalleryConfig(personaId, {
      categories: body.categories,
      stickerMoods: body.stickerMoods
    });
    return sendJson(res, 200, { ok: true, galleryConfig });
  }

  if (method === "POST" && pathname === "/api/assets/classify") {
    const body = await readJsonBody<{
      personaId?: string;
      mode?: "stickers" | "auto";
      items?: DesktopClassifyItemInput[];
    }>(req);
    const personaId =
      validateOptionalPersonaId(body.personaId) || store.getConfig().activePersonaId;
    if (!personaId) return sendError(res, 400, "Select or create a persona first.");
    requireValidPersonaId(personaId);
    const persona = store.getPersona(personaId);
    const galleryConfig = store.getGalleryConfig(personaId);
    let runtimeConfig: PwaRuntimeConfig | null = null;
    const cfg = store.getConfig();
    if (cfg.s3 && cfg.pwaConfigKey?.trim()) {
      try {
        const loaded = await loadPwaRuntimeConfig(new S3ObjectStorage(cfg.s3), cfg.pwaConfigKey);
        if (loaded) runtimeConfig = loaded.config;
      } catch {
        runtimeConfig = null;
      }
    }
    try {
      const result = await classifyDesktopAssets({
        persona,
        galleryConfig,
        runtimeConfig,
        mode: body.mode === "auto" ? "auto" : "stickers",
        items: Array.isArray(body.items) ? body.items : []
      });
      return sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      return sendError(res, 400, err);
    }
  }

  // ---- Assets & Thumbnails ----
  if (method === "GET" && pathname === "/api/assets") {
    const personaId = validateOptionalPersonaId(
      url.searchParams.get("personaId") || undefined
    );
    const includeArchived = url.searchParams.get("includeArchived") === "true";
    const q = (url.searchParams.get("q") || "").trim();
    const list = q
      ? store.searchAssets({ query: q, personaId, limit: 80 })
      : store.listAssets({ personaId, includeArchived, limit: 200 });
    const assets = list.map((a) => ({
      ...a,
      cachedLocally: store.isBlobCached(a.sha256, a.personaId),
      hasThumb: store.isThumbCached(a.sha256, a.personaId)
    }));
    return sendJson(res, 200, { ok: true, assets });
  }

  if (method === "POST" && pathname === "/api/assets/upload") {
    const body = await readJsonBody<{
      personaId?: string;
      filename: string;
      mimeType?: string;
      contentBase64: string;
      thumbBase64?: string;
      summary?: string;
      tags?: string[];
      category?: string;
      linkedMemoryIds?: string[];
    }>(req);
    const personaId =
      validateOptionalPersonaId(body.personaId) || store.getConfig().activePersonaId;
    if (!personaId) return sendError(res, 400, "Select or create a persona first.");
    requireValidPersonaId(personaId);
    if (!body.filename || !body.contentBase64) {
      return sendError(res, 400, "filename and contentBase64 are required.");
    }
    const summaryText =
      (typeof body.summary === "string" && body.summary.trim()) ||
      body.filename.replace(/\.[^.]+$/, "").trim() ||
      body.filename;
    const buffer = Buffer.from(body.contentBase64, "base64");
    const thumbBuffer = body.thumbBase64 ? Buffer.from(body.thumbBase64, "base64") : undefined;
    const asset = store.saveAssetFromBuffer({
      personaId,
      filename: body.filename,
      mimeType: body.mimeType,
      buffer,
      thumbBuffer,
      summary: summaryText,
      tags: body.tags,
      category: typeof body.category === "string" ? body.category : undefined,
      linkedMemoryIds: body.linkedMemoryIds
    });
    return sendJson(res, 200, {
      ok: true,
      asset: { ...asset, cachedLocally: true, hasThumb: store.isThumbCached(asset.sha256, asset.personaId) }
    });
  }

  const assetThumbMatch = pathname.match(/^\/api\/assets\/([^/]+)\/thumb$/);
  if (assetThumbMatch) {
    const id = decodePathSegment(assetThumbMatch[1], "asset id");
    const asset = store.getAsset(id);
    if (!asset) return sendError(res, 404, "Asset not found.");

    if (method === "POST") {
      const body = await readJsonBody<{ thumbBase64: string }>(req);
      if (!body.thumbBase64) return sendError(res, 400, "thumbBase64 is required.");
      store.saveThumbBuffer(asset.sha256, Buffer.from(body.thumbBase64, "base64"), asset.personaId);
      return sendJson(res, 200, { ok: true, hasThumb: true });
    }

    if (method === "GET") {
      const imageHeaders = (contentType: string, cacheControl: string): Record<string, string> => ({
        "Content-Type": safeInertRasterMime(contentType),
        "Cache-Control": cacheControl,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
        "Content-Disposition": "inline"
      });
      // 1. Local thumbnail cache
      if (store.isThumbCached(asset.sha256, asset.personaId)) {
        const buf = fs.readFileSync(store.getThumbPath(asset.sha256, asset.personaId));
        res.writeHead(200, imageHeaders("image/webp", "private, max-age=86400"));
        res.end(buf);
        return;
      }
      // 2. Try lightweight thumbnail from S3 (never downloads full original blob!)
      if (store.getConfig().s3) {
        try {
          const fetched = await CloudSyncEngine.fromStore(store).fetchAssetThumb(id);
          if (fetched && fs.existsSync(fetched.localPath)) {
            const buf = fs.readFileSync(fetched.localPath);
            res.writeHead(200, imageHeaders("image/webp", "private, max-age=86400"));
            res.end(buf);
            return;
          }
        } catch {
          // Fall through
        }
      }
      // 3. Fallback to local original blob ONLY if already cached on disk
      if (store.isBlobCached(asset.sha256, asset.personaId)) {
        const buf = fs.readFileSync(store.getBlobPath(asset.sha256, asset.personaId));
        res.writeHead(
          200,
          imageHeaders(safeInertRasterMime(asset.mimeType), "private, max-age=3600")
        );
        res.end(buf);
        return;
      }
      res.writeHead(404, {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Security-Policy": "sandbox",
        "X-Content-Type-Options": "nosniff"
      });
      res.end("Thumbnail not available yet");
      return;
    }
  }

  const assetUpdateMatch = pathname.match(/^\/api\/assets\/([^/]+)\/update$/);
  if (method === "POST" && assetUpdateMatch) {
    const id = decodePathSegment(assetUpdateMatch[1], "asset id");
    const body = await readJsonBody<{
      summary?: string;
      tags?: string[];
      category?: string;
      linkedMemoryIds?: string[];
    }>(req);
    const asset = store.updateAsset(id, body);
    return sendJson(res, 200, {
      ok: true,
      asset: {
        ...asset,
        cachedLocally: store.isBlobCached(asset.sha256, asset.personaId),
        hasThumb: store.isThumbCached(asset.sha256, asset.personaId)
      }
    });
  }

  const assetFetchMatch = pathname.match(/^\/api\/assets\/([^/]+)\/fetch$/);
  if (method === "POST" && assetFetchMatch) {
    const id = decodePathSegment(assetFetchMatch[1], "asset id");
    const asset = store.getAsset(id);
    if (!asset) return sendError(res, 404, "Asset not found.");
    let downloaded = false;
    if (!store.isBlobCached(asset.sha256, asset.personaId)) {
      const resFetch = await CloudSyncEngine.fromStore(store).fetchAssetBlob(id);
      downloaded = resFetch.downloaded;
    }
    const exportedPath = store.exportAssetToPath(id);
    return sendJson(res, 200, { ok: true, downloaded, exportedPath });
  }

  const assetBlobMatch = pathname.match(/^\/api\/assets\/([^/]+)\/blob$/);
  if (method === "GET" && assetBlobMatch) {
    const id = decodePathSegment(assetBlobMatch[1], "asset id");
    const asset = store.getAsset(id);
    if (!asset) return sendError(res, 404, "Asset not found.");
    if (!store.isBlobCached(asset.sha256, asset.personaId)) {
      if (!store.getConfig().s3) {
        return sendError(res, 404, "Asset original blob is not cached locally.");
      }
      await CloudSyncEngine.fromStore(store).fetchAssetBlob(id);
    }
    const blobPath = store.getBlobPath(asset.sha256, asset.personaId);
    const buf = fs.readFileSync(blobPath);
    res.writeHead(200, {
      "Content-Type": safeInertRasterMime(asset.mimeType),
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
      "Cache-Control": "private, max-age=86400"
    });
    res.end(buf);
    return;
  }

  const assetDownloadMatch = pathname.match(/^\/api\/assets\/([^/]+)\/download$/);
  if (method === "GET" && assetDownloadMatch) {
    const id = decodePathSegment(assetDownloadMatch[1], "asset id");
    const asset = store.getAsset(id);
    if (!asset) return sendError(res, 404, "Asset not found.");
    if (!store.isBlobCached(asset.sha256, asset.personaId)) {
      await CloudSyncEngine.fromStore(store).fetchAssetBlob(id);
    }
    const blobPath = store.getBlobPath(asset.sha256, asset.personaId);
    const buf = fs.readFileSync(blobPath);
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${safeHeaderFilename(asset.filename)}"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
      "Cache-Control": "private, max-age=86400"
    });
    res.end(buf);
    return;
  }

  const assetArchiveMatch = pathname.match(/^\/api\/assets\/([^/]+)\/archive$/);
  if (method === "POST" && assetArchiveMatch) {
    const id = decodePathSegment(assetArchiveMatch[1], "asset id");
    const body = await readJsonBody<{ archived?: boolean }>(req);
    const asset = store.archiveAsset(id, body.archived ?? true);
    return sendJson(res, 200, { ok: true, asset });
  }

  // ---- PWA Runtime Config & Mobile Approval Queue ----
  if (method === "GET" && pathname === "/api/pwa/config") {
    return sendJson(res, 200, { ok: true, ...(await getPwaConfigView()) });
  }

  if (method === "POST" && pathname === "/api/pwa/health-check") {
    const body = await readJsonBody<{ pwaUrl?: string }>(req);
    const cfg = store.getConfig();
    const suppliedUrl = typeof body.pwaUrl === "string" ? body.pwaUrl.trim() : "";
    const targetUrl = suppliedUrl || cfg.pwaUrl?.trim() || "";
    if (!targetUrl) {
      throw new PwaConfigError("PWA access URL is required for the health check.", 400);
    }
    const result = await checkPwaDeploymentHealth(targetUrl);
    return sendJson(res, 200, { ok: true, result });
  }

  // Explicit reveal only: the Console UI calls this when the user clicks
  // "复制本地密钥", and only the same-sidecar UI token that authorizes every
  // other /api call may read it. It is never included in /api/status or /api/pwa/config.
  if (method === "GET" && pathname === "/api/pwa/config-key/reveal") {
    const cfg = store.getConfig();
    const configKey = requirePwaConfigKey(cfg);
    return sendJson(res, 200, { ok: true, configKey });
  }

  if (method === "POST" && pathname === "/api/pwa/config-key") {
    const body = await readJsonBody<{ configKey?: string }>(req);
    const supplied = typeof body.configKey === "string" ? body.configKey.trim() : "";
    const generated = !supplied;
    const configKey = supplied || generatePwaConfigKey();
    if (configKey.length > 4096) {
      return sendError(res, 400, "The PWA config key is too long.");
    }
    store.updateConfig({ pwaConfigKey: configKey });
    return sendJson(res, 200, {
      ok: true,
      hasConfigKey: true,
      configKeyHint: getPwaConfigKeyHint(configKey),
      generated,
      ...(generated ? { configKey } : {})
    });
  }

  if (method === "POST" && pathname === "/api/pwa/dev-vars/sync-key") {
    const cfg = store.getConfig();
    const project = requireLocalPwaProject(cfg);
    const configKey = requirePwaConfigKey(cfg);
    const result = upsertDevVarsKey(
      path.join(project.dir, ".dev.vars"),
      "PWA_CONFIG_KEY",
      configKey,
      path.join(project.dir, ".dev.vars.example")
    );
    return sendJson(res, 200, { ok: true, created: result.created, updated: result.updated });
  }

  if (method === "POST" && pathname === "/api/pwa/wrangler/sync") {
    const cfg = store.getConfig();
    if (!cfg.s3) {
      throw new PwaConfigError("Configure S3/R2 storage before syncing wrangler.jsonc.", 400);
    }
    const project = requireLocalPwaProject(cfg);
    const bucketName = cfg.s3.bucket;
    const vaultPrefix = cfg.s3.prefix;
    if (!bucketName?.trim() || !vaultPrefix?.trim()) {
      throw new PwaConfigError("S3 bucket and prefix are required before syncing wrangler.jsonc.", 400);
    }
    let result: { changed: boolean };
    try {
      result = syncWranglerR2Config(
        path.join(project.dir, "wrangler.jsonc"),
        bucketName,
        vaultPrefix
      );
    } catch (err) {
      throw new PwaConfigError(
        err instanceof Error ? err.message : "Could not sync wrangler.jsonc.",
        400
      );
    }
    return sendJson(res, 200, {
      ok: true,
      changed: result.changed,
      bucketName,
      vaultPrefix
    });
  }

  if (method === "POST" && pathname === "/api/pwa/config") {
    const body = await readJsonBody<
      PwaRuntimeConfigUpdate & {
        config?: PwaRuntimeConfigUpdate;
        runtimeConfig?: PwaRuntimeConfigUpdate;
        expectedUpdatedAt?: string;
      }
    >(req);
    const update = body.config ?? body.runtimeConfig ?? body;
    if (!update || typeof update !== "object" || Array.isArray(update)) {
      return sendError(res, 400, "PWA configuration payload must be an object.");
    }
    const { cfg, storage } = requirePwaStorage();
    const masterKey = requirePwaConfigKey(cfg);
    let existing = createDefaultPwaRuntimeConfig({
      deviceId: cfg.deviceId,
      pwaUrl: cfg.pwaUrl
    });
    let etag: string | undefined;
    try {
      const loaded = await loadPwaRuntimeConfig(storage, masterKey);
      if (loaded) {
        existing = loaded.config;
        etag = loaded.etag;
        if (body.expectedUpdatedAt && body.expectedUpdatedAt !== existing.updatedAt) {
          return sendError(res, 409, "云端配置已变化，请刷新后重新确认权限");
        }
      }
    } catch (err) {
      throw new PwaConfigError(
        `Cannot update PWA config: ${err instanceof Error ? err.message : String(err)}`,
        400
      );
    }
    const updated = buildUpdatedPwaRuntimeConfig(update, existing, {
      deviceId: cfg.deviceId,
      newPassword: typeof body.newPassword === "string" ? body.newPassword : update.newPassword,
      clearPassword: body.clearPassword === true || update.clearPassword === true
    });
    await savePwaRuntimeConfig(storage, masterKey, updated, etag ? { ifMatch: etag } : { ifNoneMatch: "*" });
    store.updateConfig({ pwaUrl: updated.pwaUrl || undefined, allowAutoMemoryCard: updated.features.allowAutoMemoryCard });
    return sendJson(res, 200, { ok: true, ...(await getPwaConfigView()) });
  }

  if (method === "POST" && pathname === "/api/pwa/auth/revoke") {
    const { cfg, storage } = requirePwaStorage();
    const masterKey = requirePwaConfigKey(cfg);
    const loaded = await loadPwaRuntimeConfig(storage, masterKey);
    if (!loaded) {
      throw new PwaConfigError("Save the PWA runtime config before forcing mobile sessions offline.", 404);
    }
    const currentAuthVersion =
      Number.isInteger(loaded.config.auth?.authVersion) && loaded.config.auth.authVersion >= 1
        ? loaded.config.auth.authVersion
        : 1;
    const updated: PwaRuntimeConfig = {
      ...loaded.config,
      auth: {
        ...loaded.config.auth,
        authVersion: currentAuthVersion + 1
      },
      updatedAt: new Date().toISOString(),
      updatedByDevice: cfg.deviceId
    };
    await savePwaRuntimeConfig(storage, masterKey, updated, { ifMatch: loaded.etag });
    return sendJson(res, 200, { ok: true, config: redactPwaRuntimeConfig(updated) });
  }

  if (method === "GET" && pathname === "/api/pwa/projections") {
    const cfg = store.getConfig();
    if (!cfg.s3) {
      return sendJson(res, 200, {
        ok: true,
        storageReady: false,
        directory: null,
        overviews: []
      });
    }
    const report = await inspectDesktopProjections(getSharedS3Storage(cfg.s3), store);
    return sendJson(res, 200, { ok: true, storageReady: true, ...report });
  }

  if (method === "POST" && pathname === "/api/pwa/projections/rebuild") {
    const { storage } = requirePwaStorage();
    const rebuilt = await rebuildAllDesktopProjections(storage, store);
    const syncState = store.getSyncState();
    syncState.personaDirectorySynced = true;
    store.saveSyncState(syncState);
    const inspection = await inspectDesktopProjections(storage, store);
    return sendJson(res, 200, {
      ok: true,
      storageReady: true,
      rebuiltPersonas: rebuilt.directory.personas.length,
      rebuiltOverviews: rebuilt.overviews.length,
      deletedOverviews: rebuilt.deletedOverviews.length,
      ...inspection
    });
  }

  if (method === "GET" && pathname === "/api/pwa/approvals") {
    const cfg = store.getConfig();
    if (!cfg.s3) {
      return sendJson(res, 200, {
        ok: true,
        storageReady: false,
        approvals: [],
        pendingCount: 0,
        inFlightCount: 0,
        needsReviewCount: 0
      });
    }
    const approvals = await listPwaApprovals(getSharedS3Storage(cfg.s3));
    return sendJson(res, 200, {
      ok: true,
      storageReady: true,
      approvals,
        deviceId: cfg.deviceId,
      pendingCount: approvals.filter((item) => item.status === "pending").length,
      inFlightCount: approvals.filter((item) =>
        item.status === "applying" || item.status === "local_applied" || item.status === "sync_pending"
      ).length,
      needsReviewCount: approvals.filter((item) => item.status === "needs_review").length
    });
  }

  const pwaApprovalResolveMatch = pathname.match(/^\/api\/pwa\/approvals\/([^/]+)\/resolve$/);
  if (method === "POST" && pwaApprovalResolveMatch) {
    const requestId = decodePathSegment(pwaApprovalResolveMatch[1], "approval request id");
    const body = await readJsonBody<{ decision?: string; note?: string; reviewedTargetVersion?: number }>(req);
    if (body.decision !== "approved" && body.decision !== "rejected") {
      return sendError(res, 400, "decision must be approved or rejected.");
    }
    const { cfg, storage } = requirePwaStorage();
    const approval = await resolvePwaApprovalRequest({
      storage,
      requestId,
      decision: body.decision,
      note: typeof body.note === "string" ? body.note : undefined,
      deviceId: cfg.deviceId,
      store,
      sync: () => runSyncAfterMutation(),
        reviewedTargetVersion: body.reviewedTargetVersion
    });
    return sendJson(res, 200, { ok: true, approval });
  }

  if (method === "POST" && pathname === "/api/pwa/llm/test") {
    const body = await readJsonBody<{
      endpointId?: string;
      endpoint?: Partial<PwaLlmEndpoint>;
    }>(req);
    const cfg = store.getConfig();
    let savedConfig: PwaRuntimeConfig | null = null;
    let loadError: string | null = null;
    if (cfg.s3 && cfg.pwaConfigKey?.trim()) {
      try {
        savedConfig = (await loadPwaRuntimeConfig(new S3ObjectStorage(cfg.s3), cfg.pwaConfigKey))?.config ?? null;
      } catch (err) {
        loadError = err instanceof Error ? err.message : String(err);
      }
    }
    const savedEndpoints = savedConfig
      ? [savedConfig.llm.primary, ...(savedConfig.llm.fallbacks ?? [])]
      : [];
    const endpointId = (body.endpointId || body.endpoint?.id || "").trim();
    const savedEndpoint = endpointId
      ? savedEndpoints.find((endpoint) => endpoint.id === endpointId)
      : savedEndpoints[0];

    const savedProfiles: PwaApiProfile[] = Array.isArray(savedConfig?.apiProfiles)
      ? savedConfig!.apiProfiles!
      : [];
    const findSavedProfile = (credId: unknown): PwaApiProfile | undefined => {
      const cleanId = typeof credId === "string" ? credId.trim() : "";
      return cleanId ? savedProfiles.find((p) => p.id === cleanId) : undefined;
    };

    let target: Pick<PwaLlmEndpoint, "baseUrl" | "apiKey" | "model"> | null = null;
    if (body.endpoint && typeof body.endpoint === "object") {
      const supplied = body.endpoint;
      const linkedProfile = findSavedProfile(supplied.credentialId);
      const baseUrl =
        (typeof supplied.baseUrl === "string" && supplied.baseUrl.trim()) ||
        (linkedProfile ? resolveProfileBaseUrlForSlot(linkedProfile, "llm") : "") ||
        savedEndpoint?.baseUrl ||
        "";
      if (!baseUrl) {
        return sendError(res, 400, "Endpoint baseUrl is required for the connection test.");
      }
      const suppliedApiKey =
        typeof supplied.apiKey === "string" ? supplied.apiKey.trim() : "";
      let apiKey = suppliedApiKey;
      if (!apiKey && linkedProfile?.apiKey) {
        apiKey = linkedProfile.apiKey;
      } else if (!apiKey && savedEndpoint) {
        const nextOrigin = normalizedOrigin(baseUrl);
        const savedOrigin = normalizedOrigin(savedEndpoint.baseUrl);
        if (!nextOrigin || !savedOrigin || nextOrigin !== savedOrigin) {
          return sendError(
            res,
            400,
            "Base URL changed; please re-enter the API key for the new host"
          );
        }
        apiKey = savedEndpoint.apiKey || "";
      }
      target = {
        baseUrl,
        apiKey,
        model:
          typeof supplied.model === "string" ? supplied.model.trim() : savedEndpoint?.model || ""
      };
    } else if (savedEndpoint) {
      target = savedEndpoint;
    }
    if (!target) {
      if (loadError) throw new PwaConfigError(loadError, 400);
      return sendError(res, 400, "Choose a saved endpoint or provide endpoint details to test.");
    }

    const result = await testPwaLlmEndpoint(
      target,
      savedConfig?.llm.retryPolicy
    );
    return sendJson(res, 200, { ok: true, result });
  }

  if (method === "POST" && pathname === "/api/pwa/tts/test") {
    const body = await readJsonBody<{
      track?: "primary" | "fallback";
      sampleText?: string;
      tts?: Partial<PwaTtsConfig>;
      fallback?: Partial<PwaTtsFallbackConfig>;
    }>(req);
    const cfg = store.getConfig();
    let savedConfig: PwaRuntimeConfig | null = null;
    if (cfg.s3 && cfg.pwaConfigKey?.trim()) {
      try {
        savedConfig =
          (await loadPwaRuntimeConfig(new S3ObjectStorage(cfg.s3), cfg.pwaConfigKey))?.config ?? null;
      } catch {
        savedConfig = null;
      }
    }

    const savedProfiles: PwaApiProfile[] = Array.isArray(savedConfig?.apiProfiles)
      ? savedConfig!.apiProfiles!
      : [];
    const findSavedProfile = (credId: unknown): PwaApiProfile | undefined => {
      const cleanId = typeof credId === "string" ? credId.trim() : "";
      return cleanId ? savedProfiles.find((p) => p.id === cleanId) : undefined;
    };

    const resolveApiKey = (
      suppliedKey: unknown,
      savedKey: string | undefined,
      suppliedBaseUrl: string,
      savedBaseUrl: string | undefined,
      provider: PwaTtsProvider,
      credentialId?: unknown
    ): string => {
      const cleanSupplied = typeof suppliedKey === "string" ? suppliedKey.trim() : "";
      if (cleanSupplied) return cleanSupplied;
      const linked = findSavedProfile(credentialId);
      if (linked?.apiKey?.trim()) return linked.apiKey.trim();
      if (!savedKey?.trim()) return "";
      const defaultOrigin =
        provider === "openai-tts"
          ? "https://api.openai.com"
          : provider === "qwen-tts"
            ? "https://dashscope.aliyuncs.com"
            : "https://generativelanguage.googleapis.com";
      const nextOrigin = normalizedOrigin(suppliedBaseUrl || defaultOrigin);
      const prevOrigin = normalizedOrigin(savedBaseUrl || defaultOrigin);
      return nextOrigin && prevOrigin && nextOrigin === prevOrigin ? savedKey.trim() : "";
    };

    const defaultModel = (p: PwaTtsProvider) =>
      p === "openai-tts"
        ? "tts-1"
        : p === "qwen-tts"
          ? "qwen3-tts-instruct-flash"
          : "gemini-3.8-flash-tts";
    const defaultVoice = (p: PwaTtsProvider) =>
      p === "openai-tts" ? "nova" : p === "qwen-tts" ? "Cherry" : "Leda";

    if (body.track === "fallback") {
      const savedFallback = savedConfig?.tts?.fallback;
      const supplied = body.fallback && typeof body.fallback === "object" ? body.fallback : {};
      const type =
        supplied.type === "gemini-tts" ||
        supplied.type === "qwen-tts" ||
        supplied.type === "openai-tts" ||
        supplied.type === "none"
          ? supplied.type
          : savedFallback?.type || "none";
      if (type === "none") {
        return sendError(res, 400, "请先选择备用云端 TTS 服务商。");
      }
      const fbCredId =
        typeof supplied.credentialId === "string" ? supplied.credentialId : savedFallback?.credentialId;
      const linkedFb = findSavedProfile(fbCredId);
      const fbSlotKind =
        type === "qwen-tts" ? "tts-qwen" : type === "openai-tts" ? "tts-openai" : "tts-gemini";
      const baseUrl =
        (typeof supplied.baseUrl === "string" && supplied.baseUrl.trim()) ||
        (linkedFb ? resolveProfileBaseUrlForSlot(linkedFb, fbSlotKind) : "") ||
        savedFallback?.baseUrl ||
        "";
      const apiKey = resolveApiKey(
        supplied.apiKey,
        savedFallback?.apiKey,
        baseUrl,
        savedFallback?.baseUrl,
        type,
        fbCredId
      );
      const result = await testPwaTtsEndpoint(
        {
          provider: type,
          baseUrl,
          apiKey,
          model:
            typeof supplied.model === "string" && supplied.model.trim()
              ? supplied.model.trim()
              : savedFallback?.model || defaultModel(type),
          voiceId:
            typeof supplied.voiceId === "string" && supplied.voiceId.trim()
              ? supplied.voiceId.trim()
              : savedFallback?.voiceId || defaultVoice(type),
          baseStyle: savedConfig?.tts?.baseStyle,
          emotionMode: savedConfig?.tts?.emotionMode ?? "local"
        },
        typeof body.sampleText === "string" ? body.sampleText : undefined
      );
      return sendJson(res, 200, { ok: true, result });
    }

    const savedTts = savedConfig?.tts;
    const supplied = body.tts && typeof body.tts === "object" ? body.tts : {};
    const rawProv = supplied.provider || savedTts?.provider;
    const provider: PwaTtsProvider =
      rawProv === "openai-tts"
        ? "openai-tts"
        : rawProv === "qwen-tts"
          ? "qwen-tts"
          : "gemini-tts";
    const ttsCredId =
      typeof supplied.credentialId === "string" ? supplied.credentialId : savedTts?.credentialId;
    const linkedTts = findSavedProfile(ttsCredId);
    const ttsSlotKind =
      provider === "qwen-tts" ? "tts-qwen" : provider === "openai-tts" ? "tts-openai" : "tts-gemini";
    const baseUrl =
      (typeof supplied.baseUrl === "string" && supplied.baseUrl.trim()) ||
      (linkedTts ? resolveProfileBaseUrlForSlot(linkedTts, ttsSlotKind) : "") ||
      savedTts?.baseUrl ||
      "";
    const apiKey = resolveApiKey(
      supplied.apiKey,
      savedTts?.apiKey,
      baseUrl,
      savedTts?.baseUrl,
      provider,
      ttsCredId
    );
    const emotionMode: PwaTtsEmotionMode =
      supplied.emotionMode === "llm" || supplied.emotionMode === "off" || supplied.emotionMode === "local"
        ? supplied.emotionMode
        : savedTts?.emotionMode ?? "local";
    const result = await testPwaTtsEndpoint(
      {
        provider,
        baseUrl,
        apiKey,
        model:
          typeof supplied.model === "string" && supplied.model.trim()
            ? supplied.model.trim()
            : savedTts?.model || defaultModel(provider),
        voiceId:
          typeof supplied.voiceId === "string" && supplied.voiceId.trim()
            ? supplied.voiceId.trim()
            : savedTts?.voiceId || defaultVoice(provider),
        baseStyle:
          typeof supplied.baseStyle === "string" ? supplied.baseStyle.trim() : savedTts?.baseStyle,
        emotionMode
      },
      typeof body.sampleText === "string" ? body.sampleText : undefined
    );
    return sendJson(res, 200, { ok: true, result });
  }

  if (method === "POST" && pathname === "/api/pwa/tts/voices/create") {
    const body = await readJsonBody<{
      provider?: PwaTtsProvider;
      credentialId?: string;
      mode?: "design" | "remix" | "clone";
      baseUrl?: string;
      apiKey?: string;
      model?: string;
      displayName?: string;
      description?: string;
      previewText?: string;
      audioBase64?: string;
      mimeType?: string;
      baseVoice?: string;
      languageCode?: string;
      gender?: "female" | "male" | "neutral";
    }>(req);
    const cfg = store.getConfig();
    let savedConfig: PwaRuntimeConfig | null = null;
    if (cfg.s3 && cfg.pwaConfigKey?.trim()) {
      try {
        savedConfig = (await loadPwaRuntimeConfig(new S3ObjectStorage(cfg.s3), cfg.pwaConfigKey))?.config ?? null;
      } catch {
        savedConfig = null;
      }
    }
    const savedTts = savedConfig?.tts;
    const savedProfiles = Array.isArray(savedConfig?.apiProfiles) ? savedConfig!.apiProfiles! : [];
    const credId =
      typeof body.credentialId === "string" ? body.credentialId.trim() : savedTts?.credentialId || "";
    const linkedProfile = credId ? savedProfiles.find((p) => p.id === credId) : undefined;

    const provider: PwaTtsProvider =
      body.provider === "qwen-tts" || (!body.provider && savedTts?.provider === "qwen-tts")
        ? "qwen-tts"
        : "gemini-tts";
    const defOrigin =
      provider === "qwen-tts"
        ? "https://dashscope.aliyuncs.com"
        : "https://generativelanguage.googleapis.com";
    const slotKind = provider === "qwen-tts" ? "tts-qwen" : "tts-gemini";
    const baseUrl =
      (typeof body.baseUrl === "string" && body.baseUrl.trim()) ||
      (linkedProfile ? resolveProfileBaseUrlForSlot(linkedProfile, slotKind) : "") ||
      savedTts?.baseUrl ||
      "";
    let apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    if (!apiKey && linkedProfile?.apiKey) {
      apiKey = linkedProfile.apiKey;
    } else if (!apiKey && savedTts?.apiKey) {
      const savedDef =
        savedTts.provider === "qwen-tts"
          ? "https://dashscope.aliyuncs.com"
          : "https://generativelanguage.googleapis.com";
      if (normalizedOrigin(baseUrl || defOrigin) === normalizedOrigin(savedTts.baseUrl || savedDef)) {
        apiKey = savedTts.apiKey;
      }
    }
    if (provider === "qwen-tts") {
      const explicitTarget =
        typeof body.model === "string" && /(-vd|-vc|^qwen-audio-)/i.test(body.model.trim())
          ? body.model.trim()
          : undefined;
      const result = await createQwenCustomVoice({
        baseUrl,
        apiKey,
        mode: body.mode === "clone" ? "clone" : "design",
        displayName: typeof body.displayName === "string" ? body.displayName : "neko_voice",
        voicePrompt: typeof body.description === "string" ? body.description : "",
        previewText: typeof body.previewText === "string" ? body.previewText : undefined,
        audioBase64: typeof body.audioBase64 === "string" ? body.audioBase64 : undefined,
        mimeType: typeof body.mimeType === "string" ? body.mimeType : undefined,
        targetModel: explicitTarget,
        language: "zh"
      });
      return sendJson(res, 200, { ok: true, result });
    }
    const result = await createGeminiCustomVoice({
      baseUrl,
      apiKey,
      model:
        typeof body.model === "string" && body.model.trim()
          ? body.model.trim()
          : savedTts?.model || "gemini-3.8-flash-tts",
      mode: body.mode === "remix" ? "remix" : "design",
      displayName: typeof body.displayName === "string" ? body.displayName : "白洲月专属声线",
      description: typeof body.description === "string" ? body.description : "",
      baseVoice: typeof body.baseVoice === "string" ? body.baseVoice : undefined,
      languageCode: typeof body.languageCode === "string" ? body.languageCode : "zh-CN",
      gender: body.gender === "male" || body.gender === "neutral" ? body.gender : "female"
    });
    return sendJson(res, 200, { ok: true, result });
  }

  if (method === "POST" && pathname === "/api/pwa/tts/voices/list") {
    const body = await readJsonBody<{
      provider?: PwaTtsProvider;
      credentialId?: string;
      baseUrl?: string;
      apiKey?: string;
    }>(req);
    const cfg = store.getConfig();
    let savedConfig: PwaRuntimeConfig | null = null;
    if (cfg.s3 && cfg.pwaConfigKey?.trim()) {
      try {
        savedConfig = (await loadPwaRuntimeConfig(new S3ObjectStorage(cfg.s3), cfg.pwaConfigKey))?.config ?? null;
      } catch {
        savedConfig = null;
      }
    }
    const savedTts = savedConfig?.tts;
    const savedProfiles = Array.isArray(savedConfig?.apiProfiles) ? savedConfig!.apiProfiles! : [];
    const credId =
      typeof body.credentialId === "string" ? body.credentialId.trim() : savedTts?.credentialId || "";
    const linkedProfile = credId ? savedProfiles.find((p) => p.id === credId) : undefined;

    const provider: PwaTtsProvider =
      body.provider === "qwen-tts" || (!body.provider && savedTts?.provider === "qwen-tts")
        ? "qwen-tts"
        : "gemini-tts";
    const defOrigin =
      provider === "qwen-tts"
        ? "https://dashscope.aliyuncs.com"
        : "https://generativelanguage.googleapis.com";
    const slotKind = provider === "qwen-tts" ? "tts-qwen" : "tts-gemini";
    const baseUrl =
      (typeof body.baseUrl === "string" && body.baseUrl.trim()) ||
      (linkedProfile ? resolveProfileBaseUrlForSlot(linkedProfile, slotKind) : "") ||
      savedTts?.baseUrl ||
      "";
    let apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    if (!apiKey && linkedProfile?.apiKey) {
      apiKey = linkedProfile.apiKey;
    } else if (!apiKey && savedTts?.apiKey) {
      const savedDef =
        savedTts.provider === "qwen-tts"
          ? "https://dashscope.aliyuncs.com"
          : "https://generativelanguage.googleapis.com";
      if (normalizedOrigin(baseUrl || defOrigin) === normalizedOrigin(savedTts.baseUrl || savedDef)) {
        apiKey = savedTts.apiKey;
      }
    }
    const result =
      provider === "qwen-tts"
        ? await listQwenCustomVoices({ baseUrl, apiKey })
        : await listGeminiCustomVoices({ baseUrl, apiKey });
    return sendJson(res, 200, result);
  }

  if (method === "POST" && pathname === "/api/pwa/models/list") {
    const body = await readJsonBody<{
      credentialId?: string;
      kind?: PwaApiProfileKind;
      baseUrl?: string;
      apiKey?: string;
      purpose?: "llm" | "tts" | "all";
      endpointId?: string;
      track?: "tts" | "tts-fallback" | "llm";
      saveToProfile?: boolean;
    }>(req);
    const cfg = store.getConfig();
    let savedConfig: PwaRuntimeConfig | null = null;
    let savedEtag: string | undefined;
    if (cfg.s3 && cfg.pwaConfigKey?.trim()) {
      try {
        const loaded = await loadPwaRuntimeConfig(new S3ObjectStorage(cfg.s3), cfg.pwaConfigKey);
        savedConfig = loaded?.config ?? null;
        savedEtag = loaded?.etag;
      } catch {
        savedConfig = null;
      }
    }
    const savedProfiles = Array.isArray(savedConfig?.apiProfiles) ? savedConfig!.apiProfiles! : [];
    const credId = typeof body.credentialId === "string" ? body.credentialId.trim() : "";
    const linkedProfile = credId ? savedProfiles.find((p) => p.id === credId) : undefined;

    let kind: PwaApiProfileKind | undefined =
      body.kind === "gemini" ||
      body.kind === "dashscope" ||
      body.kind === "openai" ||
      body.kind === "openai-compat"
        ? body.kind
        : linkedProfile?.kind;
    let baseUrl =
      (typeof body.baseUrl === "string" && body.baseUrl.trim()) ||
      linkedProfile?.baseUrl ||
      "";
    let apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";

    if (!apiKey && linkedProfile?.apiKey) {
      apiKey = linkedProfile.apiKey;
    } else if (!apiKey && savedConfig) {
      if (body.track === "tts" && savedConfig.tts?.apiKey) {
        const defOrigin =
          savedConfig.tts.provider === "qwen-tts"
            ? "https://dashscope.aliyuncs.com"
            : savedConfig.tts.provider === "openai-tts"
              ? "https://api.openai.com"
              : "https://generativelanguage.googleapis.com";
        const nextOrigin = normalizedOrigin(baseUrl || defOrigin);
        const prevOrigin = normalizedOrigin(savedConfig.tts.baseUrl || defOrigin);
        if (nextOrigin && prevOrigin && nextOrigin === prevOrigin) {
          apiKey = savedConfig.tts.apiKey;
          if (!baseUrl) baseUrl = savedConfig.tts.baseUrl || defOrigin;
        }
      } else if (body.track === "tts-fallback" && savedConfig.tts?.fallback?.apiKey) {
        const fb = savedConfig.tts.fallback;
        const defOrigin =
          fb.type === "qwen-tts"
            ? "https://dashscope.aliyuncs.com"
            : fb.type === "openai-tts"
              ? "https://api.openai.com"
              : "https://generativelanguage.googleapis.com";
        const nextOrigin = normalizedOrigin(baseUrl || defOrigin);
        const prevOrigin = normalizedOrigin(fb.baseUrl || defOrigin);
        if (nextOrigin && prevOrigin && nextOrigin === prevOrigin) {
          apiKey = fb.apiKey || "";
          if (!baseUrl) baseUrl = fb.baseUrl || defOrigin;
        }
      } else {
        const allEps = [savedConfig.llm.primary, ...(savedConfig.llm.fallbacks || [])];
        const ep = body.endpointId
          ? allEps.find((item) => item.id === body.endpointId)
          : allEps.find((item) => normalizedOrigin(item.baseUrl) === normalizedOrigin(baseUrl));
        if (ep?.apiKey && normalizedOrigin(baseUrl || ep.baseUrl) === normalizedOrigin(ep.baseUrl)) {
          apiKey = ep.apiKey;
          if (!baseUrl) baseUrl = ep.baseUrl;
        }
      }
    }

    const purpose =
      body.purpose === "llm" || body.purpose === "tts" || body.purpose === "all"
        ? body.purpose
        : body.track === "tts" || body.track === "tts-fallback"
          ? "tts"
          : body.track === "llm"
            ? "llm"
            : "all";
    const result = await fetchProviderModels({ kind, baseUrl, apiKey, purpose });

    let updatedConfig: ReturnType<typeof redactPwaRuntimeConfig> | undefined;
    if (
      body.saveToProfile &&
      linkedProfile &&
      savedConfig && savedEtag &&
      cfg.s3 &&
      cfg.pwaConfigKey?.trim() &&
      result.liveCount > 0
    ) {
      const liveIds = result.models.filter((m) => m.group === "live").map((m) => m.id).slice(0, 180);
      const now = new Date().toISOString();
      const nextProfiles = savedProfiles.map((p) =>
        p.id === linkedProfile.id
          ? { ...p, cachedModels: liveIds, modelsFetchedAt: now }
          : p
      );
      const nextConfig: PwaRuntimeConfig = {
        ...savedConfig,
        apiProfiles: nextProfiles,
        updatedAt: now,
        updatedByDevice: cfg.deviceName || cfg.deviceId
      };
      await savePwaRuntimeConfig(new S3ObjectStorage(cfg.s3), cfg.pwaConfigKey, nextConfig, { ifMatch: savedEtag });
      updatedConfig = redactPwaRuntimeConfig(nextConfig);
    }

    return sendJson(res, 200, {
      ok: true,
      result,
      ...(updatedConfig ? { config: updatedConfig } : {})
    });
  }

  if (method === "POST" && pathname === "/api/pwa/profiles/import-existing") {
    const cfg = store.getConfig();
    if (!cfg.s3 || !cfg.pwaConfigKey?.trim()) {
      return sendError(res, 400, "请先配置 S3/R2 与本地 pwaConfigKey 后再导入已有 API 凭证。");
    }
    const storage = new S3ObjectStorage(cfg.s3);
    const loaded = await loadPwaRuntimeConfig(storage, cfg.pwaConfigKey);
    if (!loaded?.config) {
      return sendError(res, 400, "尚未保存 PWA 运行时配置，暂无可导入的已有凭证。");
    }
    const migrated = importExistingApiProfilesFromConfig(loaded.config);
    if (migrated.importedCount > 0 || migrated.boundSlots > 0) {
      migrated.config.updatedByDevice = cfg.deviceName || cfg.deviceId;
      await savePwaRuntimeConfig(storage, cfg.pwaConfigKey, migrated.config, { ifMatch: loaded.etag });
    }
    return sendJson(res, 200, {
      ok: true,
      importedCount: migrated.importedCount,
      boundSlots: migrated.boundSlots,
      config: redactPwaRuntimeConfig(migrated.config)
    });
  }

  if (method === "POST" && pathname === "/api/pwa/tts/voices/analyze") {
    const body = await readJsonBody<{
      audioBase64?: string;
      mimeType?: string;
      filename?: string;
      hint?: string;
      baseUrl?: string;
      apiKey?: string;
    }>(req);
    const cfg = store.getConfig();
    let savedConfig: PwaRuntimeConfig | null = null;
    if (cfg.s3 && cfg.pwaConfigKey?.trim()) {
      try {
        savedConfig =
          (await loadPwaRuntimeConfig(new S3ObjectStorage(cfg.s3), cfg.pwaConfigKey))?.config ?? null;
      } catch {
        savedConfig = null;
      }
    }
    const savedTts = savedConfig?.tts;
    const savedGeminiProfile = (savedConfig?.apiProfiles || []).find(
      (p) => p.kind === "gemini" && p.apiKey?.trim()
    );
    const baseUrl =
      (typeof body.baseUrl === "string" && body.baseUrl.trim()) ||
      (savedTts?.provider === "gemini-tts" ? savedTts.baseUrl || "" : "") ||
      (savedGeminiProfile ? resolveProfileBaseUrlForSlot(savedGeminiProfile, "tts-gemini") : "");
    let geminiApiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    if (!geminiApiKey && savedTts?.apiKey && savedTts.provider === "gemini-tts") {
      const defOrigin = "https://generativelanguage.googleapis.com";
      if (normalizedOrigin(baseUrl || defOrigin) === normalizedOrigin(savedTts.baseUrl || defOrigin)) {
        geminiApiKey = savedTts.apiKey;
      }
    }
    if (!geminiApiKey && savedGeminiProfile?.apiKey) {
      geminiApiKey = savedGeminiProfile.apiKey;
    }
    const llmEndpoints = savedConfig
      ? [savedConfig.llm.primary, ...(savedConfig.llm.fallbacks || [])]
      : [];
    const result = await analyzeReferenceVoiceClip({
      audioBase64: typeof body.audioBase64 === "string" ? body.audioBase64 : "",
      mimeType: typeof body.mimeType === "string" ? body.mimeType : "audio/wav",
      filename: typeof body.filename === "string" ? body.filename : undefined,
      hint: typeof body.hint === "string" ? body.hint : undefined,
      geminiApiKey,
      geminiBaseUrl: baseUrl,
      llmEndpoints
    });
    return sendJson(res, 200, { ok: true, result });
  }

  if (method === "GET" && pathname === "/api/pwa/push/status") {
    const cfg = store.getConfig();
    if (!cfg.s3) {
      return sendJson(res, 200, { ok: true, subscriptionCount: 0, devices: [] });
    }
    try {
      const storage = new S3ObjectStorage(cfg.s3);
      const subs = await listDesktopPushSubscriptions(storage);
      return sendJson(res, 200, {
        ok: true,
        subscriptionCount: subs.length,
        devices: subs.map((s) => ({
          id: s.id,
          deviceLabel: s.deviceLabel || "移动设备",
          personaId: s.personaId || null,
          personaIds: s.personaIds || (s.personaId ? [s.personaId] : []),
          updatedAt: s.updatedAt || s.createdAt || null
        }))
      });
    } catch (err) {
      return sendJson(res, 200, {
        ok: false,
        subscriptionCount: 0,
        devices: [],
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }

  if (method === "POST" && pathname === "/api/pwa/push/vapid/generate") {
    const cfg = store.getConfig();
    if (!cfg.s3) {
      return sendError(res, 400, "请先在「云端」配置 S3/R2 存储后再生成 VAPID 密钥对。");
    }
    if (!cfg.pwaConfigKey?.trim()) {
      return sendError(res, 400, "请先在「移动端 PWA」配置本地 pwaConfigKey 后再生成 VAPID 密钥对。");
    }
    const body = await readJsonBody<{ subject?: string; enable?: boolean }>(req);
    const storage = new S3ObjectStorage(cfg.s3);
    const existing = await loadPwaRuntimeConfig(storage, cfg.pwaConfigKey);
    const pair = await generateVapidKeyPair();
    const updated = buildUpdatedPwaRuntimeConfig(
      {
        webPush: {
          enabled: body.enable !== false,
          ...(typeof body.subject === "string" && body.subject.trim()
            ? { subject: body.subject.trim() }
            : {}),
          vapidPublicKey: pair.vapidPublicKey,
          vapidPrivateKeyJwk: pair.vapidPrivateKeyJwk
        }
      },
      existing?.config ?? createDefaultPwaRuntimeConfig({ deviceId: cfg.deviceName || cfg.deviceId }),
      { deviceId: cfg.deviceName || cfg.deviceId }
    );
    await savePwaRuntimeConfig(storage, cfg.pwaConfigKey, updated, existing ? { ifMatch: existing.etag } : { ifNoneMatch: "*" });
    return sendJson(res, 200, {
      ok: true,
      config: redactPwaRuntimeConfig(updated),
      vapidPublicKey: pair.vapidPublicKey
    });
  }

  if (method === "POST" && pathname === "/api/pwa/push/test") {
    const cfg = store.getConfig();
    if (!cfg.s3 || !cfg.pwaConfigKey?.trim()) {
      return sendError(res, 400, "请先配置 S3/R2 与本地 pwaConfigKey。");
    }
    const body = await readJsonBody<{ personaId?: string; message?: string }>(req);
    const storage = new S3ObjectStorage(cfg.s3);
    const loaded = await loadPwaRuntimeConfig(storage, cfg.pwaConfigKey);
    if (!loaded?.config) {
      return sendError(res, 400, "尚未在 R2 保存 PWA 加密运行时配置。");
    }
    const personas = store.listPersonas();
    const activeId = body.personaId?.trim() || loaded.config.webPush?.activePersonaId || cfg.activePersonaId;
    const persona = personas.find((p) => p.id === activeId);
    if (!persona) return sendError(res, 404, "推送目标不存在或已删除");
    const title = persona?.displayName || persona?.name || "CloudSoul";
    const textBody =
      typeof body.message === "string" && body.message.trim()
        ? body.message.trim().slice(0, 160)
        : "桌面控制台发来的推送测试已送达！点开即可回到对话。";
    const result = await sendDesktopTestWebPush(storage, loaded.config, {
      title,
      body: textBody,
      personaId: persona?.id
    });
    return sendJson(res, 200, { ok: true, result });
  }

  // ---- S3 Config, Sync & Pairing ----
  if (method === "POST" && pathname === "/api/s3/config") {
    const body = await readJsonBody<{
      endpoint: string;
      region?: string;
      bucket: string;
      prefix?: string;
      accessKeyId?: string;
      secretAccessKey?: string;
      forcePathStyle?: boolean;
      deviceName?: string;
      autoSyncOnStart?: boolean;
      autoSyncIntervalMinutes?: number;
    }>(req);

    const prev = store.getConfig();
    const s3: S3Config = {
      endpoint: body.endpoint,
      region: body.region || "auto",
      bucket: body.bucket,
      prefix: body.prefix || "cloud-soul",
      accessKeyId: body.accessKeyId?.trim() || prev.s3?.accessKeyId || "",
      secretAccessKey: body.secretAccessKey?.trim() || prev.s3?.secretAccessKey || "",
      forcePathStyle: Boolean(body.forcePathStyle)
    };
    if (!s3.endpoint || !s3.bucket || !s3.accessKeyId || !s3.secretAccessKey) {
      return sendError(res, 400, "endpoint, bucket, accessKeyId, and secretAccessKey are required.");
    }
    store.updateConfig({
      s3,
      deviceName: body.deviceName?.trim() || prev.deviceName,
      autoSyncOnStart: body.autoSyncOnStart ?? prev.autoSyncOnStart,
      autoSyncIntervalMinutes: body.autoSyncIntervalMinutes ?? prev.autoSyncIntervalMinutes
    });
    scheduleBackgroundAutoSync();
    return sendJson(res, 200, { ok: true, status: getRedactedStatus() });
  }

  if (method === "POST" && pathname === "/api/s3/test") {
    const result = await CloudSyncEngine.fromStore(store).testConnection();
    if (!result.ok) {
      return sendJson(res, 502, {
        ok: false,
        error: result.message || "S3 connection test failed.",
        result
      });
    }
    return sendJson(res, 200, { ok: true, result });
  }

  if (method === "POST" && pathname === "/api/sync") {
    const report = await runSerializedSync();
    return sendJson(res, 200, { ok: true, report, status: getRedactedStatus() });
  }

  if (method === "POST" && pathname === "/api/pairing/export") {
    const pairingCode = store.exportPairingCode();
    return sendJson(res, 200, { ok: true, pairingCode });
  }

  if (method === "POST" && pathname === "/api/pairing/import") {
    const body = await readJsonBody<{ pairingCode: string; syncNow?: boolean }>(req);
    if (!body.pairingCode) return sendError(res, 400, "pairingCode is required.");
    const bundle = decodePairingCode(body.pairingCode);
    store.importPairingCode(body.pairingCode);
    if (bundle.pwaConfigKey !== undefined || bundle.pwaUrl !== undefined) {
      store.updateConfig({
        ...(bundle.pwaConfigKey !== undefined ? { pwaConfigKey: bundle.pwaConfigKey } : {}),
        ...(bundle.pwaUrl !== undefined ? { pwaUrl: bundle.pwaUrl } : {})
      });
    }
    scheduleBackgroundAutoSync();
    const report = body.syncNow !== false ? await runSerializedSync() : null;
    return sendJson(res, 200, { ok: true, report, status: getRedactedStatus() });
  }

  return sendError(res, 404, `Not found: ${method} ${pathname}`);
}

const server = http.createServer((req, res) => {
  // Security headers on every response. Framing stays allowed because Antigravity
  // embeds this Console in its Sidebar iframe.
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");

  if (!isAllowedHostHeader(req.headers.host)) {
    res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: "Host header is not allowed." }));
    return;
  }

  const method = (req.method || "GET").toUpperCase();
  let url: URL;
  try {
    url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Invalid request URL");
    return;
  }

  if (url.pathname.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(method)) {
    if (!isAllowedOrigin(req.headers.origin)) {
      res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Origin is not allowed." }));
      return;
    }
    if (hasRequestBody(req) && !hasJsonContentType(req)) {
      res.writeHead(415, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Content-Type must be application/json." }));
      return;
    }
  }

  if (url.pathname.startsWith("/api/")) {
    handleApi(req, res, url).catch((err) => {
      if (err?.conflict) return sendJson(res, 409, { ok: false, error: err.message, conflict: err.conflict });
      if (err instanceof ObjectStoragePreconditionError) {
        return sendError(res, 409, "云端数据已被其他设备修改，请刷新后重试。");
      }
      sendError(res, err instanceof PwaConfigError ? err.statusCode : 500, err);
    });
    return;
  }

  const staticEntry = STATIC_FILES[url.pathname];
  if (staticEntry) {
    if (!fs.existsSync(staticEntry.filePath)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("CloudSoul console asset not found.");
      return;
    }
    res.writeHead(200, {
      "Content-Type": staticEntry.contentType,
      "Cache-Control": "no-store"
    });
    if (url.pathname === "/" || url.pathname === "/index.html") {
      const html = fs.readFileSync(staticEntry.filePath, "utf8");
      const tokenScript = `<script>window.__CS_TOKEN__ = ${JSON.stringify(UI_TOKEN)};</script>`;
      const injected = html.includes("</head>")
        ? html.replace("</head>", `  ${tokenScript}\n</head>`)
        : tokenScript + html;
      res.end(injected);
      return;
    }
    res.end(fs.readFileSync(staticEntry.filePath));
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
});

server.on("error", (err: NodeJS.ErrnoException) => {
  const code = err.code ? ` (${err.code})` : "";
  console.error(
    `[cloud-soul] Sidecar console failed to listen on 127.0.0.1:${PORT}: ${err.message}${code}`
  );
  process.exitCode = 1;
});

scheduleBackgroundAutoSync();
server.listen(PORT, "127.0.0.1", () => {
  console.log(`[cloud-soul] Sidecar console running at http://127.0.0.1:${PORT}`);
});

// Auto-exit when dist/sidecars/console/server.js is updated on disk so Antigravity restart_policy reloads it
const selfPath = fileURLToPath(import.meta.url);
const bootMtimeMs = fs.existsSync(selfPath) ? fs.statSync(selfPath).mtimeMs : 0;
if (bootMtimeMs > 0) {
  const watchTimer = setInterval(() => {
    try {
      const nowMtime = fs.statSync(selfPath).mtimeMs;
      if (nowMtime !== bootMtimeMs && !syncInFlight) {
        console.log("[cloud-soul] Detected updated server bundle on disk; restarting sidecar...");
        server.close(() => process.exit(1));
        setTimeout(() => process.exit(1), 1500).unref();
      }
    } catch {
      // Ignore transient disk states during copy
    }
  }, 2500);
  watchTimer.unref();
}
