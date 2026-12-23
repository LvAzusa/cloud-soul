const TAB_META = {
  chat: { title: "对话", subtitle: "随时续上云端记忆与对话" },
  gallery: { title: "资源库", subtitle: "轻缩略图秒开 · 点击查看原图" },
  journal: { title: "手记", subtitle: "多端零冲突回忆时间轴" },
  status: { title: "状态", subtitle: "云端金库、门锁与 PWA 运行环境" }
};

const LAYER_LABELS = {
  core: "核心",
  topic: "主题",
  journal: "手记"
};

const state = {
  health: null,
  personas: [],
  activePersonaId: localStorage.getItem("cs_active_persona") || "",
  vault: null,
  galleryTag: "全部",
  memoryLayer: "all",
  memoryQuery: "",
  memoryNewestFirst: true,
  chatHistory: [],
  chatAbortController: null
};

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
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
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function thumbUrl(asset) {
  return `/api/assets/${encodeURIComponent(asset.personaId)}/${asset.sha256}/thumb`;
}

function blobUrl(asset) {
  const q = asset.mimeType ? `?mime=${encodeURIComponent(asset.mimeType)}` : "";
  return `/api/assets/${encodeURIComponent(asset.personaId)}/${asset.sha256}/blob${q}`;
}

function chatStorageKey(personaId) {
  return `cs_chat_history_${personaId || "default"}`;
}

function loadChatHistory(personaId) {
  try {
    const raw = localStorage.getItem(chatStorageKey(personaId));
    const parsed = raw ? JSON.parse(raw) : [];
    state.chatHistory = Array.isArray(parsed) ? parsed.slice(-40) : [];
  } catch {
    state.chatHistory = [];
  }
}

function saveChatHistory() {
  if (!state.activePersonaId) return;
  try {
    localStorage.setItem(
      chatStorageKey(state.activePersonaId),
      JSON.stringify(state.chatHistory.slice(-40))
    );
  } catch {
    // Ignore storage quota errors
  }
}

function switchTab(tabId) {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabId);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabId}`);
  });
  const meta = TAB_META[tabId];
  if (meta) {
    document.getElementById("pageTitle").textContent =
      tabId === "chat" && state.vault?.persona
        ? state.vault.persona.displayName || state.vault.persona.name
        : meta.title;
    document.getElementById("pageSubtitle").textContent = meta.subtitle;
  }
}

function renderAvatar(el, asset) {
  if (asset) {
    el.innerHTML = `<img src="${thumbUrl(asset)}" alt="avatar" />`;
  } else {
    el.textContent = "✦";
  }
}

function renderChatFeed() {
  const feed = document.getElementById("chatFeed");
  if (state.chatHistory.length === 0) {
    const name = state.vault?.persona?.displayName || state.vault?.persona?.name || "CloudSoul";
    const desc = state.health?.llmConfigured
      ? `已加载 ${state.vault?.counts?.memories ?? 0} 条云端记忆，当前使用兼容模型 ${state.health.llmModel}。发一句消息开始聊天吧！`
      : `已加载 ${state.vault?.counts?.memories ?? 0} 条云端记忆。在 .dev.vars（或 wrangler secret）填入 LLM_BASE_URL、LLM_API_KEY、LLM_MODEL 后即可开聊。`;

    feed.innerHTML = `
      <div class="empty-card">
        <div class="star-badge">✦</div>
        <h2>${escapeHtml(name)} · 云端小屋</h2>
        <p>${escapeHtml(desc)}</p>
      </div>`;
    return;
  }

  feed.innerHTML = state.chatHistory
    .map(
      (msg) =>
        `<div class="bubble ${msg.role === "user" ? "user" : "assistant"}">${escapeHtml(msg.content)}</div>`
    )
    .join("");
  feed.scrollTop = feed.scrollHeight;
}

function renderPersonaHeader() {
  const vault = state.vault;
  const bondPill = document.getElementById("bondPill");
  if (!vault?.persona) {
    bondPill.hidden = true;
    return;
  }

  const p = vault.persona;
  const displayName = p.displayName || p.name;
  document.getElementById("brandName").textContent = displayName;

  const avatarAsset =
    vault.assets.find((a) => a.id === p.avatarAssetId) ||
    vault.assets.find((a) => a.mimeType?.startsWith("image/"));
  renderAvatar(document.getElementById("brandAvatar"), avatarAsset);
  renderAvatar(document.getElementById("mobileAvatar"), avatarAsset);

  if (p.relationship) {
    const rel = p.relationship;
    const parts = [rel.relationshipLabel, `♥ ${rel.intimacy}`];
    if (rel.mood) parts.push(rel.mood);
    bondPill.textContent = parts.join(" · ");
    bondPill.hidden = false;
  } else {
    bondPill.hidden = true;
  }

  const activeTab = document.querySelector(".nav-btn.active")?.dataset.tab;
  if (activeTab === "chat") {
    document.getElementById("pageTitle").textContent = displayName;
  }

  const rel = p.relationship;
  document.getElementById("personaDetails").innerHTML = [
    ["当前人设", `${displayName} (${p.id} v${p.version})`],
    ["关系定位", rel ? `${rel.relationshipLabel} · 亲密度 ${rel.intimacy}` : "-"],
    ["当前心境", rel?.mood || "-"],
    [
      "记忆统计",
      `共 ${vault.counts.memories}（核心 ${vault.counts.core} / 主题 ${vault.counts.topic} / 手记 ${vault.counts.journal}）`
    ],
    ["资源统计", `${vault.counts.assets} 项 · ${vault.counts.eventFiles} 个事件分片`]
  ]
    .map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`)
    .join("");
}

function renderGallery() {
  const grid = document.getElementById("galleryGrid");
  const filterRow = document.getElementById("galleryTagFilters");
  const countEl = document.getElementById("galleryCount");
  const assets = state.vault?.assets || [];

  if (assets.length === 0) {
    filterRow.innerHTML = "";
    countEl.textContent = "0 项资源";
    grid.innerHTML = `
      <div class="empty-card" style="grid-column: 1 / -1">
        <div class="star-badge">🖼️</div>
        <h2>云端资源库暂无内容</h2>
        <p>请确认 <code>wrangler.jsonc</code> 已绑定你的 R2 Bucket，并使用 <code>npm.cmd run dev:remote</code> 连接真实云端数据。</p>
      </div>`;
    return;
  }

  const tagCounts = new Map();
  for (const a of assets) {
    for (const tag of a.tags || []) {
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }
  }
  const topTags = [
    "全部",
    ...Array.from(tagCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([t]) => t)
  ];

  if (!topTags.includes(state.galleryTag)) {
    state.galleryTag = "全部";
  }

  filterRow.innerHTML = topTags
    .map(
      (tag) =>
        `<button class="chip ${tag === state.galleryTag ? "active" : ""}" data-tag="${escapeHtml(tag)}" type="button">${escapeHtml(tag)}</button>`
    )
    .join("");

  filterRow.querySelectorAll(".chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.galleryTag = btn.dataset.tag;
      renderGallery();
    });
  });

  const filtered =
    state.galleryTag === "全部"
      ? assets
      : assets.filter((a) => (a.tags || []).includes(state.galleryTag));

  countEl.textContent = `${filtered.length} / ${assets.length} 项资源`;

  grid.innerHTML = filtered
    .map(
      (asset) => `
      <button class="asset-card" data-asset-id="${escapeHtml(asset.id)}" type="button">
        <div class="asset-thumb-wrap">
          <img src="${thumbUrl(asset)}" alt="${escapeHtml(asset.filename)}" loading="lazy" />
        </div>
        <div class="asset-caption">
          <strong>${escapeHtml(asset.filename)}</strong>
          <p>${escapeHtml(asset.summary)}</p>
        </div>
      </button>`
    )
    .join("");

  grid.querySelectorAll(".asset-card").forEach((card) => {
    card.addEventListener("click", () => {
      const asset = assets.find((a) => a.id === card.dataset.assetId);
      if (asset) openLightbox(asset);
    });
  });
}

function openLightbox(asset) {
  document.getElementById("lightboxTitle").textContent = asset.filename;
  const img = document.getElementById("lightboxImg");
  img.src = blobUrl(asset);
  img.alt = asset.filename;
  document.getElementById("lightboxSummary").textContent = asset.summary || "";
  document.getElementById("lightboxTags").innerHTML = (asset.tags || [])
    .map((t) => `<span class="tag-pill">#${escapeHtml(t)}</span>`)
    .join("");
  document.getElementById("lightboxMeta").textContent =
    `${formatBytes(asset.size)} · ${formatDate(asset.createdAt)} · SHA256 ${asset.sha256.slice(0, 12)}...`;
  document.getElementById("lightboxModal").hidden = false;
}

function localStampNow() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2600);
}

function openMemoryModal(prefill = {}) {
  document.getElementById("memTitle").value = prefill.title || `${localStampNow()} `;
  document.getElementById("memLayer").value = prefill.layer || "journal";
  document.getElementById("memMood").value = prefill.mood || "";
  document.getElementById("memImportance").value = String(prefill.importance || 4);
  document.getElementById("memTags").value = prefill.tags || "手机端, 日常";
  document.getElementById("memContent").value = prefill.content || "";
  document.getElementById("memError").hidden = true;
  document.getElementById("memoryModal").hidden = false;
}

function closeMemoryModal() {
  document.getElementById("memoryModal").hidden = true;
}

function closeLightbox() {
  document.getElementById("lightboxModal").hidden = true;
  document.getElementById("lightboxImg").src = "";
}

function renderMemories() {
  const listEl = document.getElementById("memoryList");
  const memories = state.vault?.memories || [];
  const assetsById = new Map((state.vault?.assets || []).map((a) => [a.id, a]));

  if (memories.length === 0) {
    listEl.innerHTML = `
      <div class="empty-card">
        <div class="star-badge">📔</div>
        <h2>暂无云端回忆</h2>
        <p>连接真实 R2 金库后，所有 <code>core</code> / <code>topic</code> / <code>journal</code> 记忆都会自动重放显示在这里。</p>
      </div>`;
    return;
  }

  const q = state.memoryQuery.trim().toLowerCase();
  let filtered = memories.filter((m) => {
    if (state.memoryLayer !== "all" && m.layer !== state.memoryLayer) return false;
    if (!q) return true;
    const hay = `${m.title}\n${m.content}\n${(m.tags || []).join(" ")}`.toLowerCase();
    return hay.includes(q);
  });

  filtered = [...filtered].sort((a, b) => {
    const keyA = a.title.match(/^\d{4}-\d{2}-\d{2}/) ? a.title : a.createdAt;
    const keyB = b.title.match(/^\d{4}-\d{2}-\d{2}/) ? b.title : b.createdAt;
    return state.memoryNewestFirst ? keyB.localeCompare(keyA) : keyA.localeCompare(keyB);
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-card"><p>没有匹配当前筛选条件的记忆。</p></div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((m) => {
      const linkedAssets = (m.linkedAssetIds || [])
        .map((id) => assetsById.get(id))
        .filter(Boolean);

      const linkedHtml = linkedAssets.length
        ? `<div class="linked-thumbs">${linkedAssets
            .map(
              (a) =>
                `<button class="linked-thumb-btn" data-asset-id="${escapeHtml(a.id)}" type="button" title="${escapeHtml(a.filename)}"><img src="${thumbUrl(a)}" alt="${escapeHtml(a.filename)}" loading="lazy" /></button>`
            )
            .join("")}</div>`
        : "";

      return `
        <article class="memory-card">
          <div class="memory-head">
            <h3>${escapeHtml(m.title)}</h3>
            <div class="memory-badges">
              ${m.mood ? `<span class="badge mood">${escapeHtml(m.mood)}</span>` : ""}
              <span class="badge layer-${escapeHtml(m.layer)}">${LAYER_LABELS[m.layer] || m.layer}</span>
            </div>
          </div>
          <div class="memory-body">${escapeHtml(m.content)}</div>
          ${linkedHtml}
          <div class="tag-row">
            ${(m.tags || []).map((t) => `<span class="tag-pill">#${escapeHtml(t)}</span>`).join("")}
          </div>
          <div class="memory-foot">
            <span>${formatDate(m.updatedAt || m.createdAt)}</span>
            <span>重要度 ${"★".repeat(Math.max(1, Math.min(5, m.importance || 3)))}</span>
          </div>
        </article>`;
    })
    .join("");

  listEl.querySelectorAll(".linked-thumb-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const asset = assetsById.get(btn.dataset.assetId);
      if (asset) openLightbox(asset);
    });
  });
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

async function loadVault() {
  const listRes = await fetch("/api/personas", { cache: "no-store" });
  if (listRes.status === 401) {
    document.getElementById("loginModal").hidden = false;
    return;
  }
  if (!listRes.ok) {
    const err = await listRes.json().catch(() => ({}));
    document.getElementById("pageSubtitle").textContent = err.error || "R2 尚未连接";
    return;
  }

  const listData = await listRes.json();
  state.personas = listData.personas || [];
  if (state.personas.length === 0) {
    state.vault = null;
    renderGallery();
    renderMemories();
    renderChatFeed();
    document.getElementById("pageSubtitle").textContent =
      "当前 R2 Bucket 为空（本地模拟模式正常；用 dev:remote 可连真实云端）";
    return;
  }

  if (!state.activePersonaId || !state.personas.some((p) => p.id === state.activePersonaId)) {
    state.activePersonaId = state.personas[0].id;
    localStorage.setItem("cs_active_persona", state.activePersonaId);
  }
  renderPersonaSelector();

  const vaultRes = await fetch(
    `/api/vault?personaId=${encodeURIComponent(state.activePersonaId)}`,
    { cache: "no-store" }
  );
  if (!vaultRes.ok) return;
  const vaultData = await vaultRes.json();
  state.vault = vaultData.vault;

  loadChatHistory(state.activePersonaId);
  renderPersonaHeader();
  renderChatFeed();
  renderGallery();
  renderMemories();
}

async function checkHealthAndBoot() {
  const pill = document.getElementById("healthPill");
  const text = document.getElementById("healthText");
  const details = document.getElementById("healthDetails");
  const modelTag = document.getElementById("chatModelTag");

  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    const data = await res.json();
    state.health = data;

    pill.classList.add("ok");
    text.textContent = data.r2Bound ? "云端在线" : "Worker 在线";
    document.getElementById("navDeviceTag").textContent = data.deviceId || "mobile-pwa";
    document.getElementById("authWarnBanner").hidden = Boolean(data.authEnabled);
    document.getElementById("btnLogout").hidden = !(data.authEnabled && data.authenticated);
    modelTag.textContent = data.llmConfigured
      ? `模型: ${data.llmModel}`
      : "模型未配置（在 .dev.vars 填入 LLM_*）";

    details.innerHTML = [
      ["服务版本", data.version],
      ["密码门锁", data.authEnabled ? (data.authenticated ? "已解锁" : "已上锁") : "未设置（本地预览）"],
      ["R2 金库绑定", data.r2Bound ? "已绑定" : "未绑定"],
      ["兼容 LLM 接口", data.llmConfigured ? `已就绪 (${data.llmModel})` : "未配置"],
      ["Bucket 前缀", data.vaultPrefix],
      ["设备标识", data.deviceId]
    ]
      .map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`)
      .join("");

    if (data.authEnabled && !data.authenticated) {
      document.getElementById("loginModal").hidden = false;
      return;
    }

    document.getElementById("loginModal").hidden = true;
    await loadVault();
  } catch (err) {
    text.textContent = "连接失败";
    details.innerHTML = `<div><dt>错误</dt><dd>${escapeHtml(String(err))}</dd></div>`;
  }
}

async function sendChatMessage(text) {
  const feed = document.getElementById("chatFeed");
  const btn = document.getElementById("btnSendChat");

  // Push user message and re-render
  state.chatHistory.push({ role: "user", content: text });
  saveChatHistory();
  renderChatFeed();

  // Create live streaming assistant bubble
  const assistantBubble = document.createElement("div");
  assistantBubble.className = "bubble assistant";
  assistantBubble.textContent = "...";
  feed.appendChild(assistantBubble);
  feed.scrollTop = feed.scrollHeight;

  const controller = new AbortController();
  state.chatAbortController = controller;
  btn.textContent = "停止";

  let replyText = "";
  let reasoningStarted = false;

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        personaId: state.activePersonaId,
        messages: state.chatHistory.slice(-20),
        localTime: new Date().toLocaleString("zh-CN", { hour12: false })
      })
    });

    if (res.status === 401) {
      assistantBubble.remove();
      document.getElementById("loginModal").hidden = false;
      return;
    }

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      assistantBubble.className = "bubble error";
      assistantBubble.textContent = errData.error || `请求失败 (${res.status})`;
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        for (const rawLine of frame.split("\n")) {
          const line = rawLine.trim();
          if (!line.startsWith("data:")) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr) continue;
          try {
            const ev = JSON.parse(payloadStr);
            if (ev.type === "reasoning" && !replyText) {
              if (!reasoningStarted) {
                reasoningStarted = true;
                assistantBubble.innerHTML = `<span class="reasoning-note">思考中...</span>`;
              }
            } else if (ev.type === "delta" && ev.content) {
              replyText += ev.content;
              assistantBubble.textContent = replyText;
              feed.scrollTop = feed.scrollHeight;
            } else if (ev.type === "error") {
              assistantBubble.className = "bubble error";
              assistantBubble.textContent = `流式中断: ${ev.error}`;
            }
          } catch {
            // Skip malformed frame
          }
        }
      }
    }

    if (replyText.trim()) {
      state.chatHistory.push({ role: "assistant", content: replyText });
      saveChatHistory();
    } else if (assistantBubble.textContent === "...") {
      assistantBubble.className = "bubble error";
      assistantBubble.textContent = "模型未返回正文内容，请检查模型名与接口配置。";
    }
  } catch (err) {
    if (err.name === "AbortError") {
      if (replyText.trim()) {
        state.chatHistory.push({ role: "assistant", content: replyText });
        saveChatHistory();
      } else {
        assistantBubble.textContent = "（已停止生成）";
      }
    } else {
      assistantBubble.className = "bubble error";
      assistantBubble.textContent = `网络错误: ${err.message}`;
    }
  } finally {
    state.chatAbortController = null;
    btn.textContent = "发送";
  }
}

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
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;

  document.getElementById("displayMode").textContent = standalone
    ? "独立 App (Standalone)"
    : "浏览器标签页";

  const updateSize = () => {
    document.getElementById("viewportSize").textContent =
      `${window.innerWidth} × ${window.innerHeight}`;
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

function setupEvents() {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.getElementById("btnDismissTip").addEventListener("click", () => {
    document.getElementById("iosInstallTip").hidden = true;
  });

  // Login form
  document.getElementById("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const pwd = document.getElementById("loginPassword").value;
    const errEl = document.getElementById("loginError");
    errEl.hidden = true;

    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: pwd })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      errEl.textContent = data.error || "解锁失败";
      errEl.hidden = false;
      return;
    }
    document.getElementById("loginPassword").value = "";
    await checkHealthAndBoot();
  });

  document.getElementById("btnLogout").addEventListener("click", async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    state.vault = null;
    await checkHealthAndBoot();
  });

  document.getElementById("btnRefreshVault").addEventListener("click", () => {
    checkHealthAndBoot();
  });

  document.getElementById("personaSelect").addEventListener("change", (e) => {
    state.activePersonaId = e.target.value;
    localStorage.setItem("cs_active_persona", state.activePersonaId);
    loadVault();
  });

  document.getElementById("btnClearChat").addEventListener("click", () => {
    if (state.chatAbortController) {
      state.chatAbortController.abort();
    }
    state.chatHistory = [];
    saveChatHistory();
    renderChatFeed();
  });

  document.getElementById("btnSaveChatMemory").addEventListener("click", () => {
    if (state.chatHistory.length === 0) {
      showToast("先聊两句再存成手记吧~");
      return;
    }
    const recent = state.chatHistory.slice(-4);
    const draft = recent
      .map((m) => `${m.role === "user" ? "我" : state.vault?.persona?.displayName || "TA"}：${m.content}`)
      .join("\n\n");
    openMemoryModal({
      title: `${localStampNow()} 随身小屋对话摘录`,
      tags: "手机端, 对话摘录",
      mood: "心动",
      content: draft
    });
  });

  document.getElementById("btnNewMemory").addEventListener("click", () => {
    openMemoryModal();
  });

  document.getElementById("btnCloseMemoryModal").addEventListener("click", closeMemoryModal);
  document.getElementById("btnCancelMemory").addEventListener("click", closeMemoryModal);
  document.getElementById("memoryModal").addEventListener("click", (e) => {
    if (e.target.id === "memoryModal") closeMemoryModal();
  });

  document.getElementById("memoryForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("memError");
    const submitBtn = document.getElementById("btnSubmitMemory");
    errEl.hidden = true;

    const title = document.getElementById("memTitle").value.trim();
    const content = document.getElementById("memContent").value.trim();
    const layer = document.getElementById("memLayer").value;
    const mood = document.getElementById("memMood").value.trim();
    const importance = Number(document.getElementById("memImportance").value) || 4;
    const tags = document
      .getElementById("memTags")
      .value.split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (!title || !content) {
      errEl.textContent = "标题和正文不能为空";
      errEl.hidden = false;
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "同步中...";
    try {
      const res = await fetch("/api/memories", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          personaId: state.activePersonaId,
          title,
          content,
          layer,
          mood,
          importance,
          tags
        })
      });
      if (res.status === 401) {
        closeMemoryModal();
        document.getElementById("loginModal").hidden = false;
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || "写入失败";
        errEl.hidden = false;
        return;
      }
      closeMemoryModal();
      showToast("已写入云端金库，电脑端同步即见！");
      await loadVault();
    } catch (err) {
      errEl.textContent = `网络错误: ${err.message}`;
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "同步到云端";
    }
  });

  // Memory filters
  document.querySelectorAll("#memoryLayerFilters .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#memoryLayerFilters .chip").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.memoryLayer = btn.dataset.layer;
      renderMemories();
    });
  });

  document.getElementById("memorySearch").addEventListener("input", (e) => {
    state.memoryQuery = e.target.value;
    renderMemories();
  });

  document.getElementById("btnToggleSort").addEventListener("click", (e) => {
    state.memoryNewestFirst = !state.memoryNewestFirst;
    e.target.textContent = state.memoryNewestFirst ? "最新优先" : "最早优先";
    renderMemories();
  });

  // Lightbox
  document.getElementById("btnCloseLightbox").addEventListener("click", closeLightbox);
  document.getElementById("lightboxModal").addEventListener("click", (e) => {
    if (e.target.id === "lightboxModal") closeLightbox();
  });

  // Streaming chat composer
  const input = document.getElementById("chatInput");
  const autoResize = () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(120, input.scrollHeight)}px`;
  };
  input.addEventListener("input", autoResize);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      document.getElementById("chatForm").requestSubmit();
    }
  });

  document.getElementById("chatForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.chatAbortController) {
      state.chatAbortController.abort();
      return;
    }
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    autoResize();
    await sendChatMessage(text);
  });
}

setupEvents();
updateEnvironmentInfo();
registerServiceWorker();
checkHealthAndBoot();
