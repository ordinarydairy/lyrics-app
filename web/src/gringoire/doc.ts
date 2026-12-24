import type { LyricWord } from "../types";

/** Timing for one line of the song. Row i belongs to line i of every column. */
export type Row = {
  time_ms: number | null;
  end_ms?: number | null;
  words?: LyricWord[];
};

export type Column = {
  id: string;
  lang: string;
  translator: string;
  lines: string[];
};

/** columns[0] is always the original. Every column has exactly rows.length lines. */
export type SongDoc = {
  id: string;
  folder: string | null;
  /** Place in its folder when songs are in the person's own order. */
  order?: number;
  tags: string[];
  title: string;
  artist: string;
  album: string;
  duration_secs: number | null;
  source: string | null;
  source_id: string | null;
  rows: Row[];
  columns: Column[];
  created: number;
  updated: number;
};

export type Folder = { id: string; parent: string | null; name: string; order?: number };

export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("");
}

export function newColumn(lang: string, lines: string[] = [], translator = ""): Column {
  return { id: newId(), lang, translator, lines };
}

export function newSong(patch: Partial<SongDoc> = {}): SongDoc {
  const now = Date.now();
  return tidy({
    id: newId(),
    folder: null,
    tags: [],
    title: "",
    artist: "",
    album: "",
    duration_secs: null,
    source: null,
    source_id: null,
    rows: [],
    columns: [newColumn("und")],
    created: now,
    updated: now,
    ...patch,
  });
}

export const isBlank = (text: string | undefined) => !text || !text.trim();

function splice<T>(list: T[], at: number, remove: number, ...add: T[]) {
  const next = [...list];
  next.splice(at, remove, ...add);
  return next;
}

/** Restores the shape rule: equal lengths, at least one row, no empty untimed rows at the end. */
export function tidy(doc: SongDoc, minRows = 1): SongDoc {
  let count = Math.max(1, minRows);
  doc.rows.forEach((row, i) => {
    if (row.time_ms != null) count = Math.max(count, i + 1);
  });
  for (const column of doc.columns) {
    column.lines.forEach((line, i) => {
      if (!isBlank(line)) count = Math.max(count, i + 1);
    });
  }
  const rows = Array.from({ length: count }, (_, i) => doc.rows[i] ?? { time_ms: null });
  const columns = doc.columns.map((column) =>
    column.lines.length === count
      ? column
      : { ...column, lines: Array.from({ length: count }, (_, i) => column.lines[i] ?? "") },
  );
  return { ...doc, rows, columns };
}

export function patchColumn(doc: SongDoc, id: string, patch: Partial<Column>): SongDoc {
  return { ...doc, columns: doc.columns.map((column) => (column.id === id ? { ...column, ...patch } : column)) };
}

/** Text typed in a textbox. The original owns the rows; a translation only moves itself. */
export function setColumnLines(doc: SongDoc, id: string, lines: string[]): SongDoc {
  if (doc.columns[0].id === id) return setOriginalLines(doc, lines);
  return tidy(patchColumn(doc, id, { lines }));
}

type Origin = { row: number; at: number };

/**
 * Applies new text to the original. Each character that survives the edit keeps its timing, and each
 * row keeps its translations: a split leaves them on the first half, a join brings both together.
 */
export function setOriginalLines(doc: SongDoc, next: string[]): SongDoc {
  const prev = doc.columns[0].lines;
  if (prev.length === next.length && prev.every((line, i) => line === next[i])) return doc;
  // Clearing the whole box, usually to paste better lyrics, keeps the rows and their translations.
  if (next.every(isBlank) && !prev.every(isBlank)) {
    return tidy({
      ...doc,
      rows: doc.rows.map((row) => clean({ time_ms: row.time_ms, end_ms: row.end_ms })),
      columns: doc.columns.map((column, i) => (i ? column : { ...column, lines: prev.map(() => "") })),
    });
  }
  const before = prev.join("\n");
  const after = next.join("\n");
  const limit = Math.min(before.length, after.length);
  let head = 0;
  while (head < limit && before[head] === after[head]) head += 1;
  let tail = 0;
  while (tail < limit - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;

  const starts: number[] = [];
  let offset = 0;
  for (const line of prev) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const rowAt = (pos: number) => {
    let row = 0;
    while (row + 1 < starts.length && starts[row + 1] <= pos) row += 1;
    return row;
  };
  const toBefore = (pos: number) =>
    pos < head ? pos : pos >= after.length - tail ? pos - after.length + before.length : -1;

  // Which old character, if any, each new character came from.
  const origins: (Origin | null)[][] = [];
  const owner: number[] = Array(prev.length).fill(-1);
  let pos = 0;
  next.forEach((line, i) => {
    const list: (Origin | null)[] = [];
    for (let c = 0; c < line.length; c += 1) {
      const old = toBefore(pos + c);
      if (old < 0) {
        list.push(null);
        continue;
      }
      const row = rowAt(old);
      list.push({ row, at: old - starts[row] });
      if (owner[row] < 0) owner[row] = i;
    }
    origins.push(list);
    pos += line.length + 1;
  });

  // Rows with no surviving characters: rows that were empty, and rows whose text was replaced.
  const free = next.map((_, i) => i).filter((i) => !owner.includes(i) && !origins[i].some(Boolean));
  const orphans: number[] = [];
  prev.forEach((_, row) => {
    if (owner[row] >= 0) return;
    const low = Math.max(-1, ...owner.slice(0, row));
    const above = owner.slice(row + 1).filter((o) => o >= 0);
    const high = above.length ? Math.min(...above) : next.length;
    const at = free.findIndex((i) => i > low && i < high);
    if (at >= 0) owner[row] = free.splice(at, 1)[0];
    else orphans.push(row);
  });

  const translations = doc.columns.slice(1);
  const merged = translations.map(() => next.map(() => [] as string[]));
  const give = (row: number, line: number) =>
    translations.forEach((column, t) => {
      if (!isBlank(column.lines[row])) merged[t][line].push(column.lines[row]);
    });
  owner.forEach((line, row) => {
    if (line >= 0) give(row, line);
  });
  // Backspacing away an empty original line must not lose the translation beside it.
  for (const row of orphans) {
    if (isBlank(prev[row])) give(row, Math.max(0, owner[row - 1] ?? 0));
  }

  const rows: Row[] = next.map((line, i) => {
    const mine = owner.indexOf(i);
    if (mine >= 0 && line === prev[mine]) return doc.rows[mine];
    const first = origins[i].find(Boolean);
    if (mine < 0 && !first) return { time_ms: null };
    const words = carryWords(doc, line, origins[i]);
    const last = Math.max(mine, ...origins[i].map((o) => (o ? o.row : -1)));
    const continues = origins.some((list, j) => j > i && list.some((o) => o?.row === last));
    const end_ms = continues ? null : doc.rows[last].end_ms;
    if (mine >= 0) return clean({ time_ms: doc.rows[mine].time_ms, end_ms, words });
    // Second half of a split line.
    const from = first!;
    return clean({
      time_ms: words?.[0].time_ms ?? guessTime(doc, from.row, from.at / Math.max(1, prev[from.row].length)),
      end_ms,
      words,
    });
  });

  return tidy(
    {
      ...doc,
      rows,
      columns: [
        { ...doc.columns[0], lines: next },
        ...translations.map((column, t) => ({ ...column, lines: merged[t].map((parts) => parts.join(" ")) })),
      ],
    },
    next.length,
  );
}

function clean(row: Row): Row {
  const out: Row = { time_ms: row.time_ms };
  if (row.end_ms != null) out.end_ms = row.end_ms;
  if (row.words?.length) out.words = row.words;
  return out;
}

export function rowEnd(doc: SongDoc, index: number): number | null {
  const row = doc.rows[index];
  if (row.end_ms != null) return row.end_ms;
  const word = row.words?.at(-1);
  if (word) return word.time_ms + word.duration_ms;
  if (row.time_ms == null) return null;
  for (let i = index + 1; i < doc.rows.length; i += 1) {
    const time = doc.rows[i].time_ms;
    if (time != null && time >= row.time_ms) return time;
  }
  return row.time_ms + 4000;
}

function guessTime(doc: SongDoc, index: number, ratio: number) {
  const start = doc.rows[index].time_ms;
  const end = rowEnd(doc, index);
  if (start == null || end == null || end <= start) return start;
  return Math.round(start + (end - start) * ratio);
}

/** Words for an edited line. The word texts joined together always equal the line. */
function carryWords(doc: SongDoc, line: string, origins: (Origin | null)[]): LyricWord[] | undefined {
  const used = new Set(origins.flatMap((o) => (o ? [o.row] : [])));
  if (![...used].some((row) => doc.rows[row].words?.length)) return undefined;
  const spans = new Map<number, LyricWord[]>();
  for (const row of used) {
    const { words, time_ms } = doc.rows[row];
    if (words?.length) spans.set(row, words);
    else if (time_ms != null) {
      const end = rowEnd(doc, row) ?? time_ms;
      spans.set(row, [{ time_ms, duration_ms: Math.max(0, end - time_ms), text: doc.columns[0].lines[row] }]);
    } else return undefined;
  }
  const wordAt = (row: number, at: number) => {
    const words = spans.get(row)!;
    let seen = 0;
    for (let w = 0; w < words.length; w += 1) {
      seen += words[w].text.length;
      if (at < seen) return w;
    }
    return words.length - 1;
  };

  type Piece = { row: number; word: number; from: number; to: number; text: string };
  const pieces: Piece[] = [];
  let lead = "";
  origins.forEach((o, i) => {
    const last = pieces.at(-1);
    if (!o) {
      if (last) last.text += line[i];
      else lead += line[i];
      return;
    }
    const word = wordAt(o.row, o.at);
    if (last && last.row === o.row && last.word === word) {
      last.text += line[i];
      last.to = o.at + 1;
    } else {
      pieces.push({ row: o.row, word, from: o.at, to: o.at + 1, text: lead + line[i] });
      lead = "";
    }
  });
  return pieces.map((piece) => {
    const words = spans.get(piece.row)!;
    const word = words[piece.word];
    const start = words.slice(0, piece.word).reduce((sum, w) => sum + w.text.length, 0);
    const size = Math.max(1, word.text.trimEnd().length);
    const a = Math.min(1, Math.max(0, (piece.from - start) / size));
    const b = Math.min(1, Math.max(a, (piece.to - start) / size));
    return {
      time_ms: Math.round(word.time_ms + word.duration_ms * a),
      duration_ms: Math.round(word.duration_ms * (b - a)),
      text: piece.text,
    };
  });
}

/** Makes fetched or imported word text equal its line, or drops the words when the letters disagree. */
export function fitWords(text: string, words: LyricWord[] | undefined): LyricWord[] | undefined {
  if (!words?.length || !text) return undefined;
  const list = words.filter((word) => word.text.trim());
  const out: LyricWord[] = [];
  let at = 0;
  for (const word of list) {
    const letters = word.text.replace(/\s+/g, "");
    let taken = "";
    let need = 0;
    while (need < letters.length) {
      const ch = text[at];
      if (ch === undefined) return undefined;
      if (!/\s/.test(ch)) {
        if (ch !== letters[need]) return undefined;
        need += 1;
      }
      taken += ch;
      at += 1;
    }
    while (at < text.length && /\s/.test(text[at])) {
      taken += text[at];
      at += 1;
    }
    out.push({ time_ms: word.time_ms, duration_ms: word.duration_ms, text: taken });
  }
  return out.length && at === text.length ? out : undefined;
}

export function insertRow(doc: SongDoc, index: number): SongDoc {
  return tidy(
    {
      ...doc,
      rows: splice(doc.rows, index, 0, { time_ms: null }),
      columns: doc.columns.map((column) => ({ ...column, lines: splice(column.lines, index, 0, "") })),
    },
    doc.rows.length + 1,
  );
}

export function deleteRow(doc: SongDoc, index: number): SongDoc {
  return tidy({
    ...doc,
    rows: splice(doc.rows, index, 1),
    columns: doc.columns.map((column) => ({ ...column, lines: splice(column.lines, index, 1) })),
  });
}

/** Deletes the rows with no text in any column. A timed blank row marks where the line before it ends, so that line keeps the time. */
export function deleteBlankRows(doc: SongDoc): SongDoc {
  const blank = doc.rows.map((_, i) => doc.columns.every((column) => isBlank(column.lines[i])));
  if (!blank.includes(true) || !blank.includes(false)) return doc;
  const rows = doc.rows.map((row, i) => {
    const next = doc.rows[i + 1]?.time_ms;
    if (blank[i] || !blank[i + 1] || next == null || row.time_ms == null || next < row.time_ms || row.end_ms != null || row.words?.length) return row;
    return clean({ ...row, end_ms: next });
  });
  const keep = <T,>(list: T[]) => list.filter((_, i) => !blank[i]);
  return tidy({ ...doc, rows: keep(rows), columns: doc.columns.map((column) => ({ ...column, lines: keep(column.lines) })) });
}

/** Moves this line and the block under it down one, filling the next gap instead of moving everything. */
export function pushDown(doc: SongDoc, id: string, index: number): SongDoc {
  const column = doc.columns.find((item) => item.id === id);
  if (!column || id === doc.columns[0].id || isBlank(column.lines[index])) return doc;
  let gap = index;
  while (gap < column.lines.length && !isBlank(column.lines[gap])) gap += 1;
  return tidy(patchColumn(doc, id, { lines: splice(splice(column.lines, gap, 1), index, 0, "") }));
}

/** Closes the gap above this line and leaves one where the block ended. */
export function pullUp(doc: SongDoc, id: string, index: number): SongDoc {
  const column = doc.columns.find((item) => item.id === id);
  if (!column || id === doc.columns[0].id) return doc;
  if (index < 1 || isBlank(column.lines[index]) || !isBlank(column.lines[index - 1])) return doc;
  let end = index;
  while (end < column.lines.length && !isBlank(column.lines[end])) end += 1;
  return tidy(patchColumn(doc, id, { lines: splice(splice(column.lines, end, 0, ""), index - 1, 1) }));
}

export function swapLine(doc: SongDoc, id: string, index: number, delta: 1 | -1): SongDoc {
  const column = doc.columns.find((item) => item.id === id);
  const other = index + delta;
  if (!column || id === doc.columns[0].id || other < 0 || other >= column.lines.length) return doc;
  const lines = [...column.lines];
  [lines[index], lines[other]] = [lines[other], lines[index]];
  return tidy(patchColumn(doc, id, { lines }));
}

export function setRowTime(doc: SongDoc, index: number, time_ms: number | null): SongDoc {
  const row = doc.rows[index];
  if (!row || row.time_ms === time_ms) return doc;
  let next: Row = { time_ms };
  if (time_ms != null && row.time_ms != null) {
    const shift = time_ms - row.time_ms;
    next = clean({
      time_ms,
      end_ms: row.end_ms == null ? null : row.end_ms + shift,
      words: row.words?.map((word) => ({ ...word, time_ms: Math.max(0, word.time_ms + shift) })),
    });
  }
  return { ...doc, rows: doc.rows.map((item, i) => (i === index ? next : item)) };
}

/** Lyric lines that have words in the original but nothing in this column. */
export function gapsIn(doc: SongDoc, column: Column): number[] {
  return doc.columns[0].lines.flatMap((line, i) => (!isBlank(line) && isBlank(column.lines[i]) ? [i] : []));
}

const progressCache = new WeakMap<SongDoc, { done: number; total: number }>();
/** Lyric lines that have a translation, counted across every translation of the song. */
export function progress(doc: SongDoc) {
  const known = progressCache.get(doc);
  if (known) return known;
  const lyrics = doc.columns[0].lines.filter((line) => !isBlank(line)).length;
  const total = lyrics * Math.max(1, doc.columns.length - 1);
  const missing = doc.columns.length > 1 ? doc.columns.slice(1).reduce((sum, column) => sum + gapsIn(doc, column).length, 0) : total;
  const found = { done: total - missing, total };
  progressCache.set(doc, found);
  return found;
}

export type Timing = "word" | "line" | "none";
export const timingOf = (doc: SongDoc): Timing => (hasWordTiming(doc) ? "word" : doc.rows.some((row) => row.time_ms != null) ? "line" : "none");

/** Languages of the translations that have any text. */
export const translatedInto = (doc: SongDoc): string[] => [
  ...new Set(doc.columns.slice(1).filter((column) => !column.lines.every(isBlank)).map((column) => column.lang)),
];

export function hasWordTiming(doc: SongDoc) {
  return doc.rows.some((row) => row.words?.length);
}

export function detectLang(text: string): string {
  const count = (re: RegExp) => (text.match(re) || []).length;
  const kana = count(/[\u3040-\u30ff]/g);
  const han = count(/[\u4e00-\u9fff]/g);
  const hangul = count(/[\uac00-\ud7af]/g);
  const cyrillic = count(/[\u0400-\u04ff]/g);
  const arabic = count(/[\u0600-\u06ff]/g);
  const thai = count(/[\u0e00-\u0e7f]/g);
  const latin = count(/[A-Za-z]/g) / 3;
  const top = Math.max(kana + han, hangul, cyrillic, arabic, thai, latin);
  if (!top) return "und";
  if (top === hangul) return "ko";
  if (top === kana + han) return kana > han * 0.1 ? "ja" : "zh";
  if (top === cyrillic) return "ru";
  if (top === arabic) return "ar";
  if (top === thai) return "th";
  // Many languages share the Latin alphabet, so claim English only when common English words appear.
  return count(/\b(?:the|and|you|my|is|to|of|in|it)\b/gi) >= Math.max(1, count(/[A-Za-z]+/g) * 0.06) ? "en" : "und";
}
