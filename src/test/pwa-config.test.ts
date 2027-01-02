import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { decodePairingCode, encodePairingCode } from "../storage/config.js";
import { VaultStore } from "../storage/vault-store.js";
import { ObjectStoragePreconditionError, type ObjectWriteConditions } from "../sync/object-storage.js";
import type { ObjectStorageAdapter, RemoteObjectData, RemoteObjectSummary } from "../sync/object-storage.js";
import {
  PWA_APPROVALS_PREFIX,
  PWA_CONFIG_REL_KEY,
  PwaConfigError,
  analyzeReferenceVoiceClip,
  buildUpdatedPwaRuntimeConfig,
  checkPwaDeploymentHealth,
  createDefaultPwaRuntimeConfig,
  createGeminiCustomVoice,
  createPwaApprovalId,
  createQwenCustomVoice,
  decryptPwaRuntimeConfig,
  encryptPwaRuntimeConfig,
  fetchProviderModels,
  generatePwaPasswordSalt,
  generateVapidKeyPair,
  hashPwaPassword,
  importExistingApiProfilesFromConfig,
  PWA_APPROVAL_INDEX_KEY,
  clearPwaApprovalCache,
  computeApprovalPayloadHash,
  listPwaApprovals,
  listQwenCustomVoices,
  pwaApprovalObjectKey,
  readPwaApproval,
  readWranglerR2Summary,
  redactPwaRuntimeConfig,
  resolvePwaApprovalRequest,
  syncWranglerR2Config,
  testPwaLlmEndpoint,
  testPwaTtsEndpoint,
  upsertDevVarsKey,
  verifyPwaPassword,
  writePwaApproval,
  type PwaApprovalAction,
  type PwaApprovalRequest,
  type PwaEncryptedConfigEnvelope,
  type PwaRuntimeConfig
} from "../sync/pwa-config.js";
import { sha256Buffer } from "../utils/id.js";
import { PUSH_SUBSCRIPTIONS_REL_KEY, listDesktopPushSubscriptions, sendDesktopTestWebPush } from "../sync/web-push.js";

const webcrypto = crypto.webcrypto;
const encoder = new TextEncoder();

class InMemoryObjectStorage implements ObjectStorageAdapter {
  readonly objects = new Map<string, { body: Buffer; etag: string; contentType?: string }>();

  async testConnection() {
    return { ok: true, latencyMs: 1, message: "In-memory storage OK" };
  }

  async listObjects(subPrefix: string): Promise<RemoteObjectSummary[]> {
    const clean = subPrefix.replace(/^\/+/, "");
    return Array.from(this.objects.entries())
      .filter(([key]) => key.startsWith(clean))
      .map(([key, value]) => ({
        key,
        etag: value.etag,
        size: value.body.byteLength
      }));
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

  async putObject(relKey: string, body: Buffer | string, contentType?: string, conditions?: ObjectWriteConditions) {
    if (conditions?.ifMatch && conditions.ifMatch !== this.objects.get(relKey)?.etag) {
      throw new ObjectStoragePreconditionError(relKey);
    }
    const buf = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
    const etag = sha256Buffer(buf).slice(0, 16);
    this.objects.set(relKey.replace(/^\/+/, ""), { body: buf, etag, contentType });
    return { etag };
  }

  async deleteObject(relKey: string) {
    this.objects.delete(relKey.replace(/^\/+/, ""));
  }

  rawText(key: string): string {
    return this.objects.get(key)?.body.toString("utf8") ?? "";
  }
}

async function replicate(store: VaultStore, storage: InMemoryObjectStorage) {
  for (const card of store.listPersonas(true)) {
    await storage.putObject(`personas/${card.id}/profile.json`, JSON.stringify(card));
  }
  for (const file of store.listLocalEventFiles()) await storage.putObject(file.relKey, fs.readFileSync(file.fullPath));
  return { conflicts: [] };
}

function sampleRuntimeConfig(): PwaRuntimeConfig {
  const defaults = createDefaultPwaRuntimeConfig({
    deviceId: "desktop-test",
    now: "2026-01-02T03:04:05.000Z",
    pwaUrl: "https://cloud-soul-pwa.example.workers.dev"
  });
  const passwordSalt = generatePwaPasswordSalt();
  return {
    ...defaults,
    auth: {
      enabled: true,
      passwordSalt,
      passwordHash: hashPwaPassword("test-only-password", passwordSalt),
      authVersion: 7
    },
    llm: {
      primary: {
        id: "primary",
        name: "Primary test endpoint",
        baseUrl: "https://llm-primary.example.test/v1",
        apiKey: "test-only-primary-secret",
        model: "primary-model",
        enabled: true
      },
      fallbacks: [
        {
          id: "fallback-one",
          name: "Fallback one",
          baseUrl: "https://llm-fallback.example.test/v1",
          apiKey: "test-only-fallback-secret",
          model: "fallback-model",
          enabled: true
        }
      ],
      retryPolicy: defaults.llm.retryPolicy,
      allowClientModelSwitch: false
    },
    features: {
      allowAutoMemoryCard: true,
      allowImageUpload: false,
      allowHandoffWrite: true
    },
    updatedAt: "2026-01-02T03:04:05.000Z",
    updatedByDevice: "desktop-test"
  };
}

function makeApproval(
  action: PwaApprovalAction,
  personaId: string,
  targetId: string,
  targetTitle: string,
  extra: Partial<PwaApprovalRequest> = {}
): PwaApprovalRequest {
  return {
    id: createPwaApprovalId(),
    personaId,
    action,
    targetId,
    targetTitle,
    status: "pending",
    requestedByDevice: "mobile-test",
    requestedAt: "2026-01-02T04:00:00.000Z",
    reason: "Requested from the mobile test client.",
    ...extra
  };
}

test("AES-256-GCM config envelope round-trips and interoperates with WebCrypto", async () => {
  const masterKey = "  test-only-master-key-for-pwa-config  ";
  const normalizedKey = masterKey.trim();
  const config = sampleRuntimeConfig();
  const envelope = encryptPwaRuntimeConfig(config, masterKey);

  assert.equal(envelope.v, 1);
  assert.equal(envelope.alg, "AES-256-GCM");
  assert.equal(envelope.kdf, "SHA-256");
  assert.equal(envelope.updatedAt, config.updatedAt);
  assert.equal(envelope.updatedByDevice, config.updatedByDevice);
  assert.equal(Buffer.from(envelope.salt, "base64url").length, 16);
  assert.equal(Buffer.from(envelope.iv, "base64url").length, 12);
  assert.ok(Buffer.from(envelope.ct, "base64url").length > 16);

  assert.deepEqual(decryptPwaRuntimeConfig(envelope, ` ${normalizedKey} `), config);
  assert.throws(() => decryptPwaRuntimeConfig(envelope, "wrong-test-key"), /could not be decrypted/i);

  const tampered = {
    ...envelope,
    ct: (() => {
      const bytes = Buffer.from(envelope.ct, "base64url");
      bytes[0] ^= 0xff;
      return bytes.toString("base64url");
    })()
  };
  assert.throws(() => decryptPwaRuntimeConfig(tampered, normalizedKey), /could not be decrypted/i);

  // Node encrypt -> independent WebCrypto decrypt, using the exact shared KDF contract.
  const webDigest = await webcrypto.subtle.digest(
    "SHA-256",
    encoder.encode(`cloud-soul-pwa-config-v1:${normalizedKey}:${envelope.salt}`)
  );
  const webKey = await webcrypto.subtle.importKey(
    "raw",
    webDigest,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"]
  );
  const webDecrypted = await webcrypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(Buffer.from(envelope.iv, "base64url")),
      tagLength: 128
    },
    webKey,
    new Uint8Array(Buffer.from(envelope.ct, "base64url"))
  );
  assert.deepEqual(JSON.parse(Buffer.from(webDecrypted).toString("utf8")), config);

  // WebCrypto encrypt -> Node decrypt, proving ciphertext || 16-byte tag framing.
  const webSalt = "00112233445566778899aabbccddeeff";
  const webSaltBase64Url = Buffer.from(webSalt, "hex").toString("base64url");
  const webIv = Buffer.from("102132435465768798a9bacb", "hex");
  const webRoundTripKey = await webcrypto.subtle.importKey(
    "raw",
    await webcrypto.subtle.digest(
      "SHA-256",
      encoder.encode(`cloud-soul-pwa-config-v1:${normalizedKey}:${webSaltBase64Url}`)
    ),
    { name: "AES-GCM" },
    false,
    ["encrypt"]
  );
  const webCiphertext = await webcrypto.subtle.encrypt(
    { name: "AES-GCM", iv: new Uint8Array(webIv), tagLength: 128 },
    webRoundTripKey,
    encoder.encode(JSON.stringify(config))
  );
  const webEnvelope: PwaEncryptedConfigEnvelope = {
    v: 1,
    alg: "AES-256-GCM",
    kdf: "SHA-256",
    salt: webSaltBase64Url,
    iv: webIv.toString("base64url"),
    ct: Buffer.from(webCiphertext).toString("base64url"),
    updatedAt: config.updatedAt,
    updatedByDevice: config.updatedByDevice
  };
  assert.deepEqual(decryptPwaRuntimeConfig(webEnvelope, normalizedKey), config);
});

test("password hashing follows the shared SHA-256 contract and preserves credentials on partial updates", async () => {
  const salt = generatePwaPasswordSalt();
  const password = "  Test-only password  ";
  const expectedHash = crypto
    .createHash("sha256")
    .update(`cloud-soul-pwa-pw-v1:${salt}:${password.trim()}`, "utf8")
    .digest("hex");
  assert.equal(Buffer.from(salt, "base64url").length, 16);
  assert.equal(hashPwaPassword(password, salt), expectedHash);
  assert.equal(verifyPwaPassword(password, { passwordSalt: salt, passwordHash: expectedHash }), true);
  assert.equal(verifyPwaPassword("wrong password", { passwordSalt: salt, passwordHash: expectedHash }), false);

  const existing = sampleRuntimeConfig();
  const unchanged = buildUpdatedPwaRuntimeConfig(
    { auth: { enabled: true } },
    existing,
    { deviceId: "desktop-test", now: "2026-01-03T00:00:00.000Z" }
  );
  assert.equal(unchanged.auth.passwordSalt, existing.auth.passwordSalt);
  assert.equal(unchanged.auth.passwordHash, existing.auth.passwordHash);
  assert.equal(unchanged.auth.authVersion, existing.auth.authVersion);

  const changed = buildUpdatedPwaRuntimeConfig(
    { auth: { enabled: true } },
    unchanged,
    {
      deviceId: "desktop-test",
      now: "2026-01-03T00:01:00.000Z",
      newPassword: "  a-new-test-only-password  "
    }
  );
  assert.equal(changed.auth.authVersion, unchanged.auth.authVersion + 1);
  assert.notEqual(changed.auth.passwordSalt, unchanged.auth.passwordSalt);
  assert.equal(
    verifyPwaPassword("a-new-test-only-password", {
      passwordSalt: changed.auth.passwordSalt,
      passwordHash: changed.auth.passwordHash
    }),
    true
  );
  assert.equal(
    verifyPwaPassword("test-only-password", {
      passwordSalt: changed.auth.passwordSalt,
      passwordHash: changed.auth.passwordHash
    }),
    false
  );

  const blankPassword = buildUpdatedPwaRuntimeConfig(
    {},
    changed,
    {
      deviceId: "desktop-test",
      now: "2026-01-03T00:02:00.000Z",
      newPassword: "   "
    }
  );
  assert.equal(blankPassword.auth.passwordHash, changed.auth.passwordHash);
  assert.equal(blankPassword.auth.authVersion, changed.auth.authVersion);

  const cleared = buildUpdatedPwaRuntimeConfig(
    {},
    blankPassword,
    {
      deviceId: "desktop-test",
      now: "2026-01-03T00:03:00.000Z",
      clearPassword: true
    }
  );
  assert.equal(cleared.auth.passwordSalt, undefined);
  assert.equal(cleared.auth.passwordHash, undefined);
  assert.equal(cleared.auth.authVersion, blankPassword.auth.authVersion + 1);

  // Pairing bundles preserve the optional PWA fields without adding them when absent.
  const withPwa = sampleRuntimeConfig();
  const localConfig = {
    deviceId: "desktop-test",
    deviceName: "Desktop Test",
    vaultId: "vault-test",
    activePersonaId: null,
    workspaceBindings: {},
    s3: {
      endpoint: "https://r2.example.test",
      region: "auto",
      bucket: "test-bucket",
      prefix: "cloud-soul",
      accessKeyId: "test-access-id",
      secretAccessKey: "test-secret-access-key",
      forcePathStyle: false
    },
    autoSyncOnStart: true,
    autoSyncIntervalMinutes: 5,
    pwaConfigKey: "pairing-test-config-key",
    pwaUrl: "https://pairing.example.test"
  };
  const paired = decodePairingCode(encodePairingCode(localConfig));
  assert.equal(paired.pwaConfigKey, localConfig.pwaConfigKey);
  assert.equal(paired.pwaUrl, localConfig.pwaUrl);
  const withoutPwa = decodePairingCode(
    encodePairingCode({
      ...localConfig,
      pwaConfigKey: undefined,
      pwaUrl: undefined
    })
  );
  assert.equal(withoutPwa.pwaConfigKey, undefined);
  assert.equal(withoutPwa.pwaUrl, undefined);

  // Runtime updates preserve keys by stable endpoint id and redact every secret.
  const updated = buildUpdatedPwaRuntimeConfig(
    {
      llm: {
        primary: {
          id: "primary",
          name: "Primary renamed",
          baseUrl: "https://llm-primary.example.test/v1/",
          model: "primary-model-2",
          enabled: true
        },
        fallbacks: [
          {
            id: "fallback-one",
            name: "Fallback one renamed",
            keepExistingKey: true,
            enabled: true
          },
          {
            id: "fallback-new",
            name: "New fallback",
            baseUrl: "https://llm-new.example.test/v1",
            apiKey: "test-only-new-fallback-key",
            model: "new-model",
            enabled: true
          }
        ]
      },
      features: { allowImageUpload: true },
      pwaUrl: "https://cloud-soul-pwa.example.workers.dev/app"
    },
    existing,
    { deviceId: "desktop-test", now: "2026-01-03T00:04:00.000Z" }
  );
  assert.equal(updated.llm.primary.apiKey, existing.llm.primary.apiKey);
  assert.equal(updated.llm.primary.name, "Primary renamed");
  assert.equal(updated.llm.primary.baseUrl, "https://llm-primary.example.test/v1");
  assert.equal(updated.llm.fallbacks[0].apiKey, existing.llm.fallbacks[0].apiKey);
  assert.equal(updated.llm.fallbacks[1].apiKey, "test-only-new-fallback-key");
  assert.equal(updated.auth.passwordHash, existing.auth.passwordHash);
  assert.equal(updated.features.allowImageUpload, true);
  assert.equal(updated.updatedByDevice, "desktop-test");

  // A new id only keeps the old secret when keepExistingKey is explicitly requested.
  const renamedWithoutKeep = buildUpdatedPwaRuntimeConfig(
    {
      llm: {
        primary: {
          id: "primary-renamed",
          name: "Renamed id",
          baseUrl: "https://llm-primary.example.test/v1",
          model: "primary-model",
          enabled: true
        }
      }
    },
    existing,
    { deviceId: "desktop-test", now: "2026-01-03T00:05:00.000Z" }
  );
  assert.equal(renamedWithoutKeep.llm.primary.id, "primary-renamed");
  assert.equal(renamedWithoutKeep.llm.primary.apiKey, "");
  const renamedWithKeep = buildUpdatedPwaRuntimeConfig(
    {
      llm: {
        primary: {
          id: "primary-renamed",
          name: "Renamed id",
          baseUrl: "https://llm-primary.example.test/v1",
          model: "primary-model",
          enabled: true,
          keepExistingKey: true
        }
      }
    },
    existing,
    { deviceId: "desktop-test", now: "2026-01-03T00:06:00.000Z" }
  );
  assert.equal(renamedWithKeep.llm.primary.apiKey, existing.llm.primary.apiKey);

  const redacted = redactPwaRuntimeConfig(updated);
  const publicJson = JSON.stringify(redacted);
  assert.equal(publicJson.includes("test-only-primary-secret"), false);
  assert.equal(publicJson.includes("test-only-fallback-secret"), false);
  assert.equal(publicJson.includes("test-only-new-fallback-key"), false);
  assert.equal(publicJson.includes(existing.auth.passwordHash!), false);
  assert.equal(publicJson.includes(existing.auth.passwordSalt!), false);
  assert.equal("apiKey" in redacted.llm.primary, false);
  assert.equal(redacted.llm.primary.hasApiKey, true);
  assert.equal(redacted.llm.primary.apiKeyHint.endsWith(existing.llm.primary.apiKey.slice(-4)), true);
  assert.equal(redacted.auth.hasPassword, true);
  assert.equal(withPwa.auth.passwordHash!.length, 64);
});

test("provider connection tests report HTTP status, latency, and bounded snippets", async () => {
  const endpoint = {
    baseUrl: "https://llm.example.test/v1/",
    apiKey: "test-only-endpoint-secret",
    model: "test-model"
  };
  let observedUrl = "";
  let observedAuth = "";
  let observedBody = "";
  const okFetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    observedUrl = String(input);
    const headers = new Headers(init?.headers);
    observedAuth = headers.get("authorization") || "";
    observedBody = String(init?.body || "");
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "OK " + "x".repeat(500) } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as typeof fetch;
  const okResult = await testPwaLlmEndpoint(endpoint, { requestTimeoutMs: 1000 }, okFetch);
  assert.equal(okResult.ok, true);
  assert.equal(okResult.httpStatus, 200);
  assert.equal(Number.isInteger(okResult.latencyMs), true);
  assert.equal(okResult.snippet.startsWith("OK "), true);
  assert.equal(okResult.snippet.length <= 280, true);
  assert.equal(observedUrl, "https://llm.example.test/v1/chat/completions");
  assert.equal(observedAuth, "Bearer test-only-endpoint-secret");
  assert.equal(JSON.parse(observedBody).model, "test-model");

  const rateLimitedFetch = (async () =>
    new Response(
      JSON.stringify({
        error: { message: "Busy with test-only-endpoint-secret" }
      }),
      { status: 429, statusText: "Too Many Requests" }
    )) as typeof fetch;
  const rateLimited = await testPwaLlmEndpoint(endpoint, {}, rateLimitedFetch);
  assert.equal(rateLimited.ok, false);
  assert.equal(rateLimited.httpStatus, 429);
  assert.match(rateLimited.error || "", /HTTP 429/);
  assert.equal(rateLimited.snippet.includes("test-only-endpoint-secret"), false);
  assert.match(rateLimited.snippet, /\[redacted\]/);

  const timeoutResult = await testPwaLlmEndpoint(
    endpoint,
    { requestTimeoutMs: 15 },
    (() => new Promise<Response>(() => undefined)) as typeof fetch
  );
  assert.equal(timeoutResult.ok, false);
  assert.equal(timeoutResult.httpStatus, null);
  assert.match(timeoutResult.error || "", /timed out/i);
});

test("approved secondary requests mutate the vault, sync, and then resolve the R2 JSON", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-pwa-"));
  const store = new VaultStore(dir);
  const storage = new InMemoryObjectStorage();
  try {
    const persona = store.savePersona({
      id: "luna",
      name: "Luna",
      displayName: "Luna Test",
      systemPrompt: "You are a test persona.",
      tags: ["test"]
    });
    const memory = store.upsertMemory({
      personaId: persona.id,
      layer: "journal",
      title: "A test memory",
      content: "This memory is used to exercise mobile approval."
    });
    const asset = store.saveAssetFromBuffer({
      personaId: persona.id,
      filename: "test.txt",
      buffer: Buffer.from("test-only asset bytes", "utf8"),
      summary: "Test asset"
    });

    const memoryApproval = makeApproval("memory.archive", persona.id, memory.id, memory.title, {
      targetMeta: { layer: memory.layer, summary: memory.content, sha256: "a".repeat(64) }
    });
    await writePwaApproval(storage, memoryApproval);
    assert.equal((await listPwaApprovals(storage)).filter((item) => item.status === "pending").length, 1);
    assert.ok(storage.objects.has(`${PWA_APPROVALS_PREFIX}${memoryApproval.id}.json`));

    let syncCalls = 0;
    let archivedAtSync: boolean | null = null;
    const resolved = await resolvePwaApprovalRequest({
      storage,
      requestId: memoryApproval.id,
      decision: "approved",
      note: "  Approved for archive.  ",
      deviceId: "desktop-approver",
      store,
      now: "2026-01-04T00:00:00.000Z",
      sync: async () => {
        syncCalls += 1;
        archivedAtSync = store.getMemory(memory.id)?.archived ?? null;
        return replicate(store, storage);
      }
    });
    assert.equal(syncCalls, 1);
    assert.equal(archivedAtSync, true);
    assert.equal(store.getMemory(memory.id)?.archived, true);
    assert.equal(resolved.status, "approved");
    assert.equal(resolved.resolvedAt, "2026-01-04T00:00:00.000Z");
    assert.equal(resolved.resolvedByDevice, "desktop-approver");
    assert.equal(resolved.resolutionNote, "Approved for archive.");
    const stored = JSON.parse(
      storage.rawText(`${PWA_APPROVALS_PREFIX}${memoryApproval.id}.json`)
    ) as PwaApprovalRequest;
    assert.equal(stored.status, "approved");
    assert.equal(stored.resolvedByDevice, "desktop-approver");
    assert.equal(stored.resolutionNote, "Approved for archive.");
    assert.equal((await listPwaApprovals(storage)).filter((item) => item.status === "pending").length, 0);

    await assert.rejects(
      resolvePwaApprovalRequest({
        storage,
        requestId: memoryApproval.id,
        decision: "approved",
        deviceId: "desktop-approver",
        store,
        sync: async () => {
          syncCalls += 1;
        }
      }),
      (err: unknown) => err instanceof PwaConfigError && err.statusCode === 409
    );
    assert.equal(syncCalls, 1);

    const assetApproval = makeApproval("asset.archive", persona.id, asset.id, asset.filename);
    await writePwaApproval(storage, assetApproval);
    const rejected = await resolvePwaApprovalRequest({
      storage,
      requestId: assetApproval.id,
      decision: "rejected",
      note: "Keep this asset.",
      deviceId: "desktop-approver",
      store,
      now: "2026-01-04T00:01:00.000Z",
      sync: async () => {
        syncCalls += 1;
      }
    });
    assert.equal(syncCalls, 1);
    assert.equal(store.getAsset(asset.id)?.archived, false);
    assert.equal(rejected.status, "rejected");
    assert.equal(rejected.resolutionNote, "Keep this asset.");

    // Avatar selection and persona updates/deletion use the same resolution path.
    const avatarApproval = makeApproval("asset.set_avatar", persona.id, asset.id, asset.filename, {
      targetMeta: { sha256: asset.sha256 }
    });
    await writePwaApproval(storage, avatarApproval);
    await resolvePwaApprovalRequest({
      storage,
      requestId: avatarApproval.id,
      decision: "approved",
      deviceId: "desktop-approver",
      store,
      sync: async () => replicate(store, storage)
    });
    assert.equal(store.getPersona(persona.id)?.avatarAssetId, asset.id);

    const updateApproval = makeApproval("persona.update", persona.id, persona.id, persona.displayName, {
      payload: {
        displayName: "Luna Updated",
        description: "Updated through secondary approval.",
        tags: ["test", "#approved", "test"],
        autoMemory: { enabled: false, sensitivity: "high", customCriteria: "Only key events." },
        relationship: { intimacy: 86, stage: "close", relationshipLabel: "Trusted partner", mood: "calm" }
      }
    });
    await writePwaApproval(storage, updateApproval);
    await resolvePwaApprovalRequest({
      storage,
      requestId: updateApproval.id,
      decision: "approved",
      deviceId: "desktop-approver",
      store,
      sync: async () => replicate(store, storage)
    });
    const updatedPersona = store.getPersona(persona.id);
    assert.equal(updatedPersona?.displayName, "Luna Updated");
    assert.equal(updatedPersona?.description, "Updated through secondary approval.");
    assert.deepEqual(updatedPersona?.tags, ["test", "approved"]);
    assert.equal(updatedPersona?.autoMemory?.enabled, false);
    assert.equal(updatedPersona?.autoMemory?.customCriteria, "Only key events.");
    assert.equal(updatedPersona?.relationship?.intimacy, 86);
    assert.equal(updatedPersona?.relationship?.mood, "calm");

    const deleteApproval = makeApproval("persona.delete", persona.id, persona.id, persona.displayName);
    await writePwaApproval(storage, deleteApproval);
    await resolvePwaApprovalRequest({
      storage,
      requestId: deleteApproval.id,
      decision: "approved",
      deviceId: "desktop-approver",
      store,
      sync: async () => replicate(store, storage)
    });
    assert.equal(store.getPersona(persona.id)?.deleted, true);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("runtime config envelope key is stable and storage key is relative to the vault prefix", () => {
  assert.equal(PWA_CONFIG_REL_KEY, "pwa/runtime-config.enc.json");
  assert.equal(PWA_APPROVALS_PREFIX, "pwa/approvals/");
  const envelope = encryptPwaRuntimeConfig(sampleRuntimeConfig(), "test-only-key");
  assert.equal(JSON.parse(JSON.stringify(envelope)).v, 1);
});

test("approval storage always uses the req-<ulid>.json filename while accepting a bare ULID id", async () => {
  const storage = new InMemoryObjectStorage();
  const approval = makeApproval("memory.archive", "luna", "mem-test", "Test memory");
  approval.id = approval.id.slice(4);
  assert.equal(pwaApprovalObjectKey(approval.id), `${PWA_APPROVALS_PREFIX}req-${approval.id}.json`);
  await writePwaApproval(storage, approval);
  assert.equal(storage.objects.has(`req-${approval.id}.json`), false);
  assert.equal(storage.objects.has(`${PWA_APPROVALS_PREFIX}req-${approval.id}.json`), true);
  const listed = await listPwaApprovals(storage);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, approval.id);
  assert.equal(pwaApprovalObjectKey(`req-${approval.id}`), `${PWA_APPROVALS_PREFIX}req-${approval.id}.json`);
  assert.throws(() => pwaApprovalObjectKey("../escape"), PwaConfigError);
});

test("PWA deployment health checks validate URLs, enforce timeouts, and expose only whitelisted fields", async () => {
  const invalidScheme = await checkPwaDeploymentHealth("file:///tmp/pwa-secret-path");
  assert.equal(invalidScheme.ok, false);
  assert.equal(invalidScheme.httpStatus, null);
  assert.match(invalidScheme.error || "", /valid http\(s\) URL/i);

  const invalidUrl = await checkPwaDeploymentHealth("not a url");
  assert.equal(invalidUrl.ok, false);
  assert.match(invalidUrl.error || "", /valid http\(s\) URL/i);

  let observedUrl = "";
  let observedMethod = "";
  let observedAccept = "";
  const healthyFetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    observedUrl = String(input);
    observedMethod = String(init?.method || "");
    observedAccept = new Headers(init?.headers).get("accept") || "";
    return new Response(
      JSON.stringify({
        ok: true,
        service: "cloud-soul-pwa",
        version: "9.8.7",
        r2Bound: true,
        configSource: "r2",
        configError: null,
        authEnabled: true,
        llmConfigured: true,
        endpoints: [
          { id: "primary", apiKey: "test-only-health-secret" },
          { id: "fallback", apiKey: "test-only-fallback-secret" }
        ],
        configKey: "test-only-response-secret",
        rawBody: "must-not-leak"
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as typeof fetch;

  const healthy = await checkPwaDeploymentHealth(
    "https://pwa.example.test/ignored/path?token=ignored",
    { fetchImpl: healthyFetch, timeoutMs: 1000 }
  );
  assert.equal(observedUrl, "https://pwa.example.test/api/health");
  assert.equal(observedMethod, "GET");
  assert.equal(observedAccept, "application/json");
  assert.equal(healthy.ok, true);
  assert.equal(healthy.httpStatus, 200);
  assert.equal(healthy.checkedUrl, "https://pwa.example.test/api/health");
  assert.equal(healthy.service, "cloud-soul-pwa");
  assert.equal(healthy.version, "9.8.7");
  assert.equal(healthy.r2Bound, true);
  assert.equal(healthy.configSource, "r2");
  assert.equal(healthy.configError, null);
  assert.equal(healthy.authEnabled, true);
  assert.equal(healthy.llmConfigured, true);
  assert.equal(healthy.endpointCount, 2);
  assert.equal(healthy.error, undefined);
  assert.equal(Number.isInteger(healthy.latencyMs), true);
  assert.equal(healthy.latencyMs >= 0, true);
  const healthJson = JSON.stringify(healthy);
  assert.equal(healthJson.includes("test-only-health-secret"), false);
  assert.equal(healthJson.includes("test-only-fallback-secret"), false);
  assert.equal(healthJson.includes("test-only-response-secret"), false);
  assert.equal(healthJson.includes("must-not-leak"), false);
  assert.equal("endpoints" in healthy, false);
  assert.equal("configKey" in healthy, false);

  const configErrorFetch = (async () =>
    new Response(
      JSON.stringify({
        ok: true,
        service: "cloud-soul-pwa",
        version: "1.0.0",
        r2Bound: false,
        configSource: "env",
        configError: "Decrypt failed using Bearer test-token-12345678 and sk-testsecret12345",
        authEnabled: false,
        llmConfigured: false,
        endpoints: []
      }),
      { status: 200 }
    )) as typeof fetch;
  const envFallback = await checkPwaDeploymentHealth("https://pwa.example.test", {
    fetchImpl: configErrorFetch
  });
  assert.equal(envFallback.ok, true);
  assert.equal(envFallback.r2Bound, false);
  assert.equal(envFallback.configSource, "env");
  assert.equal(envFallback.authEnabled, false);
  assert.equal(envFallback.llmConfigured, false);
  assert.equal(envFallback.endpointCount, 0);
  assert.equal(envFallback.configError?.includes("test-token-12345678"), false);
  assert.equal(envFallback.configError?.includes("sk-testsecret12345"), false);
  assert.match(envFallback.configError || "", /\[redacted\]/);

  const httpFailureFetch = (async () =>
    new Response(
      JSON.stringify({ error: "test-only-upstream-secret", configError: "must-not-leak" }),
      { status: 503, statusText: "Service Unavailable" }
    )) as typeof fetch;
  const httpFailure = await checkPwaDeploymentHealth("https://pwa.example.test", {
    fetchImpl: httpFailureFetch
  });
  assert.equal(httpFailure.ok, false);
  assert.equal(httpFailure.httpStatus, 503);
  assert.match(httpFailure.error || "", /HTTP 503/);
  assert.equal(JSON.stringify(httpFailure).includes("test-only-upstream-secret"), false);
  assert.equal(JSON.stringify(httpFailure).includes("must-not-leak"), false);

  const invalidJson = await checkPwaDeploymentHealth("https://pwa.example.test", {
    fetchImpl: (async () => new Response("not-json", { status: 200 })) as typeof fetch
  });
  assert.equal(invalidJson.ok, false);
  assert.equal(invalidJson.httpStatus, 200);
  assert.match(invalidJson.error || "", /invalid JSON/i);

  const unhealthyFetch = (async () =>
    new Response(
      JSON.stringify({
        ok: false,
        service: "cloud-soul-pwa",
        version: "2.0.0",
        r2Bound: false,
        configSource: "unexpected-source",
        configError: null,
        authEnabled: false,
        llmConfigured: false,
        endpoints: []
      }),
      { status: 200 }
    )) as typeof fetch;
  const unhealthy = await checkPwaDeploymentHealth("https://pwa.example.test", {
    fetchImpl: unhealthyFetch
  });
  assert.equal(unhealthy.ok, false);
  assert.equal(unhealthy.httpStatus, 200);
  assert.equal(unhealthy.configSource, "unknown");
  assert.match(unhealthy.error || "", /unhealthy/i);

  let observedSignal: AbortSignal | null | undefined;
  const hangingFetch = (async (
    _input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1]
  ) => {
    observedSignal = init?.signal;
    return await new Promise<Response>(() => undefined);
  }) as typeof fetch;
  const timedOut = await checkPwaDeploymentHealth("https://pwa.example.test", {
    fetchImpl: hangingFetch,
    timeoutMs: 20
  });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.httpStatus, null);
  assert.equal(timedOut.checkedUrl, "https://pwa.example.test/api/health");
  assert.match(timedOut.error || "", /timed out after 20 ms/i);
  assert.equal(observedSignal?.aborted, true);
});

test("upsertDevVarsKey seeds from the example and changes only the requested assignment", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-dev-vars-"));
  try {
    const target = path.join(dir, ".dev.vars");
    const example = path.join(dir, ".dev.vars.example");
    const generatedKey = "test-only-generated-key-without-real-secrets";
    fs.writeFileSync(
      example,
      [
        "# Example credentials for isolated tests",
        "APP_PASSWORD=\"keep-this-password\"",
        "PWA_CONFIG_KEY=old-example-key",
        "LLM_API_KEY=unrelated#value",
        "# PWA_CONFIG_KEY=commented-out-value",
        ""
      ].join("\n"),
      "utf8"
    );

    const seeded = upsertDevVarsKey(target, "PWA_CONFIG_KEY", generatedKey, example);
    assert.deepEqual(seeded, { created: true, updated: true });
    const seededText = fs.readFileSync(target, "utf8");
    assert.equal(seededText.includes("PWA_CONFIG_KEY=old-example-key"), false);
    assert.equal(seededText.includes("# PWA_CONFIG_KEY=commented-out-value"), true);
    assert.equal(seededText.includes("APP_PASSWORD=\"keep-this-password\""), true);
    assert.equal(seededText.includes("LLM_API_KEY=unrelated#value"), true);
    assert.equal(seededText.includes("# Example credentials for isolated tests"), true);
    assert.equal(seededText.includes(`PWA_CONFIG_KEY=${generatedKey}`), true);
    assert.equal(Object.keys(seeded).sort().join(","), "created,updated");

    const unchanged = upsertDevVarsKey(target, "PWA_CONFIG_KEY", generatedKey, example);
    assert.deepEqual(unchanged, { created: false, updated: false });
    assert.equal(fs.readFileSync(target, "utf8"), seededText);

    fs.writeFileSync(
      target,
      [
        "# keep top comment",
        "OTHER=one",
        'export PWA_CONFIG_KEY = "old-value" # keep inline comment',
        'UNRELATED = "# not a comment"',
        ""
      ].join("\r\n"),
      "utf8"
    );
    const replaced = upsertDevVarsKey(
      target,
      "PWA_CONFIG_KEY",
      "new-test-only-value",
      example
    );
    assert.deepEqual(replaced, { created: false, updated: true });
    const replacedText = fs.readFileSync(target, "utf8");
    assert.equal(
      replacedText,
      [
        "# keep top comment",
        "OTHER=one",
        "export PWA_CONFIG_KEY = new-test-only-value # keep inline comment",
        'UNRELATED = "# not a comment"',
        ""
      ].join("\r\n")
    );

    fs.writeFileSync(target, "# keep comment\r\nFOO=bar", "utf8");
    const appended = upsertDevVarsKey(target, "PWA_CONFIG_KEY", "key#with space");
    assert.deepEqual(appended, { created: false, updated: true });
    assert.equal(
      fs.readFileSync(target, "utf8"),
      '# keep comment\r\nFOO=bar\r\nPWA_CONFIG_KEY="key#with space"\r\n'
    );

    const newFile = path.join(dir, "new", ".dev.vars");
    const created = upsertDevVarsKey(newFile, "PWA_CONFIG_KEY", "fresh-test-key");
    assert.deepEqual(created, { created: true, updated: true });
    assert.equal(fs.readFileSync(newFile, "utf8"), "PWA_CONFIG_KEY=fresh-test-key\n");
    assert.deepEqual(upsertDevVarsKey(newFile, "PWA_CONFIG_KEY", "fresh-test-key"), {
      created: false,
      updated: false
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("upsertDevVarsKey rejects unsafe key names and multiline values", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-dev-vars-invalid-"));
  try {
    const target = path.join(dir, ".dev.vars");
    assert.throws(() => upsertDevVarsKey(target, "BAD KEY", "value"), /Invalid \.dev\.vars key name/);
    assert.throws(() => upsertDevVarsKey(target, "PWA_CONFIG_KEY", "line1\nline2"), /Invalid \.dev\.vars key value/);
    assert.throws(() => upsertDevVarsKey(target, "PWA_CONFIG_KEY", "line1\rline2"), /Invalid \.dev\.vars key value/);
    assert.equal(fs.existsSync(target), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("wrangler helpers read and synchronize R2 literals while preserving JSONC comments and formatting", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-wrangler-"));
  try {
    const wranglerPath = path.join(dir, "wrangler.jsonc");
    const original = [
      "{",
      "  // Keep this deployment comment exactly as written.",
      '  "name": "cloud-soul-pwa-test",',
      '  "vars": {',
      '    "VAULT_PREFIX": "old-prefix", // inline prefix note',
      '    "OTHER": "keep # and // inside strings",',
      "  },",
      '  "r2_buckets": [',
      "    {",
      '      "binding": "OTHER_BUCKET",',
      '      "bucket_name": "other-bucket" // must stay untouched',
      "    },",
      "    {",
      '      "binding": "VAULT_BUCKET",',
      '      "bucket_name": "old-bucket", // inline bucket note',
      "    },",
      "  ],",
      '  /* Comment with fake values: "bucket_name": "fake-bucket", "VAULT_PREFIX": "fake-prefix" */',
      '  "compatibility_date": "2026-01-01",',
      "}",
      ""
    ].join("\n");
    fs.writeFileSync(wranglerPath, original, "utf8");

    assert.deepEqual(readWranglerR2Summary(wranglerPath), {
      bucketName: "old-bucket",
      vaultPrefix: "old-prefix"
    });

    assert.deepEqual(syncWranglerR2Config(wranglerPath, "new-bucket", "new-prefix"), {
      changed: true
    });
    const expected = original
      .replace('"VAULT_PREFIX": "old-prefix"', '"VAULT_PREFIX": "new-prefix"')
      .replace('"bucket_name": "old-bucket"', '"bucket_name": "new-bucket"');
    assert.equal(fs.readFileSync(wranglerPath, "utf8"), expected);
    assert.equal(expected.includes('"bucket_name": "other-bucket"'), true);
    assert.equal(expected.includes('"bucket_name": "fake-bucket"'), true);
    assert.equal(expected.includes('"VAULT_PREFIX": "fake-prefix"'), true);
    assert.equal(expected.includes("// Keep this deployment comment exactly as written."), true);
    assert.equal(expected.includes("// inline prefix note"), true);
    assert.equal(expected.includes("// inline bucket note"), true);
    assert.deepEqual(readWranglerR2Summary(wranglerPath), {
      bucketName: "new-bucket",
      vaultPrefix: "new-prefix"
    });

    const afterFirstSync = fs.readFileSync(wranglerPath, "utf8");
    assert.deepEqual(syncWranglerR2Config(wranglerPath, "new-bucket", "new-prefix"), {
      changed: false
    });
    assert.equal(fs.readFileSync(wranglerPath, "utf8"), afterFirstSync);

    const escapedPrefix = 'prefix-with-"quote"-and-\\slash';
    assert.deepEqual(syncWranglerR2Config(wranglerPath, "new-bucket-2", escapedPrefix), {
      changed: true
    });
    assert.deepEqual(readWranglerR2Summary(wranglerPath), {
      bucketName: "new-bucket-2",
      vaultPrefix: escapedPrefix
    });

    const missing = path.join(dir, "missing.jsonc");
    assert.equal(readWranglerR2Summary(missing), null);
    assert.throws(
      () => syncWranglerR2Config(missing, "bucket", "prefix"),
      /Could not read wrangler\.jsonc/
    );
    const invalid = path.join(dir, "invalid.jsonc");
    fs.writeFileSync(invalid, '{ "vars": { "VAULT_PREFIX": "prefix" ', "utf8");
    assert.equal(readWranglerR2Summary(invalid), null);
    assert.throws(
      () => syncWranglerR2Config(invalid, "bucket", "prefix"),
      /not valid JSONC/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("summaryEndpointId round-trips through encrypted config, partial updates, and redaction", () => {
  const existing = sampleRuntimeConfig();
  const withSummary = buildUpdatedPwaRuntimeConfig(
    { summaryEndpointId: "  fallback-one  " },
    existing,
    { deviceId: "desktop-test", now: "2026-01-04T00:00:00.000Z" }
  );
  assert.equal(withSummary.summaryEndpointId, "fallback-one");

  const envelope = encryptPwaRuntimeConfig(withSummary, "summary-test-master-key");
  const decrypted = decryptPwaRuntimeConfig(envelope, "summary-test-master-key");
  assert.equal(decrypted.summaryEndpointId, "fallback-one");
  assert.equal(redactPwaRuntimeConfig(decrypted).summaryEndpointId, "fallback-one");

  // Unrelated partial update preserves summaryEndpointId.
  const preserved = buildUpdatedPwaRuntimeConfig(
    { features: { allowHandoffWrite: false } },
    withSummary,
    { deviceId: "desktop-test", now: "2026-01-04T00:01:00.000Z" }
  );
  assert.equal(preserved.summaryEndpointId, "fallback-one");

  // Explicit null or empty string clears summaryEndpointId.
  const cleared = buildUpdatedPwaRuntimeConfig(
    { summaryEndpointId: null },
    preserved,
    { deviceId: "desktop-test", now: "2026-01-04T00:02:00.000Z" }
  );
  assert.equal(cleared.summaryEndpointId, undefined);
  assert.equal(redactPwaRuntimeConfig(cleared).summaryEndpointId, undefined);
});

test("pure cloud API tts, stt, emotion director, and Gemini Voice Studio round-trip cleanly", async () => {
  const existing = sampleRuntimeConfig();
  const configured = buildUpdatedPwaRuntimeConfig(
    {
      tts: {
        enabled: true,
        autoPlay: true,
        provider: "gemini-tts",
        apiKey: "AIza-fake-gemini-tts-key-1234",
        model: "gemini-3.8-flash-tts",
        voiceId: "Leda",
        baseStyle: "sweet young Chinese female companion",
        emotionMode: "local",
        fallback: {
          type: "openai-tts",
          baseUrl: "https://api.openai.com/v1",
          apiKey: "sk-openai-backup-9876",
          model: "tts-1",
          voiceId: "nova"
        }
      },
      stt: {
        enabled: true,
        endpointId: "fallback-one"
      }
    },
    existing,
    { deviceId: "desktop-test", now: "2026-12-27T05:30:00.000Z" }
  );

  assert.equal(configured.tts?.enabled, true);
  assert.equal(configured.tts?.provider, "gemini-tts");
  assert.equal(configured.tts?.apiKey, "AIza-fake-gemini-tts-key-1234");
  assert.equal(configured.tts?.emotionMode, "local");
  assert.equal(configured.tts?.fallback.apiKey, "sk-openai-backup-9876");
  assert.equal(configured.stt?.endpointId, "fallback-one");

  const envelope = encryptPwaRuntimeConfig(configured, "tts-test-master-key");
  const decrypted = decryptPwaRuntimeConfig(envelope, "tts-test-master-key");
  const redacted = redactPwaRuntimeConfig(decrypted);
  assert.equal(redacted.tts.hasApiKey, true);
  assert.equal(redacted.tts.apiKeyHint, "••••1234");
  assert.equal(redacted.tts.fallback.hasApiKey, true);
  assert.equal(redacted.tts.fallback.apiKeyHint, "••••9876");
  assert.equal(JSON.stringify(redacted).includes("AIza-fake-gemini-tts-key-1234"), false);
  assert.equal(JSON.stringify(redacted).includes("sk-openai-backup-9876"), false);

  // Origin-bound secret reuse drops stored API key when switching base URL origin.
  const changedOrigin = buildUpdatedPwaRuntimeConfig(
    {
      tts: {
        baseUrl: "https://evil.other-host.example.com",
        keepExistingKey: true
      }
    },
    configured,
    { deviceId: "desktop-test", now: "2026-12-27T05:31:00.000Z" }
  );
  assert.equal(changedOrigin.tts?.apiKey, "");

  // testPwaTtsEndpoint sends multi-segment speech_metadata.style + inline tags and wraps PCM->WAV.
  const fakePcm = Buffer.alloc(128).toString("base64");
  let capturedBody: Record<string, unknown> = {};
  const ttsRes = await testPwaTtsEndpoint(
    configured.tts!,
    "（得意地叉腰哼了一声）哼……算你识相啦！\n（轻笑一声，压低声音凑近你）快去睡吧主人。",
    (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          steps: [
            {
              type: "model_output",
              content: [{ type: "audio", mime_type: "audio/L16;codec=pcm;rate=24000", data: fakePcm }]
            }
          ]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch
  );
  assert.equal(ttsRes.ok, true);
  assert.equal(ttsRes.contentType, "audio/wav");
  assert.equal(ttsRes.segmentCount, 2);
  assert.ok(ttsRes.moodSummary?.includes("傲娇打趣"));
  assert.ok(ttsRes.moodSummary?.includes("轻声耳语"));
  assert.ok(ttsRes.audioBase64);
  assert.equal(Buffer.from(ttsRes.audioBase64!, "base64").toString("ascii", 0, 4), "RIFF");
  const inputParts = (capturedBody.input as Array<{ content: Array<{ text: string; annotations?: Array<{ style: string }> }> }>)[0].content;
  assert.equal(inputParts.length, 2);
  assert.ok(inputParts[0].text.includes("<short pause>"));
  assert.ok(inputParts[1].text.includes("<giggle>"));
  assert.ok(inputParts[1].annotations?.[0]?.style.includes("whispering"));

  // createGeminiCustomVoice supports Voice Remixing and returns voiceId + preview WAV.
  const remixRes = await createGeminiCustomVoice(
    {
      apiKey: "AIza-fake-gemini-tts-key-1234",
      mode: "remix",
      displayName: "白洲月 · 深夜温柔版",
      baseVoice: "Leda",
      description: "Make the voice softer and warmer."
    },
    (async (url: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(url), "https://generativelanguage.googleapis.com/v1beta/voices");
      const reqJson = JSON.parse(String(init?.body || "{}")) as {
        store: boolean;
        voice: { prompted: { base_voice: string; input: string } };
      };
      assert.equal(reqJson.store, true);
      assert.equal(reqJson.voice.prompted.base_voice, "Leda");
      return new Response(
        JSON.stringify({
          id: "voice_neko_remix_001",
          display_name: "白洲月 · 深夜温柔版",
          prompted: { base_voice: "Leda", input: "Make the voice softer and warmer." },
          sample_audio: { mime_type: "audio/L16;codec=pcm;rate=24000", data: fakePcm }
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch
  );
  assert.equal(remixRes.ok, true);
  assert.equal(remixRes.voiceId, "voice_neko_remix_001");
  assert.equal(remixRes.contentType, "audio/wav");
  assert.ok(remixRes.audioBase64);
});

test("expression probability config round-trips with clamping and analyzeReferenceVoiceClip parses Gemini + fallback", async () => {
  const base = createDefaultPwaRuntimeConfig();
  const updated = buildUpdatedPwaRuntimeConfig(
    {
      expression: {
        stickerProbability: 120,
        voiceAutoMode: "emotional",
        voiceAutoProbability: 75,
        stageDirectionLevel: "vivid",
        autoMemorySensitivity: "medium",
        proactiveDailyCap: 4,
        quietHoursStart: "23:15",
        quietHoursEnd: "07:45"
      }
    },
    base,
    { deviceId: "desktop-test", now: "2026-12-27T06:15:00.000Z" }
  );
  assert.equal(updated.expression?.stickerProbability, 100);
  assert.equal(updated.expression?.voiceAutoMode, "emotional");
  assert.equal(updated.expression?.voiceAutoProbability, 75);
  assert.equal(updated.expression?.stageDirectionLevel, "vivid");
  assert.equal(updated.expression?.autoMemorySensitivity, "medium");
  assert.equal(updated.expression?.proactiveDailyCap, 4);
  assert.equal(updated.expression?.quietHoursStart, "23:15");
  assert.equal(updated.expression?.quietHoursEnd, "07:45");

  const redacted = redactPwaRuntimeConfig(updated);
  assert.deepEqual(redacted.expression, updated.expression);

  const fakeWavBase64 = Buffer.from("RIFF0000WAVEfmt ").toString("base64");
  const geminiAnalysis = await analyzeReferenceVoiceClip(
    {
      audioBase64: fakeWavBase64,
      mimeType: "audio/wav",
      filename: "neko_ref.wav",
      hint: "保留深夜温柔感",
      geminiApiKey: "AIza-fake-gemini-key"
    },
    (async (url: string | URL | Request, init?: RequestInit) => {
      assert.ok(String(url).includes("/v1beta/models/gemini-2.5-flash:generateContent"));
      const reqJson = JSON.parse(String(init?.body || "{}")) as {
        contents: Array<{ parts: Array<{ inlineData?: { mimeType: string; data: string }; text?: string }> }>;
      };
      assert.equal(reqJson.contents[0].parts[1].inlineData?.mimeType, "audio/wav");
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      voiceDesignPrompt:
                        "A soft, sweet young Chinese female voice with gentle breathy resonance and affectionate conversational warmth.",
                      baseStyle:
                        "soft, sweet breathy young Chinese female voice, warm intimate conversational tone",
                      recommendedPrebuilt: "Leda",
                      remixInstruction:
                        "Keep the core timbre but soften consonants and add gentle late-night intimacy.",
                      tags: ["清甜少女", "微气声", "温柔贴耳"],
                      summary: "清亮柔软的少女声线，带轻微气声与亲昵尾音，适合深夜陪伴场景。"
                    })
                  }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch
  );
  assert.equal(geminiAnalysis.ok, true);
  assert.equal(geminiAnalysis.recommendedPrebuilt, "Leda");
  assert.deepEqual(geminiAnalysis.tags, ["清甜少女", "微气声", "温柔贴耳"]);
  assert.ok(geminiAnalysis.voiceDesignPrompt?.includes("breathy"));

  // OpenAI-compatible fallback when Gemini key is absent
  const fallbackAnalysis = await analyzeReferenceVoiceClip(
    {
      audioBase64: fakeWavBase64,
      mimeType: "audio/mp3",
      filename: "clip.mp3",
      llmEndpoints: [
        {
          id: "flash-1",
          name: "Flash",
          baseUrl: "https://api.example.test/v1",
          apiKey: "sk-fake",
          model: "gemini-3.5-flash-lite",
          enabled: true
        }
      ]
    },
    (async (url: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(url), "https://api.example.test/v1/chat/completions");
      const body = JSON.parse(String(init?.body || "{}")) as {
        messages: Array<{ content: Array<{ type: string; input_audio?: { format: string } }> }>;
      };
      assert.equal(body.messages[0].content[1].type, "input_audio");
      assert.equal(body.messages[0].content[1].input_audio?.format, "mp3");
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  voiceDesignPrompt: "A lively bright young Chinese female voice.",
                  baseStyle: "bright playful young Chinese female voice",
                  recommendedPrebuilt: "Zephyr",
                  remixInstruction: "Brighten tone slightly.",
                  tags: ["元气", "轻快"],
                  summary: "轻快活泼的元气少女音色。"
                })
              }
            }
          ]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch
  );
  assert.equal(fallbackAnalysis.ok, true);
  assert.equal(fallbackAnalysis.recommendedPrebuilt, "Zephyr");
});

test("T16 desktop webPush VAPID key generation, encrypted config redaction, and desktop RFC 8291 test push + 410 cleanup", async () => {
  const pair = await generateVapidKeyPair();
  assert.equal(Buffer.from(pair.vapidPublicKey, "base64url").byteLength, 65);
  assert.equal(pair.vapidPrivateKeyJwk.kty, "EC");
  assert.equal(pair.vapidPrivateKeyJwk.crv, "P-256");

  const base = createDefaultPwaRuntimeConfig();
  const updated = buildUpdatedPwaRuntimeConfig(
    {
      webPush: {
        enabled: true,
        subject: "mailto:owner@example.com",
        vapidPublicKey: pair.vapidPublicKey,
        vapidPrivateKeyJwk: pair.vapidPrivateKeyJwk,
        cooldownMinutes: 240,
        timezoneOffsetMinutes: 480
      }
    },
    base,
    { deviceId: "desktop-test", now: "2026-12-27T13:40:00.000Z" }
  );
  assert.equal(updated.webPush?.enabled, true);
  assert.equal(updated.webPush?.cooldownMinutes, 240);

  // Partial update preserves stored VAPID private key automatically.
  const partial = buildUpdatedPwaRuntimeConfig(
    { webPush: { cooldownMinutes: 360 } },
    updated,
    { deviceId: "desktop-test", now: "2026-12-27T13:41:00.000Z" }
  );
  assert.equal(partial.webPush?.vapidPublicKey, pair.vapidPublicKey);
  assert.equal(partial.webPush?.vapidPrivateKeyJwk?.d, pair.vapidPrivateKeyJwk.d);

  // Redacted output NEVER exposes the private key JWK.
  const redacted = redactPwaRuntimeConfig(partial);
  assert.equal(redacted.webPush.hasPrivateKey, true);
  assert.equal(redacted.webPush.vapidPublicKey, pair.vapidPublicKey);
  assert.equal(JSON.stringify(redacted).includes(pair.vapidPrivateKeyJwk.d), false);

  // Desktop test push sends RFC 8291 aes128gcm + VAPID header and prunes 410 Gone endpoints.
  const storage = new InMemoryObjectStorage();
  const uaPair = await webcrypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const uaPub = Buffer.from(await webcrypto.subtle.exportKey("raw", uaPair.publicKey)).toString("base64url");
  const auth = Buffer.from(webcrypto.getRandomValues(new Uint8Array(16))).toString("base64url");
  await storage.putObject(
    "personas/baizhouyue/profile.json", JSON.stringify({ id: "baizhouyue" })
  );
  await storage.putObject(
    PUSH_SUBSCRIPTIONS_REL_KEY,
    JSON.stringify({
      schemaVersion: 1,
      subscriptions: [
        { id: "dev-legacy", endpoint: "https://web.push.apple.com/legacy", keys: { p256dh: uaPub, auth } },
        { id: "dev-other", personaId: "other", endpoint: "https://web.push.apple.com/other", keys: { p256dh: uaPub, auth } },
        { id: "dev-ok", personaId: "baizhouyue", endpoint: "https://web.push.apple.com/ok", keys: { p256dh: uaPub, auth } },
        { id: "dev-gone", personaId: "baizhouyue", endpoint: "https://web.push.apple.com/gone", keys: { p256dh: uaPub, auth } }
      ]
    })
  );

  const put = storage.putObject.bind(storage);
  let retried = false;
  storage.putObject = async (key, body, contentType, conditions) => {
    if (key === PUSH_SUBSCRIPTIONS_REL_KEY && !retried) {
      assert.ok(conditions?.ifMatch);
      retried = true;
      const parsed = JSON.parse(storage.rawText(key));
      parsed.subscriptions.push({ ...parsed.subscriptions[1], id: "new", endpoint: "https://web.push.apple.com/new" });
      await put(key, JSON.stringify(parsed));
    }
    return put(key, body, contentType, conditions);
  };
  const seenAuths: string[] = [];
  const res = await sendDesktopTestWebPush(
    storage,
    partial,
    { title: "白洲月", body: "桌面测试通知", personaId: "baizhouyue" },
    (async (url: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("content-encoding"), "aes128gcm");
      seenAuths.push(headers.get("authorization") || "");
      assert.ok((headers.get("authorization") || "").startsWith("vapid t="));
      assert.ok((init?.body as ArrayBuffer).byteLength > 86);
      return new Response("", { status: String(url).endsWith("/gone") ? 410 : 201 });
    }) as typeof fetch
  );
  assert.equal(res.ok, true);
  assert.equal(res.total, 2);
  assert.equal(res.delivered, 1);
  assert.equal(res.removedGone, 1);
  assert.equal(seenAuths.length, 2);

  const remaining = await listDesktopPushSubscriptions(storage);
  assert.equal(res.needsRebind, 1);
  assert.equal(retried, true);
  assert.deepEqual(remaining.map((s) => s.id), ["dev-legacy", "dev-other", "dev-ok", "new"]);
  await storage.putObject("personas/baizhouyue/profile.json", JSON.stringify({ id: "baizhouyue", deleted: true }));
  const skipped = await sendDesktopTestWebPush(storage, partial, { title: "test", body: "text", personaId: "baizhouyue" },
    (async () => { throw new Error("deleted persona"); }) as typeof fetch);
  assert.equal(skipped.total, 0);

  const payload = { title: "test", body: "text", personaId: "baizhouyue" };
  let calls = 0;
  const gone = async () => {
    calls++;
    await put(PUSH_SUBSCRIPTIONS_REL_KEY, "{broken");
    return new Response("", { status: 410 });
  };
  await put("personas/baizhouyue/profile.json", "{broken");
  assert.equal((await sendDesktopTestWebPush(storage, partial, payload, gone)).total, 0);
  assert.equal(calls, 0);
  await put("personas/baizhouyue/profile.json", JSON.stringify({ id: "baizhouyue" }));
  const corruptedDuringDelivery = await sendDesktopTestWebPush(storage, partial, payload, gone);
  assert.equal(calls, 1);
  assert.equal(corruptedDuringDelivery.removedGone, 0);
  assert.equal(storage.rawText(PUSH_SUBSCRIPTIONS_REL_KEY), "{broken");
  assert.deepEqual(await listDesktopPushSubscriptions(storage), []);
});

test("Qwen3-TTS DashScope provider supports config round-trip, VoiceDesign, Voice Cloning, list, and synthesis", async () => {
  const base = createDefaultPwaRuntimeConfig();
  const cfg = buildUpdatedPwaRuntimeConfig(
    {
      tts: {
        enabled: true,
        provider: "qwen-tts",
        apiKey: "sk-dashscope-fake-1234",
        model: "qwen3-tts-instruct-flash",
        voiceId: "Cherry",
        baseStyle: "清透柔软的少女声音"
      }
    },
    base,
    { deviceId: "desktop-test", now: "2026-12-27T15:10:00.000Z" }
  );
  assert.equal(cfg.tts?.provider, "qwen-tts");
  assert.equal(cfg.tts?.model, "qwen3-tts-instruct-flash");
  assert.equal(cfg.tts?.voiceId, "Cherry");
  const redacted = redactPwaRuntimeConfig(cfg);
  assert.equal(redacted.tts.provider, "qwen-tts");
  assert.equal(redacted.tts.hasApiKey, true);

  const fakeWav = Buffer.concat([Buffer.from("RIFF0000WAVEfmt "), Buffer.alloc(96)]);
  const ttsRes = await testPwaTtsEndpoint(
    cfg.tts!,
    "（开心晃尾巴）主人回来啦！",
    (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/multimodal-generation/generation")) {
        const body = JSON.parse(String(init?.body || "{}")) as {
          model: string;
          input: { voice: string; instructions?: string };
        };
        assert.equal(body.model, "qwen3-tts-instruct-flash");
        assert.equal(body.input.voice, "Cherry");
        assert.ok(body.input.instructions && body.input.instructions.length > 0);
        return new Response(
          JSON.stringify({ output: { audio: { url: "https://oss.dashscope.test/out.wav" } } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      assert.equal(u, "https://oss.dashscope.test/out.wav");
      return new Response(fakeWav, { status: 200, headers: { "content-type": "audio/wav" } });
    }) as typeof fetch
  );
  assert.equal(ttsRes.ok, true);
  assert.equal(ttsRes.contentType, "audio/wav");

  const designRes = await createQwenCustomVoice(
    {
      apiKey: "sk-dashscope-fake-1234",
      mode: "design",
      displayName: "白洲月 · 融合版",
      voicePrompt: "清澈柔软的17岁少女音色",
      previewText: "主人回来啦！"
    },
    (async (url: string | URL | Request, init?: RequestInit) => {
      assert.ok(String(url).endsWith("/api/v1/services/audio/tts/customization"));
      const body = JSON.parse(String(init?.body || "{}")) as { model: string; input: { target_model: string } };
      assert.equal(body.model, "qwen-voice-design");
      assert.equal(body.input.target_model, "qwen3-tts-vd-2026-01-26");
      return new Response(
        JSON.stringify({
          output: {
            voice: "qwen3-tts-vd-2026-01-26-neko-001",
            preview_audio: { data: fakeWav.toString("base64") }
          }
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch
  );
  assert.equal(designRes.ok, true);
  assert.equal(designRes.voiceId, "qwen3-tts-vd-2026-01-26-neko-001");
  assert.equal(designRes.targetModel, "qwen3-tts-vd-2026-01-26");
  assert.ok(designRes.audioBase64);

  const cloneRes = await createQwenCustomVoice(
    {
      apiKey: "sk-dashscope-fake-1234",
      mode: "clone",
      displayName: "mornye_clip",
      audioBase64: fakeWav.toString("base64"),
      mimeType: "audio/wav"
    },
    (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || "{}")) as { model: string; input: { audio: { data: string } } };
      assert.equal(body.model, "qwen-voice-enrollment");
      assert.ok(body.input.audio.data.startsWith("data:audio/wav;base64,"));
      return new Response(
        JSON.stringify({ output: { voice: "qwen3-tts-vc-2026-01-22-mornye-001" } }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch
  );
  assert.equal(cloneRes.ok, true);
  assert.equal(cloneRes.targetModel, "qwen3-tts-vc-2026-01-22");

  const listRes = await listQwenCustomVoices(
    { apiKey: "sk-dashscope-fake-1234" },
    (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || "{}")) as { model: string };
      return new Response(
        JSON.stringify({
          output: {
            voice_list:
              body.model === "qwen-voice-design"
                ? [{ voice: "qwen-vd-1", preferred_name: "neko_vd", target_model: "qwen3-tts-vd-2026-01-26" }]
                : body.model === "qwen-voice-enrollment"
                  ? [{ voice: "qwen-vc-1", preferred_name: "neko_vc", target_model: "qwen3-tts-vc-2026-01-22" }]
                  : [{ voice_id: "qwen-audio-vd-1", prefix: "neko31", target_model: "qwen-audio-3.1-tts-flash" }]
          }
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch
  );
  assert.equal(listRes.ok, true);
  assert.equal(listRes.voices.length, 3);
  assert.equal(listRes.voices[0].kind, "design");
  assert.equal(listRes.voices[1].kind, "clone");
  assert.equal(listRes.voices[2].targetModel, "qwen-audio-3.1-tts-flash");

  // 404 cascade: qwen-voice-design 404 -> falls back to voice-enrollment (qwen-audio-3.1-tts-flash)
  const cascadeAttempts: string[] = [];
  const cascadeRes = await createQwenCustomVoice(
    {
      apiKey: "sk-dashscope-fake-1234",
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      mode: "design",
      displayName: "白洲月 · 3.1",
      voicePrompt: "清透少女声线"
    },
    (async (url: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(url), "https://dashscope.aliyuncs.com/api/v1/services/audio/tts/customization");
      const body = JSON.parse(String(init?.body || "{}")) as {
        model: string;
        input: { target_model: string; action: string; prefix?: string };
      };
      cascadeAttempts.push(`${body.model}:${body.input.target_model}`);
      if (body.model === "qwen-voice-design") {
        return new Response(
          JSON.stringify({ code: "InvalidParameter", message: "Model not exist." }),
          { status: 404, headers: { "content-type": "application/json" } }
        );
      }
      assert.equal(body.model, "voice-enrollment");
      assert.equal(body.input.action, "create_voice");
      assert.match(body.input.prefix || "", /^[a-zA-Z0-9]{1,10}$/);
      return new Response(
        JSON.stringify({
          output: {
            voice_id: "qwen-audio-3.1-tts-flash-vd-neko-001",
            preview_audio: { data: fakeWav.toString("base64") }
          }
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch
  );
  assert.equal(cascadeRes.ok, true);
  assert.equal(cascadeRes.targetModel, "qwen-audio-3.1-tts-flash");
  assert.equal(cascadeRes.voiceId, "qwen-audio-3.1-tts-flash-vd-neko-001");
  assert.deepEqual(cascadeAttempts, [
    "qwen-voice-design:qwen3-tts-vd-2026-01-26",
    "qwen-voice-design:qwen3-tts-vd",
    "voice-enrollment:qwen-audio-3.1-tts-flash"
  ]);

  // SpeechSynthesizer endpoint for qwen-audio-3.1-tts-flash with direct binary audio/mpeg
  const fakeMp3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(128, 0xaa)]);
  const synthRes = await testPwaTtsEndpoint(
    {
      provider: "qwen-tts",
      apiKey: "sk-dashscope-fake-1234",
      model: "qwen-audio-3.1-tts-flash",
      voiceId: "qwen-audio-3.1-tts-flash-vd-neko-001"
    },
    "主人回来啦！",
    (async (url: string | URL | Request) => {
      assert.equal(String(url), "https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer");
      return new Response(fakeMp3, { status: 200, headers: { "content-type": "audio/mpeg" } });
    }) as typeof fetch
  );
  assert.equal(synthRes.ok, true);
  assert.equal(synthRes.contentType, "audio/mpeg");
});

test("API Credential Vault profiles hydrate slots across domain switches, import existing keys, and live-fetch models", async () => {
  const base = createDefaultPwaRuntimeConfig();
  // Save 2 reusable profiles (Gemini + DashScope) and bind LLM + TTS via credentialId
  const cfg1 = buildUpdatedPwaRuntimeConfig(
    {
      apiProfiles: [
        {
          id: "cred-gem",
          name: "Google Gemini 官方",
          kind: "gemini",
          baseUrl: "https://generativelanguage.googleapis.com",
          apiKey: "AIza-fake-gemini-key-9999"
        },
        {
          id: "cred-qwen",
          name: "阿里云百炼 DashScope",
          kind: "dashscope",
          baseUrl: "https://dashscope.aliyuncs.com",
          apiKey: "sk-fake-dashscope-key-8888"
        }
      ],
      llm: {
        primary: {
          id: "primary",
          name: "主对话",
          credentialId: "cred-gem",
          model: "gemini-2.5-flash",
          enabled: true
        }
      },
      tts: {
        enabled: true,
        provider: "qwen-tts",
        credentialId: "cred-qwen",
        model: "qwen3-tts-instruct-flash",
        voiceId: "Cherry"
      }
    },
    base,
    { deviceId: "desktop-test", now: "2026-12-27T16:10:00.000Z" }
  );

  // LLM slot auto-resolved Gemini OpenAI-compat URL & hydrated key; TTS hydrated DashScope key!
  assert.equal(cfg1.llm.primary.baseUrl, "https://generativelanguage.googleapis.com/v1beta/openai");
  assert.equal(cfg1.llm.primary.apiKey, "AIza-fake-gemini-key-9999");
  assert.equal(cfg1.tts?.baseUrl, "https://dashscope.aliyuncs.com");
  assert.equal(cfg1.tts?.apiKey, "sk-fake-dashscope-key-8888");

  // Switching TTS from DashScope -> Gemini via credentialId requires ZERO re-entry of apiKey!
  const cfg2 = buildUpdatedPwaRuntimeConfig(
    {
      tts: {
        provider: "gemini-tts",
        credentialId: "cred-gem",
        model: "gemini-3.8-flash-tts",
        voiceId: "Leda"
      }
    },
    cfg1,
    { deviceId: "desktop-test", now: "2026-12-27T16:11:00.000Z" }
  );
  assert.equal(cfg2.tts?.baseUrl, "https://generativelanguage.googleapis.com");
  assert.equal(cfg2.tts?.apiKey, "AIza-fake-gemini-key-9999");
  // And DashScope key is STILL preserved in apiProfiles!
  assert.equal(cfg2.apiProfiles?.find((p) => p.id === "cred-qwen")?.apiKey, "sk-fake-dashscope-key-8888");

  // Redaction never exposes raw profile keys
  const redacted = redactPwaRuntimeConfig(cfg2);
  assert.equal(redacted.apiProfiles.length, 2);
  assert.equal(redacted.apiProfiles[0].hasApiKey, true);
  assert.equal(redacted.apiProfiles[0].apiKeyHint, "••••9999");
  assert.equal(JSON.stringify(redacted).includes("AIza-fake-gemini-key-9999"), false);
  assert.equal(JSON.stringify(redacted).includes("sk-fake-dashscope-key-8888"), false);

  // Zero-retype migration from legacy config without apiProfiles
  const legacyCfg = buildUpdatedPwaRuntimeConfig(
    {
      llm: {
        primary: {
          id: "primary",
          name: "DeepSeek 主力",
          baseUrl: "https://api.deepseek.com/v1",
          apiKey: "sk-ds-legacy-1111",
          model: "deepseek-chat",
          enabled: true
        }
      },
      tts: {
        enabled: true,
        provider: "qwen-tts",
        apiKey: "sk-qwen-legacy-2222",
        model: "qwen3-tts-instruct-flash",
        voiceId: "Cherry"
      }
    },
    createDefaultPwaRuntimeConfig(),
    { deviceId: "desktop-test", now: "2026-12-27T16:12:00.000Z" }
  );
  const migrated = importExistingApiProfilesFromConfig(legacyCfg, "2026-12-27T16:13:00.000Z");
  assert.equal(migrated.importedCount, 2);
  assert.equal(migrated.boundSlots, 2);
  assert.ok(migrated.config.llm.primary.credentialId);
  assert.ok(migrated.config.tts?.credentialId);

  // Live model discovery: Gemini /v1beta/models + DashScope /compatible-mode/v1/models + curated merge
  const gemModels = await fetchProviderModels(
    {
      kind: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com",
      apiKey: "AIza-fake-gemini-key-9999",
      purpose: "tts"
    },
    (async (url: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(url), "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200");
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("x-goog-api-key"), "AIza-fake-gemini-key-9999");
      return new Response(
        JSON.stringify({
          models: [
            { name: "models/gemini-3.8-flash-tts" },
            { name: "models/gemini-2.5-flash" }
          ]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch
  );
  assert.equal(gemModels.ok, true);
  assert.equal(gemModels.liveCount, 2);
  assert.equal(gemModels.models[0].id, "gemini-3.8-flash-tts");
  assert.equal(gemModels.models[0].group, "live");

  const qwenModels = await fetchProviderModels(
    {
      kind: "dashscope",
      baseUrl: "https://dashscope.aliyuncs.com",
      apiKey: "sk-fake-dashscope-key-8888",
      purpose: "tts"
    },
    (async (url: string | URL | Request) => {
      assert.equal(String(url), "https://dashscope.aliyuncs.com/compatible-mode/v1/models");
      return new Response(
        JSON.stringify({ data: [{ id: "qwen-plus" }, { id: "qwen3-tts-flash" }] }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch
  );
  assert.equal(qwenModels.ok, true);
  assert.equal(qwenModels.liveCount, 2);
  assert.ok(qwenModels.models.some((m) => m.id === "qwen3-tts-flash" && m.group === "live"));
  assert.ok(qwenModels.models.some((m) => m.id === "qwen3-tts-instruct-flash" && m.group === "preset"));
});

test("T19 encrypted policy round trip, redaction and UTC zero survive partial updates and Console serialization", () => {
  const initial = createDefaultPwaRuntimeConfig();
  assert.equal(initial.backgroundPolicy?.allowJournalContext, false);
  assert.equal(initial.backgroundPolicy?.allowGroupContext, false);
  const updated = buildUpdatedPwaRuntimeConfig({
    backgroundPolicy: { enabled: true, maxDailyCalls: 7, allowedEndpointIds: { proactive: ["primary"] } },
    webPush: { timezoneOffsetMinutes: 0 }
  }, initial, { deviceId: "test" });
  const key = crypto.randomBytes(32).toString("base64url");
  const envelope = encryptPwaRuntimeConfig(updated, key);
  assert.ok(!JSON.stringify(envelope).includes("proactive"));
  const decoded = decryptPwaRuntimeConfig(envelope, key);
  const view = redactPwaRuntimeConfig(buildUpdatedPwaRuntimeConfig({}, decoded, { deviceId: "test" }));
  assert.deepEqual(view.backgroundPolicy, updated.backgroundPolicy);
  assert.equal(view.webPush.timezoneOffsetMinutes, 0);
  assert.equal(view.webPush.privacyMode, "private");
  const ui = fs.readFileSync("sidecars/console/app.js", "utf8");
  assert.ok(ui.includes('Number($("pwaWebPushTimezone").value || "480")'));
  assert.ok(ui.includes("Number(draft.webPush.timezoneOffsetMinutes ?? 480)"));
});

test("T10 T11 T12 T13 multi-stage approval CAS claim, crash/sync recovery, staleness review, and ETag-cached index", async () => {
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-p1c-a-"));
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-p1c-b-"));
  const storeA = new VaultStore(dirA);
  const storeB = new VaultStore(dirB);
  const storage = new InMemoryObjectStorage();

  let getCount = 0;
  let headCount = 0;
  const origGet = storage.getObject.bind(storage);
  const origHead = storage.headObject.bind(storage);
  storage.getObject = async (key) => {
    getCount += 1;
    return origGet(key);
  };
  storage.headObject = async (key) => {
    headCount += 1;
    return origHead(key);
  };

  try {
    const pA = storeA.savePersona({
      id: "luna",
      name: "Luna",
      displayName: "白洲月",
      systemPrompt: "original-secret-system-prompt",
      anchorSummary: "旧锚点"
    });
    storeB.savePersona({
      id: "luna",
      name: "Luna",
      displayName: "白洲月",
      systemPrompt: "original-secret-system-prompt",
      anchorSummary: "旧锚点"
    });

    // T10: Two desktop instances race to approve the same pending request -> ONLY ONE claims & mutates!
    const reqT10: PwaApprovalRequest = {
      id: "req-01ARZ3NDEKTSV4RRFFQ69G5FB1",
      personaId: "luna",
      action: "persona.update",
      targetId: "luna",
      targetTitle: "白洲月",
      targetBaseVersion: pA.version,
      payload: { displayName: "白洲月·新版", systemPrompt: "super-secret-prompt-value" },
      payloadHash: computeApprovalPayloadHash({
        action: "persona.update",
        personaId: "luna",
        targetId: "luna",
        payload: { displayName: "白洲月·新版", systemPrompt: "super-secret-prompt-value" }
      }),
      status: "pending",
      requestedByDevice: "mobile-pwa",
      requestedAt: "2026-12-30T10:00:00.000Z"
    };
    await writePwaApproval(storage, reqT10);

    // Verify index.json contains NO sensitive prompt or payload body
    const idxRaw = (await origGet(PWA_APPROVAL_INDEX_KEY))?.body.toString("utf8") || "";
    assert.ok(idxRaw.includes(reqT10.id));
    assert.equal(idxRaw.includes("super-secret-prompt-value"), false);

    // Two concurrent desktops race: only one succeeds, the other gets 409 with zero local mutation
    // A second module instance has its own in-process lock table.
    const isolated = await import("../sync/pwa-config.js?independent" as string);
    const [resA, resB] = await Promise.allSettled([
      resolvePwaApprovalRequest({
        storage,
        requestId: reqT10.id,
        decision: "approved",
        deviceId: "desktop-A",
        store: storeA,
        sync: async () => replicate(storeA, storage)
      }),
      isolated.resolvePwaApprovalRequest({
        storage,
        requestId: reqT10.id,
        decision: "approved",
        deviceId: "desktop-B",
        store: storeB,
        sync: async () => replicate(storeB, storage)
      })
    ]);
    assert.equal([resA, resB].filter((r) => r.status === "fulfilled").length, 1);
    const failedRace = [resA, resB].find((r): r is PromiseRejectedResult => r.status === "rejected");
    assert.ok(failedRace && (failedRace.reason instanceof PwaConfigError || failedRace.reason instanceof isolated.PwaConfigError) && failedRace.reason.statusCode === 409);
    const mutatedCount =
      Number(storeA.getPersona("luna")?.displayName === "白洲月·新版") +
      Number(storeB.getPersona("luna")?.displayName === "白洲月·新版");
    assert.equal(mutatedCount, 1);

    // T11: Approve vs Cancel race — remote changes to cancelled before conditional claim -> ZERO local side effect!
    const memA = storeA.upsertMemory({
      personaId: "luna",
      layer: "journal",
      title: "待撤回测试",
      content: "不可被误归档"
    });
    const reqT11: PwaApprovalRequest = {
      id: "req-01ARZ3NDEKTSV4RRFFQ69G5FB2",
      personaId: "luna",
      action: "memory.archive",
      targetId: memA.id,
      targetTitle: memA.title,
      status: "pending",
      requestedByDevice: "mobile-pwa",
      requestedAt: "2026-12-30T10:01:00.000Z"
    };
    await writePwaApproval(storage, reqT11);
    const origPut = storage.putObject.bind(storage);
    let injectedCancel = false;
    storage.putObject = async (key, body, ct, cond) => {
      if (key.includes(reqT11.id) && !injectedCancel) {
        injectedCancel = true;
        await origPut(
          key,
          JSON.stringify({ ...reqT11, status: "cancelled", resolvedAt: "2026-12-30T10:01:01.000Z" }),
          "application/json"
        );
      }
      return origPut(key, body, ct, cond);
    };
    await assert.rejects(
      () =>
        resolvePwaApprovalRequest({
          storage,
          requestId: reqT11.id,
          decision: "approved",
          deviceId: "desktop-A",
          store: storeA,
          sync: async () => undefined
        }),
      (err: unknown) => err instanceof PwaConfigError && err.statusCode === 409
    );
    storage.putObject = origPut;
    assert.equal(storeA.getMemory(memA.id)?.archived, false, "cancelled race must never archive locally");

    // T12: Sync fails after local mutation -> enters sync_pending; index rebuild preserves operation_receipts;
    // retry completes sync WITHOUT duplicating local persona version bump!
    const beforeT12Ver = storeA.getPersona("luna")!.version;
    const reqT12: PwaApprovalRequest = {
      id: "req-01ARZ3NDEKTSV4RRFFQ69G5FB3",
      personaId: "luna",
      action: "persona.update",
      targetId: "luna",
      targetTitle: "白洲月",
      targetBaseVersion: beforeT12Ver,
      payload: { anchorSummary: "T12同步恢复锚点" },
      status: "pending",
      requestedByDevice: "mobile-pwa",
      requestedAt: "2026-12-30T10:02:00.000Z"
    };
    await writePwaApproval(storage, reqT12);

    await assert.rejects(
      () =>
        resolvePwaApprovalRequest({
          storage,
          requestId: reqT12.id,
          decision: "approved",
          deviceId: "desktop-A",
          store: storeA,
          sync: async () => {
            throw new Error("Simulated R2 network timeout");
          }
        }),
      (err: unknown) => err instanceof PwaConfigError && err.statusCode === 503 && err.message.includes("本地变更已生效")
    );
    assert.equal(storeA.getPersona("luna")!.version, beforeT12Ver + 1);
    assert.equal(storeA.getPersona("luna")!.anchorSummary, "T12同步恢复锚点");
    assert.equal((await readPwaApproval(storage, reqT12.id)).status, "sync_pending");

    // Rebuild index.sqlite -> durable operations.sqlite MUST survive untouched!
    storeA.rebuildProjection();
    assert.equal(storeA.operations.get(`approval:${reqT12.id}`)?.phase, "sync_pending");

    // Another desktop cannot steal a sync_pending approval owned by desktop-A
    await assert.rejects(
      () =>
        resolvePwaApprovalRequest({
          storage,
          requestId: reqT12.id,
          decision: "approved",
          deviceId: "desktop-B",
          store: storeB,
          sync: async () => undefined
        }),
      (err: unknown) => err instanceof PwaConfigError && err.statusCode === 409
    );

    // Retry on desktop-A finishes sync & marks approved WITHOUT bumping persona version again!
    const recovered = await resolvePwaApprovalRequest({
      storage,
      requestId: reqT12.id,
      decision: "approved",
      deviceId: "desktop-A",
      store: storeA,
      sync: async () => replicate(storeA, storage)
    });
    assert.equal(recovered.status, "approved");
    assert.equal(storeA.getPersona("luna")!.version, beforeT12Ver + 1, "recovery must not execute local mutation twice");
    assert.equal(storeA.operations.get(`approval:${reqT12.id}`)?.phase, "approved");

    // T13: Stale targetBaseVersion -> transitions to needs_review until explicitly allowed
    const reqT13: PwaApprovalRequest = {
      id: "req-01ARZ3NDEKTSV4RRFFQ69G5FB4",
      personaId: "luna",
      action: "persona.update",
      targetId: "luna",
      targetTitle: "白洲月",
      targetBaseVersion: 1,
      payload: { description: "过期基线修改" },
      status: "pending",
      requestedByDevice: "mobile-pwa",
      requestedAt: "2026-12-30T10:03:00.000Z"
    };
    await writePwaApproval(storage, reqT13);
    await assert.rejects(
      () =>
        resolvePwaApprovalRequest({
          storage,
          requestId: reqT13.id,
          decision: "approved",
          deviceId: "desktop-A",
          store: storeA,
          sync: async () => undefined
        }),
      (err: unknown) => err instanceof PwaConfigError && err.statusCode === 409
    );
    assert.equal((await readPwaApproval(storage, reqT13.id)).status, "needs_review");
    const approvedAfterReview = await resolvePwaApprovalRequest({
      storage,
      requestId: reqT13.id,
      decision: "approved",
      deviceId: "desktop-A",
      store: storeA,
      sync: async () => replicate(storeA, storage),
      reviewedTargetVersion: storeA.getPersona("luna")!.version
    });
    assert.equal(approvedAfterReview.status, "approved");

    // Update reqT11 in index just like real PWA cancelApproval does, then verify warm polling!
    await writePwaApproval(storage, await readPwaApproval(storage, reqT11.id));
    clearPwaApprovalCache(storage);
    const firstList = await listPwaApprovals(storage);
    assert.ok(firstList.length >= 4);
    getCount = 0;
    headCount = 0;
    const secondList = await listPwaApprovals(storage);
    assert.equal(secondList.length, firstList.length);
    assert.equal(headCount, 1, "unchanged poll uses 1 HEAD");
    assert.equal(getCount, 0, "unchanged poll performs 0 detail GETs");

    // External device adds 1 new approval -> index ETag changes -> listPwaApprovals GETs ONLY index.json + 1 new detail (never re-reading the 4 cached approvals!)
    const reqNew: PwaApprovalRequest = {
      id: "req-01ARZ3NDEKTSV4RRFFQ69G5FB5",
      personaId: "luna",
      action: "persona.update",
      targetId: "luna",
      targetTitle: "白洲月",
      payload: { tags: ["测试"] },
      status: "pending",
      requestedByDevice: "mobile-pwa",
      requestedAt: "2026-12-30T10:04:00.000Z"
    };
    const newPut = await origPut(
      pwaApprovalObjectKey(reqNew.id),
      JSON.stringify(reqNew, null, 2) + "\n",
      "application/json"
    );
    const prevIdx = JSON.parse((await origGet(PWA_APPROVAL_INDEX_KEY))!.body.toString("utf8"));
    prevIdx.revision += 1;
    prevIdx.updatedAt = "2026-12-30T10:04:01.000Z";
    prevIdx.entries.unshift({
      id: reqNew.id,
      personaId: reqNew.personaId,
      action: reqNew.action,
      targetId: reqNew.targetId,
      targetTitle: reqNew.targetTitle,
      status: reqNew.status,
      requestedAt: reqNew.requestedAt,
      updatedAt: reqNew.requestedAt,
      objectEtag: newPut.etag
    });
    prevIdx.pendingCount = prevIdx.entries.filter((e: { status: string }) => e.status === "pending").length;
    await origPut(PWA_APPROVAL_INDEX_KEY, JSON.stringify(prevIdx, null, 2) + "\n", "application/json");
    getCount = 0;
    headCount = 0;
    const thirdList = await listPwaApprovals(storage);
    assert.equal(thirdList.length, firstList.length + 1);
    assert.equal(headCount, 1);
    assert.equal(getCount, 2, "external new approval GETs only index.json + 1 new detail (0 unchanged historical GETs)");
  } finally {
    storeA.close();
    storeB.close();
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

test("Approval conflict, applying crash recovery and immutable receipt identity", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-recovery-"));
  const store = new VaultStore(dir);
  const storage = new InMemoryObjectStorage();
  try {
    const p = store.savePersona({ id: "luna", name: "Luna", systemPrompt: "one" });
    const req = makeApproval("persona.update", p.id, p.id, "Luna", {
      status: "applying", claimedByDevice: "desk", targetBaseVersion: p.version,
      payload: { systemPrompt: "two" }
    });
    await writePwaApproval(storage, req);
    const args = { storage, store, requestId: req.id, deviceId: "desk", decision: "approved" as const,
      sync: () => replicate(store, storage) };
    await assert.rejects(resolvePwaApprovalRequest({ ...args, deviceId: "other" }), { statusCode: 409 });
    await assert.rejects(resolvePwaApprovalRequest({ ...args, sync: async () => {
      await replicate(store, storage);
      return { conflicts: [{ personaId: p.id }] };
    }}), { statusCode: 409 });
    assert.equal((await readPwaApproval(storage, req.id)).status, "needs_review");
    const receipt = store.operations.get("approval:" + req.id)!;
    assert.equal(receipt.phase, "local_applied");
    for (const field of ["inputHash", "targetId", "personaId", "operationType"])
      assert.throws(() => store.operations.upsert({ ...receipt, [field]: "different" }));
    await assert.rejects(resolvePwaApprovalRequest({ ...args, reviewedTargetVersion: p.version }), { statusCode: 409 });
    assert.equal((await resolvePwaApprovalRequest({ ...args, reviewedTargetVersion: p.version + 1 })).status, "approved");
    assert.equal(store.getPersona(p.id)?.version, p.version + 1);
    const saved = store.savePersona({ id: p.id, name: "new", systemPrompt: "three" });
    assert.ok(saved.appliedOperationIds?.includes(receipt.operationId));
    const other = makeApproval("persona.update", p.id, p.id, "Luna", { payload: { name: "Fourth" } });
    await writePwaApproval(storage, other);
    await assert.rejects(resolvePwaApprovalRequest({ ...args, requestId: other.id,
      sync: async () => ({ conflicts: [] }) }), { statusCode: 409 });
    assert.equal((await readPwaApproval(storage, other.id)).status, "needs_review");
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Warm approval index survives external insert and failed index GET after detail write", async () => {
  const storage = new InMemoryObjectStorage();
  const a = makeApproval("persona.update", "luna", "luna", "A");
  const b = makeApproval("persona.update", "luna", "luna", "B");
  const c = makeApproval("persona.update", "luna", "luna", "C");
  await writePwaApproval(storage, a);
  await listPwaApprovals(storage);
  const external = Object.create(storage) as InMemoryObjectStorage;
  await writePwaApproval(external, b);
  await writePwaApproval(storage, { ...a, status: "rejected" });
  assert.ok((await listPwaApprovals(storage)).some(x => x.id === b.id));
  const get = storage.getObject.bind(storage);
  storage.getObject = async key => {
    if (key === PWA_APPROVAL_INDEX_KEY) throw new Error("index offline");
    return get(key);
  };
  await writePwaApproval(storage, c);
  storage.getObject = get;
  assert.equal((await listPwaApprovals(storage)).length, 3);
});

test("Version changes while awaiting remote claim cannot be overwritten", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-claim-"));
  const store = new VaultStore(dir);
  const storage = new InMemoryObjectStorage();
  try {
    const card = store.savePersona({ id: "luna", name: "Luna", systemPrompt: "before" });
    const req = makeApproval("persona.update", card.id, card.id, "Luna", {
      payload: { systemPrompt: "mobile" }, targetBaseVersion: card.version
    });
    await writePwaApproval(storage, req);
    const put = storage.putObject.bind(storage);
    storage.putObject = async (key, body, mime, conditions) => {
      if (key === pwaApprovalObjectKey(req.id) && JSON.parse(String(body)).status === "applying")
        store.savePersona({ id: card.id, name: "Luna", systemPrompt: "concurrent" });
      return put(key, body, mime, conditions);
    };
    await assert.rejects(resolvePwaApprovalRequest({ requestId: req.id, storage, store, deviceId: "desk",
      decision: "approved", sync: async () => assert.fail("must not sync") }), { statusCode: 409 });
    assert.equal(store.getPersona("luna")!.systemPrompt, "concurrent");
    assert.equal((await readPwaApproval(storage, req.id)).status, "needs_review");
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test("v0.5 role drafts survive encryption, public projection and a legacy client update", () => {
  const base = createDefaultPwaRuntimeConfig();
  const options = { deviceId: "test" };
  const first = buildUpdatedPwaRuntimeConfig({
    expression: { stickerProbability: 33, personas: {
      a: { stickerProbability: 0, voiceAutoMode: "manual", proactiveEnabled: false },
      b: { voiceAutoProbability: 150, quietHoursStart: "25:77", proactiveDailyCap: 1 }
    }},
    tts: { personaVoices: { a: { voiceId: "Kore" } } }
  }, base, options);
  const restored = decryptPwaRuntimeConfig(encryptPwaRuntimeConfig(first, "fixture-key"), "fixture-key");
  const legacy = buildUpdatedPwaRuntimeConfig({ expression: { stickerProbability: 60 } }, restored, options);
  const pub = redactPwaRuntimeConfig(legacy);
  assert.deepEqual(pub.expression.personas, {
    a: { stickerProbability: 0, voiceAutoMode: "manual", proactiveEnabled: false },
    b: { voiceAutoProbability: 100, proactiveDailyCap: 1 }
  });
  assert.equal(pub.tts?.personaVoices?.a.voiceId, "Kore");
  assert.equal(pub.expression.stickerProbability, 60);
  const cleared = buildUpdatedPwaRuntimeConfig({ expression: { personas: {} } }, legacy, options);
  assert.deepEqual(cleared.expression?.personas, {});
  assert.equal(cleared.tts?.personaVoices?.a.voiceId, "Kore");
});

test("v0.5.1 defaults stageDirectionLevel to none, preserves explicit balanced, and round-trips chatSystemPrompt & expression v2", async () => {
  const base = createDefaultPwaRuntimeConfig();
  assert.equal(base.expression?.stageDirectionLevel, "none");
  assert.equal(base.expression?.replyCadence, "burst");
  assert.equal(base.expression?.replyLength, "medium");
  assert.equal(base.expression?.emojiPolicy, "minimal");

  const updated = buildUpdatedPwaRuntimeConfig(
    {
      expression: {
        stageDirectionLevel: "balanced",
        replyCadence: "single",
        replyLength: "short",
        emojiPolicy: "ban",
        personas: {
          baizhouyue: {
            stageDirectionLevel: "none",
            replyCadence: "burst",
            replyLength: "medium",
            emojiPolicy: "minimal"
          },
          shirakimio: {
            stageDirectionLevel: "concise",
            replyCadence: "burst",
            replyLength: "short",
            emojiPolicy: "ban"
          }
        }
      }
    },
    base,
    { deviceId: "desktop-v051" }
  );
  const restored = decryptPwaRuntimeConfig(encryptPwaRuntimeConfig(updated, "v051-key"), "v051-key");
  const redacted = redactPwaRuntimeConfig(restored);
  assert.equal(redacted.expression.stageDirectionLevel, "balanced");
  assert.equal(redacted.expression.replyCadence, "single");
  assert.equal(redacted.expression.replyLength, "short");
  assert.equal(redacted.expression.emojiPolicy, "ban");
  assert.deepEqual(redacted.expression.personas?.baizhouyue, {
    stageDirectionLevel: "none",
    replyCadence: "burst",
    replyLength: "medium",
    emojiPolicy: "minimal"
  });
  assert.deepEqual(redacted.expression.personas?.shirakimio, {
    stageDirectionLevel: "concise",
    replyCadence: "burst",
    replyLength: "short",
    emojiPolicy: "ban"
  });

  // PersonaCard.chatSystemPrompt survives save, avatar change, approval update, and explicit clear.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-v051-persona-"));
  const store = new VaultStore(dir);
  const storage = new InMemoryObjectStorage();
  try {
    const saved = store.savePersona({
      id: "mio",
      name: "白栖澪",
      systemPrompt: "完整桌面与工作人设",
      chatSystemPrompt: "精简手机陪伴人设"
    });
    assert.equal(saved.chatSystemPrompt, "精简手机陪伴人设");

    const afterAvatar = store.setPersonaAvatar("mio", "ast-avatar-1");
    assert.equal(afterAvatar.chatSystemPrompt, "精简手机陪伴人设");

    const req = makeApproval("persona.update", "mio", "mio", "白栖澪", {
      payload: { chatSystemPrompt: "审批更新后的手机精简人设" },
      targetBaseVersion: afterAvatar.version
    });
    await writePwaApproval(storage, req);
    await resolvePwaApprovalRequest({
      requestId: req.id,
      storage,
      store,
      deviceId: "desktop-v051",
      decision: "approved",
      sync: async () => replicate(store, storage)
    });
    assert.equal(store.getPersona("mio")?.chatSystemPrompt, "审批更新后的手机精简人设");

    const clearedPrompt = store.savePersona({
      id: "mio",
      name: "白栖澪",
      systemPrompt: "完整桌面与工作人设",
      chatSystemPrompt: ""
    });
    assert.equal(clearedPrompt.chatSystemPrompt, undefined);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
