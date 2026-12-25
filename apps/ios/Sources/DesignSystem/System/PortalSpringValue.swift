import QuartzCore
import SwiftUI
import UIKit

// MARK: - Springs a view can read, steer and test
// The dock moves up to six parts at once, each on its own spring, retargeted mid-flight and sometimes led
// by a finger. SwiftUI animates one value per view and transaction; these run on one display link instead.
// The physics is `SwiftUI.Spring`, so the numbers match every `.animation` in the app.

/// One heartbeat for all running springs. Tests stop it and step the time themselves.
@MainActor
final class PortalClock {
    static let shared = PortalClock()

    private(set) var now: TimeInterval = 0
    private var springs: [ObjectIdentifier: PortalSpringValue] = [:]
    private var timers: [(due: TimeInterval, id: UUID, action: () -> Void)] = []
    private var link: CADisplayLink?
    private var last: CFTimeInterval = 0
    /// Set by unit tests: nothing moves until `advance`.
    var isManual = false {
        didSet { if isManual { stop() } else { startIfNeeded() } }
    }

    private init() {}

    func add(_ spring: PortalSpringValue) {
        springs[ObjectIdentifier(spring)] = spring
        startIfNeeded()
    }

    func remove(_ spring: PortalSpringValue) {
        springs[ObjectIdentifier(spring)] = nil
    }

    func isRunning(_ spring: PortalSpringValue) -> Bool {
        springs[ObjectIdentifier(spring)] != nil
    }

    /// Runs on the same clock as the springs, so a sequence keeps its order when frames drop.
    @discardableResult
    func after(_ delay: TimeInterval, _ action: @escaping () -> Void) -> UUID {
        let id = UUID()
        timers.append((now + max(0, delay), id, action))
        startIfNeeded()
        return id
    }

    func cancel(_ id: UUID?) {
        guard let id else { return }
        timers.removeAll { $0.id == id }
    }

    func advance(_ seconds: TimeInterval) {
        var left = seconds
        while left > 0.0001 {
            let slice = min(left, 1.0 / 120)
            step(slice)
            left -= slice
        }
    }

    private func step(_ dt: TimeInterval) {
        now += dt
        let due = timers.filter { $0.due <= now }.sorted { $0.due < $1.due }
        if !due.isEmpty {
            let ids = Set(due.map(\.id))
            timers.removeAll { ids.contains($0.id) }
            due.forEach { $0.action() }
        }
        for spring in Array(springs.values) { spring.step(dt) }
        if springs.isEmpty && timers.isEmpty { stop() }
    }

    private func startIfNeeded() {
        guard !isManual, link == nil, !(springs.isEmpty && timers.isEmpty) else { return }
        let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        last = 0
        self.link = link
    }

    private func stop() {
        link?.invalidate()
        link = nil
    }

    @objc private func tick(_ link: CADisplayLink) {
        // A long stall resumes where it stopped instead of jumping to the end.
        let dt = last == 0 ? link.targetTimestamp - link.timestamp : link.timestamp - last
        last = link.timestamp
        step(min(max(dt, 1.0 / 240), 0.04))
    }
}

/// A spring one step at a time. It can also run ahead, to learn where something is going to be.
struct PortalSpringRun {
    private(set) var value: CGFloat
    private(set) var velocity: CGFloat = 0
    private(set) var target: CGFloat
    private(set) var curve: PortalSpring
    var tolerance: CGFloat = 0.001

    var isAtRest: Bool { value == target && velocity == 0 }

    mutating func to(_ next: CGFloat, _ curve: PortalSpring) {
        target = next
        self.curve = curve
    }

    mutating func step(_ dt: TimeInterval) {
        curve.spring.update(value: &value, velocity: &velocity, target: target, deltaTime: dt)
        if abs(target - value) < tolerance && abs(velocity) < tolerance * 12 {
            value = target
            velocity = 0
        }
    }
}

/// A number that travels on a spring. Views read `value`; only what reads it redraws.
@MainActor
@Observable
final class PortalSpringValue {
    private(set) var value: CGFloat
    private(set) var target: CGFloat
    @ObservationIgnored private(set) var velocity: CGFloat = 0
    @ObservationIgnored private var curve: PortalSpring
    @ObservationIgnored private let tolerance: CGFloat
    /// A fade runs with Reduce Motion too: nothing changes its place.
    @ObservationIgnored private let isFade: Bool
    @ObservationIgnored private var landed: (() -> Void)?
    /// A value under the finger moves even with Reduce Motion.
    @ObservationIgnored var isHeld = false
    /// For parts drawn by UIKit, which redraw themselves instead of a view body.
    @ObservationIgnored var onChange: ((CGFloat) -> Void)?

    init(_ value: CGFloat, _ curve: PortalSpring = PortalMotion.unfold, tolerance: CGFloat = 0.001, isFade: Bool = false) {
        self.value = value
        target = value
        self.curve = curve
        self.tolerance = tolerance
        self.isFade = isFade
    }

    var isMoving: Bool { PortalClock.shared.isRunning(self) }

    /// Where it is and where it goes, for a look ahead. A view that asks does not follow it from then on.
    var run: PortalSpringRun {
        PortalSpringRun(value: _value, velocity: velocity, target: _target, curve: curve, tolerance: tolerance)
    }

    func set(_ next: CGFloat) {
        PortalClock.shared.remove(self)
        velocity = 0
        landed = nil
        if target != next { target = next }
        if value != next { write(next) }
    }

    private func write(_ next: CGFloat) {
        value = next
        onChange?(next)
    }

    func to(
        _ next: CGFloat, _ curve: PortalSpring? = nil, velocity: CGFloat? = nil, then: (() -> Void)? = nil
    ) {
        if let curve { self.curve = curve }
        if let velocity { self.velocity = velocity }
        landed = then
        if target != next { target = next }
        if UIAccessibility.isReduceMotionEnabled && !isHeld && !isFade {
            set(next)
            then?()
            return
        }
        guard value != next || self.velocity != 0 else {
            landed = nil
            then?()
            return
        }
        PortalClock.shared.add(self)
    }

    fileprivate func step(_ dt: TimeInterval) {
        var next = run
        next.step(dt)
        velocity = next.velocity
        write(next.value)
        guard next.isAtRest else { return }
        PortalClock.shared.remove(self)
        let done = landed
        landed = nil
        done?()
    }
}
