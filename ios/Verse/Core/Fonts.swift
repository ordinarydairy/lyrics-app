import CoreText
import Foundation

/// Fonts for the lyrics, under the ids the web app uses. Four come with the app and the rest with iOS.
enum LyricFont: String, CaseIterable, Identifiable {
    case sans, avenir, futura, gill, optima
    case serif, newyork, georgia, iowan, palatino, baskerville
    case rounded, sfrounded
    case mono, typewriter

    enum Group: String, CaseIterable, Identifiable {
        case sans = "Sans serif", serif = "Serif", rounded = "Rounded", typewriter = "Typewriter"
        var id: String { rawValue }
    }

    var id: String { rawValue }

    /// The last part is the family for the fonts in the app, whose files hold every weight, and one exact font otherwise.
    private var info: (name: String, group: Group, file: String?) {
        switch self {
        case .sans: ("Geist", .sans, "Geist")
        case .avenir: ("Avenir Next", .sans, "AvenirNext-Regular")
        case .futura: ("Futura", .sans, "Futura-Medium")
        case .gill: ("Gill Sans", .sans, "GillSans")
        case .optima: ("Optima", .sans, "Optima-Regular")
        case .serif: ("Source Serif", .serif, "Source Serif 4")
        case .newyork: ("New York", .serif, nil)
        case .georgia: ("Georgia", .serif, "Georgia")
        case .iowan: ("Iowan Old Style", .serif, "IowanOldStyle-Roman")
        case .palatino: ("Palatino", .serif, "Palatino-Roman")
        case .baskerville: ("Baskerville", .serif, "Baskerville")
        case .rounded: ("Nunito", .rounded, "Nunito ExtraLight")
        case .sfrounded: ("SF Rounded", .rounded, nil)
        case .mono: ("Geist Mono", .typewriter, "Geist Mono")
        case .typewriter: ("American Typewriter", .typewriter, "AmericanTypewriter")
        }
    }

    var name: String { info.name }
    var group: Group { info.group }
    /// Nil for the two that iOS only offers as designs of its own font.
    var file: String? { info.file }
    var isBundled: Bool { [.sans, .serif, .rounded, .mono].contains(self) }

    /// False when this phone does not have the font.
    var isAvailable: Bool {
        guard let file else { return true }
        let name = isBundled ? kCTFontFamilyNameAttribute : kCTFontNameAttribute
        let found = CTFontCreateWithFontDescriptor(CTFontDescriptorCreateWithAttributes([name: file] as CFDictionary), 20, nil)
        return (isBundled ? CTFontCopyFamilyName(found) : CTFontCopyPostScriptName(found)) as String == file
    }

    static func register(in bundle: Bundle = .main) {
        let files = (bundle.urls(forResourcesWithExtension: "ttf", subdirectory: nil) ?? [])
            + (bundle.urls(forResourcesWithExtension: "ttf", subdirectory: "Fonts") ?? [])
        for file in files { CTFontManagerRegisterFontsForURL(file as CFURL, .process, nil) }
    }
}
