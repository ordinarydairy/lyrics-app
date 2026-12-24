# Verse for iPhone

A native app: SwiftUI screens, with the Rust lyric engine from `crates/verse-core` built in. It searches the lyric libraries and talks to Spotify from the phone, so it needs neither a Mac nor the web app.

## Build it

You need a Mac with Xcode 16 or later and [Rust](https://rustup.rs).

1. Open `ios/Verse.xcodeproj`.
2. Select the Verse target, then **Signing & Capabilities**, and choose your team. Do the same for the VerseWidget target. If Xcode says the bundle identifier is taken, select the project instead of a target, open **Build Settings**, and change `VERSE_ID` from `com.ordinarydairy.verse` to one of your own. The app, the widget and the storage they share all take their names from it, so do not type over the bundle identifier itself.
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

Spotify cannot be installed in the Simulator, so there the login page opens. Without Spotify, saved songs still work.

## Lyrics on the Home Screen

Hold a finger on the Home Screen, choose **Edit**, then **Add Widget**, and pick Verse. There are three sizes. They use the font, alignment and colors from Settings.

- iOS refreshes a widget about 40 to 70 times a day and wants its changes drawn ahead. So each refresh reads the song in Spotify and the next three in the queue, and plans every change of line.
- The widget does not notice when the listener skips, seeks or pauses in Spotify. Pressing its refresh button, or opening and leaving Verse, brings it back in time.
- Apple advises five minutes between changes. Lines change much faster than that, so iOS may show some late.
- If the widget keeps asking to log in, open Verse once and leave it. If it says it cannot reach the app, check **Signing & Capabilities**: both targets need the same App Group, ticked.
- iOS does not let a widget hide. When nothing plays, it says so.

## Bring saved songs over

In the web app, open Saved translations, press Select, and save as JSON. Send the file to the phone and open it with Verse, or use the upload button in the app's Saved translations.

## What is different from the web app

- The background visualizer cannot listen to Spotify the way it does on the Mac, because iOS does not allow that. It plays the bars of the half-minute sample that Apple Music has of the song, over and over, in time with the beat. The title and artist are sent to Apple to find it. Songs without a sample get slow waves. With **Listen with the microphone** in Settings, the bars move with the real sound when the song plays out loud. Only the phone's own speaker counts: with headphones the microphone stays off. The sound is measured and dropped, never recorded or sent.
- Gringoire stays on the Mac.
- The menus use iOS lists and sheets.

## Where things are

| Folder | Contents |
| --- | --- |
| `Shared/Core` | What the app and the widget both use: songs, saved translations, files, paste matching, Spotify and the player. No screens |
| `Verse/Screens` | The SwiftUI screens |
| `Widget` | The Home Screen widget |
| `Shared/VerseEngine.h` | How Swift calls the Rust engine |
| `Checks` | Checks for `Shared/Core` |

`ios/check.sh` runs the checks on a Mac without Xcode. It puts about 3,000 random songs, pastes and files through both the web app's code and the Swift code and compares the results, then plays through the app with a pretend Spotify.

## Before the App Store

- Lyrics come from public libraries without a license. App Review can ask for proof of the right to use them.
- Apple offers the song samples for promoting music in its store. Read those terms before publishing the visualizer.
- Spotify's five-user limit applies until it grants wider access, which it gives to registered businesses.
