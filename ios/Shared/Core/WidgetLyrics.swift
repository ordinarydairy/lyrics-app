import CoreGraphics
import Foundation

/// A song as a widget shows it.
struct WidgetSong {
    var title: String
    var artist: String
    var rows: [DisplayLine]
    var isTranslated: Bool
    var offsetMs: Int
    var durationSecs: Double
    var cover: CGImage?
    var theme: Theme
    /// How the song sounds, for the bars.
    var sound: SongSound?
    /// False when the listener turned the visualizer off.
    var hasBars = false

    /// How tall the bars are from a moment of the song on.
    func bars(at secs: Double) -> [Double]? {
        hasBars ? sound?.peak(at: secs, for: WidgetPlan.barStep) ?? SongSound.generic(at: secs) : nil
    }

    var isTimed: Bool { rows.contains { $0.line.timeMs != nil } }
    /// The row being sung at a time in the song, or nil before the first one.
    func start(of row: DisplayLine) -> Double? { row.line.timeMs.map { Double($0 + offsetMs) / 1000 } }
    func row(at ms: Int) -> Int? { rows.last { ($0.line.timeMs ?? .max) <= ms - offsetMs }?.id }
}

/// What a widget shows from one moment on.
struct WidgetMoment {
    enum Content {
        case song(WidgetSong, row: Int?, playing: Bool)
        /// The plan has run out, or there never was one.
        case note(title: String, text: String)
    }
    var date: Date
    var content: Content
    /// When the song started, or would have if it had played from its first second. Nil when it is paused.
    var start: Date?
    /// How tall the bars are.
    var bars: [Double]?
}

struct WidgetPlan {
    var moments: [WidgetMoment]
    /// When to ask Spotify again. Nil waits for the app.
    var next: Date?

    /// iOS stores every moment as a drawing, so there is a limit to how many are worth making.
    static let most = 180
    /// The same, with the moments at which only the bars change. Developers saw widgets with more than 400 stop working.
    static let mostWithBars = 260
    /// iOS shows changes about two seconds apart at best and skips the ones between, so bars must stay clear of the lines.
    static let barStep = 2.0

    /// Every change of line in songs that play one after another. The first is `position` seconds in at `now`.
    static func playing(_ songs: [WidgetSong], position: Double, now: Date) -> WidgetPlan {
        var moments: [WidgetMoment] = []
        var start = now - position
        for song in songs {
            let end = start + max(1, song.durationSecs), from = max(start, now)
            guard end > now else { start = end; continue }
            func add(_ date: Date, _ row: Int?) { moments.append(WidgetMoment(date: date, content: .song(song, row: row, playing: true), start: start, bars: song.bars(at: date.timeIntervalSince(start)))) }
            add(from, song.row(at: Int(from.timeIntervalSince(start) * 1000)))
            for row in song.rows {
                guard let time = row.line.timeMs else { continue }
                let date = start + Double(time + song.offsetMs) / 1000
                if date > from, date < end { add(date, row.id) }
            }
            start = end
            if moments.count >= most { break }
        }
        if moments.count > most {
            let cut = moments[most].date
            return WidgetPlan(moments: withBars(Array(moments[..<most]), until: cut), next: cut)
        }
        // Lyrics that stand still would look like a song that hangs.
        moments.append(WidgetMoment(date: start + 5, content: .note(title: "Waiting for Spotify", text: "Refresh to see the song that is playing.")))
        return WidgetPlan(moments: withBars(moments, until: start), next: start + 1)
    }

    /// Lets the bars move while a line lasts. The soonest ones come first, since a new plan may come before the last.
    private static func withBars(_ moments: [WidgetMoment], until end: Date) -> [WidgetMoment] {
        var out: [WidgetMoment] = [], room = mostWithBars - moments.count
        for (i, moment) in moments.enumerated() {
            out.append(moment)
            guard case .song(let song, _, _) = moment.content, song.hasBars, let start = moment.start else { continue }
            let next = i + 1 < moments.count ? moments[i + 1].date : end
            var date = moment.date + barStep
            while room > 0, next.timeIntervalSince(date) >= barStep {
                var more = moment
                (more.date, more.bars) = (date, song.bars(at: date.timeIntervalSince(start)))
                out.append(more)
                room -= 1
                date += barStep
            }
        }
        return out
    }

    static func note(_ title: String, _ text: String, now: Date, wait: Double?) -> WidgetPlan {
        WidgetPlan(moments: [WidgetMoment(date: now, content: .note(title: title, text: text))], next: wait.map { now + $0 })
    }
}

/// Finds what the widgets should show. Runs without the app, so it only reads: the app may be writing.
@MainActor
struct WidgetLyrics {
    var store: SavedStore
    var prefs: Prefs
    var spotify: Spotify
    var library: Library = Engine.shared
    var cover: (String?) async -> CGImage? = { await Covers.shared.image($0, size: 120) }
    /// iOS stops a widget that thinks for too long.
    var patience = 12.0
    /// How long the song that plays may wait for the songs after it. Until then the widget shows old lines. The sound of a
    /// song gets half of it, so that a song without one is still in time.
    var grace = 2.5
    var sound: @Sendable (Song, Double?) async -> SongSound? = { await SongSamples.shared.sound(title: $0.title, artist: $0.artist, duration: $1) }
    /// False when the build did not give the app and the widget a place to share.
    var canShare = true

    static func shared() -> WidgetLyrics {
        WidgetLyrics(
            store: SavedStore(isReadOnly: true), prefs: Prefs(), spotify: Spotify(isGuest: true),
            library: KeptLyrics().keeping(Engine.shared), canShare: Container.group != nil
        )
    }

    func plan() async -> WidgetPlan {
        guard canShare else {
            return .note("Verse", "This widget cannot reach the app. In Xcode, all targets need the same App Group.", now: .now, wait: nil)
        }
        if spotify.isLockedOut {
            return .note("Verse", "Open Verse once, so that this widget can use your Spotify login.", now: .now, wait: 900)
        }
        guard spotify.isConnected else {
            return .note("Verse", "Open Verse and log in to Spotify to see lyrics here.", now: .now, wait: nil)
        }
        let live: NowPlaying?
        do { live = try await spotify.now() } catch {
            let problem = error as? Spotify.Problem ?? .failed
            if case .busy(let seconds) = problem { return .note("Spotify", problem.message, now: .now, wait: max(600, seconds)) }
            return .note("Spotify", problem.message, now: .now, wait: problem == .failed ? 900 : 3600)
        }
        let asked = Date.now
        guard let live else { return .note("Nothing is playing", "Play a song in Spotify, then refresh.", now: .now, wait: 1800) }
        guard live.playing else {
            let song = await song(live)
            let content = WidgetMoment.Content.song(song, row: song.row(at: Int(live.positionSecs * 1000)), playing: false)
            return WidgetPlan(moments: [WidgetMoment(date: .now, content: content)], next: .now + 1800)
        }
        // iOS refreshes a widget some 40 to 70 times a day, so each time covers a few songs.
        let coming = Coming()
        let search = Task {
            let next = ((try? await spotify.queue()) ?? []).prefix(3)
            coming.count = next.count
            await withTaskGroup(of: Void.self) { group in
                for (i, one) in next.enumerated() { group.addTask { @MainActor in coming.songs[i] = await song(one) } }
            }
        }
        var songs = [await song(live)]
        // The song that plays does not wait long for the others. Those that are late come with the next plan.
        let limit = Date.now + grace
        while !coming.isDone, Date.now < limit { try? await Task.sleep(for: .milliseconds(30)) }
        search.cancel()
        // A song that is missing would put the ones after it at the wrong time.
        for i in 0..<3 { if let next = coming.songs[i] { songs.append(next) } else { break } }
        let now = Date.now
        return .playing(songs, position: live.positionSecs + now.timeIntervalSince(asked), now: now)
    }

    private final class Coming {
        var count: Int?
        var songs: [Int: WidgetSong] = [:]
        var isDone: Bool { count == songs.count }
    }

    /// The sound of a song, unless it takes too long.
    private func sound(_ song: Song, _ duration: Double?, _ offsetMs: Int) async -> SongSound? {
        guard prefs.visualizer else { return nil }
        let (find, grace) = (sound, grace / 2)
        let found = await withTaskGroup(of: SongSound?.self) { group in
            group.addTask { await find(song, duration) }
            group.addTask {
                try? await Task.sleep(for: .seconds(grace))
                return nil
            }
            defer { group.cancelAll() }
            return await group.next() ?? nil
        }
        return found?.aligned(to: song.lines, offsetMs: offsetMs)
    }

    /// Looks a song up the way the player does, saved lyrics first.
    private func song(_ next: NowPlaying) async -> WidgetSong {
        async let picture = cover(next.coverUrl)
        let player = Player(store: store, prefs: prefs, spotify: spotify, library: library)
        player.now = next
        player.load(next)
        let limit = Date.now + patience
        while player.loading, Date.now < limit, !Task.isCancelled { try? await Task.sleep(for: .milliseconds(30)) }
        var heard: SongSound?
        if next.playing, let song = player.song { heard = await sound(song, next.durationSecs ?? song.durationSecs, player.offsetMs) }
        let image = await picture
        return WidgetSong(
            title: next.title, artist: next.artist, rows: player.rows, isTranslated: player.song?.isTranslated == true, offsetMs: player.offsetMs,
            durationSecs: next.durationSecs ?? player.duration, cover: image,
            theme: .chosen(prefs.appearance, cover: image.flatMap(Theme.cover) ?? .light, tint: image.flatMap(Theme.tint)),
            sound: heard, hasBars: prefs.visualizer
        )
    }
}
