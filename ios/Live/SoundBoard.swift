import CoreMedia
import Foundation

/// A small piece of memory that the app and its sound extension share. The extension writes how tall the bars are and the
/// app reads it. The sound itself is never on it.
///
/// Only one side writes each value. A row that is read while it is written shows a wrong bar for a thirtieth of a second.
final class SoundBoard: @unchecked Sendable {
    static let rows = 120
    private static let width = Spectrum.bands + 1, head = 8
    private static let size = (head + rows * width) * MemoryLayout<Double>.stride
    private enum Place { static let alive = 0, wanted = 1, seen = 2, count = 3, anything = 4, hearing = 5, delay = 6 }

    private let memory: UnsafeMutablePointer<Double>

    /// The same in every program on the phone.
    static var now: Double { CMClock.hostTimeClock.time.seconds }

    /// The one in the App Group, or nil when the build has no group.
    static func shared() -> SoundBoard? {
        guard let name = Bundle.main.object(forInfoDictionaryKey: "VerseGroup") as? String,
              let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: name) else { return nil }
        return SoundBoard(folder.appending(path: "visualizer"))
    }

    init?(_ file: URL) {
        let handle = open(file.path, O_RDWR | O_CREAT, 0o600)
        guard handle >= 0 else { return nil }
        defer { close(handle) }
        // Reachable while the phone is locked, since the extension may still be running then.
        #if os(iOS)
        try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.none], ofItemAtPath: file.path)
        #endif
        guard ftruncate(handle, off_t(Self.size)) == 0,
              let place = mmap(nil, Self.size, PROT_READ | PROT_WRITE, MAP_SHARED, handle, 0), place != MAP_FAILED else { return nil }
        memory = place.bindMemory(to: Double.self, capacity: Self.size / MemoryLayout<Double>.stride)
    }

    deinit { munmap(memory, Self.size) }

    // MARK: The extension's side

    func begin(now: Double) {
        for place in 0..<Self.size / MemoryLayout<Double>.stride { memory[place] = 0 }
        (memory[Place.hearing], memory[Place.wanted], memory[Place.seen], memory[Place.alive]) = (1, 1, now, now)
    }

    func stayAlive(now: Double) { memory[Place.alive] = now }
    func end() { memory[Place.alive] = 0 }

    /// False when the listener stopped it in the app, or has not looked at the app for five minutes.
    func isNeeded(now: Double) -> Bool { memory[Place.wanted] == 1 && now - memory[Place.seen] < 300 }

    func write(_ rows: [(at: Double, heights: [Double])], from sound: LiveSound) {
        for row in rows where row.heights.count == Spectrum.bands {
            let count = Int(memory[Place.count]), start = Self.head + count % Self.rows * Self.width
            memory[start] = row.at
            for band in 0..<Spectrum.bands { memory[start + 1 + band] = row.heights[band] }
            memory[Place.count] = Double(count + 1)
        }
        memory[Place.anything] = sound.isAnything ? 1 : 0
        memory[Place.hearing] = sound.isHearing ? 1 : 0
        memory[Place.delay] = sound.delay
    }

    // MARK: The app's side

    /// True while the extension runs. The clock starts over with the phone, so a time to come is an old one.
    func isOn(now: Double) -> Bool { memory[Place.wanted] == 1 && (-1..<4).contains(now - memory[Place.alive]) }
    var isAnything: Bool { memory[Place.anything] == 1 }
    var delay: Double { memory[Place.delay] }

    func look(now: Double) { memory[Place.seen] = now }
    func stop() { memory[Place.wanted] = 0 }

    /// The bars at a moment, or nil when there is no music to hear.
    func heights(at time: Double) -> [Double]? {
        let count = Int(memory[Place.count])
        guard memory[Place.hearing] == 1, count > 0 else { return nil }
        // The oldest rows are about to be written over.
        let oldest = max(0, count - Self.rows + 10)
        var row = count - 1
        while row > oldest, memory[Self.head + row % Self.rows * Self.width] > time { row -= 1 }
        let start = Self.head + row % Self.rows * Self.width
        // Pieces stop coming when nothing plays.
        guard time - memory[start] < 1 else { return nil }
        return (0..<Spectrum.bands).map { min(1, max(0.04, memory[start + 1 + $0])) }
    }
}
