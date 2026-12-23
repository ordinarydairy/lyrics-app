import type { LyricLine } from "./types";

export const INSTRUMENTAL_LYRIC = "...";

const INSTRUMENTAL_LABELS = new Set([
  "instrumental",
  "interlude",
  "(instrumental)",
  "[instrumental]",
  "间奏",
  "前奏",
  "尾奏",
  "纯音乐",
  "純音樂",
]);

const SILENCE_MS = 5000;
const START_GAP_MS = 12000;
const INTRO_MS = 5000;
const OUTRO_MS = 8000;
const HOLD_MS = 4000;

export type DisplayLyricLine = LyricLine & { songIndex: number | null };

export function isInstrumentalLyric(text: string) {
  const trimmed = text.trim();
  if (!trimmed) return true;
  const compact = trimmed.replace(/\s+/g, "");
  if (/^[.。．…·•]+$/.test(compact) || /^[♪♫♬♩]+$/.test(compact)) return true;
  return INSTRUMENTAL_LABELS.has(trimmed.toLowerCase());
}

function sungEnd(line: LyricLine) {
  const words = line.words || [];
  if (!words.length) return null;
  const last = words[words.length - 1];
  return last.time_ms + last.duration_ms;
}

function instrumentalLine(timeMs: number): DisplayLyricLine {
  return {
    time_ms: timeMs,
    original: INSTRUMENTAL_LYRIC,
    translation: null,
    words: [],
    songIndex: null,
  };
}

function asDisplay(line: LyricLine, songIndex: number): DisplayLyricLine {
  if (!isInstrumentalLyric(line.original)) return { ...line, songIndex };
  return {
    ...line,
    original: INSTRUMENTAL_LYRIC,
    translation: null,
    words: [],
    songIndex,
  };
}

export function displayLyricLines(lines: LyricLine[], durationSecs?: number | null): DisplayLyricLine[] {
  const normalized = lines.map((line, index) => asDisplay(line, index));
  if (!normalized.some((line) => line.time_ms != null)) return normalized;

  const out: DisplayLyricLine[] = [];
  const firstTimed = normalized.find((line) => line.time_ms != null);
  if (firstTimed && firstTimed.time_ms != null && firstTimed.time_ms >= INTRO_MS && !isInstrumentalLyric(firstTimed.original)) {
    out.push(instrumentalLine(0));
  }

  for (let i = 0; i < normalized.length; i += 1) {
    const line = normalized[i];
    out.push(line);
    const next = normalized[i + 1];
    if (line.time_ms == null || !next || next.time_ms == null) continue;
    if (isInstrumentalLyric(line.original) || isInstrumentalLyric(next.original)) continue;
    const end = sungEnd(line);
    const silence = end != null ? next.time_ms - end : null;
    const startGap = next.time_ms - line.time_ms;
    const gap = silence != null ? silence >= SILENCE_MS : startGap >= START_GAP_MS;
    if (!gap) continue;
    const at = end != null ? end : line.time_ms + HOLD_MS;
    if (at < next.time_ms - 200) out.push(instrumentalLine(at));
  }

  const lastTimed = [...normalized].reverse().find((line) => line.time_ms != null);
  if (lastTimed && lastTimed.time_ms != null && durationSecs && !isInstrumentalLyric(lastTimed.original)) {
    const end = sungEnd(lastTimed) ?? lastTimed.time_ms + HOLD_MS + 2000;
    if (durationSecs * 1000 - end >= OUTRO_MS) out.push(instrumentalLine(end));
  }

  return out;
}
