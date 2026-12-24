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
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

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

    // MARK: Visualizer

    /// iOS moves the bars from one moment of the plan to the next. It allows an animation two seconds, which is how far
    /// apart the moments are.
    private func visualizer(_ bars: [Double]) -> some View {
        let tallest: CGFloat = family == .systemLarge ? 120 : 64
        return HStack(alignment: .bottom, spacing: family == .systemSmall ? 2 : 4) {
            ForEach(bars.indices, id: \.self) { band in
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .fill(color(theme.bar, 0.3).opacity(0.42))
                    .frame(height: max(4, tallest * bars[band]))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: tallest, alignment: .bottom)
        .animation(reduceMotion ? nil : .easeInOut(duration: WidgetPlan.barStep), value: bars)
        // Reaches the lower edge of the widget.
        .padding(.bottom, -margins.bottom)
        .accessibilityHidden(true)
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
        let at = now ?? 0
        let first = family == .systemLarge && song.isTimed ? max(0, at - 1) : at
        let shown = song.rows[first..<min(song.rows.count, first + (family == .systemLarge ? 6 : 2))]
        return ViewThatFits(in: .vertical) {
            // Drops the last lines until the rest has room.
            ForEach(Array(stride(from: shown.count, through: 1, by: -1)), id: \.self) { count in
                VStack(alignment: entry.look.align.stack, spacing: family == .systemLarge ? 14 : 8) {
                    ForEach(shown.prefix(count)) { pair($0, song, isNow: $0.id == now) }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: Alignment(horizontal: entry.look.align.stack, vertical: family == .systemSmall ? .center : .top))
    }

    private func pair(_ row: DisplayLine, _ song: WidgetSong, isNow: Bool) -> some View {
        let align = entry.look.align
        let size: CGFloat = isNow || family == .systemSmall ? (family == .systemLarge ? 20 : 17) : 15
        return VStack(alignment: align.stack, spacing: 3) {
            Text(row.line.original)
                .font(entry.look.font.font(size))
                .modifier(Lights(at: isNow ? nil : lightsUp(row, song), color: ink, idle: isNow ? ink : idle.opacity(0.8)))
                .lineLimit(family == .systemSmall ? 3 : 2)
                .minimumScaleFactor(0.75)
                .environment(\.layoutDirection, readingDirection(row.line.original))
            if song.isTranslated, !row.isInstrumental, let translation = row.line.translation {
                Text(translation)
                    .font(entry.look.font.font(13))
                    .modifier(Lights(at: isNow ? nil : lightsUp(row, song), color: accent, idle: isNow ? accent : muted.opacity(0.8)))
                    .widgetAccentable(isNow)
                    .lineLimit(family == .systemSmall ? 3 : 2)
                    .minimumScaleFactor(0.85)
                    .environment(\.layoutDirection, readingDirection(translation))
            }
        }
        .multilineTextAlignment(align.text)
        .frame(maxWidth: .infinity, alignment: align.frame)
        .accessibilityElement(children: .combine)
    }

    /// When a line that is still to come is sung.
    private func lightsUp(_ row: DisplayLine, _ song: WidgetSong) -> Date? {
        guard let start = entry.start, let secs = song.start(of: row) else { return nil }
        let date = start + secs
        return date > entry.date ? date : nil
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

/// Text that takes its color at an exact moment. iOS often shows the next moment of a widget's plan seconds late, but it
/// runs the progress bars in a widget by itself and on time. So a bar that fills in a third of a second uncovers the color.
private struct Lights: ViewModifier {
    let at: Date?
    let color: Color
    let idle: Color

    func body(content: Content) -> some View {
        content.foregroundStyle(idle).overlay {
            if let at {
                content.foregroundStyle(color).accessibilityHidden(true).mask {
                    GeometryReader { frame in
                        ProgressView(timerInterval: at...(at + 0.35), countsDown: false, label: { EmptyView() }, currentValueLabel: { EmptyView() })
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
