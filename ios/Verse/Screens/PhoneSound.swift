import AVFoundation
import Observation
#if canImport(ScreenCaptureKit)
import ScreenCaptureKit
#endif

/// Hears what the iPhone plays, also through headphones. iOS lets an app have that sound as part of sharing the screen,
/// after the listener agrees in a sheet of iOS itself. Verse throws the picture away and only measures the sound. Nothing
/// is recorded and nothing leaves the phone.
@MainActor @Observable
final class PhoneSound {
    enum Way {
        /// The app gets the sound itself. New in iOS 27, which no longer supports the other way.
        case sharing
        /// The sound extension gets it and tells the app how tall the bars are.
        case broadcast
    }

    /// Nil in the Simulator, which has neither.
    static var way: Way? = {
        #if canImport(ScreenCaptureKit) && !targetEnvironment(macCatalyst)
        if #available(iOS 27.0, *) { return SCContentSharingPicker.shared.isAvailable ? .sharing : nil }
        #endif
        #if targetEnvironment(simulator) || targetEnvironment(macCatalyst)
        return nil
        #else
        return .broadcast
        #endif
    }()

    private(set) var isOn = false
    /// Says what went wrong when iOS ends it.
    @ObservationIgnored var onProblem: (String) -> Void = { _ in }
    @ObservationIgnored private let sound = LiveSound()
    @ObservationIgnored private lazy var board = SoundBoard.shared()
    @ObservationIgnored private var latency = 0.0
    @ObservationIgnored private var end: (() -> Void)?
    @ObservationIgnored private var rest: Task<Void, Never>?

    /// The bars for what is heard right now, or nil when there is nothing to hear.
    var heights: [Double]? {
        guard isOn else { return nil }
        let now = SoundBoard.now
        if Self.way == .broadcast { return board.flatMap { $0.heights(at: now - max(latency, $0.delay)) } }
        return sound.heights(at: now - max(latency, sound.delay))
    }
    /// False when iOS hands over nothing but silence.
    var isAnything: Bool { Self.way == .broadcast ? board?.isAnything == true : sound.isAnything }

    init() {
        NotificationCenter.default.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.readLatency() }
        }
    }

    /// Wireless headphones play the sound a moment after the phone makes it, so the bars wait as long.
    private func readLatency() { latency = min(0.6, max(0, AVAudioSession.sharedInstance().outputLatency)) }

    /// Notices when the broadcast starts or ends, and tells the extension that the app is still in use. Runs while Verse is
    /// on screen.
    func watch() async {
        guard Self.way == .broadcast, let board else { return }
        while !Task.isCancelled {
            let now = SoundBoard.now, on = board.isOn(now: now)
            board.look(now: now)
            if on != isOn {
                isOn = on
                readLatency()
            }
            try? await Task.sleep(for: .milliseconds(500))
        }
    }

    func stop() {
        if Self.way == .broadcast, isOn { board?.stop() }
        rest?.cancel()
        end?()
        end = nil
        isOn = false
    }

    /// The listener may look something up in Spotify and come back. After five minutes away the sharing ends. The extension
    /// sees to that itself.
    func isAway(_ away: Bool) {
        rest?.cancel()
        guard away, isOn else { return }
        rest = Task { [weak self] in
            try? await Task.sleep(for: .seconds(300))
            if !Task.isCancelled { self?.stop() }
        }
    }

    /// Opens the sheet in which iOS asks what to share. A broadcast starts with `BroadcastButton` instead.
    func start() {
        stop()
        #if canImport(ScreenCaptureKit)
        guard #available(iOS 27.0, macCatalyst 18.2, *) else { return }
        sound.reset()
        readLatency()
        let share = Share(sound: sound)
        share.onChange = { [weak self, weak share] change in
            // A share that was already replaced has nothing more to say.
            guard let self, let share, self.current === share else { return }
            switch change {
            case .began: isOn = true
            case .ended(let problem):
                stop()
                if let problem { onProblem(problem) }
            }
        }
        current = share
        end = { [weak self] in
            self?.current = nil
            share.close()
        }
        share.open()
        #endif
    }

    @ObservationIgnored private var current: AnyObject?

    #if canImport(ScreenCaptureKit)
    /// One time of sharing, from the question to the end.
    @available(iOS 27.0, macCatalyst 18.2, *)
    private final class Share: NSObject, SCContentSharingPickerObserver, SCStreamDelegate, SCStreamOutput, @unchecked Sendable {
        enum Change { case began, ended(String?) }

        @MainActor var onChange: (Change) -> Void = { _ in }
        private let sound: LiveSound
        private let queue = DispatchQueue(label: "verse.phone-sound", qos: .userInteractive)
        @MainActor private var stream: SCStream?
        @MainActor private var isClosed = false

        init(sound: LiveSound) { self.sound = sound }

        @MainActor func open() {
            let picker = SCContentSharingPicker.shared
            picker.add(self)
            // Without this the sheet does not open.
            picker.isActive = true
            picker.present()
        }

        @MainActor func close() {
            guard !isClosed else { return }
            isClosed = true
            SCContentSharingPicker.shared.remove(self)
            SCContentSharingPicker.shared.isActive = false
            guard let stream else { return }
            self.stream = nil
            Task { try? await stream.stopCapture() }
        }

        @MainActor private func begin(_ filter: SCContentFilter) async {
            guard !isClosed, stream == nil else { return }
            let setup = SCStreamConfiguration()
            setup.capturesAudio = true
            setup.excludesCurrentProcessAudio = true
            setup.sampleRate = 48_000
            setup.channelCount = 2
            // iOS always sends the picture along. This makes it as small as can be.
            (setup.width, setup.height) = (64, 64)
            let stream = SCStream(filter: filter, configuration: setup, delegate: self)
            self.stream = stream
            do {
                try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
                try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue)
                try await stream.startCapture()
                // Stopped while it was starting.
                if isClosed { try? await stream.stopCapture() } else { onChange(.began) }
            } catch {
                finish(error)
            }
        }

        @MainActor private func finish(_ error: any Error) {
            let code = (error as? SCStreamError)?.code
            onChange(.ended(code == .userStopped ? nil
                : code == .userDeclined ? "Verse may not use the iPhone's sound. Try again and agree when iOS asks."
                : "iOS stopped sharing the iPhone's sound with Verse. The visualizer uses the song's sample again. (\((error as NSError).code))"))
        }

        func contentSharingPicker(_ picker: SCContentSharingPicker, didUpdateWith filter: SCContentFilter, for stream: SCStream?) {
            Task { @MainActor in await begin(filter) }
        }

        func contentSharingPicker(_ picker: SCContentSharingPicker, didCancelFor stream: SCStream?) {
            Task { @MainActor in if self.stream == nil { onChange(.ended(nil)) } }
        }

        func contentSharingPickerStartDidFailWithError(_ error: any Error) {
            Task { @MainActor in finish(error) }
        }

        func stream(_ stream: SCStream, didStopWithError error: any Error) {
            Task { @MainActor in finish(error) }
        }

        func stream(_ stream: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of type: SCStreamOutputType) {
            guard type == .audio, let (samples, rate) = buffer.mono else { return }
            let now = SoundBoard.now
            _ = samples.withUnsafeBufferPointer { sound.hear($0, sampleRate: rate, at: buffer.made(now: now), arrival: now) }
        }
    }
    #endif
}
