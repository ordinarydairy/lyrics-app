import Foundation
import Observation

enum LyricAlign: String, CaseIterable { case start, center, end
    var label: String { self == .start ? "Left" : self == .center ? "Center" : "Right" }
}

enum Appearance: String, CaseIterable { case cover, light, dark
    var label: String { rawValue.capitalized }
}

/// The listener's settings. The ones for a single song are read and written by its id.
@MainActor @Observable
final class Prefs {
    @ObservationIgnored let defaults: UserDefaults

    var font: LyricFont { didSet { defaults.set(font.rawValue, forKey: "verse.font") } }
    var align: LyricAlign { didSet { defaults.set(align.rawValue, forKey: "verse.align") } }
    var appearance: Appearance { didSet { defaults.set(appearance.rawValue, forKey: "verse.appearance") } }
    var language: String { didSet { defaults.set(language, forKey: "verse.lang") } }
    var visualizer: Bool { didSet { defaults.set(visualizer, forKey: "verse.visualizer") } }
    /// The visualizer hears the song through the microphone when it plays out loud.
    var listens: Bool { didSet { defaults.set(listens, forKey: "verse.listens") } }
    var onboarded: Bool { didSet { defaults.set(onboarded, forKey: "verse.onboarded") } }
    var sideBySide: Bool { didSet { defaults.set(sideBySide, forKey: "verse.sideBySide") } }

    init(defaults: UserDefaults = Container.defaults) {
        self.defaults = defaults
        font = LyricFont(rawValue: defaults.string(forKey: "verse.font") ?? "") ?? .sans
        align = LyricAlign(rawValue: defaults.string(forKey: "verse.align") ?? "") ?? .start
        appearance = Appearance(rawValue: defaults.string(forKey: "verse.appearance") ?? "") ?? .cover
        language = defaults.string(forKey: "verse.lang") ?? "en"
        visualizer = defaults.object(forKey: "verse.visualizer") as? Bool ?? true
        listens = defaults.bool(forKey: "verse.listens")
        onboarded = defaults.bool(forKey: "verse.onboarded")
        sideBySide = defaults.bool(forKey: "verse.sideBySide")
    }

    static let maxOffsetMs = 15000

    func offset(source: String, id: String) -> Int { defaults.integer(forKey: "verse.offset.\(source).\(id)") }
    func setOffset(_ ms: Int, source: String, id: String) {
        let key = "verse.offset.\(source).\(id)"
        if ms == 0 { defaults.removeObject(forKey: key) } else { defaults.set(ms, forKey: key) }
    }

    func source(for trackId: String) -> String {
        let value = defaults.string(forKey: "verse.source.\(trackId)") ?? "auto"
        return Names.sources.contains { $0.id == value } ? value : "auto"
    }
    func setSource(_ source: String, for trackId: String) { defaults.set(source, forKey: "verse.source.\(trackId)") }
}
