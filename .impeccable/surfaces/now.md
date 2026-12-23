# Now surface

Scope: the iPhone lyrics player, the first surface a listener uses.
Mode: Operate.

Audience: a listener holding a phone while a song plays.
Task: read the current original line and its human translation.
Proof: live fetch from lyric libraries; Spotify now-playing on this Mac; sample songs labeled sample.
Constraints: human translations only; English default; Okkernoot components and tokens; iPhone portrait first.

## Direction contract

THESIS: The sung line and its human translation share one reading column, like a bilingual song sheet. The category default of a karaoke overlay with machine translation underneath is refused.

OWN-WORLD: Okkernoot light surfaces (#fafafa, #ffffff, #1d1d20), Geist, pill actions, one accent used only for the current line and focus. The lyrics screen uses a subtle album-cover gradient, and a floating glass player takes a stronger tint from that cover.

STORY: The listener sees the song playing in Spotify, the line being sung, and a translation a person wrote in the chosen language. If none exists in that language, they see the original and a plain note. Auto prefers a source with word timing after the song identity matches. They can edit a translation line by line, or paste a full translation that is matched to the lyric lines. A translation they add is saved in this browser, and the player uses those saved lyrics automatically when that song plays again. Settings hold language, font, lyric alignment, appearance, a saved-translations page, and Gemini matching. The saved-translations page lets the listener read and edit a saved translation, edit the original lyrics, set a language tag and an optional translator credit, optionally upload a TTML file, view the original and translation overlapping or side by side, select some or all saved translations, save them as JSON or as `.lrc` and `.tr.lrc` file pairs, upload translations from an icon at the top of that page, including a zip of one or more songs, and delete saved translations. Uploaded songs are saved even when no lyric library matches the title. JSON export keeps the original lyrics and timestamps. LRC uploads skip metadata tags and match lines by timestamp, leaving a line blank when the translation has no matching time. The three-dot menu holds lyric source, a saved-lyrics menu, and a timing offset. The saved-lyrics menu searches saved songs by title or artist. If saved lyrics do not load, the listener can apply a saved song's lyrics to the current track from that menu. Share is an icon by the song name. The lyric source choice is remembered for each song.

FIRST VIEWPORT: iPhone portrait. Settings sit at the top left. Hide translation, edit translation, and a three-dot menu sit at the top right. Lyrics fill the middle as paired lines and follow the sung line unless the listener scrolls to another part of the song. The current line is darker than the past and upcoming lines. Lines farther from the current line fade gradually. Long lines wrap. When word timing exists, upcoming words stay lighter, and sung words plus the current word share the same dark ink. An instrumental section shows `...` as the lyric. Each timed word eases into place once as it is sung. The screen uses a subtle gradient from the album cover, or a light or dark appearance. A background visualizer can sit behind the lyrics, tinted from the album cover, and follow the song playing in Spotify. Lyric auto-scroll pauses while the translation editor is open. A floating glass player at the bottom shows the Spotify cover, title, a share icon by the song name, artist, scrubber, previous, play, and next. The source picker shows line or word timing for each library. Primary action on an empty screen is Open Spotify.

FORM: Bilingual song sheet. Code-led. Seed key: unattended-code-led-handline-now. Concept-seed scripts were unavailable this session.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
