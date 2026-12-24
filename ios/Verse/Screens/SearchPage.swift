import SwiftUI

/// Finds a song in the lyric libraries, for reading without Spotify.
struct SearchPage: View {
    @Environment(AppModel.self) private var app
    @State private var query = ""
    @State private var hits: [TrackHit] = []
    @State private var note = "Search by title, artist, or both."
    @State private var searching = false

    var body: some View {
        List {
            Section {
                ForEach(hits.indices, id: \.self) { i in row(hits[i]) }
            } footer: { if hits.isEmpty { Text(searching ? "Searching" : note) } }
        }
        .groupedList()
        .searchable(text: $query, prompt: "Title or artist")
        .navigationTitle("Find a song")
        .smallTitle()
        .task(id: query) { await search() }
    }

    private func row(_ hit: TrackHit) -> some View {
        Button {
            app.sheet = nil
            app.player.open(hit)
        } label: {
            HStack(spacing: 12) {
                RemoteCover(address: hit.coverUrl, size: 44)
                VStack(alignment: .leading, spacing: 2) {
                    Text(hit.title).foregroundStyle(.primary).lineLimit(1)
                    Text([hit.artist, hit.album].filter { !$0.isEmpty }.joined(separator: ", ")).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func search() async {
        guard let wanted = query.filled?.trimmed else {
            (hits, searching, note) = ([], false, "Search by title, artist, or both.")
            return
        }
        // Waits for the typing to stop.
        try? await Task.sleep(for: .milliseconds(350))
        guard !Task.isCancelled else { return }
        searching = true
        do {
            let found = try await app.player.library.search(wanted)
            guard !Task.isCancelled else { return }
            hits = found
            note = "No songs were found for “\(wanted)”."
        } catch {
            guard !Task.isCancelled else { return }
            hits = []
            note = error.localizedDescription
        }
        searching = false
    }
}
