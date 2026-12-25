import SwiftUI
import UIKit

/// A sideways pan that decides its direction before it begins, so the scroll view around it keeps every
/// vertical movement.
struct PortalPan: UIGestureRecognizerRepresentable {
    enum Phase { case began, changed, ended, cancelled }

    struct Touch {
        let phase: Phase
        let location: CGPoint
        let translation: CGFloat
        /// Points per second.
        let velocity: CGFloat
    }

    let action: (Touch) -> Void

    init(_ action: @escaping (Touch) -> Void) { self.action = action }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? UIPanGestureRecognizer else { return false }
            let velocity = pan.velocity(in: pan.view)
            return abs(velocity.x) > abs(velocity.y) * 1.2
        }
    }

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        pan.maximumNumberOfTouches = 1
        return pan
    }

    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
        let phase: Phase
        switch pan.state {
        case .began: phase = .began
        case .changed: phase = .changed
        case .ended: phase = .ended
        case .cancelled, .failed: phase = .cancelled
        default: return
        }
        action(Touch(
            phase: phase, location: context.converter.localLocation,
            translation: pan.translation(in: pan.view).x, velocity: pan.velocity(in: pan.view).x
        ))
    }
}

/// A swipe in from the leading edge goes back, as it does in every navigation stack. Other pans wait for it.
struct PortalEdgeSwipe: UIGestureRecognizerRepresentable {
    enum Move {
        case moved(CGFloat)
        case ended(isBack: Bool)
    }

    let action: (Move) -> Void

    init(_ action: @escaping (Move) -> Void) { self.action = action }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
            other is UIPanGestureRecognizer
        }
    }

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UIScreenEdgePanGestureRecognizer {
        let pan = UIScreenEdgePanGestureRecognizer()
        pan.edges = .left
        pan.delegate = context.coordinator
        return pan
    }

    func handleUIGestureRecognizerAction(_ pan: UIScreenEdgePanGestureRecognizer, context: Context) {
        let x = pan.translation(in: pan.view).x, speed = pan.velocity(in: pan.view).x
        switch pan.state {
        case .began, .changed: action(.moved(x))
        case .ended: action(.ended(isBack: x + speed * 0.18 > 110))
        case .cancelled, .failed: action(.ended(isBack: false))
        default: break
        }
    }
}
