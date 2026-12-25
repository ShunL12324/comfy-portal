import SwiftUI
import XCTest
@testable import ComfyPortal

@MainActor
final class ComfyPortalRouteAPolishedTests: XCTestCase {

    private func makeWorkflow(id: String = "wf-1", workspaceId: String = "ws-1") -> WorkflowDocument {
        WorkflowDocument(
            id: id,
            workspaceId: workspaceId,
            title: "Portrait Studio",
            source: .imported,
            nodes: [:],
            pinnedNodeIDs: [],
            bypassedNodeIDs: [],
            randomizeSeedNodeIDs: [],
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: nil,
            savedAt: Date()
        )
    }

    private func makeJob(
        id: String = "job-1",
        workflowId: String = "wf-1",
        workspaceId: String = "ws-1",
        promptId: String? = "p-1",
        phase: JobPhase,
        progress: Double = 0,
        stepValue: Int? = nil,
        stepMax: Int? = nil,
        queuePosition: Int? = nil,
        expectedCount: Int = 1,
        savedWorkIds: [String] = []
    ) -> GenerationJob {
        GenerationJob(
            id: id,
            promptId: promptId,
            workspaceId: workspaceId,
            connectionId: "conn-1",
            connectionRevision: 1,
            workflowId: workflowId,
            workflowTitle: "Portrait Studio",
            origin: .workflow,
            phase: phase,
            progress: progress,
            stepValue: stepValue,
            stepMax: stepMax,
            queuePosition: queuePosition,
            expectedCount: expectedCount,
            savedWorkIds: savedWorkIds,
            errorMessage: nil,
            frozenWorkflow: makeWorkflow(id: workflowId, workspaceId: workspaceId),
            createdAt: Date()
        )
    }

    func testIndexedJobsOnlyRetainActiveMembersAndReadProgressLive() {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        store.jobs = [
            makeJob(id: "finished", phase: .done), makeJob(id: "queued", phase: .waiting),
            makeJob(id: "other", workspaceId: "B", phase: .generating),
            makeJob(id: "active", phase: .generating)
        ]
        let id = "ws-1"
        XCTAssertEqual(store.activeJobs(in: id).map(\.id), ["queued", "active"])
        var telemetry = LiveJobTelemetry(job: store.jobs[3])
        telemetry.workflowProgress = 0.72
        store.generationLive.liveTelemetryByJob["active"] = telemetry
        XCTAssertEqual(store.workspaceQueueSnapshot(workspaceId: id).runningJob?.workflowProgress, 0.72)
        store.jobs[3].phase = .done
        XCTAssertNil(store.workspaceQueueSnapshot(workspaceId: id).runningJob)
        XCTAssertEqual(store.activeJobs(in: id).map(\.id), ["queued"])
        store.jobs[1].phase = .generating
        XCTAssertEqual(store.workspaceQueueSnapshot(workspaceId: id).runningJob?.id, "queued")
        store.jobs.removeAll()
        XCTAssertTrue(store.activeJobs(in: "B").isEmpty)
    }

    // MARK: - 1. WorkspaceSection restoration

    func testWorkspaceSectionIncludesAssetsInSegmentOrderAndRoundTripsCodable() throws {
        XCTAssertEqual(WorkspaceSection.allCases, [.workflows, .assets, .gallery, .agent])
        let encoded = try JSONEncoder().encode(WorkspaceSection.assets)
        let decoded = try JSONDecoder().decode(WorkspaceSection.self, from: encoded)
        XCTAssertEqual(decoded, .assets)

        // Ensure previously persisted sections still decode identically.
        let legacyWorkflows = try JSONDecoder().decode(WorkspaceSection.self, from: Data(#""workflows""#.utf8))
        let legacyAgent = try JSONDecoder().decode(WorkspaceSection.self, from: Data(#""agent""#.utf8))
        XCTAssertEqual(legacyWorkflows, .workflows)
        XCTAssertEqual(legacyAgent, .agent)
    }

    // MARK: - 3. Live Queue button

    func testQueueButtonCountsOnlyOpenJobsFromTheCurrentServer() {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("portal-queue-test-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(
            persistence: PortalPersistence(directory: dir),
            secrets: InMemorySecretStore(), autoRecoverJobs: false
        )
        func indicator() -> PortalQueueIndicator {
            PortalQueueIndicator(store.workspaceQueueSnapshot(workspaceId: "ws-1"))
        }
        store.jobs = [
            makeJob(id: "other", workspaceId: "ws-2", phase: .generating),
            makeJob(id: "j-done", phase: .done),
            makeJob(id: "j-fail", phase: .failed),
            makeJob(id: "j-cancel", phase: .cancelled),
            makeJob(id: "j-partial", phase: .partial)
        ]
        XCTAssertEqual(indicator().activeCount, 0)
        XCTAssertNil(indicator().countText)
        XCTAssertTrue(indicator().accessibilityValue.isEmpty)

        store.jobs.append(makeJob(id: "waiting", phase: .waiting))
        XCTAssertNil(indicator().fraction)
        XCTAssertEqual(indicator().countText, "1")
        XCTAssertEqual(indicator().accessibilityValue, "1 waiting")

        var generating = makeJob(id: "running", phase: .generating, stepValue: 3, stepMax: 6)
        generating.totalNodes = 10
        generating.completedNodes = 3
        generating.currentNodeId = "1"
        store.jobs.append(generating)
        XCTAssertEqual(indicator().activeCount, 2)
        XCTAssertEqual(indicator().countText, "1")
        XCTAssertEqual(indicator().fraction, 0.35)
        XCTAssertEqual(indicator().accessibilityValue, "1 running, 35 percent, 1 waiting")
        store.jobs.removeAll { $0.id == "waiting" }
        XCTAssertNil(indicator().countText)
        XCTAssertEqual(indicator().fraction, 0.35)
    }

    func testLargeQueueKeepsExactAccessibleCountWithoutFabricatingProgress() {
        let queue = HaloWorkspaceQueueSnapshot(
            workspaceId: "ws-1", runningJob: makeJob(id: "j-submit", phase: .submitting),
            waitingJobs: (1...100).map { makeJob(id: "wait-\($0)", phase: .waiting) }
        )
        let indicator = PortalQueueIndicator(queue)
        XCTAssertEqual(indicator.countText, "99+")
        XCTAssertNil(indicator.fraction)
        XCTAssertEqual(indicator.accessibilityValue, "1 running, 100 waiting")
    }

    func testQueueButtonReportsRealProgressAndOnlyTheWaitingCount() {
        let waiting = (1...3).map { makeJob(id: "q\($0)", phase: .waiting) }
        var runner = makeJob(id: "run", phase: .saving)
        runner.downloadProgress = 0.64
        let queue = HaloWorkspaceQueueSnapshot(workspaceId: "ws-1", runningJob: runner, waitingJobs: waiting)
        let running = PortalQueueIndicator(queue, feedback: .completed)
        XCTAssertEqual(running.countText, "3")
        XCTAssertEqual(running.fraction, 0.64)
        XCTAssertNil(running.feedback, "Do not show a check while work is still running")
        let issue = PortalQueueIndicator(queue, feedback: .needsAttention)
        XCTAssertEqual(issue.countText, "3")
        XCTAssertEqual(issue.feedback, .needsAttention)
        XCTAssertEqual(issue.accessibilityValue, "1 running, 64 percent, 3 waiting, A run needs attention")
        let empty = HaloWorkspaceQueueSnapshot(workspaceId: "ws-1", runningJob: nil, waitingJobs: [])
        XCTAssertEqual(PortalQueueIndicator(empty, feedback: .completed).accessibilityValue, "Completed")
    }

    func testQueueFeedbackFollowsNewOutcomesPerServerAndAcknowledgesOnlyOneServer() {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("queue-feedback-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir),
                             secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let live = store.generationLive
        store.jobs = [
            makeJob(id: "old", phase: .failed),
            makeJob(id: "one", phase: .generating),
            makeJob(id: "two", phase: .waiting),
            makeJob(id: "other", workspaceId: "ws-2", phase: .saving)
        ]
        XCTAssertTrue(live.queueFeedback.isEmpty, "History must not trigger notifications")
        store.updateJob("one") { $0.phase = .failed }
        XCTAssertEqual(live.queueFeedback["ws-1"], .needsAttention)
        store.updateJob("two") { $0.phase = .done }
        XCTAssertEqual(live.queueFeedback["ws-1"], .needsAttention)
        store.updateJob("other") { $0.phase = .done }
        XCTAssertEqual(live.queueFeedback["ws-2"], .completed)
        live.acknowledgeQueue("ws-1")
        XCTAssertNil(live.queueFeedback["ws-1"])
        XCTAssertEqual(live.queueFeedback["ws-2"], .completed)
        store.updateJob("old") { $0.errorMessage = "diagnostic update" }
        XCTAssertNil(live.queueFeedback["ws-1"])
        live.acknowledgeQueue("ws-2")
    }

    func testQueueCancelDoesNotSignalSuccessAndPartialResultsNeedAttention() {
        let live = GenerationLiveState()
        live.recordQueueFinish(makeJob(phase: .cancelled))
        XCTAssertTrue(live.queueFeedback.isEmpty)
        live.recordQueueFinish(makeJob(phase: .done))
        XCTAssertEqual(live.queueFeedback["ws-1"], .completed)
        live.recordQueueFinish(makeJob(phase: .partial))
        XCTAssertEqual(live.queueFeedback["ws-1"], .needsAttention)
    }

    // MARK: - 4. Workflow Card 12pt Live Status Badge

    func testWorkflowCardLiveBadgeFormatsAllActivePhasesAndIgnoresTerminal() {
        let submitting = makeJob(id: "j1", workflowId: "wf-a", phase: .submitting)
        XCTAssertEqual(
            PortalWorkflowCardLiveBadge.evaluate(
                workflowId: "wf-a",
                jobs: [submitting],
                resolved: { $0 },
                queuePositionFallback: { _ in nil }
            ),
            PortalWorkflowCardLiveBadge(text: "Starting…", isPulsing: true)
        )

        let queued = makeJob(id: "j2", workflowId: "wf-a", phase: .waiting)
        XCTAssertEqual(
            PortalWorkflowCardLiveBadge.evaluate(
                workflowId: "wf-a",
                jobs: [queued],
                resolved: { $0 },
                queuePositionFallback: { _ in 2 }
            ),
            PortalWorkflowCardLiveBadge(text: "Queued · #2", isPulsing: false)
        )

        var generatingSteps = makeJob(
            id: "j3",
            workflowId: "wf-a",
            phase: .generating,
            progress: 0.1,
            stepValue: 8,
            stepMax: 20
        )
        generatingSteps.completedNodes = 2
        generatingSteps.totalNodes = 5
        XCTAssertEqual(
            PortalWorkflowCardLiveBadge.evaluate(
                workflowId: "wf-a",
                jobs: [queued, generatingSteps],
                resolved: { $0 },
                queuePositionFallback: { _ in nil }
            ),
            PortalWorkflowCardLiveBadge(text: "Generating · 48%", isPulsing: true, progress: 0.48)
        )

        let generatingProgressOnly = makeJob(id: "j4", workflowId: "wf-a", phase: .generating, progress: 0.65)
        XCTAssertEqual(
            PortalWorkflowCardLiveBadge.evaluate(
                workflowId: "wf-a",
                jobs: [generatingProgressOnly],
                resolved: { $0 },
                queuePositionFallback: { _ in nil }
            ),
            PortalWorkflowCardLiveBadge(text: "Generating…", isPulsing: true)
        )

        let saving = makeJob(
            id: "j5",
            workflowId: "wf-a",
            phase: .saving,
            expectedCount: 4,
            savedWorkIds: ["w1"]
        )
        XCTAssertEqual(
            PortalWorkflowCardLiveBadge.evaluate(
                workflowId: "wf-a",
                jobs: [saving],
                resolved: { $0 },
                queuePositionFallback: { _ in nil }
            ),
            PortalWorkflowCardLiveBadge(text: "Saving · 1/4", isPulsing: true)
        )

        let tail = makeJob(id: "j6", workflowId: "wf-a", phase: .waiting, queuePosition: 5)
        let head = makeJob(id: "j7", workflowId: "wf-a", phase: .waiting, queuePosition: 2)
        func badge(for jobs: [GenerationJob]) -> PortalWorkflowCardLiveBadge? {
            .evaluate(workflowId: "wf-a", jobs: jobs, resolved: { $0 }, queuePositionFallback: { _ in nil })
        }
        XCTAssertEqual(badge(for: [tail, head])?.text, "Queued · #2")
        XCTAssertNil(badge(for: [tail, head])?.progress)
        XCTAssertEqual(badge(for: [tail, saving, head, generatingSteps])?.progress, 0.48)
        var download = saving
        download.downloadProgress = 0.31
        XCTAssertEqual(badge(for: [tail, download])?.progress, 0.31)

        // Different workflow ID or terminal job returns nil.
        XCTAssertNil(
            PortalWorkflowCardLiveBadge.evaluate(
                workflowId: "wf-other",
                jobs: [generatingSteps],
                resolved: { $0 },
                queuePositionFallback: { _ in nil }
            )
        )
        XCTAssertNil(
            PortalWorkflowCardLiveBadge.evaluate(
                workflowId: "wf-a",
                jobs: [makeJob(id: "j-done", workflowId: "wf-a", phase: .done)],
                resolved: { $0 },
                queuePositionFallback: { _ in nil }
            )
        )
    }

    // MARK: - 5. Route A Polished Spec Tokens & Reduce Motion


    // MARK: - 6. AppStore Workspace Section Routing for `.assets`

    func testAppStorePersistsAssetsSectionIndependentlyPerWorkspace() {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("portal-265-test-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let store = AppStore(
            persistence: PortalPersistence(directory: dir),
            secrets: InMemorySecretStore(),
            autoRecoverJobs: false
        )
        let ws1 = Workspace(
            id: "ws-1",
            name: "Studio",
            connectionId: "conn-1",
            section: .workflows,
            recentWorkflowId: nil,
            activeConversationId: nil,
            createdAt: Date()
        )
        let ws2 = Workspace(
            id: "ws-2",
            name: "Lab",
            connectionId: "conn-2",
            section: .agent,
            recentWorkflowId: nil,
            activeConversationId: nil,
            createdAt: Date()
        )
        store.workspaces = [ws1, ws2]
        store.activeWorkspaceId = ws1.id

        store.setWorkspaceSection(.assets)
        XCTAssertEqual(store.activeWorkspace?.section, .assets)
        XCTAssertEqual(store.workspaces.first(where: { $0.id == "ws-2" })?.section, .agent)

        store.switchWorkspace(to: ws2.id)
        XCTAssertEqual(store.activeWorkspace?.section, .agent)

        store.switchWorkspace(to: ws1.id)
        XCTAssertEqual(store.activeWorkspace?.section, .assets)
        XCTAssertEqual(store.shownPage.section, .assets)
    }

    /// Every page listens to the store. If a change of page went through it, all of them would be laid out again.
    @MainActor
    func testChangeOfPageDoesNotAnnounceTheStore() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let persistence = PortalPersistence(directory: directory)
        let store = AppStore(persistence: persistence, secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let workspace = Workspace(
            id: "ws-1", name: "Studio", connectionId: "conn-1", section: .workflows,
            recentWorkflowId: nil, activeConversationId: nil, createdAt: Date()
        )
        store.workspaces = [workspace]
        store.activeWorkspaceId = workspace.id
        let library = LibrarySession(), files = ServerAssetViewerSession(), results = WorkViewerSession()

        var changes = 0
        let bag = store.objectWillChange.sink { _ in changes += 1 }
        defer { bag.cancel() }
        let page = expectation(description: "The page in view is announced on its own")
        withObservationTracking { _ = store.shownPage.section } onChange: { page.fulfill() }
        let viewers = expectation(description: "Closed viewers stay silent")
        viewers.isInverted = true
        withObservationTracking {
            _ = (library.viewingWork, library.activeViewingID, files.preview == nil, files.activeID, results.show == nil, results.away)
        } onChange: { viewers.fulfill() }

        store.setWorkspaceSection(.gallery)
        library.closeViewer()
        files.close()
        results.close()

        XCTAssertEqual(changes, 0)
        XCTAssertEqual(store.shownPage.section, .gallery)
        XCTAssertTrue(store.isInView(.gallery))
        let shown = try XCTUnwrap(store.activeWorkspace)
        XCTAssertEqual(shown.section, .gallery, "The page is still kept with its server")
        XCTAssertTrue(shown.matches(workspace))
        wait(for: [page, viewers], timeout: 0.1)

        store.workspaces[0].name = "Lab"
        XCTAssertEqual(changes, 1, "Everything else about a server still reaches every view")
        XCTAssertFalse(try XCTUnwrap(store.activeWorkspace).matches(workspace))
        store.activeRoute = .settings
        XCTAssertFalse(store.isInView(.gallery))
    }

    /// Workflows stays as it is when another page comes forward, but not when its way to Run was made for another look.
    @MainActor
    func testWorkflowsPageIsOnlyLaidOutAgainForItsOwnSake() {
        let state = PortalRunTransitionState()
        var workspace = Workspace(
            id: "ws-1", name: "Studio", connectionId: "conn-1", section: .workflows,
            recentWorkflowId: "wf-1", activeConversationId: nil, createdAt: Date()
        )
        func page(isDark: Bool = false) -> WorkflowsPage {
            WorkflowsPage(workspace: workspace, transitionState: state, setting: .init(isDark: isDark), onOpen: { _ in })
        }
        let first = page()
        workspace.section = .gallery
        XCTAssertEqual(first, page())
        XCTAssertNotEqual(first, page(isDark: true))
        workspace.recentWorkflowId = "wf-2"
        XCTAssertNotEqual(first, page())
    }
}
