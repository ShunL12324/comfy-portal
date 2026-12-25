import SwiftUI

/// The scroll view belongs to a single conversation. Native size-change anchoring
/// follows streaming text and keyboard movement without a scroll request per token.
struct AgentTranscript: View {
    static let readingWidth: CGFloat = 620

    @EnvironmentObject private var store: AppStore
    @Environment(\.portalCompactAgentInput) private var compactInput
    @Environment(\.portalLayout) private var layout
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let workspace: Workspace
    let conversation: AgentConversation
    let isActive: Bool
    let onSetup: () -> Void

    private enum TailVisibility: Equatable {
        case visible, clipped, offscreen
    }

    @State private var position = ScrollPosition(idType: String.self)
    @State private var followsLatest = true
    @State private var readingEarlier = false
    @State private var userScrolling = false
    /// What was said before does not come up again.
    @State private var opened = Date()
    /// What the bars and the keyboard leave of the page.
    @State private var room: CGFloat = 0

    var body: some View {
        if compactInput && conversation.messages.isEmpty {
            // The single row scrolls horizontally. A vertical scroll view would
            // retain the taller welcome panel's offset as the keyboard comes up.
            welcome
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .contentShape(Rectangle())
                .onTapGesture { PortalKeyboardHelper.dismiss() }
        } else {
            // Keep message lookups independent of streaming and keyboard changes.
            ScrollViewReader { proxy in
                transcript(proxy)
            }
        }
    }

    private var welcome: some View {
        AgentEmptyStateGateView(agentLive: store.agentLive, conversationId: conversation.id) {
            AgentWelcome(workspace: workspace, conversation: conversation, onSetup: onSetup)
                .padding(.horizontal, layout.horizontalPadding)
        }
    }

    private func transcript(_ proxy: ScrollViewProxy) -> some View {
        let messages = conversation.messages
        return ScrollView {
            if messages.isEmpty {
                welcome.frame(minHeight: room)
            } else {
                let items = AgentTranscriptItem.list(messages, working: store.resolvingAgentTools)
                let earlier = Self.earlier(items, opened: opened)
                // Lazy rows alone leave the page empty when a long conversation opens at its end. The last ones
                // are always there, and so is everything said since.
                VStack(alignment: .leading, spacing: 0) {
                    if earlier > 0 {
                        LazyVStack(alignment: .leading, spacing: 0) { rows(items.prefix(earlier)) }
                    }
                    rows(items.dropFirst(earlier))
                    AgentStreamingTailView(
                        agentLive: store.agentLive,
                        conversationId: conversation.id,
                        words: AgentTranscriptItem.space(above: .words, after: messages),
                        step: AgentTranscriptItem.space(above: .step, after: messages)
                    )
                    .padding(.horizontal, layout.horizontalPadding)
                }
                .frame(maxWidth: Self.readingWidth + layout.horizontalPadding * 2, alignment: .leading)
                .frame(maxWidth: .infinity)
                .padding(.vertical, PortalSpacing.sm)
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { room = $0 }
        .defaultScrollAnchor(.top, for: .alignment)
        .defaultScrollAnchor(messages.isEmpty ? .top : .bottom, for: .initialOffset)
        .defaultScrollAnchor(followsLatest && !messages.isEmpty ? .bottom : nil, for: .sizeChanges)
        .scrollPosition($position)
        .scrollDismissesKeyboard(.interactively)
        .onTapGesture {
            PortalKeyboardHelper.dismiss()
        }
        .onScrollPhaseChange { _, phase, context in
            if phase == .interacting {
                userScrolling = true
                followsLatest = false
            } else if phase == .idle, userScrolling {
                userScrolling = false
                followsLatest = Self.distanceToEnd(context.geometry) <= 36
            }
        }
        .onScrollGeometryChange(for: TailVisibility.self) { geometry in
            let gap = Self.distanceToEnd(geometry)
            return gap > 60 ? .offscreen : (gap > 2 ? .clipped : .visible)
        } action: { _, tail in
            readingEarlier = tail == .offscreen
            guard !userScrolling else { return }
            if tail == .visible {
                followsLatest = true
            } else if followsLatest && !messages.isEmpty {
                // A first, short conversation can grow past the viewport while
                // its initial top alignment is still in force.
                position.scrollTo(edge: .bottom)
            }
        }
        .onChange(of: messages.last(where: \.isUser)?.id) { _, userID in
            if userID != nil { goToLatest() }
        }
        .onChange(of: messages.last?.id) { _, _ in
            if followsLatest && !userScrolling && messages.last?.isUser == false {
                position.scrollTo(edge: .bottom)
            }
        }
        .overlay(alignment: .bottom) {
            let showLatest = !messages.isEmpty && readingEarlier && !followsLatest
            ZStack {
                if showLatest {
                    jumpButton
                        .transition(reduceMotion ? .opacity : .scale.combined(with: .opacity))
                }
            }
            .animation(reduceMotion ? nil : .snappy, value: showLatest)
            .padding(.bottom, PortalSpacing.xs)
        }
        .accessibilityIdentifier("agent.conversation")
    }

    private func rows(_ items: ArraySlice<AgentTranscriptItem>) -> some View {
        ForEach(items) { item in
            row(item)
                .padding(.horizontal, layout.horizontalPadding)
                .padding(.top, item.space)
        }
    }

    /// How many rows are far enough up to be made when they come into view.
    static func earlier(_ items: [AgentTranscriptItem], opened: Date) -> Int {
        max(0, items.prefix { ($0.messages.first?.createdAt ?? .distantPast) <= opened }.count - 12)
    }

    private var jumpButton: some View {
        Button {
            PortalHaptics.selection()
            goToLatest()
        } label: {
            PortalIcon(.chevronDown, size: .md, color: PortalTheme.ink)
                .frame(width: PortalTheme.minTouchTarget, height: PortalTheme.minTouchTarget)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .portalLiquidGlass(in: Circle(), interactive: true)
        .accessibilityLabel("Scroll to latest message")
        .accessibilityIdentifier("agent.latest")
    }

    static func distanceToEnd(_ geometry: ScrollGeometry) -> CGFloat {
        // At rest the top line is at -contentInsets.top. The container already
        // excludes both bars, including any part taken by the keyboard.
        let firstVisible = geometry.contentOffset.y + geometry.contentInsets.top
        return geometry.contentSize.height - firstVisible - geometry.containerSize.height
    }

    private func goToLatest() {
        followsLatest = true
        withAnimation(reduceMotion ? nil : .snappy) {
            position.scrollTo(edge: .bottom)
        }
    }

    // MARK: Rows

    @ViewBuilder
    private func row(_ item: AgentTranscriptItem) -> some View {
        if item.messages.count > 1 {
            AgentStepGroup(messages: item.messages, conversationId: conversation.id)
        } else if let message = item.messages.first {
            let isFresh = message.createdAt > opened
            messageRow(message, isFresh: isFresh)
                // Words were read while they came in. Everything else arrives.
                .modifier(AgentRise(isOn: isFresh && (message.isUser || message.text.isEmpty), distance: message.isUser ? 40 : 18))
        }
    }

    @ViewBuilder
    private func messageRow(_ message: AgentMessage, isFresh: Bool) -> some View {
        VStack(alignment: message.isUser ? .trailing : .leading, spacing: 14) {
            if !message.attachments.isEmpty { AgentAttachmentStrip(message: message) }
            if let title = message.logTitle, let detail = message.logDetail, message.editProposal == nil, !message.isError {
                AgentStep(title: title) {
                    Text(verbatim: detail)
                        .portalFont(.detail)
                        .lineSpacing(3)
                        .foregroundStyle(PortalTheme.ink2)
                        .textSelection(.enabled)
                        .padding(.leading, PortalIconSize.sm.rawValue + 9)
                }
            }
            if message.stopped == true || message.isError {
                AgentReplyInterruption(
                    message: message, conversationId: conversation.id,
                    isLatest: conversation.messages.last?.id == message.id, onSetup: onSetup
                )
            } else if !message.text.isEmpty {
                if message.isUser {
                    AgentUserMessage(text: message.text)
                } else {
                    AgentReply(markdown: message.text).equatable().agentCopyMenu(message.text)
                }
            }
            if let tool = message.toolRequest, shows(tool, of: message) {
                AgentToolStep(
                    request: tool, conversationId: conversation.id, messageId: message.id,
                    showsResult: message.toolExchange == nil && conversation.messages.last?.id == message.id
                )
            }
            if let changes = message.editProposal {
                AgentChangeCard(proposal: changes, conversationId: conversation.id, messageId: message.id, isFresh: isFresh)
            }
            if let run = message.runProposal {
                AgentRunView(proposal: run, workspace: workspace, isActive: isActive)
            }
        }
        .frame(maxWidth: .infinity, alignment: message.isUser ? .trailing : .leading)
    }

    /// A card or a picture speaks for the step it came from.
    private func shows(_ tool: AgentToolRequest, of message: AgentMessage) -> Bool {
        tool.failed == true || tool.resolution == .pending || (message.editProposal == nil && message.runProposal == nil)
    }
}

/// A row of the conversation comes up once, when it is new.
private struct AgentRise: ViewModifier {
    let isOn: Bool
    let distance: CGFloat
    @State private var hasRisen = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        let isUp = hasRisen || !isOn
        content
            .opacity(isUp ? 1 : 0)
            .offset(y: isUp || reduceMotion ? 0 : distance)
            .scaleEffect(isUp || reduceMotion ? 1 : 0.97)
            .onAppear {
                guard !isUp else { return }
                withAnimation(PortalMotion.batch.animation(reduceMotion)) { hasRisen = true }
            }
    }
}

private struct AgentEmptyStateGateView<Content: View>: View {
    @ObservedObject var agentLive: AgentLiveState
    let conversationId: String
    @ViewBuilder let content: () -> Content

    var body: some View {
        if !agentLive.busyConversationIDs.contains(conversationId) {
            content()
        }
    }
}

/// The answer as it comes in, or a sign that the agent is at work.
private struct AgentStreamingTailView: View {
    @ObservedObject var agentLive: AgentLiveState
    let conversationId: String
    /// Above words, and above the busy line, which brings its own air.
    let words: CGFloat
    let step: CGFloat

    var body: some View {
        if agentLive.busyConversationIDs.contains(conversationId) {
            let text = agentLive.streamingTextByConversation[conversationId]
            if let text, !text.isEmpty {
                AgentReply(markdown: text, streaming: true).equatable().padding(.top, words)
            } else {
                AgentBusyLine(title: text == nil ? "Summarizing the conversation" : "Thinking")
                    .padding(.top, step)
            }
        }
    }
}
