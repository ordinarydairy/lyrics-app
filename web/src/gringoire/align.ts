import { readGeminiKey, isPasteExtra, pairPastedTranslation } from "../translate";
import type { LyricLine, Song } from "../types";
import {
  detectLang,
  fitWords,
  isBlank,
  newColumn,
  newSong,
  patchColumn,
  setRowTime,
  tidy,
  type Row,
  type SongDoc,
} from "./doc";

const letters = (text: string) => text.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");

function pairs(text: string) {
  const key = letters(text);
  if (key.length < 2) return new Set(key ? [key] : []);
  return new Set(Array.from({ length: key.length - 1 }, (_, i) => key.slice(i, i + 2)));
}

/** For each line of `from`, the line of `to` that says the same thing, in order, or -1. */
export function alignLines(from: string[], to: string[]): number[] {
  const a = from.map(pairs);
  const b = to.map(pairs);
  const like = (x: Set<string>, y: Set<string>) => {
    if (!x.size || !y.size) return 0;
    let hit = 0;
    for (const pair of x) if (y.has(pair)) hit += 1;
    return (2 * hit) / (x.size + y.size);
  };
  const score = a.map((x) => b.map((y) => like(x, y)));
  const best = Array.from({ length: a.length + 1 }, () => Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const take = score[i][j] >= 0.45 ? score[i][j] + best[i + 1][j + 1] : -1;
      best[i][j] = Math.max(take, best[i + 1][j], best[i][j + 1]);
    }
  }
  const out = Array<number>(a.length).fill(-1);
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (score[i][j] >= 0.45 && best[i][j] === score[i][j] + best[i + 1][j + 1]) {
      out[i] = j;
      i += 1;
      j += 1;
    } else if (best[i][j] === best[i + 1][j]) i += 1;
    else j += 1;
  }
  return out;
}

/** Moves a translation from one version of the lyrics to another. Text that has no line of its own joins the line before it. */
export function carryCells(fromTexts: string[], cells: string[], toTexts: string[]): string[] {
  const map = alignLines(fromTexts, toTexts);
  if (fromTexts.length === toTexts.length && !map.some((at) => at >= 0)) return [...cells];
  const out = toTexts.map(() => [] as string[]);
  let last = 0;
  cells.forEach((cell, i) => {
    if (map[i] >= 0) last = map[i];
    if (!isBlank(cell) && out.length) out[last].push(cell);
  });
  return out.map((parts) => parts.join(" "));
}

function rowOf(line: LyricLine): Row {
  const words = fitWords(line.original, line.words);
  return words ? { time_ms: line.time_ms, words } : { time_ms: line.time_ms };
}

export function songFromPayload(song: Song): SongDoc {
  const originals = song.lines.map((line) => line.original);
  const translations = song.lines.map((line) => line.translation || "");
  const text = translations.join("\n");
  const columns = [newColumn(detectLang(originals.join("\n")), originals)];
  if (!isBlank(text)) columns.push(newColumn(langOf(song), translations, song.translator || ""));
  return newSong({
    title: song.title,
    artist: song.artist,
    album: song.album,
    duration_secs: song.duration_secs,
    source: song.source,
    source_id: song.id,
    rows: song.lines.map(rowOf),
    columns,
  });
}

function langOf(song: Song) {
  const lang = song.translation_language;
  return lang && lang !== "und" ? lang : detectLang(song.lines.map((line) => line.translation || "").join("\n"));
}

type Mark = { line: number; word: number; lead: boolean };

/**
 * For each letter of b, the matching letter of a, or -1. Runs of matching letters score higher than
 * scattered ones, so a line does not borrow a stray letter from an earlier line.
 */
function matchLetters(a: string[], b: string[]): Int32Array {
  const wide = b.length + 1;
  const run = new Uint16Array((a.length + 1) * wide);
  const best = new Uint16Array((a.length + 1) * wide);
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const at = i * wide + j;
      if (a[i - 1] === b[j - 1]) {
        const back = at - wide - 1;
        run[at] = Math.max(best[back] + 1, run[back] ? run[back] + 2 : 0);
      }
      best[at] = Math.max(run[at], best[at - 1], best[at - wide]);
    }
  }
  const out = new Int32Array(b.length).fill(-1);
  let i = a.length;
  let j = b.length;
  let inRun = false;
  while (i > 0 && j > 0) {
    const at = i * wide + j;
    if (inRun || (run[at] && run[at] === best[at])) {
      out[j - 1] = i - 1;
      const back = at - wide - 1;
      inRun = run[back] > 0 && run[at] === run[back] + 2;
      i -= 1;
      j -= 1;
    } else if (best[at] === best[at - wide]) i -= 1;
    else j -= 1;
  }
  return out;
}

const isLetter = (ch: string) => /[\p{L}\p{N}]/u.test(ch);

/**
 * Takes line and word times from a source and keeps the text as edited. Word times are matched letter
 * by letter through the whole song, so the source may break its lines in other places.
 */
export function takeTiming(doc: SongDoc, song: Song): { doc: SongDoc; matched: number } {
  const texts = doc.columns[0].lines;
  const source = song.lines.map((line) => ({ time_ms: line.time_ms, words: fitWords(line.original, line.words) }));
  const from: string[] = [];
  const marks: Mark[] = [];
  source.forEach((line, l) => {
    let lead = true;
    line.words?.forEach((word, w) => {
      for (const ch of word.text.toLowerCase().split("")) {
        if (!isLetter(ch)) continue;
        from.push(ch);
        marks.push({ line: l, word: w, lead });
        lead = false;
      }
    });
  });
  const to: string[] = [];
  const starts = texts.map((text) => {
    const at = to.length;
    to.push(...text.toLowerCase().split("").filter(isLetter));
    return at;
  });
  const hits = matchLetters(from, to);
  const near = alignLines(texts, song.lines.map((line) => line.original));

  const done = new Set<number>();
  const rows = doc.rows.map((row, i): Row => {
    const text = texts[i];
    const chars = text.split("");
    let at = starts[i];
    const found = chars.map((ch) => (isLetter(ch) ? hits[at++] : -1));
    const matched = found.filter((hit) => hit >= 0).length;
    const wordOf = (hit: number) => source[marks[hit].line].words![marks[hit].word];
    const times = found.filter((hit) => hit >= 0).map((hit) => wordOf(hit).time_ms);
    const steady = times.every((time, t) => !t || (time >= times[t - 1] && time - times[t - 1] < 12_000));
    if (matched && matched >= chars.filter(isLetter).length * 0.7 && steady) {
      const words: { hit: number; text: string }[] = [];
      let lead = "";
      chars.forEach((ch, c) => {
        const hit = found[c];
        const last = words.at(-1);
        if (hit < 0) {
          if (last) last.text += ch;
          else lead += ch;
        } else if (last && marks[last.hit].line === marks[hit].line && marks[last.hit].word === marks[hit].word) last.text += ch;
        else {
          words.push({ hit, text: lead + ch });
          lead = "";
        }
      });
      done.add(i);
      const first = marks[words[0].hit];
      return {
        time_ms: (first.lead ? source[first.line].time_ms : null) ?? wordOf(words[0].hit).time_ms,
        words: words.map(({ hit, text: part }) => ({ ...wordOf(hit), text: part })),
      };
    }
    const line = near[i] >= 0 ? source[near[i]] : null;
    if (line?.time_ms == null) return row;
    done.add(i);
    return setRowTime(doc, i, line.time_ms).rows[i];
  });
  return { doc: { ...doc, rows }, matched: done.size };
}

/** Swaps in a source's lyrics and moves existing translations onto its lines. */
export function takeLyrics(doc: SongDoc, song: Song): SongDoc {
  const texts = song.lines.map((line) => line.original);
  return tidy({
    ...doc,
    duration_secs: song.duration_secs ?? doc.duration_secs,
    source: song.source,
    source_id: song.id,
    rows: song.lines.map(rowOf),
    columns: [
      { ...doc.columns[0], lang: detectLang(texts.join("\n")), lines: texts },
      ...doc.columns.slice(1).map((column) => ({
        ...column,
        lines: carryCells(doc.columns[0].lines, column.lines, texts),
      })),
    ],
  });
}

export function takeTranslation(doc: SongDoc, song: Song): SongDoc {
  const lines = carryCells(
    song.lines.map((line) => line.original),
    song.lines.map((line) => line.translation || ""),
    doc.columns[0].lines,
  );
  return tidy({ ...doc, columns: [...doc.columns, newColumn(langOf(song), lines, song.translator || "")] });
}

export type MatchResult = { lines: string[]; leftover: number; engine: "gemini" | "local" };

/**
 * Lines a translation up with the original. Gemini only assigns lines; the server throws away any
 * wording that is not in the text it was given. Unused lines go under the song so nothing is lost.
 */
export async function matchLines(doc: SongDoc, texts: string[]): Promise<MatchResult> {
  const rows = doc.columns[0].lines.flatMap((line, i) => (isBlank(line) ? [] : [i]));
  const paste = texts.filter((line) => !isBlank(line)).map((line) => line.trim());
  const context = { title: doc.title, artist: doc.artist };
  const originals = rows.map((i) => doc.columns[0].lines[i]);
  let assigned: (string | null)[] | null = null;
  let engine: MatchResult["engine"] = "gemini";
  try {
    const res = await fetch("/api/lyrics/align", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originals,
        paste: paste.join("\n"),
        title: doc.title,
        artist: doc.artist,
        api_key: readGeminiKey() || undefined,
      }),
    });
    if (!res.ok) throw new Error("match failed");
    assigned = ((await res.json()) as { lines: (string | null)[] }).lines;
  } catch {
    engine = "local";
    const lines: LyricLine[] = rows.map((i) => ({
      time_ms: doc.rows[i].time_ms,
      original: doc.columns[0].lines[i],
      translation: null,
    }));
    const result = pairPastedTranslation(lines, paste.join("\n"), context);
    if (result.error) throw new Error(result.error);
    assigned = result.lines;
  }
  const lines = doc.rows.map(() => "");
  rows.forEach((row, i) => {
    lines[row] = assigned[i] || "";
  });
  const placed = letters(assigned.join(" "));
  const known = new Set(originals.map(letters));
  const unused = paste.filter((line) => {
    const key = letters(line);
    return key && !placed.includes(key) && !known.has(key) && !isPasteExtra(line, context);
  });
  return { lines: [...lines, ...unused], leftover: unused.length, engine };
}

export function putMatch(doc: SongDoc, columnId: string, result: MatchResult) {
  return tidy(patchColumn(doc, columnId, { lines: result.lines }));
}
