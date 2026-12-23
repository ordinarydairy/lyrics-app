import { matchPastedTranslation } from "../src/translate.ts";

function lines(originals) {
  return originals.map((original, i) => ({
    time_ms: (i + 1) * 4000,
    original,
    translation: null,
  }));
}

function assertEqual(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`FAIL ${name}\n  got  ${a}\n  want ${e}`);
    process.exitCode = 1;
    return;
  }
  console.log(`PASS ${name}`);
}

const originals = [
  "台所の灯をひとつ残す",
  "帰らない靴の音を待つ",
  "やかんが小さく息をする",
  "窓の外はまだ青い",
];
const song = lines(originals);

assertEqual(
  "same line count stays one to one",
  matchPastedTranslation(
    song,
    "I leave one kitchen lamp on\nI wait for shoes that will not return\nThe kettle takes a small breath\nOutside the window it is still blue",
  ).lines,
  [
    "I leave one kitchen lamp on",
    "I wait for shoes that will not return",
    "The kettle takes a small breath",
    "Outside the window it is still blue",
  ],
);

assertEqual(
  "extra header credit and title are skipped",
  matchPastedTranslation(
    song,
    "Kitchen Lamp\nMira Sato\nTranslated by A. Chen\nI leave one kitchen lamp on\nI wait for shoes that will not return\nThe kettle takes a small breath\nOutside the window it is still blue",
    { title: "Kitchen Lamp", artist: "Mira Sato" },
  ).lines,
  [
    "I leave one kitchen lamp on",
    "I wait for shoes that will not return",
    "The kettle takes a small breath",
    "Outside the window it is still blue",
  ],
);

assertEqual(
  "section labels do not shift later lines",
  matchPastedTranslation(
    song,
    "[Verse]\nI leave one kitchen lamp on\nI wait for shoes that will not return\n[Chorus]\nThe kettle takes a small breath\nOutside the window it is still blue",
  ).lines,
  [
    "I leave one kitchen lamp on",
    "I wait for shoes that will not return",
    "The kettle takes a small breath",
    "Outside the window it is still blue",
  ],
);

assertEqual(
  "split translation lines join onto one lyric line",
  matchPastedTranslation(
    song,
    "I leave one kitchen lamp on\nI wait for shoes\nthat will not return\nThe kettle takes a small breath\nOutside the window it is still blue",
  ).lines,
  [
    "I leave one kitchen lamp on",
    "I wait for shoes that will not return",
    "The kettle takes a small breath",
    "Outside the window it is still blue",
  ],
);

assertEqual(
  "bilingual paste keeps the translation side",
  matchPastedTranslation(
    song,
    "台所の灯をひとつ残す\nI leave one kitchen lamp on\n帰らない靴の音を待つ\nI wait for shoes that will not return\nやかんが小さく息をする\nThe kettle takes a small breath\n窓の外はまだ青い\nOutside the window it is still blue",
  ).lines,
  [
    "I leave one kitchen lamp on",
    "I wait for shoes that will not return",
    "The kettle takes a small breath",
    "Outside the window it is still blue",
  ],
);

assertEqual(
  "combined translation stays with both source lines",
  matchPastedTranslation(
    song,
    "I leave one kitchen lamp on\nI wait for shoes that will not return, while the kettle takes a small breath\nOutside the window it is still blue",
  ).lines,
  [
    "I leave one kitchen lamp on",
    "I wait for shoes that will not return, while the kettle takes a small breath",
    "I wait for shoes that will not return, while the kettle takes a small breath",
    "Outside the window it is still blue",
  ],
);

assertEqual(
  "headers plus a split line still land on the right lyric",
  matchPastedTranslation(
    song,
    "Kitchen Lamp in English\nTranslated by A. Chen\nI leave one kitchen lamp on\nI wait for shoes\nthat will not return\nThe kettle takes a small breath\nOutside the window it is still blue",
    { title: "台所の灯", artist: "佐藤ミラ" },
  ).lines,
  [
    "I leave one kitchen lamp on",
    "I wait for shoes that will not return",
    "The kettle takes a small breath",
    "Outside the window it is still blue",
  ],
);

assertEqual(
  "english title and artist headers do not shift later lines",
  matchPastedTranslation(
    song,
    "Kitchen Lamp in English\nMira Sato Band\nTranslated by A. Chen\n[Verse]\nI leave one kitchen lamp on\nI wait for shoes that will not return\nThe kettle takes a small breath\nOutside the window it is still blue",
    { title: "台所の灯", artist: "佐藤ミラ" },
  ).lines,
  [
    "I leave one kitchen lamp on",
    "I wait for shoes that will not return",
    "The kettle takes a small breath",
    "Outside the window it is still blue",
  ],
);

assertEqual(
  "timed extra line is left unused",
  matchPastedTranslation(
    song,
    "[00:00.00]Translator note\n[00:04.00]I leave one kitchen lamp on\n[00:08.00]I wait for shoes that will not return\n[00:12.00]The kettle takes a small breath\n[00:16.00]Outside the window it is still blue",
  ).lines,
  [
    "I leave one kitchen lamp on",
    "I wait for shoes that will not return",
    "The kettle takes a small breath",
    "Outside the window it is still blue",
  ],
);

assertEqual(
  "lowercase continuation joins a split translation line",
  matchPastedTranslation(
    song,
    "I leave one kitchen lamp on\nI wait for shoes\nthat will not return\nThe kettle takes a small breath\nOutside the window it is still blue",
  ).lines,
  [
    "I leave one kitchen lamp on",
    "I wait for shoes that will not return",
    "The kettle takes a small breath",
    "Outside the window it is still blue",
  ],
);

assertEqual(
  "matching title header is dropped even when the paste count equals the lyric count",
  matchPastedTranslation(
    song,
    "Kitchen Lamp\nI leave one kitchen lamp on\nI wait for shoes that will not return\nThe kettle takes a small breath",
    { title: "Kitchen Lamp", artist: "Mira Sato" },
  ).lines.slice(0, 3),
  [
    "I leave one kitchen lamp on",
    "I wait for shoes that will not return",
    "The kettle takes a small breath",
  ],
);

assertEqual(
  "title plus in English is skipped",
  matchPastedTranslation(
    song,
    "Kitchen Lamp in English\nI leave one kitchen lamp on\nI wait for shoes that will not return\nThe kettle takes a small breath\nOutside the window it is still blue",
    { title: "Kitchen Lamp", artist: "Mira Sato" },
  ).lines,
  [
    "I leave one kitchen lamp on",
    "I wait for shoes that will not return",
    "The kettle takes a small breath",
    "Outside the window it is still blue",
  ],
);

assertEqual(
  "capitalized split fragments still join onto one lyric line",
  matchPastedTranslation(
    song,
    "I leave one kitchen lamp on\nI wait for shoes\nThat will not return\nThe kettle takes a small breath\nOutside the window it is still blue",
  ).lines,
  [
    "I leave one kitchen lamp on",
    "I wait for shoes That will not return",
    "The kettle takes a small breath",
    "Outside the window it is still blue",
  ],
);

assertEqual(
  "unpunctuated capital lines stay separate when counts already match",
  matchPastedTranslation(
    song,
    "I leave one kitchen lamp on\nI wait for shoes that will not return\nThe kettle takes a small breath\nOutside the window it is still blue",
  ).lines,
  [
    "I leave one kitchen lamp on",
    "I wait for shoes that will not return",
    "The kettle takes a small breath",
    "Outside the window it is still blue",
  ],
);

assertEqual(
  "every lyric stays translated when the paste has fewer lines",
  matchPastedTranslation(
    song,
    "I leave one kitchen lamp on\nOutside the window it is still blue",
  ).lines.every(Boolean),
  true,
);

assertEqual(
  "every pasted translation line is kept when the paste has extra lines",
  matchPastedTranslation(
    song,
    "I leave one kitchen lamp on\nI wait for shoes that will not return\nA held breath in the hall\nThe kettle takes a small breath\nOutside the window it is still blue",
  ).lines.join(" ").includes("A held breath in the hall"),
  true,
);

if (process.exitCode) {
  console.error("Some match tests failed");
} else {
  console.log("All match tests passed");
}
