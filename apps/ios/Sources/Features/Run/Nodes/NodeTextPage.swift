import SwiftUI

/// Words on a page of their own, with the whole screen to write in.
struct NodeText: Identifiable {
    let id: String
    let key: String
    let title: String
    let bench: NodeBench

    @MainActor init(key: String, title: String, bench: NodeBench) {
        id = "\(bench.node.id).\(key)"
        self.key = key
        self.title = title
        self.bench = bench
    }
}

struct NodeTextPage: View {
    let text: NodeText

    @Environment(\.dismiss) private var dismiss
    @State private var draft: String
    @State private var isFocused = false

    init(text: NodeText) {
        self.text = text
        _draft = State(initialValue: text.bench.node.inputs[text.key]?.stringValue ?? "")
    }

    var body: some View {
        let words = Binding(get: { draft }, set: { next in
            draft = next
            text.bench.write(.string(next), to: text.key)
        })
        NavigationStack {
            PortalTextView(
                text: words, placeholder: text.bench.placeholder(text.key), lineSpacing: 4, fillsEditor: true,
                isFocused: $isFocused, autocapitalization: .none, autocorrection: .no, accessibilityLabel: text.title,
                accessibilityIdentifier: "node.fulltext.editor"
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.horizontal, PortalSpacing.xl)
            .padding(.top, PortalSpacing.sm)
            .safeAreaInset(edge: .bottom, alignment: .leading, spacing: 0) {
                if text.bench.isSchedule(text.key) {
                    NodeScheduleHint(text: draft)
                        .padding(.horizontal, PortalSpacing.xl)
                        .padding(.vertical, PortalSpacing.xs)
                }
            }
            .portalPage(text.title)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        PortalKeyboardHelper.dismiss()
                        dismiss()
                    } label: {
                        PortalLabel("Done", glyph: .check)
                    }
                    .tint(PortalTheme.ink)
                    .accessibilityIdentifier("node.fulltext.done")
                }
            }
        }
        .portalSheet(.large)
        .task {
            await Task.yield()
            isFocused = true
        }
        .onDisappear { text.bench.edits.settle(text.bench.store) }
    }
}

/// A list of sigmas says how many steps it makes.
struct NodeScheduleHint: View {
    let text: String

    var body: some View {
        let schedule = ManualSigmaSchedule(text)
        Text(verbatim: schedule.hint)
            .portalFont(.footnote)
            .monospacedDigit()
            .foregroundStyle(schedule.steps == 0 ? PortalTheme.errorText : PortalTheme.ink2)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("node.schedule.summary")
    }
}

extension NodeBench {
    func isSchedule(_ key: String) -> Bool { control(key) == .text(.schedule) }

    func placeholder(_ key: String) -> String {
        if let own = NodeCatalog.field(key, of: node.classType)?.placeholder { return own }
        switch control(key) {
        case .text(.schedule): return "1, 0.5, 0"
        case .text(.prompt): return "Write a prompt"
        default: return "Enter text"
        }
    }
}
