import XCTest
@testable import ComfyPortal

/// What Generate says and does, and Quick Action moving from one node to another.
@MainActor
final class ComfyPortalGenerateTests: XCTestCase {
    private var folder: URL!
    private var store: AppStore!
    private var workflow: WorkflowDocument!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("generate-\(UUID().uuidString)")
        store = AppStore(persistence: PortalPersistence(directory: folder), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        store.connections = [
            ServerConnection(id: "c1", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        ]
        store.workspaces = [
            Workspace(id: "w1", name: "Studio", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        ]
        store.activeWorkspaceId = "w1"
        let json = #"{"5":{"class_type":"KSampler","inputs":{"seed":11,"steps":20}},"8":{"class_type":"LoadImage","inputs":{"image":"a.png"}},"9":{"class_type":"LoadImage","inputs":{"image":"b.png"}}}"#
        workflow = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "w1", defaultTitle: "Cabin")
        store.workflows = [workflow]
    }

    override func tearDown() async throws {
        store.persistence.flushPendingSaves()
        try? FileManager.default.removeItem(at: folder)
    }

    private var session: RunSessionDraft {
        RunSessionDraft(id: "s1", workspaceId: "w1", sourceWorkflowId: workflow.id, sourceWorkId: nil, document: workflow)
    }

    private func job(_ phase: JobPhase) -> GenerationJob {
        GenerationJob(
            id: "j1", promptId: "p1", workspaceId: "w1", connectionId: "c1", connectionRevision: 1, workflowId: workflow.id,
            workflowTitle: workflow.title, origin: .workflow, phase: phase, progress: 0, totalNodes: 4, expectedCount: 1,
            savedWorkIds: [], frozenWorkflow: workflow, createdAt: Date(), enqueueBatchId: "b1"
        )
    }

    func testAnIdleCapsuleSaysWhatATapWillDo() {
        let generation = RunGeneration()
        func face(isBusy: Bool = false) -> RunGeneration.Face {
            generation.face(for: session, active: nil, position: nil, isBusy: isBusy, in: store)
        }
        XCTAssertEqual(face(), .ready(title: "Generate", isEnabled: true))
        XCTAssertEqual(face(isBusy: true), .ready(title: "Queue", isEnabled: true))
        store.connections[0].online = false
        XCTAssertEqual(face(), .offline(isAsking: false), "A server that is away can be asked again")
    }

    func testAskingAnAbsentServerAgainSaysWhyItFailed() async throws {
        store.connections[0].online = false
        store.connections[0].host = "127.0.0.1:1"
        store.connections[0].schemeExplicit = true
        let generation = RunGeneration()
        generation.reconnect(session, in: store)
        XCTAssertEqual(generation.face(for: session, active: nil, position: nil, isBusy: false, in: store), .offline(isAsking: true))
        for _ in 0..<300 where generation.isReconnecting { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertFalse(generation.isReconnecting)
        XCTAssertEqual(store.toast?.message, store.connections[0].lastFailureMessage)
        XCTAssertNotNil(store.toast)
    }

    func testARunNamesItsPlaceAndThenItsNodeAndSteps() {
        let generation = RunGeneration()
        func face(_ job: GenerationJob, position: Int? = nil) -> RunGeneration.Face {
            generation.face(for: session, active: job, position: position, isBusy: true, in: store)
        }
        XCTAssertEqual(face(job(.waiting), position: 2), .live(title: "Queued", detail: "Position 2", canStop: true, isWaiting: true))
        XCTAssertEqual(face(job(.submitting)), .live(title: "Submitting", detail: nil, canStop: false, isWaiting: false))
        var sampling = job(.generating)
        (sampling.currentNodeId, sampling.stepValue, sampling.stepMax) = ("5", 6, 20)
        XCTAssertEqual(face(sampling), .live(title: "KSampler", detail: "6 / 20", canStop: true, isWaiting: false))
        XCTAssertEqual(RunProgress(sampling).part ?? 0, 0.3, accuracy: 0.001)
        sampling.stepMax = nil
        XCTAssertEqual(face(sampling), .live(title: "KSampler", detail: nil, canStop: true, isWaiting: false), "No measure, no number")
    }

    /// What the capsule says when these jobs come one after another, with the seconds between them.
    private func spoken(
        _ moments: [(after: TimeInterval, job: GenerationJob?)], by words: RunWords? = nil, _ generation: RunGeneration? = nil
    ) -> [String?] {
        let words = words ?? RunWords(), generation = generation ?? RunGeneration()
        return moments.map { moment in
            PortalClock.shared.advance(moment.after)
            let face = generation.face(for: session, active: moment.job, position: nil, isBusy: false, in: store)
            words.follow(.init(moment.job, face))
            guard case .live(let title, let detail, _, _)? = words.face else { return nil }
            return [title, detail].compactMap { $0 }.joined(separator: " ")
        }
    }

    private func working(on node: String?, step: Int? = nil) -> GenerationJob {
        var job = job(.generating)
        (job.currentNodeId, job.stepValue, job.stepMax) = (node, step, step == nil ? nil : 20)
        return job
    }

    func testANameStaysUntilItHasBeenReadAndQuickNodesAreLeftOut() {
        PortalClock.shared.isManual = true
        defer { PortalClock.shared.isManual = false }
        let said = spoken([
            (0, nil), (0, job(.submitting)), (0.1, working(on: "8")), (0.1, working(on: "5")), (0.3, working(on: "5")),
            (0.05, working(on: "5", step: 3)), (1, working(on: "8")), (0.1, nil)
        ])
        XCTAssertEqual(said, [nil, "Submitting", "Submitting", "Submitting", "KSampler", "KSampler 3 / 20", "Load Image", nil])
    }

    func testWhatIsSaidBetweenTwoNodesHasToLast() {
        PortalClock.shared.isManual = true
        defer { PortalClock.shared.isManual = false }
        let said = spoken([
            (0, working(on: "5", step: 20)), (1, working(on: nil)), (0.3, working(on: "8")),
            (1, working(on: nil)), (0.3, working(on: nil)), (0.2, working(on: nil)), (0.5, job(.saving)), (0.1, nil)
        ])
        XCTAssertEqual(said, [
            "KSampler 20 / 20", "KSampler 20 / 20", "Load Image", "Load Image", "Load Image", "Generating", "Generating", nil
        ])
    }

    func testStoppingIsSaidAtOnce() {
        PortalClock.shared.isManual = true
        defer { PortalClock.shared.isManual = false }
        let words = RunWords(), generation = RunGeneration(), run = working(on: "5")
        XCTAssertEqual(spoken([(0, run), (0.1, working(on: "8"))], by: words, generation), ["KSampler", "KSampler"])
        generation.arm(run.id)
        generation.stop(run, in: store)
        XCTAssertEqual(spoken([(0, run)], by: words, generation), ["Stopping"])
    }

    /// Between the last step and the file on this device lies the network. The picture was clear by then.
    func testThePictureOfARunNeverGoesBackToNoise() {
        func reached(_ phase: JobPhase, nodes: Int? = nil, download: Double? = nil) -> CGFloat {
            var run = job(phase)
            (run.completedNodes, run.downloadProgress) = (nodes, download)
            return RunLatentPicture.reached(by: run)
        }
        XCTAssertEqual([reached(.waiting), reached(.generating)], [0, 0], "Nothing to show yet")
        let way = [
            reached(.generating, nodes: 1), reached(.generating, nodes: 3), reached(.saving), reached(.saving, download: 0),
            reached(.saving, download: 0.4), reached(.done), RunLatentPicture.reached(by: nil)
        ]
        XCTAssertEqual(way, [0.25, 0.75, 1, 1, 1, 1, 1])
    }

    func testASecondTapDoesNotStopTheRunItJustStarted() {
        let generation = RunGeneration()
        generation.stop(job(.generating), in: store)
        XCTAssertNil(generation.stoppingID)
        generation.arm("another run")
        generation.stop(job(.generating), in: store)
        XCTAssertNil(generation.stoppingID)
    }

    func testOnlyAFinishedOrAFailedRunIsAnnounced() {
        let generation = RunGeneration()
        for phase: JobPhase? in [.cancelled, nil, .partial] { generation.ended(phase) }
        XCTAssertEqual([generation.finishes, generation.failures], [0, 0])
        generation.ended(.done)
        generation.ended(.failed)
        XCTAssertEqual([generation.finishes, generation.failures], [1, 1])
    }

    func testAMissingInputIsPointedAtEveryTimeItIsAskedFor() {
        let generation = RunGeneration()
        generation.ask(for: "8")
        generation.ask(for: "8")
        XCTAssertEqual(generation.missing.node, "8")
        XCTAssertEqual(generation.missing.count, 2)
    }

    func testQuickActionMovesAtOnceAndUndoTakesItBack() {
        XCTAssertTrue(store.setQuickAction(workspaceId: "w1", workflowId: workflow.id, nodeId: "8"))
        XCTAssertNil(store.toast, "The first one replaces nothing")
        XCTAssertTrue(store.setQuickAction(workspaceId: "w1", workflowId: workflow.id, nodeId: "9"))
        XCTAssertEqual(store.quickAction?.targetNodeId, "9")
        store.undoToast()
        XCTAssertEqual(store.quickAction?.targetNodeId, "8")

        XCTAssertTrue(store.setQuickAction(workspaceId: "w1", workflowId: workflow.id, nodeId: "9"))
        store.clearQuickAction()
        store.undoToast()
        XCTAssertNil(store.quickAction, "An old notice does not bring back what was switched off since")
    }
}
