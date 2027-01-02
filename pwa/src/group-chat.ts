import { BackgroundPolicyError, backgroundEndpoints, reserveBackgroundCall } from "./background-policy.ts";
import type { BackgroundPurpose } from "./config.ts";
import { resolveAutoMemoryPermission } from "./vault.ts";
/**
 * CloudSoul PWA Multi-Persona Group Chat Director & Single-SSE Relay Engine.
 *
 * Key guarantees:
 * 1. Strict Per-Persona Vault Isolation: when Speaker A generates her reply, ONLY A's
 *    persona card, A's core memories, A's outfit, A's sticker catalog, and the subset
 *    of A's own directional `socialLinks` pointing to present group members are injected.
 *    Private chats / memories of other members are NEVER read or leaked.
 * 2. Natural Turn Scheduling: explicit `@name` mentions take absolute priority; otherwise
 *    a lightweight director (reusing summaryEndpointId / flash endpoint) selects 1..N
 *    most fitting speakers in ~0.3s, with deterministic fallback if the director fails.
 * 3. Single SSE Stream Sequential Relay: speakers generate one after another so Speaker B
 *    naturally reacts to what Speaker A just said, emitting `plan` -> `speaker_start` ->
 *    `delta` -> `speaker_done` -> ... -> `done`.
 */

import {
  resolveExpressionConfig,
  type PwaLlmEndpoint,
  type PwaRuntimeConfig
} from "./config.ts";
import {
  BubbleSplitFilter,
  EmojiStripFilter,
  MemoryTagFilter,
  StickerTagFilter,
  buildAutoMemoryInstruction,
  buildCompletionsUrl,
  buildDailyStatusPromptSection,
  buildExpressionStyleSection,
  buildOutfitPromptSection,
  buildStickerInstruction,
  postChatCompletionWithFallback,
  stickerChanceForTurn,
  stripHistoricalStageDirections,
  stripSystemEmojis,
  extractDelta,
  extractMessageContent,
  extractStickerCatalog,
  formatCompactLocalTime,
  orderCandidateEndpoints,
  type BubbleSplitOutput,
  type ChatStyleHint,
  type IncomingChatImage,
  type IncomingChatSticker,
  type MemoryProposal
} from "./chat.ts";
import {
  listGroups,
  loadGroupSession,
  type PwaGroupAutoMemoryRef,
  type PwaGroupMessage,
  type PwaGroupMessageQuote,
  type PwaGroupSession
} from "./groups.ts";
import {
  readPersonaDirectory,
  type PersonaDirectoryEntry
} from "./projections.ts";
import {
  createUlid,
  loadPersonaCard,
  readSocialGraph,
  saveSocialGraph,
  type HydratedVault,
  type MemoryItem,
  type PersonaCard,
  type PersonaDailyStatus,
  type PersonaOutfit,
  type PersonaSocialGraph,

  type PwaSessionImageRef,
  type PwaSessionStickerRef
} from "./vault.ts";

/**
 * Lightweight Stage-1 group member descriptor for speaker scheduling & roster context.
 * Strictly excludes `systemPrompt`, `anchorSummary`, and any private memory content.
 */
export interface GroupMemberDescriptor {
  personaId: string;
  name: string;
  displayName: string;
  aliases: string[];
  publicDescription?: string;
}

export interface GroupMemberContext {
  personaId: string;
  vault: HydratedVault;
  socialGraph: PersonaSocialGraph;
  outfit?: PersonaOutfit | null;
  dailyStatus?: PersonaDailyStatus | null;
}

export type GroupMemberInput = GroupMemberContext | GroupMemberDescriptor;

function isGroupMemberContext(member: GroupMemberInput): member is GroupMemberContext {
  return "vault" in member && Boolean(member.vault?.persona);
}

/**
 * Build a safe public descriptor from a directory entry, persona card, or hydrated context.
 * NEVER falls back to `systemPrompt` or `anchorSummary`.
 */
export function toGroupMemberDescriptor(
  input: GroupMemberInput | PersonaDirectoryEntry | PersonaCard
): GroupMemberDescriptor {
  if ("aliases" in input && "personaId" in input && !("vault" in input)) {
    const displayName = (input.displayName || input.name || input.personaId).trim();
    const name = (input.name || displayName).trim();
    const aliases = Array.from(
      new Set([displayName, name, input.personaId, ...(input.aliases || [])].map((s) => (s || "").trim()).filter(Boolean))
    );
    const publicDescription = (input.publicDescription || "").replace(/\s+/g, " ").trim().slice(0, 120);
    return {
      personaId: input.personaId,
      name,
      displayName,
      aliases,
      ...(publicDescription ? { publicDescription } : {})
    };
  }

  const card: PersonaDirectoryEntry | PersonaCard =
    "vault" in input && Boolean((input as GroupMemberContext).vault?.persona)
      ? (input as GroupMemberContext).vault.persona
      : (input as PersonaDirectoryEntry | PersonaCard);
  const displayName = (card.displayName || card.name || card.id).trim();
  const name = (card.name || displayName).trim();
  const aliases = Array.from(new Set([displayName, name, card.id].map((s) => (s || "").trim()).filter(Boolean)));
  const rawDesc = (card.description || "").replace(/\s+/g, " ").trim();
  const tagFallback =
    !rawDesc && Array.isArray(card.tags) && card.tags.length > 0
      ? `标签：${card.tags.filter((t: string) => typeof t === "string" && t.trim()).slice(0, 5).join("、")}`
      : "";
  const publicDescription = (rawDesc || tagFallback).slice(0, 120);
  return {
    personaId: card.id,
    name,
    displayName,
    aliases,
    ...(publicDescription ? { publicDescription } : {})
  };
}

export interface GroupChatRequestBody {
  messageId?: string;
  autoMemoryEnabled?: boolean;
  content?: string;
  images?: IncomingChatImage[];
  stickers?: IncomingChatSticker[];
  quote?: PwaGroupMessageQuote;
  continueOnly?: boolean;
  /** Optional explicit speaker override (e.g. regenerate one specific member's reply). */
  targetSpeakerId?: string;
  endpointId?: string;
  localTime?: string;
  /** Optional per-request quick style override (e.g. concise retry without stage directions). */
  styleHint?: ChatStyleHint;
}

export type GroupTurnRole = "lead" | "riff" | "react";

export interface GroupSpeakerTurn {
  personaId: string;
  role: GroupTurnRole;
}

function assignFallbackRoles(ids: string[]): GroupSpeakerTurn[] {
  return ids.map((personaId, index) => ({
    personaId,
    role: index === 0 ? "lead" : index === 1 ? "riff" : "react"
  }));
}

function normalizeTurnRole(raw: unknown, index: number): GroupTurnRole {
  if (raw === "lead" || raw === "riff" || raw === "react") return raw;
  return index === 0 ? "lead" : index === 1 ? "riff" : "react";
}

interface TransientGroupImage extends PwaSessionImageRef {
  dataUrl?: string;
}

interface RuntimeGroupMessage extends PwaGroupMessage {
  transientImages?: TransientGroupImage[];
}

function sanitizeIncomingGroupImages(raw: unknown): TransientGroupImage[] {
  if (!Array.isArray(raw)) return [];
  const out: TransientGroupImage[] = [];
  for (const item of raw.slice(0, 4)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const dataUrl =
      typeof rec.dataUrl === "string" &&
      /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(rec.dataUrl.trim()) &&
      rec.dataUrl.trim().length <= 4 * 1024 * 1024
        ? rec.dataUrl.trim()
        : undefined;
    const sha256 =
      typeof rec.sha256 === "string" && /^[a-f0-9]{64}$/i.test(rec.sha256.trim())
        ? rec.sha256.trim().toLowerCase()
        : undefined;
    const assetId = typeof rec.assetId === "string" && rec.assetId.trim() ? rec.assetId.trim().slice(0, 200) : undefined;
    const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim().slice(0, 180) : undefined;
    const summary =
      typeof rec.summary === "string" && rec.summary.trim() ? rec.summary.trim().slice(0, 400) : undefined;
    if (!dataUrl && !sha256 && !assetId) continue;
    out.push({
      ...(dataUrl ? { dataUrl } : {}),
      ...(name ? { name } : {}),
      ...(assetId ? { assetId } : {}),
      ...(sha256 ? { sha256 } : {}),
      ...(summary ? { summary } : {})
    });
  }
  return out;
}

function sanitizeIncomingGroupStickers(raw: unknown): PwaSessionStickerRef[] {
  if (!Array.isArray(raw)) return [];
  const out: PwaSessionStickerRef[] = [];
  for (const item of raw.slice(0, 2)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const assetId = typeof rec.assetId === "string" ? rec.assetId.trim().slice(0, 200) : "";
    if (!assetId) continue;
    out.push({
      assetId,
      ...(typeof rec.sha256 === "string" && /^[a-f0-9]{64}$/i.test(rec.sha256.trim())
        ? { sha256: rec.sha256.trim().toLowerCase() }
        : {}),
      ...(typeof rec.label === "string" && rec.label.trim()
        ? { label: rec.label.trim().slice(0, 120) }
        : {})
    });
  }
  return out;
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

function pickLightEndpoint(config: PwaRuntimeConfig, purpose: BackgroundPurpose): PwaLlmEndpoint | null {
  const enabled = backgroundEndpoints(config, purpose);
  if (enabled.length === 0) return null;
  if (config.summaryEndpointId?.trim()) {
    const chosen = enabled.find((e) => e.id === config.summaryEndpointId!.trim());
    if (chosen) return chosen;
  }
  const flash = enabled.find((e) => /flash|lite|mini|turbo/i.test(e.model));
  return flash || enabled[0];
}

export function extractMentionedMemberIds(
  text: string,
  members: GroupMemberInput[]
): string[] {
  const raw = String(text || "");
  if (!raw.includes("@")) return [];
  const matches: Array<{ index: number; id: string }> = [];
  const lower = raw.toLowerCase();
  for (const m of members) {
    const desc = toGroupMemberDescriptor(m);
    let bestIdx = -1;
    for (const alias of desc.aliases) {
      const needle = `@${alias.toLowerCase()}`;
      const pos = lower.indexOf(needle);
      if (pos >= 0 && (bestIdx < 0 || pos < bestIdx)) bestIdx = pos;
    }
    if (bestIdx >= 0) matches.push({ index: bestIdx, id: desc.personaId });
  }
  matches.sort((a, b) => a.index - b.index);
  return matches.map((m) => m.id);
}

function fallbackPickSpeakers(
  members: GroupMemberInput[],
  history: PwaGroupMessage[],
  maxSpeakers: number,
  continueOnly: boolean
): string[] {
  if (members.length === 0) return [];
  const count = Math.max(1, Math.min(maxSpeakers, members.length));
  const lastAssistant = [...history].reverse().find((m) => m.role === "assistant" && m.speakerPersonaId);
  const lastId = lastAssistant?.speakerPersonaId || "";
  const ordered = members.map((m) => m.personaId);
  if (lastId && ordered.length > 1) {
    const idx = ordered.indexOf(lastId);
    if (idx >= 0) {
      const rotated = [...ordered.slice(idx + 1), ...ordered.slice(0, idx)];
      if (!continueOnly) rotated.push(lastId);
      return rotated.slice(0, count);
    }
  }
  return ordered.slice(0, count);
}

/**
 * Lightweight Group Turn Director (Stage 1):
 * - Explicit `@mentions` or `targetSpeakerId` bypass LLM scheduling cleanly (bounded to <= 3).
 * - Otherwise asks an authorized background model using ONLY public member descriptors
 *   (NEVER `systemPrompt` or `anchorSummary`).
 */
export async function pickGroupSpeakerTurns(
  config: PwaRuntimeConfig,
  group: PwaGroupSession,
  members: GroupMemberInput[],
  history: PwaGroupMessage[],
  options: {
    userContent?: string;
    continueOnly?: boolean;
    targetSpeakerId?: string;
    signal?: AbortSignal;
  },
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<GroupSpeakerTurn[]> {
  const descriptors = members.map(toGroupMemberDescriptor);
  const validIds = new Set(descriptors.map((m) => m.personaId));
  if (options.targetSpeakerId && validIds.has(options.targetSpeakerId)) {
    return [{ personaId: options.targetSpeakerId, role: "lead" }];
  }
  const maxSpeakers = Math.max(1, Math.min(3, group.maxSpeakersPerTurn || 2));

  if (!options.continueOnly && options.userContent) {
    const mentioned = extractMentionedMemberIds(options.userContent, descriptors);
    if (mentioned.length > 0) {
      // Bound explicit @mentions to the hard 1..3 speaker budget.
      return assignFallbackRoles(mentioned.slice(0, maxSpeakers));
    }
  }

  const lightEp = pickLightEndpoint(config, "group_director");
  if (!lightEp || descriptors.length <= 1) {
    return assignFallbackRoles(fallbackPickSpeakers(descriptors, history, maxSpeakers, Boolean(options.continueOnly)));
  }

  const rosterLines = descriptors.map((d) => {
    const desc = d.publicDescription || "群聊成员";
    return `- id="${d.personaId}" 名字="${d.displayName}"：${desc}`;
  });

  const recentLines = history.slice(-6).map((m) => {
    const who = m.role === "user" ? "用户" : m.speakerName || m.speakerPersonaId || "成员";
    return `${who}：${m.content.replace(/\s+/g, " ").trim().slice(0, 90)}`;
  });
  if (!options.continueOnly && options.userContent) {
    recentLines.push(`用户：${options.userContent.replace(/\s+/g, " ").trim().slice(0, 120)}`);
  }

  const lastSpeakerId =
    [...history].reverse().find((m) => m.role === "assistant" && m.speakerPersonaId)?.speakerPersonaId || "";

  const directorSystem = [
    "你是多人设群聊的发言导演，只负责决定接下来由哪 1 到 " + maxSpeakers + " 位成员按顺序发言，以及各自的发言节奏角色。",
    "角色说明：",
    '- "lead"：本轮主回应（自然正面接话或抛新话题）。',
    '- "riff"：紧接前一位后的短插嘴、接梗、吐槽或轻吃醋（不重复主话题开场白）。',
    '- "react"：极短起哄、附和或情绪反应。',
    "规则：",
    `1. 从成员列表中挑选最适合回应当前话题的 1~${maxSpeakers} 位，不要让全员机械轮流复读。`,
    options.continueOnly
      ? `2. 当前是「继续聊一轮」模式：优先选还没发言或能自然接茬拌嘴的成员，第一位尽量不要重复上一位（${lastSpeakerId || "无"}）。`
      : "2. 结合成员性格与话题相关性决定谁先主回应（lead），以及是否需要第二位顺口接梗（riff）或短附和（react）。",
    '3. 只输出严格 JSON：{"turns":[{"id":"personaId1","role":"lead"},{"id":"personaId2","role":"riff"}]}，不要解释或代码块。'
  ].join("\n");

  const directorUser = [
    `群名：${group.name}`,
    group.scenePrompt ? `群场景：${group.scenePrompt}` : "",
    "群成员：",
    ...rosterLines,
    "最近发言：",
    ...(recentLines.length > 0 ? recentLines : ["（群聊刚开场）"])
  ]
    .filter(Boolean)
    .join("\n");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (lightEp.apiKey?.trim()) headers.authorization = `Bearer ${lightEp.apiKey.trim()}`;
    await reserveBackgroundCall(config, "group_director", lightEp.id);
    const resp = await fetchImpl(buildCompletionsUrl(lightEp.baseUrl), {
      redirect: "error",
      method: "POST",
      headers,
      body: JSON.stringify({
        model: lightEp.model,
        stream: false,
        temperature: 0.35,
        max_tokens: 160,
        messages: [
          { role: "system", content: directorSystem },
          { role: "user", content: directorUser }
        ]
      }),
      signal: controller.signal
    });
    if (!resp.ok) {
      return assignFallbackRoles(fallbackPickSpeakers(descriptors, history, maxSpeakers, Boolean(options.continueOnly)));
    }
    const payload = (await resp.json()) as unknown;
    const rawText = extractMessageContent(payload).trim();
    const first = rawText.indexOf("{");
    const last = rawText.lastIndexOf("}");
    if (first >= 0 && last > first) {
      const parsed = JSON.parse(rawText.slice(first, last + 1)) as {
        turns?: unknown;
        speakers?: unknown;
      };
      if (Array.isArray(parsed.turns)) {
        const picked: GroupSpeakerTurn[] = [];
        const seen = new Set<string>();
        for (const item of parsed.turns) {
          if (!item || typeof item !== "object") continue;
          const rec = item as { id?: unknown; personaId?: unknown; role?: unknown };
          const id = typeof rec.id === "string" ? rec.id : typeof rec.personaId === "string" ? rec.personaId : "";
          if (id && validIds.has(id) && !seen.has(id)) {
            seen.add(id);
            picked.push({ personaId: id, role: normalizeTurnRole(rec.role, picked.length) });
            if (picked.length >= maxSpeakers) break;
          }
        }
        if (picked.length > 0) return picked;
      }
      if (Array.isArray(parsed.speakers)) {
        const picked: string[] = [];
        for (const id of parsed.speakers) {
          if (typeof id === "string" && validIds.has(id) && !picked.includes(id)) {
            picked.push(id);
            if (picked.length >= maxSpeakers) break;
          }
        }
        if (picked.length > 0) return assignFallbackRoles(picked);
      }
    }
  } catch {
    // Graceful deterministic fallback
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
  return assignFallbackRoles(fallbackPickSpeakers(descriptors, history, maxSpeakers, Boolean(options.continueOnly)));
}

export async function pickGroupSpeakers(
  config: PwaRuntimeConfig,
  group: PwaGroupSession,
  members: GroupMemberInput[],
  history: PwaGroupMessage[],
  options: {
    userContent?: string;
    continueOnly?: boolean;
    targetSpeakerId?: string;
    signal?: AbortSignal;
  },
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<string[]> {
  const turns = await pickGroupSpeakerTurns(config, group, members, history, options, fetchImpl);
  return turns.map((t) => t.personaId);
}

/**
 * Strictly isolated per-speaker group system prompt:
 * injects ONLY this speaker's own vault + ONLY the directional social links pointing to
 * other members currently present in the group. Other members only require lightweight descriptors.
 */
export function buildGroupMemberSystemPrompt(
  speaker: GroupMemberContext,
  group: PwaGroupSession,
  allMembers: GroupMemberInput[],
  config: PwaRuntimeConfig,
  requestEnabled?: boolean,
  stickerChance = stickerChanceForTurn(config, speaker.personaId, true),
  options?: { turnRole?: GroupTurnRole; styleHint?: ChatStyleHint }
): string {
  const { persona } = speaker.vault;
  const selfName = persona.displayName || persona.name;
  const coreMemories = speaker.vault.memories.filter((m) => !m.archived && m.layer === "core");
  const allDescriptors = allMembers.map(toGroupMemberDescriptor);
  const otherMembers = allDescriptors.filter((m) => m.personaId !== speaker.personaId);
  const otherIds = new Set(otherMembers.map((m) => m.personaId));
  const otherNameMap = new Map(otherMembers.map((m) => [m.personaId, m.displayName]));

  const sections: string[] = [];
  sections.push((persona.chatSystemPrompt?.trim() || persona.systemPrompt || "").trim());

  if (coreMemories.length > 0) {
    sections.push(
      `## Core Memories\n${coreMemories.map((m) => `### ${m.title}\n${m.content.trim()}`).join("\n\n")}`
    );
  }

  if (persona.relationship) {
    const rel = persona.relationship;
    sections.push(
      [
        "## 你与用户的羁绊",
        `- 关系：${rel.relationshipLabel}（亲密度 ${rel.intimacy}/100）`,
        rel.mood ? `- 当前心情：${rel.mood}` : ""
      ]
        .filter(Boolean)
        .join("\n")
    );
  }

  // Only inject directional social links targeting members present in THIS group
  const relevantLinks = (speaker.socialGraph?.links || []).filter((l) =>
    otherIds.has(l.targetPersonaId)
  );
  if (relevantLinks.length > 0) {
    const linkLines = relevantLinks.map((l) => {
      const targetName = otherNameMap.get(l.targetPersonaId) || l.targetPersonaId;
      const call = l.callsign ? `（你平时称呼对方「${l.callsign}」）` : "";
      const note = l.attitude ? `：${l.attitude}` : "";
      return `- 对 **${targetName}**${call} [${l.relationLabel} · 熟悉度 ${l.familiarity}/100]${note}`;
    });
    sections.push(`## 你对在场群成员的主观印象与关系\n${linkLines.join("\n")}`);
  }

  const expression = resolveExpressionConfig(config, persona.id);
  const autoMemory = group.privacy?.allowPrivateAutoMemory === true && resolveAutoMemoryPermission(persona, config.features.allowAutoMemoryCard, requestEnabled).effectiveEnabled;
  sections.push(
    buildExpressionStyleSection(expression, autoMemory, persona.autoMemory, {
      isGroup: true,
      styleHint: options?.styleHint
    })
  );

  const stickerList = extractStickerCatalog(speaker.vault.assets);
  const stickerSec = buildStickerInstruction(stickerList, stickerChance);
  if (stickerSec) sections.push(stickerSec);

  const outfitSec = buildOutfitPromptSection(speaker.outfit, speaker.vault.assets);
  if (outfitSec) sections.push(outfitSec);

  const dailySec = buildDailyStatusPromptSection(speaker.dailyStatus);
  if (dailySec) sections.push(dailySec);

  if (autoMemory) {
    sections.push(
      `${buildAutoMemoryInstruction()}\nGroup rule: only save moments genuinely important to YOU personally (promises, deep feelings, key plans, new preferences), written strictly from ${selfName}'s own subjective perspective with tag "群聊"; omit for ordinary chatter.`
    );
  }

  const rosterLines = allDescriptors.map((m) => {
    if (m.personaId === speaker.personaId) {
      return `- ${m.displayName}（你自己）`;
    }
    const desc = m.publicDescription ? `：${m.publicDescription.slice(0, 80)}` : "";
    return `- ${m.displayName}${desc}`;
  });

  const paceRule =
    options?.turnRole === "react"
      ? "- 本轮发言定位（短反应）：只需一句极短起哄、附和或轻吐槽（约 5–18 字，或配合表情包），点到为止，绝不展开长文。"
      : options?.turnRole === "riff"
        ? "- 本轮发言定位（短插嘴/接梗）：顺着刚才那句直接接梗、拆台或轻吐槽（约 10–35 字为主），不要把用户刚才的话重新客套一遍。"
        : "- 本轮发言定位（主回应）：正面接住话题或顺手抛个话茬，自然轻快（约 20–55 字为主），给群友和用户留接话空间。";

  sections.push(
    [
      `## 群聊房间规则（你正在手机群聊「${group.name}」中）`,
      `- 在场成员（含用户，请严格尊重每位成员的公开设定，不要弄错物种或身份）：`,
      `- 用户`,
      ...rosterLines,
      group.scenePrompt ? `- 当前群场景/氛围：${group.scenePrompt}` : "",
      `- 你只能以「${selfName}」本人的口吻发手机群聊消息；绝不要代替用户或其他群成员发言，也不要在开头写「${selfName}：」或名字前缀。`,
      paceRule,
      `- 像真实熟人群聊一样顺着接话、互动、轻吐槽或微吃醋；不要像开会轮流念发言稿，更不要写跨空间的物理碰撞动作。`
    ]
      .filter(Boolean)
      .join("\n")
  );

  if (group.rollingSummary?.trim()) {
    sections.push(`## 群聊前情摘要\n${group.rollingSummary.trim()}`);
  }

  return sections.join("\n\n");
}

function buildGroupUpstreamMessages(
  systemPrompt: string,
  speakerId: string,
  history: RuntimeGroupMessage[],
  localTime?: string,
  options?: { stripStageDirections?: boolean; stripEmojis?: boolean }
): Array<Record<string, unknown>> {
  const recent = history.slice(-20);
  const compactTime = formatCompactLocalTime(localTime);
  const messages: Array<Record<string, unknown>> = [{ role: "system", content: systemPrompt }];

  const cleanHistoryText = (raw: string): string => {
    let out = raw;
    if (options?.stripStageDirections) out = stripHistoricalStageDirections(out);
    if (options?.stripEmojis) out = stripSystemEmojis(out, { preserveIfEmpty: true });
    return out;
  };

  for (let i = 0; i < recent.length; i += 1) {
    const m = recent[i];
    const quotePrefix = m.quote?.excerpt
      ? `[引用 ${m.quote.speakerName || "消息"}：${m.quote.excerpt}]\n`
      : "";
    if (m.role === "assistant" && m.speakerPersonaId === speakerId) {
      messages.push({ role: "assistant", content: cleanHistoryText(m.content) });
    } else if (m.role === "user") {
      const timeTag = i === recent.length - 1 && compactTime ? `[${compactTime}] ` : "";
      const stickerNotes = (m.stickers || [])
        .map((s) => `[发送了表情包：${s.label || "贴纸"}]`)
        .join(" ");
      const rawImgs = Array.isArray(m.transientImages)
        ? m.transientImages.filter((img) => Boolean(img.dataUrl))
        : [];
      const persistedImgNotes =
        rawImgs.length === 0 && Array.isArray(m.images) && m.images.length > 0
          ? m.images.map((img) => `[附带图片：${img.summary || img.name || "图片"}]`).join(" ")
          : "";
      const textBody = [m.content, stickerNotes, persistedImgNotes].filter(Boolean).join("\n").trim();
      const fullText = `${timeTag}${quotePrefix}[用户] ${textBody || "（发送了图片）"}`;
      if (rawImgs.length > 0) {
        messages.push({
          role: "user",
          content: [
            { type: "text", text: fullText },
            ...rawImgs.map((img) => ({
              type: "image_url",
              image_url: { url: img.dataUrl }
            }))
          ]
        });
      } else {
        messages.push({ role: "user", content: fullText });
      }
    } else {
      const otherName = m.speakerName || m.speakerPersonaId || "群友";
      const stickerNotes = (m.stickers || [])
        .map((s) => `[发送了表情包：${s.label || "贴纸"}]`)
        .join(" ");
      const rawOther = cleanHistoryText(m.content);
      const textBody = [rawOther, stickerNotes].filter(Boolean).join(" ").trim();
      messages.push({
        role: "user",
        content: `[群成员 ${otherName}] ${textBody}`
      });
    }
  }

  // Ensure the final turn prompts this speaker cleanly if the last message was her own
  const lastMsg = messages[messages.length - 1];
  if (!lastMsg || lastMsg.role === "assistant") {
    messages.push({
      role: "user",
      content: `${compactTime ? `[${compactTime}] ` : ""}[群聊提示] 请你接着大家刚才的话题自然聊一句。`
    });
  }
  return messages;
}

export interface CompletedGroupTurn {
  newMessages: PwaGroupMessage[];
  allMessages: PwaGroupMessage[];
  endpoint: PwaLlmEndpoint;
}

export async function streamGroupChat(
  config: PwaRuntimeConfig,
  group: PwaGroupSession,
  members: GroupMemberInput[],
  body: GroupChatRequestBody,
  options?: {
    signal?: AbortSignal;
    /** Stage-2 lazy hydration: invoked ONLY for members actually selected to speak. */
    hydrateMember?: (personaId: string) => Promise<GroupMemberContext | null>;
    onAutoSaveMemory?: (personaId: string, proposal: MemoryProposal) => Promise<MemoryItem | null>;
    onCompleted?: (turn: CompletedGroupTurn) => void | Promise<void>;
    fetchImpl?: typeof fetch;
  }
): Promise<Response> {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const candidates = orderCandidateEndpoints(config, body.endpointId);
  if (candidates.length === 0) {
    return jsonError(503, "请先在桌面端配置可用的 LLM 端点", "LLM_NOT_CONFIGURED");
  }
  if (members.length === 0) {
    return jsonError(400, "群聊中没有可用的人设成员", "NO_MEMBERS");
  }

  const continueOnly = body.continueOnly === true;
  const userContent = typeof body.content === "string" ? body.content.trim().slice(0, 12_000) : "";
  const incomingImages = sanitizeIncomingGroupImages(body.images);
  const incomingStickers = sanitizeIncomingGroupStickers(body.stickers);
  const hasUserPayload = Boolean(userContent) || incomingImages.length > 0 || incomingStickers.length > 0;
  if (!continueOnly && !hasUserPayload && !body.targetSpeakerId) {
    return jsonError(400, "消息不能为空", "EMPTY_MESSAGE");
  }

  const descriptors = members.map(toGroupMemberDescriptor);
  const preHydratedMap = new Map<string, GroupMemberContext>();
  for (const m of members) {
    if (isGroupMemberContext(m)) preHydratedMap.set(m.personaId, m);
  }
  const workingHistory: RuntimeGroupMessage[] = [...group.messages];
  const createdMessages: PwaGroupMessage[] = [];

  if (!continueOnly && hasUserPayload) {
    const now = Date.now();
    const persistedImages: PwaSessionImageRef[] = incomingImages.map((img) => ({
      ...(img.name ? { name: img.name } : {}),
      ...(img.assetId ? { assetId: img.assetId } : {}),
      ...(img.sha256 ? { sha256: img.sha256 } : {}),
      ...(img.summary ? { summary: img.summary } : {}),
      ...(!img.assetId && !img.sha256 ? { omitted: true } : {})
    }));
    const userMsg: PwaGroupMessage = {
      id: typeof body.messageId === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(body.messageId) ? body.messageId : `gu-${createUlid(now).toLowerCase()}`,
      role: "user",
      content: userContent,
      ts: now,
      ...(persistedImages.length > 0 ? { images: persistedImages } : {}),
      ...(incomingStickers.length > 0 ? { stickers: incomingStickers } : {}),
      ...(body.quote?.excerpt
        ? {
            quote: {
              ...(body.quote.id ? { id: String(body.quote.id).slice(0, 120) } : {}),
              ...(body.quote.speakerName ? { speakerName: String(body.quote.speakerName).slice(0, 60) } : {}),
              excerpt: String(body.quote.excerpt).trim().slice(0, 240)
            }
          }
        : {})
    };
    const runtimeUserMsg: RuntimeGroupMessage = {
      ...userMsg,
      ...(incomingImages.length > 0 ? { transientImages: incomingImages } : {})
    };
    workingHistory.push(runtimeUserMsg);
    createdMessages.push(userMsg);
  }

  const directorHint =
    userContent ||
    (incomingStickers.length > 0
      ? `[用户发送了表情包：${incomingStickers.map((s) => s.label || "贴纸").join("、")}]`
      : incomingImages.length > 0
        ? `[用户发送了 ${incomingImages.length} 张图片]`
        : "");

  // Stage 1: select speakers & pacing roles using ONLY lightweight public descriptors (0 vault replays).
  const candidateTurns = await pickGroupSpeakerTurns(
    config,
    group,
    descriptors,
    group.messages,
    {
      userContent: directorHint,
      continueOnly,
      targetSpeakerId: body.targetSpeakerId,
      signal: options?.signal
    },
    fetchImpl
  );
  if (candidateTurns.length === 0) {
    return jsonError(400, "无法调度群聊发言成员", "NO_SPEAKERS");
  }

  // Stage 2: hydrate full Vault + socialGraph + outfit + dailyStatus ONLY for actual speakers.
  const memberMap = new Map<string, GroupMemberContext>();
  const hydratedResults = await Promise.all(
    candidateTurns.map(async (turn) => {
      const pre = preHydratedMap.get(turn.personaId);
      if (pre) return pre;
      if (options?.hydrateMember) return options.hydrateMember(turn.personaId);
      return null;
    })
  );
  for (const hydrated of hydratedResults) {
    if (hydrated) memberMap.set(hydrated.personaId, hydrated);
  }
  const speakerTurns = candidateTurns.filter((turn) => memberMap.has(turn.personaId));
  if (speakerTurns.length === 0) {
    return jsonError(400, "群聊中没有可用的人设成员", "NO_MEMBERS");
  }
  const styleHint: ChatStyleHint | undefined =
    body.styleHint === "brief_no_stage" ? "brief_no_stage" : undefined;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: Record<string, unknown>) => {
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
          // ignore
        }
      };

      let usedEndpoint = candidates[0];
      try {
        send({
          type: "plan",
          groupId: group.id,
          userMessage: createdMessages[0] || null,
          speakers: speakerTurns.map((turn) => {
            const p = memberMap.get(turn.personaId)?.vault.persona;
            return { personaId: turn.personaId, displayName: p?.displayName || p?.name || turn.personaId, role: turn.role };
          })
        });

        for (let si = 0; si < speakerTurns.length; si += 1) {
          if (options?.signal?.aborted) break;
          const { personaId: pid, role: turnRole } = speakerTurns[si];
          const member = memberMap.get(pid);
          if (!member) continue;
          const displayName = member.vault.persona.displayName || member.vault.persona.name;
          const msgId = `ga-${createUlid(Date.now() + si).toLowerCase()}`;

          send({
            type: "speaker_start",
            personaId: pid,
            displayName,
            messageId: msgId,
            index: si,
            total: speakerTurns.length
          });

          const speakerExpr = resolveExpressionConfig(config, pid);
          const effectiveStageLevel = styleHint === "brief_no_stage" ? "none" : speakerExpr.stageDirectionLevel;
          const burstEnabled = styleHint !== "brief_no_stage" && speakerExpr.replyCadence === "burst";
          const autoMemory = group.privacy?.allowPrivateAutoMemory === true && resolveAutoMemoryPermission(
            member.vault.persona, config.features.allowAutoMemoryCard, body.autoMemoryEnabled
          ).effectiveEnabled;
          const chance = stickerChanceForTurn(config, pid, true);
          const systemPrompt = buildGroupMemberSystemPrompt(
            member,
            group,
            descriptors,
            config,
            body.autoMemoryEnabled,
            chance,
            { turnRole, styleHint }
          );
          const upstreamMessages = buildGroupUpstreamMessages(
            systemPrompt,
            pid,
            workingHistory,
            body.localTime,
            {
              stripStageDirections: effectiveStageLevel === "none",
              stripEmojis: speakerExpr.emojiPolicy !== "allow"
            }
          );
          const stickerItems = chance ? extractStickerCatalog(member.vault.assets) : [];
          const stickerCatalog = new Map(stickerItems.map((s) => [s.id, s]));
          const stickerAliasMap = new Map(stickerItems.map((s) => [s.code.toLowerCase(), s.id]));
          const memoryFilter = new MemoryTagFilter(autoMemory);
          const stickerFilter = new StickerTagFilter({
            allowedIds: stickerCatalog.keys(),
            aliasMap: stickerAliasMap
          });
          const emojiFilter = new EmojiStripFilter(speakerExpr.emojiPolicy === "ban");
          const bubbleFilter = new BubbleSplitFilter({ enabled: burstEnabled });
          const matchedStickerIds: string[] = [];
          const collectedProposals: MemoryProposal[] = [];

          let speakerText = "";
          let speakerDone = false;
          let lastErr = "所有模型端点均不可用";

          const emitBubbleEvents = (events: BubbleSplitOutput[]) => {
            for (const ev of events) {
              if (ev.type === "break") {
                send({ type: "bubble_break", personaId: pid, messageId: msgId });
              } else if (ev.text) {
                speakerText += ev.text;
                send({ type: "delta", personaId: pid, messageId: msgId, delta: ev.text });
              }
            }
          };

          for (const ep of candidates) {
            if (options?.signal?.aborted) break;
            const epController = new AbortController();
            const timeoutMs = Math.max(8000, config.llm.retryPolicy.requestTimeoutMs || 25000);
            const timer = setTimeout(() => epController.abort(), timeoutMs);
            const onAbort = () => epController.abort();
            options?.signal?.addEventListener("abort", onAbort, { once: true });

            try {
              const headers: Record<string, string> = {
                "content-type": "application/json",
                accept: "text/event-stream, application/json"
              };
              if (ep.apiKey?.trim()) headers.authorization = `Bearer ${ep.apiKey.trim()}`;
              const resp = await postChatCompletionWithFallback(
                fetchImpl,
                buildCompletionsUrl(ep.baseUrl),
                headers,
                {
                  model: ep.model,
                  stream: true,
                  messages: upstreamMessages
                },
                epController.signal,
                { temperature: 0.85 }
              );
              if (!resp.ok) {
                lastErr = `HTTP ${resp.status}`;
                continue;
              }
              usedEndpoint = ep;
              const emitClean = (rawChunk: string) => {
                const afterMem = memoryFilter.feed(rawChunk);
                for (const p of memoryFilter.takeProposals()) {
                  if (autoMemory) collectedProposals.push(p);
                }
                if (!afterMem) return;
                const safe = stickerFilter.feed(afterMem);
                for (const sid of stickerFilter.takeStickerIds()) {
                  if (!matchedStickerIds.includes(sid)) matchedStickerIds.push(sid);
                }
                if (safe) {
                  const emojiClean = emojiFilter.feed(safe);
                  if (emojiClean) emitBubbleEvents(bubbleFilter.feed(emojiClean));
                }
              };

              const ctype = (resp.headers.get("content-type") || "").toLowerCase();
              if (ctype.includes("text/event-stream") && resp.body) {
                const reader = resp.body.getReader();
                const decoder = new TextDecoder();
                let buf = "";
                let sawDone = false;
                while (!sawDone) {
                  const { value, done } = await reader.read();
                  if (done) break;
                  buf += decoder.decode(value, { stream: true });
                  const lines = buf.split(/\r?\n/);
                  buf = lines.pop() ?? "";
                  for (const line of lines) {
                    const trimmed = line.trim();
                    if (!trimmed.startsWith("data:")) continue;
                    const dataStr = trimmed.slice(5).trim();
                    if (!dataStr || dataStr === "[DONE]") {
                      if (dataStr === "[DONE]") sawDone = true;
                      break;
                    }
                    try {
                      const parsed = JSON.parse(dataStr) as unknown;
                      const d = extractDelta(parsed);
                      if (d.content) emitClean(d.content);
                    } catch {
                      // ignore malformed chunk
                    }
                  }
                }
              } else {
                const data = (await resp.json()) as unknown;
                const full = extractMessageContent(data);
                if (full) emitClean(full);
              }
              const memTail = memoryFilter.flush();
              for (const p of memoryFilter.takeProposals()) {
                if (autoMemory) collectedProposals.push(p);
              }
              if (memTail) {
                const safeFromTail = stickerFilter.feed(memTail);
                const emojiClean = safeFromTail ? emojiFilter.feed(safeFromTail) : "";
                if (emojiClean) emitBubbleEvents(bubbleFilter.feed(emojiClean));
              }
              const tail = stickerFilter.flush();
              for (const sid of stickerFilter.takeStickerIds()) {
                if (!matchedStickerIds.includes(sid)) matchedStickerIds.push(sid);
              }
              if (tail) {
                const emojiClean = emojiFilter.feed(tail);
                if (emojiClean) emitBubbleEvents(bubbleFilter.feed(emojiClean));
              }
              const emojiTail = emojiFilter.flush();
              if (emojiTail) emitBubbleEvents(bubbleFilter.feed(emojiTail));
              emitBubbleEvents(bubbleFilter.flush());
              speakerDone = true;
              break;
            } catch (err) {
              lastErr = err instanceof Error ? err.message : String(err);
              if (speakerText.length > 0) {
                speakerDone = true;
                break;
              }
            } finally {
              clearTimeout(timer);
              options?.signal?.removeEventListener("abort", onAbort);
            }
          }

          if (!speakerDone && !speakerText && matchedStickerIds.length === 0) {
            send({ type: "error", personaId: pid, error: `${displayName} 发言失败：${lastErr}` });
            continue;
          }

          // Auto-record any important memories strictly into THIS speaker's isolated vault
          const autoMemories: PwaGroupAutoMemoryRef[] = [];
          if (
            options?.onAutoSaveMemory &&
            autoMemory &&
            collectedProposals.length > 0
          ) {
            for (const prop of collectedProposals.slice(0, 2)) {
              try {
                const savedMem = await options.onAutoSaveMemory(pid, prop);
                if (savedMem) {
                  const ref: PwaGroupAutoMemoryRef = {
                    id: savedMem.id,
                    title: savedMem.title,
                    ...(savedMem.mood ? { mood: savedMem.mood } : {}),
                    ...(savedMem.tags?.length ? { tags: savedMem.tags.slice(0, 5) } : {})
                  };
                  autoMemories.push(ref);
                  send({
                    type: "memory_auto_saved",
                    personaId: pid,
                    displayName,
                    messageId: msgId,
                    memory: ref
                  });
                }
              } catch (error) {
                if ((error as { code?: string })?.code === "USER_MEMORY_PROTECTED") {
                  send({ type: "memory_proposal", personaId: pid, messageId: msgId, proposal: prop, needsProposal: true });
                }
                // Never disrupt group chat stream on best-effort memory archive
              }
            }
          }

          // Strip accidental self-prefix like "白洲月：" on the first bubble
          const prefixRe = new RegExp(`^(?:\\[?${displayName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]?\\s*[：:])\\s*`);
          const rawBubbles = bubbleFilter.finalizeBubbles();
          const cleanedBubbles = rawBubbles
            .map((b, idx) => (idx === 0 ? b.replace(prefixRe, "").trim() : b.trim()))
            .filter(Boolean);
          const cleanContent = cleanedBubbles.join("\n");
          const stickers: PwaSessionStickerRef[] = matchedStickerIds
            .map((sid) => stickerCatalog.get(sid))
            .filter((s): s is NonNullable<typeof s> => Boolean(s))
            .map((s) => ({
              assetId: s.id,
              sha256: s.sha256,
              label: s.cue
            }));

          const fallbackContent = cleanContent || (stickers.length > 0 ? "" : "嗯？");
          const assistantMsg: PwaGroupMessage = {
            id: msgId,
            role: "assistant",
            speakerPersonaId: pid,
            speakerName: displayName,
            content: fallbackContent,
            ...(cleanedBubbles.length >= 2 ? { bubbles: cleanedBubbles } : {}),
            ts: Date.now(),
            ...(stickers.length > 0 ? { stickers } : {}),
            ...(autoMemories.length > 0 ? { autoMemories } : {})
          };
          workingHistory.push(assistantMsg);
          createdMessages.push(assistantMsg);

          send({
            type: "speaker_done",
            personaId: pid,
            displayName,
            messageId: msgId,
            content: assistantMsg.content,
            ...(assistantMsg.bubbles ? { bubbles: assistantMsg.bubbles } : {}),
            stickers,
            autoMemories,
            ts: assistantMsg.ts
          });
        }

        if (createdMessages.length > 0 && options?.onCompleted) {
          await options.onCompleted({
            newMessages: createdMessages,
            allMessages: workingHistory,
            endpoint: usedEndpoint
          });
        }

        send({
          type: "done",
          groupId: group.id,
          newMessages: createdMessages,
          endpointId: usedEndpoint.id,
          endpointName: usedEndpoint.name,
          model: usedEndpoint.model
        });
      } catch (err) {
        send({
          type: "error",
          error: err instanceof Error ? err.message : String(err)
        });
      } finally {
        close();
      }
    }
  });

  return new Response(stream, { status: 200, headers: SSE_HEADERS });
}

export async function generateGroupRollingSummary(
  config: PwaRuntimeConfig,
  group: PwaGroupSession,
  chunk: PwaGroupMessage[],
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<string | null> {
  const ep = pickLightEndpoint(config, "group_summary");
  if (!ep || chunk.length === 0) return null;
  const transcript = chunk
    .map((m) => `${m.role === "user" ? "用户" : m.speakerName || m.speakerPersonaId || "成员"}：${m.content.slice(0, 180)}`)
    .join("\n");
  const prompt = [
    group.rollingSummary ? `已有前情摘要：\n${group.rollingSummary}` : "",
    `新增群聊片段（群名：${group.name}）：\n${transcript}`,
    "请将以上群聊浓缩成 180 字以内的中文前情摘要，保留关键话题、大家各自的态度/约定和好玩互动。只输出纯文本摘要。"
  ]
    .filter(Boolean)
    .join("\n\n");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (ep.apiKey?.trim()) headers.authorization = `Bearer ${ep.apiKey.trim()}`;
    await reserveBackgroundCall(config, "group_summary", ep.id);
    const resp = await fetchImpl(buildCompletionsUrl(ep.baseUrl), {
      redirect: "error",
      method: "POST",
      headers,
      body: JSON.stringify({
        model: ep.model,
        stream: false,
        temperature: 0.2,
        max_tokens: 320,
        messages: [
          { role: "system", content: "你是简洁精准的群聊记录整理助手。" },
          { role: "user", content: prompt }
        ]
      }),
      signal: controller.signal
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as unknown;
    const out = extractMessageContent(data).trim();
    return out ? out.slice(0, 1200) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function summarizeGroupToMemoryDraft(
  config: PwaRuntimeConfig,
  group: PwaGroupSession,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<{ title: string; content: string; mood: string; tags: string[] }> {
  const recent = group.messages.slice(-24);
  const transcript = recent
    .map((m) => `${m.role === "user" ? "用户" : m.speakerName || "成员"}：${m.content.slice(0, 220)}`)
    .join("\n");
  const fallback = {
    title: `群聊回顾 · ${group.name}`,
    content: transcript.slice(0, 800) || `在「${group.name}」里聊了一会儿。`,
    mood: "热闹开心",
    tags: ["群聊", group.name.slice(0, 16)]
  };
  const ep = pickLightEndpoint(config, "group_summary");
  if (!ep || recent.length === 0) return fallback;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14_000);
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (ep.apiKey?.trim()) headers.authorization = `Bearer ${ep.apiKey.trim()}`;
    await reserveBackgroundCall(config, "group_summary", ep.id);
    const resp = await fetchImpl(buildCompletionsUrl(ep.baseUrl), {
      redirect: "error",
      method: "POST",
      headers,
      body: JSON.stringify({
        model: ep.model,
        stream: false,
        temperature: 0.3,
        max_tokens: 450,
        messages: [
          {
            role: "system",
            content:
              '将群聊提炼成一条温馨手记草稿，只输出严格 JSON：{"title":"简洁标题","content":"120-260字回忆正文","mood":"2-4字心情","tags":["群聊","主题"]}'
          },
          { role: "user", content: `群名：${group.name}\n\n${transcript}` }
        ]
      }),
      signal: controller.signal
    });
    if (!resp.ok) return fallback;
    const raw = extractMessageContent(await resp.json()).trim();
    const first = raw.indexOf("{");
    const last = raw.lastIndexOf("}");
    if (first < 0 || last <= first) return fallback;
    const parsed = JSON.parse(raw.slice(first, last + 1)) as Record<string, unknown>;
    return {
      title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim().slice(0, 80) : fallback.title,
      content: typeof parsed.content === "string" && parsed.content.trim() ? parsed.content.trim().slice(0, 1500) : fallback.content,
      mood: typeof parsed.mood === "string" && parsed.mood.trim() ? parsed.mood.trim().slice(0, 16) : fallback.mood,
      tags: Array.isArray(parsed.tags)
        ? parsed.tags.map((t) => (typeof t === "string" ? t.trim().slice(0, 20) : "")).filter(Boolean).slice(0, 6)
        : fallback.tags
    };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

export interface AutoSocialLinkUpdate {
  fromPersonaId: string;
  targetPersonaId: string;
  relationLabel: string;
  callsign?: string;
  attitude?: string;
  familiarity: number;
}

export interface SocialProposal extends AutoSocialLinkUpdate {
  baseRevision: number;
  mutationId: string;
  groupId: string;
  historyEpoch: number;
}

function parseAutoSocialUpdates(
  rawText: string,
  validMemberIds: Set<string>
): AutoSocialLinkUpdate[] {
  const first = rawText.indexOf("{");
  const last = rawText.lastIndexOf("}");
  if (first < 0 || last <= first) return [];
  try {
    const parsed = JSON.parse(rawText.slice(first, last + 1)) as { updates?: unknown };
    if (!Array.isArray(parsed.updates)) return [];
    const out: AutoSocialLinkUpdate[] = [];
    for (const item of parsed.updates) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const fromId = typeof rec.fromPersonaId === "string" ? rec.fromPersonaId.trim() : "";
      const toId = typeof rec.targetPersonaId === "string" ? rec.targetPersonaId.trim() : "";
      if (!fromId || !toId || fromId === toId) continue;
      if (!validMemberIds.has(fromId) || !validMemberIds.has(toId)) continue;
      const relationLabel =
        typeof rec.relationLabel === "string" && rec.relationLabel.trim()
          ? rec.relationLabel.trim().slice(0, 40)
          : "群聊伙伴";
      const famNum = Number(rec.familiarity);
      const familiarity = Number.isFinite(famNum) ? Math.max(0, Math.min(100, Math.round(famNum))) : 55;
      out.push({
        fromPersonaId: fromId,
        targetPersonaId: toId,
        relationLabel,
        ...(typeof rec.callsign === "string" && rec.callsign.trim()
          ? { callsign: rec.callsign.trim().slice(0, 32) }
          : {}),
        ...(typeof rec.attitude === "string" && rec.attitude.trim()
          ? { attitude: rec.attitude.trim().slice(0, 280) }
          : {}),
        familiarity
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Automatically summarizes and evolves each participating member's subjective directed
 * relationships toward other present members based on recent group chat dialogue.
 * Strictly isolated: links to non-present personas are never touched or read across members.
 */
export async function evolveGroupSocialGraphs(
  config: PwaRuntimeConfig,
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  group: PwaGroupSession,
  members: Array<{ personaId: string; displayName: string; socialGraph: PersonaSocialGraph }>,
  options?: {
    deviceId?: string;
    focusPersonaId?: string;
    fetchImpl?: typeof fetch;
  }
): Promise<{ updatedPersonas: string[]; updates: SocialProposal[]; analyzed?: boolean }> {
  if (!options?.focusPersonaId && group.privacy?.allowSocialEvolution !== true) return { updatedPersonas: [], updates: [] };
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const deviceId = options?.deviceId || "mobile-pwa";
  if (members.length < 2 || group.messages.length < 2) {
    return { updatedPersonas: [], updates: [] };
  }
  const ep = pickLightEndpoint(config, "social_evolution");
  if (!ep) return { updatedPersonas: [], updates: [] };
  const validIds = new Set(members.map((m) => m.personaId));
  const recent = options?.focusPersonaId ? group.messages.slice(-16) : group.messages.slice(0, 16);
  const transcript = recent
    .map((m) => {
      const who =
        m.role === "user"
          ? "用户"
          : `${m.speakerName || m.speakerPersonaId || "成员"}(${m.speakerPersonaId || ""})`;
      return `${who}：${m.content.replace(/\s+/g, " ").trim().slice(0, 180)}`;
    })
    .join("\n");

  const memberIntro = members
    .map((m) => {
      const curLinks = (m.socialGraph.links || [])
        .filter((l) => !l.deleted && !l.locked && validIds.has(l.targetPersonaId))
        .map(
          (l) =>
            `${l.targetPersonaId}(${l.relationLabel},称呼:${l.callsign || "无"},熟悉:${l.familiarity},${l.attitude || ""})`
        )
        .join("；");
      return `- id="${m.personaId}" 名字="${m.displayName}" 已有印象：${curLinks || "暂无"}`;
    })
    .join("\n");

  const focusRule = options?.focusPersonaId
    ? `重点更新 fromPersonaId="${options.focusPersonaId}" 对其他成员的主观关系。`
    : "为在场互动过的成员更新彼此之间的有向主观关系（A 对 B 与 B 对 A 可以有不同称呼与态度）。";

  let updates: AutoSocialLinkUpdate[] = [];
  let analyzed = false;
  if (ep) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14_000);
    try {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (ep.apiKey?.trim()) headers.authorization = `Bearer ${ep.apiKey.trim()}`;
      await reserveBackgroundCall(config, "social_evolution", ep.id);
      const resp = await fetchImpl(buildCompletionsUrl(ep.baseUrl), {
        redirect: "error",
        method: "POST",
        headers,
        body: JSON.stringify({
          model: ep.model,
          stream: false,
          temperature: 0.3,
          max_tokens: 700,
          messages: [
            {
              role: "system",
              content: [
                "你是多人设群聊的「关系网自动总结器」。根据群聊记录，为每位人设总结她对其他群成员的客观/主观有向关系。",
                focusRule,
                '只输出严格 JSON：{"updates":[{"fromPersonaId":"...","targetPersonaId":"...","relationLabel":"2-6字关系标签如欢喜冤家/前后辈/挚友","callsign":"平时在群里对对方的称呼，没有可留空","familiarity":68,"attitude":"一句话总结她对对方的主观印象、互动化学反应与态度"}]}',
                "要求：fromPersonaId 和 targetPersonaId 必须来自成员列表且互不相同；familiarity 随互动自然温和变化（0-100）；不要输出多余解释。"
              ].join("\n")
            },
            {
              role: "user",
              content: `群名：${group.name}\n${group.scenePrompt ? `群场景：${group.scenePrompt}\n` : ""}\n成员与当前关系：\n${memberIntro}\n\n最近群聊记录：\n${transcript}`
            }
          ]
        }),
        signal: controller.signal
      });
      if (resp.ok) {
        const data = (await resp.json()) as unknown;
        const content = extractMessageContent(data);
        updates = parseAutoSocialUpdates(content, validIds);
        analyzed = updates.length > 0 || Array.isArray(JSON.parse(content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1)).updates);
      }
    } catch (err) {
      if (err instanceof BackgroundPolicyError) return { updatedPersonas: [], updates: [] };
      return { updatedPersonas: [], updates: [] };
    } finally {
      clearTimeout(timer);
    }
  }

  const proposals: SocialProposal[] = [];
  const updatedPersonas: string[] = [];
  for (const member of members) {
    const from = member.personaId;
    if (options?.focusPersonaId && from !== options.focusPersonaId) continue;
    const batch: SocialProposal[] = [];
    for (const u of updates) {
      if (u.fromPersonaId !== from || batch.some(p => p.targetPersonaId === u.targetPersonaId)) continue;
      const prev = member.socialGraph.links.find(l => l.targetPersonaId === u.targetPersonaId);
      if (prev?.locked || prev?.deleted) continue;
      batch.push({ ...u, baseRevision: prev?.revision ?? 0, mutationId: createUlid(),
        groupId: group.id, historyEpoch: group.historyEpoch });
    }
    proposals.push(...batch);
    if (!batch.length || options?.focusPersonaId) continue;
    const result = await applySocialProposals(bucket, rawPrefix, from, deviceId, batch, true);
    if (result.links.some(l => batch.some(p => p.mutationId === l.lastMutationId))) updatedPersonas.push(from);
  }
  return { updatedPersonas, updates: proposals, analyzed };
}

export async function applySocialProposals(
  bucket: R2Bucket, rawPrefix: string | undefined, personaId: string, deviceId: string,
  proposals: SocialProposal[], automatic = false
) {
  return saveSocialGraph(bucket, rawPrefix, {
    personaId, deviceId, mutations: proposals.map(p => ({
      op: "upsert", mutationId: p.mutationId, baseRevision: p.baseRevision,
      targetPersonaId: p.targetPersonaId, link: p
    }))
  }, async () => {
    const participants = new Set([personaId, ...proposals.map(p => p.targetPersonaId)]);
    const active = await Promise.all([...participants].map(pid => loadPersonaCard(bucket, rawPrefix, pid)));
    if (active.some(card => !card)) return false;
    const ids = [...new Set(proposals.map(p => p.groupId))];
    const groups = await Promise.all(ids.map(id => loadGroupSession(bucket, rawPrefix, id)));
    return proposals.every(p => {
      const current = groups.find(g => g?.id === p.groupId);
      return current?.historyEpoch === p.historyEpoch && !!current && p.fromPersonaId === personaId &&
        current.memberPersonaIds.includes(personaId) && current.memberPersonaIds.includes(p.targetPersonaId) &&
        (!automatic || current.privacy.allowSocialEvolution === true);
    });
  });
}

/**
 * On-demand AI summarization of one persona's directed relationships across ALL groups
 * she participates in.
 */
export async function summarizeSocialLinksForPersona(
  config: PwaRuntimeConfig,
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  deviceId: string,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<{
  socialGraph: PersonaSocialGraph;
  relationship: HydratedVault["persona"]["relationship"] | null;
  proposals: SocialProposal[];
  updatedCount: number;
  analyzedGroups: number;
}> {
  const [groupIndex, directory, personaCard] = await Promise.all([
    listGroups(bucket, rawPrefix),
    readPersonaDirectory(bucket, rawPrefix),
    loadPersonaCard(bucket, rawPrefix, personaId)
  ]);
  const nameMap = new Map(directory.personas.map((p) => [p.id, p.displayName || p.name]));
  const matchingGroups = groupIndex.groups
    .filter((g) => g.memberPersonaIds.includes(personaId) && g.messageCount >= 2)
    .slice(0, 4);

  const proposals: SocialProposal[] = [];
  let analyzedGroups = 0;
  for (const gMeta of matchingGroups) {
    const session = await loadGroupSession(bucket, rawPrefix, gMeta.id);
    if (!session || !session.memberPersonaIds.includes(personaId) || session.messages.length < 2) continue;
    analyzedGroups += 1;
    const members = await Promise.all(
      session.memberPersonaIds.map(async (pid) => ({
        personaId: pid,
        displayName: nameMap.get(pid) || pid,
        socialGraph: await readSocialGraph(bucket, rawPrefix, pid, true)
      }))
    );
    const res = await evolveGroupSocialGraphs(config, bucket, rawPrefix, session, members, {
      deviceId,
      focusPersonaId: personaId,
      fetchImpl
    });
    for (const p of res.updates) if (!proposals.some(x => x.targetPersonaId === p.targetPersonaId)) proposals.push(p);
  }

  const socialGraph = await readSocialGraph(bucket, rawPrefix, personaId);
  return {
    socialGraph,
    relationship: personaCard?.relationship ?? null,
    proposals, updatedCount: 0,
    analyzedGroups
  };
}
