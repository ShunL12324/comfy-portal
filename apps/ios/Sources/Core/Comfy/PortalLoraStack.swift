import Foundation

/// One LoRA of a stack, however its node stores it.
struct LoraLayer: Identifiable, Equatable {
    /// rgthree and the stacks that copy it keep one object per input (`lora_1`), others keep a list (`layers`).
    enum Place: Hashable {
        case input(String)
        case item(Int)

        /// The input that holds the layer.
        var key: String {
            switch self {
            case .input(let key): return key
            case .item: return LoraStack.listKey
            }
        }

        var name: String {
            switch self {
            case .input(let key): return key
            case .item(let index): return "\(LoraStack.listKey).\(index)"
            }
        }
    }

    let place: Place
    let name: String
    let isOn: Bool
    let strength: Double
    /// Only where a node weighs the text encoder on its own.
    let clip: Double?

    var id: Place { place }
}

/// The LoRAs of a stack node. A change writes the whole row again and carries every field it does not know.
struct LoraStack {
    static let listKey = "layers"

    enum Change {
        case isOn(Bool), name(String), strength(Double), clip(Double)
    }

    let inputs: [String: NodeValue]
    let classType: String

    init(inputs: [String: NodeValue], classType: String) {
        self.inputs = inputs
        self.classType = classType
    }

    init(_ node: WorkflowNode) { self.init(inputs: node.inputs, classType: node.classType) }

    /// A list counts only when every item reads as a layer. Anything else is somebody else's data.
    private var list: [[String: NodeValue]]? {
        guard case .array(let items)? = inputs[Self.listKey] else { return nil }
        let rows = items.compactMap(\.objectValue)
        guard rows.count == items.count, rows.allSatisfy({
            $0["name"]?.stringValue != nil && $0["enabled"]?.boolValue != nil && $0["model"]?.doubleValue != nil && $0["clip"]?.doubleValue != nil
        }) else { return nil }
        return rows
    }

    var isList: Bool { list != nil }

    /// The inputs that the stack draws itself, with the ones that its web version keeps for its own buttons.
    var keys: Set<String> {
        if isList { return [Self.listKey] }
        return Set(PortalPowerLora.entries(from: inputs).map(\.key))
            .union(inputs.filter { PortalPowerLora.isInternalWidgetKey($0.key, value: $0.value) }.keys)
    }

    var layers: [LoraLayer] {
        if let list {
            return list.enumerated().map { index, row in
                LoraLayer(
                    place: .item(index), name: row["name"]?.stringValue ?? "", isOn: row["enabled"]?.boolValue ?? true,
                    strength: row["model"]?.doubleValue ?? 1, clip: classType == "PowerLoraLoader" ? row["clip"]?.doubleValue : nil
                )
            }
        }
        return PortalPowerLora.entries(from: inputs).map { row in
            LoraLayer(
                place: .input(row.key), name: row.lora, isOn: row.on, strength: row.strength,
                clip: PortalPowerLora.hasSeparateClipStrength(row: row, classType: classType) ? row.strengthTwo ?? row.strength : nil
            )
        }
    }

    /// The new value of `place.key`, or nil when the layer is gone.
    func setting(_ change: Change, at place: LoraLayer.Place) -> NodeValue? {
        switch place {
        case .input(let key):
            guard let row = inputs[key], PortalPowerLora.isPowerLoraObject(row), let fields = row.objectValue else { return nil }
            switch change {
            case .isOn(let isOn): return PortalPowerLora.patchedObject(existing: fields, on: isOn)
            case .name(let name): return PortalPowerLora.patchedObject(existing: fields, lora: name)
            case .strength(let strength): return PortalPowerLora.patchedObject(existing: fields, strength: strength)
            case .clip(let clip): return PortalPowerLora.patchedObject(existing: fields, strengthTwo: .some(clip))
            }
        case .item(let index):
            guard var rows = list, rows.indices.contains(index) else { return nil }
            switch change {
            case .isOn(let isOn): rows[index]["enabled"] = .bool(isOn)
            case .name(let name): rows[index]["name"] = .string(name)
            case .strength(let strength): rows[index]["model"] = .double(strength)
            case .clip(let clip): rows[index]["clip"] = .double(clip)
            }
            return .array(rows.map(NodeValue.object))
        }
    }

    /// Inputs without the layer.
    func removing(_ place: LoraLayer.Place) -> [String: NodeValue] {
        var next = inputs
        switch place {
        case .input(let key): next[key] = nil
        case .item(let index):
            guard var rows = list, rows.indices.contains(index) else { return inputs }
            rows.remove(at: index)
            next[Self.listKey] = .array(rows.map(NodeValue.object))
        }
        return next
    }

    /// Where the next layer goes.
    var next: LoraLayer.Place { list.map { .item($0.count) } ?? .input(PortalPowerLora.nextKey(in: inputs)) }

    /// Named before it is added: a layer without a LoRA does nothing.
    func adding(_ name: String) -> NodeValue? {
        guard !NodeModelHelpers.isNoneModelValue(name) else { return nil }
        guard let list else {
            return PortalPowerLora.patchedObject(existing: PortalPowerLora.newRowValue().objectValue ?? [:], lora: name)
        }
        return .array(list.map(NodeValue.object) + [
            .object(["name": .string(name), "enabled": .bool(true), "model": .double(1), "clip": .double(1)])
        ])
    }
}
