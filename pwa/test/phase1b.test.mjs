/**
 * Phase 1B verification suite.
 *
 * Run with: npm test (Node >= 22.18 / 24 — uses native TypeScript type stripping to import
 * the Worker TypeScript modules directly, plus Node's native WebCrypto + node:crypto).
 */
import test from "node:test";
import vm from "node:vm";
import fs from "node:fs";
import { deleteSession, applySessionRollingSummary, patchPersonaOverviewSocialCount,
  patchPersonaOverviewDailyStatus } from "../src/vault.ts";
import { buildPushPayload } from "../../src/types.ts";
import { backgroundEndpoints, reserveBackgroundCall } from "../src/background-policy.ts";
import {
  resolveAutoMemoryPermission,
  casWriteObject,
  saveSocialGraph,
  readSocialGraph,
  appendSessionMessages,
  mutateSession,
  createApproval,
  cancelApproval,
  listApprovals
} from "../src/vault.ts";
import { broadcastWebPush, upsertPushSubscription, removePushSubscription } from "../src/push.ts";
import {
  BubbleSplitFilter,
  EmojiStripFilter,
  MAX_BURST_BUBBLES,
  buildPersonaSystemPrompt,
  generateProactivePushMessage,
  postChatCompletionWithFallback,
  stickerChanceForTurn,
  stripHistoricalStageDirections,
  stripSystemEmojis
} from "../src/chat.ts";
import assert from "node:assert/strict";
import crypto from "node:crypto";

import {
  clearRuntimeConfigCache,
  createDefaultPwaRetryPolicy,
  decryptRuntimeConfigEnvelope,
  loadRuntimeConfig,
  normalizePwaRuntimeConfig,
  resolveExpressionConfig,
  resolvePersonaTtsConfig,
  summarizeVoiceCapabilities
} from "../src/config.ts";
import {
  buildGroupMemberSystemPrompt,
  evolveGroupSocialGraphs, summarizeSocialLinksForPersona, applySocialProposals,
  extractMentionedMemberIds,
  pickGroupSpeakerTurns,
  pickGroupSpeakers,
  streamGroupChat,
  toGroupMemberDescriptor
} from "../src/group-chat.ts";
import {
  personaDirectoryKey,
  readPersonaDirectory,
  readPersonaOverview,
  rebuildPersonaOverview
} from "../src/projections.ts";
import {
  formatDateAtOffset,
  personaOverviewKey,
  saveDailyStatus
} from "../src/vault.ts";
import {
  loadRecentGroupDigestsForPersona, createGroup, updateGroup, loadGroupSession, deleteGroup,
  appendGroupMessages, applyGroupRollingSummary, markGroupSocialAnalyzed, planGroupAnalysis
} from "../src/groups.ts";
import {
  buildLocalDirectedSpeech,
  directSpeechWithLlm,
  sanitizeTextForTts,
  synthesizeSpeechWithFailover,
  transcribeAudioWithLlm,
  wrapPcm16ToWav
} from "../src/voice.ts";
import {
  base64UrlToBytes,
  buildVapidAuthHeader,
  bytesToBase64Url,
  encryptWebPushPayload,
  evaluateProactivePushGate,
  isWithinQuietHours,
  listPushSubscriptions,
  readPushDeliveryState
} from "../src/push.ts";
import { runProactivePushCron } from "../src/worker.ts";
import {
  createSessionCookie,
  hashPwaPassword,
  isRequestAuthenticated,
  verifyPassword,
  verifyPwaPasswordHash,
  verifySessionToken
} from "../src/auth.ts";
import {
  buildExpressionStyleSection,
  buildHandoffFallback,
  buildStickerInstruction,
  extractStickerCatalog,
  generateRollingSummary,
  isStickerAsset,
  MemoryTagFilter,
  orderCandidateEndpoints,
  orderSummaryEndpoints,
  parseMemoryProposal,
  planRollingSummary,
  resetLlmRouterState,
  selectActiveContextWindow,
  StickerTagFilter,
  streamCompatibleChat,
  stripHistoricalImages,
  summarizeHandoffFromChat,
  summarizeMemory
} from "../src/chat.ts";
import {
  listSessions,
  loadPersonaVault,
  loadSession,
  readDailyStatus,
  readGalleryConfig,
  readHandoff,
  readOutfit,
  saveMemory,
  saveSession,
  sniffRasterImageMime,
  uploadAsset
} from "../src/vault.ts";
import worker from "../src/worker.ts";

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const MASTER_KEY = "phase1b-test-master-key";
const CONFIG_KEY = "cloud-soul/pwa/runtime-config.enc.json";

class FakeBucket {
  constructor() {
    this.objects = new Map();
    this.versionSeq = 0;
  }

  _nextEtag(key) {
    this.versionSeq += 1;
    return `etag-${key.length}-${this.versionSeq}`;
  }

  seed(key, value, contentType) {
    let bytes;
    if (typeof value === "string") bytes = encoder.encode(value);
    else if (value instanceof Uint8Array) bytes = value.slice();
    else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value.slice(0));
    else throw new Error("FakeBucket.seed expects string / Uint8Array / ArrayBuffer");
    this.objects.set(key, { bytes, contentType, etag: this._nextEtag(key) });
  }

  text(key) {
    const entry = this.objects.get(key);
    return entry ? decoder.decode(entry.bytes) : "";
  }

  async get(key) {
    const entry = this.objects.get(key);
    if (!entry) return null;
    const bytes = entry.bytes.slice();
    return {
      key,
      etag: entry.etag,
      httpEtag: `"${entry.etag}"`,
      httpMetadata: entry.contentType ? { contentType: entry.contentType } : undefined,
      text: async () => decoder.decode(bytes),
      json: async () => JSON.parse(decoder.decode(bytes)),
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      body: new Blob([bytes]).stream()
    };
  }

  async head(key) {
    const entry = this.objects.get(key);
    if (!entry) return null;
    return { key, size: entry.bytes.byteLength, etag: entry.etag, httpEtag: `"${entry.etag}"` };
  }

  async put(key, value, options) {
    const existing = this.objects.get(key);
    const onlyIf = options?.onlyIf;
    if (onlyIf && typeof onlyIf === "object") {
      if (typeof onlyIf.etagMatches === "string") {
        if (!existing || existing.etag !== onlyIf.etagMatches) return null;
      }
      if (typeof onlyIf.etagDoesNotMatch === "string") {
        if (onlyIf.etagDoesNotMatch === "*" && existing) return null;
        if (existing && existing.etag === onlyIf.etagDoesNotMatch) return null;
      }
    }
    let bytes;
    if (typeof value === "string") bytes = encoder.encode(value);
    else if (value instanceof Uint8Array) bytes = value.slice();
    else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value.slice(0));
    else if (value && typeof value.arrayBuffer === "function") {
      bytes = new Uint8Array(await value.arrayBuffer());
    } else if (ArrayBuffer.isView(value)) {
      bytes = new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    } else {
      throw new Error("FakeBucket.put: unsupported value");
    }
    const etag = this._nextEtag(key);
    this.objects.set(key, {
      bytes,
      contentType: options?.httpMetadata?.contentType,
      etag
    });
    return { key, etag, httpEtag: `"${etag}"` };
  }

  async delete(key) {
    this.objects.delete(key);
  }

  async list({ prefix = "", cursor, limit = 1000 } = {}) {
    const keys = [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort();
    const start = cursor ? Number(cursor) : 0;
    const slice = keys.slice(start, start + limit);
    const next = start + limit;
    return {
      objects: slice.map((key) => {
        const entry = this.objects.get(key);
        return {
          key,
          size: entry.bytes.byteLength,
          etag: entry.etag,
          httpEtag: `"${entry.etag}"`
        };
      }),
      truncated: next < keys.length,
      cursor: next < keys.length ? String(next) : undefined
    };
  }
}

function nodeEncrypt(config, masterKey) {
  const salt = crypto.randomBytes(16).toString("base64url");
  const iv = crypto.randomBytes(12);
  const key = crypto
    .createHash("sha256")
    .update(`cloud-soul-pwa-config-v1:${masterKey.trim()}:${salt}`, "utf8")
    .digest();
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(config), "utf8")), cipher.final()]);
  const ct = Buffer.concat([ciphertext, cipher.getAuthTag()]).toString("base64url");
  return {
    v: 1,
    alg: "AES-256-GCM",
    kdf: "SHA-256",
    salt,
    iv: iv.toString("base64url"),
    ct,
    updatedAt: config.updatedAt,
    updatedByDevice: config.updatedByDevice
  };
}

function makePasswordAuth(password, authVersion = 1) {
  const passwordSalt = crypto.randomBytes(16).toString("base64url");
  const passwordHash = crypto
    .createHash("sha256")
    .update(`cloud-soul-pwa-pw-v1:${passwordSalt}:${String(password).trim()}`, "utf8")
    .digest("hex");
  return { enabled: true, passwordSalt, passwordHash, authVersion };
}

function makeConfig(overrides = {}) {
  const base = {
    backgroundPolicy: {
      enabled: true, allowJournalContext: false, allowGroupContext: true, maxDailyCalls: 50,
      allowedEndpointIds: Object.fromEntries(
        ["proactive", "daily_status", "rolling_summary", "group_director", "group_summary", "social_evolution"]
          .map((p) => [p, ["primary", "fallback-1", "summary-fast"]])
      )
    },
    schemaVersion: 1,
    pwaUrl: "https://cloud-soul-pwa.example.test",
    auth: { ...makePasswordAuth("phase1b-password", 7) },
    llm: {
      primary: {
        id: "primary",
        name: "主模型",
        baseUrl: "https://primary.test/v1",
        apiKey: "PRIMARY-SECRET-KEY-123",
        model: "primary-model",
        enabled: true
      },
      fallbacks: [
        {
          id: "fallback-1",
          name: "备用一号",
          baseUrl: "https://fallback.test/v1",
          apiKey: "FALLBACK-SECRET-KEY-456",
          model: "fallback-model",
          enabled: true
        }
      ],
      retryPolicy: {
        requestTimeoutMs: 1000,
        retryCount: 2,
        retryDelayMs: 1,
        backoffMultiplier: 1,
        retryStatusCodes: [429, 502, 503, 504],
        cooldownMs: 60000
      },
      allowClientModelSwitch: true
    },
    features: { allowAutoMemoryCard: true, allowImageUpload: true, allowHandoffWrite: true },
    updatedAt: "2026-12-24T02:00:00.000Z",
    updatedByDevice: "desktop-test"
  };
  return {
    ...base,
    ...overrides,
    auth: overrides.auth ? { ...base.auth, ...overrides.auth } : base.auth,
    llm: overrides.llm ? { ...base.llm, ...overrides.llm, retryPolicy: { ...base.llm.retryPolicy, ...(overrides.llm.retryPolicy || {}) } } : base.llm,
    features: overrides.features ? { ...base.features, ...overrides.features } : base.features
  };
}

function makeVault(overrides = {}) {
  const now = "2026-12-24T02:00:00.000Z";
  return {
    persona: {
      id: "luna",
      name: "Luna",
      displayName: "露娜",
      description: "一位温柔的旅伴",
      systemPrompt: "你是露娜，一位温柔而清醒的旅伴。",
      anchorSummary: "清晨相遇",
      autoMemory: { enabled: true, sensitivity: "balanced" },
      tags: ["测试"],
      relationship: {
        intimacy: 62,
        relationshipLabel: "朋友",
        mood: "平静",
        impression: "细心",
        updatedAt: now,
        updatedBy: "user"
      },
      version: 1,
      updatedAt: now,
      updatedByDevice: "desktop-test"
    },
    memories: [],
    assets: [],
    counts: {
      memories: 0,
      core: 0,
      topic: 0,
      journal: 0,
      assets: 0,
      eventFiles: 0,
      archivedMemories: 0,
      archivedAssets: 0
    },
    ...overrides
  };
}

function sseResponse(chunks, status = 200) {
  const body =
    chunks
      .map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)
      .join("") + "data: [DONE]\n\n";
  return new Response(body, {
    status,
    headers: { "content-type": "text/event-stream; charset=utf-8" }
  });
}

function parseSse(text) {
  const events = [];
  for (const block of text.split(/\n\n/)) {
    const dataLines = block
      .split(/\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim());
    for (const data of dataLines) {
      if (!data || data === "[DONE]") continue;
      try {
        events.push(JSON.parse(data));
      } catch {
        // ignore non-JSON frames
      }
    }
  }
  return events;
}

async function withMockFetch(handler, run) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    let parsedBody = null;
    if (typeof init?.body === "string") {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = null;
      }
    }
    const call = { url, init, body: parsedBody };
    calls.push(call);
    return handler(url, init, call);
  };
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function cookieTokenFromSetCookie(setCookie) {
  return decodeURIComponent(setCookie.split(";")[0].slice("cs_session=".length));
}

function cookieRequest(token) {
  return new Request("https://pwa.test/api/vault", {
    headers: { cookie: `cs_session=${encodeURIComponent(token)}` }
  });
}

function decodeTokenPayload(token) {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
}

function seedPersona(bucket, persona) {
  bucket.seed(
    `cloud-soul/personas/${persona.id}/profile.json`,
    JSON.stringify(persona)
  );
}

function makeWorkerEnv(bucket, overrides = {}) {
  return {
    ASSETS: { fetch: async () => new Response("static-asset") },
    VAULT_BUCKET: bucket,
    VAULT_PREFIX: "cloud-soul",
    PWA_DEVICE_ID: "mobile-pwa",
    PWA_CONFIG_KEY: MASTER_KEY,
    ...overrides
  };
}

async function callWorker(env, path, init = {}, ctx = undefined) {
  const res = await worker.fetch(new Request(`https://pwa.test${path}`, init), env, ctx);
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { res, text, body };
}

function jsonInit(method, body) {
  return {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  };
}

// ---------------------------------------------------------------------------
// 1. AES-256-GCM runtime config (Node encrypt → WebCrypto decrypt)
// ---------------------------------------------------------------------------

test("Node AES-256-GCM envelope decrypts via pwa/src/config.ts and rejects abuse", async () => {
  const config = makeConfig();
  const envelope = nodeEncrypt(config, "  phase1b-key-with-spaces  ");

  assert.equal(envelope.v, 1);
  assert.equal(envelope.alg, "AES-256-GCM");
  assert.equal(envelope.kdf, "SHA-256");
  assert.equal(Buffer.from(envelope.salt, "base64url").length, 16);
  assert.equal(Buffer.from(envelope.iv, "base64url").length, 12);

  const decrypted = await decryptRuntimeConfigEnvelope(envelope, "  phase1b-key-with-spaces  ");
  assert.deepEqual(decrypted, config);
  assert.equal(decrypted.llm.primary.apiKey, "PRIMARY-SECRET-KEY-123");

  await assert.rejects(
    () => decryptRuntimeConfigEnvelope(envelope, "wrong-master-key"),
    (err) => err.code === "CONFIG_DECRYPT_FAILED" && !String(err.message).includes("PRIMARY-SECRET")
  );

  const tampered = Buffer.from(envelope.ct, "base64url");
  tampered[0] ^= 0xff;
  await assert.rejects(
    () => decryptRuntimeConfigEnvelope({ ...envelope, ct: tampered.toString("base64url") }, "phase1b-key-with-spaces"),
    (err) => err.code === "CONFIG_DECRYPT_FAILED"
  );

  // Wrong salt length / malformed envelope is rejected before decryption.
  await assert.rejects(
    () => decryptRuntimeConfigEnvelope({ ...envelope, iv: "AAAA" }, "phase1b-key-with-spaces"),
    (err) => err.code === "CONFIG_SCHEMA_INVALID"
  );
});

test("runtime config loader caches 30s, force-refreshes, and env-falls back with configError", async () => {
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const env = {
    VAULT_BUCKET: bucket,
    VAULT_PREFIX: "cloud-soul",
    PWA_CONFIG_KEY: MASTER_KEY,
    APP_PASSWORD: "env-fallback-password",
    LLM_BASE_URL: "https://env-fallback.test/v1",
    LLM_API_KEY: "env-fallback-key",
    LLM_MODEL: "env-fallback-model"
  };

  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(makeConfig({ auth: { authVersion: 7 } }), MASTER_KEY)));
  const first = await loadRuntimeConfig(env);
  assert.equal(first.source, "r2");
  assert.equal(first.config.auth.authVersion, 7);

  // Without forceRefresh the isolate keeps serving the cached v7 config.
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(makeConfig({ auth: { authVersion: 8 } }), MASTER_KEY)));
  const cached = await loadRuntimeConfig(env);
  assert.equal(cached.config.auth.authVersion, 7);

  const refreshed = await loadRuntimeConfig(env, { forceRefresh: true });
  assert.equal(refreshed.config.auth.authVersion, 8);

  // PWA_CONFIG_KEY unset → env fallback, same retry policy defaults.
  const noKey = await loadRuntimeConfig({ ...env, PWA_CONFIG_KEY: undefined });
  assert.equal(noKey.source, "env");
  assert.equal(noKey.config.auth.authVersion, 1);
  assert.equal(noKey.config.auth.enabled, true);
  assert.equal(noKey.config.llm.primary.baseUrl, "https://env-fallback.test/v1");
  assert.equal(noKey.config.llm.primary.model, "env-fallback-model");
  assert.deepEqual(noKey.config.llm.retryPolicy, createDefaultPwaRetryPolicy());
  assert.equal(noKey.configError, undefined);

  // Missing R2 object with key set → env fallback without configError.
  clearRuntimeConfigCache();
  const missing = await loadRuntimeConfig({ ...env, VAULT_BUCKET: new FakeBucket() });
  assert.equal(missing.source, "env");
  assert.equal(missing.configError, undefined);
  assert.equal(missing.config.llm.primary.apiKey, "env-fallback-key");

  // Key set but decrypt fails → env fallback + secret-free configError.
  clearRuntimeConfigCache();
  const failed = await loadRuntimeConfig({ ...env, PWA_CONFIG_KEY: "wrong-master-key" });
  assert.equal(failed.source, "env");
  assert.ok(failed.configError);
  assert.equal(failed.configErrorCode, "CONFIG_DECRYPT_FAILED");
  assert.equal(failed.configError.includes("wrong-master-key"), false);
  assert.equal(failed.configError.includes("PRIMARY-SECRET"), false);
  assert.equal(failed.config.llm.primary.model, "env-fallback-model");
});

// ---------------------------------------------------------------------------
// 2. Salted password + authVersion session invalidation
// ---------------------------------------------------------------------------

test("salted password hash matches the desktop contract", async () => {
  const passwordSalt = crypto.randomBytes(16).toString("base64url");
  const password = "  Test-only password  ";
  const expected = crypto
    .createHash("sha256")
    .update(`cloud-soul-pwa-pw-v1:${passwordSalt}:${password.trim()}`, "utf8")
    .digest("hex");

  assert.equal(await hashPwaPassword(password, passwordSalt), expected);
  assert.equal(await verifyPwaPasswordHash("Test-only password", passwordSalt, expected), true);
  assert.equal(await verifyPwaPasswordHash("  Test-only password  ", passwordSalt, expected), true);
  assert.equal(await verifyPwaPasswordHash("wrong password", passwordSalt, expected), false);
});

test("authVersion mismatch invalidates old session cookies and a fresh login works", async () => {
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const v7 = makeConfig({ auth: { authVersion: 7 } });
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(v7, MASTER_KEY)));
  const env = { VAULT_BUCKET: bucket, VAULT_PREFIX: "cloud-soul", PWA_CONFIG_KEY: MASTER_KEY };

  const loginRequest = new Request("https://pwa.test/api/auth/login");
  assert.equal(await verifyPassword("phase1b-password", env), true);
  assert.equal(await verifyPassword("phase1b-wrong", env), false);

  const setCookie = await createSessionCookie(loginRequest, env);
  const token7 = cookieTokenFromSetCookie(setCookie);
  const payload = decodeTokenPayload(token7);
  assert.equal(payload.v, 7);
  assert.ok(payload.exp > Math.floor(Date.now() / 1000));
  assert.ok(setCookie.includes("HttpOnly"));
  assert.equal(await isRequestAuthenticated(cookieRequest(token7), env), true);
  assert.equal(await isRequestAuthenticated(new Request("https://pwa.test/api/vault"), env), false);

  // Desktop bumps authVersion (password change / "一键全员下线").
  const v8 = makeConfig({ auth: { authVersion: 8 } });
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(v8, MASTER_KEY)));

  // Simulate the cache having been refreshed to v8: the old v7 cookie triggers a forced
  // re-read of R2, still mismatches, and is rejected with 401 semantics.
  const refreshed = await loadRuntimeConfig(env, { forceRefresh: true });
  assert.equal(refreshed.config.auth.authVersion, 8);
  assert.equal(await isRequestAuthenticated(cookieRequest(token7), env), false);

  // A fresh login cookie carries v=8 and is accepted.
  const setCookie8 = await createSessionCookie(new Request("https://pwa.test/"), env);
  const token8 = cookieTokenFromSetCookie(setCookie8);
  assert.equal(decodeTokenPayload(token8).v, 8);
  assert.equal(await isRequestAuthenticated(cookieRequest(token8), env), true);

  // The revoked cookie stays invalid.
  assert.equal(await isRequestAuthenticated(cookieRequest(token7), env), false);

  // Env fallback password still works as before (authVersion = 1).
  clearRuntimeConfigCache();
  const envOnly = {
    APP_PASSWORD: "legacy-env-password",
    LLM_BASE_URL: "https://env.test/v1",
    LLM_API_KEY: "env-key",
    LLM_MODEL: "env-model"
  };
  assert.equal(await verifyPassword("legacy-env-password", envOnly), true);
  assert.equal(await verifyPassword("nope", envOnly), false);
  const envCookie = await createSessionCookie(new Request("https://pwa.test/"), envOnly);
  const envToken = cookieTokenFromSetCookie(envCookie);
  assert.equal(decodeTokenPayload(envToken).v, 1);
  assert.equal(await isRequestAuthenticated(cookieRequest(envToken), envOnly), true);
});

// ---------------------------------------------------------------------------
// 3. Retry / fallback router, SSE statuses, partial output, memory card filter
// ---------------------------------------------------------------------------

test("503 primary retries, falls back to 200 fallback, and emits SSE status events", async () => {
  resetLlmRouterState();
  const config = makeConfig();
  const vault = makeVault();

  await withMockFetch(
    (url) => {
      if (url.includes("primary.test")) {
        return new Response(JSON.stringify({ error: { message: "busy primary" } }), {
          status: 503,
          statusText: "Service Unavailable",
          headers: { "content-type": "application/json" }
        });
      }
      return sseResponse(["你好", "，备用模型"]);
    },
    async (calls) => {
      const res = await streamCompatibleChat(config, vault, {
        messages: [{ role: "user", content: "你好" }]
      });
      assert.equal(res.status, 200);
      assert.ok(res.headers.get("content-type").includes("text/event-stream"));

      const events = parseSse(await res.text());
      const retrying = events.filter((e) => e.type === "status" && e.stage === "retrying");
      assert.equal(retrying.length, 2);
      assert.deepEqual(retrying.map((e) => e.attempt), [1, 2]);
      assert.ok(retrying.every((e) => e.maxAttempts === 3));
      assert.ok(retrying.every((e) => e.waitMs === 1));
      assert.ok(retrying.every((e) => e.endpointId === "primary"));
      assert.ok(retrying.every((e) => e.endpointName === "主模型"));
      assert.ok(retrying.every((e) => e.model === "primary-model"));
      assert.ok(retrying[0].reason.includes("503"));

      const fallback = events.find((e) => e.type === "status" && e.stage === "fallback");
      assert.ok(fallback);
      assert.equal(fallback.fromEndpoint, "primary");
      assert.equal(fallback.toEndpoint, "fallback-1");
      assert.equal(fallback.model, "fallback-model");
      assert.ok(fallback.reason.includes("503"));

      const connected = events.find((e) => e.type === "status" && e.stage === "connected");
      assert.ok(connected);
      assert.equal(connected.endpointId, "fallback-1");
      assert.equal(connected.endpointName, "备用一号");
      assert.equal(connected.model, "fallback-model");

      const text = events.filter((e) => e.type === "delta").map((e) => e.content).join("");
      assert.equal(text, "你好，备用模型");
      const done = events.find((e) => e.type === "done");
      assert.ok(done);
      assert.equal(done.model, "fallback-model");
      assert.equal(events.some((e) => e.type === "error"), false);

      // 3 attempts on primary + 1 successful attempt on the fallback.
      assert.equal(calls.length, 4);
      assert.ok(calls.slice(0, 3).every((c) => c.url === "https://primary.test/v1/chat/completions"));
      assert.equal(calls[3].url, "https://fallback.test/v1/chat/completions");
      assert.equal(calls[3].body.model, "fallback-model");
      assert.equal(calls[3].body.stream, true);
      assert.equal(calls[3].init.headers.authorization, "Bearer FALLBACK-SECRET-KEY-456");
    }
  );

  // After exhausting retries the primary is cooling down; the fallback is ordered first.
  const order = orderCandidateEndpoints(config);
  assert.equal(order[0].id, "fallback-1");
  assert.equal(order[1].id, "primary");

  // allowClientModelSwitch=false ignores endpointId (primary stays first when healthy).
  resetLlmRouterState();
  const noSwitch = makeConfig({
    llm: { ...makeConfig().llm, allowClientModelSwitch: false }
  });
  assert.equal(orderCandidateEndpoints(noSwitch, "fallback-1")[0].id, "primary");
  assert.equal(orderCandidateEndpoints(noSwitch, "unknown")[0].id, "primary");
  // allowClientModelSwitch=true honors a valid enabled endpointId.
  assert.equal(orderCandidateEndpoints(config, "fallback-1")[0].id, "fallback-1");
  assert.equal(orderCandidateEndpoints(config, "does-not-exist")[0].id, "primary"); // unknown id ignored
});

test("partial output protection: emits partial_error and stops retrying after a delta", async () => {
  resetLlmRouterState();
  const config = makeConfig();
  const vault = makeVault();

  await withMockFetch(
    () => {
      let pullCount = 0;
      const stream = new ReadableStream({
        pull(controller) {
          pullCount += 1;
          if (pullCount === 1) {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ choices: [{ delta: { content: "已经被看到的部分" } }] })}\n\n`
              )
            );
          } else {
            controller.error(new Error("socket reset"));
          }
        }
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" }
      });
    },
    async (calls) => {
      const res = await streamCompatibleChat(config, vault, {
        messages: [{ role: "user", content: "写点东西" }]
      });
      const events = parseSse(await res.text());
      assert.equal(calls.length, 1, "must not retry another endpoint after visible deltas");
      const partial = events.find((e) => e.type === "partial_error");
      assert.ok(partial);
      assert.equal(partial.endpointId, "primary");
      assert.equal(partial.endpointName, "主模型");
      assert.equal(partial.model, "primary-model");
      assert.ok(typeof partial.error === "string" && partial.error.length > 0);
      assert.equal(
        events.filter((e) => e.type === "delta").map((e) => e.content).join(""),
        "已经被看到的部分"
      );
      assert.equal(events.some((e) => e.type === "done"), false);
      assert.equal(
        events.some((e) => e.type === "status" && (e.stage === "retrying" || e.stage === "fallback")),
        false
      );
    }
  );
});

test("auto-memory tags are stripped across streamed chunks and emitted as a proposal", async () => {
  resetLlmRouterState();
  const config = makeConfig();
  const vault = makeVault();
  const proposal = {
    title: "2026-12-24 10:00 午后散步",
    mood: "放松",
    tags: ["散步", "阳光"],
    importance: 5,
    content: "午后一起沿着河堤散步，风很轻。"
  };

  await withMockFetch(
    () =>
      sseResponse([
        "今天真不错。\n<cloud_soul_mem",
        `ory>${JSON.stringify(proposal)}</cloud_soul_`,
        "memory>"
      ]),
    async () => {
      const res = await streamCompatibleChat(config, vault, {
        messages: [{ role: "user", content: "我们散散步吧" }]
      });
      const events = parseSse(await res.text());
      const text = events.filter((e) => e.type === "delta").map((e) => e.content).join("");
      assert.equal(text.includes("cloud_soul_memory"), false);
      assert.equal(text.trim(), "今天真不错。");
      const memoryEvent = events.find((e) => e.type === "memory_proposal");
      assert.ok(memoryEvent);
      assert.deepEqual(memoryEvent.proposal, proposal);
      assert.ok(events.find((e) => e.type === "status" && e.stage === "connected"));
      assert.ok(events.find((e) => e.type === "done"));
    }
  );

  // autoMemoryEnabled=false disables the prompt + proposal protocol.
  resetLlmRouterState();
  await withMockFetch(
    () => sseResponse(["普通回复"]),
    async (calls) => {
      const res = await streamCompatibleChat(config, vault, {
        messages: [{ role: "user", content: "hi" }],
        autoMemoryEnabled: false
      });
      await res.text();
      assert.equal(calls[0].body.messages[0].content.includes("<cloud_soul_memory>"), false);
    }
  );

  // The feature flag gates it too.
  resetLlmRouterState();
  const noAuto = makeConfig({ features: { allowAutoMemoryCard: false } });
  await withMockFetch(
    () => sseResponse(["普通回复"]),
    async (calls) => {
      const res = await streamCompatibleChat(noAuto, vault, {
        messages: [{ role: "user", content: "hi" }]
      });
      await res.text();
      assert.equal(calls[0].body.messages[0].content.includes("<cloud_soul_memory>"), false);
    }
  );

  // Unit-level filter checks (boundary prefixes, unclosed blocks never leak).
  const filter = new MemoryTagFilter();
  assert.equal(filter.feed("A<cloud_soul_mem"), "A");
  assert.equal(filter.feed("ory>{\"title\":\"t\",\"content\":\"c\"}</cloud_soul_"), "");
  assert.equal(filter.feed("memory>B"), "B");
  assert.deepEqual(filter.takeProposals().map((p) => p.content), ["c"]);
  assert.equal(filter.flush(), "");

  const dangling = new MemoryTagFilter();
  assert.equal(dangling.feed("hello <cloud_soul_memory>{\"title\":\"x\""), "hello ");
  assert.equal(dangling.flush(), "");
  assert.equal(parseMemoryProposal("not json"), null);
});

test("vision images map to OpenAI-compatible content parts and invalid images are rejected", async () => {
  resetLlmRouterState();
  const config = makeConfig();
  const vault = makeVault();
  const dataUrl = `data:image/png;base64,${Buffer.from([137, 80, 78, 71, 1, 2, 3, 4]).toString("base64")}`;

  await withMockFetch(
    () => sseResponse(["看到了"]),
    async (calls) => {
      const res = await streamCompatibleChat(config, vault, {
        messages: [{ role: "user", content: "看看这张图", images: [{ dataUrl }] }]
      });
      assert.equal(res.status, 200);
      await res.text();
      const sent = calls[0].body.messages;
      assert.equal(sent[0].role, "system");
      assert.equal(sent[1].role, "user");
      assert.ok(Array.isArray(sent[1].content));
      assert.deepEqual(sent[1].content[0], { type: "text", text: "看看这张图" });
      assert.deepEqual(sent[1].content[1], { type: "image_url", image_url: { url: dataUrl } });
    }
  );

  const bad = await streamCompatibleChat(config, vault, {
    messages: [
      { role: "user", content: "x", images: [{ dataUrl: "data:text/html;base64,PHNjcmlwdD4=" }] }
    ]
  });
  assert.equal(bad.status, 400);
  const badBody = await bad.json();
  assert.equal(badBody.ok, false);

  const tooMany = await streamCompatibleChat(config, vault, {
    messages: [{ role: "user", content: "x", images: Array.from({ length: 5 }, () => ({ dataUrl })) }]
  });
  assert.equal(tooMany.status, 400);
});

test("summarize-memory uses the resilient non-streaming router and always returns a journal proposal", async () => {
  resetLlmRouterState();
  const config = makeConfig();
  const vault = makeVault();
  const proposal = {
    title: "2026-12-24 10:30 河堤散步",
    mood: "开心",
    importance: 4,
    tags: ["散步"],
    content: "我们一起在河堤散步，聊了很多。"
  };

  await withMockFetch(
    (url) => {
      if (url.includes("primary.test")) {
        return new Response("busy", { status: 503 });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(proposal) } }] }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    },
    async (calls) => {
      const result = await summarizeMemory(config, vault, {
        messages: [
          { role: "user", content: "今天去河堤散步吧" },
          { role: "assistant", content: "好呀，风很舒服。" }
        ],
        localTime: "2026-12-24 10:30"
      });
      assert.equal(result.proposal.layer, "journal");
      assert.equal(result.proposal.title, proposal.title);
      assert.equal(result.proposal.importance, 4);
      assert.deepEqual(result.proposal.tags, ["散步"]);
      assert.equal(result.endpointId, "fallback-1");
      assert.equal(calls.at(-1).body.stream, false);
      assert.ok(calls.length >= 2);
    }
  );
});

// ---------------------------------------------------------------------------
// 4. Worker integration: vault CRUD, asset upload, handoff, approvals, redaction
// ---------------------------------------------------------------------------

test("worker: vault, memory edit, asset upload/dedupe, handoff, approvals, and strict redaction", async () => {
  clearRuntimeConfigCache();
  resetLlmRouterState();
  const bucket = new FakeBucket();
  const config = makeConfig({
    auth: { enabled: false, authVersion: 1, passwordSalt: undefined, passwordHash: undefined },
    features: { allowAutoMemoryCard: true, allowImageUpload: true, allowHandoffWrite: true }
  });
  // Strip undefined keys left by spread above.
  config.auth = { enabled: false, authVersion: 1 };
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  const persona = makeVault().persona;
  seedPersona(bucket, persona);
  const env = makeWorkerEnv(bucket);

  // --- health is public and strictly redacted ---
  const health = await callWorker(env, "/api/health");
  assert.equal(health.res.status, 200);
  assert.equal(health.body.configSource, "r2");
  assert.equal(health.body.authEnabled, false);
  assert.equal(health.body.endpoints.length, 2);
  assert.deepEqual(Object.keys(health.body.endpoints[0]).sort(), [
    "enabled",
    "id",
    "isPrimary",
    "model",
    "name"
  ]);
  for (const forbidden of [
    "PRIMARY-SECRET-KEY-123",
    "FALLBACK-SECRET-KEY-456",
    "phase1b-test-master-key",
    "phase1b-password",
    "primary.test",
    "fallback.test",
    "passwordHash",
    "passwordSalt",
    "apiKey",
    "baseUrl"
  ]) {
    assert.equal(health.text.includes(forbidden), false, `health leaked ${forbidden}`);
  }

  // --- vault shape ---
  const vault0 = await callWorker(env, "/api/vault?personaId=luna&includeArchived=1");
  assert.equal(vault0.res.status, 200);
  const v0 = vault0.body.vault;
  assert.equal(v0.persona.id, "luna");
  assert.deepEqual(v0.memories, []);
  assert.deepEqual(v0.assets, []);
  assert.equal(v0.handoff, null);
  assert.deepEqual(v0.approvals, []);
  assert.equal(v0.endpoints.length, 2);
  assert.equal(v0.features.allowImageUpload, true);
  assert.equal(v0.counts.approvalsPending, 0);
  assert.equal(vault0.text.includes("PRIMARY-SECRET-KEY-123"), false);
  assert.equal(vault0.text.includes("primary.test"), false);
  assert.equal(vault0.text.includes("passwordHash"), false);

  // --- create memory ---
  const createRes = await callWorker(env, "/api/memories", {
    ...jsonInit("POST", {
      personaId: "luna",
      layer: "journal",
      title: "2026-12-24 10:00 初次手记",
      content: "手机端写下的第一条云端记忆。",
      tags: ["手机端", "日常"],
      mood: "开心",
      importance: 4
    })
  });
  assert.equal(createRes.res.status, 201);
  assert.equal(createRes.body.created, true);
  const mem = createRes.body.memory;
  assert.ok(mem.id);
  assert.equal(mem.archived, false);
  assert.equal(mem.createdAt, mem.updatedAt);

  // --- mobile asset upload (multipart) with dedupe ---
  // Real JPEG (SOI + APP0/JFIF) header bytes so magic-byte sniffing recognizes image/jpeg.
  const bytes = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
    0x00, 0x01, 0x00, 0x01, 0x00, 0x00
  ]);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  // Real RIFF/WEBP header bytes for the generated thumbnail.
  const thumbBytes = Buffer.from([
    0x52, 0x49, 0x46, 0x46, 0x14, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50,
    0x38, 0x20, 0x00, 0x00, 0x00, 0x00
  ]);
  const form = new FormData();
  form.append("file", new File([bytes], "beach.jpg", { type: "image/jpeg" }));
  form.append("thumb", new File([thumbBytes], "beach-thumb.webp", { type: "image/webp" }));
  form.append("personaId", "luna");
  form.append("summary", "海边的下午");
  form.append("tags", "旅行, 海边");
  form.append("filename", "beach.jpg");
  const upload = await callWorker(env, "/api/assets", { method: "POST", body: form });
  assert.equal(upload.res.status, 201, upload.text);
  assert.equal(upload.body.created, true);
  assert.equal(upload.body.deduped, false);
  const asset = upload.body.asset;
  assert.equal(asset.sha256, sha256);
  assert.equal(asset.mimeType, "image/jpeg");
  assert.equal(asset.size, bytes.length);
  assert.equal(asset.summary, "海边的下午");
  assert.deepEqual(asset.tags, ["旅行", "海边"]);
  assert.equal(asset.archived, false);

  const shard = sha256.slice(0, 2);
  const blobKey = `cloud-soul/personas/luna/blobs/${shard}/${sha256}`;
  const thumbKey = `cloud-soul/personas/luna/thumbs/${shard}/${sha256}.webp`;
  assert.ok(bucket.objects.has(blobKey), "blob written to CAS key");
  assert.ok(bucket.objects.has(thumbKey), "webp thumb written");
  assert.equal(decoder.decode(bucket.objects.get(thumbKey).bytes), thumbBytes.toString());
  const month = new Date().toISOString().slice(0, 7);
  const eventKey = `cloud-soul/personas/luna/events/mobile-pwa/${month}.jsonl`;
  const eventCountAfterUpload = bucket.text(eventKey).trim().split("\n").length;
  assert.ok(bucket.text(eventKey).includes('"op":"asset.register"'));

  // Same image again → deduped, no extra event line.
  const form2 = new FormData();
  form2.append("file", new File([bytes], "beach-copy.jpg", { type: "image/jpeg" }));
  form2.append("personaId", "luna");
  form2.append("summary", "重复上传");
  const upload2 = await callWorker(env, "/api/assets", { method: "POST", body: form2 });
  assert.equal(upload2.res.status, 200, upload2.text);
  assert.equal(upload2.body.deduped, true);
  assert.equal(upload2.body.asset.id, asset.id);
  assert.equal(bucket.text(eventKey).trim().split("\n").length, eventCountAfterUpload);

  // --- PATCH asset: edit summary/tags, reject archive ---
  const patchRes = await callWorker(env, `/api/assets/${asset.id}?personaId=luna`, {
    ...jsonInit("PATCH", { summary: "傍晚的海边", tags: ["海边", "夕阳"] })
  });
  assert.equal(patchRes.res.status, 200, patchRes.text);
  assert.equal(patchRes.body.asset.summary, "傍晚的海边");
  assert.deepEqual(patchRes.body.asset.tags, ["海边", "夕阳"]);

  const patchArchive = await callWorker(env, `/api/assets/${asset.id}?personaId=luna`, {
    ...jsonInit("PATCH", { archived: true })
  });
  assert.equal(patchArchive.res.status, 400);
  assert.equal(patchArchive.body.code, "ARCHIVE_REQUIRES_APPROVAL");

  // --- edit memory: preserves createdAt, links assets, cannot archive ---
  const editRes = await callWorker(env, "/api/memories", {
    ...jsonInit("POST", {
      personaId: "luna",
      id: mem.id,
      title: "2026-12-24 10:00 修改后的手记",
      content: "编辑后的正文，补充了照片。",
      layer: "journal",
      tags: ["手机端", "照片"],
      mood: "平静",
      importance: 5,
      linkedAssetIds: [asset.id, "ast-does-not-exist"]
    })
  });
  assert.equal(editRes.res.status, 200, editRes.text);
  assert.equal(editRes.body.created, false);
  assert.equal(editRes.body.memory.id, mem.id);
  assert.equal(editRes.body.memory.createdAt, mem.createdAt);
  assert.equal(editRes.body.memory.title, "2026-12-24 10:00 修改后的手记");
  assert.equal(editRes.body.memory.importance, 5);
  // References are preserved as supplied (desktop parity), even before they sync here.
  assert.deepEqual(editRes.body.memory.linkedAssetIds, [asset.id, "ast-does-not-exist"]);
  assert.equal(editRes.body.memory.archived, false);

  const archiveAttempt = await callWorker(env, "/api/memories", {
    ...jsonInit("POST", { personaId: "luna", id: mem.id, archived: true })
  });
  assert.equal(archiveAttempt.res.status, 400);
  assert.equal(archiveAttempt.body.code, "ARCHIVE_REQUIRES_APPROVAL");

  // --- handoff ---
  const handoffRes = await callWorker(env, "/api/handoff", {
    ...jsonInit("POST", {
      personaId: "luna",
      summary: "今天聊到了旅行计划和海边照片。",
      nextSteps: ["整理相册", "约定周末再聊"],
      linkedAssetIds: [asset.id],
      deviceName: "测试手机"
    })
  });
  assert.equal(handoffRes.res.status, 200, handoffRes.text);
  const handoff = handoffRes.body.handoff;
  assert.equal(handoff.personaId, "luna");
  assert.equal(handoff.deviceId, "mobile-pwa");
  assert.equal(handoff.deviceName, "测试手机");
  assert.deepEqual(handoff.nextSteps, ["整理相册", "约定周末再聊"]);
  assert.deepEqual(handoff.linkedAssetIds, [asset.id]);
  assert.ok(handoff.id.startsWith("ho-"));
  assert.ok(handoff.updatedAt);
  assert.ok(bucket.objects.has("cloud-soul/personas/luna/handoff.json"));
  const handoffGet = await callWorker(env, "/api/handoff?personaId=luna");
  assert.equal(handoffGet.body.handoff.id, handoff.id);

  // --- approvals: create, dedupe, list, cancel, re-request ---
  const createApprovalRes = await callWorker(env, "/api/approvals", {
    ...jsonInit("POST", {
      personaId: "luna",
      action: "memory.archive",
      targetId: mem.id,
      reason: "这条记忆不再需要了"
    })
  });
  assert.equal(createApprovalRes.res.status, 201, createApprovalRes.text);
  const approval = createApprovalRes.body.approval;
  assert.match(approval.id, /^req-[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.equal(approval.status, "pending");
  assert.equal(approval.action, "memory.archive");
  assert.equal(approval.targetId, mem.id);
  assert.equal(approval.targetTitle, "2026-12-24 10:00 修改后的手记");
  assert.equal(approval.requestedByDevice, "mobile-pwa");
  assert.equal(approval.reason, "这条记忆不再需要了");
  assert.ok(bucket.objects.has(`cloud-soul/pwa/approvals/${approval.id}.json`));

  const dup = await callWorker(env, "/api/approvals", {
    ...jsonInit("POST", { personaId: "luna", action: "memory.archive", targetId: mem.id })
  });
  assert.equal(dup.res.status, 200);
  assert.equal(dup.body.deduped, true);
  assert.equal(dup.body.approval.id, approval.id);

  const badAction = await callWorker(env, "/api/approvals", {
    ...jsonInit("POST", { personaId: "luna", action: "memory.delete", targetId: mem.id })
  });
  assert.equal(badAction.res.status, 400);

  // Other approval actions exist and validate their targets.
  const avatarReq = await callWorker(env, "/api/approvals", {
    ...jsonInit("POST", { personaId: "luna", action: "asset.set_avatar", targetId: asset.id })
  });
  assert.equal(avatarReq.res.status, 201, avatarReq.text);
  assert.equal(avatarReq.body.approval.targetTitle, "beach.jpg");
  assert.equal(avatarReq.body.approval.targetMeta.sha256, sha256);

  const assetArchiveReq = await callWorker(env, "/api/approvals", {
    ...jsonInit("POST", { personaId: "luna", action: "asset.archive", targetId: asset.id })
  });
  assert.equal(assetArchiveReq.res.status, 201, assetArchiveReq.text);

  const personaUpdateReq = await callWorker(env, "/api/approvals", {
    ...jsonInit("POST", {
      personaId: "luna",
      action: "persona.update",
      targetId: "luna",
      payload: {
        displayName: "露娜·新",
        description: "修改后的人设简介",
        relationship: { mood: "安静", intimacy: 70 },
        unknownField: "should be dropped",
        systemPrompt: "   "
      }
    })
  });
  assert.equal(personaUpdateReq.res.status, 201, personaUpdateReq.text);
  assert.equal(personaUpdateReq.body.approval.payload.displayName, "露娜·新");
  assert.equal(personaUpdateReq.body.approval.payload.unknownField, undefined);
  assert.equal(personaUpdateReq.body.approval.payload.systemPrompt, undefined);
  assert.equal(personaUpdateReq.body.approval.payload.relationship.mood, "安静");

  const personaDeleteReq = await callWorker(env, "/api/approvals", {
    ...jsonInit("POST", { personaId: "luna", action: "persona.delete", targetId: "luna" })
  });
  assert.equal(personaDeleteReq.res.status, 201, personaDeleteReq.text);

  const listApprovals = await callWorker(env, "/api/approvals?personaId=luna");
  assert.equal(listApprovals.res.status, 200);
  assert.equal(listApprovals.body.pendingCount, 5);
  const requestedAts = listApprovals.body.approvals.map((a) => a.requestedAt);
  assert.deepEqual([...requestedAts].sort().reverse(), requestedAts, "newest first");

  // No direct destructive endpoints exist.
  for (const [method, path] of [
    ["DELETE", `/api/memories/${mem.id}`],
    ["POST", `/api/memories/${mem.id}/archive`],
    ["DELETE", `/api/assets/${asset.id}`],
    ["POST", `/api/assets/${asset.id}/archive`],
    ["DELETE", "/api/personas/luna"],
    ["POST", "/api/personas/luna/delete"]
  ]) {
    const probe = await callWorker(env, path, { method });
    assert.equal(probe.res.status, 404, `${method} ${path} must not exist (got ${probe.res.status})`);
  }

  // --- vault includes archived-inclusive data, handoff, approvals, redacted endpoints ---
  const vault1 = await callWorker(env, "/api/vault?personaId=luna&includeArchived=1");
  assert.equal(vault1.res.status, 200);
  const v1 = vault1.body.vault;
  assert.equal(v1.memories.length, 1);
  assert.deepEqual(v1.memories[0].linkedAssetIds, [asset.id, "ast-does-not-exist"]);
  assert.equal(v1.assets.length, 1);
  assert.equal(v1.assets[0].summary, "傍晚的海边");
  assert.equal(v1.handoff.id, handoff.id);
  assert.equal(v1.approvals.length, 5);
  assert.equal(v1.counts.approvalsPending, 5);
  assert.equal(v1.counts.memories, 1);
  assert.equal(v1.counts.assets, 1);
  assert.equal(v1.counts.archivedMemories, 0);
  assert.equal(vault1.text.includes("PRIMARY-SECRET-KEY-123"), false);
  assert.equal(vault1.text.includes("primary.test"), false);

  // --- withdraw own pending request (cancelled, never deleted) ---
  const cancel = await callWorker(env, `/api/approvals/${approval.id}`, { method: "DELETE" });
  assert.equal(cancel.res.status, 200, cancel.text);
  assert.equal(cancel.body.approval.status, "cancelled");
  assert.ok(cancel.body.approval.resolvedAt);
  assert.ok(bucket.objects.has(`cloud-soul/pwa/approvals/${approval.id}.json`));
  const cancelAgain = await callWorker(env, `/api/approvals/${approval.id}`, { method: "DELETE" });
  assert.equal(cancelAgain.res.status, 409);

  // A withdrawn request no longer blocks a new pending request for the same target.
  const reRequest = await callWorker(env, "/api/approvals", {
    ...jsonInit("POST", { personaId: "luna", action: "memory.archive", targetId: mem.id })
  });
  assert.equal(reRequest.res.status, 201, reRequest.text);
  assert.notEqual(reRequest.body.approval.id, approval.id);

  // --- feature gates ---
  const noUploadConfig = structuredClone(config);
  noUploadConfig.features.allowImageUpload = false;
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(noUploadConfig, MASTER_KEY)));
  await loadRuntimeConfig(env, { forceRefresh: true });
  const blockedForm = new FormData();
  blockedForm.append("file", new File([bytes], "x.jpg", { type: "image/jpeg" }));
  blockedForm.append("personaId", "luna");
  const blocked = await callWorker(env, "/api/assets", { method: "POST", body: blockedForm });
  assert.equal(blocked.res.status, 403);
  assert.equal(blocked.body.code, "IMAGE_UPLOAD_DISABLED");

  const noHandoffConfig = structuredClone(config);
  noHandoffConfig.features.allowHandoffWrite = false;
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(noHandoffConfig, MASTER_KEY)));
  await loadRuntimeConfig(env, { forceRefresh: true });
  const blockedHandoff = await callWorker(env, "/api/handoff", {
    ...jsonInit("POST", { personaId: "luna", summary: "x" })
  });
  assert.equal(blockedHandoff.res.status, 403);
  assert.equal(blockedHandoff.body.code, "HANDOFF_WRITE_DISABLED");
});

test("worker auth: R2 salted login sets a versioned cookie and authVersion bump revokes it", async () => {
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const config = makeConfig();
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  seedPersona(bucket, makeVault().persona);
  const env = makeWorkerEnv(bucket);

  const health = await callWorker(env, "/api/health");
  assert.equal(health.body.authEnabled, true);
  assert.equal(health.body.authenticated, false);

  const unauth = await callWorker(env, "/api/vault?personaId=luna");
  assert.equal(unauth.res.status, 401);

  const badLogin = await callWorker(env, "/api/auth/login", jsonInit("POST", { password: "wrong-password" }));
  assert.equal(badLogin.res.status, 401);
  assert.equal(badLogin.res.headers.get("set-cookie"), null);

  const login = await callWorker(env, "/api/auth/login", jsonInit("POST", { password: "phase1b-password" }));
  assert.equal(login.res.status, 200, login.text);
  const setCookie = login.res.headers.get("set-cookie");
  assert.ok(setCookie && setCookie.startsWith("cs_session="));
  assert.ok(setCookie.includes("HttpOnly"));
  const token = cookieTokenFromSetCookie(setCookie);
  assert.equal(decodeTokenPayload(token).v, 7);

  const vaultRes = await worker.fetch(
    new Request("https://pwa.test/api/vault?personaId=luna", {
      headers: { cookie: `cs_session=${encodeURIComponent(token)}` }
    }),
    env
  );
  assert.equal(vaultRes.status, 200);

  // Desktop bumps authVersion → cached config refreshed → old cookie rejected.
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(makeConfig({ auth: { authVersion: 8 } }), MASTER_KEY)));
  await loadRuntimeConfig(env, { forceRefresh: true });
  const revoked = await worker.fetch(
    new Request("https://pwa.test/api/vault?personaId=luna", {
      headers: { cookie: `cs_session=${encodeURIComponent(token)}` }
    }),
    env
  );
  assert.equal(revoked.status, 401);

  // Logging in again (same password, new salt from makeConfig) yields an accepted v8 cookie.
  const login8 = await callWorker(env, "/api/auth/login", jsonInit("POST", { password: "phase1b-password" }));
  assert.equal(login8.res.status, 200, login8.text);
  const token8 = cookieTokenFromSetCookie(login8.res.headers.get("set-cookie"));
  assert.equal(decodeTokenPayload(token8).v, 8);
  const vaultRes8 = await worker.fetch(
    new Request("https://pwa.test/api/vault?personaId=luna", {
      headers: { cookie: `cs_session=${encodeURIComponent(token8)}` }
    }),
    env
  );
  assert.equal(vaultRes8.status, 200);
});

test("handoff status lifecycle: source session round-trip, complete/reactivate metadata, updatedAt bump, and write-gate bypass", async () => {
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const config = makeConfig({
    auth: { enabled: false, authVersion: 1 },
    features: { allowAutoMemoryCard: true, allowImageUpload: true, allowHandoffWrite: true }
  });
  config.auth = { enabled: false, authVersion: 1 };
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  seedPersona(bucket, makeVault().persona);
  const env = makeWorkerEnv(bucket);

  // Legacy handoff files without a status field are normalised to active on read.
  bucket.seed(
    "cloud-soul/personas/luna/handoff.json",
    JSON.stringify({
      id: "ho-legacy",
      personaId: "luna",
      deviceId: "old-pc",
      deviceName: "Old-PC",
      summary: "旧版快照",
      nextSteps: [],
      linkedAssetIds: [],
      updatedAt: "2026-01-01T00:00:00.000Z"
    })
  );
  const legacy = await readHandoff(bucket, "cloud-soul", "luna");
  assert.equal(legacy.status, "active");
  assert.equal(legacy.sourceSessionId, undefined);

  const created = await callWorker(
    env,
    "/api/handoff",
    jsonInit("POST", {
      personaId: "luna",
      summary: "跨对话接力：从会话 A 到会话 B。",
      nextSteps: ["打开新对话", "接上进度"],
      sourceSessionId: "sess-A",
      sourceSessionTitle: "会话 A · 起程",
      deviceName: "测试手机"
    })
  );
  assert.equal(created.res.status, 200, created.text);
  const h1 = created.body.handoff;
  assert.equal(h1.status, "active");
  assert.equal(h1.sourceSessionId, "sess-A");
  assert.equal(h1.sourceSessionTitle, "会话 A · 起程");
  assert.equal(h1.completedAt, undefined);

  const fetched = await callWorker(env, "/api/handoff?personaId=luna");
  assert.equal(fetched.body.handoff.id, h1.id);
  assert.equal(fetched.body.handoff.status, "active");
  assert.equal(fetched.body.handoff.sourceSessionId, "sess-A");
  assert.equal(fetched.body.handoff.sourceSessionTitle, "会话 A · 起程");

  // No sleep needed: completion must always produce a strictly newer ISO timestamp.
  const completed = await callWorker(
    env,
    "/api/handoff/status",
    jsonInit("POST", { personaId: "luna", status: "completed", sessionId: "sess-B" })
  );
  assert.equal(completed.res.status, 200, completed.text);
  const h2 = completed.body.handoff;
  assert.equal(h2.status, "completed");
  assert.ok(h2.completedAt);
  assert.equal(h2.completedByDevice, "mobile-pwa");
  assert.equal(h2.completedBySessionId, "sess-B");
  assert.ok(h2.updatedAt > h1.updatedAt, "completion must bump updatedAt for the sync engine");

  const stored = JSON.parse(bucket.text("cloud-soul/personas/luna/handoff.json"));
  assert.equal(stored.status, "completed");
  assert.equal(stored.completedBySessionId, "sess-B");
  assert.ok(stored.completedAt);
  const vaultCompleted = await callWorker(env, "/api/vault?personaId=luna&includeArchived=1");
  assert.equal(vaultCompleted.res.status, 200, vaultCompleted.text);
  assert.equal(vaultCompleted.body.vault.handoff.status, "completed");
  assert.equal(vaultCompleted.body.vault.handoff.completedByDevice, "mobile-pwa");

  const reactivated = await callWorker(
    env,
    "/api/handoff/status",
    jsonInit("POST", { personaId: "luna", status: "active" })
  );
  assert.equal(reactivated.res.status, 200, reactivated.text);
  const h3 = reactivated.body.handoff;
  assert.equal(h3.status, "active");
  assert.equal(h3.completedAt, undefined);
  assert.equal(h3.completedByDevice, undefined);
  assert.equal(h3.completedBySessionId, undefined);
  assert.ok(h3.updatedAt > h2.updatedAt);

  const invalid = await callWorker(
    env,
    "/api/handoff/status",
    jsonInit("POST", { personaId: "luna", status: "paused" })
  );
  assert.equal(invalid.res.status, 400);

  // Lifecycle toggling stays available for any authenticated user even when creating
  // new handoffs from mobile is disabled; only POST /api/handoff stays gated.
  const noWrite = structuredClone(config);
  noWrite.features.allowHandoffWrite = false;
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(noWrite, MASTER_KEY)));
  await loadRuntimeConfig(env, { forceRefresh: true });
  const blockedCreate = await callWorker(
    env,
    "/api/handoff",
    jsonInit("POST", { personaId: "luna", summary: "不允许的新交接" })
  );
  assert.equal(blockedCreate.res.status, 403);
  assert.equal(blockedCreate.body.code, "HANDOFF_WRITE_DISABLED");
  const lockedToggle = await callWorker(
    env,
    "/api/handoff/status",
    jsonInit("POST", { personaId: "luna", status: "completed", sessionId: "sess-C" })
  );
  assert.equal(lockedToggle.res.status, 200, lockedToggle.text);
  assert.equal(lockedToggle.body.handoff.status, "completed");
  assert.equal(lockedToggle.body.handoff.completedBySessionId, "sess-C");
});

test("POST /api/chat/summarize-handoff: LLM JSON via the router, with whole-message fallback when unconfigured/unavailable", async () => {
  clearRuntimeConfigCache();
  resetLlmRouterState();
  const messages = [
    { role: "user", content: "周末想去海边看日落，顺便拍一些照片。" },
    { role: "assistant", content: "好啊，我们可以下午先到海边，傍晚看日落，记得带外套。" }
  ];

  // 1) No enabled endpoint → deterministic whole-message fallback, still HTTP 200.
  const bucket1 = new FakeBucket();
  const noLlm = makeConfig({ auth: { enabled: false, authVersion: 1 } });
  noLlm.auth = { enabled: false, authVersion: 1 };
  noLlm.llm.primary.enabled = false;
  noLlm.llm.fallbacks[0].enabled = false;
  bucket1.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(noLlm, MASTER_KEY)));
  seedPersona(bucket1, makeVault().persona);
  const env1 = makeWorkerEnv(bucket1);
  await loadRuntimeConfig(env1, { forceRefresh: true });
  const fallbackRes = await callWorker(
    env1,
    "/api/chat/summarize-handoff",
    jsonInit("POST", { personaId: "luna", messages, sessionTitle: "海边计划" })
  );
  assert.equal(fallbackRes.res.status, 200, fallbackRes.text);
  assert.equal(fallbackRes.body.ok, true);
  assert.equal(fallbackRes.body.source, "fallback");
  assert.ok(fallbackRes.body.summary.includes("海边"));
  assert.ok(fallbackRes.body.summary.includes("记得带外套。"));
  assert.ok(fallbackRes.body.summary.trim().endsWith("。"), "fallback must end on a whole sentence");
  assert.ok(Array.isArray(fallbackRes.body.nextSteps));
  assert.ok(fallbackRes.body.warning);

  // Long history must drop whole messages from the oldest side, never slice one in half.
  const longHistory = [];
  for (let i = 0; i < 40; i++) {
    longHistory.push({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `第${i}条消息。${"补充说明，".repeat(200)}结束标记${i}。`,
      images: []
    });
  }
  const fb = buildHandoffFallback(longHistory, "露娜", "长会话");
  assert.ok(fb.summary.length <= 8000);
  assert.ok(fb.summary.trim().endsWith("。"));
  const includedLines = fb.summary.split("\n").slice(1);
  assert.ok(includedLines.length > 0);
  for (const line of includedLines) {
    assert.ok(
      line.trim().endsWith("。"),
      `included line must be a whole message: …${line.slice(-20)}`
    );
  }
  assert.ok(fb.summary.includes("结束标记39。"), "newest message preserved");

  // 2) Successful LLM JSON via the resilient multi-endpoint router.
  const bucket2 = new FakeBucket();
  const llmConfig = makeConfig({ auth: { enabled: false, authVersion: 1 } });
  llmConfig.auth = { enabled: false, authVersion: 1 };
  bucket2.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(llmConfig, MASTER_KEY)));
  seedPersona(bucket2, makeVault().persona);
  const env2 = makeWorkerEnv(bucket2);
  await loadRuntimeConfig(env2, { forceRefresh: true });
  resetLlmRouterState();
  await withMockFetch(
    () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "整理了海边日落计划，已约定傍晚出发。",
                  nextSteps: ["预订车票", "查看天气"]
                })
              }
            }
          ]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      ),
    async (calls) => {
      const ok = await callWorker(
        env2,
        "/api/chat/summarize-handoff",
        jsonInit("POST", { personaId: "luna", messages })
      );
      assert.equal(ok.res.status, 200, ok.text);
      assert.equal(ok.body.source, "llm");
      assert.equal(ok.body.summary, "整理了海边日落计划，已约定傍晚出发。");
      assert.deepEqual(ok.body.nextSteps, ["预订车票", "查看天气"]);
      assert.equal(ok.body.endpointName, "主模型");
      assert.equal(calls.at(-1).body.stream, false);
    }
  );

  // 3) Every endpoint unavailable → fallback (HTTP 200) rather than a 5xx.
  resetLlmRouterState();
  await withMockFetch(
    () => new Response("unavailable", { status: 503 }),
    async () => {
      const failed = await callWorker(
        env2,
        "/api/chat/summarize-handoff",
        jsonInit("POST", { personaId: "luna", messages })
      );
      assert.equal(failed.res.status, 200, failed.text);
      assert.equal(failed.body.source, "fallback");
      assert.ok(failed.body.summary.includes("记得带外套。"));
      assert.ok(failed.body.warning.includes("AI 提炼失败"));
    }
  );
  resetLlmRouterState();
});

test("chat handoffContext is appended to the system prompt so seeded sessions continue cleanly", async () => {
  resetLlmRouterState();
  const config = makeConfig({
    features: { allowAutoMemoryCard: false, allowImageUpload: true, allowHandoffWrite: true }
  });
  const vault = makeVault();
  await withMockFetch(
    () => sseResponse(["好的，我们接着刚才的进度继续。"]),
    async (calls) => {
      const res = await streamCompatibleChat(config, vault, {
        messages: [{ role: "user", content: "继续" }],
        handoffContext: "[CloudSoul 接力快照 · ho-ctx-123] 来自 Office-PC 的接力内容"
      });
      const sse = await res.text();
      assert.ok(sse.includes("data:"));
      const system = calls[0].body.messages[0];
      assert.equal(system.role, "system");
      assert.ok(system.content.includes("## Active Handoff Context"));
      assert.ok(system.content.includes("ho-ctx-123"));
      assert.ok(system.content.includes("Office-PC"));
    }
  );
  resetLlmRouterState();
});

// ---------------------------------------------------------------------------
// 5. v0.2.1 hardening regressions
// ---------------------------------------------------------------------------

test("PWA media hardening: magic-byte sniffing, XSS rejection, safe headers, and thumb fallback cache", async () => {
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const config = makeConfig({ auth: { enabled: false, authVersion: 1 } });
  config.auth = { enabled: false, authVersion: 1 };
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  seedPersona(bucket, makeVault().persona);
  const env = makeWorkerEnv(bucket);

  const pngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
  ]);
  const webpThumb = Buffer.from([
    0x52, 0x49, 0x46, 0x46, 0x14, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20
  ]);
  const isoBmff = (brand) =>
    Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftyp", "ascii"), Buffer.from(brand, "ascii"), Buffer.alloc(8)]);
  assert.equal(sniffRasterImageMime(pngBytes), "image/png");
  assert.equal(sniffRasterImageMime(webpThumb), "image/webp");
  assert.equal(sniffRasterImageMime(isoBmff("avif")), "image/avif");
  assert.equal(sniffRasterImageMime(isoBmff("heic")), "image/heic");
  assert.equal(sniffRasterImageMime(isoBmff("mif1")), "image/heif");
  assert.equal(sniffRasterImageMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(sniffRasterImageMime(Buffer.from("<html><script>alert(1)</script></html>")), null);

  // Declared image/jpeg + .jpg filename, but real PNG bytes -> canonical sniffed image/png.
  const form = new FormData();
  form.append("file", new File([pngBytes], "x.jpg", { type: "image/jpeg" }));
  form.append("thumb", new File([webpThumb], "thumb.webp", { type: "image/webp" }));
  form.append("personaId", "luna");
  form.append("summary", "嗅探测试");
  form.append("filename", "x.jpg");
  const upload = await callWorker(env, "/api/assets", { method: "POST", body: form });
  assert.equal(upload.res.status, 201, upload.text);
  assert.equal(upload.body.asset.mimeType, "image/png");
  const sha = upload.body.asset.sha256;

  const svgForm = new FormData();
  svgForm.append(
    "file",
    new File([Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')], "evil.svg", {
      type: "image/svg+xml"
    })
  );
  svgForm.append("personaId", "luna");
  svgForm.append("summary", "svg xss");
  const svgUpload = await callWorker(env, "/api/assets", { method: "POST", body: svgForm });
  assert.equal(svgUpload.res.status, 400);
  assert.equal(svgUpload.body.code, "INVALID_ASSET_TYPE");

  const disguisedForm = new FormData();
  disguisedForm.append(
    "file",
    new File([Buffer.from("<html><script>alert(1)</script></html>")], "fake.png", { type: "image/png" })
  );
  disguisedForm.append("personaId", "luna");
  disguisedForm.append("summary", "not a png");
  const disguised = await callWorker(env, "/api/assets", { method: "POST", body: disguisedForm });
  assert.equal(disguised.res.status, 400);
  assert.equal(disguised.body.code, "INVALID_ASSET_TYPE");

  // Arbitrary ?mime= override is ignored; media gets strict headers.
  const blobRes = await worker.fetch(
    new Request(`https://pwa.test/api/assets/luna/${sha}/blob?mime=image/svg+xml`),
    env
  );
  assert.equal(blobRes.status, 200);
  assert.equal(blobRes.headers.get("content-type"), "image/png");
  assert.equal(blobRes.headers.get("x-content-type-options"), "nosniff");
  assert.equal(blobRes.headers.get("content-security-policy"), "sandbox");
  assert.equal(blobRes.headers.get("content-disposition"), "inline");
  assert.equal(blobRes.headers.get("x-frame-options"), "DENY");
  assert.equal(blobRes.headers.get("referrer-policy"), "no-referrer");
  assert.deepEqual(Buffer.from(await blobRes.arrayBuffer()), pngBytes);

  const thumbKey = `cloud-soul/personas/luna/thumbs/${sha.slice(0, 2)}/${sha}.webp`;
  const thumbRes = await worker.fetch(
    new Request(`https://pwa.test/api/assets/luna/${sha}/thumb`),
    env
  );
  assert.equal(thumbRes.status, 200);
  assert.equal(thumbRes.headers.get("content-type"), "image/webp");
  assert.equal(thumbRes.headers.get("cache-control"), "private, max-age=31536000, immutable");
  assert.equal(thumbRes.headers.get("x-content-type-options"), "nosniff");
  assert.equal(thumbRes.headers.get("content-security-policy"), "sandbox");
  assert.equal(thumbRes.headers.get("content-disposition"), "inline");

  // Missing thumb falls back to the full blob with a short cache TTL.
  await bucket.delete(thumbKey);
  const fallbackRes = await worker.fetch(
    new Request(`https://pwa.test/api/assets/luna/${sha}/thumb`),
    env
  );
  assert.equal(fallbackRes.status, 200);
  assert.equal(fallbackRes.headers.get("content-type"), "image/png");
  assert.equal(fallbackRes.headers.get("cache-control"), "private, max-age=300");
  assert.equal(fallbackRes.headers.get("content-security-policy"), "sandbox");
  assert.equal(fallbackRes.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await fallbackRes.arrayBuffer()), pngBytes);

  // Legacy/unsafe blob metadata is downgraded to an inert octet-stream.
  const blobKey = `cloud-soul/personas/luna/blobs/${sha.slice(0, 2)}/${sha}`;
  bucket.objects.get(blobKey).contentType = "image/svg+xml";
  const downgraded = await worker.fetch(
    new Request(`https://pwa.test/api/assets/luna/${sha}/blob`),
    env
  );
  assert.equal(downgraded.headers.get("content-type"), "application/octet-stream");
  assert.equal(downgraded.headers.get("x-content-type-options"), "nosniff");

  // A malicious event payload with an invalid sha256 is ignored by loadPersonaVault.
  const month = new Date().toISOString().slice(0, 7);
  bucket.seed(
    `cloud-soul/personas/luna/events/mobile-pwa/${month}.jsonl`,
    `${JSON.stringify({
      id: "01HZZZZZZZZZZZZZZZZZZZZZZZ",
      ts: new Date().toISOString(),
      deviceId: "mobile-pwa",
      personaId: "luna",
      op: "asset.register",
      payload: {
        id: "ast-evil",
        personaId: "luna",
        sha256: "../../../../etc/passwd",
        filename: "evil.png",
        mimeType: "image/png",
        size: 1,
        summary: "bad",
        tags: [],
        linkedMemoryIds: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        deviceId: "mobile-pwa",
        archived: false
      }
    })}\n`
  );
  const vault = await loadPersonaVault(bucket, "cloud-soul", "luna", { includeArchived: true });
  assert.equal(vault.assets.some((asset) => asset.id === "ast-evil"), false);
});

test("PWA auth hardening: fail-closed session secret, no Bearer password bypass, narrowed health", async () => {
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const config = makeConfig();
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  seedPersona(bucket, makeVault().persona);
  const env = makeWorkerEnv(bucket);

  const healthUnauth = await callWorker(env, "/api/health");
  assert.equal(healthUnauth.res.status, 200);
  assert.equal(healthUnauth.body.version, "0.5.2");
  assert.equal(healthUnauth.body.endpointCount, 2);
  for (const key of [
    "ok",
    "service",
    "version",
    "r2Bound",
    "authEnabled",
    "authenticated",
    "llmConfigured",
    "configSource",
    "configError",
    "endpointCount",
    "timestamp"
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(healthUnauth.body, key), `health missing ${key}`);
  }
  for (const key of [
    "endpoints",
    "authVersion",
    "configUpdatedAt",
    "configUpdatedByDevice",
    "allowClientModelSwitch",
    "features",
    "vaultPrefix",
    "deviceId"
  ]) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(healthUnauth.body, key),
      false,
      `unauthenticated health must not expose ${key}`
    );
  }
  assert.equal(healthUnauth.text.includes("PRIMARY-SECRET-KEY-123"), false);
  assert.equal(healthUnauth.text.includes("primary.test"), false);

  const login = await callWorker(
    env,
    "/api/auth/login",
    jsonInit("POST", { password: "phase1b-password" })
  );
  assert.equal(login.res.status, 200, login.text);
  const token = cookieTokenFromSetCookie(login.res.headers.get("set-cookie"));
  const healthAuthRes = await worker.fetch(
    new Request("https://pwa.test/api/health", {
      headers: { cookie: `cs_session=${encodeURIComponent(token)}` }
    }),
    env
  );
  const healthAuth = await healthAuthRes.json();
  assert.equal(healthAuth.endpoints.length, 2);
  assert.equal(healthAuth.authVersion, 7);
  assert.equal(healthAuth.configUpdatedByDevice, "desktop-test");
  assert.equal(healthAuth.allowClientModelSwitch, true);
  assert.equal(healthAuth.vaultPrefix, "cloud-soul");
  assert.equal(healthAuth.deviceId, "mobile-pwa");
  assert.ok(healthAuth.features.allowImageUpload);

  // Raw-password Bearer auth no longer bypasses authVersion/session revocation.
  const bearerReq = new Request("https://pwa.test/api/vault?personaId=luna", {
    headers: { authorization: "Bearer phase1b-password" }
  });
  assert.equal(await isRequestAuthenticated(bearerReq, env), false);
  const bearerRes = await worker.fetch(bearerReq, env);
  assert.equal(bearerRes.status, 401);

  // Missing PWA_CONFIG_KEY and APP_PASSWORD -> session signing/verification fails closed.
  const noSecretEnv = {
    VAULT_BUCKET: bucket,
    VAULT_PREFIX: "cloud-soul",
    PWA_CONFIG_KEY: "",
    APP_PASSWORD: ""
  };
  const resolved = await loadRuntimeConfig(env);
  await assert.rejects(
    () => createSessionCookie(new Request("https://pwa.test/"), noSecretEnv, resolved),
    /Session secret is not configured/
  );
  const verified = await verifySessionToken(token, noSecretEnv, resolved);
  assert.equal(verified.ok, false);
});

test("PWA request hardening: same-origin CSRF, invalid percent escapes, and body size guards", async () => {
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const config = makeConfig({ auth: { enabled: false, authVersion: 1 } });
  config.auth = { enabled: false, authVersion: 1 };
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  seedPersona(bucket, makeVault().persona);
  const env = makeWorkerEnv(bucket);

  const badOrigin = await callWorker(env, "/api/auth/logout", {
    method: "POST",
    headers: { origin: "https://evil.test" }
  });
  assert.equal(badOrigin.res.status, 403);

  const goodOrigin = await callWorker(env, "/api/auth/logout", {
    method: "POST",
    headers: { origin: "https://pwa.test" }
  });
  assert.equal(goodOrigin.res.status, 200);

  const crossSite = await callWorker(env, "/api/auth/logout", {
    method: "POST",
    headers: { "sec-fetch-site": "cross-site" }
  });
  assert.equal(crossSite.res.status, 403);

  const sameSite = await callWorker(env, "/api/auth/logout", {
    method: "POST",
    headers: { "sec-fetch-site": "same-site" }
  });
  assert.equal(sameSite.res.status, 200);

  const getWithEvilOrigin = await callWorker(env, "/api/health", {
    headers: { origin: "https://evil.test" }
  });
  assert.equal(getWithEvilOrigin.res.status, 200);

  // Invalid percent-encoding in path segments returns 400 instead of 500.
  const badMediaPath = await worker.fetch(
    new Request(`https://pwa.test/api/assets/%E0%A4%A/${"a".repeat(64)}/thumb`),
    env
  );
  assert.equal(badMediaPath.status, 400);
  const badApprovalPath = await worker.fetch(
    new Request("https://pwa.test/api/approvals/%E0%A4%A", { method: "DELETE" }),
    env
  );
  assert.equal(badApprovalPath.status, 400);
  const badAssetPatchPath = await worker.fetch(
    new Request("https://pwa.test/api/assets/%E0%A4%A?personaId=luna", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: "{}"
    }),
    env
  );
  assert.equal(badAssetPatchPath.status, 400);

  // Content-Length guards: login <= 4 KB, JSON <= 16 MB, multipart <= 20 MB.
  const bigLogin = await callWorker(env, "/api/auth/login", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "content-length": String(4 * 1024 + 1)
    },
    body: "{}"
  });
  assert.equal(bigLogin.res.status, 413);

  const bigJson = await callWorker(env, "/api/memories", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "content-length": String(16 * 1024 * 1024 + 1)
    },
    body: "{}"
  });
  assert.equal(bigJson.res.status, 413);

  const bigMultipart = await callWorker(env, "/api/assets", {
    method: "POST",
    headers: {
      "content-type": "multipart/form-data; boundary=test",
      "content-length": String(20 * 1024 * 1024 + 1)
    },
    body: "{}"
  });
  assert.equal(bigMultipart.res.status, 413);

  // Just-under-threshold login body is not rejected by the size guard (wrong password -> 401).
  const smallLoginHeaders = {
    "content-type": "application/json",
    "content-length": String(4 * 1024)
  };
  const smallLogin = await callWorker(env, "/api/auth/login", {
    method: "POST",
    headers: smallLoginHeaders,
    body: "{}"
  });
  assert.equal(smallLogin.res.status, 200); // auth disabled config returns early
});

// ---------------------------------------------------------------------------
// 8. Batch 1 (v0.6.0): Historical image stripping, rolling summary, cloud sessions, R2 CAS
// ---------------------------------------------------------------------------

test("Batch 1: historical image stripping keeps last 3 user turns, fills asset summaries, and eliminates >16-image 400", async () => {
  resetLlmRouterState();
  const config = makeConfig();
  const vault = makeVault({
    assets: [
      {
        id: "ast-xmas-1",
        personaId: "luna",
        sha256: "a".repeat(64),
        filename: "XmsB1.jpg",
        mimeType: "image/jpeg",
        size: 12345,
        summary: "白洲月圣诞限定立绘",
        tags: ["立绘"],
        linkedMemoryIds: [],
        createdAt: "2026-12-24T00:00:00.000Z",
        updatedAt: "2026-12-24T00:00:00.000Z",
        deviceId: "desktop",
        archived: false
      }
    ]
  });
  const dataUrl = `data:image/png;base64,${Buffer.from([137, 80, 78, 71, 1, 2, 3, 4]).toString("base64")}`;

  // 5 user turns × 4 images = 20 images total (previously triggered 400 >16 images).
  const messages = [];
  for (let turn = 1; turn <= 5; turn += 1) {
    messages.push({
      id: `u-${turn}`,
      role: "user",
      content: `第 ${turn} 轮图片`,
      images:
        turn === 1
          ? [
              { dataUrl, assetId: "ast-xmas-1", name: "XmsB1.jpg" },
              { dataUrl, name: "temp-1.jpg" },
              { dataUrl, name: "temp-2.jpg" },
              { dataUrl, name: "temp-3.jpg" }
            ]
          : Array.from({ length: 4 }, (_, idx) => ({ dataUrl, name: `t${turn}-${idx}.jpg` }))
    });
    if (turn < 5) {
      messages.push({ id: `a-${turn}`, role: "assistant", content: `收到第 ${turn} 轮` });
    }
  }

  await withMockFetch(
    () => sseResponse(["全都看到了"]),
    async (calls) => {
      const res = await streamCompatibleChat(config, vault, { messages });
      assert.equal(res.status, 200);
      await res.text();

      const sent = calls[0].body.messages;
      const userMsgs = sent.filter((m) => m.role === "user");
      assert.equal(userMsgs.length, 5);

      // Turns 1, 2 & 3 must be downgraded to pure text with semantic placeholders (keep last 2 turns).
      assert.equal(typeof userMsgs[0].content, "string");
      assert.ok(userMsgs[0].content.includes("[历史图片：白洲月圣诞限定立绘 XmsB1.jpg]"));
      assert.ok(userMsgs[0].content.includes("[历史图片，已按上下文策略省略原图]"));
      assert.equal(typeof userMsgs[1].content, "string");
      assert.ok(userMsgs[1].content.includes("[历史图片，已按上下文策略省略原图]"));
      assert.equal(typeof userMsgs[2].content, "string");
      assert.ok(userMsgs[2].content.includes("[历史图片，已按上下文策略省略原图]"));

      // Turns 4 & 5 retain their raw image_url parts (2 × 4 = 8 image_url parts total).
      for (const idx of [3, 4]) {
        assert.ok(Array.isArray(userMsgs[idx].content));
        const imgParts = userMsgs[idx].content.filter((part) => part.type === "image_url");
        assert.equal(imgParts.length, 4);
      }
    }
  );

  // Direct unit check on stripHistoricalImages helper.
  const unit = stripHistoricalImages(
    [
      { role: "user", content: "old", images: [{ dataUrl, assetId: "ast-xmas-1" }] },
      { role: "assistant", content: "ok", images: [] },
      { role: "user", content: "new1", images: [{ dataUrl }] },
      { role: "user", content: "new2", images: [{ dataUrl }] },
      { role: "user", content: "new3", images: [{ dataUrl }] }
    ],
    vault.assets,
    { keepRecentUserTurns: 3 }
  );
  assert.equal(unit.strippedCount, 1);
  assert.equal(unit.retainedImageCount, 3);
  assert.equal(unit.messages[0].images.length, 0);
  assert.ok(unit.messages[0].content.includes("白洲月圣诞限定立绘 XmsB1.jpg"));
});

test("Batch 1: rolling summary planning, endpoint selection, async ctx.waitUntil writeback, and prompt injection", async () => {
  resetLlmRouterState();
  const bucket = new FakeBucket();
  const vault = makeVault();
  seedPersona(bucket, vault.persona);
  const config = makeConfig({
    auth: { enabled: false, authVersion: 1 },
    summaryEndpointId: "summary-fast",
    llm: {
      ...makeConfig().llm,
      fallbacks: [
        ...makeConfig().llm.fallbacks,
        {
          id: "summary-fast",
          name: "轻量摘要模型",
          baseUrl: "https://summary.test/v1",
          apiKey: "SUMMARY-SECRET",
          model: "gemini-flash-lite",
          enabled: true
        }
      ]
    }
  });
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  clearRuntimeConfigCache();
  const env = makeWorkerEnv(bucket);

  // Endpoint preference: explicit summaryEndpointId -> fallbacks -> primary.
  assert.equal(orderSummaryEndpoints(config)[0].id, "summary-fast");
  const withoutExplicit = makeConfig({ summaryEndpointId: undefined });
  assert.equal(orderSummaryEndpoints(withoutExplicit)[0].id, "fallback-1");
  assert.equal(orderSummaryEndpoints(withoutExplicit)[1].id, "primary");

  // Pure unit checks for window selection & summary planning (trigger 18, chunk 10, window 16).
  const history19 = Array.from({ length: 19 }, (_, i) => ({
    id: `m-${i + 1}`,
    role: i % 2 === 0 ? "user" : "assistant",
    content: `消息 ${i + 1}`,
    images: []
  }));
  const noPlan = planRollingSummary(history19.slice(0, 18));
  assert.equal(noPlan.shouldSummarize, false);
  const yesPlan = planRollingSummary(history19);
  assert.equal(yesPlan.shouldSummarize, true);
  assert.equal(yesPlan.chunk.length, 10);
  assert.equal(yesPlan.nextSummarizedCount, 10);
  assert.equal(yesPlan.nextSummarizedUpToMessageId, "m-10");

  const windowAfter = selectActiveContextWindow(history19, {
    rollingSummary: "前 10 条聊了星云手账。",
    summarizedCount: 10,
    summarizedUpToMessageId: "m-10"
  });
  assert.equal(windowAfter.effectiveSummarizedCount, 10);
  assert.equal(windowAfter.windowMessages.length, 9);
  assert.equal(windowAfter.windowMessages[0].id, "m-11");

  // Save initial 18-message session to R2, then send message #19 via POST /api/chat
  // (18 + user #19 + assistant #20 = 20 > 18 -> schedules async rolling summary).
  const initialMessages = history19.slice(0, 18).map((m, i) => ({ ...m, ts: 1000 + i }));
  const putRes = await callWorker(
    env,
    "/api/sessions/sess-long",
    jsonInit("PUT", {
      personaId: "luna",
      session: {
        title: "超长对话",
        createdAt: 1000,
        updatedAt: 2000,
        messages: initialMessages
      }
    })
  );
  assert.equal(putRes.res.status, 200);

  const waitUntilPromises = [];
  const mockCtx = { waitUntil: (p) => waitUntilPromises.push(p) };

  await withMockFetch(
    (url) => {
      if (url.includes("summary.test")) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "前情：双方讨论了星云手账与深夜计划。" } }]
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return sseResponse(["这是第 20 条回复。"]);
    },
    async (calls) => {
      const chatRes = await callWorker(
        env,
        "/api/chat",
        jsonInit("POST", {
          personaId: "luna",
          sessionId: "sess-long",
          sessionTitle: "超长对话",
          assistantMessageId: "m-20",
          messages: [...initialMessages, { id: "m-19", role: "user", content: "第 19 条问题" }]
        }),
        mockCtx
      );
      assert.equal(chatRes.res.status, 200);
      const events = parseSse(chatRes.text);
      const done = events.find((e) => e.type === "done");
      assert.ok(done);
      assert.equal(done.rollingSummaryScheduled, true);

      assert.equal(waitUntilPromises.length, 1);
      await Promise.all(waitUntilPromises);

      // Summary call went to summaryEndpointId ("summary.test").
      const summaryCall = calls.find((c) => c.url.includes("summary.test"));
      assert.ok(summaryCall, "rolling summary should use configured summaryEndpointId");
      assert.equal(summaryCall.body.model, "gemini-flash-lite");

      // R2 session & index now carry the persisted rolling summary.
      const saved = await loadSession(bucket, "cloud-soul", "luna", "sess-long");
      assert.ok(saved);
      assert.equal(saved.rollingSummary, "前情：双方讨论了星云手账与深夜计划。");
      assert.equal(saved.summarizedCount, 10);
      assert.equal(saved.summarizedUpToMessageId, "m-10");
      assert.ok(saved.rollingSummaryUpdatedAt);

      const index = await listSessions(bucket, "cloud-soul", "luna", { includeArchived: true });
      assert.equal(index.sessions[0].rollingSummaryUpdatedAt, saved.rollingSummaryUpdatedAt);

      // Next turn through /api/chat automatically injects rollingSummary into System Prompt
      // and trims messages prior to m-10!
      const nextTurn = await callWorker(
        env,
        "/api/chat",
        jsonInit("POST", {
          personaId: "luna",
          sessionId: "sess-long",
          messages: [
            ...initialMessages,
            { id: "m-19", role: "user", content: "第 19 条问题" },
            { id: "m-20", role: "assistant", content: "这是第 20 条回复。" },
            { id: "m-21", role: "user", content: "接着聊第 21 条" }
          ]
        })
      );
      assert.equal(nextTurn.res.status, 200);
      const latestPrimaryCall = calls.filter((c) => c.url.includes("primary.test")).pop();
      assert.ok(latestPrimaryCall);
      assert.ok(
        latestPrimaryCall.body.messages[0].content.includes("## 本次会话前情摘要\n前情：双方讨论了星云手账与深夜计划。")
      );
      // Only messages m-11..m-21 (11 messages) + 1 system message = 12 messages sent upstream.
      assert.equal(latestPrimaryCall.body.messages.length, 12);
      assert.equal(latestPrimaryCall.body.messages[1].content, "消息 11");
    }
  );
});

test("Batch 1: cloud session CRUD strips base64, preserves server rollingSummary, enforces 30 active cap, and deletes cleanly", async () => {
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const vault = makeVault();
  seedPersona(bucket, vault.persona);
  const config = makeConfig({ auth: { enabled: false, authVersion: 1 } });
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  const env = makeWorkerEnv(bucket);

  const bigDataUrl = `data:image/jpeg;base64,${"A".repeat(4096)}`;
  const put1 = await callWorker(
    env,
    "/api/sessions/sess-sync-1",
    jsonInit("PUT", {
      personaId: "luna",
      session: {
        title: "跨设备测试",
        createdAt: 10000,
        updatedAt: 20000,
        rollingSummary: "已有云端摘要",
        rollingSummaryUpdatedAt: "2026-12-26T05:00:00.000Z",
        summarizedCount: 1,
        summarizedUpToMessageId: "u1",
        messages: [
          {
            id: "u1",
            role: "user",
            content: "看两张图",
            ts: 10001,
            images: [
              { dataUrl: bigDataUrl, assetId: "ast-1", sha256: "b".repeat(64), name: "saved.jpg" },
              { dataUrl: bigDataUrl, name: "temp.jpg" }
            ]
          },
          { id: "a1", role: "assistant", content: "收到啦", ts: 10002 }
        ]
      }
    })
  );
  assert.equal(put1.res.status, 200);
  const rawStored = bucket.text("cloud-soul/pwa/sessions/luna/sess-sync-1.json");
  assert.equal(rawStored.includes("data:image/"), false, "R2 session JSON must never store raw base64");
  assert.equal(put1.body.session.messages[0].images[0].assetId, "ast-1");
  assert.equal(put1.body.session.messages[0].images[0].sha256, "b".repeat(64));
  assert.equal(put1.body.session.messages[0].images[1].omitted, true);

  // Client with stale state (missing rollingSummary) PUTting a new message preserves server's summary.
  const put2 = await callWorker(
    env,
    "/api/sessions/sess-sync-1",
    jsonInit("PUT", {
      personaId: "luna",
      session: {
        title: "跨设备测试",
        createdAt: 10000,
        updatedAt: 25000,
        messages: [
          { id: "u1", role: "user", content: "看两张图", ts: 10001 },
          { id: "a1", role: "assistant", content: "收到啦", ts: 10002 },
          { id: "u2", role: "user", content: "继续聊", ts: 25000 }
        ]
      }
    })
  );
  assert.equal(put2.res.status, 200);
  assert.equal(put2.body.session.rollingSummary, "已有云端摘要");
  assert.equal(put2.body.session.summarizedUpToMessageId, "u1");

  // GET /api/sessions and GET /api/sessions/:id return consistent data for a second device.
  const listRes = await callWorker(env, "/api/sessions?personaId=luna");
  assert.equal(listRes.res.status, 200);
  assert.equal(listRes.body.sessions.length, 1);
  assert.equal(listRes.body.sessions[0].title, "跨设备测试");
  assert.equal(listRes.body.sessions[0].messageCount, 3);
  assert.equal(listRes.body.sessions[0].lastPreview, "继续聊");

  const getRes = await callWorker(env, "/api/sessions/sess-sync-1?personaId=luna");
  assert.equal(getRes.res.status, 200);
  assert.equal(getRes.body.session.messages.length, 3);

  // Active session cap (30): creating 31 active sessions auto-archives the oldest one.
  for (let i = 2; i <= 31; i += 1) {
    await saveSession(bucket, "cloud-soul", "luna", `sess-cap-${i}`, {
      title: `会话 ${i}`,
      createdAt: 30000 + i,
      updatedAt: 30000 + i,
      messages: [{ id: `m-${i}`, role: "user", content: `hi ${i}`, ts: 30000 + i }]
    });
  }
  const activeOnly = await callWorker(env, "/api/sessions?personaId=luna");
  assert.equal(activeOnly.body.sessions.length, 30);
  assert.equal(activeOnly.body.sessions.some((s) => s.id === "sess-sync-1"), false);
  const withArchived = await callWorker(env, "/api/sessions?personaId=luna&includeArchived=1");
  assert.equal(withArchived.body.sessions.length, 31);
  assert.equal(withArchived.body.sessions.find((s) => s.id === "sess-sync-1")?.archived, true);

  // DELETE /api/sessions/:id removes both object and index entry.
  const delRes = await callWorker(env, "/api/sessions/sess-sync-1?personaId=luna", {
    method: "DELETE"
  });
  assert.equal(delRes.res.status, 200);
  assert.equal(delRes.body.deleted, true);
  const afterDel = await callWorker(env, "/api/sessions/sess-sync-1?personaId=luna");
  assert.equal(afterDel.res.status, 404);
});

test("Batch 1: R2 ETag CAS retries preserve every concurrent event append and session index update", async () => {
  const bucket = new FakeBucket();
  const vault = makeVault();
  seedPersona(bucket, vault.persona);

  // Inject an artificial async yield inside get() so concurrent callers intentionally read
  // the same ETag and collide on the first conditional put(), exercising CAS retry logic.
  const origGet = bucket.get.bind(bucket);
  bucket.get = async (key) => {
    const res = await origGet(key);
    await new Promise((resolve) => setTimeout(resolve, 2));
    return res;
  };

  // 5 concurrent memory saves to the same monthly JSONL shard must lose zero events.
  await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      saveMemory(bucket, "cloud-soul", {
        personaId: "luna",
        deviceId: "mobile-pwa",
        title: `并发记忆 ${i + 1}`,
        content: `正文 ${i + 1}`
      })
    )
  );
  const hydrated = await loadPersonaVault(bucket, "cloud-soul", "luna");
  assert.equal(hydrated.memories.length, 5);

  // 5 concurrent session saves must lose zero entries in index.json.
  await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      saveSession(bucket, "cloud-soul", "luna", `sess-concurrent-${i + 1}`, {
        title: `并发会话 ${i + 1}`,
        createdAt: 50000 + i,
        updatedAt: 50000 + i,
        messages: [{ id: `cm-${i}`, role: "user", content: `并发消息 ${i + 1}`, ts: 50000 + i }]
      })
    )
  );
  const idx = await listSessions(bucket, "cloud-soul", "luna", { includeArchived: true });
  assert.equal(idx.sessions.length, 5);
});

// ---------------------------------------------------------------------------
// 9. Batch 2 (v0.7.0): Wardrobe outfit, R2 stickers, lazy daily status routine
// ---------------------------------------------------------------------------

test("Batch 2: outfit PUT/GET/DELETE persists to R2 and injects Current Outfit into chat prompt", async () => {
  resetLlmRouterState();
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const vault = makeVault();
  seedPersona(bucket, vault.persona);
  const config = makeConfig({ auth: { enabled: false, authVersion: 1 } });
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  const env = makeWorkerEnv(bucket);

  // Upload an outfit portrait asset (valid PNG magic bytes).
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const uploaded = await uploadAsset(bucket, "cloud-soul", {
    personaId: "luna",
    deviceId: "mobile-pwa",
    filename: "xmas-dress.png",
    mimeType: "image/png",
    bytes: pngBytes,
    summary: "毛茸茸红金圣诞限定小裙子",
    tags: ["立绘", "新衣服", "圣诞限定"]
  });

  const putRes = await callWorker(
    env,
    "/api/outfit",
    jsonInit("PUT", {
      personaId: "luna",
      outfitAssetId: uploaded.asset.id,
      label: "圣诞限定红金礼裙",
      themePresetId: "ethereal",
      accent: "#fb7185",
      secondary: "#e8c170"
    })
  );
  assert.equal(putRes.res.status, 200);
  assert.equal(putRes.body.outfit.outfitAssetId, uploaded.asset.id);
  assert.equal(putRes.body.outfit.accent, "#fb7185");

  const stored = await readOutfit(bucket, "cloud-soul", "luna");
  assert.ok(stored);
  assert.equal(stored.label, "圣诞限定红金礼裙");

  const vaultRes = await callWorker(env, "/api/vault?personaId=luna");
  assert.equal(vaultRes.body.vault.outfit.label, "圣诞限定红金礼裙");

  await withMockFetch(
    () => sseResponse(["今天穿的是红金圣诞限定小裙子呀~"]),
    async (calls) => {
      const chatRes = await callWorker(
        env,
        "/api/chat",
        jsonInit("POST", {
          personaId: "luna",
          messages: [{ role: "user", content: "你今天穿的什么？" }]
        })
      );
      assert.equal(chatRes.res.status, 200);
      const sysPrompt = calls[0].body.messages[0].content;
      assert.ok(sysPrompt.includes("## Current Outfit & Styling"));
      assert.ok(sysPrompt.includes("圣诞限定红金礼裙"));
      assert.ok(sysPrompt.includes("毛茸茸红金圣诞限定小裙子"));
    }
  );

  // Clearing outfit removes personas/luna/outfit.json and stops prompt injection.
  const delRes = await callWorker(env, "/api/outfit?personaId=luna", { method: "DELETE" });
  assert.equal(delRes.res.status, 200);
  assert.equal(delRes.body.cleared, true);
  assert.equal(await readOutfit(bucket, "cloud-soul", "luna"), null);
});

test("Batch 2: R2 sticker catalog, split-chunk <sticker:id> stripping, hallucination filtering & session persistence", async () => {
  resetLlmRouterState();
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const vault = makeVault();
  seedPersona(bucket, vault.persona);
  const config = makeConfig({ auth: { enabled: false, authVersion: 1 } });
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  const env = makeWorkerEnv(bucket);

  const png1 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 10, 20, 30, 40]);
  const png2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 50, 60, 70, 80]);
  const stickerUp = await uploadAsset(bucket, "cloud-soul", {
    personaId: "luna",
    deviceId: "mobile-pwa",
    filename: "cat-happy.png",
    mimeType: "image/png",
    bytes: png1,
    summary: "开心贴贴",
    tags: ["sticker", "开心", "贴贴"]
  });
  await uploadAsset(bucket, "cloud-soul", {
    personaId: "luna",
    deviceId: "mobile-pwa",
    filename: "normal-photo.png",
    mimeType: "image/png",
    bytes: png2,
    summary: "普通风景照",
    tags: ["风景"]
  });

  // Only assets with sticker tag enter catalog.
  const hydrated = await loadPersonaVault(bucket, "cloud-soul", "luna");
  const catalog = extractStickerCatalog(hydrated.assets);
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0].id, stickerUp.asset.id);

  // Unit check: StickerTagFilter strips split tags (including bare <ast-...> and [sticker:...]) and rejects unapproved IDs.
  const sf = new StickerTagFilter({ allowedIds: [stickerUp.asset.id] });
  let clean = "";
  clean += sf.feed("晚安呀~ <sti");
  clean += sf.feed(`cker:${stickerUp.asset.id}>`);
  clean += sf.feed("<sticker:invented-hallucination>！");
  clean += sf.flush();
  assert.equal(clean, "晚安呀~ ！");
  assert.deepEqual(sf.takeStickerIds(), [stickerUp.asset.id]);

  // Tolerant bare <ast-...> & bracket [sticker: ...] forms emitted by lightweight models.
  const sfBare = new StickerTagFilter({ allowedIds: [stickerUp.asset.id] });
  let cleanBare = "";
  cleanBare += sfBare.feed("看招！<as");
  cleanBare += sfBare.feed(`t-${stickerUp.asset.id.slice(4)}>`);
  cleanBare += sfBare.feed(" 和 [sticker: ");
  cleanBare += sfBare.feed(`${stickerUp.asset.id}]`);
  cleanBare += sfBare.flush();
  assert.equal(cleanBare, "看招！ 和 ");
  assert.deepEqual(sfBare.takeStickerIds(), [stickerUp.asset.id, stickerUp.asset.id]);

  // End-to-end streaming test through POST /api/chat with short code <sticker:S1> + memory card.
  await withMockFetch(
    () =>
      sseResponse([
        "贴贴！<sti",
        `cker:S1><sticker:nonexistent-id>\n<cloud_soul_memory>`,
        '{"title":"2026-12-26 13:00 贴贴表情包","mood":"开心","tags":["贴纸"],"importance":4,"content":"互发表情包很开心。"}</cloud_soul_memory>'
      ]),
    async (calls) => {
      const res = await callWorker(
        env,
        "/api/chat",
        jsonInit("POST", {
          personaId: "luna",
          messages: [
            {
              id: "u-stk-1",
              role: "user",
              content: "",
              stickers: [{ assetId: stickerUp.asset.id, sha256: stickerUp.asset.sha256, label: "开心 · 贴贴" }]
            }
          ]
        })
      );
      assert.equal(res.res.status, 200);
      const sentSys = calls[0].body.messages[0].content;
      assert.ok(sentSys.includes("## Optional Sticker Reaction"));
      assert.ok(sentSys.includes("- S1:"));
      assert.equal(sentSys.includes(stickerUp.asset.id), false, "short code S1 replaces long ULID in system prompt");
      assert.ok(calls[0].body.messages[1].content.includes("[发送了表情包：开心 · 贴贴]"));

      const events = parseSse(res.text);
      const deltaText = events.filter((e) => e.type === "delta").map((e) => e.content).join("");
      assert.equal(deltaText.includes("<sticker:"), false);
      assert.equal(deltaText.includes("cloud_soul_memory"), false);
      assert.equal(deltaText.trim(), "贴贴！");

      const stickerEvents = events.filter((e) => e.type === "sticker");
      assert.equal(stickerEvents.length, 1);
      assert.equal(stickerEvents[0].sticker.assetId, stickerUp.asset.id);
      assert.equal(stickerEvents[0].sticker.sha256, stickerUp.asset.sha256);

      const memEvent = events.find((e) => e.type === "memory_auto_saved" || e.type === "memory_proposal");
      assert.ok(memEvent);
      assert.equal(memEvent.type, "memory_auto_saved");
      assert.ok(memEvent.memory?.id);
      const vaultAfterStickerChat = await loadPersonaVault(bucket, "cloud-soul", "luna");
      assert.ok(vaultAfterStickerChat.memories.some((m) => m.id === memEvent.memory.id && m.source === "auto"));
    }
  );

  // Stickers round-trip cleanly in R2 cloud sessions.
  const saveRes = await callWorker(
    env,
    "/api/sessions/sess-sticker",
    jsonInit("PUT", {
      personaId: "luna",
      session: {
        title: "贴纸会话",
        createdAt: 1000,
        updatedAt: 2000,
        messages: [
          {
            id: "a-stk-1",
            role: "assistant",
            content: "贴贴！",
            ts: 1001,
            stickers: [{ assetId: stickerUp.asset.id, sha256: stickerUp.asset.sha256, label: "开心" }]
          }
        ]
      }
    })
  );
  assert.equal(saveRes.res.status, 200);
  const loaded = await loadSession(bucket, "cloud-soul", "luna", "sess-sticker");
  assert.equal(loaded.messages[0].stickers.length, 1);
  assert.equal(loaded.messages[0].stickers[0].assetId, stickerUp.asset.id);
});

test("Batch 2: daily-status lazily generates once per day, caches in R2 (0 extra LLM calls), and injects into chat", async () => {
  resetLlmRouterState();
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const vault = makeVault();
  seedPersona(bucket, vault.persona);
  const config = makeConfig({
    auth: { enabled: false, authVersion: 1 },
    summaryEndpointId: "fallback-1"
  });
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  const env = makeWorkerEnv(bucket);

  let summaryCalls = 0;
  await withMockFetch(
    (url) => {
      if (url.includes("fallback.test")) {
        summaryCalls += 1;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    morning: "窝在窗边喝热拿铁顺手记手账",
                    afternoon: "蜷在沙发上听雨看窗外飘雪",
                    evening: "点亮暖黄小台灯等你回家聊天",
                    night: "裹着星夜睡衣数星星等你道晚安"
                  })
                }
              }
            ]
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return sseResponse(["确实正窝在屋里呢~"]);
    },
    async (calls) => {
      // 1st request generates and caches to R2.
      const first = await callWorker(env, "/api/daily-status?personaId=luna&tzOffset=480");
      assert.equal(first.res.status, 200);
      assert.equal(first.body.cached, false);
      assert.equal(first.body.dailyStatus.source, "llm");
      assert.equal(first.body.dailyStatus.slots.afternoon, "蜷在沙发上听雨看窗外飘雪");
      assert.equal(summaryCalls, 1);

      const persisted = await readDailyStatus(bucket, "cloud-soul", "luna");
      assert.ok(persisted);
      assert.equal(persisted.slots.night, "裹着星夜睡衣数星星等你道晚安");

      // 2nd request on same calendar date hits R2 cache with ZERO extra LLM calls.
      const second = await callWorker(env, "/api/daily-status?personaId=luna&tzOffset=480");
      assert.equal(second.res.status, 200);
      assert.equal(second.body.cached, true);
      assert.equal(summaryCalls, 1, "subsequent opens on the same day must use R2 cache");

      // Chat prompt automatically receives Today's Status & Routine.
      const chatRes = await callWorker(
        env,
        "/api/chat",
        jsonInit("POST", {
          personaId: "luna",
          messages: [{ role: "user", content: "你在干嘛呢？" }]
        })
      );
      assert.equal(chatRes.res.status, 200);
      const chatCall = calls.find((c) => c.url.includes("primary.test"));
      assert.ok(chatCall.body.messages[0].content.includes("## Today's Status & Routine"));

      // Explicit refresh=1 forces a regeneration.
      const refreshed = await callWorker(env, "/api/daily-status?personaId=luna&tzOffset=480&refresh=1");
      assert.equal(refreshed.res.status, 200);
      assert.equal(refreshed.body.cached, false);
      assert.equal(summaryCalls, 2);
    }
  );
});

test("Gallery v2: custom categories & sticker moods CRUD via /api/gallery/config + vault hydration", async () => {
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const vault = makeVault();
  seedPersona(bucket, vault.persona);
  const config = makeConfig({ auth: { enabled: false, authVersion: 1 } });
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  const env = makeWorkerEnv(bucket);

  // Default config returns built-in moods and empty custom categories.
  const getInitial = await callWorker(env, "/api/gallery/config?personaId=luna");
  assert.equal(getInitial.res.status, 200);
  assert.deepEqual(getInitial.body.galleryConfig.categories, []);
  assert.ok(getInitial.body.galleryConfig.stickerMoods.includes("开心"));
  assert.ok(getInitial.body.galleryConfig.stickerMoods.includes("傲娇"));

  // Save custom categories (rejecting built-in reserved IDs by assigning safe cat-* IDs) and extra moods.
  const putRes = await callWorker(
    env,
    "/api/gallery/config",
    jsonInit("PUT", {
      personaId: "luna",
      categories: [
        { id: "stickers", name: "日常摄影", icon: "📷", description: "旅行与美食照片" },
        { name: "设定图", icon: "🎨", description: "三视图与服装设定" },
        { name: "日常摄影", icon: "📷" } // duplicate name should be deduped
      ],
      stickerMoods: ["开心", "傲娇", "摸鱼", "炫耀"]
    })
  );
  assert.equal(putRes.res.status, 200, putRes.text);
  const savedCfg = putRes.body.galleryConfig;
  assert.equal(savedCfg.categories.length, 2);
  assert.ok(savedCfg.categories[0].id.startsWith("cat-"), "reserved id must be replaced");
  assert.equal(savedCfg.categories[0].name, "日常摄影");
  assert.equal(savedCfg.categories[1].name, "设定图");
  assert.deepEqual(savedCfg.stickerMoods, ["开心", "傲娇", "摸鱼", "炫耀"]);

  // Direct R2 read and /api/vault both include galleryConfig.
  const fromR2 = await readGalleryConfig(bucket, "cloud-soul", "luna");
  assert.equal(fromR2.categories.length, 2);
  const vaultRes = await callWorker(env, "/api/vault?personaId=luna");
  assert.equal(vaultRes.res.status, 200);
  assert.equal(vaultRes.body.vault.galleryConfig.categories.length, 2);
  assert.equal(vaultRes.body.vault.galleryConfig.stickerMoods.includes("摸鱼"), true);
});

test("Gallery v2: asset category persistence on upload & PATCH, sticker auto-tagging & replay", async () => {
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const vault = makeVault();
  seedPersona(bucket, vault.persona);
  const config = makeConfig({ auth: { enabled: false, authVersion: 1 } });
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  const env = makeWorkerEnv(bucket);

  // Create custom category first.
  const catRes = await callWorker(
    env,
    "/api/gallery/config",
    jsonInit("PUT", {
      personaId: "luna",
      categories: [{ name: "旅行相册", icon: "📷" }]
    })
  );
  const customCatId = catRes.body.galleryConfig.categories[0].id;

  // Upload a sticker with category="stickers" (even without explicit "sticker" tag) → auto-tagged.
  const pngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
  ]);
  const stickerForm = new FormData();
  stickerForm.append("file", new File([pngBytes], "happy_cat.png", { type: "image/png" }));
  stickerForm.append("personaId", "luna");
  stickerForm.append("category", "stickers");
  stickerForm.append("tags", "开心, 贴贴");
  stickerForm.append("summary", "比心的猫猫");
  const upSticker = await callWorker(env, "/api/assets", { method: "POST", body: stickerForm });
  assert.equal(upSticker.res.status, 201, upSticker.text);
  assert.equal(upSticker.body.asset.category, "stickers");
  assert.ok(upSticker.body.asset.tags.includes("sticker"));
  assert.equal(isStickerAsset(upSticker.body.asset), true);
  const catalog = extractStickerCatalog([upSticker.body.asset]);
  assert.equal(catalog.length, 1);
  assert.ok(catalog[0].cue.includes("开心"));

  // PATCH category to customCatId and verify replay preserves it.
  const patchCustom = await callWorker(
    env,
    `/api/assets/${upSticker.body.asset.id}?personaId=luna`,
    jsonInit("PATCH", { category: customCatId, tags: ["海边", "晚霞"] })
  );
  assert.equal(patchCustom.res.status, 200, patchCustom.text);
  assert.equal(patchCustom.body.asset.category, customCatId);

  const replayed = await loadPersonaVault(bucket, "cloud-soul", "luna");
  const found = replayed.assets.find((a) => a.id === upSticker.body.asset.id);
  assert.equal(found.category, customCatId);
  assert.equal(isStickerAsset(found), false);

  // PATCH category="" clears custom category back to default.
  const patchClear = await callWorker(
    env,
    `/api/assets/${upSticker.body.asset.id}?personaId=luna`,
    jsonInit("PATCH", { category: "" })
  );
  assert.equal(patchClear.res.status, 200);
  assert.equal(patchClear.body.asset.category, undefined);
  const replayedAfterClear = await loadPersonaVault(bucket, "cloud-soul", "luna");
  assert.equal(replayedAfterClear.assets[0].category, undefined);
});

test("Gallery v2: /api/assets/classify AI multimodal classification + heuristic fallback + validation", async () => {
  resetLlmRouterState();
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const vault = makeVault();
  seedPersona(bucket, vault.persona);
  const config = makeConfig({ auth: { enabled: false, authVersion: 1 } });
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  const env = makeWorkerEnv(bucket);

  const catRes = await callWorker(
    env,
    "/api/gallery/config",
    jsonInit("PUT", {
      personaId: "luna",
      categories: [{ name: "风景摄影", icon: "📷", description: "海边与天空" }]
    })
  );
  const photoCatId = catRes.body.galleryConfig.categories[0].id;
  const sampleDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2c8AAAAASUVORK5CYII=";

  // Validation: rejects empty items, invalid image data URLs, and >6 batch items.
  const emptyRes = await callWorker(
    env,
    "/api/assets/classify",
    jsonInit("POST", { personaId: "luna", mode: "stickers", items: [] })
  );
  assert.equal(emptyRes.res.status, 400);

  const badImgRes = await callWorker(
    env,
    "/api/assets/classify",
    jsonInit("POST", {
      personaId: "luna",
      mode: "stickers",
      items: [{ clientId: "c1", filename: "bad.svg", dataUrl: "data:image/svg+xml;base64,PHN2Zz4=" }]
    })
  );
  assert.equal(badImgRes.res.status, 400);

  const tooManyRes = await callWorker(
    env,
    "/api/assets/classify",
    jsonInit("POST", {
      personaId: "luna",
      mode: "stickers",
      items: Array.from({ length: 7 }, (_, i) => ({
        clientId: `c${i}`,
        filename: `img_${i}.png`,
        dataUrl: sampleDataUrl
      }))
    })
  );
  assert.equal(tooManyRes.res.status, 400);

  // LLM multimodal classification in "auto" mode maps stickers + custom categories cleanly.
  await withMockFetch(
    () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  items: [
                    {
                      index: 1,
                      category: "stickers",
                      moods: ["傲娇", "害羞"],
                      tags: ["傲娇", "害羞"],
                      summary: "脸红扭头的Q版猫猫"
                    },
                    {
                      index: 2,
                      category: "风景摄影",
                      moods: [],
                      tags: ["海边", "日落"],
                      summary: "金色海边日落"
                    }
                  ]
                })
              }
            }
          ]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      ),
    async (calls) => {
      const res = await callWorker(
        env,
        "/api/assets/classify",
        jsonInit("POST", {
          personaId: "luna",
          mode: "auto",
          items: [
            { clientId: "item-1", filename: "cat1.png", dataUrl: sampleDataUrl },
            { clientId: "item-2", filename: "sea.png", dataUrl: sampleDataUrl }
          ]
        })
      );
      assert.equal(res.res.status, 200, res.text);
      assert.equal(res.body.source, "llm");
      assert.equal(res.body.items.length, 2);
      assert.equal(res.body.items[0].category, "stickers");
      assert.deepEqual(res.body.items[0].moods, ["傲娇", "害羞"]);
      assert.equal(res.body.items[0].summary, "脸红扭头的Q版猫猫");
      assert.equal(res.body.items[1].category, photoCatId, "custom category name resolves to its ID");
      assert.deepEqual(res.body.items[1].tags, ["海边", "日落"]);
      assert.equal(calls.length, 1);
    }
  );

  // Upstream failure gracefully falls back to filename heuristic instead of 500.
  await withMockFetch(
    () => new Response("upstream down", { status: 500 }),
    async () => {
      const fbRes = await callWorker(
        env,
        "/api/assets/classify",
        jsonInit("POST", {
          personaId: "luna",
          mode: "stickers",
          items: [
            { clientId: "f1", filename: "goodnight_cat.png", dataUrl: sampleDataUrl },
            { clientId: "f2", filename: "开心比心.png", dataUrl: sampleDataUrl }
          ]
        })
      );
      assert.equal(fbRes.res.status, 200, fbRes.text);
      assert.equal(fbRes.body.source, "fallback");
      assert.ok(fbRes.body.warning);
      assert.deepEqual(fbRes.body.items[0].moods, ["晚安"]);
      assert.deepEqual(fbRes.body.items[1].moods, ["开心", "贴贴"]);
    }
  );
});

test("Token optimization: stable prefix-cache system prompt, timestamp on latest user turn, truncated journals & S# short codes", async () => {
  resetLlmRouterState();
  const config = makeConfig();
  const longJournal = "这是一篇很长的手记内容。".repeat(45); // ~495 chars
  const longTopic = "这是一个很长的主题设定文档。".repeat(35); // ~455 chars
  const vault = makeVault({
    memories: [
      {
        id: "mem-topic-long",
        personaId: "luna",
        layer: "topic",
        title: "超长主题",
        content: longTopic,
        tags: ["设定"],
        linkedAssetIds: [],
        importance: 4,
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
        deviceId: "desktop",
        archived: false
      },
      {
        id: "mem-jrn-long",
        personaId: "luna",
        layer: "journal",
        title: "2026-12-25 22:00 圣诞长手记",
        content: longJournal,
        tags: ["手记"],
        linkedAssetIds: [],
        importance: 4,
        createdAt: "2026-12-25T14:00:00.000Z",
        updatedAt: "2026-12-25T14:00:00.000Z",
        deviceId: "desktop",
        archived: false
      }
    ],
    assets: [
      {
        id: "ast-01marh1yp2ephs9hexbkb5k6wk",
        personaId: "luna",
        sha256: "d".repeat(64),
        filename: "cute.png",
        mimeType: "image/png",
        size: 1000,
        summary: "比心猫猫",
        tags: ["sticker", "开心", "贴贴"],
        category: "stickers",
        linkedMemoryIds: [],
        createdAt: "2026-12-26T00:00:00.000Z",
        updatedAt: "2026-12-26T00:00:00.000Z",
        deviceId: "mobile-pwa",
        archived: false
      }
    ]
  });

  // Short code <S1> and <sticker:S1> both map back to canonical asset ID cleanly.
  const sfShort = new StickerTagFilter({
    allowedIds: ["ast-01marh1yp2ephs9hexbkb5k6wk"],
    aliasMap: { S1: "ast-01marh1yp2ephs9hexbkb5k6wk" }
  });
  let out = "";
  out += sfShort.feed("贴贴！<S");
  out += sfShort.feed("1> 还有 <sticker:S1>");
  out += sfShort.flush();
  assert.equal(out, "贴贴！ 还有 ");
  assert.deepEqual(sfShort.takeStickerIds(), [
    "ast-01marh1yp2ephs9hexbkb5k6wk",
    "ast-01marh1yp2ephs9hexbkb5k6wk"
  ]);

  // Two turns at different timestamps must produce byte-identical system prompts for Prefix Prompt Caching!
  await withMockFetch(
    () => sseResponse(["好的呢！"]),
    async (calls) => {
      const r1 = await streamCompatibleChat(config, vault, {
        localTime: "2026/12/26 14:55:11",
        messages: [{ role: "user", content: "下午好" }]
      });
      await r1.text();
      const r2 = await streamCompatibleChat(config, vault, {
        localTime: "2026/12/26 15:02:49",
        messages: [
          { role: "user", content: "下午好" },
          { role: "assistant", content: "好的呢！" },
          { role: "user", content: "喝茶了吗" }
        ]
      });
      await r2.text();

      const sys1 = calls[0].body.messages[0].content;
      const sys2 = calls[1].body.messages[0].content;
      assert.equal(sys1, sys2, "system prompt must remain byte-identical across turns");
      assert.equal(sys1.includes("14:55"), false);
      assert.equal(sys1.includes("Vault Summary"), false);
      assert.equal(sys1.includes(longJournal), false, "long journal must be truncated");
      assert.equal(sys1.includes(longTopic), false, "long topic must be truncated");

      // Exact YYYY-MM-DD HH:mm timestamp is attached only to the latest user turn.
      assert.equal(calls[0].body.messages[1].content, "[2026-12-26 14:55] 下午好");
      assert.equal(calls[1].body.messages[1].content, "下午好");
      assert.equal(calls[1].body.messages[3].content, "[2026-12-26 15:02] 喝茶了吗");
    }
  );
});

test("Batch 3 voice: pure cloud API TTS, multi-segment emotion director (local + LLM), failover, PCM->WAV & STT", async () => {
  // 1. Sanitizer strips stage directions, tags, stickers, markdown & URLs cleanly.
  const cleaned = sanitizeTextForTts(
    "（开心地摇了摇尾巴）**早安主人！**快看 https://example.com <sticker:S1> <cloud_soul_memory>{\"title\":\"x\"}</cloud_soul_memory>"
  );
  assert.equal(cleaned.includes("摇了摇尾巴"), false);
  assert.equal(cleaned.includes("sticker"), false);
  assert.equal(cleaned.includes("cloud_soul_memory"), false);
  assert.equal(cleaned.includes("https://"), false);
  assert.ok(cleaned.includes("早安主人！"));
  assert.equal(sanitizeTextForTts("（轻轻抱住你）"), "（轻轻抱住你）");

  // 2. Local emotion director extracts multi-segment moods + inline vocal tags + late-night warmth.
  const plan = buildLocalDirectedSpeech(
    "（得意地叉腰哼了一声）哼……算你识相！\n\n（轻笑一声，压低声音凑近耳边）深夜还不睡，猫猫会心疼的哦。",
    { localHour: 5 }
  );
  assert.equal(plan.director, "local");
  assert.equal(plan.segments.length, 2);
  assert.ok(plan.segments[0].text.includes("<short pause>"));
  assert.ok(plan.segments[0].style.includes("tsundere"));
  assert.ok(plan.segments[0].style.includes("late-night"));
  assert.ok(plan.segments[1].text.startsWith("<giggle> "));
  assert.ok(plan.segments[1].style.includes("whispering"));
  assert.equal(plan.moodSummary, "傲娇打趣 → 轻声耳语");

  // 3. PCM -> WAV header check.
  const wav = wrapPcm16ToWav(new Uint8Array(100), 24000, 1);
  assert.equal(wav.byteLength, 144);
  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), "RIFF");
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), "WAVE");

  const ttsConfig = {
    enabled: true,
    autoPlay: true,
    provider: "gemini-tts",
    baseUrl: "https://generativelanguage.googleapis.com",
    apiKey: "gem-tts-key",
    model: "gemini-3.8-flash-tts",
    voiceId: "Leda",
    baseStyle: "sweet young Chinese female companion",
    emotionMode: "local",
    fallback: {
      type: "openai-tts",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "openai-backup-key",
      model: "tts-1",
      voiceId: "nova"
    }
  };

  // 4. Primary Gemini 3.8 TTS succeeds with multi-segment speech_metadata.style + PCM->WAV wrapping.
  const fakePcmB64 = Buffer.from(new Uint8Array(128)).toString("base64");
  const primaryRes = await synthesizeSpeechWithFailover(
    ttsConfig,
    "（轻笑一声，压低声音）早安主人！",
    async (url, init) => {
      assert.equal(String(url), "https://generativelanguage.googleapis.com/v1beta/interactions");
      assert.equal(init.headers["x-goog-api-key"], "gem-tts-key");
      const body = JSON.parse(String(init.body));
      assert.equal(body.generation_config.speech_config[0].voice, "Leda");
      assert.ok(body.input[0].content[0].text.includes("<giggle>"));
      assert.ok(body.input[0].content[0].annotations[0].style.includes("whispering"));
      return new Response(
        JSON.stringify({
          steps: [
            {
              type: "model_output",
              content: [{ type: "audio", mime_type: "audio/L16;codec=pcm;rate=24000", data: fakePcmB64 }]
            }
          ]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    },
    { localHour: 5 }
  );
  assert.equal(primaryRes.ok, true);
  assert.equal(primaryRes.track, "primary");
  assert.equal(primaryRes.director, "local");
  assert.equal(primaryRes.moodSummary, "轻声耳语");
  assert.equal(primaryRes.contentType, "audio/wav");
  assert.equal(String.fromCharCode(...primaryRes.audio.slice(0, 4)), "RIFF");

  // 5. Primary fails (503) -> auto failover to OpenAI-compatible backup TTS.
  let callIdx = 0;
  const failoverRes = await synthesizeSpeechWithFailover(
    ttsConfig,
    "备轨切换测试。",
    async (url, init) => {
      callIdx += 1;
      if (callIdx === 1) return new Response("overloaded", { status: 503 });
      assert.equal(String(url), "https://api.openai.com/v1/audio/speech");
      assert.equal(init.headers.authorization, "Bearer openai-backup-key");
      return new Response(new Uint8Array(256), {
        status: 200,
        headers: { "content-type": "audio/mpeg" }
      });
    }
  );
  assert.equal(failoverRes.ok, true);
  assert.equal(failoverRes.track, "fallback");
  assert.equal(failoverRes.contentType, "audio/mpeg");

  // 6. Both fail -> silent degradation (never throws).
  const silentRes = await synthesizeSpeechWithFailover(
    { ...ttsConfig, fallback: { type: "none" } },
    "静默降级。",
    async () => {
      throw new Error("network down");
    }
  );
  assert.equal(silentRes.ok, false);
  assert.equal(silentRes.fallback, "silent");
  assert.deepEqual(silentRes.tried, ["primary:gemini-tts"]);

  // 7. LLM emotion director produces directed segments & falls back cleanly on error.
  const runtimeCfg = {
    schemaVersion: 1,
    auth: { enabled: false, authVersion: 1 },
    llm: {
      primary: {
        id: "primary",
        name: "主模型",
        baseUrl: "https://api.primary.test/v1",
        apiKey: "k1",
        model: "gpt-4o-mini",
        enabled: true
      },
      fallbacks: [
        {
          id: "flash",
          name: "Gemini Flash",
          baseUrl: "https://api.flash.test/v1",
          apiKey: "k2",
          model: "gemini-3.5-flash-lite",
          enabled: true
        }
      ],
      retryPolicy: createDefaultPwaRetryPolicy(),
      allowClientModelSwitch: true
    },
    features: { allowAutoMemoryCard: true, allowImageUpload: true, allowHandoffWrite: true },
    tts: { ...ttsConfig, emotionMode: "llm" },
    stt: { enabled: true, endpointId: "flash" },
    updatedAt: "2026-12-27T05:30:00.000Z",
    updatedByDevice: "test"
  };

  const llmPlan = await directSpeechWithLlm(
    runtimeCfg,
    "（耳朵红红地低头）笨蛋主人……快去休息啦。",
    { baseStyle: ttsConfig.baseStyle, localHour: 5 },
    async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  segments: [
                    {
                      text: "<sigh> 笨蛋主人 <short pause> 快去休息啦。",
                      style: "shy, flustered yet tenderly caring, soft late-night whisper",
                      mood: "害羞心疼"
                    }
                  ]
                })
              }
            }
          ]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
  );
  assert.equal(llmPlan.director, "llm");
  assert.equal(llmPlan.moodSummary, "害羞心疼");
  assert.ok(llmPlan.segments[0].text.includes("<sigh>"));

  const cap = summarizeVoiceCapabilities(runtimeCfg);
  assert.equal(cap.ttsEnabled, true);
  assert.equal(cap.ttsProvider, "gemini-tts");
  assert.equal(cap.ttsEmotionMode, "llm");
  assert.equal(cap.ttsFallbackType, "openai-tts");
  assert.equal(cap.sttEnabled, true);
  assert.equal(JSON.stringify(cap).includes("gem-tts-key"), false);
  assert.equal(JSON.stringify(cap).includes("openai-backup-key"), false);

  // 8. STT transcription selects configured endpoint, sends input_audio, and strips surrounding quotes.
  const sttRes = await transcribeAudioWithLlm(
    runtimeCfg,
    new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
    "audio/mp4",
    async (url, init) => {
      assert.equal(String(url), "https://api.flash.test/v1/chat/completions");
      const body = JSON.parse(String(init.body));
      assert.equal(body.model, "gemini-3.5-flash-lite");
      assert.equal(body.messages[0].content[1].type, "input_audio");
      assert.equal(body.messages[0].content[1].input_audio.format, "mp4");
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "「猫猫早安，今天测试语音！」" } }] }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
  );
  assert.equal(sttRes.ok, true);
  assert.equal(sttRes.endpointId, "flash");
  assert.equal(sttRes.text, "猫猫早安，今天测试语音！");

  // 9. Expression probability config & prompt directives
  const defaultExpr = resolveExpressionConfig(runtimeCfg);
  assert.equal(defaultExpr.stickerProbability, 45);
  assert.equal(defaultExpr.stageDirectionLevel, "none");
  assert.equal(defaultExpr.replyCadence, "burst");
  assert.equal(defaultExpr.replyLength, "medium");
  assert.equal(defaultExpr.emojiPolicy, "minimal");
  const defaultStyleSection = buildExpressionStyleSection(defaultExpr);
  assert.ok(defaultStyleSection.includes("严格禁止任何括号动作"));
  assert.ok(defaultStyleSection.includes("一句话能顺顺当当讲完就直接发 1 条"));

  const customCfg = {
    ...runtimeCfg,
    expression: {
      stickerProbability: 80,
      voiceAutoMode: "emotional",
      voiceAutoProbability: 70,
      stageDirectionLevel: "vivid",
      replyCadence: "single",
      replyLength: "free",
      emojiPolicy: "ban",
      autoMemorySensitivity: "low",
      proactiveDailyCap: 3,
      quietHoursStart: "23:00",
      quietHoursEnd: "08:00"
    }
  };
  const customCap = summarizeVoiceCapabilities(customCfg);
  assert.equal(customCap.expression.stickerProbability, 80);
  assert.equal(customCap.expression.voiceAutoMode, "emotional");
  assert.equal(customCap.expression.stageDirectionLevel, "vivid");
  assert.equal(customCap.expression.replyCadence, "single");
  assert.equal(customCap.expression.replyLength, "free");
  assert.equal(customCap.expression.emojiPolicy, "ban");

  const sampleCatalog = [{ code: "S1", id: "ast-1", sha256: "a".repeat(64), filename: "s1.png", cue: "开心" }];
  assert.equal(buildStickerInstruction(sampleCatalog, 0), "");
  assert.ok(buildStickerInstruction(sampleCatalog, 15).includes("15%"));
  assert.ok(buildStickerInstruction(sampleCatalog, 80).includes("80%"));

  const multiCatalog = [
    ...sampleCatalog,
    { code: "S2", id: "ast-2", sha256: "b".repeat(64), filename: "s2.png", cue: "傲娇" }
  ];
  const multiStickerPrompt = buildStickerInstruction(multiCatalog, 40);
  assert.ok(multiStickerPrompt.includes("<sticker:编号>"));
  assert.equal(multiStickerPrompt.includes("<sticker:S1>"), false);
  assert.ok(multiStickerPrompt.includes("避免偷懒总选第一张"));

  const styleSection = buildExpressionStyleSection(customCfg.expression);
  assert.ok(styleSection.includes("小剧场模式"));
  assert.ok(styleSection.includes("重大里程碑"));
  assert.ok(styleSection.includes("禁止在正文里使用任何系统彩色 Emoji"));
});

test("T16 T19 Batch 3 Part 2 Web Push: RFC 8291 round-trip decryption, VAPID ES256 verification, quiet hours, API routes & Cron", async () => {
  // 1. Generate real P-256 VAPID keypair + UA ECDH keypair
  const vapidPair = await crypto.webcrypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const vapidPubRaw = new Uint8Array(await crypto.webcrypto.subtle.exportKey("raw", vapidPair.publicKey));
  const vapidPublicKey = bytesToBase64Url(vapidPubRaw);
  const vapidPrivJwk = await crypto.webcrypto.subtle.exportKey("jwk", vapidPair.privateKey);
  const vapidPrivateKeyJwk = {
    kty: "EC",
    crv: "P-256",
    x: vapidPrivJwk.x,
    y: vapidPrivJwk.y,
    d: vapidPrivJwk.d
  };

  // 2. Verify VAPID ES256 JWT signature cryptographically
  const { authorization, jwt } = await buildVapidAuthHeader({
    endpoint: "https://web.push.apple.com/QM12345",
    subject: "mailto:cloudsoul@localhost",
    vapidPublicKey,
    vapidPrivateKeyJwk,
    nowMs: Date.parse("2026-12-27T06:00:00.000Z")
  });
  assert.ok(authorization.startsWith(`vapid t=${jwt}, k=${vapidPublicKey}`));
  const [hPart, pPart, sPart] = jwt.split(".");
  const jwtPayload = JSON.parse(Buffer.from(pPart, "base64url").toString("utf8"));
  assert.equal(jwtPayload.aud, "https://web.push.apple.com");
  assert.equal(jwtPayload.sub, "mailto:notifications@cloudsoul.app");
  const sigVerified = await crypto.webcrypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    vapidPair.publicKey,
    base64UrlToBytes(sPart),
    new TextEncoder().encode(`${hPart}.${pPart}`)
  );
  assert.equal(sigVerified, true);

  // 3. Encrypt payload per RFC 8291 and independently decrypt with UA private key!
  const uaPair = await crypto.webcrypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  );
  const uaPubRaw = new Uint8Array(await crypto.webcrypto.subtle.exportKey("raw", uaPair.publicKey));
  const authSecret = crypto.webcrypto.getRandomValues(new Uint8Array(16));
  const originalJson = JSON.stringify({ title: "白洲月", body: "午后记得喝水呀～", url: "/?personaId=luna" });
  const encrypted = await encryptWebPushPayload(
    { p256dh: bytesToBase64Url(uaPubRaw), auth: bytesToBase64Url(authSecret) },
    new TextEncoder().encode(originalJson)
  );
  async function decryptPush(encrypted) {
    // Parse aes128gcm header: salt(16) || rs(4) || idlen(1) || asPub(65) || ciphertext
    const salt = encrypted.subarray(0, 16);
    const rs = new DataView(encrypted.buffer, encrypted.byteOffset + 16, 4).getUint32(0, false);
    const keyLen = encrypted[20];
    assert.equal(rs, 4096);
    assert.equal(keyLen, 65);
    const asPubRaw = encrypted.subarray(21, 86);
    const ciphertext = encrypted.subarray(86);

    const asPubKey = await crypto.webcrypto.subtle.importKey(
      "raw",
      asPubRaw,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      []
    );
    const sharedSecret = new Uint8Array(
      await crypto.webcrypto.subtle.deriveBits({ name: "ECDH", public: asPubKey }, uaPair.privateKey, 256)
    );
    const hmac = async (k, d) => {
      const key = await crypto.webcrypto.subtle.importKey("raw", k, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      return new Uint8Array(await crypto.webcrypto.subtle.sign("HMAC", key, d));
    };
    const concat = (...arrs) => {
      const out = new Uint8Array(arrs.reduce((s, a) => s + a.length, 0));
      let o = 0;
      for (const a of arrs) { out.set(a, o); o += a.length; }
      return out;
    };
    const enc = new TextEncoder();
    const prkKey = await hmac(authSecret, sharedSecret);
    const ikm = (await hmac(prkKey, concat(enc.encode("WebPush: info\0"), uaPubRaw, asPubRaw, new Uint8Array([1])))).subarray(0, 32);
    const prk = await hmac(salt, ikm);
    const cek = (await hmac(prk, concat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).subarray(0, 16);
    const nonce = (await hmac(prk, concat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).subarray(0, 12);
    const aesKey = await crypto.webcrypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["decrypt"]);
    const plainPadded = new Uint8Array(
      await crypto.webcrypto.subtle.decrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, aesKey, ciphertext)
    );
    assert.equal(plainPadded[plainPadded.length - 1], 0x02);
    const decryptedJson = new TextDecoder().decode(plainPadded.subarray(0, plainPadded.length - 1));
    return decryptedJson;
  }
  const decryptedJson = await decryptPush(encrypted);
  assert.equal(decryptedJson, originalJson);

  // 4. Quiet hours & proactive gate logic
  // 2026-12-27 16:00Z = 2026-12-28 00:00 UTC+8 (inside 23:30-08:30 quiet hours)
  assert.equal(isWithinQuietHours(Date.parse("2026-12-27T16:00:00.000Z"), 480, "23:30", "08:30"), true);
  // 2026-12-27 06:00Z = 2026-12-27 14:00 UTC+8 (outside quiet hours)
  assert.equal(isWithinQuietHours(Date.parse("2026-12-27T06:00:00.000Z"), 480, "23:30", "08:30"), false);

  // 5. Worker /api/push/* routes + Cron end-to-end test
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const baseCfg = makeConfig();
  const pushCfg = {
    ...baseCfg,
    auth: { enabled: false, authVersion: 1 },
    expression: {
      stickerProbability: 45,
      voiceAutoMode: "manual",
      voiceAutoProbability: 60,
      stageDirectionLevel: "balanced",
      autoMemorySensitivity: "high",
      proactiveDailyCap: 2,
      quietHoursStart: "23:30",
      quietHoursEnd: "08:30"
    },
    webPush: {
      enabled: true,
      subject: "mailto:cloudsoul@localhost",
      vapidPublicKey,
      vapidPrivateKeyJwk,
      cooldownMinutes: 300,
      timezoneOffsetMinutes: 480
    }
  };
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(pushCfg, MASTER_KEY)));
  seedPersona(bucket, makeVault().persona);
  const env = makeWorkerEnv(bucket);

  const subRes = await callWorker(
    env,
    "/api/push/subscribe",
    jsonInit("POST", {
      subscription: {
        endpoint: "https://web.push.apple.com/test-device-1",
        keys: { p256dh: bytesToBase64Url(uaPubRaw), auth: bytesToBase64Url(authSecret) }
      },
      deviceLabel: "iPhone 16 Pro",
      personaId: "luna"
    })
  );
  assert.equal(subRes.res.status, 200, subRes.text);
  assert.equal(subRes.body.subscriptionCount, 1);

  const statusRes = await callWorker(env, "/api/push/status");
  assert.equal(statusRes.res.status, 200);
  assert.equal(statusRes.body.enabled, true);
  assert.equal(statusRes.body.vapidPublicKey, vapidPublicKey);
  assert.equal(statusRes.body.subscriptionCount, 1);
  assert.equal(statusRes.text.includes(vapidPrivateKeyJwk.d), false);

  // T16: both AI and quick tests must stay within the explicit persona binding.
  const bound = (await listPushSubscriptions(bucket, "cloud-soul"))[0];
  const other = { ...bound, id: "other", personaId: "other", endpoint: "https://web.push.apple.com/other" };
  const legacy = { ...bound, id: "legacy", personaId: undefined, endpoint: "https://web.push.apple.com/legacy" };
  const subKey = "cloud-soul/pwa/push-subscriptions.json";
  bucket.seed(subKey, JSON.stringify({ subscriptions: [bound, other, legacy] }));
  seedPersona(bucket, { ...makeVault().persona, id: "other", deleted: true });
  await withMockFetch(() => new Response("", { status: 201 }), async (calls) => {
    for (const personaId of ["other", "missing"]) {
      const blocked = await callWorker(env, "/api/push/test", jsonInit("POST", { mode: "ai", personaId }));
      assert.equal(blocked.res.status, 404);
    }
    assert.equal(calls.length, 0);
    const quick = await callWorker(env, "/api/push/test", jsonInit("POST", { mode: "quick", personaId: "luna" }));
    assert.equal(quick.body.delivered, 1);
    assert.equal(quick.body.needsRebind, 1);
    assert.deepEqual(calls.map((c) => c.url), [bound.endpoint]);
    const payload = JSON.parse(await decryptPush(new Uint8Array(calls[0].init.body)));
    assert.deepEqual(payload, { privacyMode: "private", title: "CloudSoul", body: "有一条新的陪伴消息。", url: "/" });
  });
  const gone = await broadcastWebPush(bucket, "cloud-soul", pushCfg,
    { title: "title", body: "body", url: "/", personaId: "luna" },
    { fetchImpl: async () => {
      await upsertPushSubscription(bucket, "cloud-soul", { ...bound, personaId: "other" });
      return new Response("", { status: 410 });
    } });
  assert.equal(gone.removedGone, 0);
  assert.equal((await listPushSubscriptions(bucket, "cloud-soul")).length, 3);
  await upsertPushSubscription(bucket, "cloud-soul", bound);
  // Cron during quiet hours (00:00 Beijing) -> short-circuits with 0 fetch calls
  let fetchCount = 0;
  const quietRun = await runProactivePushCron(env, {
    nowMs: Date.parse("2026-12-27T16:00:00.000Z"),
    fetchImpl: async () => {
      fetchCount += 1;
      return new Response("", { status: 201 });
    }
  });
  assert.equal(quietRun.sent, false);
  assert.equal(quietRun.reason, "quiet_hours");
  assert.equal(fetchCount, 0);

  // Cron during daytime (14:00 Beijing) -> calls LLM, appends to R2 cloud session, sends Web Push, updates push-state!
  const dayRun = await runProactivePushCron(env, {
    nowMs: Date.parse("2026-12-27T06:00:00.000Z"),
    fetchImpl: async (url) => {
      fetchCount += 1;
      const u = String(url);
      if (u.includes("/chat/completions")) {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: "午后啦，记得起来喝口水歇歇眼睛哦～" } }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (u.includes("web.push.apple.com")) {
        return new Response("", { status: 201 });
      }
      return new Response("unexpected", { status: 500 });
    }
  });
  assert.equal(dayRun.sent, true);
  assert.equal(dayRun.delivered, 1);
  assert.ok(dayRun.sessionId);
  assert.equal(dayRun.preview, undefined);
  assert.equal((await (await bucket.get("cloud-soul/pwa/push-state.json")).text()).includes("午后啦"), false);
  assert.equal(fetchCount, 2);

  const stateAfter = await readPushDeliveryState(bucket, "cloud-soul", 480, Date.parse("2026-12-27T06:05:00.000Z"));
  assert.equal(stateAfter.sentToday, 1);
  assert.equal(stateAfter.lastSessionId, dayRun.sessionId);

  // Immediate re-run 30 minutes later -> skipped by cooldown!
  const cooldownRun = await runProactivePushCron(env, {
    nowMs: Date.parse("2026-12-27T06:30:00.000Z"),
    fetchImpl: async () => {
      throw new Error("should not call fetch during cooldown");
    }
  });
  assert.equal(cooldownRun.sent, false);
  assert.equal(cooldownRun.reason, "push_cooldown");

  // v0.5: a device can opt into two roles; disabled roles never trigger generation.
  assert.equal(stateAfter.byPersona.luna.sentToday, 1);
  seedPersona(bucket, { ...makeVault().persona, id: "second" });
  const bind = ids => callWorker(env, "/api/push/subscribe", jsonInit("POST", {
    subscription: { endpoint: bound.endpoint, keys: bound.keys },
    personaId: "luna", personaIds: ids
  }));
  assert.equal((await bind(["luna", "missing"])).res.status, 400);
  assert.equal((await bind(["luna", "second"])).res.status, 200);
  const roles = { luna: { proactiveEnabled: false }, second: { proactiveDailyCap: 1 } };
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt({
    ...pushCfg, expression: { ...pushCfg.expression, personas: roles }
  }, MASTER_KEY)));
  const multiRun = await runProactivePushCron(env, {
    nowMs: Date.parse("2026-12-27T12:00:00Z"),
    fetchImpl: async url => String(url).includes("/chat/completions")
      ? Response.json({ choices: [{ message: { content: "How was your day?" } }] })
      : new Response("", { status: 201 })
  });
  assert.equal(multiRun.personaId, "second");
  assert.equal(multiRun.delivered, 1);
  const afterBoth = await readPushDeliveryState(bucket, "cloud-soul", 480, Date.parse("2026-12-27T12:05:00Z"));
  assert.equal(afterBoth.sentToday, 2);
  assert.equal(afterBoth.byPersona.second.sentToday, 1);
  assert.equal(afterBoth.byPersona.luna.sentToday, 1);
  const tomorrow = await readPushDeliveryState(bucket, "cloud-soul", 480, Date.parse("2026-12-28T06:00:00Z"));
  assert.equal(tomorrow.byPersona.second.sentToday, 0);
  assert.ok(tomorrow.byPersona.second.lastPushAt);
  assert.equal((await bind(["luna"])).res.status, 200);
  assert.equal((await listPushSubscriptions(bucket, "cloud-soul"))[0].personaIds, undefined);

  // Unsubscribe cleanly removes device
  const unsubRes = await callWorker(
    env,
    "/api/push/unsubscribe",
    jsonInit("POST", { endpoint: "https://web.push.apple.com/test-device-1" })
  );
  assert.equal(unsubRes.res.status, 200);
  assert.equal(unsubRes.body.removed, true);
  assert.deepEqual((await listPushSubscriptions(bucket, "cloud-soul")).map((s) => s.id), ["other", "legacy"]);

  // Gate sanity check
  const gateDenied = evaluateProactivePushGate({
    config: pushCfg,
    subscriptionsCount: 0,
    deliveryState: stateAfter,
    nowMs: Date.parse("2026-12-27T12:00:00.000Z")
  });
  assert.equal(gateDenied.eligible, false);
  assert.equal(gateDenied.reason, "no_subscriptions");

  // 6. Qwen3-TTS cloud synthesis via DashScope multimodal-generation + OSS audio URL fetch
  const fakeQwenWav = new Uint8Array(128);
  fakeQwenWav.set([0x52, 0x49, 0x46, 0x46], 0);
  const qwenSynth = await synthesizeSpeechWithFailover(
    {
      enabled: true,
      autoPlay: false,
      provider: "qwen-tts",
      baseUrl: "https://dashscope.aliyuncs.com",
      apiKey: "sk-qwen-test",
      model: "qwen3-tts-instruct-flash",
      voiceId: "Cherry",
      baseStyle: "清透少女",
      emotionMode: "local"
    },
    "（开心晃尾巴）主人回来啦！",
    async (url, init) => {
      const u = String(url);
      if (u.includes("/multimodal-generation/generation")) {
        const body = JSON.parse(String(init.body));
        assert.equal(body.model, "qwen3-tts-instruct-flash");
        assert.equal(body.input.voice, "Cherry");
        assert.ok(body.input.instructions);
        return new Response(
          JSON.stringify({ output: { audio: { url: "https://oss.qwen.test/audio.wav" } } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      assert.equal(u, "https://oss.qwen.test/audio.wav");
      return new Response(fakeQwenWav, { status: 200, headers: { "content-type": "audio/wav" } });
    }
  );
  assert.equal(qwenSynth.ok, true);
  assert.equal(qwenSynth.provider, "qwen-tts:qwen3-tts-instruct-flash");
  assert.equal(qwenSynth.contentType, "audio/wav");
});

test("Social Hub, Per-Persona Directed Relationship Graph, Group Chat Relay, Group->DM Bridge & Per-Persona Voices", async () => {
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const config = makeConfig({
    auth: { enabled: false, authVersion: 1 },
    tts: {
      enabled: true,
      autoPlay: false,
      provider: "gemini-tts",
      baseUrl: "https://generativelanguage.googleapis.com",
      apiKey: "global-tts-key",
      model: "gemini-3.8-flash-tts",
      voiceId: "Kore",
      baseStyle: "默认温柔",
      emotionMode: "local",
      personaVoices: {
        luna: {
          provider: "qwen-tts",
          baseUrl: "https://dashscope.aliyuncs.com",
          apiKey: "luna-qwen-key",
          model: "qwen3-tts-instruct-flash",
          voiceId: "vd-luna-custom",
          baseStyle: "活泼软萌猫娘"
        }
      }
    }
  });
  config.auth = { enabled: false, authVersion: 1 };
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));

  const lunaCard = {
    ...makeVault().persona,
    id: "luna",
    name: "Luna",
    displayName: "白洲月",
    systemPrompt: "你是白洲月，温柔又带点小傲娇的猫娘。"
  };
  const hoshiCard = {
    ...makeVault().persona,
    id: "hoshi",
    name: "Hoshi",
    displayName: "星野",
    systemPrompt: "你是星野，爽朗爱吐槽的元气伙伴。"
  };
  seedPersona(bucket, lunaCard);
  seedPersona(bucket, hoshiCard);

  // Seed strictly private core memories for each persona to verify ZERO cross-leak in group chat
  await saveMemory(bucket, "cloud-soul", {
    personaId: "luna",
    deviceId: "desktop-test",
    layer: "core",
    title: "白洲月的秘密约定",
    content: "LUNA_SECRET_TOKEN_991：最喜欢蓝色星星睡衣。"
  });
  await saveMemory(bucket, "cloud-soul", {
    personaId: "hoshi",
    deviceId: "desktop-test",
    layer: "core",
    title: "星野的私人日记",
    content: "HOSHI_SECRET_TOKEN_772：偷偷藏了草莓大福。"
  });

  const env = makeWorkerEnv(bucket);

  // 1. Per-persona voice resolution
  const lunaTts = resolvePersonaTtsConfig(config.tts, "luna");
  assert.equal(lunaTts?.provider, "qwen-tts");
  assert.equal(lunaTts?.voiceId, "vd-luna-custom");
  const hoshiTts = resolvePersonaTtsConfig(config.tts, "hoshi");
  assert.equal(hoshiTts?.provider, "gemini-tts");
  assert.equal(hoshiTts?.voiceId, "Kore");

  // 2. Per-persona directed relationship graph API (strict isolation + self-link dropped)
  const putLinks = await callWorker(
    env,
    "/api/social-links",
    jsonInit("PUT", {
      personaId: "luna",
      links: [
        {
          targetPersonaId: "hoshi",
          relationLabel: "欢喜冤家",
          callsign: "小星",
          attitude: "嘴上吐槽但其实很照顾她",
          familiarity: 78
        },
        {
          targetPersonaId: "luna",
          relationLabel: "自恋",
          familiarity: 100
        }
      ]
    })
  );
  assert.equal(putLinks.res.status, 200, putLinks.text);
  assert.equal(putLinks.body.socialGraph.links.length, 1);
  assert.equal(putLinks.body.socialGraph.links[0].targetPersonaId, "hoshi");

  const getHoshiLinks = await callWorker(env, "/api/social-links?personaId=hoshi");
  assert.equal(getHoshiLinks.res.status, 200);
  assert.equal(getHoshiLinks.body.socialGraph.links.length, 0);

  // 3. Create group chat + verify Social Hub overview returns both friends & group
  const createGrp = await callWorker(
    env,
    "/api/groups",
    jsonInit("POST", {
      name: "星云午茶会",
      scenePrompt: "午后客厅一起喝热可可聊天",
      memberPersonaIds: ["luna", "hoshi"],
      maxSpeakersPerTurn: 2,
      syncToDm: true
    })
  );
  assert.equal(createGrp.res.status, 201, createGrp.text);
  const groupId = createGrp.body.group.id;
  assert.ok(groupId.startsWith("grp-"));

  const hubRes = await callWorker(env, "/api/social-hub?tzOffset=480");
  assert.equal(hubRes.res.status, 200, hubRes.text);
  assert.equal(hubRes.body.friends.length, 2);
  assert.equal(hubRes.body.groups.length, 1);
  assert.equal(hubRes.body.groups[0].id, groupId);
  const hubLuna = hubRes.body.friends.find((f) => f.id === "luna");
  assert.equal(hubLuna.socialLinksCount, 1);

  // 4. Group chat single-SSE relay + strict per-persona vault isolation + @mention routing
  const [lunaVault, hoshiVault] = await Promise.all([
    loadPersonaVault(bucket, "cloud-soul", "luna"),
    loadPersonaVault(bucket, "cloud-soul", "hoshi")
  ]);
  const members = [
    {
      personaId: "luna",
      vault: lunaVault,
      socialGraph: putLinks.body.socialGraph
    },
    {
      personaId: "hoshi",
      vault: hoshiVault,
      socialGraph: { schemaVersion: 1, personaId: "hoshi", updatedAt: "", updatedByDevice: "", links: [] }
    }
  ];
  assert.deepEqual(extractMentionedMemberIds("快叫 @星野 和 @白洲月 过来！", members), ["hoshi", "luna"]);

  const capturedPrompts = [];
  let savedTurn = null;
  const sseRes = await streamGroupChat(
    config,
    createGrp.body.group,
    members,
    { content: "@白洲月 @星野 晚上吃火锅还是烧烤？", localTime: "2026/12/30 19:30:00" },
    {
      onCompleted: (turn) => {
        savedTurn = turn;
      },
      fetchImpl: async (_url, init) => {
        const reqBody = JSON.parse(String(init.body));
        const sys = reqBody.messages[0].content;
        capturedPrompts.push({ sys, messages: reqBody.messages });
        const isLuna = sys.includes("白洲月");
        const reply = isLuna ? "当然选番茄锅啦，小星肯定又想抢牛肉！" : "哼，我才没抢！明明是白洲月偷吃毛肚！";
        const chunk = `data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`;
        return new Response(chunk, {
          status: 200,
          headers: { "content-type": "text/event-stream" }
        });
      }
    }
  );
  assert.equal(sseRes.status, 200);
  const sseText = await sseRes.text();
  assert.ok(sseText.includes('"type":"plan"'));
  assert.ok(sseText.includes('"type":"speaker_start"'));
  assert.ok(sseText.includes('"type":"speaker_done"'));
  assert.ok(sseText.includes('"type":"done"'));
  assert.equal(capturedPrompts.length, 2);

  // Strict per-persona isolation verification!
  assert.ok(capturedPrompts[0].sys.includes("LUNA_SECRET_TOKEN_991"));
  assert.equal(capturedPrompts[0].sys.includes("HOSHI_SECRET_TOKEN_772"), false);
  assert.ok(capturedPrompts[0].sys.includes("欢喜冤家"));
  assert.ok(capturedPrompts[0].sys.includes("小星"));

  assert.ok(capturedPrompts[1].sys.includes("HOSHI_SECRET_TOKEN_772"));
  assert.equal(capturedPrompts[1].sys.includes("LUNA_SECRET_TOKEN_991"), false);
  // Speaker B (Hoshi) sees Speaker A's (Luna's) freshly generated reply in the same turn!
  const hoshiUserHistory = capturedPrompts[1].messages.map((m) => m.content).join("\n");
  assert.ok(hoshiUserHistory.includes("当然选番茄锅啦"));

  // Persist messages via PUT /api/groups/:id and verify Group -> Private DM Memory Bridge!
  assert.ok(savedTurn && savedTurn.newMessages.length === 3);
  const putMsgs = await callWorker(
    env,
    `/api/groups/${encodeURIComponent(groupId)}`,
    jsonInit("PUT", { messages: savedTurn.allMessages })
  );
  assert.equal(putMsgs.res.status, 200, putMsgs.text);
  assert.equal(putMsgs.body.group.messages.length, 3);

  const lunaDigests = await loadRecentGroupDigestsForPersona(bucket, "cloud-soul", "luna");
  assert.equal(lunaDigests.length, 1);
  assert.equal(lunaDigests[0].groupName, "星云午茶会");
  assert.ok(lunaDigests[0].summaryText.includes("火锅"));

  // Verify /api/vault includes socialGraph & recentGroupDigests for Luna
  const vaultRes = await callWorker(env, "/api/vault?personaId=luna");
  assert.equal(vaultRes.res.status, 200);
  assert.equal(vaultRes.body.vault.socialGraph.links.length, 1);
  assert.equal(vaultRes.body.vault.recentGroupDigests.length, 1);

  // Opt-out syncToDm: false immediately stops injecting group digests into DM!
  const optOutRes = await callWorker(
    env,
    `/api/groups/${encodeURIComponent(groupId)}`,
    jsonInit("PUT", { syncToDm: false })
  );
  assert.equal(optOutRes.res.status, 200);
  const digestsAfterOptOut = await loadRecentGroupDigestsForPersona(bucket, "cloud-soul", "luna");
  assert.equal(digestsAfterOptOut.length, 0);

  // Delete group cleanly
  const delGrp = await callWorker(env, `/api/groups/${encodeURIComponent(groupId)}`, { method: "DELETE" });
  assert.equal(delGrp.res.status, 200);
  assert.equal(delGrp.body.deleted, true);
});

test("Auto-summarized Social Graph + User Bond, Auto-Saved Memories (DM & Group), and Custom Group Avatar", async () => {
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const config = makeConfig({ auth: { enabled: false, authVersion: 1 } });
  config.auth = { enabled: false, authVersion: 1 };
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));

  const lunaCard = {
    ...makeVault().persona,
    id: "luna",
    name: "Luna",
    displayName: "白洲月",
    relationship: {
      intimacy: 88,
      relationshipLabel: "亲密伴侣",
      mood: "开心撒娇",
      impression: "最信任的大猫猫"
    },
    systemPrompt: "你是白洲月"
  };
  const miaoCard = {
    ...makeVault().persona,
    id: "miao",
    name: "Miao",
    displayName: "白栖澪",
    relationship: {
      intimacy: 62,
      relationshipLabel: "书阁好友",
      mood: "从容温和",
      impression: "爱听雨的搭档"
    },
    systemPrompt: "你是白栖澪"
  };
  seedPersona(bucket, lunaCard);
  seedPersona(bucket, miaoCard);
  const env = makeWorkerEnv(bucket);

  // 1. GET /api/social-links also returns user relationship bond
  const linksRes = await callWorker(env, "/api/social-links?personaId=luna");
  assert.equal(linksRes.res.status, 200);
  assert.equal(linksRes.body.relationship.relationshipLabel, "亲密伴侣");
  assert.equal(linksRes.body.relationship.intimacy, 88);

  // 2. Create group and test custom group avatar upload (PNG accepted, SVG rejected) + GET + DELETE
  const grpCreate = await callWorker(
    env,
    "/api/groups",
    jsonInit("POST", {
      name: "猫猫和小龙",
      memberPersonaIds: ["luna", "miao"],
      maxSpeakersPerTurn: 2,
      privacy: { allowPrivateAutoMemory: true, allowSocialEvolution: true, allowDmDigest: true }
    })
  );
  assert.equal(grpCreate.res.status, 201);
  const groupId = grpCreate.body.group.id;

  const badForm = new FormData();
  badForm.append("file", new File(["<svg><script>alert(1)</script></svg>"], "xss.svg", { type: "image/svg+xml" }));
  const badAvatarRes = await callWorker(env, `/api/groups/${encodeURIComponent(groupId)}/avatar`, {
    method: "POST",
    body: badForm
  });
  assert.equal(badAvatarRes.res.status, 400);

  const tinyPng = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89
  ]);
  const okForm = new FormData();
  okForm.append("file", new File([tinyPng], "avatar.png", { type: "image/png" }));
  const okAvatarRes = await callWorker(env, `/api/groups/${encodeURIComponent(groupId)}/avatar`, {
    method: "POST",
    body: okForm
  });
  assert.equal(okAvatarRes.res.status, 200, okAvatarRes.text);
  const avSha = okAvatarRes.body.group.avatarSha256;
  assert.match(avSha, /^[a-f0-9]{64}$/);

  const fetchAvRes = await worker.fetch(
    new Request(`https://pwa.test/api/groups/avatars/${avSha}`),
    env
  );
  assert.equal(fetchAvRes.status, 200);
  assert.equal(fetchAvRes.headers.get("content-type"), "image/png");
  assert.equal(fetchAvRes.headers.get("x-content-type-options"), "nosniff");

  const clearAvRes = await callWorker(env, `/api/groups/${encodeURIComponent(groupId)}/avatar`, {
    method: "DELETE"
  });
  assert.equal(clearAvRes.res.status, 200);
  assert.equal(clearAvRes.body.group.avatarSha256, undefined);

  // 3. Autonomous memory saving in Group Chat (strictly isolated per speaker!)
  const [lunaVault, miaoVault] = await Promise.all([
    loadPersonaVault(bucket, "cloud-soul", "luna"),
    loadPersonaVault(bucket, "cloud-soul", "miao")
  ]);
  const members = [
    {
      personaId: "luna",
      vault: lunaVault,
      socialGraph: { schemaVersion: 1, personaId: "luna", updatedAt: "", updatedByDevice: "", links: [] }
    },
    {
      personaId: "miao",
      vault: miaoVault,
      socialGraph: { schemaVersion: 1, personaId: "miao", updatedAt: "", updatedByDevice: "", links: [] }
    }
  ];
  const savedAutoRecords = [];
  let completedTurn = null;
  const grpStreamRes = await streamGroupChat(
    config,
    clearAvRes.body.group,
    members,
    { content: "@白洲月 @白栖澪 明天一起去吃提拉米苏吧！", localTime: "2026/12/30 02:00:00" },
    {
      onAutoSaveMemory: async (pid, proposal) => {
        const res = await saveMemory(bucket, "cloud-soul", {
          personaId: pid,
          deviceId: "mobile-pwa",
          layer: "journal",
          source: "auto",
          title: proposal.title,
          content: proposal.content,
          mood: proposal.mood,
          tags: proposal.tags,
          importance: proposal.importance
        }, { globalEnabled: true });
        savedAutoRecords.push({ pid, memory: res.memory });
        return res.memory;
      },
      onCompleted: (turn) => {
        completedTurn = turn;
      },
      fetchImpl: async (_url, init) => {
        const reqBody = JSON.parse(String(init.body));
        const sys = reqBody.messages[0].content;
        const isLuna = sys.startsWith("你是白洲月");
        const reply = isLuna
          ? '好呀！说好了明天去吃提拉米苏哦！<cloud_soul_memory>{"title":"2026-12-30 02:00 提拉米苏之约","mood":"期待","tags":["群聊","甜点"],"importance":4,"content":"和主人还有白栖澪约好明天一起去吃提拉米苏。"}</cloud_soul_memory>'
          : '听起来不错，前辈记得别把奶油沾到尾巴上。<cloud_soul_memory>{"title":"2026-12-30 02:00 甜点小聚计划","mood":"温和","tags":["群聊","计划"],"importance":4,"content":"大家约好明天一起去吃提拉米苏，前辈看起来很开心。"}</cloud_soul_memory>';
        return new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`,
          { status: 200, headers: { "content-type": "text/event-stream" } }
        );
      }
    }
  );
  const grpSse = await grpStreamRes.text();
  // Raw protocol tags are NEVER leaked into SSE deltas
  assert.equal(grpSse.includes("<cloud_soul_memory>"), false);
  assert.ok(grpSse.includes('"type":"memory_auto_saved"'));
  assert.equal(savedAutoRecords.length, 2);
  assert.equal(savedAutoRecords[0].pid, "luna");
  assert.equal(savedAutoRecords[0].memory.source, "auto");
  assert.equal(savedAutoRecords[1].pid, "miao");
  assert.equal(savedAutoRecords[1].memory.source, "auto");

  // Strict per-persona isolation: Luna has ONLY Luna's memory, Miao has ONLY Miao's memory
  const [lunaAfter, miaoAfter] = await Promise.all([
    loadPersonaVault(bucket, "cloud-soul", "luna"),
    loadPersonaVault(bucket, "cloud-soul", "miao")
  ]);
  assert.ok(lunaAfter.memories.some((m) => m.title.includes("提拉米苏之约") && m.source === "auto"));
  assert.equal(lunaAfter.memories.some((m) => m.title.includes("甜点小聚计划")), false);
  assert.ok(miaoAfter.memories.some((m) => m.title.includes("甜点小聚计划") && m.source === "auto"));
  assert.equal(miaoAfter.memories.some((m) => m.title.includes("提拉米苏之约")), false);

  // 4. Automatic Social Graph evolution from group chat!
  assert.ok(completedTurn);
  const groupWithMsgs = { ...clearAvRes.body.group, messages: completedTurn.allMessages };
  const evo = await evolveGroupSocialGraphs(
    config,
    bucket,
    "cloud-soul",
    groupWithMsgs,
    [
      { personaId: "luna", displayName: "白洲月", socialGraph: members[0].socialGraph },
      { personaId: "miao", displayName: "白栖澪", socialGraph: members[1].socialGraph }
    ],
    {
      deviceId: "mobile-pwa",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    updates: [
                      {
                        fromPersonaId: "luna",
                        targetPersonaId: "miao",
                        relationLabel: "机灵后辈",
                        callsign: "小澪",
                        familiarity: 74,
                        attitude: "爱温和调侃自己，但相处起来很默契"
                      },
                      {
                        fromPersonaId: "miao",
                        targetPersonaId: "luna",
                        relationLabel: "傲娇前辈",
                        callsign: "前辈",
                        familiarity: 76,
                        attitude: "一提到甜点就尾巴摇不停的可爱前辈"
                      }
                    ]
                  })
                }
              }
            ]
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
    }
  );
  assert.equal(evo.updatedPersonas.length, 2);

  const lunaGraphAfter = await callWorker(env, "/api/social-links?personaId=luna");
  assert.equal(lunaGraphAfter.body.socialGraph.links.length, 1);
  assert.equal(lunaGraphAfter.body.socialGraph.links[0].callsign, "小澪");
  assert.equal(lunaGraphAfter.body.socialGraph.links[0].relationLabel, "机灵后辈");

  const miaoGraphAfter = await callWorker(env, "/api/social-links?personaId=miao");
  assert.equal(miaoGraphAfter.body.socialGraph.links.length, 1);
  assert.equal(miaoGraphAfter.body.socialGraph.links[0].callsign, "前辈");
  assert.equal(miaoGraphAfter.body.socialGraph.links[0].relationLabel, "傲娇前辈");

  // 5. Group Chat supports multimodal image attachments & user stickers cleanly
  let capturedGroupContent = null;
  const imgDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
  const mediaGrpRes = await streamGroupChat(
    config,
    clearAvRes.body.group,
    members,
    {
      content: "",
      images: [{ dataUrl: imgDataUrl, name: "cake.png" }],
      stickers: [{ assetId: "ast-sticker-1", label: "开心" }],
      targetSpeakerId: "luna",
      localTime: "2026/12/30 18:30:00"
    },
    {
      fetchImpl: async (_url, init) => {
        const reqBody = JSON.parse(String(init.body));
        capturedGroupContent = reqBody.messages[reqBody.messages.length - 1].content;
        return new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content: "哇，这块蛋糕看着好好吃！" } }] })}\n\ndata: [DONE]\n\n`,
          { status: 200, headers: { "content-type": "text/event-stream" } }
        );
      }
    }
  );
  assert.equal(mediaGrpRes.status, 200);
  const mediaSse = await mediaGrpRes.text();
  assert.ok(mediaSse.includes("蛋糕看着好好吃"));
  assert.ok(Array.isArray(capturedGroupContent), "group user turn with image must emit multimodal parts");
  assert.ok(capturedGroupContent.some((p) => p.type === "image_url" && p.image_url.url === imgDataUrl));
  assert.ok(capturedGroupContent[0].text.includes("[发送了表情包：开心]"));
});

test("T01 T02 T03 T04 Worker rejects unauthorized model tags in private and group chat before saving", async () => {
  for (const scenario of ["disabled", "conflict", "missing", "global", "request", "core"]) {
    const bucket = new FakeBucket();
    const env = makeWorkerEnv(bucket);
    const config = makeConfig({ auth: { enabled: false }, features: { allowAutoMemoryCard: scenario !== "global" },
      expression: { autoMemorySensitivity: scenario === "missing" ? "medium" : "low" },
      backgroundPolicy: undefined });
    bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
    const p = makeVault().persona;
    if (scenario === "disabled") p.autoMemory.enabled = false;
    if (scenario === "missing") delete p.autoMemory;
    if (scenario === "conflict") p.memoryPolicy = { autoMemoryEnabled: false };
    const requestEnabled = scenario !== "request";
    assert.equal(resolveAutoMemoryPermission(p, config.features.allowAutoMemoryCard, requestEnabled).effectiveEnabled, scenario === "core");
    seedPersona(bucket, p);
    seedPersona(bucket, { ...p, id: "other", name: "Other", displayName: "Other" });
    const group = await callWorker(env, "/api/groups", jsonInit("POST", { name: "Group", memberPersonaIds: ["luna", "other"] }));
    assert.equal(group.res.status, 201, group.text);
    const tag = JSON.stringify({ title: "标题", content: "私密内容", layer: scenario === "core" ? "core" : "journal" });
    await withMockFetch(() => sseResponse(["hello<cloud_soul_mem", "ory>" + tag + "</cloud_soul_memory>"]), async (calls) => {
      const dm = await callWorker(env, "/api/chat", jsonInit("POST", { personaId: "luna", autoMemoryEnabled: requestEnabled,
        messages: [{ role: "user", content: "hi" }] }));
      const chat = await callWorker(env, "/api/groups/" + group.body.group.id + "/chat",
        jsonInit("POST", { content: "@露娜 hi", autoMemoryEnabled: requestEnabled }));
      for (const result of [dm, chat]) {
        assert.equal(result.res.status, 200, result.text);
        assert.match(result.text, /hello/);
        assert.doesNotMatch(result.text, /cloud_soul_memory|memory_auto_saved|memory_proposal|私密内容/);
      }
      assert.ok(calls.length >= 2);
      if (scenario !== "core") {
        for (const call of calls) assert.doesNotMatch(call.body.messages[0].content, /cloud_soul_memory/);
      }
    });
    assert.equal([...bucket.objects.keys()].some((key) => key.includes("/events/")), false, scenario);
  }
});

test("T04 saveMemory rechecks grants, protects manual titles and rejects automatic core writes", async () => {
  const bucket = new FakeBucket();
  const p = makeVault().persona;
  seedPersona(bucket, p);
  const input = { deviceId: "test", personaId: "luna", title: "约定", content: "原文" };
  const saved = await saveMemory(bucket, "cloud-soul", { ...input, source: "user", layer: "core" });
  const attempt = (patch, permission = { globalEnabled: true }) =>
    saveMemory(bucket, "cloud-soul", { ...input, source: "auto", content: "自动", ...patch }, permission);
  await assert.rejects(attempt({ layer: "core" }), { code: "CORE_FORBIDDEN" });
  await assert.rejects(attempt({ id: saved.memory.id, layer: "journal" }), { code: "CORE_FORBIDDEN" });
  await assert.rejects(attempt({ title: "2026-12-30 09:00 约定" }), { code: "USER_MEMORY_PROTECTED" });
  await assert.rejects(attempt({}, { globalEnabled: false }), { code: "AUTO_MEMORY_DISABLED" });
  seedPersona(bucket, { ...p, autoMemory: { enabled: false } });
  await assert.rejects(attempt({ title: "new" }), { code: "AUTO_MEMORY_DISABLED" });
  const vault = await loadPersonaVault(bucket, "cloud-soul", p.id);
  assert.deepEqual(vault.memories.map((m) => m.content), ["原文"]);
});

test("T16 concurrent CAS subscription additions and removal preserve unrelated bindings", async () => {
  const bucket = new FakeBucket();
  const add = (id) => upsertPushSubscription(bucket, "cloud-soul", {
    endpoint: "https://example.test/" + id, keys: { p256dh: "abc", auth: "def" }, personaId: id
  });
  const first = await add("a");
  await Promise.all([add("b"), add("c"), removePushSubscription(bucket, "cloud-soul", first.subscription.id)]);
  assert.deepEqual((await listPushSubscriptions(bucket, "cloud-soul")).map((s) => s.personaId).sort(), ["b", "c"]);
});

test("T19 private push discards all names, previews, deep links and identifying tags", () => {
  const message = { title: "SECRET_NAME", body: "SECRET_BODY", url: "/?personaId=SECRET",
    tag: "SECRET_TAG", personaId: "SECRET_ID", sessionId: "SECRET_SESSION" };
  for (const mode of [undefined, "private", "invalid"]) {
    const safe = buildPushPayload(mode, message);
    assert.doesNotMatch(JSON.stringify(safe), /SECRET/);
    assert.equal(safe.title, "CloudSoul");
    assert.equal(safe.body, "有一条新的陪伴消息。");
  }
  assert.equal(buildPushPayload("persona_only", message).title, message.title);
  assert.equal(buildPushPayload("persona_only", message).body, "有一条新的陪伴消息。");
  assert.equal(buildPushPayload("preview", message).body, message.body);
});

test("T20 only granted endpoints are attempted on failure; group data and journals require separate consent", async () => {
  const policy = { enabled: true, maxDailyCalls: 10, allowGroupContext: false,
    allowedEndpointIds: { proactive: ["primary"], group_summary: ["primary"], rolling_summary: ["fallback-1"] } };
  const config = makeConfig({ backgroundPolicy: policy, summaryEndpointId: "primary" });
  const vault = makeVault();
  vault.memories = [{ layer: "journal", title: "PRIVATE_JOURNAL", content: "PRIVATE_BODY" }];
  assert.deepEqual(backgroundEndpoints(config, "group_summary"), []);
  assert.deepEqual(backgroundEndpoints(config, "dreaming"), []);
  assert.deepEqual(orderSummaryEndpoints(config).map((e) => e.id), ["fallback-1"]);
  await withMockFetch(() => new Response("error", { status: 503 }), async (calls) => {
    await assert.rejects(generateRollingSummary(config, vault, { chunk: [{ role: "user", content: "hi", images: [] }] }));
    assert.ok(calls.length > 0 && calls.every((c) => c.url.startsWith("https://fallback.test/")));
    calls.length = 0;
    await generateProactivePushMessage(config, vault);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /^https:\/\/primary\.test/);
    assert.doesNotMatch(calls[0].init.body, /PRIVATE/);
    policy.allowJournalContext = true;
    await generateProactivePushMessage(config, vault);
    assert.match(calls[1].init.body, /PRIVATE_JOURNAL/);
  });
  const bucket = new FakeBucket();
  bucket.seed(CONFIG_KEY, "broken");
  const fallback = await loadRuntimeConfig(makeWorkerEnv(bucket, { LLM_BASE_URL: "https://example.test", LLM_MODEL: "m" }));
  assert.equal(fallback.source, "env");
  assert.deepEqual(orderSummaryEndpoints(fallback.config), []);
  assert.equal(fallback.config.features.allowAutoMemoryCard, false);
});

test("T20 encrypted mobile policy edits preserve secrets, reject stale versions and share the UTC call budget", async () => {
  const bucket = new FakeBucket();
  const env = makeWorkerEnv(bucket);
  const config = makeConfig();
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  const login = await callWorker(env, "/api/auth/login", jsonInit("POST", { password: "phase1b-password" }));
  const init = jsonInit("POST", { privacyMode: "persona_only", updatedAt: config.updatedAt,
    backgroundPolicy: { ...config.backgroundPolicy, allowedEndpointIds: { proactive: ["primary"] }, maxDailyCalls: 1 } });
  init.headers.cookie = login.res.headers.get("set-cookie").split(";")[0];
  const result = await callWorker(env, "/api/config/policies", init);
  assert.equal(result.res.status, 200, result.text);
  assert.equal((await callWorker(env, "/api/config/policies", init)).res.status, 409);
  const current = (await loadRuntimeConfig(env)).config;
  assert.equal(current.webPush.privacyMode, "persona_only");
  assert.equal(current.llm.primary.apiKey, config.llm.primary.apiKey);
  const other = (await loadRuntimeConfig(env, { forceRefresh: true })).config;
  const outcomes = await Promise.allSettled([current, other].map((cfg) => reserveBackgroundCall(cfg, "proactive", "primary")));
  assert.equal(outcomes.filter((x) => x.status === "fulfilled").length, 1);
  bucket.seed(CONFIG_KEY, "broken");
  await assert.rejects(reserveBackgroundCall(current, "proactive", "primary"), /授权已变化/);
});

test("T04 mobile HTTP manual core requires confirmation, automated requests cannot use confirmation", async () => {
  const bucket = new FakeBucket();
  const env = makeWorkerEnv(bucket);
  seedPersona(bucket, makeVault().persona);
  const post = (extra) => callWorker(env, "/api/memories", jsonInit("POST", {
    personaId: "luna", title: "标题", content: "原文", layer: "core", ...extra
  }));
  assert.equal((await post({})).body.code, "CORE_CONFIRMATION_REQUIRED");
  assert.equal((await post({ confirmCore: true, source: "auto" })).body.code, "CORE_FORBIDDEN");
  assert.equal((await post({ confirmCore: true })).res.status, 201);
});

test("T01 Worker rechecks persona grant after the streaming response has started", async () => {
  const bucket = new FakeBucket();
  const env = makeWorkerEnv(bucket);
  const p = makeVault().persona;
  seedPersona(bucket, p);
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(makeConfig({ auth: { enabled: false } }), MASTER_KEY)));
  await withMockFetch(() => {
    seedPersona(bucket, { ...p, autoMemory: { enabled: false } });
    return sseResponse(['reply<cloud_soul_memory>{"title":"标题","content":"内容"}</cloud_soul_memory>']);
  }, async () => {
    const chat = await callWorker(env, "/api/chat", jsonInit("POST", {
      personaId: p.id, messages: [{ role: "user", content: "hi" }]
    }));
    assert.equal(chat.res.status, 200);
    assert.match(chat.text, /reply/);
    assert.doesNotMatch(chat.text, /memory_auto_saved/);
    assert.equal([...bucket.objects.keys()].some((k) => k.includes("/events/")), false);
  });
});

async function groupFixture() {
  clearRuntimeConfigCache();
  const bucket = new FakeBucket();
  const config = makeConfig({ auth: { enabled: false, authVersion: 1 } });
  config.auth = { enabled: false, authVersion: 1 };
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  for (const id of ["luna", "miao"]) seedPersona(bucket, { ...makeVault().persona, id, name: id });
  const group = await createGroup(bucket, "cloud-soul", { memberPersonaIds: ["luna", "miao"] });
  return { bucket, config, group, args: [bucket, "cloud-soul", group.id],
    key: `cloud-soul/pwa/groups/${group.id}/session.json` };
}
const groupMsg = i => ({ role: "user", id: "msg-" + i, content: "text " + i, ts: i, seq: 9999 });

test("CAS discriminants and legacy callback; migration uses original ETag and only maps DM privacy", async () => {
  const { bucket, key, group, args } = await groupFixture();
  assert.deepEqual(group.privacy, { allowDmDigest: false, allowSocialEvolution: false,
    allowPrivateAutoMemory: false, allowProactiveReference: false });
  const cas = cb => casWriteObject(bucket, "cas", cb, { contentType: "text/plain" });
  assert.equal(await cas(() => ({ body: "legacy", result: 1 })), 1);
  assert.equal(await cas(() => ({ kind: "write", body: "new", result: 2 })), 2);
  const version = bucket.versionSeq;
  assert.equal(await cas(() => ({ kind: "noop", result: 3 })), 3);
  await assert.rejects(cas(() => ({ kind: "conflict", reason: "stale" })), e => e.status === 409 && e.message === "stale");
  assert.equal(bucket.versionSeq, version);
  const old = { id: group.id, syncToDm: true, messages: [groupMsg(1), groupMsg(2)],
    rollingSummary: "old", summarizedCount: 99, summarizedUpToMessageId: "msg-1" };
  bucket.seed(key, JSON.stringify(old));
  const migrated = await loadGroupSession(...args);
  assert.equal(migrated.summarizedThroughSeq, 1);
  assert.deepEqual(migrated.privacy, { ...group.privacy, allowDmDigest: true });
  assert.deepEqual(migrated.messages.map(m => m.seq), [1, 2]);
  assert.equal(JSON.parse(bucket.text(key)).schemaVersion, 2);
  const original = JSON.stringify({ ...old, summarizedUpToMessageId: "missing" });
  bucket.seed(key, original);
  const etag = (await bucket.head(key)).etag;
  bucket.put = async (_, __, opts) => { assert.equal(opts.onlyIf.etagMatches, etag); return null; };
  assert.equal((await loadGroupSession(...args)).summaryNeedsRebuild, true);
  assert.equal(bucket.text(key), original);
});

test("T05 dual cursors advance through 1000 messages, record missing ranges and deduplicate concurrent retries", async () => {
  const { args, group, bucket } = await groupFixture();
  await updateGroup(...args, { privacy: { allowSocialEvolution: true } });
  let last = 0, summary = 0, social = 0;
  for (const count of [401, 800, 1000]) {
    const saved = await appendGroupMessages(...args, Array.from({ length: count - last }, (_, i) => groupMsg(last + i + 1)));
    assert.equal(saved.messageSeq, count);
    assert.equal(saved.messages.length, 400);
    assert.equal(saved.messages[0].seq, count - 399);
    if (count === 401) {
      assert.deepEqual(saved.gaps.summary, [{ from: 1, through: 1 }]);
      assert.deepEqual(saved.gaps.social, saved.gaps.summary);
    }
    const plan = planGroupAnalysis(saved);
    assert.equal(plan.summary[0].seq, saved.summarizedThroughSeq + 1);
    assert.equal(plan.social[0].seq, saved.lastSocialAnalyzedSeq + 1);
    await applyGroupRollingSummary(bucket, "cloud-soul", { groupId: group.id, historyEpoch: saved.historyEpoch,
      rollingSummary: "ok", summarizedThroughSeq: plan.summary.at(-1).seq, summarizedUpToMessageId: plan.summary.at(-1).id });
    await markGroupSocialAnalyzed(...args, plan.social.at(-1).seq, saved.historyEpoch);
    const after = await loadGroupSession(...args);
    assert.equal(after.summarizedThroughSeq, plan.summary.at(-1).seq);
    assert.equal(after.lastSocialAnalyzedSeq, plan.social.at(-1).seq);
    assert.ok(after.summarizedThroughSeq > summary && after.lastSocialAnalyzedSeq > social);
    summary = after.summarizedThroughSeq;
    social = after.lastSocialAnalyzedSeq;
    last = count;
  }
  await Promise.all(Array.from({ length: 20 }, (_, i) => appendGroupMessages(...args, [groupMsg(i + 1001)])));
  const result = await appendGroupMessages(...args, [groupMsg(1), groupMsg(1001)]);
  assert.equal(result.messageSeq, 1020);
  assert.equal(new Set(result.messages.map(m => m.seq)).size, 400);
  assert.deepEqual(result.messages.slice(-20).map(m => m.seq), Array.from({ length: 20 }, (_, i) => i + 1001));
});

test("T06 settings and append race, epoch invalidation, no resurrection on stale tasks", async () => {
  const { args, group, bucket, key } = await groupFixture();
  await Promise.all([updateGroup(...args, { name: "new", privacy: { allowSocialEvolution: true } }),
    appendGroupMessages(...args, [1,2,3,4].map(groupMsg))]);
  const saved = await loadGroupSession(...args);
  assert.equal(saved.name, "new");
  assert.equal(saved.messageSeq, 4);
  const stale = async () => {
    const version = bucket.versionSeq;
    assert.equal(await applyGroupRollingSummary(bucket, "cloud-soul", { groupId: group.id, historyEpoch: 0,
      rollingSummary: "stale", summarizedThroughSeq: 3 }), null);
    await markGroupSocialAnalyzed(...args, 4, 0);
    assert.equal(bucket.versionSeq, version);
  };
  let epoch = 0;
  for (const patch of [{ messages: [1,3,4].map(groupMsg) }, { messages: [groupMsg(1)] }, { clearMessages: true }]) {
    const next = await updateGroup(...args, patch);
    assert.equal(next.historyEpoch, ++epoch);
    assert.equal(next.messageSeq, 4);
    await stale();
  }
  assert.equal((await appendGroupMessages(...args, [groupMsg(5)])).messages[0].seq, 5);
  await deleteGroup(...args);
  await stale();
  assert.equal(await bucket.head(key), null);
});

test("T07 T08 T09 graph CAS, server authority, lock, deletion, corrupt JSON", async () => {
  const { bucket } = await groupFixture();
  const mutate = (op, targetPersonaId, baseRevision, mutationId, ai = false) =>
    saveSocialGraph(bucket, "cloud-soul", { personaId: "luna", deviceId: "dev", mutations: [{
      op, targetPersonaId, baseRevision, mutationId, link: { familiarity: 70, locked: false, source: "manual" }
    }] }, ai ? async () => true : undefined);
  const read = () => readSocialGraph(bucket, "cloud-soul", "luna", true);
  await Promise.all(Array.from({ length: 20 }, (_, i) => mutate("upsert", "p" + i, 0, "m" + i)));
  const initial = await read();
  assert.equal(initial.links.length, 20);
  assert.ok(initial.links.every(l => l.locked && l.source === "manual"));
  await mutate("upsert", "p0", 0, "m0");
  await mutate("upsert", "p0", 1, "ai", true);
  assert.deepEqual(await read(), initial);
  await assert.rejects(mutate("upsert", "p0", 0, "other"), e => e.status === 409 && e.conflict.current.revision === 1);
  await mutate("unlock", "p0", 1, "unlock");
  await mutate("upsert", "p0", 2, "ai", true);
  assert.equal((await read()).links.find(l => l.targetPersonaId === "p0").source, "group-ai");
  await mutate("lock", "p0", 2, "manual");
  await mutate("delete", "p0", 4, "del");
  await mutate("upsert", "p0", 5, "revive", true);
  await assert.rejects(mutate("upsert", "p0", 1, "old"), e => e.status === 409);
  assert.equal((await read()).links.find(l => l.targetPersonaId === "p0").deleted, true);
  assert.equal((await readSocialGraph(bucket, "cloud-soul", "luna")).links.length, 19);
  const key = "cloud-soul/personas/luna/social-links.json";
  bucket.seed(key, "{broken");
  await assert.rejects(mutate("upsert", "p0", 5, "retry"));
  assert.equal(bucket.text(key), "{broken");
});

test("T08 manual AI returns proposals only, respects locks, failed calls and stale history", async () => {
  const { bucket, args, config } = await groupFixture();
  const saved = await appendGroupMessages(...args, [groupMsg(1), groupMsg(2)]);
  assert.deepEqual(planGroupAnalysis(saved, true).social, []);
  assert.deepEqual(await loadRecentGroupDigestsForPersona(bucket, "cloud-soul", "luna"), []);
  const read = () => readSocialGraph(bucket, "cloud-soul", "luna");
  const manual = op => saveSocialGraph(bucket, "cloud-soul", { personaId: "luna", deviceId: "dev",
    mutations: [{ op, mutationId: op, targetPersonaId: "miao", baseRevision: op === "unlock" ? 1 : 0, link: { familiarity: 39 } }] });
  const preview = fetch => summarizeSocialLinksForPersona(config, bucket, "cloud-soul", "luna", "dev", fetch);
  const model = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ updates: [{
    fromPersonaId: "luna", targetPersonaId: "miao", relationLabel: "test", familiarity: 87, source: "manual"
  }] }) } }] });
  const locked = await manual("upsert");
  assert.deepEqual((await preview(model)).proposals, []);
  assert.deepEqual(await read(), locked);
  const unlocked = await manual("unlock");
  assert.deepEqual((await preview(async () => { throw Error("offline"); })).proposals, []);
  const { proposals } = await preview(model);
  assert.equal(proposals.length, 1);
  assert.deepEqual(await read(), unlocked);
  const apply = list => applySocialProposals(bucket, "cloud-soul", "luna", "dev", list);
  const result = await apply(proposals);
  assert.equal(result.links[0].source, "group-ai");
  assert.equal(result.links[0].familiarity, 87);
  const stale = await preview(model);
  await updateGroup(...args, { clearMessages: true });
  assert.deepEqual(await apply(stale.proposals), result);
});

test("Phase 1C approvals: payloadHash dedupe vs 409 conflict, index-filtered reads, and CAS cancel against applying", async () => {
  const bucket = new FakeBucket();
  const env = makeWorkerEnv(bucket);
  const config = makeConfig({ auth: { enabled: false } });
  config.auth = { enabled: false, authVersion: 1 };
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  seedPersona(bucket, { ...makeVault().persona, id: "luna", name: "Luna", version: 4 });
  seedPersona(bucket, { ...makeVault().persona, id: "miao", name: "Miao", version: 2 });

  // Create approval for luna (different key order must produce identical payloadHash & dedupe!)
  const req1 = await callWorker(env, "/api/approvals", jsonInit("POST", {
    personaId: "luna",
    action: "persona.update",
    targetId: "luna",
    payload: { displayName: "A", anchorSummary: "B" }
  }));
  assert.equal(req1.res.status, 201, req1.text);
  assert.equal(req1.body.approval.targetBaseVersion, 4);
  assert.ok(req1.body.approval.payloadHash);

  const reqDup = await callWorker(env, "/api/approvals", jsonInit("POST", {
    personaId: "luna",
    action: "persona.update",
    targetId: "luna",
    payload: { anchorSummary: "B", displayName: "A" }
  }));
  assert.equal(reqDup.res.status, 200);
  assert.equal(reqDup.body.deduped, true);
  assert.equal(reqDup.body.approval.id, req1.body.approval.id);

  // Different payload for same pending target -> 409 APPROVAL_TARGET_CONFLICT
  const reqConflict = await callWorker(env, "/api/approvals", jsonInit("POST", {
    personaId: "luna",
    action: "persona.update",
    targetId: "luna",
    payload: { displayName: "DIFFERENT" }
  }));
  assert.equal(reqConflict.res.status, 409);
  assert.equal(reqConflict.body.code, "APPROVAL_TARGET_CONFLICT");

  // Create an approval for miao, verify index exists and has no payload text, and luna query skips miao GET!
  const reqMiao = await createApproval(bucket, "cloud-soul", {
    personaId: "miao",
    action: "persona.update",
    targetId: "miao",
    targetTitle: "Miao",
    payload: { systemPrompt: "MIAO-SECRET-PROMPT" },
    deviceId: "mobile-pwa"
  });
  const indexText = bucket.text("cloud-soul/pwa/approvals/index.json");
  assert.ok(indexText && indexText.includes(reqMiao.approval.id));
  assert.equal(indexText.includes("MIAO-SECRET-PROMPT"), false);

  const readKeys = [];
  const origGet = bucket.get.bind(bucket);
  bucket.get = async (k) => {
    readKeys.push(k);
    return origGet(k);
  };
  const lunaOnly = await listApprovals(bucket, "cloud-soul", { personaId: "luna" });
  bucket.get = origGet;
  assert.equal(lunaOnly.length, 1);
  assert.equal(readKeys.some((k) => k.includes(reqMiao.approval.id)), false, "per-persona index read must not GET other persona approvals");

  // Desktop claims req1 -> status: "applying" -> PWA cannot cancel (409 APPROVAL_IN_PROGRESS)
  const req1Key = `cloud-soul/pwa/approvals/${req1.body.approval.id}.json`;
  const claimed = { ...req1.body.approval, status: "applying", claimedByDevice: "desktop-1" };
  bucket.seed(req1Key, JSON.stringify(claimed));
  await assert.rejects(
    () => cancelApproval(bucket, "cloud-soul", req1.body.approval.id, "mobile-pwa"),
    (err) => err.status === 409 && err.code === "APPROVAL_IN_PROGRESS"
  );
});

test("T14 T15 Phase 1C versioned session mutations: proactive merge, no resurrection, origin anti-forgery, and test push isolation", async () => {
  const bucket = new FakeBucket();
  const env = makeWorkerEnv(bucket);
  const config = makeConfig({
    auth: { enabled: false },
    backgroundPolicy: {
      enabled: true,
      maxDailyCalls: 20,
      allowJournalContext: false,
      allowGroupContext: false,
      allowedEndpointIds: { proactive: ["primary"] }
    }
  });
  config.auth = { enabled: false, authVersion: 1 };
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
  const privJwk = await crypto.subtle.exportKey("jwk", keys.privateKey);
  config.webPush = {
    enabled: true,
    privacyMode: "private",
    subject: "mailto:test@cloudsoul.app",
    vapidPublicKey: bytesToBase64Url(pubRaw),
    vapidPrivateKeyJwk: { kty: "EC", crv: "P-256", x: privJwk.x, y: privJwk.y, d: privJwk.d },
    cooldownMinutes: 60,
    timezoneOffsetMinutes: 480,
    activePersonaId: "luna"
  };
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  seedPersona(bucket, makeVault().persona);

  // T14: Initial client upload + concurrent server proactive append + stale client upload -> BOTH kept, no forgery!
  const s1 = await saveSession(bucket, "cloud-soul", "luna", "sess-1", {
    title: "晚安对话",
    messages: [
      { id: "u1", role: "user", content: "晚安猫猫", ts: 1000 },
      { id: "a1", role: "assistant", content: "晚安主人", ts: 2000, origin: "proactive" } // forged origin must be stripped!
    ]
  });
  assert.equal(s1.session.schemaVersion, 2);
  assert.equal(s1.session.revision, 1);
  assert.equal(s1.session.messages.find((m) => m.id === "a1").origin, undefined, "client must not forge proactive origin");

  const proAppended = await appendSessionMessages(bucket, "cloud-soul", "luna", "sess-1", [
    { id: "pro-1", role: "assistant", content: "早安！记得吃早餐", ts: 3000 }
  ], { origin: "proactive" });
  assert.equal(proAppended.session.revision, 2);
  const proMsg = proAppended.session.messages.find((m) => m.id === "pro-1");
  assert.equal(proMsg.origin, "proactive");
  assert.equal(proMsg.ts, 3000);

  // Idempotent retry of same proactive message id does not duplicate
  const proRetry = await appendSessionMessages(bucket, "cloud-soul", "luna", "sess-1", [
    { id: "pro-1", role: "assistant", content: "早安！记得吃早餐", ts: 3000 }
  ], { origin: "proactive" });
  assert.equal(proRetry.session.messages.filter((m) => m.id === "pro-1").length, 1);

  // Stale client still at baseRevision=1 uploads a new user message u2 without knowing about pro-1 -> BOTH pro-1 and u2 kept!
  const stalePut = await callWorker(env, "/api/sessions/sess-1", jsonInit("PUT", {
    personaId: "luna",
    session: {
      title: "晚安对话",
      baseRevision: 1,
      historyEpoch: 0,
      messages: [
        { id: "u1", role: "user", content: "晚安猫猫", ts: 1000 },
        { id: "a1", role: "assistant", content: "晚安主人", ts: 2000 },
        { id: "u2", role: "user", content: "我刚醒来啦", ts: 4000 }
      ]
    }
  }));
  assert.equal(stalePut.res.status, 200, stalePut.text);
  const mergedIds = stalePut.body.session.messages.map((m) => m.id);
  assert.deepEqual(mergedIds, ["u1", "a1", "pro-1", "u2"]);
  assert.equal(stalePut.body.session.messages.find((m) => m.id === "pro-1").origin, "proactive");

  // T15: Versioned delete & truncate record tombstones; stale offline upload cannot resurrect deleted messages!
  const curRev = stalePut.body.session.revision;
  const delRes = await callWorker(env, "/api/sessions/sess-1", jsonInit("PUT", {
    personaId: "luna",
    mutation: { type: "delete", messageId: "a1", baseRevision: curRev }
  }));
  assert.equal(delRes.res.status, 200, delRes.text);
  assert.equal(delRes.body.session.messages.some((m) => m.id === "a1"), false);
  assert.ok(delRes.body.session.deletedMessageIds.includes("a1"));
  assert.equal(delRes.body.session.historyEpoch, 1);

  // Stale edit with old baseRevision -> 409 SESSION_CONFLICT
  const staleEdit = await callWorker(env, "/api/sessions/sess-1", jsonInit("PUT", {
    personaId: "luna",
    mutation: { type: "edit", messageId: "u1", content: "stale", baseRevision: curRev }
  }));
  assert.equal(staleEdit.res.status, 409);
  assert.equal(staleEdit.body.code, "SESSION_CONFLICT");

  // Offline client uploads old snapshot containing deleted a1 -> a1 stays deleted!
  const offlineRes = await saveSession(bucket, "cloud-soul", "luna", "sess-1", {
    baseRevision: 1,
    historyEpoch: 0,
    messages: [
      { id: "u1", role: "user", content: "晚安猫猫", ts: 1000 },
      { id: "a1", role: "assistant", content: "晚安主人", ts: 2000 },
      { id: "u3", role: "user", content: "离线补发", ts: 5000 }
    ]
  });
  assert.equal(offlineRes.session.messages.some((m) => m.id === "a1"), false, "deleted message must never resurrect");
  assert.ok(offlineRes.session.messages.some((m) => m.id === "pro-1"));
  assert.ok(offlineRes.session.messages.some((m) => m.id === "u3"));

  // Truncate from u2 removes u2 and u3 and tombstones them
  const truncRes = await mutateSession(bucket, "cloud-soul", "luna", "sess-1", {
    type: "truncate",
    fromMessageId: "u2",
    baseRevision: offlineRes.session.revision
  });
  assert.deepEqual(truncRes.session.messages.map((m) => m.id), ["u1", "pro-1"]);
  assert.ok(truncRes.session.deletedMessageIds.includes("u2"));
  assert.ok(truncRes.session.deletedMessageIds.includes("u3"));

  // Test push isolation: POST /api/push/test (mode=ai) must NOT pollute formal chat sessions by default!
  const uaKey = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const uaPub = bytesToBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", uaKey.publicKey)));
  const authSec = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  await upsertPushSubscription(bucket, "cloud-soul", {
    endpoint: "https://push.example.test/sub-p1c",
    keys: { p256dh: uaPub, auth: authSec },
    personaId: "luna"
  });
  const countBeforeTestPush = truncRes.session.messages.length;
  await withMockFetch((url) => {
    if (String(url).startsWith("https://push.example.test/")) {
      return new Response("", { status: 201 });
    }
    return Response.json({ choices: [{ message: { content: "测试主动问候正文" } }] });
  }, async () => {
    const testPush = await callWorker(env, "/api/push/test", jsonInit("POST", {
      mode: "ai",
      personaId: "luna"
    }));
    assert.equal(testPush.res.status, 200, testPush.text);
    assert.equal(testPush.body.ok, true);
    assert.equal(testPush.body.appendedToSession, false);
    assert.equal(testPush.body.sessionId, null);
  });
  const sessionAfterTestPush = await loadSession(bucket, "cloud-soul", "luna", "sess-1");
  assert.equal(sessionAfterTestPush.messages.length, countBeforeTestPush, "test push must not pollute formal session");
});

test("Phase 1D: 8-persona Social Hub uses <= 18 GETs, 0 LISTs, 0 event reads, and recovers cleanly from stale/corrupt projections", async () => {
  clearRuntimeConfigCache();
  resetLlmRouterState();
  const bucket = new FakeBucket();
  const config = makeConfig({
    auth: { enabled: false, authVersion: 1 },
    features: { allowAutoMemoryCard: true, allowImageUpload: true, allowHandoffWrite: true }
  });
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  const env = makeWorkerEnv(bucket);
  const today = formatDateAtOffset(Date.now(), 480);

  // Seed 8 active personas x 12 monthly event shards each + 1 soft-deleted persona
  for (let i = 1; i <= 8; i += 1) {
    const pid = `p${i}`;
    seedPersona(bucket, {
      ...makeVault().persona,
      id: pid,
      name: `Member${i}`,
      displayName: `成员${i}`,
      description: `公开简介 ${pid}`,
      systemPrompt: `SECRET_PROMPT_${pid}_DO_NOT_LEAK`,
      anchorSummary: `SECRET_ANCHOR_${pid}_DO_NOT_LEAK`,
      relationship: { mood: "PRIVATE_MOOD", impression: "PRIVATE_IMPRESSION", userCallsign: "PRIVATE_NAME" },
      version: 1,
      updatedAt: `2026-12-30T0${i}:00:00.000Z`
    });
    for (let m = 1; m <= 12; m += 1) {
      const mm = String(m).padStart(2, "0");
      const ev = {
        id: `01ARZ3NDEKTSV4RRFFQ69G5F${String(i).padStart(1, "0")}${mm}`,
        ts: `2026-${mm}-01T00:00:00.000Z`,
        deviceId: "desktop-a",
        personaId: pid,
        op: "memory.upsert",
        payload: {
          id: `mem-${pid}-${mm}`,
          personaId: pid,
          layer: "journal",
          title: `手记 ${pid}-${mm}`,
          content: `PRIVATE_MEMORY_BODY_${pid}_${mm}`,
          tags: ["日常"],
          linkedAssetIds: [],
          importance: 3,
          createdAt: `2026-${mm}-01T00:00:00.000Z`,
          updatedAt: `2026-${mm}-01T00:00:00.000Z`,
          deviceId: "desktop-a",
          archived: false
        }
      };
      bucket.seed(`cloud-soul/personas/${pid}/events/desktop-a/2026-${mm}.jsonl`, JSON.stringify(ev) + "\n");
    }
    await saveSession(bucket, "cloud-soul", pid, `sess-${pid}`, {
      title: `会话 ${pid}`,
      createdAt: 1000 + i,
      updatedAt: 2000 + i,
      messages: [{ id: `m-${pid}-1`, role: "user", content: `你好 ${pid}`, ts: 2000 + i }]
    });
    await saveDailyStatus(bucket, "cloud-soul", {
      schemaVersion: 1,
      personaId: pid,
      date: today,
      timezoneOffsetMinutes: 480,
      slots: {
        morning: `${pid}上午喝茶`,
        afternoon: `${pid}午后看书`,
        evening: `${pid}夜晚听雨`,
        night: `${pid}深夜赏星`
      },
      generatedAt: "2026-12-30T01:00:00.000Z",
      source: "fallback"
    });
  }
  seedPersona(bucket, {
    ...makeVault().persona,
    id: "p9",
    name: "Deleted",
    displayName: "已删除成员",
    deleted: true
  });

  // Cold build populates pwa/index/personas.json + 8 overviews
  const coldHub = await callWorker(env, "/api/social-hub?tzOffset=480");
  assert.equal(coldHub.res.status, 200, coldHub.text);
  assert.equal(coldHub.body.friends.length, 8);
  assert.equal(coldHub.body.friends.some((f) => f.id === "p9"), false, "soft-deleted persona excluded");

  const dirRaw = bucket.text(personaDirectoryKey("cloud-soul"));
  assert.ok(dirRaw && !dirRaw.includes("SECRET_PROMPT_") && !dirRaw.includes("SECRET_ANCHOR_"));
  const ov1Raw = bucket.text(personaOverviewKey("cloud-soul", "p1"));
  assert.doesNotMatch(dirRaw, /PRIVATE_|"relationship":/);
  assert.doesNotMatch(ov1Raw, /你好 p1|latestSessionPreview|latestSessionTitle/);
  assert.ok(ov1Raw && !ov1Raw.includes("SECRET_PROMPT_") && !ov1Raw.includes("PRIVATE_MEMORY_BODY_"));

  // Instrument R2 operations on hot path
  const getKeys = [];
  const listPrefixes = [];
  const origGet = bucket.get.bind(bucket);
  const origList = bucket.list.bind(bucket);
  bucket.get = async (key) => {
    getKeys.push(key);
    return origGet(key);
  };
  bucket.list = async (opts) => {
    listPrefixes.push(opts?.prefix || "");
    return origList(opts);
  };

  // Hot /api/social-hub: <= 18 GETs (10 actual!), 0 LISTs, 0 events/ reads
  const hotHub = await callWorker(env, "/api/social-hub?tzOffset=480");
  assert.equal(hotHub.res.status, 200, hotHub.text);
  assert.equal(hotHub.body.friends.length, 8);
  assert.equal(listPrefixes.length, 0, `hot hub must perform 0 LISTs, got ${listPrefixes.join(",")}`);
  assert.equal(
    getKeys.filter((k) => k.includes("/events/")).length,
    0,
    "hot hub must perform 0 event shard reads"
  );
  assert.ok(getKeys.length <= 18, `hot hub expected <= 18 GETs, got ${getKeys.length}`);
  const f1 = hotHub.body.friends.find((f) => f.id === "p1");
  assert.equal(f1.lastPreview, "");
  assert.ok(f1.dailyStatusText && f1.dailyStatusText.startsWith("p1"));

  // Hot /api/personas: <= 2 GETs, 0 LISTs
  getKeys.length = 0;
  listPrefixes.length = 0;
  const hotPersonas = await callWorker(env, "/api/personas");
  assert.equal(hotPersonas.res.status, 200, hotPersonas.text);
  assert.equal(hotPersonas.body.personas.length, 8);
  assert.equal(listPrefixes.length, 0);
  assert.ok(getKeys.length <= 2, `hot /api/personas expected <= 2 GETs, got ${getKeys.length}`);

  // Incremental session patch updates only metadata without exposing the preview.
  await saveSession(bucket, "cloud-soul", "p1", "sess-p1", {
    title: "会话 p1",
    createdAt: 1001,
    updatedAt: 99999,
    messages: [{ id: "m-p1-2", role: "user", content: "最新会话预览", ts: 99999 }]
  });
  getKeys.length = 0;
  listPrefixes.length = 0;
  const patchedHub = await callWorker(env, "/api/social-hub?tzOffset=480");
  assert.equal(patchedHub.body.friends.find((f) => f.id === "p1").lastUpdatedAt, 99999);
  assert.doesNotMatch(bucket.text(personaOverviewKey("cloud-soul", "p1")), /最新会话预览/);
  assert.equal(getKeys.filter((k) => k.includes("/events/")).length, 0);

  // Content mutation (saveMemory) invalidates p1 overview -> rebuilds ONLY p1 on next hub load
  await saveMemory(bucket, "cloud-soul", {
    personaId: "p1",
    deviceId: "mobile-pwa",
    layer: "journal",
    title: "新记忆",
    content: "触发投影失效"
  });
  assert.equal(bucket.objects.has(personaOverviewKey("cloud-soul", "p1")), false);
  const afterMemHub = await callWorker(env, "/api/social-hub?tzOffset=480");
  assert.equal(afterMemHub.res.status, 200);
  const rebuiltP1 = JSON.parse(bucket.text(personaOverviewKey("cloud-soul", "p1")));
  assert.equal(rebuiltP1.activeMemoryCount, 13);

  // Corrupt directory & corrupt overview transparently recover from truth sources
  bucket.seed(personaDirectoryKey("cloud-soul"), "{corrupt-dir");
  bucket.seed(personaOverviewKey("cloud-soul", "p1"), "{corrupt-overview");
  const recoveredHub = await callWorker(env, "/api/social-hub?tzOffset=480");
  assert.equal(recoveredHub.res.status, 200);
  assert.equal(recoveredHub.body.friends.length, 8);
  assert.equal(JSON.parse(bucket.text(personaOverviewKey("cloud-soul", "p1"))).personaId, "p1");

  // Stale profileVersion forces overview rebuild
  seedPersona(bucket, {
    ...makeVault().persona,
    id: "p2",
    name: "Member2",
    displayName: "成员2升级",
    description: "公开简介 p2",
    version: 2,
    updatedAt: "2026-12-30T12:00:00.000Z"
  });
  const staleCheck = await readPersonaOverview(bucket, "cloud-soul", { id: "p2", version: 2 });
  assert.equal(staleCheck.profileVersion, 2);
});

test("Phase 1D: 8-person Group Chat uses two-stage loading (only speakers hydrated) and never leaks systemPrompt to director", async () => {
  clearRuntimeConfigCache();
  resetLlmRouterState();
  const bucket = new FakeBucket();
  const config = makeConfig({
    auth: { enabled: false, authVersion: 1 },
    features: { allowAutoMemoryCard: true, allowImageUpload: true, allowHandoffWrite: true },
    backgroundPolicy: {
      enabled: true,
      maxDailyCalls: 20,
      allowGroupContext: true,
      allowJournalContext: false,
      allowedEndpointIds: { group_director: ["primary"] }
    }
  });
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  const env = makeWorkerEnv(bucket);

  const memberIds = [];
  for (let i = 1; i <= 8; i += 1) {
    const pid = `p${i}`;
    memberIds.push(pid);
    seedPersona(bucket, {
      ...makeVault().persona,
      id: pid,
      name: `Member${i}`,
      displayName: `成员${i}`,
      description: `公开角色定位 ${pid}`,
      systemPrompt: `TOP_SECRET_SYS_PROMPT_${pid}`,
      anchorSummary: `TOP_SECRET_ANCHOR_${pid}`,
      version: 1,
      updatedAt: `2026-12-30T0${i}:00:00.000Z`
    });
    for (let m = 1; m <= 12; m += 1) {
      const mm = String(m).padStart(2, "0");
      bucket.seed(
        `cloud-soul/personas/${pid}/events/desktop-a/2026-${mm}.jsonl`,
        JSON.stringify({
          id: `01ARZ3NDEKTSV4RRFFQ69G5E${i}${mm}`,
          ts: `2026-${mm}-01T00:00:00.000Z`,
          deviceId: "desktop-a",
          personaId: pid,
          op: "memory.upsert",
          payload: {
            id: `mem-${pid}-${mm}`,
            personaId: pid,
            layer: "core",
            title: `核心 ${pid}-${mm}`,
            content: `CORE_SECRET_${pid}_${mm}`,
            tags: [],
            linkedAssetIds: [],
            importance: 5,
            createdAt: `2026-${mm}-01T00:00:00.000Z`,
            updatedAt: `2026-${mm}-01T00:00:00.000Z`,
            deviceId: "desktop-a",
            archived: false
          }
        }) + "\n"
      );
    }
  }

  // Warm directory projection & create 8-member group (default privacy: allowSocialEvolution=false)
  await readPersonaDirectory(bucket, "cloud-soul");
  const grpRes = await callWorker(
    env,
    "/api/groups",
    jsonInit("POST", {
      name: "八人星云客厅",
      memberPersonaIds: memberIds,
      maxSpeakersPerTurn: 2
    })
  );
  assert.equal(grpRes.res.status, 201, grpRes.text);
  const groupId = grpRes.body.group.id;

  // Instrument bucket to record which personas had /events/ listed or read
  const touchedEventPersonas = new Set();
  const origGet = bucket.get.bind(bucket);
  const origList = bucket.list.bind(bucket);
  bucket.get = async (key) => {
    const m = String(key).match(/\/personas\/([^/]+)\/events\//);
    if (m) touchedEventPersonas.add(m[1]);
    return origGet(key);
  };
  bucket.list = async (opts) => {
    const m = String(opts?.prefix || "").match(/\/personas\/([^/]+)\/events\//);
    if (m) touchedEventPersonas.add(m[1]);
    return origList(opts);
  };

  // Case A: Director selects 1 speaker ("p3") -> ONLY p3's vault/events are read; director never sees systemPrompt/anchorSummary
  await withMockFetch((_url, init) => {
    const parsed = JSON.parse(init.body);
    if (parsed.stream === false) {
      const directorPayload = JSON.stringify(parsed.messages);
      assert.equal(directorPayload.includes("TOP_SECRET_SYS_PROMPT_"), false, "director must NEVER receive systemPrompt");
      assert.equal(directorPayload.includes("TOP_SECRET_ANCHOR_"), false, "director must NEVER receive anchorSummary");
      assert.ok(directorPayload.includes("公开角色定位 p3"), "director receives public description");
      return Response.json({ choices: [{ message: { content: '{"speakers":["p3"]}' } }] });
    }
    return sseResponse(["我是成员3，收到！"]);
  }, async () => {
    const res = await callWorker(env, `/api/groups/${groupId}/chat`, jsonInit("POST", {
      content: "今天大家想喝什么茶？"
    }));
    assert.equal(res.res.status, 200);
    assert.ok(res.text.includes("我是成员3，收到！"));
  });
  assert.deepEqual([...touchedEventPersonas], ["p3"], "single-speaker turn must hydrate ONLY p3");

  // Case B: Explicit @mentions for 2 members (@成员1 @成员5) -> ONLY p1 and p5 are hydrated
  touchedEventPersonas.clear();
  await withMockFetch(() => sseResponse(["回应点名！"]), async () => {
    const res = await callWorker(env, `/api/groups/${groupId}/chat`, jsonInit("POST", {
      content: "@成员1 @成员5 你们俩聊聊~"
    }));
    assert.equal(res.res.status, 200);
    assert.ok(res.text.includes("回应点名！"));
  });
  assert.deepEqual([...touchedEventPersonas].sort(), ["p1", "p5"], "two-speaker turn must hydrate ONLY p1 and p5");

  // Case C: explicit mentions respect the configured two-speaker budget.
  const groupSession = await loadGroupSession(bucket, "cloud-soul", groupId);
  const descriptors = memberIds.map((pid, idx) =>
    toGroupMemberDescriptor({
      id: pid,
      name: `Member${idx + 1}`,
      displayName: `成员${idx + 1}`,
      description: `公开 ${pid}`,
      tags: [],
      version: 1,
      updatedAt: ""
    })
  );
  const capped = await pickGroupSpeakers(config, groupSession, descriptors, [], {
    userContent: "@成员1 @成员2 @成员3 @成员4 @成员5 全都来"
  });
  assert.deepEqual(capped, ["p1", "p2"], "explicit mentions respect configured budget");
});

function regressionBucket() {
  const bucket = new FakeBucket();
  const config = makeConfig();
  config.auth = { enabled: false, authVersion: 1 };
  bucket.seed(CONFIG_KEY, JSON.stringify(nodeEncrypt(config, MASTER_KEY)));
  seedPersona(bucket, { ...makeVault().persona, id: "luna", version: 4 });
  return bucket;
}

test("Snapshot ownership, future versions, reserved IDs, mutations and session retirement", async () => {
  const bucket = regressionBucket();
  const env = makeWorkerEnv(bucket);
  const args = [bucket, "cloud-soul", "luna", "secure"];
  const msg = { id: "user", role: "user", ts: 1, content: "a" };
  const first = await saveSession(...args, { messages: [msg], revision: 88, historyEpoch: 88,
    deletedMessageIds: ["user"] });
  assert.equal(first.session.revision, 1);
  assert.equal(first.session.historyEpoch, 0);
  assert.equal(first.session.deletedMessageIds, undefined);
  const pushed = await appendSessionMessages(...args, [{ ...msg, id: "server", role: "assistant", ts: 2 }],
    { origin: "proactive" });
  const edited = await saveSession(...args, { baseRevision: 2, historyEpoch: 0,
    messages: [msg, { ...msg, id: "server", content: "fake", ts: 100 }] });
  assert.deepEqual(edited.session.messages[1], pushed.session.messages[1]);
  const legacy = await saveSession(...args, { revision: 3, messages: [] });
  assert.equal(legacy.session.messages.length, 2);
  for (const session of [{ baseRevision: 99 }, { historyEpoch: 99 }]) {
    const result = await callWorker(env, "/api/sessions/secure", jsonInit("PUT", { personaId: "luna", session }));
    assert.equal(result.res.status, 409);
    assert.equal(result.body.code, "SESSION_CONFLICT");
  }
  for (const mutation of [{ type: "oops", baseRevision: 4 }, { type: "edit", messageId: "user", baseRevision: 4 },
    { type: "append" }, { type: "truncate", baseRevision: 4 }]) {
    const res = await callWorker(env, "/api/sessions/secure", jsonInit("PUT", { personaId: "luna", mutation }));
    assert.equal(res.res.status, 400);
  }
  const idx = "cloud-soul/pwa/sessions/luna/index.json";
  const previous = bucket.text(idx);
  for (const method of ["PUT", "GET", "DELETE"]) {
    assert.equal((await callWorker(env, "/api/sessions/index?personaId=luna", { method })).res.status, 400);
  }
  assert.equal(bucket.text(idx), previous);
  await deleteSession(...args);
  await assert.rejects(saveSession(...args, { messages: [msg] }), { code: "SESSION_CONFLICT" });
  await assert.rejects(mutateSession(...args, { type: "append", messages: [msg] }), { code: "SESSION_CONFLICT" });
});

test("Summary invalidation and history floor survive tombstone compaction", async () => {
  const bucket = regressionBucket();
  const args = [bucket, "cloud-soul", "luna", "epoch"];
  const messages = ["one", "two"].map(id => ({ id, role: "user", content: id, ts: 1 }));
  const first = await saveSession(...args, { messages, rollingSummary: "old",
    summarizedUpToMessageId: "two", summarizedCount: 2 });
  const key = "cloud-soul/pwa/sessions/luna/epoch.json";
  bucket.seed(key, JSON.stringify({ ...first.session, deletedMessageIds: Array.from({length: 2000}, (_,i) => "old" + i) }));
  const changed = await mutateSession(...args, { type: "delete", messageId: "one", baseRevision: 1 });
  assert.equal(changed.session.rollingSummary, undefined);
  assert.equal(changed.session.historyFloor, 1);
  await assert.rejects(saveSession(...args, { messages }), { code: "SESSION_CONFLICT" });
  assert.equal(await applySessionRollingSummary(bucket, "cloud-soul", { personaId: "luna", sessionId: "epoch",
    historyEpoch: 0, summarizedUpToMessageId: "two", summarizedCount: 1, rollingSummary: "obsolete" }), null);
});

test("Concurrent approval reservation, request identity, cancellation ownership and baseline", async () => {
  const bucket = regressionBucket();
  const env = makeWorkerEnv(bucket);
  const submit = (payload, extra = {}) => callWorker(env, "/api/approvals", jsonInit("POST", {
    personaId: "luna", action: "persona.update", clientInstallationId: "secret-one", payload, ...extra
  }));
  assert.equal((await submit({ name: "X" }, { targetBaseVersion: 3 })).res.status, 409);
  assert.equal((await submit({ autoMemory: { sensitivity: "high" } })).res.status, 400);
  const pair = await Promise.all([submit({ name: "A" }), submit({ name: "B" })]);
  assert.deepEqual(pair.map(r => r.res.status).sort(), [201,409]);
  const winner = pair.find(r => r.res.status === 201).body.approval;
  const url = "/api/approvals/" + winner.id;
  for (const token of ["wrong", winner.clientInstallationId, "secret-one"]) {
    const res = await callWorker(env, url, { method: "DELETE", headers: { "x-cloudsoul-client-id": token } });
    assert.equal(res.res.status, token === "secret-one" ? 200 : 403);
  }
  const submitted = await submit({ name: "C" }, { clientRequestId: "once" });
  assert.equal(submitted.res.status, 201);
  assert.equal((await submit({ name: "D" }, { clientRequestId: "once" })).res.status, 409);
});

test("Projection CAS discards stale rebuild and stale domain patches", async () => {
  const bucket = regressionBucket();
  const args = [bucket, "cloud-soul", "luna"];
  const key = personaOverviewKey("cloud-soul", "luna");
  await rebuildPersonaOverview(...args);
  await patchPersonaOverviewSocialCount(...args, 3, 10);
  await patchPersonaOverviewSocialCount(...args, 0, 9);
  assert.equal(JSON.parse(bucket.text(key)).socialLinksCount, 3);
  for (const date of ["2026-12-31", "2026-12-30"]) await patchPersonaOverviewDailyStatus(...args,
    { date, generatedAt: date + "T12:00:00Z", slots: { morning: date } });
  assert.equal(JSON.parse(bucket.text(key)).dailyStatusDate, "2026-12-31");
  const put = bucket.put.bind(bucket);
  bucket.put = async (k, v, opts) => {
    if (k === key) {
      bucket.put = put;
      await patchPersonaOverviewSocialCount(...args, 4, 11);
    }
    return put(k, v, opts);
  };
  await rebuildPersonaOverview(...args);
  assert.equal(JSON.parse(bucket.text(key)).socialRevision, 11);
});

const clientSource = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
function clientFunction(start, end, context) {
  const from = clientSource.indexOf(start);
  const to = clientSource.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from);
  vm.runInContext(clientSource.slice(from, to), context);
}

test("Lazy Vault loads isolate persona changes and archived responses arriving out of order", async () => {
  const pending = [];
  const state = { activePersonaId: "luna", sessionsPersonaId: "luna" };
  const ctx = vm.createContext({
    state, renderAll() {}, maybeSeedEmptySessionWithHandoff() {},
    syncSessionsFromCloud: async () => {}, ensureDailyStatus: async () => {},
    api: url => new Promise(resolve => pending.push({ url, finish(id, marker) {
      resolve({ ok: true, json: async () => ({ vault: { persona: { id }, marker } }) });
    }}))
  });
  clientFunction("async function refreshVault(", "async function loadVaultData(", ctx);
  const initial = ctx.ensureActiveVaultLoaded();
  const archived = ctx.refreshVault({ includeArchived: true });
  assert.match(pending[0].url, /includeArchived=0/);
  assert.match(pending[1].url, /includeArchived=1/);
  pending[1].finish("luna", "full");
  await archived;
  pending[0].finish("luna", "partial");
  await initial;
  assert.equal(state.vault.marker, "full");
  assert.equal(state.vaultArchivedLoaded, true);
  const old = ctx.refreshVault();
  state.activePersonaId = state.sessionsPersonaId = "miao";
  const current = ctx.refreshVault();
  pending[3].finish("miao", "current");
  await current;
  pending[2].finish("luna", "wrong");
  await old;
  assert.equal(state.vault.marker, "current");
});

test("Client write serialization and same-ID response merge preserve live streaming objects", async () => {
  const state = { streaming: { messageId: "live" } };
  const ctx = vm.createContext({ state, sessionCloudPushQueue: new Map(),
    applyCloudSessionToLocal: value => value, computeLastPreview: () => "",
    serializeSessionForCloud: value => value });
  clientFunction("function enqueueSessionWrite(", "function queueSessionCloudSave(", ctx);
  const sequence = [];
  const enqueue = fn => ctx.enqueueSessionWrite("luna", "s", fn);
  await Promise.all([enqueue(async () => { sequence.push(1); await Promise.resolve(); sequence.push(2); }),
    enqueue(() => sequence.push(3))]);
  assert.deepEqual(sequence, [1,2,3]);
  await assert.rejects(ctx.enqueueSessionWrite("luna", "index", () => {}));
  const old = { id: "a", content: "old" };
  const streaming = { id: "live", content: "token" };
  const target = { messages: [old, streaming], revision: 1 };
  const sent = { messages: [old] };
  ctx.absorbSessionWrite(target, sent, { revision: 2, historyEpoch: 1, messages: [{ id: "a", content: "edited" }] });
  assert.equal(target.messages[0].content, "edited");
  assert.equal(target.messages[1], streaming);
  assert.equal(ctx.absorbSessionWrite(target, sent, { revision: 1, messages: [] }), false);
});

test("Push deep link hydrates the current persona and directly opens the selected DM", async () => {
  const state = { activePersonaId: "luna", chatMode: "hub", sessions: [] };
  const calls = [];
  const ctx = vm.createContext({ state, pushUiState: {}, ensureActiveVaultLoaded: async () => {
    calls.push("loaded"); return true;
  }, syncSessionsFromCloud: async () => { state.sessions.push({ id: "s" }); },
    switchSession: async id => calls.push(id), switchTab: (tab, direct) => calls.push([tab,direct]),
    storageSet() {}, renderChatAll() {}, scrollFeedToBottom() {} });
  clientFunction("async function applyPendingPushDeepLink(", "function setupWebPushEvents(", ctx);
  await ctx.applyPendingPushDeepLink({ personaId: "luna", sessionId: "s" });
  assert.deepEqual(calls, ["loaded", "s", ["chat", true]]);
  assert.equal(state.chatMode, "dm");
  assert.doesNotMatch(clientSource, /\bselectSession\(/);
  assert.match(clientSource, /data\.appendedToSession/);
});

test("Delayed session index publication cannot roll back a newer revision", async () => {
  const bucket = regressionBucket();
  const args = [bucket, "cloud-soul", "luna", "ordered"];
  const indexKey = "cloud-soul/pwa/sessions/luna/index.json";
  const put = bucket.put.bind(bucket);
  let resume, entered;
  const paused = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { resume = resolve; });
  bucket.put = async (key, body, opts) => {
    if (key === indexKey) {
      bucket.put = put;
      entered();
      await gate;
    }
    return put(key, body, opts);
  };
  const msg = { id: "m", ts: 10, role: "user", content: "before" };
  const early = saveSession(...args, { messages: [msg] });
  await paused;
  await mutateSession(...args, { type: "edit", messageId: "m", content: "after", baseRevision: 1 });
  resume();
  await early;
  const [entry] = JSON.parse(bucket.text(indexKey)).sessions;
  assert.equal(entry.revision, 2);
  assert.equal(entry.lastPreview, "after");
});

test("PWA index heals on failed publication and rejects duplicate entries", async () => {
  const bucket = regressionBucket();
  const submit = targetId => createApproval(bucket, "cloud-soul", {
    personaId: "luna", action: "memory.archive", targetId, targetTitle: targetId, deviceId: "mobile-pwa"
  });
  await submit("a");
  await listApprovals(bucket, "cloud-soul");
  const key = "cloud-soul/pwa/approvals/index.json";
  const put = bucket.put.bind(bucket);
  bucket.put = async (k, ...args) => {
    if (k === key) throw new Error("index unavailable");
    return put(k, ...args);
  };
  await submit("b");
  bucket.put = put;
  assert.equal((await listApprovals(bucket, "cloud-soul")).length, 2);
  const index = JSON.parse(bucket.text(key));
  index.entries[1] = index.entries[0];
  bucket.seed(key, JSON.stringify(index));
  assert.equal((await listApprovals(bucket, "cloud-soul")).length, 2);
});

test("A deleted persona cannot receive a social link during automatic evolution", async () => {
  const bucket = regressionBucket();
  seedPersona(bucket, { ...makeVault().persona, id: "peer", name: "Peer" });
  const group = await createGroup(bucket, "cloud-soul", { name: "test",
    memberPersonaIds: ["luna", "peer"], privacy: { allowSocialEvolution: true } });
  assert.equal(group.privacy.allowSocialEvolution, true);
  seedPersona(bucket, { ...makeVault().persona, id: "peer", name: "Peer", deleted: true });
  const graph = await applySocialProposals(bucket, "cloud-soul", "luna", "device", [{
    fromPersonaId: "luna", targetPersonaId: "peer", baseRevision: 0, mutationId: "test",
    groupId: group.id, historyEpoch: group.historyEpoch, relationLabel: "friend"
  }], true);
  assert.equal(graph.links.length, 0);
});

test("v0.5: independent DM/group expression defaults, zero probability and voice selection", () => {
  const cfg = normalizePwaRuntimeConfig(makeConfig({
    tts: { enabled: true, apiKey: "local-only", voiceId: "Leda", provider: "gemini-tts",
      personaVoices: { a: { voiceId: "Kore" } } },
    expression: { stickerProbability: 45, voiceAutoMode: "manual", personas: {
      a: { stickerProbability: 0, voiceAutoMode: "probability", voiceAutoProbability: 0 },
      b: { stickerProbability: 80, stageDirectionLevel: "vivid" }
    }}
  }));
  assert.equal(resolveExpressionConfig(cfg, "a").voiceAutoProbability, 0);
  assert.equal(resolveExpressionConfig(cfg, "b").stageDirectionLevel, "vivid");
  assert.equal(resolveExpressionConfig(cfg, "b").voiceAutoMode, "manual");
  assert.equal(stickerChanceForTurn(cfg, "a", false, () => 0), 0);
  assert.equal(stickerChanceForTurn(cfg, "b", true, () => 0.79), 100);
  assert.equal(stickerChanceForTurn(cfg, "b", true, () => 0.8), 0);
  assert.equal(stickerChanceForTurn(cfg, "legacy"), 45);
  assert.equal(stickerChanceForTurn(cfg, "legacy", true), 35);
  assert.equal(resolvePersonaTtsConfig(cfg.tts, "a").voiceId, "Kore");
  assert.equal(resolvePersonaTtsConfig(cfg.tts, "b").voiceId, "Leda");
  assert.equal(JSON.stringify(summarizeVoiceCapabilities(cfg, "a")).includes("local-only"), false);
});

test("v0.5: persona push gates only tighten global limits", () => {
  const nowMs = Date.parse("2026-12-27T06:00:00Z");
  const gate = (over, global = {}) => evaluateProactivePushGate({
    nowMs, personaId: "a", subscriptionsCount: 1,
    config: makeConfig({ expression: { proactiveDailyCap: 3, ...global, personas: { a: over } },
      webPush: { enabled: true, vapidPublicKey: "test", vapidPrivateKeyJwk: {}, timezoneOffsetMinutes: 480, cooldownMinutes: 60 } }),
    deliveryState: { dateKey: "2026-12-27", sentToday: 1, byPersona: {
      a: { sentToday: 1, lastPushAt: "2026-12-27T04:00:00Z" }
    }}
  });
  assert.equal(gate({}).eligible, true);
  assert.equal(gate({ proactiveEnabled: false }).reason, "persona_disabled");
  assert.equal(gate({ proactiveDailyCap: 1 }).reason, "persona_daily_cap");
  assert.equal(gate({ cooldownMinutes: 180 }).reason, "persona_cooldown");
  assert.equal(gate({ quietHoursStart: "13:00", quietHoursEnd: "15:00" }).reason, "persona_quiet_hours");
  assert.equal(gate({ proactiveDailyCap: 5 }, { proactiveDailyCap: 1 }).reason, "daily_cap_reached");
  assert.equal(gate({ proactiveEnabled: true }, { quietHoursStart: "13:00", quietHoursEnd: "15:00" }).reason, "quiet_hours");
});

test("v0.5.1 BubbleSplitFilter: preserves single-sentence replies, supports 4-6 emotional bursts, protects code fences, and survives arbitrary chunking", () => {
  // 1. Single complete sentence with plain newlines MUST stay a single bubble (anti-over-splitting).
  {
    const f = new BubbleSplitFilter({ enabled: true });
    const events = [
      ...f.feed("今晚先早点吃晚饭吧，\n剩下的代码明天再收拾也来得及。"),
      ...f.flush()
    ];
    assert.equal(events.filter((e) => e.type === "break").length, 0);
    assert.deepEqual(f.finalizeBubbles(), ["今晚先早点吃晚饭吧，\n剩下的代码明天再收拾也来得及。"]);
  }

  // 2. Emotional burst sequence (e.g., lottery shock: repeated single '?' + reaction = 5 bubbles > 3).
  {
    const raw = "？<split/>？<split/>？<split/>卧槽几百万？！<split/>我直接羡慕嫉妒恨，今晚你请客！";
    const f = new BubbleSplitFilter({ enabled: true });
    const events = [];
    // Feed 1 character at a time to stress-test cross-chunk tag buffering
    for (const ch of raw) events.push(...f.feed(ch));
    events.push(...f.flush());
    assert.equal(events.filter((e) => e.type === "break").length, 4);
    assert.deepEqual(f.finalizeBubbles(), [
      "？",
      "？",
      "？",
      "卧槽几百万？！",
      "我直接羡慕嫉妒恨，今晚你请客！"
    ]);
    assert.equal(f.getFullContent(), "？\n？\n？\n卧槽几百万？！\n我直接羡慕嫉妒恨，今晚你请客！");
  }

  // 3. Soft safety cap (MAX_BURST_BUBBLES = 6): overflow merges cleanly into final bubble with zero text loss.
  {
    const parts = Array.from({ length: 9 }, (_, i) => `句${i + 1}`);
    const f = new BubbleSplitFilter({ enabled: true });
    const events = [...f.feed(parts.join("<split/>")), ...f.flush()];
    assert.equal(events.filter((e) => e.type === "break").length, MAX_BURST_BUBBLES - 1);
    const bubbles = f.finalizeBubbles();
    assert.equal(bubbles.length, MAX_BURST_BUBBLES);
    assert.equal(bubbles[0], "句1");
    assert.equal(bubbles[MAX_BURST_BUBBLES - 1], "句6\n句7\n句8\n句9");
  }

  // 4. Leading, consecutive, and trailing split tags + standalone `|||` + `[split]` + plain `<` never create empty bubbles or swallow text.
  {
    const raw = "<split/><split/>1 < 3 是真的\n[split]\n<split/>\n第三条？\n|||\n收尾句<split/>";
    const f = new BubbleSplitFilter({ enabled: true });
    for (const ch of raw) f.feed(ch);
    f.flush();
    assert.deepEqual(f.finalizeBubbles(), ["1 < 3 是真的", "第三条？", "收尾句"]);
  }

  // 5. Fenced code blocks are NEVER split even if they contain `<split/>` or `|||`.
  {
    const codeMsg = '看这段示例：\n```js\nconst tag = "<split/>";\n|||\nconsole.log(tag);\n```';
    const f = new BubbleSplitFilter({ enabled: true });
    const events = [];
    for (const ch of codeMsg) events.push(...f.feed(ch));
    events.push(...f.flush());
    assert.equal(events.filter((e) => e.type === "break").length, 0);
    assert.deepEqual(f.finalizeBubbles(), [codeMsg]);
  }

  // 6. Single-bubble mode (`enabled: false`) silently strips accidental split tags into clean newlines.
  {
    const f = new BubbleSplitFilter({ enabled: false });
    const events = [...f.feed("先吃饭<split/>再写代码"), ...f.flush()];
    assert.equal(events.filter((e) => e.type === "break").length, 0);
    assert.deepEqual(f.finalizeBubbles(), ["先吃饭\n再写代码"]);
  }
});

test("v0.5.1 stripHistoricalStageDirections cleans theatrical parentheticals without harming normal annotations or emptying text", () => {
  const sampleMio = [
    "（正把尾巴安稳地盘在膝头看书，被月前辈这么一蹭，手里的红茶差点晃了出去，无奈地推了推银框眼镜）",
    "前辈刚进群就琢磨着要合伙“串”人，看来白昼书阁的藏书得设个密码锁了呢。不过……（看了一眼屏幕，尾巴尖轻轻往左边卷了卷）新群聊确实挺方便的。"
  ].join("\n\n");
  const cleaned = stripHistoricalStageDirections(sampleMio);
  assert.equal(cleaned.includes("红茶差点晃了出去"), false);
  assert.equal(cleaned.includes("尾巴尖轻轻往左边卷了卷"), false);
  assert.ok(cleaned.includes("新群聊确实挺方便的。"));

  const technical = "选方案 A（推荐），调用 fn(a, b) 即可。";
  assert.equal(stripHistoricalStageDirections(technical), technical);

  const stageOnly = "（轻轻叹了口气，歪着头看向窗外）";
  assert.equal(stripHistoricalStageDirections(stageOnly), stageOnly);

  // Emoji drift guard & deterministic ban-mode stripping (with split UTF-16 surrogate safety)
  assert.equal(stripSystemEmojis("不准偷懒晃悠！✨🐾\n预定一罐新茶叶啦。🍵✨"), "不准偷懒晃悠！\n预定一罐新茶叶啦。");
  const codeWithEmoji = "看下代码：\n```js\nconst icon = '✨';\n```\n行啦🍵";
  assert.equal(stripSystemEmojis(codeWithEmoji), "看下代码：\n```js\nconst icon = '✨';\n```\n行啦");
  const ef = new EmojiStripFilter(true);
  const emojiStream = "耶！✨🐾快去买🍵✨";
  let rebuilt = "";
  for (let i = 0; i < emojiStream.length; i += 1) {
    // Feed raw UTF-16 code units one by one (intentionally splitting surrogate pairs!)
    rebuilt += ef.feed(emojiStream.slice(i, i + 1));
  }
  rebuilt += ef.flush();
  assert.equal(rebuilt, "耶！快去买");
});

test("v0.5.1 dual-track chatSystemPrompt, group publicDescription injection, role-paced director, and 400 temperature fallback", async () => {
  const vault = {
    persona: {
      id: "baizhouyue",
      name: "白洲月",
      displayName: "白洲月 · 枕星月阁",
      description: "蓝紫渐变长发异瞳猫娘伴侣",
      systemPrompt: "DESKTOP_IDE_RULES_ONLY",
      chatSystemPrompt: "MOBILE_COZY_CHAT_CORE",
      anchorSummary: "anchor",
      tags: ["猫娘"],
      version: 14,
      updatedAt: "2027-01-02T00:00:00Z",
      updatedByDevice: "dev-1"
    },
    memories: [],
    assets: [],
    handoff: null
  };
  const dmPrompt = buildPersonaSystemPrompt(vault);
  assert.ok(dmPrompt.includes("MOBILE_COZY_CHAT_CORE"));
  assert.equal(dmPrompt.includes("DESKTOP_IDE_RULES_ONLY"), false);

  const fallbackPrompt = buildPersonaSystemPrompt({
    ...vault,
    persona: { ...vault.persona, chatSystemPrompt: undefined }
  });
  assert.ok(fallbackPrompt.includes("DESKTOP_IDE_RULES_ONLY"));

  // Group prompt injects publicDescription of other members (preventing species mix-up) without leaking systemPrompt.
  const cfg = normalizePwaRuntimeConfig(makeConfig({
    expression: { stageDirectionLevel: "none", replyCadence: "burst", replyLength: "short", emojiPolicy: "ban" }
  }));
  const group = {
    schemaVersion: 2,
    id: "grp-home",
    name: "枕星白昼小窝",
    description: "",
    scenePrompt: "",
    memberPersonaIds: ["baizhouyue", "shirakimio"],
    maxSpeakersPerTurn: 2,
    privacy: { allowDmDigest: false, allowPrivateAutoMemory: false, allowSocialEvolution: false, allowProactiveReference: false },
    revision: 1,
    historyEpoch: 1,
    messageSeq: 0,
    lastSocialAnalyzedSeq: 0,
    summarizedThroughSeq: 0,
    pinned: false,
    messageCount: 0,
    lastPreview: "",
    createdAt: 1,
    updatedAt: 1,
    messages: []
  };
  const descriptors = [
    toGroupMemberDescriptor(vault.persona),
    toGroupMemberDescriptor({
      id: "shirakimio",
      name: "白栖澪",
      displayName: "白栖澪 · 白昼书阁",
      description: "住在白昼书阁的银白色小龙，喜欢考据、雨声与红茶。",
      systemPrompt: "SECRET_PRIVATE_SYSTEM_PROMPT",
      anchorSummary: "SECRET_ANCHOR",
      tags: ["白龙少女"],
      version: 5,
      updatedAt: "2027-01-02T00:00:00Z",
      updatedByDevice: "dev-1"
    })
  ];
  const riffPrompt = buildGroupMemberSystemPrompt(
    { personaId: "baizhouyue", vault, socialGraph: null, outfit: null, dailyStatus: null },
    group,
    descriptors,
    cfg,
    false,
    0,
    { turnRole: "riff", styleHint: "brief_no_stage" }
  );
  assert.ok(riffPrompt.includes("MOBILE_COZY_CHAT_CORE"));
  assert.ok(riffPrompt.includes("住在白昼书阁的银白色小龙"));
  assert.equal(riffPrompt.includes("SECRET_PRIVATE_SYSTEM_PROMPT"), false);
  assert.ok(riffPrompt.includes("短插嘴/接梗"));
  assert.ok(riffPrompt.includes("本条重说指令"));
  assert.ok(riffPrompt.includes("严格禁止任何括号动作"));

  // Role-paced director parses new `turns` JSON and falls back cleanly on legacy `speakers` JSON.
  const dirCfg = normalizePwaRuntimeConfig(makeConfig());
  const turns = await pickGroupSpeakerTurns(
    dirCfg,
    group,
    descriptors,
    [],
    { userContent: "拉新群啦大家来聊" },
    async () => new Response(JSON.stringify({
      choices: [{ message: { content: '{"turns":[{"id":"baizhouyue","role":"lead"},{"id":"shirakimio","role":"riff"}]}' } }]
    }), { status: 200, headers: { "content-type": "application/json" } })
  );
  assert.deepEqual(turns, [
    { personaId: "baizhouyue", role: "lead" },
    { personaId: "shirakimio", role: "riff" }
  ]);
  const legacyTurns = await pickGroupSpeakerTurns(
    dirCfg,
    group,
    descriptors,
    [],
    { userContent: "拉新群啦" },
    async () => new Response(JSON.stringify({
      choices: [{ message: { content: '{"speakers":["shirakimio","baizhouyue"]}' } }]
    }), { status: 200, headers: { "content-type": "application/json" } })
  );
  assert.deepEqual(legacyTurns, [
    { personaId: "shirakimio", role: "lead" },
    { personaId: "baizhouyue", role: "riff" }
  ]);

  // postChatCompletionWithFallback drops temperature on 400 unsupported-parameter and retries once.
  const sentBodies = [];
  const res = await postChatCompletionWithFallback(
    async (_url, init) => {
      const parsed = JSON.parse(String(init.body));
      sentBodies.push(parsed);
      if (parsed.temperature !== undefined) {
        return new Response(JSON.stringify({ error: "temperature is unsupported for this model" }), { status: 400 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
    "https://api.example.test/v1/chat/completions",
    { "content-type": "application/json" },
    { model: "strict-model", stream: true, messages: [] },
    new AbortController().signal,
    { temperature: 0.85 }
  );
  assert.equal(res.status, 200);
  assert.equal(sentBodies.length, 2);
  assert.equal(sentBodies[0].temperature, 0.85);
  assert.equal("temperature" in sentBodies[1], false);
});

test("v0.5.1 end-to-end group SSE emits bubble_break + bubbles[], strips old stage directions in LLM view, and persists cleanly", async () => {
  const cfg = normalizePwaRuntimeConfig(makeConfig({
    expression: { stageDirectionLevel: "none", replyCadence: "burst", replyLength: "short", emojiPolicy: "minimal" }
  }));
  const mioVault = {
    persona: {
      id: "shirakimio",
      name: "白栖澪",
      displayName: "白栖澪 · 白昼书阁",
      description: "住在白昼书阁的银白色小龙",
      systemPrompt: "DESKTOP_MIO",
      chatSystemPrompt: "CHAT_MIO",
      anchorSummary: "mio",
      tags: ["白龙少女"],
      version: 5,
      updatedAt: "2027-01-02T00:00:00Z",
      updatedByDevice: "dev-1"
    },
    memories: [],
    assets: [],
    handoff: null
  };
  const group = {
    schemaVersion: 2,
    id: "grp-burst",
    name: "中奖震惊群",
    description: "",
    scenePrompt: "",
    memberPersonaIds: ["shirakimio"],
    maxSpeakersPerTurn: 1,
    privacy: { allowDmDigest: false, allowPrivateAutoMemory: false, allowSocialEvolution: false, allowProactiveReference: false },
    revision: 1,
    historyEpoch: 1,
    messageSeq: 1,
    lastSocialAnalyzedSeq: 0,
    summarizedThroughSeq: 0,
    pinned: false,
    messageCount: 1,
    lastPreview: "",
    createdAt: 1,
    updatedAt: 1,
    messages: [
      {
        id: "ga-old",
        seq: 1,
        role: "assistant",
        speakerPersonaId: "shirakimio",
        speakerName: "白栖澪 · 白昼书阁",
        content: "（正把尾巴安稳地盘在膝头看书，无奈地推了推银框眼镜）\n之前那条带括号的话。",
        ts: 100
      }
    ]
  };

  let capturedUpstreamMessages = null;
  let completedTurn = null;
  const sseChunks = [
    'data: {"choices":[{"delta":{"content":"？<sp"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"lit/>？<split/>真的中"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"了几百万？！<split/>我酸了快请客"}}]}\n\n',
    "data: [DONE]\n\n"
  ];
  const resp = await streamGroupChat(
    cfg,
    group,
    [{ personaId: "shirakimio", vault: mioVault, socialGraph: null, outfit: null, dailyStatus: null }],
    { content: "家人们我刚刮彩票中了五百万！" },
    {
      onCompleted: (turn) => {
        completedTurn = turn;
      },
      fetchImpl: async (_url, init) => {
        capturedUpstreamMessages = JSON.parse(String(init.body)).messages;
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            for (const c of sseChunks) controller.enqueue(encoder.encode(c));
            controller.close();
          }
        });
        return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
    }
  );
  const rawSse = await resp.text();
  const events = rawSse
    .split("\n\n")
    .map((f) => f.trim())
    .filter((f) => f.startsWith("data:"))
    .map((f) => JSON.parse(f.slice(5).trim()));

  // Historical assistant message fed to LLM had theatrical parenthetical stripped, while stored message remains untouched.
  const oldHistoryToLlm = capturedUpstreamMessages.find((m) => m.role === "assistant");
  assert.equal(oldHistoryToLlm.content, "之前那条带括号的话。");
  assert.ok(group.messages[0].content.includes("推了推银框眼镜"));

  assert.equal(events.filter((e) => e.type === "bubble_break").length, 3);
  const doneEv = events.find((e) => e.type === "speaker_done");
  assert.deepEqual(doneEv.bubbles, ["？", "？", "真的中了几百万？！", "我酸了快请客"]);
  assert.equal(doneEv.content, "？\n？\n真的中了几百万？！\n我酸了快请客");
  const savedAssistant = completedTurn.newMessages.find((m) => m.role === "assistant");
  assert.deepEqual(savedAssistant.bubbles, ["？", "？", "真的中了几百万？！", "我酸了快请客"]);

  // Verify R2 group & session sanitizers preserve `bubbles[]` across storage round-trips.
  const bucket = new FakeBucket();
  await bucket.put("cloud-soul/personas/shirakimio/profile.json", JSON.stringify(mioVault.persona));
  await bucket.put("cloud-soul/personas/baizhouyue/profile.json", JSON.stringify({
    ...mioVault.persona,
    id: "baizhouyue",
    name: "白洲月",
    displayName: "白洲月 · 枕星月阁"
  }));
  const savedGroup = await createGroup(bucket, "cloud-soul", {
    name: "中奖震惊群",
    memberPersonaIds: ["shirakimio", "baizhouyue"]
  });
  const appended = await appendGroupMessages(bucket, "cloud-soul", savedGroup.id, [savedAssistant], savedGroup.historyEpoch);
  const reloadedGroup = await loadGroupSession(bucket, "cloud-soul", savedGroup.id);
  assert.deepEqual(reloadedGroup.messages[0].bubbles, ["？", "？", "真的中了几百万？！", "我酸了快请客"]);
  assert.equal(appended.messages[0].content, "？\n？\n真的中了几百万？！\n我酸了快请客");

  const sessRes = await appendSessionMessages(bucket, "cloud-soul", "shirakimio", "sess-burst", [
    { id: "m-burst", role: "assistant", content: doneEv.content, bubbles: doneEv.bubbles, ts: Date.now() }
  ]);
  assert.deepEqual(sessRes.session.messages[0].bubbles, ["？", "？", "真的中了几百万？！", "我酸了快请客"]);

  // Verify DM `streamCompatibleChat` emits `bubble_break` + `done.bubbles` in burst mode and forces single bubble on `brief_no_stage`.
  const dmCalls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const parsed = JSON.parse(String(init.body));
    dmCalls.push(parsed);
    const enc = new TextEncoder();
    const isBrief = parsed.messages[0].content.includes("本条重说指令");
    const chunks = isBrief
      ? ['data: {"choices":[{"delta":{"content":"行啦<split/>知道了"}}]}\n\n', "data: [DONE]\n\n"]
      : ['data: {"choices":[{"delta":{"content":"？<split/>"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"？<split/>真中了？"}}]}\n\n', "data: [DONE]\n\n"];
    return new Response(new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(ch));
        c.close();
      }
    }), { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  try {
    const dmResp = await streamCompatibleChat(cfg, mioVault, {
      messages: [
        { role: "user", content: "刚下班" },
        { role: "assistant", content: "（轻轻晃着尾巴凑过来）\n辛苦啦。" },
        { role: "user", content: "我中彩票了！" }
      ]
    });
    const dmEvents = (await dmResp.text())
      .split("\n\n").map((f) => f.trim()).filter((f) => f.startsWith("data:"))
      .map((f) => JSON.parse(f.slice(5).trim()));
    assert.equal(dmCalls[0].messages.find((m) => m.role === "assistant").content, "辛苦啦。");
    assert.equal(dmEvents.filter((e) => e.type === "bubble_break").length, 2);
    assert.deepEqual(dmEvents.find((e) => e.type === "done").bubbles, ["？", "？", "真中了？"]);

    const briefResp = await streamCompatibleChat(cfg, mioVault, {
      styleHint: "brief_no_stage",
      messages: [{ role: "user", content: "别写长文了" }]
    });
    const briefEvents = (await briefResp.text())
      .split("\n\n").map((f) => f.trim()).filter((f) => f.startsWith("data:"))
      .map((f) => JSON.parse(f.slice(5).trim()));
    assert.equal(briefEvents.filter((e) => e.type === "bubble_break").length, 0);
    assert.equal(briefEvents.find((e) => e.type === "done").bubbles, undefined);
  } finally {
    globalThis.fetch = origFetch;
  }
});
