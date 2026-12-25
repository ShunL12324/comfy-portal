import Foundation

/// What the inputs of a node hold, for lists and for the light checks before a run.
extension WorkflowNode {
    func editableDimensions(schemas: [String: NodeInputSchema]) -> NodeDimensionRules.Size? {
        func pixel(_ key: String) -> Int? {
            guard case .int(let value) = inputs[key] else { return nil }
            let schema = PortalDynamicInputs.resolveInputSpec(classSchemas: schemas, key: key, inputs: inputs)
            guard schema?.hidden != true, schema?.kind != .float,
                  !PortalDynamicInputs.isSensitiveField(classType: classType, key: key, schema: schema, value: .int(value))
            else { return nil }
            return value
        }
        guard let width = pixel("width"), let height = pixel("height") else { return nil }
        return .init(width: width, height: height)
    }

    func pinnedMedia(schemas: [String: NodeInputSchema]) -> (key: String, descriptor: NodeMediaInputDescriptor)? {
        guard !PortalPowerLora.isPowerLoraClass(classType),
              editableDimensions(schemas: schemas) == nil else { return nil }
        for key in orderedInputKeys(includeLinks: false) {
            let schema = PortalDynamicInputs.resolveInputSpec(classSchemas: schemas, key: key, inputs: inputs)
            guard schema?.hidden != true,
                  !PortalDynamicInputs.isSensitiveField(classType: classType, key: key, schema: schema, value: inputs[key])
            else { continue }
            if let descriptor = NodeMediaHelpers.mediaDescriptor(for: self, key: key, schema: schema) {
                return (key, descriptor)
            }
        }
        return nil
    }

    func pinnedModels(schemas: [String: NodeInputSchema]) -> [ModelPickerRequest] {
        orderedInputKeys(includeLinks: false).compactMap { key in
            let schema = PortalDynamicInputs.resolveInputSpec(classSchemas: schemas, key: key, inputs: inputs)
            guard case .string = inputs[key], schema?.hidden != true,
                  !PortalDynamicInputs.isSensitiveField(classType: classType, key: key, schema: schema, value: inputs[key]),
                  let descriptor = NodeModelHelpers.modelDescriptor(for: self, key: key, schema: schema) else { return nil }
            return ModelPickerRequest(key: key, classType: classType, descriptor: descriptor)
        }
    }

    /// Collapsed inputs and the node list must never preview a linked value or credential.
    func inputSummary(schemas: [String: NodeInputSchema]) -> String {
        func visible(_ key: String) -> NodeValue? {
            guard let value = inputs[key], !value.isLink else { return nil }
            let schema = PortalDynamicInputs.resolveInputSpec(classSchemas: schemas, key: key, inputs: inputs)
            guard schema?.hidden != true,
                  !PortalDynamicInputs.isSensitiveField(classType: classType, key: key, schema: schema, value: value)
            else { return nil }
            return value
        }

        if classType == "ManualSigmas", case .string(let text) = visible("sigmas") {
            return ManualSigmaSchedule(text).hint
        }
        if PortalPowerLora.isPowerLoraClass(classType) {
            let layers = PortalPowerLora.entries(from: inputs)
            let enabled = layers.filter { $0.on && !NodeModelHelpers.isNoneModelValue($0.lora) }
            if !layers.isEmpty { return "\(enabled.count) of \(layers.count) active" }
        }
        if classType.hasPrefix("Primitive"), let value = visible("value") {
            switch value {
            case .bool(let enabled): return enabled ? "On" : "Off"
            case .int, .double: return value.stringValue ?? ""
            case .string(let text) where ["PrimitiveString", "PrimitiveStringMultiline"].contains(classType):
                return String(text.prefix(180)).replacingOccurrences(of: "\n", with: " ")
            default: break
            }
        }
        let keys = ["text", "prompt", "text_g", "text_l", "positive_prompt", "negative_prompt",
                    "unet_name", "ckpt_name", "checkpoint_name", "vae_name", "lora_name", "clip_name", "clip_name1",
                    "clip_vision_name", "text_encoder_name", "upscale_model", "upscale_model_name",
                    "controlnet_name", "control_net_name", "image", "mask_image", "video", "audio"]
        for key in keys {
            guard case .string(let raw) = visible(key) else { continue }
            let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else { continue }
            if PortalDynamicInputs.isPromptKey(key) {
                return String(text.prefix(180)).replacingOccurrences(of: "\n", with: " ")
            }
            let name = NodeModelHelpers.splitModelLabel(text).label
            return NodeModelHelpers.displayStem(name)
        }
        if let size = editableDimensions(schemas: schemas) { return size.summary }
        if let steps = visible("steps")?.intValue {
            return "\(steps) steps" + (visible("cfg")?.stringValue.map { " · CFG \($0)" } ?? "")
        }
        return ""
    }
}
