import Accelerate
import AVFoundation
import Foundation

/// How a song sounds: how strong each band of its sound is, from low to high, over the half minute the music stores
/// play as a sample. The rest of the song repeats that part in time with its beat.
struct SongSound: Codable, Equatable {
    static let bands = 24
    static let rate = 50.0

    /// One row of bands for every fiftieth of a second, from 0 to 255.
    var frames: [UInt8]
    /// The length of one beat in seconds.
    var beat: Double
    /// Where in the sample a beat falls, in seconds.
    var firstBeat: Double
    /// How far the sample is moved so that its beats fall on those of the song.
    var shift = 0.0

    var count: Int { frames.count / Self.bands }
    var length: Double { Double(count) / Self.rate }

    /// How tall each bar is at a moment of the song, from 0 to 1.
    func heights(at secs: Double) -> [Double] {
        guard count > 1 else { return Self.rest(at: secs) }
        // Two bars at a time, so that the beat goes on where the sample starts over.
        let times = max(1, ((length - 0.1) / (beat * 8)).rounded(.down))
        let loop = min(length - 0.1, beat * 8 * times)
        var at = (secs - shift).truncatingRemainder(dividingBy: loop)
        if at < 0 { at += loop }
        let exact = at * Self.rate, first = min(count - 2, Int(exact)), part = min(1, exact - Double(first))
        return (0..<Self.bands).map { band in
            let a = Double(frames[first * Self.bands + band]), b = Double(frames[(first + 1) * Self.bands + band])
            return max(0.04, (a + (b - a) * part) / 255)
        }
    }

    /// Moves the beats to where the words are sung. The sample does not say which part of the song it is, but words
    /// start on the beat more often than beside it.
    func aligned(to words: [Double]) -> SongSound {
        var next = self
        guard !words.isEmpty else { return next }
        next.shift = Self.phase(words.map { ($0, 1) }, beat).secs - firstBeat
        return next
    }

    /// Where in a beat most of the strength is, in seconds, and how clearly.
    static func phase(_ points: [(at: Double, weight: Double)], _ beat: Double) -> (secs: Double, strength: Double) {
        var x = 0.0, y = 0.0
        for point in points {
            let turn = point.at / beat * 2 * .pi
            x += cos(turn) * point.weight
            y += sin(turn) * point.weight
        }
        return (atan2(y, x) / (2 * .pi) * beat, (x * x + y * y).squareRoot())
    }

    /// Slow waves, for a song whose sound is not known.
    static func rest(at secs: Double) -> [Double] {
        (0..<bands).map { band -> Double in
            let x = Double(band)
            return 0.13 + 0.05 * sin(secs * 0.9 + x * 0.55) + 0.04 * sin(secs * 1.4 - x * 0.9)
        }
    }
}

/// Measures a sample.
enum SoundReader {
    private static let sampleRate = 22050.0
    private static let hop = 441

    static func read(_ file: URL) throws -> SongSound? { measure(try samples(file)) }

    /// The file as one channel of 22,050 samples a second.
    static func samples(_ url: URL) throws -> [Float] {
        let file = try AVAudioFile(forReading: url)
        guard let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false),
              let converter = AVAudioConverter(from: file.processingFormat, to: format) else { return [] }
        var out: [Float] = []
        // A sample is 30 seconds. Never reads more than a minute, whatever the file says.
        while out.count < Int(sampleRate * 60), let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 16384) {
            var problem: NSError?
            let status = converter.convert(to: buffer, error: &problem) { wanted, state in
                guard let input = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: wanted),
                      (try? file.read(into: input, frameCount: wanted)) != nil, input.frameLength > 0 else {
                    state.pointee = .endOfStream
                    return nil
                }
                state.pointee = .haveData
                return input
            }
            if let problem { throw problem }
            if let data = buffer.floatChannelData, buffer.frameLength > 0 {
                out.append(contentsOf: UnsafeBufferPointer(start: data[0], count: Int(buffer.frameLength)))
            }
            if status != .haveData { break }
        }
        return out
    }

    static func measure(_ samples: [Float]) -> SongSound? {
        let levels = levels(samples)
        guard levels.count > Int(SongSound.rate * 8) else { return nil }
        let rises = rises(levels), points = rises.enumerated().map { (at: Double($0.offset) / SongSound.rate, weight: max(0, $0.element)) }
        var beat = beat(rises), first = SongSound.phase(points, beat)
        // A fast song can read as half its speed. Then its notes fall as much between the beats as on them.
        let twice = SongSound.phase(points, beat / 2)
        if beat > 0.6, twice.strength > first.strength * 2 { (beat, first) = (beat / 2, twice) }
        return SongSound(frames: painted(levels), beat: beat, firstBeat: first.secs)
    }

    /// How much louder each moment is than the one before. That is where notes start.
    private static func rises(_ levels: [[Float]]) -> [Double] {
        var out = [Double](repeating: 0, count: levels.count)
        for i in 2..<levels.count {
            for band in 0..<SongSound.bands { out[i] += Double(max(0, levels[i][band] - levels[i - 2][band])) }
        }
        return standard(out)
    }

    /// The strength of every band in decibels, fifty times a second.
    private static func levels(_ samples: [Float]) -> [[Float]] {
        guard let spectrum = Spectrum(sampleRate: sampleRate), samples.count > spectrum.size else { return [] }
        return samples.withUnsafeBufferPointer { all in
            stride(from: 0, through: samples.count - spectrum.size, by: hop).map { spectrum.levels(all.baseAddress! + $0) }
        }
    }

    /// Turns the levels into bar heights. Each band uses its own range, so the high ones move as much as the bass.
    private static func painted(_ levels: [[Float]]) -> [UInt8] {
        let ranges = (0..<SongSound.bands).map { band -> (Float, Float) in
            let sorted = levels.map { $0[band] }.sorted()
            let top = sorted[Int(Double(sorted.count - 1) * 0.985)], bottom = sorted[Int(Double(sorted.count - 1) * 0.12)]
            return (max(bottom, top - 34), max(top, bottom + 9))
        }
        var shown = [Float](repeating: 0, count: SongSound.bands)
        return levels.flatMap { row in
            (0..<SongSound.bands).map { band -> UInt8 in
                let (bottom, top) = ranges[band]
                let height = pow(max(0, min(1, (row[band] - bottom) / (top - bottom))), 1.5)
                // Jumps up with a note and falls back slower, the way meters do.
                shown[band] = height > shown[band] ? shown[band] + (height - shown[band]) * 0.8 : max(height, shown[band] - 0.045)
                return UInt8(shown[band] * 255)
            }
        }
    }

    /// Takes the slow changes out and gives every signal the same strength.
    private static func standard(_ values: [Double]) -> [Double] {
        let reach = Int(SongSound.rate / 2)
        var sums = [0.0]
        for value in values { sums.append(sums.last! + value) }
        let flat = values.indices.map { i -> Double in
            let from = max(0, i - reach), to = min(values.count, i + reach + 1)
            return max(0, values[i] - (sums[to] - sums[from]) / Double(to - from))
        }
        let mean = flat.reduce(0, +) / Double(flat.count)
        let spread = (flat.reduce(0) { $0 + ($1 - mean) * ($1 - mean) } / Double(flat.count)).squareRoot()
        return flat.map { ($0 - mean) / max(spread, 1e-9) }
    }

    /// The length of a beat in seconds, from how well the sound fits itself when moved by many beats.
    private static func beat(_ rises: [Double]) -> Double {
        let most = rises.count * 2 / 3
        let fits = (0..<most).map { lag -> Double in
            var sum = 0.0
            vDSP_dotprD(rises, 1, Array(rises[lag...]), 1, &sum, vDSP_Length(rises.count - lag))
            return sum / Double(rises.count - lag)
        }
        func fit(_ lag: Double) -> Double {
            let i = Int(lag)
            return i + 1 < most ? fits[i] + (fits[i + 1] - fits[i]) * (lag - Double(i)) : 0
        }
        var best = (score: -Double.infinity, beat: 0.5)
        // From 60 to 190 beats a minute. Steps this small stay within a frame over the whole sample.
        var length = 60.0 / 190
        while length <= 1 {
            let lag = length * SongSound.rate, times = Int(Double(most - 2) / lag)
            let score = (1...max(1, times)).reduce(0) { $0 + fit(lag * Double($1)) } / Double(max(1, times))
            // Of the speeds that fit equally well, people tap the one near 120.
            let usual = exp(-pow(log2(0.5 / length), 2) / 1.6)
            if score * usual > best.score { best = (score * usual, length) }
            length *= 1.0002
        }
        // Most songs are made at a whole or half number of beats a minute. Being exact keeps the end of a song in time.
        let speed = 60 / best.beat, round = (speed * 2).rounded() / 2
        return abs(speed - round) < 0.08 ? 60 / round : best.beat
    }
}

/// Splits a moment of sound into bands, from low to high.
final class Spectrum: @unchecked Sendable {
    /// How many samples a moment has.
    let size: Int
    private let half: Int, steps: vDSP_Length
    private let setup: FFTSetup
    private let edges: [Double]
    private var window: [Float], part: [Float], real: [Float], imaginary: [Float], power: [Float]

    init?(sampleRate: Double) {
        steps = sampleRate > 30000 ? 11 : 10
        size = 1 << steps
        half = size / 2
        guard let setup = vDSP_create_fftsetup(steps, FFTRadix(kFFTRadix2)) else { return nil }
        self.setup = setup
        window = [Float](repeating: 0, count: size)
        vDSP_hann_window(&window, vDSP_Length(size), Int32(vDSP_HANN_NORM))
        part = window
        real = [Float](repeating: 0, count: half)
        (imaginary, power) = (real, real)
        let low = 45.0, high = min(10000, sampleRate * 0.45), bins = Double(size) / sampleRate
        edges = (0...SongSound.bands).map { low * pow(high / low, Double($0) / Double(SongSound.bands)) * bins }
    }

    deinit { vDSP_destroy_fftsetup(setup) }

    /// The strength of every band in decibels. Reads `size` samples.
    func levels(_ samples: UnsafePointer<Float>) -> [Float] {
        vDSP_vmul(samples, 1, window, 1, &part, 1, vDSP_Length(size))
        real.withUnsafeMutableBufferPointer { real in
            imaginary.withUnsafeMutableBufferPointer { imaginary in
                var split = DSPSplitComplex(realp: real.baseAddress!, imagp: imaginary.baseAddress!)
                part.withUnsafeBytes { vDSP_ctoz($0.bindMemory(to: DSPComplex.self).baseAddress!, 2, &split, 1, vDSP_Length(half)) }
                vDSP_fft_zrip(setup, &split, 1, steps, FFTDirection(FFT_FORWARD))
                vDSP_zvmags(&split, 1, &power, 1, vDSP_Length(half))
            }
        }
        return (0..<SongSound.bands).map { band in
            // The lowest bands are narrower than one step of the measurement, so they take a share of it.
            let from = edges[band], to = edges[band + 1]
            var sum: Float = 0
            var bin = Int(from)
            while Double(bin) < to, bin < half {
                if bin > 0 { sum += power[bin] * Float(min(to, Double(bin + 1)) - max(from, Double(bin))) }
                bin += 1
            }
            return 10 * log10(sum + 1e-6)
        }
    }
}
