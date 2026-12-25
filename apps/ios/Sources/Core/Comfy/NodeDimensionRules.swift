import Foundation

/// Fits a picture format to the pixel grids of both sides.
struct NodeDimensionRules {
    struct Size: Equatable {
        var width: Int
        var height: Int

        /// A zero edge lets ComfyUI infer that dimension from the other one.
        /// Keep the editable numeric values unchanged, including custom sentinels.
        var summary: String {
            if width == 0, height == 0 { return "Auto size" }
            let widthLabel = width == 0 ? "Auto" : String(width)
            let heightLabel = height == 0 ? "Auto" : String(height)
            return "\(widthLabel) × \(heightLabel)"
        }

        /// None while one side follows the other.
        var aspect: Double? {
            guard width > 0, height > 0 else { return nil }
            return Double(width) / Double(height)
        }
    }

    let width: NumberFieldSpec
    let height: NumberFieldSpec

    /// Resolves a preset against the server's independent pixel grids.
    func preset(width w: Int, height h: Int) -> Size {
        guard let ratio = Size(width: w, height: h).aspect else {
            return Size(width: pixel(Double(w), spec: width), height: pixel(Double(h), spec: height))
        }
        return constrained(targetWidth: Double(w), ratio: ratio)
    }

    private func constrained(targetWidth: Double, ratio: Double) -> Size {
        let limit = Double(PortalSeedEngine.maxSafeSeed)
        let low = max(1, width.min ?? 1, (height.min ?? 1) * ratio)
        let high = min(limit, width.max ?? limit, (height.max ?? limit) * ratio)
        let fitted = low <= high ? min(max(targetWidth, low), high) : targetWidth
        return Size(width: pixel(fitted, spec: width), height: pixel(fitted / ratio, spec: height))
    }

    private func pixel(_ raw: Double, spec: NumberFieldSpec) -> Int {
        let step = max(1, spec.step.rounded())
        let origin = spec.min ?? 0
        var index = ((raw - origin) / step).rounded()
        if let maxValue = spec.max {
            index = min(index, floor((maxValue - origin) / step))
        }
        if raw > 0, origin + index * step <= 0, (spec.max ?? step) >= step {
            index = ceil((1 - origin) / step)
        }
        let result = NumberControlRules.clampOnEdit(origin + index * step, spec: spec)
        return Int(exactly: result.rounded()) ?? 0
    }
}
