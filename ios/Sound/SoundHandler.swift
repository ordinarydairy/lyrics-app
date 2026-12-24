import ReplayKit

/// Runs beside the app while the listener lets iOS broadcast the screen to Verse. Measures the sound and drops it, along
/// with the picture and the microphone. Nothing is recorded or sent.
final class SoundHandler: RPBroadcastSampleHandler {
    private let board = SoundBoard.shared()
    private let sound = LiveSound()
    private var timer: DispatchSourceTimer?

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        guard let board else { return finish("Verse cannot reach its sound extension. In Xcode, all three targets need the same App Group.") }
        board.begin(now: SoundBoard.now)
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now() + 0.5, repeating: 0.5)
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            let now = SoundBoard.now
            if board.isNeeded(now: now) { return board.stayAlive(now: now) }
            finish("Verse no longer uses the iPhone's sound.")
        }
        timer.resume()
        self.timer = timer
    }

    override func broadcastFinished() { close() }

    override func processSampleBuffer(_ buffer: CMSampleBuffer, with type: RPSampleBufferType) {
        guard type == .audioApp, let board, let (samples, rate) = buffer.mono else { return }
        let now = SoundBoard.now
        let rows = samples.withUnsafeBufferPointer { sound.hear($0, sampleRate: rate, at: buffer.made(now: now), arrival: now) }
        board.write(rows, from: sound)
    }

    private func close() {
        timer?.cancel()
        timer = nil
        board?.end()
    }

    /// iOS shows the reason to the listener.
    private func finish(_ reason: String) {
        close()
        finishBroadcastWithError(NSError(domain: "Verse", code: 1, userInfo: [NSLocalizedDescriptionKey: reason, NSLocalizedFailureReasonErrorKey: reason]))
    }
}
