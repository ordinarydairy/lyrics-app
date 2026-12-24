import Foundation

/// The bars behind the lyrics. iOS does not let an app hear another app, so they move with the words as they are sung.
enum Visualizer {
    static let bands = 24

    /// Every moment that moves the bars: the words, or the start of a line that has no word times.
    static func beats(_ lines: [LyricLine]) -> [Int] {
        lines.flatMap { line -> [Int] in
            if Instrumental.isInstrumental(line.original) { return [] }
            if let words = line.words, !words.isEmpty { return words.map(\.timeMs) }
            return line.timeMs.map { [$0] } ?? []
        }.sorted()
    }

    /// How tall each bar is, from 0 to 1.
    static func heights(at ms: Int, beats: [Int]) -> [Double] {
        let time = Double(ms) / 1000
        var out = (0..<bands).map { i in
            let x = Double(i)
            return 0.1 + 0.035 * sin(time * 1.3 + x * 0.55) + 0.03 * sin(time * 2.1 - x * 0.9)
        }
        // The first beat after now, found by halving. Older beats have died down after a second and a half.
        var low = 0, high = beats.count
        while low < high {
            let middle = (low + high) / 2
            if beats[middle] <= ms { low = middle + 1 } else { high = middle }
        }
        var n = low - 1
        while n >= 0, ms - beats[n] < 1500 {
            let age = Double(ms - beats[n]) / 1000
            let strength = min(1, age / 0.07) * exp(-age / 0.38)
            // Each beat rises somewhere else, always in the same place for the same word.
            let center = Double((n &* 7 &+ 5) % bands)
            for i in out.indices {
                let away = (Double(i) - center) / 3.4
                out[i] += strength * (0.18 + 0.55 * exp(-away * away))
            }
            n -= 1
        }
        return out.map { min(1, max(0.04, $0)) }
    }
}
