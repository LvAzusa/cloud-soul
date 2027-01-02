/* CloudSoul PWA — Phase 1B frontend
 * Vanilla ES module, no build step. Everything user-provided is HTML-escaped before
 * injection; Markdown is rendered by a small safe renderer (no raw HTML passthrough).
 */

import {
  getThemeSettings,
  initThemeStudio,
  syncStatusBarThemeColor,
  syncThemeStudioData,
  updateThemeSettings
} from "./theme-studio.js";

const TAB_META = {
  chat: { title: "消息", subtitle: "好友私聊 · 多人设群聊" },
  journal: { title: "手记", subtitle: "多端零冲突回忆时间轴" },
  gallery: { title: "资源库", subtitle: "轻缩略图秒开 · 点击查看原图" },
  status: { title: "我的", subtitle: "人设羁绊、主题外观与云端金库" }
};

const LAYER_LABELS = { core: "核心", topic: "主题", journal: "手记" };

const ACTION_LABELS = {
  "memory.archive": "申请归档记忆",
  "asset.archive": "申请归档资源",
  "asset.set_avatar": "申请设为头像",
  "persona.update": "申请修改人设",
  "persona.delete": "申请删除人设"
};

const APPROVAL_STATUS = {
  pending: "待确认",
  applying: "执行中",
  local_applied: "本机已生效，待同步",
  sync_pending: "待同步",
  needs_review: "需复核",
  approved: "已批准",
  rejected: "已驳回",
  cancelled: "已撤回"
};

const MAX_CHAT_ATTACHMENTS = 4;
const RECENT_IMAGE_USER_TURNS = 2;
const STICKER_TAG_RE = /^(?:sticker|表情包|贴纸)$/i;
const DEFAULT_STICKER_MOODS = ["开心", "傲娇", "贴贴", "晚安", "吃醋", "害羞", "生气", "委屈"];
const CLASSIFY_BATCH_SIZE = 6;
const DAILY_SLOT_ORDER = ["morning", "afternoon", "evening", "night"];
const DAILY_SLOT_LABELS = {
  morning: "上午",
  afternoon: "午后",
  evening: "夜晚",
  night: "深夜"
};

const memoryStorageFallback = new Map();
function storageGet(key) {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return memoryStorageFallback.get(key) ?? null;
    const value = storage.getItem(key);
    if (value !== null) memoryStorageFallback.set(key, value);
    return value !== null ? value : (memoryStorageFallback.get(key) ?? null);
  } catch {
    return memoryStorageFallback.get(key) ?? null;
  }
}

function storageSet(key, value) {
  const normalized = String(value);
  memoryStorageFallback.set(key, normalized);
  try {
    const storage = globalThis.localStorage;
    if (!storage) return false;
    storage.setItem(key, normalized);
    return true;
  } catch {
    return false;
  }
}

const state = {
  health: null,
  personas: [],
  activePersonaId: storageGet("cs_active_persona") || "",
  vault: null,
  vaultArchivedLoaded: false,
  vaultLoadPromise: null,
  bootHubPromise: null,

  // Journal
  memoryLayer: "all",
  memoryAutoOnly: false,
  memoryShowArchived: false,
  memoryQuery: "",
  memoryNewestFirst: true,
  memoryView: "timeline",
  editingMemoryId: null,
  memoryAssetSelection: new Set(),
  memoryDraftContext: null, // { proposalMessageId } when saving a proposal via the modal

  // Gallery
  galleryView: "grid",
  galleryCategory: "all", // "all" | "wardrobe" | "stickers" | custom category id

  // Voice (TTS playback + STT recording)
  ttsRate: (() => {
    const saved = Number(storageGet("cs_tts_rate"));
    return [0.8, 1.0, 1.2].includes(saved) ? saved : 1.0;
  })(),
  ttsAutoPlayOverride: storageGet("cs_tts_autoplay"), // "true" | "false" | null (use server default)
  ttsPlayingId: "",
  ttsLoadingId: "",
  ttsProgress: {}, // { [msgId]: { current: number, duration: number, track?: string } }
  sttRecording: false,
  sttTranscribing: false,
  galleryShelfExpanded: storageGet("cs_gallery_shelf_expanded") !== "false",
  stickerMoodFilter: "全部情绪",
  stickerTrayMood: "全部",
  galleryQuery: "",
  galleryTag: "全部",
  galleryShowArchived: false,
  uploadDraft: { file: null, previewUrl: "", thumbBlob: null },
  batchUpload: {
    kind: "upload", // "upload" | "retag"
    mode: "stickers", // "stickers" | "auto" | "wardrobe" | custom id
    items: [], // { clientId, file?, assetId?, filename, previewUrl, classifyDataUrl, selected, category, moods, tags, summary, status }
    classifying: false,
    committing: false,
    statusText: "",
    warning: ""
  },
  quickMoodAssetId: null,
  quickMoodSelection: new Set(),
  editingCategoryId: null,

  // Chat & Social Hub (Proposal A)
  chatMode: "dm", // "hub" | "dm" | "group"
  bootedRoom: false,
  socialHub: null, // { friends: [], groups: [] }
  socialHubLoading: false,
  hubFilter: "all", // "all" | "dm" | "group"
  hubQuery: "",
  activeGroupId: "",
  activeGroup: null,
  groupStreaming: null, // { controller, groupId, activeMessageId }
  quotedMessage: null, // { id, speakerName, excerpt }
  bubbleMenu: null, // { msgId, mode, bubbleEl }
  memoryTargetPersonaId: "",
  socialGraphUi: { personaId: "", links: [], relationship: null, loading: false, saving: false, summarizing: false },
  groupAvatarDraft: { blob: null, previewUrl: "", clearRequested: false },
  groupMemoryUi: { groupId: "", selectedIds: new Set(), drafting: false, saving: false },

  // Chat sessions
  sessions: [],
  activeSessionId: "",
  sessionsPersonaId: "",
  sessionsShowArchived: false,
  sessionsSyncState: "idle", // idle | syncing | synced | error
  sessionsSyncError: "",
  streaming: null,
  pendingAttachments: [],
  endpointChoice: "",
  summarizing: false,
  autoHandoffNewChat: storageGet("cs_auto_handoff_new_chat") !== "false",
  handoffNoticeComplete: true,
  handoffNoticeCheckedFor: "",

  // UI
  currentTab: "chat",
  lightboxAssetId: null,
  approvalDraft: null,
  dailyStatusLoading: false,
  outfitSaving: false
};

const modalCloseTimers = new Map();
const proposalSaveInFlight = new Set();
let memorySubmitInFlight = false;

function svgIcon(name, extraClass = "") {
  return `<svg class="icon${extraClass ? ` ${extraClass}` : ""}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

const modalReturnFocus = new WeakMap();
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getTopOpenModal() {
  const open = Array.from(document.querySelectorAll(".modal-backdrop")).filter(
    (el) => !el.hidden && !el.classList.contains("is-closing")
  );
  return open.length > 0 ? open[open.length - 1] : null;
}

function getFocusableIn(container) {
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hidden || el.closest("[hidden]")) return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  });
}

function updateModalBodyState() {
  const anyOpen = Boolean(getTopOpenModal());
  document.body.classList.toggle("modal-open", anyOpen);
  const shell = document.getElementById("appShell");
  if (shell) shell.inert = anyOpen;
  syncStatusBarThemeColor();
}

function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const pending = modalCloseTimers.get(el);
  if (pending) {
    clearTimeout(pending);
    modalCloseTimers.delete(el);
  }
  if (el.hidden && document.activeElement instanceof HTMLElement) {
    modalReturnFocus.set(el, document.activeElement);
  }
  el.hidden = false;
  el.classList.remove("is-closing", "is-dragging");
  const surface = el.querySelector(":scope > .modal-surface");
  if (surface) {
    surface.style.removeProperty("transition");
    surface.style.removeProperty("transform");
  }
  // Force a style flush so the opening transition always plays from its start state.
  void el.offsetWidth;
  el.classList.add("is-open");
  updateModalBodyState();
  requestAnimationFrame(() => {
    if (el.hidden || el.contains(document.activeElement)) return;
    const focusables = getFocusableIn(el);
    if (focusables.length > 0) {
      focusables[0].focus({ preventScroll: true });
    }
  });
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (!el || el.hidden) return;
  const returnTarget = modalReturnFocus.get(el);
  modalReturnFocus.delete(el);
  el.classList.remove("is-open", "is-dragging");
  el.classList.add("is-closing");
  updateModalBodyState();
  const pending = modalCloseTimers.get(el);
  if (pending) clearTimeout(pending);
  const timer = setTimeout(() => {
    el.hidden = true;
    el.classList.remove("is-closing", "is-open", "is-dragging");
    const surface = el.querySelector(":scope > .modal-surface");
    if (surface) {
      surface.style.removeProperty("transition");
      surface.style.removeProperty("transform");
    }
    modalCloseTimers.delete(el);
    updateModalBodyState();
    if (!getTopOpenModal() && returnTarget && returnTarget.isConnected) {
      try {
        returnTarget.focus({ preventScroll: true });
      } catch {
        // ignore unfocusable element
      }
    }
  }, 390);
  modalCloseTimers.set(el, timer);
}

document.addEventListener("keydown", (ev) => {
  if (ev.key === "Tab") {
    const modal = getTopOpenModal();
    if (!modal) return;
    const focusables = getFocusableIn(modal);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (ev.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
      ev.preventDefault();
      last.focus();
    } else if (!ev.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) {
      ev.preventDefault();
      first.focus();
    }
    return;
  }
  if (ev.key === "Enter" || ev.key === " ") {
    const target = ev.target;
    if (
      target instanceof HTMLElement &&
      target.getAttribute("role") === "button" &&
      target.tagName !== "BUTTON" &&
      target.tagName !== "A" &&
      target.tagName !== "INPUT" &&
      target.tagName !== "TEXTAREA" &&
      target.tagName !== "SELECT"
    ) {
      ev.preventDefault();
      target.click();
    }
  }
});

function shakeLoginCard() {
  const card = document.querySelector("#loginModal .login-card");
  if (!card) return;
  card.classList.remove("is-shaking");
  void card.offsetWidth;
  card.classList.add("is-shaking");
  card.addEventListener(
    "animationend",
    () => {
      card.classList.remove("is-shaking");
    },
    { once: true }
  );
  setTimeout(() => card.classList.remove("is-shaking"), 500);
}

function updateTabIndicator() {
  const indicator = document.getElementById("tabIndicator");
  const mobileButtons = Array.from(document.querySelectorAll(".mobile-nav-btn"));
  if (!indicator || mobileButtons.length === 0) return;
  const activeIndex = Math.max(
    0,
    mobileButtons.findIndex((btn) => btn.classList.contains("active"))
  );
  indicator.style.transform = `translate3d(${activeIndex * 100}%, 0, 0)`;
  mobileButtons.forEach((btn) => {
    if (btn.classList.contains("active")) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
}

function updateMemorySegmentIndicator() {
  const seg = document.getElementById("memoryLayerFilters");
  const thumb = document.getElementById("memorySegmentThumb");
  if (!seg || !thumb) return;
  const active = seg.querySelector(".seg-btn.active");
  if (!active) return;
  const width = active.offsetWidth;
  if (!width) return;
  thumb.style.width = `${width}px`;
  thumb.style.transform = `translate3d(${active.offsetLeft}px, 0, 0)`;
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function formatShortDate(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function localStampNow() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function truncate(text, max) {
  const s = String(text ?? "");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function splitTags(value) {
  return Array.from(
    new Set(
      String(value || "")
        .split(/[,，\s]+/)
        .map((s) => s.trim().replace(/^#+/, ""))
        .filter(Boolean)
    )
  ).slice(0, 16);
}

let uidCounter = 0;
function uid(prefix = "id") {
  uidCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${uidCounter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

let toastTimer = null;
function showToast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3000);
}

class AuthRequiredError extends Error {}
function showLogin() {
  clearAvatarMemoryCache();
  openModal("loginModal");
  setTimeout(() => {
    const input = document.getElementById("loginPassword");
    if (input && !document.getElementById("loginModal").hidden) input.focus();
  }, 120);
}

/** fetch wrapper: surfaces 401 by showing the login modal and throwing AuthRequiredError. */
async function api(url, options = {}) {
  if (url.startsWith("/api/approvals") && ["POST", "DELETE"].includes(options.method)) {
    const key = "cs_approval_installation";
    const token = storageGet(key) || crypto.randomUUID();
    storageSet(key, token);
    options.headers = { ...options.headers, "x-cloudsoul-client-id": token };
  }
  const res = await fetch(url, { cache: "no-store", ...options });
  if (res.status === 401) {
    showLogin();
    throw new AuthRequiredError("Unauthorized");
  }
  return res;
}

async function errorText(res, fallback) {
  try {
    const data = await res.json();
    return data.error || fallback;
  } catch {
    return fallback;
  }
}

const ASSET_SHA256_RE = /^[a-f0-9]{64}$/i;

function validAssetSha256(asset) {
  const sha = typeof asset?.sha256 === "string" ? asset.sha256 : "";
  return ASSET_SHA256_RE.test(sha) ? sha.toLowerCase() : "";
}

function thumbUrl(asset) {
  const sha = validAssetSha256(asset);
  if (!sha || !asset?.personaId) return "";
  return `/api/assets/${encodeURIComponent(asset.personaId)}/${encodeURIComponent(sha)}/thumb`;
}

function blobUrl(asset) {
  const sha = validAssetSha256(asset);
  if (!sha || !asset?.personaId) return "";
  return `/api/assets/${encodeURIComponent(asset.personaId)}/${encodeURIComponent(sha)}/blob`;
}

function isImageFile(file) {
  if (!file) return false;
  const type = String(file.type || "").trim().toLowerCase();
  if (type.startsWith("image/")) return true;
  const name = String(file.name || "");
  return !type && /\.(heic|heif)$/i.test(name);
}

// ---------------------------------------------------------------------------
// Safe Markdown renderer (escape first, then apply formatting)
// ---------------------------------------------------------------------------

function renderInlineMarkdown(raw) {
  const parts = String(raw ?? "").split(/(`[^`\n]+`)/g);
  let html = "";
  for (const part of parts) {
    if (part.length >= 2 && part.startsWith("`") && part.endsWith("`")) {
      html += `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      continue;
    }
    let s = escapeHtml(part);
    s = s.replace(
      /\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/g,
      (_m, text, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`
    );
    s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
    s = s.replace(/(^|[^_\w])_([^_\n]+)_(?!_)/g, "$1<em>$2</em>");
    html += s;
  }
  return html;
}

function isMarkdownBlockStart(line) {
  return (
    /^\s*```/.test(line) ||
    /^#{1,6}\s+/.test(line) ||
    /^\s*>\s?/.test(line) ||
    /^\s*[-*+]\s+/.test(line) ||
    /^\s*\d+[.)]\s+/.test(line)
  );
}

function renderMarkdown(text) {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  let html = "";
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    const fence = line.match(/^\s*```(\S*)\s*$/);
    if (fence) {
      const lang = fence[1] || "";
      const code = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1; // closing fence (or end)
      html += `<div class="md-code-block"><div class="md-code-head"><span>${escapeHtml(lang || "code")}</span><button type="button" class="md-copy" data-copy-code>${svgIcon("copy")}<span>复制</span></button></div><pre><code>${escapeHtml(code.join("\n"))}</code></pre></div>`;
      continue;
    }

    if (/^\s*$/.test(line)) {
      i += 1;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      html += `<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`;
      i += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      html += `<blockquote>${buf.map((l) => renderInlineMarkdown(l)).join("<br>")}</blockquote>`;
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
        i += 1;
      }
      html += `<ul>${items.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join("")}</ul>`;
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
        i += 1;
      }
      html += `<ol>${items.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join("")}</ol>`;
      continue;
    }

    // Paragraph: keep soft line breaks for chat readability.
    const buf = [line];
    i += 1;
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !isMarkdownBlockStart(lines[i])) {
      buf.push(lines[i]);
      i += 1;
    }
    html += `<p>${buf.map((l) => renderInlineMarkdown(l)).join("<br>")}</p>`;
  }
  return html;
}

// ---------------------------------------------------------------------------
// Chat sessions (localStorage hot cache + R2 cloud sync per persona)
// ---------------------------------------------------------------------------

const sessionCloudPushQueue = new Map();
const sessionSummaryRefreshTimers = new Map();

function sessionsKey(personaId) {
  return `cs_chat_sessions_v1_${personaId || "default"}`;
}

function createSession(name) {
  const now = Date.now();
  return {
    id: uid("sess"),
    name: name || "新对话",
    createdAt: now,
    updatedAt: now,
    archived: false,
    rollingSummary: "",
    rollingSummaryUpdatedAt: "",
    summarizedCount: 0,
    summarizedUpToMessageId: "",
    messageCount: 0,
    lastPreview: "",
    cloudLoaded: true,
    syncedAt: 0,
    messages: [],
    dismissedHandoffIds: [],
    seededHandoffId: "",
    handoffContext: null
  };
}

function normalizeImageEntry(img) {
  if (!img || typeof img !== "object") return null;
  const dataUrl = typeof img.dataUrl === "string" && img.dataUrl ? img.dataUrl : "";
  const assetId = typeof img.assetId === "string" && img.assetId.trim() ? img.assetId.trim() : "";
  const sha256 =
    typeof img.sha256 === "string" && ASSET_SHA256_RE.test(img.sha256.trim())
      ? img.sha256.trim().toLowerCase()
      : "";
  const name = typeof img.name === "string" && img.name.trim() ? img.name.trim() : "图片";
  const summary = typeof img.summary === "string" && img.summary.trim() ? img.summary.trim() : "";
  const omitted = img.omitted === true || (!dataUrl && !assetId && !sha256);
  if (!dataUrl && !assetId && !sha256 && !name && !summary && !omitted) return null;
  return {
    ...(dataUrl ? { dataUrl } : {}),
    name,
    ...(assetId ? { assetId } : {}),
    ...(sha256 ? { sha256 } : {}),
    ...(summary ? { summary } : {}),
    ...(omitted ? { omitted: true } : {})
  };
}

function serializeImageForPersistence(img) {
  const normalized = normalizeImageEntry(img);
  if (!normalized) return null;
  // Never store multi-MB raw dataUrl in localStorage or R2 session JSON.
  const { dataUrl, ...meta } = normalized;
  if (!meta.assetId && !meta.sha256 && dataUrl) {
    meta.omitted = true;
  }
  return meta;
}

function computeLastPreview(messages) {
  if (!Array.isArray(messages)) return "";
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    const clean = String(m?.content || "").replace(/\s+/g, " ").trim();
    if (clean) return truncate(clean, 80);
    if (Array.isArray(m?.images) && m.images.length > 0) {
      return `[图片 × ${m.images.length}]`;
    }
  }
  return "";
}

function normalizeStoredSession(raw) {
  if (!raw || typeof raw !== "object" || !raw.id || raw.id === "index") return null;
  const messages = Array.isArray(raw.messages) ? raw.messages : [];
  const handoffContext =
    raw.handoffContext &&
    typeof raw.handoffContext === "object" &&
    typeof raw.handoffContext.text === "string"
      ? {
          handoffId:
            typeof raw.handoffContext.handoffId === "string" ? raw.handoffContext.handoffId : "",
          text: raw.handoffContext.text,
          injectedAt: Number(raw.handoffContext.injectedAt) || Date.now()
        }
      : null;
  const normalizedMessages = messages
    .filter((m) => m && (m.role === "user" || m.role === "assistant"))
    .map((m) => {
      const cleanedImages = Array.isArray(m.images)
        ? m.images.map(normalizeImageEntry).filter(Boolean)
        : [];
      const cleanedStickers = Array.isArray(m.stickers)
        ? m.stickers
            .filter((s) => s && typeof s.assetId === "string" && s.assetId.trim())
            .slice(0, 4)
            .map((s) => ({
              assetId: String(s.assetId).trim(),
              ...(typeof s.sha256 === "string" && ASSET_SHA256_RE.test(s.sha256)
                ? { sha256: s.sha256.toLowerCase() }
                : {}),
              ...(typeof s.label === "string" && s.label.trim() ? { label: s.label.trim() } : {})
            }))
        : [];
      return {
        id: String(m.id || uid("m")),
        role: m.role,
        content: typeof m.content === "string" ? m.content : "",
        ts: Number(m.ts) || Date.now(),
        ...(m.origin === "proactive" || m.origin === "user" || m.origin === "assistant"
          ? { origin: m.origin }
          : {}),
        ...(cleanedImages.length ? { images: cleanedImages } : {}),
        ...(cleanedStickers.length ? { stickers: cleanedStickers } : {}),
        ...(m.reasoning ? { reasoning: String(m.reasoning) } : {}),
        ...(Number.isFinite(Number(m.reasoningMs)) && Number(m.reasoningMs) > 0
          ? { reasoningMs: Number(m.reasoningMs) }
          : {}),
        ...(m.partial ? { partial: true } : {}),
        ...(m.error ? { error: String(m.error) } : {}),
        ...(m.endpointId ? { endpointId: String(m.endpointId) } : {}),
        ...(m.endpointName ? { endpointName: String(m.endpointName) } : {}),
        ...(m.model ? { model: String(m.model) } : {}),
        ...(m.memoryProposal && m.memoryProposal.proposal
          ? {
              memoryProposal: {
                proposal: m.memoryProposal.proposal,
                state: ["pending", "saved", "ignored"].includes(m.memoryProposal.state)
                  ? m.memoryProposal.state
                  : "pending"
              }
            }
          : {})
      };
    });
  const countRaw = Number(raw.messageCount);
  const messageCount =
    normalizedMessages.length > 0
      ? normalizedMessages.length
      : Number.isFinite(countRaw) && countRaw >= 0
        ? Math.round(countRaw)
        : 0;
  return {
    id: String(raw.id),
    name: String(raw.title || raw.name || "新对话"),
    revision: Number.isSafeInteger(Number(raw.revision)) && Number(raw.revision) >= 0 ? Number(raw.revision) : 0,
    historyEpoch: Number.isSafeInteger(Number(raw.historyEpoch)) && Number(raw.historyEpoch) >= 0 ? Number(raw.historyEpoch) : 0,
    deletedMessageIds: Array.isArray(raw.deletedMessageIds)
      ? raw.deletedMessageIds.filter((id) => typeof id === "string")
      : [],
    createdAt: Number(raw.createdAt) || Date.now(),
    updatedAt: Number(raw.updatedAt) || Date.now(),
    archived: raw.archived === true,
    rollingSummary: typeof raw.rollingSummary === "string" ? raw.rollingSummary : "",
    rollingSummaryUpdatedAt:
      typeof raw.rollingSummaryUpdatedAt === "string" ? raw.rollingSummaryUpdatedAt : "",
    summarizedCount: Number.isFinite(Number(raw.summarizedCount))
      ? Math.max(0, Math.round(Number(raw.summarizedCount)))
      : 0,
    summarizedUpToMessageId:
      typeof raw.summarizedUpToMessageId === "string" ? raw.summarizedUpToMessageId : "",
    messageCount,
    lastPreview:
      typeof raw.lastPreview === "string" && raw.lastPreview
        ? raw.lastPreview
        : computeLastPreview(normalizedMessages),
    cloudLoaded: raw.cloudLoaded !== false,
    syncedAt: Number(raw.syncedAt) || 0,
    dismissedHandoffIds: Array.isArray(raw.dismissedHandoffIds)
      ? raw.dismissedHandoffIds.filter((id) => typeof id === "string")
      : [],
    seededHandoffId: typeof raw.seededHandoffId === "string" ? raw.seededHandoffId : "",
    handoffContext,
    messages: normalizedMessages
  };
}

function serializeSessionForStorage(session) {
  return {
    id: session.id,
    name: session.name,
    revision: Number(session.revision) || 0,
    historyEpoch: Number(session.historyEpoch) || 0,
    deletedMessageIds: Array.isArray(session.deletedMessageIds) ? session.deletedMessageIds : [],
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    archived: Boolean(session.archived),
    rollingSummary: session.rollingSummary || "",
    rollingSummaryUpdatedAt: session.rollingSummaryUpdatedAt || "",
    summarizedCount: session.summarizedCount || 0,
    summarizedUpToMessageId: session.summarizedUpToMessageId || "",
    messageCount: session.messages.length || session.messageCount || 0,
    lastPreview: computeLastPreview(session.messages) || session.lastPreview || "",
    cloudLoaded: session.cloudLoaded !== false,
    syncedAt: session.syncedAt || 0,
    dismissedHandoffIds: session.dismissedHandoffIds || [],
    seededHandoffId: session.seededHandoffId || "",
    handoffContext: session.handoffContext || null,
    messages: (session.messages || []).map((m) => ({
      ...m,
      ...(Array.isArray(m.images) && m.images.length
        ? { images: m.images.map(serializeImageForPersistence).filter(Boolean) }
        : {}),
      ...(Array.isArray(m.stickers) && m.stickers.length ? { stickers: m.stickers.slice(0, 4) } : {})
    }))
  };
}

function serializeSessionForCloud(session) {
  return {
    id: session.id,
    title: session.name || "新对话",
    revision: Number(session.revision) || 0,
    baseRevision: Number(session.revision) || 0,
    historyEpoch: Number(session.historyEpoch) || 0,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    archived: Boolean(session.archived),
    ...(session.rollingSummary ? { rollingSummary: session.rollingSummary } : {}),
    ...(session.rollingSummaryUpdatedAt
      ? { rollingSummaryUpdatedAt: session.rollingSummaryUpdatedAt }
      : {}),
    ...(session.summarizedCount ? { summarizedCount: session.summarizedCount } : {}),
    ...(session.summarizedUpToMessageId
      ? { summarizedUpToMessageId: session.summarizedUpToMessageId }
      : {}),
    dismissedHandoffIds: session.dismissedHandoffIds || [],
    seededHandoffId: session.seededHandoffId || "",
    handoffContext: session.handoffContext || null,
    messages: (session.messages || []).map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content || "",
      ...(Array.isArray(m.bubbles) && m.bubbles.length >= 2 ? { bubbles: m.bubbles.slice(0, 6) } : {}),
      ts: m.ts || Date.now(),
      ...(m.origin ? { origin: m.origin } : {}),
      ...(Array.isArray(m.images) && m.images.length
        ? { images: m.images.map(serializeImageForPersistence).filter(Boolean) }
        : {}),
      ...(Array.isArray(m.stickers) && m.stickers.length ? { stickers: m.stickers.slice(0, 4) } : {}),
      ...(m.reasoning ? { reasoning: m.reasoning } : {}),
      ...(m.reasoningMs ? { reasoningMs: m.reasoningMs } : {}),
      ...(m.partial ? { partial: true } : {}),
      ...(m.error ? { error: m.error } : {}),
      ...(m.endpointId ? { endpointId: m.endpointId } : {}),
      ...(m.endpointName ? { endpointName: m.endpointName } : {}),
      ...(m.model ? { model: m.model } : {}),
      ...(m.memoryProposal ? { memoryProposal: m.memoryProposal } : {})
    }))
  };
}

function pruneOldInMemoryDataUrls(session) {
  if (!session || !Array.isArray(session.messages)) return;
  let userTurnsSeen = 0;
  for (let i = session.messages.length - 1; i >= 0; i -= 1) {
    const m = session.messages[i];
    if (m.role !== "user") continue;
    userTurnsSeen += 1;
    if (userTurnsSeen <= RECENT_IMAGE_USER_TURNS) continue;
    if (!Array.isArray(m.images) || m.images.length === 0) continue;
    m.images = m.images.map((img) => serializeImageForPersistence(img)).filter(Boolean);
  }
}

function sortSessionsInPlace() {
  state.sessions.sort((a, b) => {
    if (Boolean(a.archived) !== Boolean(b.archived)) return a.archived ? 1 : -1;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
}

function loadSessions(personaId) {
  state.sessionsPersonaId = personaId;
  let parsed = null;
  try {
    parsed = JSON.parse(storageGet(sessionsKey(personaId)) || "null");
  } catch {
    parsed = null;
  }
  if (parsed && Array.isArray(parsed.sessions) && parsed.sessions.length > 0) {
    state.sessions = parsed.sessions.map(normalizeStoredSession).filter(Boolean);
    if (state.sessions.length > 0) {
      sortSessionsInPlace();
      state.activeSessionId = state.sessions.some((s) => s.id === parsed.activeId)
        ? parsed.activeId
        : (state.sessions.find((s) => !s.archived) || state.sessions[0]).id;
      return;
    }
  }
  // Migrate the old single-history storage (`cs_chat_history_<personaId>`).
  let legacy = [];
  try {
    legacy = JSON.parse(storageGet(`cs_chat_history_${personaId || "default"}`) || "[]");
  } catch {
    legacy = [];
  }
  const session = createSession("新对话");
  if (Array.isArray(legacy) && legacy.length > 0) {
    session.messages = legacy
      .filter((m) => m && typeof m.content === "string")
      .map((m) => ({
        id: uid("m"),
        role: m.role === "user" ? "user" : "assistant",
        content: m.content,
        ts: Date.now()
      }));
    session.messageCount = session.messages.length;
    session.lastPreview = computeLastPreview(session.messages);
  }
  state.sessions = [session];
  state.activeSessionId = session.id;
  saveSessions();
}

function saveSessions() {
  if (!state.sessionsPersonaId) return;
  const key = sessionsKey(state.sessionsPersonaId);
  const serialized = state.sessions.map(serializeSessionForStorage);
  if (storageSet(key, JSON.stringify({ activeId: state.activeSessionId, sessions: serialized }))) {
    return;
  }
  // Extreme localStorage quota fallback: keep full messages only for the active session
  // and let inactive sessions reload lazily from R2.
  try {
    const slim = {
      activeId: state.activeSessionId,
      sessions: serialized.slice(0, 30).map((s) =>
        s.id === state.activeSessionId
          ? s
          : { ...s, messages: [], cloudLoaded: false }
      )
    };
    storageSet(key, JSON.stringify(slim));
  } catch {
    // give up quietly; runtime state & R2 still work
  }
}

function applyCloudSessionToLocal(remote, existing) {
  const normalized = normalizeStoredSession({
    ...remote,
    name: remote.title || remote.name || existing?.name || "新对话",
    cloudLoaded: true,
    syncedAt: Math.max(Number(remote.updatedAt) || 0, Date.now())
  });
  if (!normalized) return existing || null;
  // Preserve hot in-memory dataUrls for the most recent user turns when ids match.
  if (existing && Array.isArray(existing.messages) && existing.messages.length > 0) {
    const existingById = new Map(existing.messages.map((m) => [m.id, m]));
    for (const msg of normalized.messages) {
      if (msg.role !== "user" || !Array.isArray(msg.images) || msg.images.length === 0) continue;
      const oldMsg = existingById.get(msg.id);
      if (!oldMsg || !Array.isArray(oldMsg.images)) continue;
      msg.images = msg.images.map((img, idx) => {
        const match =
          oldMsg.images.find(
            (o) =>
              (img.assetId && o.assetId === img.assetId) ||
              (img.sha256 && o.sha256 === img.sha256)
          ) || oldMsg.images[idx];
        return match?.dataUrl ? { ...img, dataUrl: match.dataUrl } : img;
      });
    }
    pruneOldInMemoryDataUrls(normalized);
  }
  return normalized;
}

async function fetchCloudSessionDetail(personaId, sessionId, options = {}) {
  if (!personaId || !sessionId || sessionId === "index") return null;
  try {
    const res = await api(
      `/api/sessions/${encodeURIComponent(sessionId)}?personaId=${encodeURIComponent(personaId)}`
    );
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    if (!data.session) return null;
    if (state.activePersonaId !== personaId) return null;
    const isCurrentlyStreamingThis =
      state.streaming && state.streaming.sessionId === sessionId;
    const idx = state.sessions.findIndex((s) => s.id === sessionId);
    const existing = idx >= 0 ? state.sessions[idx] : null;
    if ((existing?.revision || 0) > (data.session.revision || 0)) return existing;
    if (!options.afterConflict && sessionCloudPushQueue.has(JSON.stringify([personaId, sessionId]))) return existing;
    if (isCurrentlyStreamingThis) {
      // Only fold non-disruptive rollingSummary metadata while streaming.
      if (existing && data.session.rollingSummary) {
        existing.rollingSummary = data.session.rollingSummary;
        existing.rollingSummaryUpdatedAt = data.session.rollingSummaryUpdatedAt || "";
        existing.summarizedCount = data.session.summarizedCount || 0;
        existing.summarizedUpToMessageId = data.session.summarizedUpToMessageId || "";
        saveSessions();
      }
      return existing;
    }
    const merged = applyCloudSessionToLocal(data.session, existing);
    if (!merged) return null;
    if (idx >= 0) state.sessions[idx] = merged;
    else state.sessions.push(merged);
    sortSessionsInPlace();
    saveSessions();
    if (!options.silent) {
      renderSessionMenu();
      if (state.activeSessionId === sessionId) {
        renderChatFeed();
        renderHandoffStrip();
      }
    }
    return merged;
  } catch (err) {
    if (err instanceof AuthRequiredError) return null;
    console.error("fetchCloudSessionDetail failed", err);
    return null;
  }
}

function enqueueSessionWrite(personaId, sessionId, task) {
  if (!personaId || !sessionId || sessionId === "index") return Promise.reject(new Error("无效的会话 ID"));
  const key = JSON.stringify([personaId, sessionId]);
  const previous = sessionCloudPushQueue.get(key) || Promise.resolve();
  const next = previous.catch(() => null).then(task).finally(() => {
    if (sessionCloudPushQueue.get(key) === next) sessionCloudPushQueue.delete(key);
  });
  sessionCloudPushQueue.set(key, next);
  return next;
}

// Reconcile only the snapshot acknowledged by the server. Preserve message objects
// appended or still being streamed locally while this request was in flight.
function absorbSessionWrite(target, sent, remote) {
  if (remote.revision < (target.revision || 0)) return false;
  const absorbed = applyCloudSessionToLocal(remote, target);
  if (!absorbed) return false;
  const before = new Map(sent.messages.map(m => [m.id, JSON.stringify(m)]));
  const current = serializeSessionForCloud(target);
  const changed = new Map();
  current.messages.forEach((m, i) => {
    if (before.get(m.id) !== JSON.stringify(m) || state.streaming?.messageId === m.id)
      changed.set(m.id, target.messages[i]);
  });
  const deleted = new Set(remote.deletedMessageIds || []);
  target.messages = absorbed.messages.map(m => {
    const local = changed.get(m.id);
    changed.delete(m.id);
    return m.origin === "proactive" ? m : local || m;
  });
  for (const m of changed.values()) if (!deleted.has(m.id)) target.messages.push(m);
  target.revision = remote.revision;
  target.historyEpoch = remote.historyEpoch;
  target.deletedMessageIds = [...deleted];
  target.syncedAt = Number(remote.updatedAt) || Date.now();
  target.updatedAt = Math.max(target.updatedAt || 0, target.syncedAt);
  target.cloudLoaded = true;
  target.messageCount = target.messages.length;
  target.lastPreview = computeLastPreview(target.messages);
  for (const field of ["rollingSummary", "rollingSummaryUpdatedAt", "summarizedCount", "summarizedUpToMessageId"])
    target[field] = absorbed[field];
  return true;
}

function queueSessionCloudSave(session) {
  const personaId = state.activePersonaId;
  if (!personaId || !session?.id) return Promise.resolve(null);
  if (!state.health?.r2Bound) return Promise.resolve(null);
  // Skip uploading brand-new empty placeholder sessions without handoff context.
  if (session.messages.length === 0 && !session.handoffContext && !session.syncedAt && !session.archived) {
    return Promise.resolve(null);
  }
  return enqueueSessionWrite(personaId, session.id, async () => {
      const live = state.sessions.find(s => s.id === session.id);
      if (!live || state.activePersonaId !== personaId || state.sessionsPersonaId !== personaId) return null;
      const sent = serializeSessionForCloud(live);
      try {
        const res = await api(`/api/sessions/${encodeURIComponent(live.id)}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            personaId,
            session: sent
          })
        });
        if (!res.ok) {
          state.sessionsSyncState = "error";
          state.sessionsSyncError = `同步失败 (${res.status})`;
          renderSessionMenu();
          return null;
        }
        const data = await res.json().catch(() => ({}));
        if (state.activePersonaId !== personaId || state.sessionsPersonaId !== personaId) return null;
        const target = state.sessions.find(s => s.id === live.id);
        if (target && data.session && absorbSessionWrite(target, sent, data.session)) {
          saveSessions();
          if (state.activeSessionId === target.id && state.chatMode !== "group") {
            renderChatFeed();
          }
        }
        state.sessionsSyncState = "synced";
        state.sessionsSyncError = "";
        renderSessionMenu();
        return data.session || null;
      } catch (err) {
        if (err instanceof AuthRequiredError) return null;
        state.sessionsSyncState = "error";
        state.sessionsSyncError = err?.message || "网络异常";
        renderSessionMenu();
        return null;
      }
    });
}

function scheduleRollingSummaryRefresh(personaId, sessionId) {
  const key = `${personaId}:${sessionId}`;
  const oldTimer = sessionSummaryRefreshTimers.get(key);
  if (oldTimer) clearTimeout(oldTimer);
  const timer = setTimeout(() => {
    sessionSummaryRefreshTimers.delete(key);
    if (state.activePersonaId !== personaId) return;
    fetchCloudSessionDetail(personaId, sessionId).catch(() => undefined);
  }, 3500);
  sessionSummaryRefreshTimers.set(key, timer);
}

async function syncSessionsFromCloud(personaId) {
  if (!personaId || !state.health?.r2Bound) return;
  state.sessionsSyncState = "syncing";
  state.sessionsSyncError = "";
  renderSessionMenu();
  try {
    const res = await api(
      `/api/sessions?personaId=${encodeURIComponent(personaId)}&includeArchived=1`
    );
    if (!res.ok) {
      state.sessionsSyncState = "error";
      state.sessionsSyncError = `读取云端会话失败 (${res.status})`;
      renderSessionMenu();
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (state.activePersonaId !== personaId) return;

    const remoteEntries = Array.isArray(data.sessions) ? data.sessions : [];
    const remoteIndexUpdatedMs = Date.parse(data.updatedAt || "") || 0;
    const localById = new Map(state.sessions.map((s) => [s.id, s]));
    const remoteById = new Map(remoteEntries.map((e) => [e.id, e]));

    const merged = [];
    const toPush = [];
    const needsFetchIds = new Set();

    for (const entry of remoteEntries) {
      if (entry.id === "index") continue;
      const local = localById.get(entry.id);
      if (!local) {
        merged.push({
          id: entry.id,
          name: entry.title || "新对话",
          createdAt: entry.createdAt || entry.updatedAt || Date.now(),
          updatedAt: entry.updatedAt || Date.now(),
          archived: entry.archived === true,
          rollingSummary: "",
          rollingSummaryUpdatedAt: entry.rollingSummaryUpdatedAt || "",
          summarizedCount: 0,
          summarizedUpToMessageId: "",
          messageCount: entry.messageCount || 0,
          lastPreview: entry.lastPreview || "",
          cloudLoaded: false,
          syncedAt: entry.updatedAt || Date.now(),
          dismissedHandoffIds: [],
          seededHandoffId: "",
          handoffContext: null,
          messages: []
        });
        needsFetchIds.add(entry.id);
      } else {
        const remoteNewer =
          (entry.revision || 0) > (local.revision || 0) ||
          (entry.updatedAt || 0) > (local.updatedAt || 0) ||
          Boolean(
            entry.rollingSummaryUpdatedAt &&
              entry.rollingSummaryUpdatedAt !== local.rollingSummaryUpdatedAt
          ) ||
          local.cloudLoaded === false ||
          (entry.messageCount > 0 && local.messages.length === 0);
        if (remoteNewer) {
          local.name = entry.title || local.name;
          local.archived = entry.archived === true;
          local.messageCount = entry.messageCount || local.messageCount;
          local.lastPreview = entry.lastPreview || local.lastPreview;
          local.updatedAt = Math.max(local.updatedAt || 0, entry.updatedAt || 0);
          needsFetchIds.add(entry.id);
        } else if ((local.updatedAt || 0) > (entry.updatedAt || 0) && local.messages.length > 0) {
          toPush.push(local);
        } else {
          local.syncedAt = Math.max(local.syncedAt || 0, entry.updatedAt || 0);
        }
        merged.push(local);
      }
    }

    for (const local of state.sessions) {
      if (remoteById.has(local.id)) continue;
      // If it was synced before and removed remotely afterwards, drop the local copy.
      if (local.syncedAt > 0 && remoteIndexUpdatedMs > local.syncedAt) {
        continue;
      }
      const hasContent = local.messages.length > 0 || Boolean(local.handoffContext);
      if (hasContent) {
        merged.push(local);
        toPush.push(local);
      } else if (merged.every((s) => s.archived)) {
        // Keep the empty placeholder only if there are no active cloud sessions yet.
        merged.push(local);
      }
    }

    if (merged.length === 0) {
      merged.push(createSession("新对话"));
    }

    state.sessions = merged;
    sortSessionsInPlace();

    const activeObj = state.sessions.find((s) => s.id === state.activeSessionId);
    const preferredActive = state.sessions.find((s) => !s.archived) || state.sessions[0];
    // On a fresh device that only had an auto-created empty session, auto-switch to the
    // most recent cloud session seamlessly.
    if (
      !activeObj ||
      (activeObj.messages.length === 0 &&
        !activeObj.handoffContext &&
        !activeObj.syncedAt &&
        preferredActive &&
        preferredActive.id !== activeObj.id)
    ) {
      state.activeSessionId = preferredActive.id;
    }

    saveSessions();
    state.sessionsSyncState = "synced";
    state.sessionsSyncError = "";
    renderSessionMenu();

    if (needsFetchIds.has(state.activeSessionId)) {
      await fetchCloudSessionDetail(personaId, state.activeSessionId);
    } else {
      maybeSeedEmptySessionWithHandoff();
      renderChatAll();
    }

    for (const pending of toPush) {
      queueSessionCloudSave(pending);
    }
  } catch (err) {
    if (err instanceof AuthRequiredError) return;
    console.error("syncSessionsFromCloud failed", err);
    state.sessionsSyncState = "error";
    state.sessionsSyncError = err?.message || "同步失败";
    renderSessionMenu();
  }
}

function currentSession() {
  if (state.sessions.length === 0) return null;
  return state.sessions.find((s) => s.id === state.activeSessionId) || state.sessions[0];
}

function ensureSession() {
  let session = currentSession();
  if (!session) {
    session = createSession("新对话");
    state.sessions.push(session);
    state.activeSessionId = session.id;
  }
  return session;
}

async function switchSession(id) {
  if (id === "index") return;
  if (state.streaming) {
    showToast("模型正在生成，请先停止");
    return;
  }
  const target = state.sessions.find((s) => s.id === id);
  if (!target) return;
  state.activeSessionId = id;
  maybeSeedEmptySessionWithHandoff();
  saveSessions();
  renderChatAll();
  hideChatStatus();
  if (state.activePersonaId && (target.cloudLoaded === false || (target.syncedAt > 0 && target.messages.length === 0 && target.messageCount > 0))) {
    await fetchCloudSessionDetail(state.activePersonaId, id);
  }
}

function positionSessionMenu() {
  const toggle = document.getElementById("chatSessionToggle");
  const panel = document.getElementById("chatSessionPanel");
  if (!toggle || !panel || panel.hidden) return;
  const rect = toggle.getBoundingClientRect();
  const margin = 12;
  const panelWidth = Math.min(330, window.innerWidth - margin * 2);
  const left = Math.max(margin, Math.min(rect.left, window.innerWidth - panelWidth - margin));
  const top = Math.max(margin, rect.bottom + 6);
  const availableHeight = Math.max(180, window.innerHeight - top - 20);
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
  panel.style.maxHeight = `${Math.min(440, Math.round(availableHeight))}px`;
}

function isSessionMenuOpen() {
  const panel = document.getElementById("chatSessionPanel");
  return Boolean(panel && !panel.hidden);
}

function openSessionMenu() {
  const toggle = document.getElementById("chatSessionToggle");
  const panel = document.getElementById("chatSessionPanel");
  const backdrop = document.getElementById("chatSessionBackdrop");
  if (!toggle || !panel) return;
  renderSessionMenu();
  if (backdrop) backdrop.hidden = false;
  panel.hidden = false;
  toggle.setAttribute("aria-expanded", "true");
  positionSessionMenu();
}

function closeSessionMenu() {
  const toggle = document.getElementById("chatSessionToggle");
  const panel = document.getElementById("chatSessionPanel");
  const backdrop = document.getElementById("chatSessionBackdrop");
  if (panel) panel.hidden = true;
  if (backdrop) backdrop.hidden = true;
  if (toggle) toggle.setAttribute("aria-expanded", "false");
}

function toggleSessionMenu() {
  if (isSessionMenuOpen()) closeSessionMenu();
  else openSessionMenu();
}

function newChatSession() {
  if (state.streaming) {
    showToast("模型正在生成，请先停止");
    return;
  }
  const handoff = state.autoHandoffNewChat ? getActiveHandoff() : null;
  const seededName = handoff
    ? `续上 · ${handoff.sourceSessionTitle || handoff.deviceName || "接力"}`.slice(0, 80)
    : "新对话";
  const session = createSession(seededName);
  if (handoff) seedSessionWithHandoff(session, handoff);
  state.sessions.unshift(session);
  sortSessionsInPlace();
  state.activeSessionId = session.id;
  saveSessions();
  if (handoff) queueSessionCloudSave(session);
  renderChatAll();
  hideChatStatus();
  closeSessionMenu();
  document.getElementById("chatInput").focus();
  if (handoff) {
    showToast(`已自动续上来自 ${handoff.deviceName || "另一台设备"} 的接力`);
  }
}

function renameSession(id) {
  const session = state.sessions.find((s) => s.id === id);
  if (!session) return;
  const next = window.prompt("重命名会话", session.name);
  if (next === null) return;
  const name = next.trim();
  if (!name) {
    showToast("会话名不能为空");
    return;
  }
  session.name = name.slice(0, 80);
  session.updatedAt = Date.now();
  sortSessionsInPlace();
  saveSessions();
  queueSessionCloudSave(session);
  renderSessionMenu();
}

function toggleArchiveSession(id) {
  if (state.streaming && state.streaming.sessionId === id) {
    showToast("模型正在生成，请先停止");
    return;
  }
  const session = state.sessions.find((s) => s.id === id);
  if (!session) return;
  session.archived = !session.archived;
  session.updatedAt = Date.now();
  sortSessionsInPlace();
  if (session.archived && state.activeSessionId === id) {
    const nextActive = state.sessions.find((s) => !s.archived);
    if (nextActive) {
      state.activeSessionId = nextActive.id;
    } else {
      const fresh = createSession("新对话");
      state.sessions.unshift(fresh);
      state.activeSessionId = fresh.id;
    }
  }
  saveSessions();
  queueSessionCloudSave(session);
  renderChatAll();
  showToast(session.archived ? "已归档会话" : "已恢复会话");
}

async function deleteSession(id) {
  if (id === "index") return;
  if (state.streaming) {
    showToast("模型正在生成，请先停止");
    return;
  }
  const session = state.sessions.find((s) => s.id === id);
  if (!session) return;
  if (!window.confirm(`删除会话「${session.name}」？本地与云端的该会话记录都将被移除。`)) return;
  const personaId = state.activePersonaId;
  state.sessions = state.sessions.filter((s) => s.id !== id);
  if (state.sessions.length === 0) {
    const fresh = createSession("新对话");
    state.sessions.push(fresh);
    state.activeSessionId = fresh.id;
  } else if (state.activeSessionId === id) {
    const nextActive = state.sessions.find((s) => !s.archived) || state.sessions[0];
    state.activeSessionId = nextActive.id;
  }
  saveSessions();
  renderSessionMenu();
  renderChatFeed();
  hideChatStatus();
  if (personaId && state.health?.r2Bound) {
    try {
      await enqueueSessionWrite(personaId, id, async () => {
          const res = await api(
        `/api/sessions/${encodeURIComponent(id)}?personaId=${encodeURIComponent(personaId)}`,
        { method: "DELETE" }
          );
          if (!res.ok) throw new Error(String(res.status));
        });
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) {
        showToast(`云端删除失败：${err?.message || err}`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Shared lookups
// ---------------------------------------------------------------------------

function findAsset(id) {
  return (state.vault?.assets || []).find((a) => a.id === id) || null;
}

function isStickerAssetClient(asset) {
  if (!asset || asset.archived) return false;
  if (asset.category === "stickers") return true;
  return Array.isArray(asset.tags) && asset.tags.some((t) => STICKER_TAG_RE.test(String(t || "").trim()));
}

function getGalleryConfig() {
  const raw = state.vault?.galleryConfig;
  const categories = Array.isArray(raw?.categories) ? raw.categories : [];
  const stickerMoods =
    Array.isArray(raw?.stickerMoods) && raw.stickerMoods.length > 0
      ? raw.stickerMoods
      : [...DEFAULT_STICKER_MOODS];
  return { categories, stickerMoods };
}

function resolveAssetCategory(asset) {
  if (!asset) return "wardrobe";
  if (
    asset.category === "stickers" ||
    (Array.isArray(asset.tags) && asset.tags.some((t) => STICKER_TAG_RE.test(String(t || "").trim())))
  ) {
    return "stickers";
  }
  const { categories } = getGalleryConfig();
  if (asset.category && categories.some((c) => c.id === asset.category)) {
    return asset.category;
  }
  return "wardrobe";
}

function getAssetMoodTags(asset) {
  if (!asset || !Array.isArray(asset.tags)) return [];
  return asset.tags
    .map((t) => String(t || "").trim())
    .filter((t) => t && !STICKER_TAG_RE.test(t));
}

const CATEGORY_ICON_IDS = new Set([
  "folder",
  "camera",
  "palette",
  "sparkles",
  "heart",
  "moon",
  "star",
  "image",
  "tag",
  "bookmark",
  "hanger",
  "smile",
  "grid"
]);

const LEGACY_EMOJI_TO_ICON = {
  "📷": "camera",
  "🎨": "palette",
  "✨": "sparkles",
  "🎀": "heart",
  "🌙": "moon",
  "💌": "bookmark",
  "🐾": "smile",
  "👗": "hanger",
  "🗂️": "folder",
  "🗂": "folder"
};

function normalizeCategoryIcon(raw, fallback = "folder") {
  const key = String(raw || "").trim();
  if (CATEGORY_ICON_IDS.has(key)) return key;
  if (LEGACY_EMOJI_TO_ICON[key]) return LEGACY_EMOJI_TO_ICON[key];
  return fallback;
}

function getCategoryMeta(categoryId) {
  if (categoryId === "all") return { id: "all", name: "全部", icon: "grid", builtin: true };
  if (categoryId === "wardrobe") return { id: "wardrobe", name: "衣橱立绘", icon: "hanger", builtin: true };
  if (categoryId === "stickers") return { id: "stickers", name: "表情包", icon: "smile", builtin: true };
  const found = getGalleryConfig().categories.find((c) => c.id === categoryId);
  if (found) return { ...found, icon: normalizeCategoryIcon(found.icon, "folder"), builtin: false };
  return { id: "wardrobe", name: "衣橱立绘", icon: "hanger", builtin: true };
}

function getStickerAssets() {
  return (state.vault?.assets || []).filter(isStickerAssetClient);
}

function getStickerLabel(asset) {
  if (!asset) return "贴纸";
  const moodTags = (asset.tags || [])
    .map((t) => String(t || "").trim())
    .filter((t) => t && !STICKER_TAG_RE.test(t));
  if (moodTags.length > 0) return moodTags.slice(0, 2).join(" · ");
  if (asset.summary && asset.summary.trim()) return truncate(asset.summary.trim(), 20);
  return truncate((asset.filename || "贴纸").replace(/\.[^.]+$/, ""), 18);
}

function suggestOutfitTheme(asset) {
  const hay = `${asset?.filename || ""} ${asset?.summary || ""} ${(asset?.tags || []).join(" ")}`.toLowerCase();
  if (/(neon|霓虹|赛博|电光|cyber)/.test(hay)) {
    return { themePresetId: "neon", accent: "#22d3ee", secondary: "#f43f9e" };
  }
  if (/(hydrogen|水光|冰海|琉璃|海洋|蔚蓝|浅蓝)/.test(hay)) {
    return { themePresetId: "hydrogen", accent: "#0284c7", secondary: "#ec4899" };
  }
  if (/(carbon|黑钻|高定|礼服|晚礼|黑金|曜石)/.test(hay)) {
    return { themePresetId: "carbon", accent: "#e6c27a", secondary: "#c4b5fd" };
  }
  if (/(圣诞|xmas|christmas|平安夜|红金|麋鹿)/.test(hay)) {
    return { themePresetId: "ethereal", accent: "#fb7185", secondary: "#e8c170" };
  }
  if (/(helium|氦|烈焰|太阳|暖阳|金焰|火焰)/.test(hay)) {
    return { themePresetId: "carbon", accent: "#f59e0b", secondary: "#fb7185" };
  }
  if (/(睡衣|星夜|晚安|毛茸茸|家居)/.test(hay)) {
    return { themePresetId: "ethereal", accent: "#8b6eff", secondary: "#ffb1c4" };
  }
  return { themePresetId: "ethereal", accent: "#8b6eff", secondary: "#ffb1c4" };
}

function activeDisplayAvatarAsset() {
  const vault = state.vault;
  if (!vault) return null;
  const assets = vault.assets || [];
  const outfitAssetId = vault.outfit?.outfitAssetId;
  if (outfitAssetId) {
    const outfitAsset = assets.find((a) => a.id === outfitAssetId && !a.archived);
    if (outfitAsset) return outfitAsset;
  }
  const p = vault.persona;
  return (
    assets.find((a) => a.id === p?.avatarAssetId) ||
    assets.find((a) => (a.mimeType || "").startsWith("image/") && !isStickerAssetClient(a)) ||
    assets.find((a) => (a.mimeType || "").startsWith("image/")) ||
    null
  );
}

function applyOutfitTheme(outfit) {
  if (!outfit) return;
  const patch = {
    followSystem: false,
    ...(outfit.themePresetId ? { presetId: outfit.themePresetId } : {}),
    ...(outfit.accent ? { accent: outfit.accent } : {}),
    ...(outfit.secondary ? { secondary: outfit.secondary } : {}),
    ...(outfit.wallpaperAssetId || outfit.outfitAssetId
      ? { wallpaperAssetId: outfit.wallpaperAssetId || outfit.outfitAssetId }
      : {})
  };
  updateThemeSettings(patch);
}

async function wearOutfitAsset(asset) {
  if (!asset || state.outfitSaving) return;
  if (asset.archived) {
    showToast("已归档的资源不能换上");
    return;
  }
  state.outfitSaving = true;
  const prevOutfit = state.vault?.outfit ? { ...state.vault.outfit } : null;
  const prevTheme = { ...getThemeSettings() };
  const rollbackOutfit = () => {
    if (state.vault) state.vault.outfit = prevOutfit;
    updateThemeSettings(prevTheme);
    renderAll();
    if (state.lightboxAssetId === asset.id) renderLightboxActions(asset);
  };
  const suggested = suggestOutfitTheme(asset);
  const label =
    (asset.summary || "").trim().slice(0, 60) ||
    (asset.filename || "").replace(/\.[^.]+$/, "").trim() ||
    "新装扮";
  const optimistic = {
    schemaVersion: 1,
    personaId: state.activePersonaId,
    outfitAssetId: asset.id,
    label,
    description: (asset.summary || "").trim(),
    tags: asset.tags || [],
    ...suggested,
    wallpaperAssetId: asset.id,
    updatedAt: new Date().toISOString(),
    updatedByDevice: state.health?.deviceId || "mobile-pwa"
  };

  if (state.vault) state.vault.outfit = optimistic;
  applyOutfitTheme(optimistic);
  renderAll();
  if (state.lightboxAssetId === asset.id) renderLightboxActions(asset);

  try {
    const res = await api("/api/outfit", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        personaId: state.activePersonaId,
        outfitAssetId: asset.id,
        label,
        description: optimistic.description,
        tags: optimistic.tags,
        themePresetId: suggested.themePresetId,
        accent: suggested.accent,
        secondary: suggested.secondary,
        wallpaperAssetId: asset.id
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      rollbackOutfit();
      showToast(data.error || "同步装扮失败，已恢复原主题");
      return;
    }
    if (state.vault && data.outfit) state.vault.outfit = data.outfit;
    renderAll();
    if (state.lightboxAssetId === asset.id) renderLightboxActions(asset);
    showToast(`已换上「${truncate(label, 20)}」，壁纸与主题已同步`);
  } catch (err) {
    rollbackOutfit();
    if (!(err instanceof AuthRequiredError)) showToast(`换装同步失败，已恢复原主题：${err.message}`);
  } finally {
    state.outfitSaving = false;
  }
}

async function clearCurrentOutfit() {
  if (!state.activePersonaId || state.outfitSaving) return;
  state.outfitSaving = true;
  try {
    const res = await api(
      `/api/outfit?personaId=${encodeURIComponent(state.activePersonaId)}`,
      { method: "DELETE" }
    );
    if (!res.ok) {
      showToast(await errorText(res, "恢复默认装扮失败"));
      return;
    }
    if (state.vault) state.vault.outfit = null;
    renderAll();
    if (state.lightboxAssetId) {
      const asset = findAsset(state.lightboxAssetId);
      if (asset) renderLightboxActions(asset);
    }
    showToast("已恢复默认装扮与头像");
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) showToast(`操作失败：${err.message}`);
  } finally {
    state.outfitSaving = false;
  }
}

function localTimezoneOffsetMinutes() {
  return -new Date().getTimezoneOffset();
}

function formatLocalIsoDate(offsetMinutes = localTimezoneOffsetMinutes()) {
  const shifted = new Date(Date.now() + offsetMinutes * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function resolveClientDailySlot(offsetMinutes = localTimezoneOffsetMinutes()) {
  const shifted = new Date(Date.now() + offsetMinutes * 60_000);
  const hour = shifted.getUTCHours();
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  if (hour >= 18 && hour < 23) return "evening";
  return "night";
}

function visibleDailySlotKeys(offsetMinutes = localTimezoneOffsetMinutes()) {
  const shifted = new Date(Date.now() + offsetMinutes * 60_000);
  const hour = shifted.getUTCHours();
  if (hour < 5) return ["night"];
  if (hour < 12) return ["morning"];
  if (hour < 18) return ["morning", "afternoon"];
  if (hour < 23) return ["morning", "afternoon", "evening"];
  return ["morning", "afternoon", "evening", "night"];
}

function activeDailyStatusLine() {
  const ds = state.vault?.dailyStatus;
  if (!ds || !ds.slots) return "";
  const today = formatLocalIsoDate(ds.timezoneOffsetMinutes ?? localTimezoneOffsetMinutes());
  if (ds.date !== today) return "";
  const slotKey = resolveClientDailySlot(ds.timezoneOffsetMinutes ?? localTimezoneOffsetMinutes());
  const text = ds.slots[slotKey];
  if (!text) return "";
  return `${DAILY_SLOT_LABELS[slotKey] || ""} · ${text}`;
}

function updateTopBarSubtitle() {
  const subtitleEl = document.getElementById("pageSubtitle");
  if (!subtitleEl) return;
  if (state.currentTab === "chat") {
    if (state.chatMode === "hub") {
      subtitleEl.classList.remove("is-daily-status");
      subtitleEl.title = "";
      const fc = (state.socialHub?.friends || state.personas || []).length;
      const gc = (state.socialHub?.groups || []).length;
      subtitleEl.textContent = `${fc} 位好友 · ${gc} 个群聊`;
      return;
    }
    if (state.chatMode === "group" && state.activeGroup) {
      subtitleEl.classList.remove("is-daily-status");
      subtitleEl.title = "";
      const names = (state.activeGroup.memberPersonaIds || []).map((pid) => personaDisplayName(pid));
      subtitleEl.textContent = names.length ? names.join("、") : "多人设群聊";
      return;
    }
    const dailyLine = activeDailyStatusLine();
    if (dailyLine) {
      subtitleEl.textContent = dailyLine;
      subtitleEl.classList.add("is-daily-status");
      subtitleEl.title = "点击查看今日 4 时段轻日程";
      return;
    }
  }
  subtitleEl.classList.remove("is-daily-status");
  subtitleEl.title = "";
  const meta = TAB_META[state.currentTab];
  if (meta) subtitleEl.textContent = meta.subtitle;
}

async function ensureDailyStatus(options = {}) {
  const personaId = state.activePersonaId;
  if (!personaId || !state.health?.r2Bound) return;
  const tzOffset = localTimezoneOffsetMinutes();
  const today = formatLocalIsoDate(tzOffset);
  const existing = state.vault?.dailyStatus;
  if (!options.forceRefresh && existing && existing.date === today) {
    renderDailyStatusCard();
    updateTopBarSubtitle();
    return;
  }
  if (state.dailyStatusLoading) return;
  state.dailyStatusLoading = true;
  renderDailyStatusCard();
  try {
    const res = await api(
      `/api/daily-status?personaId=${encodeURIComponent(personaId)}&tzOffset=${encodeURIComponent(String(tzOffset))}${options.forceRefresh ? "&refresh=1" : ""}`
    );
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    if (state.activePersonaId !== personaId) return;
    if (state.vault && data.dailyStatus) {
      state.vault.dailyStatus = data.dailyStatus;
      updateTopBarSubtitle();
      renderDailyStatusCard();
      if (options.forceRefresh) showToast("今日状态已刷新");
    }
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) console.error("ensureDailyStatus failed", err);
  } finally {
    state.dailyStatusLoading = false;
    renderDailyStatusCard();
  }
}

function renderDailyStatusCard() {
  const slotsEl = document.getElementById("dailyStatusSlots");
  const dateEl = document.getElementById("dailyStatusDate");
  const btn = document.getElementById("btnRefreshDailyStatus");
  if (!slotsEl) return;
  if (btn) btn.disabled = state.dailyStatusLoading;
  const ds = state.vault?.dailyStatus;
  if (!ds || !ds.slots) {
    if (dateEl) dateEl.textContent = state.dailyStatusLoading ? "生成中…" : "今日";
    slotsEl.innerHTML = `<p class="form-hint">${state.dailyStatusLoading ? "正在感知今日状态…" : "尚未生成今日动态，点击右上角「换一批」即可生成。"}</p>`;
    return;
  }
  const tzOffset = ds.timezoneOffsetMinutes ?? localTimezoneOffsetMinutes();
  const shortDate = /^\d{4}-\d{2}-\d{2}$/.test(ds.date) ? ds.date.slice(5) : ds.date;
  if (dateEl) dateEl.textContent = shortDate;
  const currentSlot = resolveClientDailySlot(tzOffset);
  const visibleKeys = visibleDailySlotKeys(tzOffset);
  const remainingCount = DAILY_SLOT_ORDER.length - visibleKeys.length;
  const rowsHtml = visibleKeys
    .map((key) => {
      const active = key === currentSlot;
      return `<div class="daily-slot-item ${active ? "is-current" : "is-past"}">
        <span class="daily-slot-badge">${escapeHtml(DAILY_SLOT_LABELS[key])}</span>
        <span class="daily-slot-text">${escapeHtml(ds.slots[key] || "")}</span>
      </div>`;
    })
    .join("");
  const footHtml =
    remainingCount > 0
      ? `<p class="daily-status-foot">后续时段动态将在对应时间自然解锁</p>`
      : "";
  slotsEl.innerHTML = rowsHtml + footHtml;
}

function renderStickerTray() {
  const grid = document.getElementById("stickerTrayGrid");
  const moodsEl = document.getElementById("stickerTrayMoods");
  if (!grid) return;
  const stickers = getStickerAssets();
  if (moodsEl) {
    if (stickers.length === 0) {
      moodsEl.hidden = true;
      moodsEl.innerHTML = "";
    } else {
      const moodCounts = new Map();
      for (const s of stickers) {
        for (const mood of getAssetMoodTags(s)) {
          moodCounts.set(mood, (moodCounts.get(mood) || 0) + 1);
        }
      }
      const moodList = ["全部", ...Array.from(moodCounts.entries()).sort((a, b) => b[1] - a[1]).map(([m]) => m)];
      if (!moodList.includes(state.stickerTrayMood)) state.stickerTrayMood = "全部";
      moodsEl.hidden = moodList.length <= 1;
      moodsEl.innerHTML = moodList
        .map(
          (m) =>
            `<button type="button" class="chip chip-xs ${m === state.stickerTrayMood ? "active" : ""}" data-tray-mood="${escapeHtml(m)}">${escapeHtml(m)}</button>`
        )
        .join("");
    }
  }
  if (stickers.length === 0) {
    grid.innerHTML = `<div class="sticker-tray-empty">
      <p>还没有表情包贴纸。点右上角「+ 批量导入」一次上传整套表情包并自动分类情绪，就能在这里一键发送啦~</p>
    </div>`;
    return;
  }
  const filtered =
    state.stickerTrayMood === "全部"
      ? stickers
      : stickers.filter((a) => getAssetMoodTags(a).includes(state.stickerTrayMood));
  if (filtered.length === 0) {
    grid.innerHTML = `<div class="sticker-tray-empty"><p>「${escapeHtml(state.stickerTrayMood)}」下暂时没有表情包。</p></div>`;
    return;
  }
  grid.innerHTML = filtered
    .map(
      (a) => `<button type="button" class="sticker-tile" data-send-sticker="${escapeHtml(a.id)}" title="${escapeHtml(getStickerLabel(a))}">
        <img src="${escapeHtml(thumbUrl(a))}" alt="${escapeHtml(getStickerLabel(a))}" loading="lazy" />
        <span>${escapeHtml(getStickerLabel(a))}</span>
      </button>`
    )
    .join("");
}

function closeStickerTray() {
  const tray = document.getElementById("stickerTray");
  if (tray) tray.hidden = true;
}

function toggleStickerTray() {
  const tray = document.getElementById("stickerTray");
  if (!tray) return;
  const willOpen = tray.hidden;
  if (willOpen) {
    renderStickerTray();
    tray.hidden = false;
    const tools = document.getElementById("composerTools");
    const addBtn = document.getElementById("btnComposerAdd");
    if (tools) tools.hidden = true;
    if (addBtn) {
      addBtn.classList.remove("is-open");
      addBtn.setAttribute("aria-expanded", "false");
    }
    requestAnimationFrame(() => scrollFeedToBottom());
  } else {
    tray.hidden = true;
  }
}

function hasPendingApproval(action, targetId) {
  return (state.vault?.approvals || []).some(
    (a) => a.status === "pending" && a.action === action && a.targetId === targetId
  );
}

function endpointList() {
  const list = state.vault?.endpoints || state.health?.endpoints || [];
  return Array.isArray(list) ? list : [];
}

// ---------------------------------------------------------------------------
// Chat rendering
// ---------------------------------------------------------------------------

function renderSessionMenu() {
  const session = currentSession();
  document.getElementById("chatSessionSummary").textContent = session ? session.name : "新对话";
  const list = document.getElementById("chatSessionList");
  const activeSessions = state.sessions.filter((s) => !s.archived);
  const archivedSessions = state.sessions.filter((s) => s.archived);
  const visible = state.sessionsShowArchived
    ? [...activeSessions, ...archivedSessions]
    : activeSessions.length > 0
      ? activeSessions
      : state.sessions;

  const syncLabel =
    state.sessionsSyncState === "syncing"
      ? "同步云端会话中…"
      : state.sessionsSyncState === "error"
        ? state.sessionsSyncError || "云端同步失败"
        : state.health?.r2Bound
          ? `云端已同步 · ${activeSessions.length}/30`
          : "仅本地缓存";

  const statusBar = `<div class="session-sync-bar">
    <span class="session-sync-text ${state.sessionsSyncState === "error" ? "is-error" : ""}">${svgIcon("cloud")}<span>${escapeHtml(syncLabel)}</span></span>
    <div class="session-sync-actions">
      ${archivedSessions.length > 0 ? `<button type="button" class="session-text-btn" data-toggle-archived-sessions>${state.sessionsShowArchived ? "隐藏归档" : `归档 (${archivedSessions.length})`}</button>` : ""}
      ${state.health?.r2Bound ? `<button type="button" class="session-icon-btn" data-sync-sessions-now title="刷新云端会话" aria-label="刷新云端会话">${svgIcon("refresh")}</button>` : ""}
    </div>
  </div>`;

  const itemsHtml = visible
    .map((s) => {
      const count = s.messages.length || s.messageCount || 0;
      const summaryBadge = s.rollingSummary || s.rollingSummaryUpdatedAt ? " · 已摘要" : "";
      const archivedBadge = s.archived ? " · 已归档" : "";
      return `<div class="session-item ${s.id === state.activeSessionId ? "active" : ""} ${s.archived ? "is-archived" : ""}">
        <button type="button" class="session-pick" data-session-id="${escapeHtml(s.id)}">
          <span class="session-name">${escapeHtml(s.name)}</span>
          <small>${count} 条 · ${escapeHtml(formatShortDate(s.updatedAt) || "")}${summaryBadge}${archivedBadge}</small>
        </button>
        <button type="button" class="session-icon-btn" data-archive-session="${escapeHtml(s.id)}" title="${s.archived ? "取消归档" : "归档"}" aria-label="${s.archived ? "取消归档会话" : "归档会话"}">${svgIcon("archive")}</button>
        <button type="button" class="session-icon-btn" data-rename-session="${escapeHtml(s.id)}" title="重命名" aria-label="重命名会话">${svgIcon("edit")}</button>
        <button type="button" class="session-icon-btn" data-delete-session="${escapeHtml(s.id)}" title="删除" aria-label="删除会话">${svgIcon("trash")}</button>
      </div>`;
    })
    .join("");

  list.innerHTML = statusBar + itemsHtml;
}

function renderEndpointSelector() {
  const wrap = document.getElementById("endpointSelectWrap");
  const select = document.getElementById("chatEndpointSelect");
  const allow = state.vault?.allowClientModelSwitch ?? state.health?.allowClientModelSwitch ?? false;
  const enabled = endpointList().filter((e) => e.enabled);
  if (!allow || enabled.length === 0) {
    wrap.hidden = true;
    state.endpointChoice = "";
    return;
  }
  wrap.hidden = false;
  if (state.endpointChoice && !enabled.some((e) => e.id === state.endpointChoice)) {
    state.endpointChoice = "";
  }
  select.innerHTML =
    `<option value="">自动容错</option>` +
    enabled
      .map(
        (e) =>
          `<option value="${escapeHtml(e.id)}" title="${escapeHtml(e.name)}${e.isPrimary ? "（主）" : ""} · ${escapeHtml(e.model)}">${escapeHtml(e.name)}${e.isPrimary ? "（主）" : ""} · ${escapeHtml(e.model)}</option>`
      )
      .join("");
  select.value = state.endpointChoice;
  const selectedEndpoint = enabled.find((e) => e.id === state.endpointChoice);
  select.title = selectedEndpoint
    ? `${selectedEndpoint.name}${selectedEndpoint.isPrimary ? "（主）" : ""} · ${selectedEndpoint.model}`
    : "自动容错（主→备）· 主端点失败时自动切换备用端点";
}

function renderHandoffStrip() {
  const handoff = state.vault?.handoff || null;
  const dot = document.getElementById("handoffDot");
  if (dot) dot.hidden = !isHandoffActive(handoff);

  const bar = document.getElementById("handoffAutoBar");
  const session = currentSession();
  const linked =
    Boolean(handoff) &&
    Boolean(session?.handoffContext) &&
    session.handoffContext.handoffId === handoff.id;
  if (bar) {
    bar.hidden = !linked;
    if (linked) {
      const auto = session.seededHandoffId === handoff.id;
      const source = escapeHtml(handoff.deviceName || "另一台设备");
      const title = handoff.sourceSessionTitle
        ? ` · ${escapeHtml(handoff.sourceSessionTitle)}`
        : "";
      bar.innerHTML = `<span class="handoff-auto-text">${svgIcon("check")}${auto ? "已自动续上来自" : "已接入来自"} <strong>${source}</strong> 的接力${title}</span>${
        isHandoffActive(handoff)
          ? `<button type="button" class="btn-secondary btn-xs" id="btnHandoffBarComplete">标记完成接力</button>`
          : ""
      }`;
    } else {
      bar.innerHTML = "";
    }
  }
  renderHandoffNoticeCard();
}

function renderAttachmentBar() {
  const bar = document.getElementById("attachmentBar");
  const preview = document.getElementById("attachmentPreview");
  const items = state.pendingAttachments;
  if (!items.length) {
    bar.hidden = true;
    preview.innerHTML = "";
    return;
  }
  bar.hidden = false;
  preview.innerHTML = items
    .map(
      (item) => `<div class="attach-chip">
        <img src="${escapeHtml(item.dataUrl)}" alt="${escapeHtml(item.name || "图片")}" />
        <span class="attach-name">${escapeHtml(truncate(item.name || "图片", 18))}</span>
        <button type="button" class="attach-remove" data-remove-attachment="${escapeHtml(item.id)}" aria-label="移除图片">${svgIcon("close")}</button>
      </div>`
    )
    .join("");
  const saveBox = document.getElementById("chkSaveAttachments");
  const allowUpload = Boolean(state.vault?.features?.allowImageUpload ?? state.health?.features?.allowImageUpload);
  saveBox.disabled = !allowUpload;
  document.getElementById("saveAttachmentsLabel").title = allowUpload
    ? "发送时把附件同时保存到资源库"
    : "桌面端已关闭手机端图片上传权限";
}

function renderProposalCard(msg) {
  const holder = msg.memoryProposal;
  if (!holder || !holder.proposal) return "";
  const p = holder.proposal;
  if (holder.state === "saved") {
    return `<div class="proposal-card saved"><span class="proposal-saved">${svgIcon("check")}已存入手记：${escapeHtml(p.title)}</span></div>`;
  }
  if (holder.state === "ignored") return "";
  return `<div class="proposal-card">
    <div class="proposal-head">
      <span class="proposal-badge">${svgIcon("sparkles")}想记下这段回忆</span>
      <span class="proposal-meta">${p.mood ? `${escapeHtml(p.mood)} · ` : ""}重要度 ${escapeHtml(String(p.importance ?? 4))}</span>
    </div>
    <strong class="proposal-title">${escapeHtml(p.title)}</strong>
    <p class="proposal-content">${escapeHtml(p.content)}</p>
    <div class="tag-row">${(p.tags || []).map((t) => `<span class="tag-pill">#${escapeHtml(t)}</span>`).join("")}</div>
    <div class="proposal-actions">
      <button type="button" class="btn-primary btn-xs" data-chat-action="proposal-save">一键入库</button>
      <button type="button" class="btn-secondary btn-xs" data-chat-action="proposal-edit">编辑</button>
      <button type="button" class="btn-secondary btn-xs" data-chat-action="proposal-ignore">忽略</button>
    </div>
  </div>`;
}

function messageImageHtml(img) {
  if (img.dataUrl) {
    return `<img class="msg-attachment" src="${escapeHtml(img.dataUrl)}" alt="${escapeHtml(img.name || "图片")}" />`;
  }
  const linkedAsset = img.assetId ? findAsset(img.assetId) : null;
  if (linkedAsset) {
    return `<button type="button" class="msg-attachment-btn" data-chat-asset-id="${escapeHtml(linkedAsset.id)}" title="${escapeHtml(linkedAsset.filename)}"><img class="msg-attachment" src="${escapeHtml(thumbUrl(linkedAsset))}" alt="${escapeHtml(linkedAsset.filename)}" loading="lazy" /></button>`;
  }
  if (img.sha256 && state.activePersonaId && ASSET_SHA256_RE.test(img.sha256)) {
    const src = thumbUrl({ personaId: state.activePersonaId, sha256: img.sha256 });
    return `<img class="msg-attachment" src="${escapeHtml(src)}" alt="${escapeHtml(img.name || "图片")}" loading="lazy" />`;
  }
  const label = img.summary || img.name || "历史图片（已按省流策略省略）";
  return `<span class="msg-attachment-omitted">${svgIcon("image")}<span>${escapeHtml(truncate(label, 36))}</span></span>`;
}

function messageStickersHtml(msg) {
  const stickers = Array.isArray(msg?.stickers) ? msg.stickers : [];
  if (stickers.length === 0) return "";
  const items = stickers
    .map((s) => {
      const asset = findAsset(s.assetId);
      const src = asset
        ? thumbUrl(asset)
        : s.sha256 && state.activePersonaId && ASSET_SHA256_RE.test(s.sha256)
          ? thumbUrl({ personaId: state.activePersonaId, sha256: s.sha256 })
          : "";
      if (!src) return "";
      const label = s.label || (asset ? getStickerLabel(asset) : "贴纸");
      return `<button type="button" class="msg-sticker-btn" data-chat-asset-id="${escapeHtml(s.assetId)}" title="${escapeHtml(label)}">
        <img class="msg-sticker-img" src="${escapeHtml(src)}" alt="${escapeHtml(label)}" loading="lazy" />
      </button>`;
    })
    .filter(Boolean)
    .join("");
  return items ? `<div class="msg-stickers">${items}</div>` : "";
}

function extractLegacyInlineStickers(msg) {
  const raw = typeof msg?.content === "string" ? msg.content : "";
  const existingStickers = Array.isArray(msg?.stickers) ? [...msg.stickers] : [];
  if (!raw || (!raw.includes("<") && !raw.includes("[sticker:"))) {
    return { text: raw, stickers: existingStickers };
  }
  const seen = new Set(existingStickers.map((s) => s.assetId));
  const cleaned = raw.replace(
    /(?:<sticker:\s*([a-zA-Z0-9._-]+)\s*>|\[sticker:\s*([a-zA-Z0-9._-]+)\s*\]|<(ast-[a-zA-Z0-9._-]+)>)/gi,
    (match, id1, id2, id3) => {
      const id = (id1 || id2 || id3 || "").trim();
      const asset = id ? findAsset(id) : null;
      if (asset && isStickerAssetClient(asset)) {
        if (!seen.has(asset.id) && existingStickers.length < 2) {
          seen.add(asset.id);
          existingStickers.push({
            assetId: asset.id,
            sha256: asset.sha256,
            label: getStickerLabel(asset)
          });
        }
        return "";
      }
      return match;
    }
  );
  return { text: cleaned.trim(), stickers: existingStickers };
}

function renderQuoteRefHtml(quote) {
  if (!quote || !quote.excerpt) return "";
  return `<div class="msg-quote-ref">
    ${quote.speakerName ? `<strong>${escapeHtml(quote.speakerName)}</strong>` : ""}
    <span>${escapeHtml(truncate(quote.excerpt, 120))}</span>
  </div>`;
}

function renderAutoMemoriesHtml(msg, speakerName = "") {
  const list = Array.isArray(msg?.autoMemories) ? msg.autoMemories : [];
  if (list.length === 0) return "";
  const prefix = speakerName ? `${speakerName} ` : "";
  return list
    .map(
      (m) =>
        `<div class="auto-memory-whisper" title="${escapeHtml(m.title)}">${svgIcon("sparkles")}<span>${escapeHtml(prefix)}已自动记入私人手记：${escapeHtml(truncate(m.title, 28))}</span></div>`
    )
    .join("");
}

function shouldShowVoiceCapsule(msg) {
  if (!msg || !msg.id) return false;
  return (
    state.ttsPlayingId === msg.id ||
    state.ttsLoadingId === msg.id ||
    Boolean(state.ttsProgress[msg.id]?.duration)
  );
}

function messageHtml(msg) {
  if (msg.role === "user") {
    const images = (msg.images || []).map(messageImageHtml).join("");
    const stickers = messageStickersHtml(msg);
    const quoteHtml = renderQuoteRefHtml(msg.quote);
    const hasBubbleBody = Boolean(images) || Boolean((msg.content || "").trim()) || Boolean(quoteHtml);
    return `<article class="msg msg-user" data-msg-id="${escapeHtml(msg.id)}">
      ${
        hasBubbleBody
          ? `<div class="msg-bubble user-bubble" data-msg-bubble="${escapeHtml(msg.id)}">
        ${quoteHtml}
        ${images ? `<div class="msg-attachments">${images}</div>` : ""}
        ${msg.content ? `<div class="msg-text">${escapeHtml(msg.content)}</div>` : ""}
      </div>`
          : ""
      }
      ${stickers}
    </article>`;
  }

  const isStreaming = state.streaming && state.streaming.sessionId === state.activeSessionId &&
    state.streaming.messageId === msg.id;
  const resolvedMsg = isStreaming
    ? { text: msg.content || "", stickers: Array.isArray(msg.stickers) ? msg.stickers : [] }
    : extractLegacyInlineStickers(msg);
  const body =
    resolvedMsg.text && resolvedMsg.text.length > 0
      ? renderMarkdown(resolvedMsg.text)
      : isStreaming
        ? `<span class="thinking-dots">思考中…</span>`
        : "";
  const reasoningSeconds =
    typeof msg.reasoningMs === "number" && msg.reasoningMs > 0
      ? ` ${(msg.reasoningMs / 1000).toFixed(1)}s`
      : "";
  const reasoningHtml = msg.reasoning
    ? `<details class="reasoning-block"><summary>${svgIcon("brain", "reasoning-summary-icon")}<span>已思考${reasoningSeconds}</span>${svgIcon("chevron-right", "reasoning-chevron")}</summary><div class="reasoning-text">${escapeHtml(msg.reasoning)}</div></details>`
    : "";
  const partialHtml = msg.partial
    ? `<div class="partial-actions">
        <span class="partial-reason">${escapeHtml(msg.error || "输出中断，已保留以上内容")}</span>
        <button type="button" class="btn-primary btn-xs" data-chat-action="continue">继续生成</button>
        <button type="button" class="btn-secondary btn-xs" data-chat-action="retry-fallback">换备用重试</button>
      </div>`
    : "";
  const errorHtml =
    msg.error && !msg.partial ? `<div class="msg-error">${escapeHtml(msg.error)}</div>` : "";
  const stickersHtml = messageStickersHtml({ ...msg, stickers: resolvedMsg.stickers });
  const autoMemHtml = !isStreaming ? renderAutoMemoriesHtml(msg) : "";
  const voiceHtml = !isStreaming && shouldShowVoiceCapsule(msg) ? renderVoiceCapsule(msg, resolvedMsg.text) : "";
  const bubblesHtml = renderAssistantBubblesHtml(msg, resolvedMsg.text, isStreaming, "思考中…");
  return `<article class="msg msg-assistant ${isStreaming ? "streaming" : ""}" data-msg-id="${escapeHtml(msg.id)}">
    ${reasoningHtml}
    ${bubblesHtml}
    ${stickersHtml}
    ${autoMemHtml}
    ${voiceHtml}
    ${errorHtml}
    ${partialHtml}
    ${renderProposalCard(msg)}
  </article>`;
}

function resolveDisplayBubbles(msg, fallbackText, isStreaming) {
  if (isStreaming && Array.isArray(msg._streamBubbles) && msg._streamBubbles.length > 0) {
    return msg._streamBubbles;
  }
  if (!isStreaming && Array.isArray(msg.bubbles) && msg.bubbles.length >= 2) {
    return msg.bubbles;
  }
  const text = typeof fallbackText === "string" ? fallbackText : msg.content || "";
  if (text.length > 0) return [text];
  return [];
}

function renderAssistantBubblesHtml(msg, fallbackText, isStreaming, thinkingLabel = "思考中…") {
  const parts = resolveDisplayBubbles(msg, fallbackText, isStreaming);
  if (parts.length === 0) {
    if (!isStreaming) return "";
    return `<div class="msg-bubble-stack" data-msg-bubble-stack="${escapeHtml(msg.id)}"><div class="msg-bubble assistant-bubble markdown-body" data-msg-bubble="${escapeHtml(msg.id)}"><span class="thinking-dots">${escapeHtml(thinkingLabel)}</span><span class="stream-cursor" aria-hidden="true"></span></div></div>`;
  }
  if (parts.length === 1) {
    const html = parts[0] ? renderMarkdown(parts[0]) : `<span class="thinking-dots">${escapeHtml(thinkingLabel)}</span>`;
    return `<div class="msg-bubble-stack" data-msg-bubble-stack="${escapeHtml(msg.id)}"><div class="msg-bubble assistant-bubble markdown-body" data-msg-bubble="${escapeHtml(msg.id)}">${html}${isStreaming ? '<span class="stream-cursor" aria-hidden="true"></span>' : ""}</div></div>`;
  }
  const inner = parts
    .map((part, idx) => {
      const isLast = idx === parts.length - 1;
      const html = part ? renderMarkdown(part) : isStreaming ? `<span class="thinking-dots">…</span>` : "";
      if (!html && !isStreaming) return "";
      return `<div class="msg-bubble assistant-bubble markdown-body is-burst-item" data-msg-bubble="${escapeHtml(msg.id)}" data-bubble-idx="${idx}">${html}${isStreaming && isLast ? '<span class="stream-cursor" aria-hidden="true"></span>' : ""}</div>`;
    })
    .filter(Boolean)
    .join("");
  return inner ? `<div class="msg-bubble-stack" data-msg-bubble-stack="${escapeHtml(msg.id)}">${inner}</div>` : "";
}

// ---------------------------------------------------------------------------
// Dual-track TTS playback (Cache API + speed control + silent degradation)
// & STT voice input (MediaRecorder -> /api/stt -> Web Speech API fallback)
// ---------------------------------------------------------------------------

const TTS_CACHE_NAME = "cloud-soul-tts-v1";
const TTS_RATE_OPTIONS = [1.0, 1.2, 0.8];
let activeTtsAudio = null;
let activeTtsObjectUrl = "";

function voiceCapabilities(speakerId) {
  if (speakerId && state.vault?.defaultPlayback) {
    const flags = state.vault.speakerPlayback?.[speakerId] || state.vault.defaultPlayback;
    return { ...state.vault.voice, ttsEnabled: flags.ttsEnabled,
      expression: { voiceAutoMode: flags.mode, voiceAutoProbability: flags.probability } };
  }
  return state.vault?.voice || {
    ttsEnabled: false,
    ttsAutoPlay: false,
    ttsProvider: "gemini-tts",
    ttsEmotionMode: "local",
    ttsFallbackType: "none",
    sttEnabled: Boolean(state.health?.llmConfigured),
    sttEndpointId: null
  };
}

function isTtsAutoPlayEffective(speakerId) {
  const cap = voiceCapabilities(speakerId);
  if (!cap.ttsEnabled) return false;
  if (state.ttsAutoPlayOverride === "true") return true;
  if (state.ttsAutoPlayOverride === "false") return false;
  const mode = cap.expression?.voiceAutoMode;
  if (mode) return mode !== "manual";
  return Boolean(cap.ttsAutoPlay);
}

const HIGH_EMOTION_VOICE_RE =
  /晚安|早安|心疼|抱抱|贴贴|亲亲|蹭|耳边|轻声|压低|脸红|害羞|傲娇|委屈|撒娇|喜欢你|想你|陪你|乖|哄|轻笑|偷笑|叹气|（[^（）]{2,40}）/;

function shouldAutoPlayAssistantMessage(msg) {
  if (!isTtsAutoPlayEffective(msg?.speakerPersonaId)) return false;
  const text = String(msg?.content || "").trim();
  if (!text) return false;
  // Local manual override "true" always plays.
  if (state.ttsAutoPlayOverride === "true") return true;
  const expr = voiceCapabilities(msg?.speakerPersonaId).expression;
  const mode = expr?.voiceAutoMode || "always";
  const prob = typeof expr?.voiceAutoProbability === "number" ? expr.voiceAutoProbability : 60;
  if (mode === "manual") return false;
  if (mode === "always") return true;
  if (mode === "probability") return Math.random() * 100 < prob;
  if (mode === "emotional") {
    return HIGH_EMOTION_VOICE_RE.test(text) && Math.random() * 100 < prob;
  }
  return false;
}

function fnv1aHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function formatAudioSeconds(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const whole = Math.max(0, Math.round(sec));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function renderVoiceCapsule(msg, visibleText) {
  const cap = voiceCapabilities(msg.speakerPersonaId);
  if (!cap.ttsEnabled) return "";
  const clean = String(visibleText || "").trim();
  if (!clean) return "";
  const isPlaying = state.ttsPlayingId === msg.id;
  const isLoading = state.ttsLoadingId === msg.id;
  const prog = state.ttsProgress[msg.id] || {};
  const pct =
    prog.duration > 0 ? Math.min(100, Math.max(0, Math.round((prog.current / prog.duration) * 100))) : 0;
  const timeText = isLoading
    ? "合成中…"
    : isPlaying
      ? `${formatAudioSeconds(prog.current) || "0:00"}${prog.duration ? ` / ${formatAudioSeconds(prog.duration)}` : ""}`
      : prog.duration
        ? formatAudioSeconds(prog.duration)
        : "朗读";
  const moodTag = prog.mood
    ? prog.mood
    : prog.track === "fallback"
      ? "备用声线"
      : prog.track === "primary"
        ? "云端语音"
        : "";
  const iconId = isPlaying ? "pause" : "volume";
  return `<div class="voice-capsule ${isPlaying ? "is-playing" : ""} ${isLoading ? "is-loading" : ""}" data-voice-capsule="${escapeHtml(msg.id)}">
    <button type="button" class="voice-play-btn" data-chat-action="tts-toggle" aria-label="${isPlaying ? "暂停朗读" : "朗读这条消息"}" title="${isPlaying ? "暂停" : "朗读"}">
      ${svgIcon(iconId)}
    </button>
    <span class="voice-bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
    <span class="voice-progress-wrap">
      <span class="voice-meta-row">
        <span data-voice-time>${escapeHtml(timeText)}</span>
      </span>
      <span class="voice-progress-track"><span class="voice-progress-fill" data-voice-fill style="width:${pct}%"></span></span>
    </span>
    <button type="button" class="voice-rate-btn" data-chat-action="tts-rate" title="切换语速">${state.ttsRate.toFixed(1)}x</button>
  </div>`;
}

function updateVoiceCapsuleDom(msgId) {
  const el = document.querySelector(`[data-voice-capsule="${msgId}"]`);
  if (!el) return;
  const isPlaying = state.ttsPlayingId === msgId;
  const isLoading = state.ttsLoadingId === msgId;
  el.classList.toggle("is-playing", isPlaying);
  el.classList.toggle("is-loading", isLoading);
  const playBtn = el.querySelector(".voice-play-btn");
  if (playBtn) {
    playBtn.innerHTML = svgIcon(isPlaying ? "pause" : "volume");
    playBtn.setAttribute("aria-label", isPlaying ? "暂停朗读" : "朗读这条消息");
  }
  const prog = state.ttsProgress[msgId] || {};
  const timeEl = el.querySelector("[data-voice-time]");
  if (timeEl) {
    timeEl.textContent = isLoading
      ? "合成中…"
      : isPlaying
        ? `${formatAudioSeconds(prog.current) || "0:00"}${prog.duration ? ` / ${formatAudioSeconds(prog.duration)}` : ""}`
        : prog.duration
          ? formatAudioSeconds(prog.duration)
          : "朗读";
  }
  const fillEl = el.querySelector("[data-voice-fill]");
  if (fillEl) {
    const pct =
      prog.duration > 0 ? Math.min(100, Math.max(0, Math.round((prog.current / prog.duration) * 100))) : 0;
    fillEl.style.width = `${pct}%`;
  }
  const rateBtn = el.querySelector(".voice-rate-btn");
  if (rateBtn) rateBtn.textContent = `${state.ttsRate.toFixed(1)}x`;
}

function stopActiveTtsPlayback() {
  const prevId = state.ttsPlayingId;
  if (activeTtsAudio) {
    try {
      activeTtsAudio.pause();
      activeTtsAudio.src = "";
    } catch {
      // ignore
    }
    activeTtsAudio = null;
  }
  if (activeTtsObjectUrl) {
    URL.revokeObjectURL(activeTtsObjectUrl);
    activeTtsObjectUrl = "";
  }
  state.ttsPlayingId = "";
  if (prevId) updateVoiceCapsuleDom(prevId);
}

async function fetchOrCacheTtsBlob(personaId, text) {
  const cacheUrl = `${location.origin}/__tts_cache__/${encodeURIComponent(state.vault?.voiceRevision || "legacy")}/${encodeURIComponent(personaId || "default")}/${fnv1aHash(text)}`;
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(TTS_CACHE_NAME);
      const hit = await cache.match(cacheUrl);
      if (hit) {
        const blob = await hit.blob();
        if (blob.size > 64) {
          let mood = "";
          try {
            mood = decodeURIComponent(hit.headers.get("x-tts-mood") || "");
          } catch {
            mood = "";
          }
          return {
            ok: true,
            blob,
            track: hit.headers.get("x-tts-track") || "primary",
            mood
          };
        }
      }
    } catch {
      // Cache API unavailable; fall through to network.
    }
  }

  const res = await api("/api/tts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      text,
      ...(personaId ? { personaId } : {}),
      localHour: new Date().getHours()
    })
  });
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("application/json")) {
    const data = await res.json().catch(() => ({}));
    return {
      ok: false,
      silent: data.fallback === "silent",
      reason: data.reason || data.error || "语音服务暂不可用"
    };
  }
  if (!res.ok) {
    return { ok: false, silent: true, reason: `HTTP ${res.status}` };
  }
  const track = res.headers.get("x-tts-track") || "primary";
  const rawMoodHeader = res.headers.get("x-tts-mood") || "";
  let mood = "";
  try {
    mood = decodeURIComponent(rawMoodHeader);
  } catch {
    mood = "";
  }
  const blob = await res.blob();
  if (blob.size < 64) {
    return { ok: false, silent: true, reason: "返回音频为空" };
  }

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(TTS_CACHE_NAME);
      const keys = await cache.keys();
      if (keys.length >= 60) {
        await Promise.all(keys.slice(0, keys.length - 50).map((k) => cache.delete(k)));
      }
      await cache.put(
        cacheUrl,
        new Response(blob.slice(0), {
          headers: {
            "content-type": blob.type || "audio/wav",
            "x-tts-track": track,
            ...(rawMoodHeader ? { "x-tts-mood": rawMoodHeader } : {})
          }
        })
      );
    } catch {
      // Best-effort cache write.
    }
  }
  return { ok: true, blob, track, mood };
}

function ensureVoiceCapsuleMounted(msg) {
  if (!msg || !msg.id) return;
  if (document.querySelector(`[data-voice-capsule="${msg.id}"]`)) return;
  const bubble = document.querySelector(`[data-msg-bubble="${msg.id}"]`);
  if (!bubble) return;
  const html = renderVoiceCapsule(msg, msg.content || "");
  if (!html) return;
  const temp = document.createElement("div");
  temp.innerHTML = html;
  const el = temp.firstElementChild;
  if (el) bubble.insertAdjacentElement("afterend", el);
}

// Queue group speakers in completion order, without interrupting manual playback.
let groupSpeech = Promise.resolve();
function enqueueGroupSpeech(group, msg) {
  if (!state.vault?.speakerPlayback?.[msg.speakerPersonaId]?.groupAuto || !shouldAutoPlayAssistantMessage(msg)) return;
  groupSpeech = groupSpeech.then(async () => {
    if (state.activeGroup !== group || state.chatMode !== "group" || state.ttsPlayingId ||
        state.ttsLoadingId || !isTtsAutoPlayEffective(msg.speakerPersonaId)) return;
    await toggleMessageTts(msg, { silentOnFail: true, group });
    const audio = activeTtsAudio;
    if (!audio || audio.ended || audio.paused || state.ttsPlayingId !== msg.id) return;
    await new Promise(resolve => {
      for (const event of ["ended", "pause", "error", "emptied"]) audio.addEventListener(event, resolve, { once: true });
    });
  }).catch(() => {});
}

async function toggleMessageTts(msg, opts = {}) {
  if (!msg || !msg.id) return;
  const cap = voiceCapabilities(msg.speakerPersonaId);
  if (!cap.ttsEnabled) {
    if (!opts.silentOnFail) showToast("尚未启用云端语音，请在桌面端控制台配置声音引擎");
    return;
  }

  if (state.ttsPlayingId === msg.id) {
    stopActiveTtsPlayback();
    return;
  }
  if (state.ttsLoadingId === msg.id) return;

  const text = String(msg.content || "").trim();
  if (!text) return;

  stopActiveTtsPlayback();
  const prevLoading = state.ttsLoadingId;
  state.ttsLoadingId = msg.id;
  if (prevLoading) updateVoiceCapsuleDom(prevLoading);
  ensureVoiceCapsuleMounted(msg);
  updateVoiceCapsuleDom(msg.id);

  try {
    const targetPersonaId = msg.speakerPersonaId || state.activePersonaId;
    const result = await fetchOrCacheTtsBlob(targetPersonaId, text);
    if (state.ttsLoadingId !== msg.id) return;
    state.ttsLoadingId = "";

    if (opts.group && (state.activeGroup !== opts.group || state.chatMode !== "group" || !isTtsAutoPlayEffective(msg.speakerPersonaId))) return;
    if (!result.ok) {
      updateVoiceCapsuleDom(msg.id);
      if (!opts.silentOnFail) {
        showToast("语音当前离线，已保持纯文字模式");
      }
      return;
    }

    const url = URL.createObjectURL(result.blob);
    const audio = new Audio(url);
    audio.playbackRate = state.ttsRate;
    activeTtsAudio = audio;
    activeTtsObjectUrl = url;
    state.ttsPlayingId = msg.id;
    state.ttsProgress[msg.id] = {
      current: 0,
      duration: state.ttsProgress[msg.id]?.duration || 0,
      track: result.track,
      mood: result.mood || ""
    };
    updateVoiceCapsuleDom(msg.id);

    audio.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        state.ttsProgress[msg.id] = {
          ...(state.ttsProgress[msg.id] || {}),
          duration: audio.duration
        };
        updateVoiceCapsuleDom(msg.id);
      }
    });
    audio.addEventListener("timeupdate", () => {
      state.ttsProgress[msg.id] = {
        ...(state.ttsProgress[msg.id] || {}),
        current: audio.currentTime,
        duration: Number.isFinite(audio.duration) ? audio.duration : (state.ttsProgress[msg.id]?.duration || 0)
      };
      updateVoiceCapsuleDom(msg.id);
    });
    audio.addEventListener("ended", () => {
      if (state.ttsPlayingId === msg.id) {
        state.ttsProgress[msg.id] = {
          ...(state.ttsProgress[msg.id] || {}),
          current: 0
        };
        stopActiveTtsPlayback();
      }
    });
    audio.addEventListener("error", () => {
      if (state.ttsPlayingId === msg.id) stopActiveTtsPlayback();
    });

    try {
      await audio.play();
    } catch {
      // iOS autoplay restriction when triggered without direct user gesture
      stopActiveTtsPlayback();
      if (!opts.silentOnFail) {
        showToast("浏览器限制自动播放，请轻点语音按钮收听");
      }
    }
  } catch (err) {
    if (state.ttsLoadingId === msg.id) state.ttsLoadingId = "";
    updateVoiceCapsuleDom(msg.id);
    if (!opts.silentOnFail && !(err instanceof AuthRequiredError)) {
      showToast("语音当前不可用，已保持纯文字模式");
    }
  }
}

function cycleTtsRate() {
  const idx = TTS_RATE_OPTIONS.indexOf(state.ttsRate);
  state.ttsRate = TTS_RATE_OPTIONS[(idx + 1) % TTS_RATE_OPTIONS.length];
  storageSet("cs_tts_rate", String(state.ttsRate));
  if (activeTtsAudio) activeTtsAudio.playbackRate = state.ttsRate;
  document.querySelectorAll(".voice-rate-btn").forEach((btn) => {
    btn.textContent = `${state.ttsRate.toFixed(1)}x`;
  });
}

function syncVoiceUiControls() {
  const cap = voiceCapabilities();
  const micBtn = document.getElementById("btnVoiceInput");
  const hasSpeechApi = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  const canRecord = Boolean(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined");
  if (micBtn) {
    micBtn.hidden = !(cap.sttEnabled ? (canRecord || hasSpeechApi) : false);
    micBtn.classList.toggle("is-recording", state.sttRecording);
    micBtn.classList.toggle("is-transcribing", state.sttTranscribing);
    micBtn.setAttribute("aria-pressed", String(state.sttRecording));
  }
  const group = document.getElementById("voiceSettingsGroup");
  const toggle = document.getElementById("chkVoiceAutoPlay");
  const sub = document.getElementById("voiceSettingsSub");
  if (group) group.hidden = !cap.ttsEnabled;
  if (toggle) toggle.checked = isTtsAutoPlayEffective();
  if (sub) {
    const provLabel = cap.ttsProvider === "openai-tts" ? "OpenAI 兼容 TTS"
      : cap.ttsProvider === "qwen-tts" ? "通义千问 TTS" : "Gemini TTS";
    const emoLabel =
      cap.ttsEmotionMode === "llm"
        ? "LLM 精细导演"
        : cap.ttsEmotionMode === "off"
          ? "标准朗读"
          : "零延迟导演";
    const expr = cap.expression;
    const triggerLabel =
      expr?.voiceAutoMode === "emotional"
        ? `高情绪 ${expr.voiceAutoProbability}% 自动发声`
        : expr?.voiceAutoMode === "probability"
          ? `随机 ${expr.voiceAutoProbability}% 自动发声`
          : expr?.voiceAutoMode === "always"
            ? "每条自动朗读"
            : "手动点击播放";
    const local = state.ttsAutoPlayOverride;
    const reset = document.getElementById("followRoleVoice");
    if (reset) reset.hidden = local !== "true" && local !== "false";
    sub.textContent = [provLabel, emoLabel, local === "true" ? "本机始终朗读" : local === "false" ? "本机仅手动" : triggerLabel].join(" · ");
  }
}

let sttMediaRecorder = null;
let sttMediaStream = null;
let sttChunks = [];
let sttTimerId = 0;
let sttStartedAt = 0;
let sttCancelled = false;
let sttSpeechRec = null;

function stopSttStreamTracks() {
  if (sttTimerId) {
    clearInterval(sttTimerId);
    sttTimerId = 0;
  }
  if (sttMediaStream) {
    sttMediaStream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // ignore
      }
    });
    sttMediaStream = null;
  }
}

function updateVoiceRecordBar(visible, text) {
  const bar = document.getElementById("voiceRecordBar");
  const label = document.getElementById("voiceRecordText");
  if (bar) bar.hidden = !visible;
  if (label && typeof text === "string") label.textContent = text;
}

function insertTranscribedText(text) {
  const clean = String(text || "").trim();
  if (!clean) {
    showToast("没有识别到清晰语音，请再试一次");
    return;
  }
  const input = document.getElementById("chatInput");
  if (!input) return;
  const prev = input.value;
  input.value = prev ? `${prev}${/\s$/.test(prev) ? "" : " "}${clean}` : clean;
  autoResizeChatInput();
  input.focus();
}

function pickRecorderMimeType() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  const candidates = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";
}

function startWebSpeechFallback() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    showToast("当前浏览器不支持录音或语音识别");
    return false;
  }
  const rec = new SpeechRec();
  rec.lang = "zh-CN";
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  sttSpeechRec = rec;
  state.sttRecording = true;
  syncVoiceUiControls();
  updateVoiceRecordBar(true, "浏览器语音听写中… 说完自动填入");
  rec.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript || "";
    insertTranscribedText(transcript);
  };
  rec.onerror = () => {
    showToast("语音识别失败，请检查麦克风权限");
  };
  rec.onend = () => {
    sttSpeechRec = null;
    state.sttRecording = false;
    updateVoiceRecordBar(false);
    syncVoiceUiControls();
  };
  rec.start();
  return true;
}

async function startSttRecording() {
  if (state.sttRecording || state.sttTranscribing || state.streaming) return;
  const canMediaRecord = Boolean(
    navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined"
  );
  if (!canMediaRecord) {
    startWebSpeechFallback();
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    sttMediaStream = stream;
    sttChunks = [];
    sttCancelled = false;
    const mimeType = pickRecorderMimeType();
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    sttMediaRecorder = recorder;
    sttStartedAt = Date.now();
    state.sttRecording = true;
    syncVoiceUiControls();
    updateVoiceRecordBar(true, "录音中 0:00 · 轻点麦克风或松开即可转写");

    sttTimerId = setInterval(() => {
      const elapsed = Math.floor((Date.now() - sttStartedAt) / 1000);
      updateVoiceRecordBar(true, `录音中 ${formatAudioSeconds(elapsed) || "0:00"} · 轻点麦克风结束转写`);
      if (elapsed >= 60) stopSttRecording(false);
    }, 500);

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) sttChunks.push(ev.data);
    };
    recorder.onstop = async () => {
      const wasCancelled = sttCancelled;
      const elapsedMs = Date.now() - sttStartedAt;
      const blobType = recorder.mimeType || mimeType || "audio/mp4";
      const blob = new Blob(sttChunks, { type: blobType });
      sttChunks = [];
      sttMediaRecorder = null;
      stopSttStreamTracks();
      state.sttRecording = false;

      if (wasCancelled || blob.size < 256 || elapsedMs < 350) {
        updateVoiceRecordBar(false);
        syncVoiceUiControls();
        if (!wasCancelled && elapsedMs < 350) showToast("说话时间太短，请再试一次");
        return;
      }

      state.sttTranscribing = true;
      syncVoiceUiControls();
      updateVoiceRecordBar(true, "正在转写语音…");
      try {
        const ext = blobType.includes("webm") ? "webm" : blobType.includes("ogg") ? "ogg" : "m4a";
        const form = new FormData();
        form.append("audio", blob, `voice.${ext}`);
        const res = await api("/api/stt", { method: "POST", body: form });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        insertTranscribedText(data.text || "");
      } catch (err) {
        if (!(err instanceof AuthRequiredError)) {
          showToast(`语音转写失败：${err && err.message ? err.message : err}`);
        }
      } finally {
        state.sttTranscribing = false;
        updateVoiceRecordBar(false);
        syncVoiceUiControls();
      }
    };
    recorder.start();
  } catch (err) {
    stopSttStreamTracks();
    state.sttRecording = false;
    updateVoiceRecordBar(false);
    syncVoiceUiControls();
    const errName = err && typeof err === "object" ? String(err.name || "") : "";
    if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
      showToast("未授予麦克风权限，请在系统设置中允许此站点访问麦克风");
      return;
    }
    if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
      showToast("未检测到可用麦克风设备");
      return;
    }
    if (!startWebSpeechFallback()) {
      showToast(`无法访问麦克风：${err && err.message ? err.message : err}`);
    }
  }
}

function stopSttRecording(cancel = false) {
  if (sttSpeechRec) {
    try {
      if (cancel) sttSpeechRec.abort();
      else sttSpeechRec.stop();
    } catch {
      // ignore
    }
    return;
  }
  if (!sttMediaRecorder) return;
  sttCancelled = cancel;
  try {
    if (sttMediaRecorder.state !== "inactive") sttMediaRecorder.stop();
  } catch {
    stopSttStreamTracks();
    state.sttRecording = false;
    updateVoiceRecordBar(false);
    syncVoiceUiControls();
  }
}

let streamRenderRafId = 0;
let streamRenderPendingMsg = null;

function isFeedNearBottom(feed, threshold = 88) {
  if (!feed) return true;
  return feed.scrollHeight - feed.scrollTop - feed.clientHeight <= threshold;
}

function scrollFeedToBottom() {
  const feed = document.getElementById("chatFeed");
  if (feed) feed.scrollTop = feed.scrollHeight;
}

function renderRollingSummaryBanner(session) {
  if (!session?.rollingSummary) return "";
  const countText = session.summarizedCount ? `已自动压缩前 ${session.summarizedCount} 条消息` : "已自动压缩早期对话";
  return `<details class="rolling-summary-card">
    <summary>
      <span class="rolling-summary-title">${svgIcon("sparkles")}<span>前情摘要 · ${escapeHtml(countText)}</span></span>
      ${svgIcon("chevron-down", "fold-chevron")}
    </summary>
    <div class="rolling-summary-body">${escapeHtml(session.rollingSummary)}</div>
  </details>`;
}

function renderChatFeed() {
  if (state.chatMode === "group") {
    renderGroupFeed();
    return;
  }
  const feed = document.getElementById("chatFeed");
  const session = currentSession();
  const messages = session ? session.messages : [];
  if (session && session.cloudLoaded === false && session.messageCount > 0 && messages.length === 0) {
    feed.innerHTML = `<div class="empty-card">
      <div class="star-badge">${svgIcon("cloud")}</div>
      <h2>正在拉取云端对话…</h2>
      <p>共 ${session.messageCount} 条消息，马上为你恢复完整上下文。</p>
    </div>`;
    return;
  }
  if (messages.length === 0) {
    const name = state.vault?.persona?.displayName || state.vault?.persona?.name || "CloudSoul";
    const endpoints = endpointList().filter((e) => e.enabled);
    const desc = state.health?.llmConfigured
      ? `已加载 ${state.vault?.counts?.memories ?? 0} 条云端记忆，当前有 ${endpoints.length} 个可用模型端点。发一句消息，或点下方按钮从相册/资源库添加一张图片。`
      : "已加载云端记忆，但还没有可用的模型端点。请在桌面端完成 PWA 运行配置，或在 .dev.vars 填入 LLM_BASE_URL、LLM_API_KEY、LLM_MODEL。";
    feed.innerHTML = `<div class="empty-card">
      <div class="star-badge">${svgIcon("sparkles")}</div>
      <h2>${escapeHtml(name)} · 云端小屋</h2>
      <p>${escapeHtml(desc)}</p>
      ${
        isHandoffActive(state.vault?.handoff)
          ? session?.handoffContext?.handoffId === state.vault?.handoff?.id
            ? `<p class="empty-hint">已带入接力快照，发一句消息就能接着聊；也可点击上方「接力」查看或标记完成。</p>`
            : `<p class="empty-hint">检测到待接力快照，可点击右上角「接力」查看，或直接新开对话自动续上。</p>`
          : ""
      }
    </div>`;
    return;
  }
  feed.innerHTML = renderRollingSummaryBanner(session) + messages.map(messageHtml).join("");
  scrollFeedToBottom();
}

function updateStreamingMessageDom(msg) {
  const stack = document.querySelector(`[data-msg-bubble-stack="${msg.id}"]`);
  const parts =
    Array.isArray(msg._streamBubbles) && msg._streamBubbles.length > 0
      ? msg._streamBubbles
      : [msg.content || ""];
  if (stack) {
    const existing = stack.querySelectorAll(`[data-msg-bubble="${msg.id}"]`);
    if (parts.length === 1 && existing.length === 1) {
      const content = parts[0] ? renderMarkdown(parts[0]) : `<span class="thinking-dots">思考中…</span>`;
      existing[0].innerHTML = `${content}<span class="stream-cursor" aria-hidden="true"></span>`;
      return;
    }
    const multi = parts.length > 1;
    stack.innerHTML = parts
      .map((part, idx) => {
        const isLast = idx === parts.length - 1;
        const html = part
          ? renderMarkdown(part)
          : isLast
            ? `<span class="thinking-dots">${multi ? "…" : "思考中…"}</span>`
            : "";
        return `<div class="msg-bubble assistant-bubble markdown-body${multi ? " is-burst-item" : ""}" data-msg-bubble="${escapeHtml(msg.id)}" data-bubble-idx="${idx}">${html}${isLast ? '<span class="stream-cursor" aria-hidden="true"></span>' : ""}</div>`;
      })
      .join("");
    return;
  }
  const bubble = document.querySelector(`[data-msg-bubble="${msg.id}"]`);
  if (!bubble) return;
  const content = msg.content ? renderMarkdown(msg.content) : `<span class="thinking-dots">思考中…</span>`;
  bubble.innerHTML = `${content}<span class="stream-cursor" aria-hidden="true"></span>`;
}

function flushStreamingMessageDom() {
  if (streamRenderRafId) {
    cancelAnimationFrame(streamRenderRafId);
    streamRenderRafId = 0;
  }
  const msg = streamRenderPendingMsg;
  streamRenderPendingMsg = null;
  if (!msg) return;
  const feed = document.getElementById("chatFeed");
  const shouldStick = isFeedNearBottom(feed);
  updateStreamingMessageDom(msg);
  if (shouldStick) scrollFeedToBottom();
}

function scheduleStreamingMessageDom(msg) {
  streamRenderPendingMsg = msg;
  if (streamRenderRafId) return;
  streamRenderRafId = requestAnimationFrame(() => {
    streamRenderRafId = 0;
    const pending = streamRenderPendingMsg;
    streamRenderPendingMsg = null;
    if (!pending) return;
    const feed = document.getElementById("chatFeed");
    const shouldStick = isFeedNearBottom(feed);
    updateStreamingMessageDom(pending);
    if (shouldStick) scrollFeedToBottom();
  });
}

function setChatStatus(stage, text) {
  const strip = document.getElementById("chatStatusStrip");
  strip.hidden = false;
  strip.dataset.stage = stage;
  document.getElementById("chatStatusText").textContent = text;
}

function hideChatStatus() {
  const strip = document.getElementById("chatStatusStrip");
  strip.hidden = true;
  strip.dataset.stage = "";
  document.getElementById("chatStatusText").textContent = "";
}

function renderChatAll() {
  syncChatViewLayout();
  if (state.chatMode === "hub") {
    renderSocialHub();
    return;
  }
  if (state.chatMode === "group") {
    renderGroupUtilityBar();
    renderAttachmentBar();
    renderChatQuoteBar();
    renderGroupFeed();
    const allowUpload = Boolean(state.vault?.features?.allowImageUpload ?? state.health?.features?.allowImageUpload);
    document.getElementById("chkSaveAttachments").disabled = !allowUpload;
    return;
  }
  renderSessionMenu();
  renderEndpointSelector();
  renderDmGroupSyncBar();
  renderHandoffStrip();
  renderAttachmentBar();
  renderChatQuoteBar();
  renderChatFeed();
  const allowUpload = Boolean(state.vault?.features?.allowImageUpload);
  document.getElementById("chkSaveAttachments").disabled = !allowUpload;
}

// ---------------------------------------------------------------------------
// Chat streaming
// ---------------------------------------------------------------------------

function setSendState(streaming) {
  const btn = document.getElementById("btnSendChat");
  const label = document.getElementById("btnSendLabel");
  if (label) label.textContent = streaming ? "停止生成" : "发送消息";
  btn.setAttribute("aria-label", streaming ? "停止生成" : "发送消息");
  btn.setAttribute("aria-pressed", String(Boolean(streaming)));
  btn.classList.toggle("stop-btn", streaming);
  document.getElementById("btnSummarizeMemory").disabled = streaming;
}

function buildRequestMessages(session, upToMessage) {
  let list = session.messages;
  if (upToMessage) {
    const idx = session.messages.indexOf(upToMessage);
    if (idx >= 0) list = session.messages.slice(0, idx + 1);
  }
  const valid = list.filter(
    (m) =>
      (m.role === "user" || m.role === "assistant") &&
      ((typeof m.content === "string" && m.content.trim().length > 0) ||
        (m.role === "user" && Array.isArray(m.images) && m.images.length > 0) ||
        (Array.isArray(m.stickers) && m.stickers.length > 0))
  );
  // Only include raw dataUrl on the latest RECENT_IMAGE_USER_TURNS user turns to save upload bandwidth.
  const keepImageIndexes = new Set();
  let seenUserTurns = 0;
  for (let i = valid.length - 1; i >= 0; i -= 1) {
    if (valid[i].role === "user") {
      keepImageIndexes.add(i);
      seenUserTurns += 1;
      if (seenUserTurns >= RECENT_IMAGE_USER_TURNS) break;
    }
  }
  return valid.map((m, idx) => {
    const allowRaw = keepImageIndexes.has(idx);
    const images =
      m.role === "user" && Array.isArray(m.images) && m.images.length
        ? m.images
            .map((img) => {
              const out = {
                ...(img.name ? { name: img.name } : {}),
                ...(img.assetId ? { assetId: img.assetId } : {}),
                ...(img.sha256 ? { sha256: img.sha256 } : {}),
                ...(img.summary ? { summary: img.summary } : {})
              };
              if (allowRaw && img.dataUrl) {
                out.dataUrl = img.dataUrl;
              } else if (!out.assetId && !out.sha256) {
                out.omitted = true;
              }
              return out;
            })
            .filter((item) => Object.keys(item).length > 0)
        : [];
    return {
      ...(m.id ? { id: m.id } : {}),
      role: m.role,
      content: m.content || "",
      ...(images.length > 0 ? { images } : {}),
      ...(Array.isArray(m.stickers) && m.stickers.length > 0 ? { stickers: m.stickers } : {})
    };
  });
}

function handleChatEvent(ev, assistant, streamMeta) {
  switch (ev.type) {
    case "status": {
      if (ev.stage === "retrying") {
        setChatStatus(
          "retrying",
          `${ev.endpointName} 第 ${ev.attempt}/${ev.maxAttempts} 次失败，${Math.max(0.1, (ev.waitMs || 0) / 1000).toFixed(1)}s 后重试 · ${ev.reason}`
        );
      } else if (ev.stage === "fallback") {
        setChatStatus(
          "fallback",
          `${ev.fromEndpointName || ev.fromEndpoint} → ${ev.toEndpointName || ev.toEndpoint}（${ev.model}）· ${ev.reason}`
        );
      } else if (ev.stage === "connected") {
        hideChatStatus();
        assistant.endpointId = ev.endpointId;
        assistant.endpointName = ev.endpointName;
        assistant.model = ev.model;
      }
      break;
    }
    case "reasoning": {
      if (!assistant.reasoningStartedAt) assistant.reasoningStartedAt = Date.now();
      assistant.reasoning = (assistant.reasoning || "") + ev.content;
      break;
    }
    case "bubble_break": {
      if (!Array.isArray(assistant._streamBubbles)) {
        assistant._streamBubbles = [assistant.content || ""];
      }
      if ((assistant._streamBubbles[assistant._streamBubbles.length - 1] || "").trim()) {
        assistant._streamBubbles.push("");
        scheduleStreamingMessageDom(assistant);
      }
      break;
    }
    case "delta": {
      if (assistant.reasoningStartedAt && !assistant.reasoningMs) {
        assistant.reasoningMs = Math.max(1, Date.now() - assistant.reasoningStartedAt);
      }
      if (!Array.isArray(assistant._streamBubbles)) {
        assistant._streamBubbles = [assistant.content || ""];
      }
      const lastIdx = assistant._streamBubbles.length - 1;
      assistant._streamBubbles[lastIdx] = (assistant._streamBubbles[lastIdx] || "") + ev.content;
      assistant.content = assistant._streamBubbles.join("\n");
      scheduleStreamingMessageDom(assistant);
      break;
    }
    case "sticker": {
      flushStreamingMessageDom();
      if (ev.sticker && ev.sticker.assetId) {
        if (!Array.isArray(assistant.stickers)) assistant.stickers = [];
        if (!assistant.stickers.some((s) => s.assetId === ev.sticker.assetId)) {
          assistant.stickers.push({
            assetId: String(ev.sticker.assetId),
            ...(ev.sticker.sha256 ? { sha256: String(ev.sticker.sha256) } : {}),
            ...(ev.sticker.label ? { label: String(ev.sticker.label) } : {})
          });
        }
        renderChatFeed();
      }
      break;
    }
    case "memory_proposal": {
      flushStreamingMessageDom();
      assistant.memoryProposal = { proposal: ev.proposal, state: "pending" };
      renderChatFeed();
      break;
    }
    case "memory_auto_saved": {
      flushStreamingMessageDom();
      if (ev.memory && ev.memory.title) {
        if (!Array.isArray(assistant.autoMemories)) assistant.autoMemories = [];
        if (!assistant.autoMemories.some((m) => m.id === ev.memory.id)) {
          assistant.autoMemories.push(ev.memory);
        }
        renderChatFeed();
        refreshVault().catch(() => undefined);
      }
      break;
    }
    case "partial_error": {
      flushStreamingMessageDom();
      assistant.partial = true;
      assistant.error = ev.error;
      assistant.endpointId = ev.endpointId;
      assistant.endpointName = ev.endpointName;
      assistant.model = ev.model;
      setChatStatus("partial", `输出中断（${ev.endpointName}）：${ev.error}`);
      break;
    }
    case "error": {
      flushStreamingMessageDom();
      assistant.error = ev.error;
      setChatStatus("error", ev.error);
      break;
    }
    case "done": {
      flushStreamingMessageDom();
      hideChatStatus();
      if (assistant.reasoningStartedAt && !assistant.reasoningMs) {
        assistant.reasoningMs = Math.max(1, Date.now() - assistant.reasoningStartedAt);
      }
      if (Array.isArray(ev.bubbles) && ev.bubbles.length >= 2) {
        assistant.bubbles = ev.bubbles.slice(0, 6);
        assistant.content = assistant.bubbles.join("\n");
      } else if (Array.isArray(assistant._streamBubbles)) {
        const cleaned = assistant._streamBubbles.map((s) => s.trim()).filter(Boolean);
        if (cleaned.length >= 2) {
          assistant.bubbles = cleaned.slice(0, 6);
          assistant.content = assistant.bubbles.join("\n");
        } else if (cleaned.length === 1) {
          assistant.content = cleaned[0];
          delete assistant.bubbles;
        }
      }
      delete assistant._streamBubbles;
      assistant.model = ev.model || assistant.model;
      assistant.endpointId = ev.endpointId || assistant.endpointId;
      assistant.endpointName = ev.endpointName || assistant.endpointName;
      assistant.partial = false;
      if (ev.rollingSummaryScheduled && streamMeta) {
        streamMeta.rollingSummaryScheduled = true;
      }
      break;
    }
    default:
      break;
  }
}

async function runAssistantStream(session, assistant, requestMessages, endpointOverride, streamOpts = {}) {
  if (state.streaming) return;
  const controller = new AbortController();
  state.streaming = { controller, sessionId: session.id, messageId: assistant.id };
  const streamMeta = { rollingSummaryScheduled: false };
  const personaId = state.activePersonaId;
  setSendState(true);
  setChatStatus("connecting", "正在连接模型...");

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        personaId,
        sessionId: session.id,
        sessionTitle: session.name || "新对话",
        assistantMessageId: assistant.id,
        messages: requestMessages,
        ...(session.rollingSummary
          ? {
              rollingSummary: session.rollingSummary,
              summarizedCount: session.summarizedCount || 0,
              ...(session.summarizedUpToMessageId
                ? { summarizedUpToMessageId: session.summarizedUpToMessageId }
                : {})
            }
          : {}),
        ...(session?.handoffContext?.text ? { handoffContext: session.handoffContext.text } : {}),
        ...(streamOpts.styleHint ? { styleHint: streamOpts.styleHint } : {}),
        ...(endpointOverride || state.endpointChoice
          ? { endpointId: endpointOverride || state.endpointChoice }
          : {}),
        localTime: new Date().toLocaleString("zh-CN", { hour12: false })
      })
    });

    if (res.status === 401) {
      showLogin();
      assistant.error = "登录已失效，请重新解锁";
      return;
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      assistant.error = data.error || `请求失败 (${res.status})`;
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let streamFinished = false;

    const consumeFrame = (frame) => {
      for (const rawLine of frame.split("\n")) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        let ev;
        try {
          ev = JSON.parse(payload);
        } catch {
          continue;
        }
        handleChatEvent(ev, assistant, streamMeta);
      }
    };

    while (!streamFinished) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) consumeFrame(frame);
    }
    if (buffer.trim()) consumeFrame(buffer);

    if (
      !assistant.content.trim() &&
      !(Array.isArray(assistant.stickers) && assistant.stickers.length > 0) &&
      !assistant.error &&
      !assistant.partial
    ) {
      assistant.error = "模型未返回正文内容，请检查模型名与端点配置。";
    }
  } catch (err) {
    if (err && err.name === "AbortError") {
      if ((assistant.content || "").trim()) {
        assistant.partial = true;
        assistant.error = "已停止生成";
      } else {
        assistant.error = "已停止生成";
      }
    } else {
      assistant.error = `网络错误：${err && err.message ? err.message : String(err)}`;
    }
  } finally {
    flushStreamingMessageDom();
    // Any error on a message that still has visible text must keep that text and offer
    // "继续生成 / 换备用重试" instead of discarding it.
    if ((assistant.content || "").trim() && assistant.error && !assistant.partial) {
      assistant.partial = true;
    }
    if (!assistant.error && !assistant.partial) {
      hideChatStatus();
    }
    state.streaming = null;
    setSendState(false);
    session.updatedAt = Date.now();
    session.messageCount = session.messages.length;
    session.lastPreview = computeLastPreview(session.messages);
    pruneOldInMemoryDataUrls(session);
    sortSessionsInPlace();
    saveSessions();
    renderSessionMenu();
    renderChatFeed();
    queueSessionCloudSave(session);
    if (streamMeta.rollingSummaryScheduled && personaId) {
      scheduleRollingSummaryRefresh(personaId, session.id);
    }
    if (
      !assistant.error &&
      !assistant.partial &&
      (assistant.content || "").trim() &&
      shouldAutoPlayAssistantMessage(assistant)
    ) {
      toggleMessageTts(assistant, { silentOnFail: true });
    }
  }
}

async function startNewAssistantTurn(session, opts = {}) {
  if (state.streaming) return;
  const assistant = { id: uid("a"), role: "assistant", content: "", ts: Date.now() };
  session.messages.push(assistant);
  session.updatedAt = Date.now();
  saveSessions();
  renderChatFeed();
  const requestMessages = buildRequestMessages(session, assistant);
  await runAssistantStream(session, assistant, requestMessages, opts.endpointOverride, {
    ...(opts.styleHint ? { styleHint: opts.styleHint } : {})
  });
}

async function sendStickerMessage(asset) {
  if (!asset || isAnyStreaming()) return;
  const input = document.getElementById("chatInput");
  const extraText = input ? input.value.trim() : "";
  if (input && extraText) {
    input.value = "";
    autoResizeChatInput();
  }
  const label = getStickerLabel(asset);
  const stickerRef = {
    assetId: asset.id,
    ...(asset.sha256 ? { sha256: asset.sha256 } : {}),
    label
  };
  if (state.chatMode === "group") {
    closeStickerTray();
    await sendGroupChatMessage({ text: extraText, stickers: [stickerRef] });
    return;
  }
  const session = ensureSession();
  if (session.messages.length === 0 && (!session.name || session.name === "新对话")) {
    session.name = truncate(extraText || `表情包 · ${label}`, 24);
  }
  const userMsg = {
    id: uid("u"),
    role: "user",
    content: extraText,
    ts: Date.now(),
    stickers: [stickerRef]
  };
  session.messages.push(userMsg);
  session.updatedAt = Date.now();
  session.messageCount = session.messages.length;
  session.lastPreview = computeLastPreview(session.messages);
  closeStickerTray();
  saveSessions();
  renderSessionMenu();
  renderChatFeed();
  await startNewAssistantTurn(session);
}

async function sendChatMessage(text) {
  if (isAnyStreaming()) return;
  if (state.chatMode === "group") {
    await sendGroupChatMessage({ text });
    return;
  }
  const session = ensureSession();
  const quote = state.quotedMessage ? { ...state.quotedMessage } : null;
  state.quotedMessage = null;
  renderChatQuoteBar();
  const contentWithQuote = quote
    ? `> 引用 ${quote.speakerName || "消息"}：${quote.excerpt}\n\n${text}`
    : text;
  const attachments = state.pendingAttachments.map((a) => ({
    dataUrl: a.dataUrl,
    name: a.name || "图片",
    ...(a.assetId ? { assetId: a.assetId } : {}),
    ...(a.sha256 ? { sha256: a.sha256 } : {}),
    ...(a.summary ? { summary: a.summary } : {})
  }));
  const saveToLibrary =
    document.getElementById("chkSaveAttachments").checked &&
    Boolean(state.vault?.features?.allowImageUpload);

  if (session.messages.length === 0 && (!session.name || session.name === "新对话")) {
    const cleanTitle = text.replace(/\s+/g, " ").trim();
    if (cleanTitle && cleanTitle !== "请查看这张图片。") {
      session.name = truncate(cleanTitle, 24);
    }
  }

  const userMsg = {
    id: uid("u"),
    role: "user",
    content: contentWithQuote,
    ts: Date.now(),
    ...(quote ? { quote } : {}),
    ...(attachments.length > 0 ? { images: attachments } : {})
  };
  session.messages.push(userMsg);
  session.updatedAt = Date.now();
  session.messageCount = session.messages.length;
  session.lastPreview = computeLastPreview(session.messages);
  pruneOldInMemoryDataUrls(session);
  state.pendingAttachments = [];
  saveSessions();
  renderAttachmentBar();
  renderSessionMenu();
  renderChatFeed();

  if (attachments.length > 0 && saveToLibrary) {
    uploadChatAttachments(attachments, session, userMsg).catch((err) => {
      if (!(err instanceof AuthRequiredError)) {
        showToast(`图片存入资源库失败：${err && err.message ? err.message : err}`);
      }
    });
  }

  await startNewAssistantTurn(session);
}

async function mutateCloudSession(session, mutation) {
  const personaId = state.activePersonaId;
  if (!personaId || !session?.id || !state.health?.r2Bound) return { ok: true, skipped: true };
  return enqueueSessionWrite(personaId, session.id, async () => {
    if (personaId !== state.activePersonaId || currentSession() !== session || state.streaming) return { ok: false };
    if (!session.syncedAt) return { ok: true, skipped: true };
    const sent = serializeSessionForCloud(session);
    if (mutation.baseRevision !== sent.baseRevision || mutation.historyEpoch !== sent.historyEpoch) {
      showToast("会话已更新，请核对后重试");
      return { ok: false };
    }
  try {
    const res = await api(`/api/sessions/${encodeURIComponent(session.id)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ personaId, mutation })
    });
    const data = await res.json().catch(() => ({}));
    if (state.activePersonaId !== personaId || state.sessionsPersonaId !== personaId) return { ok: false };
    if (res.status === 409) {
      await fetchCloudSessionDetail(personaId, session.id, { afterConflict: true });
      showToast(data.error || "会话已有新消息，已自动同步最新记录");
      return { ok: false, conflict: true };
    }
    if (!res.ok) {
      showToast(data.error || `同步会话变更失败 (${res.status})`);
      return { ok: false };
    }
    if (!data.session || !state.sessions.includes(session) || !absorbSessionWrite(session, sent, data.session))
      return { ok: false };
    saveSessions();
    return { ok: currentSession() === session && !state.streaming, session: data.session };
  } catch (err) {
    if (err instanceof AuthRequiredError) return { ok: false };
    showToast(`会话变更同步失败：${err?.message || err}`);
    return { ok: false };
  }
  });
}

async function regenerateMessage(messageId, opts = {}) {
  if (state.streaming) return;
  const session = currentSession();
  if (!session) return;
  const index = session.messages.findIndex((m) => m.id === messageId);
  if (index < 0 || session.messages[index].role !== "assistant") return;
  const synced = await mutateCloudSession(session, {
    type: "truncate",
    fromMessageId: messageId,
    baseRevision: Number(session.revision) || 0,
    historyEpoch: Number(session.historyEpoch) || 0
  });
  if (!synced.ok) return;
  if (currentSession() !== session || state.streaming) return;
  const live = session;
  if (synced.skipped) {
    const cutIdx = live.messages.findIndex((m) => m.id === messageId);
    if (cutIdx >= 0) live.messages.splice(cutIdx);
    if (
      live.summarizedUpToMessageId &&
      !live.messages.some((m) => m.id === live.summarizedUpToMessageId)
    ) {
      live.rollingSummary = "";
      live.rollingSummaryUpdatedAt = "";
      live.summarizedCount = 0;
      live.summarizedUpToMessageId = "";
    }
    saveSessions();
  }
  renderChatFeed();
  await startNewAssistantTurn(live, opts);
}

async function editAndResend(messageId) {
  if (state.streaming) {
    showToast("模型正在生成，请先停止");
    return;
  }
  const session = currentSession();
  if (!session) return;
  const index = session.messages.findIndex((m) => m.id === messageId);
  if (index < 0) return;
  const msg = session.messages[index];
  if (msg.role !== "user") return;
  const synced = await mutateCloudSession(session, {
    type: "truncate",
    fromMessageId: messageId,
    baseRevision: Number(session.revision) || 0,
    historyEpoch: Number(session.historyEpoch) || 0
  });
  if (!synced.ok) return;
  if (currentSession() !== session || state.streaming) return;
  const live = session;
  if (synced.skipped) {
    const cutIdx = live.messages.findIndex((m) => m.id === messageId);
    if (cutIdx >= 0) live.messages.splice(cutIdx);
    if (
      live.summarizedUpToMessageId &&
      !live.messages.some((m) => m.id === live.summarizedUpToMessageId)
    ) {
      live.rollingSummary = "";
      live.rollingSummaryUpdatedAt = "";
      live.summarizedCount = 0;
      live.summarizedUpToMessageId = "";
    }
  }
  state.pendingAttachments = (msg.images || [])
    .filter((img) => Boolean(img.dataUrl))
    .map((img) => ({
      id: uid("att"),
      dataUrl: img.dataUrl,
      name: img.name || "图片",
      ...(img.assetId ? { assetId: img.assetId } : {}),
      ...(img.sha256 ? { sha256: img.sha256 } : {}),
      ...(img.summary ? { summary: img.summary } : {})
    }));
  if (synced.skipped) {
    live.updatedAt = Date.now();
    live.messageCount = live.messages.length;
    live.lastPreview = computeLastPreview(live.messages);
    saveSessions();
    queueSessionCloudSave(live);
  }
  renderAttachmentBar();
  renderChatFeed();
  const input = document.getElementById("chatInput");
  input.value = msg.content;
  autoResizeChatInput();
  input.focus();
  renderSessionMenu();
  showToast("已载入输入框，修改后发送即可重发");
}

async function continueMessage(messageId) {
  if (state.streaming) return;
  const session = currentSession();
  if (!session) return;
  const index = session.messages.findIndex((m) => m.id === messageId);
  if (index < 0) return;
  const assistant = session.messages[index];
  if (assistant.role !== "assistant") return;
  assistant.partial = false;
  assistant.error = undefined;
  const requestMessages = buildRequestMessages(session, assistant);
  requestMessages.push({
    role: "user",
    content: "（请接着你刚才被中断的内容继续写，不要重复已经输出的部分，也不要解释。）"
  });
  saveSessions();
  renderChatFeed();
  await runAssistantStream(session, assistant, requestMessages, undefined);
}

async function retryWithFallback(messageId) {
  if (state.streaming) return;
  const session = currentSession();
  if (!session) return;
  const index = session.messages.findIndex((m) => m.id === messageId);
  if (index < 0) return;
  const old = session.messages[index];
  const allowSwitch =
    state.vault?.allowClientModelSwitch ?? state.health?.allowClientModelSwitch ?? false;
  const alternate = allowSwitch
    ? endpointList().find((e) => e.enabled && e.id !== old.endpointId)
    : null;
  session.messages.splice(index);
  saveSessions();
  renderChatFeed();
  // The Worker put the endpoint that produced the partial output into cooldown, so even
  // without client-side switching this retry will prefer a healthy fallback endpoint.
  await startNewAssistantTurn(session, alternate ? { endpointOverride: alternate.id } : {});
}

async function quickSaveProposal(messageId) {
  const session = currentSession();
  const msg = session?.messages.find((m) => m.id === messageId);
  const holder = msg?.memoryProposal;
  if (!msg || !holder) return;
  if (holder.state !== "pending" || proposalSaveInFlight.has(messageId)) return;
  proposalSaveInFlight.add(messageId);
  const p = holder.proposal;
  try {
    const res = await api("/api/memories", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        personaId: state.activePersonaId,
        layer: "journal",
        title: p.title,
        content: p.content,
        tags: p.tags || [],
        mood: p.mood || "",
        importance: p.importance || 4
      })
    });
    if (!res.ok) {
      showToast(await errorText(res, "存入手记失败"));
      return;
    }
    holder.state = "saved";
    session.updatedAt = Date.now();
    saveSessions();
    queueSessionCloudSave(session);
    renderChatFeed();
    await refreshVault();
    showToast("已存入手记");
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) showToast(`存入手记失败：${err.message}`);
  } finally {
    proposalSaveInFlight.delete(messageId);
  }
}

function editProposal(messageId) {
  const session = currentSession();
  const msg = session?.messages.find((m) => m.id === messageId);
  if (!msg || !msg.memoryProposal) return;
  const p = msg.memoryProposal.proposal;
  state.memoryDraftContext = { proposalMessageId: messageId };
  openMemoryModal({
    title: p.title,
    layer: "journal",
    mood: p.mood || "",
    importance: p.importance || 4,
    tags: Array.isArray(p.tags) ? p.tags.join(", ") : "",
    content: p.content
  });
}

function ignoreProposal(messageId) {
  const session = currentSession();
  const msg = session?.messages.find((m) => m.id === messageId);
  if (!msg || !msg.memoryProposal) return;
  msg.memoryProposal.state = "ignored";
  session.updatedAt = Date.now();
  saveSessions();
  queueSessionCloudSave(session);
  renderChatFeed();
}

async function summarizeChatToMemory() {
  if (state.summarizing || state.streaming) return;
  const session = currentSession();
  const messages = (session?.messages || [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content }));
  if (messages.length === 0) {
    showToast("先聊两句，再用 AI 提炼手记吧~");
    return;
  }
  const btn = document.getElementById("btnSummarizeMemory");
  const btnLabel = document.getElementById("btnSummarizeLabel");
  state.summarizing = true;
  btn.disabled = true;
  if (btnLabel) btnLabel.textContent = "提炼中…";
  try {
    const res = await api("/api/chat/summarize-memory", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        personaId: state.activePersonaId,
        messages: messages.slice(-30),
        localTime: new Date().toLocaleString("zh-CN", { hour12: false })
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.error || "AI 提炼失败");
      return;
    }
    state.memoryDraftContext = null;
    openMemoryModal(data.proposal || {});
    showToast(`已由 ${data.endpointName || "模型"} 提炼，可修改后保存`);
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) showToast(`AI 提炼失败：${err.message}`);
  } finally {
    state.summarizing = false;
    btn.disabled = Boolean(state.streaming);
    if (btnLabel) btnLabel.textContent = "AI 提炼";
  }
}

// ---------------------------------------------------------------------------
// Handoff (跨端 + 跨对话 lifecycle)
// ---------------------------------------------------------------------------

function isHandoffActive(handoff) {
  return Boolean(handoff) && (handoff.status ?? "active") === "active";
}

function getActiveHandoff() {
  const handoff = state.vault?.handoff || null;
  return isHandoffActive(handoff) ? handoff : null;
}

function setAutoHandoffNewChat(enabled) {
  state.autoHandoffNewChat = Boolean(enabled);
  storageSet("cs_auto_handoff_new_chat", String(state.autoHandoffNewChat));
  const statusToggle = document.getElementById("chkAutoHandoffNewChat");
  const modalToggle = document.getElementById("chkHandoffAutoNewChat");
  if (statusToggle) statusToggle.checked = state.autoHandoffNewChat;
  if (modalToggle) modalToggle.checked = state.autoHandoffNewChat;
  showToast(
    state.autoHandoffNewChat
      ? "新对话将自动续上待接力快照"
      : "已关闭新对话自动续上待接力快照"
  );
}

/** Clean, paste-ready handoff prompt (used for clipboard + as the LLM handoff context). */
function buildHandoffPrompt(handoff) {
  if (!handoff) return "";
  const lines = [];
  lines.push(`【CloudSoul 接力快照 · ${handoff.id || "handoff"}】`);
  lines.push(
    `来源：${handoff.deviceName || "未知设备"}${handoff.sourceSessionTitle ? ` · ${handoff.sourceSessionTitle}` : ""}${handoff.updatedAt ? ` · ${formatDate(handoff.updatedAt)}` : ""}`
  );
  lines.push("");
  lines.push("进度摘要：");
  lines.push(handoff.summary || "");
  const steps = handoff.nextSteps || [];
  if (steps.length > 0) {
    lines.push("");
    lines.push("下一步：");
    steps.forEach((step, idx) => lines.push(`${idx + 1}. ${step}`));
  }
  lines.push("");
  lines.push("请基于以上进度接着继续，不要重复已经完成的部分。");
  return lines.join("\n");
}

/**
 * Whole-message-boundary fallback draft. Counts whole messages from the newest
 * backwards and never slices a message in the middle of a sentence.
 */
function buildHandoffDraftFallback(session) {
  const personaName = state.vault?.persona?.displayName || state.vault?.persona?.name || "TA";
  const messages = (session?.messages || []).filter(
    (m) =>
      (m.role === "user" || m.role === "assistant") &&
      typeof m.content === "string" &&
      m.content.trim()
  );
  if (messages.length === 0) return "";
  const header = `会话「${session?.name || "当前对话"}」记录（按整条消息整理）：\n`;
  const budget = 3800;
  const lines = messages.map(
    (m) => `${m.role === "user" ? "我" : personaName}：${m.content.replace(/\s+/g, " ").trim()}`
  );
  const selected = [];
  let used = header.length;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const addition = (selected.length ? 1 : 0) + line.length;
    if (used + addition > budget) break;
    selected.unshift(line);
    used += addition;
  }
  if (selected.length === 0) selected.push(lines[lines.length - 1]);
  return header + selected.join("\n");
}

function seedSessionWithHandoff(session, handoff) {
  if (!session || !handoff) return false;
  session.handoffContext = {
    handoffId: handoff.id || "",
    text: buildHandoffPrompt(handoff),
    injectedAt: Date.now()
  };
  session.seededHandoffId = handoff.id || "";
  session.updatedAt = Date.now();
  return true;
}

/**
 * New/empty conversations auto-continue the active handoff when the toggle is on.
 * Skips the conversation that produced the snapshot and any conversation that was
 * explicitly dismissed for this handoff id.
 */
function maybeSeedEmptySessionWithHandoff() {
  if (!state.autoHandoffNewChat) return false;
  const handoff = getActiveHandoff();
  const session = currentSession();
  if (!handoff || !session) return false;
  if (session.messages.length > 0) return false;
  if ((session.dismissedHandoffIds || []).includes(handoff.id)) return false;
  if (handoff.sourceSessionId && handoff.sourceSessionId === session.id) return false;
  if (session.handoffContext?.handoffId === handoff.id) return false;
  seedSessionWithHandoff(session, handoff);
  saveSessions();
  return true;
}

function renderHandoffNoticeCard() {
  const card = document.getElementById("handoffNoticeCard");
  if (!card) return;
  const handoff = getActiveHandoff();
  const session = currentSession();
  const shouldShow =
    Boolean(handoff) &&
    Boolean(session) &&
    session.messages.length > 0 &&
    handoff.sourceSessionId !== session.id &&
    !(session.dismissedHandoffIds || []).includes(handoff.id) &&
    session.seededHandoffId !== handoff.id &&
    session.handoffContext?.handoffId !== handoff.id;
  card.hidden = !shouldShow;
  if (!shouldShow) {
    card.innerHTML = "";
    return;
  }
  const noticeKey = `${handoff.id}:${session.id}`;
  if (state.handoffNoticeCheckedFor !== noticeKey) {
    state.handoffNoticeCheckedFor = noticeKey;
    state.handoffNoticeComplete = true;
  }
  const steps = (handoff.nextSteps || []).slice(0, 4);
  card.innerHTML = `
    <div class="handoff-notice-head">
      <span class="handoff-notice-badge">${svgIcon("handoff")}接力</span>
      <strong>收到接力快照 · 来自 ${escapeHtml(handoff.deviceName || "未知设备")}${handoff.sourceSessionTitle ? " · " + escapeHtml(handoff.sourceSessionTitle) : ""}</strong>
    </div>
    <p class="handoff-notice-summary">${escapeHtml(handoff.summary || "")}</p>
    ${steps.length ? `<ul class="handoff-notice-steps">${steps.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ul>` : ""}
    <label class="check-inline handoff-notice-check">
      <input type="checkbox" id="handoffNoticeCompleteCheck" ${state.handoffNoticeComplete ? "checked" : ""} />
      <span>接入后标记为已完成接力</span>
    </label>
    <div class="handoff-notice-actions">
      <button type="button" class="btn-primary btn-sm" id="btnHandoffNoticeAccept">是，接入当前对话</button>
      <button type="button" class="btn-secondary btn-sm" id="btnHandoffNoticeDecline">否，暂不接力</button>
    </div>
  `;
  const check = card.querySelector("#handoffNoticeCompleteCheck");
  check.addEventListener("change", () => {
    state.handoffNoticeComplete = check.checked;
  });
  card.querySelector("#btnHandoffNoticeAccept").addEventListener("click", acceptHandoffIntoCurrentSession);
  card.querySelector("#btnHandoffNoticeDecline").addEventListener("click", declineHandoffForCurrentSession);
}

async function setHandoffLifecycleStatus(status, opts = {}) {
  const handoff = state.vault?.handoff;
  if (!handoff) return false;
  try {
    const res = await api("/api/handoff/status", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        personaId: state.activePersonaId,
        status,
        sessionId: opts.sessionId || currentSession()?.id || undefined
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.error || "更新接力状态失败");
      return false;
    }
    if (!state.vault) state.vault = {};
    if (data.handoff) state.vault.handoff = data.handoff;
    maybeSeedEmptySessionWithHandoff();
    if (typeof warmAllKnownAvatars === "function") warmAllKnownAvatars();
    renderAll();
    return true;
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) showToast(`更新接力状态失败：${err.message}`);
    return false;
  }
}

async function acceptHandoffIntoCurrentSession() {
  const handoff = getActiveHandoff();
  const session = currentSession();
  if (!handoff || !session) return;
  seedSessionWithHandoff(session, handoff);
  saveSessions();
  queueSessionCloudSave(session);
  const shouldComplete = state.handoffNoticeComplete !== false;
  if (shouldComplete) {
    const ok = await setHandoffLifecycleStatus("completed", { sessionId: session.id });
    showToast(ok ? "已接入当前对话，并把接力标记为已完成" : "已接入当前对话");
  } else {
    renderAll();
    showToast("已接入当前对话，后续消息会自动带上接力上下文");
  }
}

function declineHandoffForCurrentSession() {
  const handoff = getActiveHandoff();
  const session = currentSession();
  if (!handoff || !session) return;
  if (!Array.isArray(session.dismissedHandoffIds)) session.dismissedHandoffIds = [];
  if (!session.dismissedHandoffIds.includes(handoff.id)) {
    session.dismissedHandoffIds.push(handoff.id);
  }
  saveSessions();
  queueSessionCloudSave(session);
  renderAll();
  showToast("已暂不接力，可随时在「接力」面板中查看或标记完成");
}

function acceptHandoffFromModal() {
  const handoff = state.vault?.handoff || null;
  const session = currentSession();
  if (!handoff || !session) return;
  seedSessionWithHandoff(session, handoff);
  saveSessions();
  queueSessionCloudSave(session);
  closeHandoffModal();
  renderAll();
  showToast("已接入当前对话，后续消息会自动带上接力上下文");
}

function newChatWithHandoff(handoff) {
  if (state.streaming) {
    showToast("模型正在生成，请先停止");
    return;
  }
  const target = handoff || state.vault?.handoff || null;
  if (!target) return;
  const session = createSession(
    `续上 · ${target.sourceSessionTitle || target.deviceName || "接力"}`.slice(0, 80)
  );
  seedSessionWithHandoff(session, target);
  state.sessions.unshift(session);
  sortSessionsInPlace();
  state.activeSessionId = session.id;
  saveSessions();
  queueSessionCloudSave(session);
  closeHandoffModal();
  switchTab("chat");
  renderAll();
  showToast(`已在新对话中续上来自 ${target.deviceName || "未知设备"} 的接力`);
  document.getElementById("chatInput").focus();
}

function renderHandoffModal() {
  const handoff = state.vault?.handoff || null;
  const active = isHandoffActive(handoff);
  const pill = document.getElementById("handoffStatusPill");
  const view = document.getElementById("handoffCurrentView");
  const actions = document.getElementById("handoffCurrentActions");
  if (!pill || !view || !actions) return;
  if (!handoff) {
    pill.hidden = true;
    view.innerHTML = `<p class="form-hint">还没有接力快照。离开前或换一个新对话前，写一句当前进度，另一台设备 / 另一个对话就能续上。</p>`;
    actions.hidden = true;
  } else {
    pill.hidden = false;
    pill.textContent = active ? "待接力" : "已完成";
    pill.className = `pill handoff-status-pill ${active ? "is-active" : "is-completed"}`;
    const steps = (handoff.nextSteps || []).map((s) => `<li>${escapeHtml(s)}</li>`).join("");
    view.innerHTML = `
      <p class="handoff-current-source">来自 ${escapeHtml(handoff.deviceName || "未知设备")}${handoff.sourceSessionTitle ? " · " + escapeHtml(handoff.sourceSessionTitle) : ""}</p>
      <p class="handoff-current-time">${escapeHtml(formatDate(handoff.updatedAt) || "")}${handoff.completedAt ? ` · 完成于 ${escapeHtml(formatDate(handoff.completedAt))}` : ""}</p>
      <div class="handoff-current-summary">${escapeHtml(handoff.summary || "")}</div>
      ${steps ? `<div class="handoff-current-steps"><strong>下一步</strong><ul>${steps}</ul></div>` : ""}
    `;
    actions.hidden = false;
    document.getElementById("btnHandoffMarkComplete").hidden = !active;
    document.getElementById("btnHandoffReactivate").hidden = active;
  }
  document.getElementById("chkHandoffAutoNewChat").checked = state.autoHandoffNewChat === true;
  const statusToggle = document.getElementById("chkAutoHandoffNewChat");
  if (statusToggle) statusToggle.checked = state.autoHandoffNewChat === true;
}

function openHandoffModal() {
  if (state.streaming) showToast("模型正在生成，请稍候");
  const handoff = state.vault?.handoff || null;
  const session = currentSession();
  renderHandoffModal();
  document.getElementById("handoffSourceTitle").value = session?.name || "";
  document.getElementById("handoffSummary").value =
    handoff?.summary || buildHandoffDraftFallback(session) || "";
  document.getElementById("handoffNextSteps").value = (handoff?.nextSteps || []).join("\n");
  const hint = document.getElementById("handoffDraftHint");
  hint.hidden = true;
  hint.textContent = "";
  document.getElementById("handoffError").hidden = true;
  openModal("handoffModal");
}

function closeHandoffModal() {
  closeModal("handoffModal");
}

async function submitHandoffFromModal(openNewChat) {
  const errorEl = document.getElementById("handoffError");
  errorEl.hidden = true;
  const summary = document.getElementById("handoffSummary").value.trim();
  if (!summary) {
    errorEl.textContent = "接力摘要不能为空";
    errorEl.hidden = false;
    return;
  }
  const nextSteps = document
    .getElementById("handoffNextSteps")
    .value.split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20);
  const session = currentSession();
  const sourceTitle =
    document.getElementById("handoffSourceTitle").value.trim() || session?.name || "";
  const btn = document.getElementById(openNewChat ? "btnSubmitHandoffNewChat" : "btnSubmitHandoff");
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = openNewChat ? "保存并新开中..." : "保存中...";
  try {
    const res = await api("/api/handoff", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        personaId: state.activePersonaId,
        summary,
        nextSteps,
        sourceSessionId: session?.id || "",
        sourceSessionTitle: sourceTitle,
        deviceName: "手机端 PWA"
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      errorEl.textContent = data.error || "保存接力失败";
      errorEl.hidden = false;
      return;
    }
    const saved = data.handoff;
    if (state.vault && saved) state.vault.handoff = saved;
    await refreshVault();
    if (openNewChat) {
      newChatWithHandoff(saved);
    } else {
      showToast("已保存接力快照（待接力），可跨端或跨对话续上");
    }
  } catch (err) {
    if (err instanceof AuthRequiredError) return;
    errorEl.textContent = `网络错误：${err.message}`;
    errorEl.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

async function generateHandoffDraftWithAi() {
  if (state.streaming) {
    showToast("模型正在生成，请先停止");
    return;
  }
  const session = currentSession();
  const messages = (session?.messages || [])
    .filter(
      (m) =>
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim()
    )
    .map((m) => ({ role: m.role, content: m.content }));
  if (messages.length === 0) {
    showToast("先聊两句，再用 AI 提炼接力草稿吧~");
    return;
  }
  const btn = document.getElementById("btnHandoffAiDraft");
  const btnLabel = document.getElementById("btnHandoffAiDraftLabel");
  const errorEl = document.getElementById("handoffError");
  const hintEl = document.getElementById("handoffDraftHint");
  errorEl.hidden = true;
  hintEl.hidden = true;
  btn.disabled = true;
  const originalText = btnLabel ? btnLabel.textContent : btn.textContent;
  if (btnLabel) btnLabel.textContent = "提炼中…";
  else btn.textContent = "提炼中…";
  try {
    const res = await api("/api/chat/summarize-handoff", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        personaId: state.activePersonaId,
        messages: messages.slice(-24),
        localTime: new Date().toLocaleString("zh-CN", { hour12: false }),
        sessionTitle: session?.name || ""
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      errorEl.textContent = data.error || "AI 提炼失败";
      errorEl.hidden = false;
      return;
    }
    if (typeof data.summary === "string" && data.summary.trim()) {
      document.getElementById("handoffSummary").value = data.summary.trim();
      document.getElementById("handoffNextSteps").value = (
        Array.isArray(data.nextSteps) ? data.nextSteps : []
      ).join("\n");
    }
    if (data.source === "llm") {
      hintEl.textContent = `已由 ${data.endpointName || "模型"} 提炼，可修改后保存`;
    } else {
      hintEl.textContent = data.warning || "AI 不可用，已按整条消息边界生成草稿";
    }
    hintEl.hidden = false;
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) {
      errorEl.textContent = `AI 提炼失败：${err.message}`;
      errorEl.hidden = false;
    }
  } finally {
    btn.disabled = false;
    if (btnLabel) btnLabel.textContent = originalText;
    else btn.textContent = originalText;
  }
}

// ---------------------------------------------------------------------------
// Attachments / image processing
// ---------------------------------------------------------------------------

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error("读取图片失败"));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl) {
  const [head, b64] = String(dataUrl).split(",");
  const mimeMatch = head.match(/data:([^;]+)/);
  const mime = (mimeMatch && mimeMatch[1]) || "image/jpeg";
  const binary = atob(b64 || "");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function loadImageSource(blob) {
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(blob);
    } catch {
      // fall through to <img>
    }
  }
  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("无法读取图片"));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

async function resizeImageBlob(blob, maxDim = 1024, quality = 0.8) {
  const source = await loadImageSource(blob);
  const w0 = source.width || source.naturalWidth || 0;
  const h0 = source.height || source.naturalHeight || 0;
  if (!w0 || !h0) throw new Error("图片尺寸无效");
  const scale = Math.min(1, maxDim / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  if (typeof source.close === "function") source.close();
  const out = await canvasToBlob(canvas, "image/jpeg", quality);
  if (!out) throw new Error("图片压缩失败");
  return out;
}

/** Generate a WebP thumbnail targeting ~25KB. Returns null when the browser cannot encode WebP. */
async function generateThumbBlob(blob, maxDim = 360) {
  const source = await loadImageSource(blob);
  const w0 = source.width || source.naturalWidth || 0;
  const h0 = source.height || source.naturalHeight || 0;
  if (!w0 || !h0) return null;
  const scale = Math.min(1, maxDim / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(source, 0, 0, w, h);
  if (typeof source.close === "function") source.close();

  let quality = 0.78;
  let out = await canvasToBlob(canvas, "image/webp", quality);
  if (!out) out = await canvasToBlob(canvas, "image/webp", 0.6);
  if (!out) return null;
  while (out.size > 40 * 1024 && quality > 0.36) {
    quality = Math.max(0.3, quality - 0.12);
    const next = await canvasToBlob(canvas, "image/webp", quality);
    if (!next) break;
    out = next;
  }
  return out.type === "image/webp" ? out : null;
}

async function handleChatImageFiles(files) {
  const list = Array.from(files || []);
  let added = 0;
  for (const file of list) {
    if (state.pendingAttachments.length >= MAX_CHAT_ATTACHMENTS) {
      showToast(`每条消息最多附带 ${MAX_CHAT_ATTACHMENTS} 张图片`);
      break;
    }
    if (!isImageFile(file)) {
      showToast("请选择图片文件");
      continue;
    }
    if (file.size > 30 * 1024 * 1024) {
      showToast("图片太大（超过 30MB）");
      continue;
    }
    try {
      const resized = await resizeImageBlob(file, 1024, 0.8);
      const dataUrl = await blobToDataUrl(resized);
      state.pendingAttachments.push({
        id: uid("att"),
        dataUrl,
        name: file.name || "图片.jpg"
      });
      added += 1;
    } catch (err) {
      showToast(`图片处理失败：${err && err.message ? err.message : err}`);
    }
  }
  renderAttachmentBar();
  if (added > 0) showToast(`已添加 ${added} 张图片附件`);
}

async function uploadChatAttachments(attachments, session, userMsg) {
  const uploadPersonaId = state.activePersonaId;
  let linkedAny = false;
  for (let i = 0; i < attachments.length; i += 1) {
    const attachment = attachments[i];
    if (attachment.assetId || !attachment.dataUrl) continue;
    try {
      const blob = dataUrlToBlob(attachment.dataUrl);
      const thumb = await generateThumbBlob(blob, 360);
      const file = new File([blob], attachment.name || "chat-image.jpg", { type: "image/jpeg" });
      const form = new FormData();
      form.append("file", file);
      if (thumb) form.append("thumb", thumb, "thumb.webp");
      form.append("personaId", uploadPersonaId);
      form.append("summary", `对话图片 · ${attachment.name || "图片"}`);
      form.append("tags", "聊天附图");
      form.append("filename", attachment.name || file.name);
      const res = await api("/api/assets", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "图片存入资源库失败");
        return;
      }
      if (data.asset && userMsg?.images?.[i]) {
        userMsg.images[i].assetId = data.asset.id;
        userMsg.images[i].sha256 = data.asset.sha256;
        if (data.asset.summary) userMsg.images[i].summary = data.asset.summary;
        delete userMsg.images[i].omitted;
        linkedAny = true;
      }
      if (data.deduped) showToast("资源库已有相同图片，已复用");
      else showToast("图片已存入资源库");
    } catch (err) {
      if (err instanceof AuthRequiredError) return;
      showToast(`图片存入资源库失败：${err && err.message ? err.message : err}`);
      return;
    }
  }
  if (uploadPersonaId !== state.activePersonaId) return;
  if (linkedAny && session) {
    session.updatedAt = Date.now();
    saveSessions();
    queueSessionCloudSave(session);
  }
  await refreshVault();
}

function openAssetPicker() {
  const assets = (state.vault?.assets || []).filter((a) => !a.archived);
  const grid = document.getElementById("assetPickerGrid");
  grid.innerHTML = assets.length
    ? assets
        .map(
          (a) => `<button type="button" class="asset-pick" data-pick-gallery-asset="${escapeHtml(a.id)}" title="${escapeHtml(a.filename)}">
            <img src="${escapeHtml(thumbUrl(a))}" alt="${escapeHtml(a.filename)}" loading="lazy" />
          </button>`
        )
        .join("")
    : `<p class="form-hint">资源库中还没有图片，先去「资源库」上传一张吧。</p>`;
  openModal("assetPickerModal");
}

function closeAssetPicker() {
  closeModal("assetPickerModal");
}

async function pickGalleryAsset(asset) {
  if (state.pendingAttachments.length >= MAX_CHAT_ATTACHMENTS) {
    showToast(`每条消息最多附带 ${MAX_CHAT_ATTACHMENTS} 张图片`);
    return;
  }
  try {
    const res = await fetch(blobUrl(asset), { cache: "no-store" });
    if (res.status === 401) {
      showLogin();
      closeAssetPicker();
      return;
    }
    if (!res.ok) {
      showToast("读取资源库图片失败");
      return;
    }
    const blob = await res.blob();
    const resized = await resizeImageBlob(blob, 1024, 0.8);
    const dataUrl = await blobToDataUrl(resized);
    state.pendingAttachments.push({
      id: uid("att"),
      dataUrl,
      name: asset.filename,
      assetId: asset.id,
      ...(asset.sha256 ? { sha256: asset.sha256 } : {}),
      ...(asset.summary ? { summary: asset.summary } : {})
    });
    closeAssetPicker();
    renderAttachmentBar();
    showToast("已添加资源库图片");
  } catch (err) {
    showToast(`读取资源库图片失败：${err && err.message ? err.message : err}`);
  }
}

// ---------------------------------------------------------------------------
// Journal
// ---------------------------------------------------------------------------

function memorySortKey(m) {
  return /^\d{4}-\d{2}-\d{2}/.test(m.title || "") ? m.title : m.createdAt || "";
}

function memoryDayKey(m) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(m.title || "");
  if (match) return match[1];
  return String(m.createdAt || m.updatedAt || "").slice(0, 10) || "未知日期";
}

function memoryClock(m) {
  const match = /^\d{4}-\d{2}-\d{2}[ T](\d{2}:\d{2})/.exec(m.title || "");
  if (match) return match[1];
  const d = new Date(m.createdAt || m.updatedAt || 0);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function memoryDayLabel(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(`${day}T00:00:00`);
  if (Number.isNaN(target.getTime())) return day;
  const diffDays = Math.round((today.getTime() - target.getTime()) / 86400000);
  let suffix = "";
  if (diffDays === 0) suffix = "今天";
  else if (diffDays === 1) suffix = "昨天";
  else if (diffDays === 2) suffix = "前天";
  else if (diffDays > 2 && diffDays < 7) suffix = `${diffDays} 天前`;
  return suffix ? `${day} · ${suffix}` : day;
}

function memoryImportanceHtml(n) {
  const count = Math.max(1, Math.min(5, Number(n) || 3));
  let stars = "";
  for (let i = 1; i <= 5; i += 1) {
    stars += `<svg class="icon importance-star${i <= count ? " is-on" : ""}" aria-hidden="true"><use href="#i-star"></use></svg>`;
  }
  return `<div class="memory-importance" aria-label="重要度 ${count} 星">${stars}</div>`;
}

function memoryCardHtml(m, assetsById, opts = {}) {
  const linkedAssets = (m.linkedAssetIds || []).map((id) => assetsById.get(id)).filter(Boolean);
  const linkedHtml = linkedAssets.length
    ? `<div class="linked-thumbs">${linkedAssets
        .map(
          (a) =>
            `<button class="linked-thumb-btn" data-memory-linked-asset="${escapeHtml(a.id)}" type="button" title="${escapeHtml(a.filename)}"><img src="${escapeHtml(thumbUrl(a))}" alt="${escapeHtml(a.filename)}" loading="lazy" /></button>`
        )
        .join("")}</div>`
    : "";
  const pending = hasPendingApproval("memory.archive", m.id);
  const clock = opts.timeline ? memoryClock(m) : "";
  const layer = ["core", "topic", "journal"].includes(m.layer) ? m.layer : "journal";
  const tagHtml = (m.tags || [])
    .map((t) => `<span class="tag-pill">#${escapeHtml(t)}</span>`)
    .join("");
  return `<article class="memory-card ${opts.timeline ? "timeline-card" : ""} ${m.archived ? "archived" : ""}" data-memory-id="${escapeHtml(m.id)}">
    ${opts.timeline ? '<span class="timeline-node" aria-hidden="true"></span>' : ""}
    <div class="memory-card-top">
      <div class="memory-meta-left">
        ${clock ? `<span class="memory-time">${escapeHtml(clock)}</span>` : ""}
        ${m.mood ? `<span class="badge mood">${escapeHtml(m.mood)}</span>` : ""}
        ${m.source === "auto" ? `<span class="badge auto-pill">自主回忆</span>` : ""}
        ${pending ? `<span class="badge pending-pill">待桌面确认</span>` : ""}
        ${m.archived ? `<span class="badge archived-pill">已归档</span>` : ""}
        <span class="badge layer-${layer}">${LAYER_LABELS[layer] || escapeHtml(layer)}</span>
      </div>
      ${memoryImportanceHtml(m.importance)}
    </div>
    <h3>${escapeHtml(m.title)}</h3>
    <p class="memory-body">${escapeHtml(m.content)}</p>
    ${linkedHtml}
    ${tagHtml ? `<div class="tag-row">${tagHtml}</div>` : ""}
    <div class="memory-foot">
      <div class="memory-foot-meta">
        <span>${escapeHtml(formatDate(m.updatedAt || m.createdAt) || "未记录时间")}</span>
      </div>
      <div class="memory-actions">
        ${m.archived ? "" : `<button class="btn-ghost btn-xs" data-memory-action="edit" type="button">${svgIcon("edit")}<span>编辑</span></button>`}
        ${!m.archived && !pending ? `<button class="btn-ghost btn-xs danger-text" data-memory-action="request-archive" type="button">${svgIcon("archive")}<span>申请归档</span></button>` : ""}
      </div>
    </div>
  </article>`;
}

function renderMemories() {
  const listEl = document.getElementById("memoryList");
  const allMemories = state.vault?.memories || [];
  const assetsById = new Map((state.vault?.assets || []).map((a) => [a.id, a]));
  listEl.classList.toggle("timeline-view", state.memoryView === "timeline");

  document.querySelectorAll("#memoryLayerFilters .seg-btn").forEach((btn) => {
    const active = btn.dataset.layer === state.memoryLayer;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  const autoChip = document.getElementById("chipAutoMemory");
  if (autoChip) {
    autoChip.classList.toggle("active", state.memoryAutoOnly);
    autoChip.setAttribute("aria-pressed", String(state.memoryAutoOnly));
  }
  const archivedCheck = document.getElementById("chkMemoryArchived");
  if (archivedCheck) archivedCheck.checked = state.memoryShowArchived;
  const timelineBtn = document.getElementById("btnMemoryViewTimeline");
  const cardsBtn = document.getElementById("btnMemoryViewCards");
  if (timelineBtn) timelineBtn.classList.toggle("active", state.memoryView === "timeline");
  if (cardsBtn) cardsBtn.classList.toggle("active", state.memoryView === "cards");
  const sortLabel = document.getElementById("btnSortLabel");
  if (sortLabel) sortLabel.textContent = state.memoryNewestFirst ? "最新优先" : "最早优先";
  requestAnimationFrame(updateMemorySegmentIndicator);

  if (allMemories.length === 0) {
    listEl.innerHTML = `<div class="empty-card">
      <div class="star-badge">${svgIcon("journal")}</div>
      <h2>暂无云端回忆</h2>
      <p>连接真实 R2 金库后，所有 core / topic / journal 记忆都会自动重放显示在这里。也可以点上方「写手记」写下第一条。</p>
    </div>`;
    return;
  }

  const q = state.memoryQuery.trim().toLowerCase();
  let filtered = allMemories.filter((m) => {
    if (!state.memoryShowArchived && m.archived) return false;
    if (state.memoryLayer !== "all" && m.layer !== state.memoryLayer) return false;
    if (state.memoryAutoOnly && m.source !== "auto") return false;
    if (!q) return true;
    const hay = `${m.title}\n${m.content}\n${(m.tags || []).join(" ")}\n${m.mood || ""}`.toLowerCase();
    return hay.includes(q);
  });

  filtered = [...filtered].sort((a, b) => {
    const ka = state.memoryNewestFirst ? memorySortKey(b) : memorySortKey(a);
    const kb = state.memoryNewestFirst ? memorySortKey(a) : memorySortKey(b);
    return ka.localeCompare(kb);
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-card"><p>没有匹配当前筛选条件的记忆。</p></div>`;
    return;
  }

  if (state.memoryView === "timeline") {
    let html = `<div class="timeline">`;
    let currentDay = null;
    for (const m of filtered) {
      const day = memoryDayKey(m);
      if (day !== currentDay) {
        if (currentDay !== null) html += `</div></div></section>`;
        html += `<section class="timeline-day"><div class="timeline-date"><span class="timeline-date-dot" aria-hidden="true"></span><span>${escapeHtml(memoryDayLabel(day))}</span></div><div class="timeline-rail"><div class="timeline-items">`;
        currentDay = day;
      }
      html += memoryCardHtml(m, assetsById, { timeline: true });
    }
    if (currentDay !== null) html += `</div></div></section>`;
    html += `</div>`;
    listEl.innerHTML = html;
  } else {
    listEl.innerHTML = filtered.map((m) => memoryCardHtml(m, assetsById)).join("");
  }
}

function updateMemoryTopicVisibility() {
  const layer = document.getElementById("memLayer").value;
  document.getElementById("memTopicField").hidden = layer !== "topic";
}

function renderMemoryAssetPicker() {
  const picker = document.getElementById("memAssetPicker");
  const assets = (state.vault?.assets || []).slice();
  if (assets.length === 0) {
    picker.innerHTML = `<p class="form-hint">资源库里还没有图片可以关联。</p>`;
    return;
  }
  picker.innerHTML = assets
    .map(
      (a) => `<button type="button" class="asset-pick ${state.memoryAssetSelection.has(a.id) ? "selected" : ""}" data-pick-asset="${escapeHtml(a.id)}" title="${escapeHtml(a.filename)}">
        <img src="${escapeHtml(thumbUrl(a))}" alt="${escapeHtml(a.filename)}" loading="lazy" />
        <span class="pick-check" aria-hidden="true">${svgIcon("check")}</span>
      </button>`
    )
    .join("");
}

function openMemoryModal(prefill = {}) {
  state.editingMemoryId = prefill.id || null;
  state.memoryTargetPersonaId = prefill.targetPersonaId || "";
  document.getElementById("memEditId").value = prefill.id || "";
  const targetLabel =
    state.memoryTargetPersonaId && state.memoryTargetPersonaId !== state.activePersonaId
      ? `（存入 ${personaDisplayName(state.memoryTargetPersonaId)}）`
      : "";
  document.getElementById("memoryModalTitle").textContent = prefill.id
    ? "编辑云端记忆"
    : `写入云端回忆${targetLabel}`;
  document.getElementById("memTitle").value = prefill.title || `${localStampNow()} `;
  document.getElementById("memLayer").value = prefill.layer || "journal";
  document.getElementById("memTopic").value = prefill.topic || "";
  document.getElementById("memMood").value = prefill.mood || "";
  document.getElementById("memImportance").value = String(prefill.importance || 4);
  document.getElementById("memTags").value = Array.isArray(prefill.tags)
    ? prefill.tags.join(", ")
    : prefill.tags || "手机端, 日常";
  document.getElementById("memContent").value = prefill.content || "";
  state.memoryAssetSelection = new Set(
    Array.isArray(prefill.linkedAssetIds) ? prefill.linkedAssetIds : []
  );
  document.getElementById("memError").hidden = true;
  document.getElementById("btnSubmitMemory").textContent = prefill.id ? "保存修改" : "同步到云端";
  updateMemoryTopicVisibility();
  renderMemoryAssetPicker();
  openModal("memoryModal");
  setTimeout(() => document.getElementById("memTitle").focus(), 30);
}

function closeMemoryModal() {
  closeModal("memoryModal");
  state.editingMemoryId = null;
  state.memoryDraftContext = null;
  state.memoryTargetPersonaId = "";
  document.getElementById("memEditId").value = "";
}

function editMemoryById(id) {
  const memory = (state.vault?.memories || []).find((m) => m.id === id);
  if (!memory) return;
  state.memoryDraftContext = null;
  openMemoryModal(memory);
}

async function requestArchiveMemory(id) {
  const memory = (state.vault?.memories || []).find((m) => m.id === id);
  if (!memory) return;
  openApprovalModal({
    action: "memory.archive",
    targetId: memory.id,
    title: "申请归档记忆",
    prompt: `申请归档「${memory.title}」？提交后需在电脑端确认，确认前仍会保留。`
  });
}

// ---------------------------------------------------------------------------
// Gallery (A+B Hybrid Categories, Sticker Studio & Batch AI Auto-Classify)
// ---------------------------------------------------------------------------

function populateCategorySelect(selectEl, selectedId = "wardrobe", opts = {}) {
  if (!selectEl) return;
  const { categories } = getGalleryConfig();
  const options = [];
  if (opts.includeAuto) {
    options.push({ value: "stickers", label: "表情包（AI 自动标注情绪词）" });
    options.push({ value: "auto", label: "AI 自动判断大类（混传推荐）" });
    options.push({ value: "wardrobe", label: "衣橱立绘" });
  } else {
    options.push({ value: "wardrobe", label: "衣橱立绘" });
    options.push({ value: "stickers", label: "表情包" });
  }
  for (const cat of categories) {
    options.push({ value: cat.id, label: cat.name });
  }
  selectEl.innerHTML = options
    .map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`)
    .join("");
  const validValues = new Set(options.map((o) => o.value));
  selectEl.value = validValues.has(selectedId) ? selectedId : options[0].value;
}

function assetCategoryBadgeHtml(asset) {
  const catId = resolveAssetCategory(asset);
  if (catId === "stickers") return `<span class="thumb-flag sticker-flag">表情包</span>`;
  if (catId !== "wardrobe") {
    const meta = getCategoryMeta(catId);
    return `<span class="thumb-flag custom-cat-flag">${svgIcon(meta.icon)}<span>${escapeHtml(meta.name)}</span></span>`;
  }
  return "";
}

function assetCardHtml(asset) {
  const pending =
    hasPendingApproval("asset.archive", asset.id) ||
    hasPendingApproval("asset.set_avatar", asset.id);
  const isWearing = state.vault?.outfit?.outfitAssetId === asset.id;
  const isSticker = isStickerAssetClient(asset);
  const displayTags = (asset.tags || []).filter((t) => !(isSticker && STICKER_TAG_RE.test(t)));
  const tagLine =
    displayTags
      .slice(0, 3)
      .map((tag) => `#${tag}`)
      .join(" · ") ||
    asset.summary ||
    "未添加标签";
  const badgeHtml = isWearing
    ? `<span class="thumb-flag wearing">当前穿着</span>`
    : pending
      ? `<span class="thumb-flag">待桌面确认</span>`
      : asset.archived
        ? `<span class="thumb-flag archived">已归档</span>`
        : assetCategoryBadgeHtml(asset);
  return `<button class="asset-card ${isWearing ? "is-wearing" : ""}" data-asset-id="${escapeHtml(asset.id)}" type="button">
    <div class="asset-thumb-wrap">
      <img src="${escapeHtml(thumbUrl(asset))}" alt="${escapeHtml(asset.filename)}" loading="lazy" decoding="async" />
      ${badgeHtml}
    </div>
    <div class="asset-scrim">
      <strong>${escapeHtml(asset.filename)}</strong>
      <p>${escapeHtml(tagLine)}</p>
    </div>
  </button>`;
}

function stickerWallCardHtml(asset) {
  const moods = getAssetMoodTags(asset);
  const label = moods.length > 0 ? moods.slice(0, 2).join(" · ") : truncate(asset.summary || asset.filename.replace(/\.[^.]+$/, ""), 14);
  return `<div class="sticker-wall-card" data-asset-id="${escapeHtml(asset.id)}" role="button" tabindex="0">
    <div class="asset-thumb-wrap sticker-wall-thumb">
      <img src="${escapeHtml(thumbUrl(asset))}" alt="${escapeHtml(label)}" loading="lazy" decoding="async" />
      ${asset.archived ? `<span class="thumb-flag archived">已归档</span>` : ""}
      ${!asset.archived ? `<button type="button" class="sticker-quick-edit-btn" data-quick-mood-asset="${escapeHtml(asset.id)}" title="调整情绪词" aria-label="调整情绪词">${svgIcon("edit")}</button>` : ""}
    </div>
    <div class="sticker-wall-caption">
      <span class="sticker-wall-label">${escapeHtml(label || "未标注情绪")}</span>
    </div>
  </div>`;
}

function assetRowHtml(asset) {
  const pending =
    hasPendingApproval("asset.archive", asset.id) ||
    hasPendingApproval("asset.set_avatar", asset.id);
  const isWearing = state.vault?.outfit?.outfitAssetId === asset.id;
  const catId = resolveAssetCategory(asset);
  const catMeta = getCategoryMeta(catId);
  const catBadge =
    catId === "stickers"
      ? `<span class="badge sticker-pill">表情包</span>`
      : catId !== "wardrobe"
        ? `<span class="badge custom-cat-pill">${svgIcon(catMeta.icon)}<span>${escapeHtml(catMeta.name)}</span></span>`
        : "";
  return `<button class="asset-row ${isWearing ? "is-wearing" : ""}" data-asset-id="${escapeHtml(asset.id)}" type="button">
    <div class="asset-row-thumb">
      <img src="${escapeHtml(thumbUrl(asset))}" alt="${escapeHtml(asset.filename)}" loading="lazy" decoding="async" />
    </div>
    <div class="asset-row-info">
      <strong>${escapeHtml(asset.filename)} ${isWearing ? '<span class="badge wearing-pill">当前穿着</span>' : ""} ${catBadge} ${pending ? '<span class="badge pending-pill">待桌面确认</span>' : asset.archived ? '<span class="badge archived-pill">已归档</span>' : ""}</strong>
      <p>${escapeHtml(asset.summary || "暂无摘要")}</p>
      <div class="tag-row">${(asset.tags || []).map((t) => `<span class="tag-pill">#${escapeHtml(t)}</span>`).join("")}</div>
    </div>
    <div class="asset-row-meta">
      <span>${escapeHtml(formatBytes(asset.size))}</span>
      <span>${escapeHtml(formatShortDate(asset.createdAt))}</span>
    </div>
  </button>`;
}

function wireThumbLoading(root) {
  if (!root) return;
  root
    .querySelectorAll(".asset-thumb-wrap img, .asset-row-thumb img, .shelf-card-thumb img")
    .forEach((img) => {
      const wrap = img.closest(".asset-thumb-wrap, .asset-row-thumb, .shelf-card-thumb");
      if (!wrap) return;
      const loaded = () => wrap.classList.add("is-loaded");
      const failed = () => wrap.classList.add("is-loaded", "is-error");
      if (img.complete) {
        if (img.naturalWidth > 0) loaded();
        else failed();
      } else {
        img.addEventListener("load", loaded, { once: true });
        img.addEventListener("error", failed, { once: true });
      }
    });
}

function assetsInCategory(scoped, categoryId) {
  if (categoryId === "all") return scoped;
  return scoped.filter((a) => resolveAssetCategory(a) === categoryId);
}

function visibleGalleryAssets() {
  const allAssets = state.vault?.assets || [];
  const scoped = allAssets.filter((a) => state.galleryShowArchived || !a.archived);
  const byCategory = assetsInCategory(scoped, state.galleryCategory);
  const q = state.galleryQuery.trim().toLowerCase();

  let filtered = byCategory;
  if (state.galleryCategory === "stickers") {
    if (state.stickerMoodFilter === "__untagged__") {
      filtered = filtered.filter((a) => getAssetMoodTags(a).length === 0);
    } else if (state.stickerMoodFilter && state.stickerMoodFilter !== "全部情绪") {
      filtered = filtered.filter((a) => getAssetMoodTags(a).includes(state.stickerMoodFilter));
    }
  } else if (state.galleryTag !== "全部") {
    filtered = filtered.filter((a) => (a.tags || []).includes(state.galleryTag));
  }

  if (q) {
    filtered = filtered.filter((a) =>
      `${a.filename}\n${a.summary || ""}\n${(a.tags || []).join(" ")}`.toLowerCase().includes(q)
    );
  }
  return filtered;
}

function renderGalleryCategoryBar(scoped) {
  const bar = document.getElementById("galleryCategoryBar");
  if (!bar) return;
  const { categories } = getGalleryConfig();
  const counts = new Map();
  counts.set("all", scoped.length);
  counts.set("wardrobe", 0);
  counts.set("stickers", 0);
  for (const cat of categories) counts.set(cat.id, 0);
  for (const asset of scoped) {
    const cid = resolveAssetCategory(asset);
    counts.set(cid, (counts.get(cid) || 0) + 1);
  }

  const validIds = new Set(["all", "wardrobe", "stickers", ...categories.map((c) => c.id)]);
  if (!validIds.has(state.galleryCategory)) state.galleryCategory = "all";

  const tabs = [
    { id: "all", icon: "grid", name: "全部", count: counts.get("all") || 0, custom: false },
    { id: "wardrobe", icon: "hanger", name: "衣橱立绘", count: counts.get("wardrobe") || 0, custom: false },
    { id: "stickers", icon: "smile", name: "表情包", count: counts.get("stickers") || 0, custom: false },
    ...categories.map((c) => ({
      id: c.id,
      icon: normalizeCategoryIcon(c.icon, "folder"),
      name: c.name,
      count: counts.get(c.id) || 0,
      custom: true
    }))
  ];

  bar.innerHTML =
    tabs
      .map((t) => {
        const active = t.id === state.galleryCategory;
        return `<div class="cat-pill-wrap ${active ? "active" : ""}">
          <button type="button" class="cat-pill ${active ? "active" : ""}" data-gallery-cat="${escapeHtml(t.id)}" role="tab" aria-selected="${active}">
            <span class="cat-pill-icon" aria-hidden="true">${svgIcon(t.icon)}</span>
            <span class="cat-pill-name">${escapeHtml(t.name)}</span>
            <span class="cat-pill-count mono">${t.count}</span>
          </button>
          ${t.custom && active ? `<button type="button" class="cat-pill-edit" data-edit-cat="${escapeHtml(t.id)}" title="编辑大类" aria-label="编辑大类">${svgIcon("edit")}</button>` : ""}
        </div>`;
      })
      .join("") +
    `<button type="button" class="cat-pill cat-pill-add" data-new-cat="1">${svgIcon("plus")}<span>新建大类</span></button>`;

  return counts;
}

function renderGalleryShelf(scoped, counts) {
  const wrap = document.getElementById("galleryShelfWrap");
  const grid = document.getElementById("galleryShelfGrid");
  const toggleBtn = document.getElementById("btnToggleGalleryShelf");
  const summaryEl = document.getElementById("galleryShelfSummary");
  if (!wrap || !grid) return;

  const shouldShow = state.galleryCategory === "all";
  wrap.hidden = !shouldShow;
  if (!shouldShow) return;

  const { categories } = getGalleryConfig();
  const totalGroups = 2 + categories.length;
  if (summaryEl) summaryEl.textContent = `${totalGroups} 个大类`;
  if (toggleBtn) {
    toggleBtn.setAttribute("aria-expanded", String(state.galleryShelfExpanded));
    toggleBtn.classList.toggle("is-collapsed", !state.galleryShelfExpanded);
  }
  grid.hidden = !state.galleryShelfExpanded;
  if (!state.galleryShelfExpanded) return;

  const coverFor = (cid) => scoped.find((a) => resolveAssetCategory(a) === cid) || null;
  const shelfItems = [
    {
      id: "wardrobe",
      icon: "hanger",
      name: "衣橱立绘",
      sub: "换装穿搭与高清原图",
      count: counts.get("wardrobe") || 0,
      cover: coverFor("wardrobe"),
      custom: false
    },
    {
      id: "stickers",
      icon: "smile",
      name: "表情包",
      sub: "按情绪管理 · 自动分类",
      count: counts.get("stickers") || 0,
      cover: coverFor("stickers"),
      custom: false
    },
    ...categories.map((c) => ({
      id: c.id,
      icon: normalizeCategoryIcon(c.icon, "folder"),
      name: c.name,
      sub: c.description || "自定义大类",
      count: counts.get(c.id) || 0,
      cover: coverFor(c.id),
      custom: true
    }))
  ];

  grid.innerHTML =
    shelfItems
      .map(
        (item) => `<div class="shelf-card" data-gallery-cat="${escapeHtml(item.id)}" role="button" tabindex="0">
          <div class="shelf-card-thumb ${item.cover ? "" : "is-empty"}">
            ${
              item.cover
                ? `<img src="${escapeHtml(thumbUrl(item.cover))}" alt="${escapeHtml(item.name)}" loading="lazy" />`
                : `<span class="shelf-card-icon" aria-hidden="true">${svgIcon(item.icon)}</span>`
            }
          </div>
          <div class="shelf-card-info">
            <div class="shelf-card-title-row">
              <strong>${escapeHtml(item.name)}</strong>
              <span class="shelf-card-count mono">${item.count}</span>
            </div>
            <small>${escapeHtml(item.sub)}</small>
          </div>
          ${item.custom ? `<button type="button" class="shelf-card-edit" data-edit-cat="${escapeHtml(item.id)}" title="编辑大类" aria-label="编辑大类">${svgIcon("edit")}</button>` : ""}
        </div>`
      )
      .join("") +
    `<button type="button" class="shelf-card shelf-card-new" data-new-cat="1">
      <span class="shelf-new-icon">${svgIcon("plus")}</span>
      <div class="shelf-card-info">
        <strong>新建自定义大类</strong>
        <small>按主题收纳照片、设定图等</small>
      </div>
    </button>`;
  wireThumbLoading(grid);
}

function renderStickerStudio(scoped) {
  const studioBar = document.getElementById("stickerStudioBar");
  const moodRow = document.getElementById("stickerMoodFilters");
  const metaEl = document.getElementById("stickerStudioMeta");
  const retagBtn = document.getElementById("btnAiTagUnclassifiedStickers");
  const batchBtn = document.getElementById("btnBatchImportStickers");
  if (!studioBar || !moodRow) return;

  const isStickers = state.galleryCategory === "stickers";
  studioBar.hidden = !isStickers;
  if (!isStickers) return;

  const stickers = assetsInCategory(scoped, "stickers");
  const activeStickers = stickers.filter((a) => !a.archived);
  const untagged = activeStickers.filter((a) => getAssetMoodTags(a).length === 0);
  const { stickerMoods } = getGalleryConfig();

  const moodCounts = new Map();
  for (const m of stickerMoods) moodCounts.set(m, 0);
  for (const s of stickers) {
    for (const mood of getAssetMoodTags(s)) {
      moodCounts.set(mood, (moodCounts.get(mood) || 0) + 1);
    }
  }

  const orderedMoods = Array.from(moodCounts.entries()).sort((a, b) => {
    const aConfigured = stickerMoods.includes(a[0]) ? 1 : 0;
    const bConfigured = stickerMoods.includes(b[0]) ? 1 : 0;
    if (b[1] !== a[1]) return b[1] - a[1];
    return bConfigured - aConfigured;
  });

  const validMoodKeys = new Set(["全部情绪", "__untagged__", ...orderedMoods.map(([m]) => m)]);
  if (!validMoodKeys.has(state.stickerMoodFilter)) state.stickerMoodFilter = "全部情绪";

  if (metaEl) {
    metaEl.textContent = `共 ${stickers.length} 张表情包${untagged.length > 0 ? ` · ${untagged.length} 张待标情绪` : " · 均已归类情绪"}`;
  }
  if (retagBtn) {
    retagBtn.hidden = untagged.length === 0;
    retagBtn.innerHTML = `${svgIcon("sparkles")}<span>AI 补标情绪 (${untagged.length})</span>`;
  }
  const allowUpload = Boolean(state.vault?.features?.allowImageUpload);
  if (batchBtn) {
    batchBtn.hidden = !allowUpload;
    batchBtn.disabled = !allowUpload;
  }

  moodRow.innerHTML =
    `<button type="button" class="chip ${state.stickerMoodFilter === "全部情绪" ? "active" : ""}" data-sticker-mood="全部情绪">全部情绪 (${stickers.length})</button>` +
    orderedMoods
      .map(
        ([mood, count]) =>
          `<button type="button" class="chip ${state.stickerMoodFilter === mood ? "active" : ""}" data-sticker-mood="${escapeHtml(mood)}">${escapeHtml(mood)}${count > 0 ? ` (${count})` : ""}</button>`
      )
      .join("") +
    (untagged.length > 0
      ? `<button type="button" class="chip ${state.stickerMoodFilter === "__untagged__" ? "active" : ""}" data-sticker-mood="__untagged__">待标注 (${untagged.length})</button>`
      : "") +
    `<button type="button" class="chip chip-add" data-add-sticker-mood="1">+ 新增情绪</button>`;
}

function renderStickerGroupedWall(grid, stickers) {
  const { stickerMoods } = getGalleryConfig();
  const groupMap = new Map();
  const untagged = [];
  for (const s of stickers) {
    const moods = getAssetMoodTags(s);
    if (moods.length === 0) {
      untagged.push(s);
      continue;
    }
    const primaryMood = moods.find((m) => stickerMoods.includes(m)) || moods[0];
    if (!groupMap.has(primaryMood)) groupMap.set(primaryMood, []);
    groupMap.get(primaryMood).push(s);
  }

  const orderedGroups = Array.from(groupMap.entries()).sort((a, b) => b[1].length - a[1].length);
  let html = "";
  for (const [mood, list] of orderedGroups) {
    html += `<section class="sticker-mood-group">
      <div class="sticker-mood-group-head">
        <strong>${escapeHtml(mood)}</strong>
        <span class="mono">${list.length} 张</span>
      </div>
      <div class="sticker-wall-grid">${list.map(stickerWallCardHtml).join("")}</div>
    </section>`;
  }
  if (untagged.length > 0) {
    html += `<section class="sticker-mood-group is-untagged">
      <div class="sticker-mood-group-head">
        <strong>待标注情绪</strong>
        <span class="mono">${untagged.length} 张</span>
      </div>
      <div class="sticker-wall-grid">${untagged.map(stickerWallCardHtml).join("")}</div>
    </section>`;
  }
  grid.innerHTML = html;
}

function renderGallery() {
  const grid = document.getElementById("galleryGrid");
  const filterRow = document.getElementById("galleryTagFilters");
  const tagRowWrap = document.getElementById("galleryTagFilterRow");
  const countEl = document.getElementById("galleryCount");
  const allAssets = state.vault?.assets || [];

  const allowUpload = Boolean(state.vault?.features?.allowImageUpload);
  const uploadBtn = document.getElementById("btnUploadAsset");
  const batchBtn = document.getElementById("btnBatchUploadAsset");
  if (uploadBtn) {
    uploadBtn.hidden = !allowUpload;
    uploadBtn.disabled = !allowUpload;
  }
  if (batchBtn) {
    batchBtn.hidden = !allowUpload;
    batchBtn.disabled = !allowUpload;
  }

  const scoped = allAssets.filter((a) => state.galleryShowArchived || !a.archived);
  const counts = renderGalleryCategoryBar(scoped);
  renderGalleryShelf(scoped, counts || new Map());
  renderStickerStudio(scoped);

  const isStickers = state.galleryCategory === "stickers";
  const isGroupedStickerWall =
    isStickers &&
    state.galleryView === "grid" &&
    state.stickerMoodFilter === "全部情绪" &&
    !state.galleryQuery.trim();

  document.getElementById("btnGalleryViewGrid").classList.toggle("active", state.galleryView === "grid");
  document.getElementById("btnGalleryViewList").classList.toggle("active", state.galleryView === "list");
  grid.classList.toggle("list-view", state.galleryView === "list");
  grid.classList.toggle("sticker-grouped-mode", isGroupedStickerWall);
  grid.classList.toggle("sticker-flat-mode", isStickers && state.galleryView === "grid" && !isGroupedStickerWall);

  if (tagRowWrap) {
    filterRow.hidden = isStickers;
  }

  if (allAssets.length === 0) {
    filterRow.innerHTML = "";
    countEl.textContent = "0 项资源";
    grid.innerHTML = `<div class="empty-card" style="grid-column: 1 / -1">
      <div class="star-badge">${svgIcon("image")}</div>
      <h2>云端资源库暂无内容</h2>
      <p>${allowUpload ? "点击右上角「批量」或「上传」添加照片与表情包，也可创建自定义大类整理素材。" : "桌面端已关闭手机端上传图片权限；可在电脑端同步资源，或开启上传权限后再试。"}</p>
    </div>`;
    return;
  }

  const categoryScoped = assetsInCategory(scoped, state.galleryCategory);
  if (!isStickers) {
    const tagCounts = new Map();
    for (const a of categoryScoped) {
      for (const tag of a.tags || []) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }
    const tags = ["全部", ...Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1]).map(([t]) => t)];
    if (!tags.includes(state.galleryTag)) state.galleryTag = "全部";

    filterRow.innerHTML = tags
      .map(
        (tag) =>
          `<button class="chip ${tag === state.galleryTag ? "active" : ""}" data-gallery-tag="${escapeHtml(tag)}" type="button">${escapeHtml(tag)}</button>`
      )
      .join("");
  }

  const filtered = visibleGalleryAssets();
  const catMeta = getCategoryMeta(state.galleryCategory);
  countEl.textContent =
    state.galleryCategory === "all"
      ? `${filtered.length} / ${scoped.length} 项资源`
      : `${catMeta.name} · ${filtered.length} / ${categoryScoped.length} 项`;

  if (filtered.length === 0) {
    const emptyHint = isStickers
      ? allowUpload
        ? "这个分类下还没有表情包，点击上方「批量导入 · 自动分类」一次导入整套表情包吧~"
        : "还没有符合条件的表情包。"
      : "当前分类下还没有匹配的资源。";
    grid.innerHTML = `<div class="empty-card" style="grid-column: 1 / -1"><p>${escapeHtml(emptyHint)}</p></div>`;
    return;
  }

  if (isGroupedStickerWall) {
    renderStickerGroupedWall(grid, filtered);
  } else if (isStickers && state.galleryView === "grid") {
    grid.innerHTML = filtered.map(stickerWallCardHtml).join("");
  } else {
    grid.innerHTML = filtered
      .map((asset) => (state.galleryView === "list" ? assetRowHtml(asset) : assetCardHtml(asset)))
      .join("");
  }
  wireThumbLoading(grid);
}

// ---------------------------------------------------------------------------
// Custom Categories & Sticker Mood Persistence
// ---------------------------------------------------------------------------

async function persistGalleryConfig(patch) {
  const current = getGalleryConfig();
  const res = await api("/api/gallery/config", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      personaId: state.activePersonaId,
      ...(patch.categories !== undefined ? { categories: patch.categories } : { categories: current.categories }),
      ...(patch.stickerMoods !== undefined
        ? { stickerMoods: patch.stickerMoods }
        : { stickerMoods: current.stickerMoods })
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "保存分类配置失败");
  if (state.vault && data.galleryConfig) {
    state.vault.galleryConfig = data.galleryConfig;
  }
  return data.galleryConfig;
}

function setCategoryIconSelection(iconId) {
  const normalized = normalizeCategoryIcon(iconId, "folder");
  const input = document.getElementById("catIcon");
  if (input) input.value = normalized;
  document.querySelectorAll("#catIconPicks [data-cat-icon]").forEach((btn) => {
    const active = btn.dataset.catIcon === normalized;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-checked", String(active));
  });
}

function openCategoryModal(categoryId = null) {
  const { categories } = getGalleryConfig();
  const existing = categoryId ? categories.find((c) => c.id === categoryId) : null;
  state.editingCategoryId = existing ? existing.id : null;
  document.getElementById("catEditId").value = existing ? existing.id : "";
  document.getElementById("categoryModalTitle").textContent = existing ? "编辑自定义大类" : "新建自定义大类";
  document.getElementById("catName").value = existing ? existing.name : "";
  setCategoryIconSelection(existing ? existing.icon : "folder");
  document.getElementById("catDescription").value = existing ? existing.description || "" : "";
  document.getElementById("btnDeleteCategory").hidden = !existing;
  document.getElementById("categoryError").hidden = true;
  openModal("categoryModal");
  setTimeout(() => document.getElementById("catName")?.focus(), 40);
}

function closeCategoryModal() {
  state.editingCategoryId = null;
  closeModal("categoryModal");
}

async function addCustomStickerMoodPrompt() {
  const raw = window.prompt("输入要新增的情绪关键词（例如：撒娇、摸鱼、炫耀）：");
  if (!raw) return;
  const mood = raw.trim().replace(/^#+/, "").slice(0, 24);
  if (!mood) return;
  const current = getGalleryConfig();
  if (current.stickerMoods.includes(mood)) {
    state.stickerMoodFilter = mood;
    renderGallery();
    showToast(`情绪词「${mood}」已存在`);
    return;
  }
  try {
    await persistGalleryConfig({ stickerMoods: [...current.stickerMoods, mood] });
    state.stickerMoodFilter = mood;
    renderGallery();
    showToast(`已新增情绪关键词「${mood}」`);
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) showToast(err.message || "新增情绪词失败");
  }
}

// ---------------------------------------------------------------------------
// Quick Sticker Mood Edit Modal
// ---------------------------------------------------------------------------

function renderQuickMoodChips() {
  const wrap = document.getElementById("quickMoodChips");
  if (!wrap) return;
  const { stickerMoods } = getGalleryConfig();
  const allMoods = Array.from(new Set([...stickerMoods, ...state.quickMoodSelection]));
  wrap.innerHTML = allMoods
    .map((m) => {
      const active = state.quickMoodSelection.has(m);
      return `<button type="button" class="chip ${active ? "active" : ""}" data-quick-mood-toggle="${escapeHtml(m)}">${escapeHtml(m)}</button>`;
    })
    .join("");
}

function openStickerMoodModal(asset) {
  if (!asset) return;
  state.quickMoodAssetId = asset.id;
  state.quickMoodSelection = new Set(getAssetMoodTags(asset));
  const preview = document.getElementById("quickMoodPreview");
  if (preview) {
    preview.innerHTML = `<img src="${escapeHtml(thumbUrl(asset))}" alt="${escapeHtml(asset.filename)}" />
      <div><strong>${escapeHtml(asset.filename)}</strong><small>${escapeHtml(asset.summary || "点击下方情绪词即可快速归类")}</small></div>`;
  }
  document.getElementById("quickMoodExtra").value = "";
  document.getElementById("stickerMoodError").hidden = true;
  renderQuickMoodChips();
  openModal("stickerMoodModal");
}

function closeStickerMoodModal() {
  state.quickMoodAssetId = null;
  state.quickMoodSelection = new Set();
  closeModal("stickerMoodModal");
}

// ---------------------------------------------------------------------------
// Batch Upload & AI Auto-Classification Modal
// ---------------------------------------------------------------------------

async function createClassifyPreviewDataUrl(blob, maxDim = 384) {
  const source = await loadImageSource(blob);
  const w0 = source.width || source.naturalWidth || 0;
  const h0 = source.height || source.naturalHeight || 0;
  if (!w0 || !h0) throw new Error("图片尺寸无效");
  const scale = Math.min(1, maxDim / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  if (typeof source.close === "function") source.close();
  let out = await canvasToBlob(canvas, "image/webp", 0.72);
  if (!out || out.type !== "image/webp") {
    out = await canvasToBlob(canvas, "image/jpeg", 0.76);
  }
  if (!out) throw new Error("生成识别预览失败");
  return blobToDataUrl(out);
}

function resetBatchUploadState(kind = "upload", mode = "stickers") {
  for (const item of state.batchUpload.items || []) {
    if (item.previewUrl && item.previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(item.previewUrl);
    }
  }
  state.batchUpload = {
    kind,
    mode,
    items: [],
    classifying: false,
    committing: false,
    statusText: "",
    warning: ""
  };
}

function renderBatchUploadModal() {
  const listEl = document.getElementById("batchUploadList");
  const statusEl = document.getElementById("batchStatusBanner");
  const runBtn = document.getElementById("btnRunBatchClassify");
  const commitBtn = document.getElementById("btnCommitBatchUpload");
  const pickBtn = document.getElementById("btnPickBatchFiles");
  const modeSelect = document.getElementById("batchUploadMode");
  const titleEl = document.getElementById("batchUploadTitle");
  if (!listEl) return;

  const batch = state.batchUpload;
  const { categories, stickerMoods } = getGalleryConfig();
  if (titleEl) {
    titleEl.textContent = batch.kind === "retag" ? "AI 批量补标表情包情绪" : "批量导入 · AI 自动分类";
  }
  if (pickBtn) pickBtn.hidden = batch.kind === "retag";
  if (modeSelect) modeSelect.disabled = batch.kind === "retag" || batch.classifying || batch.committing;

  if (statusEl) {
    const msg = batch.statusText || batch.warning;
    statusEl.hidden = !msg;
    statusEl.textContent = msg;
    statusEl.className = `batch-status-banner${batch.classifying ? " is-working" : batch.warning && !batch.statusText ? " is-warn" : ""}`;
  }

  const selectedCount = batch.items.filter((i) => i.selected).length;
  if (runBtn) {
    runBtn.disabled = batch.items.length === 0 || batch.classifying || batch.committing;
    runBtn.innerHTML = `${svgIcon("sparkles")}<span>${batch.classifying ? "识别中…" : "重新识别"}</span>`;
  }
  if (commitBtn) {
    commitBtn.disabled = selectedCount === 0 || batch.classifying || batch.committing;
    commitBtn.textContent = batch.committing
      ? batch.kind === "retag"
        ? "保存中…"
        : "入库中…"
      : batch.kind === "retag"
        ? `保存全部标注 (${selectedCount})`
        : `确认全部入库 (${selectedCount})`;
  }

  if (batch.items.length === 0) {
    listEl.innerHTML = `<div class="batch-empty-state">
      <p>一次可选整套表情包或多张图片，AI 会自动识别每张的情绪关键词与大类，确认前可随时增删微调。</p>
    </div>`;
    return;
  }

  const catOptions = [
    { value: "stickers", label: "表情包" },
    { value: "wardrobe", label: "衣橱立绘" },
    ...categories.map((c) => ({ value: c.id, label: c.name }))
  ];

  listEl.innerHTML = batch.items
    .map((item) => {
      const isSticker = item.category === "stickers";
      const activePills = isSticker ? item.moods : item.tags;
      const quickPool = isSticker ? stickerMoods.filter((m) => !activePills.includes(m)).slice(0, 6) : [];
      return `<article class="batch-item-card ${item.selected ? "" : "is-excluded"}" data-batch-id="${escapeHtml(item.clientId)}">
        <div class="batch-item-top">
          <label class="batch-item-check">
            <input type="checkbox" data-batch-select="${escapeHtml(item.clientId)}" ${item.selected ? "checked" : ""} ${batch.committing ? "disabled" : ""} />
            <img class="batch-item-thumb" src="${escapeHtml(item.previewUrl)}" alt="${escapeHtml(item.filename)}" />
          </label>
          <div class="batch-item-main">
            <div class="batch-item-head">
              <strong class="batch-item-name" title="${escapeHtml(item.filename)}">${escapeHtml(truncate(item.filename, 26))}</strong>
              ${
                batch.kind === "upload"
                  ? `<select class="batch-cat-select" aria-label="选择资源大类" data-batch-cat="${escapeHtml(item.clientId)}" ${batch.committing ? "disabled" : ""}>
                      ${catOptions
                        .map(
                          (o) =>
                            `<option value="${escapeHtml(o.value)}" ${o.value === item.category ? "selected" : ""}>${escapeHtml(o.label)}</option>`
                        )
                        .join("")}
                    </select>`
                  : `<span class="badge sticker-pill">表情包</span>`
              }
            </div>
            <input
              type="text"
              class="batch-summary-input"
              aria-label="资源简短描述"
              data-batch-summary="${escapeHtml(item.clientId)}"
              value="${escapeHtml(item.summary || "")}"
              placeholder="简短描述（可选）"
              ${batch.committing ? "disabled" : ""}
            />
          </div>
        </div>
        <div class="batch-item-tags">
          ${activePills
            .map(
              (tag) => `<button type="button" class="batch-tag-chip is-selected" aria-label="移除标签 ${escapeHtml(tag)}" data-batch-remove-tag="${escapeHtml(item.clientId)}" data-tag-val="${escapeHtml(tag)}" ${batch.committing ? "disabled" : ""}><span>${escapeHtml(tag)}</span><span class="chip-x">${svgIcon("close")}</span></button>`
            )
            .join("")}
          <input
            type="text"
            class="batch-add-tag-input"
            aria-label="${isSticker ? "新增情绪关键词" : "新增资源标签"}"
            data-batch-add-tag="${escapeHtml(item.clientId)}"
            placeholder="${isSticker ? "+ 情绪词回车" : "+ 标签回车"}"
            ${batch.committing ? "disabled" : ""}
          />
        </div>
        ${
          quickPool.length > 0
            ? `<div class="batch-quick-moods">
                <span class="batch-quick-label">快选：</span>
                ${quickPool
                  .map(
                    (m) =>
                      `<button type="button" class="batch-tag-chip is-suggestion" data-batch-quick-mood="${escapeHtml(item.clientId)}" data-tag-val="${escapeHtml(m)}" ${batch.committing ? "disabled" : ""}>+ ${escapeHtml(m)}</button>`
                  )
                  .join("")}
              </div>`
            : ""
        }
      </article>`;
    })
    .join("");
}

function openBatchUploadModal(opts = {}) {
  const kind = opts.kind === "retag" ? "retag" : "upload";
  if (kind === "upload" && !state.vault?.features?.allowImageUpload) {
    showToast("桌面端已关闭手机端图片上传权限");
    return;
  }
  const defaultMode =
    opts.mode ||
    (state.galleryCategory === "stickers"
      ? "stickers"
      : state.galleryCategory === "all"
        ? "auto"
        : state.galleryCategory);
  resetBatchUploadState(kind, defaultMode);
  const modeSelect = document.getElementById("batchUploadMode");
  populateCategorySelect(modeSelect, defaultMode, { includeAuto: true });
  document.getElementById("batchUploadError").hidden = true;
  document.getElementById("batchFileInput").value = "";
  renderBatchUploadModal();
  openModal("batchUploadModal");
}

function closeBatchUploadModal() {
  if (state.batchUpload.committing) {
    showToast("正在入库中，请稍等片刻…");
    return;
  }
  resetBatchUploadState();
  closeModal("batchUploadModal");
}

async function addFilesToBatchUpload(files) {
  const list = Array.from(files || []).filter(isImageFile);
  if (list.length === 0) {
    showToast("请选择图片文件");
    return;
  }
  const batch = state.batchUpload;
  const maxTotal = 24;
  const remaining = maxTotal - batch.items.length;
  if (remaining <= 0) {
    showToast(`单次批量最多处理 ${maxTotal} 张图片`);
    return;
  }
  const picked = list.slice(0, remaining);
  if (list.length > remaining) {
    showToast(`单次批量上限 ${maxTotal} 张，已选取前 ${remaining} 张`);
  }

  const fixedCategory = batch.mode === "auto" ? "wardrobe" : batch.mode;
  batch.statusText = `正在生成 ${picked.length} 张预览图…`;
  batch.warning = "";
  renderBatchUploadModal();

  const added = [];
  for (const file of picked) {
    if (file.size > 15 * 1024 * 1024) {
      showToast(`已跳过超大图片：${file.name}`);
      continue;
    }
    try {
      const classifyDataUrl = await createClassifyPreviewDataUrl(file, 384);
      const item = {
        clientId: uid("bitem"),
        file,
        filename: file.name || "image.png",
        previewUrl: URL.createObjectURL(file),
        classifyDataUrl,
        selected: true,
        category: fixedCategory,
        moods: [],
        tags: [],
        summary: ""
      };
      batch.items.push(item);
      added.push(item);
    } catch {
      showToast(`无法读取图片：${file.name}`);
    }
  }
  batch.statusText = "";
  renderBatchUploadModal();
  if (added.length > 0) {
    await runBatchAiClassification(added);
  }
}

async function openAiRetagUnclassifiedStickers() {
  const allAssets = state.vault?.assets || [];
  const untagged = allAssets
    .filter((a) => !a.archived && resolveAssetCategory(a) === "stickers" && getAssetMoodTags(a).length === 0)
    .slice(0, 18);
  if (untagged.length === 0) {
    showToast("所有表情包都已经标注过情绪啦~");
    return;
  }
  openBatchUploadModal({ kind: "retag", mode: "stickers" });
  const batch = state.batchUpload;
  batch.statusText = `正在加载 ${untagged.length} 张表情包预览…`;
  renderBatchUploadModal();

  const loaded = [];
  for (const asset of untagged) {
    try {
      const res = await fetch(thumbUrl(asset), { cache: "no-store" });
      if (!res.ok) continue;
      const blob = await res.blob();
      const classifyDataUrl = await createClassifyPreviewDataUrl(blob, 384);
      const item = {
        clientId: asset.id,
        assetId: asset.id,
        personaId: asset.personaId,
        filename: asset.filename,
        previewUrl: thumbUrl(asset),
        classifyDataUrl,
        selected: true,
        category: "stickers",
        moods: [],
        tags: [],
        summary: asset.summary || ""
      };
      batch.items.push(item);
      loaded.push(item);
    } catch {
      // skip unreadable item
    }
  }
  batch.statusText = "";
  renderBatchUploadModal();
  if (loaded.length > 0) {
    await runBatchAiClassification(loaded);
  }
}

async function runBatchAiClassification(targetItems) {
  const batch = state.batchUpload;
  const items = Array.isArray(targetItems) && targetItems.length > 0 ? targetItems : batch.items;
  if (items.length === 0 || batch.classifying) return;

  batch.classifying = true;
  batch.warning = "";
  document.getElementById("batchUploadError").hidden = true;
  const classifyMode = batch.mode === "stickers" ? "stickers" : "auto";
  const forceFixedCategory = batch.mode !== "auto" && batch.mode !== "stickers" ? batch.mode : "";

  let processed = 0;
  let usedLlmName = "";
  try {
    for (let start = 0; start < items.length; start += CLASSIFY_BATCH_SIZE) {
      const slice = items.slice(start, start + CLASSIFY_BATCH_SIZE);
      batch.statusText = `AI 正在识别分类（${processed + 1}–${processed + slice.length} / ${items.length}）…`;
      renderBatchUploadModal();

      const res = await api("/api/assets/classify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          personaId: state.activePersonaId,
          mode: classifyMode,
          ...(state.endpointChoice ? { endpointId: state.endpointChoice } : {}),
          items: slice.map((it) => ({
            clientId: it.clientId,
            filename: it.filename,
            dataUrl: it.classifyDataUrl
          }))
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        batch.warning = data.error || "AI 自动分类请求失败，请手动标注";
        break;
      }
      if (data.source === "llm" && data.endpointName) {
        usedLlmName = data.endpointName;
      } else if (data.warning) {
        batch.warning = data.warning;
      }
      const byId = new Map((data.items || []).map((r) => [r.clientId, r]));
      for (const it of slice) {
        const result = byId.get(it.clientId);
        if (!result) continue;
        it.category = forceFixedCategory || result.category || it.category;
        it.moods = Array.isArray(result.moods) ? result.moods : [];
        it.tags = Array.isArray(result.tags) ? result.tags : [];
        if (result.summary) it.summary = result.summary;
      }
      processed += slice.length;
    }
    batch.statusText = usedLlmName
      ? `已完成识别（${usedLlmName}），点击胶囊可微调情绪词或大类`
      : "";
  } catch (err) {
    if (err instanceof AuthRequiredError) return;
    batch.warning = `自动分类中断：${err?.message || err}`;
    batch.statusText = "";
  } finally {
    batch.classifying = false;
    renderBatchUploadModal();
  }
}

async function commitBatchUpload() {
  const batch = state.batchUpload;
  const selected = batch.items.filter((i) => i.selected);
  if (selected.length === 0 || batch.committing) return;

  batch.committing = true;
  document.getElementById("batchUploadError").hidden = true;
  renderBatchUploadModal();

  let doneCount = 0;
  let dedupCount = 0;
  let failCount = 0;
  const discoveredMoods = new Set();

  const worker = async (item) => {
    const isSticker = item.category === "stickers";
    const finalTags = isSticker
      ? Array.from(new Set(["sticker", ...(item.moods || []), ...(item.tags || [])])).slice(0, 16)
      : Array.from(new Set(item.tags || [])).slice(0, 16);
    if (isSticker) {
      for (const m of item.moods || []) {
        if (m && !STICKER_TAG_RE.test(m)) discoveredMoods.add(m);
      }
    }
    const summaryVal =
      (item.summary || "").trim() ||
      (isSticker && (item.moods || []).length > 0 ? item.moods.join(" / ") : "");

    if (batch.kind === "retag" && item.assetId) {
      const res = await api(
        `/api/assets/${encodeURIComponent(item.assetId)}?personaId=${encodeURIComponent(item.personaId || state.activePersonaId)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            category: "stickers",
            summary: summaryVal,
            tags: finalTags
          })
        }
      );
      if (!res.ok) throw new Error("更新失败");
      return;
    }

    const thumb = await generateThumbBlob(item.file, 360).catch(() => null);
    const form = new FormData();
    form.append("file", item.file, item.filename || "image.png");
    if (thumb) form.append("thumb", thumb, "thumb.webp");
    form.append("personaId", state.activePersonaId);
    form.append("category", item.category || "wardrobe");
    form.append("summary", summaryVal);
    form.append("tags", finalTags.join(", "));
    form.append("filename", item.filename || item.file.name);
    const res = await api("/api/assets", { method: "POST", body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "上传失败");
    if (data.deduped) dedupCount += 1;
  };

  try {
    let cursor = 0;
    const concurrency = Math.min(3, selected.length);
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (true) {
          const idx = cursor;
          cursor += 1;
          if (idx >= selected.length) return;
          try {
            await worker(selected[idx]);
          } catch (err) {
            if (err instanceof AuthRequiredError) throw err;
            failCount += 1;
          }
          doneCount += 1;
          batch.statusText = `${batch.kind === "retag" ? "正在保存标注" : "正在入库"}（${doneCount} / ${selected.length}）…`;
          renderBatchUploadModal();
        }
      })
    );

    // Sync any newly added sticker moods into persona galleryConfig
    if (discoveredMoods.size > 0) {
      const current = getGalleryConfig();
      const missing = Array.from(discoveredMoods).filter((m) => !current.stickerMoods.includes(m));
      if (missing.length > 0) {
        await persistGalleryConfig({
          stickerMoods: [...current.stickerMoods, ...missing].slice(0, 40)
        }).catch(() => undefined);
      }
    }

    const wasRetag = batch.kind === "retag";
    const allStickers = selected.every((i) => i.category === "stickers");
    batch.committing = false;
    closeBatchUploadModal();
    if (allStickers) state.galleryCategory = "stickers";
    await refreshVault();
    const okCount = selected.length - failCount;
    showToast(
      wasRetag
        ? `已更新 ${okCount} 张表情包的情绪标注${failCount ? `（${failCount} 张失败）` : ""}`
        : `成功入库 ${okCount} 张${dedupCount ? `（含 ${dedupCount} 张自动去重复用）` : ""}${failCount ? `，${failCount} 张失败` : ""}`
    );
  } catch (err) {
    batch.committing = false;
    renderBatchUploadModal();
    if (!(err instanceof AuthRequiredError)) {
      const errEl = document.getElementById("batchUploadError");
      errEl.textContent = err?.message || "批量入库失败";
      errEl.hidden = false;
    }
  }
}

function openUploadModal(opts = {}) {
  if (!state.vault?.features?.allowImageUpload) {
    showToast("桌面端已关闭手机端图片上传权限");
    return;
  }
  state.uploadDraft = { file: null, previewUrl: "", thumbBlob: null };
  document.getElementById("uploadFileInput").value = "";
  document.getElementById("uploadFilename").value = "";
  document.getElementById("uploadSummary").value = "";
  document.getElementById("uploadTags").value = "";
  const defaultCategory =
    opts && opts.asSticker
      ? "stickers"
      : opts && opts.category
        ? opts.category
        : state.galleryCategory !== "all"
          ? state.galleryCategory
          : "wardrobe";
  const catSelect = document.getElementById("uploadCategory");
  populateCategorySelect(catSelect, defaultCategory);
  const stickerBox = document.getElementById("uploadAsSticker");
  const moodWrap = document.getElementById("uploadStickerMoodWrap");
  const moodInput = document.getElementById("uploadStickerMood");
  const asSticker = defaultCategory === "stickers";
  if (stickerBox) stickerBox.checked = asSticker;
  if (moodWrap) moodWrap.hidden = !asSticker;
  if (moodInput) moodInput.value = "";
  document.getElementById("uploadFileMeta").textContent = "尚未选择（最大 15MB）";
  document.getElementById("uploadPreviewWrap").hidden = true;
  document.getElementById("uploadError").hidden = true;
  openModal("uploadAssetModal");
}

function closeUploadModal() {
  if (state.uploadDraft.previewUrl) URL.revokeObjectURL(state.uploadDraft.previewUrl);
  state.uploadDraft = { file: null, previewUrl: "", thumbBlob: null };
  closeModal("uploadAssetModal");
}

async function handleUploadFile(file) {
  const errorEl = document.getElementById("uploadError");
  errorEl.hidden = true;
  if (!file) return;
  if (!isImageFile(file)) {
    errorEl.textContent = "请选择图片文件";
    errorEl.hidden = false;
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    errorEl.textContent = "图片超过 15MB 上限";
    errorEl.hidden = false;
    return;
  }
  if (state.uploadDraft.previewUrl) URL.revokeObjectURL(state.uploadDraft.previewUrl);
  const draft = { file, previewUrl: URL.createObjectURL(file), thumbBlob: null };
  state.uploadDraft = draft;
  document.getElementById("uploadPreview").src = draft.previewUrl;
  document.getElementById("uploadPreviewWrap").hidden = false;
  document.getElementById("uploadFilename").value = file.name;
  document.getElementById("uploadFileMeta").textContent = `${file.name} · ${formatBytes(file.size)}`;
  try {
    const thumb = await generateThumbBlob(file, 360);
    if (state.uploadDraft === draft) draft.thumbBlob = thumb;
  } catch {
    if (state.uploadDraft === draft) draft.thumbBlob = null;
  }
}

// ---------------------------------------------------------------------------
// Lightbox
// ---------------------------------------------------------------------------

function renderLightboxActions(asset) {
  const el = document.getElementById("lightboxActions");
  const avatarPending = hasPendingApproval("asset.set_avatar", asset.id);
  const archivePending = hasPendingApproval("asset.archive", asset.id);
  const isAvatar = state.vault?.persona?.avatarAssetId === asset.id;
  const isWearing = state.vault?.outfit?.outfitAssetId === asset.id;
  const isSticker = isStickerAssetClient(asset);
  el.innerHTML = `
    ${
      !asset.archived && !isSticker
        ? isWearing
          ? `<button type="button" class="lb-tool is-wearing" data-lb-action="clear-outfit">${svgIcon("check")}<span>穿着中 · 卸下</span></button>`
          : `<button type="button" class="lb-tool is-outfit-cta" data-lb-action="wear-outfit">${svgIcon("hanger")}<span>换上这套</span></button>`
        : ""
    }
    <button type="button" class="lb-tool" data-lb-action="download">${svgIcon("download")}<span>下载原图</span></button>
    <button type="button" class="lb-tool" data-lb-action="set-wallpaper">${svgIcon("image")}<span>设为壁纸</span></button>
    <button type="button" class="lb-tool" data-lb-action="edit">${svgIcon("edit")}<span>编辑</span></button>
    ${
      isAvatar
        ? `<span class="lb-tool is-current">${svgIcon("check")}<span>当前头像</span></span>`
        : avatarPending
          ? `<span class="lb-tool is-pending">${svgIcon("clock")}<span>头像待确认</span></span>`
          : `<button type="button" class="lb-tool" data-lb-action="set-avatar">${svgIcon("user")}<span>设头像</span></button>`
    }
    ${
      asset.archived
        ? `<span class="lb-tool is-muted">${svgIcon("archive")}<span>已归档</span></span>`
        : archivePending
          ? `<span class="lb-tool is-pending">${svgIcon("clock")}<span>归档待确认</span></span>`
          : `<button type="button" class="lb-tool danger" data-lb-action="archive">${svgIcon("archive")}<span>申请归档</span></button>`
    }
  `;
}

function lightboxSequence() {
  const visible = visibleGalleryAssets();
  if (visible.some((a) => a.id === state.lightboxAssetId)) return visible;
  const all = state.vault?.assets || [];
  if (all.some((a) => a.id === state.lightboxAssetId)) return all;
  return visible;
}

function renderLightboxContent(asset, opts = {}) {
  document.getElementById("lightboxTitle").textContent = asset.filename;
  const img = document.getElementById("lightboxImg");
  const nextSrc = blobUrl(asset);
  if (img.getAttribute("src") !== nextSrc) img.src = nextSrc;
  img.alt = asset.filename;
  if (opts.animate) {
    img.classList.remove("is-entering");
    void img.offsetWidth;
    img.classList.add("is-entering");
  }
  document.getElementById("lightboxSummary").textContent = asset.summary || "暂无摘要";
  document.getElementById("lightboxTags").innerHTML = (asset.tags || [])
    .map((t) => `<span class="tag-pill">#${escapeHtml(t)}</span>`)
    .join("");
  document.getElementById("lightboxMeta").textContent =
    `${formatBytes(asset.size)} · ${formatDate(asset.createdAt)} · ${asset.archived ? "已归档 · " : ""}SHA256 ${asset.sha256.slice(0, 12)}…`;
  document.getElementById("lightboxEditForm").hidden = true;
  renderLightboxActions(asset);

  const sequence = lightboxSequence();
  const index = sequence.findIndex((a) => a.id === asset.id);
  const counter = document.getElementById("lightboxCounter");
  if (counter) {
    counter.textContent =
      index >= 0 && sequence.length > 1
        ? `${String(index + 1).padStart(2, "0")} / ${String(sequence.length).padStart(2, "0")}`
        : "";
  }
  const prevBtn = document.getElementById("btnLightboxPrev");
  const nextBtn = document.getElementById("btnLightboxNext");
  if (prevBtn) prevBtn.disabled = sequence.length <= 1 || index < 0;
  if (nextBtn) nextBtn.disabled = sequence.length <= 1 || index < 0;
}

function openLightbox(asset) {
  const modal = document.getElementById("lightboxModal");
  const alreadyOpen = !modal.hidden && modal.classList.contains("is-open");
  state.lightboxAssetId = asset.id;
  renderLightboxContent(asset, { animate: !alreadyOpen });
  if (!alreadyOpen) openModal("lightboxModal");
}

function navigateLightbox(delta) {
  const modal = document.getElementById("lightboxModal");
  if (modal.hidden || !state.lightboxAssetId) return;
  const sequence = lightboxSequence();
  if (sequence.length <= 1) return;
  const index = sequence.findIndex((a) => a.id === state.lightboxAssetId);
  if (index < 0) return;
  const nextIndex = (index + delta + sequence.length) % sequence.length;
  const asset = sequence[nextIndex];
  if (!asset) return;
  state.lightboxAssetId = asset.id;
  renderLightboxContent(asset, { animate: true });
}

function closeLightbox() {
  closeModal("lightboxModal");
  document.getElementById("lightboxEditForm").hidden = true;
  state.lightboxAssetId = null;
  setTimeout(() => {
    if (state.lightboxAssetId) return;
    const img = document.getElementById("lightboxImg");
    if (img) img.removeAttribute("src");
  }, 430);
}

async function downloadLightboxAsset() {
  const asset = state.lightboxAssetId ? findAsset(state.lightboxAssetId) : null;
  if (!asset) return;
  try {
    const res = await fetch(blobUrl(asset), { cache: "no-store" });
    if (!res.ok) {
      showToast("下载原图失败");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = asset.filename || "cloudsoul-image";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (err) {
    showToast(`下载原图失败：${err && err.message ? err.message : err}`);
  }
}

// ---------------------------------------------------------------------------
// Approval modal + persona edit modal
// ---------------------------------------------------------------------------

function openApprovalModal(draft) {
  state.approvalDraft = { ...draft, personaId: state.activePersonaId, targetBaseVersion: state.vault?.persona?.version };
  document.getElementById("approvalTitle").textContent = draft.title || ACTION_LABELS[draft.action] || "申请桌面端确认";
  document.getElementById("approvalPrompt").textContent = draft.prompt || "";
  document.getElementById("approvalReason").value = "";
  document.getElementById("approvalError").hidden = true;
  openModal("approvalModal");
}

function closeApprovalModal() {
  state.approvalDraft = null;
  closeModal("approvalModal");
}

function openPersonaEditModal() {
  const p = state.vault?.persona;
  if (!p) return;
  state.personaEditBase = { id: p.id, version: p.version };
  document.getElementById("peDisplayName").value = p.displayName || "";
  document.getElementById("peDescription").value = p.description || "";
  document.getElementById("peRelLabel").value = p.relationship?.relationshipLabel || "";
  document.getElementById("peIntimacy").value = String(p.relationship ? p.relationship.intimacy ?? 50 : 50);
  document.getElementById("peMood").value = p.relationship?.mood || "";
  document.getElementById("peImpression").value = p.relationship?.impression || "";
  document.getElementById("peTags").value = (p.tags || []).join(", ");
  document.getElementById("peReason").value = "";
  document.getElementById("personaEditError").hidden = true;
  openModal("personaEditModal");
}

function closePersonaEditModal() {
  closeModal("personaEditModal");
}

// ---------------------------------------------------------------------------
// Status tab rendering
// ---------------------------------------------------------------------------

function renderHealthDetails() {
  const data = state.health;
  if (!data) return;

  const pill = document.getElementById("healthPill");
  const text = document.getElementById("healthText");
  pill.classList.toggle("ok", Boolean(data.r2Bound));
  text.textContent = data.r2Bound ? "云端在线" : "Worker 在线";
  pill.title = data.r2Bound ? "R2 金库已绑定 · 云端在线" : "Worker 在线 · R2 尚未绑定";
  pill.setAttribute("aria-label", text.textContent);
  const syncOrb = document.getElementById("syncOrb");
  if (syncOrb) {
    syncOrb.classList.toggle("offline", !data.r2Bound);
    syncOrb.title = data.r2Bound ? "R2 云端已同步" : "R2 尚未绑定";
  }
  const vaultPill = document.getElementById("vaultSyncPill");
  const vaultText = document.getElementById("vaultSyncText");
  if (vaultPill && vaultText) {
    vaultPill.classList.toggle("is-warn", !data.r2Bound);
    vaultText.textContent = data.r2Bound ? "R2 加密热更新" : "Worker 在线";
  }
  document.getElementById("navDeviceTag").textContent = data.deviceId || "mobile-pwa";
  document.getElementById("authWarnBanner").hidden = Boolean(data.authEnabled);
  document.getElementById("btnLogout").hidden = !(data.authEnabled && data.authenticated);

  const sourceLabel =
    data.configSource === "r2"
      ? "R2 热更新（AES-256-GCM 加密配置）"
      : ".dev.vars / Worker 环境变量（兼容回退）";
  document.getElementById("healthDetails").innerHTML = [
    ["服务版本", data.version],
    ["运行配置来源", sourceLabel],
    [
      "云端配置更新时间",
      data.configUpdatedAt ? `${formatDate(data.configUpdatedAt)} · ${data.configUpdatedByDevice || "-"}` : "-"
    ],
    ["密码门锁", data.authEnabled ? (data.authenticated ? "已解锁" : "已上锁") : "未设置（本地预览）"],
    ["R2 金库绑定", data.r2Bound ? "已绑定" : "未绑定"],
    ["兼容 LLM 接口", data.llmConfigured ? "已就绪" : "未配置"],
    ["Bucket 前缀", data.vaultPrefix],
    ["设备标识", data.deviceId]
  ]
    .map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`)
    .join("");

  const err = document.getElementById("configErrorBox");
  if (data.configError) {
    err.textContent = `云端配置读取失败，已回退到环境变量：${data.configError}`;
    err.hidden = false;
  } else {
    err.hidden = true;
  }
}

function renderEndpoints() {
  const list = document.getElementById("endpointList");
  const endpoints = endpointList();
  const summary = document.getElementById("endpointSummary");
  if (summary) {
    const enabledCount = endpoints.filter((e) => e.enabled).length;
    summary.textContent = endpoints.length
      ? `已配置 ${endpoints.length} 个模型端点 · ${enabledCount} 个可用${
          enabledCount > 1 ? " · 自动容错" : ""
        }`
      : "尚未配置模型端点";
  }
  if (endpoints.length === 0) {
    list.innerHTML = `<p class="form-hint">尚未配置模型端点。</p>`;
    return;
  }
  const summaryEndpointId = state.vault?.summaryEndpointId || state.health?.summaryEndpointId || "";
  list.innerHTML = endpoints
    .map(
      (e) => `<div class="endpoint-item ${e.enabled ? "" : "disabled"}">
        <div class="endpoint-main">
          <strong>${escapeHtml(e.name)}</strong>
          <span class="endpoint-model">${escapeHtml(e.model || "未设置模型")}</span>
        </div>
        <div class="endpoint-flags">
          ${e.isPrimary ? `<span class="pill primary-pill">主</span>` : `<span class="pill">备</span>`}
          ${summaryEndpointId && e.id === summaryEndpointId ? `<span class="pill">摘要</span>` : ""}
          ${e.enabled ? "" : `<span class="pill disabled-pill">停用</span>`}
        </div>
      </div>`
    )
    .join("");
}

function renderPersonaSelector() {
  const row = document.getElementById("personaSwitchRow");
  const select = document.getElementById("personaSelect");
  if (state.personas.length <= 1) {
    row.hidden = true;
    return;
  }
  row.hidden = false;
  select.innerHTML = state.personas
    .map(
      (p) =>
        `<option value="${escapeHtml(p.id)}" ${p.id === state.activePersonaId ? "selected" : ""}>${escapeHtml(p.displayName || p.name)}</option>`
    )
    .join("");
}

function renderPersonaDetails() {
  const p = state.vault?.persona;
  const details = document.getElementById("personaDetails");
  const updateBtn = document.getElementById("btnRequestPersonaUpdate");
  const deleteBtn = document.getElementById("btnRequestPersonaDelete");
  if (!p) {
    details.innerHTML = `<div><dt>状态</dt><dd>${state.personas.length ? "等待加载..." : "尚未加载人设"}</dd></div>`;
    updateBtn.disabled = true;
    deleteBtn.disabled = true;
    return;
  }
  updateBtn.disabled = false;
  deleteBtn.disabled = false;
  const rel = p.relationship;
  const counts = state.vault.counts;
  details.innerHTML = [
    ["当前人设", `${p.displayName || p.name} (${p.id} v${p.version})`],
    ["简介", p.description || "-"],
    ["关系定位", rel ? `${rel.relationshipLabel} · 亲密度 ${rel.intimacy}/100` : "-"],
    ["当前心境", rel?.mood || "-"],
    ["对你的印象", rel?.impression || "-"],
    ["人设标签", (p.tags || []).join(" · ") || "-"],
    [
      "记忆统计",
      `共 ${counts.memories}（核心 ${counts.core} / 主题 ${counts.topic} / 手记 ${counts.journal}）${counts.archivedMemories ? ` · 已归档 ${counts.archivedMemories}` : ""}`
    ],
    [
      "资源统计",
      `${counts.assets} 项${counts.archivedAssets ? ` · 已归档 ${counts.archivedAssets}` : ""} · ${counts.eventFiles} 个事件分片`
    ]
  ]
    .map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`)
    .join("");
}

function renderApprovals() {
  const list = document.getElementById("approvalList");
  const approvals = state.vault?.approvals || [];
  const pendingCount = approvals.filter((a) => a.status === "pending").length;
  const countEl = document.getElementById("approvalCount");
  if (countEl) {
    countEl.textContent = pendingCount > 0 ? `${pendingCount} 项待确认` : `${approvals.length} 项记录`;
  }
  document.querySelectorAll(".nav-approval-dot").forEach((dot) => {
    dot.hidden = pendingCount === 0;
  });
  document.querySelectorAll('.nav-btn[data-tab="status"]').forEach((btn) => {
    btn.setAttribute(
      "aria-label",
      pendingCount > 0 ? `我的，${pendingCount} 项待桌面端确认` : "我的"
    );
  });
  if (approvals.length === 0) {
    list.innerHTML = `<div class="approval-empty">${svgIcon("check")}<span>还没有待确认申请。归档、头像与人设变更申请会出现在这里，并等待电脑端确认。</span></div>`;
    return;
  }
  const iconByAction = {
    "memory.archive": "archive",
    "asset.archive": "archive",
    "asset.set_avatar": "user",
    "persona.update": "edit",
    "persona.delete": "trash"
  };
  list.innerHTML = approvals
    .map(
      (a) => `<div class="approval-item status-${escapeHtml(a.status)}">
        <div class="approval-head">
          <strong>${svgIcon(iconByAction[a.action] || "info")}<span>${escapeHtml(ACTION_LABELS[a.action] || a.action)}</span></strong>
          <span class="badge approval-status status-${escapeHtml(a.status)}">${escapeHtml(APPROVAL_STATUS[a.status] || a.status)}</span>
        </div>
        <p class="approval-target">${escapeHtml(a.targetTitle || a.targetId)}</p>
        ${a.reason ? `<p class="approval-reason">备注：${escapeHtml(a.reason)}</p>` : ""}
        <div class="approval-meta">${escapeHtml(formatDate(a.requestedAt))} · ${escapeHtml(a.requestedByDevice || "")} · ${escapeHtml(a.id)}</div>
        ${a.resolutionNote ? `<p class="approval-note">桌面端：${escapeHtml(a.resolutionNote)}</p>` : ""}
        ${a.status === "pending" ? `<button type="button" class="btn-secondary btn-xs" data-approval-cancel="${escapeHtml(a.id)}">撤回申请</button>` : ""}
      </div>`
    )
    .join("");
}

function renderStatus() {
  renderHealthDetails();
  renderEndpoints();
  renderPersonaDetails();
  renderApprovals();
  renderDailyStatusCard();
  const autoToggle = document.getElementById("chkAutoHandoffNewChat");
  if (autoToggle) autoToggle.checked = state.autoHandoffNewChat === true;
  syncVoiceUiControls();
}

// ---------------------------------------------------------------------------
// Header / tabs
// ---------------------------------------------------------------------------

function currentTabId() {
  return document.querySelector(".nav-btn.active")?.dataset.tab || "chat";
}

function switchTab(tabId, direct = false) {
  const wasSameChatTab = state.currentTab === "chat" && tabId === "chat";
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabId);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabId}`);
  });
  state.currentTab = tabId;
  closeBubbleActionMenu();
  if (!direct && wasSameChatTab && state.chatMode !== "hub") {
    enterSocialHub();
    return;
  }
  updateTopBarForMode();
  updateTabIndicator();
  if (tabId !== "chat") {
    closeSessionMenu();
    closeStickerTray();
    if (state.activePersonaId && (!state.vault || state.vault.persona?.id !== state.activePersonaId)) {
      ensureActiveVaultLoaded().catch(() => undefined);
    }
  }
  requestAnimationFrame(() => {
    updateMemorySegmentIndicator();
    if (tabId === "chat" && state.chatMode !== "hub") scrollFeedToBottom();
  });
}

const AVATAR_MEDIA_CACHE_NAME = "cloud-soul-media-v1";
const avatarObjectUrlMap = new Map();
const avatarInflightMap = new Map();
const avatarSrcByPersona = new Map();

function rememberPersonaAvatarSrc(personaId, rawUrl) {
  if (!personaId || !rawUrl) return;
  avatarSrcByPersona.set(personaId, rawUrl);
}

function resolveInstantMediaSrc(rawUrl) {
  if (!rawUrl) return "";
  const cached = avatarObjectUrlMap.get(rawUrl);
  if (cached) return cached;
  primeAvatarUrl(rawUrl);
  return rawUrl;
}

function primeAvatarUrl(rawUrl) {
  if (!rawUrl || avatarObjectUrlMap.has(rawUrl) || avatarInflightMap.has(rawUrl)) {
    return avatarInflightMap.get(rawUrl) || Promise.resolve(avatarObjectUrlMap.get(rawUrl) || "");
  }
  const task = (async () => {
    try {
      const res = await fetch(rawUrl, { credentials: "same-origin" });
      if (!res.ok) return "";
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (!ct.startsWith("image/")) return "";
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      // Pre-decode offscreen so subsequent DOM mounts paint instantaneously without flash
      try {
        const probe = new Image();
        probe.src = objUrl;
        if (typeof probe.decode === "function") await probe.decode();
      } catch {
        // decode may fail on unsupported formats; blob URL is still valid
      }
      avatarObjectUrlMap.set(rawUrl, objUrl);
      // Upgrade any currently mounted images sharing this raw source in place (no innerHTML wipe)
      document.querySelectorAll("img[data-raw-src]").forEach((img) => {
        if (img.dataset.rawSrc === rawUrl && img.src !== objUrl) {
          img.src = objUrl;
        }
      });
      return objUrl;
    } catch {
      return "";
    } finally {
      avatarInflightMap.delete(rawUrl);
    }
  })();
  avatarInflightMap.set(rawUrl, task);
  return task;
}

function warmAllKnownAvatars() {
  const urls = new Set();
  const activeAsset = activeDisplayAvatarAsset();
  if (activeAsset && state.vault?.persona?.id) {
    const raw = thumbUrl(activeAsset);
    if (raw) {
      rememberPersonaAvatarSrc(state.vault.persona.id, raw);
      urls.add(raw);
    }
  }
  for (const f of state.socialHub?.friends || []) {
    if (f?.id && f.avatarSha256 && ASSET_SHA256_RE.test(f.avatarSha256)) {
      const raw = thumbUrl({ personaId: f.id, sha256: f.avatarSha256 });
      if (raw) {
        rememberPersonaAvatarSrc(f.id, raw);
        urls.add(raw);
      }
    }
  }
  for (const g of state.socialHub?.groups || []) {
    if (g?.avatarSha256) {
      const raw = groupAvatarUrl(g.avatarSha256);
      if (raw) urls.add(raw);
    }
  }
  if (state.activeGroup?.avatarSha256) {
    const raw = groupAvatarUrl(state.activeGroup.avatarSha256);
    if (raw) urls.add(raw);
  }
  for (const url of urls) primeAvatarUrl(url);
}

function clearAvatarMemoryCache() {
  for (const objUrl of avatarObjectUrlMap.values()) {
    try {
      URL.revokeObjectURL(objUrl);
    } catch {}
  }
  avatarObjectUrlMap.clear();
  avatarInflightMap.clear();
  avatarSrcByPersona.clear();
  if (typeof caches !== "undefined" && caches?.delete) {
    caches.delete(AVATAR_MEDIA_CACHE_NAME).catch(() => undefined);
  }
}

function renderAvatar(el, asset) {
  if (!el) return;
  if (asset) {
    const rawSrc = thumbUrl(asset);
    if (asset.personaId && rawSrc) rememberPersonaAvatarSrc(asset.personaId, rawSrc);
    const existingImg = el.querySelector("img");
    if (el.dataset.avatarKey === rawSrc && existingImg && existingImg.complete && existingImg.naturalWidth > 0) {
      return;
    }
    const displaySrc = resolveInstantMediaSrc(rawSrc);
    el.dataset.avatarKey = rawSrc;
    el.innerHTML = `<img src="${escapeHtml(displaySrc)}" data-raw-src="${escapeHtml(thumbUrl(asset))}" alt="avatar" decoding="async" />`;
  } else {
    if (el.dataset.avatarKey === "__fallback__" && el.querySelector(".avatar-fallback")) return;
    el.dataset.avatarKey = "__fallback__";
    el.innerHTML = svgIcon("sparkles", "avatar-fallback");
  }
}

function renderProfileHero() {
  const p = state.vault?.persona;
  const nameEl = document.getElementById("profileName");
  const versionEl = document.getElementById("profileVersion");
  const moodEl = document.getElementById("profileMood");
  const moodText = document.getElementById("profileMoodText");
  const impressionEl = document.getElementById("profileImpression");
  const stageEl = document.getElementById("bondStage");
  const valueEl = document.getElementById("intimacyValue");
  const fillEl = document.getElementById("intimacyFill");
  const trackEl = document.getElementById("intimacyTrack");
  const avatarEl = document.getElementById("profileAvatar");
  const switchRow = document.getElementById("personaSwitchRow");
  if (!nameEl) return;
  if (!p) {
    nameEl.textContent = "CloudSoul";
    if (versionEl) versionEl.hidden = true;
    if (moodEl) moodEl.hidden = true;
    if (impressionEl) {
      impressionEl.hidden = true;
      impressionEl.textContent = "";
    }
    if (stageEl) stageEl.textContent = "等待加载";
    if (valueEl) valueEl.textContent = "0 / 100";
    if (fillEl) fillEl.style.width = "0%";
    if (trackEl) trackEl.setAttribute("aria-valuenow", "0");
    if (switchRow) switchRow.hidden = true;
    renderAvatar(avatarEl, null);
    return;
  }
  const vault = state.vault;
  const rel = p.relationship || {};
  const displayName = p.displayName || p.name || "CloudSoul";
  nameEl.textContent = displayName;
  if (versionEl) {
    const version = Number(p.version);
    versionEl.textContent = `v${Number.isFinite(version) && version > 0 ? version : 1}`;
    versionEl.hidden = false;
  }
  const intimacy = Math.max(0, Math.min(100, Number(rel.intimacy) || 0));
  if (stageEl) stageEl.textContent = rel.relationshipLabel || "初识羁绊";
  if (valueEl) valueEl.textContent = `${intimacy} / 100`;
  if (fillEl) fillEl.style.width = `${intimacy}%`;
  if (trackEl) trackEl.setAttribute("aria-valuenow", String(intimacy));
  if (moodEl && moodText) {
    const mood = String(rel.mood || "").trim();
    moodEl.hidden = !mood;
    moodText.textContent = mood;
  }
  if (impressionEl) {
    const impression = String(rel.impression || "").trim();
    impressionEl.textContent = impression;
    impressionEl.hidden = !impression;
  }
  const avatarAsset = activeDisplayAvatarAsset();
  renderAvatar(avatarEl, avatarAsset);

  const outfitRow = document.getElementById("profileOutfitRow");
  if (outfitRow) {
    const outfit = vault.outfit;
    if (outfit && outfit.outfitAssetId) {
      const outfitAsset = findAsset(outfit.outfitAssetId);
      outfitRow.hidden = false;
      outfitRow.innerHTML = `
        <div class="profile-outfit-info">
          ${outfitAsset ? `<img class="profile-outfit-thumb" src="${escapeHtml(thumbUrl(outfitAsset))}" alt="${escapeHtml(outfit.label)}" />` : ""}
          <div class="profile-outfit-copy">
            <span class="profile-outfit-kicker">${svgIcon("hanger")}当前装扮</span>
            <strong>${escapeHtml(outfit.label)}</strong>
          </div>
        </div>
        <div class="profile-outfit-actions">
          <button type="button" class="btn-secondary btn-xs" id="btnApplyOutfitTheme">套用配色</button>
          <button type="button" class="btn-ghost btn-xs" id="btnClearOutfit">恢复默认</button>
        </div>
      `;
    } else {
      outfitRow.hidden = true;
      outfitRow.innerHTML = "";
    }
  }
}

function renderPersonaHeader() {
  const vault = state.vault;
  const bondPill = document.getElementById("bondPill");
  const bondText = document.getElementById("bondPillText");
  const sidebarBond = document.getElementById("sidebarBond");
  const sidebarBondText = document.getElementById("sidebarBondText");
  renderProfileHero();
  if (!vault?.persona) {
    bondPill.hidden = true;
    if (sidebarBond) sidebarBond.hidden = true;
    document.getElementById("brandName").textContent = "CloudSoul";
    return;
  }
  const p = vault.persona;
  const displayName = p.displayName || p.name;
  document.getElementById("brandName").textContent = displayName;

  const avatarAsset = activeDisplayAvatarAsset();
  renderAvatar(document.getElementById("brandAvatar"), avatarAsset);
  renderAvatar(document.getElementById("mobileAvatar"), avatarAsset);

  if (p.relationship) {
    const rel = p.relationship;
    const parts = [];
    if (rel.relationshipLabel) parts.push(rel.relationshipLabel);
    if (rel.intimacy !== undefined && rel.intimacy !== null) parts.push(String(rel.intimacy));
    if (bondText) bondText.textContent = parts.join(" · ") || "羁绊";
    else bondPill.textContent = parts.join(" · ") || "羁绊";
    bondPill.hidden = false;
    if (sidebarBond && sidebarBondText) {
      const sidebarParts = [rel.relationshipLabel || "心有灵犀"];
      if (rel.intimacy !== undefined && rel.intimacy !== null) sidebarParts.push(String(rel.intimacy));
      sidebarBondText.textContent = sidebarParts.join(" · ");
      sidebarBond.hidden = false;
    }
  } else {
    bondPill.hidden = true;
    if (sidebarBond) sidebarBond.hidden = true;
  }

  updateTopBarForMode();
}

function renderAll() {
  renderPersonaPermissions();
  renderPersonaHeader();
  renderPersonaSelector();
  renderChatAll();
  renderMemories();
  renderGallery();
  renderStatus();
  renderStickerTray();
  updateTopBarSubtitle();
  syncThemeStudioData();
}

// ---------------------------------------------------------------------------
// Data loading / refresh
// ---------------------------------------------------------------------------

async function refreshVault(opts = {}) {
  if (!state.activePersonaId) return false;
  const includeArchived = Boolean(opts.includeArchived || state.memoryShowArchived || state.galleryShowArchived);
  const query = `includeArchived=${includeArchived ? "1" : "0"}`;
  const loaded = await ensureActiveVaultLoaded({ force: true, includeArchived, query, refresh: true });
  if (loaded && state.lightboxAssetId && !document.getElementById("lightboxModal").hidden) {
    const asset = findAsset(state.lightboxAssetId);
    if (asset) openLightbox(asset);
    else closeLightbox();
  }
  return loaded;
}

async function ensureActiveVaultLoaded(opts = {}) {
  if (!state.activePersonaId) return false;
  const targetPersonaId = state.activePersonaId;
  const pending = state.vaultLoadPromise;
  const samePending = pending && state.vaultLoadPersonaId === targetPersonaId;
  const needArchived = Boolean(opts.includeArchived || state.memoryShowArchived || state.galleryShowArchived ||
    (samePending && state.vaultLoadArchived));
  if (
    !opts.force &&
    state.vault?.persona?.id === state.activePersonaId &&
    (!needArchived || state.vaultArchivedLoaded)
  ) {
    return true;
  }
  if (samePending && !opts.force && (!needArchived || state.vaultLoadArchived)) return pending;
  const generation = state.vaultGeneration = (state.vaultGeneration || 0) + 1;
  state.vaultLoadPersonaId = targetPersonaId;
  state.vaultLoadArchived = needArchived;
  const task = (async () => {
    const query = opts.includeArchived === needArchived && opts.query
      ? opts.query : `includeArchived=${needArchived ? "1" : "0"}`;
    const vaultRes = await api(
      `/api/vault?personaId=${encodeURIComponent(targetPersonaId)}&${query}`
    );
    if (!vaultRes.ok) return false;
    const vaultData = await vaultRes.json();
    if (!vaultData.vault) return false;
    if (state.activePersonaId !== targetPersonaId || state.vaultGeneration !== generation ||
        vaultData.vault.persona?.id !== targetPersonaId) return false;
    state.vault = vaultData.vault;
    state.vaultArchivedLoaded = needArchived;
    const initialize = state.sessionsPersonaId !== targetPersonaId;
    if (initialize) {
      state.pendingAttachments = [];
      loadSessions(targetPersonaId);
      hideChatStatus();
    }
    maybeSeedEmptySessionWithHandoff();
    if (typeof warmAllKnownAvatars === "function") warmAllKnownAvatars();
    renderAll();
    if (initialize || !opts.refresh) {
      syncSessionsFromCloud(targetPersonaId).catch(() => undefined);
      ensureDailyStatus().catch(() => undefined);
    }
    return true;
  })().catch(err => {
    if (!(err instanceof AuthRequiredError)) console.error(err);
    return false;
  }).finally(() => {
    if (state.vaultLoadPromise === task) state.vaultLoadPromise = null;
  });
  state.vaultLoadPromise = task;
  return task;
}

async function loadVaultData() {
  try {
    const lastRoom = !state.bootedRoom ? (storageGet("cs_last_room") || "") : "";
    const hubFirstBoot = !state.bootedRoom && (lastRoom === "hub" || lastRoom.startsWith("group:"));
    if (hubFirstBoot) {
      state.bootHubPromise = loadSocialHub({ silent: true });
    }
    const listRes = await api("/api/personas");
    if (!listRes.ok) {
      document.getElementById("pageSubtitle").textContent = "R2 尚未连接";
      return false;
    }
    const listData = await listRes.json();
    state.personas = listData.personas || [];

    if (state.personas.length === 0) {
      state.vault = null;
      state.vaultArchivedLoaded = false;
      state.sessions = [];
      state.activePersonaId = "";
      renderAll();
      document.getElementById("pageSubtitle").textContent =
        "当前 R2 Bucket 为空（本地模拟模式正常；用 dev:remote 可连真实云端）";
      return true;
    }

    const previousPersona = state.activePersonaId;
    if (!state.activePersonaId || !state.personas.some((p) => p.id === state.activePersonaId)) {
      state.activePersonaId = state.personas[0].id;
    }
    storageSet("cs_active_persona", state.activePersonaId);
    if (previousPersona !== state.activePersonaId) {
      state.vault = null;
      state.vaultArchivedLoaded = false;
      state.pendingAttachments = [];
      loadSessions(state.activePersonaId);
      hideChatStatus();
    }

    // First-screen optimization: when landing on Social Hub or Group Chat, skip eager full
    // Vault hydration on cold boot and hydrate on demand when entering DM / Journal / Gallery.
    if (hubFirstBoot) {
      state.bootedRoom = true;
      renderPersonaPermissions();
      renderPersonaSelector();
      await restoreInitialChatRoom();
      return true;
    }

    const loaded = await ensureActiveVaultLoaded({ force: true });
    if (!loaded) return false;
    if (!state.bootedRoom) {
      state.bootedRoom = true;
      restoreInitialChatRoom().catch(() => undefined);
    } else {
      loadSocialHub({ silent: true }).catch(() => undefined);
    }
    return true;
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) {
      console.error(err);
      document.getElementById("pageSubtitle").textContent = "加载金库失败";
    }
    return false;
  }
}

async function switchPersona(personaId) {
  if (!personaId || personaId === state.activePersonaId) return;
  if (state.streaming) {
    showToast("模型正在生成，请先停止");
    renderPersonaSelector();
    return;
  }
  state.vaultGeneration = (state.vaultGeneration || 0) + 1;
  state.vault = null;
  state.vaultArchivedLoaded = false;
  state.vaultLoadPromise = null;
  state.activePersonaId = personaId;
  storageSet("cs_active_persona", personaId);
  state.endpointChoice = "";
  state.pendingAttachments = [];
  hideChatStatus();
  await loadVaultData();
}

async function checkHealthAndBoot() {
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    const data = await res.json();
    state.health = data;
    renderHealthDetails();
    renderEndpoints();
    renderEndpointSelector();

    if (data.authEnabled && !data.authenticated) {
      showLogin();
      return false;
    }
    closeModal("loginModal");
    const ok = await loadVaultData();
    if (ok) {
      loadPushStatus().catch(() => undefined);
      applyPendingPushDeepLink().catch(() => undefined);
    }
    return ok;
  } catch (err) {
    document.getElementById("healthText").textContent = "连接失败";
    document.getElementById("healthDetails").innerHTML = `<div><dt>错误</dt><dd>${escapeHtml(String(err))}</dd></div>`;
    return false;
  }
}

// ---------------------------------------------------------------------------
// Environment info + Service Worker
// ---------------------------------------------------------------------------

async function registerServiceWorker() {
  const el = document.getElementById("swStatus");
  if (!("serviceWorker" in navigator)) {
    el.textContent = "浏览器不支持";
    return;
  }
  try {
    const reg = await navigator.serviceWorker.register("/sw.js");
    el.textContent = reg.active ? "已激活" : "已注册";
  } catch (err) {
    el.textContent = `注册失败: ${err.message}`;
  }
}

function updateEnvironmentInfo() {
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  document.getElementById("displayMode").textContent = standalone ? "独立 App (Standalone)" : "浏览器标签页";

  const updateSize = () => {
    document.getElementById("viewportSize").textContent = `${window.innerWidth} × ${window.innerHeight}`;
  };
  updateSize();
  window.addEventListener("resize", updateSize);

  const isAppleTouch =
    /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (isAppleTouch && !standalone) {
    document.getElementById("iosInstallTip").hidden = false;
  }
}

// ---------------------------------------------------------------------------
// Composer helpers
// ---------------------------------------------------------------------------

function autoResizeChatInput() {
  const input = document.getElementById("chatInput");
  const form = document.getElementById("chatForm");
  if (!input) return;
  input.style.height = "40px";
  const nextHeight = input.value ? Math.max(40, Math.min(140, input.scrollHeight)) : 40;
  input.style.height = `${nextHeight}px`;
  if (form) form.classList.toggle("is-multiline", nextHeight > 46);
}

function prefersReducedMotion() {
  return (
    document.documentElement.classList.contains("reduced-motion") ||
    (typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  );
}

function setupViewportTracking() {
  const root = document.documentElement;
  const vv = window.visualViewport;
  let baselineHeight = Math.max(window.innerHeight, vv ? vv.height : 0);

  // Native iOS app feel: disable pinch-to-zoom and accidental double-tap zoom
  const blockZoom = (event) => {
    event.preventDefault();
  };
  document.addEventListener("gesturestart", blockZoom, { passive: false });
  document.addEventListener("gesturechange", blockZoom, { passive: false });
  document.addEventListener("gestureend", blockZoom, { passive: false });
  document.addEventListener(
    "touchmove",
    (event) => {
      if (event.touches && event.touches.length > 1) {
        event.preventDefault();
      }
    },
    { passive: false }
  );

  const sync = () => {
    const height = vv ? vv.height : window.innerHeight;
    const top = vv ? vv.offsetTop || 0 : 0;
    const keyboardOpen = vv
      ? Math.max(baselineHeight, window.innerHeight) - vv.height > 120
      : false;
    if (keyboardOpen) {
      root.style.setProperty("--app-height", `${Math.round(height)}px`);
      root.style.setProperty("--vv-top", `${Math.round(top)}px`);
    } else {
      root.style.removeProperty("--app-height");
      root.style.removeProperty("--vv-top");
    }
    document.body.classList.toggle("keyboard-open", keyboardOpen);
    updateMemorySegmentIndicator();
    updateTabIndicator();
  };
  if (vv) {
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
  }
  window.addEventListener("resize", sync);
  document.addEventListener("focusout", (event) => {
    const el = event.target;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) {
      setTimeout(() => {
        window.scrollTo(0, 0);
        sync();
      }, 80);
    }
  });
  window.addEventListener("orientationchange", () => {
    setTimeout(() => {
      baselineHeight = Math.max(window.innerHeight, vv ? vv.height : 0);
      sync();
    }, 140);
  });
  sync();
  if ("ResizeObserver" in window) {
    const ro = new ResizeObserver(() => {
      updateMemorySegmentIndicator();
      updateTabIndicator();
    });
    const seg = document.getElementById("memoryLayerFilters");
    if (seg) ro.observe(seg);
    const bar = document.querySelector(".tab-bar");
    if (bar) ro.observe(bar);
  }
}

function setupSheetGestures() {
  const isMobile = () => window.innerWidth < 840;
  document
    .querySelectorAll(".modal-backdrop:not(.login-backdrop)")
    .forEach((backdrop) => {
      const surface = backdrop.querySelector(":scope > .modal-surface");
      if (!surface) return;
      const zones = backdrop.querySelectorAll(".sheet-handle-zone, .sheet-swipe-header");
      zones.forEach((zone) => {
        let tracking = false;
        let dragging = false;
        let startX = 0;
        let startY = 0;
        let lastDy = 0;
        let lastTime = 0;
        let lastMoveY = 0;
        let velocity = 0;

        const clearSurface = () => {
          surface.style.removeProperty("transition");
          surface.style.removeProperty("transform");
        };
        const reset = () => {
          tracking = false;
          dragging = false;
          lastDy = 0;
          backdrop.classList.remove("is-dragging");
          clearSurface();
        };

        zone.addEventListener(
          "touchstart",
          (e) => {
            if (!isMobile()) return;
            if (backdrop.hidden || !backdrop.classList.contains("is-open")) return;
            if (e.touches.length !== 1) return;
            if (e.target.closest("button, input, select, textarea, a, label")) return;
            tracking = true;
            dragging = false;
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            lastDy = 0;
            lastMoveY = startY;
            lastTime = performance.now();
            velocity = 0;
            surface.style.transition = "none";
          },
          { passive: true }
        );

        zone.addEventListener(
          "touchmove",
          (e) => {
            if (!tracking) return;
            if (e.touches.length !== 1) {
              reset();
              return;
            }
            const x = e.touches[0].clientX;
            const y = e.touches[0].clientY;
            const dx = x - startX;
            const dy = y - startY;
            if (!dragging && Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8) {
              reset();
              return;
            }
            if (dy <= 0) {
              lastDy = 0;
              surface.style.transform = "translate3d(0, 0, 0)";
              return;
            }
            dragging = true;
            if (e.cancelable) e.preventDefault();
            backdrop.classList.add("is-dragging");
            const now = performance.now();
            const dt = Math.max(1, now - lastTime);
            velocity = (y - lastMoveY) / dt;
            lastMoveY = y;
            lastTime = now;
            lastDy = dy;
            surface.style.transform = `translate3d(0, ${dy}px, 0)`;
          },
          { passive: false }
        );

        const finish = () => {
          if (!tracking) return;
          tracking = false;
          if (!dragging) {
            reset();
            return;
          }
          dragging = false;
          backdrop.classList.remove("is-dragging");
          const reduced = prefersReducedMotion();
          if (lastDy >= 90 || (velocity > 0.65 && lastDy > 36)) {
            surface.style.transition = reduced
              ? "none"
              : "transform 0.32s var(--ease-exit)";
            surface.style.transform = "translate3d(0, 105%, 0)";
            closeModal(backdrop.id);
          } else {
            surface.style.transition = reduced
              ? "none"
              : "transform 0.46s var(--ease-spring)";
            surface.style.transform = "translate3d(0, 0, 0)";
            setTimeout(clearSurface, reduced ? 0 : 480);
          }
          lastDy = 0;
        };
        zone.addEventListener("touchend", finish, { passive: true });
        zone.addEventListener("touchcancel", finish, { passive: true });
      });
    });
}

// ---------------------------------------------------------------------------
// Event wiring
// ---------------------------------------------------------------------------

function setupEvents() {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll("[data-open-theme]").forEach((btn) => {
    btn.addEventListener("click", () => openModal("themeModal"));
  });
  document.querySelectorAll("[data-close-theme]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal("themeModal"));
  });
  const themeModal = document.getElementById("themeModal");
  if (themeModal) {
    themeModal.addEventListener("click", (e) => {
      if (e.target.id === "themeModal") closeModal("themeModal");
    });
  }
  const profileHandoffBtn = document.getElementById("btnProfileHandoff");
  if (profileHandoffBtn) profileHandoffBtn.addEventListener("click", openHandoffModal);

  document.getElementById("btnDismissTip").addEventListener("click", () => {
    document.getElementById("iosInstallTip").hidden = true;
  });

  // --- Login / logout -------------------------------------------------------
  document.getElementById("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const pwd = document.getElementById("loginPassword").value;
    const errEl = document.getElementById("loginError");
    errEl.hidden = true;
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: pwd })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        errEl.textContent = data.error || "解锁失败";
        errEl.hidden = false;
        shakeLoginCard();
        return;
      }
      document.getElementById("loginPassword").value = "";
      await checkHealthAndBoot();
    } catch (err) {
      errEl.textContent = `网络错误：${err.message}`;
      errEl.hidden = false;
      shakeLoginCard();
    }
  });

  document.getElementById("btnLogout").addEventListener("click", async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    clearAvatarMemoryCache();
    state.vault = null;
    await checkHealthAndBoot();
  });

  document.getElementById("btnRefreshVault").addEventListener("click", async () => {
    const refreshed = await checkHealthAndBoot();
    if (refreshed) showToast("金库已刷新");
  });

  document.getElementById("btnRefreshConfig").addEventListener("click", async () => {
    const btn = document.getElementById("btnRefreshConfig");
    btn.disabled = true;
    try {
      const res = await api("/api/config/refresh", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "刷新配置失败");
        return;
      }
      showToast(
        data.configError
          ? "云端配置有误，已回退到环境变量"
          : data.configSource === "r2"
            ? "云端配置已刷新"
            : "当前使用环境变量配置"
      );
      await checkHealthAndBoot();
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) showToast(`刷新配置失败：${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("personaSelect").addEventListener("change", (e) => {
    switchPersona(e.target.value);
  });

  // --- Chat: sessions -------------------------------------------------------
  document.getElementById("chatSessionToggle").addEventListener("click", (e) => {
    e.stopPropagation();
    toggleSessionMenu();
  });
  const sessionBackdrop = document.getElementById("chatSessionBackdrop");
  if (sessionBackdrop) {
    sessionBackdrop.addEventListener("click", closeSessionMenu);
  }
  window.addEventListener("resize", () => {
    if (isSessionMenuOpen()) positionSessionMenu();
  });
  document.getElementById("btnNewChatTop").addEventListener("click", newChatSession);
  document.getElementById("btnNewSession").addEventListener("click", newChatSession);
  document.getElementById("chatSessionList").addEventListener("click", (e) => {
    const syncNow = e.target.closest("[data-sync-sessions-now]");
    if (syncNow) {
      syncSessionsFromCloud(state.activePersonaId).then(() => showToast("云端会话已刷新"));
      return;
    }
    const toggleArchived = e.target.closest("[data-toggle-archived-sessions]");
    if (toggleArchived) {
      state.sessionsShowArchived = !state.sessionsShowArchived;
      renderSessionMenu();
      return;
    }
    const pick = e.target.closest("[data-session-id]");
    if (pick) {
      switchSession(pick.dataset.sessionId);
      closeSessionMenu();
      return;
    }
    const archiveBtn = e.target.closest("[data-archive-session]");
    if (archiveBtn) {
      toggleArchiveSession(archiveBtn.dataset.archiveSession);
      return;
    }
    const rename = e.target.closest("[data-rename-session]");
    if (rename) {
      renameSession(rename.dataset.renameSession);
      return;
    }
    const del = e.target.closest("[data-delete-session]");
    if (del) {
      deleteSession(del.dataset.deleteSession);
    }
  });

  document.getElementById("chatEndpointSelect").addEventListener("change", (e) => {
    state.endpointChoice = e.target.value || "";
    const chosen = e.target.options[e.target.selectedIndex];
    e.target.title = e.target.value
      ? chosen?.textContent || ""
      : "自动容错（主→备）· 主端点失败时自动切换备用端点";
  });

  // --- Chat: feed actions ---------------------------------------------------
  document.getElementById("chatFeed").addEventListener("click", async (e) => {
    const assetBtn = e.target.closest("[data-chat-asset-id]");
    if (assetBtn) {
      const asset = findAsset(assetBtn.dataset.chatAssetId);
      if (asset) openLightbox(asset);
      return;
    }
    const btn = e.target.closest("[data-chat-action]");
    if (!btn) return;
    const article = btn.closest(".msg");
    const messageId = article?.dataset.msgId;
    if (!messageId) return;
    const msg = findActiveRoomMessage(messageId);
    if (!msg) return;
    const action = btn.dataset.chatAction;
    if (action === "copy") {
      try {
        await navigator.clipboard.writeText(msg.content || "");
        showToast("已复制");
      } catch {
        showToast("复制失败，请长按文字手动复制");
      }
    } else if (action === "regenerate") {
      await regenerateMessage(messageId);
    } else if (action === "edit-resend") {
      editAndResend(messageId);
    } else if (action === "continue") {
      await continueMessage(messageId);
    } else if (action === "retry-fallback") {
      await retryWithFallback(messageId);
    } else if (action === "proposal-save") {
      await quickSaveProposal(messageId);
    } else if (action === "proposal-edit") {
      editProposal(messageId);
    } else if (action === "proposal-ignore") {
      ignoreProposal(messageId);
    } else if (action === "tts-toggle") {
      await toggleMessageTts(msg);
    } else if (action === "tts-rate") {
      cycleTtsRate();
    }
  });

  // Copy buttons inside fenced code blocks (delegated document-wide).
  document.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-copy-code]");
    if (!btn) return;
    const code = btn.closest(".md-code-block")?.querySelector("code");
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.textContent || "");
      btn.classList.add("copied");
      btn.innerHTML = `${svgIcon("check")}<span>已复制</span>`;
      showToast("代码已复制");
      setTimeout(() => {
        if (btn.isConnected) {
          btn.classList.remove("copied");
          btn.innerHTML = `${svgIcon("copy")}<span>复制</span>`;
        }
      }, 1600);
    } catch {
      showToast("复制失败");
    }
  });

  // --- Chat: composer -------------------------------------------------------
  const input = document.getElementById("chatInput");
  const btnComposerAdd = document.getElementById("btnComposerAdd");
  const composerTools = document.getElementById("composerTools");
  if (btnComposerAdd && composerTools) {
    btnComposerAdd.addEventListener("click", () => {
      const willOpen = composerTools.hidden;
      composerTools.hidden = !willOpen;
      btnComposerAdd.classList.toggle("is-open", willOpen);
      btnComposerAdd.setAttribute("aria-expanded", String(willOpen));
      if (willOpen) requestAnimationFrame(() => scrollFeedToBottom());
    });
  }
  input.addEventListener("input", autoResizeChatInput);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      document.getElementById("chatForm").requestSubmit();
    }
  });

  document.getElementById("chatForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.streaming) {
      state.streaming.controller.abort();
      return;
    }
    if (state.groupStreaming) {
      state.groupStreaming.controller.abort();
      return;
    }
    const text = input.value.trim();
    const hasAttachments = state.pendingAttachments.length > 0;
    if (!text && !hasAttachments) return;
    input.value = "";
    autoResizeChatInput();
    await sendChatMessage(text || "请查看这张图片。");
  });

  document.getElementById("btnDismissChatStatus")?.addEventListener("click", hideChatStatus);

  document.getElementById("btnPickChatImage").addEventListener("click", () => {
    const picker = document.getElementById("chatImageInput");
    picker.value = "";
    picker.click();
  });
  document.getElementById("btnOpenCamera").addEventListener("click", () => {
    const picker = document.getElementById("chatCameraInput");
    picker.value = "";
    picker.click();
  });
  document.getElementById("chatImageInput").addEventListener("change", async (e) => {
    await handleChatImageFiles(e.target.files);
    e.target.value = "";
  });
  document.getElementById("chatCameraInput").addEventListener("change", async (e) => {
    await handleChatImageFiles(e.target.files);
    e.target.value = "";
  });
  document.getElementById("btnPickGalleryAsset").addEventListener("click", openAssetPicker);
  const btnOpenStickerPicker = document.getElementById("btnOpenStickerPicker");
  if (btnOpenStickerPicker) {
    btnOpenStickerPicker.addEventListener("click", toggleStickerTray);
  }
  const btnCloseStickerTray = document.getElementById("btnCloseStickerTray");
  if (btnCloseStickerTray) {
    btnCloseStickerTray.addEventListener("click", closeStickerTray);
  }
  const btnUploadStickerQuick = document.getElementById("btnUploadStickerQuick");
  if (btnUploadStickerQuick) {
    btnUploadStickerQuick.addEventListener("click", () => {
      closeStickerTray();
      openBatchUploadModal({ kind: "upload", mode: "stickers" });
    });
  }
  const stickerTrayMoods = document.getElementById("stickerTrayMoods");
  if (stickerTrayMoods) {
    stickerTrayMoods.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-tray-mood]");
      if (!chip) return;
      state.stickerTrayMood = chip.dataset.trayMood;
      renderStickerTray();
    });
  }
  const stickerTrayGrid = document.getElementById("stickerTrayGrid");
  if (stickerTrayGrid) {
    stickerTrayGrid.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-send-sticker]");
      if (!btn) return;
      const asset = findAsset(btn.dataset.sendSticker);
      if (asset) await sendStickerMessage(asset);
    });
  }
  const subtitleEl = document.getElementById("pageSubtitle");
  if (subtitleEl) {
    subtitleEl.addEventListener("click", () => {
      if (state.currentTab === "chat" && activeDailyStatusLine()) {
        switchTab("status");
      }
    });
  }
  const btnRefreshDailyStatus = document.getElementById("btnRefreshDailyStatus");
  if (btnRefreshDailyStatus) {
    btnRefreshDailyStatus.addEventListener("click", () => {
      ensureDailyStatus({ forceRefresh: true });
    });
  }
  const profileOutfitRow = document.getElementById("profileOutfitRow");
  if (profileOutfitRow) {
    profileOutfitRow.addEventListener("click", (e) => {
      if (e.target.closest("#btnApplyOutfitTheme")) {
        if (state.vault?.outfit) {
          applyOutfitTheme(state.vault.outfit);
          showToast("已套用当前装扮的推荐壁纸与配色");
        }
      } else if (e.target.closest("#btnClearOutfit")) {
        clearCurrentOutfit();
      }
    });
  }
  document.getElementById("attachmentPreview").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-attachment]");
    if (!btn) return;
    state.pendingAttachments = state.pendingAttachments.filter((a) => a.id !== btn.dataset.removeAttachment);
    renderAttachmentBar();
  });

  document.getElementById("btnSummarizeMemory").addEventListener("click", summarizeChatToMemory);

  // --- Chat: handoff (跨端 / 跨对话) ------------------------------------------
  document.getElementById("btnHandoffOpen").addEventListener("click", openHandoffModal);
  document.getElementById("handoffAutoBar").addEventListener("click", async (e) => {
    const btn = e.target.closest("#btnHandoffBarComplete");
    if (!btn) return;
    const ok = await setHandoffLifecycleStatus("completed");
    if (ok) showToast("已标记为已完成接力");
  });
  document.getElementById("chkAutoHandoffNewChat").addEventListener("change", (e) => {
    setAutoHandoffNewChat(e.target.checked);
    maybeSeedEmptySessionWithHandoff();
    if (typeof warmAllKnownAvatars === "function") warmAllKnownAvatars();
    renderAll();
  });

  document.getElementById("followRoleVoice")?.addEventListener("click", () => {
    state.ttsAutoPlayOverride = null;
    storageSet("cs_tts_autoplay", "");
    syncVoiceUiControls();
  });
  document.getElementById("chkVoiceAutoPlay")?.addEventListener("change", (e) => {
    state.ttsAutoPlayOverride = e.target.checked ? "true" : "false";
    storageSet("cs_tts_autoplay", state.ttsAutoPlayOverride);
    syncVoiceUiControls();
    showToast(e.target.checked ? "已开启 AI 回复自动朗读" : "已关闭自动朗读（仍可手动点击播放）");
  });

  // Voice STT button: supports both tap-to-toggle AND press-and-hold (>450ms release stops)
  const micBtn = document.getElementById("btnVoiceInput");
  if (micBtn) {
    let micDownAt = 0;
    let micStartedOnDown = false;
    micBtn.addEventListener("pointerdown", (ev) => {
      if (ev.button && ev.button !== 0) return;
      micDownAt = Date.now();
      if (!state.sttRecording && !state.sttTranscribing) {
        micStartedOnDown = true;
        startSttRecording();
      } else {
        micStartedOnDown = false;
      }
    });
    micBtn.addEventListener("pointerup", () => {
      const heldMs = Date.now() - micDownAt;
      if (state.sttRecording && (!micStartedOnDown || heldMs >= 450)) {
        stopSttRecording(false);
      }
      micStartedOnDown = false;
    });
    micBtn.addEventListener("pointercancel", () => {
      if (state.sttRecording && micStartedOnDown) {
        stopSttRecording(false);
      }
      micStartedOnDown = false;
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && state.sttRecording) {
        stopSttRecording(true);
        micStartedOnDown = false;
      }
    });
    micBtn.addEventListener("click", (ev) => {
      // Keyboard activation fallback (pointer events handle mouse/touch).
      if (ev.detail === 0) {
        if (state.sttRecording) stopSttRecording(false);
        else startSttRecording();
      }
    });
  }
  document.getElementById("btnCancelVoiceRecord")?.addEventListener("click", () => {
    stopSttRecording(true);
  });
  document.getElementById("chkHandoffAutoNewChat").addEventListener("change", (e) => {
    setAutoHandoffNewChat(e.target.checked);
    maybeSeedEmptySessionWithHandoff();
    if (typeof warmAllKnownAvatars === "function") warmAllKnownAvatars();
    renderAll();
  });
  document.getElementById("btnHandoffAccept").addEventListener("click", acceptHandoffFromModal);
  document.getElementById("btnHandoffNewChatWith").addEventListener("click", () => {
    newChatWithHandoff(state.vault?.handoff || null);
  });
  document.getElementById("btnHandoffMarkComplete").addEventListener("click", async () => {
    const ok = await setHandoffLifecycleStatus("completed");
    if (ok) {
      renderHandoffModal();
      showToast("已将接力标记为完成");
    }
  });
  document.getElementById("btnHandoffReactivate").addEventListener("click", async () => {
    const ok = await setHandoffLifecycleStatus("active");
    if (ok) {
      renderHandoffModal();
      showToast("已重新激活为待接力");
    }
  });
  document.getElementById("btnHandoffAiDraft").addEventListener("click", generateHandoffDraftWithAi);
  document.getElementById("btnSubmitHandoff").addEventListener("click", () => submitHandoffFromModal(false));
  document.getElementById("btnSubmitHandoffNewChat").addEventListener("click", () =>
    submitHandoffFromModal(true)
  );

  // --- Journal --------------------------------------------------------------
  document.getElementById("memoryLayerFilters").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-layer]");
    if (!chip) return;
    state.memoryLayer = chip.dataset.layer;
    renderMemories();
  });
  document.getElementById("chipAutoMemory").addEventListener("click", () => {
    state.memoryAutoOnly = !state.memoryAutoOnly;
    renderMemories();
  });

  document.getElementById("btnMemoryViewCards").addEventListener("click", () => {
    state.memoryView = "cards";
    document.getElementById("btnMemoryViewCards").classList.add("active");
    document.getElementById("btnMemoryViewTimeline").classList.remove("active");
    renderMemories();
  });
  document.getElementById("btnMemoryViewTimeline").addEventListener("click", () => {
    state.memoryView = "timeline";
    document.getElementById("btnMemoryViewTimeline").classList.add("active");
    document.getElementById("btnMemoryViewCards").classList.remove("active");
    renderMemories();
  });

  document.getElementById("chkMemoryArchived").addEventListener("change", (e) => {
    state.memoryShowArchived = e.target.checked;
    renderMemories();
    if (state.memoryShowArchived && !state.vaultArchivedLoaded) {
      refreshVault({ includeArchived: true }).catch(() => undefined);
    }
  });

  document.getElementById("memorySearch").addEventListener("input", (e) => {
    state.memoryQuery = e.target.value;
    renderMemories();
  });

  document.getElementById("btnToggleSort").addEventListener("click", () => {
    state.memoryNewestFirst = !state.memoryNewestFirst;
    const sortLabel = document.getElementById("btnSortLabel");
    if (sortLabel) sortLabel.textContent = state.memoryNewestFirst ? "最新优先" : "最早优先";
    renderMemories();
  });

  document.getElementById("btnNewMemory").addEventListener("click", () => {
    state.memoryDraftContext = null;
    openMemoryModal();
  });

  document.getElementById("memoryList").addEventListener("click", (e) => {
    const linked = e.target.closest("[data-memory-linked-asset]");
    if (linked) {
      const asset = findAsset(linked.dataset.memoryLinkedAsset);
      if (asset) openLightbox(asset);
      return;
    }
    const actionBtn = e.target.closest("[data-memory-action]");
    if (!actionBtn) return;
    const card = actionBtn.closest("[data-memory-id]");
    const memoryId = card?.dataset.memoryId;
    if (!memoryId) return;
    if (actionBtn.dataset.memoryAction === "edit") editMemoryById(memoryId);
    else if (actionBtn.dataset.memoryAction === "request-archive") requestArchiveMemory(memoryId);
  });

  document.getElementById("memLayer").addEventListener("change", updateMemoryTopicVisibility);
  document.getElementById("memAssetPicker").addEventListener("click", (e) => {
    const pick = e.target.closest("[data-pick-asset]");
    if (!pick) return;
    const id = pick.dataset.pickAsset;
    if (state.memoryAssetSelection.has(id)) state.memoryAssetSelection.delete(id);
    else state.memoryAssetSelection.add(id);
    pick.classList.toggle("selected", state.memoryAssetSelection.has(id));
  });
  document.getElementById("memoryForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("memError");
    errEl.hidden = true;
    const title = document.getElementById("memTitle").value.trim();
    const content = document.getElementById("memContent").value.trim();
    const layer = document.getElementById("memLayer").value;
    const mood = document.getElementById("memMood").value.trim();
    const topic = document.getElementById("memTopic").value.trim();
    const importance = Number(document.getElementById("memImportance").value) || 4;
    const tags = splitTags(document.getElementById("memTags").value);
    if (!title || !content) {
      errEl.textContent = "标题和正文不能为空";
      errEl.hidden = false;
      return;
    }
    if (memorySubmitInFlight) return;
    const touchesCore = layer === "core" || state.vault?.memories?.some((m) => m.id === state.editingMemoryId && m.layer === "core");
    if (touchesCore && !window.confirm("核心记忆属于高敏感内容，会长期影响人设回复并同步到其他设备。确认手动写入？")) return;
    memorySubmitInFlight = true;
    const submitBtn = document.getElementById("btnSubmitMemory");
    submitBtn.disabled = true;
    const originalLabel = submitBtn.textContent;
    submitBtn.textContent = "同步中...";
    const targetPid = state.memoryTargetPersonaId || state.activePersonaId;
    try {
      const res = await api("/api/memories", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          personaId: targetPid,
          confirmCore: touchesCore,
          ...(state.editingMemoryId ? { id: state.editingMemoryId } : {}),
          title,
          content,
          layer,
          ...(layer === "topic" ? { topic } : {}),
          mood,
          importance,
          tags,
          linkedAssetIds: Array.from(state.memoryAssetSelection)
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || "写入失败";
        errEl.hidden = false;
        return;
      }
      const context = state.memoryDraftContext;
      const wasEditing = Boolean(state.editingMemoryId);
      closeMemoryModal();
      if (context && context.proposalMessageId) {
        const session = currentSession();
        const proposalMsg = session?.messages.find((m) => m.id === context.proposalMessageId);
        if (proposalMsg && proposalMsg.memoryProposal) {
          proposalMsg.memoryProposal.state = "saved";
          session.updatedAt = Date.now();
          saveSessions();
          queueSessionCloudSave(session);
          renderChatFeed();
        }
      }
      showToast(wasEditing ? "已保存记忆修改" : "已写入云端金库，电脑端同步即见！");
      await refreshVault();
    } catch (err) {
      if (err instanceof AuthRequiredError) return;
      errEl.textContent = `网络错误：${err.message}`;
      errEl.hidden = false;
    } finally {
      memorySubmitInFlight = false;
      submitBtn.disabled = false;
      submitBtn.textContent = originalLabel;
    }
  });
  document.getElementById("btnCloseMemoryModal").addEventListener("click", closeMemoryModal);
  document.getElementById("btnCancelMemory").addEventListener("click", closeMemoryModal);
  document.getElementById("memoryModal").addEventListener("click", (e) => {
    if (e.target.id === "memoryModal") closeMemoryModal();
  });

  // --- Gallery --------------------------------------------------------------
  document.getElementById("galleryCategoryBar").addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-edit-cat]");
    if (editBtn) {
      openCategoryModal(editBtn.dataset.editCat);
      return;
    }
    if (e.target.closest("[data-new-cat]")) {
      openCategoryModal(null);
      return;
    }
    const catBtn = e.target.closest("[data-gallery-cat]");
    if (!catBtn) return;
    state.galleryCategory = catBtn.dataset.galleryCat;
    state.galleryTag = "全部";
    renderGallery();
  });
  document.getElementById("btnToggleGalleryShelf").addEventListener("click", () => {
    state.galleryShelfExpanded = !state.galleryShelfExpanded;
    storageSet("cs_gallery_shelf_expanded", String(state.galleryShelfExpanded));
    renderGallery();
  });
  document.getElementById("btnShelfNewCategory").addEventListener("click", () => openCategoryModal(null));
  document.getElementById("galleryShelfGrid").addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-edit-cat]");
    if (editBtn) {
      e.stopPropagation();
      openCategoryModal(editBtn.dataset.editCat);
      return;
    }
    if (e.target.closest("[data-new-cat]")) {
      openCategoryModal(null);
      return;
    }
    const card = e.target.closest("[data-gallery-cat]");
    if (!card) return;
    state.galleryCategory = card.dataset.galleryCat;
    state.galleryTag = "全部";
    renderGallery();
  });
  document.getElementById("stickerMoodFilters").addEventListener("click", (e) => {
    if (e.target.closest("[data-add-sticker-mood]")) {
      addCustomStickerMoodPrompt();
      return;
    }
    const chip = e.target.closest("[data-sticker-mood]");
    if (!chip) return;
    state.stickerMoodFilter = chip.dataset.stickerMood;
    renderGallery();
  });
  document.getElementById("btnBatchImportStickers").addEventListener("click", () =>
    openBatchUploadModal({ kind: "upload", mode: "stickers" })
  );
  document.getElementById("btnAiTagUnclassifiedStickers").addEventListener("click", openAiRetagUnclassifiedStickers);
  document.getElementById("btnBatchUploadAsset").addEventListener("click", () => openBatchUploadModal({ kind: "upload" }));

  document.getElementById("btnGalleryViewGrid").addEventListener("click", () => {
    state.galleryView = "grid";
    renderGallery();
  });
  document.getElementById("btnGalleryViewList").addEventListener("click", () => {
    state.galleryView = "list";
    renderGallery();
  });
  document.getElementById("gallerySearch").addEventListener("input", (e) => {
    state.galleryQuery = e.target.value;
    renderGallery();
  });
  document.getElementById("chkGalleryArchived").addEventListener("change", (e) => {
    state.galleryShowArchived = e.target.checked;
    renderGallery();
    if (state.galleryShowArchived && !state.vaultArchivedLoaded) {
      refreshVault({ includeArchived: true }).catch(() => undefined);
    }
  });
  document.getElementById("galleryTagFilters").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-gallery-tag]");
    if (!chip) return;
    state.galleryTag = chip.dataset.galleryTag;
    renderGallery();
  });
  document.getElementById("galleryGrid").addEventListener("click", (e) => {
    const moodBtn = e.target.closest("[data-quick-mood-asset]");
    if (moodBtn) {
      e.stopPropagation();
      const asset = findAsset(moodBtn.dataset.quickMoodAsset);
      if (asset) openStickerMoodModal(asset);
      return;
    }
    const card = e.target.closest("[data-asset-id]");
    if (!card) return;
    const asset = findAsset(card.dataset.assetId);
    if (asset) openLightbox(asset);
  });

  // --- Custom Category Modal ------------------------------------------------
  document.getElementById("catIconPicks").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cat-icon]");
    if (!btn) return;
    setCategoryIconSelection(btn.dataset.catIcon);
  });
  document.getElementById("btnCloseCategoryModal").addEventListener("click", closeCategoryModal);
  document.getElementById("btnCancelCategory").addEventListener("click", closeCategoryModal);
  document.getElementById("categoryModal").addEventListener("click", (e) => {
    if (e.target.id === "categoryModal") closeCategoryModal();
  });
  document.getElementById("btnDeleteCategory").addEventListener("click", async () => {
    const id = state.editingCategoryId;
    if (!id) return;
    if (!window.confirm("删除该自定义大类？原有图片不会丢失，将自动归回「全部 / 衣橱立绘」。")) return;
    const btn = document.getElementById("btnDeleteCategory");
    btn.disabled = true;
    try {
      const next = getGalleryConfig().categories.filter((c) => c.id !== id);
      await persistGalleryConfig({ categories: next });
      if (state.galleryCategory === id) state.galleryCategory = "all";
      closeCategoryModal();
      renderGallery();
      showToast("已删除自定义大类");
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) showToast(err.message || "删除失败");
    } finally {
      btn.disabled = false;
    }
  });
  document.getElementById("categoryForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("categoryError");
    errEl.hidden = true;
    const name = document.getElementById("catName").value.trim();
    const icon = normalizeCategoryIcon(document.getElementById("catIcon").value, "folder");
    const description = document.getElementById("catDescription").value.trim();
    if (!name) {
      errEl.textContent = "大类名称不能为空";
      errEl.hidden = false;
      return;
    }
    if (["全部", "衣橱立绘", "表情包"].includes(name)) {
      errEl.textContent = "该名称与内置大类重名，请换一个名称";
      errEl.hidden = false;
      return;
    }
    const saveBtn = document.getElementById("btnSaveCategory");
    saveBtn.disabled = true;
    try {
      const current = getGalleryConfig().categories;
      const editId = state.editingCategoryId;
      let nextCategories;
      if (editId) {
        nextCategories = current.map((c) => (c.id === editId ? { ...c, name, icon, description } : c));
      } else {
        nextCategories = [...current, { name, icon, description }];
      }
      const saved = await persistGalleryConfig({ categories: nextCategories });
      closeCategoryModal();
      if (!editId && saved?.categories?.length) {
        const created = saved.categories.find((c) => c.name === name);
        if (created) state.galleryCategory = created.id;
      }
      renderGallery();
      showToast(editId ? "已更新大类" : `已创建大类「${name}」`);
    } catch (err) {
      if (err instanceof AuthRequiredError) return;
      errEl.textContent = err.message || "保存大类失败";
      errEl.hidden = false;
    } finally {
      saveBtn.disabled = false;
    }
  });

  // --- Quick Sticker Mood Modal ---------------------------------------------
  document.getElementById("quickMoodChips").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-quick-mood-toggle]");
    if (!btn) return;
    const mood = btn.dataset.quickMoodToggle;
    if (state.quickMoodSelection.has(mood)) state.quickMoodSelection.delete(mood);
    else state.quickMoodSelection.add(mood);
    renderQuickMoodChips();
  });
  document.getElementById("btnCloseStickerMood").addEventListener("click", closeStickerMoodModal);
  document.getElementById("btnCancelStickerMood").addEventListener("click", closeStickerMoodModal);
  document.getElementById("stickerMoodModal").addEventListener("click", (e) => {
    if (e.target.id === "stickerMoodModal") closeStickerMoodModal();
  });
  document.getElementById("stickerMoodForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const asset = state.quickMoodAssetId ? findAsset(state.quickMoodAssetId) : null;
    if (!asset) return;
    const errEl = document.getElementById("stickerMoodError");
    errEl.hidden = true;
    const extra = splitTags(document.getElementById("quickMoodExtra").value).filter(
      (t) => !STICKER_TAG_RE.test(t)
    );
    const finalMoods = Array.from(new Set([...state.quickMoodSelection, ...extra])).slice(0, 14);
    const finalTags = Array.from(new Set(["sticker", ...finalMoods])).slice(0, 16);
    const btn = document.getElementById("btnSaveStickerMood");
    btn.disabled = true;
    try {
      const res = await api(
        `/api/assets/${encodeURIComponent(asset.id)}?personaId=${encodeURIComponent(asset.personaId)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ category: "stickers", tags: finalTags })
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || "保存情绪词失败";
        errEl.hidden = false;
        return;
      }
      if (extra.length > 0) {
        const current = getGalleryConfig();
        const missing = extra.filter((m) => !current.stickerMoods.includes(m));
        if (missing.length > 0) {
          await persistGalleryConfig({ stickerMoods: [...current.stickerMoods, ...missing] }).catch(() => {});
        }
      }
      closeStickerMoodModal();
      showToast("已更新表情包情绪关键词");
      await refreshVault();
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) {
        errEl.textContent = err.message || "保存失败";
        errEl.hidden = false;
      }
    } finally {
      btn.disabled = false;
    }
  });

  // --- Batch Upload & AI Auto-Classify Modal --------------------------------
  document.getElementById("btnCloseBatchUpload").addEventListener("click", closeBatchUploadModal);
  document.getElementById("btnCancelBatchUpload").addEventListener("click", closeBatchUploadModal);
  document.getElementById("batchUploadModal").addEventListener("click", (e) => {
    if (e.target.id === "batchUploadModal") closeBatchUploadModal();
  });
  document.getElementById("batchUploadMode").addEventListener("change", (e) => {
    state.batchUpload.mode = e.target.value;
    if (state.batchUpload.mode !== "auto") {
      for (const item of state.batchUpload.items) {
        item.category = state.batchUpload.mode;
      }
    }
    renderBatchUploadModal();
  });
  document.getElementById("btnPickBatchFiles").addEventListener("click", () => {
    const picker = document.getElementById("batchFileInput");
    picker.value = "";
    picker.click();
  });
  document.getElementById("batchFileInput").addEventListener("change", async (e) => {
    if (e.target.files && e.target.files.length > 0) {
      await addFilesToBatchUpload(e.target.files);
      e.target.value = "";
    }
  });
  document.getElementById("btnRunBatchClassify").addEventListener("click", () => runBatchAiClassification());
  document.getElementById("btnCommitBatchUpload").addEventListener("click", commitBatchUpload);
  const batchList = document.getElementById("batchUploadList");
  batchList.addEventListener("change", (e) => {
    const check = e.target.closest("[data-batch-select]");
    if (check) {
      const it = state.batchUpload.items.find((x) => x.clientId === check.dataset.batchSelect);
      if (it) {
        it.selected = check.checked;
        renderBatchUploadModal();
      }
      return;
    }
    const catSel = e.target.closest("[data-batch-cat]");
    if (catSel) {
      const it = state.batchUpload.items.find((x) => x.clientId === catSel.dataset.batchCat);
      if (it) {
        it.category = catSel.value;
        if (it.category === "stickers" && it.moods.length === 0 && it.tags.length > 0) {
          it.moods = [...it.tags];
        } else if (it.category !== "stickers" && it.tags.length === 0 && it.moods.length > 0) {
          it.tags = [...it.moods];
        }
        renderBatchUploadModal();
      }
    }
  });
  batchList.addEventListener("input", (e) => {
    const sumInput = e.target.closest("[data-batch-summary]");
    if (sumInput) {
      const it = state.batchUpload.items.find((x) => x.clientId === sumInput.dataset.batchSummary);
      if (it) it.summary = sumInput.value;
    }
  });
  batchList.addEventListener("click", (e) => {
    const rmBtn = e.target.closest("[data-batch-remove-tag]");
    if (rmBtn) {
      const it = state.batchUpload.items.find((x) => x.clientId === rmBtn.dataset.batchRemoveTag);
      const val = rmBtn.dataset.tagVal;
      if (it && val) {
        it.moods = (it.moods || []).filter((t) => t !== val);
        it.tags = (it.tags || []).filter((t) => t !== val);
        renderBatchUploadModal();
      }
      return;
    }
    const addBtn = e.target.closest("[data-batch-quick-mood]");
    if (addBtn) {
      const it = state.batchUpload.items.find((x) => x.clientId === addBtn.dataset.batchQuickMood);
      const val = addBtn.dataset.tagVal;
      if (it && val) {
        if (!it.moods.includes(val)) it.moods.push(val);
        if (!it.tags.includes(val)) it.tags.push(val);
        renderBatchUploadModal();
      }
    }
  });
  batchList.addEventListener("keydown", (e) => {
    const input = e.target.closest("[data-batch-add-tag]");
    if (!input) return;
    if (e.key !== "Enter" && e.key !== "," && e.key !== "，") return;
    e.preventDefault();
    const it = state.batchUpload.items.find((x) => x.clientId === input.dataset.batchAddTag);
    const added = splitTags(input.value).filter((t) => !STICKER_TAG_RE.test(t));
    if (it && added.length > 0) {
      for (const t of added) {
        if (it.category === "stickers") {
          if (!it.moods.includes(t)) it.moods.push(t);
        }
        if (!it.tags.includes(t)) it.tags.push(t);
      }
      renderBatchUploadModal();
    }
  });

  document.getElementById("btnUploadAsset").addEventListener("click", () => openUploadModal());
  const uploadCategory = document.getElementById("uploadCategory");
  const uploadAsSticker = document.getElementById("uploadAsSticker");
  if (uploadCategory) {
    uploadCategory.addEventListener("change", () => {
      const isSt = uploadCategory.value === "stickers";
      if (uploadAsSticker) uploadAsSticker.checked = isSt;
      const wrap = document.getElementById("uploadStickerMoodWrap");
      if (wrap) wrap.hidden = !isSt;
    });
  }
  if (uploadAsSticker) {
    uploadAsSticker.addEventListener("change", () => {
      const wrap = document.getElementById("uploadStickerMoodWrap");
      if (wrap) wrap.hidden = !uploadAsSticker.checked;
      if (uploadCategory) {
        if (uploadAsSticker.checked) uploadCategory.value = "stickers";
        else if (uploadCategory.value === "stickers") uploadCategory.value = "wardrobe";
      }
    });
  }
  document.getElementById("btnPickUploadFile").addEventListener("click", () => {
    const picker = document.getElementById("uploadFileInput");
    picker.value = "";
    picker.click();
  });
  document.getElementById("uploadFileInput").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) await handleUploadFile(file);
  });
  document.getElementById("uploadAssetForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("uploadError");
    errEl.hidden = true;
    const draft = state.uploadDraft;
    if (!draft.file) {
      errEl.textContent = "请先选择要上传的图片";
      errEl.hidden = false;
      return;
    }
    const btn = document.getElementById("btnSubmitUpload");
    btn.disabled = true;
    btn.textContent = "上传中...";
    try {
      const selectedCat = document.getElementById("uploadCategory")?.value || "wardrobe";
      const isSticker = selectedCat === "stickers" || Boolean(document.getElementById("uploadAsSticker")?.checked);
      const finalCategory = isSticker ? "stickers" : selectedCat;
      const moodKeywords = splitTags(document.getElementById("uploadStickerMood")?.value || "");
      const rawTags = splitTags(document.getElementById("uploadTags").value);
      const finalTags = isSticker
        ? Array.from(new Set(["sticker", ...moodKeywords, ...rawTags])).slice(0, 16)
        : rawTags;
      const summaryVal =
        document.getElementById("uploadSummary").value.trim() ||
        (isSticker && moodKeywords.length > 0 ? moodKeywords.join(" / ") : "");
      const form = new FormData();
      form.append("file", draft.file, draft.file.name || "image.jpg");
      if (draft.thumbBlob) form.append("thumb", draft.thumbBlob, "thumb.webp");
      form.append("personaId", state.activePersonaId);
      form.append("category", finalCategory);
      form.append("summary", summaryVal);
      form.append("tags", finalTags.join(", "));
      form.append("filename", document.getElementById("uploadFilename").value.trim() || draft.file.name);
      const res = await api("/api/assets", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || "上传失败";
        errEl.hidden = false;
        return;
      }
      closeUploadModal();
      showToast(
        data.deduped
          ? "资源库已有相同图片，已复用"
          : isSticker
            ? "已存为表情包贴纸！"
            : "已上传到资源库"
      );
      await refreshVault();
    } catch (err) {
      if (err instanceof AuthRequiredError) return;
      errEl.textContent = `网络错误：${err.message}`;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = "上传到资源库";
    }
  });
  document.getElementById("btnCloseUpload").addEventListener("click", closeUploadModal);
  document.getElementById("btnCancelUpload").addEventListener("click", closeUploadModal);
  document.getElementById("uploadAssetModal").addEventListener("click", (e) => {
    if (e.target.id === "uploadAssetModal") closeUploadModal();
  });

  // --- Lightbox -------------------------------------------------------------
  document.getElementById("btnCloseLightbox").addEventListener("click", closeLightbox);
  document.getElementById("btnLightboxPrev").addEventListener("click", () => navigateLightbox(-1));
  document.getElementById("btnLightboxNext").addEventListener("click", () => navigateLightbox(1));
  document.getElementById("lightboxModal").addEventListener("click", (e) => {
    if (e.target.id === "lightboxModal") closeLightbox();
  });
  const lightboxMedia = document.getElementById("lightboxMedia");
  if (lightboxMedia) {
    let swipeStartX = 0;
    let swipeStartY = 0;
    let swipeTracking = false;
    lightboxMedia.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 1 || e.target.closest("button")) return;
        swipeTracking = true;
        swipeStartX = e.touches[0].clientX;
        swipeStartY = e.touches[0].clientY;
      },
      { passive: true }
    );
    lightboxMedia.addEventListener(
      "touchend",
      (e) => {
        if (!swipeTracking) return;
        swipeTracking = false;
        const touch = e.changedTouches && e.changedTouches[0];
        if (!touch) return;
        const dx = touch.clientX - swipeStartX;
        const dy = touch.clientY - swipeStartY;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          navigateLightbox(dx < 0 ? 1 : -1);
        }
      },
      { passive: true }
    );
    lightboxMedia.addEventListener("touchcancel", () => {
      swipeTracking = false;
    });
  }
  document.getElementById("lightboxActions").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-lb-action]");
    if (!btn) return;
    const asset = state.lightboxAssetId ? findAsset(state.lightboxAssetId) : null;
    if (!asset) return;
    const action = btn.dataset.lbAction;
    if (action === "wear-outfit") {
      await wearOutfitAsset(asset);
    } else if (action === "clear-outfit") {
      await clearCurrentOutfit();
    } else if (action === "download") {
      await downloadLightboxAsset();
    } else if (action === "set-wallpaper") {
      updateThemeSettings({ wallpaperAssetId: asset.id });
      showToast("已设为星云氛围壁纸");
    } else if (action === "edit") {
      populateCategorySelect(document.getElementById("assetEditCategory"), resolveAssetCategory(asset));
      document.getElementById("assetEditSummary").value = asset.summary || "";
      document.getElementById("assetEditTags").value = (asset.tags || []).join(", ");
      document.getElementById("lightboxEditForm").hidden = false;
      document.getElementById("assetEditSummary").focus();
    } else if (action === "set-avatar") {
      openApprovalModal({
        action: "asset.set_avatar",
        targetId: asset.id,
        title: "申请设为头像",
        prompt: `申请把「${asset.filename}」设为当前人设头像？需在电脑端确认后生效。`
      });
    } else if (action === "archive") {
      openApprovalModal({
        action: "asset.archive",
        targetId: asset.id,
        title: "申请归档/删除资源",
        prompt: `申请归档「${asset.filename}」？手机端不会直接删除资源，需在电脑端确认。`
      });
    }
  });

  document.getElementById("assetEditCancel").addEventListener("click", () => {
    document.getElementById("lightboxEditForm").hidden = true;
  });
  document.getElementById("lightboxEditForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const asset = state.lightboxAssetId ? findAsset(state.lightboxAssetId) : null;
    if (!asset) return;
    const btn = document.getElementById("assetEditSave");
    btn.disabled = true;
    try {
      const nextCategory = document.getElementById("assetEditCategory")?.value || "wardrobe";
      let nextTags = splitTags(document.getElementById("assetEditTags").value);
      if (nextCategory === "stickers") {
        if (!nextTags.some((t) => STICKER_TAG_RE.test(t))) nextTags.unshift("sticker");
      } else {
        // Moving out of stickers: strip the legacy sticker marker tag so it leaves the sticker category cleanly.
        nextTags = nextTags.filter((t) => !STICKER_TAG_RE.test(t));
      }
      const res = await api(`/api/assets/${encodeURIComponent(asset.id)}?personaId=${encodeURIComponent(asset.personaId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          category: nextCategory,
          summary: document.getElementById("assetEditSummary").value.trim(),
          tags: nextTags
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "保存资源修改失败");
        return;
      }
      document.getElementById("lightboxEditForm").hidden = true;
      showToast("已保存分类、摘要与标签");
      await refreshVault();
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) showToast(`保存失败：${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  // --- Approval modal -------------------------------------------------------
  document.getElementById("approvalForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const draft = state.approvalDraft;
    if (!draft) return;
    const errEl = document.getElementById("approvalError");
    errEl.hidden = true;
    const btn = document.getElementById("btnSubmitApproval");
    btn.disabled = true;
    try {
      const reason = document.getElementById("approvalReason").value.trim();
      const res = await api("/api/approvals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          personaId: draft.personaId,
          targetBaseVersion: draft.targetBaseVersion,
          action: draft.action,
          targetId: draft.targetId,
          ...(reason ? { reason } : {}),
          ...(draft.payload ? { payload: draft.payload } : {})
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || "提交申请失败";
        errEl.hidden = false;
        return;
      }
      closeApprovalModal();
      showToast(data.deduped ? "已有相同的待确认申请" : "已提交给桌面端，等待确认");
      await refreshVault();
    } catch (err) {
      if (err instanceof AuthRequiredError) return;
      errEl.textContent = `网络错误：${err.message}`;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });
  document.getElementById("btnCloseApproval").addEventListener("click", closeApprovalModal);
  document.getElementById("btnCancelApproval").addEventListener("click", closeApprovalModal);
  document.getElementById("approvalModal").addEventListener("click", (e) => {
    if (e.target.id === "approvalModal") closeApprovalModal();
  });

  // --- Persona edit request modal ------------------------------------------
  document.getElementById("btnRequestPersonaUpdate").addEventListener("click", openPersonaEditModal);
  document.getElementById("btnRequestPersonaDelete").addEventListener("click", () => {
    const p = state.vault?.persona;
    if (!p) return;
    openApprovalModal({
      action: "persona.delete",
      targetId: p.id,
      title: "申请删除人设",
      prompt: `申请删除人设「${p.displayName || p.name}」？手机端不会直接删除人设；需在电脑端二次确认后才会生效。`
    });
  });
  document.getElementById("btnClosePersonaEdit").addEventListener("click", closePersonaEditModal);
  document.getElementById("btnCancelPersonaEdit").addEventListener("click", closePersonaEditModal);
  document.getElementById("personaEditModal").addEventListener("click", (e) => {
    if (e.target.id === "personaEditModal") closePersonaEditModal();
  });
  document.getElementById("personaEditForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("personaEditError");
    errEl.hidden = true;
    const p = state.personaEditBase;
    if (!p) return;
    const displayName = document.getElementById("peDisplayName").value.trim();
    if (!displayName) {
      errEl.textContent = "显示名不能为空";
      errEl.hidden = false;
      return;
    }
    const intimacyNum = Number(document.getElementById("peIntimacy").value);
    const payload = {
      displayName,
      description: document.getElementById("peDescription").value.trim(),
      relationship: {
        relationshipLabel: document.getElementById("peRelLabel").value.trim(),
        intimacy: Number.isFinite(intimacyNum) ? Math.max(0, Math.min(100, Math.round(intimacyNum))) : 50,
        mood: document.getElementById("peMood").value.trim(),
        impression: document.getElementById("peImpression").value.trim()
      },
      tags: splitTags(document.getElementById("peTags").value)
    };
    const btn = e.target.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      const res = await api("/api/approvals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          personaId: p.id,
          targetBaseVersion: p.version,
          action: "persona.update",
          targetId: p.id,
          reason: document.getElementById("peReason").value.trim() || undefined,
          payload
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || "提交申请失败";
        errEl.hidden = false;
        return;
      }
      closePersonaEditModal();
      showToast(data.deduped ? "已有相同的待确认申请" : "已提交修改人设申请，等待电脑端确认");
      await refreshVault();
    } catch (err) {
      if (err instanceof AuthRequiredError) return;
      errEl.textContent = `网络错误：${err.message}`;
      errEl.hidden = false;
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  // --- Approvals list: withdraw --------------------------------------------
  document.getElementById("approvalList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-approval-cancel]");
    if (!btn) return;
    const id = btn.dataset.approvalCancel;
    if (!window.confirm("撤回这条申请？撤回后电脑端将不再处理它。")) return;
    btn.disabled = true;
    try {
      const res = await api(`/api/approvals/${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "撤回失败");
        return;
      }
      showToast("已撤回申请");
      await refreshVault();
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) showToast(`撤回失败：${err.message}`);
    }
  });

  // --- Asset picker modal (gallery images for chat) -------------------------
  document.getElementById("btnCloseAssetPicker").addEventListener("click", closeAssetPicker);
  document.getElementById("btnCancelAssetPicker").addEventListener("click", closeAssetPicker);
  document.getElementById("assetPickerModal").addEventListener("click", (e) => {
    if (e.target.id === "assetPickerModal") closeAssetPicker();
  });
  document.getElementById("assetPickerGrid").addEventListener("click", async (e) => {
    const pick = e.target.closest("[data-pick-gallery-asset]");
    if (!pick) return;
    const asset = findAsset(pick.dataset.pickGalleryAsset);
    if (asset) await pickGalleryAsset(asset);
  });

  // --- Handoff modal close --------------------------------------------------
  document.getElementById("btnCloseHandoff").addEventListener("click", closeHandoffModal);
  document.getElementById("btnCancelHandoff").addEventListener("click", closeHandoffModal);
  document.getElementById("handoffModal").addEventListener("click", (e) => {
    if (e.target.id === "handoffModal") closeHandoffModal();
  });

  // --- Escape closes the topmost open modal ---------------------------------
  document.addEventListener("keydown", (e) => {
    const loginOpen = !document.getElementById("loginModal").hidden;
    const lightboxOpen = !document.getElementById("lightboxModal").hidden;
    if (
      !loginOpen &&
      lightboxOpen &&
      (e.key === "ArrowLeft" || e.key === "ArrowRight")
    ) {
      e.preventDefault();
      navigateLightbox(e.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    if (e.key !== "Escape") return;
    if (loginOpen) return; // login must stay
    if (state.bubbleMenu) {
      closeBubbleActionMenu();
      return;
    }
    if (isSessionMenuOpen()) {
      closeSessionMenu();
      return;
    }
    const stickerTray = document.getElementById("stickerTray");
    if (stickerTray && !stickerTray.hidden) {
      closeStickerTray();
      return;
    }
    const closers = [
      ["themeModal", () => closeModal("themeModal")],
      ["groupMemoryModal", closeGroupMemoryModal],
      ["socialGraphModal", closeSocialGraphModal],
      ["groupModal", closeGroupModal],
      ["stickerMoodModal", closeStickerMoodModal],
      ["categoryModal", closeCategoryModal],
      ["batchUploadModal", closeBatchUploadModal],
      ["lightboxModal", closeLightbox],
      ["approvalModal", closeApprovalModal],
      ["memoryModal", closeMemoryModal],
      ["personaEditModal", closePersonaEditModal],
      ["uploadAssetModal", closeUploadModal],
      ["handoffModal", closeHandoffModal],
      ["assetPickerModal", closeAssetPicker]
    ];
    for (const [id, close] of closers) {
      if (!document.getElementById(id).hidden) {
        close();
        break;
      }
    }
  });

  setupSocialAndLongPressEvents();
  setupSheetGestures();
  setupViewportTracking();
  setupWebPushEvents();
}

// ---------------------------------------------------------------------------
// Web Push (iOS Standalone + Proactive Notifications)
// ---------------------------------------------------------------------------

const pushUiState = {
  server: null,
  localEndpoint: "",
  busy: false,
  pendingDeepLink: (() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      const personaId = (qs.get("personaId") || "").trim();
      const sessionId = (qs.get("sessionId") || "").trim();
      if (personaId || sessionId) return { personaId, sessionId };
    } catch {}
    return null;
  })()
};

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const output = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

function isAppleMobileBrowser() {
  return (
    /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function isStandaloneMode() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true
  );
}

function policyFields(policy = {}, endpoints, privacyMode) {
  const purposes = {
    proactive: "主动问候", daily_status: "每日状态", rolling_summary: "私聊滚动摘要",
    group_director: "群聊发言调度", group_summary: "群聊摘要", social_evolution: "关系网总结", dreaming: "梦境"
  };
  const check = (id, label) => `<label><input id="${id}" type="checkbox" ${policy[id] === true ? "checked" : ""}>${label}</label>`;
  return `<label>锁屏通知
    <select id="privacyMode">
      <option value="private">私密 · 仅显示 CloudSoul</option>
      <option value="persona_only" ${privacyMode === "persona_only" ? "selected" : ""}>仅人设名</option>
      <option value="preview" ${privacyMode === "preview" ? "selected" : ""}>显示人设名与正文预览</option>
    </select></label>
    <label><input id="backgroundEnabled" type="checkbox" ${policy.enabled === true ? "checked" : ""}>允许后台调用模型</label>
    ${check("allowJournalContext", "允许主动问候和每日状态引用私人手记")}
    ${check("allowGroupContext", "允许后台处理群聊内容")}
    <label>每天最多调用 <input type="number" min="0" max="10000" id="maxDailyCalls" value="${Number(policy.maxDailyCalls ?? 50)}"> 次</label>
    <small>按 UTC 日期计数，含重试。每项仅允许勾选的端点，留空即暂停。</small>
    ${Object.entries(purposes).map(([purpose, label]) => `<fieldset data-purpose="${purpose}"><legend>${label}</legend>
      ${endpoints.map((ep) => `<label><input type="checkbox" value="${escapeHtml(ep.id)}"
        ${policy.allowedEndpointIds?.[purpose]?.includes(ep.id) ? "checked" : ""}>
        ${escapeHtml(ep.name)} · ${escapeHtml(ep.model || ep.id)}${ep.enabled === false ? "（已停用）" : ""}</label>`).join("")}
    </fieldset>`).join("")}`;
}

function readPolicyFields(root) {
  const allowedEndpointIds = {};
  for (const field of root.querySelectorAll("[data-purpose]")) {
    allowedEndpointIds[field.dataset.purpose] = Array.from(field.querySelectorAll("input:checked"), (el) => el.value);
  }
  return {
    enabled: root.querySelector("#backgroundEnabled").checked,
    allowJournalContext: root.querySelector("#allowJournalContext").checked,
    allowGroupContext: root.querySelector("#allowGroupContext").checked,
    maxDailyCalls: Number(root.querySelector("#maxDailyCalls").value),
    allowedEndpointIds
  };
}

function renderPersonaPermissions() {
  const root = document.getElementById("personaPermissions");
  if (!root) return;
  const pending = state.personas.filter((p) => p.permission?.needsConfirmation);
  root.innerHTML = `<small>人设授权由桌面审批并同步后生效。关系更新每次最多调整 5 点亲密度，可在桌面查看并撤销。</small>
    ${pushUiState.server?.globalEnabled === false ? "<strong>手机全局自动记忆已关闭</strong>" : ""}
    ${pending.length ? `<button type="button" class="btn-secondary btn-sm" data-policy="batch">批量申请开启自动记忆（${pending.length} 位待确认）</button>` : ""}
    ${state.personas.map((p, index) => {
      const conflict = p.permission?.conflict;
      const granted = !conflict && (p.autoMemory?.enabled ?? p.legacyEnabled) === true;
      const status = p.permission?.needsConfirmation ? "暂停 · 待确认" : conflict ? "新旧权限冲突 · 已禁止" :
        p.permission?.effectiveEnabled ? "生效中" : "已关闭";
      return `<fieldset><legend>${escapeHtml(p.displayName || p.name)}</legend>
        <span>自动记忆 · ${status}</span>
        <button class="btn-secondary btn-sm" type="button" data-policy="autoMemory" data-index="${index}" data-enabled="${!granted}">
          ${granted ? "申请关闭" : "确认并申请开启"}自动记忆</button>
        <span>自主关系更新 · ${p.relationshipPolicy?.enabled ? "开启" : "关闭"}</span>
        <button class="btn-secondary btn-sm" type="button" data-policy="relationshipPolicy" data-index="${index}" data-enabled="${!p.relationshipPolicy?.enabled}">
          申请${p.relationshipPolicy?.enabled ? "关闭" : "开启"}自主关系更新</button>
      </fieldset>`;
    }).join("")}`;
  root.onclick = async (event) => {
    const btn = event.target.closest("[data-policy]");
    if (!btn || btn.disabled) return;
    const batch = btn.dataset.policy === "batch";
    const targets = batch ? pending : [state.personas[Number(btn.dataset.index)]];
    if (!window.confirm(`向桌面提交 ${targets.length} 位人设的权限修改申请？`)) return;
    btn.disabled = true;
    let submitted = 0;
    let pendingCount = 0;
    try {
      for (const p of targets) {
        const field = batch ? "autoMemory" : btn.dataset.policy;
        const enabled = batch || btn.dataset.enabled === "true";
        const res = await api("/api/approvals", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: p.id, targetBaseVersion: p.version, action: "persona.update", targetId: p.id, payload: { [field]: { enabled } } })
        });
        if (!res.ok) throw new Error(await errorText(res, "申请失败"));
        if ((await res.json()).deduped) pendingCount++;
        else submitted++;
      }
      showToast(`已提交 ${submitted} 项，等待桌面审批` + (pendingCount ? `，另有 ${pendingCount} 位已有待审修改，请先处理` : ""));
    } catch (err) { showToast(`已提交 ${submitted} 项，${err.message}`); }
    finally { btn.disabled = false; }
  };
}

function renderMobilePolicies(srv) {
  const root = document.getElementById("policyControls");
  if (!root) return;
  const devices = (Array.isArray(srv.devices) ? srv.devices : []).map((d) => {
    const ids = d.personaIds || (d.personaId ? [d.personaId] : []);
    const names = ids.map(id => state.personas.find(p => p.id === id)?.displayName || id);
    return `<div>${escapeHtml(d.deviceLabel)} · ${escapeHtml(names.join("、") || "未绑定，需重新确认")}</div>`;
  }).join("");
  root.innerHTML = `<strong>已订阅设备与人设</strong>${devices || "<small>暂无订阅</small>"}
    <fieldset><legend>本机接收哪些角色的推送</legend>
      ${state.personas.map(p => `<label><input type="checkbox" data-push-role value="${escapeHtml(p.id)}"
        ${(pushUiState.boundIds || [state.activePersonaId]).includes(p.id) ? "checked" : ""}>${escapeHtml(p.displayName || p.id)}</label>`).join("")}
      <button class="btn-secondary btn-sm" type="button" id="rebindPush">保存本机角色订阅</button>
    </fieldset>
    ${policyFields(srv.backgroundPolicy, Array.isArray(srv.endpoints) ? srv.endpoints : [], srv.privacyMode)}
    ${srv.canEditPolicies ? '<button class="btn-secondary" type="button" id="saveMobilePolicies">加密保存通知与后台权限</button>' :
      "<small>请从桌面启用 PWA 登录保护后再修改，或直接在桌面配置。</small>"}`;
  const rebind = root.querySelector("#rebindPush");
  rebind.disabled = !srv.vapidPublicKey || !("serviceWorker" in navigator && "PushManager" in window && "Notification" in window);
  rebind.onclick = () => {
    const ids = [...root.querySelectorAll("[data-push-role]:checked")].map(el => el.value);
    if (!ids.length || ids.length > 32) return showToast("请选择 1 至 32 个角色");
    toggleWebPushSubscription(true, ids);
  };
  if (!srv.canEditPolicies) {
    root.querySelectorAll("input:not([data-push-role]), select").forEach((el) => { el.disabled = true; });
    return;
  }
  root.querySelector("#saveMobilePolicies").onclick = async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      const res = await api("/api/config/policies", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ updatedAt: srv.updatedAt, privacyMode: root.querySelector("#privacyMode").value,
          backgroundPolicy: readPolicyFields(root) })
      });
      if (!res.ok) throw new Error(await errorText(res, "保存失败"));
      await loadPushStatus();
      showToast("通知与后台权限已加密保存");
    } catch (err) { showToast(err.message); }
    finally { btn.disabled = false; }
  };
}

function renderPushSettingsUi() {
  const pill = document.getElementById("pushStatusPill");
  const statusText = document.getElementById("pushStatusText");
  const subEl = document.getElementById("pushSettingsSub");
  const chk = document.getElementById("chkPushSubscribe");
  const tip = document.getElementById("pushStandaloneTip");
  const actions = document.getElementById("pushTestActions");
  if (!pill || !statusText || !subEl || !chk) return;

  const supported =
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;
  const needIosInstall = isAppleMobileBrowser() && !isStandaloneMode();
  if (tip) tip.hidden = !needIosInstall;

  const srv = pushUiState.server;
  const subscribed = Boolean(pushUiState.localEndpoint);

  if (needIosInstall) {
    statusText.textContent = "需添加到主屏";
    pill.dataset.state = "warn";
    chk.checked = false;
    chk.disabled = true;
    subEl.textContent = "在主屏幕独立 App 中打开即可开启锁屏推送";
    if (actions) actions.hidden = true;
    return;
  }

  if (!supported) {
    statusText.textContent = "浏览器不支持";
    pill.dataset.state = "err";
    chk.checked = false;
    chk.disabled = true;
    subEl.textContent = "当前环境不支持 Web Push 推送能力";
    if (actions) actions.hidden = true;
    return;
  }

  if (!srv) {
    statusText.textContent = "同步中";
    pill.dataset.state = "";
    chk.disabled = true;
    return;
  }

  if (!srv.configured || !srv.vapidPublicKey) {
    statusText.textContent = "待桌面端生成密钥";
    pill.dataset.state = "warn";
    chk.checked = false;
    chk.disabled = true;
    subEl.textContent = "请先在桌面端 CloudSoul 控制台「声音与表达」生成 VAPID 推送密钥对";
    if (actions) actions.hidden = true;
    return;
  }

  chk.disabled = pushUiState.busy;
  chk.checked = subscribed;
  const coolHours = Math.round((Number(srv.cooldownMinutes || 300) / 60) * 10) / 10;
  const policyText = `今日已发 ${srv.sentToday || 0}/${srv.dailyCap ?? 2} · 勿扰 ${srv.quietHoursStart || "23:30"}–${srv.quietHoursEnd || "08:30"} · 冷却 ${coolHours}h`;

  if (subscribed) {
    statusText.textContent = srv.enabled ? "已开启" : "已订阅（总开关待开）";
    pill.dataset.state = srv.enabled ? "ok" : "warn";
    subEl.textContent = srv.enabled
      ? policyText
      : `本机已订阅，请在桌面端打开「主动消息推送总开关」 · ${policyText}`;
  } else {
    statusText.textContent = srv.enabled ? "未订阅本机" : "未开启";
    pill.dataset.state = "";
    subEl.textContent = policyText;
  }
  if (actions) actions.hidden = !subscribed;
}

async function loadPushStatus() {
  try {
    const res = await api("/api/push/status");
    if (res.ok) {
      pushUiState.server = await res.json();
      pushUiState.boundIds = null;
      renderPersonaPermissions();
    }
  } catch {
    // ignore transient error
  }
  try {
    if ("serviceWorker" in navigator && "PushManager" in window) {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      pushUiState.localEndpoint = existing?.endpoint || "";
      if (existing?.endpoint && crypto.subtle) {
        const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(existing.endpoint));
        const id = [...new Uint8Array(hash, 0, 8)].map(b => b.toString(16).padStart(2,"0")).join("");
        const device = pushUiState.server?.devices?.find(d => d.id === id);
        if (device) pushUiState.boundIds = device.personaIds || [device.personaId];
      }
    }
  } catch {
    pushUiState.localEndpoint = "";
  }
  if (pushUiState.server) renderMobilePolicies(pushUiState.server);
  renderPushSettingsUi();
}

async function toggleWebPushSubscription(enable, ids = [state.activePersonaId]) {
  if (pushUiState.busy) return;
  const srv = pushUiState.server;
  const chk = document.getElementById("chkPushSubscribe");
  if (!srv?.vapidPublicKey) {
    if (chk) chk.checked = false;
    showToast("请先在桌面端生成 VAPID 推送密钥对");
    return;
  }
  pushUiState.busy = true;
  renderPushSettingsUi();
  try {
    const reg = await navigator.serviceWorker.ready;
    if (enable) {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        showToast("未授予通知权限，可在系统设置中重新开启");
        pushUiState.localEndpoint = "";
        return;
      }
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(srv.vapidPublicKey)
        });
      }
      const subJson = sub.toJSON ? sub.toJSON() : { endpoint: sub.endpoint };
      const label = isAppleMobileBrowser() ? "iPhone / iPad PWA" : "移动浏览器";
      const res = await api("/api/push/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subscription: subJson,
          deviceLabel: label,
          personaId: ids[0],
          personaIds: ids
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "保存推送订阅失败");
      pushUiState.localEndpoint = sub.endpoint;
      showToast("已开启锁屏主动推送，可点下方按钮立即测试");
    } else {
      const sub = await reg.pushManager.getSubscription();
      const endpoint = sub?.endpoint || pushUiState.localEndpoint;
      if (sub) await sub.unsubscribe().catch(() => undefined);
      if (endpoint) {
        await api("/api/push/unsubscribe", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ endpoint })
        }).catch(() => undefined);
      }
      pushUiState.localEndpoint = "";
      showToast("已关闭本机锁屏推送");
    }
    await loadPushStatus();
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) {
      showToast(`推送设置失败：${err.message || String(err)}`);
    }
  } finally {
    pushUiState.busy = false;
    renderPushSettingsUi();
  }
}

async function triggerPwaTestPush(mode) {
  const btnId = mode === "ai" ? "btnPushTestAi" : "btnPushTestQuick";
  const btn = document.getElementById(btnId);
  if (btn) btn.disabled = true;
  try {
    const res = await api("/api/push/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode,
        personaId: state.activePersonaId || undefined
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(data.error || "测试推送未送达");
      return;
    }
    showToast(
      mode === "ai"
        ? data.appendedToSession ? "AI 问候已写入云端会话并发送至锁屏通知" : "已发送 AI 测试通知，未写入会话"
        : `测试通知已发往 ${data.delivered} 台设备`
    );
    if (mode === "ai" && data.sessionId && state.activePersonaId) {
      await syncSessionsFromCloud(state.activePersonaId).catch(() => undefined);
      const found = state.sessions.find((s) => s.id === data.sessionId);
      if (found) {
        await switchSession(found.id);
      }
    }
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) {
      showToast(`测试推送失败：${err.message || String(err)}`);
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function applyPendingPushDeepLink(override) {
  const link = override || pushUiState.pendingDeepLink;
  if (!link) return;
  pushUiState.pendingDeepLink = null;
  if (link.personaId && link.personaId !== state.activePersonaId && state.personas.some((p) => p.id === link.personaId)) {
    await switchPersona(link.personaId);
  }
  if (link.personaId && link.personaId !== state.activePersonaId) return;
  const targetPersonaId = state.activePersonaId;
  if (!await ensureActiveVaultLoaded()) return;
  if (state.activePersonaId) {
    await syncSessionsFromCloud(state.activePersonaId).catch(() => undefined);
  }
  if (state.activePersonaId !== targetPersonaId) return;
  if (link.sessionId && link.sessionId !== "index") {
    const match = state.sessions.find((s) => s.id === link.sessionId);
    if (match) {
      await switchSession(match.id);
    }
  }
  if (state.activePersonaId !== targetPersonaId) return;
  state.chatMode = "dm";
  state.activeGroupId = "";
  state.activeGroup = null;
  storageSet("cs_last_room", `dm:${state.activePersonaId}`);
  switchTab("chat", true);
  renderChatAll();
  scrollFeedToBottom();
  try {
    if (window.location.search.includes("sessionId=") || window.location.search.includes("personaId=")) {
      window.history.replaceState({}, "", "/");
    }
  } catch {}
}

function setupWebPushEvents() {
  const chk = document.getElementById("chkPushSubscribe");
  if (chk) {
    chk.addEventListener("change", () => {
      toggleWebPushSubscription(chk.checked);
    });
  }
  document.getElementById("btnPushTestQuick")?.addEventListener("click", () => triggerPwaTestPush("quick"));
  document.getElementById("btnPushTestAi")?.addEventListener("click", () => triggerPwaTestPush("ai"));

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (event) => {
      const msg = event.data;
      if (msg && msg.type === "CLOUDSOUL_OPEN_SESSION") {
        applyPendingPushDeepLink({
          personaId: typeof msg.personaId === "string" ? msg.personaId : "",
          sessionId: typeof msg.sessionId === "string" ? msg.sessionId : ""
        }).catch(() => undefined);
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Proposal A · 星云消息流 (Social Hub), Group Chat, Relationship Graph &
// Clean 3x2 Long-Press Bubble Secondary Action Panel
// ---------------------------------------------------------------------------

function isAnyStreaming() {
  return Boolean(state.streaming || state.groupStreaming);
}

function findActiveRoomMessage(messageId) {
  if (!messageId) return null;
  if (state.chatMode === "group") {
    return (state.activeGroup?.messages || []).find((m) => m.id === messageId) || null;
  }
  const session = currentSession();
  return (session?.messages || []).find((m) => m.id === messageId) || null;
}

function personaDisplayName(personaId) {
  if (!personaId) return "好友";
  if (state.vault?.persona?.id === personaId) {
    return state.vault.persona.displayName || state.vault.persona.name || personaId;
  }
  const fromHub = (state.socialHub?.friends || []).find((f) => f.id === personaId);
  if (fromHub) return fromHub.displayName || fromHub.name || personaId;
  const fromList = (state.personas || []).find((p) => p.id === personaId);
  if (fromList) return fromList.displayName || fromList.name || personaId;
  return personaId;
}

function personaShortName(personaId) {
  if (!personaId) return "好友";
  if (state.vault?.persona?.id === personaId && state.vault.persona.name) {
    return state.vault.persona.name.trim();
  }
  const fromHub = (state.socialHub?.friends || []).find((f) => f.id === personaId);
  if (fromHub?.name) return fromHub.name.trim();
  const fromList = (state.personas || []).find((p) => p.id === personaId);
  if (fromList?.name) return fromList.name.trim();
  const full = personaDisplayName(personaId);
  return full.split(/\s*[·•｜|]\s*/)[0].trim() || full;
}

function personaAvatarThumbSrc(personaId) {
  if (!personaId) return "";
  if (state.vault?.persona?.id === personaId) {
    const asset = activeDisplayAvatarAsset();
    const raw = asset ? thumbUrl(asset) : "";
    if (raw) {
      rememberPersonaAvatarSrc(personaId, raw);
      return raw;
    }
  }
  const fromHub = (state.socialHub?.friends || []).find((f) => f.id === personaId);
  if (fromHub?.avatarSha256 && ASSET_SHA256_RE.test(fromHub.avatarSha256)) {
    const raw = thumbUrl({ personaId, sha256: fromHub.avatarSha256 });
    if (raw) {
      rememberPersonaAvatarSrc(personaId, raw);
      return raw;
    }
  }
  return avatarSrcByPersona.get(personaId) || "";
}

function personaAvatarInnerHtml(personaId) {
  const rawSrc = personaAvatarThumbSrc(personaId);
  if (rawSrc) {
    const displaySrc = resolveInstantMediaSrc(rawSrc);
    return `<img src="${escapeHtml(displaySrc)}" data-raw-src="${escapeHtml(rawSrc)}" alt="${escapeHtml(personaDisplayName(personaId))}" decoding="async" />`;
  }
  const name = personaDisplayName(personaId);
  const initial = (name || "?").trim().slice(0, 1).toUpperCase();
  return initial ? `<span style="font-size:12px;font-weight:700">${escapeHtml(initial)}</span>` : svgIcon("sparkles", "avatar-fallback");
}

function groupAvatarUrl(sha256) {
  const s = typeof sha256 === "string" ? sha256.trim() : "";
  if (!ASSET_SHA256_RE.test(s)) return "";
  return `/api/groups/avatars/${encodeURIComponent(s.toLowerCase())}`;
}

function renderGroupAvatarHtml(group, opts = {}) {
  const rawSrc = group?.avatarSha256 ? groupAvatarUrl(group.avatarSha256) : "";
  if (rawSrc) {
    const displaySrc = resolveInstantMediaSrc(rawSrc);
    if (opts.bareImg) {
      return `<img src="${escapeHtml(displaySrc)}" data-raw-src="${escapeHtml(rawSrc)}" alt="${escapeHtml(group.name || "群头像")}" decoding="async" />`;
    }
    return `<div class="hub-avatar-custom"><img src="${escapeHtml(displaySrc)}" data-raw-src="${escapeHtml(rawSrc)}" alt="${escapeHtml(group.name || "群头像")}" decoding="async" /></div>`;
  }
  return renderGroupCollageHtml(group?.memberPersonaIds || []);
}

function renderGroupCollageHtml(memberIds) {
  const picks = (memberIds || []).slice(0, 4);
  const cells = picks
    .map((pid) => {
      const rawSrc = personaAvatarThumbSrc(pid);
      if (rawSrc) {
        const displaySrc = resolveInstantMediaSrc(rawSrc);
        return `<span class="hub-avatar-collage-cell"><img src="${escapeHtml(displaySrc)}" data-raw-src="${escapeHtml(rawSrc)}" alt="${escapeHtml(personaDisplayName(pid))}" decoding="async" /></span>`;
      }
      const ch = personaDisplayName(pid).slice(0, 1);
      return `<span class="hub-avatar-collage-cell">${escapeHtml(ch)}</span>`;
    })
    .join("");
  return `<div class="hub-avatar-collage" aria-hidden="true">${cells}</div>`;
}

function formatHubTime(ts) {
  if (!ts || !Number.isFinite(ts)) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const pad = (n) => String(n).padStart(2, "0");
  if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
}

function updateTopBarForMode() {
  const backBtn = document.getElementById("btnBackToHub");
  const titleEl = document.getElementById("pageTitle");
  const bondPill = document.getElementById("bondPill");
  const bondText = document.getElementById("bondPillText");
  const mobileAvatar = document.getElementById("mobileAvatar");

  const inChatTab = state.currentTab === "chat";
  if (backBtn) {
    backBtn.hidden = !(inChatTab && (state.chatMode === "dm" || state.chatMode === "group"));
  }

  if (!inChatTab) {
    const meta = TAB_META[state.currentTab];
    if (titleEl && meta) titleEl.textContent = meta.title;
    renderAvatar(mobileAvatar, activeDisplayAvatarAsset());
    updateTopBarSubtitle();
    return;
  }

  if (state.chatMode === "hub") {
    if (titleEl) titleEl.textContent = "消息";
    renderAvatar(mobileAvatar, activeDisplayAvatarAsset());
    if (bondPill) bondPill.hidden = true;
    updateTopBarSubtitle();
    return;
  }

  if (state.chatMode === "group" && state.activeGroup) {
    if (titleEl) titleEl.textContent = state.activeGroup.name || "群聊";
    if (mobileAvatar) {
      const groupKey = state.activeGroup.avatarSha256
        ? `grp:${state.activeGroup.avatarSha256}`
        : `grp-collage:${(state.activeGroup.memberPersonaIds || []).join(",")}`;
      const existingImg = mobileAvatar.querySelector("img");
      if (
        mobileAvatar.dataset.avatarKey !== groupKey ||
        (state.activeGroup.avatarSha256 && (!existingImg || !existingImg.complete || existingImg.naturalWidth === 0))
      ) {
        mobileAvatar.dataset.avatarKey = groupKey;
        mobileAvatar.innerHTML = renderGroupAvatarHtml(state.activeGroup, { bareImg: true });
      }
    }
    if (bondPill && bondText) {
      const cnt = (state.activeGroup.memberPersonaIds || []).length;
      bondText.textContent = `群聊 · ${cnt} 位成员`;
      bondPill.hidden = false;
    }
    updateTopBarSubtitle();
    return;
  }

  // DM mode
  const p = state.vault?.persona;
  if (titleEl) titleEl.textContent = p ? p.displayName || p.name : "对话";
  renderAvatar(mobileAvatar, activeDisplayAvatarAsset());
  if (p?.relationship && bondPill && bondText) {
    const rel = p.relationship;
    const parts = [];
    if (rel.relationshipLabel) parts.push(rel.relationshipLabel);
    if (rel.intimacy !== undefined && rel.intimacy !== null) parts.push(String(rel.intimacy));
    bondText.textContent = parts.join(" · ") || "羁绊";
    bondPill.hidden = false;
  } else if (bondPill) {
    bondPill.hidden = true;
  }
  updateTopBarSubtitle();
}

function syncChatViewLayout() {
  const hubView = document.getElementById("chatHubView");
  const roomView = document.getElementById("chatRoomView");
  const dmBar = document.getElementById("dmUtilityBar");
  const grpBar = document.getElementById("groupUtilityBar");
  const syncBar = document.getElementById("dmGroupSyncBar");
  const handoffAuto = document.getElementById("handoffAutoBar");
  const handoffNotice = document.getElementById("handoffNoticeCard");
  const addBtn = document.getElementById("btnComposerAdd");
  const composerTools = document.getElementById("composerTools");
  const input = document.getElementById("chatInput");

  const isHub = state.chatMode === "hub";
  const isGroup = state.chatMode === "group";

  if (hubView) hubView.hidden = !isHub;
  if (roomView) roomView.hidden = isHub;
  if (dmBar) dmBar.hidden = isGroup;
  if (grpBar) grpBar.hidden = !isGroup;
  if (syncBar) syncBar.hidden = true;
  if (handoffAuto && isGroup) handoffAuto.hidden = true;
  if (handoffNotice && isGroup) handoffNotice.hidden = true;
  if (addBtn) addBtn.hidden = false;
  if (input) {
    input.placeholder = "";
  }
  autoResizeChatInput();
  updateTopBarForMode();
}

async function loadSocialHub(opts = {}) {
  if (!state.health?.r2Bound) return null;
  state.socialHubLoading = true;
  if (!opts.silent && state.chatMode === "hub") renderSocialHub();
  try {
    const tz = localTimezoneOffsetMinutes();
    const res = await api(`/api/social-hub?tzOffset=${encodeURIComponent(String(tz))}`);
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data || !data.ok) return null;
    state.socialHub = {
      friends: Array.isArray(data.friends) ? data.friends : [],
      groups: Array.isArray(data.groups) ? data.groups : []
    };
    warmAllKnownAvatars();
    if (state.chatMode === "hub") renderSocialHub();
    if (state.chatMode === "group") {
      renderGroupUtilityBar();
      renderGroupFeed();
    }
    updateTopBarForMode();
    return state.socialHub;
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) console.error("loadSocialHub failed", err);
    return null;
  } finally {
    state.socialHubLoading = false;
  }
}

async function restoreInitialChatRoom() {
  const lastRoom = storageGet("cs_last_room") || "";
  const hubPromise = state.bootHubPromise || loadSocialHub({ silent: true });
  state.bootHubPromise = null;
  if (lastRoom === "hub") {
    state.chatMode = "hub";
    renderChatAll();
    await hubPromise;
    renderSocialHub();
    return;
  }
  if (lastRoom.startsWith("group:")) {
    const gid = lastRoom.slice(6).trim();
    if (gid) {
      await hubPromise;
      const ok = await openGroupRoom(gid, { silentFallback: true });
      if (ok) return;
    }
  }
  state.chatMode = "dm";
  storageSet("cs_last_room", `dm:${state.activePersonaId}`);
  if (!state.vault || state.vault.persona?.id !== state.activePersonaId) {
    await ensureActiveVaultLoaded();
  }
  renderChatAll();
  await hubPromise;
}

function enterSocialHub() {
  if (isAnyStreaming()) {
    showToast("模型正在生成，请先停止");
    return;
  }
  closeBubbleActionMenu();
  closeSessionMenu();
  closeStickerTray();
  clearQuotedMessage();
  state.chatMode = "hub";
  storageSet("cs_last_room", "hub");
  renderChatAll();
  loadSocialHub({ silent: Boolean(state.socialHub) }).catch(() => undefined);
}

async function openFriendDm(personaId) {
  if (isAnyStreaming()) {
    showToast("模型正在生成，请先停止");
    return;
  }
  closeBubbleActionMenu();
  clearQuotedMessage();
  state.activeGroupId = "";
  state.activeGroup = null;
  state.chatMode = "dm";
  if (personaId && personaId !== state.activePersonaId) {
    await switchPersona(personaId);
  } else if (!state.vault || state.vault.persona?.id !== state.activePersonaId) {
    await ensureActiveVaultLoaded();
  }
  storageSet("cs_last_room", `dm:${state.activePersonaId}`);
  renderChatAll();
  requestAnimationFrame(() => scrollFeedToBottom());
}

async function openGroupRoom(groupId, opts = {}) {
  if (!groupId) return false;
  if (isAnyStreaming()) {
    showToast("模型正在生成，请先停止");
    return false;
  }
  closeBubbleActionMenu();
  closeSessionMenu();
  closeStickerTray();
  clearQuotedMessage();
  try {
    const res = await api(`/api/groups/${encodeURIComponent(groupId)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.group) {
      if (!opts.silentFallback) showToast(data.error || "加载群聊失败");
      return false;
    }
    state.activeGroupId = data.group.id;
    state.activeGroup = data.group;
    state.chatMode = "group";
    storageSet("cs_last_room", `group:${data.group.id}`);
    warmAllKnownAvatars();
    hideChatStatus();
    renderChatAll();
    requestAnimationFrame(() => scrollFeedToBottom());
    return true;
  } catch (err) {
    if (!(err instanceof AuthRequiredError) && !opts.silentFallback) {
      showToast(`打开群聊失败：${err.message || err}`);
    }
    return false;
  }
}

const HUB_FRIEND_NOTES_STORAGE_KEY = "cs_hub_friend_notes_v1";

function loadHubFriendNotes() {
  try {
    const raw = storageGet(HUB_FRIEND_NOTES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function getHubFriendNote(personaId) {
  if (!personaId) return "";
  const notes = loadHubFriendNotes();
  return typeof notes[personaId] === "string" ? notes[personaId].trim().slice(0, 60) : "";
}

function setHubFriendNote(personaId, note) {
  if (!personaId) return "";
  const notes = loadHubFriendNotes();
  const clean = String(note || "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (clean) notes[personaId] = clean;
  else delete notes[personaId];
  storageSet(HUB_FRIEND_NOTES_STORAGE_KEY, JSON.stringify(notes));
  return clean;
}

function openHubNoteModal(personaId) {
  if (!personaId) return;
  state.editingHubNotePersonaId = personaId;
  const name = personaDisplayName(personaId);
  const titleEl = document.getElementById("hubNoteModalTitle");
  const subEl = document.getElementById("hubNoteSubtitle");
  const input = document.getElementById("hubNoteInput");
  if (titleEl) titleEl.textContent = `编辑备注 · ${name}`;
  if (subEl) subEl.textContent = `仅在当前手机端星云大厅展示「${name}」的自定义备注，不会同步到桌面端或修改私聊记录。`;
  if (input) input.value = getHubFriendNote(personaId);
  openModal("hubNoteModal");
  requestAnimationFrame(() => input?.focus());
}

function closeHubNoteModal() {
  state.editingHubNotePersonaId = "";
  closeModal("hubNoteModal");
}

function renderSocialHub() {
  const stripEl = document.getElementById("socialFriendStrip");
  const listEl = document.getElementById("socialHubList");
  const metaEl = document.getElementById("hubMetaText");
  if (!stripEl || !listEl) return;

  const friends =
    state.socialHub?.friends ||
    (state.personas || []).map((p) => ({
      id: p.id,
      name: p.name,
      displayName: p.displayName || p.name,
      description: p.description || "",
      relationship: p.relationship,
      lastUpdatedAt: Date.parse(p.updatedAt || "") || 0,
      socialLinksCount: 0
    }));
  const groups = state.socialHub?.groups || [];

  if (metaEl) {
    metaEl.textContent = `${friends.length} 位好友 · ${groups.length} 个群聊 · 点好友私聊或拉群互动`;
  }

  document.querySelectorAll("#hubFilterPills [data-hub-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.hubFilter === state.hubFilter);
  });

  // Top online friend avatar strip + relationship graph shortcut
  const friendStripHtml = friends
    .map((f) => {
      const isCurrent = f.id === state.activePersonaId;
      const statusLabel = f.dailyStatusSlotLabel
        ? f.dailyStatusSlotLabel
        : f.relationship?.mood || (f.socialLinksCount > 0 ? `${f.socialLinksCount} 关系` : "在线");
      return `<button type="button" class="hub-friend-pill" data-open-dm="${escapeHtml(f.id)}" title="${escapeHtml(f.dailyStatusText || f.displayName)}">
        <span class="hub-friend-avatar-wrap">
          <span class="avatar-ring hub-friend-avatar ${isCurrent ? "is-active" : ""}">${personaAvatarInnerHtml(f.id)}</span>
          <span class="hub-online-dot" aria-hidden="true"></span>
        </span>
        <span class="hub-friend-name">${escapeHtml(f.displayName || f.name)}</span>
        <span class="hub-friend-status">${escapeHtml(truncate(statusLabel, 8))}</span>
      </button>`;
    })
    .join("");
  const graphShortcutHtml = `<button type="button" class="hub-friend-pill" data-open-social-graph="1" title="编辑人设间关系网">
    <span class="hub-friend-avatar-wrap">
      <span class="avatar-ring hub-friend-avatar is-action">${svgIcon("network")}</span>
    </span>
    <span class="hub-friend-name">关系网</span>
    <span class="hub-friend-status">人设关系</span>
  </button>`;
  stripEl.innerHTML = friendStripHtml + graphShortcutHtml;

  // Unified conversation stream
  const q = state.hubQuery.trim().toLowerCase();
  const rows = [];

  if (state.hubFilter === "all" || state.hubFilter === "group") {
    for (const g of groups) {
      const memberNames = (g.memberPersonaIds || []).map((id) => personaDisplayName(id)).join(" ");
      const hay = `${g.name} ${g.lastPreview || ""} ${g.scenePrompt || ""} ${memberNames}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      rows.push({
        kind: "group",
        pinned: Boolean(g.pinned),
        updatedAt: g.updatedAt || g.createdAt || 0,
        data: g
      });
    }
  }

  if (state.hubFilter === "all" || state.hubFilter === "dm") {
    for (const f of friends) {
      const customNote = getHubFriendNote(f.id);
      const hay = `${f.displayName} ${f.name} ${customNote} ${f.dailyStatusText || ""} ${f.description || ""}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      rows.push({
        kind: "dm",
        pinned: false,
        updatedAt: f.lastUpdatedAt || 0,
        data: f
      });
    }
  }

  rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);

  if (rows.length === 0) {
    if (state.hubFilter === "group") {
      listEl.innerHTML = `<div class="empty-card">
        <div class="star-badge">${svgIcon("users")}</div>
        <h2>还没有多人设群聊</h2>
        <p>点右上角「发起群聊」，把 2 位以上好友拉进同一个房间，基于各自独立关系网自然接梗互动。</p>
        <button type="button" class="btn-primary btn-sm" data-trigger-create-group="1">发起第一个群聊</button>
      </div>`;
    } else {
      listEl.innerHTML = `<div class="empty-card"><p>${state.socialHubLoading ? "正在加载星云消息流…" : "没有匹配的好友或群聊。"}</p></div>`;
    }
    return;
  }

  listEl.innerHTML = rows
    .map((item) => {
      if (item.kind === "group") {
        const g = item.data;
        const preview = g.lastSpeakerName
          ? `${g.lastSpeakerName}：${g.lastPreview || ""}`
          : g.lastPreview || "群聊已创建，发句话开场吧";
        return `<button type="button" class="hub-row ${g.pinned ? "is-pinned" : ""}" data-open-group="${escapeHtml(g.id)}">
          <div class="hub-row-avatar">${renderGroupAvatarHtml(g)}</div>
          <div class="hub-row-main">
            <div class="hub-row-top">
              <div class="hub-row-title-wrap">
                ${g.pinned ? `<span class="hub-badge is-group">${svgIcon("pin")}</span>` : ""}
                <strong class="hub-row-title">${escapeHtml(g.name)}</strong>
                <span class="hub-badge is-group">${svgIcon("users")}<span>${(g.memberPersonaIds || []).length}人</span></span>
                ${g.privacy?.allowDmDigest === true ? `<span class="hub-badge is-sync">群→私同步</span>` : ""}
              </div>
              <span class="hub-row-time mono">${escapeHtml(formatHubTime(g.updatedAt))}</span>
            </div>
            <div class="hub-row-preview">${escapeHtml(preview)}</div>
          </div>
        </button>`;
      }
      const f = item.data;
      const bondText = f.relationship?.intimacy != null ? `${f.relationship.intimacy}` : "";
      const customNote = getHubFriendNote(f.id);
      const noteText = customNote || "点击右侧添加自定义备注";
      return `<div class="hub-row" role="button" tabindex="0" data-open-dm="${escapeHtml(f.id)}">
        <div class="hub-row-avatar">
          <span class="avatar-ring hub-avatar-single">${personaAvatarInnerHtml(f.id)}</span>
        </div>
        <div class="hub-row-main">
          <div class="hub-row-top">
            <div class="hub-row-title-wrap">
              <strong class="hub-row-title">${escapeHtml(f.displayName || f.name)}</strong>
              ${bondText ? `<span class="hub-badge is-bond">${svgIcon("heart")}<span>${escapeHtml(bondText)}</span></span>` : ""}
              ${f.socialLinksCount > 0 ? `<span class="hub-badge">${svgIcon("network")}<span>${f.socialLinksCount}</span></span>` : ""}
            </div>
            <span class="hub-row-time mono">${escapeHtml(formatHubTime(f.lastUpdatedAt))}</span>
          </div>
          <div class="hub-row-preview-line">
            <div class="hub-row-preview ${customNote ? "" : "is-placeholder"}">${escapeHtml(noteText)}</div>
            <button type="button" class="hub-note-edit-btn" data-edit-hub-note="${escapeHtml(f.id)}" title="编辑自定义备注" aria-label="编辑自定义备注">${svgIcon("edit")}</button>
          </div>
          ${
            f.dailyStatusText
              ? `<div class="hub-row-sub"><span class="hub-daily-chip">${escapeHtml(f.dailyStatusSlotLabel || "今日")} · ${escapeHtml(truncate(f.dailyStatusText, 28))}</span></div>`
              : ""
          }
        </div>
      </div>`;
    })
    .join("");
}

function renderDmGroupSyncBar() {
  const bar = document.getElementById("dmGroupSyncBar");
  if (!bar) return;
  // Group->DM memory sync runs silently under the hood; keep the chat space clean without persistent green banners.
  bar.hidden = true;
  bar.innerHTML = "";
}

// ---------------------------------------------------------------------------
// Group Chat Rendering & Single-SSE Relay Stream
// ---------------------------------------------------------------------------

function renderGroupUtilityBar() {
  const strip = document.getElementById("groupMentionStrip");
  const btnContinue = document.getElementById("btnGroupContinue");
  const g = state.activeGroup;
  if (!strip || !g) return;
  strip.innerHTML = (g.memberPersonaIds || [])
    .map((pid) => {
      const shortName = personaShortName(pid);
      const fullName = personaDisplayName(pid);
      return `<button type="button" class="group-mention-chip" data-mention-name="${escapeHtml(shortName)}" title="点名 @${escapeHtml(fullName)}">
        <span class="group-mention-avatar" aria-hidden="true">${personaAvatarInnerHtml(pid)}</span>
        <span class="group-mention-at" aria-hidden="true">@</span>
        <span class="group-mention-name">${escapeHtml(shortName)}</span>
      </button>`;
    })
    .join("");
  if (btnContinue) btnContinue.disabled = isAnyStreaming() || (g.messages || []).length === 0;
}

function groupMessageStickersHtml(msg) {
  const stickers = Array.isArray(msg?.stickers) ? msg.stickers : [];
  if (stickers.length === 0) return "";
  const pid = msg.speakerPersonaId || state.activePersonaId;
  const items = stickers
    .map((s) => {
      const src =
        s.sha256 && pid && ASSET_SHA256_RE.test(s.sha256)
          ? thumbUrl({ personaId: pid, sha256: s.sha256 })
          : "";
      if (!src) return "";
      const label = s.label || "贴纸";
      return `<span class="msg-sticker-btn" title="${escapeHtml(label)}">
        <img class="msg-sticker-img" src="${escapeHtml(src)}" alt="${escapeHtml(label)}" loading="lazy" />
      </span>`;
    })
    .filter(Boolean)
    .join("");
  return items ? `<div class="msg-stickers">${items}</div>` : "";
}

function groupMessageHtml(msg) {
  if (msg.role === "user") {
    const quoteHtml = renderQuoteRefHtml(msg.quote);
    const images = (msg.images || []).map(messageImageHtml).join("");
    const stickers = messageStickersHtml(msg);
    const hasBubbleBody = Boolean(images) || Boolean((msg.content || "").trim()) || Boolean(quoteHtml);
    return `<article class="msg msg-user" data-msg-id="${escapeHtml(msg.id)}">
      ${
        hasBubbleBody
          ? `<div class="msg-bubble user-bubble" data-msg-bubble="${escapeHtml(msg.id)}">
        ${quoteHtml}
        ${images ? `<div class="msg-attachments">${images}</div>` : ""}
        ${msg.content ? `<div class="msg-text">${escapeHtml(msg.content || "")}</div>` : ""}
      </div>`
          : ""
      }
      ${stickers}
    </article>`;
  }
  const pid = msg.speakerPersonaId || "";
  const speakerName = msg.speakerName || personaDisplayName(pid);
  const isStreaming =
    state.groupStreaming &&
    state.groupStreaming.groupId === state.activeGroupId &&
    state.groupStreaming.activeMessageId === msg.id;
  const bubblesHtml = renderAssistantBubblesHtml(msg, msg.content, isStreaming, `${speakerName} 正在输入…`);
  const stickersHtml = groupMessageStickersHtml(msg);
  const autoMemHtml = !isStreaming ? renderAutoMemoriesHtml(msg, speakerName) : "";
  const voiceHtml = !isStreaming && shouldShowVoiceCapsule(msg) ? renderVoiceCapsule(msg, msg.content) : "";
  const clock = msg.ts ? formatHubTime(msg.ts) : "";
  return `<article class="msg msg-assistant ${isStreaming ? "streaming" : ""}" data-msg-id="${escapeHtml(msg.id)}">
    <div class="msg-group-row">
      <span class="avatar-ring msg-group-avatar" aria-hidden="true">${personaAvatarInnerHtml(pid)}</span>
      <div class="msg-group-col">
        <div class="msg-group-meta">
          <span class="msg-group-name">${escapeHtml(speakerName)}</span>
          ${clock ? `<span class="msg-group-time mono">${escapeHtml(clock)}</span>` : ""}
        </div>
        ${bubblesHtml}
        ${stickersHtml}
        ${autoMemHtml}
        ${voiceHtml}
      </div>
    </div>
  </article>`;
}

function renderGroupFeed() {
  const feed = document.getElementById("chatFeed");
  const g = state.activeGroup;
  if (!feed) return;
  if (!g) {
    feed.innerHTML = `<div class="empty-card"><p>正在加载群聊…</p></div>`;
    return;
  }
  const messages = g.messages || [];
  if (messages.length === 0) {
    const memberNames = (g.memberPersonaIds || []).map((pid) => personaDisplayName(pid)).join("、");
    feed.innerHTML = `<div class="empty-card">
      <div class="star-badge">${svgIcon("users")}</div>
      <h2>${escapeHtml(g.name)}</h2>
      <p>成员：${escapeHtml(memberNames)}${g.scenePrompt ? `<br />场景：${escapeHtml(g.scenePrompt)}` : ""}</p>
      <p class="empty-hint">直接发一句话开场，或点上方 @成员 按钮点名回复；每轮最多 ${g.maxSpeakersPerTurn || 2} 位好友接力发言。</p>
    </div>`;
    return;
  }
  const summaryHtml = g.rollingSummary
    ? `<details class="rolling-summary-card">
        <summary>
          <span class="rolling-summary-title">${svgIcon("sparkles")}<span>群聊前情摘要${g.summarizedThroughSeq ? ` · 至序号 ${g.summarizedThroughSeq}${g.gaps?.summary?.length ? "（部分历史缺失）" : ""}` : ""}</span></span>
          ${svgIcon("chevron-down", "fold-chevron")}
        </summary>
        <div class="rolling-summary-body">${escapeHtml(g.rollingSummary)}</div>
      </details>`
    : "";
  feed.innerHTML = summaryHtml + messages.map(groupMessageHtml).join("");
  scrollFeedToBottom();
}

async function sendGroupChatMessage(opts = {}) {
  const group = state.activeGroup;
  if (!group || isAnyStreaming()) return;
  const continueOnly = opts.continueOnly === true;
  const targetSpeakerId = opts.targetSpeakerId || "";
  const text = typeof opts.text === "string" ? opts.text.trim() : "";
  const stickers = Array.isArray(opts.stickers) ? opts.stickers : [];
  const attachments = !continueOnly
    ? state.pendingAttachments.map((a) => ({
        dataUrl: a.dataUrl,
        name: a.name || "图片",
        ...(a.assetId ? { assetId: a.assetId } : {}),
        ...(a.sha256 ? { sha256: a.sha256 } : {}),
        ...(a.summary ? { summary: a.summary } : {})
      }))
    : [];
  const hasPayload = Boolean(text) || attachments.length > 0 || stickers.length > 0;
  if (!continueOnly && !hasPayload && !targetSpeakerId) return;

  const quote = !continueOnly && state.quotedMessage ? { ...state.quotedMessage } : null;
  if (!continueOnly) {
    state.quotedMessage = null;
    state.pendingAttachments = [];
    renderAttachmentBar();
    renderChatQuoteBar();
  }

  let optimisticUserMsg = null;
  if (!continueOnly && hasPayload) {
    optimisticUserMsg = {
      id: uid("gu"),
      role: "user",
      content: text,
      ts: Date.now(),
      ...(attachments.length > 0 ? { images: attachments } : {}),
      ...(stickers.length > 0 ? { stickers } : {}),
      ...(quote ? { quote } : {})
    };
    group.messages.push(optimisticUserMsg);
    renderGroupFeed();
    const saveToLibrary =
      document.getElementById("chkSaveAttachments")?.checked &&
      Boolean(state.vault?.features?.allowImageUpload ?? state.health?.features?.allowImageUpload);
    if (attachments.length > 0 && saveToLibrary) {
      uploadChatAttachments(attachments, null, optimisticUserMsg).catch((err) => {
        if (!(err instanceof AuthRequiredError)) {
          showToast(`图片存入资源库失败：${err && err.message ? err.message : err}`);
        }
      });
    }
  }

  const controller = new AbortController();
  state.groupStreaming = { controller, groupId: group.id, activeMessageId: "" };
  setSendState(true);
  renderGroupUtilityBar();
  setChatStatus("connecting", continueOnly ? "正在调度下一位接话成员…" : "群聊导演正在安排发言顺序…");

  const activeMsgs = new Map();
  try {
    const res = await fetch(`/api/groups/${encodeURIComponent(group.id)}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        ...(text ? { content: text } : {}),
        ...(attachments.length > 0 ? { images: attachments } : {}),
        ...(stickers.length > 0 ? { stickers } : {}),
        ...(quote ? { quote } : {}),
        ...(optimisticUserMsg ? { messageId: optimisticUserMsg.id } : {}),
        ...(continueOnly ? { continueOnly: true } : {}),
        ...(targetSpeakerId ? { targetSpeakerId } : {}),
        ...(opts.styleHint ? { styleHint: opts.styleHint } : {}),
        ...(state.endpointChoice ? { endpointId: state.endpointChoice } : {}),
        localTime: new Date().toLocaleString("zh-CN", { hour12: false })
      })
    });

    if (res.status === 401) {
      showLogin();
      return;
    }
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      setChatStatus("error", errData.error || `群聊请求失败 (${res.status})`);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    const consumeFrame = (frame) => {
      for (const rawLine of frame.split("\n")) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        let ev;
        try {
          ev = JSON.parse(payload);
        } catch {
          continue;
        }
        if (ev.type === "plan") {
          if (ev.userMessage && optimisticUserMsg) {
            optimisticUserMsg.id = ev.userMessage.id;
            optimisticUserMsg.ts = ev.userMessage.ts;
          }
          hideChatStatus();
        } else if (ev.type === "speaker_start") {
          flushStreamingMessageDom();
          const msgObj = {
            id: ev.messageId,
            role: "assistant",
            speakerPersonaId: ev.personaId,
            speakerName: ev.displayName || personaDisplayName(ev.personaId),
            content: "",
            ts: Date.now()
          };
          activeMsgs.set(ev.messageId, msgObj);
          group.messages.push(msgObj);
          if (state.groupStreaming) state.groupStreaming.activeMessageId = ev.messageId;
          hideChatStatus();
          renderGroupFeed();
        } else if (ev.type === "bubble_break") {
          const msgObj = activeMsgs.get(ev.messageId);
          if (msgObj) {
            if (!Array.isArray(msgObj._streamBubbles)) msgObj._streamBubbles = [msgObj.content || ""];
            if ((msgObj._streamBubbles[msgObj._streamBubbles.length - 1] || "").trim()) {
              msgObj._streamBubbles.push("");
              scheduleStreamingMessageDom(msgObj);
            }
          }
        } else if (ev.type === "delta") {
          const msgObj = activeMsgs.get(ev.messageId);
          if (msgObj) {
            if (!Array.isArray(msgObj._streamBubbles)) msgObj._streamBubbles = [msgObj.content || ""];
            const lastIdx = msgObj._streamBubbles.length - 1;
            msgObj._streamBubbles[lastIdx] = (msgObj._streamBubbles[lastIdx] || "") + (ev.delta || "");
            msgObj.content = msgObj._streamBubbles.join("\n");
            scheduleStreamingMessageDom(msgObj);
          }
        } else if (ev.type === "memory_auto_saved") {
          const msgObj = activeMsgs.get(ev.messageId);
          if (msgObj && ev.memory && ev.memory.title) {
            if (!Array.isArray(msgObj.autoMemories)) msgObj.autoMemories = [];
            if (!msgObj.autoMemories.some((m) => m.id === ev.memory.id)) {
              msgObj.autoMemories.push(ev.memory);
            }
            if (ev.personaId === state.activePersonaId) {
              refreshVault().catch(() => undefined);
            }
          }
        } else if (ev.type === "speaker_done") {
          flushStreamingMessageDom();
          const msgObj = activeMsgs.get(ev.messageId);
          if (msgObj) {
            msgObj.content = ev.content ?? msgObj.content;
            if (Array.isArray(ev.bubbles) && ev.bubbles.length >= 2) {
              msgObj.bubbles = ev.bubbles.slice(0, 6);
            } else {
              delete msgObj.bubbles;
            }
            delete msgObj._streamBubbles;
            if (Array.isArray(ev.stickers) && ev.stickers.length > 0) msgObj.stickers = ev.stickers;
            if (Array.isArray(ev.autoMemories) && ev.autoMemories.length > 0) {
              msgObj.autoMemories = ev.autoMemories;
            }
            if (ev.ts) msgObj.ts = ev.ts;
            enqueueGroupSpeech(group, msgObj);
          }
          if (state.groupStreaming) state.groupStreaming.activeMessageId = "";
          renderGroupFeed();
        } else if (ev.type === "error") {
          setChatStatus("error", ev.error || "群聊生成出错");
        } else if (ev.type === "done") {
          flushStreamingMessageDom();
          hideChatStatus();
        }
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) consumeFrame(frame);
    }
    if (buffer.trim()) consumeFrame(buffer);
  } catch (err) {
    if (err && err.name === "AbortError") {
      setChatStatus("partial", "已停止群聊生成");
    } else {
      setChatStatus("error", `网络错误：${err?.message || err}`);
    }
  } finally {
    flushStreamingMessageDom();
    state.groupStreaming = null;
    if (state.activeGroup === group) {
      try {
        const latest = await api(`/api/groups/${encodeURIComponent(group.id)}`);
        if (latest.ok && state.activeGroup === group) state.activeGroup = (await latest.json()).group;
      } catch { /* Keep the in-memory conversation on a transient read failure. */ }
    }
    setSendState(false);
    renderGroupUtilityBar();
    renderGroupFeed();
    loadSocialHub({ silent: true }).catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------
// Quote Reply Bar
// ---------------------------------------------------------------------------

function setQuotedMessage(msg) {
  if (!msg) return;
  const speakerName =
    msg.role === "user"
      ? "我"
      : msg.speakerName || personaDisplayName(msg.speakerPersonaId || state.activePersonaId);
  state.quotedMessage = {
    id: msg.id,
    speakerName,
    excerpt: truncate((msg.content || "").replace(/\s+/g, " ").trim() || "[附件/贴纸]", 120)
  };
  renderChatQuoteBar();
  const input = document.getElementById("chatInput");
  if (input) input.focus();
}

function clearQuotedMessage() {
  state.quotedMessage = null;
  renderChatQuoteBar();
}

function renderChatQuoteBar() {
  const bar = document.getElementById("chatQuoteBar");
  const sp = document.getElementById("chatQuoteSpeaker");
  const ex = document.getElementById("chatQuoteExcerpt");
  if (!bar) return;
  if (!state.quotedMessage) {
    bar.hidden = true;
    return;
  }
  if (sp) sp.textContent = `引用 ${state.quotedMessage.speakerName}`;
  if (ex) ex.textContent = state.quotedMessage.excerpt;
  bar.hidden = false;
}

// ---------------------------------------------------------------------------
// Clean 3x2 Long-Press Bubble Secondary Action Panel (No blur, no preview)
// ---------------------------------------------------------------------------

let suppressNextFeedClick = false;

function getSelectedTextInsideBubble(bubbleEl) {
  if (!bubbleEl || typeof window.getSelection !== "function") return "";
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return "";
  try {
    const range = sel.getRangeAt(0);
    if (!bubbleEl.contains(range.commonAncestorContainer)) return "";
    return sel.toString().trim();
  } catch {
    return "";
  }
}

function selectBubbleTextOnly(bubbleEl) {
  if (!bubbleEl || typeof document.createRange !== "function" || typeof window.getSelection !== "function") {
    return;
  }
  try {
    const sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    const targetNode = bubbleEl.querySelector(".msg-text") || bubbleEl;
    const range = document.createRange();
    if (targetNode === bubbleEl) {
      // Exclude any leading quote-ref block so ONLY this message's own text is boxed/selected
      const children = Array.from(bubbleEl.childNodes).filter(
        (n) => !(n.nodeType === 1 && n.classList?.contains("msg-quote-ref"))
      );
      if (children.length === 0) return;
      range.setStartBefore(children[0]);
      range.setEndAfter(children[children.length - 1]);
    } else {
      range.selectNodeContents(targetNode);
    }
    sel.addRange(range);
  } catch {
    // ignore browser selection errors
  }
}

function updateBubbleCopyTileLabel() {
  if (!state.bubbleMenu?.bubbleEl) return;
  const copyTile = document.querySelector('#bubbleActionGrid [data-bubble-act="copy"] span');
  if (!copyTile) return;
  const msg = findActiveRoomMessage(state.bubbleMenu.msgId);
  const fullLen = (msg?.content || "").trim().length;
  const selText = getSelectedTextInsideBubble(state.bubbleMenu.bubbleEl);
  copyTile.textContent =
    selText && fullLen > 0 && selText.length < fullLen ? "复制选中" : "复制全文";
}

function onBubbleMenuDocPointerDown(e) {
  if (!state.bubbleMenu) return;
  const sheet = document.getElementById("bubbleActionSheet");
  if (sheet && sheet.contains(e.target)) return;
  // Allow tapping/dragging selection handles inside the active bubble without dismissing the panel
  if (state.bubbleMenu.bubbleEl && state.bubbleMenu.bubbleEl.contains(e.target)) return;
  closeBubbleActionMenu();
}

function closeBubbleActionMenu() {
  if (state.bubbleMenu?.bubbleEl) {
    state.bubbleMenu.bubbleEl.classList.remove("is-menu-target");
  }
  state.bubbleMenu = null;
  document.removeEventListener("pointerdown", onBubbleMenuDocPointerDown, true);
  document.removeEventListener("selectionchange", updateBubbleCopyTileLabel);
  try {
    window.getSelection()?.removeAllRanges();
  } catch {}
  const backdrop = document.getElementById("bubbleMenuBackdrop");
  const sheet = document.getElementById("bubbleActionSheet");
  if (backdrop) backdrop.hidden = true;
  if (sheet) sheet.hidden = true;
}

function openBubbleActionMenu(msgId, bubbleEl) {
  const msg = findActiveRoomMessage(msgId);
  if (!msg || !bubbleEl) return;
  closeBubbleActionMenu();

  bubbleEl.classList.add("is-menu-target");
  state.bubbleMenu = { msgId, mode: state.chatMode, bubbleEl };

  const isPlaying = state.ttsPlayingId === msg.id;
  const isUser = msg.role === "user";
  const grid = document.getElementById("bubbleActionGrid");
  const sheet = document.getElementById("bubbleActionSheet");
  const backdrop = document.getElementById("bubbleMenuBackdrop");
  if (!grid || !sheet || !backdrop) return;

  const tiles = [
    {
      action: "tts",
      icon: isPlaying ? "pause" : "volume",
      label: isPlaying ? "暂停播放" : "转语音播放",
      cls: "is-accent"
    },
    {
      action: "copy",
      icon: "copy",
      label: "复制全文",
      cls: ""
    },
    isUser
      ? { action: "edit", icon: "edit", label: "编辑重发", cls: "" }
      : { action: "regen", icon: "refresh", label: "重新生成", cls: "" },
    {
      action: "quote",
      icon: "reply",
      label: "引用回复",
      cls: ""
    },
    {
      action: "memory",
      icon: "bookmark",
      label: "存入记忆",
      cls: ""
    },
    {
      action: "delete",
      icon: "trash",
      label: "删除消息",
      cls: "is-danger"
    }
  ];

  grid.innerHTML =
    tiles
      .map(
        (t) => `<button type="button" class="bubble-act-tile ${t.cls}" role="menuitem" data-bubble-act="${escapeHtml(t.action)}">
        ${svgIcon(t.icon)}
        <span>${escapeHtml(t.label)}</span>
      </button>`
      )
      .join("") +
    (!isUser
      ? `<button type="button" class="bubble-act-strip" role="menuitem" data-bubble-act="regen-brief">
          ${svgIcon("sparkles")}
          <span>换短句无动作重说</span>
        </button>`
      : "");

  backdrop.hidden = false;
  sheet.hidden = false;

  // Smart positioning near the pressed bubble while keeping its text clearly visible
  const rect = bubbleEl.getBoundingClientRect();
  const sheetHeight = sheet.offsetHeight || 176;
  const vh = window.innerHeight;
  let topPos = rect.bottom + 10;
  if (topPos + sheetHeight > vh - 16) {
    topPos = rect.top - sheetHeight - 10;
  }
  if (topPos < 64) {
    topPos = Math.max(64, vh - sheetHeight - 16);
  }
  sheet.style.top = `${Math.round(topPos)}px`;
  sheet.style.bottom = "auto";

  // Select ONLY this single bubble's text (never the rest of the screen!)
  requestAnimationFrame(() => {
    if (state.bubbleMenu?.bubbleEl === bubbleEl) {
      selectBubbleTextOnly(bubbleEl);
      updateBubbleCopyTileLabel();
    }
  });
  document.addEventListener("pointerdown", onBubbleMenuDocPointerDown, true);
  document.addEventListener("selectionchange", updateBubbleCopyTileLabel);
}

async function deleteSingleMessage(msgId) {
  if (isAnyStreaming()) {
    showToast("模型正在生成，请先停止");
    return;
  }
  if (state.chatMode === "group") {
    const group = state.activeGroup;
    if (!group) return;
    const nextMsgs = (group.messages || []).filter((m) => m.id !== msgId);
    if (nextMsgs.length === group.messages.length) return;
    try {
      const res = await api(`/api/groups/${encodeURIComponent(group.id)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: nextMsgs, baseMessageSeq: group.messageSeq, historyEpoch: group.historyEpoch })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.group) {
        showToast(data.error || "删除消息失败");
        return;
      }
      state.activeGroup = data.group;
      renderGroupFeed();
      renderGroupUtilityBar();
      loadSocialHub({ silent: true }).catch(() => undefined);
      showToast("已删除该条群聊消息");
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) showToast(`删除失败：${err.message || err}`);
    }
    return;
  }

  const session = currentSession();
  if (!session) return;
  const idx = session.messages.findIndex((m) => m.id === msgId);
  if (idx < 0) return;
  const synced = await mutateCloudSession(session, {
    type: "delete",
    messageId: msgId,
    baseRevision: Number(session.revision) || 0,
    historyEpoch: Number(session.historyEpoch) || 0
  });
  if (!synced.ok) return;
  if (synced.skipped) {
    session.messages.splice(idx, 1);
    if (
      session.summarizedUpToMessageId &&
      !session.messages.some((m) => m.id === session.summarizedUpToMessageId)
    ) {
      session.rollingSummary = "";
      session.rollingSummaryUpdatedAt = "";
      session.summarizedCount = 0;
      session.summarizedUpToMessageId = "";
    }
    session.updatedAt = Date.now();
    session.messageCount = session.messages.length;
    session.lastPreview = computeLastPreview(session.messages);
    saveSessions();
    queueSessionCloudSave(session);
  }
  renderSessionMenu();
  renderChatFeed();
  showToast("已删除该条消息");
}

async function regenerateGroupAssistantMessage(msg, opts = {}) {
  const group = state.activeGroup;
  if (!group || !msg || isAnyStreaming()) return;
  const idx = (group.messages || []).findIndex((m) => m.id === msg.id);
  if (idx < 0) return;
  const trimmed = group.messages.slice(0, idx);
  try {
    const res = await api(`/api/groups/${encodeURIComponent(group.id)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: trimmed, baseMessageSeq: group.messageSeq, historyEpoch: group.historyEpoch })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.group) {
      showToast(data.error || "重置消息失败");
      return;
    }
    state.activeGroup = data.group;
    renderGroupFeed();
    await sendGroupChatMessage({
      continueOnly: true,
      targetSpeakerId: msg.speakerPersonaId || "",
      ...(opts.styleHint ? { styleHint: opts.styleHint } : {})
    });
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) showToast(`重新生成失败：${err.message || err}`);
  }
}

async function editAndResendGroupUserMessage(msg) {
  const group = state.activeGroup;
  if (!group || !msg || isAnyStreaming()) return;
  const idx = (group.messages || []).findIndex((m) => m.id === msg.id);
  if (idx < 0) return;
  const trimmed = group.messages.slice(0, idx);
  try {
    const res = await api(`/api/groups/${encodeURIComponent(group.id)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: trimmed, baseMessageSeq: group.messageSeq, historyEpoch: group.historyEpoch })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.group) {
      showToast(data.error || "撤回消息失败");
      return;
    }
    state.activeGroup = data.group;
    renderGroupFeed();
    const input = document.getElementById("chatInput");
    if (input) {
      input.value = msg.content || "";
      autoResizeChatInput();
      input.focus();
    }
    showToast("已载入输入框，修改后发送即可重发");
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) showToast(`操作失败：${err.message || err}`);
  }
}

async function handleBubbleAction(action) {
  const menu = state.bubbleMenu;
  if (!menu) return;
  const msg = findActiveRoomMessage(menu.msgId);
  const selectedSubtext = getSelectedTextInsideBubble(menu.bubbleEl);
  closeBubbleActionMenu();
  if (!msg) return;

  if (action === "tts") {
    if (!(msg.content || "").trim()) {
      showToast("这条消息没有可朗读的文字");
      return;
    }
    await toggleMessageTts(msg);
  } else if (action === "copy") {
    const fullText = msg.content || "";
    const isPartial =
      selectedSubtext && fullText.trim().length > 0 && selectedSubtext.length < fullText.trim().length;
    const textToCopy = isPartial ? selectedSubtext : fullText;
    try {
      await navigator.clipboard.writeText(textToCopy);
      showToast(isPartial ? "已复制选中文本" : "已复制全文");
    } catch {
      showToast("复制失败，请重试");
    }
  } else if (action === "regen") {
    if (state.chatMode === "group") await regenerateGroupAssistantMessage(msg);
    else await regenerateMessage(msg.id);
  } else if (action === "regen-brief") {
    if (state.chatMode === "group") {
      await regenerateGroupAssistantMessage(msg, { styleHint: "brief_no_stage" });
    } else {
      await regenerateMessage(msg.id, { styleHint: "brief_no_stage" });
    }
  } else if (action === "edit") {
    if (state.chatMode === "group") await editAndResendGroupUserMessage(msg);
    else editAndResend(msg.id);
  } else if (action === "quote") {
    setQuotedMessage(msg);
  } else if (action === "memory") {
    const targetPid =
      state.chatMode === "group" && msg.speakerPersonaId
        ? msg.speakerPersonaId
        : state.activePersonaId;
    const who =
      msg.role === "user" ? "我" : msg.speakerName || personaDisplayName(targetPid);
    state.memoryDraftContext = null;
    openMemoryModal({
      targetPersonaId: targetPid,
      title: `${localStampNow()} ${who}的对话片段`,
      layer: "journal",
      tags: state.chatMode === "group" ? ["群聊", state.activeGroup?.name || "片段"] : ["对话片段", "手机端"],
      content: msg.content || ""
    });
  } else if (action === "delete") {
    await deleteSingleMessage(msg.id);
  }
}

// ---------------------------------------------------------------------------
// Group Create / Settings Modal
// ---------------------------------------------------------------------------

function clearGroupAvatarDraft() {
  if (state.groupAvatarDraft.previewUrl) {
    try {
      URL.revokeObjectURL(state.groupAvatarDraft.previewUrl);
    } catch {}
  }
  state.groupAvatarDraft = { blob: null, previewUrl: "", clearRequested: false };
}

function renderGroupAvatarEditor(existingGroup = null) {
  const previewEl = document.getElementById("grpAvatarPreview");
  const clearBtn = document.getElementById("btnClearGroupAvatar");
  if (!previewEl) return;

  const draft = state.groupAvatarDraft;
  const selectedMembers = Array.from(
    document.querySelectorAll('#grpMemberPicker input[name="grpMember"]:checked')
  ).map((el) => el.value);
  const fallbackMembers =
    selectedMembers.length > 0
      ? selectedMembers
      : existingGroup?.memberPersonaIds || (state.personas || []).slice(0, 4).map((p) => p.id);

  if (draft.previewUrl) {
    previewEl.innerHTML = `<img src="${escapeHtml(draft.previewUrl)}" alt="群头像预览" />`;
    if (clearBtn) clearBtn.hidden = false;
    return;
  }
  if (!draft.clearRequested && existingGroup?.avatarSha256) {
    const src = groupAvatarUrl(existingGroup.avatarSha256);
    if (src) {
      previewEl.innerHTML = `<img src="${escapeHtml(src)}" alt="当前群头像" />`;
      if (clearBtn) clearBtn.hidden = false;
      return;
    }
  }
  previewEl.innerHTML = renderGroupCollageHtml(fallbackMembers);
  if (clearBtn) clearBtn.hidden = true;
}

function openGroupModal(existingGroup = null) {
  clearGroupAvatarDraft();
  const isEdit = Boolean(existingGroup);
  document.getElementById("grpEditId").value = isEdit ? existingGroup.id : "";
  document.getElementById("groupModalTitle").textContent = isEdit ? "群聊设置" : "发起群聊";
  document.getElementById("btnSaveGroup").textContent = isEdit ? "保存设置" : "创建群聊";
  document.getElementById("grpName").value = isEdit ? existingGroup.name || "" : "";
  document.getElementById("grpScenePrompt").value = isEdit ? existingGroup.scenePrompt || "" : "";
  document.getElementById("grpMaxSpeakers").value = String(isEdit ? existingGroup.maxSpeakersPerTurn || 2 : 2);
  document.querySelectorAll("[data-group-privacy]").forEach(input => {
    input.checked = isEdit && existingGroup.privacy?.[input.dataset.groupPrivacy] === true;
  });
  document.getElementById("grpPinned").checked = isEdit ? Boolean(existingGroup.pinned) : false;
  document.getElementById("grpEditDangerActions").hidden = !isEdit;
  document.getElementById("groupError").hidden = true;

  const selected = new Set(
    isEdit
      ? existingGroup.memberPersonaIds || []
      : (state.personas || []).slice(0, Math.min(3, (state.personas || []).length)).map((p) => p.id)
  );
  const picker = document.getElementById("grpMemberPicker");
  const list = state.socialHub?.friends || state.personas || [];
  picker.innerHTML = list
    .map((p) => {
      const checked = selected.has(p.id);
      return `<label class="group-member-opt ${checked ? "is-checked" : ""}">
        <input type="checkbox" name="grpMember" value="${escapeHtml(p.id)}" ${checked ? "checked" : ""} />
        <span class="group-member-opt-name">${escapeHtml(p.displayName || p.name)}</span>
      </label>`;
    })
    .join("");
  renderGroupAvatarEditor(existingGroup);
  openModal("groupModal");
}

function closeGroupModal() {
  clearGroupAvatarDraft();
  closeModal("groupModal");
}

// ---------------------------------------------------------------------------
// Per-Persona Directed Relationship Graph Modal (Auto-Summarized + User Bond)
// ---------------------------------------------------------------------------

function socialLockLabel(link) {
  const icon = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0${link.locked ? "v3" : ""}M12 14v3"/></svg>`;
  return icon + (link.locked ? " 已锁定" : " 已解锁");
}

function socialSource(link) {
  return link.source === "group-ai" ? "群聊 AI" : link.source === "import" ? "导入" : "人工";
}

async function openSocialGraphModal(personaId) {
  const targetPid = personaId || state.activePersonaId || state.personas[0]?.id || "";
  if (!targetPid) {
    showToast("暂无可用人设");
    return;
  }
  state.socialGraphUi.personaId = targetPid;
  const fold = document.getElementById("sgManualFold");
  if (fold) fold.open = false;
  openModal("socialGraphModal");
  await loadSocialGraphForModal(targetPid);
}

function closeSocialGraphModal() {
  closeModal("socialGraphModal");
}

async function loadSocialGraphForModal(personaId) {
  state.socialGraphUi.personaId = personaId;
  state.socialGraphUi.proposals = [];
  state.socialGraphUi.conflict = "";
  state.socialGraphUi.loading = true;
  renderSocialGraphModal();
  try {
    const res = await api(`/api/social-links?personaId=${encodeURIComponent(personaId)}`);
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.socialGraph) {
      if (state.socialGraphUi.personaId !== personaId) return;
      state.socialGraphUi.deletedRevisions = data.deletedRevisions || {};
      state.socialGraphUi.links = Array.isArray(data.socialGraph.links) ? data.socialGraph.links : [];
      state.socialGraphUi.relationship = data.relationship || null;
    } else {
      state.socialGraphUi.links = [];
      state.socialGraphUi.relationship = null;
    }
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) showToast(`读取关系网失败：${err.message || err}`);
    state.socialGraphUi.links = [];
    state.socialGraphUi.relationship = null;
  } finally {
    state.socialGraphUi.loading = false;
    renderSocialGraphModal();
    resetSocialGraphForm();
  }
}

async function autoSummarizeSocialGraphForModal() {
  const pid = state.socialGraphUi.personaId;
  if (!pid || state.socialGraphUi.summarizing) return;
  state.socialGraphUi.summarizing = true;
  renderSocialGraphModal();
  try {
    const res = await api("/api/social-links/auto-summarize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ personaId: pid })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(data.error || "自动总结关系失败");
      return;
    }
    if (pid !== state.socialGraphUi.personaId) return;
    state.socialGraphUi.proposals = data.proposals || [];
    if (!state.socialGraphUi.proposals.length) showToast("没有可应用的建议，关系未更改");
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) showToast(`总结失败：${err.message || err}`);
  } finally {
    state.socialGraphUi.summarizing = false;
    renderSocialGraphModal();
  }
}

function resetSocialGraphForm() {
  const sel = document.getElementById("sgTargetPersona");
  const rel = document.getElementById("sgRelationLabel");
  const call = document.getElementById("sgCallsign");
  const fam = document.getElementById("sgFamiliarity");
  const famVal = document.getElementById("sgFamiliarityVal");
  const att = document.getElementById("sgAttitude");
  const err = document.getElementById("sgError");
  if (rel) rel.value = "";
  if (call) call.value = "";
  if (fam) fam.value = "65";
  if (famVal) famVal.textContent = "65";
  if (att) att.value = "";
  if (err) err.hidden = true;
  if (sel && sel.options.length > 0) sel.selectedIndex = 0;
}

function renderSocialGraphModal() {
  const tabsEl = document.getElementById("sgPersonaTabs");
  const bondEl = document.getElementById("sgUserBondCard");
  const listEl = document.getElementById("sgLinksList");
  const targetSel = document.getElementById("sgTargetPersona");
  const hintEl = document.getElementById("sgIsolationHint");
  const autoBtn = document.getElementById("btnSgAutoSummarize");
  const autoLabel = document.getElementById("btnSgAutoLabel");
  const currentPid = state.socialGraphUi.personaId;
  const allPersonas = state.socialHub?.friends || state.personas || [];
  const currentName = personaDisplayName(currentPid);

  if (autoBtn) autoBtn.disabled = state.socialGraphUi.summarizing || state.socialGraphUi.loading;
  if (autoLabel) autoLabel.textContent = state.socialGraphUi.summarizing ? "总结中…" : "AI 从群聊总结";

  if (hintEl) {
    hintEl.textContent = state.socialGraphUi.conflict || `「${currentName}」的人工编辑默认锁定。仅已授权的群可自动更新未锁定关系。`;
  }
  if (tabsEl) {
    tabsEl.innerHTML = allPersonas
      .map(
        (p) => `<button type="button" class="chip chip-xs ${p.id === currentPid ? "active" : ""}" data-sg-persona="${escapeHtml(p.id)}">${escapeHtml(p.displayName || p.name)}</button>`
      )
      .join("");
  }

  // Render User <-> Persona bond card at the top!
  if (bondEl) {
    const fallbackRel =
      state.socialGraphUi.relationship ||
      (currentPid === state.activePersonaId ? state.vault?.persona?.relationship : null) ||
      allPersonas.find((p) => p.id === currentPid)?.relationship ||
      null;
    const relLabel = fallbackRel?.relationshipLabel || "专属伴侣";
    const intimacy = Math.max(0, Math.min(100, Number(fallbackRel?.intimacy) || 0));
    const mood = fallbackRel?.mood ? String(fallbackRel.mood).trim() : "";
    const impression = fallbackRel?.impression ? String(fallbackRel.impression).trim() : "";
    bondEl.innerHTML = `
      <div class="sg-user-bond-head">
        <span class="sg-user-bond-title">${svgIcon("heart")}<span>${escapeHtml(currentName)} → 你（用户羁绊）</span></span>
        <span class="hub-badge is-bond">${escapeHtml(relLabel)} · ${intimacy}/100</span>
      </div>
      <div class="sg-user-bond-bar" aria-hidden="true"><div class="sg-user-bond-fill" style="width:${intimacy}%"></div></div>
      ${mood ? `<div class="sg-link-callsign">此刻心境：${escapeHtml(mood)}</div>` : ""}
      ${impression ? `<p class="sg-user-bond-impression">${escapeHtml(impression)}</p>` : `<p class="sg-user-bond-impression">你们之间的羁绊会在日常私聊与共同经历中自然生长。</p>`}
    `;
  }

  const others = allPersonas.filter((p) => p.id !== currentPid);
  if (targetSel) {
    const prevVal = targetSel.value;
    targetSel.innerHTML = others.length
      ? others
          .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.displayName || p.name)}</option>`)
          .join("")
      : `<option value="">（还没有其他好友人设）</option>`;
    if (prevVal && others.some((p) => p.id === prevVal)) targetSel.value = prevVal;
    targetSel.disabled = others.length === 0;
  }

  if (!listEl) return;
  if (state.socialGraphUi.loading) {
    listEl.innerHTML = `<p class="form-hint">正在读取 ${escapeHtml(currentName)} 的关系网…</p>`;
    return;
  }
  const preview = document.getElementById("sgPreview");
  const proposals = state.socialGraphUi.proposals || [];
  if (preview) {
    preview.hidden = !proposals.length;
    preview.innerHTML = proposals.length ? `<strong>建议变更 · 勾选后应用</strong>${proposals.map((p, i) =>
      `<label class="sg-link-card"><input type="checkbox" value="${i}"> ${escapeHtml(personaDisplayName(p.targetPersonaId))} · ${escapeHtml(p.relationLabel)} · 熟悉 ${Number(p.familiarity)}/100
        <br>${escapeHtml(p.callsign || "")} ${escapeHtml(p.attitude || "")}</label>`).join("")}
      <button type="button" class="btn-primary" data-apply>确认应用</button><button type="button" class="btn-ghost" data-cancel>取消</button>` : "";
  }
  const links = state.socialGraphUi.links || [];
  if (links.length === 0) {
    listEl.innerHTML = `<p class="form-hint">「${escapeHtml(currentName)}」暂时还没有群聊总结出的人设关系。可手动添加，或点「AI 从群聊总结」预览建议。</p>`;
    return;
  }
  listEl.innerHTML = links
    .map((l) => {
      const targetName = personaDisplayName(l.targetPersonaId);
      return `<div class="sg-link-card">
        <div class="sg-link-head">
          <div class="sg-link-title">
            <strong>${escapeHtml(currentName)} → ${escapeHtml(targetName)}</strong>
            <span class="hub-badge is-group">${escapeHtml(l.relationLabel)}</span>
            <span class="hub-badge mono">熟悉 ${l.familiarity}/100</span>
            ${l.callsign ? `<span class="sg-link-callsign">称呼「${escapeHtml(l.callsign)}」</span>` : ""}
          </div>
          <div class="sg-link-actions">
            <span class="hub-badge">${socialSource(l)}</span>
            <button type="button" class="btn-ghost btn-xs" data-sg-lock="${escapeHtml(l.targetPersonaId)}" title="${l.locked ? "解锁" : "锁定"}">${socialLockLabel(l)}</button>
            <button type="button" class="btn-ghost btn-xs" data-sg-edit="${escapeHtml(l.targetPersonaId)}">微调</button>
            <button type="button" class="btn-ghost btn-xs danger-text" data-sg-del="${escapeHtml(l.targetPersonaId)}">移除</button>
          </div>
        </div>
        ${l.attitude ? `<p class="sg-link-attitude">${escapeHtml(l.attitude)}</p>` : ""}
      </div>`;
    })
    .join("");
}

async function saveSocialGraphLinks(op, targetPersonaId, link, proposals) {
  const pid = state.socialGraphUi.personaId;
  if (!pid || state.socialGraphUi.saving) return;
  state.socialGraphUi.saving = true;
  const btn = document.getElementById("btnSgSaveLink");
  if (btn) btn.disabled = true;
  try {
    const current = state.socialGraphUi.links.find(l => l.targetPersonaId === targetPersonaId);
    const baseRevision = current?.revision ?? state.socialGraphUi.deletedRevisions?.[targetPersonaId] ?? 0;
    const res = await api(proposals ? "/api/social-links/auto-summarize" : "/api/social-links", {
      method: proposals ? "POST" : "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(proposals ? { personaId: pid, action: "apply", proposals } :
        { personaId: pid, mutation: { op, targetPersonaId, link, mutationId: uid("social"), baseRevision } })
    });
    const data = await res.json().catch(() => ({}));
    if (pid !== state.socialGraphUi.personaId) return;
    if (!res.ok || !data.socialGraph) {
      if (res.status === 409) {
        await loadSocialGraphForModal(pid);
        state.socialGraphUi.conflict = data.error || "关系版本冲突，已刷新";
        renderSocialGraphModal();
      }
      const errEl = document.getElementById("sgError");
      if (errEl) {
        errEl.textContent = data.error || "保存关系网失败";
        errEl.hidden = false;
      }
      return;
    }
    if (op === "delete") (state.socialGraphUi.deletedRevisions ||= {})[targetPersonaId] = baseRevision + 1;
    state.socialGraphUi.conflict = "";
    state.socialGraphUi.proposals = [];
    state.socialGraphUi.links = data.socialGraph.links || [];
    if (state.vault && pid === state.activePersonaId) {
      state.vault.socialGraph = data.socialGraph;
    }
    renderSocialGraphModal();
    resetSocialGraphForm();
    loadSocialHub({ silent: true }).catch(() => undefined);
    showToast("关系网已同步到云端");
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) showToast(`保存失败：${err.message || err}`);
  } finally {
    state.socialGraphUi.saving = false;
    if (btn) btn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Group Memory Distill Modal (Save shared group memories into chosen members)
// ---------------------------------------------------------------------------

async function openGroupMemoryModal() {
  const g = state.activeGroup;
  if (!g) return;
  if ((g.messages || []).length === 0) {
    showToast("先在群里聊几句，再提炼群聊回忆吧~");
    return;
  }
  state.groupMemoryUi.groupId = g.id;
  state.groupMemoryUi.selectedIds = new Set(g.memberPersonaIds || []);
  const picker = document.getElementById("gmTargetPersonas");
  if (picker) {
    picker.innerHTML = (g.memberPersonaIds || [])
      .map(
        (pid) => `<label class="group-member-opt is-checked">
          <input type="checkbox" name="gmTarget" value="${escapeHtml(pid)}" checked />
          <span class="group-member-opt-name">${escapeHtml(personaDisplayName(pid))}</span>
        </label>`
      )
      .join("");
  }
  document.getElementById("gmTitle").value = `群聊回顾 · ${g.name}`;
  document.getElementById("gmMood").value = "热闹开心";
  document.getElementById("gmTags").value = `群聊, ${g.name}`;
  document.getElementById("gmContent").value = "正在用 AI 提炼本场群聊回忆…";
  document.getElementById("gmError").hidden = true;
  openModal("groupMemoryModal");
  await draftGroupMemoryWithAi();
}

function closeGroupMemoryModal() {
  closeModal("groupMemoryModal");
}

async function draftGroupMemoryWithAi() {
  const gid = state.groupMemoryUi.groupId;
  if (!gid || state.groupMemoryUi.drafting) return;
  state.groupMemoryUi.drafting = true;
  const btn = document.getElementById("btnGmRedraft");
  if (btn) btn.disabled = true;
  try {
    const res = await api(`/api/groups/${encodeURIComponent(gid)}/summarize-memory`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}"
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.draft) {
      document.getElementById("gmTitle").value = data.draft.title || "";
      document.getElementById("gmMood").value = data.draft.mood || "";
      document.getElementById("gmTags").value = (data.draft.tags || []).join(", ");
      document.getElementById("gmContent").value = data.draft.content || "";
    }
  } catch (err) {
    if (!(err instanceof AuthRequiredError)) showToast(`提炼失败：${err.message || err}`);
  } finally {
    state.groupMemoryUi.drafting = false;
    if (btn) btn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Wire Social Hub, Group Chat, Relationship Graph & Long-Press Events
// ---------------------------------------------------------------------------

function setupSocialAndLongPressEvents() {
  document.getElementById("btnBackToHub")?.addEventListener("click", enterSocialHub);
  document.getElementById("btnOpenSocialGraph")?.addEventListener("click", () => openSocialGraphModal());
  document.getElementById("btnOpenSocialGraphProfile")?.addEventListener("click", () => openSocialGraphModal());
  document.getElementById("btnCreateGroupHub")?.addEventListener("click", () => openGroupModal(null));

  document.getElementById("hubSearchInput")?.addEventListener("input", (e) => {
    state.hubQuery = e.target.value;
    renderSocialHub();
  });

  document.getElementById("hubFilterPills")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-hub-filter]");
    if (!btn) return;
    state.hubFilter = btn.dataset.hubFilter;
    renderSocialHub();
  });

  document.getElementById("socialFriendStrip")?.addEventListener("click", (e) => {
    if (e.target.closest("[data-open-social-graph]")) {
      openSocialGraphModal();
      return;
    }
    const dmBtn = e.target.closest("[data-open-dm]");
    if (dmBtn) openFriendDm(dmBtn.dataset.openDm);
  });

  document.getElementById("socialHubList")?.addEventListener("click", (e) => {
    const editNoteBtn = e.target.closest("[data-edit-hub-note]");
    if (editNoteBtn) {
      e.stopPropagation();
      openHubNoteModal(editNoteBtn.dataset.editHubNote);
      return;
    }
    if (e.target.closest("[data-trigger-create-group]")) {
      openGroupModal(null);
      return;
    }
    const grpBtn = e.target.closest("[data-open-group]");
    if (grpBtn) {
      openGroupRoom(grpBtn.dataset.openGroup);
      return;
    }
    const dmBtn = e.target.closest("[data-open-dm]");
    if (dmBtn) openFriendDm(dmBtn.dataset.openDm);
  });

  document.getElementById("socialHubList")?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (e.target.closest("button")) return;
    const dmBtn = e.target.closest("[data-open-dm]");
    if (dmBtn) {
      e.preventDefault();
      openFriendDm(dmBtn.dataset.openDm);
    }
  });

  document.getElementById("btnCloseHubNote")?.addEventListener("click", closeHubNoteModal);
  document.getElementById("btnCancelHubNote")?.addEventListener("click", closeHubNoteModal);
  document.getElementById("btnClearHubNote")?.addEventListener("click", () => {
    const input = document.getElementById("hubNoteInput");
    if (input) input.value = "";
    if (state.editingHubNotePersonaId) {
      setHubFriendNote(state.editingHubNotePersonaId, "");
      closeHubNoteModal();
      renderSocialHub();
      showToast("已清空该好友备注");
    }
  });
  document.getElementById("hubNoteModal")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeHubNoteModal();
  });
  document.getElementById("hubNoteForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const pid = state.editingHubNotePersonaId;
    if (!pid) return;
    const input = document.getElementById("hubNoteInput");
    const saved = setHubFriendNote(pid, input ? input.value : "");
    closeHubNoteModal();
    renderSocialHub();
    showToast(saved ? "备注已更新（仅当前手机端展示）" : "已清空该好友备注");
  });

  document.getElementById("dmGroupSyncBar")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-jump-group]");
    if (btn) openGroupRoom(btn.dataset.jumpGroup);
  });

  document.getElementById("groupMentionStrip")?.addEventListener("click", (e) => {
    const pill = e.target.closest("[data-mention-name]");
    if (!pill) return;
    const name = pill.dataset.mentionName;
    const input = document.getElementById("chatInput");
    if (!input || !name) return;
    const prefix = input.value && !/\s$/.test(input.value) ? " " : "";
    input.value = `${input.value}${prefix}@${name} `;
    autoResizeChatInput();
    input.focus();
  });

  document.getElementById("btnGroupContinue")?.addEventListener("click", () => {
    sendGroupChatMessage({ continueOnly: true });
  });
  document.getElementById("btnGroupMemory")?.addEventListener("click", openGroupMemoryModal);
  document.getElementById("btnGroupSettings")?.addEventListener("click", () => {
    if (state.activeGroup) openGroupModal(state.activeGroup);
  });
  document.getElementById("btnClearQuote")?.addEventListener("click", clearQuotedMessage);

  // --- Clean 3x2 Long-Press & Right-Click on Chat Bubbles -------------------
  const chatFeed = document.getElementById("chatFeed");
  if (chatFeed) {
    let lpTimer = 0;
    let lpPressTimer = 0;
    let lpStartX = 0;
    let lpStartY = 0;
    let lpBubble = null;
    let lpMsgId = "";

    const clearLp = () => {
      if (lpTimer) {
        clearTimeout(lpTimer);
        lpTimer = 0;
      }
      if (lpPressTimer) {
        clearTimeout(lpPressTimer);
        lpPressTimer = 0;
      }
      if (lpBubble) {
        lpBubble.classList.remove("is-pressing");
        lpBubble = null;
      }
      lpMsgId = "";
    };

    chatFeed.addEventListener("pointerdown", (e) => {
      if (e.button && e.button !== 0) return;
      if (e.target.closest("button, a, summary, input, textarea, [data-copy-code]")) return;
      const bubble = e.target.closest(".msg-bubble[data-msg-bubble]");
      if (!bubble) return;
      const msgId = bubble.dataset.msgBubble;
      if (!msgId) return;
      clearLp();
      lpBubble = bubble;
      lpMsgId = msgId;
      lpStartX = e.clientX;
      lpStartY = e.clientY;
      lpPressTimer = setTimeout(() => {
        if (lpBubble) lpBubble.classList.add("is-pressing");
      }, 70);
      lpTimer = setTimeout(() => {
        const targetBubble = lpBubble;
        const targetId = lpMsgId;
        clearLp();
        if (targetBubble && targetId) {
          suppressNextFeedClick = true;
          try {
            if (navigator.vibrate) navigator.vibrate(12);
          } catch {}
          openBubbleActionMenu(targetId, targetBubble);
          setTimeout(() => {
            suppressNextFeedClick = false;
          }, 360);
        }
      }, 380);
    });

    chatFeed.addEventListener("pointermove", (e) => {
      if (!lpTimer) return;
      if (Math.hypot(e.clientX - lpStartX, e.clientY - lpStartY) > 10) {
        clearLp();
      }
    });
    chatFeed.addEventListener("pointerup", clearLp);
    chatFeed.addEventListener("pointercancel", clearLp);
    chatFeed.addEventListener("scroll", () => {
      clearLp();
      if (state.bubbleMenu) closeBubbleActionMenu();
    });
    chatFeed.addEventListener(
      "click",
      (e) => {
        if (suppressNextFeedClick) {
          e.preventDefault();
          e.stopPropagation();
          suppressNextFeedClick = false;
        }
      },
      true
    );
    chatFeed.addEventListener("contextmenu", (e) => {
      const bubble = e.target.closest(".msg-bubble[data-msg-bubble]");
      if (!bubble) return;
      e.preventDefault();
      clearLp();
      openBubbleActionMenu(bubble.dataset.msgBubble, bubble);
    });
  }

  document.getElementById("bubbleMenuBackdrop")?.addEventListener("click", closeBubbleActionMenu);
  document.getElementById("bubbleActionGrid")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-bubble-act]");
    if (!btn) return;
    handleBubbleAction(btn.dataset.bubbleAct);
  });

  // --- Group Modal ----------------------------------------------------------
  document.getElementById("btnCloseGroupModal")?.addEventListener("click", closeGroupModal);
  document.getElementById("btnCancelGroup")?.addEventListener("click", closeGroupModal);
  document.getElementById("groupModal")?.addEventListener("click", (e) => {
    if (e.target.id === "groupModal") closeGroupModal();
  });
  document.getElementById("grpMemberPicker")?.addEventListener("change", (e) => {
    const opt = e.target.closest(".group-member-opt");
    if (opt) opt.classList.toggle("is-checked", Boolean(e.target.checked));
    const editId = document.getElementById("grpEditId")?.value.trim();
    renderGroupAvatarEditor(editId && state.activeGroup?.id === editId ? state.activeGroup : null);
  });
  document.getElementById("btnPickGroupAvatar")?.addEventListener("click", () => {
    const picker = document.getElementById("grpAvatarInput");
    if (picker) {
      picker.value = "";
      picker.click();
    }
  });
  document.getElementById("grpAvatarInput")?.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (!isImageFile(file)) {
      showToast("请选择图片文件作为群头像");
      return;
    }
    try {
      const resized = await resizeImageBlob(file, 512, 0.86);
      clearGroupAvatarDraft();
      state.groupAvatarDraft = {
        blob: resized,
        previewUrl: URL.createObjectURL(resized),
        clearRequested: false
      };
      const editId = document.getElementById("grpEditId")?.value.trim();
      renderGroupAvatarEditor(editId && state.activeGroup?.id === editId ? state.activeGroup : null);
    } catch (err) {
      showToast(`处理头像失败：${err?.message || err}`);
    } finally {
      e.target.value = "";
    }
  });
  document.getElementById("btnClearGroupAvatar")?.addEventListener("click", () => {
    clearGroupAvatarDraft();
    state.groupAvatarDraft.clearRequested = true;
    const editId = document.getElementById("grpEditId")?.value.trim();
    renderGroupAvatarEditor(editId && state.activeGroup?.id === editId ? state.activeGroup : null);
  });
  document.getElementById("groupForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("groupError");
    errEl.hidden = true;
    const editId = document.getElementById("grpEditId").value.trim();
    const memberPersonaIds = Array.from(
      document.querySelectorAll('#grpMemberPicker input[name="grpMember"]:checked')
    ).map((el) => el.value);
    if (memberPersonaIds.length < 2) {
      errEl.textContent = "至少需要选择 2 位群成员";
      errEl.hidden = false;
      return;
    }
    const payload = {
      name: document.getElementById("grpName").value.trim(),
      scenePrompt: document.getElementById("grpScenePrompt").value.trim(),
      memberPersonaIds,
      maxSpeakersPerTurn: Number(document.getElementById("grpMaxSpeakers").value) || 2,
      privacy: Object.fromEntries(Array.from(document.querySelectorAll("[data-group-privacy]"),
        input => [input.dataset.groupPrivacy, input.checked])),
      pinned: document.getElementById("grpPinned").checked
    };
    const btn = document.getElementById("btnSaveGroup");
    btn.disabled = true;
    try {
      const url = editId ? `/api/groups/${encodeURIComponent(editId)}` : "/api/groups";
      const res = await api(url, {
        method: editId ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.group) {
        errEl.textContent = data.error || "保存群聊失败";
        errEl.hidden = false;
        return;
      }
      let finalGroup = data.group;
      // Apply custom group avatar upload or reset if changed
      if (state.groupAvatarDraft.blob) {
        const fd = new FormData();
        fd.append("file", state.groupAvatarDraft.blob, "group-avatar.jpg");
        const avRes = await api(`/api/groups/${encodeURIComponent(finalGroup.id)}/avatar`, {
          method: "POST",
          body: fd
        });
        const avData = await avRes.json().catch(() => ({}));
        if (avRes.ok && avData.group) finalGroup = avData.group;
      } else if (state.groupAvatarDraft.clearRequested && editId) {
        const avRes = await api(`/api/groups/${encodeURIComponent(finalGroup.id)}/avatar`, {
          method: "DELETE"
        });
        const avData = await avRes.json().catch(() => ({}));
        if (avRes.ok && avData.group) finalGroup = avData.group;
      }
      closeGroupModal();
      await loadSocialHub({ silent: true });
      state.activeGroupId = finalGroup.id;
      state.activeGroup = finalGroup;
      state.chatMode = "group";
      storageSet("cs_last_room", `group:${finalGroup.id}`);
      renderChatAll();
      showToast(editId ? "已保存群聊设置" : `已创建群聊「${finalGroup.name}」`);
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) {
        errEl.textContent = `网络错误：${err.message || err}`;
        errEl.hidden = false;
      }
    } finally {
      btn.disabled = false;
    }
  });
  document.getElementById("btnClearGroupMessages")?.addEventListener("click", async () => {
    const editId = document.getElementById("grpEditId").value.trim();
    if (!editId || !window.confirm("清空该群聊的全部消息与前情摘要？")) return;
    try {
      const res = await api(`/api/groups/${encodeURIComponent(editId)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clearMessages: true })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.group) {
        state.activeGroup = data.group;
        closeGroupModal();
        renderChatAll();
        loadSocialHub({ silent: true }).catch(() => undefined);
        showToast("已清空群聊记录");
      }
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) showToast(`清空失败：${err.message || err}`);
    }
  });
  document.getElementById("btnDeleteGroup")?.addEventListener("click", async () => {
    const editId = document.getElementById("grpEditId").value.trim();
    if (!editId || !window.confirm("确认删除此群聊？不会影响任何成员的私有手记与资源库。")) return;
    try {
      const res = await api(`/api/groups/${encodeURIComponent(editId)}`, { method: "DELETE" });
      if (res.ok) {
        closeGroupModal();
        state.activeGroupId = "";
        state.activeGroup = null;
        await loadSocialHub({ silent: true });
        enterSocialHub();
        showToast("已删除群聊");
      }
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) showToast(`删除失败：${err.message || err}`);
    }
  });

  // --- Per-Persona Social Relationship Graph Modal --------------------------
  document.getElementById("btnCloseSocialGraph")?.addEventListener("click", closeSocialGraphModal);
  document.getElementById("socialGraphModal")?.addEventListener("click", (e) => {
    if (e.target.id === "socialGraphModal") closeSocialGraphModal();
  });
  document.getElementById("btnSgAutoSummarize")?.addEventListener("click", autoSummarizeSocialGraphForModal);
  document.getElementById("sgPersonaTabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-sg-persona]");
    if (!btn) return;
    loadSocialGraphForModal(btn.dataset.sgPersona);
  });
  document.getElementById("sgFamiliarity")?.addEventListener("input", (e) => {
    const out = document.getElementById("sgFamiliarityVal");
    if (out) out.textContent = e.target.value;
  });
  document.getElementById("btnSgResetForm")?.addEventListener("click", resetSocialGraphForm);
  document.getElementById("sgPreview")?.addEventListener("click", e => {
    if (e.target.closest("[data-cancel]")) {
      state.socialGraphUi.proposals = [];
      renderSocialGraphModal();
    } else if (e.target.closest("[data-apply]")) {
      const selected = Array.from(e.currentTarget.querySelectorAll("input:checked"), el => state.socialGraphUi.proposals[el.value]);
      if (!selected.length) return showToast("请先勾选建议");
      saveSocialGraphLinks("apply", "", null, selected);
    }
  });
  document.getElementById("sgLinksList")?.addEventListener("click", (e) => {
    const toggle = e.target.closest("[data-sg-lock]");
    if (toggle) {
      const edge = state.socialGraphUi.links.find(l => l.targetPersonaId === toggle.dataset.sgLock);
      if (edge) saveSocialGraphLinks(edge.locked ? "unlock" : "lock", edge.targetPersonaId);
      return;
    }
    const editBtn = e.target.closest("[data-sg-edit]");
    if (editBtn) {
      const link = (state.socialGraphUi.links || []).find(
        (l) => l.targetPersonaId === editBtn.dataset.sgEdit
      );
      if (link) {
        const fold = document.getElementById("sgManualFold");
        if (fold) fold.open = true;
        document.getElementById("sgTargetPersona").value = link.targetPersonaId;
        document.getElementById("sgRelationLabel").value = link.relationLabel || "";
        document.getElementById("sgCallsign").value = link.callsign || "";
        document.getElementById("sgFamiliarity").value = String(link.familiarity ?? 65);
        document.getElementById("sgFamiliarityVal").textContent = String(link.familiarity ?? 65);
        document.getElementById("sgAttitude").value = link.attitude || "";
      }
      return;
    }
    const delBtn = e.target.closest("[data-sg-del]");
    if (delBtn) {
      saveSocialGraphLinks("delete", delBtn.dataset.sgDel);
    }
  });
  document.getElementById("sgAddForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("sgError");
    errEl.hidden = true;
    const targetPersonaId = document.getElementById("sgTargetPersona").value;
    const relationLabel = document.getElementById("sgRelationLabel").value.trim();
    const callsign = document.getElementById("sgCallsign").value.trim();
    const familiarity = Number(document.getElementById("sgFamiliarity").value || 50);
    const attitude = document.getElementById("sgAttitude").value.trim();
    if (!targetPersonaId) {
      errEl.textContent = "请先创建至少 2 位人设后再添加关系";
      errEl.hidden = false;
      return;
    }
    if (!relationLabel) {
      errEl.textContent = "请填写关系标签";
      errEl.hidden = false;
      return;
    }
    await saveSocialGraphLinks("upsert", targetPersonaId, { relationLabel, callsign, familiarity, attitude });
  });

  // --- Group Memory Distill Modal -------------------------------------------
  document.getElementById("btnCloseGroupMemory")?.addEventListener("click", closeGroupMemoryModal);
  document.getElementById("btnGmCancel")?.addEventListener("click", closeGroupMemoryModal);
  document.getElementById("groupMemoryModal")?.addEventListener("click", (e) => {
    if (e.target.id === "groupMemoryModal") closeGroupMemoryModal();
  });
  document.getElementById("btnGmRedraft")?.addEventListener("click", draftGroupMemoryWithAi);
  document.getElementById("gmTargetPersonas")?.addEventListener("change", (e) => {
    const opt = e.target.closest(".group-member-opt");
    if (opt) opt.classList.toggle("is-checked", Boolean(e.target.checked));
  });
  document.getElementById("groupMemoryForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("gmError");
    errEl.hidden = true;
    const targetIds = Array.from(
      document.querySelectorAll('#gmTargetPersonas input[name="gmTarget"]:checked')
    ).map((el) => el.value);
    if (targetIds.length === 0) {
      errEl.textContent = "请至少选择 1 位成员存入回忆";
      errEl.hidden = false;
      return;
    }
    const title = document.getElementById("gmTitle").value.trim();
    const content = document.getElementById("gmContent").value.trim();
    const mood = document.getElementById("gmMood").value.trim();
    const tags = splitTags(document.getElementById("gmTags").value);
    if (!title || !content) {
      errEl.textContent = "标题与正文不能为空";
      errEl.hidden = false;
      return;
    }
    const btn = document.getElementById("btnGmSubmit");
    btn.disabled = true;
    try {
      let okCount = 0;
      for (const pid of targetIds) {
        const res = await api("/api/memories", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            personaId: pid,
            layer: "journal",
            title,
            content,
            mood,
            tags,
            importance: 4
          })
        });
        if (res.ok) okCount += 1;
      }
      if (okCount === 0) {
        errEl.textContent = "存入失败，请稍后重试";
        errEl.hidden = false;
        return;
      }
      closeGroupMemoryModal();
      if (targetIds.includes(state.activePersonaId)) {
        await refreshVault();
      }
      showToast(`已将群聊回忆分别存入 ${okCount} 位成员的手记`);
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) {
        errEl.textContent = `存入失败：${err.message || err}`;
        errEl.hidden = false;
      }
    } finally {
      btn.disabled = false;
    }
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

initThemeStudio({
  resolveWallpaperUrl: (assetId) => {
    const asset = (state.vault?.assets || []).find((a) => a.id === assetId);
    return asset ? blobUrl(asset) : "";
  },
  resolveWallpaperThumbUrl: (assetId) => {
    const asset = (state.vault?.assets || []).find((a) => a.id === assetId);
    return asset ? thumbUrl(asset) : "";
  },
  getWallpaperAssets: () => state.vault?.assets || []
});
setupEvents();
updateEnvironmentInfo();
registerServiceWorker();
checkHealthAndBoot();
