import SwiftUI

struct LyricsScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isFollowing = true
    @State private var pastes = false
    @FocusState private var focus: Int?

    private var player: Player { app.player }
    private var theme: Theme { app.theme }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .safeAreaInset(edge: .top, spacing: 0) { top }
            .safeAreaInset(edge: .bottom, spacing: 0) { bottom }
            .background {
                LinearGradient(colors: [Color(theme.from), Color(theme.to)], startPoint: .top, endPoint: .bottom).ignoresSafeArea()
                if app.prefs.visualizer, player.song != nil, !player.editing {
                    // The bars stand on the player card, or on the edge of the screen without it.
                    VisualizerView(base: player.live == nil ? 0 : 208).ignoresSafeArea()
                }
            }
            .foregroundStyle(Color(theme.ink))
            .tint(Color(theme.ink))
            .animation(reduceMotion ? nil : .easeOut(duration: 0.4), value: theme)
            .task(id: app.coverUrl) { await app.loadCover() }
            .onChange(of: player.editing) { _, editing in
                isFollowing = !editing
                if !editing { pastes = false }
            }
            .onChange(of: player.song?.id) { isFollowing = true }
    }

    @ViewBuilder private var content: some View {
        if player.song != nil, !player.loading {
            lyrics
        } else if player.loading {
            LoadingLines(color: Color(theme.ink))
        } else {
            StartView()
        }
    }

    // MARK: Lyrics

    private var lyrics: some View {
        GeometryReader { frame in
            ScrollViewReader { scroller in
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        if player.isLocal || player.editing { SongHead() }
                        if player.editing, pastes { PasteForm { pastes = false } }
                        ForEach(player.rows) { row in line(row) }
                        if let song = player.song { credit(song) }
                    }
                    .padding(.horizontal, 24)
                    .padding(.top, 12)
                    // Leaves room for the last line to reach the middle.
                    .padding(.bottom, player.editing ? 24 : frame.size.height * 0.45)
                }
                .scrollIndicators(.hidden)
                .scrollDismissesKeyboard(.interactively)
                .onListenerScroll { if !player.editing { isFollowing = false } }
                .onChange(of: player.currentRow) { follow(scroller) }
                .onChange(of: isFollowing) { follow(scroller) }
                .onChange(of: focus) { _, line in
                    guard let line, let row = player.rows.first(where: { $0.songIndex == line }) else { return }
                    player.editLine = line
                    move { scroller.scrollTo(row.id, anchor: .center) }
                }
                .onAppear { if let row = player.currentRow { scroller.scrollTo(row, anchor: .center) } }
                .overlay(alignment: .bottom) {
                    if !isFollowing, !player.editing, player.currentRow != nil {
                        Button("Back to the current line", systemImage: "arrow.up.and.down.text.horizontal") { isFollowing = true }
                            .buttonStyle(PillStyle(theme: theme))
                            .padding(.bottom, 12)
                            .transition(.opacity)
                    }
                }
            }
        }
    }

    private func follow(_ scroller: ScrollViewProxy) {
        guard isFollowing, !player.editing, let row = player.currentRow else { return }
        move { scroller.scrollTo(row, anchor: .center) }
    }

    private func move(_ change: () -> Void) {
        if reduceMotion { change() } else { withAnimation(.easeInOut(duration: 0.45), change) }
    }

    @ViewBuilder private func line(_ row: DisplayLine) -> some View {
        let isNow = row.id == player.currentRow
        let showsField = player.editing && !pastes && row.songIndex != nil && !row.isInstrumental
        VStack(alignment: .leading, spacing: 4) {
            Button {
                guard player.isFollowing, row.line.timeMs != nil else { return }
                player.go(to: row.line)
                if !player.editing { isFollowing = true }
            } label: {
                LyricRow(
                    row: row, isNow: isNow,
                    away: player.editing ? 0 : player.currentRow.map { abs(row.id - $0) } ?? 0,
                    showsTranslation: !showsField && (player.showTranslation || player.editing) && player.song?.isTranslated == true,
                    theme: theme, font: app.prefs.font, align: app.prefs.align,
                    position: { player.lyricMs }
                )
                .padding(.vertical, 11)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(label(row))
            .accessibilityAddTraits(isNow ? .isSelected : [])
            .accessibilityHint(row.line.timeMs == nil || !player.isFollowing ? "" : "Plays from this line")
            if showsField, let index = row.songIndex {
                TranslationField(index: index, focus: $focus, next: { next(after: index) })
                    .id("\(index)-\(player.editRevision)")
            }
        }
        .id(row.id)
    }

    private func label(_ row: DisplayLine) -> String {
        if row.isInstrumental { return "Instrumental" }
        let translation = player.showTranslation && player.song?.isTranslated == true ? row.line.translation : nil
        return [row.line.original, translation].compactMap { $0 }.joined(separator: ". ")
    }

    private func next(after index: Int) {
        focus = player.rows.first { ($0.songIndex ?? -1) > index && !$0.isInstrumental }?.songIndex
    }

    private func credit(_ song: Song) -> some View {
        Text(song.isTranslated ? Lyrics.credit(song) : "No \(Names.language(app.prefs.language)) translation was found for this song.")
            .font(.footnote)
            .foregroundStyle(Color(theme.muted))
            .frame(maxWidth: .infinity, alignment: app.prefs.align.frame)
            .multilineTextAlignment(app.prefs.align.text)
            .padding(.top, 20)
    }

    // MARK: Bars

    @ViewBuilder private var top: some View {
        if player.editing {
            EditBar(pastes: $pastes)
        } else {
            HStack(spacing: 0) {
                IconButton("Settings", "gearshape") { app.sheet = .settings }
                Spacer()
                if player.isLocal, player.canPlay {
                    IconButton(player.playing ? "Pause" : "Play", player.playing ? "pause.fill" : "play.fill") {
                        player.togglePlay()
                        if player.playing { isFollowing = true }
                    }
                }
                if player.song?.isTranslated == true {
                    IconButton(player.showTranslation ? "Hide translation" : "Show translation", player.showTranslation ? "eye" : "eye.slash") {
                        player.showTranslation.toggle()
                    }
                }
                if player.song != nil, !player.loading { IconButton("Edit translation", "pencil") { player.startEditing() } }
                IconButton("Lyrics options", "ellipsis") { app.sheet = .options }
            }
            .padding(.horizontal, 12)
            .background(Color(theme.from).ignoresSafeArea(edges: .top))
        }
    }

    @ViewBuilder private var bottom: some View {
        if player.editing {
            if !pastes { EditDock(focus: $focus) }
        } else if player.live != nil {
            PlayerCard()
        }
    }
}

/// The title above the lyrics, for when no player card shows it.
private struct SongHead: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        if let song = app.player.song {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(song.title).font(LyricFont.sans.font(22, weight: 500))
                    if !song.artist.isEmpty { Text(song.artist).font(.subheadline).foregroundStyle(Color(app.theme.muted)) }
                }
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                if app.player.opened != nil, app.player.now != nil, !app.player.editing {
                    Button("Follow Spotify") { app.player.followSpotify() }.buttonStyle(PillStyle(theme: app.theme))
                }
            }
            .padding(.bottom, 14)
        }
    }
}

struct LoadingLines: View {
    let color: Color
    private let widths = [0.88, 0.7, 0.8, 0.64]

    var body: some View {
        GeometryReader { frame in
            VStack(alignment: .leading, spacing: 26) {
                ForEach(widths, id: \.self) { width in
                    RoundedRectangle(cornerRadius: 6).fill(color.opacity(0.1)).frame(width: (frame.size.width - 48) * width, height: 20)
                }
            }
            .padding(24)
        }
        .accessibilityElement()
        .accessibilityLabel("Loading lyrics")
    }
}

/// What the lyrics screen says when it has no lyrics.
private struct StartView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL

    private var player: Player { app.player }

    var body: some View {
        let (title, text) = message
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(LyricFont.sans.font(28)).accessibilityAddTraits(.isHeader)
            Text(text).font(.body).foregroundStyle(Color(app.theme.muted)).fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 10) { actions }.padding(.top, 14)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(.horizontal, 24)
    }

    private var message: (String, String) {
        if let error = player.error { return (player.live?.title ?? "No lyrics", error) }
        if !app.spotify.isConnected {
            return ("Play along", "Log in to Spotify to follow the song it is playing, or find a song and read it here.")
        }
        if let problem = player.playbackError { return ("Spotify", problem) }
        return ("No song in Spotify", "Play a song in Spotify to see its lyrics, or find one here.")
    }

    @ViewBuilder private var actions: some View {
        if player.error != nil {
            Button("Try again") { player.reload() }.buttonStyle(PillStyle(theme: app.theme, isMain: true))
            if !app.store.summaries.isEmpty {
                Button("Use saved lyrics") { app.sheet = .saved }.buttonStyle(PillStyle(theme: app.theme))
            }
        } else {
            if app.spotify.isConnected {
                Button("Open Spotify") { openURL(URL(string: "spotify:")!) }.buttonStyle(PillStyle(theme: app.theme, isMain: true))
            } else {
                Button("Log in to Spotify") { app.logIn() }.buttonStyle(PillStyle(theme: app.theme, isMain: true))
            }
            Button("Find a song") { app.sheet = .search }.buttonStyle(PillStyle(theme: app.theme))
            if !app.store.summaries.isEmpty {
                Button("Browse saved songs") { app.sheet = .saved }.buttonStyle(PillStyle(theme: app.theme))
            }
        }
    }
}
