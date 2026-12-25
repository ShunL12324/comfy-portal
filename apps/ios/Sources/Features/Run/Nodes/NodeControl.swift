import Foundation

/// Which control an input gets. Run, the node's own page and the tests all ask here, so one input never looks
/// like two different things.
enum NodeControl: Equatable {
    /// A key or a password. Only its presence is shown.
    case secret(isSet: Bool)
    case seed(Int)
    case color(Int)
    case choice(options: [String], current: String, takesOwn: Bool)
    /// Some workflows carry a number as text. It is changed as a number and kept as text.
    case number(NumberFieldSpec, isText: Bool)
    case toggle(isOn: Bool, on: NodeValue, off: NodeValue)
    /// A named pair instead of on and off.
    case pair(off: String, on: String, isOn: Bool)
    /// Several lines: a prompt, a schedule.
    case text(NodeTextInput)
    case line(String)
    case model(ModelPickerRequest)
    case media(NodeMediaInputDescriptor)
    /// Lists and objects of a custom node travel along untouched.
    case kept(NodeValue)

    static func of(_ key: String, in node: WorkflowNode, schemas: [String: NodeInputSchema]) -> NodeControl? {
        guard let value = node.inputs[key], !value.isLink else { return nil }
        let schema = schema(key, in: node, schemas: schemas), type = node.classType
        if PortalDynamicInputs.isSensitiveField(classType: type, key: key, schema: schema, value: value) {
            return .secret(isSet: value.stringValue?.isEmpty == false)
        }
        if let seed = PortalSeedEngine.literal(value, key: key, classType: type) { return .seed(seed) }
        if let color = value.intValue, PortalColorValue.isColorIntField(classType: type, key: key, schema: schema) {
            return .color(color)
        }
        if case .string = value {
            if let media = NodeMediaHelpers.mediaDescriptor(for: node, key: key, schema: schema) { return .media(media) }
            if let model = NodeModelHelpers.modelDescriptor(for: node, key: key, schema: schema) {
                return .model(ModelPickerRequest(key: key, classType: type, descriptor: model))
            }
        }
        // Core samplers spell two of their switches as words.
        if case .string(let word) = value, ["enable", "disable"].contains(word),
           schema.map({ Set($0.options) == ["enable", "disable"] }) ?? true {
            return .toggle(isOn: word == "enable", on: .string("enable"), off: .string("disable"))
        }
        let current = schema?.choiceTitle(value) ?? value.stringValue ?? ""
        if let options = PortalDynamicInputs.choices(
            classType: type, key: key, schema: schema, current: current, inputs: node.inputs
        ) {
            let isOpenList = schema?.customCombo == true
                || (["scheduler", "sampler_name"].contains(key) && schema?.options.isEmpty != false)
            return .choice(options: options, current: current, takesOwn: isOpenList)
        }
        func number(_ number: Double, isInteger: Bool, isText: Bool = false) -> NodeControl {
            .number(NumberControlRules.fieldSpec(
                inputKey: key, value: number, isInteger: isInteger, schema: schema, classType: type
            ), isText: isText)
        }
        switch value {
        case .int(let flag) where schema?.kind == .bool && (0...1).contains(flag):
            return .toggle(isOn: flag == 1, on: .int(1), off: .int(0))
        case .int(let count):
            return number(Double(count), isInteger: true)
        case .double(let amount):
            return number(amount, isInteger: false)
        case .bool(let isOn):
            if let on = schema?.labelOn, let off = schema?.labelOff, !on.isEmpty, !off.isEmpty, on != off {
                return .pair(off: off, on: on, isOn: isOn)
            }
            return .toggle(isOn: isOn, on: .bool(true), off: .bool(false))
        case .string(let text):
            if schema?.kind == .int || schema?.kind == .float, let amount = Double(text), amount.isFinite {
                return number(amount, isInteger: schema?.kind == .int, isText: true)
            }
            let kind = NodeTextInput(classType: type, key: key, schema: schema)
            return kind == .singleLine ? .line(text) : .text(kind)
        default:
            return .kept(value)
        }
    }

    static func schema(_ key: String, in node: WorkflowNode, schemas: [String: NodeInputSchema]) -> NodeInputSchema? {
        PortalDynamicInputs.resolveInputSpec(classSchemas: schemas, key: key, inputs: node.inputs)
            ?? PortalResolutionSelector.fallback(classType: node.classType, key: key, current: node.inputs[key])
    }

    var isNumber: Bool { if case .number = self { true } else { false } }
}

/// What stands behind a number when it has a line of its own.
enum NodeUnit {
    static func of(_ key: String, in node: WorkflowNode) -> String? {
        let classType = node.classType
        if key == "bitrate", let isMega = node.inputs["megabit"]?.boolValue { return isMega ? "Mbit/s" : "kbit/s" }
        if let known = NodeCatalog.field(key, of: classType)?.unit { return known }
        switch NumberControlRules.parameterName(for: key) {
        case "scale_by", "upscale_by": return "×"
        case "fps", "frame_rate", "force_rate": return "fps"
        case "frames", "num_frames", "frame_count", "frame_load_cap": return "frames"
        case "length":
            let type = classType.lowercased()
            return type.contains("video") || type.contains("wan") ? "frames" : nil
        case "seconds", "duration": return "seconds"
        case "megapixels": return "MP"
        default: return nil
        }
    }
}
