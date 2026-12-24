import Foundation

/// Lyrics that were looked up before, by the app or by a widget. A song that played before then starts with its lyrics
/// instead of a wait for the libraries.
struct KeptLyrics: Sendable {
    var folder: URL = Container.caches.appending(path: "Lyrics", directoryHint: .isDirectory)
    /// Lyrics with word times do not get much better. Others may have come from a second choice while a library was down.
    var age = 30 * 86400.0
    var ageWithoutWords = 86400.0
    var most = 300

    func keeping(_ library: Library) -> Library {
        var next = library
        let renew: @Sendable (LyricsQuery) async throws -> Song = { query in
            let song = try await library.lyrics(query)
            if !song.sample, !song.lines.isEmpty { write(song, for: query) }
            return song
        }
        next.renew = renew
        next.lyrics = { query in
            if let song = read(query) { return song }
            return try await renew(query)
        }
        return next
    }

    private func file(_ query: LyricsQuery) -> URL? {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return (try? encoder.encode(query)).map { folder.appending(path: Container.fileName(String(decoding: $0, as: UTF8.self))) }
    }

    func read(_ query: LyricsQuery) -> Song? {
        guard let file = file(query), let written = try? FileManager.default.attributesOfItem(atPath: file.path)[.modificationDate] as? Date,
              let data = try? Data(contentsOf: file), let song = try? JSONDecoder().decode(Song.self, from: data) else { return nil }
        return abs(written.timeIntervalSinceNow) < (song.wordSynced ? age : ageWithoutWords) ? song : nil
    }

    private func write(_ song: Song, for query: LyricsQuery) {
        let files = FileManager.default
        guard let file = file(query), let data = try? JSONEncoder().encode(song) else { return }
        try? files.createDirectory(at: folder, withIntermediateDirectories: true)
        try? data.write(to: file, options: .atomic)
        let all = (try? files.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        guard all.count > most else { return }
        func date(_ url: URL) -> Date { (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast }
        for old in all.map({ ($0, date($0)) }).sorted(by: { $0.1 < $1.1 }).prefix(all.count - most) { try? files.removeItem(at: old.0) }
    }
}
