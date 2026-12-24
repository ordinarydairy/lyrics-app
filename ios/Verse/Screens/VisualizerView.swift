import SwiftUI

struct VisualizerView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The room the player takes at the bottom.
    let base: CGFloat

    var body: some View {
        let player = app.player
        let shows = player.playing && !player.loading, moves = shows && !reduceMotion
        TimelineView(.animation(minimumInterval: 1 / 30, paused: !moves)) { _ in
            Bars(heights: reduceMotion ? SongSound.rest(at: 0) : app.listener.heights ?? app.sound?.heights(at: player.position) ?? SongSound.rest(at: player.position), level: shows ? 1 : 0, color: Color(app.theme.bar), base: base)
                .animation(reduceMotion ? nil : .easeOut(duration: 0.6), value: shows)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

private struct Bars: View, Animatable {
    let heights: [Double]
    /// Sinks to 0 when the song stops.
    var level: Double
    let color: Color
    let base: CGFloat

    var animatableData: Double {
        get { level }
        set { level = newValue }
    }

    var body: some View {
        Canvas { context, size in
            let gap = 4.0, inset = 16.0
            let width = max(4, (size.width - inset * 2 - gap * Double(heights.count - 1)) / Double(heights.count))
            let bottom = size.height - base, tallest = min(size.height * 0.4, 280)
            var hill = Path()
            var bars: [(Path, Double)] = []
            for (i, height) in heights.enumerated() {
                let shown = height * level
                let tall = max(10 * level, tallest * shown), x = inset + Double(i) * (width + gap)
                let peak = CGPoint(x: x + width / 2, y: bottom - tall)
                if i == 0 { hill.move(to: peak) } else { hill.addLine(to: peak) }
                bars.append((Path(roundedRect: CGRect(x: x, y: bottom - tall, width: width, height: tall), cornerRadius: min(7, width / 2)), shown))
            }
            hill.addLine(to: CGPoint(x: size.width - inset - width / 2, y: bottom))
            hill.addLine(to: CGPoint(x: inset + width / 2, y: bottom))
            hill.closeSubpath()
            context.fill(hill, with: .color(color.opacity(0.22)))
            for (bar, shown) in bars { context.fill(bar, with: .color(color.opacity(0.38 + shown * 0.16))) }
        }
        // Fades toward the top, where most of the lyrics are.
        .mask {
            GeometryReader { frame in
                let height = frame.size.height, bottom = height - base, tallest = min(height * 0.4, 280)
                LinearGradient(stops: [
                    .init(color: .black.opacity(0.12), location: max(0, (bottom - tallest) / height)),
                    .init(color: .black.opacity(0.48), location: max(0, (bottom - tallest * 0.58) / height)),
                    .init(color: .black.opacity(0.72), location: max(0, bottom / height)),
                ], startPoint: .top, endPoint: .bottom)
            }
        }
    }
}
