import SwiftUI
import UniformTypeIdentifiers

// MARK: - Read-only node inspection

enum WorkflowInspectionFormatter {
    static func nodeCountLabel(_ doc: WorkflowDocument) -> String {
        let count = doc.nodes.count
        return "\(count) \(count == 1 ? "node" : "nodes")"
    }

    static func matchingNodes(_ doc: WorkflowDocument, query: String, order: WorkflowNodeOrder? = nil) -> [String] {
        let names = order ?? WorkflowNodeOrder(workflow: doc)
        return HaloRunWorkbenchLogic.filteredNodeIDs(in: doc, query: query, orderedIDs: names.ids, titles: names.titles)
    }

    @MainActor
    static func schemas(_ doc: WorkflowDocument, nodeId: String, store: AppStore) -> [String: NodeInputSchema] {
        guard let type = doc.nodes[nodeId]?.classType,
              let workspace = store.workspaces.first(where: { $0.id == doc.workspaceId }) else { return [:] }
        return store.objectInfoByConnection[workspace.connectionId]?[type] ?? [:]
    }

    static func nodeSubtitle(
        _ doc: WorkflowDocument,
        nodeId: String,
        schemas: [String: NodeInputSchema] = [:]
    ) -> String {
        guard let node = doc.nodes[nodeId] else { return "" }
        if PortalBypassEngine.bypassedBy(nodeId, bypassed: doc.bypassedNodeIDs) != nil {
            return "Bypassed"
        }
        func isPrivate(_ key: String) -> Bool {
            let spec = PortalDynamicInputs.resolveInputSpec(classSchemas: schemas, key: key, inputs: node.inputs)
            return spec?.hidden == true || PortalDynamicInputs.isSensitiveField(
                classType: node.classType, key: key, schema: spec, value: node.inputs[key]
            )
        }
        if let seed = node.inputs["seed"] ?? node.inputs["noise_seed"] {
            let key = node.inputs["seed"] != nil ? "seed" : "noise_seed"
            guard !isPrivate(key) else { return "Private" }
            let isRandom = PortalSeedEngine.isSeedRandom(workflow: doc, nodeId: nodeId, inputKey: key)
            let seedPart = isRandom ? "Random" : "Seed \(safeText(formatNodeValue(seed)))"
            if let steps = node.inputs["steps"]?.intValue, !isPrivate("steps") {
                return "\(seedPart) · \(steps) steps"
            }
            return seedPart
        }
        for key in ["text", "text_g", "text_l", "prompt"] where node.inputs[key] != nil {
            if isPrivate(key) { return "Private" }
        }
        let summary = node.inputSummary(schemas: schemas)
        if !summary.isEmpty { return safeText(summary) }
        let links = node.inputs.values.filter(\.isLink).count
        if links > 0 { return links == 1 ? "1 connected input" : "\(links) connected inputs" }
        let count = node.inputs.count
        return count == 1 ? "1 input" : "\(count) inputs"
    }

    static func typeCaption(_ type: String, title: String) -> String? {
        let label = safeText(type)
        func key(_ value: String) -> String {
            value.filter { !$0.isWhitespace && $0 != "_" }.lowercased()
        }
        return label.isEmpty || key(label) == key(title) ? nil : label
    }

    struct SavedInput: Identifiable {
        let key: String
        let label: String
        let value: String
        let linked: Bool
        let numeric: Bool
        var display: String { linked ? value : NodeChoiceName.display(value, key: key) }
        var id: String { key }
    }

    static func readOnlyEntries(
        _ doc: WorkflowDocument,
        nodeId: String,
        schemas: [String: NodeInputSchema] = [:],
        order: WorkflowNodeOrder? = nil
    ) -> [SavedInput] {
        guard let node = doc.nodes[nodeId] else { return [] }
        let names = order ?? WorkflowNodeOrder(workflow: doc)
        return node.orderedInputKeys(includeLinks: true).compactMap { key in
            guard let raw = node.inputs[key] else { return nil }
            let spec = PortalDynamicInputs.resolveInputSpec(classSchemas: schemas, key: key, inputs: node.inputs)
            let display: String
            if spec?.hidden == true || isSecretKey(key) || PortalDynamicInputs.isSensitiveField(
                classType: node.classType, key: key, schema: spec, value: raw
            ) {
                display = "Private"
            } else if case .link(let sourceId, _) = raw {
                display = safeText(doc.nodes[sourceId].map(names.title) ?? "Input unavailable")
            } else {
                let value = safeText(formatNodeValue(raw))
                if (key == "seed" || key == "noise_seed") && value != "Private"
                    && PortalSeedEngine.isSeedRandom(workflow: doc, nodeId: nodeId, inputKey: key) {
                    display = "Random · \(value)"
                } else {
                    display = value.isEmpty ? "Empty" : value
                }
            }
            let label = PortalDynamicInputs.editorLabel(key: key, classType: node.classType, spec: spec, inputs: node.inputs)
            let numeric: Bool
            switch raw {
            case .int, .double: numeric = display != "Private"
            default: numeric = false
            }
            return SavedInput(key: key, label: label, value: display, linked: raw.isLink, numeric: numeric)
        }
    }

    private static func formatNodeValue(_ val: NodeValue) -> String {
        switch val {
        case .string(let s): return s
        case .int(let i): return String(i)
        case .double(let d):
            if let integer = Int(exactly: d) { return String(integer) }
            return String(format: "%g", d)
        case .bool(let b): return b ? "On" : "Off"
        case .link(let nid, _): return "Node #\(nid)"
        case .array(let items):
            return items.map(formatNodeValue).joined(separator: ", ")
        case .object(let dict):
            if PortalPowerLora.isPowerLoraObject(.object(dict)) {
                let on = dict["on"]?.boolValue ?? true
                let lora = dict["lora"]?.stringValue ?? "None"
                let strength = dict["strength"]?.doubleValue ?? 1.0
                return on ? "\(lora) (\(String(format: "%.2g", strength)))" : "\(lora) (Off)"
            }
            return "{\(dict.count) fields}"
        case .null: return "None"
        }
    }

    private static func isSecretKey(_ key: String) -> Bool {
        let lower = key.lowercased()
        let patterns = ["token", "api_key", "apikey", "api-key", "password", "authorization", "secret", "auth_key", "auth-key"]
        return patterns.contains { lower.contains($0) }
    }

    static func safeText(_ value: String) -> String {
        SecretRedactor.containsCredentialPattern(value) ? "Private" : redactURLs(value)
    }

    private static func redactURLs(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.lowercased().hasPrefix("http://")
            || trimmed.lowercased().hasPrefix("https://")
            || trimmed.lowercased().hasPrefix("file:")
            || trimmed.lowercased().hasPrefix("data:") {
            return "Media reference"
        }
        return raw.replacingOccurrences(
            of: #"https?://\S+"#,
            with: "Media reference",
            options: .regularExpression
        )
    }
}
