import { fetchSongLyrics } from "../saved-io";
import {
  listSavedTranslations,
  readSavedTranslationByKey,
  translationKey,
  savedWords,
  writeSavedTranslationByKey,
} from "../translate";
import { carryCells } from "./align";
import type { Column, Folder, SongDoc } from "./doc";
import { songFromSaved } from "./formats";

let opening: Promise<IDBDatabase> | null = null;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("gringoire", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("songs", { keyPath: "id" });
      req.result.createObjectStore("folders", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

export type Library = { songs: SongDoc[]; folders: Folder[] };
export type Change = { put?: SongDoc[]; drop?: string[]; putFolders?: Folder[]; dropFolders?: string[] };

export async function loadLibrary(): Promise<Library> {
  const db = await open();
  const all = <T,>(name: string) =>
    new Promise<T[]>((resolve, reject) => {
      const req = db.transaction(name).objectStore(name).getAll();
      req.onsuccess = () => resolve(req.result as T[]);
      req.onerror = () => reject(req.error);
    });
  const [songs, folders] = await Promise.all([all<SongDoc>("songs"), all<Folder>("folders")]);
  // Songs saved before tags existed have none.
  return { songs: songs.map((song) => (song.tags ? song : { ...song, tags: [] })), folders };
}

const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("gringoire");

export async function saveChange(change: Change) {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["songs", "folders"], "readwrite");
    const songs = tx.objectStore("songs");
    const folders = tx.objectStore("folders");
    change.put?.forEach((song) => songs.put(song));
    change.drop?.forEach((id) => songs.delete(id));
    change.putFolders?.forEach((folder) => folders.put(folder));
    change.dropFolders?.forEach((id) => folders.delete(id));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  channel?.postMessage(change);
}

/** Changes saved by another Gringoire tab. */
export function onOtherTab(handler: (change: Change) => void) {
  if (!channel) return () => {};
  const listen = (event: MessageEvent<Change>) => handler(event.data);
  channel.addEventListener("message", listen);
  return () => channel.removeEventListener("message", listen);
}

/** Translations saved in the Handline player, which shares this browser's storage. */
export function handlineSongs(): SongDoc[] {
  return listSavedTranslations().flatMap((item) => {
    const saved = readSavedTranslationByKey(item.key);
    return saved ? [songFromSaved({ ...saved, title: item.title, artist: item.artist, source: item.source, id: item.id })] : [];
  });
}

/** Saves one translation where the Handline player looks for it, on the line breaks its source uses. */
export async function sendToHandline(doc: SongDoc, column: Column) {
  if (!doc.source || !doc.source_id) throw new Error("This song is not linked to a lyric source.");
  const key = translationKey({ source: doc.source, id: doc.source_id });
  const prev = readSavedTranslationByKey(key);
  const song = await fetchSongLyrics(doc.source, doc.source_id);
  const texts = song.lines.map((line) => line.original);
  const mine = doc.columns[0].lines;
  const same = mine.length === texts.length;
  const originals = same ? mine : texts;
  const times = song.lines.map((line) => line.time_ms);
  writeSavedTranslationByKey(key, {
    lines: (same ? column.lines : carryCells(mine, column.lines, texts)).map((line) => line.trim() || null),
    language: column.lang,
    translator: column.translator.trim() || null,
    title: doc.title,
    artist: doc.artist,
    source: doc.source,
    id: doc.source_id,
    track_id: prev?.track_id ?? null,
    originals,
    times,
    words: savedWords(originals, times, song.lines),
    duration_secs: song.duration_secs ?? prev?.duration_secs ?? null,
    album: prev?.album ?? null,
    cover_url: prev?.cover_url ?? null,
  });
}
