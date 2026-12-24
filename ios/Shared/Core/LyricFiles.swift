import Foundation

struct LyricFile: Equatable {
    var path: String
    var data: Data

    var text: String {
        let text = String(decoding: data, as: UTF8.self)
        return text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text
    }
    var base: String { String(path.replacingOccurrences(of: "\\", with: "/").split(separator: "/").last ?? "") }
    var name: String { base.lowercased() }
    var folder: String {
        let path = path.replacingOccurrences(of: "\\", with: "/")
        return path.lastIndex(of: "/").map { String(path[..<$0]) } ?? ""
    }
}

struct TimedText: Equatable {
    var timeMs: Int?
    var text: String
}

struct LrcFile: Equatable {
    var title = "", artist = "", source = "", id = "", by = ""
    var language: String?
    var lines: [TimedText] = []

    /// In a translation file the "by" tag names the translator. In an original it names whoever timed the file.
    var translator: String? { by.filled ?? LyricFiles.credit(in: lines.map(\.text)) }
}

struct TtmlFile: Equatable {
    var title: String
    var artist: String
    var language: String?
    var translator: String?
    var lines: [LyricLine]
}

/// Reads and writes the lyric files that Verse shares with other apps.
enum LyricFiles {
    static let lrcLine = Pattern("^\\[(\\d{1,2}):(\\d{2})(?:[.:](\\d{1,3}))?\\]\\s*(.*)$")
    private static let lrcTag = Pattern("^\\[([A-Za-z][A-Za-z0-9_-]*):([^\\]]*)\\]$")
    private static let anyTag = Pattern("\\[[A-Za-z][A-Za-z0-9_-]*:[^\\]]*\\]")
    private static let spaces = Pattern("\\s+")
    private static let creditLine = Pattern(
        "^[\\s\\[(（【*]*(?:(?:translated|translations?|translator)\\s*(?:by\\s*[:：]?|[:：])|(?:翻译|翻譯|译者|譯者|訳詞|訳者|번역)\\s*(?:by\\s*[:：]?|[:：]))\\s*(.{1,80}?)[\\s\\])）】*]*$",
        ignoreCase: true
    )

    /// A credit written as a lyric line, such as "Translated by Mira", at the start or end of a translation.
    static func credit(in lines: [String?]) -> String? {
        let texts = lines.compactMap { $0?.filled }
        let names = Set((texts.prefix(4) + texts.dropFirst(4).suffix(4)).compactMap { creditLine.first(in: $0)?[1]?.filled?.trimmed })
        return names.count == 1 ? names.first : nil
    }

    static func language(_ value: String?) -> String? {
        guard let code = value?.filled?.trimmed.lowercased() else { return nil }
        return ["en", "zh", "ja", "ko"].first { code.hasPrefix($0) } ?? code
    }

    // MARK: LRC

    static func clock(_ ms: Int) -> String {
        let ms = max(0, ms)
        return String(format: "%02d:%02d.%02d", ms / 60000, ms % 60000 / 1000, ms % 1000 / 10)
    }

    static func timeMs(_ match: [String?]) -> Int {
        let fraction = match[3].map { Int($0.padding(toLength: 3, withPad: "0", startingAt: 0)) ?? 0 } ?? 0
        return (Int(match[1] ?? "") ?? 0) * 60000 + (Int(match[2] ?? "") ?? 0) * 1000 + fraction
    }

    static func lrc(_ song: Song, translation: Bool) -> String {
        var out = ["[ti:\(song.title)]", "[ar:\(song.artist)]"]
        if !song.album.isEmpty { out.append("[al:\(song.album)]") }
        if translation, let language = song.translationLanguage?.filled { out.append("[la:\(language)]") }
        if translation, let translator = song.translator?.filled {
            out.append("[by:\(translator.replacing(Pattern("[\\]\\r\\n]+"), with: " ").trimmed)]")
        }
        out += ["[re:Verse]", "[verse:\(song.source).\(song.id)]", ""]
        for line in song.lines {
            let text = translation ? line.translation ?? "" : line.original
            out.append(line.timeMs.map { "[\(clock($0))]\(text)" } ?? text)
        }
        return out.joined(separator: "\n") + "\n"
    }

    static func parseLrc(_ raw: String) -> LrcFile {
        var file = LrcFile()
        for line in raw.components(separatedBy: .newlines).map(\.trimmed) where !line.isEmpty {
            if let tag = lrcTag.first(in: line) {
                let value = (tag[2] ?? "").trimmed
                switch tag[1]?.lowercased() {
                case "ti": file.title = value
                case "ar": file.artist = value
                case "by", "translator": file.by = value
                case "la": file.language = language(value)
                // Files exported before the app was renamed say handline.
                case "verse", "handline":
                    if let dot = value.firstIndex(of: "."), dot > value.startIndex {
                        file.source = String(value[..<dot])
                        file.id = String(value[value.index(after: dot)...])
                    }
                default: break
                }
            } else if let timed = lrcLine.first(in: line) {
                let text = (timed[4] ?? "").replacing(anyTag, with: " ").replacing(spaces, with: " ").trimmed
                file.lines.append(TimedText(timeMs: timeMs(timed), text: text))
            } else {
                file.lines.append(TimedText(timeMs: nil, text: line))
            }
        }
        return file
    }

    static func closest(_ timeMs: Int?, in lines: [TimedText]) -> String? {
        guard let timeMs else { return nil }
        var best: (text: String, delta: Int)?
        for line in lines {
            guard let at = line.timeMs, !line.text.isEmpty else { continue }
            let delta = abs(at - timeMs)
            if delta < best?.delta ?? .max { best = (line.text, delta) }
        }
        return best.flatMap { $0.delta <= 80 ? $0.text : nil }
    }

    // MARK: TTML

    static func parseTtml(_ data: Data) throws -> TtmlFile {
        guard let root = XMLTree.parse(data) else { throw Failure("That TTML file could not be read.") }
        let all = root.descendants
        func meta(_ key: String) -> String? {
            guard let node = all.first(where: { $0["key"]?.lowercased() == key.lowercased() }) else { return nil }
            return node["value"]?.filled?.trimmed ?? node.text.filled?.trimmed
        }
        let spans = all.filter { $0.name == "span" }
        let translated = spans.filter { $0.role == "x-translation" }
        let lang = translated.first?["xml:lang"] ?? ""
        var lines: [LyricLine] = []
        for node in all where node.name == "p" {
            var translation: String?
            var said = ""
            var words: [LyricWord] = []
            for (span, next) in node.spansWithNextText {
                var text = span.text.replacing(spaces, with: " ")
                if span.role == "x-translation" {
                    if translation == nil { translation = text.filled?.trimmed }
                    continue
                }
                if span.role == "x-roman" || text.isEmpty { continue }
                if let first = next?.first, first.isWhitespace { text += " " }
                said += text
                if let begin = clockMs(span["begin"]), let end = clockMs(span["end"]) {
                    words.append(LyricWord(timeMs: begin, durationMs: max(0, end - begin), text: text))
                }
            }
            let original = (said.isEmpty ? node.sungText : said).replacing(spaces, with: " ").trimmed
            if original.isEmpty { continue }
            lines.append(LyricLine(timeMs: clockMs(node["begin"]), original: original, translation: translation, words: words))
        }
        if lines.isEmpty { throw Failure("That TTML file has no lyric lines.") }
        return TtmlFile(
            title: meta("musicName") ?? meta("title") ?? all.first { $0.name == "title" }?.text.trimmed ?? "",
            artist: meta("artists") ?? meta("artist") ?? "",
            language: language(lang.filled ?? root["xml:lang"]),
            translator: translator(all, lang, meta) ?? credit(in: translated.map(\.text)),
            lines: lines
        )
    }

    /// The translator named in the file, for the language that is imported when there are several.
    private static func translator(_ all: [XMLTree], _ lang: String, _ meta: (String) -> String?) -> String? {
        if let exact = meta("translator:\(lang)") ?? meta("translator") ?? meta("translators") { return exact }
        let keyed: [(lang: String?, name: String)] = all.compactMap { node in
            guard let key = node["key"]?.lowercased(), key.hasPrefix("translator:"),
                  let name = node["value"]?.filled?.trimmed ?? node.text.filled?.trimmed else { return nil }
            return (language(String(key.dropFirst(11))), name)
        }
        return keyed.first { $0.lang == language(lang) }?.name ?? (lang.isEmpty && keyed.count == 1 ? keyed[0].name : nil)
    }

    private static let clockOffset = Pattern("^(-?\\d+(?:\\.\\d+)?)(h|min|m|s|ms)$", ignoreCase: true)

    static func clockMs(_ value: String?) -> Int? {
        guard let raw = value?.filled?.trimmed else { return nil }
        if let match = clockOffset.first(in: raw), let amount = Double(match[1] ?? "") {
            let units: [String: Double] = ["h": 3_600_000, "min": 60_000, "m": 60_000, "ms": 1]
            let unit = units[match[2]?.lowercased() ?? "", default: 1000]
            return Int((amount * unit).rounded())
        }
        let parts = raw.split(separator: ":", omittingEmptySubsequences: false).map { Double($0) }
        guard (1...3).contains(parts.count), !parts.contains(nil) else { return nil }
        let seconds = parts.reduce(0.0) { $0 * 60 + ($1 ?? 0) }
        return seconds.isFinite && abs(seconds) < 1_000_000 ? Int((seconds * 1000).rounded()) : nil
    }

    // MARK: JSON

    struct Archive: Codable {
        var format = "verse-translations"
        var version = 2
        var translations: [SavedSong]
    }

    /// A saved song as Gringoire writes it, with its own fields beside the ones Verse reads.
    struct ArchiveRow: Decodable {
        struct Extra: Decodable {
            struct Row: Decodable { var words: [LyricWord]? }
            var album: String?
            var durationSecs: Double?
            var rows: [Row]?
        }
        var song: SavedSong
        var extra: Extra?

        private enum Keys: CodingKey { case gringoire }
        init(from decoder: Decoder) throws {
            song = try SavedSong(from: decoder)
            extra = try? decoder.container(keyedBy: Keys.self).decodeIfPresent(Extra.self, forKey: .gringoire)
        }
    }

    private struct Lenient<Value: Decodable>: Decodable {
        var value: Value?
        init(from decoder: Decoder) throws { value = try? Value(from: decoder) }
    }

    private struct Rows: Decodable { var translations: [Lenient<ArchiveRow>] }

    static func parseArchive(_ data: Data) throws -> [ArchiveRow] {
        if (try? JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed)) == nil {
            throw Failure("That JSON file could not be read.")
        }
        if let rows = try? Coding.decoder.decode(Rows.self, from: data) { return rows.translations.compactMap(\.value) }
        if let rows = try? Coding.decoder.decode([Lenient<ArchiveRow>].self, from: data) { return rows.compactMap(\.value) }
        if let row = try? Coding.decoder.decode(ArchiveRow.self, from: data) { return [row] }
        throw Failure("That JSON file is not a Verse translation archive.")
    }

    static func archive(_ songs: [SavedSong]) throws -> Data {
        try Coding.encoder.encode(Archive(translations: songs))
    }

    /// The same id the web app gives a song that is in no library.
    static func uploadId(title: String, artist: String) -> String {
        var hash: UInt32 = 2_166_136_261
        for unit in "\(title)\n\(artist)".trimmed.lowercased().utf16 { hash = (hash ^ UInt32(unit)) &* 16_777_619 }
        return "u" + String(hash, radix: 16)
    }

    static func safeName(_ text: String) -> String {
        text.replacing(Pattern("[\\\\/:*?\"<>|]+"), with: " ").replacing(spaces, with: " ").trimmed.filled ?? "translation"
    }
}

/// A small XML tree, since iOS only reads XML as a stream.
final class XMLTree {
    enum Node { case element(XMLTree), text(String) }

    let name: String
    let attributes: [String: String]
    var children: [Node] = []

    init(name: String, attributes: [String: String]) {
        // A file can put its tags in a namespace, such as tt:p.
        self.name = String(name.split(separator: ":").last ?? "")
        self.attributes = attributes
    }

    subscript(attribute: String) -> String? { attributes[attribute] }

    var role: String {
        attributes["ttm:role"] ?? attributes.first { $0.key.hasSuffix(":role") }?.value ?? attributes["role"] ?? ""
    }

    var text: String {
        children.map { node in
            switch node {
            case .text(let text): text
            case .element(let tree): tree.text
            }
        }.joined()
    }

    /// The text without the translation and the romanized line.
    var sungText: String {
        children.map { node in
            switch node {
            case .text(let text): text
            case .element(let tree): ["x-translation", "x-roman"].contains(tree.role) ? "" : tree.sungText
            }
        }.joined()
    }

    /// This element and everything in it, in the order it is written.
    var descendants: [XMLTree] {
        [self] + children.flatMap { node -> [XMLTree] in
            if case .element(let tree) = node { tree.descendants } else { [] }
        }
    }

    /// Every span inside, with the text that comes right after it.
    var spansWithNextText: [(XMLTree, String?)] {
        children.enumerated().flatMap { i, node -> [(XMLTree, String?)] in
            guard case .element(let tree) = node else { return [] }
            var next: String?
            if case .text(let text)? = children.at(i + 1) { next = text }
            return (tree.name == "span" ? [(tree, next)] : []) + tree.spansWithNextText
        }
    }

    static func parse(_ data: Data) -> XMLTree? {
        final class Builder: NSObject, XMLParserDelegate {
            var root: XMLTree?
            var open: [XMLTree] = []

            func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?, attributes: [String: String]) {
                let tree = XMLTree(name: name, attributes: attributes)
                if let parent = open.last { parent.children.append(.element(tree)) } else { root = tree }
                open.append(tree)
            }
            func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
                open.removeLast()
            }
            func parser(_ parser: XMLParser, foundCharacters text: String) {
                guard let parent = open.last else { return }
                if case .text(let before)? = parent.children.last {
                    parent.children[parent.children.count - 1] = .text(before + text)
                } else {
                    parent.children.append(.text(text))
                }
            }
            func parser(_ parser: XMLParser, foundCDATA block: Data) {
                self.parser(parser, foundCharacters: String(decoding: block, as: UTF8.self))
            }
        }
        let builder = Builder()
        let parser = XMLParser(data: data)
        parser.shouldResolveExternalEntities = false
        parser.delegate = builder
        return parser.parse() ? builder.root : nil
    }
}
