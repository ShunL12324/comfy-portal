import XCTest
@testable import ComfyPortal

private final class ConsentProtocol: URLProtocol {
    nonisolated(unsafe) static var hosts: [String] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "text/event-stream"])
        else { return }
        Self.hosts.append(url.host() ?? "")
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data("data: {\"choices\":[{\"delta\":{\"content\":\"Hello\"}}]}\n\ndata: [DONE]\n\n".utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

/// Nothing goes to an AI provider the user has not allowed.
@MainActor
final class ComfyPortalAgentConsentTests: XCTestCase {
    private var directory = URL(fileURLWithPath: "/")

    override func setUp() async throws {
        ConsentProtocol.hosts = []
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    }

    override func tearDown() async throws { try? FileManager.default.removeItem(at: directory) }

    private func makeStore() -> AppStore {
        let settings = URLSessionConfiguration.ephemeral
        settings.protocolClasses = [ConsentProtocol.self]
        return AppStore(
            persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(),
            agentService: AgentService(session: URLSession(configuration: settings)), autoRecoverJobs: false
        )
    }

    private func provider(_ endpoint: String, id: String = "p", model: String = "fixture") -> AIProviderConfig {
        AIProviderConfig(
            id: id, format: .chatCompletions, endpoint: endpoint, model: model, temperature: 0.4,
            customSystemPrompt: "", hasAPIKey: false, isConfigured: true
        )
    }

    private func ready() throws -> (AppStore, String) {
        let store = makeStore()
        try store.saveAIProvider(provider("https://one.example/v1"), apiKey: nil)
        XCTAssertTrue(store.aiProvider.isConfigured)
        store.workspaces = [Workspace(id: "w", name: "Studio", connectionId: "c", section: .agent, createdAt: Date())]
        return (store, store.ensureActiveConversation(for: "w").id)
    }

    private func texts(_ store: AppStore) -> [String] { store.conversations[0].messages.map(\.text) }

    func testNothingIsSentBeforeTheProviderIsAllowed() async throws {
        let (store, chat) = try ready()
        let file = AgentAttachment(id: "a", name: "notes.txt", textPreview: "Notes", isImage: false)
        store.addAttachment(file, to: chat)
        store.updateConversationDraft(chat, text: "Less contrast")
        store.sendAgentMessage(conversationId: chat)
        XCTAssertEqual(store.agentConsentRequest?.recipient, "one.example")
        // The sheet was closed.
        store.agentConsentRequest = nil
        XCTAssertTrue(store.conversations[0].messages.isEmpty)
        XCTAssertEqual(store.conversations[0].draftText, "Less contrast")
        XCTAssertEqual(store.conversations[0].pendingAttachments, [file])
        // Not by the way that every turn takes, either.
        store.launchAgentTurn(conversationId: chat, text: "Less contrast")
        XCTAssertNil(store.activeAgentTasks[chat])
        XCTAssertFalse(store.agentLive.isWorking(chat))
        XCTAssertTrue(ConsentProtocol.hosts.isEmpty)
    }

    func testAllowingSendsWhatWaitedAndIsRemembered() async throws {
        let (store, chat) = try ready()
        store.updateConversationDraft(chat, text: "My draft")
        store.sendAgentMessage(conversationId: chat, overrideText: "Check the server")
        let request = try XCTUnwrap(store.agentConsentRequest)
        store.allowAgentConsent(request)
        store.allowAgentConsent(request)
        XCTAssertNil(store.agentConsentRequest)
        await store.activeAgentTasks[chat]?.value
        XCTAssertEqual(texts(store), ["Check the server", "Hello"])
        XCTAssertEqual(store.conversations[0].draftText, "My draft")

        store.sendAgentMessage(conversationId: chat)
        XCTAssertNil(store.agentConsentRequest)
        await store.activeAgentTasks[chat]?.value
        XCTAssertEqual(ConsentProtocol.hosts, ["one.example", "one.example"])

        store.flushPersistence()
        XCTAssertTrue(makeStore().mayAgentSend)
    }

    func testAnotherHostAsksAgainAndAnotherModelDoesNot() throws {
        let (store, chat) = try ready()
        store.allowAgentRecipient("one.example")
        try store.saveAIProvider(provider("https://ONE.example/v2", model: "other"), apiKey: nil)
        XCTAssertTrue(store.mayAgentSend)

        try store.saveAIProvider(provider("https://two.example/v1", id: "q"), apiKey: nil)
        XCTAssertFalse(store.mayAgentSend)
        store.sendAgentMessage(conversationId: chat, overrideText: "Hi")
        let request = try XCTUnwrap(store.agentConsentRequest)
        XCTAssertEqual(request.recipient, "two.example")
        // An answer is for the host that was named, not for the one in use since.
        try store.saveAIProvider(provider("https://three.example/v1", id: "q"), apiKey: nil)
        store.allowAgentConsent(request)
        XCTAssertEqual(store.agentConsents, ["one.example"])
        XCTAssertTrue(ConsentProtocol.hosts.isEmpty)

        store.selectAIConfiguration("p")
        XCTAssertTrue(store.mayAgentSend)
        XCTAssertTrue(store.removeAIConfiguration("p"))
        XCTAssertTrue(store.agentConsents.isEmpty, "a host out of sight is forgotten")
    }

    func testWithdrawingStopsRepliesRetriesAndTheQueue() async throws {
        let (store, chat) = try ready()
        store.allowAgentRecipient("one.example")
        store.sendAgentMessage(conversationId: chat, overrideText: "First")
        store.updateConversationDraft(chat, text: "Second")
        store.enqueueAgentMessage(conversationId: chat, stopCurrent: false)
        XCTAssertEqual(store.conversations[0].followUps.count, 1)
        let turn = store.activeAgentTasks[chat]
        store.withdrawAgentRecipient("one.example")
        await turn?.value
        XCTAssertFalse(store.agentLive.isWorking(chat))
        ConsentProtocol.hosts = []

        let stopped = try XCTUnwrap(store.conversations[0].messages.last)
        XCTAssertEqual(stopped.stopped, true)
        store.retryAgentReply(conversationId: chat, messageId: stopped.id)
        XCTAssertEqual(store.agentConsentRequest?.waiting, .retry(messageID: stopped.id))
        XCTAssertEqual(store.conversations[0].messages.last?.id, stopped.id)

        store.followUpTargets[store.conversations[0].followUps[0].id] = store.followUpTarget(for: store.conversations[0])
        store.sendNextQueuedAgentMessage(conversationId: chat)
        XCTAssertEqual(store.conversations[0].followUps.map(\.text), ["Second"])
        XCTAssertNil(store.activeAgentTasks[chat])
        XCTAssertTrue(ConsentProtocol.hosts.isEmpty)
        store.flushPersistence()
        XCTAssertFalse(makeStore().mayAgentSend)
    }

    func testAToolThatEndsAfterwardsDoesNotReport() throws {
        let (store, chat) = try ready()
        let config = store.aiProvider
        let exchange = AgentToolExchange(
            turnID: UUID(), configurationID: config.id, format: config.format, endpoint: config.endpoint, model: config.model,
            call: AgentToolCall(id: "tool", name: "server_status", arguments: "{}")
        )
        store.conversations[0].messages = [
            AgentMessage(id: "tool", isUser: false, text: "", attachments: [], toolExchange: exchange, isError: false, createdAt: Date())
        ]
        store.settleAgentTool(conversationId: chat, messageId: "tool", result: "Private")
        XCTAssertEqual(store.conversations[0].messages[0].toolExchange?.result, "Private")
        XCTAssertNil(store.activeAgentTasks[chat])
        XCTAssertFalse(store.agentLive.isWorking(chat))
        XCTAssertTrue(ConsentProtocol.hosts.isEmpty)
    }
}
