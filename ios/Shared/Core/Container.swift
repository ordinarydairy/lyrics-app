import Foundation

/// Where the app keeps what its widgets also need: the saved songs, the settings and the Spotify login.
enum Container {
    /// The name comes from the build. The checks have none, and use the ordinary places.
    static let group: String? = {
        guard let name = Bundle.main.object(forInfoDictionaryKey: "VerseGroup") as? String,
              FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: name) != nil else { return nil }
        return name
    }()
    static let defaults: UserDefaults = group.flatMap { UserDefaults(suiteName: $0) } ?? .standard
    static let songs: URL = {
        let base = group.flatMap { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0)?.appending(path: "Library/Application Support") }
        return (base ?? .applicationSupportDirectory).appending(path: "Saved songs", directoryHint: .isDirectory)
    }()

    /// Moves what the app kept for itself, before it had widgets, to where the widgets can read it.
    static func bringOver() {
        guard group != nil else { return }
        bringOver(from: .standard, .applicationSupportDirectory.appending(path: "Saved songs", directoryHint: .isDirectory), to: defaults, songs)
    }

    static func bringOver(from old: UserDefaults, _ oldSongs: URL, to new: UserDefaults, _ newSongs: URL) {
        guard !new.bool(forKey: "verse.shared") else { return }
        for (name, value) in old.dictionaryRepresentation() where name.hasPrefix("verse.") { new.set(value, forKey: name) }
        let files = FileManager.default
        try? files.createDirectory(at: newSongs, withIntermediateDirectories: true)
        var isDone = true
        for file in (try? files.contentsOfDirectory(at: oldSongs, includingPropertiesForKeys: nil)) ?? [] {
            let place = newSongs.appending(path: file.lastPathComponent)
            if files.fileExists(atPath: place.path) { continue }
            do { try files.moveItem(at: file, to: place) } catch { isDone = false }
        }
        if isDone { new.set(true, forKey: "verse.shared") }
    }
}
