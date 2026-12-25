import Foundation
import ImageIO
import SwiftUI
import UIKit

/// Unified, memory-bounded asynchronous image downsampling & pre-decoding cache.
/// - Uses `CGImageSourceCreateThumbnailAtIndex` with `kCGImageSourceShouldCache: false` and
///   `kCGImageSourceCreateThumbnailWithTransform: true` to decode directly at target display pixels.
/// - Runs `preparingForDisplay()` off the main thread so Core Animation blits textures with zero frame-0 hitches.
/// - Keys file entries by POSIX `(path, mtime, fileSize, pixelBucket)` so file overwrites invalidate immediately.
/// - Exposes O(1) synchronous memory hits (`cachedImage`) for zero-flash cell reuse and transition handoffs.
final class PortalImageCache: @unchecked Sendable {
    static let shared = PortalImageCache()

    /// Standard pixel-size presets (in physical pixels, not points) for shared bucket reuse.
    enum Preset {
        static let microThumbnail = 160     // 36-56pt avatars, model row thumbs, history icons
        static let gridThumbnail = 420      // Gallery 3-col tiles, compact workflow cards
        static let cardStage = 960          // Home featured hero card, Run 4:5 stage, model large preview
        static let fullViewer = 2400        // Gallery full-screen viewer & pinch/double-tap zoom
    }

    private let cache: NSCache<NSString, UIImage>
    private let sizeCache: NSCache<NSString, NSValue>
    private let stateLock = NSLock()
    private var inFlightTasks: [String: Task<UIImage?, Never>] = [:]
    private var memoryWarningObserver: NSObjectProtocol?

    init(totalCostLimitBytes: Int = 96 * 1024 * 1024, countLimit: Int = 140) {
        let primary = NSCache<NSString, UIImage>()
        primary.totalCostLimit = totalCostLimitBytes
        primary.countLimit = countLimit
        self.cache = primary

        let dims = NSCache<NSString, NSValue>()
        dims.countLimit = 512
        self.sizeCache = dims

        self.memoryWarningObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.didReceiveMemoryWarningNotification,
            object: nil,
            queue: nil
        ) { [weak self] _ in
            self?.clearMemoryCache()
        }
    }

    deinit {
        if let observer = memoryWarningObserver {
            NotificationCenter.default.removeObserver(observer)
        }
    }

    func clearMemoryCache() {
        cache.removeAllObjects()
        sizeCache.removeAllObjects()
    }

    /// Quantizes arbitrary requested pixel sizes into stable buckets so slightly different layout widths share one bitmap.
    static func bucketPixelSize(for requestedMaxPixels: Int) -> Int {
        switch requestedMaxPixels {
        case ..<1:
            return Preset.gridThumbnail
        case 1...160:
            return Preset.microThumbnail
        case 161...420:
            return Preset.gridThumbnail
        case 421...960:
            return Preset.cardStage
        case 961...1600:
            return 1600
        default:
            return Preset.fullViewer
        }
    }

    /// Fast POSIX `stat()` file stamp capturing both modification time (nanoseconds) and byte size.
    /// Returns `nil` when the file does not exist on disk.
    static func fileStamp(forPath path: String) -> String? {
        var st = stat()
        guard stat(path, &st) == 0 else { return nil }
        return "\(st.st_mtimespec.tv_sec).\(st.st_mtimespec.tv_nsec):\(st.st_size)"
    }

    private static func fileCacheKey(path: String, stamp: String, bucket: Int) -> String {
        "file::\(path)#\(stamp)@\(bucket)"
    }

    /// One stat per view update. The request identifies both the source revision
    /// and the bitmap a cell actually needs.
    struct FileRequest: Hashable, Sendable {
        let url: URL
        let stamp: String
        let bucket: Int

        init?(_ url: URL?, maxPixelSize: Int) {
            guard let url, let stamp = PortalImageCache.fileStamp(forPath: url.path) else { return nil }
            self.url = url
            self.stamp = stamp
            self.bucket = PortalImageCache.bucketPixelSize(for: maxPixelSize)
        }

        fileprivate var key: String {
            PortalImageCache.fileCacheKey(path: url.path, stamp: stamp, bucket: bucket)
        }
    }

    private static func bitmapByteCost(_ image: UIImage) -> Int {
        if let cg = image.cgImage {
            return max(1, cg.bytesPerRow * cg.height)
        }
        let pixels = Int(image.size.width * image.scale * image.size.height * image.scale)
        return max(1, pixels * 4)
    }

    // MARK: - Header-Only Image Dimensions (Zero Pixel Decoding)

    /// Reads natural oriented image dimensions from file headers via `CGImageSourceCopyPropertiesAtIndex`
    /// without decoding any pixel data (~0.05ms).
    func imagePixelSize(at url: URL) -> CGSize? {
        let path = url.path
        guard let stamp = Self.fileStamp(forPath: path) else { return nil }
        let key = "\(path)#\(stamp)" as NSString
        if let cached = sizeCache.object(forKey: key) {
            return cached.cgSizeValue
        }
        guard let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = (props[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue,
              let h = (props[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue,
              w > 0, h > 0 else {
            return nil
        }
        let orientation = (props[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
        let size = (5...8).contains(orientation) ? CGSize(width: h, height: w) : CGSize(width: w, height: h)
        sizeCache.setObject(NSValue(cgSize: size), forKey: key)
        return size
    }

    // MARK: - O(1) Synchronous Cache Lookup (Never Decodes on Main Thread)

    /// Returns an already-decoded image from memory if present (0ms).
    /// When `allowFallbackBucket` is true, returns any cached resolution for the exact same `(path, mtime, size)`
    /// so transitioning from a thumbnail to a larger stage never flashes blank.
    func cachedImage(for url: URL, maxPixelSize: Int = Preset.cardStage, allowFallbackBucket: Bool = true) -> UIImage? {
        let path = url.path
        guard let stamp = Self.fileStamp(forPath: path) else { return nil }
        return cachedImage(forPath: path, stamp: stamp, maxPixelSize: maxPixelSize, allowFallbackBucket: allowFallbackBucket)
    }

    /// Zero-stat cache lookup when the caller already computed `fileStamp(forPath:)`.
    func cachedImage(forPath path: String, stamp: String, maxPixelSize: Int = Preset.cardStage, allowFallbackBucket: Bool = true) -> UIImage? {
        let bucket = Self.bucketPixelSize(for: maxPixelSize)
        let exactKey = Self.fileCacheKey(path: path, stamp: stamp, bucket: bucket) as NSString
        if let exact = cache.object(forKey: exactKey) {
            return exact
        }
        // Reuse the closest smaller bitmap during a zoom, then try the
        // next larger bucket. A second cache would keep evicted images alive.
        guard allowFallbackBucket else { return nil }
        let buckets = [Preset.microThumbnail, Preset.gridThumbnail, Preset.cardStage, 1600, Preset.fullViewer]
        for size in buckets.reversed() where size < bucket {
            let key = Self.fileCacheKey(path: path, stamp: stamp, bucket: size)
            if let warm = cache.object(forKey: key as NSString) { return warm }
        }
        for size in buckets where size > bucket {
            let key = Self.fileCacheKey(path: path, stamp: stamp, bucket: size)
            if let warm = cache.object(forKey: key as NSString) { return warm }
        }
        return nil
    }

    /// Returns whether the exact requested bucket is already cached in memory for the current file version.
    func hasExactCachedImage(for url: URL, maxPixelSize: Int) -> Bool {
        let path = url.path
        guard let stamp = Self.fileStamp(forPath: path) else { return false }
        let bucket = Self.bucketPixelSize(for: maxPixelSize)
        let exactKey = Self.fileCacheKey(path: path, stamp: stamp, bucket: bucket) as NSString
        return cache.object(forKey: exactKey) != nil
    }

    func cachedImage(forKey cacheKey: String, maxPixelSize: Int = Preset.gridThumbnail) -> UIImage? {
        let bucket = Self.bucketPixelSize(for: maxPixelSize)
        let fullKey = "data::\(cacheKey)@\(bucket)" as NSString
        return cache.object(forKey: fullKey)
    }

    // MARK: - Asynchronous Downsampling & Pre-Decoding

    /// Asynchronously downsamples and pre-decodes a local file off the main thread.
    /// Deduplicates concurrent loads for the same `(path, stamp, bucket)` and respects task cancellation.
    func loadImage(from url: URL, maxPixelSize: Int = Preset.cardStage) async -> UIImage? {
        guard !Task.isCancelled, let request = FileRequest(url, maxPixelSize: maxPixelSize) else { return nil }
        return await loadImage(for: request)
    }

    func loadImage(for request: FileRequest) async -> UIImage? {
        guard !Task.isCancelled else { return nil }
        let key = request.key
        if let hit = cache.object(forKey: key as NSString) { return hit }

        let task = fetchOrCreateInFlightTask(key: key) { [weak self] in
            guard let self else { return nil }
            if let hit = self.cache.object(forKey: key as NSString) { return hit }
            guard let decoded = Self.decodeFileDownsampled(url: request.url, maxPixelSize: request.bucket),
                  Self.fileStamp(forPath: request.url.path) == request.stamp else { return nil }
            self.store(image: decoded, exactKey: key)
            return decoded
        }
        let image = await task.value
        return Task.isCancelled ? nil : image
    }

    /// Asynchronously downsamples and pre-decodes in-memory image data off the main thread (e.g. network preview or shared photo).
    func loadImage(from data: Data, cacheKey: String? = nil, maxPixelSize: Int = Preset.gridThumbnail) async -> UIImage? {
        let bucket = Self.bucketPixelSize(for: maxPixelSize)
        let exactKey = cacheKey.map { "data::\($0)@\(bucket)" }
        if let exactKey, let hit = cache.object(forKey: exactKey as NSString) {
            return hit
        }
        guard !Task.isCancelled else { return nil }

        if let exactKey {
            let task = fetchOrCreateInFlightTask(key: exactKey) { [weak self] in
                guard let self else { return nil }
                if let hit = self.cache.object(forKey: exactKey as NSString) { return hit }
                let decoded = Self.decodeDataDownsampled(data: data, maxPixelSize: bucket)
                if let decoded {
                    self.store(image: decoded, exactKey: exactKey)
                }
                return decoded
            }
            let image = await task.value
            return Task.isCancelled ? nil : image
        }

        let decoded: UIImage? = await Task.detached(priority: .userInitiated) {
            guard !Task.isCancelled else { return nil }
            return Self.decodeDataDownsampled(data: data, maxPixelSize: bucket)
        }.value
        return Task.isCancelled ? nil : decoded
    }

    /// Synchronous downsampled fallback strictly for non-async callers (e.g. UIKit transition frame-0 when cache is cold).
    /// Always checks memory first (0ms), and when cold decodes at `maxPixelSize` rather than full raw resolution.
    func syncImageForTransition(at url: URL, maxPixelSize: Int = Preset.cardStage) -> UIImage? {
        let path = url.path
        guard let stamp = Self.fileStamp(forPath: path) else { return nil }
        if let warm = cachedImage(forPath: path, stamp: stamp, maxPixelSize: maxPixelSize, allowFallbackBucket: true) {
            return warm
        }
        let bucket = Self.bucketPixelSize(for: maxPixelSize)
        let exactKey = Self.fileCacheKey(path: path, stamp: stamp, bucket: bucket)
        guard let decoded = Self.decodeFileDownsampled(url: url, maxPixelSize: bucket) else { return nil }
        store(image: decoded, exactKey: exactKey)
        return decoded
    }

    /// Owned by the visible page. A new query, tab or viewer page stops the
    /// remaining batch without cancelling a decode shared with a visible cell.
    func prewarm(urls: [URL], maxPixelSize: Int = Preset.cardStage) async {
        var seen = Set<URL>()
        for url in urls {
            guard !Task.isCancelled, seen.count < 24 else { break }
            guard seen.insert(url).inserted else { continue }
            _ = await loadImage(from: url, maxPixelSize: maxPixelSize)
        }
    }

    // MARK: - Internal Storage & ImageIO Decoding

    private func fetchOrCreateInFlightTask(
        key: String,
        work: @escaping @Sendable () -> UIImage?
    ) -> Task<UIImage?, Never> {
        stateLock.lock()
        if let existing = inFlightTasks[key] {
            stateLock.unlock()
            return existing
        }
        let task = Task.detached(priority: Task.currentPriority) { [weak self] in
            defer {
                self?.removeInFlightTask(forKey: key)
            }
            return work()
        }
        inFlightTasks[key] = task
        stateLock.unlock()
        return task
    }

    private func removeInFlightTask(forKey key: String) {
        stateLock.lock()
        inFlightTasks.removeValue(forKey: key)
        stateLock.unlock()
    }

    private func store(image: UIImage, exactKey: String) {
        cache.setObject(image, forKey: exactKey as NSString, cost: Self.bitmapByteCost(image))
    }

    private static func decodeFileDownsampled(url: URL, maxPixelSize: Int) -> UIImage? {
        let sourceOpts: [CFString: Any] = [kCGImageSourceShouldCache: false]
        guard let source = CGImageSourceCreateWithURL(url as CFURL, sourceOpts as CFDictionary) else {
            return nil
        }
        return decodeThumbnail(from: source, maxPixelSize: maxPixelSize)
    }

    private static func decodeDataDownsampled(data: Data, maxPixelSize: Int) -> UIImage? {
        let sourceOpts: [CFString: Any] = [kCGImageSourceShouldCache: false]
        guard let source = CGImageSourceCreateWithData(data as CFData, sourceOpts as CFDictionary) else {
            return nil
        }
        return decodeThumbnail(from: source, maxPixelSize: maxPixelSize)
    }

    private static func decodeThumbnail(from source: CGImageSource, maxPixelSize: Int) -> UIImage? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: max(1, maxPixelSize),
        ]
        guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            return nil
        }
        let image = UIImage(cgImage: cgImage)
        return image.preparingForDisplay() ?? image
    }
}

// MARK: - Reusable Async Downsampled Image Views (Zero Main-Thread Decoding)

/// Keep a decoded bitmap only while the cell is visible. A warm memory hit
/// renders immediately, with no extra state update or second file stat.
private struct PortalFileBitmap<Content: View>: View {
    typealias Request = PortalImageCache.FileRequest

    let request: Request?
    @ViewBuilder var content: (UIImage?, Bool) -> Content

    private struct Result {
        let request: Request
        let image: UIImage?
    }
    @State private var result: Result?

    var body: some View {
        let frame = result?.request == request ? result : nil
        let exact = frame?.image ?? request.flatMap {
            PortalImageCache.shared.cachedImage(forPath: $0.url.path, stamp: $0.stamp,
                                                maxPixelSize: $0.bucket, allowFallbackBucket: false)
        }
        let pending = frame == nil && exact == nil ? request : nil
        let display = exact ?? pending.flatMap {
            PortalImageCache.shared.cachedImage(forPath: $0.url.path, stamp: $0.stamp,
                                                maxPixelSize: $0.bucket, allowFallbackBucket: true)
        }
        content(display, pending != nil)
            .task(id: pending) {
                guard let pending else { return }
                let image = await PortalImageCache.shared.loadImage(for: pending)
                guard !Task.isCancelled else { return }
                result = Result(request: pending, image: image)
            }
            .onDisappear {
                if result != nil { result = nil }
            }
    }
}

struct PortalAsyncFileImage<Placeholder: View>: View {
    let fileURL: URL?
    var maxPixelSize: Int = PortalImageCache.Preset.gridThumbnail
    var contentMode: ContentMode = .fill
    @ViewBuilder var placeholder: () -> Placeholder

    var body: some View {
        PortalFileBitmap(request: .init(fileURL, maxPixelSize: maxPixelSize)) { image, _ in
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .aspectRatio(contentMode: contentMode)
            } else {
                placeholder()
            }
        }
    }
}

/// Displays an in-memory `Data` image asynchronously downsampled via `PortalImageCache` (e.g. IncomingShareSheet).
struct PortalAsyncDataImage<Placeholder: View>: View {
    let data: Data
    let cacheKey: String
    var maxPixelSize: Int = PortalImageCache.Preset.gridThumbnail
    var contentMode: ContentMode = .fill
    @ViewBuilder var placeholder: () -> Placeholder

    @State private var loadedImage: UIImage? = nil
    @State private var loadedKey: String? = nil

    private var resolvedImage: UIImage? {
        if let warm = PortalImageCache.shared.cachedImage(forKey: cacheKey, maxPixelSize: maxPixelSize) {
            return warm
        }
        return loadedKey == cacheKey ? loadedImage : nil
    }

    var body: some View {
        Group {
            if let img = resolvedImage {
                Image(uiImage: img)
                    .resizable()
                    .aspectRatio(contentMode: contentMode)
            } else {
                placeholder()
            }
        }
        .task(id: cacheKey) {
            if let warm = PortalImageCache.shared.cachedImage(forKey: cacheKey, maxPixelSize: maxPixelSize) {
                loadedImage = warm
                loadedKey = cacheKey
                return
            }
            let decoded = await PortalImageCache.shared.loadImage(from: data, cacheKey: cacheKey, maxPixelSize: maxPixelSize)
            guard !Task.isCancelled else { return }
            loadedImage = decoded
            loadedKey = cacheKey
        }
    }
}


/// A local cover or work image (downsampled and cached). Without a file it shows the workflow's default
/// cover (`coverSeed`, usually the workflow id → a bundled `PortalDefaultCovers` picture, dark or light) or,
/// with no seed, the neutral `PortalCoverPlaceholder`.
struct PortalLocalImage: View {
    let fileURL: URL?
    var contentMode: ContentMode = .fill
    var focalY: CGFloat = 0.5
    var maxPixelSize: Int = PortalImageCache.Preset.cardStage
    var coverSeed: String? = nil
    var coverKind: PortalCoverKind = .unknown

    @Environment(\.colorScheme) private var colorScheme
    /// Bumped when a video cover's poster frame has just been written.
    @State private var posterTick = 0

    /// Single source for the cover image (real media or the neutral placeholder). Shared by Home cards, the
    /// Run stage and the UIKit flying cover so handoffs never jump, flash or stall on frame 0.
    @MainActor
    static func resolveUIImage(
        fileURL: URL?,
        maxPixelSize: Int = PortalImageCache.Preset.cardStage,
        coverSeed: String? = nil,
        coverKind: PortalCoverKind = .unknown,
        colorScheme: ColorScheme = .dark
    ) -> UIImage {
        // A video cover hands over its poster frame.
        let stillURL = PortalVideoCover.isVideo(fileURL) ? fileURL.flatMap { PortalVideoPoster.cachedPoster(for: $0) } : fileURL
        if let stillURL,
           let resolved = PortalImageCache.shared.syncImageForTransition(at: stillURL, maxPixelSize: maxPixelSize) {
            return resolved
        }
        if let coverSeed,
           let defaultURL = PortalDefaultCovers.url(seed: coverSeed, kind: coverKind, dark: colorScheme == .dark),
           let resolved = PortalImageCache.shared.syncImageForTransition(at: defaultURL, maxPixelSize: maxPixelSize) {
            return resolved
        }
        return PortalCoverPlaceholder.uiImage(colorScheme: colorScheme)
    }

    private typealias Request = PortalImageCache.FileRequest

    /// A video poster may be generated concurrently with the default cover.
    /// Resolve both requests once so the placeholder and the tasks agree.
    private var source: (image: Request?, video: Request?) {
        _ = posterTick
        let original = Request(fileURL, maxPixelSize: maxPixelSize)
        let video = PortalVideoCover.isVideo(fileURL) ? original : nil
        if let video {
            let posterURL = PortalVideoPoster.posterURL(for: video.url, stamp: video.stamp)
            if let poster = Request(posterURL, maxPixelSize: maxPixelSize) { return (poster, nil) }
        } else if let original {
            return (original, nil)
        }
        guard let coverSeed else { return (nil, video) }
        let fallback = PortalDefaultCovers.url(seed: coverSeed, kind: coverKind, dark: colorScheme == .dark)
        return (Request(fallback, maxPixelSize: maxPixelSize), video)
    }

    var body: some View {
        let request = source
        PortalFileBitmap(request: request.image) { uiImage, pending in
            if let uiImage {
                if contentMode == .fill && abs(focalY - 0.5) > 0.001 {
                    GeometryReader { geo in
                        let rect = Self.aspectFillFrame(imageSize: uiImage.size, containerSize: geo.size, focalY: focalY)
                        Image(uiImage: uiImage)
                            .resizable()
                            .frame(width: rect.width, height: rect.height)
                            .position(x: rect.midX, y: rect.midY)
                    }
                    .clipped()
                } else {
                    Image(uiImage: uiImage)
                        .resizable()
                        .aspectRatio(contentMode: contentMode)
                }
            } else if pending {
                PortalTheme.fill
            } else {
                PortalCoverPlaceholder()
            }
        }
        .task(id: request.video) {
            guard let video = request.video else { return }
            if await PortalVideoPoster.poster(for: video.url) != nil, !Task.isCancelled {
                posterTick += 1
            }
        }
    }

    static func aspectFillFrame(imageSize: CGSize, containerSize: CGSize, focalY: CGFloat) -> CGRect {
        guard imageSize.width > 0, imageSize.height > 0,
              containerSize.width > 0, containerSize.height > 0 else {
            return CGRect(origin: .zero, size: containerSize)
        }
        let scale = max(containerSize.width / imageSize.width, containerSize.height / imageSize.height)
        let drawW = imageSize.width * scale
        let drawH = imageSize.height * scale
        let drawX = (containerSize.width - drawW) * 0.5
        let drawY = (containerSize.height - drawH) * focalY
        return CGRect(x: drawX, y: drawY, width: drawW, height: drawH)
    }
}

