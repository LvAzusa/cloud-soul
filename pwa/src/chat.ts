import type { HydratedVault } from "./vault";

export interface ChatEnv {
  LLM_BASE_URL?: string;
  LLM_API_KEY?: string;
  LLM_MODEL?: string;
}

export interface IncomingChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequestBody {
  personaId?: string;
  messages?: IncomingChatMessage[];
  model?: string;
  localTime?: string;
}

export function isLlmConfigured(env: ChatEnv): boolean {
  return Boolean(
    env.LLM_BASE_URL?.trim() &&
      env.LLM_API_KEY?.trim() &&
      env.LLM_MODEL?.trim()
  );
}

/**
 * Assemble a compact, CloudSoul-compatible system prompt from the active persona card,
 * relationship state, core memories, topic summaries, and recent journal entries.
 */
export function buildPersonaSystemPrompt(vault: HydratedVault, localTime?: string): string {
  const { persona, memories, counts } = vault;
  const sections: string[] = [];

  sections.push(persona.systemPrompt.trim());

  if (persona.relationship) {
    const rel = persona.relationship;
    const relLines = [
      `## Current Bond & Mood`,
      `- Relationship: ${rel.relationshipLabel} (Intimacy: ${rel.intimacy}/100)`,
      rel.mood ? `- Current Mood: ${rel.mood}` : "",
      rel.impression ? `- Impression: ${rel.impression}` : ""
    ].filter(Boolean);
    sections.push(relLines.join("\n"));
  }

  const coreMemories = memories.filter((m) => m.layer === "core");
  if (coreMemories.length > 0) {
    const coreText = coreMemories
      .map((m) => `### ${m.title}\n${m.content.trim()}`)
      .join("\n\n");
    sections.push(`## Core Memories\n${coreText}`);
  }

  const topicMemories = memories.filter((m) => m.layer === "topic").slice(0, 6);
  if (topicMemories.length > 0) {
    const topicText = topicMemories
      .map((m) => {
        const snippet = m.content.trim().slice(0, 420);
        const suffix = m.content.trim().length > 420 ? "..." : "";
        return `- **${m.title}**: ${snippet}${suffix}`;
      })
      .join("\n");
    sections.push(`## Topic Notes\n${topicText}`);
  }

  const recentJournals = [...memories.filter((m) => m.layer === "journal")]
    .sort((a, b) => {
      const ka = /^\d{4}-\d{2}-\d{2}/.test(a.title) ? a.title : a.createdAt;
      const kb = /^\d{4}-\d{2}-\d{2}/.test(b.title) ? b.title : b.createdAt;
      return kb.localeCompare(ka);
    })
    .slice(0, 6);

  if (recentJournals.length > 0) {
    const journalText = recentJournals
      .map((m) => `- **${m.title}**${m.mood ? ` [${m.mood}]` : ""}: ${m.content.trim()}`)
      .join("\n");
    sections.push(`## Recent Journal Memories\n${journalText}`);
  }

  const envLines = [
    `## Session Context`,
    `- Client: CloudSoul Mobile PWA (personal cozy device; relaxed, warm, and natural tone)`,
    `- Vault Summary: ${counts.memories} memories, ${counts.assets} archived assets`,
    localTime ? `- Current Local Time: ${localTime}` : ""
  ].filter(Boolean);
  sections.push(envLines.join("\n"));

  return sections.join("\n\n");
}

function buildCompletionsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) {
    return clean;
  }
  return `${clean}/chat/completions`;
}

/**
 * Forward a chat request to any OpenAI-compatible /chat/completions endpoint
 * (works with DeepSeek, Gemini OpenAI-compat, OpenRouter, SiliconFlow, OneAPI, etc.)
 * and stream normalized SSE delta events back to the PWA frontend.
 */
export async function streamCompatibleChat(
  env: ChatEnv,
  vault: HydratedVault,
  body: ChatRequestBody
): Promise<Response> {
  if (!isLlmConfigured(env)) {
    return new Response(
      JSON.stringify({
        ok: false,
        code: "LLM_NOT_CONFIGURED",
        error: "请先在 .dev.vars（或 wrangler secret）中配置 LLM_BASE_URL、LLM_API_KEY 与 LLM_MODEL。"
      }),
      {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
      }
    );
  }

  const history = (body.messages || [])
    .filter(
      (m): m is IncomingChatMessage =>
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim().length > 0
    )
    .slice(-24);

  if (history.length === 0) {
    return new Response(JSON.stringify({ ok: false, error: "消息不能为空" }), {
      status: 400,
      headers: { "content-type": "application/json; charset=utf-8" }
    });
  }

  const systemPrompt = buildPersonaSystemPrompt(vault, body.localTime);
  const endpoint = buildCompletionsUrl(env.LLM_BASE_URL!);
  const model = (body.model && body.model.trim()) || env.LLM_MODEL!.trim();

  const upstreamRes = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${env.LLM_API_KEY!.trim()}`
    },
    body: JSON.stringify({
      model,
      stream: true,
      messages: [
        { role: "system", content: systemPrompt },
        ...history
      ]
    })
  });

  if (!upstreamRes.ok) {
    const errText = await upstreamRes.text().catch(() => "");
    return new Response(
      JSON.stringify({
        ok: false,
        error: `上游模型接口返回 ${upstreamRes.status}: ${errText.slice(0, 300)}`
      }),
      {
        status: 502,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
      }
    );
  }

  // Some providers return non-streamed JSON even when stream:true is requested
  const contentType = upstreamRes.headers.get("content-type") || "";
  if (!contentType.includes("text/event-stream") || !upstreamRes.body) {
    const data = (await upstreamRes.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const fullText = data.choices?.[0]?.message?.content || "";
    const encoder = new TextEncoder();
    const payload =
      `data: ${JSON.stringify({ type: "delta", content: fullText })}\n\n` +
      `data: ${JSON.stringify({ type: "done", model })}\n\n`;
    return new Response(encoder.encode(payload), {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-store",
        "x-accel-buffering": "no"
      }
    });
  }

  // Transform upstream OpenAI SSE stream into clean normalized SSE chunks
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const upstreamReader = upstreamRes.body.getReader();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = "";
      const sendEvent = (obj: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      };

      try {
        while (true) {
          const { done, value } = await upstreamReader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || !line.startsWith("data:")) continue;
            const dataStr = line.slice(5).trim();
            if (dataStr === "[DONE]") {
              sendEvent({ type: "done", model });
              controller.close();
              return;
            }
            try {
              const parsed = JSON.parse(dataStr) as {
                choices?: Array<{
                  delta?: { content?: string; reasoning_content?: string };
                }>;
              };
              const delta = parsed.choices?.[0]?.delta;
              if (delta?.reasoning_content) {
                sendEvent({ type: "reasoning", content: delta.reasoning_content });
              }
              if (delta?.content) {
                sendEvent({ type: "delta", content: delta.content });
              }
            } catch {
              // Skip partial/non-JSON comment frames
            }
          }
        }
        sendEvent({ type: "done", model });
        controller.close();
      } catch (err) {
        sendEvent({
          type: "error",
          error: err instanceof Error ? err.message : String(err)
        });
        controller.close();
      }
    },
    cancel() {
      upstreamReader.cancel().catch(() => {});
    }
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-store",
      "x-accel-buffering": "no"
    }
  });
}
