import SwiftUI

// MARK: - What moves in the full screen

/// Where a picture is at home: its tile, or the stage on Run.
struct ViewerHome: Equatable {
    var frame: CGRect
    var radius: CGFloat
    /// The stage on Run lifts its picture off the page.
    var isRaised = false
}

/// The tile you touched is the picture you see. It leaves its place, fills the screen, makes room for its
/// settings and goes back to the tile of whatever picture you ended on.
@MainActor
@Observable
final class ViewerModel {
    private(set) var items: [ViewerItem]
    /// The picture in front. Changes half way between two of them.
    private(set) var index: Int
    let position: PortalSpringValue
    /// 0 at home, 1 on the full screen.
    let open = PortalSpringValue(0, PortalMotion.viewerOpen, isFade: true)
    let controls = PortalSpringValue(0, PortalMotion.viewerControls)
    let settings = PortalSpringValue(0, PortalMotion.viewerSettings)
    let pullX = PortalSpringValue(0, PortalMotion.viewerOpen, tolerance: 0.1)
    let pullY = PortalSpringValue(0, PortalMotion.viewerOpen, tolerance: 0.1)
    /// 1 while the picture is there, 0 when it has just been deleted.
    let presence = PortalSpringValue(1, PortalMotion.viewerControls)

    var layout = ViewerLayout()
    private(set) var home: ViewerHome?
    private(set) var isClosing = false
    /// Nobody can see the page below. Then it may go to the tile of the picture in front.
    private(set) var isCovered = false
    private(set) var isZoomed = false
    private var isLeaving = false
    /// Proportions read from pictures that came without them.
    private var measured: [String: CGFloat] = [:]
    /// Room each picture has to leave for its settings.
    private var infoHeights: [String: CGFloat] = [:]
    /// The way back starts where the picture stands, not where it would stand without its settings.
    private var heldSettings: CGFloat = 0
    /// A zoomed picture leaves from what is seen of it.
    private var heldFrame: CGRect?
    /// With Reduce Motion nothing travels: the full screen fades in where it stands, and out again.
    private let travels: Bool
    @ObservationIgnored private var wayHome: () -> ViewerHome? = { nil }

    init(items: [ViewerItem], first: String, travels: Bool = !UIAccessibility.isReduceMotionEnabled) {
        self.items = items
        self.travels = travels
        let start = items.firstIndex { $0.id == first } ?? 0
        index = start
        position = PortalSpringValue(CGFloat(start), PortalMotion.viewerPage, tolerance: 0.0004)
        position.onChange = { [weak self] value in self?.follow(value) }
        [open, pullX, pullY].forEach { $0.onChange = { [weak self] _ in self?.keepPlace() } }
    }

    var current: ViewerItem? { items.indices.contains(index) ? items[index] : nil }
    var showsSettings: Bool { settings.target > 0.5 }

    private func follow(_ value: CGFloat) {
        let next = min(items.count - 1, max(0, Int(value.rounded())))
        if next != index, next >= 0 { index = next }
    }

    func aspect(of item: ViewerItem) -> CGFloat { item.aspect ?? measured[item.id] ?? 0.8 }

    func measure(_ id: String, _ size: CGSize) {
        guard size.width > 0, size.height > 0, let item = items.first(where: { $0.id == id }), item.aspect == nil else { return }
        let aspect = size.width / size.height
        if measured[id] != aspect { measured[id] = aspect }
    }

    /// Where the words and values of the picture in front lie.
    var settingsRect: CGRect { layout.infoRect(current.flatMap { infoHeights[$0.id] } ?? 0) }

    func reserve(_ height: CGFloat, for id: String) {
        if abs((infoHeights[id] ?? 0) - height) > 0.5 { infoHeights[id] = height }
    }

    // MARK: Places

    struct Place: Identifiable, Equatable {
        let item: ViewerItem
        let frame: CGRect
        /// Where it can be zoomed.
        let rest: CGRect
        let radius: CGFloat
        let opacity: CGFloat
        /// 1 at home: the line and the shadow it has there.
        let edge: CGFloat
        let isCurrent: Bool
        var id: String { item.id }
    }

    /// The picture in front and its neighbours. Those wait unseen until a finger brings them in.
    var places: [Place] {
        guard !items.isEmpty else { return [] }
        let at = position.value, way = open.value, inside = PortalCurve.clamp(way)
        let offset = CGSize(width: pullX.value, height: pullY.value), pulled = ViewerLayout.pulled(offset)
        let aside = isClosing ? heldSettings : PortalCurve.clamp(settings.value, 0, 1.1)
        return (max(0, index - 1)...min(items.count - 1, index + 1)).map { slot in
            let item = items[slot], aspect = aspect(of: item), away = CGFloat(slot) - at, isCurrent = slot == index
            let rest = layout.rest(aspect)
            var frame = rest
            if aside > 0 { frame = ViewerLayout.between(rest, layout.aside(aspect, info: infoHeights[item.id] ?? 0), aside) }
            frame.origin.x += away * layout.step
            var opacity: CGFloat = 1, radius = aside * 18 * inside
            if isCurrent {
                let gone = 1 - PortalCurve.clamp(presence.value)
                let scale = (1 - pulled * 0.34) * (1 - gone * (isLeaving ? 0.2 : 0.08))
                let middle = CGPoint(x: frame.midX + offset.width, y: frame.midY + offset.height)
                frame = heldFrame ?? ViewerLayout.centred(CGSize(width: frame.width * scale, height: frame.height * scale), at: middle)
                opacity = 1 - gone
                if let home {
                    frame = ViewerLayout.between(home.frame, frame, way)
                    radius += PortalCurve.lerp(home.radius, 0, inside)
                } else {
                    // Its tile is not on the page any more.
                    let scale = travels ? 0.8 : 1
                    let small = ViewerLayout.centred(
                        CGSize(width: frame.width * scale, height: frame.height * scale), at: CGPoint(x: frame.midX, y: frame.midY)
                    )
                    frame = ViewerLayout.between(small, frame, way)
                    radius += 30 * (1 - inside)
                    opacity *= PortalCurve.clamp(way * 1.3 - 0.3)
                }
                radius += pulled * 26
            } else if way < 0.98 || pulled > 0.01 || isZoomed || abs(away) > 1.05 {
                opacity = 0
            }
            return Place(
                item: item, frame: frame, rest: rest, radius: radius, opacity: opacity,
                edge: isCurrent && home?.isRaised == true ? 1 - inside : 0, isCurrent: isCurrent
            )
        }
    }

    private var pulled: CGFloat { ViewerLayout.pulled(CGSize(width: pullX.value, height: pullY.value)) }

    /// How dark the room is.
    var night: CGFloat {
        PortalCurve.clamp(open.value * 1.25) * (1 - PortalCurve.eased(pulled, 0.09, 0.95) * 0.9)
    }

    /// The buttons leave before the picture does, and with the first points of a pull.
    var chrome: CGFloat {
        PortalCurve.clamp(controls.value) * (1 - PortalCurve.part(pulled, 0.008, 0.09)) * PortalCurve.part(open.value, 0.8, 1)
    }

    // MARK: Coming and going

    func enter(from home: ViewerHome?) {
        self.home = travels ? home : nil
        open.to(1, travels ? PortalMotion.viewerOpen : PortalMotion.viewerControls)
        controls.to(1, PortalMotion.viewerControls)
    }

    private func keepPlace() {
        let covers = !isClosing && night >= 1
        if covers != isCovered { isCovered = covers }
        // What has begun to fade goes on fading.
        if isClosing, home != nil, let place = wayHome(), place != home { home = place }
    }

    /// `home` is asked for on every frame until the picture is there, because the page below may still move.
    func close(to home: @escaping () -> ViewerHome?, from frame: CGRect? = nil, then: @escaping () -> Void) {
        guard !isClosing else { return }
        heldSettings = PortalCurve.clamp(settings.value, 0, 1.1)
        heldFrame = frame
        isClosing = true
        isCovered = false
        isZoomed = false
        self.home = travels ? home() : nil
        guard travels else { return open.to(0, PortalMotion.viewerControls, then: then) }
        wayHome = home
        // Let go between two pictures: the one in front stays in front.
        position.to(CGFloat(index), PortalMotion.viewerClose, velocity: 0)
        [pullX, pullY].forEach { $0.to(0, PortalMotion.viewerClose) }
        controls.to(0, PortalMotion.viewerControlsOut)
        open.to(0, PortalMotion.viewerClose, then: then)
    }

    /// New results come in ahead, a deleted one leaves. What is in front stays there.
    func show(_ next: [ViewerItem]) {
        guard next != items, !next.isEmpty else { return }
        let id = current?.id, here = index
        items = next
        if let found = next.firstIndex(where: { $0.id == id }) {
            guard found != here else { return }
            let target = position.target + CGFloat(found - here), moves = position.isMoving, speed = position.velocity
            position.set(position.value + CGFloat(found - here))
            start += CGFloat(found - here)
            if moves { position.to(target, nil, velocity: speed) }
        } else {
            position.set(CGFloat(min(here, next.count - 1)))
            follow(position.value)
        }
    }

    /// The picture in front shrinks away, then the next one takes its place.
    func remove(_ commit: @escaping () -> Void) {
        guard !isLeaving, !isClosing else { return }
        isLeaving = true
        presence.to(0, PortalMotion.viewerControls) { [weak self] in
            commit()
            self?.isLeaving = false
            self?.presence.to(1, PortalMotion.viewerOpen)
        }
    }

    func toggleSettings() {
        guard !isClosing, !isZoomed else { return }
        settings.to(showsSettings ? 0 : 1, PortalMotion.viewerSettings)
        controls.to(1, PortalMotion.viewerControls)
    }

    func tap() {
        guard !isClosing else { return }
        if showsSettings { return settings.to(0, PortalMotion.viewerSettings) }
        controls.to(controls.target > 0.5 ? 0 : 1, PortalMotion.viewerControls)
    }

    func zoomed(_ zoomed: Bool) {
        guard zoomed != isZoomed, !isClosing else { return }
        isZoomed = zoomed
        controls.to(zoomed ? 0 : 1, PortalMotion.viewerControls)
    }

    func go(_ places: Int) {
        let next = index + places
        guard items.indices.contains(next), !isClosing, !isZoomed else { return }
        position.to(CGFloat(next), PortalMotion.viewerPage)
    }

    // MARK: Finger

    enum Drag { case page, settings, pull }

    private(set) var drag: Drag?
    @ObservationIgnored private var start: CGFloat = 0

    var canDrag: Bool { !isClosing && !isLeaving && !isZoomed && open.value > 0.6 }

    /// The first movement decides what the finger holds.
    func grab(_ velocity: CGPoint) {
        guard canDrag else { return }
        if abs(velocity.x) > abs(velocity.y) {
            drag = .page
            start = position.value
        } else if showsSettings || (velocity.y < 0 && current?.hasSettings == true) {
            drag = .settings
            start = settings.value
        } else {
            drag = .pull
        }
        [position, settings, pullX, pullY].forEach { $0.isHeld = true }
    }

    func move(_ offset: CGSize) {
        switch drag {
        case .page: position.set(layout.paged(from: start, by: offset.width, count: items.count))
        case .settings: settings.set(PortalCurve.clamp(start - offset.height / ViewerLayout.reach, 0, 1.06))
        case .pull:
            pullX.set(offset.width * 0.9)
            pullY.set(offset.height)
        case nil: break
        }
    }

    /// True when the picture was let go of far enough from its place.
    func release(_ offset: CGSize, velocity: CGPoint) -> Bool {
        defer { letGo() }
        switch drag {
        case .page:
            let aim = ViewerLayout.settled(from: start, at: position.value, velocity: velocity.x, count: items.count)
            position.to(CGFloat(aim), PortalMotion.viewerPage, velocity: -velocity.x / max(1, layout.step))
        case .settings:
            let isOpen = settings.value - velocity.y * 0.0006 > 0.5
            settings.to(isOpen ? 1 : 0, PortalMotion.viewerSettings, velocity: -velocity.y / ViewerLayout.reach)
        case .pull:
            if ViewerLayout.closes(offset, velocity: velocity.y) { return true }
            pullX.to(0, PortalMotion.viewerOpen, velocity: velocity.x * 0.9)
            pullY.to(0, PortalMotion.viewerOpen, velocity: velocity.y)
        case nil: break
        }
        return false
    }

    /// The system took the touch.
    func cancelDrag() {
        position.to(position.value.rounded(), PortalMotion.viewerPage)
        settings.to(settings.value > 0.5 ? 1 : 0, PortalMotion.viewerSettings)
        [pullX, pullY].forEach { $0.to(0, PortalMotion.viewerOpen) }
        letGo()
    }

    private func letGo() {
        drag = nil
        [position, settings, pullX, pullY].forEach { $0.isHeld = false }
    }
}
