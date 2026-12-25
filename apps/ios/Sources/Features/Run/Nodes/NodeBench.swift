import SwiftUI

/// What leads from a node to a page of its own.
@MainActor
struct NodeActions {
    var edit: (String) -> Void
    let desk: NodeDesk
}

/// What the controls of one node work on: its inputs as they stand on screen, what the server says about them,
/// and the ways to change them. The controls keep no copy of a value.
@MainActor
struct NodeBench {
    /// On Run a node shows what is set often. On its own page it shows everything.
    enum Place { case run, page }

    let place: Place
    let session: RunSessionDraft
    let workflow: WorkflowDocument
    let node: WorkflowNode
    let title: String
    let server: RunServer
    let uploading: RunUpload?
    let edits: RunEdits
    let store: AppStore
    let actions: NodeActions

    init(
        place: Place, session: RunSessionDraft, workflow: WorkflowDocument, node: WorkflowNode, title: String,
        server: RunServer, uploading: RunUpload?, edits: RunEdits, store: AppStore, actions: NodeActions
    ) {
        self.place = place
        self.session = session
        self.workflow = workflow
        self.node = edits.live(node.id).applied(to: node)
        schemas = NodeCatalog.completed(server.schemas[node.classType], for: node.classType)
        self.title = title
        self.server = server
        self.uploading = uploading
        self.edits = edits
        self.store = store
        self.actions = actions
    }

    // MARK: Reading

    let schemas: [String: NodeInputSchema]

    func schema(_ key: String) -> NodeInputSchema? { NodeControl.schema(key, in: node, schemas: schemas) }

    func control(_ key: String) -> NodeControl? { NodeControl.of(key, in: node, schemas: schemas) }

    /// Two strengths beside each other need no "strength" twice.
    func label(_ key: String) -> String {
        switch key {
        case "strength_model" where node.inputs["strength_clip"] != nil: return "Model"
        case "strength_clip" where node.inputs["strength_model"] != nil: return "CLIP"
        default:
            return PortalDynamicInputs.editorLabel(key: key, classType: node.classType, spec: schema(key), inputs: node.inputs)
        }
    }

    /// How a choice reads. The node always keeps the server's own spelling.
    func words(_ choice: String, for key: String) -> String {
        if choice.isEmpty { return "None" }
        return NodeCatalog.label(choice, for: key, of: node.classType) ?? NodeChoiceName.display(choice, key: key)
    }

    /// One line of help: what Portal has to say about an input, else what its author wrote.
    func hint(_ key: String) -> String? {
        let own = NodeCatalog.field(key, of: node.classType)?.hint ?? schema(key)?.tooltip
        return own.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
    }

    func field(_ key: String) -> NodeField { NodeField(node: node.id, key: key) }

    /// What the server can load here: the files its node lists, and the ones it has received since.
    func files(for key: String, _ descriptor: NodeMediaInputDescriptor) -> [String]? {
        guard let listed = server.schemas[node.classType]?[key]?.options, !listed.isEmpty else { return nil }
        return listed + server.assets.filter { $0.kind.nodeMediaKind == descriptor.kind }.map(\.loaderPath)
    }

    /// Same names for the same controls on both pages, apart from where they stand.
    func identifier(_ key: String) -> String {
        place == .run ? "run.inline.\(node.id).\(key)" : "node.input.\(key)"
    }

    func numbers(_ keys: [String]) -> [NodeNumber] { keys.compactMap(number) }

    func number(_ key: String) -> NodeNumber? {
        guard case .number(let spec, let isText) = control(key) else { return nil }
        let known = NodeCatalog.field(key, of: node.classType)
        return NodeNumber(
            key: key, name: label(key), unit: NodeUnit.of(key, in: node),
            zero: known?.zero ?? (["width", "height"].contains(key) && spec.min == 0 ? "Auto" : nil), scale: NumberScale(name: key, spec: spec, tick: known?.tick), isText: isText,
            identifier: identifier(key)
        )
    }

    // MARK: Changing

    /// A value under way: a ruler, typed text.
    func write(_ value: NodeValue, to key: String) {
        edits.write(value, to: field(key), session: session.id, store: store)
    }

    /// A number under a finger. The strength of a LoRA is part of its layer, so the whole layer is written.
    func turn(_ number: NodeNumber, to value: Double) {
        let next = number.stored(value)
        guard let part = number.layer else { return write(next, to: number.key) }
        guard let node = current, let amount = next.doubleValue,
              let layer = LoraStack(node).setting(part.isClip ? .clip(amount) : .strength(amount), at: part.place) else { return }
        write(layer, to: part.place.key)
    }

    /// One complete change.
    func set(_ value: NodeValue, to key: String) {
        guard node.inputs[key]?.isLink != true else { return }
        edits.settle(store)
        store.updateNodeInput(workflowId: workflow.id, nodeId: node.id, inputKey: key, value: value)
    }

    /// Several inputs that belong together: a size, a choice with inputs of its own. Works on the node as the
    /// store has it now.
    func change(_ edit: (inout [String: NodeValue]) -> Void) {
        edits.settle(store)
        guard let node = current else { return }
        var inputs = node.inputs
        edit(&inputs)
        let isRandom = workflow.randomizeSeedNodeIDs.contains(node.id)
        _ = store.applyNodeEdits(
            workflowId: workflow.id, isSnapshotDraft: session.isSnapshotDraft, nodeId: node.id,
            initialValues: node.inputs, draftValues: inputs, initialRandomSeed: isRandom, draftRandomSeed: isRandom
        )
    }

    func choose(_ title: String, for key: String) {
        PortalHaptics.selection()
        change { inputs in
            PortalDynamicInputs.select(title, for: key, classType: node.classType, schemas: schemas, inputs: &inputs)
        }
    }

    var current: WorkflowNode? { store.editedWorkflow(workflow.id)?.nodes[node.id] }

    // MARK: Typing and choosing

    func type(_ number: NodeNumber) {
        let spec = number.scale.spec
        actions.desk.entry = NodeEntry(
            title: number.name, text: number.reading, hint: number.span,
            keyboard: (spec.min ?? -1) < 0 ? .numbersAndPunctuation : spec.isInteger ? .numberPad : .decimalPad,
            identifier: "node.entry", original: original(of: number), accepts: { spec.parse($0) != nil }
        ) { text in
            guard let value = spec.parse(text) else { return }
            turn(number, to: value)
            edits.settle(store)
        }
    }

    /// A LoRA layer starts at full strength, everything else at what the server says. Nil when it stands there.
    private func original(of number: NodeNumber) -> String? {
        let spec = number.scale.spec
        guard let value = number.layer == nil ? schema(number.key)?.defaultValue?.doubleValue : 1, value.isFinite,
              abs(value - number.value) > 1e-9, value >= spec.min ?? value, value <= spec.max ?? value else { return nil }
        return number.scale.reading(value)
    }

    func type(_ text: String, for key: String, named name: String) {
        actions.desk.entry = NodeEntry(title: name, text: text, hint: hint(key)) { set(.string($0), to: key) }
    }

    /// What is stored is never shown again. An empty field removes it.
    func typeSecret(for key: String, named name: String, isSet: Bool) {
        actions.desk.entry = NodeEntry(
            title: name, text: "", placeholder: isSet ? "Enter a new value" : "Not set",
            hint: isSet ? "Leave it empty to remove the saved value." : hint(key), isSecret: true
        ) { set(.string($0), to: key) }
    }

    func pick(_ options: [String], current: String, takesOwn: Bool, for key: String, named name: String) {
        PortalKeyboardHelper.dismiss()
        actions.desk.choices = NodeChoices(
            title: name, options: options.map { .init(id: $0, title: words($0, for: key)) }, current: current, takesOwn: takesOwn
        ) { choose($0, for: key) }
    }

    // MARK: Pairs

    func isPair(_ first: String, _ second: String) -> Bool {
        NodeInputs.pair(of: first, classType: node.classType) == second
    }

    /// Each side keeps to its own limits.
    func swap(_ first: String, _ second: String) {
        guard let a = number(first), let b = number(second), a.value != b.value else { return }
        PortalHaptics.selection()
        change { inputs in
            inputs[first] = a.stored(NumberControlRules.clampOnEdit(b.value, spec: a.scale.spec))
            inputs[second] = b.stored(NumberControlRules.clampOnEdit(a.value, spec: b.scale.spec))
        }
    }

    // MARK: Seeds

    func isRandom(_ key: String) -> Bool {
        PortalSeedEngine.isSeedRandom(workflow: workflow, nodeId: node.id, inputKey: key)
    }

    /// The mode belongs to the input: a sampler can hold one fixed seed and one random noise seed.
    func setSeed(_ seed: Int?, isRandom: Bool, for key: String) {
        edits.settle(store)
        guard let node = current else { return }
        var before: [String: Bool] = [:]
        for input in PortalSeedEngine.seedInputs(for: node).map(\.input) { before[input] = self.isRandom(input) }
        var after = before, inputs = node.inputs
        after[key] = isRandom
        if let seed { inputs[key] = .int(seed) }
        _ = store.applyNodeEdits(
            workflowId: workflow.id, isSnapshotDraft: session.isSnapshotDraft, nodeId: node.id,
            initialValues: node.inputs, draftValues: inputs,
            initialRandomSeed: before.values.contains(true), draftRandomSeed: after.values.contains(true),
            initialSeedModes: before, draftSeedModes: after
        )
        PortalHaptics.selection()
    }

    func seedRange(_ key: String) -> ClosedRange<Int> {
        let schema = schema(key)
        return PortalSeedEngine.fixedSeedRange(serverMin: schema?.min, serverMax: schema?.max)
    }

    func newSeed(_ key: String) -> Int {
        let schema = schema(key)
        return PortalSeedEngine.nextRandomSeed(serverMin: schema?.min, serverMax: schema?.max)
    }
}

/// A number ready to be drawn.
struct NodeNumber: Equatable {
    let key: String
    let name: String
    let unit: String?
    /// What a zero stands for: all frames, the size of the source.
    let zero: String?
    let scale: NumberScale
    let isText: Bool
    let identifier: String
    /// Set for a strength inside a LoRA stack.
    var layer: Layer?

    struct Layer: Equatable {
        let place: LoraLayer.Place
        let isClip: Bool
    }

    var value: Double { scale.spec.value }
    var reading: String { scale.reading(value) }
    /// Reads as a word: a duration of zero runs to the end.
    var word: String? { value == 0 ? zero : nil }
    var spoken: String { word ?? [reading, unit].compactMap { $0 }.joined(separator: " ") }

    func named(_ name: String) -> NodeNumber {
        NodeNumber(
            key: key, name: name, unit: unit, zero: zero, scale: scale, isText: isText, identifier: identifier, layer: layer
        )
    }

    /// The value as the node keeps it.
    func stored(_ value: Double) -> NodeValue {
        let next = scale.spec.editedValue(value)
        return isText ? .string(next.stringValue ?? "") : next
    }

    /// The limits of the server, when they mean anything.
    var span: String? {
        guard let low = scale.spec.min, let high = scale.spec.max, low < high, abs(low) < 1e10, abs(high) < 1e10 else { return nil }
        return "\(low.formatted()) – \(high.formatted())"
    }
}
