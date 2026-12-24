import Foundation

/// Turns what the microphone hears into bar heights. Keeps to the range of the last seconds, so a quiet speaker fills
/// the bars as well as a loud one.
struct LiveMeter {
    private var top: [Float] = [], bottom: [Float] = []
    private var shown = [Float](repeating: 0, count: SongSound.bands)
    /// How much all bands together rise and fall, in decibels. Notes and drums move many bands at once, while the
    /// noise of a room moves each one by itself.
    var movement: Float { spread.squareRoot() }
    private var middle: Float = 0, spread: Float = 0
    private var time = 0.0

    /// False when there is no music to hear, such as with headphones or the volume off.
    private(set) var isHearing = true
    var heights: [Double] { shown.map { max(0.04, Double($0)) } }

    /// Takes the strength of every band in decibels, `secs` after the last time.
    mutating func hear(_ row: [Float], after secs: Double) {
        guard row.count == SongSound.bands else { return }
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
            bottom[band] = min(bottom[band], top[band])
            let range = top[band] - bottom[band]
            // The quiet end of the range is mostly the room, so the bars start above it.
            let floor = bottom[band] + range * 0.25
            let height = pow(max(0, min(1, (level - floor) / max(12, top[band] - floor))), 1.4)
            shown[band] = height > shown[band] ? shown[band] + (height - shown[band]) * min(1, step * 45) : max(height, shown[band] - 2.4 * step)
        }
    }
}
