import SwiftUI

/// A row in a list where one is picked.
struct ChoiceRow: View {
    let title: String
    var detail = ""
    var font: Font = .body
    let isOn: Bool
    let action: () -> Void
    @Environment(AppModel.self) private var app

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Text(title).font(font).foregroundStyle(.primary)
                Spacer(minLength: 8)
                if !detail.isEmpty { Text(detail).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.trailing) }
                Image(systemName: "checkmark").font(.body.weight(.semibold)).foregroundStyle(app.accent).opacity(isOn ? 1 : 0)
            }
            .frame(minHeight: 30)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowBackground(isOn ? app.accentSoft : nil)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}

/// A sheet with its own pages and a Done button.
struct MenuSheet<Content: View>: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @ViewBuilder let content: Content

    var body: some View {
        NavigationStack {
            content.toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .tint(app.accent)
        .preferredColorScheme(app.scheme)
        .noticeAlert(app)
    }
}

func songCount(_ count: Int) -> String { count == 0 ? "None yet" : "\(count) \(count == 1 ? "song" : "songs")" }

/// Starts or stops the visualizer's use of the iPhone's own sound.
struct PhoneSoundButton: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let sound = app.phoneSound
        if PhoneSound.way == .broadcast, !sound.isOn {
            Text("Use the iPhone's sound")
                .foregroundStyle(app.accent)
                .frame(maxWidth: .infinity, minHeight: 30, alignment: .leading)
                .accessibilityHidden(true)
                .overlay { BroadcastButton(label: "Use the iPhone's sound").padding(.vertical, -8) }
        } else {
            Button(sound.isOn ? "Stop using the iPhone's sound" : "Use the iPhone's sound") {
                dismiss()
                if sound.isOn { sound.stop() } else { sound.start() }
            }
        }
    }

    /// What to do in the sheet of iOS.
    static var help: String {
        PhoneSound.way == .sharing ? "When iOS asks what to share, choose the whole screen."
            : "When iOS asks, tap Start Broadcast. After the countdown, tap outside its sheet to close it."
    }
}

// MARK: Lyrics options

struct OptionsMenu: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var timings: [SourceTiming] = []
    @State private var checking = false
    @State private var failed = false

    private var player: Player { app.player }

    var body: some View {
        let song = player.song, inUse = player.savedInUse
        List {
            if player.opened != nil, player.now != nil {
                Section { Button("Follow Spotify") { dismiss(); player.followSpotify() } }
            }
            Section {
                HStack {
                    Button("Earlier") { player.changeOffset(player.offsetMs - 100) }
                        .disabled(player.offsetMs <= -Prefs.maxOffsetMs)
                    Spacer()
                    Text(Self.offset(player.offsetMs)).monospacedDigit().accessibilityLabel("Offset \(Self.offset(player.offsetMs))")
                    Spacer()
                    Button("Later") { player.changeOffset(player.offsetMs + 100) }
                        .disabled(player.offsetMs >= Prefs.maxOffsetMs)
                }
                .buttonStyle(.bordered)
                .buttonRepeatBehavior(.enabled)
                .controlSize(.large)
                .disabled(song == nil)
            } header: {
                HStack {
                    Text("Lyric timing")
                    Spacer()
                    if player.offsetMs != 0 { Button("Reset") { player.changeOffset(0) }.font(.subheadline).textCase(nil) }
                }
            } footer: {
                Text(song == nil ? "Play a song to shift its lyric timing." : "If lines appear before they are sung, choose Later. Saved for this song.")
            }
            Section {
                NavigationLink {
                    SavedLyricsPage()
                } label: {
                    HStack {
                        Text("Saved lyrics")
                        Spacer()
                        if inUse != nil { Image(systemName: "checkmark").foregroundStyle(app.accent) }
                        Text(inUse == nil ? songCount(app.store.summaries.count) : "In use for this song").foregroundStyle(.secondary)
                    }
                }
                .listRowBackground(inUse == nil ? nil : app.accentSoft)
            } footer: {
                if let inUse, song?.isTranslated != true {
                    if let language = inUse.language, language != app.prefs.language {
                        Text("The saved translation is in \(Names.language(language)), so it is hidden while the translation language is \(Names.language(app.prefs.language)).")
                    } else {
                        Text("The saved translation could not be shown with these lyrics.")
                    }
                }
            }
            if let live = player.live {
                Section {
                    ForEach(Names.sources, id: \.id) { source in
                        ChoiceRow(title: source.label, detail: detail(source.id), isOn: inUse == nil && player.source == source.id) {
                            player.changeSource(source.id)
                        }
                    }
                } header: { Text("Lyric source") } footer: {
                    if let song {
                        Text(inUse != nil ? "Choose a source to use its lyrics instead. Your saved lyrics are kept."
                            : player.source != "auto" && song.source != player.source ? "Showing \(Names.source(song.source)). This choice is saved for this song."
                            : "This choice is saved for this song.")
                    }
                }
                .task(id: live.trackId) { await check(live) }
            }
            if player.live != nil || player.opened != nil {
                Section { Button("Reload lyrics") { dismiss(); player.reload() } }
            }
            if player.live != nil || app.liveCard.isOn {
                Section {
                    Button(app.liveCard.isOn ? "Stop Live Activity" : "Start Live Activity") {
                        if app.liveCard.isOn { app.liveCard.stop() } else { app.liveCard.start(app) }
                    }
                } header: { Text("Lock Screen") } footer: {
                    Text(app.liveCard.isOn ? "The lyrics are on the Lock Screen and in the Dynamic Island. They stop after ten minutes without music."
                        : "Shows the lyrics on the Lock Screen and in the Dynamic Island. iOS asks for your location, because that is what lets Verse go on in the background. Verse uses a rough one and does not keep or send it.")
                }
            }
            if PhoneSound.way != nil, app.prefs.visualizer, player.live != nil {
                Section { PhoneSoundButton() } header: { Text("Visualizer") } footer: {
                    Text(app.phoneSound.isOn ? "The bars move with the song itself." : "The bars move with the song itself, also with headphones. \(PhoneSoundButton.help)")
                }
            }
            if let share { Section { ShareLink(item: share) { Label("Share song", systemImage: "square.and.arrow.up").foregroundStyle(app.accent) } } }
        }
        .groupedList()
        .navigationTitle(song?.title ?? player.live?.title ?? "Lyrics options")
        .smallTitle()
    }

    private var share: String? {
        guard let title = player.song?.title ?? player.live?.title else { return nil }
        let artist = player.song?.artist ?? player.live?.artist ?? ""
        let text = artist.isEmpty ? title : "\(title) — \(artist)"
        guard let id = player.live?.trackId, id.hasPrefix("spotify:track:") else { return text }
        return "\(text)\nhttps://open.spotify.com/track/\(id.dropFirst(14))"
    }

    private func check(_ live: NowPlaying) async {
        (timings, checking, failed) = ([], true, false)
        do {
            timings = try await player.library.sources(.init(title: live.title, artist: live.artist, album: live.album, duration: live.durationSecs))
        } catch { failed = !Task.isCancelled }
        checking = false
    }

    private func detail(_ source: String) -> String {
        if source == "auto" {
            guard let song = player.song, player.savedInUse == nil else { return "Prefers word timing" }
            return "\(Names.source(song.source)), \(song.wordSynced ? "word timing" : song.synced ? "line timing" : "no timing")"
        }
        if failed { return "Could not check" }
        if checking { return "Checking" }
        guard let found = timings.first(where: { $0.source == source }), found.available else { return "No lyrics" }
        return found.wordSynced ? "Word timing" : found.synced ? "Line timing" : "No timing"
    }

    static func offset(_ ms: Int) -> String {
        ms == 0 ? "0.0 s" : String(format: "%@%.1f s", ms > 0 ? "+" : "-", Double(abs(ms)) / 1000)
    }
}

/// Picks a saved song to read, or to use for the song in Spotify.
struct SavedLyricsPage: View {
    @Environment(AppModel.self) private var app
    @State private var query = ""

    var body: some View {
        let player = app.player
        let items = app.store.summaries.matching(query)
        List {
            Section {
                ForEach(items) { item in
                    ChoiceRow(
                        title: item.title,
                        detail: [item.artist, item.timing.name].filter { !$0.isEmpty }.joined(separator: "\n"),
                        isOn: player.song?.savedKey == item.key
                    ) {
                        app.sheet = nil
                        player.use(item)
                    }
                }
            } footer: {
                Text(app.store.summaries.isEmpty ? "Translations you write or upload appear here."
                    : items.isEmpty ? "No saved songs match “\(query)”."
                    : player.live == nil ? "Open a saved song to read it or play through its timing. This works without Spotify or a connection."
                    : "Use a saved song's lyrics for this track.")
            }
        }
        .groupedList()
        .searchable(text: $query, prompt: "Title or artist")
        .navigationTitle("Saved lyrics")
        .smallTitle()
    }
}

extension [SavedSummary] {
    func matching(_ query: String) -> [SavedSummary] {
        let words = query.split(whereSeparator: \.isWhitespace)
        return words.isEmpty ? self : filter { item in
            words.allSatisfy { "\(item.title) \(item.artist)".localizedStandardContains($0) }
        }
    }
}

// MARK: Settings

struct SettingsMenu: View {
    @Environment(AppModel.self) private var app
    @State private var geminiKey = ""

    var body: some View {
        @Bindable var prefs = app.prefs
        List {
            Section("Translation language") {
                ForEach(Names.languages, id: \.id) { language in
                    ChoiceRow(title: language.label, isOn: prefs.language == language.id) { app.player.changeLanguage(language.id) }
                }
            }
            Section {
                link("Saved translations", songCount(app.store.summaries.count)) { SavedPage() }
            }
            Section {
                if app.spotify.isConnected {
                    HStack {
                        Text("Spotify")
                        Spacer()
                        Text("Connected").foregroundStyle(.secondary)
                    }
                    Button("Log out", role: .destructive) { app.logOut() }
                } else {
                    Button("Log in to Spotify") { app.logIn() }
                }
            } footer: { if !app.spotify.isConnected { Text("Verse follows the song that is playing. Controlling it needs Spotify Premium.") } }
            Section {
                link("Font", prefs.font.name) { FontPage() }
                VStack(alignment: .leading, spacing: 8) {
                    Text("Alignment")
                    Picker("Alignment", selection: $prefs.align) {
                        ForEach(LyricAlign.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("Appearance")
                    Picker("Appearance", selection: $prefs.appearance) {
                        ForEach(Appearance.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                }
                Toggle("Background visualizer", isOn: $prefs.visualizer)
                if prefs.visualizer {
                    if PhoneSound.way != nil { PhoneSoundButton() }
                    Toggle("Listen with the microphone", isOn: Binding { prefs.listens } set: { on in Task { await app.changeListening(on) } })
                }
            } header: { Text("Display") } footer: {
                Text(PhoneSound.way != nil
                    ? "With the iPhone's sound the visualizer moves with the song itself, also with headphones. \(PhoneSoundButton.help) Verse uses only the sound, and nothing is recorded or sent. Otherwise the visualizer uses a sample of the song from Apple Music."
                    : prefs.listens
                    ? "The visualizer hears the song when it plays out loud. Nothing is recorded or sent. With headphones it uses a sample of the song from Apple Music."
                    : "The visualizer uses a sample of the song from Apple Music, in time with its beat. With the microphone it moves with the real sound when the song plays out loud.")
            }
            Section {
                SecureField("Gemini API key", text: $geminiKey)
                    .plainTyping()
                    .onChange(of: geminiKey) { app.secrets.write(Player.geminiKeyName, geminiKey.filled?.trimmed) }
            } header: { Text("Gemini matching") } footer: {
                Text("Used only to assign pasted lines to lyric lines. Verse does not machine-translate.")
            }
            Section { NavigationLink("Font licenses") { LicensePage() } }
        }
        .groupedList()
        .navigationTitle("Settings")
        .smallTitle()
        .onAppear { geminiKey = app.secrets.read(Player.geminiKeyName) ?? "" }
    }

    private func link(_ title: String, _ value: String, @ViewBuilder to page: @escaping () -> some View) -> some View {
        NavigationLink(destination: page) {
            HStack {
                Text(title)
                Spacer()
                Text(value).foregroundStyle(.secondary)
            }
        }
    }
}

struct FontPage: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        let line = app.player.currentRow.flatMap { app.player.rows.at($0)?.line } ?? app.player.song?.lines.first { $0.translation != nil }
        List {
            Section {
                VStack(alignment: .leading, spacing: 5) {
                    Text(line?.original.filled ?? "The night has a thousand eyes").font(app.prefs.font.font(22))
                    if let translation = line?.translation { Text(translation).font(app.prefs.font.font(15)).foregroundStyle(.secondary) }
                }
                .padding(.vertical, 6)
            }
            ForEach(LyricFont.Group.allCases) { group in
                Section(group.rawValue) {
                    ForEach(LyricFont.allCases.filter { $0.group == group && $0.isAvailable }) { font in
                        ChoiceRow(title: font.name, font: font.font(18), isOn: app.prefs.font == font) { app.prefs.font = font }
                    }
                }
            }
        }
        .groupedList()
        .navigationTitle("Font")
        .smallTitle()
    }
}

struct LicensePage: View {
    var body: some View {
        ScrollView {
            Text(Self.text).font(.footnote).frame(maxWidth: .infinity, alignment: .leading).padding()
        }
        .navigationTitle("Font licenses")
        .smallTitle()
    }

    private static var text: String {
        let file = Bundle.main.url(forResource: "OFL", withExtension: "txt") ?? Bundle.main.url(forResource: "OFL", withExtension: "txt", subdirectory: "Fonts")
        return file.flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? "The fonts are used under the SIL Open Font License, https://openfontlicense.org."
    }
}
