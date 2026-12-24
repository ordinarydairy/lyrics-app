import Foundation

/// Word times in a saved song, stored as [start, length, text] to keep files small.
struct SavedWord: Codable, Equatable {
    var time: Int
    var length: Int
    var text: String

    init(_ word: LyricWord, shift: Int = 0) {
        time = max(0, word.timeMs + shift)
        length = word.durationMs
        text = word.text
    }

    init(from decoder: Decoder) throws {
        var list = try decoder.unkeyedContainer()
        time = Int(try list.decode(Double.self).rounded())
        length = Int(try list.decode(Double.self).rounded())
        text = try list.decode(String.self)
    }

    func encode(to encoder: Encoder) throws {
        var list = encoder.unkeyedContainer()
        try list.encode(time)
        try list.encode(length)
        try list.encode(text)
    }

    var word: LyricWord { LyricWord(timeMs: time, durationMs: length, text: text) }
}

enum TimingKind { case word, line, none

    var name: String {
        switch self {
        case .word: "Word timing"
        case .line: "Line timing"
        case .none: "No timing"
        }
    }
}

/// A translation kept on this phone. The JSON is the same as the web app's, so files move between the two.
struct SavedSong: Codable, Equatable {
    var lines: [String?]
    var language: String?
    var translator: String?
    var title: String?
    var artist: String?
    var source: String?
    var id: String?
    var trackId: String?
    var originals: [String]?
    var times: [Int?]?
    var words: [[SavedWord]?]?
    var durationSecs: Double?
    var album: String?
    var coverUrl: String?

    static let prefix = "verse.translation."

    static func key(source: String, id: String) -> String { "\(prefix)\(source).\(id)" }

    var hasTranslation: Bool { lines.contains { !$0.isBlank } }

    /// True when the song has its own lyrics and line times, so it needs nothing from a library.
    var hasTiming: Bool {
        (originals ?? []).contains { !$0.isEmpty } && (times ?? []).contains { $0 != nil }
    }

    /// How closely the song can be followed. `sung` leaves out blank and instrumental lines.
    var timing: (kind: TimingKind, timed: Int, sung: Int) {
        let sung = (originals ?? []).filter { !Instrumental.isInstrumental($0) }.count
        let timed = (words ?? []).filter { !($0 ?? []).isEmpty }.count
        let kind: TimingKind = timed > 0 ? .word : (times ?? []).contains { $0 != nil } ? .line : .none
        return (kind, timed, sung)
    }

    var lyricLines: [LyricLine] {
        lines.enumerated().map { i, translation in
            LyricLine(timeMs: times?.at(i) ?? nil, original: originals?.at(i) ?? "", translation: translation, words: wordsAt(i))
        }
    }

    func wordsAt(_ i: Int) -> [LyricWord]? { (words?.at(i) ?? nil)?.map(\.word) }

    private static let tag = Pattern("^\\[[A-Za-z][A-Za-z0-9_-]*:[^\\]]*\\]$")

    /// Early versions saved file tags as lyric lines.
    var cleaned: SavedSong {
        var next = self
        next.lines = lines.map { line in line.flatMap { $0.trimmed.matches(Self.tag) ? nil : $0 } }
        next.originals = originals?.map { $0.trimmed.matches(Self.tag) ? "" : $0 }
        return next
    }

    /// Older saves have no source and id of their own, but their key does.
    func named(by key: String) -> SavedSong {
        let rest = key.hasPrefix(Self.prefix) ? String(key.dropFirst(Self.prefix.count)) : ""
        let dot = rest.firstIndex(of: ".")
        var next = self
        if source.isBlank { next.source = dot.map { String(rest[..<$0]) } ?? rest }
        if id.isBlank { next.id = dot.map { String(rest[rest.index(after: $0)...]) } ?? "" }
        return next
    }

    /// The song to show. What Spotify says about it wins over what was saved.
    func song(now: Meta? = nil) -> Song? {
        guard let source, !source.isEmpty, let id, !id.isEmpty else { return nil }
        let count = max(originals?.count ?? 0, lines.count, times?.count ?? 0)
        var shown: [LyricLine] = []
        for i in 0..<count {
            let original = originals?.at(i) ?? ""
            let translation = lines.at(i) ?? nil
            let time = times?.at(i) ?? nil
            if original.isEmpty, translation.isBlank, time == nil { continue }
            shown.append(LyricLine(timeMs: time, original: original, translation: translation, words: wordsAt(i)))
        }
        guard !shown.isEmpty else { return nil }
        let has = shown.contains { !$0.translation.isBlank }
        return Song(
            id: id,
            source: source,
            title: now?.title?.filled ?? title?.filled ?? "Saved translation",
            artist: now?.artist?.filled ?? artist ?? "",
            album: now?.album?.filled ?? album ?? "",
            durationSecs: now?.durationSecs ?? durationSecs,
            coverUrl: now?.coverUrl ?? coverUrl,
            translator: has ? translator?.filled?.trimmed ?? "Your translation" : nil,
            translationLanguage: has ? language : nil,
            translationKind: has ? "human" : "none",
            synced: shown.contains { $0.timeMs != nil },
            wordSynced: shown.contains(where: \.hasWords),
            lines: shown,
            sample: source == "sample",
            savedKey: Self.key(source: source, id: id)
        )
    }

    struct Meta {
        var title: String?
        var artist: String?
        var album: String?
        var durationSecs: Double?
        var coverUrl: String?

        init(_ now: NowPlaying) {
            (title, artist, album, durationSecs, coverUrl) = (now.title, now.artist, now.album, now.durationSecs, now.coverUrl)
        }
        init(_ song: Song) {
            (title, artist, album, durationSecs, coverUrl) = (song.title, song.artist, song.album, song.durationSecs, song.coverUrl)
        }
    }
}

struct SavedSummary: Identifiable, Equatable, Hashable {
    var key: String
    var source: String
    var id: String
    var title: String
    var artist: String
    var language: String?
    var timing: TimingKind
}

extension Array {
    func at(_ index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}

/// How saved translations and library lyrics fit together.
enum Lyrics {
    private static let spaces = Pattern("\\s+")

    /// Compares lyrics by their letters, so spacing and capitals do not matter.
    private static func letters(_ text: String) -> String {
        text.lowercased().replacing(spaces, with: "")
    }

    /// Word times from `from` for lines with the same text at about the same time. Nil when there are none.
    static func words(_ originals: [String], _ times: [Int?], from: [LyricLine]) -> [[SavedWord]?]? {
        let timed: [(at: Int, key: String, words: [LyricWord])] = from.compactMap { line in
            guard let at = line.timeMs, let words = line.words, !words.isEmpty else { return nil }
            let key = letters(line.original)
            return letters(words.map(\.text).joined()) == key ? (at, key, words) : nil
        }
        let found: [[SavedWord]?] = originals.enumerated().map { i, original in
            let key = letters(original)
            guard let at = times.at(i) ?? nil, !key.isEmpty else { return nil }
            var best: (at: Int, key: String, words: [LyricWord])?
            for line in timed where line.key == key && abs(line.at - at) <= 1500 {
                if best.map({ abs(line.at - at) < abs($0.at - at) }) ?? true { best = line }
            }
            // The words move with their line, so they start when the saved line does.
            return best.map { best in best.words.map { SavedWord($0, shift: at - best.at) } }
        }
        return found.contains { $0 != nil } ? found : nil
    }

    static func languageMatches(_ found: String?, _ wanted: String) -> Bool {
        guard let found, !found.isEmpty, found != "und" else { return false }
        func base(_ code: String) -> Substring { code.lowercased().split(separator: "-").first ?? "" }
        return base(found) == base(wanted)
    }

    /// Hides a translation in another language than the one that was asked for.
    static func forLanguage(_ song: Song, _ lang: String) -> Song {
        guard song.isTranslated, let found = song.translationLanguage, !found.isEmpty, !languageMatches(found, lang) else { return song }
        var next = song
        next.lines = song.lines.map { line in
            var line = line
            line.translation = nil
            return line
        }
        next.translationKind = "none"
        next.translator = nil
        next.translationLanguage = nil
        return next
    }

    /// Puts values that belong to `times` on the song's lines, by time where there is one.
    static func aligned<Value>(_ song: Song, _ times: [Int?]?, _ values: [Value?], fallback: (Int) -> Value?) -> [Value?] {
        guard let times, !times.isEmpty else {
            return song.lines.indices.map { (values.at($0) ?? nil) ?? fallback($0) }
        }
        var used = Set<Int>()
        return song.lines.enumerated().map { i, line in
            if let at = line.timeMs {
                var best: (index: Int, delta: Int)?
                for (j, time) in times.enumerated() where !used.contains(j) {
                    guard let time else { continue }
                    let delta = abs(time - at)
                    if delta < best?.delta ?? .max { best = (j, delta) }
                }
                if let best, best.delta <= 80 {
                    used.insert(best.index)
                    return (values.at(best.index) ?? nil) ?? fallback(i)
                }
            }
            return (values.at(i) ?? nil) ?? fallback(i)
        }
    }

    /// Puts a saved translation on a song. The saved lines and times win when there are any; the song then only
    /// adds word times the save lacks. Older saves without times go on the song's own lines.
    static func applying(_ saved: SavedSong?, to song: Song) -> Song {
        guard let saved else { return song }
        if saved.hasTiming, var own = saved.song(now: .init(song)) {
            let extra = words(own.lines.map(\.original), own.lines.map(\.timeMs), from: song.lines)
            for i in own.lines.indices where !own.lines[i].hasWords {
                own.lines[i].words = (extra?.at(i) ?? nil)?.map(\.word)
            }
            own.wordSynced = own.lines.contains(where: \.hasWords)
            return own
        }
        if (saved.times ?? []).isEmpty, saved.lines.count != song.lines.count { return song }
        let translations = aligned(song, saved.times, saved.lines) { saved.lines.at($0) ?? nil }
        let originals: [String] = (saved.originals ?? []).isEmpty
            ? song.lines.map(\.original)
            : aligned(song, saved.times, saved.originals!) { song.lines.at($0)?.original }.map { $0 ?? "" }
        let kept = words(originals, song.lines.map(\.timeMs), from: saved.lyricLines)
        var next = song
        for i in next.lines.indices {
            let was = song.lines[i]
            let original = originals[i].isEmpty ? was.original : originals[i]
            next.lines[i].original = original
            next.lines[i].translation = translations[i].isBlank ? nil : translations[i]
            next.lines[i].words = original == was.original && was.hasWords ? was.words : (kept?.at(i) ?? nil)?.map(\.word)
        }
        let has = next.lines.contains { $0.translation != nil }
        next.wordSynced = song.wordSynced || next.lines.contains(where: \.hasWords)
        next.savedKey = saved.source.flatMap { source in saved.id.map { SavedSong.key(source: source, id: $0) } }
        next.translationKind = has ? "human" : "none"
        next.translator = has ? saved.translator?.filled?.trimmed ?? "Your translation" : nil
        next.translationLanguage = has ? saved.language ?? song.translationLanguage : nil
        return next
    }

    /// The song with new translation lines, credited to the listener until a saved credit says otherwise.
    static func translated(_ song: Song, _ lines: [String?], language: String?) -> Song {
        var next = song
        for i in next.lines.indices { next.lines[i].translation = (lines.at(i) ?? nil)?.filled }
        let has = next.lines.contains { $0.translation != nil }
        next.translationKind = has ? "human" : "none"
        next.translator = has ? "Your translation" : nil
        next.translationLanguage = has ? language ?? song.translationLanguage : nil
        return next
    }

    /// Names the translator when there is one. A credit that already says it is a translation stays as written.
    static func credit(_ song: Song) -> String {
        guard let credit = song.translator?.filled?.trimmed else { return "Human translation" }
        if song.sample || credit.matches(saysTranslation) { return credit }
        return "Translated by \(credit)"
    }
    private static let saysTranslation = Pattern("translat|翻译|翻譯|訳|번역", ignoreCase: true)

    static func savedFits(_ title: String?, _ artist: String?, _ now: NowPlaying) -> Bool {
        let title = (title ?? "").trimmed.lowercased(), nowTitle = now.title.trimmed.lowercased()
        guard !title.isEmpty, title == nowTitle else { return false }
        let artist = (artist ?? "").trimmed.lowercased(), nowArtist = now.artist.trimmed.lowercased()
        return artist.isEmpty || nowArtist.isEmpty || artist.contains(nowArtist) || nowArtist.contains(artist)
    }

    private static let notLetters = Pattern("[^\\p{L}\\p{N}]+")

    /// Whether a library song can be the one in Spotify, by length, artist and title.
    static func songFits(_ song: Song, _ now: NowPlaying) -> Bool {
        if let a = song.durationSecs, let b = now.durationSecs, a > 0, b > 0, abs(a - b) > 3, abs(a - b) / max(a, b) > 0.12 { return false }
        let artist = song.artist.trimmed.lowercased(), nowArtist = now.artist.trimmed.lowercased()
        if !artist.isEmpty, !nowArtist.isEmpty, !artist.contains(nowArtist), !nowArtist.contains(artist) {
            let parts = artist.split(whereSeparator: { "/,&".contains($0) }).map { String($0).trimmed }.filter { !$0.isEmpty }
            if !parts.contains(where: { nowArtist.contains($0) || $0.contains(nowArtist) }) { return false }
        }
        let title = song.title.lowercased().replacing(notLetters, with: "")
        let nowTitle = now.title.lowercased().replacing(notLetters, with: "")
        if !title.isEmpty, !nowTitle.isEmpty, !title.contains(nowTitle), !nowTitle.contains(title) {
            guard let a = song.durationSecs, let b = now.durationSecs, abs(a - b) <= 1 else { return false }
        }
        return true
    }
}
