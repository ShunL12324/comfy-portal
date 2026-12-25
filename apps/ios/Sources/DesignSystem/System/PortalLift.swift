import SwiftUI
import UIKit

extension View {
    /// Goes on a view with a context menu that can change its height under a finger.
    ///
    /// A finger that rests for a quarter of a second makes the system lift the view: it is drawn by a stand-in
    /// that keeps the size it had. Let go, and the stand-in stays until it has sunk back, for some 0.3 s. Whatever
    /// a slow tap or a drag opens in the view was cut off by it. Once the height changes the stand-in is taken away.
    func dropsLiftOnResize() -> some View { modifier(PortalLiftDrop()) }
}

private struct PortalLiftDrop: ViewModifier {
    @State private var place = PortalLiftPlace()

    func body(content: Content) -> some View {
        content
            .background { Anchor(place: place).accessibilityHidden(true) }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { _, _ in place.drop() }
    }

    private struct Anchor: UIViewRepresentable {
        let place: PortalLiftPlace

        func makeUIView(context: Context) -> UIView {
            let view = UIView()
            view.isUserInteractionEnabled = false
            place.view = view
            return view
        }

        func updateUIView(_ view: UIView, context: Context) {}
    }
}

@MainActor
final class PortalLiftPlace {
    weak var view: UIView?

    /// Only a stand-in in the page itself. An open menu has its own, above the page, and keeps it.
    func drop() {
        guard let view, view.window != nil else { return }
        var parent = view.superview
        while let here = parent, !(here is UIWindow) {
            for lifted in here.subviews where Self.isStandIn(lifted) {
                let middle = view.convert(CGPoint(x: lifted.bounds.midX, y: lifted.bounds.midY), from: lifted)
                if view.bounds.contains(middle) { lifted.removeFromSuperview() }
            }
            parent = here.superview
        }
    }

    /// The system does not tell when it lifts a view, so its stand-in is known by name. Should the name change,
    /// nothing is taken away.
    static func isStandIn(_ view: UIView) -> Bool {
        func isPlatter(_ view: UIView) -> Bool { String(describing: type(of: view)).contains("Platter") }
        return isPlatter(view) || view.subviews.contains(where: isPlatter)
    }
}
