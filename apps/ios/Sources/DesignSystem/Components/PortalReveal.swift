import SwiftUI

/// Reveal controls from the same edge as the disclosure label. A single
/// geometry group keeps individual labels and controls on the same baseline
/// during layout, even when a sampler expands by several hundred points.
struct PortalFieldReveal: Transition {
    func body(content: Content, phase: TransitionPhase) -> some View {
        content
            .geometryGroup()
            .clipShape(Bounds(fraction: phase.isIdentity ? 1 : 0))
    }

    private struct Bounds: Shape {
        var fraction: CGFloat
        var animatableData: CGFloat {
            get { fraction }
            set { fraction = newValue }
        }

        func path(in rect: CGRect) -> Path {
            // Leave room for the system switch edges and the slider thumb.
            let bounds = rect.insetBy(dx: -PortalSpacing.sm, dy: 0)
            return Path(CGRect(x: bounds.minX, y: bounds.minY, width: bounds.width,
                               height: bounds.height * min(1, max(0, fraction))))
        }
    }
}

/// A row that came in by itself, after the page was there: it fades in and rises into place. Later, scrolled
/// away and back, it is simply there. With Reduce Motion it only fades in.
struct PortalRowArrival: ViewModifier {
    /// When it may start. Nil, or long ago, and nothing moves.
    let moment: Date?
    @State private var hasArrived: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(at moment: Date?) {
        self.moment = moment
        _hasArrived = State(initialValue: !Self.isDue(moment, now: Date()))
    }

    static func isDue(_ moment: Date?, now: Date) -> Bool {
        moment.map { now.timeIntervalSince($0) < 1 } ?? false
    }

    func body(content: Content) -> some View {
        content
            .opacity(hasArrived ? 1 : 0)
            .offset(y: hasArrived || reduceMotion ? 0 : PortalSpacing.md)
            .onAppear {
                guard !hasArrived, let moment else { return }
                let animation = reduceMotion ? PortalMotion.crossfade : PortalMotion.rise.animation
                withAnimation(animation.delay(max(0, moment.timeIntervalSinceNow))) { hasArrived = true }
            }
    }
}

/// Content that changes hands inside a glass control: the old one blurs away, the new one comes into focus.
struct PortalHandover: Transition {
    var scale: CGFloat = 0.8

    func body(content: Content, phase: TransitionPhase) -> some View {
        content
            .opacity(phase.isIdentity ? 1 : 0)
            .scaleEffect(phase.isIdentity ? 1 : scale)
            .blur(radius: phase.isIdentity ? 0 : 6)
    }
}
