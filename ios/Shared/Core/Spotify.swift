import Foundation
import Observation

/// Reads and controls the song in Spotify over its Web API. The listener logs in with Spotify, and the app
/// only keeps the tokens it gets back.
@MainActor @Observable
final class Spotify {
    enum Problem: Error, Equatable {
        /// The sign-in is gone or was refused, so the listener has to connect again.
        case signedOut
        /// Nothing is open that can play.
        case noDevice
        case premium
        /// This account is not on the list of the Spotify app whose Client ID is used.
        case notAllowed
        case busy(seconds: Double)
        case failed

        var message: String {
            switch self {
            case .signedOut: "Spotify logged Verse out. Log in again in Settings."
            case .noDevice: "Open Spotify and start a song, then try again."
            case .premium: "Spotify only lets Premium accounts be controlled from other apps."
            case .notAllowed: "This Spotify account has not been invited to Verse yet."
            case .busy: "Spotify asked for a short break. Verse will try again soon."
            case .failed: "Spotify could not be reached. Check the connection and try again."
            }
        }
    }

    enum Command: Equatable { case play, pause, next, previous, seek(Double) }

    typealias Transport = @Sendable (URLRequest) async throws -> (Data, HTTPURLResponse)

    static let scheme = "verse-lyrics"
    static let redirect = "verse-lyrics://callback"
    /// The Spotify app Verse is registered as. This is public by design: the login needs no secret.
    static let clientId = "d9dd0ac3215d427598b8f63b025b6b7d"
    private static let tokenName = "spotify.tokens"
    private static let connectedName = "verse.spotifyConnected"

    private(set) var isConnected = false

    @ObservationIgnored private var tokens: Session?
    @ObservationIgnored private var renewing: Task<String, Error>?
    /// A widget uses the login of the app and never ends it.
    @ObservationIgnored private let isGuest: Bool
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let secrets: Secrets
    @ObservationIgnored private let send: Transport

    struct Session: Codable, Equatable {
        var access: String
        var refresh: String
        var expires: Date
    }

    @ObservationIgnored var renewalWait: Duration = .milliseconds(500)

    init(defaults: UserDefaults = Container.defaults, secrets: Secrets = .keychain, isGuest: Bool = false, transport: @escaping Transport = Spotify.network) {
        self.isGuest = isGuest
        self.defaults = defaults
        self.secrets = secrets
        send = transport
        // iOS keeps the keychain when an app is deleted. After a new install, the listener starts logged out.
        if defaults.bool(forKey: Self.connectedName) { tokens = kept }
        isConnected = tokens != nil
    }

    nonisolated static let network: Transport = { request in
        var request = request
        request.timeoutInterval = 10
        request.cachePolicy = .reloadIgnoringLocalCacheData
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw Problem.failed }
        return (data, http)
    }

    // MARK: Signing in

    /// Keeps the sign-in that Spotify's login gave.
    func connect(_ session: Session) {
        keep(session)
        defaults.set(true, forKey: Self.connectedName)
    }

    /// Stores the login again. Logins from before Verse had widgets are kept where only the app can read them.
    func share() {
        if let tokens { keep(tokens) }
    }

    /// The listener has logged in, but this part of the app cannot read the login.
    var isLockedOut: Bool { !isConnected && defaults.bool(forKey: Self.connectedName) }

    private var kept: Session? {
        secrets.read(Self.tokenName).flatMap { try? JSONDecoder().decode(Session.self, from: Data($0.utf8)) }
    }

    private func keep(_ session: Session) {
        tokens = session
        secrets.write(Self.tokenName, String(decoding: (try? JSONEncoder().encode(session)) ?? Data(), as: UTF8.self))
        isConnected = true
    }

    func disconnect() {
        renewing?.cancel()
        renewing = nil
        tokens = nil
        secrets.write(Self.tokenName, nil)
        defaults.removeObject(forKey: Self.connectedName)
        isConnected = false
    }

    private struct TokenReply: Decodable {
        var access_token: String
        var refresh_token: String?
        var expires_in: Double
    }

    private func token(_ fields: [String: String]) async throws -> String {
        var request = URLRequest(url: URL(string: "https://accounts.spotify.com/api/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let allowed = CharacterSet.alphanumerics.union(.init(charactersIn: "-._~"))
        request.httpBody = Data(fields.merging(["client_id": Self.clientId]) { a, _ in a }.sorted { $0.key < $1.key }
            .map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")" }.joined(separator: "&").utf8)
        let (data, response) = try await ask(request)
        if [400, 401].contains(response.statusCode) { throw Problem.signedOut }
        guard response.statusCode == 200, let reply = try? JSONDecoder().decode(TokenReply.self, from: data),
              let refresh = reply.refresh_token ?? tokens?.refresh else { throw Problem.failed }
        try Task.checkCancellation()
        keep(Session(access: reply.access_token, refresh: refresh, expires: .now + reply.expires_in))
        return reply.access_token
    }

    /// Spotify swaps the refresh token each time it is used, so two requests must never renew at once.
    private func access(renew: Bool = false) async throws -> String {
        guard var tokens else { throw Problem.signedOut }
        // The app and its widgets share one login. The other one may have renewed it.
        if renew || tokens.expires <= .now + 60, let kept, kept.access != tokens.access, kept.expires > tokens.expires {
            self.tokens = kept
            tokens = kept
            if kept.expires > .now + 60 { return kept.access }
        }
        if !renew, tokens.expires > .now + 60 { return tokens.access }
        if let renewing { return try await renewing.value }
        let task = Task { try await token(["grant_type": "refresh_token", "refresh_token": tokens.refresh]) }
        renewing = task
        defer { renewing = nil }
        do {
            return try await task.value
        } catch Problem.signedOut {
            // When both renew at the same moment, Spotify only answers the first. Its new login is on its way.
            for _ in 0..<4 {
                if let kept, kept.refresh != tokens.refresh {
                    self.tokens = kept
                    return kept.access
                }
                try await Task.sleep(for: renewalWait)
            }
            if !isGuest { disconnect() }
            throw Problem.signedOut
        }
    }

    // MARK: The player

    private struct State: Decodable {
        struct Item: Decodable {
            struct Named: Decodable { var name: String }
            struct Picture: Decodable { var url: String; var width: Int? }
            struct Album: Decodable { var name: String; var images: [Picture]? }
            var uri: String
            var name: String
            var artists: [Named]?
            var album: Album?
            var duration_ms: Double?
        }
        var is_playing: Bool
        var progress_ms: Double?
        var item: Item?
        var currently_playing_type: String?
    }

    /// The song in Spotify, or nil when there is none.
    func now() async throws -> NowPlaying? {
        let asked = Date.now
        let (data, response) = try await call("GET", "/v1/me/player")
        if response.statusCode == 204 || data.isEmpty { return nil }
        guard let state = try? JSONDecoder().decode(State.self, from: data) else { throw Problem.failed }
        guard let item = state.item, state.currently_playing_type != "episode" else { return nil }
        // The answer was true about half the round trip ago.
        let late = state.is_playing ? Date.now.timeIntervalSince(asked) / 2 : 0
        return song(item, playing: state.is_playing, at: (state.progress_ms ?? 0) / 1000 + late)
    }

    private struct Queue: Decodable { var queue: [Maybe]
        /// Podcasts have another shape, and must not hide the songs around them.
        struct Maybe: Decodable {
            var item: State.Item?
            init(from decoder: Decoder) throws { item = try? State.Item(from: decoder) }
        }
    }

    /// The songs that play next.
    func queue() async throws -> [NowPlaying] {
        let (data, _) = try await call("GET", "/v1/me/player/queue")
        guard let found = try? JSONDecoder().decode(Queue.self, from: data) else { throw Problem.failed }
        // Stops at the first thing that is not a song, because what follows it would come too early.
        return found.queue.prefix { $0.item?.uri.hasPrefix("spotify:track:") == true && $0.item?.duration_ms != nil }
            .compactMap { $0.item.map { song($0, playing: true, at: 0) } }
    }

    private func song(_ item: State.Item, playing: Bool, at secs: Double) -> NowPlaying {
        let pictures = (item.album?.images ?? []).sorted { ($0.width ?? 0) < ($1.width ?? 0) }
        return NowPlaying(
            trackId: item.uri,
            title: item.name,
            artist: (item.artists ?? []).map(\.name).joined(separator: ", "),
            album: item.album?.name ?? "",
            durationSecs: item.duration_ms.map { $0 / 1000 },
            coverUrl: (pictures.first { ($0.width ?? 0) >= 300 } ?? pictures.last)?.url,
            playing: playing,
            positionSecs: secs
        )
    }

    func run(_ command: Command) async throws {
        switch command {
        case .play: _ = try await call("PUT", "/v1/me/player/play")
        case .pause: _ = try await call("PUT", "/v1/me/player/pause")
        case .next: _ = try await call("POST", "/v1/me/player/next")
        case .previous: _ = try await call("POST", "/v1/me/player/previous")
        case .seek(let secs): _ = try await call("PUT", "/v1/me/player/seek?position_ms=\(Int(max(0, secs) * 1000))")
        }
    }

    private struct ErrorReply: Decodable {
        struct Details: Decodable { var message: String?; var reason: String? }
        var error: Details
    }

    private func call(_ method: String, _ path: String) async throws -> (Data, HTTPURLResponse) {
        var renewed = false
        while true {
            var request = URLRequest(url: URL(string: "https://api.spotify.com" + path)!)
            request.httpMethod = method
            request.setValue("Bearer \(try await access(renew: renewed))", forHTTPHeaderField: "Authorization")
            if method != "GET" { request.httpBody = Data() }
            let (data, response) = try await ask(request)
            switch response.statusCode {
            case 200..<300: return (data, response)
            case 401 where !renewed: renewed = true
            case 401:
                if !isGuest { disconnect() }
                throw Problem.signedOut
            case 404: throw Problem.noDevice
            case 429: throw Problem.busy(seconds: Double(response.value(forHTTPHeaderField: "Retry-After") ?? "") ?? 5)
            case 403:
                let details = (try? JSONDecoder().decode(ErrorReply.self, from: data))?.error
                if details?.reason == "PREMIUM_REQUIRED" { throw Problem.premium }
                // Reading is refused when the account is not on the app's user list.
                throw method == "GET" ? Problem.notAllowed : Problem.failed
            default: throw Problem.failed
            }
        }
    }

    private func ask(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        do {
            return try await send(request)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw Problem.failed
        }
    }
}
