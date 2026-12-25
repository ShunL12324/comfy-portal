import XCTest
import AVFoundation
import SwiftUI
import UIKit
import UniformTypeIdentifiers
@testable import ComfyPortal

@MainActor
final class ComfyPortalGalleryViewerTests: XCTestCase {
    func testWorkPromptsFollowSavedNodeOrderWithoutShowingLinksOrSecrets() throws {
        let json = """
        {
          "12": {"class_type": "Text", "_meta": {"title": "Prompt"}, "inputs": {"text": "  last line  "}},
          "2": {"class_type": "Text", "_meta": {"title": "Prompt"}, "inputs": {"text": "first line"}},
          "3": {"class_type": "Text", "_meta": {"title": "Prompt"}, "inputs": {"text": ["2",0]}},
          "4": {"class_type": "Text", "_meta": {"title": "Other"}, "inputs": {"text": "   "}},
          "5": {"class_type": "Text", "_meta": {"title": "Note"}, "inputs": {"text": "password=mock"}}
        }
        """
        let workflow = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "ws", defaultTitle: "Study")
        XCTAssertEqual(WorkPromptEntry.all(in: workflow), [
            .init(id: "2", title: "Prompt · 1", text: "first line"),
            .init(id: "5", title: "Note", text: "Private input"),
            .init(id: "12", title: "Prompt · 3", text: "last line")
        ])
    }

    // MARK: - Gallery Catalog Cache, On-Demand Anchor Registry, Stable Video Player & Audio Session Recovery

    private func makeSampleWork(
        id: String,
        kind: MediaKind,
        label: String = "Render",
        workspace: String = "Studio",
        workflow: String = "Flux",
        seed: Int? = 42,
        createdAt: Date
    ) -> GalleryWork {
        GalleryWork(
            id: id,
            jobId: "job-\(id)",
            label: label,
            kind: kind,
            localFilename: "\(id).\(kind == .video ? "mp4" : (kind == .audio ? "wav" : "png"))",
            width: 512,
            height: 640,
            createdAt: createdAt,
            provenance: WorkProvenance(
                workspaceId: "ws-1",
                workspaceName: workspace,
                workspaceRemoved: false,
                workflowId: "wf-1",
                workflowTitle: workflow,
                origin: .workflow,
                seed: seed,
                steps: 20,
                cfg: 7.0,
                width: 512,
                height: 640
            ),
            frozenWorkflow: nil
        )
    }

    func testWorkflowCoverIndexRespectsServerCustomChoicesAndGalleryEdits() {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        var wf = WorkflowDocument(
            id: "wf-1", workspaceId: "ws-1", title: "Studio", source: .imported, nodes: [:],
            pinnedNodeIDs: [], bypassedNodeIDs: [], randomizeSeedNodeIDs: [], isFavorite: false,
            pinOrder: 0, isHidden: false, coverWorkId: nil, savedAt: Date()
        )
        var other = makeSampleWork(id: "other", kind: .image, createdAt: Date())
        other.provenance.workspaceId = "B"
        let old = makeSampleWork(id: "old", kind: .image, createdAt: Date())
        let new = makeSampleWork(id: "new", kind: .video, createdAt: Date())
        func filename() -> String? { store.latestCoverURL(for: wf)?.lastPathComponent }
        store.galleryWorks = [other]
        XCTAssertNil(filename())
        store.galleryWorks.append(makeSampleWork(id: "hum", kind: .audio, createdAt: Date()))
        XCTAssertNil(filename(), "A sound is not a picture")
        store.galleryWorks.removeLast()
        store.galleryWorks.append(contentsOf: [new, old])
        XCTAssertEqual(filename(), "new.mp4")
        wf.coverWorkId = old.id
        XCTAssertEqual(filename(), "old.png")
        store.galleryWorks.removeLast()
        XCTAssertEqual(filename(), "new.mp4")
        store.galleryWorks[1].localFilename = "updated.mp4"
        XCTAssertEqual(filename(), "updated.mp4")
        wf.coverImageFilename = "custom.jpg"
        XCTAssertEqual(filename(), "custom.jpg")
        wf.noCover = true
        XCTAssertNil(filename())
    }

    func testDeletedResultsComeBackInPlaceAndTheirFilesWaitForTheNotice() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let disk = PortalPersistence(directory: dir)
        let store = AppStore(persistence: disk, secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let file = try disk.saveMedia(data: Data("coast".utf8))
        var coast = makeSampleWork(id: "coast", kind: .image, createdAt: Date())
        coast.localFilename = file
        let studio = makeSampleWork(id: "studio", kind: .video, createdAt: Date())
        let dusk = makeSampleWork(id: "dusk", kind: .image, createdAt: Date())
        store.galleryWorks = [studio, coast, dusk]

        store.deleteGalleryWorks(ids: ["coast"])
        XCTAssertEqual(store.galleryWorks.map(\.id), ["studio", "dusk"])
        XCTAssertNotNil(store.toast?.undo)
        disk.flushPendingSaves()
        XCTAssertTrue(FileManager.default.fileExists(atPath: disk.mediaURL(for: file).path))
        store.undoToast()
        XCTAssertEqual(store.galleryWorks.map(\.id), ["studio", "coast", "dusk"])
        XCTAssertNil(store.toast)

        store.deleteGalleryWorks(ids: ["coast"])
        // The next notice settles the one before it.
        store.showToast("Saved to Photos")
        disk.flushPendingSaves()
        XCTAssertFalse(FileManager.default.fileExists(atPath: disk.mediaURL(for: file).path))
        store.undoToast()
        XCTAssertEqual(store.galleryWorks.map(\.id), ["studio", "dusk"])
    }

    func testLibraryChipContrastOnBothOpaqueFaces() {
        func luminance(_ color: Color, traits: UITraitCollection) -> CGFloat {
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, alpha: CGFloat = 0
            XCTAssertTrue(UIColor(color).resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: &alpha))
            XCTAssertEqual(alpha, 1, accuracy: 0.001)
            func linear(_ x: CGFloat) -> CGFloat {
                x <= 0.04045 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
        }
        for style in [UIUserInterfaceStyle.light, .dark] {
            for contrast in [UIAccessibilityContrast.normal, .high] {
                let traits = UITraitCollection { values in
                    values.userInterfaceStyle = style
                    values.accessibilityContrast = contrast
                }
                let colors = [(PortalTheme.ink, PortalTheme.canvas), (PortalTheme.canvas, PortalTheme.ink),
                              (PortalTheme.errorText, PortalTheme.canvas)]
                for (text, face) in colors {
                    let a = luminance(text, traits: traits)
                    let b = luminance(face, traits: traits)
                    XCTAssertGreaterThanOrEqual((max(a, b) + 0.05) / (min(a, b) + 0.05), 4.5)
                }
            }
        }
    }

    func testFilterChipsStayOnOneRowWithRoomForLargeTypeAndNarrowWindows() {
        let counts = LibraryFilterCounts(uploads: nil)
        func size(_ type: DynamicTypeSize, width: CGFloat) -> CGSize {
            let row = LibraryFilterChips(media: .constant(.videos), counts: counts)
                .dynamicTypeSize(type)
                .fixedSize(horizontal: false, vertical: true)
                .frame(width: width)
            return UIHostingController(rootView: row).sizeThatFits(in: CGSize(width: width, height: 600))
        }
        let standard = size(.large, width: 350)
        XCTAssertEqual(standard.height, PortalTheme.minTouchTarget, accuracy: 1)
        let narrow = size(.large, width: 230)
        XCTAssertEqual(narrow.height, standard.height, accuracy: 1)
        XCTAssertEqual(narrow.width, 230, accuracy: 1)
        let accessible = size(.accessibility5, width: 230)
        XCTAssertGreaterThanOrEqual(accessible.height, narrow.height)
        XCTAssertLessThan(accessible.height, 110)
    }

    func testLibraryMediaChipsKeepActiveAudioReachableAndScopeCountsToServer() {
        let image = makeSampleWork(id: "photo", kind: .image, createdAt: Date())
        var sound = makeSampleWork(id: "clip", kind: .audio, createdAt: Date())
        sound.provenance.workspaceId = "other"
        let library = LibrarySession()
        let items = [image, sound]
        let local = LibraryFilterCounts(generated: library.catalog(works: items, workspaceID: "ws-1"))
        XCTAssertEqual(local[.all], 1)
        XCTAssertEqual(local[.images], 1)
        XCTAssertEqual(local[.videos], 0)
        XCTAssertEqual(local.choices(including: .all), [.all, .images, .videos])
        XCTAssertEqual(local.choices(including: .audio), [.all, .images, .videos, .audio])
        let remote = LibraryFilterCounts(generated: library.catalog(works: items, workspaceID: "other"))
        XCTAssertEqual(remote[.all], 1)
        XCTAssertEqual(remote[.audio], 1)
        XCTAssertEqual(remote.choices(including: .images), [.all, .images, .videos, .audio])
    }

    func testLibraryWallKeepsMeasuredProportionsAndSortsAcrossDays() {
        let now = Date()
        var recent = makeSampleWork(id: "new", kind: .image, createdAt: now)
        recent.width = 900
        recent.height = 1600
        var older = makeSampleWork(id: "old", kind: .video, createdAt: now.addingTimeInterval(-90000))
        older.width = 1600
        older.height = 900
        let library = LibrarySession()
        let snapshot = library.catalog(works: [older, recent], workspaceID: "ws-1")
        XCTAssertEqual(snapshot.filteredWorks.map(\.id), ["new", "old"])
        XCTAssertEqual(GalleryWall.aspectRatio(for: recent), 9.0 / 16, accuracy: 0.001)
        XCTAssertEqual(GalleryWall.aspectRatio(for: older), 16.0 / 9, accuracy: 0.001)
        let wall = library.wall(for: snapshot, width: 370, target: 176)
        XCTAssertEqual(wall.days.map(\.count), [1, 1])
        XCTAssertEqual(wall.rowID(for: "old"), "old")
        XCTAssertNil(wall.rowID(for: "missing"))
    }

    func testSaveToPhotosRequiresANonemptySelectionOfImagesOrVideos() {
        let image = makeSampleWork(id: "a", kind: .image, createdAt: Date())
        let video = makeSampleWork(id: "b", kind: .video, createdAt: Date())
        let audio = makeSampleWork(id: "c", kind: .audio, createdAt: Date())
        XCTAssertFalse(GallerySelectionPolicy(works: []).canSave)
        XCTAssertTrue(GallerySelectionPolicy(works: [image]).canSave)
        XCTAssertTrue(GallerySelectionPolicy(works: [video]).canSave)
        XCTAssertTrue(GallerySelectionPolicy(works: [image, video]).canSave)
        XCTAssertFalse(GallerySelectionPolicy(works: [image, audio]).canSave)
        XCTAssertFalse(GallerySelectionPolicy(works: [audio]).canSave)
    }

    func testGalleryLinkOnlyOpensAnOutputFromTheActiveServer() {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let work = makeSampleWork(id: "item", kind: .image, createdAt: Date())
        store.openGallery(work: work)
        XCTAssertNil(store.galleryRequest)
        let workspace = Workspace(id: "ws-1", name: "Studio", connectionId: "local", section: .agent,
                                  recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.workspaces = [workspace]
        store.activeWorkspaceId = workspace.id
        var other = work
        other.provenance.workspaceId = "another"
        store.openGallery(work: other)
        XCTAssertNil(store.galleryRequest)
        XCTAssertEqual(store.activeWorkspace?.section, .agent)
        store.openGallery(work: work)
        XCTAssertEqual(store.activeWorkspace?.section, .gallery)
        XCTAssertEqual(store.activeRoute, .home)
        XCTAssertEqual(store.galleryRequest, GalleryRequest(workID: work.id, workspaceID: workspace.id))
        XCTAssertFalse(AgentComposerFocusPolicy.isAgentForegroundActive(
            workspaceSection: .gallery, activeRoute: store.activeRoute, hasActiveRunSession: false
        ))
    }

    func testNodeSourcesUseCompatibleLocalPicker() {
        XCTAssertEqual(NodeMediaSource.choices(for: .image), [.server, .photos, .gallery])
        XCTAssertEqual(NodeMediaSource.choices(for: .video), [.server, .photos, .gallery])
        XCTAssertEqual(NodeMediaSource.choices(for: .audio), [.server, .gallery])
        XCTAssertTrue(NodeMediaKind.audio.acceptedFileTypes.contains(.audio))
        XCTAssertFalse(NodeMediaKind.audio.acceptedFileTypes.contains(.movie))
        XCTAssertTrue(NodeMediaKind.video.acceptedFileTypes.contains(.movie))
        XCTAssertEqual(NodeMediaKind.image.acceptedFileTypes, [.image])
    }

    func testNodeMediaStagingOwnsOnlyCopiesAndPreservesAlpha() throws {
        let original = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).png")
        defer { try? FileManager.default.removeItem(at: original) }
        let data = UIGraphicsImageRenderer(size: CGSize(width: 3, height: 3)).pngData { _ in }
        try data.write(to: original)
        let borrowed = NodeMediaFile(url: original, name: "sample.png", kind: .image)
        borrowed.cleanup()
        XCTAssertEqual(try Data(contentsOf: original), data)
        let imported = try NodeMediaFile.importFile(original, kind: .image)
        XCTAssertNotEqual(imported.url, original)
        XCTAssertEqual(imported.name, original.lastPathComponent)
        XCTAssertEqual(imported.mime, "image/png")
        XCTAssertTrue(imported.ownsTempFile)
        imported.cleanup()
        XCTAssertFalse(FileManager.default.fileExists(atPath: imported.url.path))
        XCTAssertEqual(try Data(contentsOf: original), data)
        let photo = try NodeMediaFile.image(data: data)
        XCTAssertEqual(try Data(contentsOf: photo.url), data)
        photo.cleanup()
        XCTAssertFalse(FileManager.default.fileExists(atPath: photo.url.path))
        try Data().write(to: original)
        XCTAssertThrowsError(try NodeMediaFile.importFile(original, kind: .image))
    }

    func testSharedMaskAndPhotoPreserveBytesAndCorrectMislabeledFilename() throws {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 12, height: 6))
        let mask = renderer.pngData { context in
            UIColor(white: 0.5, alpha: 0.4).setFill()
            context.fill(CGRect(x: 0, y: 0, width: 6, height: 6))
        }
        let shared = try NodeMediaFile.image(data: mask, name: "masks/feather.jpg")
        let photo = try NodeMediaFile.image(data: mask)
        defer { shared.cleanup(); photo.cleanup() }
        XCTAssertEqual(shared.name, "feather.png")
        XCTAssertEqual(shared.mime, "image/png")
        XCTAssertEqual(try Data(contentsOf: shared.url), mask)
        XCTAssertEqual(try Data(contentsOf: photo.url), mask)

        let jpeg = renderer.jpegData(withCompressionQuality: 0.85) { _ in }
        let original = try NodeMediaFile.image(data: jpeg, name: "studio.jpeg")
        defer { original.cleanup() }
        XCTAssertEqual(original.mime, "image/jpeg")
        XCTAssertEqual(try Data(contentsOf: original.url), jpeg)
        XCTAssertThrowsError(try NodeMediaFile.image(data: Data([0, 1, 2]), name: "not-a-photo.png"))
    }

    func testLibraryScopeAndServerChangeKeepSourcesSeparate() {
        let current = makeSampleWork(id: "current", kind: .image, label: "Studio image", createdAt: Date())
        var other = makeSampleWork(id: "other", kind: .video, label: "Travel", createdAt: Date())
        other.provenance.workspaceId = "ws-2"
        let works = [current, other]
        let library = LibrarySession()
        XCTAssertEqual(library.catalog(works: works, workspaceID: "ws-1").filteredWorks.map(\.id), ["current"])
        library.generatedQuery = "travel"
        library.mediaFilter = .videos
        XCTAssertTrue(library.catalog(works: works, workspaceID: "ws-1").filteredWorks.isEmpty)
        library.show(current)
        library.changeServer()
        XCTAssertNil(library.viewingWork)
        XCTAssertNil(library.activeViewingID)
        XCTAssertEqual(library.generatedQuery, "")
        XCTAssertEqual(library.mediaFilter, .all)
        XCTAssertEqual(library.catalog(works: works, workspaceID: "ws-2").filteredWorks.map(\.id), ["other"])
    }

    func testLibraryFocusRejectsAStaleRequestAndRevealsOnlyLocalResults() {
        let library = LibrarySession()
        library.generatedQuery = "old filter"
        library.mediaFilter = .audio
        library.open(.init(workID: "work", workspaceID: "ws-2"), workspaceID: "ws-1")
        XCTAssertNil(library.focusID)
        XCTAssertEqual(library.generatedQuery, "old filter")
        XCTAssertEqual(library.mediaFilter, .audio)
        library.open(.init(workID: "local", workspaceID: "ws-1"), workspaceID: "ws-1")
        XCTAssertEqual(library.focusID, "local")
        XCTAssertTrue(library.generatedQuery.isEmpty)
        XCTAssertEqual(library.mediaFilter, .all)
        library.changeServer()
        XCTAssertNil(library.focusID)
    }

    func testGalleryCatalogCacheReusesSnapshotAndStaticDateFormatters() {
        XCTAssertTrue(GalleryDateFormatting.sameYearFormatter === GalleryDateFormatting.sameYearFormatter)
        XCTAssertTrue(GalleryDateFormatting.crossYearFormatter === GalleryDateFormatting.crossYearFormatter)

        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        let now = cal.date(from: DateComponents(year: 2026, month: 12, day: 16, hour: 10))!
        let yesterday = cal.date(byAdding: .day, value: -1, to: now)!
        let sameYear = cal.date(from: DateComponents(year: 2026, month: 5, day: 3, hour: 12))!
        let prevYear = cal.date(from: DateComponents(year: 2025, month: 11, day: 20, hour: 12))!

        XCTAssertEqual(GalleryDateFormatting.groupTitle(for: now, now: now, calendar: cal), "Today")
        XCTAssertEqual(GalleryDateFormatting.groupTitle(for: yesterday, now: now, calendar: cal), "Yesterday")
        XCTAssertEqual(
            GalleryDateFormatting.groupTitle(for: sameYear, now: now, calendar: cal),
            GalleryDateFormatting.sameYearFormatter.string(from: sameYear)
        )
        XCTAssertEqual(
            GalleryDateFormatting.groupTitle(for: prevYear, now: now, calendar: cal),
            GalleryDateFormatting.crossYearFormatter.string(from: prevYear)
        )

        let works = [
            makeSampleWork(id: "w1", kind: .image, label: "Portrait", seed: 101, createdAt: now),
            makeSampleWork(id: "w2", kind: .video, label: "Motion", seed: 202, createdAt: yesterday),
            makeSampleWork(id: "w3", kind: .audio, label: "Voice", seed: 303, createdAt: prevYear),
            makeSampleWork(id: "w4", kind: .image, label: "Landscape", seed: 404, createdAt: now)
        ]

        let cache = GalleryCatalogCache()
        let first = cache.snapshot(works: works, filter: .all, searchQuery: "", workspaceFilterId: "ws-1", now: now, calendar: cal)
        XCTAssertEqual(cache.recomputeCount, 1)
        XCTAssertEqual(first.totalCount, 4)
        XCTAssertEqual(first.imageCount, 2)
        XCTAssertEqual(first.videoCount, 1)
        XCTAssertEqual(first.audioCount, 1)
        XCTAssertEqual(first.filteredWorks.count, 4)
        XCTAssertEqual(first.groupedWorks.map(\.title), ["Today", "Yesterday", GalleryDateFormatting.crossYearFormatter.string(from: prevYear)])
        XCTAssertEqual(first.groupedWorks[0].works.map(\.id), ["w1", "w4"])

        // Repeated reads with unchanged inputs & whitespace-equivalent query must reuse cached snapshot
        let repeat1 = cache.snapshot(works: works, filter: .all, searchQuery: "", workspaceFilterId: "ws-1", now: now, calendar: cal)
        let repeat2 = cache.snapshot(works: works, filter: .all, searchQuery: "   ", workspaceFilterId: "ws-1", now: now, calendar: cal)
        XCTAssertEqual(cache.recomputeCount, 1)
        XCTAssertEqual(repeat1, first)
        XCTAssertEqual(repeat2, first)

        // Changing media filter recomputes filtered/grouped while preserving total category counts
        let videosOnly = cache.snapshot(works: works, filter: .videos, searchQuery: "", workspaceFilterId: "ws-1", now: now, calendar: cal)
        XCTAssertEqual(cache.recomputeCount, 2)
        XCTAssertEqual(videosOnly.imageCount, 2)
        XCTAssertEqual(videosOnly.videoCount, 1)
        XCTAssertEqual(videosOnly.filteredWorks.map(\.id), ["w2"])

        // Changing search query recomputes and matches seed
        let seedMatch = cache.snapshot(works: works, filter: .all, searchQuery: "404", workspaceFilterId: "ws-1", now: now, calendar: cal)
        XCTAssertEqual(cache.recomputeCount, 3)
        XCTAssertEqual(seedMatch.filteredWorks.map(\.id), ["w4"])

        // Mutating works recomputes
        let updatedWorks = Array(works.dropLast())
        let afterDelete = cache.snapshot(works: updatedWorks, filter: .all, searchQuery: "", workspaceFilterId: "ws-1", now: now, calendar: cal)
        XCTAssertEqual(cache.recomputeCount, 4)
        XCTAssertEqual(afterDelete.totalCount, 3)
        XCTAssertEqual(afterDelete.imageCount, 1)
    }

    func testAudioPreviewReadsBothChannelsAndKeepsTheLastPartialWindow() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".caf")
        defer { try? FileManager.default.removeItem(at: url) }
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 44_100, channels: 2))
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 101))
        buffer.frameLength = 101
        let samples = try XCTUnwrap(buffer.floatChannelData)
        for frame in 0..<101 {
            samples[0][frame] = 0
            samples[1][frame] = 0
        }
        samples[0][25] = -0.25
        samples[1][50] = 0.5
        samples[0][100] = 0.125
        do {
            let file = try AVAudioFile(forWriting: url, settings: format.settings)
            try file.write(from: buffer)
        }
        let levels = await GalleryAudioLevels.sample(url, bars: 4)
        XCTAssertEqual(levels, [0, 0.5, 1, 0.25])
        let missing = await GalleryAudioLevels.sample(url.appendingPathExtension("missing"))
        XCTAssertTrue(missing.isEmpty)
    }

    func testAudioPreviewPlayerDeactivatesAudioSessionWithNotifyOthersOnStopAndRelease() {
        var activateCount = 0
        var deactivateCount = 0
        let session = AudioSessionController(
            activate: { then in activateCount += 1; then() },
            deactivateWithNotifyOthers: { deactivateCount += 1 }
        )

        let url = URL(fileURLWithPath: "/tmp/audio-preview-test.wav")

        // 1) Duration probe path (never calls play()): stopAndRelease must NOT disturb external audio session
        let probePlayer = AVAudioPreviewPlayer(url: url, headers: [:], audioSession: session)
        probePlayer.isMuted = true
        probePlayer.stopAndRelease()
        XCTAssertEqual(activateCount, 0)
        XCTAssertEqual(deactivateCount, 0)

        // 2) Active playback path: play() activates, stopAndRelease() deactivates once with notifyOthersOnDeactivation
        let previewPlayer = AVAudioPreviewPlayer(url: url, headers: [:], audioSession: session)
        previewPlayer.play()
        XCTAssertEqual(activateCount, 1)
        XCTAssertEqual(deactivateCount, 0)

        previewPlayer.stopAndRelease()
        XCTAssertEqual(deactivateCount, 1)

        // Repeated stopAndRelease is idempotent
        previewPlayer.stopAndRelease()
        XCTAssertEqual(deactivateCount, 1)
    }
}
