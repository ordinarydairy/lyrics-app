import AVFoundation
import CoreMedia
import Foundation

/// Half a minute of a drum at a steady speed, over a quiet hum.
private func drum(_ speed: Double, first: Double) -> [Float] {
    let rate = 22050.0, beat = 60 / speed
    return (0..<Int(rate * 30)).map { i -> Float in
        let at = Double(i) / rate, turn = at * 2 * Double.pi
        let since = (at - first).truncatingRemainder(dividingBy: beat)
        let age = since < 0 ? since + beat : since
        let hit: Double = sin(turn * 90) + 0.5 * sin(turn * 2400)
        return Float(0.02 * sin(turn * 220) + 0.6 * exp(-age * 30) * hit)
    }
}

func runVisualizer() {
    for speed in [87.0, 104.5, 128, 171] {
        guard let sound = SoundReader.measure(drum(speed, first: 0.13)) else { check("a sample at \(speed) is read", false); continue }
        let found = 60 / sound.beat
        check("the beat of a sample at \(speed) is found", [0.5, 1, 2].contains { abs(found / speed - $0) < 0.0001 }, "\(found)")
        // The song starts its beats at 0.31, and is sung on every other one.
        let words = (0..<60).map { 0.31 + Double($0) * 2 * 60 / speed }
        let song = sound.aligned(to: words)
        func strength(_ at: Double) -> Double { song.heights(at: at).reduce(0, +) }
        // Three minutes in, long after the sample has started over.
        let late = (0..<40).map { 0.31 + (180 + Double($0)) * 60 / speed }
        let on = late.map { strength($0 + 0.06) }.reduce(0, +), off = late.map { strength($0 - 0.06) }.reduce(0, +)
        check("the bars jump on the beat at \(speed), three minutes in", on > off * 1.5, "\(on) \(off)")
        check("and stay in their space", stride(from: 0.0, to: 90, by: 0.013).allSatisfy { song.heights(at: $0).allSatisfy { 0.04...1 ~= $0 } })
    }
    check("a sample of a second is refused", SoundReader.measure([Float](repeating: 0.1, count: 22050)) == nil)
    check("silence does not break the bars", SoundReader.measure([Float](repeating: 0, count: 22050 * 30))?.heights(at: 4).allSatisfy(\.isFinite) == true)

    // The microphone hears the drum in a room with some noise, then only the room.
    var seed: UInt64 = 7
    func noise() -> Float {
        seed = seed &* 6364136223846793005 &+ 1442695040888963407
        return Float(seed >> 40) / Float(1 << 23) - 1
    }
    let room = (0..<22050 * 12).map { _ in noise() * 0.004 }, spectrum = Spectrum(sampleRate: 22050)!
    func hear(_ sound: [Float]) -> (LiveMeter, [Double]) {
        var meter = LiveMeter(), sums: [Double] = []
        for start in stride(from: 0, to: sound.count - spectrum.size, by: 367) {
            meter.hear(sound.withUnsafeBufferPointer { spectrum.levels($0.baseAddress! + start) }, after: 367.0 / 22050)
            sums.append(meter.heights.reduce(0, +) / Double(SongSound.bands))
        }
        return (meter, sums)
    }
    for loudness in [Float(1), 0.1] {
        let (meter, sums) = hear(zip(drum(128, first: 0.13), room).map { $0 * loudness + $1 })
        let late = sums.suffix(240)
        check("the microphone hears a song at volume \(loudness)", meter.isHearing && late.max()! > 0.35 && late.min()! < 0.15, "\(meter.movement) \(late.max()!) \(late.min()!)")
    }
    let (empty, still) = hear(room)
    // The same sound the way iOS hands it over: two channels, in pieces of 20 ms, some of them late.
    let live = LiveSound(), tune = drum(128, first: 0.13)
    check("nothing is heard before the sound starts", live.heights() == nil && !live.isAnything)
    func piece(_ start: Int, apart: Bool) -> CMSampleBuffer {
        let part = Array(tune[start..<start + 441])
        let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 22050, channels: 2, interleaved: !apart)!
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 441)!
        buffer.frameLength = 441
        for i in 0..<441 {
            if apart { (buffer.floatChannelData![0][i], buffer.floatChannelData![1][i]) = (part[i] * 2, 0) }
            else { (buffer.floatChannelData![0][i * 2], buffer.floatChannelData![0][i * 2 + 1]) = (part[i] * 2, 0) }
        }
        var out: CMSampleBuffer?
        var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: 22050), presentationTimeStamp: CMTime(value: CMTimeValue(start), timescale: 22050), decodeTimeStamp: .invalid)
        CMSampleBufferCreate(allocator: nil, dataBuffer: nil, dataReady: false, makeDataReadyCallback: nil, refcon: nil, formatDescription: format.formatDescription, sampleCount: 441, sampleTimingEntryCount: 1, sampleTimingArray: &timing, sampleSizeEntryCount: 0, sampleSizeArray: nil, sampleBufferOut: &out)
        CMSampleBufferSetDataBufferFromAudioBufferList(out!, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, bufferList: buffer.audioBufferList)
        return out!
    }
    for apart in [true, false] {
        let sound = piece(4410, apart: apart).mono
        check("both channels are read, \(apart ? "apart" : "in turn")", sound?.sampleRate == 22050 && sound.map { zip($0.samples, tune[4410...]).allSatisfy { abs($0 - $1) < 0.0001 } } == true)
    }
    for start in stride(from: 0, to: 22050 * 10, by: 441) {
        let buffer = piece(start, apart: true), (samples, rate) = buffer.mono!
        samples.withUnsafeBufferPointer { live.hear($0, sampleRate: rate, at: buffer.presentationTimeStamp.seconds) }
    }
    let late = (0..<50).map { live.heights(at: 9.98 - Double($0) / 60)!.reduce(0, +) }
    check("the iPhone's sound moves the bars", live.isAnything && late.max()! > late.min()! * 2, "\(late.max()!) \(late.min()!)")
    // The drum falls every 60/128 s from 0.13 s on. Bars asked for just after a beat stand higher than just before it.
    let lastBeat = 0.13 + (60.0 / 128) * 20
    check("bars belong to the moment that is asked for", live.heights(at: lastBeat + 0.09)!.reduce(0, +) > live.heights(at: lastBeat - 0.02)!.reduce(0, +) * 1.3)
    // The way a broadcast hands it over: whole numbers, with their two halves in either order.
    for isBig in [true, false] {
        var format: CMFormatDescription?, kind = AudioStreamBasicDescription(mSampleRate: 44100, mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked | (isBig ? kAudioFormatFlagIsBigEndian : 0),
            mBytesPerPacket: 4, mFramesPerPacket: 1, mBytesPerFrame: 4, mChannelsPerFrame: 2, mBitsPerChannel: 16, mReserved: 0)
        CMAudioFormatDescriptionCreate(allocator: nil, asbd: &kind, layoutSize: 0, layout: nil, magicCookieSize: 0, magicCookie: nil, extensions: nil, formatDescriptionOut: &format)
        let values = [Int16](arrayLiteral: 16384, 0, -16384, -16384, 0, 8192).map { isBig ? $0.bigEndian : $0.littleEndian }
        var block: CMBlockBuffer?, buffer: CMSampleBuffer?
        CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: 12, blockAllocator: nil, customBlockSource: nil, offsetToData: 0, dataLength: 12, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block)
        _ = values.withUnsafeBytes { CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block!, offsetIntoDestination: 0, dataLength: 12) }
        CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: block!, formatDescription: format!, sampleCount: 3, presentationTimeStamp: .zero, packetDescriptions: nil, sampleBufferOut: &buffer)
        same("a broadcast's sound is read, \(isBig ? "high" : "low") half first", buffer?.mono?.samples, [0.25, -0.5, 0.125])
    }

    // The extension writes the bars in a file that the app has open too.
    let place = URL.temporaryDirectory.appending(path: "board-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: place) }
    let maker = SoundBoard(place)!, reader = SoundBoard(place)!
    check("no broadcast at first", !reader.isOn(now: 100) && reader.heights(at: 100) == nil)
    maker.begin(now: 100)
    check("the app sees the broadcast start", reader.isOn(now: 101) && !reader.isAnything)
    let heard = LiveSound()
    for start in stride(from: 0, to: 22050 * 6, by: 441) {
        let at = 100 + Double(start) / 22050
        let rows = tune[start..<start + 441].withUnsafeBufferPointer { heard.hear($0, sampleRate: 22050, at: at, arrival: at + 0.05) }
        maker.write(rows, from: heard)
    }
    check("the app reads the bars the extension made", (0..<40).allSatisfy { step in
        let at = 105.9 - Double(step) / 60
        return zip(reader.heights(at: at) ?? [], heard.heights(at: at)!).allSatisfy { abs($0 - $1) < 0.000001 } && reader.heights(at: at)?.count == 24
    })
    check("and waits as long as the sound takes to come", abs(reader.delay - 0.05) < 0.0001 && reader.isAnything)
    check("bars from long ago are not shown", reader.heights(at: 108) == nil)
    maker.stayAlive(now: 106)
    check("a broadcast that broke off is over", reader.isOn(now: 107) && !reader.isOn(now: 111) && !reader.isOn(now: 5))
    reader.look(now: 106)
    check("it ends five minutes after the app was last seen", maker.isNeeded(now: 400) && !maker.isNeeded(now: 407))
    reader.stop()
    check("or when it is stopped in the app", !maker.isNeeded(now: 107) && !reader.isOn(now: 107))
    maker.begin(now: 200)
    check("a new one starts empty", reader.isOn(now: 200) && reader.heights(at: 200) == nil && !reader.isAnything)

    // Four silent seconds between two songs.
    let quiet = [Float](repeating: 0, count: 22050 * 4)
    quiet.withUnsafeBufferPointer { live.hear($0, sampleRate: 22050, at: 10) }
    check("the bars sink in a pause", live.heights()!.allSatisfy { $0 < 0.05 })
    tune[0..<22050 * 2].withUnsafeBufferPointer { live.hear($0, sampleRate: 22050, at: 14) }
    let again = (0..<50).map { live.heights(at: 15.9 - Double($0) / 60)!.reduce(0, +) }
    check("and move as before when the next song starts", again.max()! > again.min()! * 2 && again.max()! < late.max()! * 1.3, "\(again.max()!) \(again.min()!)")
    check("and knows an empty room from music", !empty.isHearing, "\(empty.movement) \(still.suffix(200).max()!)")

    func track(_ name: String, _ artist: String, _ secs: Double) -> SongSamples.Track {
        .init(trackName: name, artistName: artist, trackTimeMillis: secs * 1000, previewUrl: name)
    }
    func best(_ tracks: [SongSamples.Track]) -> String? { SongSamples.best(tracks, "Lamp (feat. Bo)", "Mira, Bo", 200)?.previewUrl }
    same("the recording of the right length is taken", best([track("Lamp (Live)", "Mira", 240), track("Lamp - Single", "Mira", 200.4)]), "Lamp - Single")
    same("a title in another alphabet needs the artist and the length", best([track("灯", "Mira", 200.3), track("雨", "Mira", 203)]), "灯")
    same("another song of that length is not taken", best([track("Rain", "Someone", 200)]), nil)
}

private actor Tally {
    private(set) var count = 0
    func add() { count += 1 }
}

private func liveActivity(_ start: Date) throws {
    let rows = (0..<5).map { DisplayLine(id: $0, line: LyricLine(timeMs: $0 * 4000, original: "line \($0)", translation: "said \($0)"), songIndex: $0, isInstrumental: false) }
    var one = LiveLyrics()
    one.take(rows, now: 1, isTranslated: true, start: start, offsetMs: 500)
    same("a Live Activity holds the line being sung and the next two", one.lines.map(\.text), ["line 1", "line 2", "line 3"])
    same("with the moment each is sung", one.lines.map { $0.at?.timeIntervalSince(start) }, [nil, 8.5, 12.5])
    same("and their translations", one.lines.map(\.translation), ["said 1", "said 2", "said 3"])
    var early = LiveLyrics()
    early.take(rows, now: nil, isTranslated: false, start: start, offsetMs: 0)
    check("before the first line every line is still to come", !early.isSinging && early.lines[0].at == start && early.lines[0].translation == nil)
    var end = LiveLyrics()
    end.take(rows, now: 4, isTranslated: true, start: start, offsetMs: 0)
    same("the last line stands alone", end.lines.map(\.text), ["line 4"])

    // Word times.
    func worded(_ i: Int, _ words: [(Int, String)]) -> DisplayLine {
        DisplayLine(id: i, line: LyricLine(timeMs: i * 4000, original: words.map(\.1).joined().trimmingCharacters(in: .whitespaces), translation: "said",
            words: words.map { LyricWord(timeMs: i * 4000 + $0.0, durationMs: 200, text: $0.1) }), songIndex: i, isInstrumental: false)
    }
    let sung = [worded(0, [(0, "夜の"), (400, "灯 "), (550, "é👩‍👩‍👧")]), worded(1, [(100, "one "), (900, "two ")]), worded(2, [(0, "three")])]
    var timed = LiveLyrics()
    timed.take(sung, now: 0, isTranslated: true, start: start, offsetMs: 500)
    let cut = timed.lines[0].words!.cut(timed.lines[0].text)
    same("each word keeps its text", cut.map(\.text), ["夜の", "灯 ", "é👩‍👩‍👧"])
    same("and its moment", cut.map { ($0.at.timeIntervalSince(start) * 1000).rounded() }, [500, 900, 1050])
    check("a word is lit before the next one starts", cut[1].lasts <= 0.1501)
    same("the next line has its words, the one after waits", timed.lines.map { $0.words != nil }, [true, true, false])
    var stopped = LiveLyrics()
    stopped.take(sung, now: 0, isTranslated: true, start: nil, offsetMs: 0)
    check("words do not go on in a pause", stopped.lines.allSatisfy { $0.words == nil && $0.at == nil })
    let crowd = LiveLyrics.Line(worded(0, (0..<100).map { ($0 * 30, "\($0) ") }), isTranslated: false, start: start, offsetMs: 0, hasWords: true)
    let parts = crowd.words!.cut(crowd.text)
    check("a line of a hundred words lights up in groups", parts.count <= LiveLyrics.Words.most && parts.map(\.text).joined() == crowd.text && abs(parts[1].at.timeIntervalSince(start) - 0.15) < 0.001, "\(parts.count)")
    var ticks = LivePace()
    ticks.send(timed, now: start)
    var later = timed
    later.lines[0].words!.at += 0.1
    check("a small shift of the clock does not send the words again", !ticks.isDue(later, now: start + 5))
    var heavy = LiveLyrics()
    heavy.take((0..<3).map { i in worded(i, (0..<24).map { ($0 * 100, "\"/\"/\"/\"/\"") }) }, now: 0, isTranslated: true, start: start, offsetMs: 0)
    for i in heavy.lines.indices { heavy.lines[i].translation = String(repeating: "\"/", count: 180) }
    let light = heavy.fitted()
    let lightSize = try JSONEncoder().encode(light).count
    check("word times give way before lines do", light.lines.count == 3 && light.lines[1].words == nil && lightSize <= LiveLyrics.mostBytes, "\(light.lines.count) \(lightSize)")

    // The longest lines there could be, in letters that take three bytes, with marks that JSON writes as two.
    let long = [String(repeating: "夜", count: 900), String(repeating: "\"/", count: 900)]
    var big = LiveLyrics()
    big.take((0..<3).map { DisplayLine(id: $0, line: LyricLine(timeMs: $0 * 4000, original: long[$0 % 2], translation: long[1]), songIndex: $0, isInstrumental: false) }, now: 0, isTranslated: true, start: start, offsetMs: 0)
    (big.title, big.artist, big.cover) = (LiveLyrics.cut(long[1], to: 120), LiveLyrics.cut(long[0], to: 120), String(repeating: "a", count: 68))
    big.bars = Array(repeating: 100, count: SongSound.bands)
    big.paint(.dark)
    big = big.fitted()
    let size = try JSONEncoder().encode(big).count
    check("no song is too long for iOS", size <= LiveLyrics.mostBytes && big.lines.count >= 2, "\(size) \(big.lines.count)")
    let theme = Theme.dark.tinted(RGB(200, 40, 90)), back = { var it = LiveLyrics(); it.paint(theme); return it.theme }()
    check("colors arrive the way they were sent", abs(back.accent.r - theme.accent.r) < 1 && abs(back.bar.g - theme.bar.g) < 1 && abs(back.from.b - theme.from.b) < 1)

    var pace = LivePace()
    check("the first update goes out", pace.isDue(one, now: start))
    pace.send(one, now: start)
    var next = LiveLyrics()
    next.take(rows, now: 2, isTranslated: true, start: start, offsetMs: 500)
    check("a line that comes too soon waits", !pace.isDue(next, now: start + 1) && pace.isDue(next, now: start + 2))
    var same = one
    same.lines[1].at = one.lines[1].at! + 0.1
    check("a small shift of the clock is no change", !pace.isDue(same, now: start + 5) && pace.isDue(same, now: start + 21))
    same.lines[1].at = one.lines[1].at! + 1
    check("a jump in the song is one", pace.isDue(same, now: start + 5))
    var moved = one
    moved.bars = [1, 2]
    check("bars wait three seconds", !pace.isDue(moved, now: start + 2.5) && pace.isDue(moved, now: start + 3))
    check("and do not hold up the next line", !pace.isDue(moved, now: start + 7))
}

@MainActor func runWidgets() async throws {
    let start = Date(timeIntervalSince1970: 1000)
    func song(_ title: String, offset: Int = 0) -> WidgetSong {
        let rows = [1000, 3000, 5000].enumerated().map { DisplayLine(id: $0.offset, line: LyricLine(timeMs: $0.element, original: "\($0.offset)"), songIndex: $0.offset, isInstrumental: false) }
        return WidgetSong(title: title, artist: "", rows: rows, isTranslated: false, offsetMs: offset, durationSecs: 60, theme: .light)
    }
    func told(_ plan: WidgetPlan) -> [String] {
        plan.moments.map { moment in
            let at = (moment.date.timeIntervalSince(start) * 10).rounded() / 10
            if case .song(let song, let row, _) = moment.content { return "\(at) \(song.title) \(row.map(String.init) ?? "-")" }
            return "\(at) note"
        }
    }
    let plan = WidgetPlan.playing([song("A"), song("B", offset: 500)], position: 3.5, now: start)
    same("a widget knows every line of the songs to come", told(plan), ["0.0 A 1", "1.5 A 2", "56.5 B -", "58.0 B 0", "60.0 B 1", "62.0 B 2", "121.5 note"])
    same("and asks Spotify again after them", plan.next, start + 117.5)
    let long = WidgetPlan.playing((0..<90).map { song("\($0)") }, position: 2, now: start)
    check("a long queue is cut, not dropped", long.moments.count == WidgetPlan.most && long.next! >= long.moments.last!.date)

    // Bars change every two seconds, but never within two seconds of the next line.
    let drums = SoundReader.measure(drum(120, first: 0.1))!
    var loud = song("A")
    (loud.sound, loud.hasBars) = (drums, true)
    let barred = WidgetPlan.playing([loud], position: 0, now: start)
    same("bars move while a line lasts", Array(told(barred).prefix(8)), ["0.0 A -", "1.0 A 0", "3.0 A 1", "5.0 A 2", "7.0 A 2", "9.0 A 2", "11.0 A 2", "13.0 A 2"])
    check("and leave room before the next one", zip(barred.moments, barred.moments.dropFirst()).allSatisfy { $1.date.timeIntervalSince($0.date) >= 1 } && barred.next == start + 61)
    check("every moment of a song has bars", barred.moments.dropLast().allSatisfy { $0.bars?.count == SongSound.bands && $0.start == start } && barred.moments.last!.bars == nil)
    var unknown = song("A")
    same("no bars with the visualizer off", WidgetPlan.playing([unknown], position: 0, now: start).moments.compactMap(\.bars).count, 0)
    unknown.hasBars = true
    let plain = WidgetPlan.playing([unknown], position: 0, now: start)
    same("a song without a sample has bars at the same moments", told(plain), told(barred))
    check("and they move", plain.moments.dropLast().allSatisfy { $0.bars?.count == SongSound.bands } && plain.moments[4].bars != plain.moments[5].bars)
    check("generic bars stay in their space", stride(from: 0.0, to: 600, by: 0.37).allSatisfy { SongSound.generic(at: $0).allSatisfy { 0.04...1 ~= $0 } })
    let many = WidgetPlan.playing((0..<40).map { _ in loud }, position: 0, now: start)
    check("bars do not take the place of lines", many.moments.count == WidgetPlan.mostWithBars && Set(told(many)).count == many.moments.count && told(many).contains { $0.hasPrefix("2345.0 ") }, "\(many.moments.count)")
    try liveActivity(start)
    let shifted = song("B", offset: 500)
    same("a line lights up when it is sung", shifted.start(of: shifted.rows[1]), 3.5)

    let kept = KeptLyrics(folder: work.appending(path: "lyrics", directoryHint: .isDirectory), most: 3), asked = Tally()
    let source = Library(lyrics: { query in
        await asked.add()
        let isTimed = query.title != "Plain"
        return Song(id: "1", source: "qq", title: query.title!, artist: "", album: "", translationKind: "none", synced: true, wordSynced: isTimed, lines: query.title == "Empty" ? [] : [LyricLine(timeMs: 1, original: "a")], sample: false)
    }, sources: { _ in [] }, search: { _ in [] }, align: { _ in throw Failure("no") })
    let keeping = kept.keeping(source)
    _ = try await keeping.lyrics(.init(title: "Lamp"))
    let again = try await kept.keeping(source).lyrics(.init(title: "Lamp"))
    var tally = await asked.count
    check("a song that played before has its lyrics at once", tally == 1 && again.title == "Lamp")
    _ = try await keeping.lyrics(.init(title: "Lamp"), fresh: true)
    tally = await asked.count
    same("reloading asks the libraries again", tally, 2)
    for title in ["Plain", "Empty"] { _ = try await keeping.lyrics(.init(title: title)) }
    check("a song without lyrics is looked up again", kept.read(.init(title: "Empty")) == nil && kept.read(.init(title: "Plain")) != nil)
    var stale = kept
    stale.ageWithoutWords = -1
    check("lyrics without word times are kept shorter", stale.read(.init(title: "Plain")) == nil && stale.read(.init(title: "Lamp")) != nil)
    stale.age = -1
    check("and none for good", stale.read(.init(title: "Lamp")) == nil)
    for title in ["A", "B", "C", "D"] { _ = try await keeping.lyrics(.init(title: title)) }
    same("only the latest lyrics are kept", try FileManager.default.contentsOfDirectory(atPath: kept.folder.path).count, 3)

    let server = PretendSpotify(), secrets = memorySecrets(), store = freshStore()
    let spotify = try await connected(server, secrets, store.defaults)
    let library = Library(
        lyrics: { query in
            guard query.title != "None" else { throw Failure("none") }
            if query.title == "Slow" { try await Task.sleep(for: .seconds(20)) }
            return Song(id: query.title!, source: "qq", title: query.title!, artist: "Mira", album: "", translationKind: "none", synced: true, wordSynced: false,
                        lines: [LyricLine(timeMs: 1000, original: query.title!)], sample: false)
        },
        sources: { _ in [] }, search: { _ in [] }, align: { _ in throw Failure("no") }
    )
    func widget(_ spotify: Spotify, grace: Double = 3) -> WidgetLyrics {
        WidgetLyrics(store: store, prefs: Prefs(defaults: store.defaults), spotify: spotify, library: library, cover: { _ in nil }, patience: 2, grace: grace, sound: { song, _ in
            if song.title == "Dusk" { try? await Task.sleep(for: .seconds(20)) }
            return drums
        })
    }
    func contents(_ plan: WidgetPlan) -> [String] {
        var out: [String] = []
        for moment in plan.moments {
            if case .song(let song, _, let playing) = moment.content {
                let text = "\(song.title) \(song.rows.count)\(playing ? "" : " paused")"
                if out.last != text { out.append(text) }
            } else if case .note(let title, _) = moment.content { out.append(title) }
        }
        return out
    }
    let quiet = await widget(spotify).plan()
    same("a widget says when nothing plays", contents(quiet), ["Nothing is playing"])
    server.play("Lamp", at: 2)
    server.queue = ["Dusk", "None"]
    let playing = await widget(spotify).plan()
    same("it shows the song and the ones after it", contents(playing), ["Lamp 2", "Dusk 2", "None 0", "Waiting for Spotify"])
    let sounds = playing.moments.compactMap { moment -> String? in
        if case .song(let song, _, _) = moment.content { return "\(song.title) \(moment.bars != nil)" } else { return nil }
    }
    check("the song that plays has bars", sounds.contains("Lamp true"), "\(Set(sounds))")
    server.queue = ["Slow", "Lamp"]
    let begun = Date.now, hurried = await widget(spotify, grace: 0.4).plan()
    same("a song that takes long does not hold up the one that plays", contents(hurried), ["Lamp 2", "Waiting for Spotify"])
    check("so the widget starts soon", Date.now.timeIntervalSince(begun) < 1.5, "\(Date.now.timeIntervalSince(begun))")
    server.play("Lamp", at: 2, playing: false)
    let paused = await widget(spotify).plan()
    same("a paused song stands still", contents(paused), ["Lamp 2 paused"])
    let out = await widget(Spotify(defaults: freshDefaults(), secrets: secrets, isGuest: true) { try await server.answer($0) }).plan()
    check("without a login it asks for one", contents(out) == ["Verse"] && out.next == nil)

    // The app and a widget share one login, and Spotify takes each refresh token only once.
    let stray = Spotify(defaults: store.defaults, secrets: memorySecrets(), isGuest: true) { try await server.answer($0) }
    let locked = await widget(stray).plan()
    if case .note(_, let text)? = locked.moments.first?.content { check("a login the widget cannot read is said so", text.contains("Open Verse once") && locked.next != nil, text) }
    let guest = Spotify(defaults: store.defaults, secrets: secrets, isGuest: true) { try await server.answer($0) }
    server.expired = true
    _ = try await spotify.now()
    let count = server.refreshes
    server.wanted = "Bearer a\(count)"
    _ = try await guest.now()
    same("a widget uses the login the app renewed", server.refreshes, count)
    server.wanted = nil
    server.refuseRefresh = true
    server.expired = true
    guest.renewalWait = .milliseconds(5)
    do { _ = try await guest.now() } catch {}
    check("a widget never logs the app out", secrets.read("spotify.tokens") != nil && store.defaults.bool(forKey: "verse.spotifyConnected"))
    server.refuseRefresh = false
    server.expired = false

    // Saves made while a widget looks songs up have to stay as they are.
    let folder = work.appending(path: UUID().uuidString, directoryHint: .isDirectory), defaults = freshDefaults()
    let mine = SavedStore(folder: folder, defaults: defaults)
    var lamp = try await library.lyrics(.init(title: "Lamp"))
    lamp.lines[0].translation = "First"
    let key = mine.save(lamp, language: "en", trackId: nil)
    let reader = SavedStore(folder: folder, defaults: defaults, isReadOnly: true)
    reader.remember(track: "spotify:track:Lamp", for: reader[key]!.named(by: key))
    same("a widget does not write saved songs", SavedStore(folder: folder, defaults: defaults)[key]?.trackId, mine[key]?.trackId)

    let (old, new) = (freshDefaults(), freshDefaults())
    let place = work.appending(path: "shared", directoryHint: .isDirectory)
    old.set("serif", forKey: "verse.font")
    Container.bringOver(from: old, folder, to: new, place)
    check("songs and settings move to where widgets can read them", SavedStore(folder: place, defaults: new)[key]?.lines == ["First"] && Prefs(defaults: new).font == .serif)
    new.set("mono", forKey: "verse.font")
    Container.bringOver(from: old, folder, to: new, place)
    check("and only once", Prefs(defaults: new).font == .mono)
}
