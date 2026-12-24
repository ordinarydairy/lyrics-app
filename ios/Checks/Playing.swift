import Foundation

/// Spotify's servers, as far as the app can tell.
final class PretendSpotify: @unchecked Sendable {
    var now: [String: Any]?
    var status = 200
    var headers: [String: String] = [:]
    var body: [String: Any] = [:]
    var refreshes = 0
    var log: [String] = []
    var expired = false
    var refuseRefresh = false
    var lastForm = ""
    private let lock = NSLock()

    func answer(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        try await Task.sleep(for: .milliseconds(5))
        return lock.withLock {
            let url = request.url!
            func reply(_ code: Int, _ json: Any? = nil) -> (Data, HTTPURLResponse) {
                (json.map { try! JSONSerialization.data(withJSONObject: $0) } ?? Data(), HTTPURLResponse(url: url, statusCode: code, httpVersion: nil, headerFields: headers)!)
            }
            if url.host() == "accounts.spotify.com" {
                lastForm = String(decoding: request.httpBody ?? Data(), as: UTF8.self)
                if refuseRefresh { return reply(400, ["error": "invalid_grant"]) }
                refreshes += 1
                expired = false
                return reply(200, ["access_token": "a\(refreshes)", "refresh_token": "r\(refreshes)", "expires_in": 3600])
            }
            log.append("\(request.httpMethod!) \(url.path())\(url.query().map { "?" + $0 } ?? "") \(request.value(forHTTPHeaderField: "Authorization") ?? "")")
            if expired { return reply(401) }
            if status != 200 { return reply(status, body) }
            if request.httpMethod == "GET" { return now.map { reply(200, $0) } ?? reply(204) }
            if url.path().hasSuffix("/pause") { now?["is_playing"] = false }
            if url.path().hasSuffix("/play") { now?["is_playing"] = true }
            return reply(204)
        }
    }

    func play(_ title: String, at secs: Double = 0, playing: Bool = true, length: Double = 60) {
        now = [
            "is_playing": playing, "progress_ms": secs * 1000, "currently_playing_type": "track",
            "item": [
                "uri": "spotify:track:\(title)", "name": title, "artists": [["name": "Mira"], ["name": "Bo"]], "duration_ms": length * 1000,
                "album": ["name": "Night", "images": [["url": "https://i/640", "width": 640], ["url": "https://i/300", "width": 300], ["url": "https://i/64", "width": 64]]],
            ] as [String: Any],
        ]
    }
}

func memorySecrets() -> Secrets {
    final class Box: @unchecked Sendable { var values: [String: String] = [:]; let lock = NSLock() }
    let box = Box()
    return Secrets(read: { name in box.lock.withLock { box.values[name] } }, write: { name, value in box.lock.withLock { box.values[name] = value } })
}

@MainActor func connected(_ server: PretendSpotify, _ secrets: Secrets = memorySecrets(), _ defaults: UserDefaults = freshDefaults()) async throws -> Spotify {
    let spotify = Spotify(defaults: defaults, secrets: secrets) { try await server.answer($0) }
    spotify.clientId = String(repeating: "a1", count: 16)
    let signIn = spotify.startSignIn()
    let state = URLComponents(url: signIn.url, resolvingAgainstBaseURL: false)!.queryItems!.first { $0.name == "state" }!.value!
    try await spotify.finishSignIn(signIn, callback: URL(string: "verse-lyrics://callback?code=c&state=\(state)")!)
    return spotify
}

@MainActor private func problem(_ run: () async throws -> Void) async -> Spotify.Problem? {
    do { try await run(); return nil } catch { return error as? Spotify.Problem }
}

@MainActor func runSpotify() async throws {
    // The example in RFC 7636.
    same("the sign-in code is hashed as the standard says", Spotify.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")

    let server = PretendSpotify(), secrets = memorySecrets(), defaults = freshDefaults()
    let plain = Spotify(defaults: defaults, secrets: secrets) { try await server.answer($0) }
    check("the app comes with a Client ID", Spotify.isClientId(plain.clientId) && !plain.isConnected)
    let spotify = try await connected(server, secrets, defaults)
    check("signing in connects", spotify.isConnected)
    check("the redirect is sent as registered", server.lastForm.contains("redirect_uri=verse-lyrics%3A%2F%2Fcallback"), server.lastForm)
    check("the sign-in is kept", Spotify(defaults: defaults, secrets: secrets) { try await server.answer($0) }.isConnected)
    let forged = spotify.startSignIn()
    do {
        try await spotify.finishSignIn(forged, callback: URL(string: "verse-lyrics://callback?code=c&state=other")!)
        check("an answer to someone else's sign-in is refused", false)
    } catch { check("an answer to someone else's sign-in is refused", server.refreshes == 1) }

    let nothing = try await spotify.now()
    check("nothing playing is not an error", nothing == nil)
    server.play("Lamp", at: 12)
    let now = try await spotify.now()!
    same("the song is read", [now.trackId, now.title, now.artist, now.album, now.coverUrl!], ["spotify:track:Lamp", "Lamp", "Mira, Bo", "Night", "https://i/300"])
    check("and its position", abs(now.positionSecs - 12) < 0.2 && now.durationSecs == 60)

    server.expired = true
    server.log = []
    async let a = spotify.now()
    async let b = spotify.now()
    async let c = spotify.now()
    let all = try await [a, b, c]
    check("three requests with an old token renew it once", all.allSatisfy { $0 != nil } && server.refreshes == 2, "\(server.refreshes) \(server.log)")

    try await spotify.run(.seek(3.5))
    check("seeking sends milliseconds", server.log.last?.hasPrefix("PUT /v1/me/player/seek?position_ms=3500 ") == true, server.log.last ?? "")
    (server.status, server.headers) = (429, ["Retry-After": "7"])
    same("a break is as long as Spotify asks", await problem { _ = try await spotify.now() }, .busy(seconds: 7))
    server.status = 404
    same("no open player is said so", await problem { try await spotify.run(.play) }, .noDevice)
    (server.status, server.body) = (403, ["error": ["reason": "PREMIUM_REQUIRED"]])
    same("a free account is said so", await problem { try await spotify.run(.play) }, .premium)
    (server.status, server.expired, server.refuseRefresh) = (200, true, true)
    same("a sign-in that was taken back asks for a new one", await problem { _ = try await spotify.now() }, .signedOut)
    check("and forgets the old one", !spotify.isConnected && secrets.read("spotify.tokens") == nil)
}

private func lamp(_ title: String = "Lamp", translated: Bool = false) -> Song {
    Song(
        id: "9", source: "netease", title: title, artist: "Mira", album: "Night", durationSecs: 60, coverUrl: nil, translator: nil,
        translationLanguage: translated ? "en" : nil, translationKind: translated ? "human" : "none", synced: true, wordSynced: true,
        lines: [
            LyricLine(timeMs: 1000, original: "夜の灯", translation: translated ? "Night lamp" : nil, words: [LyricWord(timeMs: 1000, durationMs: 400, text: "夜の"), LyricWord(timeMs: 1400, durationMs: 600, text: "灯")]),
            LyricLine(timeMs: 3000, original: "風の声", translation: nil, words: [LyricWord(timeMs: 3000, durationMs: 900, text: "風の声")]),
            LyricLine(timeMs: 5000, original: "君を見た", translation: nil),
        ],
        sample: false
    )
}

/// The libraries, with a switch for the connection.
private final class PretendLibrary: @unchecked Sendable {
    var online = true
    var drop = 0
    var asked = 0
    var delays: [String: Int] = [:]
    var library: Library {
        Library(
            lyrics: { query in
                self.asked += 1
                if let wait = self.delays[query.title ?? ""] { try await Task.sleep(for: .milliseconds(wait)) }
                if self.drop > 0 { self.drop -= 1; throw Failure("dropped") }
                guard self.online else { throw Failure("offline") }
                return lamp(query.title ?? "Lamp")
            },
            sources: { _ in [] }, search: { _ in [] },
            align: { request in
                guard request.apiKey == "good" else { throw Failure("bad key") }
                return AlignReply(lines: ["A lamp at night.", nil, "I saw you."])
            }
        )
    }
}

@MainActor func runPlayer() async throws {
    let server = PretendSpotify(), libraries = PretendLibrary(), secrets = memorySecrets()
    let spotify = try await connected(server)
    var time = Date(timeIntervalSince1970: 1000)
    func player(_ store: SavedStore) -> Player {
        let player = Player(store: store, prefs: Prefs(defaults: store.defaults), spotify: spotify, library: libraries.library, secrets: secrets, clock: { time })
        player.retryDelay = .milliseconds(20)
        return player
    }
    func settle(_ player: Player) async {
        for _ in 0..<200 where player.loading { try? await Task.sleep(for: .milliseconds(5)) }
        try? await Task.sleep(for: .milliseconds(20))
    }

    let store = freshStore()
    let p = player(store)
    server.play("Lamp", at: 1.2)
    let wait = await p.poll()
    await settle(p)
    same("a song in Spotify loads its lyrics", [p.song?.title, p.song?.artist], ["Lamp", "Mira, Bo"])
    check("Spotify is read again within three seconds", wait <= 3 && wait > 0.5, "\(wait)")
    same("the line being sung is current", p.currentRow, 0)
    time += 2
    p.advance()
    same("lines move on without asking Spotify", p.currentRow, 1)
    p.changeOffset(1000)
    same("moving the lyrics later goes back a line", p.currentRow, 0)
    p.changeOffset(0)
    server.play("Lamp", at: 59.3)
    let last = await p.poll()
    check("it looks again right when a song ends", last < 1.3, "\(last)")

    libraries.drop = 1
    server.play("Dusk", at: 0)
    _ = await p.poll()
    await settle(p)
    same("a dropped request is tried again", p.song?.title, "Dusk")

    libraries.delays = ["Slow": 60]
    server.play("Slow")
    _ = await p.poll()
    server.play("Quick")
    _ = await p.poll()
    await settle(p)
    try await Task.sleep(for: .milliseconds(80))
    same("a slow answer for the last song does not replace this one", p.song?.title, "Quick")

    p.startEditing()
    p.type("Night lamp", line: 0)
    same("the next empty line is found", p.nextEmpty(), 1)
    server.play("Later")
    _ = await p.poll()
    check("an open editor keeps its song", p.song?.title == "Quick" && p.isElsewhere)
    p.type("Voice of wind", line: 1)
    p.finishEditing()
    await settle(p)
    same("closing it goes to the song that plays", p.song?.title, "Later")
    let quick = store.find(title: "Quick", artist: "Mira", trackId: "spotify:track:Quick")
    same("what was typed is saved", quick?.lines, ["Night lamp", "Voice of wind", nil])
    same("with its word times", quick?.words?[0]?.count, 2)

    server.play("Quick", at: 1)
    libraries.online = false
    _ = await p.poll()
    await settle(p)
    same("saved lyrics show without a connection", [p.song?.lines[0].translation, p.song?.translator], ["Night lamp", "Your translation"])
    libraries.online = true
    p.startEditing()
    p.type("Changed", line: 0)
    p.writeTyped()
    same("an edit is stored as it is made", store[p.song!.savedKey!]?.lines[0], "Changed")
    p.undoEdits()
    same("undo puts the song back", [p.song?.lines[0].translation, store[p.song!.savedKey!]?.lines[0]], ["Night lamp", "Night lamp"])
    p.finishEditing()

    p.changeSource("auto")
    await settle(p)
    same("library lyrics can be chosen over saved ones", p.song?.savedKey, nil)
    p.startEditing()
    p.type("Another", line: 0)
    p.finishEditing()
    same("editing those is saved beside the first", store.summaries.filter { $0.title == "Quick" }.count, 2)
    p.startEditing()
    let countBefore = store.summaries.count
    p.undoEdits()
    same("undoing nothing deletes nothing", store.summaries.count, countBefore)
    p.finishEditing()

    p.startEditing()
    var matched = await p.match("One\nTwo\nThree")
    same("a paste is matched on the phone", [matched, p.song?.lines.map(\.translation) == ["One", "Two", "Three"]], [true, true])
    secrets.write(Player.geminiKeyName, "bad")
    matched = await p.match("Uno\nDos\nTres")
    check("a failed Gemini request falls back to that", matched && p.song?.lines[1].translation == "Dos" && p.editNote?.hasPrefix("Gemini could not") == true)
    secrets.write(Player.geminiKeyName, "good")
    matched = await p.match("A lamp at night.\nThe voice of wind.\nI saw you.")
    same("Gemini's answer is completed from the paste", p.song?.lines.map(\.translation), ["A lamp at night.", "The voice of wind.", "I saw you."])
    matched = await p.match(" ")
    same("an empty paste is refused", p.editError, "Paste a translation first.")
    p.undoEdits()
    p.finishEditing()

    let item = store.summaries.first { $0.title == "Quick" }!
    p.open(item, play: true)
    check("a saved song opens at its start and plays", p.isLocal && p.playing && p.position == 0)
    time += 1.5
    p.advance()
    same("and moves through its lines", p.currentRow, 0)
    server.log = []
    p.seek(to: 5.2)
    same("seeking goes to the line there", p.currentRow, 2)
    p.togglePlay()
    check("none of this touches Spotify", server.log.isEmpty && !p.playing, "\(server.log)")
    _ = await p.poll()
    check("Spotify does not take the screen back", p.opened != nil && p.song?.title == "Quick")
    time += 500
    p.togglePlay()
    time += 100
    p.advance()
    check("it stops at the end", !p.playing && p.position == p.duration)
    p.togglePlay()
    check("and starts over", p.playing && p.position == 0)
    p.followSpotify()
    _ = await p.poll()
    await settle(p)
    check("going back loads the song in Spotify", p.opened == nil && p.live != nil && p.song != nil)

    p.togglePlay()
    try await Task.sleep(for: .milliseconds(1000))
    check("pausing pauses Spotify", server.log.contains { $0.hasPrefix("PUT /v1/me/player/pause") } && !p.playing)
    server.now = nil
    _ = await p.poll()
    check("lyrics stay when Spotify closes", p.song != nil && p.isLocal && !p.playing)

    libraries.online = false
    let hit = TrackHit(id: "9", source: "netease", title: "Gone", artist: "Mira", album: "")
    p.open(hit)
    await settle(p)
    check("a song that cannot be loaded says so", p.error == "Lyrics could not be loaded for this song." && !p.loading)
    libraries.online = true
    p.reload()
    await settle(p)
    check("reload tries again", p.error == nil && p.song != nil)
    p.watch(false)
}

func runEngine() async throws {
    struct Nothing: Encodable {}
    do {
        let _: [TrackHit] = try await Engine.request("unknown", Nothing())
        check("the lyric engine answers from Swift", false)
    } catch { check("the lyric engine answers from Swift", error is Failure, "\(error)") }
    let song = try await Engine.shared.lyrics(.init(source: "sample", id: "sample-lamp"))
    check("its lyrics decode", !song.lines.isEmpty && song.isTranslated, "\(song)")
}
