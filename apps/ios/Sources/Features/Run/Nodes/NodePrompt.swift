import SwiftUI

/// The words are the control. They are shown and sent exactly as they are typed.
struct NodePrompt: View {
    let bench: NodeBench
    let key: String
    let title: String
    /// What should not be in the picture stays one quiet line until it is edited.
    var isQuiet = false

    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var isEditing = false

    var body: some View {
        let text = bench.node.inputs[key]?.stringValue ?? ""
        VStack(alignment: .leading, spacing: PortalSpacing.xs) {
            if isQuiet, !typeSize.isAccessibilitySize {
                HStack(alignment: .firstTextBaseline, spacing: 14) {
                    quietName
                    field(text)
                }
            } else {
                if isQuiet { quietName }
                field(text)
            }
            if bench.isSchedule(key) { NodeScheduleHint(text: text) }
        }
        .nodeMargins()
        .padding(.top, isQuiet ? 14 : 0)
        .padding(.bottom, isQuiet ? 15 : 17)
        .contentShape(Rectangle())
        .onTapGesture { isEditing = true }
        .holdsNodeMenu(isEditing)
        .onChange(of: isEditing) { _, editing in
            let caret = bench.edits.caret, own = bench.field(key)
            if editing {
                bench.edits.open = nil
                caret.enter(own, among: bench.prompts)
            } else {
                caret.leave(own)
                bench.edits.settle(bench.store)
            }
        }
        .onChange(of: bench.edits.caret.wanted) { _, wanted in if wanted == bench.field(key) { isEditing = true } }
        .onDisappear { if isEditing { bench.edits.settle(bench.store) } }
    }

    private var quietName: some View {
        Text(verbatim: "Negative")
            .portalFont(.footnote, weight: .semibold)
            .foregroundStyle(PortalTheme.ink2)
            .accessibilityHidden(true)
    }

    private func field(_ text: String) -> some View {
        PromptField(
            text: Binding(get: { text }, set: { bench.write(.string($0), to: key) }),
            isEditing: $isEditing,
            look: isQuiet ? .quiet : bench.place == .page ? .page : .prompt,
            lines: isQuiet ? 1 : bench.place == .run ? 8 : nil,
            placeholder: isQuiet ? "Nothing" : bench.placeholder(key), label: title,
            identifier: bench.place == .run ? "run.inline.prompt.\(bench.node.id)" : "node.text.\(key)"
        )
        .frame(maxWidth: .infinity, alignment: .leading)
        .alignmentGuide(.firstTextBaseline) { _ in 15 }
    }
}
