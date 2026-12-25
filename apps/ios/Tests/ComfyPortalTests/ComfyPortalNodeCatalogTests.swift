import XCTest
@testable import ComfyPortal

/// Every node editor of the React Native app, seen through the native controls.
final class ComfyPortalNodeCatalogTests: XCTestCase {

    // MARK: Checks

    func testTheTableHoldsEveryEditorOfTheReactNativeApp() {
        XCTAssertEqual(NodeCatalog.classes.count, 100)
        XCTAssertEqual(NodeCatalog.linkOnly.count, 24)
        XCTAssertTrue(Set(NodeCatalog.classes).isDisjoint(with: NodeCatalog.linkOnly))
    }

    func testEveryKnownInputHasTheControlThatFitsIt() {
        for type in NodeCatalog.classes.sorted() {
            var seen: Set<String> = []
            for node in NodeSamples.of(type) {
                let schemas = NodeCatalog.completed(nil, for: type), inputs = NodeInputs(node, schemas: [:])
                for key in inputs.main + inputs.advanced {
                    seen.insert(key)
                    guard let control = NodeControl.of(key, in: node, schemas: schemas) else { return XCTFail("\(type).\(key) has no control") }
                    guard let field = NodeCatalog.field(key, of: type) else { continue }
                    XCTAssertTrue(fits(control, field), "\(type).\(key): \(control)")
                }
            }
            let known = Set(NodeCatalog.fields(of: type).map(\.key))
            XCTAssertTrue(known.isSubset(of: seen), "\(type) never shows \(known.subtracting(seen).sorted())")
        }
    }

    private func fits(_ control: NodeControl, _ field: NodeCatalog.Field) -> Bool {
        if field.secure == true { if case .secret = control { return true } else { return false } }
        if field.models != nil { if case .model = control { return true } else { return false } }
        if field.color == true { if case .color = control { return true } else { return false } }
        switch (field.kind, control) {
        case (.int, .number(let spec, _)): return spec.isInteger
        case (.float, .number(let spec, _)): return !spec.isInteger
        case (.boolean, .toggle), (.boolean, .pair), (.combo, .choice), (.string, .line), (.text, .text): return true
        // Two switches of the core samplers are lists of "enable" and "disable".
        case (.combo, .toggle): return field.options == ["enable", "disable"]
        // Known by its name: a model file, a seed, a list of sigmas.
        case (.combo, .model), (.int, .seed), (.string, .text(.schedule)): return true
        case (nil, .seed), (nil, .media): return true
        case (nil, .line), (nil, .choice): return field.key == "choice"
        default: return false
        }
    }

    func testANodePageShowsEveryInputOnceAndRunCountsWhatItLeavesOut() {
        for type in NodeCatalog.classes.sorted() {
            for node in NodeSamples.of(type) {
                let inputs = NodeInputs(node, schemas: [:]), all = inputs.main + inputs.advanced
                XCTAssertEqual(Set(all).count, all.count, type)
                let page = NodeFace.page(for: node, schemas: [:])
                XCTAssertEqual((page.main + page.advanced).flatMap(\.keys).sorted(), all.sorted(), type)
                let face = NodeFace(node: node, title: type, schemas: [:]), shown = face.blocks.flatMap(\.keys)
                XCTAssertEqual(Set(shown).count, shown.count, type)
                XCTAssertEqual(shown.count + face.hidden, all.count, "\(type): \(face.blocks)")
                XCTAssertEqual(Set(face.blocks.map(\.id)).count, face.blocks.count, type)
                for case .numbers(let keys) in face.blocks + page.main {
                    XCTAssertTrue((2...3).contains(keys.count), "\(type): \(keys)")
                    XCTAssertTrue(keys.allSatisfy(inputs.isNumber), "\(type): \(keys)")
                }
            }
        }
    }

    func testAKnownNodeWithoutInputsSaysSoInsteadOfLookingBroken() {
        for type in NodeCatalog.linkOnly {
            let node = WorkflowNode(id: "9", classType: type, title: type, inputs: ["samples": .link(nodeId: "1", outputIndex: 0)])
            XCTAssertEqual(NodeFace(node: node, title: type, schemas: [:]).blocks, [.empty], type)
            XCTAssertEqual(NodeFace.page(for: node, schemas: [:]).main, [.empty], type)
        }
    }

    // MARK: The server's word

    func testTheServerDecidesRangesAndOptionsAndTheTableFillsTheGaps() {
        let server: [String: NodeInputSchema] = [
            "steps": .init(name: "steps", kind: .int, min: 1, max: 40, step: 2),
            "sampler_name": .init(name: "sampler_name", kind: .combo, options: ["euler", "mine"])
        ]
        let done = NodeCatalog.completed(server, for: "KSampler")
        XCTAssertEqual(done["steps"]?.max, 40)
        XCTAssertEqual(done["steps"]?.step, 2)
        XCTAssertEqual(done["sampler_name"]?.options, ["euler", "mine"])
        XCTAssertEqual(done["cfg"]?.max, 100)
        XCTAssertEqual(NodeCatalog.completed(done, for: "KSampler"), done)
        XCTAssertEqual(NodeCatalog.completed(server, for: "Somebody's Node"), server)
        XCTAssertTrue(NodeCatalog.completed(nil, for: "Somebody's Node").isEmpty)
    }

    /// A face planned from the bare definition of the server draws the same controls as the bench under it.
    func testAFaceIsPlannedFromTheCompletedDefinition() {
        let fields = NodeCatalog.fields(of: "OpenAICompatibleChat")
        let node = NodeSamples.of("OpenAICompatibleChat")[0]
        let bare = Dictionary(uniqueKeysWithValues: fields.map { ($0.key, NodeInputSchema(name: $0.key, kind: .link)) })
        XCTAssertEqual(
            NodeFace(node: node, title: "Chat", schemas: bare), NodeFace(node: node, title: "Chat", schemas: [:])
        )
    }

    func testAnUnknownNodeIsReadFromItsValues() {
        let node = WorkflowNode(id: "9", classType: "Somebody's Node", title: "Mystery", inputs: [
            "mode": .string("disable"), "amount": .double(0.4), "count": .int(3), "is_fine": .bool(true), "name": .string("a"),
            "data": .object(["x": .int(1)]), "api_key": .string("abc")
        ])
        func control(_ key: String) -> NodeControl? { NodeControl.of(key, in: node, schemas: [:]) }
        XCTAssertEqual(control("mode"), .toggle(isOn: false, on: .string("enable"), off: .string("disable")))
        XCTAssertEqual(control("is_fine"), .toggle(isOn: true, on: .bool(true), off: .bool(false)))
        XCTAssertEqual(control("name"), .line("a"))
        XCTAssertEqual(control("api_key"), .secret(isSet: true))
        XCTAssertEqual(control("data"), .kept(.object(["x": .int(1)])))
        XCTAssertTrue(control("amount")?.isNumber == true && control("count")?.isNumber == true)
        let page = NodeFace.page(for: node, schemas: [:])
        XCTAssertEqual(Set(page.main.flatMap(\.keys)), Set(node.inputs.keys))
    }
}

/// Nodes of every known class, with values their server could have.
enum NodeSamples {
    static func value(_ field: NodeCatalog.Field) -> NodeValue {
        if let known = field.value { return known }
        switch field.kind {
        case .int: return .int(Int(field.min ?? 1))
        case .float: return .double(field.min ?? 1)
        case .boolean: return .bool(false)
        case .combo: return .string(field.options?.first ?? "model.safetensors")
        case .string: return .string("words")
        case .text: return .string("words")
        case nil:
            let files = ["image": "a.png", "file": "a.mp4", "video": "a.mp4", "audio": "a.wav", "choice": "one"]
            return files[field.key].map(NodeValue.string) ?? .int(5)
        }
    }

    /// An input that lets the condition hold.
    private static func fulfil(_ condition: NodeCatalog.Condition, in inputs: inout [String: NodeValue], fields: [NodeCatalog.Field]) {
        if let any = condition.any { inputs[any + "0"] = .link(nodeId: "1", outputIndex: 0) }
        guard let key = condition.key else { return }
        func write(_ word: String) { inputs[key] = ["true", "false"].contains(word) ? .bool(word == "true") : .string(word) }
        if let word = condition.is?.first ?? condition.like?.first { write(word) }
        let options = fields.first { $0.key == key }?.options ?? ["true", "false"]
        if let not = condition.not, let word = options.first(where: { !not.contains($0) }) { write(word) }
        if let unlike = condition.unlike, let word = options.first(where: { option in !unlike.contains { option.hasPrefix($0) } }) { write(word) }
    }

    /// The node as it comes, once for every input that needs another one, and once for every option that brings inputs.
    static func of(_ type: String) -> [WorkflowNode] {
        let fields = NodeCatalog.fields(of: type)
        let base = Dictionary(uniqueKeysWithValues: fields.map { ($0.key, value($0)) })
        var all = [base]
        for field in fields {
            if let when = field.when {
                var inputs = base
                when.forEach { fulfil($0, in: &inputs, fields: fields) }
                all.append(inputs)
            }
            for option in Set((field.children ?? [:]).keys).union((field.widgets ?? [:]).keys) {
                var inputs = base
                inputs[field.key] = .string(option)
                for extra in field.widgets?[option] ?? [] { inputs[extra.key] = value(extra) }
                all.append(inputs)
            }
        }
        return all.map { WorkflowNode(id: "9", classType: type, title: type, inputs: $0, inputOrder: fields.map(\.key)) }
    }
}
