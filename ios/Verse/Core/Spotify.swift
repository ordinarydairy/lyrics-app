import CryptoKit
import Foundation
import Observation

/// Reads and controls the song in Spotify over its Web API. The listener signs in on Spotify's own page, and the
/// app only keeps the tokens it gets back.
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
            case .signedOut: "Spotify signed Verse out. Connect it again in Settings."
            case .noDevice: "Open Spotify and start a song, then try again."
            case .premium: "Spotify only lets Premium accounts be controlled from other apps."
            case .notAllowed: "This Spotify account is not on the user list of your Spotify app. Add it in the Spotify dashboard."
            case .busy: "Spotify asked for a short break. Verse will try again soon."
            case .failed: "Spotify could not be reached. Check the connection and try again."
            }
        }
    }

    enum Command: Equatable { case play, pause, next, previous, seek(Double) }

    typealias Transport = @Sendable (URLRequest) async throws -> (Data, HTTPURLResponse)

    static let scheme = "verse-lyrics"
    static let redirect = "verse-lyrics://callback"
    /// The Spotify app Verse is registered as. This is public by design: signing in with PKCE needs no secret.
    static let ownClientId = "d9dd0ac3215d427598b8f63b025b6b7d"
    private static let scopes = "user-read-playback-state user-modify-playback-state"
    private static let tokenName = "spotify.tokens"
    private static let clientName = "verse.spotifyClientId"

    var clientId: String { didSet { defaults.set(clientId, forKey: Self.clientName) } }
    private(set) var isConnected = false

    @ObservationIgnored private var tokens: Tokens?
    @ObservationIgnored private var renewing: Task<String, Error>?
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let secrets: Secrets
    @ObservationIgnored private let send: Transport

    private struct Tokens: Codable {
        var access: String
        var refresh: String
        var expires: Date
    }

    init(defaults: UserDefaults = .standard, secrets: Secrets = .keychain, transport: @escaping Transport = Spotify.network) {
        self.defaults = defaults
        self.secrets = secrets
        send = transport
        let used = defaults.string(forKey: Self.clientName)
        clientId = used ?? Self.ownClientId
        // iOS keeps the keychain when an app is deleted. A sign-in from before that may belong to another Client ID.
        if used != nil, let saved = secrets.read(Self.tokenName) {
            tokens = try? JSONDecoder().decode(Tokens.self, from: Data(saved.utf8))
        }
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

    struct SignIn {
        let url: URL
        fileprivate let verifier: String
        fileprivate let state: String
    }

    static func isClientId(_ text: String) -> Bool { text.trimmed.matches(Pattern("^[0-9a-fA-F]{32}$")) }

    func startSignIn() -> SignIn {
        let verifier = Self.random(), state = Self.random()
        var url = URLComponents(string: "https://accounts.spotify.com/authorize")!
        url.queryItems = [
            .init(name: "client_id", value: clientId),
            .init(name: "response_type", value: "code"),
            .init(name: "redirect_uri", value: Self.redirect),
            .init(name: "scope", value: Self.scopes),
            .init(name: "code_challenge_method", value: "S256"),
            .init(name: "code_challenge", value: Self.challenge(verifier)),
            .init(name: "state", value: state),
        ]
        return SignIn(url: url.url!, verifier: verifier, state: state)
    }

    func finishSignIn(_ signIn: SignIn, callback: URL) async throws {
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        guard value("state") == signIn.state, let code = value("code") else {
            throw Failure(value("error") == "access_denied" ? "Spotify was not connected." : "Spotify did not finish signing in. Try again.")
        }
        do {
            _ = try await token([
                "grant_type": "authorization_code", "code": code, "redirect_uri": Self.redirect, "code_verifier": signIn.verifier,
            ])
            defaults.set(clientId, forKey: Self.clientName)
        } catch {
            throw Failure("Spotify did not finish signing in. Check the Client ID and try again.")
        }
    }

    func disconnect() {
        renewing?.cancel()
        renewing = nil
        tokens = nil
        secrets.write(Self.tokenName, nil)
        isConnected = false
    }

    nonisolated static func challenge(_ verifier: String) -> String {
        base64(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    private static func random() -> String { base64(Data((0..<48).map { _ in UInt8.random(in: .min ... .max) })) }

    private nonisolated static func base64(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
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
        request.httpBody = Data(fields.merging(["client_id": clientId]) { a, _ in a }.sorted { $0.key < $1.key }
            .map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")" }.joined(separator: "&").utf8)
        let (data, response) = try await ask(request)
        if [400, 401].contains(response.statusCode) { throw Problem.signedOut }
        guard response.statusCode == 200, let reply = try? JSONDecoder().decode(TokenReply.self, from: data),
              let refresh = reply.refresh_token ?? tokens?.refresh else { throw Problem.failed }
        try Task.checkCancellation()
        let next = Tokens(access: reply.access_token, refresh: refresh, expires: .now + reply.expires_in)
        tokens = next
        secrets.write(Self.tokenName, String(decoding: (try? JSONEncoder().encode(next)) ?? Data(), as: UTF8.self))
        isConnected = true
        return next.access
    }

    /// Spotify swaps the refresh token each time it is used, so two requests must never renew at once.
    private func access(renew: Bool = false) async throws -> String {
        guard let tokens else { throw Problem.signedOut }
        if !renew, tokens.expires > .now + 60 { return tokens.access }
        if let renewing { return try await renewing.value }
        let task = Task { try await token(["grant_type": "refresh_token", "refresh_token": tokens.refresh]) }
        renewing = task
        defer { renewing = nil }
        do {
            return try await task.value
        } catch Problem.signedOut {
            disconnect()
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
        let pictures = (item.album?.images ?? []).sorted { ($0.width ?? 0) < ($1.width ?? 0) }
        return NowPlaying(
            trackId: item.uri,
            title: item.name,
            artist: (item.artists ?? []).map(\.name).joined(separator: ", "),
            album: item.album?.name ?? "",
            durationSecs: item.duration_ms.map { $0 / 1000 },
            coverUrl: (pictures.first { ($0.width ?? 0) >= 300 } ?? pictures.last)?.url,
            playing: state.is_playing,
            positionSecs: (state.progress_ms ?? 0) / 1000 + late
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
                disconnect()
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
