# Product

<!-- impeccable:product-schema 1 -->

## Platform

ios

## Stack

delegated: Rust lyric engine and local server, with an iPhone-first web UI that can run on this Mac. Full Xcode is not installed here, so a native binary cannot be launched yet. An iOS wrapper layout is included for later.

## Users

Listeners on iPhone who want the original lyrics of a song plus a human translation while it plays. Confirmed by the user.

## Product Purpose

Handline finds synced lyrics the way Lyrimuse does, then shows only translations written by people. Success is a listener reading the line being sung and a human translation of that line, without a machine translation filling the gap. When a source has word timing, the word being sung is marked as well. A listener can also add a translation they chose, line by line or by pasting a full translation that is matched to the lyric lines.

## Positioning

Lyrics apps often fall back to machine translation when a source has none. Handline refuses that fallback. If no human translation is found, the original lyrics stay, and the app says so.

## Operating Context

Used while a song plays in Spotify. On this Mac, Handline connects to the local Spotify app, reads the current track and playhead, and follows that song. The lyrics screen is the whole app. Settings in the top left hold translation language, type, appearance, a saved-translations page, and Gemini matching. The three-dot menu in the top right holds lyric source, saved lyrics for the current song, a timing offset, and share. Playback stays in Spotify. Handline does not stream or download catalog audio.

## Capabilities and Constraints

- Fetch lyrics from LRCLIB, NetEase Cloud Music, QQ Music, and Kugou, following Lyrimuse's public endpoints.
- Prefer a candidate that includes a human translation track (`tlyric`, QQ `trans`, and similar).
- Use word timing when NetEase YRC, QQ Music QRC, Kugou KRC, or AMLL TTML provides it for that song. Do not invent word times for catalog songs.
- Never call a machine translation service.
- Gemini may assign pasted human translation lines to lyric lines. It must not rewrite or invent translation text.
- A translation the listener adds is saved in the browser and shown in place of the library translation. When that song plays again, the player finds the saved lyrics and uses them automatically. If those lyrics do not load, the three-dot menu can apply a saved song's lyrics to the current track. Settings opens a saved-translations page where the listener can read a saved translation, edit the original lyrics and the translation, set a language tag and an optional translator credit, optionally upload a TTML file, and view the original and translation overlapping or side by side. The listener can select some or all saved translations and save them as JSON or as `.lrc` and `.tr.lrc` file pairs, upload translations from JSON, TTML, LRC pairs, or a zip of one or more songs, and delete saved translations. JSON export keeps the original lyrics and timestamps. LRC uploads skip metadata tags and match lines by timestamp, leaving a line blank when the translation has no matching time.
- Uploaded LRC, TTML, and zip songs are saved even when no lyric library matches the title. Those files keep their own original lyrics and timestamps, and the player uses them when a song with that title and artist plays.
- The listener can choose Auto, NetEase, QQ Music, Kugou, or LRCLIB as the lyric source. That choice is remembered for each song. The source picker shows whether that source has line timing or word timing for the current song.
- Lyric timing can be shifted earlier or later for the current song only.
- Settings can change lyric font, alignment, appearance, and a background visualizer that follows the song playing in Spotify.
- Default translation language is English. Confirmed by the user.
- Lyrics and translations belong to their rights holders. The app looks them up for personal viewing and does not ship copyrighted lyrics in the repo.
- Sample songs remain original text written for this app.
- On this Mac, playback control talks to Spotify through the local app: play, pause, seek, previous, next, and the current playhead. Album art comes from Spotify.
- Open: native iPhone Spotify connection, App Store packaging, account sync.

## Brand Commitments

Name: Handline. Voice is plain and specific. No machine-translation claims.

## Evidence on Hand

No real user library, reviews, or licensed lyric catalog. Demonstration songs are synthetic and labeled sample.

## Product Principles

1. Human translations only. Absence is shown, never filled by a model.
2. The line being sung is the primary surface. Word timing is used only when a source has it.
3. Credit the source and the translator when the source names one.
4. Search should work the way Lyrimuse searches: several lyric libraries, scored, best match first.

## Accessibility & Inclusion

Touch targets at least 44 pt. Honor reduced motion. Lyrics must remain readable if translation is missing.
