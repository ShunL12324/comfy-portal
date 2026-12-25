import SwiftUI

/// What lies above the dock: messages that wait for their turn, and files the composer has no room for.
struct AgentWaiting: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.verticalSizeClass) private var verticalSize
    let conversation: AgentConversation
    var isEditing = false
    @State private var height: CGFloat = 0

    /// Whether there is anything to show above the dock.
    static func shows(_ conversation: AgentConversation, holdsFiles: Bool) -> Bool {
        !conversation.followUps.isEmpty || (!conversation.pendingAttachments.isEmpty && !holdsFiles)
    }

    /// The files lie in the composer.
    private var holdsFiles: Bool { AgentComposer.holdsFiles(typeSize, verticalSize) }

    /// The keyboard leaves little of the screen. One line stands for everything then, so that the last answer
    /// can still be read while writing.
    private var isFolded: Bool {
        isEditing && (!holdsFiles || !conversation.pendingAttachments.isEmpty)
    }

    var body: some View {
        if isFolded {
            folded.transition(.opacity)
        } else {
            VStack(spacing: PortalSpacing.xs) {
                if !conversation.followUps.isEmpty { messages }
                if !conversation.pendingAttachments.isEmpty, !holdsFiles {
                    AgentAttachmentStrip(draft: conversation, isInComposer: false)
                }
            }
            .transition(.opacity)
        }
    }

    // MARK: One line

    private var folded: some View {
        let files = holdsFiles ? 0 : conversation.pendingAttachments.count, waiting = conversation.followUps.count
        let words = [
            waiting > 0 ? "\(waiting) \(waiting == 1 ? "message" : "messages") waiting" : nil,
            files > 0 ? "\(files) \(files == 1 ? "file" : "files")" : nil
        ].compactMap { $0 }.joined(separator: " · ")
        return Button(action: PortalKeyboardHelper.dismiss) {
            HStack(spacing: PortalSpacing.sm) {
                Text(verbatim: words)
                    .portalFont(.footnote, weight: .medium)
                    .monospacedDigit()
                    .foregroundStyle(PortalTheme.ink)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                PortalIcon(.chevronDown, size: .sm, color: PortalTheme.ink3)
            }
            .padding(.horizontal, PortalSpacing.plate)
            .padding(.vertical, PortalSpacing.xs)
            .frame(minHeight: PortalChrome.control)
            .contentShape(Capsule())
        }
        .buttonStyle(PortalPressStyle())
        .portalLiquidGlass()
        .accessibilityHint("Hides the keyboard to show them")
        .accessibilityIdentifier("agent.composer.summary")
    }

    // MARK: Messages

    /// In the order they go out. Three fit, more of them scroll.
    private var messages: some View {
        let target = store.followUpTarget(for: conversation)
        let mine = conversation.followUps.filter { store.followUpTargets[$0.id] == target }
        let held = conversation.followUps.filter { store.followUpTargets[$0.id] != target }
        let items = mine.filter { $0.timing == .nextStep } + mine.filter { $0.timing == .afterReply } + held
        let shape = RoundedRectangle(cornerRadius: PortalRadius.large, style: .continuous)
        return ScrollView {
            VStack(spacing: 0) {
                ForEach(items) { item in
                    row(item, isHeld: held.contains { $0.id == item.id }, hasLine: item.id != items.first?.id)
                }
            }
            .animation(PortalMotion.unfold.animation(reduceMotion), value: items.map(\.id))
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        }
        .frame(height: min(height, typeSize.isAccessibilitySize ? 220 : 178))
        .animation(PortalMotion.unfold.animation(reduceMotion), value: height)
        .scrollBounceBehavior(.basedOnSize)
        .scrollIndicators(.hidden)
        .clipShape(shape)
        .portalLiquidGlass(in: shape, interactive: false)
        .accessibilityIdentifier("agent.followUps")
    }

    private func row(_ item: AgentFollowUp, isHeld: Bool, hasLine: Bool) -> some View {
        let isNext = item.timing == .nextStep
        let when = isHeld ? "Not sent" : isNext ? "Before the next step" : "After this reply"
        return HStack(spacing: PortalSpacing.xxs) {
            if !isHeld, item.attachments.isEmpty {
                Menu {
                    PortalMenuChoice(title: "Before the Next Step", isOn: isNext) { store.changeDeliveryTime(item.id, in: conversation.id) }
                    PortalMenuChoice(title: "After This Reply", isOn: !isNext) { store.changeDeliveryTime(item.id, in: conversation.id) }
                } label: {
                    words(item, when: when, canChange: true)
                }
                .menuOrder(.fixed)
                .accessibilityHint("Changes when it is sent")
            } else {
                Button { edit(item) } label: { words(item, when: when, canChange: false) }
                    .accessibilityHint("Moves it back to the draft")
            }
            PortalIconButton(icon: .edit, label: "Move to draft", tint: PortalTheme.ink2) { edit(item) }
                .accessibilityIdentifier("agent.followUp.edit")
        }
        .buttonStyle(PortalPressStyle())
        .padding(.leading, PortalSpacing.plate)
        .padding(.trailing, PortalSpacing.xxs)
        .overlay(alignment: .top) { if hasLine { PortalHairline().padding(.horizontal, PortalSpacing.plate) } }
    }

    private func words(_ item: AgentFollowUp, when: String, canChange: Bool) -> some View {
        let files = item.attachments.count
        let detail = files > 0 && !item.text.isEmpty ? "\(when) · \(files) \(files == 1 ? "file" : "files")" : when
        return VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: item.text.isEmpty ? item.attachments.first?.name ?? "File" : item.text)
                .portalFont(.subheadline)
                .foregroundStyle(PortalTheme.ink)
                .lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
            HStack(spacing: 5) {
                Text(verbatim: detail).contentTransition(.opacity)
                if canChange { PortalIcon(.chevronDown, size: .xs, color: PortalTheme.ink3) }
            }
            .portalFont(.footnote)
            .foregroundStyle(PortalTheme.ink2)
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, minHeight: 58, alignment: .leading)
        .contentShape(Rectangle())
    }

    private func edit(_ item: AgentFollowUp) {
        PortalHaptics.selection()
        store.moveToDraft(item.id, in: conversation.id)
    }
}
