import Foundation

/// Saves translations from files: JSON archives, LRC pairs, TTML, and zips of any of them.
@MainActor
struct Importer {
    let store: SavedStore
    let library: Library

    struct Result {
        var saved: [SavedSong]
        var failed: Int

        /// Says what the files brought in: how many songs, whether they have word times, and who translated them.
        var note: String {
            var parts: [String] = []
            if saved.count == 1, let only = saved.first {
                parts = ["Uploaded \(only.title?.filled?.trimmed ?? "1 translation")", only.timing.kind.name]
                if let translator = only.translator?.filled { parts.append("Translated by \(translator)") }
            } else {
                func some(_ count: Int) -> String { count == saved.count ? "all" : count > 0 ? "\(count)" : "none" }
                parts = [
                    "Uploaded \(saved.count) translations",
                    "Word timing: \(some(saved.filter { $0.timing.kind == .word }.count))",
                    "Translator credit: \(some(saved.filter { $0.translator?.filled != nil }.count))",
                ]
            }
            if failed > 0 { parts.append("Some songs could not be imported") }
            return parts.joined(separator: ". ") + "."
        }
    }

    func run(_ picked: [LyricFile], current: SongRef?) async throws -> Result {
        let files = try picked.flatMap { $0.name.hasSuffix(".zip") ? try Zip.read($0.data) : [$0] }
        var keys: [String] = []
        var failed = 0
        var problem: Error?
        func keep(_ found: [String]) { for key in found where !keys.contains(key) { keys.append(key) } }

        let archives = files.filter { $0.name.hasSuffix(".json") }
        for file in archives {
            do {
                let found = await save(try LyricFiles.parseArchive(file.data))
                if found.isEmpty { throw Failure("That JSON file did not contain a translation to save.") }
                keep(found)
            } catch {
                failed += 1
                problem = error
            }
        }
        let groups = Self.group(files.filter(Self.isLyric))
        let current = groups.count == 1 && archives.isEmpty ? current : nil
        for group in groups {
            do {
                keep([try await save(group, current)])
            } catch {
                failed += 1
                problem = error
            }
        }
        if keys.isEmpty {
            if groups.isEmpty, files.contains(where: { $0.name.hasSuffix(".lrc") }) {
                throw Failure("Choose a .lrc file and its .tr.lrc pair together.")
            }
            throw problem ?? Failure("Those files did not contain a translation to save.")
        }
        return Result(saved: keys.compactMap { store[$0] }, failed: failed)
    }

    private static func isLyric(_ file: LyricFile) -> Bool {
        [".lrc", ".ttml", ".xml"].contains { file.name.hasSuffix($0) }
    }

    // MARK: Archives

    private func save(_ rows: [LyricFiles.ArchiveRow]) async -> [String] {
        var keys: [String] = []
        for row in rows {
            var song = row.song.cleaned
            guard song.hasTranslation else { continue }
            let linked = song.source?.filled != nil && song.id?.filled != nil
            guard linked || (song.title?.filled != nil && song.hasTiming) else { continue }
            if !linked {
                song.source = "upload"
                song.id = LyricFiles.uploadId(title: song.title ?? "", artist: song.artist ?? "")
            }
            if song.words == nil, let originals = song.originals, let times = song.times {
                let timed = originals.enumerated().map { i, original in
                    LyricLine(timeMs: times.at(i) ?? nil, original: original, words: row.extra?.rows?.at(i)?.words)
                }
                song.words = Lyrics.words(originals, times, from: timed)
            }
            if !row.song.hasTiming, linked, let found = try? await library.lyrics(.init(source: song.source, id: song.id)) {
                let was = row.song
                let originals = (was.originals ?? []).isEmpty
                    ? found.lines.map(\.original)
                    : Lyrics.aligned(found, was.times, was.originals!) { found.lines.at($0)?.original }.map { $0 ?? "" }
                song.lines = Lyrics.aligned(found, was.times, was.lines) { was.lines.at($0) ?? nil }
                song.originals = originals
                song.times = found.lines.map(\.timeMs)
                song.words = Lyrics.words(originals, song.times!, from: was.lyricLines + found.lines)
            }
            song.translator = song.translator?.filled?.trimmed ?? LyricFiles.credit(in: row.song.lines)
            song.durationSecs = song.durationSecs ?? row.extra?.durationSecs
            song.album = song.album?.filled ?? row.extra?.album?.filled
            // Which track it belongs to can differ between two people's libraries.
            song.trackId = nil
            let key = SavedSong.key(source: song.source!, id: song.id!)
            store.write(song, for: key)
            keys.append(key)
        }
        return keys
    }

    // MARK: Which files belong together

    final class Group {
        let folder: String, stem: String
        var original: (LyricFile, LrcFile)?
        var translation: (LyricFile, LrcFile)?
        var ttml: TtmlFile?
        var title: String, artist: String, source: String, id: String

        init(_ file: LyricFile, title: String, artist: String, source: String = "", id: String = "") {
            (folder, stem) = (file.folder, Importer.stem(file))
            (self.title, self.artist, self.source, self.id) = (title, artist, source, id)
        }

        func fill(title: String, artist: String, source: String, id: String) {
            if self.title.isEmpty { self.title = title }
            if self.artist.isEmpty { self.artist = artist }
            if self.source.isEmpty { self.source = source }
            if self.id.isEmpty { self.id = id }
        }
    }

    private nonisolated static let translationName = Pattern("\\.(tr|trans|translation|translated|tlyric|tl)\\.lrc$")
    private nonisolated static func stem(_ file: LyricFile) -> String {
        file.name
            .replacing(translationName, with: "")
            .replacing(Pattern("\\.(lrc|ttml|xml|json)$"), with: "")
            .replacing(Pattern("\\.[a-z]{2}(?:-[a-z0-9]+)?$"), with: "")
    }
    private static func same(_ a: String, _ b: String) -> Bool { a.trimmed.lowercased() == b.trimmed.lowercased() }
    private static func place(_ file: LyricFile) -> String { "\(file.folder.lowercased())::\(stem(file))" }

    static func group(_ files: [LyricFile]) -> [Group] {
        let lrcs = files.filter { $0.name.hasSuffix(".lrc") }.map { ($0, LyricFiles.parseLrc($0.text)) }
        let loose = looseTranslations(lrcs)
        var groups: [Group] = []

        func find(_ file: LyricFile, _ title: String, _ artist: String, _ source: String, _ id: String) -> Group? {
            groups.first { group in
                if "\(group.folder.lowercased())::\(group.stem)" == place(file) { return true }
                if !source.isEmpty, !id.isEmpty, group.source == source, group.id == id { return true }
                return !title.isEmpty && !group.title.isEmpty && same(group.title, title)
                    && (artist.isEmpty || group.artist.isEmpty || same(group.artist, artist))
            }
        }

        for (file, lrc) in lrcs {
            let group: Group
            if let found = find(file, lrc.title, lrc.artist, lrc.source, lrc.id) {
                group = found
                group.fill(title: lrc.title, artist: lrc.artist, source: lrc.source, id: lrc.id)
            } else {
                group = Group(file, title: lrc.title, artist: lrc.artist, source: lrc.source, id: lrc.id)
                groups.append(group)
            }
            if file.name.matches(translationName) || loose.contains(file.path) { group.translation = (file, lrc) } else { group.original = (file, lrc) }
        }
        for file in files where !file.name.hasSuffix(".lrc") {
            guard let ttml = try? LyricFiles.parseTtml(file.data) else { continue }
            let beside = groups.filter { $0.folder == file.folder }
            let group: Group
            if let found = find(file, ttml.title, ttml.artist, "", "") ?? (beside.count == 1 && beside[0].ttml == nil ? beside[0] : nil) {
                group = found
                group.fill(title: ttml.title, artist: ttml.artist, source: "", id: "")
            } else {
                group = Group(file, title: ttml.title, artist: ttml.artist)
                groups.append(group)
            }
            group.ttml = ttml
        }
        return pairLeftovers(groups).filter { $0.translation != nil || $0.ttml != nil }
    }

    /// Two plain .lrc files with one name: the one that looks like a translation is taken for one.
    private static func looseTranslations(_ lrcs: [(LyricFile, LrcFile)]) -> Set<String> {
        var found = Set<String>()
        for list in Dictionary(grouping: lrcs, by: { place($0.0) }).values where list.count == 2 {
            if list.contains(where: { $0.0.name.matches(translationName) }) { continue }
            let scores = list.map { file, lrc -> Int in
                var score = 0
                if file.name.matches(Pattern("\\.(en|eng|zh|ja|ko|trans|translation|translated)(?:[-_.]|$)")) { score += 3 }
                if file.name.matches(Pattern("(^|[._\\s-])(tr|trans|translation|translated)([._\\s-]|$)")) { score += 3 }
                let text = lrc.lines.map(\.text).joined(separator: " ")
                let latin = text.unicodeScalars.filter { $0.isASCII && $0.properties.isAlphabetic }.count
                let other = text.unicodeScalars.filter { !$0.isASCII && !$0.properties.isWhitespace }.count
                return latin > other * 2 ? score + 1 : score
            }
            if scores[0] != scores[1] { found.insert(list[scores[0] > scores[1] ? 0 : 1].0.path) }
        }
        return found
    }

    /// An original and a translation with different file names, when the tags or the folder leave no doubt.
    private static func pairLeftovers(_ groups: [Group]) -> [Group] {
        var groups = groups
        let alone = groups.filter { ($0.original == nil) != ($0.translation == nil) && $0.ttml == nil }
        let originals = alone.filter { $0.original != nil }, translations = alone.filter { $0.translation != nil }
        var used = Set<ObjectIdentifier>()
        for group in originals {
            guard let partner = translations.first(where: { other in
                if used.contains(ObjectIdentifier(other)) || (group.folder != other.folder && !group.folder.isEmpty && !other.folder.isEmpty) { return false }
                let a = group.original!.1, b = other.translation!.1
                if !a.title.isEmpty, !b.title.isEmpty {
                    return same(a.title, b.title) && (a.artist.isEmpty || b.artist.isEmpty || same(a.artist, b.artist))
                }
                return originals.filter { $0.folder == group.folder }.count == 1 && translations.filter { $0.folder == group.folder }.count == 1
            }) else { continue }
            group.translation = partner.translation
            group.fill(title: partner.title, artist: partner.artist, source: partner.source, id: partner.id)
            used.insert(ObjectIdentifier(partner))
            groups.removeAll { $0 === partner }
        }
        return groups
    }

    // MARK: Lyric files

    private struct Extras {
        var language: String?
        var translator: String?
        var timed: [LyricLine] = []
    }

    private func save(_ group: Group, _ current: SongRef?) async throws -> String {
        let named = group.title.filled ?? group.stem.replacing(Pattern("[-_]+"), with: " ").replacing(Pattern("\\s+"), with: " ").trimmed
        if let (_, translation) = group.translation {
            let key = try await save(group.original?.1, translation, named, current)
            if let ttml = group.ttml { addExtras(ttml, to: key) }
            return key
        }
        guard let ttml = group.ttml else { throw Failure("Choose a .lrc file and its .tr.lrc pair together.") }
        return try await save(ttml, named, current)
    }

    private func save(_ original: LrcFile?, _ translation: LrcFile, _ named: String, _ current: SongRef?) async throws -> String {
        let ref = SongRef(
            title: translation.title.filled ?? original?.title.filled ?? named,
            artist: translation.artist.filled ?? original?.artist ?? "",
            source: translation.source.filled ?? original?.source ?? "",
            id: translation.id.filled ?? original?.id ?? ""
        )
        let matched = await resolve(ref, current)
        let lines = original?.lines.isEmpty == false ? original!.lines : translation.lines
        let timed = lines.contains { $0.timeMs != nil } && translation.lines.contains { $0.timeMs != nil }
        let own = uploaded(ref, lines.enumerated().map { i, line in
            LyricLine(
                timeMs: line.timeMs,
                original: line.text,
                translation: timed ? LyricFiles.closest(line.timeMs, in: translation.lines) : translation.lines.at(i)?.text.filled
            )
        })
        var extras = Extras(language: translation.language, translator: translation.translator)
        // A translation on its own goes on the library's lyrics. A pair with times keeps its own.
        if let matched, original == nil || own?.hasTiming != true {
            let found = matched.lines.map { LyricFiles.closest($0.timeMs, in: translation.lines) }
            if found.contains(where: { $0 != nil }) {
                var song = matched
                for i in song.lines.indices {
                    song.lines[i].translation = found[i]
                    if let original { song.lines[i].original = LyricFiles.closest(song.lines[i].timeMs, in: original.lines) ?? song.lines[i].original }
                }
                extras.timed = matched.lines
                return write(song, extras)
            }
        }
        guard let own else { throw Failure("That lyric file does not name a song.") }
        extras.timed = matched?.lines ?? []
        return write(original == nil ? own : linked(own, matched), extras)
    }

    private func save(_ ttml: TtmlFile, _ named: String, _ current: SongRef?) async throws -> String {
        guard ttml.lines.contains(where: { $0.translation != nil }) else { throw Failure("That TTML file has no translation lines.") }
        let ref = SongRef(title: ttml.title.filled ?? named, artist: ttml.artist, source: "", id: "")
        let matched = await resolve(ref, current)
        let extras = Extras(language: ttml.language, translator: ttml.translator, timed: ttml.lines + (matched?.lines ?? []))
        let own = uploaded(ref, ttml.lines)
        if let matched, own?.hasTiming != true {
            var song = matched
            for i in song.lines.indices {
                guard let line = ttml.lines.at(i) else { song.lines[i].translation = nil; continue }
                song.lines[i].original = line.original
                song.lines[i].translation = line.translation
            }
            if song.lines.contains(where: { $0.translation != nil }) { return write(song, extras) }
        }
        guard let own else { throw Failure("That lyric file does not name a song.") }
        return write(linked(own, matched), extras)
    }

    /// The LRC files have the text. A TTML file beside them adds word times, the language and the translator.
    private func addExtras(_ ttml: TtmlFile, to key: String) {
        guard var saved = store[key] else { return }
        saved.language = ttml.language ?? saved.language
        saved.translator = saved.translator ?? ttml.translator
        if let originals = saved.originals, let times = saved.times {
            saved.words = Lyrics.words(originals, times, from: ttml.lines + saved.lyricLines)
        }
        store.write(saved, for: key)
    }

    private func uploaded(_ ref: SongRef, _ lines: [LyricLine]) -> Song? {
        guard !lines.isEmpty else { return nil }
        let title = ref.title.filled?.trimmed ?? "Uploaded song", artist = ref.artist.trimmed
        return Song(
            id: LyricFiles.uploadId(title: title, artist: artist), source: "upload", title: title, artist: artist, album: "",
            translationKind: "human", synced: lines.contains { $0.timeMs != nil }, wordSynced: false, lines: lines, sample: false
        )
    }

    /// The uploaded lines and times, filed under the library song they belong to.
    private func linked(_ own: Song, _ matched: Song?) -> Song {
        guard let matched else { return own }
        var song = matched
        song.title = matched.title.filled ?? own.title
        song.artist = matched.artist.filled ?? own.artist
        song.lines = own.lines
        return song
    }

    private func write(_ song: Song, _ extras: Extras) -> String {
        let originals = song.lines.map(\.original), times = song.lines.map(\.timeMs)
        let key = SavedSong.key(source: song.source, id: song.id)
        store.write(SavedSong(
            lines: song.lines.map(\.translation),
            language: extras.language,
            translator: extras.translator?.filled?.trimmed,
            title: song.title,
            artist: song.artist,
            source: song.source,
            id: song.id,
            originals: originals,
            times: times,
            words: Lyrics.words(originals, times, from: extras.timed + song.lines),
            durationSecs: song.durationSecs,
            album: song.album.filled,
            coverUrl: song.coverUrl
        ), for: key)
        return key
    }

    // MARK: Finding the song a file belongs to

    private static func plain(_ text: String) -> String {
        text.lowercased().replacing(Pattern("[/,&·•'\"“”‘’()\\[\\]{}]+"), with: " ").replacing(Pattern("\\s+"), with: " ").trimmed
    }
    private static func titlesMatch(_ a: String, _ b: String) -> Bool { !plain(a).isEmpty && plain(a) == plain(b) }
    private static func artistsMatch(_ a: String, _ b: String) -> Bool {
        let a = plain(a), b = plain(b)
        return a.isEmpty || b.isEmpty || a.contains(b) || b.contains(a)
    }

    private func fetch(_ source: String, _ id: String) async -> Song? {
        if source == "upload" { return store[SavedSong.key(source: source, id: id)]?.song() }
        return try? await library.lyrics(.init(source: source, id: id))
    }

    private func resolve(_ ref: SongRef, _ current: SongRef?) async -> Song? {
        if !ref.source.isEmpty, !ref.id.isEmpty, let song = await fetch(ref.source, ref.id) { return song }
        if let current, ref.title.isEmpty || Self.titlesMatch(current.title, ref.title), Self.artistsMatch(current.artist, ref.artist),
           let song = await fetch(current.source, current.id) { return song }
        if let saved = store.summaries.first(where: { Self.titlesMatch($0.title, ref.title) && Self.artistsMatch($0.artist, ref.artist) }),
           let song = await fetch(saved.source, saved.id) { return song }
        var asked = Set<String>()
        for query in ["\(ref.title) \(ref.artist)".trimmed, ref.title.trimmed] where !query.isEmpty && asked.insert(query).inserted {
            guard let hits = try? await library.search(query),
                  let hit = hits.first(where: { Self.titlesMatch($0.title, ref.title) && Self.artistsMatch($0.artist, ref.artist) }) else { continue }
            if let song = await fetch(hit.source, hit.id) { return song }
        }
        return nil
    }
}
