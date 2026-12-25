import SwiftUI

/// Draws one block of a face. Run and the node's own page are put together from the same ones.
struct NodeBlockView: View {
    let bench: NodeBench
    let block: NodeFace.Block
    /// A lone value or file takes the name of its node. Without one it is called what the node calls it.
    var title: String?
    /// Two texts in one node need their names.
    var isNamed = false
    var isUnderHeader = false
    @Binding var isOpen: Bool

    var body: some View {
        switch block {
        case .prompt(let key):
            VStack(alignment: .leading, spacing: PortalSpacing.xxs) {
                if isNamed {
                    Text(verbatim: bench.label(key))
                        .portalFont(.footnote)
                        .foregroundStyle(PortalTheme.ink2)
                        .nodeMargins()
                        .padding(.top, isUnderHeader ? 0 : PortalSpacing.sm)
                        .accessibilityHidden(true)
                }
                NodePrompt(bench: bench, key: key, title: isNamed ? bench.label(key) : bench.title)
            }
        case .negative(let key):
            NodePrompt(bench: bench, key: key, title: isNamed ? bench.label(key) : bench.title, isQuiet: true)
        case .numbers(let keys):
            NodeNumbers(bench: bench, numbers: bench.numbers(keys), isUnderHeader: isUnderHeader)
        case .size:
            NodeSize(bench: bench, isUnderHeader: isUnderHeader)
        case .row(let key), .file(let key):
            NodeRow(bench: bench, key: key, name: title ?? bench.label(key))
        case .more(let keys):
            NodeMore(bench: bench, keys: keys, isOpen: $isOpen)
        case .loras:
            NodeLoras(bench: bench)
        case .note(let text):
            Text(verbatim: text)
                .portalFont(.footnote)
                .monospacedDigit()
                .foregroundStyle(PortalTheme.ink2)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .nodeMargins()
                .padding(.bottom, 14)
                .accessibilityIdentifier("node.resolution.computed")
        case .empty:
            NodeLine(name: title ?? "No editable inputs") {
                if title != nil { NodeValueText("No editable inputs") }
            }
        }
    }
}

// MARK: - Menu

/// What can be done with a node from Run. Holding the node opens the same menu.
struct NodeMenu: View {
    let bench: NodeBench
    /// Settings that only the node's own page shows.
    let hidden: Int
    let owner: String?
    let unpin: () -> Void

    var body: some View {
        Button { bench.actions.edit(bench.node.id) } label: {
            Text("Edit Node")
            if hidden > 0 { Text(verbatim: "\(hidden) more setting\(hidden == 1 ? "" : "s")") }
            Image(uiImage: PortalGlyph.sliders.uiImage(.md))
        }
        if let owner {
            Button { bench.toggleBypass(owner) } label: {
                PortalLabel(owner == bench.node.id ? "Enable Node" : "Enable Parent Subgraph", glyph: .play)
            }
        } else if !PortalBypassEngine.uiOnlyClasses.contains(bench.node.classType) {
            Button { bench.toggleBypass(bench.node.id) } label: { PortalLabel("Bypass Node", glyph: .bypass) }
        }
        Button(action: unpin) { PortalLabel("Unpin from Run", glyph: .pinOff) }
    }
}

/// A ruler or a caret is in the node. A long press means something else there.
private struct NodeHeldKey: PreferenceKey {
    static let defaultValue = false
    static func reduce(value: inout Bool, nextValue: () -> Bool) { value = value || nextValue() }
}

private struct NodeMenuHost: ViewModifier {
    let menu: NodeMenu
    let shape: PortalPlateShape
    @State private var isHeld = false

    func body(content: Content) -> some View {
        content
            .contentShape(.contextMenuPreview, shape)
            .contextMenu { if !isHeld { menu } }
            .dropsLiftOnResize()
            .onPreferenceChange(NodeHeldKey.self) { isHeld = $0 }
    }
}

extension View {
    /// Goes on the plate, not on what lies on it: the whole node is lifted, with the corners it has.
    func nodeMenu(_ menu: NodeMenu, shape: PortalPlateShape) -> some View { modifier(NodeMenuHost(menu: menu, shape: shape)) }

    func holdsNodeMenu(_ isHeld: Bool) -> some View { preference(key: NodeHeldKey.self, value: isHeld) }
}

extension NodeBench {
    func toggleBypass(_ id: String) {
        PortalHaptics.impact(.light)
        edits.settle(store)
        edits.open = nil
        store.toggleBypassNode(workflowId: workflow.id, nodeId: id)
    }
}

// MARK: - Margins

private struct NodeMarginKey: EnvironmentKey { static let defaultValue = PortalSpacing.plate }

extension EnvironmentValues {
    /// Between the edge of a plate, or of a sheet, and the controls on it.
    var nodeMargin: CGFloat {
        get { self[NodeMarginKey.self] }
        set { self[NodeMarginKey.self] = newValue }
    }
}

private struct NodeMargins: ViewModifier {
    let edges: Edge.Set
    @Environment(\.nodeMargin) private var margin

    func body(content: Content) -> some View { content.padding(edges, margin) }
}

extension View {
    func nodeMargins(_ edges: Edge.Set = .horizontal) -> some View { modifier(NodeMargins(edges: edges)) }
}

// MARK: - State

/// A run that is working through this workflow.
struct NodeRun {
    let live: GenerationLiveState
    let job: String
}

/// Shows which node the server is at. Only the dot listens to the run.
struct NodeLiveDot: View {
    let run: NodeRun
    let node: String

    var body: some View { Dot(live: run.live, job: run.job, node: node) }

    private struct Dot: View {
        @ObservedObject var live: GenerationLiveState
        let job: String
        let node: String
        @Environment(\.accessibilityReduceMotion) private var reduceMotion

        var body: some View {
            let isHere = live.liveTelemetryByJob[job]?.currentNodeId == node
            Circle()
                .fill(PortalTheme.signal)
                .frame(width: 7, height: 7)
                .scaleEffect(isHere ? 1 : 0.01)
                .animation(PortalMotion.pop.animation(reduceMotion), value: isHere)
                .accessibilityLabel("Running")
                .accessibilityHidden(!isHere)
        }
    }
}

/// What it means that a node is off.
enum NodeOff {
    static func remark(_ workflow: WorkflowDocument, node: String, owner: String?, classes: [String: NodeClassSchema]) -> NodeRemark? {
        guard let owner else { return nil }
        let preview = PortalBypassEngine.previewBypass(
            nodes: PortalBypassEngine.withoutUiOnlyNodes(workflow.nodes), bypassedKeys: workflow.bypassedNodeIDs, key: owner,
            classSchemas: classes
        )
        let cut = preview.dropped.filter(\.required).count
        if cut > 0 { return NodeRemark(text: "\(cut) required input\(cut == 1 ? "" : "s") disconnected", isProblem: true) }
        return owner == node ? nil : NodeRemark(text: "Its subgraph is off")
    }
}
