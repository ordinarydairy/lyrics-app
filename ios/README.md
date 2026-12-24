# Verse for iPhone

`Verse/VerseApp.swift` is a small wrapper that opens the Verse server at `127.0.0.1:8787`. It works in the Simulator while `cargo run` is running on the same Mac. On a real iPhone that address is the phone itself, so nothing loads yet.

## Try the wrapper

1. Create an iOS App target named Verse in Xcode.
2. Replace the generated app entry with `Verse/VerseApp.swift`.
3. Start the server from the project folder: `cargo run`.
4. Run the target in the Simulator.

## Plan for a real app

The first goal is an app for personal use and a few friends, without a Mac running.

1. **Separate the engine from the Mac.** `src/spotify.rs` (AppleScript) and `src/spectrum.rs` (a macOS audio tap) only work on a Mac. Everything else in `src/` is lyric search, matching and parsing. Move that into a library that both the Mac server and the iPhone app use, and keep the Mac version working.
2. **Put it in the app.** Build the engine for iOS, and bundle the built `web/dist` so the screens load from the phone.
3. **Follow Spotify on the phone.** Use Spotify's iOS SDK for the current song, play, pause, skip and seek. It should answer the same `/api/now` calls the screens already make.
4. **Add iPhone features.** An app icon, sharing and opening lyric files, and a way to bring saved songs over. The JSON export from Saved translations already holds them.

The background visualizer needs the Mac audio tap, so leave it out at first. Gringoire stays on the Mac.

## What you need

- Full Xcode, signed in with an Apple ID. With a free account, an app on a phone expires after 7 days. The paid program removes that and adds TestFlight.
- An app registered at developer.spotify.com. As of December 2026, its development mode needs Spotify Premium and allows up to five users.
- A real iPhone with Spotify installed. Spotify cannot be installed in the Simulator.

## Before the App Store

- Lyrics come from public libraries without a license. App Review can ask for proof of the right to use them.
- Spotify's five-user limit applies until it grants wider access. Apple Music support would be another route.
- Apps that only wrap a website are often rejected, so the iPhone features matter.
