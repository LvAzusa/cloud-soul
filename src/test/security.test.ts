import vm from "node:vm";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { ObjectStorageAdapter, RemoteObjectData, RemoteObjectSummary } from "../sync/object-storage.js";
import {
  PwaConfigError,
  applyPwaApprovalAction,
  buildUpdatedPwaRuntimeConfig,
  checkPwaDeploymentHealth,
  createDefaultPwaRuntimeConfig,
  createPwaApprovalId,
  redactPwaRuntimeConfig,
  resolvePwaApprovalRequest,
  writePwaApproval,
  type PwaApprovalAction,
  type PwaApprovalRequest
} from "../sync/pwa-config.js";
import { LocalSearchIndex } from "../storage/index-db.js";
import {
  assertValidPersonaId,
  blobLocalPath,
  getVaultPaths,
  isValidPersonaId,
  personaHandoffPath,
  personaRootDir,
  thumbLocalPath
} from "../storage/paths.js";
import { VaultStore } from "../storage/vault-store.js";
import { CloudSyncEngine } from "../sync/sync-engine.js";
import { sha256Buffer } from "../utils/id.js";

class InMemoryObjectStorage implements ObjectStorageAdapter {
  readonly objects = new Map<string, { body: Buffer; etag: string; contentType?: string }>();

  async testConnection() {
    return { ok: true, latencyMs: 1, message: "In-memory storage OK" };
  }

  async listObjects(subPrefix: string): Promise<RemoteObjectSummary[]> {
    const clean = subPrefix.replace(/^\/+/, "");
    return Array.from(this.objects.entries())
      .filter(([key]) => key.startsWith(clean))
      .map(([key, value]) => ({ key, etag: value.etag, size: value.body.byteLength }));
  }

  async headObject(relKey: string) {
    const hit = this.objects.get(relKey.replace(/^\/+/, ""));
    if (!hit) return { exists: false };
    return { exists: true, etag: hit.etag, size: hit.body.byteLength };
  }

  async getObject(relKey: string): Promise<RemoteObjectData | null> {
    const hit = this.objects.get(relKey.replace(/^\/+/, ""));
    if (!hit) return null;
    return { body: Buffer.from(hit.body), etag: hit.etag, contentType: hit.contentType };
  }

  async putObject(relKey: string, body: Buffer | string, contentType?: string) {
    const buf = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
    const etag = sha256Buffer(buf).slice(0, 16);
    this.objects.set(relKey.replace(/^\/+/, ""), { body: buf, etag, contentType });
    return { etag };
  }

  async deleteObject(relKey: string) {
    this.objects.delete(relKey.replace(/^\/+/, ""));
  }
}

function makeApproval(
  action: PwaApprovalAction,
  personaId: string,
  targetId: string,
  extra: Partial<PwaApprovalRequest> = {}
): PwaApprovalRequest {
  return {
    id: createPwaApprovalId(),
    personaId,
    action,
    targetId,
    targetTitle: "Test target",
    status: "pending",
    requestedByDevice: "mobile-test",
    requestedAt: "2026-01-02T04:00:00.000Z",
    ...extra
  };
}

test("personaId validation and path containment block traversal", () => {
  assert.equal(isValidPersonaId("luna"), true);
  assert.equal(isValidPersonaId("A1_b-c"), true);
  assert.equal(isValidPersonaId("a".repeat(64)), true);
  for (const bad of [
    "",
    "..",
    "../evil",
    "a/b",
    "a\\b",
    "_shared",
    "-bad",
    ".hidden",
    "bad.id",
    "a".repeat(65),
    "露娜"
  ]) {
    assert.equal(isValidPersonaId(bad), false, `expected invalid personaId: ${bad}`);
  }
  assert.throws(() => assertValidPersonaId("../evil"), /Invalid personaId/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-persona-paths-"));
  try {
    const paths = getVaultPaths(dir);
    for (const bad of ["..", "../escape", "a/b", "a\\b", "_shared", "bad.id"]) {
      assert.throws(() => personaRootDir(paths, bad), /Invalid personaId/);
      assert.throws(() => personaHandoffPath(paths, bad), /Invalid personaId/);
      assert.throws(() => blobLocalPath(paths, bad, "a".repeat(64)), /Invalid personaId/);
      assert.throws(() => thumbLocalPath(paths, bad, "a".repeat(64)), /Invalid personaId/);
    }
    const root = personaRootDir(paths, "luna");
    assert.ok(path.resolve(root).startsWith(path.resolve(paths.personasDir) + path.sep));
    assert.ok(personaHandoffPath(paths, "luna").startsWith(root + path.sep));
    const sha = "a".repeat(64);
    assert.ok(blobLocalPath(paths, "luna", sha).startsWith(root + path.sep));
    assert.ok(thumbLocalPath(paths, "luna", sha).startsWith(root + path.sep));
    assert.throws(() => blobLocalPath(paths, "luna", "../../escape"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("VaultStore preserves archived state, rejects cross-persona overwrites, clears avatars, and imports PWA pairing fields", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-store-hardening-"));
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-store-pairing-"));
  const store = new VaultStore(dir);
  const store2 = new VaultStore(dir2);
  try {
    const luna = store.savePersona({ id: "luna", name: "Luna", systemPrompt: "sys" });
    store.savePersona({ id: "nova", name: "Nova", systemPrompt: "sys" });

    const memory = store.upsertMemory({
      personaId: luna.id,
      layer: "journal",
      title: "Original",
      content: "Original body"
    });
    assert.equal(store.getMemory(memory.id)?.archived, false);
    store.archiveMemory(memory.id, true);
    assert.equal(store.getMemory(memory.id)?.archived, true);

    const edited = store.upsertMemory({
      id: memory.id,
      personaId: luna.id,
      layer: "journal",
      title: "Edited",
      content: "Edited body"
    });
    assert.equal(edited.archived, true, "edit must preserve existing.archived");
    const explicitlyUnarchived = store.upsertMemory({
      id: memory.id,
      personaId: luna.id,
      layer: "journal",
      title: "Explicit",
      content: "Explicit body",
      archived: false
    });
    assert.equal(explicitlyUnarchived.archived, false, "explicit archived=false must be honored");

    assert.throws(
      () =>
        store.upsertMemory({
          id: memory.id,
          personaId: "nova",
          layer: "journal",
          title: "Hijack",
          content: "Hijack body"
        }),
      /belongs to persona "luna"/
    );
    assert.equal(store.getMemory(memory.id)?.personaId, "luna");
    assert.equal(store.listMemories({ personaId: "nova" }).length, 0);

    const asset = store.saveAssetFromBuffer({
      personaId: luna.id,
      filename: "avatar.png",
      buffer: Buffer.from("asset-bytes"),
      summary: "Avatar"
    });
    assert.equal(store.setPersonaAvatar(luna.id, asset.id).avatarAssetId, asset.id);
    assert.equal(store.setPersonaAvatar(luna.id, null).avatarAssetId, undefined);
    store.setPersonaAvatar(luna.id, asset.id);
    const cleared = store.savePersona({
      id: luna.id,
      name: "Luna",
      systemPrompt: "sys",
      avatarAssetId: null
    });
    assert.equal(cleared.avatarAssetId, undefined);

    const chineseNamed = store.savePersona({ name: "露娜", systemPrompt: "sys" });
    assert.equal(isValidPersonaId(chineseNamed.id), true);

    assert.equal(store.getPersona("../evil"), null);
    assert.throws(
      () => store.writeRemotePersonaRaw({ ...luna, id: "../evil" }),
      /Invalid personaId/
    );
    assert.throws(
      () =>
        store.writeRemoteHandoffRaw({
          id: "ho-evil",
          personaId: "../evil",
          deviceId: "dev",
          deviceName: "dev",
          summary: "x",
          nextSteps: [],
          linkedAssetIds: [],
          updatedAt: new Date().toISOString()
        }),
      /Invalid personaId/
    );

    store.updateConfig({
      s3: {
        endpoint: "https://r2.example.test",
        region: "auto",
        bucket: "test-bucket",
        prefix: "cloud-soul",
        accessKeyId: "test-access-id",
        secretAccessKey: "test-secret-access-key",
        forcePathStyle: false
      },
      pwaConfigKey: "pairing-pwa-key",
      pwaUrl: "https://pairing.example.test"
    });
    store2.importPairingCode(store.exportPairingCode());
    const imported = store2.getConfig();
    assert.equal(imported.pwaConfigKey, "pairing-pwa-key");
    assert.equal(imported.pwaUrl, "https://pairing.example.test");
  } finally {
    store.close();
    store2.close();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(dir2, { recursive: true, force: true });
  }
});

test("SQLite index enables PRAGMA busy_timeout = 5000 on open", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-sqlite-timeout-"));
  const index = new LocalSearchIndex(path.join(dir, "index.sqlite"));
  try {
    const db = (index as unknown as { db: DatabaseSync }).db;
    const row = db.prepare("PRAGMA busy_timeout").get() as { timeout?: number };
    assert.equal(Number(row.timeout), 5000);
  } finally {
    index.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("rebuildProjection re-checks its fingerprint and rescans once when events change mid-scan", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-projection-race-"));
  const store = new VaultStore(dir);
  try {
    const persona = store.savePersona({ id: "luna", name: "Luna", systemPrompt: "sys" });
    store.upsertMemory({
      personaId: persona.id,
      layer: "journal",
      title: "First",
      content: "First body"
    });
    const eventFile = store.listLocalEventFiles()[0];
    assert.ok(eventFile);

    const now = new Date().toISOString();
    const newEvent = {
      id: "01ZZZZZZZZZZZZZZZZZZZZZZZZZ",
      ts: now,
      deviceId: "dev-race",
      personaId: persona.id,
      op: "memory.upsert",
      payload: {
        id: "mem-race",
        personaId: persona.id,
        layer: "journal",
        title: "Concurrent write",
        content: "Written while rebuildProjection was scanning",
        tags: [],
        linkedAssetIds: [],
        importance: 3,
        createdAt: now,
        updatedAt: now,
        deviceId: "dev-race",
        archived: false
      }
    };

    const originalReadFileSync = fs.readFileSync;
    const originalAppendFileSync = fs.appendFileSync;
    let injected = false;
    (fs as unknown as { readFileSync: typeof fs.readFileSync }).readFileSync = ((
      file: fs.PathOrFileDescriptor,
      ...args: unknown[]
    ) => {
      const result = (originalReadFileSync as (...a: unknown[]) => unknown).call(
        fs,
        file,
        ...args
      );
      if (
        !injected &&
        typeof file === "string" &&
        file.endsWith(".jsonl") &&
        file.includes(`${path.sep}events${path.sep}`)
      ) {
        injected = true;
        originalAppendFileSync.call(fs, file, JSON.stringify(newEvent) + "\n", "utf8");
      }
      return result;
    }) as typeof fs.readFileSync;
    try {
      store.rebuildProjection();
    } finally {
      (fs as unknown as { readFileSync: typeof fs.readFileSync }).readFileSync =
        originalReadFileSync;
    }

    assert.equal(injected, true);
    assert.equal(store.getMemory("mem-race")?.title, "Concurrent write");
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("LLM endpoint apiKey reuse is origin-bound and rejects unbound host changes", () => {
  const existing = createDefaultPwaRuntimeConfig({
    deviceId: "desktop-test",
    now: "2026-01-02T00:00:00.000Z",
    pwaUrl: "https://cloud-soul-pwa.example.test"
  });
  existing.auth = { enabled: false, authVersion: 1 };
  existing.llm.primary = {
    ...existing.llm.primary,
    id: "primary",
    name: "Primary",
    baseUrl: "https://llm-primary.example.test/v1",
    apiKey: "saved-primary-key",
    model: "primary-model",
    enabled: true
  };
  existing.llm.fallbacks = [];
  const ctx = { deviceId: "desktop-test", now: "2026-01-03T00:00:00.000Z" };

  const sameOrigin = buildUpdatedPwaRuntimeConfig(
    {
      llm: {
        primary: {
          id: "primary",
          baseUrl: "https://llm-primary.example.test/v2/",
          model: "primary-model-2",
          enabled: true
        }
      }
    },
    existing,
    ctx
  );
  assert.equal(sameOrigin.llm.primary.apiKey, "saved-primary-key");
  assert.equal(sameOrigin.llm.primary.baseUrl, "https://llm-primary.example.test/v2");

  assert.throws(
    () =>
      buildUpdatedPwaRuntimeConfig(
        {
          llm: {
            primary: {
              id: "primary",
              baseUrl: "https://new-host.example.test/v1",
              model: "primary-model",
              enabled: true
            }
          }
        },
        existing,
        ctx
      ),
    (err: unknown) =>
      err instanceof PwaConfigError &&
      err.statusCode === 400 &&
      err.message === "Base URL changed; please re-enter the API key for the new host"
  );

  const newKey = buildUpdatedPwaRuntimeConfig(
    {
      llm: {
        primary: {
          id: "primary",
          baseUrl: "https://new-host.example.test/v1",
          apiKey: "new-host-key",
          model: "primary-model",
          enabled: true
        }
      }
    },
    existing,
    ctx
  );
  assert.equal(newKey.llm.primary.apiKey, "new-host-key");

  assert.throws(
    () =>
      buildUpdatedPwaRuntimeConfig(
        {
          llm: {
            primary: {
              id: "primary-renamed",
              baseUrl: "https://new-host.example.test/v1",
              model: "primary-model",
              enabled: true,
              keepExistingKey: true
            }
          }
        },
        existing,
        ctx
      ),
    (err: unknown) => err instanceof PwaConfigError && err.statusCode === 400
  );
});

test("approval resolution locks per normalized request id and enforces persona target binding", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-approval-lock-"));
  const store = new VaultStore(dir);
  const storage = new InMemoryObjectStorage();
  try {
    const persona = store.savePersona({ id: "luna", name: "Luna", systemPrompt: "sys" });
    const other = store.savePersona({ id: "nova", name: "Nova", systemPrompt: "sys" });
    const memA = store.upsertMemory({
      personaId: persona.id,
      layer: "journal",
      title: "A",
      content: "A body"
    });
    const memB = store.upsertMemory({
      personaId: persona.id,
      layer: "journal",
      title: "B",
      content: "B body"
    });
    const memC = store.upsertMemory({
      personaId: persona.id,
      layer: "journal",
      title: "C",
      content: "C body"
    });

    const approvalA = makeApproval("memory.archive", persona.id, memA.id);
    const approvalB = makeApproval("memory.archive", persona.id, memB.id);
    const approvalC = makeApproval("memory.archive", persona.id, memC.id);
    await writePwaApproval(storage, approvalA);
    await writePwaApproval(storage, approvalB);
    await writePwaApproval(storage, approvalC);
    async function syncFixture() {
      for (const file of store.listLocalEventFiles()) await storage.putObject(file.relKey, fs.readFileSync(file.fullPath));
      await storage.putObject(`personas/${persona.id}/profile.json`, JSON.stringify(store.getPersona(persona.id)));
      return { conflicts: [] };
    }
    // Different request IDs must not serialize behind each other (module-level per-ID lock).
    let releaseA!: () => void;
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    let markEnteredA!: () => void;
    const enteredA = new Promise<void>((resolve) => {
      markEnteredA = resolve;
    });
    let syncA = 0;
    let syncB = 0;
    const promiseA = resolvePwaApprovalRequest({
      storage,
      requestId: approvalA.id,
      decision: "approved",
      deviceId: "desktop-test",
      store,
      sync: async () => {
        syncA += 1;
        markEnteredA();
        await gateA;
        return syncFixture();
      }
    });
    await enteredA;
    const promiseB = resolvePwaApprovalRequest({
      storage,
      requestId: approvalB.id,
      decision: "approved",
      deviceId: "desktop-test",
      store,
      sync: async () => {
        syncB += 1;
        return syncFixture();
      }
    });
    const raceResult = await Promise.race([
      promiseB.then(() => "done"),
      new Promise<string>((resolve) => setTimeout(() => resolve("blocked"), 300))
    ]);
    releaseA();
    assert.equal(raceResult, "done");
    await promiseA;
    assert.equal(syncA, 1);
    assert.equal(syncB, 1);

    // Same normalized ID (with or without req- prefix) serializes: only one succeeds.
    let releaseC!: () => void;
    const gateC = new Promise<void>((resolve) => {
      releaseC = resolve;
    });
    let markEnteredC!: () => void;
    const enteredC = new Promise<void>((resolve) => {
      markEnteredC = resolve;
    });
    let syncC = 0;
    const promiseC1 = resolvePwaApprovalRequest({
      storage,
      requestId: approvalC.id,
      decision: "approved",
      deviceId: "desktop-test",
      store,
      sync: async () => {
        syncC += 1;
        markEnteredC();
        await gateC;
        return syncFixture();
      }
    });
    await enteredC;
    const promiseC2 = resolvePwaApprovalRequest({
      storage,
      requestId: approvalC.id.replace(/^req-/, ""),
      decision: "approved",
      deviceId: "desktop-test",
      store,
      sync: async () => {
        syncC += 1;
      }
    });
    releaseC();
    const settled = await Promise.allSettled([promiseC1, promiseC2]);
    assert.equal(settled.filter((item) => item.status === "fulfilled").length, 1);
    const rejected = settled.find(
      (item): item is PromiseRejectedResult => item.status === "rejected"
    );
    assert.ok(rejected);
    assert.ok(rejected.reason instanceof PwaConfigError);
    assert.equal(rejected.reason.statusCode, 409);
    assert.equal(syncC, 1);

    // persona.update / persona.delete must target the same personaId.
    const badUpdate = makeApproval("persona.update", persona.id, other.id, {
      payload: { displayName: "Hijacked" }
    });
    await writePwaApproval(storage, badUpdate);
    let mismatchSync = 0;
    await assert.rejects(
      () =>
        resolvePwaApprovalRequest({
          storage,
          requestId: badUpdate.id,
          decision: "approved",
          deviceId: "desktop-test",
          store,
          sync: async () => {
            mismatchSync += 1;
          }
        }),
      (err: unknown) => err instanceof PwaConfigError && err.statusCode === 400
    );
    assert.equal(mismatchSync, 0);
    assert.equal(store.getPersona(other.id)?.displayName, "Nova");

    const badDelete = makeApproval("persona.delete", persona.id, other.id);
    await writePwaApproval(storage, badDelete);
    await assert.rejects(
      () =>
        resolvePwaApprovalRequest({
          storage,
          requestId: badDelete.id,
          decision: "approved",
          deviceId: "desktop-test",
          store,
          sync: async () => undefined
        }),
      (err: unknown) => err instanceof PwaConfigError && err.statusCode === 400
    );
    assert.equal(store.getPersona(other.id)?.deleted, false);
    assert.throws(
      () => applyPwaApprovalAction(store, badDelete, "2026-01-02T00:00:00.000Z"),
      (err: unknown) => err instanceof PwaConfigError && err.statusCode === 400
    );

    // Approving avatarAssetId: null explicitly clears the persona avatar.
    const asset = store.saveAssetFromBuffer({
      personaId: persona.id,
      filename: "avatar.png",
      buffer: Buffer.from("avatar-bytes"),
      summary: "Avatar"
    });
    store.setPersonaAvatar(persona.id, asset.id);
    const clearAvatar = makeApproval("persona.update", persona.id, persona.id, {
      payload: { avatarAssetId: null, displayName: "Luna Clear" }
    });
    await writePwaApproval(storage, clearAvatar);
    await resolvePwaApprovalRequest({
      storage,
      requestId: clearAvatar.id,
      decision: "approved",
      deviceId: "desktop-test",
      store,
      sync: syncFixture
    });
    assert.equal(store.getPersona(persona.id)?.avatarAssetId, undefined);
    assert.equal(store.getPersona(persona.id)?.displayName, "Luna Clear");
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("PWA deployment health blocks SSRF hosts and prefers parsed.endpointCount", async () => {
  let fetchCalls = 0;
  const healthyFetch = (async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify({
        ok: true,
        service: "cloud-soul-pwa",
        version: "1.0.0",
        r2Bound: true,
        configSource: "env",
        configError: null,
        authEnabled: false,
        llmConfigured: true,
        endpointCount: 5,
        endpoints: [{ id: "a" }, { id: "b" }]
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  for (const blockedUrl of [
    "http://169.254.169.254/latest/meta-data",
    "http://10.1.2.3/",
    "http://172.16.0.1/",
    "http://172.31.255.254/",
    "http://192.168.1.10/",
    "http://0.0.0.0/",
    "http://[fe80::1]/",
    "http://[fc00::1]/",
    "http://[fd12::1]/",
    "http://metadata.google.internal/"
  ]) {
    const result = await checkPwaDeploymentHealth(blockedUrl, { fetchImpl: healthyFetch });
    assert.equal(result.ok, false, blockedUrl);
    assert.match(result.error || "", /private, link-local, or metadata/i, blockedUrl);
  }
  assert.equal(fetchCalls, 0, "blocked SSRF hosts must never be fetched");

  const counted = await checkPwaDeploymentHealth("https://pwa.example.test", {
    fetchImpl: healthyFetch
  });
  assert.equal(counted.ok, true);
  assert.equal(counted.endpointCount, 5);
  assert.equal(fetchCalls, 1);

  const fallbackFetch = (async () =>
    new Response(
      JSON.stringify({
        ok: true,
        service: "cloud-soul-pwa",
        version: "1.0.0",
        r2Bound: true,
        configSource: "env",
        configError: null,
        authEnabled: false,
        llmConfigured: false,
        endpoints: [{ id: "a" }, { id: "b" }]
      }),
      { status: 200 }
    )) as typeof fetch;
  const fallback = await checkPwaDeploymentHealth("https://pwa.example.test", {
    fetchImpl: fallbackFetch
  });
  assert.equal(fallback.endpointCount, 2);

  let localUrl = "";
  const localFetch = (async (input: Parameters<typeof fetch>[0]) => {
    localUrl = String(input);
    return new Response(
      JSON.stringify({
        ok: true,
        service: "cloud-soul-pwa",
        version: "1.0.0",
        r2Bound: true,
        configSource: "env",
        configError: null,
        authEnabled: false,
        llmConfigured: false,
        endpointCount: 0
      }),
      { status: 200 }
    );
  }) as typeof fetch;
  const localhost = await checkPwaDeploymentHealth("http://localhost:8787/dev/path", {
    fetchImpl: localFetch
  });
  assert.equal(localhost.ok, true);
  assert.equal(localUrl, "http://localhost:8787/api/health");
  const loopback = await checkPwaDeploymentHealth("http://127.0.0.1:8787", {
    fetchImpl: localFetch
  });
  assert.equal(loopback.ok, true);
});

test("sync and vault loaders ignore or reject invalid remote persona IDs", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-sync-ids-"));
  const store = new VaultStore(dir);
  const cloud = new InMemoryObjectStorage();
  try {
    const remotePersona = (id: string) => ({
      id,
      name: id,
      displayName: id,
      description: "",
      systemPrompt: "remote prompt",
      anchorSummary: "",
      tags: [],
      version: 1,
      updatedAt: "2026-01-02T00:00:00.000Z",
      updatedByDevice: "remote-device"
    });
    await cloud.putObject("personas/../profile.json", JSON.stringify(remotePersona("../escape")));
    await cloud.putObject("personas/bad.id/profile.json", JSON.stringify(remotePersona("bad.id")));
    await cloud.putObject(
      "personas/luna/profile.json",
      JSON.stringify(remotePersona("../escape"))
    );
    await cloud.putObject(
      "personas/../handoff.json",
      JSON.stringify({
        id: "ho-evil",
        personaId: "../escape",
        deviceId: "remote",
        deviceName: "remote",
        summary: "evil",
        nextSteps: [],
        linkedAssetIds: [],
        updatedAt: "2026-01-02T00:00:00.000Z"
      })
    );
    await cloud.putObject(
      "personas/luna/handoff.json",
      JSON.stringify({
        id: "ho-mismatch",
        personaId: "../escape",
        deviceId: "remote",
        deviceName: "remote",
        summary: "mismatch",
        nextSteps: [],
        linkedAssetIds: [],
        updatedAt: "2026-01-02T00:00:00.000Z"
      })
    );
    await cloud.putObject(
      "personas/luna/events/../evil.jsonl",
      JSON.stringify({
        id: "01AAAAAAAAAAAAAAAAAAAAAAAA",
        ts: "2026-01-02T00:00:00.000Z",
        deviceId: "..",
        personaId: "luna",
        op: "memory.upsert",
        payload: {
          id: "mem-evil",
          personaId: "luna",
          layer: "journal",
          title: "evil",
          content: "evil",
          tags: [],
          linkedAssetIds: [],
          importance: 3,
          createdAt: "2026-01-02T00:00:00.000Z",
          updatedAt: "2026-01-02T00:00:00.000Z",
          deviceId: "..",
          archived: false
        }
      }) + "\n"
    );
    await cloud.putObject(
      "personas/nova/profile.json",
      JSON.stringify(remotePersona("nova"))
    );

    const engine = new CloudSyncEngine(store, cloud);
    const report = await engine.syncAll();
    assert.equal(report.pulledPersonas, 1);
    assert.ok(store.getPersona("nova"));
    assert.equal(store.getPersona("luna"), null);
    assert.equal(store.getPersona("bad.id"), null);
    assert.equal(store.getPersona("../escape"), null);
    assert.equal(store.getMemory("mem-evil"), null);
    assert.equal(
      fs.existsSync(path.join(store.paths.personasDir, "luna", "evil.jsonl")),
      false
    );
    assert.equal(
      fs.existsSync(path.join(store.paths.personasDir, "luna", "handoff.json")),
      false
    );

    // Local vault loaders also ignore event directories whose personaId is invalid.
    const badPersonaDir = path.join(store.paths.personasDir, "bad.id");
    fs.mkdirSync(path.join(badPersonaDir, "events", "dev"), { recursive: true });
    fs.writeFileSync(
      path.join(badPersonaDir, "events", "dev", "2026-01.jsonl"),
      JSON.stringify({
        id: "01BBBBBBBBBBBBBBBBBBBBBBBB",
        ts: "2026-01-02T00:00:00.000Z",
        deviceId: "dev",
        personaId: "bad.id",
        op: "memory.upsert",
        payload: {}
      }) + "\n",
      "utf8"
    );
    store.rebuildProjection();
    assert.equal(
      store.listLocalEventFiles().every((file) => isValidPersonaId(file.personaId)),
      true
    );
    assert.equal(store.getMemory("mem-any"), null);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("frontend, service worker, sidecar UI, and package scripts contain hardening fixes", () => {
  const root = path.resolve(process.cwd());
  const pwaApp = fs.readFileSync(path.join(root, "pwa/public/app.js"), "utf8");
  assert.ok(pwaApp.includes("const ASSET_SHA256_RE = /^[a-f0-9]{64}$/i;"));
  assert.equal(pwaApp.includes("?mime="), false);
  assert.equal(pwaApp.includes("localStorage.getItem"), false);
  assert.equal(pwaApp.includes("localStorage.setItem"), false);
  assert.ok(pwaApp.includes("globalThis.localStorage"));
  assert.ok(pwaApp.includes("storageGet("));
  assert.ok(pwaApp.includes("storageSet("));
  assert.ok(pwaApp.includes("isImageFile"));
  assert.ok(pwaApp.includes("state.uploadDraft === draft"));
  assert.ok(pwaApp.includes("proposalSaveInFlight.has(messageId)"));
  assert.ok(pwaApp.includes('if (refreshed) showToast("金库已刷新")'));
  assert.ok(pwaApp.includes("escapeHtml(thumbUrl("));
  assert.ok(pwaApp.includes("escapeHtml(thumbUrl(asset))"));
  assert.ok(pwaApp.includes("requestAnimationFrame("));
  assert.ok(pwaApp.includes("serializeImageForPersistence"));

  const sw = fs.readFileSync(path.join(root, "pwa/public/sw.js"), "utf8");
  assert.ok(sw.includes('const CACHE_NAME = "cloud-soul-shell-v40";'));
  assert.ok(sw.includes('const MEDIA_CACHE_NAME = "cloud-soul-media-v1";'));
  assert.equal(sw.includes("cloud-soul-shell-v32"), false);

  const consoleApp = fs.readFileSync(path.join(root, "sidecars/console/app.js"), "utf8");
  assert.ok(consoleApp.includes('rel="noopener noreferrer"'));
  assert.ok(consoleApp.includes("result.ok === false"));

  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as {
    scripts?: Record<string, string>;
  };
  assert.equal(pkg.scripts?.pretest, "npm run build");
});

test("gallery-categories.json and AssetRecord.category sync bidirectionally across devices", async () => {
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-gal-a-"));
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-gal-b-"));
  const storeA = new VaultStore(dirA);
  const storeB = new VaultStore(dirB);
  const cloud = new InMemoryObjectStorage();
  try {
    const persona = storeA.savePersona({ id: "luna", name: "Luna", systemPrompt: "sys" });
    const cfgA = storeA.saveGalleryConfig(persona.id, {
      categories: [{ name: "设定图", icon: "palette", description: "立绘与三视图" }],
      stickerMoods: ["开心", "傲娇", "摸鱼"]
    });
    const customId = cfgA.categories[0].id;
    const savedAsset = storeA.saveAssetFromBuffer({
      personaId: persona.id,
      filename: "sheet.png",
      buffer: Buffer.from("sheet-bytes"),
      summary: "服装设定图",
      category: customId,
      tags: ["设定"]
    });
    assert.equal(savedAsset.category, customId);

    const engineA = new CloudSyncEngine(storeA, cloud);
    await engineA.syncAll();

    const engineB = new CloudSyncEngine(storeB, cloud);
    await engineB.syncAll();

    const cfgB = storeB.getGalleryConfig(persona.id);
    assert.equal(cfgB.categories.length, 1);
    assert.equal(cfgB.categories[0].id, customId);
    assert.equal(cfgB.categories[0].name, "设定图");
    assert.deepEqual(cfgB.stickerMoods, ["开心", "傲娇", "摸鱼"]);

    const syncedAssetsB = storeB.listAssets({ personaId: persona.id });
    assert.equal(syncedAssetsB.length, 1);
    assert.equal(syncedAssetsB[0].category, customId);

    // Device B adds a new category and syncs back to A.
    storeB.saveGalleryConfig(persona.id, {
      categories: [...cfgB.categories, { name: "旅行日记", icon: "camera" }]
    });
    await engineB.syncAll();
    await engineA.syncAll();

    const cfgA2 = storeA.getGalleryConfig(persona.id);
    assert.equal(cfgA2.categories.length, 2);
    assert.equal(cfgA2.categories[1].name, "旅行日记");
  } finally {
    storeA.close();
    storeB.close();
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

test("social-links.json syncs bidirectionally per persona and tts.personaVoices redacts secrets", async () => {
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-soc-a-"));
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-soc-b-"));
  const storeA = new VaultStore(dirA);
  const storeB = new VaultStore(dirB);
  const cloud = new InMemoryObjectStorage();
  try {
    const luna = storeA.savePersona({ id: "luna", name: "Luna", displayName: "白洲月", systemPrompt: "sys luna" });
    const hoshi = storeA.savePersona({ id: "hoshi", name: "Hoshi", displayName: "星野", systemPrompt: "sys hoshi" });

    storeA.saveSocialGraph(luna.id, [
      {
        targetPersonaId: hoshi.id,
        relationLabel: "欢喜冤家",
        callsign: "小星",
        attitude: "总爱拌嘴但很护短",
        familiarity: 82
      },
      // Self-links must be silently dropped
      {
        targetPersonaId: luna.id,
        relationLabel: "自己",
        familiarity: 100
      }
    ]);

    const engineA = new CloudSyncEngine(storeA, cloud);
    await engineA.syncAll();
    const engineB = new CloudSyncEngine(storeB, cloud);
    await engineB.syncAll();

    const graphLunaB = storeB.getSocialGraph(luna.id);
    assert.equal(graphLunaB.links.length, 1);
    assert.equal(graphLunaB.links[0].targetPersonaId, hoshi.id);
    assert.equal(graphLunaB.links[0].relationLabel, "欢喜冤家");
    assert.equal(graphLunaB.links[0].callsign, "小星");
    assert.equal(graphLunaB.links[0].familiarity, 82);

    // Strict isolation: Hoshi's own social graph starts empty
    const graphHoshiB = storeB.getSocialGraph(hoshi.id);
    assert.equal(graphHoshiB.links.length, 0);

    // Per-persona voice override in PWA config keeps API keys redacted in public summaries
    const baseCfg = createDefaultPwaRuntimeConfig({ deviceId: "dev-a" });
    baseCfg.auth = { enabled: false, authVersion: 1 };
    const updatedCfg = buildUpdatedPwaRuntimeConfig(
      {
        tts: {
          enabled: true,
          provider: "gemini-tts",
          baseUrl: "https://generativelanguage.googleapis.com",
          apiKey: "top-secret-global-tts-key",
          model: "gemini-3.8-flash-tts",
          voiceId: "Kore",
          personaVoices: {
            [luna.id]: {
              provider: "qwen-tts",
              baseUrl: "https://dashscope.aliyuncs.com",
              apiKey: "top-secret-luna-voice-key",
              model: "qwen3-tts-instruct-flash",
              voiceId: "qwen-tts-vd-luna-01",
              baseStyle: "清甜软糯猫娘少女"
            }
          }
        }
      },
      baseCfg,
      { deviceId: "dev-a" }
    );
    assert.equal(updatedCfg.tts?.personaVoices?.[luna.id]?.voiceId, "qwen-tts-vd-luna-01");
    assert.equal(updatedCfg.tts?.personaVoices?.[luna.id]?.apiKey, "top-secret-luna-voice-key");

    const redacted = redactPwaRuntimeConfig(updatedCfg);
    const redactedText = JSON.stringify(redacted);
    assert.equal(redactedText.includes("top-secret-luna-voice-key"), false);
    assert.equal(redactedText.includes("top-secret-global-tts-key"), false);
    assert.equal(redacted.tts?.personaVoices?.[luna.id]?.hasApiKey, true);
    assert.equal(redacted.tts?.personaVoices?.[luna.id]?.voiceId, "qwen-tts-vd-luna-01");
  } finally {
    storeA.close();
    storeB.close();
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

test("T19 service worker masks legacy and private push data before displaying notifications", () => {
  let push: (event: unknown) => void;
  let notification: unknown;
  const self = {
    addEventListener(name: string, handler: typeof push) { if (name === "push") push = handler; },
    registration: { showNotification(title: string, options: unknown) { notification = { title, options }; } }
  };
  vm.runInNewContext(fs.readFileSync("pwa/public/sw.js", "utf8"), { self });
  for (const privacyMode of ["private", undefined, "invalid"]) {
    push!({ data: { json: () => ({ title: "SECRET", body: "SECRET", tag: "SECRET", personaId: "SECRET",
      url: "/?personaId=SECRET", privacyMode }) }, waitUntil() {} });
    assert.doesNotMatch(JSON.stringify(notification), /SECRET/);
    assert.match(JSON.stringify(notification), /有一条新的陪伴消息。/);
  }
});

test("Console renderMemoryCardInner smoke renders manual and automatic cards without persona state", () => {
  const app = fs.readFileSync("sidecars/console/app.js", "utf8");
  const start = app.indexOf("function renderMemoryCardInner(");
  const end = app.indexOf("\nfunction renderMemories(", start);
  assert.ok(start >= 0 && end > start);
  const render = vm.runInNewContext(app.slice(start, end) + "\nrenderMemoryCardInner", {
    renderStarsSvg: () => "",
    getMemoryDisplayTime: () => ({ label: "今天" }),
    formatLocalDateTime: () => "12:00",
    getLinkedAssetsForMemory: () => [],
    uiIcon: () => "",
    esc: String
  });
  for (const source of ["user", "auto"]) {
    const html = render({ id: "m1", source, title: "卡片标题", content: "记忆正文", layer: "journal", tags: ["标签"], mood: "开心" });
    assert.match(html, /卡片标题/);
    assert.match(html, /记忆正文/);
    assert.equal(html.includes("自主回忆"), source === "auto");
    assert.doesNotMatch(html, /data-p-act|自主关系更新/);
  }
});

test("Phase 1B UI smoke renders group policies, lock SVG, proposals and conflict details", async () => {
  const app = fs.readFileSync("pwa/public/app.js", "utf8");
  const desktop = fs.readFileSync("sidecars/console/app.js", "utf8");
  const people = [{ id: "a", displayName: "A" }, { id: "b", displayName: "B" }];
  const link = { targetPersonaId: "b", locked: true, source: "manual", relationLabel: "伙伴", familiarity: 30 };
  const nodes: Record<string, Record<string, string>> = {};
  const checks = ["allowDmDigest", "allowSocialEvolution", "allowPrivateAutoMemory", "allowProactiveReference"]
    .map(groupPrivacy => ({ dataset: { groupPrivacy }, checked: true }));
  const state = { personas: people, socialGraphUi: { links: [link], personaId: "a", proposals: [link], conflict: "版本冲突" } };
  const mobile = vm.createContext({
    state, document: { getElementById: (id: string) => nodes[id] ??= {}, querySelectorAll: () => checks },
    personaDisplayName: String, escapeHtml: String, svgIcon: String, openModal() {}, renderGroupAvatarEditor() {}, clearGroupAvatarDraft() {}
  });
  vm.runInContext(app.slice(app.indexOf("function openGroupModal("), app.indexOf("async function openSocialGraphModal(")) +
    app.slice(app.indexOf("function renderSocialGraphModal("), app.indexOf("async function saveSocialGraphLinks(")) +
    "openGroupModal(); renderSocialGraphModal();", mobile);
  assert.ok(checks.every(c => !c.checked));
  vm.runInContext("openGroupModal({ privacy: {allowSocialEvolution:true} })", mobile);
  assert.deepEqual(checks.map(c => c.checked), [false, true, false, false]);
  assert.match(nodes.sgLinksList.innerHTML, /<svg.*已锁定/);
  assert.match(nodes.sgPreview.innerHTML, /确认应用/);
  assert.match(nodes.sgIsolationHint.textContent, /版本冲突/);
  let html = "";
  const consoleContext = vm.createContext({
    state, esc: String, openModal: (opts: {bodyHtml:string}) => { html = opts.bodyHtml; },
    api: async () => ({ groups: [], socialGraph: { links: [link] }, conflicts: [{ local: link, remote: link }] })
  });
  vm.runInContext(desktop.slice(desktop.indexOf("function socialLockLabel("), desktop.indexOf("function openRelationshipModal(")), consoleContext);
  await vm.runInContext("openGroupPrivacy()", consoleContext);
  assert.equal(html.match(/data-policy=/g)?.length, 4);
  assert.doesNotMatch(html, /checked/);
  await vm.runInContext("openSocialGraphModal(state.personas[0])", consoleContext);
  assert.match(html, /同步冲突记录/);
  assert.match(html, /<svg.*已锁定/);
  for (const result of [html, nodes.sgLinksList.innerHTML, nodes.sgPreview.innerHTML]) {
    assert.doesNotMatch(result, /\p{Extended_Pictographic}/u);
  }
});

test("T13 Phase 1C Console approval card renders full persona field diff and sync_pending recovery without emoji", () => {
  const desktop = fs.readFileSync("sidecars/console/app.js", "utf8");
  const start = desktop.indexOf("function formatApprovalDiffValue(");
  const end = desktop.indexOf("\nfunction renderPwaApprovals(", start);
  assert.ok(start >= 0 && end > start);
  const ctx = vm.createContext({
    PWA_ACTION_META: { "persona.update": { label: "修改人设卡", cls: "topic" } },
    state: {
      personas: [{
        id: "luna",
        name: "Luna",
        displayName: "白洲月",
        anchorSummary: "旧锚点",
        systemPrompt: "旧提示词",
        autoMemory: { enabled: false, sensitivity: "low" },
        relationshipPolicy: { enabled: false }
      }],
      assets: [],
      heroAssets: []
    },
    pwaApprovalThumbnailAssetId: () => "",
    uiIcon: () => "<svg></svg>",
    formatLocalDateTime: (v: string) => v || "",
    esc: String
  });
  const renderCard = vm.runInContext(desktop.slice(start, end) + "\npwaApprovalCardHtml", ctx);
  const diffHtml = renderCard({
    id: "req-01ARZ3NDEKTSV4RRFFQ69G5FC1",
    personaId: "luna",
    action: "persona.update",
    targetId: "luna",
    targetTitle: "白洲月",
    targetBaseVersion: 3,
    status: "pending",
    requestedByDevice: "mobile-pwa",
    requestedAt: "2026-12-30T10:00:00.000Z",
    payload: {
      displayName: "白洲月·星阁",
      anchorSummary: "新锚点",
      systemPrompt: "新提示词",
      autoMemory: { enabled: true, sensitivity: "high" },
      relationshipPolicy: { enabled: true }
    }
  });
  assert.match(diffHtml, /变更差异（5 项字段）/);
  assert.match(diffHtml, /旧提示词/);
  assert.match(diffHtml, /新提示词/);
  assert.match(diffHtml, /旧锚点/);
  assert.match(diffHtml, /新锚点/);
  assert.doesNotMatch(diffHtml, /\p{Extended_Pictographic}/u);

  const recoveryHtml = renderCard({
    id: "req-01ARZ3NDEKTSV4RRFFQ69G5FC2",
    personaId: "luna",
    action: "persona.update",
    targetId: "luna",
    targetTitle: "白洲月",
    status: "sync_pending",
    syncError: "R2 timeout",
    requestedByDevice: "mobile-pwa",
    requestedAt: "2026-12-30T10:00:00.000Z"
  });
  assert.match(recoveryHtml, /继续完成同步/);
  assert.match(recoveryHtml, /R2 timeout/);
  assert.doesNotMatch(recoveryHtml, /\p{Extended_Pictographic}/u);
});

test("Phase 1D Console projections UI & PWA lazy-boot checks contain zero emojis and lazy archived loading", () => {
  const desktop = fs.readFileSync("sidecars/console/app.js", "utf8");
  const start = desktop.indexOf("function renderPwaProjections(");
  const end = desktop.indexOf("\nasync function loadPwaProjections(", start);
  assert.ok(start >= 0 && end > start);

  const nodes: Record<string, Record<string, string>> = {};
  const ctx = vm.createContext({
    $: (id: string) => (nodes[id] ??= { className: "", textContent: "", innerHTML: "" }),
    formatLocalDateTime: (v: string) => v || "",
    esc: String
  });
  const renderProj = vm.runInContext(desktop.slice(start, end) + "\nrenderPwaProjections", ctx);
  renderProj({
    storageReady: true,
    directory: { exists: true, corrupt: false, fresh: true, count: 2, expectedCount: 2, generatedAt: "2026-12-30T12:00:00Z" },
    overviews: [
      { personaId: "luna", displayName: "白洲月", expectedProfileVersion: 3, exists: true, corrupt: false, fresh: true, profileVersion: 3, activeMemoryCount: 12, activeAssetCount: 8, socialLinksCount: 2 },
      { personaId: "miao", displayName: "白栖澪", expectedProfileVersion: 2, exists: true, corrupt: false, fresh: false, profileVersion: 1, activeMemoryCount: 4, activeAssetCount: 2, socialLinksCount: 1 }
    ]
  });
  assert.match(nodes.pwaProjectionSummary.textContent, /待更新 · 1\/2/);
  assert.match(nodes.pwaProjectionList.innerHTML, /白洲月/);
  assert.match(nodes.pwaProjectionList.innerHTML, /已过期/);
  for (const text of [nodes.pwaProjectionSummary.textContent, nodes.pwaProjectionFeedback.textContent, nodes.pwaProjectionList.innerHTML]) {
    assert.doesNotMatch(text, /\p{Extended_Pictographic}/u);
  }

  // Verify PWA app.js lazy-loads archived vault items & supports Hub-first cold boot
  const pwaApp = fs.readFileSync("pwa/public/app.js", "utf8");
  assert.doesNotMatch(pwaApp, /\/api\/vault\?[^"`\n]*includeArchived=1/, "PWA must not hardcode eager /api/vault includeArchived=1");
  assert.ok(pwaApp.includes("includeArchived=${includeArchived ? \"1\" : \"0\"}"));
  assert.ok(pwaApp.includes("includeArchived=${needArchived ? \"1\" : \"0\"}"));
  assert.ok(pwaApp.includes("if (hubFirstBoot)"));
  assert.ok(pwaApp.includes("if (state.memoryShowArchived && !state.vaultArchivedLoaded)"));
  assert.ok(pwaApp.includes("if (state.galleryShowArchived && !state.vaultArchivedLoaded)"));

  // Verify Social Hub renders PWA-only custom friend note instead of private DM lastPreview
  const hubStart = pwaApp.indexOf("const HUB_FRIEND_NOTES_STORAGE_KEY");
  const hubEnd = pwaApp.indexOf("\nfunction renderDmGroupSyncBar(", hubStart);
  assert.ok(hubStart >= 0 && hubEnd > hubStart);
  const store = new Map<string, string>();
  const hubNodes: Record<string, { innerHTML: string; textContent: string; value?: string }> = {
    socialFriendStrip: { innerHTML: "", textContent: "" },
    socialHubList: { innerHTML: "", textContent: "" },
    hubMetaText: { innerHTML: "", textContent: "" }
  };
  const hubCtx = vm.createContext({
    state: {
      activePersonaId: "luna",
      hubFilter: "all",
      hubQuery: "",
      socialHub: {
        friends: [{
          id: "luna",
          name: "Luna",
          displayName: "白洲月",
          description: "简介",
          lastPreview: "PRIVATE_DM_PREVIEW_MUST_NOT_SHOW",
          lastUpdatedAt: 1700000000000,
          socialLinksCount: 1
        }],
        groups: []
      }
    },
    storageGet: (k: string) => store.get(k) ?? null,
    storageSet: (k: string, v: string) => store.set(k, v),
    document: {
      getElementById: (id: string) => hubNodes[id] ?? null,
      querySelectorAll: () => []
    },
    personaDisplayName: () => "白洲月",
    personaAvatarInnerHtml: () => "",
    renderGroupAvatarHtml: () => "",
    formatHubTime: () => "刚刚",
    truncate: (s: string) => s,
    escapeHtml: String,
    svgIcon: (name: string) => `<svg data-ico="${name}"></svg>`,
    openModal() {},
    closeModal() {},
    requestAnimationFrame() {}
  });
  vm.runInContext(pwaApp.slice(hubStart, hubEnd) + "\nrenderSocialHub();", hubCtx);
  assert.equal(hubNodes.socialHubList.innerHTML.includes("PRIVATE_DM_PREVIEW_MUST_NOT_SHOW"), false);
  assert.match(hubNodes.socialHubList.innerHTML, /data-edit-hub-note="luna"/);
  assert.match(hubNodes.socialHubList.innerHTML, /点击右侧添加自定义备注/);
  vm.runInContext('setHubFriendNote("luna", "枕星月阁专属猫猫"); renderSocialHub();', hubCtx);
  assert.match(hubNodes.socialHubList.innerHTML, /枕星月阁专属猫猫/);
  assert.doesNotMatch(hubNodes.socialHubList.innerHTML, /\p{Extended_Pictographic}/u);
});

test("Console long prompt and owner-only applying recovery controls", () => {
  const src = fs.readFileSync("sidecars/console/app.js", "utf8");
  const state = { approvalDeviceId: "desk", personas: [] };
  const ctx = vm.createContext({ state, esc: String, PWA_ACTION_META: {}, uiIcon: () => "",
    pwaApprovalThumbnailAssetId: () => "", formatLocalDateTime: String });
  const render = vm.runInContext(src.slice(src.indexOf("function formatApprovalDiffValue("),
    src.indexOf("function renderPwaApprovals(")) + "\npwaApprovalCardHtml", ctx);
  const req = { id: "req-test", status: "applying", action: "persona.update", claimedByDevice: "desk",
    payload: { systemPrompt: "x".repeat(512) + "END_OF_PROMPT" } };
  assert.match(render(req), /END_OF_PROMPT/);
  assert.match(render(req), /检查并恢复执行/);
  state.approvalDeviceId = "other";
  assert.doesNotMatch(render(req), /检查并恢复执行/);
});

test("discoverWorkspaces reads Antigravity registered projects and filters internal brain/scratch dirs", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-ws-discover-"));
  const projectsDir = path.join(root, "projects");
  const realProjectA = path.join(root, "my-app");
  const realProjectB = path.join(root, "visual-cabin");
  const fakeScratch = path.join(root, ".gemini", "antigravity", "brain", "abc-123", "scratch");
  const fakeWorktree = path.join(root, ".gemini", "antigravity", "scratch", "worktrees", "wt-1");
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.mkdirSync(realProjectA, { recursive: true });
  fs.mkdirSync(realProjectB, { recursive: true });
  fs.mkdirSync(fakeScratch, { recursive: true });
  fs.mkdirSync(fakeWorktree, { recursive: true });

  const toUri = (p: string) => "file:///" + p.replace(/\\/g, "/").replace(/^\/+/, "");
  fs.writeFileSync(
    path.join(projectsDir, "a.json"),
    JSON.stringify({
      id: "a",
      name: "cloud-soul",
      projectResources: { resources: [{ gitFolder: { folderUri: toUri(realProjectA), defaultBranch: "main" } }] }
    })
  );
  fs.writeFileSync(
    path.join(projectsDir, "b.json"),
    JSON.stringify({
      id: "b",
      name: "visual-cabin",
      projectResources: { resources: [{ folderUri: toUri(realProjectB) }] }
    })
  );
  fs.writeFileSync(
    path.join(projectsDir, "c-sidecar.json"),
    JSON.stringify({
      id: "c",
      name: "cloud-soul/console",
      sidecar: { sidecarId: "cloud-soul/console" },
      projectResources: {}
    })
  );

  const store = new VaultStore(path.join(root, "vault"));
  try {
    store.recordRecentWorkspaces([fakeScratch, fakeWorktree, realProjectA]);
    const list = store.discoverWorkspaces({ projectsDir, dbPath: path.join(root, "missing.db") });
    assert.deepEqual(
      list.map((w) => w.name).sort(),
      ["cloud-soul", "visual-cabin"]
    );
    assert.equal(list.some((w) => w.path.includes("brain")), false);
    assert.equal(list.some((w) => w.path.includes("worktrees")), false);
  } finally {
    store.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
