import SwiftUI
#if canImport(SpotifyiOS)
import SpotifyiOS
import UIKit
#endif

/// Signs in with Spotify's own kit. It opens the Spotify app when that is installed, and Spotify's login page when not.
@MainActor
final class SpotifySignIn: NSObject {
    private let done: (Result<Spotify.Session, Failure>) -> Void

    init(done: @escaping (Result<Spotify.Session, Failure>) -> Void) { self.done = done }

    #if canImport(SpotifyiOS)
    private lazy var manager = SPTSessionManager(
        configuration: SPTConfiguration(clientID: Spotify.clientId, redirectURL: URL(string: Spotify.redirect)!), delegate: self
    )

    func start() {
        manager.initiateSession(with: [.userReadPlaybackState, .userReadCurrentlyPlaying, .userModifyPlaybackState], options: .default, campaign: nil)
    }

    /// Takes the answer when the Spotify app sends the listener back.
    func open(_ url: URL) -> Bool {
        url.scheme == Spotify.scheme && manager.application(UIApplication.shared, open: url, options: [:])
    }
    #else
    func start() { done(.failure(Failure("Spotify's sign-in is only in the iPhone app."))) }
    func open(_ url: URL) -> Bool { false }
    #endif
}

#if canImport(SpotifyiOS)
extension SpotifySignIn: SPTSessionManagerDelegate {
    nonisolated func sessionManager(manager: SPTSessionManager, didInitiate session: SPTSession) {
        let found = Spotify.Session(access: session.accessToken, refresh: session.refreshToken, expires: session.expirationDate)
        Task { @MainActor in done(.success(found)) }
    }

    nonisolated func sessionManager(manager: SPTSessionManager, didFailWith error: Error) {
        Task { @MainActor in done(.failure(Failure("Spotify did not log you in. Try again."))) }
    }
}
#endif
