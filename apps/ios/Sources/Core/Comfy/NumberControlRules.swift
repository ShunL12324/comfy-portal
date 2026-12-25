import Foundation

/// What a server accepts for a number, and how typed text becomes one.
struct NumberFieldSpec: Equatable {
    var value: Double
    let min: Double?
    let max: Double?
    let step: Double
    let decimalPlaces: Int
    let isInteger: Bool

    static func reading(_ value: Double) -> String {
        if let integer = Int(exactly: value) { return String(integer) }
        return String(value)
    }

    func parse(_ text: String) -> Double? {
        let normalized = text.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: ",", with: ".")
            .replacingOccurrences(of: "−", with: "-")
        guard normalized.allSatisfy({ $0.isNumber || ".-+eE".contains($0) }),
              let number = Double(normalized), number.isFinite,
              !isInteger || number.rounded() == number else { return nil }
        return number
    }

    func editedValue(_ number: Double) -> NodeValue {
        let adjusted = NumberControlRules.clampOnEdit(number, spec: self)
        return isInteger ? .int(Int(adjusted)) : .double(adjusted)
    }
}

/// Range, step and precision of a number: from the server's definition, else from what is known about core
/// nodes. The steps follow `number-control.ts`; how a ruler shows them is up to `NumberScale`.
enum NumberControlRules {
    private static let practicalSteps: [(String, Double)] = [
        ("^(cfg|guidance)(_|$)", 0.5),
        ("^shift|_shift$", 0.5),
        ("megapixels?$", 0.1),
        ("^strength_(model|clip)$", 0.05),
        ("^(seconds|duration)$|_(time|seconds)$", 0.1),
        ("(^|_)fps$|^frame_rate$", 1.0),
        ("scale(_by)?$", 0.05),
        ("^value$", 0.01)
    ]

    static func parameterName(for inputKey: String) -> String {
        let tail = inputKey.split(separator: ".").last.map(String.init) ?? inputKey
        return tail.lowercased()
    }

    /// A tenth of guidance is a step nobody can see.
    private static func practicalStep(inputKey: String, isInteger: Bool, base: Double) -> Double {
        guard !isInteger else { return base }
        let name = parameterName(for: inputKey)
        return practicalSteps.first { matches(name, pattern: $0.0) && $0.1 > base }?.1 ?? base
    }

    static func decimalPlaces(for step: Double, isInteger: Bool) -> Int {
        guard !isInteger, step > 0, let decimal = Decimal(string: String(step)) else { return 0 }
        return min(15, max(0, -decimal.exponent))
    }

    static func fieldSpec(
        inputKey: String,
        value: Double,
        isInteger: Bool,
        schema: NodeInputSchema?,
        classType: String = ""
    ) -> NumberFieldSpec {
        let name = parameterName(for: inputKey)
        // A FLOAT can be serialized as "1". The schema takes precedence over the current JSON value.
        let integer = switch schema?.kind {
        case .int: true
        case .float: false
        default: isInteger && !["denoise", "cfg", "guidance", "scale_by", "opacity", "megapixels"].contains(name)
                && !name.hasPrefix("strength_") && !name.hasPrefix("shift")
                && !(name == "fps" && classType == "CreateVideo")
        }
        // A server may specify only one bound. Never invent the other one from
        // a core node with a similarly named parameter.
        let fallback = fallbackRange(for: name, classType: classType, isInteger: integer)
        var minVal = schema == nil ? fallback.min : schema?.min.flatMap { $0.isFinite ? $0 : nil }
        var maxVal = schema == nil ? fallback.max : schema?.max.flatMap { $0.isFinite ? $0 : nil }
        if let low = minVal, let high = maxVal, low > high {
            minVal = nil
            maxVal = nil
        }
        let declared = schema?.step.flatMap { $0.isFinite && $0 > 0 ? $0 : nil }
        let base = declared ?? fallback.step
        let srvStep = integer ? Swift.max(base.rounded(), 1) : base
        return NumberFieldSpec(
            value: value,
            min: minVal,
            max: maxVal,
            step: practicalStep(inputKey: inputKey, isInteger: integer, base: srvStep),
            decimalPlaces: decimalPlaces(for: srvStep, isInteger: integer),
            isInteger: integer
        )
    }

    static func clampOnEdit(_ value: Double, spec: NumberFieldSpec) -> Double {
        var result = value.isFinite ? value : 0
        if !spec.isInteger {
            let scale = pow(10.0, Double(spec.decimalPlaces))
            if (result * scale).isFinite { result = (result * scale).rounded() / scale }
        }
        if let min = spec.min, min.isFinite { result = Swift.max(min, result) }
        if let max = spec.max, max.isFinite { result = Swift.min(max, result) }
        if spec.isInteger {
            // Comfy commonly declares ±2^63, which cannot be converted losslessly through JSON.
            let limit = Double(PortalSeedEngine.maxSafeSeed)
            result = min(limit, max(-limit, result.rounded()))
        }
        return result
    }

    /// Same temporary ranges as the Expo client's core-number-specs and lora-strength.
    /// An unknown key has no artificial bounds. Zero is a valid automatic size on scale nodes.
    private static func fallbackRange(
        for name: String, classType: String, isInteger: Bool
    ) -> (min: Double?, max: Double?, step: Double) {
        switch name {
        case "denoise", "opacity": return (0, 1, 0.01)
        case "cfg", "guidance": return (0, 100, 0.1)
        case "steps": return (1, 10000, 1)
        case "start_at_step", "end_at_step": return (0, 10000, 1)
        case "width", "height":
            switch classType {
            case "EmptyLatentImage": return (16, 16384, 8)
            case "EmptySD3LatentImage", "WanImageToVideo": return (16, 16384, 16)
            case "MiniMaxH3ImageToVideo": return (32, 16384, 32)
            case "ImageScale", "LatentUpscale": return (0, 16384, 1)
            default: return (nil, nil, isInteger ? 1 : 0.01)
            }
        case "length" where classType == "WanImageToVideo": return (1, 16384, 4)
        case "length" where classType == "MiniMaxH3ImageToVideo": return (5, 3600, 17)
        case "batch_size": return (1, 4096, 1)
        case "strength_model", "strength_clip": return (-100, 100, 0.01)
        case "shift" where classType == "ModelSamplingSD3": return (0, 100, 0.01)
        case "shift_video", "shift_audio":
            if classType == "MiniMaxH3SigmaShift" { return (0.01, 100, 0.01) }
        case "resolution" where classType == "TextEncodeQwenImage21": return (0, 4096, 32)
        case "scale_by" where classType == "ImageScaleBy": return (0.01, 8, 0.01)
        case "grow_mask_by" where classType == "VAEEncodeForInpaint": return (0, 64, 1)
        case "fps" where classType == "CreateVideo": return (1, 120, 1)
        case "seed", "noise_seed": return (0, Double(PortalSeedEngine.maxSafeSeed), 1)
        default: break
        }
        return (nil, nil, isInteger ? 1 : 0.01)
    }

    private static func matches(_ text: String, pattern: String) -> Bool {
        text.range(of: pattern, options: .regularExpression) != nil
    }
}
