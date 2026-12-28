/* CloudSoul PWA — Theme Studio
 * Self-contained vanilla ES module. No external fonts, CDNs, or assets.
 * All six curated CloudSoul presets are ported from the console Theme Studio,
 * with the Ethereal preset aligned to the approved Stitch A+C design tokens.
 */

export const THEME_STORAGE_KEY = "cs_pwa_theme_v1";

export const THEME_PRESETS = [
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
      text: "#e9e2fa",
      text2: "#d0c5dc",
      muted: "#9a8ea6",
      borderRgb: "201, 188, 255",
      accent: "#8b6eff",
      accentSoft: "#cbbeff",
      secondary: "#ffb1c4",
      tertiary: "#e8c170",
      ok: "#34d399",
      warn: "#f59e0b",
      danger: "#fb7185"
    },
    lightPalette: {
      bg: "#fdf8ff",
      surfaceLowest: "#ffffff",
      surfaceLow: "#f7f1ff",
      surface: "#f1ebff",
      surfaceHigh: "#ebe5ff",
      text: "#231b3a",
      text2: "#4d4160",
      muted: "#655878",
      borderRgb: "106, 75, 230",
      accent: "#6a4be6",
      accentSoft: "#5c3ed4",
      secondary: "#c23f6b",
      tertiary: "#e8c170",
      ok: "#0f7a50",
      warn: "#9a5400",
      danger: "#c81640"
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
      muted: "#606275",
      borderRgb: "72, 76, 112",
      accent: "#3b5bdb",
      accentSoft: "#1a40c2",
      secondary: "#006c4c",
      tertiary: "#b45309",
      ok: "#127a39",
      warn: "#9e5300",
      danger: "#c91d1d"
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
      text2: "#2e4d69",
      muted: "#4b6883",
      borderRgb: "24, 108, 168",
      accent: "#0369a1",
      accentSoft: "#075985",
      secondary: "#be185d",
      tertiary: "#6d28d9",
      ok: "#047857",
      warn: "#9e5300",
      danger: "#c81640"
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

export const ACCENT_SWATCHES = [
  { name: "星云紫", color: "#b76dff" },
  { name: "天青蓝", color: "#38bdf8" },
  { name: "宝蓝墨", color: "#3b5bdb" },
  { name: "电光青", color: "#22d3ee" },
  { name: "香槟金", color: "#e6c27a" },
  { name: "樱花粉", color: "#f472b6" },
  { name: "薄荷翡", color: "#2dd4bf" },
  { name: "琥珀暖", color: "#f59e0b" }
];

const FONT_MAP = {
  modern: {
    heading:
      '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif',
    body: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif'
  },
  editorial: {
    heading: '"Songti SC", "STSong", "Noto Serif SC", Georgia, "Times New Roman", serif',
    body: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif'
  },
  mono: {
    heading: '"SF Mono", "JetBrains Mono", "Cascadia Code", ui-monospace, SFMono-Regular, Consolas, monospace',
    body: '"SF Mono", "JetBrains Mono", "Cascadia Code", ui-monospace, SFMono-Regular, Consolas, "PingFang SC", monospace'
  }
};

const DENSITY_MAP = {
  compact: { pad: "10px", cardPad: "10px", gap: "8px", itemPad: "8px 10px" },
  comfortable: { pad: "12px", cardPad: "13px", gap: "11px", itemPad: "10px 12px" },
  spacious: { pad: "16px", cardPad: "16px", gap: "14px", itemPad: "13px 14px" }
};

const ASPECT_VALUES = ["3/4", "4/5", "1/1", "16/10"];

let currentTheme = null;
let initialized = false;
let options = {};
let mediaQuery = null;
let elements = {};
let wallpaperStripSignature = "";

function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function normalizeHex(value) {
  const raw = String(value || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw
      .slice(1)
      .split("")
      .map((c) => c + c)
      .join("")}`.toLowerCase();
  }
  return null;
}

export function hexToRgb(hex) {
  const full = String(hex || "").replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [139, 110, 255];
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16)
  ];
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((n) => {
    const c = n / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastBetween(hexA, hexB) {
  const la = relativeLuminance(hexA);
  const lb = relativeLuminance(hexB);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

function readableOn(hex, darkInk = "#160f2b", lightInk = "#ffffff") {
  const clean = normalizeHex(hex);
  if (!clean) return lightInk;
  return contrastBetween(clean, lightInk) >= contrastBetween(clean, darkInk) ? lightInk : darkInk;
}

function readableOnGradient(hexA, hexB, darkInk = "#160f2b", lightInk = "#ffffff") {
  const a = normalizeHex(hexA) || "#8b6eff";
  const b = normalizeHex(hexB) || a;
  const minLight = Math.min(contrastBetween(a, lightInk), contrastBetween(b, lightInk));
  const minDark = Math.min(contrastBetween(a, darkInk), contrastBetween(b, darkInk));
  return minLight >= minDark ? lightInk : darkInk;
}

export function getPresetById(id) {
  return THEME_PRESETS.find((p) => p.id === id) || THEME_PRESETS[0];
}

export function buildDefaultTheme(presetId = "ethereal") {
  const preset = getPresetById(presetId);
  return {
    presetId: preset.id,
    accent: null,
    secondary: null,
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
    wallpaperOpacity: 18,
    wallpaperBlur: 8,
    reducedMotion: false,
    followSystem: false,
    darkPresetId: "ethereal",
    lightPresetId: preset.mode === "light" ? preset.id : "ethereal"
  };
}

function asPresetId(value, fallback) {
  return THEME_PRESETS.some((p) => p.id === value) ? value : fallback;
}

export function normalizeThemeSettings(raw) {
  const input = raw && typeof raw === "object" ? raw : {};
  const preset = getPresetById(input.presetId);
  const base = buildDefaultTheme(preset.id);
  const merged = { ...base, ...input };
  merged.presetId = preset.id;
  merged.darkPresetId = asPresetId(merged.darkPresetId, base.darkPresetId);
  merged.lightPresetId = asPresetId(merged.lightPresetId, base.lightPresetId);
  merged.accent = normalizeHex(merged.accent);
  merged.secondary = normalizeHex(merged.secondary);
  merged.ambientGlow = [0, 1, 2].includes(Number(merged.ambientGlow))
    ? Number(merged.ambientGlow)
    : base.ambientGlow;
  merged.radius = clamp(merged.radius ?? base.radius, 4, 24);
  merged.surfaceOpacity = clamp(merged.surfaceOpacity ?? base.surfaceOpacity, 55, 100);
  merged.glassBlur = clamp(merged.glassBlur ?? base.glassBlur, 0, 32);
  merged.borderStrength = ["subtle", "normal", "crisp"].includes(merged.borderStrength)
    ? merged.borderStrength
    : base.borderStrength;
  merged.density = ["compact", "comfortable", "spacious"].includes(merged.density)
    ? merged.density
    : base.density;
  merged.fontPreset = ["modern", "editorial", "mono"].includes(merged.fontPreset)
    ? merged.fontPreset
    : base.fontPreset;
  merged.fontSize = clamp(merged.fontSize ?? base.fontSize, 12, 18);
  merged.assetAspect = ASPECT_VALUES.includes(String(merged.assetAspect))
    ? String(merged.assetAspect)
    : base.assetAspect;
  merged.wallpaperAssetId =
    typeof merged.wallpaperAssetId === "string" && merged.wallpaperAssetId
      ? merged.wallpaperAssetId
      : null;
  merged.wallpaperOpacity = clamp(merged.wallpaperOpacity ?? 18, 0, 60);
  merged.wallpaperBlur = clamp(merged.wallpaperBlur ?? 8, 0, 20);
  merged.reducedMotion = Boolean(merged.reducedMotion);
  merged.followSystem = Boolean(merged.followSystem);
  return merged;
}

export function loadLocalTheme() {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw) return normalizeThemeSettings(JSON.parse(raw));
  } catch {
    // Storage can be blocked in private mode; defaults still work.
  }
  return buildDefaultTheme("ethereal");
}

export function saveLocalTheme(settings) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota or privacy-mode errors.
  }
}

export function getThemeSettings() {
  if (!currentTheme) currentTheme = loadLocalTheme();
  return { ...currentTheme };
}

export function getSystemPrefersLight() {
  if (mediaQuery) return Boolean(mediaQuery.matches);
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: light)").matches;
  }
  return false;
}

export function getEffectiveTheme(settings = getThemeSettings()) {
  const normalized = normalizeThemeSettings(settings);
  const prefersLight = getSystemPrefersLight();
  const follow = normalized.followSystem === true;
  const selectedId = follow
    ? prefersLight
      ? normalized.lightPresetId
      : normalized.darkPresetId
    : normalized.presetId;
  const preset = getPresetById(selectedId);
  const useLightVariant = Boolean(
    (follow && prefersLight && preset.lightPalette) || preset.mode === "light"
  );
  const palette = useLightVariant && preset.lightPalette ? preset.lightPalette : preset.palette;
  const mode = useLightVariant ? "light" : "dark";
  const accent = normalized.accent || palette.accent;
  const secondary = normalized.secondary || palette.secondary;
  const accentSoft = normalized.accent ? accent : palette.accentSoft;
  return {
    settings: normalized,
    preset,
    palette,
    mode,
    prefersLight,
    accent,
    secondary,
    accentSoft,
    isCustomAccent: Boolean(normalized.accent),
    isCustomSecondary: Boolean(normalized.secondary)
  };
}

function setVar(root, name, value) {
  root.style.setProperty(name, value);
}

function applyThemeToDom(settings) {
  if (typeof document === "undefined") return;
  const normalized = normalizeThemeSettings(settings);
  const eff = getEffectiveTheme(normalized);
  const pal = eff.palette;
  const root = document.documentElement;
  const accentHex = eff.accent;
  const secondaryHex = eff.secondary;
  const tertiaryHex = pal.tertiary || "#e8c170";
  const [ar, ag, ab] = hexToRgb(accentHex);
  const [sr, sg, sb] = hexToRgb(secondaryHex);
  const [tr, tg, tb] = hexToRgb(tertiaryHex);
  const [surfR, surfG, surfB] = hexToRgb(pal.surface);
  const [lowR, lowG, lowB] = hexToRgb(pal.surfaceLow);
  const [highR, highG, highB] = hexToRgb(pal.surfaceHigh);

  const op = clamp(normalized.surfaceOpacity, 55, 100) / 100;
  const op2 = Math.max(0.45, op - 0.1);
  const glowLevel = normalized.ambientGlow;
  const glowAlpha1 = glowLevel === 0 ? 0 : glowLevel === 2 ? 0.3 : 0.17;
  const glowAlpha2 = glowLevel === 0 ? 0 : glowLevel === 2 ? 0.26 : 0.15;

  const light = eff.mode === "light";
  const borderAlphaMap = {
    subtle: light ? [0.08, 0.16] : [0.12, 0.24],
    normal: light ? [0.13, 0.24] : [0.19, 0.34],
    crisp: light ? [0.22, 0.36] : [0.29, 0.48]
  };
  const [bAlpha, bStrongAlpha] =
    borderAlphaMap[normalized.borderStrength] || borderAlphaMap.normal;
  const font = FONT_MAP[normalized.fontPreset] || FONT_MAP.modern;
  const density = DENSITY_MAP[normalized.density] || DENSITY_MAP.comfortable;
  const radius = clamp(normalized.radius, 4, 24);
  const radiusSm = Math.max(4, Math.round(radius * 0.65));
  const gradient = `linear-gradient(135deg, ${accentHex} 0%, ${secondaryHex} 100%)`;
  const onAccent = readableOnGradient(accentHex, secondaryHex, "#160f2b", "#ffffff");
  const onAccentSolid = readableOn(accentHex, "#160f2b", "#ffffff");
  const onDanger = readableOn(pal.danger, "#160f2b", "#ffffff");
  const onTertiary = readableOn(tertiaryHex, light ? "#2a1d06" : "#1a1307", "#ffffff");
  const tertiaryInk = light && tertiaryHex.toLowerCase() === "#e8c170" ? "#7a5812" : tertiaryHex;

  root.setAttribute("data-theme", eff.mode);
  root.setAttribute("data-preset", eff.preset.id);
  root.setAttribute("data-glow", String(glowLevel));
  root.classList.toggle("reduced-motion", normalized.reducedMotion);
  root.style.colorScheme = eff.mode;

  const vars = {
    "--bg": pal.bg,
    "--surface-lowest": pal.surfaceLowest,
    "--surface-low": `rgba(${lowR}, ${lowG}, ${lowB}, ${op2.toFixed(2)})`,
    "--surface-low-solid": pal.surfaceLow,
    "--surface": `rgba(${surfR}, ${surfG}, ${surfB}, ${op.toFixed(2)})`,
    "--surface-solid": pal.surface,
    "--surface-2": `rgba(${lowR}, ${lowG}, ${lowB}, ${op2.toFixed(2)})`,
    "--surface-hover": `rgba(${highR}, ${highG}, ${highB}, ${Math.min(1, op + 0.06).toFixed(2)})`,
    "--surface-high-solid": pal.surfaceHigh,
    "--border": `rgba(${pal.borderRgb}, ${bAlpha})`,
    "--border-strong": `rgba(${pal.borderRgb}, ${bStrongAlpha})`,
    "--text": pal.text,
    "--text-2": pal.text2,
    "--muted": pal.muted,
    "--accent": accentHex,
    "--accent-soft": eff.accentSoft,
    "--accent-rgb": `${ar}, ${ag}, ${ab}`,
    "--accent-2": secondaryHex,
    "--secondary-rgb": `${sr}, ${sg}, ${sb}`,
    "--tertiary": tertiaryHex,
    "--tertiary-rgb": `${tr}, ${tg}, ${tb}`,
    "--tertiary-ink": tertiaryInk,
    "--grad": gradient,
    "--bg-glow-1": `rgba(${ar}, ${ag}, ${ab}, ${glowAlpha1})`,
    "--bg-glow-2": `rgba(${sr}, ${sg}, ${sb}, ${glowAlpha2})`,
    "--ok": pal.ok,
    "--warn": pal.warn,
    "--danger": pal.danger,
    "--shadow": light
      ? "0 12px 34px rgba(55, 35, 102, 0.1)"
      : "0 16px 44px -12px rgba(4, 2, 16, 0.66)",
    "--radius": `${radius}px`,
    "--radius-sm": `${radiusSm}px`,
    "--glass-blur": `${clamp(normalized.glassBlur, 0, 32)}px`,
    "--font-heading": font.heading,
    "--font-body": font.body,
    "--font-size": `${normalized.fontSize}px`,
    "--asset-aspect": normalized.assetAspect,
    "--pane-pad": density.pad,
    "--card-pad": density.cardPad,
    "--section-gap": density.gap,
    "--item-pad": density.itemPad,
    "--on-accent": onAccent,
    "--on-accent-solid": onAccentSolid,
    "--on-accent-2": readableOn(secondaryHex, "#160f2b", "#ffffff"),
    "--on-danger": onDanger,
    "--on-tertiary": onTertiary,
    "--glass-highlight": light ? "rgba(255, 255, 255, 0.72)" : "rgba(233, 226, 250, 0.14)",
    "--glass-shadow": light
      ? "0 14px 38px -14px rgba(45, 30, 88, 0.2)"
      : "0 16px 42px -14px rgba(6, 4, 22, 0.7)"
  };
  for (const [key, value] of Object.entries(vars)) setVar(root, key, value);

  root.dataset.baseThemeColor = pal.bg;
  syncStatusBarThemeColor();

  const wallpaper = document.getElementById("wallpaperLayer");
  if (wallpaper) {
    let url = "";
    let thumbFallback = "";
    if (normalized.wallpaperAssetId && typeof options.resolveWallpaperUrl === "function") {
      try {
        url = options.resolveWallpaperUrl(normalized.wallpaperAssetId) || "";
      } catch {
        url = "";
      }
    }
    if (normalized.wallpaperAssetId && typeof options.resolveWallpaperThumbUrl === "function") {
      try {
        thumbFallback = options.resolveWallpaperThumbUrl(normalized.wallpaperAssetId) || "";
      } catch {
        thumbFallback = "";
      }
    }
    const bgLayers = [];
    if (url) bgLayers.push(`url("${String(url).replace(/"/g, "%22")}")`);
    if (thumbFallback && thumbFallback !== url) {
      bgLayers.push(`url("${String(thumbFallback).replace(/"/g, "%22")}")`);
    }
    if (bgLayers.length > 0) {
      wallpaper.style.backgroundImage = bgLayers.join(", ");
      wallpaper.style.opacity = String(
        clamp(Number(normalized.wallpaperOpacity) / 100, 0.04, 0.55).toFixed(2)
      );
      wallpaper.style.setProperty(
        "--wallpaper-blur",
        `${clamp(normalized.wallpaperBlur, 0, 20)}px`
      );
      wallpaper.dataset.active = "true";
      wallpaper.hidden = false;
    } else {
      wallpaper.style.backgroundImage = "none";
      wallpaper.style.opacity = "0";
      wallpaper.dataset.active = "false";
      wallpaper.hidden = true;
    }
  }
}

function notifyThemeChanged() {
  const eff = getEffectiveTheme(currentTheme);
  try {
    if (typeof options.onChange === "function") options.onChange({ ...currentTheme }, eff);
  } catch {
    // Never let a visual preview callback break theme application.
  }
  if (typeof window !== "undefined" && typeof window.CustomEvent === "function") {
    window.dispatchEvent(
      new CustomEvent("cloudsoul:themechange", { detail: { settings: { ...currentTheme }, eff } })
    );
  }
}

export function applyThemeSettings(settings = getThemeSettings()) {
  currentTheme = normalizeThemeSettings(settings);
  applyThemeToDom(currentTheme);
  syncThemeStudioUI();
  return { ...currentTheme };
}

export function updateThemeSettings(patch = {}, opts = {}) {
  if (!currentTheme) currentTheme = loadLocalTheme();
  currentTheme = normalizeThemeSettings({ ...currentTheme, ...(patch || {}) });
  saveLocalTheme(currentTheme);
  applyThemeToDom(currentTheme);
  syncThemeStudioUI();
  if (!opts.silent) notifyThemeChanged();
  return { ...currentTheme };
}

export function resetThemeSettings() {
  currentTheme = buildDefaultTheme("ethereal");
  saveLocalTheme(currentTheme);
  applyThemeToDom(currentTheme);
  syncThemeStudioUI();
  notifyThemeChanged();
  return { ...currentTheme };
}

/* ------------------------------------------------------------------------- */
/* Theme Studio UI                                                           */
/* ------------------------------------------------------------------------- */

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cacheElements() {
  elements = {
    presetGrid: document.getElementById("themePresetGrid"),
    follow: document.getElementById("themeFollowSystem"),
    systemChoices: document.getElementById("themeSystemChoices"),
    darkPreset: document.getElementById("themeDarkPreset"),
    lightPreset: document.getElementById("themeLightPreset"),
    accentSwatches: document.getElementById("themeAccentSwatches"),
    accentPicker: document.getElementById("themeAccentPicker"),
    secondaryPicker: document.getElementById("themeSecondaryPicker"),
    radius: document.getElementById("themeRadius"),
    glassBlur: document.getElementById("themeGlassBlur"),
    surfaceOpacity: document.getElementById("themeSurfaceOpacity"),
    fontSize: document.getElementById("themeFontSize"),
    wallpaperStrip: document.getElementById("themeWallpaperStrip"),
    wallpaperOpacity: document.getElementById("themeWallpaperOpacity"),
    wallpaperBlur: document.getElementById("themeWallpaperBlur"),
    reducedMotion: document.getElementById("themeReducedMotion"),
    reset: document.getElementById("btnThemeReset"),
    effectiveLabel: document.getElementById("themeEffectiveLabel"),
    systemStatus: document.getElementById("themeSystemStatus")
  };
}

function selectedSlotKey() {
  return getSystemPrefersLight() ? "lightPresetId" : "darkPresetId";
}

function handlePresetClick(event) {
  const btn = event.target.closest("[data-theme-preset]");
  if (!btn) return;
  const id = btn.dataset.themePreset;
  if (!THEME_PRESETS.some((p) => p.id === id)) return;
  const patch = { accent: null, secondary: null };
  if (currentTheme.followSystem) {
    patch[selectedSlotKey()] = id;
    patch.presetId = id;
  } else {
    patch.presetId = id;
  }
  updateThemeSettings(patch);
}

function handleSwatchClick(event) {
  const btn = event.target.closest("[data-theme-accent]");
  if (!btn) return;
  const color = normalizeHex(btn.dataset.themeAccent);
  if (color) updateThemeSettings({ accent: color });
}

function handleFollowToggle(event) {
  const enabled = Boolean(event.target.checked);
  const patch = { followSystem: enabled };
  if (enabled) {
    patch[selectedSlotKey()] = currentTheme.presetId;
  } else {
    const eff = getEffectiveTheme(currentTheme);
    patch.presetId = eff.preset.id;
  }
  updateThemeSettings(patch);
}

function handleSegmentedClick(event) {
  const btn = event.target.closest("[data-theme-choice]");
  if (!btn) return;
  const key = btn.dataset.themeChoice;
  const value = btn.dataset.value;
  if (!key) return;
  let next = value;
  if (key === "ambientGlow") next = Number(value);
  updateThemeSettings({ [key]: next });
}

function handleWallpaperClick(event) {
  const btn = event.target.closest("[data-theme-wallpaper]");
  if (!btn) return;
  updateThemeSettings({ wallpaperAssetId: btn.dataset.themeWallpaper || null });
}

function bindThemeStudioUi() {
  cacheElements();
  if (elements.presetGrid) elements.presetGrid.addEventListener("click", handlePresetClick);
  if (elements.accentSwatches) {
    elements.accentSwatches.addEventListener("click", handleSwatchClick);
  }
  if (elements.wallpaperStrip) {
    elements.wallpaperStrip.addEventListener("click", handleWallpaperClick);
  }
  if (elements.follow) elements.follow.addEventListener("change", handleFollowToggle);
  document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
    btn.addEventListener("click", handleSegmentedClick);
  });
  if (elements.darkPreset) {
    elements.darkPreset.addEventListener("change", (e) =>
      updateThemeSettings({ darkPresetId: asPresetId(e.target.value, "ethereal") })
    );
  }
  if (elements.lightPreset) {
    elements.lightPreset.addEventListener("change", (e) =>
      updateThemeSettings({ lightPresetId: asPresetId(e.target.value, "ethereal") })
    );
  }
  const colorBindings = [
    [elements.accentPicker, "accent"],
    [elements.secondaryPicker, "secondary"]
  ];
  for (const [input, key] of colorBindings) {
    if (!input) continue;
    input.addEventListener("input", (e) => {
      const hex = normalizeHex(e.target.value);
      if (hex) updateThemeSettings({ [key]: hex });
    });
  }
  const sliderBindings = [
    [elements.radius, "radius"],
    [elements.glassBlur, "glassBlur"],
    [elements.surfaceOpacity, "surfaceOpacity"],
    [elements.fontSize, "fontSize"],
    [elements.wallpaperOpacity, "wallpaperOpacity"],
    [elements.wallpaperBlur, "wallpaperBlur"]
  ];
  for (const [input, key] of sliderBindings) {
    if (!input) continue;
    input.addEventListener("input", (e) => {
      updateThemeSettings({ [key]: Number(e.target.value) });
    });
  }
  if (elements.reducedMotion) {
    elements.reducedMotion.addEventListener("change", (e) =>
      updateThemeSettings({ reducedMotion: Boolean(e.target.checked) })
    );
  }
  if (elements.reset) {
    elements.reset.addEventListener("click", () => resetThemeSettings());
  }
}

function renderPresetGrid(eff) {
  if (!elements.presetGrid) return;
  elements.presetGrid.innerHTML = THEME_PRESETS.map((preset) => {
    const p = preset.palette;
    const active = eff.preset.id === preset.id;
    const modeLabel =
      preset.id === "ethereal" ? "暗 / 明" : preset.mode === "light" ? "浅色" : "深色";
    return `<button type="button" class="theme-preset ${active ? "active" : ""}" data-theme-preset="${escapeHtml(preset.id)}" aria-pressed="${active}" title="${escapeHtml(preset.desc)}">
      <span class="preset-preview" style="background-color:${p.bg}">
        <i style="background-color:${p.accent}"></i>
        <i style="background-color:${p.secondary}"></i>
        <i style="background-color:${p.tertiary}"></i>
      </span>
      <span class="preset-name">${escapeHtml(preset.name)}</span>
      <span class="preset-mode">${modeLabel}</span>
    </button>`;
  }).join("");
}

function renderAccentSwatches(eff) {
  if (!elements.accentSwatches) return;
  elements.accentSwatches.innerHTML = ACCENT_SWATCHES.map((swatch) => {
    const active = swatch.color.toLowerCase() === String(eff.accent).toLowerCase();
    return `<button type="button" class="theme-swatch ${active ? "active" : ""}" data-theme-accent="${swatch.color}" title="${escapeHtml(swatch.name)}" aria-label="${escapeHtml(swatch.name)}" aria-pressed="${active}" style="--swatch:${swatch.color}"></button>`;
  }).join("");
}

function renderPresetSelect(select, value) {
  if (!select) return;
  const signature = THEME_PRESETS.map((p) => p.id).join("|");
  if (select.dataset.optionsSignature !== signature) {
    select.innerHTML = THEME_PRESETS.map(
      (p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`
    ).join("");
    select.dataset.optionsSignature = signature;
  }
  select.value = value;
}

function renderSegments(eff, settings) {
  document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
    const key = btn.dataset.themeChoice;
    const active = String(settings[key]) === String(btn.dataset.value);
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

function renderOutputs(settings) {
  const values = {
    radius: `${Math.round(settings.radius)}px`,
    glassBlur: `${Math.round(settings.glassBlur)}px`,
    surfaceOpacity: `${Math.round(settings.surfaceOpacity)}%`,
    fontSize: `${Number(settings.fontSize).toFixed(1)}px`,
    wallpaperOpacity: `${Math.round(settings.wallpaperOpacity)}%`,
    wallpaperBlur: `${Math.round(settings.wallpaperBlur)}px`
  };
  document.querySelectorAll("[data-theme-output]").forEach((el) => {
    const key = el.dataset.themeOutput;
    if (key in values) el.textContent = values[key];
  });
}

function renderWallpaperStrip(settings) {
  if (!elements.wallpaperStrip) return;
  const assets =
    typeof options.getWallpaperAssets === "function"
      ? options.getWallpaperAssets() || []
      : [];
  const list = Array.isArray(assets) ? assets.filter((a) => a && a.id) : [];
  const signature = list
    .map((a) => `${a.id}:${a.sha256 || a.filename || ""}`)
    .join("|");
  if (signature !== wallpaperStripSignature) {
    wallpaperStripSignature = signature;
    const noneActive = !settings.wallpaperAssetId;
    let html = `<button type="button" class="wallpaper-thumb wallpaper-none ${noneActive ? "active" : ""}" data-theme-wallpaper="" title="不使用壁纸" aria-pressed="${noneActive}">
      <span>无壁纸</span>
    </button>`;
    for (const asset of list) {
      let url = "";
      const thumbResolver =
        typeof options.resolveWallpaperThumbUrl === "function"
          ? options.resolveWallpaperThumbUrl
          : options.resolveWallpaperUrl;
      if (typeof thumbResolver === "function") {
        try {
          url = thumbResolver(asset.id) || "";
        } catch {
          url = "";
        }
      }
      html += `<button type="button" class="wallpaper-thumb ${settings.wallpaperAssetId === asset.id ? "active" : ""}" data-theme-wallpaper="${escapeHtml(asset.id)}" title="${escapeHtml(asset.filename || "立绘壁纸")}" aria-label="${escapeHtml(asset.filename || "立绘壁纸")}" aria-pressed="${settings.wallpaperAssetId === asset.id}">
        <img src="${escapeHtml(url)}" alt="" loading="lazy" decoding="async" />
      </button>`;
    }
    if (list.length === 0) {
      html += `<span class="wallpaper-empty-hint">云端金库暂无可用立绘</span>`;
    }
    elements.wallpaperStrip.innerHTML = html;
  } else {
    elements.wallpaperStrip.querySelectorAll("[data-theme-wallpaper]").forEach((btn) => {
      const id = btn.dataset.themeWallpaper || null;
      const active = id === (settings.wallpaperAssetId || null);
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }
}

export function syncThemeStudioUI() {
  if (!initialized || !currentTheme) return;
  const settings = currentTheme;
  const eff = getEffectiveTheme(settings);
  renderPresetGrid(eff);
  renderAccentSwatches(eff);
  if (elements.follow) elements.follow.checked = Boolean(settings.followSystem);
  if (elements.systemChoices) elements.systemChoices.hidden = !settings.followSystem;
  renderPresetSelect(elements.darkPreset, settings.darkPresetId);
  renderPresetSelect(elements.lightPreset, settings.lightPresetId);
  if (elements.accentPicker) elements.accentPicker.value = eff.accent;
  if (elements.secondaryPicker) elements.secondaryPicker.value = eff.secondary;
  const sliderValues = {
    radius: settings.radius,
    glassBlur: settings.glassBlur,
    surfaceOpacity: settings.surfaceOpacity,
    fontSize: settings.fontSize,
    wallpaperOpacity: settings.wallpaperOpacity,
    wallpaperBlur: settings.wallpaperBlur
  };
  for (const [key, value] of Object.entries(sliderValues)) {
    if (elements[key] && document.activeElement !== elements[key]) {
      elements[key].value = String(value);
    } else if (elements[key]) {
      elements[key].value = String(value);
    }
  }
  renderSegments(eff, settings);
  renderOutputs(settings);
  renderWallpaperStrip(settings);
  if (elements.reducedMotion) elements.reducedMotion.checked = Boolean(settings.reducedMotion);
  if (elements.effectiveLabel) {
    elements.effectiveLabel.textContent = `${eff.preset.name} · ${
      eff.mode === "light" ? "晨光" : "暮色"
    }${settings.followSystem ? " · 跟随系统" : ""}`;
  }
  if (elements.systemStatus) {
    elements.systemStatus.textContent = `跟随系统 · 当前${
      eff.prefersLight ? "浅色" : "深色"
    }`;
  }
  document.querySelectorAll("[data-theme-summary]").forEach((el) => {
    el.textContent = `${eff.preset.name} · ${
      eff.mode === "light" ? "晨光玻璃" : "磨砂玻璃"
    }${settings.followSystem ? " · 跟随系统" : ""}`;
  });
  document.querySelectorAll("[data-theme-mini-swatches]").forEach((el) => {
    el.innerHTML = `<i style="background:${eff.palette.bg}"></i><i style="background:${eff.accent}"></i><i style="background:${eff.secondary}"></i>`;
  });
  document.querySelectorAll("[data-theme-active-preset]").forEach((el) => {
    el.textContent = eff.preset.name;
  });
}

function blendHexWithOverlay(baseHex, overlayRgb, alpha) {
  const clean = String(baseHex || "").replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return baseHex || "#141123";
  const br = parseInt(full.slice(0, 2), 16);
  const bg = parseInt(full.slice(2, 4), 16);
  const bb = parseInt(full.slice(4, 6), 16);
  const a = clamp(Number(alpha) || 0, 0, 1);
  const r = Math.round(br * (1 - a) + overlayRgb[0] * a);
  const g = Math.round(bg * (1 - a) + overlayRgb[1] * a);
  const b = Math.round(bb * (1 - a) + overlayRgb[2] * a);
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export function syncStatusBarThemeColor() {
  if (typeof document === "undefined") return;
  const meta = document.querySelector('meta[name="theme-color"]');
  const root = document.documentElement;
  const baseHex = root.dataset.baseThemeColor || "#141123";
  const openModals = Array.from(document.querySelectorAll(".modal-backdrop")).filter(
    (el) => !el.hidden && !el.classList.contains("is-closing")
  );
  let targetHex = baseHex;
  if (openModals.length > 0) {
    if (openModals.some((el) => el.id === "lightboxModal")) {
      targetHex = blendHexWithOverlay(baseHex, [5, 4, 14], 0.9);
    } else if (!openModals.every((el) => el.id === "loginModal")) {
      // Match the mobile bottom-sheet darkened backdrop: rgba(5, 4, 14, 0.52)
      targetHex = blendHexWithOverlay(baseHex, [5, 4, 14], 0.52);
    }
  }
  if (meta) meta.setAttribute("content", targetHex);
  // iOS 26 standalone WebClip samples html/body background-color (not only theme-color)
  root.style.backgroundColor = targetHex;
  if (document.body) document.body.style.backgroundColor = targetHex;
}

export function syncThemeStudioData() {
  if (!initialized) return;
  applyThemeToDom(currentTheme);
  syncThemeStudioUI();
}

export function initThemeStudio(config = {}) {
  options = { ...options, ...(config || {}) };
  if (!initialized) {
    currentTheme = loadLocalTheme();
    bindThemeStudioUi();
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      mediaQuery = window.matchMedia("(prefers-color-scheme: light)");
      const onSystemChange = () => {
        applyThemeToDom(currentTheme);
        syncThemeStudioUI();
        notifyThemeChanged();
      };
      if (typeof mediaQuery.addEventListener === "function") {
        mediaQuery.addEventListener("change", onSystemChange);
      } else if (typeof mediaQuery.addListener === "function") {
        mediaQuery.addListener(onSystemChange);
      }
    }
    initialized = true;
  }
  applyThemeToDom(currentTheme);
  syncThemeStudioUI();
  return { ...currentTheme };
}
