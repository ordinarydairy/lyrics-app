import CoreGraphics
import Foundation
import ImageIO

/// Album covers, kept while the app runs.
actor Covers {
    static let shared = Covers()
    private final class Box { let image: CGImage; init(_ image: CGImage) { self.image = image } }
    private let kept = NSCache<NSString, Box>()

    init() { kept.countLimit = 80 }

    func image(_ address: String?, size: Int = 400) async -> CGImage? {
        guard let address, !address.isEmpty else { return nil }
        let name = "\(size) \(address)" as NSString
        if let box = kept.object(forKey: name) { return box.image }
        // iOS refuses plain http, and every library also serves its covers over https.
        let secure = address.hasPrefix("http://") ? "https://" + address.dropFirst(7) : address
        guard let url = URL(string: secure), let (data, _) = try? await URLSession.shared.data(from: url),
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: size,
              ] as CFDictionary) else { return nil }
        kept.setObject(Box(image), forKey: name)
        return image
    }

    /// Writes a small copy of a cover, which a Live Activity can show. iOS may refuse one with a larger picture.
    static func write(_ image: CGImage, to file: URL, size: Int = 96) -> Bool {
        let folder = file.deletingLastPathComponent(), files = FileManager.default
        try? files.createDirectory(at: folder, withIntermediateDirectories: true)
        // Only the song that plays needs one.
        for old in (try? files.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [] { try? files.removeItem(at: old) }
        guard let space = CGColorSpace(name: CGColorSpace.sRGB), let context = CGContext(
            data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ) else { return false }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
        guard let small = context.makeImage(), let out = CGImageDestinationCreateWithURL(file as CFURL, "public.jpeg" as CFString, 1, nil) else { return false }
        CGImageDestinationAddImage(out, small, nil)
        return CGImageDestinationFinalize(out)
    }
}
