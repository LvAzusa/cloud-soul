import type { MemoryItem, PersonaCard, SessionHandoff } from "../../types.js";
import type { PwaLlmEndpoint, PwaRuntimeConfig } from "../../sync/pwa-config.js";

const MAX_HANDOFF_SUMMARY_CHARS = 3800;

export interface CloudSessionIndexEntry {
  id: string;
  title: string;
  updatedAt: number;
  messageCount: number;
  lastPreview?: string;
  archived?: boolean;
}

export interface CloudSessionMessageLite {
  role: "user" | "assistant";
  content: string;
}

export interface CloudSessionPayloadLite {
  id: string;
  title?: string;
  rollingSummary?: string;
  messages?: CloudSessionMessageLite[];
}

export interface DesktopHandoffSummarizeResult {
  summary: string;
  nextSteps: string[];
  suggestedTitle?: string;
  source: "llm" | "fallback";
  endpointName?: string;
  model?: string;
  warning?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function capAtSentenceBoundary(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const slice = trimmed.slice(0, maxChars);
  const lastStop = Math.max(
    slice.lastIndexOf("。"),
    slice.lastIndexOf("！"),
    slice.lastIndexOf("？"),
    slice.lastIndexOf("."),
    slice.lastIndexOf("!"),
    slice.lastIndexOf("?"),
    slice.lastIndexOf("\n")
  );
  if (lastStop >= Math.floor(maxChars * 0.55)) {
    return slice.slice(0, lastStop + 1).trim();
  }
  return slice.trim();
}

function cleanNextSteps(values: unknown, maxItems = 8, maxLen = 400): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const raw of values) {
    if (typeof raw !== "string") continue;
    const val = raw.trim().replace(/^(?:[-*•]|\d+[.、)])\s*/, "").trim();
    if (!val) continue;
    const item = val.slice(0, maxLen);
    if (!out.includes(item)) out.push(item);
    if (out.length >= maxItems) break;
  }
  return out;
}

function parseHandoffJson(rawText: string): { summary: string; nextSteps: string[] } | null {
  let text = rawText.trim();
  if (!text) return null;
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) text = fenced[1].trim();
  if (!text.startsWith("{")) {
    const first = text.indexOf("{");
    const last = text.lastIndexOf("}");
    if (first === -1 || last <= first) return null;
    text = text.slice(first, last + 1);
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!isRecord(parsed)) return null;
    const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
    if (!summary) return null;
    return {
      summary: capAtSentenceBoundary(summary, MAX_HANDOFF_SUMMARY_CHARS),
      nextSteps: cleanNextSteps(parsed.nextSteps)
    };
  } catch {
    return null;
  }
}

function buildCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  return `${trimmed}/chat/completions`;
}

function extractMessageText(data: unknown): string {
  if (!isRecord(data) || !Array.isArray(data.choices) || data.choices.length === 0) return "";
  const first = data.choices[0];
  if (!isRecord(first) || !isRecord(first.message)) return "";
  const content = first.message.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
}

function orderSummaryEndpoints(runtime: PwaRuntimeConfig | null): PwaLlmEndpoint[] {
  if (!runtime?.llm) return [];
  const all: PwaLlmEndpoint[] = [];
  if (runtime.llm.primary) all.push(runtime.llm.primary);
  if (Array.isArray(runtime.llm.fallbacks)) all.push(...runtime.llm.fallbacks);
  const enabled = all.filter(
    (ep) =>
      ep &&
      ep.enabled !== false &&
      typeof ep.baseUrl === "string" &&
      ep.baseUrl.trim() &&
      typeof ep.model === "string" &&
      ep.model.trim()
  );
  const preferredId = runtime.summaryEndpointId?.trim();
  if (!preferredId) return enabled;
  const preferred = enabled.find((ep) => ep.id === preferredId);
  if (!preferred) return enabled;
  return [preferred, ...enabled.filter((ep) => ep.id !== preferredId)];
}

function buildTranscriptFromMessages(
  messages: CloudSessionMessageLite[],
  personaName: string,
  rollingSummary?: string
): { transcript: string; fallbackSummary: string; fallbackSteps: string[] } {
  const lines = messages
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-24)
    .map((m) => `${m.role === "user" ? "我" : personaName}：${m.content.replace(/\s+/g, " ").trim()}`);

  const picked: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (used + line.length + 1 > 14_000) break;
    picked.unshift(line);
    used += line.length + 1;
  }

  const fbSelected: string[] = [];
  let fbUsed = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (fbUsed + line.length + 1 > MAX_HANDOFF_SUMMARY_CHARS - 80) break;
    fbSelected.unshift(line);
    fbUsed += line.length + 1;
  }
  if (fbSelected.length === 0 && lines.length > 0) {
    fbSelected.push(capAtSentenceBoundary(lines[lines.length - 1], MAX_HANDOFF_SUMMARY_CHARS - 80));
  }

  const prefix = rollingSummary?.trim() ? `前情摘要：\n${rollingSummary.trim()}\n\n最近对话：\n` : "";
  const transcript = `${prefix}${picked.join("\n")}`.trim();
  const fallbackSummary = capAtSentenceBoundary(
    `${rollingSummary?.trim() ? `前情：${rollingSummary.trim()}\n` : ""}${fbSelected.join("\n")}`.trim(),
    MAX_HANDOFF_SUMMARY_CHARS
  );

  const fallbackSteps: string[] = [];
  const lastAssistant = [...messages]
    .reverse()
    .find((m) => m.role === "assistant" && typeof m.content === "string" && m.content.trim());
  if (lastAssistant) {
    for (const rawLine of lastAssistant.content.split(/\r?\n/)) {
      const l = rawLine.trim();
      if (/^(?:[-*•]|\d+[.、)])\s+\S/.test(l) || /(?:下一步|接下来|待办|todo|next step)/i.test(l)) {
        const clean = l.replace(/^(?:[-*•]|\d+[.、)])\s*/, "").trim().slice(0, 300);
        if (clean && !fallbackSteps.includes(clean)) fallbackSteps.push(clean);
        if (fallbackSteps.length >= 6) break;
      }
    }
  }
  return { transcript, fallbackSummary, fallbackSteps };
}

function buildMaterialFromMemories(
  memories: MemoryItem[],
  existingHandoff: SessionHandoff | null
): { transcript: string; fallbackSummary: string; fallbackSteps: string[] } {
  const parts: string[] = [];
  if (existingHandoff?.summary?.trim()) {
    parts.push(`上一条接力快照（${existingHandoff.updatedAt.slice(0, 16)}）：\n${existingHandoff.summary.trim()}`);
    if (existingHandoff.nextSteps?.length) {
      parts.push(`原下一步：\n${existingHandoff.nextSteps.map((s) => `- ${s}`).join("\n")}`);
    }
  }
  const recent = memories.slice(0, 8);
  if (recent.length > 0) {
    parts.push(
      "近期手记与主题记忆：\n" +
        recent
          .map((m) => `- [${m.layer}] ${m.title}：${m.content.replace(/\s+/g, " ").trim().slice(0, 360)}`)
          .join("\n")
    );
  }
  const combined = parts.join("\n\n").trim();
  return {
    transcript: combined.slice(0, 14_000),
    fallbackSummary: capAtSentenceBoundary(combined, MAX_HANDOFF_SUMMARY_CHARS),
    fallbackSteps: existingHandoff?.nextSteps?.slice(0, 6) ?? []
  };
}

export async function summarizeDesktopHandoff(input: {
  persona: PersonaCard | null;
  runtimeConfig: PwaRuntimeConfig | null;
  sourceType: "session" | "text" | "memories";
  session?: CloudSessionPayloadLite | null;
  rawText?: string;
  memories?: MemoryItem[];
  existingHandoff?: SessionHandoff | null;
  sourceSessionTitle?: string;
}): Promise<DesktopHandoffSummarizeResult> {
  const personaName = input.persona?.displayName || input.persona?.name || "TA";
  let transcript = "";
  let fallbackSummary = "";
  let fallbackSteps: string[] = [];
  let suggestedTitle = input.sourceSessionTitle?.trim() || "";

  if (input.sourceType === "session" && input.session) {
    suggestedTitle = suggestedTitle || input.session.title?.trim() || "";
    const built = buildTranscriptFromMessages(
      input.session.messages || [],
      personaName,
      input.session.rollingSummary
    );
    transcript = built.transcript;
    fallbackSummary = built.fallbackSummary;
    fallbackSteps = built.fallbackSteps;
  } else if (input.sourceType === "text") {
    const clean = (input.rawText || "").trim().slice(0, 16_000);
    transcript = clean;
    fallbackSummary = capAtSentenceBoundary(clean, MAX_HANDOFF_SUMMARY_CHARS);
    fallbackSteps = [];
  } else {
    const built = buildMaterialFromMemories(input.memories || [], input.existingHandoff || null);
    transcript = built.transcript;
    fallbackSummary = built.fallbackSummary;
    fallbackSteps = built.fallbackSteps;
  }

  if (!transcript) {
    throw new Error("没有可供提炼的内容，请先选择有消息的云端会话、在摘要框粘贴对话记录，或积累近期手记后再试。");
  }

  const fallback = (warning: string): DesktopHandoffSummarizeResult => ({
    summary: fallbackSummary,
    nextSteps: fallbackSteps,
    ...(suggestedTitle ? { suggestedTitle } : {}),
    source: "fallback",
    warning
  });

  const endpoints = orderSummaryEndpoints(input.runtimeConfig);
  if (endpoints.length === 0) {
    return fallback("尚未在「移动端 PWA」页配置云端模型端点，已按完整语句边界整理为草稿");
  }

  const system = [
    "You are CloudSoul's handoff curator. Distill the provided conversation or recent notes into a clean, structured handoff snapshot as strict JSON.",
    'Output ONLY one JSON object (no markdown fences): {"summary":"...","nextSteps":["..."]}',
    "- summary: a complete, self-contained recap of what was discussed, decided, and left unfinished, written in the conversation's language (usually Chinese).",
    "- Finish every sentence cleanly; never stop mid-sentence.",
    "- nextSteps: 0-8 short, concrete follow-up items (plain text strings without leading bullets).",
    "- Preserve names, plans, decisions, and open questions. Do not invent facts."
  ].join("\n");

  const user = [
    `Persona: ${personaName}${input.persona?.id ? ` (${input.persona.id})` : ""}`,
    `Local time: ${new Date().toLocaleString("zh-CN", { hour12: false })}`,
    suggestedTitle ? `Source title: ${suggestedTitle}` : "",
    "Material:",
    transcript
  ]
    .filter(Boolean)
    .join("\n\n");

  let lastErr = "所有模型端点均不可用";
  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const resp = await fetch(buildCompletionsUrl(endpoint.baseUrl), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(endpoint.apiKey?.trim() ? { authorization: `Bearer ${endpoint.apiKey.trim()}` } : {})
        },
        body: JSON.stringify({
          model: endpoint.model,
          stream: false,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user }
          ]
        }),
        signal: controller.signal
      });
      if (!resp.ok) {
        lastErr = `HTTP ${resp.status}`;
        continue;
      }
      const data = (await resp.json()) as unknown;
      const content = extractMessageText(data);
      const parsed = parseHandoffJson(content);
      if (!parsed) {
        lastErr = "模型返回内容不是有效的接力 JSON";
        continue;
      }
      return {
        summary: parsed.summary,
        nextSteps: parsed.nextSteps,
        ...(suggestedTitle ? { suggestedTitle } : {}),
        source: "llm",
        endpointName: endpoint.name || endpoint.model,
        model: endpoint.model
      };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
  }

  return fallback(`AI 提炼暂不可用（${lastErr}），已按完整语句边界生成草稿`);
}
