import Foundation

/// Pairs the lines of a pasted translation with the lines of a song. Follows web/src/translate.ts step by step,
/// so both apps put the same paste in the same places.
struct PasteMatch {
    let lines: [LyricLine]
    let title: String
    let artist: String
    private let originals: [String]

    init(_ song: Song) {
        lines = song.lines
        title = song.title
        artist = song.artist
        originals = song.lines.map { $0.original.trimmed }
    }

    private static let fileTag = Pattern("^\\[(ti|ar|al|by|offset|re|ve|length):", ignoreCase: true)
    private static let creditLine = Pattern(
        "^(?:作词|作曲|编曲|制作人?|监制|混音|录音|出品|翻译|譯者|訳詞|lyrics?|composed(?: by)?|arranged(?: by)?|translated by|translation by|translator|written by|produced by)(?![A-Za-z0-9_])",
        ignoreCase: true
    )
    private static let copyright = Pattern("著作权|著作權|copyright|all rights reserved|lyrics provided", ignoreCase: true)
    private static let section = Pattern("^\\[?(?:verse|chorus|bridge|intro|outro|hook|refrain|pre-?chorus|间奏|間奏|副歌)(?:\\s*\\d+)?\\]?$", ignoreCase: true)
    private static let note = Pattern("^(?:※|\\*|注[:：]|note[:：]|tl[:：]|translation[:：])", ignoreCase: true)
    private static let number = Pattern("^\\d{1,3}[\\.\\)、:：]\\s+")
    private static let bullet = Pattern("^[-*•]\\s+")
    private static let spaces = Pattern("\\s+")
    private static let marks = Pattern("[.,!?;:'\"“”‘’。，！？、·…—\\-_/\\\\|()\\[\\]{}]")
    private static let slashes = Pattern("^[/|]+$")
    private static let sentenceEnd = Pattern("[.!?。！？][\"'”’]?$")
    private static let startsLower = Pattern("^[a-zà-öø-ÿ]")
    private static let startsUpper = Pattern("^[A-ZÀ-ÖØ-Þ0-9]")
    private static let sentenceMark = Pattern("[.!?。！？]")
    private static let clauseMark = Pattern("[.!?。！？,，]")
    private static let titleWord = Pattern("^[A-Z0-9]")

    /// The song's translation from a paste, with a line for every lyric line that is sung.
    func match(_ paste: String) throws -> [String?] {
        let (plain, timed) = parse(paste)
        if plain.isEmpty, timed.isEmpty { throw Failure("Paste a translation first.") }
        let paired: [String?]
        if !timed.isEmpty, timed.count >= plain.count {
            paired = matchTimed(timed)
        } else {
            let usable = prepare(plain)
            if usable.isEmpty { throw Failure("No translation lines were found in that paste.") }
            paired = align(usable)
        }
        return complete(paste, paired)
    }

    /// Puts pasted lines that were left out in the gaps, and fills a line that is still empty from its neighbor.
    func complete(_ paste: String, _ matched: [String?]) -> [String?] {
        let (plain, timed) = parse(paste)
        let raw = !timed.isEmpty && timed.count >= plain.count ? timed.map(\.text) : prepare(plain)
        let usable = raw.filter { !$0.isEmpty && !isExtra($0) && !looksLikeTitle($0) && !$0.matches(Self.note) }
        var out: [String?] = lines.enumerated().map { i, line in
            Instrumental.isInstrumental(line.original) ? nil : (matched.at(i) ?? nil)?.filled
        }
        guard !usable.isEmpty, !out.isEmpty else { return out }
        let assigned = out.compactMap { $0 }.map(Self.plain)
        var unused = usable.filter { line in !assigned.contains { $0.contains(Self.plain(line)) || Self.plain(line).isEmpty } }
        for i in out.indices where out[i] == nil && !unused.isEmpty && !Instrumental.isInstrumental(lines[i].original) {
            out[i] = unused.removeFirst()
        }
        for (index, line) in unused.enumerated() {
            let share = Double(index + 1) / Double(unused.count + 1)
            let at = min(out.count - 1, max(0, Int((share * Double(out.count - 1)).rounded())))
            if Instrumental.isInstrumental(lines[at].original) { continue }
            out[at] = out[at].map { "\($0) \(line)".replacing(Self.spaces, with: " ").trimmed } ?? line
        }
        for i in out.indices where out[i] == nil && !Instrumental.isInstrumental(lines[i].original) {
            let nearest = out.indices.filter { out[$0] != nil }.min { abs($0 - i) < abs($1 - i) }
            if let nearest { out[i] = out[nearest] }
        }
        return out
    }

    // MARK: Reading the paste

    private func parse(_ paste: String) -> (plain: [String], timed: [(timeMs: Int, text: String)]) {
        var plain: [String] = [], timed: [(timeMs: Int, text: String)] = []
        for raw in paste.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n") {
            let line = raw.trimmed.replacing(Self.number, with: "").replacing(Self.bullet, with: "")
            if line.isEmpty || line.matches(Self.fileTag) { continue }
            if let match = LyricFiles.lrcLine.first(in: line) {
                timed.append((LyricFiles.timeMs(match), (match[4] ?? "").trimmed))
            } else {
                plain.append(line)
            }
        }
        if timed.isEmpty, plain.count == 1, originals.count > 1 {
            let sentences = plain[0].replacing(Pattern("(?<=[.!?。！？])\\s+"), with: "\n").components(separatedBy: "\n").map(\.trimmed).filter { !$0.isEmpty }
            if sentences.count > 1 { return (sentences, []) }
        }
        return (plain, timed.filter { !$0.text.isEmpty })
    }

    private static func plain(_ text: String) -> String {
        text.lowercased().replacing(spaces, with: "").replacing(marks, with: "")
    }

    private var originalKeys: Set<String> { Set(originals.map(Self.plain).filter { !$0.isEmpty }) }

    /// True for titles, credits, section labels and notes that are not part of the translation itself.
    private func isExtra(_ line: String) -> Bool {
        let trimmed = line.trimmed
        if trimmed.isEmpty { return true }
        if [Self.creditLine, Self.copyright, Self.section, Self.note, Self.slashes].contains(where: { trimmed.matches($0) }) { return true }
        let key = Self.plain(trimmed), titleKey = Self.plain(title)
        if !title.isEmpty, key == titleKey { return true }
        if !artist.isEmpty, key == Self.plain(artist) { return true }
        if !titleKey.isEmpty, key.utf16.count <= titleKey.utf16.count + 18, key.hasPrefix(titleKey) || key.hasSuffix(titleKey) { return true }
        return !title.isEmpty && !artist.isEmpty && key == Self.plain("\(title) \(artist)")
    }

    private func looksLikeTitle(_ line: String) -> Bool {
        let words = line.split(whereSeparator: \.isWhitespace).map(String.init)
        if words.isEmpty || words.count > 8 || line.matches(Self.sentenceMark) { return false }
        return Double(words.filter { $0.matches(Self.titleWord) }.count) >= (Double(words.count) * 0.6).rounded(.up)
    }

    /// The translation lines of a paste that may also hold the original, titles and credits.
    private func prepare(_ plain: [String]) -> [String] {
        let keys = originalKeys
        func isOriginal(_ line: String) -> Bool { keys.contains(Self.plain(line)) }
        let paired = plain.map { line -> String in
            let parts = line.replacing(Pattern("\\s+[/|｜]\\s+"), with: "\n").components(separatedBy: "\n").map(\.trimmed).filter { !$0.isEmpty }
            guard parts.count == 2, isOriginal(parts[0]) != isOriginal(parts[1]) else { return line }
            return isOriginal(parts[0]) ? parts[1] : parts[0]
        }
        let source = bilingual(paired, isOriginal) ?? alternating(paired, isOriginal) ?? paired
        let translated = source.filter { !isOriginal($0) }
        let lyrics = translated.filter { !isExtra($0) }
        return !lyrics.isEmpty ? lyrics : !translated.isEmpty ? translated : source
    }

    private var enough: Int { Int((Double(originals.count) * 0.4).rounded(.up)) }

    private func bilingual(_ plain: [String], _ isOriginal: (String) -> Bool) -> [String]? {
        let hits = plain.map(isOriginal)
        let needed = max(2, enough)
        guard hits.filter({ $0 }).count >= needed else { return nil }
        let after = plain.indices.filter { hits[$0] && hits.at($0 + 1) == false }.map { plain[$0 + 1] }
        if after.count >= needed { return after }
        let before = plain.indices.filter { hits[$0] && hits.at($0 - 1) == false }.map { plain[$0 - 1] }
        return before.count >= needed ? before : nil
    }

    private func alternating(_ plain: [String], _ isOriginal: (String) -> Bool) -> [String]? {
        let count = Double(originals.count)
        guard Double(plain.count) >= count * 1.7, Double(plain.count) <= count * 2.3 else { return nil }
        let even = plain.indices.filter { $0 % 2 == 0 }.map { plain[$0] }, odd = plain.indices.filter { $0 % 2 == 1 }.map { plain[$0] }
        let evenHits = even.filter(isOriginal).count, oddHits = odd.filter(isOriginal).count
        if evenHits >= enough, evenHits > oddHits { return odd }
        if oddHits >= enough, oddHits > evenHits { return even }
        return nil
    }

    // MARK: Placing the lines

    private func matchTimed(_ timed: [(timeMs: Int, text: String)]) -> [String?] {
        if timed.count == lines.count { return timed.map(\.text) }
        var used = Set<Int>()
        return lines.map { line in
            guard let time = line.timeMs, !Instrumental.isInstrumental(line.original) else { return nil }
            var best: (index: Int, delta: Int)?
            for (i, row) in timed.enumerated() where !used.contains(i) {
                let delta = abs(row.timeMs - time)
                if delta < best?.delta ?? 2500 { best = (i, delta) }
            }
            return best.map { best in
                used.insert(best.index)
                return timed[best.index].text
            }
        }
    }

    private static func weight(_ text: String) -> Double { Double(max(1, text.replacing(spaces, with: "").utf16.count)) }
    private static func median(_ values: [Double]) -> Double { values.isEmpty ? 1 : values.sorted()[values.count / 2] }

    private func align(_ translated: [String]) -> [String?] {
        let sung = originals.indices.filter { !originals[$0].isEmpty && !Instrumental.isInstrumental(originals[$0]) }
        let usable = sung.isEmpty ? originals : sung.map { originals[$0] }
        let trimmed = collapse(usable, trimEdges(usable, translated))
        let placed = trimmed.count == usable.count ? trimmed.map { Optional($0) } : subset(usable, trimmed)
        if sung.count == originals.count || sung.isEmpty { return placed }
        var out = [String?](repeating: nil, count: originals.count)
        for (i, index) in sung.enumerated() { out[index] = placed.at(i) ?? nil }
        return out
    }

    private func trimEdges(_ originals: [String], _ translated: [String]) -> [String] {
        var next = translated
        func isEdge(_ line: String, leading: Bool) -> Bool {
            if isExtra(line) { return true }
            if next.count <= originals.count { return false }
            if leading, looksLikeTitle(line) { return true }
            return Self.weight(line) <= max(4, Self.median(next.map(Self.weight)) * 0.55) && !line.matches(Self.clauseMark)
        }
        while let first = next.first, isEdge(first, leading: true) { next.removeFirst() }
        while let last = next.last, isEdge(last, leading: false) { next.removeLast() }
        return next
    }

    /// Joins lines that were broken in two, when the paste has more lines than the song.
    private func collapse(_ originals: [String], _ translated: [String]) -> [String] {
        var next = translated
        while next.count > originals.count {
            var best: (index: Int, score: Double)?
            for j in 0..<max(0, next.count - 1) {
                let score = Self.continuation(next[j], next[j + 1], next)
                if score > best?.score ?? 2.15 { best = (j, score) }
            }
            guard let best else { break }
            next[best.index] = "\(next[best.index]) \(next[best.index + 1])".replacing(Self.spaces, with: " ").trimmed
            next.remove(at: best.index + 1)
        }
        return next
    }

    private static func continuation(_ left: String, _ right: String, _ block: [String]) -> Double {
        let a = left.trimmed, b = right.trimmed
        if a.isEmpty || b.isEmpty { return 0 }
        let open = !a.matches(sentenceEnd)
        var score = 0.0
        if open { score += 1.15 }
        if b.matches(startsLower) { score += 1.7 }
        let middle = median(block.map(weight))
        if weight(a) < middle * 0.9, weight(b) < middle * 0.9 { score += 1.05 }
        if !open, b.matches(startsUpper) { score -= 2.2 }
        return score
    }

    private func subset(_ originals: [String], _ translated: [String]) -> [String?] {
        let n = originals.count, m = translated.count
        var out = [String?](repeating: nil, count: n)
        guard n > 0, m > 0 else { return out }
        let originalWeights = originals.map(Self.weight), translatedWeights = translated.map(Self.weight)
        let originalMiddle = Self.median(originalWeights), translatedMiddle = Self.median(translatedWeights)
        let a = originalWeights.map { $0 / originalMiddle }, b = translatedWeights.map { $0 / translatedMiddle }
        if m == n + 1 { return splitOne(originals, translated, a, b) }
        if n == m + 1 { return mergeOne(originals, translated, a, b) }

        enum Step { case skipOriginal, skipTranslated, match, split, merge }
        let far = 1e9
        var cost = [[Double]](repeating: .init(repeating: far, count: m + 1), count: n + 1)
        var from = [[(i: Int, j: Int, step: Step)?]](repeating: .init(repeating: nil, count: m + 1), count: n + 1)
        cost[0][0] = 0
        func take(_ i: Int, _ j: Int, _ value: Double, _ fromI: Int, _ fromJ: Int, _ step: Step) {
            if value < cost[i][j] {
                cost[i][j] = value
                from[i][j] = (fromI, fromJ, step)
            }
        }
        let extras = translated.map(isExtra)
        for i in 0...n {
            for j in 0...m {
                let here = cost[i][j]
                if here >= far { continue }
                func offset(_ x: Double, _ y: Double) -> Double { abs(x / Double(n) - y / Double(m)) * 0.9 }
                let x = Double(i), y = Double(j)
                if i < n { take(i + 1, j, here + 1.15, i, j, .skipOriginal) }
                if j < m {
                    let edge = (i == 0 && j < max(0, m - n)) || (i == n && j >= n)
                    take(i, j + 1, here + (extras[j] ? 0.12 : edge ? 0.16 : m > n ? 0.55 : 0.95), i, j, .skipTranslated)
                }
                if i < n, j < m { take(i + 1, j + 1, here + 0.2 + offset(x + 0.5, y + 0.5) + abs(a[i] - b[j]) * 0.25, i, j, .match) }
                if i < n, j + 1 < m {
                    let short = b[j] < 0.9 && b[j + 1] < 0.9
                    let joined = min(0.28, Self.continuation(translated[j], translated[j + 1], translated) * 0.1)
                    let length = abs(a[i] - (b[j] + b[j + 1]) / 1.35) * 0.2
                    take(i + 1, j + 2, here + (short ? 0.22 : 0.48) - joined + offset(x + 0.5, y + 1) + length, i, j, .split)
                }
                if i + 1 < n, j < m {
                    take(i + 2, j + 1, here + 0.5 + offset(x + 1, y + 0.5) + abs((a[i] + a[i + 1]) / 1.35 - b[j]) * 0.2, i, j, .merge)
                }
            }
        }
        var i = n, j = m
        while i > 0 || j > 0, let step = from[i][j] {
            switch step.step {
            case .match: out[step.i] = translated[step.j]
            case .split: out[step.i] = "\(translated[step.j]) \(translated[step.j + 1])"
            case .merge:
                out[step.i] = translated[step.j]
                out[step.i + 1] = translated[step.j]
            case .skipOriginal, .skipTranslated: break
            }
            (i, j) = (step.i, step.j)
        }
        return out
    }

    /// The paste has one line too many: finds the two that belong together.
    private func splitOne(_ originals: [String], _ translated: [String], _ a: [Double], _ b: [Double]) -> [String?] {
        let scores = originals.indices.map { at -> Double in
            var score = originals.indices.reduce(0.0) { sum, i in
                sum + (i < at ? abs(a[i] - b[i]) : i == at ? abs(a[i] - (b[i] + b[i + 1]) / 1.35) : abs(a[i] - b[i + 1]))
            }
            score += (b[at] + b[at + 1]) * 0.05
            score -= Self.continuation(translated[at], translated[at + 1], translated) * 0.35
            return b[at] < 0.72 || b[at + 1] < 0.72 ? score - 0.85 : score
        }
        let best = scores.indices.min { scores[$0] < scores[$1] } ?? 0
        return originals.indices.map { $0 < best ? translated[$0] : $0 == best ? "\(translated[$0]) \(translated[$0 + 1])" : translated[$0 + 1] }
    }

    /// The paste has one line too few: finds the one that covers two lyric lines.
    private func mergeOne(_ originals: [String], _ translated: [String], _ a: [Double], _ b: [Double]) -> [String?] {
        let scores = translated.indices.map { at -> Double in
            var score = translated.indices.reduce(0.0) { sum, j in
                sum + (j < at ? abs(a[j] - b[j]) : j == at ? abs((a[j] + a[j + 1]) / 1.35 - b[j]) : abs(a[j + 1] - b[j]))
            }
            if b[at] > 1.45 { score -= 0.9 }
            if b[at] < 0.85 { score += 0.45 }
            return score
        }
        let best = scores.indices.min { scores[$0] < scores[$1] } ?? 0
        return originals.indices.map { translated[$0 <= best ? $0 : $0 - 1] }
    }
}
