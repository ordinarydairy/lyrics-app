// Run with: npm run test:gringoire
import { deepStrictEqual as same, ok } from "node:assert";
import * as d from "../src/gringoire/doc";
import { albumTheme } from "../src/gringoire/album";
import { albumsOf, findSong, rankAlbums } from "../src/gringoire/find";
import * as o from "../src/gringoire/order";
import * as f from "../src/gringoire/formats";
import { alignLines, carryCells, songFromPayload, takeTiming } from "../src/gringoire/align";

function test(name, run) {
  try {
    run();
    console.log(`PASS ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}\n${err.message}`);
    process.exitCode = 1;
  }
}

const w = (time_ms, duration_ms, text) => ({ time_ms, duration_ms, text });
const song = () =>
  d.newSong({
    title: "夜の灯",
    artist: "Mira",
    source: "netease",
    source_id: "9",
    rows: [
      { time_ms: 1000, words: [w(1000, 400, "one "), w(1400, 600, "two")] },
      { time_ms: 3000, words: [w(3000, 1000, "three "), w(4000, 500, "four")] },
      { time_ms: 6000 },
      { time_ms: 9000 },
    ],
    columns: [
      d.newColumn("en", ["one two", "three four", "five six", "seven"]),
      d.newColumn("ko", ["A", "B", "C", "D"], "Ana"),
      d.newColumn("fr", ["a", "", "c", "d"]),
    ],
  });
const text = (doc, i) => doc.columns[i].lines;
const spelled = (doc) =>
  doc.rows.forEach((row, i) => row.words && same(row.words.map((x) => x.text).join(""), text(doc, 0)[i]));

test("splitting an original line splits its words and keeps other rows matched", () => {
  const doc = d.setOriginalLines(song(), ["one two", "three ", "four", "five six", "seven"]);
  same(text(doc, 1), ["A", "B", "", "C", "D"]);
  same(doc.rows[2], { time_ms: 4000, words: [w(4000, 500, "four")] });
  same(doc.rows[1].time_ms, 3000);
  spelled(doc);
});
test("splitting inside a word shares its time", () => {
  const doc = d.setOriginalLines(song(), ["one two", "three fo", "ur", "five six", "seven"]);
  same(doc.rows[2].time_ms, 4250);
  spelled(doc);
});
test("splitting an untimed-word line estimates the time", () => {
  const doc = d.setOriginalLines(song(), ["one two", "three four", "five", " six", "seven"]);
  same(doc.rows[3].time_ms, 7500);
});
test("Enter at the start or end adds an empty row without moving timing", () => {
  const start = d.setOriginalLines(song(), ["one two", "", "three four", "five six", "seven"]);
  same(text(start, 1), ["A", "", "B", "C", "D"]);
  same(start.rows.map((r) => r.time_ms), [1000, null, 3000, 6000, 9000]);
  const end = d.setOriginalLines(song(), ["one two", "three four", "five six", "seven", ""]);
  same(end.rows.length, 5);
});
test("joining original lines joins every translation", () => {
  const doc = d.setOriginalLines(song(), ["one two three four", "five six", "seven"]);
  same(text(doc, 1), ["A B", "C", "D"]);
  same(text(doc, 2), ["a", "c", "d"]);
  same(doc.rows[0].words.length, 4);
  spelled(doc);
});
test("editing letters keeps word times", () => {
  const doc = d.setOriginalLines(song(), ["one two", "threee four", "five six", "seven"]);
  same(doc.rows[1].words.map((x) => [x.time_ms, x.text]), [[3000, "threee "], [4000, "four"]]);
});
test("retyping a whole line keeps its row; deleting it removes the row", () => {
  const retyped = d.setOriginalLines(song(), ["one two", "xyz", "five six", "seven"]);
  same(text(retyped, 1), ["A", "B", "C", "D"]);
  same(retyped.rows[1].time_ms, 3000);
  const cleared = d.setOriginalLines(song(), ["one two", "", "five six", "seven"]);
  same(text(cleared, 1), ["A", "B", "C", "D"]);
  const gone = d.setOriginalLines(cleared, ["one two", "five six", "seven"]);
  same(text(gone, 1), ["A B", "C", "D"]);
  const removed = d.setOriginalLines(song(), ["one two", "five six", "seven"]);
  same(text(removed, 1), ["A", "C", "D"]);
});
test("clearing the original keeps rows and translations for a fresh paste", () => {
  const cleared = d.setOriginalLines(song(), [""]);
  same(text(cleared, 1), ["A", "B", "C", "D"]);
  const pasted = d.setOriginalLines(cleared, ["w", "x", "y", "z", "", "", ""]);
  same(text(pasted, 1).slice(0, 4), ["A", "B", "C", "D"]);
  same(pasted.rows[3].time_ms, 9000);
});
test("translation edits move only that column", () => {
  const base = song();
  const doc = d.setColumnLines(base, base.columns[1].id, ["A", "", "B", "C", "D"]);
  same(text(doc, 1), ["A", "", "B", "C", "D"]);
  same(text(doc, 0), ["one two", "three four", "five six", "seven", ""]);
  same(d.setColumnLines(doc, base.columns[1].id, ["A", "B", "C", "D"]).rows.length, 4);
});
test("push down fills the next gap and pull up reverses it", () => {
  const base = song();
  const id = base.columns[2].id;
  const down = d.pushDown(base, id, 0);
  same(text(down, 2), ["", "a", "c", "d"]);
  same(text(d.pullUp(down, id, 1), 2), ["a", "c", "d", ""]);
});
test("random edits keep the columns equal and the words spelled right", () => {
  let doc = song();
  let seed = 7;
  const rand = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 4000; i += 1) {
    const all = text(doc, 0).join("\n");
    const at = rand(all.length + 1);
    const cut = rand(4) === 0 ? rand(12) : rand(2);
    const next = all.slice(0, at) + ["", "\n", "x", " ", "ab\ncd", "夢"][rand(6)] + all.slice(at + cut);
    doc = d.setOriginalLines(doc, next.split("\n"));
    if (next.trim()) same(text(doc, 0), next.split("\n"));
    doc.columns.forEach((c) => same(c.lines.length, doc.rows.length));
    spelled(doc);
    if (doc.rows.length > 40) doc = song();
  }
});

const files = (list) => list.map(([name, body]) => ({ name, path: [], text: body }));
const shape = (doc) => ({
  title: doc.title, artist: doc.artist, source: doc.source, id: doc.source_id,
  times: doc.rows.map((r) => r.time_ms), columns: doc.columns.map((c) => [c.lang, c.translator, c.lines]),
});
test(".json round trip keeps everything", () => {
  const doc = song();
  const [back] = f.readFiles(files([["x.json", f.toJson([{ doc, path: ["Trip", "2024"] }])]])).songs;
  same(back.path, ["Trip", "2024"]);
  same(shape(back.doc), shape(doc));
  same(back.doc.rows, doc.rows);
});
test(".lrc with two .tr.lrc files round trips", () => {
  const doc = song();
  const out = f.writeFiles([{ doc, path: [] }], { json: false, lrc: true, tr: true, ttml: false }, "x");
  same(out.map((x) => x.name), ["夜の灯.lrc", "夜の灯.tr.lrc", "夜の灯.fr.tr.lrc"]);
  const report = f.readFiles(files(out.map((x) => [x.name, x.text])));
  same(report.problems, []);
  same(report.songs.length, 1);
  same(shape(report.songs[0].doc), shape(doc));
});
test("songs without times keep empty lines in place", () => {
  const doc = d.newSong({ title: "x", rows: [], columns: [d.newColumn("en", ["the", "is", "", "you"]), d.newColumn("ko", ["", "나", "", "너"])] });
  const out = f.writeFiles([{ doc, path: [] }], { json: false, lrc: true, tr: true, ttml: false }, "x");
  same(shape(f.readFiles(files(out.map((x) => [x.name, x.text]))).songs[0].doc), shape(doc));
});
test("LRC repeats, offsets, breaks and word tags are read", () => {
  const lrc = f.parseLrc("[offset:100]\n[00:01.10][00:05.10]again\n[00:03.10]<00:03.10>two <00:03.60>words<00:04.10>\n[00:07.10]\n");
  same(lrc.entries.map((e) => [e.time_ms, e.text]), [[1000, "again"], [3000, "two words"], [5000, "again"]]);
  same(lrc.entries[1].words, [w(3000, 500, "two "), w(3500, 500, "words")]);
  same(f.songFromLrc(lrc).rows[2].end_ms, 7000);
});
test("two languages in one .lrc become two columns", () => {
  const doc = f.songFromLrc(f.parseLrc("[00:01.00]夢を見る\n[00:01.00]I dream of the sea\n[00:02.00]夜の海\n[00:02.00]the sea at night\n[00:03.00]おわり\n[00:03.00]it is over"));
  same(doc.columns.map((c) => c.lang), ["ja", "en"]);
  same(doc.rows.length, 3);
});
test("a lone .tr.lrc is handed back", () => {
  same(f.readFiles(files([["a.tr.lrc", "[00:01.00]x"]])).loose.length, 1);
});
test("source timing keeps edited text", () => {
  const doc = d.setOriginalLines(song(), ["one, two", "three four", "five six", "seven"]);
  const payload = { title: "", artist: "", album: "", lines: [
    { time_ms: 500, original: "Intro" }, { time_ms: 1100, original: "one two", words: [w(1100, 300, "one "), w(1400, 300, "two")] },
    { time_ms: 6100, original: "five six" } ] };
  const { doc: next, matched } = takeTiming(doc, payload);
  same(matched, 2);
  same(next.rows[0], { time_ms: 1100, words: [w(1100, 300, "one, "), w(1400, 300, "two")] });
  same(next.rows[1].time_ms, 3000);
  same(next.rows[2].time_ms, 6100);
});
test("source timing works across different line breaks", () => {
  const doc = d.newSong({ rows: [{ time_ms: 0 }, { time_ms: 9 }, { time_ms: 10 }], columns: [d.newColumn("en", ["a night so long", "Hello, my friend stay", "with me"])] });
  const payload = { lines: [
    { time_ms: 900, original: "hello my friend", words: [w(1000, 9, "hello "), w(1100, 9, "my "), w(1200, 9, "friend")] },
    { time_ms: 2000, original: "stay with me", words: [w(2000, 9, "stay "), w(2100, 9, "with "), w(2200, 9, "me")] },
  ] };
  const { doc: next, matched } = takeTiming(doc, payload);
  same(matched, 2);
  same(next.rows[0].time_ms, 0);
  same(next.rows[1].time_ms, 900);
  same(next.rows[1].words.map((x) => [x.time_ms, x.text]), [[1000, "Hello, "], [1100, "my "], [1200, "friend "], [2000, "stay"]]);
  same(next.rows[2].time_ms, 2100);
});
test("translations follow lyrics to other line breaks", () => {
  same(alignLines(["hello night", "stay here", "stay here"], ["hello night", "new", "stay here", "stay here"]), [0, 2, 3]);
  same(carryCells(["hello night", "oh", "stay here"], ["1", "2", "3"], ["hello night", "stay here"]), ["1 2", "3"]);
  ok(songFromPayload({ title: "t", artist: "", album: "", lines: [{ time_ms: 1, original: "a", translation: null }] }).columns.length === 1);
});

test("songs sort, and dropping one between others fixes the order", () => {
  const make = (title, created, extra) => ({ ...d.newSong({ title, ...extra }), id: title, created });
  const list = [make("b", 1), make("a10", 2), make("a9", 3)];
  const ids = (songs) => songs.map((item) => item.id);
  same(ids(o.sortSongs(list, "title")), ["a9", "a10", "b"]);
  same(ids(o.sortSongs(list, "added")), ["a9", "a10", "b"]);
  same(ids(o.sortSongs(list, "mine")), ["b", "a10", "a9"]);
  const moved = o.arrange(o.sortSongs(list, "title"), [list[0]], { id: "a9", after: true });
  same(ids(moved), ["a9", "b", "a10"]);
  same(ids(o.sortSongs([...moved].reverse(), "mine")), ["a9", "b", "a10"]);
  same(ids(o.arrange(list, [list[0], list[2]], { id: "a10", after: false })), ["b", "a9", "a10"]);
  same(ids(o.arrange(list, [list[0]], null)), ["a10", "a9", "b"]);
});
test("tags are cleaned and survive .json", () => {
  same(o.cleanTags([" #Draft ", "draft", "", "to  sing"]), ["draft", "to sing"]);
  const doc = { ...song(), tags: ["draft", "ballad"], order: 3 };
  const back = f.readFiles(files([["x.json", f.toJson([{ doc, path: [] }])]]));
  same(back.songs[0].doc.tags, ["draft", "ballad"]);
  same(back.songs[0].doc.order, 3);
});
test("progress counts lines with a translation", () => same(d.progress(song()), { done: 7, total: 8 }));

test("album colors come from the cover's strongest hue", () => {
  const pixels = (...parts) => parts.flatMap(([n, r, g, b]) => Array(n).fill([r, g, b, 255]).flat());
  const hue = (color) => Number(color.match(/ ([\d.]+)\)$/)[1]);
  const theme = albumTheme(pixels([60, 200, 30, 30], [30, 40, 60, 200], [100, 8, 8, 8]));
  for (const color of [theme.box, theme.accent]) ok(hue(color) > 15 && hue(color) < 40, color);
  ok(albumTheme(pixels([100, 120, 120, 120])).accent.startsWith("#"));
});

test("albums are found from songs, merged across sources and ranked", () => {
  const hit = (source, album_id, album, artist) => ({ id: "1", source, title: "t", artist, album, album_id, duration_secs: 1, cover_url: null });
  const albums = albumsOf([
    hit("lrclib", null, "Folklore", "Dupla"),
    hit("itunes", "5", "What Lies Beneath", "C-Lance"),
    hit("netease", "1", "STRAY SHEEP", "米津玄師"),
    hit("netease", "1", "STRAY SHEEP", "米津玄師 / Guest"),
    hit("qq", "x", "Stray Sheep", "米津玄師"),
    hit("netease", "2", "BOOTLEG", "米津玄師"),
  ]);
  const ranked = rankAlbums(albums, "stray sheep 米津玄師");
  same(ranked.map((item) => item.source + item.id), ["netease1"]);
  same(rankAlbums(albums, "米津玄師").map((item) => item.title), ["STRAY SHEEP", "BOOTLEG"]);
});
test("a song is recognised with other brackets and artists", () => {
  const songs = [d.newSong({ title: "Get Lucky", artist: "Daft Punk" }), d.newSong({ title: "Hi-Fi", artist: "X" })];
  same(findSong(songs, { title: "Get Lucky (feat. Pharrell)", artist: "Daft Punk / Pharrell" }), songs[0]);
  same(findSong(songs, { title: "Get Lucky", artist: "Cover Band" }), undefined);
  same(findSong(songs, { title: "Hi", artist: "X" }), undefined);
});

test("the sidebar knows a song's timing and translations", () => {
  const doc = song();
  same([d.timingOf(doc), d.translatedInto(doc)], ["word", ["ko", "fr"]]);
  const lines = { ...doc, rows: doc.rows.map(({ time_ms }) => ({ time_ms })), columns: [doc.columns[0], d.newColumn("zh", ["", "", "", ""])] };
  same([d.timingOf(lines), d.translatedInto(lines)], ["line", []]);
  same(d.timingOf({ ...lines, rows: lines.rows.map(() => ({ time_ms: null })) }), "none");
});

test("blank lines are deleted, except where a translation has text", () => {
  const doc = d.newSong({
    rows: [{ time_ms: 0 }, { time_ms: 1000 }, { time_ms: 5000 }, { time_ms: null }, { time_ms: 9000, words: [w(9000, 500, "b")] }, { time_ms: 9900 }],
    columns: [d.newColumn("en", ["", "a", " ", "", "b", ""]), d.newColumn("fr", ["", "A", "", "note", "B", ""])],
  });
  const next = d.deleteBlankRows(doc);
  same(next.columns.map((column) => column.lines), [["a", "", "b"], ["A", "note", "B"]]);
  same(next.rows, [{ time_ms: 1000, end_ms: 5000 }, { time_ms: null }, { time_ms: 9000, words: [w(9000, 500, "b")] }]);
  same(d.deleteBlankRows(next), next);
  const empty = d.newSong({});
  ok(d.deleteBlankRows(empty) === empty);
});
