import Combine
import XCTest
@testable import ComfyPortal

final class ComfyPortalNodeFidelityTests: XCTestCase {

    func testNavigationModelPreservesVersionsAndDoesNotTruncateByCharacterCount() {
        let title = HaloRunWorkbenchLogic.prettyModelBadgeLabel
        XCTAssertEqual(title("XL/Twilight v2.3 · studio sampler notes.safetensors"), "Twilight v2.3")
        XCTAssertEqual(title("Orchard-v3.1"), "Orchard-v3.1")
        XCTAssertEqual(title("Folder\\Comfy-Image-Training-Run-02-fp8.SAFETENSORS?token=abc"), "Comfy-Image-Training-Run-02-fp8")
        XCTAssertEqual(title("雾天的日出 | 修订版.ckpt"), "雾天的日出")
    }

    func testManualSigmaCountsPreserveRawTextAndHidePrivateSchedules() throws {
        let text = "1.0, 0.978453, 0.95418, 0.926626, 0.89508, 0.845148, 0.704534, 0.414568, 0"
        XCTAssertEqual(ManualSigmaSchedule(text).hint, "9 sigmas · 8 steps")
        XCTAssertEqual(ManualSigmaSchedule("1\n +.5").hint, "2 sigmas · 1 step")
        XCTAssertEqual(ManualSigmaSchedule("🔧 +1, -.5 | 0").count, 3)
        XCTAssertEqual(ManualSigmaSchedule("0..5").count, 0)
        XCTAssertEqual(ManualSigmaSchedule("").steps, 0)
        XCTAssertEqual(ManualSigmaSchedule("1").steps, 0)
        XCTAssertEqual(NodeTextInput(classType: "Other", key: "sigmas", schema: nil), .singleLine)
        XCTAssertEqual(NodeTextInput(classType: "ManualSigmas", key: "sigmas", schema: nil), .schedule)

        let json = #"{"1":{"class_type":"ManualSigmas","inputs":{"sigmas":"1, 0.5, 0"}}}"#
        let graph = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "test", defaultTitle: "Graph")
        let node = try XCTUnwrap(graph.nodes["1"])
        XCTAssertEqual(node.inputSummary(schemas: [:]), "3 sigmas · 2 steps")
        let hidden = NodeInputSchema(name: "sigmas", kind: .string, isSensitive: true)
        XCTAssertTrue(node.inputSummary(schemas: ["sigmas": hidden]).isEmpty)
        XCTAssertEqual(node.inputs["sigmas"], .string("1, 0.5, 0"))
    }

    func testSchemaFreeMultilineAndCheckpointAliasKeepTheirControls() {
        XCTAssertEqual(NodeTextInput(classType: "PrimitiveStringMultiline", key: "value", schema: nil), .multiline)
        XCTAssertEqual(NodeTextInput(classType: "PrimitiveString", key: "value", schema: nil), .singleLine)
        XCTAssertEqual(NodeTextInput(classType: "CLIPTextEncode", key: "text", schema: nil), .prompt)
        let key = "checkpoint_name"
        var node = WorkflowNode(id: "custom", classType: "CustomLoader", title: "Base model",
                                inputs: [key: .string("models/film.safetensors")], inputOrder: [key])
        XCTAssertEqual(node.pinnedModels(schemas: [:]).first?.descriptor.folders, ["checkpoints"])
        XCTAssertEqual(node.inputSummary(schemas: [:]), "film")
        XCTAssertTrue(node.pinnedModels(schemas: [key: .init(name: key, kind: .string, hidden: true)]).isEmpty)
        node.inputs[key] = .link(nodeId: "other", outputIndex: 0)
        XCTAssertTrue(node.pinnedModels(schemas: [:]).isEmpty)
        XCTAssertTrue(node.inputSummary(schemas: [:]).isEmpty)
    }

    @MainActor
    func testInlineTypingIsImmediatelyAvailableForGenerationAndPersistenceWithoutRebuildingTheApp() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let persistence = PortalPersistence(directory: dir)
        let secrets = InMemorySecretStore()
        let store = AppStore(persistence: persistence, secrets: secrets, autoRecoverJobs: false)
        let json = #"{"1":{"class_type":"CLIPTextEncode","inputs":{"text":"Sky"}}}"#
        let graph = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "test", defaultTitle: "Graph")
        store.workflows = [graph]
        store.openWorkflow(graph.id)
        let sessionID = try XCTUnwrap(store.activeRunSession?.id)
        var redraws = 0
        let observer = store.objectWillChange.sink { _ in redraws += 1 }
        defer { observer.cancel() }

        for text in ["S", "", "夕", "夕阳", "夕阳🪁"] {
            store.updateRunInput(sessionID: sessionID, nodeID: "1", key: "text", value: .string(text))
            XCTAssertEqual(store.activeRunSession?.document.nodes["1"]?.inputs["text"], .string(text))
            XCTAssertEqual(store.workflow(by: graph.id)?.nodes["1"]?.inputs["text"], .string(text))
        }
        store.flushPersistence()
        guard case .loaded(let saved) = persistence.loadStateSafely(secrets: secrets) else {
            return XCTFail("Typing must persist even when backgrounded before ending the edit")
        }
        XCTAssertEqual(saved.workflows.first?.nodes["1"]?.inputs["text"], .string("夕阳🪁"))
        XCTAssertEqual(redraws, 0)
        store.finishRunInputEditing()
        store.finishRunInputEditing()
        XCTAssertEqual(redraws, 1)

        // A late delegate callback from the previous editor cannot change a snapshot.
        store.activeRunSession = RunSessionDraft(
            id: "history", workspaceId: graph.workspaceId, sourceWorkflowId: graph.id,
            sourceWorkId: "saved", document: graph
        )
        XCTAssertEqual(redraws, 2)
        store.updateRunInput(sessionID: sessionID, nodeID: "1", key: "text", value: .string("late"))
        XCTAssertEqual(store.activeRunSession?.document.nodes["1"]?.inputs["text"], .string("Sky"))
        store.updateRunInput(sessionID: "history", nodeID: "1", key: "text", value: .string(""))
        XCTAssertEqual(store.activeRunSession?.document.nodes["1"]?.inputs["text"], .string(""))
        XCTAssertEqual(store.workflow(by: graph.id)?.nodes["1"]?.inputs["text"], .string("夕阳🪁"))
        XCTAssertEqual(redraws, 2)
        store.closeRunSession()
        store.finishRunInputEditing()
        XCTAssertEqual(redraws, 3)
        store.workflows[0].title = "Renamed"
        XCTAssertEqual(redraws, 4)
    }

    @MainActor
    func testRepeatingAValueUpdatesThePromptAndDiskBeforeRefreshingOtherViews() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let persistence = PortalPersistence(directory: dir)
        let secrets = InMemorySecretStore()
        let store = AppStore(persistence: persistence, secrets: secrets, autoRecoverJobs: false)
        let json = """
        {"1":{"class_type":"KSampler","inputs":{"steps":20,"cfg":6,"latent_image":["2",0]}},
         "2":{"class_type":"EmptyLatentImage","inputs":{"width":1024,"height":1024}}}
        """
        let graph = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "test", defaultTitle: "Graph")
        store.workflows = [graph]
        store.openWorkflow(graph.id)
        let id = try XCTUnwrap(store.activeRunSession?.id)
        var redraws = 0
        let observer = store.objectWillChange.sink { _ in redraws += 1 }
        defer { observer.cancel() }

        for n in 21...45 {
            XCTAssertTrue(store.updateRunInput(sessionID: id, nodeID: "1", key: "steps", value: .int(n)))
            XCTAssertEqual(store.workflow(by: graph.id)?.nodes["1"]?.inputs["steps"], .int(n))
        }
        XCTAssertTrue(store.updateRunInput(sessionID: id, nodeID: "1", key: "cfg", value: .double(6.5)))
        XCTAssertFalse(store.updateRunInput(sessionID: id, nodeID: "1", key: "cfg", value: .double(.infinity)))
        XCTAssertFalse(store.updateRunInput(sessionID: id, nodeID: "1", key: "steps", value: .string("7")))
        XCTAssertFalse(store.updateRunInput(sessionID: id, nodeID: "1", key: "latent_image", value: .int(0)))
        XCTAssertFalse(store.updateRunInput(sessionID: id, nodeID: "1", key: "removed", value: .int(8)))
        let draft = try XCTUnwrap(store.activeRunSession)
        let request = ComfyWorkflowParser.buildExecutablePrompt(from: draft.document)
        let sampler = try XCTUnwrap(request.prompt["1"] as? [String: Any])
        let inputs = try XCTUnwrap(sampler["inputs"] as? [String: Any])
        XCTAssertEqual(inputs["steps"] as? Int, 45)
        XCTAssertEqual(inputs["cfg"] as? Double, 6.5)
        store.flushPersistence()
        guard case .loaded(let saved) = persistence.loadStateSafely(secrets: secrets) else { return XCTFail("Missing edit") }
        XCTAssertEqual(saved.workflows.first?.nodes["1"]?.inputs["steps"], .int(45))
        XCTAssertEqual(saved.workflows.first?.nodes["1"]?.inputs["cfg"], .double(6.5))
        XCTAssertEqual(redraws, 0)
        store.finishRunInputEditing()
        XCTAssertEqual(redraws, 1)

        store.activeRunSession = RunSessionDraft(
            id: "draft", workspaceId: graph.workspaceId, sourceWorkflowId: graph.id, sourceWorkId: "old", document: graph
        )
        XCTAssertFalse(store.updateRunInput(sessionID: id, nodeID: "1", key: "steps", value: .int(99)))
        XCTAssertTrue(store.updateRunInput(sessionID: "draft", nodeID: "1", key: "steps", value: .int(24)))
        XCTAssertEqual(store.activeRunSession?.document.nodes["1"]?.inputs["steps"], .int(24))
        XCTAssertEqual(store.workflow(by: graph.id)?.nodes["1"]?.inputs["steps"], .int(45))
        store.closeRunSession()
        store.finishRunInputEditing()
        XCTAssertEqual(redraws, 3)
    }

    func testRunInputIndexPreservesPinOrderAndDisambiguatesAcrossWholeGraph() throws {
        let json = #"""
        {
          "11": { "class_type": "KSampler", "_meta": { "title": "Pass" }, "inputs": { "steps": 14 } },
          "2:10": { "class_type": "KSampler", "_meta": { "title": "Pass" }, "inputs": { "steps": 9 } },
          "2:3": { "class_type": "KSampler", "_meta": { "title": "Pass" }, "inputs": { "steps": 6 } },
          "2:3:7": { "class_type": "LoadImage", "_meta": { "title": "Source" }, "inputs": { "image": "ref.png" } },
          "1": { "class_type": "CLIPTextEncode", "_meta": { "title": "Prompt" }, "inputs": { "text": "" } }
        }
        """#
        var doc = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "test", defaultTitle: "Graph")
        XCTAssertEqual(doc.orderedNodeIDs, ["1", "2:3", "2:3:7", "2:10", "11"])
        doc.pinnedNodeIDs = ["2:10", "11", "1", "old", "11"]
        doc.bypassedNodeIDs = ["2"]
        let index = RunInputIndex(workflow: doc, schemas: [:], assets: [])
        XCTAssertEqual(index.cards.map(\.title), ["Pass · 2", "Pass · 3", "Prompt"])
        XCTAssertEqual(index.cards.map(\.id), ["2:10", "11", "1"])
        doc.pinnedNodeIDs = []
        XCTAssertTrue(RunInputIndex(workflow: doc, schemas: [:], assets: []).cards.isEmpty)
    }

    func testRunDirectoryKeepsGroupNamesAndNumberingWhileSearching() throws {
        let json = #"""
        {
          "7": { "class_type": "KSampler", "_meta": { "title": "Pass" }, "inputs": { "steps": 8 } },
          "71": { "class_type": "KSampler", "_meta": { "title": "Pass" }, "inputs": { "steps": 5 } },
          "101:1": { "class_type": "LoadImage", "inputs": { "image": "ref.png" } },
          "101:2": { "class_type": "KSampler", "_meta": { "title": "Pass" }, "inputs": { "steps": 12 } },
          "210:2": { "class_type": "KSampler", "_meta": { "title": "Pass" }, "inputs": { "steps": 3 } }
        }
        """#
        var doc = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "test", defaultTitle: "Graph")
        doc.groups = [
            WorkflowNodeGroup(id: "a", title: "Original", nodeIDs: ["71", "7", "missing", "71"]),
            WorkflowNodeGroup(id: "b", title: "Copy", nodeIDs: ["7"])
        ]
        doc.pinnedNodeIDs = ["7", "71", "71", "missing"]
        doc.bypassedNodeIDs = ["101"]
        let order = WorkflowNodeOrder(workflow: doc)
        let directory = RunNodeDirectory(doc, order: order)
        XCTAssertEqual(directory.groups.map(\.title), ["Original", "Subgraph · 1", "Subgraph · 2"])
        XCTAssertEqual(directory.groups.flatMap(\.nodeIDs), order.ids)
        XCTAssertEqual(directory.pinned, ["7", "71"])
        XCTAssertEqual(directory.bypassed, ["101:1": "101", "101:2": "101"])
        XCTAssertEqual(doc.resolvedNodeGroups.last?.title, "Subgraph #210")
        func matches(_ query: String) -> [String] {
            HaloRunWorkbenchLogic.filteredNodeIDs(in: doc, query: query, orderedIDs: order.ids,
                                                 titles: order.titles, groupNames: directory.groupNames)
        }
        XCTAssertEqual(matches("#7"), ["7"])
        XCTAssertEqual(matches("#101:"), ["101:1", "101:2"])
        XCTAssertEqual(matches(" original "), ["7", "71"])
        XCTAssertEqual(matches("pass · 3"), ["101:2"])
        XCTAssertEqual(matches("LoadImage"), ["101:1"])
        XCTAssertEqual(matches("Subgraph · 2"), ["210:2"])
    }

    func testSavedWorkflowUsesTheSameSourceNamesAndInputLabelsAsTheEditor() throws {
        let json = #"""
        {
          "7": { "class_type": "VAELoader", "_meta": { "title": "Loader" }, "inputs": { "vae_name": "vae.safetensors" } },
          "71": { "class_type": "VAELoader", "_meta": { "title": "Loader" }, "inputs": { "vae_name": "alt.safetensors" } },
          "83": { "class_type": "VAEDecode", "inputs": { "vae": ["71", 0] } }
        }
        """#
        let doc = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "test", defaultTitle: "Decode")
        XCTAssertEqual(WorkflowInspectionFormatter.matchingNodes(doc, query: "loader · 2"), ["71"])
        XCTAssertEqual(WorkflowInspectionFormatter.matchingNodes(doc, query: "#7"), ["7"])
        let input = try XCTUnwrap(WorkflowInspectionFormatter.readOnlyEntries(doc, nodeId: "83").first)
        XCTAssertEqual(input.label, "VAE")
        XCTAssertEqual(input.value, "Loader · 2")
        XCTAssertTrue(input.linked)
    }

    func testSavedNodeCaptionsAreDistinctAndChoiceNamesPreserveExactIDs() throws {
        XCTAssertNil(WorkflowInspectionFormatter.typeCaption("EmptyLatentImage", title: "Empty Latent Image"))
        XCTAssertNil(WorkflowInspectionFormatter.typeCaption("SAMPLE_KEY", title: "Sample key"))
        XCTAssertEqual(WorkflowInspectionFormatter.typeCaption("CLIPTextEncode", title: "Positive Prompt"), "CLIPTextEncode")
        let json = #"""
        {
          "1": { "class_type": "Sampler", "inputs": { "sampler_name": "dpmpp_2m", "steps": 28, "scheduler": "karras" } }
        }
        """#
        let doc = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "test", defaultTitle: "Saved")
        let fields = WorkflowInspectionFormatter.readOnlyEntries(doc, nodeId: "1")
        let sampler = try XCTUnwrap(fields.first { $0.key == "sampler_name" })
        XCTAssertEqual(sampler.display, "DPM++ 2M")
        XCTAssertEqual(sampler.value, "dpmpp_2m")
        XCTAssertEqual(fields.first { $0.key == "scheduler" }?.display, "Karras")
        XCTAssertEqual(fields.filter(\.numeric).map(\.id), ["steps"])
    }

    func testInputOrderIsStableWithRepeatedSchemaKeysAndLinks() {
        let node = WorkflowNode(
            id: "7", classType: "Custom", title: "Source",
            inputs: ["z": .int(1), "a": .string(""), "model": .link(nodeId: "1", outputIndex: 0), "steps": .int(14)],
            inputOrder: ["z", "model", "old", "z"]
        )
        let schema = ["model", "old", "a", "z", "a"]
        XCTAssertEqual(node.orderedInputKeys(includeLinks: false, schemaOrder: schema), ["z", "a", "steps"])
        XCTAssertEqual(node.orderedInputKeys(includeLinks: true, schemaOrder: schema), ["z", "model", "a", "steps"])
    }

    // MARK: - 1. Lossless JSON Objects & Arrays + Strict Link Classification

    func testArbitraryNestedObjectsAndArraysRoundTripLosslesslyWithoutFalseLinks() throws {
        let complexJSON = #"""
        {
          "1": {
            "class_type": "CheckpointLoaderSimple",
            "inputs": { "ckpt_name": "flux.safetensors" }
          },
          "2": {
            "class_type": "Power Lora Loader (rgthree)",
            "_meta": { "title": "Power LoRA" },
            "inputs": {
              "model": ["1", 0],
              "clip": ["1", 1],
              "lora_1": {
                "on": true,
                "lora": "film_grain.safetensors",
                "strength": 0.85,
                "strengthTwo": 0.65,
                "unknown_rgthree_meta": {"nested": [1, 2, 3]}
              },
              "dims_pair": [512, 512],
              "not_a_link_pair": ["nonexistent_node", 1],
              "tags": ["cinematic", "35mm"]
            }
          },
          "3": {
            "class_type": "SaveImage",
            "inputs": { "images": ["2", 0], "filename_prefix": "out" }
          }
        }
        """#

        let doc = try ComfyWorkflowParser.parse(data: Data(complexJSON.utf8), workspaceId: "w1", defaultTitle: "Complex")
        let loraNode = try XCTUnwrap(doc.nodes["2"])

        // True links to existing nodes stay .link
        XCTAssertEqual(loraNode.inputs["model"], .link(nodeId: "1", outputIndex: 0))
        XCTAssertEqual(loraNode.inputs["clip"], .link(nodeId: "1", outputIndex: 1))

        // 2-element int array [512, 512] MUST stay .array, NEVER .link or .null!
        XCTAssertEqual(loraNode.inputs["dims_pair"], .array([.int(512), .int(512)]))
        XCTAssertFalse(loraNode.inputs["dims_pair"]!.isLink)

        // 2-element [String, Int] whose first element is NOT a node in graph MUST stay .array!
        XCTAssertEqual(loraNode.inputs["not_a_link_pair"], .array([.string("nonexistent_node"), .int(1)]))
        XCTAssertFalse(loraNode.inputs["not_a_link_pair"]!.isLink)

        // Arbitrary string array stays .array
        XCTAssertEqual(loraNode.inputs["tags"], .array([.string("cinematic"), .string("35mm")]))

        // Nested Power LoRA object with unknown fields stays .object intact
        let loraObj = try XCTUnwrap(loraNode.inputs["lora_1"]?.objectValue)
        XCTAssertEqual(loraObj["on"], .bool(true))
        XCTAssertEqual(loraObj["lora"], .string("film_grain.safetensors"))
        XCTAssertEqual(loraObj["strength"], .double(0.85))
        XCTAssertEqual(loraObj["strengthTwo"], .double(0.65))
        XCTAssertEqual(loraObj["unknown_rgthree_meta"]?.objectValue?["nested"], .array([.int(1), .int(2), .int(3)]))

        // Codable persistence round-trip preserves everything
        let encoded = try JSONEncoder().encode(doc)
        let decoded = try JSONDecoder().decode(WorkflowDocument.self, from: encoded)
        XCTAssertEqual(decoded.nodes["2"]?.inputs, loraNode.inputs)

        // Executable prompt JSON emits exact nested objects & arrays (NEVER null!)
        let (prompt, _) = ComfyWorkflowParser.buildExecutablePrompt(from: decoded, randomizeSeeds: false)
        let promptNode2 = try XCTUnwrap(prompt["2"] as? [String: Any])
        let promptInputs = try XCTUnwrap(promptNode2["inputs"] as? [String: Any])
        let outLora = try XCTUnwrap(promptInputs["lora_1"] as? [String: Any])
        XCTAssertEqual(outLora["lora"] as? String, "film_grain.safetensors")
        XCTAssertEqual((outLora["unknown_rgthree_meta"] as? [String: Any])?["nested"] as? [Int], [1, 2, 3])
        XCTAssertEqual(promptInputs["dims_pair"] as? [Int], [512, 512])
        XCTAssertEqual((promptInputs["not_a_link_pair"] as? [Any])?.first as? String, "nonexistent_node")
    }

    // MARK: - 2. Power LoRA Stack Editor & Atomic Edit Deletion

    @MainActor
    func testNativeColorPickerRoundTripsNodeRGBValues() {
        for value in [0, 1, 0x802020, 0xD54732, 0x00FFFF, 0xFEDCBA, 0xFFFFFF] {
            XCTAssertEqual(PortalColorValue.integer(PortalColorValue.color(value)), value)
        }
    }

    func testPinnedModelInputsKeepBothEncodersAndExcludePrivateOrLinkedValues() {
        var node = WorkflowNode(
            id: "encoder", classType: "DualCLIPLoader", title: "Text encoders",
            inputs: ["clip_name1": .string("first"), "clip_name2": .string("second"), "type": .string("sdxl")],
            inputOrder: ["clip_name2", "clip_name1", "type"]
        )
        XCTAssertEqual(node.pinnedModels(schemas: [:]).map(\.key), ["clip_name2", "clip_name1"])
        let hidden = NodeInputSchema(name: "clip_name1", kind: .combo, hidden: true)
        XCTAssertEqual(node.pinnedModels(schemas: ["clip_name1": hidden]).map(\.key), ["clip_name2"])
        node.inputs["clip_name2"] = .link(nodeId: "first", outputIndex: 0)
        let sensitive = NodeInputSchema(name: "clip_name1", kind: .combo, isSensitive: true)
        XCTAssertTrue(node.pinnedModels(schemas: ["clip_name1": sensitive]).isEmpty)
    }

    func testPowerLoraChoiceKeepsTheTargetAndPreservesOtherLayerFields() throws {
        let add = ModelPickerRequest.powerLayer("lora_2", classType: "PowerLoraLoader", adding: true)
        XCTAssertNil(add.applying("None", to: nil))
        let layer = try XCTUnwrap(add.applying("Film grain", to: nil))
        XCTAssertNil(add.applying("Detail", to: layer))
        XCTAssertEqual(layer.objectValue?["strength"], .double(1))
        let edit = ModelPickerRequest.powerLayer("lora_2", classType: "PowerLoraLoader")
        XCTAssertEqual(edit.currentName(in: ["lora_2": layer]), "Film grain")
        XCTAssertNil(edit.applying("Clouds", to: nil))
        let previous = NodeValue.object([
            "on": .bool(false), "strength": .double(-0.5), "strengthTwo": .double(0.42),
            "lora": .string("Pastel"), "metadata": .string("preserved")
        ])
        let result = try XCTUnwrap(edit.applying("Clouds", to: previous))
        XCTAssertEqual(result.objectValue?["lora"], .string("Clouds"))
        XCTAssertEqual(result.objectValue?["strengthTwo"], .double(0.42))
        XCTAssertEqual(result.objectValue?["metadata"], .string("preserved"))
        XCTAssertEqual(result.objectValue?["on"], .bool(false))
    }

    @MainActor
    func testPowerLoraStackOrderAddRemovePatchAndUnknownKeyPreservation() throws {
        let rawInputs: [String: NodeValue] = [
            "lora_10": .object(["on": .bool(false), "lora": .string("ten.safetensors"), "strength": .double(0.4)]),
            "lora_2": .object(["on": .bool(true), "lora": .string("two.safetensors"), "strength": .double(0.9), "extra": .string("keep")]),
        ]
        let rows = PortalPowerLora.entries(from: rawInputs)
        XCTAssertEqual(rows.map(\.key), ["lora_2", "lora_10"], "lora_2 must sort before lora_10")
        XCTAssertEqual(PortalPowerLora.nextKey(in: rawInputs), "lora_11", "nextKey must be max+1 without reusing removed slots")

        let patched = PortalPowerLora.patchedObject(
            existing: rows[0].rawObject,
            on: false,
            lora: "updated.safetensors",
            strength: 0.75,
            strengthTwo: .some(0.5)
        )
        XCTAssertEqual(patched.objectValue?["extra"], .string("keep"), "Unknown fields in Power LoRA row must survive patching")
        XCTAssertEqual(patched.objectValue?["strengthTwo"], .double(0.5))

        // Verify AppStore.applyNodeEdits atomically removes deleted lora rows and adds new ones
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-214-lora-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let node = WorkflowNode(id: "5", classType: "PowerLoraLoader", title: "Power LoRA", inputs: rawInputs)
        let wf = WorkflowDocument(
            id: "wf-1", workspaceId: "w1", title: "LoRA Test", source: .imported,
            nodes: ["5": node], pinnedNodeIDs: ["5"], bypassedNodeIDs: [], randomizeSeedNodeIDs: [],
            isFavorite: false, pinOrder: 0, isHidden: false, coverWorkId: nil, savedAt: Date()
        )
        store.workflows = [wf]

        var nextDraft = rawInputs
        nextDraft.removeValue(forKey: "lora_10")
        nextDraft["lora_11"] = PortalPowerLora.newRowValue()

        let commit = store.applyNodeEdits(
            workflowId: "wf-1", isSnapshotDraft: false, nodeId: "5",
            initialValues: rawInputs, draftValues: nextDraft,
            initialRandomSeed: false, draftRandomSeed: false
        )
        if case .applied(let changed) = commit {
            XCTAssertTrue(changed.contains("lora_10"))
            XCTAssertTrue(changed.contains("lora_11"))
        } else {
            XCTFail("Expected .applied, got \(commit)")
        }
        XCTAssertNil(store.workflows[0].nodes["5"]?.inputs["lora_10"], "Removed LoRA layer must be deleted from workflow")
        XCTAssertNotNil(store.workflows[0].nodes["5"]?.inputs["lora_11"], "Added LoRA layer must be saved")
    }

    // MARK: - 3. DYNAMIC_COMBO, VHS Format Widgets, CustomCombo & Schema Metadata

    func testNumericBooleanAndMixedCombosKeepTheirJSONTypes() throws {
        let raw = #"""
        {"ScalarSelect":{"input":{"required":{
            "bits":[[8,16,32]],
            "ratio":["COMBO",{"options":[0.25,0.5,1.0]}],
            "invert":["COMBO",{"options":[false,true]}],
            "mixed":[["8",8,"true",true]],
            "file":[["A.safetensors","B.safetensors"]],
            "container":["COMFY_DYNAMICCOMBO_V3",{"options":[
              {"key":"web","inputs":{"required":{"depth":[[8,10]]}}}
            ]}]
        }}}}
        """#
        let schemas = try XCTUnwrap(ComfyWorkflowParser.parseObjectInfo(Data(raw.utf8))["ScalarSelect"])
        XCTAssertEqual(schemas["bits"]?.defaultValue, .int(8))
        XCTAssertEqual(schemas["ratio"]?.defaultValue, .double(0.25))
        XCTAssertEqual(schemas["invert"]?.options, ["false", "true"])
        XCTAssertEqual(schemas["invert"]?.defaultValue, .bool(false))
        XCTAssertNil(schemas["file"]?.scalarOptions)

        var inputs: [String: NodeValue] = [:]
        func select(_ key: String, _ title: String) {
            PortalDynamicInputs.select(title, for: key, classType: "ScalarSelect", schemas: schemas, inputs: &inputs)
        }
        select("bits", "32")
        select("ratio", "0.5")
        select("invert", "true")
        select("container", "web")
        XCTAssertEqual(inputs["container.depth"], .int(8))
        select("container.depth", "10")
        XCTAssertEqual(inputs["container.depth"], .int(10))
        XCTAssertEqual(inputs["bits"], .int(32))
        XCTAssertEqual(inputs["ratio"], .double(0.5))
        XCTAssertEqual(inputs["invert"], .bool(true))
        XCTAssertNil(PortalDynamicInputs.choices(
            classType: "ScalarSelect", key: "invert", schema: schemas["invert"], current: "true", inputs: inputs
        ))
        var custom = try XCTUnwrap(schemas["invert"])
        custom.customCombo = true
        XCTAssertEqual(PortalDynamicInputs.choices(
            classType: "ScalarSelect", key: "invert", schema: custom, current: "true", inputs: inputs
        ), ["false", "true"])
        let mixed = try XCTUnwrap(schemas["mixed"])
        for option in [NodeValue.int(8), .string("8"), .bool(true), .string("true")] {
            let title = try XCTUnwrap(mixed.choiceTitle(option))
            XCTAssertTrue(mixed.options.contains(title))
            select("mixed", title)
            XCTAssertEqual(inputs["mixed"], option)
        }
        let json = try JSONSerialization.data(withJSONObject: inputs.mapValues { $0.toJSONObject() })
        let decoded = try XCTUnwrap(JSONSerialization.jsonObject(with: json) as? [String: Any])
        XCTAssertEqual(NodeValue.fromJSONObject(decoded), .object(inputs))
    }

    func testDynamicComboVHSFormatWidgetsCustomComboAndSchemaMetadata() throws {
        let objectInfoJSON = #"""
        {
          "ResizeDynamic": {
            "display_name": "Dynamic Resize",
            "input": {
              "required": {
                "mode": ["COMFY_DYNAMICCOMBO_V3", {
                  "display_name": "Resize mode",
                  "tooltip": "Choose how to scale",
                  "options": [
                    { "key": "crop", "inputs": { "required": { "crop_scale": ["FLOAT", {"default": 1.2, "min": 0.5, "max": 4.0, "step": 0.1}] } } },
                    { "key": "pad", "inputs": { "required": { "pad_color": ["INT", {"default": 0, "min": 0, "max": 16777215, "display": "color"}] } } }
                  ]
                }],
                "use_gpu": ["BOOLEAN", {"default": true, "label_on": "GPU", "label_off": "CPU"}],
                "internal_id": ["STRING", {"default": "x", "hidden": true}],
                "sharpness": ["FLOAT", {"default": 0.5, "advanced": true}]
              }
            },
            "output": ["IMAGE"],
            "output_node": false
          },
          "VHS_VideoCombine": {
            "input": {
              "required": {
                "images": ["IMAGE"],
                "format": [["video/h264-mp4", "video/webm"], {
                  "formats": {
                    "video/h264-mp4": [
                      ["crf", "INT", {"default": 19, "min": 0, "max": 51}],
                      ["pix_fmt", ["yuv420p", "yuv420p10le"], {"default": "yuv420p"}]
                    ],
                    "video/webm": [
                      ["crf", "INT", {"default": 24, "min": 0, "max": 63}],
                      ["pix_fmt", ["yuv420p"], {"default": "yuv420p"}]
                    ]
                  }
                }]
              }
            },
            "output": ["VHS_FILENAMES"],
            "output_node": true
          }
        }
        """#

        let classes = ComfyWorkflowParser.parseObjectInfoClasses(Data(objectInfoJSON.utf8))
        let resizeCls = try XCTUnwrap(classes["ResizeDynamic"])
        XCTAssertEqual(resizeCls.displayName, "Dynamic Resize")
        XCTAssertEqual(resizeCls.inputs["mode"]?.displayName, "Resize mode")
        XCTAssertEqual(resizeCls.inputs["mode"]?.tooltip, "Choose how to scale")
        XCTAssertEqual(resizeCls.inputs["use_gpu"]?.labelOn, "GPU")
        XCTAssertEqual(resizeCls.inputs["use_gpu"]?.labelOff, "CPU")
        XCTAssertEqual(resizeCls.inputs["internal_id"]?.hidden, true)
        XCTAssertEqual(resizeCls.inputs["sharpness"]?.advanced, true)

        // Dynamic combo switch: crop -> pad clears mode.crop_scale and initializes mode.pad_color (display: color)
        var dynInputs: [String: NodeValue] = ["mode": .string("crop"), "mode.crop_scale": .double(1.5)]
        PortalDynamicInputs.applyDynamicComboChange(
            inputs: &dynInputs, comboKey: "mode", nextOption: "pad",
            children: resizeCls.inputs["mode"]?.dynamicChildren
        )
        XCTAssertNil(dynInputs["mode.crop_scale"], "Old option's dynamic child must be cleared")
        XCTAssertEqual(dynInputs["mode.pad_color"], .int(0))
        let resolvedPadColor = PortalDynamicInputs.resolveInputSpec(classSchemas: resizeCls.inputs, key: "mode.pad_color", inputs: dynInputs)
        XCTAssertEqual(resolvedPadColor?.displayHint, "color")

        // SaveVideo format fallback: mp4 + h264 -> webm falls back codec to auto
        var saveVidInputs: [String: NodeValue] = ["format": .string("mp4"), "format.codec": .string("h264")]
        PortalDynamicInputs.applyDynamicComboChange(
            inputs: &saveVidInputs, comboKey: "format", nextOption: "webm",
            children: nil, classType: "SaveVideo"
        )
        XCTAssertEqual(saveVidInputs["format.codec"], .string("auto"))

        // VHS_VideoCombine format widget switch: keeps compatible crf=19, replaces incompatible yuv420p10le -> yuv420p
        let vhsCls = try XCTUnwrap(classes["VHS_VideoCombine"])
        var vhsInputs: [String: NodeValue] = [
            "images": .link(nodeId: "1", outputIndex: 0),
            "format": .string("video/h264-mp4"),
            "crf": .int(19),
            "pix_fmt": .string("yuv420p10le"),
        ]
        PortalDynamicInputs.applyOptionWidgetChange(
            inputs: &vhsInputs, comboKey: "format", nextOption: "video/webm",
            widgets: try XCTUnwrap(vhsCls.inputs["format"]?.optionWidgets),
            ownInputKeys: Set(vhsCls.inputs.keys)
        )
        XCTAssertEqual(vhsInputs["crf"], .int(19), "Compatible shared widget value must be preserved")
        XCTAssertEqual(vhsInputs["pix_fmt"], .string("yuv420p"), "Incompatible widget value must reset to new format default")

        // CustomCombo option1/option2/option3 + index sync
        var ccInputs: [String: NodeValue] = [
            "choice": .string("alpha"),
            "index": .int(0),
            "option1": .string("alpha"),
            "option2": .string("beta"),
            "option3": .string("gamma"),
        ]
        XCTAssertEqual(PortalDynamicInputs.customComboOptions(from: ccInputs), ["alpha", "beta", "gamma"])
        PortalDynamicInputs.applyCustomComboChoice(inputs: &ccInputs, choice: "gamma")
        XCTAssertEqual(ccInputs["choice"], .string("gamma"))
        XCTAssertEqual(ccInputs["index"], .int(2))
    }

    // MARK: - 4. Sensitive Fields Masking

    func testNodeInputSummariesRespectHiddenFieldsAndCredentials() {
        var node = WorkflowNode(id: "a", classType: "CustomNode", title: "Prompt", inputs: ["text": .string("  Soft light  ")])
        XCTAssertEqual(node.inputSummary(schemas: [:]), "Soft light")
        XCTAssertTrue(node.inputSummary(schemas: ["text": .init(name: "text", kind: .string, hidden: true)]).isEmpty)
        XCTAssertTrue(node.inputSummary(schemas: ["text": .init(name: "text", kind: .string, isSensitive: true)]).isEmpty)
        node.inputs = ["image": .string("https://example.com/image?token=test")]
        XCTAssertTrue(node.inputSummary(schemas: [:]).isEmpty)
        node.inputs = ["width": .int(1024), "height": .int(1280)]
        XCTAssertEqual(node.inputSummary(schemas: [:]), "1024 × 1280")
        node.inputs = ["steps": .int(20), "cfg": .double(6.5)]
        XCTAssertEqual(node.inputSummary(schemas: [:]), "20 steps · CFG 6.5")
        XCTAssertEqual(node.inputSummary(schemas: ["cfg": .init(name: "cfg", kind: .float, hidden: true)]), "20 steps")
    }

    func testChoiceFieldsKeepUnknownValuesAndSaveDependentInputsTogether() {
        var inputs: [String: NodeValue] = [
            "choice": .string("old"), "index": .int(0),
            "option1": .string("slow"), "option2": .string("slow"), "option3": .string("fast")
        ]
        XCTAssertEqual(PortalDynamicInputs.choices(
            classType: "CustomCombo", key: "choice", schema: nil, current: "old", inputs: inputs
        ), ["old", "slow", "fast"])
        PortalDynamicInputs.select("fast", for: "choice", classType: "CustomCombo", schemas: [:], inputs: &inputs)
        XCTAssertEqual(inputs["choice"], .string("fast"))
        XCTAssertEqual(inputs["index"], .int(2))

        inputs = ["format": .string("mp4"), "format.codec": .string("h264"), "prefix": .string("study")]
        PortalDynamicInputs.select("webm", for: "format", classType: "SaveVideo", schemas: [:], inputs: &inputs)
        XCTAssertEqual(inputs["format"], .string("webm"))
        XCTAssertEqual(inputs["format.codec"], .string("auto"))
        XCTAssertEqual(inputs["prefix"], .string("study"))
        XCTAssertEqual(PortalDynamicInputs.choices(
            classType: "KSampler", key: "scheduler", schema: nil, current: "local", inputs: [:]
        )?.first, "local")
    }

    func testSamplersShowStepsAndGuidanceFirstAndFoldTheRest() {
        let node = WorkflowNode(
            id: "n", classType: "KSampler", title: "Base pass",
            inputs: ["seed": .int(42), "steps": .int(28), "cfg": .double(6.5),
                     "sampler_name": .string("dpmpp_2m"), "scheduler": .string("karras"), "denoise": .double(0.75),
                     "control_after_generate": .string("randomize"), "input": .link(nodeId: "1", outputIndex: 0)],
            inputOrder: ["seed", "sampler_name", "scheduler", "steps", "cfg", "denoise"]
        )
        let face = NodeFace(node: node, title: "Base pass", schemas: [:])
        XCTAssertEqual(face.blocks.first, .numbers(["steps", "cfg"]))
        guard case .more(let folded) = face.blocks.last else { return XCTFail("The rest folds into one line") }
        XCTAssertEqual(Set(folded), ["seed", "sampler_name", "scheduler", "denoise"])
        XCTAssertTrue(face.hasHeader)
        XCTAssertEqual(face.family, .other)
        XCTAssertEqual(NodeChoiceName.display("dpmpp_3m_sde_gpu", key: "sampler_name"), "DPM++ 3M SDE GPU")
        XCTAssertEqual(NodeChoiceName.display("custom_sampler", key: "sampler_name"), "custom_sampler")
        XCTAssertEqual(NodeChoiceName.display("euler", key: "filename"), "euler")
    }

    @MainActor
    func testChoiceSearchFindsStoredNamesAndMarksPaths() {
        let choice = NodeChoices.Option(id: "dpmpp_2m", title: "DPM++ 2M")
        XCTAssertTrue(choice.matches("DPM++"))
        XCTAssertTrue(choice.matches("dpmpp_"))
        XCTAssertTrue(choice.represents("DPM++ 2m"))
        XCTAssertTrue(choice.represents("dpmpp_2m"))
        XCTAssertFalse(choice.represents("DPM"))
        let filename = "模型/A_long_filename_日本語.safetensors"
        let wrapped = PortalMatchText.wrappingPath(filename)
        XCTAssertTrue(wrapped.contains("_\u{200B}long_"))
        XCTAssertEqual(wrapped.replacingOccurrences(of: "\u{200B}", with: ""), filename)
        let marked = PortalMatchText.highlightedPath(filename, query: "型/a_long")
        XCTAssertEqual(String(marked.characters), wrapped)
        let matches = marked.runs.filter { $0.foregroundColor != nil }
        XCTAssertEqual(matches.map { String(marked[$0.range].characters) }, ["型/\u{200B}A_\u{200B}long"])
    }

    func testAdvancedSamplerKeepsEveryInputReachableAndShortNodesFoldNothing() {
        let inputs: [String: NodeValue] = ["steps": .int(12), "cfg": .double(4.5),
            "noise_seed": .int(12), "scheduler": .string("normal"), "sampler_name": .string("euler"),
            "start_at_step": .int(4), "end_at_step": .int(7), "add_noise": .string("enable")]
        let sampler = WorkflowNode(id: "7", classType: "KSamplerAdvanced", title: "Refine", inputs: inputs)
        let face = NodeFace(node: sampler, title: "Refine", schemas: [:])
        XCTAssertEqual(face.blocks.first, .numbers(["steps", "cfg"]))
        let page = NodeFace.page(for: sampler, schemas: [:])
        let shown = (page.main + page.advanced).flatMap(\.keys)
        XCTAssertEqual(Set(shown), Set(inputs.keys))
        XCTAssertEqual(shown.count, inputs.count)
        let mix = WorkflowNode(id: "8", classType: "Mix", title: "Overlay",
                               inputs: ["opacity": .double(0.25), "layers": .int(3), "combine": .bool(false)])
        let all = NodeFace(node: mix, title: "Overlay", schemas: [:])
        XCTAssertEqual(all.hidden, 0)
        XCTAssertFalse(all.blocks.contains { if case .more = $0 { true } else { false } })
    }

    func testNodeTitlesReplaceSingletonLabelsAndServerLabelsStayReadable() {
        for field in ["Value", "String", "Text", "Seed", "Image", "Batch size"] {
            let caption = NodeFieldCaption(title: "Film grain", field: field, count: 1)
            XCTAssertFalse(caption.showsLabel)
            XCTAssertEqual(caption.name, "Film grain")
        }
        XCTAssertTrue(NodeFieldCaption(title: "Controls", field: "Value", count: 2).showsLabel)
        XCTAssertFalse(NodeFieldCaption(title: "Caption", field: "Text", count: 2, isPrimaryText: true).showsLabel)
        XCTAssertTrue(NodeFieldCaption(title: "Dual", field: "Global prompt", count: 2, isPrimaryText: true).showsLabel)
        let raw = NodeInputSchema(name: "sampler_name", kind: .combo, displayName: "sampler_name")
        XCTAssertEqual(PortalDynamicInputs.editorLabel(key: raw.name, classType: "Custom", spec: raw, inputs: [:]), "Sampler")
        let caption = NodeInputSchema(name: "f", kind: .float, displayName: "gpu_memory_limit")
        XCTAssertEqual(PortalDynamicInputs.parameterLabel(key: "f", spec: caption), "GPU memory limit")
        let local = NodeInputSchema(name: "f", kind: .float, displayName: "显存 (GB)")
        XCTAssertEqual(PortalDynamicInputs.parameterLabel(key: "f", spec: local), "显存 (GB)")
        let node = WorkflowNode(id: "n", classType: "PrimitiveFloat", title: "Denoise",
                                inputs: ["value": .double(0.5), "source": .link(nodeId: "p", outputIndex: 0), "other": .bool(true)])
        let face = NodeFace(node: node, title: "Denoise", schemas: ["other": .init(name: "other", kind: .bool, hidden: true)])
        XCTAssertTrue(face.isSingle)
        XCTAssertEqual(face.blocks, [.row("value")])
        XCTAssertFalse(face.hasHeader)
    }

    func testMultipleEncodersAndVAEStayIndependentAndKeepTheirLabels() {
        let keys = ["clip_name1", "clip_name2", "clip_name3", "clip_name4"]
        let node = WorkflowNode(
            id: "a", classType: "QuadrupleCLIPLoader", title: "Encoders",
            inputs: Dictionary(uniqueKeysWithValues: keys.map { ($0, NodeValue.string($0 + ".safetensors")) }),
            inputOrder: keys
        )
        let face = NodeFace(node: node, title: "Encoders", schemas: [:])
        XCTAssertEqual(face.blocks, keys.map(NodeFace.Block.file))
        XCTAssertEqual(face.family, .model)
        XCTAssertTrue(node.pinnedModels(schemas: [:]).allSatisfy { $0.descriptor.folders == ["text_encoders", "clip"] })
        XCTAssertEqual(face.hidden, 0)
        XCTAssertEqual(PortalDynamicInputs.editorLabel(key: "clip_name3", classType: node.classType, spec: nil, inputs: node.inputs),
                       "Text encoder 3")
        let vae = WorkflowNode(id: "b", classType: "VAELoader", title: "Decode", inputs: ["vae_name": .string("film.safetensors")])
        XCTAssertEqual(vae.pinnedModels(schemas: [:]).first?.descriptor.folders, ["vae"])
        XCTAssertEqual(vae.inputSummary(schemas: [:]), "film")
        let hidden = NodeInputSchema(name: "vae_name", kind: .combo, hidden: true)
        XCTAssertTrue(vae.inputSummary(schemas: ["vae_name": hidden]).isEmpty)
    }

    func testCardsShowBothPromptsAndExcludePrivateOrLinkedFieldsFromTextEditors() {
        var node = WorkflowNode(
            id: "node", classType: "CLIPTextEncodeSDXL", title: "Dual",
            inputs: ["text_g": .string("sky"), "text_l": .string("details"), "width": .int(512),
                     "height": .int(768), "input": .link(nodeId: "1", outputIndex: 0), "unused": .int(9)],
            inputOrder: ["width", "height", "text_g", "text_l"]
        )
        let hidden = NodeInputSchema(name: "unused", kind: .int, hidden: true)
        let face = NodeFace(node: node, title: "Dual", schemas: ["unused": hidden])
        XCTAssertEqual(face.blocks, [.prompt("text_g"), .prompt("text_l"), .size])
        node.inputs["text_l"] = .link(nodeId: "7", outputIndex: 0)
        let secured = NodeFace(node: node, title: "Dual", schemas: ["text_g": .init(name: "text_g", kind: .string, isSensitive: true)])
        XCTAssertFalse(secured.blocks.contains(.prompt("text_g")), "A secret must not be an inline prompt")
        XCTAssertFalse(PortalDynamicInputs.isVisible(
            classType: "AIOPromptEnhancer", key: "api_key", schema: nil,
            inputs: ["api_format": .string("comfy_local"), "api_key": .string("")]
        ))
    }

    func testAdvancedSamplingAndChannelChoicesUseServerValuesFirst() {
        func options(_ type: String, _ key: String, server: [String]? = nil) -> [String]? {
            PortalDynamicInputs.choices(
                classType: type, key: key, schema: server.map { .init(name: key, kind: .combo, options: $0) },
                current: "", inputs: [:]
            )
        }
        XCTAssertEqual(options("LoadImageMask", "channel"), ["alpha", "red", "green", "blue"])
        XCTAssertEqual(options("ImageToMask", "channel"), ["red", "green", "blue", "alpha"])
        XCTAssertEqual(options("LoadImageMask", "channel", server: ["opacity", "red"]), ["opacity", "red"])
        XCTAssertEqual(options("KSamplerAdvanced", "add_noise"), ["enable", "disable"])
        XCTAssertNil(options("CustomNode", "add_noise"))
        XCTAssertNil(options("CustomNode", "channel"))
        XCTAssertTrue(options("ImageScale", "upscale_method")?.contains("lanczos") == true)
        XCTAssertFalse(options("LatentUpscale", "upscale_method")?.contains("lanczos") == true)
    }

    func testSensitiveFieldsCoverSchemaExplicitNodesAndSignedURLs() {
        XCTAssertTrue(PortalDynamicInputs.isSensitiveField(classType: "OpenAICompatibleChat", key: "api_key", schema: nil))
        XCTAssertTrue(PortalDynamicInputs.isSensitiveField(classType: "AIOPromptEnhancer", key: "api_key", schema: nil))
        XCTAssertTrue(PortalDynamicInputs.isSensitiveField(classType: "CustomNode", key: "access_token", schema: nil))
        let explicitSchema = NodeInputSchema(name: "custom_key", kind: .string, isSensitive: true)
        XCTAssertTrue(PortalDynamicInputs.isSensitiveField(classType: "CustomNode", key: "custom_key", schema: explicitSchema))
        XCTAssertTrue(PortalDynamicInputs.isSensitiveField(
            classType: "LoadURL", key: "url", schema: nil,
            value: .string("https://cdn.example.com/a.png?X-Amz-Signature=deadbeef")
        ))
        XCTAssertTrue(PortalDynamicInputs.isSensitiveField(classType: "Custom", key: "provider.api_key", schema: nil))
        XCTAssertTrue(PortalDynamicInputs.isSensitiveField(
            classType: "Custom", key: "text", schema: nil, value: .string("Bearer sample")
        ))
        XCTAssertFalse(PortalDynamicInputs.isSensitiveField(classType: "KSampler", key: "steps", schema: nil))
    }

    // MARK: - 5. UI-Only Pruning, Schema-Aware Bypass, Subgraph Bypass & Pre-Submit Refusal

    @MainActor
    func testUiOnlyStrippingSchemaBypassSubgraphsAndPreSubmitRefusal() throws {
        let schemasJSON = #"""
        {
          "CheckpointLoaderSimple": { "input": { "required": { "ckpt_name": [["a.safetensors"]] } }, "output": ["MODEL", "CLIP", "VAE"], "output_node": false },
          "LoraLoader": { "input": { "required": { "model": ["MODEL"], "clip": ["CLIP"], "lora_name": [["x.safetensors"]] } }, "output": ["MODEL", "CLIP"], "output_node": false },
          "ImageFilter": { "input": { "required": { "image": ["IMAGE,MASK"] } }, "output": ["IMAGE"], "output_node": false },
          "SourceGen": { "input": { "required": { "model": ["MODEL"], "clip": ["CLIP"] } }, "output": ["IMAGE"], "output_node": false },
          "SaveImage": { "input": { "required": { "images": ["IMAGE"] }, "optional": { "extra_mask": ["MASK"] } }, "output": [], "output_node": true }
        }
        """#
        let classSchemas = ComfyWorkflowParser.parseObjectInfoClasses(Data(schemasJSON.utf8))

        let graphJSON = #"""
        {
          "1": { "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": "a.safetensors" } },
          "12:1": { "class_type": "LoraLoader", "inputs": { "model": ["1", 0], "clip": ["1", 1], "lora_name": "x.safetensors" } },
          "12:7:2": { "class_type": "LoraLoader", "inputs": { "model": ["12:1", 0], "clip": ["12:1", 1], "lora_name": "x.safetensors" } },
          "20": { "class_type": "SourceGen", "inputs": { "model": ["12:7:2", 0], "clip": ["12:7:2", 1] } },
          "21": { "class_type": "ImageFilter", "inputs": { "image": ["20", 0] } },
          "22": { "class_type": "SaveImage", "inputs": { "images": ["21", 0] } },
          "99": { "class_type": "Note", "inputs": { "text": "Desktop note" } },
          "100": { "class_type": "Mute / Bypass Relay (rgthree)", "inputs": {} }
        }
        """#

        var wf = try ComfyWorkflowParser.parse(data: Data(graphJSON.utf8), workspaceId: "w1", defaultTitle: "Subgraph Bypass")

        // 1. UI-only nodes (Note & rgthree Relay) stripped before queuing
        let (cleanPrompt, _) = ComfyWorkflowParser.buildExecutablePrompt(from: wf, classSchemas: classSchemas, randomizeSeeds: false)
        XCTAssertNil(cleanPrompt["99"], "Note must be stripped from queued prompt")
        XCTAssertNil(cleanPrompt["100"], "rgthree Relay must be stripped from queued prompt")
        XCTAssertNotNil(cleanPrompt["22"])

        // 2. Bypass whole subgraph "12" (covers 12:1 and 12:7:2) AND ImageFilter "21" (union type IMAGE,MASK!)
        wf.bypassedNodeIDs = ["12", "21"]
        let check = PortalBypassEngine.checkRunPrompt(workflow: wf, classSchemas: classSchemas)
        XCTAssertNil(PortalBypassEngine.runRefusal(check: check, workflow: wf, classSchemas: classSchemas))
        XCTAssertEqual(check.nodes["20"]?.inputs["model"], .link(nodeId: "1", outputIndex: 0), "Subgraph bypass must rewire MODEL to 1:0")
        XCTAssertEqual(check.nodes["20"]?.inputs["clip"], .link(nodeId: "1", outputIndex: 1), "Subgraph bypass must rewire CLIP to 1:1")
        XCTAssertEqual(check.nodes["22"]?.inputs["images"], .link(nodeId: "20", outputIndex: 0), "Union type IMAGE,MASK must pass through IMAGE")
        XCTAssertNil(check.nodes["12:1"])
        XCTAssertNil(check.nodes["12:7:2"])

        // 3. Preview bypassing CheckpointLoaderSimple ("1") -> warns required broken links
        let preview = PortalBypassEngine.previewBypass(
            nodes: PortalBypassEngine.withoutUiOnlyNodes(wf.nodes),
            bypassedKeys: [], key: "1", classSchemas: classSchemas
        )
        XCTAssertFalse(preview.dropped.filter(\.required).isEmpty, "Bypassing root loader must flag required dropped links")

        // 4. Bypassing the only output node ("22") -> pre-submit refusal blocks submission!
        wf.bypassedNodeIDs = ["22"]
        let noOutCheck = PortalBypassEngine.checkRunPrompt(workflow: wf, classSchemas: classSchemas)
        XCTAssertTrue(noOutCheck.noOutputs)
        let refusal = PortalBypassEngine.runRefusal(check: noOutCheck, workflow: wf, classSchemas: classSchemas)
        XCTAssertEqual(refusal?.title, "Can't queue this run")

        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-214-refuse-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let conn = ServerConnection(id: "c1", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "Studio", connectionId: "c1", section: .workflows, recentWorkflowId: wf.id, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = "w1"
        store.workflows = [wf]
        store.nodeClassSchemasByConnection["c1"] = classSchemas

        XCTAssertNil(store.submitGeneration(workflowId: wf.id), "submitGeneration must refuse when every output node is bypassed")
        XCTAssertTrue(store.jobs.isEmpty)
    }

    // MARK: - 6. Seed Defaults, Independent seed/noise_seed & Server Max Cap

    func testSeedDefaultsDualSeedIndependenceAndServerMaxCap() throws {
        let json = #"""
        {
          "1": { "class_type": "KSampler", "inputs": { "seed": 42, "steps": 20 } },
          "2": { "class_type": "KSamplerAdvanced", "inputs": { "noise_seed": 11 } },
          "3": { "class_type": "RandomNoise", "inputs": { "noise_seed": 22 } },
          "4": { "class_type": "Seed (rgthree)", "inputs": { "seed": 33 } },
          "5": { "class_type": "OpenAICompatibleChat", "inputs": { "seed": 44 } },
          "6": { "class_type": "DualSeedCustom", "inputs": { "seed": 100, "noise_seed": 200 } }
        }
        """#
        var doc = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "w1", defaultTitle: "Seeds")

        // Legacy 1089 defaults
        XCTAssertTrue(PortalSeedEngine.isSeedRandom(workflow: doc, nodeId: "1", inputKey: "seed"))
        XCTAssertTrue(PortalSeedEngine.isSeedRandom(workflow: doc, nodeId: "2", inputKey: "noise_seed"))
        XCTAssertTrue(PortalSeedEngine.isSeedRandom(workflow: doc, nodeId: "3", inputKey: "noise_seed"))
        XCTAssertTrue(PortalSeedEngine.isSeedRandom(workflow: doc, nodeId: "4", inputKey: "seed"))
        XCTAssertFalse(PortalSeedEngine.isSeedRandom(workflow: doc, nodeId: "5", inputKey: "seed"))
        XCTAssertFalse(PortalSeedEngine.isSeedRandom(workflow: doc, nodeId: "6", inputKey: "seed"))
        XCTAssertFalse(PortalSeedEngine.isSeedRandom(workflow: doc, nodeId: "6", inputKey: "noise_seed"))

        // Same node ("6"): keep seed Fixed (100) while setting noise_seed Random!
        doc.seedModes[PortalSeedEngine.seedModeKey(nodeId: "6", input: "seed")] = false
        doc.seedModes[PortalSeedEngine.seedModeKey(nodeId: "6", input: "noise_seed")] = true

        // Server max cap on node 1 (max = 500) & node 6 noise_seed (max = 500)
        let cappedSchemas: [String: [String: NodeInputSchema]] = [
            "KSampler": ["seed": NodeInputSchema(name: "seed", kind: .int, min: 0, max: 500)],
            "DualSeedCustom": ["noise_seed": NodeInputSchema(name: "noise_seed", kind: .int, min: 0, max: 500)],
        ]
        let (_, resolved) = ComfyWorkflowParser.buildExecutablePrompt(from: doc, objectInfo: cappedSchemas, randomizeSeeds: true)
        XCTAssertEqual(resolved.nodes["5"]?.inputs["seed"], .int(44), "OpenAICompatibleChat seed defaults Fixed")
        XCTAssertEqual(resolved.nodes["6"]?.inputs["seed"], .int(100), "Fixed seed on dual-seed node must stay 100")
        let n1Seed = try XCTUnwrap(resolved.nodes["1"]?.inputs["seed"]?.intValue)
        XCTAssertGreaterThanOrEqual(n1Seed, 1)
        XCTAssertLessThanOrEqual(n1Seed, 500, "Random seed must respect server schema.max cap")
        let n6Noise = try XCTUnwrap(resolved.nodes["6"]?.inputs["noise_seed"]?.intValue)
        XCTAssertGreaterThanOrEqual(n6Noise, 1)
        XCTAssertLessThanOrEqual(n6Noise, 500)
    }

    func testSeedModeKeepsExtensionDataAndRespectsBothBounds() throws {
        let json = #"""
        {
          "1": { "class_type": "KSampler", "inputs": { "seed": "8" } },
          "2": { "class_type": "Extension", "inputs": { "seed": {"preset": 1}, "noise_seed": 99 } },
          "3": { "class_type": "Extension", "inputs": { "seed": 5.4, "noise_seed": "001" } },
          "4": { "class_type": "KSampler", "inputs": { "seed": ["2", 0] } }
        }
        """#
        var doc = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "test", defaultTitle: "Seed")
        XCTAssertEqual(PortalSeedEngine.seedInputs(for: try XCTUnwrap(doc.nodes["2"])).map(\.input), ["noise_seed"])
        for id in ["3", "4"] {
            XCTAssertTrue(PortalSeedEngine.seedInputs(for: try XCTUnwrap(doc.nodes[id])).isEmpty)
        }
        PortalSeedEngine.setRandom(true, in: &doc, nodeId: "2", input: "noise_seed")
        let schema = [
            "KSampler": ["seed": NodeInputSchema(name: "seed", kind: .int, min: 101, max: 101)],
            "Extension": ["noise_seed": NodeInputSchema(name: "noise_seed", kind: .int, min: 4.1, max: 5.9)]
        ]
        let result = ComfyWorkflowParser.buildExecutablePrompt(from: doc, objectInfo: schema).resolvedWorkflow
        XCTAssertEqual(result.nodes["1"]?.inputs["seed"], .int(101))
        XCTAssertEqual(result.nodes["2"]?.inputs["noise_seed"], .int(5))
        XCTAssertEqual(result.nodes["2"]?.inputs["seed"], doc.nodes["2"]?.inputs["seed"])
        XCTAssertEqual(result.nodes["3"], doc.nodes["3"])
        XCTAssertEqual(result.nodes["4"], doc.nodes["4"])
        XCTAssertNil(PortalSeedEngine.parseFixedSeed("4", serverMin: 4.1, serverMax: 200))
        XCTAssertEqual(PortalSeedEngine.parseFixedSeed("5", serverMin: 4.1, serverMax: 200), 5)
        XCTAssertEqual(PortalSeedEngine.fixedSeedRange(serverMin: -.infinity, serverMax: 0), 0...0)
        XCTAssertEqual(PortalSeedEngine.fixedSeedRange(serverMin: .nan, serverMax: .infinity), 0...PortalSeedEngine.maxSafeSeed)
    }

    // MARK: - 7. RGB Color, ResolutionSelector & Nested Subgraph Tree

    func testResolutionFallbacksHonorLabelStyleAndRejectUnrepresentableSizes() {
        func options(_ value: String) -> [String]? {
            PortalResolutionSelector.fallback(classType: "ResolutionSelector", key: "aspect_ratio", current: .string(value))?.options
        }
        XCTAssertEqual(options("9:16")?.first, "1:1")
        XCTAssertEqual(options("9:16 (Portrait Widescreen)")?.first, "1:1 (Square)")
        XCTAssertNil(PortalResolutionSelector.fallback(classType: "Other", key: "multiple", current: .int(32)))
        XCTAssertEqual(PortalResolutionSelector.roundHalfEven(2.5 + 1e-11), 2)
        XCTAssertNil(PortalResolutionSelector.resolutionFor(aspectRatio: "1:1", megapixels: 1e300, multiple: 64))
        XCTAssertNil(PortalResolutionSelector.resolutionFor(aspectRatio: "1:1", megapixels: 1e32, multiple: 64))
        XCTAssertNil(PortalResolutionSelector.resolutionFor(aspectRatio: "16:0", megapixels: 1, multiple: 8))
        XCTAssertNil(PortalResolutionSelector.resolutionFor(aspectRatio: "4:3", megapixels: .infinity, multiple: 64))
        XCTAssertNil(PortalResolutionSelector.resolutionFor(aspectRatio: "4:3", megapixels: 1, multiple: Int.max))
        XCTAssertNil(NodeValue.double(.greatestFiniteMagnitude).intValue)
        XCTAssertEqual(NodeValue.double(42.6).intValue, 43)
    }

    func testColorHexResolutionSelectorAndNestedSubgraphTree() {
        XCTAssertEqual(PortalColorValue.colorIntToHex(0xFF8800), "#FF8800")
        XCTAssertEqual(PortalColorValue.parseHexColor("#f80"), 0xFF8800)
        XCTAssertEqual(PortalColorValue.parseHexColor("00ffaa"), 0x00FFAA)
        XCTAssertNil(PortalColorValue.parseHexColor("xyz"))

        // Python banker's rounding (round half to even)
        XCTAssertEqual(PortalResolutionSelector.roundHalfEven(2.5), 2)
        XCTAssertEqual(PortalResolutionSelector.roundHalfEven(3.5), 4)
        let res = PortalResolutionSelector.resolutionFor(aspectRatio: "16:9 (Widescreen)", megapixels: 1.0, multiple: 64)
        XCTAssertEqual(res?.width, 1344)
        XCTAssertEqual(res?.height, 768)

        // Nested subgraph tree sorting: 9 < 10 < 10:2 < 11, and 12:7:2 inside Subgraph 12 -> Subgraph 12:7
        XCTAssertTrue(PortalNodeTree.compareNodeIds("9", "10"))
        XCTAssertTrue(PortalNodeTree.compareNodeIds("10", "10:2"))
        XCTAssertTrue(PortalNodeTree.compareNodeIds("10:2", "11"))
        let nodes: [String: WorkflowNode] = [
            "1": WorkflowNode(id: "1", classType: "A", title: "Root", inputs: [:]),
            "12:1": WorkflowNode(id: "12:1", classType: "B", title: "Inner 1", inputs: [:]),
            "12:7:2": WorkflowNode(id: "12:7:2", classType: "C", title: "Deep", inputs: [:]),
        ]
        let tree = PortalNodeTree.buildNodeTree(from: nodes)
        XCTAssertEqual(tree.count, 2)
        if case .subgraph(let id, let children) = tree[1] {
            XCTAssertEqual(id, "12")
            XCTAssertEqual(children.count, 2)
            if case .subgraph(let nestedId, let grandChildren) = children[1] {
                XCTAssertEqual(nestedId, "12:7")
                XCTAssertEqual(grandChildren.count, 1)
            } else {
                XCTFail("Expected nested subgraph 12:7")
            }
        } else {
            XCTFail("Expected top-level subgraph 12")
        }
    }

    // MARK: - 8. Run Workbench Logic (Inline Sync, ×N Enqueue, Grouped Pin/Bypass, Hidden #id, Missing Media, Reset & History Reuse)

    @MainActor
    func testHaloRunWorkbenchInlineEditResetAndGroupedPinBypass() {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("halo-run-293-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)

        let conn = ServerConnection(id: "c-293", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "w-293", name: "Studio", connectionId: conn.id, section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        let nodes: [String: WorkflowNode] = [
            "1": WorkflowNode(id: "1", classType: "UNETLoader", title: "Load Diffusion Model", inputs: ["unet_name": .string("flux1-dev-fp8.safetensors")]),
            "2": WorkflowNode(id: "2", classType: "CLIPTextEncode", title: "Positive prompt", inputs: ["text": .string("warm dusk portrait")]),
            "3": WorkflowNode(id: "3", classType: "EmptyLatentImage", title: "Latent", inputs: ["width": .int(1024), "height": .int(1280), "batch_size": .int(2)]),
            "4": WorkflowNode(id: "4", classType: "KSampler", title: "KSampler", inputs: ["seed": .int(42), "steps": .int(20), "cfg": .double(3.5)]),
            "5": WorkflowNode(id: "5", classType: "LoadImage", title: "Face reference", inputs: ["image": .string("missing_face.png")]),
            "10:1": WorkflowNode(id: "10:1", classType: "ImageScale", title: "Upscale pass", inputs: ["width": .int(2048)])
        ]
        let groups = [
            WorkflowNodeGroup(id: "g-models", title: "Models", nodeIDs: ["1"]),
            WorkflowNodeGroup(id: "g-prompt", title: "Prompt", nodeIDs: ["2"])
        ]
        let wf = WorkflowDocument(
            id: "wf-293",
            workspaceId: ws.id,
            title: "Ember Portrait",
            source: .imported,
            nodes: nodes,
            pinnedNodeIDs: ["1", "2", "3", "4", "5"],
            bypassedNodeIDs: [],
            randomizeSeedNodeIDs: [],
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: nil,
            groups: groups,
            savedAt: Date()
        )
        store.connections = [conn]
        store.workspaces = [ws]
        store.workflows = [wf]
        store.activeWorkspaceId = ws.id

        // 1. Model badge inference & single-run Generate / Queue titles
        let badge = HaloRunWorkbenchLogic.inferredModelBadge(for: wf)
        XCTAssertEqual(badge.icon, .assets)
        XCTAssertEqual(badge.label, "flux1-dev-fp8")
        let hiddenModel = NodeInputSchema(name: "unet_name", kind: .string, isSensitive: true)
        XCTAssertEqual(HaloRunWorkbenchLogic.inferredModelBadge(
            for: wf, allSchemas: ["UNETLoader": ["unet_name": hiddenModel]]
        ).label, "Image")
        for (type, label) in [("PreviewAny", "Image"), ("WanImageToVideo", "Video"), ("SaveAudioMP3", "Audio"), ("VHS_VideoCombine", "Video")] {
            var other = wf
            other.nodes = ["1": WorkflowNode(id: "1", classType: type, title: type, inputs: [:])]
            XCTAssertEqual(HaloRunWorkbenchLogic.inferredModelBadge(for: other).label, label, type)
        }
        var bypassedGroup = wf
        bypassedGroup.nodes["10:1"]?.inputs["unet_name"] = .string("other.safetensors")
        bypassedGroup.bypassedNodeIDs = ["1", "10"]
        XCTAssertEqual(HaloRunWorkbenchLogic.inferredModelBadge(for: bypassedGroup).label, "Image")
        XCTAssertEqual(HaloRunWorkbenchLogic.generateButtonTitle(isSubmitting: false, isWorkflowBusy: false), "Generate")
        XCTAssertEqual(HaloRunWorkbenchLogic.generateButtonTitle(isSubmitting: false, isWorkflowBusy: true), "Queue")
        XCTAssertEqual(HaloRunWorkbenchLogic.generateButtonTitle(isSubmitting: true, isWorkflowBusy: false), "Submitting")
        XCTAssertEqual(HaloRunWorkbenchLogic.generateButtonTitle(isSubmitting: true, isWorkflowBusy: true), "Submitting")

        // 2. Hidden #id rule: never shown at rest or on text search; shown ONLY when query matches node ID
        XCTAssertFalse(HaloRunWorkbenchLogic.shouldShowNodeIdBadge(nodeId: "4", searchQuery: ""))
        XCTAssertFalse(HaloRunWorkbenchLogic.shouldShowNodeIdBadge(nodeId: "4", searchQuery: "KSampler"))
        XCTAssertTrue(HaloRunWorkbenchLogic.shouldShowNodeIdBadge(nodeId: "4", searchQuery: "4"))
        XCTAssertTrue(HaloRunWorkbenchLogic.shouldShowNodeIdBadge(nodeId: "4", searchQuery: "#4"))
        XCTAssertEqual(HaloRunWorkbenchLogic.filteredNodeIDs(in: wf, query: "#10:1"), ["10:1"])

        // 3. Inline editing sync + Reset baseline
        let originalSteps = wf.nodes["4"]!.inputs
        store.updateNodeInput(workflowId: wf.id, nodeId: "4", inputKey: "steps", value: .int(32))
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["4"]?.inputs["steps"], .int(32))
        let resetValues = HaloRunWorkbenchLogic.resetBaselineValues(for: "4", in: wf, fallbackInitial: originalSteps)
        XCTAssertEqual(resetValues["steps"], .int(20))

        // 4. Grouped Nodes Pin & Bypass stay strictly independent
        XCTAssertTrue(wf.resolvedNodeGroups.contains(where: { $0.title == "Models" }))
        XCTAssertTrue(wf.resolvedNodeGroups.contains(where: { $0.isSubgraph && $0.nodeIDs == ["10:1"] }))
        store.toggleBypassNode(workflowId: wf.id, nodeId: "4")
        XCTAssertTrue(store.workflow(by: wf.id)?.bypassedNodeIDs.contains("4") == true)
        XCTAssertTrue(store.workflow(by: wf.id)?.pinnedNodeIDs.contains("4") == true, "Bypass must never unpin")
        store.togglePinNode(workflowId: wf.id, nodeId: "4")
        XCTAssertFalse(store.workflow(by: wf.id)?.pinnedNodeIDs.contains("4") == true)
        XCTAssertTrue(store.workflow(by: wf.id)?.bypassedNodeIDs.contains("4") == true, "Unpin must never clear bypass")

        // 5. Missing server media detection for Run top warning card
        let schemas: [String: [String: NodeInputSchema]] = [
            "LoadImage": [
                "image": NodeInputSchema(name: "image", kind: .combo, min: nil, max: nil, step: nil, options: ["present_face.png"], defaultValue: nil)
            ]
        ]
        let missing = HaloRunWorkbenchLogic.missingMediaIssues(in: wf, allSchemas: schemas, cachedAssets: [])
        XCTAssertEqual(missing.count, 1)
        XCTAssertEqual(missing.first?.nodeId, "5")
        XCTAssertEqual(missing.first?.filename, "missing_face.png")

        // 6. ×N sequential enqueueing preserves EmptyLatentImage.batch_size untouched
        store.toggleBypassNode(workflowId: wf.id, nodeId: "4") // re-enable KSampler
        let submitted = store.submitWorkflowRuns(workflowId: wf.id, count: 3)
        XCTAssertEqual(submitted.count, 3)
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["3"]?.inputs["batch_size"], .int(2), "×N must never mutate batch_size")
        let snap = store.workspaceQueueSnapshot(workspaceId: ws.id)
        XCTAssertEqual(snap.activeCount, 3)
        XCTAssertEqual(snap.waitingCount(forWorkflowId: wf.id), 2)

        // 7. History Reuse restores parameters without creating any new generation job
        var frozen = wf
        frozen.nodes["4"]?.inputs["steps"] = .int(16)
        frozen.nodes["4"]?.inputs["seed"] = .int(9999)
        frozen.bypassedNodeIDs = ["10"]
        let modeKey = PortalSeedEngine.seedModeKey(nodeId: "4", input: "seed")
        store.workflows[0].seedModes[modeKey] = true
        store.workflows[0].randomizeSeedNodeIDs.insert("4")
        let work = GalleryWork(
            id: "gw-293",
            jobId: nil,
            label: "Ember Portrait",
            kind: .image,
            localFilename: "ember.png",
            createdAt: Date(),
            provenance: WorkProvenance(
                workspaceId: ws.id,
                workspaceName: ws.name,
                workspaceRemoved: false,
                workflowId: wf.id,
                workflowTitle: wf.title,
                origin: .workflow,
                seed: 9999,
                steps: 16,
                cfg: 3.5,
                width: 1024,
                height: 1280
            ),
            frozenWorkflow: frozen
        )
        let jobCountBefore = store.jobs.count
        XCTAssertTrue(store.reuseHistorySettings(from: work, into: wf.id))
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["4"]?.inputs["steps"], .int(16))
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["4"]?.inputs["seed"], .int(9999))
        XCTAssertFalse(PortalSeedEngine.isSeedRandom(workflow: store.workflows[0], nodeId: "4", inputKey: "seed"))
        XCTAssertFalse(store.workflows[0].randomizeSeedNodeIDs.contains("4"))
        XCTAssertTrue(store.workflows[0].bypassedNodeIDs.contains("10"))
        let revision = store.workflows[0].revision
        XCTAssertTrue(store.reuseHistorySettings(from: work, into: wf.id))
        XCTAssertEqual(store.workflows[0].revision, revision)
        XCTAssertEqual(store.jobs.count, jobCountBefore, "Reuse settings must never auto-run")
    }
}
