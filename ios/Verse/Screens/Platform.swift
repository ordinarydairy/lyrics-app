import CoreText
import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

// What differs between the iPhone and the Mac. The Mac is only used to check the screens without Xcode.

enum Platform {
    @MainActor static func keepAwake(_ on: Bool) {
        #if os(iOS)
        UIApplication.shared.isIdleTimerDisabled = on
        #endif
    }

    @MainActor static func copy(_ text: String) {
        #if os(iOS)
        UIPasteboard.general.string = text
        #endif
    }
}

extension View {
    @ViewBuilder func smallTitle() -> some View {
        #if os(iOS)
        navigationBarTitleDisplayMode(.inline)
        #else
        self
        #endif
    }

    /// For codes, keys and names, which the keyboard should leave as they are typed.
    @ViewBuilder func plainTyping() -> some View {
        #if os(iOS)
        textInputAutocapitalization(.never).autocorrectionDisabled()
        #else
        autocorrectionDisabled()
        #endif
    }

    /// Tells the difference between the listener scrolling and the lyrics moving by themselves.
    @ViewBuilder func onListenerScroll(_ run: @escaping () -> Void) -> some View {
        if #available(iOS 18, macOS 15, *) {
            onScrollPhaseChange { _, phase in if phase == .interacting { run() } }
        } else {
            simultaneousGesture(DragGesture(minimumDistance: 10).onChanged { _ in run() })
        }
    }

    @ViewBuilder func groupedList() -> some View {
        #if os(iOS)
        listStyle(.insetGrouped)
        #else
        listStyle(.inset)
        #endif
    }
}

extension ToolbarItemPlacement {
    static var leading: ToolbarItemPlacement {
        #if os(iOS)
        .topBarLeading
        #else
        .cancellationAction
        #endif
    }
    static var trailing: ToolbarItemPlacement {
        #if os(iOS)
        .topBarTrailing
        #else
        .confirmationAction
        #endif
    }
    static var bottom: ToolbarItemPlacement {
        #if os(iOS)
        .bottomBar
        #else
        .automatic
        #endif
    }
}

extension Color {
    init(_ rgb: RGB) { self.init(.sRGB, red: rgb.r / 255, green: rgb.g / 255, blue: rgb.b / 255) }

    /// The one green, for what is chosen or in use.
    static func leaf(_ scheme: ColorScheme) -> Color { Color(RGB(hex: scheme == .dark ? 0x8fbfa6 : 0x2f5f4a)) }
    static func leafSoft(_ scheme: ColorScheme) -> Color { Color(RGB(hex: scheme == .dark ? 0x24352c : 0xe7f0eb)) }
}

extension Theme {
    /// Behind text that is being typed. Light covers get a paler field, since the card color is too heavy in a long list.
    var field: Color { isDark ? Color(card) : .white.opacity(0.6) }
}

extension LyricFont {
    private static let weightAxis = 0x7767_6874 // "wght"

    /// The font at a size the caller has already scaled for the listener's text size.
    func font(_ size: CGFloat, weight: Int = 400) -> Font {
        let named: Font.Weight = weight >= 600 ? .semibold : weight >= 500 ? .medium : .regular
        switch self {
        case .newyork: return .system(size: size, weight: named, design: .serif)
        case .sfrounded: return .system(size: size, weight: named, design: .rounded)
        case .sans, .serif, .rounded, .mono:
            // One file holds every weight, and some of them start at the thinnest.
            let descriptor = CTFontDescriptorCreateWithAttributes([
                kCTFontFamilyNameAttribute: file! as CFString,
                kCTFontVariationAttribute: [Self.weightAxis: weight],
            ] as CFDictionary)
            return Font(CTFontCreateWithFontDescriptor(descriptor, size, nil))
        default: return .custom(file!, fixedSize: size)
        }
    }
}
