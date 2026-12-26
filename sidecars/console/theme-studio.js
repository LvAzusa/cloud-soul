// CloudSoul Theme Studio — 6 Curated Presets + Obsidian-style Appearance Customization
(function (globalScope) {
const THEME_PRESETS = [
  {
    id: "ethereal",
    name: "星云手账",
    en: "Ethereal Companion",
    mode: "dark",
    desc: "暮紫半透星云玻璃 × 柔粉星金点缀，温暖陪伴与立绘衣橱首选",
    palette: {
      bg: "#141123",
      surfaceLowest: "#0e0c1e",
      surfaceLow: "#1c192c",
      surface: "#201d30",
      surfaceHigh: "#2b273b",
      text: "#e6dffa",
      text2: "#cfc2d6",
      muted: "#988d9f",
      borderRgb: "184, 156, 224",
      accent: "#b76dff",
      accentSoft: "#ddb7ff",
      secondary: "#f472b6",
      tertiary: "#fabc4e",
      ok: "#34d399",
      warn: "#f59e0b",
      danger: "#fb7185"
    },
    defaults: {
      ambientGlow: 1,
      radius: 14,
      surfaceOpacity: 84,
      glassBlur: 14,
      borderStrength: "normal",
      density: "comfortable",
      fontPreset: "modern",
      fontSize: 13,
      assetAspect: "4/5"
    }
  },
  {
    id: "studio",
    name: "精密星图",
    en: "Refined IDE Studio",
    mode: "dark",
    desc: "黑曜蓝深邃工作台 × 1px 精工线条，无缝融入代码编辑器侧栏",
    palette: {
      bg: "#081425",
      surfaceLowest: "#040e1f",
      surfaceLow: "#111c2d",
      surface: "#152031",
      surfaceHigh: "#1f2a3c",
      text: "#d8e3fb",
      text2: "#bdc8d1",
      muted: "#87929a",
      borderRgb: "135, 165, 205",
      accent: "#38bdf8",
      accentSoft: "#8ed5ff",
      secondary: "#818cf8",
      tertiary: "#ffc176",
      ok: "#22c55e",
      warn: "#f59e0b",
      danger: "#f87171"
    },
    defaults: {
      ambientGlow: 1,
      radius: 9,
      surfaceOpacity: 92,
      glassBlur: 10,
      borderStrength: "crisp",
      density: "compact",
      fontPreset: "modern",
      fontSize: 12.5,
      assetAspect: "4/5"
    }
  },
  {
    id: "editorial",
    name: "晨纸编辑部",
    en: "Editorial Minimal",
    mode: "light",
    desc: "温润淡紫宣纸白 × 衬线标题与大留白，长篇翻阅回忆手记极护眼",
    palette: {
      bg: "#fbf8ff",
      surfaceLowest: "#ffffff",
      surfaceLow: "#f4f2fd",
      surface: "#ffffff",
      surfaceHigh: "#efecf8",
      text: "#1a1b23",
      text2: "#444654",
      muted: "#747686",
      borderRgb: "72, 76, 112",
      accent: "#3b5bdb",
      accentSoft: "#1a40c2",
      secondary: "#006c4c",
      tertiary: "#b45309",
      ok: "#16a34a",
      warn: "#d97706",
      danger: "#dc2626"
    },
    defaults: {
      ambientGlow: 0,
      radius: 10,
      surfaceOpacity: 96,
      glassBlur: 8,
      borderStrength: "normal",
      density: "spacious",
      fontPreset: "editorial",
      fontSize: 13.5,
      assetAspect: "4/5"
    }
  },
  {
    id: "neon",
    name: "霓虹暗夜",
    en: "Cyber Neon",
    mode: "dark",
    desc: "极夜深靛 × 电光冰青与荧光洋红双色辉光（Neon 形态呼应）",
    palette: {
      bg: "#090817",
      surfaceLowest: "#050410",
      surfaceLow: "#121029",
      surface: "#171433",
      surfaceHigh: "#221e46",
      text: "#f1f5ff",
      text2: "#cbd5f5",
      muted: "#8b8fb3",
      borderRgb: "120, 140, 255",
      accent: "#22d3ee",
      accentSoft: "#67e8f9",
      secondary: "#f43f9e",
      tertiary: "#facc15",
      ok: "#2dd4bf",
      warn: "#fbbf24",
      danger: "#fb7185"
    },
    defaults: {
      ambientGlow: 2,
      radius: 11,
      surfaceOpacity: 82,
      glassBlur: 16,
      borderStrength: "crisp",
      density: "compact",
      fontPreset: "modern",
      fontSize: 13,
      assetAspect: "3/4"
    }
  },
  {
    id: "hydrogen",
    name: "水光星露",
    en: "Hydrogen Aqua",
    mode: "light",
    desc: "琉璃冰海浅蓝 × 珍珠白通透轻盈质感（Hydrogen 形态亮色系）",
    palette: {
      bg: "#f1f8fe",
      surfaceLowest: "#ffffff",
      surfaceLow: "#e7f3fc",
      surface: "#ffffff",
      surfaceHigh: "#dceefa",
      text: "#0f2236",
      text2: "#33526e",
      muted: "#64829e",
      borderRgb: "24, 108, 168",
      accent: "#0284c7",
      accentSoft: "#0369a1",
      secondary: "#ec4899",
      tertiary: "#8b5cf6",
      ok: "#059669",
      warn: "#d97706",
      danger: "#e11d48"
    },
    defaults: {
      ambientGlow: 1,
      radius: 15,
      surfaceOpacity: 90,
      glassBlur: 14,
      borderStrength: "subtle",
      density: "comfortable",
      fontPreset: "modern",
      fontSize: 13,
      assetAspect: "3/4"
    }
  },
  {
    id: "carbon",
    name: "黑钻高定",
    en: "Carbon Noir",
    mode: "dark",
    desc: "曜石黑丝绒 × 香槟冷金描边与雾紫星辰（Carbon 小姐高定感）",
    palette: {
      bg: "#0e0c12",
      surfaceLowest: "#08070b",
      surfaceLow: "#16131c",
      surface: "#1c1824",
      surfaceHigh: "#262131",
      text: "#f5efe6",
      text2: "#d6ccbf",
      muted: "#958a99",
      borderRgb: "230, 194, 122",
      accent: "#e6c27a",
      accentSoft: "#f3d89c",
      secondary: "#c4b5fd",
      tertiary: "#f472b6",
      ok: "#34d399",
      warn: "#f59e0b",
      danger: "#fb7185"
    },
    defaults: {
      ambientGlow: 1,
      radius: 12,
      surfaceOpacity: 88,
      glassBlur: 12,
      borderStrength: "subtle",
      density: "comfortable",
      fontPreset: "editorial",
      fontSize: 13,
      assetAspect: "3/4"
    }
  }
];

const ACCENT_SWATCHES = [
  { name: "星云紫", color: "#b76dff" },
  { name: "天青蓝", color: "#38bdf8" },
  { name: "宝蓝墨", color: "#3b5bdb" },
  { name: "电光青", color: "#22d3ee" },
  { name: "香槟金", color: "#e6c27a" },
  { name: "樱花粉", color: "#f472b6" },
  { name: "薄荷翡", color: "#2dd4bf" },
  { name: "琥珀暖", color: "#f59e0b" }
];

const STORAGE_KEY = "cs_theme_studio_v2";

function hexToRgb(hex) {
  const clean = String(hex || "").replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [183, 109, 255];
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16)
  ];
}

function getPresetById(id) {
  return THEME_PRESETS.find((p) => p.id === id) || THEME_PRESETS[0];
}

function buildDefaultTheme(presetId = "ethereal") {
  const preset = getPresetById(presetId);
  return {
    presetId: preset.id,
    accent: preset.palette.accent,
    secondary: preset.palette.secondary,
    ambientGlow: preset.defaults.ambientGlow,
    radius: preset.defaults.radius,
    surfaceOpacity: preset.defaults.surfaceOpacity,
    glassBlur: preset.defaults.glassBlur,
    borderStrength: preset.defaults.borderStrength,
    density: preset.defaults.density,
    fontPreset: preset.defaults.fontPreset,
    fontSize: preset.defaults.fontSize,
    assetAspect: preset.defaults.assetAspect,
    wallpaperAssetId: null,
    wallpaperOpacity: 16,
    wallpaperBlur: 6,
    reducedMotion: false
  };
}

function loadLocalTheme() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...buildDefaultTheme(parsed.presetId || "ethereal"), ...parsed };
    }
    // Migrate legacy dark/light toggle seamlessly
    const legacy = localStorage.getItem("cs_theme");
    if (legacy === "light") return buildDefaultTheme("editorial");
  } catch {
    // Ignore storage errors
  }
  return buildDefaultTheme("ethereal");
}

function saveLocalTheme(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore
  }
}

function applyThemeSettings(settings, resolveWallpaperUrl, resolveWallpaperThumbUrl) {
  const merged = { ...buildDefaultTheme(settings?.presetId || "ethereal"), ...(settings || {}) };
  const preset = getPresetById(merged.presetId);
  const pal = preset.palette;
  const root = document.documentElement;

  const accentHex = merged.accent || pal.accent;
  const secondaryHex = merged.secondary || pal.secondary;
  const [ar, ag, ab] = hexToRgb(accentHex);
  const [sr, sg, sb] = hexToRgb(secondaryHex);
  const [surfR, surfG, surfB] = hexToRgb(pal.surface);
  const [lowR, lowG, lowB] = hexToRgb(pal.surfaceLow);
  const [highR, highG, highB] = hexToRgb(pal.surfaceHigh);

  const op = Math.min(100, Math.max(55, Number(merged.surfaceOpacity ?? 86))) / 100;
  const op2 = Math.max(0.45, op - 0.1);
  const glowLevel = Number(merged.ambientGlow ?? 1);
  const glowAlpha1 = glowLevel === 0 ? 0 : glowLevel === 2 ? 0.22 : 0.12;
  const glowAlpha2 = glowLevel === 0 ? 0 : glowLevel === 2 ? 0.2 : 0.11;

  const borderAlphaMap = {
    subtle: preset.mode === "light" ? [0.08, 0.16] : [0.12, 0.24],
    normal: preset.mode === "light" ? [0.13, 0.24] : [0.19, 0.34],
    crisp: preset.mode === "light" ? [0.22, 0.36] : [0.29, 0.48]
  };
  const [bAlpha, bStrongAlpha] = borderAlphaMap[merged.borderStrength || "normal"] || borderAlphaMap.normal;

  const densityMap = {
    compact: { pad: "10px", cardPad: "10px", gap: "8px", itemPad: "8px 10px" },
    comfortable: { pad: "12px", cardPad: "13px", gap: "11px", itemPad: "10px 12px" },
    spacious: { pad: "16px", cardPad: "16px", gap: "14px", itemPad: "13px 14px" }
  };
  const dens = densityMap[merged.density || "comfortable"] || densityMap.comfortable;

  const fontMap = {
    modern: {
      heading: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
      body: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'
    },
    editorial: {
      heading: '"Songti SC", "Noto Serif SC", Georgia, "Times New Roman", serif',
      body: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'
    },
    mono: {
      heading: '"JetBrains Mono", "Cascadia Code", ui-monospace, SFMono-Regular, Consolas, monospace',
      body: '"JetBrains Mono", "Cascadia Code", ui-monospace, SFMono-Regular, Consolas, "PingFang SC", monospace'
    }
  };
  const fonts = fontMap[merged.fontPreset || "modern"] || fontMap.modern;

  root.setAttribute("data-theme", preset.mode);
  root.setAttribute("data-preset", preset.id);
  root.classList.toggle("reduced-motion", Boolean(merged.reducedMotion));

  const radius = Math.min(22, Math.max(4, Number(merged.radius ?? 12)));
  const radiusSm = Math.max(4, Math.round(radius * 0.65));

  const vars = {
    "--bg": pal.bg,
    "--surface-lowest": pal.surfaceLowest,
    "--surface": `rgba(${surfR}, ${surfG}, ${surfB}, ${op.toFixed(2)})`,
    "--surface-2": `rgba(${lowR}, ${lowG}, ${lowB}, ${op2.toFixed(2)})`,
    "--surface-hover": `rgba(${highR}, ${highG}, ${highB}, ${Math.min(1, op + 0.06).toFixed(2)})`,
    "--border": `rgba(${pal.borderRgb}, ${bAlpha})`,
    "--border-strong": `rgba(${pal.borderRgb}, ${bStrongAlpha})`,
    "--text": pal.text,
    "--text-2": pal.text2,
    "--muted": pal.muted,
    "--accent": accentHex,
    "--accent-soft": preset.mode === "dark" && accentHex === pal.accent ? pal.accentSoft : accentHex,
    "--accent-rgb": `${ar}, ${ag}, ${ab}`,
    "--accent-2": secondaryHex,
    "--secondary-rgb": `${sr}, ${sg}, ${sb}`,
    "--tertiary": pal.tertiary,
    "--grad": `linear-gradient(135deg, ${accentHex} 0%, ${secondaryHex} 100%)`,
    "--bg-glow-1": `rgba(${ar}, ${ag}, ${ab}, ${glowAlpha1})`,
    "--bg-glow-2": `rgba(${sr}, ${sg}, ${sb}, ${glowAlpha2})`,
    "--ok": pal.ok,
    "--warn": pal.warn,
    "--danger": pal.danger,
    "--shadow": preset.mode === "light"
      ? "0 6px 20px rgba(15, 23, 42, 0.06)"
      : "0 10px 30px rgba(2, 6, 23, 0.38)",
    "--radius": `${radius}px`,
    "--radius-sm": `${radiusSm}px`,
    "--glass-blur": `${Math.min(24, Math.max(0, Number(merged.glassBlur ?? 12)))}px`,
    "--pane-pad": dens.pad,
    "--card-pad": dens.cardPad,
    "--section-gap": dens.gap,
    "--item-pad": dens.itemPad,
    "--font-heading": fonts.heading,
    "--font-body": fonts.body,
    "--font-size": `${Math.min(15, Math.max(12, Number(merged.fontSize ?? 13)))}px`,
    "--asset-aspect": merged.assetAspect || "4/5"
  };

  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v);
  }

  // Optional custom wallpaper layer (full-res original on top, optional cached thumb underneath for instant paint)
  const wpEl = document.getElementById("wallpaperLayer");
  if (wpEl) {
    if (merged.wallpaperAssetId && typeof resolveWallpaperUrl === "function") {
      const fullUrl = resolveWallpaperUrl(merged.wallpaperAssetId);
      const thumbFallback =
        typeof resolveWallpaperThumbUrl === "function"
          ? resolveWallpaperThumbUrl(merged.wallpaperAssetId)
          : "";
      const layers = [];
      if (fullUrl) layers.push(`url("${String(fullUrl).replace(/"/g, "%22")}")`);
      if (thumbFallback && thumbFallback !== fullUrl) {
        layers.push(`url("${String(thumbFallback).replace(/"/g, "%22")}")`);
      }
      if (layers.length > 0) {
        wpEl.style.backgroundImage = layers.join(", ");
        wpEl.style.opacity = String(Math.min(0.48, Math.max(0.04, Number(merged.wallpaperOpacity ?? 16) / 100)));
        wpEl.style.filter = `blur(${Math.min(20, Math.max(0, Number(merged.wallpaperBlur ?? 6)))}px) scale(1.06)`;
        wpEl.style.display = "block";
      } else {
        wpEl.style.backgroundImage = "none";
        wpEl.style.display = "none";
      }
    } else {
      wpEl.style.backgroundImage = "none";
      wpEl.style.display = "none";
    }
  }

  return merged;
}

globalScope.CloudSoulTheme = {
  THEME_PRESETS,
  ACCENT_SWATCHES,
  getPresetById,
  buildDefaultTheme,
  loadLocalTheme,
  saveLocalTheme,
  applyThemeSettings
};
})(window);
