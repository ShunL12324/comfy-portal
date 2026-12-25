import SwiftUI

/// Everything one node holds: its inputs, what feeds it, and where it shows. A source opens the node it is.
struct NodePage: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize

    let nodeID: String
    let workflow: WorkflowDocument
    let titles: [String: String]
    let session: RunSessionDraft
    let server: RunServer
    /// A file that came here to be placed in this node.
    var order: NodeIncoming.Order?
    /// The page a sheet opened with has a close button, the ones behind it go back.
    let isRoot: Bool
    let open: (String) -> Void
    let close: () -> Void

    @State private var edits = RunEdits()
    @State private var desk = NodeDesk()
    @State private var incoming = NodeIncoming()
    @State private var start: Start?
    @State private var showsAdvanced = false

    /// The node as it was when the page opened.
    private struct Start: Equatable {
        let inputs: [String: NodeValue]
        let seeds: [String: Bool]
        let takesShares: Bool
    }

    private var node: WorkflowNode? { workflow.nodes[nodeID] }
    private var title: String { titles[nodeID] ?? node?.title ?? "Node" }
    private var needsRoom: Bool { title.count > (typeSize > .large ? 16 : 22) }

    var body: some View {
        Group {
            if let node {
                page(node).portalPage(needsRoom ? "Edit Node" : title) { if incoming.isWaiting { confirmation } }
            } else {
                PortalEmptyState(icon: .layers, title: "Node removed", message: "It is no longer part of this workflow.")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .portalPage(title)
            }
        }
        .toolbar { tools }
        .modifier(NodeSheets(desk: desk, edits: edits, workflow: workflow, server: server, incoming: incoming))
        .onAppear {
            if start == nil, let node { start = Start(inputs: node.inputs, seeds: seeds(node), takesShares: takesShares) }
        }
        .task(id: order) {
            if let order { incoming.claim(order, node: nodeID, workflow: workflow, connection: server.connection, store: store) }
        }
        .onDisappear { edits.settle(store) }
    }

    // MARK: Page

    private func page(_ node: WorkflowNode) -> some View {
        var shown = node
        if let key = incoming.key { shown.inputs[key] = .string(incoming.name ?? "") }
        let bench = NodeBench(
            place: .page, session: session, workflow: workflow, node: shown, title: title, server: server,
            uploading: incoming.isUploading ? incoming.key.map { RunUpload(node: nodeID, key: $0) } : desk.uploading, edits: edits, store: store,
            actions: NodeActions(edit: open, desk: desk)
        )
        let parts = NodeFace.page(for: shown, schemas: server.schemas[node.classType] ?? [:])
        return ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if needsRoom {
                    Text(verbatim: title)
                        .portalFont(.title3)
                        .foregroundStyle(PortalTheme.ink)
                        .textSelection(.enabled)
                        .lineSpacing(3)
                        .padding(.horizontal, PortalSpacing.xl)
                        .padding(.bottom, PortalSpacing.md)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("node.editor.fullTitle")
                }
                NodeOffLine(bench: bench)
                if incoming.hasFailed { failure(node) }
                if server.schemas[node.classType] == nil, !server.schemas.isEmpty { unknown(node) }
                NodePageBlocks(bench: bench, blocks: parts.main, title: title)
                if !parts.advanced.isEmpty { advanced(parts.advanced, bench) }
                sources(node)
                switches(node)
            }
            .environment(\.nodeMargin, PortalSpacing.xl)
            .padding(.top, PortalSpacing.xxs)
            .padding(.bottom, PortalSpacing.md)
        }
        .safeAreaBar(edge: .bottom, spacing: 0) { KeyboardRow(caret: edits.caret, isOnSheet: true) }
    }

    private func advanced(_ blocks: [NodeFace.Block], _ bench: NodeBench) -> some View {
        let changed = blocks.filter { block in
            guard case .row(let key) = block else { return false }
            return PortalDynamicInputs.isChangedFromDefault(value: bench.node.inputs[key], spec: bench.schema(key))
        }.count
        return VStack(spacing: 0) {
            PortalHairline().padding(.horizontal, PortalSpacing.xl)
            Button {
                PortalKeyboardHelper.dismiss()
                withAnimation(PortalMotion.unfold.animation(reduceMotion)) { showsAdvanced.toggle() }
            } label: {
                PortalListRow(title: "Advanced", detail: changed > 0 ? "\(changed) changed" : nil) {
                    PortalIcon(.chevronDown, size: .sm, color: PortalTheme.ink3).rotationEffect(.degrees(showsAdvanced ? 180 : 0))
                }
            }
            .buttonStyle(PortalRowHighlightStyle())
            .accessibilityValue(showsAdvanced ? "Expanded" : "Collapsed")
            .accessibilityIdentifier("node.editor.advanced")
            if showsAdvanced {
                NodePageBlocks(bench: bench, blocks: blocks).transition(PortalFieldReveal())
            }
        }
        .clipped()
    }

    // MARK: Notes

    /// The server does not know this node, so its limits and choices are missing.
    private func unknown(_ node: WorkflowNode) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("This server has no definition of the node. Only simple values can be edited.")
                .portalFont(.footnote)
                .foregroundStyle(PortalTheme.ink2)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)
            if let url = Self.supportRequest(node.classType) {
                Link(destination: url) {
                    Text("Request Support")
                        .portalFont(.footnote, weight: .semibold)
                        .foregroundStyle(PortalTheme.ink)
                        .frame(minHeight: PortalChrome.control)
                        .contentShape(Rectangle())
                }
                .accessibilityIdentifier("node.editor.requestSupport")
            }
        }
        .padding(.horizontal, PortalSpacing.xl)
    }

    /// The form asks for nothing but the class of the node.
    static func supportRequest(_ classType: String) -> URL? {
        var parts = URLComponents(string: "https://github.com/ShunL12324/comfy-portal/issues/new")
        parts?.queryItems = [
            .init(name: "template", value: "node_support.yml"), .init(name: "title", value: "Node Support Request: \(classType)"),
            .init(name: "node-type", value: classType)
        ]
        return parts?.url
    }

    private func failure(_ node: WorkflowNode) -> some View {
        PortalFormProblem(message: "The upload failed.") {
            PortalTextAction(title: "Retry") { incoming.send(server.connection, classType: node.classType, store: store) }
        }
    }

    // MARK: Sources

    @ViewBuilder
    private func sources(_ node: WorkflowNode) -> some View {
        let sources = NodeSource.list(of: node, in: workflow, titles: titles)
        if !sources.isEmpty {
            PortalListHeader(title: "Input sources")
            ForEach(Array(sources.enumerated()), id: \.element.id) { index, source in
                Button { open(source.id) } label: {
                    PortalListRow(
                        glyph: NodeGlyph.of(workflow.nodes[source.id], schemas: server.schemas), title: source.title, detail: source.inputs,
                        isOff: PortalBypassEngine.bypassedBy(source.id, bypassed: workflow.bypassedNodeIDs) != nil, hasLine: index > 0
                    )
                }
                .buttonStyle(PortalRowHighlightStyle())
                .accessibilityIdentifier("node.source.\(source.id)")
            }
        }
    }

    // MARK: Switches

    private func switches(_ node: WorkflowNode) -> some View {
        let owner = PortalBypassEngine.bypassedBy(nodeID, bypassed: workflow.bypassedNodeIDs)
        let isPinned = workflow.pinnedNodeIDs.contains(nodeID), canBypass = !PortalBypassEngine.uiOnlyClasses.contains(node.classType)
        return VStack(spacing: 0) {
            PortalSwitchRow(glyph: .pin, title: "Pin to Run", isOn: isPinned) {
                PortalHaptics.selection()
                edits.settle(store)
                store.togglePinNode(workflowId: workflow.id, nodeId: nodeID)
            }
            .accessibilityIdentifier("node.editor.pin")
            if canBypass {
                PortalSwitchRow(
                    glyph: .bypass, title: "Bypass Node", detail: owner == nil || owner == nodeID ? nil : "Its subgraph is off",
                    isOn: owner != nil, hasLine: true
                ) {
                    PortalHaptics.selection()
                    edits.settle(store)
                    store.toggleBypassNode(workflowId: workflow.id, nodeId: owner ?? nodeID)
                }
                .accessibilityIdentifier("node.editor.bypass")
            }
            if canTakeShares(node) {
                PortalSwitchRow(
                    glyph: .share, title: "Quick Action", detail: "Images shared from other apps arrive here", isOn: takesShares, hasLine: true
                ) {
                    PortalHaptics.selection()
                    takeShares(!takesShares)
                }
                .accessibilityIdentifier("node.media.quickAction.\(nodeID)")
            }
        }
        .padding(.top, 14)
    }

    private var takesShares: Bool {
        !session.isSnapshotDraft && store.isQuickActionActive(workspaceId: workflow.workspaceId, workflowId: workflow.id, nodeId: nodeID)
    }

    private func canTakeShares(_ node: WorkflowNode) -> Bool {
        !session.isSnapshotDraft && node.pinnedMedia(schemas: server.schemas[node.classType] ?? [:])?.descriptor.supportsQuickAction == true
    }

    private func takeShares(_ isOn: Bool) {
        if isOn {
            _ = store.setQuickAction(workspaceId: workflow.workspaceId, workflowId: workflow.id, nodeId: nodeID)
        } else {
            store.clearQuickAction()
        }
    }

    // MARK: Tools

    @ToolbarContentBuilder
    private var tools: some ToolbarContent {
        if let start, !incoming.isWaiting, let node, hasChanges(node, since: start) {
            ToolbarItem(placement: .topBarLeading) {
                Button { reset(node, to: start) } label: { PortalLabel("Reset Changes", glyph: .reset) }
                    .tint(PortalTheme.ink)
                    .accessibilityIdentifier("node.editor.reset")
            }
        }
        if isRoot {
            PortalSheetClose(identifier: incoming.isWaiting ? "sheet.cancel" : "sheet.close", action: close)
        }
    }

    private var confirmation: some View {
        PortalCommitButton(title: "Apply", phase: incoming.isUploading ? .working("Uploading") : .ready, isEnabled: incoming.isReady) {
            guard let key = incoming.key, let name = incoming.name else { return }
            edits.settle(store)
            store.updateNodeInput(workflowId: workflow.id, nodeId: nodeID, inputKey: key, value: .string(name))
            store.clearActiveRunPreselectedServerMedia()
            PortalHaptics.success()
            close()
        }
        .accessibilityIdentifier("node.editor.apply")
    }

    // MARK: Changes

    private func seeds(_ node: WorkflowNode) -> [String: Bool] {
        Dictionary(uniqueKeysWithValues: PortalSeedEngine.seedInputs(for: node).map { seed in
            (seed.input, PortalSeedEngine.isSeedRandom(workflow: workflow, nodeId: node.id, inputKey: seed.input))
        })
    }

    /// A workflow from the server goes back to what the server has.
    private func baseline(_ start: Start) -> [String: NodeValue] {
        HaloRunWorkbenchLogic.resetBaselineValues(for: nodeID, in: workflow, fallbackInitial: start.inputs)
    }

    private func hasChanges(_ node: WorkflowNode, since start: Start) -> Bool {
        edits.live(nodeID).applied(to: node).inputs != baseline(start) || seeds(node) != start.seeds
    }

    private func reset(_ node: WorkflowNode, to start: Start) {
        PortalKeyboardHelper.dismiss()
        PortalHaptics.selection()
        edits.open = nil
        edits.settle(store)
        guard let node = store.editedWorkflow(workflow.id)?.nodes[nodeID] else { return }
        let now = seeds(node)
        _ = store.applyNodeEdits(
            workflowId: workflow.id, isSnapshotDraft: session.isSnapshotDraft, nodeId: nodeID, initialValues: node.inputs,
            draftValues: baseline(start), initialRandomSeed: now.values.contains(true), draftRandomSeed: start.seeds.values.contains(true),
            initialSeedModes: now, draftSeedModes: start.seeds
        )
    }
}

/// The blocks of a node on its own page. A single value takes the name of its node when its own says nothing.
private struct NodePageBlocks: View {
    let bench: NodeBench
    let blocks: [NodeFace.Block]
    var title: String?

    private static let plain: Set<String> = ["value", "text", "string", "int", "integer", "float", "number", "boolean", "bool", "input"]

    var body: some View {
        let texts = blocks.filter { if case .prompt = $0 { true } else { false } }.count
        VStack(spacing: 0) {
            ForEach(Array(blocks.enumerated()), id: \.element.id) { index, block in
                if index > 0, NodeFace.needsLine(between: blocks[index - 1], and: block) { PortalHairline().nodeMargins() }
                NodeBlockView(
                    bench: bench, block: block, title: name(block), isNamed: texts > 1, isUnderHeader: index == 0, isOpen: .constant(true)
                )
            }
        }
        .frame(maxWidth: .infinity)
    }

    private func name(_ block: NodeFace.Block) -> String? {
        guard case .row(let key) = block, let title, Self.plain.contains(bench.label(key).lowercased()) else { return nil }
        return title
    }
}

/// Says that the node is off and what that means, with the way back.
private struct NodeOffLine: View {
    let bench: NodeBench

    var body: some View {
        let id = bench.node.id, owner = PortalBypassEngine.bypassedBy(id, bypassed: bench.workflow.bypassedNodeIDs)
        if let owner {
            let remark = NodeOff.remark(bench.workflow, node: id, owner: owner, classes: bench.server.classes)
            HStack(spacing: 14) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Bypassed").portalFont(.callout).foregroundStyle(PortalTheme.ink)
                    if let remark {
                        Text(verbatim: remark.text)
                            .portalFont(.footnote)
                            .foregroundStyle(remark.isProblem ? PortalTheme.errorText : PortalTheme.ink2)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                NodeEnableButton(bench: bench, owner: owner)
            }
            .padding(.horizontal, PortalSpacing.xl)
            .frame(minHeight: 58)
            .accessibilityElement(children: .contain)
        }
    }
}

/// A node whose output one or more inputs take.
struct NodeSource: Identifiable, Equatable {
    let id: String
    let title: String
    let inputs: String

    static func list(of node: WorkflowNode, in workflow: WorkflowDocument, titles: [String: String]) -> [NodeSource] {
        var order: [String] = [], inputs: [String: [String]] = [:]
        for link in node.linkedUpstreamInputs where workflow.nodes[link.sourceNodeId] != nil {
            if inputs[link.sourceNodeId] == nil { order.append(link.sourceNodeId) }
            inputs[link.sourceNodeId, default: []].append(
                PortalDynamicInputs.editorLabel(key: link.inputKey, classType: node.classType, spec: nil, inputs: node.inputs)
            )
        }
        return order.map { id in
            NodeSource(id: id, title: titles[id] ?? workflow.nodes[id]?.title ?? id, inputs: (inputs[id] ?? []).joined(separator: " · "))
        }
    }
}

/// One sign per kind of node, for lists.
enum NodeGlyph {
    static func of(_ node: WorkflowNode?, schemas: [String: [String: NodeInputSchema]]) -> PortalGlyph {
        node.map { of($0, inputs: schemas[$0.classType] ?? [:]) } ?? .layers
    }

    static func of(_ node: WorkflowNode, inputs: [String: NodeInputSchema]) -> PortalGlyph {
        if PortalBypassEngine.uiOnlyClasses.contains(node.classType) { return .file }
        return NodeFace(node: node, title: node.title, schemas: inputs).glyph
    }
}
