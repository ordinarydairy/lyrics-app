import SwiftUI

/// Words in a row that wrap like text, so that each one can move by itself.
struct WordFlow: Layout {
    var align: LyricAlign
    var spacing: CGFloat = 0

    private struct Row { var items: [(index: Int, size: CGSize, baseline: CGFloat)] = []; var width: CGFloat = 0; var above: CGFloat = 0; var below: CGFloat = 0 }

    private func rows(_ width: CGFloat, _ subviews: Subviews) -> [Row] {
        var rows = [Row()]
        for (i, view) in subviews.enumerated() {
            let size = view.dimensions(in: ProposedViewSize(width: width, height: nil))
            if rows[rows.count - 1].width + size.width > width + 0.5, !rows[rows.count - 1].items.isEmpty { rows.append(Row()) }
            let baseline = size[.firstTextBaseline]
            var row = rows[rows.count - 1]
            row.items.append((i, CGSize(width: size.width, height: size.height), baseline))
            row.width += size.width
            row.above = max(row.above, baseline)
            row.below = max(row.below, size.height - baseline)
            rows[rows.count - 1] = row
        }
        return rows
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = rows(proposal.width ?? .infinity, subviews)
        let height = rows.reduce(0) { $0 + $1.above + $1.below } + spacing * CGFloat(rows.count - 1)
        return CGSize(width: proposal.width ?? rows.map(\.width).max() ?? 0, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in rows(bounds.width, subviews) {
            let spare = bounds.width - row.width
            var x = bounds.minX + (align == .start ? 0 : align == .center ? spare / 2 : spare)
            for item in row.items {
                subviews[item.index].place(at: CGPoint(x: x, y: y + row.above - item.baseline), proposal: ProposedViewSize(item.size))
                x += item.size.width
            }
            y += row.above + row.below + spacing
        }
    }
}

extension LyricAlign {
    var text: TextAlignment { self == .start ? .leading : self == .center ? .center : .trailing }
    var frame: Alignment { self == .start ? .leading : self == .center ? .center : .trailing }
    var stack: HorizontalAlignment { self == .start ? .leading : self == .center ? .center : .trailing }
}

/// One lyric line with its translation.
struct LyricRow: View {
    let row: DisplayLine
    let isNow: Bool
    /// How many lines away from the one being sung.
    let away: Int
    let showsTranslation: Bool
    let theme: Theme
    let font: LyricFont
    let align: LyricAlign
    /// Where the song is, in the time of the lyrics.
    let position: () -> Int

    @ScaledMetric(relativeTo: .title2) private var originalSize = 22.0
    @ScaledMetric(relativeTo: .body) private var translationSize = 15.0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: align.stack, spacing: 5) {
            original
                .font(font.font(originalSize))
                .frame(maxWidth: .infinity, alignment: align.frame)
                .environment(\.layoutDirection, Self.direction(row.line.original))
            if showsTranslation, !row.isInstrumental, let translation = row.line.translation {
                Text(translation)
                    .font(font.font(translationSize))
                    .foregroundStyle(Color(isNow ? theme.accent : theme.muted))
                    .multilineTextAlignment(align.text)
                    .lineSpacing(2)
                    .frame(maxWidth: .infinity, alignment: align.frame)
                    .environment(\.layoutDirection, Self.direction(translation))
            }
        }
        .opacity(1 - Double(min(away, 9)) * 0.055)
    }

    @ViewBuilder private var original: some View {
        if let words = row.line.words, !words.isEmpty {
            if isNow {
                TimelineView(.animation(minimumInterval: 1 / 30)) { _ in flow(words, at: position()) }
            } else {
                flow(words, at: nil)
            }
        } else {
            Text(row.line.original)
                .foregroundStyle(Color(isNow ? theme.ink : theme.idle))
                .multilineTextAlignment(align.text)
        }
    }

    private func flow(_ words: [LyricWord], at time: Int?) -> some View {
        WordFlow(align: align, spacing: 2) {
            ForEach(words.indices, id: \.self) { i in
                let isSung = time.map { words[i].timeMs <= $0 } ?? false
                Text(words[i].text)
                    .foregroundStyle(Color(isSung ? theme.ink : theme.idle))
                    .offset(y: isSung && !reduceMotion ? -2 : 0)
                    .animation(reduceMotion ? nil : .timingCurve(0.22, 1, 0.36, 1, duration: 0.92), value: isSung)
            }
        }
    }

    /// Arabic and Hebrew lines run from right to left, whatever language the phone is in.
    static func direction(_ text: String) -> LayoutDirection {
        for scalar in text.unicodeScalars where scalar.properties.isAlphabetic {
            return (0x0590...0x08ff).contains(scalar.value) || (0xfb1d...0xfefc).contains(scalar.value) ? .rightToLeft : .leftToRight
        }
        return .leftToRight
    }
}
