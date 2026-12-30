import { loadPwaRuntimeConfig } from "./pwa-config.js";
import {
  PWA_PERSONA_DIRECTORY_KEY,
  invalidateDesktopPersonaOverview,
  syncDesktopPersonaDirectory
} from "./projections.js";
import { isDeepStrictEqual } from "node:util";
import { resolveAutoMemoryPermission } from "../types.js";
import { ObjectStoragePreconditionError } from "./object-storage.js";
import fs from "node:fs";
import path from "node:path";
import type {
  PersonaCard,
  PersonaGalleryConfig,
  PersonaSocialGraph,
  SessionHandoff,
  SyncReport,
  SyncState
} from "../types.js";
import { sha256Buffer } from "../utils/id.js";
import { isValidPersonaId, personaEventsDir } from "../storage/paths.js";
import type { VaultStore } from "../storage/vault-store.js";
import { S3ObjectStorage, type ObjectStorageAdapter, type RemoteObjectSummary } from "./object-storage.js";

interface VaultManifest {
  vaultId: string;
  schemaVersion: 2;
  layout: "per-persona-v2";
  createdAt: string;
  updatedAt: string;
}

export class CloudSyncEngine {
  private readonly store: VaultStore;
  private readonly storage: ObjectStorageAdapter;

  constructor(store: VaultStore, storage: ObjectStorageAdapter) {
    this.store = store;
    this.storage = storage;
  }

  static fromStore(store: VaultStore): CloudSyncEngine {
    const cfg = store.getConfig();
    if (!cfg.s3) {
      throw new Error("Cloud S3 storage is not configured. Configure S3 or import a pairing code first.");
    }
    return new CloudSyncEngine(store, new S3ObjectStorage(cfg.s3));
  }

  async testConnection(): Promise<{ ok: boolean; latencyMs: number; message: string }> {
    return this.storage.testConnection();
  }

  async syncAll(): Promise<SyncReport> {
    this.store.ensureFreshProjection();
    const cfg = this.store.getConfig();
    const state = this.store.getSyncState();
    state.remotePersonaEtags = state.remotePersonaEtags ?? {};
    state.remoteHandoffEtags = state.remoteHandoffEtags ?? {};
    state.remoteGalleryConfigEtags = state.remoteGalleryConfigEtags ?? {};
    state.remoteSocialGraphEtags = state.remoteSocialGraphEtags ?? {};

    const report: SyncReport = {
      pulledPersonas: 0,
      pushedPersonas: 0,
      pulledEventFiles: 0,
      pushedEventFiles: 0,
      uploadedBlobs: 0,
      uploadedThumbs: 0,
      pulledThumbs: 0,
      conflicts: [],
      syncedAt: new Date().toISOString()
    };
    const dirtyPersonaIds = new Set(state.pendingProjectionPersonas ?? []);
    try {
      if (!state.vaultManifestSynced) {
        await this.ensureVaultManifest(cfg.vaultId);
        state.vaultManifestSynced = true;
      }

      // Single ListObjects call shared across all 5 sync phases (reduces R2 calls by ~85%)
      const remotePersonaTree = await this.storage.listObjects("personas/");

      const remoteProfiles: RemoteObjectSummary[] = [];
      const remoteEvents: RemoteObjectSummary[] = [];
      const remoteHandoffs: RemoteObjectSummary[] = [];
      const remoteGalleryConfigs: RemoteObjectSummary[] = [];
      const remoteSocialGraphs: RemoteObjectSummary[] = [];
      const remoteBlobKeys = new Set<string>();
      const remoteThumbKeys = new Set<string>();

      for (const obj of remotePersonaTree) {
        const personaKeyMatch = obj.key.match(/^personas\/([^/]+)\//);
        if (!personaKeyMatch || !isValidPersonaId(personaKeyMatch[1])) continue;
        if (/^personas\/[^/]+\/profile\.json$/.test(obj.key)) {
          remoteProfiles.push(obj);
        } else if (/^personas\/[^/]+\/events\/[^/]+\/[^/]+\.jsonl$/.test(obj.key)) {
          remoteEvents.push(obj);
        } else if (/^personas\/[^/]+\/handoff\.json$/.test(obj.key)) {
          remoteHandoffs.push(obj);
        } else if (/^personas\/[^/]+\/gallery-categories\.json$/.test(obj.key)) {
          remoteGalleryConfigs.push(obj);
        } else if (/^personas\/[^/]+\/social-links\.json$/.test(obj.key)) {
          remoteSocialGraphs.push(obj);
        } else if (/^personas\/[^/]+\/blobs\/[^/]+\/[^/]+$/.test(obj.key)) {
          remoteBlobKeys.add(obj.key);
        } else if (/^personas\/[^/]+\/thumbs\/[^/]+\/[^/]+\.webp$/.test(obj.key)) {
          remoteThumbKeys.add(obj.key);
        }
      }

      if (cfg.pwaConfigKey) {
        // Mirror only the global veto, never the encrypted credentials, for offline MCP writes.
        const runtime = await loadPwaRuntimeConfig(this.storage, cfg.pwaConfigKey).catch(() => undefined);
        const allowed = runtime === undefined ? false : runtime === null
          ? cfg.allowAutoMemoryCard : runtime.config.features?.allowAutoMemoryCard !== false;
        if (allowed !== cfg.allowAutoMemoryCard) this.store.updateConfig({ allowAutoMemoryCard: allowed });
      }
      const personasChanged = await this.syncPersonas(remoteProfiles, state, report, dirtyPersonaIds);
      await this.syncEvents(cfg.deviceId, remoteEvents, state, report, dirtyPersonaIds);
      await this.syncHandoffs(remoteHandoffs, state);
      await this.syncGalleryConfigs(remoteGalleryConfigs, state);
      await this.syncSocialGraphs(remoteSocialGraphs, state, dirtyPersonaIds);
      await this.uploadPendingBlobs(remoteBlobKeys, report);
      await this.syncThumbs(remoteThumbKeys, report);

      // Phase 1D: maintain lightweight R2 projections when PWA is enabled or projections
      // already exist in R2 (zero extra R2 calls on idle sync or desktop-only vaults).
      const pwaConfigured = Boolean(cfg.pwaConfigKey?.trim() || cfg.pwaUrl?.trim());
      const hasProjectionChanges = personasChanged || dirtyPersonaIds.size > 0 || state.pendingDirectorySync;
      if (hasProjectionChanges || (pwaConfigured && !state.personaDirectorySynced)) {
        state.pendingDirectorySync = true;
        state.pendingProjectionPersonas = [...dirtyPersonaIds];
        this.store.saveSyncState(state);
        try {
          let shouldMaintain = pwaConfigured || state.personaDirectorySynced === true;
          if (!shouldMaintain) {
            const head = await this.storage.headObject(PWA_PERSONA_DIRECTORY_KEY);
            shouldMaintain = head.exists;
          }
          if (shouldMaintain) {
            await syncDesktopPersonaDirectory(this.storage, this.store);
            state.personaDirectorySynced = true;
            for (const pid of dirtyPersonaIds) {
              await invalidateDesktopPersonaOverview(this.storage, pid);
            }
          }
          state.pendingProjectionPersonas = [];
          state.pendingDirectorySync = false;
        } catch {
          // Projection maintenance is strictly best-effort and never blocks truth-source sync.
        }
      }

      state.lastSyncAt = report.syncedAt;
      state.lastError = null;
      this.store.saveSyncState(state);
      return report;
    } catch (err) {
      if (dirtyPersonaIds.size) {
        state.pendingProjectionPersonas = [...dirtyPersonaIds];
        state.pendingDirectorySync = true;
      }
      state.lastError = err instanceof Error ? err.message : String(err);
      this.store.saveSyncState(state);
      throw err;
    }
  }

  /**
   * Remove legacy v1 root-level objects (events/, blobs/, thumbs/, handoffs/) AFTER v2 sync succeeds.
   */
  async cleanupLegacyRemoteObjects(): Promise<{ deleted: string[] }> {
    const deleted: string[] = [];
    for (const legacyPrefix of ["events/", "blobs/", "thumbs/", "handoffs/"]) {
      const objs = await this.storage.listObjects(legacyPrefix);
      for (const obj of objs) {
        await this.storage.deleteObject(obj.key);
        deleted.push(obj.key);
      }
    }
    return { deleted };
  }

  async fetchAssetBlob(assetId: string): Promise<{ localPath: string; downloaded: boolean }> {
    const asset = this.store.getAsset(assetId);
    if (!asset) {
      throw new Error(`Asset "${assetId}" not found in local index. Run sync first.`);
    }
    const localPath = this.store.getBlobPath(asset.sha256, asset.personaId);
    if (fs.existsSync(localPath)) {
      return { localPath, downloaded: false };
    }

    const v2Key = `personas/${asset.personaId}/blobs/${asset.sha256.slice(0, 2)}/${asset.sha256}`;
    let obj = await this.storage.getObject(v2Key);
    if (!obj) {
      const legacyKey = `blobs/${asset.sha256.slice(0, 2)}/${asset.sha256}`;
      obj = await this.storage.getObject(legacyKey);
    }
    if (!obj) {
      throw new Error(`Asset blob not found in cloud storage: ${v2Key}`);
    }

    const actualHash = sha256Buffer(obj.body);
    if (actualHash !== asset.sha256) {
      throw new Error(`Blob hash mismatch for asset "${assetId}": expected ${asset.sha256}, got ${actualHash}`);
    }

    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    fs.writeFileSync(localPath, obj.body);
    return { localPath, downloaded: true };
  }

  async fetchAssetThumb(assetId: string): Promise<{ localPath: string; downloaded: boolean } | null> {
    const asset = this.store.getAsset(assetId);
    if (!asset) return null;
    const localPath = this.store.getThumbPath(asset.sha256, asset.personaId);
    if (fs.existsSync(localPath)) {
      return { localPath, downloaded: false };
    }
    const v2Key = `personas/${asset.personaId}/thumbs/${asset.sha256.slice(0, 2)}/${asset.sha256}.webp`;
    let obj = await this.storage.getObject(v2Key);
    if (!obj) {
      const legacyKey = `thumbs/${asset.sha256.slice(0, 2)}/${asset.sha256}.webp`;
      obj = await this.storage.getObject(legacyKey);
    }
    if (!obj) return null;
    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    fs.writeFileSync(localPath, obj.body);
    return { localPath, downloaded: true };
  }

  private async ensureVaultManifest(localVaultId: string): Promise<void> {
    const existing = await this.storage.getObject("vault.json");
    if (!existing) {
      const now = new Date().toISOString();
      const manifest: VaultManifest = {
        vaultId: localVaultId,
        schemaVersion: 2,
        layout: "per-persona-v2",
        createdAt: now,
        updatedAt: now
      };
      await this.storage.putObject("vault.json", JSON.stringify(manifest, null, 2), "application/json");
      return;
    }

    const remote = JSON.parse(existing.body.toString("utf8")) as Partial<VaultManifest>;
    if (remote.vaultId && remote.vaultId !== localVaultId) {
      this.store.updateConfig({ vaultId: remote.vaultId });
    }
    if (remote.schemaVersion !== 2 || remote.layout !== "per-persona-v2") {
      const upgraded: VaultManifest = {
        vaultId: remote.vaultId || localVaultId,
        schemaVersion: 2,
        layout: "per-persona-v2",
        createdAt: remote.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      await this.storage.putObject("vault.json", JSON.stringify(upgraded, null, 2), "application/json");
    }
  }

  private async syncPersonas(
    remoteProfileObjs: RemoteObjectSummary[],
    state: SyncState,
    report: SyncReport,
    dirtyPersonaIds?: Set<string>
  ): Promise<boolean> {
    let changed = false;
    const remoteEtags = state.remotePersonaEtags ?? {};
    const digests = state.syncedPersonaDigests ??= {};
    const digest = (card: PersonaCard) => sha256Buffer(Buffer.from(JSON.stringify(card)));
    const content = ({ version, updatedAt, updatedByDevice, ...fields }: PersonaCard) => fields;
    const remoteMetaById = new Map<string, RemoteObjectSummary>();
    for (const obj of remoteProfileObjs) {
      const m = obj.key.match(/^personas\/([^/]+)\/profile\.json$/);
      if (m && isValidPersonaId(m[1])) remoteMetaById.set(m[1], obj);
    }

    const localMap = new Map<string, PersonaCard>();
    for (const card of this.store.listPersonas(true)) {
      localMap.set(card.id, card);
    }

    const allIds = new Set<string>([...remoteMetaById.keys(), ...localMap.keys()]);
    for (const id of allIds) {
      let local = localMap.get(id);
      const remoteObj = remoteMetaById.get(id);
      const baseVersion = state.remotePersonaVersions[id] ?? 0;

      if (local && !remoteObj) {
        const res = await this.pushPersona(local);
        digests[id] = digest(local);
        state.remotePersonaVersions[id] = local.version;
        remoteEtags[id] = res.etag;
        report.pushedPersonas += 1;
        dirtyPersonaIds?.add(id);
        changed = true;
        continue;
      }

      // Check same-version local edits too, including profiles written by earlier clients.
      if (local && remoteObj && remoteEtags[id] && remoteEtags[id] === remoteObj.etag &&
          local.version === baseVersion && digests[id] === digest(local)) {
        continue;
      }

      if (!remoteObj) continue;
      const data = await this.storage.getObject(remoteObj.key);
      if (!data) continue;
      const remote = JSON.parse(data.body.toString("utf8")) as PersonaCard;
      if (!remote || remote.id !== id || !isValidPersonaId(remote.id)) continue;
      const actualRemoteEtag = data.etag || remoteObj.etag;
      // The Console and MCP process may edit the local file while a remote read is in flight.
      local = this.store.getPersona(id) ?? undefined;

      if (!local) {
        this.store.writeRemotePersonaRaw(remote);
        digests[id] = digest(remote);
        state.remotePersonaVersions[id] = remote.version;
        remoteEtags[id] = actualRemoteEtag;
        report.pulledPersonas += 1;
        dirtyPersonaIds?.add(id);
        changed = true;
        continue;
      }

      const sameContent = isDeepStrictEqual(content(local), content(remote));
      const remoteChanged = remote.version !== baseVersion || remoteEtags[id] !== actualRemoteEtag;
      const localChanged = local.version !== baseVersion || digests[id] !== digest(local);
      if (sameContent || (remoteChanged && !localChanged && remote.version > baseVersion)) {
        if (!sameContent) this.store.writePersonaSnapshot(local, "pre-pull");
        this.store.writeRemotePersonaRaw(remote);
        digests[id] = digest(remote);
        state.remotePersonaVersions[id] = remote.version;
        remoteEtags[id] = actualRemoteEtag;
        report.pulledPersonas += 1;
        dirtyPersonaIds?.add(id);
        changed = true;
        continue;
      }

      let next = local;
      if (remoteChanged || !digests[id]) {
        // Concurrent changes, including same-version edits. Preserve both inputs and
        // never grant an autonomous permission that either side has withheld.
        const preferRemote = remote.updatedAt >= local.updatedAt;
        const winner = preferRemote ? remote : local;
        const other = preferRemote ? local : remote;
        const snapPath = this.store.writePersonaSnapshot(other, preferRemote ? "conflict-local" : "conflict-remote");
        report.conflicts.push({ personaId: id, conflictSnapshotPath: snapPath });
        next = { ...winner, version: Math.max(local.version, remote.version) + 1 };
        const winningGrant = resolveAutoMemoryPermission(winner);
        const otherGrant = resolveAutoMemoryPermission(other);
        if ((winningGrant.effectiveEnabled && !otherGrant.effectiveEnabled) ||
            (winningGrant.needsConfirmation && (otherGrant.explicitlyDisabled || otherGrant.conflict))) {
          next.autoMemory = other.autoMemory;
          next.memoryPolicy = other.memoryPolicy;
        }
        if (winner.relationshipPolicy?.enabled && !other.relationshipPolicy?.enabled) {
          next.relationshipPolicy = { enabled: false };
        }
        if (winner === local) this.store.writePersonaSnapshot(local, "pre-merge");
      }
      if (next === local && local.version <= baseVersion) next = { ...local, version: baseVersion + 1 };
      await this.backupRemotePersona(remote);
      if (!isDeepStrictEqual(this.store.getPersona(id), local)) throw new ObjectStoragePreconditionError(remoteObj.key);
      const res = await this.pushPersona(next, actualRemoteEtag);
      if (!isDeepStrictEqual(this.store.getPersona(id), local)) throw new ObjectStoragePreconditionError(remoteObj.key);
      if (next !== local) this.store.writeRemotePersonaRaw(next);
      digests[id] = digest(next);
      state.remotePersonaVersions[id] = next.version;
      remoteEtags[id] = res.etag;
      report.pushedPersonas += 1;
      dirtyPersonaIds?.add(id);
      changed = true;
    }

    state.remotePersonaEtags = remoteEtags;

    const cfg = this.store.getConfig();
    if (!cfg.activePersonaId) {
      const firstActive = this.store.listPersonas(false)[0];
      if (firstActive) {
        this.store.updateConfig({ activePersonaId: firstActive.id });
      }
    }
    return changed;
  }

  private async pushPersona(card: PersonaCard, etag?: string): Promise<{ etag: string }> {
    return this.storage.putObject(
      `personas/${card.id}/profile.json`,
      JSON.stringify(card, null, 2),
      "application/json",
      etag ? { ifMatch: etag } : { ifNoneMatch: "*" }
    ).catch((error) => {
      if (error instanceof ObjectStoragePreconditionError) {
        this.store.writePersonaSnapshot(card, "conditional-conflict");
      }
      // Do not advance the sync base. Next sync will re-read and reconcile.
      throw error;
    });
  }

  private async backupRemotePersona(remote: PersonaCard): Promise<void> {
    const stamp = remote.updatedAt.replace(/[:.]/g, "-");
    await this.storage.putObject(
      `personas/${remote.id}/snapshots/v${remote.version}-${stamp}.json`,
      JSON.stringify(remote, null, 2),
      "application/json"
    );
  }

  private async syncEvents(
    myDeviceId: string,
    remoteEventObjs: RemoteObjectSummary[],
    state: SyncState,
    report: SyncReport,
    dirtyPersonaIds?: Set<string>
  ): Promise<void> {
    const localFiles = this.store.listLocalEventFiles().filter((f) => f.deviceId === myDeviceId);
    for (const file of localFiles) {
      const buf = fs.readFileSync(file.fullPath);
      const lastUploaded = state.uploadedEventBytes[file.relKey] ?? -1;
      if (buf.byteLength > lastUploaded) {
        const res = await this.storage.putObject(file.relKey, buf, "application/x-ndjson");
        state.uploadedEventBytes[file.relKey] = buf.byteLength;
        state.remoteEventEtags[file.relKey] = res.etag;
        report.pushedEventFiles += 1;
        dirtyPersonaIds?.add(file.personaId);
      }
    }

    let pulledAny = false;
    for (const obj of remoteEventObjs) {
      const m = obj.key.match(/^personas\/([^/]+)\/events\/([^/]+)\/([^/]+\.jsonl)$/);
      if (!m) continue;
      const [, personaId, deviceId, filename] = m;
      if (!isValidPersonaId(personaId)) continue;
      const eventRoot = personaEventsDir(this.store.paths, personaId);
      const localPath = path.resolve(eventRoot, deviceId, filename);
      if (!localPath.startsWith(path.resolve(eventRoot) + path.sep)) continue;

      if (deviceId === myDeviceId && fs.existsSync(localPath)) {
        continue;
      }

      const knownEtag = state.remoteEventEtags[obj.key];
      if (knownEtag && knownEtag === obj.etag && fs.existsSync(localPath)) {
        continue;
      }

      const data = await this.storage.getObject(obj.key);
      if (!data) continue;
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      fs.writeFileSync(localPath, data.body);
      state.remoteEventEtags[obj.key] = data.etag || obj.etag;
      report.pulledEventFiles += 1;
      dirtyPersonaIds?.add(personaId);
      pulledAny = true;
    }

    if (pulledAny) {
      this.store.rebuildProjection();
    }
  }

  private async syncHandoffs(remoteHandoffObjs: RemoteObjectSummary[], state: SyncState): Promise<void> {
    const handoffEtags = state.remoteHandoffEtags ?? {};
    const remoteMeta = new Map<string, RemoteObjectSummary>();
    for (const obj of remoteHandoffObjs) {
      const m = obj.key.match(/^personas\/([^/]+)\/handoff\.json$/);
      if (m && isValidPersonaId(m[1])) remoteMeta.set(m[1], obj);
    }

    const personaIds = new Set<string>([
      ...this.store.listPersonas(false).map((p) => p.id),
      ...remoteMeta.keys()
    ]);

    for (const personaId of personaIds) {
      const local = this.store.getLatestHandoff(personaId);
      const remoteObj = remoteMeta.get(personaId);

      if (local && !remoteObj) {
        const res = await this.storage.putObject(
          `personas/${personaId}/handoff.json`,
          JSON.stringify(local, null, 2),
          "application/json"
        );
        handoffEtags[personaId] = res.etag;
        continue;
      }
      if (!remoteObj) continue;

      // Skip GetObject when remote handoff ETag hasn't changed and local isn't newer than lastSyncAt
      if (
        handoffEtags[personaId] &&
        handoffEtags[personaId] === remoteObj.etag &&
        (!local || (state.lastSyncAt && local.updatedAt <= state.lastSyncAt))
      ) {
        continue;
      }

      const data = await this.storage.getObject(remoteObj.key);
      if (!data) continue;
      const remote = JSON.parse(data.body.toString("utf8")) as SessionHandoff;
      if (!remote || remote.personaId !== personaId || !isValidPersonaId(remote.personaId)) {
        continue;
      }
      if (local && local.updatedAt > remote.updatedAt) {
        const res = await this.storage.putObject(
          `personas/${personaId}/handoff.json`,
          JSON.stringify(local, null, 2),
          "application/json"
        );
        handoffEtags[personaId] = res.etag;
      } else if (!local || remote.updatedAt > local.updatedAt) {
        this.store.writeRemoteHandoffRaw(remote);
        handoffEtags[personaId] = data.etag || remoteObj.etag;
      } else {
        handoffEtags[personaId] = data.etag || remoteObj.etag;
      }
    }

    state.remoteHandoffEtags = handoffEtags;
  }

  private async syncGalleryConfigs(
    remoteConfigObjs: RemoteObjectSummary[],
    state: SyncState
  ): Promise<void> {
    const configEtags = state.remoteGalleryConfigEtags ?? {};
    const remoteMeta = new Map<string, RemoteObjectSummary>();
    for (const obj of remoteConfigObjs) {
      const m = obj.key.match(/^personas\/([^/]+)\/gallery-categories\.json$/);
      if (m && isValidPersonaId(m[1])) remoteMeta.set(m[1], obj);
    }

    const personaIds = new Set<string>([
      ...this.store.listPersonas(false).map((p) => p.id),
      ...remoteMeta.keys()
    ]);

    for (const personaId of personaIds) {
      const hasLocal = this.store.hasLocalGalleryConfig(personaId);
      const local = hasLocal ? this.store.getGalleryConfig(personaId) : null;
      const remoteObj = remoteMeta.get(personaId);

      if (local && !remoteObj) {
        const res = await this.storage.putObject(
          `personas/${personaId}/gallery-categories.json`,
          JSON.stringify(local, null, 2) + "\n",
          "application/json"
        );
        configEtags[personaId] = res.etag;
        continue;
      }
      if (!remoteObj) continue;

      if (
        configEtags[personaId] &&
        configEtags[personaId] === remoteObj.etag &&
        (!local || (state.lastSyncAt && local.updatedAt <= state.lastSyncAt))
      ) {
        continue;
      }

      const data = await this.storage.getObject(remoteObj.key);
      if (!data) continue;
      let remote: PersonaGalleryConfig | null = null;
      try {
        remote = JSON.parse(data.body.toString("utf8")) as PersonaGalleryConfig;
      } catch {
        continue;
      }
      if (!remote || remote.personaId !== personaId || !isValidPersonaId(remote.personaId)) {
        continue;
      }
      const remoteUpdated = typeof remote.updatedAt === "string" ? remote.updatedAt : "";
      if (local && local.updatedAt > remoteUpdated) {
        const res = await this.storage.putObject(
          `personas/${personaId}/gallery-categories.json`,
          JSON.stringify(local, null, 2) + "\n",
          "application/json"
        );
        configEtags[personaId] = res.etag;
      } else if (!local || remoteUpdated > local.updatedAt) {
        this.store.writeRemoteGalleryConfigRaw(remote);
        configEtags[personaId] = data.etag || remoteObj.etag;
      } else {
        configEtags[personaId] = data.etag || remoteObj.etag;
      }
    }

    state.remoteGalleryConfigEtags = configEtags;
  }

  private async syncSocialGraphs(
    remoteGraphObjs: RemoteObjectSummary[],
    state: SyncState,
    dirtyPersonaIds?: Set<string>
  ): Promise<void> {
    const graphEtags = state.remoteSocialGraphEtags ?? {};
    const remoteMeta = new Map<string, RemoteObjectSummary>();
    for (const obj of remoteGraphObjs) {
      const m = obj.key.match(/^personas\/([^/]+)\/social-links\.json$/);
      if (m && isValidPersonaId(m[1])) remoteMeta.set(m[1], obj);
    }

    const personaIds = new Set<string>([
      ...this.store.listPersonas(false).map((p) => p.id),
      ...remoteMeta.keys()
    ]);

    for (const personaId of personaIds) {
      const key = `personas/${personaId}/social-links.json`;
      const remoteObj = remoteMeta.get(personaId);
      if (!this.store.hasLocalSocialGraph(personaId) && !remoteObj) continue;
      const bases = state.socialGraphBases ??= {};
      const conflicts = state.socialConflicts ??= [];
      const verified = state.verifiedSocialGraphs ??= {};
      const snapshot = this.store.getSocialGraph(personaId, true);
      if (
        remoteObj &&
        graphEtags[personaId] &&
        graphEtags[personaId] === remoteObj.etag &&
        Object.hasOwn(bases, personaId) &&
        verified[personaId]?.etag === remoteObj.etag &&
        verified[personaId].revision === snapshot.revision &&
        isDeepStrictEqual(snapshot.links, bases[personaId])
      ) {
        continue;
      }
      for (let attempt = 0; ; attempt++) {
        const local = this.store.getSocialGraph(personaId, true);
        const data = await this.storage.getObject(key);
        let raw: any = null;
        if (data) {
          try {
            raw = JSON.parse(data.body.toString("utf8"));
          } catch {
            throw new Error(`无法安全合并关系图 ${personaId}`);
          }
        }
        const remote = this.store.normalizeSocialGraph(personaId, raw);
        if (data && (!data.etag || raw?.personaId !== personaId || !Array.isArray(raw.links) || remote.links.length !== raw.links.length)) {
          throw new Error(`无法安全合并关系图 ${personaId}`);
        }
        const base = new Map((Object.hasOwn(bases, personaId) ? bases[personaId] : []).map(l => [l.targetPersonaId, l]));
        const left = new Map(local.links.map(l => [l.targetPersonaId, l]));
        const right = new Map(remote.links.map(l => [l.targetPersonaId, l]));
        const pending: typeof conflicts = [];
        const links: PersonaSocialGraph["links"] = [];
        for (const target of new Set([...right.keys(), ...left.keys(), ...base.keys()])) {
          const a = left.get(target), b = right.get(target), prior = base.get(target);
          // Absence in a legacy snapshot is not a deletion.
          if (prior?.deleted && (!a || a.revision <= prior.revision) && (!b || b.revision <= prior.revision)) {
            links.push(prior);
          } else if (!a || !b) {
            links.push((a ?? b ?? prior)!);
          } else if (isDeepStrictEqual(a, b) || isDeepStrictEqual(a, prior)) {
            links.push(b);
          } else if (isDeepStrictEqual(b, prior)) {
            links.push(a);
          } else {
            const manualConflict = a.source === "manual" && b.source === "manual";
            if (manualConflict) pending.push({ personaId, local: a, remote: b, base: prior });
            if (!!a.deleted !== !!b.deleted) links.push(a.deleted ? a : b);
            else if (manualConflict) links.push(b);
            else if (a.locked !== b.locked) links.push(a.locked ? a : b);
            else if (a.source !== b.source) links.push(a.source === "group-ai" || b.source === "manual" ? b : a);
            else links.push(a.revision > b.revision ? a : b);
          }
        }
        const push = !data || raw.schemaVersion !== 2 || !isDeepStrictEqual(links, remote.links);
        const merged: PersonaSocialGraph = push ? {
          ...remote, links, revision: Math.max(remote.revision, local.revision) + 1,
          updatedAt: new Date().toISOString(), updatedByDevice: this.store.getConfig().deviceId
        } : remote;
        if (!isDeepStrictEqual(local, this.store.getSocialGraph(personaId, true))) {
          if (attempt < 4) continue;
          throw new ObjectStoragePreconditionError(key);
        }
        try {
          const result = push ? await this.storage.putObject(key, JSON.stringify(merged, null, 2), "application/json",
            data ? { ifMatch: data.etag } : { ifNoneMatch: "*" }) : data!;
          graphEtags[personaId] = result.etag;
        } catch (err) {
          if (err instanceof ObjectStoragePreconditionError && attempt < 4) continue;
          throw err;
        }
        conflicts.push(...pending);
        if (conflicts.length > 30) conflicts.splice(0, conflicts.length - 30);
        bases[personaId] = links;
        if (!isDeepStrictEqual(local, this.store.getSocialGraph(personaId, true))) {
          if (attempt < 4) continue;
          throw new ObjectStoragePreconditionError(key);
        }
        if (!isDeepStrictEqual(local, merged)) {
          this.store.writeRemoteSocialGraphRaw(merged);
          dirtyPersonaIds?.add(personaId);
        }
        verified[personaId] = { etag: graphEtags[personaId], revision: merged.revision };
        if (push) dirtyPersonaIds?.add(personaId);
        break;
      }
    }
    state.remoteSocialGraphEtags = graphEtags;
  }

  private async uploadPendingBlobs(remoteBlobKeys: Set<string>, report: SyncReport): Promise<void> {
    const assets = this.store.listAssets({ includeArchived: true });
    const seen = new Set<string>();
    for (const asset of assets) {
      if (!isValidPersonaId(asset.personaId)) continue;
      const composite = `${asset.personaId}:${asset.sha256}`;
      if (seen.has(composite)) continue;
      seen.add(composite);

      const blobKey = `personas/${asset.personaId}/blobs/${asset.sha256.slice(0, 2)}/${asset.sha256}`;
      if (remoteBlobKeys.has(blobKey)) continue;

      const localBlobPath = this.store.getBlobPath(asset.sha256, asset.personaId);
      if (!fs.existsSync(localBlobPath)) continue;

      const body = fs.readFileSync(localBlobPath);
      await this.storage.putObject(blobKey, body, asset.mimeType);
      remoteBlobKeys.add(blobKey);
      report.uploadedBlobs += 1;
    }
  }

  private async syncThumbs(remoteThumbKeys: Set<string>, report: SyncReport): Promise<void> {
    const assets = this.store.listAssets({ includeArchived: false });
    const seen = new Set<string>();

    for (const asset of assets) {
      if (!isValidPersonaId(asset.personaId)) continue;
      const composite = `${asset.personaId}:${asset.sha256}`;
      if (seen.has(composite)) continue;
      seen.add(composite);

      const thumbKey = `personas/${asset.personaId}/thumbs/${asset.sha256.slice(0, 2)}/${asset.sha256}.webp`;
      const localThumb = this.store.getThumbPath(asset.sha256, asset.personaId);

      if (fs.existsSync(localThumb)) {
        if (!remoteThumbKeys.has(thumbKey)) {
          const body = fs.readFileSync(localThumb);
          await this.storage.putObject(thumbKey, body, "image/webp");
          remoteThumbKeys.add(thumbKey);
          report.uploadedThumbs += 1;
        }
      } else if (remoteThumbKeys.has(thumbKey)) {
        const data = await this.storage.getObject(thumbKey);
        if (data) {
          fs.mkdirSync(path.dirname(localThumb), { recursive: true });
          fs.writeFileSync(localThumb, data.body);
          report.pulledThumbs += 1;
        }
      }
    }
  }
}
