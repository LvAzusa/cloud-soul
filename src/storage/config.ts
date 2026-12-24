import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LocalConfig, PairingBundle, S3Config, SyncState } from "../types.js";
import { createUlid } from "../utils/id.js";
import { normalizeWorkspacePath, type VaultPaths } from "./paths.js";

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, filePath);
}

export function createDefaultConfig(): LocalConfig {
  return {
    deviceId: `dev-${createUlid().toLowerCase()}`,
    deviceName: os.hostname() || "unknown-device",
    vaultId: `vault-${createUlid().toLowerCase()}`,
    activePersonaId: null,
    workspaceBindings: {},
    s3: null,
    autoSyncOnStart: true,
    autoSyncIntervalMinutes: 5,
    contextMode: "compact",
    autoInjectHandoffOnStart: true,
    devicePersonaSettings: {}
  };
}

export function loadConfig(paths: VaultPaths): LocalConfig {
  if (!fs.existsSync(paths.configPath)) {
    const cfg = createDefaultConfig();
    atomicWriteJson(paths.configPath, cfg);
    return cfg;
  }
  const raw = JSON.parse(fs.readFileSync(paths.configPath, "utf8")) as Partial<LocalConfig>;
  const defaults = createDefaultConfig();
  return {
    ...defaults,
    ...raw,
    workspaceBindings: raw.workspaceBindings ?? {},
    devicePersonaSettings: raw.devicePersonaSettings ?? {},
    s3: raw.s3 ? normalizeS3Config(raw.s3) : null
  };
}

export function saveConfig(paths: VaultPaths, config: LocalConfig): void {
  const normalized: LocalConfig = {
    ...config,
    s3: config.s3 ? normalizeS3Config(config.s3) : null
  };
  atomicWriteJson(paths.configPath, normalized);
}

export function normalizeS3Config(s3: S3Config): S3Config {
  const cleanPrefix = (s3.prefix || "cloud-soul").replace(/^\/+|\/+$/g, "");
  return {
    endpoint: s3.endpoint.trim().replace(/\/+$/, ""),
    region: (s3.region || "auto").trim(),
    bucket: s3.bucket.trim(),
    prefix: cleanPrefix || "cloud-soul",
    accessKeyId: s3.accessKeyId.trim(),
    secretAccessKey: s3.secretAccessKey.trim(),
    forcePathStyle: Boolean(s3.forcePathStyle)
  };
}

export function resolveEffectivePersonaId(config: LocalConfig, workspacePath?: string): string | null {
  if (workspacePath) {
    const key = normalizeWorkspacePath(workspacePath);
    if (Object.prototype.hasOwnProperty.call(config.workspaceBindings, key)) {
      return config.workspaceBindings[key];
    }
  }
  return config.activePersonaId;
}

export function createDefaultSyncState(): SyncState {
  return {
    lastSyncAt: null,
    lastError: null,
    vaultManifestSynced: false,
    remoteEventEtags: {},
    remotePersonaEtags: {},
    remoteHandoffEtags: {},
    remotePersonaVersions: {},
    uploadedEventBytes: {}
  };
}

export function loadSyncState(paths: VaultPaths): SyncState {
  if (!fs.existsSync(paths.syncStatePath)) {
    return createDefaultSyncState();
  }
  const raw = JSON.parse(fs.readFileSync(paths.syncStatePath, "utf8")) as Partial<SyncState>;
  return {
    ...createDefaultSyncState(),
    ...raw,
    remoteEventEtags: raw.remoteEventEtags ?? {},
    remotePersonaEtags: raw.remotePersonaEtags ?? {},
    remoteHandoffEtags: raw.remoteHandoffEtags ?? {},
    remotePersonaVersions: raw.remotePersonaVersions ?? {},
    uploadedEventBytes: raw.uploadedEventBytes ?? {}
  };
}

export function saveSyncState(paths: VaultPaths, state: SyncState): void {
  atomicWriteJson(paths.syncStatePath, state);
}

const PAIRING_PREFIX = "cloud-soul://pair/v1/";

export function encodePairingCode(config: LocalConfig): string {
  if (!config.s3) {
    throw new Error("S3 storage is not configured yet.");
  }
  const bundle: PairingBundle = {
    v: 1,
    vaultId: config.vaultId,
    activePersonaId: config.activePersonaId,
    s3: normalizeS3Config(config.s3),
    ...(config.pwaConfigKey?.trim() ? { pwaConfigKey: config.pwaConfigKey.trim() } : {}),
    ...(config.pwaUrl?.trim() ? { pwaUrl: config.pwaUrl.trim() } : {})
  };
  const payload = Buffer.from(JSON.stringify(bundle), "utf8").toString("base64url");
  return `${PAIRING_PREFIX}${payload}`;
}

export function decodePairingCode(code: string): PairingBundle {
  const trimmed = code.trim();
  const payload = trimmed.startsWith(PAIRING_PREFIX)
    ? trimmed.slice(PAIRING_PREFIX.length)
    : trimmed;
  const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<PairingBundle>;
  if (parsed.v !== 1 || !parsed.vaultId || !parsed.s3?.bucket || !parsed.s3?.endpoint) {
    throw new Error("Invalid CloudSoul pairing code.");
  }
  return {
    v: 1,
    vaultId: parsed.vaultId,
    activePersonaId: parsed.activePersonaId ?? null,
    s3: normalizeS3Config(parsed.s3),
    ...(typeof parsed.pwaConfigKey === "string" && parsed.pwaConfigKey.trim()
      ? { pwaConfigKey: parsed.pwaConfigKey.trim() }
      : {}),
    ...(typeof parsed.pwaUrl === "string" && parsed.pwaUrl.trim()
      ? { pwaUrl: parsed.pwaUrl.trim() }
      : {})
  };
}
