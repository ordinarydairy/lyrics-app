import CoreGraphics
import Foundation

struct RGB: Equatable {
    var r: Double, g: Double, b: Double

    init(_ r: Double, _ g: Double, _ b: Double) { (self.r, self.g, self.b) = (r, g, b) }
    var hex: Int { [r, g, b].reduce(0) { $0 << 8 | Int(max(0, min(255, $1.rounded()))) } }
    init(hex: Int) { self.init(Double(hex >> 16 & 255), Double(hex >> 8 & 255), Double(hex & 255)) }

    func mixed(_ other: RGB, _ t: Double) -> RGB {
        RGB(r + (other.r - r) * t, g + (other.g - g) * t, b + (other.b - b) * t)
    }

    var luminance: Double {
        func linear(_ v: Double) -> Double {
            let s = v / 255
            return s <= 0.03928 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
    }

    func contrast(_ other: RGB) -> Double {
        let a = luminance, b = other.luminance
        return (max(a, b) + 0.05) / (min(a, b) + 0.05)
    }

    /// The same color at the strength of a light, for dark backgrounds.
    var brightened: RGB {
        let high = max(r, g, b, 1)
        return high >= 225 ? self : RGB(r * 225 / high, g * 225 / high, b * 225 / high)
    }

    /// Moves toward black or white until it can be read on every background.
    func readable(on backgrounds: RGB..., min lowest: Double) -> RGB {
        let white = RGB(255, 255, 255), black = RGB(0, 0, 0)
        func least(_ color: RGB) -> Double { backgrounds.map { color.contrast($0) }.min() ?? 0 }
        let toward = least(white) > least(black) ? white : black
        var next = self
        for _ in 0..<24 {
            if least(next) >= lowest { return next }
            next = next.mixed(toward, 0.12)
        }
        return toward
    }
}

/// The colors of the player. They come from the album cover unless the listener picked Light or Dark.
struct Theme: Equatable {
    var isDark: Bool
    var from: RGB, to: RGB
    var ink: RGB, muted: RGB, idle: RGB, accent: RGB
    var card: RGB, cardInk: RGB, cardMuted: RGB, line: RGB
    var action: RGB, onAction: RGB
    /// The visualizer behind the lyrics.
    var bar = RGB(hex: 0xb7b7be)

    static let light = Theme(
        isDark: false,
        from: RGB(hex: 0xfafafa), to: RGB(hex: 0xf4f4f5),
        ink: RGB(hex: 0x0a0a0b), muted: RGB(hex: 0x66666e), idle: RGB(hex: 0x6f6f75), accent: RGB(hex: 0x3d3a8c),
        card: RGB(hex: 0xffffff), cardInk: RGB(hex: 0x1d1d20), cardMuted: RGB(hex: 0x66666e), line: RGB(hex: 0xe6e6e9),
        action: RGB(hex: 0x111113), onAction: RGB(hex: 0xffffff)
    )

    static let dark = Theme(
        isDark: true,
        from: RGB(hex: 0x141416), to: RGB(hex: 0x1c1c20),
        ink: RGB(hex: 0xf7f7f8), muted: RGB(hex: 0xb7b7c0), idle: RGB(hex: 0xa4a4ae), accent: RGB(hex: 0xb9b6f5),
        card: RGB(hex: 0x26262b), cardInk: RGB(hex: 0xf2f2f4), cardMuted: RGB(hex: 0xb7b7c0), line: RGB(hex: 0x3a3a40),
        action: RGB(hex: 0xf2f2f4), onAction: RGB(hex: 0x111113)
    )

    /// The colors for what the listener picked in Settings.
    static func chosen(_ appearance: Appearance, cover: Theme, tint: RGB?) -> Theme {
        let theme: Theme = switch appearance {
        case .cover: cover
        case .light: .light
        case .dark: .dark
        }
        return theme.tinted(tint ?? indigo)
    }

    static let indigo = RGB(hex: 0x5856d6)

    /// The theme with its accent and visualizer in one color. Text stays readable where the bars pass behind it.
    func tinted(_ tint: RGB) -> Theme {
        var next = self
        let tint = isDark ? tint.brightened : tint
        next.bar = tint.mixed(to, 0.35)
        // Bars that would hide the text move away from its color.
        let away = ink.contrast(RGB(0, 0, 0)) > ink.contrast(RGB(255, 255, 255)) ? RGB(0, 0, 0) : RGB(255, 255, 255)
        let enough = min(7, ink.contrast(to))
        for _ in 0..<24 where ink.contrast(to.mixed(next.bar, 0.45)) < enough { next.bar = next.bar.mixed(away, 0.15) }
        let painted = to.mixed(next.bar, 0.45)
        next.accent = tint.readable(on: from, to, painted, min: 4.5)
        next.ink = ink.readable(on: from, to, painted, min: 7)
        next.muted = muted.readable(on: from, to, painted, min: 4.5)
        next.idle = idle.readable(on: from, to, painted, min: 4.5)
        return next
    }

    /// The color that stands out most on a cover, or nil when it has hardly any color.
    static func tint(_ image: CGImage) -> RGB? {
        guard let data = pixels(image) else { return nil }
        var hues = [(sum: RGB, weight: Double)](repeating: (RGB(0, 0, 0), 0), count: 12)
        for i in stride(from: 0, to: data.count, by: 4) where data[i + 3] >= 200 {
            let (r, g, b) = (Double(data[i]), Double(data[i + 1]), Double(data[i + 2]))
            let high = max(r, g, b), low = min(r, g, b), spread = high - low
            guard high > 40, spread / high > 0.22 else { continue }
            let turn = high == r ? ((g - b) / spread + 6).truncatingRemainder(dividingBy: 6) : high == g ? (b - r) / spread + 2 : (r - g) / spread + 4
            let weight = spread / 255, hue = min(11, Int(turn * 2))
            hues[hue].sum = RGB(hues[hue].sum.r + r * weight, hues[hue].sum.g + g * weight, hues[hue].sum.b + b * weight)
            hues[hue].weight += weight
        }
        guard let best = hues.max(by: { $0.weight < $1.weight }), best.weight > 8 else { return nil }
        return RGB(best.sum.r / best.weight, best.sum.g / best.weight, best.sum.b / best.weight)
    }

    private static func pixels(_ image: CGImage) -> [UInt8]? {
        let size = 32
        var data = [UInt8](repeating: 0, count: size * size * 4)
        guard let space = CGColorSpace(name: CGColorSpace.sRGB), let context = CGContext(
            data: &data, width: size, height: size, bitsPerComponent: 8, bytesPerRow: size * 4,
            space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return nil }
        context.interpolationQuality = .medium
        context.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
        return data
    }

    /// A pale wash of the cover, with every text color checked against it.
    static func cover(_ image: CGImage) -> Theme? {
        let size = 32
        guard let data = pixels(image) else { return nil }
        func average(_ rows: Range<Int>) -> RGB? {
            var sum = RGB(0, 0, 0), count = 0.0
            for i in stride(from: rows.lowerBound * size * 4, to: rows.upperBound * size * 4, by: 4) where data[i + 3] >= 200 {
                sum = RGB(sum.r + Double(data[i]), sum.g + Double(data[i + 1]), sum.b + Double(data[i + 2]))
                count += 1
            }
            return count > 0 ? RGB(sum.r / count, sum.g / count, sum.b / count) : nil
        }
        guard let top = average(0..<16), let bottom = average(16..<32), let all = average(0..<32) else { return nil }
        let paper = RGB(250, 250, 250)
        let from = top.mixed(paper, 0.78), to = bottom.mixed(paper, 0.72)
        let middle = from.mixed(to, 0.5)
        let ink = RGB(16, 16, 18).readable(on: from, to, min: 7)
        let card = all.mixed(paper, 0.42)
        let cardInk = RGB(16, 16, 18).readable(on: card, min: 4.5)
        let action = all.mixed(RGB(10, 10, 12), 0.42).readable(on: card, from, to, min: 3)
        let white = RGB(255, 255, 255), black = RGB(16, 16, 18)
        return Theme(
            isDark: false,
            from: from, to: to,
            ink: ink,
            muted: ink.mixed(middle, 0.32).readable(on: from, to, min: 4.5),
            idle: ink.mixed(middle, 0.42).readable(on: from, to, min: 4.5),
            accent: RGB(hex: 0x3d3a8c).readable(on: from, to, min: 4.5),
            card: card, cardInk: cardInk,
            cardMuted: cardInk.mixed(card, 0.28).readable(on: card, min: 4.5),
            line: card.mixed(cardInk, 0.16),
            action: action,
            onAction: action.contrast(white) >= action.contrast(black) ? white : black
        )
    }
}
