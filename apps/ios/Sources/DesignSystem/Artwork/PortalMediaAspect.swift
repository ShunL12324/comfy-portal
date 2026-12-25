import ImageIO
import UIKit

/// Width over height of a picture, from its header. Nothing is decoded.
enum PortalMediaAspect {
    private static let known = NSCache<NSString, NSNumber>()

    static func of(width: Int?, height: Int?) -> CGFloat? {
        guard let width, let height, width > 0, height > 0 else { return nil }
        return CGFloat(width) / CGFloat(height)
    }

    static func of(imageAt url: URL) -> CGFloat? {
        guard let stamp = PortalImageCache.fileStamp(forPath: url.path) else { return nil }
        let key = "\(url.path)#\(stamp)" as NSString
        if let value = known.object(forKey: key) { return CGFloat(truncating: value) }
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = info[kCGImagePropertyPixelWidth] as? Int, let height = info[kCGImagePropertyPixelHeight] as? Int
        else { return nil }
        // From 5 on, EXIF stores the picture lying on its side.
        let isTurned = (info[kCGImagePropertyOrientation] as? Int ?? 1) >= 5
        guard let value = of(width: isTurned ? height : width, height: isTurned ? width : height) else { return nil }
        known.setObject(value as NSNumber, forKey: key)
        return value
    }
}
