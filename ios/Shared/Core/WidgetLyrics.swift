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

    var isTimed: Bool { rows.contains { $0.line.timeMs != nil } }
    /// The row being sung at a time in the song, or nil before the first one.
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
}

struct WidgetPlan {
    var moments: [WidgetMoment]
    /// When to ask Spotify again. Nil waits for the app.
    var next: Date?

    /// iOS stores every moment as a drawing, so there is a limit to how many are worth making.
    static let most = 180

    /// Every change of line in songs that play one after another. The first is `position` seconds in at `now`.
    static func playing(_ songs: [WidgetSong], position: Double, now: Date) -> WidgetPlan {
        var moments: [WidgetMoment] = []
        var start = now - position
        for song in songs {
            let end = start + max(1, song.durationSecs), from = max(start, now)
            guard end > now else { start = end; continue }
            func add(_ date: Date, _ row: Int?) { moments.append(WidgetMoment(date: date, content: .song(song, row: row, playing: true))) }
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
            return WidgetPlan(moments: Array(moments[..<most]), next: cut)
        }
        // Lyrics that stand still would look like a song that hangs.
        moments.append(WidgetMoment(date: start + 5, content: .note(title: "Waiting for Spotify", text: "Refresh to see the song that is playing.")))
        return WidgetPlan(moments: moments, next: start + 1)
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
    /// False when the build did not give the app and the widget a place to share.
    var canShare = true

    static func shared() -> WidgetLyrics {
        WidgetLyrics(
            store: SavedStore(isReadOnly: true), prefs: Prefs(), spotify: Spotify(isGuest: true), canShare: Container.group != nil
        )
    }

    func plan() async -> WidgetPlan {
        guard canShare else {
            return .note("Verse", "This widget cannot reach the app. In Xcode, both targets need the same App Group.", now: .now, wait: nil)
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
        let coming = ((try? await spotify.queue()) ?? []).prefix(3)
        let songs = await withTaskGroup(of: (Int, WidgetSong).self) { group in
            for (i, next) in ([live] + coming).enumerated() { group.addTask { (i, await song(next)) } }
            var found: [(Int, WidgetSong)] = []
            for await one in group { found.append(one) }
            return found.sorted { $0.0 < $1.0 }.map(\.1)
        }
        let now = Date.now
        return .playing(songs, position: live.positionSecs + now.timeIntervalSince(asked), now: now)
    }

    /// Looks a song up the way the player does, saved lyrics first.
    private func song(_ next: NowPlaying) async -> WidgetSong {
        async let picture = cover(next.coverUrl)
        let player = Player(store: store, prefs: prefs, spotify: spotify, library: library)
        player.now = next
        player.load(next)
        let limit = Date.now + patience
        while player.loading, Date.now < limit { try? await Task.sleep(for: .milliseconds(30)) }
        let image = await picture
        return WidgetSong(
            title: next.title, artist: next.artist, rows: player.rows, isTranslated: player.song?.isTranslated == true, offsetMs: player.offsetMs,
            durationSecs: next.durationSecs ?? player.duration, cover: image,
            theme: .chosen(prefs.appearance, cover: image.flatMap(Theme.cover) ?? .light, tint: image.flatMap(Theme.tint))
        )
    }
}
