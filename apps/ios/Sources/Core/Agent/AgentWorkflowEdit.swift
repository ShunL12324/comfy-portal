import Foundation

/// Builds and applies `workflow_edit` changes: values, seed modes, bypass and Run pins.
/// The same code applies and undoes, so an undo only succeeds while nothing else changed those fields.
enum AgentWorkflowEdit {
    struct Plan {
        var changes: [AgentEditChange] = []
        var toggles: [AgentEditToggle] = []
        var unchanged: [String] = []

        var isEmpty: Bool { changes.isEmpty && toggles.isEmpty }
    }

    // MARK: Build

    /// Validates every requested edit against the workflow and server schema. Any invalid edit rejects
    /// the whole call with code 4 and a reason per field, so the model can correct itself.
    static func plan(
        _ args: AgentToolArguments, workflow: WorkflowDocument, schemas: [String: [String: NodeInputSchema]]
    ) throws -> Plan {
        var plan = Plan()
        var errors: [[String: Any]] = []
        var seen = Set<String>()

        for item in args.objects("changes").reversed() {
            let item = AgentToolArguments(item)
            guard let id = item.string("node_id"), let key = item.string("input_key") else {
                errors.append(["message": "Each change needs node_id and input_key."])
                continue
            }
            guard seen.insert("\(id).\(key)").inserted else { continue }
            do {
                if let change = try change(item, nodeId: id, key: key, workflow: workflow, schemas: schemas) {
                    plan.changes.insert(change, at: 0)
                } else {
                    plan.unchanged.append("\(id).\(key)")
                }
            } catch let failure as FieldError {
                var error: [String: Any] = ["node_id": id, "input_key": key, "message": failure.message]
                if !failure.options.isEmpty { error["valid_options_sample"] = failure.options }
                errors.append(error)
            }
        }

        for (field, kind) in [("bypass", AgentEditToggle.Kind.bypass), ("pin", .pin)] {
            var toggled = Set<String>()
            var fieldToggles: [AgentEditToggle] = []
            for item in args.objects(field).reversed() {
                let item = AgentToolArguments(item)
                let flagKey = kind == .bypass ? "bypassed" : "pinned"
                guard let id = item.string("node_id"), let after = item.bool(flagKey) else {
                    errors.append(["message": "Each \(field) item needs node_id and \(flagKey)."])
                    continue
                }
                guard toggled.insert(id).inserted else { continue }
                guard let node = workflow.nodes[id] else {
                    errors.append(["node_id": id, "message": "Node \(id) isn’t in this workflow."])
                    continue
                }
                let before = kind == .bypass ? workflow.bypassedNodeIDs.contains(id) : workflow.pinnedNodeIDs.contains(id)
                if before == after {
                    plan.unchanged.append("\(field).\(id)")
                } else {
                    fieldToggles.insert(AgentEditToggle(nodeId: id, nodeTitle: node.title, kind: kind, before: before, after: after), at: 0)
                }
            }
            plan.toggles += fieldToggles
        }

        if !errors.isEmpty {
            throw AgentToolFailure.rejected("Some edits are invalid. Nothing was changed.", errors: errors)
        }
        return plan
    }

    private struct FieldError: Error {
        let message: String
        var options: [String] = []
    }

    private static func change(
        _ item: AgentToolArguments, nodeId id: String, key: String,
        workflow: WorkflowDocument, schemas: [String: [String: NodeInputSchema]]
    ) throws -> AgentEditChange? {
        guard let node = workflow.nodes[id] else {
            throw FieldError(message: "Node \(id) isn’t in this workflow.")
        }
        guard let before = node.inputs[key] else {
            throw FieldError(message: "\(node.title) has no input \(key). Editable: \(node.editableInputKeys.joined(separator: ", ")).")
        }
        if case .link(let source, _) = before {
            throw FieldError(message: "\(key) is connected to node \(source). Edit that node instead.")
        }
        let schema = PortalDynamicInputs.resolveInputSpec(classSchemas: schemas[node.classType] ?? [:], key: key, inputs: node.inputs)
        if PortalDynamicInputs.isSensitiveField(classType: node.classType, key: key, schema: schema, value: before) {
            throw FieldError(message: "\(key) is private and can’t be edited by the Agent.")
        }

        let isSeed = PortalSeedEngine.seedInputs(for: node).contains { $0.input == key }
        let mode = item.string("seed_mode")?.lowercased()
        if isSeed {
            let wasRandom = PortalSeedEngine.isSeedRandom(workflow: workflow, nodeId: id, inputKey: key)
            var after = before
            if let raw = item.raw["value"], !(raw is NSNull) {
                let parsed = NodeValue.fromJSONObject(raw, allowLink: false)
                let text = parsed.intValue.map(String.init) ?? parsed.stringValue ?? ""
                guard let seed = PortalSeedEngine.parseFixedSeed(text, serverMin: schema?.min, serverMax: schema?.max) else {
                    throw FieldError(message: "\(key) needs a whole number seed within the server’s range.")
                }
                after = .int(seed)
            }
            let randomAfter: Bool = switch mode {
            case "random": true
            case "fixed": false
            default: item.raw["value"] == nil ? wasRandom : false
            }
            guard after != before || randomAfter != wasRandom else { return nil }
            return AgentEditChange(
                nodeId: id, nodeTitle: node.title, inputKey: key, before: before, after: after,
                seedWasRandom: wasRandom, seedRandomAfter: randomAfter
            )
        }

        guard let raw = item.raw["value"] else {
            throw FieldError(message: "Give a value for \(key).")
        }
        let after = try coerce(NodeValue.fromJSONObject(raw, allowLink: false), like: before, schema: schema, key: key)
        guard after != before else { return nil }
        return AgentEditChange(nodeId: id, nodeTitle: node.title, inputKey: key, before: before, after: after, seedWasRandom: nil)
    }

    /// Match the stored type and enforce the server's options and ranges.
    private static func coerce(_ value: NodeValue, like before: NodeValue, schema: NodeInputSchema?, key: String) throws -> NodeValue {
        if value.isLink { throw FieldError(message: "Links can’t be set with workflow_edit.") }
        var result = value
        switch before {
        case .int:
            guard let number = value.doubleValue, number.rounded() == number, let int = Int(exactly: number) else {
                throw FieldError(message: "\(key) needs a whole number.")
            }
            result = .int(int)
        case .double:
            guard let number = value.doubleValue else { throw FieldError(message: "\(key) needs a number.") }
            result = .double(number)
        case .bool:
            if let flag = value.boolValue { result = .bool(flag) }
            else if let text = value.stringValue?.lowercased(), ["true", "false"].contains(text) { result = .bool(text == "true") }
            else { throw FieldError(message: "\(key) needs true or false.") }
        case .string:
            if case .string = value {} else if let text = value.stringValue { result = .string(text) }
        default:
            break
        }
        guard let schema else { return result }
        if let number = result.doubleValue, [.int, .float].contains(schema.kind) {
            if let min = schema.min, number < min { throw FieldError(message: "\(key) must be at least \(clean(min)).") }
            if let max = schema.max, number > max { throw FieldError(message: "\(key) must be at most \(clean(max)).") }
        }
        if schema.kind == .combo, !schema.options.isEmpty, !schema.customCombo, let text = result.stringValue,
           !schema.options.contains(text) {
            if let mapped = schema.scalarOptions?.first(where: { $0.value == result })?.key, schema.options.contains(mapped) {
                return result
            }
            throw FieldError(message: "\(text) isn’t an option for \(key) on this server.", options: suggestions(for: text, in: schema.options))
        }
        return result
    }

    static func suggestions(for text: String, in options: [String], limit: Int = 15) -> [String] {
        let tokens = text.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init).filter { $0.count > 1 }
        let scored = options.map { option -> (String, Int) in
            let lower = option.lowercased()
            return (option, tokens.reduce(0) { $0 + (lower.contains($1) ? 1 : 0) })
        }
        let ranked = scored.filter { $0.1 > 0 }.sorted { $0.1 > $1.1 }.map(\.0)
        return Array((ranked.isEmpty ? options : ranked).prefix(limit))
    }

    private static func clean(_ number: Double) -> String {
        number.rounded() == number && abs(number) < 1e15 ? String(Int(number)) : String(number)
    }

    // MARK: Apply and undo

    /// Applies (or undoes) on a copy. Throws a user-facing message when any field no longer matches.
    static func apply(_ proposal: AgentEditProposal, to workflow: WorkflowDocument, undo: Bool) throws -> WorkflowDocument {
        var updated = workflow
        guard proposal.changeCount > 0 else { throw ApplyError("There are no changes to apply.") }
        var seen = Set<String>()
        for change in proposal.changes {
            let id = change.nodeId, key = change.inputKey
            guard let node = updated.nodes[id], let value = node.inputs[key] else {
                throw ApplyError("A parameter in \(change.nodeTitle) no longer exists.")
            }
            guard seen.insert(change.id).inserted, !value.isLink,
                  !PortalDynamicInputs.isSensitiveField(classType: node.classType, key: key, schema: nil, value: value) else {
                throw ApplyError("These edits can’t be applied safely. Request a new proposal.")
            }
            let conflict = undo ? "\(key) changed after the edit. Your changes were kept." : "\(key) changed. Request a new proposal."
            guard value == (undo ? change.after : change.before) else { throw ApplyError(conflict) }
            if let wasRandom = change.seedWasRandom {
                let randomAfter = change.seedRandomAfter ?? false
                let random = PortalSeedEngine.isSeedRandom(workflow: updated, nodeId: id, inputKey: key)
                guard random == (undo ? randomAfter : wasRandom) else { throw ApplyError(conflict) }
                PortalSeedEngine.setRandom(undo ? wasRandom : randomAfter, in: &updated, nodeId: id, input: key)
            }
            updated.nodes[id]?.inputs[key] = undo ? change.before : change.after
        }
        for toggle in proposal.toggles ?? [] {
            guard updated.nodes[toggle.nodeId] != nil else {
                throw ApplyError("\(toggle.nodeTitle) is no longer in this workflow.")
            }
            let target = undo ? toggle.before : toggle.after
            let expected = undo ? toggle.after : toggle.before
            switch toggle.kind {
            case .bypass:
                guard updated.bypassedNodeIDs.contains(toggle.nodeId) == expected else {
                    throw ApplyError("\(toggle.nodeTitle) bypass changed. Your changes were kept.")
                }
                if target { updated.bypassedNodeIDs.insert(toggle.nodeId) } else { updated.bypassedNodeIDs.remove(toggle.nodeId) }
            case .pin:
                guard updated.pinnedNodeIDs.contains(toggle.nodeId) == expected else {
                    throw ApplyError("\(toggle.nodeTitle) pin changed. Your changes were kept.")
                }
                if target { updated.pinnedNodeIDs.append(toggle.nodeId) } else { updated.pinnedNodeIDs.removeAll { $0 == toggle.nodeId } }
            }
        }
        updated.savedAt = Date()
        return updated
    }

    struct ApplyError: LocalizedError {
        let message: String
        init(_ message: String) { self.message = message }
        var errorDescription: String? { message }
    }
}
