import type { PersonaCard, PersonaGalleryConfig } from "../../types.js";
import type { PwaLlmEndpoint, PwaRuntimeConfig } from "../../sync/pwa-config.js";
import { DEFAULT_STICKER_MOODS } from "../../storage/vault-store.js";

export const MAX_DESKTOP_CLASSIFY_BATCH = 6;
const IMAGE_DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const STICKER_TAG_RE = /^(?:sticker|表情包|贴纸)$/i;

export interface DesktopClassifyItemInput {
  clientId: string;
  filename?: string;
  dataUrl: string;
}

export interface DesktopClassifiedItem {
  clientId: string;
  category: string;
  moods: string[];
  tags: string[];
  summary: string;
}

export interface DesktopClassifyResult {
  items: DesktopClassifiedItem[];
  source: "llm" | "fallback";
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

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

export function buildDesktopFallbackClassification(
  items: Array<{ clientId: string; filename: string }>,
  mode: "stickers" | "auto",
  galleryConfig: PersonaGalleryConfig
): DesktopClassifiedItem[] {
  const customCategories = galleryConfig.categories || [];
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

function parseClassificationJson(rawText: string): Array<Record<string, unknown>> | null {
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
    if (Array.isArray(parsed)) return parsed.filter((x): x is Record<string, unknown> => isRecord(x));
    if (isRecord(parsed) && Array.isArray(parsed.items)) {
      return parsed.items.filter((x): x is Record<string, unknown> => isRecord(x));
    }
    return null;
  } catch {
    return null;
  }
}

function buildCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  return `${trimmed}/chat/completions`;
}

function enabledEndpointsFromRuntime(runtime: PwaRuntimeConfig | null): PwaLlmEndpoint[] {
  if (!runtime?.llm) return [];
  const list: PwaLlmEndpoint[] = [];
  if (runtime.llm.primary) list.push(runtime.llm.primary);
  if (Array.isArray(runtime.llm.fallbacks)) list.push(...runtime.llm.fallbacks);
  return list.filter(
    (ep) =>
      ep &&
      ep.enabled !== false &&
      typeof ep.baseUrl === "string" &&
      ep.baseUrl.trim() &&
      typeof ep.model === "string" &&
      ep.model.trim()
  );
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

export async function classifyDesktopAssets(input: {
  persona: PersonaCard | null;
  galleryConfig: PersonaGalleryConfig;
  runtimeConfig: PwaRuntimeConfig | null;
  mode?: "stickers" | "auto";
  items: DesktopClassifyItemInput[];
}): Promise<DesktopClassifyResult> {
  const mode: "stickers" | "auto" = input.mode === "auto" ? "auto" : "stickers";
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error("请至少提供 1 张待分类图片");
  }
  if (input.items.length > MAX_DESKTOP_CLASSIFY_BATCH) {
    throw new Error(`单次最多自动分类 ${MAX_DESKTOP_CLASSIFY_BATCH} 张图片，请分批提交`);
  }

  const normalized: Array<{ clientId: string; filename: string; dataUrl: string }> = [];
  for (let i = 0; i < input.items.length; i += 1) {
    const raw = input.items[i];
    if (!raw || typeof raw !== "object") {
      throw new Error(`第 ${i + 1} 张图片参数无效`);
    }
    const clientId =
      typeof raw.clientId === "string" && raw.clientId.trim()
        ? raw.clientId.trim().slice(0, 120)
        : `item-${i + 1}`;
    const filename =
      typeof raw.filename === "string" ? raw.filename.trim().slice(0, 180) : `image-${i + 1}.png`;
    if (
      typeof raw.dataUrl !== "string" ||
      raw.dataUrl.length > 4_000_000 ||
      !IMAGE_DATA_URL_RE.test(raw.dataUrl)
    ) {
      throw new Error(`第 ${i + 1} 张图片格式无效（仅支持 png/jpeg/webp/gif base64 data URL）`);
    }
    normalized.push({ clientId, filename, dataUrl: raw.dataUrl });
  }

  const fallbackItems = buildDesktopFallbackClassification(normalized, mode, input.galleryConfig);
  const endpoints = enabledEndpointsFromRuntime(input.runtimeConfig);
  if (endpoints.length === 0) {
    return {
      items: fallbackItems,
      source: "fallback",
      warning: "未检测到已配置的云端模型端点（可在「移动端 PWA」页配置），已按文件名生成建议"
    };
  }

  const moodsList =
    input.galleryConfig.stickerMoods.length > 0
      ? input.galleryConfig.stickerMoods
      : [...DEFAULT_STICKER_MOODS];
  const validCatIds = new Set<string>([
    "wardrobe",
    "stickers",
    ...input.galleryConfig.categories.map((c) => c.id)
  ]);
  const catNameToId = new Map<string, string>([
    ["衣橱立绘", "wardrobe"],
    ["衣橱", "wardrobe"],
    ["立绘", "wardrobe"],
    ["wardrobe", "wardrobe"],
    ["表情包", "stickers"],
    ["贴纸", "stickers"],
    ["stickers", "stickers"],
    ["sticker", "stickers"]
  ]);
  for (const cat of input.galleryConfig.categories) {
    catNameToId.set(cat.id.toLowerCase(), cat.id);
    catNameToId.set(cat.name.toLowerCase(), cat.id);
  }

  const categoryDescriptions = [
    '- "stickers": 表情包 / Q版贴纸 / 情绪反应图 / 带文字梗图',
    '- "wardrobe": 角色立绘 / 换装穿搭 / 精美人像 / 壁纸',
    ...input.galleryConfig.categories.map(
      (cat) => `- "${cat.id}": ${cat.name}${cat.description ? `（${cat.description}）` : ""}`
    )
  ].join("\n");

  const personaName = input.persona?.displayName || input.persona?.name || "角色";
  const systemPrompt =
    mode === "stickers"
      ? [
          "You are CloudSoul's sticker pack organizer.",
          "Inspect each numbered sticker image carefully (expression, gesture, caption text if any, vibe) and return strict JSON.",
          'Output ONLY one JSON object (no markdown fences): {"items":[{"index":1,"moods":["开心","贴贴"],"summary":"不超过20字的中文画面描述"}]}',
          "Rules:",
          `- Prefer 1 to 3 concise Chinese emotion keywords from this existing mood palette when fitting: ${moodsList.join("、")}.`,
          "- You may add a short new 2-4 Chinese char emotion keyword only if none of the existing moods fit well.",
          "- summary should briefly describe the expression/action in Chinese.",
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
      text: `请为「${personaName}」的资源库识别以下共 ${normalized.length} 张图片，并严格按编号顺序返回 JSON：`
    }
  ];
  for (let i = 0; i < normalized.length; i += 1) {
    userContent.push({ type: "text", text: `[图片 ${i + 1}] 文件名：${normalized[i].filename}` });
    userContent.push({ type: "image_url", image_url: { url: normalized[i].dataUrl } });
  }

  let lastErr = "模型端点均不可用";
  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35_000);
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
            { role: "system", content: systemPrompt },
            { role: "user", content: userContent }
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
      const parsed = parseClassificationJson(content);
      if (!parsed || parsed.length === 0) {
        lastErr = "模型返回内容无法解析为 JSON";
        continue;
      }

      const byIndex = new Map<number, Record<string, unknown>>();
      for (let i = 0; i < parsed.length; i += 1) {
        const entry = parsed[i];
        const rawIdx = Number(entry.index);
        const idx =
          Number.isInteger(rawIdx) && rawIdx >= 1 && rawIdx <= normalized.length ? rawIdx - 1 : i;
        if (!byIndex.has(idx)) byIndex.set(idx, entry);
      }

      const resolvedItems: DesktopClassifiedItem[] = normalized.map((item, idx) => {
        const fb = fallbackItems[idx];
        const entry = byIndex.get(idx);
        if (!entry) return fb;

        let category = mode === "stickers" ? "stickers" : fb.category;
        if (mode === "auto" && typeof entry.category === "string") {
          const rawCat = entry.category.trim();
          if (validCatIds.has(rawCat)) {
            category = rawCat;
          } else {
            const mapped = catNameToId.get(rawCat.toLowerCase());
            if (mapped && validCatIds.has(mapped)) category = mapped;
          }
        }

        const moods = sanitizeShortLabels(entry.moods, 4, 20).filter((m) => !STICKER_TAG_RE.test(m));
        const rawTags = sanitizeShortLabels(entry.tags, 6, 20).filter((t) => !STICKER_TAG_RE.test(t));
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
        endpointName: endpoint.name || endpoint.model,
        model: endpoint.model
      };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    items: fallbackItems,
    source: "fallback",
    warning: `AI 视觉识别暂不可用（${lastErr}），已按文件名生成建议，可手动微调`
  };
}
