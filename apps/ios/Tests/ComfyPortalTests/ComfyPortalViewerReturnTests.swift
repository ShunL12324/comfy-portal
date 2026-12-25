import SwiftUI
import UIKit
import XCTest
@testable import ComfyPortal

/// A picture goes back to the tile it belongs to. The real pages are laid out, and the last frame of the flight
/// is held against the tile.
@MainActor
final class ComfyPortalViewerReturnTests: XCTestCase {
    private var directory: URL!
    private var store: AppStore!
    private var window: UIWindow!

    override func setUp() async throws {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent("return-\(UUID().uuidString)", isDirectory: true)
        store = AppStore(persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        store.connections = [ServerConnection(id: "c", name: "Studio", host: "127.0.0.1:9", useSSL: false, online: false, hasToken: false, revision: 1)]
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        window = UIWindow(windowScene: scene)
        PortalClock.shared.isManual = true
    }

    override func tearDown() async throws {
        PortalClock.shared.isManual = false
        window.isHidden = true
        window = nil
        store = nil
        try? FileManager.default.removeItem(at: directory)
    }

    private func use(_ section: WorkspaceSection) -> Workspace {
        let workspace = Workspace(id: "w", name: "Studio", connectionId: "c", section: section, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.workspaces = [workspace]
        store.activeWorkspaceId = workspace.id
        return workspace
    }

    private func wait(_ seconds: TimeInterval = 0.05) {
        window.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(seconds))
    }

    private func find<Found: UIView>(_ type: Found.Type, in view: UIView) -> Found? {
        (view as? Found) ?? view.subviews.lazy.compactMap { self.find(type, in: $0) }.first
    }

    private func image(_ size: CGSize) -> Data {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.6) {
            UIColor.systemTeal.setFill()
            $0.fill(CGRect(origin: .zero, size: size))
        }
    }

    private static let sizes = [
        CGSize(width: 960, height: 540), CGSize(width: 540, height: 960), CGSize(width: 640, height: 800), CGSize(width: 700, height: 700)
    ]

    /// A page of tiles between its controls, and what a tap on one of them does.
    private struct Page {
        let list: UIScrollView, places: TilePlaces
        let open: (String) -> Void
        let isOpen: () -> Bool
    }

    private func show(_ page: some View) throws -> UIScrollView {
        window.rootViewController = UIHostingController(rootView: page
            .environment(\.portalLayout, PortalLayoutMetrics(width: window.bounds.width, height: window.bounds.height))
            .environmentObject(store).environmentObject(store.generationLive).environmentObject(store.connectionLive))
        window.makeKeyAndVisible()
        wait(0.4)
        return try XCTUnwrap(find(UIScrollView.self, in: window))
    }

    private struct Trip {
        /// The tile before, when it was tapped, and after, when the picture is back.
        let before: CGRect?, after: CGRect
        /// The picture in the last frame of its way back.
        let landed: CGRect
    }

    /// Opens a picture, looks at it for some frames, and follows it back.
    private func trip(_ id: String, on page: Page, frames: Int = 90) throws -> Trip {
        let before = page.places.frame(of: id)
        page.open(id)
        wait()
        for _ in 0..<frames { PortalClock.shared.advance(1.0 / 60) }
        wait(0.1)
        let canvas = try XCTUnwrap(find(ViewerCanvasView.self, in: window))
        XCTAssertGreaterThan(try XCTUnwrap(canvas.visibleFrame).width, before?.width ?? 200, "It has grown")
        canvas.onClose()
        var landed = CGRect.zero
        for _ in 0..<150 where page.isOpen() {
            PortalClock.shared.advance(1.0 / 60)
            wait(0.004)
            if page.isOpen(), let frame = canvas.visibleFrame { landed = canvas.convert(frame, to: nil) }
        }
        XCTAssertFalse(page.isOpen())
        wait()
        return Trip(before: before, after: try XCTUnwrap(page.places.frame(of: id), id), landed: landed)
    }

    private func assertEqual(_ a: CGRect, _ b: CGRect, _ note: String, within tolerance: CGFloat = 1, line: UInt = #line) {
        let off = max(abs(a.minX - b.minX), abs(a.minY - b.minY), abs(a.width - b.width), abs(a.height - b.height))
        XCTAssertLessThanOrEqual(off, tolerance, "\(note): \(a) is not \(b)", line: line)
    }

    /// What holds for every page of tiles. All of `whole` can be seen when the page stands at `y`.
    private func check(_ page: Page, whole: [String], scrolledTo y: CGFloat, half: String, far: String) throws {
        page.list.setContentOffset(CGPoint(x: 0, y: y), animated: false)
        wait(0.1)
        for id in whole {
            XCTAssertNil(page.places.edge(for: id), id)
            let trip = try trip(id, on: page)
            assertEqual(trip.landed, trip.after, "\(id) lands on its tile")
            assertEqual(trip.after, try XCTUnwrap(trip.before), "\(id) is where it was tapped", within: 0.1)
            XCTAssertEqual(page.list.contentOffset.y, y, accuracy: 0.1, "The list stays")
        }
        // Half of it lies under the search field, or under the dock. The page moves just as far as it has to.
        let inset = page.list.adjustedContentInset, foot = page.list.frame.height - inset.bottom
        for (controls, edge) in [(inset.top, UnitPoint.top), (foot, .bottom)] {
            page.list.contentOffset.y += try XCTUnwrap(page.places.frame(of: half)).midY - controls
            wait(0.1)
            XCTAssertEqual(page.places.edge(for: half), edge)
            // Closed again at once, while the page can still be seen: it does not move, now or later.
            let hasty = try trip(half, on: page, frames: 5)
            wait(0.6)
            assertEqual(hasty.landed, hasty.after, "\(half) lands on its tile")
            assertEqual(try XCTUnwrap(page.places.frame(of: half)), try XCTUnwrap(hasty.before), "The page stays", within: 0.1)

            let trip = try trip(half, on: page), before = try XCTUnwrap(trip.before), moved = abs(trip.after.minY - before.minY)
            XCTAssertNil(page.places.edge(for: half))
            assertEqual(trip.landed, trip.after, "\(half) lands on its tile")
            XCTAssertEqual(page.list.contentOffset.x, 0)
            XCTAssertGreaterThanOrEqual(moved, before.height / 2 - 1)
            XCTAssertLessThan(moved, before.height / 2 + 50, "The shortest way, with the words under the tile")
        }

        // The full screen may end on a picture far down the page. The page goes there meanwhile.
        XCTAssertNil(page.places.home(of: far))
        let trip = try trip(far, on: page)
        XCTAssertNil(page.places.edge(for: far))
        assertEqual(trip.landed, trip.after, "\(far) lands on its tile")
    }

    // MARK: Assets

    private struct Assets: View {
        @EnvironmentObject private var store: AppStore
        let workspace: Workspace, source: AssetsSource, viewer: ServerAssetViewerSession

        var body: some View {
            ZStack {
                WorkspaceAssetsView(workspace: workspace, connection: store.connection(for: workspace), source: source)
                    .portalPageChrome(PortalPageInsets(top: 118, bottom: 80)) { _ in }
                if let preview = viewer.preview { ServerFileViewer(preview: preview, workspace: workspace, session: viewer) }
            }
            .environment(viewer)
        }
    }

    // Not async: the page moves in a task, and that waits until the main queue is free.
    func testAnAssetGoesBackToItsTile() throws {
        let workspace = use(.assets), source = AssetsSource(workspace: workspace, store: store), viewer = ServerAssetViewerSession()
        let small = PortalImageCache.Preset.gridThumbnail
        let files = (0..<48).map { index in
            let size = Self.sizes[index % 4]
            return ServerAssetItem(
                id: "f\(index)", name: "file \(index).png", loaderPath: "file\(index).png", kind: .image, mimeType: "image/png", sizeBytes: 10,
                durationSeconds: nil, width: Int(size.width), height: Int(size.height), previewPath: nil,
                contentPath: "/view?filename=file\(index).png", tags: [], isImmutable: false, isLegacyFallback: false, createdAt: nil, updatedAt: nil
            )
        }
        let pictures = Self.sizes.map(image), warm = expectation(description: "The pictures are there")
        Task {
            for (index, file) in files.enumerated() {
                _ = await PortalImageCache.shared.loadImage(
                    from: pictures[index % 4], cacheKey: file.previewCacheKey(source: source, pixels: small), maxPixelSize: small
                )
            }
            warm.fulfill()
        }
        wait(for: [warm], timeout: 10)
        let key = try XCTUnwrap(source.serverKey)
        store.serverAssetsByServerKey[key] = ServerAssetsSnapshot(serverKey: key, assets: files, totalCount: files.count, lastSyncedAt: Date())
        let list = try show(Assets(workspace: workspace, source: source, viewer: viewer))

        // The mark of a tile is the tile, whatever the proportions of its picture.
        let width = (window.bounds.width - 2 * PortalSpacing.md - 2 * 10) / 3
        for index in 0..<6 {
            let frame = try XCTUnwrap(viewer.places.frame(of: files[index].id))
            XCTAssertEqual(frame.width, width, accuracy: 0.5, files[index].name)
            XCTAssertEqual(frame.height, width / 0.8, accuracy: 0.5, files[index].name)
            XCTAssertEqual(frame.minX, PortalSpacing.md + CGFloat(index % 3) * (width + 10), accuracy: 0.5, files[index].name)
        }
        let page = Page(
            list: list, places: viewer.places,
            open: { id in files.first { $0.id == id }.map { viewer.open($0, items: files, source: source) } },
            isOpen: { viewer.preview != nil }
        )
        // Rows are 201 points apart. The second one starts right below the search field, the last one ends above the dock.
        try check(page, whole: ["f6", "f7", "f8", "f12", "f13", "f14"], scrolledTo: 260, half: "f10", far: "f45")
    }

    // MARK: Gallery

    private struct Gallery: View {
        @EnvironmentObject private var store: AppStore
        let library: LibrarySession

        var body: some View {
            ZStack {
                GeneratedLibraryView(workspaceID: "w", isPadLayout: false)
                    .portalPageChrome(PortalPageInsets(top: 118, bottom: 80)) { _ in }
                if let work = library.viewingWork {
                    WorkViewer(
                        first: work, works: library.catalog(works: store.galleryWorks, workspaceID: "w").filteredWorks,
                        home: { library.places.home(of: $0) }, onShow: { library.activeViewingID = $0 },
                        onCover: { library.places.follow($0) }, onClosed: { library.closeViewer() }
                    )
                }
            }
            .environment(library)
        }
    }

    /// A result with its file. The first one is wide, the second one high.
    private func work(_ index: Int) throws -> GalleryWork {
        let size = Self.sizes[index % 4], file = "work\(index).jpg", url = store.persistence.mediaURL(for: file)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try image(size).write(to: url)
        return GalleryWork(
            id: "w\(index)", jobId: "j\(index)", label: "Result", kind: .image, localFilename: file, width: Int(size.width), height: Int(size.height),
            createdAt: Date(timeIntervalSinceNow: -Double(index)),
            provenance: WorkProvenance(
                workspaceId: "w", workspaceName: "Studio", workspaceRemoved: false, workflowId: "wf", workflowTitle: "Cabin", origin: .workflow,
                seed: 1, steps: 20, cfg: 7, width: Int(size.width), height: Int(size.height)
            ),
            frozenWorkflow: nil
        )
    }

    private var workflow: WorkflowDocument {
        WorkflowDocument(
            id: "wf", workspaceId: "w", title: "Cabin", source: .imported, nodes: [:], pinnedNodeIDs: [], bypassedNodeIDs: [],
            randomizeSeedNodeIDs: [], isFavorite: false, pinOrder: 0, isHidden: false, coverWorkId: nil, savedAt: .now
        )
    }

    func testAResultGoesBackToItsTile() throws {
        _ = use(.gallery)
        let library = LibrarySession(), works = try (0..<48).map(work)
        store.galleryWorks = works
        let list = try show(Gallery(library: library))
        let page = Page(
            list: list, places: library.places, open: { id in works.first { $0.id == id }.map { library.show($0) } },
            isOpen: { library.viewingWork != nil }
        )
        list.setContentOffset(CGPoint(x: 0, y: 200), animated: false)
        wait(0.1)
        let whole = works.map(\.id).filter { library.places.edge(for: $0) == nil }
        XCTAssertGreaterThan(whole.count, 2)
        try check(page, whole: whole, scrolledTo: 200, half: whole[whole.count / 2], far: "w47")
    }

    // MARK: Before the first visit

    /// Gallery is laid out ahead without its results and seen like that for a moment as it comes in. Only a Gallery
    /// that has none may say so.
    func testGalleryLaidOutAheadDoesNotSayItIsEmpty() throws {
        for hasWorks in [true, false] {
            _ = use(.workflows)
            store.galleryWorks = hasWorks ? try (0..<4).map(work) : []
            _ = try show(Gallery(library: LibrarySession()))
            XCTAssertEqual(try inks(in: CGRect(x: 40, y: 260, width: window.bounds.width - 80, height: 360)) == 1, hasWorks)
            // Then it comes into view, with its results or with the words.
            _ = use(.gallery)
            wait(0.4)
            XCTAssertGreaterThan(try inks(in: CGRect(x: 40, y: 260, width: window.bounds.width - 80, height: 360)), 1)
        }
    }

    /// Workflows says that there are none only after the server was read, and a server is read as soon as it is there.
    func testANewServerIsReadBeforeWorkflowsSaysThereAreNone() throws {
        let workspace = use(.workflows)
        XCTAssertFalse(store.isReadingServerWorkflows(for: workspace), "A server that is away has nothing to wait for")
        _ = try show(PortalAppShell(isPadLayout: false, transitionState: PortalRunTransitionState(), onOpenServers: {}).environmentObject(store.agentLive))
        XCTAssertNil(store.serverSyncStatusByWorkspace["w"])

        store.connections[0].online = true
        XCTAssertTrue(store.isReadingServerWorkflows(for: workspace), "Nobody has asked yet, but somebody will")
        for _ in 0..<200 where store.isReadingServerWorkflows(for: workspace) { wait(0.05) }
        XCTAssertFalse(store.isReadingServerWorkflows(for: workspace), "Without an answer it is over as well")
        XCTAssertNotNil(store.serverSyncStatusByWorkspace["w"])

        for (status, isReading) in [(ServerWorkflowSyncStatus.syncing, true), (.idle, false), (.ready(nil), false), (.unsupported, false), (.failed(""), false)] {
            store.serverSyncStatusByWorkspace["w"] = status
            store.connections[0].online = true
            XCTAssertEqual(store.isReadingServerWorkflows(for: workspace), isReading, "\(status)")
        }
    }

    /// How many colours there are in a part of the window, on a coarse scale.
    private func inks(in area: CGRect) throws -> Int {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let picture = UIGraphicsImageRenderer(size: area.size, format: format).image { _ in
            window.drawHierarchy(in: CGRect(origin: CGPoint(x: -area.minX, y: -area.minY), size: window.bounds.size), afterScreenUpdates: true)
        }
        let width = Int(area.width), height = Int(area.height)
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        let context = try XCTUnwrap(CGContext(
            data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ))
        context.draw(try XCTUnwrap(picture.cgImage), in: CGRect(x: 0, y: 0, width: width, height: height))
        return Set(stride(from: 0, to: bytes.count, by: 4).map { Int(bytes[$0]) / 32 << 16 | Int(bytes[$0 + 1]) / 32 << 8 | Int(bytes[$0 + 2]) / 32 }).count
    }

    // MARK: View in Gallery

    /// From a result on Run to Gallery, with a sheet opened and closed there. SwiftUI lays the page out again, and
    /// the first row may not come down from the search field.
    func testASheetOverGalleryLeavesThePageWhereItIs() throws {
        for (target, count) in [(0, 48), (3, 48), (20, 48), (47, 48), (0, 2)] {
            _ = use(.workflows)
            store.workflows = [workflow]
            store.galleryWorks = try (0..<count).map(work)
            window.rootViewController = UIHostingController(
                rootView: RootContainerView().environmentObject(store).environmentObject(store.agentLive)
                    .environmentObject(store.generationLive).environmentObject(store.connectionLive)
            )
            window.makeKeyAndVisible()
            wait(0.4)
            store.openWorkflow("wf")
            wait(0.4)
            store.openGallery(work: store.galleryWorks[target])
            wait(0.8)
            let note = "\(target) of \(count)", list = try XCTUnwrap(galleryList(in: window), note)
            let y = list.contentOffset.y
            XCTAssertGreaterThanOrEqual(y, -list.adjustedContentInset.top - 0.5, note)
            for route in [GlobalRoute.settings, .home] {
                store.navigate(to: route)
                for _ in 0..<8 {
                    wait(0.1)
                    XCTAssertEqual(list.contentOffset.y, y, accuracy: 0.5, "\(note), \(route)")
                }
            }
        }
    }

    /// The list that holds the tiles of results.
    private func galleryList(in view: UIView) -> UIScrollView? {
        func holdsTiles(_ view: UIView) -> Bool {
            if let mark = view as? TileMark.MarkView, case .tile = mark.role { return true }
            return view.subviews.contains(where: holdsTiles)
        }
        if let list = view as? UIScrollView, holdsTiles(list) { return list }
        return view.subviews.lazy.compactMap { self.galleryList(in: $0) }.first
    }

    // MARK: Workflows and Run

    /// A large phone on its side has the nodes beside the picture. Upright again the page was as wide as before, with the
    /// way back beyond the edge. An iPad window gets narrower in the same way, and a phone that folds.
    func testRunIsAsWideAsTheWindowAfterATurn() throws {
        _ = use(.workflows)
        store.workflows = [workflow]
        store.galleryWorks = [try work(0), try work(1)]
        window.rootViewController = UIHostingController(
            rootView: RootContainerView().environmentObject(store).environmentObject(store.agentLive)
                .environmentObject(store.generationLive).environmentObject(store.connectionLive)
        )
        window.makeKeyAndVisible()
        wait(0.4)
        store.openWorkflow("wf")
        for width in [402.0, 956, 440, 750, 382, 867, 382] {
            window.frame = CGRect(x: 0, y: 0, width: width, height: 700)
            wait(0.5)
            let stage = try XCTUnwrap(stage(in: window), "\(width)")
            let place = stage.convert(stage.bounds, to: window)
            XCTAssertGreaterThanOrEqual(place.minX, 0, "\(width)")
            XCTAssertLessThanOrEqual(place.maxX, width, "\(width)")
        }
    }

    /// On its side a large phone has little height. The strip that comes with the second result made the page taller than
    /// the screen, and the title went up by half of that.
    func testTheStripOfResultsLeavesTheControlsWhereTheyAre() throws {
        var tops: [CGFloat] = []
        for count in [1, 3] {
            _ = use(.workflows)
            store.workflows = [workflow]
            store.galleryWorks = try (0..<count).map(work)
            window.rootViewController = UIHostingController(
                rootView: RootContainerView().environmentObject(store).environmentObject(store.agentLive)
                    .environmentObject(store.generationLive).environmentObject(store.connectionLive)
            )
            window.makeKeyAndVisible()
            window.frame = CGRect(x: 0, y: 0, width: 832, height: 380)
            wait(0.4)
            store.openWorkflow("wf")
            wait(0.8)
            let stage = try XCTUnwrap(stage(in: window))
            tops.append(stage.convert(stage.bounds, to: window).minY)
            store.closeRunSession()
        }
        XCTAssertEqual(tops[0], tops[1], accuracy: 0.5)
    }

    private func stage(in view: UIView) -> UIView? {
        if let anchor = view as? PortalTransitionAnchorView.AnchorUIView, anchor.anchorID == .runStage { return anchor }
        return view.subviews.lazy.compactMap { self.stage(in: $0) }.first
    }

    /// The picture of a workflow flies to Run and back. Both pages stand where they stay from their first frame.
    func testRunAndTheCoverStandStillWhileThePictureFlies() throws {
        _ = use(.workflows)
        store.workflows = [workflow]
        // A wide result takes less height than there is.
        store.galleryWorks = [try work(0)]
        let state = PortalRunTransitionState()
        _ = try show(PortalAppShell(isPadLayout: false, transitionState: state, onOpenServers: {}).environmentObject(store.agentLive))
        func place(_ id: PortalTransitionAnchorID) -> CGRect? { state.anchors.place(of: id, relativeTo: .flightHost)?.frame }
        let cover = try XCTUnwrap(place(.workflow("wf")))

        store.openWorkflow("wf")
        var heights: Set<CGFloat> = []
        for _ in 0..<60 {
            wait(0.01)
            if let stage = place(.runStage) { heights.insert(stage.height.rounded()) }
        }
        XCTAssertEqual(heights, [((window.bounds.width - 2 * PortalChrome.margin) * 540 / 960).rounded()])

        state.close()
        XCTAssertNotNil(state.flight.cargo)
        var landed = CGRect.zero
        for _ in 0..<120 where state.flight.cargo != nil {
            landed = state.flight.place.frame
            PortalClock.shared.advance(1.0 / 60)
            wait(0.004)
        }
        XCTAssertNil(state.flight.cargo)
        assertEqual(landed, try XCTUnwrap(place(.workflow("wf"))), "It lands on the cover")
        assertEqual(landed, cover, "The cover is where it was")
    }

    /// A workflow without a picture of its own has a drawn cover, a light and a dark one. The one that flies home is the
    /// one that hangs there, also when the appearance has changed since the app was opened.
    func testThePictureFliesHomeInTheAppearanceOfNow() throws {
        _ = use(.workflows)
        store.workflows = [workflow]
        let state = PortalRunTransitionState(), cover = PortalPicture(url: nil, of: workflow)
        // The app around this test may have left a smaller version of either one behind.
        PortalImageCache.shared.clearMemoryCache()
        let looks = [false, true].map { cover.image(dark: $0).pngData() }
        XCTAssertNotEqual(looks[0], looks[1])
        window.overrideUserInterfaceStyle = .light
        _ = try show(PortalAppShell(isPadLayout: false, transitionState: state, onOpenServers: {}).environmentObject(store.agentLive))
        for isDark in [true, false] {
            window.overrideUserInterfaceStyle = isDark ? .dark : .light
            wait(0.2)
            store.openWorkflow("wf")
            wait(0.6)
            state.close()
            let image = try XCTUnwrap(state.flight.cargo?.image)
            XCTAssertEqual(image.pngData(), looks[isDark ? 1 : 0], isDark ? "dark" : "light")
            for _ in 0..<120 where state.flight.cargo != nil {
                PortalClock.shared.advance(1.0 / 60)
                wait(0.004)
            }
            XCTAssertNil(state.flight.cargo)
        }
    }

    // MARK: Small pictures

    /// In Queue and in a conversation the pictures are cut to a small frame. That frame is where they go back to.
    func testAPictureCutToASmallFrameMarksThatFrame() throws {
        _ = use(.agent)
        let wide = try work(0), high = try work(1)
        let job = GenerationJob(
            id: "j0", workspaceId: "w", connectionId: "c", connectionRevision: 1, workflowId: "wf", workflowTitle: "Cabin", origin: .workflow,
            phase: .done, progress: 1, expectedCount: 1, savedWorkIds: [wide.id], frozenWorkflow: workflow, createdAt: .now, completedAt: .now
        )
        let files = [wide, high].map { AgentAttachment(id: $0.id, name: $0.localFilename, localFilename: $0.localFilename, isImage: true) }
        let message = AgentMessage(id: "m", isUser: true, text: "", attachments: files, isError: false, createdAt: .now)
        window.rootViewController = UIHostingController(rootView: VStack {
            QueueFinishedRow(row: .init(job: job, result: wide, resultCount: 1), hasLine: false) {}
            AgentAttachmentStrip(message: message)
        }
        .environment(WorkViewerSession()).environmentObject(store))
        window.makeKeyAndVisible()
        wait(0.4)
        func marks(in view: UIView) -> [CGSize] {
            view is TileMark.MarkView ? [view.convert(view.bounds, to: nil).size] : view.subviews.flatMap(marks)
        }
        let sizes = marks(in: window).sorted { $0.width < $1.width }
        XCTAssertEqual(sizes.count, 3)
        for (size, expected) in zip(sizes, [CGSize(width: 40, height: 50), CGSize(width: 122, height: 146), CGSize(width: 122, height: 146)]) {
            XCTAssertEqual(size.width, expected.width, accuracy: 0.5)
            XCTAssertEqual(size.height, expected.height, accuracy: 0.5)
        }
    }
}
