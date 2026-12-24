import Foundation

/// What a Live Activity shows. iOS takes at most 4 KB of it, so it holds a few lines, and the colors as numbers.
struct LiveLyrics: Codable, Hashable {
    struct Line: Codable, Hashable {
        var text: String
        var translation: String?
        /// When it is sung. Nil for the line that is being sung, and for lyrics without times.
        var at: Date?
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
            let time = next.id == row ? nil : next.line.timeMs
            return Line(
                text: Self.cut(next.line.original), translation: isTranslated && !next.isInstrumental ? next.line.translation?.filled.map { Self.cut($0) } : nil,
                at: time.flatMap { ms in start.map { $0 + Double(ms + offsetMs) / 1000 } }
            )
        }
    }

    /// The same without the lines that iOS has no room for. Some letters take up more space than they look.
    func fitted() -> LiveLyrics {
        var out = self
        // Leaves some room for what iOS adds.
        while out.lines.count > 1, let size = try? JSONEncoder().encode(out).count, size > Self.mostBytes - 200 { out.lines.removeLast() }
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
