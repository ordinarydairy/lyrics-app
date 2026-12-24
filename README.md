# Verse

iPhone lyrics reader with human-made translations only. The lyric engine is Rust. Fetching follows the public sources used by [Lyrimuse](https://github.com/Yudaotor/lyrimuse): NetEase, QQ Music, Kugou, and LRCLIB.

Verse never machine-translates. If a library has no human translation in the chosen language, the original lyrics stay on screen. You can add a translation yourself.

## Run

```bash
cd web && npm install && npm run build && cd ..
cargo run
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). On a phone-sized window the app fills the screen. Add it to the Home Screen from Safari for a standalone iPhone view.

Showcase: [http://127.0.0.1:8787/showcase](http://127.0.0.1:8787/showcase)

## What it does

- Follow the song playing in Spotify on this Mac, including play, pause, seek, previous, and next
- Match lyrics to the playing song by title, artist, album, and duration
- Show a human translation under the original when the source provides one in the chosen language
- Prefer a lyric source with word timing after the song identity matches
- Edit a translation line by line, or paste a full translation and match it to the lyric lines
- Save a translation you add in this browser, see those saved translations in Settings, and use them automatically when that song plays again
- Search saved translations by title or artist, or press Select to pick several and save them as JSON or as `.lrc` and `.tr.lrc` file pairs, upload translations from JSON, TTML, LRC pairs, or a zip of one or more songs, or delete saved translations. Songs that are not in the lyric libraries are still saved from the uploaded files
- Read saved songs without Spotify or a connection, and play through their saved line and word timing without audio
- Edit saved original lyrics, set a language tag and translator credit, and match uploaded LRC lines by timestamp
- Choose translation language, font, lyric alignment, and appearance from Settings
- Choose the lyric source for the current song, open saved lyrics from the top-right menu and search those songs, shift lyric timing, and share the song from the icon by the song name
- Turn on a background visualizer that follows the song playing in Spotify
- Use a Gemini API key to assign pasted translation lines to lyric lines, without machine-translating
- Show whether each lyric source has line timing or word timing
- Light each word as it is sung when the song has word timing
- Show `...` as the lyric during an instrumental section
- Show Spotify album art, title, and artist in a floating glass player, wash the screen with a subtle gradient from that cover, and tint the player from it
- Use word timing from NetEase, QQ Music, Kugou, or AMLL when that source provides it
- Follow the sung line unless you scroll to another part of the song

## Gringoire

Gringoire is a desktop editor for song translations. It is a second page in the same web app, at [http://127.0.0.1:8787/gringoire/](http://127.0.0.1:8787/gringoire/), and uses Verse's lyric sources, line matching and Gemini key.

- Each language is one textbox, and line 12 of every textbox sits on the same row
- The original owns the rows. Splitting or joining its lines carries timing and translations along; editing a translation moves only that translation
- **Match lines** lines a pasted translation up with the original, using Gemini or, without a key, line length and order. Lines it could not place go to the bottom
- **Delete all blank lines** (in the **Line** menu) removes every row with no text in any language. Line times stay, and a line that ended at a timed blank keeps its end
- **Lyrics and timing** (the link under the original's language) fetches lyrics, line and word times, or another translation. It opens on the best match, which compares every source the way Verse does and prefers word timing; you can pick one source instead. Text edits stay when only timing is updated
- Songs and folders are stored in this browser (IndexedDB). Export all songs as `.json` to back them up
- The icon beside a song title shows word timing (yellow, broken lines), line timing (gray, whole lines) or no timing (faint, no dots). The badges after it are the languages it is translated into
- **Add album** finds an album, lists its songs and fetches lyrics for the ones you select
- Drag songs and folders to order them, or sort by title, artist, date or progress. Tags are added under the song title or from the song's menu; click tags in the sidebar to filter, right-click one to rename or delete it
- The corner player controls Spotify through Verse, in a box colored from the album cover, and its visualizer fills the sidebar. Click the song name to open it here, or to add it if it is new
- The page is always dark and shown in lowercase. Song titles, artists and lyrics keep their real capitals, and exports are not changed

| Files | Contents |
| --- | --- |
| `Song.lrc` | Original with line times |
| `Song.tr.lrc`, `Song.ko.tr.lrc` | First translation, then one file for each other language |
| `Song.ttml` | Original, all translations and word times |
| `.json` | Everything, with folders. Verse can open it too |

Files with the same name are imported as one song. Drop files or folders anywhere in the window.

| Keys (Mac) | Action |
| --- | --- |
| Tab, Shift Tab | Same line in the next or previous textbox |
| ⌘↩ / ⌘⇧K | Insert or delete a line in every textbox |
| ⌘⌥↓ / ⌘⌥↑ | Push a translation down to the next gap, or pull it up into one |
| ⌥↑ / ⌥↓ | Swap a translation line with its neighbor |
| ⌥↑ / ⌥↓ in the sidebar | Move a song or folder up or down |

The code is in `web/src/gringoire`. Run its tests with `cd web && npm run test:gringoire`.

## iOS

The iPhone app is native and runs without the Mac. See `ios/README.md` to build it with Xcode.
