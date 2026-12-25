import SwiftUI

/// The prompt that has the caret, and the ones the row above the keyboard can go to.
@MainActor
@Observable
final class PromptCaret {
    private(set) var field: NodeField?
    /// Every prompt of the page, from top to bottom.
    private(set) var all: [NodeField] = []
    /// The prompt that is asked to take the caret.
    private(set) var wanted: NodeField?

    func enter(_ field: NodeField, among all: [NodeField]) {
        self.field = field
        self.all = all
        wanted = nil
    }

    func leave(_ field: NodeField) {
        guard self.field == field else { return }
        self.field = nil
    }

    func neighbour(_ step: Int) -> NodeField? {
        guard let field, let place = all.firstIndex(of: field), all.indices.contains(place + step) else { return nil }
        return all[place + step]
    }

    func move(by step: Int) { wanted = neighbour(step) ?? wanted }
}

/// Above the keyboard: to the other prompts, and done. The page is gone before it reaches this row.
struct KeyboardRow: View {
    let caret: PromptCaret
    /// On a sheet it stands on the ground of the sheet, like the buttons at a foot.
    var isOnSheet = false

    @State private var isShown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GlassEffectContainer(spacing: PortalSpacing.xs) {
            HStack(spacing: PortalSpacing.xs) {
                if isShown, caret.field != nil, caret.all.count > 1 {
                    HStack(spacing: 0) {
                        step(-1, .chevronUp, "Previous Prompt", "run.prompt.previous")
                        step(1, .chevronDown, "Next Prompt", "run.prompt.next")
                    }
                    .portalLiquidGlass(in: Capsule())
                    .transition(PortalHandover(scale: 0.8))
                }
                Spacer(minLength: 0)
                if isShown { done }
            }
        }
        .padding(.bottom, isShown ? PortalChrome.dockKeyboardGap : 0)
        .padding(.horizontal, isOnSheet ? PortalSpacing.md : 0)
        .padding(.top, isOnSheet && isShown ? PortalFootGround.fade : 0)
        .background { if isOnSheet { PortalFootGround().opacity(isShown ? 1 : 0).allowsHitTesting(isShown) } }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in isShown = true }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in isShown = false }
        .animation(PortalMotion.capsule.animation(reduceMotion), value: isShown)
        .animation(PortalMotion.capsule.animation(reduceMotion), value: caret.field == nil)
    }

    private var done: some View {
        Button(action: PortalKeyboardHelper.dismiss) {
            Text(verbatim: "Done")
                .portalFont(.callout, weight: .semibold)
                .foregroundStyle(PortalTheme.ink)
                .lineLimit(1)
                .padding(.horizontal, PortalSpacing.plate)
                .frame(height: PortalChrome.control)
                .contentShape(Capsule())
                .portalLiquidGlass(in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("keyboard.toolbar.done")
        .transition(PortalHandover(scale: 0.8))
    }

    private func step(_ step: Int, _ glyph: PortalGlyph, _ label: String, _ identifier: String) -> some View {
        let isOn = caret.neighbour(step) != nil
        return Button {
            PortalHaptics.selection()
            caret.move(by: step)
        } label: {
            PortalIcon(glyph, size: .sm, color: isOn ? PortalTheme.ink : PortalTheme.ink3)
                .frame(width: PortalChrome.control, height: PortalChrome.control)
                .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle(scale: 0.86))
        .disabled(!isOn)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }
}

extension NodeBench {
    /// Every prompt that stands on this page, from top to bottom.
    var prompts: [NodeField] {
        let nodes = place == .page ? [node] : workflow.pinnedNodeIDs.compactMap { workflow.nodes[$0] }
        return nodes.flatMap { node -> [NodeField] in
            guard place == .page || PortalBypassEngine.bypassedBy(node.id, bypassed: workflow.bypassedNodeIDs) == nil else { return [] }
            let schemas = server.schemas[node.classType] ?? [:]
            let blocks = place == .page
                ? NodeFace.page(for: node, schemas: schemas).main
                : NodeFace(node: node, title: node.title, schemas: schemas).blocks
            return blocks.compactMap { block in
                switch block {
                case .prompt(let key), .negative(let key): return NodeField(node: node.id, key: key)
                default: return nil
                }
            }
        }
    }
}
