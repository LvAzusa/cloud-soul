/**
 * Pure Cloud API Expressive Voice Engine (Gemini 3.8 TTS + OpenAI-compatible fallback)
 * and multimodal STT (Gemini Flash / OpenAI-compatible audio input) for CloudSoul PWA Worker.
 *
 * Highlights:
 * - Zero local-PC / tunnel dependencies.
 * - Multi-segment Emotion Director (zero-latency local parser + optional lightweight LLM director):
 *   converts companion stage directions `（...）` into Gemini `speech_metadata.style` cues and
 *   point-in-time inline vocal tags (`<giggle>`, `<sigh>`, `<gasp>`, `<short pause>`) without
 *   reading stage directions aloud.
 * - Pure Web Standards (fetch, AbortController, DataView, atob/btoa) — zero Node dependencies.
 */

import {
  enabledLlmEndpoints,
  type PwaLlmEndpoint,
  type PwaRuntimeConfig,
  type PwaTtsConfig,
  type PwaTtsEmotionMode,
  type PwaTtsProvider
} from "./config.ts";

export const MAX_TTS_TEXT_CHARS = 500;
export const MAX_STT_AUDIO_BYTES = 10 * 1024 * 1024;
export const DEFAULT_TTS_BASE_STYLE =
  "sweet, natural young Chinese female companion voice, warm intimate conversational prosody";

export interface DirectedSpeechSegment {
  text: string;
  style: string;
  moodLabel: string;
}

export interface DirectedSpeechPlan {
  segments: DirectedSpeechSegment[];
  plainText: string;
  moodSummary: string;
  director: "local" | "llm" | "off";
}

export type TtsSynthesisResult =
  | {
      ok: true;
      audio: Uint8Array;
      contentType: string;
      track: "primary" | "fallback";
      provider: string;
      director: "local" | "llm" | "off";
      moodSummary: string;
      segmentCount: number;
      latencyMs: number;
      spokenText: string;
    }
  | {
      ok: false;
      fallback: "silent";
      reason: string;
      tried: string[];
      spokenText: string;
    };

export interface SttTranscribeResult {
  ok: true;
  text: string;
  endpointId: string;
  model: string;
}

export class VoiceError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = "VoiceError";
    this.status = status;
    this.code = code;
  }
}

const EMOTION_RULES: Array<{
  id: string;
  label: string;
  re: RegExp;
  style: string;
}> = [
  {
    id: "whisper",
    label: "轻声耳语",
    re: /耳边|凑近|轻声|压低|小声|耳语|贴近|低语|喃喃|哄睡|晚安|困了|睡吧|悄悄/,
    style: "softly whispering, intimate and soothing, slow gentle pace"
  },
  {
    id: "shy",
    label: "害羞软糯",
    re: /脸红|耳尖|红了|害羞|不好意思|羞涩|别过脸|捂脸|支支吾吾|磕巴|羞恼|心跳/,
    style: "shy and slightly flustered, soft endearing tone, sweet hesitation"
  },
  {
    id: "tsundere",
    label: "傲娇打趣",
    re: /傲娇|叉腰|抬起下巴|抬下巴|得意|哼|白了一眼|嘴硬|撇嘴|挑眉|勉为其难|本猫猫|算你识相/,
    style: "playfully tsundere, lightly haughty and teasing yet fond"
  },
  {
    id: "affectionate",
    label: "黏人撒娇",
    re: /撒娇|蹭|扑进|抱住|摇尾巴|贴贴|歪头|黏|猫耳|呼噜|抱抱|亲亲|窝在|钻进|赖床/,
    style: "affectionate and coquettish, sweet clingy warmth, soft smile"
  },
  {
    id: "pouting",
    label: "委屈吃醋",
    re: /委屈|垂下|扁嘴|吃醋|酸|幽怨|可怜|小白洲|冷哼|不满|气鼓鼓|酸溜溜/,
    style: "pouting softly, slightly jealous and aggrieved, tender vulnerability"
  },
  {
    id: "cheerful",
    label: "雀跃开心",
    re: /发光|亮晶晶|开心|兴奋|激动|蹦|眼睛一亮|眉眼弯弯|欢快|雀跃|好耶|太棒|哇/,
    style: "bright, cheerful, lively and enthusiastic"
  },
  {
    id: "tender",
    label: "温柔心疼",
    re: /心疼|温柔|抚摸|轻拍|认真|安慰|担心|柔声|抱紧|别怕|辛苦|乖|照顾/,
    style: "warm, tender, deeply caring and gentle"
  },
  {
    id: "mischievous",
    label: "小恶魔反撩",
    re: /坏笑|小恶魔|坏心眼|调侃|戏谑|狡黠|偷笑|挑逗|反撩|眨眼|wink/i,
    style: "mischievous, playful teasing tone, knowing gentle smirk"
  }
];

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
  if (lastStop >= Math.floor(maxChars * 0.45)) {
    return slice.slice(0, lastStop + 1).trim();
  }
  return slice.trim();
}

function preCleanMarkup(raw: string): string {
  let text = String(raw || "");
  text = text.replace(/<cloud_soul_memory>[\s\S]*?<\/cloud_soul_memory>/gi, "\n");
  text = text.replace(/<sticker:[^>]+>/gi, " ");
  text = text.replace(/\[sticker:[^\]]+\]/gi, " ");
  text = text.replace(/<ast-[a-z0-9_-]+>/gi, " ");
  text = text.replace(/```[\s\S]*?```/g, " ");
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  text = text.replace(/https?:\/\/\S+/gi, " ");
  text = text.replace(/^#{1,6}\s+/gm, "");
  text = text.replace(/^>\s?/gm, "");
  text = text.replace(/[*_]+/g, "");
  text = text.replace(/[（(][^（）()]{1,28}[ω▽・·^><ฅ≧≦╯╰;；°][^（）()]{0,20}[）)]/g, " ");
  return text;
}

function extractInlineStageDirections(line: string): { spoken: string; cues: string[] } {
  const cues: string[] = [];
  const spoken = line
    .replace(/（([^（）]{1,160})）/g, (_m, inner: string) => {
      cues.push(inner.trim());
      return " ";
    })
    .replace(/\(([^()]{1,160})\)/g, (_m, inner: string) => {
      cues.push(inner.trim());
      return " ";
    })
    .replace(/\s+/g, " ")
    .trim();
  return { spoken, cues };
}

function detectVocalPrefixTag(cueText: string): string {
  if (/轻笑|偷笑|噗嗤|咯咯|笑出声|忍俊不禁|扑哧/.test(cueText)) return "<giggle>";
  if (/大笑|哈哈哈/.test(cueText)) return "<laugh>";
  if (/轻叹|叹了口气|叹气|长叹/.test(cueText)) return "<sigh>";
  if (/倒吸|一惊|惊讶|愣了一下|瞪大眼|吓了一跳/.test(cueText)) return "<gasp>";
  return "";
}

function injectMidSentencePauses(spoken: string): string {
  let count = 0;
  return spoken.replace(/([…]{2,}|\.{3,})(?=\s*[\u4e00-\u9fffA-Za-z])/g, (match) => {
    if (count >= 2) return match;
    count += 1;
    return " <short pause> ";
  });
}

function resolveSegmentStyle(
  cueText: string,
  spokenText: string,
  baseStyle: string,
  localHour?: number
): { style: string; moodLabel: string } {
  const combined = `${cueText} ${spokenText}`;
  const matched: Array<{ id: string; label: string; style: string }> = [];

  for (const rule of EMOTION_RULES) {
    if (rule.re.test(cueText)) {
      matched.push(rule);
      if (matched.length >= 2) break;
    }
  }
  if (matched.length === 0) {
    for (const rule of EMOTION_RULES) {
      if (rule.re.test(combined)) {
        matched.push(rule);
        if (matched.length >= 2) break;
      }
    }
  }

  const parts: string[] = [];
  if (baseStyle.trim()) parts.push(baseStyle.trim());
  for (const m of matched) parts.push(m.style);

  const isLateNight =
    typeof localHour === "number" &&
    Number.isFinite(localHour) &&
    (localHour >= 22 || localHour < 6);
  const isExcited = matched.some((m) => m.id === "cheerful");
  if (isLateNight && !isExcited && !matched.some((m) => m.id === "whisper")) {
    parts.push("soft late-night warmth");
  }

  if (matched.length === 0) {
    if (/[~～]/.test(spokenText)) parts.push("gentle playful warmth");
    else if (/[！!]{2,}/.test(spokenText)) parts.push("lively expressive energy");
  }

  const moodLabel =
    matched.length > 0
      ? matched.map((m) => m.label).join(" · ")
      : isLateNight
        ? "深夜温柔"
        : "自然日常";

  return { style: parts.join("; ").slice(0, 220), moodLabel };
}

/**
 * Clean companion markdown/tags/stage directions into natural speakable plain text.
 */
export function sanitizeTextForTts(raw: string, maxChars = MAX_TTS_TEXT_CHARS): string {
  return buildLocalDirectedSpeech(raw, { maxChars, enableEmotion: false }).plainText;
}

/**
 * Zero-latency local emotion director: turns companion stage directions and punctuation
 * into multi-segment Gemini `speech_metadata.style` cues + inline vocal tags.
 */
export function buildLocalDirectedSpeech(
  rawText: string,
  options?: {
    baseStyle?: string;
    localHour?: number;
    maxChars?: number;
    enableEmotion?: boolean;
  }
): DirectedSpeechPlan {
  const maxChars = Math.max(60, options?.maxChars ?? MAX_TTS_TEXT_CHARS);
  const enableEmotion = options?.enableEmotion !== false;
  const baseStyle = (options?.baseStyle || DEFAULT_TTS_BASE_STYLE).trim();
  const cleaned = preCleanMarkup(rawText);
  const lines = cleaned
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const rawSegments: Array<{ spoken: string; cueText: string }> = [];
  let pendingCues: string[] = [];

  for (const line of lines) {
    const { spoken, cues } = extractInlineStageDirections(line);
    if (!spoken) {
      if (cues.length > 0) pendingCues.push(...cues);
      continue;
    }
    const allCues = [...pendingCues, ...cues];
    pendingCues = [];
    rawSegments.push({ spoken, cueText: allCues.join(" ") });
  }

  if (rawSegments.length === 0) {
    const fallbackText = cleaned.replace(/\s+/g, " ").trim();
    if (!fallbackText) {
      return { segments: [], plainText: "", moodSummary: "", director: enableEmotion ? "local" : "off" };
    }
    rawSegments.push({ spoken: fallbackText, cueText: pendingCues.join(" ") });
  }

  const directed: DirectedSpeechSegment[] = [];
  let usedChars = 0;

  for (const item of rawSegments) {
    if (usedChars >= maxChars) break;
    const remaining = maxChars - usedChars;
    const boundedSpoken = capAtSentenceBoundary(item.spoken, remaining);
    if (!boundedSpoken) continue;
    usedChars += boundedSpoken.length;

    if (!enableEmotion) {
      directed.push({
        text: boundedSpoken,
        style: baseStyle,
        moodLabel: "标准朗读"
      });
      continue;
    }

    const { style, moodLabel } = resolveSegmentStyle(
      item.cueText,
      boundedSpoken,
      baseStyle,
      options?.localHour
    );
    const prefixTag = detectVocalPrefixTag(item.cueText);
    const withPauses = injectMidSentencePauses(boundedSpoken);
    const taggedText = `${prefixTag ? `${prefixTag} ` : ""}${withPauses}`.replace(/\s+/g, " ").trim();

    const prev = directed[directed.length - 1];
    if (prev && prev.style === style && prev.text.length + taggedText.length <= 260) {
      prev.text = `${prev.text} ${taggedText}`;
    } else {
      directed.push({ text: taggedText, style, moodLabel });
    }
    if (directed.length >= 4) break;
  }

  const plainText = directed
    .map((s) =>
      s.text
        .replace(/<(?:giggle|laugh|sigh|gasp|breath|short pause)>/gi, " ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean)
    .join(" ");

  const uniqueMoods: string[] = [];
  for (const seg of directed) {
    if (seg.moodLabel && !uniqueMoods.includes(seg.moodLabel)) uniqueMoods.push(seg.moodLabel);
  }

  return {
    segments: directed,
    plainText,
    moodSummary: uniqueMoods.join(" → "),
    director: enableEmotion ? "local" : "off"
  };
}

function pickDirectorEndpoints(config: PwaRuntimeConfig): PwaLlmEndpoint[] {
  const enabled = enabledLlmEndpoints(config);
  if (enabled.length <= 1) return enabled;
  const preferredIds: string[] = [];
  if (config.summaryEndpointId?.trim()) preferredIds.push(config.summaryEndpointId.trim());
  const flash = enabled.find((ep) => /flash|lite|mini/i.test(ep.model));
  if (flash) preferredIds.push(flash.id);

  const ordered: PwaLlmEndpoint[] = [];
  const seen = new Set<string>();
  for (const id of preferredIds) {
    const found = enabled.find((ep) => ep.id === id);
    if (found && !seen.has(found.id)) {
      ordered.push(found);
      seen.add(found.id);
    }
  }
  for (const ep of enabled) {
    if (!seen.has(ep.id)) {
      ordered.push(ep);
      seen.add(ep.id);
    }
  }
  return ordered;
}

/**
 * Optional lightweight LLM emotion director (`emotionMode === "llm"`):
 * refines companion replies into finely directed Gemini 3.8 TTS segments with
 * nuanced English `speech_metadata.style` + inline `<giggle>/<sigh>/<short pause>`.
 * Automatically falls back to the local director on any timeout or malformed JSON.
 */
export async function directSpeechWithLlm(
  runtimeConfig: PwaRuntimeConfig | null,
  rawText: string,
  options: { baseStyle?: string; localHour?: number; maxChars?: number },
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<DirectedSpeechPlan> {
  const localPlan = buildLocalDirectedSpeech(rawText, { ...options, enableEmotion: true });
  if (!runtimeConfig || localPlan.segments.length === 0) return localPlan;

  const endpoints = pickDirectorEndpoints(runtimeConfig);
  if (endpoints.length === 0) return localPlan;

  const baseStyle = (options.baseStyle || DEFAULT_TTS_BASE_STYLE).trim();
  const timeNote =
    typeof options.localHour === "number"
      ? `Current local hour: ${options.localHour}:00.`
      : "";
  const system = [
    "You are a voice acting director for Gemini 3.8 TTS.",
    "Convert the companion's reply into 1 to 4 speech segments as strict JSON:",
    '{"segments":[{"text":"...","style":"...","mood":"..."}]}',
    "- text: verbatim spoken Chinese/mixed dialogue ONLY. Remove all parenthetical stage directions like （...） and markdown/tags. You may insert at most 1-2 natural Gemini inline tags (<giggle>, <sigh>, <gasp>, <breath>, <short pause>) ONLY where strongly motivated.",
    "- style: concise English vocal delivery instructions (emotion, intimacy, pace, prosody) derived from the removed stage directions and dialogue, anchored on the baseline style.",
    "- mood: 2-6 Chinese characters summarizing this segment's emotion (e.g. 傲娇打趣, 轻声耳语).",
    "- Keep total spoken text under 480 characters. Output ONLY JSON, no markdown fences."
  ].join("\n");

  const user = [
    `Baseline voice style: ${baseStyle}`,
    timeNote,
    `Reply:\n${preCleanMarkup(rawText).slice(0, 1200)}`
  ]
    .filter(Boolean)
    .join("\n");

  const endpoint = endpoints[0];
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (endpoint.apiKey?.trim()) headers.authorization = `Bearer ${endpoint.apiKey.trim()}`;
    const resp = await fetchWithTimeout(
      buildCompletionsUrl(endpoint.baseUrl),
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: endpoint.model,
          stream: false,
          temperature: 0.2,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user }
          ]
        })
      },
      6500,
      fetchImpl
    );
    if (!resp.ok) return localPlan;
    const payload = (await resp.json()) as unknown;
    let rawOut = extractChatText(payload).trim();
    const fenced = rawOut.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fenced) rawOut = fenced[1].trim();
    const firstBrace = rawOut.indexOf("{");
    const lastBrace = rawOut.lastIndexOf("}");
    if (firstBrace < 0 || lastBrace <= firstBrace) return localPlan;
    const parsed = JSON.parse(rawOut.slice(firstBrace, lastBrace + 1)) as unknown;
    if (!isRecord(parsed) || !Array.isArray(parsed.segments)) return localPlan;

    const segments: DirectedSpeechSegment[] = [];
    for (const seg of parsed.segments.slice(0, 4)) {
      if (!isRecord(seg) || typeof seg.text !== "string") continue;
      const cleanSegText = seg.text.replace(/\s+/g, " ").trim().slice(0, 260);
      if (!cleanSegText) continue;
      const segStyle =
        typeof seg.style === "string" && seg.style.trim()
          ? seg.style.trim().slice(0, 220)
          : baseStyle;
      const moodLabel =
        typeof seg.mood === "string" && seg.mood.trim() ? seg.mood.trim().slice(0, 16) : "精细演绎";
      segments.push({ text: cleanSegText, style: segStyle, moodLabel });
    }
    if (segments.length === 0) return localPlan;

    const plainText = segments
      .map((s) =>
        s.text
          .replace(/<(?:giggle|laugh|sigh|gasp|breath|short pause)>/gi, " ")
          .replace(/\s+/g, " ")
          .trim()
      )
      .filter(Boolean)
      .join(" ");
    if (!plainText) return localPlan;

    const moods: string[] = [];
    for (const s of segments) {
      if (s.moodLabel && !moods.includes(s.moodLabel)) moods.push(s.moodLabel);
    }
    return {
      segments,
      plainText,
      moodSummary: moods.join(" → "),
      director: "llm"
    };
  } catch {
    return localPlan;
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, "");
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function wrapPcm16ToWav(pcm: Uint8Array, sampleRate = 24000, channels = 1): Uint8Array {
  const bitsPerSample = 16;
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const out = new Uint8Array(44 + pcm.byteLength);
  const view = new DataView(out.buffer);
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) out[offset + i] = str.charCodeAt(i);
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + pcm.byteLength, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, "data");
  view.setUint32(40, pcm.byteLength, true);
  out.set(pcm, 44);
  return out;
}

function hasRiffWavHeader(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  );
}

function parsePcmSampleRate(mimeType: string, fallback = 24000): number {
  const match = mimeType.match(/rate=(\d{4,6})/i);
  if (!match) return fallback;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000 ? parsed : fallback;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, timeoutMs));
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function extractGeminiAudioFromJson(data: unknown): { data: string; mimeType: string } | null {
  if (!isRecord(data)) return null;
  const steps = Array.isArray(data.steps) ? data.steps : [];
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (!isRecord(step) || !Array.isArray(step.content)) continue;
    for (let j = step.content.length - 1; j >= 0; j -= 1) {
      const item = step.content[j];
      if (isRecord(item) && item.type === "audio" && typeof item.data === "string" && item.data.trim()) {
        return {
          data: item.data.trim(),
          mimeType:
            typeof item.mime_type === "string" && item.mime_type.trim()
              ? item.mime_type.trim()
              : "audio/wav"
        };
      }
    }
  }
  const outputs = Array.isArray(data.outputs) ? data.outputs : [];
  for (let i = outputs.length - 1; i >= 0; i -= 1) {
    const item = outputs[i];
    if (isRecord(item) && item.type === "audio" && typeof item.data === "string" && item.data.trim()) {
      return {
        data: item.data.trim(),
        mimeType:
          typeof item.mime_type === "string" && item.mime_type.trim()
            ? item.mime_type.trim()
            : "audio/wav"
      };
    }
  }
  const candidates = Array.isArray(data.candidates) ? data.candidates : [];
  const first = isRecord(candidates[0]) ? candidates[0] : null;
  const content = first && isRecord(first.content) ? first.content : null;
  const parts = content && Array.isArray(content.parts) ? content.parts : [];
  for (const part of parts) {
    if (!isRecord(part)) continue;
    const inlineData = isRecord(part.inlineData)
      ? part.inlineData
      : isRecord(part.inline_data)
        ? part.inline_data
        : null;
    if (inlineData && typeof inlineData.data === "string" && inlineData.data.trim()) {
      return {
        data: inlineData.data.trim(),
        mimeType:
          (typeof inlineData.mimeType === "string" && inlineData.mimeType.trim()) ||
          (typeof inlineData.mime_type === "string" && inlineData.mime_type.trim()) ||
          "audio/L16;codec=pcm;rate=24000"
      };
    }
  }
  return null;
}

async function requestCloudTtsProvider(
  target: {
    provider: PwaTtsProvider;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    voiceId?: string;
  },
  plan: DirectedSpeechPlan,
  fetchImpl: typeof fetch
): Promise<{ audio: Uint8Array; contentType: string; provider: string; latencyMs: number }> {
  const startedAt = Date.now();
  const apiKey = target.apiKey?.trim() || "";
  if (!apiKey) throw new Error("未配置语音 API Key");

  if (target.provider === "openai-tts") {
    const baseUrl = (target.baseUrl?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "");
    const url = baseUrl.endsWith("/audio/speech") ? baseUrl : `${baseUrl}/audio/speech`;
    const model = target.model?.trim() || "tts-1";
    const voice = target.voiceId?.trim() || "nova";
    const resp = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          input: plan.plainText,
          voice,
          response_format: "mp3"
        })
      },
      22_000,
      fetchImpl
    );
    if (!resp.ok) throw new Error(`OpenAI TTS HTTP ${resp.status}`);
    const contentType = (resp.headers.get("content-type") || "audio/mpeg").split(";")[0].trim();
    const audio = new Uint8Array(await resp.arrayBuffer());
    if (audio.byteLength < 64) throw new Error("OpenAI TTS 返回空音频");
    return { audio, contentType, provider: `openai-tts:${model}`, latencyMs: Date.now() - startedAt };
  }

  if (target.provider === "qwen-tts") {
    const rawBase = (target.baseUrl?.trim() || "https://dashscope.aliyuncs.com").replace(/\/+$/, "");
    let baseUrl = /^https?:\/\//i.test(rawBase) ? rawBase : `https://${rawBase}`;
    try {
      const parsed = new URL(baseUrl);
      if (
        /\/compatible-mode(\/v1)?$/i.test(parsed.pathname) ||
        /\/api\/v1(\/services\/.*)?$/i.test(parsed.pathname)
      ) {
        baseUrl = parsed.origin;
      }
    } catch {
      // keep raw
    }
    const model = target.model?.trim() || "qwen3-tts-instruct-flash";
    const voice = target.voiceId?.trim() || "Cherry";
    const styleInstruction =
      /instruct/i.test(model) && plan.segments[0]?.style
        ? `${plan.moodSummary ? `语气情绪：${plan.moodSummary}。` : ""}${plan.segments[0].style}`.slice(0, 320)
        : "";
    const callMultimodal = () => {
      const url = baseUrl.endsWith("/multimodal-generation/generation")
        ? baseUrl
        : `${baseUrl}/api/v1/services/aigc/multimodal-generation/generation`;
      return fetchWithTimeout(
        url,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model,
            input: {
              text: plan.plainText,
              voice,
              language_type: "Chinese",
              ...(styleInstruction ? { instructions: styleInstruction } : {})
            }
          })
        },
        22_000,
        fetchImpl
      );
    };
    const callSpeechSynthesizer = () => {
      const url = baseUrl.endsWith("/SpeechSynthesizer")
        ? baseUrl
        : `${baseUrl}/api/v1/services/audio/tts/SpeechSynthesizer`;
      return fetchWithTimeout(
        url,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model,
            input: {
              text: plan.plainText,
              voice,
              format: "mp3",
              sample_rate: 24000
            }
          })
        },
        22_000,
        fetchImpl
      );
    };

    let resp = /^qwen-audio-/i.test(model) ? await callSpeechSynthesizer() : await callMultimodal();
    if (resp.status === 404 && !/^qwen-audio-/i.test(model)) {
      resp = await callSpeechSynthesizer();
    }
    if (!resp.ok) throw new Error(`Qwen3-TTS HTTP ${resp.status}`);
    const respMime = (resp.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    let audio: Uint8Array | null = null;
    let contentType = "audio/wav";
    if (respMime.startsWith("audio/") || respMime === "application/octet-stream") {
      contentType = respMime === "application/octet-stream" ? "audio/mpeg" : respMime;
      audio = new Uint8Array(await resp.arrayBuffer());
    } else {
      const payload = (await resp.json()) as Record<string, unknown>;
      const out = payload && typeof payload.output === "object" ? (payload.output as Record<string, unknown>) : null;
      const audioObj = out && typeof out.audio === "object" ? (out.audio as Record<string, unknown>) : null;
      if (audioObj && typeof audioObj.data === "string" && audioObj.data.trim()) {
        audio = base64ToBytes(audioObj.data.trim());
      } else if (audioObj && typeof audioObj.url === "string" && /^https?:\/\//i.test(audioObj.url)) {
        const dl = await fetchWithTimeout(audioObj.url, { method: "GET" }, 18_000, fetchImpl);
        if (!dl.ok) throw new Error(`Qwen3-TTS 音频下载失败 HTTP ${dl.status}`);
        contentType = (dl.headers.get("content-type") || "audio/wav").split(";")[0].trim();
        audio = new Uint8Array(await dl.arrayBuffer());
      }
    }
    if (!audio || audio.byteLength < 64) throw new Error("Qwen3-TTS 未返回有效音频");
    return { audio, contentType, provider: `qwen-tts:${model}`, latencyMs: Date.now() - startedAt };
  }

  // Gemini TTS (3.8 Interactions API with multi-segment speech_metadata.style + inline tags;
  // auto-falls back to generateContent for gemini-2.x or proxy 404).
  const baseUrl = (
    target.baseUrl?.trim() || "https://generativelanguage.googleapis.com"
  ).replace(/\/+$/, "");
  const model = target.model?.trim() || "gemini-3.8-flash-tts";
  const voice = target.voiceId?.trim() || "Leda";
  const useLegacyGenerateContent = /^gemini-2\./i.test(model);

  const contentParts = plan.segments.map((seg) => ({
    type: "text",
    text: seg.text,
    ...(seg.style
      ? {
          annotations: [
            {
              type: "speech_metadata",
              style: seg.style
            }
          ]
        }
      : {})
  }));

  const callGenerateContent = () => {
    const hinted = plan.segments[0]?.style
      ? `Say in a ${plan.segments[0].style} tone: ${plan.plainText}`
      : plan.plainText;
    return fetchWithTimeout(
      `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: hinted }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: voice }
              }
            }
          }
        })
      },
      22_000,
      fetchImpl
    );
  };

  let resp: Response;
  if (useLegacyGenerateContent) {
    resp = await callGenerateContent();
  } else {
    resp = await fetchWithTimeout(
      `${baseUrl}/v1beta/interactions`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          model,
          input: [{ type: "user_input", content: contentParts }],
          response_format: { type: "audio" },
          generation_config: {
            speech_config: [{ voice }]
          }
        })
      },
      22_000,
      fetchImpl
    );
    if (resp.status === 404) {
      resp = await callGenerateContent();
    }
  }

  if (!resp.ok) throw new Error(`Gemini TTS HTTP ${resp.status}`);
  const payload = (await resp.json()) as unknown;
  const extracted = extractGeminiAudioFromJson(payload);
  if (!extracted) throw new Error("Gemini TTS 未返回音频块");
  const rawBytes = base64ToBytes(extracted.data);
  const lowerMime = extracted.mimeType.toLowerCase();
  const isPcm = lowerMime.includes("l16") || lowerMime.includes("pcm");
  const audio =
    isPcm && !hasRiffWavHeader(rawBytes)
      ? wrapPcm16ToWav(rawBytes, parsePcmSampleRate(extracted.mimeType))
      : rawBytes;
  const contentType =
    isPcm || hasRiffWavHeader(audio) ? "audio/wav" : extracted.mimeType.split(";")[0].trim();
  return { audio, contentType, provider: `gemini-tts:${model}`, latencyMs: Date.now() - startedAt };
}

/**
 * Pure Cloud API TTS with expressive emotion direction and optional secondary cloud failover.
 */
export async function synthesizeSpeechWithFailover(
  tts: PwaTtsConfig | undefined,
  rawText: string,
  fetchImpl: typeof fetch = globalThis.fetch,
  options?: {
    runtimeConfig?: PwaRuntimeConfig | null;
    localHour?: number;
  }
): Promise<TtsSynthesisResult> {
  if (!tts || !tts.enabled) {
    return {
      ok: false,
      fallback: "silent",
      reason: "尚未启用语音播报",
      tried: [],
      spokenText: ""
    };
  }

  const emotionMode: PwaTtsEmotionMode =
    tts.emotionMode === "llm" || tts.emotionMode === "off" ? tts.emotionMode : "local";
  const plan =
    emotionMode === "llm"
      ? await directSpeechWithLlm(
          options?.runtimeConfig ?? null,
          rawText,
          { baseStyle: tts.baseStyle, localHour: options?.localHour },
          fetchImpl
        )
      : buildLocalDirectedSpeech(rawText, {
          baseStyle: tts.baseStyle,
          localHour: options?.localHour,
          enableEmotion: emotionMode !== "off"
        });

  if (plan.segments.length === 0) {
    return {
      ok: false,
      fallback: "silent",
      reason: "没有可朗读的文本内容",
      tried: [],
      spokenText: ""
    };
  }

  const tried: string[] = [];
  const errors: string[] = [];

  if (tts.apiKey?.trim()) {
    const primaryProvider: PwaTtsProvider =
      tts.provider === "openai-tts"
        ? "openai-tts"
        : tts.provider === "qwen-tts"
          ? "qwen-tts"
          : "gemini-tts";
    tried.push(`primary:${primaryProvider}`);
    try {
      const res = await requestCloudTtsProvider(
        {
          provider: primaryProvider,
          baseUrl: tts.baseUrl,
          apiKey: tts.apiKey,
          model: tts.model,
          voiceId: tts.voiceId
        },
        plan,
        fetchImpl
      );
      return {
        ok: true,
        audio: res.audio,
        contentType: res.contentType,
        track: "primary",
        provider: res.provider,
        director: plan.director,
        moodSummary: plan.moodSummary,
        segmentCount: plan.segments.length,
        latencyMs: res.latencyMs,
        spokenText: plan.plainText
      };
    } catch (err) {
      const msg =
        err instanceof Error && err.name === "AbortError"
          ? "主语音接口超时"
          : err instanceof Error
            ? err.message
            : String(err);
      errors.push(msg);
    }
  }

  if (tts.fallback && tts.fallback.type !== "none" && tts.fallback.apiKey?.trim()) {
    tried.push(`fallback:${tts.fallback.type}`);
    try {
      const fbRes = await requestCloudTtsProvider(
        {
          provider: tts.fallback.type,
          baseUrl: tts.fallback.baseUrl,
          apiKey: tts.fallback.apiKey,
          model: tts.fallback.model,
          voiceId: tts.fallback.voiceId
        },
        plan,
        fetchImpl
      );
      return {
        ok: true,
        audio: fbRes.audio,
        contentType: fbRes.contentType,
        track: "fallback",
        provider: fbRes.provider,
        director: plan.director,
        moodSummary: plan.moodSummary,
        segmentCount: plan.segments.length,
        latencyMs: fbRes.latencyMs,
        spokenText: plan.plainText
      };
    } catch (err) {
      const msg =
        err instanceof Error && err.name === "AbortError"
          ? "备用语音接口超时"
          : err instanceof Error
            ? err.message
            : String(err);
      errors.push(msg);
    }
  }

  return {
    ok: false,
    fallback: "silent",
    reason: errors.join("；") || "语音服务暂不可用，已保持纯文字模式",
    tried,
    spokenText: plan.plainText
  };
}

function normalizeAudioFormat(mimeType: string): string {
  const lower = (mimeType || "").toLowerCase();
  if (lower.includes("mp4") || lower.includes("m4a") || lower.includes("aac")) return "mp4";
  if (lower.includes("webm")) return "webm";
  if (lower.includes("ogg") || lower.includes("opus")) return "ogg";
  if (lower.includes("mpeg") || lower.includes("mp3")) return "mp3";
  if (lower.includes("wav")) return "wav";
  return "mp4";
}

function orderSttEndpoints(config: PwaRuntimeConfig): PwaLlmEndpoint[] {
  const enabled = enabledLlmEndpoints(config);
  if (enabled.length <= 1) return enabled;
  const preferredIds: string[] = [];
  if (config.stt?.endpointId?.trim()) preferredIds.push(config.stt.endpointId.trim());
  if (config.summaryEndpointId?.trim()) preferredIds.push(config.summaryEndpointId.trim());
  const geminiMatch = enabled.find((ep) => /gemini|flash/i.test(ep.model));
  if (geminiMatch) preferredIds.push(geminiMatch.id);

  const ordered: PwaLlmEndpoint[] = [];
  const seen = new Set<string>();
  for (const id of preferredIds) {
    const found = enabled.find((ep) => ep.id === id);
    if (found && !seen.has(found.id)) {
      ordered.push(found);
      seen.add(found.id);
    }
  }
  for (const ep of enabled) {
    if (!seen.has(ep.id)) {
      ordered.push(ep);
      seen.add(ep.id);
    }
  }
  return ordered;
}

function buildCompletionsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  return `${clean}/chat/completions`;
}

function extractChatText(payload: unknown): string {
  if (!isRecord(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0) {
    return "";
  }
  const first = payload.choices[0];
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

function cleanTranscriptOutput(raw: string): string {
  let text = raw.trim();
  const fenced = text.match(/^```(?:\w+)?\s*([\s\S]*?)\s*```$/);
  if (fenced) text = fenced[1].trim();
  if ((text.startsWith("「") && text.endsWith("」")) || (text.startsWith('"') && text.endsWith('"'))) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

export async function transcribeAudioWithLlm(
  config: PwaRuntimeConfig,
  audioBytes: Uint8Array,
  mimeType: string,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<SttTranscribeResult> {
  if (config.stt?.enabled === false) {
    throw new VoiceError("桌面端已关闭手机端语音输入（STT）", 403, "STT_DISABLED");
  }
  if (audioBytes.byteLength === 0) {
    throw new VoiceError("录音内容为空，请按住重试", 400, "EMPTY_AUDIO");
  }
  if (audioBytes.byteLength > MAX_STT_AUDIO_BYTES) {
    throw new VoiceError("单段录音过大（上限 10MB）", 413, "AUDIO_TOO_LARGE");
  }

  const endpoints = orderSttEndpoints(config);
  if (endpoints.length === 0) {
    throw new VoiceError("尚未配置可用的多模态模型端点", 503, "LLM_NOT_CONFIGURED");
  }

  const base64 = bytesToBase64(audioBytes);
  const format = normalizeAudioFormat(mimeType);
  const prompt =
    "请将这段语音准确转写为纯文本（默认简体中文，保留中英混说原词）。只输出转写后的文字，不要加引号、不要解释、不要添加标点以外的多余内容。如果听不清或只有静音，请返回空字符串。";

  let lastError = "语音转写服务暂不可用";
  for (const endpoint of endpoints) {
    try {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (endpoint.apiKey?.trim()) {
        headers.authorization = `Bearer ${endpoint.apiKey.trim()}`;
      }
      const resp = await fetchWithTimeout(
        buildCompletionsUrl(endpoint.baseUrl),
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: endpoint.model,
            stream: false,
            temperature: 0,
            messages: [
              {
                role: "user",
                content: [
                  { type: "text", text: prompt },
                  {
                    type: "input_audio",
                    input_audio: {
                      data: base64,
                      format
                    }
                  }
                ]
              }
            ]
          })
        },
        25_000,
        fetchImpl
      );
      if (!resp.ok) {
        lastError = `${endpoint.name || endpoint.model} 返回 HTTP ${resp.status}`;
        continue;
      }
      const payload = (await resp.json()) as unknown;
      const text = cleanTranscriptOutput(extractChatText(payload));
      return {
        ok: true,
        text,
        endpointId: endpoint.id,
        model: endpoint.model
      };
    } catch (err) {
      lastError =
        err instanceof Error && err.name === "AbortError"
          ? `${endpoint.name || endpoint.model} 转写超时`
          : err instanceof Error
            ? err.message
            : String(err);
    }
  }

  throw new VoiceError(`语音转写失败：${lastError}`, 502, "STT_UPSTREAM_FAILED");
}
