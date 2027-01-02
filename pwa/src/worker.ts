import { selectPushTargets } from "../../src/types.ts";
import { BackgroundPolicyError, backgroundEndpoints } from "./background-policy.ts";
import { resolveAutoMemoryPermission } from "./vault.ts";
import {
  clearSessionCookie,
  createSessionCookie,
  isAuthEnabled,
  isRequestAuthenticated,
  verifyPassword
} from "./auth.ts";
import {
  ChatError,
  classifyAssetsWithAi,
  generateDailyStatus,
  generateProactivePushMessage,
  generateRollingSummary,
  planRollingSummary,
  sanitizeChatMessages,
  streamCompatibleChat,
  summarizeHandoffFromChat,
  summarizeMemory,
  type ChatRequestBody,
  type ClassifyAssetsRequestBody,
  type HandoffSummaryRequestBody,
  type MemorySummaryRequestBody
} from "./chat.ts";
import {
  PWA_APPROVAL_ACTIONS,
  enabledLlmEndpoints,
  isLlmConfigured,
  listEndpointSummaries,
  loadRuntimeConfig,
  isRuntimeConfigCurrent,
  saveMobilePolicies,
  resolveExpressionConfig,
  resolvePersonaTtsConfig,
  resolveWebPushConfig,
  summarizeVoiceCapabilities,
  type PwaApprovalAction,
  type RuntimeConfigEnv,
  type PwaApprovalRequest
} from "./config.ts";
import {
  appendGroupMessages,
  applyGroupRollingSummary,
  clearGroupAvatar,
  createGroup,
  deleteGroup,
  listGroups,
  loadGroupSession,
  loadRecentGroupDigestsForPersona,
  loadSocialHubOverview,
  markGroupSocialAnalyzed, planGroupAnalysis,
  readGroupAvatar,
  saveGroupAvatar,
  updateGroup
} from "./groups.ts";
import {
  evolveGroupSocialGraphs,
  applySocialProposals, type SocialProposal,
  generateGroupRollingSummary,
  streamGroupChat,
  summarizeGroupToMemoryDraft,
  summarizeSocialLinksForPersona,
  toGroupMemberDescriptor,
  type GroupChatRequestBody,
  type GroupMemberContext
} from "./group-chat.ts";
import {
  readPersonaDirectory,
  rebuildAllProjections,
  resolveDirectoryEntriesForIds
} from "./projections.ts";
import {
  PushError,
  broadcastWebPush,
  evaluateProactivePushGate,
  listPushSubscriptions,
  readPushDeliveryState,
  removePushSubscription,
  savePushDeliveryState,
  upsertPushSubscription,
  validatePushSubscriptionInput
} from "./push.ts";
import {
  MAX_STT_AUDIO_BYTES,
  VoiceError,
  base64ToBytes,
  synthesizeSpeechWithFailover,
  transcribeAudioWithLlm
} from "./voice.ts";
import {
  DAILY_SLOT_LABELS,
  MAX_ASSET_BYTES,
  MAX_THUMB_BYTES,
  VaultError,
  appendSessionMessages,
  applySessionRollingSummary,
  cancelApproval,
  clampTimezoneOffsetMinutes,
  cleanStringList,
  clearOutfit,
  createApproval,
  deleteSession,
  fetchAssetMedia,
  formatDateAtOffset,
  isValidId,
  listApprovals,
  listPersonas,
  listSessions,
  loadPersonaCard,
  loadPersonaVault,
  loadSession,
  mutateSession,
  parseTagsInput,
  readDailyStatus,
  readGalleryConfig,
  readHandoff,
  readOutfit,
  readSocialGraph,
  resolveDailySlotKey,
  safeRasterImageMime,
  saveDailyStatus,
  saveGalleryConfig,
  saveHandoff,
  saveMemory,
  saveOutfit,
  saveSession,
  saveSocialGraph, type SessionMutation, type SocialMutation,
  sniffRasterImageMime,
  updateAsset,
  updateHandoffStatus,
  uploadAsset
} from "./vault.ts";

export interface Env extends RuntimeConfigEnv {
  ASSETS: Fetcher;
  VAULT_BUCKET?: R2Bucket;
  VAULT_PREFIX?: string;
  PWA_DEVICE_ID?: string;
  APP_PASSWORD?: string;
  LLM_BASE_URL?: string;
  LLM_API_KEY?: string;
  LLM_MODEL?: string;
  PWA_CONFIG_KEY?: string;
}

const SERVICE_VERSION = "0.5.1";
const MAX_LOGIN_BODY_BYTES = 4 * 1024;
const MAX_JSON_BODY_BYTES = 16 * 1024 * 1024;
const MAX_MULTIPART_BODY_BYTES = 20 * 1024 * 1024;

function json(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data, null, 2), { status, headers });
}

function errorResponse(err: unknown): Response {
  if (err instanceof BackgroundPolicyError) {
    return json({ ok: false, code: "BACKGROUND_PAUSED", error: err.message }, 403);
  }
  if (err instanceof VaultError) {
    return json({ ok: false, conflict: err.conflict, error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status);
  }
  if (err instanceof ChatError) {
    return json({ ok: false, error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status);
  }
  if (err instanceof VoiceError) {
    return json({ ok: false, error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status);
  }
  if (err instanceof PushError) {
    return json({ ok: false, error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status);
  }
  console.error("cloud-soul-pwa error", err);
  return json({ ok: false, error: "服务器内部错误" }, 500);
}

// Store only a verifier. Returning an approval must never disclose its cancellation credential.
async function installationVerifier(request: Request, fallback?: unknown): Promise<string | undefined> {
  const token = request.headers.get("x-cloudsoul-client-id") || (typeof fallback === "string" ? fallback : "");
  if (!token.trim()) return undefined;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token.trim()));
  return "sha256-" + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

function deviceIdOf(env: Env): string {
  const raw = (env.PWA_DEVICE_ID || "mobile-pwa").trim();
  return isValidId(raw) ? raw : "mobile-pwa";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function contentLengthExceeds(request: Request, maxBytes: number): boolean {
  const raw = request.headers.get("content-length");
  if (!raw) return false;
  const length = Number(raw);
  return Number.isFinite(length) && length > maxBytes;
}

function payloadTooLarge(): Response {
  return json(
    { ok: false, code: "PAYLOAD_TOO_LARGE", error: "请求体过大" },
    413
  );
}

async function parseJsonObject(
  request: Request,
  maxBytes = MAX_JSON_BODY_BYTES
): Promise<Record<string, unknown> | null> {
  if (contentLengthExceeds(request, maxBytes)) {
    throw new VaultError("请求体过大", 413, "PAYLOAD_TOO_LARGE");
  }
  try {
    const parsed = (await request.json()) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function stringField(body: Record<string, unknown>, key: string): string | undefined {
  return typeof body[key] === "string" ? (body[key] as string) : undefined;
}

function decodePathSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function isSameOriginMutation(request: Request, url: URL): boolean {
  const origin = request.headers.get("origin");
  if (origin !== null) {
    return origin === url.origin;
  }
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite !== null && secFetchSite.trim().toLowerCase() === "cross-site") {
    return false;
  }
  return true;
}

function applyApiSecurityHeaders(pathname: string, response: Response): Response {
  if (!pathname.startsWith("/api/")) return response;
  const headers = new Headers(response.headers);
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  headers.set("x-frame-options", "DENY");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

async function resolvePersonaId(
  bucket: R2Bucket,
  prefix: string | undefined,
  requested: unknown
): Promise<{ id: string } | { response: Response }> {
  const candidate = typeof requested === "string" ? requested.trim() : "";
  if (candidate) {
    if (!isValidId(candidate)) {
      return { response: json({ ok: false, error: "无效的 personaId" }, 400) };
    }
    return { id: candidate };
  }
  const directory = await readPersonaDirectory(bucket, prefix);
  if (directory.personas.length === 0) {
    return {
      response: json({ ok: false, error: "R2 金库中尚未找到人设卡" }, 404)
    };
  }
  return { id: directory.personas[0].id };
}

/**
 * Whitelist + shape a persona.update payload submitted from mobile. The desktop applies
 * these fields onto the existing persona card only after a human approves the request.
 */
function sanitizePersonaPayload(raw: Record<string, unknown>): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const key of ["displayName", "description", "systemPrompt", "anchorSummary", "name"] as const) {
    if (typeof raw[key] === "string") {
      const value = (raw[key] as string).trim();
      if (value) payload[key] = value.slice(0, 20000);
    }
  }
  if (typeof raw.chatSystemPrompt === "string") {
    payload.chatSystemPrompt = raw.chatSystemPrompt.trim().slice(0, 20000);
  }
  if (Array.isArray(raw.tags)) {
    payload.tags = cleanStringList(raw.tags, 20, 40);
  }
  if (isRecord(raw.relationship)) {
    const rel = raw.relationship;
    const out: Record<string, unknown> = {};
    if (typeof rel.intimacy === "number" && Number.isFinite(rel.intimacy)) {
      out.intimacy = Math.max(0, Math.min(100, Math.round(rel.intimacy)));
    }
    for (const key of ["relationshipLabel", "stage", "userCallsign", "mood", "impression"] as const) {
      if (typeof rel[key] === "string") out[key] = (rel[key] as string).slice(0, key === "impression" ? 4000 : 200);
    }
    if (Object.keys(out).length > 0) payload.relationship = out;
  }
  if (isRecord(raw.relationshipPolicy) && typeof raw.relationshipPolicy.enabled === "boolean") {
    payload.relationshipPolicy = { enabled: raw.relationshipPolicy.enabled };
  }
  if (isRecord(raw.autoMemory)) {
    const auto = raw.autoMemory;
    const out: Record<string, unknown> = {};
    if (typeof auto.enabled === "boolean") out.enabled = auto.enabled;
    if (auto.sensitivity === "low" || auto.sensitivity === "balanced" || auto.sensitivity === "high") {
      out.sensitivity = auto.sensitivity;
    }
    if (typeof auto.customCriteria === "string") out.customCriteria = auto.customCriteria.slice(0, 2000);
    if (Object.keys(out).length > 0) payload.autoMemory = out;
  }
  return payload;
}

async function handleRequest(
  request: Request,
  env: Env,
  url: URL,
  ctx?: ExecutionContext
): Promise<Response> {
  const { pathname } = url;

  // Same-origin CSRF guard for every state-changing /api/* request.
  if (
    pathname.startsWith("/api/") &&
    !["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase()) &&
    !isSameOriginMutation(request, url)
  ) {
    return json({ ok: false, code: "CROSS_ORIGIN_BLOCKED", error: "禁止跨站请求" }, 403);
  }

      // 1. Public health check & auth status
      if (pathname === "/api/health" && request.method === "GET") {
        const resolved = await loadRuntimeConfig(env);
        const config = resolved.config;
        const authEnabled = await isAuthEnabled(env);
        const authenticated = await isRequestAuthenticated(request, env);
        const publicHealth = {
          ok: true,
          service: "cloud-soul-pwa",
          version: SERVICE_VERSION,
          r2Bound: Boolean(env.VAULT_BUCKET),
          authEnabled,
          authenticated,
          llmConfigured: isLlmConfigured(config),
          configSource: resolved.source,
          configError: resolved.configError ?? null,
          endpointCount: enabledLlmEndpoints(config).length,
          timestamp: new Date().toISOString()
        };
        if (authenticated || !authEnabled) {
          return json({
            ...publicHealth,
            configUpdatedAt: config.updatedAt,
            configUpdatedByDevice: config.updatedByDevice,
            authVersion: config.auth.authVersion,
            allowClientModelSwitch: config.llm.allowClientModelSwitch,
            summaryEndpointId: config.summaryEndpointId ?? null,
            features: config.features,
            endpoints: listEndpointSummaries(config),
            vaultPrefix: env.VAULT_PREFIX || "cloud-soul",
            deviceId: deviceIdOf(env)
          });
        }
        return json(publicHealth);
      }

      // 2. Auth login / logout
      if (pathname === "/api/auth/login" && request.method === "POST") {
        if (contentLengthExceeds(request, MAX_LOGIN_BODY_BYTES)) {
          return payloadTooLarge();
        }
        if (!(await isAuthEnabled(env))) {
          return json({ ok: true, authEnabled: false });
        }
        const body = await parseJsonObject(request, MAX_LOGIN_BODY_BYTES);
        if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
        const password = typeof body.password === "string" ? body.password : "";
        const ok = await verifyPassword(password, env);
        if (!ok) {
          return json({ ok: false, error: "密码不正确" }, 401);
        }
        const cookie = await createSessionCookie(request, env);
        return json({ ok: true }, 200, { "set-cookie": cookie });
      }

      if (pathname === "/api/auth/logout" && request.method === "POST") {
        return json({ ok: true }, 200, { "set-cookie": clearSessionCookie(request) });
      }

      // 3. Protected API routes
      if (pathname.startsWith("/api/")) {
        const authenticated = await isRequestAuthenticated(request, env);
        if (!authenticated) {
          return json({ ok: false, error: "Unauthorized" }, 401);
        }

        // POST /api/config/refresh — force-refresh decrypted runtime config (bypass 30s cache)
        if (pathname === "/api/config/refresh" && request.method === "POST") {
          const resolved = await loadRuntimeConfig(env, { forceRefresh: true });
          const config = resolved.config;
          return json({
            ok: true,
            configSource: resolved.source,
            configError: resolved.configError ?? null,
            llmConfigured: isLlmConfigured(config),
            authEnabled: config.auth.enabled === true,
            authVersion: config.auth.authVersion,
            allowClientModelSwitch: config.llm.allowClientModelSwitch,
            summaryEndpointId: config.summaryEndpointId ?? null,
            features: config.features,
            voice: summarizeVoiceCapabilities(config),
            endpoints: listEndpointSummaries(config),
            updatedAt: config.updatedAt,
            updatedByDevice: config.updatedByDevice
          });
        }

        // POST /api/tts — pure cloud API TTS with multi-segment emotion direction & optional failover
        if (pathname === "/api/tts" && request.method === "POST") {
          const body = await parseJsonObject(request, 64 * 1024);
          if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
          const rawText = typeof body.text === "string" ? body.text : "";
          const localHour =
            typeof body.localHour === "number" &&
            Number.isFinite(body.localHour) &&
            body.localHour >= 0 &&
            body.localHour <= 23
              ? Math.floor(body.localHour)
              : undefined;
          const ttsPersonaId =
            typeof body.personaId === "string" && isValidId(body.personaId.trim())
              ? body.personaId.trim()
              : undefined;
          const resolved = await loadRuntimeConfig(env);
          const effectiveTts = resolvePersonaTtsConfig(resolved.config.tts, ttsPersonaId);
          const result = await synthesizeSpeechWithFailover(
            effectiveTts,
            rawText,
            globalThis.fetch,
            { runtimeConfig: resolved.config, localHour }
          );
          if (!result.ok) {
            return json({
              ok: true,
              fallback: "silent",
              reason: result.reason,
              tried: result.tried
            });
          }
          return new Response(result.audio, {
            status: 200,
            headers: {
              "content-type": result.contentType,
              "cache-control": "no-store",
              "x-tts-track": result.track,
              "x-tts-provider": result.provider,
              "x-tts-director": result.director,
              "x-tts-mood": encodeURIComponent(result.moodSummary || ""),
              "x-tts-latency-ms": String(result.latencyMs)
            }
          });
        }

        // POST /api/stt — voice input transcription via configured Gemini Flash / multimodal endpoint
        if (pathname === "/api/stt" && request.method === "POST") {
          if (contentLengthExceeds(request, MAX_STT_AUDIO_BYTES + 2 * 1024 * 1024)) {
            return payloadTooLarge();
          }
          const resolved = await loadRuntimeConfig(env);
          const contentType = (request.headers.get("content-type") || "").toLowerCase();
          let audioBytes: Uint8Array | null = null;
          let mimeType = "audio/mp4";

          try {
            if (contentType.includes("multipart/form-data")) {
              const form = await request.formData();
              const fileValue = form.get("audio") as unknown;
              if (
                !fileValue ||
                typeof fileValue !== "object" ||
                typeof (fileValue as Blob).arrayBuffer !== "function"
              ) {
                return json({ ok: false, error: "缺少 audio 音频文件字段" }, 400);
              }
              const file = fileValue as Blob;
              if (file.size > MAX_STT_AUDIO_BYTES) return payloadTooLarge();
              audioBytes = new Uint8Array(await file.arrayBuffer());
              mimeType = file.type || "audio/mp4";
            } else {
              const body = await parseJsonObject(request, MAX_STT_AUDIO_BYTES * 2);
              if (!body || typeof body.audioBase64 !== "string" || !body.audioBase64.trim()) {
                return json({ ok: false, error: "缺少音频数据（multipart audio 或 audioBase64）" }, 400);
              }
              const rawB64 = body.audioBase64.trim().replace(/^data:[^;]+;base64,/i, "");
              audioBytes = base64ToBytes(rawB64);
              mimeType = typeof body.mimeType === "string" && body.mimeType.trim() ? body.mimeType.trim() : "audio/mp4";
            }

            const result = await transcribeAudioWithLlm(resolved.config, audioBytes, mimeType);
            return json(result);
          } catch (err) {
            return errorResponse(err);
          }
        }

        if (!env.VAULT_BUCKET) {
          return json(
            {
              ok: false,
              code: "R2_NOT_BOUND",
              error: "R2 bucket (VAULT_BUCKET) is not configured in wrangler.jsonc yet."
            },
            503
          );
        }
        const bucket = env.VAULT_BUCKET;
        const prefix = env.VAULT_PREFIX;
        const deviceId = deviceIdOf(env);

        if (pathname === "/api/config/policies" && request.method === "POST") {
          const body = await parseJsonObject(request, 64 * 1024);
          const current = await loadRuntimeConfig(env, { forceRefresh: true });
          if (current.source !== "r2" || !current.config.auth.enabled || !await isRequestAuthenticated(request, env)) {
            return json({ ok: false, error: "请先启用并登录 PWA，或从桌面设置权限" }, 403);
          }
          if (!body || !await saveMobilePolicies(env, body, deviceId)) {
            return json({ ok: false, error: "设置已变更，请刷新后重试" }, 409);
          }
          return json({ ok: true });
        }

        // GET /api/personas — directory projection accelerated (1-2 GETs when warm, 0 LISTs)
        if (pathname === "/api/personas" && request.method === "GET") {
          const [directory, resolved] = await Promise.all([
            readPersonaDirectory(bucket, prefix),
            loadRuntimeConfig(env)
          ]);
          const { config } = resolved;
          const summaries = directory.personas.map((p) => ({
            permission: resolveAutoMemoryPermission(
              {
                autoMemory: p.autoMemory ? { enabled: p.autoMemory.enabled, sensitivity: p.autoMemory.sensitivity ?? "balanced" } : undefined,
                memoryPolicy:
                  p.legacyAutoMemoryEnabled !== undefined
                    ? { autoMemoryEnabled: p.legacyAutoMemoryEnabled }
                    : undefined
              },
              config.features.allowAutoMemoryCard
            ),
            relationshipPolicy: p.relationshipPolicy,
            autoMemory: p.autoMemory ? { enabled: p.autoMemory.enabled } : undefined,
            legacyEnabled: p.legacyAutoMemoryEnabled,
            id: p.id,
            name: p.name,
            displayName: p.displayName,
            description: p.description,
            avatarAssetId: p.avatarAssetId,
            ...(p.avatarSha256 ? { avatarSha256: p.avatarSha256 } : {}),
            tags: p.tags,
            version: p.version,
            updatedAt: p.updatedAt
          }));
          return json({ ok: true, personas: summaries });
        }

        // POST /api/projections/rebuild — controlled rebuild of directory & overview projections
        if (pathname === "/api/projections/rebuild" && request.method === "POST") {
          const rebuilt = await rebuildAllProjections(bucket, prefix);
          return json({
            ok: true,
            personaCount: rebuilt.directory.personas.length,
            overviewCount: rebuilt.overviews.length,
            generatedAt: rebuilt.directory.generatedAt
          });
        }

        // GET /api/vault?personaId=<id>&includeArchived=0|1
        if (pathname === "/api/vault" && request.method === "GET") {
          const requestedId = url.searchParams.get("personaId")?.trim();
          if (requestedId && !isValidId(requestedId)) {
            return json({ ok: false, error: "无效的 personaId" }, 400);
          }
          let targetId = requestedId;
          if (!targetId) {
            const directory = await readPersonaDirectory(bucket, prefix);
            if (directory.personas.length === 0) {
              return json({ ok: true, personas: [], vault: null });
            }
            targetId = directory.personas[0].id;
          }

          const includeArchivedParam = url.searchParams.get("includeArchived");
          const includeArchived = includeArchivedParam === "1" || includeArchivedParam === "true";
          const vault = await loadPersonaVault(bucket, prefix, targetId, { includeArchived });
          if (!vault) {
            return json({ ok: false, error: `Persona "${targetId}" not found in R2` }, 404);
          }

          const [handoff, outfit, dailyStatus, galleryConfig, socialGraph, recentGroupDigests, approvals, resolved] =
            await Promise.all([
              readHandoff(bucket, prefix, targetId),
              readOutfit(bucket, prefix, targetId),
              readDailyStatus(bucket, prefix, targetId),
              readGalleryConfig(bucket, prefix, targetId),
              readSocialGraph(bucket, prefix, targetId),
              loadRecentGroupDigestsForPersona(bucket, prefix, targetId),
              listApprovals(bucket, prefix, { personaId: targetId }),
              loadRuntimeConfig(env)
            ]);
          const config = resolved.config;

          return json({
            ok: true,
            vault: {
              persona: vault.persona,
              memories: vault.memories,
              assets: vault.assets,
              counts: {
                ...vault.counts,
                approvalsPending: approvals.filter((item) => item.status === "pending").length
              },
              handoff,
              outfit,
              dailyStatus,
              galleryConfig,
              socialGraph,
              recentGroupDigests,
              approvals,
              endpoints: listEndpointSummaries(config),
              summaryEndpointId: config.summaryEndpointId ?? null,
              features: config.features,
              voice: summarizeVoiceCapabilities(config, vault.persona.id),
              voiceRevision: config.updatedAt,
              ...speakerPlaybackFlags(config),
              allowClientModelSwitch: config.llm.allowClientModelSwitch,
              configSource: resolved.source
            }
          });
        }

        // GET /api/social-hub?tzOffset=480 — unified Friends & Groups overview for Proposal A
        if (pathname === "/api/social-hub" && request.method === "GET") {
          const tzOffset = clampTimezoneOffsetMinutes(url.searchParams.get("tzOffset"), 480);
          const hub = await loadSocialHubOverview(bucket, prefix, tzOffset);
          return json({ ok: true, ...hub });
        }

        // GET / PUT /api/social-links — per-persona directed relationship graph + user bond
        if (pathname === "/api/social-links") {
          if (request.method === "GET") {
            const persona = await resolvePersonaId(bucket, prefix, url.searchParams.get("personaId"));
            if ("response" in persona) return persona.response;
            const [socialGraph, personaCard] = await Promise.all([
              readSocialGraph(bucket, prefix, persona.id, true),
              loadPersonaCard(bucket, prefix, persona.id)
            ]);
            return json({
              ok: true,
              socialGraph: { ...socialGraph, links: socialGraph.links.filter(l => !l.deleted) },
              deletedRevisions: Object.fromEntries(socialGraph.links.filter(l => l.deleted).map(l => [l.targetPersonaId, l.revision])),
              relationship: personaCard?.relationship ?? null
            });
          }
          if (request.method === "PUT") {
            const body = await parseJsonObject(request);
            if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
            const persona = await resolvePersonaId(
              bucket,
              prefix,
              body.personaId ?? url.searchParams.get("personaId")
            );
            if ("response" in persona) return persona.response;
            try {
              const socialGraph = await saveSocialGraph(bucket, prefix, {
                personaId: persona.id,
                deviceId,
                links: body.links,
                mutations: (body.mutations ?? (body.mutation ? [body.mutation] : undefined)) as SocialMutation[] | undefined
              });
              return json({ ok: true, socialGraph });
            } catch (err) {
              return errorResponse(err);
            }
          }
        }

        // POST /api/social-links/auto-summarize — AI summarizes persona's peer relationships from group chats
        if (pathname === "/api/social-links/auto-summarize" && request.method === "POST") {
          const body = (await parseJsonObject(request)) ?? {};
          const persona = await resolvePersonaId(
            bucket,
            prefix,
            body.personaId ?? url.searchParams.get("personaId")
          );
          if ("response" in persona) return persona.response;
          try {
            const resolved = await loadRuntimeConfig(env);
            if (body.action === "apply") {
              if (!Array.isArray(body.proposals) || !body.proposals.length || body.proposals.length > 40) {
                return json({ ok: false, error: "请勾选提案" }, 400);
              }
              const proposals = body.proposals as SocialProposal[];
              const socialGraph = await applySocialProposals(bucket, prefix, persona.id, deviceId, proposals);
              const skipped = proposals.filter(p => !socialGraph.links.some(l => l.lastMutationId === p.mutationId));
              return json({ ok: !skipped.length, socialGraph, skipped,
                error: skipped.length ? "群聊或关系已变化，部分提案已跳过，请重新预览" : undefined }, skipped.length ? 409 : 200);
            }
            const result = await summarizeSocialLinksForPersona(
              resolved.config,
              bucket,
              prefix,
              persona.id,
              deviceId
            );
            return json({ ok: true, ...result });
          } catch (err) {
            return errorResponse(err);
          }
        }

        // GET /api/groups/avatars/:sha256 — custom group avatar image
        const groupAvatarReadMatch = pathname.match(/^\/api\/groups\/avatars\/([a-f0-9]{64})$/i);
        if (groupAvatarReadMatch && request.method === "GET") {
          const sha256 = groupAvatarReadMatch[1].toLowerCase();
          const obj = await readGroupAvatar(bucket, prefix, sha256);
          if (!obj) return json({ ok: false, error: "Group avatar not found" }, 404);
          return new Response(obj.body, {
            status: 200,
            headers: safeGroupAvatarHeaders(obj.httpMetadata?.contentType || "image/jpeg")
          });
        }

        // POST / DELETE /api/groups/:id/avatar — upload or clear custom group avatar
        const groupAvatarWriteMatch = pathname.match(/^\/api\/groups\/([^/]+)\/avatar$/);
        if (groupAvatarWriteMatch) {
          const groupId = decodePathSegment(groupAvatarWriteMatch[1]);
          if (groupId === null || !isValidId(groupId)) {
            return json({ ok: false, error: "无效的群聊 ID" }, 400);
          }
          if (request.method === "DELETE") {
            try {
              const group = await clearGroupAvatar(bucket, prefix, groupId);
              return json({ ok: true, group });
            } catch (err) {
              return errorResponse(err);
            }
          }
          if (request.method === "POST") {
            const ct = (request.headers.get("content-type") || "").toLowerCase();
            if (!ct.includes("multipart/form-data")) {
              return json({ ok: false, error: "请使用 multipart/form-data 上传群头像" }, 400);
            }
            if (contentLengthExceeds(request, 6 * 1024 * 1024)) {
              return payloadTooLarge();
            }
            let form: FormData;
            try {
              form = await request.formData();
            } catch {
              return json({ ok: false, error: "无法解析上传表单" }, 400);
            }
            const fileValue = form.get("file");
            if (
              !fileValue ||
              typeof fileValue !== "object" ||
              typeof (fileValue as Blob).arrayBuffer !== "function"
            ) {
              return json({ ok: false, error: "缺少头像图片文件字段 file" }, 400);
            }
            const fileBlob = fileValue as File;
            if (fileBlob.size === 0 || fileBlob.size > 4 * 1024 * 1024) {
              return json({ ok: false, error: "群头像图片大小需在 4MB 以内" }, 400);
            }
            const bytes = new Uint8Array(await fileBlob.arrayBuffer());
            const mimeType = sniffRasterImageMime(bytes);
            if (!mimeType) {
              return json({ ok: false, error: "仅支持 JPEG / PNG / WebP / GIF 图片" }, 400);
            }
            try {
              const group = await saveGroupAvatar(bucket, prefix, groupId, bytes, mimeType);
              return json({ ok: true, group });
            } catch (err) {
              return errorResponse(err);
            }
          }
        }

        // GET / POST /api/groups — list & create multi-persona group chats
        if (pathname === "/api/groups") {
          if (request.method === "GET") {
            const index = await listGroups(bucket, prefix);
            return json({ ok: true, updatedAt: index.updatedAt, groups: index.groups });
          }
          if (request.method === "POST") {
            const body = await parseJsonObject(request);
            if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
            try {
              const group = await createGroup(bucket, prefix, {
                name: stringField(body, "name"),
                description: stringField(body, "description"),
                scenePrompt: stringField(body, "scenePrompt"),
                memberPersonaIds: body.memberPersonaIds,
                maxSpeakersPerTurn:
                  typeof body.maxSpeakersPerTurn === "number" ? body.maxSpeakersPerTurn : undefined,
                privacy: body.privacy, syncToDm: body.syncToDm === true,
                pinned: body.pinned === true
              });
              return json({ ok: true, group }, 201);
            } catch (err) {
              return errorResponse(err);
            }
          }
        }

        // POST /api/groups/:id/chat — two-stage multi-persona group chat SSE stream
        const groupChatMatch = pathname.match(/^\/api\/groups\/([^/]+)\/chat$/);
        if (groupChatMatch && request.method === "POST") {
          const groupId = decodePathSegment(groupChatMatch[1]);
          if (groupId === null || !isValidId(groupId)) {
            return json({ ok: false, error: "无效的群聊 ID" }, 400);
          }
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
          const [group, resolved] = await Promise.all([
            loadGroupSession(bucket, prefix, groupId),
            loadRuntimeConfig(env, { forceRefresh: true })
          ]);
          if (!group) return json({ ok: false, error: "云端未找到该群聊" }, 404);

          // Stage 1: resolve ONLY lightweight public member descriptors (0 Vault/event reads).
          const memberEntries = await resolveDirectoryEntriesForIds(bucket, prefix, group.memberPersonaIds);
          const memberDescriptors = memberEntries.map(toGroupMemberDescriptor);
          const hydratedMap = new Map<string, GroupMemberContext>();
          const hydrateMember = async (pid: string): Promise<GroupMemberContext | null> => {
            const cached = hydratedMap.get(pid);
            if (cached) return cached;
            const [mv, socialGraph, outfit, dailyStatus] = await Promise.all([
              loadPersonaVault(bucket, prefix, pid),
              readSocialGraph(bucket, prefix, pid),
              readOutfit(bucket, prefix, pid),
              readDailyStatus(bucket, prefix, pid)
            ]);
            if (!mv) return null;
            const validDaily =
              dailyStatus &&
              dailyStatus.date === formatDateAtOffset(Date.now(), dailyStatus.timezoneOffsetMinutes)
                ? dailyStatus
                : null;
            const hydrated: GroupMemberContext = {
              personaId: pid,
              vault: mv,
              socialGraph,
              outfit,
              dailyStatus: validDaily
            };
            hydratedMap.set(pid, hydrated);
            return hydrated;
          };

          const groupChatBody = body as GroupChatRequestBody;
          return streamGroupChat(resolved.config, group, memberDescriptors, groupChatBody, {
            signal: request.signal,
            hydrateMember,
            onAutoSaveMemory: async (speakerPid, proposal) => {
              const speaker = hydratedMap.get(speakerPid);
              const globalEnabled = (await loadRuntimeConfig(env, { forceRefresh: true })).config.features.allowAutoMemoryCard;
              const latest = await loadGroupSession(bucket, prefix, group.id);
              if (!latest || latest.historyEpoch !== group.historyEpoch || latest.privacy.allowPrivateAutoMemory !== true ||
                  !latest.memberPersonaIds.includes(speakerPid)) return null;
              if (!speaker || !resolveAutoMemoryPermission(speaker.vault.persona, globalEnabled, groupChatBody.autoMemoryEnabled).effectiveEnabled) return null;
              const extraTags = Array.from(new Set(["群聊", group.name.slice(0, 18), ...(proposal.tags || [])])).slice(
                0,
                8
              );
              const res = await saveMemory(bucket, prefix, {
                personaId: speakerPid,
                deviceId,
                layer: "journal",
                source: "auto",
                title: formatAutoMemoryTitle(proposal.title, groupChatBody.localTime),
                content: proposal.content,
                mood: proposal.mood,
                tags: extraTags,
                importance: proposal.importance
              }, { globalEnabled, requestEnabled: groupChatBody.autoMemoryEnabled });
              return res.memory;
            },
            onCompleted: async (turn) => {
              const saved = await appendGroupMessages(bucket, prefix, group.id, turn.newMessages, group.historyEpoch);
              if (saved.historyEpoch !== group.historyEpoch) return;
              const { summary: chunk } = planGroupAnalysis(saved, false);
              if (chunk.length) {
                const task = (async () => {
                  const summary = await generateGroupRollingSummary(resolved.config, saved, chunk);
                  if (summary) {
                    const lastChunk = chunk[chunk.length - 1];
                    await applyGroupRollingSummary(bucket, prefix, {
                      groupId: saved.id,
                      rollingSummary: summary,
                      summarizedThroughSeq: lastChunk.seq, historyEpoch: saved.historyEpoch,
                      summarizedUpToMessageId: lastChunk?.id
                    });
                  }
                })();
                if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(task);
                else void task;
              }

              // Automatically summarize & evolve participating members' directed social graphs
              // ONLY when explicitly consented by group privacy AND delta >= 2 messages.
              if (
                saved.privacy.allowSocialEvolution === true &&
                memberDescriptors.length >= 2 &&
                saved.messageSeq - saved.lastSocialAnalyzedSeq >= 2
              ) {
                const socialTask = (async () => {
                  try {
                    const socialMembers = (await Promise.all(
                      memberDescriptors.map(async d => {
                        const card = await loadPersonaCard(bucket, prefix, d.personaId);
                        if (!card) return null;
                        return { personaId: card.id, displayName: card.displayName || card.name,
                          socialGraph: await readSocialGraph(bucket, prefix, card.id, true) };
                      })
                    )).filter(m => m !== null);
                    if (socialMembers.length < 2) return;
                    const hasMissingLink = socialMembers.some((m) =>
                      socialMembers.some(
                        (other) =>
                          other.personaId !== m.personaId &&
                          !m.socialGraph.links.some((l) => !l.deleted && l.targetPersonaId === other.personaId)
                      )
                    );
                    const { social: pending } = planGroupAnalysis(saved, hasMissingLink);
                    if (pending.length < 2) return;
                    const evo = await evolveGroupSocialGraphs(
                      resolved.config,
                      bucket,
                      prefix,
                      { ...saved, messages: pending },
                      socialMembers,
                      { deviceId }
                    );
                    if (evo.analyzed) {
                      await markGroupSocialAnalyzed(bucket, prefix, saved.id, pending[pending.length - 1].seq, saved.historyEpoch);
                    }
                  } catch (err) {
                    console.error("group social graph auto-evolution failed", err);
                  }
                })();
                if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(socialTask);
                else void socialTask;
              }
            }
          });
        }

        // POST /api/groups/:id/summarize-memory — distill group conversation into a shared memory draft
        const groupSummarizeMatch = pathname.match(/^\/api\/groups\/([^/]+)\/summarize-memory$/);
        if (groupSummarizeMatch && request.method === "POST") {
          const groupId = decodePathSegment(groupSummarizeMatch[1]);
          if (groupId === null || !isValidId(groupId)) {
            return json({ ok: false, error: "无效的群聊 ID" }, 400);
          }
          const [group, resolved] = await Promise.all([
            loadGroupSession(bucket, prefix, groupId),
            loadRuntimeConfig(env, { forceRefresh: true })
          ]);
          if (!group) return json({ ok: false, error: "云端未找到该群聊" }, 404);
          const draft = await summarizeGroupToMemoryDraft(resolved.config, group);
          return json({ ok: true, draft });
        }

        // GET / PUT / DELETE /api/groups/:id
        const groupItemMatch = pathname.match(/^\/api\/groups\/([^/]+)$/);
        if (groupItemMatch) {
          const groupId = decodePathSegment(groupItemMatch[1]);
          if (groupId === null || !isValidId(groupId)) {
            return json({ ok: false, error: "无效的群聊 ID" }, 400);
          }
          if (request.method === "GET") {
            const group = await loadGroupSession(bucket, prefix, groupId);
            if (!group) return json({ ok: false, error: "云端未找到该群聊" }, 404);
            return json({ ok: true, group });
          }
          if (request.method === "PUT") {
            const body = await parseJsonObject(request);
            if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
            try {
              const group = await updateGroup(bucket, prefix, groupId, {
                name: stringField(body, "name"),
                description: stringField(body, "description"),
                scenePrompt: stringField(body, "scenePrompt"),
                memberPersonaIds: body.memberPersonaIds,
                maxSpeakersPerTurn:
                  typeof body.maxSpeakersPerTurn === "number" ? body.maxSpeakersPerTurn : undefined,
                privacy: body.privacy, syncToDm: typeof body.syncToDm === "boolean" ? body.syncToDm : undefined,
                historyEpoch: typeof body.historyEpoch === "number" ? body.historyEpoch : undefined,
                baseMessageSeq: typeof body.baseMessageSeq === "number" ? body.baseMessageSeq : undefined,
                pinned: typeof body.pinned === "boolean" ? body.pinned : undefined,
                messages: body.messages,
                clearMessages: body.clearMessages === true
              });
              return json({ ok: true, group });
            } catch (err) {
              return errorResponse(err);
            }
          }
          if (request.method === "DELETE") {
            try {
              const result = await deleteGroup(bucket, prefix, groupId);
              return json({ ok: true, deleted: result.deleted });
            } catch (err) {
              return errorResponse(err);
            }
          }
        }

        // GET / PUT / DELETE /api/outfit — wardrobe outfit linkage
        if (pathname === "/api/outfit") {
          if (request.method === "GET") {
            const persona = await resolvePersonaId(bucket, prefix, url.searchParams.get("personaId"));
            if ("response" in persona) return persona.response;
            const outfit = await readOutfit(bucket, prefix, persona.id);
            return json({ ok: true, outfit });
          }
          if (request.method === "PUT") {
            const body = await parseJsonObject(request);
            if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
            const persona = await resolvePersonaId(
              bucket,
              prefix,
              body.personaId ?? url.searchParams.get("personaId")
            );
            if ("response" in persona) return persona.response;
            try {
              const outfit = await saveOutfit(bucket, prefix, {
                personaId: persona.id,
                deviceId,
                outfitAssetId: typeof body.outfitAssetId === "string" ? body.outfitAssetId : "",
                label: typeof body.label === "string" ? body.label : undefined,
                description: typeof body.description === "string" ? body.description : undefined,
                tags: body.tags,
                themePresetId: typeof body.themePresetId === "string" ? body.themePresetId : undefined,
                accent: typeof body.accent === "string" ? body.accent : undefined,
                secondary: typeof body.secondary === "string" ? body.secondary : undefined,
                wallpaperAssetId:
                  typeof body.wallpaperAssetId === "string" ? body.wallpaperAssetId : undefined
              });
              return json({ ok: true, outfit });
            } catch (err) {
              return errorResponse(err);
            }
          }
          if (request.method === "DELETE") {
            const persona = await resolvePersonaId(bucket, prefix, url.searchParams.get("personaId"));
            if ("response" in persona) return persona.response;
            const cleared = await clearOutfit(bucket, prefix, persona.id);
            return json({ ok: true, cleared });
          }
        }

        // GET /api/daily-status?personaId=<id>&tzOffset=480&refresh=0|1
        if (pathname === "/api/daily-status" && request.method === "GET") {
          const persona = await resolvePersonaId(bucket, prefix, url.searchParams.get("personaId"));
          if ("response" in persona) return persona.response;
          const tzOffset = clampTimezoneOffsetMinutes(url.searchParams.get("tzOffset"), 480);
          const refreshParam = url.searchParams.get("refresh");
          const forceRefresh = refreshParam === "1" || refreshParam === "true";
          const nowMs = Date.now();
          const today = formatDateAtOffset(nowMs, tzOffset);
          const currentSlot = resolveDailySlotKey(nowMs, tzOffset);

          if (!forceRefresh) {
            const cached = await readDailyStatus(bucket, prefix, persona.id);
            if (cached && cached.date === today) {
              return json({
                ok: true,
                dailyStatus: cached,
                cached: true,
                currentSlot,
                currentLabel: DAILY_SLOT_LABELS[currentSlot],
                currentText: cached.slots[currentSlot]
              });
            }
          }

          const [vault, outfit, resolved] = await Promise.all([
            loadPersonaVault(bucket, prefix, persona.id),
            readOutfit(bucket, prefix, persona.id),
            loadRuntimeConfig(env)
          ]);
          if (!vault) {
            return json({ ok: false, error: `Persona "${persona.id}" not found in R2` }, 404);
          }

          if (!backgroundEndpoints(resolved.config, "daily_status").length) {
            return json({ ok: false, error: "每日状态未授权" }, 403);
          }
          const generated = await generateDailyStatus(resolved.config, vault, {
            date: today,
            timezoneOffsetMinutes: tzOffset,
            outfit
          });
          const saved = await saveDailyStatus(bucket, prefix, generated);
          return json({
            ok: true,
            dailyStatus: saved,
            cached: false,
            currentSlot,
            currentLabel: DAILY_SLOT_LABELS[currentSlot],
            currentText: saved.slots[currentSlot]
          });
        }

        // GET /api/sessions?personaId=<id>&includeArchived=0|1
        if (pathname === "/api/sessions" && request.method === "GET") {
          const persona = await resolvePersonaId(bucket, prefix, url.searchParams.get("personaId"));
          if ("response" in persona) return persona.response;
          const includeArchivedParam = url.searchParams.get("includeArchived");
          const includeArchived = includeArchivedParam === "1" || includeArchivedParam === "true";
          try {
            const index = await listSessions(bucket, prefix, persona.id, { includeArchived });
            return json({
              ok: true,
              personaId: index.personaId,
              updatedAt: index.updatedAt,
              sessions: index.sessions
            });
          } catch (err) {
            return errorResponse(err);
          }
        }

        // POST /api/sessions/:id/summarize — explicitly fold older turns into rollingSummary
        const sessionSummarizeMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/summarize$/);
        if (sessionSummarizeMatch && request.method === "POST") {
          const sessionId = decodePathSegment(sessionSummarizeMatch[1]);
          if (sessionId === null || sessionId === "index" || !isValidId(sessionId)) {
            return json({ ok: false, error: "无效的会话 ID" }, 400);
          }
          const body = (await parseJsonObject(request)) ?? {};
          const persona = await resolvePersonaId(
            bucket,
            prefix,
            body.personaId ?? url.searchParams.get("personaId")
          );
          if ("response" in persona) return persona.response;
          const [vault, session, resolved] = await Promise.all([
            loadPersonaVault(bucket, prefix, persona.id),
            loadSession(bucket, prefix, persona.id, sessionId),
            loadRuntimeConfig(env)
          ]);
          if (!vault) {
            return json({ ok: false, error: `Persona "${persona.id}" not found in R2` }, 404);
          }
          if (!session) {
            return json({ ok: false, error: "云端未找到该会话" }, 404);
          }
          const sanitized = sanitizeChatMessages(session.messages);
          const plan = planRollingSummary(sanitized.messages, {
            rollingSummary: session.rollingSummary,
            summarizedCount: session.summarizedCount,
            summarizedUpToMessageId: session.summarizedUpToMessageId,
            ...(body.force === true ? { triggerThreshold: 6, chunkSize: 6 } : {})
          });
          if (!plan.shouldSummarize) {
            return json({ ok: true, summarized: false, session });
          }
          const generated = await generateRollingSummary(resolved.config, vault, {
            previousSummary: plan.previousSummary,
            chunk: plan.chunk,
            localTime: typeof body.localTime === "string" ? body.localTime : undefined
          });
          const updated = await applySessionRollingSummary(bucket, prefix, {
            personaId: persona.id,
            sessionId,
            historyEpoch: session.historyEpoch,
            rollingSummary: generated.rollingSummary,
            summarizedCount: plan.nextSummarizedCount,
            summarizedUpToMessageId: plan.nextSummarizedUpToMessageId
          });
          return json({
            ok: true,
            summarized: !!updated,
            session: updated ?? await loadSession(bucket, prefix, persona.id, sessionId),
            endpointId: generated.endpointId,
            endpointName: generated.endpointName,
            model: generated.model
          });
        }

        // GET / PUT / DELETE /api/sessions/:id
        const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
        if (sessionMatch) {
          const sessionId = decodePathSegment(sessionMatch[1]);
          if (sessionId === null || sessionId === "index" || !isValidId(sessionId)) {
            return json({ ok: false, error: "无效的会话 ID" }, 400);
          }
          if (request.method === "GET") {
            const persona = await resolvePersonaId(bucket, prefix, url.searchParams.get("personaId"));
            if ("response" in persona) return persona.response;
            const session = await loadSession(bucket, prefix, persona.id, sessionId);
            if (!session) {
              return json({ ok: false, error: "云端未找到该会话" }, 404);
            }
            return json({ ok: true, session });
          }
          if (request.method === "PUT") {
            const body = await parseJsonObject(request);
            if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
            const sessionPayload = isRecord(body.session) ? body.session : body;
            const persona = await resolvePersonaId(
              bucket,
              prefix,
              body.personaId ?? sessionPayload.personaId ?? url.searchParams.get("personaId")
            );
            if ("response" in persona) return persona.response;
            try {
              if ("mutation" in body && !isRecord(body.mutation)) return json({ ok: false, error: "无效的会话变更" }, 400);
              const result = isRecord(body.mutation)
                ? await mutateSession(
                    bucket,
                    prefix,
                    persona.id,
                    sessionId,
                    body.mutation as unknown as SessionMutation
                  )
                : await saveSession(
                    bucket,
                    prefix,
                    persona.id,
                    sessionId,
                    sessionPayload
                  );
              return json({
                ok: true,
                session: result.session,
                entry: result.entry,
                activeCount: result.activeCount,
                totalCount: result.totalCount
              });
            } catch (err) {
              return errorResponse(err);
            }
          }
          if (request.method === "DELETE") {
            const persona = await resolvePersonaId(bucket, prefix, url.searchParams.get("personaId"));
            if ("response" in persona) return persona.response;
            try {
              const result = await deleteSession(bucket, prefix, persona.id, sessionId);
              return json({ ok: true, deleted: result.deleted });
            } catch (err) {
              return errorResponse(err);
            }
          }
        }

        // POST /api/chat (SSE streaming via resilient multi-endpoint router)
        if (pathname === "/api/chat" && request.method === "POST") {
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
          const chatBody = body as ChatRequestBody;
          if (typeof chatBody.sessionId === "string" && chatBody.sessionId.trim() === "index") return json({ ok: false, error: "无效的会话 ID" }, 400);
          const persona = await resolvePersonaId(bucket, prefix, chatBody.personaId);
          if ("response" in persona) return persona.response;
          const sessionId =
            typeof chatBody.sessionId === "string" && isValidId(chatBody.sessionId.trim())
              ? chatBody.sessionId.trim()
              : "";
          const [vault, existingSession, outfit, dailyStatus, socialGraph, recentGroupDigests, directory, resolved] = await Promise.all([
            loadPersonaVault(bucket, prefix, persona.id),
            sessionId ? loadSession(bucket, prefix, persona.id, sessionId) : Promise.resolve(null),
            readOutfit(bucket, prefix, persona.id),
            readDailyStatus(bucket, prefix, persona.id),
            readSocialGraph(bucket, prefix, persona.id),
            loadRecentGroupDigestsForPersona(bucket, prefix, persona.id),
            readPersonaDirectory(bucket, prefix),
            loadRuntimeConfig(env, { forceRefresh: true })
          ]);
          if (!vault) {
            return json({ ok: false, error: `Persona "${persona.id}" not found in R2` }, 404);
          }
          const validDailyStatus =
            dailyStatus &&
            dailyStatus.date === formatDateAtOffset(Date.now(), dailyStatus.timezoneOffsetMinutes)
              ? dailyStatus
              : null;
          const personaNameMap = new Map(directory.personas.map((p) => [p.id, p.displayName || p.name]));
          return streamCompatibleChat(resolved.config, vault, { ...chatBody, personaId: persona.id }, {
            signal: request.signal,
            session: existingSession,
            outfit,
            dailyStatus: validDailyStatus,
            recentGroupDigests,
            socialGraph,
            personaNameMap,
            onAutoSaveMemory: async (proposal) => {
              const globalEnabled = (await loadRuntimeConfig(env, { forceRefresh: true })).config.features.allowAutoMemoryCard;
              if (!resolveAutoMemoryPermission(vault.persona, globalEnabled, chatBody.autoMemoryEnabled).effectiveEnabled) return null;
              const res = await saveMemory(bucket, prefix, {
                personaId: persona.id,
                deviceId,
                layer: "journal",
                source: "auto",
                title: formatAutoMemoryTitle(proposal.title, chatBody.localTime),
                content: proposal.content,
                mood: proposal.mood,
                tags: proposal.tags.length > 0 ? proposal.tags : ["自主回忆", "手机端"],
                importance: proposal.importance
              }, { globalEnabled, requestEnabled: chatBody.autoMemoryEnabled });
              return res.memory;
            },
            onCompleted: sessionId
              ? (turn) => {
                  if (!turn.rollingSummaryPlan.shouldSummarize || !backgroundEndpoints(resolved.config, "rolling_summary").length) return;
                  const task = (async () => {
                    try {
                      const generated = await generateRollingSummary(resolved.config, vault, {
                        previousSummary: turn.rollingSummaryPlan.previousSummary,
                        chunk: turn.rollingSummaryPlan.chunk,
                        localTime: chatBody.localTime
                      });
                      const nowMs = Date.now();
                      await applySessionRollingSummary(bucket, prefix, {
                        personaId: persona.id,
                        sessionId,
                        historyEpoch: existingSession?.historyEpoch ?? 0,
                        rollingSummary: generated.rollingSummary,
                        summarizedCount: turn.rollingSummaryPlan.nextSummarizedCount,
                        summarizedUpToMessageId: turn.rollingSummaryPlan.nextSummarizedUpToMessageId,
                        fallbackSession: {
                          title: chatBody.sessionTitle || existingSession?.title || "新对话",
                          createdAt: existingSession?.createdAt || nowMs,
                          updatedAt: nowMs,
                          messages: turn.fullHistory.map((m, idx) => ({
                            id: m.id || `msg-${idx + 1}`,
                            role: m.role,
                            content: m.content,
                            ts: nowMs,
                            ...(m.images.length > 0
                              ? {
                                  images: m.images.map((img) => ({
                                    ...(img.name ? { name: img.name } : {}),
                                    ...(img.assetId ? { assetId: img.assetId } : {}),
                                    ...(img.sha256 ? { sha256: img.sha256 } : {}),
                                    ...(img.summary ? { summary: img.summary } : {}),
                                    ...(img.omitted || (!img.assetId && !img.sha256)
                                      ? { omitted: true }
                                      : {})
                                  }))
                                }
                              : {})
                          }))
                        }
                      });
                    } catch (err) {
                      console.error("rolling summary background update failed", err);
                    }
                  })();
                  if (ctx && typeof ctx.waitUntil === "function") {
                    ctx.waitUntil(task);
                  } else {
                    void task;
                  }
                }
              : undefined
          });
        }

        // POST /api/chat/summarize-memory (non-streaming JSON through the same router)
        if (pathname === "/api/chat/summarize-memory" && request.method === "POST") {
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
          const summaryBody = body as MemorySummaryRequestBody;
          const persona = await resolvePersonaId(bucket, prefix, summaryBody.personaId);
          if ("response" in persona) return persona.response;
          const vault = await loadPersonaVault(bucket, prefix, persona.id);
          if (!vault) {
            return json({ ok: false, error: `Persona "${persona.id}" not found in R2` }, 404);
          }
          const resolved = await loadRuntimeConfig(env);
          const result = await summarizeMemory(resolved.config, vault, {
            ...summaryBody,
            personaId: persona.id
          });
          return json({ ok: true, ...result });
        }

        // POST /api/chat/summarize-handoff — structured { summary, nextSteps } with
        // whole-message-boundary fallback when no LLM endpoint is available/fails.
        if (pathname === "/api/chat/summarize-handoff" && request.method === "POST") {
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
          const summaryBody = body as HandoffSummaryRequestBody;
          const persona = await resolvePersonaId(bucket, prefix, summaryBody.personaId);
          if ("response" in persona) return persona.response;
          const vault = await loadPersonaVault(bucket, prefix, persona.id);
          if (!vault) {
            return json({ ok: false, error: `Persona "${persona.id}" not found in R2` }, 404);
          }
          const resolved = await loadRuntimeConfig(env);
          const result = await summarizeHandoffFromChat(env, resolved.config, vault, {
            ...summaryBody,
            personaId: persona.id
          });
          return json({ ok: true, ...result });
        }

        // POST /api/memories — create (no id) or edit (id present). Never archives.
        if (pathname === "/api/memories" && request.method === "POST") {
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
          const persona = await resolvePersonaId(bucket, prefix, body.personaId);
          if ("response" in persona) return persona.response;
          try {
            const result = await saveMemory(bucket, prefix, {
              personaId: persona.id,
              deviceId,
              source: body.source === "auto" ? "auto" : "user",
              confirmCore: body.confirmCore === true,
              id: typeof body.id === "string" && body.id.trim() ? body.id.trim() : undefined,
              layer: typeof body.layer === "string" ? body.layer : undefined,
              topic: typeof body.topic === "string" ? body.topic : undefined,
              title: typeof body.title === "string" ? body.title : undefined,
              content: typeof body.content === "string" ? body.content : undefined,
              tags: body.tags,
              mood: typeof body.mood === "string" ? body.mood : undefined,
              importance: body.importance !== undefined ? Number(body.importance) : undefined,
              linkedAssetIds: body.linkedAssetIds,
              archived: body.archived
            });
            return json(
              { ok: true, memory: result.memory, eventKey: result.eventKey, created: result.created },
              result.created ? 201 : 200
            );
          } catch (err) {
            return errorResponse(err);
          }
        }

        // GET / PUT /api/gallery/config — custom gallery categories & sticker moods
        if (pathname === "/api/gallery/config") {
          if (request.method === "GET") {
            const persona = await resolvePersonaId(bucket, prefix, url.searchParams.get("personaId"));
            if ("response" in persona) return persona.response;
            const galleryConfig = await readGalleryConfig(bucket, prefix, persona.id);
            return json({ ok: true, galleryConfig });
          }
          if (request.method === "PUT") {
            const body = await parseJsonObject(request);
            if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
            const persona = await resolvePersonaId(
              bucket,
              prefix,
              body.personaId ?? url.searchParams.get("personaId")
            );
            if ("response" in persona) return persona.response;
            if (body.categories !== undefined && !Array.isArray(body.categories)) {
              return json({ ok: false, error: "categories 必须是数组" }, 400);
            }
            if (body.stickerMoods !== undefined && !Array.isArray(body.stickerMoods)) {
              return json({ ok: false, error: "stickerMoods 必须是数组" }, 400);
            }
            try {
              const galleryConfig = await saveGalleryConfig(bucket, prefix, {
                personaId: persona.id,
                deviceId,
                categories: body.categories,
                stickerMoods: body.stickerMoods
              });
              return json({ ok: true, galleryConfig });
            } catch (err) {
              return errorResponse(err);
            }
          }
        }

        // POST /api/assets/classify — batch AI classification for stickers & gallery assets
        if (pathname === "/api/assets/classify" && request.method === "POST") {
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
          const classifyBody = body as ClassifyAssetsRequestBody;
          const persona = await resolvePersonaId(
            bucket,
            prefix,
            classifyBody.personaId ?? url.searchParams.get("personaId")
          );
          if ("response" in persona) return persona.response;
          const [vault, galleryConfig, resolved] = await Promise.all([
            loadPersonaVault(bucket, prefix, persona.id),
            readGalleryConfig(bucket, prefix, persona.id),
            loadRuntimeConfig(env)
          ]);
          if (!vault) {
            return json({ ok: false, error: `Persona "${persona.id}" not found in R2` }, 404);
          }
          try {
            const result = await classifyAssetsWithAi(resolved.config, vault, galleryConfig, {
              ...classifyBody,
              personaId: persona.id
            });
            return json({ ok: true, ...result });
          } catch (err) {
            return errorResponse(err);
          }
        }

        // POST /api/assets — mobile multipart image upload (feature-gated)
        if (pathname === "/api/assets" && request.method === "POST") {
          const contentType = request.headers.get("content-type") || "";
          if (!contentType.toLowerCase().includes("multipart/form-data")) {
            return json({ ok: false, error: "请使用 multipart/form-data 上传图片" }, 400);
          }
          if (contentLengthExceeds(request, MAX_MULTIPART_BODY_BYTES)) {
            return payloadTooLarge();
          }
          const resolved = await loadRuntimeConfig(env);
          if (!resolved.config.features.allowImageUpload) {
            return json(
              { ok: false, code: "IMAGE_UPLOAD_DISABLED", error: "桌面端已关闭手机端图片上传权限" },
              403
            );
          }
          let form: FormData;
          try {
            form = await request.formData();
          } catch {
            return json({ ok: false, error: "无法解析上传表单" }, 400);
          }
          const fileValue = form.get("file");
          if (
            !fileValue ||
            typeof fileValue !== "object" ||
            typeof (fileValue as Blob).arrayBuffer !== "function"
          ) {
            return json({ ok: false, error: "缺少图片文件字段 file" }, 400);
          }
          const fileBlob = fileValue as File;
          if (fileBlob.size > MAX_ASSET_BYTES) {
            return json({ ok: false, code: "ASSET_TOO_LARGE", error: "图片超过 15MB 上限" }, 413);
          }
          if (fileBlob.size === 0) {
            return json({ ok: false, error: "图片内容为空" }, 400);
          }
          const persona = await resolvePersonaId(bucket, prefix, form.get("personaId"));
          if ("response" in persona) return persona.response;

          const filename =
            (typeof form.get("filename") === "string" ? String(form.get("filename")).trim() : "") ||
            fileBlob.name ||
            "image.jpg";

          let thumbBytes: Uint8Array | null = null;
          const thumbValue = form.get("thumb");
          if (
            thumbValue &&
            typeof thumbValue === "object" &&
            typeof (thumbValue as Blob).arrayBuffer === "function" &&
            (thumbValue as Blob).size > 0
          ) {
            if ((thumbValue as Blob).size > MAX_THUMB_BYTES) {
              return json({ ok: false, code: "THUMB_TOO_LARGE", error: "缩略图过大" }, 413);
            }
            thumbBytes = new Uint8Array(await (thumbValue as Blob).arrayBuffer());
          }

          try {
            const bytes = new Uint8Array(await fileBlob.arrayBuffer());
            const mimeType = sniffRasterImageMime(bytes);
            if (!mimeType) {
              return json(
                {
                  ok: false,
                  code: "INVALID_ASSET_TYPE",
                  error: "只能上传支持的图片文件（JPEG/PNG/WebP/GIF/AVIF/HEIC）"
                },
                400
              );
            }
            const result = await uploadAsset(bucket, prefix, {
              personaId: persona.id,
              deviceId,
              filename,
              mimeType,
              bytes,
              summary: typeof form.get("summary") === "string" ? String(form.get("summary")) : "",
              tags: parseTagsInput(form.get("tags")),
              category:
                typeof form.get("category") === "string" ? String(form.get("category")) : undefined,
              thumbBytes
            });
            return json(
              {
                ok: true,
                asset: result.asset,
                deduped: result.deduped,
                created: result.created,
                blobReused: result.blobReused,
                eventKey: result.eventKey
              },
              result.created ? 201 : 200
            );
          } catch (err) {
            return errorResponse(err);
          }
        }

        // GET /api/assets/:personaId/:sha256/(thumb|blob)
        const mediaMatch = pathname.match(/^\/api\/assets\/([^/]+)\/([a-f0-9]{64})\/(thumb|blob)$/i);
        if (mediaMatch && request.method === "GET") {
          const [, personaId, sha256, kind] = mediaMatch;
          const decodedPersonaId = decodePathSegment(personaId);
          if (decodedPersonaId === null) {
            return json({ ok: false, error: "无效的路径编码" }, 400);
          }
          const result = await fetchAssetMedia(
            bucket,
            prefix,
            decodedPersonaId,
            sha256,
            kind as "thumb" | "blob"
          );
          if (!result) {
            return json({ ok: false, error: "Asset media not found" }, 404);
          }

          // Never honor ?mime= overrides: only safe inert raster types or octet-stream.
          const contentType =
            safeRasterImageMime(result.contentType) ?? "application/octet-stream";
          const cacheControl =
            kind === "thumb" && result.fallbackToBlob
              ? "private, max-age=300"
              : "private, max-age=31536000, immutable";

          return new Response(result.object.body, {
            status: 200,
            headers: {
              "content-type": contentType,
              "cache-control": cacheControl,
              "x-content-type-options": "nosniff",
              "content-security-policy": "sandbox",
              "content-disposition": "inline",
              etag: result.object.httpEtag
            }
          });
        }

        // PATCH /api/assets/:id — edit summary / tags / linkedMemoryIds (never archive)
        const assetPatchMatch = pathname.match(/^\/api\/assets\/([^/]+)$/);
        if (assetPatchMatch && request.method === "PATCH") {
          const assetId = decodePathSegment(assetPatchMatch[1]);
          if (assetId === null) {
            return json({ ok: false, error: "无效的路径编码" }, 400);
          }
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
          if (body.archived !== undefined || body.deleted !== undefined) {
            return json(
              {
                ok: false,
                code: "ARCHIVE_REQUIRES_APPROVAL",
                error: "归档/删除必须提交给桌面端二次确认，手机端不能直接归档资源"
              },
              400
            );
          }
          let personaId =
            (typeof body.personaId === "string" ? body.personaId.trim() : "") ||
            (url.searchParams.get("personaId") || "").trim();
          if (!personaId) {
            // Locate the owning persona by scanning vaults (used only by scripts).
            for (const candidate of await listPersonas(bucket, prefix)) {
              const v = await loadPersonaVault(bucket, prefix, candidate.id, { includeArchived: true });
              if (v?.assets.some((a) => a.id === assetId)) {
                personaId = candidate.id;
                break;
              }
            }
          }
          if (!personaId || !isValidId(personaId)) {
            return json({ ok: false, error: "缺少或无效的 personaId" }, 400);
          }
          if (body.summary !== undefined && typeof body.summary !== "string") {
            return json({ ok: false, error: "summary 必须是字符串" }, 400);
          }
          if (body.tags !== undefined && !Array.isArray(body.tags)) {
            return json({ ok: false, error: "tags 必须是字符串数组" }, 400);
          }
          if (body.category !== undefined && typeof body.category !== "string") {
            return json({ ok: false, error: "category 必须是字符串" }, 400);
          }
          if (body.linkedMemoryIds !== undefined && !Array.isArray(body.linkedMemoryIds)) {
            return json({ ok: false, error: "linkedMemoryIds 必须是字符串数组" }, 400);
          }
          try {
            const result = await updateAsset(bucket, prefix, {
              personaId,
              deviceId,
              assetId,
              summary: typeof body.summary === "string" ? body.summary : undefined,
              tags: Array.isArray(body.tags) ? parseTagsInput(body.tags, 16) : undefined,
              category: typeof body.category === "string" ? body.category : undefined,
              linkedMemoryIds: Array.isArray(body.linkedMemoryIds)
                ? cleanStringList(body.linkedMemoryIds, 100, 200)
                : undefined
            });
            return json({ ok: true, asset: result.asset, eventKey: result.eventKey });
          } catch (err) {
            return errorResponse(err);
          }
        }

        // GET /api/handoff?personaId=<id>
        if (pathname === "/api/handoff" && request.method === "GET") {
          const personaId = url.searchParams.get("personaId")?.trim() || "";
          if (!personaId || !isValidId(personaId)) {
            return json({ ok: false, error: "缺少或无效的 personaId" }, 400);
          }
          const handoff = await readHandoff(bucket, prefix, personaId);
          return json({ ok: true, handoff });
        }

        // POST /api/handoff (feature-gated)
        if (pathname === "/api/handoff" && request.method === "POST") {
          const resolved = await loadRuntimeConfig(env);
          if (!resolved.config.features.allowHandoffWrite) {
            return json(
              { ok: false, code: "HANDOFF_WRITE_DISABLED", error: "桌面端已关闭手机端交接写入权限" },
              403
            );
          }
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
          const persona = await resolvePersonaId(bucket, prefix, body.personaId);
          if ("response" in persona) return persona.response;
          if (typeof body.summary !== "string" || !body.summary.trim()) {
            return json({ ok: false, error: "交接摘要不能为空" }, 400);
          }
          try {
            const handoff = await saveHandoff(bucket, prefix, {
              personaId: persona.id,
              deviceId,
              deviceName:
                (typeof body.deviceName === "string" && body.deviceName.trim()) || "手机端 PWA",
              sourceSessionId:
                typeof body.sourceSessionId === "string" ? body.sourceSessionId : undefined,
              sourceSessionTitle:
                typeof body.sourceSessionTitle === "string" ? body.sourceSessionTitle : undefined,
              summary: body.summary,
              nextSteps: Array.isArray(body.nextSteps)
                ? body.nextSteps.filter((s): s is string => typeof s === "string")
                : [],
              linkedAssetIds: Array.isArray(body.linkedAssetIds)
                ? body.linkedAssetIds.filter((s): s is string => typeof s === "string")
                : [],
              status: body.status === "completed" ? "completed" : "active",
              completedAt: typeof body.completedAt === "string" ? body.completedAt : undefined,
              completedByDevice:
                typeof body.completedByDevice === "string" ? body.completedByDevice : undefined,
              completedBySessionId:
                typeof body.completedBySessionId === "string"
                  ? body.completedBySessionId
                  : undefined
            });
            return json({ ok: true, handoff });
          } catch (err) {
            return errorResponse(err);
          }
        }

        // POST /api/handoff/status — lifecycle toggle for any authenticated user.
        // Intentionally NOT gated by allowHandoffWrite: declining, completing, and
        // reactivating an existing handoff must keep working even when creating new
        // mobile handoffs is disabled.
        if (pathname === "/api/handoff/status" && request.method === "POST") {
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
          if (body.status !== "completed" && body.status !== "active") {
            return json({ ok: false, error: "status 必须是 completed 或 active" }, 400);
          }
          const persona = await resolvePersonaId(bucket, prefix, body.personaId);
          if ("response" in persona) return persona.response;
          try {
            const handoff = await updateHandoffStatus(bucket, prefix, {
              personaId: persona.id,
              status: body.status,
              deviceId,
              sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined
            });
            return json({ ok: true, handoff });
          } catch (err) {
            return errorResponse(err);
          }
        }

        // GET /api/approvals?personaId=<id> — newest first (index-accelerated)
        if (pathname === "/api/approvals" && request.method === "GET") {
          const personaId = url.searchParams.get("personaId")?.trim() || "";
          if (personaId && !isValidId(personaId)) {
            return json({ ok: false, error: "无效的 personaId" }, 400);
          }
          const approvals = await listApprovals(
            bucket,
            prefix,
            personaId ? { personaId } : undefined
          );
          return json({
            ok: true,
            approvals,
            pendingCount: approvals.filter((item) => item.status === "pending").length
          });
        }

        // POST /api/approvals — create pending secondary-approval request (deduplicated)
        if (pathname === "/api/approvals" && request.method === "POST") {
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
          const persona = await resolvePersonaId(bucket, prefix, body.personaId);
          if ("response" in persona) return persona.response;
          const actionRaw = typeof body.action === "string" ? body.action : "";
          if (!PWA_APPROVAL_ACTIONS.includes(actionRaw as PwaApprovalAction)) {
            return json(
              {
                ok: false,
                code: "INVALID_APPROVAL_ACTION",
                error: `不支持的审批操作；允许：${PWA_APPROVAL_ACTIONS.join(", ")}`
              },
              400
            );
          }
          const action = actionRaw as PwaApprovalAction;
          const vault = await loadPersonaVault(bucket, prefix, persona.id, { includeArchived: true });
          if (!vault) {
            return json({ ok: false, error: "R2 金库中尚未找到该人设" }, 404);
          }
          const targetIdInput = typeof body.targetId === "string" ? body.targetId.trim() : "";
          const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : undefined;
          const deviceId = deviceIdOf(env);

          let approvalInput: {
            targetId: string;
            targetTitle: string;
            targetMeta?: PwaApprovalRequest["targetMeta"];
            payload?: Record<string, unknown>;
          };

          try {
            switch (action) {
              case "memory.archive": {
                const memory = vault.memories.find((m) => m.id === targetIdInput);
                if (!memory) throw new VaultError("要申请归档的记忆不存在", 404);
                if (memory.archived) throw new VaultError("该记忆已归档", 409);
                approvalInput = {
                  targetId: memory.id,
                  targetTitle: memory.title,
                  targetMeta: { layer: memory.layer, summary: memory.content.slice(0, 300) }
                };
                break;
              }
              case "asset.archive":
              case "asset.set_avatar": {
                const asset = vault.assets.find((a) => a.id === targetIdInput);
                if (!asset) throw new VaultError("资源不存在", 404);
                if (action === "asset.archive" && asset.archived) {
                  throw new VaultError("该资源已归档", 409);
                }
                if (action === "asset.set_avatar" && vault.persona.avatarAssetId === asset.id) {
                  throw new VaultError("已经是当前头像了", 409);
                }
                approvalInput = {
                  targetId: asset.id,
                  targetTitle: asset.filename,
                  targetMeta: { sha256: asset.sha256, summary: asset.summary.slice(0, 300) }
                };
                break;
              }
              case "persona.update": {
                if (!isRecord(body.payload)) {
                  throw new VaultError("缺少要提交修改的人设内容", 400);
                }
                if ("autoMemory" in body.payload && (!isRecord(body.payload.autoMemory) ||
                    typeof body.payload.autoMemory.enabled !== "boolean")) {
                  throw new VaultError("自动记忆修改必须包含 enabled", 400);
                }
                const payload = sanitizePersonaPayload(body.payload);
                if (Object.keys(payload).length === 0) {
                  throw new VaultError("没有可提交的人设修改内容", 400);
                }
                approvalInput = {
                  targetId: persona.id,
                  targetTitle: vault.persona.displayName || vault.persona.name,
                  payload
                };
                break;
              }
              case "persona.delete": {
                approvalInput = {
                  targetId: persona.id,
                  targetTitle: vault.persona.displayName || vault.persona.name
                };
                break;
              }
            }

            if ((action.startsWith("persona.") || action === "asset.set_avatar") && body.targetBaseVersion !== undefined &&
                body.targetBaseVersion !== vault.persona.version) {
              throw new VaultError("人设版本已变更，请重新加载", 409, "APPROVAL_TARGET_CONFLICT");
            }
            const { approval, deduped } = await createApproval(bucket, prefix, {
              personaId: persona.id,
              action,
              targetId: approvalInput.targetId,
              targetTitle: approvalInput.targetTitle,
              targetMeta: approvalInput.targetMeta,
              reason,
              payload: approvalInput.payload,
              clientRequestId:
                typeof body.clientRequestId === "string" ? body.clientRequestId : undefined,
              clientInstallationId: await installationVerifier(request, body.clientInstallationId),
              targetBaseVersion:
                action.startsWith("persona.") || action === "asset.set_avatar"
                  ? vault.persona.version
                  : undefined,
              deviceId
            });
            return json({ ok: true, approval, deduped }, deduped ? 200 : 201);
          } catch (err) {
            return errorResponse(err);
          }
        }

        // GET /api/push/status — Web Push subscription & daily proactive delivery state
        if (pathname === "/api/push/status" && request.method === "GET") {
          const resolved = await loadRuntimeConfig(env);
          const webPush = resolveWebPushConfig(resolved.config);
          const expr = resolveExpressionConfig(resolved.config);
          const subs = await listPushSubscriptions(bucket, prefix);
          const deliveryState = await readPushDeliveryState(
            bucket,
            prefix,
            webPush.timezoneOffsetMinutes
          );
          const vapidReady = Boolean(webPush.vapidPublicKey && webPush.vapidPrivateKeyJwk);
          return json({
            ok: true,
            enabled: Boolean(webPush.enabled && vapidReady),
            configured: vapidReady,
            vapidPublicKey: vapidReady ? webPush.vapidPublicKey : null,
            privacyMode: webPush.privacyMode,
            canEditPolicies: resolved.source === "r2" && resolved.config.auth.enabled,
            backgroundPolicy: resolved.config.backgroundPolicy,
            updatedAt: resolved.config.updatedAt,
            endpoints: listEndpointSummaries(resolved.config),
            globalEnabled: resolved.config.features.allowAutoMemoryCard,
            needsRebind: subs.filter((s) => !s.personaId).length,
            subscriptionCount: subs.length,
            devices: subs.map((s) => ({
              id: s.id,
              deviceLabel: s.deviceLabel || "移动设备",
              personaId: s.personaId || null,
              personaIds: s.personaIds || (s.personaId ? [s.personaId] : []),
              updatedAt: s.updatedAt
            })),
            dailyCap: expr.proactiveDailyCap,
            sentToday: deliveryState.sentToday,
            quietHoursStart: expr.quietHoursStart,
            quietHoursEnd: expr.quietHoursEnd,
            cooldownMinutes: webPush.cooldownMinutes,
            timezoneOffsetMinutes: webPush.timezoneOffsetMinutes,
            lastPushAt: deliveryState.lastPushAt || null,
            lastPreview: webPush.privacyMode === "preview" ? deliveryState.lastPreview || null : null
          });
        }

        // POST /api/push/subscribe — register or refresh a device Web Push subscription
        if (pathname === "/api/push/subscribe" && request.method === "POST") {
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "无效的 JSON 请求体" }, 400);
          try {
            const validated = validatePushSubscriptionInput(body);
            if (!validated.personaId || !(await loadPersonaCard(bucket, prefix, validated.personaId))) {
              return json({ ok: false, error: "请选择有效人设后绑定推送" }, 400);
            }
            const ids = body.personaIds ?? [validated.personaId];
            if (!Array.isArray(ids) || !ids.length || ids.length > 32 || !ids.includes(validated.personaId) ||
                !ids.every(id => typeof id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id))) {
              return json({ ok: false, error: "请选择 1 至 32 个有效人设" }, 400);
            }
            const personaIds = [...new Set<string>(ids)];
            for (const id of personaIds) {
              if (id !== validated.personaId && !(await loadPersonaCard(bucket, prefix, id)))
                return json({ ok: false, error: "人设不存在，无法绑定" }, 400);
            }
            const ua = request.headers.get("user-agent") || undefined;
            const { subscription, total } = await upsertPushSubscription(bucket, prefix, {
              ...validated,
              personaIds,
              userAgent: ua
            });
            return json({
              ok: true,
              subscriptionId: subscription.id,
              subscriptionCount: total
            });
          } catch (err) {
            return errorResponse(err);
          }
        }

        // POST /api/push/unsubscribe — remove a device Web Push subscription
        if (pathname === "/api/push/unsubscribe" && request.method === "POST") {
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "无效的 JSON 请求体" }, 400);
          const target =
            typeof body.endpoint === "string"
              ? body.endpoint
              : typeof body.subscriptionId === "string"
                ? body.subscriptionId
                : "";
          if (!target.trim()) {
            return json({ ok: false, error: "缺少 endpoint 或 subscriptionId" }, 400);
          }
          const result = await removePushSubscription(bucket, prefix, target);
          return json({ ok: true, removed: result.removed, subscriptionCount: result.total });
        }

        // POST /api/push/test — send an immediate quick test or full AI-generated proactive push
        if (pathname === "/api/push/test" && request.method === "POST") {
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "无效的 JSON 请求体" }, 400);
          const mode = body.mode === "ai" ? "ai" : "quick";
          const requestedPersonaId =
            typeof body.personaId === "string" ? body.personaId.trim() : "";
          const resolved = await loadRuntimeConfig(env, { forceRefresh: true });
          const webPush = resolveWebPushConfig(resolved.config);
          try {
            const id = requestedPersonaId || webPush.activePersonaId;
            const targetPersona = id ? await loadPersonaCard(bucket, prefix, id) : null;
            if (!targetPersona) return json({ ok: false, error: "推送目标不存在或已删除" }, 404);
            const { targets, needsRebind } = selectPushTargets(await listPushSubscriptions(bucket, prefix), id);
            if (!targets.length) return json({ ok: false, total: 0, delivered: 0, needsRebind, error: "没有匹配设备，请重新绑定人设" });
            if (mode === "ai" && !backgroundEndpoints(resolved.config, "proactive").length) {
              return json({ ok: false, error: "主动消息模型未授权" }, 403);
            }
            const displayName = targetPersona.displayName || targetPersona.name;
            let bodyText = "推送通道已打通！锁屏通知正常送达，点击即可直达对话。";
            let previewText = bodyText;
            let sessionId: string | undefined;
            let source: "quick" | "llm" | "fallback" = "quick";

            if (mode === "ai") {
              const vault = await loadPersonaVault(bucket, prefix, targetPersona.id);
              if (!vault) return json({ ok: false, error: "推送目标已失效" }, 404);
              const dailyStatus = await readDailyStatus(bucket, prefix, targetPersona.id);
              const generated = await generateProactivePushMessage(resolved.config, vault, {
                dailyStatus,
                timezoneOffsetMinutes: webPush.timezoneOffsetMinutes
              });
              if (!await isRuntimeConfigCurrent(resolved.config)) {
                return json({ ok: false, error: "授权已变化，请刷新后重试" }, 409);
              }
              bodyText = generated.text;
              previewText = generated.preview;
              source = generated.source;
              // Test push must NOT pollute formal chat history unless caller explicitly opts in.
              if (body.appendToSession === true) {
                const appended = await appendProactiveMessageToSession(
                  bucket,
                  prefix,
                  targetPersona.id,
                  bodyText,
                  generated.model
                );
                sessionId = appended.sessionId;
              }
            }

            const targetUrl = sessionId
              ? `/?personaId=${encodeURIComponent(targetPersona.id)}&sessionId=${encodeURIComponent(sessionId)}`
              : `/?personaId=${encodeURIComponent(targetPersona.id)}`;
            const summary = await broadcastWebPush(
              bucket,
              prefix,
              resolved.config,
              {
                title: displayName,
                body: previewText,
                url: targetUrl,
                personaId: targetPersona.id,
                ...(sessionId ? { sessionId } : {}),
                tag: mode === "ai" ? `cloudsoul-proactive-${targetPersona.id}` : "cloudsoul-test",
                icon: "/icons/icon-192.png",
                ts: new Date().toISOString(),
                kind: mode === "ai" ? "proactive" : "test"
              },
              { urgency: "high" }
            );
            return json({
              ok: summary.delivered > 0,
              mode,
              source,
              personaId: targetPersona.id,
              sessionId: sessionId || null,
              appendedToSession: Boolean(sessionId),
              ...(webPush.privacyMode === "preview" ? { preview: previewText } : {}),
              ...summary,
              ...(summary.total === 0
                ? { error: "尚未有已订阅设备，请先在当前设备开启推送开关" }
                : summary.delivered === 0
                  ? { error: summary.results[0]?.error || "推送未能送达任何设备" }
                  : {})
            });
          } catch (err) {
            return errorResponse(err);
          }
        }

        // DELETE /api/approvals/:id — withdraw (cancel) own pending request only
        const approvalMatch = pathname.match(/^\/api\/approvals\/([^/]+)$/);
        if (approvalMatch && request.method === "DELETE") {
          const approvalId = decodePathSegment(approvalMatch[1]);
          if (approvalId === null) {
            return json({ ok: false, error: "无效的路径编码" }, 400);
          }
          try {
            const approval = await cancelApproval(
              bucket,
              prefix,
              approvalId,
              deviceId,
              await installationVerifier(request)
            );
            return json({ ok: true, approval });
          } catch (err) {
            return errorResponse(err);
          }
        }

        return json({ ok: false, error: "Not implemented yet" }, 404);
      }

      // 4. Static PWA frontend assets
      return env.ASSETS.fetch(request);
}

async function appendProactiveMessageToSession(
  bucket: R2Bucket,
  prefix: string | undefined,
  personaId: string,
  content: string,
  model?: string,
  options?: { nowMs?: number; messageId?: string }
): Promise<{ sessionId: string; title: string; messageId: string }> {
  const nowMs = options?.nowMs ?? Date.now();
  const sessionIndex = await listSessions(bucket, prefix, personaId);
  const latestMeta = sessionIndex.sessions.find((s) => !s.archived) || sessionIndex.sessions[0];
  const sessionId = latestMeta?.id || `sess-push-${nowMs.toString(36)}`;
  const msgId =
    options?.messageId ||
    `msg-push-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const saved = await appendSessionMessages(
    bucket,
    prefix,
    personaId,
    sessionId,
    [
      {
        id: msgId,
        role: "assistant",
        content,
        ts: nowMs,
        origin: "proactive",
        ...(model ? { model } : {})
      }
    ],
    { origin: "proactive", defaultTitle: "日常陪伴" }
  );
  return { sessionId: saved.session.id, title: saved.session.title, messageId: msgId };
}

// Do not include credentials or full behavior records in the vault response.
function speakerPlaybackFlags(config: Parameters<typeof summarizeVoiceCapabilities>[0]) {
  const flags = (id?: string) => {
    const { ttsEnabled, expression } = summarizeVoiceCapabilities(config, id);
    const role = id ? config.expression?.personas?.[id] : undefined;
    return {
      ttsEnabled, mode: expression.voiceAutoMode, probability: expression.voiceAutoProbability,
      groupAuto: role?.voiceAutoMode !== undefined || role?.voiceAutoProbability !== undefined
    };
  };
  const ids = new Set([
    ...Object.keys(config.expression?.personas ?? {}),
    ...Object.keys(config.tts?.personaVoices ?? {})
  ]);
  return {
    defaultPlayback: flags(),
    speakerPlayback: Object.fromEntries([...ids].map(id => [id, flags(id)]))
  };
}

export interface ProactiveCronRunResult {
  needsRebind?: number;
  sent: boolean;
  reason?: string;
  personaId?: string;
  sessionId?: string;
  delivered?: number;
  total?: number;
  preview?: string;
}

/**
 * Scheduled proactive check-in runner (Cloudflare Worker Cron: every 30 minutes).
 * Short-circuits with zero LLM calls whenever disabled, in quiet hours, on cooldown, or at daily cap.
 */
export async function runProactivePushCron(
  env: Env,
  options?: { nowMs?: number; fetchImpl?: typeof fetch }
): Promise<ProactiveCronRunResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const bucket = env.VAULT_BUCKET;
  if (!bucket) return { sent: false, reason: "no_bucket" };
  const prefix = env.VAULT_PREFIX || "cloud-soul";

  const resolved = await loadRuntimeConfig(env, { forceRefresh: true });
  if (resolved.source !== "r2") return { sent: false, reason: "config_unavailable" };
  const webPush = resolveWebPushConfig(resolved.config);
  const subscriptions = await listPushSubscriptions(bucket, prefix);
  const deliveryState = await readPushDeliveryState(
    bucket,
    prefix,
    webPush.timezoneOffsetMinutes,
    nowMs
  );

  const { needsRebind } = selectPushTargets(subscriptions);
  // A new opt-in must not silently enable unrelated legacy subscriptions.
  const legacy = webPush.activePersonaId || subscriptions.find(s => s.personaId)?.personaId;
  const candidates = [...new Set(subscriptions.flatMap(s => {
    if (!s.personaId) return [];
    if (s.personaIds?.length) return s.personaIds;
    const role = resolved.config.expression?.personas?.[s.personaId];
    return s.personaId === legacy || role?.proactiveEnabled === true ? [s.personaId] : [];
  }))];
  const last = (id: string) => deliveryState.byPersona?.[id]?.lastPushAt || "";
  candidates.sort((a, b) => last(a).localeCompare(last(b)));
  let reason = "no_matching_subscriptions";
  let selected: Awaited<ReturnType<typeof loadPersonaCard>> = null;
  for (const id of candidates) {
    const { targets } = selectPushTargets(subscriptions, id);
    if (!targets.length) continue;
    if (!backgroundEndpoints(resolved.config, "proactive").length) return { sent: false, reason: "proactive_unauthorized" };
    const early = evaluateProactivePushGate({ config: resolved.config, subscriptionsCount: targets.length,
      personaId: id, deliveryState, nowMs });
    if (!early.eligible) { reason = early.reason || "ineligible"; continue; }
    const targetPersona = await loadPersonaCard(bucket, prefix, id);
    if (!targetPersona) { reason = "persona_unavailable"; continue; }
    let lastActivityAtMs: number | null = null;
    try {
      const sessionIndex = await listSessions(bucket, prefix, targetPersona.id);
      if (sessionIndex.sessions.length > 0 && sessionIndex.sessions[0].updatedAt) {
        const rawUpdated = sessionIndex.sessions[0].updatedAt as number | string;
        const parsed = typeof rawUpdated === "number" ? rawUpdated : Date.parse(rawUpdated);
        if (Number.isFinite(parsed)) lastActivityAtMs = parsed;
      }
    } catch {
      reason = "activity_unavailable";
      continue;
    }

    const gate = evaluateProactivePushGate({
      config: resolved.config,
      personaId: targetPersona.id,
      subscriptionsCount: targets.length,
      deliveryState,
      lastActivityAtMs,
      nowMs
    });
    if (!gate.eligible) { reason = gate.reason || "ineligible"; continue; }
    selected = targetPersona;
    break;
  }
  if (!selected) return { sent: false, reason, needsRebind };
  const targetPersona = selected;
  const vault = await loadPersonaVault(bucket, prefix, targetPersona.id);
  if (!vault) return { sent: false, reason: "persona_vault_missing" };
  const dailyStatus = await readDailyStatus(bucket, prefix, targetPersona.id);
  const generated = await generateProactivePushMessage(resolved.config, vault, {
    dailyStatus,
    timezoneOffsetMinutes: webPush.timezoneOffsetMinutes,
    nowMs,
    fetchImpl: options?.fetchImpl
  }).catch((err) => {
    if (err instanceof BackgroundPolicyError) return null;
    throw err;
  });
  if (!generated) return { sent: false, reason: "background_paused" };

  if (!await isRuntimeConfigCurrent(resolved.config)) return { sent: false, reason: "config_changed" };
  const appended = await appendProactiveMessageToSession(
    bucket,
    prefix,
    targetPersona.id,
    generated.text,
    generated.model
  );

  const displayName = vault.persona.displayName || vault.persona.name;
  const summary = await broadcastWebPush(
    bucket,
    prefix,
    resolved.config,
    {
      title: displayName,
      body: generated.preview,
      url: `/?personaId=${encodeURIComponent(targetPersona.id)}&sessionId=${encodeURIComponent(appended.sessionId)}`,
      personaId: targetPersona.id,
      sessionId: appended.sessionId,
      tag: `cloudsoul-proactive-${targetPersona.id}`,
      icon: "/icons/icon-192.png",
      ts: new Date(nowMs).toISOString(),
      kind: "proactive"
    },
    { urgency: "normal", fetchImpl: options?.fetchImpl, nowMs }
  );

  const today = formatDateAtOffset(nowMs, webPush.timezoneOffsetMinutes);
  const nextCount =
    (deliveryState.dateKey === today ? deliveryState.sentToday : 0) + (summary.delivered > 0 ? 1 : 0);
  await savePushDeliveryState(bucket, prefix, {
    dateKey: today,
    sentToday: nextCount,
    byPersona: {
      ...deliveryState.byPersona,
      [targetPersona.id]: {
        sentToday: (deliveryState.byPersona?.[targetPersona.id]?.sentToday ?? 0) + (summary.delivered > 0 ? 1 : 0),
        lastPushAt: new Date(nowMs).toISOString()
      }
    },
    lastPushAt: new Date(nowMs).toISOString(),
    lastPersonaId: targetPersona.id,
    lastSessionId: appended.sessionId,
    ...(webPush.privacyMode === "preview" ? { lastPreview: generated.preview } : {}),
    ...(summary.delivered === 0 && summary.results[0]?.error ? { lastError: summary.results[0].error } : {})
  });

  return {
    sent: summary.delivered > 0,
    personaId: targetPersona.id,
    sessionId: appended.sessionId,
    delivered: summary.delivered,
    total: summary.total,
    needsRebind,
    ...(webPush.privacyMode === "preview" ? { preview: generated.preview } : {}),
    ...(summary.delivered === 0 ? { reason: "delivery_failed" } : {})
  };
}

function formatAutoMemoryTitle(rawTitle: string, localTime?: string): string {
  const clean = (rawTitle || "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) return clean;
  if (localTime) {
    const m = /(\d{4})[/-](\d{1,2})[/-](\d{1,2})[\sT]+(\d{1,2}):(\d{2})/.exec(localTime);
    if (m) {
      const stamp = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")} ${m[4].padStart(2, "0")}:${m[5]}`;
      return `${stamp} ${clean || "重要回忆"}`;
    }
  }
  return clean || "重要回忆";
}

function safeGroupAvatarHeaders(mimeType: string): HeadersInit {
  return {
    "content-type": mimeType || "image/jpeg",
    "cache-control": "private, max-age=31536000, immutable",
    "x-content-type-options": "nosniff"
  };
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    try {
      const response = await handleRequest(request, env, url, ctx);
      return applyApiSecurityHeaders(url.pathname, response);
    } catch (err) {
      return applyApiSecurityHeaders(url.pathname, errorResponse(err));
    }
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runProactivePushCron(env).catch((err) => {
        console.error("cloud-soul-pwa proactive push cron failed", err);
      })
    );
  }
} satisfies ExportedHandler<Env>;
