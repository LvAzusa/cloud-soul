import fs from "node:fs";
import path from "node:path";
import type { MemoryItem, PersonaCard, SessionHandoff } from "../../types.js";
import type { PwaLlmEndpoint, PwaRuntimeConfig } from "../../sync/pwa-config.js";

const MAX_HANDOFF_SUMMARY_CHARS = 3800;
const MAX_TRANSCRIPT_TAIL_BYTES = 1024 * 1024; // Read at most last 1 MB of transcript.jsonl
export const DEFAULT_RECENT_CHAT_MESSAGES = 10;
export const DEFAULT_RECENT_JOURNALS = 5;

export interface ActiveConversationPointer {
  conversationId: string;
  artifactDirectoryPath: string;
  workspacePath?: string;
  updatedAt: string;
}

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

export interface DesktopHandoffSourcesUsed {
  chatCount: number;
  journalCount: number;
  journalTitles: string[];
  conversationId?: string;
}

export interface DesktopHandoffSummarizeResult {
  summary: string;
  nextSteps: string[];
  suggestedTitle?: string;
  source: "llm" | "fallback";
  endpointName?: string;
  model?: string;
  warning?: string;
  sourcesUsed?: DesktopHandoffSourcesUsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Strictly pick the latest N journal memories sorted newest-first by title timestamp
 * (YYYY-MM-DD HH:mm) or createdAt/updatedAt, excluding static core/topic cards.
 */
export function selectLatestJournals(
  memories: MemoryItem[],
  limit = DEFAULT_RECENT_JOURNALS
): MemoryItem[] {
  const journals = memories.filter((m) => !m.archived && m.layer === "journal");
  const sortKey = (m: MemoryItem): string => {
    const title = (m.title || "").trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(title)) return title;
    return m.createdAt || m.updatedAt || "";
  };
  return [...journals]
    .sort((a, b) => sortKey(b).localeCompare(sortKey(a)) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, Math.max(0, limit));
}

export function readActiveConversationPointer(dataDir: string): ActiveConversationPointer | null {
  try {
    const filePath = path.join(dataDir, "active-conversation.json");
    if (!fs.existsSync(filePath)) return null;
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    if (!isRecord(raw)) return null;
    const conversationId = typeof raw.conversationId === "string" ? raw.conversationId.trim() : "";
    const artifactDirectoryPath =
      typeof raw.artifactDirectoryPath === "string" ? raw.artifactDirectoryPath.trim() : "";
    if (!conversationId || !artifactDirectoryPath) return null;
    return {
      conversationId,
      artifactDirectoryPath: path.resolve(artifactDirectoryPath),
      ...(typeof raw.workspacePath === "string" && raw.workspacePath.trim()
        ? { workspacePath: raw.workspacePath.trim() }
        : {}),
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : ""
    };
  } catch {
    return null;
  }
}

function cleanUserTranscriptText(raw: string): string {
  const reqMatch = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  if (reqMatch) return reqMatch[1].trim();
  return raw
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, "")
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, "")
    .trim();
}

function readTailUtf8(filePath: string, maxBytes: number): string {
  const stat = fs.statSync(filePath);
  if (stat.size <= maxBytes) {
    return fs.readFileSync(filePath, "utf8");
  }
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(maxBytes);
    fs.readSync(fd, buf, 0, maxBytes, stat.size - maxBytes);
    const text = buf.toString("utf8");
    const firstNewline = text.indexOf("\n");
    return firstNewline >= 0 ? text.slice(firstNewline + 1) : text;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Extract the latest clean user/assistant conversational turns from an Antigravity
 * conversation's compact `transcript.jsonl`, skipping tool calls, thinking, and system blocks.
 */
export function extractRecentTranscriptMessages(
  artifactDirectoryPath: string,
  maxMessages = DEFAULT_RECENT_CHAT_MESSAGES
): CloudSessionMessageLite[] {
  try {
    const transcriptPath = path.join(
      path.resolve(artifactDirectoryPath),
      ".system_generated",
      "logs",
      "transcript.jsonl"
    );
    if (!fs.existsSync(transcriptPath)) return [];
    const text = readTailUtf8(transcriptPath, MAX_TRANSCRIPT_TAIL_BYTES);
    const extracted: CloudSessionMessageLite[] = [];

    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let rec: Record<string, unknown>;
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (!isRecord(parsed)) continue;
        rec = parsed;
      } catch {
        continue;
      }

      if (rec.type === "USER_INPUT" && rec.source === "USER_EXPLICIT" && typeof rec.content === "string") {
        const clean = cleanUserTranscriptText(rec.content);
        if (clean) {
          extracted.push({ role: "user", content: clean.slice(0, 1800) });
        }
      } else if (rec.type === "PLANNER_RESPONSE" && typeof rec.content === "string") {
        // Skip intermediate narration attached to tool calls so the budget holds real turns.
        if (Array.isArray(rec.tool_calls) && rec.tool_calls.length > 0) continue;
        const clean = rec.content.trim();
        if (clean) {
          extracted.push({ role: "assistant", content: clean.slice(0, 1800) });
        }
      }
    }

    return extracted.slice(-Math.max(1, maxMessages));
  } catch {
    return [];
  }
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

function parseHandoffJson(rawText: string): {
  summary: string;
  nextSteps: string[];
  suggestedTitle?: string;
} | null {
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
    const rawTitle =
      typeof parsed.suggestedTitle === "string"
        ? parsed.suggestedTitle
        : typeof parsed.title === "string"
          ? parsed.title
          : "";
    const suggestedTitle = rawTitle.trim().slice(0, 80) || undefined;
    return {
      summary: capAtSentenceBoundary(summary, MAX_HANDOFF_SUMMARY_CHARS),
      nextSteps: cleanNextSteps(parsed.nextSteps),
      ...(suggestedTitle ? { suggestedTitle } : {})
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

function formatMessagesBlock(
  messages: CloudSessionMessageLite[],
  personaName: string
): { lines: string[]; fallbackSteps: string[] } {
  const cleanMsgs = messages.filter(
    (m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim()
  );
  const lines = cleanMsgs.map(
    (m) => `${m.role === "user" ? "我" : personaName}：${m.content.replace(/\s+/g, " ").trim()}`
  );
  const fallbackSteps: string[] = [];
  const lastAssistant = [...cleanMsgs].reverse().find((m) => m.role === "assistant");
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
  return { lines, fallbackSteps };
}

function formatJournalsBlock(journals: MemoryItem[]): string {
  if (journals.length === 0) return "";
  return journals
    .map(
      (m) =>
        `- ${m.title}${m.mood ? ` [${m.mood}]` : ""}：${m.content.replace(/\s+/g, " ").trim().slice(0, 320)}`
    )
    .join("\n");
}

function joinBoundedLines(lines: string[], maxChars: number): string {
  const picked: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (used + line.length + 1 > maxChars) break;
    picked.unshift(line);
    used += line.length + 1;
  }
  if (picked.length === 0 && lines.length > 0) {
    picked.push(capAtSentenceBoundary(lines[lines.length - 1], maxChars));
  }
  return picked.join("\n");
}

export async function summarizeDesktopHandoff(input: {
  persona: PersonaCard | null;
  runtimeConfig: PwaRuntimeConfig | null;
  sourceType: "current" | "session" | "text" | "memories";
  activeMessages?: CloudSessionMessageLite[];
  activeConversationId?: string;
  session?: CloudSessionPayloadLite | null;
  rawText?: string;
  memories?: MemoryItem[];
  existingHandoff?: SessionHandoff | null;
  sourceSessionTitle?: string;
}): Promise<DesktopHandoffSummarizeResult> {
  const personaName = input.persona?.displayName || input.persona?.name || "TA";
  const latestJournals = selectLatestJournals(input.memories || [], DEFAULT_RECENT_JOURNALS);
  const journalTitles = latestJournals.map((j) => j.title);

  let transcript = "";
  let fallbackSummary = "";
  let fallbackSteps: string[] = [];
  let suggestedTitle =
    input.sourceType === "session" || input.sourceType === "text"
      ? input.sourceSessionTitle?.trim() || ""
      : "";
  const activeExistingSteps =
    input.existingHandoff?.status === "active"
      ? (input.existingHandoff.nextSteps?.slice(0, 6) ?? [])
      : [];
  let sourcesUsed: DesktopHandoffSourcesUsed = {
    chatCount: 0,
    journalCount: 0,
    journalTitles: []
  };

  if (input.sourceType === "current") {
    const activeMsgs = (input.activeMessages || []).slice(-DEFAULT_RECENT_CHAT_MESSAGES);
    const { lines, fallbackSteps: steps } = formatMessagesBlock(activeMsgs, personaName);
    const chatPart = joinBoundedLines(lines, 11_000);
    const journalPart = formatJournalsBlock(latestJournals);
    const sections: string[] = [];
    if (chatPart) sections.push(`当前对话框最近 ${activeMsgs.length} 条对话：\n${chatPart}`);
    if (journalPart) sections.push(`最近 ${latestJournals.length} 条手记（按时间最新）：\n${journalPart}`);
    transcript = sections.join("\n\n").trim();

    const fbSections: string[] = [];
    if (lines.length > 0) {
      fbSections.push(`当前对话框最近记录：\n${joinBoundedLines(lines, 2400)}`);
    }
    if (journalPart) {
      fbSections.push(`最近手记：\n${capAtSentenceBoundary(journalPart, 1100)}`);
    }
    fallbackSummary = capAtSentenceBoundary(fbSections.join("\n\n"), MAX_HANDOFF_SUMMARY_CHARS);
    fallbackSteps = steps.length > 0 ? steps : activeExistingSteps;
    sourcesUsed = {
      chatCount: activeMsgs.length,
      journalCount: latestJournals.length,
      journalTitles,
      ...(input.activeConversationId ? { conversationId: input.activeConversationId } : {})
    };
  } else if (input.sourceType === "session" && input.session) {
    suggestedTitle = suggestedTitle || input.session.title?.trim() || "";
    const msgs = (input.session.messages || []).slice(-20);
    const { lines, fallbackSteps: steps } = formatMessagesBlock(msgs, personaName);
    const chatPart = joinBoundedLines(lines, 11_000);
    const journalPart = formatJournalsBlock(latestJournals);
    const sections: string[] = [];
    if (input.session.rollingSummary?.trim()) {
      sections.push(`会话前情摘要：\n${input.session.rollingSummary.trim()}`);
    }
    if (chatPart) sections.push(`云端会话最近对话：\n${chatPart}`);
    if (journalPart) sections.push(`最近 ${latestJournals.length} 条手记：\n${journalPart}`);
    transcript = sections.join("\n\n").trim();
    fallbackSummary = capAtSentenceBoundary(
      `${input.session.rollingSummary?.trim() ? `前情：${input.session.rollingSummary.trim()}\n` : ""}${joinBoundedLines(lines, 3000)}`.trim(),
      MAX_HANDOFF_SUMMARY_CHARS
    );
    fallbackSteps = steps;
    sourcesUsed = {
      chatCount: msgs.length,
      journalCount: latestJournals.length,
      journalTitles
    };
  } else if (input.sourceType === "text") {
    const clean = (input.rawText || "").trim().slice(0, 16_000);
    transcript = clean;
    fallbackSummary = capAtSentenceBoundary(clean, MAX_HANDOFF_SUMMARY_CHARS);
    fallbackSteps = [];
  } else {
    const journalPart = formatJournalsBlock(latestJournals);
    transcript = journalPart ? `最近 ${latestJournals.length} 条手记（按时间最新）：\n${journalPart}` : "";
    fallbackSummary = capAtSentenceBoundary(transcript, MAX_HANDOFF_SUMMARY_CHARS);
    fallbackSteps = activeExistingSteps;
    sourcesUsed = {
      chatCount: 0,
      journalCount: latestJournals.length,
      journalTitles
    };
  }

  if (!transcript) {
    throw new Error("没有可供提炼的对话或手记内容，请先聊几句、选择云端会话，或在摘要框粘贴文本后再试。");
  }

  const fallback = (warning: string): DesktopHandoffSummarizeResult => ({
    summary: fallbackSummary,
    nextSteps: fallbackSteps,
    ...(suggestedTitle ? { suggestedTitle } : {}),
    source: "fallback",
    warning,
    sourcesUsed
  });

  const endpoints = orderSummaryEndpoints(input.runtimeConfig);
  if (endpoints.length === 0) {
    return fallback("尚未在「移动端 PWA」页配置云端模型端点，已按完整语句边界整理为草稿");
  }

  const system = [
    "You are CloudSoul's handoff curator. Distill the recent conversation and latest journals into a clean, structured handoff snapshot as strict JSON.",
    'Output ONLY one JSON object (no markdown fences): {"suggestedTitle":"...","summary":"...","nextSteps":["..."]}',
    "- suggestedTitle: a concise Chinese title (8-28 chars) summarizing the latest progress.",
    "- summary: a complete, self-contained recap prioritizing what was just discussed/decided in the current conversation over older journals; only briefly supplement relevant context from the latest journals. Write in Chinese.",
    "- Do NOT claim older completed tasks are still upcoming when the current conversation shows newer progress.",
    "- Finish every sentence cleanly; never stop mid-sentence.",
    "- nextSteps: 0-8 short, concrete follow-up items (plain text strings without leading bullets).",
    "- Preserve names, plans, decisions, and open questions. Do not invent facts."
  ].join("\n");

  const user = [
    `Persona: ${personaName}${input.persona?.id ? ` (${input.persona.id})` : ""}`,
    `Local time: ${new Date().toLocaleString("zh-CN", { hour12: false })}`,
    suggestedTitle ? `Source title: ${suggestedTitle}` : "",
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
      const finalTitle = suggestedTitle || parsed.suggestedTitle;
      return {
        summary: parsed.summary,
        nextSteps: parsed.nextSteps,
        ...(finalTitle ? { suggestedTitle: finalTitle } : {}),
        source: "llm",
        endpointName: endpoint.name || endpoint.model,
        model: endpoint.model,
        sourcesUsed
      };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
  }

  return fallback(`AI 提炼暂不可用（${lastErr}），已按完整语句边界生成草稿`);
}
