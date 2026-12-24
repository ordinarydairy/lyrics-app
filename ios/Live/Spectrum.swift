import Accelerate

/// Splits a moment of sound into bands, from low to high.
final class Spectrum: @unchecked Sendable {
    static let bands = 24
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
        edges = (0...Self.bands).map { low * pow(high / low, Double($0) / Double(Self.bands)) * bins }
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
        return (0..<Self.bands).map { band in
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
