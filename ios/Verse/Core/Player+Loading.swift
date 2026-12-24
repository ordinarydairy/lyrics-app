import Foundation

extension Player {
    /// Looks up the lyrics for the song in Spotify.
    func load(_ next: NowPlaying, fresh: Bool = false) {
        guard !next.title.isEmpty else { return }
        loadedTrack = next.key
        source = prefs.source(for: next.trackId)
        loadCount += 1
        let turn = loadCount
        loading = true
        error = nil
        Task { await load(next, turn: turn, fresh: fresh) }
    }

    private func load(_ next: NowPlaying, turn: Int, fresh: Bool) async {
        let query = LyricsQuery(
            source: source == "auto" ? nil : source, title: next.title, artist: next.artist, album: next.album,
            duration: next.durationSecs, lang: prefs.language
        )
        let saved = store.find(title: next.title, artist: next.artist, trackId: next.trackId)
        if let saved, saved.hasTiming, let own = saved.song(now: .init(next)) {
            if Lyrics.savedFits(saved.title, saved.artist, next) { store.remember(track: next.trackId, for: saved) }
            show(Lyrics.forLanguage(own, prefs.language))
            loading = false
            if fresh || !own.wordSynced { await addWordTimes(own, next, query, turn) }
            return
        }
        var fetched = await fetch(query, saved, next)
        if fetched == nil {
            // Libraries drop a request now and then. Try once more before saying so.
            try? await Task.sleep(for: retryDelay)
            guard turn == loadCount else { return }
            fetched = await fetch(query, saved, next)
        }
        guard turn == loadCount else { return }
        loading = false
        guard let fetched else {
            if song?.title != next.title || song?.artist != next.artist { song = nil }
            error = source == "auto"
                ? "Lyrics could not be loaded for the song in Spotify."
                : "Lyrics could not be loaded from \(Names.source(source))."
            return
        }
        showFetched(fetched, saved, next)
    }

    private func fetch(_ query: LyricsQuery, _ saved: SavedSong?, _ next: NowPlaying) async -> Song? {
        if saved?.source == "upload", let own = saved?.song(now: .init(next)) { return own }
        if let found = try? await library.lyrics(query) { return found }
        guard let saved, let source = saved.source, let id = saved.id else { return nil }
        let found: Song?
        if source != "upload", let song = try? await library.lyrics(.init(source: source, id: id)) {
            found = song
        } else {
            found = saved.trackId == next.trackId || Lyrics.savedFits(saved.title, saved.artist, next) ? saved.song(now: .init(next)) : nil
        }
        return found.flatMap { Lyrics.songFits($0, next) ? $0 : nil }
    }

    private func showFetched(_ fetched: Song, _ saved: SavedSong?, _ next: NowPlaying) {
        var shown = Lyrics.forLanguage(Lyrics.applying(saved, to: fetched), prefs.language)
        shown.title = next.title
        shown.artist = next.artist.filled ?? shown.artist
        shown.coverUrl = next.coverUrl ?? shown.coverUrl
        shown.durationSecs = shown.durationSecs ?? next.durationSecs
        shown.album = shown.album.filled ?? next.album
        if let saved, Lyrics.savedFits(saved.title, saved.artist, next) {
            store.remember(track: next.trackId, for: saved)
            if let key = shown.savedKey {
                var timed = fetched
                (timed.durationSecs, timed.album, timed.coverUrl) = (shown.durationSecs, shown.album, shown.coverUrl)
                store.rememberTiming(key, from: timed)
            }
        }
        show(shown)
    }

    /// Looks for word times that fit saved lines. The saved lyrics are on screen already and keep their line times.
    private func addWordTimes(_ own: Song, _ next: NowPlaying, _ query: LyricsQuery, _ turn: Int) async {
        guard let key = own.savedKey, var fetched = try? await library.lyrics(query) else { return }
        let fits = Lyrics.savedFits(own.title, own.artist, next)
        fetched.durationSecs = fits ? next.durationSecs : nil
        fetched.album = fits ? next.album : ""
        fetched.coverUrl = fits ? next.coverUrl : nil
        store.rememberTiming(key, from: fetched)
        guard turn == loadCount, !editing, let saved = store[key]?.named(by: key), saved.words != nil,
              let timed = saved.song(now: .init(next)) else { return }
        song = Lyrics.forLanguage(timed, prefs.language)
    }

    private func show(_ next: Song) {
        closeEditor()
        song = next
    }

    /// Drops what is loading, reads Spotify again and looks the lyrics up from the start.
    func reload() {
        if case .found(let hit)? = opened { return open(hit) }
        if case .saved(let item)? = opened { return open(item) }
        loadCount += 1
        let turn = loadCount
        error = nil
        loading = true
        Task {
            let next = (try? await spotify.now()) ?? now
            guard turn == loadCount else { return }
            guard let next else { loading = false; return }
            loadedTrack = next.key
            take(next)
            load(next, fresh: true)
        }
    }

    // MARK: Choosing what to show

    func changeLanguage(_ language: String) {
        prefs.language = language
        if case .found(let hit)? = opened { open(hit) } else if let live { load(live) }
    }

    func changeSource(_ next: String) {
        guard let live else { return }
        if song?.savedKey != nil {
            store.chooseLibrary(live.trackId)
        } else if !store.usesLibrary(live.trackId) {
            store.clearChoice(live.trackId)
        }
        prefs.setSource(next, for: live.trackId)
        load(live)
    }

    /// Shows a saved translation for the song in Spotify, or on its own when there is none.
    func use(_ item: SavedSummary) {
        guard let live else { return open(item) }
        store.choose(item.key, for: live.trackId)
        showTranslation = true
        load(live)
    }

    // MARK: Songs without Spotify

    /// Opens a saved song. Nothing here needs Spotify or a connection.
    func open(_ item: SavedSummary, play: Bool = false) {
        loadCount += 1
        let turn = loadCount
        error = nil
        loading = false
        let inLibrary = !["upload", "sample"].contains(item.source)
        func readable() -> Song? {
            guard let saved = store[item.key], (saved.originals ?? []).contains(where: { !$0.isEmpty }) else { return nil }
            return saved.named(by: item.key).song()
        }
        func lookUp() async {
            guard let found = try? await library.lyrics(.init(source: item.source, id: item.id)) else { return }
            store.rememberTiming(item.key, from: found)
        }
        func start(_ shown: Song) {
            opened = .saved(item)
            showTranslation = true
            show(shown)
            move(to: 0, playing: play && shown.synced)
        }
        if let shown = readable() {
            start(shown)
            // Older saves have no word times. Pick them up now if the library can be reached.
            guard !shown.wordSynced, inLibrary else { return }
            Task {
                await lookUp()
                if turn == loadCount, !editing, opened == .saved(item), let timed = readable() { song = timed }
            }
            return
        }
        // Saves from early versions hold only the translation.
        loading = inLibrary
        Task {
            if inLibrary { await lookUp() }
            guard turn == loadCount else { return }
            loading = false
            if let shown = readable() { return start(shown) }
            error = "This song was saved without its original lyrics, and they could not be loaded. Try again when you are online."
        }
    }

    /// Opens a song from the search.
    func open(_ hit: TrackHit) {
        loadCount += 1
        let turn = loadCount
        opened = .found(hit)
        error = nil
        loading = true
        closeEditor()
        if song?.source != hit.source || song?.id != hit.id { song = nil }
        move(to: 0, playing: false)
        let query = LyricsQuery(
            source: hit.source, id: hit.id, title: hit.title, artist: hit.artist, album: hit.album,
            duration: hit.durationSecs, lang: prefs.language
        )
        Task {
            var found = try? await library.lyrics(query)
            if found == nil {
                try? await Task.sleep(for: retryDelay)
                guard turn == loadCount else { return }
                found = try? await library.lyrics(query)
            }
            guard turn == loadCount else { return }
            loading = false
            guard var found else {
                error = "Lyrics could not be loaded for this song."
                return
            }
            found.title = found.title.filled ?? hit.title
            found.artist = found.artist.filled ?? hit.artist
            found.coverUrl = found.coverUrl ?? hit.coverUrl
            found.durationSecs = found.durationSecs ?? hit.durationSecs
            let saved = store.find(title: found.title, artist: found.artist, trackId: nil)
            show(Lyrics.forLanguage(Lyrics.applying(saved, to: found), prefs.language))
        }
    }

    /// Goes back to the song in Spotify, or to the start screen when nothing plays.
    func followSpotify() {
        loadCount += 1
        opened = nil
        closeEditor()
        song = nil
        error = nil
        loading = false
        loadedTrack = ""
        if let now { move(to: now.positionSecs, playing: false) } else { move(to: 0, playing: false) }
        if spotify.isConnected { watch(true) }
    }

    func delete(_ keys: [String]) {
        store.delete(keys)
        if case .saved(let item)? = opened {
            if keys.contains(item.key) { followSpotify() }
        } else if let key = song?.savedKey, keys.contains(key) {
            if let live { load(live) } else { song?.savedKey = nil }
        }
    }

    /// Shows changes that were made to a saved song somewhere else in the app.
    func savedChanged(_ key: String) {
        guard !editing, song?.savedKey == key, var saved = store[key]?.named(by: key).song(now: live.map { .init($0) }) else { return }
        if live != nil { saved = Lyrics.forLanguage(saved, prefs.language) }
        song = saved
    }
}
