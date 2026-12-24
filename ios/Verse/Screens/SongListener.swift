import AVFoundation
import Observation

/// Hears the song through the microphone while it plays out loud. The sound is measured and thrown away at once: it is
/// not recorded and never leaves the phone.
@MainActor @Observable
final class SongListener {
    @ObservationIgnored private let ear = Ear()
    @ObservationIgnored private var isWanted = false

    /// The bars, or nil when there is nothing to hear.
    var heights: [Double]? { isWanted ? ear.heights : nil }

    init() {
        let center = NotificationCenter.default
        // Headphones that come or go decide whether there is anything to hear.
        for name in [AVAudioSession.routeChangeNotification, AVAudioSession.interruptionNotification, .AVAudioEngineConfigurationChange] {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in
                    guard let self, self.isWanted else { return }
                    self.ear.update(true)
                }
            }
        }
    }

    func listen(_ on: Bool) {
        guard on != isWanted else { return }
        isWanted = on
        ear.update(on)
    }

    /// Asks once. False when the listener said no.
    static func mayListen() async -> Bool { await AVAudioApplication.requestRecordPermission() }

    /// Works on its own queue, since starting the microphone takes a moment.
    private final class Ear: @unchecked Sendable {
        private let queue = DispatchQueue(label: "verse.ear")
        private let lock = NSLock()
        private var engine: AVAudioEngine?
        private var meter: LiveMeter?

        var heights: [Double]? { lock.withLock { meter.flatMap { $0.isHearing ? $0.heights : nil } } }

        func update(_ wanted: Bool) {
            queue.async { [self] in
                let session = AVAudioSession.sharedInstance()
                // Only when sound comes from the phone's own speaker. Starting the microphone with headphones on could
                // move Spotify to the speaker, and the microphone would not hear them anyway.
                let isOutLoud = session.currentRoute.outputs.allSatisfy { $0.portType == .builtInSpeaker }
                guard wanted, isOutLoud, AVAudioApplication.shared.recordPermission == .granted else { return stop(session) }
                if engine?.isRunning == true { return }
                stop(session)
                start(session)
            }
        }

        private func start(_ session: AVAudioSession) {
            do {
                // Mixing leaves Spotify playing.
                try session.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .defaultToSpeaker])
                try session.setPreferredIOBufferDuration(0.01)
                try session.setActive(true)
                let engine = AVAudioEngine(), input = engine.inputNode, format = input.outputFormat(forBus: 0)
                guard format.sampleRate > 0, format.channelCount > 0, let spectrum = Spectrum(sampleRate: format.sampleRate) else { return stop(session) }
                lock.withLock { meter = LiveMeter() }
                var last: [Float] = []
                let hop = Int(format.sampleRate / 60)
                input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
                    guard let self, let data = buffer.floatChannelData else { return }
                    last.append(contentsOf: UnsafeBufferPointer(start: data[0], count: Int(buffer.frameLength)))
                    while last.count >= spectrum.size {
                        let row = last.withUnsafeBufferPointer { spectrum.levels($0.baseAddress!) }
                        last.removeFirst(hop)
                        self.lock.withLock { self.meter?.hear(row, after: Double(hop) / format.sampleRate) }
                    }
                }
                try engine.start()
                self.engine = engine
            } catch {
                stop(session)
            }
        }

        private func stop(_ session: AVAudioSession) {
            lock.withLock { meter = nil }
            guard let engine else { return }
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
            self.engine = nil
            // Gives the speaker back the way it was.
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            try? session.setCategory(.ambient)
        }
    }
}
