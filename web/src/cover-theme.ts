export type PlayerTheme = {
  surface: string;
  ink: string;
  muted: string;
  action: string;
  onAction: string;
  line: string;
  from: string;
  to: string;
  screenInk: string;
  screenStrong: string;
  screenMuted: string;
  screenFaint: string;
  screenIdle: string;
  chip: string;
  visualizer: string;
  visualizerDark: string;
};

export const FALLBACK: PlayerTheme = {
  surface: "#fafafa",
  ink: "#1d1d20",
  muted: "#66666e",
  action: "#111113",
  onAction: "#ffffff",
  line: "#e6e6e9",
  from: "#fafafa",
  to: "#f4f4f5",
  screenInk: "#1d1d20",
  screenStrong: "#0a0a0b",
  screenMuted: "#66666e",
  screenFaint: "#8b8b94",
  screenIdle: "#737377",
  chip: "#ebebed",
  visualizer: "#b7b7be",
  visualizerDark: "#6a6a74",
};

function clamp(n: number) {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgb(r: number, g: number, b: number) {
  return `rgb(${clamp(r)} ${clamp(g)} ${clamp(b)})`;
}

function luminance(r: number, g: number, b: number) {
  const lin = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrast(a: number, b: number) {
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

function mix(a: number[], b: number[], t: number) {
  return a.map((v, i) => v + (b[i] - v) * t);
}

function blend(fg: number[], bg: number[], alpha: number) {
  return fg.map((v, i) => v * alpha + bg[i] * (1 - alpha));
}

function colorDistance(a: number[], b: number[]) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function coverVisualizer(avg: number[], paper: number[], idle: number[], bg: number[], peakAlpha: number) {
  let next = mix(avg, paper, 0.18);
  const idleLum = luminance(idle[0], idle[1], idle[2]);
  for (let i = 0; i < 16; i += 1) {
    const painted = blend(next, bg, peakAlpha);
    const lyricOk = contrast(idleLum, luminance(painted[0], painted[1], painted[2])) >= 4.5;
    const visible = colorDistance(next, bg) >= 28;
    if (lyricOk && visible) return next;
    if (!visible) next = mix(next, avg, 0.14);
    else next = mix(next, paper, 0.06);
  }
  return next;
}

function darkVisualizer(avg: number[], idle: number[], bg: number[], peakAlpha: number) {
  let next = mix(avg, [255, 255, 255], 0.28);
  const idleLum = luminance(idle[0], idle[1], idle[2]);
  for (let i = 0; i < 16; i += 1) {
    const painted = blend(next, bg, peakAlpha);
    const lyricOk = contrast(idleLum, luminance(painted[0], painted[1], painted[2])) >= 4.5;
    const visible = colorDistance(next, bg) >= 28;
    if (lyricOk && visible) return next;
    if (!visible) next = mix(next, [255, 255, 255], 0.12);
    else next = mix(next, bg, 0.08);
  }
  return next;
}

function ensureContrast(fg: number[], bg: number[], min: number) {
  const bgLum = luminance(bg[0], bg[1], bg[2]);
  let next = fg.slice();
  const toward = bgLum < 0.45 ? [255, 255, 255] : [12, 12, 14];
  for (let i = 0; i < 12; i += 1) {
    if (contrast(luminance(next[0], next[1], next[2]), bgLum) >= min) return next;
    next = mix(next, toward, 0.18);
  }
  return toward;
}

function worstContrast(fg: number[], backgrounds: number[][]) {
  const fgLum = luminance(fg[0], fg[1], fg[2]);
  return Math.min(...backgrounds.map((bg) => contrast(fgLum, luminance(bg[0], bg[1], bg[2]))));
}

function lightestReadable(ink: number[], backgrounds: number[][], min: number) {
  let next = mix(ink, backgrounds[backgrounds.length - 1], 0.58);
  for (let i = 0; i < 28; i += 1) {
    if (worstContrast(next, backgrounds) >= min) return next;
    next = mix(next, ink, 0.06);
  }
  return ink;
}

function averageRegion(data: Uint8ClampedArray, size: number, y0: number, y1: number) {
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = (y * size + x) * 4;
      if (data[i + 3] < 200) continue;
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      count += 1;
    }
  }
  if (!count) return null;
  return [r / count, g / count, b / count];
}

export function coverProxy(url: string) {
  if (url.startsWith("/") || url.startsWith("data:")) return url;
  const secure = url.startsWith("http://") ? `https://${url.slice("http://".length)}` : url;
  return `/api/cover?url=${encodeURIComponent(secure)}`;
}

export async function themeFromCover(url: string | null): Promise<PlayerTheme> {
  if (!url) return FALLBACK;
  const img = new Image();
  img.decoding = "async";
  img.src = coverProxy(url);
  try {
    await img.decode();
  } catch {
    return FALLBACK;
  }
  const canvas = document.createElement("canvas");
  const size = 32;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return FALLBACK;
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  const top = averageRegion(data, size, 0, 16);
  const bottom = averageRegion(data, size, 16, 32);
  const avg = averageRegion(data, size, 0, 32);
  if (!top || !bottom || !avg) return FALLBACK;
  const paper = [250, 250, 250];
  const fromRgb = mix(top, paper, 0.78);
  const toRgb = mix(bottom, paper, 0.72);
  const screenBg = mix(fromRgb, toRgb, 0.5);
  const screenInk = ensureContrast([16, 16, 18], screenBg, 4.5);
  const screenMuted = ensureContrast(mix(screenInk, screenBg, 0.32), screenBg, 4.5);
  const screenFaint = ensureContrast(mix(screenInk, screenBg, 0.42), screenBg, 4.5);
  const visualizerRgb = coverVisualizer(avg, paper, screenInk, toRgb, 0.55);
  const visualizerDarkRgb = darkVisualizer(avg, [164, 164, 174], [28, 28, 32], 0.55);
  const paintedBar = blend(visualizerRgb, toRgb, 0.55);
  const screenIdle = lightestReadable(screenInk, [fromRgb, toRgb, screenBg, paintedBar], 4.5);
  const chip = mix(screenBg, screenInk, 0.08);
  const surfaceRgb = mix(avg, paper, 0.42);
  const glassRgb = mix(surfaceRgb, screenBg, 0.24);
  const inkRgb = ensureContrast([16, 16, 18], glassRgb, 4.5);
  const mutedRgb = ensureContrast(mix(inkRgb, glassRgb, 0.28), glassRgb, 4.5);
  const actionRgb = ensureContrast(mix(avg, [10, 10, 12], 0.42), glassRgb, 3);
  const actionLum = luminance(actionRgb[0], actionRgb[1], actionRgb[2]);
  const onActionRgb = ensureContrast(
    contrast(actionLum, 1) >= contrast(actionLum, 0) ? [255, 255, 255] : [16, 16, 18],
    actionRgb,
    4.5,
  );
  const lineRgb = mix(surfaceRgb, inkRgb, 0.16);
  return {
    surface: rgb(surfaceRgb[0], surfaceRgb[1], surfaceRgb[2]),
    ink: rgb(inkRgb[0], inkRgb[1], inkRgb[2]),
    muted: rgb(mutedRgb[0], mutedRgb[1], mutedRgb[2]),
    action: rgb(actionRgb[0], actionRgb[1], actionRgb[2]),
    onAction: rgb(onActionRgb[0], onActionRgb[1], onActionRgb[2]),
    line: rgb(lineRgb[0], lineRgb[1], lineRgb[2]),
    from: rgb(fromRgb[0], fromRgb[1], fromRgb[2]),
    to: rgb(toRgb[0], toRgb[1], toRgb[2]),
    screenInk: rgb(screenInk[0], screenInk[1], screenInk[2]),
    screenStrong: rgb(screenInk[0], screenInk[1], screenInk[2]),
    screenMuted: rgb(screenMuted[0], screenMuted[1], screenMuted[2]),
    screenFaint: rgb(screenFaint[0], screenFaint[1], screenFaint[2]),
    screenIdle: rgb(screenIdle[0], screenIdle[1], screenIdle[2]),
    chip: rgb(chip[0], chip[1], chip[2]),
    visualizer: rgb(visualizerRgb[0], visualizerRgb[1], visualizerRgb[2]),
    visualizerDark: rgb(visualizerDarkRgb[0], visualizerDarkRgb[1], visualizerDarkRgb[2]),
  };
}
