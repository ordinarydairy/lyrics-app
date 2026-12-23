import { isInstrumentalLyric } from "./instrumental";
import type { LyricLine, Song } from "./types";

const STORE_PREFIX = "handline.translation.";
const OVERRIDE_PREFIX = "handline.savedOverride.";
const LRC_LINE = /^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]\s*(.*)$/;
const LRC_META = /^\[(ti|ar|al|by|offset|re|ve|length):/i;
const CREDIT_LINE =
  /^(?:作词|作曲|编曲|制作人?|监制|混音|录音|出品|翻译|譯者|訳詞|lyrics?|composed(?: by)?|arranged(?: by)?|translated by|translation by|translator|written by|produced by)\b/i;
const COPYRIGHT_LINE = /著作权|著作權|copyright|all rights reserved|lyrics provided/i;
const SECTION_LINE = /^\[?(?:verse|chorus|bridge|intro|outro|hook|refrain|pre-?chorus|间奏|間奏|副歌)(?:\s*\d+)?\]?$/i;
const NOTE_LINE = /^(?:※|\*|注[:：]|note[:：]|tl[:：]|translation[:：])/i;
const LRC_META_LINE = /^\[[A-Za-z][A-Za-z0-9_-]*:[^\]]*\]$/;

function cleanSavedLyric(value: string | null | undefined) {
  if (!value) return value ?? null;
  return LRC_META_LINE.test(value.trim()) ? null : value;
}

export type SavedTranslation = {
  lines: (string | null)[];
  language: string | null;
  translator?: string | null;
  title?: string | null;
  artist?: string | null;
  source?: string | null;
  id?: string | null;
  track_id?: string | null;
  originals?: string[];
  times?: (number | null)[];
  words?: SavedWords;
  duration_secs?: number | null;
  album?: string | null;
  cover_url?: string | null;
};

/** Word times for each line, as [start, length, text], or null for a line without them. */
export type SavedWords = ([number, number, string][] | null)[];

export type SavedTranslationSummary = {
  key: string;
  source: string;
  id: string;
  title: string;
  artist: string;
  language: string | null;
  lineCount: number;
  timing: SavedTiming["kind"];
};

/** How closely a saved song can be followed. `sung` leaves out blank and instrumental lines. */
export type SavedTiming = { kind: "word" | "line" | "none"; timed: number; sung: number };

export type MatchContext = {
  title?: string | null;
  artist?: string | null;
};

export function translationKey(song: { source: string; id: string }) {
  return `${STORE_PREFIX}${song.source}.${song.id}`;
}

export function readSavedTranslation(song: { source: string; id: string }): SavedTranslation | null {
  return readSavedTranslationByKey(translationKey(song));
}

export function findSavedTranslationForSong(song: {
  source?: string | null;
  id?: string | null;
  title?: string | null;
  artist?: string | null;
  track_id?: string | null;
}): SavedTranslation | null {
  if (song.track_id) {
    if (usesLibrary(song.track_id)) return null;
    const override = readSavedOverride(song.track_id);
    if (override) return override;
  }
  if (song.source && song.id) {
    const exact = readSavedTranslation({ source: song.source, id: song.id });
    if (exact?.lines.some(Boolean)) return exact;
  }
  const rows = listSavedRecords();
  if (song.track_id) {
    const byTrack = rows.find((row) => row.track_id && row.track_id === song.track_id);
    if (byTrack) return byTrack;
  }
  const title = normalizeSongText(song.title);
  if (!title) return null;
  const artist = normalizeSongText(song.artist);
  const matches = rows.filter((row) => {
    if (normalizeSongText(row.title) !== title) return false;
    const savedArtist = normalizeSongText(row.artist);
    if (!artist || !savedArtist) return true;
    return savedArtist === artist || savedArtist.includes(artist) || artist.includes(savedArtist);
  });
  if (!matches.length) return null;
  if (song.source) {
    const sameSource = matches.find((row) => row.source === song.source);
    if (sameSource) return sameSource;
  }
  return matches[0];
}

export function readSavedTranslationByKey(key: string): SavedTranslation | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedTranslation;
    if (!parsed || !Array.isArray(parsed.lines)) return null;
    return {
      ...parsed,
      lines: parsed.lines.map((line) => cleanSavedLyric(line)),
      originals: parsed.originals?.map((line) => cleanSavedLyric(line) || ""),
    };
  } catch {
    return null;
  }
}

/** Compares lyrics by their letters, so spacing and capitals do not matter. */
function lyricKey(text: string) {
  return text.toLowerCase().replace(/\s+/g, "");
}

/** Word times from `from` for lines with the same text at about the same time. Undefined when there are none. */
export function savedWords(originals: string[], times: (number | null)[], from: LyricLine[]): SavedWords | undefined {
  const timed = from
    .filter((line) => line.time_ms != null && line.words?.length)
    .map((line) => ({ at: line.time_ms as number, key: lyricKey(line.original), words: line.words || [] }))
    .filter((line) => lyricKey(line.words.map((word) => word.text).join("")) === line.key);
  const words: SavedWords = originals.map((original, i) => {
    const at = times[i];
    const key = lyricKey(original);
    if (at == null || !key) return null;
    let best: (typeof timed)[number] | null = null;
    for (const line of timed) {
      if (line.key !== key || Math.abs(line.at - at) > 1500) continue;
      if (!best || Math.abs(line.at - at) < Math.abs(best.at - at)) best = line;
    }
    if (!best) return null;
    // The words move with their line, so they start when the saved line does.
    const shift = at - best.at;
    return best.words.map((word) => [Math.max(0, word.time_ms + shift), word.duration_ms, word.text]);
  });
  return words.some(Boolean) ? words : undefined;
}

export function savedTiming(saved: SavedTranslation): SavedTiming {
  const sung = (saved.originals || []).filter((text) => text.trim() && !isInstrumentalLyric(text)).length;
  const timed = (saved.words || []).filter((words) => words?.length).length;
  const kind = timed ? "word" : saved.times?.some((time) => time != null) ? "line" : "none";
  return { kind, timed, sung };
}

/** The English name of a language code, or the code itself when it has none. */
export function languageName(code: string) {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) || code;
  } catch {
    return code;
  }
}

export function timingName(kind: SavedTiming["kind"]) {
  return kind === "word" ? "Word timing" : kind === "line" ? "Line timing" : "No timing";
}

export function savedLines(saved: SavedTranslation): LyricLine[] {
  return saved.lines.map((translation, i) => ({
    time_ms: saved.times?.[i] ?? null,
    original: saved.originals?.[i] || "",
    translation: translation ?? null,
    words: saved.words?.[i]?.map(([time_ms, duration_ms, text]) => ({ time_ms, duration_ms, text })),
  }));
}

/** Keeps what a loaded song knows about timing with the saved one, so it can be followed later without a connection. */
export function rememberSavedTiming(key: string, song: Song) {
  const saved = readSavedTranslationByKey(key);
  if (!saved) return;
  const same = song.lines.length === saved.lines.length && key === translationKey(song);
  const originals = saved.originals?.some(Boolean) ? saved.originals : same ? song.lines.map((line) => line.original) : undefined;
  const times = saved.times?.length ? saved.times : same ? song.lines.map((line) => line.time_ms) : undefined;
  const count = (words?: SavedWords) => words?.filter(Boolean).length || 0;
  const found = originals && times ? savedWords(originals, times, song.lines) : undefined;
  const next: SavedTranslation = {
    ...saved,
    originals,
    times,
    words: count(found) > count(saved.words) ? found : saved.words,
    duration_secs: saved.duration_secs ?? song.duration_secs,
    album: saved.album || song.album || null,
    cover_url: saved.cover_url || song.cover_url,
  };
  if (JSON.stringify(next) !== JSON.stringify(saved)) writeSavedTranslationByKey(key, next);
}

export function rememberSavedMeta(key: string, title: string, artist: string, source: string, id: string) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "") as SavedTranslation;
    if (!parsed || !Array.isArray(parsed.lines)) return;
    parsed.title = title;
    parsed.artist = artist;
    parsed.source = source;
    parsed.id = id;
    localStorage.setItem(key, JSON.stringify(parsed));
  } catch {
    return;
  }
}

/** Saves the song's translation and returns the key it is stored under. */
export function writeSavedTranslation(song: Song, language: string | null, trackId?: string | null) {
  const inUse = song.saved_key ? withKeyIds(song.saved_key, readSavedTranslationByKey(song.saved_key)) : null;
  const prev = inUse;
  let source = prev?.source || song.source;
  let id = prev?.id || song.id;
  if (!prev && readSavedTranslation(song)?.lines.some(Boolean)) {
    // Library lyrics are on screen while a saved version exists. Keep that one, and save this beside it.
    source = "upload";
    const base = `${song.source}-${song.id}`;
    id = base;
    for (let n = 2; readSavedTranslation({ source, id }); n += 1) id = `${base}-${n}`;
  }
  const payload: SavedTranslation = {
    lines: song.lines.map((line) => line.translation),
    language: prev?.language || language,
    translator: prev?.translator ?? null,
    title: song.title,
    artist: song.artist,
    source,
    id,
    track_id: trackId || prev?.track_id || null,
    originals: song.lines.map((line) => line.original),
    times: song.lines.map((line) => line.time_ms),
    words: savedWords(
      song.lines.map((line) => line.original),
      song.lines.map((line) => line.time_ms),
      [...song.lines, ...(prev ? savedLines(prev) : [])],
    ),
    duration_secs: song.duration_secs ?? prev?.duration_secs ?? null,
    album: song.album || prev?.album || null,
    cover_url: song.cover_url || prev?.cover_url || null,
  };
  const key = translationKey({ source, id });
  writeSavedTranslationByKey(key, payload);
  return key;
}

export function rememberSavedTrack(saved: SavedTranslation, trackId: string | null | undefined) {
  if (!saved.source || !saved.id || !trackId || saved.track_id === trackId) return;
  writeSavedTranslationByKey(translationKey({ source: saved.source, id: saved.id }), {
    ...saved,
    track_id: trackId,
  });
}

export function writeSavedTranslationByKey(key: string, saved: SavedTranslation) {
  try {
    localStorage.setItem(key, JSON.stringify(saved));
  } catch (err) {
    // Word times take the most room. When storage is full, the translation matters more.
    if (!saved.words) throw err;
    localStorage.setItem(key, JSON.stringify({ ...saved, words: undefined }));
  }
}

export function deleteSavedTranslationByKey(key: string) {
  localStorage.removeItem(key);
  clearSavedOverridesForKey(key);
}

export function writeSavedOverride(trackId: string, key: string) {
  if (!trackId || !key) return;
  localStorage.setItem(`${OVERRIDE_PREFIX}${trackId}`, key);
}

/**
 * Remembers what is saved for a song before it is edited. The function it returns puts that back,
 * and removes the save the edit made, if it made one.
 */
export function savedCheckpoint(key: string | null | undefined, trackId: string | null) {
  const row = key ? localStorage.getItem(key) : null;
  const override = `${OVERRIDE_PREFIX}${trackId}`;
  const choice = trackId ? localStorage.getItem(override) : null;
  return (made: string | null | undefined) => {
    if (made && made !== key) deleteSavedTranslationByKey(made);
    if (key && row) localStorage.setItem(key, row);
    if (!trackId) return;
    if (choice) localStorage.setItem(override, choice);
    else localStorage.removeItem(override);
  };
}

const LIBRARY = "library";

/** Shows library lyrics for this track, although saved ones exist. */
export function chooseLibrary(trackId: string) {
  localStorage.setItem(`${OVERRIDE_PREFIX}${trackId}`, LIBRARY);
}

export function usesLibrary(trackId: string) {
  return localStorage.getItem(`${OVERRIDE_PREFIX}${trackId}`) === LIBRARY;
}

export function clearSavedOverride(trackId: string | null | undefined) {
  if (!trackId) return;
  localStorage.removeItem(`${OVERRIDE_PREFIX}${trackId}`);
}

export function readSavedOverride(trackId: string): SavedTranslation | null {
  const key = localStorage.getItem(`${OVERRIDE_PREFIX}${trackId}`);
  if (!key) return null;
  const saved = readSavedTranslationByKey(key);
  if (!saved?.lines.some(Boolean)) {
    localStorage.removeItem(`${OVERRIDE_PREFIX}${trackId}`);
    return null;
  }
  return withKeyIds(key, saved);
}

/** Older saves have no source and id of their own, but their key does. */
function withKeyIds(key: string, saved: SavedTranslation | null): SavedTranslation | null {
  if (!saved) return null;
  const rest = key.startsWith(STORE_PREFIX) ? key.slice(STORE_PREFIX.length) : "";
  const dot = rest.indexOf(".");
  return {
    ...saved,
    source: saved.source || (dot >= 0 ? rest.slice(0, dot) : rest),
    id: saved.id || (dot >= 0 ? rest.slice(dot + 1) : ""),
  };
}

function clearSavedOverridesForKey(key: string) {
  const doomed: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const item = localStorage.key(i);
    if (!item || !item.startsWith(OVERRIDE_PREFIX)) continue;
    if (localStorage.getItem(item) === key) doomed.push(item);
  }
  for (const item of doomed) localStorage.removeItem(item);
}

export function songFromSaved(
  saved: SavedTranslation,
  now?: {
    title?: string | null;
    artist?: string | null;
    album?: string | null;
    duration_secs?: number | null;
    cover_url?: string | null;
  } | null,
): Song | null {
  if (!saved.source || !saved.id) return null;
  const count = Math.max(saved.originals?.length || 0, saved.lines.length, saved.times?.length || 0);
  if (!count) return null;
  const lines: LyricLine[] = [];
  for (let i = 0; i < count; i += 1) {
    const original = saved.originals?.[i] || "";
    const translation = saved.lines[i] ?? null;
    if (!original && !translation && saved.times?.[i] == null) continue;
    lines.push({
      time_ms: saved.times?.[i] ?? null,
      original,
      translation,
      words: saved.words?.[i]?.map(([time_ms, duration_ms, text]) => ({ time_ms, duration_ms, text })),
    });
  }
  if (!lines.length) return null;
  const has = lines.some((line) => Boolean(line.translation));
  return {
    id: saved.id,
    source: saved.source,
    title: now?.title || saved.title || "Saved translation",
    artist: now?.artist || saved.artist || "",
    album: now?.album || saved.album || "",
    duration_secs: now?.duration_secs ?? saved.duration_secs ?? null,
    cover_url: now?.cover_url ?? saved.cover_url ?? null,
    preview_url: null,
    translator: has ? saved.translator?.trim() || "Your translation" : null,
    translation_language: has ? saved.language : null,
    translation_kind: has ? "human" : "none",
    synced: lines.some((line) => line.time_ms != null),
    word_synced: lines.some((line) => line.words?.length),
    lines,
    sample: saved.source === "sample",
    saved_key: translationKey({ source: saved.source, id: saved.id }),
  };
}

export function listSavedTranslations(): SavedTranslationSummary[] {
  return listSavedRecords()
    .map((parsed) => ({
      key: translationKey({ source: parsed.source || "", id: parsed.id || "" }),
      source: parsed.source || "",
      id: parsed.id || "",
      title: parsed.title?.trim() || "Saved translation",
      artist: parsed.artist?.trim() || "",
      language: parsed.language,
      lineCount: parsed.lines.filter(Boolean).length,
      timing: savedTiming(parsed).kind,
    }))
    .filter((row) => row.lineCount && row.source && row.id)
    .sort((a, b) => a.title.localeCompare(b.title) || a.artist.localeCompare(b.artist));
}

function listSavedRecords(): SavedTranslation[] {
  const rows: SavedTranslation[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith(STORE_PREFIX)) continue;
    const parsed = readSavedTranslationByKey(key);
    if (!parsed || !parsed.lines.some(Boolean)) continue;
    const rest = key.slice(STORE_PREFIX.length);
    const dot = rest.indexOf(".");
    rows.push({
      ...parsed,
      source: parsed.source || (dot >= 0 ? rest.slice(0, dot) : rest),
      id: parsed.id || (dot >= 0 ? rest.slice(dot + 1) : ""),
    });
  }
  return rows;
}

function normalizeSongText(value: string | null | undefined) {
  return (value || "")
    .toLowerCase()
    .replace(/[/,&·•]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const GEMINI_KEY = "handline.gemini";

export function readGeminiKey() {
  return localStorage.getItem(GEMINI_KEY) || "";
}

export function writeGeminiKey(value: string) {
  const next = value.trim();
  if (next) localStorage.setItem(GEMINI_KEY, next);
  else localStorage.removeItem(GEMINI_KEY);
}

export function timesClose(a: number | null | undefined, b: number | null | undefined, windowMs = 80) {
  if (a == null || b == null) return false;
  return Math.abs(a - b) <= windowMs;
}

export function alignSavedValues<T>(
  song: Song,
  times: (number | null)[] | undefined,
  values: T[],
  fallback: (index: number) => T,
) {
  if (times?.length) {
    const used = new Set<number>();
    return song.lines.map((line, i) => {
      if (line.time_ms == null) return values[i] ?? fallback(i);
      let best = -1;
      let bestDelta = Infinity;
      for (let j = 0; j < times.length; j += 1) {
        if (used.has(j) || times[j] == null) continue;
        const delta = Math.abs((times[j] as number) - line.time_ms);
        if (delta < bestDelta) {
          bestDelta = delta;
          best = j;
        }
      }
      if (best >= 0 && bestDelta <= 80) {
        used.add(best);
        return values[best] ?? fallback(i);
      }
      return values[i] ?? fallback(i);
    });
  }
  return song.lines.map((_, i) => values[i] ?? fallback(i));
}

export function languageMatches(found: string | null | undefined, wanted: string) {
  if (!found || found === "und") return false;
  return found.toLowerCase().split("-")[0] === wanted.toLowerCase().split("-")[0];
}

export function songForLanguage(song: Song, lang: string): Song {
  if (song.translation_kind !== "human") return song;
  if (!song.translation_language || languageMatches(song.translation_language, lang)) return song;
  return {
    ...song,
    lines: song.lines.map((line) => ({ ...line, translation: null })),
    translation_kind: "none",
    translator: null,
    translation_language: null,
  };
}

/** True when a saved song has its own lyrics and line times, so it needs nothing from a library. */
export function hasSavedTiming(saved: SavedTranslation) {
  return Boolean(saved.originals?.some(Boolean) && saved.times?.some((time) => time != null));
}

/**
 * Puts a saved translation on a song. The saved lines and times win when there are any; the song
 * then only adds word times the save lacks. Older saves without times go on the song's own lines.
 */
export function applySavedTranslation(song: Song, saved = findSavedTranslationForSong(song)): Song {
  if (!saved) return song;
  const own = hasSavedTiming(saved) ? songFromSaved(saved, song) : null;
  if (own) {
    const extra = savedWords(own.lines.map((line) => line.original), own.lines.map((line) => line.time_ms), song.lines);
    const lines = own.lines.map((line, i) =>
      line.words?.length
        ? line
        : { ...line, words: extra?.[i]?.map(([time_ms, duration_ms, text]) => ({ time_ms, duration_ms, text })) },
    );
    return {
      ...own,
      album_id: song.album_id,
      artist_id: song.artist_id,
      word_synced: lines.some((line) => line.words?.length),
      lines,
    };
  }
  const canIndex = saved.lines.length === song.lines.length;
  if (!saved.times?.length && !canIndex) return song;
  const translations = alignSavedValues(song, saved.times, saved.lines, (i) => saved.lines[i] ?? null);
  const originals = saved.originals?.length
    ? alignSavedValues(song, saved.times, saved.originals, (i) => song.lines[i]?.original || "")
    : song.lines.map((line) => line.original);
  const kept = savedWords(originals, song.lines.map((line) => line.time_ms), savedLines(saved));
  const lines = song.lines.map((line, i) => {
    const original = originals[i] || line.original;
    return {
      ...line,
      original,
      translation: translations[i] ? translations[i] : null,
      words:
        original === line.original && line.words?.length
          ? line.words
          : kept?.[i]?.map(([time_ms, duration_ms, text]) => ({ time_ms, duration_ms, text })),
    };
  });
  const has = lines.some((line) => Boolean(line.translation));
  const credit = saved.translator?.trim();
  return {
    ...song,
    lines,
    word_synced: song.word_synced || lines.some((line) => line.words?.length),
    saved_key: saved.source && saved.id ? translationKey({ source: saved.source, id: saved.id }) : null,
    translation_kind: has ? "human" : "none",
    translator: has ? credit || "Your translation" : null,
    translation_language: has ? saved.language || song.translation_language : null,
  };
}

export function withLineTranslation(song: Song, index: number, text: string, language: string | null): Song {
  const translation = text.trim() ? text : null;
  const lines = song.lines.map((line, i) => (i === index ? { ...line, translation } : line));
  const has = lines.some((line) => Boolean(line.translation));
  return {
    ...song,
    lines,
    translation_kind: has ? "human" : "none",
    translator: has ? "Your translation" : null,
    translation_language: has ? language || song.translation_language : null,
  };
}

export function matchPastedTranslation(
  lines: LyricLine[],
  paste: string,
  context: MatchContext = {},
): { lines: (string | null)[]; error: string | null } {
  const paired = pairPastedTranslation(lines, paste, context);
  if (paired.error) return paired;
  return { lines: completeMatchedLines(lines, paste, paired.lines, context), error: null };
}

/** Pairs pasted lines with lyric lines and leaves a lyric line empty when nothing in the paste fits it. */
export function pairPastedTranslation(
  lines: LyricLine[],
  paste: string,
  context: MatchContext = {},
): { lines: (string | null)[]; error: string | null } {
  const originals = lines.map((line) => line.original.trim());
  const parsed = parsePaste(paste, originals);
  if (!parsed.plain.length && !parsed.timed.length) {
    return { lines: lines.map(() => null), error: "Paste a translation first." };
  }

  if (parsed.timed.length && parsed.timed.length >= parsed.plain.length) {
    return { lines: matchTimed(lines, parsed.timed), error: null };
  }

  const usable = preparePlainLines(parsed.plain, originals, context);
  if (!usable.length) {
    return { lines: lines.map(() => null), error: "No translation lines were found in that paste." };
  }
  return { lines: alignPlain(originals, usable, context), error: null };
}

/** True for titles, credits, section labels and notes that are not part of the translation itself. */
export function isPasteExtra(line: string, context: MatchContext = {}) {
  return looksLikeExtra(line, context);
}

export function completeMatchedLines(
  lines: LyricLine[],
  paste: string,
  matched: (string | null)[],
  context: MatchContext = {},
): (string | null)[] {
  const originals = lines.map((line) => line.original.trim());
  const parsed = parsePaste(paste, originals);
  const raw =
    parsed.timed.length && parsed.timed.length >= parsed.plain.length
      ? parsed.timed.map((row) => row.text).filter(Boolean)
      : preparePlainLines(parsed.plain, originals, context);
  const usable = raw.filter(
    (line) => !looksLikeExtra(line, context) && !looksLikeTitleLine(line) && !NOTE_LINE.test(line),
  );
  const out = lines.map((line, i) =>
    isInstrumentalLyric(line.original) ? null : matched[i] && matched[i]!.trim() ? matched[i] : null,
  );
  if (!usable.length) return out;

  const used = usable.map((line) =>
    out.some((assigned) => assigned && normalizeLine(assigned).includes(normalizeLine(line))),
  );
  const unused = usable.filter((_, i) => !used[i]);

  for (let i = 0; i < out.length && unused.length; i += 1) {
    if (isInstrumentalLyric(lines[i].original)) continue;
    if (!out[i]) out[i] = unused.shift() || null;
  }

  unused.forEach((line, index) => {
    const at = Math.min(
      out.length - 1,
      Math.max(0, Math.round(((index + 1) / (unused.length + 1)) * (out.length - 1))),
    );
    if (isInstrumentalLyric(lines[at].original)) return;
    const current = out[at];
    out[at] = current ? `${current} ${line}`.replace(/\s+/g, " ").trim() : line;
  });

  for (let i = 0; i < out.length; i += 1) {
    if (isInstrumentalLyric(lines[i].original) || out[i]) continue;
    let nearest = -1;
    let best = Infinity;
    for (let j = 0; j < out.length; j += 1) {
      if (!out[j]) continue;
      const delta = Math.abs(j - i);
      if (delta < best) {
        best = delta;
        nearest = j;
      }
    }
    if (nearest >= 0) out[i] = out[nearest];
  }

  return out;
}

export function applyMatchedLines(song: Song, matched: (string | null)[], language: string | null): Song {
  const nextLines = song.lines.map((line, i) => ({
    ...line,
    translation: isInstrumentalLyric(line.original) ? null : matched[i] ? matched[i] : null,
  }));
  const has = nextLines.some((line) => Boolean(line.translation));
  return {
    ...song,
    lines: nextLines,
    translation_kind: has ? "human" : "none",
    translator: has ? "Your translation" : null,
    translation_language: has ? language || song.translation_language : null,
  };
}

function parsePaste(paste: string, originals: string[]) {
  const timed: { time_ms: number; text: string }[] = [];
  const plain: string[] = [];
  for (const raw of paste.replace(/\r\n/g, "\n").split("\n")) {
    const line = cleanPasteLine(raw);
    if (!line || LRC_META.test(line)) continue;
    const match = line.match(LRC_LINE);
    if (match) {
      const frac = match[3] ? Number(match[3].padEnd(3, "0")) : 0;
      timed.push({
        time_ms: Number(match[1]) * 60_000 + Number(match[2]) * 1000 + frac,
        text: match[4].trim(),
      });
    } else {
      plain.push(line);
    }
  }

  if (!timed.length && plain.length === 1 && originals.length > 1) {
    const sentences = plain[0]
      .split(/(?<=[.!?。！？])\s+/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (sentences.length > 1) return { timed, plain: sentences };
  }

  return { timed: timed.filter((row) => row.text), plain };
}

function cleanPasteLine(raw: string) {
  return raw
    .trim()
    .replace(/^\d{1,3}[\.\)、:：]\s+/, "")
    .replace(/^[-*•]\s+/, "");
}

function normalizeLine(text: string) {
  return text
    .toLowerCase()
    .replace(/[\s\u3000]+/g, "")
    .replace(/[.,!?;:'"“”‘’。，！？、·…—\-_/\\|()[\]{}]/g, "");
}

function looksLikeOriginal(line: string, originals: Set<string>) {
  const key = normalizeLine(line);
  return Boolean(key) && originals.has(key);
}

function looksLikeExtra(line: string, context: MatchContext) {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (CREDIT_LINE.test(trimmed) || COPYRIGHT_LINE.test(trimmed) || SECTION_LINE.test(trimmed) || NOTE_LINE.test(trimmed)) {
    return true;
  }
  if (/^[\/|]+$/.test(trimmed)) return true;
  const key = normalizeLine(trimmed);
  if (context.title && key === normalizeLine(context.title)) return true;
  if (context.artist && key === normalizeLine(context.artist)) return true;
  if (context.title) {
    const titleKey = normalizeLine(context.title);
    if (
      titleKey &&
      key.length <= titleKey.length + 18 &&
      (key === titleKey || key.startsWith(titleKey) || key.endsWith(titleKey))
    ) {
      return true;
    }
  }
  if (context.title && context.artist) {
    const joined = normalizeLine(`${context.title} ${context.artist}`);
    const dashed = normalizeLine(`${context.title} - ${context.artist}`);
    if (key === joined || key === dashed) return true;
  }
  return false;
}

function splitPairedLine(line: string, originals: Set<string>) {
  const parts = line.split(/\s+[\/|｜]\s+/).map((part) => part.trim()).filter(Boolean);
  if (parts.length !== 2) return line;
  if (looksLikeOriginal(parts[0], originals) && !looksLikeOriginal(parts[1], originals)) return parts[1];
  if (looksLikeOriginal(parts[1], originals) && !looksLikeOriginal(parts[0], originals)) return parts[0];
  return line;
}

function extractBilingual(plain: string[], originals: string[]) {
  const originalSet = new Set(originals.map(normalizeLine).filter(Boolean));
  const hits = plain.map((line) => looksLikeOriginal(line, originalSet));
  const hitCount = hits.filter(Boolean).length;
  if (hitCount < Math.max(2, Math.ceil(originals.length * 0.4))) return null;

  const translations: string[] = [];
  for (let i = 0; i < plain.length; i += 1) {
    if (!hits[i]) continue;
    const next = plain[i + 1];
    if (next && !hits[i + 1]) {
      translations.push(next);
      i += 1;
    }
  }
  if (translations.length >= Math.max(2, Math.ceil(originals.length * 0.4))) return translations;

  const leading: string[] = [];
  for (let i = 0; i < plain.length; i += 1) {
    if (hits[i]) {
      const prev = plain[i - 1];
      if (prev && !hits[i - 1]) leading.push(prev);
    }
  }
  return leading.length >= Math.max(2, Math.ceil(originals.length * 0.4)) ? leading : null;
}

function takeAlternatingSide(plain: string[], originals: string[]) {
  if (plain.length < originals.length * 1.7 || plain.length > originals.length * 2.3) return null;
  const originalSet = new Set(originals.map(normalizeLine).filter(Boolean));
  const even = plain.filter((_, i) => i % 2 === 0);
  const odd = plain.filter((_, i) => i % 2 === 1);
  const evenHits = even.filter((line) => looksLikeOriginal(line, originalSet)).length;
  const oddHits = odd.filter((line) => looksLikeOriginal(line, originalSet)).length;
  if (evenHits >= Math.ceil(originals.length * 0.4) && evenHits > oddHits) return odd;
  if (oddHits >= Math.ceil(originals.length * 0.4) && oddHits > evenHits) return even;
  return null;
}

function preparePlainLines(plain: string[], originals: string[], context: MatchContext) {
  const originalSet = new Set(originals.map(normalizeLine).filter(Boolean));
  const paired = plain.map((line) => splitPairedLine(line, originalSet));
  const bilingual = extractBilingual(paired, originals) || takeAlternatingSide(paired, originals);
  const source = bilingual || paired;
  const withoutOriginals = source.filter((line) => !looksLikeOriginal(line, originalSet));
  const withoutExtras = withoutOriginals.filter((line) => !looksLikeExtra(line, context));
  if (withoutExtras.length) return withoutExtras;
  if (withoutOriginals.length) return withoutOriginals;
  return source;
}

function matchTimed(lines: LyricLine[], timed: { time_ms: number; text: string }[]) {
  if (timed.length === lines.length) {
    return timed.map((row) => row.text || null);
  }
  const used = new Set<number>();
  return lines.map((line) => {
    if (line.time_ms == null || isInstrumentalLyric(line.original)) return null;
    let best = -1;
    let bestDelta = 2500;
    timed.forEach((row, i) => {
      if (used.has(i) || !row.text) return;
      const delta = Math.abs(row.time_ms - line.time_ms!);
      if (delta < bestDelta) {
        best = i;
        bestDelta = delta;
      }
    });
    if (best < 0) return null;
    used.add(best);
    return timed[best].text || null;
  });
}

function lineWeight(text: string) {
  return Math.max(1, text.replace(/\s+/g, "").length);
}

function median(values: number[]) {
  if (!values.length) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] || 1;
}

function alignPlain(originals: string[], translated: string[], context: MatchContext = {}) {
  const lyricLines = originals
    .map((line, i) => ({ text: line, index: i }))
    .filter((line) => line.text && !isInstrumentalLyric(line.text));
  const usableOriginals = lyricLines.length ? lyricLines.map((line) => line.text) : originals;
  const trimmed = collapseContinuations(usableOriginals, trimEdgeExtras(usableOriginals, translated, context));
  if (trimmed.length === usableOriginals.length && lyricLines.length === originals.length) {
    return trimmed.map((line) => line || null);
  }

  const aligned = alignSubset(usableOriginals, trimmed, context);
  if (lyricLines.length === originals.length) return aligned;

  const out: (string | null)[] = Array.from({ length: originals.length }, () => null);
  lyricLines.forEach((line, i) => {
    out[line.index] = aligned[i];
  });
  return out;
}

function trimEdgeExtras(originals: string[], translated: string[], context: MatchContext) {
  const next = [...translated];
  const n = originals.length;
  while (next.length && looksLikeEdgeExtra(next[0], next, context, true, n)) next.shift();
  while (next.length && looksLikeEdgeExtra(next[next.length - 1], next, context, false, n)) next.pop();
  return next;
}

function collapseContinuations(originals: string[], translated: string[]) {
  const next = [...translated];
  while (next.length > originals.length) {
    let best = -1;
    let bestScore = 2.15;
    for (let j = 0; j < next.length - 1; j += 1) {
      const score = continuationScore(next[j], next[j + 1], next);
      if (score > bestScore) {
        bestScore = score;
        best = j;
      }
    }
    if (best < 0) break;
    next[best] = `${next[best]} ${next[best + 1]}`.replace(/\s+/g, " ").trim();
    next.splice(best + 1, 1);
  }
  return next;
}

function continuationScore(left: string, right: string, block: string[]) {
  const a = left.trim();
  const b = right.trim();
  if (!a || !b) return 0;
  let score = 0;
  const leftOpen = !/[.!?。！？]["'”’]?$/.test(a);
  const rightContinues = /^[a-zà-öø-ÿ]/.test(b);
  const rightStartsLine = /^[A-ZÀ-ÖØ-Þ0-9]/.test(b);
  if (leftOpen) score += 1.15;
  if (rightContinues) score += 1.7;
  const med = median(block.map(lineWeight));
  if (lineWeight(a) < med * 0.9 && lineWeight(b) < med * 0.9) score += 1.05;
  if (!leftOpen && rightStartsLine) score -= 2.2;
  return score;
}

function looksLikeTitleLine(line: string) {
  const words = line.trim().split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 8) return false;
  if (/[.!?。！？]/.test(line)) return false;
  const titled = words.filter((word) => /^[A-Z0-9]/.test(word)).length;
  return titled >= Math.ceil(words.length * 0.6);
}

function looksLikeEdgeExtra(line: string, block: string[], context: MatchContext, leading: boolean, lyricCount: number) {
  if (looksLikeExtra(line, context)) return true;
  if (block.length <= lyricCount) return false;
  if (leading && looksLikeTitleLine(line)) return true;
  const weight = lineWeight(line);
  const med = median(block.map(lineWeight));
  return weight <= Math.max(4, med * 0.55) && !/[.!?。！？,，]/.test(line);
}

function alignSubset(originals: string[], translated: string[], context: MatchContext = {}) {
  const n = originals.length;
  const m = translated.length;
  const out: (string | null)[] = Array.from({ length: n }, () => null);
  if (!n) return out;
  if (!m) return out;
  if (n === m) return translated.map((line) => line || null);

  const origMed = median(originals.map(lineWeight));
  const transMed = median(translated.map(lineWeight));
  const origNorm = originals.map((line) => lineWeight(line) / origMed);
  const transNorm = translated.map((line) => lineWeight(line) / transMed);

  if (m === n + 1) return splitOneExtra(originals, translated, origNorm, transNorm);
  if (n === m + 1) return mergeOneMissing(originals, translated, origNorm, transNorm);

  const INF = 1e9;
  const dp = Array.from({ length: n + 1 }, () => Array<number>(m + 1).fill(INF));
  const prev = Array.from({ length: n + 1 }, () => Array<{ i: number; j: number; kind: string } | null>(m + 1).fill(null));
  dp[0][0] = 0;

  const set = (i: number, j: number, cost: number, fromI: number, fromJ: number, kind: string) => {
    if (cost < dp[i][j]) {
      dp[i][j] = cost;
      prev[i][j] = { i: fromI, j: fromJ, kind };
    }
  };

  for (let i = 0; i <= n; i += 1) {
    for (let j = 0; j <= m; j += 1) {
      const here = dp[i][j];
      if (here >= INF) continue;
      if (i < n) set(i + 1, j, here + 1.15, i, j, "skipO");
      if (j < m) {
        const leading = i === 0 && j < Math.max(0, m - n);
        const trailing = i === n && j >= n;
        const extra = looksLikeExtra(translated[j], context)
          ? 0.12
          : leading || trailing
            ? 0.16
            : m > n
              ? 0.55
              : 0.95;
        set(i, j + 1, here + extra, i, j, "skipT");
      }
      if (i < n && j < m) {
        const pos = Math.abs((i + 0.5) / n - (j + 0.5) / m);
        const len = Math.abs(origNorm[i] - transNorm[j]);
        set(i + 1, j + 1, here + 0.2 + pos * 0.9 + len * 0.25, i, j, "match");
      }
      if (i < n && j + 1 < m) {
        const pos = Math.abs((i + 0.5) / n - (j + 1) / m);
        const len = Math.abs(origNorm[i] - (transNorm[j] + transNorm[j + 1]) / 1.35);
        const shortPair = transNorm[j] < 0.9 && transNorm[j + 1] < 0.9;
        const cont = continuationScore(translated[j], translated[j + 1], translated);
        set(i + 1, j + 2, here + (shortPair ? 0.22 : 0.48) - Math.min(0.28, cont * 0.1) + pos * 0.9 + len * 0.2, i, j, "split");
      }
      if (i + 1 < n && j < m) {
        const pos = Math.abs((i + 1) / n - (j + 0.5) / m);
        const len = Math.abs((origNorm[i] + origNorm[i + 1]) / 1.35 - transNorm[j]);
        set(i + 2, j + 1, here + 0.5 + pos * 0.9 + len * 0.2, i, j, "merge");
      }
    }
  }

  let i = n;
  let j = m;
  const steps: { kind: string; i: number; j: number }[] = [];
  while (i > 0 || j > 0) {
    const step = prev[i][j];
    if (!step) break;
    steps.push({ kind: step.kind, i: step.i, j: step.j });
    i = step.i;
    j = step.j;
  }
  steps.reverse();

  for (const step of steps) {
    if (step.kind === "match") out[step.i] = translated[step.j] || null;
    if (step.kind === "split") {
      const joined = [translated[step.j], translated[step.j + 1]].filter(Boolean).join(" ");
      out[step.i] = joined || null;
    }
    if (step.kind === "merge") {
      out[step.i] = translated[step.j] || null;
      out[step.i + 1] = translated[step.j] || null;
    }
  }
  return out;
}

function splitOneExtra(
  originals: string[],
  translated: string[],
  origNorm: number[],
  transNorm: number[],
) {
  let bestAt = 0;
  let bestScore = Infinity;
  for (let splitAt = 0; splitAt < originals.length; splitAt += 1) {
    let score = 0;
    for (let i = 0; i < originals.length; i += 1) {
      if (i < splitAt) score += Math.abs(origNorm[i] - transNorm[i]);
      else if (i === splitAt) score += Math.abs(origNorm[i] - (transNorm[i] + transNorm[i + 1]) / 1.35);
      else score += Math.abs(origNorm[i] - transNorm[i + 1]);
    }
    score += (transNorm[splitAt] + transNorm[splitAt + 1]) * 0.05;
    score -= continuationScore(translated[splitAt], translated[splitAt + 1], translated) * 0.35;
    if (transNorm[splitAt] < 0.72 || transNorm[splitAt + 1] < 0.72) score -= 0.85;
    if (score < bestScore) {
      bestScore = score;
      bestAt = splitAt;
    }
  }
  return originals.map((_, i) => {
    if (i < bestAt) return translated[i] || null;
    if (i === bestAt) {
      const joined = [translated[i], translated[i + 1]].filter(Boolean).join(" ");
      return joined || null;
    }
    return translated[i + 1] || null;
  });
}

function mergeOneMissing(
  originals: string[],
  translated: string[],
  origNorm: number[],
  transNorm: number[],
) {
  let bestAt = 0;
  let bestScore = Infinity;
  for (let mergeAt = 0; mergeAt < translated.length; mergeAt += 1) {
    let score = 0;
    for (let j = 0; j < translated.length; j += 1) {
      if (j < mergeAt) score += Math.abs(origNorm[j] - transNorm[j]);
      else if (j === mergeAt) score += Math.abs((origNorm[j] + origNorm[j + 1]) / 1.35 - transNorm[j]);
      else score += Math.abs(origNorm[j + 1] - transNorm[j]);
    }
    if (transNorm[mergeAt] > 1.45) score -= 0.9;
    if (transNorm[mergeAt] < 0.85) score += 0.45;
    if (score < bestScore) {
      bestScore = score;
      bestAt = mergeAt;
    }
  }
  return originals.map((_, i) => {
    if (i < bestAt) return translated[i] || null;
    if (i === bestAt || i === bestAt + 1) return translated[bestAt] || null;
    return translated[i - 1] || null;
  });
}
