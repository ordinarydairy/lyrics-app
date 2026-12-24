import Foundation

private func object(_ value: some Encodable) -> Any {
    try! JSONSerialization.jsonObject(with: Coding.encoder.encode(value), options: .fragmentsAllowed)
}

private func decode<Value: Decodable>(_ value: Any?) -> Value {
    try! Coding.decoder.decode(Value.self, from: JSONSerialization.data(withJSONObject: value ?? NSNull(), options: .fragmentsAllowed))
}

/// Null, a missing value and an empty list of words mean the same in both apps.
private func plain(_ value: Any?) -> NSObject? {
    switch value {
    case nil, is NSNull: return nil
    case let list as [Any]: return list.map { plain($0) ?? NSNull() } as NSArray
    case let map as [String: Any]:
        var out: [String: NSObject] = [:]
        for (key, value) in map where key != "preview_url" {
            guard let value = plain(value) else { continue }
            if ["words", "duration_secs"].contains(key), (value as? NSArray)?.count == 0 { continue }
            out[key] = value
        }
        return out as NSDictionary
    default: return value as? NSObject
    }
}

@MainActor func runParity(_ path: String) async throws {
    let cases = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(filePath: path))) as! [[String: Any]]
    var counts: [String: (ok: Int, bad: Int)] = [:]
    var first: [String: String] = [:]

    for item in cases {
        let kind = item["kind"] as! String, input = item["input"] as! [String: Any]
        let found = try await answer(kind, input)
        let a = plain(found), b = plain(item["output"])
        if a == b { counts[kind, default: (0, 0)].ok += 1 } else {
            counts[kind, default: (0, 0)].bad += 1
            if first[kind] == nil {
                func text(_ value: Any?) -> String {
                    String(decoding: (try? JSONSerialization.data(withJSONObject: value ?? NSNull(), options: [.fragmentsAllowed, .sortedKeys, .withoutEscapingSlashes])) ?? Data(), as: UTF8.self)
                }
                first[kind] = "input  \(text(input))\n     found  \(text(a))\n     wanted \(text(b))"
            }
        }
    }
    for (kind, count) in counts.sorted(by: { $0.key < $1.key }) {
        check("\(kind) matches the web app in \(count.ok) of \(count.ok + count.bad) cases", count.bad == 0, String((first[kind] ?? "").prefix(6000)))
    }
}

@MainActor private func answer(_ kind: String, _ input: [String: Any]) async throws -> Any? {
    switch kind {
    case "display":
        let song: Song = decode(input["song"])
        return Instrumental.display(song.lines, durationSecs: song.durationSecs).map { [$0.line.timeMs as Any? ?? NSNull(), $0.line.original, $0.songIndex as Any? ?? NSNull()] }
    case "language":
        return object(Lyrics.forLanguage(decode(input["song"]), input["lang"] as! String))
    case "paste":
        let song: Song = decode(input["song"])
        do {
            return ["lines": object(try PasteMatch(song).match(input["text"] as! String)), "error": NSNull()]
        } catch {
            return ["lines": song.lines.map { _ in NSNull() }, "error": error.localizedDescription]
        }
    case "apply":
        return object(Lyrics.applying(decode(input["saved"]) as SavedSong, to: decode(input["song"])))
    case "save":
        let store = freshStore()
        let a: Song = decode(input["first"])
        var b: Song = decode(input["second"])
        let one = store.save(a, language: "en", trackId: "track")
        let two = store.save(b, language: "zh", trackId: nil)
        b.savedKey = two
        let three = store.save(b, language: "ja", trackId: nil)
        var timed = a
        (timed.album, timed.coverUrl) = ("Other", "https://a/b")
        store.rememberTiming(one, from: timed)
        return ["keys": [one, two, three], "saved": dump(store, [one, two, three])]
    case "import":
        let song: Song = decode(input["song"]), known = input["known"] as! Bool
        let library = Library(
            lyrics: { _ in if known { song } else { throw Failure("offline") } },
            sources: { _ in [] },
            search: { _ in
                guard known else { throw Failure("offline") }
                return [TrackHit(id: song.id, source: song.source, title: "Lamp", artist: "Mira", album: "")]
            },
            align: { _ in throw Failure("offline") }
        )
        let store = freshStore()
        let files = (input["files"] as! [[String]]).map { LyricFile(path: $0[0], data: Data($0[1].utf8)) }
        do {
            let result = try await Importer(store: store, library: library).run(files, current: nil)
            return ["saved": dump(store, result.saved.map { SavedSong.key(source: $0.source!, id: $0.id!) }), "note": result.note]
        } catch {
            return ["error": error.localizedDescription]
        }
    case "lrc":
        let file = LyricFiles.parseLrc(input["text"] as! String)
        return [
            "title": file.title, "artist": file.artist, "source": file.source, "id": file.id, "by": file.by,
            "language": file.language as Any? ?? NSNull(),
            "lines": file.lines.map { ["time_ms": $0.timeMs as Any? ?? NSNull(), "text": $0.text] },
        ]
    case "clock":
        return LyricFiles.clockMs(input["text"] as? String)
    case "zip":
        return try Zip.read(Data(base64Encoded: input["data"] as! String)!).map { [$0.path, $0.text] }
    default:
        return "unknown"
    }
}

@MainActor private func dump(_ store: SavedStore, _ keys: [String]) -> [String: Any] {
    Dictionary(keys.compactMap { key in store[key].map { (key, object($0)) } }) { a, _ in a }
}
