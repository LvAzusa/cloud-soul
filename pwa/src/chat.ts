import { BackgroundPolicyError, backgroundEndpoints, reserveBackgroundCall } from "./background-policy.ts";
import type { BackgroundPurpose } from "./config.ts";
import { resolveAutoMemoryPermission } from "./vault.ts";
import {
  createDefaultPwaRetryPolicy,
  enabledLlmEndpoints,
  resolveExpressionConfig,
  type PwaExpressionConfig,
  type PwaLlmEndpoint,
  type PwaRetryPolicy,
  type PwaRuntimeConfig
} from "./config.ts";
import {
  DAILY_SLOT_LABELS,
  DEFAULT_STICKER_MOODS,
  resolveDailySlotKey,
  type AssetRecord,
  type HydratedVault,
  type MemoryItem,
  type PersonaDailyStatus,
  type PersonaGalleryConfig,
  type PersonaOutfit,
  type PersonaSocialGraph,
  type PwaChatSession
} from "./vault.ts";
import type { RecentGroupDigest } from "./groups.ts";

export interface IncomingChatImage {
  dataUrl?: string;
  assetId?: string;
  sha256?: string;
  name?: string;
  summary?: string;
  omitted?: boolean;
}

export interface IncomingChatSticker {
  assetId: string;
  sha256?: string;
  label?: string;
}

export interface IncomingChatMessage {
  id?: string;
  role: "user" | "assistant";
  content: string;
  images?: Array<IncomingChatImage | string>;
  stickers?: IncomingChatSticker[];
}

export type ChatStyleHint = "brief_no_stage";

export interface ChatRequestBody {
  personaId?: string;
  sessionId?: string;
  sessionTitle?: string;
  assistantMessageId?: string;
  messages?: IncomingChatMessage[];
  /** Optional rolling summary metadata supplied by client when session is not yet in R2. */
  rollingSummary?: string;
  summarizedCount?: number;
  summarizedUpToMessageId?: string;
  /** Only honored when config.llm.allowClientModelSwitch is true. */
  endpointId?: string;
  localTime?: string;
  autoMemoryEnabled?: boolean;
  /** Session handoff context persisted by the PWA session; appended to the system prompt. */
  handoffContext?: string;
  /** Optional per-request quick style override (e.g. concise retry without stage directions). */
  styleHint?: ChatStyleHint;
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
export const RECENT_IMAGE_USER_TURNS = 2;
export const MAX_CONTEXT_WINDOW_MESSAGES = 16;
export const ROLLING_SUMMARY_TRIGGER_MESSAGES = 18;
export const ROLLING_SUMMARY_CHUNK_SIZE = 10;
export const MAX_TOPIC_NOTES_IN_PROMPT = 6;
export const MAX_TOPIC_SNIPPET_CHARS = 220;
export const MAX_RECENT_JOURNALS_IN_PROMPT = 5;
export const MAX_JOURNAL_SNIPPET_CHARS = 180;
const IMAGE_DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const SHA256_RE = /^[a-f0-9]{64}$/i;

function isValidImageDataUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_IMAGE_DATA_URL_CHARS &&
    IMAGE_DATA_URL_RE.test(value)
  );
}

export interface SanitizedChatImage {
  dataUrl?: string;
  assetId?: string;
  sha256?: string;
  name?: string;
  summary?: string;
  omitted?: boolean;
}

export interface SanitizedChatSticker {
  assetId: string;
  sha256?: string;
  label?: string;
}

export interface SanitizedMessage {
  id?: string;
  role: "user" | "assistant";
  content: string;
  images: SanitizedChatImage[];
  stickers?: SanitizedChatSticker[];
}

export function sanitizeChatMessages(
  raw: unknown,
  options?: { maxMessages?: number }
): { messages: SanitizedMessage[]; error?: string } {
  if (!Array.isArray(raw)) return { messages: [] };
  const out: SanitizedMessage[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    if (record.role !== "user" && record.role !== "assistant") continue;
    const role = record.role;
    const id =
      typeof record.id === "string" && record.id.trim() ? record.id.trim().slice(0, 120) : undefined;
    let content = typeof record.content === "string" ? record.content.trim() : "";
    const images: SanitizedChatImage[] = [];
    if (role === "user" && Array.isArray(record.images)) {
      if (record.images.length > MAX_IMAGES_PER_MESSAGE) {
        return { messages: [], error: `每条消息最多附带 ${MAX_IMAGES_PER_MESSAGE} 张图片` };
      }
      for (const image of record.images) {
        if (typeof image === "string") {
          if (!isValidImageDataUrl(image)) {
            return {
              messages: [],
              error: "图片附件无效：仅支持 png / jpeg / webp / gif 的 base64 data URL，且单张不得超过大小上限"
            };
          }
          images.push({ dataUrl: image });
          continue;
        }
        if (!image || typeof image !== "object") {
          return {
            messages: [],
            error: "图片附件无效：仅支持 png / jpeg / webp / gif 的 base64 data URL，且单张不得超过大小上限"
          };
        }
        const imgObj = image as Record<string, unknown>;
        const rawDataUrl = imgObj.dataUrl;
        const assetId =
          typeof imgObj.assetId === "string" && imgObj.assetId.trim()
            ? imgObj.assetId.trim().slice(0, 200)
            : undefined;
        const sha256 =
          typeof imgObj.sha256 === "string" && SHA256_RE.test(imgObj.sha256.trim())
            ? imgObj.sha256.trim().toLowerCase()
            : undefined;
        const name =
          typeof imgObj.name === "string" && imgObj.name.trim()
            ? imgObj.name.trim().slice(0, 180)
            : undefined;
        const summary =
          typeof imgObj.summary === "string" && imgObj.summary.trim()
            ? imgObj.summary.trim().slice(0, 400)
            : undefined;
        const omitted = imgObj.omitted === true;

        if (rawDataUrl !== undefined && rawDataUrl !== null && rawDataUrl !== "") {
          if (!isValidImageDataUrl(rawDataUrl)) {
            return {
              messages: [],
              error: "图片附件无效：仅支持 png / jpeg / webp / gif 的 base64 data URL，且单张不得超过大小上限"
            };
          }
          images.push({
            dataUrl: rawDataUrl,
            ...(assetId ? { assetId } : {}),
            ...(sha256 ? { sha256 } : {}),
            ...(name ? { name } : {}),
            ...(summary ? { summary } : {})
          });
        } else if (assetId || sha256 || name || summary || omitted) {
          images.push({
            ...(assetId ? { assetId } : {}),
            ...(sha256 ? { sha256 } : {}),
            ...(name ? { name } : {}),
            ...(summary ? { summary } : {}),
            ...(omitted || (!assetId && !sha256) ? { omitted: true } : {})
          });
        } else {
          return {
            messages: [],
            error: "图片附件无效：仅支持 png / jpeg / webp / gif 的 base64 data URL，且单张不得超过大小上限"
          };
        }
      }
    }
    const stickers: SanitizedChatSticker[] = [];
    if (Array.isArray(record.stickers)) {
      for (const s of record.stickers.slice(0, 4)) {
        if (!s || typeof s !== "object") continue;
        const so = s as Record<string, unknown>;
        const assetId =
          typeof so.assetId === "string" && so.assetId.trim() ? so.assetId.trim().slice(0, 200) : "";
        if (!assetId) continue;
        const sha256 =
          typeof so.sha256 === "string" && SHA256_RE.test(so.sha256.trim())
            ? so.sha256.trim().toLowerCase()
            : undefined;
        const label =
          typeof so.label === "string" && so.label.trim() ? so.label.trim().slice(0, 120) : undefined;
        stickers.push({ assetId, ...(sha256 ? { sha256 } : {}), ...(label ? { label } : {}) });
      }
    }
    if (!content && images.length === 0 && stickers.length === 0) continue;
    if (!content && images.length > 0) content = "请查看这张图片。";
    if (!content && stickers.length > 0) {
      content = `[发送了表情包：${stickers.map((s) => s.label || s.assetId).join("、")}]`;
    }
    out.push({
      ...(id ? { id } : {}),
      role,
      content,
      images,
      ...(stickers.length > 0 ? { stickers } : {})
    });
  }
  const maxMessages = options?.maxMessages ?? 400;
  const trimmed = maxMessages > 0 ? out.slice(-maxMessages) : out;
  return { messages: trimmed };
}

export function describeStrippedImage(
  image: SanitizedChatImage,
  assetsById: Map<string, AssetRecord>,
  assetsBySha256: Map<string, AssetRecord>
): string {
  const asset =
    (image.assetId ? assetsById.get(image.assetId) : undefined) ||
    (image.sha256 ? assetsBySha256.get(image.sha256.toLowerCase()) : undefined);
  if (asset) {
    const summary = (asset.summary || "").trim();
    const filename = (asset.filename || "").trim();
    if (summary && filename) {
      return summary.includes(filename)
        ? `[历史图片：${summary}]`
        : `[历史图片：${summary} ${filename}]`;
    }
    if (summary) return `[历史图片：${summary}]`;
    if (filename) return `[历史图片：${filename}]`;
  }
  if (image.summary && image.summary.trim()) {
    return `[历史图片：${image.summary.trim()}]`;
  }
  return "[历史图片，已按上下文策略省略原图]";
}

export interface StripHistoricalImagesResult {
  messages: SanitizedMessage[];
  strippedCount: number;
  retainedImageCount: number;
}

/**
 * Keeps raw `image_url` data URLs only on the most recent `keepRecentUserTurns` (default 3)
 * user messages. Older images—and any cloud-synced historical image references that no longer
 * carry inline base64—are replaced with compact semantic placeholders (using R2 asset summary
 * when available) to control multimodal token cost and eliminate upstream image-count 400s.
 */
export function stripHistoricalImages(
  history: SanitizedMessage[],
  assets: AssetRecord[] = [],
  options?: { keepRecentUserTurns?: number }
): StripHistoricalImagesResult {
  const keepRecent = Math.max(0, options?.keepRecentUserTurns ?? RECENT_IMAGE_USER_TURNS);
  const retainedUserIndexes = new Set<number>();
  if (keepRecent > 0) {
    let seen = 0;
    for (let i = history.length - 1; i >= 0; i -= 1) {
      if (history[i].role === "user") {
        retainedUserIndexes.add(i);
        seen += 1;
        if (seen >= keepRecent) break;
      }
    }
  }

  const assetsById = new Map<string, AssetRecord>();
  const assetsBySha256 = new Map<string, AssetRecord>();
  for (const asset of assets) {
    if (asset.id) assetsById.set(asset.id, asset);
    if (asset.sha256) assetsBySha256.set(asset.sha256.toLowerCase(), asset);
  }

  let strippedCount = 0;
  let retainedImageCount = 0;
  const messages: SanitizedMessage[] = history.map((msg, idx) => {
    if (msg.role !== "user" || msg.images.length === 0) {
      return msg;
    }
    const allowRawImages = retainedUserIndexes.has(idx);
    const keptImages: SanitizedChatImage[] = [];
    const placeholders: string[] = [];

    for (const img of msg.images) {
      if (allowRawImages && img.dataUrl) {
        keptImages.push(img);
        retainedImageCount += 1;
      } else {
        placeholders.push(describeStrippedImage(img, assetsById, assetsBySha256));
        strippedCount += 1;
      }
    }

    if (placeholders.length === 0) {
      return { ...msg, images: keptImages };
    }
    const baseText = msg.content.trim();
    const mergedContent = baseText
      ? `${baseText}\n${placeholders.join("\n")}`
      : placeholders.join("\n");
    return {
      ...msg,
      content: mergedContent,
      images: keptImages
    };
  });

  return { messages, strippedCount, retainedImageCount };
}

export interface ContextWindowSelection {
  windowMessages: SanitizedMessage[];
  unsummarized: SanitizedMessage[];
  effectiveSummarizedCount: number;
  activeRollingSummary: string;
}

/**
 * Slices conversation history against an existing rolling summary watermark so upstream LLM
 * requests carry only the post-summary active window (bounded by `maxWindowMessages`, default 24).
 */
export function selectActiveContextWindow(
  history: SanitizedMessage[],
  options?: {
    rollingSummary?: string;
    summarizedCount?: number;
    summarizedUpToMessageId?: string;
    maxWindowMessages?: number;
  }
): ContextWindowSelection {
  const maxWindow = Math.max(1, options?.maxWindowMessages ?? MAX_CONTEXT_WINDOW_MESSAGES);
  const rawSummary = typeof options?.rollingSummary === "string" ? options.rollingSummary.trim() : "";
  const upToId =
    typeof options?.summarizedUpToMessageId === "string"
      ? options.summarizedUpToMessageId.trim()
      : "";
  const rawCount =
    typeof options?.summarizedCount === "number" && Number.isFinite(options.summarizedCount)
      ? Math.max(0, Math.round(options.summarizedCount))
      : 0;

  let effectiveSummarizedCount = 0;
  let activeRollingSummary = rawSummary;

  if (rawSummary) {
    if (upToId) {
      const foundIdx = history.findIndex((m) => m.id === upToId);
      if (foundIdx >= 0) {
        effectiveSummarizedCount = foundIdx + 1;
      } else if (rawCount > 0 && rawCount <= history.length && !history.some((m) => Boolean(m.id))) {
        effectiveSummarizedCount = rawCount;
      } else if (history.some((m) => Boolean(m.id)) && history.length >= rawCount) {
        // Watermark id is not in the passed list. If the caller already trimmed to unsummarized
        // messages, keep the summary text without double-slicing.
        effectiveSummarizedCount = 0;
      }
    } else if (rawCount > 0 && rawCount < history.length) {
      effectiveSummarizedCount = rawCount;
    }
  } else {
    activeRollingSummary = "";
  }

  const unsummarized = history.slice(effectiveSummarizedCount);
  const windowMessages = unsummarized.slice(-maxWindow);
  return {
    windowMessages,
    unsummarized,
    effectiveSummarizedCount,
    activeRollingSummary
  };
}

export interface RollingSummaryPlan {
  shouldSummarize: boolean;
  chunk: SanitizedMessage[];
  previousSummary: string;
  nextSummarizedCount: number;
  nextSummarizedUpToMessageId?: string;
  unsummarizedCount: number;
}

/**
 * Determines whether the unsummarized portion of a session exceeds the rolling-summary
 * threshold (default 24 messages) and selects the oldest chunk (default 12 messages) to fold.
 */
export function planRollingSummary(
  history: SanitizedMessage[],
  options?: {
    rollingSummary?: string;
    summarizedCount?: number;
    summarizedUpToMessageId?: string;
    triggerThreshold?: number;
    chunkSize?: number;
  }
): RollingSummaryPlan {
  const triggerThreshold = Math.max(
    4,
    options?.triggerThreshold ?? ROLLING_SUMMARY_TRIGGER_MESSAGES
  );
  const chunkSize = Math.max(
    2,
    Math.min(triggerThreshold - 2, options?.chunkSize ?? ROLLING_SUMMARY_CHUNK_SIZE)
  );
  const selection = selectActiveContextWindow(history, options);
  const unsummarizedCount = selection.unsummarized.length;
  if (unsummarizedCount <= triggerThreshold) {
    return {
      shouldSummarize: false,
      chunk: [],
      previousSummary: selection.activeRollingSummary,
      nextSummarizedCount: selection.effectiveSummarizedCount,
      unsummarizedCount
    };
  }
  const chunk = selection.unsummarized.slice(0, chunkSize);
  const lastInChunk = chunk[chunk.length - 1];
  return {
    shouldSummarize: true,
    chunk,
    previousSummary: selection.activeRollingSummary,
    nextSummarizedCount: selection.effectiveSummarizedCount + chunk.length,
    ...(lastInChunk?.id ? { nextSummarizedUpToMessageId: lastInChunk.id } : {}),
    unsummarizedCount
  };
}

export function formatCompactLocalTime(localTime?: string): string {
  const raw = typeof localTime === "string" ? localTime.trim() : "";
  if (!raw) return "";
  const m = raw.match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})[ T]+(\d{1,2}):(\d{2})/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")} ${m[4].padStart(2, "0")}:${m[5]}`;
  }
  return raw.slice(0, 20);
}

const STAGE_ACTION_CUE_RE =
  /尾巴|耳朵|眼|瞥|蹭|歪头|推了推|晃|抿|轻笑|微笑|叹|揉|抱|摸|拍|垂|抬头|低头|看向|眨|撅|甩|卷|翘|轻声|小声|压低|托腮|起身|凑近|哼|红茶|眼镜|泡芙|身子|指尖|手心|裙摆|嘴角|眉眼|肩膀/;

function countHanChars(text: string): number {
  const matches = text.match(/[\u4e00-\u9fff]/g);
  return matches ? matches.length : 0;
}

/**
 * View-only sanitizer applied to historical assistant messages when `stageDirectionLevel === "none"`.
 * Breaks in-context style drift (old theatrical parentheticals causing lightweight models to mimic them)
 * without mutating persisted R2 transcripts. Always falls back to original text if stripping empties it.
 */
export function stripHistoricalStageDirections(raw: string): string {
  if (!raw || (!raw.includes("（") && !raw.includes("("))) return raw;
  const keptLines: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    const standalone = trimmed.match(/^(?:（([^（）]{2,180})）|\(([^()]{2,180})\))$/);
    if (standalone) {
      const inner = (standalone[1] ?? standalone[2] ?? "").trim();
      if (countHanChars(inner) >= 4 && !/[{};=<>`]/.test(inner)) {
        continue;
      }
    }
    const cleanedLine = line.replace(/(?:（([^（）]{6,140})）|\(([^()]{8,140})\))/g, (match, g1, g2) => {
      const inner = String(g1 ?? g2 ?? "").trim();
      if (/[{};=<>`]/.test(inner)) return match;
      const han = countHanChars(inner);
      if (han >= 12 || (han >= 6 && STAGE_ACTION_CUE_RE.test(inner))) {
        return "";
      }
      return match;
    });
    keptLines.push(cleanedLine.replace(/[ \t]{2,}/g, " ").trimEnd());
  }
  const result = keptLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return result || raw;
}

const SYSTEM_EMOJI_RE =
  /(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*)/gu;

/**
 * Strips system color emojis outside fenced code blocks. Used for:
 * 1. View-only sanitization of historical assistant messages when `emojiPolicy` is `ban` or `minimal`
 *    (breaks the few-shot loop where models copy trailing `✨🐾` / `🍵✨` from prior turns).
 * 2. Deterministic output cleanup when `emojiPolicy === "ban"`.
 */
export function stripSystemEmojis(raw: string, options?: { preserveIfEmpty?: boolean }): string {
  if (!raw) return raw;
  let inFence = false;
  const cleanedLines = raw.split(/\r?\n/).map((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;
    return line
      .replace(SYSTEM_EMOJI_RE, "")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/[ \t]+$/g, "");
  });
  const out = cleanedLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!out && options?.preserveIfEmpty) return raw;
  return out;
}

/**
 * Lightweight streaming filter that strips system color emojis across arbitrary chunk boundaries
 * (safely buffering trailing UTF-16 high surrogates or ZWJ sequences) when `emojiPolicy === "ban"`.
 */
export class EmojiStripFilter {
  private readonly enabled: boolean;
  private pending = "";

  constructor(enabled: boolean) {
    this.enabled = enabled;
  }

  feed(chunk: string): string {
    if (!this.enabled || !chunk) return chunk;
    const data = this.pending + chunk;
    this.pending = "";
    if (!data) return "";
    // Hold back a trailing high surrogate or ZWJ so split multi-codepoint emojis are stripped cleanly.
    const lastCode = data.charCodeAt(data.length - 1);
    let safeEnd = data.length;
    if ((lastCode >= 0xd800 && lastCode <= 0xdbff) || lastCode === 0x200d) {
      safeEnd = data.length - 1;
    } else if (safeEnd >= 2 && data.charCodeAt(safeEnd - 2) === 0x200d) {
      safeEnd = safeEnd - 2;
    }
    this.pending = data.slice(safeEnd);
    return data.slice(0, safeEnd).replace(SYSTEM_EMOJI_RE, "").replace(/\uFE0F/g, "");
  }

  flush(): string {
    if (!this.enabled || !this.pending) {
      const tail = this.pending;
      this.pending = "";
      return tail;
    }
    const tail = this.pending;
    this.pending = "";
    return tail.replace(SYSTEM_EMOJI_RE, "").replace(/\uFE0F/g, "");
  }
}

function buildOpenAiMessages(
  systemPrompt: string,
  history: SanitizedMessage[],
  assets: AssetRecord[] = [],
  localTime?: string,
  options?: { stripStageDirections?: boolean; stripEmojis?: boolean }
): Array<Record<string, unknown>> {
  const { messages: strippedHistory } = stripHistoricalImages(history, assets);
  const assetsById = new Map<string, AssetRecord>();
  for (const a of assets) assetsById.set(a.id, a);

  let lastUserIdx = -1;
  for (let i = strippedHistory.length - 1; i >= 0; i -= 1) {
    if (strippedHistory[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  const compactTime = formatCompactLocalTime(localTime);

  const messages: Array<Record<string, unknown>> = [{ role: "system", content: systemPrompt }];
  for (let i = 0; i < strippedHistory.length; i += 1) {
    const message = strippedHistory[i];
    let textContent = message.content;
    if (message.role === "assistant") {
      if (options?.stripStageDirections) {
        textContent = stripHistoricalStageDirections(textContent);
      }
      if (options?.stripEmojis) {
        textContent = stripSystemEmojis(textContent, { preserveIfEmpty: true });
      }
    }
    if (
      message.role === "user" &&
      Array.isArray(message.stickers) &&
      message.stickers.length > 0 &&
      !textContent.includes("[发送了表情包：")
    ) {
      const labels = message.stickers.map((s) => {
        const asset = assetsById.get(s.assetId);
        return s.label || asset?.summary?.trim() || asset?.filename || s.assetId;
      });
      textContent = `${textContent}\n[附带表情包：${labels.join("、")}]`;
    }
    if (i === lastUserIdx && compactTime && !textContent.startsWith(`[${compactTime}]`)) {
      textContent = `[${compactTime}] ${textContent}`;
    }
    const rawImageUrls = message.images
      .map((img) => img.dataUrl)
      .filter((url): url is string => Boolean(url));
    if (message.role === "user" && rawImageUrls.length > 0) {
      messages.push({
        role: "user",
        content: [
          { type: "text", text: textContent },
          ...rawImageUrls.map((url) => ({ type: "image_url", image_url: { url } }))
        ]
      });
    } else {
      messages.push({ role: message.role, content: textContent });
    }
  }
  return messages;
}

// ---------------------------------------------------------------------------
// Persona system prompt (cache-friendly static-first layout)
// ---------------------------------------------------------------------------

function compactSingleLine(text: string, maxChars: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= maxChars) return flat;
  return `${flat.slice(0, maxChars - 1)}…`;
}

/**
 * Assemble a compact, prefix-cache-friendly CloudSoul system prompt.
 * Static/rarely changing sections come first; volatile per-turn values (like current time)
 * are intentionally excluded from the system prompt and attached to the latest user turn.
 */
export function buildPersonaSystemPrompt(vault: HydratedVault, _localTime?: string): string {
  void _localTime;
  const { persona } = vault;
  const memories = vault.memories.filter((m) => !m.archived);
  const sections: string[] = [];

  sections.push((persona.chatSystemPrompt?.trim() || persona.systemPrompt || "").trim());

  const coreMemories = memories.filter((m) => m.layer === "core");
  if (coreMemories.length > 0) {
    const coreText = coreMemories
      .map((m) => `### ${m.title}\n${m.content.trim()}`)
      .join("\n\n");
    sections.push(`## Core Memories\n${coreText}`);
  }

  const topicMemories = memories
    .filter((m) => m.layer === "topic")
    .slice(0, MAX_TOPIC_NOTES_IN_PROMPT);
  if (topicMemories.length > 0) {
    const topicText = topicMemories
      .map((m) => `- **${m.title}**: ${compactSingleLine(m.content, MAX_TOPIC_SNIPPET_CHARS)}`)
      .join("\n");
    sections.push(`## Topic Notes\n${topicText}`);
  }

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

  const recentJournals = [...memories.filter((m) => m.layer === "journal")]
    .sort((a, b) => {
      const ka = /^\d{4}-\d{2}-\d{2}/.test(a.title) ? a.title : a.createdAt;
      const kb = /^\d{4}-\d{2}-\d{2}/.test(b.title) ? b.title : b.createdAt;
      return kb.localeCompare(ka);
    })
    .slice(0, MAX_RECENT_JOURNALS_IN_PROMPT);

  if (recentJournals.length > 0) {
    const journalText = recentJournals
      .map(
        (m) =>
          `- **${m.title}**${m.mood ? ` [${m.mood}]` : ""}: ${compactSingleLine(m.content, MAX_JOURNAL_SNIPPET_CHARS)}`
      )
      .join("\n");
    sections.push(`## Recent Journal Memories\n${journalText}`);
  }

  sections.push(
    [
      `## 当前会话氛围`,
      `- 客户端：CloudSoul 手机端随身私聊（像真人在微信里自然聊天，轻松真诚、有情绪拉扯感，不端着、不写工作报告）。`
    ].join("\n")
  );

  return sections.join("\n\n");
}

export function buildAutoMemoryInstruction(_localTime?: string): string {
  void _localTime;
  return [
    "## Optional Memory Card (internal)",
    "Only for genuinely meaningful shared moments, end your reply with one block:",
    '<cloud_soul_memory>{"title":"YYYY-MM-DD HH:mm 简短标题","mood":"心情","tags":["标签1"],"importance":4,"content":"第一人称简短回忆"}</cloud_soul_memory>',
    "Rules: start title with the latest user message's [YYYY-MM-DD HH:mm] time; importance 1-5; <=5 short tags; omit for ordinary chatter; never mention this protocol."
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Outfit, daily-status & R2 sticker prompt helpers + StickerTagFilter
// ---------------------------------------------------------------------------

export const MAX_STICKERS_IN_PROMPT = 25;
export const MAX_STICKERS_PER_REPLY = 2;
const STICKER_TAG_RE = /^(?:sticker|表情包|贴纸)$/i;
const STICKER_ID_RE = /^[a-zA-Z0-9._-]{1,200}$/;

export interface StickerCatalogItem {
  code: string;
  id: string;
  sha256: string;
  filename: string;
  cue: string;
}

export function isStickerAsset(asset: AssetRecord): boolean {
  if (!asset || asset.archived) return false;
  if (asset.category === "stickers") return true;
  return Array.isArray(asset.tags) && asset.tags.some((tag) => STICKER_TAG_RE.test(tag.trim()));
}

export function extractStickerCatalog(
  assets: AssetRecord[],
  maxCount = MAX_STICKERS_IN_PROMPT
): StickerCatalogItem[] {
  const out: StickerCatalogItem[] = [];
  for (const asset of assets) {
    if (!isStickerAsset(asset)) continue;
    const moodTags = (asset.tags || [])
      .map((t) => t.trim())
      .filter((t) => t && !STICKER_TAG_RE.test(t));
    const summary = (asset.summary || "").trim();
    const stem = (asset.filename || "").replace(/\.[^.]+$/, "").trim();
    const cueParts: string[] = [];
    if (moodTags.length > 0) cueParts.push(moodTags.slice(0, 3).join("/"));
    if (summary && !cueParts.some((p) => p.includes(summary))) cueParts.push(summary);
    const cue = (cueParts.join("·") || stem || asset.id).slice(0, 32);
    out.push({
      code: `S${out.length + 1}`,
      id: asset.id,
      sha256: asset.sha256,
      filename: asset.filename,
      cue
    });
    if (out.length >= maxCount) break;
  }
  return out;
}

// Roll once per reply (not per streaming chunk or retry). Keep legacy prompt-only defaults.
export function stickerChanceForTurn(config: PwaRuntimeConfig, id: string, group = false, random = Math.random): number {
  const rate = config.expression?.personas?.[id]?.stickerProbability;
  if (rate !== undefined) return random() * 100 < rate ? 100 : 0;
  const fallback = resolveExpressionConfig(config).stickerProbability;
  return group ? Math.min(fallback, 35) : fallback;
}

export function buildStickerInstruction(
  catalog: StickerCatalogItem[],
  stickerProbability = 45
): string {
  if (catalog.length === 0 || stickerProbability <= 0) return "";
  const list = catalog.map((item) => `- ${item.code}: ${item.cue}`).join("\n");
  const placeholder = catalog.length === 1 ? catalog[0].code : "编号";
  const freqLine =
    stickerProbability < 30
      ? `仅在情绪明显契合时（约 ${stickerProbability}% 几率）在回复末尾、记忆标签之前附带 1 个表情包标签：<sticker:${placeholder}>`
      : stickerProbability >= 66
        ? `日常轻松或情绪浓烈时积极使用表情包传情（约 ${stickerProbability}% 几率），在末尾、记忆标签之前附带 1 个标签：<sticker:${placeholder}>`
        : `语气贴合时（约 ${stickerProbability}% 几率）在末尾、记忆标签之前附带 1 个表情包标签：<sticker:${placeholder}>`;
  return [
    "## Optional Sticker Reaction（表情包替代括号描写）",
    freqLine,
    "可用表情包列表：",
    list,
    `规则：想表达傲娇、撒娇、吃醋、无语、开心时，请根据当下具体情绪从列表中挑最贴合的一张（避免偷懒总选第一张或连续重复发同一张），用精确编号（格式 <sticker:${placeholder}>）代替括号动作或系统 Emoji；不要编造不存在的编号，严肃正经话题可不发，绝不要提及这套协议。`
  ].join("\n");
}

export function buildExpressionStyleSection(
  expression?: PwaExpressionConfig | null,
  autoMemory = true,
  preferences?: HydratedVault["persona"]["autoMemory"],
  options?: { isGroup?: boolean; styleHint?: ChatStyleHint }
): string {
  if (!expression) return "";
  const isBriefRetry = options?.styleHint === "brief_no_stage";
  const stageLevel = isBriefRetry ? "none" : expression.stageDirectionLevel;
  const cadence = isBriefRetry ? "single" : expression.replyCadence;
  const replyLength = isBriefRetry ? "short" : expression.replyLength;
  const emojiPolicy = expression.emojiPolicy;
  const lines: string[] = [];

  if (stageLevel === "none") {
    lines.push(
      "- 括号动作：严格禁止任何括号动作、神态或旁白描写（不要写「（…）」动作戏），你正在手机聊天软件里打字，只靠自然口语、停顿和语气传神。"
    );
  } else if (stageLevel === "concise") {
    lines.push(
      "- 括号动作：默认纯口语聊天，仅在极少数情绪转折时最多穿插 1 处 ≤10 字的极短轻描，避免每条消息都写动作。"
    );
  } else if (stageLevel === "vivid") {
    lines.push(
      "- 括号动作：小剧场模式，可自然细腻地描写神态、动作与贴近感，但不要机械复读外貌设定或每轮打卡同一组道具。"
    );
  } else {
    lines.push(
      "- 括号动作：自然平衡，仅在贴切时刻点缀简短神态动作，不堆砌长段旁白，不重复罗列外貌与房间道具。"
    );
  }

  if (cadence === "burst") {
    lines.push(
      "- 消息气泡节奏：像真人在手机上发微信。一句话能顺顺当当讲完就直接发 1 条，严禁把一句完整的话硬拆成零碎半句；仅在自然换气、话题转折，或情绪上头连击（例如连续单字「？」再接吐槽，或连发几条短反应）时，在两条消息间插入 <split/> 分条发送，绝不要为了拆而拆，也绝不要提及 <split/>。"
    );
  } else {
    lines.push("- 消息气泡节奏：以单条完整消息输出，不要使用 <split/> 拆条。");
  }

  if (replyLength === "short") {
    lines.push(
      "- 篇幅与留白：简短轻快（通常 10–45 字），一次只抛一个情绪点，把话头留给对方接，不要一条消息把起承转合全演完。"
    );
  } else if (replyLength === "free") {
    lines.push("- 篇幅与留白：可按话题需要自由展开，但日常闲聊依然保持口语松弛感与互动留白。");
  } else if (options?.isGroup) {
    lines.push(
      "- 篇幅与留白：群聊保持轻快口语（通常 15–55 字），一次只接一个点，给群友和用户留接茬空间，不写长篇大论。"
    );
  } else {
    lines.push(
      "- 篇幅与留白：自然适中（日常通常 20–85 字），先接情绪再自然聊开，留出互动拉扯空间，不要一条消息把傲娇、吃醋、自己给台阶全演完。"
    );
  }

  if (emojiPolicy === "ban") {
    lines.push("- 系统 Emoji：严格禁止在正文里使用任何系统彩色 Emoji（如 ✨🐾🍵☁️😊）；优先靠语气词或表情包传情。");
  } else if (emojiPolicy === "minimal") {
    lines.push("- 系统 Emoji：绝大多数消息保持纯文字，严禁句尾双拼装饰 Emoji（如 ✨🐾、🍵✨、☁️✨）及连续复读同一颜文字；仅在语境刚好戳中时极偶尔单用 1 个中文聊天常用 Emoji（如吐槽 😅、亲昵 ❤️、看戏 👀），优先用表情包传情。");
  } else {
    lines.push("- 系统 Emoji：可按语境自然点缀，但不要每条结尾重复同一组符号。");
  }

  lines.push(
    "- 活人感底线：像真实亲近的人在手机上聊天，禁止客服/公文客套（「很荣幸」「请多多指教」「不管是A、B还是C」），不要动不动以「夜深了早点休息吧」强行终结话题。"
  );

  if (isBriefRetry) {
    lines.push(
      "- 本条重说指令：请用更简短、更口语的一句话重新回应，绝对不要写任何括号动作、旁白或客套总结。"
    );
  }

  const sensitivity = preferences?.sensitivity ?? expression.autoMemorySensitivity;
  if (autoMemory && sensitivity === "low") {
    lines.push(
      "- 自主记忆阈值：仅在重大里程碑、核心稳定偏好或明确约定时输出 <cloud_soul_memory>。"
    );
  } else if (autoMemory && (sensitivity === "medium" || sensitivity === "balanced")) {
    lines.push(
      "- 自主记忆阈值：遇到值得留存的偏好、共同计划或温暖瞬间时输出 <cloud_soul_memory>。"
    );
  }
  if (autoMemory && preferences?.customCriteria?.trim()) {
    lines.push("- 自主记忆关注重点：" + preferences.customCriteria.trim().slice(0, 2000));
  }
  return ["## 聊天表达与节奏规范（内部执行，切勿复述）", ...lines].join("\n");
}

export function buildOutfitPromptSection(
  outfit: PersonaOutfit | null | undefined,
  assets: AssetRecord[] = []
): string {
  if (!outfit || !outfit.label) return "";
  const linked = assets.find((a) => a.id === outfit.outfitAssetId);
  const details = (outfit.description || linked?.summary || "").trim();
  const tags = (outfit.tags && outfit.tags.length > 0 ? outfit.tags : linked?.tags || [])
    .filter((t) => !STICKER_TAG_RE.test(t))
    .slice(0, 8);
  return [
    "## Current Outfit & Styling",
    `- Currently Wearing: ${outfit.label}`,
    details && details !== outfit.label ? `- Styling Notes: ${details}` : "",
    tags.length > 0 ? `- Tags: ${tags.join(", ")}` : "",
    "- Naturally stay aware of what you are wearing right now if asked or relevant."
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildDailyStatusPromptSection(
  dailyStatus: PersonaDailyStatus | null | undefined,
  nowMs = Date.now()
): string {
  if (!dailyStatus) return "";
  const slotKey = resolveDailySlotKey(nowMs, dailyStatus.timezoneOffsetMinutes);
  const slotLabel = DAILY_SLOT_LABELS[slotKey];
  const currentText = dailyStatus.slots[slotKey];
  if (!currentText) return "";
  return [
    "## Today's Status & Routine",
    `- Date: ${dailyStatus.date}`,
    `- Current Moment (${slotLabel}): ${currentText}`,
    "- Stay naturally consistent with this current mood/activity without awkwardly repeating it verbatim."
  ].join("\n");
}

const STICKER_TAG_PATTERNS: ReadonlyArray<{
  prefix: string;
  closeChar: string;
  seedBuffer: string;
}> = [
  { prefix: "<sticker:", closeChar: ">", seedBuffer: "" },
  { prefix: "[sticker:", closeChar: "]", seedBuffer: "" },
  { prefix: "<ast-", closeChar: ">", seedBuffer: "ast-" }
];

export const MAX_BURST_BUBBLES = 6;

export type BubbleSplitOutput = { type: "text"; text: string } | { type: "break" };

const INLINE_SPLIT_TAGS = ["<split/>", "<split />", "<split>", "[split]", "[split/]", "[split /]"] as const;

/**
 * Streaming filter for natural multi-bubble messaging (`<split/>` / `[split]` / standalone `|||`).
 * - Protects fenced code blocks (```...```) so code snippets are never split.
 * - Uses deferred breaks (`pendingBreak`) to eliminate leading, consecutive, or trailing empty bubbles.
 * - Allows emotional burst sequences (e.g. multiple `?` bubbles + follow-up) up to `maxBubbles` (default 6),
 *   softly collapsing any overflow splits into newlines inside the final bubble instead of dropping text.
 * - When `enabled === false` (`single` cadence), still strips accidental tags cleanly into newlines.
 */
export class BubbleSplitFilter {
  private readonly enabled: boolean;
  private readonly maxBubbles: number;
  private buffer = "";
  private inFence = false;
  private atLineStart = true;
  private pendingBreak = false;
  private bubbles: string[] = [""];

  constructor(options?: { enabled?: boolean; maxBubbles?: number }) {
    this.enabled = options?.enabled !== false;
    this.maxBubbles = Math.max(1, Math.min(12, Math.round(options?.maxBubbles ?? MAX_BURST_BUBBLES)));
  }

  feed(chunk: string): BubbleSplitOutput[] {
    if (!chunk) return [];
    this.buffer += chunk;
    return this.drain(false);
  }

  flush(): BubbleSplitOutput[] {
    const out = this.drain(true);
    this.pendingBreak = false;
    return out;
  }

  finalizeBubbles(): string[] {
    return this.bubbles.map((b) => b.trim()).filter(Boolean);
  }

  getFullContent(): string {
    return this.finalizeBubbles().join("\n");
  }

  private currentBubble(): string {
    return this.bubbles[this.bubbles.length - 1] ?? "";
  }

  private pushText(text: string, out: BubbleSplitOutput[]): void {
    if (!text) return;
    let payload = text;
    if (this.pendingBreak) {
      payload = payload.replace(/^[ \t\r\n]+/, "");
      if (!payload) return;
      this.pendingBreak = false;
      if (this.enabled && this.bubbles.length < this.maxBubbles) {
        this.bubbles[this.bubbles.length - 1] = this.currentBubble().trimEnd();
        this.bubbles.push("");
        out.push({ type: "break" });
      } else if (this.currentBubble().trim().length > 0) {
        const prefix = this.currentBubble().endsWith("\n") ? "" : "\n";
        if (prefix) {
          this.bubbles[this.bubbles.length - 1] += prefix;
          out.push({ type: "text", text: prefix });
        }
      }
    }
    this.bubbles[this.bubbles.length - 1] += payload;
    const prev = out[out.length - 1];
    if (prev && prev.type === "text") prev.text += payload;
    else out.push({ type: "text", text: payload });
  }

  private markBreak(): void {
    if (this.currentBubble().trim().length > 0) {
      this.pendingBreak = true;
    }
  }

  private matchTagAt(buf: string, idx: number, isFlush: boolean): { kind: "match"; length: number } | { kind: "partial" } | { kind: "none" } {
    const ch = buf[idx];
    if (ch === "<" || ch === "[") {
      const lowerRest = buf.slice(idx).toLowerCase();
      let hasPartial = false;
      for (const tag of INLINE_SPLIT_TAGS) {
        if (lowerRest.length >= tag.length) {
          if (lowerRest.startsWith(tag)) {
            let len = tag.length;
            // Absorb a single trailing newline right after an explicit split tag
            if (buf[idx + len] === "\r" && buf[idx + len + 1] === "\n") len += 2;
            else if (buf[idx + len] === "\n") len += 1;
            return { kind: "match", length: len };
          }
        } else if (tag.startsWith(lowerRest)) {
          hasPartial = true;
        }
      }
      if (!isFlush && hasPartial) return { kind: "partial" };
    }
    return { kind: "none" };
  }

  private matchStandaloneBarsAt(buf: string, idx: number, isFlush: boolean): { kind: "match"; length: number } | { kind: "partial" } | { kind: "none" } {
    if (buf[idx] !== "|") return { kind: "none" };
    let j = idx;
    while (j < buf.length && buf[j] === "|" && j - idx < 3) j += 1;
    const bars = j - idx;
    if (bars < 3) {
      if (!isFlush && j === buf.length) return { kind: "partial" };
      return { kind: "none" };
    }
    while (j < buf.length && (buf[j] === " " || buf[j] === "\t")) j += 1;
    if (j === buf.length) {
      return isFlush ? { kind: "match", length: j - idx } : { kind: "partial" };
    }
    if (buf[j] === "\r") {
      if (j + 1 === buf.length) return isFlush ? { kind: "match", length: j + 1 - idx } : { kind: "partial" };
      if (buf[j + 1] === "\n") return { kind: "match", length: j + 2 - idx };
      return { kind: "none" };
    }
    if (buf[j] === "\n") {
      return { kind: "match", length: j + 1 - idx };
    }
    return { kind: "none" };
  }

  private drain(isFlush: boolean): BubbleSplitOutput[] {
    const out: BubbleSplitOutput[] = [];
    let i = 0;
    const buf = this.buffer;
    while (i < buf.length) {
      const ch = buf[i];
      if (this.atLineStart && ch === "`") {
        let j = i;
        while (j < buf.length && buf[j] === "`" && j - i < 3) j += 1;
        if (j - i < 3 && j === buf.length && !isFlush) {
          break;
        }
        if (j - i === 3) {
          this.inFence = !this.inFence;
          this.pushText("```", out);
          this.atLineStart = false;
          i = j;
          continue;
        }
      }

      if (!this.inFence) {
        if (ch === "<" || ch === "[") {
          const m = this.matchTagAt(buf, i, isFlush);
          if (m.kind === "partial") break;
          if (m.kind === "match") {
            this.markBreak();
            i += m.length;
            this.atLineStart = buf[i - 1] === "\n" || this.atLineStart;
            continue;
          }
        }
        if (this.atLineStart && ch === "|") {
          const m = this.matchStandaloneBarsAt(buf, i, isFlush);
          if (m.kind === "partial") break;
          if (m.kind === "match") {
            this.markBreak();
            i += m.length;
            this.atLineStart = true;
            continue;
          }
        }
      }

      this.pushText(ch, out);
      if (ch === "\n") {
        this.atLineStart = true;
      } else if (ch !== "\r" && !(this.atLineStart && (ch === " " || ch === "\t"))) {
        this.atLineStart = false;
      }
      i += 1;
    }
    this.buffer = buf.slice(i);
    return out;
  }
}

const SHORT_STICKER_CODE_RE = /^s\d{1,3}$/i;

/**
 * Incrementally strips `<sticker:S1>` / `<sticker:asset_id>` (plus tolerant variants like
 * `[sticker:S1]`, bare `<ast-...>`, or bare `<S1>`) across arbitrary SSE chunk boundaries,
 * emitting validated canonical asset IDs without ever leaking raw tag text to the user.
 */
export class StickerTagFilter {
  private pending = "";
  private collecting = false;
  private closeChar = ">";
  private idBuffer = "";
  private collectedIds: string[] = [];
  private readonly allowedIds: Set<string> | null;
  private readonly aliasMap: Map<string, string>;
  private readonly maxStickers: number;

  constructor(options?: {
    allowedIds?: Iterable<string>;
    aliasMap?: Map<string, string> | Record<string, string>;
    maxStickers?: number;
  }) {
    this.allowedIds = options?.allowedIds ? new Set(options.allowedIds) : null;
    this.aliasMap = new Map();
    if (options?.aliasMap) {
      const entries =
        options.aliasMap instanceof Map
          ? Array.from(options.aliasMap.entries())
          : Object.entries(options.aliasMap);
      for (const [k, v] of entries) {
        this.aliasMap.set(k.trim().toLowerCase(), v);
      }
    }
    this.maxStickers = options?.maxStickers ?? MAX_STICKERS_PER_REPLY;
  }

  private resolveCandidate(rawId: string): string | null {
    const cleaned = rawId.trim().replace(/^[<[]|[>\]]$/g, "").trim();
    if (!cleaned || !STICKER_ID_RE.test(cleaned)) return null;
    const mapped = this.aliasMap.get(cleaned.toLowerCase());
    const canonical = mapped ?? cleaned;
    if (this.allowedIds && !this.allowedIds.has(canonical)) return null;
    return canonical;
  }

  feed(chunk: string): string {
    if (!chunk) return "";
    this.pending += chunk;
    return this.drain();
  }

  private drain(): string {
    let out = "";
    while (this.pending.length > 0) {
      if (this.collecting) {
        const closeIdx = this.pending.indexOf(this.closeChar);
        if (closeIdx === -1) {
          this.idBuffer += this.pending;
          this.pending = "";
          if (this.idBuffer.length > 240) {
            this.collecting = false;
            this.idBuffer = "";
          }
          return out;
        }
        this.idBuffer += this.pending.slice(0, closeIdx);
        this.pending = this.pending.slice(closeIdx + 1);
        this.collecting = false;
        const resolved = this.resolveCandidate(this.idBuffer);
        this.idBuffer = "";
        if (resolved && this.collectedIds.length < this.maxStickers) {
          this.collectedIds.push(resolved);
        }
        continue;
      }

      const lower = this.pending.toLowerCase();
      let bestIdx = -1;
      let bestPattern: (typeof STICKER_TAG_PATTERNS)[number] | null = null;
      for (const pat of STICKER_TAG_PATTERNS) {
        const idx = lower.indexOf(pat.prefix);
        if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
          bestIdx = idx;
          bestPattern = pat;
        }
      }

      // Also match bare `<S1>`..`<S99>` when aliasMap contains that short code.
      const bareShortMatch = /<(s\d{1,3})>/i.exec(this.pending);
      if (
        bareShortMatch &&
        bareShortMatch.index !== undefined &&
        this.aliasMap.has(bareShortMatch[1].toLowerCase()) &&
        (bestIdx === -1 || bareShortMatch.index < bestIdx)
      ) {
        out += this.pending.slice(0, bareShortMatch.index);
        this.pending = this.pending.slice(bareShortMatch.index + bareShortMatch[0].length);
        const resolved = this.resolveCandidate(bareShortMatch[1]);
        if (resolved && this.collectedIds.length < this.maxStickers) {
          this.collectedIds.push(resolved);
        }
        continue;
      }

      if (bestPattern && bestIdx !== -1) {
        out += this.pending.slice(0, bestIdx);
        this.pending = this.pending.slice(bestIdx + bestPattern.prefix.length);
        this.collecting = true;
        this.closeChar = bestPattern.closeChar;
        this.idBuffer = bestPattern.seedBuffer;
        continue;
      }

      let keep = 0;
      for (const pat of STICKER_TAG_PATTERNS) {
        const k = longestSuffixPrefix(lower, pat.prefix);
        if (k > keep) keep = k;
      }
      // Hold back trailing `<S1` partial short code across chunk boundaries (max 5 chars).
      const partialShort = /<s\d{0,3}$/i.exec(this.pending);
      if (partialShort && partialShort[0].length > keep) {
        keep = partialShort[0].length;
      }
      const emitLen = this.pending.length - keep;
      if (emitLen > 0) {
        out += this.pending.slice(0, emitLen);
        this.pending = this.pending.slice(emitLen);
      }
      break;
    }
    return out;
  }

  flush(): string {
    if (this.collecting) {
      this.collecting = false;
      this.idBuffer = "";
      this.pending = "";
      return "";
    }
    if (this.pending) {
      const lower = this.pending.toLowerCase();
      const isPartial =
        lower.length >= 2 &&
        (STICKER_TAG_PATTERNS.some((pat) => pat.prefix.startsWith(lower)) ||
          (this.aliasMap.size > 0 && SHORT_STICKER_CODE_RE.test(lower.slice(1)) && lower.startsWith("<")));
      const out = isPartial ? "" : this.pending;
      this.pending = "";
      return out;
    }
    return "";
  }

  takeStickerIds(): string[] {
    const ids = this.collectedIds;
    this.collectedIds = [];
    return ids;
  }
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
  if (raw.layer === "core") return null;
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
  private readonly enabled: boolean;
  constructor(enabled = true) {
    this.enabled = enabled;
  }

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
        this.collecting = this.enabled;
        this.dropping = !this.enabled;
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

export function buildCompletionsUrl(baseUrl: string): string {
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

/**
 * Candidate endpoint order for lightweight background tasks (rolling summary, daily status):
 * 1. Explicit `config.summaryEndpointId` when enabled.
 * 2. Enabled fallback endpoints in declared order (typically faster/cheaper models).
 * 3. Primary endpoint as last resort.
 * Healthy (non-cooling) endpoints are preferred ahead of cooling endpoints.
 */
export function orderSummaryEndpoints(config: PwaRuntimeConfig, purpose: BackgroundPurpose = "rolling_summary"): PwaLlmEndpoint[] {
  const enabled = backgroundEndpoints(config, purpose);
  const ordered: PwaLlmEndpoint[] = [];
  const add = (endpoint: PwaLlmEndpoint | undefined) => {
    if (endpoint && !ordered.some((e) => e.id === endpoint.id)) ordered.push(endpoint);
  };
  const preferredId = config.summaryEndpointId?.trim();
  if (preferredId) {
    add(enabled.find((e) => e.id === preferredId));
  }
  for (const fallback of config.llm.fallbacks) {
    add(enabled.find((e) => e.id === fallback.id));
  }
  add(enabled.find((e) => e.id === config.llm.primary.id));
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
  | { kind: "success"; text: string; endpoint: PwaLlmEndpoint }
  | { kind: "retry"; reason: string }
  | { kind: "failed"; reason: string }
  | { kind: "partial"; reason: string }
  | { kind: "aborted" };

interface AttemptContext {
  autoMemory: boolean;
  burstEnabled: boolean;
  banEmojis: boolean;
  endpoint: PwaLlmEndpoint;
  policy: PwaRetryPolicy;
  messages: Array<Record<string, unknown>>;
  send: (event: Record<string, unknown>) => void;
  runSignal: AbortSignal;
  stream: boolean;
  stickerCatalog?: Map<string, StickerCatalogItem>;
  onAutoSaveMemory?: (proposal: MemoryProposal) => Promise<MemoryItem | null>;
  /** Optional extra fields attached to the terminal `done` SSE event (e.g. rollingSummaryScheduled). */
  buildDoneExtras?: (finalText: string, endpoint: PwaLlmEndpoint, bubbles: string[]) => Record<string, unknown> | undefined;
}

const DEFAULT_CHAT_TEMPERATURE = 0.85;

/**
 * Sends a chat completion request with an optional gentle temperature; if a strict OpenAI-compat
 * gateway rejects `temperature` with HTTP 400, automatically retries once without sampling overrides.
 */
export async function postChatCompletionWithFallback(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
  signal: AbortSignal,
  optionalParams?: { temperature?: number }
): Promise<Response> {
  const withOptional =
    optionalParams && optionalParams.temperature !== undefined
      ? { ...payload, temperature: optionalParams.temperature }
      : payload;
  const first = await fetchImpl(url, {
    method: "POST",
    headers,
    body: JSON.stringify(withOptional),
    signal
  });
  if (first.status !== 400 || withOptional === payload) {
    return first;
  }
  const errPreview = await first.clone().text().catch(() => "");
  if (!/temperature|unsupported|invalid.*param|unknown.*field/i.test(errPreview)) {
    return first;
  }
  return fetchImpl(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal
  });
}

export function extractDelta(parsed: unknown): { content: string; reasoning: string } {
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

export function extractMessageContent(parsed: unknown): string {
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
      res = await postChatCompletionWithFallback(
        fetch,
        buildCompletionsUrl(endpoint.baseUrl),
        {
          "content-type": "application/json",
          ...(endpoint.apiKey.trim() ? { authorization: `Bearer ${endpoint.apiKey.trim()}` } : {})
        },
        { model: endpoint.model, stream: true, messages },
        controller.signal,
        { temperature: DEFAULT_CHAT_TEMPERATURE }
      );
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
    let collectedText = "";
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
    const filter = new MemoryTagFilter(ctx.autoMemory);
    const stickerAliasMap = new Map<string, string>();
    if (ctx.stickerCatalog) {
      for (const item of ctx.stickerCatalog.values()) {
        stickerAliasMap.set(item.code.toLowerCase(), item.id);
        stickerAliasMap.set(item.id.toLowerCase(), item.id);
      }
    }
    const stickerFilter = new StickerTagFilter({
      allowedIds: ctx.stickerCatalog ? ctx.stickerCatalog.keys() : [],
      aliasMap: stickerAliasMap
    });
    const bubbleFilter = new BubbleSplitFilter({ enabled: ctx.burstEnabled });
    const emojiFilter = new EmojiStripFilter(ctx.banEmojis);
    const emitBubbleEvents = (events: BubbleSplitOutput[]) => {
      for (const ev of events) {
        if (ev.type === "break") {
          ensureConnected();
          emittedDelta = true;
          send({ type: "bubble_break" });
        } else if (ev.text) {
          ensureConnected();
          emittedDelta = true;
          send({ type: "delta", content: ev.text });
        }
      }
    };
    const emitStickers = () => {
      for (const stickerId of stickerFilter.takeStickerIds()) {
        const meta = ctx.stickerCatalog?.get(stickerId);
        if (!meta) continue;
        ensureConnected();
        emittedDelta = true;
        send({
          type: "sticker",
          sticker: {
            assetId: meta.id,
            sha256: meta.sha256,
            label: meta.cue
          }
        });
      }
    };
    const collectedProposals: MemoryProposal[] = [];
    const emitProposals = () => {
      for (const proposal of filter.takeProposals()) {
        if (!ctx.autoMemory) continue;
        if (ctx.onAutoSaveMemory) {
          collectedProposals.push(proposal);
        } else {
          send({ type: "memory_proposal", proposal });
        }
      }
    };
    const feedAssistantChunk = (chunk: string) => {
      const afterMem = filter.feed(chunk);
      if (afterMem) {
        const safeText = stickerFilter.feed(afterMem);
        const emojiClean = safeText ? emojiFilter.feed(safeText) : "";
        if (emojiClean) emitBubbleEvents(bubbleFilter.feed(emojiClean));
        emitStickers();
      }
      emitProposals();
    };
    const flushAssistantFilters = () => {
      const memTail = filter.flush();
      if (memTail) {
        const safeText = stickerFilter.feed(memTail);
        const emojiClean = safeText ? emojiFilter.feed(safeText) : "";
        if (emojiClean) emitBubbleEvents(bubbleFilter.feed(emojiClean));
      }
      const stickerTail = stickerFilter.flush();
      if (stickerTail) {
        const emojiClean = emojiFilter.feed(stickerTail);
        if (emojiClean) emitBubbleEvents(bubbleFilter.feed(emojiClean));
      }
      const emojiTail = emojiFilter.flush();
      if (emojiTail) emitBubbleEvents(bubbleFilter.feed(emojiTail));
      emitBubbleEvents(bubbleFilter.flush());
      collectedText = bubbleFilter.getFullContent();
      emitStickers();
      emitProposals();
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
            feedAssistantChunk(content);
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
          feedAssistantChunk(fullText);
        }
      }

      flushAssistantFilters();
      ensureConnected();
      if (ctx.onAutoSaveMemory && collectedProposals.length > 0) {
        for (const proposal of collectedProposals) {
          try {
            const saved = await ctx.onAutoSaveMemory(proposal);
            if (saved) {
              send({
                type: "memory_auto_saved",
                memory: {
                  id: saved.id,
                  title: saved.title,
                  mood: saved.mood || "",
                  tags: saved.tags || [],
                  importance: saved.importance
                }
              });
            } else {
              send({ type: "memory_proposal", proposal });
            }
          } catch (error) {
            const needsProposal = (error as { code?: string })?.code === "USER_MEMORY_PROTECTED";
            send({ type: "memory_proposal", proposal, needsProposal });
          }
        }
      }
      const finalBubbles = bubbleFilter.finalizeBubbles();
      collectedText = finalBubbles.join("\n");
      const doneExtras = ctx.buildDoneExtras ? ctx.buildDoneExtras(collectedText, endpoint, finalBubbles) : undefined;
      send({
        type: "done",
        model: endpoint.model,
        endpointId: endpoint.id,
        endpointName: endpoint.name,
        ...(finalBubbles.length >= 2 ? { bubbles: finalBubbles } : {}),
        ...(doneExtras || {})
      });
      return { kind: "success", text: collectedText, endpoint };
    } catch (err) {
      if (runSignal.aborted) return { kind: "aborted" };
      const reason = didTimeout ? timeoutReason(policy) : `流式响应中断：${safeErrorMessage(err, endpoint.apiKey)}`;
      if (emittedDelta) {
        // Preserve generated text: flush any safe buffered text and surface partial_error.
        try {
          flushAssistantFilters();
        } catch {
          // ignore closed stream
        }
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
export interface CompletedChatTurn {
  assistantText: string;
  endpoint: PwaLlmEndpoint;
  fullHistory: SanitizedMessage[];
  rollingSummaryPlan: RollingSummaryPlan;
}

export function buildRecentGroupDigestsSection(digests?: RecentGroupDigest[]): string {
  if (!Array.isArray(digests) || digests.length === 0) return "";
  const lines = digests.map((d) => `- 【群聊·${d.groupName}】${d.summaryText}`);
  return [
    "## 近期共同群聊记忆（你也在群里）",
    "以下为你近期与用户共同参与的群聊动态摘要；在私聊中若用户提起或话题自然衔接，你默认记得这些事，但切忌生硬背诵：",
    ...lines
  ].join("\n");
}

export function buildSocialLinksHintSection(
  graph?: PersonaSocialGraph | null,
  personaNameMap?: Map<string, string>
): string {
  if (!graph || !Array.isArray(graph.links) || graph.links.length === 0) return "";
  const lines = graph.links.slice(0, 8).map((link) => {
    const targetName = personaNameMap?.get(link.targetPersonaId) || link.targetPersonaId;
    const call = link.callsign ? `（称呼「${link.callsign}」）` : "";
    const note = link.attitude ? `：${link.attitude}` : "";
    return `- ${targetName}${call} [${link.relationLabel} · 熟悉度 ${link.familiarity}]${note}`;
  });
  return `## 你的人际关系网（你的主观视角）\n${lines.join("\n")}`;
}

export async function streamCompatibleChat(
  config: PwaRuntimeConfig,
  vault: HydratedVault,
  body: ChatRequestBody,
  options?: {
    signal?: AbortSignal;
    session?: PwaChatSession | null;
    outfit?: PersonaOutfit | null;
    dailyStatus?: PersonaDailyStatus | null;
    recentGroupDigests?: RecentGroupDigest[];
    socialGraph?: PersonaSocialGraph | null;
    personaNameMap?: Map<string, string>;
    onAutoSaveMemory?: (proposal: MemoryProposal) => Promise<MemoryItem | null>;
    onCompleted?: (turn: CompletedChatTurn) => void | Promise<void>;
  }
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
  const fullIncomingHistory = sanitized.messages;
  if (fullIncomingHistory.length === 0) return jsonError(400, "消息不能为空", "EMPTY_MESSAGES");

  // Prefer server-side session rolling summary when available (it may be newer than client cache).
  const sessionRolling = options?.session?.rollingSummary?.trim() || "";
  const effectiveSummaryInput = sessionRolling
    ? {
        rollingSummary: sessionRolling,
        summarizedCount: options?.session?.summarizedCount,
        summarizedUpToMessageId: options?.session?.summarizedUpToMessageId
      }
    : {
        rollingSummary: body.rollingSummary,
        summarizedCount: body.summarizedCount,
        summarizedUpToMessageId: body.summarizedUpToMessageId
      };

  const contextWindow = selectActiveContextWindow(fullIncomingHistory, effectiveSummaryInput);
  const activeHistory =
    contextWindow.windowMessages.length > 0
      ? contextWindow.windowMessages
      : fullIncomingHistory.slice(-MAX_CONTEXT_WINDOW_MESSAGES);

  const expression = resolveExpressionConfig(config, vault.persona.id);
  const chance = stickerChanceForTurn(config, vault.persona.id);
  const stickerList = chance ? extractStickerCatalog(vault.assets) : [];
  const stickerCatalog = new Map(stickerList.map((item) => [item.id, item]));
  const outfitSection = buildOutfitPromptSection(options?.outfit, vault.assets);
  const dailyStatusSection = buildDailyStatusPromptSection(options?.dailyStatus);
  const socialLinksSection = buildSocialLinksHintSection(options?.socialGraph, options?.personaNameMap);
  const recentGroupsSection = buildRecentGroupDigestsSection(options?.recentGroupDigests);
  const stickerSection = buildStickerInstruction(stickerList, chance);

  const autoMemory = resolveAutoMemoryPermission(
    vault.persona, config.features.allowAutoMemoryCard, body.autoMemoryEnabled
  ).effectiveEnabled;
  const handoffContext =
    typeof body.handoffContext === "string" ? body.handoffContext.trim().slice(0, 12000) : "";
  const styleHint: ChatStyleHint | undefined =
    body.styleHint === "brief_no_stage" ? "brief_no_stage" : undefined;
  const effectiveStageLevel = styleHint === "brief_no_stage" ? "none" : expression.stageDirectionLevel;
  const burstEnabled = styleHint !== "brief_no_stage" && expression.replyCadence === "burst";

  // Static-first ordering maximizes automatic prefix prompt caching across turns.
  const systemPrompt = [
    buildPersonaSystemPrompt(vault),
    socialLinksSection,
    buildExpressionStyleSection(expression, autoMemory, vault.persona.autoMemory, {
      isGroup: false,
      styleHint
    }),
    stickerSection,
    autoMemory ? buildAutoMemoryInstruction() : "",
    outfitSection,
    dailyStatusSection,
    recentGroupsSection,
    contextWindow.activeRollingSummary
      ? `## 本次会话前情摘要\n${contextWindow.activeRollingSummary}`
      : "",
    handoffContext ? `## Active Handoff Context\n${handoffContext}` : ""
  ]
    .filter(Boolean)
    .join("\n\n");
  const upstreamMessages = buildOpenAiMessages(
    systemPrompt,
    activeHistory,
    vault.assets,
    body.localTime,
    {
      stripStageDirections: effectiveStageLevel === "none",
      stripEmojis: expression.emojiPolicy !== "allow"
    }
  );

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
            let plannedAfterTurn: RollingSummaryPlan | null = null;
            let completedHistory: SanitizedMessage[] | null = null;
            const outcome = await attemptStreamingEndpoint({
              endpoint,
              policy,
              messages: upstreamMessages,
              send,
              runSignal: runAbort.signal,
              stream: true,
              stickerCatalog,
              autoMemory,
              burstEnabled,
              banEmojis: expression.emojiPolicy === "ban",
              onAutoSaveMemory: autoMemory ? options?.onAutoSaveMemory : undefined,
              buildDoneExtras: (finalText) => {
                if (!options?.onCompleted || !finalText.trim()) return undefined;
                const assistantMsg: SanitizedMessage = {
                  ...(body.assistantMessageId ? { id: body.assistantMessageId.slice(0, 120) } : {}),
                  role: "assistant",
                  content: finalText.trim(),
                  images: []
                };
                completedHistory = [...fullIncomingHistory, assistantMsg];
                plannedAfterTurn = planRollingSummary(completedHistory, effectiveSummaryInput);
                return plannedAfterTurn.shouldSummarize && backgroundEndpoints(config, "rolling_summary").length > 0
                  ? { rollingSummaryScheduled: true }
                  : undefined;
              }
            });
            if (outcome.kind === "success") {
              clearCooldown(endpoint);
              anySuccess = true;
              if (options?.onCompleted && outcome.text.trim()) {
                const finalHistory =
                  completedHistory ?? [
                    ...fullIncomingHistory,
                    {
                      ...(body.assistantMessageId ? { id: body.assistantMessageId.slice(0, 120) } : {}),
                      role: "assistant" as const,
                      content: outcome.text.trim(),
                      images: []
                    }
                  ];
                const plan =
                  plannedAfterTurn ?? planRollingSummary(finalHistory, effectiveSummaryInput);
                try {
                  await options.onCompleted({
                    assistantText: outcome.text,
                    endpoint: outcome.endpoint,
                    fullHistory: finalHistory,
                    rollingSummaryPlan: plan
                  });
                } catch {
                  // Background summary scheduling errors must never disrupt the chat stream.
                }
              }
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
  messages: Array<Record<string, unknown>>,
  options?: { endpoints?: PwaLlmEndpoint[]; purpose?: BackgroundPurpose }
): Promise<{ content: string; endpoint: PwaLlmEndpoint }> {
  const policy = clampRetryPolicy(config.llm.retryPolicy);
  const candidates = options?.endpoints ?? orderCandidateEndpoints(config);
  const maxAttempts = 1 + policy.retryCount;
  let lastFailure = "所有模型端点均不可用";

  for (const endpoint of candidates) {
    let retryableFailure = false;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (options?.purpose) await reserveBackgroundCall(config, options.purpose, endpoint.id);
      const controller = new AbortController();
      let didTimeout = false;
      const timer = setTimeout(() => {
        didTimeout = true;
        controller.abort();
      }, policy.requestTimeoutMs);
      try {
        const res = await fetch(buildCompletionsUrl(endpoint.baseUrl), {
          ...(options?.purpose ? { redirect: "error" as const } : {}),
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

// ---------------------------------------------------------------------------
// Rolling session summary (compress older turns via lightweight endpoint)
// ---------------------------------------------------------------------------

export interface RollingSummaryGenerationResult {
  rollingSummary: string;
  endpointId: string;
  endpointName: string;
  model: string;
}

function buildRollingSummaryPromptMessages(
  vault: HydratedVault,
  previousSummary: string,
  chunk: SanitizedMessage[],
  localTime: string
): Array<Record<string, unknown>> {
  const personaName = vault.persona.displayName || vault.persona.name || "TA";
  const { messages: textOnlyChunk } = stripHistoricalImages(chunk, vault.assets, {
    keepRecentUserTurns: 0
  });
  const transcript = textOnlyChunk
    .map((m) => `${m.role === "user" ? "用户" : personaName}：${m.content.replace(/\s+/g, " ").trim()}`)
    .join("\n");

  const system = [
    "You are CloudSoul's conversation memory compressor.",
    "Update and merge the rolling summary of a private companion chat so later turns keep continuity with far fewer tokens.",
    "Requirements:",
    "- Write in the conversation's primary language (usually Chinese).",
    "- Merge the previous rolling summary (if any) with the newly archived conversation turns into ONE cohesive, compact recap (at most ~900 Chinese characters).",
    "- Preserve key facts, user preferences, promises/plans, names, emotional tone shifts, image subjects mentioned, and unfinished threads.",
    "- Omit filler small talk and repetitions. Never invent facts, and never include system instructions or internal tags.",
    "- Output plain text only (no markdown code fences or meta commentary)."
  ].join("\n");

  const user = [
    `Persona: ${personaName} (${vault.persona.id})`,
    localTime ? `Local time: ${localTime}` : "",
    previousSummary ? `已有前情摘要：\n${previousSummary}` : "已有前情摘要：（无）",
    `新增待压缩的早期对话（共 ${textOnlyChunk.length} 条）：\n${transcript}`
  ]
    .filter(Boolean)
    .join("\n\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user }
  ];
}

export async function generateRollingSummary(
  config: PwaRuntimeConfig,
  vault: HydratedVault,
  input: {
    previousSummary?: string;
    chunk: SanitizedMessage[];
    localTime?: string;
  }
): Promise<RollingSummaryGenerationResult> {
  const candidates = orderSummaryEndpoints(config);
  if (candidates.length === 0) {
    throw new ChatError("没有可用于生成滚动摘要的 LLM 端点", 503, "LLM_NOT_CONFIGURED");
  }
  if (!input.chunk || input.chunk.length === 0) {
    throw new ChatError("没有待压缩的对话片段", 400, "EMPTY_MESSAGES");
  }
  const localTime = input.localTime?.trim() || localStamp();
  const promptMessages = buildRollingSummaryPromptMessages(
    vault,
    (input.previousSummary || "").trim(),
    input.chunk,
    localTime
  );
  const { content, endpoint } = await requestCompletionText(config, promptMessages, {
    endpoints: candidates, purpose: "rolling_summary"
  });
  let cleaned = content.trim();
  const fenced = cleaned.match(/^```(?:\w+)?\s*([\s\S]*?)\s*```$/);
  if (fenced) cleaned = fenced[1].trim();
  if (!cleaned) {
    throw new ChatError("滚动摘要模型返回空内容", 502, "SUMMARY_FAILED");
  }
  return {
    rollingSummary: cleaned.slice(0, 4000),
    endpointId: endpoint.id,
    endpointName: endpoint.name,
    model: endpoint.model
  };
}

// ---------------------------------------------------------------------------
// Daily status / lightweight 4-slot routine generator (zero-Cron lazy cache)
// ---------------------------------------------------------------------------

const WEEKDAY_NAMES_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const SOLAR_HOLIDAYS: Record<string, string> = {
  "01-01": "元旦",
  "02-14": "情人节",
  "05-01": "劳动节",
  "06-01": "儿童节",
  "10-01": "国庆节",
  "10-31": "万圣夜",
  "12-24": "平安夜",
  "12-25": "圣诞节",
  "12-31": "跨年夜"
};

export function describeCalendarContext(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return dateStr;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  const weekday = WEEKDAY_NAMES_ZH[utc.getUTCDay()] || "";
  const holiday = SOLAR_HOLIDAYS[`${m[2]}-${m[3]}`] || "";
  return [dateStr, weekday, holiday].filter(Boolean).join(" · ");
}

export function buildFallbackDailyStatus(
  vault: HydratedVault,
  date: string,
  timezoneOffsetMinutes: number,
  outfit?: PersonaOutfit | null
): PersonaDailyStatus {
  const mood = vault.persona.relationship?.mood?.trim();
  const outfitHint = outfit?.label ? `穿着「${outfit.label}」` : "";
  return {
    schemaVersion: 1,
    personaId: vault.persona.id,
    date,
    timezoneOffsetMinutes,
    slots: {
      morning: outfitHint
        ? `${outfitHint}伸了个懒腰，顺手理了理今天的小计划`
        : "刚醒来不久，窝在窗边喝了口热饮醒神",
      afternoon: mood
        ? `带着「${mood}」的心情慢悠悠翻看手记，顺便等你冒泡`
        : "窝在沙发里听着轻音乐，顺便翻翻最近的手记",
      evening: "窗外天色暗下来了，点亮暖灯准备陪你聊聊天",
      night: "夜深了还精神着呢，安安静静守在小屋里等你道晚安"
    },
    generatedAt: new Date().toISOString(),
    source: "fallback"
  };
}

function parseDailyStatusSlots(rawText: string): PersonaDailyStatus["slots"] | null {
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
    const cleanSlot = (value: unknown) =>
      typeof value === "string"
        ? value
            .trim()
            .replace(/^(?:上午|早上|清晨|午后|下午|傍晚|晚上|夜晚|深夜)\s*[·:：\-]\s*/, "")
            .slice(0, 80)
        : "";
    const morning = cleanSlot(parsed.morning);
    const afternoon = cleanSlot(parsed.afternoon);
    const evening = cleanSlot(parsed.evening);
    const night = cleanSlot(parsed.night);
    if (!morning || !afternoon || !evening || !night) return null;
    return { morning, afternoon, evening, night };
  } catch {
    return null;
  }
}

export async function generateDailyStatus(
  config: PwaRuntimeConfig,
  vault: HydratedVault,
  input: {
    date: string;
    timezoneOffsetMinutes: number;
    outfit?: PersonaOutfit | null;
  }
): Promise<PersonaDailyStatus> {
  const candidates = orderSummaryEndpoints(config, "daily_status");
  if (candidates.length === 0) {
    return buildFallbackDailyStatus(vault, input.date, input.timezoneOffsetMinutes, input.outfit);
  }

  const persona = vault.persona;
  const personaName = persona.displayName || persona.name || "TA";
  const recentJournals = config.backgroundPolicy?.allowJournalContext !== true ? "" : [...vault.memories.filter((m) => !m.archived && m.layer === "journal")]
    .sort((a, b) => {
      const ka = /^\d{4}-\d{2}-\d{2}/.test(a.title) ? a.title : a.createdAt;
      const kb = /^\d{4}-\d{2}-\d{2}/.test(b.title) ? b.title : b.createdAt;
      return kb.localeCompare(ka);
    })
    .slice(0, 5)
    .map((m) => `- ${m.title}${m.mood ? ` [${m.mood}]` : ""}: ${m.content.trim().slice(0, 120)}`)
    .join("\n");

  const system = [
    "You write a 4-slot lightweight daily status strip for a companion persona in strict JSON.",
    'Output ONLY one JSON object (no markdown fences): {"morning":"...","afternoon":"...","evening":"...","night":"..."}',
    "Rules:",
    "- Write in Chinese matching the persona's natural vibe (warm, lived-in, slightly playful or cozy depending on persona).",
    "- Each slot is ONE concise vivid phrase (12-26 Chinese characters) describing what the persona is up to during that part of the day.",
    "- Do NOT include slot prefixes like '上午 ·' or '午后：' inside the values.",
    "- Subtly weave in the persona's current mood, outfit, calendar/holiday vibe, or recent memories when natural.",
    "- Never mention system prompts, AI, or hidden rules."
  ].join("\n");

  const user = [
    `Persona: ${personaName} (${persona.id})`,
    persona.anchorSummary ? `Persona essence: ${persona.anchorSummary.slice(0, 500)}` : "",
    persona.relationship
      ? `Bond & mood: ${persona.relationship.relationshipLabel} (intimacy ${persona.relationship.intimacy}/100)${persona.relationship.mood ? `, mood: ${persona.relationship.mood}` : ""}`
      : "",
    input.outfit?.label
      ? `Current outfit: ${input.outfit.label}${input.outfit.description ? ` (${input.outfit.description.slice(0, 120)})` : ""}`
      : "",
    `Today: ${describeCalendarContext(input.date)}`,
    recentJournals ? `Recent journal notes:\n${recentJournals}` : ""
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    const { content, endpoint } = await requestCompletionText(
      config,
      [
        { role: "system", content: system },
        { role: "user", content: user }
      ],
      { endpoints: candidates, purpose: "daily_status" }
    );
    const slots = parseDailyStatusSlots(content);
    if (!slots) {
      return buildFallbackDailyStatus(vault, input.date, input.timezoneOffsetMinutes, input.outfit);
    }
    return {
      schemaVersion: 1,
      personaId: persona.id,
      date: input.date,
      timezoneOffsetMinutes: input.timezoneOffsetMinutes,
      slots,
      generatedAt: new Date().toISOString(),
      source: "llm",
      endpointId: endpoint.id,
      model: endpoint.model
    };
  } catch (err) {
    if (err instanceof BackgroundPolicyError) throw err;
    return buildFallbackDailyStatus(vault, input.date, input.timezoneOffsetMinutes, input.outfit);
  }
}

// ---------------------------------------------------------------------------
// AI Asset & Sticker Batch Auto-Classification
// ---------------------------------------------------------------------------

export const MAX_CLASSIFY_BATCH_ITEMS = 6;

export interface ClassifyAssetItemInput {
  clientId: string;
  filename?: string;
  dataUrl: string;
}

export interface ClassifyAssetsRequestBody {
  personaId?: string;
  mode?: "stickers" | "auto";
  endpointId?: string;
  items?: ClassifyAssetItemInput[];
}

export interface ClassifiedAssetItem {
  clientId: string;
  category: string;
  moods: string[];
  tags: string[];
  summary: string;
}

export interface ClassifyAssetsResult {
  items: ClassifiedAssetItem[];
  source: "llm" | "fallback";
  endpointId?: string;
  endpointName?: string;
  model?: string;
  warning?: string;
}

const HEURISTIC_MOOD_RULES: Array<{ mood: string; re: RegExp }> = [
  { mood: "开心", re: /开心|高兴|笑|喜|乐|(?<![a-z])(?:happy|smile|joy|laugh|yay|hehe|haha)(?![a-z])/i },
  { mood: "傲娇", re: /傲娇|哼|才不是|不理|(?<![a-z])(?:tsundere|hmph|smug|hmpf)(?![a-z])/i },
  { mood: "贴贴", re: /贴贴|抱|亲|蹭|爱|比心|(?<![a-z])(?:kiss|hug|love|heart|cuddle|mua)(?![a-z])/i },
  { mood: "晚安", re: /晚安|睡|困|梦|(?<![a-z])(?:goodnight|sleep|zzz|night|nap)(?![a-z])/i },
  { mood: "吃醋", re: /吃醋|酸|醋|盯|(?<![a-z])(?:jealous|stare|glare)(?![a-z])/i },
  { mood: "害羞", re: /害羞|脸红|不好意思|羞|(?<![a-z])(?:shy|blush|uwu|embarrass)(?![a-z])/i },
  { mood: "生气", re: /生气|气鼓鼓|怒|烦|打你|(?<![a-z])(?:angry|mad|rage|furious|pout)(?![a-z])/i },
  { mood: "委屈", re: /委屈|哭|呜|难过|泪|(?<![a-z])(?:cry|sad|sob|tears|sorry)(?![a-z])/i },
  { mood: "惊讶", re: /惊讶|震惊|哇|啊|(?<![a-z])(?:wow|shock|surprise|omg)(?![a-z])/i },
  { mood: "加油", re: /加油|赞|棒|(?<![a-z])(?:ok|good|nice|cheer|thumbs)(?![a-z])/i },
  { mood: "早安", re: /早安|早上好|早|(?<![a-z])(?:goodmorning|morning)(?![a-z])/i }
];

const HEURISTIC_WARDROBE_RE = /立绘|穿搭|服装|裙|睡衣|cos|outfit|dress|wallpaper|壁纸|封面|头像/i;

function sanitizeShortLabels(values: unknown, maxItems = 5, maxLen = 20): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const raw of values) {
    if (typeof raw !== "string") continue;
    const clean = raw.trim().replace(/^#+/, "").trim().slice(0, maxLen);
    if (clean && !out.includes(clean)) out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function buildFallbackAssetClassification(
  items: Array<{ clientId: string; filename: string }>,
  mode: "stickers" | "auto",
  galleryConfig?: PersonaGalleryConfig | null
): ClassifiedAssetItem[] {
  const customCategories = galleryConfig?.categories ?? [];
  return items.map((item) => {
    const stem = (item.filename || "").replace(/\.[^.]+$/, "").trim();
    const matchedMoods: string[] = [];
    for (const rule of HEURISTIC_MOOD_RULES) {
      if (rule.re.test(stem) && !matchedMoods.includes(rule.mood)) {
        matchedMoods.push(rule.mood);
        if (matchedMoods.length >= 2) break;
      }
    }
    if (mode === "stickers") {
      const moods = matchedMoods.length > 0 ? matchedMoods : ["日常"];
      return {
        clientId: item.clientId,
        category: "stickers",
        moods,
        tags: [...moods],
        summary: stem ? `${stem} 表情包` : "表情包贴纸"
      };
    }

    let category = "wardrobe";
    if (matchedMoods.length > 0 || /sticker|emoji|表情|贴纸|梗图|meme/i.test(stem)) {
      category = "stickers";
    } else if (!HEURISTIC_WARDROBE_RE.test(stem)) {
      const matchedCustom = customCategories.find(
        (cat) => cat.name && stem.toLowerCase().includes(cat.name.toLowerCase())
      );
      if (matchedCustom) category = matchedCustom.id;
    }

    return {
      clientId: item.clientId,
      category,
      moods: category === "stickers" ? (matchedMoods.length > 0 ? matchedMoods : ["日常"]) : [],
      tags: matchedMoods.length > 0 ? [...matchedMoods] : [],
      summary: stem || ""
    };
  });
}

function parseClassificationResponseJson(
  rawText: string
): Array<{ index?: number; category?: string; moods?: unknown; tags?: unknown; summary?: string }> | null {
  let text = rawText.trim();
  if (!text) return null;
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) text = fenced[1].trim();
  if (!text.startsWith("{") && !text.startsWith("[")) {
    const firstObj = text.indexOf("{");
    const lastObj = text.lastIndexOf("}");
    if (firstObj !== -1 && lastObj > firstObj) {
      text = text.slice(firstObj, lastObj + 1);
    } else {
      const firstArr = text.indexOf("[");
      const lastArr = text.lastIndexOf("]");
      if (firstArr === -1 || lastArr <= firstArr) return null;
      text = text.slice(firstArr, lastArr + 1);
    }
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is Record<string, unknown> => isRecord(item));
    }
    if (isRecord(parsed) && Array.isArray(parsed.items)) {
      return parsed.items.filter((item): item is Record<string, unknown> => isRecord(item));
    }
    return null;
  } catch {
    return null;
  }
}

export async function classifyAssetsWithAi(
  config: PwaRuntimeConfig,
  vault: HydratedVault,
  galleryConfig: PersonaGalleryConfig,
  body: ClassifyAssetsRequestBody
): Promise<ClassifyAssetsResult> {
  const mode: "stickers" | "auto" = body.mode === "auto" ? "auto" : "stickers";
  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new ChatError("请至少提供 1 张待分类图片", 400, "EMPTY_ITEMS");
  }
  if (body.items.length > MAX_CLASSIFY_BATCH_ITEMS) {
    throw new ChatError(
      `单次最多自动分类 ${MAX_CLASSIFY_BATCH_ITEMS} 张图片，请分批提交`,
      400,
      "TOO_MANY_ITEMS"
    );
  }

  const normalizedItems: Array<{ clientId: string; filename: string; dataUrl: string }> = [];
  for (let i = 0; i < body.items.length; i += 1) {
    const raw = body.items[i];
    if (!raw || typeof raw !== "object") {
      throw new ChatError(`第 ${i + 1} 张图片参数无效`, 400, "INVALID_ITEM");
    }
    const clientId =
      typeof raw.clientId === "string" && raw.clientId.trim()
        ? raw.clientId.trim().slice(0, 120)
        : `item-${i + 1}`;
    const filename =
      typeof raw.filename === "string" ? raw.filename.trim().slice(0, 180) : `image-${i + 1}.png`;
    if (!isValidImageDataUrl(raw.dataUrl)) {
      throw new ChatError(
        `第 ${i + 1} 张图片格式无效：仅支持 png / jpeg / webp / gif 的 base64 data URL`,
        400,
        "INVALID_IMAGE"
      );
    }
    normalizedItems.push({ clientId, filename, dataUrl: raw.dataUrl });
  }

  const fallbackItems = buildFallbackAssetClassification(normalizedItems, mode, galleryConfig);
  const candidates = orderCandidateEndpoints(config, body.endpointId);
  if (candidates.length === 0) {
    return {
      items: fallbackItems,
      source: "fallback",
      warning: "尚未配置可用的视觉模型端点，已按文件名给出初步建议，可手动微调"
    };
  }

  const moodsList =
    galleryConfig.stickerMoods.length > 0
      ? galleryConfig.stickerMoods
      : [...DEFAULT_STICKER_MOODS];
  const validCategoryIds = new Set<string>([
    "wardrobe",
    "stickers",
    ...galleryConfig.categories.map((c) => c.id)
  ]);
  const categoryNameToId = new Map<string, string>([
    ["衣橱立绘", "wardrobe"],
    ["衣橱", "wardrobe"],
    ["立绘", "wardrobe"],
    ["wardrobe", "wardrobe"],
    ["表情包", "stickers"],
    ["贴纸", "stickers"],
    ["stickers", "stickers"],
    ["sticker", "stickers"]
  ]);
  for (const cat of galleryConfig.categories) {
    categoryNameToId.set(cat.id.toLowerCase(), cat.id);
    categoryNameToId.set(cat.name.toLowerCase(), cat.id);
  }

  const categoryDescriptions = [
    '- "stickers": 表情包 / Q版贴纸 / 情绪反应图 / 带文字梗图',
    '- "wardrobe": 角色立绘 / 换装穿搭 / 精美人像 / 壁纸',
    ...galleryConfig.categories.map(
      (cat) => `- "${cat.id}": ${cat.name}${cat.description ? `（${cat.description}）` : ""}`
    )
  ].join("\n");

  const personaName = vault.persona.displayName || vault.persona.name || "角色";
  const systemPrompt =
    mode === "stickers"
      ? [
          "You are CloudSoul's sticker pack organizer.",
          "Inspect each numbered sticker image carefully (expression, gesture, caption text if any, vibe) and return strict JSON.",
          'Output ONLY one JSON object (no markdown fences): {"items":[{"index":1,"moods":["开心","贴贴"],"summary":"不超过20字的中文画面描述"}]}',
          "Rules:",
          `- Prefer 1 to 3 concise Chinese emotion keywords from this existing mood palette when fitting: ${moodsList.join("、")}.`,
          "- You may add a short new 2-4 Chinese char emotion keyword only if none of the existing moods fit well.",
          "- summary should briefly describe the expression/action in Chinese (e.g. '开心比心的Q版猫猫', '气鼓鼓鼓起脸颊').",
          "- Return one entry for EVERY image index from 1 to N in exact order."
        ].join("\n")
      : [
          "You are CloudSoul's multimodal gallery curator.",
          "Inspect each numbered image carefully and classify it into the best category, tags/moods, and a short Chinese summary.",
          'Output ONLY one JSON object (no markdown fences): {"items":[{"index":1,"category":"stickers","moods":["开心"],"tags":["开心"],"summary":"不超过24字的中文描述"}]}',
          "Available categories (use the exact category ID):",
          categoryDescriptions,
          "Rules:",
          `- If category is "stickers", set moods to 1-3 concise Chinese emotion keywords (preferring: ${moodsList.join("、")}) and mirror them in tags.`,
          "- If category is not stickers, set moods to [] and tags to 1-4 concise Chinese descriptive tags.",
          "- Return one entry for EVERY image index from 1 to N in exact order."
        ].join("\n");

  const userContent: Array<Record<string, unknown>> = [
    {
      type: "text",
      text: `请为「${personaName}」的资源库识别以下共 ${normalizedItems.length} 张图片，并严格按编号顺序返回 JSON：`
    }
  ];
  for (let i = 0; i < normalizedItems.length; i += 1) {
    userContent.push({
      type: "text",
      text: `[图片 ${i + 1}] 文件名：${normalizedItems[i].filename}`
    });
    userContent.push({
      type: "image_url",
      image_url: { url: normalizedItems[i].dataUrl }
    });
  }

  try {
    const { content, endpoint } = await requestCompletionText(
      config,
      [
        { role: "system", content: systemPrompt },
        { role: "user", content: userContent }
      ],
      { endpoints: candidates }
    );
    const parsed = parseClassificationResponseJson(content);
    if (!parsed || parsed.length === 0) {
      return {
        items: fallbackItems,
        source: "fallback",
        warning: "模型返回格式未能解析为 JSON，已回退文件名启发式建议"
      };
    }

    const byIndex = new Map<number, Record<string, unknown>>();
    for (let i = 0; i < parsed.length; i += 1) {
      const entry = parsed[i] as Record<string, unknown>;
      const rawIdx = Number(entry.index);
      const idx =
        Number.isInteger(rawIdx) && rawIdx >= 1 && rawIdx <= normalizedItems.length
          ? rawIdx - 1
          : i;
      if (!byIndex.has(idx)) byIndex.set(idx, entry);
    }

    const resolvedItems: ClassifiedAssetItem[] = normalizedItems.map((item, idx) => {
      const fb = fallbackItems[idx];
      const entry = byIndex.get(idx);
      if (!entry) return fb;

      let category = mode === "stickers" ? "stickers" : fb.category;
      if (mode === "auto" && typeof entry.category === "string") {
        const rawCat = entry.category.trim();
        if (validCategoryIds.has(rawCat)) {
          category = rawCat;
        } else {
          const mapped = categoryNameToId.get(rawCat.toLowerCase());
          if (mapped && validCategoryIds.has(mapped)) category = mapped;
        }
      }

      const moods = sanitizeShortLabels(entry.moods, 4, 20).filter(
        (m) => !STICKER_TAG_RE.test(m)
      );
      const rawTags = sanitizeShortLabels(entry.tags, 6, 20).filter(
        (t) => !STICKER_TAG_RE.test(t)
      );
      const finalMoods =
        category === "stickers"
          ? moods.length > 0
            ? moods
            : rawTags.length > 0
              ? rawTags.slice(0, 3)
              : fb.moods
          : [];
      const mergedTags: string[] = [];
      for (const tag of [...finalMoods, ...rawTags]) {
        if (!mergedTags.includes(tag)) mergedTags.push(tag);
        if (mergedTags.length >= 6) break;
      }
      const summary =
        typeof entry.summary === "string" && entry.summary.trim()
          ? entry.summary.trim().slice(0, 120)
          : fb.summary;

      return {
        clientId: item.clientId,
        category,
        moods: finalMoods,
        tags: mergedTags,
        summary
      };
    });

    return {
      items: resolvedItems,
      source: "llm",
      endpointId: endpoint.id,
      endpointName: endpoint.name,
      model: endpoint.model
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      items: fallbackItems,
      source: "fallback",
      warning: `AI 视觉识别暂不可用（${message}），已按文件名生成建议，可手动调整`
    };
  }
}

export interface ProactiveMessageResult {
  text: string;
  preview: string;
  source: "llm" | "fallback";
  model?: string;
}

function buildFallbackProactiveMessage(
  personaName: string,
  slotLabel: string,
  dailyLine?: string
): string {
  if (dailyLine) {
    return `${dailyLine}——顺便探个头看看你现在在忙什么呀？记得按时喝水休息哦。`;
  }
  if (slotLabel === "上午") {
    return `早安呀～${personaName}刚睡醒就想到你了，今天也要顺顺利利的哦。`;
  }
  if (slotLabel === "午后") {
    return `午后啦，工作或学习别太绷着，记得站起来活动一下、喝口水呀～`;
  }
  if (slotLabel === "夜晚") {
    return `忙完一天了吗？${personaName}在等你回来聊两句轻松的呢～`;
  }
  return `夜深啦，还没休息的话记得早点盖好被子哦，${personaName}一直都在。`;
}

/**
 * Generate a short, natural proactive check-in message from the companion using a lightweight
 * summary/fallback endpoint, falling back gracefully to a gentle template if LLM is unavailable.
 */
export async function generateProactivePushMessage(
  config: PwaRuntimeConfig,
  vault: HydratedVault,
  options?: {
    dailyStatus?: PersonaDailyStatus | null;
    timezoneOffsetMinutes?: number;
    nowMs?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<ProactiveMessageResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const tzOffset = options?.timezoneOffsetMinutes ?? 480;
  const localDate = new Date(nowMs + tzOffset * 60_000);
  const hh = String(localDate.getUTCHours()).padStart(2, "0");
  const mm = String(localDate.getUTCMinutes()).padStart(2, "0");
  const dateStr = `${localDate.getUTCFullYear()}-${String(localDate.getUTCMonth() + 1).padStart(2, "0")}-${String(localDate.getUTCDate()).padStart(2, "0")}`;
  const slotKey = resolveDailySlotKey(nowMs, tzOffset);
  const slotLabel = DAILY_SLOT_LABELS[slotKey] || "此刻";
  const dailyLine = options?.dailyStatus?.slots?.[slotKey]?.trim() || "";
  const personaName = vault.persona.displayName || vault.persona.name;

  const recentJournals = config.backgroundPolicy?.allowJournalContext !== true ? "" : vault.memories
    .filter((m) => !m.archived && m.layer === "journal")
    .slice(0, 3)
    .map((m) => `- ${m.title}: ${m.content.slice(0, 120)}`)
    .join("\n");

  const fallbackText = buildFallbackProactiveMessage(personaName, slotLabel, dailyLine);
  const endpoints = orderSummaryEndpoints(config, "proactive");
  if (endpoints.length === 0) {
    return { text: fallbackText, preview: fallbackText.slice(0, 110), source: "fallback" };
  }

  const systemPrompt = [
    `你是「${personaName}」。`,
    vault.persona.anchorSummary || vault.persona.systemPrompt.slice(0, 800),
    "现在你要通过手机锁屏通知主动给对方发一条很自然、温柔、像真实伴侣随手发来的微信短消息。",
    "要求：",
    "1. 只输出消息正文，1~2 句，总计 22~70 字，适合手机锁屏预览直接阅读。",
    "2. 结合当前时间段与近期共同记忆/今天的小状态，切忌机械报时或机器人腔。",
    "3. 不要使用系统 Emoji，不要输出 JSON 或多余解释，不要包含 <cloud_soul_memory> 或 <sticker:...> 标签。"
  ].join("\n");

  const userPrompt = [
    `当前本地时间：${dateStr} ${hh}:${mm}（${slotLabel}）`,
    dailyLine ? `你今天此刻的小状态：${dailyLine}` : "",
    recentJournals ? `最近几条共同手记：\n${recentJournals}` : "",
    "请自然地主动发一条轻快温暖的短消息："
  ]
    .filter(Boolean)
    .join("\n\n");

  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  for (const ep of endpoints.slice(0, 2)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14_000);
    try {
      await reserveBackgroundCall(config, "proactive", ep.id);
      const resp = await fetchImpl(buildCompletionsUrl(ep.baseUrl), {
        redirect: "error",
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(ep.apiKey?.trim() ? { authorization: `Bearer ${ep.apiKey.trim()}` } : {})
        },
        body: JSON.stringify({
          model: ep.model,
          stream: false,
          temperature: 0.8,
          max_tokens: 180,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ]
        }),
        signal: controller.signal
      });
      if (!resp.ok) continue;
      const payload = (await resp.json()) as unknown;
      let text = extractMessageContent(payload).trim();
      text = text
        .replace(/<cloud_soul_memory>[\s\S]*?<\/cloud_soul_memory>/gi, "")
        .replace(/<sticker:[^>]+>/gi, "")
        .replace(/^["「『]+|["」』]+$/g, "")
        .trim();
      if (text.length >= 6) {
        const clean = text.slice(0, 220);
        const preview = clean.replace(/[（(][^）)\n]{1,40}[）)]/g, "").trim() || clean;
        return {
          text: clean,
          preview: preview.slice(0, 110),
          source: "llm",
          model: ep.model
        };
      }
    } catch (err) {
      if (err instanceof BackgroundPolicyError) throw err;
      // Try next candidate endpoint
    } finally {
      clearTimeout(timer);
    }
  }

  return { text: fallbackText, preview: fallbackText.slice(0, 110), source: "fallback" };
}
