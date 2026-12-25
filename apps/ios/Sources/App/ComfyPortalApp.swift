import SentrySwift
import SwiftUI

@main
struct ComfyPortalApp: App {
    @StateObject private var store = AppStore(expoStorage: .standard)
    @Environment(\.scenePhase) private var scenePhase

    init() {
        PortalScrollTouchGuard.install()
        Task.detached(priority: .utility) { NodeCatalog.warmUp() }
        #if !DEBUG && !targetEnvironment(simulator)
        SentrySDK.start { Self.configureCrashReporting($0) }
        #endif
    }

    nonisolated private static func configureCrashReporting(_ options: Options) {
        options.dsn = "https://98d5701ad9a66997c72863211e66306a@o4509226334683136.ingest.us.sentry.io/4510933704048640"
        options.sendDefaultPii = false
        options.enableAutoSessionTracking = false
        options.enableLogs = false
        options.enableMetrics = false
        options.enableAppHangTracking = false
        options.enableWatchdogTerminationTracking = false
        options.sendClientReports = false
        options.enableAutoBreadcrumbTracking = false
        options.enableNetworkBreadcrumbs = false
        options.enableCaptureFailedRequests = false
        options.enableAutoPerformanceTracing = false
        options.attachScreenshot = false
        options.attachViewHierarchy = false
        options.beforeSend = Self.sanitizeCrashEvent
    }

    nonisolated static func sanitizeCrashEvent(_ event: Event) -> Event? {
        guard event.level == .fatal, let exceptions = event.exceptions, !exceptions.isEmpty else { return nil }
        event.message = nil
        event.request = nil
        event.user = nil
        event.breadcrumbs = nil
        event.extra = nil
        event.tags = nil
        event.context = ["os": ["version": ProcessInfo.processInfo.operatingSystemVersionString]]
        event.logger = nil
        event.transaction = nil
        event.serverName = nil
        event.modules = nil
        event.fingerprint = nil

        for exception in exceptions {
            exception.value = nil
            exception.type = "Native crash"
            exception.mechanism = nil
            sanitizeStack(exception.stacktrace)
        }
        for thread in event.threads ?? [] {
            thread.name = nil
            sanitizeStack(thread.stacktrace)
        }
        sanitizeStack(event.stacktrace)
        for image in event.debugMeta ?? [] {
            image.codeFile = image.codeFile.map { URL(fileURLWithPath: $0).lastPathComponent }
        }
        return event
    }

    nonisolated private static func sanitizeStack(_ stack: SentryStacktrace?) {
        for frame in stack?.frames ?? [] {
            frame.fileName = nil
            frame.contextLine = nil
            frame.preContext = nil
            frame.postContext = nil
            frame.vars = nil
            frame.function = nil
            frame.module = nil
            frame.package = frame.package.map { URL(fileURLWithPath: $0).lastPathComponent }
        }
    }

    var body: some Scene {
        WindowGroup {
            RootContainerView()
                .tint(PortalTheme.ink)
                .environmentObject(store)
                .environmentObject(store.generationLive)
                .environmentObject(store.connectionLive)
                .environmentObject(store.agentLive)
                .background(PortalWindowStyleBridge(
                    scheme: Self.preferredColorScheme(for: store.appearance),
                    forceLightStatusBar: store.forceLightStatusBar
                ))
                .onChange(of: scenePhase) { _, phase in
                    store.handleScenePhaseChange(to: phase)
                }
                .onReceive(NotificationCenter.default.publisher(for: UIApplication.willTerminateNotification)) { _ in
                    store.flushPersistence()
                }
        }
    }

    static func preferredColorScheme(for appearance: AppAppearance) -> ColorScheme? {
        switch appearance {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }
}

/// A SwiftUI sheet can keep its original interface style when an override is cleared
/// while it is presented. Apply the preference once to the owning window so every
/// presented controller inherits changes, including the return to the system style.
/// The media viewer's status bar uses its own transparent overlay independently.
private struct PortalWindowStyleBridge: UIViewRepresentable {
    let scheme: ColorScheme?
    let forceLightStatusBar: Bool

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> ProbeView {
        let view = ProbeView()
        view.isUserInteractionEnabled = false
        view.backgroundColor = .clear
        view.scheme = scheme
        let coordinator = context.coordinator
        view.onWindowChange = { [weak coordinator] window in
            coordinator?.update(forceLight: coordinator?.lastForceLight ?? false, hostWindow: window)
        }
        return view
    }

    func updateUIView(_ uiView: ProbeView, context: Context) {
        uiView.scheme = scheme
        context.coordinator.update(forceLight: forceLightStatusBar, hostWindow: uiView.window)
    }

    static func dismantleUIView(_ uiView: ProbeView, coordinator: Coordinator) {
        coordinator.teardown()
    }

    final class ProbeView: UIView {
        var scheme: ColorScheme? {
            didSet { if scheme != oldValue { applyStyle() } }
        }
        var onWindowChange: ((UIWindow?) -> Void)?

        private func applyStyle() {
            guard let window else { return }
            let style: UIUserInterfaceStyle = scheme.map { $0 == .dark ? .dark : .light } ?? .unspecified
            if window.overrideUserInterfaceStyle != style {
                window.overrideUserInterfaceStyle = style
            }
        }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            // UIKit presentations sit outside the SwiftUI tint hierarchy.
            window?.tintColor = PortalTheme.inkUIColor
            applyStyle()
            onWindowChange?(window)
        }
    }

    @MainActor
    final class Coordinator {
        private final class LightStatusBarViewController: UIViewController {
            override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
            override var prefersStatusBarHidden: Bool { false }

            override func viewDidLoad() {
                super.viewDidLoad()
                view.backgroundColor = .clear
                view.isUserInteractionEnabled = false
            }
        }

        private var statusBarWindow: UIWindow?
        var lastForceLight: Bool = false

        func update(forceLight: Bool, hostWindow: UIWindow?) {
            lastForceLight = forceLight
            if forceLight {
                guard let scene = hostWindow?.windowScene else { return }
                if let existing = statusBarWindow, existing.windowScene === scene {
                    existing.isHidden = false
                    existing.rootViewController?.setNeedsStatusBarAppearanceUpdate()
                    return
                }
                teardown()
                let overlay = UIWindow(windowScene: scene)
                overlay.backgroundColor = .clear
                overlay.isUserInteractionEnabled = false
                overlay.accessibilityElementsHidden = true
                overlay.windowLevel = .normal
                overlay.rootViewController = LightStatusBarViewController()
                overlay.isHidden = false
                statusBarWindow = overlay
            } else {
                teardown()
            }
        }

        func teardown() {
            if let existing = statusBarWindow {
                existing.isHidden = true
                existing.rootViewController = nil
                statusBarWindow = nil
            }
        }
    }
}
