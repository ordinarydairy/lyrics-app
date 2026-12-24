import SwiftUI
import WidgetKit

/// The line being sung with the lines around it, for the widgets and the Live Activity.
///
/// The next line always stays in view, because it is the one that lights up on time. A translation takes up the room of
/// a line, so when there is not enough the text gets smaller, and the next line waits for its translation until it is sung.
/// Words light up one by one when their times are known.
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
    /// When this is shown. Words from before it are drawn as sung.
    var date = Date.now

    private enum Fit { case full, brief, original, small, smallest, tiny, nowOnly, plain }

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
            // Text that is made of words can not be cut off, so very long lines get smaller still. Then the
            // next line waits for its words until it is sung, and at last both do without.
            if lines.contains(where: { $0.words != nil }) {
                stack(least, .tiny)
                stack(least, .nowOnly)
                stack(least, .plain)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: Alignment(horizontal: align.stack, vertical: .top))
    }

    private func stack(_ count: Int, _ fit: Fit) -> some View {
        VStack(alignment: align.stack, spacing: fit == .tiny || fit == .nowOnly ? 4 : Self.isSmall(fit) ? min(6, spacing) : spacing) {
            ForEach(0..<min(count, lines.count), id: \.self) { pair(lines[$0], isNow: $0 == now, fit) }
        }
    }

    private static func isSmall(_ fit: Fit) -> Bool { fit == .small || fit == .smallest || fit == .tiny || fit == .nowOnly || fit == .plain }

    @ViewBuilder private func original(_ line: LiveLyrics.Line, isNow: Bool, _ fit: Fit, _ limit: Int) -> some View {
        let words = fit == .plain || (fit == .nowOnly && !isNow) ? [] : line.words?.cut(line.text) ?? []
        if words.isEmpty {
            Text(line.text)
                // A line with word times must not light up as a whole and then go back to its first word.
                .modifier(Lights(at: isNow || line.words != nil ? nil : line.at, color: ink, idle: isNow ? ink : idle.opacity(0.8)))
                .lineLimit(limit)
                .minimumScaleFactor(0.75)
        } else {
            WordFlow(align: align) {
                ForEach(words.indices, id: \.self) { i in
                    let isSung = isNow && words[i].at <= date
                    Text(words[i].text).modifier(Lights(at: isSung ? nil : words[i].at, color: ink, idle: isSung ? ink : idle.opacity(isNow ? 0.7 : 0.8), lasts: words[i].lasts))
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(line.text)
        }
    }

    private func pair(_ line: LiveLyrics.Line, isNow: Bool, _ fit: Fit) -> some View {
        let isSmall = Self.isSmall(fit), isTiny = fit == .tiny || fit == .nowOnly
        let text: CGFloat = isNow ? (isTiny ? 14 : isSmall ? 15 : size) : (isTiny ? 11 : isSmall ? 13 : 15)
        let limit = fit == .full ? most : isNow ? 2 : 1
        let hasTranslation = isNow || fit == .full || fit == .brief
        return VStack(alignment: align.stack, spacing: 3) {
            original(line, isNow: isNow, fit, limit)
                .font(font.font(text))
                .environment(\.layoutDirection, readingDirection(line.text))
            if hasTranslation, let translation = line.translation {
                Text(translation)
                    .font(font.font(isTiny ? 11 : isSmall ? 12 : 13))
                    .modifier(Lights(at: isNow ? nil : line.at, color: accent, idle: isNow ? accent : muted.opacity(0.8)))
                    .widgetAccentable(isNow)
                    .lineLimit(fit == .smallest || isTiny || fit == .plain ? 1 : limit)
                    .minimumScaleFactor(0.85)
                    .environment(\.layoutDirection, readingDirection(translation))
            }
        }
        .multilineTextAlignment(align.text)
        .frame(maxWidth: .infinity, alignment: align.frame)
        .accessibilityElement(children: .combine)
    }
}
