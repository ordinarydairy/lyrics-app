import CoreText
import SwiftUI

// How colors, fonts and alignment look in SwiftUI, for the app and its widgets.

extension Color {
    init(_ rgb: RGB) { self.init(.sRGB, red: rgb.r / 255, green: rgb.g / 255, blue: rgb.b / 255) }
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

extension LyricAlign {
    var text: TextAlignment { self == .start ? .leading : self == .center ? .center : .trailing }
    var frame: Alignment { self == .start ? .leading : self == .center ? .center : .trailing }
    var stack: HorizontalAlignment { self == .start ? .leading : self == .center ? .center : .trailing }
}

/// Arabic and Hebrew lines run from right to left, whatever language the phone is in.
func readingDirection(_ text: String) -> LayoutDirection {
    for scalar in text.unicodeScalars where scalar.properties.isAlphabetic {
        return (0x0590...0x08ff).contains(scalar.value) || (0xfb1d...0xfefc).contains(scalar.value) ? .rightToLeft : .leftToRight
    }
    return .leftToRight
}
