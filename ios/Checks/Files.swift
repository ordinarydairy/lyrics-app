import CoreGraphics
import Foundation

private let ttml = """
<?xml version="1.0"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xmlns:amll="http://x" xml:lang="ja">
<head><metadata>
<amll:meta key="musicName" value="Lamp"/><amll:meta key="artists" value="Mira"/>
<amll:meta key="translator:en-US" value="Ana"/><amll:meta key="translator:zh" value="Bo"/>
</metadata></head>
<body><div>
<p begin="1.2" end="00:03.000"><span begin="1.2" end="1.5">one</span> <span begin="1.5" end="2">two</span><span ttm:role="x-translation" xml:lang="en-US">un &amp; deux</span><span ttm:role="x-roman">wan tu</span></p>
<p begin="00:03.300" end="5s">three<span ttm:role="x-translation" xml:lang="en-US">trois</span></p>
</div></body></tt>
"""

@MainActor func runFiles() async throws {
    let file = try LyricFiles.parseTtml(Data(ttml.utf8))
    same("TTML gives the title, artist, language and the right translator", [file.title, file.artist, file.language, file.translator], ["Lamp", "Mira", "en", "Ana"])
    same("TTML gives lines, translations and word times", file.lines, [
        LyricLine(timeMs: 1200, original: "one two", translation: "un & deux", words: [
            LyricWord(timeMs: 1200, durationMs: 300, text: "one "), LyricWord(timeMs: 1500, durationMs: 500, text: "two"),
        ]),
        LyricLine(timeMs: 3300, original: "three", translation: "trois", words: []),
    ])

    let offline = Library(
        lyrics: { _ in throw Failure("offline") }, sources: { _ in [] }, search: { _ in throw Failure("offline") }, align: { _ in throw Failure("offline") }
    )
    let store = freshStore()
    let result = try await Importer(store: store, library: offline).run([LyricFile(path: "Lamp.ttml", data: Data(ttml.utf8))], current: nil)
    same("a TTML file can be uploaded without a connection", result.note, "Uploaded Lamp. Word timing. Translated by Ana.")

    let exported = try LyricFiles.archive(result.saved)
    let other = freshStore()
    let back = try await Importer(store: other, library: offline).run([LyricFile(path: "a.json", data: exported)], current: nil)
    same("an exported song comes back the same", back.saved, result.saved)

    let folder = work.appending(path: "kept", directoryHint: .isDirectory), defaults = freshDefaults()
    let one = SavedStore(folder: folder, defaults: defaults)
    let key = SavedSong.key(source: "upload", id: "a/b 灯")
    one.write(result.saved[0], for: key)
    one.choose(key, for: "track")
    let two = SavedStore(folder: folder, defaults: defaults)
    same("saved songs are there after a restart", two[key], result.saved[0])
    check("so is the choice made for a track", two.find(title: "x", artist: "", trackId: "track") != nil)
    two.delete([key])
    check("deleting removes the file", SavedStore(folder: folder, defaults: defaults).summaries.isEmpty)
    check("deleting forgets the choice", defaults.string(forKey: "verse.savedOverride.track") == nil)

    one.write(result.saved[0], for: key)
    let editor = SavedEditor(key, in: one)!
    editor.set(translation: "changed", at: 0)
    editor.set(original: "one too", at: 0)
    editor.set(translator: "Bo ")
    editor.save()
    same("edits to a saved song are kept", [one[key]?.lines[0], one[key]?.originals?[0], one[key]?.translator], ["changed", "one too", "Bo"])
    check("a changed line drops its word times", one[key]?.words == nil)
    editor.set(original: "one two", at: 0)
    editor.save()
    same("and gets them back when it is changed back", one[key]?.words, result.saved[0].words)
    editor.undo()
    same("undo puts a saved song back", [one[key]?.lines, one[key]?.originals], [result.saved[0].lines, result.saved[0].originals])
    var lone = result.saved[0]
    (lone.lines, lone.words) = (["a", "b"], nil)
    one.write(lone, for: key)
    var worded = file
    for i in worded.lines.indices { worded.lines[i].translation = nil }
    let adding = SavedEditor(key, in: one)!
    _ = try adding.replace(with: worded)
    adding.save()
    check("a TTML file without a translation only adds word times", one[key]?.words?[0]?.count == 2 && one[key]?.lines == ["a", "b"])

    for (name, bad) in [("an empty file", Data()), ("a cut-off zip", Data([0x50, 0x4b, 5, 6] + [UInt8](repeating: 255, count: 18)))] {
        do {
            _ = try Zip.read(bad)
            check("\(name) is refused", false)
        } catch { check("\(name) is refused", error is Failure) }
    }

    // A zip made by another program, which compresses.
    let source = work.appending(path: "zip", directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: source, withIntermediateDirectories: true)
    let text = String(repeating: "[00:01.00]the same line again\n", count: 200)
    try text.write(to: source.appending(path: "Lamp.lrc"), atomically: true, encoding: .utf8)
    let zip = Process()
    zip.executableURL = URL(filePath: "/usr/bin/zip")
    zip.currentDirectoryURL = source
    zip.arguments = ["-q", "a.zip", "Lamp.lrc"]
    try zip.run()
    zip.waitUntilExit()
    same("a compressed zip opens", try Zip.read(Data(contentsOf: source.appending(path: "a.zip"))).map(\.text), [text])

    try Zip.write([("Lamp 灯.lrc", text), ("b.tr.lrc", "")]).write(to: source.appending(path: "b.zip"))
    let test = Process()
    test.executableURL = URL(filePath: "/usr/bin/unzip")
    test.arguments = ["-tq", source.appending(path: "b.zip").path()]
    test.standardOutput = FileHandle.nullDevice
    try test.run()
    test.waitUntilExit()
    same("other programs can open an exported zip", test.terminationStatus, 0)
}

func runTheme() async {
    var lowest = [Double](repeating: 99, count: 5)
    for r in stride(from: 0.0, through: 1, by: 0.2) {
        for g in stride(from: 0.0, through: 1, by: 0.2) {
            for b in stride(from: 0.0, through: 1, by: 0.2) {
                let context = CGContext(data: nil, width: 8, height: 8, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
                context.setFillColor(CGColor(srgbRed: r, green: g, blue: b, alpha: 1))
                context.fill(CGRect(x: 0, y: 0, width: 8, height: 4))
                context.setFillColor(CGColor(srgbRed: b, green: r, blue: g, alpha: 1))
                context.fill(CGRect(x: 0, y: 4, width: 8, height: 4))
                let image = context.makeImage()!
                let theme = Theme.cover(image)!.tinted(Theme.tint(image) ?? Theme.indigo)
                func least(_ color: RGB) -> Double { [theme.from, theme.to, theme.to.mixed(theme.bar, 0.45)].map(color.contrast).min()! }
                let found = [least(theme.ink), least(theme.muted), least(theme.idle), least(theme.accent), theme.cardMuted.contrast(theme.card)]
                lowest = zip(lowest, found).map(min)
            }
        }
    }
    let wanted = [7, 4.5, 4.5, 4.5, 4.5]
    check("text can be read on the colors of any cover", zip(lowest, wanted).allSatisfy { $0 >= $1 - 0.001 }, "\(lowest)")
}
