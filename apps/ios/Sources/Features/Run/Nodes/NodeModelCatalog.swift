import Foundation

// MARK: - Which model an input asks for, and which the server has

struct ModelPickerRequest: Equatable, Identifiable {
    let key: String
    let classType: String
    let descriptor: NodeModelInputDescriptor
    enum LayerChange { case add, replace }
    var layer: LayerChange? = nil
    /// Its place in a stack that is kept as a list.
    var item: Int? = nil
    var id: String { "\(classType).\(key).\(item ?? -1)" }

    static func layer(_ place: LoraLayer.Place, classType: String, adding: Bool = false) -> Self {
        var request = powerLayer(place.key, classType: classType, adding: adding)
        if case .item(let index) = place { request.item = index }
        return request
    }

    static func powerLayer(_ key: String, classType: String, adding: Bool = false) -> Self {
        ModelPickerRequest(
            key: key, classType: classType,
            descriptor: NodeModelInputDescriptor(folders: ["loras"], title: "LoRA", searchNoun: "LoRAs", isOptional: !adding),
            layer: adding ? .add : .replace
        )
    }

    func schema(in schemas: [String: [String: NodeInputSchema]]) -> NodeInputSchema? {
        guard layer != nil else { return schemas[classType]?[key] }
        for type in [classType, "LoraLoader", "LoraLoaderModelOnly", "Power Lora Loader (rgthree)", "PowerLoraLoader"] {
            if var spec = schemas[type]?["lora_name"], !spec.options.isEmpty {
                if layer == .add { spec.options.removeAll(where: NodeModelHelpers.isNoneModelValue) }
                return spec
            }
        }
        return nil
    }

    func currentName(in inputs: [String: NodeValue]) -> String {
        if let item {
            return LoraStack(inputs: inputs, classType: classType).layers.first { $0.place == .item(item) }?.name ?? ""
        }
        if layer != nil { return inputs[key]?.objectValue?["lora"]?.stringValue ?? "" }
        return inputs[key]?.stringValue ?? ""
    }

    /// Creating a layer is committed only on selection. A delayed choice cannot recreate
    /// a deleted layer, replace a link, or overwrite an intervening addition.
    func applying(_ name: String, to value: NodeValue?) -> NodeValue? {
        if let item, let value {
            let stack = LoraStack(inputs: [key: value], classType: classType)
            if layer == .add { return stack.next == .item(item) ? stack.adding(name) : nil }
            return stack.setting(.name(name), at: .item(item))
        }
        switch layer {
        case .add:
            guard value == nil, !NodeModelHelpers.isNoneModelValue(name) else { return nil }
            return PortalPowerLora.patchedObject(existing: PortalPowerLora.newRowValue().objectValue ?? [:], lora: name)
        case .replace:
            guard let value, PortalPowerLora.isPowerLoraObject(value), let existing = value.objectValue else { return nil }
            return PortalPowerLora.patchedObject(existing: existing, lora: name)
        case nil:
            return value?.isLink == true ? nil : .string(name)
        }
    }
}

/// The schema defines values accepted by the node. The folder scan adds previews
/// and provides a fallback list when no schema is available.
struct NodeModelCatalog {
    let values: [String]
    let entries: [String: ServerModelEntry]
    let emptyValue: String?
    let mixedFormats: Bool

    init(descriptor: NodeModelInputDescriptor, options: [String], scanned: [ServerModelEntry]) {
        let wanted = Set(descriptor.folders)
        var entries: [String: ServerModelEntry] = [:]
        var names: [String] = []
        for model in scanned where wanted.contains(model.folder) {
            if entries[model.name] == nil {
                names.append(model.name)
                entries[model.name] = model
            } else if model.hasPreview, entries[model.name]?.hasPreview == false {
                entries[model.name] = model
            }
        }
        let raw = options.isEmpty ? names : options
        let none = descriptor.isOptional ? (raw.first(where: NodeModelHelpers.isNoneModelValue) ?? "None") : nil
        var seen = Set<String>()
        let unique = raw.filter { value in
            guard !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  !(descriptor.isOptional && NodeModelHelpers.isNoneModelValue(value)) else { return false }
            return seen.insert(value).inserted
        }
        self.entries = entries
        self.values = (none.map { [$0] } ?? []) + unique
        self.emptyValue = none
        let format = (unique.first as NSString?)?.pathExtension.lowercased()
        mixedFormats = unique.dropFirst().contains { ($0 as NSString).pathExtension.lowercased() != format }
    }

    func matches(_ query: String) -> [String] {
        query.isEmpty ? values : values.filter { $0.localizedCaseInsensitiveContains(query) }
    }
}
