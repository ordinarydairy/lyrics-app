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
        private let sound = LiveSound()
        private var engine: AVAudioEngine?

        var heights: [Double]? { sound.heights() }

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
                guard format.sampleRate > 0, format.channelCount > 0 else { return stop(session) }
                sound.reset()
                input.installTap(onBus: 0, bufferSize: 1024, format: format) { [sound] buffer, _ in
                    guard let data = buffer.floatChannelData else { return }
                    sound.hear(UnsafeBufferPointer(start: data[0], count: Int(buffer.frameLength)), sampleRate: format.sampleRate, at: 0)
                }
                try engine.start()
                self.engine = engine
            } catch {
                stop(session)
            }
        }

        private func stop(_ session: AVAudioSession) {
            sound.reset()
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
