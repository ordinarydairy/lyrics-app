import CoreGraphics
import Observation
import SwiftUI

/// Everything the screens share.
@MainActor @Observable
final class AppModel {
    let store: SavedStore
    let prefs: Prefs
    let spotify: Spotify
    let player: Player
    let secrets: Secrets

    enum Sheet: String, Identifiable { case settings, options, saved
        var id: String { rawValue }
    }
    var sheet: Sheet?
    /// What came of files that were opened from another app.
    var notice: String?
    private(set) var cover: CGImage?
    /// The address that `cover` came from.
    @ObservationIgnored private(set) var shownCover: String?
    private var coverTheme = Theme.light
    private var coverTint: RGB?
    private var signIn: SpotifySignIn?
    var isOnScreen = false
    let listener = SongListener()
    let phoneSound = PhoneSound()
    let liveCard = LiveCard()
    /// How the song sounds, for the visualizer.
    private(set) var sound: SongSound?
    @ObservationIgnored private var soundName: String?

    init(store: SavedStore, prefs: Prefs, spotify: Spotify, player: Player, secrets: Secrets) {
        (self.store, self.prefs, self.spotify, self.player, self.secrets) = (store, prefs, spotify, player, secrets)
        phoneSound.onProblem = { [weak self] in self?.notice = $0 }
    }

    convenience init() {
        Container.bringOver()
        let store = SavedStore(), prefs = Prefs(), spotify = Spotify()
        spotify.share()
        LiveCard.clear()
        self.init(store: store, prefs: prefs, spotify: spotify, player: Player(store: store, prefs: prefs, spotify: spotify, library: KeptLyrics().keeping(Engine.shared)), secrets: .keychain)
    }

    var theme: Theme {
        .chosen(prefs.appearance, cover: coverTheme, tint: coverTint)
    }
    /// What is chosen or in use in the menus: a color from the cover, or indigo without one.
    var accent: Color { Color(menuAccent) }
    var accentSoft: Color { Color(menuPaper.mixed(menuAccent, 0.13)) }
    private var menuPaper: RGB { theme.isDark ? RGB(hex: 0x2c2c2e) : RGB(hex: 0xffffff) }
    private var menuAccent: RGB {
        let color = coverTint ?? Theme.indigo, tint = theme.isDark ? color.brightened : color
        return tint.readable(on: menuPaper, menuPaper.mixed(tint, 0.2), min: 4.5)
    }
    var scheme: ColorScheme { theme.isDark ? .dark : .light }

    var coverUrl: String? { (player.isElsewhere ? nil : player.live?.coverUrl) ?? player.song?.coverUrl }

    func loadCover() async {
        let wanted = coverUrl
        let image = await Covers.shared.image(wanted)
        guard !Task.isCancelled, wanted == coverUrl else { return }
        show(cover: image)
        shownCover = wanted
    }

    func show(cover image: CGImage?) {
        cover = image
        coverTheme = image.flatMap(Theme.cover) ?? .light
        coverTint = image.flatMap(Theme.tint)
    }

    /// The song whose sound the visualizer needs. The one Spotify plays comes before its lyrics do.
    private var soundSong: (title: String, artist: String, duration: Double?)? {
        guard prefs.visualizer else { return nil }
        if isFollowing, let live = player.live { return (live.title, live.artist, live.durationSecs) }
        return player.song.map { ($0.title, $0.artist, $0.durationSecs) }
    }
    /// The lyrics that show where the beat is, once they are those of that song.
    private var soundLyrics: Song? { player.loading ? nil : player.song }

    var soundKey: String? {
        soundSong.map { "\($0.title) \($0.artist) \(soundLyrics.map { "\($0.source) \($0.id)" } ?? "") \(player.offsetMs)" }
    }

    func loadSound() async {
        let wanted = soundKey
        guard let song = soundSong else { return (sound, soundName) = (nil, nil) }
        let name = "\(song.title) \(song.artist)"
        // The bars go on while only the lyrics change.
        if name != soundName { (sound, soundName) = (nil, name) }
        let found = await SongSamples.shared.sound(title: song.title, artist: song.artist, duration: song.duration)
        guard !Task.isCancelled, wanted == soundKey else { return }
        sound = soundLyrics.flatMap { found?.aligned(to: $0.lines, offsetMs: player.offsetMs) } ?? found
    }

    // MARK: Listening

    /// Only while the bars are on screen and Spotify plays, so the microphone is never on for nothing.
    var shouldListen: Bool { isOnScreen && prefs.visualizer && prefs.listens && player.playing && isFollowing && !player.editing && !phoneSound.isOn }

    /// True when the lyrics on screen are those of the song Spotify plays.
    private var isFollowing: Bool { player.live != nil && !player.isElsewhere }

    /// The bars for the sound itself, or nil when Verse cannot hear it.
    var liveHeights: [Double]? { isFollowing ? phoneSound.heights ?? listener.heights : nil }

    /// Says so when iOS keeps the sound of Spotify to itself.
    func checkPhoneSound() async {
        guard phoneSound.isOn, player.playing, isFollowing else { return }
        try? await Task.sleep(for: .seconds(10))
        guard !Task.isCancelled, !phoneSound.isAnything else { return }
        phoneSound.stop()
        notice = "iOS gives Verse only silence while Spotify plays, so the visualizer uses the song's sample." + (PhoneSound.way == .sharing ? " Try again and choose the whole screen." : "")
    }

    func changeListening(_ on: Bool) async {
        guard on else { return prefs.listens = false }
        prefs.listens = await SongListener.mayListen()
        if !prefs.listens { notice = "Verse may not use the microphone. You can allow it in the iPhone's Settings, under Apps, Verse." }
    }

    // MARK: Spotify

    func logIn() {
        // A new try takes the place of one the listener walked away from.
        signIn = SpotifySignIn { [weak self] result in
            guard let self else { return }
            signIn = nil
            switch result {
            case .success(let session):
                spotify.connect(session)
                player.watch(true)
                Platform.refreshWidgets()
            case .failure(let failure): notice = failure.message
            }
        }
        signIn?.start()
    }

    func logOut() {
        spotify.disconnect()
        player.watch(false)
        phoneSound.stop()
        liveCard.stop()
        Platform.refreshWidgets()
    }

    func finishLogIn(_ url: URL) { _ = signIn?.open(url) }

    /// Saves translations from files the listener picked or opened.
    func upload(_ urls: [URL]) async throws -> String {
        let files = try urls.map { url in
            let isOutside = url.startAccessingSecurityScopedResource()
            defer { if isOutside { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else { throw Failure("Those files could not be read.") }
            return LyricFile(path: url.lastPathComponent, data: data)
        }
        let current = player.song.map { SongRef(title: $0.title, artist: $0.artist, source: $0.source, id: $0.id) }
        let result = try await Importer(store: store, library: player.library).run(files, current: current)
        if !player.editing {
            if let key = player.song?.savedKey { player.savedChanged(key) } else if let live = player.live { player.load(live) }
        }
        return result.note
    }
}
