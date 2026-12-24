import Foundation

/// A lyric line as it is shown. Lines added for a break in the singing have no place in the song.
struct DisplayLine: Equatable, Identifiable {
    var id: Int
    var line: LyricLine
    var songIndex: Int?
    var isInstrumental: Bool
}

enum Instrumental {
    static let mark = "..."
    private static let labels: Set<String> = [
        "instrumental", "interlude", "(instrumental)", "[instrumental]", "间奏", "前奏", "尾奏", "纯音乐", "純音樂",
    ]
    private static let dots = Pattern("^[.。．…·•]+$")
    private static let notes = Pattern("^[♪♫♬♩]+$")
    private static let spaces = Pattern("\\s+")

    private static let silenceMs = 5000
    private static let startGapMs = 12000
    private static let introMs = 5000
    private static let outroMs = 8000
    private static let holdMs = 4000

    static func isInstrumental(_ text: String) -> Bool {
        let trimmed = text.trimmed
        if trimmed.isEmpty { return true }
        let compact = trimmed.replacing(spaces, with: "")
        return compact.matches(dots) || compact.matches(notes) || labels.contains(trimmed.lowercased())
    }

    private static func sungEnd(_ line: LyricLine) -> Int? { line.words?.last?.endMs }

    /// The song's lines, with a line of dots wherever nobody sings for a while.
    static func display(_ lines: [LyricLine], durationSecs: Double?) -> [DisplayLine] {
        let shown: [DisplayLine] = lines.enumerated().map { index, line in
            guard isInstrumental(line.original) else {
                return DisplayLine(id: 0, line: line, songIndex: index, isInstrumental: false)
            }
            return DisplayLine(id: 0, line: LyricLine(timeMs: line.timeMs, original: mark), songIndex: index, isInstrumental: true)
        }
        guard let firstTimed = shown.first(where: { $0.line.timeMs != nil }), let start = firstTimed.line.timeMs else {
            return numbered(shown)
        }
        func pause(_ at: Int) -> DisplayLine {
            DisplayLine(id: 0, line: LyricLine(timeMs: at, original: mark), songIndex: nil, isInstrumental: true)
        }
        var out: [DisplayLine] = []
        if start >= introMs, !firstTimed.isInstrumental { out.append(pause(0)) }
        for (i, row) in shown.enumerated() {
            out.append(row)
            guard i + 1 < shown.count, let time = row.line.timeMs, let next = shown[i + 1].line.timeMs,
                  !row.isInstrumental, !shown[i + 1].isInstrumental else { continue }
            let end = sungEnd(row.line)
            let isGap = end.map { next - $0 >= silenceMs } ?? (next - time >= startGapMs)
            let at = end ?? time + holdMs
            if isGap, at < next - 200 { out.append(pause(at)) }
        }
        if let last = shown.last(where: { $0.line.timeMs != nil }), let time = last.line.timeMs, let durationSecs, durationSecs > 0,
           !last.isInstrumental {
            let end = sungEnd(last.line) ?? time + holdMs + 2000
            if Int(durationSecs * 1000) - end >= outroMs { out.append(pause(end)) }
        }
        return numbered(out)
    }

    private static func numbered(_ rows: [DisplayLine]) -> [DisplayLine] {
        rows.enumerated().map { index, row in
            var row = row
            row.id = index
            return row
        }
    }
}
