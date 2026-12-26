/**
 * Expressive Companion Emotion Director for Gemini 3.8 TTS.
 *
 * Turns roleplay replies with Chinese/English parenthetical stage directions
 * (e.g. `（耳朵尖微红，压低声音凑近你）哼……主人凌晨五点还不睡，猫猫可是会心疼的哦～`)
 * into structured multi-segment `speech_metadata.style` cues + inline vocal tags
 * (`<giggle>`, `<sigh>`, `<gasp>`, `<short pause>`), without reading stage directions aloud.
 */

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

export const DEFAULT_TTS_BASE_STYLE =
  "sweet, natural young Chinese female companion voice, warm intimate conversational prosody";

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
  // Strip kaomoji like (=^·ω·^=) or (≧▽≦)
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

  // Punctuation nuance when no explicit stage direction matched
  if (matched.length === 0) {
    if (/[~～]/.test(spokenText)) {
      parts.push("gentle playful warmth");
    } else if (/[！!]{2,}/.test(spokenText)) {
      parts.push("lively expressive energy");
    }
  }

  const moodLabel =
    matched.length > 0
      ? matched.map((m) => m.label).join(" · ")
      : isLateNight
        ? "深夜温柔"
        : "自然日常";

  return {
    style: parts.join("; ").slice(0, 220),
    moodLabel
  };
}

/**
 * Local zero-latency emotion director: splits companion reply into emotionally directed
 * segments with `speech_metadata.style` + natural inline vocal tags (`<giggle>`, `<sigh>`,
 * `<short pause>`).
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
  const maxChars = Math.max(60, options?.maxChars ?? 500);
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

  // Fallback when the entire message was wrapped in parentheses.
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
    if (prev && prev.style === style && directed.length >= 1 && prev.text.length + taggedText.length <= 260) {
      prev.text = `${prev.text} ${taggedText}`;
    } else {
      directed.push({ text: taggedText, style, moodLabel });
    }
    if (directed.length >= 4) break;
  }

  const plainText = directed
    .map((s) => s.text.replace(/<(?:giggle|laugh|sigh|gasp|breath|short pause)>/gi, " ").replace(/\s+/g, " ").trim())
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
