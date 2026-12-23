import Accelerate
import CoreAudio
import Foundation

private let bandCount = 24
private let fftSize = 4096

final class SpectrumTap {
    private var tapID = AudioObjectID(kAudioObjectUnknown)
    private var deviceID = AudioObjectID(kAudioObjectUnknown)
    private var procID: AudioDeviceIOProcID?
    private var sampleRate = 48000.0
    private var window = [Float](repeating: 0, count: fftSize)
    private var ring = [Float](repeating: 0, count: fftSize)
    private var writeIndex = 0
    private let lock = NSLock()
    private var latestBands = [Float](repeating: 0, count: bandCount)
    private var latestLevel: Float = 0
    private var fftSetup: FFTSetup?
    private var log2n: vDSP_Length = 0

    init() {
        log2n = vDSP_Length(log2(Float(fftSize)))
        fftSetup = vDSP_create_fftsetup(log2n, FFTRadix(kFFTRadix2))
        vDSP_hann_window(&window, vDSP_Length(fftSize), Int32(vDSP_HANN_NORM))
    }

    deinit {
        stop()
        if let fftSetup {
            vDSP_destroy_fftsetup(fftSetup)
        }
    }

    func start() throws {
        let processes = spotifyProcessObjects()
        if processes.isEmpty {
            throw NSError(domain: "Handline", code: 1, userInfo: [NSLocalizedDescriptionKey: "Spotify audio is not available to tap"])
        }
        let description = CATapDescription(stereoMixdownOfProcesses: processes)
        description.name = "Handline Spotify"
        description.isPrivate = true
        description.muteBehavior = .unmuted

        var createdTap = AudioObjectID(kAudioObjectUnknown)
        let tapStatus = AudioHardwareCreateProcessTap(description, &createdTap)
        guard tapStatus == noErr else {
            throw NSError(domain: "Handline", code: Int(tapStatus), userInfo: [NSLocalizedDescriptionKey: "Spotify audio could not be tapped (\(tapStatus))"])
        }
        tapID = createdTap

        var uidSize = UInt32(MemoryLayout<CFString>.size)
        var tapUID: CFString = "" as CFString
        var uidAddress = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyUID,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: 0
        )
        let uidStatus = withUnsafeMutablePointer(to: &tapUID) { pointer in
            AudioObjectGetPropertyData(tapID, &uidAddress, 0, nil, &uidSize, pointer)
        }
        guard uidStatus == noErr else {
            throw NSError(domain: "Handline", code: Int(uidStatus), userInfo: [NSLocalizedDescriptionKey: "Spotify tap UID could not be read"])
        }

        let aggregate: [String: Any] = [
            kAudioAggregateDeviceNameKey: "Handline Spectrum",
            kAudioAggregateDeviceUIDKey: "com.handline.spectrum.\(UUID().uuidString)",
            kAudioAggregateDeviceIsPrivateKey: 1,
            kAudioAggregateDeviceTapListKey: [
                [
                    kAudioSubTapUIDKey: tapUID,
                    kAudioSubTapDriftCompensationKey: 1,
                ]
            ],
        ]
        var createdDevice = AudioObjectID(kAudioObjectUnknown)
        let deviceStatus = AudioHardwareCreateAggregateDevice(aggregate as CFDictionary, &createdDevice)
        guard deviceStatus == noErr else {
            throw NSError(domain: "Handline", code: Int(deviceStatus), userInfo: [NSLocalizedDescriptionKey: "Spectrum device could not be created (\(deviceStatus))"])
        }
        deviceID = createdDevice
        sampleRate = readSampleRate(deviceID)

        var createdProc: AudioDeviceIOProcID?
        let procStatus = AudioDeviceCreateIOProcIDWithBlock(&createdProc, deviceID, nil) { [weak self] _, inputData, _, _, _ in
            self?.consume(inputData)
        }
        guard procStatus == noErr, let createdProc else {
            throw NSError(domain: "Handline", code: Int(procStatus), userInfo: [NSLocalizedDescriptionKey: "Spectrum listener could not start"])
        }
        procID = createdProc
        let startStatus = AudioDeviceStart(deviceID, createdProc)
        guard startStatus == noErr else {
            throw NSError(domain: "Handline", code: Int(startStatus), userInfo: [NSLocalizedDescriptionKey: "Spectrum device could not start"])
        }
    }

    func snapshot() -> (bands: [Float], level: Float) {
        lock.lock()
        defer { lock.unlock() }
        analyzeLocked()
        return (latestBands, latestLevel)
    }

    func stop() {
        if let procID, deviceID != kAudioObjectUnknown {
            AudioDeviceStop(deviceID, procID)
            AudioDeviceDestroyIOProcID(deviceID, procID)
        }
        procID = nil
        if deviceID != kAudioObjectUnknown {
            AudioHardwareDestroyAggregateDevice(deviceID)
            deviceID = AudioObjectID(kAudioObjectUnknown)
        }
        if tapID != kAudioObjectUnknown {
            AudioHardwareDestroyProcessTap(tapID)
            tapID = AudioObjectID(kAudioObjectUnknown)
        }
    }

    private func consume(_ inputData: UnsafePointer<AudioBufferList>) {
        let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inputData))
        guard !buffers.isEmpty else { return }
        var frames = Int.max
        var sources: [(samples: UnsafeMutablePointer<Float>, channels: Int)] = []
        for buffer in buffers {
            guard let data = buffer.mData else { continue }
            let channels = max(1, Int(buffer.mNumberChannels))
            let count = Int(buffer.mDataByteSize) / (MemoryLayout<Float>.size * channels)
            if count <= 0 { continue }
            frames = min(frames, count)
            sources.append((data.assumingMemoryBound(to: Float.self), channels))
        }
        guard frames != Int.max, frames > 0, !sources.isEmpty else { return }
        lock.lock()
        for frame in 0..<frames {
            var mixed: Float = 0
            var parts = 0
            for source in sources {
                for channel in 0..<source.channels {
                    mixed += source.samples[frame * source.channels + channel]
                    parts += 1
                }
            }
            ring[writeIndex] = mixed / Float(max(1, parts))
            writeIndex = (writeIndex + 1) % fftSize
        }
        lock.unlock()
    }

    private func analyzeLocked() {
        guard let fftSetup else { return }
        var windowed = [Float](repeating: 0, count: fftSize)
        for i in 0..<fftSize {
            windowed[i] = ring[(writeIndex + i) % fftSize] * window[i]
        }
        var real = [Float](repeating: 0, count: fftSize / 2)
        var imag = [Float](repeating: 0, count: fftSize / 2)
        var magnitudes = [Float](repeating: 0, count: fftSize / 2)
        real.withUnsafeMutableBufferPointer { realPtr in
            imag.withUnsafeMutableBufferPointer { imagPtr in
                var split = DSPSplitComplex(realp: realPtr.baseAddress!, imagp: imagPtr.baseAddress!)
                windowed.withUnsafeBytes { raw in
                    raw.baseAddress!.withMemoryRebound(to: DSPComplex.self, capacity: fftSize / 2) { complex in
                        vDSP_ctoz(complex, 2, &split, 1, vDSP_Length(fftSize / 2))
                    }
                }
                vDSP_fft_zrip(fftSetup, &split, 1, log2n, FFTDirection(FFT_FORWARD))
                vDSP_zvmags(&split, 1, &magnitudes, 1, vDSP_Length(fftSize / 2))
            }
        }

        var bands = [Float](repeating: 0, count: bandCount)
        let nyquist = Float(sampleRate / 2)
        for band in 0..<bandCount {
            let lowHz = 40 * pow(nyquist / 40, Float(band) / Float(bandCount))
            let highHz = 40 * pow(nyquist / 40, Float(band + 1) / Float(bandCount))
            let lowBin = max(1, Int(lowHz / nyquist * Float(fftSize / 2)))
            let highBin = min(fftSize / 2 - 1, max(lowBin + 1, Int(highHz / nyquist * Float(fftSize / 2))))
            var sum: Float = 0
            for bin in lowBin..<highBin {
                sum += magnitudes[bin]
            }
            let mean = sum / Float(max(1, highBin - lowBin))
            let mag = sqrt(max(mean, 0)) / Float(fftSize)
            let db = 20 * log10(max(mag, 1e-8))
            let norm = max(0, min(1, (db + 72) / 48))
            bands[band] = latestBands[band] * 0.42 + norm * 0.58
        }
        var rms: Float = 0
        vDSP_rmsqv(ring, 1, &rms, vDSP_Length(fftSize))
        latestLevel = latestLevel * 0.6 + min(1, rms * 4) * 0.4
        latestBands = bands
    }
}

private func spotifyProcessObjects() -> [AudioObjectID] {
    var address = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyProcessObjectList,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: 0
    )
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size) == noErr else {
        return []
    }
    let count = Int(size) / MemoryLayout<AudioObjectID>.size
    var ids = [AudioObjectID](repeating: 0, count: count)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &ids) == noErr else {
        return []
    }
    return ids.filter { id in
        let bundle = processBundleID(id).lowercased()
        return bundle.contains("spotify")
    }
}

private func processBundleID(_ id: AudioObjectID) -> String {
    var address = AudioObjectPropertyAddress(
        mSelector: kAudioProcessPropertyBundleID,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: 0
    )
    var size = UInt32(MemoryLayout<CFString>.size)
    var value: CFString = "" as CFString
    let status = withUnsafeMutablePointer(to: &value) { pointer in
        AudioObjectGetPropertyData(id, &address, 0, nil, &size, pointer)
    }
    return status == noErr ? (value as String) : ""
}

private func readSampleRate(_ device: AudioObjectID) -> Double {
    var address = AudioObjectPropertyAddress(
        mSelector: kAudioDevicePropertyNominalSampleRate,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: 0
    )
    var rate = 48000.0
    var size = UInt32(MemoryLayout<Double>.size)
    _ = AudioObjectGetPropertyData(device, &address, 0, nil, &size, &rate)
    return rate
}

private func emit(_ payload: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: payload),
          let line = String(data: data, encoding: .utf8)
    else { return }
    print(line)
    fflush(stdout)
}

let tap = SpectrumTap()
do {
    try tap.start()
} catch {
    emit(["ok": false, "error": error.localizedDescription, "bands": Array(repeating: 0, count: bandCount), "level": 0])
    exit(1)
}

signal(SIGINT) { _ in exit(0) }
signal(SIGTERM) { _ in exit(0) }

while true {
    let snap = tap.snapshot()
    emit([
        "ok": true,
        "bands": snap.bands.map { Double($0) },
        "level": Double(snap.level),
    ])
    Thread.sleep(forTimeInterval: 1.0 / 30.0)
}
