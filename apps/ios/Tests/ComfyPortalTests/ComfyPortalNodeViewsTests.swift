import SwiftUI
import UIKit
import XCTest
@testable import ComfyPortal

/// Every node class laid out for real: on Run and on its own page. A missing store, a label that pushes its row
/// wider than the screen or a control without a height shows up here.
@MainActor
final class ComfyPortalNodeViewsTests: XCTestCase {
    private var directory: URL!
    private var store: AppStore!
    private var window: UIWindow?

    override func setUp() async throws {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent("views-\(UUID().uuidString)", isDirectory: true)
        store = AppStore(persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(), autoRecoverJobs: false)
    }

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
        store = nil
        try? FileManager.default.removeItem(at: directory)
    }

    private func open(_ nodes: [WorkflowNode], inputs: [WorkflowNode] = [], bypassed: Set<String> = []) throws -> RunSessionDraft {
        let workflow = WorkflowDocument(
            id: UUID().uuidString, workspaceId: store.activeWorkspace?.id ?? "s", title: "Cabin", source: .imported,
            nodes: Dictionary(uniqueKeysWithValues: (nodes + inputs).map { ($0.id, $0) }), pinnedNodeIDs: nodes.map(\.id),
            bypassedNodeIDs: bypassed, randomizeSeedNodeIDs: [], isFavorite: false, pinOrder: 0, isHidden: false, coverWorkId: nil, savedAt: .now
        )
        store.workflows = [workflow]
        store.openWorkflow(workflow.id)
        return try XCTUnwrap(store.activeRunSession)
    }

    /// One window for the whole test; what it shows changes.
    private func show(_ view: some View, for seconds: TimeInterval) throws {
        let root = AnyView(view
            .environmentObject(store).environmentObject(store.generationLive).environmentObject(store.connectionLive)
            .environmentObject(store.agentLive))
        if let host = window?.rootViewController as? UIHostingController<AnyView> {
            host.rootView = root
        } else {
            let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
            window = UIWindow(windowScene: scene)
            window?.rootViewController = UIHostingController(rootView: root)
            window?.isHidden = false
        }
        window?.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(seconds))
    }

    private func pinned(_ session: RunSessionDraft) -> some View {
        let server = RunServer(session: session, store: store)
        return RunPinnedNodes(
            session: session, workflow: session.document,
            index: RunInputIndex(workflow: session.document, schemas: server.schemas, assets: server.assets), server: server,
            running: nil, uploading: nil, desk: RunDesks().desk(for: session), edits: RunEdits(), actions: NodeActions(edit: { _ in }, desk: NodeDesk())
        )
        .environmentObject(store)
    }

    private func prompt(in view: UIView?) -> PromptField.PromptTextView? {
        guard let view else { return nil }
        return (view as? PromptField.PromptTextView) ?? view.subviews.lazy.compactMap { self.prompt(in: $0) }.first
    }

    func testAPromptIsShownKeptAndSentAsTyped() throws {
        let typed = "a cabin, (rim light:1.2), ((fog))", added = ", (soft:0.8)"
        let node = WorkflowNode(id: "1", classType: "CLIPTextEncode", title: "Prompt", inputs: ["text": .string(typed)])
        try show(pinned(open([node])), for: 0.3)
        let field = try XCTUnwrap(prompt(in: window))
        func check(_ text: String, line: UInt = #line) {
            XCTAssertEqual(field.text, text, line: line)
            var looks = 0
            field.attributedText.enumerateAttributes(in: NSRange(location: 0, length: field.textStorage.length)) { _, _, _ in looks += 1 }
            XCTAssertEqual(looks, 1, "Every word looks the same", line: line)
        }
        check(typed)

        XCTAssertTrue(field.accessibilityActivate())
        XCTAssertTrue(field.isFirstResponder)
        XCTAssertEqual(field.selectedRange, NSRange(location: typed.utf16.count, length: 0))
        field.insertText(added)
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        check(typed + added)
        field.resignFirstResponder()

        let session = try XCTUnwrap(store.activeRunSession)
        try show(pinned(session), for: 0.1)
        check(typed + added)
        let sent = ComfyWorkflowParser.buildExecutablePrompt(from: session.document).prompt["1"] as? [String: Any]
        XCTAssertEqual((sent?["inputs"] as? [String: Any])?["text"] as? String, typed + added)
    }

    func testEveryNodeFitsAPhoneOnRun() throws {
        for type in (NodeCatalog.classes + NodeCatalog.linkOnly).sorted() {
            for sample in NodeCatalog.linkOnly.contains(type) ? [WorkflowNode(id: "9", classType: type, title: type, inputs: [:])] : NodeSamples.of(type) {
                let session = try open([sample])
                for width in [343.0, 361.0] {
                    let size = UIHostingController(rootView: pinned(session)).sizeThatFits(in: CGSize(width: width, height: 4000))
                    XCTAssertLessThanOrEqual(size.width, width + 0.5, type)
                    XCTAssertGreaterThanOrEqual(size.height, 44, type)
                    XCTAssertLessThan(size.height, 1400, type)
                }
            }
        }
    }

    func testEveryNodeOpensItsPage() throws {
        for type in NodeCatalog.classes.sorted() {
            let sample = NodeSamples.of(type)[0], session = try open([sample])
            let page = NodePage(
                nodeID: sample.id, workflow: session.document, titles: [:], session: session,
                server: RunServer(session: session, store: store), isRoot: true, open: { _ in }, close: {}
            )
            try show(NavigationStack { page.id(type) }, for: 0.01)
        }
    }

    /// The whole app with a workflow that holds a dozen classes at a time.
    func testRunOpensWithNodesOfEveryClass() async throws {
        _ = try await store.createWorkspace(name: "Studio", hostInput: "127.0.0.1:19991", token: nil, saveOfflineIfUnreachable: true)
        store.switchWorkspace(to: try XCTUnwrap(store.workspaces.first?.id))
        let types = NodeCatalog.classes.sorted()
        for start in stride(from: 0, to: types.count, by: 25) {
            let nodes = types[start..<min(start + 25, types.count)].enumerated().map { place, type in
                WorkflowNode(id: "\(place + 1)", classType: type, title: type, inputs: NodeSamples.of(type)[0].inputs)
            }
            _ = try open(nodes, bypassed: ["2"])
            try show(RootContainerView(), for: 0.9)
            XCTAssertNotNil(store.activeRunSession)
        }
    }
}
