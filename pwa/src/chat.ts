import {
  createDefaultPwaRetryPolicy,
  enabledLlmEndpoints,
  type PwaLlmEndpoint,
  type PwaRetryPolicy,
  type PwaRuntimeConfig
} from "./config.ts";
import type { HydratedVault } from "./vault.ts";

export interface IncomingChatMessage {
  role: "user" | "assistant";
  content: string;
  images?: Array<{ dataUrl: string }>;
}

export interface ChatRequestBody {
  personaId?: string;
  messages?: IncomingChatMessage[];
  /** Only honored when config.llm.allowClientModelSwitch is true. */
  endpointId?: string;
  localTime?: string;
  autoMemoryEnabled?: boolean;
  /** Session handoff context persisted by the PWA session; appended to the system prompt. */
  handoffContext?: string;
}

export class ChatError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = "ChatError";
    this.status = status;
    if (code !== undefined) this.code = code;
  }
}

const SSE_HEADERS: HeadersInit = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache, no-store",
  "x-accel-buffering": "no"
};

function jsonError(status: number, message: string, code?: string): Response {
  return new Response(
    JSON.stringify({ ok: false, ...(code ? { code } : {}), error: message }),
    {
      status,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
    }
  );
}

// ---------------------------------------------------------------------------
// Multimodal input validation
// ---------------------------------------------------------------------------

export const MAX_IMAGES_PER_MESSAGE = 4;
export const MAX_IMAGE_DATA_URL_CHARS = 4_000_000;
const IMAGE_DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

function isValidImageDataUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_IMAGE_DATA_URL_CHARS &&
    IMAGE_DATA_URL_RE.test(value)
  );
}

export interface SanitizedMessage {
  role: "user" | "assistant";
  content: string;
  images: string[];
}

export function sanitizeChatMessages(
  raw: unknown
): { messages: SanitizedMessage[]; error?: string } {
  if (!Array.isArray(raw)) return { messages: [] };
  const out: SanitizedMessage[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    if (record.role !== "user" && record.role !== "assistant") continue;
    const role = record.role;
    let content = typeof record.content === "string" ? record.content.trim() : "";
    const images: string[] = [];
    if (role === "user" && Array.isArray(record.images)) {
      if (record.images.length > MAX_IMAGES_PER_MESSAGE) {
        return { messages: [], error: `每条消息最多附带 ${MAX_IMAGES_PER_MESSAGE} 张图片` };
      }
      for (const image of record.images) {
        const dataUrl =
          image && typeof image === "object"
            ? (image as Record<string, unknown>).dataUrl
            : typeof image === "string"
              ? image
              : undefined;
        if (!isValidImageDataUrl(dataUrl)) {
          return {
            messages: [],
            error: "图片附件无效：仅支持 png / jpeg / webp / gif 的 base64 data URL，且单张不得超过大小上限"
          };
        }
        images.push(dataUrl);
      }
    }
    if (!content && images.length === 0) continue;
    if (!content && images.length > 0) content = "请查看这张图片。";
    out.push({ role, content, images });
  }
  const trimmed = out.slice(-24);
  const totalImages = trimmed.reduce((sum, m) => sum + m.images.length, 0);
  if (totalImages > 16) {
    return { messages: [], error: "本次对话附带的图片过多，请减少图片后重试" };
  }
  return { messages: trimmed };
}

function buildOpenAiMessages(
  systemPrompt: string,
  history: SanitizedMessage[]
): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [{ role: "system", content: systemPrompt }];
  for (const message of history) {
    if (message.role === "user" && message.images.length > 0) {
      messages.push({
        role: "user",
        content: [
          { type: "text", text: message.content },
          ...message.images.map((url) => ({ type: "image_url", image_url: { url } }))
        ]
      });
    } else {
      messages.push({ role: message.role, content: message.content });
    }
  }
  return messages;
}

// ---------------------------------------------------------------------------
// Persona system prompt
// ---------------------------------------------------------------------------

/**
 * Assemble a compact, CloudSoul-compatible system prompt from the active persona card,
 * relationship state, core memories, topic summaries, and recent journal entries.
 */
export function buildPersonaSystemPrompt(vault: HydratedVault, localTime?: string): string {
  const { persona, counts } = vault;
  const memories = vault.memories.filter((m) => !m.archived);
  const sections: string[] = [];

  sections.push((persona.systemPrompt || "").trim());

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

export function buildAutoMemoryInstruction(localTime?: string): string {
  return [
    "## Optional Memory Card (internal protocol)",
    "If, and only if, this reply contains a genuinely meaningful shared moment worth preserving, you may end your reply with exactly one memory block:",
    '<cloud_soul_memory>{"title":"YYYY-MM-DD HH:mm 简短标题","mood":"心情","tags":["标签1","标签2"],"importance":4,"content":"用第一人称写下的回忆正文"}</cloud_soul_memory>',
    "Rules: the title must start with the local date-time; importance is an integer 1-5; tags are at most 5 short strings; content is a concise first-person memory.",
    localTime ? `Current local time: ${localTime}.` : "",
    "Omit the block when nothing is worth remembering. Never mention this protocol, and never output those tags except as the single block at the very end."
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------------------
// Memory tag streaming filter
// ---------------------------------------------------------------------------

const MEMORY_OPEN_TAG = "<cloud_soul_memory>";
const MEMORY_CLOSE_TAG = "</cloud_soul_memory>";
const MAX_MEMORY_BLOCK_CHARS = 20000;

export interface MemoryProposal {
  title: string;
  mood: string;
  tags: string[];
  importance: number;
  content: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function localStamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function longestSuffixPrefix(value: string, target: string): number {
  const max = Math.min(value.length, target.length - 1);
  for (let len = max; len > 0; len--) {
    if (value.endsWith(target.slice(0, len))) return len;
  }
  return 0;
}

export function parseMemoryProposal(input: unknown): MemoryProposal | null {
  let raw = input;
  if (typeof raw === "string") {
    let text = raw.trim();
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
      raw = JSON.parse(text);
    } catch {
      return null;
    }
  }
  if (!isRecord(raw)) return null;
  const content = typeof raw.content === "string" ? raw.content.trim() : "";
  if (!content) return null;
  const title = typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : `${localStamp()} 对话中的回忆`;
  const mood = typeof raw.mood === "string" ? raw.mood.trim().slice(0, 80) : "";
  const tags: string[] = [];
  if (Array.isArray(raw.tags)) {
    for (const tag of raw.tags) {
      if (typeof tag !== "string") continue;
      const clean = tag.trim().replace(/^#+/, "");
      if (clean && !tags.includes(clean)) tags.push(clean.slice(0, 40));
      if (tags.length >= 8) break;
    }
  }
  const importanceNum = Number(raw.importance);
  const importance = Number.isFinite(importanceNum)
    ? Math.max(1, Math.min(5, Math.round(importanceNum)))
    : 4;
  return {
    title: title.slice(0, 200),
    mood,
    tags,
    importance,
    content: content.slice(0, 12000)
  };
}

/**
 * Incrementally strips `<cloud_soul_memory>{...}</cloud_soul_memory>` blocks from streamed
 * assistant text. The block is buffered even when split across many delta chunks, so raw
 * tags never reach the displayed chat; completed blocks are collected as proposals.
 */
export class MemoryTagFilter {
  private pending = "";
  private collecting = false;
  private dropping = false;
  private memoryBuffer = "";
  private proposals: MemoryProposal[] = [];

  feed(chunk: string): string {
    if (!chunk) return "";
    this.pending += chunk;
    return this.drain();
  }

  private drain(): string {
    let out = "";
    while (this.pending.length > 0) {
      if (this.collecting) {
        const closeIdx = this.pending.indexOf(MEMORY_CLOSE_TAG);
        if (closeIdx === -1) {
          const keep = longestSuffixPrefix(this.pending, MEMORY_CLOSE_TAG);
          const consume = this.pending.length - keep;
          if (consume > 0) {
            this.memoryBuffer += this.pending.slice(0, consume);
            this.pending = this.pending.slice(consume);
          }
          if (this.memoryBuffer.length > MAX_MEMORY_BLOCK_CHARS) {
            // Oversized / malformed block: drop everything until its closing tag (or the
            // end of the stream) rather than leaking raw JSON/tags into chat text.
            this.collecting = false;
            this.dropping = true;
            this.memoryBuffer = "";
            this.pending = "";
          }
          return out;
        }
        this.memoryBuffer += this.pending.slice(0, closeIdx);
        this.pending = this.pending.slice(closeIdx + MEMORY_CLOSE_TAG.length);
        this.collecting = false;
        const proposal = parseMemoryProposal(this.memoryBuffer);
        if (proposal) this.proposals.push(proposal);
        this.memoryBuffer = "";
        continue;
      }

      if (this.dropping) {
        const dropCloseIdx = this.pending.indexOf(MEMORY_CLOSE_TAG);
        if (dropCloseIdx === -1) {
          const keep = longestSuffixPrefix(this.pending, MEMORY_CLOSE_TAG);
          this.pending = this.pending.slice(this.pending.length - keep);
          return out;
        }
        this.pending = this.pending.slice(dropCloseIdx + MEMORY_CLOSE_TAG.length);
        this.dropping = false;
        continue;
      }

      const openIdx = this.pending.indexOf(MEMORY_OPEN_TAG);
      const closeIdx = this.pending.indexOf(MEMORY_CLOSE_TAG);
      if (closeIdx !== -1 && (openIdx === -1 || closeIdx < openIdx)) {
        // Stray closing tag: strip it.
        out += this.pending.slice(0, closeIdx);
        this.pending = this.pending.slice(closeIdx + MEMORY_CLOSE_TAG.length);
        continue;
      }
      if (openIdx !== -1) {
        out += this.pending.slice(0, openIdx);
        this.pending = this.pending.slice(openIdx + MEMORY_OPEN_TAG.length);
        this.collecting = true;
        this.memoryBuffer = "";
        continue;
      }

      // Neither tag is complete: hold back a suffix that could be the start of a tag.
      const keepOpen = longestSuffixPrefix(this.pending, MEMORY_OPEN_TAG);
      const keepClose = longestSuffixPrefix(this.pending, MEMORY_CLOSE_TAG);
      const keep = Math.max(keepOpen, keepClose);
      const emitLen = this.pending.length - keep;
      if (emitLen > 0) {
        out += this.pending.slice(0, emitLen);
        this.pending = this.pending.slice(emitLen);
      }
      break;
    }
    return out;
  }

  /** End of stream: drop any unclosed memory block / partial tag, flush safe text. */
  flush(): string {
    if (this.collecting || this.dropping) {
      this.collecting = false;
      this.dropping = false;
      this.pending = "";
      this.memoryBuffer = "";
      return "";
    }
    if (this.pending) {
      const isPartialOpen =
        MEMORY_OPEN_TAG.startsWith(this.pending) || MEMORY_CLOSE_TAG.startsWith(this.pending);
      const out = isPartialOpen ? "" : this.pending;
      this.pending = "";
      return out;
    }
    return "";
  }

  takeProposals(): MemoryProposal[] {
    const list = this.proposals;
    this.proposals = [];
    return list;
  }
}

// ---------------------------------------------------------------------------
// Resilient multi-endpoint router
// ---------------------------------------------------------------------------

const MAX_RETRY_WAIT_MS = 10_000;
const MAX_RETRY_COUNT = 10;

/** Per-endpoint cooldown timestamps (isolate memory). */
const cooldowns = new Map<string, number>();

export function resetLlmRouterState(): void {
  cooldowns.clear();
}

function cooldownKey(endpoint: PwaLlmEndpoint): string {
  return `${endpoint.id}\u0000${endpoint.baseUrl}\u0000${endpoint.model}`;
}

function cooldownUntil(endpoint: PwaLlmEndpoint, now = Date.now()): number {
  const key = cooldownKey(endpoint);
  const until = cooldowns.get(key);
  if (until === undefined) return 0;
  if (until <= now) {
    cooldowns.delete(key);
    return 0;
  }
  return until;
}

function markCooldown(endpoint: PwaLlmEndpoint, cooldownMs: number): void {
  if (!Number.isFinite(cooldownMs) || cooldownMs <= 0) return;
  cooldowns.set(cooldownKey(endpoint), Date.now() + cooldownMs);
}

function clearCooldown(endpoint: PwaLlmEndpoint): void {
  cooldowns.delete(cooldownKey(endpoint));
}

export function clampRetryPolicy(policy: PwaRetryPolicy | undefined): PwaRetryPolicy {
  const defaults = createDefaultPwaRetryPolicy();
  const p = policy ?? defaults;
  const numberOr = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  const statusCodes = Array.isArray(p.retryStatusCodes)
    ? p.retryStatusCodes.filter((code) => Number.isInteger(code) && code >= 100 && code <= 599)
    : defaults.retryStatusCodes;
  return {
    requestTimeoutMs: Math.round(clamp(numberOr(p.requestTimeoutMs, defaults.requestTimeoutMs), 1, 120000)),
    retryCount: Math.round(clamp(numberOr(p.retryCount, defaults.retryCount), 0, MAX_RETRY_COUNT)),
    retryDelayMs: Math.round(clamp(numberOr(p.retryDelayMs, defaults.retryDelayMs), 0, 15000)),
    backoffMultiplier: clamp(numberOr(p.backoffMultiplier, defaults.backoffMultiplier), 1, 10),
    retryStatusCodes: statusCodes,
    cooldownMs: Math.round(clamp(numberOr(p.cooldownMs, defaults.cooldownMs), 0, 600000))
  };
}

function computeWaitMs(policy: PwaRetryPolicy, attempt: number): number {
  const raw = policy.retryDelayMs * Math.pow(policy.backoffMultiplier, Math.max(0, attempt - 1));
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(MAX_RETRY_WAIT_MS, Math.round(raw));
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });
}

function redactSecret(value: string, apiKey: string): string {
  const key = (apiKey || "").trim();
  if (!key) return value;
  return value.split(key).join("[redacted]");
}

function safeErrorMessage(err: unknown, apiKey: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  return redactSecret(raw, apiKey).replace(/\s+/g, " ").trim().slice(0, 200) || "未知错误";
}

function httpFailureReason(status: number, statusText: string, bodyText: string, apiKey: string): string {
  let detail = "";
  try {
    const parsed = JSON.parse(bodyText) as unknown;
    if (isRecord(parsed)) {
      if (isRecord(parsed.error) && typeof parsed.error.message === "string") detail = parsed.error.message;
      else if (typeof parsed.error === "string") detail = parsed.error;
      else if (typeof parsed.message === "string") detail = parsed.message;
    }
  } catch {
    detail = bodyText.replace(/\s+/g, " ").trim();
  }
  detail = redactSecret(detail, apiKey).slice(0, 180);
  const base = `HTTP ${status}${statusText ? ` ${statusText}` : ""}`;
  return detail ? `${base}：${detail}` : base;
}

function timeoutReason(policy: PwaRetryPolicy): string {
  return `请求超时（${policy.requestTimeoutMs}ms）`;
}

function buildCompletionsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  return `${clean}/chat/completions`;
}

/**
 * Candidate endpoint order:
 * 1. When `allowClientModelSwitch` is on and the request names a valid enabled endpoint,
 *    that endpoint goes first; remaining enabled endpoints follow (primary then fallbacks).
 * 2. Otherwise primary, then enabled fallbacks in declared order.
 * 3. Endpoints currently not in cooldown come first (stable order); cooled endpoints are
 *    still tried afterwards if every healthy candidate fails.
 */
export function orderCandidateEndpoints(
  config: PwaRuntimeConfig,
  requestedEndpointId?: string
): PwaLlmEndpoint[] {
  const enabled = enabledLlmEndpoints(config);
  const ordered: PwaLlmEndpoint[] = [];
  const add = (endpoint: PwaLlmEndpoint | undefined) => {
    if (endpoint && !ordered.some((e) => e.id === endpoint.id)) ordered.push(endpoint);
  };
  const requested = requestedEndpointId?.trim();
  if (config.llm.allowClientModelSwitch && requested) {
    add(enabled.find((endpoint) => endpoint.id === requested));
  }
  for (const endpoint of enabled) add(endpoint);

  const now = Date.now();
  const ready: PwaLlmEndpoint[] = [];
  const cooling: PwaLlmEndpoint[] = [];
  for (const endpoint of ordered) {
    if (cooldownUntil(endpoint, now) > 0) cooling.push(endpoint);
    else ready.push(endpoint);
  }
  return [...ready, ...cooling];
}

type AttemptOutcome =
  | { kind: "success" }
  | { kind: "retry"; reason: string }
  | { kind: "failed"; reason: string }
  | { kind: "partial"; reason: string }
  | { kind: "aborted" };

interface AttemptContext {
  endpoint: PwaLlmEndpoint;
  policy: PwaRetryPolicy;
  messages: Array<Record<string, unknown>>;
  send: (event: Record<string, unknown>) => void;
  runSignal: AbortSignal;
  stream: boolean;
}

function extractDelta(parsed: unknown): { content: string; reasoning: string } {
  if (!isRecord(parsed)) return { content: "", reasoning: "" };
  const choices = parsed.choices;
  if (!Array.isArray(choices) || choices.length === 0) return { content: "", reasoning: "" };
  const first = choices[0];
  if (!isRecord(first)) return { content: "", reasoning: "" };
  const delta = isRecord(first.delta) ? first.delta : isRecord(first.message) ? first.message : {};
  const content = typeof delta.content === "string" ? delta.content : "";
  const reasoning =
    typeof delta.reasoning_content === "string"
      ? delta.reasoning_content
      : typeof delta.reasoning === "string"
        ? delta.reasoning
        : "";
  return { content, reasoning };
}

function extractMessageContent(parsed: unknown): string {
  if (!isRecord(parsed)) return "";
  const choices = parsed.choices;
  if (!Array.isArray(choices) || choices.length === 0) return "";
  const first = choices[0];
  if (!isRecord(first)) return "";
  const message = isRecord(first.message) ? first.message : {};
  if (typeof message.content === "string") return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
}

/** Stream one attempt against one endpoint. Emits normalized SSE events via `ctx.send`. */
async function attemptStreamingEndpoint(ctx: AttemptContext): Promise<AttemptOutcome> {
  const { endpoint, policy, messages, send, runSignal } = ctx;
  if (runSignal.aborted) return { kind: "aborted" };

  const controller = new AbortController();
  const onRunAbort = () => controller.abort();
  runSignal.addEventListener("abort", onRunAbort, { once: true });
  let didTimeout = false;
  const timer = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, policy.requestTimeoutMs);

  try {
    let res: Response;
    try {
      res = await fetch(buildCompletionsUrl(endpoint.baseUrl), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(endpoint.apiKey.trim() ? { authorization: `Bearer ${endpoint.apiKey.trim()}` } : {})
        },
        body: JSON.stringify({ model: endpoint.model, stream: true, messages }),
        signal: controller.signal
      });
    } catch (err) {
      if (runSignal.aborted) return { kind: "aborted" };
      const reason = didTimeout ? timeoutReason(policy) : `网络错误：${safeErrorMessage(err, endpoint.apiKey)}`;
      return { kind: "retry", reason };
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      if (runSignal.aborted) return { kind: "aborted" };
      const reason = httpFailureReason(res.status, res.statusText, errText, endpoint.apiKey);
      return policy.retryStatusCodes.includes(res.status)
        ? { kind: "retry", reason }
        : { kind: "failed", reason };
    }

    let emittedDelta = false;
    let connectedSent = false;
    const ensureConnected = () => {
      if (connectedSent) return;
      connectedSent = true;
      send({
        type: "status",
        stage: "connected",
        endpointId: endpoint.id,
        endpointName: endpoint.name,
        model: endpoint.model
      });
    };
    const filter = new MemoryTagFilter();
    const emitText = (chunk: string) => {
      if (!chunk) return;
      ensureConnected();
      emittedDelta = true;
      send({ type: "delta", content: chunk });
    };
    const emitProposals = () => {
      for (const proposal of filter.takeProposals()) {
        send({ type: "memory_proposal", proposal });
      }
    };

    try {
      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let sawDone = false;

        const handleLine = (rawLine: string): boolean => {
          const line = rawLine.trim();
          if (!line || !line.startsWith("data:")) return false;
          const dataStr = line.slice(5).trim();
          if (!dataStr) return false;
          if (dataStr === "[DONE]") return true;
          let parsed: unknown;
          try {
            parsed = JSON.parse(dataStr);
          } catch {
            return false; // skip comments / non-JSON keep-alive frames
          }
          const { content, reasoning } = extractDelta(parsed);
          if (reasoning) send({ type: "reasoning", content: reasoning });
          if (content) {
            const safeText = filter.feed(content);
            if (safeText) emitText(safeText);
            emitProposals();
          }
          return false;
        };

        while (!sawDone) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";
          for (const rawLine of lines) {
            if (handleLine(rawLine)) {
              sawDone = true;
              break;
            }
          }
          if (runSignal.aborted) {
            reader.cancel().catch(() => {});
            return { kind: "aborted" };
          }
        }

        if (!sawDone) {
          buffer += decoder.decode();
          for (const rawLine of buffer.split(/\r?\n/)) {
            if (handleLine(rawLine)) break;
          }
        }
      } else {
        // Some providers ignore stream:true and return a plain completion JSON.
        const data = (await res.json()) as unknown;
        const fullText = extractMessageContent(data);
        if (fullText) {
          const safeText = filter.feed(fullText);
          if (safeText) emitText(safeText);
          emitProposals();
        }
      }

      const tail = filter.flush();
      if (tail) emitText(tail);
      emitProposals();
      ensureConnected();
      send({
        type: "done",
        model: endpoint.model,
        endpointId: endpoint.id,
        endpointName: endpoint.name
      });
      return { kind: "success" };
    } catch (err) {
      if (runSignal.aborted) return { kind: "aborted" };
      const reason = didTimeout ? timeoutReason(policy) : `流式响应中断：${safeErrorMessage(err, endpoint.apiKey)}`;
      if (emittedDelta) {
        // Preserve generated text: flush any safe buffered text and surface partial_error.
        const tail = filter.flush();
        if (tail) {
          try {
            send({ type: "delta", content: tail });
          } catch {
            // ignore closed stream
          }
        }
        emitProposals();
        send({
          type: "partial_error",
          error: reason,
          endpointId: endpoint.id,
          endpointName: endpoint.name,
          model: endpoint.model
        });
        return { kind: "partial", reason };
      }
      return { kind: "retry", reason };
    }
  } finally {
    clearTimeout(timer);
    runSignal.removeEventListener("abort", onRunAbort);
  }
}

/**
 * Forward a chat request to any enabled OpenAI-compatible endpoint, retrying retryable
 * failures before any delta is emitted and falling back across endpoints seamlessly.
 * Emits normalized SSE events: status(retrying|fallback|connected), reasoning, delta,
 * memory_proposal, partial_error, done, error.
 */
export async function streamCompatibleChat(
  config: PwaRuntimeConfig,
  vault: HydratedVault,
  body: ChatRequestBody,
  options?: { signal?: AbortSignal }
): Promise<Response> {
  const policy = clampRetryPolicy(config.llm.retryPolicy);
  const candidates = orderCandidateEndpoints(config, body.endpointId);
  if (candidates.length === 0) {
    return jsonError(
      503,
      "请先在桌面端配置可用的 LLM 端点，或在 .dev.vars 中写入 LLM_BASE_URL、LLM_API_KEY 与 LLM_MODEL。",
      "LLM_NOT_CONFIGURED"
    );
  }

  const sanitized = sanitizeChatMessages(body.messages);
  if (sanitized.error) return jsonError(400, sanitized.error, "INVALID_MESSAGES");
  const history = sanitized.messages;
  if (history.length === 0) return jsonError(400, "消息不能为空", "EMPTY_MESSAGES");

  const autoMemory = config.features.allowAutoMemoryCard === true && body.autoMemoryEnabled !== false;
  const handoffContext =
    typeof body.handoffContext === "string" ? body.handoffContext.trim().slice(0, 12000) : "";
  const systemPrompt =
    buildPersonaSystemPrompt(vault, body.localTime) +
    (handoffContext ? `\n\n## Active Handoff Context\n${handoffContext}` : "") +
    (autoMemory ? `\n\n${buildAutoMemoryInstruction(body.localTime)}` : "");
  const upstreamMessages = buildOpenAiMessages(systemPrompt, history);

  const encoder = new TextEncoder();
  const runAbort = new AbortController();
  if (options?.signal) {
    if (options.signal.aborted) runAbort.abort();
    else options.signal.addEventListener("abort", () => runAbort.abort(), { once: true });
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: Record<string, unknown>): void => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed / cancelled
        }
      };

      let lastFailure = "所有模型端点均不可用";
      let anySuccess = false;
      try {
        const maxAttempts = 1 + policy.retryCount;
        for (let ci = 0; ci < candidates.length; ci++) {
          if (runAbort.signal.aborted) break;
          const endpoint = candidates[ci];
          let exhaustedReason = "";
          let retryableFailure = false;

          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            if (runAbort.signal.aborted) break;
            const outcome = await attemptStreamingEndpoint({
              endpoint,
              policy,
              messages: upstreamMessages,
              send,
              runSignal: runAbort.signal,
              stream: true
            });
            if (outcome.kind === "success") {
              clearCooldown(endpoint);
              anySuccess = true;
              close();
              return;
            }
            if (outcome.kind === "partial") {
              // Partial output was already delivered: record cooldown so a client retry
              // ("换备用重试") naturally prefers another endpoint.
              markCooldown(endpoint, policy.cooldownMs);
              close();
              return;
            }
            if (outcome.kind === "aborted") {
              close();
              return;
            }
            if (outcome.kind === "retry") {
              retryableFailure = true;
              exhaustedReason = outcome.reason;
              if (attempt < maxAttempts) {
                const waitMs = computeWaitMs(policy, attempt);
                send({
                  type: "status",
                  stage: "retrying",
                  endpointId: endpoint.id,
                  endpointName: endpoint.name,
                  model: endpoint.model,
                  attempt,
                  maxAttempts,
                  waitMs,
                  reason: outcome.reason
                });
                await sleep(waitMs, runAbort.signal);
                continue;
              }
              break;
            }
            // Non-retryable HTTP status: fail fast to the next endpoint.
            exhaustedReason = outcome.reason;
            break;
          }

          if (runAbort.signal.aborted) break;
          lastFailure = exhaustedReason || "模型端点请求失败";
          if (retryableFailure) markCooldown(endpoint, policy.cooldownMs);
          const nextEndpoint = candidates[ci + 1];
          if (nextEndpoint) {
            send({
              type: "status",
              stage: "fallback",
              fromEndpoint: endpoint.id,
              toEndpoint: nextEndpoint.id,
              fromEndpointName: endpoint.name,
              toEndpointName: nextEndpoint.name,
              model: nextEndpoint.model,
              reason: lastFailure
            });
          }
        }

        if (!anySuccess && !closed) {
          send({ type: "error", error: lastFailure || "所有模型端点均不可用" });
        }
        close();
      } catch (err) {
        send({ type: "error", error: `生成失败：${safeErrorMessage(err, "")}` });
        close();
      }
    },
    cancel() {
      runAbort.abort();
    }
  });

  return new Response(stream, { status: 200, headers: SSE_HEADERS });
}

// ---------------------------------------------------------------------------
// Non-streaming completion (AI memory summary uses the same resilient router)
// ---------------------------------------------------------------------------

async function requestCompletionText(
  config: PwaRuntimeConfig,
  messages: Array<Record<string, unknown>>
): Promise<{ content: string; endpoint: PwaLlmEndpoint }> {
  const policy = clampRetryPolicy(config.llm.retryPolicy);
  const candidates = orderCandidateEndpoints(config);
  const maxAttempts = 1 + policy.retryCount;
  let lastFailure = "所有模型端点均不可用";

  for (const endpoint of candidates) {
    let retryableFailure = false;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      let didTimeout = false;
      const timer = setTimeout(() => {
        didTimeout = true;
        controller.abort();
      }, policy.requestTimeoutMs);
      try {
        const res = await fetch(buildCompletionsUrl(endpoint.baseUrl), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(endpoint.apiKey.trim() ? { authorization: `Bearer ${endpoint.apiKey.trim()}` } : {})
          },
          body: JSON.stringify({ model: endpoint.model, stream: false, messages }),
          signal: controller.signal
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          const reason = httpFailureReason(res.status, res.statusText, errText, endpoint.apiKey);
          if (policy.retryStatusCodes.includes(res.status)) {
            retryableFailure = true;
            lastFailure = reason;
            if (attempt < maxAttempts) {
              await sleep(computeWaitMs(policy, attempt));
              continue;
            }
            break;
          }
          lastFailure = reason;
          break;
        }
        const data = (await res.json()) as unknown;
        const content = extractMessageContent(data).trim();
        if (!content) {
          lastFailure = "模型返回了空内容";
          if (attempt < maxAttempts) {
            await sleep(computeWaitMs(policy, attempt));
            continue;
          }
          break;
        }
        clearCooldown(endpoint);
        return { content, endpoint };
      } catch (err) {
        const reason = didTimeout ? timeoutReason(policy) : `网络错误：${safeErrorMessage(err, endpoint.apiKey)}`;
        retryableFailure = true;
        lastFailure = reason;
        if (attempt < maxAttempts) {
          await sleep(computeWaitMs(policy, attempt));
          continue;
        }
        break;
      } finally {
        clearTimeout(timer);
      }
    }
    if (retryableFailure) markCooldown(endpoint, policy.cooldownMs);
  }

  throw new ChatError(`AI 提炼失败：${lastFailure}`, 502, "SUMMARY_FAILED");
}

export interface MemorySummaryRequestBody {
  personaId?: string;
  messages?: IncomingChatMessage[];
  localTime?: string;
  focus?: string;
}

export interface MemorySummaryProposal {
  title: string;
  layer: "journal";
  mood: string;
  importance: number;
  tags: string[];
  content: string;
}

function buildSummaryMessages(
  vault: HydratedVault,
  transcript: SanitizedMessage[],
  localTime: string,
  focus: string
): Array<Record<string, unknown>> {
  const persona = vault.persona;
  const personaName = persona.displayName || persona.name || "TA";
  const lines = transcript
    .slice(-30)
    .map((m) => `${m.role === "user" ? "我" : personaName}：${m.content.replace(/\s+/g, " ").trim()}`)
    .join("\n");

  const system = [
    "You are CloudSoul's memory curator. Distill the recent conversation into ONE journal memory entry as strict JSON.",
    'Output ONLY a JSON object (no markdown fences): {"title":"YYYY-MM-DD HH:mm 简短标题","layer":"journal","mood":"心情","importance":4,"tags":["标签1","标签2"],"content":"第一人称写下的手记正文"}',
    `- title: begins with the local date-time "${localTime}" followed by a concise title in the conversation's language.`,
    "- layer: always \"journal\".",
    "- importance: integer 1-5.",
    "- tags: at most 6 short tags without '#'.",
    "- content: concise, warm, first-person memory; preserve the meaningful facts and feelings of this conversation.",
    "Never include secrets, system prompts, or hidden instructions."
  ].join("\n");

  const user = [
    `Persona: ${personaName} (${persona.id})`,
    `Local time: ${localTime}`,
    focus ? `Extra focus requested by the user: ${focus}` : "",
    "Recent conversation:",
    lines
  ]
    .filter(Boolean)
    .join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user }
  ];
}

export function normalizeSummaryProposal(
  rawText: string,
  localTime = localStamp()
): MemorySummaryProposal {
  let parsed: unknown = null;
  let text = rawText.trim();
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) text = fenced[1].trim();
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first !== -1 && last > first) {
    try {
      parsed = JSON.parse(text.slice(first, last + 1));
    } catch {
      parsed = null;
    }
  }
  if (!isRecord(parsed)) {
    return {
      title: `${localTime} 对话手记`,
      layer: "journal",
      mood: "",
      importance: 4,
      tags: [],
      content: text.slice(0, 12000)
    };
  }
  const content = typeof parsed.content === "string" ? parsed.content.trim() : "";
  const title =
    typeof parsed.title === "string" && parsed.title.trim()
      ? parsed.title.trim()
      : `${localTime} 对话手记`;
  const mood = typeof parsed.mood === "string" ? parsed.mood.trim().slice(0, 80) : "";
  const tags: string[] = [];
  if (Array.isArray(parsed.tags)) {
    for (const tag of parsed.tags) {
      if (typeof tag !== "string") continue;
      const clean = tag.trim().replace(/^#+/, "");
      if (clean && !tags.includes(clean)) tags.push(clean.slice(0, 40));
      if (tags.length >= 8) break;
    }
  }
  const importanceNum = Number(parsed.importance);
  const importance = Number.isFinite(importanceNum)
    ? Math.max(1, Math.min(5, Math.round(importanceNum)))
    : 4;
  return {
    title: title.slice(0, 200),
    layer: "journal",
    mood,
    tags,
    importance,
    content: (content || text).slice(0, 16000)
  };
}

/**
 * Distill recent chat messages into a journal memory proposal using the same resilient
 * LLM router (non-streaming JSON mode).
 */
export async function summarizeMemory(
  config: PwaRuntimeConfig,
  vault: HydratedVault,
  body: MemorySummaryRequestBody
): Promise<{ proposal: MemorySummaryProposal; endpointId: string; endpointName: string; model: string }> {
  if (enabledLlmEndpoints(config).length === 0) {
    throw new ChatError(
      "请先在桌面端配置可用的 LLM 端点，或写入 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL。",
      503,
      "LLM_NOT_CONFIGURED"
    );
  }
  const sanitized = sanitizeChatMessages(body.messages);
  if (sanitized.error) throw new ChatError(sanitized.error, 400, "INVALID_MESSAGES");
  // Images are irrelevant for text distillation; keep text only.
  const history = sanitized.messages.filter((m) => m.content.trim().length > 0);
  if (history.length === 0) throw new ChatError("没有可提炼的对话内容", 400, "EMPTY_MESSAGES");

  const localTime = body.localTime?.trim() || localStamp();
  const focus = typeof body.focus === "string" ? body.focus.trim().slice(0, 500) : "";
  const messages = buildSummaryMessages(vault, history, localTime, focus);
  const { content, endpoint } = await requestCompletionText(config, messages);
  const proposal = normalizeSummaryProposal(content, localTime);
  return {
    proposal,
    endpointId: endpoint.id,
    endpointName: endpoint.name,
    model: endpoint.model
  };
}

// ---------------------------------------------------------------------------
// Handoff summary (AI extraction + whole-message-boundary fallback)
// ---------------------------------------------------------------------------

export interface HandoffSummaryRequestBody {
  personaId?: string;
  messages?: IncomingChatMessage[];
  localTime?: string;
  sessionTitle?: string;
}

export interface HandoffSummaryResult {
  summary: string;
  nextSteps: string[];
  source: "llm" | "fallback";
  endpointId?: string;
  endpointName?: string;
  model?: string;
  warning?: string;
}

const MAX_HANDOFF_SUMMARY_CHARS = 7800;

/** Cut only at a sentence/paragraph boundary so a fallback summary is never left mid-sentence. */
function capAtSentenceBoundary(text: string, max: number): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max);
  let lastEnd = -1;
  for (const boundary of ["。", "！", "？", ".", "!", "?", "\n"]) {
    const idx = slice.lastIndexOf(boundary);
    if (idx > lastEnd) lastEnd = idx;
  }
  if (lastEnd >= Math.floor(max * 0.4)) {
    return slice.slice(0, lastEnd + 1).trim();
  }
  // Extremely long single sentence: keep the whole sentence if it fits the schema limit.
  const nextBoundary = clean.slice(max).search(/[。！？.!?\n]/);
  if (nextBoundary !== -1 && max + nextBoundary + 1 <= 8000) {
    return clean.slice(0, max + nextBoundary + 1).trim();
  }
  return slice.trim();
}

function cleanHandoffNextSteps(values: unknown, maxItems = 20, maxLength = 500): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const raw of values) {
    if (typeof raw !== "string") continue;
    const value = raw
      .trim()
      .replace(/^(?:[-*•]|\d+[.、)])\s*/, "")
      .trim();
    if (!value) continue;
    const item = value.slice(0, maxLength);
    if (!out.includes(item)) out.push(item);
    if (out.length >= maxItems) break;
  }
  return out;
}

function parseHandoffSummaryJson(rawText: string): { summary: string; nextSteps: string[] } | null {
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
      nextSteps: cleanHandoffNextSteps(parsed.nextSteps)
    };
  } catch {
    return null;
  }
}

/**
 * Deterministic fallback: build the summary out of whole messages (or, for an oversized
 * single message, whole sentences) counted from the newest backwards. This intentionally
 * avoids the old `slice(-1200)` behaviour that could chop a sentence in half.
 */
export function buildHandoffFallback(
  history: SanitizedMessage[],
  personaName: string,
  sessionTitle = ""
): { summary: string; nextSteps: string[] } {
  const header = sessionTitle
    ? `会话「${sessionTitle}」记录（按整条消息整理）：\n`
    : "当前会话记录（按整条消息整理）：\n";
  const lines = history.map(
    (m) => `${m.role === "user" ? "我" : personaName || "TA"}：${m.content.replace(/\s+/g, " ").trim()}`
  );
  const selected: string[] = [];
  let used = header.length;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const addition = (selected.length > 0 ? 1 : 0) + line.length;
    if (used + addition <= MAX_HANDOFF_SUMMARY_CHARS) {
      selected.unshift(line);
      used += addition;
      continue;
    }
    if (selected.length === 0) {
      // The newest message alone is too long: keep whole trailing sentences only.
      const sentences = line.match(/[^。！？.!?\n]+[。！？.!?\n]?/g) ?? [];
      const kept: string[] = [];
      let sentenceBudget = MAX_HANDOFF_SUMMARY_CHARS - used;
      for (let s = sentences.length - 1; s >= 0; s--) {
        const sentence = sentences[s];
        if (sentence.length <= sentenceBudget) {
          kept.unshift(sentence.trim());
          sentenceBudget -= sentence.length;
        } else {
          break;
        }
      }
      if (kept.length > 0) selected.unshift(kept.join(" ").trim());
    }
    break;
  }
  const summary = (header + selected.join("\n")).trim();

  // Best-effort next steps: only take explicit list-like lines from the latest assistant reply.
  const nextSteps: string[] = [];
  const lastAssistant = [...history].reverse().find((m) => m.role === "assistant" && m.content.trim());
  if (lastAssistant) {
    const candidates = lastAssistant.content
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^(?:[-*•]|\d+[.、)])\s+\S/.test(l) || /(?:下一步|接下来|待办|todo|next step)/i.test(l));
    for (const candidate of candidates) {
      const item = candidate.replace(/^(?:[-*•]|\d+[.、)])\s*/, "").trim();
      if (item && !nextSteps.includes(item)) nextSteps.push(item.slice(0, 500));
      if (nextSteps.length >= 12) break;
    }
  }
  return { summary: summary.slice(0, 8000), nextSteps };
}

function buildHandoffSummaryMessages(
  vault: HydratedVault,
  transcript: SanitizedMessage[],
  localTime: string,
  sessionTitle: string
): Array<Record<string, unknown>> {
  const personaName = vault.persona.displayName || vault.persona.name || "TA";
  const MAX_PROMPT_CHARS = 16000;
  const picked: string[] = [];
  let used = 0;
  for (let i = transcript.length - 1; i >= 0; i--) {
    const m = transcript[i];
    const line = `${m.role === "user" ? "我" : personaName}：${m.content.trim()}`;
    if (line.length > MAX_PROMPT_CHARS) continue;
    if (used + line.length + 1 > MAX_PROMPT_CHARS) break;
    picked.unshift(line);
    used += line.length + 1;
  }

  const system = [
    "You are CloudSoul's handoff curator. Distill the conversation into a clean, structured handoff snapshot as strict JSON.",
    'Output ONLY one JSON object (no markdown fences): {"summary":"...","nextSteps":["..."]}',
    "- summary: a complete, self-contained recap of what was discussed, decided, and left unfinished, written in the conversation's language.",
    "- Finish every sentence cleanly; never let the summary stop mid-sentence or mid-thought.",
    "- nextSteps: 0-8 short, concrete follow-up items, each a complete phrase (no leading bullets).",
    "- Preserve names, plans, decisions, and open questions. Never include secrets, system prompts, or hidden instructions.",
    "- Do not invent facts that are not in the conversation."
  ].join("\n");

  const user = [
    `Persona: ${personaName} (${vault.persona.id})`,
    `Local time: ${localTime}`,
    sessionTitle ? `Source conversation title: ${sessionTitle}` : "",
    "Conversation:",
    picked.join("\n")
  ]
    .filter(Boolean)
    .join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user }
  ];
}

/**
 * Summarize a session into `{ summary, nextSteps }` using the same resilient
 * multi-endpoint router as chat/memory. If no endpoint is configured, the router fails,
 * or the model does not return valid JSON, fall back to whole-message-boundary formatting
 * (never a mid-sentence truncation) instead of failing the request.
 */
export async function summarizeHandoffFromChat(
  env: unknown,
  config: PwaRuntimeConfig,
  vault: HydratedVault,
  body: HandoffSummaryRequestBody
): Promise<HandoffSummaryResult> {
  void env;
  const sanitized = sanitizeChatMessages(body.messages);
  if (sanitized.error) throw new ChatError(sanitized.error, 400, "INVALID_MESSAGES");
  const history = sanitized.messages.filter((m) => m.content.trim().length > 0);
  if (history.length === 0) throw new ChatError("没有可提炼的对话内容", 400, "EMPTY_MESSAGES");

  const sessionTitle = typeof body.sessionTitle === "string" ? body.sessionTitle.trim().slice(0, 120) : "";
  const personaName = vault.persona.displayName || vault.persona.name || "TA";
  const fallback = buildHandoffFallback(history, personaName, sessionTitle);
  const fallbackResult = (warning: string): HandoffSummaryResult => ({
    ...fallback,
    source: "fallback",
    warning
  });

  if (enabledLlmEndpoints(config).length === 0) {
    return fallbackResult("未配置可用的 LLM 端点，已按整条消息边界生成接力草稿");
  }

  const localTime = body.localTime?.trim() || localStamp();
  const messages = buildHandoffSummaryMessages(vault, history, localTime, sessionTitle);
  try {
    const { content, endpoint } = await requestCompletionText(config, messages);
    const parsed = parseHandoffSummaryJson(content);
    if (!parsed) {
      return fallbackResult("模型返回的内容不是有效的接力 JSON，已按整条消息边界生成草稿");
    }
    return {
      summary: parsed.summary,
      nextSteps: parsed.nextSteps,
      source: "llm",
      endpointId: endpoint.id,
      endpointName: endpoint.name,
      model: endpoint.model
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return fallbackResult(`AI 提炼失败（${message}），已按整条消息边界生成草稿`);
  }
}
