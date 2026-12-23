export type LyricFont = "sans" | "serif" | "rounded";
export type LyricAlign = "start" | "center" | "end";
export type Appearance = "cover" | "light" | "dark";

export type Prefs = {
  font: LyricFont;
  align: LyricAlign;
  appearance: Appearance;
  visualizer: boolean;
};

const PREFS_KEY = "handline.prefs";
const OFFSET_PREFIX = "handline.offset.";
const SOURCE_PREFIX = "handline.source.";
const SOURCE_IDS = new Set(["auto", "netease", "qq", "kugou", "lrclib"]);

const DEFAULT_PREFS: Prefs = {
  font: "sans",
  align: "start",
  appearance: "cover",
  visualizer: false,
};

export function readPrefs(): Prefs {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFS_KEY) || "") as Partial<Prefs>;
    return {
      font: parsed.font === "serif" || parsed.font === "rounded" ? parsed.font : "sans",
      align: parsed.align === "center" || parsed.align === "end" ? parsed.align : "start",
      appearance: parsed.appearance === "light" || parsed.appearance === "dark" ? parsed.appearance : "cover",
      visualizer: Boolean(parsed.visualizer),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function writePrefs(prefs: Prefs) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}

export function offsetKey(song: { source: string; id: string }) {
  return `${OFFSET_PREFIX}${song.source}.${song.id}`;
}

export function readSongOffset(song: { source: string; id: string } | null) {
  if (!song) return 0;
  const raw = Number(localStorage.getItem(offsetKey(song)));
  return Number.isFinite(raw) ? raw : 0;
}

export function writeSongOffset(song: { source: string; id: string }, offsetMs: number) {
  const next = Math.round(offsetMs);
  if (!next) localStorage.removeItem(offsetKey(song));
  else localStorage.setItem(offsetKey(song), String(next));
}

export function sourceKey(trackId: string) {
  return `${SOURCE_PREFIX}${trackId}`;
}

export function readSongSource(trackId: string | null | undefined) {
  if (!trackId) return "auto";
  const value = localStorage.getItem(sourceKey(trackId));
  if (value && SOURCE_IDS.has(value)) return value;
  return "auto";
}

export function writeSongSource(trackId: string, source: string) {
  const next = SOURCE_IDS.has(source) ? source : "auto";
  localStorage.setItem(sourceKey(trackId), next);
}

export function formatOffset(offsetMs: number) {
  const secs = offsetMs / 1000;
  const sign = secs > 0 ? "+" : "";
  return `${sign}${secs.toFixed(1)}s`;
}
