// Run with: npm run test:saved
import { deepStrictEqual as same } from "node:assert";

const store = new Map();
let room = Infinity;
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => {
    if (value.length > room) throw new Error("full");
    store.set(key, value);
  },
  removeItem: (key) => store.delete(key),
  key: (i) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};
const t = await import("../src/translate");
const io = await import("../src/saved-io");

async function test(name, run) {
  store.clear();
  room = Infinity;
  try {
    await run();
    console.log(`PASS ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}\n${err.message}`);
    process.exitCode = 1;
  }
}

const w = (time_ms, duration_ms, text) => ({ time_ms, duration_ms, text });
const song = () => ({
  id: "9",
  source: "netease",
  title: "Lamp",
  artist: "Mira",
  album: "Night",
  duration_secs: 60,
  cover_url: null,
  preview_url: null,
  translator: null,
  translation_language: null,
  translation_kind: "none",
  synced: true,
  word_synced: true,
  sample: false,
  lines: [
    { time_ms: 1000, original: "one two", translation: "un deux", words: [w(1000, 400, "one "), w(1400, 600, "two")] },
    { time_ms: 3000, original: "three", translation: null, words: [w(3000, 900, "three")] },
  ],
});

await test("a saved song comes back with its word times and length", () => {
  const key = t.writeSavedTranslation(song(), "fr");
  const back = t.songFromSaved(t.readSavedTranslationByKey(key));
  same(back.lines[0].words, song().lines[0].words);
  same([back.duration_secs, back.album, back.word_synced, back.saved_key], [60, "Night", true, key]);
});

await test("a changed original line drops its word times", () => {
  const next = song();
  next.lines[0].original = "one too";
  const back = t.songFromSaved(t.readSavedTranslationByKey(t.writeSavedTranslation(next, "fr")));
  same([back.lines[0].words, back.lines[1].words?.length], [undefined, 1]);
});

await test("an older save picks up word times without losing the translation", () => {
  const key = "verse.translation.netease.9";
  store.set(key, JSON.stringify({ lines: ["un deux", null], language: "fr", title: "Lamp", source: "netease", id: "9" }));
  t.rememberSavedTiming(key, song());
  const back = t.songFromSaved(t.readSavedTranslationByKey(key));
  same([back.lines[0].original, back.lines[0].translation, back.lines[0].words.length], ["one two", "un deux", 2]);
});

await test("word times from another moment in the song are not used", () => {
  same(t.savedWords(["three"], [9000], song().lines), undefined);
});

await test("the translation is kept when storage has no room for word times", () => {
  room = store.get(t.writeSavedTranslation(song(), "fr")).length - 1;
  store.clear();
  const saved = t.readSavedTranslationByKey(t.writeSavedTranslation(song(), "fr"));
  same([saved.lines[0], saved.words], ["un deux", undefined]);
});

await test("saved line times win over the library's, which only adds word times", () => {
  const saved = { lines: ["un deux", "trois"], originals: ["one two", "three"], times: [1200, 3300], language: "fr", source: "upload", id: "u1" };
  const shown = t.applySavedTranslation(song(), saved);
  same(shown.lines.map((line) => line.time_ms), [1200, 3300]);
  same(shown.lines[0].words.map((word) => word.time_ms), [1200, 1600]);
  same(shown.lines[1].words[0].time_ms, 3300);
  same(shown.saved_key, "verse.translation.upload.u1");
});

await test("choosing the library skips the save, and choosing the save brings it back", () => {
  const key = t.writeSavedTranslation(song(), "fr", "track");
  const find = () => t.findSavedTranslationForSong({ title: "Lamp", artist: "Mira", track_id: "track" });
  same(find().lines[0], "un deux");
  t.chooseLibrary("track");
  same(find(), null);
  t.writeSavedOverride("track", key);
  same(find().lines[0], "un deux");
});

await test("editing library lyrics does not overwrite an existing save", () => {
  const first = t.writeSavedTranslation(song(), "fr");
  const other = song();
  other.lines[0].translation = "autre";
  const second = t.writeSavedTranslation(other, "fr");
  same([first === second, t.readSavedTranslationByKey(first).lines[0]], [false, "un deux"]);
  same(t.writeSavedTranslation({ ...other, saved_key: second }, "fr"), second);
});

/** The library knows this song under netease.9, with its own times. */
const library = async (url) => {
  const path = String(url);
  const body = path.startsWith("/api/search")
    ? [{ id: "9", source: "netease", title: "Lamp", artist: "Mira", album: "", duration_secs: 60 }]
    : song();
  return { ok: true, json: async () => body };
};
const file = (path, text) => ({ path, file: new File([text], path) });

await test("an uploaded LRC pair keeps its own times, credit and language", async () => {
  globalThis.fetch = library;
  const result = await io.importUploadedFiles(
    [
      file("Lamp.lrc", "[ti:Lamp]\n[ar:Mira]\n[by:Timer]\n[00:01.20]one two\n[00:03.30]three\n"),
      file("Lamp.tr.lrc", "[ti:Lamp]\n[ar:Mira]\n[la:fr]\n[by:Ana]\n[00:01.20]un deux\n[00:03.30]trois\n"),
    ],
    null,
  );
  const saved = t.readSavedTranslationByKey("verse.translation.netease.9");
  same([saved.times, saved.lines, saved.translator, saved.language], [[1200, 3300], ["un deux", "trois"], "Ana", "fr"]);
  same(saved.words[0][0][0], 1200);
  same(io.uploadNote(result), "Uploaded Lamp. Word timing. Translated by Ana.");
});

await test("the by tag of the original is not taken for the translator", async () => {
  globalThis.fetch = library;
  await io.importUploadedFiles(
    [file("Lamp.lrc", "[ti:Lamp]\n[by:Timer]\n[00:01.20]one two\n"), file("Lamp.tr.lrc", "[ti:Lamp]\n[00:01.20]un deux\n")],
    null,
  );
  same(t.readSavedTranslationByKey("verse.translation.netease.9").translator, null);
});

await test("an uploaded Gringoire archive keeps its credit and word times without a lookup", async () => {
  globalThis.fetch = async () => {
    throw new Error("offline");
  };
  const row = {
    title: "Lamp",
    artist: "Mira",
    source: null,
    id: null,
    language: "fr",
    translator: "Ana",
    originals: ["one two"],
    times: [1200],
    lines: ["un deux"],
    gringoire: { album: "Night", rows: [{ time_ms: 1200, words: [w(1200, 300, "one "), w(1500, 300, "two")] }] },
  };
  const { saved } = await io.importUploadedFiles([file("a.json", JSON.stringify({ translations: [row] }))], null);
  same([saved[0].translator, saved[0].source, saved[0].words[0].length, saved[0].album], ["Ana", "upload", 2, "Night"]);
});

await test("a credit is read from a line only when it says so", () => {
  same(io.creditInLines(["Translated by Ana", "un deux"]), "Ana");
  same(io.creditInLines(["翻译：小明", "一二"]), "小明");
  same(io.creditInLines(["Lost in translation", "Translation is hard"]), null);
});

await test("a saved .tr.lrc carries the credit back", () => {
  const text = io.songToLrc({ ...song(), translator: "Ana", translation_language: "fr" }, "translation");
  const back = io.parseLrcFile(text);
  same([back.by, back.language, io.songToLrc({ ...song(), translator: "Ana" }, "original").includes("[by:")], ["Ana", "fr", false]);
});

await test("undoing an edit puts the save and the choice back, and removes what the edit made", () => {
  const key = t.writeSavedTranslation(song(), "fr", "track");
  t.chooseLibrary("track");
  const restore = t.savedCheckpoint(null, "track");
  const made = t.writeSavedTranslation(song(), "en", "track");
  t.writeSavedOverride("track", made);
  restore(made);
  same([t.readSavedTranslationByKey(made), t.usesLibrary("track"), t.readSavedTranslationByKey(key).lines[0]], [null, true, "un deux"]);
  const again = t.savedCheckpoint(key, "track");
  t.writeSavedTranslationByKey(key, { ...t.readSavedTranslationByKey(key), lines: ["changed", null] });
  again(key);
  same(t.readSavedTranslationByKey(key).lines[0], "un deux");
});

await test("moves what was saved under the old name", async () => {
  const { moveOldStorage } = await import("../src/renamed");
  const song = JSON.stringify({ lines: ["a"], title: "handline." });
  store.set("handline.lang", "fr");
  store.set("handline.translation.netease.9", song);
  store.set("handline.savedOverride.track", "handline.translation.netease.9");
  store.set("handline.savedOverride.other", "library");
  store.set("handline.prefs", "old");
  store.set("verse.prefs", "new");
  store.set("unrelated", "x");
  moveOldStorage();
  const moved = {
    "verse.lang": "fr",
    "verse.translation.netease.9": song,
    "verse.savedOverride.track": "verse.translation.netease.9",
    "verse.savedOverride.other": "library",
    "verse.prefs": "new",
    "handline.prefs": "old",
    unrelated: "x",
  };
  same(Object.fromEntries(store), moved);
  moveOldStorage();
  same(Object.fromEntries(store), moved);
  store.set("handline.translation.qq.1", "long value");
  room = 3;
  const setItem = localStorage.setItem;
  localStorage.setItem = (key, value) => {
    if (key.startsWith("verse.")) throw new Error("full");
    store.set(key, value);
  };
  moveOldStorage();
  localStorage.setItem = setItem;
  same(store.get("handline.translation.qq.1"), "long value");
});

await test("reads the song link in lyric files from before the rename", () => {
  for (const tag of ["handline", "verse"]) {
    const found = io.parseLrcFile(`[${tag}:netease.9]\n[00:01.00]Hello`);
    same([found.source, found.id], ["netease", "9"]);
  }
});
