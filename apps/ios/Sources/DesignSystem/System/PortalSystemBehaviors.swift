import ObjectiveC.runtime
import SwiftUI
import UIKit

// MARK: - Global ScrollView Touch Delay & Delayed Press Guard

@MainActor
enum PortalScrollTouchPolicy {
    /// Hold threshold (85 ms, within 75–90 ms spec) before showing press scale/highlight so
    /// initiating a scroll drag never flashes or shrinks the touched card, row, or icon.
    /// Quick tap actions still fire immediately on release with 0 ms added latency.
    nonisolated static let pressVisualDelaySeconds: TimeInterval = 0.085

    /// True iff `scrollView` should delay content touches so vertical/horizontal scrolling
    /// cancels child touch delivery before subviews highlight or trigger.
    static func shouldDelayContentTouches(for scrollView: UIScrollView) -> Bool {
        if scrollView is ViewerPageView { return false }
        if scrollView is UITextView { return false }
        if scrollView.isPagingEnabled { return false }
        if scrollView.maximumZoomScale > scrollView.minimumZoomScale + 0.001 { return false }
        return true
    }

    static func configure(_ scrollView: UIScrollView) {
        if shouldDelayContentTouches(for: scrollView) {
            if !scrollView.delaysContentTouches {
                scrollView.delaysContentTouches = true
            }
            if !scrollView.canCancelContentTouches {
                scrollView.canCancelContentTouches = true
            }
        } else if scrollView is ViewerPageView {
            scrollView.delaysContentTouches = false
            scrollView.canCancelContentTouches = true
        }
    }
}

enum PortalScrollTouchGuard {
    private static var installed = false

    @MainActor
    static func install() {
        guard !installed else { return }
        installed = true
        let cls: AnyClass = UIScrollView.self
        let originalSelector = #selector(UIView.didMoveToWindow)
        let swizzledSelector = #selector(UIScrollView.portal_scrollTouchGuardDidMoveToWindow)
        guard let originalMethod = class_getInstanceMethod(cls, originalSelector),
              let swizzledMethod = class_getInstanceMethod(cls, swizzledSelector) else {
            return
        }
        if class_addMethod(
            cls,
            originalSelector,
            method_getImplementation(swizzledMethod),
            method_getTypeEncoding(swizzledMethod)
        ) {
            class_replaceMethod(
                cls,
                swizzledSelector,
                method_getImplementation(originalMethod),
                method_getTypeEncoding(originalMethod)
            )
        } else {
            method_exchangeImplementations(originalMethod, swizzledMethod)
        }
    }
}

private extension UIScrollView {
    @objc func portal_scrollTouchGuardDidMoveToWindow() {
        self.portal_scrollTouchGuardDidMoveToWindow()
        guard window != nil else { return }
        MainActor.assumeIsolated {
            PortalScrollTouchPolicy.configure(self)
        }
        // SwiftUI's internal HostingScrollView can toggle delaysContentTouches immediately after mount;
        // re-assert once on the next main runloop turn so every ScrollView stays scroll-safe.
        DispatchQueue.main.async { [weak self] in
            guard let self, self.window != nil else { return }
            PortalScrollTouchPolicy.configure(self)
        }
    }
}

/// Deterministic state controller for scroll-safe delayed press visual feedback.
@MainActor
@Observable
final class PortalDelayedPressState {
    private(set) var isVisuallyPressed = false
    let delaySeconds: TimeInterval
    @ObservationIgnored private var pendingTask: Task<Void, Never>?

    init(delaySeconds: TimeInterval = PortalScrollTouchPolicy.pressVisualDelaySeconds) {
        self.delaySeconds = max(0, delaySeconds)
    }

    func update(isPressed: Bool) {
        pendingTask?.cancel()
        pendingTask = nil

        guard isPressed else {
            if isVisuallyPressed {
                isVisuallyPressed = false
            }
            return
        }

        let ns = UInt64((delaySeconds * 1_000_000_000).rounded())
        guard ns > 0 else {
            isVisuallyPressed = true
            return
        }

        pendingTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: ns)
            guard !Task.isCancelled, let self else { return }
            self.isVisuallyPressed = true
            self.pendingTask = nil
        }
    }

    func cancel() {
        pendingTask?.cancel()
        pendingTask = nil
        if isVisuallyPressed {
            isVisuallyPressed = false
        }
    }
}

/// Lightweight SwiftUI wrapper used by scrollable `ButtonStyle`s to defer visual press scale/highlight
/// by `PortalScrollTouchPolicy.pressVisualDelaySeconds` so starting a scroll never causes flicker.
struct PortalDelayedPressContent<Content: View>: View {
    let isPressed: Bool
    var delaySeconds: TimeInterval = PortalScrollTouchPolicy.pressVisualDelaySeconds
    @ViewBuilder let content: (Bool) -> Content

    // Allocate only for a button the user actually presses. Share the tested
    // cancellation path between tiles, rows and embedded controls.
    @State private var press: PortalDelayedPressState?

    var body: some View {
        content(press?.isVisuallyPressed == true)
            .onChange(of: isPressed) { _, pressed in
                if pressed, press == nil { press = PortalDelayedPressState(delaySeconds: delaySeconds) }
                press?.update(isPressed: pressed)
            }
            .onDisappear {
                press?.cancel()
                press = nil
            }
    }
}

// MARK: - Haptic Feedback

@MainActor
enum PortalHaptics {
    private static let selectionGenerator = UISelectionFeedbackGenerator()
    private static let lightImpactGenerator = UIImpactFeedbackGenerator(style: .light)
    private static let mediumImpactGenerator = UIImpactFeedbackGenerator(style: .medium)
    private static let notificationGenerator = UINotificationFeedbackGenerator()

    /// Optional observer hook for unit tests; nil in production.
    static var testObserver: ((String) -> Void)? = nil

    static func selection() {
        testObserver?("selection")
        selectionGenerator.selectionChanged()
        selectionGenerator.prepare()
    }

    static func impact(_ style: UIImpactFeedbackGenerator.FeedbackStyle = .medium) {
        testObserver?("impact:\(style.rawValue)")
        switch style {
        case .light:
            lightImpactGenerator.impactOccurred()
            lightImpactGenerator.prepare()
        case .medium:
            mediumImpactGenerator.impactOccurred()
            mediumImpactGenerator.prepare()
        default:
            let generator = UIImpactFeedbackGenerator(style: style)
            generator.impactOccurred()
        }
    }

    static func success() {
        testObserver?("success")
        notificationGenerator.notificationOccurred(.success)
        notificationGenerator.prepare()
    }

    static func warning() {
        testObserver?("warning")
        notificationGenerator.notificationOccurred(.warning)
        notificationGenerator.prepare()
    }

    static func error() {
        testObserver?("error")
        notificationGenerator.notificationOccurred(.error)
        notificationGenerator.prepare()
    }
}

// MARK: - Background Task Protection

@MainActor
enum PortalBackgroundTask {
    struct Hooks {
        var begin: (String, @escaping @MainActor @Sendable () -> Void) -> UIBackgroundTaskIdentifier
        var end: (UIBackgroundTaskIdentifier) -> Void
    }

    static var hooks = Hooks(
        begin: { name, expiration in
            UIApplication.shared.beginBackgroundTask(withName: name, expirationHandler: expiration)
        },
        end: { id in
            UIApplication.shared.endBackgroundTask(id)
        }
    )

    /// Wraps an async submit/upload/download operation in a UIApplication background task
    /// so leaving the app mid-flight gets system grace time and always ends cleanly once.
    static func withBackgroundTime<T>(
        name: String,
        operation: () async throws -> T
    ) async rethrows -> T {
        var taskId: UIBackgroundTaskIdentifier = .invalid
        let finish: @MainActor @Sendable () -> Void = {
            if taskId != .invalid {
                let idToEnd = taskId
                taskId = .invalid
                hooks.end(idToEnd)
            }
        }
        taskId = hooks.begin(name, finish)
        defer { finish() }
        return try await operation()
    }
}

// MARK: - Native UIActivityViewController Presenter with iPad Popover

@MainActor
enum PortalSharePresenter {
    static func present(items: [Any], sourceRect: CGRect? = nil, completion: (() -> Void)? = nil) {
        guard !items.isEmpty else {
            completion?()
            return
        }
        guard let presenter = topMostViewController() else {
            completion?()
            return
        }
        let vc = UIActivityViewController(activityItems: items, applicationActivities: nil)
        vc.completionWithItemsHandler = { _, _, _, _ in
            completion?()
        }
        if let pop = vc.popoverPresentationController {
            pop.sourceView = presenter.view
            if let sourceRect, sourceRect.width > 1, sourceRect.height > 1 {
                if let window = presenter.view.window {
                    pop.sourceRect = window.convert(sourceRect, to: presenter.view)
                } else {
                    pop.sourceRect = sourceRect
                }
            } else {
                // Anchor cleanly near top-trailing action bar on iPad rather than centered modal
                let bounds = presenter.view.bounds
                let safeTop = presenter.view.safeAreaInsets.top
                pop.sourceRect = CGRect(x: max(20, bounds.maxX - 54), y: safeTop + 28, width: 32, height: 32)
            }
            pop.permittedArrowDirections = [.up, .down, .any]
        }
        presenter.present(vc, animated: true)
    }

    private static func topMostViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let keyWindow = scenes
            .flatMap(\.windows)
            .first(where: \.isKeyWindow)
            ?? scenes.flatMap(\.windows).first
        var current = keyWindow?.rootViewController
        while let presented = current?.presentedViewController, !presented.isBeingDismissed {
            current = presented
        }
        return current
    }
}
