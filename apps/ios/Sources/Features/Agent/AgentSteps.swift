import SwiftUI

// MARK: - What the agent did
// Quiet lines between the words. What came back unfolds below its line.

/// One line with a mark. With content it opens.
struct AgentStep<Content: View>: View {
    let title: String
    var glyph = PortalGlyph.check
    /// How many things came back.
    var count: String?
    var isProblem = false
    @State var isOpen = false
    @ViewBuilder let content: () -> Content
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var hasContent: Bool { Content.self != EmptyView.self }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(PortalMotion.unfold.animation(reduceMotion)) { isOpen.toggle() }
            } label: { line }
                .buttonStyle(PortalPressStyle(scale: 1, dim: 0.6))
                .allowsHitTesting(hasContent)
                .accessibilityAddTraits(hasContent ? [] : .isStaticText)
                .accessibilityRemoveTraits(hasContent ? [] : .isButton)
                .accessibilityValue(hasContent ? (isOpen ? "Expanded" : "Collapsed") : "")
            if isOpen, hasContent {
                content()
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.bottom, PortalSpacing.sm)
                    .transition(PortalFieldReveal())
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var line: some View {
        HStack(spacing: 9) {
            PortalIcon(glyph, size: .sm, color: isProblem ? PortalTheme.errorText : PortalTheme.ink2)
            Text(verbatim: title)
                .portalFont(.detail, weight: .medium)
                .lineSpacing(2)
                .lineLimit(isOpen || isProblem ? nil : 2)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            if let count {
                Text(verbatim: count).portalFont(.detail).monospacedDigit().foregroundStyle(PortalTheme.ink3)
            }
            if hasContent {
                PortalIcon(.chevronRight, size: .xs, color: PortalTheme.ink3)
                    .rotationEffect(.degrees(isOpen ? 90 : 0))
            }
        }
        .foregroundStyle(isProblem ? PortalTheme.errorText : PortalTheme.ink2)
        .frame(minHeight: PortalChrome.control)
        .contentShape(Rectangle())
    }
}

extension AgentStep where Content == EmptyView {
    init(title: String, glyph: PortalGlyph = .check, isProblem: Bool = false) {
        self.init(title: title, glyph: glyph, count: nil, isProblem: isProblem) { EmptyView() }
    }
}

/// The agent at work: its sign sways, the words breathe.
struct AgentBusyLine: View {
    let title: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: reduceMotion)) { context in
            let time = reduceMotion ? 0 : context.date.timeIntervalSinceReferenceDate
            HStack(spacing: 9) {
                PortalIcon(.agent, size: .sm, color: PortalTheme.signal)
                    .rotationEffect(.degrees(sin(time * 3.2) * 16))
                    .scaleEffect(1 + 0.08 * sin(time * 6.4))
                Text(verbatim: title)
                    .portalFont(.detail, weight: .medium)
                    .foregroundStyle(PortalTheme.ink)
                    .opacity(reduceMotion ? 1 : 0.72 + 0.28 * sin(time * 5))
            }
        }
        .frame(minHeight: PortalChrome.control)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
        .accessibilityValue("In progress")
    }
}

// MARK: - A tool

struct AgentToolStep: View {
    @EnvironmentObject private var store: AppStore
    let request: AgentToolRequest
    let conversationId: String
    let messageId: String
    /// Nobody will put the answer into words.
    let showsResult: Bool

    var body: some View {
        Group {
            switch request.resolution {
            case .pending where store.resolvingAgentTools.contains(messageId):
                AgentBusyLine(title: request.plainTitle)
            case .pending:
                AgentQuestion(request: request) { allow in
                    store.resolveToolRequest(conversationId: conversationId, messageId: messageId, allow: allow)
                }
            case .applied:
                let output = AgentToolOutput(request: request), failed = request.failed == true
                AgentStep(
                    title: output.title, glyph: failed ? .alert : .check, count: failed ? nil : output.countLabel, isProblem: failed,
                    isOpen: showsResult || failed
                ) {
                    AgentResults(output: output, connectionId: request.connectionId)
                }
            case .declined:
                AgentStep(title: request.plainTitle + " · Skipped", glyph: .close)
            case .undone:
                AgentStep(title: request.plainTitle + " · Stopped", glyph: .stop)
            }
        }
        .accessibilityIdentifier("agent.tool.\(request.kind.rawValue)")
    }
}

/// Several steps in a row are one line, until somebody wants to know.
struct AgentStepGroup: View {
    let messages: [AgentMessage]
    let conversationId: String

    var body: some View {
        AgentStep(title: "\(messages.count) steps", count: nil) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(messages) { message in
                    if let request = message.toolRequest {
                        AgentToolStep(request: request, conversationId: conversationId, messageId: message.id, showsResult: false)
                    }
                }
            }
        }
        .accessibilityIdentifier("agent.steps")
    }
}

/// Only what cannot be taken back is asked for.
private struct AgentQuestion: View {
    @EnvironmentObject private var store: AppStore
    let request: AgentToolRequest
    let answer: (Bool) -> Void

    var body: some View {
        let asks = request.needsConfirmation == true
        // A first login is no deletion, and a command says itself what it does.
        let connects = asks && request.toolName == "ssh_setup"
        let verb = connects ? "Connect" : asks && request.toolName != "ssh_exec" ? (request.toolName == "custom_nodes" ? "Remove" : "Delete") : "Run"
        let server = store.connections.first { $0.id == request.connectionId }
        let isGone = request.connectionId != nil
            && (server == nil || (request.connectionRevision != nil && request.connectionRevision != server?.revision))
        VStack(alignment: .leading, spacing: PortalSpacing.xxs) {
            Text(verbatim: request.title).portalFont(.callout, weight: .semibold).foregroundStyle(PortalTheme.ink)
            Text(verbatim: isGone ? "The original server is unavailable." : request.detail)
                .portalFont(.detail)
                .lineSpacing(3)
                .foregroundStyle(isGone ? PortalTheme.errorText : PortalTheme.ink2)
                .textSelection(.enabled)
            HStack(spacing: PortalSpacing.xs) {
                PortalButton(title: asks ? "Cancel" : "Skip", variant: .secondary, size: .medium, fullWidth: true) { answer(false) }
                PortalButton(
                    title: verb, role: asks && !connects ? .destructive : nil, size: .medium, isDisabled: isGone, fullWidth: true
                ) {
                    PortalHaptics.selection()
                    answer(true)
                }
            }
            .padding(.top, PortalSpacing.sm)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(PortalSpacing.plate)
        .portalPlate()
    }
}
