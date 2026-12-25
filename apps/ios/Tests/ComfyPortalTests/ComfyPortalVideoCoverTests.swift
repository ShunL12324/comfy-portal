import Foundation
import XCTest
@testable import ComfyPortal

/// Video covers — recognising them, old records still decoding, poster frames written once and the
/// Home glow sampling the poster through the cache.
final class ComfyPortalVideoCoverTests: XCTestCase {
    private var tempDir: URL!

    override func setUp() {
        super.setUp()
        tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-362-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: tempDir)
        super.tearDown()
    }

    // MARK: Cover type

    func testVideoCoversAreRecognisedByTheirFile() {
        XCTAssertTrue(PortalVideoCover.isVideo(URL(fileURLWithPath: "/tmp/a.mp4")))
        XCTAssertTrue(PortalVideoCover.isVideo(URL(fileURLWithPath: "/tmp/a.MOV")))
        XCTAssertTrue(PortalVideoCover.isVideo(filename: "ComfyUI_00012_.webm"))
        XCTAssertFalse(PortalVideoCover.isVideo(URL(fileURLWithPath: "/tmp/a.png")))
        XCTAssertFalse(PortalVideoCover.isVideo(filename: "cover.jpg"))
        XCTAssertFalse(PortalVideoCover.isVideo(nil as URL?))
    }

    private func document(cover: String?) -> WorkflowDocument {
        WorkflowDocument(
            id: "wf-362", workspaceId: "ws", title: "Loop", source: .imported,
            nodes: [:], pinnedNodeIDs: [], bypassedNodeIDs: [], randomizeSeedNodeIDs: [],
            isFavorite: false, pinOrder: 0, isHidden: false, coverWorkId: nil, savedAt: Date(timeIntervalSince1970: 1_700_000_000)
        )
    }

    func testVideoCoverSurvivesEncodingAndOldRecordsStillDecode() throws {
        var doc = document(cover: nil)
        doc.coverImageFilename = "clip.mov"
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601

        let data = try encoder.encode(doc)
        let roundTrip = try decoder.decode(WorkflowDocument.self, from: data)
        XCTAssertEqual(roundTrip.coverImageFilename, "clip.mov")
        XCTAssertTrue(PortalVideoCover.isVideo(filename: roundTrip.coverImageFilename))

        // A record written before covers could be videos (no custom cover fields at all).
        var legacy = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        legacy.removeValue(forKey: "coverImageFilename")
        legacy.removeValue(forKey: "noCover")
        let old = try decoder.decode(WorkflowDocument.self, from: JSONSerialization.data(withJSONObject: legacy))
        XCTAssertNil(old.coverImageFilename)
        XCTAssertFalse(old.noCover)
        XCTAssertFalse(PortalVideoCover.isVideo(filename: old.coverImageFilename))
    }

    // MARK: Poster frames

    /// One-second 64×64 H.264 clips (12 frames), each filled with one colour and encoded ahead of time with
    /// ffmpeg. Encoding them here made these tests wait on the Mac's video encoder, which timed out under load.
    private enum Clip: String {
        /// #DE5118
        case orange = """
        AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMybW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAA
        AAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAoF0cmFrAAAAXHRraGQAAAAD
        AAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAABAAAAAAAAk
        ZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAH5bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAwAAAAMABVxAAAAAAALWhkbHIAAAAA
        AAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABpG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAA
        AQAAAAx1cmwgAAAAAQAAAWRzdGJsAAAAvHN0c2QAAAAAAAAAAQAAAKxhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAQABIAAAASAAAAAAA
        AAABDExhdmMgbGlieDI2NAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAMmF2Y0MBQsAK/+EAGmdCwArZBCbAWoEBAKAAAAMAIAAAAwMB4kTJAQAF
        aMuDyyAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAAEiAAAAAAAAAAYc3R0cwAAAAAAAAABAAAADAAABAAAAAAUc3RzcwAAAAAAAAABAAAA
        AQAAABxzdHNjAAAAAAAAAAEAAAABAAAADAAAAAEAAABEc3RzegAAAAAAAAAAAAAADAAAACMAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAA
        CgAAAAoAAAAKAAAACgAAABRzdGNvAAAAAAAAAAEAAANiAAAAPXVkdGEAAAA1bWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAA
        AAAAAAAIaWxzdAAAAAhmcmVlAAAAmW1kYXQAAAAfZYiEDvEYoAAi4xwABGrjgACVtJycnXXXXXXXXXXXXgAAAAZBmjgd4RgAAAAGQZpUB3hGAAAA
        BkGaYDvCMAAAAAZBmoA7wjAAAAAGQZqgO8IwAAAABkGawDvCMAAAAAZBmuA7wjAAAAAGQZsAO8IwAAAABkGbIDvCMAAAAAZBm0A3wjAAAAAGQZtg
        M8Iw
        """
        /// #1448DD
        case blue = """
        AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMybW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAA
        AAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAoF0cmFrAAAAXHRraGQAAAAD
        AAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAABAAAAAAAAk
        ZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAH5bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAwAAAAMABVxAAAAAAALWhkbHIAAAAA
        AAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABpG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAA
        AQAAAAx1cmwgAAAAAQAAAWRzdGJsAAAAvHN0c2QAAAAAAAAAAQAAAKxhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAQABIAAAASAAAAAAA
        AAABDExhdmMgbGlieDI2NAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAMmF2Y0MBQsAK/+EAGmdCwArZBCbAWoEBAKAAAAMAIAAAAwMB4kTJAQAF
        aMuDyyAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAAEiAAAAAAAAAAYc3R0cwAAAAAAAAABAAAADAAABAAAAAAUc3RzcwAAAAAAAAABAAAA
        AQAAABxzdHNjAAAAAAAAAAEAAAABAAAADAAAAAEAAABEc3RzegAAAAAAAAAAAAAADAAAACMAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAA
        CgAAAAoAAAAKAAAACgAAABRzdGNvAAAAAAAAAAEAAANiAAAAPXVkdGEAAAA1bWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAA
        AAAAAAAIaWxzdAAAAAhmcmVlAAAAmW1kYXQAAAAfZYiEDvEYoAAnKxwABMIjgACJXJycnXXXXXXXXXXXXgAAAAZBmjgd4RgAAAAGQZpUB3hGAAAA
        BkGaYDvCMAAAAAZBmoA7wjAAAAAGQZqgO8IwAAAABkGawDvCMAAAAAZBmuA7wjAAAAAGQZsAO8IwAAAABkGbIDvCMAAAAAZBm0A3wjAAAAAGQZtg
        M8Iw
        """
        /// #389C7A
        case green = """
        AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMybW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAA
        AAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAoF0cmFrAAAAXHRraGQAAAAD
        AAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAABAAAAAAAAk
        ZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAH5bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAwAAAAMABVxAAAAAAALWhkbHIAAAAA
        AAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABpG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAA
        AQAAAAx1cmwgAAAAAQAAAWRzdGJsAAAAvHN0c2QAAAAAAAAAAQAAAKxhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAQABIAAAASAAAAAAA
        AAABDExhdmMgbGlieDI2NAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAMmF2Y0MBQsAK/+EAGmdCwArZBCbAWoEBAKAAAAMAIAAAAwMB4kTJAQAF
        aMuDyyAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAAEaAAAAAAAAAAYc3R0cwAAAAAAAAABAAAADAAABAAAAAAUc3RzcwAAAAAAAAABAAAA
        AQAAABxzdHNjAAAAAAAAAAEAAAABAAAADAAAAAEAAABEc3RzegAAAAAAAAAAAAAADAAAAB8AAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAA
        CgAAAAoAAAAKAAAACgAAABRzdGNvAAAAAAAAAAEAAANiAAAAPXVkdGEAAAA1bWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAA
        AAAAAAAIaWxzdAAAAAhmcmVlAAAAlW1kYXQAAAAbZYiEDvEccAAQFY4AAjnycnJ1111111111114AAAABkGaOB3hGAAAAAZBmlQHeEYAAAAGQZpg
        O8IwAAAABkGagDvCMAAAAAZBmqA7wjAAAAAGQZrAO8IwAAAABkGa4DvCMAAAAAZBmwA7wjAAAAAGQZsgO8IwAAAABkGbQDfCMAAAAAZBm2AzwjA=
        """
        /// #B86C3E
        case copper = """
        AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMybW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAA
        AAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAoF0cmFrAAAAXHRraGQAAAAD
        AAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAABAAAAAAAAk
        ZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAH5bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAwAAAAMABVxAAAAAAALWhkbHIAAAAA
        AAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABpG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAA
        AQAAAAx1cmwgAAAAAQAAAWRzdGJsAAAAvHN0c2QAAAAAAAAAAQAAAKxhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAQABIAAAASAAAAAAA
        AAABDExhdmMgbGlieDI2NAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAMmF2Y0MBQsAK/+EAGmdCwArZBCbAWoEBAKAAAAMAIAAAAwMB4kTJAQAF
        aMuDyyAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAAEiAAAAAAAAAAYc3R0cwAAAAAAAAABAAAADAAABAAAAAAUc3RzcwAAAAAAAAABAAAA
        AQAAABxzdHNjAAAAAAAAAAEAAAABAAAADAAAAAEAAABEc3RzegAAAAAAAAAAAAAADAAAACMAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAA
        CgAAAAoAAAAKAAAACgAAABRzdGNvAAAAAAAAAAEAAANiAAAAPXVkdGEAAAA1bWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAA
        AAAAAAAIaWxzdAAAAAhmcmVlAAAAmW1kYXQAAAAfZYiEDvEYoAAhKxwABEhjgACLhJycnXXXXXXXXXXXXgAAAAZBmjgd4RgAAAAGQZpUB3hGAAAA
        BkGaYDvCMAAAAAZBmoA7wjAAAAAGQZqgO8IwAAAABkGawDvCMAAAAAZBmuA7wjAAAAAGQZsAO8IwAAAABkGbIDvCMAAAAAZBm0A3wjAAAAAGQZtg
        M8Iw
        """
        /// #289696
        case teal = """
        AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMybW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAA
        AAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAoF0cmFrAAAAXHRraGQAAAAD
        AAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAABAAAAAAAAk
        ZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAH5bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAwAAAAMABVxAAAAAAALWhkbHIAAAAA
        AAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABpG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAA
        AQAAAAx1cmwgAAAAAQAAAWRzdGJsAAAAvHN0c2QAAAAAAAAAAQAAAKxhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAQABIAAAASAAAAAAA
        AAABDExhdmMgbGlieDI2NAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAMmF2Y0MBQsAK/+EAGmdCwArZBCbAWoEBAKAAAAMAIAAAAwMB4kTJAQAF
        aMuDyyAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAAEiAAAAAAAAAAYc3R0cwAAAAAAAAABAAAADAAABAAAAAAUc3RzcwAAAAAAAAABAAAA
        AQAAABxzdHNjAAAAAAAAAAEAAAABAAAADAAAAAEAAABEc3RzegAAAAAAAAAAAAAADAAAACMAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAA
        CgAAAAoAAAAKAAAACgAAABRzdGNvAAAAAAAAAAEAAANiAAAAPXVkdGEAAAA1bWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAA
        AAAAAAAIaWxzdAAAAAhmcmVlAAAAmW1kYXQAAAAfZYiEDvEYoAAgUxwABBOjgACQrJycnXXXXXXXXXXXXgAAAAZBmjgd4RgAAAAGQZpUB3hGAAAA
        BkGaYDvCMAAAAAZBmoA7wjAAAAAGQZqgO8IwAAAABkGawDvCMAAAAAZBmuA7wjAAAAAGQZsAO8IwAAAABkGbIDvCMAAAAAZBm0A3wjAAAAAGQZtg
        M8Iw
        """
    }

    private func makeVideo(named name: String, _ clip: Clip) throws -> URL {
        let url = tempDir.appendingPathComponent(name)
        let data = try XCTUnwrap(Data(base64Encoded: clip.rawValue, options: .ignoreUnknownCharacters))
        try data.write(to: url)
        return url
    }

    func testGalleryPosterSharesRenderingAndInvalidatesAfterSameNameReplacement() async throws {
        let name = "\(UUID().uuidString).mp4"
        let video = try makeVideo(named: name, .orange)
        defer { GalleryVideoPreview.remove(for: video) }
        let first = try XCTUnwrap(GalleryVideoPreview.Source(video))
        async let page = GalleryVideoPreview.load(for: first)
        async let tile = GalleryVideoPreview.load(for: first)
        let (pageValue, tileValue) = await (page, tile)
        let original = try XCTUnwrap(pageValue)
        XCTAssertTrue(original === tileValue)
        XCTAssertNotNil(original.image)
        XCTAssertNotNil(original.duration)
        let disk = GalleryVideoPreview.cacheURL(for: video)
        let stored = try Data(contentsOf: disk)
        let firstJPEG = try XCTUnwrap(original.image?.jpegData(compressionQuality: 0.65))

        try FileManager.default.removeItem(at: video)
        XCTAssertNil(GalleryVideoPreview.cached(for: video))
        _ = try makeVideo(named: name, .blue)
        let second = try XCTUnwrap(GalleryVideoPreview.Source(video))
        XCTAssertNotEqual(first, second)
        XCTAssertNil(GalleryVideoPreview.cached(for: second))
        let updated = await GalleryVideoPreview.load(for: second)
        let replacement = try XCTUnwrap(updated)
        XCTAssertFalse(original === replacement)
        XCTAssertNotEqual(try XCTUnwrap(replacement.image?.jpegData(compressionQuality: 0.65)), firstJPEG)
        XCTAssertNotEqual(try Data(contentsOf: disk), stored)
        XCTAssertTrue(GalleryVideoPreview.cached(for: video) === replacement)
        GalleryVideoPreview.remove(for: video)
        XCTAssertFalse(FileManager.default.fileExists(atPath: disk.path))
        XCTAssertNil(GalleryVideoPreview.cached(for: video))
    }

    func testAssetPosterAndDurationProbeCanReuseTheSameMovie() async throws {
        let video = try makeVideo(named: "probe.mp4", .green)
        let key = UUID().uuidString
        defer { NodeMediaPreviewCache.shared.removeImage(forKey: key) }
        let first = await NodeVideoPosterLoader.preview(url: video, headers: [:], cacheKey: key, readDuration: true)
        XCTAssertNotNil(first.image)
        XCTAssertGreaterThan(try XCTUnwrap(first.duration), 0)
        try FileManager.default.removeItem(at: video)
        let repeated = await NodeVideoPosterLoader.preview(url: video, headers: [:], cacheKey: key, readDuration: true)
        XCTAssertTrue(repeated.image === first.image)
        XCTAssertEqual(repeated.duration, first.duration)
    }

    func testPosterIsWrittenOnceAndReused() async throws {
        let video = try makeVideo(named: "copper.mp4", .copper)
        PortalVideoPoster.remove(for: video)
        XCTAssertNil(PortalVideoPoster.cachedPoster(for: video))

        let poster = await PortalVideoPoster.poster(for: video)
        let first = try XCTUnwrap(poster)
        XCTAssertTrue(FileManager.default.fileExists(atPath: first.path))
        XCTAssertEqual(PortalVideoPoster.cachedPoster(for: video), first)
        let written = try FileManager.default.attributesOfItem(atPath: first.path)[.modificationDate] as? Date

        let again = await PortalVideoPoster.poster(for: video)
        XCTAssertEqual(again, first)
        let stillWritten = try FileManager.default.attributesOfItem(atPath: first.path)[.modificationDate] as? Date
        XCTAssertEqual(written, stillWritten, "the cached poster is reused, not rendered again")

        PortalVideoPoster.remove(for: video)
        XCTAssertNil(PortalVideoPoster.cachedPoster(for: video))
    }

    func testLightReadsTheVideoPosterThroughTheCache() async throws {
        let video = try makeVideo(named: "teal.mp4", .teal)
        PortalVideoPoster.remove(for: video)
        XCTAssertNil(PortalPalette.cached(for: video))
        let sampled = await PortalPalette.of(video)
        let light = try XCTUnwrap(sampled)
        let lead = try XCTUnwrap(light.tones.first)
        XCTAssertLessThan(lead.a, 0)
        XCTAssertGreaterThan(lead.chroma, 0.05)
        XCTAssertNotNil(PortalVideoPoster.cachedPoster(for: video), "the poster frame was written for sampling")

        // The second lookup is answered from the cache: with the poster gone it is not written again.
        PortalVideoPoster.remove(for: video)
        let cached = await PortalPalette.of(video)
        XCTAssertEqual(cached, light)
        XCTAssertEqual(PortalPalette.cached(for: video), light)
        XCTAssertNil(PortalVideoPoster.cachedPoster(for: video))
    }

    func testNonVideoFileHasNoPoster() async throws {
        let bogus = tempDir.appendingPathComponent("broken.mp4")
        try Data("not a movie".utf8).write(to: bogus)
        let poster = await PortalVideoPoster.poster(for: bogus)
        XCTAssertNil(poster)
    }
}
