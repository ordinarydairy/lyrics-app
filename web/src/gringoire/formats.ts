import { formatClock, parseTtmlClock, safeFileName } from "../saved-io";
import type { SavedTranslation } from "../translate";
import type { LyricWord } from "../types";
import { cleanTags } from "./order";
import {
  detectLang,
  fitWords,
  hasWordTiming,
  isBlank,
  newColumn,
  newId,
  newSong,
  rowEnd,
  tidy,
  type Folder,
  type Row,
  type SongDoc,
} from "./doc";

/* LRC */

export type LrcEntry = { time_ms: number | null; text: string; words?: LyricWord[] };
export type LrcFile = { meta: Record<string, string>; entries: LrcEntry[]; ends: number[] };

const TAG = /^\[([A-Za-z][A-Za-z0-9_-]*):([^\]]*)\]\s*$/;
const STAMP = /^\s*\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
const INLINE = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;

const clock = (m: string, s: string, f = "") => Number(m) * 60_000 + Number(s) * 1000 + Number(f.padEnd(3, "0") || 0);

export function looksLikeLrc(text: string) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  return lines.length > 1 && lines.filter((line) => STAMP.test(line)).length > lines.length / 2;
}

export function parseLrc(raw: string): LrcFile {
  const meta: Record<string, string> = {};
  const timed: LrcEntry[] = [];
  const inOrder: LrcEntry[] = [];
  const ends: number[] = [];
  const lines = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  let afterMeta = false;
  for (const line of lines) {
    const tag = line.trim().match(TAG);
    if (tag) {
      meta[tag[1].toLowerCase()] = tag[2].trim();
      afterMeta = true;
      continue;
    }
    // The one empty line between the tags and the lyrics is not a lyric line.
    if (afterMeta && !line.trim()) {
      afterMeta = false;
      continue;
    }
    afterMeta = false;
    const stamps: number[] = [];
    let rest = line;
    for (let hit = rest.match(STAMP); hit; hit = rest.match(STAMP)) {
      stamps.push(clock(hit[1], hit[2], hit[3]));
      rest = rest.slice(hit[0].length);
    }
    const { text, words } = inlineWords(rest);
    if (!stamps.length) inOrder.push({ time_ms: null, text });
    for (const time_ms of stamps) {
      if (!text) {
        ends.push(time_ms);
        continue;
      }
      const shift = words?.length ? time_ms - stamps[0] : 0;
      const entry: LrcEntry = { time_ms, text };
      if (words) entry.words = words.map((word) => ({ ...word, time_ms: word.time_ms + shift }));
      timed.push(entry);
      inOrder.push(entry);
    }
  }
  const shift = Number(meta.offset) || 0;
  if (shift) {
    for (const entry of timed) {
      entry.time_ms = Math.max(0, entry.time_ms! - shift);
      entry.words?.forEach((word) => (word.time_ms = Math.max(0, word.time_ms - shift)));
    }
  }
  const moved = ends.map((time) => Math.max(0, time - shift));
  if (!timed.length) return { meta, entries: inOrder, ends: moved };
  const loose = inOrder.filter((entry) => entry.time_ms != null || entry.text);
  if (loose.length === timed.length) loose.sort((a, b) => a.time_ms! - b.time_ms!);
  return { meta, entries: loose, ends: moved };
}

function inlineWords(rest: string): { text: string; words?: LyricWord[] } {
  const marks = [...rest.matchAll(INLINE)];
  if (!marks.length) return { text: rest.trim() };
  const words: LyricWord[] = [];
  marks.forEach((mark, i) => {
    const next = marks[i + 1];
    const text = rest.slice(mark.index + mark[0].length, next?.index);
    if (!text) return;
    const time_ms = clock(mark[1], mark[2], mark[3]);
    const end = next ? clock(next[1], next[2], next[3]) : time_ms + 300;
    words.push({ time_ms, duration_ms: Math.max(0, end - time_ms), text });
  });
  const text = rest.replace(INLINE, "").replace(/\s+/g, " ").trim();
  return { text, words: fitWords(text, words) };
}

export function toLrc(doc: SongDoc, column: number): string {
  const { lang, translator, lines } = doc.columns[column];
  const tags = [
    `[ti:${tagText(doc.title)}]`,
    `[ar:${tagText(doc.artist)}]`,
    doc.album && `[al:${tagText(doc.album)}]`,
    lang !== "und" && `[la:${lang}]`,
    column > 0 && translator && `[by:${tagText(translator)}]`,
    `[re:Gringoire]`,
    doc.source && doc.source_id && `[verse:${doc.source}.${doc.source_id}]`,
  ].filter(Boolean);
  const body: string[] = [];
  doc.rows.forEach((row, i) => {
    const text = lines[i].trim();
    body.push(row.time_ms == null ? text : `[${formatClock(row.time_ms)}]${text}`);
    const next = doc.rows[i + 1]?.time_ms;
    // An empty timed line clears the screen during a long break.
    if (column === 0 && row.end_ms != null && (next == null || next - row.end_ms > 1000)) {
      body.push(`[${formatClock(row.end_ms)}]`);
    }
  });
  return `${tags.join("\n")}\n\n${body.join("\n")}\n`;
}

const tagText = (value: string) => value.replace(/[\r\n\]]+/g, " ").trim();

/* TTML */

const TTM = "http://www.w3.org/ns/ttml#metadata";
const xml = (value: string) =>
  value
    // Control characters are not allowed in XML at all.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function ttmlClock(ms: number) {
  const value = Math.max(0, Math.round(ms));
  const minutes = Math.floor(value / 60_000);
  const seconds = Math.floor((value % 60_000) / 1000);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(value % 1000).padStart(3, "0")}`;
}

export const isRoman = (lang: string) => /-latn$/i.test(lang);

export function toTtml(doc: SongDoc): string {
  const [original, ...others] = doc.columns;
  const lang = (code: string) => (code === "und" ? "" : ` xml:lang="${xml(code)}"`);
  const meta = [
    ["musicName", doc.title],
    ["artists", doc.artist],
    ["album", doc.album],
    ...others.map((column) => [`translator:${column.lang}`, column.translator]),
  ].filter(([, value]) => value);
  const body: string[] = [];
  let end = 0;
  doc.rows.forEach((row, i) => {
    const text = original.lines[i].trim();
    if (!text) return;
    const stop = rowEnd(doc, i);
    end = Math.max(end, stop ?? 0);
    const times = row.time_ms == null ? "" : ` begin="${ttmlClock(row.time_ms)}" end="${ttmlClock(Math.max(row.time_ms, stop!))}"`;
    const words = fitWords(text, row.words);
    const main = words
      ? words
          .map((w) => `<span begin="${ttmlClock(w.time_ms)}" end="${ttmlClock(w.time_ms + w.duration_ms)}">${xml(w.text)}</span>`)
          .join("")
      : xml(text);
    const extra = others
      .filter((column) => !isBlank(column.lines[i]))
      .map(
        (column) =>
          `<span ttm:role="${isRoman(column.lang) ? "x-roman" : "x-translation"}"${lang(column.lang)}>${xml(column.lines[i].trim())}</span>`,
      )
      .join("");
    body.push(`      <p${times} ttm:agent="v1" itunes:key="L${body.length + 1}">${main}${extra}</p>`);
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="${TTM}" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:amll="http://www.example.com/ns/amll" itunes:timing="${hasWordTiming(doc) ? "Word" : "Line"}"${lang(original.lang)}>
  <head>
    <metadata>
      <ttm:title>${xml(doc.title)}</ttm:title>
      <ttm:agent type="person" xml:id="v1"/>
${meta.map(([key, value]) => `      <amll:meta key="${xml(key)}" value="${xml(value)}"/>`).join("\n")}
    </metadata>
  </head>
  <body dur="${ttmlClock(end)}">
    <div>
${body.join("\n")}
    </div>
  </body>
</tt>
`;
}

export function parseTtmlSong(raw: string): SongDoc {
  const dom = new DOMParser().parseFromString(raw.replace(/^\uFEFF/, ""), "application/xml");
  if (dom.querySelector("parsererror")) throw new Error("The TTML in this file is not valid.");
  const all = Array.from(dom.getElementsByTagName("*"));
  const meta = (key: string) => all.find((node) => node.getAttribute("key") === key)?.getAttribute("value")?.trim() || "";
  const langAttr = (node: Element) => node.getAttribute("xml:lang") || "";

  // Apple files keep translations in the head, keyed by line.
  const keyed: { lang: string; text: Map<string, string> }[] = all
    .filter((node) => node.localName === "translation" || node.localName === "transliteration")
    .map((node) => ({
      lang: langAttr(node),
      text: new Map(
        Array.from(node.children)
          .filter((child) => child.localName === "text")
          .map((child) => [child.getAttribute("for") || "", (child.textContent || "").replace(/\s+/g, " ").trim()]),
      ),
    }));

  const rows: Row[] = [];
  const originals: string[] = [];
  const cells = new Map<string, string[]>();
  const put = (lang: string, text: string) => {
    if (!text) return;
    if (!cells.has(lang)) cells.set(lang, []);
    const list = cells.get(lang)!;
    const at = rows.length - 1;
    list[at] = list[at] ? `${list[at]} ${text}` : text;
  };

  for (const p of all.filter((node) => node.localName === "p")) {
    const words: LyricWord[] = [];
    const asides: { lang: string; text: string }[] = [];
    let text = "";
    const walk = (node: Node) => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
          const value = child.nodeValue || "";
          // Line breaks and indentation between spans are formatting, not spaces in the lyric.
          if (!value.trim() && value.includes("\n")) continue;
          text += value;
          continue;
        }
        if (!(child instanceof Element)) continue;
        if (child.localName === "br") {
          text += " ";
          continue;
        }
        const role = child.getAttribute("ttm:role") || child.getAttributeNS(TTM, "role") || child.getAttribute("role") || "";
        const content = child.textContent || "";
        if (role === "x-translation" || role === "x-roman") {
          const lang = langAttr(child) || (role === "x-roman" ? "" : "und");
          asides.push({ lang: role === "x-roman" && !isRoman(lang) ? "roman" : lang, text: content.replace(/\s+/g, " ").trim() });
          continue;
        }
        const begin = parseTtmlClock(child.getAttribute("begin"));
        const end = parseTtmlClock(child.getAttribute("end"));
        if (role === "x-bg" || begin == null || child.children.length) {
          if (role === "x-bg" && text && !/\s$/.test(text)) text += " ";
          walk(child);
          continue;
        }
        words.push({ time_ms: begin, duration_ms: Math.max(0, (end ?? begin) - begin), text: content });
        text += content;
      }
    };
    walk(p);
    const line = text.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const begin = parseTtmlClock(p.getAttribute("begin")) ?? words[0]?.time_ms ?? null;
    const end = parseTtmlClock(p.getAttribute("end"));
    const row: Row = { time_ms: begin };
    if (end != null) row.end_ms = end;
    const fitted = fitWords(line, words);
    if (fitted) row.words = fitted;
    rows.push(row);
    originals.push(line);
    for (const aside of asides) put(aside.lang, aside.text);
    const key = p.getAttribute("itunes:key") || "";
    for (const item of keyed) if (!asides.some((aside) => aside.lang === item.lang)) put(item.lang || "und", item.text.get(key) || "");
  }
  if (!rows.length) throw new Error("There are no lyric lines in this file.");

  const spoken = langAttr(dom.documentElement) || detectLang(originals.join("\n"));
  const base = spoken.split("-")[0];
  return newSong({
    title: meta("musicName") || all.find((node) => node.localName === "title")?.textContent?.trim() || "",
    artist: meta("artists") || meta("artist"),
    album: meta("album"),
    rows,
    columns: [
      newColumn(isRoman(spoken) ? spoken : shortLang(spoken), originals),
      ...[...cells].map(([lang, lines]) =>
        newColumn(
          lang === "roman" ? `${base}-Latn` : lang === "und" ? detectLang(lines.join("\n")) : shortLang(lang),
          Array.from(rows, (_, i) => lines[i] || ""),
          meta(`translator:${lang}`),
        ),
      ),
    ],
  });
}

/** Region tags that do not change the language are dropped, so en-US and en land in the same column. */
export function shortLang(lang: string) {
  const code = lang.trim();
  if (/^zh-(hant|tw|hk|mo)/i.test(code)) return "zh-Hant";
  if (isRoman(code)) return code;
  return code.split("-")[0].toLowerCase() || "und";
}

/* JSON. Verse reads the outer fields; Gringoire reads everything back from `gringoire`. */

type JsonSong = SavedTranslation & {
  gringoire?: Pick<SongDoc, "album" | "duration_secs" | "rows" | "columns" | "order"> & { folder: string[]; tags?: string[] };
};

export function toJson(songs: { doc: SongDoc; path: string[] }[]): string {
  const translations: JsonSong[] = songs.map(({ doc, path }) => ({
    title: doc.title,
    artist: doc.artist,
    source: doc.source,
    id: doc.source_id,
    language: doc.columns[1]?.lang ?? null,
    translator: doc.columns[1]?.translator || null,
    originals: doc.columns[0].lines,
    times: doc.rows.map((row) => row.time_ms),
    lines: doc.rows.map((_, i) => doc.columns[1]?.lines[i] || null),
    gringoire: { folder: path, album: doc.album, duration_secs: doc.duration_secs, rows: doc.rows, columns: doc.columns, tags: doc.tags, order: doc.order },
  }));
  return `${JSON.stringify({ format: "verse-translations", version: 2, translations }, null, 2)}\n`;
}

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const str = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const oneLine = (value: unknown) => str(value).replace(/\s*[\r\n]+\s*/g, " ");

export function parseJson(raw: string): { doc: SongDoc; path: string[] }[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("The JSON in this file is not valid.");
  }
  const outer = data as { translations?: unknown };
  const items = Array.isArray(data) ? data : Array.isArray(outer?.translations) ? outer.translations : [data];
  const found = items.flatMap((item) => {
    const saved = item as JsonSong;
    if (!saved || typeof saved !== "object" || (!Array.isArray(saved.lines) && !saved.gringoire)) return [];
    return [{ doc: songFromSaved(saved), path: list(saved.gringoire?.folder).map(str).filter(Boolean) }];
  });
  if (!found.length) throw new Error("There are no saved songs in this file.");
  return found;
}

export function songFromSaved(saved: JsonSong): SongDoc {
  const full = saved.gringoire;
  const fullColumns = list(full?.columns) as Partial<SongDoc["columns"][number]>[];
  const times = list(saved.times);
  const rows: Row[] = full
    ? list(full.rows).map((value) => {
        const item = (value || {}) as Row;
        const row: Row = { time_ms: num(item.time_ms) };
        if (num(item.end_ms) != null) row.end_ms = num(item.end_ms);
        const words = list(item.words).map((word) => {
          const w = (word || {}) as LyricWord;
          return { time_ms: num(w.time_ms) ?? 0, duration_ms: num(w.duration_ms) ?? 0, text: str(w.text) };
        });
        if (words.length) row.words = words;
        return row;
      })
    : list(saved.lines).map((_, i) => ({ time_ms: num(times[i]) }));
  const originals = list(saved.originals).map(oneLine);
  const columns = fullColumns.length
    ? fullColumns.map((c) => newColumn(str(c.lang) || "und", list(c.lines).map(oneLine), str(c.translator)))
    : [
        newColumn(detectLang(originals.join("\n")), originals),
        newColumn(str(saved.language) || "und", list(saved.lines).map(oneLine), str(saved.translator)),
      ];
  rows.forEach((row, i) => {
    const words = fitWords(columns[0].lines[i] || "", row.words);
    if (words) row.words = words;
    else delete row.words;
  });
  return newSong({
    title: str(saved.title),
    artist: str(saved.artist),
    album: str(full?.album),
    duration_secs: num(full?.duration_secs),
    tags: cleanTags(list(full?.tags).map(str)),
    order: num(full?.order) ?? undefined,
    source: str(saved.source) || null,
    source_id: str(saved.id) || null,
    rows,
    columns,
  });
}

/* File sets */

export type InFile = { name: string; path: string[]; text: string };
export type Imported = { doc: SongDoc; path: string[] };
export type ImportReport = { songs: Imported[]; loose: InFile[]; problems: string[] };

type Part = { base: string; kind: "lrc" | "tr" | "ttml"; lang: string; file: InFile };
const LANG_CODE = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;

/** Files that share a name become one song: Song.lrc, Song.tr.lrc, Song.ko.tr.lrc and Song.ttml. */
export function readFiles(files: InFile[]): ImportReport {
  const report: ImportReport = { songs: [], loose: [], problems: [] };
  const parts: Part[] = [];
  const attempt = (file: InFile, run: () => void) => {
    try {
      run();
    } catch (err) {
      report.problems.push(`${file.name}: ${err instanceof Error ? err.message : "This file could not be read."}`);
    }
  };
  const key = (file: InFile, base: string) => [...file.path, base.toLowerCase()].join("/");

  for (const file of files) {
    const name = file.name;
    if (/\.json$/i.test(name)) {
      attempt(file, () =>
        parseJson(file.text).forEach((song) => report.songs.push({ ...song, path: [...file.path, ...song.path] })),
      );
    } else if (/\.tr\.lrc$/i.test(name)) parts.push({ base: name.slice(0, -7), kind: "tr", lang: "", file });
    else if (/\.lrc$/i.test(name)) parts.push({ base: name.slice(0, -4), kind: "lrc", lang: "", file });
    else if (/\.(ttml|xml)$/i.test(name)) parts.push({ base: name.replace(/\.[^.]+$/, ""), kind: "ttml", lang: "", file });
    else report.problems.push(`${name}: Gringoire opens .json, .lrc, .tr.lrc and .ttml files.`);
  }

  const mains = new Set(parts.filter((part) => part.kind !== "tr").map((part) => key(part.file, part.base)));
  for (const part of parts) {
    if (part.kind !== "tr" || mains.has(key(part.file, part.base))) continue;
    const dot = part.base.lastIndexOf(".");
    const code = part.base.slice(dot + 1);
    if (dot > 0 && LANG_CODE.test(code) && mains.has(key(part.file, part.base.slice(0, dot)))) {
      part.lang = code;
      part.base = part.base.slice(0, dot);
    }
  }

  const groups = new Map<string, Part[]>();
  for (const part of parts) {
    const id = key(part.file, part.base);
    groups.set(id, [...(groups.get(id) || []), part]);
  }
  for (const group of groups.values()) {
    if (group.every((part) => part.kind === "tr")) {
      report.loose.push(...group.map((part) => part.file));
      continue;
    }
    attempt(group[0].file, () => report.songs.push({ doc: joinParts(group), path: group[0].file.path }));
  }
  return report;
}

function joinParts(group: Part[]): SongDoc {
  const ttmlPart = group.find((part) => part.kind === "ttml");
  const lrcPart = group.find((part) => part.kind === "lrc");
  const ttml = ttmlPart ? parseTtmlSong(ttmlPart.file.text) : null;
  let doc = lrcPart ? songFromLrc(parseLrc(lrcPart.file.text)) : ttml!;
  if (lrcPart && ttml) {
    // The .lrc has the text; the .ttml adds word times and any other languages.
    const rows = doc.rows.map((row, i) => {
      if (row.time_ms == null) return row;
      const near = nearest(ttml.rows, row.time_ms, 900);
      if (near < 0) return row;
      const words = fitWords(doc.columns[0].lines[i], ttml.rows[near].words);
      const end_ms = row.end_ms ?? ttml.rows[near].end_ms;
      return { ...row, ...(words && { words }), ...(end_ms != null && { end_ms }) };
    });
    doc = { ...doc, rows, title: doc.title || ttml.title, artist: doc.artist || ttml.artist, album: doc.album || ttml.album };
  }
  for (const part of group.filter((item) => item.kind === "tr")) doc = addLrcTranslation(doc, part.file.text, part.lang);
  if (lrcPart && ttml) {
    for (const column of ttml.columns.slice(1)) {
      if (doc.columns.some((have, i) => i > 0 && have.lang === column.lang)) continue;
      const entries = ttml.rows.map((row, i) => ({ time_ms: row.time_ms, text: column.lines[i] }));
      doc = tidy({ ...doc, columns: [...doc.columns, { ...column, lines: placeByTime(doc, entries) }] });
    }
  }
  return doc.title ? doc : { ...doc, title: group[0].base };
}

function nearest(rows: Row[], time: number, within: number, used?: Set<number>) {
  let best = -1;
  let gap = within + 1;
  rows.forEach((row, i) => {
    if (row.time_ms == null || used?.has(i)) return;
    const delta = Math.abs(row.time_ms - time);
    if (delta < gap) {
      gap = delta;
      best = i;
    }
  });
  return best;
}

export function songFromLrc(file: LrcFile): SongDoc {
  let { entries } = file;
  // Some files put the translation on a second line with the same timestamp.
  const timed = entries.filter((entry) => entry.time_ms != null);
  const paired = timed.filter((entry, i) => i > 0 && timed[i - 1].time_ms === entry.time_ms);
  let second: string[] | null = null;
  if (timed.length > 3 && paired.length >= timed.length * 0.35) {
    const lines: string[] = [];
    entries = entries.filter((entry, i) => {
      const prev = entries[i - 1];
      if (entry.time_ms != null && prev?.time_ms === entry.time_ms) {
        lines[lines.length - 1] = [lines.at(-1), entry.text].filter(Boolean).join(" ");
        return false;
      }
      lines.push("");
      return true;
    });
    second = lines;
  }
  if (!entries.some((entry) => entry.text)) throw new Error("There are no lyric lines in this file.");
  const rows: Row[] = entries.map(({ time_ms, words }) => (words ? { time_ms, words } : { time_ms }));
  for (const end of file.ends) {
    let at = -1;
    rows.forEach((row, i) => {
      if (row.time_ms != null && row.time_ms < end) at = i;
    });
    if (at >= 0 && rows[at].end_ms == null) rows[at].end_ms = end;
  }
  const { meta } = file;
  const originals = entries.map((entry) => entry.text);
  const link = (meta.verse || meta.handline || "").match(/^([^.]+)\.(.+)$/);
  return newSong({
    title: meta.ti || "",
    artist: meta.ar || "",
    album: meta.al || "",
    source: link?.[1] ?? null,
    source_id: link?.[2] ?? null,
    rows,
    columns: [
      newColumn(meta.la ? shortLang(meta.la) : detectLang(originals.join("\n")), originals),
      ...(second ? [newColumn(detectLang(second.join("\n")), second)] : []),
    ],
  });
}

export function placeByTime(doc: SongDoc, entries: LrcEntry[]): string[] {
  const lines = doc.rows.map(() => "");
  if (!entries.some((entry) => entry.time_ms != null)) return entries.map((entry) => entry.text);
  const used = new Set<number>();
  const extra: string[] = [];
  for (const entry of entries) {
    if (!entry.text) continue;
    const at = entry.time_ms == null ? -1 : nearest(doc.rows, entry.time_ms, 700, used);
    if (at < 0) extra.push(entry.text);
    else {
      used.add(at);
      lines[at] = entry.text;
    }
  }
  return [...lines, ...extra];
}

export function addLrcTranslation(doc: SongDoc, raw: string, lang = ""): SongDoc {
  const { meta, entries } = parseLrc(raw);
  if (!entries.some((entry) => entry.text)) throw new Error("There are no translation lines in this file.");
  const code = lang || meta.la;
  const column = newColumn(
    code ? shortLang(code) : detectLang(entries.map((entry) => entry.text).join("\n")),
    placeByTime(doc, entries),
    meta.by || "",
  );
  return tidy({ ...doc, columns: [...doc.columns, column] });
}

export type ExportKinds = { json: boolean; lrc: boolean; tr: boolean; ttml: boolean };

export function writeFiles(songs: Imported[], kinds: ExportKinds, archiveName: string): { name: string; text: string }[] {
  const files: { name: string; text: string }[] = [];
  const taken = new Set<string>();
  for (const { doc, path } of songs) {
    const dir = path.map((part) => `${safeFileName(part)}/`).join("");
    const title = safeFileName(doc.title || "Untitled song").replace(/^\.+/, "");
    let base = `${dir}${title}`;
    for (let n = 2; taken.has(base.toLowerCase()); n += 1) base = `${dir}${title} (${n})`;
    taken.add(base.toLowerCase());
    if (kinds.lrc) files.push({ name: `${base}.lrc`, text: toLrc(doc, 0) });
    if (kinds.tr) {
      const langs = new Set<string>();
      doc.columns.slice(1).forEach((column, i) => {
        let tag = column.lang;
        for (let n = 2; langs.has(tag); n += 1) tag = `${column.lang}-x${n}0`;
        langs.add(tag);
        files.push({ name: i === 0 ? `${base}.tr.lrc` : `${base}.${tag}.tr.lrc`, text: toLrc(doc, i + 1) });
      });
    }
    if (kinds.ttml) files.push({ name: `${base}.ttml`, text: toTtml(doc) });
  }
  if (kinds.json) files.push({ name: `${safeFileName(archiveName)}.json`, text: toJson(songs) });
  return files;
}

export function pathOf(folders: Folder[], id: string | null): string[] {
  const path: string[] = [];
  const seen = new Set<string>();
  for (let at = id; at && !seen.has(at); ) {
    seen.add(at);
    const folder = folders.find((item) => item.id === at);
    if (!folder) break;
    path.unshift(folder.name);
    at = folder.parent;
  }
  return path;
}

/** Finds a folder path under `root`, adding the folders that are missing. */
export function ensurePath(folders: Folder[], root: string | null, path: string[]): { folders: Folder[]; id: string | null } {
  let next = folders;
  let at = root;
  for (const name of path) {
    let folder = next.find((item) => item.parent === at && item.name === name);
    if (!folder) {
      folder = { id: newId(), parent: at, name };
      next = [...next, folder];
    }
    at = folder.id;
  }
  return { folders: next, id: at };
}
