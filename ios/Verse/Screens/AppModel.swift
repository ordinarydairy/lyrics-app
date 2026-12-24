import CoreGraphics
import ImageIO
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

    enum Sheet: String, Identifiable { case settings, options, search, saved
        var id: String { rawValue }
    }
    var sheet: Sheet?
    /// What came of files that were opened from another app.
    var notice: String?
    private(set) var cover: CGImage?
    private var coverTheme = Theme.light
    private var coverTint: RGB?
    private var signIn: SpotifySignIn?

    init(store: SavedStore, prefs: Prefs, spotify: Spotify, player: Player, secrets: Secrets) {
        (self.store, self.prefs, self.spotify, self.player, self.secrets) = (store, prefs, spotify, player, secrets)
    }

    convenience init() {
        let store = SavedStore(), prefs = Prefs(), spotify = Spotify()
        self.init(store: store, prefs: prefs, spotify: spotify, player: Player(store: store, prefs: prefs, spotify: spotify), secrets: .keychain)
    }

    var theme: Theme {
        let theme: Theme = switch prefs.appearance {
        case .cover: coverTheme
        case .light: .light
        case .dark: .dark
        }
        return theme.tinted(coverTint ?? Theme.indigo)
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
    }

    func show(cover image: CGImage?) {
        cover = image
        coverTheme = image.flatMap(Theme.cover) ?? .light
        coverTint = image.flatMap(Theme.tint)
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
            case .failure(let failure): notice = failure.message
            }
        }
        signIn?.start()
    }

    func logOut() {
        spotify.disconnect()
        player.watch(false)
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

/// Album covers, kept while the app runs.
actor Covers {
    static let shared = Covers()
    private final class Box { let image: CGImage; init(_ image: CGImage) { self.image = image } }
    private let kept = NSCache<NSString, Box>()

    init() { kept.countLimit = 80 }

    func image(_ address: String?) async -> CGImage? {
        guard let address, !address.isEmpty else { return nil }
        if let box = kept.object(forKey: address as NSString) { return box.image }
        // iOS refuses plain http, and every library also serves its covers over https.
        let secure = address.hasPrefix("http://") ? "https://" + address.dropFirst(7) : address
        guard let url = URL(string: secure), let (data, _) = try? await URLSession.shared.data(from: url),
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 400,
              ] as CFDictionary) else { return nil }
        kept.setObject(Box(image), forKey: address as NSString)
        return image
    }
}
