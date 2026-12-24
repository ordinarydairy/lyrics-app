import Observation
import SwiftUI
#if canImport(ActivityKit) && !targetEnvironment(macCatalyst)
import ActivityKit
#endif

/// The Live Activity: lyrics on the Lock Screen and in the Dynamic Island. iOS lets an app start one only while it is on
/// screen, so one goes on from song to song.
@MainActor @Observable
final class LiveCard {
    private(set) var isOn = false
    @ObservationIgnored private let awake = StayAwake()
    @ObservationIgnored private var following: Task<Void, Never>?
    @ObservationIgnored private var pace = LivePace()
    @ObservationIgnored private var cover: (name: String, address: String)?
    @ObservationIgnored private var quietSince: Date?
    @ObservationIgnored private var keys: (cover: String?, sound: String?)

    /// Ends what is left from the last time Verse ran, because nothing updates it any more.
    static func clear() {
        #if canImport(ActivityKit) && !targetEnvironment(macCatalyst)
        for old in Activity<LyricsActivity>.activities { Task { await old.end(nil, dismissalPolicy: .immediate) } }
        #endif
    }

    func start(_ app: AppModel) {
        guard !isOn else { return }
        #if canImport(ActivityKit) && !targetEnvironment(macCatalyst)
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            app.notice = "Live Activities are off for Verse. Turn them on in the iPhone's Settings, under Apps, Verse."
            return
        }
        let first = lyrics(app)
        do {
            activity = try Activity.request(attributes: LyricsActivity(), content: content(first))
        } catch {
            app.notice = "iOS did not start the Live Activity. Try again in a moment."
            return
        }
        pace = LivePace()
        pace.send(first, now: .now)
        isOn = true
        awake.onRefused = { [weak app] in
            app?.notice = "Without your location, iOS stops the lyrics in the Live Activity soon after you leave Verse. You can allow it in the iPhone's Settings, under Apps, Verse."
        }
        awake.start()
        following = Task { [weak self, weak app] in
            while !Task.isCancelled {
                guard let self, let app else { return }
                await step(app)
                try? await Task.sleep(for: .milliseconds(200))
            }
        }
        #endif
    }

    func stop() {
        guard isOn else { return }
        isOn = false
        following?.cancel()
        following = nil
        awake.stop()
        (quietSince, keys, cover) = (nil, (nil, nil), nil)
        #if canImport(ActivityKit) && !targetEnvironment(macCatalyst)
        let old = activity
        activity = nil
        Task { await old?.end(nil, dismissalPolicy: .immediate) }
        #endif
    }

    #if canImport(ActivityKit) && !targetEnvironment(macCatalyst)
    @ObservationIgnored private var activity: Activity<LyricsActivity>?

    private func content(_ lyrics: LiveLyrics) -> ActivityContent<LiveLyrics> {
        // When Verse is stopped, the Live Activity says so instead of showing an old line.
        ActivityContent(state: lyrics, staleDate: .now + 60)
    }

    private func step(_ app: AppModel) async {
        // The listener can swipe it away, and iOS ends it after eight hours.
        guard let activity, activity.activityState == .active || activity.activityState == .stale else { return stop() }
        // The screens load these, but not while they are out of sight.
        if !app.isOnScreen {
            if keys.cover != app.coverUrl { keys.cover = app.coverUrl; Task { await app.loadCover() } }
            if keys.sound != app.soundKey { keys.sound = app.soundKey; Task { await app.loadSound() } }
        }
        // Nothing to follow for ten minutes. Staying awake would only cost battery.
        if app.player.playing { quietSince = nil } else if quietSince == nil { quietSince = .now }
        if let quietSince, Date.now.timeIntervalSince(quietSince) > 600 { return stop() }

        let next = lyrics(app), now = Date.now
        guard pace.isDue(next, now: now) else { return }
        pace.send(next, now: now)
        await activity.update(content(next))
    }
    #endif

    /// What to show right now.
    func lyrics(_ app: AppModel) -> LiveLyrics {
        let player = app.player
        var out = LiveLyrics()
        (out.font, out.align) = (app.prefs.font.rawValue, app.prefs.align.rawValue)
        out.paint(app.theme)
        guard let live = player.live else {
            out.title = "Nothing is playing"
            out.note = "Play a song in Spotify to see its lyrics."
            return out
        }
        (out.title, out.artist, out.isPlaying) = (LiveLyrics.cut(live.title, to: 120), LiveLyrics.cut(live.artist, to: 120), player.playing)
        out.cover = coverFile(app)
        if app.prefs.visualizer, player.playing {
            let bars = app.liveHeights ?? app.sound?.peak(at: player.position, for: LivePace.bars) ?? SongSound.generic(at: player.position)
            out.bars = bars.map { Int(($0 * 100).rounded()) }
        }
        if player.loading {
            out.note = "Loading lyrics"
        } else if player.rows.isEmpty || player.isElsewhere {
            out.note = player.isElsewhere ? "Close the editor to see the lyrics of this song." : "No lyrics were found for this song."
        } else {
            out.take(
                player.rows, now: player.currentRow, isTranslated: player.song?.isTranslated == true && player.showTranslation,
                start: player.playing ? .now - player.position : nil, offsetMs: player.offsetMs
            )
        }
        return out.fitted()
    }

    /// The cover has to be in a file, because it does not fit in an update.
    private func coverFile(_ app: AppModel) -> String? {
        guard let address = app.coverUrl, let image = app.cover, app.shownCover == address else { return nil }
        if cover?.address != address {
            let name = Container.fileName(address) + ".jpg"
            guard Covers.write(image, to: LiveLyrics.covers.appending(path: name)) else { return nil }
            cover = (name, address)
        }
        return cover?.name
    }
}
