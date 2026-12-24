import ImageIO
import SwiftUI
import WidgetKit
#if canImport(ActivityKit) && !targetEnvironment(macCatalyst)
import ActivityKit

/// The Live Activity on the Lock Screen and in the Dynamic Island.
struct LyricsActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LyricsActivity.self) { context in
            LiveFace(lyrics: context.state, isStale: context.isStale)
                .activitySystemActionForegroundColor(Color(context.state.theme.ink))
        } dynamicIsland: { context in
            let lyrics = context.state, isStale = context.isStale
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { LiveCover(lyrics: lyrics, size: 40) }
                DynamicIslandExpandedRegion(.center) { IslandTitle(lyrics: lyrics, isStale: isStale) }
                DynamicIslandExpandedRegion(.trailing) { IslandBars(lyrics: lyrics, isStale: isStale, count: 7, tallest: 28).frame(height: 40) }
                DynamicIslandExpandedRegion(.bottom) { IslandLyrics(lyrics: lyrics, isStale: isStale) }
            } compactLeading: {
                LiveCover(lyrics: lyrics, size: 24)
            } compactTrailing: {
                IslandBars(lyrics: lyrics, isStale: isStale, count: 5, tallest: 18)
            } minimal: {
                IslandBars(lyrics: lyrics, isStale: isStale, count: 4, tallest: 16)
            }
            .keylineTint(Color(lyrics.islandAccent))
        }
    }
}
#endif

extension LiveLyrics {
    /// The Dynamic Island is always black.
    var islandAccent: RGB { theme.accent.brightened.readable(on: RGB(0, 0, 0), min: 6) }

    var heights: [Double]? { bars.map { $0.map { Double($0) / 100 } } }

    static let staleNote = "Open Verse to go on with the lyrics."
}

/// The Live Activity on the Lock Screen. It looks like the medium widget.
struct LiveFace: View {
    let lyrics: LiveLyrics
    var isStale = false

    private var theme: Theme { lyrics.theme }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                LiveCover(lyrics: lyrics, size: 30)
                VStack(alignment: .leading, spacing: 0) {
                    Text(lyrics.title).font(.caption.weight(.semibold)).foregroundStyle(Color(theme.ink))
                    if !lyrics.artist.isEmpty {
                        Text(lyrics.isPlaying || isStale ? lyrics.artist : "Paused").font(.caption2).foregroundStyle(Color(theme.muted))
                    }
                }
                .lineLimit(1)
                .accessibilityElement(children: .combine)
            }
            if let note = isStale ? LiveLyrics.staleNote : lyrics.note {
                Text(note).font(.footnote).foregroundStyle(Color(theme.muted))
            } else {
                LiveLines(lyrics: lyrics, ink: theme.ink, idle: theme.idle, accent: theme.accent, muted: theme.muted)
            }
        }
        .padding(14)
        // iOS cuts off what is taller than 160. One height for everything keeps it from jumping between songs.
        .frame(maxWidth: .infinity, minHeight: 156, maxHeight: 156, alignment: .topLeading)
        .background(alignment: .bottom) {
            if !isStale, let bars = lyrics.heights {
                SoundBars(bars: bars, tallest: 64, spacing: 4, color: Color(theme.bar).opacity(0.42)).padding(.horizontal, 14)
            }
        }
        .background(LinearGradient(colors: [Color(theme.from), Color(theme.to)], startPoint: .top, endPoint: .bottom))
    }
}

private struct LiveLines: View {
    let lyrics: LiveLyrics
    let ink: RGB, idle: RGB, accent: RGB, muted: RGB

    var body: some View {
        LyricStack(
            lines: lyrics.lines, now: lyrics.isSinging ? 0 : nil,
            align: LyricAlign(rawValue: lyrics.align) ?? .start, font: LyricFont(rawValue: lyrics.font) ?? .sans,
            ink: Color(ink), idle: Color(idle), accent: Color(accent), muted: Color(muted), spacing: 7
        )
    }
}

struct LiveCover: View {
    let lyrics: LiveLyrics
    let size: CGFloat

    var body: some View {
        if let image {
            Image(decorative: image, scale: 1).resizable().scaledToFill()
                .frame(width: size, height: size).clipShape(RoundedRectangle(cornerRadius: size * 0.23, style: .continuous))
        } else {
            Image(systemName: "music.note").font(.system(size: size * 0.5, weight: .semibold)).foregroundStyle(Color(lyrics.islandAccent))
                .frame(width: size, height: size)
                .background(.black, in: RoundedRectangle(cornerRadius: size * 0.23, style: .continuous))
                .accessibilityHidden(true)
        }
    }

    private var image: CGImage? {
        guard let name = lyrics.cover, let source = CGImageSourceCreateWithURL(LiveLyrics.covers.appending(path: name) as CFURL, nil) else { return nil }
        return CGImageSourceCreateImageAtIndex(source, 0, nil)
    }
}

// MARK: Dynamic Island

struct IslandTitle: View {
    let lyrics: LiveLyrics
    let isStale: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(lyrics.title).font(.subheadline.weight(.semibold)).foregroundStyle(.white)
            if !lyrics.artist.isEmpty {
                Text(lyrics.isPlaying || isStale ? lyrics.artist : "Paused").font(.caption).foregroundStyle(.white.opacity(0.7))
            }
        }
        .lineLimit(1)
        .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

struct IslandLyrics: View {
    let lyrics: LiveLyrics
    let isStale: Bool

    var body: some View {
        if let note = isStale ? LiveLyrics.staleNote : lyrics.note {
            Text(note).font(.footnote).foregroundStyle(.white.opacity(0.7)).frame(maxWidth: .infinity, alignment: .leading)
        } else {
            LiveLines(lyrics: lyrics, ink: RGB(255, 255, 255), idle: RGB(170, 170, 178), accent: lyrics.islandAccent, muted: RGB(170, 170, 178))
                // With the title this stays under the 160 that iOS allows.
                .frame(height: 78)
        }
    }
}

/// A few bars for the small places. Without a visualizer they are a sign that says whether the song plays.
struct IslandBars: View {
    let lyrics: LiveLyrics
    let isStale: Bool
    let count: Int
    let tallest: CGFloat

    var body: some View {
        if !isStale, let bars = few {
            SoundBars(bars: bars, tallest: tallest, spacing: 2, color: Color(lyrics.islandAccent), width: 3)
        } else {
            Image(systemName: isStale || lyrics.isPlaying ? "quote.bubble" : "pause.fill").font(.caption).foregroundStyle(Color(lyrics.islandAccent))
                .accessibilityLabel(isStale || lyrics.isPlaying ? "Lyrics" : "Paused")
        }
    }

    /// Each bar stands for several of the wide ones next to each other.
    private var few: [Double]? {
        guard let all = lyrics.heights, all.count >= count else { return nil }
        return (0..<count).map { bar -> Double in
            let part = all[(bar * all.count / count)..<((bar + 1) * all.count / count)]
            return part.max() ?? 0
        }
    }
}
