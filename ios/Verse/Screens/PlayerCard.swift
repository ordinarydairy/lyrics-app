import SwiftUI

struct IconButton: View {
    let label: String
    let icon: String
    let action: () -> Void

    init(_ label: String, _ icon: String, action: @escaping () -> Void) { (self.label, self.icon, self.action) = (label, icon, action) }

    var body: some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 18, weight: .medium))
                .frame(width: 46, height: 46)
                .contentShape(Rectangle())
                .contentTransition(.identity)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

struct PillStyle: ButtonStyle {
    let theme: Theme
    var isMain = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.medium))
            .lineLimit(1)
            .padding(.horizontal, 20)
            .frame(minHeight: 46)
            .foregroundStyle(Color(isMain ? theme.onAction : theme.cardInk))
            .background(Color(isMain ? theme.action : theme.card), in: Capsule())
            .opacity(!isEnabled ? 0.45 : configuration.isPressed ? 0.7 : 1)
    }
}

struct CoverImage: View {
    let image: CGImage?
    let size: CGFloat
    let color: Color

    var body: some View {
        ZStack {
            color.opacity(0.12)
            if let image { Image(decorative: image, scale: 1).resizable().scaledToFill() } else {
                Image(systemName: "music.note").foregroundStyle(color.opacity(0.5))
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size / 4, style: .continuous))
        .accessibilityHidden(true)
    }
}

/// A cover from an address, for lists.
struct RemoteCover: View {
    let address: String?
    let size: CGFloat
    @State private var image: CGImage?

    var body: some View {
        CoverImage(image: image, size: size, color: .primary).task(id: address) { image = await Covers.shared.image(address) }
    }
}

/// The song in Spotify and its controls.
struct PlayerCard: View {
    @Environment(AppModel.self) private var app
    @State private var dragged: Double?

    private var player: Player { app.player }
    private var theme: Theme { app.theme }

    var body: some View {
        VStack(spacing: 8) {
            if let error = player.playbackError {
                Text(error)
                    .font(.footnote)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 9)
                    .foregroundStyle(Color(theme.cardInk))
                    .background(Color(theme.card), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            card
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
        .frame(maxWidth: 560)
        .frame(maxWidth: .infinity)
    }

    private var card: some View {
        VStack(spacing: 4) {
            HStack(spacing: 12) {
                CoverImage(image: app.cover, size: 56, color: Color(theme.cardInk))
                VStack(alignment: .leading, spacing: 2) {
                    Text(player.live?.title ?? "").font(.headline).lineLimit(1)
                    Text(player.live?.artist ?? "").font(.subheadline).foregroundStyle(Color(theme.cardMuted)).lineLimit(1)
                }
                .accessibilityElement(children: .combine)
                Spacer(minLength: 0)
            }
            let at = dragged ?? min(player.shownPosition, player.duration)
            Slider(value: Binding { at } set: { dragged = $0 }, in: 0...max(1, player.duration)) { isDragging in
                guard !isDragging, let to = dragged else { return }
                player.seek(to: to)
                dragged = nil
            }
            .tint(Color(theme.action))
            .frame(minHeight: 36)
            .accessibilityLabel("Playback position")
            .accessibilityValue(Self.time(at))
            HStack {
                Text(Self.time(at))
                Spacer()
                Text("-" + Self.time(max(0, player.duration - at)))
            }
            .font(LyricFont.mono.font(12.5))
            .foregroundStyle(Color(theme.cardMuted))
            .accessibilityHidden(true)
            HStack(spacing: 28) {
                IconButton("Previous song", "backward.fill") { player.skip(false) }
                Button { player.togglePlay() } label: {
                    Image(systemName: player.playing ? "pause.fill" : "play.fill")
                        .font(.system(size: 20))
                        .frame(width: 54, height: 54)
                        .foregroundStyle(Color(theme.onAction))
                        .background(Color(theme.action), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(player.playing ? "Pause" : "Play")
                IconButton("Next song", "forward.fill") { player.skip(true) }
            }
        }
        .padding(14)
        .foregroundStyle(Color(theme.cardInk))
        .background(Color(theme.card), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .shadow(color: .black.opacity(0.12), radius: 14, y: 10)
    }

    static func time(_ secs: Double) -> String {
        let secs = Int(max(0, secs))
        return "\(secs / 60):" + String(format: "%02d", secs % 60)
    }
}
