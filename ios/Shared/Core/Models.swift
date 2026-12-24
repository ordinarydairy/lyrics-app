import Foundation

struct LyricWord: Codable, Equatable {
    var timeMs: Int
    var durationMs: Int
    var text: String

    var endMs: Int { timeMs + durationMs }
}

struct LyricLine: Codable, Equatable {
    var timeMs: Int?
    var original: String
    var translation: String?
    var words: [LyricWord]?

    var hasWords: Bool { !(words ?? []).isEmpty }
}

struct Song: Codable, Equatable {
    var id: String
    var source: String
    var title: String
    var artist: String
    var album: String
    var durationSecs: Double?
    var coverUrl: String?
    var translator: String?
    var translationLanguage: String?
    var translationKind: String
    var synced: Bool
    var wordSynced: Bool
    var lines: [LyricLine]
    var sample: Bool
    /// The saved translation these lyrics come from, when there is one.
    var savedKey: String?

    var isTranslated: Bool { translationKind == "human" }
    var hasTiming: Bool { lines.contains { $0.timeMs != nil } }
}

struct TrackHit: Codable, Equatable, Identifiable {
    var id: String
    var source: String
    var title: String
    var artist: String
    var album: String
    var durationSecs: Double?
    var coverUrl: String?
}

struct SourceTiming: Codable, Equatable {
    var source: String
    var available: Bool
    var synced: Bool
    var wordSynced: Bool
}

struct NowPlaying: Equatable {
    var trackId: String
    var title: String
    var artist: String
    var album: String
    var durationSecs: Double?
    var coverUrl: String?
    var playing: Bool
    var positionSecs: Double

    /// Which song was asked for.
    var key: String { [trackId, title, artist].joined(separator: "\n") }
}

/// The library song a file or a search belongs to.
struct SongRef: Equatable {
    var title: String
    var artist: String
    var source: String
    var id: String
}

/// A problem with a sentence to show for it.
struct Failure: LocalizedError, Equatable {
    var message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

enum Coding {
    static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()
    static let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return encoder
    }()
}

enum Names {
    static let languages: [(id: String, label: String)] = [
        ("en", "English"), ("zh", "Chinese"), ("ja", "Japanese"), ("ko", "Korean"),
    ]
    static let sources: [(id: String, label: String)] = [
        ("auto", "Auto"), ("netease", "NetEase"), ("qq", "QQ Music"), ("kugou", "Kugou"), ("lrclib", "LRCLIB"),
    ]

    static func language(_ code: String) -> String {
        if let known = languages.first(where: { $0.id == code }) { return known.label }
        if code == "und" { return "another language" }
        return Locale(identifier: "en").localizedString(forIdentifier: code) ?? code
    }

    static func source(_ id: String) -> String {
        if id == "upload" { return "Upload" }
        if id == "itunes" { return "Apple Music" }
        return sources.first { $0.id == id }?.label ?? id
    }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
    /// Nil when there is nothing but spaces.
    var filled: String? { trimmed.isEmpty ? nil : self }

    func matches(_ pattern: Pattern) -> Bool { pattern.first(in: self) != nil }
    func replacing(_ pattern: Pattern, with template: String) -> String {
        pattern.regex.stringByReplacingMatches(in: self, range: NSRange(startIndex..., in: self), withTemplate: template)
    }
}

extension Optional where Wrapped == String {
    var isBlank: Bool { (self ?? "").isEmpty }
}

/// A regular expression written the way the web app writes them.
struct Pattern {
    let regex: NSRegularExpression

    init(_ pattern: String, ignoreCase: Bool = false) {
        // The patterns are constants, so a bad one is a programming mistake.
        regex = try! NSRegularExpression(pattern: pattern, options: ignoreCase ? [.caseInsensitive] : [])
    }

    /// The whole match and its groups. A group that took no part is nil.
    func first(in text: String) -> [String?]? {
        guard let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
        return (0..<match.numberOfRanges).map { i in
            Range(match.range(at: i), in: text).map { String(text[$0]) }
        }
    }
}
