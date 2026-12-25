import Combine
import SwiftUI
import XCTest
@testable import ComfyPortal

private final class Card246MockURLProtocol: URLProtocol {
    static var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let handler = Self.handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
            return
        }
        do {
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

final class ComfyPortalCoreTests: XCTestCase {

    // MARK: - Connection Address Parsing

    func testHostParsingAndNormalization() {
        let lan = ServerConnection.parseHostInput("192.168.1.20:8188")
        XCTAssertEqual(lan?.host, "192.168.1.20:8188")
        XCTAssertEqual(lan?.useSSL, false)
        XCTAssertEqual(ServerConnection.buildBaseURL(hostInput: "192.168.1.20:8188", useSSL: false)?.absoluteString, "http://192.168.1.20:8188")

        let tls = ServerConnection.parseHostInput("https://comfy.example.com:8443/")
        XCTAssertEqual(tls?.host, "comfy.example.com:8443")
        XCTAssertEqual(tls?.useSSL, true)
        XCTAssertEqual(ServerConnection.buildBaseURL(hostInput: "https://comfy.example.com:8443/", useSSL: false)?.absoluteString, "https://comfy.example.com:8443")

        XCTAssertNil(ServerConnection.parseHostInput("   "))
        XCTAssertNil(ServerConnection.parseHostInput("bad host with spaces"))
        XCTAssertNil(ServerConnection.parseHostInput("studio.local:0"))
        XCTAssertNil(ServerConnection.parseHostInput("127.0.0.1:183961"))
        XCTAssertNil(ServerConnection.parseHostInput("https://proxy.example.com:65536/comfy"))
        XCTAssertEqual(ServerConnection.parseHostInput("studio.local:65535")?.host, "studio.local:65535")
        XCTAssertEqual(ServerConnection.parseHostInput("https://studio.local/comfy")?.host, "studio.local/comfy")
        XCTAssertEqual(ServerConnection.suggestName(from: "studio.local:8188"), "Studio")
        XCTAssertEqual(ServerConnection.suggestName(from: "127.0.0.1:8188"), "Studio")
    }

    // MARK: - Numeric Controls

    func testFixedSeedUsesExactIntegersWithinServerBounds() {
        XCTAssertEqual(PortalSeedEngine.parseFixedSeed("9007199254740991", serverMax: nil), PortalSeedEngine.maxSafeSeed)
        XCTAssertEqual(PortalSeedEngine.parseFixedSeed(" 0025 ", serverMax: 25), 25)
        XCTAssertEqual(PortalSeedEngine.parseFixedSeed("0", serverMax: 0), 0)
        XCTAssertEqual(PortalSeedEngine.nextRandomSeed(serverMax: 0), 0)
        XCTAssertNil(PortalSeedEngine.parseFixedSeed("9007199254740992", serverMax: Double(Int.max)))
        XCTAssertNil(PortalSeedEngine.parseFixedSeed("26", serverMax: 25))
        for invalid in ["", "-1", "1.0", "1e2", "9,000", "12abc"] {
            XCTAssertNil(PortalSeedEngine.parseFixedSeed(invalid, serverMax: nil))
        }
    }

    func testGuidanceMovesInHalvesWhateverTheServerDeclares() {
        let cfgSpec = NumberControlRules.fieldSpec(
            inputKey: "cfg",
            value: 6.5,
            isInteger: false,
            schema: NodeInputSchema(name: "cfg", kind: .float, min: 0, max: 100, step: 0.1)
        )
        XCTAssertEqual(cfgSpec.step, 0.5, accuracy: 0.001)
    }

    func testNumericEditsUseServerPrecisionWithoutClampingSavedValues() throws {
        let cfg = NumberControlRules.fieldSpec(
            inputKey: "cfg", value: 42.124, isInteger: false,
            schema: NodeInputSchema(name: "cfg", kind: .float, min: -1, max: 25, step: 0.001)
        )
        let whole = NumberControlRules.fieldSpec(
            inputKey: "opacity", value: 1, isInteger: true,
            schema: NodeInputSchema(name: "opacity", kind: .float, min: 0, max: 1, step: 0.01)
        )
        XCTAssertEqual(whole.editedValue(0.37), .double(0.37))
        XCTAssertEqual(NumberFieldSpec.reading(cfg.value), "42.124")
        XCTAssertEqual(cfg.step, 0.5)
        XCTAssertEqual(cfg.editedValue(try XCTUnwrap(cfg.parse(" 6,275 "))), .double(6.275))
        XCTAssertEqual(cfg.editedValue(try XCTUnwrap(cfg.parse("−2.5"))), .double(-1))
        XCTAssertEqual(cfg.editedValue(cfg.value - cfg.step), .double(25))
        XCTAssertEqual(cfg.editedValue(0.1 + 0.2), .double(0.3))
        XCTAssertNil(cfg.parse("nan"))
        XCTAssertNil(cfg.parse("1e400"))
        XCTAssertNil(cfg.parse("1,3.7"))
        XCTAssertEqual(NumberControlRules.decimalPlaces(for: 0.25, isInteger: false), 2)
        XCTAssertEqual(NumberControlRules.decimalPlaces(for: 0.00001, isInteger: false), 5)
    }

    func testOfflineNumericRangesMatchCoreNodesUntilARealDefinitionArrives() {
        func spec(_ key: String, _ classType: String = "", _ integer: Bool = true) -> NumberFieldSpec {
            NumberControlRules.fieldSpec(inputKey: key, value: 1, isInteger: integer, schema: nil, classType: classType)
        }
        XCTAssertEqual(spec("steps", "KSampler").max, 10000)
        XCTAssertEqual(spec("advanced.cfg").max, 100)
        XCTAssertEqual(spec("strength_clip").editedValue(-24.13), .double(-24.13))
        XCTAssertEqual(spec("strength_model").step, 0.05)
        XCTAssertEqual(spec("width", "ImageScale").editedValue(0), .int(0))
        XCTAssertEqual(spec("height", "EmptySD3LatentImage").step, 16)
        XCTAssertEqual(spec("length", "WanImageToVideo").step, 4)
        XCTAssertEqual(spec("length", "MiniMaxH3ImageToVideo").min, 5)
        XCTAssertEqual(spec("batch_size").max, 4096)
        XCTAssertEqual(spec("frame_rate", "", false).step, 1)
        XCTAssertNil(spec("speed", "CustomNode").max)

        let oneSide = NumberControlRules.fieldSpec(
            inputKey: "steps", value: 0, isInteger: true,
            schema: NodeInputSchema(name: "steps", kind: .int, min: 20, step: 0.1)
        )
        XCTAssertEqual(oneSide.min, 20)
        XCTAssertEqual(oneSide.step, 1)
        XCTAssertNil(oneSide.max)
        XCTAssertEqual(oneSide.editedValue(16000), .int(16000))
        let malformed = NumberControlRules.fieldSpec(
            inputKey: "blur", value: 22, isInteger: false,
            schema: NodeInputSchema(name: "blur", kind: .float, min: 18, max: 8, step: .infinity)
        )
        XCTAssertEqual(malformed.editedValue(13.27), .double(13.27))
    }

    func testShapesRespectTheGridsOfBothSides() {
        typealias Size = NodeDimensionRules.Size
        let rules = NodeDimensionRules(
            width: NumberControlRules.fieldSpec(inputKey: "width", value: 832, isInteger: true,
                schema: NodeInputSchema(name: "width", kind: .int, min: 16, max: 2048, step: 16)),
            height: NumberControlRules.fieldSpec(inputKey: "height", value: 480, isInteger: true,
                schema: NodeInputSchema(name: "height", kind: .int, min: 32, max: 1024, step: 32))
        )
        XCTAssertEqual(rules.preset(width: 1024, height: 1280), Size(width: 816, height: 1024))
        XCTAssertEqual(rules.preset(width: 832, height: 480), Size(width: 832, height: 480))
        XCTAssertNil(Size(width: 0, height: 480).aspect)
    }

    func testDimensionEditorDoesNotExposeHiddenLinkedOrFractionalSizes() throws {
        let json = #"{"1":{"class_type":"EmptyImage","inputs":{"width":512,"height":640}}}"#
        let doc = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "ws", defaultTitle: "Canvas")
        var node = try XCTUnwrap(doc.nodes["1"])
        XCTAssertEqual(node.editableDimensions(schemas: [:]), .init(width: 512, height: 640))
        XCTAssertNil(node.editableDimensions(schemas: ["height": .init(name: "height", kind: .int, hidden: true)]))
        XCTAssertNil(node.editableDimensions(schemas: ["width": .init(name: "width", kind: .int, isSensitive: true)]))
        node.inputs["width"] = .int(0)
        XCTAssertEqual(node.inputSummary(schemas: [:]), "Auto × 640")
        XCTAssertEqual(NodeDimensionRules.Size(width: 1280, height: 0).summary, "1280 × Auto")
        XCTAssertEqual(NodeDimensionRules.Size(width: 0, height: 0).summary, "Auto size")
        XCTAssertEqual(node.inputSummary(schemas: ["height": .init(name: "height", kind: .int, hidden: true)]), "")
        node.inputs["width"] = .double(10.42)
        XCTAssertEqual(node.inputSummary(schemas: [:]), "")
        XCTAssertNil(node.editableDimensions(schemas: [:]))
        node.inputs["width"] = .link(nodeId: "2", outputIndex: 0)
        XCTAssertNil(node.editableDimensions(schemas: [:]))
    }

    func testUnboundedIntegerStepperEditsAreSafeAndFractionalTextIsInvalid() {
        let field = NumberControlRules.fieldSpec(
            inputKey: "count", value: Double(Int.max), isInteger: true,
            schema: NodeInputSchema(name: "count", kind: .int, min: Double(Int.min), max: Double(Int.max), step: 0)
        )
        XCTAssertNil(field.parse("12.3"))
        XCTAssertEqual(field.step, 1)
        XCTAssertEqual(field.editedValue(field.value), .int(PortalSeedEngine.maxSafeSeed))
        XCTAssertEqual(field.editedValue(-1e30), .int(-PortalSeedEngine.maxSafeSeed))
    }

    // MARK: - Workflow Parser, Subgraphs, Independent Pin & Bypass

    func testWorkflowParserAndBypassRewiring() throws {
        let json = """
        {
          "1": { "class_type": "CheckpointLoaderSimple", "_meta": { "title": "Load Checkpoint" }, "inputs": { "ckpt_name": "juggernautXL.safetensors" } },
          "2": { "class_type": "LoraLoader", "_meta": { "title": "Film Grain" }, "inputs": { "lora_name": "grain.safetensors", "strength_model": 0.6, "model": ["1", 0], "clip": ["1", 1] } },
          "10:1": { "class_type": "CLIPTextEncode", "_meta": { "title": "Positive Prompt" }, "inputs": { "text": "Snowy cabin", "clip": ["2", 1] } },
          "10:2": { "class_type": "KSampler", "_meta": { "title": "KSampler" }, "inputs": { "seed": 7, "steps": 20, "cfg": 6.5, "denoise": 1.0, "model": ["2", 0], "positive": ["10:1", 0] } }
        }
        """
        var doc = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "ws1", defaultTitle: "Cabin.json")
        XCTAssertEqual(doc.title, "Cabin")
        XCTAssertEqual(doc.nodes.count, 4)
        XCTAssertEqual(doc.nodes["10:1"]?.subgraphPrefix, "10")
        XCTAssertEqual(doc.promptNodeIDs, ["10:1"])
        XCTAssertEqual(doc.samplerNodeIDs, ["10:2"])
        XCTAssertEqual(doc.primarySeed, 7)

        // Pin and Bypass are completely independent
        doc.pinnedNodeIDs = ["10:1", "2"]
        doc.bypassedNodeIDs = ["2"]
        XCTAssertTrue(doc.pinnedNodeIDs.contains("2"))
        XCTAssertTrue(doc.bypassedNodeIDs.contains("2"))

        // Building executable prompt strips bypassed node "2" and rewires "10:2.model" -> ["1", 0]
        let (prompt, _) = ComfyWorkflowParser.buildExecutablePrompt(from: doc, randomizeSeeds: false)
        XCTAssertNil(prompt["2"])
        let sampler = prompt["10:2"] as? [String: Any]
        let inputs = sampler?["inputs"] as? [String: Any]
        let modelLink = inputs?["model"] as? [Any]
        XCTAssertEqual(modelLink?.first as? String, "1")
    }

    func testUIFormatWorkflowRejectedClearly() {
        let uiExport = """
        { "nodes": [{"id": 1}], "links": [] }
        """
        XCTAssertThrowsError(try ComfyWorkflowParser.parse(data: Data(uiExport.utf8), workspaceId: "ws1", defaultTitle: "Bad")) { err in
            XCTAssertTrue(err.localizedDescription.contains("API format"))
        }
    }

    // MARK: - ComfyUI Protocol Parsing & Secret Redaction

    func testWSFrameAndHistoryClassification() {
        let progressFrame = #"{"type":"progress","data":{"prompt_id":"p1","value":4,"max":10}}"#
        XCTAssertEqual(ComfyAPIClient.parseWSFrame(progressFrame), .progress(promptId: "p1", value: 4, max: 10, nodeId: nil))

        let interruptedHistory: [String: Any] = [
            "status": ["status_str": "error", "messages": [["execution_interrupted", ["prompt_id": "p1"]]]],
            "outputs": [:]
        ]
        XCTAssertEqual(ComfyAPIClient.classifyHistoryEntry(interruptedHistory), .interrupted)

        let leakedErrHistory: [String: Any] = [
            "status": [
                "status_str": "error",
                "messages": [["execution_error", ["exception_message": "Failed calling https://secret.host with Bearer sk-12345678"]]]
            ],
            "outputs": [:]
        ]
        if case .error(let fault) = ComfyAPIClient.classifyHistoryEntry(leakedErrHistory) {
            let msg = fault.message
            XCTAssertFalse(msg.contains("sk-12345678"))
            XCTAssertFalse(msg.contains("https://"))
        } else {
            XCTFail("Expected sanitized error")
        }
    }

    func testSavedNodeIndexMatchesIDsAndUsesTheSavedSeedModeWithoutExposingCredentials() {
        let sampler = WorkflowNode(
            id: "2", classType: "KSampler", title: "Portrait",
            inputs: ["noise_seed": .int(42), "steps": .int(16)], inputOrder: ["noise_seed", "steps"]
        )
        let note = WorkflowNode(
            id: "10", classType: "Note", title: "Details",
            inputs: ["text": .string("example token=demo-fixture")], inputOrder: ["text"]
        )
        var workflow = WorkflowDocument(
            id: "fixture", workspaceId: "ws", title: "Study", source: .imported,
            nodes: ["2": sampler, "10": note], pinnedNodeIDs: [], bypassedNodeIDs: [],
            randomizeSeedNodeIDs: ["2"], isFavorite: false, pinOrder: 0, isHidden: false, coverWorkId: nil, savedAt: Date()
        )
        XCTAssertEqual(WorkflowInspectionFormatter.matchingNodes(workflow, query: " "), ["2", "10"])
        for term in [" #2 ", "PORTrait", "ksamp"] {
            XCTAssertEqual(WorkflowInspectionFormatter.matchingNodes(workflow, query: term), ["2"])
        }
        XCTAssertEqual(WorkflowInspectionFormatter.matchingNodes(workflow, query: "fixture"), [])
        XCTAssertEqual(WorkflowInspectionFormatter.nodeSubtitle(workflow, nodeId: "10"), "Private")
        XCTAssertEqual(WorkflowInspectionFormatter.nodeSubtitle(workflow, nodeId: "2"), "Random · 16 steps")
        workflow.seedModes[PortalSeedEngine.seedModeKey(nodeId: "2", input: "noise_seed")] = false
        XCTAssertEqual(WorkflowInspectionFormatter.nodeSubtitle(workflow, nodeId: "2"), "Seed 42 · 16 steps")
        workflow.bypassedNodeIDs = ["2"]
        XCTAssertEqual(WorkflowInspectionFormatter.nodeSubtitle(workflow, nodeId: "2"), "Bypassed")
    }

    func testReadOnlyNodeInspectionDistinguishesLinksAndProtectsSensitiveInputs() {
        let source = WorkflowNode(id: "1", classType: "Text", title: "Source", inputs: [:], inputOrder: [])
        let values: [String: NodeValue] = [
            "model": .link(nodeId: "1", outputIndex: 0), "input": .string("fixture"), "provider.passphrase": .string("other"),
            "seed": .double(1.0e22), "cfg": .double(6.5), "url": .string("https://example.invalid/demo")
        ]
        let sample = WorkflowNode(
            id: "2", classType: "Sample", title: "Sample",
            inputs: values, inputOrder: ["model", "input", "provider.passphrase", "seed", "cfg", "url"]
        )
        let workflow = WorkflowDocument(
            id: "fixture", workspaceId: "ws", title: "Study", source: .imported, nodes: ["1": source, "2": sample],
            pinnedNodeIDs: [], bypassedNodeIDs: [], randomizeSeedNodeIDs: ["2"],
            isFavorite: false, pinOrder: 0, isHidden: false, coverWorkId: nil, savedAt: Date()
        )
        let fields = WorkflowInspectionFormatter.readOnlyEntries(
            workflow, nodeId: "2", schemas: ["input": NodeInputSchema(name: "input", kind: .string, isSensitive: true)]
        )
        let byKey = Dictionary(uniqueKeysWithValues: fields.map { ($0.key, $0) })
        XCTAssertEqual(fields.filter(\.linked).map(\.value), ["Source"])
        XCTAssertEqual(byKey["cfg"]?.label, "CFG")
        XCTAssertEqual(byKey["input"]?.value, "Private")
        XCTAssertEqual(byKey["provider.passphrase"]?.value, "Private")
        XCTAssertEqual(byKey["url"]?.value, "Media reference")
        XCTAssertTrue(byKey["seed"]?.value.hasPrefix("Random · ") == true)
    }

    func testSecretRedactorProtectsCredentials() {
        XCTAssertTrue(SecretRedactor.isSensitiveFieldName("api_key"))
        XCTAssertTrue(SecretRedactor.isSensitiveFieldName("authToken"))
        XCTAssertFalse(SecretRedactor.isSensitiveFieldName("steps"))
        XCTAssertEqual(SecretRedactor.sanitizedParameterDisplay(key: "text", value: .string("Bearer sk-abcdef123456")), "Private")
        XCTAssertEqual(SecretRedactor.sanitizedParameterDisplay(key: "steps", value: .int(20)), "20")
    }

    // MARK: - Workspace Isolation, Auto-Context Agent & Global Gallery Reuse

    @MainActor
    func testFreshInstallAndWorkspaceIsolationAndGlobalGalleryReuse() async throws {
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("ComfyPortalTest-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let store = AppStore(
            persistence: PortalPersistence(directory: tempDir),
            secrets: InMemorySecretStore()
        )

        // Fresh install MUST start with 0 workspaces, 0 workflows, 0 works (no fake demo data)
        XCTAssertTrue(store.workspaces.isEmpty)
        XCTAssertTrue(store.workflows.isEmpty)
        XCTAssertTrue(store.galleryWorks.isEmpty)

        // Create two offline workspaces
        let ws1 = try await store.createWorkspace(name: "Studio", hostInput: "127.0.0.1:19991", token: "tok-1", saveOfflineIfUnreachable: true)
        let ws2 = try await store.createWorkspace(name: "Film Lab", hostInput: "127.0.0.1:19992", token: nil, saveOfflineIfUnreachable: true)
        XCTAssertEqual(store.workspaces.count, 2)
        XCTAssertEqual(store.secrets.readSecret(account: KeychainStore.serverTokenAccount(connectionId: ws1.connectionId)), "tok-1")

        // Empty workspace Agent actions before any workflow is imported
        store.switchWorkspace(to: ws1.id)
        let conv1 = store.ensureActiveConversation(for: ws1.id)
        XCTAssertNil(store.automaticWorkflow(for: conv1))
        XCTAssertEqual(store.emptyChatActions(for: conv1), [.setup, .importWorkflow, .check, .models])

        // Import same-named Cabin into both Studio and Film Lab
        let sampleJSON = """
        {
          "2": { "class_type": "CLIPTextEncode", "_meta": { "title": "Positive Prompt" }, "inputs": { "text": "Cabin prompt" } },
          "5": { "class_type": "KSampler", "_meta": { "title": "KSampler" }, "inputs": { "seed": 7, "steps": 20, "cfg": 6.5 } }
        }
        """
        let wf1 = try store.importWorkflow(data: Data(sampleJSON.utf8), title: "Cabin")
        // After import, Studio's Agent automatically resolves Cabin without manual context picker!
        XCTAssertEqual(store.automaticWorkflow(for: conv1)?.id, wf1.id)
        XCTAssertEqual(store.emptyChatActions(for: conv1), [.setup, .run, .check, .models])

        // Film Lab still has 0 workflows -> Film Lab Agent MUST NOT leak Studio's Cabin!
        let conv2 = store.ensureActiveConversation(for: ws2.id)
        XCTAssertNil(store.automaticWorkflow(for: conv2))

        store.switchWorkspace(to: ws2.id)
        let wf2 = try store.importWorkflow(data: Data(sampleJSON.utf8), title: "Cabin")
        XCTAssertEqual(store.automaticWorkflow(for: conv2)?.id, wf2.id)
        XCTAssertNotEqual(wf1.id, wf2.id)

        // Add a work from Film Lab into Global Gallery, then switch back to Studio
        let fakeMedia = try store.persistence.saveMedia(data: Data([0x89, 0x50, 0x4E, 0x47]), preferredExtension: "png")
        let labWork = GalleryWork(
            id: UUID().uuidString,
            jobId: "job-lab",
            label: "Amber snow",
            kind: .image,
            localFilename: fakeMedia,
            serverFilename: "amber.png",
            width: 1024,
            height: 1280,
            createdAt: Date(),
            provenance: WorkProvenance(
                workspaceId: ws2.id,
                workspaceName: ws2.name,
                workspaceRemoved: false,
                workflowId: wf2.id,
                workflowTitle: wf2.title,
                origin: .agent,
                seed: 9042,
                steps: 24,
                cfg: 6.5,
                width: 1024,
                height: 1280
            ),
            frozenWorkflow: wf2
        )
        store.galleryWorks.insert(labWork, at: 0)

        // Switch to Studio: Global Gallery still contains Film Lab's work!
        store.switchWorkspace(to: ws1.id)
        XCTAssertEqual(store.galleryWorks.count, 1)
        XCTAssertEqual(store.galleryWorks.first?.provenance.summaryLine, "Film Lab · Cabin · Agent")

        // Cross-workspace copy creates a copy in Studio and NEVER auto-submits a job!
        let copied = store.copyWorkParametersToActiveWorkspace(labWork)
        XCTAssertEqual(copied?.workspaceId, ws1.id)
        XCTAssertEqual(store.jobs.count, 0)

        // Removing Film Lab preserves its Global Gallery work with Removed provenance!
        store.switchWorkspace(to: ws2.id)
        store.updateNodeInput(workflowId: wf2.id, nodeId: "2", inputKey: "text", value: .string("Latest cabin prompt"))
        for index in 1...45 {
            _ = try store.importWorkflow(data: Data(sampleJSON.utf8), title: "Archived \(index)")
        }
        store.removeWorkspace(workspaceId: ws2.id)
        let history = store.unifiedWorkflowHistory()
        XCTAssertGreaterThanOrEqual(history.count, 46)
        XCTAssertEqual(history.first(where: { $0.workflow.id == wf2.id })?.workflow.nodes["2"]?.inputs["text"], .string("Latest cabin prompt"))
        XCTAssertEqual(store.galleryWorks.count, 1)
        XCTAssertEqual(store.galleryWorks.first?.provenance.workspaceRemoved, true)
        XCTAssertEqual(store.galleryWorks.first?.provenance.summaryLine, "Film Lab (Removed) · Cabin · Agent")
    }

    @MainActor
    func testAppearancePreferredColorSchemeFollowsSystem() {
        XCTAssertNil(ComfyPortalApp.preferredColorScheme(for: .system))
        XCTAssertEqual(ComfyPortalApp.preferredColorScheme(for: .light), .light)
        XCTAssertEqual(ComfyPortalApp.preferredColorScheme(for: .dark), .dark)

        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("ComfyPortalAppearance-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }
        let store = AppStore(
            persistence: PortalPersistence(directory: tempDir),
            secrets: InMemorySecretStore()
        )
        XCTAssertEqual(store.appearance, .system)
    }

    func testHistoryFitsShortMeasuredGridsAndIgnoresLazyPlaceholders() {
        XCTAssertTrue(RunHistorySheetLayout.fitsContent(works: 5, days: 2, incomplete: 0))
        XCTAssertFalse(RunHistorySheetLayout.fitsContent(works: 165, days: 1, incomplete: 0))
        XCTAssertFalse(RunHistorySheetLayout.fitsContent(works: 4, days: 4, incomplete: 0))
        XCTAssertFalse(RunHistorySheetLayout.fitsContent(works: 1, days: 1, incomplete: 1))
        XCTAssertFalse(RunHistorySheetLayout.fitsContent(works: 0, days: 0, incomplete: 0))
        XCTAssertNil(RunHistorySheetLayout.shortDetent(body: 24, screen: 874))
        XCTAssertNil(RunHistorySheetLayout.shortDetent(body: .infinity, screen: 874))
        XCTAssertEqual(RunHistorySheetLayout.shortDetent(body: 188, screen: 874), .height(258))
        XCTAssertEqual(RunHistorySheetLayout.shortDetent(body: 480, screen: 874), .height(550))
        XCTAssertEqual(RunHistorySheetLayout.shortDetent(body: 520, screen: 667), RunHistorySheetLayout.extended)
    }

    func testCoverPlaceholderIsCachedPerAppearanceAndKeepsCoverAspect() {
        let dark1 = PortalCoverPlaceholder.uiImage(colorScheme: .dark)
        let dark2 = PortalCoverPlaceholder.uiImage(colorScheme: .dark)
        let light = PortalCoverPlaceholder.uiImage(colorScheme: .light)
        XCTAssertTrue(dark1 === dark2, "Static card and cover flight must share the exact cached UIImage instance")
        XCTAssertFalse(dark1 === light)
        XCTAssertEqual(dark1.size, CGSize(width: 640, height: 800))
        XCTAssertNotNil(dark1.pngData())
        XCTAssertNotEqual(dark1.pngData(), light.pngData())
    }

    @MainActor
    func testCard236HiddenDedupPowerLoraWidgetsAndOOMDiagnostic() {
        // 1. Hiding a server workflow must NOT duplicate it under hiddenServerOnlyFilenames
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let ws = Workspace(
            id: "ws-1",
            name: "Studio",
            connectionId: "conn-1",
            section: .workflows,
            recentWorkflowId: nil,
            activeConversationId: nil,
            createdAt: Date()
        )
        store.workspaces = [ws]
        var serverWf = WorkflowDocument(
            id: "wf-spare",
            workspaceId: ws.id,
            title: "Spare A",
            source: .server,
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
        serverWf.serverSync = ServerWorkflowSyncState(filename: "Spare A.json", base: nil, incoming: nil)
        store.workflows = [serverWf]

        store.toggleWorkflowHidden(serverWf.id)
        XCTAssertEqual(store.hiddenWorkflowCount(in: ws.id), 1)
        XCTAssertTrue(store.hiddenServerOnlyFilenames(in: ws.id).isEmpty, "Hidden local server workflow must not appear twice in Hidden server files")

        // Deleting a server workflow removes the local doc -> filename SHOULD appear once in hiddenServerOnlyFilenames
        store.recordHiddenServerFilename("Deleted.json", inWorkspaceId: ws.id)
        XCTAssertEqual(store.hiddenServerOnlyFilenames(in: ws.id), ["Deleted.json"])

        // 2. Power LoRA internal rgthree widget keys must be filtered from UI while regular inputs stay visible
        XCTAssertTrue(PortalPowerLora.isInternalWidgetKey("PowerLoraLoaderHeaderWidget", value: .object(["type": .string("PowerLoraLoaderHeaderWidget")])))
        XCTAssertTrue(PortalPowerLora.isInternalWidgetKey("➕ Add Lora", value: .string("")))
        XCTAssertTrue(PortalPowerLora.isInternalWidgetKey("+ Add Lora", value: .string("")))
        XCTAssertFalse(PortalPowerLora.isInternalWidgetKey("patch_strength", value: .double(0.5)))

        // 3. OOM diagnostic on img2img workflow without width/height/batch_size must not show bogus canvas fields
        let img2imgNode = WorkflowNode(
            id: "1",
            classType: "LoadImage",
            title: "Load Image",
            inputs: ["image": .string("photo.png")],
            inputOrder: ["image"]
        )
        let img2imgWf = WorkflowDocument(
            id: "wf-img2img",
            workspaceId: ws.id,
            title: "Edit Photo",
            source: .imported,
            nodes: ["1": img2imgNode],
            pinnedNodeIDs: ["1"],
            bypassedNodeIDs: [],
            randomizeSeedNodeIDs: [],
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: nil,
            savedAt: Date()
        )
        let img2imgDiag = AppStore.diagnoseFailure(errorText: "CUDA out of memory", workflow: img2imgWf)
        XCTAssertEqual(img2imgDiag.kind, .outOfMemory)
        XCTAssertNil(img2imgDiag.fieldName)
        XCTAssertNil(img2imgDiag.nodeId)

        // OOM diagnostic on txt2img workflow with EmptyLatentImage reports only real fields
        let latentNode = WorkflowNode(
            id: "5",
            classType: "EmptyLatentImage",
            title: "Empty Latent Image",
            inputs: ["width": .int(1024), "height": .int(1024), "batch_size": .int(2)],
            inputOrder: ["width", "height", "batch_size"]
        )
        let txt2imgWf = WorkflowDocument(
            id: "wf-txt2img",
            workspaceId: ws.id,
            title: "Canvas",
            source: .imported,
            nodes: ["5": latentNode],
            pinnedNodeIDs: ["5"],
            bypassedNodeIDs: [],
            randomizeSeedNodeIDs: [],
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: nil,
            savedAt: Date()
        )
        let txt2imgDiag = AppStore.diagnoseFailure(errorText: "CUDA out of memory", workflow: txt2imgWf)
        XCTAssertEqual(txt2imgDiag.kind, .outOfMemory)
        XCTAssertEqual(txt2imgDiag.nodeId, "5")
        XCTAssertEqual(txt2imgDiag.fieldName, "width / height / batch_size")

        // 4. Video duration formatter for Gallery & Results badges
        XCTAssertEqual(GalleryVideoPreview.durationLabel(65.0), "1:05")
        XCTAssertEqual(GalleryVideoPreview.durationLabel(0.4), "0:00")
        XCTAssertNil(GalleryVideoPreview.durationLabel(.nan))
    }

    // MARK: - Off-Main-Thread Persistence & High-Frequency Live State Isolation

    func testCard239PersistenceCoalescesDebouncedWritesAndFlushesWithoutLoss() {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-239-persist-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let persistence = PortalPersistence(directory: dir)
        let secrets = InMemorySecretStore()

        // 20 rapid debounced writes must coalesce into a single disk write when flushed.
        for i in 1...20 {
            var state = PortalPersistedState()
            state.activeWorkspaceId = "ws-\(i)"
            XCTAssertTrue(persistence.scheduleSaveState(state, debounceInterval: 0.35))
        }
        XCTAssertEqual(persistence.completedWriteCount, 0, "Debounced writes must not block synchronously on caller thread")

        // Flushing drains immediately with zero data loss and exactly 1 coalesced write.
        persistence.flushPendingSaves()
        XCTAssertEqual(persistence.completedWriteCount, 1)

        let coldReader = PortalPersistence(directory: dir)
        if case .loaded(let loaded) = coldReader.loadStateSafely(secrets: secrets) {
            XCTAssertEqual(loaded.activeWorkspaceId, "ws-20")
        } else {
            XCTFail("Expected cold-start load to recover the flushed state")
        }

        // Scheduling another write without manual flush must still be observed by a fresh reader
        // because loadStateSafely flushes any active instance for the same directory.
        var latest = PortalPersistedState()
        latest.activeWorkspaceId = "ws-99"
        XCTAssertTrue(persistence.scheduleSaveState(latest, debounceInterval: 0.5))

        let reader2 = PortalPersistence(directory: dir)
        if case .loaded(let loaded2) = reader2.loadStateSafely(secrets: secrets) {
            XCTAssertEqual(loaded2.activeWorkspaceId, "ws-99")
        } else {
            XCTFail("Expected fresh reader to auto-flush pending writes and read ws-99")
        }
    }

    func testReopenWaitsForAWriteAlreadyClaimedByTheBackgroundQueue() {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let writer = PortalPersistence(directory: dir, debounceInterval: 0)
        let secrets = InMemorySecretStore()
        var state = PortalPersistedState()
        // A large state takes longer to encode than creating the next reader.
        // A flush has to join the running write even after it left the debounce slot.
        state.forgottenHistoryKeys = (0..<4_096).map { "sample-history-key-\($0)" }
        for revision in 1...3 {
            state.activeWorkspaceId = "edit-\(revision)"
            XCTAssertTrue(writer.scheduleSaveState(state))
            let reader = PortalPersistence(directory: dir)
            guard case .loaded(let restored) = reader.loadStateSafely(secrets: secrets) else {
                return XCTFail("A fresh reader missed the background save")
            }
            XCTAssertEqual(restored.activeWorkspaceId, state.activeWorkspaceId)
            XCTAssertEqual(restored.forgottenHistoryKeys.count, state.forgottenHistoryKeys.count)
            XCTAssertEqual(writer.completedWriteCount, revision)
        }
    }

    func testCard239AsyncMediaSaveWritesOffMainThread() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-239-media-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let persistence = PortalPersistence(directory: dir)
        let payload = Data("comfy-portal-239-media-bytes".utf8)
        let filename = try await persistence.saveMediaAsync(data: payload, preferredExtension: "bin")
        let url = persistence.mediaURL(for: filename)
        let readBack = try Data(contentsOf: url)
        XCTAssertEqual(readBack, payload)
    }

    @MainActor
    func testCard239HighFrequencyLiveStateEmitsZeroAppStoreChanges() {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-239-live-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let persistence = PortalPersistence(directory: dir)
        let store = AppStore(persistence: persistence, secrets: InMemorySecretStore(), autoRecoverJobs: false)

        var conn = ServerConnection(
            id: "conn-239",
            name: "Studio",
            host: "127.0.0.1:8188",
            useSSL: false,
            online: true,
            gpuName: "RTX 4090",
            vramText: "24 GB",
            comfyVersion: "0.3.57",
            hasToken: false,
            revision: 1
        )
        conn.latencyMs = 12
        let ws = Workspace(
            id: "ws-239",
            name: "Studio",
            connectionId: conn.id,
            section: .workflows,
            recentWorkflowId: nil,
            activeConversationId: nil,
            createdAt: Date()
        )
        let samplerNode = WorkflowNode(
            id: "3",
            classType: "KSampler",
            title: "KSampler",
            inputs: ["steps": .int(20), "seed": .int(42)],
            inputOrder: ["steps", "seed"]
        )
        let wf = WorkflowDocument(
            id: "wf-239",
            workspaceId: ws.id,
            title: "Portrait",
            source: .imported,
            nodes: ["3": samplerNode],
            pinnedNodeIDs: ["3"],
            bypassedNodeIDs: [],
            randomizeSeedNodeIDs: [],
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: nil,
            savedAt: Date()
        )
        let job = GenerationJob(
            id: "job-239",
            promptId: "prompt-239",
            workspaceId: ws.id,
            connectionId: conn.id,
            connectionRevision: conn.revision,
            workflowId: wf.id,
            workflowTitle: wf.title,
            origin: .workflow,
            phase: .generating,
            progress: 0,
            downloadProgress: nil,
            stepValue: nil,
            stepMax: nil,
            completedNodes: 0,
            totalNodes: 3,
            queuePosition: nil,
            currentNodeId: "3",
            expectedCount: 2,
            savedWorkIds: [],
            missingOutputs: nil,
            failureDiagnostic: nil,
            errorMessage: nil,
            frozenWorkflow: wf,
            createdAt: Date()
        )
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = ws.id
        store.workflows = [wf]
        store.jobs = [job]

        var cancellables: Set<AnyCancellable> = []
        var appStoreChanges = 0
        var generationLiveChanges = 0
        var connectionLiveChanges = 0
        var agentLiveChanges = 0

        store.objectWillChange.sink { _ in appStoreChanges += 1 }.store(in: &cancellables)
        store.generationLive.objectWillChange.sink { _ in generationLiveChanges += 1 }.store(in: &cancellables)
        store.connectionLive.objectWillChange.sink { _ in connectionLiveChanges += 1 }.store(in: &cancellables)
        store.agentLive.objectWillChange.sink { _ in agentLiveChanges += 1 }.store(in: &cancellables)

        // 1. High-frequency Agent streaming tokens & busy flag -> 0 AppStore invalidations
        store.busyConversationIDs.insert("conv-239")
        var streamed = ""
        for idx in 1...50 {
            streamed += "tok\(idx) "
            store.streamingTextByConversation["conv-239"] = streamed
        }
        store.busyConversationIDs.remove("conv-239")
        store.streamingTextByConversation["conv-239"] = nil
        XCTAssertEqual(appStoreChanges, 0, "Agent streaming must emit 0 AppStore.objectWillChange events")
        XCTAssertGreaterThanOrEqual(agentLiveChanges, 50)

        // 2. Connection probe spinner & fluctuating latency -> 0 AppStore invalidations
        for ms in 10..<30 {
            store.checkingConnectionIDs.insert(conn.id)
            store.connectionLive.latencyMsByConnection[conn.id] = ms
            store.checkingConnectionIDs.remove(conn.id)
        }
        XCTAssertEqual(appStoreChanges, 0, "Connection health checks & latency ticks must emit 0 AppStore.objectWillChange events")
        XCTAssertGreaterThanOrEqual(connectionLiveChanges, 20)
        XCTAssertEqual(store.latencyMs(for: conn), 29)

        // 3. Generation WS queue status, sampling steps, and download ticks -> 0 AppStore invalidations
        var tracker = PortalRunProgressTracker(promptId: "prompt-239", nodeCount: 3)
        _ = tracker.apply(event: .started(promptId: "prompt-239"))
        _ = tracker.apply(event: .nodeExecuting(promptId: "prompt-239", nodeId: "3"))
        for step in 1...20 {
            store.liveQueueRemainingByConnection[conn.id] = (step % 3) + 1
            if tracker.apply(event: .progress(promptId: "prompt-239", value: step, max: 20, nodeId: "3")) {
                let structural = store.applyLiveTrackerUpdate(jobId: job.id, tracker: tracker, promptId: "prompt-239")
                XCTAssertFalse(structural)
            }
        }
        for pct in 1...20 {
            store.setLiveDownloadProgress(jobId: job.id, fraction: Double(pct) / 20.0)
        }
        XCTAssertEqual(appStoreChanges, 0, "High-frequency generation & download telemetry must emit 0 AppStore.objectWillChange events")
        XCTAssertGreaterThanOrEqual(generationLiveChanges, 20)

        let resolved = store.resolvedJob(job)
        XCTAssertEqual(resolved.currentNodeId, "3")
        XCTAssertEqual(resolved.stepValue, 20)
        XCTAssertEqual(resolved.stepMax, 20)
        XCTAssertEqual(resolved.progress, 1.0, accuracy: 0.001)
        XCTAssertEqual(resolved.downloadProgress ?? -1, 1.0, accuracy: 0.001)

        // Persisting via saveToDisk + flush preserves the latest live telemetry cleanly.
        store.saveToDisk()
        store.flushPersistence()
        if case .loaded(let persisted) = PortalPersistence(directory: dir).loadStateSafely(secrets: InMemorySecretStore()) {
            let savedJob = persisted.jobs.first { $0.id == job.id }
            XCTAssertEqual(savedJob?.stepValue, 20)
            XCTAssertEqual(savedJob?.downloadProgress ?? 0, 1.0, accuracy: 0.001)
            XCTAssertEqual(persisted.connections.first(where: { $0.id == conn.id })?.host, conn.host)
        } else {
            XCTFail("Expected flushed snapshot to preserve live telemetry")
        }
    }

    // MARK: - Network Reliability, ObjectInfo Cache, History Cache & Lifecycle Cleanup

    private func makeCard246MockSession() -> URLSession {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [Card246MockURLProtocol.self]
        return URLSession(configuration: cfg)
    }

    @MainActor
    func testCard246ExponentialBackoffAndUnreachableJobConvergence() async {
        // 1. Exponential backoff progression: 2s -> 4s -> 8s -> 16s -> 32s -> 60s -> 60s
        XCTAssertEqual(PortalNetworkBackoff.delaySeconds(forConsecutiveFailures: 0), 0, accuracy: 0.001)
        XCTAssertEqual(PortalNetworkBackoff.delaySeconds(forConsecutiveFailures: 1), 2, accuracy: 0.001)
        XCTAssertEqual(PortalNetworkBackoff.delaySeconds(forConsecutiveFailures: 2), 4, accuracy: 0.001)
        XCTAssertEqual(PortalNetworkBackoff.delaySeconds(forConsecutiveFailures: 3), 8, accuracy: 0.001)
        XCTAssertEqual(PortalNetworkBackoff.delaySeconds(forConsecutiveFailures: 4), 16, accuracy: 0.001)
        XCTAssertEqual(PortalNetworkBackoff.delaySeconds(forConsecutiveFailures: 5), 32, accuracy: 0.001)
        XCTAssertEqual(PortalNetworkBackoff.delaySeconds(forConsecutiveFailures: 6), 60, accuracy: 0.001)
        XCTAssertEqual(PortalNetworkBackoff.delaySeconds(forConsecutiveFailures: 9), 60, accuracy: 0.001)

        // 2. Unreachable server converges monitor loop cleanly to "Server unreachable" and supports later recovery.
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-246-backoff-\(UUID().uuidString)", isDirectory: true)
        defer {
            Card246MockURLProtocol.handler = nil
            try? FileManager.default.removeItem(at: dir)
        }

        var serverReachable = false
        var pollAttempts = 0
        let sampleImageData = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        Card246MockURLProtocol.handler = { req in
            guard let url = req.url else { throw URLError(.badURL) }
            if !serverReachable {
                pollAttempts += 1
                throw URLError(.cannotConnectToHost)
            }
            if url.path.hasPrefix("/history/") {
                let json = """
                {
                  "prompt-246": {
                    "status": { "completed": true, "status_str": "success" },
                    "outputs": {
                      "9": { "images": [{ "filename": "out.png", "subfolder": "", "type": "output" }] }
                    }
                  }
                }
                """
                let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(json.utf8))
            }
            if url.path.hasPrefix("/view") {
                let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "image/png"])!
                return (resp, sampleImageData)
            }
            let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
            return (resp, Data("{}".utf8))
        }

        let client = ComfyAPIClient(session: makeCard246MockSession())
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), comfyClient: client, autoRecoverJobs: false)
        store.unreachableJobTimeoutSeconds = 0.12
        store.pollFailureBackoffBaseSeconds = 0.02
        store.pollFailureBackoffCapSeconds = 0.06
        store.wsReconnectBackoffBaseSeconds = 0.05
        store.wsReconnectBackoffCapSeconds = 0.1

        let conn = ServerConnection(id: "c-246", name: "Studio", host: "127.0.0.1:18246", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "ws-246", name: "Studio", connectionId: conn.id, section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        let wf = WorkflowDocument(
            id: "wf-246", workspaceId: ws.id, title: "Portrait", source: .imported,
            nodes: [:], pinnedNodeIDs: [], bypassedNodeIDs: [], randomizeSeedNodeIDs: [],
            isFavorite: false, pinOrder: 0, isHidden: false, coverWorkId: nil, savedAt: Date()
        )
        let job = GenerationJob(
            id: "job-246", promptId: "prompt-246", workspaceId: ws.id, connectionId: conn.id, connectionRevision: conn.revision,
            workflowId: wf.id, workflowTitle: wf.title, origin: .workflow, phase: .generating, progress: 0,
            currentNodeId: nil, expectedCount: 1, savedWorkIds: [], frozenWorkflow: wf, createdAt: Date()
        )
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = ws.id
        store.workflows = [wf]
        store.jobs = [job]

        let emptyStream = AsyncStream<ComfyExecutionEvent> { $0.finish() }
        await store.monitorPromptUntilSettled(jobId: job.id, promptId: "prompt-246", connection: conn, token: nil, wsStream: emptyStream)

        let settled = try! XCTUnwrap(store.jobs.first(where: { $0.id == job.id }))
        XCTAssertEqual(settled.phase, .failed)
        XCTAssertTrue(settled.isServerUnreachable)
        XCTAssertEqual(PortalJobReadout(job: settled).title, "Server unreachable")
        XCTAssertFalse(store.connections[0].online)
        XCTAssertGreaterThanOrEqual(pollAttempts, 2)

        // 3. Server comes back online -> manual/automatic recoverJob retrieves finished output and restores connection online.
        serverReachable = true
        await store.recoverJob(job.id)
        let recovered = try! XCTUnwrap(store.jobs.first(where: { $0.id == job.id }))
        XCTAssertEqual(recovered.phase, .done)
        XCTAssertEqual(recovered.savedWorkIds.count, 1)
        XCTAssertTrue(store.connections[0].online)
    }

    @MainActor
    func testCard246ApiSuccessRestoresOfflineConnectionAndNoOpsWhenOnline() async {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-246-online-\(UUID().uuidString)", isDirectory: true)
        defer {
            Card246MockURLProtocol.handler = nil
            try? FileManager.default.removeItem(at: dir)
        }

        Card246MockURLProtocol.handler = { req in
            guard let url = req.url else { throw URLError(.badURL) }
            let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
            return (resp, Data("{\"queue_running\":[],\"queue_pending\":[]}".utf8))
        }

        let client = ComfyAPIClient(session: makeCard246MockSession())
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), comfyClient: client, autoRecoverJobs: false)
        let conn = ServerConnection(
            id: "c-246-on", name: "Studio", host: "127.0.0.1:18247", useSSL: false,
            online: false, hasToken: false, revision: 1,
            lastFailureReason: .timedOut, lastFailureMessage: "Timed out"
        )
        let ws = Workspace(id: "ws-246-on", name: "Studio", connectionId: conn.id, section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = ws.id

        await store.refreshQueue(workspaceId: ws.id)
        XCTAssertTrue(store.connections[0].online)
        XCTAssertNil(store.connections[0].lastFailureReason)
        XCTAssertNil(store.connections[0].lastFailureMessage)

        var changes = 0
        let bag = store.objectWillChange.sink { _ in changes += 1 }
        store.markConnectionReachable(conn.id, revision: conn.revision)
        XCTAssertEqual(changes, 0, "markConnectionReachable must no-op when already online")
        _ = bag
    }

    @MainActor
    func testCard246InactiveToActiveSkipsRefreshAndObjectInfoUsesTTLCache() async {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-246-fg-\(UUID().uuidString)", isDirectory: true)
        defer {
            Card246MockURLProtocol.handler = nil
            try? FileManager.default.removeItem(at: dir)
        }

        var objectInfoHits = 0
        Card246MockURLProtocol.handler = { req in
            guard let url = req.url else { throw URLError(.badURL) }
            if url.path == "/object_info" {
                objectInfoHits += 1
                let json = """
                {
                  "KSampler": {
                    "display_name": "KSampler",
                    "input": { "required": { "steps": ["INT", { "default": 20, "min": 1, "max": 100 }] } }
                  }
                }
                """
                let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(json.utf8))
            }
            let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
            return (resp, Data("{}".utf8))
        }

        let client = ComfyAPIClient(session: makeCard246MockSession())
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), comfyClient: client, autoRecoverJobs: false)
        let conn = ServerConnection(id: "c-246-obj", name: "Studio", host: "127.0.0.1:18248", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "ws-246-obj", name: "Studio", connectionId: conn.id, section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = ws.id

        // 1. Control Center / Notification Center (.inactive -> .active) MUST NOT trigger foreground refresh.
        store.handleScenePhaseChange(to: .inactive)
        store.handleScenePhaseChange(to: .active)
        XCTAssertEqual(store.foregroundRefreshCount, 0)

        // 2. Real background return (.background -> .inactive -> .active) triggers foreground refresh once.
        store.handleScenePhaseChange(to: .background)
        store.handleScenePhaseChange(to: .inactive)
        store.handleScenePhaseChange(to: .active)
        XCTAssertEqual(store.foregroundRefreshCount, 1)

        // 3. Concurrent readers join one in-flight request before the TTL cache fills.
        async let workflow: Void = store.loadObjectInfo(for: conn)
        async let editor: Void = store.loadObjectInfo(for: conn)
        _ = await (workflow, editor)
        await store.loadObjectInfo(for: conn)
        XCTAssertEqual(objectInfoHits, 1)
        XCTAssertNotNil(store.objectInfoByConnection[conn.id]?["KSampler"])

        await store.loadObjectInfo(for: conn, forceRefresh: true)
        XCTAssertEqual(objectInfoHits, 2)

        // A discarded editor must not send the new revision's token to an old address.
        store.connections[0].revision += 1
        await store.loadObjectInfo(for: conn, forceRefresh: true)
        XCTAssertEqual(objectInfoHits, 2)
    }

    @MainActor
    func testQuestionsNobodyAnsweredAreClosedWhenTheConversationLoads() throws {
        func tool(_ kind: AgentToolKind) -> AgentToolRequest {
            AgentToolRequest(kind: kind, title: "Read recent runs", detail: "Studio", workspaceId: "w", resolution: .pending)
        }
        func message(_ id: String) -> AgentMessage {
            AgentMessage(id: id, isUser: false, text: "", attachments: [], isError: false, createdAt: Date())
        }
        var chat = AgentConversation(
            id: "c", workspaceId: "w", title: "Agent", messages: [message("a"), message("b"), message("c")],
            draftText: "", pendingAttachments: [], updatedAt: Date()
        )
        chat.messages[0].editProposal = AgentEditProposal(workflowId: "x", workspaceId: "w", changes: [], resolution: .pending)
        chat.messages[1].toolRequest = tool(.readHistory)
        chat.messages[2].toolRequest = tool(.portal)
        let settled = chat.settled
        XCTAssertEqual(settled.messages[0].editProposal?.resolution, .declined)
        XCTAssertEqual(settled.messages[1].toolRequest?.resolution, .declined)
        // Tools of today can still be answered: a deletion waits for you.
        XCTAssertEqual(settled.messages[2].toolRequest?.resolution, .pending)
    }

    func testMarkdownReadsChineseBoldAndAddresses() {
        func bold(_ raw: String) -> [String] {
            let text = PortalMarkdown.renderedInline(raw)
            return text.runs.filter { $0.inlinePresentationIntent?.contains(.stronglyEmphasized) == true }.map { String(text[$0.range].characters) }
        }
        func plain(_ raw: String) -> String { String(PortalMarkdown.renderedInline(raw).characters) }
        XCTAssertEqual(bold("**重点：**内容，然后**第二处**。"), ["重点：", "第二处"])
        XCTAssertEqual(plain("**重点：**内容，然后**第二处**。"), "重点：内容，然后第二处。")
        XCTAssertEqual(bold("看**“引号”**后面"), ["“引号”"])
        XCTAssertEqual(plain("`a**b` 和 2 ** 3"), "a**b 和 2 ** 3")
        XCTAssertEqual(plain("一<br>二<br/>三 `<br>`"), "一\n二\n三 <br>")
        XCTAssertEqual(plain(#"C:\models\unet"#), #"C:\models\unet"#)

        for raw in ["见 https://a.com/x_y，下载", "**地址**：https://a.com/x_y。"] {
            let text = PortalMarkdown.renderedInline(raw)
            XCTAssertEqual(text.runs.compactMap(\.link).map(\.absoluteString), ["https://a.com/x_y"], raw)
        }
        XCTAssertEqual(PortalMarkdown.renderedInline("[文档](https://a.com/b)。").runs.compactMap(\.link).map(\.absoluteString), ["https://a.com/b"])
    }

    func testMarkdownBlocksOfAReply() {
        func parse(_ text: String) -> [PortalMarkdown.Block] { PortalMarkdown.parseBlocks(markdown: text, keepsLines: true) }
        XCTAssertEqual(parse("###### 六级 ##\n一\n二"), [.h4(0, "六级"), .paragraph(1, "一\n二")])
        XCTAssertEqual(PortalMarkdown.parseBlocks(markdown: "one\ntwo"), [.paragraph(0, "one two")])
        XCTAssertEqual(parse("- a\n    - b\n        - c\n- d"), [.bullet(0, 0, "a"), .bullet(1, 1, "b"), .bullet(2, 2, "c"), .bullet(3, 0, "d")])
        XCTAssertEqual(
            parse("1. a\n   more\n   - x\n2) b\n\n   later\n\nend"),
            [.numbered(0, 0, "1.", "a\nmore"), .bullet(1, 1, "x"), .numbered(2, 0, "2)", "b\nlater"), .paragraph(3, "end")]
        )
        XCTAssertEqual(parse("- [x] a\n- [ ] b"), [.bullet(0, 0, "☑ a"), .bullet(1, 0, "☐ b")])
        XCTAssertEqual(parse("> a\n> b"), [.quote(0, "a\nb")])
        XCTAssertEqual(parse("- - -"), [.divider(0)])
        XCTAssertEqual(parse("````md\n```\nx\n```\n````\n~~~\ny\n~~~"), [.code(0, "```\nx\n```"), .code(1, "y")])
        XCTAssertEqual(parse("- a\n  ```sh\n  ls\n    -l\n  ```"), [.bullet(0, 0, "a"), .code(1, "ls\n  -l")])
        XCTAssertEqual(
            parse("节点 | 值 | 数\n:-|-:|:-:\na\\|b | C:\\x\n文"),
            [.table(0, ["节点", "值", "数"], [["a|b", "C:\\x", ""]], [.leading, .trailing, .center]), .paragraph(1, "文")]
        )
        XCTAssertEqual(parse("a | b\n---"), [.paragraph(0, "a | b"), .divider(1)])
    }

    func testStreamingInlinePreviewLeavesCompletedAndLiteralMarkupIntact() {
        XCTAssertEqual(AgentInlinePreview.render("Try *"), "Try ")
        XCTAssertEqual(AgentInlinePreview.render("Try **"), "Try ")
        XCTAssertEqual(AgentInlinePreview.render("Try **diffuse"), "Try **diffuse**")
        XCTAssertEqual(AgentInlinePreview.render("Try **diffuse*"), "Try **diffuse**")
        XCTAssertEqual(AgentInlinePreview.render("Try **diffuse**"), "Try **diffuse**")
        XCTAssertEqual(AgentInlinePreview.render("Use `a**2"), "Use `a**2`")
        XCTAssertEqual(AgentInlinePreview.render("Use `a**2` for **x"), "Use `a**2` for **x**")
        XCTAssertEqual(AgentInlinePreview.render("Use 3 ** 2"), "Use 3 ** 2")
        XCTAssertEqual(AgentInlinePreview.render(#"Literal \**"#), #"Literal \**"#)
        XCTAssertEqual(AgentInlinePreview.render("固定 **种子"), "固定 **种子**")
    }

    @MainActor
    func testAgentReviewTracksSeedModesAndLinksWithoutCopyingInputsToMetadata() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let conn = ServerConnection(id: "c", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "ws", name: "Studio", connectionId: conn.id, section: .agent, recentWorkflowId: "wf", createdAt: Date())
        let node = WorkflowNode(id: "3", classType: "KSampler", title: "Sampler", inputs: [
            "seed": .int(123), "prompt": .string("A winter cabin"),
            "latent": .link(nodeId: "1", outputIndex: 0), "provider.api_key": .string("test-placeholder-value")
        ])
        let original = WorkflowDocument(
            id: "wf", workspaceId: ws.id, title: "Cabin", source: .imported, nodes: [node.id: node],
            pinnedNodeIDs: [], bypassedNodeIDs: [], randomizeSeedNodeIDs: [node.id],
            isFavorite: false, pinOrder: 0, isHidden: false, coverWorkId: nil, savedAt: Date()
        )
        var changed = original
        changed.nodes[node.id]?.inputs["latent"] = .link(nodeId: "1", outputIndex: 1)
        XCTAssertNotEqual(original.graphFingerprint, changed.graphFingerprint)
        let reloaded = try JSONDecoder().decode(WorkflowDocument.self, from: JSONEncoder().encode(original))
        XCTAssertEqual(original.graphFingerprint, reloaded.graphFingerprint)
        XCTAssertFalse(original.graphFingerprint.contains("winter cabin"))
        XCTAssertFalse(original.graphFingerprint.contains("test-placeholder-value"))
        let context = AgentService.buildSystemPrompt(workspace: ws, connection: conn, activeWorkflow: original, customPrompt: "")
        XCTAssertFalse(context.contains("test-placeholder-value"))
        XCTAssertTrue(context.contains("seed=Random"))
    }

    @MainActor
    func testStoppedStreamKeepsOnlyProviderTextAndIgnoresLateDeltas() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        store.workspaces = [Workspace(id: "w", name: "Studio", connectionId: "w", section: .agent,
                                      recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())]
        let id = store.ensureActiveConversation(for: "w").id
        for text in ["", "Use **warm"] {
            let turn = UUID()
            store.beginStreamingTurnForTesting(conversationId: id, turnID: turn)
            store.activeAgentRequests[id] = ("Help me", nil)
            store.updateConversationDraft(id, text: "Next question")
            store.publishAgentStreamingUpdate(conversationId: id, turnID: turn, partial: text)
            store.stopAgentTurn(conversationId: id)
            store.publishAgentStreamingUpdate(conversationId: id, turnID: turn, partial: "late reply")
            let chat = try XCTUnwrap(store.selectedConversation(in: "w"))
            XCTAssertEqual(chat.messages.last?.stopped, true)
            XCTAssertEqual(chat.messages.last?.text, text)
            XCTAssertEqual(chat.messages.last?.retryText, "Help me")
            XCTAssertEqual(chat.draftText, "Next question")
            XCTAssertNil(store.streamingTextByConversation[id])
            XCTAssertNil(store.activeAgentRequests[id])
        }
        store.flushPersistence()
    }

    @MainActor
    func testFollowUpsPreserveDraftAttachmentsAndPauseOnStopOrRelaunch() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let disk = PortalPersistence(directory: dir)
        let store = AppStore(persistence: disk, secrets: InMemorySecretStore(), autoRecoverJobs: false)
        store.workspaces = [Workspace(id: "w", name: "Studio", connectionId: "w", section: .agent,
                                      recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())]
        let id = store.ensureActiveConversation(for: "w").id
        store.beginStreamingTurnForTesting(conversationId: id, turnID: UUID())
        store.updateConversationDraft(id, text: "Keep the sky")
        store.steerAgentTurn(conversationId: id)
        let file = AgentAttachment(id: "ref", name: "Ref.txt", textPreview: "Alpine", isImage: false)
        store.updateConversationDraft(id, text: "Try the reference")
        store.addAttachment(file, to: id)
        store.enqueueAgentMessage(conversationId: id, stopCurrent: false)
        let initial = try XCTUnwrap(store.selectedConversation(in: "w"))
        XCTAssertEqual(initial.followUps.map(\.timing), [.nextStep, .afterReply])
        XCTAssertFalse(initial.isBlank)
        let queued = initial.followUps[1]
        store.changeDeliveryTime(queued.id, in: id)
        XCTAssertEqual(store.conversations[0].followUps[1].timing, .afterReply)
        store.updateConversationDraft(id, text: "Continue here")
        store.stopAgentTurn(conversationId: id)
        XCTAssertEqual(store.conversations[0].draftText, "Keep the sky\n\nContinue here")
        XCTAssertEqual(store.conversations[0].followUps, [queued])
        XCTAssertTrue(store.followUpTargets.isEmpty)
        store.flushPersistence()

        let second = AppStore(persistence: disk, secrets: InMemorySecretStore(), autoRecoverJobs: false)
        second.sendNextQueuedAgentMessage(conversationId: id)
        let restored = try XCTUnwrap(second.selectedConversation(in: "w"))
        XCTAssertEqual(restored.followUps, [queued])
        second.moveToDraft(queued.id, in: id)
        XCTAssertEqual(second.conversations[0].draftText, "Try the reference\n\nKeep the sky\n\nContinue here")
        XCTAssertEqual(second.conversations[0].pendingAttachments, [file])
        XCTAssertTrue(second.conversations[0].followUps.isEmpty)
        second.flushPersistence()
    }

    @MainActor
    func testAgentQueueHoldsForToolApprovalAndChangesOfDestination() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        store.workspaces = [Workspace(id: "w", name: "Studio", connectionId: "local", section: .agent,
                                      recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())]
        let id = store.ensureActiveConversation(for: "w").id
        let call = AgentToolCall(id: "read", name: "read_workflow", arguments: "{}")
        let exchange = AgentToolExchange(
            turnID: UUID(), configurationID: store.aiProvider.id, format: store.aiProvider.format,
            endpoint: store.aiProvider.endpoint, model: store.aiProvider.model, call: call
        )
        store.conversations[0].messages = [
            AgentMessage(id: "tool", isUser: false, text: "", attachments: [],
                         toolExchange: exchange, isError: false, createdAt: Date())
        ]
        store.busyConversationIDs.insert(id)
        store.updateConversationDraft(id, text: "Describe the attached image")
        store.enqueueAgentMessage(conversationId: id, stopCurrent: false)
        let item = try XCTUnwrap(store.conversations[0].followUps.first)
        store.changeDeliveryTime(item.id, in: id)
        XCTAssertEqual(store.conversations[0].followUps.first?.timing, .nextStep)
        store.busyConversationIDs.remove(id)
        store.sendNextQueuedAgentMessage(conversationId: id)
        XCTAssertEqual(store.conversations[0].messages.count, 1)
        XCTAssertNotNil(store.followUpTargets[item.id])
        store.conversations[0].messages[0].toolExchange?.continued = true
        store.connections = [ServerConnection(id: "local", name: "Changed", host: "127.0.0.1:8188",
                                              useSSL: false, online: true, hasToken: false, revision: 3)]
        store.sendNextQueuedAgentMessage(conversationId: id)
        XCTAssertEqual(store.conversations[0].messages.count, 1)
        XCTAssertEqual(store.conversations[0].followUps.first?.text, item.text)
        XCTAssertNil(store.followUpTargets[item.id])
        store.clearConversation(id)
        XCTAssertTrue(store.conversations[0].isBlank)
        store.flushPersistence()
    }

    func testAgentToolResultsKeepOriginalOrderAndExactModelNamesWhenSearching() {
        let names = ["Retouch.bin", "face/École_125_best.safetensors", "Sea.pt", "Face/Ecole_v03.pt"]
        let request = AgentToolRequest(
            kind: .portal, title: "Models", detail: "Studio", workspaceId: "server", resolution: .applied,
            resultText: names.joined(separator: "\n"), toolName: "server_models"
        )
        let output = AgentToolOutput(request: request)
        XCTAssertEqual(output.matches("\n"), [0, 1, 2, 3])
        XCTAssertEqual(output.matches("  ecole "), [1, 3])
        XCTAssertEqual(output.matches("Other"), [])
        XCTAssertEqual(output.lines, names)
    }

    func testLongAttachmentPreviewPreservesOriginalBytesAndCharacterBoundaries() {
        let dense = String(repeating: "🏔️海℉e\u{301}9007199254740990", count: 450)
        let lines = String(repeating: "🌅 Coast\r\n山与海\n", count: 390)
        for text in ["", "Short text", dense, lines] {
            let contents = AgentDocumentText(text: text)
            XCTAssertEqual(Array(contents.text.utf8), Array(text.utf8))
            XCTAssertEqual(contents.blocks.map { String(text[$0]) }.joined(), text)
            for index in contents.blocks.indices {
                let part = text[contents.blocks[index]]
                XCTAssertLessThanOrEqual(part.count, 2048)
                let displayed = contents.displayedBlock(index)
                XCTAssertEqual(displayed, contents.blocks[index].upperBound < text.endIndex && part.last?.isNewline == true
                               ? String(part.dropLast()) : String(part))
            }
        }
        XCTAssertTrue(AgentDocumentText(text: "Excerpt", previewOnly: true).previewOnly)
    }

    @MainActor
    func testAgentAttachmentBatchesKeepOrderTypeAndOriginalTarget() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let disk = PortalPersistence(directory: dir)
        let store = AppStore(persistence: disk, secrets: InMemorySecretStore(), autoRecoverJobs: false)
        store.workspaces = [Workspace(id: "w", name: "Studio", connectionId: "w", section: .agent,
                                      recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())]
        let target = store.ensureActiveConversation(for: "w")
        let image = UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).pngData { _ in }
        let json = dir.appendingPathComponent("Workflow.json")
        try Data("{}".utf8).write(to: json)
        let note = try AgentAttachmentPayload.file(at: json)
        let photo = try AgentAttachmentPayload.photo(image)
        XCTAssertThrowsError(try AgentAttachmentPayload.photo(Data("invalid".utf8)))
        XCTAssertEqual(photo.ext, "png")
        XCTAssertEqual(note.ext, "json")
        XCTAssertFalse(note.isImage)
        await store.importAgentAttachments(to: target.id, count: 2) { index in
            index == 0 ? note : photo
        }
        let items = try XCTUnwrap(store.conversations.first { $0.id == target.id }?.pendingAttachments)
        XCTAssertEqual(items.map(\.name), ["Workflow.json", "Photo.png"])
        XCTAssertEqual(store.selectedConversation(in: "w")?.id, target.id, "one conversation per server")
        XCTAssertEqual(try Data(contentsOf: disk.mediaURL(for: XCTUnwrap(items.last?.localFilename))), image)
        let expectedFiles = Set(items.compactMap(\.localFilename))

        await store.importAgentAttachments(to: target.id, count: AgentAttachment.limit) { _ in
            XCTFail("Too many files should be rejected before any downloads")
            return photo
        }
        await store.importAgentAttachments(to: target.id, count: 2) { index in
            if index == 1 { throw CocoaError(.fileReadCorruptFile) }
            return note
        }
        let syncFile = try await disk.saveMediaAsync(data: Data([0]))
        let written = try FileManager.default.contentsOfDirectory(atPath: disk.mediaDirectory.path)
        XCTAssertEqual(Set(written), expectedFiles.union([syncFile]))
        XCTAssertEqual(store.conversations.first { $0.id == target.id }?.pendingAttachments, items)

        await store.importAgentAttachments(to: target.id, count: 1) { _ in
            store.clearConversation(target.id)
            return photo
        }
        XCTAssertNil(store.agentLive.attachmentImports[target.id])
        XCTAssertEqual(store.conversations.first { $0.id == target.id }?.pendingAttachments, [])
        store.flushPersistence()
    }

    @MainActor
    func testGalleryMediaSurvivesUntilTheLastAgentReferenceIsRemoved() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let disk = PortalPersistence(directory: dir)
        let store = AppStore(persistence: disk, secrets: InMemorySecretStore(), autoRecoverJobs: false)
        store.workspaces = ["studio", "film"].map {
            Workspace(id: $0, name: $0, connectionId: $0, section: .agent, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        }
        let file = try disk.saveMedia(data: Data("local image".utf8))
        let url = disk.mediaURL(for: file)
        let image = AgentAttachment(id: "img", name: "Morning", localFilename: file, isImage: true)
        let photo = GalleryWork(
            id: "dawn", label: "Morning", kind: .image, localFilename: file, createdAt: Date(),
            provenance: .init(workspaceId: "studio", workspaceName: "Studio", workspaceRemoved: false,
                              workflowId: "wf", workflowTitle: "Cabin", origin: .workflow)
        )
        store.galleryWorks = [photo]
        let studio = store.ensureActiveConversation(for: "studio")
        let film = store.ensureActiveConversation(for: "film")
        store.addAttachment(image, to: studio.id)
        store.removeAttachment(image.id, from: studio.id)
        disk.flushPendingSaves()
        XCTAssertTrue(FileManager.default.fileExists(atPath: url.path))

        store.addAttachment(image, to: studio.id)
        store.addAttachment(image, to: film.id)
        store.deleteGalleryWorks(ids: [photo.id])
        store.clearConversation(studio.id)
        disk.flushPendingSaves()
        XCTAssertTrue(store.galleryWorks.isEmpty)
        XCTAssertTrue(FileManager.default.fileExists(atPath: url.path))

        store.busyConversationIDs.insert(film.id)
        store.enqueueAgentMessage(conversationId: film.id, stopCurrent: false)
        store.addAttachment(image, to: studio.id)
        store.clearConversation(studio.id)
        disk.flushPendingSaves()
        XCTAssertTrue(FileManager.default.fileExists(atPath: url.path))
        store.removeWorkspace(workspaceId: "film")
        store.dismissToast()
        // A subsequent write runs behind any queued media deletions.
        _ = try await disk.saveMediaAsync(data: Data([0]))
        XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))

        let outside = dir.appendingPathComponent("unrelated.txt")
        try Data("other".utf8).write(to: outside)
        disk.deleteMedia(filename: "../unrelated.txt")
        disk.deleteMedia(filename: "")
        disk.flushPendingSaves()
        XCTAssertTrue(FileManager.default.fileExists(atPath: outside.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: disk.mediaDirectory.path))
    }

    @MainActor
    func testAgentHasOneConversationPerServerAndItsDraftSurvivesSuspension() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("agent-draft-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let persistence = PortalPersistence(directory: dir)
        let store = AppStore(persistence: persistence, secrets: InMemorySecretStore(), autoRecoverJobs: false)
        store.workspaces = ["studio", "film"].map {
            Workspace(id: $0, name: $0, connectionId: $0, section: .agent, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        }

        XCTAssertNil(store.selectedConversation(in: "studio"))
        XCTAssertTrue(store.conversations.isEmpty)
        let cabin = store.ensureActiveConversation(for: "studio")
        XCTAssertEqual(store.ensureActiveConversation(for: "studio").id, cabin.id, "never a second conversation")
        store.updateConversationDraft(cabin.id, text: "Keep the light warm.")
        store.flushPersistence()

        let restored = AppStore(persistence: persistence, secrets: InMemorySecretStore(), autoRecoverJobs: false)
        XCTAssertEqual(restored.selectedConversation(in: "studio")?.id, cabin.id)
        XCTAssertEqual(restored.selectedConversation(in: "studio")?.draftText, "Keep the light warm.")
        let file = AgentAttachment(id: "note", name: "note.txt", textPreview: "Notes", isImage: false)
        restored.addAttachment(file, to: cabin.id)
        restored.sendAgentMessage(conversationId: cabin.id, overrideText: AgentStarter.models.rawValue)
        let messages = try XCTUnwrap(restored.selectedConversation(in: "studio"))
        XCTAssertEqual(messages.pendingAttachments, [file])
        XCTAssertEqual(messages.draftText, "Keep the light warm.")
        XCTAssertEqual(messages.messages.first?.attachments, [])

        // Each server has its own.
        XCTAssertNil(restored.selectedConversation(in: "film"))
        let other = restored.ensureActiveConversation(for: "film")
        XCTAssertTrue(other.isBlank)
        XCTAssertNotEqual(cabin.id, other.id)

        // Start over empties the server's conversation in place.
        restored.restartConversation(in: "studio")
        let fresh = try XCTUnwrap(restored.selectedConversation(in: "studio"))
        XCTAssertEqual(fresh.id, cabin.id)
        XCTAssertTrue(fresh.isBlank)
        XCTAssertEqual(restored.conversations.filter { $0.workspaceId == "studio" }.count, 1)
        restored.flushPersistence()
    }

    @MainActor
    func testCard246WorkflowHistoryCacheAndAgentStreamingThrottle() async {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-246-hist-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let conn = ServerConnection(id: "c-246-h", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "ws-246-h", name: "Studio", connectionId: conn.id, section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        let now = Date()
        let wf1 = WorkflowDocument(
            id: "wf-h1", workspaceId: ws.id, title: "Portrait", source: .imported,
            nodes: ["1": WorkflowNode(id: "1", classType: "KSampler", title: "KSampler", inputs: ["steps": .int(20)], inputOrder: ["steps"])],
            pinnedNodeIDs: ["1"], bypassedNodeIDs: [], randomizeSeedNodeIDs: [],
            isFavorite: false, pinOrder: 0, isHidden: false, coverWorkId: nil, savedAt: now
        )
        let wf2 = WorkflowDocument(
            id: "wf-h2", workspaceId: ws.id, title: "Portrait", source: .imported,
            nodes: ["1": WorkflowNode(id: "1", classType: "KSampler", title: "KSampler", inputs: ["steps": .int(30)], inputOrder: ["steps"])],
            pinnedNodeIDs: ["1"], bypassedNodeIDs: [], randomizeSeedNodeIDs: [],
            isFavorite: false, pinOrder: 0, isHidden: false, coverWorkId: nil, savedAt: now
        )
        store.connections = [conn]
        store.workspaces = [ws]
        store.workflows = [wf1, wf2]

        XCTAssertEqual(store.workflowHistoryCount, 2)
        XCTAssertEqual(store.workflowHistoryCacheRebuilds, 0)
        store.forgottenHistoryKeys.insert(wf2.effectiveHistoryKey)
        XCTAssertEqual(store.workflowHistoryCount, 1)
        store.forgottenHistoryKeys.removeAll()
        XCTAssertEqual(store.workflowHistoryCount, 2)
        XCTAssertEqual(store.workflowHistoryCacheRebuilds, 0)

        // 1. Repeated reads reuse cached snapshot (1 rebuild for 5 accesses).
        let snap1 = store.cachedWorkflowHistorySnapshot(excludingWorkspaceId: nil)
        for _ in 0..<4 {
            _ = store.cachedWorkflowHistorySnapshot(excludingWorkspaceId: nil)
        }
        XCTAssertEqual(store.workflowHistoryCacheRebuilds, 1)
        XCTAssertEqual(snap1.entries.count, 2)
        XCTAssertEqual(snap1.entries.map(\.id), snap1.entries.map(\.id).sorted())
        let days = WorkflowHistoryDay.groups(snap1.entries, calendar: .current)
        XCTAssertEqual(days.count, 1)
        XCTAssertEqual(days.first?.entries.map(\.id), snap1.entries.map(\.id))
        var historyCalendar = Calendar(identifier: .gregorian)
        historyCalendar.timeZone = TimeZone(secondsFromGMT: 8 * 3600)!
        let midnight = historyCalendar.startOfDay(for: now)
        func entryAt(_ id: String, _ time: TimeInterval) -> WorkflowHistoryEntry {
            WorkflowHistoryEntry(id: id, workflow: wf1, sourceWorkspaceName: ws.name,
                                 connectedWorkspaceNames: [ws.name], savedAt: midnight.addingTimeInterval(time), stamp: "A")
        }
        let dayEntries = [entryAt("c", 1), entryAt("b", 0), entryAt("a", -1)]
        let buckets = WorkflowHistoryDay.groups(dayEntries, calendar: historyCalendar)
        XCTAssertEqual(buckets.map { $0.entries.map(\.id) }, [["c", "b"], ["a"]])
        XCTAssertTrue(WorkflowHistoryDay.groups([], calendar: historyCalendar).isEmpty)

        // Mutating workflows invalidates the cache so the next read rebuilds once.
        store.workflows.removeLast()
        XCTAssertEqual(store.workflowHistoryCount, 1)
        let snap2 = store.cachedWorkflowHistorySnapshot(excludingWorkspaceId: nil)
        XCTAssertEqual(store.workflowHistoryCacheRebuilds, 2)
        XCTAssertEqual(snap2.entries.count, 1)

        // 2. Agent streaming throttle coalesces rapid SSE chunks and delivers the final chunk.
        store.agentStreamingThrottleNanoseconds = 60_000_000
        let conv = store.ensureActiveConversation(for: ws.id)
        let turnID = UUID()
        store.busyConversationIDs.insert(conv.id)
        var liveEmissions = 0
        let bag = store.agentLive.objectWillChange.sink { _ in liveEmissions += 1 }

        // Register turn via startStreamingTurn helper path or direct activeAgentTurn
        store.beginStreamingTurnForTesting(conversationId: conv.id, turnID: turnID)
        var text = ""
        for i in 1...40 {
            text += "w\(i) "
            store.publishAgentStreamingUpdate(conversationId: conv.id, turnID: turnID, partial: text)
        }
        XCTAssertLessThanOrEqual(liveEmissions, 2, "40 immediate chunks must be throttled, not published 40 times")
        try? await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertEqual(store.streamingTextByConversation[conv.id], text)
        _ = bag
    }

    @MainActor
    func testCard246WorkspaceSwitchAndRemoveCancelBackgroundTasks() {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-246-life-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let connA = ServerConnection(id: "c-A", name: "A", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        let connB = ServerConnection(id: "c-B", name: "B", host: "127.0.0.1:8189", useSSL: false, online: true, hasToken: false, revision: 1)
        let wsA = Workspace(id: "ws-A", name: "A", connectionId: connA.id, section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        let wsB = Workspace(id: "ws-B", name: "B", connectionId: connB.id, section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [connA, connB]
        store.workspaces = [wsA, wsB]
        store.activeWorkspaceId = wsA.id

        // 1. Switching workspace cancels the previous workspace's health observer.
        store.startVisibleConnectionObserver(for: wsA.id)
        XCTAssertTrue(store.hasActiveHealthObserver(for: wsA.id))
        store.switchWorkspace(to: wsB.id)
        XCTAssertFalse(store.hasActiveHealthObserver(for: wsA.id))

        // 2. Removing a workspace cancels both its health observer AND any in-flight Agent task.
        store.startVisibleConnectionObserver(for: wsB.id)
        let convB = store.ensureActiveConversation(for: wsB.id)
        let turnID = UUID()
        store.beginStreamingTurnForTesting(conversationId: convB.id, turnID: turnID)
        XCTAssertTrue(store.hasActiveHealthObserver(for: wsB.id))
        XCTAssertTrue(store.hasActiveAgentTask(for: convB.id))
        XCTAssertTrue(store.busyConversationIDs.contains(convB.id))

        store.removeWorkspace(workspaceId: wsB.id)
        XCTAssertFalse(store.hasActiveHealthObserver(for: wsB.id))
        XCTAssertFalse(store.hasActiveAgentTask(for: convB.id))
        XCTAssertFalse(store.busyConversationIDs.contains(convB.id))
        XCTAssertNil(store.streamingTextByConversation[convB.id])
    }
}
