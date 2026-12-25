import SwiftUI

// MARK: - Settings
// A board of readings. Every cell says what is true right now and opens the page that changes it.

struct SettingsView: View {
    enum Destination: Hashable {
        case provider, keys, environment, history, guide, about
        case server(String?)
        case document(topic: String, title: String)
        case variable(String?)
        case nodes(WorkflowDocument)
    }

    @EnvironmentObject private var store: AppStore
    let onServers: () -> Void
    let onClose: () -> Void
    @State private var path = NavigationPath()

    var body: some View {
        NavigationStack(path: $path) {
            PortalPage("Settings") {
                AppearanceChoices()
                SettingsBoard(open: { path.append($0) }, onServers: onServers)
            }
            .toolbar { PortalSheetClose(identifier: "settings.close", action: onClose) }
            .navigationDestination(for: Destination.self, destination: page)
        }
        .portalSheet()
    }

    @ViewBuilder
    private func page(_ destination: Destination) -> some View {
        switch destination {
        case .provider: AIProviderSettingsView()
        case .keys: KeysTokensSettingsView(onServers: onServers)
        case .environment: EnvironmentVariablesView().toolbar { close }
        case .history: WorkflowHistoryPage { path.append(Destination.nodes($0)) }.toolbar { close }
        case .guide: ConnectionGuideView(open: { path.append($0) })
        case .about: AboutView(open: { path.append($0) }).toolbar { close }
        case .document(let topic, let title): DocumentPage(topic: topic, title: title)
        case .nodes(let workflow): SavedNodesPage(document: workflow)
        case .server(let id):
            // A new server is in use at once, and Settings closes to show it.
            ServerForm(workspaceID: id) { if $0 != .inUse { back() } }.toolbar { close }
        case .variable(let name):
            EnvironmentVariableForm(original: name, onDone: back).toolbar { close }
        }
    }

    private func back() {
        if !path.isEmpty { path.removeLast() }
    }

    private var close: PortalSheetClose { PortalSheetClose(identifier: "settings.close", action: onClose) }
}

// MARK: - Appearance

/// The three choices show the work that was opened last, not three icons.
private struct AppearanceChoices: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var palette = PortalPalette.neutral

    private var picture: PortalPicture {
        let workspace = store.activeWorkspace
        guard let workflow = workspace?.recentWorkflowId.flatMap(store.workflow(by:))
                ?? workspace.flatMap({ store.workflows(in: $0.id).first }) else {
            return PortalPicture(url: nil, seed: "portal", kind: .textToImage)
        }
        return PortalPicture(url: store.latestCoverURL(for: workflow), of: workflow)
    }

    var body: some View {
        let picture = picture
        HStack(spacing: PortalSpacing.sm) {
            choice(.system, "System", picture)
            choice(.light, "Light", picture)
            choice(.dark, "Dark", picture)
        }
        .padding(.top, PortalSpacing.xxs)
        .padding(.bottom, 14)
        .padding(.horizontal, PortalSpacing.xl)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Appearance")
        .accessibilityIdentifier("settings.appearance")
        .task(id: picture) {
            guard let source = picture.source(dark: true), let read = await PortalPalette.of(source), !Task.isCancelled else { return }
            withAnimation(PortalMotion.light.animation(reduceMotion)) { palette = read }
        }
    }

    private func choice(_ look: AppAppearance, _ title: String, _ picture: PortalPicture) -> some View {
        let isOn = store.appearance == look
        let shape = RoundedRectangle(cornerRadius: PortalRadius.page, style: .continuous)
        return Button {
            guard !isOn else { return }
            PortalHaptics.selection()
            store.setAppearance(look)
        } label: {
            VStack(spacing: 9) {
                AppearancePreview(look: look, picture: picture, palette: palette)
                    .frame(height: 132)
                    .clipShape(shape)
                    .overlay { shape.strokeBorder(PortalTheme.line, lineWidth: 0.5) }
                    .overlay { shape.strokeBorder(PortalTheme.ink, lineWidth: 2.5).opacity(isOn ? 1 : 0) }
                Text(title)
                    .portalFont(.detail, weight: isOn ? .semibold : .medium)
                    .foregroundStyle(isOn ? PortalTheme.ink : PortalTheme.ink2)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
            .contentShape(Rectangle())
            .animation(PortalMotion.tap.animation(reduceMotion), value: isOn)
        }
        .buttonStyle(PortalPressStyle(scale: 0.97))
        .accessibilityLabel(title)
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier("settings.appearance.\(title.lowercased())")
    }
}

private struct AppearancePreview: View {
    let look: AppAppearance
    let picture: PortalPicture
    let palette: PortalPalette

    var body: some View {
        ZStack {
            if look != .dark { ground(dark: false) }
            if look != .light {
                ground(dark: true).mask {
                    HStack(spacing: 0) {
                        if look == .system { Color.clear }
                        Color.black
                    }
                }
            }
        }
        .overlay(alignment: .top) {
            GeometryReader { room in
                PortalLocalImage(
                    fileURL: picture.url, maxPixelSize: PortalImageCache.Preset.microThumbnail, coverSeed: picture.seed, coverKind: picture.kind
                )
                .frame(width: room.size.width * 0.78, height: 62)
                .clipShape(.rect(cornerRadius: PortalRadius.small, style: .continuous))
                .position(x: room.size.width / 2, y: 17 + 31)
            }
        }
        .accessibilityHidden(true)
    }

    private func ground(dark: Bool) -> some View {
        let tone = palette.room(dark: dark).first.map { Color(uiColor: $0.uiColor) } ?? .clear
        return AppearanceGround(tone: tone).environment(\.colorScheme, dark ? .dark : .light)
    }
}

private struct AppearanceGround: View {
    let tone: Color

    var body: some View {
        GeometryReader { room in
            let width = room.size.width, height = room.size.height
            ZStack(alignment: .topLeading) {
                PortalTheme.canvas
                RadialGradient(
                    colors: [tone.opacity(0.9), tone.opacity(0)], center: UnitPoint(x: 0.3, y: 0.1), startRadius: 0, endRadius: height * 0.85
                )
                line(width * 0.48, at: 88, width, PortalTheme.ink.opacity(0.72))
                line(width * 0.32, at: 97, width, PortalTheme.ink.opacity(0.26))
                Capsule().fill(PortalTheme.ink.opacity(0.13))
                    .frame(width: width * 0.78, height: 11)
                    .offset(x: width * 0.11, y: height - 20)
            }
        }
    }

    private func line(_ length: CGFloat, at y: CGFloat, _ width: CGFloat, _ color: Color) -> some View {
        Capsule().fill(color).frame(width: length, height: 4).offset(x: width * 0.11, y: y)
    }
}

// MARK: - The board

private struct SettingsBoard: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dynamicTypeSize) private var typeSize
    let open: (SettingsView.Destination) -> Void
    let onServers: () -> Void
    @State private var savedKeys = 0

    var body: some View {
        let server = store.activeWorkspace
        let columns = typeSize.isAccessibilitySize ? 1 : 2
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0, alignment: .topLeading), count: columns), spacing: 0) {
            BoardCell(name: "Server", value: server?.name ?? "Add", isMissing: server == nil, id: "server", action: onServers) {
                BoardRack(live: store.connectionLive)
            }
            BoardCell(
                name: "AI Provider", value: model ?? "Set Up", isMissing: model == nil, isSecond: columns > 1, id: "provider",
                action: { open(.provider) }
            ) { PortalIcon(.provider, size: .lg, color: PortalTheme.ink) }
            BoardCell(name: "Keys & Tokens", value: "\(savedKeys)", isNumber: true, id: "keys", action: { open(.keys) }) {
                PortalIcon(.key, size: .lg, color: PortalTheme.ink)
            }
            BoardCell(
                name: "Workflow History", value: "\(store.workflowHistoryCount)", isNumber: true, isSecond: columns > 1, id: "history",
                action: { open(.history) }
            ) { BoardFan() }
            BoardCell(name: "Connection Guide", value: "Wi-Fi, Tailscale, Cloud", id: "guide", action: { open(.guide) }) {
                PortalIcon(.book, size: .lg, color: PortalTheme.ink)
            }
            BoardCell(name: "About", value: PortalAppInfo.version, isSecond: columns > 1, id: "about", action: { open(.about) }) {
                PortalAppIcon(size: 32)
            }
        }
        .padding(.top, PortalSpacing.xs)
        .padding(.horizontal, PortalSpacing.xl)
        .onAppear(perform: count)
    }

    private var model: String? {
        guard store.aiProvider.isConfigured else { return nil }
        let name = store.aiProvider.model.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? store.aiProvider.format.displayName : name
    }

    /// Keychain is asked when the board comes into view, not whenever something in the app changes.
    private func count() {
        let variables = (try? store.environmentVariables.names().count) ?? 0
        let tokens = store.connections.filter { $0.hasToken && (try? store.checkSavedServerToken(for: $0)) == true }.count
        savedKeys = variables + tokens + (store.aiProvider.hasAPIKey ? 1 : 0)
    }
}

private struct BoardCell<Mark: View>: View {
    let name: String
    let value: String
    var isNumber = false
    /// Nothing is there yet. The cell asks for it.
    var isMissing = false
    var isSecond = false
    let id: String
    let action: () -> Void
    @ViewBuilder let mark: () -> Mark
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button {
            PortalHaptics.selection()
            action()
        } label: {
            VStack(alignment: .leading, spacing: 0) {
                mark().frame(height: 32, alignment: .leading).padding(.bottom, PortalSpacing.xs)
                Text(verbatim: value)
                    .portalFont(isNumber ? .number : .headline)
                    .monospacedDigit()
                    .foregroundStyle(isMissing ? PortalTheme.signalText : PortalTheme.ink)
                    .lineLimit(2)
                    .truncationMode(.middle)
                    .multilineTextAlignment(.leading)
                    .contentTransition(isNumber ? .numericText() : .opacity)
                    .frame(minHeight: 38, alignment: .bottomLeading)
                Text(name)
                    .portalFont(.footnote)
                    .foregroundStyle(PortalTheme.ink2)
                    .padding(.top, 2)
            }
            .padding(.top, 18)
            .padding(.bottom, PortalSpacing.md)
            .padding(.leading, isSecond ? 18 : 0)
            .padding(.trailing, isSecond ? 0 : 14)
            .frame(maxWidth: .infinity, minHeight: 130, alignment: .topLeading)
            .overlay(alignment: .top) { PortalHairline() }
            .overlay(alignment: .leading) {
                if isSecond { Rectangle().fill(PortalTheme.line).frame(width: 0.5).padding(.vertical, 19) }
            }
            .contentShape(Rectangle())
            .animation(PortalMotion.swap.animation(reduceMotion), value: value)
        }
        .buttonStyle(PortalPressStyle(scale: 1, dim: 0.55))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name)
        .accessibilityValue(value)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("settings.row.\(id)")
    }
}

private struct BoardRack: View {
    @EnvironmentObject private var store: AppStore
    @ObservedObject var live: ConnectionLiveState

    var body: some View {
        let server = store.activeWorkspace
        let isBusy = server.map { store.workspaceQueueSnapshot(workspaceId: $0.id).runningJob != nil } ?? false
        PortalServerRack(activity: live.status(for: store.connection(for: server)).activity(isBusy: isBusy), size: 36)
            .padding(.leading, -PortalServerRack.bearing(36))
    }
}

/// The three workflows that were saved last.
private struct BoardFan: View {
    @EnvironmentObject private var store: AppStore

    var body: some View {
        let entries = Array(store.unifiedWorkflowHistory().prefix(3))
        if entries.isEmpty {
            PortalIcon(.history, size: .lg, color: PortalTheme.ink)
        } else {
            HStack(spacing: -9) {
                ForEach(entries) { entry in
                    let shape = RoundedRectangle(cornerRadius: PortalRadius.small, style: .continuous)
                    PortalLocalImage(
                        fileURL: store.latestCoverURL(for: entry.workflow), maxPixelSize: PortalImageCache.Preset.microThumbnail,
                        coverSeed: entry.workflow.id, coverKind: .infer(entry.workflow)
                    )
                    .frame(width: 26, height: 32)
                    .clipShape(shape)
                    .background { shape.stroke(PortalTheme.sheet, lineWidth: 3) }
                }
            }
        }
    }
}
