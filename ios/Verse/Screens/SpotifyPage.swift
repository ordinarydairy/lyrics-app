import AuthenticationServices
import SwiftUI

struct SpotifyPage: View {
    @Environment(AppModel.self) private var app
    @Environment(\.webAuthenticationSession) private var signInPage
    @State private var error: String?
    @State private var working = false
    @State private var copied = false

    var body: some View {
        @Bindable var spotify = app.spotify
        List {
            if spotify.isConnected {
                Section {
                    Label("Connected", systemImage: "checkmark").foregroundStyle(Color.leaf(app.scheme))
                    Button("Disconnect", role: .destructive) {
                        spotify.disconnect()
                        app.player.watch(false)
                    }
                } footer: { Text("Verse reads the song that is playing and can play, pause, skip and seek. It does this from this phone.") }
            } else {
                Section {
                    Button(working ? "Connecting" : "Connect Spotify") { connect() }
                        .disabled(working || !Spotify.isClientId(spotify.clientId))
                } footer: {
                    if let error { Text(error).foregroundStyle(.primary) } else {
                        Text("You sign in on Spotify's own page. You need a Premium account, and it has to be on the user list of the Spotify app below.")
                    }
                }
                Section {
                    TextField("Client ID", text: $spotify.clientId).font(.body.monospaced()).plainTyping()
                    if spotify.clientId != Spotify.ownClientId {
                        Button("Use Verse's Client ID") { spotify.clientId = Spotify.ownClientId }
                    }
                    Button {
                        Platform.copy(Spotify.redirect)
                        copied = true
                    } label: {
                        HStack {
                            Text(Spotify.redirect).font(.body.monospaced())
                            Spacer()
                            Text(copied ? "Copied" : "Copy")
                        }
                    }
                    Link("Open the Spotify dashboard", destination: URL(string: "https://developer.spotify.com/dashboard")!)
                } header: { Text("Spotify app") } footer: {
                    Text("To use a Spotify app of your own, create one in the dashboard with Web API, add the address above as its Redirect URI, and paste its Client ID here.")
                }
            }
        }
        .groupedList()
        .navigationTitle("Spotify")
        .smallTitle()
    }

    private func connect() {
        app.spotify.clientId = app.spotify.clientId.trimmed
        error = nil
        working = true
        Task {
            defer { working = false }
            do {
                let signIn = app.spotify.startSignIn()
                let callback = try await signInPage.authenticate(using: signIn.url, callbackURLScheme: Spotify.scheme)
                try await app.spotify.finishSignIn(signIn, callback: callback)
                app.player.watch(true)
            } catch let problem as ASWebAuthenticationSessionError where problem.code == .canceledLogin {
                // The listener closed the page.
            } catch let failure as Failure {
                error = failure.message
            } catch {
                self.error = "Spotify's sign-in page could not be opened."
            }
        }
    }
}
