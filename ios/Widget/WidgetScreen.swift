import AppIntents
import SwiftUI
import WidgetKit

struct WidgetScreen: View {
    let entry: LyricsEntry
    @Environment(\.widgetFamily) private var family

    var body: some View { WidgetFace(entry: entry, family: family) }
}

struct WidgetFace: View {
    let entry: LyricsEntry
    let family: WidgetFamily
    @Environment(\.widgetRenderingMode) private var mode
    @Environment(\.widgetContentMargins) private var margins

    private var theme: Theme { if case .song(let song, _, _) = entry.content { song.theme } else { entry.look.theme } }

    var body: some View {
        Group {
            switch entry.content {
            case .song(let song, let row, let playing): lyrics(song, row, playing)
            case .note(let title, let text): note(title, text)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(alignment: .bottom) { if let bars = entry.bars { visualizer(bars) } }
        .containerBackground(for: .widget) {
            LinearGradient(colors: [Color(theme.from), Color(theme.to)], startPoint: .top, endPoint: .bottom)
        }
    }

    // On a tinted Home Screen iOS draws the widget in one color, where only the strength of the text counts.
    private func color(_ rgb: RGB, _ strength: Double) -> Color { mode == .fullColor ? Color(rgb) : .primary.opacity(strength) }
    private var ink: Color { color(theme.ink, 1) }
    private var muted: Color { color(theme.muted, 0.7) }
    private var idle: Color { color(theme.idle, 0.6) }
    private var accent: Color { color(theme.accent, 0.85) }

    private func visualizer(_ bars: [Double]) -> some View {
        SoundBars(bars: bars, tallest: family == .systemLarge ? 120 : 64, spacing: family == .systemSmall ? 2 : 4, color: color(theme.bar, 0.3).opacity(0.42))
            // Reaches the lower edge of the widget.
            .padding(.bottom, -margins.bottom)
    }

    // MARK: Lyrics

    @ViewBuilder private func lyrics(_ song: WidgetSong, _ row: Int?, _ playing: Bool) -> some View {
        VStack(alignment: .leading, spacing: family == .systemSmall ? 6 : 10) {
            head(song, playing)
            if song.rows.isEmpty {
                Text("No lyrics were found for this song.").font(.footnote).foregroundStyle(muted)
            } else {
                lines(song, row)
            }
        }
    }

    private func head(_ song: WidgetSong, _ playing: Bool) -> some View {
        HStack(spacing: 8) {
            if family != .systemSmall, let cover = song.cover {
                Image(decorative: cover, scale: 1).resizable().scaledToFill()
                    .frame(width: 30, height: 30).clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
            }
            VStack(alignment: .leading, spacing: 0) {
                Text(song.title).font(.caption.weight(.semibold)).foregroundStyle(ink)
                if family != .systemSmall {
                    Text(playing ? song.artist : "Paused").font(.caption2).foregroundStyle(muted)
                }
            }
            .lineLimit(1)
            .accessibilityElement(children: .combine)
            Spacer(minLength: 0)
            RefreshButton(color: muted)
        }
    }

    /// The line being sung with as many of its neighbors as fit.
    private func lines(_ song: WidgetSong, _ now: Int?) -> some View {
        let at = now ?? 0, isLarge = family == .systemLarge
        let first = isLarge && song.isTimed ? max(0, at - 1) : at
        let shown = song.rows[first..<min(song.rows.count, first + (isLarge ? 6 : 2))].map { row in
            // The word times of the lines after the next one come with later moments of the plan.
            var line = LiveLyrics.Line(row, isTranslated: song.isTranslated, start: entry.start, offsetMs: song.offsetMs, hasWords: row.id == now || row.id == (now ?? -1) + 1)
            // Lines that have been sung do not light up again.
            if let at = line.at, at <= entry.date { line.at = nil }
            return line
        }
        return LyricStack(
            lines: shown, now: now.map { $0 - first }, align: entry.look.align, font: entry.look.font,
            ink: ink, idle: idle, accent: accent, muted: muted,
            size: isLarge ? 20 : 17, spacing: isLarge ? 14 : 8, most: family == .systemSmall ? 3 : 2, date: entry.date
        )
    }

    // MARK: Without a song

    private func note(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .top) {
                Text(title).font(.headline).foregroundStyle(ink).lineLimit(2).minimumScaleFactor(0.8)
                Spacer(minLength: 0)
                RefreshButton(color: muted)
            }
            Text(text).font(.footnote).foregroundStyle(muted).minimumScaleFactor(0.8)
        }
    }
}

/// The visualizer. iOS moves the bars from one moment to the next. It allows an animation two seconds, which is how far
/// apart the moments of a widget are.
struct SoundBars: View {
    let bars: [Double]
    let tallest: CGFloat, spacing: CGFloat
    let color: Color
    /// Nil shares out the whole width.
    var width: CGFloat?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(alignment: .bottom, spacing: spacing) {
            ForEach(bars.indices, id: \.self) { band in
                RoundedRectangle(cornerRadius: width.map { $0 / 2 } ?? 3, style: .continuous)
                    .fill(color)
                    .frame(width: width, height: max(width ?? 4, tallest * bars[band]))
            }
        }
        .frame(maxWidth: width == nil ? .infinity : nil, minHeight: tallest, maxHeight: tallest, alignment: .bottom)
        .animation(reduceMotion ? nil : .easeInOut(duration: WidgetPlan.barStep), value: bars)
        .accessibilityHidden(true)
    }
}

/// Text that takes its color at an exact moment. iOS often shows the next moment of a widget's plan seconds late, but it
/// runs the progress bars in a widget by itself and on time. So a bar that fills in a third of a second uncovers the color.
struct Lights: ViewModifier {
    let at: Date?
    let color: Color
    let idle: Color
    var lasts = 0.35

    func body(content: Content) -> some View {
        content.foregroundStyle(idle).overlay {
            if let at {
                content.foregroundStyle(color).accessibilityHidden(true).mask {
                    GeometryReader { frame in
                        ProgressView(timerInterval: at...(at + lasts), countsDown: false, label: { EmptyView() }, currentValueLabel: { EmptyView() })
                            .progressViewStyle(.linear)
                            .tint(.black)
                            .frame(width: frame.size.width + 16)
                            // Far taller than the text, whatever the height iOS gives the bar.
                            .scaleEffect(x: 1, y: 60)
                            .position(x: frame.size.width / 2, y: frame.size.height / 2)
                    }
                }
            }
        }
    }
}

private struct RefreshButton: View {
    let color: Color

    var body: some View {
        Button(intent: RefreshLyrics()) {
            // The part that can be pressed is larger than what is drawn, and reaches into the margin.
            Image(systemName: "arrow.clockwise").font(.caption.weight(.semibold)).foregroundStyle(color)
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(-14)
        .accessibilityLabel("Refresh")
    }
}
