import {
  alignSavedValues,
  hasSavedTiming,
  listSavedTranslations,
  readSavedTranslation,
  readSavedTranslationByKey,
  savedLines,
  savedTiming,
  savedWords,
  songFromSaved,
  timingName,
  translationKey,
  writeSavedTranslationByKey,
  type SavedTranslation,
  type SavedTranslationSummary,
} from "./translate";
import type { LyricLine, LyricWord, Song, TrackHit } from "./types";

export type TranslationArchive = {
  format: "verse-translations";
  version: 2;
  translations: SavedTranslation[];
};

const LRC_LINE = /^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]\s*(.*)$/;
const LRC_META = /^\[([A-Za-z][A-Za-z0-9_-]*):([^\]]*)\]$/;
const LRC_META_TAG = /^\[[A-Za-z][A-Za-z0-9_-]*:[^\]]*\]$/;

const CREDIT =
  /^[\s[(（【*]*(?:(?:translated|translations?|translator)\s*(?:by\s*[:：]?|[:：])|(?:翻译|翻譯|译者|譯者|訳詞|訳者|번역)\s*(?:by\s*[:：]?|[:：]))\s*(.{1,80}?)[\s\])）】*]*$/i;

/** A credit written as a lyric line, such as "Translated by Mira", at the start or end of a translation. */
export function creditInLines(lines: (string | null)[]) {
  const texts = lines.filter((line): line is string => Boolean(line?.trim()));
  const names = [...new Set([...texts.slice(0, 4), ...texts.slice(4).slice(-4)])]
    .map((text) => text.match(CREDIT)?.[1].trim())
    .filter(Boolean);
  return names.length === 1 ? (names[0] as string) : null;
}

export async function archiveFromKeys(keys: string[]): Promise<TranslationArchive> {
  const translations: SavedTranslation[] = [];
  for (const key of keys) {
    const saved = readSavedTranslationByKey(key);
    if (!saved || !saved.lines.some(Boolean)) continue;
    translations.push(await withLyricSnapshot(saved));
  }
  return { format: "verse-translations", version: 2, translations };
}

async function withLyricSnapshot(saved: SavedTranslation): Promise<SavedTranslation> {
  if (saved.originals?.length && saved.times?.length) return saved;
  if (!saved.source || !saved.id) return saved;
  try {
    const song = await fetchSongLyrics(saved.source, saved.id);
    const originals = saved.originals?.length
      ? saved.originals
      : song.lines.map((line) => line.original);
    const times = saved.times?.length ? saved.times : song.lines.map((line) => line.time_ms);
    const next = { ...saved, originals, times };
    writeSavedTranslationByKey(translationKey({ source: saved.source, id: saved.id }), next);
    return next;
  } catch {
    return saved;
  }
}

export function parseArchive(raw: string): SavedTranslation[] {
  const parsed = JSON.parse(raw) as TranslationArchive | SavedTranslation | SavedTranslation[];
  if (Array.isArray(parsed)) return parsed.filter(isSavedTranslation);
  if (parsed && typeof parsed === "object" && "translations" in parsed && Array.isArray(parsed.translations)) {
    return parsed.translations.filter(isSavedTranslation);
  }
  if (isSavedTranslation(parsed)) return [parsed];
  throw new Error("That JSON file is not a Verse translation archive.");
}

type ArchiveRow = SavedTranslation & {
  /** What Gringoire keeps beside the fields Verse reads */
  gringoire?: { album?: string; duration_secs?: number | null; rows?: { words?: LyricWord[] }[] };
};

/** Saves every translation in an archive and returns the keys they are stored under. */
export async function importTranslations(rows: SavedTranslation[]) {
  const keys: string[] = [];
  for (const row of rows as ArchiveRow[]) {
    if (!row.lines.some(Boolean)) continue;
    const linked = Boolean(row.source && row.id);
    if (!linked && !(row.title && hasSavedTiming(row))) continue;
    const source = linked ? (row.source as string) : "upload";
    const id = linked ? (row.id as string) : uploadSongId(row.title || "", row.artist || "");
    let { lines, originals, times } = row;
    let words =
      row.words ??
      (originals && times
        ? savedWords(
            originals,
            times,
            originals.map((original, i) => ({
              time_ms: times?.[i] ?? null,
              original,
              translation: null,
              words: row.gringoire?.rows?.[i]?.words,
            })),
          )
        : undefined);
    if (!hasSavedTiming(row) && linked) {
      try {
        const song = await fetchSongLyrics(source, id);
        lines = alignSavedValues(song, row.times, row.lines, (i) => row.lines[i] ?? null);
        originals = row.originals?.length
          ? alignSavedValues(song, row.times, row.originals, (i) => song.lines[i]?.original || "")
          : song.lines.map((line) => line.original);
        times = song.lines.map((line) => line.time_ms);
        words = savedWords(originals, times, [...savedLines(row), ...song.lines]);
      } catch {
        // Keep the uploaded lines if the song cannot be fetched.
      }
    }
    const key = translationKey({ source, id });
    writeSavedTranslationByKey(key, {
      lines,
      language: row.language ?? null,
      translator: row.translator?.trim() || creditInLines(row.lines),
      title: row.title ?? null,
      artist: row.artist ?? null,
      source,
      id,
      originals,
      times,
      words,
      duration_secs: row.duration_secs ?? row.gringoire?.duration_secs ?? null,
      album: row.album || row.gringoire?.album || null,
      cover_url: row.cover_url ?? null,
    });
    keys.push(key);
  }
  return keys;
}

export function formatClock(timeMs: number) {
  const clamped = Math.max(0, Math.round(timeMs));
  const minutes = Math.floor(clamped / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const hundredths = Math.floor((clamped % 1000) / 10);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
}

export function songToLrc(song: Song, kind: "original" | "translation") {
  const lines = [
    `[ti:${song.title}]`,
    `[ar:${song.artist}]`,
    song.album ? `[al:${song.album}]` : "",
    kind === "translation" && song.translation_language ? `[la:${song.translation_language}]` : "",
    kind === "translation" && song.translator ? `[by:${song.translator.replace(/[\]\r\n]+/g, " ").trim()}]` : "",
    `[re:Verse]`,
    `[verse:${song.source}.${song.id}]`,
    "",
  ].filter((line, i, all) => line || all[i - 1] !== "");
  for (const line of song.lines) {
    const text = kind === "original" ? line.original : line.translation || "";
    if (line.time_ms == null) lines.push(text);
    else lines.push(`[${formatClock(line.time_ms)}]${text}`);
  }
  return `${lines.join("\n")}\n`;
}

export function parseLrcFile(raw: string) {
  let title = "";
  let artist = "";
  let source = "";
  let id = "";
  let by = "";
  let language: string | null = null;
  const lines: { time_ms: number | null; text: string }[] = [];
  for (const rawLine of raw.replace(/\r\n/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const meta = line.match(LRC_META);
    if (meta) {
      const key = meta[1].toLowerCase();
      const value = meta[2].trim();
      if (key === "ti") title = value;
      if (key === "ar") artist = value;
      if (key === "by" || key === "translator") by = value;
      if (key === "la") language = normalizeLang(value);
      // Files exported before the app was renamed say handline.
      if (key === "verse" || key === "handline") {
        const dot = value.indexOf(".");
        if (dot > 0) {
          source = value.slice(0, dot);
          id = value.slice(dot + 1);
        }
      }
      continue;
    }
    const timed = line.match(LRC_LINE);
    if (timed) {
      const text = stripLrcMetaTags(timed[4]);
      const frac = timed[3] ? Number(timed[3].padEnd(3, "0")) : 0;
      lines.push({
        time_ms: Number(timed[1]) * 60_000 + Number(timed[2]) * 1000 + frac,
        text,
      });
    } else if (!LRC_META_TAG.test(line)) {
      lines.push({ time_ms: null, text: line });
    }
  }
  return { title, artist, source, id, by, language, lines };
}

export function alignImportedLyrics(song: Song, translation: ReturnType<typeof parseLrcFile>) {
  return song.lines.map((line) => matchLrcText(line.time_ms, translation.lines));
}

/** In a translation file the "by" tag names the translator. In an original it names whoever timed the file. */
function lrcExtras(translation: ReturnType<typeof parseLrcFile>) {
  return {
    language: translation.language,
    translator: translation.by || creditInLines(translation.lines.map((line) => line.text)),
  };
}

export type UploadEntry = {
  path: string;
  file: File;
};

type SongUploadGroup = {
  dir: string;
  stem: string;
  original?: UploadEntry;
  translation?: UploadEntry;
  ttml?: UploadEntry;
  title: string;
  artist: string;
  source: string;
  id: string;
};

export function pairLrcFiles(files: File[]) {
  return pairLrcEntries(files.map((file) => ({ path: file.name, file }))).map((pair) => ({
    original: pair.original.file,
    translation: pair.translation.file,
  }));
}

function pairLrcEntries(entries: UploadEntry[]) {
  const originals = new Map<string, UploadEntry>();
  const translations = new Map<string, UploadEntry>();
  for (const entry of entries) {
    const name = fileBase(entry.path).toLowerCase();
    const key = `${fileDir(entry.path).toLowerCase()}::${lrcPairStem(name)}`;
    if (isTranslationLrcName(name)) translations.set(key, entry);
    else if (name.endsWith(".lrc")) originals.set(key, entry);
  }
  const pairs: { original: UploadEntry; translation: UploadEntry }[] = [];
  for (const [key, translation] of translations) {
    const original = originals.get(key);
    if (original) pairs.push({ original, translation });
  }
  return pairs;
}

export function safeFileName(value: string) {
  return value.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "translation";
}

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function expandUploadFiles(files: File[]) {
  const expanded: UploadEntry[] = [];
  for (const file of files) {
    if (file.name.toLowerCase().endsWith(".zip") || file.type === "application/zip") {
      expanded.push(...(await unzipFiles(file)));
    } else {
      expanded.push({ path: file.name, file });
    }
  }
  return expanded;
}

export async function unzipFiles(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(view);
  if (eocd < 0) throw new Error("That zip file could not be read.");
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const files: UploadEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error("That zip file could not be read.");
    }
    const method = view.getUint16(offset + 10, true);
    const flags = view.getUint16(offset + 8, true);
    const compressed = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const nameBytes = bytes.subarray(offset + 46, offset + 46 + nameLen);
    const name = decodeZipName(nameBytes, flags);
    offset += 46 + nameLen + extraLen + commentLen;
    if (!name || name.endsWith("/") || skipZipName(name)) continue;
    if (flags & 0x0001) throw new Error("That zip file is password-protected.");
    if (compressed === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error("That zip file could not be read.");
    }
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error("That zip file could not be read.");
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compressed > bytes.length) throw new Error("That zip file could not be read.");
    const data = bytes.subarray(dataStart, dataStart + compressed);
    const raw = method === 0 ? data : method === 8 ? await inflateRaw(data) : null;
    if (!raw) throw new Error("That zip file uses a compression method Verse cannot read.");
    const base = fileBase(name);
    files.push({
      path: name,
      file: new File([asBlobPart(raw)], base, { type: mimeForName(base) }),
    });
  }
  if (!files.length) throw new Error("That zip file has no lyric files to upload.");
  return files;
}

function findEocd(view: DataView) {
  const min = Math.max(0, view.byteLength - 22 - 65535);
  for (let i = view.byteLength - 22; i >= min; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) return i;
  }
  return -1;
}

function decodeZipName(bytes: Uint8Array, flags: number) {
  const utf8 = Boolean(flags & 0x0800);
  return new TextDecoder(utf8 ? "utf-8" : "utf-8").decode(bytes).replace(/\\/g, "/");
}

function skipZipName(name: string) {
  const base = name.split("/").pop() || name;
  return name.startsWith("__MACOSX/") || base === ".DS_Store" || base.startsWith("._");
}

function mimeForName(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".ttml") || lower.endsWith(".xml")) return "application/xml";
  return "text/plain";
}

async function inflateRaw(data: Uint8Array) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("That zip file could not be unpacked in this browser.");
  }
  const stream = new Blob([asBlobPart(data)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function asBlobPart(bytes: Uint8Array) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function zipStore(files: { name: string; text: string }[]) {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.text);
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(6, 0x0800, true); // file names are UTF-8
    localView.setUint16(8, 0, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    parts.push(local, data);
    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  return new Blob([...parts, ...centrals, end] as BlobPart[], { type: "application/zip" });
}

export async function fetchSongLyrics(source: string, id: string) {
  if (source === "upload") {
    const saved = readSavedTranslation({ source, id });
    const song = saved ? songFromSaved(saved) : null;
    if (!song) throw new Error("lyrics failed");
    return song;
  }
  const params = new URLSearchParams({ source, id });
  const res = await fetch(`/api/lyrics?${params}`);
  if (!res.ok) throw new Error("lyrics failed");
  return res.json() as Promise<Song>;
}

export async function resolveImportedSong(
  meta: { title: string; artist: string; source: string; id: string },
  current: { title: string; artist: string; source: string; id: string } | null,
) {
  if (meta.source && meta.id) {
    try {
      return await fetchSongLyrics(meta.source, meta.id);
    } catch {
      // Keep looking if the saved library id is gone.
    }
  }
  if (
    current &&
    (!meta.title || namesMatch(current.title, meta.title)) &&
    artistsMatch(current.artist, meta.artist)
  ) {
    try {
      return await fetchSongLyrics(current.source, current.id);
    } catch {
      // Fall through to saved songs and search.
    }
  }
  const saved = listSavedTranslations().find(
    (row) => namesMatch(row.title, meta.title) && artistsMatch(row.artist, meta.artist),
  );
  if (saved) {
    try {
      return await fetchSongLyrics(saved.source, saved.id);
    } catch {
      // The uploaded file can still be saved on its own.
    }
  }
  const queries = [[meta.title, meta.artist].filter(Boolean).join(" "), meta.title].filter(
    (query, index, all) => query && all.indexOf(query) === index,
  );
  for (const query of queries) {
    const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
    if (!res.ok) continue;
    const hits = (await res.json()) as TrackHit[];
    const hit = hits.find(
      (row) => namesMatch(row.title, meta.title) && artistsMatch(row.artist, meta.artist),
    );
    if (!hit) continue;
    try {
      return await fetchSongLyrics(hit.source, hit.id);
    } catch {
      // Try the next query, then save the uploaded lyrics.
    }
  }
  return null;
}

export async function importUploadedFiles(
  entries: UploadEntry[],
  current: { title: string; artist: string; source: string; id: string } | null,
) {
  const imported = new Set<string>();
  let failed = 0;
  let lastError: Error | null = null;
  const jsonEntries = entries.filter((entry) => fileBase(entry.path).toLowerCase().endsWith(".json"));
  const lyricEntries = entries.filter((entry) => {
    const name = fileBase(entry.path).toLowerCase();
    return name.endsWith(".lrc") || name.endsWith(".ttml") || name.endsWith(".xml");
  });

  for (const entry of jsonEntries) {
    try {
      const rows = parseArchive(await entry.file.text());
      const keys = await importTranslations(rows);
      for (const key of keys) imported.add(key);
      if (!keys.length) throw new Error("That JSON file did not contain a translation to save.");
    } catch (err) {
      failed += 1;
      lastError = err instanceof Error ? err : new Error("That JSON file could not be read.");
    }
  }

  const groups = lyricEntries.length ? await groupLyricUploads(lyricEntries) : [];
  const songCurrent = groups.length === 1 && !jsonEntries.length ? current : null;
  for (const group of groups) {
    try {
      const song = await importSongGroup(group, songCurrent);
      imported.add(translationKey(song));
    } catch (err) {
      failed += 1;
      lastError = err instanceof Error ? err : new Error("Those files could not be uploaded.");
    }
  }

  if (!imported.size) {
    if (lyricEntries.some((entry) => fileBase(entry.path).toLowerCase().endsWith(".lrc")) && !groups.length) {
      throw new Error("Choose a .lrc file and its .tr.lrc pair together.");
    }
    throw lastError || new Error("Those files did not contain a translation to save.");
  }
  const saved = [...imported].map((key) => readSavedTranslationByKey(key)).filter((row) => row !== null);
  return { saved, failed };
}

async function groupLyricUploads(entries: UploadEntry[]) {
  const groups = new Map<string, SongUploadGroup>();
  const parsedLrc = new Map<UploadEntry, ReturnType<typeof parseLrcFile>>();
  const parsedTtml = new Map<UploadEntry, ReturnType<typeof parseTtml>>();

  for (const entry of entries) {
    const name = fileBase(entry.path).toLowerCase();
    if (name.endsWith(".lrc")) parsedLrc.set(entry, parseLrcFile(await entry.file.text()));
    else {
      try {
        parsedTtml.set(entry, parseTtml(await entry.file.text()));
      } catch {
        // Skip XML that is not a lyric TTML file.
      }
    }
  }

  const lrcEntries = entries.filter((entry) => parsedLrc.has(entry));
  classifyLooseLrcPairs(lrcEntries, parsedLrc);

  for (const entry of lrcEntries) {
    const meta = parsedLrc.get(entry)!;
    const group = ensureSongGroup(groups, entry, meta.title, meta.artist, meta.source, meta.id);
    if (isTranslationLrcName(fileBase(entry.path)) || looseTranslation.has(entry)) group.translation = entry;
    else group.original = entry;
  }

  for (const entry of entries.filter((item) => parsedTtml.has(item))) {
    const meta = parsedTtml.get(entry)!;
    const match =
      findSongGroup(groups, entry, meta.title, meta.artist, "", "") ||
      soleGroupInDir(groups, fileDir(entry.path));
    const group = match || ensureSongGroup(groups, entry, meta.title, meta.artist, "", "");
    group.ttml = entry;
    if (!group.title) group.title = meta.title;
    if (!group.artist) group.artist = meta.artist;
  }

  mergeSongGroups(groups);
  pairLeftoverSongs(groups, parsedLrc);
  return [...groups.values()].filter((group) => group.translation || group.ttml);
}

let looseTranslation = new WeakSet<UploadEntry>();

function classifyLooseLrcPairs(
  entries: UploadEntry[],
  parsed: Map<UploadEntry, ReturnType<typeof parseLrcFile>>,
) {
  looseTranslation = new WeakSet<UploadEntry>();
  const byStem = new Map<string, UploadEntry[]>();
  for (const entry of entries) {
    const key = `${fileDir(entry.path).toLowerCase()}::${lyricStem(entry.path)}`;
    const list = byStem.get(key) || [];
    list.push(entry);
    byStem.set(key, list);
  }
  for (const list of byStem.values()) {
    if (list.some((entry) => isTranslationLrcName(fileBase(entry.path)))) continue;
    const plain = list.filter((entry) => fileBase(entry.path).toLowerCase().endsWith(".lrc"));
    if (plain.length !== 2) continue;
    const ranked = [...plain].sort((a, b) => translationScore(b, parsed) - translationScore(a, parsed));
    if (translationScore(ranked[0], parsed) > translationScore(ranked[1], parsed)) {
      looseTranslation.add(ranked[0]);
    }
  }
}

function translationScore(entry: UploadEntry, parsed: Map<UploadEntry, ReturnType<typeof parseLrcFile>>) {
  const name = fileBase(entry.path).toLowerCase();
  let score = 0;
  if (/\.(en|eng|zh|ja|ko|trans|translation|translated)(?:[-_.]|$)/.test(name)) score += 3;
  if (/(^|[._\s-])(tr|trans|translation|translated)([._\s-]|$)/.test(name)) score += 3;
  const text = (parsed.get(entry)?.lines || []).map((line) => line.text).join(" ");
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  const other = (text.match(/[^\sA-Za-z0-9.,!?'"()\-:;]/g) || []).length;
  if (latin > other * 2) score += 1;
  return score;
}

function ensureSongGroup(
  groups: Map<string, SongUploadGroup>,
  entry: UploadEntry,
  title: string,
  artist: string,
  source: string,
  id: string,
) {
  const existing = findSongGroup(groups, entry, title, artist, source, id);
  if (existing) {
    if (!existing.title) existing.title = title;
    if (!existing.artist) existing.artist = artist;
    if (!existing.source) existing.source = source;
    if (!existing.id) existing.id = id;
    return existing;
  }
  const group: SongUploadGroup = {
    dir: fileDir(entry.path),
    stem: lyricStem(entry.path),
    title,
    artist,
    source,
    id,
  };
  groups.set(groupKey(group), group);
  return group;
}

function findSongGroup(
  groups: Map<string, SongUploadGroup>,
  entry: UploadEntry,
  title: string,
  artist: string,
  source: string,
  id: string,
) {
  const stemKey = `${fileDir(entry.path).toLowerCase()}::${lyricStem(entry.path)}`;
  for (const group of groups.values()) {
    if (`${group.dir.toLowerCase()}::${group.stem}` === stemKey) return group;
    if (source && id && group.source === source && group.id === id) return group;
    if (title && group.title && sameText(group.title, title) && (!artist || !group.artist || sameText(group.artist, artist))) {
      return group;
    }
  }
  return null;
}

function soleGroupInDir(groups: Map<string, SongUploadGroup>, dir: string) {
  const matches = [...groups.values()].filter((group) => group.dir === dir);
  return matches.length === 1 ? matches[0] : null;
}

function mergeSongGroups(groups: Map<string, SongUploadGroup>) {
  const list = [...groups.values()];
  groups.clear();
  for (const group of list) {
    const match = [...groups.values()].find((other) => sameSongGroup(other, group));
    if (!match) {
      groups.set(groupKey(group), group);
      continue;
    }
    match.original = match.original || group.original;
    match.translation = match.translation || group.translation;
    match.ttml = match.ttml || group.ttml;
    match.title = match.title || group.title;
    match.artist = match.artist || group.artist;
    match.source = match.source || group.source;
    match.id = match.id || group.id;
  }
}

function pairLeftoverSongs(
  groups: Map<string, SongUploadGroup>,
  parsed: Map<UploadEntry, ReturnType<typeof parseLrcFile>>,
) {
  const leftovers = [...groups.values()].filter((group) => Boolean(group.original) !== Boolean(group.translation) && !group.ttml);
  const used = new Set<SongUploadGroup>();
  for (const group of leftovers) {
    if (used.has(group) || group.translation || !group.original) continue;
    const meta = parsed.get(group.original);
    const partner = leftovers.find((other) => {
      if (other === group || used.has(other) || !other.translation || other.original) return false;
      if (group.dir !== other.dir && group.dir && other.dir) return false;
      const otherMeta = parsed.get(other.translation!);
      if (meta?.title && otherMeta?.title) {
        return sameText(meta.title, otherMeta.title) && (!meta.artist || !otherMeta.artist || sameText(meta.artist, otherMeta.artist));
      }
      return leftovers.filter((item) => item.dir === group.dir && item.original && !item.translation).length === 1
        && leftovers.filter((item) => item.dir === group.dir && item.translation && !item.original).length === 1;
    });
    if (!partner) continue;
    group.translation = partner.translation;
    group.title = group.title || partner.title;
    group.artist = group.artist || partner.artist;
    group.source = group.source || partner.source;
    group.id = group.id || partner.id;
    used.add(partner);
    groups.delete(groupKey(partner));
  }
}

function sameSongGroup(a: SongUploadGroup, b: SongUploadGroup) {
  if (a.source && a.id && b.source && b.id) return a.source === b.source && a.id === b.id;
  if (a.title && b.title && sameText(a.title, b.title) && (!a.artist || !b.artist || sameText(a.artist, b.artist))) return true;
  return a.dir === b.dir && a.stem === b.stem;
}

function groupKey(group: SongUploadGroup) {
  if (group.source && group.id) return `id:${group.source}:${group.id}`;
  if (group.title) return `title:${group.title.toLowerCase()}::${group.artist.toLowerCase()}`;
  return `path:${group.dir.toLowerCase()}::${group.stem}`;
}

async function importSongGroup(
  group: SongUploadGroup,
  current: { title: string; artist: string; source: string; id: string } | null,
) {
  const fallbackTitle = group.title || titleFromStem(group.stem);
  if (group.original && group.translation) {
    const song = await importLrcPair(group.original.file, group.translation.file, current, fallbackTitle);
    if (group.ttml) await applyTtmlExtras(song, group.ttml.file);
    return song;
  }
  if (group.ttml) return importTtmlFile(group.ttml.file, current, fallbackTitle);
  if (group.translation) return importLrcTranslation(group.translation.file, current, fallbackTitle);
  throw new Error("Choose a .lrc file and its .tr.lrc pair together.");
}

/** The LRC files have the text. A TTML file beside them adds word times, the language and the translator. */
async function applyTtmlExtras(song: Song, file: File) {
  const parsed = parseTtml(await file.text());
  const key = translationKey(song);
  const saved = readSavedTranslationByKey(key);
  if (!saved) return;
  writeSavedTranslationByKey(key, {
    ...saved,
    language: parsed.language || saved.language,
    translator: saved.translator || parsed.translator,
    words:
      saved.originals && saved.times
        ? savedWords(saved.originals, saved.times, [...parsed.lines, ...savedLines(saved)])
        : saved.words,
  });
}

async function importLrcTranslation(
  translationFile: File,
  current: { title: string; artist: string; source: string; id: string } | null,
  fallbackTitle = "",
) {
  const translation = parseLrcFile(await translationFile.text());
  const meta = {
    title: translation.title || fallbackTitle,
    artist: translation.artist,
    source: translation.source,
    id: translation.id,
  };
  const matched = await resolveImportedSong(meta, current);
  if (matched) {
    const lines = alignImportedLyrics(matched, translation);
    if (lines.some(Boolean)) {
      writeImportedSong(matched, lines, matched.lines.map((line) => line.original), lrcExtras(translation));
      return matched;
    }
  }
  const uploaded = songFromLrcLines(meta, translation.lines, translation.lines);
  if (!uploaded) throw new Error("That lyric file does not name a song.");
  writeImportedSong(
    uploaded,
    uploaded.lines.map((line) => line.translation),
    uploaded.lines.map((line) => line.original),
    lrcExtras(translation),
  );
  return uploaded;
}

function fileBase(path: string) {
  return path.replace(/\\/g, "/").split("/").pop() || path;
}

function fileDir(path: string) {
  const normalized = path.replace(/\\/g, "/");
  const cut = normalized.lastIndexOf("/");
  return cut >= 0 ? normalized.slice(0, cut) : "";
}

function isTranslationLrcName(name: string) {
  const lower = name.toLowerCase();
  return /\.(tr|trans|translation|translated|tlyric|tl)\.lrc$/.test(lower);
}

function lrcPairStem(name: string) {
  return name
    .toLowerCase()
    .replace(/\.(tr|trans|translation|translated|tlyric|tl)\.lrc$/, "")
    .replace(/\.lrc$/, "");
}

function lyricStem(path: string) {
  return lrcPairStem(fileBase(path))
    .replace(/\.(ttml|xml|json)$/i, "")
    .replace(/\.[a-z]{2}(?:-[a-z0-9]+)?$/i, "");
}

export async function importLrcPair(
  originalFile: File,
  translationFile: File,
  current: { title: string; artist: string; source: string; id: string } | null,
  fallbackTitle = "",
) {
  const original = parseLrcFile(await originalFile.text());
  const translation = parseLrcFile(await translationFile.text());
  const meta = {
    title: translation.title || original.title || fallbackTitle,
    artist: translation.artist || original.artist,
    source: translation.source || original.source,
    id: translation.id || original.id,
  };
  const matched = await resolveImportedSong(meta, current);
  const own = songFromLrcLines(meta, original.lines.length ? original.lines : translation.lines, translation.lines);
  const extras = lrcExtras(translation);
  if (matched && !own?.synced) {
    const lines = alignImportedLyrics(matched, translation);
    if (lines.some(Boolean)) {
      writeImportedSong(matched, lines, alignImportedOriginals(matched, original), extras);
      return matched;
    }
  }
  if (!own) throw new Error("That lyric file does not name a song.");
  const song = matched ? linkedTo(own, matched) : own;
  writeImportedSong(
    song,
    song.lines.map((line) => line.translation),
    song.lines.map((line) => line.original),
    { ...extras, timed: matched?.lines },
  );
  return song;
}

/** The uploaded lines and times, filed under the library song they belong to. */
function linkedTo(own: Song, matched: Song): Song {
  return {
    ...own,
    id: matched.id,
    source: matched.source,
    title: matched.title || own.title,
    artist: matched.artist || own.artist,
    album: matched.album,
    duration_secs: matched.duration_secs,
    cover_url: matched.cover_url,
  };
}

function alignImportedOriginals(song: Song, original: ReturnType<typeof parseLrcFile>) {
  return song.lines.map((line) => matchLrcText(line.time_ms, original.lines) || line.original);
}

function matchLrcText(timeMs: number | null, lines: { time_ms: number | null; text: string }[]) {
  if (timeMs == null) return null;
  let best: string | null = null;
  let bestDelta = Infinity;
  for (const line of lines) {
    if (line.time_ms == null || !line.text) continue;
    const delta = Math.abs(line.time_ms - timeMs);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = line.text;
    }
  }
  return best && bestDelta <= 80 ? best : null;
}

function stripLrcMetaTags(value: string) {
  return value
    .replace(/\[[A-Za-z][A-Za-z0-9_-]*:[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseTtml(raw: string) {
  const doc = new DOMParser().parseFromString(raw, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("That TTML file could not be read.");
  const title =
    metaValue(doc, "musicName") ||
    metaValue(doc, "title") ||
    doc.querySelector("title")?.textContent?.trim() ||
    "";
  const artist = metaValue(doc, "artists") || metaValue(doc, "artist") || "";
  const translationSpan = Array.from(doc.querySelectorAll("span")).find((span) => ttmRole(span) === "x-translation");
  const language = normalizeLang(translationSpan?.getAttribute("xml:lang") || doc.documentElement.getAttribute("xml:lang"));
  const translator =
    ttmlTranslator(doc, translationSpan?.getAttribute("xml:lang") || "") ||
    creditInLines(
      Array.from(doc.querySelectorAll("span"))
        .filter((span) => ttmRole(span) === "x-translation")
        .map((span) => span.textContent),
    );
  const lines: LyricLine[] = [];
  for (const node of Array.from(doc.querySelectorAll("p"))) {
    const time_ms = parseTtmlClock(node.getAttribute("begin"));
    let translation: string | null = null;
    const words: string[] = [];
    const timed: LyricWord[] = [];
    for (const span of Array.from(node.querySelectorAll("span"))) {
      const role = ttmRole(span);
      let text = (span.textContent || "").replace(/\s+/g, " ");
      if (role === "x-translation") {
        if (!translation && text.trim()) translation = text.trim();
        continue;
      }
      if (role === "x-roman") continue;
      if (!text) continue;
      const after = span.nextSibling;
      if (after?.nodeType === Node.TEXT_NODE && /^\s/.test(after.textContent || "")) text += " ";
      words.push(text);
      const begin = parseTtmlClock(span.getAttribute("begin"));
      const end = parseTtmlClock(span.getAttribute("end"));
      if (begin != null && end != null) timed.push({ time_ms: begin, duration_ms: Math.max(0, end - begin), text });
    }
    const original = (words.length ? words.join("") : ttmlOriginalText(node)).replace(/\s+/g, " ").trim();
    if (!original) continue;
    lines.push({ time_ms, original, translation, words: timed });
  }
  if (!lines.length) throw new Error("That TTML file has no lyric lines.");
  return { title, artist, language, translator, lines };
}

export async function importTtmlFile(
  file: File,
  current: { title: string; artist: string; source: string; id: string } | null,
  fallbackTitle = "",
) {
  const parsed = parseTtml(await file.text());
  if (!parsed.lines.some((line) => line.translation)) {
    throw new Error("That TTML file has no translation lines.");
  }
  const meta = { title: parsed.title || fallbackTitle, artist: parsed.artist, source: "", id: "" };
  const matched = await resolveImportedSong(meta, current);
  const own = songFromTtml(meta, parsed);
  const extras = { language: parsed.language, translator: parsed.translator, timed: [...parsed.lines, ...(matched?.lines || [])] };
  if (matched && !own?.synced) {
    const translations = matched.lines.map((line, i) => matchTtmlLine(line.time_ms, parsed.lines, i)?.translation || null);
    if (translations.some(Boolean)) {
      const originals = matched.lines.map((line, i) => matchTtmlLine(line.time_ms, parsed.lines, i)?.original || line.original);
      writeImportedSong(matched, translations, originals, extras);
      return matched;
    }
  }
  if (!own) throw new Error("That lyric file does not name a song.");
  const song = matched ? linkedTo(own, matched) : own;
  writeImportedSong(
    song,
    song.lines.map((line) => line.translation),
    song.lines.map((line) => line.original),
    extras,
  );
  return song;
}

/** The translator named in the file, for the language that is imported when there are several. */
function ttmlTranslator(doc: Document, lang: string) {
  const exact = metaValue(doc, `translator:${lang}`) || metaValue(doc, "translator") || metaValue(doc, "translators");
  if (exact) return exact;
  const keyed = Array.from(doc.querySelectorAll("[key]")).flatMap((node) => {
    const key = (node.getAttribute("key") || "").toLowerCase();
    const name = node.getAttribute("value")?.trim() || node.textContent?.trim();
    return key.startsWith("translator:") && name ? [{ lang: normalizeLang(key.slice(11)), name }] : [];
  });
  const same = keyed.find((row) => row.lang === normalizeLang(lang));
  return same?.name || (!lang && keyed.length === 1 ? keyed[0].name : null);
}

function writeImportedSong(
  song: Song,
  lines: (string | null)[],
  originals: string[],
  extras: { language?: string | null; translator?: string | null; timed?: LyricLine[] } = {},
) {
  const times = song.lines.map((line) => line.time_ms);
  writeSavedTranslationByKey(translationKey(song), {
    lines: song.lines.map((_, i) => lines[i] ?? null),
    language: extras.language ?? null,
    translator: extras.translator?.trim() || null,
    title: song.title,
    artist: song.artist,
    source: song.source,
    id: song.id,
    originals,
    times,
    words: savedWords(originals, times, [...(extras.timed || []), ...song.lines]),
    duration_secs: song.duration_secs,
    album: song.album || null,
    cover_url: song.cover_url,
  });
}

/** Says what an upload brought in: how many songs, whether they have word times, and who translated them. */
export function uploadNote({ saved, failed }: { saved: SavedTranslation[]; failed: number }) {
  const parts: string[] = [];
  if (saved.length === 1) {
    const [only] = saved;
    parts.push(`Uploaded ${only.title?.trim() || "1 translation"}`, timingName(savedTiming(only).kind));
    if (only.translator) parts.push(`Translated by ${only.translator}`);
  } else {
    const words = saved.filter((row) => savedTiming(row).kind === "word").length;
    const credited = saved.filter((row) => row.translator).length;
    const some = (count: number) => (count === saved.length ? "all" : count ? String(count) : "none");
    parts.push(`Uploaded ${saved.length} translations`, `Word timing: ${some(words)}`, `Translator credit: ${some(credited)}`);
  }
  if (failed) parts.push("Some songs could not be imported");
  return `${parts.join(". ")}.`;
}

function songFromLrcLines(
  meta: { title: string; artist: string },
  originalLines: { time_ms: number | null; text: string }[],
  translationLines: { time_ms: number | null; text: string }[],
): Song | null {
  if (!originalLines.length) return null;
  const title = meta.title.trim() || "Uploaded song";
  const artist = meta.artist.trim();
  const timed = originalLines.some((line) => line.time_ms != null) && translationLines.some((line) => line.time_ms != null);
  const lines = originalLines.map((line, index) => ({
    time_ms: line.time_ms,
    original: line.text,
    translation: timed ? matchLrcText(line.time_ms, translationLines) : translationLines[index]?.text || null,
  }));
  return uploadedSong(title, artist, lines);
}

function songFromTtml(
  meta: { title: string; artist: string },
  parsed: ReturnType<typeof parseTtml>,
): Song | null {
  if (!parsed.lines.length) return null;
  return uploadedSong(
    meta.title.trim() || parsed.title.trim() || "Uploaded song",
    meta.artist.trim() || parsed.artist.trim(),
    parsed.lines.map((line) => ({
      time_ms: line.time_ms,
      original: line.original,
      translation: line.translation,
    })),
  );
}

function uploadedSong(
  title: string,
  artist: string,
  lines: { time_ms: number | null; original: string; translation: string | null }[],
): Song {
  const has = lines.some((line) => Boolean(line.translation));
  return {
    id: uploadSongId(title, artist),
    source: "upload",
    title,
    artist,
    album: "",
    duration_secs: null,
    cover_url: null,
    preview_url: null,
    translator: has ? "Your translation" : null,
    translation_language: null,
    translation_kind: has ? "human" : "none",
    synced: lines.some((line) => line.time_ms != null),
    word_synced: false,
    lines,
    sample: false,
  };
}

function uploadSongId(title: string, artist: string) {
  const text = `${title}\n${artist}`.trim().toLowerCase();
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return `u${(hash >>> 0).toString(16)}`;
}

function titleFromStem(stem: string) {
  return stem.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}

function matchTtmlLine(
  timeMs: number | null,
  lines: { time_ms: number | null; original: string; translation: string | null }[],
  index: number,
) {
  if (timeMs != null) {
    let best: (typeof lines)[number] | null = null;
    let bestDelta = Infinity;
    for (const line of lines) {
      if (line.time_ms == null) continue;
      const delta = Math.abs(line.time_ms - timeMs);
      if (delta < bestDelta) {
        bestDelta = delta;
        best = line;
      }
    }
    if (best && bestDelta <= 80) return best;
  }
  return lines[index] || null;
}

function ttmRole(span: Element) {
  return (
    span.getAttribute("ttm:role") ||
    span.getAttributeNS("http://www.w3.org/ns/ttml#metadata", "role") ||
    span.getAttribute("role") ||
    ""
  );
}

function ttmlOriginalText(node: Element) {
  const clone = node.cloneNode(true) as Element;
  for (const span of Array.from(clone.querySelectorAll("span"))) {
    const role = ttmRole(span);
    if (role === "x-translation" || role === "x-roman") span.remove();
  }
  return clone.textContent || "";
}

function metaValue(doc: Document, key: string) {
  for (const node of Array.from(doc.querySelectorAll("*"))) {
    if ((node.getAttribute("key") || "").toLowerCase() === key.toLowerCase()) {
      return node.getAttribute("value")?.trim() || node.textContent?.trim() || "";
    }
  }
  return "";
}

export function parseTtmlClock(value: string | null) {
  if (!value) return null;
  const raw = value.trim();
  if (!raw) return null;
  const offset = raw.match(/^(-?\d+(?:\.\d+)?)(h|min|m|s|ms)$/i);
  if (offset) {
    const amount = Number(offset[1]);
    if (!Number.isFinite(amount)) return null;
    const unit = offset[2].toLowerCase();
    if (unit === "h") return Math.round(amount * 3600 * 1000);
    if (unit === "min" || unit === "m") return Math.round(amount * 60 * 1000);
    if (unit === "ms") return Math.round(amount);
    return Math.round(amount * 1000);
  }
  const parts = raw.split(":");
  let seconds = 0;
  if (parts.length === 1) seconds = Number(parts[0]);
  else if (parts.length === 2) seconds = Number(parts[0]) * 60 + Number(parts[1]);
  else if (parts.length === 3) seconds = Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  else return null;
  return Number.isFinite(seconds) ? Math.round(seconds * 1000) : null;
}

function normalizeLang(value: string | null | undefined) {
  if (!value) return null;
  const code = value.trim().toLowerCase();
  if (code.startsWith("en")) return "en";
  if (code.startsWith("zh")) return "zh";
  if (code.startsWith("ja")) return "ja";
  if (code.startsWith("ko")) return "ko";
  return code || null;
}

function sameText(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function namesMatch(a: string, b: string) {
  const left = normalizeSongName(a);
  const right = normalizeSongName(b);
  if (!left || !right) return false;
  return left === right;
}

function artistsMatch(a: string, b: string) {
  const left = normalizeSongName(a);
  const right = normalizeSongName(b);
  if (!left || !right) return true;
  return left === right || left.includes(right) || right.includes(left);
}

function normalizeSongName(value: string) {
  return value
    .toLowerCase()
    .replace(/[/,&·•'"“”‘’()[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function selectedSummaries(keys: string[]): SavedTranslationSummary[] {
  const wanted = new Set(keys);
  return listSavedTranslations().filter((row) => wanted.has(row.key));
}

function isSavedTranslation(value: unknown): value is SavedTranslation {
  if (!value || typeof value !== "object") return false;
  const row = value as SavedTranslation;
  return Array.isArray(row.lines);
}

function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
