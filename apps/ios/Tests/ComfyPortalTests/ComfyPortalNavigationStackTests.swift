import SwiftUI
import UIKit
import XCTest
@testable import ComfyPortal

final class ComfyPortalNavigationStackTests: XCTestCase {
    // MARK: - 8. PortalLayoutMetrics ignores keyboard height & chrome state isolates fades

    /// The frame lines up with the node plates below it, whatever the results look like.
    func testRunStageIsAsWideAsTheNodesForEveryShape() {
        let shapes: [[CGFloat]] = [[1], [0.8], [832.0 / 1216], [9.0 / 16, 1], [16.0 / 9], [2.4], [0.8, 1.5, 0.5]]
        for aspects in shapes {
            let layout = RunStageLayout(width: 402, room: 424, aspects: aspects)
            XCTAssertEqual(layout.frame.width, 370)
            XCTAssertLessThanOrEqual(layout.frame.height, 424)
        }
        XCTAssertEqual(RunStageLayout(width: 402, room: 424, aspects: [1]).frame.height, 370, "A square fills it")
        XCTAssertEqual(RunStageLayout(width: 744, margin: 20, room: 549, aspects: [0.8]).frame.width, 704)
        // Landscape results get a lower frame, so the parameters move up.
        let landscape = RunStageLayout(width: 402, room: 424, aspects: [16.0 / 9, 16.0 / 9])
        XCTAssertEqual(landscape.frame.height, 370 * 9 / 16, accuracy: 0.01)
        XCTAssertEqual(RunStageLayout(width: 402, room: 424, aspects: [3.5]).frame.height, RunStageLayout.lowest)
        XCTAssertEqual(RunStageLayout(width: 852, room: 150, aspects: [0.8]).frame.height, 150)
    }

    func testRunStageShowsEveryResultWhole() {
        // The last four are broken sizes. They can never take the stage apart.
        let layout = RunStageLayout(width: 402, room: 424, aspects: [0.8, 1, 1.5, 9.0 / 16, .nan, 0, -3, 90])
        let frame = CGRect(origin: .zero, size: layout.frame)
        for index in layout.aspects.indices {
            let print = layout.print(of: index)
            XCTAssertTrue(print.isMounted)
            XCTAssertEqual(print.rect.width / print.rect.height, layout.aspects[index], accuracy: 0.001)
            XCTAssertTrue(frame.insetBy(dx: RunStageLayout.mat - 0.01, dy: RunStageLayout.mat - 0.01).contains(print.rect))
            XCTAssertEqual(print.rect.midX, frame.midX, accuracy: 0.01)
            XCTAssertEqual(print.radius + RunStageLayout.mat, PortalRadius.large, "Both corners share a centre")
            XCTAssertEqual(layout.print(of: index, fills: true).rect, frame, "Only a cover may be cut")
        }
        let square = RunStageLayout(width: 402, room: 424, aspects: [1024.0 / 1016]).print(of: 0)
        XCTAssertFalse(square.isMounted)
        XCTAssertEqual(square.radius, PortalRadius.large)
    }

    /// A run in portrait after a cover in landscape: the frame opens with the picture in it.
    func testAFrameOnItsWayKeepsItsPictureHungTheSameWay() {
        let tall = RunStageLayout(width: 402, room: 424, aspects: [0.78]), wide = RunStageLayout(width: 402, room: 424, aspects: [16.0 / 9])
        for height in stride(from: tall.frame.height, through: wide.frame.height, by: -12) {
            let print = tall.opened(to: height).print(of: 0)
            XCTAssertTrue(print.isMounted)
            XCTAssertEqual(print.rect.width / print.rect.height, 0.78, accuracy: 0.001)
            XCTAssertEqual(print.rect.minY, RunStageLayout.mat, accuracy: 0.001)
            let filling = wide.opened(to: height).print(of: 0)
            XCTAssertFalse(filling.isMounted, "It has the shape of the frame it goes to")
            XCTAssertEqual(filling.rect.size, CGSize(width: 370, height: height))
        }
        XCTAssertEqual(tall.opened(to: tall.frame.height), tall)
    }

    func testRunStageDrawsOnlyResultsNearThePositionAndKeepsThemApart() {
        let layout = RunStageLayout(width: 402, room: 424, aspects: Array(repeating: 0.8, count: 400))
        for position in stride(from: CGFloat(0), through: 399, by: 26.6) {
            let slots = layout.slots(at: position)
            XCTAssertLessThanOrEqual(slots.count, 4)
            for (left, right) in zip(slots, slots.dropFirst()) {
                XCTAssertGreaterThan(
                    right.x - layout.frame.width * right.scale / 2, left.x + layout.frame.width * left.scale / 2
                )
            }
        }
        let resting = layout.slots(at: 7)
        XCTAssertEqual(resting.map(\.id), [6, 7, 8])
        XCTAssertEqual(resting[1].x, 201, accuracy: 0.01)
        XCTAssertGreaterThan(resting[2].x - layout.frame.width * resting[2].scale / 2, 402, "Neighbours wait outside")
        // The frames stay under the finger.
        XCTAssertEqual(layout.dragged(from: 3, by: -layout.step), 4, accuracy: 0.001)
        XCTAssertTrue(RunStageLayout(width: 402, room: 424, aspects: []).slots(at: 0).isEmpty)
        XCTAssertEqual(RunStageLayout(width: 402, room: 424, aspects: [1]).slots(at: 5).count, 0, "A shorter list")
    }

    func testInitialTabRestorationOnlyPreparesMediaPagesOnHome() {
        for selected in PortalShellTab.allCases {
            let mounted = PortalShellTab.allCases.filter { $0.shouldMount(selected: selected) }
            XCTAssertEqual(mounted, selected == .workflows ? PortalShellTab.dockTabs : [selected])
        }
    }

    func testGalleryIsAPersistedWorkspaceTab() throws {
        for section in WorkspaceSection.allCases {
            let stored = try JSONDecoder().decode(WorkspaceSection.self, from: JSONEncoder().encode(section))
            XCTAssertEqual(PortalShellTab(stored).section, section)
        }
        XCTAssertEqual(PortalShellTab.gallery.title, "Gallery")
        XCTAssertEqual(PortalShellTab.gallery.glyph, .gallery)
        XCTAssertEqual(PortalShellTab.dockTabs.map(\.section), [.workflows, .assets, .gallery])
    }

    @MainActor
    func testPortalLayoutMetricsIgnoresKeyboardHeightChanges() {
        let resting = PortalLayoutMetrics(width: 393, height: 852)
        let keyboardVisible = PortalLayoutMetrics(width: 393, height: 516)
        XCTAssertEqual(resting, keyboardVisible, "Keyboard height change must NOT invalidate PortalLayoutMetrics equality")

        let narrowSplit = PortalLayoutMetrics(width: 320, height: 852)
        XCTAssertNotEqual(resting, narrowSplit, "Width / narrow-class changes must still trigger layout updates")
    }

    @MainActor
    func testAgentTailDoesNotCountToolbarAndComposerTwice() {
        // A five-line draft with extra-large text. The last reply is initially
        // visible, then the keyboard takes enough space to require scrolling.
        func remaining(_ content: CGFloat, height: CGFloat, bottom: CGFloat, offset: CGFloat) -> CGFloat {
            let geometry = ScrollGeometry(
                contentOffset: CGPoint(x: 0, y: offset),
                contentSize: CGSize(width: 402, height: content),
                contentInsets: EdgeInsets(top: 116, leading: 0, bottom: bottom, trailing: 0),
                containerSize: CGSize(width: 402, height: height)
            )
            return AgentTranscript.distanceToEnd(geometry)
        }
        XCTAssertEqual(remaining(552, height: 590, bottom: 167, offset: -116), -38)
        XCTAssertEqual(remaining(552, height: 274, bottom: 483, offset: -116), 278)
        XCTAssertEqual(remaining(552, height: 274, bottom: 483, offset: 162), 0)
        XCTAssertEqual(remaining(4318, height: 365, bottom: 393, offset: 3837), 0)
        XCTAssertEqual(remaining(4318, height: 365, bottom: 393, offset: 3737), 100)
    }

    // MARK: - Home cover and visible workflow order

    private func homeFlow(_ index: Int) -> WorkflowDocument {
        WorkflowDocument(
            id: "wf-\(index)", workspaceId: "ws-1", title: "Flow \(index)",
            source: .imported, nodes: [:], pinnedNodeIDs: [], bypassedNodeIDs: [],
            randomizeSeedNodeIDs: [], isFavorite: index <= 2, pinOrder: index,
            isHidden: false, coverWorkId: nil, savedAt: Date(timeIntervalSince1970: Double(index))
        )
    }

    @MainActor
    func testSidebarServerSwitchRetainsRunOnlyForSameServerOrExplicitRoute() {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = AppStore(
            persistence: PortalPersistence(directory: directory),
            secrets: InMemorySecretStore(), autoRecoverJobs: false
        )
        store.workspaces = [1, 2].map { index in
            Workspace(id: "ws-\(index)", name: "Studio \(index)", connectionId: "local-\(index)",
                      section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        }
        let flow = homeFlow(1)
        store.workflows = [flow]
        store.activeWorkspaceId = flow.workspaceId
        store.openWorkflow(flow.id)
        store.switchWorkspace(to: flow.workspaceId)
        XCTAssertEqual(store.activeRunSession?.id, flow.id)

        // Gallery and Queue swap the Run themselves after a cross-workspace jump.
        store.switchWorkspace(to: "ws-2", preserveRoute: true)
        XCTAssertEqual(store.activeRunSession?.id, flow.id)
        store.switchWorkspace(to: flow.workspaceId, preserveRoute: true)
        store.navigate(to: .settings)
        store.switchWorkspace(to: "ws-2")
        XCTAssertNil(store.activeRunSession)
        XCTAssertEqual(store.activeRoute, .home)
        XCTAssertEqual(store.activeWorkspaceId, "ws-2")
        XCTAssertEqual(store.workspaces[0].recentWorkflowId, flow.id)
        XCTAssertNil(store.workspaces[1].recentWorkflowId)
    }

    /// The cover starts right where the shell says content may start: no padding of a list row in between.
    @MainActor
    func testHomeCoverStartsWhereTheContentStarts() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = AppStore(
            persistence: PortalPersistence(directory: directory),
            secrets: InMemorySecretStore(), autoRecoverJobs: false
        )
        let workspace = Workspace(
            id: "ws-1", name: "Studio", connectionId: "local", section: .workflows,
            recentWorkflowId: "wf-1", activeConversationId: nil, createdAt: Date()
        )
        store.workspaces = [workspace]
        store.workflows = [homeFlow(1), homeFlow(2)]
        store.activeWorkspaceId = workspace.id
        let state = PortalRunTransitionState()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(
            rootView: WorkflowsPage(workspace: workspace, transitionState: state, onOpen: { _ in })
                .portalPageChrome(PortalPageInsets(top: 100, bottom: 124), onTop: { _ in })
                .background { PortalTransitionAnchorView(id: .flightHost, registry: state.anchors).ignoresSafeArea() }
                .environmentObject(store)
        )
        window.isHidden = false
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.4))
        let cover = try XCTUnwrap(state.anchors.place(of: .workflow("wf-1"), relativeTo: .flightHost)).frame
        XCTAssertEqual(cover.minY, window.safeAreaInsets.top + 100, accuracy: 0.5)
    }

    func testHomeFeaturesOnlyTheLastOpenedWorkflowAndPreservesPinOrder() {
        let visible = [1, 2, 5, 4, 3].map(homeFlow)
        let recent = WorkflowHomeContent(workflows: visible, recentWorkflowId: "wf-4")
        XCTAssertTrue(recent.isLastOpened)
        XCTAssertEqual(recent.featured?.id, "wf-4")
        XCTAssertEqual(recent.rows.map(\.id), ["wf-1", "wf-2", "wf-5", "wf-3"])

        let pinned = WorkflowHomeContent(workflows: visible, recentWorkflowId: "wf-2")
        XCTAssertEqual(pinned.featured?.id, "wf-2")
        XCTAssertEqual(pinned.rows.map(\.id), ["wf-1", "wf-5", "wf-4", "wf-3"])
    }

    func testHomeHandlesMissingRecentAndSparseWorkspaces() {
        let empty = WorkflowHomeContent(workflows: [], recentWorkflowId: nil)
        XCTAssertNil(empty.featured)
        XCTAssertTrue(empty.rows.isEmpty)

        let first = WorkflowHomeContent(workflows: [homeFlow(1)], recentWorkflowId: nil)
        XCTAssertFalse(first.isLastOpened)
        XCTAssertEqual(first.featured?.id, "wf-1")
        XCTAssertTrue(first.rows.isEmpty)

        // A hidden workflow has already been excluded by workflows(in:).
        let hidden = WorkflowHomeContent(workflows: [homeFlow(1), homeFlow(3)], recentWorkflowId: "wf-2")
        XCTAssertFalse(hidden.isLastOpened)
        XCTAssertEqual(hidden.featured?.id, "wf-1")
        XCTAssertEqual(hidden.rows.map(\.id), ["wf-3"])
    }

    func testHomeSearchIncludesFeaturedOnceAndRestoresTheSameCover() {
        let visible = [1, 2, 12, 3].map(homeFlow)
        let search = WorkflowHomeContent(workflows: visible, recentWorkflowId: "wf-12", query: "  flow 1 ")
        XCTAssertTrue(search.isSearching)
        XCTAssertEqual(search.rows.map(\.id), ["wf-1", "wf-12"])
        let none = WorkflowHomeContent(workflows: visible, recentWorkflowId: "wf-12", query: "unmatched")
        XCTAssertTrue(none.rows.isEmpty)
        XCTAssertEqual(none.featured?.id, "wf-12")
        let home = WorkflowHomeContent(workflows: visible, recentWorkflowId: "wf-12", query: " \n ")
        XCTAssertFalse(home.isSearching)
        XCTAssertEqual(home.featured?.id, search.featured?.id)
        XCTAssertEqual(home.rows.map(\.id), ["wf-1", "wf-2", "wf-3"])
    }

    @MainActor
    func testServerToolbarAndSwitcherShareLiveStatus() {
        let live = ConnectionLiveState()
        var server = ServerConnection(
            id: "c1", name: "Studio", host: "192.168.1.10:8188", useSSL: false, online: true,
            gpuName: "NVIDIA GeForce RTX 5090", vramText: "32 GB VRAM", vramTotalGB: 32,
            hasToken: false, revision: 1
        )
        XCTAssertEqual(live.status(for: nil), .noServer)
        XCTAssertNil(live.status(for: nil).toolbarDetail)

        live.checkingConnectionIDs = [server.id]
        // A routine health check must not flash a spinner on a known good connection.
        XCTAssertEqual(live.status(for: server), .online(detail: "RTX 5090 · 32 GB"))
        XCTAssertNil(live.status(for: server).toolbarDetail)
        server.gpuName = nil
        server.vramText = nil
        server.vramTotalGB = nil
        XCTAssertEqual(live.status(for: server), .online(detail: nil))

        server.online = false
        XCTAssertEqual(live.status(for: server), .checking(host: server.host))
        XCTAssertEqual(live.status(for: server).toolbarDetail, "Connecting…")
        live.checkingConnectionIDs = ["another-server"]
        XCTAssertEqual(live.status(for: server).toolbarDetail, "Offline")
        XCTAssertEqual(live.status(for: server), .offline(
            title: "Server offline", detail: server.host, needsSystemSettings: false
        ))
        server.lastFailureReason = .localNetworkDenied
        XCTAssertEqual(live.status(for: server), .offline(
            title: "Local network blocked", detail: server.host, needsSystemSettings: true
        ))
        XCTAssertTrue(live.status(for: server).needsSystemSettings)
    }

    @MainActor
    func testGalleryWorkspaceFilterContract() {

        let now = Date()
        let w1 = GalleryWork(
            id: "w1",
            jobId: nil,
            label: "Ember",
            kind: .image,
            localFilename: "w1.png",
            createdAt: now,
            provenance: WorkProvenance(workspaceId: "ws-studio", workspaceName: "Studio", workspaceRemoved: false, workflowId: "wf-1", workflowTitle: "Ember Portrait", origin: .workflow, width: 800, height: 1200),
            frozenWorkflow: nil
        )
        let w2 = GalleryWork(
            id: "w2",
            jobId: nil,
            label: "Koi",
            kind: .video,
            localFilename: "w2.mp4",
            createdAt: now,
            provenance: WorkProvenance(workspaceId: "ws-lab", workspaceName: "Lab", workspaceRemoved: false, workflowId: "wf-2", workflowTitle: "Neon Koi", origin: .workflow, width: 1280, height: 960),
            frozenWorkflow: nil
        )
        let cache = GalleryCatalogCache()
        let noServer = cache.snapshot(works: [w1, w2], filter: .all, searchQuery: "", workspaceFilterId: nil, now: now)
        XCTAssertTrue(noServer.filteredWorks.isEmpty)
        let studioSnap = cache.snapshot(works: [w1, w2], filter: .all, searchQuery: "", workspaceFilterId: "ws-studio", now: now)
        XCTAssertEqual(studioSnap.filteredWorks.map(\.id), ["w1"])
        XCTAssertEqual(studioSnap.totalCount, 1)
        XCTAssertEqual(studioSnap.imageCount, 1)
        XCTAssertEqual(studioSnap.videoCount, 0)
    }

    func testSwitchingServerDoesNotConfuseSelectionWithHealth() {
        var server = ServerConnection(id: "render", name: "Studio", host: "studio:8188",
            useSSL: false, online: true, gpuName: "cuda:0 NVIDIA GeForce RTX 4090 : cudaMallocAsync",
            vramText: "24 GB VRAM", hasToken: false, revision: 1)
        func state(checking: Bool = false) -> PortalConnectionState { .evaluate(connection: server, isChecking: checking) }
        XCTAssertEqual(state(), .online(detail: "RTX 4090 · 24 GB"))
        XCTAssertEqual(state(checking: true).activity(isBusy: false), .idle)
        XCTAssertEqual(state().activity(isBusy: true), .busy)
        XCTAssertNil(state().trouble)
        server.online = false
        XCTAssertEqual(state(checking: true).activity(isBusy: true), .connecting)
        XCTAssertNil(state(checking: true).trouble)
        XCTAssertEqual(state().activity(isBusy: true), .offline)
        XCTAssertEqual(state().trouble, "Server offline")
        server.lastFailureReason = .connectionRefused
        XCTAssertEqual(state().trouble, "Connection refused")
        XCTAssertFalse(state().needsSystemSettings)
        server.lastFailureReason = .localNetworkDenied
        XCTAssertTrue(state().needsSystemSettings)
        XCTAssertEqual(PortalConnectionState.noServer.trouble, "No address")
        XCTAssertEqual(PortalConnectionState.noServer.activity(isBusy: true), .offline)
    }

    func testServerSheetPreservesLaptopAndDistinctGPUModels() {
        var server = ServerConnection(id: "render", name: "Studio", host: "studio:8188",
            useSSL: false, online: true, gpuName: "cuda:0 NVIDIA GeForce RTX 4090 Laptop GPU : cudaMallocAsync",
            vramText: "16 GB VRAM", hasToken: false, revision: 1)
        XCTAssertEqual(server.hardwareSummaryText, "RTX 4090 Laptop GPU · 16 GB")
        server.gpuName = "cuda:0 NVIDIA RTX A6000 : cudaMallocAsync · cuda:1 NVIDIA RTX A6000 : cudaMallocAsync"
        server.vramTotalGB = 96
        XCTAssertEqual(server.hardwareSummaryText, "2× RTX A6000 · 96 GB total")
        server.gpuName = "cuda:0 NVIDIA RTX A6000 : cudaMallocAsync · cuda:1 NVIDIA GeForce RTX 4090 : native"
        server.vramTotalGB = 72
        XCTAssertEqual(server.hardwareSummaryText, "RTX A6000 + RTX 4090 · 72 GB total")
        server.vramTotalGB = nil
        server.vramText = nil
        XCTAssertEqual(server.hardwareSummaryText, "RTX A6000 + RTX 4090")
    }

    func testServerSheetMissingAndEmbeddedMemory() {
        var server = ServerConnection(id: "render", name: "Studio", host: "studio:8188",
            useSSL: false, online: true, gpuName: "2× RTX A6000 48GB",
            vramText: "48 GB VRAM", hasToken: false, revision: 1)
        XCTAssertEqual(server.hardwareSummaryText, "2× RTX A6000 48GB")
        server.gpuName = nil
        XCTAssertEqual(server.hardwareSummaryText, "48 GB")
        server.vramText = "   "
        XCTAssertNil(server.hardwareSummaryText)
        server.gpuName = "Apple M4 Max"
        XCTAssertEqual(server.hardwareSummaryText, "Apple M4 Max")
    }

    func testAssetsRestoresTheSavedServerSection() throws {
        let stored = try JSONDecoder().decode(WorkspaceSection.self, from: Data(#""assets""#.utf8))
        XCTAssertEqual(PortalShellTab(stored), .assets)
        XCTAssertEqual(PortalShellTab.assets.section, stored)
        XCTAssertEqual(PortalShellTab.assets.title, "Assets")
        XCTAssertEqual(PortalShellTab.assets.glyph, .assets)
    }

    func testRefreshMeasuresOnlyTheTopRubberBandWithOrWithoutContent() {
        func distance(_ y: CGFloat, contentHeight: CGFloat) -> CGFloat {
            let geometry = ScrollGeometry(
                contentOffset: CGPoint(x: 0, y: y), contentSize: CGSize(width: 390, height: contentHeight),
                contentInsets: EdgeInsets(top: 12, leading: 0, bottom: 90, trailing: 0),
                containerSize: CGSize(width: 390, height: 600)
            )
            return PortalRefreshMotion.overscroll(geometry)
        }
        for h: CGFloat in [0, 1200] {
            XCTAssertEqual(distance(540, contentHeight: h), 0)
            XCTAssertEqual(distance(-12, contentHeight: h), 0)
            XCTAssertEqual(distance(-44.25, contentHeight: h), 32.25)
            XCTAssertEqual(distance(-76, contentHeight: h), 64)
            XCTAssertEqual(distance(-500, contentHeight: h), 120)
        }
    }

    @MainActor
    func testRefreshHasOneHapticAndOneReleasePerDrag() {
        let motion = PortalRefreshMotion()
        motion.begin()
        XCTAssertFalse(motion.move(to: 63))
        XCTAssertTrue(motion.move(to: 64))
        XCTAssertFalse(motion.move(to: 80))
        XCTAssertFalse(motion.move(to: 42))
        XCTAssertFalse(motion.move(to: 64))
        XCTAssertTrue(motion.release())
        XCTAssertFalse(motion.release())
    }

    @MainActor
    func testReversingOrCancellingThePullDisarmsRefresh() {
        let motion = PortalRefreshMotion()
        motion.begin()
        XCTAssertTrue(motion.move(to: 81))
        XCTAssertFalse(motion.move(to: 60))
        XCTAssertFalse(motion.release())
        XCTAssertFalse(motion.move(to: 77), "Deceleration cannot trigger a refresh")
        XCTAssertEqual(motion.distance, 60)
        XCTAssertFalse(motion.move(to: 0))
        motion.begin()
        XCTAssertTrue(motion.move(to: 67))
        motion.cancelDrag()
        XCTAssertEqual(motion.distance, 0)
        XCTAssertFalse(motion.release())
    }

    @MainActor
    func testProgrammaticScrollAndShortPullNeverRefresh() {
        let motion = PortalRefreshMotion()
        XCTAssertFalse(motion.move(to: 100))
        XCTAssertEqual(motion.distance, 0)
        XCTAssertFalse(motion.release())
        motion.begin()
        XCTAssertFalse(motion.move(to: 50))
        XCTAssertFalse(motion.release())
        XCTAssertNil(motion.run)
    }

    @MainActor
    func testRefreshCoalescesVoiceOverAndPullUntilScopeChanges() async throws {
        let motion = PortalRefreshMotion()
        var count = 0
        motion.start { count += 1 }
        let first = try XCTUnwrap(motion.run?.id)
        motion.start { XCTFail("Already running") }
        motion.begin()
        XCTAssertFalse(motion.move(to: 90))
        XCTAssertFalse(motion.release())
        XCTAssertEqual(motion.run?.id, first)
        motion.reset()
        XCTAssertNil(motion.run)
        motion.start { count += 1 }
        let second = try XCTUnwrap(motion.run?.id)
        XCTAssertNotEqual(first, second)
        for _ in 0..<60 where motion.run != nil { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(count, 2)
        XCTAssertNil(motion.run)
    }

    func testRefreshMarksRiseInTheMiddleAndAreEqualOnBothSides() {
        let marks = -PortalRefreshWave.reach...PortalRefreshWave.reach
        for index in marks {
            XCTAssertEqual(PortalRefreshWave.pulled(index, distance: 40), .pulled(-index, distance: 40))
            XCTAssertEqual(PortalRefreshWave.running(index, elapsed: 1.3, finished: nil), .running(-index, elapsed: 1.3, finished: nil))
            XCTAssertEqual(PortalRefreshWave.pulled(index, distance: 0).ink, 0, accuracy: 0.001)
            XCTAssertLessThanOrEqual(PortalRefreshWave.pulled(index, distance: 120).height, 1)
        }
        let short = PortalRefreshWave.pulled(0, distance: 20), end = PortalRefreshWave.pulled(PortalRefreshWave.reach, distance: 20)
        XCTAssertGreaterThan(short.ink, 0.3)
        XCTAssertEqual(end.ink, 0, "The row grows from the middle")
        XCTAssertEqual(PortalRefreshWave.pulled(0, distance: 50).signal, 0, "No colour before letting go is enough")
        XCTAssertGreaterThan(PortalRefreshWave.pulled(0, distance: PortalRefreshMotion.threshold).signal, 0.9)
    }

    func testRefreshWaveStartsFromThePullAndTakesTheMarksAwayAtTheEnd() {
        let lap = PortalRefreshWave.lap
        for index in 0...PortalRefreshWave.reach {
            let pulled = PortalRefreshWave.pulled(index, distance: PortalRefreshMotion.threshold)
            XCTAssertEqual(PortalRefreshWave.running(index, elapsed: 0, finished: nil).height, pulled.height, accuracy: 0.05)
            // The answer came in the middle of the third wave. It runs out, and nothing is left.
            let answer = lap * 2.4, end = answer + PortalRefreshWave.rest(after: answer)
            XCTAssertEqual(end, lap * 3, accuracy: 0.001)
            XCTAssertGreaterThan(PortalRefreshWave.running(index, elapsed: answer, finished: nil).ink, 0.09)
            XCTAssertEqual(PortalRefreshWave.running(index, elapsed: end, finished: answer).ink, 0, accuracy: 0.001)
            // An answer at the very end of a wave does not start another one.
            let late = lap * 0.99
            XCTAssertEqual(
                PortalRefreshWave.running(index, elapsed: late + PortalRefreshWave.rest(after: late), finished: late).ink, 0,
                accuracy: 0.001
            )
            XCTAssertEqual(PortalRefreshWave.still(index).height, 0)
        }
    }
}
