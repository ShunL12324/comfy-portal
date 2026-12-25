import SwiftUI

/// One value typed on a sheet of its own: an exact number, a name, a key.
struct NodeEntry: Identifiable {
    let id = UUID()
    let title: String
    let text: String
    var placeholder = ""
    var hint: String?
    var keyboard: UIKeyboardType = .default
    var isSecret = false
    var identifier = "node.entry"
    /// The value a new node has, one tap away.
    var original: String?
    var accepts: (String) -> Bool = { _ in true }
    let commit: (String) -> Void
}

struct NodeEntrySheet: View {
    let entry: NodeEntry

    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var selection: TextSelection?
    @State private var isTyping = false

    var body: some View {
        NavigationStack {
            PortalPage(entry.title) {
                VStack(alignment: .leading, spacing: PortalSpacing.xs) {
                    PortalFormInput(
                        label: entry.title, text: $text, placeholder: entry.placeholder, kind: entry.isSecret ? .secret : .large,
                        keyboard: entry.keyboard, contentType: nil, capitalization: .never, submitLabel: .done, focused: $isTyping,
                        selection: $selection, identifier: "\(entry.identifier).field", onSubmit: finish
                    )
                    HStack(spacing: PortalSpacing.md) {
                        if let hint = entry.hint {
                            Text(verbatim: hint)
                                .portalFont(.footnote)
                                .monospacedDigit()
                                .foregroundStyle(PortalTheme.ink2)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: 0)
                        if let original = entry.original { reset(to: original) }
                    }
                }
                .modifier(PortalFormCell(hasLine: false))
            } foot: {
                PortalCommitButton(title: "Done", isEnabled: isReady, action: finish)
                    .accessibilityIdentifier("\(entry.identifier).done")
            }
            .toolbar { PortalSheetClose { dismiss() } }
        }
        .portalSheet()
        .onAppear { text = entry.isSecret ? "" : entry.text }
        .portalArrival {
            isTyping = true
            Task {
                // A field takes a selection only once it is the one that is typed in.
                await Task.yield()
                // Typing replaces the old value, a tap keeps it.
                if !text.isEmpty { selection = TextSelection(range: text.startIndex..<text.endIndex) }
            }
        }
    }

    private func reset(to original: String) -> some View {
        Button {
            entry.commit(original)
            dismiss()
        } label: {
            Text(verbatim: "Default \(original)")
                .portalFont(.footnote, weight: .semibold)
                .monospacedDigit()
                .foregroundStyle(PortalTheme.ink)
                .frame(minHeight: PortalChrome.control)
                .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle())
        .accessibilityIdentifier("\(entry.identifier).default")
    }

    private var isReady: Bool { entry.accepts(text) }

    private func finish() {
        guard isReady else { return PortalHaptics.warning() }
        if text != entry.text || entry.isSecret { entry.commit(text) }
        dismiss()
    }
}
