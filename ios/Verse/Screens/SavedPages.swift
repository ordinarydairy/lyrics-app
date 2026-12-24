import SwiftUI
import UniformTypeIdentifiers

/// A file on its way to the Files app.
struct ExportFile: FileDocument {
    static let readableContentTypes: [UTType] = [.json, .zip]
    var data: Data

    init(_ data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

enum LyricTypes {
    static let ttml = UTType(filenameExtension: "ttml") ?? .xml
    static let all: [UTType] = [.json, .zip, .xml, ttml, UTType(filenameExtension: "lrc") ?? .plainText, .plainText]
}

/// The saved translations: search, open, pick several, save to files, upload and delete.
struct SavedPage: View {
    @Environment(AppModel.self) private var app
    @State private var query = ""
    @State private var selecting = false
    @State private var picked = Set<String>()
    @State private var uploads = false
    @State private var uploading = false
    @State private var note: String?
    @State private var export: (file: ExportFile, type: UTType, name: String)?
    @State private var deletes = false

    var body: some View {
        let items = app.store.summaries.matching(query)
        List {
            if let note { Section { Text(note).font(.subheadline) } }
            Section {
                ForEach(items) { item in
                    if selecting {
                        Button { picked.formSymmetricDifference([item.key]) } label: {
                            HStack(spacing: 12) {
                                Image(systemName: picked.contains(item.key) ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(picked.contains(item.key) ? Color.leaf(app.scheme) : .secondary)
                                SavedRow(item: item)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(picked.contains(item.key) ? .isSelected : [])
                    } else {
                        NavigationLink { SavedDetail(item: item) } label: { SavedRow(item: item) }
                    }
                }
            } footer: {
                if app.store.summaries.isEmpty {
                    Text("Translations you write are kept here. You can also upload .json, .ttml, .zip, or a .lrc file with its .tr.lrc pair.")
                } else if items.isEmpty { Text("No saved songs match “\(query)”.") }
            }
        }
        .groupedList()
        .searchable(text: $query, prompt: "Title or artist")
        .navigationTitle(selecting ? "\(picked.count) selected" : "Saved translations")
        .smallTitle()
        .toolbar {
            ToolbarItemGroup(placement: .trailing) {
                if !selecting {
                    Button("Upload", systemImage: "square.and.arrow.down") { uploads = true }.disabled(uploading)
                }
                if !app.store.summaries.isEmpty {
                    Button(selecting ? "Cancel" : "Select") {
                        selecting.toggle()
                        picked = []
                    }
                }
            }
            if selecting {
                ToolbarItemGroup(placement: .bottom) {
                    let all = Set(items.map(\.key))
                    Button(all.isSubset(of: picked) ? "Clear" : "Select all") {
                        if all.isSubset(of: picked) { picked.subtract(all) } else { picked.formUnion(all) }
                    }
                    Spacer()
                    Menu("Save") {
                        Button("JSON, one file") { save(asLrc: false) }
                        Button("LRC pairs, in a zip") { save(asLrc: true) }
                    }
                    .disabled(picked.isEmpty)
                    Spacer()
                    Button("Delete", role: .destructive) { deletes = true }.disabled(picked.isEmpty)
                }
            }
        }
        .confirmationDialog("Delete \(songCount(picked.count))?", isPresented: $deletes, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                app.player.delete(Array(picked))
                picked = []
                selecting = false
            }
        } message: { Text("The translation and its timing are removed from this phone.") }
        .fileImporter(isPresented: $uploads, allowedContentTypes: LyricTypes.all, allowsMultipleSelection: true) { result in
            guard case .success(let urls) = result, !urls.isEmpty else { return }
            uploading = true
            note = "Uploading"
            Task {
                do { note = try await app.upload(urls) } catch { note = error.localizedDescription }
                uploading = false
            }
        }
        .fileExporter(
            isPresented: Binding { export != nil } set: { if !$0 { export = nil } },
            document: export?.file, contentType: export?.type ?? .json, defaultFilename: export?.name
        ) { result in
            if case .failure = result { note = "The file could not be saved." }
        }
    }

    private func save(asLrc: Bool) {
        let songs = app.store.summaries.filter { picked.contains($0.key) }.compactMap { app.store[$0.key]?.named(by: $0.key) }
        if asLrc {
            var used: [String: Int] = [:]
            let files = songs.compactMap { $0.song() }.flatMap { song -> [(name: String, text: String)] in
                var name = LyricFiles.safeName([song.title, song.artist].filter { !$0.isEmpty }.joined(separator: " - "))
                used[name.lowercased(), default: 0] += 1
                if let count = used[name.lowercased()], count > 1 { name += " \(count)" }
                return [("\(name).lrc", LyricFiles.lrc(song, translation: false)), ("\(name).tr.lrc", LyricFiles.lrc(song, translation: true))]
            }
            export = (ExportFile(Zip.write(files)), .zip, "Verse lyrics.zip")
        } else if let data = try? LyricFiles.archive(songs) {
            export = (ExportFile(data), .json, "Verse translations.json")
        }
    }
}

private struct SavedRow: View {
    let item: SavedSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(item.title).lineLimit(2)
            Text([item.artist, item.language.map(Names.language) ?? "", item.timing.name].filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        .padding(.vertical, 2)
    }
}

/// One saved song, with its original lyrics and translation to edit.
struct SavedDetail: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let item: SavedSummary
    @State private var editor: SavedEditor?
    @State private var replaces = false
    @State private var deletes = false
    @State private var note: String?
    @FocusState private var focus: Int?
    @State private var last = -1

    var body: some View {
        ScrollViewReader { scroller in
            List {
                if let editor { fields(editor) }
            }
            .groupedList()
            .safeAreaInset(edge: .bottom) { if let editor { bar(editor, scroller) } }
        }
        .navigationTitle(item.title)
        .smallTitle()
        .toolbar {
            ToolbarItem(placement: .trailing) {
                Menu("More", systemImage: "ellipsis") {
                    Button("Replace from a TTML file", systemImage: "square.and.arrow.down") { replaces = true }
                    Button("Delete", systemImage: "trash", role: .destructive) { deletes = true }
                }
            }
        }
        .confirmationDialog("Delete \(item.title)?", isPresented: $deletes, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                editor = nil
                app.player.delete([item.key])
                dismiss()
            }
        } message: { Text("The translation and its timing are removed from this phone.") }
        .fileImporter(isPresented: $replaces, allowedContentTypes: [LyricTypes.ttml, .xml]) { result in
            guard case .success(let url) = result, let editor else { return }
            let isOutside = url.startAccessingSecurityScopedResource()
            defer { if isOutside { url.stopAccessingSecurityScopedResource() } }
            do {
                note = try editor.replace(with: LyricFiles.parseTtml(Data(contentsOf: url)))
            } catch { note = (error as? Failure)?.message ?? "That file could not be read." }
        }
        .onAppear {
            guard editor == nil else { return }
            editor = SavedEditor(item.key, in: app.store)
            editor?.changed = { [player = app.player] in player.savedChanged($0) }
        }
        .onDisappear { editor?.save() }
    }

    @ViewBuilder private func fields(_ editor: SavedEditor) -> some View {
        let song = editor.song, timing = song.timing
        Section {
            Button("Open lyrics") {
                editor.save()
                app.sheet = nil
                app.player.open(item)
            }
            HStack {
                Text(timing.kind.name)
                Spacer()
                if timing.kind == .word { Text("\(timing.timed) of \(timing.sung) lines").foregroundStyle(.secondary) }
            }
            .listRowBackground(timing.kind == .word ? Color.leafSoft(app.scheme) : nil)
            Picker("Language", selection: Binding { song.language ?? "" } set: { editor.set(language: $0.filled) }) {
                Text("Not set").tag("")
                ForEach(Names.languages, id: \.id) { Text($0.label).tag($0.id) }
                if let other = song.language, !Names.languages.contains(where: { $0.id == other }) { Text(Names.language(other)).tag(other) }
            }
            TextField("Translator (optional)", text: Binding { song.translator ?? "" } set: { editor.set(translator: $0) })
                .autocorrectionDisabled()
            Toggle("Side by side", isOn: Binding { app.prefs.sideBySide } set: { app.prefs.sideBySide = $0 })
        } footer: { if let note { Text(note) } }
        Section {
            ForEach(editor.shown, id: \.self) { i in
                SavedLine(editor: editor, index: i, sideBySide: app.prefs.sideBySide, focus: $focus) {
                    focus = editor.shown.first { $0 > i }
                }
                .id(i)
            }
        }
        .id(editor.revision)
        .onChange(of: focus) { _, line in if let line { last = line } }
    }

    private func bar(_ editor: SavedEditor, _ scroller: ScrollViewProxy) -> some View {
        HStack {
            Text("\(editor.shown.count - editor.toFill.count) of \(editor.shown.count) translated").font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
            Spacer()
            if editor.isChanged { Button("Undo all") { editor.undo() }.frame(minHeight: 44) }
            if !editor.toFill.isEmpty {
                Button("Next empty") {
                    guard let line = editor.toFill.first(where: { $0 > last }) ?? editor.toFill.first else { return }
                    withAnimation { scroller.scrollTo(line, anchor: .center) }
                    // The list makes a row when it comes into view, and only then can it be typed in.
                    Task {
                        try? await Task.sleep(for: .milliseconds(350))
                        focus = line
                    }
                }
                .frame(minHeight: 44)
                .padding(.leading, 12)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 4)
        .background(.bar)
    }
}

private struct SavedLine: View {
    let editor: SavedEditor
    let index: Int
    let sideBySide: Bool
    var focus: FocusState<Int?>.Binding
    let next: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let time = editor.song.times?.at(index) ?? nil {
                Text(LyricFiles.clock(time)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
            let layout = sideBySide ? AnyLayout(HStackLayout(alignment: .top, spacing: 14)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            layout {
                field("Original", editor.song.originals?.at(index) ?? "") { editor.set(original: $0, at: index) }
                    .font(.body.weight(.medium))
                field("Add a translation", editor.song.lines[index] ?? "") { editor.set(translation: $0, at: index) }
                    .focused(focus, equals: index)
            }
        }
        .padding(.vertical, 4)
    }

    private func field(_ name: String, _ text: String, set: @escaping (String) -> Void) -> some View {
        SavedField(name: name, text: text, set: set, next: next)
            .frame(maxWidth: .infinity, minHeight: 30, alignment: .leading)
            .accessibilityLabel(name == "Original" ? "Original line \(index + 1)" : "Translation for line \(index + 1)")
    }
}

/// Keeps what is typed as it is, spaces included, while the song stores it trimmed.
private struct SavedField: View {
    let name: String
    let text: String
    let set: (String) -> Void
    let next: () -> Void
    @State private var typed: String?

    var body: some View {
        let shown = typed ?? text
        TextField(name, text: Binding { shown } set: { value in
            if value.hasSuffix("\n"), value.dropLast() == shown { return next() }
            let line = value.replacingOccurrences(of: "\n", with: " ")
            typed = line
            set(line)
        }, axis: .vertical)
            .textFieldStyle(.plain)
            .submitLabel(.next)
    }
}
