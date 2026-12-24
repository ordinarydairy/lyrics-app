import SwiftUI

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
                .environment(\.layoutDirection, readingDirection(row.line.original))
            if showsTranslation, !row.isInstrumental, let translation = row.line.translation {
                Text(translation)
                    .font(font.font(translationSize))
                    .foregroundStyle(Color(isNow ? theme.accent : theme.muted))
                    .multilineTextAlignment(align.text)
                    .lineSpacing(2)
                    .frame(maxWidth: .infinity, alignment: align.frame)
                    .environment(\.layoutDirection, readingDirection(translation))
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
}
