import {
  clearSessionCookie,
  createSessionCookie,
  isAuthEnabled,
  isRequestAuthenticated,
  verifyPassword
} from "./auth.ts";
import {
  ChatError,
  streamCompatibleChat,
  summarizeHandoffFromChat,
  summarizeMemory,
  type ChatRequestBody,
  type HandoffSummaryRequestBody,
  type MemorySummaryRequestBody
} from "./chat.ts";
import {
  PWA_APPROVAL_ACTIONS,
  isLlmConfigured,
  listEndpointSummaries,
  loadRuntimeConfig,
  type PwaApprovalAction,
  type RuntimeConfigEnv,
  type PwaApprovalRequest
} from "./config.ts";
import {
  MAX_ASSET_BYTES,
  MAX_THUMB_BYTES,
  VaultError,
  cancelApproval,
  cleanStringList,
  createApproval,
  fetchAssetMedia,
  isValidId,
  listApprovals,
  listPersonas,
  loadPersonaVault,
  parseTagsInput,
  readHandoff,
  saveHandoff,
  saveMemory,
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

const SERVICE_VERSION = "0.5.0";

function json(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data, null, 2), { status, headers });
}

function errorResponse(err: unknown): Response {
  if (err instanceof VaultError) {
    return json({ ok: false, error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status);
  }
  if (err instanceof ChatError) {
    return json({ ok: false, error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status);
  }
  console.error("cloud-soul-pwa error", err);
  return json({ ok: false, error: "服务器内部错误" }, 500);
}

function deviceIdOf(env: Env): string {
  const raw = (env.PWA_DEVICE_ID || "mobile-pwa").trim();
  return isValidId(raw) ? raw : "mobile-pwa";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function parseJsonObject(request: Request): Promise<Record<string, unknown> | null> {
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

function guessImageMime(filename: string, provided: string | undefined): string {
  const clean = (provided || "").trim().toLowerCase();
  if (clean.startsWith("image/")) return clean.split(";")[0];
  const ext = filename.toLowerCase().split(".").pop() || "";
  switch (ext) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "heic":
      return "image/heic";
    case "heif":
      return "image/heif";
    case "avif":
      return "image/avif";
    default:
      return clean || "application/octet-stream";
  }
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
  const personas = await listPersonas(bucket, prefix);
  if (personas.length === 0) {
    return {
      response: json({ ok: false, error: "R2 金库中尚未找到人设卡" }, 404)
    };
  }
  return { id: personas[0].id };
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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    try {
      // 1. Public health check & auth status
      if (pathname === "/api/health" && request.method === "GET") {
        const resolved = await loadRuntimeConfig(env);
        const config = resolved.config;
        const authEnabled = await isAuthEnabled(env);
        const authenticated = await isRequestAuthenticated(request, env);
        return json({
          ok: true,
          service: "cloud-soul-pwa",
          version: SERVICE_VERSION,
          r2Bound: Boolean(env.VAULT_BUCKET),
          authEnabled,
          authenticated,
          llmConfigured: isLlmConfigured(config),
          configSource: resolved.source,
          configError: resolved.configError ?? null,
          configUpdatedAt: config.updatedAt,
          configUpdatedByDevice: config.updatedByDevice,
          authVersion: config.auth.authVersion,
          allowClientModelSwitch: config.llm.allowClientModelSwitch,
          features: config.features,
          endpoints: listEndpointSummaries(config),
          vaultPrefix: env.VAULT_PREFIX || "cloud-soul",
          deviceId: deviceIdOf(env),
          timestamp: new Date().toISOString()
        });
      }

      // 2. Auth login / logout
      if (pathname === "/api/auth/login" && request.method === "POST") {
        if (!(await isAuthEnabled(env))) {
          return json({ ok: true, authEnabled: false });
        }
        const body = await parseJsonObject(request);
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
            features: config.features,
            endpoints: listEndpointSummaries(config),
            updatedAt: config.updatedAt,
            updatedByDevice: config.updatedByDevice
          });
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

        // GET /api/personas
        if (pathname === "/api/personas" && request.method === "GET") {
          const personas = await listPersonas(bucket, prefix);
          const summaries = personas.map((p) => ({
            id: p.id,
            name: p.name,
            displayName: p.displayName,
            description: p.description,
            avatarAssetId: p.avatarAssetId,
            relationship: p.relationship,
            tags: p.tags,
            version: p.version,
            updatedAt: p.updatedAt
          }));
          return json({ ok: true, personas: summaries });
        }

        // GET /api/vault?personaId=<id>&includeArchived=0|1
        if (pathname === "/api/vault" && request.method === "GET") {
          const requestedId = url.searchParams.get("personaId")?.trim();
          if (requestedId && !isValidId(requestedId)) {
            return json({ ok: false, error: "无效的 personaId" }, 400);
          }
          let targetId = requestedId;
          if (!targetId) {
            const personas = await listPersonas(bucket, prefix);
            if (personas.length === 0) {
              return json({ ok: true, personas: [], vault: null });
            }
            targetId = personas[0].id;
          }

          const includeArchivedParam = url.searchParams.get("includeArchived");
          const includeArchived = includeArchivedParam === "1" || includeArchivedParam === "true";
          const vault = await loadPersonaVault(bucket, prefix, targetId, { includeArchived });
          if (!vault) {
            return json({ ok: false, error: `Persona "${targetId}" not found in R2` }, 404);
          }

          const [handoff, allApprovals, resolved] = await Promise.all([
            readHandoff(bucket, prefix, targetId),
            listApprovals(bucket, prefix),
            loadRuntimeConfig(env)
          ]);
          const approvals = allApprovals.filter((item) => item.personaId === targetId);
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
              approvals,
              endpoints: listEndpointSummaries(config),
              features: config.features,
              allowClientModelSwitch: config.llm.allowClientModelSwitch,
              configSource: resolved.source
            }
          });
        }

        // POST /api/chat (SSE streaming via resilient multi-endpoint router)
        if (pathname === "/api/chat" && request.method === "POST") {
          const body = await parseJsonObject(request);
          if (!body) return json({ ok: false, error: "Invalid JSON body" }, 400);
          const chatBody = body as ChatRequestBody;
          const persona = await resolvePersonaId(bucket, prefix, chatBody.personaId);
          if ("response" in persona) return persona.response;
          const vault = await loadPersonaVault(bucket, prefix, persona.id);
          if (!vault) {
            return json({ ok: false, error: `Persona "${persona.id}" not found in R2` }, 404);
          }
          const resolved = await loadRuntimeConfig(env);
          return streamCompatibleChat(resolved.config, vault, { ...chatBody, personaId: persona.id }, {
            signal: request.signal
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

        // POST /api/assets — mobile multipart image upload (feature-gated)
        if (pathname === "/api/assets" && request.method === "POST") {
          const contentType = request.headers.get("content-type") || "";
          if (!contentType.toLowerCase().includes("multipart/form-data")) {
            return json({ ok: false, error: "请使用 multipart/form-data 上传图片" }, 400);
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
          const mimeType = guessImageMime(filename, fileBlob.type);
          if (!mimeType.startsWith("image/")) {
            return json({ ok: false, code: "INVALID_ASSET_TYPE", error: "只能上传图片文件" }, 400);
          }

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
            const result = await uploadAsset(bucket, prefix, {
              personaId: persona.id,
              deviceId,
              filename,
              mimeType,
              bytes,
              summary: typeof form.get("summary") === "string" ? String(form.get("summary")) : "",
              tags: parseTagsInput(form.get("tags")),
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
          const result = await fetchAssetMedia(
            bucket,
            prefix,
            decodeURIComponent(personaId),
            sha256,
            kind as "thumb" | "blob"
          );
          if (!result) {
            return json({ ok: false, error: "Asset media not found" }, 404);
          }

          const mimeOverride = url.searchParams.get("mime");
          const contentType =
            kind === "blob" && mimeOverride && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(mimeOverride)
              ? mimeOverride
              : result.contentType;

          return new Response(result.object.body, {
            status: 200,
            headers: {
              "content-type": contentType,
              "cache-control": "private, max-age=31536000, immutable",
              etag: result.object.httpEtag
            }
          });
        }

        // PATCH /api/assets/:id — edit summary / tags / linkedMemoryIds (never archive)
        const assetPatchMatch = pathname.match(/^\/api\/assets\/([^/]+)$/);
        if (assetPatchMatch && request.method === "PATCH") {
          const assetId = decodeURIComponent(assetPatchMatch[1]);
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

        // GET /api/approvals?personaId=<id> — newest first
        if (pathname === "/api/approvals" && request.method === "GET") {
          const personaId = url.searchParams.get("personaId")?.trim() || "";
          let approvals = await listApprovals(bucket, prefix);
          if (personaId) {
            if (!isValidId(personaId)) return json({ ok: false, error: "无效的 personaId" }, 400);
            approvals = approvals.filter((item) => item.personaId === personaId);
          }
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

            const { approval, deduped } = await createApproval(bucket, prefix, {
              personaId: persona.id,
              action,
              targetId: approvalInput.targetId,
              targetTitle: approvalInput.targetTitle,
              targetMeta: approvalInput.targetMeta,
              reason,
              payload: approvalInput.payload,
              deviceId
            });
            return json({ ok: true, approval, deduped }, deduped ? 200 : 201);
          } catch (err) {
            return errorResponse(err);
          }
        }

        // DELETE /api/approvals/:id — withdraw (cancel) own pending request only
        const approvalMatch = pathname.match(/^\/api\/approvals\/([^/]+)$/);
        if (approvalMatch && request.method === "DELETE") {
          try {
            const approval = await cancelApproval(
              bucket,
              prefix,
              decodeURIComponent(approvalMatch[1]),
              deviceId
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
    } catch (err) {
      return errorResponse(err);
    }
  }
} satisfies ExportedHandler<Env>;
