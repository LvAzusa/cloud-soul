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
  memLayer: "",
  memOnlyAuto: false,
  memArchived: false,
  memView: localStorage.getItem("cs_mem_view") || "cards",
  memOrder: localStorage.getItem("cs_mem_order") || "desc",
  assetTag: "",
  assetView: localStorage.getItem("cs_asset_view") || "grid",
  autoSyncWrite: localStorage.getItem("cs_auto_sync_write") !== "false",
  pendingFiles: [],
  lightboxIndex: -1,
  syncing: false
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
  sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="2" y1="14" x2="6" y2="14"/><line x1="10" y1="8" x2="14" y2="8"/><line x1="18" y1="16" x2="22" y2="16"/>'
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

// ---- Theme Studio & Tabs ----

const persistThemeToServer = debounce(async (settings) => {
  try {
    await api("/api/theme", { method: "POST", body: JSON.stringify({ theme: settings }) });
  } catch {
    // Local storage already persisted
  }
}, 400);

function setTheme(next, syncServer = true) {
  state.theme = applyThemeSettings(next, assetThumbUrl);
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

function switchTab(tabName) {
  closeActiveCustomDropdown();
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
  document.querySelectorAll(".section").forEach((s) => s.classList.toggle("active", s.id === "tab-" + tabName));
}
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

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
  state.personas = data.personas;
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
  list.innerHTML = state.personas.map((p) => {
    const isActive = p.id === state.activePersonaId;
    const counts = state.perPersonaCounts[p.id] || { memories: 0, autoMemories: 0, assets: 0 };
    const autoCfg = p.autoMemory ?? { enabled: true, sensitivity: "balanced" };
    const sensText = autoCfg.sensitivity === "low" ? "克制" : autoCfg.sensitivity === "high" ? "细腻" : "均衡";
    const autoBadge = autoCfg.enabled
      ? `<span class="badge auto-mem">${uiIcon("sparkles", 11)} 自主记忆 · ${sensText}</span>`
      : `<span class="badge">自主记忆已关</span>`;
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
          ${tagsHtml}
        </div>
        <div class="row">
          ${isActive
            ? `<button class="btn-ghost btn-sm" data-p-act="deactivate" data-id="${esc(p.id)}">暂不启用</button>`
            : `<button class="btn-primary btn-sm" data-p-act="activate" data-id="${esc(p.id)}">设为默认</button>`}
          <button class="btn-secondary btn-sm" data-p-act="enterVault" data-id="${esc(p.id)}">进入独立库</button>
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
      if (act === "activate" || act === "deactivate") {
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
  const autoCfg = card?.autoMemory ?? { enabled: true, sensitivity: "balanced", customCriteria: "" };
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
        <span class="row between"><span>完整人设 Prompt 正文 *</span><span id="epCount" class="muted"></span></span>
        <textarea id="epPrompt" style="min-height:200px">${esc(card?.systemPrompt || "")}</textarea>
      </label>
    `,
    footerHtml: `
      <button id="epCancel" class="btn-secondary">取消</button>
      <button id="epSave" class="btn-primary">保存人设卡</button>
    `,
    onMount: (body, footer) => {
      const promptEl = body.querySelector("#epPrompt");
      const countEl = body.querySelector("#epCount");
      const updateCount = () => {
        const len = promptEl.value.length;
        countEl.textContent = `${len} 字符 · ≈ ${Math.ceil(len * 0.65)} Tokens`;
      };
      promptEl.addEventListener("input", updateCount);
      updateCount();

      footer.querySelector("#epCancel").onclick = closeModal;
      footer.querySelector("#epSave").onclick = async () => {
        try {
          await api("/api/personas", {
            method: "POST",
            body: JSON.stringify({
              id: card?.id || undefined,
              name: body.querySelector("#epName").value,
              displayName: body.querySelector("#epDisplay").value || undefined,
              description: body.querySelector("#epDesc").value,
              tags: splitTags(body.querySelector("#epTags").value),
              anchorSummary: body.querySelector("#epAnchor").value || undefined,
              systemPrompt: promptEl.value,
              autoMemory: {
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

// ---- Handoff ----

async function loadHandoff() {
  const pid = getCurrentVaultPersonaId();
  const qs = pid ? `?personaId=${encodeURIComponent(pid)}` : "";
  const { handoff } = await api("/api/handoff" + qs);
  state.handoff = handoff;
  const banner = $("handoffBanner");
  if (!handoff) {
    banner.style.display = "none";
    return;
  }
  banner.style.display = "flex";
  const stepsHtml = (handoff.nextSteps || []).map((s) => `<li>${esc(s)}</li>`).join("");
  banner.innerHTML = `
    <div class="row between">
      <strong>跨端接力快照 · 来自 ${esc(handoff.deviceName)}</strong>
      <div class="row" style="gap:6px">
        <span class="muted">${formatRelTime(handoff.updatedAt)}</span>
        <button id="btnUpdateHandoff" class="btn-secondary btn-sm">更新</button>
      </div>
    </div>
    <div>${esc(handoff.summary)}</div>
    ${stepsHtml ? `<ul style="margin:0;padding-left:18px;color:var(--text-2);font-size:12px">${stepsHtml}</ul>` : ""}
  `;
  $("btnUpdateHandoff").onclick = openHandoffModal;
}

function openHandoffModal() {
  const h = state.handoff;
  openModal({
    title: "保存跨端续聊接力快照",
    bodyHtml: `
      <div class="muted">离开这台电脑前写一句当前进度，另一台电脑新开对话时会自动带入。</div>
      <label class="field">当前进度总结 *
        <textarea id="hoSummary" placeholder="例如：完成了 R2 接入和 12 张立绘入库...">${esc(h?.summary || "")}</textarea>
      </label>
      <label class="field">下一步计划（每行一条）
        <textarea id="hoSteps" style="min-height:72px" placeholder="回家在第二台电脑测试配对&#10;体验缩略图懒加载">${esc((h?.nextSteps || []).join("\n"))}</textarea>
      </label>
    `,
    footerHtml: `<button id="hoCancel" class="btn-secondary">取消</button><button id="hoSave" class="btn-primary">保存并同步</button>`,
    onMount: (body, footer) => {
      footer.querySelector("#hoCancel").onclick = closeModal;
      footer.querySelector("#hoSave").onclick = async () => {
        try {
          const nextSteps = body.querySelector("#hoSteps").value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          await api("/api/handoff", {
            method: "POST",
            body: JSON.stringify({
              personaId: getCurrentVaultPersonaId() || undefined,
              summary: body.querySelector("#hoSummary").value,
              nextSteps
            })
          });
          closeModal();
          toast("接力快照已保存", "ok");
          await maybeAutoSync();
          await loadHandoff();
        } catch (e) {
          toast(e.message, "err");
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
              source: mem?.source || "user"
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

// ---- Assets Gallery, Thumbnails, Drag-and-Drop & Lightbox ----

async function loadAssets() {
  const pid = getCurrentVaultPersonaId();
  if (!pid) {
    state.assets = [];
    renderAssetTagChips();
    renderAssets();
    return;
  }
  const q = $("aSearch").value.trim();
  const qs = new URLSearchParams();
  qs.set("personaId", pid);
  if (q) qs.set("q", q);
  const { assets } = await api("/api/assets?" + qs.toString());
  state.assets = assets;
  if (!q && pid === state.activePersonaId) {
    state.heroAssets = assets;
  }
  updateThumbBackfillBar();
  renderAssetTagChips();
  renderAssets();
  renderHeroPersona();
  renderMemories(); // Keep bi-directional mini thumbnails fresh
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
  const counts = new Map();
  for (const a of state.assets) {
    for (const t of a.tags || []) {
      counts.set(t, (counts.get(t) || 0) + 1);
    }
  }
  const topTags = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([tag]) => tag);

  if (state.assetTag && !counts.has(state.assetTag)) state.assetTag = "";

  const wrap = $("assetTagChips");
  wrap.innerHTML = [
    `<button class="chip ${state.assetTag === "" ? "active" : ""}" data-atag="">全部 (${state.assets.length})</button>`,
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

function renderAssets() {
  const filtered = state.assetTag
    ? state.assets.filter((a) => (a.tags || []).includes(state.assetTag))
    : state.assets;
  state.filteredAssets = filtered;

  const container = $("assetContainer");
  container.className = state.assetView === "grid" ? "asset-grid" : "stack";

  if (!filtered.length) {
    container.innerHTML = `<div class="empty-state" style="grid-column:1/-1">暂无匹配资源，可拖拽或按 Ctrl+V 粘贴图片入库。</div>`;
    return;
  }

  if (state.assetView === "grid") {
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
      return `
        <div class="asset-tile" data-asset-idx="${idx}">
          <div class="asset-thumb">
            ${thumb}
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
    container.innerHTML = filtered.map((a, idx) => `
      <div class="item-card" data-asset-idx="${idx}" style="cursor:pointer">
        <div class="row between">
          <strong>${esc(a.filename)}</strong>
          <span class="badge ${a.cachedLocally ? "ok" : ""}">${a.cachedLocally ? "已缓存" : "仅云端"} · ${formatBytes(a.size)}</span>
        </div>
        <div class="muted">${esc(a.summary)}</div>
        <div class="row" style="gap:4px">${(a.tags || []).map((t) => `<span class="badge">#${esc(t)}</span>`).join("")}</div>
      </div>
    `).join("");
  }

  container.querySelectorAll("[data-asset-idx]").forEach((el) => {
    el.addEventListener("click", () => openAssetLightbox(Number(el.dataset.assetIdx)));
  });
}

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
      <label class="field">语义摘要（修改后可立即保存）
        <textarea id="lbSummary" style="min-height:58px">${esc(asset.summary)}</textarea>
      </label>
      <label class="field">标签（逗号分隔）
        <input id="lbTags" value="${esc((asset.tags || []).join(", "))}" />
      </label>
    `,
    footerHtml: `
      <div class="row between" style="width:100%">
        <div class="row" style="gap:6px">
          ${isImageAsset(asset) && state.activePersonaId ? `<button id="lbSetAvatar" class="btn-secondary btn-sm">设为人设头像</button>` : ""}
          ${isImageAsset(asset) ? `<button id="lbSetWallpaper" class="btn-secondary btn-sm">设为背景壁纸</button>` : ""}
          <button id="lbExport" class="btn-secondary btn-sm">导出到本地</button>
          <a href="${dlUrl}" target="_blank" style="text-decoration:none"><button type="button" class="btn-ghost btn-sm">原图打开</button></a>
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
        await api(`/api/assets/${encodeURIComponent(asset.id)}/update`, {
          method: "POST",
          body: JSON.stringify({
            summary: body.querySelector("#lbSummary").value.trim(),
            tags: splitTags(body.querySelector("#lbTags").value)
          })
        });
        toast("资源摘要与标签已更新", "ok");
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

async function uploadSingleFile({ file, filename, summary, tags }) {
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
      tags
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

$("btnCancelUpload").addEventListener("click", () => {
  state.pendingFiles = [];
  fileInput.value = "";
  $("uploadQueueBox").style.display = "none";
});

$("btnConfirmUpload").addEventListener("click", async () => {
  if (!state.pendingFiles.length) return;
  const baseSummary = $("aUploadSummary").value.trim();
  const tags = splitTags($("aUploadTags").value);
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
      await uploadSingleFile({ file, filename: file.name, summary, tags });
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
      <label class="field">语义摘要（方便以后在另一台电脑按意思搜到）
        <input id="pasteSummary" placeholder="例如：新定妆立绘 / 关键架构截图" />
      </label>
      <label class="field">标签（逗号分隔）
        <input id="pasteTags" placeholder="立绘, 截图, 素材" />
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
          const baseSummary = body.querySelector("#pasteSummary").value.trim();
          const tags = splitTags(body.querySelector("#pasteTags").value);
          const autoSync = body.querySelector("#pasteAutoSync").checked;

          for (let i = 0; i < files.length; i++) {
            const f = files[i];
            const fname = files.length === 1 ? (customName || defaultName) : (f.name || `clip-${i + 1}-${defaultName}`);
            const summary = files.length === 1
              ? (baseSummary || fname)
              : (baseSummary ? `${baseSummary} - ${fname}` : fname);
            await uploadSingleFile({ file: f, filename: fname, summary, tags });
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
  } catch (e) {
    toast(e.message, "err");
  }
});

$("btnTestS3").addEventListener("click", async () => {
  try {
    const { result } = await api("/api/s3/test", { method: "POST", body: "{}" });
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
  } catch (e) {
    toast("导入失败：" + e.message, "err");
  }
});

// ---- Initial Load & Focus Auto-Refresh ----

async function refreshAll() {
  await loadStatus();
  await Promise.all([loadPersonas(), loadMemories(), loadAssets(), loadHandoff()]);
}

window.addEventListener("focus", () => {
  refreshAll().catch(() => {});
});

enhanceAllNativeSelects(document);
refreshAll().catch((e) => {
  $("brandSub").textContent = "连接异常：" + (e?.message || String(e));
  toast(e?.message || String(e), "err");
});
