import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface VaultPaths {
  rootDir: string;
  configPath: string;
  syncStatePath: string;
  vaultDir: string;
  personasDir: string;
  // Legacy v1 paths (retained for automatic one-time migration only)
  legacyEventsDir: string;
  legacyHandoffsDir: string;
  legacyBlobsDir: string;
  legacyThumbsDir: string;
  exportsDir: string;
  indexDbPath: string;
}

export function resolveDataDir(overrideDir?: string): string {
  const dir =
    overrideDir ||
    process.env.CLOUD_SOUL_DATA_DIR ||
    process.env.PLUGIN_DATA ||
    path.join(os.homedir(), ".cloud-soul");
  return path.resolve(dir);
}

export function getVaultPaths(overrideDir?: string): VaultPaths {
  const rootDir = resolveDataDir(overrideDir);
  const vaultDir = path.join(rootDir, "vault");
  const paths: VaultPaths = {
    rootDir,
    configPath: path.join(rootDir, "config.json"),
    syncStatePath: path.join(rootDir, "sync-state.json"),
    vaultDir,
    personasDir: path.join(vaultDir, "personas"),
    legacyEventsDir: path.join(vaultDir, "events"),
    legacyHandoffsDir: path.join(vaultDir, "handoffs"),
    legacyBlobsDir: path.join(rootDir, "blobs"),
    legacyThumbsDir: path.join(rootDir, "thumbs"),
    exportsDir: path.join(rootDir, "exports"),
    indexDbPath: path.join(rootDir, "index.sqlite")
  };

  for (const dir of [paths.rootDir, paths.vaultDir, paths.personasDir, paths.exportsDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  return paths;
}

export function personaRootDir(paths: VaultPaths, personaId: string): string {
  return path.join(paths.personasDir, personaId);
}

export function personaEventsDir(paths: VaultPaths, personaId: string): string {
  return path.join(paths.personasDir, personaId, "events");
}

export function personaHandoffPath(paths: VaultPaths, personaId: string): string {
  return path.join(paths.personasDir, personaId, "handoff.json");
}

export function blobLocalPath(paths: VaultPaths, personaId: string, sha256: string): string {
  const shard = sha256.slice(0, 2);
  const dir = path.join(paths.personasDir, personaId, "blobs", shard);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, sha256);
}

export function thumbLocalPath(paths: VaultPaths, personaId: string, sha256: string): string {
  const shard = sha256.slice(0, 2);
  const dir = path.join(paths.personasDir, personaId, "thumbs", shard);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${sha256}.webp`);
}

export function normalizeWorkspacePath(workspacePath: string): string {
  return path.resolve(workspacePath).replace(/\\/g, "/").toLowerCase();
}
