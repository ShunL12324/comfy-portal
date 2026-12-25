import SwiftUI

// MARK: - Servers
// The server in use stands on top with what it does right now. The others wait below, one tap away.

struct ServersSheet: View {
    enum Page: Hashable {
        case add
        case edit(String)
    }

    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let onSettings: () -> Void
    @State private var path: [Page] = []
    @State private var isLeaving = false

    var body: some View {
        NavigationStack(path: $path) {
            ServersPage(
                live: store.connectionLive, open: { path.append($0) }, use: use, onSettings: onSettings, onClose: { dismiss() }
            )
            .navigationDestination(for: Page.self, destination: form)
        }
        .portalSheet()
        .onChange(of: store.workspaces.isEmpty) { _, isEmpty in if isEmpty { dismiss() } }
        .task { await checkOthers() }
    }

    private func form(_ page: Page) -> some View {
        var id: String?
        if case .edit(let server) = page { id = server }
        return ServerForm(workspaceID: id) { result in
            path.removeAll()
            if result == .inUse { leave() }
        }
    }

    /// The whole app follows: workflows, files, results, the conversation and the light. One moment shows what
    /// was chosen, then the sheet is out of the way.
    private func use(_ server: Workspace) {
        guard !isLeaving else { return }
        PortalHaptics.selection()
        store.switchWorkspace(to: server.id, section: store.activeWorkspace?.section)
        leave()
    }

    private func leave() {
        guard !isLeaving else { return }
        isLeaving = true
        Task {
            try? await Task.sleep(for: .milliseconds(520))
            dismiss()
        }
    }

    private func checkOthers() async {
        let others = store.workspaces.filter { $0.id != store.activeWorkspaceId }.map(\.connectionId)
        await withTaskGroup(of: Void.self) { group in
            for id in others { group.addTask { await store.checkReachability(of: id) } }
        }
    }
}

private struct ServersPage: View {
    @EnvironmentObject private var store: AppStore
    @ObservedObject var live: ConnectionLiveState
    let open: (ServersSheet.Page) -> Void
    let use: (Workspace) -> Void
    let onSettings: () -> Void
    let onClose: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var query = ""

    private var others: [Workspace] { store.workspaces.filter { $0.id != store.activeWorkspaceId } }

    var body: some View {
        let shown = store.serversMatching(query).filter { $0.id != store.activeWorkspaceId }
        List {
            Group {
                if let server = store.activeWorkspace {
                    CurrentServer(server: server, live: live, usage: store.serverUsage) { actions(server) }
                        .id(server.id)
                }
                if !others.isEmpty { PortalListHeader(title: "Switch to").padding(.top, -12) }
                ForEach(Array(shown.enumerated()), id: \.element.id) { place, server in row(server, at: place) }
                if shown.isEmpty && !query.isEmpty { PortalNote(text: "No matches") }
                // The words below the swipe actions of the last row stay clear of the button.
                if !shown.isEmpty { Color.clear.frame(height: PortalSpacing.lg).accessibilityHidden(true) }
            }
            .portalPlainRow()
        }
        .portalPlainList()
        .animation(PortalMotion.rise.animation(reduceMotion), value: store.activeWorkspaceId)
        .modifier(PortalOptionalSearch(isEnabled: others.count > 7, text: $query, prompt: "Name or address"))
        .portalPage("Servers") {
            PortalButton(title: "Add Server", icon: .plus, variant: .glass) { open(.add) }
                .accessibilityIdentifier("servers.add")
        }
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button {
                    PortalHaptics.selection()
                    onSettings()
                } label: { PortalLabel("Settings", glyph: .settings) }
                    .accessibilityIdentifier("servers.settings")
            }
            PortalSheetClose(identifier: "servers.close", action: onClose)
        }
    }

    private func row(_ server: Workspace, at place: Int) -> some View {
        OtherServer(server: server, live: live, query: query, place: place) { use(server) }
            .contextMenu { actions(server) }
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                Button { store.removeWorkspace(workspaceId: server.id) } label: { PortalLabel("Remove", glyph: .trash) }
                    .tint(PortalTheme.danger)
                Button { open(.edit(server.id)) } label: { PortalLabel("Edit", glyph: .edit) }
                    .tint(Color(uiColor: .darkGray))
            }
    }

    @ViewBuilder
    private func actions(_ server: Workspace) -> some View {
        Button { open(.edit(server.id)) } label: { PortalLabel("Edit", glyph: .edit) }
        if let address = store.connection(for: server)?.normalizedBaseURL?.absoluteString {
            Button {
                UIPasteboard.general.string = address
                store.showToast("Address copied")
            } label: { PortalLabel("Copy Address", glyph: .copy) }
        }
        Button(role: .destructive) { store.removeWorkspace(workspaceId: server.id) } label: { PortalLabel("Remove", glyph: .trash) }
    }
}

// MARK: - Rows

private struct CurrentServer<Actions: View>: View {
    @EnvironmentObject private var store: AppStore
    let server: Workspace
    @ObservedObject var live: ConnectionLiveState
    @ObservedObject var usage: ServerUsageState
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        let connection = store.connection(for: server), state = live.status(for: connection)
        let isBusy = store.workspaceQueueSnapshot(workspaceId: server.id).runningJob != nil
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: PortalSpacing.md) {
                PortalServerRack(activity: state.activity(isBusy: isBusy)).padding(.horizontal, -PortalServerRack.bearing(44))
                VStack(alignment: .leading, spacing: 3) {
                    Text(verbatim: server.name)
                        .portalFont(.title3)
                        .foregroundStyle(PortalTheme.ink)
                        .accessibilityAddTraits(.isHeader)
                    ServerDetail(connection: connection)
                }
                .padding(.top, 1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isSelected)
                .accessibilityIdentifier("servers.current")
                Menu(content: actions) {
                    PortalIcon(.more, size: .md, color: PortalTheme.ink3)
                        .frame(width: PortalChrome.control, height: PortalChrome.control)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Options for \(server.name)")
                .accessibilityIdentifier("servers.options")
                .padding(.top, -9)
                .padding(.trailing, -13)
            }
            switch state {
            case .online:
                ServerReadings(usage: usage.byConnection[server.connectionId])
                    .padding(.top, PortalSpacing.lg)
            case .checking:
                Text("Connecting…")
                    .portalFont(.subheadline)
                    .foregroundStyle(PortalTheme.ink2)
                    .padding(.top, PortalSpacing.md)
                    .accessibilityIdentifier("connection.status")
            case .offline, .noServer:
                CurrentServerTrouble(server: server, connection: connection, state: state)
                    .padding(.top, PortalSpacing.md)
            }
        }
        .padding(.top, PortalSpacing.xxs)
        .padding(.bottom, PortalSpacing.lg)
        .padding(.horizontal, PortalSpacing.xl)
        .task(id: server.connectionId) {
            if connection?.online == false { await store.refreshConnection(for: server.id) }
            await store.followServerUsage(of: server.connectionId)
        }
    }
}

/// The hardware when it is known. A server that never answered has only its address.
private struct ServerDetail: View {
    let connection: ServerConnection?
    var query = ""

    var body: some View {
        PortalMatchText(text: connection?.hardwareSummaryText ?? connection?.host ?? "No address", query: query)
            .portalFont(.detail)
            .monospacedDigit()
            .foregroundStyle(PortalTheme.ink2)
            .lineLimit(2)
            .truncationMode(.middle)
            .lineSpacing(2)
    }
}

/// What is wrong with the server in use, and what helps.
private struct CurrentServerTrouble: View {
    @EnvironmentObject private var store: AppStore
    let server: Workspace
    let connection: ServerConnection?
    let state: PortalConnectionState

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(verbatim: state.trouble ?? "Offline")
                .portalFont(.subheadline, weight: .semibold)
                .foregroundStyle(PortalTheme.errorText)
                .accessibilityIdentifier("connection.status")
            if let help = connection?.lastFailureReason?.userDetail {
                Text(verbatim: help)
                    .portalFont(.footnote)
                    .foregroundStyle(PortalTheme.ink2)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ServerRetryButton(server: server, state: state).padding(.top, PortalSpacing.xs)
        }
    }
}

private struct ServerRetryButton: View {
    @EnvironmentObject private var store: AppStore
    let server: Workspace
    let state: PortalConnectionState

    var body: some View {
        if state.needsSystemSettings {
            PortalButton(title: "Open Settings", variant: .secondary, size: .small) { store.openSystemAppSettings() }
                .accessibilityIdentifier("connection.openSettings")
        } else {
            PortalButton(title: "Retry", variant: .secondary, size: .small) {
                Task {
                    await store.refreshConnection(for: server.id)
                    if store.connection(for: server)?.online == false { PortalHaptics.error() }
                }
            }
            .accessibilityIdentifier("connection.retry")
        }
    }
}

private struct OtherServer: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dynamicTypeSize) private var typeSize
    let server: Workspace
    @ObservedObject var live: ConnectionLiveState
    let query: String
    let place: Int
    let use: () -> Void

    var body: some View {
        let connection = store.connection(for: server), state = live.status(for: connection)
        HStack(alignment: .top, spacing: PortalSpacing.xs) {
            Button(action: use) {
                HStack(alignment: .top, spacing: PortalSpacing.md) {
                    if !typeSize.isAccessibilitySize {
                        PortalServerRack(activity: state.activity(isBusy: isBusy), seed: Double(place + 1))
                            .padding(.horizontal, -PortalServerRack.bearing(44))
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        PortalMatchText(text: server.name, query: query)
                            .portalFont(.headline)
                            .foregroundStyle(PortalTheme.ink)
                            .lineLimit(2)
                        ServerDetail(connection: connection, query: query)
                        if let line = state.trouble ?? state.progress {
                            Text(verbatim: line)
                                .portalFont(.detail)
                                .foregroundStyle(state.trouble == nil ? PortalTheme.ink2 : PortalTheme.errorText)
                                .contentTransition(.opacity)
                        }
                    }
                    .padding(.top, 1)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.vertical, 13)
                .padding(.leading, PortalSpacing.xl)
                .padding(.trailing, state.trouble == nil ? PortalSpacing.xl : 0)
                .contentShape(Rectangle())
            }
            .buttonStyle(PortalRowHighlightStyle())
            .accessibilityHint("Switches to this server")
            .accessibilityIdentifier("servers.row")
            if state.trouble != nil {
                ServerRetryButton(server: server, state: state)
                    .padding(.top, 9)
                    .padding(.trailing, PortalSpacing.xl)
            }
        }
        .overlay(alignment: .top) {
            if place > 0 {
                PortalHairline().padding(.leading, typeSize.isAccessibilitySize ? PortalSpacing.xl : 70).padding(.trailing, PortalSpacing.xl)
            }
        }
    }

    private var isBusy: Bool { store.workspaceQueueSnapshot(workspaceId: server.id).runningJob != nil }
}

// MARK: - Live readings

private struct ServerReadings: View {
    let usage: ServerUsage?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: PortalSpacing.lg))
            : AnyLayout(HStackLayout(alignment: .top, spacing: PortalSpacing.lg))
        layout {
            // Before the first answer both places are kept, so that nothing moves when it comes.
            if usage == nil || usage?.video != nil { ServerReading(label: "VRAM", reading: usage?.video) }
            if usage == nil || usage?.system != nil { ServerReading(label: "Memory", reading: usage?.system) }
        }
    }
}

private struct ServerReading: View {
    let label: String
    let reading: ServerUsage.Reading?
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Text(verbatim: reading?.usedText ?? "–")
                    .portalFont(.hero, weight: .medium)
                    .monospacedDigit()
                    .contentTransition(.numericText(value: reading?.used ?? 0))
                    .foregroundStyle(reading == nil ? PortalTheme.ink3 : PortalTheme.ink)
                Text(verbatim: reading?.totalText ?? "")
                    .portalFont(.detail)
                    .foregroundStyle(PortalTheme.ink2)
            }
            .lineLimit(1)
            // Trying smaller sizes is slow, and only large type can need them.
            .minimumScaleFactor(typeSize > .large ? 0.8 : 1)
            Text(verbatim: label)
                .portalFont(.footnote)
                .foregroundStyle(PortalTheme.ink2)
                .padding(.top, 2)
            Capsule()
                .fill(PortalTheme.ink4)
                .overlay {
                    GeometryReader { track in
                        Capsule().fill(PortalTheme.ink).frame(width: track.size.width * (reading?.share ?? 0))
                    }
                }
                .frame(height: 3)
                .padding(.top, 11)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .animation(reduceMotion ? nil : PortalMotion.levelRise.animation, value: reading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue(reading.map { "\($0.usedText) \($0.totalText)" } ?? "Reading")
        .accessibilityIdentifier("servers.reading.\(label.lowercased())")
    }
}
