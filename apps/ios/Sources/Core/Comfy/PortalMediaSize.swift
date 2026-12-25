import AVFoundation
import ImageIO

/// The size of a saved picture or video as it is shown.
struct PortalMediaSize: Equatable, Sendable {
    let width: Int
    let height: Int

    static func of(_ kind: MediaKind, at url: URL) async -> PortalMediaSize? {
        switch kind {
        case .audio: return nil
        case .image: return await Task.detached(priority: .utility) { picture(at: url) }.value
        case .video:
            // Animated GIFs are kept as videos too.
            if let still = await Task.detached(priority: .utility, operation: { picture(at: url) }).value { return still }
            guard let track = try? await AVURLAsset(url: url).loadTracks(withMediaType: .video).first,
                  let (size, turn) = try? await track.load(.naturalSize, .preferredTransform) else { return nil }
            let shown = CGRect(origin: .zero, size: size).applying(turn).size
            return make(width: Int(shown.width.rounded()), height: Int(shown.height.rounded()))
        }
    }

    private static func picture(at url: URL) -> PortalMediaSize? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
              let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = info[kCGImagePropertyPixelWidth] as? Int, let height = info[kCGImagePropertyPixelHeight] as? Int
        else { return nil }
        // From 5 on, EXIF stores the picture lying on its side.
        let isTurned = (info[kCGImagePropertyOrientation] as? Int ?? 1) >= 5
        return make(width: isTurned ? height : width, height: isTurned ? width : height)
    }

    private static func make(width: Int, height: Int) -> PortalMediaSize? {
        width > 0 && height > 0 ? .init(width: width, height: height) : nil
    }
}
