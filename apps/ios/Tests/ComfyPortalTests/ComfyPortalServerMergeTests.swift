import XCTest
@testable import ComfyPortal

final class ComfyPortalServerMergeTests: XCTestCase {
    private func conn(_ id: String, host: String, ssl: Bool = false) -> ServerConnection {
        ServerConnection(id: id, name: host, host: host, useSSL: ssl, online: false, hasToken: false, revision: 1)
    }

    private func ws(_ id: String, _ name: String, conn: String, age: TimeInterval, recent: String? = nil) -> Workspace {
        Workspace(
            id: id, name: name, connectionId: conn, section: .workflows,
            recentWorkflowId: recent, activeConversationId: nil,
            createdAt: Date(timeIntervalSince1970: 1_000_000 + age)
        )
    }

    private func wf(_ id: String, ws: String, title: String) -> WorkflowDocument {
        WorkflowDocument(
            id: id, workspaceId: ws, title: title, source: .imported, nodes: [:],
            pinnedNodeIDs: [], bypassedNodeIDs: [], randomizeSeedNodeIDs: [],
            isFavorite: false, pinOrder: 0, isHidden: false, coverWorkId: nil, savedAt: Date()
        )
    }

    private func conversation(_ id: String, ws: String) -> AgentConversation {
        AgentConversation(
            id: id, workspaceId: ws, title: "Chat", trackedWorkflowId: nil, messages: [],
            draftText: "", pendingAttachments: [], checkpoint: nil, updatedAt: Date()
        )
    }

    func testOneServerPerWorkspaceIsUnchanged() {
        var state = PortalPersistedState()
        state.connections = [conn("c1", host: "studio.local:8188"), conn("c2", host: "10.0.0.5:8188")]
        state.workspaces = [ws("w1", "Studio", conn: "c1", age: 0), ws("w2", "Lab", conn: "c2", age: 10)]
        state.workflows = [wf("a", ws: "w1", title: "A"), wf("b", ws: "w2", title: "B")]
        let result = PortalServerMerge.merge(state)
        XCTAssertEqual(result.mergedCount, 0)
        XCTAssertEqual(result.state.workspaces.map(\.id), ["w1", "w2"])
        XCTAssertEqual(result.state.connections.map(\.id), ["c1", "c2"])
    }

    func testWorkspacesOnTheSameServerMergeIntoTheOldestKeepingEverything() {
        var state = PortalPersistedState()
        // Same server twice: one shared connection, plus a separate record with the same address.
        state.connections = [
            conn("c1", host: "studio.local:8188"),
            conn("c3", host: "Studio.Local:8188/"),
            conn("c2", host: "10.0.0.5:8188"),
        ]
        state.workspaces = [
            ws("newer", "Studio B", conn: "c1", age: 50, recent: "b1"),
            ws("oldest", "Studio", conn: "c1", age: 0),
            ws("other", "Lab", conn: "c2", age: 20),
            ws("third", "Studio C", conn: "c3", age: 80),
        ]
        state.workflows = [
            wf("a1", ws: "oldest", title: "Portrait"),
            wf("b1", ws: "newer", title: "Portrait"),
            wf("c1wf", ws: "third", title: "Upscale"),
            wf("l1", ws: "other", title: "Lab flow"),
        ]
        state.conversations = [conversation("conv-new", ws: "newer"), conversation("conv-old", ws: "oldest")]
        state.hiddenServerWorkflows = ["newer": ["x.json", "y.json"], "oldest": ["x.json"]]
        state.activeWorkspaceId = "third"

        let result = PortalServerMerge.merge(state)
        let merged = result.state

        XCTAssertEqual(result.mergedCount, 2)
        XCTAssertEqual(Set(merged.workspaces.map(\.id)), ["oldest", "other"])
        XCTAssertEqual(merged.workspaces.first(where: { $0.id == "oldest" })?.recentWorkflowId, "b1")
        // Every workflow is kept, same-named ones side by side.
        XCTAssertEqual(merged.workflows.count, 4)
        XCTAssertEqual(merged.workflows.filter { $0.workspaceId == "oldest" }.map(\.id).sorted(), ["a1", "b1", "c1wf"])
        XCTAssertEqual(merged.workflows.filter { $0.title == "Portrait" }.count, 2)
        XCTAssertEqual(merged.workflows.first(where: { $0.id == "l1" })?.workspaceId, "other")
        // Conversations move, hidden files union, the active server follows.
        XCTAssertEqual(Set(merged.conversations.map(\.workspaceId)), ["oldest"])
        XCTAssertEqual(merged.hiddenServerWorkflows["oldest"]?.sorted(), ["x.json", "y.json"])
        XCTAssertNil(merged.hiddenServerWorkflows["newer"])
        XCTAssertEqual(merged.activeWorkspaceId, "oldest")
        // The duplicate connection record is dropped; the survivor's stays.
        XCTAssertEqual(Set(merged.connections.map(\.id)), ["c1", "c2"])

        // Running it again changes nothing.
        XCTAssertEqual(PortalServerMerge.merge(merged).mergedCount, 0)
    }

    func testEndpointKeyIgnoresCaseAndTrailingSlashButNotScheme() {
        XCTAssertEqual(
            PortalServerMerge.endpointKey(conn("a", host: "Studio.local:8188/")),
            PortalServerMerge.endpointKey(conn("b", host: "studio.local:8188"))
        )
        XCTAssertNotEqual(
            PortalServerMerge.endpointKey(conn("a", host: "studio.local:8188", ssl: true)),
            PortalServerMerge.endpointKey(conn("b", host: "studio.local:8188"))
        )
    }
}
