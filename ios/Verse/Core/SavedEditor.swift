import Foundation
import Observation

/// Edits one saved song: its original lyrics, translation, language and credit. Changes are saved as they are made.
@MainActor @Observable
final class SavedEditor {
    let key: String
    private(set) var song: SavedSong
    /// Goes up when the whole song is replaced, so that the fields show the new text.
    private(set) var revision = 0
    @ObservationIgnored private let store: SavedStore
    @ObservationIgnored private let start: SavedSong
    /// The lines that word times are taken from. A line that is changed back gets its word times back too.
    @ObservationIgnored private var timed: [LyricLine]
    @ObservationIgnored private var saving: Task<Void, Never>?
    @ObservationIgnored var changed: (String) -> Void = { _ in }

    init?(_ key: String, in store: SavedStore) {
        guard var song = store[key]?.named(by: key) else { return nil }
        let count = max(song.lines.count, song.originals?.count ?? 0)
        song.lines += [String?](repeating: nil, count: count - song.lines.count)
        song.originals = (song.originals ?? []) + [String](repeating: "", count: count - (song.originals?.count ?? 0))
        (self.key, self.store, self.song, start, timed) = (key, store, song, song, song.lyricLines)
    }

    var isChanged: Bool { song != start }
    /// The lines worth showing: everything but blanks and breaks.
    var shown: [Int] {
        song.lines.indices.filter { i in
            let original = song.originals?.at(i) ?? ""
            return !Instrumental.isInstrumental(original) || (original.isEmpty && !song.lines[i].isBlank)
        }
    }
    var toFill: [Int] { shown.filter { song.lines[$0].isBlank } }

    func set(translation: String, at i: Int) { edit { $0.lines[i] = translation.filled } }
    func set(original: String, at i: Int) {
        edit { $0.originals?[i] = original }
        if let originals = song.originals, let times = song.times { song.words = Lyrics.words(originals, times, from: timed) }
    }
    func set(language: String?) { edit { $0.language = language } }
    func set(translator: String) { edit { $0.translator = translator.filled } }

    /// Takes the lines from a TTML file, with its language and credit. A file without a translation can still add word times.
    func replace(with file: TtmlFile) throws -> String {
        let isTranslated = file.lines.contains { !$0.translation.isBlank }, isWorded = file.lines.contains(where: \.hasWords)
        if isTranslated, file.lines.contains(where: { $0.timeMs != nil }) {
            timed = file.lines
            edit { song in
                song.lines = file.lines.map(\.translation)
                song.originals = file.lines.map(\.original)
                song.times = file.lines.map(\.timeMs)
                song.words = Lyrics.words(song.originals!, song.times!, from: file.lines)
                song.language = file.language ?? song.language
                song.translator = file.translator ?? song.translator
            }
            revision += 1
            return "The lines were replaced."
        }
        if isWorded, let originals = song.originals, let times = song.times, let words = Lyrics.words(originals, times, from: file.lines + timed),
           Lyrics.words(originals, times, from: file.lines) != nil {
            timed = file.lines + timed
            edit { $0.words = words }
            return "Word timing was added. The translation was not changed."
        }
        throw Failure(isTranslated || isWorded ? "That TTML file's times do not match this song." : "That TTML file has no translation or word timing.")
    }

    func undo() {
        song = start
        timed = start.lyricLines
        revision += 1
        save()
    }

    private func edit(_ change: (inout SavedSong) -> Void) {
        change(&song)
        saving?.cancel()
        saving = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(500))
            if !Task.isCancelled { self?.save() }
        }
    }

    func save() {
        saving?.cancel()
        // A song without any translation would vanish from the list, so the last words stay until there are others.
        guard store[key] != nil, song.hasTranslation else { return }
        var next = song
        next.translator = next.translator?.trimmed
        guard store[key]?.named(by: key) != next else { return }
        store.write(next, for: key)
        changed(key)
    }
}
