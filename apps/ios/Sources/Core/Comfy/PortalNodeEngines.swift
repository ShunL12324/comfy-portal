import Foundation

// MARK: - 1. Subgraph & Node Tree (`src/features/workflow/utils/node-tree.ts`)

enum PortalNodeTree {
    enum TreeItem: Identifiable, Hashable {
        case node(id: String, node: WorkflowNode)
        case subgraph(id: String, items: [TreeItem])

        var id: String {
            switch self {
            case .node(let id, _): return "node:\(id)"
            case .subgraph(let id, _): return "subgraph:\(id)"
            }
        }

        var rawId: String {
            switch self {
            case .node(let id, _), .subgraph(let id, _): return id
            }
        }
    }

    /// The layer an id sits in: `""` for root, else its instance prefix (`"12:7:2"` -> `"12:7"`).
    static func parentPrefix(_ id: String) -> String {
        guard let cut = id.lastIndex(of: ":") else { return "" }
        return String(id[..<cut])
    }

    /// Every enclosing subgraph prefix, outermost first: `"12:7:2"` -> `["12", "12:7"]`.
    static func prefixChain(_ id: String) -> [String] {
        let parts = id.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        guard parts.count > 1 else { return [] }
        return (0..<(parts.count - 1)).map { idx in
            parts[0...idx].joined(separator: ":")
        }
    }

    /// Whether `id` is `key` itself or sits inside subgraph `key`.
    static func coveredBy(_ id: String, key: String) -> Bool {
        id == key || id.hasPrefix("\(key):")
    }

    /// Segment-by-segment numeric order (`"9" < "10" < "10:2" < "11"`).
    static func compareNodeIds(_ a: String, _ b: String) -> Bool {
        let left = a.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        let right = b.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        for i in 0..<min(left.count, right.count) {
            let x = left[i], y = right[i]
            if x == y { continue }
            let nx = Int(x), ny = Int(y)
            if let nx, let ny { return nx < ny }
            if nx != nil { return true }
            if ny != nil { return false }
            return x < y
        }
        return left.count < right.count
    }

    static func buildNodeTree(from nodes: [String: WorkflowNode]) -> [TreeItem] {
        final class MutableGroup {
            let id: String
            var nodes: [(String, WorkflowNode)] = []
            var children: [String: MutableGroup] = [:]
            init(id: String) { self.id = id }

            func freeze() -> [TreeItem] {
                var items: [TreeItem] = nodes.map { .node(id: $0.0, node: $0.1) }
                for child in children.values {
                    items.append(.subgraph(id: child.id, items: child.freeze()))
                }
                items.sort { a, b in
                    if a.rawId != b.rawId {
                        return PortalNodeTree.compareNodeIds(a.rawId, b.rawId)
                    }
                    if case .node = a, case .subgraph = b { return true }
                    return false
                }
                return items
            }
        }

        let root = MutableGroup(id: "")
        func groupFor(prefix: String) -> MutableGroup {
            if prefix.isEmpty { return root }
            let parent = groupFor(prefix: parentPrefix(prefix))
            if let existing = parent.children[prefix] { return existing }
            let created = MutableGroup(id: prefix)
            parent.children[prefix] = created
            return created
        }

        for (id, node) in nodes {
            groupFor(prefix: parentPrefix(id)).nodes.append((id, node))
        }
        return root.freeze()
    }

    static func descendantNodeIDs(_ item: TreeItem) -> [String] {
        switch item {
        case .node(let id, _): return [id]
        case .subgraph(_, let items): return items.flatMap(descendantNodeIDs)
        }
    }

    static func subgraphTitle(_ prefix: String) -> String {
        prefix.isEmpty ? "Nodes" : "Subgraph \(prefix)"
    }
}

// MARK: - 2. Seed Fidelity (`src/features/workflow/utils/seed-control.ts`)

enum PortalSeedEngine {
    struct SeedInputDef: Equatable {
        let input: String
        let defaultRandom: Bool
    }

    /// Matches JS `Number.MAX_SAFE_INTEGER` (2^53 - 1) so seeds round-trip losslessly across JSON & ComfyUI.
    static let maxSafeSeed: Int = 9_007_199_254_740_991

    static let knownSeedInputs: [String: [SeedInputDef]] = [
        "KSampler": [SeedInputDef(input: "seed", defaultRandom: true)],
        "KSamplerAdvanced": [SeedInputDef(input: "noise_seed", defaultRandom: true)],
        "RandomNoise": [SeedInputDef(input: "noise_seed", defaultRandom: true)],
        "OpenAICompatibleChat": [SeedInputDef(input: "seed", defaultRandom: false)],
        "Seed (rgthree)": [SeedInputDef(input: "seed", defaultRandom: true)],
    ]

    /// Extensions can use "seed" as a string, an enum, a structured object or a link.
    /// Only offer randomisation for literal integers. Standard samplers can also
    /// import integer strings left by older workflow editors.
    static func literal(_ value: NodeValue, key: String, classType: String) -> Int? {
        guard key == "seed" || key == "noise_seed" else { return nil }
        let known = knownSeedInputs[classType]
        if let known, !known.contains(where: { $0.input == key }) { return nil }
        switch value {
        case .int(let n): return n
        case .double(let n): return Int(exactly: n)
        case .string(let text) where known != nil: return Int(text)
        default: return nil
        }
    }

    static func seedInputs(for node: WorkflowNode) -> [SeedInputDef] {
        let options = knownSeedInputs[node.classType] ?? [
            SeedInputDef(input: "seed", defaultRandom: false),
            SeedInputDef(input: "noise_seed", defaultRandom: false)
        ]
        return options.filter { def in
            guard let value = node.inputs[def.input] else { return false }
            return literal(value, key: def.input, classType: node.classType) != nil
        }
    }

    static func seedModeKey(nodeId: String, input: String) -> String {
        "\(nodeId)\n\(input)"
    }

    static func defaultRandomizeNodeIDs(for nodes: [String: WorkflowNode]) -> Set<String> {
        var result: Set<String> = []
        for (nid, node) in nodes {
            if seedInputs(for: node).contains(where: \.defaultRandom) {
                result.insert(nid)
            }
        }
        return result
    }

    static func isSeedRandom(workflow: WorkflowDocument, nodeId: String, inputKey: String) -> Bool {
        let key = seedModeKey(nodeId: nodeId, input: inputKey)
        if let explicit = workflow.seedModes[key] {
            return explicit
        }
        return workflow.randomizeSeedNodeIDs.contains(nodeId)
    }

    /// Resolve both inputs before writing the node-level fallback. A custom
    /// sampler may have one fixed seed and one random noise seed.
    static func setRandom(_ random: Bool, in workflow: inout WorkflowDocument, nodeId: String, input: String) {
        guard let node = workflow.nodes[nodeId] else { return }
        var anyRandom = false
        for definition in seedInputs(for: node) {
            let key = definition.input
            let mode = key == input ? random : isSeedRandom(workflow: workflow, nodeId: nodeId, inputKey: key)
            workflow.seedModes[seedModeKey(nodeId: nodeId, input: key)] = mode
            anyRandom = anyRandom || mode
        }
        if anyRandom {
            workflow.randomizeSeedNodeIDs.insert(nodeId)
        } else {
            workflow.randomizeSeedNodeIDs.remove(nodeId)
        }
    }

    static func fixedSeedLimit(serverMax: Double?) -> Int {
        guard let maximum = serverMax, maximum.isFinite, maximum >= 0 else { return maxSafeSeed }
        return Int(min(Double(maxSafeSeed), maximum.rounded(.down)))
    }

    static func fixedSeedRange(serverMin: Double?, serverMax: Double?) -> ClosedRange<Int> {
        let cap = fixedSeedLimit(serverMax: serverMax)
        guard let lower = serverMin, lower.isFinite, lower > 0, lower.rounded(.up) <= Double(cap)
        else { return 0...cap }
        return Int(lower.rounded(.up))...cap
    }

    /// Seeds are integer identifiers. Never pass a 16-digit entry through a floating-point formatter.
    static func parseFixedSeed(_ text: String, serverMin: Double? = nil, serverMax: Double?) -> Int? {
        let raw = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard raw.allSatisfy(\.isNumber), let seed = Int(raw),
              fixedSeedRange(serverMin: serverMin, serverMax: serverMax).contains(seed)
        else { return nil }
        return seed
    }

    static func nextRandomSeed(serverMin: Double? = nil, serverMax: Double? = nil) -> Int {
        let range = fixedSeedRange(serverMin: serverMin, serverMax: serverMax)
        guard range.upperBound > 0 else { return 0 }
        return Int.random(in: max(range.lowerBound, 1)...range.upperBound)
    }
}

// MARK: - 3. Schema-Aware Bypass, UI-Only Stripping & Pre-Submit Checks (`apply-bypass.ts` + `run-prompt.ts`)

enum PortalBypassEngine {
    /// UI-only ComfyUI nodes shown in editor if present in a file, but ALWAYS stripped before queuing.
    static let uiOnlyClasses: Set<String> = [
        "Note",
        "MarkdownNote",
        "Mute / Bypass Relay (rgthree)",
        "Mute / Bypass Repeater (rgthree)",
    ]

    struct LinkRef: Equatable, Hashable {
        let nodeId: String
        let outputIndex: Int
    }

    struct DroppedLink: Equatable {
        let consumer: String
        let input: String
        let required: Bool
        let type: String
        let bypass: String
    }

    struct BypassPassThrough: Equatable {
        let type: String
        let from: LinkRef?
    }

    struct BypassInput: Equatable {
        let type: String
        let from: LinkRef
    }

    struct BypassResult {
        var nodes: [String: WorkflowNode]
        var dropped: [DroppedLink]
        var passes: [String: [BypassPassThrough]]
        var removed: Set<String>
    }

    struct MissingSource: Equatable {
        let consumer: String
        let input: String
        let isSelfLoop: Bool
    }

    struct RunPromptCheck {
        var nodes: [String: WorkflowNode]
        var dropped: [DroppedLink]
        var passes: [String: [BypassPassThrough]]
        var removed: Set<String>
        var missing: [MissingSource]
        var blocking: [DroppedLink]
        var noOutputs: Bool
        var outputBypass: String?
    }

    struct RunRefusal: Equatable {
        let title: String
        let message: String
    }

    static func withoutUiOnlyNodes(_ nodes: [String: WorkflowNode]) -> [String: WorkflowNode] {
        let hasUI = nodes.values.contains { uiOnlyClasses.contains($0.classType) }
        guard hasUI else { return nodes }
        return nodes.filter { !uiOnlyClasses.contains($0.value.classType) }
    }

    /// Union types (`"IMAGE,MASK"`) match on any shared member; `"*"` matches anything.
    static func typesMatch(_ a: String, _ b: String) -> Bool {
        if a == "*" || b == "*" { return true }
        let left = Set(a.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces).uppercased() })
        return b.split(separator: ",").contains { left.contains($0.trimmingCharacters(in: .whitespaces).uppercased()) }
    }

    private struct Candidate {
        let type: String
        let value: LinkRef?
    }

    private struct Unit {
        let key: String
        let inputs: [Candidate]
        let sockets: Int
        let hasSchema: Bool
        let outputType: (LinkRef) -> (type: String, index: Int)?
    }

    private static func makeNodeUnit(key: String, node: WorkflowNode, schema: NodeClassSchema?) -> Unit {
        guard let schema else {
            // Offline fallback when /object_info is not available: keep linked inputs for heuristic rewiring
            let links: [Candidate] = node.orderedInputKeys(includeLinks: true).compactMap { k in
                guard let l = node.inputs[k]?.linkValue else { return nil }
                return Candidate(type: inferredPortType(for: k), value: LinkRef(nodeId: l.nodeId, outputIndex: l.outputIndex))
            }
            return Unit(
                key: key,
                inputs: links,
                sockets: links.count,
                hasSchema: false,
                outputType: { link in
                    if node.classType.lowercased().contains("lora") {
                        return (link.outputIndex == 1 ? "CLIP" : "MODEL", link.outputIndex)
                    }
                    return ("*", link.outputIndex)
                }
            )
        }

        let orderedIO = schema.inputIO.filter { !$0.widget } + schema.inputIO.filter { $0.widget }
        let candidates = orderedIO.map { io -> Candidate in
            let link = node.inputs[io.name]?.linkValue.map { LinkRef(nodeId: $0.nodeId, outputIndex: $0.outputIndex) }
            return Candidate(type: io.type, value: link)
        }
        let socketCount = orderedIO.filter { !$0.widget }.count
        return Unit(
            key: key,
            inputs: candidates,
            sockets: socketCount,
            hasSchema: true,
            outputType: { link in
                guard link.outputIndex >= 0, link.outputIndex < schema.outputTypes.count else { return nil }
                return (schema.outputTypes[link.outputIndex], link.outputIndex)
            }
        )
    }

    private static func makeSubgraphUnit(
        key: String,
        nodes: [String: WorkflowNode],
        classSchemas: [String: NodeClassSchema]
    ) -> Unit {
        let ids = nodes.keys.sorted(by: PortalNodeTree.compareNodeIds)
        let inside = ids.filter { PortalNodeTree.coveredBy($0, key: key) }

        var enteringOrder: [String] = []
        var enteringMap: [String: Candidate] = [:]
        for id in inside {
            guard let node = nodes[id] else { continue }
            let io = classSchemas[node.classType]?.inputIO ?? []
            let typeByName = Dictionary(io.map { ($0.name, $0.type) }, uniquingKeysWith: { first, _ in first })
            for name in node.orderedInputKeys(includeLinks: true) {
                guard let link = node.inputs[name]?.linkValue,
                      !PortalNodeTree.coveredBy(link.nodeId, key: key) else { continue }
                let source = nodes[link.nodeId]
                let sourceOut: String? = {
                    guard let s = source, let sc = classSchemas[s.classType],
                          link.outputIndex >= 0, link.outputIndex < sc.outputTypes.count else { return nil }
                    return sc.outputTypes[link.outputIndex]
                }()
                let type = typeByName[name] ?? sourceOut ?? "*"
                let tag = "\(link.nodeId):\(link.outputIndex)"
                if enteringMap[tag] == nil {
                    enteringOrder.append(tag)
                    enteringMap[tag] = Candidate(type: type, value: LinkRef(nodeId: link.nodeId, outputIndex: link.outputIndex))
                }
            }
        }

        var leaving: [String] = []
        for id in ids where !PortalNodeTree.coveredBy(id, key: key) {
            guard let node = nodes[id] else { continue }
            for name in node.orderedInputKeys(includeLinks: true) {
                guard let link = node.inputs[name]?.linkValue,
                      PortalNodeTree.coveredBy(link.nodeId, key: key) else { continue }
                let tag = "\(link.nodeId):\(link.outputIndex)"
                if !leaving.contains(tag) {
                    leaving.append(tag)
                }
            }
        }

        let inputs = enteringOrder.compactMap { enteringMap[$0] }
        return Unit(
            key: key,
            inputs: inputs,
            sockets: inputs.count,
            hasSchema: true,
            outputType: { link in
                guard let src = nodes[link.nodeId],
                      let sc = classSchemas[src.classType],
                      link.outputIndex >= 0, link.outputIndex < sc.outputTypes.count,
                      let idx = leaving.firstIndex(of: "\(link.nodeId):\(link.outputIndex)") else {
                    // Offline subgraph fallback
                    if classSchemas[nodes[link.nodeId]?.classType ?? ""] == nil,
                       let idx = leaving.firstIndex(of: "\(link.nodeId):\(link.outputIndex)") {
                        return ("*", idx)
                    }
                    return nil
                }
                return (sc.outputTypes[link.outputIndex], idx)
            }
        )
    }

    private static func pickInput(unit: Unit, type: String, index: Int) -> LinkRef? {
        if index >= 0 && index < unit.sockets, let same = unit.inputs[index].value, typesMatch(type, unit.inputs[index].type) {
            return same
        }
        return unit.inputs.first(where: { $0.value != nil && typesMatch(type, $0.type) })?.value
    }

    private static func inferredPortType(for key: String) -> String {
        let lower = key.lowercased()
        if lower.contains("model") { return "MODEL" }
        if lower.contains("clip") { return "CLIP" }
        if lower.contains("vae") { return "VAE" }
        if lower.contains("latent") || lower == "samples" { return "LATENT" }
        if lower.contains("positive") || lower.contains("negative") || lower.contains("conditioning") { return "CONDITIONING" }
        if lower.contains("image") || lower == "pixels" { return "IMAGE" }
        if lower.contains("mask") { return "MASK" }
        return "*"
    }

    static func activeBypassKeys(nodes: [String: WorkflowNode], bypassed: Set<String>) -> [String] {
        let ids = Array(nodes.keys)
        return bypassed
            .filter { key in ids.contains { PortalNodeTree.coveredBy($0, key: key) } }
            .sorted { lhs, rhs in
                let lc = lhs.split(separator: ":").count
                let rc = rhs.split(separator: ":").count
                return lc != rc ? lc < rc : PortalNodeTree.compareNodeIds(lhs, rhs)
            }
    }

    static func bypassedBy(_ id: String, bypassed: Set<String>) -> String? {
        for candidate in PortalNodeTree.prefixChain(id) + [id] {
            if bypassed.contains(candidate) { return candidate }
        }
        return nil
    }

    static func applyBypass(
        nodes: [String: WorkflowNode],
        bypassedKeys: Set<String>,
        classSchemas: [String: NodeClassSchema]
    ) -> BypassResult {
        let keys = activeBypassKeys(nodes: nodes, bypassed: bypassedKeys)
        var unitOf: [String: String] = [:]
        for id in nodes.keys {
            if let key = (PortalNodeTree.prefixChain(id) + [id]).first(where: { keys.contains($0) }) {
                unitOf[id] = key
            }
        }
        let removed = Set(unitOf.keys)
        if removed.isEmpty {
            return BypassResult(nodes: nodes, dropped: [], passes: [:], removed: [])
        }

        var unitCache: [String: Unit] = [:]
        func unit(for key: String) -> Unit {
            if let found = unitCache[key] { return found }
            let created: Unit
            if let node = nodes[key] {
                created = makeNodeUnit(key: key, node: node, schema: classSchemas[node.classType])
            } else {
                created = makeSubgraphUnit(key: key, nodes: nodes, classSchemas: classSchemas)
            }
            unitCache[key] = created
            return created
        }

        var passesMap: [String: [(String, BypassPassThrough)]] = [:]
        func recordPass(key: String, link: LinkRef, pass: BypassPassThrough) {
            let tag = "\(link.nodeId):\(link.outputIndex)"
            var list = passesMap[key] ?? []
            if let idx = list.firstIndex(where: { $0.0 == tag }) {
                list[idx] = (tag, pass)
            } else {
                list.append((tag, pass))
            }
            passesMap[key] = list
        }

        enum ResolveOutcome {
            case link(LinkRef)
            case fail(bypassKey: String, type: String)
        }

        func resolve(_ link: LinkRef, downstreamInputName: String, seen: Set<String>) -> ResolveOutcome {
            guard let key = unitOf[link.nodeId] else { return .link(link) }
            let current = unit(for: key)
            let output = current.outputType(link)
            let tag = "\(key)|\(link.nodeId):\(link.outputIndex)"
            guard let output, !seen.contains(tag) else {
                recordPass(key: key, link: link, pass: BypassPassThrough(type: output?.type ?? "*", from: nil))
                return .fail(bypassKey: key, type: output?.type ?? "*")
            }
            let effectiveType: String
            if !current.hasSchema && output.type == "*" {
                effectiveType = inferredPortType(for: downstreamInputName)
            } else {
                effectiveType = output.type
            }
            guard let next = pickInput(unit: current, type: effectiveType, index: output.index) else {
                recordPass(key: key, link: link, pass: BypassPassThrough(type: effectiveType, from: nil))
                return .fail(bypassKey: key, type: effectiveType)
            }
            var nextSeen = seen
            nextSeen.insert(tag)
            let res = resolve(next, downstreamInputName: downstreamInputName, seen: nextSeen)
            switch res {
            case .link(let finalLink):
                recordPass(key: key, link: link, pass: BypassPassThrough(type: effectiveType, from: finalLink))
            case .fail:
                recordPass(key: key, link: link, pass: BypassPassThrough(type: effectiveType, from: nil))
            }
            return res
        }

        var dropped: [DroppedLink] = []
        var outNodes: [String: WorkflowNode] = [:]
        for id in nodes.keys.sorted(by: PortalNodeTree.compareNodeIds) where !removed.contains(id) {
            guard var node = nodes[id] else { continue }
            var changed = false
            for name in node.orderedInputKeys(includeLinks: true) {
                guard let link = node.inputs[name]?.linkValue, removed.contains(link.nodeId) else { continue }
                changed = true
                let outcome = resolve(LinkRef(nodeId: link.nodeId, outputIndex: link.outputIndex), downstreamInputName: name, seen: [])
                switch outcome {
                case .link(let resolvedLink):
                    node.inputs[name] = .link(nodeId: resolvedLink.nodeId, outputIndex: resolvedLink.outputIndex)
                case .fail(let failKey, let failType):
                    node.inputs.removeValue(forKey: name)
                    let spec = classSchemas[node.classType]?.inputIO.first(where: { $0.name == name })
                    dropped.append(DroppedLink(
                        consumer: id,
                        input: name,
                        required: spec?.required ?? true,
                        type: failType,
                        bypass: failKey
                    ))
                }
            }
            outNodes[id] = changed ? node : nodes[id]!
        }

        let passes = passesMap.mapValues { $0.map(\.1) }
        return BypassResult(nodes: outNodes, dropped: dropped, passes: passes, removed: removed)
    }

    static func previewBypass(
        nodes: [String: WorkflowNode],
        bypassedKeys: Set<String>,
        key: String,
        classSchemas: [String: NodeClassSchema]
    ) -> (passes: [BypassPassThrough], dropped: [DroppedLink], inputs: [BypassInput]) {
        var nextKeys = bypassedKeys
        nextKeys.insert(key)
        let result = applyBypass(nodes: nodes, bypassedKeys: nextKeys, classSchemas: classSchemas)
        let unit: Unit
        if let node = nodes[key] {
            unit = makeNodeUnit(key: key, node: node, schema: classSchemas[node.classType])
        } else {
            unit = makeSubgraphUnit(key: key, nodes: nodes, classSchemas: classSchemas)
        }
        let inputs = unit.inputs.compactMap { c -> BypassInput? in
            guard let v = c.value else { return nil }
            return BypassInput(type: c.type, from: v)
        }
        return (
            passes: result.passes[key] ?? [],
            dropped: result.dropped.filter { $0.bypass == key },
            inputs: inputs
        )
    }

    static func missingSources(in nodes: [String: WorkflowNode]) -> [MissingSource] {
        var problems: [MissingSource] = []
        for consumer in nodes.keys.sorted(by: PortalNodeTree.compareNodeIds) {
            guard let node = nodes[consumer] else { continue }
            for input in node.orderedInputKeys(includeLinks: true) {
                guard let link = node.inputs[input]?.linkValue else { continue }
                let isSelf = (link.nodeId == consumer)
                if isSelf || nodes[link.nodeId] == nil {
                    problems.append(MissingSource(consumer: consumer, input: input, isSelfLoop: isSelf))
                }
            }
        }
        return problems
    }

    static func checkRunPrompt(
        workflow: WorkflowDocument,
        classSchemas: [String: NodeClassSchema]
    ) -> RunPromptCheck {
        let executableNodes = withoutUiOnlyNodes(workflow.nodes)
        let bypassRes = applyBypass(nodes: executableNodes, bypassedKeys: workflow.bypassedNodeIDs, classSchemas: classSchemas)
        var promptNodes = bypassRes.nodes
        var missing: [MissingSource] = []

        for problem in missingSources(in: promptNodes) {
            guard var node = promptNodes[problem.consumer] else { continue }
            let socket = classSchemas[node.classType]?.inputIO.first(where: { $0.name == problem.input })
            if socket?.required != false {
                missing.append(problem)
                continue
            }
            // Disconnected optional socket can be omitted on the wire.
            node.inputs.removeValue(forKey: problem.input)
            promptNodes[problem.consumer] = node
        }

        let remaining = Array(promptNodes.values)
        let allSchemasKnown = !remaining.isEmpty && remaining.allSatisfy { classSchemas[$0.classType] != nil }
        let noOutputs = !bypassRes.removed.isEmpty
            && allSchemasKnown
            && !remaining.contains(where: { classSchemas[$0.classType]?.outputNode == true })
        let removedOutputId = noOutputs
            ? bypassRes.removed.first(where: { nid in
                guard let ct = executableNodes[nid]?.classType else { return false }
                return classSchemas[ct]?.outputNode == true
            })
            : nil

        return RunPromptCheck(
            nodes: promptNodes,
            dropped: bypassRes.dropped,
            passes: bypassRes.passes,
            removed: bypassRes.removed,
            missing: missing,
            blocking: bypassRes.dropped.filter(\.required),
            noOutputs: noOutputs,
            outputBypass: removedOutputId.flatMap { bypassedBy($0, bypassed: workflow.bypassedNodeIDs) }
        )
    }

    static func runRefusal(
        check: RunPromptCheck,
        workflow: WorkflowDocument,
        classSchemas: [String: NodeClassSchema]
    ) -> RunRefusal? {
        func titleOf(_ id: String) -> String {
            if let node = workflow.nodes[id] {
                if !node.title.isEmpty { return node.title }
                return classSchemas[node.classType]?.displayName ?? node.classType
            }
            return PortalNodeTree.subgraphTitle(id)
        }

        if let problem = check.missing.first {
            let t = titleOf(problem.consumer)
            let label = PortalDynamicInputs.parameterLabel(key: problem.input, spec: nil)
            let msg = problem.isSelfLoop
                ? "\(t) has a loop in its \(label) input. Check the source in the original workflow."
                : "\(t) needs a source for \(label). Check the source in the original workflow."
            return RunRefusal(title: "Missing input", message: msg)
        }
        if let first = check.blocking.first {
            let consumer = titleOf(first.consumer)
            let more = check.blocking.count > 1 ? " (and \(check.blocking.count - 1) more)" : ""
            return RunRefusal(
                title: "Can't queue this run",
                message: "\(consumer) needs its \(first.input) input\(more). Enable \(titleOf(first.bypass)), or bypass \(consumer) too."
            )
        }
        if check.noOutputs {
            return RunRefusal(
                title: "Can't queue this run",
                message: "Every output node is bypassed, so nothing would be saved."
            )
        }
        return nil
    }
}

// MARK: - 4. Power LoRA Stack (`src/features/comfy-node/utils/power-lora.ts`)

enum PortalPowerLora {
    static let supportedClasses: Set<String> = [
        "Power Lora Loader (rgthree)",
        "PowerLoraLoader",
        "H3PowerLoraStack",
    ]

    struct Row: Identifiable, Equatable {
        let key: String
        var on: Bool
        var lora: String
        var strength: Double
        var strengthTwo: Double?
        var rawObject: [String: NodeValue]
        var id: String { key }
    }

    static func isPowerLoraClass(_ classType: String) -> Bool {
        supportedClasses.contains(classType)
    }

    static func rowNumber(from key: String) -> Int? {
        let lower = key.lowercased()
        guard lower.hasPrefix("lora_"), let n = Int(lower.dropFirst(5)), n >= 0 else { return nil }
        return n
    }

    static func isPowerLoraObject(_ value: NodeValue) -> Bool {
        guard let obj = value.objectValue else { return false }
        return obj["on"] != nil && obj["lora"] != nil && obj["strength"] != nil
    }

    /// Identifies rgthree internal UI-only widget keys (`PowerLoraLoaderHeaderWidget`, `➕ Add Lora`, etc.)
    /// that must stay preserved in `inputs` for lossless submission without showing raw editor fields.
    static func isInternalWidgetKey(_ key: String, value: NodeValue) -> Bool {
        let lower = key.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if lower == "powerloraloaderheaderwidget" {
            return true
        }
        if let obj = value.objectValue,
           let typeStr = obj["type"]?.stringValue?.lowercased(),
           typeStr == "powerloraloaderheaderwidget" {
            return true
        }
        let stripped = lower
            .replacingOccurrences(of: "➕", with: "")
            .replacingOccurrences(of: "+", with: "")
            .replacingOccurrences(of: "_", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if stripped == "add lora" || stripped == "add a lora" || stripped == "flexibleoptionalinputtype" {
            return true
        }
        return false
    }

    static func entries(from inputs: [String: NodeValue]) -> [Row] {
        inputs.compactMap { key, value -> (Int, Row)? in
            guard let num = rowNumber(from: key),
                  isPowerLoraObject(value),
                  let obj = value.objectValue else { return nil }
            let on = obj["on"]?.boolValue ?? true
            let lora = obj["lora"]?.stringValue ?? "None"
            let strength = obj["strength"]?.doubleValue ?? 1.0
            let strengthTwo = obj["strengthTwo"]?.doubleValue
            return (num, Row(key: key, on: on, lora: lora, strength: strength, strengthTwo: strengthTwo, rawObject: obj))
        }
        .sorted { $0.0 < $1.0 }
        .map(\.1)
    }

    static func nextKey(in inputs: [String: NodeValue]) -> String {
        let maxNum = inputs.keys.compactMap(rowNumber(from:)).max() ?? 0
        return "lora_\(maxNum + 1)"
    }

    static func newRowValue() -> NodeValue {
        .object([
            "on": .bool(true),
            "lora": .string("None"),
            "strength": .double(1.0),
        ])
    }

    static func hasSeparateClipStrength(row: Row, classType: String) -> Bool {
        row.strengthTwo != nil || classType == "PowerLoraLoader"
    }

    /// Patches only the edited fields while preserving every unknown field in the row object losslessly.
    static func patchedObject(
        existing: [String: NodeValue],
        on: Bool? = nil,
        lora: String? = nil,
        strength: Double? = nil,
        strengthTwo: Double?? = nil
    ) -> NodeValue {
        var next = existing
        if let on { next["on"] = .bool(on) }
        if let lora { next["lora"] = .string(lora) }
        if let strength { next["strength"] = .double(strength) }
        if let strengthTwo {
            if let v = strengthTwo {
                next["strengthTwo"] = .double(v)
            } else {
                next.removeValue(forKey: "strengthTwo")
            }
        }
        return .object(next)
    }
}

/// Resolve literal text after handling links, sensitive values and choices.
/// Some servers don't send the input schema until well after Run opens.
enum NodeTextInput {
    case prompt, schedule, multiline, singleLine

    init(classType: String, key: String, schema: NodeInputSchema?) {
        if classType == "ManualSigmas" && key == "sigmas" {
            self = .schedule
        } else if PortalDynamicInputs.isPromptKey(key) {
            self = .prompt
        } else if classType == "PrimitiveStringMultiline" || schema?.kind == .multilineString {
            self = .multiline
        } else {
            self = .singleLine
        }
    }
}

/// ManualSigmas reads every numeric token. Match the node and Expo's
/// comfy-node/utils/sigmas.ts without reformatting the user's schedule.
struct ManualSigmaSchedule {
    private static let token = try? NSRegularExpression(pattern: #"[-+]?[0-9]*\.*[0-9]+"#)
    let count: Int

    init(_ text: String) {
        let raw = text as NSString
        var count = 0
        Self.token?.enumerateMatches(in: text, range: NSRange(location: 0, length: raw.length)) { match, _, _ in
            guard let match, Double(raw.substring(with: match.range))?.isFinite == true else { return }
            count += 1
        }
        self.count = count
    }

    var steps: Int { max(0, count - 1) }
    var hint: String {
        guard steps > 0 else { return "Enter at least two numbers, highest first." }
        return "\(count) sigmas · \(steps) \(steps == 1 ? "step" : "steps")"
    }
}

// MARK: - 5. Dynamic Combos, VHS Format Widgets, CustomCombo, Sensitive Fields & Labels

enum PortalDynamicInputs {
    private static let acronyms: [String: String] = [
        "cfg": "CFG", "clip": "CLIP", "vae": "VAE", "lora": "LoRA", "unet": "UNet",
        "id": "ID", "url": "URL", "api": "API", "fps": "FPS", "crf": "CRF",
        "rgb": "RGB", "rgba": "RGBA", "sd": "SD", "sdxl": "SDXL",
        "gpu": "GPU", "cpu": "CPU", "vram": "VRAM", "vhs": "VHS", "lcm": "LCM", "ipadapter": "IPAdapter",
    ]

    static let pairedPartners: [String: String] = [
        "width": "height",
        "x": "y",
        "offset_x": "offset_y",
        "x_offset": "y_offset",
    ]

    /// Explicit `secure: true` node fields from legacy 1089 (`OpenAICompatibleChat`, `AIOPromptEnhancer`).
    static let explicitSecureFields: [String: Set<String>] = [
        "OpenAICompatibleChat": ["api_key"],
        "AIOPromptEnhancer": ["api_key"],
    ]

    /// Fallback SaveVideo container -> codec dynamic children when `/object_info` is offline.
    static let saveVideoFormatChildren: [String: [String: NodeInputSchema]] = {
        func codec(_ opts: [String]) -> NodeInputSchema {
            NodeInputSchema(name: "codec", kind: .combo, options: opts, defaultValue: .string("auto"), advanced: true)
        }
        return [
            "auto": ["codec": codec(["auto", "h264", "av1"])],
            "mp4": ["codec": codec(["auto", "h264", "av1"])],
            "mkv": ["codec": codec(["auto", "h264", "av1"])],
            "webm": ["codec": codec(["auto", "av1"])],
        ]
    }()

    private static let fallbackSamplers: [String] = [
        "euler", "euler_ancestral", "heun", "dpm_2", "dpm_2_ancestral",
        "lms", "dpm_fast", "dpm_adaptive", "dpmpp_2s_ancestral", "dpmpp_sde",
        "dpmpp_2m", "dpmpp_2m_sde", "dpmpp_3m_sde", "ddim", "uni_pc", "lcm"
    ]

    private static let fallbackSchedulers: [String] = [
        "normal", "karras", "exponential", "sgm_uniform", "simple", "ddim_uniform", "beta"
    ]

    static func isPromptKey(_ key: String) -> Bool {
        ["text", "prompt", "text_g", "text_l", "positive_prompt", "negative_prompt"].contains(key)
    }

    static func isVisible(
        classType: String, key: String, schema: NodeInputSchema?, inputs: [String: NodeValue]
    ) -> Bool {
        guard let value = inputs[key], !value.isLink, schema?.hidden != true else { return false }
        if PortalPowerLora.isPowerLoraClass(classType) {
            if PortalPowerLora.rowNumber(from: key) != nil && PortalPowerLora.isPowerLoraObject(value) { return false }
            if PortalPowerLora.isInternalWidgetKey(key, value: value) { return false }
        }
        if key == "control_after_generate", inputs["seed"] != nil || inputs["noise_seed"] != nil { return false }
        return NodeCatalog.isShown(key, of: classType, inputs: inputs)
    }

    /// The same choices and dependent fields apply to pinned inputs and the full editor.
    static func choices(
        classType: String, key: String, schema: NodeInputSchema?, current: String, inputs: [String: NodeValue]
    ) -> [String]? {
        // A native JSON boolean with precisely two boolean options uses the same
        // switch as a BOOLEAN socket. A custom or dependent combo must keep its picker.
        if case .bool = inputs[key], let schema, !schema.customCombo, schema.optionWidgets == nil,
           schema.options.count == 2, schema.scalarOptions?["false"] == .bool(false),
           schema.scalarOptions?["true"] == .bool(true) {
            return nil
        }
        var options = schema?.options ?? []
        if classType == "CustomCombo" && key == "choice" {
            let custom = customComboOptions(from: inputs)
            if !custom.isEmpty { options = custom }
        }
        if options.isEmpty {
            switch key {
            case "sampler_name": options = fallbackSamplers
            case "scheduler": options = fallbackSchedulers
            case "add_noise", "return_with_leftover_noise":
                guard classType == "KSamplerAdvanced" else { return nil }
                options = ["enable", "disable"]
            case "channel" where classType == "LoadImageMask":
                options = ["alpha", "red", "green", "blue"]
            case "channel" where classType == "ImageToMask":
                options = ["red", "green", "blue", "alpha"]
            case "upscale_method":
                switch classType {
                case "ImageScale", "ImageScaleBy": options = ["nearest-exact", "bilinear", "area", "bicubic", "lanczos"]
                case "LatentUpscale", "LatentUpscaleBy": options = ["nearest-exact", "bilinear", "area", "bicubic", "bislerp"]
                default: return nil
                }
            case "crop" where ["ImageScale", "LatentUpscale", "CLIPVisionEncode"].contains(classType):
                options = ["disabled", "center"]
            case "format" where classType == "SaveVideo": options = ["auto", "mp4", "mkv", "webm"]
            default: return nil
            }
        }
        // Preserve a currently configured value even if the server no longer advertises it.
        if !options.contains(current), !current.isEmpty { options.insert(current, at: 0) }
        var seen = Set<String>()
        return options.filter { seen.insert($0).inserted }
    }

    static func select(
        _ choice: String, for key: String, classType: String,
        schemas: [String: NodeInputSchema], inputs: inout [String: NodeValue]
    ) {
        guard inputs[key]?.isLink != true else { return }
        let spec = resolveInputSpec(classSchemas: schemas, key: key, inputs: inputs)
        if classType == "CustomCombo" && key == "choice" {
            applyCustomComboChoice(inputs: &inputs, choice: choice)
        } else if spec?.dynamicChildren != nil || (classType == "SaveVideo" && key == "format") {
            applyDynamicComboChange(
                inputs: &inputs, comboKey: key, nextOption: choice,
                children: spec?.dynamicChildren, classType: classType
            )
        } else if let widgets = spec?.optionWidgets {
            applyOptionWidgetChange(
                inputs: &inputs, comboKey: key, nextOption: choice,
                widgets: widgets, ownInputKeys: Set(schemas.keys)
            )
            if let value = spec?.scalarOptions?[choice] { inputs[key] = value }
        } else {
            inputs[key] = spec?.choiceValue(choice) ?? .string(choice)
        }
    }

    /// Authors sometimes copy the wire key into display_name. Keep intentional
    /// captions (including localization and units), but still translate raw keys.
    private static func authoredLabel(key: String, spec: NodeInputSchema?) -> String? {
        guard let label = spec?.displayName?.trimmingCharacters(in: .whitespacesAndNewlines),
              !label.isEmpty, label != key, label != spec?.name else { return nil }
        if label.contains("_"), !label.contains(" ") {
            return parameterLabel(key: label, spec: nil)
        }
        return label
    }

    /// Use one vocabulary in the card, the full editor and the source list.
    static func editorLabel(
        key: String, classType: String, spec: NodeInputSchema?, inputs: [String: NodeValue]
    ) -> String {
        if let name = NodeCatalog.field(key, of: classType)?.title { return name }
        if let name = authoredLabel(key: key, spec: spec) { return name }
        switch key {
        case "channel" where classType == "LoadImageMask": return "Mask channel"
        case "text_g": return "Global prompt"
        case "text_l": return "Local prompt"
        case "sampler_name": return "Sampler"
        case "scheduler": return "Scheduler"
        case "ckpt_name", "checkpoint_name": return "Checkpoint"
        case "lora_name": return "LoRA"
        case "vae_name": return "VAE"
        case "clip_name" where classType == "CLIPVisionLoader": return "CLIP Vision"
        case "clip_name", "text_encoder_name": return "Text encoder"
        case "unet_name": return "Model"
        case "noise_seed": return inputs["seed"] == nil ? "Seed" : "Noise seed"
        case "cfg": return "CFG"
        case "batch_size": return "Batch size"
        case "length" where classType.localizedCaseInsensitiveContains("video"): return "Frames"
        default:
            return parameterLabel(key: key.split(separator: ".").last.map(String.init) ?? key, spec: spec)
        }
    }

    static func parameterLabel(key: String, spec: NodeInputSchema?) -> String {
        if let label = authoredLabel(key: key, spec: spec) { return label }
        switch key {
        case "strength_model": return "Model strength"
        case "strength_clip": return "CLIP strength"
        case "frame_load_cap": return "Frame limit"
        case "select_every_nth": return "Frame interval"
        case "force_rate": return "Override FPS"
        case "return_with_leftover_noise": return "Keep leftover noise"
        case "clip_name1": return "Text encoder 1"
        case "clip_name2": return "Text encoder 2"
        case "clip_name3": return "Text encoder 3"
        case "clip_name4": return "Text encoder 4"
        default: break
        }
        let splitCamel = key.replacingOccurrences(of: "([a-z])([A-Z])", with: "$1 $2", options: .regularExpression)
        let words = splitCamel
            .components(separatedBy: CharacterSet(charactersIn: " _."))
            .filter { !$0.isEmpty }
            .map { w in acronyms[w.lowercased()] ?? w.lowercased() }
        guard let first = words.first else { return key }
        let rest = words.dropFirst()
        let head = acronyms[first.lowercased()] ?? (first.prefix(1).uppercased() + first.dropFirst())
        return ([head] + rest).joined(separator: " ")
    }

    static func resolveInputSpec(
        classSchemas: [String: NodeInputSchema],
        key: String,
        inputs: [String: NodeValue]
    ) -> NodeInputSchema? {
        if let direct = classSchemas[key] { return direct }
        if let dot = key.firstIndex(of: ".") {
            let parentKey = String(key[..<dot])
            let childKey = String(key[key.index(after: dot)...])
            if let nested = nestedSpec(classSchemas[parentKey], at: parentKey, below: childKey, inputs: inputs) { return nested }
            if parentKey == "format", childKey == "codec",
               let selected = inputs["format"]?.stringValue,
               let fallbackChild = saveVideoFormatChildren[selected]?["codec"] {
                return fallbackChild
            }
            return nil
        }
        for (comboKey, spec) in classSchemas {
            guard let widgets = spec.optionWidgets,
                  let selected = inputs[comboKey]?.stringValue,
                  let found = widgets[selected]?[key] else { continue }
            return found
        }
        return nil
    }

    /// A choice can bring inputs that are choices with inputs of their own: `format.codec.encoding.crf`.
    private static func nestedSpec(
        _ parent: NodeInputSchema?, at path: String, below rest: String, inputs: [String: NodeValue]
    ) -> NodeInputSchema? {
        guard let selected = inputs[path]?.stringValue, let children = parent?.dynamicChildren?[selected] else { return nil }
        if let child = children[rest] { return child }
        guard let dot = rest.firstIndex(of: ".") else { return nil }
        let name = String(rest[..<dot])
        return nestedSpec(children[name], at: "\(path).\(name)", below: String(rest[rest.index(after: dot)...]), inputs: inputs)
    }

    /// Ports `dynamicComboUpdates` (`schema-inputs.ts:108-130`) + SaveVideo codec compatibility fallback.
    static func applyDynamicComboChange(
        inputs: inout [String: NodeValue],
        comboKey: String,
        nextOption: String,
        children: [String: [String: NodeInputSchema]]?,
        classType: String = ""
    ) {
        inputs[comboKey] = .string(nextOption)
        let prefix = "\(comboKey)."
        let effectiveChildren = children ?? (classType == "SaveVideo" && comboKey == "format" ? saveVideoFormatChildren : nil)
        let nextChildren = effectiveChildren?[nextOption] ?? [:]

        for key in Array(inputs.keys) where key.hasPrefix(prefix) {
            let childName = String(key.dropFirst(prefix.count))
            // What belongs to a child that stays is looked at with that child.
            let owner = childName.prefix { $0 != "." }
            if nextChildren[childName] == nil, nextChildren[String(owner)]?.dynamicChildren == nil {
                inputs.removeValue(forKey: key)
            }
        }
        for (childName, spec) in nextChildren {
            let fullKey = prefix + childName
            if spec.kind == .link { continue }
            if let existing = inputs[fullKey] {
                if spec.kind == .combo, existing.stringValue != nil, !fitsSpec(existing, spec: spec) {
                    inputs[fullKey] = spec.defaultValue ?? spec.options.first.map(spec.choiceValue) ?? existing
                }
            } else if let def = spec.defaultValue {
                inputs[fullKey] = def
            } else if spec.kind == .combo, let first = spec.options.first {
                inputs[fullKey] = spec.choiceValue(first)
            }
            if let grandchildren = spec.dynamicChildren, let choice = inputs[fullKey]?.stringValue {
                applyDynamicComboChange(inputs: &inputs, comboKey: fullKey, nextOption: choice, children: grandchildren)
            }
        }
    }

    /// Ports `optionWidgetUpdates` (`schema-inputs.ts:251-274`) for VHS_VideoCombine `format` widgets.
    static func applyOptionWidgetChange(
        inputs: inout [String: NodeValue],
        comboKey: String,
        nextOption: String,
        widgets: [String: [String: NodeInputSchema]],
        ownInputKeys: Set<String>
    ) {
        inputs[comboKey] = .string(nextOption)
        let nextSpecs = widgets[nextOption] ?? [:]
        let allWidgetKeys = Set(widgets.values.flatMap(\.keys))

        for key in allWidgetKeys {
            if nextSpecs[key] != nil || ownInputKeys.contains(key) || key == comboKey { continue }
            if let existing = inputs[key], !existing.isLink {
                inputs.removeValue(forKey: key)
            }
        }
        for (key, spec) in nextSpecs {
            if spec.kind == .link { continue }
            if let current = inputs[key] {
                if current.isLink { continue }
                if fitsSpec(current, spec: spec) { continue }
            }
            if let initial = initialValue(for: spec) {
                inputs[key] = initial
            }
        }
    }

    private static func fitsSpec(_ value: NodeValue, spec: NodeInputSchema) -> Bool {
        switch spec.kind {
        case .combo, .imageUpload:
            guard let s = spec.choiceTitle(value) else { return false }
            return spec.options.isEmpty || (spec.options.contains(s) && spec.choiceValue(s) == value)
        case .int, .float:
            guard let n = value.doubleValue, n.isFinite else { return false }
            if let mn = spec.min, n < mn { return false }
            if let mx = spec.max, n > mx { return false }
            return true
        case .bool:
            return value.boolValue != nil
        case .string, .multilineString:
            return value.stringValue != nil
        case .link:
            return false
        }
    }

    private static func initialValue(for spec: NodeInputSchema) -> NodeValue? {
        if let def = spec.defaultValue { return def }
        switch spec.kind {
        case .combo, .imageUpload: return spec.options.first.map(spec.choiceValue)
        case .bool: return .bool(false)
        case .string, .multilineString: return .string("")
        case .int: return Int(exactly: (spec.min ?? 0).rounded(.towardZero)).map(NodeValue.int)
        case .float: return .double(spec.min ?? 0)
        case .link: return nil
        }
    }

    // MARK: CustomCombo (`custom-combo.ts`)

    static func customComboOptions(from inputs: [String: NodeValue]) -> [String] {
        inputs.compactMap { key, value -> (Int, String)? in
            let lower = key.lowercased()
            guard lower.hasPrefix("option") else { return nil }
            let suffix = lower.dropFirst(6).trimmingCharacters(in: CharacterSet(charactersIn: "_"))
            guard let idx = Int(suffix),
                  let str = value.stringValue,
                  !str.isEmpty else { return nil }
            return (idx, str)
        }
        .sorted { $0.0 < $1.0 }
        .map(\.1)
    }

    static func applyCustomComboChoice(inputs: inout [String: NodeValue], choice: String) {
        inputs["choice"] = .string(choice)
        if inputs["index"]?.intValue != nil {
            let opts = customComboOptions(from: inputs)
            if let pos = opts.firstIndex(of: choice) {
                inputs["index"] = .int(pos)
            }
        }
    }

    // MARK: Sensitive Fields (`sensitive-input.ts`)

    static func isSensitiveField(
        classType: String,
        key: String,
        schema: NodeInputSchema?,
        value: NodeValue? = nil
    ) -> Bool {
        if schema?.isSensitive == true { return true }
        if explicitSecureFields[classType]?.contains(key) == true { return true }
        // Dynamic combo keys are qualified, e.g. "provider.api_key".
        if SecretRedactor.isSensitiveFieldName(key.replacingOccurrences(of: ".", with: "_")) { return true }
        guard case .string(let str) = value else { return false }
        if SecretRedactor.containsCredentialPattern(str) { return true }
        if str.contains("://") {
            let lower = str.lowercased()
            if lower.contains("token=") || lower.contains("api_key=") || lower.contains("sig=") || lower.contains("x-amz-signature=") || lower.contains("@") {
                return true
            }
        }
        return false
    }

    static func isChangedFromDefault(value: NodeValue?, spec: NodeInputSchema?) -> Bool {
        guard let value, !value.isLink, let spec else { return false }
        let fallback = spec.defaultValue ?? (spec.kind == .combo ? spec.options.first.map(spec.choiceValue) : nil)
        guard let fallback else { return false }
        switch spec.kind {
        case .int, .float:
            guard let cur = value.doubleValue, let base = fallback.doubleValue else { return false }
            let step = spec.step ?? (spec.kind == .int ? 1.0 : 0.01)
            return abs(cur - base) > step / 2.0
        case .bool:
            return value.boolValue != fallback.boolValue
        default:
            return value.stringValue != fallback.stringValue
        }
    }
}

// MARK: - 6. RGB Color Control (`color-value.ts`)

enum PortalColorValue {
    static let maxColor: Int = 0xFFFFFF

    static func colorIntToHex(_ value: Int) -> String {
        let clamped = min(maxColor, max(0, value))
        return String(format: "#%06X", clamped)
    }

    static func parseHexColor(_ text: String) -> Int? {
        var hex = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if hex.hasPrefix("#") { hex.removeFirst() }
        let chars = Array(hex)
        if chars.count == 3, chars.allSatisfy(\.isHexDigit) {
            let expanded = chars.map { "\($0)\($0)" }.joined()
            return Int(expanded, radix: 16)
        }
        if chars.count == 6, chars.allSatisfy(\.isHexDigit) {
            return Int(hex, radix: 16)
        }
        return nil
    }

    static func isColorIntField(classType: String, key: String, schema: NodeInputSchema?) -> Bool {
        if schema?.displayHint == "color" { return true }
        if classType == "EmptyImage" && key == "color" {
            if let s = schema, let mx = s.max, mx != Double(maxColor) { return false }
            return true
        }
        return false
    }
}

// MARK: - 7. ResolutionSelector (`resolution.ts`)

enum PortalResolutionSelector {
    // Preserve the spelling used by imported graphs until the server supplies its own schema.
    static func fallback(classType: String, key: String, current: NodeValue?) -> NodeInputSchema? {
        guard classType == "ResolutionSelector" else { return nil }
        switch key {
        case "aspect_ratio":
            let labels = [
                "1:1 (Square)", "2:3 (Portrait Photo)", "3:2 (Photo)", "3:4 (Portrait Standard)",
                "4:3 (Standard)", "9:16 (Portrait Widescreen)", "16:9 (Widescreen)", "21:9 (Ultrawide)"
            ]
            let plain = current?.stringValue?.contains("(") == false
            return .init(name: key, kind: .combo, options: plain ? labels.map { String($0.prefix { $0 != " " }) } : labels)
        case "megapixels":
            return .init(name: key, kind: .float, min: 0.1, max: 16, step: 0.1)
        case "multiple", "divisible_by":
            return .init(name: key, kind: .int, min: 8, max: 128, step: 4, displayName: "Round to")
        default:
            return nil
        }
    }

    static func parseAspectRatio(_ label: String) -> (Double, Double)? {
        let pattern = #"^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let match = regex.firstMatch(in: label, range: NSRange(label.startIndex..., in: label)),
              let r1 = Range(match.range(at: 1), in: label),
              let r2 = Range(match.range(at: 2), in: label),
              let w = Double(label[r1]), let h = Double(label[r2]),
              w.isFinite, h.isFinite, w > 0, h > 0 else { return nil }
        return (w, h)
    }

    /// Python `round()` (banker's rounding: halves go to nearest even integer).
    static func roundHalfEven(_ value: Double) -> Int? {
        // Normalize tiny floating point errors near a half step to match the other clients.
        let lower = floor(value)
        let normalized = abs(value - lower - 0.5) <= 1e-9 ? lower + 0.5 : value
        return Int(exactly: normalized.rounded(.toNearestOrEven))
    }

    static func resolutionFor(aspectRatio: String, megapixels: Double, multiple: Int) -> (width: Int, height: Int)? {
        guard let (w, h) = parseAspectRatio(aspectRatio), megapixels.isFinite, megapixels > 0, multiple > 0 else { return nil }
        let scale = sqrt((megapixels * 1024.0 * 1024.0) / (w * h))
        func aligned(_ side: Double) -> Int? {
            guard let count = roundHalfEven((side * scale) / Double(multiple)), count > 0 else { return nil }
            let (pixels, overflow) = count.multipliedReportingOverflow(by: multiple)
            return overflow ? nil : pixels
        }
        guard let width = aligned(w), let height = aligned(h) else { return nil }
        return (width, height)
    }
}
