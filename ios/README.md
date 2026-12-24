# Verse for iPhone

A native app: SwiftUI screens, with the Rust lyric engine from `crates/verse-core` built in. It searches the lyric libraries and talks to Spotify from the phone, so it needs neither a Mac nor the web app.

## Build it

You need a Mac with Xcode 16 or later and [Rust](https://rustup.rs).

1. Open `ios/Verse.xcodeproj`.
2. Select the Verse target, then **Signing & Capabilities**, and choose your team. Do the same for the VerseWidget and VerseSound targets. If Xcode says the bundle identifier is taken, select the project instead of a target, open **Build Settings**, and change `VERSE_ID` from `com.ordinarydairy.verse` to one of your own. The app, its two extensions and the storage they share all take their names from it, so do not type over the bundle identifier itself.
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
- Apple advises five minutes between changes. Lines change much faster than that, so iOS shows some a second or two late. The lines to come therefore light up by themselves, with a timer that iOS runs on time. The next line is always in view for that. With a translation there is less room, so the text gets smaller, and the next line waits for its translation until it is sung.
- The bars come from the song's Apple Music sample, like in the app. iOS lets them move every two seconds at most, so they follow how loud the song is and not its beat. A song without a sample gets generic bars, which only show that it plays. All bars need **Background visualizer** in Settings.
- A widget waits up to 2.5 seconds for the next songs. Those that take longer come with its next refresh.
- If the widget keeps asking to log in, open Verse once and leave it. If it says it cannot reach the app, check **Signing & Capabilities**: all three targets need the same App Group, ticked.
- iOS does not let a widget hide. When nothing plays, it says so.

- When the lyrics have word times, the words of the line being sung and of the next one light up one by one. Each has a timer of its own that iOS runs. A line of more than 24 words lights up in small groups. Lines without word times light up as a whole, and so do some that are too long for a small widget.

## The Live Activity

**Start Live Activity** in the song's 3 dots menu puts the lyrics and the visualizer on the Lock Screen and in the Dynamic Island. It goes on from song to song. It ends with **Stop Live Activity**, when it is swiped away, after ten minutes without music, or after the eight hours that iOS allows.

- Verse has no server, so the app itself has to keep running to send each line. iOS stops an app soon after it leaves the screen, and other lyric apps report that it takes no Live Activity updates from one that stays awake by playing sound. So Verse follows a location, as rough as iOS offers, and ignores it. The first start asks for that permission, iOS shows its location sign meanwhile, and it uses some battery. `StayAwake.swift` does this.
- Without the permission the lyrics stop soon after Verse leaves the screen, and the Live Activity says to open Verse.
- In the iPhone's **Settings**, **Apps**, **Verse**, **Live Activities**, turn on **More Frequent Updates**. Without it iOS may hold the lines back.
- Updates go out at least two seconds apart, because iOS holds back an app that sends more. The next line lights up by itself on time, like in the widget. So do its words, when the lyrics have word times. Bars move every three seconds.
- An update holds at most 4 KB. For very long lines the word times are left out first, and those lines light up as a whole.
- App Review is likely to refuse an app that follows a location only to stay awake. For the App Store, updates would have to come from a server through Apple's push service.

## The visualizer

It moves with the first of these that it can hear:

1. **Use the iPhone's sound**, in the song's menu and in Settings. iOS gives Verse the sound the phone plays, also through headphones, as part of sharing the screen. It asks each time and shows that the screen is shared. Verse drops the picture.
   - Before iOS 27 this is a broadcast: tap **Start Broadcast**, wait for the countdown, and tap outside the sheet. The `VerseSound` extension measures the sound and passes only the height of the bars to the app.
   - On iOS 27, in an app built with Xcode 27, choose the whole screen in the sheet. The app measures the sound itself. Locking the phone ends it.
   - Either way it ends five minutes after Verse was last on screen. It does not work in the Simulator.
2. **Listen with the microphone**, in Settings. This works only when the song plays from the phone's own speaker.
3. The half-minute sample that Apple Music has of the song, over and over, in time with the beat. The title and artist are sent to Apple to find it.
4. Slow waves.

The sound is measured and dropped, never recorded or sent. If the broadcast sheet does not list Verse, or says that Verse cannot reach its sound extension, check that all three targets have a team and the same App Group.

## Lyrics that are kept

The app and the widgets keep the lyrics they look up, up to 300 songs, so a song that played before starts with them. Lyrics with word times are kept for 30 days and others for one. **Reload lyrics** in the song's menu always asks the libraries again.

## Bring saved songs over

In the web app, open Saved translations, press Select, and save as JSON. Send the file to the phone and open it with Verse, or use the upload button in the app's Saved translations.

## What is different from the web app

- The background visualizer cannot hear Spotify without the listener's help. See below.
- Gringoire stays on the Mac.
- The menus use iOS lists and sheets.

## Where things are

| Folder | Contents |
| --- | --- |
| `Shared/Core` | What the app and the widget both use: songs, saved translations, files, paste matching, Spotify and the player. No screens |
| `Verse/Screens` | The SwiftUI screens |
| `Widget` | The Home Screen widget and the Live Activity |
| `Sound` | The extension that measures the iPhone's sound |
| `Live` | Turns live sound into bars. Used by all three targets |
| `Shared/VerseEngine.h` | How Swift calls the Rust engine |
| `Checks` | Checks for `Shared/Core` and `Live` |

`ios/check.sh` runs the checks on a Mac without Xcode. It puts about 3,000 random songs, pastes and files through both the web app's code and the Swift code and compares the results, then plays through the app with a pretend Spotify.

## Before the App Store

- Lyrics come from public libraries without a license. App Review can ask for proof of the right to use them.
- Apple offers the song samples for promoting music in its store. Read those terms before publishing the visualizer.
- Spotify's five-user limit applies until it grants wider access, which it gives to registered businesses.
