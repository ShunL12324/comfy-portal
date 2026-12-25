import SwiftUI

// MARK: - What the top of the screen offers
// One set of glass controls stays in place while pages change below it. A page describes what it needs
// here; the controls hand their content over instead of leaving and coming back.

struct PortalTop: Equatable {
    enum Leading: Equatable { case server, queue, back }

    struct Action: Equatable {
        let glyph: PortalGlyph
        let label: String
        let identifier: String
        var isEnabled = true
        /// Set when the control opens a menu instead of acting.
        var menu: AnyView?
        /// Changes when the menu offers something else.
        var menuState = 0
        var run: () -> Void = {}

        static func == (a: Self, b: Self) -> Bool {
            a.glyph == b.glyph && a.label == b.label && a.identifier == b.identifier
                && a.isEnabled == b.isEnabled && (a.menu == nil) == (b.menu == nil) && a.menuState == b.menuState
        }
    }

    struct Search: Equatable {
        let prompt: String
        /// Read by the field itself, so typing redraws neither the shell nor the page around it.
        let text: Binding<String>
        var hint: String?

        static func == (a: Self, b: Self) -> Bool { a.prompt == b.prompt && a.hint == b.hint }
    }

    /// The work a page is about, small beside its title once the large one has scrolled away.
    struct Print: Equatable {
        let picture: PortalPicture
        let isShown: Bool
        /// Changes when the print has to act on another page.
        let page: String
        let run: () -> Void

        static func == (a: Self, b: Self) -> Bool {
            a.picture == b.picture && a.isShown == b.isShown && a.page == b.page
        }
    }

    var leading = Leading.server
    var title: String?
    var subtitle: String?
    var print: Print?
    var action: Action?
    var search: Search?
}

/// Where the floating controls sit, and where content may start. Vertical values count from the screen top.
struct PortalTopLayout: Equatable {
    let width: CGFloat
    let safeTop: CGFloat
    /// A phone on its side has one row: the search field moves between the controls.
    let isCompact: Bool
    let hasSearch: Bool
    /// Taken by the buttons of a window on an iPad, from the leading margin on. They stand in the row of the controls.
    var lead: CGFloat = 0

    var controls: CGFloat { max(PortalSpacing.xs, PortalChrome.controlsTop(safeTop)) }

    /// Between the lowest control and the page. On its side a phone has no height to give away.
    var gap: CGFloat { isCompact ? PortalChrome.searchGap : PortalChrome.contentGap }

    var content: CGFloat {
        controls + PortalChrome.control + (hasSearch && !isCompact ? PortalChrome.searchGap + PortalChrome.control : 0) + gap
    }

    /// Space the page keeps free below its own safe area.
    var inset: CGFloat { content - safeTop }

    /// In the row of the controls: x from the leading margin.
    func search(leading: CGFloat, trailing: CGFloat) -> CGRect {
        guard isCompact else {
            return CGRect(x: 0, y: PortalChrome.control + PortalChrome.searchGap, width: width, height: PortalChrome.control)
        }
        let x = lead + leading + PortalChrome.gap
        return CGRect(x: x, y: 0, width: max(120, width - x - trailing - PortalChrome.gap), height: PortalChrome.control)
    }
}

// MARK: - Controls

struct PortalTopBar: View {
    let top: PortalTop
    let workspace: Workspace
    let connectionLive: ConnectionLiveState
    let layout: PortalTopLayout
    /// Runs on their way to the Queue button.
    let drops: RunDrops?
    let onServers: () -> Void
    let onQueue: () -> Void
    let onBack: () -> Void
    let onQueueFrame: (CGRect) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var capsuleWidth: CGFloat?

    private var trailingWidth: CGFloat {
        let count = (top.leading == .queue ? 0 : 1) + (top.action == nil ? 0 : 1)
        return CGFloat(count) * PortalChrome.control + CGFloat(max(0, count - 1)) * PortalChrome.gap
    }

    private var leadingWidth: CGFloat {
        top.leading == .server ? capsuleWidth ?? PortalChrome.control : PortalChrome.control
    }

    var body: some View {
        let field = layout.search(leading: leadingWidth, trailing: trailingWidth)
        ZStack(alignment: .topLeading) {
            if let title = top.title { heading(title) }
            GlassEffectContainer(spacing: PortalSpacing.xxs) {
                ZStack(alignment: .topLeading) {
                    HStack(spacing: PortalChrome.gap) {
                        PortalTopLeading(
                            leading: top.leading, workspace: workspace, connectionLive: connectionLive,
                            limit: min(212, layout.width - layout.lead - 2 * PortalChrome.control - 2 * PortalChrome.gap),
                            capsuleWidth: $capsuleWidth, onServers: onServers, onQueue: onQueue, onBack: onBack
                        )
                        .equatable()
                        Spacer(minLength: 0)
                        if top.leading != .queue {
                            PortalTopQueue(workspaceID: workspace.id, drops: drops, onOpen: onQueue, onFrame: onQueueFrame)
                                .equatable()
                                .glassEffectTransition(.materialize)
                        }
                        if let action = top.action {
                            PortalTopAction(action: action).equatable().glassEffectTransition(.materialize)
                        }
                    }
                    .padding(.leading, layout.lead)
                    if let search = top.search {
                        PortalTopSearch(search: search, text: search.text)
                            .frame(width: field.width)
                            .offset(x: field.minX, y: field.minY)
                    }
                }
            }
        }
        .frame(width: layout.width, alignment: .topLeading)
        .animation(PortalMotion.capsule.animation(reduceMotion), value: top.leading)
        .animation(PortalMotion.capsule.animation(reduceMotion), value: capsuleWidth)
        .animation(PortalMotion.control.animation(reduceMotion), value: top.action == nil)
        .animation(PortalMotion.title.animation(reduceMotion), value: top.search == nil)
        .animation(PortalMotion.title.animation(reduceMotion), value: top.title)
    }

    // MARK: Title

    /// Beside the back button a title starts right after it. Between two controls it is centred.
    private func heading(_ title: String) -> some View {
        let isBeside = top.leading == .back
        let side = max(layout.lead + leadingWidth, trailingWidth) + PortalChrome.gap
        let print = top.print.flatMap { $0.isShown ? $0 : nil }
        return HStack(spacing: 9) {
            if let print {
                PrintThumb(picture: print.picture)
                    .transition(.scale(scale: 0.6).combined(with: .opacity))
            }
            VStack(alignment: isBeside ? .leading : .center, spacing: 1) {
                Text(title)
                    .portalFont(.subheadline, weight: .semibold)
                    .foregroundStyle(PortalTheme.ink)
                    .truncationMode(.middle)
                if let subtitle = top.subtitle {
                    Text(subtitle)
                        .portalFont(.caption, weight: .regular)
                        .foregroundStyle(PortalTheme.ink2)
                        .truncationMode(.middle)
                }
            }
        }
        .lineLimit(1)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .padding(.leading, isBeside ? layout.lead + PortalChrome.control + 14 : side)
        .padding(.trailing, isBeside ? trailingWidth + PortalSpacing.sm : side)
        .frame(width: layout.width, height: PortalChrome.control, alignment: isBeside ? .leading : .center)
        .contentShape(Rectangle())
        .onTapGesture { print?.run() }
        .allowsHitTesting(print != nil)
        .animation(PortalMotion.title.animation(reduceMotion), value: print != nil)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(print == nil ? .isHeader : [.isHeader, .isButton])
        .accessibilityHint(print == nil ? "" : "Scrolls to the result")
        .id(title)
        .transition(PortalHandover(scale: 0.96))
    }
}

// MARK: - Its parts
// Each compares what it is given: a change of page then draws only the action and the words of the search field.

private struct PortalTopLeading: View, Equatable {
    @EnvironmentObject private var store: AppStore
    let leading: PortalTop.Leading
    let workspace: Workspace
    @ObservedObject var connectionLive: ConnectionLiveState
    let limit: CGFloat
    @Binding var capsuleWidth: CGFloat?
    let onServers: () -> Void
    let onQueue: () -> Void
    let onBack: () -> Void

    nonisolated static func == (a: Self, b: Self) -> Bool {
        a.leading == b.leading && a.workspace.matches(b.workspace) && a.limit == b.limit
    }

    var body: some View {
        Button {
            // End search before presenting, so UIKit does not bring its keyboard back between sheets.
            PortalKeyboardHelper.dismiss()
            PortalHaptics.selection()
            switch leading {
            case .server: onServers()
            case .queue: onQueue()
            case .back: onBack()
            }
        } label: {
            ZStack(alignment: .leading) {
                switch leading {
                case .server:
                    PortalServerCapsuleLabel(
                        workspace: workspace, status: connectionLive.status(for: store.connection(for: workspace)),
                        isBusy: store.workspaceQueueSnapshot(workspaceId: workspace.id).runningJob != nil,
                        limit: limit
                    )
                    .id(workspace.id)
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { capsuleWidth = $0 }
                    .transition(PortalHandover())
                case .queue:
                    PortalQueueGlyph(workspaceID: workspace.id, live: store.generationLive, store: store)
                        .transition(PortalHandover())
                case .back:
                    PortalIcon(.chevronLeft, size: .md)
                        .foregroundStyle(PortalTheme.ink)
                        .frame(width: PortalChrome.control, height: PortalChrome.control)
                        .transition(PortalHandover())
                }
            }
            .frame(width: leading == .server ? capsuleWidth : PortalChrome.control, height: PortalChrome.control, alignment: .leading)
            .contentShape(Capsule())
            .portalLiquidGlass(in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(leadingLabel)
        .accessibilityValue(leadingValue)
        .accessibilityHint(leading == .server ? "Shows your servers and Settings" : "")
        .accessibilityIdentifier(leadingIdentifier)
    }

    private var leadingLabel: String {
        switch leading {
        case .server: "Server \(workspace.name)"
        case .queue: "Queue"
        case .back: "Back"
        }
    }

    private var leadingIdentifier: String {
        switch leading {
        case .server: "header.serverCapsule"
        case .queue: "header.queue"
        case .back: "run.back"
        }
    }

    private var leadingValue: String {
        switch leading {
        case .server:
            let connection = store.connection(for: workspace)
            switch connectionLive.status(for: connection) {
            case .online: return "Online"
            case .checking: return "Connecting"
            case .offline:
                guard let failure = connection?.lastFailureReason, failure != .unknown else { return "Offline" }
                return "Offline, \(failure.shortTitle)"
            case .noServer: return ""
            }
        case .queue:
            return PortalQueueIndicator(
                store.workspaceQueueSnapshot(workspaceId: workspace.id),
                feedback: store.generationLive.queueFeedback[workspace.id]
            ).accessibilityValue
        case .back: return ""
        }
    }
}

private struct PortalTopQueue: View, Equatable {
    @EnvironmentObject private var store: AppStore
    let workspaceID: String
    let drops: RunDrops?
    let onOpen: () -> Void
    let onFrame: (CGRect) -> Void

    nonisolated static func == (a: Self, b: Self) -> Bool { a.workspaceID == b.workspaceID && a.drops === b.drops }

    var body: some View {
        Button {
            PortalHaptics.selection()
            PortalKeyboardHelper.dismiss()
            onOpen()
        } label: {
            PortalQueueGlyph(
                workspaceID: workspaceID, live: store.generationLive, store: store, inFlight: drops?.inFlight ?? 0
            )
            .contentShape(Circle())
            .portalLiquidGlass(in: Circle())
        }
        .buttonStyle(.plain)
        .scaleEffect(drops?.pop.value ?? 1)
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { onFrame($0) }
        .accessibilityIdentifier("header.queue")
    }
}

/// The action of the page in view. All pages share one control, so its glass stays while the glyph turns.
private struct PortalTopAction: View, Equatable {
    let action: PortalTop.Action
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    nonisolated static func == (a: Self, b: Self) -> Bool { a.action == b.action }

    var body: some View {
        // A menu and a button would be two controls, and the glass would dissolve between them.
        let control = if let menu = action.menu {
            Menu { menu } label: { face }
        } else {
            Menu { AnyView(EmptyView()) } label: { face } primaryAction: { run() }
        }
        control
            .menuOrder(.fixed)
            .menuIndicator(.hidden)
            .buttonStyle(.plain)
            .disabled(!action.isEnabled)
            .accessibilityLabel(action.label)
            .accessibilityIdentifier(action.identifier)
    }

    private func run() {
        PortalHaptics.selection()
        PortalKeyboardHelper.dismiss()
        action.run()
    }

    private var face: some View {
        ZStack {
            // The glyph that leaves keeps its own strength.
            PortalIcon(action.glyph, size: .md)
                .foregroundStyle(PortalTheme.ink.opacity(action.isEnabled ? 1 : 0.35))
                .id(action.glyph)
                .transition(PortalTurn(isStill: reduceMotion))
        }
        .animation(reduceMotion ? PortalMotion.pageFadeIn.animation : PortalMotion.control.animation, value: action.glyph)
        .frame(width: PortalChrome.control, height: PortalChrome.control)
        .contentShape(Circle())
        .portalLiquidGlass(in: Circle())
    }
}

private struct PrintThumb: View {
    let picture: PortalPicture

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: PortalRadius.small, style: .continuous)
        PortalLocalImage(
            fileURL: picture.url, maxPixelSize: PortalImageCache.Preset.microThumbnail,
            coverSeed: picture.seed, coverKind: picture.kind
        )
        .frame(width: 29, height: 36)
        .clipShape(shape)
        .overlay { shape.strokeBorder(PortalTheme.mediaLine, lineWidth: 0.5) }
        .accessibilityHidden(true)
    }
}

/// One glyph turns into the next as pages change hands. It fades with them.
private struct PortalTurn: Transition {
    let isStill: Bool

    func body(content: Content, phase: TransitionPhase) -> some View {
        let isAway = !phase.isIdentity && !isStill
        PortalPageFade().apply(content: content, phase: phase)
            .scaleEffect(isAway ? 0.5 : 1)
            .rotationEffect(.degrees(isAway ? phase == .willAppear ? -40 : 40 : 0))
    }
}

// MARK: - Server capsule

/// The name of the server and its pulse. A word appears only when something is wrong.
private struct PortalServerCapsuleLabel: View {
    let workspace: Workspace
    let status: PortalConnectionState
    let isBusy: Bool
    let limit: CGFloat
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 9) {
            PortalServerPulse(activity: status.activity(isBusy: isBusy))
            // Pulse, gaps, chevron and side padding take 68 points.
            PortalNaturalWidth(limit: max(44, limit - 68)) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(verbatim: workspace.name)
                        .portalFont(.subheadline, weight: .semibold)
                        .foregroundStyle(PortalTheme.ink)
                        .truncationMode(.middle)
                    if let detail = status.toolbarDetail {
                        Text(detail)
                            .portalFont(.caption)
                            .foregroundStyle(PortalTheme.ink2)
                            .transition(.opacity)
                    }
                }
                .lineLimit(1)
                .dynamicTypeSize(...(status.toolbarDetail != nil ? DynamicTypeSize.xLarge : .xxxLarge))
            }
            PortalIcon(.chevronDown, size: .xs, color: PortalTheme.ink3)
        }
        .padding(.horizontal, 14)
        .frame(height: PortalChrome.control)
        .fixedSize()
        .animation(PortalMotion.title.animation(reduceMotion), value: status.toolbarDetail)
    }
}

/// Takes the width its content wants, up to a limit. Text then truncates instead of stretching glass.
struct PortalNaturalWidth: Layout {
    let limit: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let content = subviews.first else { return .zero }
        let width = min(content.sizeThatFits(.unspecified).width, limit)
        return CGSize(width: width, height: content.sizeThatFits(ProposedViewSize(width: width, height: nil)).height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
    }
}

// MARK: - Search

/// The words in an empty field. They change over with the pages below.
private struct PortalSearchPrompt: View {
    let prompt: String

    var body: some View {
        ZStack(alignment: .leading) {
            Text(prompt).id(prompt).transition(PortalPageFade())
        }
        .animation(PortalMotion.pageFadeIn.animation, value: prompt)
        .portalFont(.body)
        .foregroundStyle(PortalTheme.ink2)
        .lineLimit(1)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

private struct PortalTopSearch: View {
    let search: PortalTop.Search
    /// On its own, so that the field follows the words: a binding inside `search` would not draw it again.
    @Binding var text: String
    @FocusState private var focused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: PortalSpacing.xs) {
            PortalIcon(.search, size: .md)
                .foregroundStyle(focused ? PortalTheme.ink : PortalTheme.ink2)
            // The field is named for VoiceOver. Its words are drawn apart, so they can change over with the page.
            TextField(search.prompt, text: $text, prompt: Text(verbatim: ""))
                .textFieldStyle(.plain)
                .portalFont(.body)
                .foregroundStyle(PortalTheme.ink)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .onSubmit { focused = false }
                .focused($focused)
                .tint(PortalTheme.signal)
                .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                .accessibilityHint(search.hint ?? "")
                .accessibilityIdentifier("search.field")
                .background(alignment: .leading) {
                    PortalSearchPrompt(prompt: search.prompt).opacity(text.isEmpty ? 1 : 0)
                        .transaction(value: text.isEmpty) { $0.animation = nil }
                }
            if !text.isEmpty {
                Button {
                    text = ""
                    focused = true
                } label: {
                    PortalIcon(.close, size: .sm)
                        .foregroundStyle(PortalTheme.ink2)
                        .frame(width: PortalChrome.control, height: PortalChrome.control)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.trailing, -14)
                .accessibilityLabel("Clear search")
                .accessibilityIdentifier("search.clear")
                .transition(PortalHandover(scale: 0.5))
            }
        }
        .padding(.horizontal, 14)
        .frame(height: PortalChrome.control)
        .contentShape(Capsule())
        .onTapGesture { focused = true }
        .portalLiquidGlass(in: Capsule(), interactive: false)
        .glassEffectTransition(.materialize)
        .animation(PortalMotion.tap.animation(reduceMotion), value: text.isEmpty)
        .onDisappear { focused = false }
    }
}
