import SwiftUI

// MARK: - A picture on its way between two pages
// Opening a workflow does not cut: the cover (or the print of a row) leaves its place, grows into the result
// on Run and is exactly where Run shows it when it lands. Going back is the same road the other way.

@MainActor
@Observable
final class PortalFlight {
    /// Where a picture sits, and how it is cropped there.
    struct Place: Equatable {
        var frame: CGRect
        var radius: CGFloat
        /// The cover shows a little more picture than its frame, and lets it drift.
        var overscan: CGFloat = 0
        var drift: CGFloat = 0
        var focalY: CGFloat = 0.5

        func mixed(with other: Place, _ t: CGFloat) -> Place {
            // The frame may overshoot with the spring. Everything else stays inside its range.
            let inside = PortalCurve.clamp(t)
            return Place(
                frame: CGRect(
                    x: PortalCurve.lerp(frame.minX, other.frame.minX, t),
                    y: PortalCurve.lerp(frame.minY, other.frame.minY, t),
                    width: PortalCurve.lerp(frame.width, other.frame.width, t),
                    height: PortalCurve.lerp(frame.height, other.frame.height, t)
                ),
                radius: PortalCurve.lerp(radius, other.radius, inside),
                overscan: PortalCurve.lerp(overscan, other.overscan, inside),
                drift: PortalCurve.lerp(drift, other.drift, inside),
                focalY: PortalCurve.lerp(focalY, other.focalY, inside)
            )
        }
    }

    struct Cargo {
        let workflowID: String
        let image: UIImage
        /// What the picture turns into on the way, when both pages show different works.
        var next: UIImage?
        /// The words on the cover. They leave before the picture does, and come back after it.
        var caption: AnyView?
        let isOpening: Bool
    }

    private(set) var cargo: Cargo?
    private(set) var from = Place(frame: .zero, radius: 0)
    private(set) var to = Place(frame: .zero, radius: 0)
    let progress = PortalSpringValue(0, PortalMotion.flight)
    @ObservationIgnored private var search: UUID?

    var place: Place { from.mixed(with: to, progress.value) }

    func carries(_ workflowID: String) -> Bool { cargo?.workflowID == workflowID }

    /// The copy covers the original at once, and leaves when the next page knows where the picture goes. `goal` is
    /// asked for on every frame until the picture is there, because that page may still move. `next` is what is
    /// shown there, when it is another picture.
    func start(
        _ cargo: Cargo, from place: Place, to goal: @escaping @MainActor () -> Place?,
        next: @escaping @MainActor () -> UIImage? = { nil }
    ) {
        PortalClock.shared.cancel(search)
        progress.set(0)
        from = place
        to = place
        self.cargo = cargo
        progress.onChange = { [weak self] _ in
            if let self, self.cargo != nil, let place = goal(), place != self.to { self.to = place }
        }
        look(for: goal, next: next, frames: 20)
    }

    private func look(for goal: @escaping @MainActor () -> Place?, next: @escaping @MainActor () -> UIImage?, frames: Int) {
        search = PortalClock.shared.after(1.0 / 60) { [weak self] in
            guard let self, self.cargo != nil else { return }
            if let place = goal() {
                self.to = place
                self.cargo?.next = next()
                self.progress.to(1, PortalMotion.flight) { [weak self] in self?.end() }
            } else if frames > 0 {
                self.look(for: goal, next: next, frames: frames - 1)
            } else {
                self.end()
            }
        }
    }

    /// What can be seen of the cargo right now. A new flight may start from here.
    var visible: (place: Place, image: UIImage)? {
        cargo.map { (place, progress.value > 0.4 ? $0.next ?? $0.image : $0.image) }
    }

    func end() {
        PortalClock.shared.cancel(search)
        search = nil
        cargo = nil
        progress.onChange = nil
        progress.set(0)
    }
}

struct PortalFlightLayer: View {
    let flight: PortalFlight
    let anchors: PortalTransitionAnchorRegistry

    var body: some View {
        ZStack(alignment: .topLeading) {
            PortalTransitionAnchorView(id: .flightHost, registry: anchors)
            if let cargo = flight.cargo { PortalFlyingPicture(flight: flight, cargo: cargo) }
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

private struct PortalFlyingPicture: View {
    let flight: PortalFlight
    let cargo: PortalFlight.Cargo

    var body: some View {
        let t = PortalCurve.clamp(flight.progress.value), place = flight.place
        let size = CGSize(width: max(1, place.frame.width), height: max(1, place.frame.height))
        ZStack {
            picture(cargo.image, in: size, place)
            if let next = cargo.next { picture(next, in: size, place).opacity(PortalCurve.eased(t, 0.1, 0.7)) }
            if let caption = cargo.caption {
                caption.opacity(cargo.isOpening ? 1 - PortalCurve.eased(t, 0, 0.4) : PortalCurve.eased(t, 0.55, 1))
            }
        }
        .frame(width: size.width, height: size.height)
        .clipShape(.rect(cornerRadius: place.radius, style: .continuous))
        .shadow(color: PortalTheme.shadow, radius: 22, y: 12)
        .position(x: place.frame.midX, y: place.frame.midY)
    }

    private func picture(_ image: UIImage, in size: CGSize, _ place: PortalFlight.Place) -> some View {
        let room = CGSize(width: size.width, height: size.height + 2 * place.overscan)
        let rect = PortalLocalImage.aspectFillFrame(imageSize: image.size, containerSize: room, focalY: place.focalY)
        return Image(uiImage: image)
            .resizable()
            .frame(width: rect.width, height: rect.height)
            .position(x: rect.midX, y: rect.midY - place.overscan + place.drift)
    }
}

// MARK: - Where things are
// UIKit views without content mark the places. They are asked at the moment of a flight, so scrolling and
// resizing cost nothing.

enum PortalTransitionAnchorID: Hashable {
    /// The cover or the print of a workflow on the Workflows page.
    case workflow(String)
    case runStage
    case flightHost
}

@MainActor
final class PortalTransitionAnchorRegistry {
    private struct Entry {
        weak var view: UIView?
        var cornerRadius: CGFloat
        var overscan: CGFloat
    }

    private var entries: [PortalTransitionAnchorID: Entry] = [:]

    func register(id: PortalTransitionAnchorID, view: UIView, cornerRadius: CGFloat, overscan: CGFloat) {
        entries[id] = Entry(view: view, cornerRadius: cornerRadius, overscan: overscan)
    }

    func unregister(id: PortalTransitionAnchorID, view: UIView) {
        if entries[id]?.view === view { entries[id] = nil }
    }

    func rect(for id: PortalTransitionAnchorID, relativeTo host: PortalTransitionAnchorID) -> CGRect? {
        place(of: id, relativeTo: host)?.frame
    }

    /// Nil when either end is not on screen, so a caller can fall back to a fade.
    func place(of id: PortalTransitionAnchorID, relativeTo host: PortalTransitionAnchorID) -> PortalFlight.Place? {
        guard let entry = entries[id], let view = entry.view, let container = entries[host]?.view,
              view.window != nil, container.window === view.window else { return nil }
        let frame = view.convert(view.bounds, to: container)
        guard frame.width > 10, frame.height > 10 else { return nil }
        return PortalFlight.Place(frame: frame, radius: entry.cornerRadius, overscan: entry.overscan)
    }
}

struct PortalTransitionAnchorView: UIViewRepresentable {
    let id: PortalTransitionAnchorID
    var cornerRadius: CGFloat = PortalRadius.large
    /// Picture kept above and below the frame, for a cover that drifts.
    var overscan: CGFloat = 0
    let registry: PortalTransitionAnchorRegistry

    func makeUIView(context: Context) -> AnchorUIView {
        let view = AnchorUIView()
        view.isUserInteractionEnabled = false
        view.backgroundColor = .clear
        view.anchorID = id
        view.cornerRadius = cornerRadius
        view.overscan = overscan
        view.registry = registry
        return view
    }

    func updateUIView(_ uiView: AnchorUIView, context: Context) {
        if let old = uiView.anchorID, old != id { uiView.registry?.unregister(id: old, view: uiView) }
        uiView.anchorID = id
        uiView.cornerRadius = cornerRadius
        uiView.overscan = overscan
        uiView.registry = registry
        uiView.registerNow()
    }

    static func dismantleUIView(_ uiView: AnchorUIView, coordinator: ()) {
        if let id = uiView.anchorID { uiView.registry?.unregister(id: id, view: uiView) }
    }

    final class AnchorUIView: UIView {
        var anchorID: PortalTransitionAnchorID?
        var cornerRadius: CGFloat = PortalRadius.large
        var overscan: CGFloat = 0
        weak var registry: PortalTransitionAnchorRegistry?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            registerNow()
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            registerNow()
        }

        func registerNow() {
            guard let anchorID, window != nil else { return }
            registry?.register(id: anchorID, view: self, cornerRadius: cornerRadius, overscan: overscan)
        }
    }
}
