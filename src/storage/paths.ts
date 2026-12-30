import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PERSONA_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function isValidPersonaId(id: unknown): boolean {
  return typeof id === "string" && PERSONA_ID_RE.test(id);
}

export function assertValidPersonaId(id: string): string {
  if (!isValidPersonaId(id)) {
    throw new Error(`Invalid personaId: ${JSON.stringify(id)}`);
  }
  return id;
}

/** Resolve a path strictly beneath `root` (rejecting traversal / absolute segments). */
function resolveWithin(root: string, ...segments: string[]): string {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, ...segments);
  if (!resolved.startsWith(resolvedRoot + path.sep)) {
    throw new Error("Resolved path escapes its root directory.");
  }
  return resolved;
}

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
  operationDbPath: string;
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
    indexDbPath: path.join(rootDir, "index.sqlite"),
    operationDbPath: path.join(rootDir, "operations.sqlite")
  };

  for (const dir of [paths.rootDir, paths.vaultDir, paths.personasDir, paths.exportsDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  return paths;
}

export function personaRootDir(paths: VaultPaths, personaId: string): string {
  assertValidPersonaId(personaId);
  return resolveWithin(paths.personasDir, personaId);
}

export function personaEventsDir(paths: VaultPaths, personaId: string): string {
  const root = personaRootDir(paths, personaId);
  return resolveWithin(root, "events");
}

export function personaHandoffPath(paths: VaultPaths, personaId: string): string {
  const root = personaRootDir(paths, personaId);
  return resolveWithin(root, "handoff.json");
}

export function personaGalleryConfigPath(paths: VaultPaths, personaId: string): string {
  const root = personaRootDir(paths, personaId);
  return resolveWithin(root, "gallery-categories.json");
}

export function personaSocialGraphPath(paths: VaultPaths, personaId: string): string {
  const root = personaRootDir(paths, personaId);
  return resolveWithin(root, "social-links.json");
}

export function blobLocalPath(paths: VaultPaths, personaId: string, sha256: string): string {
  assertValidPersonaId(personaId);
  const shard = sha256.slice(0, 2);
  const root = personaRootDir(paths, personaId);
  const dir = resolveWithin(root, "blobs", shard);
  fs.mkdirSync(dir, { recursive: true });
  return resolveWithin(dir, sha256);
}

export function thumbLocalPath(paths: VaultPaths, personaId: string, sha256: string): string {
  assertValidPersonaId(personaId);
  const shard = sha256.slice(0, 2);
  const root = personaRootDir(paths, personaId);
  const dir = resolveWithin(root, "thumbs", shard);
  fs.mkdirSync(dir, { recursive: true });
  return resolveWithin(dir, `${sha256}.webp`);
}

export function normalizeWorkspacePath(workspacePath: string): string {
  return path.resolve(workspacePath).replace(/\\/g, "/").toLowerCase();
}
