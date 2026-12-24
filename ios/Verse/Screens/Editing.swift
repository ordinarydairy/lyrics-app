import SwiftUI

/// Takes the place of the top bar while a translation is edited.
struct EditBar: View {
    @Environment(AppModel.self) private var app
    @Binding var pastes: Bool

    private var player: Player { app.player }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text("\(player.fillable - player.toFill.count) of \(player.fillable) translated")
                    .font(.subheadline)
                    .foregroundStyle(Color(app.theme.muted))
                    .monospacedDigit()
                Spacer()
                if player.editChanged {
                    Button("Undo all") { player.undoEdits() }.buttonStyle(.plain).padding(.horizontal, 10).frame(minHeight: 46)
                }
                Button("Done") { player.finishEditing() }.buttonStyle(PillStyle(theme: app.theme, isMain: true))
            }
            Picker("Translation editing", selection: $pastes) {
                Text("Line by line").tag(false)
                Text("Paste all").tag(true)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            if let note = player.editNote {
                Text(note).font(.footnote).foregroundStyle(Color(app.theme.muted)).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 10)
        .background(Color(app.theme.from).ignoresSafeArea(edges: .top))
    }
}

/// Where one line's translation is typed.
struct TranslationField: View {
    @Environment(AppModel.self) private var app
    let index: Int
    var focus: FocusState<Int?>.Binding
    let next: () -> Void
    @State private var text: String?
    @ScaledMetric(relativeTo: .body) private var size = 16.0

    private var player: Player { app.player }

    var body: some View {
        let shown = text ?? player.song?.lines.at(index)?.translation ?? ""
        let theme = app.theme
        TextField("Add a translation", text: Binding { shown } set: { typed in
            // Return goes to the next line instead of breaking this one. A pasted text keeps its words.
            if typed.hasSuffix("\n"), typed.dropLast() == shown { return next() }
            let line = typed.replacingOccurrences(of: "\n", with: " ")
            text = line
            player.type(line, line: index)
        }, prompt: Text("Add a translation").foregroundStyle(Color(theme.muted)), axis: .vertical)
            .focused(focus, equals: index)
            .textFieldStyle(.plain)
            .submitLabel(.next)
            .font(app.prefs.font.font(size))
            .foregroundStyle(Color(theme.ink))
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(minHeight: 46)
            .background(theme.field, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(Color(focus.wrappedValue == index ? theme.ink : theme.line), lineWidth: focus.wrappedValue == index ? 1.5 : 1)
            }
            .accessibilityLabel("Translation for line \(index + 1)")
            .padding(.bottom, 10)
    }
}

/// Plays the line that is being translated, and finds the next one without a translation.
struct EditDock: View {
    @Environment(AppModel.self) private var app
    var focus: FocusState<Int?>.Binding

    private var player: Player { app.player }

    var body: some View {
        let toFill = player.toFill
        if player.isElsewhere || player.song?.hasTiming == true || !toFill.isEmpty {
            HStack(spacing: 4) {
                if player.isElsewhere {
                    Text("Spotify moved on to \(player.live?.title ?? "another song"). Its lyrics open when you press Done.")
                        .font(.footnote)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                } else if player.song?.hasTiming == true {
                    IconButton(player.playing ? "Pause" : "Play", player.playing ? "pause.fill" : "play.fill") { player.togglePlay() }
                    Button("Replay line") { player.replayLine() }.frame(minHeight: 46).padding(.horizontal, 8)
                }
                Spacer(minLength: 0)
                if !toFill.isEmpty {
                    Button("Next empty") { focus.wrappedValue = player.nextEmpty() }.frame(minHeight: 46).padding(.horizontal, 12)
                }
            }
            .buttonStyle(.plain)
            .font(.body.weight(.medium))
            .foregroundStyle(Color(app.theme.cardInk))
            .padding(6)
            .background(Color(app.theme.card), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
            .shadow(color: .black.opacity(0.12), radius: 14, y: 6)
            .padding(.horizontal, 12)
            .padding(.bottom, 8)
        }
    }
}

struct PasteForm: View {
    @Environment(AppModel.self) private var app
    let done: () -> Void
    @State private var text = ""
    @FocusState private var isTyping: Bool

    private var player: Player { app.player }

    var body: some View {
        let theme = app.theme
        VStack(alignment: .leading, spacing: 10) {
            Text("Full translation").font(.headline)
            Text(app.secrets.read(Player.geminiKeyName) == nil
                ? "Each pasted line is matched to a lyric line. It replaces the translation below."
                : "Gemini matches each pasted line to a lyric line. It does not rewrite the translation.")
                .font(.footnote)
                .foregroundStyle(Color(theme.muted))
            TextEditor(text: $text)
                .font(app.prefs.font.font(16))
                .scrollContentBackground(.hidden)
                .foregroundStyle(Color(theme.ink))
                .focused($isTyping)
                .frame(height: 190)
                .padding(10)
                .background(theme.field, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .accessibilityLabel("Full translation")
            if let error = player.editError { Text(error).font(.footnote.weight(.medium)) }
            Button(player.matching ? "Matching lines" : "Match lines") {
                isTyping = false
                Task { if await player.match(text) { done() } }
            }
            .buttonStyle(PillStyle(theme: theme, isMain: true))
            .disabled(player.matching)
        }
        .padding(.bottom, 20)
    }
}
