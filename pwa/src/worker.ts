import {
  clearSessionCookie,
  createSessionCookie,
  isAuthEnabled,
  isRequestAuthenticated,
  verifyPassword
} from "./auth";
import { isLlmConfigured, streamCompatibleChat, type ChatRequestBody } from "./chat";
import { appendMemoryToR2, fetchAssetMedia, listPersonas, loadPersonaVault, type MemoryLayer } from "./vault";

export interface Env {
  ASSETS: Fetcher;
  VAULT_BUCKET?: R2Bucket;
  VAULT_PREFIX?: string;
  PWA_DEVICE_ID?: string;
  APP_PASSWORD?: string;
  LLM_BASE_URL?: string;
  LLM_API_KEY?: string;
  LLM_MODEL?: string;
}

function json(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data, null, 2), { status, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // 1. Public health check & auth status
    if (pathname === "/api/health" && request.method === "GET") {
      const authEnabled = isAuthEnabled(env);
      const authenticated = await isRequestAuthenticated(request, env);
      const llmConfigured = isLlmConfigured(env);
      return json({
        ok: true,
        service: "cloud-soul-pwa",
        version: "0.4.0",
        r2Bound: Boolean(env.VAULT_BUCKET),
        authEnabled,
        authenticated,
        llmConfigured,
        llmModel: llmConfigured ? env.LLM_MODEL!.trim() : null,
        vaultPrefix: env.VAULT_PREFIX || "cloud-soul",
        deviceId: env.PWA_DEVICE_ID || "mobile-pwa",
        timestamp: new Date().toISOString()
      });
    }

    // 2. Auth login / logout
    if (pathname === "/api/auth/login" && request.method === "POST") {
      if (!isAuthEnabled(env)) {
        return json({ ok: true, authEnabled: false });
      }
      let body: { password?: string };
      try {
        body = (await request.json()) as { password?: string };
      } catch {
        return json({ ok: false, error: "Invalid JSON body" }, 400);
      }

      const ok = await verifyPassword(body.password || "", env);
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

      // GET /api/personas
      if (pathname === "/api/personas" && request.method === "GET") {
        const personas = await listPersonas(env.VAULT_BUCKET, env.VAULT_PREFIX);
        const summaries = personas.map((p) => ({
          id: p.id,
          name: p.name,
          displayName: p.displayName,
          description: p.description,
          avatarAssetId: p.avatarAssetId,
          relationship: p.relationship,
          version: p.version,
          updatedAt: p.updatedAt
        }));
        return json({ ok: true, personas: summaries });
      }

      // GET /api/vault?personaId=<id>
      if (pathname === "/api/vault" && request.method === "GET") {
        const requestedId = url.searchParams.get("personaId")?.trim();
        let targetId = requestedId;
        if (!targetId) {
          const personas = await listPersonas(env.VAULT_BUCKET, env.VAULT_PREFIX);
          if (personas.length === 0) {
            return json({ ok: true, personas: [], vault: null });
          }
          targetId = personas[0].id;
        }

        const vault = await loadPersonaVault(env.VAULT_BUCKET, env.VAULT_PREFIX, targetId);
        if (!vault) {
          return json({ ok: false, error: `Persona "${targetId}" not found in R2` }, 404);
        }

        return json({
          ok: true,
          vault: {
            persona: {
              id: vault.persona.id,
              name: vault.persona.name,
              displayName: vault.persona.displayName,
              description: vault.persona.description,
              avatarAssetId: vault.persona.avatarAssetId,
              tags: vault.persona.tags,
              relationship: vault.persona.relationship,
              version: vault.persona.version,
              updatedAt: vault.persona.updatedAt
            },
            memories: vault.memories,
            assets: vault.assets,
            counts: vault.counts
          }
        });
      }

      // POST /api/chat (SSE streaming via OpenAI-compatible upstream)
      if (pathname === "/api/chat" && request.method === "POST") {
        let body: ChatRequestBody;
        try {
          body = (await request.json()) as ChatRequestBody;
        } catch {
          return json({ ok: false, error: "Invalid JSON body" }, 400);
        }

        let targetId = body.personaId?.trim();
        if (!targetId) {
          const personas = await listPersonas(env.VAULT_BUCKET, env.VAULT_PREFIX);
          if (personas.length === 0) {
            return json({ ok: false, error: "R2 金库中尚未找到人设卡" }, 404);
          }
          targetId = personas[0].id;
        }

        const vault = await loadPersonaVault(env.VAULT_BUCKET, env.VAULT_PREFIX, targetId);
        if (!vault) {
          return json({ ok: false, error: `Persona "${targetId}" not found in R2` }, 404);
        }

        return streamCompatibleChat(env, vault, body);
      }

      // POST /api/memories (append-only conflict-free write to mobile-pwa shard)
      if (pathname === "/api/memories" && request.method === "POST") {
        let body: {
          personaId?: string;
          layer?: MemoryLayer;
          topic?: string;
          title?: string;
          content?: string;
          tags?: string[];
          mood?: string;
          importance?: number;
        };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          return json({ ok: false, error: "Invalid JSON body" }, 400);
        }

        const title = body.title?.trim() || "";
        const content = body.content?.trim() || "";
        if (!title || !content) {
          return json({ ok: false, error: "标题和正文不能为空" }, 400);
        }

        let targetId = body.personaId?.trim();
        if (!targetId) {
          const personas = await listPersonas(env.VAULT_BUCKET, env.VAULT_PREFIX);
          if (personas.length === 0) {
            return json({ ok: false, error: "R2 金库中尚未找到人设卡" }, 404);
          }
          targetId = personas[0].id;
        }

        const deviceId = (env.PWA_DEVICE_ID || "mobile-pwa").trim();
        const saved = await appendMemoryToR2(env.VAULT_BUCKET, env.VAULT_PREFIX, {
          personaId: targetId,
          layer: body.layer,
          topic: body.topic,
          title,
          content,
          tags: body.tags,
          mood: body.mood,
          importance: body.importance,
          deviceId
        });

        return json({ ok: true, memory: saved.memory, eventKey: saved.eventKey }, 201);
      }

      // GET /api/assets/:personaId/:sha256/(thumb|blob)
      const mediaMatch = pathname.match(/^\/api\/assets\/([^/]+)\/([a-f0-9]{64})\/(thumb|blob)$/i);
      if (mediaMatch && request.method === "GET") {
        const [, personaId, sha256, kind] = mediaMatch;
        const result = await fetchAssetMedia(
          env.VAULT_BUCKET,
          env.VAULT_PREFIX,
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

      return json({ ok: false, error: "Not implemented yet" }, 404);
    }

    // 4. Static PWA frontend assets
    return env.ASSETS.fetch(request);
  }
} satisfies ExportedHandler<Env>;
