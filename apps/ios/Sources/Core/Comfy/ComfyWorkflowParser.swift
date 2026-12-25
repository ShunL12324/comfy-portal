import Foundation

enum WorkflowParseError: LocalizedError, Equatable {
    case emptyInput
    case invalidJSON
    case unsupportedFormat(String)
    case emptyGraph

    var errorDescription: String? {
        switch self {
        case .emptyInput:
            return "This file is empty. Choose a different file."
        case .invalidJSON:
            return "This isn't valid JSON. Check the text and try again."
        case .unsupportedFormat(let reason):
            return reason
        case .emptyGraph:
            return "No workflow nodes were found. Use API format JSON."
        }
    }
}

enum ComfyWorkflowParser {
    /// Parses either ComfyUI API-format (`{ "1": { "class_type": ..., "inputs": ... } }`)
    /// or wrapped payload (`{ "prompt": { ... } }`), rejecting UI-only editor exports clearly.
    static func parse(
        data: Data,
        workspaceId: String,
        defaultTitle: String,
        source: WorkflowSource = .imported
    ) throws -> WorkflowDocument {
        let trimmed = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if data.isEmpty || trimmed.isEmpty {
            throw WorkflowParseError.emptyInput
        }
        guard let raw = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw WorkflowParseError.invalidJSON
        }

        // Handle UI-format ComfyUI export clearly
        if raw["nodes"] is [[String: Any]] && raw["links"] != nil {
            throw WorkflowParseError.unsupportedFormat(
                "This looks like a ComfyUI UI graph export. Export it in API format (Enable Dev Mode → Save (API Format)) to import."
            )
        }

        let nodeDict: [String: Any]
        if let promptObj = raw["prompt"] as? [String: Any] {
            nodeDict = promptObj
        } else {
            nodeDict = raw
        }

        let inputOrders = extractInputKeyOrders(from: data)
        let knownNodeIDs = Set(nodeDict.compactMap { key, val -> String? in
            guard let dict = val as? [String: Any], dict["class_type"] is String else { return nil }
            return key
        })

        var nodes: [String: WorkflowNode] = [:]
        for (nodeId, value) in nodeDict {
            guard let dict = value as? [String: Any],
                  let classType = dict["class_type"] as? String else {
                continue
            }
            let meta = dict["_meta"] as? [String: Any]
            let title = (meta?["title"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let resolvedTitle = (title?.isEmpty == false) ? title! : humanizeClassType(classType)
            var inputs: [String: NodeValue] = [:]
            if let rawInputs = dict["inputs"] as? [String: Any] {
                for (k, v) in rawInputs {
                    inputs[k] = NodeValue.fromJSONObject(v, knownNodeIDs: knownNodeIDs)
                }
            }
            nodes[nodeId] = WorkflowNode(
                id: nodeId,
                classType: classType,
                title: resolvedTitle,
                inputs: inputs,
                inputOrder: inputOrders[nodeId] ?? []
            )
        }

        guard !nodes.isEmpty else {
            throw WorkflowParseError.emptyGraph
        }

        let parsedGroups = parseWorkflowGroups(from: raw, nodeDict: nodeDict, nodes: nodes)

        let tempDoc = WorkflowDocument(
            id: UUID().uuidString,
            workspaceId: workspaceId,
            title: cleanTitle(defaultTitle),
            source: source,
            nodes: nodes,
            pinnedNodeIDs: [],
            bypassedNodeIDs: [],
            randomizeSeedNodeIDs: PortalSeedEngine.defaultRandomizeNodeIDs(for: nodes),
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: nil,
            groups: parsedGroups,
            savedAt: Date()
        )

        var pinned = defaultPinnedNodes(for: tempDoc)
        if pinned.isEmpty {
            pinned = Array(tempDoc.orderedNodeIDs.prefix(3))
        }

        var finalDoc = tempDoc
        finalDoc.pinnedNodeIDs = pinned
        return finalDoc
    }

    /// Extracts optional ComfyUI node group metadata from wrapped `groups`, `extra.groups`,
    /// or per-node `_meta.group` / `_meta.group_title` entries.
    static func parseWorkflowGroups(
        from raw: [String: Any],
        nodeDict: [String: Any],
        nodes: [String: WorkflowNode]
    ) -> [WorkflowNodeGroup] {
        let validIDs = Set(nodes.keys)
        var groups: [WorkflowNodeGroup] = []
        var assigned: Set<String> = []

        func appendExplicitGroupArray(_ array: [[String: Any]]) {
            for (idx, item) in array.enumerated() {
                let rawTitle = ((item["title"] as? String) ?? (item["name"] as? String) ?? "")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                guard !rawTitle.isEmpty else { continue }
                let rawIDs: [String] = {
                    let candidates = (item["node_ids"] as? [Any])
                        ?? (item["nodeIds"] as? [Any])
                        ?? (item["nodes"] as? [Any])
                        ?? []
                    return candidates.compactMap { entry -> String? in
                        if let s = entry as? String { return s }
                        if let n = entry as? NSNumber { return n.stringValue }
                        return nil
                    }
                }()
                let matched = rawIDs.filter { validIDs.contains($0) && !assigned.contains($0) }
                guard !matched.isEmpty else { continue }
                assigned.formUnion(matched)
                let gid = (item["id"] as? String)
                    ?? (item["id"] as? NSNumber)?.stringValue
                    ?? "group-\(idx)-\(rawTitle.lowercased())"
                let isSubgraph = (item["is_subgraph"] as? Bool) ?? (item["isSubgraph"] as? Bool) ?? false
                let colorHex = (item["color"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
                groups.append(WorkflowNodeGroup(
                    id: gid,
                    title: rawTitle,
                    nodeIDs: matched,
                    isSubgraph: isSubgraph,
                    colorHex: colorHex?.isEmpty == false ? colorHex : nil
                ))
            }
        }

        if let topGroups = raw["groups"] as? [[String: Any]] {
            appendExplicitGroupArray(topGroups)
        }
        if let extra = raw["extra"] as? [String: Any],
           let extraGroups = extra["groups"] as? [[String: Any]] {
            appendExplicitGroupArray(extraGroups)
        }

        // Also support per-node `_meta.group` / `_meta.group_title` / `_meta.groupTitle`.
        var metaBuckets: [String: [String]] = [:]
        var metaOrder: [String] = []
        for nid in nodes.keys.sorted(by: PortalNodeTree.compareNodeIds) where !assigned.contains(nid) {
            guard let dict = nodeDict[nid] as? [String: Any],
                  let meta = dict["_meta"] as? [String: Any] else { continue }
            let rawGroup = ((meta["group"] as? String)
                ?? (meta["group_title"] as? String)
                ?? (meta["groupTitle"] as? String)
                ?? "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            guard !rawGroup.isEmpty else { continue }
            if metaBuckets[rawGroup] == nil {
                metaOrder.append(rawGroup)
            }
            metaBuckets[rawGroup, default: []].append(nid)
            assigned.insert(nid)
        }
        for title in metaOrder {
            if let ids = metaBuckets[title], !ids.isEmpty {
                groups.append(WorkflowNodeGroup(
                    id: "meta-\(title.lowercased())",
                    title: title,
                    nodeIDs: ids,
                    isSubgraph: false,
                    colorHex: nil
                ))
            }
        }

        return groups
    }

    /// Builds an executable ComfyUI API prompt dictionary:
    /// - Strips UI-only nodes (`Note`, `MarkdownNote`, rgthree Relay/Repeater)
    /// - Randomizes each `(nodeId, inputKey)` seed independently within its server range
    /// - Rewires bypassed nodes & subgraphs by schema output/input type & slot order (`PortalBypassEngine`)
    /// - Preserves arbitrary nested JSON objects & arrays losslessly.
    static func buildExecutablePrompt(
        from workflow: WorkflowDocument,
        objectInfo: [String: [String: NodeInputSchema]] = [:],
        classSchemas: [String: NodeClassSchema] = [:],
        randomizeSeeds: Bool = true
    ) -> (prompt: [String: Any], resolvedWorkflow: WorkflowDocument) {
        var resolved = workflow

        if randomizeSeeds {
            for nid in resolved.orderedNodeIDs {
                guard var node = resolved.nodes[nid] else { continue }
                let seedDefs = PortalSeedEngine.seedInputs(for: node)
                guard !seedDefs.isEmpty else { continue }
                let nodeSchemas = classSchemas[node.classType]?.inputs ?? objectInfo[node.classType] ?? [:]
                var changed = false
                for def in seedDefs {
                    guard PortalSeedEngine.isSeedRandom(workflow: resolved, nodeId: nid, inputKey: def.input),
                          let existing = node.inputs[def.input],
                          !existing.isLink else { continue }
                    let schema = nodeSchemas[def.input] ?? objectInfo[node.classType]?[def.input]
                    node.inputs[def.input] = .int(PortalSeedEngine.nextRandomSeed(
                        serverMin: schema?.min, serverMax: schema?.max
                    ))
                    changed = true
                }
                if changed {
                    resolved.nodes[nid] = node
                }
            }
        }

        let check = PortalBypassEngine.checkRunPrompt(workflow: resolved, classSchemas: classSchemas)
        var prompt: [String: Any] = [:]
        for nid in check.nodes.keys.sorted(by: PortalNodeTree.compareNodeIds) {
            guard let node = check.nodes[nid] else { continue }
            var inputsDict: [String: Any] = [:]
            for (k, v) in node.inputs {
                inputsDict[k] = v.toJSONObject()
            }
            prompt[nid] = [
                "class_type": node.classType,
                "_meta": ["title": node.title],
                "inputs": inputsDict
            ]
        }

        return (prompt, resolved)
    }

    private static func comboOptions(_ items: [Any]) -> ([String], [String: NodeValue]) {
        if let names = items as? [String] { return (names, [:]) }
        let reserved = Set(items.compactMap { $0 as? String })
        var options: [String] = []
        var scalars: [String: NodeValue] = [:]
        for item in items {
            if let name = item as? String {
                options.append(name)
                continue
            }
            let value = NodeValue.fromJSONObject(item, allowLink: false)
            guard let label = value.stringValue else { continue }
            // A mixed combo may advertise both 8 and "8".
            var title = label
            if reserved.contains(label) {
                let kind: String
                if case .bool = value { kind = "boolean" } else { kind = "number" }
                title = "\(label) (\(kind))"
                var index = 2
                while reserved.contains(title) {
                    title = "\(label) (\(kind) \(index))"
                    index += 1
                }
            }
            scalars[title] = value
            options.append(title)
        }
        return (options, scalars)
    }

    /// Parses ComfyUI `/object_info` JSON into full per-class definitions (inputs, dynamic combos,
    /// VHS format widgets, display metadata, tooltips, hidden/advanced flags, boolean labels, and IO slots).
    static func parseObjectInfoClasses(_ data: Data) -> [String: NodeClassSchema] {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return [:]
        }
        let scalarTypes: Set<String> = ["INT", "FLOAT", "BOOLEAN", "BOOL", "STRING"]
        let widgetTypes: Set<String> = ["INT", "FLOAT", "BOOLEAN", "BOOL", "STRING", "COMBO", "COMFY_DYNAMICCOMBO_V3"]

        func normalizeOptionWidgets(_ raw: Any?) -> [String: [String: NodeInputSchema]]? {
            guard let map = raw as? [String: Any] else { return nil }
            var result: [String: [String: NodeInputSchema]] = [:]
            for (optionName, rawDefs) in map {
                guard let defs = rawDefs as? [Any] else { continue }
                var specs: [String: NodeInputSchema] = [:]
                for rawDef in defs {
                    guard let arr = rawDef as? [Any], arr.count >= 2, let wName = arr[0] as? String else { continue }
                    let cfg = (arr.count > 2 ? arr[2] as? [String: Any] : nil) ?? [:]
                    if let spec = normalizeInput(name: wName, rawType: arr[1], config: cfg) {
                        specs[wName] = spec
                    }
                }
                result[optionName] = specs
            }
            return result.isEmpty ? nil : result
        }

        func normalizeInputBlock(_ inputBlock: [String: Any]?) -> [String: NodeInputSchema] {
            guard let inputBlock else { return [:] }
            var out: [String: NodeInputSchema] = [:]
            for section in ["required", "optional"] {
                guard let fields = inputBlock[section] as? [String: Any] else { continue }
                for (fieldName, rawDef) in fields {
                    guard let arr = rawDef as? [Any], !arr.isEmpty else { continue }
                    let config = (arr.count > 1 ? arr[1] as? [String: Any] : nil) ?? [:]
                    if let spec = normalizeInput(name: fieldName, rawType: arr[0], config: config) {
                        out[fieldName] = spec
                    }
                }
            }
            return out
        }

        func normalizeInput(name fieldName: String, rawType: Any, config: [String: Any]) -> NodeInputSchema? {
            let sensitive = (config["sensitive"] as? Bool) == true || SecretRedactor.isSensitiveFieldName(fieldName)
            let displayName = config["display_name"] as? String
            let tooltip = config["tooltip"] as? String
            let hidden = (config["hidden"] as? Bool) == true
            let advanced = (config["advanced"] as? Bool) == true
            let customCombo = (config["custom"] as? Bool) == true
            let optWidgets = normalizeOptionWidgets(config["formats"])

            // Both [options, config] and ["COMBO", {options: …}] can carry
            // native numbers or booleans. The title is not the wire value.
            let upper = (rawType as? String)?.uppercased()
            let comboItems = upper == "COMBO" ? (config["options"] as? [Any] ?? []) : rawType as? [Any]
            if let comboItems {
                let (options, scalars) = comboOptions(comboItems)
                let initial = config["default"].map { NodeValue.fromJSONObject($0, allowLink: false) }
                    ?? options.first.map { scalars[$0] ?? .string($0) }
                return NodeInputSchema(
                    name: fieldName,
                    kind: (config["image_upload"] as? Bool) == true ? .imageUpload : .combo,
                    options: options,
                    defaultValue: initial,
                    isSensitive: sensitive,
                    displayName: displayName,
                    tooltip: tooltip,
                    hidden: hidden,
                    advanced: advanced,
                    customCombo: customCombo,
                    optionWidgets: optWidgets,
                    scalarOptions: scalars.isEmpty ? nil : scalars
                )
            }

            guard let upper else { return NodeInputSchema(name: fieldName, kind: .link, hidden: hidden) }

            // 3. Dynamic combo V3: `["COMFY_DYNAMICCOMBO_V3", { options: [{ key: "...", inputs: { required, optional } }] }]`
            if upper == "COMFY_DYNAMICCOMBO_V3" {
                let entries = config["options"] as? [[String: Any]] ?? []
                var children: [String: [String: NodeInputSchema]] = [:]
                var keys: [String] = []
                for entry in entries {
                    guard let k = entry["key"] as? String else { continue }
                    keys.append(k)
                    children[k] = normalizeInputBlock(entry["inputs"] as? [String: Any])
                }
                let def = config["default"].map { NodeValue.fromJSONObject($0, allowLink: false) } ?? keys.first.map { .string($0) }
                return NodeInputSchema(
                    name: fieldName,
                    kind: .combo,
                    options: keys,
                    defaultValue: def,
                    isSensitive: sensitive,
                    displayName: displayName,
                    tooltip: tooltip,
                    hidden: hidden,
                    advanced: advanced,
                    dynamicChildren: children
                )
            }

            // 4. Scalar widgets
            if !scalarTypes.contains(upper) {
                return NodeInputSchema(name: fieldName, kind: .link, hidden: hidden)
            }
            switch upper {
            case "BOOLEAN", "BOOL":
                return NodeInputSchema(
                    name: fieldName,
                    kind: .bool,
                    defaultValue: config["default"].map { NodeValue.fromJSONObject($0, allowLink: false) },
                    isSensitive: sensitive,
                    displayName: displayName,
                    tooltip: tooltip,
                    hidden: hidden,
                    advanced: advanced,
                    labelOn: config["label_on"] as? String,
                    labelOff: config["label_off"] as? String
                )
            case "STRING":
                return NodeInputSchema(
                    name: fieldName,
                    kind: (config["multiline"] as? Bool) == true ? .multilineString : .string,
                    defaultValue: config["default"].map { NodeValue.fromJSONObject($0, allowLink: false) },
                    isSensitive: sensitive,
                    displayName: displayName,
                    tooltip: tooltip,
                    hidden: hidden,
                    advanced: advanced
                )
            default:
                let isInt = (upper == "INT")
                return NodeInputSchema(
                    name: fieldName,
                    kind: isInt ? .int : .float,
                    min: (config["min"] as? NSNumber)?.doubleValue,
                    max: (config["max"] as? NSNumber)?.doubleValue,
                    step: (config["step"] as? NSNumber)?.doubleValue,
                    defaultValue: config["default"].map { NodeValue.fromJSONObject($0, allowLink: false) },
                    isSensitive: sensitive,
                    displayName: displayName,
                    tooltip: tooltip,
                    hidden: hidden,
                    advanced: advanced,
                    displayHint: (isInt && (config["display"] as? String) == "color") ? "color" : nil
                )
            }
        }

        // Extract exact input declaration order for slot-order bypass matching
        let inputOrderByClass = extractObjectInfoSlotOrder(from: data)

        var classes: [String: NodeClassSchema] = [:]
        for (classType, rawNode) in root {
            guard let nodeDict = rawNode as? [String: Any] else { continue }
            let inputBlock = nodeDict["input"] as? [String: Any]
            let inputs = normalizeInputBlock(inputBlock)

            var ioList: [NodeInputIO] = []
            for (section, isRequired) in [("required", true), ("optional", false)] {
                guard let fields = inputBlock?[section] as? [String: Any] else { continue }
                let orderedKeys = inputOrderByClass["\(classType)|\(section)"] ?? fields.keys.sorted()
                var seen: Set<String> = []
                for fieldName in orderedKeys + fields.keys.sorted() {
                    guard !seen.contains(fieldName),
                          let rawDef = fields[fieldName],
                          let arr = rawDef as? [Any], !arr.isEmpty else { continue }
                    seen.insert(fieldName)
                    let typeStr: String
                    if arr[0] is [Any] {
                        typeStr = "COMBO"
                    } else if let s = arr[0] as? String {
                        typeStr = s
                    } else {
                        typeStr = "*"
                    }
                    ioList.append(NodeInputIO(
                        name: fieldName,
                        type: typeStr,
                        required: isRequired,
                        widget: widgetTypes.contains(typeStr.uppercased())
                    ))
                }
            }

            let rawOutputs = nodeDict["output"] as? [Any] ?? []
            let outputTypes = rawOutputs.map { item -> String in
                if item is [Any] { return "COMBO" }
                return "\(item)"
            }
            classes[classType] = NodeClassSchema(
                classType: classType,
                displayName: nodeDict["display_name"] as? String,
                description: nodeDict["description"] as? String,
                inputs: inputs,
                inputIO: ioList,
                outputTypes: outputTypes,
                outputNode: (nodeDict["output_node"] as? Bool) == true
            )
        }
        return classes
    }

    /// Backwards-compatible per-class input schema map derived from `parseObjectInfoClasses`.
    static func parseObjectInfo(_ data: Data) -> [String: [String: NodeInputSchema]] {
        let classes = parseObjectInfoClasses(data)
        var out: [String: [String: NodeInputSchema]] = [:]
        for (ct, cls) in classes {
            let nonLink = cls.inputs.filter { $0.value.kind != .link }
            if !nonLink.isEmpty {
                out[ct] = nonLink
            }
        }
        return out
    }

    /// Lightweight scanner preserving `required` / `optional` key order from `/object_info` JSON for exact slot-index bypass matching.
    private static func extractObjectInfoSlotOrder(from data: Data) -> [String: [String]] {
        let bytes = [UInt8](data)
        var i = 0
        func skipWS() {
            while i < bytes.count {
                let b = bytes[i]
                if b == 0x20 || b == 0x09 || b == 0x0A || b == 0x0D { i += 1 } else { break }
            }
        }
        func readString() -> String? {
            skipWS()
            guard i < bytes.count, bytes[i] == 0x22 else { return nil }
            let start = i; i += 1
            while i < bytes.count {
                if bytes[i] == 0x5C { i += 2 }
                else if bytes[i] == 0x22 {
                    i += 1
                    let slice = Data(bytes[start..<i])
                    return (try? JSONDecoder().decode(String.self, from: slice))
                        ?? String(data: Data(bytes[(start + 1)..<(i - 1)]), encoding: .utf8)
                } else { i += 1 }
            }
            return nil
        }
        func skipValue() {
            skipWS()
            guard i < bytes.count else { return }
            switch bytes[i] {
            case 0x22: _ = readString()
            case 0x7B:
                i += 1; var d = 1
                while i < bytes.count && d > 0 {
                    if bytes[i] == 0x22 { _ = readString() }
                    else if bytes[i] == 0x7B { d += 1; i += 1 }
                    else if bytes[i] == 0x7D { d -= 1; i += 1 }
                    else { i += 1 }
                }
            case 0x5B:
                i += 1; var d = 1
                while i < bytes.count && d > 0 {
                    if bytes[i] == 0x22 { _ = readString() }
                    else if bytes[i] == 0x5B { d += 1; i += 1 }
                    else if bytes[i] == 0x5D { d -= 1; i += 1 }
                    else { i += 1 }
                }
            default:
                while i < bytes.count {
                    let b = bytes[i]
                    if b == 0x2C || b == 0x7D || b == 0x5D || b == 0x20 || b == 0x09 || b == 0x0A || b == 0x0D { break }
                    i += 1
                }
            }
        }
        func readKeysOfObject() -> [String] {
            skipWS()
            guard i < bytes.count, bytes[i] == 0x7B else { skipValue(); return [] }
            i += 1
            var keys: [String] = []
            while i < bytes.count {
                skipWS()
                if i < bytes.count && bytes[i] == 0x7D { i += 1; break }
                guard let k = readString() else { break }
                keys.append(k)
                skipWS(); if i < bytes.count && bytes[i] == 0x3A { i += 1 }
                skipValue()
                skipWS(); if i < bytes.count && bytes[i] == 0x2C { i += 1 }
            }
            return keys
        }

        var result: [String: [String]] = [:]
        skipWS()
        guard i < bytes.count, bytes[i] == 0x7B else { return result }
        i += 1
        while i < bytes.count {
            skipWS()
            if i < bytes.count && bytes[i] == 0x7D { i += 1; break }
            guard let className = readString() else { break }
            skipWS(); if i < bytes.count && bytes[i] == 0x3A { i += 1 }
            skipWS()
            if i < bytes.count && bytes[i] == 0x7B {
                i += 1
                while i < bytes.count {
                    skipWS()
                    if i < bytes.count && bytes[i] == 0x7D { i += 1; break }
                    guard let prop = readString() else { break }
                    skipWS(); if i < bytes.count && bytes[i] == 0x3A { i += 1 }
                    if prop == "input" {
                        skipWS()
                        if i < bytes.count && bytes[i] == 0x7B {
                            i += 1
                            while i < bytes.count {
                                skipWS()
                                if i < bytes.count && bytes[i] == 0x7D { i += 1; break }
                                guard let sec = readString() else { break }
                                skipWS(); if i < bytes.count && bytes[i] == 0x3A { i += 1 }
                                if sec == "required" || sec == "optional" {
                                    result["\(className)|\(sec)"] = readKeysOfObject()
                                } else {
                                    skipValue()
                                }
                                skipWS(); if i < bytes.count && bytes[i] == 0x2C { i += 1 }
                            }
                        } else {
                            skipValue()
                        }
                    } else {
                        skipValue()
                    }
                    skipWS(); if i < bytes.count && bytes[i] == 0x2C { i += 1 }
                }
            } else {
                skipValue()
            }
            skipWS(); if i < bytes.count && bytes[i] == 0x2C { i += 1 }
        }
        return result
    }

    static func defaultPinnedNodes(for doc: WorkflowDocument) -> [String] {
        var result: [String] = []
        // Prefer Positive prompt, primary sampler, canvas size, and checkpoint/image loader
        let positives = doc.promptNodeIDs.filter { !(doc.nodes[$0]?.title.lowercased().contains("negative") ?? false) }
        if let firstPrompt = positives.first ?? doc.promptNodeIDs.first {
            result.append(firstPrompt)
        }
        if let firstSampler = doc.samplerNodeIDs.first, !result.contains(firstSampler) {
            result.append(firstSampler)
        }
        if let sizeNode = doc.orderedNodeIDs.first(where: {
            let inp = doc.nodes[$0]?.inputs
            return inp?["width"] != nil && inp?["height"] != nil
        }), !result.contains(sizeNode) {
            result.append(sizeNode)
        }
        return result
    }

    private static func cleanTitle(_ raw: String) -> String {
        let noExt = raw.replacingOccurrences(of: "\\.json$", with: "", options: .regularExpression)
        let trimmed = noExt.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "Untitled Workflow" : trimmed
    }

    static func humanizeClassType(_ raw: String) -> String {
        raw.replacingOccurrences(of: "([a-z])([A-Z])", with: "$1 $2", options: .regularExpression)
    }

    /// Lightweight O(N) JSON scanner that extracts the exact original key order of each node's `"inputs"` object.
    static func extractInputKeyOrders(from data: Data) -> [String: [String]] {
        let bytes = [UInt8](data)
        var i = 0

        func skipWS() {
            while i < bytes.count {
                let b = bytes[i]
                if b == 0x20 || b == 0x09 || b == 0x0A || b == 0x0D { i += 1 } else { break }
            }
        }

        func readString() -> String? {
            skipWS()
            guard i < bytes.count, bytes[i] == 0x22 else { return nil }
            let start = i
            i += 1
            while i < bytes.count {
                if bytes[i] == 0x5C {
                    i += 2
                } else if bytes[i] == 0x22 {
                    i += 1
                    let slice = Data(bytes[start..<i])
                    if let s = try? JSONDecoder().decode(String.self, from: slice) {
                        return s
                    }
                    return String(data: Data(bytes[(start + 1)..<(i - 1)]), encoding: .utf8)
                } else {
                    i += 1
                }
            }
            return nil
        }

        func skipValue() {
            skipWS()
            guard i < bytes.count else { return }
            switch bytes[i] {
            case 0x22:
                _ = readString()
            case 0x7B: // {
                i += 1
                skipWS()
                if i < bytes.count && bytes[i] == 0x7D { i += 1; return }
                while i < bytes.count {
                    _ = readString()
                    skipWS()
                    if i < bytes.count && bytes[i] == 0x3A { i += 1 }
                    skipValue()
                    skipWS()
                    if i < bytes.count && bytes[i] == 0x2C { i += 1 }
                    else if i < bytes.count && bytes[i] == 0x7D { i += 1; break }
                    else { break }
                }
            case 0x5B: // [
                i += 1
                skipWS()
                if i < bytes.count && bytes[i] == 0x5D { i += 1; return }
                while i < bytes.count {
                    skipValue()
                    skipWS()
                    if i < bytes.count && bytes[i] == 0x2C { i += 1 }
                    else if i < bytes.count && bytes[i] == 0x5D { i += 1; break }
                    else { break }
                }
            default:
                while i < bytes.count {
                    let b = bytes[i]
                    if b == 0x2C || b == 0x7D || b == 0x5D || b == 0x20 || b == 0x09 || b == 0x0A || b == 0x0D { break }
                    i += 1
                }
            }
        }

        func readObjectKeyOrder() -> [String] {
            skipWS()
            guard i < bytes.count, bytes[i] == 0x7B else { skipValue(); return [] }
            i += 1
            var keys: [String] = []
            skipWS()
            if i < bytes.count && bytes[i] == 0x7D { i += 1; return keys }
            while i < bytes.count {
                guard let key = readString() else { break }
                keys.append(key)
                skipWS()
                if i < bytes.count && bytes[i] == 0x3A { i += 1 }
                skipValue()
                skipWS()
                if i < bytes.count && bytes[i] == 0x2C { i += 1 }
                else if i < bytes.count && bytes[i] == 0x7D { i += 1; break }
                else { break }
            }
            return keys
        }

        func parseGraphObject() -> [String: [String]] {
            skipWS()
            guard i < bytes.count, bytes[i] == 0x7B else { return [:] }
            i += 1
            var result: [String: [String]] = [:]
            skipWS()
            if i < bytes.count && bytes[i] == 0x7D { i += 1; return result }
            while i < bytes.count {
                guard let nodeId = readString() else { break }
                skipWS()
                if i < bytes.count && bytes[i] == 0x3A { i += 1 }
                skipWS()
                if nodeId == "prompt", i < bytes.count, bytes[i] == 0x7B {
                    let nested = parseGraphObject()
                    if !nested.isEmpty { return nested }
                } else if i < bytes.count, bytes[i] == 0x7B {
                    i += 1
                    skipWS()
                    if i < bytes.count && bytes[i] == 0x7D {
                        i += 1
                    } else {
                        while i < bytes.count {
                            guard let field = readString() else { break }
                            skipWS()
                            if i < bytes.count && bytes[i] == 0x3A { i += 1 }
                            if field == "inputs" {
                                result[nodeId] = readObjectKeyOrder()
                            } else {
                                skipValue()
                            }
                            skipWS()
                            if i < bytes.count && bytes[i] == 0x2C { i += 1 }
                            else if i < bytes.count && bytes[i] == 0x7D { i += 1; break }
                            else { break }
                        }
                    }
                } else {
                    skipValue()
                }
                skipWS()
                if i < bytes.count && bytes[i] == 0x2C { i += 1 }
                else if i < bytes.count && bytes[i] == 0x7D { i += 1; break }
                else { break }
            }
            return result
        }

        return parseGraphObject()
    }
}
