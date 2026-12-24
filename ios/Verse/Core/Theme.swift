import CoreGraphics
import Foundation

struct RGB: Equatable {
    var r: Double, g: Double, b: Double

    init(_ r: Double, _ g: Double, _ b: Double) { (self.r, self.g, self.b) = (r, g, b) }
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

    static let light = Theme(
        isDark: false,
        from: RGB(hex: 0xfafafa), to: RGB(hex: 0xf4f4f5),
        ink: RGB(hex: 0x0a0a0b), muted: RGB(hex: 0x66666e), idle: RGB(hex: 0x6f6f75), accent: RGB(hex: 0x1d3d30),
        card: RGB(hex: 0xffffff), cardInk: RGB(hex: 0x1d1d20), cardMuted: RGB(hex: 0x66666e), line: RGB(hex: 0xe6e6e9),
        action: RGB(hex: 0x111113), onAction: RGB(hex: 0xffffff)
    )

    static let dark = Theme(
        isDark: true,
        from: RGB(hex: 0x141416), to: RGB(hex: 0x1c1c20),
        ink: RGB(hex: 0xf7f7f8), muted: RGB(hex: 0xb7b7c0), idle: RGB(hex: 0xa4a4ae), accent: RGB(hex: 0xb7d8c4),
        card: RGB(hex: 0x26262b), cardInk: RGB(hex: 0xf2f2f4), cardMuted: RGB(hex: 0xb7b7c0), line: RGB(hex: 0x3a3a40),
        action: RGB(hex: 0xf2f2f4), onAction: RGB(hex: 0x111113)
    )

    /// A pale wash of the cover, with every text color checked against it.
    static func cover(_ image: CGImage) -> Theme? {
        let size = 32
        var data = [UInt8](repeating: 0, count: size * size * 4)
        guard let space = CGColorSpace(name: CGColorSpace.sRGB), let context = CGContext(
            data: &data, width: size, height: size, bitsPerComponent: 8, bytesPerRow: size * 4,
            space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return nil }
        context.interpolationQuality = .medium
        context.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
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
            accent: RGB(hex: 0x1d3d30).readable(on: from, to, min: 4.5),
            card: card, cardInk: cardInk,
            cardMuted: cardInk.mixed(card, 0.28).readable(on: card, min: 4.5),
            line: card.mixed(cardInk, 0.16),
            action: action,
            onAction: action.contrast(white) >= action.contrast(black) ? white : black
        )
    }
}
