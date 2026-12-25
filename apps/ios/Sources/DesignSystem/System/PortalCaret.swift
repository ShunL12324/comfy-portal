import UIKit

/// Where the keyboard stands, as it says itself when it comes, changes and leaves. The `keyboardLayoutGuide` of a
/// window is no way to ask: it answers 0 until the window has laid it out, and the page then runs off the screen.
@MainActor
final class PortalKeyboard: NSObject {
    static let shared = PortalKeyboard()
    /// On the screen. Nil while there is none.
    private var frame: CGRect?

    override private init() {
        super.init()
        let center = NotificationCenter.default
        for name in [UIResponder.keyboardWillShowNotification, UIResponder.keyboardWillChangeFrameNotification] {
            center.addObserver(self, selector: #selector(moves), name: name, object: nil)
        }
        center.addObserver(self, selector: #selector(leaves), name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    @objc private func moves(_ note: Notification) { frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect }

    @objc private func leaves() { frame = nil }

    /// Its upper edge in the window.
    func top(in window: UIWindow) -> CGFloat? {
        guard let frame, frame.height > 0 else { return nil }
        return window.convert(frame, from: window.screen.coordinateSpace).minY
    }
}

extension UITextView {
    /// Scrolls the page around a text that grows with its lines, just far enough that the line under the caret
    /// stays between the top bar and the keyboard. UIKit does this only for text that scrolls by itself.
    func keepCaretInView(animated: Bool = true) {
        guard isFirstResponder, !isScrollEnabled, let window, let page = page(around: self), let end = selectedTextRange?.end else { return }
        let caret = convert(caretRect(for: end), to: window)
        guard caret.minY.isFinite, caret.height.isFinite else { return }
        let keyboard = PortalKeyboard.shared.top(in: window) ?? .infinity
        // Below, the page fades out before the row with Done. Above, the title.
        let bottom = min(keyboard, window.bounds.maxY - window.safeAreaInsets.bottom) - PortalChrome.keyboardRoom
        let top = window.safeAreaInsets.top + 68
        let distance = caret.maxY > bottom ? caret.maxY - bottom : min(0, caret.minY - top)
        guard abs(distance) > 1 else { return }
        let inset = page.adjustedContentInset, highest = page.contentSize.height + inset.bottom - page.bounds.height
        let y = max(-inset.top, min(page.contentOffset.y + distance, max(-inset.top, highest)))
        page.setContentOffset(CGPoint(x: page.contentOffset.x, y: y), animated: animated && !UIAccessibility.isReduceMotionEnabled)
    }

    private func page(around view: UIView) -> UIScrollView? {
        var next = view.superview
        while let view = next {
            if let scroll = view as? UIScrollView, scroll.isScrollEnabled { return scroll }
            next = view.superview
        }
        return nil
    }
}
