import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var phase

    var body: some View {
        @Bindable var app = app
        @Bindable var store = app.store
        Group {
            if app.prefs.onboarded { LyricsScreen() } else { Onboarding() }
        }
        .preferredColorScheme(app.prefs.onboarded ? app.scheme : .light)
        .sheet(item: $app.sheet) { sheet in
            switch sheet {
            case .settings: MenuSheet { SettingsMenu() }
            case .options:
                // Half the screen leaves the lyrics in view while their timing is adjusted.
                MenuSheet { OptionsMenu() }
                    .presentationDetents([.medium, .large])
                    .presentationBackgroundInteraction(.enabled(upThrough: .medium))
            case .saved: MenuSheet { SavedLyricsPage() }
            }
        }
        .noticeAlert(app, showing: app.sheet == nil)
        .alert("This phone is out of room", isPresented: $store.writeFailed) {
            Button("OK") {}
        } message: { Text("The last change to a translation could not be saved. Free some storage and make it again.") }
        .onChange(of: phase, initial: true) { _, phase in
            app.isOnScreen = phase == .active
            if phase != .active { app.player.writeTyped() }
            // The song keeps playing in Spotify, so there is nothing to follow while Verse is out of sight, except for a
            // Live Activity.
            if phase != .inactive { app.player.watch((phase == .active || app.liveCard.isOn) && app.prefs.onboarded) }
            if phase != .inactive { app.phoneSound.isAway(phase == .background) }
            // The lyrics go on in the widgets from here.
            if phase == .background { Platform.refreshWidgets() }
        }
        .onChange(of: app.liveCard.isOn) { _, on in
            if !on, phase == .background { app.player.watch(false) }
        }
        .onChange(of: app.prefs.onboarded) { app.player.watch(app.prefs.onboarded) }
        .onChange(of: app.player.playing && phase == .active, initial: true) { _, on in Platform.keepAwake(on) }
        .onChange(of: app.shouldListen, initial: true) { _, on in app.listener.listen(on) }
        .onChange(of: app.prefs.visualizer) { _, on in if !on { app.phoneSound.stop() } }
        .task(id: app.isOnScreen) { if app.isOnScreen { await app.phoneSound.watch() } }
        .task(id: app.phoneSound.isOn && app.player.playing) { await app.checkPhoneSound() }
        .onOpenURL { url in
            guard url.isFileURL else { return app.finishLogIn(url) }
            Task {
                do { app.notice = try await app.upload([url]) } catch { app.notice = error.localizedDescription }
            }
        }
    }
}

extension View {
    /// Says what `app.notice` holds. An open sheet has to say it itself, because an alert cannot open under a sheet.
    func noticeAlert(_ app: AppModel, showing: Bool = true) -> some View {
        alert("Verse", isPresented: Binding { showing && app.notice != nil } set: { if !$0, showing { app.notice = nil } }) {
            Button("OK") {}
        } message: { Text(app.notice ?? "") }
    }
}
