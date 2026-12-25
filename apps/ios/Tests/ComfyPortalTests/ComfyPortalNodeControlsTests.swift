import XCTest
@testable import ComfyPortal

/// The ruler, the way from prompt to prompt, LoRA stacks, picture formats and the plates that nodes stand on.
@MainActor
final class ComfyPortalNodeControlsTests: XCTestCase {
    private var wasManual = false

    override func setUp() async throws {
        wasManual = PortalClock.shared.isManual
        PortalClock.shared.isManual = true
    }

    override func tearDown() async throws {
        PortalClock.shared.advance(5)
        PortalClock.shared.isManual = wasManual
    }

    private func scale(_ key: String, _ value: Double, isInteger: Bool, _ schema: NodeInputSchema? = nil) -> NumberScale {
        NumberScale(name: key, spec: NumberControlRules.fieldSpec(
            inputKey: key, value: value, isInteger: isInteger, schema: schema
        ))
    }

    private func node(_ id: String, _ type: String, _ inputs: [String: NodeValue], title: String? = nil) -> WorkflowNode {
        WorkflowNode(id: id, classType: type, title: title ?? type, inputs: inputs)
    }

    private func workflow(_ nodes: [WorkflowNode], pinned: [String] = []) -> WorkflowDocument {
        WorkflowDocument(
            id: "w", workspaceId: "s", title: "Cabin", source: .imported, nodes: Dictionary(uniqueKeysWithValues: nodes.map { ($0.id, $0) }),
            pinnedNodeIDs: pinned, bypassedNodeIDs: [], randomizeSeedNodeIDs: [], isFavorite: false, pinOrder: 0, isHidden: false,
            coverWorkId: nil, savedAt: .now
        )
    }

    private func touch(_ phase: PortalPan.Phase, _ translation: CGFloat, velocity: CGFloat = 0) -> PortalPan.Touch {
        PortalPan.Touch(phase: phase, location: .zero, translation: translation, velocity: velocity)
    }

    // MARK: Scale

    func testRulerTicksAreWorthWhatAHandWantsAndReachTheRealLimits() {
        let cfg = scale("cfg", 6.5, isInteger: false, .init(name: "cfg", kind: .float, min: 0, max: 100, step: 0.1))
        XCTAssertEqual(cfg.step, 0.5)
        XCTAssertEqual(cfg.usual, 1...15)
        XCTAssertEqual(cfg.limits, 0...200)
        XCTAssertEqual(cfg.value(at: cfg.position(of: 6.5) + 1.4), 7)
        XCTAssertEqual(cfg.value(at: 9999), 100)
        XCTAssertEqual(cfg.value(at: -9999), 0)
        // A value between two ticks lands on the next one, never past it.
        XCTAssertEqual(cfg.stepped(6.3, by: 1), 6.5)
        XCTAssertEqual(cfg.stepped(6.3, by: -1), 6)
        XCTAssertEqual(cfg.stepped(6.5, by: 1), 7)
        XCTAssertEqual(cfg.stepped(100, by: 1), 100)
        XCTAssertEqual(cfg.reading(7), "7.0")
        XCTAssertEqual(cfg.reading(6.35), "6.35")
        XCTAssertEqual(cfg.label(at: 4), "2")
        XCTAssertNil(cfg.label(at: 5))
        XCTAssertEqual(cfg.share(of: 8), 0.5)
        XCTAssertEqual(cfg.share(of: 60), 1)
    }

    func testRulerNeverStopsBetweenTwoValuesTheServerAccepts() {
        let latent = scale("width", 1024, isInteger: true, .init(name: "width", kind: .int, min: 16, max: 16384, step: 8))
        XCTAssertEqual(latent.step, 16)
        XCTAssertEqual(latent.stepped(1024, by: 1), 1040)
        let coarse = scale("width", 1024, isInteger: true, .init(name: "width", kind: .int, min: 64, max: 4096, step: 64))
        XCTAssertEqual(coarse.step, 64)
        XCTAssertEqual(coarse.stepped(1000, by: 1), 1024)

        // Frame counts of 1, 5, 9 stay on their grid.
        let frames = scale("length", 81, isInteger: true, .init(name: "length", kind: .int, min: 1, max: 16384, step: 4))
        XCTAssertEqual(frames.stepped(81, by: 1), 85)
        XCTAssertEqual(frames.stepped(82, by: 1), 85)
        XCTAssertEqual(frames.stepped(82, by: -1), 81)
        XCTAssertEqual(frames.value(at: 0), 1)

        // Thousandths would be a long way for a finger. Typing still reaches them.
        let blend = scale("blend", 0.5, isInteger: false, .init(name: "blend", kind: .float, min: 0, max: 1, step: 0.001))
        XCTAssertEqual(blend.step, 0.05)
        XCTAssertEqual(blend.usual, 0...1)
        XCTAssertEqual(blend.reading(0.125), "0.125")
        let unknown = scale("magic", 3, isInteger: false)
        XCTAssertNil(unknown.usual)
        XCTAssertNil(unknown.share(of: 3))
    }

    // MARK: Dial

    func testRulerFollowsTheFingerAndComesToRestOnATick() {
        let dial = NumberDial(), steps = scale("steps", 20, isInteger: true, .init(name: "steps", kind: .int, min: 1, max: 10000, step: 1))
        var written: [Double] = []
        dial.open("steps", scale: steps, value: 20) { written.append($0) }
        PortalClock.shared.advance(1)
        XCTAssertTrue(dial.isOpen)
        XCTAssertEqual(dial.reveal.value, 1, accuracy: 0.01)

        // The scale is pulled past the needle: to the left means more.
        dial.drag(touch(.began, 0), pitch: -NumberDial.pitch)
        XCTAssertTrue(dial.isRunning)
        dial.drag(touch(.changed, -33), pitch: -NumberDial.pitch)
        XCTAssertEqual(written.last, 23)
        dial.drag(touch(.ended, -36), pitch: -NumberDial.pitch)
        PortalClock.shared.advance(2)
        XCTAssertFalse(dial.isRunning)
        XCTAssertEqual(written.last, 23)
        XCTAssertEqual(Double(dial.position.value), steps.position(of: 23), accuracy: 0.01)

        // A flick carries on, every value on the way is written once.
        dial.drag(touch(.began, 0), pitch: -NumberDial.pitch)
        dial.drag(touch(.ended, 0, velocity: -1100), pitch: -NumberDial.pitch)
        PortalClock.shared.advance(2)
        XCTAssertEqual(written.last, 35)
        XCTAssertFalse(dial.isRunning)
        XCTAssertEqual(written, written.reduce(into: []) { if $0.last != $1 { $0.append($1) } })
    }

    func testRulerGivesWayAtTheEndButTheValueStays() {
        let dial = NumberDial(), denoise = scale("denoise", 0.95, isInteger: false, .init(name: "denoise", kind: .float, min: 0, max: 1, step: 0.01))
        var value = 0.95
        dial.open("denoise", scale: denoise, value: value) { value = $0 }
        dial.drag(touch(.began, 0), pitch: NumberDial.scrubPitch)
        dial.drag(touch(.changed, 200), pitch: NumberDial.scrubPitch)
        XCTAssertEqual(value, 1)
        XCTAssertGreaterThan(Double(dial.position.value), denoise.position(of: 1))
        dial.drag(touch(.cancelled, 200), pitch: NumberDial.scrubPitch)
        PortalClock.shared.advance(2)
        XCTAssertEqual(Double(dial.position.value), denoise.position(of: 1), accuracy: 0.01)
        XCTAssertEqual(value, 1)
    }

    func testOneRulerServesAllNumbersOfAGroup() {
        let dial = NumberDial()
        let steps = scale("steps", 20, isInteger: true), cfg = scale("cfg", 7, isInteger: false)
        var written: [String: Double] = [:]
        dial.open("steps", scale: steps, value: 20) { written["steps"] = $0 }
        PortalClock.shared.advance(1)
        dial.step(by: 1)
        dial.open("cfg", scale: cfg, value: 7) { written["cfg"] = $0 }
        PortalClock.shared.advance(1)
        XCTAssertEqual(dial.key, "cfg")
        XCTAssertEqual(Double(dial.position.value), cfg.position(of: 7), accuracy: 0.01)
        dial.step(by: -1)
        XCTAssertEqual(written["steps"], 21)
        XCTAssertEqual(written["cfg"], cfg.stepped(7, by: -1))

        // The agent or an undo may set the value while the ruler is open.
        dial.update("cfg", scale: cfg, value: 3)
        dial.update("steps", scale: steps, value: 50)
        PortalClock.shared.advance(1)
        XCTAssertEqual(Double(dial.position.value), cfg.position(of: 3), accuracy: 0.01)
        dial.close()
        XCTAssertFalse(dial.isOpen)
    }

    // MARK: Prompts

    func testTheKeyboardStepsThroughThePromptsInTheirOrder() {
        let caret = PromptCaret(), all = ["1", "2", "3"].map { NodeField(node: $0, key: "text") }
        caret.enter(all[1], among: all)
        XCTAssertEqual(caret.neighbour(1), all[2])
        caret.move(by: 1)
        XCTAssertEqual(caret.wanted, all[2])
        // The next prompt takes the caret before the last one has let go of it.
        caret.enter(all[2], among: all)
        caret.leave(all[1])
        XCTAssertEqual(caret.field, all[2])
        XCTAssertNil(caret.wanted)
        XCTAssertNil(caret.neighbour(1))
        caret.leave(all[2])
        XCTAssertNil(caret.field)
    }

    // MARK: LoRA stacks

    func testARowKeepsWhatPortalDoesNotKnowAboutIt() throws {
        let row: NodeValue = .object(["on": .bool(true), "lora": .string("film.safetensors"), "strength": .double(0.8), "note": .string("mine")])
        let stack = LoraStack(inputs: ["lora_1": row, "model": .link(nodeId: "1", outputIndex: 0)], classType: "Power Lora Loader (rgthree)")
        let layer = try XCTUnwrap(stack.layers.first)
        XCTAssertEqual(stack.layers.count, 1)
        XCTAssertFalse(stack.isList)
        XCTAssertEqual(layer.name, "film.safetensors")
        XCTAssertEqual(layer.strength, 0.8)
        XCTAssertNil(layer.clip)
        let changed = try XCTUnwrap(stack.setting(.strength(0.55), at: layer.place)?.objectValue)
        XCTAssertEqual(changed["strength"]?.doubleValue, 0.55)
        XCTAssertEqual(changed["note"], .string("mine"))
        XCTAssertEqual(stack.setting(.isOn(false), at: layer.place)?.objectValue?["on"], .bool(false))
        XCTAssertNil(stack.setting(.isOn(false), at: .input("lora_9")))
        XCTAssertNil(stack.removing(layer.place)["lora_1"])
        XCTAssertEqual(stack.next, .input("lora_2"))
        XCTAssertNil(stack.adding("None"))
        XCTAssertEqual(stack.adding("grain.safetensors")?.objectValue?["lora"], .string("grain.safetensors"))
    }

    func testAStackThatIsAListIsWrittenAsAList() throws {
        func item(_ name: String, _ strength: Double) -> NodeValue {
            .object(["name": .string(name), "enabled": .bool(true), "model": .double(strength), "clip": .double(1), "id": .int(7)])
        }
        let stack = LoraStack(inputs: ["layers": .array([item("a", 1), item("b", 0.5)])], classType: "H3PowerLoraStack")
        XCTAssertTrue(stack.isList)
        XCTAssertEqual(stack.keys, ["layers"])
        XCTAssertEqual(stack.layers.map(\.name), ["a", "b"])
        guard case .array(let rows)? = stack.setting(.strength(0.7), at: .item(1)) else { return XCTFail("A list stays a list") }
        XCTAssertEqual(rows.count, 2)
        XCTAssertEqual(rows[0], item("a", 1))
        XCTAssertEqual(rows[1].objectValue?["model"]?.doubleValue, 0.7)
        XCTAssertEqual(rows[1].objectValue?["id"], .int(7))
        XCTAssertEqual(LoraStack(inputs: stack.removing(.item(0)), classType: stack.classType).layers.map(\.name), ["b"])
        XCTAssertEqual(stack.next, .item(2))
        guard case .array(let more)? = stack.adding("c") else { return XCTFail("A list grows by one") }
        XCTAssertEqual(more.count, 3)
    }

    // MARK: Formats

    func testFormatsFitTheGridAndTheOneInUseIsMarked() {
        let grid = NumberControlRules.fieldSpec(
            inputKey: "width", value: 1024, isInteger: true, schema: .init(name: "width", kind: .int, min: 16, max: 16384, step: 8)
        )
        let shapes = NodeShape.offered(classType: "EmptyLatentImage", rules: NodeDimensionRules(width: grid, height: grid))
        XCTAssertEqual(shapes.map(\.name), ["1:1", "4:5", "3:4", "2:3", "9:16", "16:9"])
        XCTAssertTrue(shapes.allSatisfy { $0.size.width % 8 == 0 && $0.size.height % 8 == 0 })
        XCTAssertEqual(shapes.filter { $0.matches(.init(width: 832, height: 1040)) }.map(\.name), ["4:5"])
        XCTAssertTrue(shapes.allSatisfy { !$0.matches(.init(width: 1000, height: 0)) })

        // A server that only makes small pictures gets no format that its grid would bend.
        let small = NumberControlRules.fieldSpec(
            inputKey: "width", value: 256, isInteger: true, schema: .init(name: "width", kind: .int, min: 256, max: 512, step: 256)
        )
        let few = NodeShape.offered(classType: "EmptyLatentImage", rules: NodeDimensionRules(width: small, height: small))
        XCTAssertEqual(few.map(\.name), ["1:1"])
        let clips = NodeShape.offered(classType: "WanImageToVideo", rules: NodeDimensionRules(width: grid, height: grid))
        XCTAssertEqual(clips.first?.name, "16:9")
    }

    // MARK: Plates

    func testNodesOfOneKindShareAPlateOnlyWhenTheyFollowEachOther() {
        let cards = [
            node("1", "CLIPTextEncode", ["text": .string("a cabin")], title: "Positive"),
            node("2", "CLIPTextEncode", ["text": .string("blurry")], title: "Negative"),
            node("3", "KSampler", ["seed": .int(1), "steps": .int(20), "cfg": .double(7), "sampler_name": .string("euler")]),
            node("4", "CheckpointLoaderSimple", ["ckpt_name": .string("a.safetensors")]),
            node("5", "LoraLoaderModelOnly", ["lora_name": .string("b.safetensors"), "strength_model": .double(1)]),
            node("6", "LoadImage", ["image": .string("a.png")]),
            node("7", "LoadImage", ["image": .string("b.png")])
        ].map { RunInputIndex.Card(node: $0, title: $0.title) }
        let parts = RunPlatePart.parts(of: cards, schemas: [:])
        XCTAssertEqual(parts.map(\.id), cards.map(\.id))
        XCTAssertEqual(parts.map(\.face.family), [.prompt, .prompt, .other, .model, .model, .media, .media])
        XCTAssertEqual(parts.map(\.startsPlate), [true, false, true, true, false, true, true])
        XCTAssertEqual(parts.map(\.endsPlate), [false, true, true, false, true, true, true])
        XCTAssertEqual(parts[1].face.blocks.first, .negative("text"))
        XCTAssertTrue(RunPlatePart.parts(of: [], schemas: [:]).isEmpty)
    }

    // MARK: Pins

    func testAnUnpinnedNodeComesBackToItsOldPlace() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("pins-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = AppStore(persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let nodes = ["1", "2", "3"].map { node($0, "PrimitiveInt", ["value": .int(1)]) }
        store.workflows = [workflow(nodes, pinned: ["1", "2", "3"])]
        XCTAssertEqual(store.unpinNode(workflowId: "w", nodeId: "2"), 1)
        XCTAssertNil(store.unpinNode(workflowId: "w", nodeId: "2"))
        XCTAssertEqual(store.workflows.first?.pinnedNodeIDs, ["1", "3"])
        store.pinNode(workflowId: "w", nodeId: "2", at: 1)
        store.pinNode(workflowId: "w", nodeId: "2", at: 0)
        XCTAssertEqual(store.workflows.first?.pinnedNodeIDs, ["1", "2", "3"])
        // The place may be gone by then.
        XCTAssertEqual(store.unpinNode(workflowId: "w", nodeId: "3"), 2)
        store.unpinNode(workflowId: "w", nodeId: "1")
        store.pinNode(workflowId: "w", nodeId: "3", at: 2)
        XCTAssertEqual(store.workflows.first?.pinnedNodeIDs, ["2", "3"])
    }

    // MARK: Sources

    func testSourcesNameEveryInputTheyFeedOnce() {
        let mix = node("9", "ImageBlend", ["image1": .link(nodeId: "1", outputIndex: 0), "image2": .link(nodeId: "1", outputIndex: 1), "blend_factor": .link(nodeId: "2", outputIndex: 0)])
        let graph = workflow([node("1", "LoadImage", [:], title: "Photo"), node("2", "PrimitiveFloat", [:], title: "Amount"), mix])
        let sources = NodeSource.list(of: mix, in: graph, titles: ["2": "Amount · 2"])
        XCTAssertEqual(Set(sources.map(\.id)), ["1", "2"])
        XCTAssertEqual(sources.first { $0.id == "2" }?.title, "Amount · 2")
        XCTAssertEqual(sources.first { $0.id == "1" }?.inputs.components(separatedBy: " · ").count, 2)
    }
}
