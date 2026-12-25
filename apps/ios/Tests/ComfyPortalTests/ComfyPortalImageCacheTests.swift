import XCTest
import UIKit
@testable import ComfyPortal

final class ComfyPortalImageCacheTests: XCTestCase {
    private var tempDirs: [URL] = []

    override func tearDown() {
        for dir in tempDirs {
            try? FileManager.default.removeItem(at: dir)
        }
        tempDirs.removeAll()
        super.tearDown()
    }

    private func makeTempDir() -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("portal-238-imgcache-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        tempDirs.append(dir)
        return dir
    }

    private func makePNGData(width: Int, height: Int, color: UIColor) -> Data {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1.0
        format.opaque = true
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format)
        let img = renderer.image { ctx in
            color.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
        }
        return img.pngData()!
    }

    private func centerRedChannel(of image: UIImage) -> UInt8? {
        guard let cg = image.cgImage else { return nil }
        var pixel = [UInt8](repeating: 0, count: 4)
        let cs = CGColorSpaceCreateDeviceRGB()
        guard let ctx = CGContext(
            data: &pixel,
            width: 1,
            height: 1,
            bitsPerComponent: 8,
            bytesPerRow: 4,
            space: cs,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return nil }
        ctx.draw(cg, in: CGRect(x: -cg.width / 2, y: -cg.height / 2, width: cg.width, height: cg.height))
        return pixel[0]
    }

    func testDownsamplesLargeImageToRequestedPixelBucketAndReadsHeaderSizeWithoutDecoding() async throws {
        let cache = PortalImageCache(totalCostLimitBytes: 16 * 1024 * 1024, countLimit: 32)
        let fileURL = makeTempDir().appendingPathComponent("large.png")
        try makePNGData(width: 2400, height: 1800, color: .systemBlue).write(to: fileURL)

        // Header-only dimension lookup must report natural 2400x1800 without warming bitmap cache
        let headerSize = cache.imagePixelSize(at: fileURL)
        XCTAssertEqual(headerSize, CGSize(width: 2400, height: 1800))
        XCTAssertNil(cache.cachedImage(for: fileURL, maxPixelSize: PortalImageCache.Preset.gridThumbnail))

        // Downsampled load at 420px bucket must stay <= 420px on longest side
        let decoded = await cache.loadImage(from: fileURL, maxPixelSize: 380)
        XCTAssertNotNil(decoded)
        let cgW = decoded?.cgImage?.width ?? 0
        let cgH = decoded?.cgImage?.height ?? 0
        XCTAssertEqual(max(cgW, cgH), PortalImageCache.Preset.gridThumbnail, "Longest edge must match quantized 420px bucket")
        XCTAssertLessThanOrEqual(min(cgW, cgH), 316)

        // Synchronous memory hit returns exact identical UIImage instance (0ms reuse)
        let hit = cache.cachedImage(for: fileURL, maxPixelSize: 380, allowFallbackBucket: false)
        XCTAssertTrue(hit === decoded, "Memory cache hit must return identical UIImage instance")

        // Larger bucket lookup with fallback immediately returns warm 420px image (zero flash), while exact check is false
        XCTAssertFalse(cache.hasExactCachedImage(for: fileURL, maxPixelSize: PortalImageCache.Preset.fullViewer))
        let warmFallback = cache.cachedImage(for: fileURL, maxPixelSize: PortalImageCache.Preset.fullViewer, allowFallbackBucket: true)
        XCTAssertTrue(warmFallback === decoded)
    }

    func testCacheInvalidatesImmediatelyWhenFileChangesOnDisk() async throws {
        let cache = PortalImageCache(totalCostLimitBytes: 16 * 1024 * 1024, countLimit: 32)
        let fileURL = makeTempDir().appendingPathComponent("cover.png")

        // Write pure red image (800x800)
        try makePNGData(width: 800, height: 800, color: UIColor(red: 1.0, green: 0.0, blue: 0.0, alpha: 1.0)).write(to: fileURL)
        let first = await cache.loadImage(from: fileURL, maxPixelSize: PortalImageCache.Preset.microThumbnail)
        XCTAssertNotNil(first)
        XCTAssertGreaterThan(centerRedChannel(of: first!) ?? 0, 200)

        // Overwrite same path with pure blue image of different size (900x700)
        try makePNGData(width: 900, height: 700, color: UIColor(red: 0.0, green: 0.0, blue: 1.0, alpha: 1.0)).write(to: fileURL)

        // Previous cache entry must NOT match the overwritten file stamp
        XCTAssertNil(cache.cachedImage(for: fileURL, maxPixelSize: PortalImageCache.Preset.microThumbnail, allowFallbackBucket: true))

        let second = await cache.loadImage(from: fileURL, maxPixelSize: PortalImageCache.Preset.microThumbnail)
        XCTAssertNotNil(second)
        XCTAssertFalse(second === first)
        XCTAssertLessThan(centerRedChannel(of: second!) ?? 255, 40, "Updated file must decode new pixel content")
    }

    func testPrewarmUsesTheCellBucketAndHonoursCancellation() async throws {
        let cache = PortalImageCache()
        let url = makeTempDir().appendingPathComponent("row.png")
        try makePNGData(width: 820, height: 700, color: .systemBlue).write(to: url)
        let micro = PortalImageCache.Preset.microThumbnail
        let grid = PortalImageCache.Preset.gridThumbnail
        let cancelled = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            await cache.prewarm(urls: [url], maxPixelSize: micro)
        }
        await cancelled.value
        XCTAssertFalse(cache.hasExactCachedImage(for: url, maxPixelSize: micro))
        await cache.prewarm(urls: [url, url], maxPixelSize: micro)
        XCTAssertTrue(cache.hasExactCachedImage(for: url, maxPixelSize: micro))
        XCTAssertFalse(cache.hasExactCachedImage(for: url, maxPixelSize: grid))
        let preview = cache.cachedImage(for: url, maxPixelSize: grid)
        XCTAssertEqual(preview?.cgImage?.width, micro)
        let full = await cache.loadImage(from: url, maxPixelSize: PortalImageCache.Preset.cardStage)
        XCTAssertEqual(full?.cgImage?.width, 820)
        XCTAssertTrue(cache.cachedImage(for: url, maxPixelSize: grid) === preview)
        cache.clearMemoryCache()
        XCTAssertNil(cache.cachedImage(for: url, maxPixelSize: grid))
    }

    func testDeferredDecodeDoesNotCacheAReplacementUnderThePreviousRevision() async throws {
        let cache = PortalImageCache()
        let url = makeTempDir().appendingPathComponent("updated.png")
        XCTAssertNil(PortalImageCache.FileRequest(url, maxPixelSize: 160))
        try makePNGData(width: 900, height: 700, color: .red).write(to: url)
        let original = try XCTUnwrap(PortalImageCache.FileRequest(url, maxPixelSize: 160))
        XCTAssertEqual(original, PortalImageCache.FileRequest(url, maxPixelSize: 120))
        XCTAssertNotEqual(original, PortalImageCache.FileRequest(url, maxPixelSize: 420))
        try makePNGData(width: 300, height: 360, color: .blue).write(to: url)
        let replaced = await cache.loadImage(for: original)
        XCTAssertNil(replaced)
        XCTAssertNil(cache.cachedImage(forPath: url.path, stamp: original.stamp, maxPixelSize: 160))
        let current = await cache.loadImage(from: url, maxPixelSize: 160)
        XCTAssertEqual(current?.cgImage?.height, 160)
    }

    func testConcurrentLoadsAndTaskCancellationAreSafeAndDeduplicated() async throws {
        let cache = PortalImageCache(totalCostLimitBytes: 16 * 1024 * 1024, countLimit: 32)
        let fileURL = makeTempDir().appendingPathComponent("concurrent.png")
        try makePNGData(width: 1600, height: 1200, color: .systemGreen).write(to: fileURL)

        // Pre-cancelled task returns nil immediately without crashing
        let cancelledTask = Task<UIImage?, Never> {
            await cache.loadImage(from: fileURL, maxPixelSize: PortalImageCache.Preset.cardStage)
        }
        cancelledTask.cancel()
        let cancelledResult = await cancelledTask.value
        XCTAssertNil(cancelledResult)

        // 12 concurrent tasks for the same URL: cancel odd ones, assert all even ones get a valid decoded image
        var tasks: [(Int, Task<UIImage?, Never>)] = []
        for idx in 0..<12 {
            let t = Task<UIImage?, Never> {
                await cache.loadImage(from: fileURL, maxPixelSize: PortalImageCache.Preset.gridThumbnail)
            }
            if idx % 2 == 1 {
                t.cancel()
            }
            tasks.append((idx, t))
        }

        var validImages: [UIImage] = []
        for (idx, t) in tasks {
            let img = await t.value
            if idx % 2 == 0 {
                XCTAssertNotNil(img, "Non-cancelled concurrent caller \(idx) must receive decoded image")
                if let img { validImages.append(img) }
            }
        }
        XCTAssertEqual(validImages.count, 6)
        XCTAssertTrue(cache.hasExactCachedImage(for: fileURL, maxPixelSize: PortalImageCache.Preset.gridThumbnail))

        // In-memory Data downsampling + caching
        let rawData = makePNGData(width: 1800, height: 1200, color: .systemOrange)
        let dataDecoded = await cache.loadImage(from: rawData, cacheKey: "share-sample", maxPixelSize: 150)
        XCTAssertNotNil(dataDecoded)
        XCTAssertEqual(max(dataDecoded?.cgImage?.width ?? 0, dataDecoded?.cgImage?.height ?? 0), PortalImageCache.Preset.microThumbnail)
        let dataHit = cache.cachedImage(forKey: "share-sample", maxPixelSize: 150)
        XCTAssertTrue(dataHit === dataDecoded)
    }
}
