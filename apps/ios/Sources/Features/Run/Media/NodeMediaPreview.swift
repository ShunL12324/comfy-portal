import AVFoundation
import SwiftUI
import UIKit

// MARK: - In-Memory Cache for Authenticated Input Media Previews & Video Info

final class NodeMediaPreviewCache {
    static let shared = NodeMediaPreviewCache()

    let imageCache: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.totalCostLimit = 24 * 1024 * 1024
        return c
    }()

    private let durations: NSCache<NSString, NSNumber> = {
        let cache = NSCache<NSString, NSNumber>()
        cache.countLimit = 512
        return cache
    }()

    func duration(forKey key: String) -> Double? {
        durations.object(forKey: key as NSString)?.doubleValue
    }

    func setDuration(_ seconds: Double, forKey key: String) {
        guard seconds.isFinite, seconds > 0 else { return }
        durations.setObject(NSNumber(value: seconds), forKey: key as NSString)
    }

    private let lock = NSLock()
    private var videoInfoCache: [String: InputVideoSource] = [:]

    func image(forKey key: String) -> UIImage? {
        imageCache.object(forKey: key as NSString)
    }

    func setImage(_ image: UIImage, forKey key: String) {
        let cost = Int(image.size.width * image.size.height * image.scale * image.scale * 4)
        imageCache.setObject(image, forKey: key as NSString, cost: max(1, cost))
    }

    func removeImage(forKey key: String) {
        imageCache.removeObject(forKey: key as NSString)
        durations.removeObject(forKey: key as NSString)
    }

    func videoInfo(forKey key: String) -> InputVideoSource? {
        lock.lock()
        defer { lock.unlock() }
        return videoInfoCache[key]
    }

    func setVideoInfo(_ info: InputVideoSource, forKey key: String) {
        lock.lock()
        defer { lock.unlock() }
        videoInfoCache[key] = info
    }

}

/// Generates a first-frame poster `UIImage` for a local or authenticated server video URL.
enum NodeVideoPosterLoader {
    static func loadPoster(url: URL, headers: [String: String], cacheKey: String) async -> UIImage? {
        await preview(url: url, headers: headers, cacheKey: cacheKey, readDuration: false).image
    }

    /// An authenticated video needs only one AVURLAsset to get its poster and
    /// duration. A duration read is unnecessary when the listing supplies it.
    static func preview(
        url: URL, headers: [String: String], cacheKey: String, readDuration: Bool
    ) async -> (image: UIImage?, duration: Double?) {
        let cache = NodeMediaPreviewCache.shared
        var image = cache.image(forKey: cacheKey)
        var duration = cache.duration(forKey: cacheKey)
        guard image == nil || (readDuration && duration == nil) else { return (image, duration) }
        let asset: AVURLAsset = headers.isEmpty
            ? AVURLAsset(url: url)
            : AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
        if image == nil && !Task.isCancelled {
            let generator = AVAssetImageGenerator(asset: asset)
            generator.appliesPreferredTrackTransform = true
            generator.maximumSize = CGSize(width: 480, height: 480)
            if let frame = try? await generator.image(at: .zero).image {
                let poster = UIImage(cgImage: frame)
                cache.setImage(poster, forKey: cacheKey)
                image = poster
            }
        }
        if readDuration, duration == nil, !Task.isCancelled,
           let seconds = try? await asset.load(.duration).seconds, seconds.isFinite, seconds > 0 {
            cache.setDuration(seconds, forKey: cacheKey)
            duration = seconds
        }
        return (image, duration)
    }
}
