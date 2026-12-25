import QuartzCore
import SwiftUI

/// Carries what moves when a number is set: the ruler opening under it, the scale passing the needle, the
/// coasting after a flick. One dial serves all numbers of a group.
@MainActor
@Observable
final class NumberDial {
    /// Points per tick on the ruler, and across the number itself.
    static let pitch: CGFloat = 11
    static let scrubPitch: CGFloat = 9

    private(set) var key: String?
    private(set) var scale: NumberScale?
    /// The value follows a finger or a coasting scale. Its digits change too fast to roll.
    private(set) var isRunning = false
    let reveal = PortalSpringValue(0, PortalMotion.trayOpen)
    let position = PortalSpringValue(0, PortalMotion.unfold, tolerance: 0.002)

    @ObservationIgnored private var value = 0.0
    @ObservationIgnored private var grabbed: CGFloat = 0
    @ObservationIgnored private var isCoasting = false
    @ObservationIgnored private var lastTick = -1.0
    @ObservationIgnored private var write: ((Double) -> Void)?

    var isOpen: Bool { reveal.target > 0 }

    init() {
        position.onChange = { [weak self] _ in
            guard let self, isCoasting else { return }
            follow()
        }
    }

    // MARK: Showing

    func open(_ key: String, scale: NumberScale, value: Double, write: @escaping (Double) -> Void) {
        let isSwitch = isOpen && self.key != key
        if isSwitch { rest() }
        self.key = key
        self.scale = scale
        self.value = value
        self.write = write
        let place = CGFloat(scale.position(of: value))
        if isSwitch { position.to(place, PortalMotion.unfold) } else if !isOpen { position.set(place) }
        reveal.to(1, PortalMotion.trayOpen)
    }

    func close() {
        guard isOpen else { return }
        rest()
        reveal.to(0, PortalMotion.trayClose)
    }

    /// The value changed somewhere else: typed, reset, set by the agent.
    func update(_ key: String, scale: NumberScale, value: Double) {
        guard self.key == key, !isRunning, self.value != value || self.scale != scale else { return }
        self.scale = scale
        self.value = value
        let place = CGFloat(scale.position(of: value))
        if isOpen { position.to(place, PortalMotion.unfold) } else { position.set(place) }
    }

    private func rest() {
        isCoasting = false
        position.isHeld = false
        position.set(position.target)
        if isRunning { isRunning = false }
    }

    // MARK: Moving

    /// `pitch` is negative on the ruler, where the scale is pulled past the needle.
    func drag(_ touch: PortalPan.Touch, pitch: CGFloat) {
        switch touch.phase {
        case .began:
            isCoasting = false
            isRunning = true
            position.isHeld = true
            position.set(position.value)
            grabbed = position.value
            move(to: grabbed + touch.translation / pitch)
        case .changed:
            move(to: grabbed + touch.translation / pitch)
        case .ended:
            release(velocity: touch.velocity / pitch)
        case .cancelled:
            release(velocity: 0)
        }
    }

    private func move(to place: CGFloat) {
        guard let limits = scale?.limits else { return }
        // Past the last value the scale gives way, but the value stays.
        let end = CGFloat(min(limits.upperBound, max(limits.lowerBound, Double(place))))
        position.set(end + (place - end) * 0.25)
        follow()
    }

    private func release(velocity: CGFloat) {
        guard let scale else { return }
        let aim = Double(position.value + velocity * 0.12)
        let end = CGFloat(scale.position(of: scale.value(at: aim)))
        isCoasting = true
        position.isHeld = false
        position.to(end, PortalMotion.coast, velocity: velocity) { [weak self] in
            guard let self else { return }
            follow()
            isCoasting = false
            isRunning = false
        }
    }

    private func follow() {
        guard let scale else { return }
        let next = scale.value(at: Double(position.value))
        guard next != value else { return }
        value = next
        tick()
        write?(next)
    }

    /// One press of minus or plus, or a tap on the ruler.
    func step(by ticks: Int) {
        guard let scale else { return }
        go(to: scale.stepped(value, by: ticks))
    }

    func go(to next: Double) {
        guard let scale, next != value else { return }
        rest()
        value = next
        PortalHaptics.selection()
        write?(next)
        position.to(CGFloat(scale.position(of: next)), PortalMotion.tap)
    }

    /// Ticks felt closer than this melt into a buzz.
    private func tick() {
        let now = CACurrentMediaTime()
        guard now - lastTick > 0.05 else { return }
        lastTick = now
        PortalHaptics.selection()
    }
}
