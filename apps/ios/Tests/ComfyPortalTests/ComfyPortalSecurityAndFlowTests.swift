import Combine
import Security
import SentrySwift
import XCTest
@testable import ComfyPortal

private final class ReviewMockURLProtocol: URLProtocol {
    static var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let handler = Self.handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        do {
            let (resp, data) = try handler(request)
            client?.urlProtocol(self, didReceive: resp, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

final class ComfyPortalSecurityAndFlowTests: XCTestCase {

    private func makeMockClient() -> ComfyAPIClient {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [ReviewMockURLProtocol.self]
        return ComfyAPIClient(session: URLSession(configuration: cfg), clientId: "review-test")
    }

    func testTargetedInterruptNeverFallsBackToGlobalStop() async throws {
        var version = "0.3.56"
        var stopBodies: [[String: String]] = []
        defer { ReviewMockURLProtocol.handler = nil }
        ReviewMockURLProtocol.handler = { request in
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            if url.path == "/system_stats" {
                let stats = ["system": ["comfyui_version": version]]
                return (response, try JSONSerialization.data(withJSONObject: stats))
            }
            XCTAssertEqual(url.path, "/interrupt")
            var body = request.httpBody ?? Data()
            if let stream = request.httpBodyStream {
                stream.open()
                defer { stream.close() }
                var buffer = [UInt8](repeating: 0, count: 256)
                while true {
                    let count = stream.read(&buffer, maxLength: buffer.count)
                    guard count > 0 else { break }
                    body.append(contentsOf: buffer.prefix(count))
                }
            }
            stopBodies.append(try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: String]))
            return (response, Data())
        }
        let client = makeMockClient()
        let connection = ServerConnection(
            id: "conn", name: "Mock", host: "stop.local:8188", useSSL: false, online: true,
            gpuName: nil, hasToken: false, revision: 1
        )
        do {
            try await client.interrupt(connection: connection, token: nil, promptId: "owned")
            XCTFail("Old ComfyUI may ignore prompt identifiers")
        } catch {
            XCTAssertTrue(stopBodies.isEmpty)
        }
        version = "v0.3.57"
        try await client.interrupt(connection: connection, token: nil, promptId: "owned")
        XCTAssertEqual(stopBodies, [["prompt_id": "owned"]])
        XCTAssertFalse(ComfyAPIClient.supportsTargetedInterrupt(version: nil))
    }

    func testInterruptedAudioAndOverallProgressParsing() throws {
        let data = Data(#"{"status":{"status_str":"error","messages":[["execution_interrupted",{}]]},"outputs":{"8":{"audio":[{"filename":"voice.flac","type":"output"}]}}}"#.utf8)
        let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        guard case .interruptedWithOutputs(let files) = ComfyAPIClient.classifyHistoryEntry(payload) else {
            return XCTFail("Interrupted jobs can leave usable audio")
        }
        XCTAssertEqual(files.first?.kind, .audio)
        XCTAssertEqual(files.first?.nodeId, "8")
        let frame = #"{"type":"progress_state","data":{"prompt_id":"run","nodes":{"1":{"state":"finished"},"2":{"state":"running","value":1,"max":2}}}}"#
        XCTAssertEqual(
            ComfyAPIClient.parseWSFrame(frame),
            .progressState(
                promptId: "run",
                nodes: [
                    ComfyNodeProgressState(nodeId: "1", state: "finished", value: nil, max: nil),
                    ComfyNodeProgressState(nodeId: "2", state: "running", value: 1, max: 2)
                ]
            )
        )
    }

    func testNativeCrashRedactorRemovesUserDataAndRejectsNonFatalEvents() throws {
        XCTAssertNil(ComfyPortalApp.sanitizeCrashEvent(Event(level: .error)))
        let crash = Event(level: .fatal)
        crash.serverName = "fixture-private-host"
        crash.extra = ["token": "fixture-secret"]
        crash.context = ["device": ["name": "fixture-name"]]
        crash.exceptions = [Exception(value: "fixture-private-message", type: "fixture-crash-type")]
        let sanitized = try XCTUnwrap(ComfyPortalApp.sanitizeCrashEvent(crash))
        XCTAssertNil(sanitized.serverName)
        XCTAssertNil(sanitized.extra)
        XCTAssertNil(sanitized.context?["device"])
        XCTAssertNil(sanitized.exceptions?.first?.value)
        XCTAssertEqual(sanitized.exceptions?.first?.type, "Native crash")
    }

    func testProviderFormatPickerMatchesTheRequestedOperation() throws {
        let service = AgentService()
        for format in AIAPIFormat.allCases {
            var config = AIProviderConfig.unconfigured
            config.format = format
            config.endpoint = "https://fixture.example.com/base"
            config.model = "fixture-model"
            let target = try XCTUnwrap(service.chatEndpointURL(for: config))
            let operation = String(target.path.dropFirst("/base".count))
            XCTAssertFalse(operation.isEmpty)
            XCTAssertTrue(format.pickerSubtitle.replacingOccurrences(of: "{model}", with: config.model).hasSuffix(operation))
        }
    }

    func testProviderConnectionUsesSelectedModelAndListsEndpointModels() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [ReviewMockURLProtocol.self]
        let service = AgentService(session: URLSession(configuration: sessionConfig))
        var provider = AIProviderConfig.unconfigured
        provider.format = .chatCompletions
        provider.endpoint = "https://fixture.openai.azure.com/openai/v1"
        provider.model = "fixture-deployment"
        defer { ReviewMockURLProtocol.handler = nil }
        ReviewMockURLProtocol.handler = { request in
            let url = try XCTUnwrap(request.url)
            XCTAssertEqual(request.value(forHTTPHeaderField: "api-key"), "synthetic-fixture")
            if request.httpMethod == "POST" {
                XCTAssertEqual(url.path, "/openai/v1/chat/completions")
                let payload: Data
                if let body = request.httpBody {
                    payload = body
                } else {
                    let stream = try XCTUnwrap(request.httpBodyStream)
                    stream.open()
                    defer { stream.close() }
                    var buffer = [UInt8](repeating: 0, count: 4096)
                    let count = stream.read(&buffer, maxLength: buffer.count)
                    XCTAssertGreaterThan(count, 0)
                    payload = Data(buffer.prefix(max(count, 0)))
                }
                let body = try XCTUnwrap(JSONSerialization.jsonObject(with: payload) as? [String: Any])
                XCTAssertEqual(body["model"] as? String, "fixture-deployment")
            } else {
                XCTAssertEqual(url.path, "/openai/v1/models")
            }
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            let fixture = request.httpMethod == "POST"
                ? #"{"choices":[{"message":{"content":"OK"}}]}"#
                : #"{"data":[{"id":"fixture-deployment"},{"id":"fixture-deployment"}]}"#
            return (response, Data(fixture.utf8))
        }
        try await service.testConnection(config: provider, apiKey: "synthetic-fixture")
        let models = try await service.listModels(config: provider, apiKey: "synthetic-fixture")
        XCTAssertEqual(models, ["fixture-deployment"])
    }

    func testResponsesStreamAndNativeToolReceipts() async throws {
        try await verifyProviderStream(
            .responses, path: "/v1/responses", keyHeader: "Authorization", imageMarker: "input_image",
            events: [
                #"{"type":"response.output_text.delta","delta":"Fixture "}"#,
                #"{"type":"response.output_text.delta","delta":"ready."}"#,
                #"{"type":"response.output_item.done","output_index":0,"item":{"id":"rs_fixture","type":"reasoning","summary":[],"encrypted_content":"fixture-encrypted"}}"#,
                #"{"type":"response.output_item.done","output_index":1,"item":{"type":"function_call","call_id":"first-fixture","name":"workflow_inspect","arguments":"{}"}}"#,
                #"{"type":"response.output_item.done","output_index":2,"item":{"type":"function_call","call_id":"second-fixture","name":"queue_inspect","arguments":"{}"}}"#,
            ],
            receiptMarkers: ["function_call_output", "fixture-encrypted"],
            error: #"{"type":"response.failed"}"#
        )
    }

    @MainActor
    func testAgentRetriesReplaceOnlyTheFailureAndPreserveDraftAttachments() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer {
            ReviewMockURLProtocol.handler = nil
            try? FileManager.default.removeItem(at: directory)
        }
        let settings = URLSessionConfiguration.ephemeral
        settings.protocolClasses = [ReviewMockURLProtocol.self]
        let store = AppStore(
            persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(),
            agentService: AgentService(session: URLSession(configuration: settings)), autoRecoverJobs: false
        )
        let provider = AIProviderConfig(
            format: .chatCompletions, endpoint: "https://fixture.example/v1", model: "fixture", temperature: 0.4,
            customSystemPrompt: "", hasAPIKey: false, isConfigured: true
        )
        try store.saveAIProvider(provider, apiKey: nil)
        store.allowAgentRecipient("fixture.example")
        let workspace = Workspace(id: "studio", name: "Studio", connectionId: "fixture", section: .agent, createdAt: Date())
        store.workspaces = [workspace]
        let chat = store.ensureActiveConversation(for: workspace.id)
        let original = AgentAttachment(id: "one", name: "first.txt", textPreview: "Original notes", isImage: false)
        let draft = AgentAttachment(id: "two", name: "later.txt", textPreview: "Unsent notes", isImage: false)
        store.addAttachment(original, to: chat.id)
        store.updateConversationDraft(chat.id, text: "Reduce contrast")

        func respond(_ events: [String], withReceipt: Bool = false) {
            ReviewMockURLProtocol.handler = { request in
                let body = try self.readRequestBody(request)
                XCTAssertTrue(body.contains("Original notes"))
                XCTAssertFalse(body.contains("Unsent notes"))
                XCTAssertEqual(body.contains("tool_call_id"), withReceipt)
                let response = try XCTUnwrap(HTTPURLResponse(
                    url: try XCTUnwrap(request.url), statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "text/event-stream"]
                ))
                return (response, Data(events.map { "data: \($0)\n\n" }.joined().utf8))
            }
        }

        let part = #"{"choices":[{"delta":{"content":"Partial answer"}}]}"#
        let failed = #"{"error":{"message":"fixture error"}}"#
        respond([part, failed])
        store.sendAgentMessage(conversationId: chat.id)
        await store.activeAgentTasks[chat.id]?.value
        let failure = try XCTUnwrap(store.conversations.first?.messages.last)
        XCTAssertTrue(failure.isError)
        store.addAttachment(draft, to: chat.id)
        store.updateConversationDraft(chat.id, text: "Next turn")
        let done = #"{"choices":[{"delta":{"content":"Finished"}}]}"#
        respond([done])
        store.retryAgentReply(conversationId: chat.id, messageId: failure.id)
        store.retryAgentReply(conversationId: chat.id, messageId: failure.id)
        await store.activeAgentTasks[chat.id]?.value
        let restored = try XCTUnwrap(store.selectedConversation(in: workspace.id))
        XCTAssertEqual(restored.messages.map(\.text), ["Reduce contrast", "Finished"])
        XCTAssertEqual(restored.messages.first?.attachments, [original])
        XCTAssertEqual(restored.pendingAttachments, [draft])
        XCTAssertEqual(restored.draftText, "Next turn")

        // A continuation can resend its receipt only to the provider that requested it.
        let turn = UUID()
        let call = AgentToolCall(id: "read", name: "read_nodes", arguments: "{}")
        let exchange = AgentToolExchange(
            turnID: turn, configurationID: provider.id, format: provider.format,
            endpoint: store.aiProvider.endpoint, model: provider.model, call: call, result: "Read once", continued: true
        )
        store.conversations[0].messages.append(.init(
            id: "tool", isUser: false, text: "Checked", attachments: [], toolExchange: exchange, isError: false, createdAt: Date()
        ))
        store.conversations[0].messages.append(.init(
            id: "error", isUser: false, text: "No reply", attachments: [], isError: true,
            retryText: "Continue", retryToolTurnID: turn, createdAt: Date()
        ))
        var other = provider
        other.id = UUID().uuidString
        try store.saveAIProvider(other, apiKey: nil)
        store.retryAgentReply(conversationId: chat.id, messageId: "error")
        XCTAssertNil(store.activeAgentTasks[chat.id])
        XCTAssertEqual(store.conversations.first?.messages.last?.id, "error")
        store.selectAIConfiguration(provider.id)
        respond([done], withReceipt: true)
        store.retryAgentReply(conversationId: chat.id, messageId: "error")
        await store.activeAgentTasks[chat.id]?.value
        XCTAssertEqual(store.conversations[0].messages.map(\.text), ["Reduce contrast", "Finished", "Checked", "Finished"])
        XCTAssertTrue(store.jobs.isEmpty)
        store.flushPersistence()
    }

    func testChatCompletionsStreamAndNativeToolReceipts() async throws {
        try await verifyProviderStream(
            .chatCompletions, path: "/v1/chat/completions", keyHeader: "Authorization", imageMarker: "image_url",
            events: [
                #"{"choices":[{"delta":{"content":"Fixture "}}]}"#,
                #"{"choices":[{"delta":{"content":"ready."}}]}"#,
                #"{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"first-fixture","function":{"name":"workflow_inspect","arguments":"{"}},{"index":1,"id":"second-fixture","function":{"name":"queue_inspect","arguments":"{}"}}]}}]}"#,
                #"{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"}"}}]}}]}"#,
            ],
            receiptMarkers: ["tool_call_id"],
            error: #"{"error":{"message":"fixture error"}}"#
        )
    }

    func testAnthropicMessagesStreamAndNativeToolReceipts() async throws {
        try await verifyProviderStream(
            .anthropic, path: "/v1/messages", keyHeader: "x-api-key", imageMarker: "media_type",
            events: [
                #"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Fixture "}}"#,
                #"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ready."}}"#,
                #"{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"first-fixture","name":"workflow_inspect","input":{}}}"#,
                #"{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{}"}}"#,
                #"{"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"second-fixture","name":"queue_inspect","input":{}}}"#,
            ],
            receiptMarkers: ["tool_result", "tool_use_id"],
            error: #"{"type":"error","error":{"type":"overloaded_error"}}"#
        )
    }

    func testGeminiStreamAndNativeToolReceipts() async throws {
        try await verifyProviderStream(
            .gemini, path: "/v1/models/fixture-model:streamGenerateContent", keyHeader: "x-goog-api-key", imageMarker: "inlineData",
            events: [
                #"{"candidates":[{"content":{"parts":[{"text":"Fixture "}]}}]}"#,
                #"{"candidates":[{"content":{"parts":[{"text":"ready."}]}}]}"#,
                #"{"candidates":[{"content":{"parts":[{"functionCall":{"id":"first-fixture","name":"workflow_inspect","args":{}},"thoughtSignature":"fixture-signature"},{"functionCall":{"id":"second-fixture","name":"queue_inspect","args":{}}}]}}]}"#,
            ],
            receiptMarkers: ["functionResponse", "fixture-signature"],
            error: #"{"error":{"message":"fixture error"}}"#
        )
    }

    private func verifyProviderStream(
        _ format: AIAPIFormat, path: String, keyHeader: String, imageMarker: String,
        events: [String], receiptMarkers: [String], error: String
    ) async throws {
        let settings = URLSessionConfiguration.ephemeral
        settings.protocolClasses = [ReviewMockURLProtocol.self]
        let service = AgentService(session: URLSession(configuration: settings))
        let fixture = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: fixture, withIntermediateDirectories: true)
        defer {
            ReviewMockURLProtocol.handler = nil
            try? FileManager.default.removeItem(at: fixture)
        }
        let attachmentText = String(repeating: "Synthetic description. ", count: 35) + "full attachment tail"
        try Data(attachmentText.utf8).write(to: fixture.appendingPathComponent("sample.txt"))
        try Data([1, 2, 3]).write(to: fixture.appendingPathComponent("sample.png"))
        let attachments = [
            AgentAttachment(id: "file", name: "Sample.txt", localFilename: "sample.txt", isImage: false),
            AgentAttachment(id: "image", name: "Sample.png", localFilename: "sample.png", isImage: true),
        ]
        let history = [
            AgentMessage(id: "user", isUser: true, text: "Earlier message", attachments: attachments, isError: false, createdAt: Date()),
        ]
        let provider = AIProviderConfig(
            format: format, endpoint: "https://fixture.example/v1", model: "fixture-model", temperature: 0.4,
            customSystemPrompt: "", hasAPIKey: true, isConfigured: true
        )
        let workspace = Workspace(id: "fixture", name: "Fixture workspace", connectionId: "fixture", section: .agent, createdAt: Date())

        func call(_ receipts: [AgentToolReceipt] = []) async throws -> AgentTurnResult {
            try await service.sendTurn(
                config: provider, apiKey: "fixture-key", workspace: workspace, connection: nil,
                activeWorkflow: nil, history: history, userText: "Check the workspace", toolReceipts: receipts,
                mediaDirectory: fixture, onDelta: { _ in }
            )
        }

        func respond(with chunks: [String], status: Int = 200, expected: [String] = []) {
            ReviewMockURLProtocol.handler = { request in
                let url = try XCTUnwrap(request.url)
                XCTAssertEqual(url.path, path)
                if format == .gemini { XCTAssertEqual(url.query, "alt=sse") }
                let key = keyHeader == "Authorization" ? "Bearer fixture-key" : "fixture-key"
                XCTAssertEqual(request.value(forHTTPHeaderField: keyHeader), key)
                if format == .anthropic {
                    XCTAssertEqual(request.value(forHTTPHeaderField: "anthropic-version"), "2023-06-01")
                }
                let body = try self.readRequestBody(request)
                for marker in [imageMarker, "AQID", "full attachment tail"] + expected {
                    XCTAssertTrue(body.contains(marker), "Missing \(marker) in \(format.rawValue) payload")
                }
                let response = try XCTUnwrap(HTTPURLResponse(
                    url: url, statusCode: status, httpVersion: nil, headerFields: ["Content-Type": "text/event-stream"]
                ))
                return (response, Data(chunks.map { "data: \($0)\n\n" }.joined().utf8))
            }
        }

        respond(with: events)
        let first = try await call()
        XCTAssertEqual(first.text, "Fixture ready.")
        XCTAssertEqual(first.toolRequest?.toolName, "workflow_inspect")
        XCTAssertEqual(first.additionalResults.first?.toolRequest?.toolName, "queue_inspect")
        let firstCall = try XCTUnwrap(first.toolCall)
        let secondCall = try XCTUnwrap(first.additionalResults.first?.toolCall)
        XCTAssertEqual(firstCall.id, "first-fixture")
        XCTAssertEqual(secondCall.id, "second-fixture")

        respond(with: Array(events.prefix(2)), expected: receiptMarkers + ["first-fixture", "second-fixture", "Approved fixture"])
        let followUp = try await call([
            .init(call: firstCall, content: "Approved fixture"),
            .init(call: secondCall, content: "Permission declined"),
        ])
        XCTAssertEqual(followUp.text, "Fixture ready.")

        respond(with: [], status: 401)
        do {
            _ = try await call()
            XCTFail("Expected a provider credential error")
        } catch AgentServiceError.unauthorized {
            // Expected.
        }
        respond(with: [error])
        do {
            _ = try await call()
            XCTFail("Expected a streaming error")
        } catch AgentServiceError.requestFailed(let description) {
            XCTAssertTrue(description.contains("streaming"))
        }
    }

    private func readRequestBody(_ request: URLRequest) throws -> String {
        if let body = request.httpBody { return String(decoding: body, as: UTF8.self) }
        let stream = try XCTUnwrap(request.httpBodyStream)
        stream.open()
        defer { stream.close() }
        var buffer = [UInt8](repeating: 0, count: 4096)
        var body = Data()
        while true {
            let count = stream.read(&buffer, maxLength: buffer.count)
            guard count >= 0 else { throw stream.streamError ?? URLError(.cannotDecodeContentData) }
            if count == 0 { break }
            body.append(contentsOf: buffer.prefix(count))
        }
        return String(decoding: body, as: UTF8.self)
    }

    @MainActor
    func testAIConfigurationStartupMigrationPreservesDataAndRetriesKeychainFailure() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let persistence = PortalPersistence(directory: directory)
        defer { try? FileManager.default.removeItem(at: directory) }
        let stateURL = directory.appendingPathComponent("state-v1.json")
        let oldEndpoint = "https://generativelanguage.googleapis.com/v1beta/openai"
        let state = Data("""
        {"appearance":"dark","aiProvider":{"vendor":"Google Gemini","endpoint":"\(oldEndpoint)",
          "model":"gemini-fixture","temperature":0.2,"customSystemPrompt":"Fixture prompt",
          "hasAPIKey":true,"isConfigured":false}}
        """.utf8)
        try state.write(to: stateURL)
        let secrets = InMemorySecretStore()
        let oldAccount = try XCTUnwrap(KeychainStore.legacyAIProviderKeyAccount(vendor: "Google Gemini", endpoint: oldEndpoint))
        try secrets.saveSecret("fixture-legacy-key", account: oldAccount)
        secrets.failNextSave = true
        _ = AppStore(persistence: persistence, secrets: secrets, autoRecoverJobs: false)
        XCTAssertEqual(try Data(contentsOf: stateURL), state)

        let retry = AppStore(persistence: PortalPersistence(directory: directory), secrets: secrets, autoRecoverJobs: false)
        XCTAssertEqual(retry.appearance, .dark)
        XCTAssertEqual(retry.aiProvider.format, .gemini)
        XCTAssertEqual(retry.aiProvider.endpoint, "https://generativelanguage.googleapis.com/v1beta")
        XCTAssertEqual(retry.aiProvider.model, "gemini-fixture")
        XCTAssertEqual(retry.aiProvider.customSystemPrompt, "Fixture prompt")
        XCTAssertFalse(retry.aiProvider.isConfigured)
        XCTAssertEqual(retry.aiProviderAPIKey(forFormat: .gemini, endpoint: retry.aiProvider.endpoint), "fixture-legacy-key")
        let migrated = try Data(contentsOf: stateURL)
        XCTAssertFalse(String(decoding: migrated, as: UTF8.self).contains("fixture-legacy-key"))
        let snapshot = try XCTUnwrap(JSONSerialization.jsonObject(with: migrated) as? [String: Any])
        XCTAssertEqual(snapshot["schemaVersion"] as? Int, 2)
        XCTAssertNil(snapshot["aiProvider"])
        secrets.deleteSecret(account: oldAccount)
        let coldStart = AppStore(persistence: PortalPersistence(directory: directory), secrets: secrets, autoRecoverJobs: false)
        XCTAssertEqual(coldStart.activeAIConfigurationID, retry.activeAIConfigurationID)
        XCTAssertEqual(try Data(contentsOf: stateURL), migrated)
    }

    @MainActor
    func testAIConfigurationSelectionAndDisconnectSurviveRestart() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let secrets = InMemorySecretStore()
        let store = AppStore(persistence: PortalPersistence(directory: directory), secrets: secrets, autoRecoverJobs: false)
        let endpoint = "https://fixture.example/v1"
        var first = AIProviderConfig.unconfigured
        first.endpoint = endpoint + "/responses/"
        first.model = "first-model"
        var second = first
        second.id = UUID().uuidString
        second.format = .chatCompletions
        second.endpoint = endpoint
        second.model = "second-model"

        try store.saveAIProvider(first, apiKey: "fixture-responses-key")
        try store.saveAIProvider(second, apiKey: "fixture-chat-key")
        XCTAssertEqual(store.aiConfigurations.count, 2)
        XCTAssertEqual(store.activeAIConfigurationID, second.id)
        store.selectAIConfiguration(first.id)
        store.disconnectAIProvider()

        let coldStart = AppStore(persistence: PortalPersistence(directory: directory), secrets: secrets, autoRecoverJobs: false)
        XCTAssertEqual(coldStart.activeAIConfigurationID, first.id)
        XCTAssertFalse(coldStart.aiProvider.isConfigured)
        XCTAssertEqual(coldStart.aiProvider.endpoint, endpoint)
        XCTAssertEqual(coldStart.aiProviderAPIKey(forFormat: .responses, endpoint: endpoint), "fixture-responses-key")
        coldStart.selectAIConfiguration(second.id)
        XCTAssertEqual(coldStart.aiProvider.model, "second-model")
        XCTAssertTrue(coldStart.aiProvider.isConfigured)
        XCTAssertEqual(coldStart.aiProviderAPIKey(forFormat: .chatCompletions, endpoint: endpoint), "fixture-chat-key")
    }

    func testGeminiModelListFollowsPaginationAndFiltersNonGenerativeModels() async throws {
        let settings = URLSessionConfiguration.ephemeral
        settings.protocolClasses = [ReviewMockURLProtocol.self]
        let service = AgentService(session: URLSession(configuration: settings))
        let provider = AIProviderConfig(
            format: .gemini, endpoint: "https://fixture.example/v1beta", model: "fixture-model", temperature: 0.4,
            customSystemPrompt: "", hasAPIKey: true, isConfigured: true
        )
        defer { ReviewMockURLProtocol.handler = nil }
        ReviewMockURLProtocol.handler = { request in
            let url = try XCTUnwrap(request.url)
            XCTAssertEqual(url.path, "/v1beta/models")
            XCTAssertEqual(request.value(forHTTPHeaderField: "x-goog-api-key"), "fixture-key")
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            if url.query == "pageToken=next" {
                return (response, Data(#"{"models":[{"name":"models/second","supportedGenerationMethods":["generateContent"]}]}"#.utf8))
            }
            XCTAssertNil(url.query)
            return (response, Data(#"{"models":[{"name":"models/first","supportedGenerationMethods":["generateContent"]},{"name":"models/embed","supportedGenerationMethods":["embedContent"]}],"nextPageToken":"next"}"#.utf8))
        }
        let models = try await service.listModels(config: provider, apiKey: "fixture-key")
        XCTAssertEqual(models, ["first", "second"])
    }

    func testApprovedModelLinkTargetsAreCredentialFreeAndHostScoped() throws {
        let hf = try XCTUnwrap(AgentService.modelDownloadTarget("hf:sample/demo/blob/main/loras/model.safetensors"))
        XCTAssertEqual(hf.url.absoluteString, "https://huggingface.co/sample/demo/resolve/main/loras/model.safetensors")
        let civitai = try XCTUnwrap(AgentService.modelDownloadTarget("https://civitai.com/models/34?modelVersionId=12&fileId=56"))
        XCTAssertEqual(civitai.url.absoluteString, "https://civitai.com/api/v1/model-versions/12")
        XCTAssertEqual(civitai.fileID, "56")
        XCTAssertNil(AgentService.modelDownloadTarget("https://huggingface.co/sample/demo/resolve/main/file?token=fake"))
        XCTAssertNil(AgentService.modelDownloadTarget("https://huggingface.co.evil.test/sample/demo/resolve/main/file"))
    }

    // MARK: - Item 1: Credential Isolation, Endpoint Validation, Redirect Stripping & Keychain Error Propagation

    func testEndpointValidationAndPathPrefixPreservation() {
        // Reject userinfo, query, fragment, spaces
        XCTAssertNil(EndpointValidator.canonicalString("https://user:pass@api.example.com/v1"))
        XCTAssertNil(EndpointValidator.canonicalString("https://api.example.com/v1?token=abc"))
        XCTAssertNil(EndpointValidator.canonicalString("https://api.example.com/v1#frag"))
        XCTAssertNil(ServerConnection.parseHostInput("https://admin:1234@comfy.local:8188"))
        XCTAssertNil(ServerConnection.parseHostInput("https://comfy.local/comfy?foo=bar"))

        // Preserve legitimate path prefixes while normalizing host/scheme/trailing slashes
        XCTAssertEqual(EndpointValidator.canonicalString("HTTPS://AI.Example.COM/openai/v1///"), "https://ai.example.com/openai/v1")
        let parsed = ServerConnection.parseHostInput("https://proxy.example.com/comfy/")
        XCTAssertEqual(parsed?.useSSL, true)
        XCTAssertEqual(parsed?.host, "proxy.example.com/comfy")
        XCTAssertEqual(ServerConnection.buildBaseURL(hostInput: "proxy.example.com/comfy", useSSL: true)?.absoluteString, "https://proxy.example.com/comfy")
    }

    @MainActor
    func testOnlyVerifiedKeyRemovalChangesTheSharingConfigurations() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let secrets = InMemorySecretStore()
        let store = AppStore(persistence: PortalPersistence(directory: directory), secrets: secrets, autoRecoverJobs: false)
        let provider = AIProviderConfig(
            format: .responses, endpoint: "https://example.org/v1", model: "First",
            temperature: 0.4, customSystemPrompt: "", hasAPIKey: false, isConfigured: false
        )
        var other = provider
        other.id = "second"
        other.model = "Second"
        try store.saveAIProvider(provider, apiKey: "fixture")
        try store.saveAIProvider(other, apiKey: nil)
        XCTAssertEqual(store.aiConfigurations.count, 2)
        secrets.failNextDelete = true
        XCTAssertFalse(store.deleteAIProviderAPIKey(forFormat: provider.format, endpoint: provider.endpoint))
        XCTAssertTrue(store.aiConfigurations.allSatisfy { $0.hasAPIKey && $0.isConfigured })
        XCTAssertTrue(store.deleteAIProviderAPIKey(forFormat: provider.format, endpoint: provider.endpoint))
        XCTAssertTrue(store.aiConfigurations.allSatisfy { !$0.hasAPIKey && !$0.isConfigured })
        try store.saveEnvironmentVariable(name: "CIVITAI_API_TOKEN", value: "fixture", replacing: nil)
        secrets.failNextDelete = true
        XCTAssertFalse(store.deleteEnvironmentVariable("CIVITAI_API_TOKEN"))
        XCTAssertEqual(store.environmentVariables.token(for: .civitai), "fixture")
        XCTAssertEqual(try store.environmentVariables.names(), ["CIVITAI_API_TOKEN"])
        XCTAssertTrue(store.deleteEnvironmentVariable("CIVITAI_API_TOKEN"))
        XCTAssertNil(store.environmentVariables.token(for: .civitai))
        XCTAssertEqual(try store.environmentVariables.names(), [])
    }

    @MainActor
    func testOfflineServerDoesNotRetryOrMergeAnotherWorkspaceOnEdit() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        ReviewMockURLProtocol.handler = { _ in
            XCTFail("Explicit offline save and duplicate checks should not send a request")
            throw URLError(.badServerResponse)
        }
        defer { ReviewMockURLProtocol.handler = nil }
        let store = AppStore(
            persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(),
            comfyClient: makeMockClient(), autoRecoverJobs: false
        )
        let address = "http://127.0.0.1:19995"
        let first = try await store.createWorkspace(
            name: "First", hostInput: address, token: "first", offlineReason: .timedOut
        )
        let other = try await store.createWorkspace(
            name: "Other", hostInput: "http://127.0.0.1:19996", token: nil, offlineReason: .connectionRefused
        )
        let existing = try await store.createWorkspace(name: "", hostInput: address + "/", token: "ignored")
        XCTAssertEqual(existing.id, first.id)
        XCTAssertEqual(store.activeWorkspaceId, first.id)
        XCTAssertEqual(store.workspaces.count, 2)
        let connection = try XCTUnwrap(store.connection(for: first))
        XCTAssertFalse(connection.online)
        XCTAssertEqual(connection.lastFailureReason, .timedOut)
        XCTAssertEqual(store.token(for: connection), "first")
        do {
            try await store.updateWorkspace(workspaceId: other.id, name: "Second", hostInput: address, newToken: nil)
            XCTFail("Editing cannot implicitly merge two servers")
        } catch AppStore.ServerEditError.duplicate(let name) {
            XCTAssertEqual(name, "First")
        }
        XCTAssertEqual(store.connection(for: other)?.name, "Other")
        XCTAssertEqual(store.connection(for: other)?.lastFailureReason, .connectionRefused)
    }

    /// The server is off: its name can change, and so can its address when that is asked for.
    @MainActor
    func testAServerThatIsOffCanBeEdited() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        ReviewMockURLProtocol.handler = { _ in throw URLError(.cannotConnectToHost) }
        defer { ReviewMockURLProtocol.handler = nil }
        let store = AppStore(
            persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(),
            comfyClient: makeMockClient(), autoRecoverJobs: false
        )
        let address = "http://127.0.0.1:19995"
        let server = try await store.createWorkspace(name: "Studio", hostInput: address, token: "fixture", offlineReason: .timedOut)
        try await store.updateWorkspace(workspaceId: server.id, name: "Attic", hostInput: address, newToken: nil)
        XCTAssertEqual(store.workspaces.first?.name, "Attic")
        XCTAssertEqual(store.connection(for: server)?.name, "Attic")
        XCTAssertEqual(store.connection(for: server)?.lastFailureReason, .timedOut)

        do {
            try await store.updateWorkspace(workspaceId: server.id, name: "Attic", hostInput: "http://127.0.0.1:19996", newToken: nil)
            XCTFail("A new address is asked first")
        } catch ComfyAPIError.connectionRefused {}
        try await store.updateWorkspace(
            workspaceId: server.id, name: "Attic", hostInput: "http://127.0.0.1:19996", newToken: nil, offlineReason: .connectionRefused
        )
        let moved = try XCTUnwrap(store.connection(for: server))
        XCTAssertEqual(moved.host, "127.0.0.1:19996")
        XCTAssertFalse(moved.online)
        XCTAssertNil(store.token(for: moved), "The token was for the old address")
    }

    /// The form says that it is connected while it still stands there. It closes what it stood on by itself.
    @MainActor
    func testAFormThatAddsAServerStaysUntilItIsDone() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = AppStore(
            persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(),
            comfyClient: makeMockClient(), autoRecoverJobs: false
        )
        store.showGuideSheet = true
        store.activeRoute = .settings
        var known: Int?
        let address = "http://127.0.0.1:19995"
        let server = try await store.createWorkspace(name: "", hostInput: address, token: nil, offlineReason: .timedOut) {
            known = store.workspaces.count
        }
        XCTAssertEqual(known, 0, "It is said before the app gets busy with its first server")
        XCTAssertEqual(store.activeWorkspaceId, server.id)
        XCTAssertTrue(store.showGuideSheet)
        XCTAssertEqual(store.activeRoute, .settings)
        _ = try await store.createWorkspace(name: "", hostInput: address, token: nil) { XCTFail("Nothing is added") }
        XCTAssertEqual(store.activeRoute, .settings)
        store.leaveServerForm()
        XCTAssertFalse(store.showGuideSheet)
        XCTAssertEqual(store.activeRoute, .home)
    }

    /// Addresses made of numbers all suggest the same name.
    @MainActor
    func testUnnamedServersCanBeToldApart() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        ReviewMockURLProtocol.handler = { _ in throw URLError(.cannotConnectToHost) }
        defer { ReviewMockURLProtocol.handler = nil }
        let store = AppStore(
            persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(),
            comfyClient: makeMockClient(), autoRecoverJobs: false
        )
        var names: [String] = []
        for port in 19901...19903 {
            names.append(try await store.createWorkspace(
                name: "", hostInput: "http://127.0.0.1:\(port)", token: nil, offlineReason: .connectionRefused
            ).name)
        }
        XCTAssertEqual(names, ["Studio", "Studio 2", "Studio 3"])
        let first = try XCTUnwrap(store.workspaces.first { $0.name == "Studio" })
        XCTAssertEqual(store.suggestedServerName(for: "127.0.0.1:19901", excluding: first.id), "Studio", "Its own name is free")
    }

    /// Somebody looks at the readings of a server while it goes away.
    @MainActor
    func testReadingsNoticeAServerThatGoesAway() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        ReviewMockURLProtocol.handler = { _ in throw URLError(.cannotConnectToHost) }
        defer { ReviewMockURLProtocol.handler = nil }
        let store = AppStore(
            persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(),
            comfyClient: makeMockClient(), autoRecoverJobs: false
        )
        let server = try await store.createWorkspace(
            name: "Studio", hostInput: "http://127.0.0.1:19995", token: nil, offlineReason: .timedOut
        )
        store.connections[0].online = true
        let reading = Task { await store.followServerUsage(of: server.connectionId, every: .milliseconds(10)) }
        defer { reading.cancel() }
        for _ in 0..<200 where store.connections[0].online { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertFalse(store.connections[0].online)
        XCTAssertEqual(store.connections[0].lastFailureReason, .connectionRefused)
    }

    @MainActor
    func testServerTokenStatusDistinguishesMissingAndUnreadableWithoutDisplayingTheToken() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let vault = InMemorySecretStore()
        let store = AppStore(persistence: PortalPersistence(directory: directory), secrets: vault, autoRecoverJobs: false)
        let connection = ServerConnection(id: "fixture", name: "Studio", host: "127.0.0.1:18188",
                                          useSSL: false, online: false, hasToken: true, revision: 1)
        XCTAssertEqual(ServerTokenStatus(connection: connection, store: store), .missing)
        try vault.saveSecret("synthetic-fixture", account: KeychainStore.serverTokenAccount(connectionId: connection.id))
        let saved = ServerTokenStatus(connection: connection, store: store)
        XCTAssertEqual(saved, .saved)
        XCTAssertFalse(saved.requiresAttention)
        let locked = ServerTokenStatus { throw KeychainError.readFailed(errSecInteractionNotAllowed) }
        let unsigned = ServerTokenStatus { throw KeychainError.readFailed(errSecMissingEntitlement) }
        XCTAssertTrue(locked.requiresAttention)
        XCTAssertNotEqual(locked, unsigned)
        XCTAssertNotEqual(locked, .missing)
        XCTAssertEqual(locked.title, unsigned.title)
        let unexpected = ServerTokenStatus { throw AgentServiceError.requestFailed("synthetic-fixture") }
        for state in [saved, locked, unsigned, unexpected] {
            XCTAssertFalse(String(describing: state).contains("synthetic-fixture"))
        }
    }

    @MainActor
    func testServerEditPreservesAddressAndTokenUntilRemovalIsVerified() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let secrets = InMemorySecretStore()
        var sentTokens: [String?] = []
        ReviewMockURLProtocol.handler = { request in
            let url = try XCTUnwrap(request.url)
            XCTAssertEqual(url.path, "/system_stats")
            sentTokens.append(request.value(forHTTPHeaderField: "Authorization"))
            return (try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 401, httpVersion: nil, headerFields: nil)), Data())
        }
        defer { ReviewMockURLProtocol.handler = nil }
        let store = AppStore(
            persistence: PortalPersistence(directory: directory), secrets: secrets,
            comfyClient: makeMockClient(), autoRecoverJobs: false
        )
        let address = "http://127.0.0.1:19998"
        let workspace = try await store.createWorkspace(
            name: "Studio", hostInput: address, token: "fixture", saveOfflineIfUnreachable: true
        )
        let original = try XCTUnwrap(store.connection(for: workspace))
        XCTAssertEqual(original.addressForEditing, address)
        XCTAssertTrue(original.matchesAddress("  \(address)/ "))
        XCTAssertFalse(original.matchesAddress(original.host))
        XCTAssertFalse(original.matchesAddress("https://127.0.0.1:19998"))
        var automatic = original
        automatic.schemeExplicit = false
        automatic.useSSL = true
        XCTAssertEqual(automatic.addressForEditing, original.host)
        XCTAssertTrue(automatic.matchesAddress(original.host))
        XCTAssertFalse(automatic.matchesAddress(address))

        try await store.updateWorkspace(
            workspaceId: workspace.id, name: "Renamed", hostInput: original.addressForEditing,
            newToken: nil, saveOfflineIfUnreachable: true
        )
        let renamed = try XCTUnwrap(store.connection(for: workspace))
        XCTAssertEqual(renamed.name, "Renamed")
        XCTAssertEqual(renamed.revision, original.revision)
        XCTAssertEqual(store.token(for: renamed), "fixture")

        secrets.failNextDelete = true
        do {
            try await store.updateWorkspace(
                workspaceId: workspace.id, name: "Other", hostInput: "http://127.0.0.1:19997",
                newToken: nil, saveOfflineIfUnreachable: true
            )
            XCTFail("Changing address must verify removal of the previous server’s token")
        } catch KeychainError.removalFailed { }
        XCTAssertEqual(store.connection(for: workspace), renamed)
        XCTAssertEqual(store.token(for: renamed), "fixture")
        try await store.updateWorkspace(
            workspaceId: workspace.id, name: "Renamed", hostInput: address,
            newToken: nil, clearToken: true, saveOfflineIfUnreachable: true
        )
        XCTAssertEqual(store.connection(for: workspace)?.hasToken, false)
        XCTAssertNil(store.token(for: renamed))
        XCTAssertEqual(sentTokens, ["Bearer fixture", nil, nil], "A new name alone asks the server nothing")
    }

    @MainActor
    func testAIProviderKeychainIsolationAndErrorPropagation() async throws {
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("ComfyPortalSec-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let secrets = InMemorySecretStore()
        let store = AppStore(persistence: PortalPersistence(directory: tempDir), secrets: secrets, autoRecoverJobs: false)

        // Save key for OpenAI endpoint A
        let cfgA = AIProviderConfig(
            format: .responses,
            endpoint: "https://api.openai.com/v1",
            model: "gpt-4.1-mini",
            temperature: 0.4,
            customSystemPrompt: "",
            hasAPIKey: false,
            isConfigured: false
        )
        try store.saveAIProvider(cfgA, apiKey: "test-key-endpoint-A")
        XCTAssertEqual(store.aiProviderAPIKey(forFormat: .responses, endpoint: "https://api.openai.com/v1"), "test-key-endpoint-A")

        // Changing host, path, scheme, OR vendor MUST NOT read endpoint A's key!
        XCTAssertNil(store.aiProviderAPIKey(forFormat: .responses, endpoint: "https://other.example.com/v1"))
        XCTAssertNil(store.aiProviderAPIKey(forFormat: .responses, endpoint: "https://api.openai.com/v2"))
        XCTAssertNil(store.aiProviderAPIKey(forFormat: .responses, endpoint: "http://api.openai.com/v1"))
        XCTAssertNil(store.aiProviderAPIKey(forFormat: .chatCompletions, endpoint: "https://api.openai.com/v1"))

        // Keychain write failure MUST throw and MUST NOT falsely mark hasAPIKey = true
        secrets.failNextSave = true
        let cfgB = AIProviderConfig(
            format: .chatCompletions,
            endpoint: "https://gateway.example.com/v1",
            model: "test-model",
            temperature: 0.3,
            customSystemPrompt: "",
            hasAPIKey: false,
            isConfigured: false
        )
        XCTAssertThrowsError(try store.saveAIProvider(cfgB, apiKey: "test-key-B"))
        XCTAssertNil(store.aiProviderAPIKey(forFormat: .chatCompletions, endpoint: "https://gateway.example.com/v1"))
        XCTAssertEqual(store.aiProvider.endpoint, "https://api.openai.com/v1")

        // Comfy server token Keychain write failure MUST propagate cleanly
        secrets.failNextSave = true
        do {
            _ = try await store.createWorkspace(name: "FailKey", hostInput: "127.0.0.1:19999", token: "tok-fail", saveOfflineIfUnreachable: true)
            XCTFail("Expected Keychain failure to throw")
        } catch {
            XCTAssertTrue(store.workspaces.isEmpty)
        }
    }

    func testCrossOriginRedirectStripsSensitiveHeadersAndRefusesBodyRedirects() {
        let origURL = URL(string: "https://api.example.com/v1/models")!
        let crossURL = URL(string: "https://evil.other.com/capture")!
        let sameURL = URL(string: "https://api.example.com/v1/models-v2")!

        let session = URLSession(configuration: .ephemeral)
        let origReq = URLRequest(url: origURL)
        let dummyTask = session.dataTask(with: origReq)
        let redirect302 = HTTPURLResponse(url: origURL, statusCode: 302, httpVersion: nil, headerFields: nil)!
        let redirect307 = HTTPURLResponse(url: origURL, statusCode: 307, httpVersion: nil, headerFields: nil)!

        // 1. Safe bodyless GET 302 cross-origin strips Authorization & x-api-key
        var crossGet = URLRequest(url: crossURL)
        crossGet.httpMethod = "GET"
        crossGet.setValue("Bearer secret-123", forHTTPHeaderField: "Authorization")
        crossGet.setValue("anthropic-456", forHTTPHeaderField: "x-api-key")

        let expCross = expectation(description: "cross-origin GET stripped")
        SafeCredentialRedirectDelegate.shared.urlSession(session, task: dummyTask, willPerformHTTPRedirection: redirect302, newRequest: crossGet) { sanitized in
            XCTAssertNotNil(sanitized)
            XCTAssertNil(sanitized?.value(forHTTPHeaderField: "Authorization"))
            XCTAssertNil(sanitized?.value(forHTTPHeaderField: "x-api-key"))
            expCross.fulfill()
        }

        // 2. Cross-origin 307/308 or POST with body MUST be refused completely (nil)!
        var postOrig = URLRequest(url: origURL)
        postOrig.httpMethod = "POST"
        postOrig.httpBody = Data(#"{"prompt":"private"}"#.utf8)
        let postTask = session.dataTask(with: postOrig)
        var crossPost = URLRequest(url: crossURL)
        crossPost.httpMethod = "POST"
        crossPost.httpBody = postOrig.httpBody

        let expRefuse = expectation(description: "cross-origin 307 POST refused")
        SafeCredentialRedirectDelegate.shared.urlSession(session, task: postTask, willPerformHTTPRedirection: redirect307, newRequest: crossPost) { refused in
            XCTAssertNil(refused, "Cross-origin 307/POST redirect with body must be refused")
            expRefuse.fulfill()
        }

        // 3. Same-origin redirect preserves headers
        var sameReq = URLRequest(url: sameURL)
        sameReq.setValue("Bearer secret-123", forHTTPHeaderField: "Authorization")
        let expSame = expectation(description: "same-origin preserved")
        SafeCredentialRedirectDelegate.shared.urlSession(session, task: dummyTask, willPerformHTTPRedirection: redirect302, newRequest: sameReq) { kept in
            XCTAssertEqual(kept?.value(forHTTPHeaderField: "Authorization"), "Bearer secret-123")
            expSame.fulfill()
        }

        wait(for: [expCross, expRefuse, expSame], timeout: 2.0)
        dummyTask.cancel()
        postTask.cancel()
    }


    // MARK: - Item 2: Safe Queue Ownership, Cancel Protection & Long-Job Recovery

    @MainActor
    func testSafeCancellationNeverInterruptsDuringSavingOrSubmittingAndVerifiesQueue() async throws {
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("ComfyPortalQueue-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        var interruptCalls = 0
        var queueDeleteCalls = 0
        var failQueueDelete = false
        var failQueueRead = false
        var pendingRemoved = false
        var bulkDeletion = false

        ReviewMockURLProtocol.handler = { req in
            let url = req.url!
            let path = url.path
            // Verify token is NEVER in query string!
            XCTAssertFalse((url.query ?? "").contains("token="))

            if path == "/system_stats" {
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"system":{"comfyui_version":"0.3.26"},"devices":[]}"#.utf8))
            }
            if path == "/object_info" {
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
            }
            if path == "/queue" && req.httpMethod == "GET" {
                let body: String
                if failQueueRead {
                    body = #"{"unavailable":true}"#
                } else if pendingRemoved {
                    body = #"{"queue_running":[[1,"foreign-run-1"]],"queue_pending":[[3,"foreign-pend-2"]]}"#
                } else {
                    body = #"{"queue_running":[[1,"foreign-run-1"]],"queue_pending":[[3,"foreign-pend-2"],[2,"owned-pending-1"]]}"#
                }
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
            }
            if path == "/queue" && req.httpMethod == "POST" {
                queueDeleteCalls += 1
                if bulkDeletion {
                    let stream = req.httpBodyStream
                    stream?.open()
                    defer { stream?.close() }
                    var data = req.httpBody ?? Data()
                    var bytes = [UInt8](repeating: 0, count: 256)
                    while let count = stream?.read(&bytes, maxLength: bytes.count), count > 0 {
                        data.append(contentsOf: bytes.prefix(count))
                    }
                    let payload = try? JSONSerialization.jsonObject(with: data) as? [String: [String]]
                    XCTAssertEqual(payload?["delete"], ["owned-pending-1"])
                    pendingRemoved = true
                }
                let code = failQueueDelete ? 500 : 200
                if code == 200 { pendingRemoved = true }
                return (HTTPURLResponse(url: url, statusCode: code, httpVersion: nil, headerFields: nil)!, Data())
            }
            if path == "/interrupt" {
                interruptCalls += 1
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data())
            }
            if path.hasPrefix("/history/") {
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
            }
            return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data())
        }

        let store = AppStore(persistence: PortalPersistence(directory: tempDir), secrets: InMemorySecretStore(), comfyClient: makeMockClient(), autoRecoverJobs: false)
        let ws = try await store.createWorkspace(name: "Studio", hostInput: "mock.local:8188", token: "tok-safe")
        let wfJSON = #"{"5":{"class_type":"KSampler","_meta":{"title":"KSampler"},"inputs":{"seed":7,"steps":20,"cfg":6.5}}}"#
        let wf = try store.importWorkflow(data: Data(wfJSON.utf8), title: "Cabin")
        let conn = try XCTUnwrap(store.connection(for: ws))

        // 1. Cancel during .saving MUST NOT call /interrupt (would kill foreign-run-1!)
        let savingJob = GenerationJob(
            id: "j-saving", promptId: "owned-done-1", workspaceId: ws.id, connectionId: conn.id,
            connectionRevision: conn.revision, workflowId: wf.id, workflowTitle: wf.title, origin: .workflow,
            phase: .saving, progress: 1.0, currentNodeId: nil, expectedCount: 2, savedWorkIds: ["w1"],
            errorMessage: nil, frozenWorkflow: wf, createdAt: Date()
        )
        store.jobs.append(savingJob)
        let savedStopped = await store.cancelJob("j-saving")
        XCTAssertTrue(savedStopped)
        XCTAssertEqual(interruptCalls, 0)
        XCTAssertEqual(store.jobs.first(where: { $0.id == "j-saving" })?.phase, .partial)

        // 2. Cancel during .submitting (no promptId) MUST NOT call /interrupt and MUST NOT claim .cancelled
        let submittingJob = GenerationJob(
            id: "j-submitting", promptId: nil, workspaceId: ws.id, connectionId: conn.id,
            connectionRevision: conn.revision, workflowId: wf.id, workflowTitle: wf.title, origin: .workflow,
            phase: .submitting, progress: 0, currentNodeId: nil, expectedCount: 1, savedWorkIds: [],
            errorMessage: nil, frozenWorkflow: wf, createdAt: Date()
        )
        store.jobs.append(submittingJob)
        let subStopped = await store.cancelJob("j-submitting")
        XCTAssertFalse(subStopped)
        XCTAssertEqual(interruptCalls, 0)
        XCTAssertEqual(store.jobs.first(where: { $0.id == "j-submitting" })?.phase, .unknown)

        // 3. Cancel pending job when server returns HTTP 500 MUST NOT mark .cancelled!
        let pendingJob = GenerationJob(
            id: "j-pending", promptId: "owned-pending-1", workspaceId: ws.id, connectionId: conn.id,
            connectionRevision: conn.revision, workflowId: wf.id, workflowTitle: wf.title, origin: .workflow,
            phase: .waiting, progress: 0, currentNodeId: nil, expectedCount: 1, savedWorkIds: [],
            errorMessage: nil, frozenWorkflow: wf, createdAt: Date()
        )
        store.jobs.append(pendingJob)
        failQueueDelete = true
        let failedStop = await store.cancelJob("j-pending")
        XCTAssertFalse(failedStop)
        XCTAssertEqual(store.jobs.first(where: { $0.id == "j-pending" })?.phase, .waiting)

        // 4. Refresh queue surfaces foreign server jobs read-only without touching them
        await store.refreshQueue(workspaceId: ws.id)
        XCTAssertEqual(store.foreignQueueByWorkspace[ws.id]?.running, ["foreign-run-1"])
        XCTAssertEqual(store.foreignQueueByWorkspace[ws.id]?.pending, ["foreign-pend-2"])
        XCTAssertEqual(store.queueLoadStates[ws.id], .loaded)
        XCTAssertEqual(store.queuePositions[ws.id]?["owned-pending-1"], 1)
        XCTAssertEqual(store.queuePositions[ws.id]?["foreign-pend-2"], 2)
        store.openQueueRun(pendingJob)
        XCTAssertEqual(store.activeRunSession?.queueJobId, pendingJob.id)
        failQueueRead = true
        await store.refreshQueue(workspaceId: ws.id)
        XCTAssertEqual(store.queueLoadStates[ws.id], .failed)
        XCTAssertEqual(store.foreignQueueByWorkspace[ws.id]?.pending, ["foreign-pend-2"])
        failQueueRead = false

        // 5. Cancel pending job when server returns 200 calls /queue delete (NOT /interrupt!) and marks .cancelled
        failQueueDelete = false
        let okStop = await store.cancelJob("j-pending")
        XCTAssertTrue(okStop)
        XCTAssertEqual(queueDeleteCalls, 2)
        XCTAssertEqual(interruptCalls, 0)
        XCTAssertEqual(store.jobs.first(where: { $0.id == "j-pending" })?.phase, .cancelled)

        store.jobs.removeAll { $0.id == pendingJob.id }
        store.jobs.append(pendingJob)
        bulkDeletion = true
        pendingRemoved = false
        await store.removeOwnedPendingJobs(workspaceId: ws.id, jobIDs: [pendingJob.id, "foreign-run-1"])
        XCTAssertEqual(queueDeleteCalls, 3)
        XCTAssertEqual(interruptCalls, 0)
        XCTAssertEqual(store.jobs.first(where: { $0.id == pendingJob.id })?.phase, .cancelled)
        XCTAssertEqual(store.foreignQueueByWorkspace[ws.id]?.pending, ["foreign-pend-2"])
    }

    @MainActor
    func testPersistedJobRecoveryAfterRestartWithoutResubmitting() async throws {
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("ComfyPortalRec-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        var submitCalls = 0
        var historyAvailable = false
        let pngBytes = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])

        ReviewMockURLProtocol.handler = { req in
            let url = req.url!
            if url.path == "/system_stats" {
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"system":{},"devices":[]}"#.utf8))
            }
            if url.path == "/prompt" {
                submitCalls += 1
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"prompt_id":"unexpected"}"#.utf8))
            }
            if url.path == "/history/long-pid-99" {
                if !historyAvailable { throw URLError(.timedOut) }
                let body = #"{"long-pid-99":{"status":{"status_str":"success","completed":true},"outputs":{"7":{"images":[{"filename":"recovered.png","subfolder":"","type":"output"},{"filename":"preview.png","subfolder":"","type":"temp"}]},"8":{"audio":[{"filename":"voice.flac","subfolder":"","type":"output"}]}}}}"#
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
            }
            if url.path == "/queue" {
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"queue_running":[],"queue_pending":[]}"#.utf8))
            }
            if url.path == "/view" {
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, pngBytes)
            }
            return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
        }

        let persistence = PortalPersistence(directory: tempDir)
        let secrets = InMemorySecretStore()
        let store1 = AppStore(persistence: persistence, secrets: secrets, comfyClient: makeMockClient(), autoRecoverJobs: false)
        let ws = try await store1.createWorkspace(name: "Studio", hostInput: "rec.local:8188", token: nil)
        let wf = try store1.importWorkflow(data: Data(#"{"5":{"class_type":"KSampler","_meta":{"title":"KSampler"},"inputs":{"seed":42,"steps":20,"cfg":6.5}}}"#.utf8), title: "Cabin")
        let conn = try XCTUnwrap(store1.connection(for: ws))

        // Simulate a long job still open before app restart
        let longJob = GenerationJob(
            id: "j-long", promptId: nil, requestedPromptId: "long-pid-99", workspaceId: ws.id, connectionId: conn.id,
            connectionRevision: conn.revision, workflowId: wf.id, workflowTitle: wf.title, origin: .workflow,
            phase: .unknown, progress: 0.4, currentNodeId: "5", expectedCount: 1, savedWorkIds: [],
            errorMessage: nil, frozenWorkflow: wf, createdAt: Date()
        )
        store1.jobs.insert(longJob, at: 0)
        store1.saveToDisk()

        // Relaunch AppStore -> recovers job & downloads output without re-submitting /prompt!
        let store2 = AppStore(persistence: persistence, secrets: secrets, comfyClient: makeMockClient(), autoRecoverJobs: false)
        XCTAssertEqual(store2.jobs.count, 1)
        await store2.recoverOpenJobs()
        XCTAssertEqual(store2.jobs.first?.phase, .unknown)
        XCTAssertNil(store2.submitGeneration(workflowId: wf.id), "An uncertain receipt must prevent a duplicate run")
        historyAvailable = true
        await store2.recoverOpenJobs()
        XCTAssertEqual(store2.jobs.first?.promptId, "long-pid-99")
        XCTAssertEqual(submitCalls, 0)
        XCTAssertEqual(store2.jobs.first?.phase, .done)
        XCTAssertEqual(Set(store2.galleryWorks.compactMap(\.serverFilename)), ["recovered.png", "voice.flac"])
        let audio = try XCTUnwrap(store2.galleryWorks.first(where: { $0.kind == .audio }))
        XCTAssertTrue(FileManager.default.fileExists(atPath: persistence.mediaURL(for: audio.localFilename).path))
        XCTAssertEqual(audio.serverOutputType, "output")
    }

    // MARK: - Item 3: Non-Destructive Snapshot Reuse, Proposal Conflict Guards & Corrupted Store Protection

    @MainActor
    func testAgentSeedProposalLocksTheReviewedValueAndRestoresEachModeOnUndo() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let ws = try await store.createWorkspace(name: "Review", hostInput: "127.0.0.1:19995", token: nil, saveOfflineIfUnreachable: true)
        let json = #"{"5":{"class_type":"CustomSampler","inputs":{"seed":7,"noise_seed":2,"steps":20,"text":"A cabin","provider.api_key":"hidden"}}}"#
        let wf = try store.importWorkflow(data: Data(json.utf8), title: "Cabin")
        let index = try XCTUnwrap(store.workflows.firstIndex { $0.id == wf.id })
        store.workflows[index].randomizeSeedNodeIDs.insert("5")
        func proposed(_ key: String, _ value: Any) -> [String: Any] {
            ["node_id": "5", "input_key": key, "value": value]
        }

        let live = store.workflows[index]
        let changes = AgentEditChange.proposed([
            proposed("steps", 22), proposed("steps", 30), proposed("provider.api_key", "value"),
            proposed("text", ["1", 0]), proposed("noise_seed", 4.2), proposed("seed", "1289743264908471")
        ], in: live)
        XCTAssertEqual(changes.map(\.after), [.int(30), .int(1_289_743_264_908_471)])
        XCTAssertEqual(changes.last?.seedWasRandom, true)
        XCTAssertEqual(AgentEditChange.proposed([proposed("seed", 7)], in: live).count, 1)
        XCTAssertTrue(AgentEditChange.proposed([proposed("seed", PortalSeedEngine.maxSafeSeed + 1)], in: live).isEmpty)
        let conv = store.ensureActiveConversation(for: ws.id)
        let ci = try XCTUnwrap(store.conversations.firstIndex { $0.id == conv.id })
        let msg = AgentMessage(
            id: "seeds", isUser: false, text: "Review", attachments: [],
            editProposal: AgentEditProposal(workflowId: wf.id, workspaceId: ws.id, changes: changes, resolution: .undone),
            isError: false, createdAt: Date()
        )
        store.conversations[ci].messages.append(msg)
        func resolve(_ resolution: ProposalResolution) {
            store.setAgentChanges(conversationId: conv.id, messageId: msg.id, applied: resolution == .applied)
        }
        func random(_ key: String) -> Bool {
            PortalSeedEngine.isSeedRandom(workflow: store.workflows[index], nodeId: "5", inputKey: key)
        }

        resolve(.applied)
        XCTAssertFalse(random("seed"))
        XCTAssertTrue(random("noise_seed"))
        XCTAssertEqual(store.workflows[index].nodes["5"]?.inputs["seed"], changes.last?.after)
        // An explicit user toggle conflicts even if the last numeric seed still matches.
        PortalSeedEngine.setRandom(true, in: &store.workflows[index], nodeId: "5", input: "seed")
        resolve(.undone)
        XCTAssertEqual(store.workflows[index].nodes["5"]?.inputs["steps"], .int(30))
        XCTAssertNotNil(store.conversations[ci].messages.last?.editProposal?.issue)
        PortalSeedEngine.setRandom(false, in: &store.workflows[index], nodeId: "5", input: "seed")
        resolve(.undone)
        XCTAssertEqual(store.workflows[index].nodes["5"]?.inputs, wf.nodes["5"]?.inputs)
        XCTAssertTrue(random("seed"))
        XCTAssertTrue(random("noise_seed"))
    }

    @MainActor
    func testNonDestructiveSnapshotReuseAndAtomicAgentConflictGuards() async throws {
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("ComfyPortalGuard-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let store = AppStore(persistence: PortalPersistence(directory: tempDir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let ws = try await store.createWorkspace(name: "Studio", hostInput: "127.0.0.1:19995", token: nil, saveOfflineIfUnreachable: true)
        let wfJSON = #"{"2":{"class_type":"CLIPTextEncode","_meta":{"title":"Positive"},"inputs":{"text":"Original prompt"}},"5":{"class_type":"KSampler","_meta":{"title":"KSampler"},"inputs":{"seed":7,"steps":20,"cfg":6.5}}}"#
        let wf = try store.importWorkflow(data: Data(wfJSON.utf8), title: "Cabin")
        let conn = try XCTUnwrap(store.connection(for: ws))

        // Build frozen snapshot with older prompt ("Old winter snow"), then edit live workflow to "Summer forest"
        var frozen = wf
        frozen.nodes["2"]?.inputs["text"] = .string("Old winter snow")
        frozen.nodes["5"]?.inputs["steps"] = .int(16)
        store.updateNodeInput(workflowId: wf.id, nodeId: "2", inputKey: "text", value: .string("Summer forest"))
        store.updateNodeInput(workflowId: wf.id, nodeId: "5", inputKey: "steps", value: .int(30))

        let work = GalleryWork(
            id: "work-old", jobId: "j0", label: "Cabin #1", kind: .image, localFilename: "x.png",
            serverFilename: "x.png", width: 1024, height: 1280, createdAt: Date(),
            provenance: WorkProvenance(workspaceId: ws.id, workspaceName: ws.name, workspaceRemoved: false, workflowId: wf.id, workflowTitle: wf.title, origin: .workflow, seed: 7, steps: 16, cfg: 6.5, width: 1024, height: 1280),
            frozenWorkflow: frozen
        )

        // switchToSourceWorkspaceAndEdit MUST open an independent snapshot draft WITHOUT overwriting live workflow!
        let session = try XCTUnwrap(store.switchToSourceWorkspaceAndEdit(work))
        XCTAssertTrue(session.isSnapshotDraft)
        XCTAssertEqual(session.document.nodes["2"]?.inputs["text"], .string("Old winter snow"))
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["2"]?.inputs["text"], .string("Summer forest"))
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["5"]?.inputs["steps"], .int(30))

        // Editing the snapshot draft MUST NOT overwrite the original workflow either!
        store.updateNodeInput(workflowId: session.document.id, nodeId: "5", inputKey: "steps", value: .int(18))
        XCTAssertEqual(store.activeRunSession?.document.nodes["5"]?.inputs["steps"], .int(18))
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["5"]?.inputs["steps"], .int(30))

        // After changing server host (connectionRevision increments), direct snapshot edit MUST be refused!
        let boundWork = GalleryWork(
            id: "work-bound", jobId: "j1", label: "Cabin #2", kind: .image, localFilename: "y.png",
            serverFilename: "y.png", width: 1024, height: 1280, createdAt: Date(),
            provenance: WorkProvenance(workspaceId: ws.id, workspaceName: ws.name, workspaceRemoved: false, connectionId: conn.id, connectionRevision: conn.revision, workflowId: wf.id, workflowTitle: wf.title, origin: .workflow, seed: 7, steps: 16, cfg: 6.5, width: 1024, height: 1280),
            frozenWorkflow: frozen
        )
        XCTAssertTrue(store.canEditWorkSnapshotDirectly(boundWork))
        try await store.updateWorkspace(workspaceId: ws.id, name: "Studio", hostInput: "127.0.0.1:19996", newToken: nil, saveOfflineIfUnreachable: true)
        XCTAssertFalse(store.canEditWorkSnapshotDirectly(boundWork))
        XCTAssertNil(store.switchToSourceWorkspaceAndEdit(boundWork))
        // Restore original host for subsequent conflict-guard checks
        try await store.updateWorkspace(workspaceId: ws.id, name: "Studio", hostInput: "127.0.0.1:19995", newToken: nil, saveOfflineIfUnreachable: true)
        let latestConn = try XCTUnwrap(store.connection(for: ws))

        // Atomic Agent conflict guard: proposal with 2 changes where 2nd field drifted MUST reject ENTIRE batch!
        let conv = store.ensureActiveConversation(for: ws.id)
        let currentWf = try XCTUnwrap(store.workflow(by: wf.id))
        let binding = AgentProposalBinding(workspaceId: ws.id, connectionId: latestConn.id, connectionRevision: latestConn.revision, workflowId: wf.id, graphFingerprint: currentWf.graphFingerprint)
        let conflictMsg = AgentMessage(
            id: "m-conflict", isUser: false, text: "Edit steps & cfg", attachments: [],
            editProposal: AgentEditProposal(
                workflowId: wf.id,
                workspaceId: ws.id,
                binding: binding,
                changes: [
                    AgentEditChange(nodeId: "5", nodeTitle: "KSampler", inputKey: "steps", before: .int(30), after: .int(35)),
                    AgentEditChange(nodeId: "5", nodeTitle: "KSampler", inputKey: "cfg", before: .double(5.0), after: .double(7.5)) // Stale! Actual is 6.5
                ],
                resolution: .undone
            ),
            isError: false, createdAt: Date()
        )
        if let cIdx = store.conversations.firstIndex(where: { $0.id == conv.id }) {
            store.conversations[cIdx].messages.append(conflictMsg)
        }
        store.setAgentChanges(conversationId: conv.id, messageId: "m-conflict", applied: true)
        // NEITHER steps nor cfg should have been written!
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["5"]?.inputs["steps"], .int(30))
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["5"]?.inputs["cfg"], .double(6.5))
        let updatedProp = store.conversations.first(where: { $0.id == conv.id })?.messages.first(where: { $0.id == "m-conflict" })?.editProposal
        XCTAssertEqual(updatedProp?.resolution, .undone)
        XCTAssertNotNil(updatedProp?.issue)
    }

    @MainActor
    func testStartupRetainsCurrentDataAndMigratesOnlyLegacyVersions() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let secrets = InMemorySecretStore()
        for (index, marker) in ["", #""schemaVersion":1,"#, #""schemaVersion":2,"#].enumerated() {
            let directory = root.appendingPathComponent(String(index))
            let persistence = PortalPersistence(directory: directory)
            let url = directory.appendingPathComponent("state-v1.json")
            let data = Data("{\(marker)\"appearance\":\"dark\",\"aiConfigurations\":[],\"extra\":23}".utf8)
            try data.write(to: url)
            guard case .loaded(let state) = persistence.loadStateSafely(secrets: secrets) else {
                return XCTFail("Could not read version \(index)")
            }
            XCTAssertEqual(state.appearance, .dark)
            XCTAssertEqual(state.schemaVersion, 2)
            let after = try Data(contentsOf: url)
            if index == 2 { XCTAssertEqual(after, data) } else { XCTAssertNotEqual(after, data) }
            guard case .loaded = persistence.loadStateSafely(secrets: secrets) else {
                return XCTFail("Unreadable state after migration")
            }
            XCTAssertEqual(try Data(contentsOf: url), after)
        }
    }

    @MainActor
    func testMalformedOrFutureStoreVersionIsProtectedEvenWithValidFields() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let secrets = InMemorySecretStore()
        for (index, version) in ["0", "3", "null", "1.5", "true", #""2""#].enumerated() {
            let directory = root.appendingPathComponent(String(index))
            let persistence = PortalPersistence(directory: directory)
            let url = directory.appendingPathComponent("state-v1.json")
            let data = Data("{\"schemaVersion\":\(version),\"aiConfigurations\":[]}".utf8)
            try data.write(to: url)
            guard case .corrupted(let backup, _) = persistence.loadStateSafely(secrets: secrets) else {
                return XCTFail("Unexpectedly loaded \(version)")
            }
            XCTAssertTrue(persistence.writeProtectedDueToCorruption)
            XCTAssertEqual(try Data(contentsOf: url), data)
            XCTAssertEqual(try Data(contentsOf: XCTUnwrap(backup)), data)
        }
    }

    @MainActor
    func testCorruptedPersistenceFileIsNeverSilentlyOverwritten() throws {
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("ComfyPortalCorrupt-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)

        let stateFile = tempDir.appendingPathComponent("state-v1.json")
        let corruptPayload = Data("{ truncated json".utf8)
        try corruptPayload.write(to: stateFile)

        let persistence = PortalPersistence(directory: tempDir)
        let store = AppStore(persistence: persistence, secrets: InMemorySecretStore(), autoRecoverJobs: false)

        XCTAssertNotNil(store.storageCorruptionMessage)
        XCTAssertTrue(persistence.writeProtectedDueToCorruption)

        // Attempt to save while corrupted MUST NOT overwrite state-v1.json!
        store.saveToDisk()
        XCTAssertEqual(try Data(contentsOf: stateFile), corruptPayload)

        // Backup file should exist alongside original
        let contents = try FileManager.default.contentsOfDirectory(atPath: tempDir.path)
        XCTAssertTrue(contents.contains(where: { $0.hasPrefix("state-v1.corrupt.") }))
    }

    // MARK: - Port-Aware Bypass Rewiring

    func testPortAwareLoraBypassRewiresModelAndClipSeparately() throws {
        let json = """
        {
          "1": { "class_type": "CheckpointLoaderSimple", "_meta": { "title": "Base" }, "inputs": { "ckpt_name": "base.safetensors" } },
          "2": { "class_type": "LoraLoader", "_meta": { "title": "LoRA" }, "inputs": { "lora_name": "film.safetensors", "model": ["1", 0], "clip": ["1", 1] } },
          "3": { "class_type": "CLIPTextEncode", "_meta": { "title": "Prompt" }, "inputs": { "text": "Dawn", "clip": ["2", 1] } },
          "4": { "class_type": "KSampler", "_meta": { "title": "Sampler" }, "inputs": { "seed": 7, "steps": 20, "cfg": 6.5, "model": ["2", 0], "positive": ["3", 0] } }
        }
        """
        var doc = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "ws1", defaultTitle: "LoraTest")
        doc.bypassedNodeIDs = ["2"]

        let (prompt, _) = ComfyWorkflowParser.buildExecutablePrompt(from: doc, randomizeSeeds: false)
        XCTAssertNil(prompt["2"])

        let promptInputs = (prompt["3"] as? [String: Any])?["inputs"] as? [String: Any]
        let clipLink = promptInputs?["clip"] as? [Any]
        XCTAssertEqual(clipLink?[0] as? String, "1")
        XCTAssertEqual(clipLink?[1] as? Int, 1) // Must rewire to CLIP output index 1, NOT model index 0!

        let samplerInputs = (prompt["4"] as? [String: Any])?["inputs"] as? [String: Any]
        let modelLink = samplerInputs?["model"] as? [Any]
        XCTAssertEqual(modelLink?[0] as? String, "1")
        XCTAssertEqual(modelLink?[1] as? Int, 0) // Must rewire to MODEL output index 0!
    }

    // MARK: - Subfolder Deduplication & Per-Output Upstream Metadata Tracing

    @MainActor
    func testSameFilenameDifferentSubfoldersPreservedAndPerBranchMetadataAccurate() async throws {
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("ComfyPortalMeta-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let pngBytes = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        ReviewMockURLProtocol.handler = { req in
            let url = req.url!
            if url.path == "/system_stats" {
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"system":{},"devices":[]}"#.utf8))
            }
            if url.path == "/prompt" {
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"prompt_id":"pid-branch"}"#.utf8))
            }
            if url.path == "/history/pid-branch" {
                // Two distinct output nodes returning the SAME filename "render.png" in DIFFERENT subfolders!
                let body = """
                {"pid-branch":{"status":{"status_str":"success","completed":true},"outputs":{
                  "7":{"images":[{"filename":"render.png","subfolder":"pass_a","type":"output"}]},
                  "8":{"images":[{"filename":"render.png","subfolder":"pass_b","type":"output"}]}
                }}}
                """
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
            }
            if url.path == "/view" {
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, pngBytes)
            }
            return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
        }

        let store = AppStore(persistence: PortalPersistence(directory: tempDir), secrets: InMemorySecretStore(), comfyClient: makeMockClient(), autoRecoverJobs: false)
        let ws = try await store.createWorkspace(name: "Studio", hostInput: "branch.local:8188", token: nil)

        // Two independent sampler branches feeding node 7 (seed 101, steps 18) and node 8 (seed 202, steps 32)
        let wfJSON = """
        {
          "5": {"class_type": "KSampler", "_meta": {"title": "Sampler A"}, "inputs": {"seed": 101, "steps": 18, "cfg": 5.5}},
          "6": {"class_type": "KSampler", "_meta": {"title": "Sampler B"}, "inputs": {"seed": 202, "steps": 32, "cfg": 7.5}},
          "7": {"class_type": "SaveImage", "_meta": {"title": "Save A"}, "inputs": {"images": ["5", 0]}},
          "8": {"class_type": "SaveImage", "_meta": {"title": "Save B"}, "inputs": {"images": ["6", 0]}}
        }
        """
        let wf = try store.importWorkflow(data: Data(wfJSON.utf8), title: "DualBranch")
        // KSampler defaults to Random per 1089; pin Fixed seeds 101 & 202 for deterministic branch assertion
        store.toggleRandomizeSeed(workflowId: wf.id, nodeId: "5")
        store.toggleRandomizeSeed(workflowId: wf.id, nodeId: "6")
        let job = try XCTUnwrap(store.submitGeneration(workflowId: wf.id))
        for _ in 0..<40 {
            if let live = store.jobs.first(where: { $0.id == job.id }), !live.phase.isOpen { break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }

        XCTAssertEqual(store.galleryWorks.count, 2, "Identical filenames in different subfolders must NOT be merged")
        let workA = try XCTUnwrap(store.galleryWorks.first(where: { $0.serverSubfolder == "pass_a" }))
        let workB = try XCTUnwrap(store.galleryWorks.first(where: { $0.serverSubfolder == "pass_b" }))
        XCTAssertEqual(workA.provenance.seed, 101)
        XCTAssertEqual(workA.provenance.steps, 18)
        XCTAssertEqual(workB.provenance.seed, 202)
        XCTAssertEqual(workB.provenance.steps, 32)
    }

    // MARK: - Transient Live AI Model Integration Test (gated strictly on env vars, zero secret persistence)

    @MainActor
    func testLiveAIModelIntegrationWhenEnvProvided() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let liveKey = env["LIVE_AI_TEST_KEY"], !liveKey.isEmpty,
              let liveEndpoint = env["LIVE_AI_TEST_ENDPOINT"], !liveEndpoint.isEmpty,
              let liveModel = env["LIVE_AI_TEST_MODEL"], !liveModel.isEmpty else {
            throw XCTSkip("Live AI integration test skipped (no transient LIVE_AI_TEST_* env vars provided).")
        }

        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("ComfyPortalLiveAI-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let secrets = InMemorySecretStore()
        let store = AppStore(persistence: PortalPersistence(directory: tempDir), secrets: secrets, autoRecoverJobs: false)

        // 1. Configure provider with scoped Keychain isolation (verify different endpoint has NO key!)
        let cfg = AIProviderConfig(
            format: .chatCompletions,
            endpoint: liveEndpoint,
            model: liveModel,
            temperature: 0.2,
            customSystemPrompt: "",
            hasAPIKey: false,
            isConfigured: false
        )
        try store.saveAIProvider(cfg, apiKey: liveKey)
        XCTAssertNil(store.aiProviderAPIKey(forFormat: .chatCompletions, endpoint: "https://unrelated.example.com/v1"))

        // Synthetic Studio / Cabin workspace ONLY (never touches real user data!)
        let ws = try await store.createWorkspace(name: "Studio", hostInput: "127.0.0.1:18188", token: nil, saveOfflineIfUnreachable: true)
        let wfJSON = """
        {
          "2": {"class_type": "CLIPTextEncode", "_meta": {"title": "Positive Prompt"}, "inputs": {"text": "Snowy timber cabin at twilight"}},
          "5": {"class_type": "KSampler", "_meta": {"title": "KSampler"}, "inputs": {"seed": 7, "steps": 20, "cfg": 6.5}}
        }
        """
        let wf = try store.importWorkflow(data: Data(wfJSON.utf8), title: "Cabin")
        let conn = store.connection(for: ws)
        let scopedKey = store.aiProviderAPIKey(forFormat: store.aiProvider.format, endpoint: store.aiProvider.endpoint)
        XCTAssertNotNil(scopedKey)

        // 2. Streaming reply check (receive live chunks from real model)
        var chunkCount = 0
        let streamRes = try await store.agentService.sendTurn(
            config: store.aiProvider,
            apiKey: scopedKey,
            workspace: ws,
            connection: conn,
            activeWorkflow: wf,
            history: [],
            userText: "Reply in one short sentence summarizing the Cabin workflow seed and steps. Do not call any tools."
        ) { partial in
            if !partial.isEmpty { chunkCount += 1 }
        }
        XCTAssertFalse(streamRes.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        XCTAssertGreaterThan(chunkCount, 0)
        XCTAssertNil(streamRes.editProposal)

        // 3. Read-only model query: a server_models call, no edit
        let readRes = try await store.agentService.sendTurn(
            config: store.aiProvider,
            apiKey: scopedKey,
            workspace: ws,
            connection: conn,
            activeWorkflow: wf,
            history: [],
            userText: "Keep Studio seed 7 unchanged. Call the server_models tool to check which models are available."
        ) { _ in }
        XCTAssertNil(readRes.editProposal, "Read-only model check must NOT emit an edit proposal")
        XCTAssertEqual(readRes.toolRequest?.toolName, "server_models")
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["5"]?.inputs["seed"], .int(7))

        // 4. workflow_edit applies at once; the change card undoes it
        let editRes = try await store.agentService.sendTurn(
            config: store.aiProvider,
            apiKey: scopedKey,
            workspace: ws,
            connection: conn,
            activeWorkflow: wf,
            history: [],
            userText: "Use the workflow_edit tool to change node 5 steps from 20 to 28 and keep seed 7 untouched."
        ) { _ in }
        let request = try XCTUnwrap(editRes.toolRequest, "Model must return a workflow_edit tool call")
        XCTAssertEqual(request.toolName, "workflow_edit")
        let conv = store.ensureActiveConversation(for: ws.id)
        let outcome = await store.performAgentTool(
            name: "workflow_edit", arguments: AgentToolkit.parseArguments(request.arguments ?? "{}"), conversationId: conv.id
        )
        let proposal = try XCTUnwrap(outcome.edit)
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["5"]?.inputs["steps"], .int(28))
        let propMsg = AgentMessage(
            id: UUID().uuidString, isUser: false, text: editRes.text, attachments: [],
            editProposal: proposal, isError: false, createdAt: Date()
        )
        if let cIdx = store.conversations.firstIndex(where: { $0.id == conv.id }) {
            store.conversations[cIdx].messages.append(propMsg)
        }
        store.setAgentChanges(conversationId: conv.id, messageId: propMsg.id, applied: false)
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["5"]?.inputs["steps"], .int(20))
    }

    // MARK: - Private File Share Handoff: Large Image + Cancellation + Zero URL Payload

    func testShareHandoffLargeImageAndCancellationAndNoURLPayload() throws {
        let tempRoot = FileManager.default.temporaryDirectory
            .appendingPathComponent("share-handoff-test-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: tempRoot, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempRoot) }

        // 1. Large image payload (> 512 KB, well over 256 KB) must round-trip intact with ONLY an opaque UUID token in URL
        var largeImage = Data(count: 640_000)
        for i in 0..<largeImage.count {
            largeImage[i] = UInt8((i * 31 + 17) & 0xFF)
        }
        let staged = try ShareHandoffStore.stagePayload(
            data: largeImage,
            filename: "AlpineTwilight.png",
            ext: "png",
            containerRootOverride: tempRoot
        )
        XCTAssertEqual(staged.handoffURL.scheme, "comfyportal")
        XCTAssertEqual(staged.handoffURL.host, "share")
        XCTAssertLessThan(staged.handoffURL.absoluteString.count, 120, "Handoff URL must carry ONLY opaque UUID token, never raw payload")
        XCTAssertFalse(staged.handoffURL.absoluteString.contains("data="))
        XCTAssertFalse(staged.handoffURL.absoluteString.contains("AlpineTwilight"))

        let consumed = try XCTUnwrap(ShareHandoffStore.consumePayload(from: staged.handoffURL, containerRootOverride: tempRoot))
        XCTAssertEqual(consumed.filename, "AlpineTwilight.png")
        XCTAssertEqual(consumed.ext, "png")
        XCTAssertEqual(consumed.data, largeImage, "Large image (>512 KB) must round-trip byte-for-byte")

        // Second consume of the same token must fail (staged file deleted immediately on consume)
        XCTAssertThrowsError(try ShareHandoffStore.consumePayload(from: staged.handoffURL, containerRootOverride: tempRoot)) { err in
            XCTAssertEqual(err as? ShareHandoffError, .payloadNotFound)
        }

        // 2. Cancellation must delete staged file and leave zero leftovers in ShareInbox
        let cancelledStage = try ShareHandoffStore.stagePayload(
            data: Data("{\"1\":{\"class_type\":\"KSampler\"}}".utf8),
            filename: "Cancelled.json",
            ext: "json",
            containerRootOverride: tempRoot
        )
        ShareHandoffStore.cancelStaged(token: cancelledStage.token, containerRootOverride: tempRoot)
        let remaining = (try? FileManager.default.contentsOfDirectory(atPath: ShareHandoffStore.inboxDirectory(containerRoot: tempRoot).path)) ?? []
        XCTAssertTrue(remaining.isEmpty, "Cancelled handoff must leave zero leftover files in ShareInbox")

        // 3. Path traversal token must be rejected
        let traversalURL = URL(string: "comfyportal://share?token=../../etc/passwd")!
        XCTAssertThrowsError(try ShareHandoffStore.consumePayload(from: traversalURL, containerRootOverride: tempRoot)) { err in
            XCTAssertEqual(err as? ShareHandoffError, .invalidToken)
        }
    }

    // MARK: - Inter Variable Font Metric Parity


    // MARK: - Partial Download Retry, Unknown Job Conclusion, Field Diagnostics & Share Confirmation

    private static let sampleCabinJSON = #"""
    {
      "1": {"class_type": "CheckpointLoaderSimple", "_meta": {"title": "Load Checkpoint"}, "inputs": {"ckpt_name": "juggernautXL.safetensors"}},
      "2": {"class_type": "CLIPTextEncode", "_meta": {"title": "Prompt"}, "inputs": {"text": "Nordic cabin beside a fjord", "clip": ["1", 1]}},
      "4": {"class_type": "EmptyLatentImage", "_meta": {"title": "Resolution"}, "inputs": {"width": 1024, "height": 1280, "batch_size": 2}},
      "5": {"class_type": "KSampler", "_meta": {"title": "KSampler"}, "inputs": {"seed": 7, "steps": 20, "cfg": 6.5, "model": ["1", 0], "positive": ["2", 0], "latent_image": ["4", 0]}},
      "7": {"class_type": "SaveImage", "_meta": {"title": "Save Image"}, "inputs": {"filename_prefix": "Cabin", "images": ["5", 0]}}
    }
    """#

    @MainActor
    func testPartialDownloadRetryOnlyFetchesMissingOutputsWithoutResubmitting() async throws {
        let pngData = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D])
        var promptCalls = 0
        var viewCalls: [String] = []
        ReviewMockURLProtocol.handler = { req in
            let url = req.url!
            if url.path.hasSuffix("/prompt") {
                promptCalls += 1
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"prompt_id":"unexpected"}"#.utf8))
            }
            if url.path.hasSuffix("/view") {
                let comps = URLComponents(url: url, resolvingAgainstBaseURL: false)
                let fn = comps?.queryItems?.first(where: { $0.name == "filename" })?.value ?? ""
                viewCalls.append(fn)
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, pngData)
            }
            return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
        }

        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("retry-dl-\(UUID().uuidString)", isDirectory: true)
        let store = AppStore(
            persistence: PortalPersistence(directory: dir),
            secrets: InMemorySecretStore(),
            comfyClient: makeMockClient(),
            autoRecoverJobs: false
        )
        defer { try? FileManager.default.removeItem(at: dir) }

        let conn = ServerConnection(id: "c1", name: "Studio Server", host: "127.0.0.1:8188", useSSL: false, online: true, gpuName: nil, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "Studio", connectionId: "c1", section: .workflows, recentWorkflowId: "wf1", activeConversationId: nil, createdAt: Date())
        let wf = try ComfyWorkflowParser.parse(data: Data(Self.sampleCabinJSON.utf8), workspaceId: "w1", defaultTitle: "Cabin", source: .imported)
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = "w1"
        store.workflows = [wf]
        store.activeWorkspaceId = "w1"

        // Pre-existing saved output #1
        let existingFile = try store.persistence.saveMedia(data: pngData, preferredExtension: "png")
        let work1 = GalleryWork(
            id: "work-1-stable",
            jobId: "job-partial-1",
            label: "Cabin #1",
            kind: .image,
            localFilename: existingFile,
            serverSubfolder: "",
            serverFilename: "Cabin_00001_.png",
            width: 1024,
            height: 1280,
            createdAt: Date(),
            provenance: WorkProvenance(
                workspaceId: "w1",
                workspaceName: "Studio",
                workspaceRemoved: false,
                connectionId: "c1",
                connectionRevision: 1,
                workflowId: wf.id,
                workflowTitle: "Cabin",
                origin: .workflow,
                seed: 7,
                steps: 20,
                cfg: 6.5,
                width: 1024,
                height: 1280
            ),
            frozenWorkflow: wf
        )
        store.galleryWorks = [work1]
        let partialJob = GenerationJob(
            id: "job-partial-1",
            promptId: "pid-99",
            workspaceId: "w1",
            connectionId: "c1",
            connectionRevision: 1,
            workflowId: wf.id,
            workflowTitle: "Cabin",
            origin: .workflow,
            phase: .partial,
            progress: 1.0,
            currentNodeId: nil,
            expectedCount: 2,
            savedWorkIds: [work1.id],
            missingOutputs: [PersistedOutputRef(filename: "Cabin_00002_.png", subfolder: "", type: "output", nodeId: "7", orderIndex: 2)],
            failureDiagnostic: nil,
            errorMessage: "Saved 1 of 2 outputs.",
            frozenWorkflow: wf,
            createdAt: Date()
        )
        store.jobs = [partialJob]
        XCTAssertEqual(partialJob.recovery, .download)
        XCTAssertNil(store.retryGeneration(jobId: partialJob.id))

        await store.retryDownload(jobId: "job-partial-1")

        XCTAssertEqual(promptCalls, 0, "Retry download must NEVER re-submit /prompt")
        XCTAssertEqual(viewCalls, ["Cabin_00002_.png"], "Retry download must ONLY fetch missing output #2")
        XCTAssertEqual(store.jobs.first?.phase, .done)
        XCTAssertNil(store.jobs.first?.missingOutputs)
        XCTAssertEqual(store.galleryWorks.count, 2)
        XCTAssertTrue(store.galleryWorks.contains(where: { $0.id == "work-1-stable" && $0.label == "Cabin #1" }), "Existing work #1 ID and label must remain untouched")
        XCTAssertTrue(store.galleryWorks.contains(where: { $0.serverFilename == "Cabin_00002_.png" && $0.label == "Cabin #2" }), "Recovered output #2 must keep original #2 numbering")
    }

    @MainActor
    func testUnknownRecoveryConclusionDiagnosticsDraftGuardsAndShareConfirmation() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("flow-b4-\(UUID().uuidString)", isDirectory: true)
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        defer { try? FileManager.default.removeItem(at: dir) }

        let wf = try ComfyWorkflowParser.parse(data: Data(Self.sampleCabinJSON.utf8), workspaceId: "w1", defaultTitle: "Cabin", source: .imported)

        // 1. Field-targeted error diagnostics (missing model + OOM)
        let modelDiag = AppStore.diagnoseFailure(errorText: "value_not_in_list: ckpt_name 'missing.safetensors' not in list", workflow: wf)
        XCTAssertEqual(modelDiag.kind, .missingModel)
        XCTAssertEqual(modelDiag.nodeId, "1")
        XCTAssertEqual(modelDiag.fieldName, "ckpt_name")

        let oomDiag = AppStore.diagnoseFailure(errorText: "CUDA out of memory while allocating tensor", workflow: wf)
        XCTAssertEqual(oomDiag.kind, .outOfMemory)
        XCTAssertEqual(oomDiag.nodeId, "4")

        // 2. Share receive: reject remote URL; retain local file even when 0 workspaces exist; confirm explicitly
        store.handleIncomingFileURL(URL(string: "https://evil.example.com/workflow.json")!)
        XCTAssertNil(store.pendingSharedImport, "Remote HTTP/HTTPS URL must be rejected cleanly")

        let tmpJson = dir.appendingPathComponent("SharedCabin.json")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Data(Self.sampleCabinJSON.utf8).write(to: tmpJson)
        store.handleIncomingFileURL(tmpJson)
        XCTAssertEqual(store.pendingSharedImport?.filename, "SharedCabin.json", "Pending share must be preserved when 0 workspaces exist")
        XCTAssertTrue(store.workflows.isEmpty, "Share must NEVER auto-import before explicit confirmation")

        // Add workspace & confirm explicitly
        let conn = ServerConnection(id: "c1", name: "Studio Server", host: "127.0.0.1:8188", useSSL: false, online: true, gpuName: nil, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "Studio", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = "w1"

        if case .failure(let error) = await store.beginReviewPendingSharedWorkflow(targetWorkspaceId: "w1") { XCTFail("\(error)") }
        XCTAssertNil(store.pendingSharedImport)
        XCTAssertTrue(store.workflows.isEmpty, "The form has to be confirmed first")
        let form = WorkflowFormModel(try XCTUnwrap(store.activeWorkflowReview))
        form.load(store)
        XCTAssertEqual(form.name, "SharedCabin")
        XCTAssertTrue(form.save(store))
        XCTAssertEqual(store.workflows.count, 1)
        XCTAssertEqual(store.activeRunSession?.sourceWorkflowId, store.workflows.first?.id)

        // 3. Unknown job without receipt concludes to .failed (never hangs in Checking queue)
        let lostJob = GenerationJob(
            id: "lost-1", promptId: nil, workspaceId: "w1", connectionId: "c1", connectionRevision: 1,
            workflowId: wf.id, workflowTitle: "Cabin", origin: .workflow, phase: .unknown, progress: 0,
            currentNodeId: nil, expectedCount: 1, savedWorkIds: [], errorMessage: nil, frozenWorkflow: wf, createdAt: Date()
        )
        store.jobs = [lostJob]
        await store.recoverJob("lost-1")
        XCTAssertEqual(store.jobs.first?.phase, .failed, "No-receipt unknown job must conclude to .failed, not hang in Checking queue")

        // 4. Snapshot draft submission blocked when source work deleted, connection switched, or connection revision changed
        let srcWork = GalleryWork(
            id: "work-x", jobId: "j-x", label: "Cabin #1", kind: .image, localFilename: "x.png",
            serverSubfolder: "", serverFilename: "x.png", width: 1024, height: 1280, createdAt: Date(),
            provenance: WorkProvenance(workspaceId: "w1", workspaceName: "Studio", workspaceRemoved: false, connectionId: "c1", connectionRevision: 1, workflowId: store.workflows[0].id, workflowTitle: "Cabin", origin: .workflow, seed: 0, steps: 20, cfg: 6.5, width: 1024, height: 1280),
            frozenWorkflow: store.workflows[0]
        )
        store.galleryWorks = [srcWork]
        let draft = RunSessionDraft(id: "d1", workspaceId: "w1", sourceWorkflowId: store.workflows[0].id, sourceWorkId: "work-x", sourceConnectionId: "c1", sourceConnectionRevision: 1, document: store.workflows[0])
        XCTAssertTrue(store.isSnapshotSessionSourceValid(draft))

        // 4a. Connection revision change invalidates draft
        store.connections[0].revision = 2
        XCTAssertFalse(store.isSnapshotSessionSourceValid(draft), "Draft source must become invalid when server connection revision changes")
        XCTAssertNil(store.submitGeneration(session: draft), "Must block silent submission when snapshot source changed")
        store.connections[0].revision = 1
        XCTAssertTrue(store.isSnapshotSessionSourceValid(draft))

        // 4b. Connection identity switch invalidates draft
        let conn2 = ServerConnection(id: "c2", name: "Other", host: "127.0.0.1:9999", useSSL: false, online: true, gpuName: nil, hasToken: false, revision: 1)
        store.connections.append(conn2)
        store.workspaces[0].connectionId = "c2"
        XCTAssertFalse(store.isSnapshotSessionSourceValid(draft), "Draft source must become invalid when workspace switches to another connection")
        store.workspaces[0].connectionId = "c1"
        XCTAssertTrue(store.isSnapshotSessionSourceValid(draft))

        // 4c. Deleting original source work invalidates draft
        store.galleryWorks.removeAll()
        XCTAssertFalse(store.isSnapshotSessionSourceValid(draft), "Draft source must become invalid when original work is deleted")
        XCTAssertNil(store.submitGeneration(session: draft))
    }

    @MainActor
    func testPartialRetryWithoutMissingCluesNeverFalselyMarksDone() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("partial-noclues-\(UUID().uuidString)", isDirectory: true)
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), comfyClient: makeMockClient(), autoRecoverJobs: false)
        defer { try? FileManager.default.removeItem(at: dir) }

        let conn = ServerConnection(id: "c1", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, gpuName: nil, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "Studio", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        let wf = try ComfyWorkflowParser.parse(data: Data(Self.sampleCabinJSON.utf8), workspaceId: "w1", defaultTitle: "Cabin", source: .imported)
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = "w1"
        store.workflows = [wf]

        // Partial job with NO missingOutputs recorded -> MUST NOT query legacy dual-read path or falsely mark .done!
        var historyQueried = false
        ReviewMockURLProtocol.handler = { req in
            if req.url!.path.contains("/history") { historyQueried = true }
            return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
        }
        let job = GenerationJob(
            id: "j-empty-missing", promptId: "pid-old", workspaceId: "w1", connectionId: "c1", connectionRevision: 1,
            workflowId: wf.id, workflowTitle: "Cabin", origin: .workflow, phase: .partial, progress: 1.0,
            currentNodeId: nil, expectedCount: 2, savedWorkIds: ["w1"], missingOutputs: nil,
            failureDiagnostic: nil, errorMessage: "Saved 1 of 2 outputs.", frozenWorkflow: wf, createdAt: Date()
        )
        XCTAssertNil(job.recovery)
        var unknownReceipt = job
        unknownReceipt.phase = .failed
        unknownReceipt.errorMessage = GenerationJob.serverUnreachableMessage
        XCTAssertEqual(unknownReceipt.recovery, .checkStatus)
        store.jobs = [unknownReceipt]
        XCTAssertNil(store.retryGeneration(jobId: unknownReceipt.id))
        XCTAssertEqual(store.jobs.count, 1)
        unknownReceipt.errorMessage = "Run failed"
        XCTAssertEqual(unknownReceipt.recovery, .rerun)
        store.jobs = [job]

        await store.retryDownload(jobId: "j-empty-missing")

        XCTAssertFalse(historyQueried, "Must NOT use legacy dual-read /history fallback")
        XCTAssertEqual(store.jobs.first?.phase, .partial, "Must NEVER falsely mark .done when missing output clues are unavailable")
    }

    func testFixedZeroSeedPreservedAndTwoSamplersStayIndependent() throws {
        let dualSamplerJSON = #"""
        {
          "5": {"class_type": "KSampler", "_meta": {"title": "Base Sampler"}, "inputs": {"seed": 0, "steps": 20, "cfg": 6.5}},
          "9": {"class_type": "KSampler", "_meta": {"title": "Refiner Sampler"}, "inputs": {"seed": 42, "steps": 10, "cfg": 5.0}}
        }
        """#
        var wf = try ComfyWorkflowParser.parse(data: Data(dualSamplerJSON.utf8), workspaceId: "w1", defaultTitle: "Dual", source: .imported)
        // Base Sampler = Fixed 0 (NOT in randomizeSeedNodeIDs); Refiner Sampler = Random (IN randomizeSeedNodeIDs)
        wf.randomizeSeedNodeIDs = ["9"]

        let (prompt, resolved) = ComfyWorkflowParser.buildExecutablePrompt(from: wf, randomizeSeeds: true)
        let baseInputs = (prompt["5"] as? [String: Any])?["inputs"] as? [String: Any]
        let refinerInputs = (prompt["9"] as? [String: Any])?["inputs"] as? [String: Any]

        XCTAssertEqual(baseInputs?["seed"] as? Int, 0, "Fixed seed 0 must be preserved exactly and never randomized")
        XCTAssertEqual(resolved.nodes["5"]?.inputs["seed"]?.intValue, 0)
        let refSeed = refinerInputs?["seed"] as? Int ?? 0
        XCTAssertGreaterThan(refSeed, 0, "Random sampler must receive a fresh positive seed")
        XCTAssertEqual(resolved.nodes["9"]?.inputs["seed"]?.intValue, refSeed)
    }

    @MainActor
    func testChapterMenuTargetsHeadingsInTheSelectedBundledLanguage() throws {
        for topic in ["Local", "Remote", "RunPod", "Privacy policy", "Terms of service"] {
            for lang in ["en", "zh"] {
                let article = try XCTUnwrap(PortalDocsStore.article(topic: topic, lang: lang))
                XCTAssertEqual(article.entry.path.hasPrefix("zh/"), lang == "zh")
                let anchors = Set(article.blocks.map(\.anchor))
                XCTAssertEqual(anchors.count, article.blocks.count)
                XCTAssertFalse(article.chapters.isEmpty)
                for chapter in article.chapters {
                    let target = article.blocks.first { $0.anchor == chapter.id }
                    guard case .h2(_, let text) = target else {
                        return XCTFail("Unreachable chapter in \(article.entry.path)")
                    }
                    XCTAssertEqual(text, chapter.title)
                }
            }
        }
    }

    func testBundledDocsContainRealPrivacyTermsAndConnectionGuides() {
        for topic in ["Local", "Remote", "RunPod", "Privacy policy", "Terms of service"] {
            for lang in ["en", "zh"] {
                let entry = PortalDocsStore.entry(topic: topic, lang: lang)
                XCTAssertNotNil(entry, "Bundled doc \(lang)/\(topic) must exist")
                XCTAssertGreaterThan(entry?.markdown.count ?? 0, 800, "Bundled doc \(lang)/\(topic) must contain authentic full docs/ text, not a 1-sentence summary")
                let blocks = PortalMarkdown.parseBlocks(markdown: entry?.markdown ?? "", skipLeadingH1: false)
                XCTAssertFalse(blocks.isEmpty)
                for b in blocks {
                    let text: String
                    switch b {
                    case .h1(_, let s), .h2(_, let s), .h3(_, let s), .h4(_, let s), .quote(_, let s), .bullet(_, _, let s), .paragraph(_, let s): text = s
                    case .callout(_, _, let s), .numbered(_, _, _, let s): text = s
                    case .table, .code, .divider: continue
                    }
                    XCTAssertFalse(text.hasPrefix(":::"), "Raw VitePress ::: marker leaked into \(lang)/\(topic)")
                    XCTAssertFalse(text.hasPrefix("> "), "Raw > blockquote marker leaked into \(lang)/\(topic)")
                }
            }
        }
        // Verify external markdown links remain genuinely clickable in rendered AttributedString
        let localEn = PortalDocsStore.entry(topic: "Local", lang: "en")!.markdown
        let blocks = PortalMarkdown.parseBlocks(markdown: localEn)
        let hasClickableLink = blocks.contains { block in
            let text: String
            switch block {
            case .paragraph(_, let s), .bullet(_, _, let s), .numbered(_, _, _, let s), .quote(_, let s), .callout(_, _, let s): text = s
            default: return false
            }
            let attr = PortalMarkdown.renderedInline(text)
            return attr.runs.contains { $0.link?.scheme == "https" }
        }
        XCTAssertTrue(hasClickableLink, "Connection guide must contain genuine clickable https:// links")
    }

    func testWorkflowParserPreservesOriginalInputKeyOrderAndUpstreamLinks() throws {
        let orderedJSON = #"""
        {
          "1": {"class_type": "CheckpointLoaderSimple", "_meta": {"title": "Checkpoint"}, "inputs": {"ckpt_name": "flux.safetensors"}},
          "2": {"class_type": "CLIPTextEncode", "_meta": {"title": "Positive Prompt"}, "inputs": {"text": "cabin in snow", "clip": ["1", 1]}},
          "5": {
            "class_type": "KSampler",
            "_meta": {"title": "KSampler"},
            "inputs": {
              "model": ["1", 0],
              "positive": ["2", 0],
              "seed": 7,
              "steps": 20,
              "cfg": 7.0,
              "sampler_name": "euler_ancestral",
              "scheduler": "normal",
              "denoise": 1.0
            }
          }
        }
        """#
        let wf = try ComfyWorkflowParser.parse(data: Data(orderedJSON.utf8), workspaceId: "w1", defaultTitle: "Ordered", source: .imported)
        let sampler = try XCTUnwrap(wf.nodes["5"])
        XCTAssertEqual(sampler.editableInputKeys, ["seed", "steps", "cfg", "sampler_name", "scheduler", "denoise"])
        XCTAssertEqual(sampler.linkedUpstreamInputs.map(\.sourceNodeId), ["1", "2"])
        XCTAssertEqual(sampler.linkedUpstreamInputs.map(\.inputKey), ["model", "positive"])

        // Round-trip through JSONEncoder/Decoder keeps inputOrder intact
        let data = try JSONEncoder().encode(sampler)
        let decoded = try JSONDecoder().decode(WorkflowNode.self, from: data)
        XCTAssertEqual(decoded.editableInputKeys, ["seed", "steps", "cfg", "sampler_name", "scheduler", "denoise"])
    }

    @MainActor
    func testApplyNodeEditsAtomicDiffMergeAndExternalConflictAndDiscardSafety() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("node-apply-\(UUID().uuidString)", isDirectory: true)
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), comfyClient: makeMockClient(), autoRecoverJobs: false)
        defer { try? FileManager.default.removeItem(at: dir) }

        let conn = ServerConnection(id: "c1", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, gpuName: nil, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "Studio", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        let wfJSON = #"""
        {
          "5": {"class_type": "KSampler", "_meta": {"title": "KSampler"}, "inputs": {"seed": 7, "steps": 20, "cfg": 7.0, "sampler_name": "euler_ancestral", "scheduler": "normal", "denoise": 1.0}}
        }
        """#
        let wf = try ComfyWorkflowParser.parse(data: Data(wfJSON.utf8), workspaceId: "w1", defaultTitle: "Cabin", source: .imported)
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = "w1"
        store.workflows = [wf]

        let initial = try XCTUnwrap(store.workflows[0].nodes["5"]?.inputs)

        // 1. Concurrent edit to a DIFFERENT field (`cfg` = 8.5) while user edits `steps` -> 28 and `sampler_name` -> "dpmpp_2m"
        store.updateNodeInput(workflowId: wf.id, nodeId: "5", inputKey: "cfg", value: .double(8.5))
        var draft = initial
        draft["steps"] = .int(28)
        draft["sampler_name"] = .string("dpmpp_2m")

        let res1 = store.applyNodeEdits(
            workflowId: wf.id,
            isSnapshotDraft: false,
            nodeId: "5",
            initialValues: initial,
            draftValues: draft,
            initialRandomSeed: false,
            draftRandomSeed: false
        )
        XCTAssertEqual(res1, .applied(changedKeys: ["sampler_name", "steps"]))
        XCTAssertEqual(store.workflows[0].nodes["5"]?.inputs["steps"]?.intValue, 28)
        XCTAssertEqual(store.workflows[0].nodes["5"]?.inputs["sampler_name"]?.stringValue, "dpmpp_2m")
        // External edit to `cfg` MUST be preserved (never overwritten by stale draft!)
        XCTAssertEqual(store.workflows[0].nodes["5"]?.inputs["cfg"]?.doubleValue, 8.5)

        // 2. Concurrent edit to the SAME field (`steps` externally set to 35 while stale draft edits `steps` to 24) -> .conflict!
        let snap2 = try XCTUnwrap(store.workflows[0].nodes["5"]?.inputs)
        store.updateNodeInput(workflowId: wf.id, nodeId: "5", inputKey: "steps", value: .int(35))
        var conflictingDraft = snap2
        conflictingDraft["steps"] = .int(24)

        let res2 = store.applyNodeEdits(
            workflowId: wf.id,
            isSnapshotDraft: false,
            nodeId: "5",
            initialValues: snap2,
            draftValues: conflictingDraft,
            initialRandomSeed: false,
            draftRandomSeed: false
        )
        if case .conflict = res2 {
            // Expected! Live value must remain 35, not clobbered with 24.
            XCTAssertEqual(store.workflows[0].nodes["5"]?.inputs["steps"]?.intValue, 35)
        } else {
            XCTFail("Expected .conflict when same field changed externally, got \(res2)")
        }

        // 3. Snapshot draft respects source validity & never mutates original workflow
        let srcWork = GalleryWork(
            id: "w-src", jobId: "j-src", label: "Cabin #1", kind: .image, localFilename: "x.png",
            serverSubfolder: "", serverFilename: "x.png", width: 1024, height: 1280, createdAt: Date(),
            provenance: WorkProvenance(workspaceId: "w1", workspaceName: "Studio", workspaceRemoved: false, connectionId: "c1", connectionRevision: 1, workflowId: wf.id, workflowTitle: "Cabin", origin: .workflow, seed: 7, steps: 20, cfg: 7.0, width: 1024, height: 1280),
            frozenWorkflow: wf
        )
        store.galleryWorks = [srcWork]
        let snapDoc = WorkflowDocument(
            id: "snap-1", workspaceId: wf.workspaceId, title: wf.title, source: wf.source,
            nodes: wf.nodes, pinnedNodeIDs: wf.pinnedNodeIDs, bypassedNodeIDs: wf.bypassedNodeIDs,
            randomizeSeedNodeIDs: wf.randomizeSeedNodeIDs, isFavorite: wf.isFavorite, pinOrder: wf.pinOrder,
            isHidden: wf.isHidden, coverWorkId: wf.coverWorkId, savedAt: wf.savedAt
        )
        let session = RunSessionDraft(id: "sess-1", workspaceId: "w1", sourceWorkflowId: wf.id, sourceWorkId: "w-src", sourceConnectionId: "c1", sourceConnectionRevision: 1, document: snapDoc)
        store.activeRunSession = session
        let snapInit = try XCTUnwrap(snapDoc.nodes["5"]?.inputs)
        var snapDraft = snapInit
        snapDraft["seed"] = .int(0)
        let res3 = store.applyNodeEdits(
            workflowId: snapDoc.id,
            isSnapshotDraft: true,
            nodeId: "5",
            initialValues: snapInit,
            draftValues: snapDraft,
            initialRandomSeed: false,
            draftRandomSeed: false
        )
        XCTAssertEqual(res3, .applied(changedKeys: ["seed"]))
        XCTAssertEqual(store.activeRunSession?.document.nodes["5"]?.inputs["seed"]?.intValue, 0)
        XCTAssertEqual(store.workflows[0].nodes["5"]?.inputs["seed"]?.intValue, 7, "Original workflow must never be mutated by snapshot draft Apply")
    }

    // MARK: - Build 8: Import Preview, Unified History, Cross-Workspace Copy Review & Cover Management

    func testBuild8ImportParserRejectsEmptyBadAndNonAPIJSON() throws {
        XCTAssertThrowsError(try ComfyWorkflowParser.parse(data: Data(), workspaceId: "w1", defaultTitle: "Empty")) { err in
            XCTAssertEqual(err as? WorkflowParseError, .emptyInput)
        }
        XCTAssertThrowsError(try ComfyWorkflowParser.parse(data: Data("{ broken".utf8), workspaceId: "w1", defaultTitle: "Bad")) { err in
            XCTAssertEqual(err as? WorkflowParseError, .invalidJSON)
        }
        XCTAssertThrowsError(try ComfyWorkflowParser.parse(data: Data("{\"notes\":\"hello\"}".utf8), workspaceId: "w1", defaultTitle: "Notes")) { err in
            XCTAssertEqual(err as? WorkflowParseError, .emptyGraph)
        }
        let uiExport = Data("{\"nodes\":[{\"id\":1}],\"links\":[]}".utf8)
        XCTAssertThrowsError(try ComfyWorkflowParser.parse(data: uiExport, workspaceId: "w1", defaultTitle: "UI")) { err in
            if case .unsupportedFormat = err as? WorkflowParseError { } else {
                XCTFail("Expected .unsupportedFormat, got \(err)")
            }
        }
    }

    @MainActor
    func testBuild8WorkflowNameCollisionTargetValidationAndCoverAddChangeClear() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("b8-cover-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)

        let conn = ServerConnection(id: "c1", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "Studio", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = "w1"

        let sampleJSON = Data(#"{"1":{"class_type":"CheckpointLoaderSimple","_meta":{"title":"Load Checkpoint"},"inputs":{"ckpt_name":"demo.safetensors"}},"5":{"class_type":"KSampler","_meta":{"title":"KSampler"},"inputs":{"seed":7,"steps":20,"cfg":7.0,"model":["1",0]}}}"#.utf8)
        let parsed = try ComfyWorkflowParser.parse(data: sampleJSON, workspaceId: "w1", defaultTitle: "Cabin")

        let snap = store.captureTargetSnapshot(workspaceId: "w1")
        let addRes = store.commitReviewedWorkflow(
            document: parsed,
            name: "Cabin",
            targetWorkspaceId: "w1",
            targetSnapshot: snap,
            coverImageFilename: nil,
            coverWorkId: nil,
            clearCover: false,
            openInRunEdit: false,
            isCrossWorkspace: false
        )
        let added = try addRes.get()
        XCTAssertEqual(store.workflows.count, 1)
        XCTAssertEqual(added.title, "Cabin")

        // Duplicate name rejected (case-insensitive + trimmed)
        XCTAssertNotNil(store.workflowNameValidationError("  cabin  ", inWorkspaceId: "w1"))
        XCTAssertEqual(store.nextAvailableWorkflowName(base: "Cabin", inWorkspaceId: "w1"), "Cabin copy")

        // Target connection revision change blocks stale import snapshot
        store.connections[0].revision = 2
        let staleRes = store.commitReviewedWorkflow(
            document: parsed,
            name: "Cabin copy",
            targetWorkspaceId: "w1",
            targetSnapshot: snap,
            coverImageFilename: nil,
            coverWorkId: nil,
            clearCover: false,
            openInRunEdit: false,
            isCrossWorkspace: false
        )
        if case .failure(.targetChanged) = staleRes { } else {
            XCTFail("Expected .targetChanged when connection revision changed, got \(staleRes)")
        }
        XCTAssertEqual(store.workflows.count, 1)

        // Edit workflow: Add custom cover -> Clear cover -> Stale stamp rejected
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 16, height: 16))
        let imgData = renderer.pngData { ctx in
            UIColor.systemBlue.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 16, height: 16))
        }
        let cancelledCover = try await store.saveCustomCoverImageData(imgData)
        store.releaseUnusedMedia([cancelledCover])

        // Each awaited write drains earlier deletions on the serial media queue.
        let customCover = try await store.saveCustomCoverImageData(imgData)
        XCTAssertFalse(FileManager.default.fileExists(atPath: store.persistence.mediaURL(for: cancelledCover).path))
        let stamp1 = store.workflowStamp(for: store.workflows[0])
        let edit1 = try store.commitWorkflowEdits(
            workflowId: added.id,
            expectedStamp: stamp1,
            name: "Cabin Renamed",
            coverImageFilename: customCover,
            coverWorkId: nil,
            clearCover: false
        ).get()
        XCTAssertEqual(edit1.title, "Cabin Renamed")
        XCTAssertEqual(store.latestCoverURL(for: edit1)?.lastPathComponent, customCover)
        store.releaseUnusedMedia([customCover])
        let nextCover = try await store.saveCustomCoverImageData(imgData)
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.persistence.mediaURL(for: customCover).path))
        store.persistence.deleteMedia(filename: nextCover)

        // Stale stamp rejected
        let staleEdit = store.commitWorkflowEdits(
            workflowId: added.id,
            expectedStamp: stamp1,
            name: "Stale Name",
            coverImageFilename: nil,
            coverWorkId: nil,
            clearCover: false
        )
        if case .failure(.recordChanged) = staleEdit { } else {
            XCTFail("Expected .recordChanged for stale edit stamp")
        }

        // Clear cover suppresses cover URL cleanly
        let stamp2 = store.workflowStamp(for: store.workflows[0])
        let edit2 = try store.commitWorkflowEdits(
            workflowId: added.id,
            expectedStamp: stamp2,
            name: "Cabin Renamed",
            coverImageFilename: nil,
            coverWorkId: nil,
            clearCover: true
        ).get()
        XCTAssertTrue(edit2.noCover)
        XCTAssertNil(store.latestCoverURL(for: edit2))
    }

    @MainActor
    func testHistoryCoversEveryServerAndACopyOfAResultIsReviewedFirst() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("b8-hist-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)

        let c1 = ServerConnection(id: "c1", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        let c2 = ServerConnection(id: "c2", name: "Film Lab", host: "127.0.0.1:8189", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws1 = Workspace(id: "w1", name: "Studio", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        let ws2 = Workspace(id: "w2", name: "Film Lab", connectionId: "c2", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [c1, c2]
        store.workspaces = [ws1, ws2]
        store.activeWorkspaceId = "w1"

        let jsonA = Data(#"{"1":{"class_type":"CheckpointLoaderSimple","_meta":{"title":"Load Checkpoint"},"inputs":{"ckpt_name":"a.safetensors"}},"5":{"class_type":"KSampler","_meta":{"title":"KSampler"},"inputs":{"seed":11,"steps":20,"cfg":7.0,"model":["1",0]}}}"#.utf8)
        let wfStudio = try ComfyWorkflowParser.parse(data: jsonA, workspaceId: "w1", defaultTitle: "Cabin")
        let wfFilm = try ComfyWorkflowParser.parse(data: jsonA, workspaceId: "w2", defaultTitle: "Grain Study")
        store.workflows = [wfStudio, wfFilm]

        let filmWork = GalleryWork(
            id: "work-film-1", jobId: "j-film-1", label: "Grain Study #1", kind: .image, localFilename: "grain.png",
            serverSubfolder: "", serverFilename: "grain.png", width: 1024, height: 1280, createdAt: Date(),
            provenance: WorkProvenance(workspaceId: "w2", workspaceName: "Film Lab", workspaceRemoved: false, connectionId: "c2", connectionRevision: 1, workflowId: wfFilm.id, workflowTitle: "Grain Study", origin: .workflow, seed: 11, steps: 20, cfg: 7.0, width: 1024, height: 1280),
            frozenWorkflow: wfFilm
        )
        store.galleryWorks = [filmWork]

        // 1. Unified history excludes already-present Studio items for Studio picker, shows Film Lab item
        let forStudioPicker = store.unifiedWorkflowHistory(excludingWorkspaceId: "w1")
        XCTAssertEqual(forStudioPicker.map(\.workflow.title), ["Grain Study"])

        // Settings unified history shows ALL items across workspaces
        let allHistory = store.unifiedWorkflowHistory(excludingWorkspaceId: nil)
        XCTAssertEqual(allHistory.count, 2)

        // 2. One that is in use on another server arrives as a copy. The other server keeps its own.
        let picked = try XCTUnwrap(forStudioPicker.first)
        let restored = try XCTUnwrap(store.restoreWorkflowFromHistory(picked.id))
        XCTAssertEqual(restored.workspaceId, "w1")
        XCTAssertEqual(restored.title, "Grain Study")
        XCTAssertNotEqual(restored.id, wfFilm.id)
        XCTAssertEqual(store.workflows(in: "w2").map(\.id), [wfFilm.id])

        // 3. Cross-workspace Copy to Studio: presenting review does NOT write any workflow or trigger any job!
        let beforeCount = store.workflows(in: "w1").count
        let req = try XCTUnwrap(store.makeCopyWorkReviewRequest(work: filmWork, crossWorkspace: true, targetWorkspaceId: "w1"))
        XCTAssertEqual(store.workflows(in: "w1").count, beforeCount, "Presenting copy review must NOT write workflow")
        XCTAssertTrue(store.jobs.isEmpty, "Presenting copy review must NOT trigger generation")

        // Explicit commit creates independent copy in Studio, opens Run in Edit mode, keeps Film Lab work intact, ZERO jobs!
        let copied = try store.commitReviewedWorkflow(
            document: req.document,
            name: "Grain Study copy",
            targetWorkspaceId: "w1",
            targetSnapshot: req.targetSnapshot,
            coverImageFilename: nil,
            coverWorkId: filmWork.id,
            clearCover: false,
            openInRunEdit: true,
            isCrossWorkspace: true,
            sourceWorkId: filmWork.id
        ).get()
        XCTAssertEqual(copied.workspaceId, "w1")
        XCTAssertEqual(copied.title, "Grain Study copy")
        XCTAssertEqual(store.activeRunSession?.sourceWorkflowId, copied.id)
        XCTAssertTrue(store.jobs.isEmpty, "Cross-workspace Copy & edit must NEVER auto-run")
        XCTAssertEqual(store.galleryWorks.first(where: { $0.id == filmWork.id })?.provenance.workspaceId, "w2")

        // 4. Delete from history removes linked workflow binding & history item while keeping Gallery works!
        let filmEntry = try XCTUnwrap(store.unifiedWorkflowHistory(excludingWorkspaceId: nil).first(where: { $0.id == wfFilm.effectiveHistoryKey }))
        XCTAssertTrue(store.deleteWorkflowFromHistory(filmEntry.id))
        XCTAssertFalse(store.workflows.contains(where: { $0.id == wfFilm.id }))
        XCTAssertFalse(store.unifiedWorkflowHistory(excludingWorkspaceId: nil).contains(where: { $0.id == filmEntry.id }))
        XCTAssertTrue(store.galleryWorks.contains(where: { $0.id == filmWork.id }), "Generated results in Gallery must be kept")
    }

    // MARK: - Build 9: Markdown Table & All Bundled Docs Raw-Token Audit

    func testBuild9AllBundledDocsParseTablesAndLeaveZeroRawMarkdownSyntax() throws {
        let topics = ["Local", "Remote", "RunPod", "Privacy policy", "Terms of service"]
        for lang in ["en", "zh"] {
            for topic in topics {
                let entry = try XCTUnwrap(PortalDocsStore.entry(topic: topic, lang: lang), "Missing doc \(lang)/\(topic)")
                let blocks = PortalMarkdown.parseBlocks(markdown: entry.markdown)
                XCTAssertFalse(blocks.isEmpty, "Doc \(lang)/\(topic) should parse into blocks")

                if lang == "en" && ["Local", "Remote", "RunPod"].contains(topic) {
                    let tables = blocks.compactMap { b -> ([String], [[String]])? in
                        if case .table(_, let h, let r, _) = b { return (h, r) }
                        return nil
                    }
                    XCTAssertEqual(tables.count, 1, "EN \(topic) guide should parse exactly 1 Markdown table")
                    XCTAssertEqual(tables.first?.0, ["Field", "Value"])
                    XCTAssertEqual(tables.first?.1.count, 3)
                }

                // Verify NO paragraph/bullet/heading leaks raw table pipes, separator dashes, callout fences, or heading hashes
                for block in blocks {
                    let texts: [String]
                    switch block {
                    case .h1(_, let s), .h2(_, let s), .h3(_, let s), .h4(_, let s),
                         .quote(_, let s), .bullet(_, _, let s), .numbered(_, _, _, let s), .paragraph(_, let s):
                        texts = [s]
                    case .callout(_, let t, let b):
                        texts = [t, b]
                    case .table(_, let headers, let rows, _):
                        texts = headers + rows.flatMap { $0 }
                    case .code, .divider:
                        texts = []
                    }
                    for raw in texts {
                        XCTAssertFalse(raw.contains("| :---"), "Raw Markdown table separator leaked in \(lang)/\(topic): \(raw)")
                        XCTAssertFalse(raw.contains("| Field |"), "Raw Markdown table header leaked in \(lang)/\(topic): \(raw)")
                        XCTAssertFalse(raw.contains(":::"), "Raw callout fence leaked in \(lang)/\(topic): \(raw)")
                        XCTAssertFalse(raw.hasPrefix("# "), "Raw heading hash leaked in \(lang)/\(topic): \(raw)")
                        let rendered = String(PortalMarkdown.renderedInline(raw).characters)
                        if !raw.contains("`****") {
                            XCTAssertFalse(rendered.contains("**"), "Raw bold markers leaked in \(lang)/\(topic): \(rendered)")
                        }
                        XCTAssertFalse(rendered.contains("`"), "Raw inline backticks leaked in \(lang)/\(topic): \(rendered)")
                    }
                }
            }
        }
    }

    func testBuild11SharedUploadMediaSupportsImageVideoAndAudio() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [ReviewMockURLProtocol.self]
        let session = URLSession(configuration: config)
        let client = ComfyAPIClient(session: session)
        let conn = ServerConnection(id: "c-up", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)

        var seenContentTypes: [String] = []
        ReviewMockURLProtocol.handler = { req in
            XCTAssertEqual(req.url?.path, "/upload/image")
            XCTAssertEqual(req.httpMethod, "POST")
            let bodyData = req.httpBody ?? {
                guard let stream = req.httpBodyStream else { return Data() }
                stream.open()
                defer { stream.close() }
                var out = Data()
                var buf = [UInt8](repeating: 0, count: 4096)
                while stream.hasBytesAvailable {
                    let n = stream.read(&buf, maxLength: buf.count)
                    if n <= 0 { break }
                    out.append(buf, count: n)
                }
                return out
            }()
            let bodyStr = String(decoding: bodyData, as: UTF8.self)
            seenContentTypes.append(bodyStr)
            let name = bodyStr.contains("clip.mp4") ? "clip.mp4" : (bodyStr.contains("voice.wav") ? "voice.wav" : "ref.png")
            let resp = HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
            return (resp, Data("{\"name\":\"\(name)\",\"subfolder\":\"\",\"type\":\"input\"}".utf8))
        }
        defer { ReviewMockURLProtocol.handler = nil }

        let imgName = try await client.uploadMedia(connection: conn, token: nil, data: Data([1, 2, 3]), filename: "ref.png", mimeType: "image/png")
        let vidName = try await client.uploadMedia(connection: conn, token: nil, data: Data([4, 5, 6]), filename: "clip.mp4", mimeType: "video/mp4")
        let audName = try await client.uploadMedia(connection: conn, token: nil, data: Data([7, 8, 9]), filename: "voice.wav", mimeType: "audio/wav")

        XCTAssertEqual(imgName, "ref.png")
        XCTAssertEqual(vidName, "clip.mp4")
        XCTAssertEqual(audName, "voice.wav")
        XCTAssertTrue(seenContentTypes.contains { $0.contains("Content-Type: video/mp4") })
        XCTAssertTrue(seenContentTypes.contains { $0.contains("Content-Type: audio/wav") })
    }


    @MainActor
    func testBuild12CopyReviewAndParametersDeriveSummaryFromFrozenNodesNotStaleProvenance() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-b12-summary-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let c1 = ServerConnection(id: "c1", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws1 = Workspace(id: "w1", name: "Studio", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        let ws2 = Workspace(id: "w2", name: "Film Lab", connectionId: "c2", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [c1]
        store.workspaces = [ws1, ws2]
        store.activeWorkspaceId = "w1"

        let json = """
        {
          "4": {"class_type": "EmptyLatentImage", "inputs": {"width": 1024, "height": 1280, "batch_size": 1}},
          "5": {"class_type": "KSampler", "inputs": {"seed": 7, "steps": 24, "cfg": 6.5, "sampler_name": "euler", "scheduler": "normal", "denoise": 1.0}}
        }
        """.data(using: .utf8)!
        let frozen = try ComfyWorkflowParser.parse(data: json, workspaceId: "w2", defaultTitle: "Grain Study")
        // Deliberately inject stale provenance (seed=42, steps=99, cfg=9.9) while frozen node #5 has seed=7, steps=24, cfg=6.5
        let work = GalleryWork(
            id: "work-grain-1",
            jobId: "j-grain-1",
            label: "Grain Study #1",
            kind: .image,
            localFilename: "grain.png",
            createdAt: Date(),
            provenance: WorkProvenance(
                workspaceId: "w2",
                workspaceName: "Film Lab",
                workspaceRemoved: false,
                connectionId: "c2",
                connectionRevision: 1,
                workflowId: frozen.id,
                workflowTitle: "Grain Study",
                origin: .workflow,
                seed: 42,
                steps: 99,
                cfg: 9.9,
                width: 512,
                height: 512
            ),
            frozenWorkflow: frozen
        )
        store.galleryWorks = [work]

        // 1. resolvedSummary must derive from frozen nodes (7 / 24 / 6.5 / 1024x1280), NOT stale provenance!
        XCTAssertEqual(work.resolvedSummary.seed, 7)
        XCTAssertEqual(work.resolvedSummary.steps, 24)
        XCTAssertEqual(work.resolvedSummary.cfg, 6.5)
        XCTAssertEqual(work.resolvedSummary.width, 1024)
        XCTAssertEqual(work.resolvedSummary.height, 1280)

        // 2. The label must show Seed 7 (matching Run editor), never stale Seed 42!
        let review = store.makeCopyWorkReviewRequest(work: work, crossWorkspace: true, targetWorkspaceId: "w1")
        if case .copyFromWork(_, _, _, let sourceLabel) = review?.mode {
            XCTAssertTrue(sourceLabel.contains("Seed 7"))
            XCTAssertFalse(sourceLabel.contains("Seed 42"))
        } else {
            XCTFail("Expected copyFromWork review request")
        }
    }

    // MARK: - Card 233 / Card 234 Native UIKit Transition Spec


    @MainActor
    func testBuild13SlowServerRetryDiagnosticsAndActiveJobProtection() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-b13-net-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let client = makeMockClient()
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), comfyClient: client, autoRecoverJobs: false)
        let conn = ServerConnection(id: "c1", name: "LAN Box", host: "192.168.1.101:8188", useSSL: false, schemeExplicit: false, online: false, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "LAN Box", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = "w1"

        // 1. Transient first-attempt timeout recovers on retry -> online == true
        var statsAttempts = 0
        ReviewMockURLProtocol.handler = { req in
            if req.url!.path.hasSuffix("/system_stats") {
                statsAttempts += 1
                if statsAttempts == 1 {
                    throw NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut)
                }
                let resp = HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(#"{"devices":[{"name":"RTX 4090"}]}"#.utf8))
            }
            if req.url!.path.hasSuffix("/api/cpe/workflow/list") {
                return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
        }
        defer { ReviewMockURLProtocol.handler = nil }

        let suiteName = "portal-b13-net-\(UUID().uuidString)"
        let defs = UserDefaults(suiteName: suiteName)!
        defer { defs.removePersistentDomain(forName: suiteName) }
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [ReviewMockURLProtocol.self]
        let mockResolver = ServerSchemeResolver(defaults: defs, session: URLSession(configuration: cfg))

        await store.refreshConnectionWithDiagnostics(
            for: "w1",
            triggerServerSync: false,
            schemeResolver: mockResolver,
            retryBackoffNanoseconds: [10_000_000]
        )
        XCTAssertGreaterThanOrEqual(statsAttempts, 2, "Slow server that times out once and succeeds on retry must be marked online")
        XCTAssertEqual(store.connections[0].online, true)
        XCTAssertEqual(store.connections[0].gpuName, "RTX 4090")
        XCTAssertNil(store.connections[0].lastFailureReason)

        // 2. While a generation job is active, a /system_stats timeout must NOT drop workspace to Offline
        let wf = try ComfyWorkflowParser.parse(data: Data(Self.sampleCabinJSON.utf8), workspaceId: "w1", defaultTitle: "Cabin")
        let runningJob = GenerationJob(
            id: "j-run-1", promptId: "p-1", workspaceId: "w1", connectionId: "c1", connectionRevision: 1,
            workflowId: wf.id, workflowTitle: "Cabin", origin: .workflow, phase: .generating, progress: 0.4,
            currentNodeId: "5", expectedCount: 1, savedWorkIds: [], errorMessage: nil, frozenWorkflow: wf, createdAt: Date()
        )
        store.jobs = [runningJob]
        ReviewMockURLProtocol.handler = { _ in
            throw NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut)
        }
        await store.refreshConnectionWithDiagnostics(
            for: "w1",
            triggerServerSync: false,
            schemeResolver: mockResolver,
            retryBackoffNanoseconds: [10_000_000]
        )
        XCTAssertEqual(store.connections[0].online, true, "Timeout during active generation must keep workspace online")

        // 3. Local Network denied (EPERM on private IP) classifies distinctly with Settings guidance
        store.jobs = []
        let permErr = NSError(domain: NSPOSIXErrorDomain, code: Int(EPERM), userInfo: [NSLocalizedDescriptionKey: "Operation not permitted"])
        let classifiedPerm = ComfyAPIError.classifyNetworkError(permErr, host: "192.168.1.101:8188")
        XCTAssertEqual(classifiedPerm.failureReason, .localNetworkDenied)
        XCTAssertTrue(classifiedPerm.localizedDescription.contains("Local Network"))

        let refusedErr = NSError(domain: NSPOSIXErrorDomain, code: Int(ECONNREFUSED), userInfo: [NSLocalizedDescriptionKey: "Connection refused"])
        let classifiedRefused = ComfyAPIError.classifyNetworkError(refusedErr, host: "192.168.1.101:8188")
        XCTAssertEqual(classifiedRefused.failureReason, .connectionRefused)
    }

    @MainActor
    func testBuild13AutoSchemeProbeAndHttpsPinning() async throws {
        // 1. Parse host input & private IP detection
        let autoLan = try XCTUnwrap(ServerConnection.parseHostInputWithSchemeInfo("192.168.1.101:8188"))
        XCTAssertEqual(autoLan.host, "192.168.1.101:8188")
        XCTAssertFalse(autoLan.useSSL)
        XCTAssertFalse(autoLan.explicitScheme)

        let explicitHttp = try XCTUnwrap(ServerConnection.parseHostInputWithSchemeInfo("http://192.168.1.101:8188/"))
        XCTAssertEqual(explicitHttp.host, "192.168.1.101:8188")
        XCTAssertFalse(explicitHttp.useSSL)
        XCTAssertTrue(explicitHttp.explicitScheme)

        let autoRemote = try XCTUnwrap(ServerConnection.parseHostInputWithSchemeInfo("comfy.example.com"))
        XCTAssertEqual(autoRemote.host, "comfy.example.com")
        XCTAssertTrue(autoRemote.useSSL)
        XCTAssertFalse(autoRemote.explicitScheme)

        XCTAssertTrue(ServerSchemeResolver.isPrivateHost("192.168.1.101:8188"))
        XCTAssertTrue(ServerSchemeResolver.isPrivateHost("10.0.0.5:8188"))
        XCTAssertTrue(ServerSchemeResolver.isPrivateHost("studio.local:8188"))
        for host in ["100.101.102.103:8188", "studio-pc:8188", "nas.lan", "169.254.3.4", "[::1]:8188", "[fd7a:115c::1]:8188"] {
            XCTAssertTrue(ServerSchemeResolver.isPrivateHost(host), host)
        }
        for host in ["100.20.1.1", "comfy.example.com/lan", "[2606:4700::1]:8188"] {
            XCTAssertFalse(ServerSchemeResolver.isPrivateHost(host), host)
        }
        XCTAssertFalse(ServerSchemeResolver.isPrivateHost("comfy.example.com"))

        // 2. HTTPS pinning prevents silent downgrade on Auto host
        let host = "pinned-\(UUID().uuidString.prefix(8)).example.com"
        let suiteName = "portal-b13-scheme-\(UUID().uuidString)"
        let defs = UserDefaults(suiteName: suiteName)!
        defer { defs.removePersistentDomain(forName: suiteName) }
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [ReviewMockURLProtocol.self]
        let resolver = ServerSchemeResolver(defaults: defs, session: URLSession(configuration: cfg))

        var probedSchemes: [String] = []
        ReviewMockURLProtocol.handler = { req in
            probedSchemes.append(req.url?.scheme ?? "")
            if req.url?.scheme == "https" {
                let resp = HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(#"{"system":{"comfyui_version":"0.3.26"},"devices":[{"name":"A100"}]}"#.utf8))
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
        }
        defer { ReviewMockURLProtocol.handler = nil }

        let resolved = await resolver.resolveScheme(normalizedHost: host, explicitScheme: nil)
        XCTAssertEqual(resolved, .https)
        let pinned = await resolver.isPinnedHTTPS(for: host)
        XCTAssertTrue(pinned, "Successful Auto HTTPS probe must pin HTTPS")

        // Now HTTPS fails -> MUST NOT downgrade to HTTP!
        probedSchemes.removeAll()
        ReviewMockURLProtocol.handler = { _ in
            throw NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotConnectToHost)
        }
        await resolver.schemeFailed(normalizedHost: host)
        let afterFail = await resolver.resolveScheme(normalizedHost: host, explicitScheme: nil)
        XCTAssertEqual(afterFail, .https, "Pinned HTTPS host must NEVER silently downgrade to HTTP")
        XCTAssertFalse(probedSchemes.contains("http"), "Must never probe HTTP once HTTPS is pinned")
    }

    /// Whether a new address speaks HTTP or HTTPS is asked without the token: the wrong one of the two would send it in
    /// the open. Every request after that carries it, and the 401 to the question is never shown.
    @MainActor
    func testTheTokenWaitsUntilTheSchemeIsKnown() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-first-probe-\(UUID().uuidString)")
        let suite = "portal-first-probe-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        let lock = NSLock()
        var sent: [String?] = []
        defer {
            ReviewMockURLProtocol.handler = nil
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: dir)
        }
        ReviewMockURLProtocol.handler = { request in
            let token = request.value(forHTTPHeaderField: "Authorization")
            lock.withLock { sent.append(token) }
            let url = try XCTUnwrap(request.url)
            let status = token == "Bearer tok-1" ? 200 : 401
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil))
            return (response, Data((url.path == "/system_stats" ? #"{"system":{},"devices":[{"name":"RTX 4090"}]}"# : "{}").utf8))
        }
        func resolver() -> ServerSchemeResolver {
            let configuration = URLSessionConfiguration.ephemeral
            configuration.protocolClasses = [ReviewMockURLProtocol.self]
            return ServerSchemeResolver(defaults: defaults, session: URLSession(configuration: configuration))
        }
        let secrets = InMemorySecretStore()
        let store = AppStore(
            persistence: PortalPersistence(directory: dir), secrets: secrets, comfyClient: makeMockClient(), autoRecoverJobs: false
        )
        for (id, host, isExplicit) in [("auto", "192.168.1.101:8188", false), ("chosen", "192.168.1.102:8188", true)] {
            try secrets.saveSecret("tok-1", account: KeychainStore.serverTokenAccount(connectionId: id))
            store.connections.append(ServerConnection(
                id: id, name: id, host: host, useSSL: false, schemeExplicit: isExplicit, online: false, hasToken: true, revision: 1
            ))
            store.workspaces.append(Workspace(
                id: id, name: id, connectionId: id, section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date()
            ))
        }
        var failures: [ServerConnection] = []
        let watch = store.$connections.sink { failures += $0.filter { $0.lastFailureReason != nil || $0.lastFailureMessage != nil } }
        defer { watch.cancel() }
        func requests(of id: String) async -> [String?] {
            lock.withLock { sent = [] }
            await store.refreshConnectionWithDiagnostics(for: id, triggerServerSync: false, schemeResolver: resolver())
            return lock.withLock { sent }
        }

        let first = await requests(of: "auto")
        XCTAssertEqual(first.first, .some(nil))
        XCTAssertGreaterThan(first.count, 1)
        XCTAssertTrue(first.dropFirst().allSatisfy { $0 == "Bearer tok-1" })
        // A new launch reads what was found before, and has nothing to ask.
        let second = await requests(of: "auto")
        XCTAssertFalse(second.isEmpty)
        XCTAssertTrue(second.allSatisfy { $0 == "Bearer tok-1" })
        // http:// or https:// was typed.
        let chosen = await requests(of: "chosen")
        XCTAssertFalse(chosen.isEmpty)
        XCTAssertTrue(chosen.allSatisfy { $0 == "Bearer tok-1" })

        XCTAssertTrue(store.connections.allSatisfy(\.online))
        XCTAssertTrue(failures.isEmpty, "Nothing on screen ever said that a token is missing")
    }

    @MainActor
    func testServerListKnowsWhenCachedOnlineStateIsStale() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-sync-status-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(
            persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(),
            comfyClient: makeMockClient(), autoRecoverJobs: false
        )
        let connection = ServerConnection(
            id: "stub", name: "Studio", host: "127.0.0.1:8031", useSSL: false,
            schemeExplicit: true, online: true, hasToken: false, revision: 1
        )
        let workspace = Workspace(
            id: "test", name: "Studio", connectionId: connection.id, section: .workflows,
            recentWorkflowId: nil, activeConversationId: nil, createdAt: Date()
        )
        store.connections = [connection]
        store.workspaces = [workspace]
        store.activeWorkspaceId = workspace.id
        defer { ReviewMockURLProtocol.handler = nil }

        // The extension may be absent, protected or slow independently of the server.
        for status in [404, 403, 500] {
            ReviewMockURLProtocol.handler = { request in
                let url = try XCTUnwrap(request.url)
                let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil))
                return (response, Data())
            }
            await store.syncServerWorkflows(for: workspace.id)
            XCTAssertEqual(store.connection(for: workspace)?.online, true)
        }
        for code: URLError.Code in [.cancelled, .timedOut] {
            ReviewMockURLProtocol.handler = { _ in throw URLError(code) }
            await store.syncServerWorkflows(for: workspace.id)
            XCTAssertEqual(store.connection(for: workspace)?.online, true)
        }

        ReviewMockURLProtocol.handler = { _ in throw URLError(.cannotConnectToHost) }
        await store.syncServerWorkflows(for: workspace.id)
        XCTAssertEqual(store.connection(for: workspace)?.online, false)
        XCTAssertEqual(store.connection(for: workspace)?.lastFailureReason, .connectionRefused)

        ReviewMockURLProtocol.handler = { request in
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            return (response, Data(#"{"status":"success","workflows":[]}"#.utf8))
        }
        await store.syncServerWorkflows(for: workspace.id)
        XCTAssertEqual(store.connection(for: workspace)?.online, true)
        XCTAssertNil(store.connection(for: workspace)?.lastFailureReason)
    }

    @MainActor
    func testBuild13ServerWorkflowSyncListConvertUnsupportedAndHiddenSkip() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-b13-sync-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let client = makeMockClient()
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), comfyClient: client, autoRecoverJobs: false)
        let conn = ServerConnection(id: "c1", name: "LAN", host: "192.168.1.101:8188", useSSL: false, schemeExplicit: true, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "LAN", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = "w1"

        // 1. 404 on /api/cpe/workflow/list -> .unsupported (not an error!)
        ReviewMockURLProtocol.handler = { req in
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }
        defer { ReviewMockURLProtocol.handler = nil }

        await store.syncServerWorkflows(for: "w1", showUserFeedback: false)
        XCTAssertEqual(store.serverSyncStatus(for: "w1"), .unsupported)

        // 2. Installed extension: list returns 2 files, get-and-convert returns prompt JSON
        var convertCount = 0
        let listPayload = """
        {"status":"success","workflows":[
          {"filename":"portrait.json","path":"portrait.json","size":1200,"modified":1700000100},
          {"filename":"landscapes/coast.json","path":"landscapes/coast.json","size":1500,"modified":1700000200}
        ]}
        """
        ReviewMockURLProtocol.handler = { req in
            if req.url!.path.hasSuffix("/api/cpe/workflow/list") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!, Data(listPayload.utf8))
            }
            if req.url!.path.hasSuffix("/cpe/workflow/get-and-convert") {
                convertCount += 1
                let wrapped = "{\"status\":\"success\",\"data\":{\"workflow\":\(Self.sampleCabinJSON)}}"
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!, Data(wrapped.utf8))
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
        }

        await store.syncServerWorkflows(for: "w1", showUserFeedback: false)
        if case .ready = store.serverSyncStatus(for: "w1") {
            // ok
        } else {
            XCTFail("Expected .ready status, got \(store.serverSyncStatus(for: "w1"))")
        }
        XCTAssertEqual(store.workflows(in: "w1").count, 2)
        XCTAssertTrue(store.workflows.allSatisfy { $0.source == .server })
        XCTAssertEqual(convertCount, 2)

        // 3. Second sync with identical modified+size -> skips conversion (0 new get-and-convert requests!)
        await store.syncServerWorkflows(for: "w1", showUserFeedback: false)
        XCTAssertEqual(convertCount, 2, "Unchanged server workflows must skip get-and-convert")

        // 4. Delete a synced server workflow -> recorded in hiddenServerWorkflows and NOT re-pulled on next sync!
        let portrait = try XCTUnwrap(store.workflows.first(where: { $0.serverSync?.filename == "portrait.json" }))
        store.deleteWorkflow(portrait.id)
        XCTAssertTrue(store.hiddenServerWorkflows["w1"]?.contains("portrait.json") == true)

        await store.syncServerWorkflows(for: "w1", showUserFeedback: false)
        XCTAssertFalse(store.workflows.contains(where: { $0.serverSync?.filename == "portrait.json" }), "Hidden/deleted server workflow must not be re-added")

        // 5. Restoring hidden server workflow clears hidden flag and re-imports on next sync
        store.restoreHiddenServerWorkflow(workspaceId: "w1", filename: "portrait.json")
        await store.syncServerWorkflows(for: "w1", showUserFeedback: false)
        XCTAssertTrue(store.workflows.contains(where: { $0.serverSync?.filename == "portrait.json" }))
    }

    @MainActor
    func testBuild13ServerWorkflowConflictLocalEditsPartialRetryAndIdentityAbort() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-b13-conflict-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let client = makeMockClient()
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), comfyClient: client, autoRecoverJobs: false)
        let conn = ServerConnection(id: "c1", name: "LAN", host: "192.168.1.101:8188", useSSL: false, schemeExplicit: true, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "LAN", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = "w1"

        var modifiedEpoch: Double = 1700000100
        var serverSteps = 20
        var failSecondFile = false
        var emptyList = false

        ReviewMockURLProtocol.handler = { req in
            if req.url!.path.hasSuffix("/api/cpe/workflow/list") {
                if emptyList {
                    return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!, Data(#"{"status":"success","workflows":[]}"#.utf8))
                }
                let list = failSecondFile
                    ? #"{"status":"success","workflows":[{"filename":"cabin.json","size":1200,"modified":\#(modifiedEpoch)},{"filename":"broken.json","size":900,"modified":1700000100}]}"#
                    : #"{"status":"success","workflows":[{"filename":"cabin.json","size":1200,"modified":\#(modifiedEpoch)}]}"#
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!, Data(list.utf8))
            }
            if req.url!.path.hasSuffix("/cpe/workflow/get-and-convert") {
                let fn = URLComponents(url: req.url!, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "filename" })?.value ?? ""
                if fn == "broken.json" {
                    return (HTTPURLResponse(url: req.url!, statusCode: 500, httpVersion: nil, headerFields: nil)!, Data("convert error".utf8))
                }
                let json = Self.sampleCabinJSON.replacingOccurrences(of: "\"steps\": 20", with: "\"steps\": \(serverSteps)")
                let wrapped = "{\"status\":\"success\",\"data\":{\"workflow\":\(json)}}"
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!, Data(wrapped.utf8))
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
        }
        defer { ReviewMockURLProtocol.handler = nil }

        // 1. Initial sync pulls cabin.json (steps = 20)
        await store.syncServerWorkflows(for: "w1", showUserFeedback: false)
        let wf = try XCTUnwrap(store.workflows.first(where: { $0.serverSync?.filename == "cabin.json" }))
        XCTAssertEqual(wf.nodes["5"]?.inputs["steps"]?.intValue, 20)

        // 2. User edits steps locally to 35; server simultaneously updates cabin.json to steps = 28
        if let idx = store.workflows.firstIndex(where: { $0.id == wf.id }) {
            store.workflows[idx].nodes["5"]?.inputs["steps"] = .int(35)
        }
        modifiedEpoch = 1700000999
        serverSteps = 28

        await store.syncServerWorkflows(for: "w1", showUserFeedback: false)
        let afterConflict = try XCTUnwrap(store.workflows.first(where: { $0.id == wf.id }))
        XCTAssertEqual(afterConflict.nodes["5"]?.inputs["steps"]?.intValue, 35, "Server sync must NEVER silently overwrite local edits")
        XCTAssertEqual(afterConflict.serverSourceNotice, "Update available")
        XCTAssertNotNil(afterConflict.serverSync?.incoming)

        // 3. Apply server update while keeping local copy -> original gets steps=28, local copy retains steps=35!
        store.applyServerWorkflowUpdate(workflowId: wf.id, keepLocalCopy: true)
        let updatedOriginal = try XCTUnwrap(store.workflows.first(where: { $0.id == wf.id }))
        XCTAssertEqual(updatedOriginal.nodes["5"]?.inputs["steps"]?.intValue, 28)
        XCTAssertNil(updatedOriginal.serverSync?.incoming)
        let localCopy = store.workflows.first(where: { $0.id != wf.id && $0.source == .imported })
        XCTAssertEqual(localCopy?.nodes["5"]?.inputs["steps"]?.intValue, 35)

        // 4. Partial convert failure reports "Pull to retry" notice
        failSecondFile = true
        await store.syncServerWorkflows(for: "w1", showUserFeedback: false)
        if case .failed(let msg) = store.serverSyncStatus(for: "w1") {
            XCTAssertTrue(msg.contains("Pull to retry"), "Partial failure must guide user to pull to retry (got: \(msg))")
        } else {
            XCTFail("Expected .failed partial sync status, got \(store.serverSyncStatus(for: "w1"))")
        }

        // 5. Server removes cabin.json -> complete list marks sourceMissing == true (not deleted!)
        failSecondFile = false
        emptyList = true
        await store.syncServerWorkflows(for: "w1", showUserFeedback: false)
        let missing = try XCTUnwrap(store.workflows.first(where: { $0.id == wf.id }))
        XCTAssertEqual(missing.serverSync?.sourceMissing, true)
        XCTAssertEqual(missing.serverSourceNotice, "Source removed")

        // 6. Keep as local workflow converts .server -> .imported and clears serverSync
        store.keepServerWorkflowAsImported(workflowId: wf.id)
        let kept = try XCTUnwrap(store.workflows.first(where: { $0.id == wf.id }))
        XCTAssertEqual(kept.source, .imported)
        XCTAssertNil(kept.serverSync)

        // 7. Connection revision change mid-sync aborts applying stale server workflows!
        emptyList = false
        store.workflows.removeAll()
        ReviewMockURLProtocol.handler = { req in
            if req.url!.path.hasSuffix("/api/cpe/workflow/list") {
                Task { @MainActor in
                    store.connections[0].revision = 99
                }
                Thread.sleep(forTimeInterval: 0.05)
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!, Data(#"{"status":"success","workflows":[{"filename":"leaked.json","size":100,"modified":1}]}"#.utf8))
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("{\"status\":\"success\",\"data\":{\"workflow\":\(Self.sampleCabinJSON)}}".utf8))
        }
        await store.syncServerWorkflows(for: "w1", showUserFeedback: false)
        XCTAssertTrue(store.workflows.isEmpty, "Connection identity change across awaits must abort sync cleanly")
    }
}
