# Product

<!-- impeccable:product-schema 1 -->

## Platform

ios

## Stack

delegated: one Rust lyric engine (`crates/verse-core`) with two apps on it. The Mac version is a local server with an iPhone-first web UI. The iPhone version is a native SwiftUI app that runs without the Mac.

## Users

Listeners on iPhone who want the original lyrics of a song plus a human translation while it plays. Confirmed by the user.

## Product Purpose

Verse finds synced lyrics the way Lyrimuse does, then shows only translations written by people. Success is a listener reading the line being sung and a human translation of that line, without a machine translation filling the gap. When a source has word timing, the word being sung is marked as well. A listener can also add a translation they chose, line by line or by pasting a full translation that is matched to the lyric lines.

## Positioning

Lyrics apps often fall back to machine translation when a source has none. Verse refuses that fallback. If no human translation is found in the chosen language, the original lyrics stay, and the app says so.

## Operating Context

Used while a song plays in Spotify. On this Mac, Verse connects to the local Spotify app, reads the current track and playhead, and follows that song. The lyrics screen is the whole app. Settings in the top left hold translation language, type, appearance, a saved-translations page, and Gemini matching. The three-dot menu in the top right holds lyric source, a saved-lyrics menu, and a timing offset. Share sits as an icon by the song name. Playback stays in Spotify. Verse does not stream or download catalog audio.

## Capabilities and Constraints

- Fetch lyrics from LRCLIB, NetEase Cloud Music, QQ Music, and Kugou, following Lyrimuse's public endpoints.
- Match a playing song by title, artist, album, and duration before choosing lyrics. A translation or word-timing bonus does not overrule a better identity match.
- When the playing title is romanized, look up the origin-store title and search the lyric libraries again with that title, the way Lyrimuse does.
- Look at the best matches from every library, then prefer one with word timing among those that match in title, artist, and duration. Word timing comes before a closer album name or a translation; a human translation in the chosen language decides next.
- Count a song as word-timed only when the word times cover most of its lines and reach the end. Do not trust word times made for a recording of a different length.
- When lyrics match no other library while two others agree, treat them as another song filed under the same title.
- Show a library translation only when it is in the chosen language. If that language is missing, keep the original lyrics and do not show a translation in another language.
- Use word timing when NetEase YRC, QQ Music QRC, Kugou KRC, or AMLL TTML provides it for that song. Do not invent word times for catalog songs.
- During an instrumental section, the lyric line is `...`.
- Never call a machine translation service.
- Gemini may assign pasted human translation lines to lyric lines. It must not rewrite or invent translation text.
- A translation the listener adds is saved in the browser and shown in place of the library translation. When that song plays again, the player finds the saved lyrics and uses them automatically. If those lyrics do not load, the saved-lyrics menu in the three-dot menu can apply a saved song's lyrics to the current track. That menu can search saved songs by title or artist. Settings opens a saved-translations page where the listener can read a saved translation, edit the original lyrics and the translation, set a language tag and an optional translator credit, see whether the song has word timing, replace the lines from a TTML file, undo the edits made since the page opened, and view the original and translation stacked or side by side. The listener can search that page by title or artist, press Select to pick some or all saved translations, and save them as JSON or as `.lrc` and `.tr.lrc` file pairs, upload translations from JSON, TTML, LRC pairs, or a zip of one or more songs, and delete saved translations. JSON export keeps the original lyrics and timestamps. LRC uploads skip metadata tags and match lines by timestamp, leaving a line blank when the translation has no matching time.
- When a song with a saved translation plays, its saved lines and line times are used. A library may only add word times that fit those lines.
- The three-dot menu says when the current song is using saved lyrics. Choosing a lyric source uses that library for the song instead, until the listener picks the saved lyrics again. The saved lyrics are not changed.
- An open translation editor keeps its song when Spotify moves on, and the new song's lyrics load after Done. Editing never writes over a saved translation that is hidden for its language; the new one is saved beside it.
- A failed lyric lookup is tried once more by itself. Reload lyrics, beside the close button of the three-dot menu, reads the song from Spotify again and repeats the lookup; saved lyrics stay in use.
- Saved songs can be read and scrolled without Spotify or an internet connection. The listener can play through one with its saved line and word times, and tap a line to move there. The player card is hidden. This moves the lyrics only; there is no audio and nothing is sent to Spotify. A saved song stays open until the listener chooses Follow Spotify.
- A saved song keeps its line times, word times, length, and cover address. Older saves pick up word times the next time their song loads from a library.
- An upload keeps the translator credit in the file: the translator field in JSON and TTML, the `by` tag of a `.tr.lrc`, or a line such as "Translated by". Saving as LRC writes it back. After an upload, a note says whether the songs have word timing and a credit.
- Uploaded LRC, TTML, and zip songs are saved even when no lyric library matches the title. Uploaded files with line times keep their own original lyrics, times and word times even when a library has the song, and the player uses them when a song with that title and artist plays.
- The listener can choose Auto, NetEase, QQ Music, Kugou, or LRCLIB as the lyric source. That choice is remembered for each song. The source picker shows whether that source has line timing or word timing for the current song.
- Lyric timing can be shifted earlier or later for the current song only.
- Settings can change lyric font, alignment, appearance, and a background visualizer that follows the song playing in Spotify.
- Default translation language is English. Confirmed by the user.
- Lyrics and translations belong to their rights holders. The app looks them up for personal viewing and does not ship copyrighted lyrics in the repo.
- Sample songs remain original text written for this app.
- On this Mac, playback control talks to Spotify through the local app: play, pause, seek, previous, next, and the current playhead. Album art comes from Spotify.
- On iPhone, playback control uses Spotify's Web API. The listener only logs in: in the Spotify app when it is installed, or on Spotify's login page when it is not. The login stays in the phone's keychain.
- On iPhone, songs come from Spotify or from the saved ones; there is no song search. The background visualizer can hear the sound the iPhone plays, also through headphones, once the listener agrees in the broadcast or screen-sharing sheet of iOS. Otherwise it shows the song's half-minute sample from Apple Music, repeated in time with the beat. The listener can let it use the microphone instead, which hears the real sound when the song plays from the phone's speaker. Nothing is recorded or sent.
- On iPhone, Home Screen widgets in three sizes show the line being sung and its translation while a song plays in Spotify, in the font, alignment and colors from Settings. They plan ahead for the queue, and have a button that catches up after a skip or a pause. The next lines light up when they are sung, word by word when the lyrics have word times, and bars move behind the lyrics while the visualizer is on. They come from the song's sample, or are generic without one.
- On iPhone, the listener can start a Live Activity from the song's menu. It shows the same lyrics and bars on the Lock Screen and in the Dynamic Island. It needs permission for a rough location, only so that iOS lets Verse keep running; the location is not looked at, kept or sent.
- On iPhone, lyrics that were looked up are kept, so a song that played before opens with them. Reload lyrics asks the libraries again.
- Open: App Store packaging, account sync.

## Brand Commitments

Name: Verse. Voice is plain and specific. No machine-translation claims.

## Evidence on Hand

No real user library, reviews, or licensed lyric catalog. Demonstration songs are synthetic and labeled sample.

## Product Principles

1. Human translations only. Absence is shown, never filled by a model.
2. The line being sung is the primary surface. Word timing is used only when a source has it.
3. Credit the source and the translator when the source names one.
4. Search should work the way Lyrimuse searches: several lyric libraries, scored, best match first.

## Accessibility & Inclusion

Touch targets at least 44 pt. Honor reduced motion. Lyrics must remain readable if translation is missing.
