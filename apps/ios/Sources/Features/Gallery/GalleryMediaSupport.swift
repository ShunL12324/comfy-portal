import AVFoundation
import SwiftUI
import UIKit

/// Capture the selection once when the user taps Delete. The grid can receive
/// additional results in the background while the confirmation is on screen.
extension GalleryWork {
    /// A later node can resize, upscale or rotate the image after sampling. The workflow
    /// snapshot describes the inputs, while the cached, oriented header describes the result.
    func outputSize(at url: URL) -> CGSize? {
        if kind == .audio { return nil }
        if kind == .image, let size = PortalImageCache.shared.imagePixelSize(at: url) { return size }
        guard let width, let height, width > 0, height > 0 else { return nil }
        return CGSize(width: width, height: height)
    }

    func outputAspect(at url: URL) -> CGFloat? {
        if kind == .video, let size = GalleryVideoPreview.cached(for: url)?.image?.size,
           size.height > 0 { return size.width / size.height }
        if let size = outputSize(at: url) { return size.width / size.height }
        return nil
    }
}

enum GalleryMediaFilter: String, CaseIterable {
    case all = "All"
    case images = "Images"
    case videos = "Videos"
    case audio = "Audio"
}

/// Sample a bounded window per bar. A long recording costs the same memory
/// as a short one, and silent or unreadable files retain the audio glyph.
enum GalleryAudioLevels {
    nonisolated static func sample(_ url: URL, bars: Int = 76) async -> [CGFloat] {
        guard bars > 0, let file = try? AVAudioFile(forReading: url), file.length > 0 else { return [] }
        let length = file.length
        let count = min(bars, Int(length))
        guard length <= Int64.max / Int64(count) else { return [] }
        let window = AVAudioFrameCount(min(2048, length / Int64(count) + 1))
        guard let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: window) else { return [] }
        var peaks = [Float]()
        for index in 0..<count {
            guard !Task.isCancelled else { return [] }
            let start = length * Int64(index) / Int64(count)
            let end = length * Int64(index + 1) / Int64(count)
            if file.framePosition != start { file.framePosition = start }
            do {
                try file.read(into: buffer, frameCount: AVAudioFrameCount(min(end - start, Int64(window))))
            } catch { return [] }
            guard let samples = buffer.floatChannelData else { return [] }
            var peak: Float = 0
            for channel in 0..<Int(buffer.format.channelCount) {
                for frame in 0..<Int(buffer.frameLength) {
                    peak = max(peak, abs(samples[channel][frame]))
                }
            }
            peaks.append(peak)
        }
        guard let loudest = peaks.max(), loudest.isFinite, loudest > 0 else { return [] }
        return peaks.map { CGFloat($0 / loudest) }
    }
}

/// A video can appear on the grid, in Run, and as a lightbox poster at the
/// same time. Share a single render for that file revision, off the main actor.
final class GalleryVideoPreview: Sendable {
    struct Source: Hashable, Sendable {
        let url: URL
        let stamp: String

        init?(_ url: URL) {
            guard let stamp = PortalImageCache.fileStamp(forPath: url.path) else { return nil }
            self.url = url
            self.stamp = stamp
        }

        var isCurrent: Bool { PortalImageCache.fileStamp(forPath: url.path) == stamp }
    }

    private static let cache: NSCache<NSURL, GalleryVideoPreview> = {
        let cache = NSCache<NSURL, GalleryVideoPreview>()
        cache.totalCostLimit = 32 * 1024 * 1024
        cache.countLimit = 100
        return cache
    }()

    private struct Stored: Codable {
        let stamp: String
        let jpeg: Data
        let durationSeconds: Double?
    }

    let source: Source
    let image: UIImage?
    let duration: String?

    private init(source: Source, image: UIImage?, seconds: Double?) {
        self.source = source
        self.image = image
        self.duration = Self.durationLabel(seconds)
    }

    static func cacheURL(for media: URL) -> URL {
        let cacheDirectory = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("VideoPreviews", isDirectory: true)
        return cacheDirectory.appendingPathComponent(media.lastPathComponent).appendingPathExtension("plist")
    }

    static func remove(for media: URL) {
        cache.removeObject(forKey: media as NSURL)
        try? FileManager.default.removeItem(at: cacheURL(for: media))
    }

    static func durationLabel(_ seconds: Double?) -> String? {
        seconds.flatMap {
            $0.isFinite && $0 >= 0 ? Duration.seconds($0).formatted(.time(pattern: .minuteSecond)) : nil
        }
    }

    static func cached(for url: URL) -> GalleryVideoPreview? {
        Source(url).flatMap { cached(for: $0) }
    }

    static func cached(for source: Source) -> GalleryVideoPreview? {
        guard let value = cache.object(forKey: source.url as NSURL), value.source == source else { return nil }
        return value
    }

    static func load(for source: Source) async -> GalleryVideoPreview? {
        guard !Task.isCancelled else { return nil }
        if let preview = cached(for: source) { return preview }
        return await Loader.shared.load(source)
    }

    private actor Loader {
        static let shared = Loader()
        private var pending: [Source: Task<GalleryVideoPreview?, Never>] = [:]

        func load(_ source: Source) async -> GalleryVideoPreview? {
            if let preview = cached(for: source) { return preview }
            if let task = pending[source] { return await task.value }
            let task = Task.detached(priority: .utility) { await render(source) }
            pending[source] = task
            defer { pending[source] = nil }
            guard let preview = await task.value, source.isCurrent else { return nil }
            let cost = preview.image?.cgImage.map { $0.bytesPerRow * $0.height } ?? 64
            cache.setObject(preview, forKey: source.url as NSURL, cost: cost)
            return preview
        }
    }

    private static func render(_ source: Source) async -> GalleryVideoPreview? {
        let cacheURL = cacheURL(for: source.url)
        let pixels = PortalImageCache.Preset.gridThumbnail
        if let data = try? Data(contentsOf: cacheURL),
           let saved = try? PropertyListDecoder().decode(Stored.self, from: data), saved.stamp == source.stamp,
           let image = await PortalImageCache.shared.loadImage(from: saved.jpeg, maxPixelSize: pixels) {
            return GalleryVideoPreview(source: source, image: image, seconds: saved.durationSeconds)
        }

        let asset = AVURLAsset(url: source.url)
        let seconds = (try? await asset.load(.duration))?.seconds
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: pixels, height: pixels)
        let frame = try? await generator.image(at: .zero).image
        let image = frame.map(UIImage.init(cgImage:))
        guard image != nil || durationLabel(seconds) != nil else { return nil }
        if let jpeg = image?.jpegData(compressionQuality: 0.86), source.isCurrent {
            let saved = Stored(stamp: source.stamp, jpeg: jpeg, durationSeconds: seconds.flatMap { $0.isFinite ? $0 : nil })
            if let data = try? PropertyListEncoder().encode(saved) {
                try? FileManager.default.createDirectory(at: cacheURL.deletingLastPathComponent(), withIntermediateDirectories: true)
                try? data.write(to: cacheURL, options: .atomic)
            }
        }
        return GalleryVideoPreview(source: source, image: image, seconds: seconds)
    }
}

struct PortalDurationBadge: View {
    let label: String
    var glyph = PortalGlyph.play

    var body: some View {
        HStack(spacing: 3) {
            PortalIcon(glyph, size: .xs)
            Text(verbatim: label)
                .portalFont(.caption, weight: .semibold)
                .monospacedDigit()
        }
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .foregroundStyle(PortalTheme.onMedia)
        .padding(EdgeInsets(top: 2, leading: 5, bottom: 2, trailing: 7))
        .background(PortalTheme.mediaOverlay, in: Capsule())
        .padding(7)
    }
}

struct GalleryMediaThumbnail: View {
    let work: GalleryWork
    let url: URL
    var showDuration: Bool = false
    var contentMode: ContentMode = .fill

    var body: some View {
        Color.clear
            .overlay {
                switch work.kind {
                case .audio:
                    GalleryAudioThumbnail(work: work, url: url, showDuration: showDuration, contentMode: contentMode)
                case .video:
                    GalleryVideoThumbnail(url: url, showDuration: showDuration, contentMode: contentMode)
                case .image:
                    PortalLocalImage(
                        fileURL: url, contentMode: contentMode,
                        maxPixelSize: PortalImageCache.Preset.gridThumbnail
                    )
                }
            }
            .clipped()
    }
}

/// A sound shows the picture it has in the full screen, so the tile and the way there match.
private struct GalleryAudioThumbnail: View {
    @EnvironmentObject private var store: AppStore
    let work: GalleryWork
    let url: URL
    let showDuration: Bool
    let contentMode: ContentMode
    @State private var seconds: Double?

    var body: some View {
        let picture = work.soundPicture(in: store)
        Color.clear.overlay {
            PortalLocalImage(
                fileURL: picture.url, contentMode: contentMode, maxPixelSize: PortalImageCache.Preset.gridThumbnail,
                coverSeed: picture.seed, coverKind: picture.kind
            )
            .environment(\.colorScheme, .dark)
        }
        .overlay(alignment: showDuration ? .bottomTrailing : .center) {
            if showDuration {
                PortalDurationBadge(label: GalleryVideoPreview.durationLabel(seconds) ?? "Audio", glyph: .audio)
            } else {
                PortalIcon(.audio, size: .xs, color: PortalTheme.onMedia)
                    .padding(PortalSpacing.xxs)
                    .background(PortalTheme.mediaOverlay, in: Circle())
            }
        }
        .task(id: showDuration ? url : nil) {
            guard showDuration else { return }
            seconds = await AudioPreviewService.shared.probeDuration(url: url, cacheKey: url.path)
        }
    }
}

private struct GalleryVideoThumbnail: View {
    let url: URL
    let showDuration: Bool
    let contentMode: ContentMode
    @State private var loaded: GalleryVideoPreview?

    var body: some View {
        let source = GalleryVideoPreview.Source(url)
        let preview = loaded?.source == source ? loaded : source.flatMap { GalleryVideoPreview.cached(for: $0) }
        Color.clear
            .overlay {
                if let image = preview?.image {
                    Image(uiImage: image)
                        .resizable()
                        .aspectRatio(contentMode: contentMode)
                } else {
                    PortalCoverPlaceholder(glyph: .video)
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if showDuration { PortalDurationBadge(label: preview?.duration ?? "Video") }
            }
            .task(id: source) {
                guard let source else { loaded = nil; return }
                let next = await GalleryVideoPreview.load(for: source)
                if !Task.isCancelled { loaded = next }
            }
            .onDisappear { loaded = nil }
    }
}

// MARK: - Gallery Date Formatting, Catalog Cache & On-Demand Anchor Registry

enum GalleryDateFormatting {
    static let sameYearFormatter: DateFormatter = {
        let fmt = DateFormatter()
        fmt.dateFormat = "MMM d"
        return fmt
    }()

    static let crossYearFormatter: DateFormatter = {
        let fmt = DateFormatter()
        fmt.dateFormat = "MMM d, yyyy"
        return fmt
    }()

    static func groupTitle(for day: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        if calendar.isDate(day, inSameDayAs: now) {
            return "Today"
        }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now),
           calendar.isDate(day, inSameDayAs: yesterday) {
            return "Yesterday"
        }
        if calendar.component(.year, from: day) == calendar.component(.year, from: now) {
            return sameYearFormatter.string(from: day)
        }
        return crossYearFormatter.string(from: day)
    }

    /// The day and the time, for a picture that stands outside its day.
    static func moment(_ date: Date) -> String {
        "\(groupTitle(for: date)), \(date.formatted(date: .omitted, time: .shortened))"
    }
}

struct GalleryDateGroup: Identifiable, Equatable {
    let id: String
    let title: String
    let works: [GalleryWork]

    /// Keep the original order within each day, including same-time batch outputs.
    static func sections(for works: [GalleryWork], now: Date = Date(), calendar: Calendar = .current) -> [Self] {
        var buckets: [Date: [GalleryWork]] = [:]
        for work in works {
            let day = calendar.startOfDay(for: work.createdAt)
            buckets[day, default: []].append(work)
        }
        let sortedDays = buckets.keys.sorted(by: >)
        return sortedDays.map { day in
            GalleryDateGroup(
                id: String(Int(day.timeIntervalSince1970)),
                title: GalleryDateFormatting.groupTitle(for: day, now: now, calendar: calendar),
                works: buckets[day] ?? []
            )
        }
    }
}

struct GalleryCatalogSnapshot: Equatable {
    let totalCount: Int
    let imageCount: Int
    let videoCount: Int
    let audioCount: Int
    let filteredWorks: [GalleryWork]
    let groupedWorks: [GalleryDateGroup]
    let prewarmIDs: [String]
}

@MainActor
final class GalleryCatalogCache {
    private var lastWorks: [GalleryWork]? = nil
    private var lastFilter: GalleryMediaFilter? = nil
    private var lastWorkspaceFilterId: String? = nil
    private var lastQuery: String? = nil
    private var lastDayAnchor: Date? = nil
    private var cachedSnapshot: GalleryCatalogSnapshot? = nil
    private(set) var recomputeCount: Int = 0

    func snapshot(
        works: [GalleryWork],
        filter: GalleryMediaFilter,
        searchQuery: String,
        workspaceFilterId: String?,
        now: Date = Date(),
        calendar: Calendar = .current
    ) -> GalleryCatalogSnapshot {
        let normalizedQuery = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        let dayAnchor = calendar.startOfDay(for: now)
        if let cachedSnapshot,
           lastFilter == filter,
           lastWorkspaceFilterId == workspaceFilterId,
           lastQuery == normalizedQuery,
           lastDayAnchor == dayAnchor,
           lastWorks == works {
            return cachedSnapshot
        }
        recomputeCount += 1
        let built = Self.buildSnapshot(
            works: works,
            filter: filter,
            normalizedQuery: normalizedQuery,
            workspaceFilterId: workspaceFilterId,
            now: now,
            calendar: calendar
        )
        lastWorks = works
        lastFilter = filter
        lastWorkspaceFilterId = workspaceFilterId
        lastQuery = normalizedQuery
        lastDayAnchor = dayAnchor
        cachedSnapshot = built
        return built
    }

    static func buildSnapshot(
        works: [GalleryWork],
        filter: GalleryMediaFilter,
        normalizedQuery: String,
        workspaceFilterId: String?,
        now: Date = Date(),
        calendar: Calendar = .current
    ) -> GalleryCatalogSnapshot {
        var imageCount = 0
        var videoCount = 0
        var audioCount = 0
        var filtered: [GalleryWork] = []
        filtered.reserveCapacity(works.count)

        for work in works {
            // Missing context (for example, a dismissed picker) must never expose another server.
            guard work.provenance.workspaceId == workspaceFilterId else { continue }
            switch work.kind {
            case .image: imageCount += 1
            case .video: videoCount += 1
            case .audio: audioCount += 1
            }

            let matchesMedia: Bool
            switch filter {
            case .all: matchesMedia = true
            case .images: matchesMedia = work.kind == .image
            case .videos: matchesMedia = work.kind == .video
            case .audio: matchesMedia = work.kind == .audio
            }
            guard matchesMedia else { continue }

            if !normalizedQuery.isEmpty {
                let seedStr = work.resolvedSummary.seed.map(String.init) ?? ""
                let matched = work.label.localizedCaseInsensitiveContains(normalizedQuery)
                    || work.provenance.workflowTitle.localizedCaseInsensitiveContains(normalizedQuery)
                    || seedStr.contains(normalizedQuery)
                guard matched else { continue }
            }
            filtered.append(work)
        }

        // The grid and full-screen pager share chronological order. Keep source
        // order stable for siblings that arrived with the same timestamp.
        filtered.sort { $0.createdAt > $1.createdAt }
        let groups = GalleryDateGroup.sections(for: filtered, now: now, calendar: calendar)

        let scopedTotal = imageCount + videoCount + audioCount
        return GalleryCatalogSnapshot(
            totalCount: scopedTotal,
            imageCount: imageCount,
            videoCount: videoCount,
            audioCount: audioCount,
            filteredWorks: filtered,
            groupedWorks: groups,
            prewarmIDs: filtered.prefix(24).map(\.id)
        )
    }
}
