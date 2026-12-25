import XCTest
@testable import ComfyPortal

/// Agent keeps one conversation per server; saved state with several is collapsed on load.
final class ComfyPortalSingleConversationTests: XCTestCase {
    private func chat(_ id: String, _ workspace: String, minutesAgo: Double, text: String = "") -> AgentConversation {
        AgentConversation(
            id: id, workspaceId: workspace, title: "", trackedWorkflowId: nil,
            messages: text.isEmpty ? [] : [AgentMessage(id: "m-\(id)", isUser: true, text: text, attachments: [], isError: false, createdAt: Date(timeIntervalSince1970: 1_700_000_000))],
            draftText: "", pendingAttachments: [],
            updatedAt: Date(timeIntervalSince1970: 1_700_000_000 - minutesAgo * 60)
        )
    }

    private func workspace(_ id: String, active: String?) -> Workspace {
        Workspace(id: id, name: id, connectionId: "c-\(id)", section: .agent, recentWorkflowId: nil,
                  activeConversationId: active, createdAt: Date(timeIntervalSince1970: 1_600_000_000))
    }

    func testKeepsTheMostRecentConversationOfEachServer() {
        var state = PortalPersistedState()
        state.workspaces = [workspace("studio", active: "old"), workspace("film", active: nil)]
        state.conversations = [
            chat("old", "studio", minutesAgo: 90, text: "first"),
            chat("new", "studio", minutesAgo: 5, text: "latest"),
            chat("mid", "studio", minutesAgo: 30, text: "middle"),
            chat("only", "film", minutesAgo: 60, text: "film"),
        ]
        let result = PortalSingleConversation.collapse(state)
        XCTAssertEqual(Set(result.state.conversations.map(\.id)), ["new", "only"])
        XCTAssertEqual(Set(result.dropped.map(\.id)), ["old", "mid"])
        XCTAssertEqual(result.state.workspaces.first { $0.id == "studio" }?.activeConversationId, "new")
        XCTAssertEqual(result.state.workspaces.first { $0.id == "film" }?.activeConversationId, "only")
    }

    func testCollapsingTwiceChangesNothing() {
        var state = PortalPersistedState()
        state.workspaces = [workspace("studio", active: nil)]
        state.conversations = [
            chat("a", "studio", minutesAgo: 10),
            chat("b", "studio", minutesAgo: 10),
        ]
        let once = PortalSingleConversation.collapse(state)
        XCTAssertEqual(once.state.conversations.count, 1, "ties resolve to one, deterministically")
        let twice = PortalSingleConversation.collapse(once.state)
        XCTAssertTrue(twice.dropped.isEmpty)
        XCTAssertEqual(twice.state.conversations.map(\.id), once.state.conversations.map(\.id))
        XCTAssertEqual(twice.state.workspaces.map(\.activeConversationId), once.state.workspaces.map(\.activeConversationId))
    }

    func testAServerWithoutConversationsHasNoActiveOne() {
        var state = PortalPersistedState()
        state.workspaces = [workspace("empty", active: "ghost")]
        let result = PortalSingleConversation.collapse(state)
        XCTAssertNil(result.state.workspaces.first?.activeConversationId)
        XCTAssertTrue(result.dropped.isEmpty)
    }

    @MainActor
    func testLoadingSavedStateWithSeveralThreadsKeepsOnlyTheLatest() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-373-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let persistence = PortalPersistence(directory: dir)
        var state = PortalPersistedState()
        state.workspaces = [workspace("studio", active: "old")]
        state.activeWorkspaceId = "studio"
        state.conversations = [
            chat("old", "studio", minutesAgo: 90, text: "first"),
            chat("new", "studio", minutesAgo: 5, text: "latest"),
        ]
        XCTAssertTrue(persistence.saveState(state))

        let store = AppStore(persistence: persistence, secrets: InMemorySecretStore(), autoRecoverJobs: false)
        XCTAssertEqual(store.conversations.map(\.id), ["new"])
        XCTAssertEqual(store.selectedConversation(in: "studio")?.messages.first?.text, "latest")
        store.flushPersistence()

        let again = AppStore(persistence: persistence, secrets: InMemorySecretStore(), autoRecoverJobs: false)
        XCTAssertEqual(again.conversations.map(\.id), ["new"], "the collapse was saved")
    }
}
