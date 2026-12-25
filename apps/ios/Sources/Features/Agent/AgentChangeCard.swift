import SwiftUI

// MARK: - What the agent changed
// Changes are made at once. The card says which, and takes them back or brings them in again.

struct AgentChangeCard: View {
    @EnvironmentObject private var store: AppStore
    let proposal: AgentEditProposal
    let conversationId: String
    let messageId: String
    /// Just made: the values turn over in front of you.
    let isFresh: Bool
    @State private var hasTurned = false
    @State private var showsAll = false

    private static let most = 8

    private var workflow: WorkflowDocument? {
        store.workflows.first { $0.workspaceId == proposal.workspaceId && $0.id == proposal.workflowId }
    }

    var body: some View {
        let workflow = workflow
        let connection = store.workspaces.first { $0.id == proposal.workspaceId }?.connectionId
        let lines = AgentChangeLine.all(
            proposal, workflow: workflow, schemas: connection.flatMap { store.objectInfoByConnection[$0] } ?? [:]
        )
        let isIn = proposal.resolution == .applied
        VStack(alignment: .leading, spacing: 0) {
            header(workflow)
            ForEach(Array(lines.prefix(showsAll ? lines.count : Self.most).enumerated()), id: \.element.id) { index, line in
                AgentChangeRow(line: line, showsNew: isIn && (hasTurned || !isFresh), order: index)
                    .opacity(isIn ? 1 : 0.42)
            }
            if lines.count > Self.most, !showsAll {
                more("Show \(lines.count - Self.most) More") { showsAll = true }
            }
            if let issue = proposal.issue {
                Text(SecretRedactor.sanitizeErrorMessage(issue, fallback: "The workflow has changed since then."))
                    .portalFont(.detail)
                    .lineSpacing(2)
                    .foregroundStyle(PortalTheme.errorText)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, PortalSpacing.plate)
                    .padding(.bottom, PortalSpacing.md)
            }
        }
        .padding(.bottom, PortalSpacing.xxs)
        .frame(maxWidth: .infinity, alignment: .leading)
        .portalPlate()
        .task {
            guard isFresh, !hasTurned else { return }
            try? await Task.sleep(for: .milliseconds(260))
            hasTurned = true
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("agent.edits")
    }

    private func header(_ workflow: WorkflowDocument?) -> some View {
        HStack(spacing: PortalSpacing.xs) {
            Button {
                if let workflow { store.openWorkflow(workflow.id) }
            } label: {
                HStack(spacing: PortalSpacing.xxs) {
                    Text(verbatim: workflow?.title ?? "Workflow unavailable")
                        .portalFont(.callout, weight: .semibold)
                        .foregroundStyle(workflow == nil ? PortalTheme.ink2 : PortalTheme.ink)
                        .lineLimit(1)
                    if workflow != nil { PortalIcon(.chevronRight, size: .xs, color: PortalTheme.ink3) }
                }
                .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(PortalPressStyle(scale: 1, dim: 0.6))
            .disabled(workflow == nil)
            .accessibilityHint("Opens the workflow")
            switch proposal.resolution {
            case .applied, .undone:
                if workflow != nil {
                    let isIn = proposal.resolution == .applied
                    PortalButton(title: isIn ? "Undo" : "Redo", variant: .secondary, size: .small, fullWidth: false) {
                        PortalHaptics.selection()
                        store.setAgentChanges(conversationId: conversationId, messageId: messageId, applied: !isIn)
                    }
                    .accessibilityIdentifier("agent.edits.undo")
                }
            case .pending, .declined:
                Text("Not applied").portalFont(.detail).foregroundStyle(PortalTheme.ink2)
            }
        }
        .padding(.leading, PortalSpacing.plate)
        .padding(.trailing, PortalSpacing.sm)
    }

    private func more(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button { withAnimation(PortalMotion.unfold.animation) { action() } } label: {
            Text(title)
                .portalFont(.subheadline, weight: .medium)
                .foregroundStyle(PortalTheme.ink2)
                .frame(maxWidth: .infinity, minHeight: PortalChrome.control, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle(scale: 1, dim: 0.6))
        .padding(.horizontal, PortalSpacing.plate)
    }
}

// MARK: - One line

private struct AgentChangeRow: View {
    let line: AgentChangeLine
    let showsNew: Bool
    let order: Int
    @State private var isOpen = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Group {
            switch line.change {
            case .value(let old, let new): value(old, new)
            case .text(let words): text(words)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) { Rectangle().fill(PortalTheme.line).frame(height: 0.5) }
        .padding(.horizontal, PortalSpacing.plate)
    }

    private func value(_ old: String, _ new: String) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 0) {
                name.fixedSize()
                Spacer(minLength: PortalSpacing.sm)
                before(old).fixedSize()
                PortalIcon(.arrowRight, size: .sm, color: PortalTheme.ink3).frame(width: 34)
                after(old, new).fixedSize().frame(minWidth: 46, alignment: .trailing)
            }
            .frame(minHeight: 42)
            VStack(alignment: .leading, spacing: 3) {
                name
                before(old).lineLimit(2).truncationMode(.middle)
                HStack(alignment: .firstTextBaseline, spacing: PortalSpacing.xs) {
                    PortalIcon(.arrowRight, size: .sm, color: PortalTheme.ink3)
                    after(old, new).lineLimit(3).truncationMode(.middle)
                }
            }
            .padding(.vertical, PortalSpacing.sm)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(line.label)
        .accessibilityValue("From \(old) to \(new)")
    }

    private var name: some View {
        Text(verbatim: line.label).portalFont(.subheadline).foregroundStyle(PortalTheme.ink2)
    }

    private func before(_ value: String) -> some View {
        Text(verbatim: value).portalFont(.subheadline).monospacedDigit().foregroundStyle(PortalTheme.ink2)
    }

    private func after(_ old: String, _ new: String) -> some View {
        Text(verbatim: showsNew ? new : old)
            .portalFont(.callout, weight: .semibold)
            .monospacedDigit()
            .foregroundStyle(PortalTheme.ink)
            .contentTransition(reduceMotion ? .opacity : .numericText())
            .animation(PortalMotion.unfold.animation(reduceMotion)?.delay(Double(order) * 0.07), value: showsNew)
    }

    @ViewBuilder
    private func text(_ words: AgentWordChange) -> some View {
        let short = words.excerpt, isCut = short != words.pieces
        VStack(alignment: .leading, spacing: 3) {
            name
            Text(Self.marked(isOpen ? words.pieces : short))
                .portalFont(.subheadline)
                .lineSpacing(3)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, PortalSpacing.sm)
        .contentShape(Rectangle())
        .onTapGesture {
            guard isCut else { return }
            withAnimation(PortalMotion.unfold.animation(reduceMotion)) { isOpen.toggle() }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(line.label)
        .accessibilityValue(words.pieces.filter { $0.kind != .removed }.map(\.text).joined())
        .accessibilityAddTraits(isCut ? .isButton : [])
        .accessibilityHint(isCut ? (isOpen ? "Shows only the change" : "Shows the whole text") : "")
    }

    /// New words are ink, the ones that went are struck, the rest steps back.
    private static func marked(_ pieces: [AgentWordChange.Piece]) -> AttributedString {
        pieces.reduce(into: AttributedString()) { text, piece in
            var part = AttributedString(piece.text)
            switch piece.kind {
            case .same: part.foregroundColor = PortalTheme.ink2
            case .added: part.foregroundColor = PortalTheme.ink
            case .removed:
                part.foregroundColor = PortalTheme.ink3
                part.strikethroughStyle = .single
            }
            text += part
        }
    }
}
