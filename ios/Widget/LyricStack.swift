import SwiftUI
import WidgetKit

/// The line being sung with the lines around it, for the widgets and the Live Activity.
///
/// The next line always stays in view, because it is the one that lights up on time. A translation takes up the room of
/// a line, so when there is not enough the text gets smaller, and the next line waits for its translation until it is sung.
struct LyricStack: View {
    let lines: [LiveLyrics.Line]
    /// The one being sung.
    let now: Int?
    let align: LyricAlign
    let font: LyricFont
    let ink: Color, idle: Color, accent: Color, muted: Color
    var size: CGFloat = 17
    var spacing: CGFloat = 8
    var most = 2

    private enum Fit { case full, brief, original, small, smallest }

    var body: some View {
        // The one being sung and the one after it.
        let least = min(lines.count, (now ?? 0) + 2)
        return ViewThatFits(in: .vertical) {
            // Drops the last lines until the rest has room.
            ForEach(Array(stride(from: lines.count, through: max(1, least), by: -1)), id: \.self) { stack($0, .full) }
            if least > 1 {
                stack(least, .brief)
                stack(least, .original)
                stack(least, .small)
                stack(least, .smallest)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: Alignment(horizontal: align.stack, vertical: .top))
    }

    private func stack(_ count: Int, _ fit: Fit) -> some View {
        VStack(alignment: align.stack, spacing: fit == .small || fit == .smallest ? min(6, spacing) : spacing) {
            ForEach(0..<min(count, lines.count), id: \.self) { pair(lines[$0], isNow: $0 == now, fit) }
        }
    }

    private func pair(_ line: LiveLyrics.Line, isNow: Bool, _ fit: Fit) -> some View {
        let isSmall = fit == .small || fit == .smallest
        let text: CGFloat = isNow ? (isSmall ? 15 : size) : (isSmall ? 13 : 15)
        let limit = fit == .full ? most : isNow ? 2 : 1
        let hasTranslation = isNow || fit == .full || fit == .brief
        return VStack(alignment: align.stack, spacing: 3) {
            Text(line.text)
                .font(font.font(text))
                .modifier(Lights(at: isNow ? nil : line.at, color: ink, idle: isNow ? ink : idle.opacity(0.8)))
                .lineLimit(limit)
                .minimumScaleFactor(0.75)
                .environment(\.layoutDirection, readingDirection(line.text))
            if hasTranslation, let translation = line.translation {
                Text(translation)
                    .font(font.font(isSmall ? 12 : 13))
                    .modifier(Lights(at: isNow ? nil : line.at, color: accent, idle: isNow ? accent : muted.opacity(0.8)))
                    .widgetAccentable(isNow)
                    .lineLimit(fit == .smallest ? 1 : limit)
                    .minimumScaleFactor(0.85)
                    .environment(\.layoutDirection, readingDirection(translation))
            }
        }
        .multilineTextAlignment(align.text)
        .frame(maxWidth: .infinity, alignment: align.frame)
        .accessibilityElement(children: .combine)
    }
}
