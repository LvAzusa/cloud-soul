import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { decodePairingCode, encodePairingCode } from "../storage/config.js";
import { VaultStore } from "../storage/vault-store.js";
import type { ObjectStorageAdapter, RemoteObjectData, RemoteObjectSummary } from "../sync/object-storage.js";
import {
  PWA_APPROVALS_PREFIX,
  PWA_CONFIG_REL_KEY,
  PwaConfigError,
  buildUpdatedPwaRuntimeConfig,
  createDefaultPwaRuntimeConfig,
  createPwaApprovalId,
  decryptPwaRuntimeConfig,
  encryptPwaRuntimeConfig,
  generatePwaPasswordSalt,
  hashPwaPassword,
  listPwaApprovals,
  pwaApprovalObjectKey,
  redactPwaRuntimeConfig,
  resolvePwaApprovalRequest,
  testPwaLlmEndpoint,
  verifyPwaPassword,
  writePwaApproval,
  type PwaApprovalAction,
  type PwaApprovalRequest,
  type PwaEncryptedConfigEnvelope,
  type PwaRuntimeConfig
} from "../sync/pwa-config.js";
import { sha256Buffer } from "../utils/id.js";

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

  async putObject(relKey: string, body: Buffer | string, contentType?: string) {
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
      sync: async () => undefined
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
      sync: async () => undefined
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
      sync: async () => undefined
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
