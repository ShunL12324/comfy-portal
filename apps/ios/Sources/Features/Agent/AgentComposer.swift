import SwiftUI
import UIKit

enum AgentAttachmentSource {
    case gallery, library, camera, files
}

struct AgentAttachmentRequest {
    let conversationID: String
    let source: AgentAttachmentSource
}

/// The unfolded Agent circle: the files and the draft of the next message, between a button that adds and one
/// that sends.
struct AgentComposer: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ObservedObject var agentLive: AgentLiveState
    let model: AgentComposerModel
    let conversation: AgentConversation
    /// Of the glass.
    let width: CGFloat
    /// It is in view and takes input.
    let isLive: Bool
    @Binding var isFocused: Bool
    let onAttach: (AgentAttachmentSource) -> Void

    @State private var measured: CGFloat = 0
    @State private var isPressed = false

    /// On a phone on its side the draft stays beside the buttons, and files wait above the dock.
    static func holdsFiles(_ typeSize: DynamicTypeSize, _ verticalSize: UserInterfaceSizeClass?) -> Bool {
        verticalSize != .compact && !typeSize.isAccessibilitySize
    }

    // MARK: State

    private var isBusy: Bool { agentLive.isWorking(conversation.id) }
    private var isImporting: Bool { agentLive.attachmentImports[conversation.id] != nil }
    private var hasInput: Bool {
        !conversation.draftText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || !conversation.pendingAttachments.isEmpty
    }

    private enum Action { case send, stop, options }

    /// What the button at the end does. With something written it always sends, so a finger that goes there
    /// after typing never stops the agent.
    private var action: Action {
        guard isBusy else { return .send }
        return hasInput && !isImporting ? .options : .stop
    }

    private var canSend: Bool { hasInput && !isImporting && isLive }

    private var draftLines: Int {
        if verticalSize == .compact { return typeSize.isAccessibilitySize ? 1 : 2 }
        if typeSize >= .accessibility3 { return 2 }
        if typeSize.isAccessibilitySize { return 3 }
        return 5
    }

    private var draft: Binding<String> {
        let id = conversation.id
        return Binding(
            get: { store.conversations.first(where: { $0.id == id })?.draftText ?? "" },
            set: { store.updateConversationDraft(id, text: $0) }
        )
    }

    private var need: AgentComposerModel.Need {
        let font = UIFont.preferredFont(forTextStyle: .body)
        var need = AgentComposerModel.Need(line: ceil(font.lineHeight))
        need.text = max(need.line, measured)
        need.hasFiles = !conversation.pendingAttachments.isEmpty && Self.holdsFiles(typeSize, verticalSize)
        need.hasSecond = action == .options
        // Once it has the whole width it keeps it until the draft is clearly shorter, so the glass does not
        // jump while an input method turns letters into words.
        var line = AgentComposerModel.resting(need, width: width)
        line.stack = 0
        let room = line.words.width * (model.need.isStacked ? 0.8 : 1)
        need.isStacked = verticalSize != .compact
            && (need.hasFiles || !AgentComposerForm.fits(conversation.draftText, in: room, font: font))
        return need
    }

    var body: some View {
        let form = model.form(width: width), need = need
        ZStack(alignment: .topLeading) {
            // The air around the parts belongs to the words.
            Color.clear
                .contentShape(Rectangle())
                .onTapGesture { isFocused = true }
                .accessibilityHidden(true)
            if need.hasFiles {
                AgentAttachmentStrip(draft: conversation, isInComposer: true)
                    .frame(height: AgentComposerForm.filesRow)
                    .opacity(PortalCurve.eased(form.files, 0.2, 0.9))
                    .offset(y: form.filesY)
            }
            words(form, width: AgentComposerModel.resting(need, width: width).words.width)
            attach.position(x: form.attachX, y: form.buttonY)
            if form.second > 0.01 { second(form).position(x: form.secondX, y: form.buttonY) }
            end.position(x: form.sendX, y: form.buttonY)
        }
        .frame(width: width, height: form.height)
        .clipShape(.rect(cornerRadius: PortalChrome.dockCompact / 2, style: .continuous))
        .onChange(of: need, initial: true) { _, need in model.take(need, animated: isLive) }
    }

    // MARK: Words

    private func words(_ form: AgentComposerForm, width: CGFloat) -> some View {
        let place = form.words, prompt = isBusy ? "Add a note…" : "Message Agent…"
        // A UITextView-backed field so the draft always equals what is on screen, whatever the keyboard or
        // input method did (a SwiftUI TextField could restore a cleared draft).
        return PortalTextView(
            text: draft, placeholder: prompt, lines: 1...draftLines, isFocused: $isFocused,
            accessibilityLabel: prompt, accessibilityIdentifier: "agent.composer.field"
        )
        .disabled(!isLive)
        .fixedSize(horizontal: false, vertical: true)
        .frame(width: width)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { measured = $0 }
        // The lines are laid out for their final place at once. While the glass grows it only uncovers them.
        .frame(width: place.width, height: place.height, alignment: .topLeading)
        .clipShape(AgentWordsWindow())
        .offset(x: place.minX, y: place.minY)
        // Only the springs move the words. An animation from outside would wrap their lines again on every frame.
        .transaction { $0.animation = nil }
    }

    // MARK: Adding files

    @ViewBuilder
    private var attach: some View {
        let isFull = conversation.pendingAttachments.count >= AgentAttachment.limit
        Group {
            if isImporting {
                AgentComposerCircle { ProgressView().controlSize(.small) }
                    .accessibilityElement()
                    .accessibilityLabel("Adding attachments")
            } else if isFull {
                Button { store.showToast("Remove an attachment to add another.") } label: { plus(PortalTheme.ink3) }
                    .buttonStyle(PortalPressStyle(scale: 0.9))
                    .accessibilityLabel("Attachment limit reached")
            } else {
                Menu {
                    Button { onAttach(.gallery) } label: { PortalLabel("Gallery", glyph: .gallery) }
                    Button { onAttach(.library) } label: { PortalLabel("Photo Library", glyph: .assets) }
                    if CameraPage.isAvailable {
                        Button { onAttach(.camera) } label: { PortalLabel("Camera", glyph: .camera) }
                    }
                    Button { onAttach(.files) } label: { PortalLabel("Files", glyph: .file) }
                } label: {
                    plus(PortalTheme.ink)
                }
                .menuOrder(.fixed)
                .buttonStyle(.plain)
                .accessibilityLabel("Attach photos or files")
            }
        }
        .accessibilityIdentifier("agent.composer.attach")
    }

    private func plus(_ color: Color) -> some View {
        AgentComposerCircle { PortalIcon(.plus, size: .md, color: color) }
            .frame(width: PortalChrome.dockCompact, height: PortalChrome.dockCompact)
            .contentShape(Rectangle())
    }

    // MARK: Sending

    /// The circle stays, what it does changes: the arrow leaves at the top and the square comes up behind it.
    private var end: some View {
        let isOn = action != .send || canSend
        return AgentComposerCircle {
            Circle()
                .fill(PortalTheme.ink)
                .scaleEffect(isOn ? 1 : 0.5)
                .opacity(isOn ? 1 : 0)
            PortalIcon(action == .stop ? .stop : .send, size: .md, color: isOn ? PortalTheme.canvas : PortalTheme.ink3)
                .id(action == .stop)
                .transition(AgentButtonTurn())
        }
        .animation(PortalMotion.tap.animation(reduceMotion), value: isOn)
        .animation(PortalMotion.swap.animation(reduceMotion), value: action)
        .scaleEffect(isPressed && !reduceMotion ? 0.9 : 1)
        .animation(PortalMotion.tap.animation(reduceMotion), value: isPressed)
        .accessibilityHidden(true)
        .overlay {
            switch action {
            case .send:
                Button {
                    PortalHaptics.impact(.light)
                    store.sendAgentMessage(conversationId: conversation.id)
                } label: { touch }
                .buttonStyle(AgentComposerPress(isPressed: $isPressed))
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(!canSend)
                .accessibilityLabel("Send message")
                .accessibilityIdentifier("agent.composer.send")
            case .stop:
                Button { store.stopAgentTurn(conversationId: conversation.id) } label: { touch }
                    .buttonStyle(AgentComposerPress(isPressed: $isPressed))
                    .accessibilityLabel("Stop response")
                    .accessibilityIdentifier("agent.composer.stop")
            case .options:
                delivery
            }
        }
        // Sending turns the button into the one that stops, before the finger is seen to leave it.
        .onChange(of: action) { _, _ in isPressed = false }
        .contentShape(.hoverEffect, Circle())
        .hoverEffect(.highlight)
    }

    private var touch: some View {
        Color.clear
            .frame(width: PortalChrome.dockCompact, height: PortalChrome.dockCompact)
            .contentShape(Rectangle())
    }

    /// Stopping moves aside while there is a note to send.
    private func second(_ form: AgentComposerForm) -> some View {
        Button { store.stopAgentTurn(conversationId: conversation.id) } label: {
            AgentComposerCircle { PortalIcon(.stop, size: .sm, color: PortalTheme.ink) }
                .frame(width: PortalChrome.control + PortalSpacing.xxs, height: PortalChrome.dockCompact)
                .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle(scale: 0.9))
        .scaleEffect(PortalCurve.lerp(0.6, 1, form.second))
        .opacity(PortalCurve.eased(form.second, 0.1, 0.7))
        .allowsHitTesting(action == .options)
        .accessibilityHidden(action != .options)
        .accessibilityLabel("Stop response")
        .accessibilityIdentifier("agent.composer.stop")
    }

    private var delivery: some View {
        let id = conversation.id
        return Menu {
            if conversation.pendingAttachments.isEmpty {
                Button { store.steerAgentTurn(conversationId: id) } label: { PortalLabel("Before Next Step", glyph: .chat) }
            }
            Button { store.enqueueAgentMessage(conversationId: id, stopCurrent: false) } label: {
                PortalLabel("After This Reply", glyph: .afterReply)
            }
            Divider()
            Button(role: .destructive) { store.enqueueAgentMessage(conversationId: id, stopCurrent: true) } label: {
                PortalLabel("Stop and Send", glyph: .stop)
            }
        } label: { touch }
        .menuOrder(.fixed)
        .buttonStyle(.plain)
        .accessibilityLabel("Sending options")
        .accessibilityIdentifier("agent.composer.options")
    }
}

// MARK: - Parts

/// Both ends of the composer are the same circle, so the words lie between two equal weights.
private struct AgentComposerCircle<Face: View>: View {
    @ViewBuilder let face: Face

    var body: some View {
        ZStack {
            Circle().fill(PortalTheme.fill)
            face
        }
        .frame(width: AgentComposerForm.button, height: AgentComposerForm.button)
        .clipShape(Circle())
    }
}

/// The caret stands a little outside its line.
private struct AgentWordsWindow: Shape {
    func path(in rect: CGRect) -> Path { Path(rect.insetBy(dx: -4, dy: -2)) }
}

/// What comes next rises from below and takes the place of what leaves at the top.
private struct AgentButtonTurn: Transition {
    func body(content: Content, phase: TransitionPhase) -> some View {
        content
            .offset(y: -phase.value * 24)
            .opacity(phase.isIdentity ? 1 : 0)
    }
}

/// The touch lies on top of the circle, which answers to it.
private struct AgentComposerPress: ButtonStyle {
    @Binding var isPressed: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.onChange(of: configuration.isPressed) { _, pressed in isPressed = pressed }
    }
}
