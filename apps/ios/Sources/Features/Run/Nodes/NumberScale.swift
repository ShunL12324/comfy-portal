import Foundation

/// The ruler of one number: what a tick is worth, which ticks carry their value, and how much of the range
/// people really use. A server may accept ten thousand steps; the line under the value measures the usual
/// sixty, the ruler runs on to the real limits, and typing reaches every value at once.
struct NumberScale: Equatable {
    let spec: NumberFieldSpec
    let step: Double
    /// Every how many ticks a longer one with its value stands.
    let major: Int
    /// Measured by the line under the value. A number without a known range has no line.
    let usual: ClosedRange<Double>?
    /// The value at tick zero. Whole numbers keep the grid of their server, as ComfyUI does: frame counts of
    /// 1, 5, 9 stay on 4n + 1.
    private let origin: Double

    init(name: String, spec: NumberFieldSpec, tick: Double? = nil) {
        let habit = Self.habit(of: name, spec: spec, tick: tick)
        self.spec = spec
        step = habit.step
        major = habit.major
        usual = habit.usual
        let low = spec.min ?? 0
        origin = spec.isInteger && abs(low) < 1e9 ? low.truncatingRemainder(dividingBy: spec.step) : 0
    }

    // MARK: Ticks

    func position(of value: Double) -> Double { (value - origin) / step }

    /// The ends can lie between two ticks. They are reached all the same.
    var limits: ClosedRange<Double> {
        let low = spec.min.map(position) ?? -.infinity, high = spec.max.map(position) ?? .infinity
        return low <= high ? low...high : -.infinity ... .infinity
    }

    func value(at position: Double) -> Double {
        NumberControlRules.clampOnEdit(origin + position.rounded() * step, spec: spec)
    }

    /// From a value between two ticks, one press lands on the next tick.
    func stepped(_ value: Double, by ticks: Int) -> Double {
        guard ticks != 0 else { return value }
        let place = position(of: value)
        let isOnTick = abs(place - place.rounded()) < 1e-6
        let base = isOnTick ? place.rounded() : place.rounded(ticks > 0 ? .down : .up)
        return self.value(at: base + Double(ticks))
    }

    func label(at tick: Double) -> String? {
        guard tick.truncatingRemainder(dividingBy: Double(major)) == 0 else { return nil }
        let value = origin + tick * step
        return NumberFieldSpec.reading((value * 1e6).rounded() / 1e6)
    }

    // MARK: Reading

    /// How full the line under the value is.
    func share(of value: Double) -> Double? {
        usual.map { min(1, max(0, (value - $0.lowerBound) / ($0.upperBound - $0.lowerBound))) }
    }

    /// Fixed decimals keep the digits still while the value runs. A finer value than the ruler's keeps its own.
    func reading(_ value: Double) -> String {
        guard !spec.isInteger, value.isFinite, abs(value) < 1e9 else { return NumberFieldSpec.reading(value) }
        let places = NumberControlRules.decimalPlaces(for: step, isInteger: false)
        let scale = pow(10, Double(places))
        guard abs((value * scale).rounded() / scale - value) < 1e-9 else { return NumberFieldSpec.reading(value) }
        return String(format: "%.\(places)f", locale: Locale(identifier: "en_US_POSIX"), value)
    }

    // MARK: Habits

    private struct Habit {
        let step: Double
        let major: Int
        let usual: ClosedRange<Double>?
    }

    private static func habit(of key: String, spec: NumberFieldSpec, tick: Double?) -> Habit {
        let name = NumberControlRules.parameterName(for: key)
        if let tick, tick >= spec.step { return Habit(step: tick, major: major(for: tick), usual: unknown(spec).usual) }
        guard let known = known(name, spec: spec) else { return unknown(spec) }
        // Never coarser than makes sense, never between two values the server accepts.
        let ratio = known.step / spec.step
        let step = known.step >= spec.step && abs(ratio - ratio.rounded()) < 1e-6 ? known.step : spec.step
        let major = step == known.step ? known.major : Self.major(for: step)
        let low = max(known.usual.lowerBound, spec.min ?? -.infinity), high = min(known.usual.upperBound, spec.max ?? .infinity)
        return Habit(step: step, major: major, usual: low < high ? low...high : unknown(spec).usual)
    }

    private static func known(
        _ name: String, spec: NumberFieldSpec
    ) -> (usual: ClosedRange<Double>, step: Double, major: Int)? {
        switch name {
        case "steps", "start_at_step", "end_at_step", "refiner_steps": return (1...60, 1, 5)
        case "cfg", "guidance", "guidance_scale", "cfg_scale": return (1...15, 0.5, 4)
        case "shift", "max_shift", "base_shift": return (0...12, 0.5, 4)
        case "denoise", "opacity", "start_percent", "end_percent", "strength": return (0...1, 0.05, 5)
        case "strength_model", "strength_clip": return (0...2, 0.05, 5)
        case "width", "height": return (512...2048, 16, 8)
        case "scale_by", "upscale_by", "scale": return (1...4, 0.25, 4)
        case "megapixels": return (0...4, 0.1, 5)
        case "length", "frames", "num_frames", "frame_count": return (17...161, spec.step, spec.step == 1 ? 8 : 4)
        case "fps", "frame_rate": return (8...60, 1, 4)
        case "batch_size": return (1...8, 1, 4)
        case "temperature": return (0...2, 0.1, 5)
        case "seconds", "duration": return (spec.max ?? .infinity) > 190 ? (1...190, 1, 5) : nil
        default: return nil
        }
    }

    /// An input nobody has described: the server's own range when it can be shown, else no line at all.
    private static func unknown(_ spec: NumberFieldSpec) -> Habit {
        let low = spec.min ?? -.infinity, high = spec.max ?? .infinity
        let span = high - low
        guard span.isFinite, span > 0, abs(low) < 1e6, abs(high) < 1e6 else {
            return Habit(step: spec.step, major: major(for: spec.step), usual: nil)
        }
        var step = spec.step
        if !spec.isInteger {
            // A fraction from 0 to 1 in thousandths is a long way for a finger.
            let steps: [Double] = [0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10]
            step = steps.first { coarse in
                let ratio = coarse / spec.step
                return ratio >= 1 && abs(ratio - ratio.rounded()) < 1e-6 && span / coarse <= 60
            } ?? spec.step
        }
        return Habit(step: step, major: major(for: step), usual: span / step <= 1000 ? low...high : nil)
    }

    private static func major(for step: Double) -> Int {
        switch step {
        case 0.25, 0.5, 4, 32, 64: return 4
        case 8, 16: return 8
        case 0.001, 0.01: return 10
        default: return 5
        }
    }
}
