import XCTest
@testable import ComfyPortal

private final class AgentTurnProtocol: URLProtocol {
    /// Status and body for each request, in turn. The last one is kept.
    nonisolated(unsafe) static var answers: [(Int, String)] = []
    nonisolated(unsafe) static var bodies: [[String: Any]] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        if let stream = request.httpBodyStream {
            stream.open()
            var data = Data(), buffer = [UInt8](repeating: 0, count: 8192)
            while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 { data.append(contentsOf: buffer.prefix(count)) }
            stream.close()
            Self.bodies.append((try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:])
        }
        let (status, body) = Self.answers.count > 1 ? Self.answers.removeFirst() : Self.answers[0]
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

/// What the model is told, and what happens when a turn is stopped or refused.
final class ComfyPortalAgentTurnTests: XCTestCase {
    private let workspace = Workspace(id: "w", name: "Studio", connectionId: "c", section: .agent, createdAt: Date())

    override func setUp() {
        AgentTurnProtocol.answers = []
        AgentTurnProtocol.bodies = []
    }

    private func service() -> AgentService {
        let settings = URLSessionConfiguration.ephemeral
        settings.protocolClasses = [AgentTurnProtocol.self]
        return AgentService(session: URLSession(configuration: settings))
    }

    private func provider(_ format: AIAPIFormat, temperature: Double = 0.4) -> AIProviderConfig {
        AIProviderConfig(
            id: "p", format: format, endpoint: "https://fixture.example/v1", model: "fixture", temperature: temperature,
            customSystemPrompt: "", hasAPIKey: true, isConfigured: true
        )
    }

    private func said(_ text: String, user: Bool = false, error: Bool = false) -> AgentMessage {
        AgentMessage(id: UUID().uuidString, isUser: user, text: text, attachments: [], isError: error, createdAt: Date())
    }

    private func used(_ id: String, _ turn: UUID, _ result: String?, text: String = "", by provider: AIProviderConfig) -> AgentMessage {
        AgentMessage(
            id: id, isUser: false, text: text, attachments: [],
            toolExchange: AgentToolExchange(
                turnID: turn, configurationID: provider.id, format: provider.format, endpoint: provider.endpoint,
                model: provider.model, call: AgentToolCall(id: id, name: "workflow_inspect", arguments: "{}"), result: result, continued: true
            ),
            isError: false, createdAt: Date()
        )
    }

    private func body(_ config: AIProviderConfig, history: [AgentMessage], text: String = "") async throws -> [String: Any] {
        AgentTurnProtocol.answers = [(200, Self.done(config.format))]
        _ = try await service().sendTurn(
            config: config, apiKey: "k", workspace: workspace, connection: nil, activeWorkflow: nil,
            history: history, userText: text, onDelta: { _ in }
        )
        return try XCTUnwrap(AgentTurnProtocol.bodies.last)
    }

    private static func done(_ format: AIAPIFormat) -> String {
        let event = switch format {
        case .chatCompletions: #"{"choices":[{"delta":{"content":"Done"}}]}"#
        case .anthropic: #"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Done"}}"#
        case .responses: #"{"type":"response.output_text.delta","delta":"Done"}"#
        case .gemini: #"{"candidates":[{"content":{"parts":[{"text":"Done"}]}}]}"#
        }
        return "data: \(event)\n\n"
    }

    // MARK: What the model is told

    func testEveryStepOfAQuestionReachesTheModel() async throws {
        for format in AIAPIFormat.allCases {
            let config = provider(format), first = UUID(), second = UUID()
            let history = [
                said("Fix the seed", user: true), said("The request failed.", error: true),
                used("one", first, "first result", text: "Looking", by: config), used("two", first, "second result", by: config),
                used("three", second, "third result", by: config)
            ]
            let sent = try await body(config, history: history)
            let text = String(decoding: try JSONSerialization.data(withJSONObject: sent, options: .withoutEscapingSlashes), as: UTF8.self)
            for words in ["first result", "second result", "third result", "Looking", "Fix the seed"] {
                XCTAssertEqual(text.components(separatedBy: words).count, 2, "\(words) in \(format)")
            }
            XCTAssertFalse(text.contains("The request failed."), "The app's own words are not the model's")
        }
    }

    func testAnthropicTurnsAlternateAndAnswerTheirCalls() async throws {
        let config = provider(.anthropic), turn = UUID()
        let sent = try await body(config, history: [
            said("Look", user: true), used("fn.a:0", turn, "found", by: config), used("b", turn, nil, by: config), said("Never mind", user: true)
        ], text: "Go on")
        let messages = try XCTUnwrap(sent["messages"] as? [[String: Any]])
        XCTAssertEqual(messages.compactMap { $0["role"] as? String }, ["user", "assistant", "user"])
        let answers = try XCTUnwrap(messages[2]["content"] as? [[String: Any]])
        XCTAssertEqual(answers.compactMap { $0["type"] as? String }, ["tool_result", "tool_result", "text", "text"])
        XCTAssertEqual(answers[0]["tool_use_id"] as? String, "fn_a_0")
        XCTAssertNil(sent["temperature"], "New Claude models refuse one")
        XCTAssertEqual(sent["max_tokens"] as? Int, 16_000)
        let chosen = try await body(provider(.anthropic, temperature: 0.9), history: [], text: "Hi")
        XCTAssertEqual(chosen["temperature"] as? Double, 0.9)
    }

    func testTheModelIsToldThatAReplyWasStopped() async throws {
        var cut = said("Samplers are"), silent = said("")
        cut.stopped = true
        silent.stopped = true
        for (reply, words) in [(cut, "Samplers are\n\n[The user stopped this reply.]"), (silent, "[The user stopped this reply.]")] {
            let sent = try await body(provider(.chatCompletions), history: [said("Write an essay", user: true), reply], text: "Short, please")
            let messages = try XCTUnwrap(sent["messages"] as? [[String: Any]]).dropFirst()
            XCTAssertEqual(messages.compactMap { $0["content"] as? String }, ["Write an essay", words, "Short, please"])
        }
    }

    func testOldResultsAreShortenedAndTheCurrentOnesAreNot() {
        let config = provider(.chatCompletions), long = String(repeating: "x", count: 9_000)
        let entries = AgentTurnEntry.list(
            history: [said("A", user: true), used("old", UUID(), long, by: config), said("B", user: true), used("new", UUID(), long, by: config)],
            receipts: [AgentToolReceipt(call: AgentToolCall(id: "new", name: "workflow_inspect", arguments: "{}"), content: long)],
            userText: "", attachments: [], config: config
        )
        let results = entries.flatMap { if case .assistant(_, let calls, _) = $0 { calls.map(\.content) } else { [String]() } }
        XCTAssertEqual(results.count, 2)
        XCTAssertLessThan(results[0].count, 2_200)
        XCTAssertEqual(results[1], long)
    }

    func testThinkingGoesBackToTheModelThatThoughtIt() async throws {
        AgentTurnProtocol.answers = [(200, """
        data: {"choices":[{"delta":{"content":null,"reasoning_content":"Look "}}]}

        data: {"choices":[{"delta":{"reasoning_content":"first"}}]}

        data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"server_status","arguments":"{}"}}]}}]}

        data: {"choices":[{"delta":{"content":"On it"}}]}


        """)]
        let config = provider(.chatCompletions)
        let result = try await service().sendTurn(
            config: config, apiKey: "k", workspace: workspace, connection: nil, activeWorkflow: nil,
            history: [], userText: "Hi", onDelta: { _ in }
        )
        XCTAssertEqual(result.text, "On it", "Thinking is not part of the reply")
        XCTAssertEqual(result.thinking?.text, "Look first")

        var step = used("a", UUID(), "online", by: config), reply = said("It is online")
        step.thinking = result.thinking
        reply.thinking = AgentThinking(text: "Say so", endpoint: config.endpoint, model: config.model)
        let history = [said("Check", user: true), step, reply]
        func thoughts(_ config: AIProviderConfig) async throws -> [String] {
            let messages = try await body(config, history: history, text: "And now?")["messages"] as? [[String: Any]]
            return (messages ?? []).compactMap { $0["reasoning_content"] as? String }
        }
        let same = try await thoughts(config)
        XCTAssertEqual(same, ["Look first", "Say so"], "Earlier questions too")
        var other = config
        other.model = "another"
        let none = try await thoughts(other)
        XCTAssertEqual(none, [])
    }

    // MARK: Refused

    func testAConversationWithoutThinkingIsAskedWithoutIt() async throws {
        let refusal = #"{"error":{"message":"The `reasoning_content` in the thinking mode must be passed back to the API."}}"#
        func send() async throws -> String {
            try await service().sendTurn(
                config: provider(.chatCompletions), apiKey: "k", workspace: workspace, connection: nil, activeWorkflow: nil,
                history: [], userText: "Hi", onDelta: { _ in }
            ).text
        }
        AgentTurnProtocol.answers = [(400, refusal), (200, Self.done(.chatCompletions))]
        let text = try await send()
        XCTAssertEqual(text, "Done")
        XCTAssertEqual(AgentTurnProtocol.bodies.map { ($0["thinking"] as? [String: String])?["type"] }, [nil, "disabled"])
        AgentTurnProtocol.answers = [(400, refusal)]
        AgentTurnProtocol.bodies = []
        do {
            _ = try await send()
            XCTFail("Expected an error")
        } catch {
            XCTAssertEqual(AgentTurnProtocol.bodies.count, 2, "Asked again once")
        }
    }

    func testARefusedTemperatureIsLeftOut() async throws {
        AgentTurnProtocol.answers = [
            (400, #"{"error":{"message":"Unsupported value: 'temperature' does not support 0.4 with this model."}}"#),
            (200, Self.done(.chatCompletions))
        ]
        let service = service(), config = provider(.chatCompletions)
        func send() async throws -> String {
            try await service.sendTurn(
                config: config, apiKey: "k", workspace: workspace, connection: nil, activeWorkflow: nil,
                history: [], userText: "Hi", onDelta: { _ in }
            ).text
        }
        let first = try await send(), second = try await send()
        XCTAssertEqual([first, second], ["Done", "Done"])
        XCTAssertEqual(AgentTurnProtocol.bodies.map { $0["temperature"] != nil }, [true, false, false])
    }

    func testTheReasonOfTheProviderIsShown() async throws {
        AgentTurnProtocol.answers = [(429, #"{"error":{"message":"You are out of credit."}}"#)]
        do {
            _ = try await service().sendTurn(
                config: provider(.chatCompletions), apiKey: "k", workspace: workspace, connection: nil, activeWorkflow: nil,
                history: [], userText: "Hi", onDelta: { _ in }
            )
            XCTFail("Expected an error")
        } catch {
            XCTAssertEqual(error.localizedDescription, "The provider’s limit is reached: You are out of credit.")
        }
    }

    // MARK: Stopped

    @MainActor
    func testStoppingWhileAToolRunsEndsTheTurn() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = AppStore(
            persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(), agentService: service(), autoRecoverJobs: false
        )
        let config = provider(.chatCompletions)
        try store.saveAIProvider(config, apiKey: nil)
        store.workspaces = [workspace]
        let chat = store.ensureActiveConversation(for: workspace.id)
        var step = used("tool", UUID(), nil, by: store.aiProvider)
        step.toolExchange?.continued = false
        step.toolRequest = AgentToolRequest(
            kind: .portal, title: "Server status", detail: "", workspaceId: workspace.id, resolution: .pending,
            toolName: "server_status", arguments: "{}"
        )
        store.conversations[0].messages = [said("Check", user: true), step]
        store.executeAgentTool(conversationId: chat.id, messageId: "tool")
        XCTAssertTrue(store.agentLive.isWorking(chat.id))
        let task = store.agentToolTasks["tool"]
        store.stopAgentTurn(conversationId: chat.id)
        await task?.value
        XCTAssertFalse(store.agentLive.isWorking(chat.id))
        let stopped = store.conversations[0].messages[1]
        XCTAssertEqual(stopped.toolRequest?.resolution, .undone)
        XCTAssertEqual(stopped.toolExchange?.continued, true)
        XCTAssertNotNil(stopped.toolExchange?.result)
        XCTAssertTrue(AgentTurnProtocol.bodies.isEmpty, "The model is not asked again")
    }

    func testWordsKeepTheirDistanceFromACard() {
        var card = said("")
        card.editProposal = AgentEditProposal(workflowId: "f", workspaceId: "w", binding: nil, changes: [], resolution: .applied)
        var words = said("Done")
        words.logTitle = "Context · Text to Image"
        XCTAssertEqual(AgentTranscriptItem.list([card, words], working: []).map(\.space), [0, 16])
        XCTAssertEqual(AgentTranscriptItem.space(above: .words, after: [card]), 16, "The same while it comes in")
    }

    func testOnlyRowsFarUpAreMadeLate() {
        let messages = (0..<30).map { said("\($0)", user: $0.isMultiple(of: 2)) }
        let opened = Date(), later = (0..<5).map { index in
            AgentMessage(id: "later\(index)", isUser: true, text: "New", attachments: [], isError: false, createdAt: opened.addingTimeInterval(1))
        }
        XCTAssertEqual(AgentTranscript.earlier(AgentTranscriptItem.list(messages, working: []), opened: opened), 18)
        XCTAssertEqual(AgentTranscript.earlier(AgentTranscriptItem.list(messages + later, working: []), opened: opened), 18, "Rows keep their place")
        XCTAssertEqual(AgentTranscript.earlier([], opened: opened), 0)
    }

    func testACallThatWasCutOffIsNotRun() {
        XCTAssertNil(AgentToolkit.completeArguments(#"{"workflow":"#))
        XCTAssertEqual(AgentToolkit.completeArguments("")?.count, 0)
        XCTAssertEqual(AgentToolkit.completeArguments(#"{"a":1}"#)?.count, 1)
    }
}
