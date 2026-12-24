import Foundation

extension Player {
    static let geminiKeyName = "gemini.key"

    var toFill: [Int] {
        (song?.lines ?? []).indices.filter { i in
            let line = song!.lines[i]
            return !Instrumental.isInstrumental(line.original) && line.translation.isBlank
        }
    }
    var fillable: Int { (song?.lines ?? []).filter { !Instrumental.isInstrumental($0.original) }.count }

    func startEditing() {
        guard let song else { return }
        let track = live == nil ? nil : loadedTrack.components(separatedBy: "\n").first?.filled
        editStart = (song, store.checkpoint(song.savedKey, trackId: track))
        // A saved translation that is hidden for its language must not be written over. This one is saved beside it.
        if let key = song.savedKey, !song.isTranslated, store[key]?.hasTranslation == true { self.song?.savedKey = nil }
        editTrack = track
        editLine = nil
        editChanged = false
        editNote = nil
        editError = nil
        editRevision += 1
        showTranslation = true
        editing = true
    }

    func finishEditing() {
        writeTyped()
        if !editChanged, let start = editStart { song = start.song }
        closeEditor()
        if let now, opened == nil, now.key != loadedTrack { load(now) }
    }

    /// Leaves the editor. What was typed is saved first.
    func closeEditor() {
        guard editing else { return }
        writeTyped()
        editing = false
        editStart = nil
        editNote = nil
        editError = nil
        updateRow()
    }

    func undoEdits() {
        guard let start = editStart else { return }
        typing?.cancel()
        typed = [:]
        store.restore(start.point, made: editChanged ? song?.savedKey : nil)
        var was = start.song
        if was.savedKey != nil, !was.isTranslated { was.savedKey = nil }
        song = was
        editChanged = false
        editRevision += 1
        editNote = "Your changes were undone."
    }

    /// Takes what is typed in a line, and saves it once the typing stops for a moment.
    func type(_ text: String, line: Int) {
        guard editing else { return }
        editLine = line
        typed[line] = text
        typing?.cancel()
        typing = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(500))
            if !Task.isCancelled { self?.writeTyped() }
        }
    }

    func writeTyped() {
        typing?.cancel()
        guard !typed.isEmpty, let song else { return }
        var lines = song.lines.map(\.translation)
        for (index, text) in typed where lines.indices.contains(index) { lines[index] = text.filled }
        typed = [:]
        if lines != song.lines.map(\.translation) { keep(Lyrics.translated(song, lines, language: prefs.language)) }
    }

    private func keep(_ next: Song) {
        let isNew = next.savedKey == nil
        let key = store.save(next, language: prefs.language, trackId: editTrack)
        if isNew, let editTrack { store.choose(key, for: editTrack) }
        var next = next
        next.savedKey = key
        if next.isTranslated { next.translator = store[key]?.translator?.filled?.trimmed ?? "Your translation" }
        song = next
        editChanged = true
    }

    /// The next line without a translation, after the one that was touched last.
    func nextEmpty() -> Int? {
        writeTyped()
        let empty = toFill
        return empty.first { $0 > editLine ?? -1 } ?? empty.first
    }

    func match(_ paste: String) async -> Bool {
        writeTyped()
        guard let song, !matching else { return false }
        guard paste.filled != nil else {
            editError = "Paste a translation first."
            return false
        }
        matching = true
        editError = nil
        defer { matching = false }
        let pairs = PasteMatch(song), key = secrets.read(Self.geminiKeyName)?.filled
        var lines: [String?]?, note = ""
        if let key {
            let reply = try? await library.align(.init(
                originals: song.lines.map(\.original), paste: paste, title: song.title, artist: song.artist, apiKey: key
            ))
            guard editing, self.song?.id == song.id else { return false }
            lines = reply.map { pairs.complete(paste, $0.lines) }
            if lines == nil { note = "Gemini could not match those lines, so they were paired on this phone. " }
        }
        do {
            let matched = try lines ?? pairs.match(paste)
            keep(Lyrics.translated(song, matched, language: prefs.language))
            editRevision += 1
            let count = matched.filter { $0?.filled != nil }.count
            editNote = "\(note)Matched \(count) of \(fillable) lines. Edit any line that landed in the wrong place."
            return true
        } catch {
            editError = error.localizedDescription
            return false
        }
    }
}
