import XCTest
@testable import ComfyPortal

private final class MockComfyURLProtocol: URLProtocol {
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

final class ComfyPortalIntegrationTests: XCTestCase {

    private func makeMockClient() -> ComfyAPIClient {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [MockComfyURLProtocol.self]
        return ComfyAPIClient(session: URLSession(configuration: cfg), clientId: "test-client")
    }

    @MainActor
    func testEndToEndComfyFlowAndPersistenceAndAgentApprovals() async throws {
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("ComfyPortalE2E-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let pngBytes = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D])
        var submittedCount = 0

        MockComfyURLProtocol.handler = { req in
            let url = req.url!
            let path = url.path
            let auth = req.value(forHTTPHeaderField: "Authorization") ?? ""

            // Verify token auth on protected host
            if url.host == "auth.local" && auth != "Bearer secret-token-123" {
                return (HTTPURLResponse(url: url, statusCode: 401, httpVersion: nil, headerFields: nil)!, Data())
            }

            if path == "/system_stats" {
                let body = #"{"system":{"comfyui_version":"0.3.26"},"devices":[{"name":"RTX 4090 Mock","vram_total":25769803776}]}"#
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
            }
            if path == "/object_info" {
                let body = #"{"CheckpointLoaderSimple":{"input":{"required":{"ckpt_name":[["juggernautXL_v9.safetensors","flux1-dev.safetensors"]]}}},"KSampler":{"input":{"required":{"steps":["INT",{"min":1,"max":150,"step":1}],"cfg":["FLOAT",{"min":0,"max":100,"step":0.1}]}}}}"#
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
            }
            if path == "/prompt" {
                submittedCount += 1
                let body = #"{"prompt_id":"pid-\#(submittedCount)","number":1,"node_errors":{}}"#
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
            }
            if path.hasPrefix("/history/") {
                let pid = String(path.dropFirst("/history/".count))
                let body = #"{"\#(pid)":{"status":{"status_str":"success","completed":true,"messages":[["execution_success",{}]]},"outputs":{"7":{"images":[{"filename":"out_\#(pid)_1.png","subfolder":"","type":"output"},{"filename":"out_\#(pid)_2.png","subfolder":"","type":"output"}]}}}}"#
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
            }
            if path == "/view" {
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, pngBytes)
            }
            if path == "/upload/image" {
                let body = #"{"name":"uploaded_ref.png","subfolder":"","type":"input"}"#
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
            }
            return (HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let secrets = InMemorySecretStore()
        let persistence = PortalPersistence(directory: tempDir)
        let store = AppStore(persistence: persistence, secrets: secrets, comfyClient: makeMockClient())

        // 1. Token auth rejection when wrong/missing token
        do {
            _ = try await store.createWorkspace(name: "Secure", hostInput: "auth.local:8188", token: nil, saveOfflineIfUnreachable: false)
            XCTFail("Expected unauthorized error")
        } catch let err as ComfyAPIError {
            if case .unauthorized = err {} else { XCTFail("Expected .unauthorized, got \(err)") }
        }

        // 2. Connect with valid Bearer token
        let ws = try await store.createWorkspace(name: "Studio", hostInput: "auth.local:8188", token: "secret-token-123")
        XCTAssertEqual(store.connection(for: ws)?.online, true)
        XCTAssertEqual(store.connection(for: ws)?.gpuName, "RTX 4090 Mock")

        // 3. Import 7-node workflow and generate -> 2 works saved to local media & Global Gallery
        let wfJSON = """
        {
          "1": {"class_type": "CheckpointLoaderSimple", "_meta": {"title": "Load Checkpoint"}, "inputs": {"ckpt_name": "juggernautXL_v9.safetensors"}},
          "2": {"class_type": "CLIPTextEncode", "_meta": {"title": "Positive Prompt"}, "inputs": {"text": "Snowy cabin", "clip": ["1", 1]}},
          "4": {"class_type": "EmptyLatentImage", "_meta": {"title": "Canvas Size"}, "inputs": {"width": 1024, "height": 1280, "batch_size": 2}},
          "5": {"class_type": "KSampler", "_meta": {"title": "KSampler"}, "inputs": {"seed": 7, "steps": 20, "cfg": 6.5, "denoise": 1.0, "model": ["1", 0], "positive": ["2", 0], "latent_image": ["4", 0]}},
          "7": {"class_type": "SaveImage", "_meta": {"title": "Save Image"}, "inputs": {"filename_prefix": "Cabin", "images": ["5", 0]}}
        }
        """
        let wf = try store.importWorkflow(data: Data(wfJSON.utf8), title: "Cabin")
        // KSampler defaults to Random per 1089; pin Fixed seed 7 for deterministic provenance assertion
        store.toggleRandomizeSeed(workflowId: wf.id, nodeId: "5")
        let job = try XCTUnwrap(store.submitGeneration(workflowId: wf.id, origin: .workflow))

        // Wait up to 4s for watchdog history fetch + download
        for _ in 0..<40 {
            if let live = store.jobs.first(where: { $0.id == job.id }), !live.phase.isOpen { break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }

        let doneJob = try XCTUnwrap(store.jobs.first(where: { $0.id == job.id }))
        XCTAssertEqual(doneJob.phase, .done)
        XCTAssertEqual(doneJob.savedWorkIds.count, 2)
        XCTAssertEqual(store.galleryWorks.count, 2)
        XCTAssertEqual(store.galleryWorks.first?.provenance.workspaceName, "Studio")
        XCTAssertEqual(store.galleryWorks.first?.provenance.workflowTitle, "Cabin")
        XCTAssertEqual(store.galleryWorks.first?.provenance.seed, 7)

        // 4. The Agent reads the server's model options without asking
        let conv = store.ensureActiveConversation(for: ws.id)
        let schema = await store.performAgentTool(
            name: "node_schema", arguments: ["class_type": "CheckpointLoaderSimple", "input_key": "ckpt_name"],
            conversationId: conv.id
        )
        XCTAssertTrue(AgentToolkit.encode(schema.receipt).contains("juggernautXL_v9.safetensors"), AgentToolkit.encode(schema.receipt))

        // 5. The changes of a card go in and out again
        let editMsg = AgentMessage(
            id: UUID().uuidString,
            isUser: false,
            text: "Raise steps to 28",
            attachments: [],
            editProposal: AgentEditProposal(
                workflowId: wf.id,
                workspaceId: ws.id,
                changes: [AgentEditChange(nodeId: "5", nodeTitle: "KSampler", inputKey: "steps", before: .int(20), after: .int(28))],
                resolution: .undone
            ),
            isError: false,
            createdAt: Date()
        )
        if let idx = store.conversations.firstIndex(where: { $0.id == conv.id }) {
            store.conversations[idx].messages.append(editMsg)
        }
        store.setAgentChanges(conversationId: conv.id, messageId: editMsg.id, applied: true)
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["5"]?.inputs["steps"], .int(28))
        store.setAgentChanges(conversationId: conv.id, messageId: editMsg.id, applied: false)
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["5"]?.inputs["steps"], .int(20))

        // 6. Agent Run workflow -> Generate confirms & adds 2 more works to Global Gallery (total 4, deduplicated)
        let run = await store.performAgentTool(name: "workflow_run", arguments: ["workflow": "Cabin"], conversationId: conv.id)
        let agentJobId = try XCTUnwrap(run.run?.jobId, AgentToolkit.encode(run.receipt))
        for _ in 0..<40 {
            if let live = store.jobs.first(where: { $0.id == agentJobId }), !live.phase.isOpen { break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        XCTAssertEqual(store.galleryWorks.count, 4)
        XCTAssertEqual(store.galleryWorks.first?.provenance.origin, .agent)

        // 7. Persistence reload preserves workspaces, workflows, Global Gallery & Agent conversations
        let reloaded = AppStore(persistence: persistence, secrets: secrets, comfyClient: makeMockClient())
        XCTAssertEqual(reloaded.workspaces.count, 1)
        XCTAssertEqual(reloaded.workflows.count, 1)
        XCTAssertEqual(reloaded.galleryWorks.count, 4)
        XCTAssertEqual(reloaded.conversations(in: ws.id).first?.messages.count, store.conversations(in: ws.id).first?.messages.count)
    }

    func testFiftyNodeSubgraphWorkflowParsing() throws {
        // Construct a 50-node multi-prompt, multi-sampler, multi-subgraph workflow
        var dict: [String: Any] = [
            "1": ["class_type": "CheckpointLoaderSimple", "_meta": ["title": "Base"], "inputs": ["ckpt_name": "juggernautXL.safetensors"]],
            "2": ["class_type": "CLIPTextEncode", "_meta": ["title": "Positive Prompt"], "inputs": ["text": "Harbour dawn", "clip": ["1", 1]]],
            "3": ["class_type": "CLIPTextEncode", "_meta": ["title": "Negative Prompt"], "inputs": ["text": "blurry", "clip": ["1", 1]]],
            "4": ["class_type": "KSampler", "_meta": ["title": "Pass 1"], "inputs": ["seed": 11, "steps": 20, "cfg": 6.0]],
            "10:1": ["class_type": "CLIPTextEncode", "_meta": ["title": "Refine Prompt"], "inputs": ["text": "crisp water"]],
            "10:2": ["class_type": "KSampler", "_meta": ["title": "Pass 2"], "inputs": ["seed": 11, "steps": 12, "cfg": 5.5]]
        ]
        for i in 5...48 {
            dict["20:\(i)"] = ["class_type": "ColorCorrect", "_meta": ["title": "Tone \(i)"], "inputs": ["amount": 0.2]]
        }
        let data = try JSONSerialization.data(withJSONObject: dict)
        let doc = try ComfyWorkflowParser.parse(data: data, workspaceId: "ws1", defaultTitle: "Harbour")
        XCTAssertEqual(doc.nodes.count, 50)
        XCTAssertEqual(doc.promptNodeIDs.count, 3)
        XCTAssertEqual(doc.samplerNodeIDs.count, 2)
        let prefixes = Set(doc.nodes.values.compactMap(\.subgraphPrefix))
        XCTAssertEqual(prefixes, ["10", "20"])
    }
}
