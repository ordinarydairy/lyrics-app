import Foundation
import Observation

/// The saved songs, one file each, and what was chosen for each Spotify track.
@MainActor @Observable
final class SavedStore {
    private(set) var summaries: [SavedSummary] = []
    /// Set when a song could not be written, which means the phone is out of room.
    var writeFailed = false

    @ObservationIgnored private var songs: [String: SavedSong] = [:]
    @ObservationIgnored private let folder: URL
    @ObservationIgnored let defaults: UserDefaults
    /// The widgets look songs up while the app may be saving them, so their changes stay in memory.
    @ObservationIgnored private let isReadOnly: Bool

    private static let overridePrefix = "verse.savedOverride."
    private static let library = "library"

    init(folder: URL? = nil, defaults: UserDefaults = Container.defaults, isReadOnly: Bool = false) {
        self.isReadOnly = isReadOnly
        self.folder = folder ?? Container.songs
        self.defaults = defaults
        try? FileManager.default.createDirectory(at: self.folder, withIntermediateDirectories: true)
        let files = (try? FileManager.default.contentsOfDirectory(at: self.folder, includingPropertiesForKeys: nil)) ?? []
        for file in files where file.pathExtension == "json" {
            guard let key = file.deletingPathExtension().lastPathComponent.removingPercentEncoding,
                  let data = try? Data(contentsOf: file),
                  let song = try? Coding.decoder.decode(SavedSong.self, from: data) else { continue }
            songs[key] = song.cleaned
        }
        list()
    }

    // MARK: Songs

    subscript(key: String) -> SavedSong? { songs[key] }

    func write(_ song: SavedSong, for key: String) {
        guard songs[key] != song else { return }
        do {
            if !isReadOnly { try Coding.encoder.encode(song).write(to: file(key), options: .atomic) }
            songs[key] = song
        } catch {
            writeFailed = true
        }
        list()
    }

    func delete(_ keys: [String]) {
        for key in keys {
            songs[key] = nil
            try? FileManager.default.removeItem(at: file(key))
            for (name, value) in defaults.dictionaryRepresentation() where name.hasPrefix(Self.overridePrefix) && value as? String == key {
                defaults.removeObject(forKey: name)
            }
        }
        list()
    }

    private func file(_ key: String) -> URL {
        let name = key.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(.init(charactersIn: "._-"))) ?? key
        return folder.appending(path: name + ".json", directoryHint: .notDirectory)
    }

    private var records: [(key: String, song: SavedSong)] {
        songs.filter { $0.value.hasTranslation }.map { ($0.key, $0.value.named(by: $0.key)) }.sorted { $0.key < $1.key }
    }

    private func list() {
        let next = records.compactMap { key, song -> SavedSummary? in
            guard let source = song.source, !source.isEmpty, let id = song.id, !id.isEmpty else { return nil }
            return SavedSummary(
                key: key,
                source: source,
                id: id,
                title: song.title?.filled?.trimmed ?? "Saved translation",
                artist: (song.artist ?? "").trimmed,
                language: song.language,
                timing: song.timing.kind
            )
        }.sorted {
            let order = $0.title.localizedStandardCompare($1.title)
            return order == .orderedSame ? $0.artist.localizedStandardCompare($1.artist) == .orderedAscending : order == .orderedAscending
        }
        if next != summaries { summaries = next }
    }

    // MARK: Finding the save for a song

    private static let separators = Pattern("[/,&·•]+")
    private static let spaces = Pattern("\\s+")
    private static func plain(_ text: String?) -> String {
        (text ?? "").lowercased().replacing(separators, with: " ").replacing(spaces, with: " ").trimmed
    }

    func find(title: String, artist: String, trackId: String?) -> SavedSong? {
        if let trackId {
            if usesLibrary(trackId) { return nil }
            if let chosen = override(trackId) { return chosen }
            if let same = records.first(where: { $0.song.trackId == trackId }) { return same.song }
        }
        let title = Self.plain(title), artist = Self.plain(artist)
        guard !title.isEmpty else { return nil }
        return records.first { _, song in
            guard Self.plain(song.title) == title else { return false }
            let saved = Self.plain(song.artist)
            return artist.isEmpty || saved.isEmpty || saved.contains(artist) || artist.contains(saved)
        }?.song
    }

    // MARK: What was chosen for a track

    func choose(_ key: String, for trackId: String) { defaults.set(key, forKey: Self.overridePrefix + trackId) }
    /// Shows library lyrics for this track, although saved ones exist.
    func chooseLibrary(_ trackId: String) { choose(Self.library, for: trackId) }
    func usesLibrary(_ trackId: String) -> Bool { defaults.string(forKey: Self.overridePrefix + trackId) == Self.library }
    func clearChoice(_ trackId: String) { defaults.removeObject(forKey: Self.overridePrefix + trackId) }

    private func override(_ trackId: String) -> SavedSong? {
        guard let key = defaults.string(forKey: Self.overridePrefix + trackId) else { return nil }
        guard let saved = songs[key], saved.hasTranslation else {
            clearChoice(trackId)
            return nil
        }
        return saved.named(by: key)
    }

    func remember(track trackId: String, for song: SavedSong) {
        guard let source = song.source, let id = song.id, song.trackId != trackId else { return }
        var next = song
        next.trackId = trackId
        write(next, for: SavedSong.key(source: source, id: id))
    }

    /// Keeps what a loaded song knows about timing with the saved one, so it can be followed later without a connection.
    func rememberTiming(_ key: String, from song: Song) {
        guard let saved = songs[key] else { return }
        let same = song.lines.count == saved.lines.count && key == SavedSong.key(source: song.source, id: song.id)
        var next = saved
        if !(saved.originals ?? []).contains(where: { !$0.isEmpty }) { next.originals = same ? song.lines.map(\.original) : nil }
        if (saved.times ?? []).isEmpty { next.times = same ? song.lines.map(\.timeMs) : nil }
        if let originals = next.originals, let times = next.times, let found = Lyrics.words(originals, times, from: song.lines),
           found.compactMap({ $0 }).count > (saved.words ?? []).compactMap({ $0 }).count {
            next.words = found
        }
        next.durationSecs = saved.durationSecs ?? song.durationSecs
        if saved.album.isBlank { next.album = song.album.filled }
        if saved.coverUrl.isBlank { next.coverUrl = song.coverUrl }
        write(next, for: key)
    }

    // MARK: Saving what the listener wrote

    /// Saves the song's translation and returns the key it is stored under.
    func save(_ song: Song, language: String?, trackId: String?) -> String {
        let prev = song.savedKey.flatMap { key in songs[key]?.named(by: key) }
        var source = prev?.source ?? song.source
        var id = prev?.id ?? song.id
        if prev == nil, songs[SavedSong.key(source: source, id: id)]?.hasTranslation == true {
            // Library lyrics are on screen while a saved version exists. Keep that one, and save this beside it.
            let base = "\(song.source)-\(song.id)"
            source = "upload"
            id = base
            var n = 2
            while songs[SavedSong.key(source: source, id: id)] != nil {
                id = "\(base)-\(n)"
                n += 1
            }
        }
        let originals = song.lines.map(\.original), times = song.lines.map(\.timeMs)
        let key = SavedSong.key(source: source, id: id)
        write(SavedSong(
            lines: song.lines.map(\.translation),
            language: prev?.language ?? language,
            translator: prev?.translator,
            title: song.title,
            artist: song.artist,
            source: source,
            id: id,
            trackId: trackId ?? prev?.trackId,
            originals: originals,
            times: times,
            words: Lyrics.words(originals, times, from: song.lines + (prev?.lyricLines ?? [])),
            durationSecs: song.durationSecs ?? prev?.durationSecs,
            album: song.album.filled ?? prev?.album,
            coverUrl: song.coverUrl ?? prev?.coverUrl
        ), for: key)
        return key
    }

    /// What is saved for a song before it is edited. `restore` puts that back and removes the save the edit made.
    struct Checkpoint {
        var key: String?
        var song: SavedSong?
        var trackId: String?
        var choice: String?
    }

    func checkpoint(_ key: String?, trackId: String?) -> Checkpoint {
        Checkpoint(key: key, song: key.flatMap { songs[$0] }, trackId: trackId, choice: trackId.flatMap { defaults.string(forKey: Self.overridePrefix + $0) })
    }

    func restore(_ point: Checkpoint, made: String?) {
        if let made, made != point.key { delete([made]) }
        if let key = point.key, let song = point.song { write(song, for: key) }
        guard let trackId = point.trackId else { return }
        if let choice = point.choice { choose(choice, for: trackId) } else { clearChoice(trackId) }
    }
}
