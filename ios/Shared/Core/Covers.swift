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
}
