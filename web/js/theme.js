/**
 * Dynamic 24-Hour Perceptual Theme Engine (YC8, B6)
 * - 24 anchor palettes (0h..23h) following natural diurnal rhythm:
 *   00-04h deep midnight navy -> 05-06h dawn rose/peach/soft gold ->
 *   07-10h fresh bright morning sky -> 11-13h clear radiant noon ->
 *   14-16h warm golden afternoon -> 17-18h sunset orange-crimson-violet ->
 *   19-21h indigo/deep violet evening -> 22-23h midnight navy.
 * - Continuous interpolation in OKLab perceptual color space between
 *   current hour and next hour based on elapsed fraction of the hour.
 * - Frosted glass cards & inks are interpolated continuously so WCAG
 *   contrast stays high at every minute with zero sudden jumps.
 * - Updates every 45s ONLY while visible; stops immediately when hidden
 *   and snaps directly to system clock upon returning.
 */

// 24 hourly anchor palettes (index = local hour 0..23)
export const HOURLY_PALETTES = [
  // 00h — Đêm khuya (deep midnight navy)
  {
    bg1: '#050814', bg2: '#0a1126', bg3: '#101a38', glow: '#3b6cb7', glowA: 0.16,
    bar: '#080e20', barA: 0.64,
    surface: '#0e1730', surfaceA: 0.66, surfaceHover: '#162344', surfaceHoverA: 0.74,
    surfaceStrong: '#091024', surfaceStrongA: 0.90,
    border: '#a6c4f5', borderA: 0.15,
    text1: '#f2f6ff', text2: '#d8e4fb', text3: '#a6badc',
    accent: '#38bdf8', accent2: '#2dd4bf',
  },
  // 01h — Đêm khuya sâu
  {
    bg1: '#040712', bg2: '#090f22', bg3: '#0f1833', glow: '#345ea3', glowA: 0.15,
    bar: '#070c1c', barA: 0.66,
    surface: '#0c142a', surfaceA: 0.68, surfaceHover: '#14203d', surfaceHoverA: 0.76,
    surfaceStrong: '#080e20', surfaceStrongA: 0.91,
    border: '#9ebce8', borderA: 0.14,
    text1: '#f0f5ff', text2: '#d4e0f7', text3: '#a0b4d6',
    accent: '#38bdf8', accent2: '#2dd4bf',
  },
  // 02h — Đêm khuya tĩnh
  {
    bg1: '#050814', bg2: '#0a1026', bg3: '#121b3b', glow: '#3f62a8', glowA: 0.16,
    bar: '#080d1f', barA: 0.66,
    surface: '#0d152e', surfaceA: 0.68, surfaceHover: '#162244', surfaceHoverA: 0.76,
    surfaceStrong: '#091024', surfaceStrongA: 0.91,
    border: '#a3bfe8', borderA: 0.14,
    text1: '#f1f5ff', text2: '#d5e1f8', text3: '#a3b6d8',
    accent: '#38bdf8', accent2: '#2dd4bf',
  },
  // 03h — Trước rạng đông
  {
    bg1: '#080d1e', bg2: '#111938', bg3: '#1c244c', glow: '#5a63a8', glowA: 0.18,
    bar: '#0b1126', barA: 0.64,
    surface: '#111a36', surfaceA: 0.66, surfaceHover: '#1a274c', surfaceHoverA: 0.74,
    surfaceStrong: '#0c1329', surfaceStrongA: 0.90,
    border: '#b2c3eb', borderA: 0.15,
    text1: '#f3f6ff', text2: '#dae4fa', text3: '#a8badc',
    accent: '#4cc3f7', accent2: '#34d8c4',
  },
  // 04h — Rạng đông sớm (deep twilight indigo -> soft rose hint)
  {
    bg1: '#121735', bg2: '#252352', bg3: '#473366', glow: '#a9628b', glowA: 0.22,
    bar: '#131630', barA: 0.60,
    surface: '#191c3b', surfaceA: 0.64, surfaceHover: '#242952', surfaceHoverA: 0.72,
    surfaceStrong: '#13152e', surfaceStrongA: 0.89,
    border: '#d6bede', borderA: 0.17,
    text1: '#f8f5ff', text2: '#e4dcf2', text3: '#bcaec9',
    accent: '#67c8f8', accent2: '#52dfcb',
  },
  // 05h — Bình minh hồng cam nhạt
  {
    bg1: '#35396e', bg2: '#8a5272', bg3: '#d88b76', glow: '#f5b895', glowA: 0.28,
    bar: '#221c36', barA: 0.64,
    surface: '#241c36', surfaceA: 0.66, surfaceHover: '#312647', surfaceHoverA: 0.74,
    surfaceStrong: '#1c152b', surfaceStrongA: 0.90,
    border: '#ffe0d4', borderA: 0.22,
    text1: '#fff9f5', text2: '#f7eae3', text3: '#deC7BD',
    accent: '#7dd3fc', accent2: '#5eead4',
  },
  // 06h — Bình minh vàng dịu
  {
    bg1: '#426aa6', bg2: '#b88585', bg3: '#f0c68e', glow: '#ffe5a8', glowA: 0.30,
    bar: '#1e2940', barA: 0.66,
    surface: '#1d273d', surfaceA: 0.68, surfaceHover: '#283652', surfaceHoverA: 0.76,
    surfaceStrong: '#171f30', surfaceStrongA: 0.90,
    border: '#fff0d6', borderA: 0.24,
    text1: '#fffcf7', text2: '#f7efe4', text3: '#dbd0c1',
    accent: '#7dd3fc', accent2: '#5eead4',
  },
  // 07h — Sáng sớm tươi mới (fresh morning sky)
  {
    bg1: '#2b77bf', bg2: '#5eaee6', bg3: '#b9e3fa', glow: '#ffffff', glowA: 0.30,
    bar: '#102e4d', barA: 0.66,
    surface: '#0e2d4d', surfaceA: 0.69, surfaceHover: '#153d66', surfaceHoverA: 0.76,
    surfaceStrong: '#0c243d', surfaceStrongA: 0.91,
    border: '#e0f4ff', borderA: 0.28,
    text1: '#ffffff', text2: '#edf7ff', text3: '#cce4f7',
    accent: '#7dd3fc', accent2: '#5eead4',
  },
  // 08h — Sáng sáng sủa
  {
    bg1: '#237ad0', bg2: '#52b2f2', bg3: '#a8e1ff', glow: '#e8f9ff', glowA: 0.32,
    bar: '#0e3054', barA: 0.66,
    surface: '#0d2e52', surfaceA: 0.69, surfaceHover: '#143f6e', surfaceHoverA: 0.76,
    surfaceStrong: '#0a2542', surfaceStrongA: 0.91,
    border: '#e5f6ff', borderA: 0.28,
    text1: '#ffffff', text2: '#eff8ff', text3: '#cee7fa',
    accent: '#7dd3fc', accent2: '#5eead4',
  },
  // 09h — Sáng trong xanh
  {
    bg1: '#1d78d6', bg2: '#4ab3f7', bg3: '#9edcff', glow: '#e0f7ff', glowA: 0.32,
    bar: '#0c2f54', barA: 0.66,
    surface: '#0b2d52', surfaceA: 0.68, surfaceHover: '#123e6e', surfaceHoverA: 0.76,
    surfaceStrong: '#092442', surfaceStrongA: 0.91,
    border: '#e0f5ff', borderA: 0.28,
    text1: '#ffffff', text2: '#eef8ff', text3: '#cce6fa',
    accent: '#7dd3fc', accent2: '#5eead4',
  },
  // 10h — Cuối sáng rực rỡ
  {
    bg1: '#1875d8', bg2: '#3fabf7', bg3: '#91d6ff', glow: '#d9f4ff', glowA: 0.32,
    bar: '#0b2d52', barA: 0.66,
    surface: '#0a2b4f', surfaceA: 0.68, surfaceHover: '#113c6b', surfaceHoverA: 0.76,
    surfaceStrong: '#082340', surfaceStrongA: 0.91,
    border: '#ddf3ff', borderA: 0.28,
    text1: '#ffffff', text2: '#edf7ff', text3: '#cae5f7',
    accent: '#7dd3fc', accent2: '#5eead4',
  },
  // 11h — Trưa xanh trong
  {
    bg1: '#1572d9', bg2: '#37a4f5', bg3: '#87d1ff', glow: '#d4f2ff', glowA: 0.34,
    bar: '#0a2b4f', barA: 0.66,
    surface: '#0a2a4d', surfaceA: 0.68, surfaceHover: '#113a69', surfaceHoverA: 0.76,
    surfaceStrong: '#08213d', surfaceStrongA: 0.91,
    border: '#d9f2ff', borderA: 0.28,
    text1: '#ffffff', text2: '#edf7ff', text3: '#c8e4f7',
    accent: '#7dd3fc', accent2: '#5eead4',
  },
  // 12h — Chính trưa rực sáng
  {
    bg1: '#1474db', bg2: '#3baaf5', bg3: '#94d9ff', glow: '#e3f7ff', glowA: 0.35,
    bar: '#0a2c52', barA: 0.66,
    surface: '#0a2b4f', surfaceA: 0.68, surfaceHover: '#113c6b', surfaceHoverA: 0.76,
    surfaceStrong: '#082240', surfaceStrongA: 0.91,
    border: '#e0f5ff', borderA: 0.29,
    text1: '#ffffff', text2: '#eff8ff', text3: '#cce6fa',
    accent: '#7dd3fc', accent2: '#5eead4',
  },
  // 13h — Đầu chiều sáng ấm
  {
    bg1: '#1e78cc', bg2: '#52aee8', bg3: '#b8dff2', glow: '#fff4d6', glowA: 0.30,
    bar: '#0e2e4a', barA: 0.66,
    surface: '#0e2d47', surfaceA: 0.69, surfaceHover: '#163d5e', surfaceHoverA: 0.76,
    surfaceStrong: '#0b243a', surfaceStrongA: 0.91,
    border: '#e8f4fa', borderA: 0.27,
    text1: '#ffffff', text2: '#f0f8fc', text3: '#cfe3f0',
    accent: '#7dd3fc', accent2: '#5eead4',
  },
  // 14h — Chiều nắng vàng nhẹ
  {
    bg1: '#3574ab', bg2: '#89a9c4', bg3: '#e5cb9a', glow: '#ffe5a8', glowA: 0.30,
    bar: '#1a2b3d', barA: 0.68,
    surface: '#1a2b3d', surfaceA: 0.70, surfaceHover: '#243a52', surfaceHoverA: 0.78,
    surfaceStrong: '#142230', surfaceStrongA: 0.91,
    border: '#f7edd9', borderA: 0.26,
    text1: '#fffdf9', text2: '#f5f0e6', text3: '#d8d0c1',
    accent: '#7dd3fc', accent2: '#5eead4',
  },
  // 15h — Chiều vàng cam ấm
  {
    bg1: '#596b8c', bg2: '#bd9266', bg3: '#f0c47a', glow: '#ffdf99', glowA: 0.30,
    bar: '#26232e', barA: 0.68,
    surface: '#26232e', surfaceA: 0.70, surfaceHover: '#34303d', surfaceHoverA: 0.78,
    surfaceStrong: '#1d1a24', surfaceStrongA: 0.91,
    border: '#fae8cc', borderA: 0.24,
    text1: '#fffcf7', text2: '#f7eee2', text3: '#dcd0c0',
    accent: '#7dd3fc', accent2: '#5eead4',
  },
  // 16h — Cuối chiều mật ong ấm
  {
    bg1: '#695473', bg2: '#c97c4b', bg3: '#f0b165', glow: '#ffd085', glowA: 0.30,
    bar: '#2b1e24', barA: 0.66,
    surface: '#2b1d23', surfaceA: 0.69, surfaceHover: '#3b2830', surfaceHoverA: 0.76,
    surfaceStrong: '#21161b', surfaceStrongA: 0.91,
    border: '#ffe0bd', borderA: 0.24,
    text1: '#fffaf5', text2: '#f7e9df', text3: '#dcc7bb',
    accent: '#7dd3fc', accent2: '#5eead4',
  },
  // 17h — Hoàng hôn cam đỏ tím
  {
    bg1: '#4d2f69', bg2: '#bf4c4f', bg3: '#e88243', glow: '#ff9f61', glowA: 0.30,
    bar: '#26172b', barA: 0.64,
    surface: '#26172b', surfaceA: 0.68, surfaceHover: '#36213d', surfaceHoverA: 0.75,
    surfaceStrong: '#1c1021', surfaceStrongA: 0.91,
    border: '#ffd3c2', borderA: 0.22,
    text1: '#fff9f7', text2: '#f7e6e4', text3: '#dcc2c4',
    accent: '#7dd3fc', accent2: '#5eead4',
  },
  // 18h — Hoàng hôn đỏ tím sẫm
  {
    bg1: '#2c1f4d', bg2: '#7a2f57', bg3: '#b85046', glow: '#e07263', glowA: 0.26,
    bar: '#201630', barA: 0.60,
    surface: '#241836', surfaceA: 0.64, surfaceHover: '#32224a', surfaceHoverA: 0.72,
    surfaceStrong: '#191026', surfaceStrongA: 0.90,
    border: '#f0c7d4', borderA: 0.20,
    text1: '#fdf7fa', text2: '#ebd9e3', text3: '#c7b0bf',
    accent: '#67c8f8', accent2: '#4de0cc',
  },
  // 19h — Chạng vạng tím chàm
  {
    bg1: '#1a1842', bg2: '#37245e', bg3: '#593066', glow: '#9b59a8', glowA: 0.22,
    bar: '#151330', barA: 0.62,
    surface: '#1a173b', surfaceA: 0.65, surfaceHover: '#262252', surfaceHoverA: 0.73,
    surfaceStrong: '#110f29', surfaceStrongA: 0.90,
    border: '#d6c2eb', borderA: 0.18,
    text1: '#f7f5ff', text2: '#e1dbf2', text3: '#b9b0cf',
    accent: '#56c2f7', accent2: '#3adbc6',
  },
  // 20h — Tối chàm sẫm
  {
    bg1: '#121536', bg2: '#221f4d', bg3: '#34275c', glow: '#6c52a6', glowA: 0.20,
    bar: '#10122b', barA: 0.64,
    surface: '#151838', surfaceA: 0.66, surfaceHover: '#1f244f', surfaceHoverA: 0.74,
    surfaceStrong: '#0d1026', surfaceStrongA: 0.90,
    border: '#c2bce6', borderA: 0.16,
    text1: '#f5f6ff', text2: '#dcdff5', text3: '#b0b5d6',
    accent: '#47bef7', accent2: '#32d7c2',
  },
  // 21h — Tối sâu
  {
    bg1: '#0d122d', bg2: '#171a40', bg3: '#23234f', glow: '#525399', glowA: 0.18,
    bar: '#0c1026', barA: 0.64,
    surface: '#111633', surfaceA: 0.66, surfaceHover: '#1a2147', surfaceHoverA: 0.74,
    surfaceStrong: '#0a0e22', surfaceStrongA: 0.90,
    border: '#b5bde3', borderA: 0.16,
    text1: '#f3f6ff', text2: '#dae0f7', text3: '#aab4d6',
    accent: '#38bdf8', accent2: '#2dd4bf',
  },
  // 22h — Đêm khuya xanh navy
  {
    bg1: '#090e24', bg2: '#111734', bg3: '#192145', glow: '#445a99', glowA: 0.17,
    bar: '#090e21', barA: 0.65,
    surface: '#0f1630', surfaceA: 0.66, surfaceHover: '#172245', surfaceHoverA: 0.74,
    surfaceStrong: '#090f22', surfaceStrongA: 0.90,
    border: '#acc0e8', borderA: 0.15,
    text1: '#f2f6ff', text2: '#d8e2fa', text3: '#a6b7d9',
    accent: '#38bdf8', accent2: '#2dd4bf',
  },
  // 23h — Gần nửa đêm
  {
    bg1: '#060a1a', bg2: '#0c132b', bg3: '#131d3d', glow: '#3c62ab', glowA: 0.16,
    bar: '#080d1e', barA: 0.65,
    surface: '#0e162e', surfaceA: 0.66, surfaceHover: '#162242', surfaceHoverA: 0.74,
    surfaceStrong: '#090f22', surfaceStrongA: 0.90,
    border: '#a8c2ed', borderA: 0.15,
    text1: '#f2f6ff', text2: '#d8e3fb', text3: '#a6b9dc',
    accent: '#38bdf8', accent2: '#2dd4bf',
  },
];

// ---------- OKLab Perceptual Color Math ----------

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v) {
  const clamped = Math.max(0, Math.min(1, v));
  const out = clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(out * 255);
}

export function rgbToOklab(r, g, b) {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

export function oklabToRgb(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

  return [linearToSrgb(lr), linearToSrgb(lg), linearToSrgb(lb)];
}

const COLOR_KEYS = [
  'bg1', 'bg2', 'bg3', 'glow',
  'bar', 'surface', 'surfaceHover', 'surfaceStrong',
  'border', 'text1', 'text2', 'text3',
  'accent', 'accent2',
];

// Precompute OKLab values for all 24 palettes for fast runtime interpolation
const OKLAB_PALETTES = HOURLY_PALETTES.map((p) => {
  const lab = {};
  for (const key of COLOR_KEYS) {
    const [r, g, b] = hexToRgb(p[key]);
    lab[key] = rgbToOklab(r, g, b);
  }
  return lab;
});

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpLabToRgb(labA, labB, t) {
  return oklabToRgb(
    lerp(labA[0], labB[0], t),
    lerp(labA[1], labB[1], t),
    lerp(labA[2], labB[2], t)
  );
}

function rgbCss([r, g, b]) {
  return `rgb(${r}, ${g}, ${b})`;
}

function rgbaCss([r, g, b], a) {
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

function rgbToHex([r, g, b]) {
  return (
    '#' +
    ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)
  );
}

/**
 * Compute interpolated theme tokens for any local Date.
 */
export function computeThemeAt(date = new Date()) {
  const hour = date.getHours(); // 0..23
  const nextHour = (hour + 1) % 24;
  const t = (date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000) / 3600;

  const pA = HOURLY_PALETTES[hour];
  const pB = HOURLY_PALETTES[nextHour];
  const labA = OKLAB_PALETTES[hour];
  const labB = OKLAB_PALETTES[nextHour];

  const bg1 = lerpLabToRgb(labA.bg1, labB.bg1, t);
  const bg2 = lerpLabToRgb(labA.bg2, labB.bg2, t);
  const bg3 = lerpLabToRgb(labA.bg3, labB.bg3, t);
  const glow = lerpLabToRgb(labA.glow, labB.glow, t);
  const bar = lerpLabToRgb(labA.bar, labB.bar, t);
  const surface = lerpLabToRgb(labA.surface, labB.surface, t);
  const surfaceHover = lerpLabToRgb(labA.surfaceHover, labB.surfaceHover, t);
  const surfaceStrong = lerpLabToRgb(labA.surfaceStrong, labB.surfaceStrong, t);
  const border = lerpLabToRgb(labA.border, labB.border, t);
  const text1 = lerpLabToRgb(labA.text1, labB.text1, t);
  const text2 = lerpLabToRgb(labA.text2, labB.text2, t);
  const text3 = lerpLabToRgb(labA.text3, labB.text3, t);
  const accent = lerpLabToRgb(labA.accent, labB.accent, t);
  const accent2 = lerpLabToRgb(labA.accent2, labB.accent2, t);

  const glowA = lerp(pA.glowA, pB.glowA, t);
  const barA = lerp(pA.barA, pB.barA, t);
  const surfaceA = lerp(pA.surfaceA, pB.surfaceA, t);
  const surfaceHoverA = lerp(pA.surfaceHoverA, pB.surfaceHoverA, t);
  const surfaceStrongA = lerp(pA.surfaceStrongA, pB.surfaceStrongA, t);
  const borderA = lerp(pA.borderA, pB.borderA, t);

  return {
    bg1Rgb: bg1,
    bg2Rgb: bg2,
    bg3Rgb: bg3,
    surfaceRgb: surface,
    surfaceA,
    text1Rgb: text1,
    text2Rgb: text2,
    themeColorHex: rgbToHex(bg1),
    vars: {
      '--bg-1': rgbCss(bg1),
      '--bg-2': rgbCss(bg2),
      '--bg-3': rgbCss(bg3),
      '--bg-glow': rgbaCss(glow, glowA),
      '--bar-bg': rgbaCss(bar, barA),
      '--surface': rgbaCss(surface, surfaceA),
      '--surface-hover': rgbaCss(surfaceHover, surfaceHoverA),
      '--surface-strong': rgbaCss(surfaceStrong, surfaceStrongA),
      '--border': rgbaCss(border, borderA),
      '--border-strong': rgbaCss(border, Math.min(0.45, borderA + 0.14)),
      '--text-primary': rgbCss(text1),
      '--text-secondary': rgbCss(text2),
      '--text-muted': rgbCss(text3),
      '--accent': rgbCss(accent),
      '--accent-2': rgbCss(accent2),
      '--accent-soft': rgbaCss(accent, 0.22),
    },
  };
}

/**
 * Lifecycle manager for the 24-hour dynamic theme.
 * Updates every 45s while visible, stops immediately when hidden.
 */
export class ThemeEngine {
  constructor(intervalMs = 45000) {
    this.intervalMs = intervalMs;
    this.timerId = null;
    this.metaThemeEl = document.getElementById('meta-theme-color');
    this._onVisibility = this._handleVisibility.bind(this);
    this._onPageHide = this.stop.bind(this);
  }

  apply(smooth = false) {
    const root = document.documentElement;
    if (smooth) {
      root.classList.add('theme-smooth');
    } else {
      root.classList.remove('theme-smooth');
    }

    const theme = computeThemeAt(new Date());
    const style = root.style;
    for (const [prop, value] of Object.entries(theme.vars)) {
      style.setProperty(prop, value);
    }

    if (this.metaThemeEl) {
      this.metaThemeEl.setAttribute('content', theme.themeColorHex);
    }
  }

  start() {
    this.apply(false);
    document.addEventListener('visibilitychange', this._onVisibility);
    window.addEventListener('pagehide', this._onPageHide);
    this._schedule();
  }

  stop() {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  _schedule() {
    this.stop();
    if (document.hidden) return;
    this.timerId = window.setInterval(() => {
      if (!document.hidden) {
        this.apply(true);
      }
    }, this.intervalMs);
  }

  _handleVisibility() {
    if (document.hidden) {
      this.stop();
    } else {
      // Snap immediately to current system time without transitioning from old hour
      this.apply(false);
      this._schedule();
    }
  }
}
