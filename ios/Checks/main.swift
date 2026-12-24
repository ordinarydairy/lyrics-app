import CoreGraphics
import Foundation

// Run with ios/check.sh. Holds the app's logic to the web app's, then plays through the app with a pretend Spotify.

setvbuf(stdout, nil, _IOLBF, 0)
var failures = 0

func check(_ name: String, _ ok: Bool, _ detail: @autoclosure () -> String = "") {
    if ok { print("PASS \(name)") } else {
        failures += 1
        print("FAIL \(name)\n     \(detail())")
    }
}

func same<Value: Equatable>(_ name: String, _ found: Value, _ wanted: Value) {
    check(name, found == wanted, "found  \(found)\n     wanted \(wanted)")
}

func freshDefaults() -> UserDefaults {
    let name = "verse.checks.\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: name)!
    defaults.removePersistentDomain(forName: name)
    return defaults
}

let work = URL.temporaryDirectory.appending(path: "verse-checks-\(UUID().uuidString)", directoryHint: .isDirectory)
defer { try? FileManager.default.removeItem(at: work) }
@MainActor func freshStore() -> SavedStore {
    SavedStore(folder: work.appending(path: UUID().uuidString, directoryHint: .isDirectory), defaults: freshDefaults())
}

try await runParity(CommandLine.arguments[1])
try await runFiles()
await runTheme()
try await runSpotify()
try await runPlayer()
runVisualizer()
try await runWidgets()
try await runEngine()

print(failures == 0 ? "All checks passed" : "\(failures) failed")
exit(failures == 0 ? 0 : 1)
