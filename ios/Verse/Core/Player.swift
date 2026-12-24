import Foundation
import Observation

/// What is on screen: the song, where it is, and whether it is being translated.
@MainActor @Observable
final class Player {
    /// A song the listener opened, which plays with Verse's own playhead instead of following Spotify.
    enum Opened: Equatable {
        case saved(SavedSummary)
        case found(TrackHit)
    }

    let store: SavedStore
    let prefs: Prefs
    let spotify: Spotify
    @ObservationIgnored let library: Library
    @ObservationIgnored let secrets: Secrets
    /// Tests move time by hand.
    @ObservationIgnored let clock: () -> Date
    @ObservationIgnored var retryDelay: Duration = .milliseconds(1500)

    // MARK: The song

    var now: NowPlaying?
    var opened: Opened?
    var song: Song? { didSet { songChanged(from: oldValue) } }
    private(set) var rows: [DisplayLine] = []
    /// When the visualizer moves.
    private(set) var beats: [Int] = []
    var loading = false
    var error: String?
    var playbackError: String?
    var showTranslation = true
    var source = "auto"
    var offsetMs = 0
    @ObservationIgnored var loadCount = 0
    /// The song that was last looked up for Spotify.
    @ObservationIgnored var loadedTrack = ""

    // MARK: Editing

    var editing = false
    var editChanged = false
    /// Goes up when lines change by something other than typing, so that the fields show the new text.
    var editRevision = 0
    var editNote: String?
    var editError: String?
    var matching = false
    @ObservationIgnored var editTrack: String?
    @ObservationIgnored var editStart: (song: Song, point: SavedStore.Checkpoint)?
    @ObservationIgnored var editLine: Int?
    @ObservationIgnored var typed: [Int: String] = [:]
    @ObservationIgnored var typing: Task<Void, Never>?

    // MARK: The playhead

    private(set) var playing = false
    /// Follows the playhead a few times a second, for the time and the slider. Lyrics read `position`.
    private(set) var shownPosition = 0.0
    private(set) var currentRow: Int?
    @ObservationIgnored private var mark: (position: Double, at: Date) = (0, .distantPast)
    @ObservationIgnored private var ticking: Task<Void, Never>?
    @ObservationIgnored private var polling: Task<Void, Never>?
    @ObservationIgnored private var missed = 0
    @ObservationIgnored private var commands = 0

    init(
        store: SavedStore, prefs: Prefs, spotify: Spotify, library: Library = Engine.shared,
        secrets: Secrets = .keychain, clock: @escaping () -> Date = { .now }
    ) {
        (self.store, self.prefs, self.spotify, self.library, self.secrets, self.clock) = (store, prefs, spotify, library, secrets, clock)
    }

    var live: NowPlaying? { opened == nil ? now : nil }
    /// No Spotify song drives the lyrics, so Verse keeps its own playhead.
    var isLocal: Bool { song != nil && live == nil }
    var duration: Double {
        if let secs = live?.durationSecs ?? song?.durationSecs, secs > 0 { return secs }
        return Double(song?.lines.compactMap { $0.words?.last?.endMs ?? $0.timeMs }.max() ?? 0) / 1000 + 5
    }
    /// The editor keeps its song when Spotify moves on to another one.
    var isElsewhere: Bool { editing && live != nil && live?.trackId != editTrack }
    var isFollowing: Bool { song != nil && !isElsewhere && (live != nil || song?.hasTiming == true) }
    var canPlay: Bool { live != nil || song?.hasTiming == true }
    var savedInUse: SavedSummary? { song?.savedKey.flatMap { key in store.summaries.first { $0.key == key } } }

    var position: Double {
        let at = playing ? mark.position + clock().timeIntervalSince(mark.at) : mark.position
        return duration > 0 ? min(at, max(duration, mark.position)) : at
    }
    var lyricMs: Int { Int(position * 1000) - offsetMs }

    private func songChanged(from old: Song?) {
        if old?.source != song?.source || old?.id != song?.id {
            offsetMs = song.map { prefs.offset(source: $0.source, id: $0.id) } ?? 0
        }
        if old?.lines != song?.lines || old?.durationSecs != song?.durationSecs {
            rows = song.map { Instrumental.display($0.lines, durationSecs: $0.durationSecs ?? live?.durationSecs) } ?? []
            beats = Visualizer.beats(song?.lines ?? [])
        }
        updateRow()
    }

    func changeOffset(_ ms: Int) {
        guard let song else { return }
        offsetMs = max(-Prefs.maxOffsetMs, min(Prefs.maxOffsetMs, ms))
        prefs.setOffset(offsetMs, source: song.source, id: song.id)
        updateRow()
    }

    /// The row being sung, or nil before the first one.
    func updateRow() {
        let at = lyricMs
        let next = isFollowing ? rows.last { ($0.line.timeMs ?? .max) <= at }?.id : nil
        if next != currentRow { currentRow = next }
    }

    func move(to secs: Double, playing: Bool) {
        mark = (max(0, secs), clock())
        if self.playing != playing { self.playing = playing }
        shownPosition = mark.position
        updateRow()
        tick()
    }

    private func tick() {
        if !playing { ticking?.cancel(); ticking = nil; return }
        guard ticking == nil else { return }
        ticking = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(40))
                guard let self, !Task.isCancelled else { return }
                self.advance()
            }
        }
    }

    /// Moves the lyrics to where the playhead is now.
    func advance() {
        let at = position
        if abs(at - shownPosition) >= 0.25 { shownPosition = at }
        if isLocal, at >= duration { move(to: duration, playing: false) } else { updateRow() }
    }

    // MARK: Following Spotify

    /// Reads Spotify for as long as the app is on screen.
    func watch(_ active: Bool) {
        polling?.cancel()
        polling = nil
        guard active, spotify.isConnected else {
            if !spotify.isConnected, now != nil { take(nil) }
            return
        }
        polling = Task { [weak self] in
            while !Task.isCancelled {
                guard let wait = await self?.poll() else { return }
                try? await Task.sleep(for: .seconds(wait))
            }
        }
    }

    /// Reads Spotify once and says how long to wait before the next time.
    func poll() async -> Double {
        let before = commands
        do {
            let next = try await spotify.now()
            guard !Task.isCancelled else { return 3 }
            missed = 0
            playbackError = nil
            // An answer from before the last tap would undo what was tapped.
            if before == commands { take(next) }
        } catch let problem as Spotify.Problem {
            missed += 1
            playbackError = problem.message
            if case .busy(let seconds) = problem { return max(3, min(seconds, 600)) }
            // One missed answer is a hiccup. After a few, stop waiting for Spotify.
            if problem == .signedOut || problem == .notAllowed || missed == 3 { take(nil) }
            if !spotify.isConnected { watch(false) }
        } catch {}
        guard let live, live.playing, let length = live.durationSecs else { return missed > 3 ? 10 : 4 }
        // Looks again right after the song should have ended, so the next one starts on time.
        return max(0.6, min(3, length - position + 0.4))
    }

    func take(_ next: NowPlaying?) {
        let had = now != nil
        if next == nil, had, opened == nil {
            let at = position
            now = nil
            move(to: at, playing: false)
            return
        }
        now = next
        guard let next, opened == nil else { return }
        // Small differences are the network's, and following them would make the words jump.
        let drift = abs(next.positionSecs - position)
        if next.playing != playing || !next.playing || drift > 0.45 || next.key != loadedTrack {
            move(to: next.positionSecs, playing: next.playing)
        }
        // An open editor keeps its song. The next reading after it closes loads the new one.
        if !editing, next.key != loadedTrack { load(next) } else { updateRow() }
    }

    private func command(_ command: Spotify.Command, failed: String) {
        commands += 1
        let mine = commands
        Task {
            do {
                try await spotify.run(command)
                playbackError = nil
                // Spotify needs a moment before it reports what it was just told.
                try? await Task.sleep(for: .milliseconds(command == .next || command == .previous ? 450 : 900))
                if mine == commands { _ = await poll() }
            } catch let problem as Spotify.Problem {
                // Says why when Spotify does, and puts the controls back where they were.
                playbackError = problem == .failed ? failed : problem.message
                if mine == commands, let next = try? await spotify.now() { take(next) }
            } catch {}
        }
    }

    // MARK: Controls

    func togglePlay() {
        if isLocal {
            guard song?.hasTiming == true else { return }
            move(to: !playing && position >= duration - 0.2 ? 0 : position, playing: !playing)
            return
        }
        guard live != nil else { return }
        let next = !playing
        move(to: position, playing: next)
        command(next ? .play : .pause, failed: "Spotify could not be controlled. Open Spotify and try again.")
    }

    func seek(to secs: Double) {
        let next = max(0, min(duration, secs))
        move(to: next, playing: playing)
        if !isLocal { command(.seek(next), failed: "Spotify could not seek. Open Spotify and try again.") }
    }

    func skip(_ forward: Bool) {
        guard live != nil else { return }
        command(
            forward ? .next : .previous,
            failed: forward ? "Spotify could not skip to the next song." : "Spotify could not go to the previous song."
        )
    }

    /// Goes to the start of a line.
    func go(to line: LyricLine) {
        guard let time = line.timeMs else { return }
        seek(to: Double(max(0, time + offsetMs)) / 1000)
    }

    /// Plays the line being translated from its start, or the current one when none has been touched.
    func replayLine() {
        guard let line = editLine.flatMap({ song?.lines.at($0) }) ?? currentRow.flatMap({ rows.at($0)?.line }), line.timeMs != nil else { return }
        go(to: line)
        if !playing { togglePlay() }
    }
}
