# Verse for iPhone

A native app: SwiftUI screens, with the Rust lyric engine from `crates/verse-core` built in. It searches the lyric libraries and talks to Spotify from the phone, so it needs neither a Mac nor the web app.

## Build it

You need a Mac with Xcode 16 or later and [Rust](https://rustup.rs).

1. Open `ios/Verse.xcodeproj`.
2. Select the Verse target, then **Signing & Capabilities**, and choose your team. If Xcode says the bundle identifier is taken, change `com.ordinarydairy.verse` to one of your own.
3. Pick your iPhone or a simulator and press Run.

The first build takes a few minutes, because `build-engine.sh` compiles the engine. It also adds the Rust target for iPhone if it is missing.

With a free Apple ID, the app stops opening after 7 days and has to be installed again. The paid developer program removes that and adds TestFlight.

## Log in to Spotify

Press **Log in to Spotify** in Verse. It opens the Spotify app when that is installed, and Spotify's login page when it is not. Spotify's own [iOS kit](https://github.com/spotify/ios-sdk) does this; Xcode downloads it on the first build.

Whoever builds the app sets this up once, in its entry in the [Spotify dashboard](https://developer.spotify.com/dashboard):

1. Turn on Web API and iOS SDK.
2. Add `verse-lyrics://callback` as a Redirect URI.
3. Add the app's bundle identifier, `com.ordinarydairy.verse` or your own, under iOS app bundles.
4. Add every listener's Spotify account to the user list.

The Client ID is `clientId` in `Verse/Core/Spotify.swift`.

As of December 2026, a hobby app needs Spotify Premium and allows up to five users, each added by hand in the dashboard. Some people report the dashboard refusing an app's own address as a Redirect URI for new apps. If that happens, the app needs an `https` address that it owns (a universal link).

Spotify cannot be installed in the Simulator, so there the login page opens. Without Spotify, **Find a song** and saved songs still work.

## Bring saved songs over

In the web app, open Saved translations, press Select, and save as JSON. Send the file to the phone and open it with Verse, or use the upload button in the app's Saved translations.

## What is different from the web app

- The background visualizer moves with the words of the song. On the Mac it listens to the sound, which iOS does not allow.
- Gringoire stays on the Mac.
- A song can be found by name and read without Spotify.
- The menus use iOS lists and sheets.

## Where things are

| Folder | Contents |
| --- | --- |
| `Verse/Core` | Songs, saved translations, files, paste matching, Spotify and the player. No screens |
| `Verse/Screens` | The SwiftUI screens |
| `Verse/VerseEngine.h` | How Swift calls the Rust engine |
| `Checks` | Checks for `Core` |

`ios/check.sh` runs the checks on a Mac without Xcode. It puts about 3,000 random songs, pastes and files through both the web app's code and the Swift code and compares the results, then plays through the app with a pretend Spotify.

## Before the App Store

- Lyrics come from public libraries without a license. App Review can ask for proof of the right to use them.
- Spotify's five-user limit applies until it grants wider access, which it gives to registered businesses.
