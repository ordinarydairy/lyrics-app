// Writes what the web app does with random lyrics, pastes and files, so the Swift version can be held to it.
import { writeFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => void store.set(key, value),
  removeItem: (key) => store.delete(key),
  key: (i) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};
const t = await import("../../web/src/translate");
const io = await import("../../web/src/saved-io");
const { displayLyricLines } = await import("../../web/src/instrumental");

let seed = 7;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const int = (n) => Math.floor(random() * n);
const pick = (list) => list[int(list.length)];
const some = (n, make) => Array.from({ length: n }, (_, i) => make(i));

const NATIVE = ["夜", "風", "星", "を", "見", "た", "君", "の", "声", "가", "나", "다"];
const ENGLISH = "the night wind carries your voice over a quiet river and I still wait for morning light to find me".split(" ");
const original = () => (random() < 0.08 ? pick(["", "...", "间奏", "♪♪"]) : some(3 + int(9), () => pick(NATIVE)).join(""));
const english = () => {
  const text = some(2 + int(8), () => pick(ENGLISH)).join(" ");
  const line = random() < 0.8 ? text[0].toUpperCase() + text.slice(1) : text;
  return line + pick(["", "", ",", ".", "!", "?"]);
};
const words = (text, at) =>
  [...text].map((letter, i) => ({ time_ms: at + i * 200, duration_ms: 150 + int(80), text: letter }));

function song(n = 1 + int(14)) {
  let at = int(9000);
  const timed = random() < 0.9;
  const lines = some(n, () => {
    const text = original();
    const line = { time_ms: timed ? at : null, original: text, translation: random() < 0.6 ? english() : null };
    if (timed && text && random() < 0.5) line.words = words(text, at);
    at += 700 + int(pick([4000, 20000]));
    return line;
  });
  const has = lines.some((line) => line.translation);
  return {
    id: String(int(9)), source: pick(["netease", "qq", "lrclib"]), title: "Lamp", artist: "Mira", album: "Night",
    duration_secs: pick([null, at / 1000 + int(20)]), cover_url: null, translator: has ? "Ana" : null,
    translation_language: has ? pick(["en", "zh-Hans", "und", null]) : null, translation_kind: has ? "human" : "none",
    synced: timed, word_synced: lines.some((line) => line.words), sample: false, lines,
  };
}

function paste(lines) {
  let out = lines.map(english);
  for (let i = int(3); i > 0 && out.length > 1; i -= 1) out.splice(int(out.length), 1);
  for (let i = int(3); i > 0 && out.length; i -= 1) {
    const at = int(out.length);
    const parts = out[at].split(" ");
    const cut = 1 + int(parts.length);
    out.splice(at, 1, parts.slice(0, cut).join(" "), parts.slice(cut).join(" ") || "still");
  }
  const kind = int(7);
  if (kind === 1) out = lines.flatMap((line, i) => [line.original, out[i] ?? ""]);
  if (kind === 2) out = lines.map((line, i) => `${line.original} / ${out[i] ?? "gone"}`);
  if (kind === 3) out = out.map((line, i) => `[00:${String(i * 3 + int(3)).padStart(2, "0")}.${10 + int(80)}]${line}`);
  if (kind === 4) out = [out.join(" ")];
  if (kind === 5) out = out.map((line, i) => `${i + 1}. ${line}`);
  if (random() < 0.4) out.unshift(pick(["Lamp", "Lamp by Mira", "Mira", "Translated by Ana", "[Verse 1]", "[ti:Lamp]", "Lamp Of The Night"]));
  if (random() < 0.3) out.splice(int(out.length), 0, pick(["Chorus", "", "Note: a pun", "* see above", "/"]));
  if (random() < 0.3) out.push(pick(["Translation: Ana", "Copyright 2020", "翻译：小明", "Lyrics by Mira"]));
  return out.join(random() < 0.2 ? "\r\n" : "\n");
}

const lrc = (lines, tags) =>
  [...tags, ...lines.map(([at, text]) => (at == null ? text : `[${io.formatClock(at)}]${text}`))].join("\n") + "\n";
const files = (list) => list.map(([path, text]) => ({ path, file: new File([text], path.split("/").pop()) }));

const cases = [];
const add = (kind, input, output) => cases.push({ kind, input, output });
const saved = () => Object.fromEntries([...store].filter(([key]) => key.startsWith("verse.translation.")).map(([key, value]) => [key, JSON.parse(value)]));

for (let i = 0; i < 300; i += 1) {
  const a = song();
  add("display", { song: a }, displayLyricLines(a.lines, a.duration_secs).map((l) => [l.time_ms, l.original, l.songIndex]));
  add("language", { song: a, lang: "en" }, t.songForLanguage(a, "en"));
}
for (let i = 0; i < 1500; i += 1) {
  const a = song();
  const text = paste(a.lines);
  add("paste", { song: a, text }, t.matchPastedTranslation(a.lines, text, { title: a.title, artist: a.artist }));
}
for (let i = 0; i < 400; i += 1) {
  const a = song();
  const near = a.lines.map((line) => (line.time_ms == null ? null : line.time_ms + int(120) - 60));
  const save = {
    lines: a.lines.map(() => (random() < 0.7 ? english() : null)), language: "en", translator: pick([null, "Ana", " "]), title: "Lamp",
    artist: "Mira", source: "netease", id: "1",
  };
  if (random() < 0.6) save.times = near;
  if (random() < 0.6) save.originals = a.lines.map((line) => (random() < 0.8 ? line.original : original()));
  if (random() < 0.2) save.lines.pop();
  add("apply", { song: a, saved: save }, t.applySavedTranslation(a, save));
}
for (let i = 0; i < 200; i += 1) {
  store.clear();
  const a = song();
  const b = { ...song(), source: a.source, id: a.id };
  const first = t.writeSavedTranslation(a, "en", "track");
  const second = t.writeSavedTranslation(b, "zh");
  const third = t.writeSavedTranslation({ ...b, saved_key: second }, "ja");
  t.rememberSavedTiming(first, { ...a, album: "Other", cover_url: "https://a/b" });
  add("save", { first: a, second: b }, { keys: [first, second, third], saved: saved() });
}
for (let i = 0; i < 200; i += 1) {
  store.clear();
  const a = song();
  const known = random() < 0.7;
  globalThis.fetch = async (url) => {
    // The phone keeps an upload when a library cannot be searched. The web app gives up, so here it finds nothing.
    if (!known && !String(url).startsWith("/api/search")) throw new Error("offline");
    if (!known) return { ok: true, json: async () => [] };
    const hit = { id: a.id, source: a.source, title: "Lamp", artist: "Mira", album: "", duration_secs: null, cover_url: null };
    return { ok: true, json: async () => (String(url).startsWith("/api/search") ? [hit] : a) };
  };
  const link = pick([[], [`[verse:${a.source}.${a.id}]`], ["[handline:upload.u1]"]]);
  const rows = a.lines.filter((line) => line.original.trim());
  if (!rows.length) continue;
  const tags = random() < 0.8 ? ["[ti:Lamp]", "[ar:Mira]", ...link] : link;
  const before = lrc(rows.map((l) => [l.time_ms, l.original]), [...tags, "[by:Timer]"]);
  const after = lrc(rows.map((l) => [l.time_ms, english()]), [...tags, ...pick([[], ["[by:Ana]"], ["[la:en-US]", "[length:3]"]])]);
  const list = pick([
    [["Lamp.lrc", before], ["Lamp.tr.lrc", after]],
    [["a/Lamp.lrc", before], ["a/Lamp.en.lrc", after]],
    [["Lamp.translation.lrc", after]],
    [["one.lrc", before], ["two.tr.lrc", after]],
    [["x/Lamp.lrc", before], ["x/Lamp.tr.lrc", after], ["y/Dusk.lrc", before.replace("Lamp", "Dusk")], ["y/Dusk.tr.lrc", after.replace("Lamp", "Dusk")]],
    [["Lamp.lrc", before]],
    [["a.json", JSON.stringify({ translations: [t.savedLines ? { lines: ["Translated by Ana", "b"], source: a.source, id: a.id, title: "Lamp", artist: "Mira" } : 0, 5] })]],
  ]);
  let output;
  try {
    const result = await io.importUploadedFiles(files(list), null);
    output = { saved: saved(), note: io.uploadNote(result) };
  } catch (err) {
    output = { error: err.message };
  }
  add("import", { song: a, known, files: list }, output);
}
for (let i = 0; i < 60; i += 1) {
  const a = song();
  const text = io.songToLrc(a, pick(["original", "translation"]));
  add("lrc", { text }, io.parseLrcFile(text));
}
for (const text of ["1:02.5", "00:01:02.250", "12.5s", "90ms", "2m", "", "x", "3", "1:2:3:4", "-1s"]) add("clock", { text }, io.parseTtmlClock(text));
{
  const zip = io.zipStore([{ name: "Lamp 灯.lrc", text: "[00:01.00]夜\n" }, { name: "b/Lamp.tr.lrc", text: "[00:01.00]Night\n" }]);
  const bytes = new Uint8Array(zip.arrayBuffer ? await zip.arrayBuffer() : zip);
  add("zip", { data: Buffer.from(bytes).toString("base64") }, [["Lamp 灯.lrc", "[00:01.00]夜\n"], ["b/Lamp.tr.lrc", "[00:01.00]Night\n"]]);
}
writeFileSync(process.argv[2], JSON.stringify(cases));
console.log(`${cases.length} cases from the web app`);
