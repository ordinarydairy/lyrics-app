---
name: Verse
description: iPhone lyrics reader that shows only human-made translations
colors:
  surface: "#fafafa"
  surface-raised: "#ffffff"
  surface-chip: "#ebebed"
  ink: "#1d1d20"
  ink-strong: "#0a0a0b"
  ink-muted: "#66666e"
  action: "#111113"
  on-action: "#ffffff"
  accent: "#2f5f4a"
  accent-soft: "#e7f0eb"
  accent-ink: "#1d3d30"
typography:
  display:
    fontFamily: "Geist, ui-sans-serif, -apple-system, sans-serif"
    fontSize: "32px"
    fontWeight: 400
    lineHeight: 1.15
    letterSpacing: "-0.03em"
  headline:
    fontFamily: "Geist, ui-sans-serif, -apple-system, sans-serif"
    fontSize: "28px"
    fontWeight: 400
    lineHeight: 1.15
    letterSpacing: "-0.03em"
  title:
    fontFamily: "Geist, ui-sans-serif, -apple-system, sans-serif"
    fontSize: "22px"
    fontWeight: 400
    lineHeight: 1.3
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Geist, ui-sans-serif, -apple-system, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Geist Mono, ui-monospace, Menlo, monospace"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1
rounded:
  sm: "5px"
  md: "8px"
  lg: "14px"
  xl: "24px"
  pill: "999px"
spacing:
  sm: "8px"
  md: "16px"
  lg: "24px"
components:
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.on-action}"
    rounded: "{rounded.pill}"
    height: "46px"
    padding: "0 22px"
  button-soft:
    backgroundColor: "{colors.surface-chip}"
    textColor: "{colors.ink-strong}"
    rounded: "{rounded.pill}"
    height: "46px"
  tag:
    backgroundColor: "#efeff1"
    textColor: "#4b4b52"
    rounded: "{rounded.sm}"
    height: "22px"
---

# Design System: Verse

## Overview

**Creative North Star: "Bilingual song sheet"**

Verse is an iPhone lyrics reader. The original line and a human translation sit as a pair. The surface stays light and quiet so the lyric column can carry the screen. Okkernoot supplies the control language: pill buttons, small tags, skeleton loading, and a restrained accent.

**Key Characteristics:**
- Light gray field, white raised surfaces, near-black actions
- Geist for interface and lyrics; Geist Mono only for the play clock
- One green accent for the current translation and selected language
- Phone-first tab bar; desktop shows the same phone frame centered

## Colors

The palette is Okkernoot light neutrals plus one leaf-green accent used only for current translation and selection. The lyrics screen uses a subtle vertical gradient drawn from the current album cover, and the player bar takes a stronger tint from that same cover, with contrast kept readable.

### Primary
- **Leaf ink** (#2f5f4a): current translation, selected language wash companion
- **Leaf wash** (#e7f0eb): selected choice background
- **Leaf text** (#1d3d30): selected choice and current translation text

### Neutral
- **Paper** (#fafafa): app ground
- **Raised** (#ffffff): tab bar and choice rows
- **Chip** (#ebebed): secondary buttons and search field
- **Ink** (#1d1d20): body text
- **Strong ink** (#0a0a0b): titles and current original line
- **Muted ink** (#66666e): translations at rest, metadata
- **Action** (#111113): primary buttons

### Named Rules
**The One Accent Rule.** Green appears on the current translation, a selected language, and the human-translation status dot. It does not paint navigation or whole screens.

## Typography

**Display Font:** Geist
**Body Font:** Geist
**Label/Mono Font:** Geist Mono

**Character:** Thin titles, readable lyric pairs, no decorative display face.

### Hierarchy
- **Display** (400, 32px, 1.15): onboarding headlines
- **Headline** (400, 28px, 1.15): screen titles
- **Title** (400, 22px, 1.3): original lyric lines
- **Body** (400, 15px, 1.45): translations and settings
- **Label** (400, 12.5px, 1): play clock

## Layout

The app is a 390-wide phone column. On wider screens that column sits centered on a gray stage. Lyrics scroll in the middle, under a floating glass player that follows Spotify. Breakpoint: at 430px and below the phone frame fills the viewport.

## Elevation & Depth

The phone frame uses one soft shadow on the desktop stage: `0 18px 40px rgba(10,10,11,.12)`. The floating player uses a second shadow, `0 10px 28px rgb(10 10 11 / 0.12)`, plus blur so lyrics can pass underneath.

## Shapes

Buttons and search fields are pills. Tags are 5px rounded rectangles. The desktop phone frame uses 36px corners. The player cover is a 16px rounded square. No divider lines between lyric pairs.

## Components

### Buttons
- **Shape:** pill, 46px tall
- **Primary:** black fill, white label
- **Soft:** chip fill
- **Hover / Focus:** slight opacity drop; 1px ink focus ring

### Tags
- **Style:** gray chip, 22px tall, optional status dot
- **State:** settings sit at the top left. Hide translation, edit translation, and the three-dot menu sit at the top right.

### Navigation
- The lyrics screen is the only surface
- A settings button in the top left opens language, font, lyric alignment, appearance, a saved-translations page, and Gemini matching
- When a song with saved lyrics plays, the player uses those saved lyrics automatically
- The saved-translations page lists saved songs. Opening one shows the original and the saved translation, lets the listener edit the original lyrics and the translation, set a language tag and an optional translator credit, replace the lines from a TTML file, and switch between stacked and side-by-side views. The top of the page says whether the song has word timing, line timing, or none, with the leaf wash for word timing. A bar that stays in view counts the translated lines, goes to the next empty one, and offers Undo all after an edit. Each line shows its time, fields grow with their text, and Enter goes to the next line. The listener can search by title or artist, press Select to pick some or all saved translations, and save them as JSON or as `.lrc` and `.tr.lrc` file pairs, upload translations from an icon at the top of that page, including a zip of one or more songs, and delete saved translations. JSON export keeps the original lyrics and timestamps. LRC uploads skip metadata tags and match lines by timestamp, leaving a line blank when the translation has no matching time
- A three-dot menu in the top right opens lyric source, saved lyrics for the current song, a timing offset, and share
- Both menus are sheets over the lyrics. The header names the page, with Back beside the title on inner pages, and the three-dot menu names the song under its title
- Timing comes first in the three-dot menu, so the lyrics stay visible above the sheet while the listener adjusts it
- Choices and links to other pages are rows in one rounded list with hairlines. The picked row has the leaf wash and a tick; a row that opens a page has a chevron
- Font has its own page in Settings. Fonts are grouped as sans serif, serif, rounded, and typewriter, each name is written in its own font, and a line of the current song stays at the top in the picked one. Four fonts are bundled; the rest come with iPhone and Mac and are listed only where the device has them
- Short choices such as alignment and appearance use a full-width segmented track
- The saved-translations page has a search field at the top. Selecting is off until the listener presses Select; then rows get checkboxes, and a bar at the bottom holds save and delete. Done leaves selecting and clears it. During a search, Select all covers the results, and the bar says how many selected songs are not in the search
- The Saved lyrics row in the three-dot menu has the leaf wash and a checkmark, and says "In use for this song" when the song shows saved lyrics, and no lyric source is lit. Choosing a source switches to its lyrics and keeps the save. If the saved translation is hidden because of the chosen language, a note says so
- When Spotify has no song, the empty screen offers Browse saved songs. Without a Spotify song driving the lyrics, the player card is hidden: the title and artist sit above the lyrics, play and pause is an icon in the top bar, and tapping a line moves there. Follow Spotify shows by the title and in the three-dot menu when Spotify has a song
- Menus follow the Dark appearance
- Each source row shows line timing, word timing, or that the source has no lyrics for this song

### Lyric pair
- Original line at 22px
- Human translation underneath at 15px
- Current pair darkens the original and tints the translation leaf-green
- Upcoming and past lines share a lighter ink than the current line, and lines farther from the current line fade gradually
- When a song has word timing, upcoming words stay lighter, and sung words plus the word being sung share the same dark ink
- Each timed word eases into place once as it is sung, then stays still
- A line that is too long wraps onto the next row
- An instrumental section shows `...` as the lyric line
- The line under the last lyric credits the translator by name, as "Translated by …", when the source or the listener gives one. Otherwise it names the library
- Edit translation opens line-by-line fields, or a paste field that matches a full translation to the lyric lines. While it is open, the top bar holds only the count of translated lines, Undo all and Done, and a small dock with play, Replay line and Next empty takes the place of the player card. Fields use the lyric font, and everything takes its color from the cover
- Saved translations open on their own page, with editable original lyrics, translation, language, translator credit, timing status, stacked or side-by-side views, selection, file save, upload, and delete
- Album art comes from Spotify
- The lyric source choice is remembered for each song

### iPhone app
- The lyrics screen follows this document: same colors, type sizes, word easing and player card. Text colors are checked against the cover for contrast
- The accent is the strongest color of the album cover, or indigo (#5856d6) when there is no cover or it has hardly any color. It replaces the leaf green everywhere in the iPhone app, and shifts darker or lighter until it can be read
- The background visualizer shows the song's own sound, from the iPhone's own sound or the microphone when the listener allows it, or from a sample, in time with its beat and in the cover's color. It keeps moving while lyrics load, sinks away when the song stops, and stays still with Reduce Motion
- Menus are iOS lists in sheets, set in the system font. The picked row has a pale wash of the accent and a tick. Lyrics options opens at half height so the lyrics stay in view
- Share sits in Lyrics options
- Widgets use the lyrics screen's gradient, font, alignment and colors. The current pair is largest, its translation takes the accent, and the next line always stays in view: far neighbors are dropped first, then the text gets smaller. The Live Activity looks like the medium widget; the Dynamic Island is black with white text and the cover's color. Bars stand on the lower edge behind the text, in the visualizer's color. On a tinted Home Screen, strength of text replaces color
- After the listener scrolls away, a pill offers the way back to the current line
- Fields in the editor are pale instead of card-colored, so a long list stays light

## Do's and Don'ts

### Do:
- **Do** show a human translation only when a lyric library provided one in the chosen language, or when the listener added one.
- **Do** keep a floating glass player at the bottom, with cover, title, artist, previous, play, and next.
- **Do** wash the lyrics screen with a subtle gradient from the current album cover.
- **Do** tint the player from the current album cover.
- **Do** keep the current lyric line darker than the past and upcoming lines.
- **Do** fade lines gradually as they move farther from the current line.
- **Do** light each word only when the song has word timing.
- **Do** ease each timed word into place once as it is sung.
- **Do** keep language, type, and appearance in Settings, and keep lyric source, timing offset, and share in the three-dot menu.
- **Do** follow the sung line unless the listener scrolls to another part of the song.
- **Do** keep the background visualizer visible, tint it from the album cover, fade it behind the lyric column, and drive it from the song playing in Spotify.
- **Do** pause lyric auto-scroll while the translation editor is open.

### Don't:
- **Don't** machine-translate a missing line.
- **Don't** use a fake wall clock in the app chrome.
- **Don't** box each lyric line as a card.
