import Foundation

/// What a Live Activity shows. iOS takes at most 4 KB of it, so it holds a few lines, and the colors as numbers.
struct LiveLyrics: Codable, Hashable {
    struct Line: Codable, Hashable {
        var text: String
        var translation: String?
        /// When it is sung. Nil for the line that is being sung, and for lyrics without times.
        var at: Date?
        /// Nil when the lyrics have no word times, or the song does not play.
        var words: Words?

        init(text: String, translation: String? = nil, at: Date? = nil, words: Words? = nil) {
            (self.text, self.translation, self.at, self.words) = (text, translation, at, words)
        }

        /// `start` is when the song started, or would have without a pause or a jump.
        init(_ row: DisplayLine, isTranslated: Bool, start: Date?, offsetMs: Int, hasWords: Bool) {
            text = row.line.original
            translation = isTranslated && !row.isInstrumental ? row.line.translation?.filled : nil
            guard let start, let time = row.line.timeMs else { return }
            let begin = start + Double(time + offsetMs) / 1000
            at = begin
            if hasWords, !row.isInstrumental, let timed = row.line.words, let words = Words(timed, from: time, at: begin) {
                self.words = words
                // The parts are cut out of the text, so it has to be made of them.
                text = timed.map(\.text).joined()
            }
        }
    }

    /// When each word of a line is sung, in as few numbers as possible.
    struct Words: Codable, Hashable {
        /// More views than this are too much for a widget. Neighbors then light up together, when the first of them is sung.
        static let most = 24
        /// When the line starts.
        var at: Date
        /// How long each word is, in bytes of the text.
        var sizes: [Int]
        /// When each word starts, in milliseconds after the line.
        var starts: [Int]

        init?(_ words: [LyricWord], from line: Int, at: Date) {
            guard !words.isEmpty else { return nil }
            let step = (words.count + Self.most - 1) / Self.most
            let groups = stride(from: 0, to: words.count, by: step).map { words[$0..<min(words.count, $0 + step)] }
            self.at = at
            sizes = groups.map { group in group.reduce(0) { $0 + $1.text.utf8.count } }
            starts = groups.map { $0.first!.timeMs - line }
        }

        struct Word { var text: String, at: Date, lasts: Double }

        func cut(_ text: String) -> [Word] {
            let bytes = Array(text.utf8)
            guard sizes.count == starts.count, sizes.allSatisfy({ $0 >= 0 }), sizes.reduce(0, +) == bytes.count else { return [] }
            var from = 0
            return sizes.indices.map { i in
                let part = String(decoding: bytes[from..<(from + sizes[i])], as: UTF8.self)
                from += sizes[i]
                // Done before the next word starts.
                let gap = i + 1 < starts.count ? Double(starts[i + 1] - starts[i]) / 1000 : 1
                return Word(text: part, at: at + Double(starts[i]) / 1000, lasts: max(0.1, min(0.3, gap)))
            }
        }
    }

    var title = ""
    var artist = ""
    var isPlaying = false
    var lines: [Line] = []
    /// True when the first line is the one being sung.
    var isSinging = false
    /// Said instead of lyrics.
    var note: String?
    /// From 0 to 100.
    var bars: [Int]?
    /// The file with the cover, in the place that the app and its widgets share.
    var cover: String?
    var font = LyricFont.sans.rawValue
    var align = LyricAlign.start.rawValue
    /// Top, bottom, text, quiet text, text that is still to come, accent, bars.
    var colors: [Int] = []

    static let covers = Container.caches.appending(path: "Live covers", directoryHint: .isDirectory)
    static let mostBytes = 4096

    mutating func paint(_ theme: Theme) {
        colors = [theme.from, theme.to, theme.ink, theme.muted, theme.idle, theme.accent, theme.bar].map(\.hex)
    }

    var theme: Theme {
        var theme = Theme.chosen(.cover, cover: .light, tint: nil)
        guard colors.count == 7 else { return theme }
        let all = colors.map { RGB(hex: $0) }
        (theme.from, theme.to, theme.ink, theme.muted, theme.idle, theme.accent, theme.bar) = (all[0], all[1], all[2], all[3], all[4], all[5], all[6])
        return theme
    }

    /// The line being sung and the two after it. `start` is when the song started, or would have without a pause or a jump.
    mutating func take(_ rows: [DisplayLine], now row: Int?, isTranslated: Bool, start: Date?, offsetMs: Int) {
        let first = row ?? 0
        isSinging = row != nil
        guard rows.indices.contains(first) else { return lines = [] }
        lines = rows[first..<min(rows.count, first + 3)].map { next in
            // Only the line being sung and the next one light up before the next update.
            var line = Line(next, isTranslated: isTranslated, start: start, offsetMs: offsetMs, hasWords: next.id <= first + 1)
            let whole = line.text
            line.text = Self.cut(whole)
            line.translation = line.translation.map { Self.cut($0) }
            if line.text != whole { line.words = nil }
            if next.id == row { line.at = nil }
            return line
        }
    }

    /// The same without what iOS has no room for: first the word times, then the last lines. Some letters take up more
    /// space than they look.
    func fitted() -> LiveLyrics {
        var out = self
        // Leaves some room for what iOS adds.
        while let size = try? JSONEncoder().encode(out).count, size > Self.mostBytes - 200 {
            if let timed = out.lines.lastIndex(where: { $0.words != nil }) {
                out.lines[timed].words = nil
            } else if out.lines.count > 1 {
                out.lines.removeLast()
            } else { break }
        }
        return out
    }

    /// Long lines are cut by their size in bytes, since that is what counts.
    static func cut(_ text: String, to most: Int = 360) -> String {
        guard text.utf8.count > most else { return text }
        var out = "", size = 0
        for letter in text {
            size += String(letter).utf8.count
            if size > most - 3 { break }
            out.append(letter)
        }
        return out + "…"
    }
}

/// Says when a Live Activity is worth an update. iOS holds back an app that sends them quickly, and then the lyrics stick.
struct LivePace {
    static let least = 2.0, bars = 3.0
    private(set) var sent: LiveLyrics?
    private var at = Date.distantPast

    /// True when `next` has to go out now. A change that comes too soon waits, and the newest one wins.
    func isDue(_ next: LiveLyrics, now: Date) -> Bool {
        guard let sent else { return true }
        let since = now.timeIntervalSince(at)
        guard since >= Self.least else { return false }
        var (a, b) = (sent, next)
        (a.bars, b.bars) = (nil, nil)
        // The clock of the song shifts a little with every answer from Spotify.
        for i in a.lines.indices where i < b.lines.count {
            if let x = a.lines[i].at, let y = b.lines[i].at, abs(x.timeIntervalSince(y)) < 0.3 { b.lines[i].at = x }
            if let x = a.lines[i].words?.at, let y = b.lines[i].words?.at, abs(x.timeIntervalSince(y)) < 0.3 { b.lines[i].words?.at = x }
        }
        if a != b { return true }
        // Without any change, once in a while says that the lyrics are not old.
        if since >= 20 { return true }
        guard next.bars != sent.bars, since >= Self.bars else { return false }
        // Bars must not delay the next line.
        let line = next.lines.compactMap(\.at).first { $0 > now }
        return line.map { $0.timeIntervalSince(now) >= Self.least } ?? true
    }

    mutating func send(_ next: LiveLyrics, now: Date) { (sent, at) = (next, now) }
}
