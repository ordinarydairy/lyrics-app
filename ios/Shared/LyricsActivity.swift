#if canImport(ActivityKit) && !targetEnvironment(macCatalyst)
import ActivityKit

/// Tells iOS that the Live Activity of the app and the one in the widget extension are the same.
struct LyricsActivity: ActivityAttributes {
    typealias ContentState = LiveLyrics
}
#endif
