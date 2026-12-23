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

function test(name, run) {
  store.clear();
  room = Infinity;
  try {
    run();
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

test("a saved song comes back with its word times and length", () => {
  const key = t.writeSavedTranslation(song(), "fr");
  const back = t.songFromSaved(t.readSavedTranslationByKey(key));
  same(back.lines[0].words, song().lines[0].words);
  same([back.duration_secs, back.album, back.word_synced, back.saved_key], [60, "Night", true, key]);
});

test("a changed original line drops its word times", () => {
  const next = song();
  next.lines[0].original = "one too";
  const back = t.songFromSaved(t.readSavedTranslationByKey(t.writeSavedTranslation(next, "fr")));
  same([back.lines[0].words, back.lines[1].words?.length], [undefined, 1]);
});

test("an older save picks up word times without losing the translation", () => {
  const key = "handline.translation.netease.9";
  store.set(key, JSON.stringify({ lines: ["un deux", null], language: "fr", title: "Lamp", source: "netease", id: "9" }));
  t.rememberSavedTiming(key, song());
  const back = t.songFromSaved(t.readSavedTranslationByKey(key));
  same([back.lines[0].original, back.lines[0].translation, back.lines[0].words.length], ["one two", "un deux", 2]);
});

test("word times from another moment in the song are not used", () => {
  same(t.savedWords(["three"], [9000], song().lines), undefined);
});

test("the translation is kept when storage has no room for word times", () => {
  room = store.get(t.writeSavedTranslation(song(), "fr")).length - 1;
  const saved = t.readSavedTranslationByKey(t.writeSavedTranslation(song(), "fr"));
  same([saved.lines[0], saved.words], ["un deux", undefined]);
});
