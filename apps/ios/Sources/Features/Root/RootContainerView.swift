import SwiftUI

struct RootContainerView: View {
    @EnvironmentObject var store: AppStore
    @Environment(\.horizontalSizeClass) private var sizeClass

    @State private var choosingServer = false
    /// Settings was left for the servers, not for the app.
    @State private var returnsToServers = false
    @State private var runTransitionState = PortalRunTransitionState()
    @State private var windowLayoutSize: CGSize = .zero

    @AppStorage(Intro.seenKey) private var hasSeenIntro = false

    private var currentLayoutMetrics: PortalLayoutMetrics {
        PortalLayoutMetrics(
            width: windowLayoutSize.width > 10 ? windowLayoutSize.width : 393,
            height: windowLayoutSize.height > 10 ? windowLayoutSize.height : 852
        )
    }

    private var isPadLayout: Bool {
        sizeClass == .regular
    }

    private var showsIntro: Bool { Intro.shows(seen: hasSeenIntro, hasServer: !store.workspaces.isEmpty) }

    private func closeModalRoute() {
        PortalKeyboardHelper.dismiss()
        store.navigate(to: .home)
    }

    var body: some View {
        PortalAppShell(
            isPadLayout: isPadLayout,
            transitionState: runTransitionState,
            onOpenServers: { choosingServer = true }
        )
        .accessibilityHidden(showsIntro)
        .overlay {
            ZStack {
                if showsIntro { IntroView { hasSeenIntro = true }.transition(.opacity) }
            }
            .animation(PortalMotion.unfold.animation, value: showsIntro)
        }
        // Removing the last server later is not a first launch.
        .onChange(of: store.workspaces.isEmpty, initial: true) { _, isEmpty in if !isEmpty { hasSeenIntro = true } }
        .background(keyboardShortcuts)
        .background {
            // Flow hosts (each presents its own system sheet / alert).
            AddWorkflowHost()
            SharedFileHost()
            WorkflowFormHost(request: $store.activeWorkflowReview)
        }
        .sheet(isPresented: $store.showConnectSheet, onDismiss: { store.editingWorkspaceId = nil }) {
            ServerFormSheet(workspaceID: store.editingWorkspaceId)
                .environmentObject(store)
        }
        .sheet(isPresented: serversOrSettings) {
            if choosingServer {
                ServersSheet { store.navigate(to: .settings) }
                .sheet(isPresented: modalBinding(.settings)) { settings }
                .environmentObject(store)
                .environment(\.portalLayout, currentLayoutMetrics)
            } else {
                settings
            }
        }
        .onChange(of: store.activeRoute) { previous, route in
            if previous == .settings && route != .settings && !returnsToServers { choosingServer = false }
            returnsToServers = false
        }
        .sheet(isPresented: Binding(get: { store.showGuideSheet }, set: { store.showGuideSheet = $0 })) {
            ConnectionGuideSheet { store.showGuideSheet = false }.environmentObject(store)
        }
        // The room there is, not what the pages take: Run is as wide as it is told here, and would never let go of the
        // width it had on its side.
        .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
        .onGeometryChange(for: CGSize.self) { $0.size } action: { newSize in
            // Only width changes matter (keyboard-only height changes never rebuild pages).
            guard newSize.width > 10 else { return }
            if windowLayoutSize.width <= 10 || abs(newSize.width - windowLayoutSize.width) >= 0.5 {
                windowLayoutSize = newSize
            }
        }
        .environment(\.portalLayout, currentLayoutMetrics)
        .onOpenURL { url in
            store.handleIncomingFileURL(url)
        }
    }

    private var settings: some View {
        SettingsView(onServers: {
            returnsToServers = true
            choosingServer = true
            store.navigate(to: .home)
        }, onClose: {
            choosingServer = false
            closeModalRoute()
        })
        .environmentObject(store)
        .environment(\.portalLayout, currentLayoutMetrics)
    }

    /// Settings opens from the switcher, or directly via a shortcut. Keep one
    /// presenter until the stack closes so we never briefly reveal the tabs.
    private var serversOrSettings: Binding<Bool> {
        Binding(
            get: { choosingServer || (store.activeRoute == .settings && store.activeRunSession == nil) },
            set: { presented in
                guard !presented else { return }
                choosingServer = false
                if store.activeRoute == .settings { closeModalRoute() }
            }
        )
    }

    /// A visible iPad sidebar can present Servers and its Settings while Run remains open.
    /// Starting a new Run returns the global route to Home and dismisses the stack.
    private func modalBinding(_ route: GlobalRoute) -> Binding<Bool> {
        Binding(
            get: {
                store.activeRoute == route &&
                    (store.activeRunSession == nil || (choosingServer && route == .settings))
            },
            set: { presented in
                if !presented && store.activeRoute == route {
                    closeModalRoute()
                }
            }
        )
    }

    /// Hardware keyboard shortcuts (iPad / external keyboards).
    private var keyboardShortcuts: some View {
        Group {
            Button {
                selectSection(.workflows)
            } label: {
                EmptyView()
            }
            .keyboardShortcut("1", modifiers: .command)

            Button {
                selectSection(.assets)
            } label: {
                EmptyView()
            }
            .keyboardShortcut("2", modifiers: .command)

            Button {
                selectSection(.gallery)
            } label: {
                EmptyView()
            }
            .keyboardShortcut("3", modifiers: .command)

            Button {
                selectSection(.agent)
            } label: {
                EmptyView()
            }
            .keyboardShortcut("4", modifiers: .command)

            Button {
                resetRunImmediately()
                store.navigate(to: .settings)
            } label: {
                EmptyView()
            }
            .keyboardShortcut(",", modifiers: .command)

            Button {
                if store.activeRoute != .home {
                    closeModalRoute()
                } else if store.activeRunSession != nil {
                    runTransitionState.close()
                } else if store.showGuideSheet {
                    store.showGuideSheet = false
                }
            } label: {
                EmptyView()
            }
            .keyboardShortcut(.cancelAction)
        }
        .frame(width: 0, height: 0)
        .opacity(0)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func selectSection(_ section: WorkspaceSection) {
        PortalHaptics.selection()
        resetRunImmediately()
        store.navigate(to: .home)
        store.setWorkspaceSection(section)
    }

    private func resetRunImmediately() {
        runTransitionState.flight.end()
        store.closeRunSession()
    }
}
