import AppIntents
import SwiftUI
import WidgetKit

@main
struct VerseWidgets: WidgetBundle {
    init() { LyricFont.register() }
    var body: some Widget { LyricsWidget() }
}

struct LyricsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "lyrics", provider: LyricsProvider()) { WidgetScreen(entry: $0) }
            .configurationDisplayName("Lyrics")
            .description("Follows the song that is playing in Spotify.")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

/// Asks Spotify again. iOS makes a new timeline whenever a widget's button has done its work.
struct RefreshLyrics: AppIntent {
    static let title: LocalizedStringResource = "Refresh lyrics"
    static let isDiscoverable = false
    func perform() async throws -> some IntentResult { .result() }
}

struct LyricsEntry: TimelineEntry {
    var date: Date
    var content: WidgetMoment.Content
    var look: WidgetLook
    var start: Date?
    var bars: [Double]?
}

/// The settings that lyrics are drawn with.
struct WidgetLook {
    var font = LyricFont.sans
    var align = LyricAlign.start
    /// Behind notes, which have no cover to take colors from.
    var theme = Theme.chosen(.cover, cover: .light, tint: nil)

    @MainActor init(_ prefs: Prefs) {
        (font, align) = (prefs.font, prefs.align)
        theme = .chosen(prefs.appearance, cover: .light, tint: nil)
    }
    init() {}
}

struct LyricsProvider: TimelineProvider {
    func placeholder(in context: Context) -> LyricsEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (LyricsEntry) -> Void) {
        if context.isPreview { return completion(.sample) }
        Task { @MainActor in completion((await Self.entries()).entries[0]) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<LyricsEntry>) -> Void) {
        Task { @MainActor in
            var (entries, next) = await Self.entries()
            if context.family == .systemSmall {
                // It has room for one line, so none can light up before iOS gets to it. Changing early makes up for some of that.
                for i in entries.indices.dropFirst() { entries[i].date = max(entries[i - 1].date, entries[i].date - 0.6) }
            }
            completion(Timeline(entries: entries, policy: next.map { .after($0) } ?? .never))
        }
    }

    @MainActor private static func entries() async -> (entries: [LyricsEntry], next: Date?) {
        let source = WidgetLyrics.shared(), look = WidgetLook(source.prefs)
        let plan = await source.plan()
        return (plan.moments.map { LyricsEntry(date: $0.date, content: $0.content, look: look, start: $0.start, bars: $0.bars) }, plan.next)
    }
}

extension LyricsEntry {
    /// What the widget gallery shows.
    static let sample: LyricsEntry = {
        let lines = [("夜の灯がひとつ揺れて", "One night lamp sways"), ("窓の外を風が通る", "Wind goes by outside the window"), ("朝が来るまでここにいて", "Stay here until morning comes"), ("もう一度だけ", "Only one more time")]
        let rows = lines.enumerated().map {
            DisplayLine(id: $0.offset, line: LyricLine(timeMs: $0.offset * 4000, original: $0.element.0, translation: $0.element.1), songIndex: $0.offset, isInstrumental: false)
        }
        let bars = (0..<Spectrum.bands).map { band -> Double in
            let x = Double(band)
            return 0.45 + 0.25 * sin(x * 0.9) + 0.2 * cos(x * 0.37)
        }
        let look = WidgetLook()
        let song = WidgetSong(title: "Night Lamp", artist: "Verse", rows: rows, isTranslated: true, offsetMs: 0, durationSecs: 20, cover: nil, theme: look.theme)
        return LyricsEntry(date: .now, content: .song(song, row: 1, playing: true), look: look, bars: bars)
    }()
}
