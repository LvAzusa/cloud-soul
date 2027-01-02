const {
  ACCENT_SWATCHES,
  THEME_PRESETS,
  applyThemeSettings,
  buildDefaultTheme,
  getPresetById,
  loadLocalTheme,
  saveLocalTheme
} = window.CloudSoulTheme;

const urlToken = (window.__CS_TOKEN__ || new URLSearchParams(location.search).get("token") || "").trim();

const state = {
  status: null,
  theme: loadLocalTheme(),
  themeSyncedFromServer: false,
  personas: [],
  perPersonaCounts: {},
  workspaceBindings: {},
  devicePersonaSettings: {},
  activePersonaId: null,
  viewingPersonaId: null,
  heroMemories: [],
  heroAssets: [],
  memories: [],
  assets: [],
  filteredAssets: [],
  handoff: null,
  handoffDismissedIds: [],
  memLayer: "",
  memOnlyAuto: false,
  memArchived: false,
  memView: localStorage.getItem("cs_mem_view") || "cards",
  memOrder: localStorage.getItem("cs_mem_order") || "desc",
  assetTag: "",
  assetCategory: "all",
  assetShelfExpanded: localStorage.getItem("cs_desktop_shelf_expanded") !== "false",
  stickerMoodFilter: "全部情绪",
  galleryConfig: { categories: [], stickerMoods: ["开心", "傲娇", "贴贴", "晚安", "吃醋", "害羞", "生气", "委屈"] },
  assetView: localStorage.getItem("cs_asset_view") || "grid",
  autoSyncWrite: localStorage.getItem("cs_auto_sync_write") !== "false",
  pendingFiles: [],
  lightboxIndex: -1,
  syncing: false,
  pwaInfo: null,
  pwaPublic: null,
  pwaDraft: null,
  pwaDirty: false,
  pwaClearPassword: false,
  pwaApprovals: [],
  pwaApprovalsJson: "",
  pwaPendingCount: 0,
  pwaApprovalsLoading: false,
  pwaTestResults: {},
  pwaHealth: null,
  pwaHealthLoading: false,
  pwaOnboardingExpanded: null,
  activeTab: localStorage.getItem("cs_active_tab") || "overview",
  pwaSubFilter: "all",
  voiceAnalyzeFile: null,
  voiceAnalyzeResult: null,
  voiceAnalyzing: false,
  voiceSubModule: localStorage.getItem("cs_voice_module") || "engine",
  desktopPushStatus: { subscriptionCount: 0, devices: [] }
};

const $ = (id) => document.getElementById(id);

function esc(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

const UI_ICON_PATHS = {
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
  mood: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14s1.3 1.8 3.5 1.8 3.5-1.8 3.5-1.8"/><line x1="9" y1="9.5" x2="9.01" y2="9.5"/><line x1="15" y1="9.5" x2="15.01" y2="9.5"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  starFill: '<polygon fill="currentColor" points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  file: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>',
  bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
  sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="2" y1="14" x2="6" y2="14"/><line x1="10" y1="8" x2="14" y2="8"/><line x1="18" y1="16" x2="22" y2="16"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  hanger: '<path d="M12 6a2 2 0 1 0-2-2c0 1.4 2 2 2 3.5V9"/><path d="M12 9 3.8 14.8A1.5 1.5 0 0 0 4.7 17.5h14.6a1.5 1.5 0 0 0 .9-2.7L12 9Z"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c.9 1.3 2.1 2 3.5 2s2.6-.7 3.5-2"/><circle cx="9" cy="10" r="1" fill="currentColor"/><circle cx="15" cy="10" r="1" fill="currentColor"/>',
  camera: '<path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>',
  palette: '<path d="M12 22a10 10 0 1 1 10-10c0 3.5-2.5 5-5 5h-2a2 2 0 0 0-1.7 3c.3.5.4.9.4 1.2A1.8 1.8 0 0 1 12 22z"/><circle cx="7.5" cy="11.5" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7" r="1"/><circle cx="17.5" cy="11.5" r="1"/>',
  moon: '<path d="M21 12.8A8.7 8.7 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  tag: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V4a1 1 0 0 1 1-1h9l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="8" cy="8" r="1.2" fill="currentColor"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/>',
  wave: '<path d="M2 10v3"/><path d="M6 6v11"/><path d="M10 3v18"/><path d="M14 8v7"/><path d="M18 5v13"/><path d="M22 10v3"/>',
  book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  play: '<polygon fill="currentColor" points="6 4 20 12 6 20 6 4"/>'
};

function uiIcon(name, size = 13) {
  const path = UI_ICON_PATHS[name] || "";
  return `<svg class="ui-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
}

function uiTile(name, size = 13, extraClass = "") {
  return `<span class="ui-ico-tile ${extraClass}">${uiIcon(name, size)}</span>`;
}

function renderStarsSvg(score) {
  const n = Math.min(5, Math.max(1, Number(score) || 3));
  let html = "";
  for (let i = 1; i <= 5; i++) {
    html += uiIcon(i <= n ? "starFill" : "star", 11);
  }
  return html;
}

function splitTags(str) {
  return String(str || "").split(/[,，]/).map((s) => s.trim()).filter(Boolean);
}

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatLocalDateTimeParts(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return {
    date: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
    time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
    ms: d.getTime()
  };
}

function formatLocalDateTime(iso) {
  const parts = formatLocalDateTimeParts(iso);
  return parts ? `${parts.date} ${parts.time}` : "";
}

function formatRelTime(iso) {
  if (!iso) return "从未";
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const sec = Math.floor(diff / 1000);
  if (sec < 10) return "刚刚";
  if (sec < 60) return `${sec}秒前`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}小时前`;
  return formatLocalDateTime(iso) || iso.slice(0, 16).replace("T", " ");
}

function getMemoryDisplayTime(mem) {
  const titleStr = String(mem?.title || "");
  const fallbackParts = formatLocalDateTimeParts(mem?.createdAt || mem?.updatedAt);
  const fullMatch = titleStr.match(/(\d{4}-\d{2}-\d{2})[\sT]+(\d{2}:\d{2})/);
  if (fullMatch) {
    return {
      date: fullMatch[1],
      time: fullMatch[2],
      label: `${fullMatch[1]} ${fullMatch[2]}`,
      sortKey: `${fullMatch[1]} ${fullMatch[2]}`,
      hasExactTime: true,
      ms: fallbackParts?.ms ?? 0
    };
  }
  const dateOnlyMatch = titleStr.match(/(\d{4}-\d{2}-\d{2})/);
  if (dateOnlyMatch) {
    const titleDate = dateOnlyMatch[1];
    // If createdAt falls on the same local calendar day, use its local HH:mm so entries never lose their recording time
    if (fallbackParts && fallbackParts.date === titleDate) {
      return {
        date: titleDate,
        time: fallbackParts.time,
        label: `${titleDate} ${fallbackParts.time}`,
        sortKey: `${titleDate} ${fallbackParts.time}`,
        hasExactTime: true,
        ms: fallbackParts.ms
      };
    }
    return {
      date: titleDate,
      time: "",
      label: titleDate,
      sortKey: `${titleDate} 00:00`,
      hasExactTime: false,
      ms: fallbackParts?.ms ?? 0
    };
  }
  if (fallbackParts) {
    return {
      date: fallbackParts.date,
      time: fallbackParts.time,
      label: `${fallbackParts.date} ${fallbackParts.time}`,
      sortKey: `${fallbackParts.date} ${fallbackParts.time}`,
      hasExactTime: true,
      ms: fallbackParts.ms
    };
  }
  return { date: "", time: "", label: "", sortKey: "", hasExactTime: false, ms: 0 };
}

function extractSortDate(mem) {
  return getMemoryDisplayTime(mem).label;
}

function assetDownloadUrl(assetId) {
  return `./api/assets/${encodeURIComponent(assetId)}/download` +
    (urlToken ? `?token=${encodeURIComponent(urlToken)}` : "");
}

function assetBlobUrl(assetId) {
  return `./api/assets/${encodeURIComponent(assetId)}/blob` +
    (urlToken ? `?token=${encodeURIComponent(urlToken)}` : "");
}

function assetThumbUrl(assetId) {
  return `./api/assets/${encodeURIComponent(assetId)}/thumb` +
    (urlToken ? `?token=${encodeURIComponent(urlToken)}` : "");
}

function isImageAsset(asset) {
  return String(asset?.mimeType || "").startsWith("image/");
}

function bufferToBase64(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  let binary = "";
  for (let p = 0; p < bytes.length; p += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(p, p + 0x8000));
  }
  return btoa(binary);
}

async function generateThumbBase64FromBlob(blob, maxDim = 420) {
  if (!String(blob.type || "").startsWith("image/")) return null;
  try {
    const imgUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = imgUrl;
      });
      const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const w = Math.max(1, Math.round(img.naturalWidth * ratio));
      const h = Math.max(1, Math.round(img.naturalHeight * ratio));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, w, h);
      let dataUrl = canvas.toDataURL("image/webp", 0.78);
      if (!dataUrl.startsWith("data:image/webp")) {
        dataUrl = canvas.toDataURL("image/jpeg", 0.8);
      }
      const comma = dataUrl.indexOf(",");
      return comma >= 0 ? dataUrl.slice(comma + 1) : null;
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  } catch {
    return null;
  }
}

function toast(msg, type = "info") {
  const container = $("toastContainer");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.2s";
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

/**
 * Copy text with a hidden-textarea `document.execCommand("copy")` fallback, so it keeps
 * working inside the Antigravity Sidecar WebView where `navigator.clipboard` can be blocked.
 */
async function copyTextWithFallback(text) {
  const value = String(text ?? "");
  if (!value) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to the legacy textarea copy path.
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, value.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  if (urlToken) headers["x-sidecar-token"] = urlToken;
  const targetUrl = path.startsWith("/") ? `.${path}` : path;
  const resp = await fetch(targetUrl, { ...opts, headers });
  const data = await resp.json();
  if (!resp.ok || data.ok === false) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
}

function debounce(fn, ms = 260) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

// ---- Offline QR Encoder (QR Model 2, byte mode, ECC Medium, versions 1-40) ----
// This small encoder renders the PWA access URL locally as SVG. It never calls a network API.

const PWA_QR_ECC_MEDIUM = 1;
const PWA_QR_ECC_CODEWORDS_PER_BLOCK = [
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
];
const PWA_QR_NUM_BLOCKS = [
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
];

function pwaQrRawDataModules(version) {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

function pwaQrDataCodewords(version) {
  return Math.floor(pwaQrRawDataModules(version) / 8) -
    PWA_QR_ECC_CODEWORDS_PER_BLOCK[PWA_QR_ECC_MEDIUM][version] *
      PWA_QR_NUM_BLOCKS[PWA_QR_ECC_MEDIUM][version];
}

function pwaQrAppendBits(bits, value, length) {
  for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
}

function pwaQrGetBit(value, index) {
  return ((value >>> index) & 1) !== 0;
}

function pwaQrGfMultiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function pwaQrRsDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = pwaQrGfMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = pwaQrGfMultiply(root, 0x02);
  }
  return result;
}

function pwaQrRsRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let i = 0; i < divisor.length; i++) {
      result[i] ^= pwaQrGfMultiply(divisor[i], factor);
    }
  }
  return result;
}

function pwaQrAddEccAndInterleave(data, version) {
  const numBlocks = PWA_QR_NUM_BLOCKS[PWA_QR_ECC_MEDIUM][version];
  const blockEccLen = PWA_QR_ECC_CODEWORDS_PER_BLOCK[PWA_QR_ECC_MEDIUM][version];
  const rawCodewords = Math.floor(pwaQrRawDataModules(version) / 8);
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const shortBlockDataLen = shortBlockLen - blockEccLen;
  const divisor = pwaQrRsDivisor(blockEccLen);
  const blocks = [];
  let offset = 0;
  for (let i = 0; i < numBlocks; i++) {
    const dataLen = shortBlockDataLen + (i < numShortBlocks ? 0 : 1);
    const blockData = Array.from(data.slice(offset, offset + dataLen));
    offset += dataLen;
    const ecc = pwaQrRsRemainder(blockData, divisor);
    if (i < numShortBlocks) blockData.push(0);
    blocks.push(blockData.concat(ecc));
  }
  const result = [];
  for (let i = 0; i < blocks[0].length; i++) {
    for (let j = 0; j < blocks.length; j++) {
      if (i !== shortBlockDataLen || j >= numShortBlocks) result.push(blocks[j][i]);
    }
  }
  return result;
}

function pwaQrAlignmentPositions(version) {
  if (version === 1) return [];
  const numAlign = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (numAlign * 2 - 2)) * 2;
  const result = [6];
  for (let pos = size - 7; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
  return result;
}

function pwaQrMaskBit(mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: return false;
  }
}

function pwaQrBuildMatrix(version, codewords, mask) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));
  const setFunction = (x, y, dark) => {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    modules[y][x] = Boolean(dark);
    isFunction[y][x] = true;
  };
  const drawFinder = (centerX, centerY) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        setFunction(centerX + dx, centerY + dy, distance !== 2 && distance !== 4);
      }
    }
  };

  for (let i = 0; i < size; i++) {
    setFunction(6, i, i % 2 === 0);
    setFunction(i, 6, i % 2 === 0);
  }
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);

  const alignPositions = pwaQrAlignmentPositions(version);
  const lastAlign = alignPositions.length - 1;
  for (let i = 0; i < alignPositions.length; i++) {
    for (let j = 0; j < alignPositions.length; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === lastAlign) ||
        (i === lastAlign && j === 0)
      ) continue;
      const centerX = alignPositions[i];
      const centerY = alignPositions[j];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setFunction(centerX + dx, centerY + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // ECC Medium format bits are 00. Draw both redundant 15-bit copies.
  const formatData = mask;
  let remainder = formatData;
  for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  const formatBits = ((formatData << 10) | remainder) ^ 0x5412;
  for (let i = 0; i <= 5; i++) setFunction(8, i, pwaQrGetBit(formatBits, i));
  setFunction(8, 7, pwaQrGetBit(formatBits, 6));
  setFunction(8, 8, pwaQrGetBit(formatBits, 7));
  setFunction(7, 8, pwaQrGetBit(formatBits, 8));
  for (let i = 9; i < 15; i++) setFunction(14 - i, 8, pwaQrGetBit(formatBits, i));
  for (let i = 0; i < 8; i++) setFunction(size - 1 - i, 8, pwaQrGetBit(formatBits, i));
  for (let i = 8; i < 15; i++) setFunction(8, size - 15 + i, pwaQrGetBit(formatBits, i));
  setFunction(8, size - 8, true);

  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const versionBits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = pwaQrGetBit(versionBits, i);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunction(a, b, bit);
      setFunction(b, a, bit);
    }
  }

  const rawModules = Math.floor(pwaQrRawDataModules(version) / 8) * 8;
  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < size; vertical++) {
      for (let horizontal = 0; horizontal < 2; horizontal++) {
        const x = right - horizontal;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vertical : vertical;
        if (!isFunction[y][x]) {
          let dark = false;
          if (bitIndex < codewords.length * 8) {
            dark = pwaQrGetBit(codewords[bitIndex >>> 3], 7 - (bitIndex & 7));
          }
          if (pwaQrMaskBit(mask, x, y)) dark = !dark;
          modules[y][x] = dark;
          bitIndex += 1;
        }
      }
    }
  }
  // All remaining raw modules are remainder bits; the loop above has visited and masked them.
  void rawModules;
  return modules;
}

function pwaQrPenalty(modules) {
  const size = modules.length;
  const lines = [];
  let darkCount = 0;
  for (let y = 0; y < size; y++) {
    let line = "";
    for (let x = 0; x < size; x++) {
      const dark = modules[y][x];
      if (dark) darkCount += 1;
      line += dark ? "1" : "0";
    }
    lines.push(line);
  }
  for (let x = 0; x < size; x++) {
    let line = "";
    for (let y = 0; y < size; y++) line += modules[y][x] ? "1" : "0";
    lines.push(line);
  }
  let penalty = 0;
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= line.length; i++) {
      if (i < line.length && line[i] === line[i - 1]) {
        run += 1;
      } else {
        if (run >= 5) penalty += run - 2;
        run = 1;
      }
    }
    for (const pattern of ["00001011101", "10111010000"]) {
      let at = line.indexOf(pattern);
      while (at !== -1) {
        penalty += 40;
        at = line.indexOf(pattern, at + 1);
      }
    }
  }
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const color = modules[y][x];
      if (color === modules[y][x + 1] && color === modules[y + 1][x] && color === modules[y + 1][x + 1]) {
        penalty += 3;
      }
    }
  }
  const total = size * size;
  penalty += Math.floor(Math.abs(darkCount * 20 - total * 10) / total) * 10;
  return penalty;
}

function pwaQrEncodeText(text) {
  const bytes = Array.from(new TextEncoder().encode(text));
  let version = 0;
  for (let candidate = 1; candidate <= 40; candidate++) {
    const countBits = candidate <= 9 ? 8 : 16;
    if (bytes.length >= (1 << countBits)) continue;
    const capacityBits = pwaQrDataCodewords(candidate) * 8;
    if (4 + countBits + bytes.length * 8 <= capacityBits) {
      version = candidate;
      break;
    }
  }
  if (!version) return null;

  const countBits = version <= 9 ? 8 : 16;
  const capacityBits = pwaQrDataCodewords(version) * 8;
  const bits = [];
  pwaQrAppendBits(bits, 4, 4); // Byte mode indicator.
  pwaQrAppendBits(bits, bytes.length, countBits);
  for (const byte of bytes) pwaQrAppendBits(bits, byte, 8);
  for (let i = 0; i < 4 && bits.length < capacityBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j++) value = (value << 1) | bits[i + j];
    data.push(value);
  }
  const padBytes = [0xec, 0x11];
  for (let i = 0; data.length < capacityBits / 8; i++) data.push(padBytes[i % 2]);

  const codewords = pwaQrAddEccAndInterleave(data, version);
  let best = null;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const modules = pwaQrBuildMatrix(version, codewords, mask);
    const penalty = pwaQrPenalty(modules);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      best = modules;
    }
  }
  return best ? { size: best.length, modules: best } : null;
}

function isPwaHttpUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function renderOfflineQrSvg(text) {
  let qr = null;
  try {
    qr = pwaQrEncodeText(text);
  } catch {
    return "";
  }
  if (!qr) return "";
  const border = 4;
  const dimension = qr.size + border * 2;
  const pathParts = [];
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.modules[y][x]) pathParts.push(`M${x + border} ${y + border}h1v1h-1z`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dimension} ${dimension}" width="100%" height="100%" shape-rendering="crispEdges" role="img" aria-label="PWA 访问地址二维码"><rect width="${dimension}" height="${dimension}" fill="#ffffff"/><path d="${pathParts.join("")}" fill="#111827"/></svg>`;
}

// ---- Theme Studio & Tabs ----

const persistThemeToServer = debounce(async (settings) => {
  try {
    await api("/api/theme", { method: "POST", body: JSON.stringify({ theme: settings }) });
  } catch {
    // Local storage already persisted
  }
}, 400);

function setTheme(next, syncServer = true) {
  state.theme = applyThemeSettings(next, assetBlobUrl, assetThumbUrl);
  saveLocalTheme(state.theme);
  if (syncServer) persistThemeToServer(state.theme);
}

// Apply immediately on load (zero flash)
setTheme(state.theme, false);

$("btnQuickMode").addEventListener("click", () => {
  const curPreset = getPresetById(state.theme.presetId);
  const nextPresetId = curPreset.mode === "dark" ? "editorial" : "ethereal";
  const next = {
    ...buildDefaultTheme(nextPresetId),
    wallpaperAssetId: state.theme.wallpaperAssetId,
    wallpaperOpacity: state.theme.wallpaperOpacity,
    wallpaperBlur: state.theme.wallpaperBlur
  };
  setTheme(next, true);
  toast(`已切换至「${getPresetById(nextPresetId).name}」主题`, "ok");
});

function openThemeStudioModal() {
  const renderStudioBody = () => {
    const t = state.theme;
    const imgAssets = state.assets.filter((a) => isImageAsset(a) && (a.hasThumb || a.cachedLocally));
    const presetsHtml = THEME_PRESETS.map((p) => {
      const isAct = t.presetId === p.id;
      return `
        <button type="button" class="theme-preset-card ${isAct ? "active" : ""}" data-ts-preset="${esc(p.id)}">
          <div class="tp-preview" style="background:${p.palette.bg}">
            <div class="tp-bar">
              <span class="tp-dot" style="background:${p.palette.accent}"></span>
              <span class="tp-dot" style="background:${p.palette.secondary}"></span>
              <span class="tp-line" style="flex:1;background:${p.palette.text}"></span>
            </div>
            <div class="tp-bar">
              <span class="tp-line" style="width:45%;background:${p.palette.surfaceHigh};height:12px;border-radius:4px;opacity:1"></span>
              <span class="tp-line" style="flex:1;background:${p.palette.surface};height:12px;border-radius:4px;opacity:1"></span>
            </div>
          </div>
          <div class="tp-name">
            <span>${esc(p.name)}</span>
            <span class="badge" style="font-size:10px;padding:1px 6px">${p.mode === "dark" ? "暗色" : "亮色"}</span>
          </div>
          <div class="tp-desc">${esc(p.desc)}</div>
        </button>
      `;
    }).join("");

    const swatchesHtml = ACCENT_SWATCHES.map((s) => `
      <button type="button" class="swatch-dot ${String(t.accent || "").toLowerCase() === s.color.toLowerCase() ? "active" : ""}"
        style="background:${s.color}" title="${esc(s.name)}" data-ts-swatch="${s.color}"></button>
    `).join("");

    const wpGridHtml = [
      `<button type="button" class="wp-opt ${!t.wallpaperAssetId ? "active" : ""}" data-ts-wp="">无壁纸</button>`,
      ...imgAssets.slice(0, 16).map((a) => `
        <button type="button" class="wp-opt ${t.wallpaperAssetId === a.id ? "active" : ""}" data-ts-wp="${esc(a.id)}" title="${esc(a.filename)}">
          <img src="${assetThumbUrl(a.id)}" alt="${esc(a.filename)}" loading="lazy" />
        </button>
      `)
    ].join("");

    return `
      <div class="ts-group">
        <div class="ts-group-title">
          <span>默认主题预设（6 套精选）</span>
          <button type="button" id="tsResetPreset" class="btn-ghost btn-sm">恢复预设默认</button>
        </div>
        <div class="theme-preset-grid">${presetsHtml}</div>
      </div>

      <div class="ts-group">
        <div class="ts-group-title">配色与星云氛围</div>
        <div class="row between">
          <span class="muted">主强调色（Accent）</span>
          <div class="swatch-row">
            ${swatchesHtml}
            <input id="tsAccentPicker" type="color" value="${esc(t.accent || "#b76dff")}" title="自定义主强调色" />
          </div>
        </div>
        <div class="grid2">
          <div class="row between">
            <span class="muted">次级辉光色</span>
            <input id="tsSecondaryPicker" type="color" value="${esc(t.secondary || "#f472b6")}" title="自定义次级色" />
          </div>
          <label class="field">氛围极光背景
            <select id="tsAmbientGlow">
              <option value="0" ${Number(t.ambientGlow) === 0 ? "selected" : ""}>关闭（纯净底色）</option>
              <option value="1" ${Number(t.ambientGlow) === 1 ? "selected" : ""}>柔和星光（推荐）</option>
              <option value="2" ${Number(t.ambientGlow) === 2 ? "selected" : ""}>浓郁极光</option>
            </select>
          </label>
        </div>
      </div>

      <div class="ts-group">
        <div class="ts-group-title">表面材质与几何（Obsidian 自定义）</div>
        <div class="grid2">
          <div class="slider-item">
            <div class="slider-head"><span>卡片圆角</span><span id="valRadius" class="slider-val">${t.radius}px</span></div>
            <input id="tsRadius" type="range" min="4" max="22" step="1" value="${t.radius}" />
          </div>
          <div class="slider-item">
            <div class="slider-head"><span>卡片不透明度</span><span id="valOpacity" class="slider-val">${t.surfaceOpacity}%</span></div>
            <input id="tsOpacity" type="range" min="55" max="100" step="1" value="${t.surfaceOpacity}" />
          </div>
        </div>
        <div class="grid2">
          <div class="slider-item">
            <div class="slider-head"><span>毛玻璃模糊度</span><span id="valBlur" class="slider-val">${t.glassBlur}px</span></div>
            <input id="tsBlur" type="range" min="0" max="24" step="1" value="${t.glassBlur}" />
          </div>
          <label class="field">边框锐度
            <select id="tsBorder">
              <option value="subtle" ${t.borderStrength === "subtle" ? "selected" : ""}>细腻隐约</option>
              <option value="normal" ${t.borderStrength === "normal" ? "selected" : ""}>标准平衡</option>
              <option value="crisp" ${t.borderStrength === "crisp" ? "selected" : ""}>1px 锐利精工</option>
            </select>
          </label>
        </div>
      </div>

      <div class="ts-group">
        <div class="ts-group-title">排版、密度与画廊</div>
        <div class="grid3">
          <label class="field">界面密度
            <select id="tsDensity">
              <option value="compact" ${t.density === "compact" ? "selected" : ""}>紧凑工作台</option>
              <option value="comfortable" ${t.density === "comfortable" ? "selected" : ""}>标准平衡</option>
              <option value="spacious" ${t.density === "spacious" ? "selected" : ""}>舒展手账</option>
            </select>
          </label>
          <label class="field">字体风格
            <select id="tsFont">
              <option value="modern" ${t.fontPreset === "modern" ? "selected" : ""}>现代无衬线</option>
              <option value="editorial" ${t.fontPreset === "editorial" ? "selected" : ""}>编辑部衬线</option>
              <option value="mono" ${t.fontPreset === "mono" ? "selected" : ""}>极客等宽</option>
            </select>
          </label>
          <label class="field">立绘卡片比例
            <select id="tsAspect">
              <option value="3/4" ${t.assetAspect === "3/4" ? "selected" : ""}>3:4 竖版立绘</option>
              <option value="4/5" ${t.assetAspect === "4/5" ? "selected" : ""}>4:5 经典</option>
              <option value="1/1" ${t.assetAspect === "1/1" ? "selected" : ""}>1:1 方形</option>
              <option value="4/3" ${t.assetAspect === "4/3" ? "selected" : ""}>4:3 横版</option>
            </select>
          </label>
        </div>
        <div class="grid2">
          <div class="slider-item">
            <div class="slider-head"><span>基础字号</span><span id="valFontSize" class="slider-val">${t.fontSize}px</span></div>
            <input id="tsFontSize" type="range" min="12" max="15" step="0.5" value="${t.fontSize}" />
          </div>
          <div style="display:flex;align-items:flex-end;padding-bottom:2px">
            <label class="switch">
              <input id="tsReducedMotion" type="checkbox" ${t.reducedMotion ? "checked" : ""} />
              <span class="switch-track"></span>
              <span>减少界面动态效果</span>
            </label>
          </div>
        </div>
      </div>

      <div class="ts-group">
        <div class="ts-group-title">
          <span>自定义背景壁纸（从立绘资源库选择）</span>
          <span class="muted" style="font-size:11px">调低卡片不透明度可透出柔雾背景</span>
        </div>
        <div class="wp-grid">${wpGridHtml}</div>
        <div class="grid2">
          <div class="slider-item">
            <div class="slider-head"><span>壁纸显影度</span><span id="valWpOp" class="slider-val">${t.wallpaperOpacity}%</span></div>
            <input id="tsWpOp" type="range" min="5" max="45" step="1" value="${t.wallpaperOpacity}" />
          </div>
          <div class="slider-item">
            <div class="slider-head"><span>壁纸柔雾模糊</span><span id="valWpBlur" class="slider-val">${t.wallpaperBlur}px</span></div>
            <input id="tsWpBlur" type="range" min="0" max="20" step="1" value="${t.wallpaperBlur}" />
          </div>
        </div>
      </div>
    `;
  };

  const bindStudioEvents = (body) => {
    enhanceAllNativeSelects(body);
    const patch = (delta, rerender = false) => {
      setTheme({ ...state.theme, ...delta }, true);
      if (rerender) {
        body.innerHTML = renderStudioBody();
        bindStudioEvents(body);
      }
    };

    body.querySelectorAll("[data-ts-preset]").forEach((btn) => {
      btn.onclick = () => {
        const next = {
          ...buildDefaultTheme(btn.dataset.tsPreset),
          wallpaperAssetId: state.theme.wallpaperAssetId,
          wallpaperOpacity: state.theme.wallpaperOpacity,
          wallpaperBlur: state.theme.wallpaperBlur
        };
        setTheme(next, true);
        body.innerHTML = renderStudioBody();
        bindStudioEvents(body);
        toast(`已应用主题「${getPresetById(next.presetId).name}」`, "ok");
      };
    });

    body.querySelector("#tsResetPreset").onclick = () => {
      setTheme(buildDefaultTheme(state.theme.presetId), true);
      body.innerHTML = renderStudioBody();
      bindStudioEvents(body);
      toast("已恢复当前主题预设默认值", "ok");
    };

    body.querySelectorAll("[data-ts-swatch]").forEach((dot) => {
      dot.onclick = () => patch({ accent: dot.dataset.tsSwatch }, true);
    });
    body.querySelector("#tsAccentPicker").oninput = (e) => patch({ accent: e.target.value });
    body.querySelector("#tsSecondaryPicker").oninput = (e) => patch({ secondary: e.target.value });
    body.querySelector("#tsAmbientGlow").onchange = (e) => patch({ ambientGlow: Number(e.target.value) });

    body.querySelector("#tsRadius").oninput = (e) => {
      const v = Number(e.target.value);
      body.querySelector("#valRadius").textContent = `${v}px`;
      patch({ radius: v });
    };
    body.querySelector("#tsOpacity").oninput = (e) => {
      const v = Number(e.target.value);
      body.querySelector("#valOpacity").textContent = `${v}%`;
      patch({ surfaceOpacity: v });
    };
    body.querySelector("#tsBlur").oninput = (e) => {
      const v = Number(e.target.value);
      body.querySelector("#valBlur").textContent = `${v}px`;
      patch({ glassBlur: v });
    };
    body.querySelector("#tsBorder").onchange = (e) => patch({ borderStrength: e.target.value });
    body.querySelector("#tsDensity").onchange = (e) => patch({ density: e.target.value });
    body.querySelector("#tsFont").onchange = (e) => patch({ fontPreset: e.target.value });
    body.querySelector("#tsAspect").onchange = (e) => patch({ assetAspect: e.target.value });
    body.querySelector("#tsFontSize").oninput = (e) => {
      const v = Number(e.target.value);
      body.querySelector("#valFontSize").textContent = `${v}px`;
      patch({ fontSize: v });
    };
    body.querySelector("#tsReducedMotion").onchange = (e) => patch({ reducedMotion: e.target.checked });

    body.querySelectorAll("[data-ts-wp]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.tsWp || null;
        patch({ wallpaperAssetId: id }, true);
      };
    });
    body.querySelector("#tsWpOp").oninput = (e) => {
      const v = Number(e.target.value);
      body.querySelector("#valWpOp").textContent = `${v}%`;
      patch({ wallpaperOpacity: v });
    };
    body.querySelector("#tsWpBlur").oninput = (e) => {
      const v = Number(e.target.value);
      body.querySelector("#valWpBlur").textContent = `${v}px`;
      patch({ wallpaperBlur: v });
    };
  };

  openModal({
    title: "外观与主题工作室",
    wide: true,
    bodyHtml: renderStudioBody(),
    footerHtml: `
      <div class="row between" style="width:100%">
        <div class="row" style="gap:6px">
          <button id="tsExportJson" class="btn-secondary btn-sm">复制主题 JSON</button>
          <button id="tsImportJson" class="btn-secondary btn-sm">导入主题 JSON</button>
        </div>
        <button id="tsDone" class="btn-primary btn-sm">完成</button>
      </div>
    `,
    onMount: (body, footer) => {
      bindStudioEvents(body);
      footer.querySelector("#tsDone").onclick = closeModal;
      footer.querySelector("#tsExportJson").onclick = async () => {
        await navigator.clipboard.writeText(JSON.stringify(state.theme, null, 2));
        toast("已复制当前主题 JSON 到剪贴板", "ok");
      };
      footer.querySelector("#tsImportJson").onclick = () => {
        openModal({
          title: "导入自定义主题 JSON",
          bodyHtml: `<textarea id="tsImportBox" class="mono" style="min-height:140px" placeholder='{"presetId":"ethereal","accent":"#b76dff",...}'></textarea>`,
          footerHtml: `<button id="tiCancel" class="btn-secondary">取消</button><button id="tiApply" class="btn-primary">应用主题</button>`,
          onMount: (ibody, ifooter) => {
            ifooter.querySelector("#tiCancel").onclick = openThemeStudioModal;
            ifooter.querySelector("#tiApply").onclick = () => {
              try {
                const parsed = JSON.parse(ibody.querySelector("#tsImportBox").value);
                setTheme(parsed, true);
                toast("已导入并应用自定义主题", "ok");
                openThemeStudioModal();
              } catch (err) {
                toast("主题 JSON 格式错误：" + err.message, "err");
              }
            };
          }
        });
      };
    }
  });
}

$("btnThemeStudio").addEventListener("click", openThemeStudioModal);

const TAB_TO_DOMAIN = {
  overview: "overview",
  personas: "companion",
  memories: "companion",
  assets: "companion",
  voice: "voice",
  api: "cloud",
  cloud: "cloud",
  pwa: "cloud"
};
const DOMAIN_ORDER = ["overview", "companion", "voice", "cloud"];
const DOMAIN_LAST_TAB = {
  overview: "overview",
  companion: "personas",
  voice: "voice",
  cloud: "cloud"
};

function updateSpatialModePill() {
  const pill = $("spatialModePill");
  if (!pill) return;
  const w = window.innerWidth;
  if (w >= 1080) pill.textContent = "宽屏总览";
  else if (w >= 640) pill.textContent = "图标引导";
  else pill.textContent = "轻舱胶囊";
}

function syncMirroredCounts() {
  const map = {
    personas: $("cntPersonas")?.textContent || "0",
    memories: $("cntMemories")?.textContent || "0",
    assets: $("cntAssets")?.textContent || "0",
    api: $("cntApiProfiles")?.textContent || "0",
    pwa: $("cntPwaPending")?.textContent || "0"
  };
  const pwaHidden = $("cntPwaPending")?.hidden !== false;
  document.querySelectorAll("[data-count-for]").forEach((el) => {
    const key = el.dataset.countFor;
    if (!(key in map)) return;
    el.textContent = map[key];
    if (key === "pwa") el.hidden = pwaHidden;
  });
}

function updateMobileDomainChrome(tabName) {
  const domain = TAB_TO_DOMAIN[tabName] || "overview";
  DOMAIN_LAST_TAB[domain] = tabName;
  const idx = Math.max(0, DOMAIN_ORDER.indexOf(domain));
  const slider = $("mobileDomainSlider");
  if (slider) {
    slider.style.transform = `translateX(${idx * 100}%)`;
  }
  document.querySelectorAll("#mobileDomainBar .domain-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.domain === domain);
  });
  const subBar = $("mobileSubPills");
  if (subBar) {
    const hasSub = domain === "companion" || domain === "cloud";
    subBar.hidden = !hasSub;
    subBar.querySelectorAll(".sub-pill").forEach((pill) => {
      pill.hidden = pill.dataset.parentDomain !== domain;
    });
  }
}

function switchTab(tabName) {
  const validTabs = new Set(["overview", "personas", "memories", "assets", "voice", "api", "cloud", "pwa"]);
  const nextTab = validTabs.has(tabName) ? tabName : "overview";
  closeActiveCustomDropdown();
  if (typeof closeModelComboPortal === "function") closeModelComboPortal();
  state.activeTab = nextTab;
  try { localStorage.setItem("cs_active_tab", nextTab); } catch {}
  document.querySelectorAll(".tab[data-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === nextTab);
  });
  document.querySelectorAll(".section").forEach((s) => {
    s.classList.toggle("active", s.id === "tab-" + nextTab);
  });
  updateMobileDomainChrome(nextTab);
  if (nextTab === "pwa" || nextTab === "voice" || nextTab === "api") {
    if (!state.pwaPublic) {
      initializePwa().catch(() => {});
    } else if (nextTab === "pwa") {
      loadPwaApprovals({ silent: true }).catch(() => {});
    }
    renderPwaOnboarding();
    if (nextTab === "voice") {
      syncExpressionControlsFromDraft();
      renderLiveCompanionPreview(false);
    }
    if (nextTab === "api") {
      renderApiOverview();
    }
  }
  if (nextTab === "overview") {
    renderConsoleOverview();
  }
  renderSpatialStepper();
}

document.querySelectorAll(".tab[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});
document.querySelectorAll("#mobileDomainBar .domain-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const domain = btn.dataset.domain;
    const target = DOMAIN_LAST_TAB[domain] || btn.dataset.defaultTab || "overview";
    switchTab(target);
  });
});
window.addEventListener("resize", updateSpatialModePill);
updateSpatialModePill();

// ---- Modal Controller & Bounded Custom Select ----

let activeDropdownCleanup = null;

function closeActiveCustomDropdown() {
  if (activeDropdownCleanup) {
    const fn = activeDropdownCleanup;
    activeDropdownCleanup = null;
    fn();
  }
}

function mountCustomSelect(container, { options, getOptions, value, compact = false, allowWider = false, placeholder = "请选择...", onChange }) {
  let currentValue = value;
  let menuEl = null;
  let isOpen = false;
  let focusedIdx = -1;
  const resolveOptions = () => (typeof getOptions === "function" ? getOptions() : options) || [];

  container.className = `cs-select${compact ? " compact" : ""}`;
  container.innerHTML = `
    <button type="button" class="cs-select-trigger" aria-haspopup="listbox" aria-expanded="false">
      <span class="cs-select-value">
        <span class="cs-select-value-text"></span>
        <span class="cs-opt-badge" style="display:none"></span>
      </span>
      <svg class="cs-select-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
    </button>
  `;
  const trigger = container.querySelector(".cs-select-trigger");
  const valText = container.querySelector(".cs-select-value-text");
  const valBadge = container.querySelector(".cs-opt-badge");

  const renderTrigger = () => {
    const opts = resolveOptions();
    const hit = opts.find((o) => o.value === currentValue) || opts[0];
    if (!hit) {
      valText.textContent = placeholder;
      trigger.title = placeholder;
      valBadge.style.display = "none";
      return;
    }
    currentValue = hit.value;
    valText.textContent = hit.label;
    trigger.title = hit.sub ? `${hit.label} — ${hit.sub}` : hit.label;
    if (hit.badge) {
      valBadge.textContent = hit.badge;
      valBadge.className = `cs-opt-badge ${hit.badgeClass || ""}`;
      valBadge.style.display = "inline-flex";
    } else {
      valBadge.style.display = "none";
    }
  };

  const positionMenu = () => {
    if (!menuEl || !isOpen) return;
    const rect = trigger.getBoundingClientRect();
    const inModal = Boolean(container.closest(".modal"));
    const modalRect = inModal ? $("modalBox")?.getBoundingClientRect() : null;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let width;
    if (modalRect) {
      width = Math.max(120, Math.min(rect.width, modalRect.width - 24));
    } else if (allowWider) {
      const naturalW = Math.min(340, vw - 16);
      width = Math.max(rect.width, Math.min(naturalW, Math.max(rect.width, 230)));
    } else {
      width = Math.max(120, Math.min(rect.width, vw - 16));
    }
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));

    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(96, Math.min(260, openUp ? spaceAbove : spaceBelow));

    menuEl.style.width = `${width}px`;
    menuEl.style.maxWidth = `${width}px`;
    menuEl.style.left = `${left}px`;
    menuEl.style.maxHeight = `${maxHeight}px`;
    if (openUp) {
      menuEl.style.top = "auto";
      menuEl.style.bottom = `${vh - rect.top + 4}px`;
    } else {
      menuEl.style.bottom = "auto";
      menuEl.style.top = `${rect.bottom + 4}px`;
    }
  };

  const closeMenu = () => {
    if (!isOpen) return;
    isOpen = false;
    container.classList.remove("open");
    trigger.setAttribute("aria-expanded", "false");
    if (menuEl) {
      menuEl.remove();
      menuEl = null;
    }
    window.removeEventListener("resize", positionMenu);
    window.removeEventListener("scroll", positionMenu, true);
    document.removeEventListener("mousedown", onDocMouseDown);
    if (activeDropdownCleanup === closeMenu) activeDropdownCleanup = null;
  };

  const onDocMouseDown = (e) => {
    if (container.contains(e.target) || (menuEl && menuEl.contains(e.target))) return;
    closeMenu();
  };

  const selectOption = (opt) => {
    currentValue = opt.value;
    renderTrigger();
    closeMenu();
    if (onChange) onChange(opt.value, opt);
  };

  const openMenu = () => {
    closeActiveCustomDropdown();
    const opts = resolveOptions();
    if (!opts.length) return;
    isOpen = true;
    activeDropdownCleanup = closeMenu;
    container.classList.add("open");
    trigger.setAttribute("aria-expanded", "true");

    menuEl = document.createElement("div");
    menuEl.className = "cs-select-menu open";
    menuEl.setAttribute("role", "listbox");
    const checkSvg = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
    menuEl.innerHTML = opts.map((o, i) => {
      const isSel = o.value === currentValue;
      if (compact) {
        return `
          <button type="button" class="cs-select-option compact ${isSel ? "selected" : ""}" data-cs-idx="${i}" role="option" aria-selected="${isSel}" title="${esc(o.label)}">
            <span class="cs-opt-label">${esc(o.label)}</span>
            ${isSel ? `<span class="cs-opt-check">${checkSvg}</span>` : ""}
          </button>`;
      }
      return `
        <button type="button" class="cs-select-option ${isSel ? "selected" : ""}" data-cs-idx="${i}" role="option" aria-selected="${isSel}" title="${esc(o.sub ? `${o.label}\n${o.sub}` : o.label)}">
          <div class="cs-opt-top">
            <span class="cs-opt-label">${esc(o.label)}</span>
            ${o.badge ? `<span class="cs-opt-badge ${esc(o.badgeClass || "")}">${esc(o.badge)}</span>` : ""}
          </div>
          ${o.sub ? `<div class="cs-opt-sub">${esc(o.sub)}</div>` : ""}
        </button>`;
    }).join("");

    document.body.appendChild(menuEl);
    focusedIdx = Math.max(0, opts.findIndex((o) => o.value === currentValue));
    positionMenu();

    menuEl.querySelectorAll("[data-cs-idx]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        selectOption(opts[Number(btn.dataset.csIdx)]);
      };
    });

    const selectedBtn = menuEl.querySelector(".cs-select-option.selected");
    if (selectedBtn) selectedBtn.scrollIntoView({ block: "nearest" });

    window.addEventListener("resize", positionMenu);
    window.addEventListener("scroll", positionMenu, true);
    document.addEventListener("mousedown", onDocMouseDown);
  };

  trigger.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (isOpen) closeMenu();
    else openMenu();
  });

  trigger.addEventListener("keydown", (e) => {
    const opts = resolveOptions();
    if (!opts.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) { openMenu(); return; }
      const delta = e.key === "ArrowDown" ? 1 : -1;
      focusedIdx = (focusedIdx + delta + opts.length) % opts.length;
      menuEl.querySelectorAll(".cs-select-option").forEach((el, idx) => el.classList.toggle("focused", idx === focusedIdx));
      menuEl.querySelectorAll(".cs-select-option")[focusedIdx]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && isOpen && focusedIdx >= 0 && opts[focusedIdx]) {
      e.preventDefault();
      selectOption(opts[focusedIdx]);
    }
  });

  renderTrigger();
  return {
    getValue: () => currentValue,
    setValue: (nextVal) => {
      currentValue = nextVal;
      renderTrigger();
    },
    sync: renderTrigger,
    close: closeMenu
  };
}

function enhanceNativeSelect(selectEl) {
  if (!selectEl || selectEl.dataset.csEnhanced === "1") {
    selectEl?._csSync?.();
    return;
  }
  selectEl.dataset.csEnhanced = "1";
  const isVault = selectEl.classList.contains("vault-scope-select");
  const wrapper = document.createElement("div");
  selectEl.classList.add("cs-native-hidden");
  selectEl.tabIndex = -1;
  selectEl.setAttribute("aria-hidden", "true");
  selectEl.insertAdjacentElement("afterend", wrapper);

  const ctrl = mountCustomSelect(wrapper, {
    compact: true,
    allowWider: isVault,
    value: selectEl.value,
    getOptions: () => Array.from(selectEl.options).map((o) => ({ value: o.value, label: o.textContent || o.value })),
    onChange: (val) => {
      selectEl.value = val;
      selectEl.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  if (isVault) wrapper.classList.add("vault-scope-select");

  selectEl._csSync = () => ctrl.setValue(selectEl.value);
  selectEl.addEventListener("change", () => ctrl.setValue(selectEl.value));
}

function enhanceAllNativeSelects(root = document) {
  root.querySelectorAll("select").forEach((sel) => enhanceNativeSelect(sel));
}

function syncNativeSelect(el) {
  if (el && typeof el._csSync === "function") el._csSync();
}

function isModalOpen() {
  return $("modalBackdrop").classList.contains("open");
}

function openModal({ title, bodyHtml, footerHtml = "", wide = false, onMount }) {
  closeActiveCustomDropdown();
  $("modalTitle").textContent = title;
  $("modalBody").innerHTML = bodyHtml;
  $("modalFooter").innerHTML = footerHtml;
  $("modalBox").classList.toggle("wide", Boolean(wide));
  $("modalBackdrop").classList.add("open");
  if (onMount) onMount($("modalBody"), $("modalFooter"));
  enhanceAllNativeSelects($("modalBody"));
}

function closeModal() {
  closeActiveCustomDropdown();
  $("modalBackdrop").classList.remove("open");
  state.lightboxIndex = -1;
}

$("btnCloseModal").addEventListener("click", closeModal);
$("modalBackdrop").addEventListener("click", (e) => {
  if (e.target === $("modalBackdrop")) closeModal();
});

document.addEventListener("keydown", (e) => {
  if (!isModalOpen()) return;
  if (e.key === "Escape") {
    if (activeDropdownCleanup) return closeActiveCustomDropdown();
    return closeModal();
  }
  if (state.lightboxIndex >= 0) {
    if (e.key === "ArrowLeft") navigateLightbox(-1);
    if (e.key === "ArrowRight") navigateLightbox(1);
  }
});

function confirmModal({ title, message, confirmLabel = "确认", danger = false }) {
  return new Promise((resolve) => {
    openModal({
      title,
      bodyHtml: `<div style="color:var(--text-2);white-space:pre-wrap">${esc(message)}</div>`,
      footerHtml: `
        <button id="cmCancel" class="btn-secondary">取消</button>
        <button id="cmOk" class="${danger ? "btn-danger" : "btn-primary"}">${esc(confirmLabel)}</button>
      `,
      onMount: (_, footer) => {
        footer.querySelector("#cmCancel").onclick = () => { closeModal(); resolve(false); };
        footer.querySelector("#cmOk").onclick = () => { closeModal(); resolve(true); };
      }
    });
  });
}

// ---- Sync Helper ----

async function maybeAutoSync() {
  if (!state.autoSyncWrite || !state.status?.s3?.configured) return;
  try {
    await doSync(true);
  } catch {
    // Already toasted
  }
}

async function doSync(silent = false) {
  if (state.syncing) return;
  state.syncing = true;
  const btn = $("btnSyncTop");
  btn.classList.add("spin");
  btn.disabled = true;
  try {
    if (!silent) $("syncFeedback").textContent = "正在与云端对象存储同步...";
    const { report } = await api("/api/sync", { method: "POST", body: "{}" });
    const parts = [];
    if (report.pulledPersonas || report.pushedPersonas) parts.push(`人设 ↓${report.pulledPersonas}/↑${report.pushedPersonas}`);
    if (report.pulledEventFiles || report.pushedEventFiles) parts.push(`日志 ↓${report.pulledEventFiles}/↑${report.pushedEventFiles}`);
    if (report.uploadedBlobs) parts.push(`原图 ↑${report.uploadedBlobs}`);
    if (report.uploadedThumbs || report.pulledThumbs) parts.push(`缩略图 ↓${report.pulledThumbs}/↑${report.uploadedThumbs}`);
    if (report.conflicts.length) parts.push(`保留冲突快照 ${report.conflicts.length}`);
    const summary = parts.length ? `同步完成：${parts.join(" · ")}` : "已是最新状态（无增量差异）";
    $("syncFeedback").textContent = summary;
    toast(summary, report.conflicts.length ? "warn" : "ok");
    await refreshAll();
  } catch (e) {
    $("syncFeedback").textContent = "同步失败：" + e.message;
    toast("同步失败：" + e.message, "err");
  } finally {
    state.syncing = false;
    btn.classList.remove("spin");
    btn.disabled = false;
  }
}

$("btnSyncTop").addEventListener("click", () => doSync(false));
$("btnSyncNow").addEventListener("click", () => doSync(false));

// ---- Status & Context Preview ----

function getCurrentVaultPersonaId() {
  return state.viewingPersonaId || state.activePersonaId || (state.personas[0]?.id ?? null);
}

function renderVaultScopeSelectors() {
  const curId = getCurrentVaultPersonaId();
  const optionsHtml = state.personas.length
    ? state.personas.map((p) => {
        const c = state.perPersonaCounts[p.id] || { memories: 0, autoMemories: 0, assets: 0 };
        const actTag = p.id === state.activePersonaId ? " · 生效中" : "";
        return `<option value="${esc(p.id)}" ${p.id === curId ? "selected" : ""}>${esc(p.displayName)}${actTag} (${c.memories}忆/${c.assets}资)</option>`;
      }).join("")
    : `<option value="">尚未创建人设卡</option>`;

  for (const selId of ["memVaultSelect", "assetVaultSelect"]) {
    const el = $(selId);
    if (el) {
      el.innerHTML = optionsHtml;
      syncNativeSelect(el);
    }
  }

  const curCounts = curId ? (state.perPersonaCounts[curId] || { memories: 0, autoMemories: 0, assets: 0 }) : { memories: 0, autoMemories: 0, assets: 0 };
  $("cntMemories").textContent = String(curCounts.memories);
  $("cntAssets").textContent = String(curCounts.assets);
  if ($("memVaultSummary")) {
    $("memVaultSummary").textContent = `${curCounts.memories} 条记忆 · 含 ${curCounts.autoMemories} 条自主回忆`;
  }
  if ($("assetVaultSummary")) {
    $("assetVaultSummary").textContent = `${curCounts.assets} 份专属资源（独立隔离）`;
  }
}

async function switchViewingPersona(personaId) {
  state.viewingPersonaId = personaId || null;
  renderVaultScopeSelectors();
  await Promise.all([loadMemories(), loadAssets(), loadHandoff()]);
}

$("memVaultSelect").addEventListener("change", (e) => switchViewingPersona(e.target.value));
$("assetVaultSelect").addEventListener("change", (e) => switchViewingPersona(e.target.value));

async function loadStatus() {
  const { status } = await api("/api/status");
  state.status = status;
  state.activePersonaId = status.activePersonaId;
  state.perPersonaCounts = status.perPersonaCounts || {};
  state.workspaceBindings = status.workspaceBindings || {};
  state.devicePersonaSettings = status.devicePersonaSettings || {};
  if (!state.viewingPersonaId || !state.perPersonaCounts[state.viewingPersonaId]) {
    state.viewingPersonaId = status.activePersonaId || Object.keys(state.perPersonaCounts)[0] || null;
  }

  if (!state.themeSyncedFromServer && status.theme) {
    state.themeSyncedFromServer = true;
    setTheme(status.theme, false);
  }

  $("cntPersonas").textContent = status.counts.personas;
  renderVaultScopeSelectors();

  const dot = $("syncDot");
  dot.className = "status-dot " + (status.s3.configured ? (status.syncState.lastError ? "warn" : "ok") : "");

  const pName = status.activePersona ? status.activePersona.displayName : "未激活人设";
  $("brandSub").textContent = `${pName} · ${status.s3.configured ? status.s3.bucket : "仅本地模式"}`;

  const badge = $("cloudStatusBadge");
  if (status.s3.configured) {
    badge.textContent = status.syncState.lastError ? "同步异常" : `已连接 ${status.s3.bucket}`;
    badge.className = "badge " + (status.syncState.lastError ? "core" : "ok");
  } else {
    badge.textContent = "未配置云端";
    badge.className = "badge";
  }

  $("statCacheCount").textContent = String(status.cacheStats?.cachedBlobs ?? 0);
  $("statCacheSize").textContent = formatBytes(status.cacheStats?.totalBytes ?? 0);
  $("statLastSync").textContent = formatRelTime(status.syncState.lastSyncAt);
  $("deviceMeta").textContent = `设备 ID: ${status.deviceId}  |  Vault: ${status.vaultId}`;
  $("sDeviceName").value = status.deviceName || "";
  $("chkAutoSyncStart").checked = Boolean(status.autoSyncOnStart);
  $("chkAutoSyncWrite").checked = state.autoSyncWrite;
  if ($("chkAutoInjectHandoffStart")) {
    $("chkAutoInjectHandoffStart").checked = status.autoInjectHandoffOnStart !== false;
  }
  $("selAutoSyncInterval").value = String(status.autoSyncIntervalMinutes ?? 5);
  syncNativeSelect($("selAutoSyncInterval"));
  if ($("selContextMode")) {
    $("selContextMode").value = status.contextMode || "compact";
    syncNativeSelect($("selContextMode"));
  }

  if (status.s3.configured) {
    $("sEndpoint").value = status.s3.endpoint || "";
    $("sBucket").value = status.s3.bucket || "";
    $("sRegion").value = status.s3.region || "auto";
    $("sPrefix").value = status.s3.prefix || "cloud-soul";
    $("sPathStyle").checked = Boolean(status.s3.forcePathStyle);
  }
  if (status.syncState.lastError) {
    $("syncFeedback").textContent = "上次同步异常：" + status.syncState.lastError;
  }
  renderPwaOnboarding();
}

async function openContextPreviewModal(modeOverride) {
  try {
    const activeMode = modeOverride === "compact" || modeOverride === "full"
      ? modeOverride
      : (state.status?.contextMode || "compact");
    const savedMode = state.status?.contextMode || "compact";
    const data = await api(`/api/context-preview?mode=${encodeURIComponent(activeMode)}`);
    const totalTokens = Math.max(1, data.estimatedTokens || 1);
    const barsHtml = (data.sections || []).map((s) => {
      const pct = Math.min(100, Math.max(2, Math.round((s.estimatedTokens / totalTokens) * 100)));
      return `
        <div class="token-row">
          <div class="token-row-head">
            <span>${esc(s.label)}</span>
            <span class="mono muted">${s.chars} 字符 · ≈ ${s.estimatedTokens} tok (${pct}%)</span>
          </div>
          <div class="token-bar-track"><div class="token-bar-fill" style="width:${pct}%"></div></div>
        </div>`;
    }).join("");

    const modeSwitchHtml = `
      <div class="row between">
        <div class="chips">
          <button type="button" class="chip ${activeMode === "compact" ? "active" : ""}" data-ctx-mode="compact">精简省流${savedMode === "compact" ? "（当前默认）" : ""}</button>
          <button type="button" class="chip ${activeMode === "full" ? "active" : ""}" data-ctx-mode="full">完整模式${savedMode === "full" ? "（当前默认）" : ""}</button>
        </div>
        <span class="badge topic">${data.chars} 字符 · ≈ ${data.estimatedTokens} Tokens</span>
      </div>`;

    const bodyHtml = data.context
      ? `<div class="token-dashboard">
           ${modeSwitchHtml}
           <div class="token-bars">${barsHtml}</div>
           <div class="muted" style="font-size:11px">提示：SessionStart Hook 会立即从本地秒级注入（0 阻塞等待），云端增量同步改为 2 分钟防抖后台静默执行。</div>
         </div>
         <pre class="code-pre">${esc(data.context)}</pre>`
      : `<div class="empty-state">当前未启用全局默认人设卡，新对话不会注入内容。</div>`;

    const applyDefaultBtn = activeMode !== savedMode
      ? `<button id="ctxSetDefault" class="btn-secondary">设为默认模式</button>`
      : "";

    openModal({
      title: "会话启动注入与 Token 占比分析",
      wide: true,
      bodyHtml,
      footerHtml: `${applyDefaultBtn}<button id="ctxCopy" class="btn-secondary">复制全文</button><button id="ctxClose" class="btn-primary">完成</button>`,
      onMount: (body, footer) => {
        body.querySelectorAll("[data-ctx-mode]").forEach((btn) => {
          btn.onclick = () => openContextPreviewModal(btn.dataset.ctxMode);
        });
        const setDefBtn = footer.querySelector("#ctxSetDefault");
        if (setDefBtn) {
          setDefBtn.onclick = async () => {
            await api("/api/settings", {
              method: "POST",
              body: JSON.stringify({ contextMode: activeMode })
            });
            await loadStatus();
            toast(`已将默认注入模式切换为「${activeMode === "compact" ? "精简省流" : "完整模式"}」`, "ok");
            openContextPreviewModal(activeMode);
          };
        }
        footer.querySelector("#ctxClose").onclick = closeModal;
        footer.querySelector("#ctxCopy").onclick = async () => {
          await navigator.clipboard.writeText(data.context || "");
          toast("已复制注入上下文", "ok");
        };
      }
    });
  } catch (e) {
    toast(e.message, "err");
  }
}
$("btnContextTop").addEventListener("click", () => openContextPreviewModal());

// ---- Personas & Workspace Bindings ----

async function loadPersonas() {
  const data = await api("/api/personas");
  const roster = (list) => JSON.stringify(list.map(p => [p.id, p.displayName]));
  const rosterChanged = roster(state.personas) !== roster(data.personas);
  state.personas = data.personas;
  if (rosterChanged && state.pwaDraft?.tts) {
    renderPersonaVoicesEditor();
    renderBehaviorScope();
  }
  state.globalMemoryEnabled = data.globalEnabled;
  state.activePersonaId = data.activePersonaId;
  state.workspaceBindings = data.workspaceBindings || {};
  state.devicePersonaSettings = data.devicePersonaSettings || {};
  if (!state.viewingPersonaId || !state.personas.some((p) => p.id === state.viewingPersonaId)) {
    state.viewingPersonaId = state.activePersonaId || state.personas[0]?.id || null;
  }
  await loadHeroHighlights();
  renderVaultScopeSelectors();
  renderHeroPersona();
  renderPersonaList();
  renderWorkspaceBindings();
  renderPwaOnboarding();
}

async function loadHeroHighlights() {
  if (!state.activePersonaId) {
    state.heroMemories = [];
    state.heroAssets = [];
    return;
  }
  try {
    const pid = encodeURIComponent(state.activePersonaId);
    const [mRes, aRes] = await Promise.all([
      api(`/api/memories?personaId=${pid}`),
      api(`/api/assets?personaId=${pid}`)
    ]);
    state.heroMemories = mRes.memories || [];
    state.heroAssets = aRes.assets || [];
  } catch {
    // Keep previous cached hero highlights if offline
  }
}

const LOCAL_TONE_PRESETS = [
  { id: "default", label: "原设", desc: "跟随人设原始语气，不叠加本机覆盖" },
  { id: "office", label: "办公克制", desc: "认真高效、礼貌克制，减少撒娇与过度亲昵表达" },
  { id: "home", label: "居家贴贴", desc: "放松温暖、亲密贴贴，自然流露偏爱与陪伴感" },
  { id: "focus", label: "专注干练", desc: "极简直接、结论先行，减少寒暄与冗余修辞" },
  { id: "late_night", label: "深夜温柔", desc: "轻声细腻、节奏舒缓，偏向情绪陪伴与安抚" },
  { id: "custom", label: "自定义", desc: "完全按照下方本机自定义语气指令执行" }
];

function deriveIntimacyStageUi(score) {
  if (score >= 90) return "灵魂羁绊";
  if (score >= 75) return "亲密无间";
  if (score >= 55) return "心有灵犀";
  if (score >= 35) return "日渐熟络";
  return "初遇相识";
}

function renderHeroPersona() {
  const hero = $("heroPersona");
  const active = state.personas.find((p) => p.id === state.activePersonaId);
  if (!active) {
    hero.innerHTML = `
      <div class="empty-state" style="padding:12px">
        <div><strong>当前未激活默认人设卡</strong></div>
        <div class="muted">新建一张人设卡，或去「云端」导入已有配对码同步</div>
      </div>`;
    return;
  }

  const avatarHtml = active.avatarAssetId
    ? `<img src="${assetThumbUrl(active.avatarAssetId)}" alt="${esc(active.displayName)}" />`
    : `<span>${esc((active.name || "C").slice(0, 1))}</span>`;

  const heroMems = state.heroMemories.filter((m) => !m.archived && m.personaId === active.id);
  const heroAssets = state.heroAssets.filter((a) => !a.archived && a.personaId === active.id);

  const coreCount = heroMems.filter((m) => m.layer === "core").length;
  const topicCount = heroMems.filter((m) => m.layer === "topic").length;
  const journalCount = heroMems.filter((m) => m.layer === "journal").length;

  // 1. Cloud-Synced Relationship & Bond Panel (Universal for any persona)
  const rel = active.relationship || null;
  const intimacy = rel ? Math.min(100, Math.max(0, Number(rel.intimacy ?? 50))) : 50;
  const stage = rel?.stage || deriveIntimacyStageUi(intimacy);
  const relLabel = rel?.relationshipLabel || "尚未定义关系（点击编辑或对话中自然演进）";
  const deviceName = state.status?.deviceName || "本机";

  const bondPanelHtml = `
    <div class="hero-subpanel">
      <div class="row between">
        <div class="row" style="gap:5px">
          <span class="badge auto-mem">${uiIcon("heart", 11)} ${esc(stage)} · ${intimacy}/100</span>
          ${rel?.mood ? `<span class="badge mood">${uiIcon("mood", 11)} ${esc(rel.mood)}</span>` : ""}
          ${rel?.userCallsign ? `<span class="badge">称呼：${esc(rel.userCallsign)}</span>` : ""}
        </div>
        <button type="button" id="btnEditBond" class="btn-ghost btn-sm" style="padding:2px 6px;font-size:11px">编辑关系</button>
      </div>
      <div class="bond-bar-track" title="亲密度 ${intimacy}/100">
        <div class="bond-bar-fill" style="width:${intimacy}%"></div>
      </div>
      <div class="row between" style="gap:6px">
        <span style="font-size:11.5px;color:var(--text-2)"><strong>${esc(active.name)}眼中的关系：</strong>${esc(relLabel)}</span>
      </div>
      ${rel?.impression ? `<div class="bond-quote">“${esc(rel.impression)}”</div>` : ""}
      <div class="row between" style="padding-top:2px">
        <span class="muted" style="font-size:11px">专属记忆分层</span>
        <div class="row" style="gap:4px">
          <button type="button" class="badge core" style="cursor:pointer" data-jump-layer="core">L0 核心 ${coreCount}</button>
          <button type="button" class="badge topic" style="cursor:pointer" data-jump-layer="topic">L1 主题 ${topicCount}</button>
          <button type="button" class="badge journal" style="cursor:pointer" data-jump-layer="journal">L2 手记 ${journalCount}</button>
        </div>
      </div>
    </div>`;

  // 2. Strictly Local Per-Device Tone Panel (Office restrained vs Home cozy, etc.)
  const localCfg = state.devicePersonaSettings[active.id] || { tonePreset: "default" };
  const activePresetId = localCfg.tonePreset || "default";
  const tonePillsHtml = LOCAL_TONE_PRESETS.map((p) =>
    `<button type="button" class="tone-pill ${activePresetId === p.id ? "active" : ""}" data-local-tone="${p.id}" title="${esc(p.desc)}">${esc(p.label)}</button>`
  ).join("");

  const activeNoteBits = [];
  if (localCfg.addressOverride) activeNoteBits.push(`本机称呼：${localCfg.addressOverride}`);
  if (localCfg.customTone) activeNoteBits.push(localCfg.customTone);
  const localNoteHtml = activeNoteBits.length
    ? `<div class="local-note-strip">${esc(activeNoteBits.join(" · "))}</div>`
    : (activePresetId !== "default"
        ? `<div class="muted" style="font-size:11px">${esc(LOCAL_TONE_PRESETS.find((x) => x.id === activePresetId)?.desc || "")}</div>`
        : "");

  const localTonePanelHtml = `
    <div class="hero-subpanel">
      <div class="row between">
        <div class="row" style="gap:6px">
          <span class="title-with-ico" style="font-size:11.5px;font-weight:700;color:var(--text)">${uiTile("monitor", 11, "sm")}<span>本机语气 · ${esc(deviceName)}</span></span>
          <span class="badge" style="font-size:10px">仅本机生效</span>
        </div>
        <button type="button" id="btnEditLocalTone" class="btn-ghost btn-sm" style="padding:2px 6px;font-size:11px">细调 / 称呼</button>
      </div>
      <div class="tone-pills">${tonePillsHtml}</div>
      ${localNoteHtml}
    </div>`;

  // 3. Conditional Highlights: ONLY render Cherished Memories and/or Portraits when they actually exist
  const cherishedMemories = heroMems
    .filter((m) =>
      m.importance >= 5 ||
      m.layer === "core" ||
      (m.tags || []).some((t) => /珍稀|重要|约定|心动|里程碑|宝藏/.test(t))
    )
    .sort((a, b) => {
      const impDiff = (b.importance || 0) - (a.importance || 0);
      if (impDiff !== 0) return impDiff;
      const ta = getMemoryDisplayTime(a);
      const tb = getMemoryDisplayTime(b);
      return tb.sortKey.localeCompare(ta.sortKey) || (tb.ms - ta.ms);
    })
    .slice(0, 3);

  const cherishedHtml = cherishedMemories.length
    ? `<div class="stack" style="gap:5px;padding-top:2px">
         <div class="row between">
           <span class="title-with-ico muted" style="font-size:11px;font-weight:600">${uiTile("bookmark", 11, "sm")}<span>珍稀回忆速览</span></span>
           <span class="muted" style="font-size:10.5px">点击查看详情</span>
         </div>
         <div class="cherished-list">
           ${cherishedMemories.map((m) => {
             const snippet = String(m.content || "").replace(/\s+/g, " ").trim().slice(0, 48);
             const dt = getMemoryDisplayTime(m);
             const shortTime = dt.hasExactTime ? `${dt.date.slice(5)} ${dt.time}` : dt.date.slice(5);
             return `<button type="button" class="cherished-item" data-cherished-mem="${esc(m.id)}" title="${esc(m.title)}">
               <div class="cherished-main">
                 <div class="cherished-title">${uiIcon(m.source === "auto" ? "sparkles" : "star", 12)}<span class="cherished-title-text">${esc(m.title)}</span></div>
                 <div class="cherished-excerpt">${esc(snippet)}</div>
               </div>
               <div class="cherished-side">
                 <span class="badge ${esc(m.layer)}">${m.layer === "core" ? "核心" : m.layer === "topic" ? "主题" : "手记"}</span>
                 ${shortTime ? `<span class="cherished-time">${esc(shortTime)}</span>` : ""}
               </div>
             </button>`;
           }).join("")}
         </div>
       </div>`
    : "";

  const previewPortraits = heroAssets
    .filter((a) => isImageAsset(a) && (a.hasThumb || a.cachedLocally))
    .slice(0, 4);

  const wardrobeHtml = previewPortraits.length
    ? `<div class="stack" style="gap:5px;padding-top:2px">
         <div class="row between">
           <span class="title-with-ico muted" style="font-size:11px;font-weight:600">${uiTile("image", 11, "sm")}<span>立绘速览 (${previewPortraits.length}/${heroAssets.filter(isImageAsset).length})</span></span>
           <button type="button" id="btnJumpAssets" class="btn-ghost btn-sm" style="padding:1px 6px;font-size:10.5px">全部资源 →</button>
         </div>
         <div class="wardrobe-strip">
           ${previewPortraits.map((a) => {
             const label = a.filename.replace(/\.[^.]+$/, "");
             return `<div class="wardrobe-mini" data-hero-asset="${esc(a.id)}" title="${esc(a.summary)}">
               <img src="${assetThumbUrl(a.id)}" alt="${esc(a.filename)}" loading="lazy" />
               <span class="wardrobe-mini-label">${esc(label)}</span>
             </div>`;
           }).join("")}
         </div>
       </div>`
    : "";

  hero.innerHTML = `
    <div class="hero-top">
      <div class="avatar-ring" id="heroAvatarBtn" title="点击去资源库选择图片作为头像">
        <div class="avatar-inner">${avatarHtml}</div>
      </div>
      <div class="hero-meta">
        <div class="hero-name">
          <span>${esc(active.displayName)}</span>
          <span class="badge ok">当前生效</span>
          <span class="badge">v${active.version}</span>
        </div>
        <div class="hero-desc">${esc(active.description || active.anchorSummary || "")}</div>
      </div>
    </div>
    <div class="hero-actions-grid">
      <button id="btnHeroEdit" class="hero-action-btn">${uiTile("edit", 13)}<span>编辑人设</span></button>
      <button id="btnHeroContext" class="hero-action-btn">${uiTile("eye", 13)}<span>注入预览</span></button>
      <button id="btnHeroHandoff" class="hero-action-btn">${uiTile("send", 13)}<span>跨端接力</span></button>
      <button id="btnHeroSnaps" class="hero-action-btn">${uiTile("history", 13)}<span>历史快照</span></button>
    </div>
    ${bondPanelHtml}
    ${localTonePanelHtml}
    ${cherishedHtml}
    ${wardrobeHtml}
  `;

  $("heroAvatarBtn").onclick = () => {
    switchTab("assets");
    toast("点开任意图片资源即可一键设为当前人设头像");
  };
  $("btnHeroEdit").onclick = () => openPersonaEditorModal(active);
  $("btnHeroContext").onclick = () => openContextPreviewModal();
  $("btnHeroHandoff").onclick = openHandoffModal;
  $("btnHeroSnaps").onclick = () => openSnapshotsModal(active.id, active.displayName);
  $("btnEditBond").onclick = () => openRelationshipModal(active);
  $("btnEditLocalTone").onclick = () => openLocalToneModal(active);

  const jumpAssetsBtn = $("btnJumpAssets");
  if (jumpAssetsBtn) {
    jumpAssetsBtn.onclick = async () => {
      if (state.viewingPersonaId !== active.id) await switchViewingPersona(active.id);
      switchTab("assets");
    };
  }

  hero.querySelectorAll("[data-local-tone]").forEach((btn) => {
    btn.onclick = async () => {
      const preset = btn.dataset.localTone;
      if (preset === "custom") {
        openLocalToneModal(active, "custom");
        return;
      }
      try {
        const cur = state.devicePersonaSettings[active.id] || {};
        const res = await api(`/api/personas/${encodeURIComponent(active.id)}/local-setting`, {
          method: "POST",
          body: JSON.stringify({
            tonePreset: preset,
            customTone: preset === "default" ? "" : (cur.customTone || ""),
            addressOverride: preset === "default" ? "" : (cur.addressOverride || "")
          })
        });
        state.devicePersonaSettings = res.devicePersonaSettings || {};
        renderHeroPersona();
        const label = LOCAL_TONE_PRESETS.find((x) => x.id === preset)?.label || preset;
        toast(`本机语气已切换为「${label}」（仅本机生效，不影响其他电脑）`, "ok");
      } catch (e) {
        toast(e.message, "err");
      }
    };
  });

  hero.querySelectorAll("[data-cherished-mem]").forEach((btn) => {
    btn.onclick = () => {
      const mem = heroMems.find((m) => m.id === btn.dataset.cherishedMem);
      if (mem) openMemoryEditorModal(mem);
    };
  });

  hero.querySelectorAll("[data-hero-asset]").forEach((el) => {
    el.onclick = () => {
      const aid = el.dataset.heroAsset;
      if (!state.assets.some((a) => a.id === aid)) {
        state.assets = heroAssets;
        state.filteredAssets = heroAssets;
      }
      openAssetByIdInLightbox(aid);
    };
  });

  hero.querySelectorAll("[data-jump-layer]").forEach((btn) => {
    btn.onclick = async () => {
      if (state.viewingPersonaId !== active.id) {
        state.viewingPersonaId = active.id;
        renderVaultScopeSelectors();
      }
      state.memLayer = btn.dataset.jumpLayer;
      $("mLayerChips").querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c.dataset.layer === state.memLayer));
      switchTab("memories");
      await loadMemories();
    };
  });
}

function socialLockLabel(link) {
  const icon = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0${link.locked ? "v3" : ""}M12 14v3"/></svg>`;
  return icon + (link.locked ? " 已锁定" : " 已解锁");
}

function socialSource(link) {
  return link.source === "group-ai" ? "群聊 AI" : link.source === "import" ? "导入" : "人工";
}

function groupPrivacyFields(group) {
  const labels = { allowDmDigest: "私聊引用群摘要", allowPrivateAutoMemory: "自动保存私人手记",
    allowSocialEvolution: "自动演进成员关系", allowProactiveReference: "主动问候引用群聊" };
  return Object.entries(labels).map(([key, label]) =>
    `<label class="row"><input type="checkbox" data-policy="${key}" ${group?.privacy?.[key] === true ? "checked" : ""}>${label}</label>`).join("");
}

async function openGroupPrivacy() {
  try {
    const { groups } = await api("/api/group-privacy");
    const mount = group => openModal({
      title: "群聊与隐私",
      bodyHtml: `<div class="stack"><label class="field">选择群聊<select id="groupSelect"><option value="">新建群聊</option>
        ${groups.map(g => `<option value="${esc(g.id)}" ${group?.id === g.id ? "selected" : ""}>${esc(g.name)}</option>`).join("")}</select></label>
        ${group ? "" : `<label class="field">群名<input id="groupName" maxlength="60"></label><strong>选择 2 至 8 位成员</strong>
          ${state.personas.map(p => `<label class="row"><input type="checkbox" data-member="${esc(p.id)}">${esc(p.displayName || p.name)}</label>`).join("")}`}
        <strong>隐私授权</strong>${groupPrivacyFields(group)}</div>`,
      footerHtml: `<button id="groupCancel" class="btn-secondary">取消</button><button id="groupSave" class="btn-primary">${group ? "保存设置" : "创建群聊"}</button>`,
      onMount(body, footer) {
        body.querySelector("#groupSelect").onchange = e => mount(groups.find(g => g.id === e.target.value));
        enhanceAllNativeSelects(body);
        footer.querySelector("#groupCancel").onclick = closeModal;
        footer.querySelector("#groupSave").onclick = async e => {
          const btn = e.currentTarget;
          btn.disabled = true;
          try {
            const privacy = Object.fromEntries(Array.from(body.querySelectorAll("[data-policy]"), el => [el.dataset.policy, el.checked]));
            const memberPersonaIds = Array.from(body.querySelectorAll("[data-member]:checked"), el => el.dataset.member);
            await api("/api/group-privacy", { method: group ? "PUT" : "POST",
              body: JSON.stringify({ id: group?.id, privacy, memberPersonaIds, name: body.querySelector("#groupName")?.value }) });
            closeModal();
            toast("群聊设置已保存到云端", "ok");
          } catch (err) { toast(err.message, "err"); }
          finally { btn.disabled = false; }
        };
      }
    });
    mount();
  } catch (err) { toast(err.message, "err"); }
}

async function openSocialGraphModal(card) {
  const others = state.personas.filter((p) => p.id !== card.id);
  let links = [];
  let conflicts = [], deletedRevisions = {};
  try {
    const res = await api(`/api/personas/${encodeURIComponent(card.id)}/social-links`);
    conflicts = res.conflicts || [];
    deletedRevisions = res.deletedRevisions || {};
    links = Array.isArray(res.socialGraph?.links) ? res.socialGraph.links.map((l) => ({ ...l })) : [];
  } catch (e) {
    toast("读取关系网失败：" + e.message, "err");
    return;
  }

  const initial = new Map(links.map(l => [l.targetPersonaId, { ...l }]));
  const renderUserBondHtml = () => {
    const rel = card.relationship || {};
    const label = rel.relationshipLabel || "专属伴侣";
    const intimacy = Math.max(0, Math.min(100, Number(rel.intimacy) || 0));
    const mood = rel.mood ? String(rel.mood).trim() : "";
    const impression = rel.impression ? String(rel.impression).trim() : "";
    return `
      <div class="item-card" style="gap:6px;border-color:rgba(255,177,196,0.35);background:linear-gradient(135deg,rgba(255,177,196,0.12),rgba(139,110,255,0.08))">
        <div class="row between">
          <strong>${esc(card.displayName)} → 你（用户羁绊）</strong>
          <span class="badge">${esc(label)} · 亲密度 ${intimacy}/100</span>
        </div>
        <div style="height:6px;border-radius:999px;background:rgba(255,255,255,0.1);overflow:hidden">
          <div style="height:100%;width:${intimacy}%;background:linear-gradient(90deg,#8b6eff,#ffb1c4)"></div>
        </div>
        ${mood ? `<div class="muted" style="font-size:11.5px">此刻心境：${esc(mood)}</div>` : ""}
        ${impression ? `<div style="font-size:12px;line-height:1.5">${esc(impression)}</div>` : `<div class="muted" style="font-size:11.5px">与你的羁绊会随日常相处自然累积。</div>`}
      </div>`;
  };

  const renderBody = () => {
    const bondCard = renderUserBondHtml();
    if (!others.length) {
      return `<div class="stack" style="gap:10px">${bondCard}<div class="muted">当前金库只有 1 张人设卡，新建其他人设卡后即可在群聊中自动总结并同步「${esc(card.displayName)}」对其他伙伴的主观印象与关系网。</div></div>`;
    }
    const usedIds = new Set(links.map((l) => l.targetPersonaId));
    const available = others.filter((o) => !usedIds.has(o.id));
    const rowsHtml = links.length
      ? links
          .map((l, idx) => {
            const target = others.find((o) => o.id === l.targetPersonaId);
            const tName = target ? `${target.displayName} (${target.id})` : l.targetPersonaId;
            return `
              <div class="item-card" data-sg-idx="${idx}" style="gap:8px">
                <div class="row between">
                  <strong>对 ${esc(tName)}</strong>
                  <span class="badge">${socialSource(l)}</span>
                  <button type="button" class="btn-ghost btn-sm" data-sg-lock="${idx}" title="${l.locked ? "解锁" : "锁定"}">${socialLockLabel(l)}</button>
                  <button type="button" class="btn-ghost btn-sm" data-sg-del="${idx}">移除</button>
                </div>
                <div class="grid3">
                  <label class="field">关系标签
                    <input data-sg-field="relationLabel" value="${esc(l.relationLabel || "")}" placeholder="如：挚友 / 欢喜冤家" />
                  </label>
                  <label class="field">平时称呼对方
                    <input data-sg-field="callsign" value="${esc(l.callsign || "")}" placeholder="如：前辈 / 小星" />
                  </label>
                  <label class="field">熟悉度 (0-100)
                    <input data-sg-field="familiarity" type="number" min="0" max="100" value="${Number(l.familiarity ?? 50)}" />
                  </label>
                </div>
                <label class="field">主观印象与相处方式（手动编辑默认锁定）
                  <textarea data-sg-field="attitude" rows="2" placeholder="从「${esc(card.displayName)}」自己的视角描述她怎么看对方...">${esc(l.attitude || "")}</textarea>
                </label>
              </div>`;
          })
          .join("")
      : `<div class="muted">还没有从群聊总结出对外关系边。在手机端拉群聊几句会自动总结并同步回来，也可以点下方手动添加。</div>`;

    const addBarHtml = available.length
      ? `<div class="row" style="gap:8px;padding-top:4px">
           <select id="sgAddTarget" style="flex:1">
             ${available.map((o) => `<option value="${esc(o.id)}">${esc(o.displayName)} (${esc(o.id)})</option>`).join("")}
           </select>
           <button type="button" id="sgAddBtn" class="btn-secondary btn-sm">+ 手动补充关系</button>
         </div>`
      : `<div class="muted" style="font-size:11.5px">已涵盖当前所有其他人设。</div>`;

    return `
      <div class="stack" style="gap:10px">
        ${bondCard}
        <div class="muted" style="font-size:12px">以下为「${esc(card.displayName)}」对其他人设的有向主观关系（仅已授权的群可自动更新未锁定关系）。</div>
        ${conflicts.map(c => `<details class="item-card"><summary>同步冲突记录 · ${esc(c.local.targetPersonaId)}</summary>
          ${[["上次同步", c.base], ["本机", c.local], ["云端", c.remote]].map(([name,l]) =>
            `<p>${name} · ${l ? esc(l.deleted ? "已删除" : [l.relationLabel, l.callsign, l.familiarity, l.attitude, l.locked ? "锁定" : "解锁"].join(" / ")) : "无"}</p>`).join("")}</details>`).join("")}
        <div id="sgRows" class="stack" style="gap:8px">${rowsHtml}</div>
        ${addBarHtml}
      </div>`;
  };

  const captureFromDom = (body) => {
    body.querySelectorAll("[data-sg-idx]").forEach((row) => {
      const i = Number(row.dataset.sgIdx);
      if (!links[i]) return;
      links[i].relationLabel = row.querySelector('[data-sg-field="relationLabel"]')?.value?.trim() || "认识的伙伴";
      links[i].callsign = row.querySelector('[data-sg-field="callsign"]')?.value?.trim() || "";
      links[i].familiarity = Math.max(0, Math.min(100, Math.round(Number(row.querySelector('[data-sg-field="familiarity"]')?.value || 50))));
      links[i].attitude = row.querySelector('[data-sg-field="attitude"]')?.value?.trim() || "";
    });
  };

  const mountModal = () => {
    openModal({
      title: `独立关系网 · ${card.displayName}`,
      wide: true,
      bodyHtml: renderBody(),
      footerHtml: `<button id="sgCancel" type="button" class="btn-secondary">取消</button><button id="sgSave" type="button" class="btn-primary">保存关系网并同步</button>`,
      onMount: (body, footer) => {
        enhanceAllNativeSelects(body);
        body.querySelectorAll("[data-sg-lock]").forEach(btn => {
          btn.onclick = () => {
            captureFromDom(body);
            const edge = links[Number(btn.dataset.sgLock)];
            edge.locked = !edge.locked;
            edge.explicitLock = true;
            mountModal();
          };
        });
        body.querySelectorAll("[data-sg-del]").forEach((btn) => {
          btn.onclick = () => {
            captureFromDom(body);
            links.splice(Number(btn.dataset.sgDel), 1);
            mountModal();
          };
        });
        const addBtn = body.querySelector("#sgAddBtn");
        if (addBtn) {
          addBtn.onclick = () => {
            captureFromDom(body);
            const targetId = body.querySelector("#sgAddTarget")?.value;
            if (!targetId) return;
            links.push({
              targetPersonaId: targetId, locked: true, source: "manual",
              relationLabel: "认识的伙伴",
              callsign: "",
              familiarity: 60,
              attitude: ""
            });
            mountModal();
          };
        }
        footer.querySelector("#sgCancel").onclick = closeModal;
        footer.querySelector("#sgSave").onclick = async () => {
          captureFromDom(body);
          try {
            const mutations = [];
            const add = (op, targetPersonaId, baseRevision, link) =>
              mutations.push({ op, targetPersonaId, baseRevision, mutationId: crypto.randomUUID(), link });
            for (const [id, old] of initial) {
              if (!links.some(l => l.targetPersonaId === id)) add("delete", id, old.revision);
            }
            for (const link of links) {
              const id = link.targetPersonaId;
              const old = initial.get(id);
              let revision = old?.revision ?? deletedRevisions[id] ?? 0;
              const edited = !old || ["relationLabel", "callsign", "familiarity", "attitude"].some(k => (old[k] ?? "") !== (link[k] ?? ""));
              if (edited) add("upsert", id, revision++, link);
              if (link.explicitLock && link.locked !== (edited || old?.locked)) add(link.locked ? "lock" : "unlock", id, revision);
            }
            await api(`/api/personas/${encodeURIComponent(card.id)}/social-links`, {
              method: "PUT",
              body: JSON.stringify({ mutations })
            });
            closeModal();
            toast(`已保存「${card.displayName}」的关系网`, "ok");
            await maybeAutoSync();
          } catch (e) {
            toast("保存关系网失败：" + e.message, "err");
          }
        };
      }
    });
  };
  mountModal();
}

function openRelationshipModal(card) {
  const rel = card.relationship || { intimacy: 50, relationshipLabel: "", userCallsign: "", mood: "", impression: "" };
  const presets = ["心有灵犀的专属伴侣", "并肩作战的默契搭档", "无话不谈的亲密挚友", "温柔体贴的日常伙伴", "专业高效的研发顾问"];
  openModal({
    title: `编辑羁绊与关系档案 · ${card.displayName}`,
    bodyHtml: `
      <div class="muted">此关系档案会随人设卡同步到云端；在日常对话中，人设也会根据相处自然演进亲密度与心境。</div>
      <div class="slider-item">
        <div class="slider-head">
          <span>当前亲密度（0 - 100）</span>
          <span id="relScoreVal" class="slider-val">${rel.intimacy ?? 50} · ${esc(rel.stage || deriveIntimacyStageUi(rel.intimacy ?? 50))}</span>
        </div>
        <input id="relIntimacy" type="range" min="0" max="100" value="${rel.intimacy ?? 50}" />
      </div>
      <label class="field">人设眼中的当前关系 *
        <input id="relLabel" value="${esc(rel.relationshipLabel || "")}" placeholder="例如：心有灵犀的专属猫猫伴侣 / 默契搭档" />
      </label>
      <div class="chips">
        ${presets.map((p) => `<button type="button" class="chip" data-rel-preset="${esc(p)}">${esc(p)}</button>`).join("")}
      </div>
      <div class="grid2">
        <label class="field">人设默认对你的称呼
          <input id="relCallsign" value="${esc(rel.userCallsign || "")}" placeholder="例如：主人 / 搭档 / 昵称" />
        </label>
        <label class="field">当前心境 / 情绪
          <input id="relMood" value="${esc(rel.mood || "")}" placeholder="例如：温柔期待 / 元气满满" />
        </label>
      </div>
      <label class="field">对你的当下印象 / 关系注脚
        <textarea id="relImpression" style="min-height:68px" placeholder="例如：总是认真把细节记在心上，让人很安心。">${esc(rel.impression || "")}</textarea>
      </label>
    `,
    footerHtml: `<button id="relCancel" class="btn-secondary">取消</button><button id="relSave" class="btn-primary">保存关系档案</button>`,
    onMount: (body, footer) => {
      const range = body.querySelector("#relIntimacy");
      const valEl = body.querySelector("#relScoreVal");
      range.oninput = () => {
        const v = Number(range.value);
        valEl.textContent = `${v} · ${deriveIntimacyStageUi(v)}`;
      };
      body.querySelectorAll("[data-rel-preset]").forEach((btn) => {
        btn.onclick = () => { body.querySelector("#relLabel").value = btn.dataset.relPreset; };
      });
      footer.querySelector("#relCancel").onclick = closeModal;
      footer.querySelector("#relSave").onclick = async () => {
        try {
          await api(`/api/personas/${encodeURIComponent(card.id)}/relationship`, {
            method: "POST",
            body: JSON.stringify({
              intimacy: Number(range.value),
              relationshipLabel: body.querySelector("#relLabel").value.trim(),
              userCallsign: body.querySelector("#relCallsign").value.trim(),
              mood: body.querySelector("#relMood").value.trim(),
              impression: body.querySelector("#relImpression").value.trim()
            })
          });
          closeModal();
          toast("关系档案已保存", "ok");
          await maybeAutoSync();
          await refreshAll();
        } catch (e) {
          toast(e.message, "err");
        }
      };
    }
  });
}

function openLocalToneModal(card, initialPreset) {
  const cur = state.devicePersonaSettings[card.id] || { tonePreset: "default", customTone: "", addressOverride: "" };
  const selectedPreset = initialPreset || cur.tonePreset || "default";
  const deviceName = state.status?.deviceName || "本机";
  const templates = [
    { label: "公司办公（克制专业）", preset: "office", tone: "白天在公司办公，保持认真清晰带点克制，减少撒娇与颜文字，优先聚焦工作效率。", call: "" },
    { label: "家中休闲（亲密贴贴）", preset: "home", tone: "已经回到家了，可以放松撒娇、亲密贴贴，语气温暖黏人一点。", call: "" },
    { label: "公共场合（防社死）", preset: "office", tone: "身边可能有同事经过，回答保持得体专业、不出现过于亲昵的称呼与表情。", call: "" }
  ];

  openModal({
    title: `本机语气与称呼覆写 · ${card.displayName}`,
    bodyHtml: `
      <div class="muted">以下设置<strong>仅保存在当前电脑（${esc(deviceName)}）本地</strong>，绝不会同步到云端，也不会影响家里的另一台电脑。</div>
      <label class="field">本机场景预设
        <select id="ltPreset">
          ${LOCAL_TONE_PRESETS.map((p) => `<option value="${p.id}" ${selectedPreset === p.id ? "selected" : ""}>${esc(p.label)}</option>`).join("")}
        </select>
        <span id="ltPresetDesc" class="muted" style="font-size:10.5px;font-weight:400">${esc(LOCAL_TONE_PRESETS.find((x) => x.id === selectedPreset)?.desc || "")}</span>
      </label>
      <div class="chips">
        ${templates.map((t, i) => `<button type="button" class="chip" style="display:inline-flex;align-items:center;gap:4px" data-lt-tpl="${i}">${uiIcon("sparkles", 11)}<span>${esc(t.label)}</span></button>`).join("")}
      </div>
      <label class="field">本机自定义语气补充（可选，优先级高于默认风格）
        <textarea id="ltCustomTone" style="min-height:76px" placeholder="例如：在办公室保持认真克制，简洁专业；或者在家里可以尽情撒娇贴贴。">${esc(cur.customTone || "")}</textarea>
      </label>
      <label class="field">本机专属称呼覆写（可选，留空沿用人设默认称呼）
        <input id="ltAddress" value="${esc(cur.addressOverride || "")}" placeholder="例如：在公司改叫名字/老师，在家里叫专属昵称" />
      </label>
    `,
    footerHtml: `
      <button id="ltReset" class="btn-ghost">恢复跟随原设</button>
      <button id="ltCancel" class="btn-secondary">取消</button>
      <button id="ltSave" class="btn-primary">仅保存至本机</button>
    `,
    onMount: (body, footer) => {
      const presetSel = body.querySelector("#ltPreset");
      const presetDesc = body.querySelector("#ltPresetDesc");
      const syncPresetDesc = () => {
        if (presetDesc) presetDesc.textContent = LOCAL_TONE_PRESETS.find((x) => x.id === presetSel.value)?.desc || "";
      };
      presetSel.onchange = syncPresetDesc;
      body.querySelectorAll("[data-lt-tpl]").forEach((btn) => {
        btn.onclick = () => {
          const tpl = templates[Number(btn.dataset.ltTpl)];
          if (!tpl) return;
          presetSel.value = tpl.preset;
          syncNativeSelect(presetSel);
          syncPresetDesc();
          body.querySelector("#ltCustomTone").value = tpl.tone;
        };
      });
      footer.querySelector("#ltCancel").onclick = closeModal;
      footer.querySelector("#ltReset").onclick = async () => {
        const res = await api(`/api/personas/${encodeURIComponent(card.id)}/local-setting`, {
          method: "POST",
          body: JSON.stringify({ tonePreset: "default", customTone: "", addressOverride: "" })
        });
        state.devicePersonaSettings = res.devicePersonaSettings || {};
        closeModal();
        renderHeroPersona();
        toast("已恢复跟随人设原设", "ok");
      };
      footer.querySelector("#ltSave").onclick = async () => {
        try {
          const res = await api(`/api/personas/${encodeURIComponent(card.id)}/local-setting`, {
            method: "POST",
            body: JSON.stringify({
              tonePreset: body.querySelector("#ltPreset").value,
              customTone: body.querySelector("#ltCustomTone").value.trim(),
              addressOverride: body.querySelector("#ltAddress").value.trim()
            })
          });
          state.devicePersonaSettings = res.devicePersonaSettings || {};
          closeModal();
          renderHeroPersona();
          toast(`已保存至本机「${deviceName}」（不同步云端）`, "ok");
        } catch (e) {
          toast(e.message, "err");
        }
      };
    }
  });
}

function renderPersonaList() {
  const list = $("personaList");
  if (!state.personas.length) {
    list.innerHTML = `<div class="empty-state">还没有人设卡，点击右上角「+ 新建人设卡」开始。</div>`;
    return;
  }
  const pending = state.personas.filter((p) => p.permission?.needsConfirmation);
  const bulk = pending.length ? `<button type="button" class="btn-secondary btn-sm" data-p-act="confirm-all">批量确认开启自动记忆（${pending.length} 位待确认）</button>` : "";
  list.innerHTML = (state.globalMemoryEnabled === false ? '<div class="info-bar">全局自动记忆已暂停。可在 PWA 功能开关中恢复。</div>' : "") + bulk + state.personas.map((p) => {
    const isActive = p.id === state.activePersonaId;
    const counts = state.perPersonaCounts[p.id] || { memories: 0, autoMemories: 0, assets: 0 };
    const autoCfg = p.autoMemory ?? { sensitivity: "balanced" };
    const sensText = autoCfg.sensitivity === "low" ? "克制" : autoCfg.sensitivity === "high" ? "细腻" : "均衡";
    const autoBadge = p.permission?.effectiveEnabled
      ? `<span class="badge auto-mem">${uiIcon("sparkles", 11)} 自主记忆 · ${sensText}</span>`
      : `<span class="badge">${p.permission?.needsConfirmation ? "暂停 · 等待确认" :
          p.permission?.conflict
          ? "权限冲突 · 已禁止自动记忆，请编辑确认" : "自主记忆已关闭"}</span>`;
    const tagsHtml = (p.tags || []).map((t) => `<span class="badge">#${esc(t)}</span>`).join("");
    return `
      <div class="item-card">
        <div class="row between">
          <div class="row" style="gap:6px;flex:1;min-width:0">
            <strong>${esc(p.displayName)}</strong>
            <span class="muted">(${esc(p.id)} · v${p.version})</span>
          </div>
          ${isActive ? '<span class="badge ok">生效中</span>' : ''}
        </div>
        <div class="muted">${esc(p.description || p.anchorSummary || "")}</div>
        <div class="row" style="gap:5px">
          <span class="badge topic">${counts.memories} 条记忆</span>
          <span class="badge journal">${counts.assets} 份资源</span>
          ${autoBadge}
          <span class="badge">自主关系更新 · ${p.relationshipPolicy?.enabled ? "开启" : "关闭"}</span>
          ${p.permission?.needsConfirmation ? `<button class="btn-secondary btn-sm" data-p-act="confirm-memory" data-id="${esc(p.id)}">确认开启自动记忆</button>
            <button class="btn-secondary btn-sm" data-p-act="keep-disabled" data-id="${esc(p.id)}">保持关闭</button>` : ""}
          ${tagsHtml}
        </div>
        <div class="row">
          ${isActive
            ? `<button class="btn-ghost btn-sm" data-p-act="deactivate" data-id="${esc(p.id)}">暂不启用</button>`
            : `<button class="btn-primary btn-sm" data-p-act="activate" data-id="${esc(p.id)}">设为默认</button>`}
          <button class="btn-secondary btn-sm" data-p-act="enterVault" data-id="${esc(p.id)}">进入独立库</button>
          ${p.relationshipHistory?.length ? `<button class="btn-secondary btn-sm" data-p-act="history" data-id="${esc(p.id)}">关系历史与撤销</button>` : ""}
          <button class="btn-secondary btn-sm" data-p-act="social" data-id="${esc(p.id)}">关系网</button>
          <button class="btn-secondary btn-sm" data-p-act="edit" data-id="${esc(p.id)}">编辑</button>
          <button class="btn-secondary btn-sm" data-p-act="snaps" data-id="${esc(p.id)}">快照回滚</button>
          <button class="btn-danger btn-sm" data-p-act="del" data-id="${esc(p.id)}">删除</button>
        </div>
      </div>
    `;
  }).join("");

  list.querySelectorAll("[data-p-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const act = btn.dataset.pAct;
      const id = btn.dataset.id;
      const card = state.personas.find((x) => x.id === id);
      if (act === "confirm-all" || act === "confirm-memory" || act === "keep-disabled") {
        const enabled = act !== "keep-disabled";
        const ids = act === "confirm-all" ? pending.map((p) => p.id) : [id];
        if (enabled && !await confirmModal({ title: "确认自动记忆", message: `允许这 ${ids.length} 位待确认人设自动记录手记和主题记忆？`, confirmLabel: "确认开启" })) return;
        try {
          await api("/api/personas/confirm-memory", { method: "POST", body: JSON.stringify({ ids, enabled }) });
          await maybeAutoSync();
          await refreshAll();
        } catch (e) { toast(e.message, "err"); }
      } else if (act === "history" && card) {
        const describe = (rel) => rel ? [rel.intimacy, rel.relationshipLabel, rel.stage, rel.userCallsign, rel.mood, rel.impression].filter((x) => x != null).join(" · ") : "未设置";
        const message = card.relationshipHistory.map(({ before, after }) =>
          `${after.updatedAt} · ${after.updatedBy === "persona" ? "自主" : "手动"}\n${describe(before)} → ${describe(after)}`).join("\n\n");
        if (!await confirmModal({ title: "最近关系变化", message, confirmLabel: "撤销最近一次" })) return;
        try {
          await api("/api/personas/undo-relationship", { method: "POST", body: JSON.stringify({ id, version: card.version }) });
          await maybeAutoSync();
          await refreshAll();
        } catch (e) { toast(e.message, "err"); }
      } else if (act === "activate" || act === "deactivate") {
        await api("/api/personas/active", {
          method: "POST",
          body: JSON.stringify({ personaId: act === "activate" ? id : null })
        });
        if (act === "activate") state.viewingPersonaId = id;
        toast(act === "activate" ? "已切换默认人设卡并切换到她的独立库" : "已暂停全局默认人设", "ok");
        await refreshAll();
      } else if (act === "enterVault" && card) {
        await switchViewingPersona(card.id);
        switchTab("memories");
        toast(`已切换到「${card.displayName}」的专属记忆与资源库`, "ok");
      } else if (act === "social" && card) {
        openSocialGraphModal(card);
      } else if (act === "edit" && card) {
        openPersonaEditorModal(card);
      } else if (act === "snaps" && card) {
        openSnapshotsModal(card.id, card.displayName);
      } else if (act === "del" && card) {
        const ok = await confirmModal({
          title: "删除人设卡",
          message: `确认删除人设卡「${card.displayName}」？删除前会自动备份一份历史快照。`,
          confirmLabel: "确认删除",
          danger: true
        });
        if (!ok) return;
        await api(`/api/personas/${encodeURIComponent(id)}`, { method: "DELETE" });
        toast("已删除人设卡", "ok");
        await maybeAutoSync();
        await refreshAll();
      }
    });
  });
}

function renderWorkspaceBindings() {
  const list = $("workspaceBindList");
  const entries = Object.entries(state.workspaceBindings || {});
  if (!entries.length) {
    list.innerHTML = `<div class="muted">暂无工作区专属规则，所有目录默认继承全局人设。</div>`;
    return;
  }
  list.innerHTML = entries.map(([wsPath, personaId]) => {
    const p = state.personas.find((x) => x.id === personaId);
    const badge = personaId
      ? `<span class="badge topic">${esc(p ? p.displayName : personaId)}</span>`
      : `<span class="badge core">已禁用人设</span>`;
    return `
      <div class="item-card">
        <div class="row between">
          <span class="mono" style="flex:1">${esc(wsPath)}</span>
          ${badge}
        </div>
        <div class="row">
          <button class="btn-secondary btn-sm" data-ws-edit="${esc(wsPath)}">修改</button>
          <button class="btn-ghost btn-sm" data-ws-del="${esc(wsPath)}">恢复继承全局</button>
        </div>
      </div>
    `;
  }).join("");

  list.querySelectorAll("[data-ws-edit]").forEach((btn) => {
    btn.onclick = () => openWorkspaceBindModal(btn.dataset.wsEdit, state.workspaceBindings[btn.dataset.wsEdit]);
  });
  list.querySelectorAll("[data-ws-del]").forEach((btn) => {
    btn.onclick = async () => {
      await api("/api/workspaces/bind", {
        method: "POST",
        body: JSON.stringify({ workspacePath: btn.dataset.wsDel, unbind: true })
      });
      toast("已恢复继承全局人设", "ok");
      await loadPersonas();
    };
  });
}

async function openWorkspaceBindModal(initialPath = "", initialPersonaId = null) {
  let discovered = [];
  try {
    const res = await api("/api/workspaces/discover");
    discovered = res.workspaces || [];
  } catch {
    discovered = [];
  }

  const normalizedInitial = String(initialPath || "").replace(/\\/g, "/").toLowerCase();
  const matchedWs = discovered.find((w) => w.normalized === normalizedInitial);
  const firstCandidate = !initialPath && discovered.length ? discovered[0] : null;
  const resolvedInitialPath = initialPath || (firstCandidate ? firstCandidate.path : "");
  const resolvedInitialPersona = initialPath
    ? initialPersonaId
    : (firstCandidate && firstCandidate.hasBinding ? firstCandidate.boundPersonaId : null);

  const wsOptions = [
    ...discovered.map((w) => {
      const p = state.personas.find((x) => x.id === w.boundPersonaId);
      const badge = w.hasBinding
        ? (w.boundPersonaId ? `已绑定：${p ? p.displayName : w.boundPersonaId}` : "已禁用人设")
        : "未绑定";
      const badgeClass = w.hasBinding ? (w.boundPersonaId ? "bound" : "disabled") : "";
      return {
        value: w.path,
        label: w.name,
        sub: w.path,
        badge,
        badgeClass
      };
    }),
    {
      value: "__custom__",
      label: "手动输入其他工作区路径...",
      sub: "在下方输入框粘贴绝对路径"
    }
  ];
  const initialWsValue = matchedWs
    ? matchedWs.path
    : (firstCandidate ? firstCandidate.path : "__custom__");

  const personaOptions = [
    {
      value: "__disable__",
      label: "禁用人设",
      sub: "该目录不注入人设与记忆",
      badge: "中性",
      badgeClass: "disabled"
    },
    ...state.personas.map((p) => ({
      value: p.id,
      label: p.displayName,
      sub: p.id,
      badge: p.id === state.activePersonaId ? "默认" : "人设",
      badgeClass: "bound"
    }))
  ];
  const initialPersonaValue = resolvedInitialPersona === null ? "__disable__" : resolvedInitialPersona;

  openModal({
    title: "配置工作区专属人设绑定",
    bodyHtml: `
      <label class="field">选择已创建的工作区（自动发现本机 Antigravity 工作区）
        <div id="wsDiscoveredSelect"></div>
      </label>
      <label class="field">工作区绝对路径 *
        <input id="wsPathInput" value="${esc(resolvedInitialPath)}" placeholder="例如：F:\\projects\\work-repo" />
      </label>
      <label class="field">生效策略
        <div id="wsPersonaSelect"></div>
      </label>
    `,
    footerHtml: `<button id="wsCancel" class="btn-secondary">取消</button><button id="wsSave" class="btn-primary">保存绑定</button>`,
    onMount: (body, footer) => {
      const pathInput = body.querySelector("#wsPathInput");
      let personaDropdown = null;

      mountCustomSelect(body.querySelector("#wsDiscoveredSelect"), {
        options: wsOptions,
        value: initialWsValue,
        onChange: (val) => {
          if (val === "__custom__") {
            pathInput.value = "";
            pathInput.focus();
            return;
          }
          pathInput.value = val;
          const hit = discovered.find((w) => w.path === val);
          if (hit && hit.hasBinding && personaDropdown) {
            personaDropdown.setValue(hit.boundPersonaId === null ? "__disable__" : hit.boundPersonaId);
          }
        }
      });

      personaDropdown = mountCustomSelect(body.querySelector("#wsPersonaSelect"), {
        options: personaOptions,
        value: initialPersonaValue
      });

      footer.querySelector("#wsCancel").onclick = closeModal;
      footer.querySelector("#wsSave").onclick = async () => {
        try {
          const wsPath = pathInput.value.trim();
          const sel = personaDropdown.getValue();
          await api("/api/workspaces/bind", {
            method: "POST",
            body: JSON.stringify({
              workspacePath: wsPath,
              personaId: sel === "__disable__" ? null : sel
            })
          });
          closeModal();
          toast("工作区绑定已保存", "ok");
          await loadPersonas();
        } catch (e) {
          toast(e.message, "err");
        }
      };
    }
  });
}

$("btnAddWorkspaceBind").addEventListener("click", () => openWorkspaceBindModal());

function openPersonaEditorModal(card = null) {
  const autoCfg = { ...card?.autoMemory, enabled: !card || card.granted === true };
  openModal({
    title: card ? `编辑人设卡 · ${card.displayName}` : "新建人设卡",
    wide: true,
    bodyHtml: `
      <div class="grid2">
        <label class="field">人设名称 *<input id="epName" value="${esc(card?.name || "")}" placeholder="例如：Gemini" /></label>
        <label class="field">显示标题<input id="epDisplay" value="${esc(card?.displayName || "")}" placeholder="例如：Gemini（专属搭档）" /></label>
      </div>
      <div class="grid2">
        <label class="field">简介<input id="epDesc" value="${esc(card?.description || "")}" placeholder="一句话介绍角色定位" /></label>
        <label class="field">标签（逗号分隔）<input id="epTags" value="${esc((card?.tags || []).join(", "))}" placeholder="猫娘, 搭档" /></label>
      </div>
      <div class="ts-group">
        <div class="ts-group-title">
          <span class="title-with-ico">${uiTile("sparkles", 11, "sm")}<span>人设自主记录记忆（专属独立库）</span></span>
          <label class="switch">
            <input id="epAutoEnabled" type="checkbox" ${autoCfg.enabled !== false ? "checked" : ""} />
            <span class="switch-track"></span>
            <span>开启自主记录</span>
          </label>
        </div>
        <label class="switch">
          <input id="epRelationship" type="checkbox" ${card?.relationshipPolicy?.enabled ? "checked" : ""}>
          <span class="switch-track"></span><span>允许自主更新关系、心情与印象（亲密度每次最多 5 点）</span>
        </label>
        <div class="grid2">
          <label class="field">记录细腻度
            <select id="epAutoSens">
              <option value="low" ${autoCfg.sensitivity === "low" ? "selected" : ""}>克制（仅重大里程碑与明确约定）</option>
              <option value="balanced" ${!autoCfg.sensitivity || autoCfg.sensitivity === "balanced" ? "selected" : ""}>均衡（重要情绪、偏好、作品与决策）</option>
              <option value="high" ${autoCfg.sensitivity === "high" ? "selected" : ""}>细腻（细致捕捉日常心动与小习惯）</option>
            </select>
          </label>
          <label class="field">自定义关注重点（可选）
            <input id="epAutoCriteria" value="${esc(autoCfg.customCriteria || "")}" placeholder="如：新衣服、相处约定、小猫、关键决策" />
          </label>
        </div>
      </div>
      <label class="field">精简锚点摘要（长对话防掉线 PreInvocation 自动注入）
        <textarea id="epAnchor" style="min-height:64px">${esc(card?.anchorSummary || "")}</textarea>
      </label>
      <label class="field">
        <span class="row between"><span>完整人设 Prompt 正文 *（桌面工作 + 通用兜底）</span><span id="epCount" class="muted"></span></span>
        <textarea id="epPrompt" style="min-height:190px">${esc(card?.systemPrompt || "")}</textarea>
      </label>
      <label class="field">
        <span class="row between"><span>手机 PWA 聊天专用精简人设（可选，留空自动使用完整人设）</span><span id="epChatCount" class="muted"></span></span>
        <textarea id="epChatPrompt" style="min-height:120px" placeholder="可放 500–800 字高纯度性格、称呼与聊天节奏（剥离桌面工作准则，大幅提升轻量模型沉浸感）">${esc(card?.chatSystemPrompt || "")}</textarea>
      </label>
    `,
    footerHtml: `
      <button id="epCancel" class="btn-secondary">取消</button>
      <button id="epSave" class="btn-primary">保存人设卡</button>
    `,
    onMount: (body, footer) => {
      const promptEl = body.querySelector("#epPrompt");
      const countEl = body.querySelector("#epCount");
      const chatPromptEl = body.querySelector("#epChatPrompt");
      const chatCountEl = body.querySelector("#epChatCount");
      const updateCount = () => {
        const len = promptEl.value.length;
        countEl.textContent = `${len} 字符 · ≈ ${Math.ceil(len * 0.65)} Tokens`;
        const cLen = chatPromptEl.value.trim().length;
        chatCountEl.textContent = cLen > 0 ? `${cLen} 字符 · ≈ ${Math.ceil(cLen * 0.65)} Tokens` : "未设置（回退完整人设）";
      };
      promptEl.addEventListener("input", updateCount);
      chatPromptEl.addEventListener("input", updateCount);
      updateCount();

      footer.querySelector("#epCancel").onclick = closeModal;
      footer.querySelector("#epSave").onclick = async () => {
        try {
          await api("/api/personas", {
            method: "POST",
            body: JSON.stringify({
              id: card?.id || undefined,
              expectedVersion: card?.version,
              relationshipPolicy: { enabled: body.querySelector("#epRelationship").checked },
              name: body.querySelector("#epName").value,
              displayName: body.querySelector("#epDisplay").value || undefined,
              description: body.querySelector("#epDesc").value,
              tags: splitTags(body.querySelector("#epTags").value),
              anchorSummary: body.querySelector("#epAnchor").value || undefined,
              systemPrompt: promptEl.value,
              chatSystemPrompt: chatPromptEl.value.trim() || null,
              autoMemory: card?.permission?.needsConfirmation && !body.querySelector("#epAutoEnabled").checked ? undefined : {
                enabled: body.querySelector("#epAutoEnabled").checked,
                sensitivity: body.querySelector("#epAutoSens").value,
                customCriteria: body.querySelector("#epAutoCriteria").value.trim() || undefined
              }
            })
          });
          closeModal();
          toast("人设卡已保存（旧版本已留存快照）", "ok");
          await maybeAutoSync();
          await refreshAll();
        } catch (e) {
          toast(e.message, "err");
        }
      };
    }
  });
}

$("btnGroupPrivacy").addEventListener("click", openGroupPrivacy);
$("btnOpenNewPersona").addEventListener("click", () => openPersonaEditorModal(null));

async function openSnapshotsModal(personaId, displayName) {
  try {
    const { snapshots } = await api(`/api/personas/${encodeURIComponent(personaId)}/snapshots`);
    const listHtml = snapshots.length
      ? snapshots.map((s) => `
          <div class="item-card">
            <div class="row between">
              <div><strong>v${s.version}</strong> <span class="muted mono">${esc(s.filename)}</span></div>
              <span class="muted">${formatRelTime(s.updatedAt)}</span>
            </div>
            <div class="muted">${esc(s.preview)}</div>
            <div class="row">
              <button class="btn-secondary btn-sm" data-snap-view="${esc(s.filename)}">查看全文</button>
              <button class="btn-primary btn-sm" data-snap-restore="${esc(s.filename)}">回滚到此版本</button>
            </div>
          </div>
        `).join("")
      : `<div class="empty-state">暂无历史快照（每次修改或同步冲突时会自动保存快照）。</div>`;

    openModal({
      title: `历史快照 · ${displayName}`,
      wide: true,
      bodyHtml: `<div class="stack">${listHtml}</div><pre id="snapPreview" class="code-pre" style="display:none"></pre>`,
      footerHtml: `<button id="snapClose" class="btn-secondary">关闭</button>`,
      onMount: (body, footer) => {
        footer.querySelector("#snapClose").onclick = closeModal;
        body.querySelectorAll("[data-snap-view]").forEach((btn) => {
          btn.onclick = async () => {
            const fname = btn.dataset.snapView;
            const { snapshot } = await api(`/api/personas/${encodeURIComponent(personaId)}/snapshots/${encodeURIComponent(fname)}`);
            const pre = body.querySelector("#snapPreview");
            pre.textContent = snapshot.systemPrompt || "";
            pre.style.display = "block";
            pre.scrollIntoView({ behavior: "smooth" });
          };
        });
        body.querySelectorAll("[data-snap-restore]").forEach((btn) => {
          btn.onclick = async () => {
            const fname = btn.dataset.snapRestore;
            await api(`/api/personas/${encodeURIComponent(personaId)}/restore`, {
              method: "POST",
              body: JSON.stringify({ snapshot: fname })
            });
            closeModal();
            toast("已回滚到选定版本", "ok");
            await maybeAutoSync();
            await refreshAll();
          };
        });
      }
    });
  } catch (e) {
    toast(e.message, "err");
  }
}

// ---- Handoff ("跨端 / 跨对话接力") ----

function isHandoffActive(handoff) {
  return Boolean(handoff) && (handoff.status ?? "active") === "active";
}

function buildHandoffPrompt(handoff) {
  if (!handoff) return "";
  const lines = [];
  lines.push(`【CloudSoul 接力快照 · ${handoff.id || "handoff"}】`);
  lines.push(
    `来源：${handoff.deviceName || "未知设备"}${handoff.sourceSessionTitle ? ` · ${handoff.sourceSessionTitle}` : ""}`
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

function renderHandoffBanner() {
  const banner = $("handoffBanner");
  if (!banner) return;
  const h = state.handoff;
  if (!h || !isHandoffActive(h) || state.handoffDismissedIds.includes(h.id)) {
    banner.style.display = "none";
    banner.innerHTML = "";
    return;
  }
  banner.style.display = "flex";
  const steps = h.nextSteps || [];
  banner.innerHTML = `
    <div class="row between handoff-banner-head">
      <div class="handoff-banner-title">
        <span class="handoff-banner-dot"></span>
        <strong>跨端 / 跨对话接力 · 来自 ${esc(h.deviceName || "未知设备")}${h.sourceSessionTitle ? ` · ${esc(h.sourceSessionTitle)}` : ""}</strong>
      </div>
      <span class="muted">${formatRelTime(h.updatedAt)}</span>
    </div>
    <div class="handoff-banner-summary">${esc(h.summary || "")}</div>
    ${steps.length ? `<div class="muted handoff-banner-steps">下一步：${esc(steps.slice(0, 3).join(" · "))}${steps.length > 3 ? " …" : ""}</div>` : ""}
    <div class="row handoff-banner-actions">
      <button id="btnHandoffCopyPrompt" class="btn-secondary btn-sm" type="button">复制续聊提示</button>
      <button id="btnHandoffMarkComplete" class="btn-secondary btn-sm" type="button">标记完成接力</button>
      <button id="btnHandoffDismiss" class="btn-ghost btn-sm" type="button">暂不接力</button>
      <button id="btnHandoffView" class="btn-ghost btn-sm" type="button">查看 / 编辑</button>
    </div>
  `;
  $("btnHandoffCopyPrompt").onclick = async () => {
    const ok = await copyTextWithFallback(buildHandoffPrompt(h));
    toast(ok ? "已复制续聊提示" : "复制失败，请打开接力面板手动复制", ok ? "ok" : "warn");
  };
  $("btnHandoffMarkComplete").onclick = () => setHandoffStatusFromUi("completed");
  $("btnHandoffDismiss").onclick = () => {
    if (!state.handoffDismissedIds.includes(h.id)) state.handoffDismissedIds.push(h.id);
    renderHandoffBanner();
    toast("已暂不接力，可随时在「跨端接力」面板中查看或标记完成", "info");
  };
  $("btnHandoffView").onclick = openHandoffModal;
}

async function loadHandoff() {
  const pid = getCurrentVaultPersonaId();
  const qs = pid ? `?personaId=${encodeURIComponent(pid)}` : "";
  const { handoff } = await api("/api/handoff" + qs);
  state.handoff = handoff;
  renderHandoffBanner();
}

async function setHandoffStatusFromUi(status, opts = {}) {
  const pid = getCurrentVaultPersonaId();
  if (!pid) {
    toast("请先选择一个人设卡", "warn");
    return;
  }
  try {
    const data = await api("/api/handoff/status", {
      method: "POST",
      body: JSON.stringify({ personaId: pid, status })
    });
    if (data.handoff) state.handoff = data.handoff;
    if (status === "active" && data.handoff) {
      state.handoffDismissedIds = state.handoffDismissedIds.filter((id) => id !== data.handoff.id);
    }
    toast(status === "completed" ? "已标记为完成接力" : "已重新激活为待接力", "ok");
    await maybeAutoSync();
    await loadHandoff();
    if (opts.reopenModal) openHandoffModal();
  } catch (e) {
    toast(e.message, "err");
  }
}

function openHandoffModal() {
  const h = state.handoff;
  const active = isHandoffActive(h);
  const statusBadge = h
    ? `<span class="badge ${active ? "handoff-status-active" : "handoff-status-completed"}">${active ? "待接力" : "已完成"}</span>`
    : `<span class="badge">暂无快照</span>`;
  const stepsHtml = (h?.nextSteps || []).map((s) => `<li>${esc(s)}</li>`).join("");
  const completedMeta = h?.completedAt
    ? ` · 完成于 ${esc(formatLocalDateTime(h.completedAt) || h.completedAt)}${h.completedByDevice ? `（${esc(h.completedByDevice)}）` : ""}`
    : "";
  const currentHtml = h
    ? `<div class="handoff-current-meta muted">
         来自 ${esc(h.deviceName || "未知设备")}${h.sourceSessionTitle ? ` · ${esc(h.sourceSessionTitle)}` : ""} · ${formatRelTime(h.updatedAt)}${completedMeta}
       </div>
       <div class="handoff-current-summary">${esc(h.summary || "")}</div>
       ${stepsHtml ? `<div class="handoff-current-steps"><div class="muted">下一步</div><ul>${stepsHtml}</ul></div>` : ""}
       <div class="row handoff-current-actions">
         ${active ? `<button id="hoMarkComplete" class="btn-primary btn-sm" type="button">标记完成接力</button>` : `<button id="hoReactivate" class="btn-primary btn-sm" type="button">重新激活为待接力</button>`}
         <button id="hoCopyPrompt" class="btn-secondary btn-sm" type="button">复制续聊提示</button>
       </div>`
    : `<div class="muted">还没有接力快照。离开前或换一个新对话前，写一句当前进度，另一台设备 / 另一个对话就能续上。</div>`;
  const autoOn = state.status?.autoInjectHandoffOnStart !== false;
  openModal({
    title: "跨端 / 跨对话接力",
    wide: true,
    bodyHtml: `
      <div class="handoff-modal">
        <section class="handoff-current-card">
          <div class="row between">
            <strong>当前接力快照</strong>
            ${statusBadge}
          </div>
          ${currentHtml}
        </section>
        <label class="switch handoff-auto-switch">
          <input id="hoAutoInject" type="checkbox" ${autoOn ? "checked" : ""} />
          <span class="switch-track"></span>
          <span>新对话自动续上待接力快照</span>
        </label>
        <div class="muted handoff-auto-hint">开启后，新对话会自动带入上方「待接力」快照；已有对话收到新快照时仍会提示是否接入。关闭只影响新对话的自动注入。</div>
        <div class="pwa-divider"></div>
        <section class="handoff-compose-card">
          <div class="row between" style="gap:8px;flex-wrap:wrap">
            <strong>发起新接力（跨端 / 跨对话）</strong>
            <div class="row handoff-ai-bar" style="gap:6px">
              <select id="hoDraftSource" class="handoff-source-select" aria-label="AI 提炼来源">
                <option value="current">当前对话 + 最近手记</option>
                <option value="text">整理当前摘要框 / 粘贴文本</option>
                <option value="memories">仅最近 5 条手记</option>
              </select>
              <button id="hoAiDraft" class="btn-secondary btn-sm" type="button">
                ${uiIcon("sparkles", 13)}
                <span id="hoAiDraftLabel">AI 提炼</span>
              </button>
            </div>
          </div>
          <div id="hoDraftHint" class="muted handoff-auto-hint" hidden></div>
          <div class="muted handoff-auto-hint">保存后会生成一条新的「待接力」快照并同步给其他设备；可直接从云端会话、近期手记或粘贴的对话片段一键 AI 提炼。</div>
          <label class="field">来源会话标题（可选）
            <input id="hoSourceTitle" placeholder="例如：周三晚上 · 海边的约定" value="${esc(active ? h?.sourceSessionTitle || "" : "")}" />
          </label>
          <label class="field">当前进度总结 *
            <textarea id="hoSummary" placeholder="例如：完成了 R2 接入和 12 张立绘入库，或直接粘贴对话片段后点击上方「AI 提炼」...">${esc(active ? h?.summary || "" : "")}</textarea>
          </label>
          <label class="field">下一步计划（每行一条）
            <textarea id="hoSteps" style="min-height:72px" placeholder="回家在第二台电脑测试配对&#10;体验缩略图懒加载">${esc(active ? (h?.nextSteps || []).join("\n") : "")}</textarea>
          </label>
        </section>
      </div>
    `,
    footerHtml: `<button id="hoCancel" class="btn-secondary" type="button">取消</button><button id="hoSave" class="btn-primary" type="button">保存待接力快照</button>`,
    onMount: (body, footer) => {
      const autoToggle = body.querySelector("#hoAutoInject");
      autoToggle.onchange = async () => {
        const checked = autoToggle.checked;
        try {
          const data = await api("/api/settings", {
            method: "POST",
            body: JSON.stringify({ autoInjectHandoffOnStart: checked })
          });
          if (data.status) state.status = data.status;
          if ($("chkAutoInjectHandoffStart")) $("chkAutoInjectHandoffStart").checked = checked;
          toast(
            checked ? "已开启新对话自动续上待接力快照" : "已关闭新对话自动续上待接力快照",
            "ok"
          );
        } catch (e) {
          autoToggle.checked = !checked;
          toast(e.message, "err");
        }
      };
      const markBtn = body.querySelector("#hoMarkComplete");
      if (markBtn) markBtn.onclick = () => setHandoffStatusFromUi("completed", { reopenModal: true });
      const reactivateBtn = body.querySelector("#hoReactivate");
      if (reactivateBtn) {
        reactivateBtn.onclick = () => setHandoffStatusFromUi("active", { reopenModal: true });
      }
      const copyBtn = body.querySelector("#hoCopyPrompt");
      if (copyBtn) {
        copyBtn.onclick = async () => {
          const ok = await copyTextWithFallback(buildHandoffPrompt(state.handoff));
          toast(ok ? "已复制续聊提示" : "复制失败，请手动选择文本", ok ? "ok" : "warn");
        };
      }

      // Load active Antigravity dialog + latest journals + R2 cloud sessions for 1-click AI summarize
      const sourceSelect = body.querySelector("#hoDraftSource");
      const aiDraftBtn = body.querySelector("#hoAiDraft");
      const aiDraftLabel = body.querySelector("#hoAiDraftLabel");
      const draftHint = body.querySelector("#hoDraftHint");
      const pid = getCurrentVaultPersonaId();
      if (sourceSelect && pid) {
        api(`/api/handoff/sources?personaId=${encodeURIComponent(pid)}`)
          .then((res) => {
            if (!sourceSelect.isConnected) return;
            const activeConv = res.activeConversation || { available: false, messageCount: 0 };
            const journals = res.recentJournals || { count: 0, titles: [] };
            const sessions = Array.isArray(res.sessions) ? res.sessions : [];
            const currentLabel = activeConv.available
              ? `当前对话 (${activeConv.messageCount}条) + 最近手记 (${journals.count}条)`
              : `当前对话 + 最近手记 (${journals.count}条)`;
            const optsHtml =
              `<option value="current">${esc(currentLabel)}</option>` +
              sessions
                .map(
                  (s) =>
                    `<option value="session:${esc(s.id)}">云端会话 · ${esc(s.title)} (${s.messageCount}条) + 手记</option>`
                )
                .join("") +
              `<option value="text">整理当前摘要框 / 粘贴文本</option>` +
              `<option value="memories">仅最近 ${journals.count || 5} 条手记</option>`;
            sourceSelect.innerHTML = optsHtml;
            sourceSelect.value =
              activeConv.available || sessions.length === 0 ? "current" : `session:${sessions[0].id}`;
            syncNativeSelect(sourceSelect);
          })
          .catch(() => {});
      }

      if (aiDraftBtn && sourceSelect) {
        aiDraftBtn.onclick = async () => {
          const rawVal = sourceSelect.value || "current";
          let sourceType = "current";
          let sessionId;
          if (rawVal.startsWith("session:")) {
            sourceType = "session";
            sessionId = rawVal.slice("session:".length);
          } else if (rawVal === "text" || rawVal === "memories" || rawVal === "current") {
            sourceType = rawVal;
          }
          const rawText = body.querySelector("#hoSummary").value.trim();
          if (sourceType === "text" && !rawText) {
            toast("请先在「当前进度总结」里粘贴对话记录或要点，再点击 AI 提炼", "warn");
            return;
          }
          aiDraftBtn.disabled = true;
          if (aiDraftLabel) aiDraftLabel.textContent = "提炼中...";
          if (draftHint) draftHint.hidden = true;
          try {
            const manualTitle =
              sourceType === "session" || sourceType === "text"
                ? body.querySelector("#hoSourceTitle").value.trim() || undefined
                : undefined;
            const res = await api("/api/handoff/summarize", {
              method: "POST",
              body: JSON.stringify({
                personaId: pid || undefined,
                sourceType,
                ...(sessionId ? { sessionId } : {}),
                ...(sourceType === "text" ? { rawText } : {}),
                ...(manualTitle ? { sourceSessionTitle: manualTitle } : {})
              })
            });
            if (typeof res.summary === "string" && res.summary.trim()) {
              body.querySelector("#hoSummary").value = res.summary.trim();
              body.querySelector("#hoSteps").value = (Array.isArray(res.nextSteps) ? res.nextSteps : []).join("\n");
            }
            if (res.suggestedTitle && (sourceType === "current" || sourceType === "memories" || !body.querySelector("#hoSourceTitle").value.trim())) {
              body.querySelector("#hoSourceTitle").value = res.suggestedTitle;
            }
            if (draftHint) {
              const used = res.sourcesUsed || {};
              const refParts = [];
              if (used.chatCount > 0) refParts.push(`对话 ${used.chatCount} 条`);
              if (used.journalCount > 0) refParts.push(`最新手记 ${used.journalCount} 条`);
              const refText = refParts.length ? ` · 参考：${refParts.join(" + ")}` : "";
              draftHint.textContent =
                res.source === "llm"
                  ? `已由 ${res.endpointName || "模型"} 提炼${refText}，可修改后保存`
                  : `${res.warning || "已按完整语句边界整理为草稿"}${refText}`;
              draftHint.hidden = false;
            }
            toast(res.source === "llm" ? "AI 接力摘要已生成" : "已生成整理草稿", res.source === "llm" ? "ok" : "info");
          } catch (e) {
            toast("AI 提炼失败：" + e.message, "err");
          } finally {
            aiDraftBtn.disabled = false;
            if (aiDraftLabel) aiDraftLabel.textContent = "AI 提炼";
          }
        };
      }

      footer.querySelector("#hoCancel").onclick = closeModal;
      footer.querySelector("#hoSave").onclick = async () => {
        const summary = body.querySelector("#hoSummary").value.trim();
        if (!summary) {
          toast("请先填写当前进度总结", "warn");
          return;
        }
        const nextSteps = body
          .querySelector("#hoSteps")
          .value.split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        const sourceSessionTitle = body.querySelector("#hoSourceTitle").value.trim();
        const saveBtn = footer.querySelector("#hoSave");
        saveBtn.disabled = true;
        saveBtn.textContent = "保存中...";
        try {
          await api("/api/handoff", {
            method: "POST",
            body: JSON.stringify({
              personaId: getCurrentVaultPersonaId() || undefined,
              summary,
              nextSteps,
              sourceSessionTitle: sourceSessionTitle || undefined
            })
          });
          closeModal();
          toast("接力快照已保存为待接力", "ok");
          await maybeAutoSync();
          await loadHandoff();
        } catch (e) {
          toast(e.message, "err");
          saveBtn.disabled = false;
          saveBtn.textContent = "保存待接力快照";
        }
      };
    }
  });
}

// ---- Bi-directional Memory <-> Asset Links ----

function getLinkedAssetsForMemory(mem) {
  const ids = new Set(mem.linkedAssetIds || []);
  for (const a of state.assets) {
    if ((a.linkedMemoryIds || []).includes(mem.id)) {
      ids.add(a.id);
    }
  }
  return state.assets.filter((a) => ids.has(a.id));
}

function getLinkedMemoriesForAsset(asset) {
  const ids = new Set(asset.linkedMemoryIds || []);
  for (const m of state.memories) {
    if ((m.linkedAssetIds || []).includes(asset.id)) {
      ids.add(m.id);
    }
  }
  return state.memories.filter((m) => ids.has(m.id));
}

function openAssetByIdInLightbox(assetId) {
  const idx = state.filteredAssets.findIndex((a) => a.id === assetId);
  if (idx >= 0) {
    openAssetLightbox(idx);
    return;
  }
  const allIdx = state.assets.findIndex((a) => a.id === assetId);
  if (allIdx >= 0) {
    state.assetTag = "";
    state.filteredAssets = state.assets;
    openAssetLightbox(allIdx);
  }
}

// ---- Memories & Timeline View ----

async function loadMemories() {
  const pid = getCurrentVaultPersonaId();
  if (!pid) {
    state.memories = [];
    renderMemories();
    return;
  }
  const q = $("mSearch").value.trim();
  const qs = new URLSearchParams();
  qs.set("personaId", pid);
  if (state.memLayer) qs.set("layer", state.memLayer);
  if (state.memOnlyAuto) qs.set("source", "auto");
  if (state.memArchived) qs.set("includeArchived", "true");
  if (q) qs.set("q", q);
  const { memories } = await api("/api/memories?" + qs.toString());
  state.memories = memories;
  if (!q && !state.memLayer && !state.memOnlyAuto && !state.memArchived && pid === state.activePersonaId) {
    state.heroMemories = memories;
  }
  renderMemories();
  renderHeroPersona();
}

function updateMemViewButton() {
  const isTl = state.memView === "timeline";
  $("btnToggleMemView").textContent = isTl ? "卡片视图" : "时间轴";
  const orderBtn = $("btnToggleMemOrder");
  if (orderBtn) {
    orderBtn.style.display = isTl ? "inline-flex" : "none";
    orderBtn.textContent = state.memOrder === "asc" ? "最早优先" : "最新优先";
  }
}
updateMemViewButton();

$("btnToggleMemView").addEventListener("click", () => {
  state.memView = state.memView === "timeline" ? "cards" : "timeline";
  localStorage.setItem("cs_mem_view", state.memView);
  updateMemViewButton();
  renderMemories();
});

$("btnToggleMemOrder").addEventListener("click", () => {
  state.memOrder = state.memOrder === "asc" ? "desc" : "asc";
  localStorage.setItem("cs_mem_order", state.memOrder);
  updateMemViewButton();
  renderMemories();
});

function renderMemoryCardInner(m, options = {}) {
  const stars = renderStarsSvg(m.importance || 3);
  const layerLabel = m.layer === "core" ? "L0 核心" : m.layer === "topic" ? "L1 主题" : "L2 手记";
  const dt = getMemoryDisplayTime(m);
  const tags = [
    m.topic ? `<span class="badge">${uiIcon("folder", 11)} ${esc(m.topic)}</span>` : "",
    ...(m.tags || []).map((t) => `<span class="badge">#${esc(t)}</span>`)
  ].join("");

  const linkedAssets = getLinkedAssetsForMemory(m);
  const linkedStripHtml = linkedAssets.length
    ? `<div class="linked-strip">${linkedAssets.map((a) => {
        const inner = isImageAsset(a) && (a.hasThumb || a.cachedLocally)
          ? `<img src="${assetThumbUrl(a.id)}" alt="${esc(a.filename)}" loading="lazy" />`
          : `<div style="font-size:10px;padding:4px;text-align:center;color:var(--muted)">${esc(a.filename.slice(0, 6))}</div>`;
        return `<div class="mini-thumb" data-open-asset="${esc(a.id)}" title="点击放大查看：${esc(a.filename)}">${inner}</div>`;
      }).join("")}</div>`
    : "";

  const autoBadge = m.source === "auto" ? `<span class="badge auto-mem">${uiIcon("sparkles", 11)} 自主回忆</span>` : "";
  const moodBadge = m.mood ? `<span class="badge mood">${uiIcon("mood", 11)} ${esc(m.mood)}</span>` : "";
  const timeMetaHtml = !options.hideTime && dt.label
    ? `<span class="mem-meta-time" title="记录时间：${esc(formatLocalDateTime(m.createdAt || m.updatedAt))}">${esc(dt.label)}</span>`
    : "";

  return `
    <div class="item-card ${m.archived ? "archived" : ""}">
      <div class="row between" style="align-items:flex-start">
        <div class="row" style="gap:6px;flex:1;min-width:0">
          <span class="badge ${esc(m.layer)}">${layerLabel}</span>
          ${autoBadge}
          ${moodBadge}
          <strong>${esc(m.title)}</strong>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:2px;flex-shrink:0">
          <span class="stars" title="重要度 ${m.importance}/5">${stars}</span>
          ${timeMetaHtml}
        </div>
      </div>
      <div class="mem-content" title="点击展开 / 收起全文">${esc(m.content)}</div>
      ${linkedStripHtml}
      <div class="row between">
        <div class="row" style="gap:4px">${tags}</div>
        <div class="row" style="gap:4px;flex-shrink:0">
          <button class="btn-secondary btn-sm" data-m-act="edit" data-id="${esc(m.id)}">编辑</button>
          <button class="btn-ghost btn-sm" data-m-act="toggleArchive" data-id="${esc(m.id)}">${m.archived ? "恢复" : "归档"}</button>
        </div>
      </div>
    </div>
  `;
}

function renderMemories() {
  const list = $("memoryList");
  if (!state.memories.length) {
    list.className = "stack";
    list.innerHTML = `<div class="empty-state">没有匹配的记忆条目。</div>`;
    return;
  }

  if (state.memView === "timeline") {
    const dir = state.memOrder === "asc" ? 1 : -1;
    const sorted = [...state.memories].sort((a, b) => {
      const ta = getMemoryDisplayTime(a);
      const tb = getMemoryDisplayTime(b);
      if (ta.sortKey !== tb.sortKey) return ta.sortKey.localeCompare(tb.sortKey) * dir;
      if (ta.ms !== tb.ms) return (ta.ms - tb.ms) * dir;
      return String(a.id).localeCompare(String(b.id)) * dir;
    });
    const dayCounts = new Map();
    for (const m of sorted) {
      const d = getMemoryDisplayTime(m).date || "未注明日期";
      dayCounts.set(d, (dayCounts.get(d) || 0) + 1);
    }
    let lastDay = "";
    list.className = "timeline";
    list.innerHTML = sorted.map((m) => {
      const dt = getMemoryDisplayTime(m);
      const dayKey = dt.date || "未注明日期";
      const headerHtml = dayKey !== lastDay
        ? `<div class="timeline-day-header"><span class="timeline-day-label">${esc(dayKey)}</span><span class="muted" style="font-size:10.5px">${dayCounts.get(dayKey)} 条记录</span></div>`
        : "";
      lastDay = dayKey;
      const timePill = dt.hasExactTime
        ? `<span class="timeline-time-pill">${esc(dt.time)}</span>`
        : `<span class="timeline-time-pill date-only">未记时分</span>`;
      return `${headerHtml}
      <div class="timeline-item">
        <div class="timeline-date">${timePill}</div>
        ${renderMemoryCardInner(m, { hideTime: true })}
      </div>`;
    }).join("");
  } else {
    list.className = "stack";
    list.innerHTML = state.memories.map((m) => renderMemoryCardInner(m)).join("");
  }

  list.querySelectorAll(".mem-content").forEach((el) => {
    el.addEventListener("click", () => el.classList.toggle("expanded"));
  });

  list.querySelectorAll("[data-open-asset]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      openAssetByIdInLightbox(el.dataset.openAsset);
    });
  });

  list.querySelectorAll("[data-m-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const act = btn.dataset.mAct;
      const item = state.memories.find((x) => x.id === btn.dataset.id);
      if (!item) return;
      if (act === "edit") {
        openMemoryEditorModal(item);
      } else if (act === "toggleArchive") {
        await api(`/api/memories/${encodeURIComponent(item.id)}/archive`, {
          method: "POST",
          body: JSON.stringify({ archived: !item.archived })
        });
        toast(item.archived ? "已恢复记忆" : "已移入归档", "ok");
        await maybeAutoSync();
        await refreshAll();
      }
    });
  });
}

function openMemoryEditorModal(mem = null) {
  openModal({
    title: mem ? "编辑云端记忆" : "新增云端记忆",
    wide: true,
    bodyHtml: `
      <div class="grid3">
        <label class="field">记忆分层
          <select id="emLayer">
            <option value="core" ${mem?.layer === "core" ? "selected" : ""}>L0 Core（自动注入）</option>
            <option value="topic" ${!mem || mem.layer === "topic" ? "selected" : ""}>L1 Topic（主题索引）</option>
            <option value="journal" ${mem?.layer === "journal" ? "selected" : ""}>L2 Journal（手记日志）</option>
          </select>
        </label>
        <label class="field">主题分组（可选）<input id="emTopic" value="${esc(mem?.topic || "")}" placeholder="如 wardrobe" /></label>
        <label class="field">重要度 (1-5)<input id="emImp" type="number" min="1" max="5" value="${mem?.importance ?? 3}" /></label>
      </div>
      <label class="field">标题 *<input id="emTitle" value="${esc(mem?.title || "")}" placeholder="一句话概括要点" /></label>
      <label class="field">记忆正文 *<textarea id="emContent" style="min-height:150px">${esc(mem?.content || "")}</textarea></label>
      <div class="grid2">
        <label class="field">标签（逗号分隔）<input id="emTags" value="${esc((mem?.tags || []).join(", "))}" placeholder="偏好, 约定, 新衣服" /></label>
        <label class="field">心情注记（可选）<input id="emMood" value="${esc(mem?.mood || "")}" placeholder="如 心动 / 得意 / 专注" /></label>
      </div>
    `,
    footerHtml: `<button id="emCancel" class="btn-secondary">取消</button><button id="emSave" class="btn-primary">保存记忆</button>`,
    onMount: (body, footer) => {
      footer.querySelector("#emCancel").onclick = closeModal;
      footer.querySelector("#emSave").onclick = async () => {
        try {
          await api("/api/memories", {
            method: "POST",
            body: JSON.stringify({
              id: mem?.id || undefined,
              personaId: mem?.personaId || getCurrentVaultPersonaId() || undefined,
              layer: body.querySelector("#emLayer").value,
              topic: body.querySelector("#emTopic").value || undefined,
              importance: Number(body.querySelector("#emImp").value || 3),
              title: body.querySelector("#emTitle").value,
              content: body.querySelector("#emContent").value,
              tags: splitTags(body.querySelector("#emTags").value),
              mood: body.querySelector("#emMood").value.trim() || undefined,
              source: "user"
            })
          });
          closeModal();
          toast(mem ? "记忆已更新" : "新记忆已入库", "ok");
          await maybeAutoSync();
          await refreshAll();
        } catch (e) {
          toast(e.message, "err");
        }
      };
    }
  });
}

$("btnOpenNewMemory").addEventListener("click", () => openMemoryEditorModal(null));
$("mSearch").addEventListener("input", debounce(loadMemories, 250));
$("mShowArchived").addEventListener("change", (e) => {
  state.memArchived = e.target.checked;
  loadMemories();
});
$("mLayerChips").querySelectorAll(".chip[data-layer]").forEach((chip) => {
  chip.addEventListener("click", () => {
    $("mLayerChips").querySelectorAll(".chip[data-layer]").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    state.memLayer = chip.dataset.layer;
    loadMemories();
  });
});
$("btnFilterAutoMem").addEventListener("click", () => {
  state.memOnlyAuto = !state.memOnlyAuto;
  $("btnFilterAutoMem").classList.toggle("active", state.memOnlyAuto);
  loadMemories();
});

// ---- Assets Gallery (A+B Hybrid Categories, Sticker Studio, AI Classify & Lightbox) ----

const DESKTOP_STICKER_TAG_RE = /^(?:sticker|表情包|贴纸)$/i;
const DESKTOP_DEFAULT_MOODS = ["开心", "傲娇", "贴贴", "晚安", "吃醋", "害羞", "生气", "委屈"];
const DESKTOP_CAT_ICONS = ["folder", "camera", "palette", "sparkles", "heart", "moon", "star", "image", "tag", "bookmark"];
const DESKTOP_LEGACY_EMOJI_MAP = {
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

function normalizeDesktopCatIcon(raw, fallback = "folder") {
  const key = String(raw || "").trim();
  if (UI_ICON_PATHS[key]) return key;
  if (DESKTOP_LEGACY_EMOJI_MAP[key]) return DESKTOP_LEGACY_EMOJI_MAP[key];
  return fallback;
}

function getDesktopGalleryConfig() {
  const cfg = state.galleryConfig || {};
  const categories = Array.isArray(cfg.categories) ? cfg.categories : [];
  const stickerMoods =
    Array.isArray(cfg.stickerMoods) && cfg.stickerMoods.length > 0
      ? cfg.stickerMoods
      : [...DESKTOP_DEFAULT_MOODS];
  return { categories, stickerMoods };
}

function resolveDesktopAssetCategory(asset) {
  if (!asset) return "wardrobe";
  if (
    asset.category === "stickers" ||
    (Array.isArray(asset.tags) && asset.tags.some((t) => DESKTOP_STICKER_TAG_RE.test(String(t || "").trim())))
  ) {
    return "stickers";
  }
  const { categories } = getDesktopGalleryConfig();
  if (asset.category && categories.some((c) => c.id === asset.category)) {
    return asset.category;
  }
  return "wardrobe";
}

function getDesktopAssetMoods(asset) {
  if (!asset || !Array.isArray(asset.tags)) return [];
  return asset.tags
    .map((t) => String(t || "").trim())
    .filter((t) => t && !DESKTOP_STICKER_TAG_RE.test(t));
}

function getDesktopCatMeta(catId) {
  if (catId === "all") return { id: "all", name: "全部", icon: "grid", builtin: true };
  if (catId === "wardrobe") return { id: "wardrobe", name: "衣橱立绘", icon: "hanger", builtin: true };
  if (catId === "stickers") return { id: "stickers", name: "表情包", icon: "smile", builtin: true };
  const found = getDesktopGalleryConfig().categories.find((c) => c.id === catId);
  if (found) return { ...found, icon: normalizeDesktopCatIcon(found.icon, "folder"), builtin: false };
  return { id: "wardrobe", name: "衣橱立绘", icon: "hanger", builtin: true };
}

function buildDesktopCategoryOptionsHtml(selectedId = "wardrobe", opts = {}) {
  const { categories } = getDesktopGalleryConfig();
  const list = [];
  if (opts.includeAuto) {
    list.push({ value: "stickers", label: "表情包（AI 自动标注情绪词）" });
    list.push({ value: "auto", label: "AI 自动判断大类（混传推荐）" });
    list.push({ value: "wardrobe", label: "衣橱立绘" });
  } else {
    list.push({ value: "wardrobe", label: "衣橱立绘" });
    list.push({ value: "stickers", label: "表情包" });
  }
  for (const cat of categories) {
    list.push({ value: cat.id, label: cat.name });
  }
  const valid = new Set(list.map((o) => o.value));
  const chosen = valid.has(selectedId) ? selectedId : list[0].value;
  return list
    .map((o) => `<option value="${esc(o.value)}" ${o.value === chosen ? "selected" : ""}>${esc(o.label)}</option>`)
    .join("");
}

function populateDesktopUploadCategorySelect() {
  const sel = $("aUploadCategory");
  if (!sel) return;
  const preferred = state.assetCategory !== "all" ? state.assetCategory : "wardrobe";
  sel.innerHTML = buildDesktopCategoryOptionsHtml(preferred);
  syncNativeSelect(sel);
}

async function persistDesktopGalleryConfig(patch) {
  const pid = getCurrentVaultPersonaId();
  if (!pid) throw new Error("请先选择人设");
  const current = getDesktopGalleryConfig();
  const data = await api("/api/gallery/config", {
    method: "PUT",
    body: JSON.stringify({
      personaId: pid,
      categories: patch.categories !== undefined ? patch.categories : current.categories,
      stickerMoods: patch.stickerMoods !== undefined ? patch.stickerMoods : current.stickerMoods
    })
  });
  if (data.galleryConfig) state.galleryConfig = data.galleryConfig;
  populateDesktopUploadCategorySelect();
  return state.galleryConfig;
}

async function loadAssets() {
  const pid = getCurrentVaultPersonaId();
  if (!pid) {
    state.assets = [];
    state.galleryConfig = { categories: [], stickerMoods: [...DESKTOP_DEFAULT_MOODS] };
    renderAssetsAll();
    return;
  }
  const q = $("aSearch").value.trim();
  const qs = new URLSearchParams();
  qs.set("personaId", pid);
  if (q) qs.set("q", q);
  const [assetsRes, cfgRes] = await Promise.all([
    api("/api/assets?" + qs.toString()),
    api("/api/gallery/config?personaId=" + encodeURIComponent(pid)).catch(() => null)
  ]);
  state.assets = assetsRes.assets || [];
  if (cfgRes && cfgRes.galleryConfig) {
    state.galleryConfig = cfgRes.galleryConfig;
  }
  if (!q && pid === state.activePersonaId) {
    state.heroAssets = state.assets;
  }
  updateThumbBackfillBar();
  populateDesktopUploadCategorySelect();
  renderAssetsAll();
  renderHeroPersona();
  renderMemories();
}

function renderAssetsAll() {
  const counts = renderAssetCategoryBar();
  renderAssetShelf(counts);
  renderDesktopStickerStudio();
  renderAssetTagChips();
  renderAssets();
}

function assetsInDesktopCategory(list, catId) {
  if (catId === "all") return list;
  return list.filter((a) => resolveDesktopAssetCategory(a) === catId);
}

function renderAssetCategoryBar() {
  const bar = $("assetCategoryBar");
  const { categories } = getDesktopGalleryConfig();
  const counts = new Map([["all", state.assets.length], ["wardrobe", 0], ["stickers", 0]]);
  for (const c of categories) counts.set(c.id, 0);
  for (const a of state.assets) {
    const cid = resolveDesktopAssetCategory(a);
    counts.set(cid, (counts.get(cid) || 0) + 1);
  }
  const validIds = new Set(["all", "wardrobe", "stickers", ...categories.map((c) => c.id)]);
  if (!validIds.has(state.assetCategory)) state.assetCategory = "all";
  if (!bar) return counts;

  const tabs = [
    { id: "all", icon: "grid", name: "全部", count: counts.get("all") || 0, custom: false },
    { id: "wardrobe", icon: "hanger", name: "衣橱立绘", count: counts.get("wardrobe") || 0, custom: false },
    { id: "stickers", icon: "smile", name: "表情包", count: counts.get("stickers") || 0, custom: false },
    ...categories.map((c) => ({
      id: c.id,
      icon: normalizeDesktopCatIcon(c.icon, "folder"),
      name: c.name,
      count: counts.get(c.id) || 0,
      custom: true
    }))
  ];

  bar.innerHTML =
    tabs
      .map((t) => {
        const active = t.id === state.assetCategory;
        return `<div class="desktop-cat-pill-wrap ${active ? "active" : ""}">
          <button type="button" class="desktop-cat-pill ${active ? "active" : ""}" data-dcat="${esc(t.id)}" role="tab" aria-selected="${active}">
            <span class="desktop-cat-ico">${uiIcon(t.icon, 13)}</span>
            <span>${esc(t.name)}</span>
            <span class="desktop-cat-count mono">${t.count}</span>
          </button>
          ${t.custom && active ? `<button type="button" class="desktop-cat-edit-btn" data-edit-dcat="${esc(t.id)}" title="编辑自定义大类">${uiIcon("edit", 12)}</button>` : ""}
        </div>`;
      })
      .join("") +
    `<button type="button" class="desktop-cat-pill desktop-cat-add" data-new-dcat="1">${uiIcon("plus", 13)}<span>新建大类</span></button>`;

  bar.querySelectorAll("[data-dcat]").forEach((btn) => {
    btn.onclick = () => {
      state.assetCategory = btn.dataset.dcat;
      state.assetTag = "";
      populateDesktopUploadCategorySelect();
      renderAssetsAll();
    };
  });
  bar.querySelectorAll("[data-edit-dcat]").forEach((btn) => {
    btn.onclick = () => openDesktopCategoryModal(btn.dataset.editDcat);
  });
  const addBtn = bar.querySelector("[data-new-dcat]");
  if (addBtn) addBtn.onclick = () => openDesktopCategoryModal(null);

  return counts;
}

function renderAssetShelf(counts) {
  const wrap = $("assetShelfWrap");
  const grid = $("assetShelfGrid");
  const toggleBtn = $("btnToggleAssetShelf");
  const summaryEl = $("assetShelfSummary");
  if (!wrap || !grid) return;

  const shouldShow = state.assetCategory === "all";
  wrap.hidden = !shouldShow;
  if (!shouldShow) return;

  const { categories } = getDesktopGalleryConfig();
  if (summaryEl) summaryEl.textContent = `${2 + categories.length} 个大类`;
  if (toggleBtn) {
    toggleBtn.setAttribute("aria-expanded", String(state.assetShelfExpanded));
    toggleBtn.classList.toggle("is-collapsed", !state.assetShelfExpanded);
  }
  grid.hidden = !state.assetShelfExpanded;
  if (!state.assetShelfExpanded) return;

  const coverFor = (cid) =>
    state.assets.find((a) => resolveDesktopAssetCategory(a) === cid && isImageAsset(a) && (a.hasThumb || a.cachedLocally)) || null;
  const items = [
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
      icon: normalizeDesktopCatIcon(c.icon, "folder"),
      name: c.name,
      sub: c.description || "自定义大类",
      count: counts.get(c.id) || 0,
      cover: coverFor(c.id),
      custom: true
    }))
  ];

  grid.innerHTML =
    items
      .map(
        (it) => `<div class="desktop-shelf-card" data-shelf-cat="${esc(it.id)}" role="button" tabindex="0">
          <div class="desktop-shelf-thumb ${it.cover ? "" : "is-empty"}">
            ${
              it.cover
                ? `<img src="${assetThumbUrl(it.cover.id)}" alt="${esc(it.name)}" loading="lazy" />`
                : `<span class="desktop-shelf-ico">${uiIcon(it.icon, 19)}</span>`
            }
          </div>
          <div class="desktop-shelf-info">
            <div class="desktop-shelf-title-row">
              <strong>${esc(it.name)}</strong>
              <span class="desktop-shelf-count mono">${it.count}</span>
            </div>
            <small>${esc(it.sub)}</small>
          </div>
          ${it.custom ? `<button type="button" class="desktop-shelf-edit" data-shelf-edit="${esc(it.id)}" title="编辑大类">${uiIcon("edit", 12)}</button>` : ""}
        </div>`
      )
      .join("") +
    `<button type="button" class="desktop-shelf-card is-new" data-shelf-new="1">
      <span class="desktop-shelf-new-ico">${uiIcon("plus", 16)}</span>
      <div class="desktop-shelf-info">
        <strong>新建自定义大类</strong>
        <small>按主题收纳摄影、设定图等</small>
      </div>
    </button>`;

  grid.querySelectorAll("[data-shelf-cat]").forEach((card) => {
    card.onclick = (e) => {
      if (e.target.closest("[data-shelf-edit]")) return;
      state.assetCategory = card.dataset.shelfCat;
      state.assetTag = "";
      populateDesktopUploadCategorySelect();
      renderAssetsAll();
    };
  });
  grid.querySelectorAll("[data-shelf-edit]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      openDesktopCategoryModal(btn.dataset.shelfEdit);
    };
  });
  const newCard = grid.querySelector("[data-shelf-new]");
  if (newCard) newCard.onclick = () => openDesktopCategoryModal(null);
}

function renderDesktopStickerStudio() {
  const bar = $("desktopStickerStudioBar");
  const chipsEl = $("desktopStickerMoodChips");
  const metaEl = $("desktopStickerMeta");
  const retagBtn = $("btnDesktopRetagStickers");
  if (!bar || !chipsEl) return;

  const isStickers = state.assetCategory === "stickers";
  bar.hidden = !isStickers;
  if (!isStickers) return;

  const stickers = assetsInDesktopCategory(state.assets, "stickers");
  const untagged = stickers.filter((a) => getDesktopAssetMoods(a).length === 0);
  const { stickerMoods } = getDesktopGalleryConfig();
  const moodCounts = new Map();
  for (const m of stickerMoods) moodCounts.set(m, 0);
  for (const s of stickers) {
    for (const m of getDesktopAssetMoods(s)) {
      moodCounts.set(m, (moodCounts.get(m) || 0) + 1);
    }
  }
  const ordered = Array.from(moodCounts.entries()).sort((a, b) => b[1] - a[1]);
  const validKeys = new Set(["全部情绪", "__untagged__", ...ordered.map(([m]) => m)]);
  if (!validKeys.has(state.stickerMoodFilter)) state.stickerMoodFilter = "全部情绪";

  if (metaEl) {
    metaEl.textContent = `共 ${stickers.length} 张表情包${untagged.length ? ` · ${untagged.length} 张待标情绪` : " · 均已归类情绪"}`;
  }
  if (retagBtn) {
    retagBtn.hidden = untagged.length === 0;
    retagBtn.textContent = `AI 补标情绪 (${untagged.length})`;
  }

  chipsEl.innerHTML =
    `<button type="button" class="chip ${state.stickerMoodFilter === "全部情绪" ? "active" : ""}" data-smood="全部情绪">全部情绪 (${stickers.length})</button>` +
    ordered
      .map(
        ([m, cnt]) =>
          `<button type="button" class="chip ${state.stickerMoodFilter === m ? "active" : ""}" data-smood="${esc(m)}">${esc(m)}${cnt > 0 ? ` (${cnt})` : ""}</button>`
      )
      .join("") +
    (untagged.length
      ? `<button type="button" class="chip ${state.stickerMoodFilter === "__untagged__" ? "active" : ""}" data-smood="__untagged__">待标注 (${untagged.length})</button>`
      : "") +
    `<button type="button" class="chip desktop-chip-add" data-add-smood="1">+ 新增情绪</button>`;

  chipsEl.querySelectorAll("[data-smood]").forEach((btn) => {
    btn.onclick = () => {
      state.stickerMoodFilter = btn.dataset.smood;
      renderDesktopStickerStudio();
      renderAssets();
    };
  });
  const addMoodBtn = chipsEl.querySelector("[data-add-smood]");
  if (addMoodBtn) {
    addMoodBtn.onclick = async () => {
      const raw = window.prompt("输入要新增的情绪关键词（例如：撒娇、摸鱼、炫耀）：");
      if (!raw) return;
      const mood = raw.trim().replace(/^#+/, "").slice(0, 24);
      if (!mood) return;
      const current = getDesktopGalleryConfig();
      if (current.stickerMoods.includes(mood)) {
        state.stickerMoodFilter = mood;
        renderAssetsAll();
        return;
      }
      try {
        await persistDesktopGalleryConfig({ stickerMoods: [...current.stickerMoods, mood] });
        state.stickerMoodFilter = mood;
        renderAssetsAll();
        toast(`已新增情绪关键词「${mood}」`, "ok");
        await maybeAutoSync();
      } catch (e) {
        toast(e.message, "err");
      }
    };
  }
}

function updateThumbBackfillBar() {
  const needThumbs = state.assets.filter((a) => isImageAsset(a) && a.cachedLocally && !a.hasThumb);
  const bar = $("thumbBackfillBar");
  if (!needThumbs.length) {
    bar.style.display = "none";
    return;
  }
  bar.style.display = "flex";
  $("thumbBackfillText").textContent = `发现 ${needThumbs.length} 张本地图片尚未生成轻量缩略图（生成后其他电脑秒开画廊不费流量）`;
}

$("btnBackfillThumbs").addEventListener("click", async () => {
  const targets = state.assets.filter((a) => isImageAsset(a) && a.cachedLocally && !a.hasThumb);
  if (!targets.length) return;
  const btn = $("btnBackfillThumbs");
  btn.disabled = true;
  btn.textContent = "生成中...";
  let done = 0;
  try {
    for (const a of targets) {
      const resp = await fetch(assetDownloadUrl(a.id), urlToken ? { headers: { "x-sidecar-token": urlToken } } : undefined);
      if (!resp.ok) continue;
      const blob = await resp.blob();
      const thumbBase64 = await generateThumbBase64FromBlob(blob, 420);
      if (!thumbBase64) continue;
      await api(`/api/assets/${encodeURIComponent(a.id)}/thumb`, {
        method: "POST",
        body: JSON.stringify({ thumbBase64 })
      });
      done += 1;
      btn.textContent = `生成中 (${done}/${targets.length})`;
    }
    toast(`已为 ${done} 张图片生成轻量缩略图`, "ok");
    if (state.status?.s3?.configured) {
      await doSync(false);
    } else {
      await loadAssets();
    }
  } catch (e) {
    toast("生成缩略图失败：" + e.message, "err");
  } finally {
    btn.disabled = false;
    btn.textContent = "一键生成并同步缩略图";
  }
});

function renderAssetTagChips() {
  const wrap = $("assetTagChips");
  if (!wrap) return;
  if (state.assetCategory === "stickers") {
    wrap.style.display = "none";
    wrap.innerHTML = "";
    return;
  }
  wrap.style.display = "flex";
  const scoped = assetsInDesktopCategory(state.assets, state.assetCategory);
  const counts = new Map();
  for (const a of scoped) {
    for (const t of a.tags || []) {
      counts.set(t, (counts.get(t) || 0) + 1);
    }
  }
  const topTags = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([tag]) => tag);

  if (state.assetTag && !counts.has(state.assetTag)) state.assetTag = "";

  wrap.innerHTML = [
    `<button class="chip ${state.assetTag === "" ? "active" : ""}" data-atag="">全部 (${scoped.length})</button>`,
    ...topTags.map((t) =>
      `<button class="chip ${state.assetTag === t ? "active" : ""}" data-atag="${esc(t)}">${esc(t)} (${counts.get(t)})</button>`
    )
  ].join("");

  wrap.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.assetTag = chip.dataset.atag;
      renderAssetTagChips();
      renderAssets();
    });
  });
}

function stickerDesktopCardHtml(a, idx) {
  const moods = getDesktopAssetMoods(a);
  const label = moods.length ? moods.slice(0, 2).join(" · ") : (a.summary || a.filename.replace(/\.[^.]+$/, ""));
  const thumb = isImageAsset(a) && (a.hasThumb || a.cachedLocally)
    ? `<img src="${assetThumbUrl(a.id)}" alt="${esc(label)}" loading="lazy" />`
    : `<div class="cloud-placeholder">${uiTile("cloud", 16)}</div>`;
  return `<div class="desktop-sticker-card" data-asset-idx="${idx}">
    <div class="desktop-sticker-thumb">
      ${thumb}
      <button type="button" class="desktop-sticker-edit-btn" data-quick-mood-id="${esc(a.id)}" title="调整情绪关键词">${uiIcon("edit", 12)}</button>
    </div>
    <div class="desktop-sticker-label" title="${esc(label)}">${esc(label)}</div>
  </div>`;
}

function renderAssets() {
  const scoped = assetsInDesktopCategory(state.assets, state.assetCategory);
  const isStickers = state.assetCategory === "stickers";
  let filtered = scoped;
  if (isStickers) {
    if (state.stickerMoodFilter === "__untagged__") {
      filtered = scoped.filter((a) => getDesktopAssetMoods(a).length === 0);
    } else if (state.stickerMoodFilter && state.stickerMoodFilter !== "全部情绪") {
      filtered = scoped.filter((a) => getDesktopAssetMoods(a).includes(state.stickerMoodFilter));
    }
  } else if (state.assetTag) {
    filtered = scoped.filter((a) => (a.tags || []).includes(state.assetTag));
  }
  state.filteredAssets = filtered;

  const container = $("assetContainer");
  const isGroupedWall =
    isStickers &&
    state.assetView === "grid" &&
    state.stickerMoodFilter === "全部情绪" &&
    !$("aSearch").value.trim();

  if (!filtered.length) {
    container.className = "asset-grid";
    const emptyMsg = isStickers
      ? "表情包大类暂时为空，点击上方「批量导入 · 自动分类」即可一次上传整套表情包并自动标注情绪。"
      : "暂无匹配资源，可拖拽、点击上方上传区或按 Ctrl+V 粘贴图片入库。";
    container.innerHTML = `<div class="empty-state" style="grid-column:1/-1">${emptyMsg}</div>`;
    return;
  }

  if (isGroupedWall) {
    container.className = "desktop-sticker-groups";
    const { stickerMoods } = getDesktopGalleryConfig();
    const groups = new Map();
    const untagged = [];
    filtered.forEach((a, idx) => {
      const moods = getDesktopAssetMoods(a);
      if (!moods.length) {
        untagged.push({ a, idx });
        return;
      }
      const key = moods.find((m) => stickerMoods.includes(m)) || moods[0];
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ a, idx });
    });
    const ordered = Array.from(groups.entries()).sort((a, b) => b[1].length - a[1].length);
    let html = "";
    for (const [mood, list] of ordered) {
      html += `<section class="desktop-sticker-group">
        <div class="desktop-sticker-group-head"><strong>${esc(mood)}</strong><span class="mono muted">${list.length} 张</span></div>
        <div class="desktop-sticker-grid">${list.map(({ a, idx }) => stickerDesktopCardHtml(a, idx)).join("")}</div>
      </section>`;
    }
    if (untagged.length) {
      html += `<section class="desktop-sticker-group">
        <div class="desktop-sticker-group-head"><strong>待标注情绪</strong><span class="mono muted">${untagged.length} 张</span></div>
        <div class="desktop-sticker-grid">${untagged.map(({ a, idx }) => stickerDesktopCardHtml(a, idx)).join("")}</div>
      </section>`;
    }
    container.innerHTML = html;
  } else if (isStickers && state.assetView === "grid") {
    container.className = "desktop-sticker-grid";
    container.innerHTML = filtered.map((a, idx) => stickerDesktopCardHtml(a, idx)).join("");
  } else if (state.assetView === "grid") {
    container.className = "asset-grid";
    container.innerHTML = filtered.map((a, idx) => {
      let thumb;
      if (isImageAsset(a)) {
        if (a.hasThumb || a.cachedLocally) {
          thumb = `<img src="${assetThumbUrl(a.id)}" alt="${esc(a.filename)}" loading="lazy" />`;
        } else {
          thumb = `<div class="cloud-placeholder">${uiTile("cloud", 18, "lg")}<div>云端原图</div><div>点击按需加载</div></div>`;
        }
      } else {
        thumb = `<div class="cloud-placeholder">${uiTile("file", 18, "lg")}<div>${esc(a.mimeType.split("/")[1] || "file")}</div></div>`;
      }
      const cid = resolveDesktopAssetCategory(a);
      const catMeta = getDesktopCatMeta(cid);
      const catTagHtml =
        cid === "stickers"
          ? `<span class="pill-cat">${uiIcon("smile", 10)} 表情包</span>`
          : cid !== "wardrobe"
            ? `<span class="pill-cat">${uiIcon(catMeta.icon, 10)} ${esc(catMeta.name)}</span>`
            : "";
      return `
        <div class="asset-tile" data-asset-idx="${idx}">
          <div class="asset-thumb">
            ${thumb}
            ${catTagHtml}
            <span class="pill-top ${a.cachedLocally ? "cached" : ""}">${a.cachedLocally ? "已缓存" : (a.hasThumb ? "缩略图" : "仅云端")}</span>
          </div>
          <div class="asset-tile-body">
            <div class="asset-tile-name" title="${esc(a.filename)}">${esc(a.filename)}</div>
            <div class="asset-tile-summary">${esc(a.summary)}</div>
            <div class="muted" style="font-size:10.5px">${formatBytes(a.size)}</div>
          </div>
        </div>
      `;
    }).join("");
  } else {
    container.className = "stack";
    container.innerHTML = filtered.map((a, idx) => {
      const cid = resolveDesktopAssetCategory(a);
      const catMeta = getDesktopCatMeta(cid);
      const catBadge =
        cid !== "wardrobe"
          ? `<span class="badge topic">${uiIcon(catMeta.icon, 11)} ${esc(catMeta.name)}</span>`
          : "";
      return `
      <div class="item-card" data-asset-idx="${idx}" style="cursor:pointer">
        <div class="row between">
          <div class="row" style="gap:6px"><strong>${esc(a.filename)}</strong>${catBadge}</div>
          <span class="badge ${a.cachedLocally ? "ok" : ""}">${a.cachedLocally ? "已缓存" : "仅云端"} · ${formatBytes(a.size)}</span>
        </div>
        <div class="muted">${esc(a.summary)}</div>
        <div class="row" style="gap:4px">${(a.tags || []).map((t) => `<span class="badge">#${esc(t)}</span>`).join("")}</div>
      </div>`;
    }).join("");
  }

  container.querySelectorAll("[data-quick-mood-id]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const asset = state.assets.find((x) => x.id === btn.dataset.quickMoodId);
      if (asset) openDesktopQuickMoodModal(asset);
    });
  });

  container.querySelectorAll("[data-asset-idx]").forEach((el) => {
    el.addEventListener("click", () => openAssetLightbox(Number(el.dataset.assetIdx)));
  });
}

// ---- Desktop Custom Category Modal ----

function openDesktopCategoryModal(catId = null) {
  const { categories } = getDesktopGalleryConfig();
  const existing = catId ? categories.find((c) => c.id === catId) : null;
  let chosenIcon = normalizeDesktopCatIcon(existing?.icon, "folder");

  openModal({
    title: existing ? "编辑自定义大类" : "新建自定义大类",
    bodyHtml: `
      <label class="field">大类名称 *
        <input id="dcName" maxlength="32" value="${esc(existing?.name || "")}" placeholder="例如：日常摄影 / 设定图 / 节日纪念" />
      </label>
      <div class="field">
        <span>大类图标</span>
        <div class="desktop-icon-grid" id="dcIconGrid">
          ${DESKTOP_CAT_ICONS.map(
            (id) =>
              `<button type="button" class="desktop-icon-pick ${id === chosenIcon ? "active" : ""}" data-dc-icon="${id}" title="${id}">${uiIcon(id, 17)}</button>`
          ).join("")}
        </div>
      </div>
      <label class="field">简短说明（可选，有助于 AI 自动分类识别）
        <input id="dcDesc" maxlength="120" value="${esc(existing?.description || "")}" placeholder="例如：外出旅行、美食与风景照片" />
      </label>
    `,
    footerHtml: `
      <div class="row between" style="width:100%">
        <div>${existing ? `<button id="dcDelete" type="button" class="btn-danger btn-sm">删除大类</button>` : ""}</div>
        <div class="row">
          <button id="dcCancel" type="button" class="btn-secondary">取消</button>
          <button id="dcSave" type="button" class="btn-primary">保存大类</button>
        </div>
      </div>
    `,
    onMount: (body, footer) => {
      body.querySelectorAll("[data-dc-icon]").forEach((btn) => {
        btn.onclick = () => {
          chosenIcon = btn.dataset.dcIcon;
          body.querySelectorAll("[data-dc-icon]").forEach((b) =>
            b.classList.toggle("active", b.dataset.dcIcon === chosenIcon)
          );
        };
      });
      footer.querySelector("#dcCancel").onclick = closeModal;
      const delBtn = footer.querySelector("#dcDelete");
      if (delBtn && existing) {
        delBtn.onclick = async () => {
          const ok = await confirmModal({
            title: "删除自定义大类",
            message: `确定删除「${existing.name}」吗？原有图片不会丢失，将自动回到「全部 / 衣橱立绘」。`,
            confirmLabel: "确认删除",
            danger: true
          });
          if (!ok) return;
          try {
            const next = getDesktopGalleryConfig().categories.filter((c) => c.id !== existing.id);
            await persistDesktopGalleryConfig({ categories: next });
            if (state.assetCategory === existing.id) state.assetCategory = "all";
            renderAssetsAll();
            toast("已删除自定义大类", "ok");
            await maybeAutoSync();
          } catch (e) {
            toast(e.message, "err");
          }
        };
      }
      footer.querySelector("#dcSave").onclick = async () => {
        const name = body.querySelector("#dcName").value.trim();
        const description = body.querySelector("#dcDesc").value.trim();
        if (!name) {
          toast("请填写大类名称", "warn");
          return;
        }
        if (["全部", "衣橱立绘", "表情包"].includes(name)) {
          toast("该名称与内置大类重名，请换一个名称", "warn");
          return;
        }
        try {
          const cur = getDesktopGalleryConfig().categories;
          const next = existing
            ? cur.map((c) => (c.id === existing.id ? { ...c, name, icon: chosenIcon, description } : c))
            : [...cur, { name, icon: chosenIcon, description }];
          const saved = await persistDesktopGalleryConfig({ categories: next });
          if (!existing && saved?.categories?.length) {
            const created = saved.categories.find((c) => c.name === name);
            if (created) state.assetCategory = created.id;
          }
          closeModal();
          renderAssetsAll();
          toast(existing ? "自定义大类已更新" : `已创建大类「${name}」`, "ok");
          await maybeAutoSync();
        } catch (e) {
          toast(e.message, "err");
        }
      };
    }
  });
}

// ---- Desktop Quick Sticker Mood Edit Modal ----

function openDesktopQuickMoodModal(asset) {
  const { stickerMoods } = getDesktopGalleryConfig();
  const selected = new Set(getDesktopAssetMoods(asset));
  const renderChips = () => {
    const pool = Array.from(new Set([...stickerMoods, ...selected]));
    return pool
      .map(
        (m) =>
          `<button type="button" class="chip ${selected.has(m) ? "active" : ""}" data-qm-toggle="${esc(m)}">${esc(m)}</button>`
      )
      .join("");
  };

  openModal({
    title: "调整表情包情绪关键词",
    bodyHtml: `
      <div class="desktop-qm-preview">
        <img src="${assetThumbUrl(asset.id)}" alt="${esc(asset.filename)}" />
        <div><strong>${esc(asset.filename)}</strong><div class="muted">${esc(asset.summary || "点选下方情绪词即可归类")}</div></div>
      </div>
      <div class="field">
        <span>情绪关键词</span>
        <div id="qmChipWrap" class="chips">${renderChips()}</div>
      </div>
      <label class="field">补充自定义情绪词（逗号分隔）
        <input id="qmExtra" placeholder="例如：摸鱼, 炫耀" />
      </label>
    `,
    footerHtml: `<button id="qmCancel" type="button" class="btn-secondary">取消</button><button id="qmSave" type="button" class="btn-primary">保存情绪词</button>`,
    onMount: (body, footer) => {
      const wire = () => {
        body.querySelectorAll("[data-qm-toggle]").forEach((btn) => {
          btn.onclick = () => {
            const m = btn.dataset.qmToggle;
            if (selected.has(m)) selected.delete(m);
            else selected.add(m);
            body.querySelector("#qmChipWrap").innerHTML = renderChips();
            wire();
          };
        });
      };
      wire();
      footer.querySelector("#qmCancel").onclick = closeModal;
      footer.querySelector("#qmSave").onclick = async () => {
        const extra = splitTags(body.querySelector("#qmExtra").value).filter(
          (t) => !DESKTOP_STICKER_TAG_RE.test(t)
        );
        const moods = Array.from(new Set([...selected, ...extra])).slice(0, 14);
        const finalTags = Array.from(new Set(["sticker", ...moods])).slice(0, 16);
        try {
          await api(`/api/assets/${encodeURIComponent(asset.id)}/update`, {
            method: "POST",
            body: JSON.stringify({ category: "stickers", tags: finalTags })
          });
          if (extra.length) {
            const cur = getDesktopGalleryConfig();
            const missing = extra.filter((m) => !cur.stickerMoods.includes(m));
            if (missing.length) {
              await persistDesktopGalleryConfig({
                stickerMoods: [...cur.stickerMoods, ...missing].slice(0, 40)
              }).catch(() => {});
            }
          }
          closeModal();
          toast("表情包情绪词已更新", "ok");
          await maybeAutoSync();
          await loadAssets();
        } catch (e) {
          toast(e.message, "err");
        }
      };
    }
  });
}

// ---- Desktop Batch Upload & AI Auto-Classification Modal ----

async function makeDesktopClassifyPreviewDataUrl(blob, maxDim = 384) {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.76);
}

function openDesktopBatchUploadModal(opts = {}) {
  const kind = opts.kind === "retag" ? "retag" : "upload";
  const initialMode =
    opts.mode ||
    (state.assetCategory === "stickers"
      ? "stickers"
      : state.assetCategory === "all"
        ? "auto"
        : state.assetCategory);
  const batch = {
    kind,
    mode: initialMode,
    items: [],
    classifying: false,
    committing: false,
    statusText: "",
    warning: "",
    autoSync: state.autoSyncWrite
  };

  const cleanupUrls = () => {
    for (const it of batch.items) {
      if (it.previewUrl && it.previewUrl.startsWith("blob:")) URL.revokeObjectURL(it.previewUrl);
    }
  };

  const renderModalContent = (body, footer) => {
    const { categories, stickerMoods } = getDesktopGalleryConfig();
    const statusBox = body.querySelector("#dbStatus");
    const listBox = body.querySelector("#dbList");
    const reRunBtn = body.querySelector("#dbReRun");
    const commitBtn = footer.querySelector("#dbCommit");
    const modeSel = body.querySelector("#dbMode");

    if (modeSel) modeSel.disabled = batch.kind === "retag" || batch.classifying || batch.committing;
    if (statusBox) {
      const msg = batch.statusText || batch.warning;
      statusBox.style.display = msg ? "flex" : "none";
      statusBox.textContent = msg;
      statusBox.className = `info-bar${batch.warning && !batch.statusText ? " pwa-warn-bar" : ""}`;
    }

    const selectedCount = batch.items.filter((i) => i.selected).length;
    if (reRunBtn) {
      reRunBtn.disabled = batch.items.length === 0 || batch.classifying || batch.committing;
      reRunBtn.textContent = batch.classifying ? "识别中..." : "重新识别";
    }
    if (commitBtn) {
      commitBtn.disabled = selectedCount === 0 || batch.classifying || batch.committing;
      commitBtn.textContent = batch.committing
        ? batch.kind === "retag"
          ? "保存中..."
          : "入库中..."
        : batch.kind === "retag"
          ? `保存全部标注 (${selectedCount})`
          : `确认全部入库 (${selectedCount})`;
    }

    if (!batch.items.length) {
      listBox.innerHTML = `<div class="empty-state">一次可选整套表情包或多张图片，AI 会自动识别情绪关键词与大类，入库前可随时增删微调。</div>`;
      return;
    }

    const catOpts = [
      { value: "stickers", label: "表情包" },
      { value: "wardrobe", label: "衣橱立绘" },
      ...categories.map((c) => ({ value: c.id, label: c.name }))
    ];

    listBox.innerHTML = batch.items
      .map((it) => {
        const isSt = it.category === "stickers";
        const pills = isSt ? it.moods : it.tags;
        const quickPool = isSt ? stickerMoods.filter((m) => !pills.includes(m)).slice(0, 6) : [];
        return `<div class="desktop-batch-card ${it.selected ? "" : "is-excluded"}" data-db-item="${esc(it.clientId)}">
          <div class="desktop-batch-top">
            <label class="desktop-batch-check">
              <input type="checkbox" data-db-sel="${esc(it.clientId)}" ${it.selected ? "checked" : ""} ${batch.committing ? "disabled" : ""} />
              <img class="desktop-batch-thumb" src="${esc(it.previewUrl)}" alt="${esc(it.filename)}" />
            </label>
            <div class="desktop-batch-main">
              <div class="row between" style="gap:8px">
                <strong class="desktop-batch-name" title="${esc(it.filename)}">${esc(it.filename)}</strong>
                ${
                  batch.kind === "upload"
                    ? `<select class="desktop-batch-cat" data-db-cat="${esc(it.clientId)}" ${batch.committing ? "disabled" : ""}>
                        ${catOpts.map((o) => `<option value="${esc(o.value)}" ${o.value === it.category ? "selected" : ""}>${esc(o.label)}</option>`).join("")}
                      </select>`
                    : `<span class="badge topic">表情包</span>`
                }
              </div>
              <input type="text" class="desktop-batch-summary" data-db-sum="${esc(it.clientId)}" value="${esc(it.summary || "")}" placeholder="简短描述（可选）" ${batch.committing ? "disabled" : ""} />
            </div>
          </div>
          <div class="desktop-batch-tags">
            ${pills
              .map(
                (t) => `<button type="button" class="desktop-tag-chip is-selected" data-db-rm="${esc(it.clientId)}" data-val="${esc(t)}" ${batch.committing ? "disabled" : ""}>${esc(t)} ×</button>`
              )
              .join("")}
            <input type="text" class="desktop-batch-add-tag" data-db-add="${esc(it.clientId)}" placeholder="${isSt ? "+ 情绪词回车" : "+ 标签回车"}" ${batch.committing ? "disabled" : ""} />
          </div>
          ${
            quickPool.length
              ? `<div class="desktop-batch-quick">
                  <span class="muted" style="font-size:11px">快选：</span>
                  ${quickPool.map((m) => `<button type="button" class="desktop-tag-chip" data-db-q="${esc(it.clientId)}" data-val="${esc(m)}" ${batch.committing ? "disabled" : ""}>+ ${esc(m)}</button>`).join("")}
                </div>`
              : ""
          }
        </div>`;
      })
      .join("");
  };

  const runClassify = async (body, footer, subset) => {
    const targets = Array.isArray(subset) && subset.length ? subset : batch.items;
    if (!targets.length || batch.classifying) return;
    batch.classifying = true;
    batch.warning = "";
    const classifyMode = batch.mode === "stickers" ? "stickers" : "auto";
    const forcedCat = batch.mode !== "auto" && batch.mode !== "stickers" ? batch.mode : "";
    let done = 0;
    let llmName = "";

    try {
      for (let i = 0; i < targets.length; i += 6) {
        const slice = targets.slice(i, i + 6);
        batch.statusText = `AI 正在识别分类（${done + 1}–${done + slice.length} / ${targets.length}）...`;
        renderModalContent(body, footer);
        const res = await api("/api/assets/classify", {
          method: "POST",
          body: JSON.stringify({
            personaId: getCurrentVaultPersonaId() || undefined,
            mode: classifyMode,
            items: slice.map((it) => ({
              clientId: it.clientId,
              filename: it.filename,
              dataUrl: it.classifyDataUrl
            }))
          })
        });
        if (res.source === "llm" && res.endpointName) llmName = res.endpointName;
        else if (res.warning) batch.warning = res.warning;
        const byId = new Map((res.items || []).map((r) => [r.clientId, r]));
        for (const it of slice) {
          const r = byId.get(it.clientId);
          if (!r) continue;
          it.category = forcedCat || r.category || it.category;
          it.moods = Array.isArray(r.moods) ? r.moods : [];
          it.tags = Array.isArray(r.tags) ? r.tags : [];
          if (r.summary) it.summary = r.summary;
        }
        done += slice.length;
      }
      batch.statusText = llmName ? `已完成识别（${llmName}），点击胶囊可微调情绪词或大类` : "";
    } catch (e) {
      batch.warning = `自动分类失败：${e.message}`;
      batch.statusText = "";
    } finally {
      batch.classifying = false;
      renderModalContent(body, footer);
    }
  };

  const ingestFiles = async (body, footer, fileList) => {
    const files = Array.from(fileList || []).filter((f) => String(f.type || "").startsWith("image/"));
    if (!files.length) {
      toast("请选择图片文件", "warn");
      return;
    }
    const remaining = 24 - batch.items.length;
    if (remaining <= 0) {
      toast("单次批量最多处理 24 张图片", "warn");
      return;
    }
    const picked = files.slice(0, remaining);
    const defaultCat = batch.mode === "auto" ? "wardrobe" : batch.mode;
    batch.statusText = `正在生成 ${picked.length} 张识别预览...`;
    renderModalContent(body, footer);

    const added = [];
    for (const file of picked) {
      try {
        const classifyDataUrl = await makeDesktopClassifyPreviewDataUrl(file, 384);
        const item = {
          clientId: `db-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          filename: file.name || "image.png",
          previewUrl: URL.createObjectURL(file),
          classifyDataUrl,
          selected: true,
          category: defaultCat,
          moods: [],
          tags: [],
          summary: ""
        };
        batch.items.push(item);
        added.push(item);
      } catch {
        // skip unreadable image
      }
    }
    batch.statusText = "";
    renderModalContent(body, footer);
    if (added.length) await runClassify(body, footer, added);
  };

  openModal({
    title: kind === "retag" ? "AI 批量补标表情包情绪" : "批量导入 · AI 自动分类",
    wide: true,
    bodyHtml: `
      <div class="row between" style="gap:8px;flex-wrap:wrap">
        <label class="field" style="flex:1;min-width:180px">入库目标 / 识别模式
          <select id="dbMode">${buildDesktopCategoryOptionsHtml(initialMode, { includeAuto: true })}</select>
        </label>
        <div class="row" style="gap:6px;align-self:flex-end">
          ${kind === "upload" ? `<button id="dbPick" type="button" class="btn-secondary btn-sm">选择多张图片...</button><input id="dbFileInput" type="file" accept="image/*" multiple style="display:none" />` : ""}
          <button id="dbReRun" type="button" class="btn-secondary btn-sm" disabled>重新识别</button>
        </div>
      </div>
      <div id="dbStatus" class="info-bar" style="display:none"></div>
      <div id="dbList" class="desktop-batch-list"></div>
      <label class="switch">
        <input id="dbAutoSync" type="checkbox" ${batch.autoSync ? "checked" : ""} />
        <span class="switch-track"></span>
        <span>入库后立即同步上云</span>
      </label>
    `,
    footerHtml: `
      <button id="dbCancel" type="button" class="btn-secondary">取消</button>
      <button id="dbCommit" type="button" class="btn-primary" disabled>确认全部入库 (0)</button>
    `,
    onMount: (body, footer) => {
      renderModalContent(body, footer);
      const modeSel = body.querySelector("#dbMode");
      modeSel.onchange = () => {
        batch.mode = modeSel.value;
        if (batch.mode !== "auto") {
          for (const it of batch.items) it.category = batch.mode;
        }
        renderModalContent(body, footer);
      };
      const pickBtn = body.querySelector("#dbPick");
      const fileInp = body.querySelector("#dbFileInput");
      if (pickBtn && fileInp) {
        pickBtn.onclick = () => { fileInp.value = ""; fileInp.click(); };
        fileInp.onchange = () => ingestFiles(body, footer, fileInp.files);
      }
      body.querySelector("#dbReRun").onclick = () => runClassify(body, footer);
      body.querySelector("#dbAutoSync").onchange = (e) => { batch.autoSync = e.target.checked; };

      const listEl = body.querySelector("#dbList");
      listEl.addEventListener("change", (e) => {
        const chk = e.target.closest("[data-db-sel]");
        if (chk) {
          const it = batch.items.find((x) => x.clientId === chk.dataset.dbSel);
          if (it) { it.selected = chk.checked; renderModalContent(body, footer); }
          return;
        }
        const csel = e.target.closest("[data-db-cat]");
        if (csel) {
          const it = batch.items.find((x) => x.clientId === csel.dataset.dbCat);
          if (it) {
            it.category = csel.value;
            if (it.category === "stickers" && !it.moods.length && it.tags.length) it.moods = [...it.tags];
            if (it.category !== "stickers" && !it.tags.length && it.moods.length) it.tags = [...it.moods];
            renderModalContent(body, footer);
          }
        }
      });
      listEl.addEventListener("input", (e) => {
        const inp = e.target.closest("[data-db-sum]");
        if (inp) {
          const it = batch.items.find((x) => x.clientId === inp.dataset.dbSum);
          if (it) it.summary = inp.value;
        }
      });
      listEl.addEventListener("click", (e) => {
        const rm = e.target.closest("[data-db-rm]");
        if (rm) {
          const it = batch.items.find((x) => x.clientId === rm.dataset.dbRm);
          const v = rm.dataset.val;
          if (it && v) {
            it.moods = it.moods.filter((t) => t !== v);
            it.tags = it.tags.filter((t) => t !== v);
            renderModalContent(body, footer);
          }
          return;
        }
        const qbtn = e.target.closest("[data-db-q]");
        if (qbtn) {
          const it = batch.items.find((x) => x.clientId === qbtn.dataset.dbQ);
          const v = qbtn.dataset.val;
          if (it && v) {
            if (!it.moods.includes(v)) it.moods.push(v);
            if (!it.tags.includes(v)) it.tags.push(v);
            renderModalContent(body, footer);
          }
        }
      });
      listEl.addEventListener("keydown", (e) => {
        const inp = e.target.closest("[data-db-add]");
        if (!inp || (e.key !== "Enter" && e.key !== "," && e.key !== "，")) return;
        e.preventDefault();
        const it = batch.items.find((x) => x.clientId === inp.dataset.dbAdd);
        const vals = splitTags(inp.value).filter((t) => !DESKTOP_STICKER_TAG_RE.test(t));
        if (it && vals.length) {
          for (const t of vals) {
            if (it.category === "stickers" && !it.moods.includes(t)) it.moods.push(t);
            if (!it.tags.includes(t)) it.tags.push(t);
          }
          renderModalContent(body, footer);
        }
      });

      footer.querySelector("#dbCancel").onclick = () => {
        if (batch.committing) return;
        cleanupUrls();
        closeModal();
      };

      footer.querySelector("#dbCommit").onclick = async () => {
        const selected = batch.items.filter((i) => i.selected);
        if (!selected.length || batch.committing) return;
        batch.committing = true;
        renderModalContent(body, footer);

        const discoveredMoods = new Set();
        let done = 0;
        let fail = 0;
        try {
          for (const it of selected) {
            const isSt = it.category === "stickers";
            const finalTags = isSt
              ? Array.from(new Set(["sticker", ...(it.moods || []), ...(it.tags || [])])).slice(0, 16)
              : Array.from(new Set(it.tags || [])).slice(0, 16);
            if (isSt) {
              for (const m of it.moods || []) {
                if (m && !DESKTOP_STICKER_TAG_RE.test(m)) discoveredMoods.add(m);
              }
            }
            const summaryVal =
              (it.summary || "").trim() ||
              (isSt && (it.moods || []).length ? it.moods.join(" / ") : it.filename);
            try {
              if (batch.kind === "retag" && it.assetId) {
                await api(`/api/assets/${encodeURIComponent(it.assetId)}/update`, {
                  method: "POST",
                  body: JSON.stringify({ category: "stickers", summary: summaryVal, tags: finalTags })
                });
              } else {
                await uploadSingleFile({
                  file: it.file,
                  filename: it.filename,
                  summary: summaryVal,
                  tags: finalTags,
                  category: it.category || "wardrobe"
                });
              }
            } catch {
              fail += 1;
            }
            done += 1;
            batch.statusText = `${batch.kind === "retag" ? "正在保存标注" : "正在入库"}（${done} / ${selected.length}）...`;
            renderModalContent(body, footer);
          }

          if (discoveredMoods.size > 0) {
            const cur = getDesktopGalleryConfig();
            const missing = Array.from(discoveredMoods).filter((m) => !cur.stickerMoods.includes(m));
            if (missing.length) {
              await persistDesktopGalleryConfig({
                stickerMoods: [...cur.stickerMoods, ...missing].slice(0, 40)
              }).catch(() => {});
            }
          }

          const allStickers = selected.every((i) => i.category === "stickers");
          const shouldSync = batch.autoSync && state.status?.s3?.configured;
          batch.committing = false;
          cleanupUrls();
          closeModal();
          if (allStickers) state.assetCategory = "stickers";
          toast(
            `${batch.kind === "retag" ? "已更新标注" : "已成功入库"} ${selected.length - fail} 张${fail ? `（${fail} 张失败）` : ""}`,
            fail ? "warn" : "ok"
          );
          if (shouldSync) await doSync(false);
          else await refreshAll();
        } catch (e) {
          batch.committing = false;
          renderModalContent(body, footer);
          toast(e.message, "err");
        }
      };

      // Prefill files or retag existing untagged stickers
      if (kind === "upload" && Array.isArray(opts.prefillFiles) && opts.prefillFiles.length) {
        ingestFiles(body, footer, opts.prefillFiles);
      } else if (kind === "retag") {
        const untagged = assetsInDesktopCategory(state.assets, "stickers")
          .filter((a) => isImageAsset(a) && getDesktopAssetMoods(a).length === 0)
          .slice(0, 18);
        if (!untagged.length) return;
        (async () => {
          batch.statusText = `正在加载 ${untagged.length} 张表情包预览...`;
          renderModalContent(body, footer);
          const loaded = [];
          for (const a of untagged) {
            try {
              const resp = await fetch(
                assetThumbUrl(a.id),
                urlToken ? { headers: { "x-sidecar-token": urlToken } } : undefined
              );
              if (!resp.ok) continue;
              const blob = await resp.blob();
              const classifyDataUrl = await makeDesktopClassifyPreviewDataUrl(blob, 384);
              const item = {
                clientId: a.id,
                assetId: a.id,
                filename: a.filename,
                previewUrl: assetThumbUrl(a.id),
                classifyDataUrl,
                selected: true,
                category: "stickers",
                moods: [],
                tags: [],
                summary: a.summary || ""
              };
              batch.items.push(item);
              loaded.push(item);
            } catch {
              // skip
            }
          }
          batch.statusText = "";
          renderModalContent(body, footer);
          if (loaded.length) await runClassify(body, footer, loaded);
        })();
      }
    }
  });
}

$("btnToggleAssetShelf").addEventListener("click", () => {
  state.assetShelfExpanded = !state.assetShelfExpanded;
  localStorage.setItem("cs_desktop_shelf_expanded", String(state.assetShelfExpanded));
  renderAssetShelf(renderAssetCategoryBar());
});
$("btnShelfNewCategory").addEventListener("click", () => openDesktopCategoryModal(null));
$("btnOpenDesktopBatchClassify").addEventListener("click", () => openDesktopBatchUploadModal({ kind: "upload" }));
$("btnDesktopBatchStickers").addEventListener("click", () =>
  openDesktopBatchUploadModal({ kind: "upload", mode: "stickers" })
);
$("btnDesktopRetagStickers").addEventListener("click", () =>
  openDesktopBatchUploadModal({ kind: "retag", mode: "stickers" })
);

function navigateLightbox(delta) {
  if (!state.filteredAssets.length) return;
  const next = (state.lightboxIndex + delta + state.filteredAssets.length) % state.filteredAssets.length;
  openAssetLightbox(next);
}

function openAssetLightbox(index) {
  const asset = state.filteredAssets[index];
  if (!asset) return;
  state.lightboxIndex = index;
  const dlUrl = assetDownloadUrl(asset.id);
  const canNav = state.filteredAssets.length > 1;
  const stageHtml = isImageAsset(asset)
    ? `<div class="lightbox-stage">
         ${canNav ? `<button id="lbPrev" class="lb-nav lb-prev" title="上一张 (←)">‹</button>` : ""}
         <img src="${dlUrl}" alt="${esc(asset.filename)}" />
         ${canNav ? `<button id="lbNext" class="lb-nav lb-next" title="下一张 (→)">›</button>` : ""}
       </div>`
    : `<div class="item-card"><div class="muted">非图片资源（${esc(asset.mimeType)}），点击下方按钮打开或导出到本地。</div></div>`;

  const linkedMems = getLinkedMemoriesForAsset(asset);
  const linkedMemsHtml = linkedMems.length
    ? `<div class="stack" style="gap:4px">
         <span class="muted" style="font-size:11.5px;font-weight:600">关联记忆（点击跳转查看）</span>
         <div class="row" style="gap:5px">
           ${linkedMems.map((m) => `<button type="button" class="link-pill" data-jump-mem="${esc(m.id)}">${uiIcon("file", 11)} <span>${esc(m.title)}</span></button>`).join("")}
         </div>
       </div>`
    : "";

  openModal({
    title: `${asset.filename} (${index + 1}/${state.filteredAssets.length})`,
    wide: true,
    bodyHtml: `
      ${stageHtml}
      <div class="row between">
        <span class="badge ${asset.cachedLocally ? "ok" : ""}">${asset.cachedLocally ? "本地已缓存原图" : "原图按需加载自云端"}</span>
        <span class="muted mono">${formatBytes(asset.size)} · sha256:${asset.sha256.slice(0, 12)}</span>
      </div>
      ${linkedMemsHtml}
      <label class="field">所属大类
        <select id="lbCategory">${buildDesktopCategoryOptionsHtml(resolveDesktopAssetCategory(asset))}</select>
      </label>
      <label class="field">语义摘要（修改后可立即保存）
        <textarea id="lbSummary" style="min-height:58px">${esc(asset.summary)}</textarea>
      </label>
      <label class="field">标签 / 情绪关键词（逗号分隔）
        <input id="lbTags" value="${esc((asset.tags || []).join(", "))}" />
      </label>
    `,
    footerHtml: `
      <div class="row between" style="width:100%">
        <div class="row" style="gap:6px">
          ${isImageAsset(asset) && state.activePersonaId ? `<button id="lbSetAvatar" class="btn-secondary btn-sm">设为人设头像</button>` : ""}
          ${isImageAsset(asset) ? `<button id="lbSetWallpaper" class="btn-secondary btn-sm">设为背景壁纸</button>` : ""}
          <button id="lbExport" class="btn-secondary btn-sm">导出到本地</button>
          <a href="${dlUrl}" target="_blank" rel="noopener noreferrer" style="text-decoration:none"><button type="button" class="btn-ghost btn-sm">原图打开</button></a>
          <button id="lbArchive" class="btn-danger btn-sm">归档</button>
        </div>
        <button id="lbSaveMeta" class="btn-primary btn-sm">保存摘要/标签</button>
      </div>
    `,
    onMount: (body, footer) => {
      const prevBtn = body.querySelector("#lbPrev");
      const nextBtn = body.querySelector("#lbNext");
      if (prevBtn) prevBtn.onclick = () => navigateLightbox(-1);
      if (nextBtn) nextBtn.onclick = () => navigateLightbox(1);

      body.querySelectorAll("[data-jump-mem]").forEach((btn) => {
        btn.onclick = () => {
          const mem = state.memories.find((m) => m.id === btn.dataset.jumpMem);
          if (mem) {
            closeModal();
            openMemoryEditorModal(mem);
          }
        };
      });

      const avatarBtn = footer.querySelector("#lbSetAvatar");
      if (avatarBtn) {
        avatarBtn.onclick = async () => {
          await api(`/api/personas/${encodeURIComponent(state.activePersonaId)}/avatar`, {
            method: "POST",
            body: JSON.stringify({ avatarAssetId: asset.id })
          });
          toast("已设为当前人设卡头像", "ok");
          await maybeAutoSync();
          await loadPersonas();
        };
      }

      const wpBtn = footer.querySelector("#lbSetWallpaper");
      if (wpBtn) {
        wpBtn.onclick = () => {
          setTheme({ ...state.theme, wallpaperAssetId: asset.id }, true);
          toast(`已将「${asset.filename}」设为控制台柔雾壁纸（可在调色盘调透明度与模糊度）`, "ok");
        };
      }

      footer.querySelector("#lbExport").onclick = async () => {
        const res = await api(`/api/assets/${encodeURIComponent(asset.id)}/fetch`, { method: "POST", body: "{}" });
        toast(`已导出：${res.exportedPath}`, "ok");
        await loadAssets();
      };

      footer.querySelector("#lbSaveMeta").onclick = async () => {
        const nextCategory = body.querySelector("#lbCategory")?.value || "wardrobe";
        let nextTags = splitTags(body.querySelector("#lbTags").value);
        if (nextCategory === "stickers") {
          if (!nextTags.some((t) => DESKTOP_STICKER_TAG_RE.test(t))) nextTags.unshift("sticker");
        } else {
          nextTags = nextTags.filter((t) => !DESKTOP_STICKER_TAG_RE.test(t));
        }
        await api(`/api/assets/${encodeURIComponent(asset.id)}/update`, {
          method: "POST",
          body: JSON.stringify({
            category: nextCategory,
            summary: body.querySelector("#lbSummary").value.trim(),
            tags: nextTags
          })
        });
        toast("资源分类、摘要与标签已更新", "ok");
        await maybeAutoSync();
        await loadAssets();
      };

      footer.querySelector("#lbArchive").onclick = async () => {
        await api(`/api/assets/${encodeURIComponent(asset.id)}/archive`, {
          method: "POST",
          body: JSON.stringify({ archived: true })
        });
        closeModal();
        toast("已归档资源", "ok");
        await maybeAutoSync();
        await refreshAll();
      };
    }
  });
}

$("btnToggleAssetView").addEventListener("click", () => {
  state.assetView = state.assetView === "grid" ? "list" : "grid";
  localStorage.setItem("cs_asset_view", state.assetView);
  renderAssets();
});
$("aSearch").addEventListener("input", debounce(loadAssets, 250));

// ---- Upload Helper (Shared by Dropzone & Ctrl+V Paste) ----

async function uploadSingleFile({ file, filename, summary, tags, category }) {
  const buf = await file.arrayBuffer();
  const thumbBase64 = await generateThumbBase64FromBlob(file, 420);
  return api("/api/assets/upload", {
    method: "POST",
    body: JSON.stringify({
      personaId: getCurrentVaultPersonaId() || undefined,
      filename: filename || file.name || `paste-${Date.now()}.png`,
      mimeType: file.type || undefined,
      contentBase64: bufferToBase64(buf),
      thumbBase64: thumbBase64 || undefined,
      summary,
      tags,
      category: category || undefined
    })
  });
}

// Drag & Drop Multi-file Upload
const dropzone = $("dropzone");
const fileInput = $("aFileInput");

function queueFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  state.pendingFiles = files;
  populateDesktopUploadCategorySelect();
  const totalBytes = files.reduce((s, f) => s + f.size, 0);
  $("uploadQueueSummary").textContent = `已选择 ${files.length} 个文件（共 ${formatBytes(totalBytes)}）：${files.slice(0, 4).map((f) => f.name).join("、")}${files.length > 4 ? " 等" : ""}`;
  $("uploadQueueBox").style.display = "flex";
}

dropzone.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => queueFiles(fileInput.files));
dropzone.addEventListener("dragover", (e) => { e.preventDefault(); dropzone.classList.add("dragover"); });
dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  queueFiles(e.dataTransfer.files);
});

$("btnQueueToAiClassify").addEventListener("click", () => {
  const queued = [...state.pendingFiles];
  state.pendingFiles = [];
  fileInput.value = "";
  $("uploadQueueBox").style.display = "none";
  const selectedCat = $("aUploadCategory")?.value || "auto";
  openDesktopBatchUploadModal({
    kind: "upload",
    mode: selectedCat === "wardrobe" ? "auto" : selectedCat,
    prefillFiles: queued
  });
});

$("btnCancelUpload").addEventListener("click", () => {
  state.pendingFiles = [];
  fileInput.value = "";
  $("uploadQueueBox").style.display = "none";
});

$("btnConfirmUpload").addEventListener("click", async () => {
  if (!state.pendingFiles.length) return;
  const category = $("aUploadCategory")?.value || "wardrobe";
  const baseSummary = $("aUploadSummary").value.trim();
  const rawTags = splitTags($("aUploadTags").value);
  const tags =
    category === "stickers" && !rawTags.some((t) => DESKTOP_STICKER_TAG_RE.test(t))
      ? ["sticker", ...rawTags]
      : rawTags;
  const autoSync = $("aUploadAutoSync").checked;
  const btn = $("btnConfirmUpload");
  btn.disabled = true;
  $("uploadProgressWrap").style.display = "block";

  try {
    for (let i = 0; i < state.pendingFiles.length; i++) {
      const file = state.pendingFiles[i];
      const summary = state.pendingFiles.length === 1
        ? (baseSummary || file.name)
        : (baseSummary ? `${baseSummary} - ${file.name}` : file.name);
      await uploadSingleFile({ file, filename: file.name, summary, tags, category });
      $("uploadProgressFill").style.width = `${Math.round(((i + 1) / state.pendingFiles.length) * 100)}%`;
    }
    toast(`已成功入库 ${state.pendingFiles.length} 个文件（含缩略图）`, "ok");
    state.pendingFiles = [];
    fileInput.value = "";
    $("aUploadSummary").value = "";
    $("aUploadTags").value = "";
    $("uploadQueueBox").style.display = "none";
    $("uploadProgressWrap").style.display = "none";
    $("uploadProgressFill").style.width = "0%";
    if (autoSync && state.status?.s3?.configured) {
      await doSync(false);
    } else {
      await refreshAll();
    }
  } catch (e) {
    toast("上传失败：" + e.message, "err");
  } finally {
    btn.disabled = false;
  }
});

// ---- Global Ctrl+V Clipboard Paste Upload with Confirmation Modal ----

document.addEventListener("paste", (e) => {
  if (isModalOpen()) return;
  const items = Array.from(e.clipboardData?.items || []);
  const fileItems = items.filter((it) => it.kind === "file");
  if (!fileItems.length) return; // Allow normal text pasting everywhere

  const files = fileItems.map((it) => it.getAsFile()).filter(Boolean);
  if (!files.length) return;
  e.preventDefault();
  openPasteConfirmModal(files);
});

function openPasteConfirmModal(files) {
  const first = files[0];
  const isImg = String(first.type || "").startsWith("image/");
  const ext = first.type === "image/jpeg" ? ".jpg" : first.type === "image/webp" ? ".webp" : ".png";
  const defaultName = first.name && first.name !== "image.png"
    ? first.name
    : `clip-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}${ext}`;
  const previewUrl = isImg ? URL.createObjectURL(first) : null;
  const totalBytes = files.reduce((s, f) => s + f.size, 0);

  openModal({
    title: "检测到剪贴板内容 · 是否上传到资源库？",
    bodyHtml: `
      ${previewUrl ? `<div class="paste-preview"><img src="${previewUrl}" alt="剪贴板预览" /></div>` : ""}
      <div class="row between">
        <span class="badge topic">${files.length > 1 ? `共 ${files.length} 个文件` : esc(first.type || "文件")}</span>
        <span class="muted">${formatBytes(totalBytes)}</span>
      </div>
      ${files.length === 1
        ? `<label class="field">文件名<input id="pasteFilename" value="${esc(defaultName)}" /></label>`
        : `<div class="muted">将批量上传：${esc(files.map((f) => f.name || "未命名文件").join("、"))}</div>`}
      <label class="field">所属大类
        <select id="pasteCategory">${buildDesktopCategoryOptionsHtml(state.assetCategory !== "all" ? state.assetCategory : "wardrobe")}</select>
      </label>
      <label class="field">语义摘要（方便以后在另一台电脑按意思搜到）
        <input id="pasteSummary" placeholder="例如：新定妆立绘 / 关键架构截图" />
      </label>
      <label class="field">标签 / 情绪词（逗号分隔）
        <input id="pasteTags" placeholder="立绘, 截图 或 开心, 贴贴" />
      </label>
      <label class="switch">
        <input id="pasteAutoSync" type="checkbox" checked />
        <span class="switch-track"></span>
        <span>上传后立即同步到云端（自动生成轻量缩略图）</span>
      </label>
    `,
    footerHtml: `
      <button id="pasteCancel" class="btn-secondary">取消（不上传）</button>
      <button id="pasteConfirm" class="btn-primary">确认上传到资源库</button>
    `,
    onMount: (body, footer) => {
      const cleanup = () => { if (previewUrl) URL.revokeObjectURL(previewUrl); };
      footer.querySelector("#pasteCancel").onclick = () => {
        cleanup();
        closeModal();
      };
      footer.querySelector("#pasteConfirm").onclick = async () => {
        const btn = footer.querySelector("#pasteConfirm");
        btn.disabled = true;
        btn.textContent = "上传中...";
        try {
          const customName = body.querySelector("#pasteFilename")?.value.trim();
          const category = body.querySelector("#pasteCategory")?.value || "wardrobe";
          const baseSummary = body.querySelector("#pasteSummary").value.trim();
          const rawTags = splitTags(body.querySelector("#pasteTags").value);
          const tags =
            category === "stickers" && !rawTags.some((t) => DESKTOP_STICKER_TAG_RE.test(t))
              ? ["sticker", ...rawTags]
              : rawTags;
          const autoSync = body.querySelector("#pasteAutoSync").checked;

          for (let i = 0; i < files.length; i++) {
            const f = files[i];
            const fname = files.length === 1 ? (customName || defaultName) : (f.name || `clip-${i + 1}-${defaultName}`);
            const summary = files.length === 1
              ? (baseSummary || fname)
              : (baseSummary ? `${baseSummary} - ${fname}` : fname);
            await uploadSingleFile({ file: f, filename: fname, summary, tags, category });
          }

          cleanup();
          closeModal();
          switchTab("assets");
          toast(`剪贴板 ${files.length} 个文件已入库`, "ok");
          if (autoSync && state.status?.s3?.configured) {
            await doSync(false);
          } else {
            await refreshAll();
          }
        } catch (err) {
          btn.disabled = false;
          btn.textContent = "确认上传到资源库";
          toast("上传失败：" + err.message, "err");
        }
      };
    }
  });
}

// ---- Mobile PWA Runtime Config & Secondary Approvals ----

const PWA_DEPLOY_URL =
  "https://deploy.workers.cloudflare.com/?url=https://github.com/LvAzusa/cloud-soul/tree/main/pwa";
const PWA_PROVIDER_PRESETS = [
  {
    id: "gemini",
    label: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-3.5-flash",
    defaultName: "Gemini Flash"
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    defaultName: "DeepSeek"
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "google/gemini-2.5-flash",
    defaultName: "OpenRouter"
  },
  {
    id: "siliconflow",
    label: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "Qwen/Qwen2.5-72B-Instruct",
    defaultName: "硅基流动"
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    defaultName: "OpenAI"
  }
];
const PWA_ACTION_META = {
  "memory.archive": { label: "归档记忆", cls: "topic" },
  "asset.archive": { label: "归档资源", cls: "journal" },
  "asset.set_avatar": { label: "设为头像", cls: "ok" },
  "persona.update": { label: "更新人设", cls: "core" },
  "persona.delete": { label: "删除人设", cls: "danger" }
};
const PWA_DEFAULT_RETRY = {
  requestTimeoutMs: 25000,
  retryCount: 2,
  retryDelayMs: 2500,
  backoffMultiplier: 1.5,
  retryStatusCodes: [429, 502, 503, 504],
  cooldownMs: 45000
};

function pwaDraftEndpoint(endpoint, fallbackId) {
  return {
    id: String(endpoint?.id || fallbackId),
    name: String(endpoint?.name || ""),
    baseUrl: String(endpoint?.baseUrl || ""),
    apiKey: "",
    model: String(endpoint?.model || ""),
    enabled: endpoint?.enabled !== false,
    hasStoredKey: Boolean(endpoint?.hasApiKey),
    apiKeyHint: String(endpoint?.apiKeyHint || ""),
    credentialId: String(endpoint?.credentialId || "")
  };
}

function pwaDraftApiProfile(profile, index = 0) {
  return {
    id: String(profile?.id || `cred-${index + 1}`),
    name: String(profile?.name || `凭证 ${index + 1}`),
    kind: ["gemini", "dashscope", "openai", "openai-compat"].includes(profile?.kind)
      ? profile.kind
      : "openai-compat",
    baseUrl: String(profile?.baseUrl || ""),
    apiKey: "",
    hasStoredKey: Boolean(profile?.hasApiKey),
    apiKeyHint: String(profile?.apiKeyHint || ""),
    cachedModels: Array.isArray(profile?.cachedModels) ? [...profile.cachedModels] : [],
    modelsFetchedAt: String(profile?.modelsFetchedAt || ""),
    updatedAt: String(profile?.updatedAt || "")
  };
}

function applyPwaConfigResponse(data) {
  const localProject = data.localPwaProject && typeof data.localPwaProject === "object"
    ? data.localPwaProject
    : { detected: false };
  state.pwaInfo = {
    storageReady: Boolean(data.storageReady),
    hasConfigKey: Boolean(data.hasConfigKey),
    configKeyHint: String(data.configKeyHint || ""),
    remoteExists: Boolean(data.remoteExists),
    loadError: data.loadError || null,
    localPwaProject: {
      detected: Boolean(localProject.detected),
      ...(localProject.dir ? { dir: String(localProject.dir) } : {}),
      devVarsExists: Boolean(localProject.devVarsExists),
      ...(localProject.wranglerBucket !== undefined
        ? { wranglerBucket: String(localProject.wranglerBucket) }
        : {}),
      ...(localProject.wranglerPrefix !== undefined
        ? { wranglerPrefix: String(localProject.wranglerPrefix) }
        : {}),
      matchesS3: localProject.matchesS3 === true
    }
  };
  state.pwaPublic = data.config;
}

function setPwaDraftFromPublic(config) {
  const previousUrl = String(state.pwaDraft?.pwaUrl || "");
  const nextUrl = String(config?.pwaUrl || "");
  if (previousUrl !== nextUrl) {
    state.pwaHealth = null;
  }
  const retry = { ...PWA_DEFAULT_RETRY, ...(config?.llm?.retryPolicy || {}) };
  retry.retryStatusCodes = Array.isArray(retry.retryStatusCodes)
    ? [...retry.retryStatusCodes]
    : [...PWA_DEFAULT_RETRY.retryStatusCodes];
  state.pwaDraft = {
    pwaUrl: String(config?.pwaUrl || ""),
    summaryEndpointId: String(config?.summaryEndpointId || ""),
    apiProfiles: Array.isArray(config?.apiProfiles)
      ? config.apiProfiles.map((p, idx) => pwaDraftApiProfile(p, idx))
      : [],
    auth: {
      enabled: Boolean(config?.auth?.enabled),
      hasPassword: Boolean(config?.auth?.hasPassword),
      authVersion: Number(config?.auth?.authVersion) || 1
    },
    llm: {
      primary: pwaDraftEndpoint(config?.llm?.primary, "primary"),
      fallbacks: Array.isArray(config?.llm?.fallbacks)
        ? config.llm.fallbacks.map((endpoint, index) => pwaDraftEndpoint(endpoint, `fallback-${index + 1}`))
        : [],
      retryPolicy: retry,
      allowClientModelSwitch: config?.llm?.allowClientModelSwitch !== false
    },
    features: {
      allowAutoMemoryCard: config?.features?.allowAutoMemoryCard !== false,
      allowImageUpload: config?.features?.allowImageUpload !== false,
      allowHandoffWrite: config?.features?.allowHandoffWrite !== false
    },
    tts: {
      enabled: Boolean(config?.tts?.enabled),
      autoPlay: Boolean(config?.tts?.autoPlay),
      provider:
        config?.tts?.provider === "openai-tts"
          ? "openai-tts"
          : config?.tts?.provider === "qwen-tts"
            ? "qwen-tts"
            : "gemini-tts",
      baseUrl: String(config?.tts?.baseUrl || ""),
      apiKey: "",
      hasStoredKey: Boolean(config?.tts?.hasApiKey),
      apiKeyHint: String(config?.tts?.apiKeyHint || ""),
      credentialId: String(config?.tts?.credentialId || ""),
      model: String(config?.tts?.model || "gemini-3.8-flash-tts"),
      voiceId: String(config?.tts?.voiceId || "Leda"),
      baseStyle: String(
        config?.tts?.baseStyle ||
          "sweet, natural young Chinese female companion voice, warm intimate conversational prosody"
      ),
      emotionMode:
        config?.tts?.emotionMode === "llm" || config?.tts?.emotionMode === "off"
          ? config.tts.emotionMode
          : "local",
      personaVoices:
        config?.tts?.personaVoices && typeof config.tts.personaVoices === "object"
          ? Object.fromEntries(
              Object.entries(config.tts.personaVoices).map(([pid, entry]) => [
                pid,
                {
                  provider: entry?.provider || "",
                  credentialId: entry?.credentialId || "",
                  hasPrivateEndpoint: Boolean(entry?.hasApiKey || entry?.baseUrl),
                  model: entry?.model || "",
                  voiceId: entry?.voiceId || "",
                  baseStyle: entry?.baseStyle || ""
                }
              ])
            )
          : {},
      fallback: {
        type:
          config?.tts?.fallback?.type === "gemini-tts" ||
          config?.tts?.fallback?.type === "qwen-tts" ||
          config?.tts?.fallback?.type === "openai-tts"
            ? config.tts.fallback.type
            : "none",
        baseUrl: String(config?.tts?.fallback?.baseUrl || ""),
        apiKey: "",
        hasStoredKey: Boolean(config?.tts?.fallback?.hasApiKey),
        apiKeyHint: String(config?.tts?.fallback?.apiKeyHint || ""),
        credentialId: String(config?.tts?.fallback?.credentialId || ""),
        voiceId: String(config?.tts?.fallback?.voiceId || "nova"),
        model: String(config?.tts?.fallback?.model || "tts-1")
      }
    },
    stt: {
      enabled: config?.stt?.enabled !== false,
      endpointId: String(config?.stt?.endpointId || "")
    },
    expression: {
      personas: structuredClone(config?.expression?.personas || {}),
      stickerProbability: Math.max(0, Math.min(100, Math.round(Number(config?.expression?.stickerProbability ?? 45)))),
      voiceAutoMode: ["manual", "always", "probability", "emotional"].includes(config?.expression?.voiceAutoMode)
        ? config.expression.voiceAutoMode
        : config?.tts?.autoPlay
          ? "always"
          : "manual",
      voiceAutoProbability: Math.max(0, Math.min(100, Math.round(Number(config?.expression?.voiceAutoProbability ?? 60)))),
      stageDirectionLevel: ["none", "concise", "balanced", "vivid"].includes(config?.expression?.stageDirectionLevel)
        ? config.expression.stageDirectionLevel
        : "none",
      replyCadence: config?.expression?.replyCadence === "single" ? "single" : "burst",
      replyLength: ["short", "medium", "free"].includes(config?.expression?.replyLength)
        ? config.expression.replyLength
        : "medium",
      emojiPolicy: ["ban", "minimal", "allow"].includes(config?.expression?.emojiPolicy)
        ? config.expression.emojiPolicy
        : "minimal",
      autoMemorySensitivity: ["low", "medium", "high"].includes(config?.expression?.autoMemorySensitivity)
        ? config.expression.autoMemorySensitivity
        : "high",
      proactiveDailyCap: Math.max(0, Math.min(5, Math.round(Number(config?.expression?.proactiveDailyCap ?? 2)))),
      quietHoursStart: String(config?.expression?.quietHoursStart || "23:30"),
      quietHoursEnd: String(config?.expression?.quietHoursEnd || "08:30")
    },
    backgroundPolicy: config?.backgroundPolicy || {},
    expectedUpdatedAt: state.pwaInfo?.remoteExists ? config?.updatedAt : undefined,
    webPush: {
      privacyMode: config?.webPush?.privacyMode || "private",
      enabled: Boolean(config?.webPush?.enabled),
      subject: String(config?.webPush?.subject || "mailto:cloudsoul@localhost"),
      vapidPublicKey: String(config?.webPush?.vapidPublicKey || ""),
      hasPrivateKey: Boolean(config?.webPush?.hasPrivateKey),
      cooldownMinutes: Math.max(30, Math.min(1440, Math.round(Number(config?.webPush?.cooldownMinutes ?? 300)))),
      timezoneOffsetMinutes: Math.max(-720, Math.min(840, Math.round(Number(config?.webPush?.timezoneOffsetMinutes ?? 480)))),
      activePersonaId: String(config?.webPush?.activePersonaId || "")
    },
    updatedAt: String(config?.updatedAt || ""),
    updatedByDevice: String(config?.updatedByDevice || "")
  };
  state.pwaClearPassword = false;
  state.pwaDirty = false;
  state.pwaTestResults = {};
  state.pwaTtsTestResult = null;
  state.pwaTtsFallbackTestResult = null;
  state.pwaStudioResult = null;
  if ($("pwaNewPassword")) $("pwaNewPassword").value = "";
  if ($("pwaConfirmPassword")) $("pwaConfirmPassword").value = "";
}

function pwaNormalizeBaseUrl(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function pwaProviderPresetBarHtml(endpoint) {
  const currentBaseUrl = pwaNormalizeBaseUrl(endpoint.baseUrl);
  return `
    <div class="pwa-preset-bar" role="group" aria-label="LLM 服务商快捷预设">
      <span class="pwa-preset-label">快捷预设</span>
      <div class="pwa-preset-chips">
        ${PWA_PROVIDER_PRESETS.map((preset) => {
          const active = currentBaseUrl === pwaNormalizeBaseUrl(preset.baseUrl);
          return `<button type="button" class="chip pwa-preset-chip${active ? " active" : ""}" data-provider-preset="${preset.id}" title="填入 ${esc(preset.label)} 的 Base URL 与模型">${esc(preset.label)}</button>`;
        }).join("")}
      </div>
    </div>`;
}

function pwaEndpointPlaceholder(endpoint) {
  if (endpoint.apiKey) return "本次保存将替换为这个 API Key";
  if (endpoint.hasStoredKey) return `留空保留 ${endpoint.apiKeyHint || "已保存的 API Key"}`;
  return "输入 API Key（本地免鉴权服务可留空）";
}

function buildApiProfileSelectOptionsHtml(selectedId, emptyLabel = "手动填写 URL 与 Key") {
  const profiles = Array.isArray(state.pwaDraft?.apiProfiles) ? state.pwaDraft.apiProfiles : [];
  const opts = [`<option value="">${esc(emptyLabel)}</option>`];
  let matched = !selectedId;
  for (const p of profiles) {
    if (p.id === selectedId) matched = true;
    const hint = p.apiKey ? "待保存新Key" : p.hasStoredKey ? (p.apiKeyHint || "已存Key") : "未填Key";
    const mCount = Array.isArray(p.cachedModels) && p.cachedModels.length ? ` · ${p.cachedModels.length}模型` : "";
    opts.push(
      `<option value="${esc(p.id)}" ${p.id === selectedId ? "selected" : ""}>${esc(p.name)}（${esc(hint)}${esc(mCount)}）</option>`
    );
  }
  if (!matched && selectedId) {
    opts.push(`<option value="${esc(selectedId)}" selected>${esc(selectedId)}（已移除）</option>`);
  }
  return opts.join("");
}

function getApiProfileById(id) {
  const clean = String(id || "").trim();
  if (!clean) return null;
  return (state.pwaDraft?.apiProfiles || []).find((p) => p.id === clean) || null;
}

function resolveProfileBaseUrlClient(profile, slot) {
  if (!profile) return "";
  const defaults = {
    gemini: "https://generativelanguage.googleapis.com",
    dashscope: "https://dashscope.aliyuncs.com",
    openai: "https://api.openai.com/v1",
    "openai-compat": ""
  };
  const raw = String(profile.baseUrl || defaults[profile.kind] || "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  if (slot === "tts-qwen") {
    try {
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      if (/\/compatible-mode(\/v1)?$/i.test(u.pathname) || /\/api\/v1/i.test(u.pathname)) return u.origin;
    } catch {}
    return raw;
  }
  if (slot === "tts-gemini") {
    try {
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      if (/\/v1beta(\/openai)?/i.test(u.pathname)) return u.origin;
    } catch {}
    return raw;
  }
  if (slot === "llm") {
    if (profile.kind === "dashscope") {
      try {
        const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
        return /\/compatible-mode/i.test(u.pathname) ? raw : `${u.origin}/compatible-mode/v1`;
      } catch {}
    }
    if (profile.kind === "gemini") {
      try {
        const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
        if (!/\/openai/i.test(u.pathname)) return `${u.origin}/v1beta/openai`;
      } catch {}
    }
  }
  return raw;
}

function pwaEndpointHtml(endpoint, role, index) {
  const isPrimary = role === "primary";
  const label = isPrimary ? "主模型" : `备用 ${String(index + 1).padStart(2, "0")}`;
  const linkedProfile = getApiProfileById(endpoint.credentialId);
  const keyHint = linkedProfile
    ? `已绑定凭证「${linkedProfile.name}」${linkedProfile.apiKeyHint || "••••"}（切域名免重填）`
    : endpoint.hasStoredKey
      ? `已保存 API Key ${endpoint.apiKeyHint || "••••"}；留空会保留`
      : "尚未保存 API Key";
  const placeholder = esc(
    linkedProfile
      ? `已引用「${linkedProfile.name}」的加密 Key（留空即复用）`
      : pwaEndpointPlaceholder(endpoint)
  );
  const result = state.pwaTestResults[endpoint.id];
  const disabled = endpoint.enabled ? "" : " is-disabled";
  return `
    <div class="pwa-endpoint${disabled}" data-role="${role}" data-endpoint-id="${esc(endpoint.id)}"${isPrimary ? "" : ` data-fallback-index="${index}"`}>
      ${pwaProviderPresetBarHtml(endpoint)}
      <div class="pwa-endpoint-head">
        <div class="row">
          <span class="pwa-endpoint-index">${isPrimary ? "主" : String(index + 1).padStart(2, "0")}</span>
          <span class="pwa-endpoint-title">${label}</span>
        </div>
        <label class="switch">
          <input type="checkbox" data-field="enabled" ${endpoint.enabled ? "checked" : ""} />
          <span class="switch-track"></span>
          <span>启用</span>
        </label>
      </div>
      <div class="grid2">
        <label class="field">引用已存 API 凭证
          <select data-field="credentialId">${buildApiProfileSelectOptionsHtml(endpoint.credentialId || "", "手动填写下方 URL 与 Key")}</select>
        </label>
        <label class="field">显示名称
          <input data-field="name" value="${esc(endpoint.name)}" placeholder="例如：主力网关" autocomplete="off" />
        </label>
      </div>
      <label class="field">Base URL
        <input data-field="baseUrl" value="${esc(endpoint.baseUrl)}" placeholder="https://api.example.com/v1" spellcheck="false" autocomplete="off" />
      </label>
      <div class="grid2">
        <label class="field">API Key
          <input data-field="apiKey" type="password" value="${esc(endpoint.apiKey)}" placeholder="${placeholder}" autocomplete="off" spellcheck="false" />
          <span class="pwa-key-hint ${linkedProfile || endpoint.hasStoredKey ? "has-key" : ""}">${esc(keyHint)}</span>
        </label>
        <label class="field">模型 ID（支持下拉选择与在线拉取）
          <div class="model-combo-wrap" data-model-combo="llm-card" data-endpoint-id="${esc(endpoint.id)}">
            <input data-field="model" class="model-combo-input" value="${esc(endpoint.model)}" placeholder="例如：deepseek-chat / gemini-2.5-flash" spellcheck="false" autocomplete="off" />
            <button type="button" class="model-combo-btn" data-combo-toggle title="展开模型列表" aria-label="展开模型列表"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>
            <button type="button" class="model-combo-btn" data-combo-fetch title="在线拉取可用模型列表" aria-label="在线拉取可用模型列表"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg></button>
          </div>
        </label>
      </div>
      <div class="pwa-test-row">
        <div class="pwa-test-result ${result ? (result.ok ? "is-ok" : "is-error") : ""}" data-test-result>${pwaEndpointResultHtml(result)}</div>
        <div class="row">
          ${isPrimary ? "" : `
            <button type="button" class="btn-ghost btn-sm" data-ep-action="up" ${index === 0 ? "disabled" : ""} title="上移">上移</button>
            <button type="button" class="btn-ghost btn-sm" data-ep-action="down" ${index === state.pwaDraft.llm.fallbacks.length - 1 ? "disabled" : ""} title="下移">下移</button>
            <button type="button" class="btn-ghost btn-sm" data-ep-action="remove" title="移除备用模型">移除</button>
          `}
          <button type="button" class="btn-secondary btn-sm" data-ep-action="test">测试连接</button>
        </div>
      </div>
    </div>`;
}

function pwaEndpointResultHtml(result) {
  if (!result) return "";
  const headline = result.ok
    ? `连接成功 · HTTP ${result.httpStatus ?? "-"} · ${result.latencyMs ?? 0} ms`
    : `${result.error || "连接失败"}${result.httpStatus ? ` · HTTP ${result.httpStatus}` : ""} · ${result.latencyMs ?? 0} ms`;
  return `<span>${esc(headline)}</span>${result.snippet ? `<span class="pwa-result-snippet">${esc(result.snippet)}</span>` : ""}`;
}

function setPwaEndpointTestResult(endpointId, result) {
  if (!endpointId) return;
  if (result) state.pwaTestResults[endpointId] = result;
  else delete state.pwaTestResults[endpointId];
  document.querySelectorAll("#tab-pwa .pwa-endpoint").forEach((card) => {
    if (card.dataset.endpointId !== endpointId) return;
    const holder = card.querySelector("[data-test-result]");
    if (!holder) return;
    holder.className = `pwa-test-result ${result ? (result.ok ? "is-ok" : "is-error") : ""}`;
    holder.innerHTML = pwaEndpointResultHtml(result);
  });
}

function applyPwaProviderPreset(card, presetId) {
  if (!state.pwaDraft || !card) return;
  const preset = PWA_PROVIDER_PRESETS.find((item) => item.id === presetId);
  if (!preset) return;
  capturePwaForm();
  const endpoint = pwaDraftEndpointByRole(card);
  if (!endpoint) return;
  const nameInput = card.querySelector('[data-field="name"]');
  const currentName = String(nameInput?.value ?? endpoint.name ?? "").trim();
  const presetDefaultNames = new Set(PWA_PROVIDER_PRESETS.map((item) => item.defaultName));
  if (!currentName || presetDefaultNames.has(currentName)) {
    endpoint.name = preset.defaultName;
    if (nameInput) nameInput.value = preset.defaultName;
  }
  endpoint.baseUrl = preset.baseUrl;
  endpoint.model = preset.model;
  const baseUrlInput = card.querySelector('[data-field="baseUrl"]');
  const modelInput = card.querySelector('[data-field="model"]');
  if (baseUrlInput) baseUrlInput.value = preset.baseUrl;
  if (modelInput) modelInput.value = preset.model;
  card.querySelectorAll("[data-provider-preset]").forEach((button) => {
    button.classList.toggle("active", button.dataset.providerPreset === preset.id);
  });
  setPwaEndpointTestResult(endpoint.id, null);
  markPwaDirty();
  const apiKeyInput = card.querySelector('[data-field="apiKey"]');
  if (apiKeyInput instanceof HTMLInputElement) {
    apiKeyInput.focus();
    apiKeyInput.select();
  }
}

function updatePwaQrPreview() {
  const value = ($("pwaUrl")?.value || "").trim();
  const box = $("pwaQrBox");
  const caption = $("pwaQrCaption");
  const preview = $("pwaUrlPreview");
  if (preview) preview.textContent = value || "尚未填写访问地址";
  if (!box || !caption) return;
  if (!value) {
    box.innerHTML = `<div class="pwa-qr-empty">填写有效的 http(s) 地址后<br>在此生成离线二维码</div>`;
    caption.textContent = "二维码完全在本机生成，不请求外部网络";
    return;
  }
  if (!isPwaHttpUrl(value)) {
    box.innerHTML = `<div class="pwa-qr-empty">请输入以 http:// 或 https:// 开头的有效访问地址</div>`;
    caption.textContent = "当前地址无效，尚未生成二维码";
    return;
  }
  const svg = renderOfflineQrSvg(value);
  if (!svg) {
    box.innerHTML = `<div class="pwa-qr-empty">访问地址过长，无法离线生成二维码</div>`;
    caption.textContent = "请缩短访问地址后重试";
    return;
  }
  box.innerHTML = svg;
  caption.textContent = "离线 SVG 二维码 · 可直接用手机相机扫描";
}

function updatePwaDirtyIndicator() {
  const hint = $("pwaSaveHint");
  const voiceHint = $("voiceSaveHint");
  const apiHint = $("apiSaveHint");
  const info = state.pwaInfo;
  const canSave = Boolean(info?.storageReady && info?.hasConfigKey && !info?.loadError);
  let text = "";
  if (state.pwaDirty) {
    text = "有未保存更改，点击“保存并加密推送”后生效";
  } else if (canSave) {
    text = info.remoteExists ? "所有更改已保存到加密配置" : "尚未保存配置，当前显示默认值";
  } else {
    text = "先配置 S3/R2 并保存本地 pwaConfigKey，再保存运行时配置";
  }
  if (hint) hint.textContent = text;
  if (voiceHint) voiceHint.textContent = text;
  if (apiHint) apiHint.textContent = text;
}

function markPwaDirty() {
  if (!state.pwaDraft) return;
  if ($("pwaUrl")) capturePwaForm();
  if (!state.pwaDirty) {
    state.pwaDirty = true;
    updatePwaDirtyIndicator();
  }
  refreshVoiceSummaries();
  renderPwaOnboarding();
}

function updatePwaPasswordUi() {
  const status = $("pwaPasswordStatus");
  const clearBtn = $("btnClearPwaPassword");
  if (!status || !state.pwaDraft) return;
  const auth = state.pwaDraft.auth;
  if (state.pwaClearPassword) {
    status.textContent = `将在保存配置后清除登录密码 · 当前 authVersion ${auth.authVersion}（保存后 +1）`;
  } else if (auth.hasPassword) {
    status.textContent = `已设置密码（仅保存加盐哈希）· 当前 authVersion ${auth.authVersion}`;
  } else {
    status.textContent = `尚未设置登录密码 · 当前 authVersion ${auth.authVersion}`;
  }
  if (clearBtn) clearBtn.disabled = !auth.hasPassword && !state.pwaClearPassword;
}

function capturePwaEndpoint(card, previous) {
  if (!card) return previous;
  const value = (field) => card.querySelector(`[data-field="${field}"]`)?.value ?? "";
  return {
    ...previous,
    id: previous.id || card.dataset.endpointId || "",
    name: value("name").trim(),
    baseUrl: value("baseUrl").trim(),
    apiKey: value("apiKey").trim(),
    model: value("model").trim(),
    credentialId: value("credentialId").trim(),
    enabled: Boolean(card.querySelector('[data-field="enabled"]')?.checked)
  };
}

function capturePwaForm() {
  if (!state.pwaDraft) return;
  const draft = state.pwaDraft;
  draft.pwaUrl = ($("pwaUrl")?.value || "").trim();
  draft.auth.enabled = Boolean($("pwaAuthEnabled")?.checked);
  const primaryCard = document.querySelector("#pwaPrimaryEndpoint .pwa-endpoint");
  if (primaryCard) draft.llm.primary = capturePwaEndpoint(primaryCard, draft.llm.primary);
  const fallbackCards = Array.from(document.querySelectorAll("#pwaFallbackList .pwa-endpoint"));
  if (fallbackCards.length > 0 || draft.llm.fallbacks.length > 0) {
    draft.llm.fallbacks = fallbackCards.map((card, index) =>
      capturePwaEndpoint(card, draft.llm.fallbacks[index] || {
        id: card.dataset.endpointId || `fallback-${index + 1}`,
        name: "",
        baseUrl: "",
        apiKey: "",
        model: "",
        enabled: true,
        hasStoredKey: false,
        apiKeyHint: ""
      })
    );
  }
  const numberValue = (id, fallback) => {
    const raw = $(id)?.value ?? "";
    if (raw.trim() === "") return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const retry = draft.llm.retryPolicy;
  retry.requestTimeoutMs = numberValue("pwaRequestTimeoutMs", retry.requestTimeoutMs);
  retry.retryCount = numberValue("pwaRetryCount", retry.retryCount);
  retry.retryDelayMs = numberValue("pwaRetryDelayMs", retry.retryDelayMs);
  retry.backoffMultiplier = numberValue("pwaRetryBackoff", retry.backoffMultiplier);
  retry.cooldownMs = numberValue("pwaCooldownMs", retry.cooldownMs);
  retry.retryStatusCodes = String($("pwaRetryStatuses")?.value || "")
    .split(/[,\s，]+/)
    .map((part) => Number(part))
    .filter((code) => Number.isInteger(code) && code >= 100 && code <= 599);
  draft.llm.allowClientModelSwitch = Boolean($("pwaAllowModelSwitch")?.checked);
  if ($("pwaSummaryEndpointId")) {
    draft.summaryEndpointId = String($("pwaSummaryEndpointId").value || "").trim();
  }
  draft.features.allowAutoMemoryCard = Boolean($("pwaAllowAutoMemory")?.checked);
  draft.features.allowImageUpload = Boolean($("pwaAllowImageUpload")?.checked);
  draft.features.allowHandoffWrite = Boolean($("pwaAllowHandoffWrite")?.checked);

  if (draft.tts) {
    draft.tts.enabled = Boolean($("pwaTtsEnabled")?.checked);
    draft.tts.autoPlay = Boolean($("pwaTtsAutoPlay")?.checked);
    const prov = String($("pwaTtsProvider")?.value || "gemini-tts");
    draft.tts.provider =
      prov === "openai-tts" ? "openai-tts" : prov === "qwen-tts" ? "qwen-tts" : "gemini-tts";
    const em = String($("pwaTtsEmotionMode")?.value || "local");
    draft.tts.emotionMode = em === "llm" || em === "off" ? em : "local";
    draft.tts.baseUrl = String($("pwaTtsBaseUrl")?.value || "").trim();
    draft.tts.apiKey = String($("pwaTtsApiKey")?.value || "");
    if ($("pwaTtsCredentialId")) {
      draft.tts.credentialId = String($("pwaTtsCredentialId").value || "").trim();
    }
    draft.tts.model = String($("pwaTtsModel")?.value || "").trim();
    draft.tts.voiceId = String($("pwaTtsVoiceId")?.value || "").trim();
    draft.tts.baseStyle = String($("pwaTtsBaseStyle")?.value || "").trim();
    const fbType = String($("pwaTtsFallbackType")?.value || "none");
    draft.tts.fallback.type =
      fbType === "gemini-tts" || fbType === "qwen-tts" || fbType === "openai-tts"
        ? fbType
        : "none";
    draft.tts.fallback.baseUrl = String($("pwaTtsFallbackUrl")?.value || "").trim();
    draft.tts.fallback.apiKey = String($("pwaTtsFallbackKey")?.value || "");
    if ($("pwaTtsFallbackCredentialId")) {
      draft.tts.fallback.credentialId = String($("pwaTtsFallbackCredentialId").value || "").trim();
    }
    draft.tts.fallback.model = String($("pwaTtsFallbackModel")?.value || "").trim();
    draft.tts.fallback.voiceId = String($("pwaTtsFallbackVoice")?.value || "").trim();
    const pvWrap = $("pwaPersonaVoicesList");
    if (pvWrap) {
      // A partially synced desktop may not have every cloud persona yet.
      const nextPv = { ...draft.tts.personaVoices };
      pvWrap.querySelectorAll("[data-pv-persona]").forEach((row) => {
        const pid = row.dataset.pvPersona;
        const provider = row.querySelector('[data-pv-field="provider"]')?.value?.trim() || "";
        const credentialId = row.querySelector('[data-pv-field="credentialId"]')?.value?.trim() || "";
        const model = row.querySelector('[data-pv-field="model"]')?.value?.trim() || "";
        const voiceId = row.querySelector('[data-pv-field="voiceId"]')?.value?.trim() || "";
        const baseStyle = row.querySelector('[data-pv-field="baseStyle"]')?.value?.trim() || "";
        if (provider || credentialId || model || voiceId || baseStyle || nextPv[pid]?.hasPrivateEndpoint) {
          nextPv[pid] = { ...nextPv[pid], provider, credentialId, model, voiceId, baseStyle };
        } else delete nextPv[pid];
      });
      draft.tts.personaVoices = nextPv;
    }
  }
  if (draft.stt) {
    draft.stt.enabled = Boolean($("pwaSttEnabled")?.checked);
    draft.stt.endpointId = String($("pwaSttEndpointId")?.value || "").trim();
  }
  if (draft.expression) {
    if ($("exprStickerProb")) {
      draft.expression.stickerProbability = Math.max(
        0,
        Math.min(100, Math.round(Number($("exprStickerProb").value) || 0))
      );
    }
    if ($("exprVoiceProb")) {
      draft.expression.voiceAutoProbability = Math.max(
        0,
        Math.min(100, Math.round(Number($("exprVoiceProb").value) || 0))
      );
    }
    const activeVoiceMode = document.querySelector("#exprVoiceModeGroup .seg-btn.active")?.dataset?.exprVoiceMode;
    if (activeVoiceMode) draft.expression.voiceAutoMode = activeVoiceMode;
    const activeStage = document.querySelector("#exprStageGroup .seg-btn.active")?.dataset?.exprStage;
    if (activeStage) draft.expression.stageDirectionLevel = activeStage;
    const activeCadence = document.querySelector("#exprCadenceGroup .seg-btn.active")?.dataset?.exprCadence;
    if (activeCadence) draft.expression.replyCadence = activeCadence;
    const activeLength = document.querySelector("#exprLengthGroup .seg-btn.active")?.dataset?.exprLength;
    if (activeLength) draft.expression.replyLength = activeLength;
    const activeEmoji = document.querySelector("#exprEmojiGroup .seg-btn.active")?.dataset?.exprEmoji;
    if (activeEmoji) draft.expression.emojiPolicy = activeEmoji;
    const activeMem = document.querySelector("#exprMemoryGroup .seg-btn.active")?.dataset?.exprMemory;
    if (activeMem) draft.expression.autoMemorySensitivity = activeMem;
    if ($("exprProactiveCap")) {
      draft.expression.proactiveDailyCap = Math.max(
        0,
        Math.min(5, Math.round(Number($("exprProactiveCap").value) || 0))
      );
    }
    if ($("exprQuietStart")?.value) draft.expression.quietHoursStart = $("exprQuietStart").value;
    if ($("exprQuietEnd")?.value) draft.expression.quietHoursEnd = $("exprQuietEnd").value;
  }
  if (draft.webPush) {
    if ($("backgroundEnabled")) {
      draft.backgroundPolicy = readPolicyFields($("policyControls"));
      draft.webPush.privacyMode = $("privacyMode").value;
      draft.webPush.activePersonaId = $("pushTarget").value;
    }
    if ($("pwaWebPushEnabled")) draft.webPush.enabled = Boolean($("pwaWebPushEnabled").checked);
    if ($("pwaWebPushCooldown")) {
      draft.webPush.cooldownMinutes = Math.max(
        30,
        Math.min(1440, Math.round(Number($("pwaWebPushCooldown").value) || 300))
      );
    }
    if ($("pwaWebPushTimezone")) {
      draft.webPush.timezoneOffsetMinutes = Math.max(
        -720,
        Math.min(840, Math.round(Number($("pwaWebPushTimezone").value || "480")))
      );
    }
  }
}

function renderPwaVoiceEndpointOptions() {
  const select = $("pwaSttEndpointId");
  const draft = state.pwaDraft;
  if (!select || !draft) return;
  const current = String(draft.stt?.endpointId || "").trim();
  const endpoints = [draft.llm.primary, ...(draft.llm.fallbacks || [])].filter(Boolean);
  const options = [
    `<option value="">自动选择（优先轻量 / Gemini 端点，否则主模型）</option>`
  ];
  let matchedCurrent = !current;
  for (let i = 0; i < endpoints.length; i += 1) {
    const ep = endpoints[i];
    if (!ep?.id) continue;
    if (ep.id === current) matchedCurrent = true;
    const roleTag = i === 0 ? "主" : `备${i}`;
    const label = ep.name || ep.id;
    const model = ep.model ? ` · ${ep.model}` : "";
    const disabledHint = ep.enabled === false ? "（已禁用）" : "";
    options.push(
      `<option value="${esc(ep.id)}">[${roleTag}] ${esc(label)}${esc(model)}${disabledHint}</option>`
    );
  }
  if (!matchedCurrent && current) {
    options.push(`<option value="${esc(current)}">${esc(current)}（未在当前端点列表中）</option>`);
  }
  select.innerHTML = options.join("");
  select.value = current;
}

function updatePwaTtsProviderUi() {
  const provider = String($("pwaTtsProvider")?.value || "gemini-tts");
  const isOpenAi = provider === "openai-tts";
  const isQwen = provider === "qwen-tts";
  const baseUrlInput = $("pwaTtsBaseUrl");
  const modelInput = $("pwaTtsModel");
  const voiceInput = $("pwaTtsVoiceId");
  const studioWrap = $("pwaVoiceStudioWrap");
  const geminiPresets = $("pwaTtsVoicePresets");
  const qwenPresets = $("pwaQwenVoicePresets");
  const activeBadge = $("voiceActiveProviderBadge");
  const studioPill = $("voiceStudioProviderPill");
  const studioHeading = $("voiceStudioHeading");
  const previewWrap = $("pwaStudioPreviewTextWrap");
  if (baseUrlInput) {
    baseUrlInput.placeholder = isOpenAi
      ? "https://api.openai.com/v1"
      : isQwen
        ? "留空默认 https://dashscope.aliyuncs.com（国际版填 dashscope-intl）"
        : "留空默认 https://generativelanguage.googleapis.com";
  }
  if (modelInput) {
    modelInput.placeholder = isOpenAi
      ? "tts-1"
      : isQwen
        ? "qwen3-tts-instruct-flash / qwen3-tts-vd-2026-01-26"
        : "gemini-3.8-flash-tts";
  }
  if (voiceInput) {
    voiceInput.placeholder = isOpenAi
      ? "nova / shimmer / alloy"
      : isQwen
        ? "Cherry / Chelsie / qwen3-tts-vd-..."
        : "Leda / Aoede / Achernar / voice_...";
  }
  if (studioWrap) studioWrap.style.display = isOpenAi ? "none" : "";
  if (geminiPresets) geminiPresets.style.display = provider === "gemini-tts" ? "" : "none";
  if (qwenPresets) qwenPresets.style.display = isQwen ? "" : "none";
  if (previewWrap) previewWrap.style.display = isQwen ? "" : "none";
  if (activeBadge) {
    activeBadge.textContent = isQwen ? "Qwen3-TTS · 百炼" : isOpenAi ? "OpenAI TTS" : "Gemini 3.8 TTS";
  }
  if (studioPill) {
    studioPill.textContent = isQwen ? "Qwen3-TTS 中文捏声/复刻" : isOpenAi ? "OpenAI 模式" : "Gemini 3.8 捏声/微调";
  }
  if (studioHeading) {
    studioHeading.textContent = isQwen
      ? "Qwen3-TTS 专属声线工坊（中文捏声 VoiceDesign / 云端音频复刻）"
      : "Gemini 3.8 专属声线工坊（文字捏声 Voice Design / 微调 Remix）";
  }
  updatePwaStudioModeUi();
}

function updatePwaStudioModeUi() {
  const provider = String($("pwaTtsProvider")?.value || "gemini-tts");
  const mode = String($("pwaStudioMode")?.value || "design");
  const wrap = $("pwaStudioBaseVoiceWrap");
  const designFields = $("pwaStudioDesignFields");
  const cloneHint = $("pwaStudioCloneHint");
  const previewWrap = $("pwaStudioPreviewTextWrap");
  const promptEl = $("pwaStudioPrompt");
  if (wrap) wrap.style.display = mode === "remix" ? "" : "none";
  if (designFields) designFields.style.display = mode === "clone" ? "none" : "";
  if (cloneHint) cloneHint.style.display = mode === "clone" ? "" : "none";
  if (previewWrap) previewWrap.style.display = provider === "qwen-tts" && mode === "design" ? "" : "none";
  if (mode === "remix" && $("pwaStudioBaseVoice") && !$("pwaStudioBaseVoice").value.trim()) {
    $("pwaStudioBaseVoice").value = $("pwaTtsVoiceId")?.value.trim() || "Leda";
  }
  if (promptEl && mode === "remix" && promptEl.value.startsWith("A sweet, slightly playful")) {
    promptEl.value =
      "Keep the same speaker identity, but make the delivery softer, slightly sweeter and warmer with gentle late-night intimacy.";
  }
}

function updatePwaTtsFallbackVisibility() {
  const type = String($("pwaTtsFallbackType")?.value || "none");
  const box = $("pwaTtsFallbackFields");
  if (box) box.style.display = type === "none" ? "none" : "";
  const urlInput = $("pwaTtsFallbackUrl");
  const modelInput = $("pwaTtsFallbackModel");
  const voiceInput = $("pwaTtsFallbackVoice");
  if (type === "openai-tts") {
    if (urlInput) urlInput.placeholder = "https://api.openai.com/v1";
    if (modelInput) modelInput.placeholder = "tts-1";
    if (voiceInput) voiceInput.placeholder = "nova / shimmer / alloy";
  } else if (type === "qwen-tts") {
    if (urlInput) urlInput.placeholder = "留空默认 https://dashscope.aliyuncs.com";
    if (modelInput) modelInput.placeholder = "qwen3-tts-instruct-flash";
    if (voiceInput) voiceInput.placeholder = "Cherry / Chelsie / qwen3-tts-...";
  } else {
    if (urlInput) urlInput.placeholder = "留空默认 https://generativelanguage.googleapis.com";
    if (modelInput) modelInput.placeholder = "gemini-3.8-flash-tts";
    if (voiceInput) voiceInput.placeholder = "Leda / Aoede / Kore";
  }
}

function renderPwaTtsAudioPreview(audioId, result) {
  const audio = $(audioId);
  if (!audio) return;
  if (result?.ok && result.audioBase64) {
    const mime = result.contentType || "audio/mpeg";
    audio.src = `data:${mime};base64,${result.audioBase64}`;
    audio.style.display = "";
    audio.play().catch(() => {});
  } else {
    audio.pause();
    audio.removeAttribute("src");
    audio.style.display = "none";
  }
}

function refreshVoiceSummaries() {
  const host = $("pwaPersonaVoicesList");
  const tts = state.pwaDraft?.tts;
  if (!host || !tts) return;
  const info = state.pwaInfo;
  const source = !info ? "正在读取配置" : info.loadError ? "云端配置读取失败"
    : !info.storageReady ? "未连接 R2" : !info.hasConfigKey ? "缺少 pwaConfigKey"
    : !info.remoteExists ? "云端尚无配置" : "";
  const status = host.querySelector("[data-voice-status]");
  if (!status) return;
  const map = tts.personaVoices || {};
  const count = Object.values(map).filter(v => v.voiceId).length;
  status.textContent = [source || "已读取云端配置", state.pwaDirty ? "当前为未保存草稿" : "",
    !tts.enabled ? "语音未启用" : "", !source || state.pwaDirty ? "专属音色 " + count + " 个" : ""]
    .filter(Boolean).join(" · ");
  const unknown = source && !state.pwaDirty;
  for (const row of host.querySelectorAll("[data-pv-persona]")) {
    const ov = map[row.dataset.pvPersona] || {};
    const badge = row.querySelector("[data-voice-badge]");
    badge.textContent = unknown ? "待确认" : ov.voiceId ? "专属音色" : "全局音色";
    badge.classList.toggle("topic", Boolean(!unknown && ov.voiceId));
    const provider = ov.provider || tts.provider;
    const name = {"qwen-tts":"通义千问","gemini-tts":"Gemini","openai-tts":"OpenAI"}[provider] || provider;
    const summary = row.querySelector("[data-voice-summary]");
    summary.textContent = unknown ? "暂时无法确认线上声线" :
      [name, "模型 " + (ov.model || tts.model || "默认"), "音色 " + (ov.voiceId || tts.voiceId || "默认"),
       ov.baseStyle ? "专属气质" : "", ov.credentialId ? "专属凭证" : ""].filter(Boolean).join(" · ");
    const pin = row.querySelector("[data-voice-pin]");
    pin.hidden = Boolean(unknown || ov.voiceId || ov.model || ov.provider || ov.credentialId || !tts.voiceId || !tts.model);
  }
}

function renderPersonaVoicesEditor() {
  const host = $("pwaPersonaVoicesList");
  const draft = state.pwaDraft;
  if (!host || !draft?.tts) return;
  const personas = state.personas || [];
  if (!personas.length) {
    host.innerHTML = `<div class="muted" style="font-size:11.5px">暂无可配置的人设卡。</div>`;
    return;
  }
  const map = draft.tts.personaVoices || {};
  host.innerHTML = '<div class="muted" data-voice-status></div>' + personas
    .map((p) => {
      const ov = map[p.id] || {};
      return `
        <div class="item-card" data-pv-persona="${esc(p.id)}" style="padding:10px 12px;gap:8px">
          <div class="row between">
            <strong style="font-size:12.5px">${esc(p.displayName)} <span class="muted mono" style="font-size:11px">(${esc(p.id)})</span></strong>
            <div class="row">
              <span class="badge" data-voice-badge></span>
              <button type="button" class="btn-secondary btn-sm" data-voice-pin hidden
                title="将当前全局服务商、模型和音色复制到角色草稿，凭证仍沿用全局">
                ${uiIcon("bookmark")} 固定当前音色
              </button>
            </div>
          </div>
          <div class="muted" data-voice-summary></div>
          <div class="grid3">
            <label class="field">服务商覆盖
              <select data-pv-field="provider">
                <option value="" ${!ov.provider ? "selected" : ""}>沿用全局</option>
                <option value="qwen-tts" ${ov.provider === "qwen-tts" ? "selected" : ""}>Qwen3-TTS（百炼）</option>
                <option value="gemini-tts" ${ov.provider === "gemini-tts" ? "selected" : ""}>Gemini 3.8 TTS</option>
                <option value="openai-tts" ${ov.provider === "openai-tts" ? "selected" : ""}>OpenAI TTS</option>
              </select>
            </label>
            <label class="field">引用凭证（可选）
              <select data-pv-field="credentialId">${buildApiProfileSelectOptionsHtml(ov.credentialId || "", "沿用全局凭证")}</select>
            </label>
            <label class="field">专属音色 ID（voiceId）
              <input data-pv-field="voiceId" value="${esc(ov.voiceId || "")}" placeholder="留空沿用全局（如 Cherry / qwen3-tts-vd-...）" autocomplete="off" spellcheck="false" />
            </label>
          </div>
          <div class="grid2">
            <label class="field">专属模型（可选，定制声线需绑定对应 target_model）
              <input data-pv-field="model" value="${esc(ov.model || "")}" placeholder="留空沿用全局（如 qwen3-tts-vd-2026-01-26）" autocomplete="off" spellcheck="false" />
            </label>
            <label class="field">专属声线气质（baseStyle，可选）
              <input data-pv-field="baseStyle" value="${esc(ov.baseStyle || "")}" placeholder="留空沿用全局气质描述" autocomplete="off" />
            </label>
          </div>
        </div>`;
    })
    .join("");
  enhanceAllNativeSelects(host);
  refreshVoiceSummaries();
}

$("pwaPersonaVoicesList")?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-voice-pin]");
  if (!btn || btn.hidden) return;
  const row = btn.closest("[data-pv-persona]");
  const tts = state.pwaDraft.tts;
  for (const field of ["provider", "model", "voiceId"]) {
    const input = row.querySelector(`[data-pv-field="${field}"]`);
    input.value = tts[field];
    if (field === "provider") syncNativeSelect(input);
  }
  markPwaDirty();
  renderLiveCompanionPreview(false);
  toast("已复制到草稿。保存并加密推送后生效，凭证仍沿用全局。", "ok");
});

function renderPwaTtsTestResult() {
  const holder = $("pwaTtsTestResult");
  if (holder) {
    const result = state.pwaTtsTestResult;
    holder.className = `pwa-test-result ${result ? (result.ok ? "is-ok" : "is-error") : ""}`;
    holder.innerHTML = pwaEndpointResultHtml(result);
  }
  const fbHolder = $("pwaTtsFallbackTestResult");
  if (fbHolder) {
    const fbResult = state.pwaTtsFallbackTestResult;
    fbHolder.className = `pwa-test-result ${fbResult ? (fbResult.ok ? "is-ok" : "is-error") : ""}`;
    fbHolder.innerHTML = pwaEndpointResultHtml(fbResult);
  }
}

function renderPwaSummaryEndpointOptions() {
  const select = $("pwaSummaryEndpointId");
  const draft = state.pwaDraft;
  if (!select || !draft) return;
  const current = String(draft.summaryEndpointId || "").trim();
  const endpoints = [draft.llm.primary, ...(draft.llm.fallbacks || [])].filter(Boolean);
  const options = [
    `<option value="">自动选择（优先首个可用备用模型，否则主模型）</option>`
  ];
  let matchedCurrent = !current;
  for (let i = 0; i < endpoints.length; i += 1) {
    const ep = endpoints[i];
    if (!ep?.id) continue;
    if (ep.id === current) matchedCurrent = true;
    const roleTag = i === 0 ? "主" : `备${i}`;
    const label = ep.name || ep.id;
    const model = ep.model ? ` · ${ep.model}` : "";
    const disabledHint = ep.enabled === false ? "（已禁用）" : "";
    options.push(
      `<option value="${esc(ep.id)}">[${roleTag}] ${esc(label)}${esc(model)}${disabledHint}</option>`
    );
  }
  if (!matchedCurrent && current) {
    options.push(`<option value="${esc(current)}">${esc(current)}（未在当前端点列表中）</option>`);
  }
  select.innerHTML = options.join("");
  select.value = current;
}

function renderPwaConfig() {
  const draft = state.pwaDraft;
  const info = state.pwaInfo;
  if (!draft || !info) return;
  const retry = draft.llm.retryPolicy;

  $("pwaUrl").value = draft.pwaUrl;
  updatePwaQrPreview();
  const prefix = state.status?.s3?.prefix || "cloud-soul";
  $("pwaConfigLocation").textContent = `${prefix}/pwa/runtime-config.enc.json`;

  const badge = $("pwaStatusBadge");
  if (!info.storageReady) {
    badge.textContent = "未配置 S3/R2";
    badge.className = "badge";
  } else if (info.loadError) {
    badge.textContent = "配置读取失败";
    badge.className = "badge danger";
  } else if (!info.hasConfigKey) {
    badge.textContent = info.remoteExists ? "等待本地密钥" : "等待本地密钥";
    badge.className = "badge core";
  } else if (info.remoteExists) {
    badge.textContent = "已加密同步";
    badge.className = "badge ok";
  } else {
    badge.textContent = "尚未保存配置";
    badge.className = "badge core";
  }
  let warning = info.loadError || "";
  if (!warning && info.storageReady && info.remoteExists && !info.hasConfigKey) {
    warning = "检测到云端已保存的加密配置。请粘贴原来的 Worker pwaConfigKey 并保存到本机，再刷新读取；否则无法解密已有配置。";
  }
  const warnBox = $("pwaLoadError");
  warnBox.style.display = warning ? "" : "none";
  warnBox.textContent = warning;

  const keyState = $("pwaConfigKeyState");
  keyState.textContent = info.hasConfigKey
    ? `本地 pwaConfigKey 已保存：${info.configKeyHint || "••••"}。状态接口只返回掩码，不会回传原始密钥。`
    : "尚未保存本地 pwaConfigKey。首次使用可点击“生成随机密钥并保存”，或粘贴已有 Worker Secret。";
  const keyInput = $("pwaConfigKeyInput");
  keyInput.placeholder = info.hasConfigKey
    ? "留空不会覆盖当前密钥；输入新值则会替换本地 pwaConfigKey"
    : "粘贴 Worker 的 PWA_CONFIG_KEY，或生成新的随机密钥";

  $("pwaAuthEnabled").checked = draft.auth.enabled;
  updatePwaPasswordUi();
  $("pwaPrimaryEndpoint").innerHTML = pwaEndpointHtml(draft.llm.primary, "primary", 0);
  const fallbackList = $("pwaFallbackList");
  fallbackList.innerHTML = draft.llm.fallbacks.length > 0
    ? draft.llm.fallbacks.map((endpoint, index) => pwaEndpointHtml(endpoint, "fallback", index)).join("")
    : `<div class="pwa-approval-empty">尚未添加备用模型。主模型不可用或返回可重试错误时，将没有 Fallback 可切换。</div>`;
  enhanceAllNativeSelects($("pwaPrimaryEndpoint"));
  enhanceAllNativeSelects(fallbackList);

  $("pwaRequestTimeoutMs").value = String(retry.requestTimeoutMs);
  $("pwaRetryCount").value = String(retry.retryCount);
  $("pwaRetryDelayMs").value = String(retry.retryDelayMs);
  $("pwaRetryBackoff").value = String(retry.backoffMultiplier);
  $("pwaCooldownMs").value = String(retry.cooldownMs);
  $("pwaRetryStatuses").value = (retry.retryStatusCodes || []).join(", ");
  $("pwaAllowModelSwitch").checked = Boolean(draft.llm.allowClientModelSwitch);
  renderPwaSummaryEndpointOptions();
  renderPwaVoiceEndpointOptions();
  const policyEndpoints = [draft.llm.primary, ...draft.llm.fallbacks]
    .filter((ep) => typeof ep?.id === "string" && ep.id.trim().length > 0);
  const target = draft.webPush.activePersonaId;
  const controls = $("policyControls");
  controls.innerHTML = `<label>旧版单人推送目标（多角色订阅按设备选择）<select id="pushTarget">
    <option value="">最近绑定的人设</option>
    ${target && !state.personas.some((p) => p.id === target) ? `<option selected value="${esc(target)}">目标不可用，暂停发送</option>` : ""}
    ${state.personas.map((p) => `<option value="${esc(p.id)}" ${p.id === target ? "selected" : ""}>${esc(p.displayName)}</option>`).join("")}
    </select></label>` + policyFields(draft.backgroundPolicy, policyEndpoints, draft.webPush.privacyMode);
  controls.onchange = markPwaDirty;
  $("pwaAllowAutoMemory").checked = Boolean(draft.features.allowAutoMemoryCard);
  $("pwaAllowImageUpload").checked = Boolean(draft.features.allowImageUpload);
  $("pwaAllowHandoffWrite").checked = Boolean(draft.features.allowHandoffWrite);

  if (draft.tts && $("pwaTtsEnabled")) {
    const t = draft.tts;
    const fb = t.fallback;
    $("pwaTtsEnabled").checked = Boolean(t.enabled);
    $("pwaTtsAutoPlay").checked = Boolean(t.autoPlay);
    $("pwaTtsProvider").value = t.provider || "gemini-tts";
    syncNativeSelect($("pwaTtsProvider"));
    $("pwaTtsEmotionMode").value = t.emotionMode || "local";
    syncNativeSelect($("pwaTtsEmotionMode"));
    $("pwaTtsBaseUrl").value = t.baseUrl || "";
    $("pwaTtsApiKey").value = t.apiKey || "";
    if ($("pwaTtsCredentialId")) {
      $("pwaTtsCredentialId").innerHTML = buildApiProfileSelectOptionsHtml(
        t.credentialId || "",
        "手动填写下方 URL 与 Key"
      );
      $("pwaTtsCredentialId").value = t.credentialId || "";
      syncNativeSelect($("pwaTtsCredentialId"));
    }
    const linkedTtsProf = getApiProfileById(t.credentialId);
    $("pwaTtsApiKey").placeholder = linkedTtsProf
      ? `已引用「${linkedTtsProf.name}」的加密 Key（留空即复用）`
      : t.hasStoredKey
        ? "留空将保留已保存的 API Key"
        : "粘贴 DashScope / Gemini / OpenAI API Key";
    const keyHint = $("pwaTtsKeyHint");
    if (keyHint) {
      keyHint.className = `pwa-key-hint ${linkedTtsProf || t.hasStoredKey ? "has-key" : ""}`;
      keyHint.textContent = linkedTtsProf
        ? `已绑定凭证「${linkedTtsProf.name}」${linkedTtsProf.apiKeyHint || "••••"}（切服务商免重填）`
        : t.hasStoredKey
          ? `已保存语音 API Key：${t.apiKeyHint || "••••"}（建议在「API 总览」入库以防切域名丢失）`
          : "未保存语音 API Key";
    }
    $("pwaTtsModel").value =
      t.model ||
      (t.provider === "openai-tts"
        ? "tts-1"
        : t.provider === "qwen-tts"
          ? "qwen3-tts-instruct-flash"
          : "gemini-3.8-flash-tts");
    $("pwaTtsVoiceId").value =
      t.voiceId || (t.provider === "openai-tts" ? "nova" : t.provider === "qwen-tts" ? "Cherry" : "Leda");
    $("pwaTtsBaseStyle").value = t.baseStyle || "";
    $("pwaTtsFallbackType").value = fb.type || "none";
    syncNativeSelect($("pwaTtsFallbackType"));
    if ($("pwaTtsFallbackCredentialId")) {
      $("pwaTtsFallbackCredentialId").innerHTML = buildApiProfileSelectOptionsHtml(
        fb.credentialId || "",
        "手动填写下方 URL 与 Key"
      );
      $("pwaTtsFallbackCredentialId").value = fb.credentialId || "";
      syncNativeSelect($("pwaTtsFallbackCredentialId"));
    }
    const linkedFbProf = getApiProfileById(fb.credentialId);
    $("pwaTtsFallbackUrl").value = fb.baseUrl || "";
    $("pwaTtsFallbackKey").value = fb.apiKey || "";
    $("pwaTtsFallbackKey").placeholder = linkedFbProf
      ? `已引用「${linkedFbProf.name}」的加密 Key（留空即复用）`
      : fb.hasStoredKey
        ? "留空将保留已保存的备用 API Key"
        : "粘贴备用服务 API Key";
    const fbHint = $("pwaTtsFallbackKeyHint");
    if (fbHint) {
      fbHint.className = `pwa-key-hint ${linkedFbProf || fb.hasStoredKey ? "has-key" : ""}`;
      fbHint.textContent = linkedFbProf
        ? `已绑定凭证「${linkedFbProf.name}」${linkedFbProf.apiKeyHint || "••••"}`
        : fb.hasStoredKey
          ? `已保存备用 Key：${fb.apiKeyHint || "••••"}`
          : "未保存备用 API Key";
    }
    $("pwaTtsFallbackModel").value = fb.model || "tts-1";
    $("pwaTtsFallbackVoice").value = fb.voiceId || "nova";
    updatePwaTtsProviderUi();
    updatePwaStudioModeUi();
    updatePwaTtsFallbackVisibility();
    renderPwaTtsTestResult();
    renderPersonaVoicesEditor();
    renderBehaviorScope();
  }
  if (draft.stt && $("pwaSttEnabled")) {
    $("pwaSttEnabled").checked = draft.stt.enabled !== false;
  }
  syncExpressionControlsFromDraft();
  renderLiveCompanionPreview(false);

  const canSave = Boolean(info.storageReady && info.hasConfigKey && !info.loadError);
  $("btnSavePwaConfig").disabled = !canSave;
  if ($("btnSaveVoiceConfig")) {
    $("btnSaveVoiceConfig").disabled = !canSave;
    $("btnSaveVoiceConfig").title = canSave ? "" : "需要先配置 S3/R2 与本地 pwaConfigKey";
  }
  $("btnPwaForceLogout").disabled = !canSave || !info.remoteExists;
  $("btnSavePwaConfig").title = canSave ? "" : "需要先配置 S3/R2 与本地 pwaConfigKey，并确保现有配置可解密";
  updatePwaDirtyIndicator();

  const meta = $("pwaUpdatedMeta");
  const published = state.pwaPublic;
  if (info.remoteExists && published?.updatedAt && info.hasConfigKey && !info.loadError) {
    const when = formatLocalDateTime(published.updatedAt) || published.updatedAt;
    meta.textContent = `最近更新：${when} · 设备 ${published.updatedByDevice || "-"} · authVersion ${published.auth?.authVersion ?? draft.auth.authVersion}`;
  } else if (info.remoteExists && info.loadError) {
    meta.textContent = "云端已存在配置，但当前本地密钥无法解密，暂时无法显示更新时间";
  } else if (info.remoteExists && !info.hasConfigKey) {
    meta.textContent = "云端已存在配置，保存正确的本地 pwaConfigKey 后即可读取";
  } else {
    meta.textContent = "尚未写入 R2 加密运行时配置";
  }
  if ($("btnSaveApiConfig")) {
    $("btnSaveApiConfig").disabled = !canSave;
    $("btnSaveApiConfig").title = canSave ? "" : "需要先配置 S3/R2 与本地 pwaConfigKey";
  }
  renderPwaLocalDevSync();
  renderPwaHealth();
  renderPwaOnboarding();
  if (typeof renderApiOverview === "function") renderApiOverview();
  renderConsoleOverview();
  renderSpatialStepper();
  loadDesktopPushSubscribers({ silent: true }).catch(() => {});
}

function getPwaWranglerCommand() {
  const project = state.pwaInfo?.localPwaProject;
  if (project?.detected && project.dir) {
    const escapedDir = String(project.dir).replace(/"/g, '`"');
    return `Set-Location "${escapedDir}"; npx wrangler secret put PWA_CONFIG_KEY`;
  }
  return 'Set-Location "<你的 pwa 目录>"; npx wrangler secret put PWA_CONFIG_KEY';
}

function renderPwaLocalDevSync() {
  const project = state.pwaInfo?.localPwaProject;
  const detected = Boolean(project?.detected);
  const command = $("pwaWranglerCommand");
  if (command) command.textContent = getPwaWranglerCommand();
  const row = $("pwaLocalDevSync");
  if (row) row.hidden = !detected;
  const status = $("pwaLocalSyncStatus");
  if (status) status.hidden = !detected || project?.matchesS3 !== true;
  const mismatch = $("pwaWranglerMismatch");
  if (mismatch) {
    mismatch.hidden = !detected || project?.matchesS3 !== false;
    if (detected && project?.matchesS3 === false) {
      const details = [];
      if (project.wranglerBucket !== undefined) details.push(`wrangler 桶：${project.wranglerBucket}`);
      if (project.wranglerPrefix !== undefined) details.push(`wrangler 前缀：${project.wranglerPrefix}`);
      mismatch.title = details.join(" · ") || "wrangler.jsonc 与当前 S3 配置不一致";
    } else {
      mismatch.title = "";
    }
  }
  const devVarsButton = $("btnSyncPwaDevVars");
  if (devVarsButton && detected) {
    devVarsButton.title = project?.devVarsExists
      ? "更新 .dev.vars 中的 PWA_CONFIG_KEY，保留其他行与注释"
      : "创建 .dev.vars（如存在 .dev.vars.example 会先以其为模板）";
  }
}

function renderPwaHealth() {
  const holder = $("pwaHealthResult");
  if (!holder) return;
  const result = state.pwaHealth;
  if (!result) {
    holder.hidden = true;
    holder.innerHTML = "";
    return;
  }
  holder.hidden = false;
  const reachable = typeof result.httpStatus === "number";
  const fieldsAvailable = reachable && (result.httpStatus === 200 || result.ok === true);
  const pills = [];
  if (result.ok) {
    pills.push({ cls: "is-ok", text: `Worker 连通 · ${Number(result.latencyMs) || 0} ms` });
  } else if (reachable) {
    pills.push({
      cls: "is-error",
      text: `Worker 响应异常 · HTTP ${result.httpStatus} · ${Number(result.latencyMs) || 0} ms`
    });
  } else {
    pills.push({ cls: "is-error", text: "Worker 未连通" });
  }

  if (!fieldsAvailable) {
    pills.push({ cls: "is-neutral", text: "R2 绑定状态：未知" });
    pills.push({ cls: "is-neutral", text: "配置来源：未知" });
    pills.push({ cls: "is-neutral", text: "密码门锁：未知" });
    pills.push({ cls: "is-neutral", text: "LLM 线路：未知" });
  } else {
    pills.push(
      result.r2Bound
        ? { cls: "is-ok", text: "R2 已绑定" }
        : { cls: "is-warn", text: "R2 未绑定" }
    );
    if (result.configSource === "r2") {
      pills.push({ cls: "is-ok", text: "配置来源：R2 加密热更新" });
    } else if (result.configSource === "env") {
      pills.push({ cls: "is-warn", text: "配置来源：环境变量兜底" });
    } else {
      pills.push({ cls: "is-warn", text: "配置来源：未知" });
    }
    pills.push(
      result.authEnabled
        ? { cls: "is-ok", text: "密码门锁：已启用" }
        : { cls: "is-warn", text: "密码门锁：未启用" }
    );
    pills.push(
      result.llmConfigured
        ? { cls: "is-ok", text: `LLM 线路就绪 · ${Number(result.endpointCount) || 0} 条` }
        : { cls: "is-warn", text: "LLM 线路未就绪" }
    );
  }

  const serviceMeta = result.service
    ? `${esc(result.service)}${result.version ? ` · v${esc(result.version)}` : ""}`
    : "";
  const hints = [];
  if (result.error) {
    hints.push(`<div class="pwa-health-hint is-error">${esc(result.error)}</div>`);
  }
  if (result.configError) {
    hints.push(
      `<div class="pwa-health-hint is-warn">配置热更新异常：${esc(result.configError)}<br>` +
      `排查：检查 Worker Secret <code>PWA_CONFIG_KEY</code> 是否与本机一致，并确认 R2 中已保存加密配置。</div>`
    );
  } else if (fieldsAvailable && result.configSource === "env") {
    hints.push(
      `<div class="pwa-health-hint is-warn">当前由环境变量兜底；保存并加密推送运行时配置后，会切换到 R2 加密热更新。</div>`
    );
  }
  holder.innerHTML = `
    <div class="pwa-health-head">
      <div class="row">
        <span class="badge ${result.ok ? "ok" : "danger"}">${result.ok ? "Worker 健康" : "体检未通过"}</span>
        ${serviceMeta ? `<span class="mono">${serviceMeta}</span>` : ""}
      </div>
      <span class="mono pwa-health-url" title="${esc(result.checkedUrl || "")}">${esc(result.checkedUrl || "未发出请求")}</span>
    </div>
    <div class="pwa-health-pills">
      ${pills.map((pill) => `<span class="pwa-health-pill ${pill.cls}">${esc(pill.text)}</span>`).join("")}
    </div>
    ${hints.join("")}`;
}

function pwaCurrentUrl() {
  return String(state.pwaDraft?.pwaUrl ?? state.pwaPublic?.pwaUrl ?? "").trim();
}

function pwaHasConfiguredLlm() {
  if (!state.pwaDraft) return false;
  return [state.pwaDraft.llm.primary, ...state.pwaDraft.llm.fallbacks].some((endpoint) =>
    Boolean(
      endpoint &&
      endpoint.enabled !== false &&
      String(endpoint.baseUrl || "").trim() &&
      String(endpoint.model || "").trim()
    )
  );
}

function pwaOnboardingActionHtml(action, stepId) {
  const className = "btn-secondary btn-sm pwa-onboarding-action" + (action.href ? " pwa-deploy-link" : "");
  if (action.href) {
    return `<a class="${className}" href="${esc(action.href)}" target="_blank" rel="noopener noreferrer">${esc(action.label)}</a>`;
  }
  return `<button type="button" class="${className}" data-onboarding-action="${esc(action.action)}" data-onboarding-step="${stepId}">${esc(action.label)}</button>`;
}

function getPwaOnboardingSteps() {
  const info = state.pwaInfo;
  const health = state.pwaHealth;
  const pwaUrl = pwaCurrentUrl();
  const validUrl = isPwaHttpUrl(pwaUrl);
  const hasLocalKey = Boolean(info?.hasConfigKey);
  const remoteExists = Boolean(info?.remoteExists);
  const healthReady = Boolean(
    health?.ok && health?.r2Bound && health?.configSource === "r2"
  );
  const hasConfiguredLlm = pwaHasConfiguredLlm();
  const storageReady = Boolean(info?.storageReady);
  const personaReady = state.personas.length > 0;
  const deployReady = hasLocalKey && validUrl && (healthReady || remoteExists);
  const savedReady = remoteExists && hasConfiguredLlm && validUrl;

  let deployDescription = "先生成本地配置密钥，再把同名 PWA_CONFIG_KEY 写入 Cloudflare Worker Secret。";
  if (hasLocalKey && !validUrl) {
    deployDescription = "填写已部署的 Worker 访问地址（https://…），并运行线上体检确认 R2 绑定与热配置来源。";
  } else if (hasLocalKey && validUrl && !(healthReady || remoteExists)) {
    deployDescription = "点击一键部署，把本地密钥写入 Worker Secret，再运行线上体检确认 R2 已绑定。";
  } else if (deployReady) {
    deployDescription = healthReady
      ? "线上体检确认 Worker 已连通、R2 已绑定，且正在读取 R2 加密热配置。"
      : "本地已保存密钥并检测到云端加密配置，可随时运行线上体检复核。";
  }

  let savedDescription = "配置至少一条 LLM 线路，保存并加密推送后，用手机扫描二维码即可安装。";
  if (!hasConfiguredLlm) {
    savedDescription = "接入至少一条 LLM 线路（可直接点击主模型卡片顶部的服务商预设）。";
  } else if (!remoteExists) {
    savedDescription = "LLM 线路已填好；点击「保存并加密推送」把热配置上传到 R2。";
  } else if (!validUrl) {
    savedDescription = "填写有效的 PWA 访问地址后，用手机扫描二维码。";
  } else if (savedReady) {
    savedDescription = "加密配置已推送，手机扫描二维码即可添加到主屏幕。";
  }

  const step4Actions = [];
  if (!validUrl) step4Actions.push({ label: "填写访问地址", action: "focus-url" });
  if (!hasConfiguredLlm) step4Actions.push({ label: "配置 LLM", action: "focus-llm" });
  step4Actions.push({ label: "查看二维码", action: "focus-qr" });
  if (hasConfiguredLlm && validUrl && !remoteExists) {
    step4Actions.push({ label: "去保存并推送", action: "focus-save" });
  }

  return [
    {
      id: 1,
      title: "绑定 R2 云端存储",
      description: storageReady
        ? "云端存储已配置，可测试连通性并同步现有本地资料。"
        : "在「云端」填入 S3/R2 端点、Bucket 与访问密钥，保存并测试连通性。",
      done: storageReady,
      actions: [{ label: storageReady ? "查看云端设置" : "前往云端设置", action: "go-cloud" }]
    },
    {
      id: 2,
      title: "准备人设与素材",
      description: personaReady
        ? `已有人设 ${state.personas.length} 个，可继续整理记忆与素材。`
        : "先创建至少一个人设，再添加记忆与素材。",
      done: personaReady,
      actions: [{ label: personaReady ? "管理人设" : "前往人设", action: "go-personas" }]
    },
    {
      id: 3,
      title: "部署 PWA 并绑定密钥",
      description: deployDescription,
      done: deployReady,
      actions: [
        { label: "一键部署到 Cloudflare", href: PWA_DEPLOY_URL },
        { label: hasLocalKey ? "复制密钥" : "生成密钥", action: "key-copy-generate" },
        { label: "线上体检", action: "health-check" }
      ]
    },
    {
      id: 4,
      title: "保存热配置并扫码装手机",
      description: savedDescription,
      done: savedReady,
      actions: step4Actions
    }
  ];
}

function renderPwaOnboarding() {
  const card = $("pwaOnboardingCard");
  if (!card) return;
  const steps = getPwaOnboardingSteps();
  const doneCount = steps.filter((step) => step.done).length;
  const allReady = doneCount === steps.length;
  const expanded = !allReady || state.pwaOnboardingExpanded === true;

  if (allReady && !expanded) {
    card.classList.add("is-ready-collapsed");
    card.innerHTML = `
      <button type="button" id="btnTogglePwaOnboarding" class="pwa-onboarding-ready" aria-expanded="false">
        <span class="pwa-onboarding-ready-check" aria-hidden="true">✓</span>
        <span>4/4 步骤已就绪 · 展开查看指引</span>
        <span class="pwa-onboarding-chevron" aria-hidden="true">▾</span>
      </button>`;
    return;
  }

  card.classList.remove("is-ready-collapsed");
  const nextStep = steps.find((step) => !step.done)?.id ?? null;
  card.innerHTML = `
    <div class="pwa-onboarding-head">
      <div>
        <strong>上手引导</strong>
        <div class="muted">${allReady ? "全部步骤已完成，可收起指引专注当前工作。" : "按顺序完成以下步骤，当前下一步已高亮。"}</div>
      </div>
      <div class="row">
        <span class="badge ${allReady ? "ok" : "topic"}">${doneCount}/4 已完成</span>
        ${allReady ? `<button type="button" id="btnTogglePwaOnboarding" class="btn-ghost btn-sm" aria-expanded="true">收起指引</button>` : ""}
      </div>
    </div>
    <ol class="pwa-stepper">
      ${steps.map((step) => {
        const isCurrent = step.id === nextStep;
        return `
          <li class="pwa-step${step.done ? " is-done" : ""}${isCurrent ? " is-current" : ""}" data-step="${step.id}">
            <div class="pwa-step-marker" aria-hidden="true">${step.done ? "✓" : step.id}</div>
            <div class="pwa-step-body">
              <div class="pwa-step-title-row">
                <strong>${step.id}. ${esc(step.title)}</strong>
                ${step.done
                  ? `<span class="badge ok">已完成</span>`
                  : isCurrent
                    ? `<span class="badge topic">下一步</span>`
                    : `<span class="badge">待完成</span>`}
              </div>
              <div class="pwa-step-desc muted">${esc(step.description)}</div>
              <div class="pwa-step-actions">
                ${step.actions.map((action) => pwaOnboardingActionHtml(action, step.id)).join("")}
              </div>
            </div>
          </li>`;
      }).join("")}
    </ol>`;
}

function focusPwaElement(element, block = "center") {
  if (!element) return;
  try {
    element.scrollIntoView({ behavior: "smooth", block });
  } catch {
    element.scrollIntoView();
  }
  try {
    element.focus({ preventScroll: true });
  } catch {
    element.focus();
  }
}

function handlePwaOnboardingAction(action) {
  if (action === "go-cloud") {
    switchTab("cloud");
    const cloudCard = document.querySelector("#tab-cloud .card");
    if (cloudCard) cloudCard.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }
  if (action === "go-personas") {
    switchTab("personas");
    return;
  }
  if (action === "key-copy-generate") {
    if (state.pwaInfo?.hasConfigKey) {
      $("btnCopyPwaKey").click();
    } else {
      savePwaLocalKey(true).catch(() => {});
    }
    return;
  }
  if (action === "health-check") {
    checkPwaHealthFromUi();
    return;
  }
  if (action === "focus-url") {
    focusPwaElement($("pwaUrl"));
    return;
  }
  if (action === "focus-llm") {
    const card = document.querySelector("#pwaPrimaryEndpoint .pwa-endpoint");
    if (!card) return;
    try {
      card.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {
      card.scrollIntoView();
    }
    const input = card.querySelector('[data-field="baseUrl"]') || card.querySelector('[data-field="apiKey"]');
    if (input instanceof HTMLElement) input.focus({ preventScroll: true });
    return;
  }
  if (action === "focus-qr") {
    focusPwaElement($("pwaQrBox"));
    return;
  }
  if (action === "focus-save") {
    focusPwaElement($("btnSavePwaConfig"));
  }
}

async function checkPwaHealthFromUi() {
  if (state.pwaHealthLoading) return;
  const typedUrl = String($("pwaUrl")?.value || "").trim();
  if (!typedUrl && !state.pwaPublic?.pwaUrl) {
    toast("请先填写 PWA 访问地址，再运行线上体检", "warn");
    $("pwaUrl")?.focus();
    return;
  }
  state.pwaHealthLoading = true;
  const button = $("btnCheckPwaHealth");
  await withPwaButtonBusy(button, "体检中…", async () => {
    try {
      const data = await api("/api/pwa/health-check", {
        method: "POST",
        body: JSON.stringify(typedUrl ? { pwaUrl: typedUrl } : {})
      });
      state.pwaHealth = data.result || null;
      renderPwaHealth();
      renderPwaOnboarding();
      if (state.pwaHealth?.ok) {
        toast("线上体检完成，请查看 Worker / R2 / 配置来源状态", "ok");
      } else {
        toast("线上体检完成：发现异常，请查看诊断结果", "warn");
      }
    } catch (err) {
      const message = err?.message || String(err);
      state.pwaHealth = {
        ok: false,
        httpStatus: null,
        latencyMs: 0,
        checkedUrl: "",
        service: "",
        version: "",
        r2Bound: false,
        configSource: "unknown",
        configError: null,
        authEnabled: false,
        llmConfigured: false,
        endpointCount: 0,
        error: message
      };
      renderPwaHealth();
      renderPwaOnboarding();
      toast("线上体检失败：" + message, "err");
    } finally {
      state.pwaHealthLoading = false;
    }
  });
}

async function loadPwaConfig({ force = false } = {}) {
  try {
    const data = await api("/api/pwa/config");
    applyPwaConfigResponse(data);
    if (force || !state.pwaDirty || !state.pwaDraft) {
      setPwaDraftFromPublic(data.config);
    }
    renderPwaConfig();
  } catch (err) {
    state.pwaInfo = { ...state.pwaInfo, loadError: err.message || "读取失败" };
    refreshVoiceSummaries();
    const badge = $("pwaStatusBadge");
    if (badge) {
      badge.textContent = "读取失败";
      badge.className = "badge danger";
    }
    const warnBox = $("pwaLoadError");
    if (warnBox) {
      warnBox.style.display = "";
      warnBox.textContent = `读取 PWA 配置失败：${err.message}`;
    }
    throw err;
  }
}

function pwaRandomConfigKey() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function withPwaButtonBusy(button, busyText, task) {
  if (!button) return task();
  const original = button.textContent;
  button.disabled = true;
  button.textContent = busyText;
  try {
    return await task();
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

async function savePwaLocalKey(generate) {
  const input = $("pwaConfigKeyInput");
  let key = generate ? pwaRandomConfigKey() : input.value.trim();
  if (!generate && !key) {
    toast("请先输入 pwaConfigKey", "warn");
    return;
  }
  if (generate && state.pwaInfo?.remoteExists) {
    const replace = await confirmModal({
      title: "生成新的本地 PWA 密钥",
      message: "云端已存在加密运行时配置。生成并保存新的 pwaConfigKey 不会自动重新加密云端对象，旧配置将无法读取。\n\n如果只是想恢复读取，请粘贴原来的 Worker 密钥，而不是生成新密钥。仍要替换本地密钥吗？",
      confirmLabel: "仍要替换本地密钥",
      danger: true
    });
    if (!replace) return;
  }
  if (state.pwaDirty) {
    const discard = await confirmModal({
      title: "保存密钥并重新载入配置",
      message: "保存本地 pwaConfigKey 后会重新读取云端配置，当前尚未保存的 PWA 表单更改将丢失。",
      confirmLabel: "继续并重新载入"
    });
    if (!discard) return;
  }
  const button = generate ? $("btnGeneratePwaKey") : $("btnSavePwaKey");
  await withPwaButtonBusy(button, generate ? "生成中…" : "保存中…", async () => {
    try {
      const data = await api("/api/pwa/config-key", {
        method: "POST",
        body: JSON.stringify({ configKey: key })
      });
      if (!key) key = data.configKey || "";
      await loadPwaConfig({ force: true });
      input.value = key;
      input.type = "text";
      if (state.pwaInfo?.loadError) {
        toast("本地密钥已保存，但云端配置无法解密：" + state.pwaInfo.loadError, "err");
      } else {
        toast("本地 pwaConfigKey 已保存，可复制 Wrangler 命令配置同名 Worker Secret", "ok");
      }
    } catch (err) {
      toast("保存本地密钥失败：" + err.message, "err");
    }
  });
  renderPwaConfig();
}

async function savePwaConfigFromForm() {
  if (!state.pwaDraft) return;
  const draft = state.pwaDraft;
  const newPassword = $("pwaNewPassword").value;
  const confirmPassword = $("pwaConfirmPassword").value;
  if (newPassword.trim() && newPassword.trim() !== confirmPassword.trim()) {
    toast("两次输入的新密码不一致", "warn");
    return;
  }
  capturePwaForm();
  const endpointPayload = (endpoint) => ({
    id: endpoint.id,
    name: endpoint.name.trim(),
    baseUrl: endpoint.baseUrl.trim(),
    apiKey: endpoint.apiKey.trim(),
    model: endpoint.model.trim(),
    enabled: Boolean(endpoint.enabled),
    credentialId: endpoint.credentialId ? String(endpoint.credentialId).trim() : null,
    keepExistingKey: Boolean(endpoint.hasStoredKey)
  });
  const profilePayload = (profile) => ({
    id: profile.id,
    name: profile.name.trim(),
    kind: profile.kind,
    baseUrl: profile.baseUrl.trim(),
    ...(profile.apiKey.trim() ? { apiKey: profile.apiKey.trim() } : {}),
    keepExistingKey: Boolean(profile.hasStoredKey),
    cachedModels: Array.isArray(profile.cachedModels) ? profile.cachedModels : [],
    modelsFetchedAt: profile.modelsFetchedAt || null
  });
  const payload = {
    expectedUpdatedAt: draft.expectedUpdatedAt,
    backgroundPolicy: draft.backgroundPolicy,
    pwaUrl: draft.pwaUrl.trim(),
    summaryEndpointId: String(draft.summaryEndpointId || "").trim() || null,
    apiProfiles: Array.isArray(draft.apiProfiles) ? draft.apiProfiles.map(profilePayload) : [],
    auth: { enabled: Boolean(draft.auth.enabled) },
    llm: {
      primary: endpointPayload(draft.llm.primary),
      fallbacks: draft.llm.fallbacks.map(endpointPayload),
      retryPolicy: { ...draft.llm.retryPolicy, retryStatusCodes: [...draft.llm.retryPolicy.retryStatusCodes] },
      allowClientModelSwitch: Boolean(draft.llm.allowClientModelSwitch)
    },
    features: {
      allowAutoMemoryCard: Boolean(draft.features.allowAutoMemoryCard),
      allowImageUpload: Boolean(draft.features.allowImageUpload),
      allowHandoffWrite: Boolean(draft.features.allowHandoffWrite)
    },
    ...(draft.tts
      ? {
          tts: {
            enabled: Boolean(draft.tts.enabled),
            autoPlay: Boolean(draft.tts.autoPlay),
            provider: draft.tts.provider,
            baseUrl: draft.tts.baseUrl.trim(),
            ...(draft.tts.apiKey.trim() ? { apiKey: draft.tts.apiKey.trim() } : {}),
            credentialId: draft.tts.credentialId ? String(draft.tts.credentialId).trim() : null,
            keepExistingKey: Boolean(draft.tts.hasStoredKey),
            model:
              draft.tts.model.trim() ||
              (draft.tts.provider === "openai-tts"
                ? "tts-1"
                : draft.tts.provider === "qwen-tts"
                  ? "qwen3-tts-instruct-flash"
                  : "gemini-3.8-flash-tts"),
            voiceId:
              draft.tts.voiceId.trim() ||
              (draft.tts.provider === "openai-tts"
                ? "nova"
                : draft.tts.provider === "qwen-tts"
                  ? "Cherry"
                  : "Leda"),
            baseStyle: draft.tts.baseStyle.trim(),
            emotionMode: draft.tts.emotionMode || "local",
            personaVoices: Object.fromEntries(
              Object.entries(draft.tts.personaVoices || {}).map(([pid, ov]) => [
                pid,
                {
                  ...(ov.provider ? { provider: ov.provider } : { provider: null }),
                  ...(ov.credentialId ? { credentialId: ov.credentialId } : { credentialId: null }),
                  ...(ov.model ? { model: ov.model } : { model: null }),
                  ...(ov.voiceId ? { voiceId: ov.voiceId } : { voiceId: null }),
                  ...(ov.baseStyle ? { baseStyle: ov.baseStyle } : { baseStyle: null })
                }
              ])
            ),
            fallback: {
              type: draft.tts.fallback.type,
              baseUrl: draft.tts.fallback.baseUrl.trim(),
              ...(draft.tts.fallback.apiKey.trim()
                ? { apiKey: draft.tts.fallback.apiKey.trim() }
                : {}),
              credentialId: draft.tts.fallback.credentialId
                ? String(draft.tts.fallback.credentialId).trim()
                : null,
              keepExistingKey: Boolean(draft.tts.fallback.hasStoredKey),
              voiceId: draft.tts.fallback.voiceId.trim() || "nova",
              model: draft.tts.fallback.model.trim() || "tts-1"
            }
          }
        }
      : {}),
    ...(draft.stt
      ? {
          stt: {
            enabled: Boolean(draft.stt.enabled),
            endpointId: draft.stt.endpointId.trim() || null
          }
        }
      : {}),
    ...(draft.expression
      ? {
          expression: {
            personas: draft.expression.personas || {},
            stickerProbability: Math.max(0, Math.min(100, Math.round(Number(draft.expression.stickerProbability) || 0))),
            voiceAutoMode: draft.expression.voiceAutoMode || "manual",
            voiceAutoProbability: Math.max(0, Math.min(100, Math.round(Number(draft.expression.voiceAutoProbability) || 0))),
            stageDirectionLevel: draft.expression.stageDirectionLevel || "none",
            replyCadence: draft.expression.replyCadence || "burst",
            replyLength: draft.expression.replyLength || "medium",
            emojiPolicy: draft.expression.emojiPolicy || "minimal",
            autoMemorySensitivity: draft.expression.autoMemorySensitivity || "high",
            proactiveDailyCap: Math.max(0, Math.min(5, Math.round(Number(draft.expression.proactiveDailyCap) || 0))),
            quietHoursStart: draft.expression.quietHoursStart || "23:30",
            quietHoursEnd: draft.expression.quietHoursEnd || "08:30"
          }
        }
      : {}),
    ...(draft.webPush
      ? {
          webPush: {
            privacyMode: draft.webPush.privacyMode,
            enabled: Boolean(draft.webPush.enabled),
            subject: draft.webPush.subject || "mailto:cloudsoul@localhost",
            cooldownMinutes: Math.max(30, Math.min(1440, Math.round(Number(draft.webPush.cooldownMinutes) || 300))),
            timezoneOffsetMinutes: Math.max(-720, Math.min(840, Math.round(Number(draft.webPush.timezoneOffsetMinutes ?? 480)))),
            activePersonaId: draft.webPush.activePersonaId || ""
          }
        }
      : {})
  };
  if (newPassword.trim()) payload.newPassword = newPassword;
  if (state.pwaClearPassword) payload.clearPassword = true;

  const button =
    state.activeTab === "voice" && $("btnSaveVoiceConfig")
      ? $("btnSaveVoiceConfig")
      : state.activeTab === "api" && $("btnSaveApiConfig")
        ? $("btnSaveApiConfig")
        : $("btnSavePwaConfig");
  await withPwaButtonBusy(button, "加密保存中…", async () => {
    try {
      const data = await api("/api/pwa/config", { method: "POST", body: JSON.stringify(payload) });
      applyPwaConfigResponse(data);
      setPwaDraftFromPublic(data.config);
      renderPwaConfig();
      toast("PWA 运行时配置已加密保存到 R2", "ok");
      await loadPersonas();
    } catch (err) {
      toast("保存 PWA 配置失败：" + err.message, "err");
    }
  });
  renderPwaConfig();
}

async function forcePwaMobileLogout() {
  if (state.pwaDirty) capturePwaForm();
  const ok = await confirmModal({
    title: "强制所有手机端下线",
    message: "将递增加密配置中的 authVersion 并立即写入 R2，所有已登录手机端的旧会话会失效，需要重新输入密码。\n\n不会更改当前密码哈希。",
    confirmLabel: "强制全部下线",
    danger: true
  });
  if (!ok) return;
  const button = $("btnPwaForceLogout");
  await withPwaButtonBusy(button, "正在吊销会话…", async () => {
    try {
      const data = await api("/api/pwa/auth/revoke", { method: "POST", body: "{}" });
      if (state.pwaDirty && state.pwaDraft && state.pwaPublic) {
        state.pwaPublic = {
          ...state.pwaPublic,
          auth: { ...state.pwaPublic.auth, authVersion: data.config.auth.authVersion },
          updatedAt: data.config.updatedAt,
          updatedByDevice: data.config.updatedByDevice
        };
        state.pwaDraft.expectedUpdatedAt = data.config.updatedAt;
        state.pwaDraft.auth.authVersion = data.config.auth.authVersion;
        renderPwaConfig();
      } else {
        await loadPwaConfig({ force: true });
      }
      toast(`所有手机端已被强制下线（authVersion ${data.config.auth.authVersion}）`, "ok");
    } catch (err) {
      toast("强制下线失败：" + err.message, "err");
    }
  });
  renderPwaConfig();
}

function pwaDraftEndpointByRole(card) {
  if (!state.pwaDraft || !card) return null;
  if (card.dataset.role === "primary") return state.pwaDraft.llm.primary;
  const fallbackIndex = Array.from(document.querySelectorAll("#pwaFallbackList .pwa-endpoint")).indexOf(card);
  return fallbackIndex >= 0 ? state.pwaDraft.llm.fallbacks[fallbackIndex] : null;
}

async function testPwaEndpointFromCard(card, button) {
  capturePwaForm();
  const endpoint = pwaDraftEndpointByRole(card);
  if (!endpoint) return;
  if (!isPwaHttpUrl(endpoint.baseUrl)) {
    setPwaEndpointTestResult(endpoint.id, {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      snippet: "",
      error: "请输入有效的 http(s) Base URL。"
    });
    return;
  }
  const original = button.textContent;
  button.disabled = true;
  button.textContent = "测试中…";
  try {
    const { result } = await api("/api/pwa/llm/test", {
      method: "POST",
      body: JSON.stringify({
        endpointId: endpoint.id,
        endpoint: {
          id: endpoint.id,
          baseUrl: endpoint.baseUrl,
          apiKey: endpoint.apiKey || undefined,
          credentialId: endpoint.credentialId || undefined,
          model: endpoint.model
        }
      })
    });
    setPwaEndpointTestResult(endpoint.id, result);
  } catch (err) {
    setPwaEndpointTestResult(endpoint.id, {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      snippet: "",
      error: err.message
    });
  } finally {
    if (button.isConnected) {
      button.disabled = false;
      button.textContent = original;
    }
  }
}

function addPwaFallback() {
  if (!state.pwaDraft) return;
  capturePwaForm();
  let id = "";
  do {
    id = `fallback-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  } while ([state.pwaDraft.llm.primary, ...state.pwaDraft.llm.fallbacks].some((item) => item.id === id));
  state.pwaDraft.llm.fallbacks.push({
    id,
    name: "",
    baseUrl: "",
    apiKey: "",
    model: "",
    enabled: true,
    hasStoredKey: false,
    apiKeyHint: ""
  });
  renderPwaConfig();
  markPwaDirty();
  const cards = document.querySelectorAll("#pwaFallbackList .pwa-endpoint");
  cards[cards.length - 1]?.querySelector('[data-field="name"]')?.focus();
}

function handlePwaEndpointAction(event) {
  const presetButton = event.target instanceof Element
    ? event.target.closest("[data-provider-preset]")
    : null;
  if (presetButton) {
    const endpointCard = presetButton.closest(".pwa-endpoint");
    if (endpointCard) {
      applyPwaProviderPreset(endpointCard, presetButton.dataset.providerPreset);
    }
    return;
  }
  const button = event.target.closest("[data-ep-action]");
  if (!button) return;
  const card = button.closest(".pwa-endpoint");
  if (!card) return;
  const action = button.dataset.epAction;
  if (action === "test") {
    testPwaEndpointFromCard(card, button);
    return;
  }
  if (!state.pwaDraft || card.dataset.role !== "fallback") return;
  capturePwaForm();
  const cards = Array.from(document.querySelectorAll("#pwaFallbackList .pwa-endpoint"));
  const index = cards.indexOf(card);
  if (index < 0) return;
  const fallbacks = state.pwaDraft.llm.fallbacks;
  if (action === "up" && index > 0) {
    [fallbacks[index - 1], fallbacks[index]] = [fallbacks[index], fallbacks[index - 1]];
  } else if (action === "down" && index < fallbacks.length - 1) {
    [fallbacks[index + 1], fallbacks[index]] = [fallbacks[index], fallbacks[index + 1]];
  } else if (action === "remove") {
    fallbacks.splice(index, 1);
  } else {
    return;
  }
  renderPwaConfig();
  markPwaDirty();
}

function updatePwaPendingBadge(count) {
  const pending = Math.max(0, Number(count) || 0);
  state.pwaPendingCount = pending;
  const badge = $("cntPwaPending");
  if (badge) {
    badge.title = approvalCounts(state.pwaApprovals || []).label;
    badge.textContent = pending > 99 ? "99+" : String(pending);
    badge.hidden = pending === 0;
  }
  const summary = $("pwaPendingSummary");
  if (summary) {
    summary.textContent = approvalCounts(state.pwaApprovals || []).label;
    summary.className = `badge${pending > 0 ? " core" : ""}`;
  }
  syncMirroredCounts();
}

function approvalCounts(items) {
  const count = (...statuses) => items.filter(item => statuses.includes(item.status)).length;
  const pending = count("pending"), running = count("applying"), review = count("needs_review");
  const sync = count("sync_pending", "local_applied");
  return { total: pending + running + review + sync,
    label: `${pending} 待审批 · ${running} 执行中 · ${review} 需复核 · ${sync} 待同步` };
}

function pwaApprovalThumbnailAssetId(request) {
  if (!request.targetMeta?.sha256) return "";
  if (request.action === "asset.archive" || request.action === "asset.set_avatar") {
    return request.targetId;
  }
  const payloadAvatar = request.payload && typeof request.payload.avatarAssetId === "string"
    ? request.payload.avatarAssetId
    : "";
  if (payloadAvatar) return payloadAvatar;
  const localMatch = [...(state.assets || []), ...(state.heroAssets || [])]
    .find((asset) => asset.sha256 === request.targetMeta.sha256);
  return localMatch?.id || "";
}

function formatApprovalDiffValue(value) {
  if (value === undefined || value === null || value === "") return "（空）";
  if (typeof value === "boolean") return value ? "开启" : "关闭";
  if (Array.isArray(value)) return value.length ? value.join("、") : "（空）";
  if (typeof value === "object") return JSON.stringify(value);
  const str = String(value);
  return str;
}

function buildPersonaApprovalDiffItems(request, persona) {
  if (request.action !== "persona.update" || !request.payload || typeof request.payload !== "object") {
    return [];
  }
  const labels = {
    name: "名称",
    displayName: "显示名",
    description: "简介",
    anchorSummary: "身份锚点",
    systemPrompt: "人设提示词",
    tags: "标签",
    avatarAssetId: "头像资源",
    autoMemory: "自动记忆策略",
    relationshipPolicy: "自主关系更新",
    relationship: "与用户关系"
  };
  const items = [];
  for (const [key, label] of Object.entries(labels)) {
    if (!Object.prototype.hasOwnProperty.call(request.payload, key)) continue;
    const beforeVal = persona ? persona[key] : undefined;
    const afterVal = request.payload[key];
    items.push({
      key,
      label,
      before: formatApprovalDiffValue(beforeVal),
      after: formatApprovalDiffValue(afterVal)
    });
  }
  return items;
}

function pwaApprovalCardHtml(request) {
  const meta = PWA_ACTION_META[request.action] || { label: request.action, cls: "" };
  const pending = request.status === "pending";
  const recoverable = request.status === "sync_pending" || request.status === "local_applied";
  const needsReview = request.status === "needs_review";
  const inProgress = request.status === "applying";
  const resumable = inProgress && !!state.approvalDeviceId && request.claimedByDevice === state.approvalDeviceId;
  const actionable = pending || resumable || recoverable || needsReview;
  const persona = state.personas.find((item) => item.id === request.personaId) ||
    state.personas.find((item) => item.id === request.targetId);
  const personaLabel = persona ? persona.displayName || persona.name : request.personaId;
  const statusLabel = {
    pending: "待审批",
    applying: "执行中",
    local_applied: "本机已生效 · 待同步",
    sync_pending: "本机已生效 · 同步待补齐",
    needs_review: "需重新核对",
    approved: "已批准",
    rejected: "已拒绝",
    cancelled: "已取消"
  }[request.status] || request.status;
  const statusClass = pending
    ? "topic"
    : request.status === "approved"
      ? "ok"
      : request.status === "rejected" || needsReview || recoverable
        ? "danger"
        : "";
  const thumbAssetId = pwaApprovalThumbnailAssetId(request);
  const thumbHtml = thumbAssetId
    ? `<div class="pwa-approval-thumb"><img class="pwa-approval-img" src="${esc(assetThumbUrl(thumbAssetId))}" alt="目标资源缩略图" loading="lazy" /></div>`
    : `<div class="pwa-approval-thumb">${uiIcon(request.action.startsWith("asset") ? "image" : request.action.startsWith("persona") ? "monitor" : "bookmark", 23)}</div>`;
  const metaParts = [];
  if (request.payload?.autoMemory) metaParts.push("自动记忆 · " + (request.payload.autoMemory.enabled ? "开启" : "关闭"));
  if (request.payload?.relationshipPolicy) metaParts.push("自主关系更新 · " + (request.payload.relationshipPolicy.enabled ? "开启" : "关闭"));
  if (request.targetBaseVersion !== undefined) metaParts.push(`基线 v${esc(String(request.targetBaseVersion))}`);
  if (request.targetMeta?.layer) metaParts.push(`层级 ${esc(request.targetMeta.layer)}`);
  if (request.targetMeta?.sha256) metaParts.push(`SHA-256 ${esc(request.targetMeta.sha256.slice(0, 12))}…`);
  const summary = request.targetMeta?.summary
    ? `<div class="muted">${esc(request.targetMeta.summary.slice(0, 220))}</div>`
    : "";
  const diffItems = buildPersonaApprovalDiffItems(request, persona);
  const diffHtml = diffItems.length
    ? `<details class="pwa-approval-diff" ${actionable ? "open" : ""}>
        <summary>变更差异（${diffItems.length} 项字段）</summary>
        <div class="pwa-approval-diff-list">
          ${diffItems.map((item) => `
            <div class="pwa-approval-diff-row">
              <strong>${esc(item.label)}</strong>
          <div class="pwa-approval-diff-before" style="white-space:pre-wrap;overflow-wrap:anywhere">原值：${esc(item.before)}</div>
          <div class="pwa-approval-diff-after" style="white-space:pre-wrap;overflow-wrap:anywhere">新值：${esc(item.after)}</div>
            </div>`).join("")}
        </div>
      </details>`
    : "";
  const resolutionHtml = pending ? "" : `
    <div class="pwa-approval-resolution ${request.status === "rejected" || needsReview || recoverable ? "is-rejected" : ""}">
      ${esc(statusLabel)}
      ${request.resolvedAt || request.localAppliedAt || request.claimedAt ? ` · ${esc(formatLocalDateTime(request.resolvedAt || request.localAppliedAt || request.claimedAt) || request.resolvedAt || request.localAppliedAt || request.claimedAt)}` : ""}
      ${request.resolvedByDevice || request.claimedByDevice ? ` · 设备 ${esc(request.resolvedByDevice || request.claimedByDevice)}` : ""}
      ${request.syncError ? `<br>同步提示：${esc(request.syncError)}` : ""}
      ${request.resolutionNote ? `<br>备注：${esc(request.resolutionNote)}` : ""}
    </div>`;
  const actionsHtml = pending ? `
    <div class="pwa-approval-actions">
      <textarea data-approval-note maxlength="1000" placeholder="可选：填写审批备注，随结果写入 R2 JSON"></textarea>
      <div class="pwa-approval-buttons">
        <button type="button" class="btn-primary btn-sm" data-approval-decision="approved">批准并执行</button>
        <button type="button" class="btn-danger btn-sm" data-approval-decision="rejected">拒绝</button>
      </div>
    </div>` : recoverable ? `
    <div class="pwa-approval-actions">
      <div class="pwa-approval-buttons">
        <button type="button" class="btn-primary btn-sm" data-approval-decision="approved">继续完成同步</button>
      </div>
    </div>` : needsReview ? `
    <div class="pwa-approval-actions">
      <textarea data-approval-note maxlength="1000" placeholder="可选：核对差异后填写备注"></textarea>
      <div class="pwa-approval-buttons">
        <button type="button" class="btn-primary btn-sm" data-approval-decision="approved">核对后仍批准</button>
        <button type="button" class="btn-danger btn-sm" data-approval-decision="rejected">拒绝</button>
      </div>
      </div>` : resumable ? `
      <div class="pwa-approval-actions"><div class="pwa-approval-buttons">
        <button type="button" class="btn-primary btn-sm" data-approval-decision="approved">检查并恢复执行</button>
      </div></div>` : inProgress ? `
    <div class="pwa-approval-actions"><small class="muted">正在执行中，请勿重复操作。</small></div>` : "";
  return `
    <div class="pwa-approval-card ${actionable ? "is-pending" : "is-resolved"}" data-approval-id="${esc(request.id)}">
      ${thumbHtml}
      <div class="pwa-approval-body">
        <div class="pwa-approval-head">
          <span class="badge ${meta.cls}">${esc(meta.label)}</span>
          <span class="badge ${statusClass}">${esc(statusLabel)}</span>
          <span class="pwa-approval-title">${esc(request.targetTitle || request.targetId)}</span>
        </div>
        <div class="pwa-approval-meta">
          <span>人设：${esc(personaLabel)}</span>
          <span>手机设备：${esc(request.requestedByDevice)}</span>
          <span>请求时间：${esc(formatLocalDateTime(request.requestedAt) || request.requestedAt)}</span>
          ${metaParts.map((part) => `<span>${part}</span>`).join("")}
        </div>
        ${summary}
        ${diffHtml}
        <div class="pwa-approval-reason">${esc(request.reason || "手机端未填写操作原因。")}</div>
        ${resolutionHtml}
        ${actionsHtml}
      </div>
    </div>`;
}

function renderPwaApprovals() {
  const list = $("pwaApprovalList");
  if (!list) return;
  const approvals = state.pwaApprovals || [];
  updatePwaPendingBadge(approvalCounts(approvals).total);
  if (!state.pwaInfo?.storageReady) {
    list.innerHTML = `<div class="pwa-approval-empty">先在“云端”标签配置 S3/R2，才能读取 <span class="mono">pwa/approvals/</span> 中的手机端审批请求。</div>`;
    $("pwaApprovalFeedback").textContent = "";
    return;
  }
  if (approvals.length === 0) {
    list.innerHTML = `<div class="pwa-approval-empty">当前没有手机端审批记录。<br>手机端发起敏感操作后，请求会出现在这里并更新 PWA 标签上的待审批角标。</div>`;
    $("pwaApprovalFeedback").textContent = "队列为空";
    return;
  }
  $("pwaApprovalFeedback").textContent = `共 ${approvals.length} 条记录 · ${approvalCounts(approvals).label}`;
  list.innerHTML = approvals.map(pwaApprovalCardHtml).join("");
  list.querySelectorAll("img.pwa-approval-img").forEach((img) => {
    img.addEventListener("error", () => {
      const holder = img.closest(".pwa-approval-thumb");
      if (holder) holder.innerHTML = uiIcon("image", 23);
    }, { once: true });
  });
}

async function loadPwaApprovals({ silent = false } = {}) {
  if (state.pwaApprovalsLoading) return;
  state.pwaApprovalsLoading = true;
  try {
    const data = await api("/api/pwa/approvals");
    state.approvalDeviceId = data.deviceId;
    const approvals = Array.isArray(data.approvals) ? data.approvals : [];
    const approvalsJson = JSON.stringify(approvals);
    if (silent && approvalsJson === state.pwaApprovalsJson) {
      updatePwaPendingBadge(approvalCounts(approvals).total);
      return;
    }
    state.pwaApprovalsJson = approvalsJson;
    state.pwaApprovals = approvals;
    renderPwaApprovals();
  } catch (err) {
    if (!silent) {
      $("pwaApprovalFeedback").textContent = `读取审批队列失败：${err.message}`;
      toast("读取审批队列失败：" + err.message, "err");
    }
  } finally {
    state.pwaApprovalsLoading = false;
  }
}

async function resolvePwaApprovalFromUi(requestId, decision) {
  const request = state.pwaApprovals.find((item) => item.id === requestId);
  if (!request) return;
  const card = document.querySelector(`.pwa-approval-card[data-approval-id="${requestId}"]`);
  if (!card) return;
  const meta = PWA_ACTION_META[request.action] || { label: request.action };
  const approve = decision === "approved";
  const recoverable = request.status === "sync_pending" || request.status === "local_applied";
  const persona = state.personas.find((item) => item.id === request.personaId) ||
    state.personas.find((item) => item.id === request.targetId);
  const reviewedTargetVersion = request.status === "needs_review" && approve ? persona?.version : undefined;
  const diffLines = buildPersonaApprovalDiffItems(request, persona)
    .map((item) => `· ${item.label}：${item.before} → ${item.after}`)
    .join("\n");
  const confirmed = await confirmModal({
    title: recoverable
      ? "继续完成云端同步"
      : approve
        ? "批准并执行手机端请求"
        : "拒绝手机端请求",
    message: recoverable
      ? `本机变更此前已生效，现在直接补齐云端同步并完结审批（不会重复执行本机变更）：\n${request.targetTitle || request.targetId}`
      : approve
        ? `将在本机 Vault 执行「${meta.label}」：\n${request.targetTitle || request.targetId}${diffLines ? `\n\n变更明细：\n${diffLines}` : ""}\n\n流程：先云端条件抢占 → 本机幂等落盘 → 串行云同步 → 写回 approved。`
        : `将拒绝「${meta.label}」：\n${request.targetTitle || request.targetId}\n\n拒绝不会修改本机 Vault，也不会触发云同步。`,
    confirmLabel: recoverable ? "继续同步" : approve ? "批准并执行" : "确认拒绝",
    danger: !approve || request.action === "persona.delete"
  });
  if (!confirmed) return;
  const note = card.querySelector("[data-approval-note]")?.value || "";
  const controls = Array.from(card.querySelectorAll("button, textarea"));
  controls.forEach((control) => { control.disabled = true; });
  try {
    await api(`/api/pwa/approvals/${encodeURIComponent(requestId)}/resolve`, {
      method: "POST",
      body: JSON.stringify({ decision, note, reviewedTargetVersion })
    });
    toast(approve ? "已批准并执行：本机变更已同步，审批结果已写回 R2" : "已拒绝该手机端请求", "ok");
    await loadPwaApprovals({ silent: true });
    await refreshAll().catch(() => {});
  } catch (err) {
    toast("审批未完成：" + err.message, "err");
    $("pwaApprovalFeedback").textContent = `审批未完成：${err.message}（请以刷新后的最新状态为准）`;
    await loadPwaApprovals({ silent: true }).catch(() => {});
    await refreshAll().catch(() => {});
    if (card.isConnected) controls.forEach((control) => { control.disabled = false; });
  }
}

function renderPwaProjections(report) {
  const badge = $("pwaProjectionSummary");
  const list = $("pwaProjectionList");
  const feedback = $("pwaProjectionFeedback");
  if (!badge || !list || !feedback) return;
  if (!report || !report.storageReady) {
    badge.className = "badge";
    badge.textContent = "未配置云存储";
    feedback.textContent = "先在「云同步」配置 S3/R2 后，即可查看或重建轻量投影。";
    list.innerHTML = "";
    return;
  }
  const dir = report.directory || { exists: false, corrupt: false, fresh: false, count: 0, expectedCount: 0 };
  const overviews = Array.isArray(report.overviews) ? report.overviews : [];
  const freshCount = overviews.filter((item) => item.fresh).length;
  const staleCount = overviews.length - freshCount;
  const allReady = dir.fresh && staleCount === 0 && !dir.corrupt;
  badge.className = allReady ? "badge ok" : "badge topic";
  badge.textContent = allReady
    ? `全部就绪 · ${freshCount}/${overviews.length}`
    : `待更新 · ${freshCount}/${overviews.length}`;
  const dirStatus = dir.corrupt
    ? "目录投影损坏"
    : !dir.exists
      ? "尚未生成目录投影"
      : dir.fresh
        ? `目录已同步（${dir.count} 位人设）`
        : `目录版本待刷新（云端 ${dir.count} / 本机 ${dir.expectedCount}）`;
  feedback.textContent = `${dirStatus}${dir.generatedAt ? ` · 更新于 ${formatLocalDateTime(dir.generatedAt)}` : ""}`;
  if (!overviews.length) {
    list.innerHTML = `<div class="muted">暂无活跃人设需要投影。</div>`;
    return;
  }
  list.innerHTML = overviews
    .map((item) => {
      const statusText = item.corrupt
        ? "异常待重建"
        : !item.exists
          ? "未生成"
          : item.fresh
            ? `已就绪 · v${item.profileVersion}`
            : `已过期 · 云端 v${item.profileVersion ?? "?"} / 本机 v${item.expectedProfileVersion}`;
      const cls = item.fresh ? "badge ok" : item.corrupt ? "badge danger" : "badge topic";
      const stats = item.exists && !item.corrupt
        ? `记忆 ${item.activeMemoryCount ?? 0} · 资源 ${item.activeAssetCount ?? 0} · 关系 ${item.socialLinksCount ?? 0}`
        : "首次访问或点击重建后自动生成";
      return `
        <div class="row between" style="padding:8px 10px;border:1px solid var(--border);border-radius:10px;">
          <div>
            <strong>${esc(item.displayName || item.personaId)}</strong>
            <div class="muted" style="font-size:12px;">${esc(stats)}</div>
          </div>
          <span class="${cls}">${esc(statusText)}</span>
        </div>`;
    })
    .join("");
}

async function loadPwaProjections() {
  const data = await api("/api/pwa/projections");
  state.pwaProjections = data;
  renderPwaProjections(data);
  return data;
}

async function rebuildPwaProjections() {
  const data = await api("/api/pwa/projections/rebuild", { method: "POST", body: "{}" });
  state.pwaProjections = data;
  renderPwaProjections(data);
  toast(`已重建目录与 ${data.rebuiltOverviews ?? 0} 份人设概览投影`, "ok");
  return data;
}

async function initializePwa() {
  let configError = null;
  try {
    await loadPwaConfig();
  } catch (err) {
    configError = err;
  }
  await loadPwaApprovals({ silent: true }).catch(() => {});
  await loadPwaProjections().catch(() => {});
  if (configError) throw configError;
}

$("btnRefreshPwa").addEventListener("click", async () => {
  await withPwaButtonBusy($("btnRefreshPwa"), "刷新中…", async () => {
    try {
      await initializePwa();
      toast("PWA 配置与审批队列已刷新", "ok");
    } catch (err) {
      toast("刷新失败：" + err.message, "err");
    }
  });
});

$("btnRefreshPwaApprovals").addEventListener("click", async () => {
  await withPwaButtonBusy($("btnRefreshPwaApprovals"), "刷新中…", async () => {
    await loadPwaApprovals({ silent: false });
  });
});

$("btnRefreshPwaProjections")?.addEventListener("click", async () => {
  await withPwaButtonBusy($("btnRefreshPwaProjections"), "检查中…", async () => {
    try {
      await loadPwaProjections();
    } catch (err) {
      toast("检查投影状态失败：" + err.message, "err");
    }
  });
});

$("btnRebuildPwaProjections")?.addEventListener("click", async () => {
  await withPwaButtonBusy($("btnRebuildPwaProjections"), "重建中…", async () => {
    try {
      await rebuildPwaProjections();
    } catch (err) {
      toast("重建轻量投影失败：" + err.message, "err");
    }
  });
});

$("btnPwaForceLogout").addEventListener("click", forcePwaMobileLogout);
$("btnAddPwaFallback").addEventListener("click", addPwaFallback);
$("btnSavePwaConfig").addEventListener("click", savePwaConfigFromForm);
$("btnResetPwaDraft").addEventListener("click", async () => {
  const ok = await confirmModal({
    title: "重新载入 PWA 运行时配置",
    message: "未保存的端点、策略、密码与开关更改将被丢弃，并从云端加密配置重新载入。",
    confirmLabel: "重新载入"
  });
  if (!ok) return;
  try {
    await loadPwaConfig({ force: true });
    toast("已从加密配置重新载入", "ok");
  } catch (err) {
    toast("重新载入失败：" + err.message, "err");
  }
});

$("pwaPrimaryEndpoint").addEventListener("click", handlePwaEndpointAction);
$("pwaFallbackList").addEventListener("click", handlePwaEndpointAction);
$("pwaApprovalList").addEventListener("click", (event) => {
  const button = event.target.closest("[data-approval-decision]");
  if (!button) return;
  const card = button.closest(".pwa-approval-card");
  if (!card) return;
  resolvePwaApprovalFromUi(card.dataset.approvalId, button.dataset.approvalDecision);
});

$("tab-pwa").addEventListener("input", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.closest("#pwaApprovalList")) return;
  if (target.id === "pwaUrl") {
    updatePwaQrPreview();
    if (state.pwaHealth) {
      state.pwaHealth = null;
      renderPwaHealth();
    }
  }
  if (target.id === "pwaConfigKeyInput") return;
  if (target.id === "pwaNewPassword" && target.value.trim() && state.pwaClearPassword) {
    state.pwaClearPassword = false;
    updatePwaPasswordUi();
  }
  const endpointCard = target.closest(".pwa-endpoint");
  if (endpointCard && target.dataset.field && target.dataset.field !== "enabled") {
    setPwaEndpointTestResult(endpointCard.dataset.endpointId, null);
  }
  markPwaDirty();
  if (endpointCard && (target.dataset.field === "name" || target.dataset.field === "model")) {
    renderPwaSummaryEndpointOptions();
    renderPwaVoiceEndpointOptions();
  }
});

$("tab-pwa").addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.closest("#pwaApprovalList")) return;
  if (target.dataset.field === "enabled") {
    target.closest(".pwa-endpoint")?.classList.toggle("is-disabled", !target.checked);
  }
  if (target.dataset.field === "credentialId") {
    const card = target.closest(".pwa-endpoint");
    const prof = getApiProfileById(target.value);
    if (card && prof) {
      const nextUrl = resolveProfileBaseUrlClient(prof, "llm");
      const urlInput = card.querySelector('[data-field="baseUrl"]');
      const keyInput = card.querySelector('[data-field="apiKey"]');
      if (urlInput && nextUrl) urlInput.value = nextUrl;
      if (keyInput) keyInput.value = "";
      capturePwaForm();
      renderPwaConfig();
    }
  }
  if (target.id === "pwaTtsProvider") {
    updatePwaTtsProviderUi();
  }
  if (target.id === "pwaStudioMode") {
    updatePwaStudioModeUi();
    return;
  }
  if (target.id === "pwaTtsFallbackType") {
    updatePwaTtsFallbackVisibility();
  }
  if (target.id === "pwaConfigKeyInput") return;
  markPwaDirty();
  if (target.dataset.field === "enabled") {
    renderPwaSummaryEndpointOptions();
    renderPwaVoiceEndpointOptions();
  }
});

$("pwaTtsVoicePresets")?.addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-tts-voice-preset]");
  if (!btn || !$("pwaTtsVoiceId")) return;
  $("pwaTtsVoiceId").value = btn.dataset.ttsVoicePreset || "";
  markPwaDirty();
  renderLiveCompanionPreview(false);
});

$("pwaQwenVoicePresets")?.addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-tts-voice-preset]");
  if (!btn || !$("pwaTtsVoiceId")) return;
  $("pwaTtsVoiceId").value = btn.dataset.ttsVoicePreset || "";
  if (btn.dataset.ttsModelPreset && $("pwaTtsModel")) {
    $("pwaTtsModel").value = btn.dataset.ttsModelPreset;
  }
  markPwaDirty();
  renderLiveCompanionPreview(false);
});

const VOICE_STUDIO_RECIPES = {
  mornye_izuna: {
    zh: "清澈柔软的17岁二次元少女音色，声底像月光一样干净通透、带一丝轻柔气声与丝滑咬字，绝不沉稳老气；说到开心处或呼唤主人时尾音自然轻巧地上扬，带着小狐猫般明亮雀跃的元气甜度与亲昵黏人感。",
    en: "A clear, light young East Asian female voice with translucent delicate head-voice resonance and zero mature heaviness. Calm and silky-soft when speaking gently, brightening effortlessly into nimble, cheerful upward inflections like an affectionate kitten-fox companion.",
    preview: "刚才一直在帮你看着星图，时间过得真安静呀……诶？！主人回来啦！快看快看，猫猫今天也有超级认真地等你哦～",
    baseStyle: "清透柔软的少女声音，安静时温柔贴耳，开心时尾音轻快灵动上扬"
  },
  izuna_bright: {
    zh: "灵动元气的17岁甜美二次元少女音，声音清脆透亮、充满笑意与朝气，语调轻快富有弹性，带着小狐狸/小猫般满怀热忱的雀跃感与撒娇甜度，完全不刺耳也不老气。",
    en: "A bright, crystalline, bubbly young East Asian female voice with feather-light head resonance, joyful bouncy melodic arcs, crisp playful articulation, and earnest affectionate energy.",
    preview: "主人主人！猫猫刚刚学会了一招超厉害的新魔法，快夸夸我嘛～诶嘿嘿！",
    baseStyle: "清脆元气的甜美少女语调，灵动俏皮充满笑意"
  },
  midnight_soft: {
    zh: "轻柔细腻的年轻少女近耳声线，声音清甜软糯、带着淡淡空气感与温柔气声，语速舒缓治愈，像深夜窝在身旁轻声细语的亲密猫娘伴侣，温柔不压抑。",
    en: "A tender, airy, close-mic young female voice with delicate breathy softness, clean sweet vowels, and an unhurried soothing late-night intimacy.",
    preview: "都这么晚啦还不睡呀……快过来靠着猫猫歇一会儿，今晚什么都别想，好好做个美梦哦。",
    baseStyle: "轻柔近耳的清甜少女气声，舒缓治愈的深夜陪伴感"
  }
};

$("voiceStudioRecipeBar")?.addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-studio-recipe]");
  if (!btn) return;
  const recipe = VOICE_STUDIO_RECIPES[btn.dataset.studioRecipe];
  if (!recipe) return;
  const isQwen = String($("pwaTtsProvider")?.value || "") === "qwen-tts";
  if ($("pwaStudioPrompt")) $("pwaStudioPrompt").value = isQwen ? recipe.zh : recipe.en;
  if ($("pwaStudioPreviewText")) $("pwaStudioPreviewText").value = recipe.preview;
  if ($("pwaTtsBaseStyle")) $("pwaTtsBaseStyle").value = recipe.baseStyle;
  markPwaDirty();
  toast(`已填入「${btn.textContent.trim()}」配方`, "ok");
});

$("pwaTtsStylePresets")?.addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-tts-style-preset]");
  if (!btn || !$("pwaTtsBaseStyle")) return;
  $("pwaTtsBaseStyle").value = btn.dataset.ttsStylePreset || "";
  markPwaDirty();
});

$("btnTestPwaTts")?.addEventListener("click", async () => {
  if (!state.pwaDraft?.tts) return;
  capturePwaForm();
  const t = state.pwaDraft.tts;
  const sampleText = String($("pwaTtsSampleText")?.value || "").trim();
  const btn = $("btnTestPwaTts");
  await withPwaButtonBusy(btn, "语音合成中…", async () => {
    try {
      const data = await api("/api/pwa/tts/test", {
        method: "POST",
        body: JSON.stringify({
          track: "primary",
          ...(sampleText ? { sampleText } : {}),
          tts: {
            provider: t.provider,
            baseUrl: t.baseUrl.trim(),
            ...(t.apiKey.trim() ? { apiKey: t.apiKey.trim() } : {}),
            ...(t.credentialId ? { credentialId: t.credentialId } : {}),
            model: t.model.trim(),
            voiceId: t.voiceId.trim(),
            baseStyle: t.baseStyle.trim(),
            emotionMode: t.emotionMode
          }
        })
      });
      state.pwaTtsTestResult = data.result || null;
      renderPwaTtsTestResult();
      renderPwaTtsAudioPreview("pwaTtsPrimaryAudio", state.pwaTtsTestResult);
      toast(
        data.result?.ok
          ? `合成成功（情绪：${data.result.moodSummary || "自然"}），已开始试听`
          : `语音测试失败：${data.result?.error || "未知错误"}`,
        data.result?.ok ? "ok" : "warn"
      );
    } catch (err) {
      state.pwaTtsTestResult = { ok: false, error: err.message, latencyMs: 0, snippet: "" };
      renderPwaTtsTestResult();
      renderPwaTtsAudioPreview("pwaTtsPrimaryAudio", null);
      toast("语音测试失败：" + err.message, "err");
    }
  });
});

$("btnStudioCreateVoice")?.addEventListener("click", async () => {
  if (!state.pwaDraft?.tts) return;
  capturePwaForm();
  const t = state.pwaDraft.tts;
  const mode = String($("pwaStudioMode")?.value || "design");
  const provider = t.provider === "qwen-tts" ? "qwen-tts" : "gemini-tts";
  const displayName = String($("pwaStudioDisplayName")?.value || "baizhouyue_v1").trim();
  const description = String($("pwaStudioPrompt")?.value || "").trim();
  const previewText = String($("pwaStudioPreviewText")?.value || "").trim();
  const baseVoice = String($("pwaStudioBaseVoice")?.value || "").trim();

  if (mode === "clone") {
    if (provider !== "qwen-tts") {
      toast("云端音频复刻请先在「语音引擎」将主服务商切换为 Qwen3-TTS（阿里云百炼）", "warn");
      return;
    }
    if (!state.voiceAnalyzeFile?.base64) {
      toast("请先在下方「参考音频舱」上传 3~15 秒清晰角色干声片段", "warn");
      return;
    }
  } else if (!description) {
    toast("请先填写声线画像描述或微调指令", "warn");
    return;
  }

  const btn = $("btnStudioCreateVoice");
  const resultEl = $("pwaStudioResult");
  const adoptBtn = $("btnStudioAdoptVoice");
  await withPwaButtonBusy(btn, mode === "clone" ? "正在云端复刻…" : "正在捏声线…", async () => {
    try {
      const data = await api("/api/pwa/tts/voices/create", {
        method: "POST",
        body: JSON.stringify({
          provider,
          mode,
          baseUrl: t.baseUrl.trim(),
          ...(t.apiKey.trim() ? { apiKey: t.apiKey.trim() } : {}),
          ...(t.credentialId ? { credentialId: t.credentialId } : {}),
          model: t.model.trim() || (provider === "qwen-tts" ? "qwen3-tts-vd-2026-01-26" : "gemini-3.8-flash-tts"),
          displayName,
          description,
          ...(previewText ? { previewText } : {}),
          ...(mode === "clone" && state.voiceAnalyzeFile
            ? {
                audioBase64: state.voiceAnalyzeFile.base64,
                mimeType: state.voiceAnalyzeFile.mimeType
              }
            : {}),
          ...(mode === "remix" ? { baseVoice: baseVoice || t.voiceId.trim() || "Leda" } : {})
        })
      });
      const r = data.result || {};
      state.pwaStudioResult = { ...r, provider };
      if (resultEl) {
        resultEl.className = `pwa-test-result ${r.ok ? "is-ok" : "is-error"}`;
        resultEl.textContent = r.ok
          ? `生成成功 · ID: ${r.voiceId}${r.targetModel ? ` · 模型: ${r.targetModel}` : ""} · ${r.latencyMs || 0} ms`
          : r.error || "声线生成失败";
      }
      if (adoptBtn) adoptBtn.style.display = r.ok && r.voiceId ? "" : "none";
      renderPwaTtsAudioPreview("pwaStudioAudio", r);
      toast(
        r.ok
          ? `专属声线 ${r.voiceId} 已就绪！点击「采用此声线 ID」即可一键配置`
          : r.error || "生成失败",
        r.ok ? "ok" : "warn"
      );
    } catch (err) {
      if (resultEl) {
        resultEl.className = "pwa-test-result is-error";
        resultEl.textContent = err.message;
      }
      if (adoptBtn) adoptBtn.style.display = "none";
      renderPwaTtsAudioPreview("pwaStudioAudio", null);
      toast("生成声线失败：" + err.message, "err");
    }
  });
});

$("btnStudioAdoptVoice")?.addEventListener("click", () => {
  const voiceId = state.pwaStudioResult?.voiceId;
  const targetModel = state.pwaStudioResult?.targetModel;
  if (!voiceId || !$("pwaTtsVoiceId")) return;
  if (applyStudioVoice({ voiceId, provider: state.pwaStudioResult.provider, model: targetModel || state.pwaDraft.tts.model }) === false) return;
  markPwaDirty();
  renderLiveCompanionPreview(true);
  toast(
    targetModel
      ? `已采用声线 ${voiceId} 并自动绑定模型 ${targetModel}，记得保存并加密推送`
      : `已将 ${voiceId} 填入音色 ID，记得保存并加密推送`,
    "ok"
  );
});

$("btnStudioListVoices")?.addEventListener("click", async () => {
  if (!state.pwaDraft?.tts) return;
  capturePwaForm();
  const t = state.pwaDraft.tts;
  const provider = t.provider === "qwen-tts" ? "qwen-tts" : "gemini-tts";
  const listEl = $("pwaStudioVoiceList");
  const btn = $("btnStudioListVoices");
  await withPwaButtonBusy(btn, "读取中…", async () => {
    try {
      const data = await api("/api/pwa/tts/voices/list", {
        method: "POST",
        body: JSON.stringify({
          provider,
          baseUrl: t.baseUrl.trim(),
          ...(t.apiKey.trim() ? { apiKey: t.apiKey.trim() } : {}),
          ...(t.credentialId ? { credentialId: t.credentialId } : {})
        })
      });
      if (!data.ok) {
        toast(data.error || "读取声线列表失败", "warn");
        return;
      }
      const voices = Array.isArray(data.voices) ? data.voices : [];
      if (!listEl) return;
      if (voices.length === 0) {
        listEl.innerHTML = `<div class="muted" style="font-size:12px">当前云端账号下还没有保存过自定义声线。</div>`;
        return;
      }
      listEl.innerHTML = voices
        .map(
          (v) => `
          <div class="row between" style="padding:6px 10px;border:1px solid var(--border);border-radius:10px;gap:8px">
            <div style="min-width:0">
              <div style="font-size:12.5px;font-weight:600">${esc(v.displayName || v.id)}${v.kind ? ` <span class="badge" style="font-size:10px">${v.kind === "clone" ? "复刻" : "捏声"}</span>` : ""}</div>
              <div class="muted mono" style="font-size:11px;overflow:hidden;text-overflow:ellipsis">${esc(v.id)}${v.targetModel ? ` · ${esc(v.targetModel)}` : v.baseVoice ? ` · Remix from ${esc(v.baseVoice)}` : ""}</div>
            </div>
            <div class="row" style="gap:4px;flex:none">
              <button type="button" class="btn-secondary btn-sm" data-studio-provider="${esc(provider)}" data-studio-pick-voice="${esc(v.id)}" data-studio-pick-model="${esc(v.targetModel || "")}">采用</button>
              ${provider === "gemini-tts" ? `<button type="button" class="btn-ghost btn-sm" data-studio-remix-voice="${esc(v.id)}">再微调</button>` : ""}
            </div>
          </div>`
        )
        .join("");
      toast(`已加载 ${voices.length} 个云端自定义声线`, "ok");
    } catch (err) {
      toast("读取声线列表失败：" + err.message, "err");
    }
  });
});

$("pwaStudioVoiceList")?.addEventListener("click", (ev) => {
  const pickBtn = ev.target.closest("[data-studio-pick-voice]");
  if (pickBtn && $("pwaTtsVoiceId")) {
    const vid = pickBtn.dataset.studioPickVoice;
    const tModel = pickBtn.dataset.studioPickModel;
    if (applyStudioVoice({ voiceId: vid, provider: pickBtn.dataset.studioProvider, model: tModel || state.pwaDraft.tts.model }) === false) return;
    markPwaDirty();
    renderLiveCompanionPreview(true);
    toast(tModel ? `已采用 ${vid} 并同步模型 ${tModel}` : `已采用声线 ${vid}`, "ok");
    return;
  }
  const remixBtn = ev.target.closest("[data-studio-remix-voice]");
  if (remixBtn) {
    const vid = remixBtn.dataset.studioRemixVoice;
    if ($("pwaStudioMode")) {
      $("pwaStudioMode").value = "remix";
      syncNativeSelect($("pwaStudioMode"));
    }
    if ($("pwaStudioBaseVoice")) $("pwaStudioBaseVoice").value = vid;
    updatePwaStudioModeUi();
    toast(`已载入 ${vid} 作为 Remix 基准声线`, "ok");
  }
});

$("btnTestPwaTtsFallback")?.addEventListener("click", async () => {
  if (!state.pwaDraft?.tts) return;
  capturePwaForm();
  const fb = state.pwaDraft.tts.fallback;
  if (fb.type === "none") {
    toast("请先选择备用云端 TTS 类型", "warn");
    return;
  }
  const sampleText = String($("pwaTtsSampleText")?.value || "").trim();
  const btn = $("btnTestPwaTtsFallback");
  await withPwaButtonBusy(btn, "备用合成中…", async () => {
    try {
      const data = await api("/api/pwa/tts/test", {
        method: "POST",
        body: JSON.stringify({
          track: "fallback",
          ...(sampleText ? { sampleText } : {}),
          fallback: {
            type: fb.type,
            baseUrl: fb.baseUrl.trim(),
            ...(fb.apiKey.trim() ? { apiKey: fb.apiKey.trim() } : {}),
            ...(fb.credentialId ? { credentialId: fb.credentialId } : {}),
            model: fb.model.trim(),
            voiceId: fb.voiceId.trim()
          }
        })
      });
      state.pwaTtsFallbackTestResult = data.result || null;
      renderPwaTtsTestResult();
      renderPwaTtsAudioPreview("pwaTtsFallbackAudio", state.pwaTtsFallbackTestResult);
      toast(
        data.result?.ok ? "备用 TTS 合成成功，已开始试听" : `备用 TTS 测试失败：${data.result?.error || "未知错误"}`,
        data.result?.ok ? "ok" : "warn"
      );
    } catch (err) {
      state.pwaTtsFallbackTestResult = { ok: false, error: err.message, latencyMs: 0, snippet: "" };
      renderPwaTtsTestResult();
      renderPwaTtsAudioPreview("pwaTtsFallbackAudio", null);
      toast("备用 TTS 测试失败：" + err.message, "err");
    }
  });
});

$("btnGeneratePwaKey").addEventListener("click", () => savePwaLocalKey(true));
$("btnSavePwaKey").addEventListener("click", () => savePwaLocalKey(false));
$("btnCopyPwaKey").addEventListener("click", async () => {
  const input = $("pwaConfigKeyInput");
  try {
    let key = input.value.trim();
    if (!key) {
      // Explicit user click only: reveal the locally saved key just-in-time so it is
      // never included in /api/status or /api/pwa/config responses.
      const data = await api("/api/pwa/config-key/reveal");
      key = String(data.configKey || "").trim();
      if (key) input.value = key;
    }
    if (!key) {
      toast("还没有保存本地 pwaConfigKey，请先生成或填入密钥", "warn");
      return;
    }
    const ok = await copyTextWithFallback(key);
    toast(
      ok
        ? "已复制本地 pwaConfigKey，可粘贴到 Worker Secret"
        : "复制失败，请点击「显示/隐藏密钥」后手动复制",
      ok ? "ok" : "warn"
    );
  } catch (err) {
    toast("读取本地密钥失败：" + err.message, "err");
  }
});
$("btnTogglePwaKeyVisibility").addEventListener("click", () => {
  const input = $("pwaConfigKeyInput");
  input.type = input.type === "password" ? "text" : "password";
});
$("btnCopyPwaWrangler").addEventListener("click", async () => {
  const command = getPwaWranglerCommand();
  const ok = await copyTextWithFallback(command);
  toast(
    ok ? `已复制命令：${command}` : "复制失败，请手动选择命令文本",
    ok ? "ok" : "warn"
  );
});
$("btnCheckPwaHealth").addEventListener("click", () => checkPwaHealthFromUi());
$("btnSyncPwaDevVars").addEventListener("click", async () => {
  if (!state.pwaInfo?.localPwaProject?.detected) return;
  if (!state.pwaInfo?.hasConfigKey) {
    toast("请先生成或保存本地 pwaConfigKey，再写入 .dev.vars", "warn");
    return;
  }
  const button = $("btnSyncPwaDevVars");
  await withPwaButtonBusy(button, "写入中…", async () => {
    try {
      const data = await api("/api/pwa/dev-vars/sync-key", { method: "POST", body: "{}" });
      const message = data.created
        ? "已创建 .dev.vars 并写入 PWA_CONFIG_KEY"
        : data.updated
          ? "已更新 .dev.vars 中的 PWA_CONFIG_KEY"
          : ".dev.vars 中的 PWA_CONFIG_KEY 已是最新";
      toast(message, "ok");
      await loadPwaConfig().catch(() => {});
    } catch (err) {
      toast("写入 .dev.vars 失败：" + err.message, "err");
    }
  });
});
$("btnSyncPwaWrangler").addEventListener("click", async () => {
  if (!state.pwaInfo?.localPwaProject?.detected) return;
  if (!state.status?.s3?.configured) {
    toast("请先在「云端」保存 S3/R2 配置，再同步 wrangler.jsonc", "warn");
    return;
  }
  const button = $("btnSyncPwaWrangler");
  await withPwaButtonBusy(button, "同步中…", async () => {
    try {
      const data = await api("/api/pwa/wrangler/sync", { method: "POST", body: "{}" });
      toast(
        data.changed
          ? `已同步 wrangler.jsonc：${data.bucketName} / ${data.vaultPrefix}`
          : "wrangler.jsonc 已与当前 S3 配置一致",
        "ok"
      );
      await loadPwaConfig().catch(() => {});
    } catch (err) {
      toast("同步 wrangler.jsonc 失败：" + err.message, "err");
    }
  });
});
$("pwaOnboardingCard").addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (target.closest("#btnTogglePwaOnboarding")) {
    state.pwaOnboardingExpanded = state.pwaOnboardingExpanded !== true;
    renderPwaOnboarding();
    return;
  }
  const actionButton = target.closest("[data-onboarding-action]");
  if (actionButton) {
    handlePwaOnboardingAction(actionButton.dataset.onboardingAction);
  }
});
$("btnClearPwaPassword").addEventListener("click", () => {
  if (!state.pwaDraft) return;
  capturePwaForm();
  state.pwaClearPassword = true;
  $("pwaNewPassword").value = "";
  $("pwaConfirmPassword").value = "";
  markPwaDirty();
  updatePwaPasswordUi();
});

setInterval(() => {
  if (document.visibilityState === "visible" && state.pwaInfo?.storageReady) {
    loadPwaApprovals({ silent: true }).catch(() => {});
  }
}, 30000);

// ---- Cloud Settings, Cache Prune & Pairing ----

$("chkAutoSyncStart").addEventListener("change", async (e) => {
  try {
    await api("/api/settings", {
      method: "POST",
      body: JSON.stringify({ autoSyncOnStart: e.target.checked })
    });
    toast(e.target.checked ? "已开启会话自动同步" : "已关闭会话自动同步", "ok");
  } catch (err) {
    toast(err.message, "err");
  }
});

$("selContextMode").addEventListener("change", async (e) => {
  const mode = e.target.value;
  try {
    await api("/api/settings", {
      method: "POST",
      body: JSON.stringify({ contextMode: mode })
    });
    if (state.status) state.status.contextMode = mode;
    toast(mode === "compact" ? "已切换为精简省流注入模式" : "已切换为完整上下文注入模式", "ok");
  } catch (err) {
    toast(err.message, "err");
  }
});

$("selAutoSyncInterval").addEventListener("change", async (e) => {
  const minutes = Number(e.target.value);
  try {
    await api("/api/settings", {
      method: "POST",
      body: JSON.stringify({ autoSyncIntervalMinutes: minutes })
    });
    toast(minutes > 0 ? `已设为每 ${minutes} 分钟静默检查同步` : "已关闭后台定时同步", "ok");
  } catch (err) {
    toast(err.message, "err");
  }
});

$("chkAutoSyncWrite").addEventListener("change", (e) => {
  state.autoSyncWrite = e.target.checked;
  localStorage.setItem("cs_auto_sync_write", String(state.autoSyncWrite));
  toast(state.autoSyncWrite ? "保存变更后将自动推送上云" : "已改为手动点击同步", "ok");
});

$("chkAutoInjectHandoffStart").addEventListener("change", async (e) => {
  try {
    const data = await api("/api/settings", {
      method: "POST",
      body: JSON.stringify({ autoInjectHandoffOnStart: e.target.checked })
    });
    if (data.status) state.status = data.status;
    const modalToggle = $("hoAutoInject");
    if (modalToggle) modalToggle.checked = e.target.checked;
    toast(
      e.target.checked ? "新对话将自动续上待接力快照" : "已关闭新对话自动续上待接力快照",
      "ok"
    );
  } catch (err) {
    e.target.checked = !e.target.checked;
    toast(err.message, "err");
  }
});

$("btnPruneCache").addEventListener("click", async () => {
  const ok = await confirmModal({
    title: "清理本地原图缓存",
    message: "仅会删除「已确认安全上传至云端」的本地原图缓存文件以释放磁盘空间。\n\n• 轻量缩略图与全部记忆元数据会完整保留\n• 未上传到云端的本地文件绝不会被删除\n• 以后点开灯箱或导出时会自动从云端重新按需拉取",
    confirmLabel: "安全清理缓存"
  });
  if (!ok) return;
  try {
    const res = await api("/api/cache/prune", { method: "POST", body: "{}" });
    toast(
      `已清理 ${res.removedBlobs} 个原图缓存，释放 ${formatBytes(res.freedBytes)}` +
      (res.keptUnsynced ? `（跳过 ${res.keptUnsynced} 个未同步文件）` : ""),
      "ok"
    );
    await refreshAll();
  } catch (e) {
    toast("清理失败：" + e.message, "err");
  }
});

document.querySelectorAll(".preset").forEach((btn) => {
  btn.addEventListener("click", () => {
    const p = btn.dataset.preset;
    if (p === "r2") {
      $("sEndpoint").value = "https://<ACCOUNT_ID>.r2.cloudflarestorage.com";
      $("sRegion").value = "auto";
      $("sPathStyle").checked = false;
    } else if (p === "oss") {
      $("sEndpoint").value = "https://oss-cn-hangzhou.aliyuncs.com";
      $("sRegion").value = "oss-cn-hangzhou";
      $("sPathStyle").checked = false;
    } else if (p === "cos") {
      $("sEndpoint").value = "https://cos.ap-shanghai.myqcloud.com";
      $("sRegion").value = "ap-shanghai";
      $("sPathStyle").checked = false;
    } else if (p === "minio") {
      $("sEndpoint").value = "http://127.0.0.1:9000";
      $("sRegion").value = "us-east-1";
      $("sPathStyle").checked = true;
    }
    toast(`已套用 ${p.toUpperCase()} 模板，请核对 Endpoint 与密钥`);
  });
});

$("btnSaveS3").addEventListener("click", async () => {
  try {
    await api("/api/s3/config", {
      method: "POST",
      body: JSON.stringify({
        deviceName: $("sDeviceName").value,
        endpoint: $("sEndpoint").value,
        bucket: $("sBucket").value,
        region: $("sRegion").value,
        prefix: $("sPrefix").value,
        forcePathStyle: $("sPathStyle").checked,
        accessKeyId: $("sAccessKey").value,
        secretAccessKey: $("sSecretKey").value
      })
    });
    $("sAccessKey").value = "";
    $("sSecretKey").value = "";
    toast("S3 配置已保存", "ok");
    await loadStatus();
    await loadPwaConfig().catch(() => {});
    await loadPwaApprovals({ silent: true }).catch(() => {});
  } catch (e) {
    toast(e.message, "err");
  }
});

$("btnTestS3").addEventListener("click", async () => {
  try {
    const { result } = await api("/api/s3/test", { method: "POST", body: "{}" });
    if (!result || result.ok === false) {
      throw new Error((result && result.message) || "连接失败");
    }
    $("syncFeedback").textContent = `${result.message} (${result.latencyMs}ms)`;
    toast(`连接成功 (${result.latencyMs}ms)`, "ok");
  } catch (e) {
    $("syncFeedback").textContent = "连接失败：" + e.message;
    toast("连接失败：" + e.message, "err");
  }
});

$("btnTogglePairMask").addEventListener("click", () => {
  $("pairCode").classList.toggle("revealed");
});

$("btnExportPair").addEventListener("click", async () => {
  try {
    const { pairingCode } = await api("/api/pairing/export", { method: "POST", body: "{}" });
    $("pairCode").value = pairingCode;
    toast("已生成配对码（悬停或点击显示/隐藏可查看）", "ok");
  } catch (e) {
    toast(e.message, "err");
  }
});

$("btnCopyPair").addEventListener("click", async () => {
  const val = $("pairCode").value.trim();
  if (!val) return toast("请先生成配对码", "warn");
  await navigator.clipboard.writeText(val);
  toast("配对码已复制到剪贴板", "ok");
});

$("btnImportPair").addEventListener("click", async () => {
  const pairingCode = $("pairCode").value.trim();
  if (!pairingCode) return toast("请先粘贴另一台电脑的配对码", "warn");
  try {
    await api("/api/pairing/import", {
      method: "POST",
      body: JSON.stringify({ pairingCode, syncNow: true })
    });
    $("pairCode").value = "";
    toast("配对并同步成功！", "ok");
    await refreshAll();
    await loadPwaConfig().catch(() => {});
    await loadPwaApprovals({ silent: true }).catch(() => {});
  } catch (e) {
    toast("导入失败：" + e.message, "err");
  }
});

// ---- Console 2.0: Spatial Overview Hub, Expression Studio & Voice Reverse-Analysis ----

const VOICE_MODE_HINTS = {
  manual: "仅点击语音胶囊播放",
  emotional: "撒娇、开心、惊讶或深夜柔声时自动响起",
  probability: "按下方设定几率随机自动播报",
  always: "每条回复完成后自动合成并播放"
};

const EQ_WAVE_PROFILE = [
  34, 62, 48, 86, 40, 74, 96, 56, 44, 78, 60, 92, 50, 70,
  84, 46, 68, 90, 54, 76, 42, 82, 64, 52, 72, 46, 58, 32
];

function ensureEqualizerBars(wrap) {
  if (!wrap || wrap.dataset.eqBuilt === "1") return;
  const host = wrap.querySelector(".eq-bars");
  if (!host) return;
  wrap.dataset.eqBuilt = "1";
  host.innerHTML = EQ_WAVE_PROFILE.map((h, i) => {
    const toneClass = i % 3 === 1 ? " is-alt" : i % 4 === 3 ? " is-peak" : "";
    const dur = (0.68 + ((i * 19) % 7) * 0.08).toFixed(2);
    const delay = (((i * 13) % 9) * 0.07).toFixed(2);
    return `<span class="eq-bar${toneClass}" data-bar-idx="${i}" style="--bar-h:${h}%;--bar-dur:${dur}s;--bar-delay:${delay}s"></span>`;
  }).join("");
  const input = wrap.querySelector("input[type='range']");
  if (input) {
    const startDrag = () => wrap.classList.add("is-dragging");
    const endDrag = () => wrap.classList.remove("is-dragging");
    input.addEventListener("pointerdown", startDrag);
    window.addEventListener("pointerup", endDrag);
    input.addEventListener("blur", endDrag);
  }
}

function updateRangeFill(input) {
  if (!input) return;
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const val = Number(input.value || 0);
  const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
  input.style.setProperty("--pct", `${pct}%`);
  const wrap = input.closest(".eq-range-wrap");
  if (wrap) {
    ensureEqualizerBars(wrap);
    wrap.style.setProperty("--pct", `${pct}%`);
    const bars = wrap.querySelectorAll(".eq-bar");
    const total = bars.length;
    bars.forEach((bar, idx) => {
      const barPct = total > 1 ? (idx / (total - 1)) * 100 : 0;
      bar.classList.toggle("is-lit", pct > 0 && barPct <= pct + 0.5);
    });
  }
}

function getStickerTierLabel(prob) {
  if (prob <= 0) return "已关闭";
  if (prob < 30) return "克制偶尔";
  if (prob < 66) return "自然适中";
  return "活跃可爱";
}

function syncExpressionControlsFromDraft() {
  const expr = state.pwaDraft?.expression || {
    stickerProbability: 45,
    voiceAutoMode: "manual",
    voiceAutoProbability: 60,
    stageDirectionLevel: "none",
    replyCadence: "burst",
    replyLength: "medium",
    emojiPolicy: "minimal",
    autoMemorySensitivity: "high",
    proactiveDailyCap: 2,
    quietHoursStart: "23:30",
    quietHoursEnd: "08:30"
  };
  const stickerEl = $("exprStickerProb");
  if (stickerEl) {
    stickerEl.value = String(expr.stickerProbability);
    updateRangeFill(stickerEl);
  }
  if ($("exprStickerProbVal")) $("exprStickerProbVal").textContent = `${expr.stickerProbability}%`;
  if ($("exprStickerTier")) $("exprStickerTier").textContent = getStickerTierLabel(expr.stickerProbability);

  const voiceProbEl = $("exprVoiceProb");
  if (voiceProbEl) {
    voiceProbEl.value = String(expr.voiceAutoProbability);
    updateRangeFill(voiceProbEl);
  }
  if ($("exprVoiceProbVal")) $("exprVoiceProbVal").textContent = `${expr.voiceAutoProbability}%`;
  if ($("exprVoiceModeHint")) {
    $("exprVoiceModeHint").textContent = VOICE_MODE_HINTS[expr.voiceAutoMode] || VOICE_MODE_HINTS.manual;
  }

  document.querySelectorAll("#exprVoiceModeGroup .seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.exprVoiceMode === expr.voiceAutoMode);
  });
  document.querySelectorAll("#exprStageGroup .seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.exprStage === expr.stageDirectionLevel);
  });
  document.querySelectorAll("#exprCadenceGroup .seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.exprCadence === (expr.replyCadence || "burst"));
  });
  document.querySelectorAll("#exprLengthGroup .seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.exprLength === (expr.replyLength || "medium"));
  });
  document.querySelectorAll("#exprEmojiGroup .seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.exprEmoji === (expr.emojiPolicy || "minimal"));
  });
  document.querySelectorAll("#exprMemoryGroup .seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.exprMemory === expr.autoMemorySensitivity);
  });
  const probBlock = $("exprVoiceProbBlock");
  if (probBlock) {
    probBlock.style.opacity = expr.voiceAutoMode === "probability" ? "1" : "0.58";
  }
  if ($("exprProactiveCap")) {
    $("exprProactiveCap").value = String(expr.proactiveDailyCap);
    syncNativeSelect($("exprProactiveCap"));
  }
  if ($("exprQuietStart")) $("exprQuietStart").value = expr.quietHoursStart || "23:30";
  if ($("exprQuietEnd")) $("exprQuietEnd").value = expr.quietHoursEnd || "08:30";

  const wp = state.pwaDraft?.webPush || {
    enabled: false,
    vapidPublicKey: "",
    hasPrivateKey: false,
    cooldownMinutes: 300,
    timezoneOffsetMinutes: 480
  };
  if ($("pwaWebPushEnabled")) $("pwaWebPushEnabled").checked = Boolean(wp.enabled);
  if ($("pwaWebPushCooldown")) {
    $("pwaWebPushCooldown").value = String(wp.cooldownMinutes || 300);
    syncNativeSelect($("pwaWebPushCooldown"));
  }
  if ($("pwaWebPushTimezone")) {
    $("pwaWebPushTimezone").value = String(wp.timezoneOffsetMinutes ?? 480);
    syncNativeSelect($("pwaWebPushTimezone"));
  }
  renderDesktopWebPushUi();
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
      ${endpoints.map((ep) => `<label><input type="checkbox" value="${esc(ep.id)}"
        ${policy.allowedEndpointIds?.[purpose]?.includes(ep.id) ? "checked" : ""}>
        ${esc(ep.name)} · ${esc(ep.model || ep.id)}${ep.enabled === false ? "（已停用）" : ""}</label>`).join("")}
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

function renderDesktopWebPushUi() {
  const wp = state.pwaDraft?.webPush;
  const ready = Boolean(wp?.vapidPublicKey && wp?.hasPrivateKey);
  const subCount = Number(state.desktopPushStatus?.subscriptionCount || 0);
  const badge = $("pwaWebPushStatusBadge");
  if (badge) {
    if (!ready) {
      badge.textContent = "未生成密钥";
      badge.className = "badge";
    } else if (wp?.enabled && subCount > 0) {
      badge.textContent = `已就绪 · ${subCount} 台设备`;
      badge.className = "badge ok";
    } else if (wp?.enabled) {
      badge.textContent = "待手机订阅";
      badge.className = "badge core";
    } else {
      badge.textContent = `已生成密钥 · ${subCount} 台设备`;
      badge.className = "badge topic";
    }
  }
  const stateEl = $("pwaWebPushVapidState");
  if (stateEl) {
    if (!ready) {
      stateEl.textContent =
        "尚未生成 VAPID 推送密钥对。点击下方按钮一键生成并加密保存到 R2，然后在手机 PWA「我的」页开启订阅。";
    } else {
      const pubPreview = `${wp.vapidPublicKey.slice(0, 14)}…${wp.vapidPublicKey.slice(-6)}`;
      const devList = (state.desktopPushStatus?.devices || [])
        .map((d) => (d.deviceLabel || "移动设备") + " · " + (d.personaIds?.join("、") || d.personaId || "未绑定，需重新确认"))
        .join("、");
      stateEl.textContent =
        `VAPID 公钥已就绪（${pubPreview}，私钥仅加密留存 R2）· 当前已订阅 ${subCount} 台设备` +
        (devList ? `（${devList}）` : "（请到手机独立 PWA「我的」页打开推送开关）");
    }
  }
  const testBtn = $("btnTestDesktopWebPush");
  if (testBtn) testBtn.disabled = !ready;
}

async function loadDesktopPushSubscribers({ silent = true } = {}) {
  try {
    const data = await api("/api/pwa/push/status");
    state.desktopPushStatus = {
      subscriptionCount: Number(data.subscriptionCount || 0),
      devices: Array.isArray(data.devices) ? data.devices : []
    };
    renderDesktopWebPushUi();
    if (!silent) toast(`已同步推送订阅列表：共 ${state.desktopPushStatus.subscriptionCount} 台设备`, "ok");
  } catch (err) {
    if (!silent) toast("读取推送订阅失败：" + err.message, "err");
  }
}

function getActivePersonaForUi() {
  return state.personas.find((p) => p.id === state.activePersonaId) || state.personas[0] || null;
}

function renderLiveCompanionPreview(pulse = false) {
  const host = $("liveCompanionPreview");
  if (!host) return;
  const persona = state.personas.find(p => p.id === state.behaviorId) || getActivePersonaForUi();
  const displayName = persona?.displayName || persona?.name || "角色预览";
  const avatarAsset = persona?.avatarAssetId
    ? state.heroAssets.find((a) => a.id === persona.avatarAssetId) ||
      state.assets.find((a) => a.id === persona.avatarAssetId)
    : null;
  const avatarHtml = avatarAsset
    ? `<img src="${assetThumbUrl(avatarAsset.id)}" alt="${esc(displayName)}" />`
    : esc(displayName.slice(0, 1));
  const globalExpr = state.pwaDraft?.expression || {
    stickerProbability: 45,
    voiceAutoMode: "manual",
    voiceAutoProbability: 60,
    stageDirectionLevel: "none",
    replyCadence: "burst",
    replyLength: "medium",
    emojiPolicy: "minimal",
    autoMemorySensitivity: "high",
    proactiveDailyCap: 2,
    quietHoursStart: "23:30",
    quietHoursEnd: "08:30"
  };
  const expr = { ...globalExpr, ...globalExpr.personas?.[state.behaviorId] };
  const base = state.pwaDraft?.tts || {};
  const tts = { ...base, voiceId: base.personaVoices?.[state.behaviorId]?.voiceId || base.voiceId };
  expr.proactiveDailyCap = expr.proactiveEnabled === false || !state.pwaDraft?.webPush?.enabled
    ? 0 : Math.min(globalExpr.proactiveDailyCap, expr.proactiveDailyCap);

  let stageLine = "";
  if (expr.stageDirectionLevel === "concise") {
    stageLine = "（微微歪头）";
  } else if (expr.stageDirectionLevel === "balanced") {
    stageLine = "（轻轻晃着猫耳，凑近屏幕眉眼弯弯地看向你）";
  } else if (expr.stageDirectionLevel === "vivid") {
    stageLine = "（耳朵尖微微发红，毛茸茸的大尾巴在身后开心地轻轻晃成一朵小扇子，凑近你压低声音）";
  }
  const replyText =
    expr.stageDirectionLevel === "none"
      ? expr.replyCadence === "burst"
        ? "声线和偏好我都记好啦\n今晚准备先忙正事，还是先陪我聊会儿？"
        : "声线和偏好我都记好啦，今晚准备先忙正事还是先聊会儿？"
      : expr.stageDirectionLevel === "concise"
        ? "嗯，声音和偏好我都记住啦，今晚也陪你把剩下的收尾做完。"
        : "哼……新的声线和表达节奏我都收好啦，不管在电脑还是手机上都会照着你喜欢的样子陪你哦～";

  const sampleSticker = (state.assets || []).find(
    (a) => a.category === "stickers" && isImageAsset(a) && (a.hasThumb || a.cachedLocally)
  );
  const stickerHtml =
    expr.stickerProbability > 0
      ? `<div class="preview-sticker-row">
          ${sampleSticker ? `<img class="preview-sticker-thumb" src="${assetThumbUrl(sampleSticker.id)}" alt="表情包预览" />` : `<span class="ui-ico-tile">${uiIcon("smile", 15)}</span>`}
          <div style="min-width:0;flex:1">
            <div style="font-size:11.5px;font-weight:700">表情包触发概率 · ${expr.stickerProbability}%</div>
            <div class="muted" style="font-size:10.5px">${esc(getStickerTierLabel(expr.stickerProbability))}${sampleSticker ? ` · 示例来自当前表情库` : " · 从情绪词匹配发送"}</div>
          </div>
        </div>`
      : `<div class="muted" style="font-size:11px">表情包发送已关闭（0%），回复保持纯净文字。</div>`;

  const voiceBadge = !tts.enabled
    ? "语音未开启"
    : expr.voiceAutoMode === "always"
      ? "每条自动播报"
      : expr.voiceAutoMode === "emotional"
        ? "高情绪自动响起"
        : expr.voiceAutoMode === "probability"
          ? `${expr.voiceAutoProbability}% 几率自动读`
          : "点击胶囊播放";

  const memLabel =
    expr.autoMemorySensitivity === "low"
      ? "记忆：仅里程碑"
      : expr.autoMemorySensitivity === "medium"
        ? "记忆：适中"
        : "记忆：高敏温柔";

  host.innerHTML = `
    <div class="preview-head">
      <div class="preview-persona">
        <div class="preview-avatar"><div class="preview-avatar-inner">${avatarHtml}</div></div>
        <div style="min-width:0">
          <div style="font-size:13px;font-weight:700;display:flex;align-items:center;gap:6px">
            <span>${esc(displayName)}</span>
            <span class="status-dot ok" title="实时预览"></span>
          </div>
          <div class="muted" style="font-size:10.5px">实时伴侣表达预览 · 随滑块即时变化</div>
        </div>
      </div>
      <span class="badge topic">Live</span>
    </div>
    <div class="preview-bubble${pulse ? " is-pulsing" : ""}">
      ${stageLine ? `<div class="preview-stage">${esc(stageLine)}</div>` : ""}
      <div>${esc(replyText).replace(/\n/g, "<br />")}</div>
      ${stickerHtml}
      <div class="preview-voice-capsule">
        <span class="preview-voice-dot">${uiIcon("play", 10)}</span>
        <span class="preview-voice-wave" aria-hidden="true">
          <span style="height:5px"></span><span style="height:11px"></span><span style="height:14px"></span><span style="height:8px"></span><span style="height:12px"></span><span style="height:6px"></span>
        </span>
        <span class="mono" style="font-size:10.5px;color:var(--accent-soft)">${esc(tts.voiceId || "Leda")}</span>
        <span class="badge" style="font-size:9.5px;padding:1px 6px">${esc(voiceBadge)}</span>
      </div>
    </div>
    <div class="preview-meta-chips">
      <span class="badge">${esc(memLabel)}</span>
      <span class="badge">情绪导演：${esc(tts.emotionMode === "llm" ? "LLM 精细" : tts.emotionMode === "off" ? "关闭" : "本地零延迟")}</span>
      <span class="badge">主动上限 ${expr.proactiveDailyCap}/天 · 免打扰 ${esc(expr.quietHoursStart)}–${esc(expr.quietHoursEnd)}</span>
    </div>
  `;
}

function getSpatialReadinessSteps() {
  const s3Ok = Boolean(state.status?.s3?.configured);
  const draft = state.pwaDraft;
  const primary = draft?.llm?.primary;
  const llmOk = Boolean(primary?.enabled && primary?.baseUrl && primary?.model && (primary?.hasStoredKey || primary?.apiKey));
  const tts = draft?.tts;
  const voiceOk = Boolean(tts?.enabled && (tts?.hasStoredKey || tts?.apiKey));
  const exprOk = Boolean(state.pwaInfo?.remoteExists);
  return [
    { id: "cloud", num: 1, title: "云端存储", sub: s3Ok ? "R2 / S3 已连接" : "绑定对象存储", done: s3Ok, tab: "cloud" },
    { id: "llm", num: 2, title: "云端模型", sub: llmOk ? (primary?.model || "已就绪") : "配置主备 LLM", done: llmOk, tab: "pwa" },
    { id: "voice", num: 3, title: "语音声线", sub: voiceOk ? (tts?.voiceId || "已启用") : "反推/捏制声线", done: voiceOk, tab: "voice" },
    { id: "expr", num: 4, title: "表达偏好", sub: exprOk ? "已加密同步" : "保存推送手机端", done: exprOk, tab: "voice" }
  ];
}

function renderSpatialStepper() {
  const bar = $("spatialStepperBar");
  if (!bar) return;
  const steps = getSpatialReadinessSteps();
  const firstPending = steps.find((s) => !s.done)?.id || "";
  bar.innerHTML = `<div class="stepper-track">${steps
    .map((s) => {
      const cls = s.done ? "is-done" : s.id === firstPending ? "is-current" : "";
      return `<button type="button" class="stepper-pill ${cls}" data-jump-tab="${s.tab}">
        <span class="stepper-num">${s.done ? uiIcon("check", 11) : s.num}</span>
        <span class="stepper-copy">
          <span class="stepper-title">${esc(s.title)}</span>
          <span class="stepper-sub">${esc(s.sub)}</span>
        </span>
      </button>`;
    })
    .join("")}</div>`;
  bar.querySelectorAll("[data-jump-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.jumpTab));
  });
}

function renderSidebarPersonaMini() {
  const box = $("sidebarPersonaMini");
  if (!box) return;
  const p = getActivePersonaForUi();
  if (!p) {
    box.innerHTML = "";
    return;
  }
  const avatarAsset = p.avatarAssetId
    ? state.heroAssets.find((a) => a.id === p.avatarAssetId) || state.assets.find((a) => a.id === p.avatarAssetId)
    : null;
  const name = p.displayName || p.name;
  const rel = p.relationship || {};
  const stage = rel.stage || "亲密伴侣";
  const closeness = Number.isFinite(rel.closeness) ? rel.closeness : 68;
  box.innerHTML = `
    <div class="sidebar-mini-card" id="btnSidebarMiniPersona" title="点击查看人设详情">
      <div class="sidebar-mini-avatar">${avatarAsset ? `<img src="${assetThumbUrl(avatarAsset.id)}" alt="${esc(name)}" />` : esc(name.slice(0, 1))}</div>
      <div class="sidebar-mini-meta">
        <div class="sidebar-mini-name">${esc(name)}</div>
        <div class="sidebar-mini-sub">${esc(stage)} · 亲密度 ${closeness}</div>
      </div>
    </div>
  `;
  $("btnSidebarMiniPersona")?.addEventListener("click", () => switchTab("personas"));
}

function renderConsoleOverview() {
  syncMirroredCounts();
  renderSidebarPersonaMini();
  renderSpatialStepper();

  const hero = $("overviewHero");
  const readiness = $("overviewReadiness");
  const grid = $("overviewHubGrid");
  if (!hero || !readiness || !grid) return;

  const p = getActivePersonaForUi();
  const name = p?.displayName || p?.name || "尚未创建人设";
  const avatarAsset = p?.avatarAssetId
    ? state.heroAssets.find((a) => a.id === p.avatarAssetId) || state.assets.find((a) => a.id === p.avatarAssetId)
    : null;
  const rel = p?.relationship || {};
  const stage = rel.stage || "伴侣羁绊";
  const closeness = Number.isFinite(rel.closeness) ? rel.closeness : 68;
  const s3Ok = Boolean(state.status?.s3?.configured);
  const lastSync = state.status?.lastSyncAt ? formatRelTime(state.status.lastSyncAt) : "尚未同步";

  hero.innerHTML = `
    <div class="overview-hero-row">
      <div class="overview-hero-left">
        <div class="avatar-ring" id="btnOverviewAvatar" title="前往人设卡">
          <div class="avatar-inner">${avatarAsset ? `<img src="${assetThumbUrl(avatarAsset.id)}" alt="${esc(name)}" />` : esc(name.slice(0, 1))}</div>
        </div>
        <div class="hero-meta">
          <div class="hero-name">
            <span>${esc(name)}</span>
            <span class="badge core">${esc(stage)} · ${closeness}</span>
            <span class="badge ${s3Ok ? "ok" : ""}">${s3Ok ? "云端在线" : "本地模式"}</span>
          </div>
          <div class="hero-desc">${esc(p?.description || "跨设备云端伴侣空间 · 人设、记忆、表情包、声线与表达习惯统一加密漫游")}</div>
        </div>
      </div>
      <div class="overview-hero-metrics">
        <span class="overview-pill">${uiIcon("cloud", 12)} 上次同步：${esc(lastSync)}</span>
        <button type="button" class="btn-primary btn-sm" data-overview-jump="voice">进入声音与表达工坊</button>
      </div>
    </div>
  `;
  $("btnOverviewAvatar")?.addEventListener("click", () => switchTab("personas"));
  hero.querySelectorAll("[data-overview-jump]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.overviewJump));
  });

  const steps = getSpatialReadinessSteps();
  const doneCount = steps.filter((s) => s.done).length;
  const pct = Math.round((doneCount / steps.length) * 100);
  readiness.innerHTML = `
    <div class="overview-readiness-head">
      <strong class="title-with-ico">${uiTile("sparkles", 12, "sm")}<span>空间就绪进度</span></strong>
      <span class="muted mono" style="font-size:11.5px">${doneCount} / ${steps.length} 已就绪 (${pct}%)</span>
    </div>
    <div class="readiness-bar-track"><div class="readiness-bar-fill" style="width:${pct}%"></div></div>
    <div class="readiness-steps-grid">
      ${steps
        .map(
          (s) => `<button type="button" class="stepper-pill ${s.done ? "is-done" : ""}" data-overview-jump="${s.tab}">
            <span class="stepper-num">${s.done ? uiIcon("check", 11) : s.num}</span>
            <span class="stepper-copy">
              <span class="stepper-title">${esc(s.title)}</span>
              <span class="stepper-sub">${esc(s.sub)}</span>
            </span>
          </button>`
        )
        .join("")}
    </div>
  `;
  readiness.querySelectorAll("[data-overview-jump]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.overviewJump));
  });

  const memCount = state.memories?.length ?? Number($("cntMemories")?.textContent || 0);
  const assetCount = state.assets?.length ?? Number($("cntAssets")?.textContent || 0);
  const stickerCount = (state.assets || []).filter((a) => a.category === "stickers").length;
  const expr = state.pwaDraft?.expression || { stickerProbability: 45, voiceAutoMode: "manual", stageDirectionLevel: "none", replyCadence: "burst" };
  const tts = state.pwaDraft?.tts;
  const ttsModelLabel =
    tts?.model?.trim() ||
    (tts?.provider === "openai-tts"
      ? "tts-1"
      : tts?.provider === "qwen-tts"
        ? "qwen3-tts-instruct-flash"
        : "gemini-3.8-flash-tts");
  const ttsDirectorLabel =
    tts?.emotionMode === "llm" ? "LLM导演" : tts?.emotionMode === "off" ? "关闭导演" : "本地导演";
  const voiceSummary = tts?.enabled ? `${ttsModelLabel} · ${ttsDirectorLabel}` : "待开启";
  const pendingCount = state.pwaPendingCount || 0;

  const tiles = [
    {
      tab: "personas",
      icon: "heart",
      title: "人设与羁绊",
      badge: `${state.personas.length} 张卡`,
      metric: esc(name),
      desc: "管理多套人设卡、版本快照、亲密度关系与工作区专属绑定。",
      foot: "打开人设工作区"
    },
    {
      tab: "memories",
      icon: "book",
      title: "记忆与跨端接力",
      badge: state.handoff && isHandoffActive(state.handoff) ? "有待接力" : "已对齐",
      metric: `${memCount} 条`,
      desc: "L0/L1/L2 分层独立记忆库与一键 AI 接力快照，支持全文检索与回忆时间轴。",
      foot: "查看记忆时间轴"
    },
    {
      tab: "assets",
      icon: "image",
      title: "分类资源与表情包",
      badge: `${stickerCount} 张表情`,
      metric: `${assetCount} 项`,
      desc: "衣橱立绘、情绪表情包与自定义大类收纳架，支持批量 AI 自动分类。",
      foot: "进入分类画廊"
    },
    {
      tab: "voice",
      icon: "wave",
      title: "参考音频反推 & 声线工坊",
      badge: tts?.enabled ? "云端就绪" : "待配置",
      metric: esc(voiceSummary),
      desc: "上传 5~15 秒参考干声 AI 反推声线画像，一键驱动 Gemini 3.8 捏声与情绪导演。",
      foot: "进入声音工坊"
    },
    {
      tab: "voice",
      icon: "sliders",
      title: "角色表达与概率控制",
      badge: expr.stageDirectionLevel === "vivid" ? "小剧场" : expr.stageDirectionLevel === "balanced" ? "自然平衡" : expr.stageDirectionLevel === "concise" ? "极少轻描" : "纯聊天",
      metric: `表情 ${expr.stickerProbability}%`,
      desc: `语音策略：${VOICE_MODE_HINTS[expr.voiceAutoMode] || "手动播放"} · 实时伴侣回复预览。`,
      foot: "调校表达偏好"
    },
    {
      tab: "pwa",
      icon: "phone",
      title: "移动端 PWA 与审批",
      badge: pendingCount > 0 ? `${pendingCount} 待处理` : (state.pwaInfo?.remoteExists ? "已加密同步" : "待初始化"),
      metric: state.pwaDraft?.llm?.primary?.model || "未配置模型",
      desc: "离线二维码入口、AES-256-GCM 加密配置、主备模型容灾与手机端二次审批队列。",
      foot: "管理移动端 PWA"
    }
  ];

  grid.innerHTML = tiles
    .map(
      (t) => `<button type="button" class="hub-tile" data-overview-jump="${t.tab}">
        <div class="hub-tile-head">
          <span class="hub-tile-title">${uiTile(t.icon, 13, "sm")}<span>${esc(t.title)}</span></span>
          <span class="badge">${esc(t.badge)}</span>
        </div>
        <div class="hub-tile-metric">${t.metric}</div>
        <div class="hub-tile-desc">${esc(t.desc)}</div>
        <div class="hub-tile-foot"><span>${esc(t.foot)}</span><span class="hub-tile-arrow">${uiIcon("arrowRight", 12)}</span></div>
      </button>`
    )
    .join("");
  grid.querySelectorAll("[data-overview-jump]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.overviewJump));
  });
}

// ---- Reference Audio Reverse-Analysis Pod ----

function clearVoiceAnalyzeSelection() {
  if (state.voiceAnalyzeFile?.objectUrl) {
    URL.revokeObjectURL(state.voiceAnalyzeFile.objectUrl);
  }
  state.voiceAnalyzeFile = null;
  const dz = $("voiceAnalyzeDropzone");
  if (dz) dz.classList.remove("has-file", "is-analyzing");
  if ($("voiceAnalyzeFileLabel")) $("voiceAnalyzeFileLabel").textContent = "拖拽参考音频到这里，或点击选择片段";
  if ($("voiceAnalyzeFileMeta")) {
    $("voiceAnalyzeFileMeta").textContent = "支持 WAV / MP3 / M4A / OGG / WebM · 建议 5–15 秒清晰人声（≤ 4 MB）";
  }
  const audio = $("voiceAnalyzePreviewAudio");
  if (audio) {
    audio.pause();
    audio.removeAttribute("src");
    audio.style.display = "none";
  }
  if ($("btnAnalyzeVoiceClip")) $("btnAnalyzeVoiceClip").disabled = true;
  if ($("btnCloneClipToQwen")) $("btnCloneClipToQwen").disabled = true;
  if ($("btnClearVoiceClip")) $("btnClearVoiceClip").style.display = "none";
  if ($("voiceAnalyzeInput")) $("voiceAnalyzeInput").value = "";
}

function loadVoiceAnalyzeFile(file) {
  if (!file) return;
  if (file.size > 4.2 * 1024 * 1024) {
    toast("参考音频不能超过 4 MB，建议截取 5~15 秒清晰人声片段", "warn");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const dataUrl = String(reader.result || "");
    const comma = dataUrl.indexOf(",");
    const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
    if (state.voiceAnalyzeFile?.objectUrl) URL.revokeObjectURL(state.voiceAnalyzeFile.objectUrl);
    const objectUrl = URL.createObjectURL(file);
    state.voiceAnalyzeFile = {
      name: file.name,
      size: file.size,
      mimeType: file.type || "audio/wav",
      base64,
      objectUrl
    };
    const dz = $("voiceAnalyzeDropzone");
    if (dz) dz.classList.add("has-file");
    if ($("voiceAnalyzeFileLabel")) $("voiceAnalyzeFileLabel").textContent = file.name;
    if ($("voiceAnalyzeFileMeta")) {
      $("voiceAnalyzeFileMeta").textContent = `${formatBytes(file.size)} · ${state.voiceAnalyzeFile.mimeType} · 已就绪，可先试听或点击 AI 反推`;
    }
    const audio = $("voiceAnalyzePreviewAudio");
    if (audio) {
      audio.src = objectUrl;
      audio.style.display = "";
    }
    if ($("btnAnalyzeVoiceClip")) $("btnAnalyzeVoiceClip").disabled = false;
    if ($("btnCloneClipToQwen")) $("btnCloneClipToQwen").disabled = false;
    if ($("btnClearVoiceClip")) $("btnClearVoiceClip").style.display = "";
  };
  reader.onerror = () => toast("读取音频文件失败，请重试", "err");
  reader.readAsDataURL(file);
}

function renderVoiceAnalyzeResult(res) {
  const box = $("voiceAnalyzeResultBox");
  if (!box) return;
  if (!res || !res.ok) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  if ($("voiceAnalyzeTags")) {
    const tags = Array.isArray(res.tags) && res.tags.length ? res.tags : ["清甜", "自然对话感"];
    $("voiceAnalyzeTags").innerHTML = tags.map((t) => `<span class="badge topic">${esc(t)}</span>`).join("");
  }
  if ($("voiceAnalyzeMetaBadge")) {
    $("voiceAnalyzeMetaBadge").textContent = `推荐基准：${res.recommendedPrebuilt || "Leda"} · ${res.latencyMs || 0} ms`;
  }
  if ($("voiceAnalyzeSummary")) $("voiceAnalyzeSummary").textContent = res.summary || "";
  if ($("voiceAnalyzeDesignText")) $("voiceAnalyzeDesignText").textContent = res.voiceDesignPrompt || "";
  if ($("voiceAnalyzeStyleText")) $("voiceAnalyzeStyleText").textContent = res.baseStyle || "";
  if ($("voiceAnalyzeRemixText")) {
    $("voiceAnalyzeRemixText").textContent = `[基准 ${res.recommendedPrebuilt || "Leda"}] ${res.remixInstruction || ""}`;
  }
}

function applyStudioVoice(patch) {
  const id = state.behaviorId;
  if (!id) {
    if (patch.provider && patch.provider !== $("pwaTtsProvider").value) {
      toast("当前引擎已变化，请重新加载声线列表", "warn");
      return false;
    }
    if (patch.voiceId) $("pwaTtsVoiceId").value = patch.voiceId;
    if (patch.model) $("pwaTtsModel").value = patch.model;
    if (patch.baseStyle) $("pwaTtsBaseStyle").value = patch.baseStyle;
    return;
  }
  const tts = state.pwaDraft.tts;
  const current = tts.personaVoices[id] || {};
  tts.personaVoices[id] = { ...current, ...patch };
  renderPersonaVoicesEditor();
  renderBehaviorScope();
}

function renderBehaviorScope() {
  const picker = $("behaviorPersona");
  if (!picker || !state.pwaDraft?.expression) return;
  if (!state.personas.some(p => p.id === state.behaviorId)) state.behaviorId = "";
  picker.innerHTML = '<option value="">全局默认与限制</option>' + state.personas.map(p =>
    `<option value="${esc(p.id)}">${esc(p.displayName || p.name || p.id)}</option>`).join("");
  picker.value = state.behaviorId;
  enhanceNativeSelect(picker);
  const id = state.behaviorId;
  $("tab-voice").classList.toggle("editing-role", !!id);
  $("behaviorHint").textContent = id
    ? "仅修改所选角色。未单独设置的项目跟随全局，保存后跨设备生效。"
    : "在左侧选择角色，分别设置声线、表达和主动推送。全局限制对所有角色生效。";
  for (const row of $("pwaPersonaVoicesList").querySelectorAll("[data-pv-persona]")) {
    row.hidden = row.dataset.pvPersona !== id;
  }
  if (!id) return;
  const draft = state.pwaDraft;
  const defaults = draft.expression;
  const role = defaults.personas?.[id] || {};
  const value = { ...defaults, ...role };
  const choice = (key, title, entries, selected) =>
    `<label class="field">${title}<select data-behavior="${key}">${entries.map(([v,label]) =>
      `<option value="${v}" ${v === selected ? "selected" : ""}>${label}</option>`).join("")}</select></label>`;
  const range = (key,title) =>
    `<label class="expr-slider-block"><span class="row between"><span class="expr-label">${title}</span>
      <output class="expr-val-pill">${Number(value[key])}%</output></span>
      <input type="range" min="0" max="100" step="1" data-behavior="${key}" value="${Number(value[key])}"></label>`;
  const head = (title,keys) => `<div class="row between"><strong>${title}</strong>
    <span class="badge ${keys.some(k=>role[k]!==undefined) ? "topic" : ""}">${keys.some(k=>role[k]!==undefined) ? "已自定义" : "跟随全局"}</span>
    <button type="button" class="btn-ghost btn-sm" data-reset-keys="${keys.join(",")}">恢复全局设置</button></div>`;
  $("role-expression").innerHTML = head("角色表达",["stickerProbability","voiceAutoMode","voiceAutoProbability","stageDirectionLevel","replyCadence","replyLength","emojiPolicy"]) +
    range("stickerProbability","表情包触发概率") + range("voiceAutoProbability","自动朗读概率") +
    `<div class="grid2">${choice("voiceAutoMode","语音朗读",[["manual","仅手动"],["always","每条朗读"],["probability","按概率"],["emotional","高情绪时按概率"]],value.voiceAutoMode)}
    ${choice("stageDirectionLevel","括号动作",[["none","纯聊天（禁括号）"],["concise","极少轻描"],["balanced","自然平衡"],["vivid","小剧场"]],value.stageDirectionLevel)}</div>
    <div class="grid2">${choice("replyCadence","消息气泡节奏",[["burst","自然连发"],["single","单条消息"]],value.replyCadence || "burst")}
    ${choice("replyLength","回复篇幅",[["short","简短轻快"],["medium","自然适中"],["free","自由展开"]],value.replyLength || "medium")}</div>
    ${choice("emojiPolicy","系统 Emoji 控制",[["ban","完全禁用"],["minimal","克制极少"],["allow","自由使用"]],value.emojiPolicy || "minimal")}
    <div class="muted">朗读概率仅用于两种概率模式。设备端的手动播放偏好优先。独立概率按每轮抽取，抽中后模型仍可根据语境不发送。</div>`;
  $("role-push").innerHTML = head("角色主动推送",["proactiveEnabled","proactiveDailyCap","cooldownMinutes","quietHoursStart","quietHoursEnd"]) +
    `<div class="muted">全局${draft.webPush.enabled ? "已开启" : "已关闭"} · 每天共 ${defaults.proactiveDailyCap} 条 · 间隔至少 ${draft.webPush.cooldownMinutes} 分钟 · 勿扰 ${esc(defaults.quietHoursStart)}–${esc(defaults.quietHoursEnd)}</div>
    ${choice("proactiveEnabled","定时主动消息",[["","跟随原有订阅"],["true","允许"],["false","关闭"]],String(role.proactiveEnabled ?? ""))}
    <div class="grid2">
    <label class="field">角色每日上限（条）<input type="number" min="0" max="5" data-behavior="proactiveDailyCap" value="${Number(value.proactiveDailyCap)}"></label>
    <label class="field">最小间隔（分钟）<input type="number" min="0" max="1440" data-behavior="cooldownMinutes" value="${Number(role.cooldownMinutes ?? draft.webPush.cooldownMinutes)}"></label>
    ${["quietHoursStart","quietHoursEnd"].map((k,i)=>`<label class="field">额外勿扰${i?"结束":"开始"}<input type="time" data-behavior="${k}" value="${esc(role[k] || "00:00")}"></label>`).join("")}
    </div><div class="muted">以更严格的限制为准，额外勿扰起止相同表示不追加限制。只向手机端明确绑定此角色的设备发送。</div>`;
  for (const pane of [$("role-expression"), $("role-push")]) {
    enhanceAllNativeSelects(pane);
    const update = (event) => {
      const input = event.target;
      const key = input.dataset.behavior;
      if (!key) return;
      const map = defaults.personas ||= {};
      const entry = map[id] ||= {};
      if (input.type === "range" || input.type === "number") {
        if (input.value === "") delete entry[key];
        else entry[key] = Math.min(Number(input.max),Math.max(0,Math.round(Number(input.value))));
        if (input.type === "range") input.closest("label").querySelector("output").textContent = entry[key] + "%";
      } else if (input.type === "time") {
        for (const el of pane.querySelectorAll('input[type="time"]')) entry[el.dataset.behavior] = el.value || "00:00";
      } else if (!input.value) delete entry[key];
      else entry[key] = key === "proactiveEnabled" ? input.value === "true" : input.value;
      markPwaDirty();
      renderLiveCompanionPreview(false);
      if (event.type === "change") {
        const focused = document.activeElement === input;
        renderBehaviorScope();
        if (focused) pane.querySelector('[data-behavior="' + key + '"]')?.focus({ preventScroll: true });
      }
    };
    pane.oninput = update;
    pane.onchange = update;
    pane.querySelector("[data-reset-keys]").onclick = e => {
      const entry = defaults.personas?.[id];
      if (entry) for (const key of e.currentTarget.dataset.resetKeys.split(",")) delete entry[key];
      markPwaDirty();
      renderBehaviorScope();
      renderLiveCompanionPreview(false);
    };
  }
}

function initBehaviorScope() {
  $("behaviorPersona").onchange = e => {
    state.behaviorId = e.target.value;
    renderBehaviorScope();
    renderLiveCompanionPreview(false);
  };
  $("resetRoleVoice").onclick = () => {
    delete state.pwaDraft.tts.personaVoices[state.behaviorId];
    renderPersonaVoicesEditor();
    renderBehaviorScope();
    markPwaDirty();
    renderLiveCompanionPreview(false);
  };
}

function initVoiceAndExpressionEvents() {
  initBehaviorScope();
  const dz = $("voiceAnalyzeDropzone");
  const input = $("voiceAnalyzeInput");
  if (dz && input) {
    dz.addEventListener("click", () => input.click());
    dz.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        input.click();
      }
    });
    dz.addEventListener("dragover", (e) => {
      e.preventDefault();
      dz.classList.add("is-dragover");
    });
    dz.addEventListener("dragleave", () => dz.classList.remove("is-dragover"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("is-dragover");
      const file = e.dataTransfer?.files?.[0];
      if (file) loadVoiceAnalyzeFile(file);
    });
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file) loadVoiceAnalyzeFile(file);
    });
  }

  $("btnClearVoiceClip")?.addEventListener("click", () => {
    clearVoiceAnalyzeSelection();
    state.voiceAnalyzeResult = null;
    renderVoiceAnalyzeResult(null);
  });

  $("btnAnalyzeVoiceClip")?.addEventListener("click", async () => {
    if (!state.voiceAnalyzeFile) {
      toast("请先选择一段 5~15 秒的参考音频", "warn");
      return;
    }
    capturePwaForm();
    const t = state.pwaDraft?.tts || {};
    const dz = $("voiceAnalyzeDropzone");
    const btn = $("btnAnalyzeVoiceClip");
    if (dz) dz.classList.add("is-analyzing");
    state.voiceAnalyzing = true;
    await withPwaButtonBusy(btn, "AI 声学反推中…", async () => {
      try {
        const data = await api("/api/pwa/tts/voices/analyze", {
          method: "POST",
          body: JSON.stringify({
            audioBase64: state.voiceAnalyzeFile.base64,
            mimeType: state.voiceAnalyzeFile.mimeType,
            filename: state.voiceAnalyzeFile.name,
            hint: String($("voiceAnalyzeHint")?.value || "").trim(),
            baseUrl: String(t.baseUrl || "").trim(),
            ...(String(t.apiKey || "").trim() ? { apiKey: String(t.apiKey).trim() } : {})
          })
        });
        const r = data.result || {};
        state.voiceAnalyzeResult = r;
        renderVoiceAnalyzeResult(r);
        if (r.ok) {
          toast(`声线反推完成（推荐基准：${r.recommendedPrebuilt || "Leda"}），可一键套用到下方工坊`, "ok");
        } else {
          toast(r.error || "声线反推失败", "warn");
        }
      } catch (err) {
        toast("声线反推失败：" + err.message, "err");
      } finally {
        state.voiceAnalyzing = false;
        if (dz) dz.classList.remove("is-analyzing");
      }
    });
  });

  const applyDesign = () => {
    const r = state.voiceAnalyzeResult;
    if (!r?.ok) return;
    if ($("pwaStudioMode")) $("pwaStudioMode").value = "design";
    if ($("pwaStudioPrompt") && r.voiceDesignPrompt) $("pwaStudioPrompt").value = r.voiceDesignPrompt;
    if ($("pwaVoiceStudioWrap")) $("pwaVoiceStudioWrap").open = true;
    updatePwaStudioModeUi();
    markPwaDirty();
    toast("已将反推声线描述填入 Gemini 捏声工坊", "ok");
  };
  const applyBaseStyle = () => {
    const r = state.voiceAnalyzeResult;
    if (!r?.ok) return;
    if (r.baseStyle) applyStudioVoice({ baseStyle: r.baseStyle });
    markPwaDirty();
    renderLiveCompanionPreview(true);
    toast("已将反推气质填入基础声线风格（baseStyle）", "ok");
  };
  const applyRemix = () => {
    const r = state.voiceAnalyzeResult;
    if (!r?.ok) return;
    if (r.recommendedPrebuilt) applyStudioVoice({ voiceId: r.recommendedPrebuilt });
    if ($("pwaStudioMode")) $("pwaStudioMode").value = "remix";
    if ($("pwaStudioBaseVoice") && r.recommendedPrebuilt) $("pwaStudioBaseVoice").value = r.recommendedPrebuilt;
    if ($("pwaStudioPrompt") && r.remixInstruction) $("pwaStudioPrompt").value = r.remixInstruction;
    if ($("pwaVoiceStudioWrap")) $("pwaVoiceStudioWrap").open = true;
    updatePwaStudioModeUi();
    markPwaDirty();
    renderLiveCompanionPreview(true);
    toast(`已设为推荐音色 ${r.recommendedPrebuilt || "Leda"} 并载入 Remix 指令`, "ok");
  };

  $("btnApplyVoiceDesign")?.addEventListener("click", applyDesign);
  $("btnApplyVoiceBaseStyle")?.addEventListener("click", applyBaseStyle);
  $("btnApplyVoiceRemix")?.addEventListener("click", applyRemix);
  $("btnApplyVoiceAll")?.addEventListener("click", () => {
    const r = state.voiceAnalyzeResult;
    if (!r?.ok) return;
    if (r.baseStyle) applyStudioVoice({ baseStyle: r.baseStyle });
    if (r.recommendedPrebuilt) applyStudioVoice({ voiceId: r.recommendedPrebuilt });
    if ($("pwaStudioMode")) $("pwaStudioMode").value = "design";
    if ($("pwaStudioPrompt") && r.voiceDesignPrompt) $("pwaStudioPrompt").value = r.voiceDesignPrompt;
    if ($("pwaVoiceStudioWrap")) $("pwaVoiceStudioWrap").open = true;
    updatePwaStudioModeUi();
    markPwaDirty();
    renderLiveCompanionPreview(true);
    toast("已一键套用基础气质、推荐音色与捏声描述！", "ok");
  });

  // Expression sliders & segmented controls
  updateRangeFill($("exprStickerProb"));
  updateRangeFill($("exprVoiceProb"));
  $("exprStickerProb")?.addEventListener("input", (e) => {
    const v = Number(e.target.value || 0);
    updateRangeFill(e.target);
    if ($("exprStickerProbVal")) $("exprStickerProbVal").textContent = `${v}%`;
    if ($("exprStickerTier")) $("exprStickerTier").textContent = getStickerTierLabel(v);
    if (state.pwaDraft?.expression) state.pwaDraft.expression.stickerProbability = v;
    markPwaDirty();
    renderLiveCompanionPreview(true);
  });

  $("exprVoiceProb")?.addEventListener("input", (e) => {
    const v = Number(e.target.value || 0);
    updateRangeFill(e.target);
    if ($("exprVoiceProbVal")) $("exprVoiceProbVal").textContent = `${v}%`;
    if (state.pwaDraft?.expression) state.pwaDraft.expression.voiceAutoProbability = v;
    markPwaDirty();
    renderLiveCompanionPreview(true);
  });

  $("exprVoiceModeGroup")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-expr-voice-mode]");
    if (!btn) return;
    const mode = btn.dataset.exprVoiceMode;
    if (state.pwaDraft?.expression) state.pwaDraft.expression.voiceAutoMode = mode;
    if ($("pwaTtsAutoPlay")) $("pwaTtsAutoPlay").checked = mode !== "manual";
    if (state.pwaDraft?.tts) state.pwaDraft.tts.autoPlay = mode !== "manual";
    syncExpressionControlsFromDraft();
    markPwaDirty();
    renderLiveCompanionPreview(true);
  });

  $("exprStageGroup")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-expr-stage]");
    if (!btn) return;
    if (state.pwaDraft?.expression) state.pwaDraft.expression.stageDirectionLevel = btn.dataset.exprStage;
    syncExpressionControlsFromDraft();
    markPwaDirty();
    renderLiveCompanionPreview(true);
  });

  $("exprCadenceGroup")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-expr-cadence]");
    if (!btn) return;
    if (state.pwaDraft?.expression) state.pwaDraft.expression.replyCadence = btn.dataset.exprCadence;
    syncExpressionControlsFromDraft();
    markPwaDirty();
    renderLiveCompanionPreview(true);
  });

  $("exprLengthGroup")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-expr-length]");
    if (!btn) return;
    if (state.pwaDraft?.expression) state.pwaDraft.expression.replyLength = btn.dataset.exprLength;
    syncExpressionControlsFromDraft();
    markPwaDirty();
    renderLiveCompanionPreview(true);
  });

  $("exprEmojiGroup")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-expr-emoji]");
    if (!btn) return;
    if (state.pwaDraft?.expression) state.pwaDraft.expression.emojiPolicy = btn.dataset.exprEmoji;
    syncExpressionControlsFromDraft();
    markPwaDirty();
    renderLiveCompanionPreview(true);
  });

  $("exprMemoryGroup")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-expr-memory]");
    if (!btn) return;
    if (state.pwaDraft?.expression) state.pwaDraft.expression.autoMemorySensitivity = btn.dataset.exprMemory;
    syncExpressionControlsFromDraft();
    markPwaDirty();
    renderLiveCompanionPreview(true);
  });

  $("btnResetExpressionDefaults")?.addEventListener("click", () => {
    if (!state.pwaDraft) return;
    state.pwaDraft.expression = {
      personas: state.pwaDraft.expression?.personas || {},
      stickerProbability: 45,
      voiceAutoMode: "manual",
      voiceAutoProbability: 60,
      stageDirectionLevel: "none",
      replyCadence: "burst",
      replyLength: "medium",
      emojiPolicy: "minimal",
      autoMemorySensitivity: "high",
      proactiveDailyCap: 2,
      quietHoursStart: "23:30",
      quietHoursEnd: "08:30"
    };
    if ($("pwaTtsAutoPlay")) $("pwaTtsAutoPlay").checked = false;
    syncExpressionControlsFromDraft();
    markPwaDirty();
    renderLiveCompanionPreview(true);
    toast("已恢复推荐表达参数", "ok");
  });

  // Wire voice tab input/change & save jump actions
  $("tab-voice")?.addEventListener("input", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.id === "behaviorPersona" || target.hasAttribute("data-behavior")) return;
    if (target.id === "voiceAnalyzeHint" || target.id === "voiceAnalyzeInput" || target.id === "exprStickerProb" || target.id === "exprVoiceProb") return;
    markPwaDirty();
    if (target.hasAttribute("data-pv-field") || target.id === "pwaTtsVoiceId" || target.id === "pwaTtsBaseStyle") {
      renderLiveCompanionPreview(false);
    }
  });
  $("tab-voice")?.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.id === "behaviorPersona" || target.hasAttribute("data-behavior")) return;
    if (target.hasAttribute("data-pv-field")) { markPwaDirty(); renderLiveCompanionPreview(false); return; }
    if (target.id === "voiceAnalyzeInput") return;
    if (target.id === "pwaTtsCredentialId") {
      const prof = getApiProfileById(target.value);
      if (prof) {
        const prov = String($("pwaTtsProvider")?.value || "gemini-tts");
        const slot = prov === "qwen-tts" ? "tts-qwen" : prov === "openai-tts" ? "tts-openai" : "tts-gemini";
        const resolved = resolveProfileBaseUrlClient(prof, slot);
        if ($("pwaTtsBaseUrl")) $("pwaTtsBaseUrl").value = resolved;
        if ($("pwaTtsApiKey")) $("pwaTtsApiKey").value = "";
        if (state.pwaDraft?.tts) {
          state.pwaDraft.tts.credentialId = prof.id;
          state.pwaDraft.tts.baseUrl = resolved;
          state.pwaDraft.tts.apiKey = "";
        }
        renderPwaConfig();
      }
      markPwaDirty();
      return;
    }
    if (target.id === "pwaTtsFallbackCredentialId") {
      const prof = getApiProfileById(target.value);
      if (prof) {
        const fbType = String($("pwaTtsFallbackType")?.value || "gemini-tts");
        const slot = fbType === "qwen-tts" ? "tts-qwen" : fbType === "openai-tts" ? "tts-openai" : "tts-gemini";
        const resolved = resolveProfileBaseUrlClient(prof, slot);
        if ($("pwaTtsFallbackUrl")) $("pwaTtsFallbackUrl").value = resolved;
        if ($("pwaTtsFallbackKey")) $("pwaTtsFallbackKey").value = "";
        if (state.pwaDraft?.tts?.fallback) {
          state.pwaDraft.tts.fallback.credentialId = prof.id;
          state.pwaDraft.tts.fallback.baseUrl = resolved;
          state.pwaDraft.tts.fallback.apiKey = "";
        }
        renderPwaConfig();
      }
      markPwaDirty();
      return;
    }
    if (target.id === "pwaTtsProvider") {
      const nextProv = String(target.value || "gemini-tts");
      const baseEl = $("pwaTtsBaseUrl");
      const modelEl = $("pwaTtsModel");
      const voiceEl = $("pwaTtsVoiceId");
      const credEl = $("pwaTtsCredentialId");
      const wantedKind = nextProv === "qwen-tts" ? "dashscope" : nextProv === "openai-tts" ? "openai" : "gemini";
      const matchedProf = (state.pwaDraft?.apiProfiles || []).find(
        (p) => p.kind === wantedKind && (p.hasStoredKey || p.apiKey)
      );
      if (matchedProf && credEl) {
        credEl.value = matchedProf.id;
        syncNativeSelect(credEl);
        const slot = nextProv === "qwen-tts" ? "tts-qwen" : nextProv === "openai-tts" ? "tts-openai" : "tts-gemini";
        if (baseEl) baseEl.value = resolveProfileBaseUrlClient(matchedProf, slot);
        if ($("pwaTtsApiKey")) $("pwaTtsApiKey").value = "";
      } else if (baseEl && baseEl.value.trim()) {
        const cur = baseEl.value.trim().toLowerCase();
        const mismatch =
          (nextProv === "qwen-tts" && (cur.includes("googleapis.com") || cur.includes("openai.com") || cur.includes("127.0.0.1"))) ||
          (nextProv === "gemini-tts" && (cur.includes("aliyuncs.com") || cur.includes("openai.com") || cur.includes("127.0.0.1"))) ||
          (nextProv === "openai-tts" && (cur.includes("aliyuncs.com") || cur.includes("googleapis.com")));
        if (mismatch) baseEl.value = "";
        if (credEl && credEl.value) {
          const curProf = getApiProfileById(credEl.value);
          if (curProf && curProf.kind !== wantedKind && curProf.kind !== "openai-compat") {
            credEl.value = "";
            syncNativeSelect(credEl);
          }
        }
      }
      if (modelEl) {
        const cm = modelEl.value.trim();
        if (nextProv === "qwen-tts" && (!cm || /^gemini-|^tts-/i.test(cm))) {
          modelEl.value = "qwen3-tts-instruct-flash";
        } else if (nextProv === "gemini-tts" && (!cm || /^qwen|^tts-/i.test(cm))) {
          modelEl.value = "gemini-3.8-flash-tts";
        } else if (nextProv === "openai-tts" && (!cm || /^qwen|^gemini-/i.test(cm))) {
          modelEl.value = "tts-1";
        }
      }
      if (voiceEl) {
        const cv = voiceEl.value.trim();
        const geminiSet = new Set(["Leda", "Aoede", "Achernar", "Vindemiatrix", "Zephyr", "Sulafat", "Kore"]);
        const qwenSet = new Set(["Cherry", "Serena", "Chelsie", "Nini", "Momo", "Vivian"]);
        if (nextProv === "qwen-tts" && (!cv || geminiSet.has(cv) || cv.startsWith("voice_"))) {
          voiceEl.value = "Cherry";
        } else if (nextProv === "gemini-tts" && (!cv || qwenSet.has(cv) || cv.startsWith("qwen"))) {
          voiceEl.value = "Leda";
        }
      }
      updatePwaTtsProviderUi();
    }
    if (target.id === "pwaStudioMode") {
      updatePwaStudioModeUi();
      return;
    }
    if (target.id === "pwaTtsFallbackType") updatePwaTtsFallbackVisibility();
    if (target.id === "pwaTtsAutoPlay" && state.pwaDraft?.expression) {
      if (target.checked && state.pwaDraft.expression.voiceAutoMode === "manual") {
        state.pwaDraft.expression.voiceAutoMode = "always";
      } else if (!target.checked) {
        state.pwaDraft.expression.voiceAutoMode = "manual";
      }
      syncExpressionControlsFromDraft();
    }
    markPwaDirty();
    renderLiveCompanionPreview(true);
  });

  $("btnSaveVoiceConfig")?.addEventListener("click", savePwaConfigFromForm);
  $("btnVoiceJumpPwa")?.addEventListener("click", () => switchTab("pwa"));
  $("btnVoiceJumpApi")?.addEventListener("click", () => switchTab("api"));
  $("btnPwaJumpVoice")?.addEventListener("click", () => switchTab("voice"));

  // Modular Voice Mini-Console Switcher
  const VOICE_MOD_ORDER = ["engine", "studio", "expression", "push"];
  const switchVoiceModule = (modName) => {
    const next = VOICE_MOD_ORDER.includes(modName) ? modName : "engine";
    state.voiceSubModule = next;
    try { localStorage.setItem("cs_voice_module", next); } catch {}
    const idx = VOICE_MOD_ORDER.indexOf(next);
    if ($("voiceModuleSlider")) {
      $("voiceModuleSlider").style.transform = `translateX(${idx * 100}%)`;
    }
    document.querySelectorAll("#voiceModuleBar .voice-mod-btn").forEach((btn) => {
      const active = btn.dataset.voiceMod === next;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll("#tab-voice .voice-module-pane").forEach((pane) => {
      pane.classList.toggle("active", pane.dataset.voicePane === next);
    });
    if (next === "expression") {
      updateRangeFill($("exprStickerProb"));
      updateRangeFill($("exprVoiceProb"));
    }
    if (next === "push") {
      loadDesktopPushSubscribers({ silent: true }).catch(() => {});
    }
  };
  $("voiceModuleBar")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-voice-mod]");
    if (btn) switchVoiceModule(btn.dataset.voiceMod);
  });
  document.querySelectorAll("[data-voice-mod-jump]").forEach((btn) => {
    btn.addEventListener("click", () => switchVoiceModule(btn.dataset.voiceModJump));
  });
  switchVoiceModule(state.voiceSubModule || "engine");

  // 1-click direct Qwen3-TTS Voice Cloning from the Reference Audio Pod
  $("btnCloneClipToQwen")?.addEventListener("click", async () => {
    if (!state.voiceAnalyzeFile?.base64) {
      toast("请先上传 3~15 秒清晰参考音频片段", "warn");
      return;
    }
    if (state.behaviorId && $("pwaTtsProvider")?.value !== "qwen-tts") {
      toast("请先在全局语音引擎中选择通义千问，再为该角色复刻。", "warn");
      return;
    }
    if ($("pwaTtsProvider") && $("pwaTtsProvider").value !== "qwen-tts") {
      $("pwaTtsProvider").value = "qwen-tts";
      syncNativeSelect($("pwaTtsProvider"));
      updatePwaTtsProviderUi();
    }
    if ($("pwaStudioMode")) {
      $("pwaStudioMode").value = "clone";
      syncNativeSelect($("pwaStudioMode"));
      updatePwaStudioModeUi();
    }
    $("btnStudioCreateVoice")?.click();
  });

  $("btnGenerateVapidKeys")?.addEventListener("click", async () => {
    const hasExisting = Boolean(state.pwaDraft?.webPush?.hasPrivateKey);
    if (hasExisting) {
      const ok = await confirmModal({
        title: "重新生成 VAPID 推送密钥对",
        message: "重新生成后，之前已订阅推送的手机需要在 PWA「我的」页重新开关一次推送订阅以绑定新公钥。确认重新生成吗？",
        confirmLabel: "重新生成并加密保存",
        danger: true
      });
      if (!ok) return;
    }
    const btn = $("btnGenerateVapidKeys");
    await withPwaButtonBusy(btn, "正在生成密钥…", async () => {
      try {
        const data = await api("/api/pwa/push/vapid/generate", {
          method: "POST",
          body: JSON.stringify({ enable: true })
        });
        if (data.config) {
          setPwaDraftFromPublic(data.config);
          renderPwaConfig();
        }
        await loadDesktopPushSubscribers({ silent: true });
        toast("VAPID 密钥对已生成并加密写入 R2！可前往手机 PWA「我的」页开启订阅", "ok");
      } catch (err) {
        toast("生成 VAPID 密钥失败：" + err.message, "err");
      }
    });
  });

  $("btnTestDesktopWebPush")?.addEventListener("click", async () => {
    const btn = $("btnTestDesktopWebPush");
    await withPwaButtonBusy(btn, "推送发送中…", async () => {
      try {
        const activeId = $("pushTarget")?.value || state.activePersonaId;
        const data = await api("/api/pwa/push/test", {
          method: "POST",
          body: JSON.stringify({ personaId: activeId || undefined })
        });
        const r = data.result || {};
        if (r.ok && r.delivered > 0) {
          toast(`测试推送已送达 ${r.delivered}/${r.total} 台手机！`, "ok");
        } else {
          toast(r.error || "推送未能送达，请确认手机端已开启订阅", "warn");
        }
        await loadDesktopPushSubscribers({ silent: true });
      } catch (err) {
        toast("测试推送失败：" + err.message, "err");
      }
    });
  });

  $("btnRefreshDesktopPushStatus")?.addEventListener("click", () => {
    loadDesktopPushSubscribers({ silent: false });
  });

  // PWA Sub-Navigation Filter
  $("pwaSubnavBar")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pwa-sub]");
    if (!btn) return;
    const sub = btn.dataset.pwaSub;
    state.pwaSubFilter = sub;
    $("pwaSubnavBar").querySelectorAll("[data-pwa-sub]").forEach((b) => {
      b.classList.toggle("active", b.dataset.pwaSub === sub);
    });
    document.querySelectorAll("#tab-pwa .card[data-pwa-group]").forEach((card) => {
      const hidden = sub !== "all" && card.dataset.pwaGroup !== sub;
      card.classList.toggle("is-sub-hidden", hidden);
    });
  });
}

// Pointer-Tracking Radial Glass Spotlight (rAF-throttled, zero layout thrash)
function initSpatialMicroInteractions() {
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let rafId = 0;
  let lastEv = null;
  document.addEventListener(
    "pointermove",
    (ev) => {
      lastEv = ev;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (!lastEv) return;
        const target = lastEv.target instanceof Element
          ? lastEv.target.closest(".card, .hub-tile, .voice-dropzone")
          : null;
        if (!target) return;
        const rect = target.getBoundingClientRect();
        target.style.setProperty("--mx", `${Math.round(lastEv.clientX - rect.left)}px`);
        target.style.setProperty("--my", `${Math.round(lastEv.clientY - rect.top)}px`);
      });
    },
    { passive: true }
  );
}

// ---- API Overview Tab (Encrypted Credential Vault + Slot Map) & Smart Model Combobox ----

const API_PROFILE_KIND_META = {
  dashscope: { label: "阿里云百炼", cls: "topic", defaultUrl: "https://dashscope.aliyuncs.com" },
  gemini: { label: "Google Gemini", cls: "core", defaultUrl: "https://generativelanguage.googleapis.com" },
  openai: { label: "OpenAI 官方", cls: "ok", defaultUrl: "https://api.openai.com/v1" },
  "openai-compat": { label: "OpenAI 兼容", cls: "", defaultUrl: "" }
};

const API_PROFILE_QUICK_PRESETS = [
  { id: "dashscope-cn", label: "阿里云百炼 (北京)", kind: "dashscope", name: "阿里云百炼 DashScope", baseUrl: "https://dashscope.aliyuncs.com" },
  { id: "dashscope-intl", label: "阿里云百炼 (国际)", kind: "dashscope", name: "阿里云百炼 (国际)", baseUrl: "https://dashscope-intl.aliyuncs.com" },
  { id: "gemini-official", label: "Google Gemini 官方", kind: "gemini", name: "Google Gemini 官方", baseUrl: "https://generativelanguage.googleapis.com" },
  { id: "openai-official", label: "OpenAI 官方", kind: "openai", name: "OpenAI 官方", baseUrl: "https://api.openai.com/v1" },
  { id: "deepseek", label: "DeepSeek", kind: "openai-compat", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1" },
  { id: "openrouter", label: "OpenRouter", kind: "openai-compat", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { id: "siliconflow", label: "硅基流动", kind: "openai-compat", name: "硅基流动", baseUrl: "https://api.siliconflow.cn/v1" }
];

const CURATED_MODELS_CLIENT = {
  dashscope: {
    tts: [
      { id: "qwen3-tts-instruct-flash", group: "preset", tag: "指令情绪 TTS" },
      { id: "qwen3-tts-flash", group: "preset", tag: "标准 TTS" },
      { id: "qwen3-tts-vd-2026-01-26", group: "preset", tag: "捏声定制 VD" },
      { id: "qwen3-tts-vc-2026-01-22", group: "preset", tag: "声音复刻 VC" },
      { id: "qwen-audio-3.1-tts-flash", group: "preset", tag: "3.1 统一语音" }
    ],
    llm: [
      { id: "qwen-plus", group: "preset", tag: "对话推荐" },
      { id: "qwen-turbo", group: "preset", tag: "轻量摘要" },
      { id: "qwen-max", group: "preset", tag: "旗舰对话" },
      { id: "qwen-vl-max", group: "preset", tag: "多模态" }
    ]
  },
  gemini: {
    tts: [
      { id: "gemini-3.8-flash-tts", group: "preset", tag: "3.8 语音推荐" },
      { id: "gemini-3.8-pro-tts", group: "preset", tag: "3.8 Pro 语音" },
      { id: "gemini-2.5-flash-preview-tts", group: "preset", tag: "2.5 Flash TTS" },
      { id: "gemini-2.5-pro-preview-tts", group: "preset", tag: "2.5 Pro TTS" }
    ],
    llm: [
      { id: "gemini-2.5-flash", group: "preset", tag: "轻量多模态" },
      { id: "gemini-2.5-pro", group: "preset", tag: "旗舰推理" },
      { id: "gemini-2.5-flash-lite", group: "preset", tag: "省流提炼" }
    ]
  },
  openai: {
    tts: [
      { id: "gpt-4o-mini-tts", group: "preset", tag: "情感 TTS" },
      { id: "tts-1", group: "preset", tag: "低延迟 TTS" },
      { id: "tts-1-hd", group: "preset", tag: "高清 TTS" }
    ],
    llm: [
      { id: "gpt-4.1", group: "preset", tag: "旗舰对话" },
      { id: "gpt-4.1-mini", group: "preset", tag: "轻量提炼" },
      { id: "gpt-4o", group: "preset", tag: "多模态" },
      { id: "gpt-4o-mini", group: "preset", tag: "高速轻量" }
    ]
  },
  "openai-compat": {
    tts: [
      { id: "gpt-4o-mini-tts", group: "preset", tag: "兼容 TTS" },
      { id: "tts-1", group: "preset", tag: "标准 TTS" }
    ],
    llm: [
      { id: "gemini-2.5-flash", group: "preset", tag: "常用" },
      { id: "deepseek-chat", group: "preset", tag: "DeepSeek" },
      { id: "gpt-4o-mini", group: "preset", tag: "轻量" }
    ]
  }
};

state.modelCatalogCache = state.modelCatalogCache || {};
let activeModelCombo = null;

function inferClientProfileKind(baseUrl, providerHint) {
  if (providerHint === "qwen-tts" || providerHint === "dashscope") return "dashscope";
  if (providerHint === "gemini-tts" || providerHint === "gemini") return "gemini";
  if (providerHint === "openai-tts" || providerHint === "openai") {
    return !baseUrl || /api\.openai\.com/i.test(baseUrl) ? "openai" : "openai-compat";
  }
  const u = String(baseUrl || "").toLowerCase();
  if (u.includes("dashscope")) return "dashscope";
  if (u.includes("generativelanguage.googleapis.com")) return "gemini";
  if (u.includes("api.openai.com")) return "openai";
  return "openai-compat";
}

function getModelComboContext(wrap) {
  const type = wrap?.dataset?.modelCombo || "";
  const draft = state.pwaDraft;
  if (type === "tts-primary" || type === "api-slot-tts") {
    const prov = String($("pwaTtsProvider")?.value || draft?.tts?.provider || "gemini-tts");
    const credId = String(draft?.tts?.credentialId || $("pwaTtsCredentialId")?.value || "").trim();
    const prof = getApiProfileById(credId);
    const baseUrl = String(draft?.tts?.baseUrl || $("pwaTtsBaseUrl")?.value || prof?.baseUrl || "").trim();
    const apiKey = String(draft?.tts?.apiKey || $("pwaTtsApiKey")?.value || prof?.apiKey || "").trim();
    const kind = prof?.kind || inferClientProfileKind(baseUrl, prov);
    return { purpose: "tts", track: "tts", credentialId: credId, kind, baseUrl, apiKey, profile: prof };
  }
  if (type === "tts-fallback" || type === "api-slot-tts-fallback") {
    const prov = String($("pwaTtsFallbackType")?.value || draft?.tts?.fallback?.type || "gemini-tts");
    const credId = String(draft?.tts?.fallback?.credentialId || $("pwaTtsFallbackCredentialId")?.value || "").trim();
    const prof = getApiProfileById(credId);
    const baseUrl = String(draft?.tts?.fallback?.baseUrl || $("pwaTtsFallbackUrl")?.value || prof?.baseUrl || "").trim();
    const apiKey = String(draft?.tts?.fallback?.apiKey || $("pwaTtsFallbackKey")?.value || prof?.apiKey || "").trim();
    const kind = prof?.kind || inferClientProfileKind(baseUrl, prov);
    return { purpose: "tts", track: "tts-fallback", credentialId: credId, kind, baseUrl, apiKey, profile: prof };
  }
  const epId = wrap?.dataset?.endpointId || wrap?.closest(".pwa-endpoint")?.dataset?.endpointId || "";
  const allEps = draft ? [draft.llm.primary, ...(draft.llm.fallbacks || [])] : [];
  const ep = allEps.find((x) => x.id === epId) || draft?.llm?.primary;
  const card = wrap?.closest(".pwa-endpoint");
  const credId = String(
    card?.querySelector('[data-field="credentialId"]')?.value ?? ep?.credentialId ?? ""
  ).trim();
  const prof = getApiProfileById(credId);
  const baseUrl = String(
    card?.querySelector('[data-field="baseUrl"]')?.value ?? ep?.baseUrl ?? prof?.baseUrl ?? ""
  ).trim();
  const apiKey = String(
    card?.querySelector('[data-field="apiKey"]')?.value ?? ep?.apiKey ?? prof?.apiKey ?? ""
  ).trim();
  const kind = prof?.kind || inferClientProfileKind(baseUrl);
  return { purpose: "llm", track: "llm", endpointId: ep?.id || epId, credentialId: credId, kind, baseUrl, apiKey, profile: prof };
}

function getComboOptionsForContext(ctx) {
  const seen = new Set();
  const list = [];
  const cacheKey = ctx.credentialId
    ? `cred:${ctx.credentialId}:${ctx.purpose}`
    : `url:${ctx.kind}:${ctx.baseUrl}:${ctx.purpose}`;
  const cached = state.modelCatalogCache[cacheKey];
  if (cached && Array.isArray(cached.models)) {
    for (const m of cached.models) {
      if (!m?.id || seen.has(m.id)) continue;
      seen.add(m.id);
      list.push(m);
    }
  }
  if (ctx.profile && Array.isArray(ctx.profile.cachedModels) && ctx.profile.cachedModels.length) {
    const scored = [...ctx.profile.cachedModels].sort((a, b) => {
      const score = (id) => {
        if (ctx.purpose === "tts") return /tts|audio|speech|voice|cosyvoice/i.test(id) ? 0 : 2;
        if (/embedding|whisper|dall-e|imagen|veo|tts|moderation|rerank/i.test(id)) return 3;
        if (/gemini-3|gemini-2\.5|gpt-4\.1|gpt-4o|claude|deepseek|qwen3|qwen-max|qwen-plus/i.test(id)) return 0;
        return 1;
      };
      const d = score(a) - score(b);
      return d !== 0 ? d : a.localeCompare(b);
    });
    for (const id of scored) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const isTtsModel = /tts|audio|speech|voice|cosyvoice/i.test(id);
      const tag = isTtsModel
        ? "语音"
        : /flash|lite|mini|turbo/i.test(id)
          ? "轻量"
          : /pro|max|opus|sonnet/i.test(id)
            ? "旗舰"
            : undefined;
      list.push({ id, group: "live", ...(tag ? { tag } : {}) });
    }
  }
  const presetBucket = CURATED_MODELS_CLIENT[ctx.kind] || CURATED_MODELS_CLIENT["openai-compat"];
  const presets = ctx.purpose === "tts" ? presetBucket.tts : presetBucket.llm;
  for (const p of presets) {
    if (!seen.has(p.id)) {
      seen.add(p.id);
      list.push(p);
    }
  }
  return list;
}

function closeModelComboPortal() {
  const portal = $("modelComboPortal");
  if (portal) portal.remove();
  activeModelCombo = null;
}

function renderModelComboPortalOptions() {
  if (!activeModelCombo) return;
  const { wrap, input, portal, isFiltering } = activeModelCombo;
  if (!wrap.isConnected || !portal.isConnected) {
    closeModelComboPortal();
    return;
  }
  const ctx = getModelComboContext(wrap);
  const allOptions = getComboOptionsForContext(ctx);
  const currentVal = String(input.value || "").trim();
  const query = isFiltering ? currentVal.toLowerCase() : "";
  const filtered = query
    ? allOptions.filter((m) => m.id.toLowerCase().includes(query) || (m.tag || "").toLowerCase().includes(query))
    : allOptions;
  const liveItems = filtered.filter((m) => m.group === "live");
  const presetItems = filtered.filter((m) => m.group !== "live");

  const renderGroup = (title, items) => {
    if (!items.length) return "";
    return (
      `<div class="model-combo-group-label">${esc(title)}（${items.length}）</div>` +
      items
        .map(
          (m) => `<button type="button" class="model-combo-opt ${m.id === currentVal ? "is-selected" : ""}" data-pick-model="${esc(m.id)}">
            <span class="model-combo-opt-id">${esc(m.id)}</span>
            ${m.id === currentVal ? `<span class="model-combo-opt-tag">当前</span>` : m.tag ? `<span class="model-combo-opt-tag">${esc(m.tag)}</span>` : ""}
          </button>`
        )
        .join("")
    );
  };

  const listEl = portal.querySelector(".model-combo-list");
  if (listEl) {
    if (!liveItems.length && !presetItems.length) {
      listEl.innerHTML = `<div class="model-combo-empty">无匹配模型，可直接按回车使用自定义 ID「${esc(currentVal)}」</div>`;
    } else {
      listEl.innerHTML =
        renderGroup("在线可用模型", liveItems) +
        renderGroup("推荐预设模型", presetItems);
    }
  }
  const countEl = portal.querySelector("[data-combo-foot-meta]");
  if (countEl) {
    const totalLive = allOptions.filter((m) => m.group === "live").length;
    countEl.textContent = isFiltering && query
      ? `筛选出 ${filtered.length}/${allOptions.length} 个`
      : totalLive
        ? `共 ${totalLive} 个实拉模型 · 打字可搜索`
        : "点右侧刷新可在线拉取可用模型";
  }
  const showAllBtn = portal.querySelector("[data-portal-showall]");
  if (showAllBtn) showAllBtn.hidden = !(isFiltering && query);
}

function positionModelComboPortal(wrap, portal) {
  const rect = wrap.getBoundingClientRect();
  const margin = 8;
  const maxH = 296;
  const spaceBelow = window.innerHeight - rect.bottom - margin;
  const spaceAbove = rect.top - margin;
  const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
  portal.style.width = `${Math.max(250, Math.round(rect.width))}px`;
  portal.style.left = `${Math.max(margin, Math.min(window.innerWidth - Math.max(250, rect.width) - margin, Math.round(rect.left)))}px`;
  if (openUp) {
    portal.style.bottom = `${Math.round(window.innerHeight - rect.top + 5)}px`;
    portal.style.top = "auto";
    portal.style.maxHeight = `${Math.min(maxH, Math.max(120, Math.round(spaceAbove - 8)))}px`;
  } else {
    portal.style.top = `${Math.round(rect.bottom + 5)}px`;
    portal.style.bottom = "auto";
    portal.style.maxHeight = `${Math.min(maxH, Math.max(120, Math.round(spaceBelow - 8)))}px`;
  }
}

function openModelComboPortal(wrap) {
  const input = wrap?.querySelector(".model-combo-input");
  if (!input) return;
  if (activeModelCombo && activeModelCombo.wrap === wrap) {
    activeModelCombo.isFiltering = false;
    renderModelComboPortalOptions();
    return;
  }
  closeModelComboPortal();
  const portal = document.createElement("div");
  portal.id = "modelComboPortal";
  portal.className = "model-combo-portal";
  portal.innerHTML = `
    <div class="model-combo-list"></div>
    <div class="model-combo-foot">
      <span data-combo-foot-meta></span>
      <div class="row" style="gap:4px">
        <button type="button" class="btn-ghost btn-sm" data-portal-showall hidden>显示全部</button>
        <button type="button" class="btn-ghost btn-sm" data-portal-fetch>在线拉取</button>
      </div>
    </div>
  `;
  document.body.appendChild(portal);
  activeModelCombo = { wrap, input, portal, isFiltering: false };
  positionModelComboPortal(wrap, portal);
  renderModelComboPortalOptions();

  portal.addEventListener("mousedown", (e) => e.preventDefault());
  portal.addEventListener("click", (e) => {
    const pick = e.target.closest("[data-pick-model]");
    if (pick) {
      input.value = pick.dataset.pickModel || "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      closeModelComboPortal();
      return;
    }
    if (e.target.closest("[data-portal-showall]")) {
      if (activeModelCombo) {
        activeModelCombo.isFiltering = false;
        renderModelComboPortalOptions();
      }
      return;
    }
    if (e.target.closest("[data-portal-fetch]")) {
      fetchModelsForComboWrap(wrap, true);
    }
  });
}

async function fetchModelsForComboWrap(wrap, openAfter = true) {
  if (!wrap) return;
  const comboType = wrap.dataset.modelCombo || "";
  const comboEndpointId = wrap.dataset.endpointId || "";
  const fetchBtn = wrap.querySelector("[data-combo-fetch]");
  if (fetchBtn) fetchBtn.classList.add("is-spinning");
  const ctx = getModelComboContext(wrap);
  try {
    const data = await api("/api/pwa/models/list", {
      method: "POST",
      body: JSON.stringify({
        ...(ctx.credentialId ? { credentialId: ctx.credentialId } : {}),
        kind: ctx.kind,
        baseUrl: ctx.baseUrl,
        ...(ctx.apiKey ? { apiKey: ctx.apiKey } : {}),
        purpose: ctx.purpose,
        ...(ctx.endpointId ? { endpointId: ctx.endpointId } : {}),
        track: ctx.track,
        saveToProfile: Boolean(ctx.credentialId && state.pwaInfo?.storageReady && state.pwaInfo?.hasConfigKey)
      })
    });
    const r = data.result || {};
    const cacheKey = ctx.credentialId
      ? `cred:${ctx.credentialId}:${ctx.purpose}`
      : `url:${ctx.kind}:${ctx.baseUrl}:${ctx.purpose}`;
    state.modelCatalogCache[cacheKey] = {
      models: Array.isArray(r.models) ? r.models : [],
      liveCount: Number(r.liveCount || 0),
      fetchedAt: Date.now()
    };
    if (data.config && state.pwaDraft) {
      const updatedProfs = Array.isArray(data.config.apiProfiles) ? data.config.apiProfiles : [];
      for (const up of updatedProfs) {
        const local = state.pwaDraft.apiProfiles?.find((p) => p.id === up.id);
        if (local) {
          local.cachedModels = Array.isArray(up.cachedModels) ? [...up.cachedModels] : [];
          local.modelsFetchedAt = up.modelsFetchedAt || "";
        }
      }
      renderApiOverview();
    } else if (ctx.profile && r.liveCount > 0) {
      ctx.profile.cachedModels = (r.models || []).filter((m) => m.group === "live").map((m) => m.id).slice(0, 180);
      ctx.profile.modelsFetchedAt = new Date().toISOString();
    }
    if (r.liveCount > 0) {
      toast(`已在线拉取 ${r.liveCount} 个可用模型（${r.latencyMs || 0} ms）`, "ok");
    } else if (r.warning) {
      toast(r.warning, "warn");
    } else if (r.error) {
      toast(r.error, "err");
    }
    // Re-resolve wrap if renderApiOverview() replaced the slot DOM
    let liveWrap = wrap;
    if (!liveWrap.isConnected && comboType) {
      const selector = comboEndpointId
        ? `.model-combo-wrap[data-model-combo="${CSS.escape(comboType)}"][data-endpoint-id="${CSS.escape(comboEndpointId)}"]`
        : `.model-combo-wrap[data-model-combo="${CSS.escape(comboType)}"]`;
      liveWrap = document.querySelector(selector) || wrap;
    }
    if (openAfter && liveWrap.isConnected) {
      if (activeModelCombo && activeModelCombo.wrap === liveWrap) {
        activeModelCombo.isFiltering = false;
        renderModelComboPortalOptions();
      } else {
        openModelComboPortal(liveWrap);
      }
    }
  } catch (err) {
    toast("拉取模型列表失败：" + err.message, "err");
  } finally {
    if (fetchBtn && fetchBtn.isConnected) fetchBtn.classList.remove("is-spinning");
  }
}

async function refreshSingleApiProfileModels(profileId, triggerBtn) {
  const prof = getApiProfileById(profileId);
  if (!prof) return;
  if (!prof.hasStoredKey && !prof.apiKey) {
    toast(`凭证「${prof.name}」尚未填入 API Key`, "warn");
    return;
  }
  await withPwaButtonBusy(triggerBtn, "拉取中…", async () => {
    try {
      const data = await api("/api/pwa/models/list", {
        method: "POST",
        body: JSON.stringify({
          credentialId: prof.id,
          kind: prof.kind,
          baseUrl: prof.baseUrl,
          ...(prof.apiKey ? { apiKey: prof.apiKey } : {}),
          purpose: "all",
          saveToProfile: Boolean(prof.hasStoredKey && state.pwaInfo?.storageReady && state.pwaInfo?.hasConfigKey)
        })
      });
      const r = data.result || {};
      const liveIds = (r.models || []).filter((m) => m.group === "live").map((m) => m.id).slice(0, 180);
      if (liveIds.length > 0) {
        prof.cachedModels = liveIds;
        prof.modelsFetchedAt = new Date().toISOString();
        delete state.modelCatalogCache[`cred:${prof.id}:llm`];
        delete state.modelCatalogCache[`cred:${prof.id}:tts`];
        if (!data.config) markPwaDirty();
        renderApiOverview();
        toast(`「${prof.name}」已同步 ${liveIds.length} 个在线模型`, "ok");
      } else {
        toast(r.warning || r.error || `「${prof.name}」未返回在线模型列表，已保留推荐预设`, "warn");
      }
    } catch (err) {
      toast(`拉取「${prof.name}」模型失败：` + err.message, "err");
    }
  });
}

function openApiProfileModal(editId = null) {
  if (!state.pwaDraft) return;
  const existing = editId ? getApiProfileById(editId) : null;
  const kind = existing?.kind || "dashscope";
  const presetsHtml = API_PROFILE_QUICK_PRESETS.map(
    (p) => `<button type="button" class="chip" data-ap-preset="${esc(p.id)}">${esc(p.label)}</button>`
  ).join("");

  openModal({
    title: existing ? `编辑 API 凭证 · ${existing.name}` : "新增 API 凭证档位",
    bodyHtml: `
      <div class="stack" style="gap:10px">
        <div class="chips" id="apPresetRow">${presetsHtml}</div>
        <div class="grid2">
          <label class="field">凭证名称 *
            <input id="apName" value="${esc(existing?.name || "")}" placeholder="例如：阿里云百炼 / Gemini 官方" autocomplete="off" />
          </label>
          <label class="field">服务商协议类型
            <select id="apKind">
              <option value="dashscope" ${kind === "dashscope" ? "selected" : ""}>阿里云百炼 DashScope（Qwen3-TTS + Qwen LLM）</option>
              <option value="gemini" ${kind === "gemini" ? "selected" : ""}>Google Gemini 官方（3.8 TTS + Gemini LLM）</option>
              <option value="openai" ${kind === "openai" ? "selected" : ""}>OpenAI 官方</option>
              <option value="openai-compat" ${kind === "openai-compat" ? "selected" : ""}>OpenAI 兼容接口（中转站 / DeepSeek 等）</option>
            </select>
          </label>
        </div>
        <label class="field">Base URL
          <input id="apBaseUrl" value="${esc(existing?.baseUrl || "")}" placeholder="https://dashscope.aliyuncs.com 或 https://api.example.com/v1" autocomplete="off" spellcheck="false" />
        </label>
        <label class="field">API Key
          <input id="apApiKey" type="password" value="${esc(existing?.apiKey || "")}" placeholder="${existing?.hasStoredKey ? `留空保留已存加密 Key（${esc(existing.apiKeyHint || "••••")}）` : "粘贴 API Key（将 AES-256-GCM 加密存入 R2）"}" autocomplete="off" spellcheck="false" />
          <span class="muted" style="font-size:11px;font-weight:400">只需填写一次，后续在所有 LLM、语音与声线工坊槽位里下拉复用，切域名永不丢失。</span>
        </label>
      </div>
    `,
    footerHtml: `
      <button id="apCancel" type="button" class="btn-secondary">取消</button>
      <button id="apSave" type="button" class="btn-primary">${existing ? "保存修改" : "加入凭证金库"}</button>
    `,
    onMount: (body, footer) => {
      enhanceAllNativeSelects(body);
      body.querySelectorAll("[data-ap-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const preset = API_PROFILE_QUICK_PRESETS.find((x) => x.id === btn.dataset.apPreset);
          if (!preset) return;
          body.querySelector("#apName").value = preset.name;
          body.querySelector("#apKind").value = preset.kind;
          syncNativeSelect(body.querySelector("#apKind"));
          body.querySelector("#apBaseUrl").value = preset.baseUrl;
          body.querySelector("#apApiKey").focus();
        });
      });
      footer.querySelector("#apCancel").onclick = closeModal;
      footer.querySelector("#apSave").onclick = () => {
        const name = body.querySelector("#apName").value.trim();
        const nextKind = body.querySelector("#apKind").value || "openai-compat";
        const baseUrl = body.querySelector("#apBaseUrl").value.trim().replace(/\/+$/, "");
        const apiKey = body.querySelector("#apApiKey").value.trim();
        if (!name) {
          toast("请填写凭证名称", "warn");
          return;
        }
        const finalUrl = baseUrl || (API_PROFILE_KIND_META[nextKind]?.defaultUrl || "");
        if (!finalUrl || !isPwaHttpUrl(finalUrl)) {
          toast("请填写有效的 http(s) Base URL", "warn");
          return;
        }
        if (!existing && !apiKey) {
          toast("新增凭证时请填入 API Key", "warn");
          return;
        }
        if (existing) {
          existing.name = name;
          existing.kind = nextKind;
          existing.baseUrl = finalUrl;
          if (apiKey) existing.apiKey = apiKey;
        } else {
          const id = `cred-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          state.pwaDraft.apiProfiles.push({
            id,
            name,
            kind: nextKind,
            baseUrl: finalUrl,
            apiKey,
            hasStoredKey: false,
            apiKeyHint: "",
            cachedModels: [],
            modelsFetchedAt: "",
            updatedAt: new Date().toISOString()
          });
        }
        closeModal();
        renderPwaConfig();
        markPwaDirty();
        toast(existing ? `已更新凭证「${name}」，点击「保存并加密推送」生效` : `已新增凭证「${name}」，点击「保存并加密推送」加密入库`, "ok");
      };
    }
  });
}

function buildApiSlotEndpointSelectOptions(selectedId, autoLabel) {
  const draft = state.pwaDraft;
  const eps = draft ? [draft.llm.primary, ...(draft.llm.fallbacks || [])].filter(Boolean) : [];
  const opts = [`<option value="">${esc(autoLabel)}</option>`];
  for (let i = 0; i < eps.length; i += 1) {
    const ep = eps[i];
    const tag = i === 0 ? "主" : `备${i}`;
    opts.push(
      `<option value="${esc(ep.id)}" ${ep.id === selectedId ? "selected" : ""}>[${tag}] ${esc(ep.name || ep.id)}${ep.model ? ` · ${esc(ep.model)}` : ""}</option>`
    );
  }
  return opts.join("");
}

function renderApiOverview() {
  const draft = state.pwaDraft;
  const profiles = Array.isArray(draft?.apiProfiles) ? draft.apiProfiles : [];
  if ($("cntApiProfiles")) $("cntApiProfiles").textContent = String(profiles.length);
  syncMirroredCounts();

  const grid = $("apiProfileGrid");
  if (grid) {
    if (!draft) {
      grid.innerHTML = `<div class="api-profile-empty">正在读取加密运行时配置…</div>`;
    } else if (profiles.length === 0) {
      grid.innerHTML = `<div class="api-profile-empty">还没有预存 API 凭证档位。<br>点击上方「一键导入已有 Key」可直接把你已保存的 LLM / 语音 Key 安全迁入金库（无需重填），或点击「+ 新增凭证档位」。</div>`;
    } else {
      grid.innerHTML = profiles
        .map((p) => {
          const meta = API_PROFILE_KIND_META[p.kind] || API_PROFILE_KIND_META["openai-compat"];
          const keyBadge = p.apiKey
            ? `<span class="badge core">待保存新 Key</span>`
            : p.hasStoredKey
              ? `<span class="badge ok">${esc(p.apiKeyHint || "已加密")}</span>`
              : `<span class="badge danger">未填 Key</span>`;
          const modelCount = Array.isArray(p.cachedModels) ? p.cachedModels.length : 0;
          const fetchedLabel = p.modelsFetchedAt ? ` · ${formatRelTime(p.modelsFetchedAt)}` : "";
          return `
            <div class="api-profile-card" data-profile-id="${esc(p.id)}">
              <div class="api-profile-head">
                <span class="api-profile-name" title="${esc(p.name)}">${esc(p.name)}</span>
                <span class="badge ${meta.cls}">${esc(meta.label)}</span>
              </div>
              <div class="api-profile-url mono" title="${esc(p.baseUrl)}">${esc(p.baseUrl || "官方默认域名")}</div>
              <div class="api-profile-meta">
                ${keyBadge}
                <span class="badge">${modelCount > 0 ? `已缓存 ${modelCount} 模型` : "未拉取模型"}${esc(fetchedLabel)}</span>
              </div>
              <div class="api-profile-actions">
                <button type="button" class="btn-secondary btn-sm" data-prof-act="fetch" data-prof-id="${esc(p.id)}">刷新模型</button>
                <div class="row" style="gap:4px">
                  <button type="button" class="btn-ghost btn-sm" data-prof-act="edit" data-prof-id="${esc(p.id)}">编辑</button>
                  <button type="button" class="btn-ghost btn-sm" data-prof-act="delete" data-prof-id="${esc(p.id)}">删除</button>
                </div>
              </div>
            </div>`;
        })
        .join("");
    }
  }

  const slotList = $("apiSlotMapList");
  if (!slotList || !draft) return;

  const comboHtml = (comboId, val, placeholder, extraAttr = "") => `
    <div class="model-combo-wrap" data-model-combo="${esc(comboId)}" ${extraAttr}>
      <input class="model-combo-input" data-slot-model="${esc(comboId)}" value="${esc(val || "")}" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false" />
      <button type="button" class="model-combo-btn" data-combo-toggle title="展开模型下拉列表" aria-label="展开模型下拉列表"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>
      <button type="button" class="model-combo-btn" data-combo-fetch title="在线拉取最新可用模型" aria-label="在线拉取最新可用模型"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg></button>
    </div>`;

  const primary = draft.llm.primary;
  const fallbacks = draft.llm.fallbacks || [];
  const tts = draft.tts || {};
  const ttsFb = tts.fallback || { type: "none" };
  const readyCount = [
    Boolean(primary?.baseUrl && primary?.model && (primary.hasStoredKey || primary.apiKey || primary.credentialId)),
    Boolean(tts?.enabled && (tts.hasStoredKey || tts.apiKey || tts.credentialId)),
    Boolean(draft.stt?.enabled)
  ].filter(Boolean).length;
  if ($("apiSlotReadyBadge")) {
    $("apiSlotReadyBadge").textContent = `${readyCount}/3 核心通道就绪`;
    $("apiSlotReadyBadge").className = `badge ${readyCount >= 2 ? "ok" : "topic"}`;
  }

  const rows = [];

  // 1. Primary LLM
  rows.push(`
    <div class="api-slot-row" data-slot-kind="llm-primary">
      <div class="api-slot-head">
        <div class="api-slot-title-wrap">
          <span class="badge topic">对话核心</span>
          <div>
            <div class="api-slot-title">主对话 LLM（${esc(primary.name || "主模型")}）</div>
            <div class="api-slot-desc mono">${esc(primary.baseUrl || "未配置 Base URL")}</div>
          </div>
        </div>
        <div class="row" style="gap:6px">
          <span class="badge ${primary.hasStoredKey || primary.apiKey || primary.credentialId ? "ok" : ""}">${primary.credentialId ? "已绑凭证" : primary.hasStoredKey ? esc(primary.apiKeyHint || "已存 Key") : "未设 Key"}</span>
          <button type="button" class="btn-ghost btn-sm" data-api-jump="pwa">详细设置 →</button>
        </div>
      </div>
      <div class="api-slot-controls">
        <label class="field">绑定 API 凭证
          <select data-slot-cred="llm:${esc(primary.id)}">${buildApiProfileSelectOptionsHtml(primary.credentialId || "", "保留原手动配置")}</select>
        </label>
        <label class="field">模型 ID（下拉选择 / 在线拉取）
          ${comboHtml("llm-slot", primary.model, "例如：gemini-2.5-flash / deepseek-chat", `data-endpoint-id="${esc(primary.id)}"`)}
        </label>
      </div>
    </div>
  `);

  // 2. Fallback LLMs
  fallbacks.forEach((fb, idx) => {
    rows.push(`
      <div class="api-slot-row ${fb.enabled === false ? "is-disabled" : ""}" data-slot-kind="llm-fallback">
        <div class="api-slot-head">
          <div class="api-slot-title-wrap">
            <span class="badge">容灾备 ${idx + 1}</span>
            <div>
              <div class="api-slot-title">备用 LLM · ${esc(fb.name || fb.id)}</div>
              <div class="api-slot-desc mono">${esc(fb.baseUrl || "未配置 Base URL")}</div>
            </div>
          </div>
          <span class="badge ${fb.hasStoredKey || fb.apiKey || fb.credentialId ? "ok" : ""}">${fb.credentialId ? "已绑凭证" : fb.hasStoredKey ? esc(fb.apiKeyHint || "已存 Key") : "未设 Key"}</span>
        </div>
        <div class="api-slot-controls">
          <label class="field">绑定 API 凭证
            <select data-slot-cred="llm:${esc(fb.id)}">${buildApiProfileSelectOptionsHtml(fb.credentialId || "", "保留原手动配置")}</select>
          </label>
          <label class="field">模型 ID
            ${comboHtml("llm-slot", fb.model, "选择或输入备用模型 ID", `data-endpoint-id="${esc(fb.id)}"`)}
          </label>
        </div>
      </div>
    `);
  });

  // 3. Summary / Light Task Endpoint
  rows.push(`
    <div class="api-slot-row" data-slot-kind="summary">
      <div class="api-slot-head">
        <div class="api-slot-title-wrap">
          <span class="badge journal">后台轻量</span>
          <div>
            <div class="api-slot-title">AI 提炼 / 接力摘要 / 表情包分类 / 情绪导演</div>
            <div class="api-slot-desc">复用上方主/备 LLM 线路执行轻量后台任务，推荐绑定 Flash / Lite 模型</div>
          </div>
        </div>
      </div>
      <div class="api-slot-controls is-single">
        <label class="field">指派轻量端点
          <select data-slot-summary="1">${buildApiSlotEndpointSelectOptions(draft.summaryEndpointId || "", "自动选择（优先首个可用备用模型，否则主模型）")}</select>
        </label>
      </div>
    </div>
  `);

  // 4. Primary TTS & Voice Studio
  rows.push(`
    <div class="api-slot-row ${tts.enabled ? "" : "is-disabled"}" data-slot-kind="tts-primary">
      <div class="api-slot-head">
        <div class="api-slot-title-wrap">
          <span class="badge core">声音主轨</span>
          <div>
            <div class="api-slot-title">主语音合成 TTS &amp; 声线工坊</div>
            <div class="api-slot-desc mono">${esc(tts.baseUrl || "官方默认地址")} · 音色 ${esc(tts.voiceId || "-")}</div>
          </div>
        </div>
        <div class="row" style="gap:6px">
          <span class="badge ${tts.hasStoredKey || tts.apiKey || tts.credentialId ? "ok" : ""}">${tts.credentialId ? "已绑凭证" : tts.hasStoredKey ? esc(tts.apiKeyHint || "已存 Key") : "未设 Key"}</span>
          <button type="button" class="btn-ghost btn-sm" data-api-jump="voice">声线工坊 →</button>
        </div>
      </div>
      <div class="api-slot-controls is-triple">
        <label class="field">语音引擎
          <select data-slot-tts-provider="primary">
            <option value="qwen-tts" ${tts.provider === "qwen-tts" ? "selected" : ""}>Qwen3-TTS（百炼）</option>
            <option value="gemini-tts" ${tts.provider === "gemini-tts" ? "selected" : ""}>Gemini 3.8 TTS</option>
            <option value="openai-tts" ${tts.provider === "openai-tts" ? "selected" : ""}>OpenAI 兼容 TTS</option>
          </select>
        </label>
        <label class="field">绑定 API 凭证
          <select data-slot-cred="tts-primary">${buildApiProfileSelectOptionsHtml(tts.credentialId || "", "保留原手动配置")}</select>
        </label>
        <label class="field">语音模型 ID
          ${comboHtml("api-slot-tts", tts.model, "qwen3-tts-instruct-flash / gemini-3.8-flash-tts")}
        </label>
      </div>
    </div>
  `);

  // 5. Fallback TTS
  rows.push(`
    <div class="api-slot-row ${ttsFb.type === "none" ? "is-disabled" : ""}" data-slot-kind="tts-fallback">
      <div class="api-slot-head">
        <div class="api-slot-title-wrap">
          <span class="badge">声音备轨</span>
          <div>
            <div class="api-slot-title">备用语音合成 TTS（容灾回退）</div>
            <div class="api-slot-desc">${ttsFb.type === "none" ? "当前未启用第二备轨" : `${esc(ttsFb.baseUrl || "官方默认地址")} · 音色 ${esc(ttsFb.voiceId || "-")}`}</div>
          </div>
        </div>
      </div>
      <div class="api-slot-controls is-triple">
        <label class="field">备轨引擎
          <select data-slot-tts-provider="fallback">
            <option value="none" ${ttsFb.type === "none" ? "selected" : ""}>不设备轨</option>
            <option value="qwen-tts" ${ttsFb.type === "qwen-tts" ? "selected" : ""}>Qwen3-TTS（百炼）</option>
            <option value="gemini-tts" ${ttsFb.type === "gemini-tts" ? "selected" : ""}>Gemini 3.8 TTS</option>
            <option value="openai-tts" ${ttsFb.type === "openai-tts" ? "selected" : ""}>OpenAI 兼容 TTS</option>
          </select>
        </label>
        <label class="field">绑定 API 凭证
          <select data-slot-cred="tts-fallback">${buildApiProfileSelectOptionsHtml(ttsFb.credentialId || "", "保留原手动配置")}</select>
        </label>
        <label class="field">备轨模型 ID
          ${comboHtml("api-slot-tts-fallback", ttsFb.model, "选择备轨语音模型")}
        </label>
      </div>
    </div>
  `);

  // 6. STT
  rows.push(`
    <div class="api-slot-row ${draft.stt?.enabled === false ? "is-disabled" : ""}" data-slot-kind="stt">
      <div class="api-slot-head">
        <div class="api-slot-title-wrap">
          <span class="badge">语音输入</span>
          <div>
            <div class="api-slot-title">语音转文字 STT（手机按住说话）</div>
            <div class="api-slot-desc">调用具备音频理解能力的多模态 LLM 端点（如 Gemini Flash）</div>
          </div>
        </div>
      </div>
      <div class="api-slot-controls is-single">
        <label class="field">指派 STT 端点
          <select data-slot-stt="1">${buildApiSlotEndpointSelectOptions(draft.stt?.endpointId || "", "自动选择（优先轻量 / Gemini 端点，否则主模型）")}</select>
        </label>
      </div>
    </div>
  `);

  slotList.innerHTML = rows.join("");
  enhanceAllNativeSelects(slotList);
}

function initApiOverviewAndCombobox() {
  // Global delegated Smart Model Combobox events (works across API Overview, PWA, Voice!)
  document.addEventListener("focusin", (e) => {
    const input = e.target instanceof Element ? e.target.closest(".model-combo-input") : null;
    if (!input) return;
    const wrap = input.closest(".model-combo-wrap");
    if (wrap) openModelComboPortal(wrap);
  });

  document.addEventListener("input", (e) => {
    const input = e.target instanceof Element ? e.target.closest(".model-combo-input") : null;
    if (!input || !activeModelCombo || activeModelCombo.input !== input) return;
    activeModelCombo.isFiltering = true;
    renderModelComboPortalOptions();
  });

  document.addEventListener("click", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const toggleBtn = target.closest("[data-combo-toggle]");
    if (toggleBtn) {
      const wrap = toggleBtn.closest(".model-combo-wrap");
      if (activeModelCombo && activeModelCombo.wrap === wrap) {
        closeModelComboPortal();
      } else if (wrap) {
        openModelComboPortal(wrap);
        wrap.querySelector(".model-combo-input")?.focus();
      }
      return;
    }
    const fetchBtn = target.closest("[data-combo-fetch]");
    if (fetchBtn) {
      const wrap = fetchBtn.closest(".model-combo-wrap");
      if (wrap) fetchModelsForComboWrap(wrap, true);
      return;
    }
    if (activeModelCombo && !target.closest("#modelComboPortal") && !target.closest(".model-combo-wrap")) {
      closeModelComboPortal();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && activeModelCombo) closeModelComboPortal();
  });

  window.addEventListener(
    "resize",
    () => {
      if (activeModelCombo) positionModelComboPortal(activeModelCombo.wrap, activeModelCombo.portal);
    },
    { passive: true }
  );
  window.addEventListener(
    "scroll",
    () => {
      if (activeModelCombo) positionModelComboPortal(activeModelCombo.wrap, activeModelCombo.portal);
    },
    { passive: true, capture: true }
  );

  // API Overview tab actions
  $("btnApiAddProfile")?.addEventListener("click", () => openApiProfileModal(null));
  $("btnSaveApiConfig")?.addEventListener("click", savePwaConfigFromForm);

  $("btnApiImportExisting")?.addEventListener("click", async () => {
    const btn = $("btnApiImportExisting");
    await withPwaButtonBusy(btn, "正在导入…", async () => {
      try {
        const data = await api("/api/pwa/profiles/import-existing", { method: "POST", body: "{}" });
        if (data.config) {
          setPwaDraftFromPublic(data.config);
          renderPwaConfig();
        }
        if (data.importedCount > 0 || data.boundSlots > 0) {
          toast(`已自动导入 ${data.importedCount} 个加密凭证，并绑定 ${data.boundSlots} 个槽位！`, "ok");
        } else {
          toast("当前所有已存 Key 都已经在凭证金库里啦，无需重复导入", "info");
        }
      } catch (err) {
        toast("导入已有 Key 失败：" + err.message, "err");
      }
    });
  });

  $("btnApiRefreshAllModels")?.addEventListener("click", async () => {
    const profiles = (state.pwaDraft?.apiProfiles || []).filter((p) => p.hasStoredKey || p.apiKey);
    if (!profiles.length) {
      toast("请先新增或导入至少一个已填 Key 的凭证档位", "warn");
      return;
    }
    const btn = $("btnApiRefreshAllModels");
    await withPwaButtonBusy(btn, "同步模型中…", async () => {
      let okCount = 0;
      for (const p of profiles) {
        try {
          const data = await api("/api/pwa/models/list", {
            method: "POST",
            body: JSON.stringify({
              credentialId: p.id,
              kind: p.kind,
              baseUrl: p.baseUrl,
              ...(p.apiKey ? { apiKey: p.apiKey } : {}),
              purpose: "all",
              saveToProfile: Boolean(p.hasStoredKey && state.pwaInfo?.storageReady && state.pwaInfo?.hasConfigKey)
            })
          });
          const liveIds = (data.result?.models || []).filter((m) => m.group === "live").map((m) => m.id).slice(0, 180);
          if (liveIds.length > 0) {
            p.cachedModels = liveIds;
            p.modelsFetchedAt = new Date().toISOString();
            okCount += 1;
          }
        } catch {}
      }
      renderApiOverview();
      toast(`已完成 ${okCount}/${profiles.length} 个凭证的在线模型拉取`, okCount > 0 ? "ok" : "warn");
    });
  });

  $("apiProfileGrid")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-prof-act]");
    if (!btn) return;
    const act = btn.dataset.profAct;
    const id = btn.dataset.profId;
    if (act === "fetch") {
      await refreshSingleApiProfileModels(id, btn);
    } else if (act === "edit") {
      openApiProfileModal(id);
    } else if (act === "delete") {
      const prof = getApiProfileById(id);
      if (!prof) return;
      const ok = await confirmModal({
        title: `删除凭证档位「${prof.name}」`,
        message: "删除后不会影响各槽位已保存的原有 Key，但取消引用绑定。点击「保存并加密推送」后正式生效。",
        confirmLabel: "移除档位",
        danger: true
      });
      if (!ok) return;
      state.pwaDraft.apiProfiles = state.pwaDraft.apiProfiles.filter((p) => p.id !== id);
      if (state.pwaDraft.llm.primary.credentialId === id) state.pwaDraft.llm.primary.credentialId = "";
      for (const fb of state.pwaDraft.llm.fallbacks) {
        if (fb.credentialId === id) fb.credentialId = "";
      }
      if (state.pwaDraft.tts?.credentialId === id) state.pwaDraft.tts.credentialId = "";
      if (state.pwaDraft.tts?.fallback?.credentialId === id) state.pwaDraft.tts.fallback.credentialId = "";
      renderPwaConfig();
      markPwaDirty();
      toast(`已移除凭证「${prof.name}」`, "ok");
    }
  });

  $("apiSlotMapList")?.addEventListener("click", (e) => {
    const jump = e.target.closest("[data-api-jump]");
    if (jump) switchTab(jump.dataset.apiJump);
  });

  $("apiSlotMapList")?.addEventListener("change", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target || !state.pwaDraft) return;
    const credSlot = target.dataset.slotCred;
    if (credSlot) {
      const nextCredId = String(target.value || "").trim();
      const prof = getApiProfileById(nextCredId);
      if (credSlot.startsWith("llm:")) {
        const epId = credSlot.slice(4);
        const ep = [state.pwaDraft.llm.primary, ...state.pwaDraft.llm.fallbacks].find((x) => x.id === epId);
        if (ep) {
          ep.credentialId = nextCredId;
          if (prof) {
            ep.baseUrl = resolveProfileBaseUrlClient(prof, "llm");
            ep.apiKey = "";
          }
        }
      } else if (credSlot === "tts-primary" && state.pwaDraft.tts) {
        state.pwaDraft.tts.credentialId = nextCredId;
        if (prof) {
          const prov = state.pwaDraft.tts.provider;
          const slot = prov === "qwen-tts" ? "tts-qwen" : prov === "openai-tts" ? "tts-openai" : "tts-gemini";
          state.pwaDraft.tts.baseUrl = resolveProfileBaseUrlClient(prof, slot);
          state.pwaDraft.tts.apiKey = "";
        }
      } else if (credSlot === "tts-fallback" && state.pwaDraft.tts?.fallback) {
        state.pwaDraft.tts.fallback.credentialId = nextCredId;
        if (prof) {
          const fbType = state.pwaDraft.tts.fallback.type;
          const slot = fbType === "qwen-tts" ? "tts-qwen" : fbType === "openai-tts" ? "tts-openai" : "tts-gemini";
          state.pwaDraft.tts.fallback.baseUrl = resolveProfileBaseUrlClient(prof, slot);
          state.pwaDraft.tts.fallback.apiKey = "";
        }
      }
      renderPwaConfig();
      markPwaDirty();
      return;
    }

    if (target.dataset.slotTtsProvider) {
      const which = target.dataset.slotTtsProvider;
      const val = String(target.value || "gemini-tts");
      if (which === "primary" && state.pwaDraft.tts) {
        state.pwaDraft.tts.provider = val;
        const wantedKind = val === "qwen-tts" ? "dashscope" : val === "openai-tts" ? "openai" : "gemini";
        const matched = (state.pwaDraft.apiProfiles || []).find((p) => p.kind === wantedKind && (p.hasStoredKey || p.apiKey));
        if (matched) {
          state.pwaDraft.tts.credentialId = matched.id;
          const slot = val === "qwen-tts" ? "tts-qwen" : val === "openai-tts" ? "tts-openai" : "tts-gemini";
          state.pwaDraft.tts.baseUrl = resolveProfileBaseUrlClient(matched, slot);
          state.pwaDraft.tts.apiKey = "";
        }
        if (val === "qwen-tts" && /^gemini-|^tts-/i.test(state.pwaDraft.tts.model)) {
          state.pwaDraft.tts.model = "qwen3-tts-instruct-flash";
        } else if (val === "gemini-tts" && /^qwen|^tts-/i.test(state.pwaDraft.tts.model)) {
          state.pwaDraft.tts.model = "gemini-3.8-flash-tts";
        } else if (val === "openai-tts" && /^qwen|^gemini-/i.test(state.pwaDraft.tts.model)) {
          state.pwaDraft.tts.model = "tts-1";
        }
      } else if (which === "fallback" && state.pwaDraft.tts?.fallback) {
        state.pwaDraft.tts.fallback.type = val;
      }
      renderPwaConfig();
      markPwaDirty();
      return;
    }

    if (target.dataset.slotSummary) {
      state.pwaDraft.summaryEndpointId = String(target.value || "").trim();
      if ($("pwaSummaryEndpointId")) $("pwaSummaryEndpointId").value = state.pwaDraft.summaryEndpointId;
      markPwaDirty();
      return;
    }

    if (target.dataset.slotStt) {
      if (state.pwaDraft.stt) state.pwaDraft.stt.endpointId = String(target.value || "").trim();
      if ($("pwaSttEndpointId")) $("pwaSttEndpointId").value = state.pwaDraft.stt?.endpointId || "";
      markPwaDirty();
      return;
    }
  });

  $("apiSlotMapList")?.addEventListener("input", (e) => {
    const input = e.target instanceof Element ? e.target.closest("[data-slot-model]") : null;
    if (!input || !state.pwaDraft) return;
    const kind = input.dataset.slotModel;
    const val = input.value.trim();
    if (kind === "api-slot-tts" && state.pwaDraft.tts) {
      state.pwaDraft.tts.model = val;
      if ($("pwaTtsModel")) $("pwaTtsModel").value = val;
    } else if (kind === "api-slot-tts-fallback" && state.pwaDraft.tts?.fallback) {
      state.pwaDraft.tts.fallback.model = val;
      if ($("pwaTtsFallbackModel")) $("pwaTtsFallbackModel").value = val;
    } else if (kind === "llm-slot") {
      const epId = input.closest(".model-combo-wrap")?.dataset?.endpointId;
      const ep = [state.pwaDraft.llm.primary, ...state.pwaDraft.llm.fallbacks].find((x) => x.id === epId);
      if (ep) {
        ep.model = val;
        const pwaInput = document.querySelector(`#tab-pwa .pwa-endpoint[data-endpoint-id="${CSS.escape(epId)}"] [data-field="model"]`);
        if (pwaInput) pwaInput.value = val;
      }
    }
    markPwaDirty();
  });
}

// ---- Initial Load & Focus Auto-Refresh ----

async function refreshAll() {
  await loadStatus();
  await Promise.all([loadPersonas(), loadMemories(), loadAssets(), loadHandoff()]);
  renderConsoleOverview();
  renderLiveCompanionPreview(false);
}

window.addEventListener("focus", () => {
  refreshAll().catch(() => {});
  loadPwaApprovals({ silent: true }).catch(() => {});
});

enhanceAllNativeSelects(document);
initVoiceAndExpressionEvents();
initApiOverviewAndCombobox();
initSpatialMicroInteractions();
switchTab(state.activeTab || "overview");
renderPwaOnboarding();
refreshAll().catch((e) => {
  $("brandSub").textContent = "连接异常：" + (e?.message || String(e));
  toast(e?.message || String(e), "err");
});
initializePwa().catch(() => {});
