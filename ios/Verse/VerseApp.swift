import SwiftUI

@main
struct VerseApp: App {
    @State private var app: AppModel

    init() {
        LyricFont.register()
        _app = State(initialValue: AppModel())
    }

    var body: some Scene {
        WindowGroup { RootView().environment(app) }
    }
}
