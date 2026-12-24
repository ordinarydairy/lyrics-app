import Foundation

/// Turns live sound into bar heights. Keeps to the range of the last seconds, so a quiet speaker fills
/// the bars as well as a loud one.
struct LiveMeter {
    private var top: [Float] = [], bottom: [Float] = []
    private var shown = [Float](repeating: 0, count: Spectrum.bands)
    /// How much all bands together rise and fall, in decibels. Notes and drums move many bands at once, while the
    /// noise of a room moves each one by itself.
    var movement: Float { spread.squareRoot() }
    private var middle: Float = 0, spread: Float = 0
    private var time = 0.0

    /// False when there is no music to hear, such as with headphones or the volume off.
    private(set) var isHearing = true
    var heights: [Double] { shown.map { max(0.04, Double($0)) } }

    /// Takes the strength of every band in decibels, `secs` after the last time.
    mutating func hear(_ row: [Float], after secs: Double, isSilent: Bool = false) {
        guard row.count == Spectrum.bands else { return }
        // The pause between two songs says nothing about how loud the music is, so the range stays.
        if isSilent { return shown = shown.map { max(0, $0 - 2.4 * Float(secs)) } }
        let mean = row.reduce(0, +) / Float(row.count)
        if top.isEmpty { (top, bottom, middle) = (row, row, mean) }
        time += secs
        let step = Float(secs)
        middle += (mean - middle) * min(1, step / 2)
        // Noise alone stays under 0.85, and quiet songs over it. Two limits keep the bars from switching back and forth.
        defer { if time > 4 { isHearing = movement > (isHearing ? 0.86 : 1) } }
        spread += ((mean - middle) * (mean - middle) - spread) * min(1, step / 3)
        for band in row.indices {
            let level = row[band]
            top[band] = level > top[band] ? top[band] + (level - top[band]) * min(1, step * 25) : top[band] - 4 * step
            bottom[band] = level < bottom[band] ? bottom[band] + (level - bottom[band]) * min(1, step * 8) : bottom[band] + 5 * step
            bottom[band] = min(max(bottom[band], top[band] - 36), top[band])
            let range = top[band] - bottom[band]
            // The quiet end of the range is mostly the room, so the bars start above it.
            let floor = bottom[band] + range * 0.25
            let height = pow(max(0, min(1, (level - floor) / max(12, top[band] - floor))), 1.4)
            shown[band] = height > shown[band] ? shown[band] + (height - shown[band]) * min(1, step * 45) : max(height, shown[band] - 2.4 * step)
        }
    }
}

/// Turns sound that arrives in pieces into bars. The sound comes in on one thread and the bars are read on another.
final class LiveSound: @unchecked Sendable {
    private let lock = NSLock()
    private var spectrum: Spectrum?
    private var meter = LiveMeter()
    private var rate = 0.0
    private var waiting: [Float] = []
    /// The bars of the last second, with the time their sound was made.
    private var past: [(at: Double, heights: [Double])] = []
    private var loudest: Float = 0
    private var late = 0.0

    /// False as long as nothing but silence came in.
    var isAnything: Bool { lock.withLock { loudest > 0.00003 } }

    /// The bars at a moment, or nil when there is no music to hear.
    func heights(at time: Double = .infinity) -> [Double]? {
        lock.withLock { meter.isHearing ? (past.last { $0.at <= time } ?? past.first)?.heights : nil }
    }

    /// How long after its start a piece arrives, in seconds. Bars that wait as long never run out between two pieces.
    var delay: Double { lock.withLock { late } }
    var isHearing: Bool { lock.withLock { meter.isHearing } }

    /// Takes the next piece of sound, which starts at `time` and came in at `arrival`. Returns the new bars.
    @discardableResult
    func hear(_ samples: UnsafeBufferPointer<Float>, sampleRate: Double, at time: Double, arrival: Double? = nil) -> [(at: Double, heights: [Double])] {
        lock.withLock {
            if let arrival { late = min(0.6, max(arrival - time, late * 0.995)) }
            if sampleRate != rate { (rate, spectrum, waiting) = (sampleRate, Spectrum(sampleRate: sampleRate), []) }
            guard let spectrum, !samples.isEmpty else { return [] }
            let first = time - Double(waiting.count) / rate, hop = Int(rate / 60)
            for sample in samples { loudest = max(loudest, abs(sample)) }
            waiting.append(contentsOf: samples)
            var start = 0, new: [(at: Double, heights: [Double])] = []
            while waiting.count - start >= spectrum.size {
                let row = waiting.withUnsafeBufferPointer { spectrum.levels($0.baseAddress! + start) }
                // Part of the piece may still be silent when a song starts.
                let isSilent = waiting[start..<start + spectrum.size / 2].allSatisfy { abs($0) < 0.00003 }
                meter.hear(row, after: Double(hop) / rate, isSilent: isSilent)
                new.append((first + Double(start + spectrum.size) / rate, meter.heights))
                start += hop
            }
            waiting.removeFirst(min(start, waiting.count))
            past.append(contentsOf: new)
            if past.count > 90 { past.removeFirst(past.count - 60) }
            return new
        }
    }

    func reset() {
        lock.withLock { (meter, waiting, past, loudest, late) = (LiveMeter(), [], [], 0, 0) }
    }
}
