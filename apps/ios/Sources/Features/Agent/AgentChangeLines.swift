import Foundation

// MARK: - A change, ready to read

struct AgentChangeLine: Identifiable, Equatable {
    enum Change: Equatable {
        case value(from: String, to: String)
        case text(AgentWordChange)
    }

    let id: String
    let label: String
    let change: Change

    /// In the order they were made. A line takes the name its control has on Run, and that of the node when two
    /// controls share one.
    static func all(
        _ proposal: AgentEditProposal, workflow: WorkflowDocument?, schemas: [String: [String: NodeInputSchema]]
    ) -> [Self] {
        let order = workflow.map(WorkflowNodeOrder.init(workflow:))
        var found: [(node: String, line: Self)] = []
        for group in AgentNodeChanges.ordered(proposal) {
            let node = workflow?.nodes[group.id], specs = schemas[node?.classType ?? ""] ?? [:]
            let inputs = node.map { NodeInputs($0, schemas: specs) }
            let title = node.flatMap { order?.title($0) } ?? group.originalTitle
            let count = inputs.map { max(group.changes.count, $0.main.count + $0.advanced.count) } ?? 0
            for change in group.changes {
                let schema = PortalDynamicInputs.resolveInputSpec(classSchemas: specs, key: change.inputKey, inputs: node?.inputs ?? [:])
                let field = PortalDynamicInputs.editorLabel(
                    key: change.inputKey, classType: node?.classType ?? "", spec: schema, inputs: node?.inputs ?? [:]
                )
                let caption = NodeFieldCaption(title: title, field: field, count: count, isPrimaryText: node == nil)
                found.append((title, Self(id: change.id, label: caption.name, change: read(change, node: node, schema: schema))))
            }
            for toggle in group.toggles {
                let name = toggle.kind == .bypass ? "Bypass" : "On Run"
                found.append((title, Self(
                    id: toggle.id, label: "\(name) · \(title)", change: .value(from: toggle.before ? "On" : "Off", to: toggle.after ? "On" : "Off")
                )))
            }
        }
        let uses = Dictionary(grouping: found, by: \.line.label)
        return found.map { node, line in
            guard (uses[line.label]?.count ?? 0) > 1, line.label != node else { return line }
            return Self(id: line.id, label: "\(node) · \(line.label)", change: line.change)
        }
    }

    private static func read(_ change: AgentEditChange, node: WorkflowNode?, schema: NodeInputSchema?) -> Change {
        func isPrivate(_ value: NodeValue) -> Bool {
            PortalDynamicInputs.isSensitiveField(classType: node?.classType ?? "", key: change.inputKey, schema: schema, value: value)
        }
        guard !isPrivate(change.before), !isPrivate(change.after) else { return .value(from: "Private", to: "Private") }
        let isFile = node.map {
            NodeModelHelpers.modelDescriptor(for: $0, key: change.inputKey, schema: schema) != nil
                || NodeMediaHelpers.mediaDescriptor(for: $0, key: change.inputKey, schema: schema) != nil
        } ?? false
        func name(_ value: NodeValue, isRandom: Bool) -> String {
            if isRandom { return "Random" }
            switch value {
            case .double(let number): return number.formatted(.number.precision(.fractionLength(0...4)).grouping(.never))
            case .bool(let isOn): return isOn ? "On" : "Off"
            case .array, .object:
                let json = try? JSONSerialization.data(withJSONObject: value.toJSONObject(), options: [.sortedKeys])
                return json.flatMap { String(data: $0, encoding: .utf8) } ?? "Changed"
            default:
                guard let text = value.stringValue, !text.isEmpty else { return value.isLink ? "Connected" : "Empty" }
                return isFile ? NodeModelHelpers.displayStem(NodeModelHelpers.splitModelLabel(text).label)
                    : NodeChoiceName.display(text, key: change.inputKey)
            }
        }
        let old = name(change.before, isRandom: change.seedWasRandom == true)
        let new = name(change.after, isRandom: change.seedRandomAfter == true)
        if case .string = change.after, !isFile, max(old.count, new.count) > 40 || (old + new).contains(where: \.isNewline) {
            return .text(AgentWordChange(from: change.before.stringValue ?? "", to: new))
        }
        return .value(from: old, to: new)
    }
}

/// Keep the proposal's first-seen order. A pin or bypass belongs with the
/// other changes to the same node, even if several nodes share a title.
struct AgentNodeChanges: Identifiable {
    let id: String
    let originalTitle: String
    var changes: [AgentEditChange] = []
    var toggles: [AgentEditToggle] = []

    static func ordered(_ proposal: AgentEditProposal) -> [Self] {
        var keys: [String] = []
        var groups: [String: Self] = [:]
        for change in proposal.changes {
            if groups[change.nodeId] == nil { keys.append(change.nodeId) }
            groups[change.nodeId, default: Self(id: change.nodeId, originalTitle: change.nodeTitle)]
                .changes.append(change)
        }
        for toggle in proposal.toggles ?? [] {
            if groups[toggle.nodeId] == nil { keys.append(toggle.nodeId) }
            groups[toggle.nodeId, default: Self(id: toggle.nodeId, originalTitle: toggle.nodeTitle)]
                .toggles.append(toggle)
        }
        return keys.compactMap { groups[$0] }
    }
}
