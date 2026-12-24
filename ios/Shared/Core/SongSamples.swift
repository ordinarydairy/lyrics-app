import Foundation

/// The half minute of a song that Apple Music plays as a sample. The visualizer moves with it, because iOS does not
/// let an app hear Spotify.
actor SongSamples {
    static let shared = SongSamples()

    struct Track: Decodable {
        var trackName: String?
        var artistName: String?
        var trackTimeMillis: Double?
        var previewUrl: String?
    }
    private struct Found: Decodable { var results: [Track] }

    private var kept: [String: SongSound] = [:]
    private var missing: Set<String> = []
    private let folder = URL.cachesDirectory.appending(path: "Song sounds", directoryHint: .isDirectory)

    /// How a song sounds, or nil when Apple Music does not have it.
    func sound(title: String, artist: String, duration: Double?) async -> SongSound? {
        guard let duration, duration > 0, !title.isEmpty else { return nil }
        let name = "\(title)\n\(artist)\n\(Int(duration))"
        if let sound = kept[name] { return sound }
        if missing.contains(name) { return nil }
        let file = folder.appending(path: Self.fileName(name))
        if let data = try? Data(contentsOf: file), let sound = try? PropertyListDecoder().decode(SongSound.self, from: data) {
            kept[name] = sound
            return sound
        }
        do {
            guard let address = try await sample(title, artist, duration), let url = URL(string: address) else {
                missing.insert(name)
                return nil
            }
            let (download, _) = try await URLSession.shared.download(from: url)
            // The name tells the reader what kind of sound it is.
            let copy = URL.temporaryDirectory.appending(path: UUID().uuidString + "." + url.pathExtension)
            try FileManager.default.moveItem(at: download, to: copy)
            defer { try? FileManager.default.removeItem(at: copy) }
            guard let sound = try SoundReader.read(copy) else { return nil }
            kept[name] = sound
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try PropertyListEncoder().encode(sound).write(to: file)
            return sound
        } catch {
            return nil
        }
    }

    private static func fileName(_ name: String) -> String {
        // FNV-1a, since Swift's own hash is different each time the app starts.
        String(name.utf8.reduce(0xcbf2_9ce4_8422_2325 as UInt64) { ($0 ^ UInt64($1)) &* 0x100_0000_01b3 }, radix: 16)
    }

    private func sample(_ title: String, _ artist: String, _ duration: Double) async throws -> String? {
        // Each country has its own shop, and songs from Asia often keep their own titles only at home.
        var shops = ["US", "JP", "TW"]
        if let home = Locale.current.region?.identifier, home.count == 2 { shops = [home] + shops.filter { $0 != home } }
        for shop in shops {
            var address = URLComponents(string: "https://itunes.apple.com/search")!
            address.queryItems = [
                .init(name: "term", value: "\(title) \(artist)"), .init(name: "entity", value: "song"),
                .init(name: "limit", value: "20"), .init(name: "country", value: shop),
            ]
            let (data, response) = try await URLSession.shared.data(from: address.url!)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure("busy") }
            if let best = Self.best(try JSONDecoder().decode(Found.self, from: data).results, title, artist, duration) { return best.previewUrl }
        }
        return nil
    }

    /// The same recording. Remixes and live versions have the same name but another length.
    static func best(_ tracks: [Track], _ title: String, _ artist: String, _ duration: Double) -> Track? {
        func same(_ a: String, _ b: String) -> Bool {
            let a = plain(a), b = plain(b)
            return !a.isEmpty && !b.isEmpty && (a.contains(b) || b.contains(a))
        }
        let artists = artist.split(separator: ",").map(String.init)
        return tracks.compactMap { track -> (track: Track, score: Double)? in
            guard track.previewUrl != nil, let length = track.trackTimeMillis else { return nil }
            let off = abs(length / 1000 - duration)
            let isTitle = same(track.trackName ?? "", title), isArtist = artists.contains { same(track.artistName ?? "", $0) }
            // One of the names can be written in another alphabet. Then the length has to agree closely.
            guard isTitle || isArtist, off < (isTitle && isArtist ? 2.5 : 1) else { return nil }
            return (track, off + (isTitle ? 0 : 4) + (isArtist ? 0 : 2))
        }.min { $0.score < $1.score }?.track
    }

    private static let extras = Pattern("[(\\[（【].*?[)\\]）】]| - .*$")
    private static let marks = Pattern("[^\\p{L}\\p{N}]+")
    private static func plain(_ text: String) -> String {
        text.replacing(extras, with: "").folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil).replacing(marks, with: "")
    }
}
