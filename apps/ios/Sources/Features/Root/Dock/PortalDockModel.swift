import SwiftUI
import UIKit

/// The tab drop in numbers: its edges counted in slots, and how far it is off the glass.
struct PortalDropEdges: Equatable {
    var left: CGFloat = 0
    var right: CGFloat = 1
    var lift: CGFloat = 0
}

enum PortalDropMove {
    /// It is there now: at rest, or under a finger.
    case at(PortalDropEdges)
    /// From now on, one shape for every `PortalDockModel.dropStep`.
    case along([PortalDropEdges])
}

// MARK: - What the dock is doing
// Taps, drags and page changes only set targets here. The springs carry the shape there and can turn round
// at any moment without a jump.

@MainActor
@Observable
final class PortalDockModel {
    enum Kind: Equatable { case tabs, agent, run }

    /// What the long piece holds. It stays set while the dock folds back, so nothing blinks out.
    private(set) var long = Kind.agent
    private(set) var kind = Kind.tabs
    private(set) var tab = 0

    let split = PortalSpringValue(0, PortalMotion.liquid)
    let bud = PortalSpringValue(0, PortalMotion.bud)
    let select = PortalSpringValue(0, PortalMotion.batch)
    /// Edges of the tab drop, counted in slots.
    let left = PortalSpringValue(0, PortalMotion.dropLead, tolerance: 0.0004)
    let right = PortalSpringValue(1, PortalMotion.dropLead, tolerance: 0.0004)
    /// How far the drop has come off the glass to work as a lens.
    let lift = PortalSpringValue(0, PortalMotion.tap)
    /// Presence of the filled Generate capsule.
    let tint = PortalSpringValue(0, PortalMotion.drain)
    /// Sideways, while the long piece refuses.
    let shake = PortalSpringValue(0, PortalMotion.refuse)
    /// The long piece grows with a draft.
    let composer = AgentComposerModel()
    /// Agent and Run follow each other without the tabs in between, so their content is exchanged in place.
    private(set) var exchanges = false

    @ObservationIgnored private var landing: UUID?
    @ObservationIgnored private var landsAt: TimeInterval = 0
    @ObservationIgnored private(set) var isDragging = false

    /// Draws the drop. Its springs run here all the same, so a touch finds it where it is; no view follows them.
    @ObservationIgnored var onDrop: ((PortalDropMove) -> Void)?

    init() {
        for spring in [left, right, lift] {
            spring.onChange = { [weak self] _ in
                guard let self, isDragging else { return }
                onDrop?(.at(edges))
            }
        }
    }

    var isSelecting: Bool { select.target == 1 }

    func form(width: CGFloat) -> PortalDockForm {
        PortalDockForm(width: width, split: split.value, bud: bud.value, select: select.value)
    }

    // MARK: Forms

    func show(_ next: Kind, tab index: Int, animated: Bool = true) {
        let wasTabs = kind == .tabs
        exchanges = !wasTabs && next != .tabs && next != kind
        kind = next
        if next != .tabs { long = next }
        guard animated else {
            tab = index
            split.set(next == .tabs ? 0 : 1)
            tint.set(next == .run ? 1 : 0)
            if next != .run { bud.set(0) }
            settleDrop()
            return
        }
        if next == .tabs, wasTabs {
            if index != tab { travel(to: index) }
        } else {
            // While folded the drop is out of sight, so it waits at the page to return to.
            tab = index
            settleDrop()
        }
        split.to(next == .tabs ? 0 : 1, PortalMotion.liquid)
        tint.to(next == .run ? 1 : 0, next == .run ? PortalMotion.fill : PortalMotion.drain)
        if next != .run, bud.target != 0 { bud.to(0, PortalMotion.swap) }
    }

    func setBud(_ shown: Bool) {
        guard kind == .run, bud.target != (shown ? 1 : 0) else { return }
        bud.to(shown ? 1 : 0, shown ? PortalMotion.bud : PortalMotion.swap)
    }

    func refuse() {
        guard kind == .run else { return }
        shake.to(0, PortalMotion.refuse, velocity: 26)
    }

    /// How much of the long piece belongs to Run while Agent and Run change places.
    var share: CGFloat { exchanges ? PortalCurve.clamp(tint.value) : long == .run ? 1 : 0 }

    func setSelecting(_ on: Bool) {
        guard isSelecting != on else { return }
        select.to(on ? 1 : 0, PortalMotion.batch)
    }

    // MARK: The drop

    static let dropStep = 1.0 / 120

    var edges: PortalDropEdges { .init(left: left.run.value, right: right.run.value, lift: lift.run.value) }

    /// The way of the drop from here to its rest.
    func dropCourse() -> [PortalDropEdges] {
        var left = left.run, right = right.run, lift = lift.run
        var untilLanding = landing == nil ? nil : landsAt - PortalClock.shared.now
        var course = [edges]
        while course.count < 360, untilLanding != nil || !(left.isAtRest && right.isAtRest && lift.isAtRest) {
            if let time = untilLanding {
                untilLanding = time > 0 ? time - Self.dropStep : nil
                if time <= 0 { lift.to(0, PortalMotion.land) }
            }
            left.step(Self.dropStep)
            right.step(Self.dropStep)
            lift.step(Self.dropStep)
            course.append(.init(left: left.value, right: right.value, lift: lift.value))
        }
        return course
    }

    /// The near edge sets off first and the far one follows, so the drop stretches on its way.
    private func travel(to index: Int) {
        let ahead = CGFloat(index) + 0.5 > (edges.left + edges.right) / 2
        tab = index
        guard !UIAccessibility.isReduceMotionEnabled else { return settleDrop() }
        left.to(CGFloat(index), ahead ? PortalMotion.dropTrail : PortalMotion.dropLead)
        right.to(CGFloat(index) + 1, ahead ? PortalMotion.dropLead : PortalMotion.dropTrail)
        lift.to(1, PortalMotion.lift)
        PortalClock.shared.cancel(landing)
        landsAt = PortalClock.shared.now + 0.21
        landing = PortalClock.shared.after(0.21) { [weak self] in
            self?.landing = nil
            self?.land()
        }
        onDrop?(.along(dropCourse()))
    }

    private func land() {
        guard !isDragging, landing == nil else { return }
        lift.to(0, PortalMotion.land)
    }

    private func settleDrop() {
        PortalClock.shared.cancel(landing)
        landing = nil
        left.set(CGFloat(tab))
        right.set(CGFloat(tab) + 1)
        lift.set(0)
        onDrop?(.at(edges))
    }

    /// The finger is down on a tab. The chosen one answers at once.
    func press(slot: CGFloat) {
        guard kind == .tabs, !isSelecting, Int(slot.rounded(.down)) == tab else { return }
        lift.to(0.7, PortalMotion.tap)
        onDrop?(.along(dropCourse()))
    }

    /// The finger carries the drop. Position and speed are counted in slots, like its edges.
    func drag(slot: CGFloat, speed: CGFloat) {
        guard kind == .tabs, !isSelecting else { return }
        if !isDragging {
            isDragging = true
            left.isHeld = true
            right.isHeld = true
            PortalClock.shared.cancel(landing)
            landing = nil
            lift.to(1, PortalMotion.tap)
            PortalHaptics.selection()
        }
        let last = CGFloat(PortalDockForm.tabCount)
        let centre = min(last - 0.44, max(0.44, slot))
        let half = 0.5 + min(0.16, abs(speed) * 0.0167)
        left.to(centre - half, speed < 0 ? PortalMotion.heldLead : PortalMotion.heldTrail)
        right.to(centre + half, speed > 0 ? PortalMotion.heldLead : PortalMotion.heldTrail)
    }

    /// Lets the drop go. Returns the tab it settles in.
    func release(slot: CGFloat, speed: CGFloat) -> Int {
        let last = CGFloat(PortalDockForm.tabCount) - 0.01
        let index = Int(min(last, max(0, slot + speed * 0.06)).rounded(.down))
        isDragging = false
        left.isHeld = false
        right.isHeld = false
        travel(to: index)
        return index
    }

    /// The touch ended without a choice, or the system took it.
    func cancel() {
        if isDragging {
            isDragging = false
            left.isHeld = false
            right.isHeld = false
            travel(to: tab)
        } else if landing == nil, lift.target != 0 {
            lift.to(0, PortalMotion.unfold)
            onDrop?(.along(dropCourse()))
        }
    }
}
