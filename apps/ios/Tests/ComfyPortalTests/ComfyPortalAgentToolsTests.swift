import XCTest
@testable import ComfyPortal

private final class AgentToolsMockURLProtocol: URLProtocol {
    nonisolated(unsafe) static var handler: ((URLRequest) throws -> (Int, Any))?
    nonisolated(unsafe) static var requests: [URLRequest] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.requests.append(request)
        guard let handler = Self.handler, let url = request.url else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        do {
            let (status, body) = try handler(request)
            let data = (body as? Data) ?? ((try? JSONSerialization.data(withJSONObject: body, options: [.fragmentsAllowed])) ?? Data())
            let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil,
                                           headerFields: ["Content-Type": "application/json"])!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

@MainActor
final class ComfyPortalAgentToolsTests: XCTestCase {
    private var directory: URL!

    override func setUp() {
        super.setUp()
        directory = FileManager.default.temporaryDirectory.appendingPathComponent("agent-tools-\(UUID().uuidString)")
        AgentToolsMockURLProtocol.requests = []
        AgentToolsMockURLProtocol.handler = { _ in (404, [String: Any]()) }
    }

    override func tearDown() {
        AgentToolsMockURLProtocol.handler = nil
        try? FileManager.default.removeItem(at: directory)
        super.tearDown()
    }

    // MARK: Fixtures

    private func sampler() -> WorkflowNode {
        WorkflowNode(id: "3", classType: "KSampler", title: "Sampler", inputs: [
            "seed": .int(42), "steps": .int(20), "cfg": .double(7), "sampler_name": .string("euler"),
            "model": .link(nodeId: "4", outputIndex: 0),
        ])
    }

    private func workflow(id: String = "wf-1", title: String = "Portrait Studio") -> WorkflowDocument {
        WorkflowDocument(
            id: id, workspaceId: "ws-1", title: title, source: .imported,
            nodes: [
                "3": sampler(),
                "4": WorkflowNode(id: "4", classType: "CheckpointLoaderSimple", title: "Model",
                                  inputs: ["ckpt_name": .string("missing_model.safetensors")]),
                "10": WorkflowNode(id: "10", classType: "LoadImage", title: "Load Image", inputs: ["image": .string("old.png")]),
                "9": WorkflowNode(id: "9", classType: "SaveImage", title: "Save", inputs: ["images": .link(nodeId: "3", outputIndex: 0)]),
            ],
            pinnedNodeIDs: ["10"], bypassedNodeIDs: [], randomizeSeedNodeIDs: [],
            isFavorite: false, pinOrder: 0, isHidden: false, coverWorkId: nil, savedAt: Date()
        )
    }

    private let schemas: [String: [String: NodeInputSchema]] = [
        "KSampler": [
            "seed": NodeInputSchema(name: "seed", kind: .int, min: 0, max: 18_446_744_073_709_551_615),
            "steps": NodeInputSchema(name: "steps", kind: .int, min: 1, max: 150),
            "cfg": NodeInputSchema(name: "cfg", kind: .float, min: 0, max: 30),
            "sampler_name": NodeInputSchema(name: "sampler_name", kind: .combo, options: ["euler", "euler_ancestral", "dpmpp_2m"]),
        ],
        "CheckpointLoaderSimple": [
            "ckpt_name": NodeInputSchema(name: "ckpt_name", kind: .combo, options: ["sdxl_base.safetensors", "portrait_model.safetensors"]),
        ],
        "LoadImage": ["image": NodeInputSchema(name: "image", kind: .combo, options: ["old.png"])],
    ]

    private func makeStore() -> (AppStore, String) {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [AgentToolsMockURLProtocol.self]
        let store = AppStore(
            persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(),
            comfyClient: ComfyAPIClient(session: URLSession(configuration: config)), autoRecoverJobs: false
        )
        let conn = ServerConnection(id: "conn-1", name: "Studio", host: "studio.local:8188", useSSL: false,
                                    online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "ws-1", name: "Studio", connectionId: conn.id, section: .workflows,
                           recentWorkflowId: "wf-1", activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = ws.id
        store.workflows = [workflow(), workflow(id: "wf-2", title: "Product Shot")]
        store.objectInfoByConnection[conn.id] = schemas
        let conversation = AgentConversation(
            id: "c-1", workspaceId: ws.id, title: "", trackedWorkflowId: nil, messages: [], draftText: "",
            pendingAttachments: [], updatedAt: Date()
        )
        store.conversations = [conversation]
        return (store, conversation.id)
    }

    private func run(_ store: AppStore, _ name: String, _ args: [String: Any] = [:]) async -> AgentToolOutcome {
        await store.performAgentTool(name: name, arguments: args, conversationId: "c-1")
    }

    private func job(id: String, prompt: String, phase: JobPhase) -> GenerationJob {
        GenerationJob(
            id: id, promptId: prompt, workspaceId: "ws-1", connectionId: "conn-1", connectionRevision: 1,
            workflowId: "wf-1", workflowTitle: "Portrait Studio", origin: .agent, phase: phase, progress: 0.5,
            expectedCount: 1, savedWorkIds: [], errorMessage: nil, frozenWorkflow: workflow(), createdAt: Date()
        )
    }

    // MARK: Catalog and arguments

    func testCatalogDefinesEveryToolAndOnlyDeletesAsk() {
        let expected: Set<String> = [
            "workflow_list", "workflow_inspect", "node_schema", "workflow_edit", "asset_upload", "server_models",
            "queue_inspect", "queue_cancel", "workflow_run", "workflow_import",
            "asset_list", "asset_manage", "work_provenance",
            "workflow_manage", "job_recover_outputs", "comfy_api",
            "ssh_setup", "ssh_exec", "remote_job", "remote_file", "comfy_logs", "comfy_restart",
            "model_download", "http_request", "read_more",
        ]
        XCTAssertEqual(AgentToolkit.names, expected)
        // The starter buttons and older chats still use these; the model isn't offered them.
        for name in ["server_status", "server_free_memory", "model_resolve_link", "env_vars_status", "machine_status", "custom_nodes"] {
            XCTAssertNotNil(AgentToolkit.tool(named: name), name)
        }
        for definition in AgentToolkit.definitions() {
            let function = definition["function"] as? [String: Any]
            XCTAssertEqual((function?["parameters"] as? [String: Any])?["type"] as? String, "object")
        }
        XCTAssertTrue(AgentToolkit.needsConfirmation("asset_manage", ["action": "delete"]))
        XCTAssertTrue(AgentToolkit.needsConfirmation("workflow_manage", ["action": "delete"]))
        XCTAssertFalse(AgentToolkit.needsConfirmation("asset_manage", ["action": "rename"]))
        for name in ["workflow_edit", "queue_cancel", "workflow_run", "comfy_api", "server_free_memory"] {
            XCTAssertFalse(AgentToolkit.needsConfirmation(name, [:]), name)
        }
    }

    func testALongResultIsReadOnAndSearched() async throws {
        let (store, _) = makeStore()
        let text = (1...6_000).map { "line \($0)" }.joined(separator: "\n") + "\nTraceback 🧪 end"
        var receipt: [String: Any] = [:]
        store.agentShow("short", as: "stderr", in: &receipt)
        store.agentShow(text, as: "stdout", in: &receipt, ends: true, limit: 1_000)
        XCTAssertEqual(receipt["stderr"] as? String, "short")
        let shown = try XCTUnwrap(receipt["stdout"] as? String)
        XCTAssertTrue(shown.hasPrefix("line 1\n") && shown.hasSuffix("Traceback 🧪 end"))
        XCTAssertLessThan(shown.count, 1_200)
        let more = try XCTUnwrap((receipt["more"] as? [[String: Any]])?.first)
        let id = try XCTUnwrap(more["result_id"] as? String)

        var offset: Int? = 0, whole = ""
        while let at = offset {
            let page = await run(store, "read_more", ["result_id": id, "offset": at])
            whole += page.receipt["text"] as? String ?? ""
            offset = page.receipt["next_offset"] as? Int
        }
        XCTAssertEqual(whole, text)

        let search = await run(store, "read_more", ["result_id": id, "search": "traceback"])
        XCTAssertEqual(search.receipt["matches"] as? Int, 1)
        XCTAssertTrue(((search.receipt["found"] as? [[String: Any]])?.first?["text"] as? String)?.contains("line 6000") == true)
        // Not a valid expression: taken as plain text.
        let odd = await run(store, "read_more", ["result_id": id, "search": "line ("])
        XCTAssertEqual(odd.receipt["matches"] as? Int, 0)
        let gone = await run(store, "read_more", ["result_id": "r-none"])
        XCTAssertEqual(gone.receipt["code"] as? Int, 3)

        // Any receipt that is too long as a whole can be read on too.
        let big = AgentToolkit.encode(["ok": true, "list": Array(repeating: "model.safetensors", count: 4_000)], keep: store.agentKeep)
        XCTAssertLessThan(big.count, AgentToolkit.receiptLimit)
        let kept = try XCTUnwrap(store.agentLongResults.last?.id)
        XCTAssertTrue(big.contains(kept))
        for _ in 0..<40 { _ = store.agentKeep("x") }
        XCTAssertEqual(store.agentLongResults.count, 24)
    }

    func testLenientIdentifiersAndLooseArguments() {
        let items = ["Portrait Studio", "Portrait Video", "Product Shot"]
        func pick(_ query: String) -> String? {
            if case .found(let item) = AgentToolkit.pick(query, in: items, id: { $0 }, title: { $0 }) { return item }
            return nil
        }
        XCTAssertEqual(pick("product"), "Product Shot")
        XCTAssertEqual(pick("PORTRAIT STUDIO"), "Portrait Studio")
        XCTAssertNil(pick("Portrait"))
        if case .ambiguous(let matches) = AgentToolkit.pick("Portrait", in: items, id: { $0 }, title: { $0 }) {
            XCTAssertEqual(matches.count, 2)
        } else { XCTFail("Expected ambiguous") }
        XCTAssertNil(pick("Landscape"))

        let args = AgentToolArguments(["limit": "25", "flag": "true", "ids": "3, 4", "empty": "  "])
        XCTAssertEqual(args.int("limit"), 25)
        XCTAssertEqual(args.bool("flag"), true)
        XCTAssertEqual(args.strings("ids"), ["3", "4"])
        XCTAssertNil(args.string("empty"))
        XCTAssertEqual(args.limit("limit", default: 10, max: 20), 20)

        let big = AgentToolkit.encode(["ok": true, "text": String(repeating: "x", count: 40_000)])
        XCTAssertLessThan(big.count, AgentToolkit.receiptLimit + 2_000)
        XCTAssertTrue(big.contains("\"truncated\":true"))
    }

    // MARK: workflow_edit planning, apply and undo

    func testEditPlanRejectsInvalidFieldsWithReasonsAndOptions() {
        let args = AgentToolArguments(["changes": [
            ["node_id": "3", "input_key": "steps", "value": 0],
            ["node_id": "3", "input_key": "sampler_name", "value": "euler_a"],
            ["node_id": "3", "input_key": "model", "value": "x"],
            ["node_id": "77", "input_key": "steps", "value": 3],
        ]])
        XCTAssertThrowsError(try AgentWorkflowEdit.plan(args, workflow: workflow(), schemas: schemas)) { error in
            let failure = error as? AgentToolFailure
            XCTAssertEqual(failure?.code, 4)
            let errors = failure?.details["errors"] as? [[String: Any]] ?? []
            XCTAssertEqual(errors.count, 4)
            let sampler = errors.first { $0["input_key"] as? String == "sampler_name" }
            XCTAssertTrue((sampler?["valid_options_sample"] as? [String])?.contains("euler") == true)
        }
    }

    func testEditPlanCoercesValuesSeedModesAndToggles() throws {
        let wf = workflow()
        let wasRandom = PortalSeedEngine.isSeedRandom(workflow: wf, nodeId: "3", inputKey: "seed")
        let plan = try AgentWorkflowEdit.plan(AgentToolArguments([
            "changes": [
                ["node_id": "3", "input_key": "steps", "value": "25"],
                ["node_id": "3", "input_key": "cfg", "value": 5],
                ["node_id": "3", "input_key": "seed", "seed_mode": wasRandom ? "fixed" : "random"],
                ["node_id": "3", "input_key": "sampler_name", "value": "euler"],
            ],
            "bypass": [["node_id": "10", "bypassed": true]],
            "pin": [["node_id": "10", "pinned": true], ["node_id": "3", "pinned": true]],
        ]), workflow: wf, schemas: schemas)
        XCTAssertEqual(plan.changes.map(\.inputKey), ["steps", "cfg", "seed"])
        XCTAssertEqual(plan.changes[0].after, .int(25))
        XCTAssertEqual(plan.changes[1].after, .double(5))
        XCTAssertEqual(plan.changes[2].seedRandomAfter, !wasRandom)
        XCTAssertEqual(plan.toggles.map(\.id), ["bypass.10", "pin.3"])
        XCTAssertEqual(Set(plan.unchanged), ["3.sampler_name", "pin.10"])

        let proposal = AgentEditProposal(workflowId: wf.id, workspaceId: "ws-1", binding: nil, changes: plan.changes,
                                         resolution: .applied, issue: nil, toggles: plan.toggles)
        let applied = try AgentWorkflowEdit.apply(proposal, to: wf, undo: false)
        XCTAssertEqual(applied.nodes["3"]?.inputs["steps"], .int(25))
        XCTAssertEqual(PortalSeedEngine.isSeedRandom(workflow: applied, nodeId: "3", inputKey: "seed"), !wasRandom)
        XCTAssertTrue(applied.bypassedNodeIDs.contains("10"))
        XCTAssertEqual(applied.pinnedNodeIDs, ["10", "3"])

        let undone = try AgentWorkflowEdit.apply(proposal, to: applied, undo: true)
        XCTAssertEqual(undone.nodes["3"]?.inputs, wf.nodes["3"]?.inputs)
        XCTAssertEqual(PortalSeedEngine.isSeedRandom(workflow: undone, nodeId: "3", inputKey: "seed"), wasRandom)
        XCTAssertEqual(undone.bypassedNodeIDs, [])
        XCTAssertEqual(undone.pinnedNodeIDs, ["10"])

        var touched = applied
        touched.nodes["3"]?.inputs["steps"] = .int(30)
        XCTAssertThrowsError(try AgentWorkflowEdit.apply(proposal, to: touched, undo: true))
    }

    func testAgentChangesGroupPinsAndBypassWithTheirFieldsByNodeIdentity() {
        let steps = AgentEditChange(nodeId: "9", nodeTitle: "Sampler", inputKey: "steps",
                                    before: .int(12), after: .int(25))
        let cfg = AgentEditChange(nodeId: "4", nodeTitle: "Sampler", inputKey: "cfg",
                                  before: .double(5), after: .double(6))
        let pin = AgentEditToggle(nodeId: "9", nodeTitle: "Sampler", kind: .pin, before: false, after: true)
        let bypass = AgentEditToggle(nodeId: "2", nodeTitle: "LoRA", kind: .bypass, before: false, after: true)
        var proposal = AgentEditProposal(workflowId: "w", workspaceId: "s", changes: [steps, cfg],
                                         resolution: .applied, toggles: [bypass, pin])
        let groups = AgentNodeChanges.ordered(proposal)
        XCTAssertEqual(groups.map(\.id), ["9", "4", "2"])
        XCTAssertEqual(groups.map(\.changes), [[steps], [cfg], []])
        XCTAssertEqual(groups.map(\.toggles), [[pin], [], [bypass]])
        proposal.toggles = nil
        XCTAssertEqual(AgentNodeChanges.ordered(proposal).map(\.id), ["9", "4"])
    }

    func testWorkflowEditToolAppliesAtOnceAndUndoRestores() async throws {
        let (store, conversationId) = makeStore()
        let outcome = await run(store, "workflow_edit", [
            "workflow": "portrait", "changes": [["node_id": "3", "input_key": "steps", "value": 30]],
        ])
        XCTAssertEqual(outcome.receipt["ok"] as? Bool, true, AgentToolkit.encode(outcome.receipt))
        XCTAssertEqual(store.workflows.first { $0.id == "wf-1" }?.nodes["3"]?.inputs["steps"], .int(30))
        let edit = try XCTUnwrap(outcome.edit)
        XCTAssertEqual(edit.resolution, .applied)

        store.conversations[0].messages.append(AgentMessage(
            id: "m-1", isUser: false, text: "", attachments: [], editProposal: edit, isError: false, createdAt: Date()
        ))
        store.setAgentChanges(conversationId: conversationId, messageId: "m-1", applied: false)
        XCTAssertEqual(store.workflows.first { $0.id == "wf-1" }?.nodes["3"]?.inputs["steps"], .int(20))
        XCTAssertEqual(store.conversations[0].messages[0].editProposal?.resolution, .undone)
        store.setAgentChanges(conversationId: conversationId, messageId: "m-1", applied: true)
        XCTAssertEqual(store.workflows.first { $0.id == "wf-1" }?.nodes["3"]?.inputs["steps"], .int(30))
        XCTAssertEqual(store.conversations[0].messages[0].editProposal?.resolution, .applied)

        let rejected = await run(store, "workflow_edit", ["changes": [["node_id": "3", "input_key": "cfg", "value": 99]]])
        XCTAssertEqual(rejected.receipt["code"] as? Int, 4)
        XCTAssertTrue(rejected.failed)
    }

    // MARK: Reading tools

    func testWorkflowListAndInspectReadEverything() async throws {
        let (store, _) = makeStore()
        let list = await run(store, "workflow_list")
        XCTAssertEqual((list.receipt["workflows"] as? [[String: Any]])?.count, 2)
        XCTAssertEqual(list.receipt["active_workflow_id"] as? String, "wf-1")

        let index = await run(store, "workflow_inspect", ["workflow": "product"])
        XCTAssertEqual(index.receipt["workflow_id"] as? String, "wf-2")
        XCTAssertEqual((index.receipt["nodes"] as? [[String: Any]])?.count, 4)

        let details = await run(store, "workflow_inspect", ["node_ids": ["3", "404"], "focus": true])
        let node = (details.receipt["nodes"] as? [[String: Any]])?.first
        let inputs = node?["inputs"] as? [String: Any]
        XCTAssertNotNil((inputs?["seed"] as? [String: Any])?["seed_mode"])
        XCTAssertEqual((inputs?["sampler_name"] as? [String: Any])?["options_total"] as? Int, 3)
        XCTAssertNotNil((inputs?["model"] as? [String: Any])?["link"])
        XCTAssertEqual(details.receipt["missing_node_ids"] as? [String], ["404"])
        XCTAssertEqual(store.conversations[0].trackedWorkflowId, "wf-1")

        let missing = await run(store, "workflow_inspect", ["workflow": "Landscape"])
        XCTAssertEqual(missing.receipt["code"] as? Int, 3)
        XCTAssertNotNil(missing.receipt["candidates"])
    }

    func testServerModelsFindsMissingModelsWithAlternatives() async throws {
        let (store, _) = makeStore()
        AgentToolsMockURLProtocol.handler = { request in
            if request.url?.path == "/object_info" {
                return (200, ["CheckpointLoaderSimple": ["input": ["required": [
                    "ckpt_name": [["sdxl_base.safetensors", "portrait_model.safetensors"]],
                ]]]])
            }
            return (404, [String: Any]())
        }
        let outcome = await run(store, "server_models", ["check_workflow": "active"])
        let check = outcome.receipt["workflow_check"] as? [String: Any]
        XCTAssertEqual(check?["all_present"] as? Bool, false)
        let missing = (check?["missing"] as? [[String: Any]])?.first
        XCTAssertEqual(missing?["current_value"] as? String, "missing_model.safetensors")
        XCTAssertEqual(missing?["folder"] as? String, "checkpoints")
        XCTAssertEqual((missing?["available_alternatives"] as? [String])?.first, "portrait_model.safetensors")
    }

    // MARK: Queue

    func testQueueInspectReportsWholeRunProgressAndOtherClients() async throws {
        let (store, _) = makeStore()
        var running = job(id: "j-1", prompt: "p-mine", phase: .generating)
        running.completedNodes = 2
        running.totalNodes = 4
        running.stepValue = 5
        running.stepMax = 10
        running.currentNodeId = "3"
        var failed = job(id: "j-0", prompt: "p-old", phase: .failed)
        failed.errorMessage = "Out of memory"
        failed.failureDiagnostic = JobFailureDiagnostic(kind: .outOfMemory, nodeId: "3", nodeTitle: "Sampler", fieldName: nil,
                                                        suggestion: "Lower the size.")
        failed.createdAt = Date(timeIntervalSinceNow: -60)
        store.jobs = [running, failed]
        XCTAssertEqual(AppStore.agentRunProgress(running) ?? 0, 0.625, accuracy: 0.0001)

        AgentToolsMockURLProtocol.handler = { request in
            guard request.url?.path == "/queue" else { return (404, [String: Any]()) }
            return (200, ["queue_running": [[1, "p-mine", [:], [:], []]], "queue_pending": [[2, "p-other", [:], [:], []]]])
        }
        let outcome = await run(store, "queue_inspect")
        let row = (outcome.receipt["running"] as? [[String: Any]])?.first
        XCTAssertEqual(row?["workflow_progress"] as? Double, 0.625)
        XCTAssertEqual(row?["current_node_title"] as? String, "Sampler")
        let server = outcome.receipt["server_queue"] as? [String: Any]
        let others = server?["other_clients"] as? [String: Any]
        XCTAssertEqual(others?["pending_prompt_ids"] as? [String], ["p-other"])
        XCTAssertEqual(others?["running_prompt_ids"] as? [String], [])
        let recent = (outcome.receipt["recent_jobs"] as? [[String: Any]])?.first
        XCTAssertEqual((recent?["diagnostic"] as? [String: Any])?["kind"] as? String, "outOfMemory")
        XCTAssertTrue(outcome.display.first?.contains("62%") == true || outcome.display.first?.contains("63%") == true)
    }

    func testQueueCancelRemovesAnotherClientsPendingPrompt() async throws {
        let (store, _) = makeStore()
        AgentToolsMockURLProtocol.handler = { request in
            switch (request.httpMethod, request.url?.path) {
            case ("GET", "/queue"): return (200, ["queue_running": [], "queue_pending": [[2, "p-other", [:], [:], []]]])
            case ("POST", "/queue"): return (200, [String: Any]())
            default: return (404, [String: Any]())
            }
        }
        let outcome = await run(store, "queue_cancel", ["target": "p-other"])
        XCTAssertEqual(outcome.receipt["removed"] as? [String], ["p-other"], AgentToolkit.encode(outcome.receipt))
        XCTAssertTrue(AgentToolsMockURLProtocol.requests.contains { $0.httpMethod == "POST" && $0.url?.path == "/queue" })

        let unknown = await run(store, "queue_cancel", ["target": "nope"])
        XCTAssertEqual(unknown.receipt["code"] as? Int, 3)
    }

    // MARK: Assets, environment and raw API

    func testAssetUploadBindsTheChatImageToLoadImage() async throws {
        let (store, conversationId) = makeStore()
        try Data([0x89, 0x50, 0x4E, 0x47]).write(to: store.persistence.mediaDirectory.appendingPathComponent("att.png"))
        let attachment = AgentAttachment(id: "att-1", name: "ref.png", localFilename: "att.png", isImage: true)
        store.conversations[0].messages.append(AgentMessage(
            id: "u-1", isUser: true, text: "use this", attachments: [attachment], isError: false, createdAt: Date()
        ))
        AgentToolsMockURLProtocol.handler = { request in
            switch request.url?.path {
            case "/upload/image": return (200, ["name": "ref.png", "subfolder": "", "type": "input"])
            case "/object_info": return (200, [String: Any]())
            default: return (404, [String: Any]())
            }
        }
        let outcome = await run(store, "asset_upload", ["attachment_id": "ref.png", "bind": ["node_id": "10"]])
        XCTAssertEqual(outcome.receipt["ok"] as? Bool, true, AgentToolkit.encode(outcome.receipt))
        XCTAssertEqual((outcome.receipt["bound"] as? [String: Any])?["input_key"] as? String, "image")
        XCTAssertEqual(store.workflows.first { $0.id == "wf-1" }?.nodes["10"]?.inputs["image"], .string("ref.png"))
        XCTAssertEqual(outcome.edit?.changes.first?.before, .string("old.png"))
        XCTAssertEqual(conversationId, "c-1")
    }

    func testEnvironmentStatusSharesNamesNeverValues() async throws {
        let (store, _) = makeStore()
        try store.environmentVariables.save(name: "HF_TOKEN", value: "hf_secret_value")
        let outcome = await run(store, "env_vars_status")
        XCTAssertEqual(outcome.receipt["configured_names"] as? [String], ["HF_TOKEN"])
        XCTAssertFalse(AgentToolkit.encode(outcome.receipt).contains("hf_secret_value"))
    }

    func testComfyAPIReachesAnyEndpoint() async throws {
        let (store, _) = makeStore()
        AgentToolsMockURLProtocol.handler = { request in
            if request.url?.path == "/object_info/KSampler", request.url?.query == "x=1" {
                return (200, ["KSampler": ["display_name": "KSampler"]])
            }
            return (500, ["error": "boom"])
        }
        let outcome = await run(store, "comfy_api", ["path": "/object_info/KSampler?x=1"])
        XCTAssertEqual(outcome.receipt["status"] as? Int, 200)
        XCTAssertNotNil((outcome.receipt["body"] as? [String: Any])?["KSampler"])
        let failed = await run(store, "comfy_api", ["method": "POST", "path": "/free", "body": ["unload_models": true]])
        XCTAssertTrue(failed.failed)
        XCTAssertEqual(failed.receipt["status"] as? Int, 500)
    }

    func testServerStatusReadsAsACardAndWhatIsFreeOnIt() {
        let conn = ServerConnection(id: "c", name: "Studio", host: "studio.local:8188", useSSL: false,
                                    online: true, gpuName: "An older card", hasToken: false, revision: 1)
        let stats = ComfyServerStats(
            comfyVersion: "0.3.60", gpuName: "cuda:0 NVIDIA GeForce RTX 4060 : cudaMallocAsync",
            vramText: "8 GB VRAM", vramUsedGB: 1.5, vramTotalGB: 8)
        XCTAssertEqual(AppStore.statusLines(stats, of: conn),
                       ["RTX 4060 · 6.5 of 8 GB free", "ComfyUI 0.3.60 · studio.local:8188"])
        XCTAssertEqual(AppStore.statusLines(ComfyServerStats(comfyVersion: nil, gpuName: nil, vramText: nil), of: conn),
                       ["studio.local:8188"])
    }
}
