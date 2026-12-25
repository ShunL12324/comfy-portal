import SwiftUI

extension EnvironmentValues {
    @Entry var portalCompactAgentInput = false
}

/// Nothing said yet: the work in question, and a few ways to start.
struct AgentWelcome: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.portalCompactAgentInput) private var compactInput
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let workspace: Workspace
    let conversation: AgentConversation
    let onSetup: () -> Void

    @State private var arrived = false

    var body: some View {
        if compactInput {
            compactActions
        } else {
            welcome.onAppear { arrived = true }
        }
    }

    private func start(_ action: AgentStarter) {
        PortalHaptics.selection()
        PortalKeyboardHelper.dismiss()
        switch action {
        case .setup:
            onSetup()
        case .importWorkflow:
            break
        case .check where !store.aiProvider.isConfigured:
            store.runAgentToolDirectly(conversationId: conversation.id, name: "server_status")
        case .models where !store.aiProvider.isConfigured:
            store.runAgentToolDirectly(conversationId: conversation.id, name: "server_models")
        case .run where !store.aiProvider.isConfigured:
            store.runAgentToolDirectly(conversationId: conversation.id, name: "workflow_run")
        default:
            store.sendAgentMessage(conversationId: conversation.id, overrideText: action.rawValue)
        }
    }

    /// Importing opens the same menu as the page action on Workflows.
    @ViewBuilder
    private func starter(_ action: AgentStarter, @ViewBuilder label: () -> some View) -> some View {
        if action == .importWorkflow {
            Menu { WorkflowAddMenu() } label: { label() }
                .menuOrder(.fixed)
                .buttonStyle(PortalPressStyle())
        } else {
            Button { start(action) } label: { label() }
                .buttonStyle(PortalPressStyle())
        }
    }

    // When typing in landscape the keyboard can leave only one row for starters.
    private var compactActions: some View {
        ScrollView(.horizontal) {
            HStack(spacing: PortalSpacing.xs) {
                ForEach(store.emptyChatActions(for: conversation), id: \.self) { action in
                    starter(action) {
                        PortalLabel(action.rawValue, glyph: action.glyph, size: .sm)
                            .portalFont(.subheadline, weight: .medium)
                            .foregroundStyle(PortalTheme.ink)
                            .padding(.horizontal, PortalSpacing.md)
                            .frame(minHeight: PortalChrome.control)
                            .background(PortalTheme.fill, in: Capsule())
                            .contentShape(Capsule())
                    }
                }
            }
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .defaultScrollAnchor(.center, for: .alignment)
        .accessibilityIdentifier("agent.hero")
    }

    private var welcome: some View {
        let actions = store.emptyChatActions(for: conversation)
        let wide = verticalSize == .compact && !typeSize.isAccessibilitySize
        let layout = wide
            ? AnyLayout(HStackLayout(spacing: PortalSpacing.xxl))
            : AnyLayout(VStackLayout(spacing: PortalSpacing.lg))
        return layout {
            print
                .modifier(Arrival(arrived: arrived, delay: 0, distance: 26, reduceMotion: reduceMotion))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            VStack(spacing: 0) {
                ForEach(Array(actions.enumerated()), id: \.element) { index, action in
                    starter(action) { row(action, isFirst: index == 0) }
                        .accessibilityLabel(action.rawValue)
                        .modifier(Arrival(
                            arrived: arrived, delay: 0.08 + Double(index) * 0.05, distance: 18, reduceMotion: reduceMotion
                        ))
                }
            }
            .frame(maxWidth: wide ? 300 : 420)
        }
        .padding(.vertical, PortalSpacing.xs)
        .accessibilityIdentifier("agent.hero")
    }

    @ViewBuilder
    private var print: some View {
        if let workflow = store.automaticWorkflow(for: conversation) {
            let shape = RoundedRectangle(cornerRadius: PortalRadius.large, style: .continuous)
            Color.clear
                .aspectRatio(0.8, contentMode: .fit)
                .overlay {
                    PortalLocalImage(
                        fileURL: store.latestCoverURL(for: workflow),
                        focalY: PortalWorkflowTransitionSpec.homeCardFocalY,
                        coverSeed: workflow.id, coverKind: .infer(workflow)
                    )
                }
                .clipShape(shape)
                .overlay { shape.strokeBorder(PortalTheme.line, lineWidth: 0.5) }
                .shadow(color: PortalTheme.shadow, radius: 24, y: 14)
                .frame(minHeight: 88, maxHeight: 212)
                .accessibilityHidden(true)
        } else {
            VStack(spacing: PortalSpacing.lg) {
                PortalIcon(.agent, size: .hero, color: PortalTheme.ink3).accessibilityHidden(true)
                Text("What can Agent do?")
                    .portalFont(.title2)
                    .foregroundStyle(PortalTheme.ink)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
            }
        }
    }

    private func row(_ action: AgentStarter, isFirst: Bool) -> some View {
        HStack(spacing: 13) {
            PortalIcon(action.glyph, size: .md, color: PortalTheme.ink2)
            Text(action.rawValue)
                .portalFont(.callout, weight: .medium)
                .foregroundStyle(PortalTheme.ink)
                .fixedSize(horizontal: false, vertical: true)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            PortalIcon(action == .setup ? .chevronRight : .arrowUpRight, size: .sm, color: PortalTheme.ink3)
        }
        .padding(.vertical, PortalSpacing.xs)
        .frame(minHeight: 54)
        .overlay(alignment: .top) {
            if !isFirst {
                Rectangle().fill(PortalTheme.line).frame(height: 0.5)
                    .padding(.leading, PortalIconSize.md.rawValue + 13)
            }
        }
        .contentShape(Rectangle())
    }

    /// Print and rows come up one after the other. The page learns its height in the same moment: that is no part of
    /// it, or the print would grow and the rows would travel through each other.
    private struct Arrival: ViewModifier {
        let arrived: Bool
        let delay: Double
        let distance: CGFloat
        let reduceMotion: Bool

        func body(content: Content) -> some View {
            content
                .animation(nil, value: arrived)
                .opacity(arrived ? 1 : 0)
                .scaleEffect(arrived || reduceMotion ? 1 : 0.97)
                .offset(y: arrived || reduceMotion ? 0 : distance)
                .animation(PortalMotion.batch.animation(reduceMotion)?.delay(delay), value: arrived)
                .geometryGroup()
        }
    }
}

private extension AgentStarter {
    var glyph: PortalGlyph {
        switch self {
        case .setup: .provider
        case .tune: .sliders
        case .models: .model
        case .run: .generate
        case .importWorkflow: .workflowAdd
        case .check: .server
        }
    }
}
