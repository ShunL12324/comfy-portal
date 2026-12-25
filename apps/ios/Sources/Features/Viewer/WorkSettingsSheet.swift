import SwiftUI

// MARK: - Everything kept with a result
// All words, all nodes as they were, and where the file came from. Only to read: changing them happens on Run.

struct WorkSettingsSheet: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let work: GalleryWork
    /// The way to the workflow leads out of the full screen.
    let onLeave: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    words
                    if let document = work.frozenWorkflow {
                        NavigationLink {
                            SavedNodesPage(document: document)
                        } label: {
                            PortalListRow(glyph: .layers, title: "All Nodes", detail: WorkflowInspectionFormatter.nodeCountLabel(document))
                        }
                        .buttonStyle(PortalRowHighlightStyle())
                        .accessibilityIdentifier("params.allNodes")
                    }
                    if store.canEditWorkSnapshotDirectly(work) {
                        Button(action: openWorkflow) {
                            PortalListRow(
                                glyph: .workflows, title: "Open Workflow", detail: work.provenance.workflowTitle, hasLine: work.frozenWorkflow != nil
                            )
                        }
                        .buttonStyle(PortalRowHighlightStyle())
                        .accessibilityIdentifier("params.details.openWorkflow")
                    }
                    PortalListHeader(title: "File")
                    values(file)
                    PortalListHeader(title: "Made by")
                    values(origin)
                }
                .padding(.bottom, PortalSpacing.xl)
            }
            .portalPage("Details")
            .toolbar { PortalSheetClose { dismiss() } }
        }
        .portalSheet(work.frozenWorkflow.map(SavedNodesPage.isSearched) == true ? .large : .half)
    }

    @ViewBuilder
    private var words: some View {
        let entries = work.frozenWorkflow.map(WorkPromptEntry.all) ?? []
        ForEach(entries) { entry in
            PortalListHeader(title: entry.title, isFirst: entry.id == entries.first?.id)
            Text(verbatim: entry.text)
                .portalFont(.callout)
                .foregroundStyle(PortalTheme.ink)
                .lineSpacing(5)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, PortalSpacing.xl)
        }
        if !entries.isEmpty { Color.clear.frame(height: PortalSpacing.md) }
    }

    private func values(_ entries: [(String, String)]) -> some View {
        ForEach(entries, id: \.0) { entry in
            PortalValueRow(label: entry.0, value: entry.1, hasLine: entry.0 != entries.first?.0)
        }
    }

    private var file: [(String, String)] {
        var rows = [("Name", work.label), ("Type", work.kind.displayName)]
        if let size = work.outputSize(at: store.persistence.mediaURL(for: work.localFilename)) {
            rows.append(("Size", "\(Int(size.width)) × \(Int(size.height))"))
        }
        let kind = (work.localFilename as NSString).pathExtension.uppercased()
        if !kind.isEmpty { rows.append(("Format", kind)) }
        let name = work.serverFilename.flatMap { $0.isEmpty ? nil : $0 } ?? work.localFilename
        rows.append(("File", NodeMediaHelpers.displayedMediaName(name)))
        return rows
    }

    private var origin: [(String, String)] {
        let from = work.provenance
        var rows = [
            ("Workflow", from.workflowTitle),
            ("Server", from.workspaceName + (from.workspaceRemoved ? " (removed)" : "")),
            ("Started by", from.origin == .agent ? "Agent" : "You"),
            ("Created", work.createdAt.formatted(date: .abbreviated, time: .shortened))
        ]
        if let id = from.outputNodeId { rows.append(("Output node", from.outputNodeTitle.map { "\($0) · #\(id)" } ?? "#\(id)")) }
        return rows
    }

    private func openWorkflow() {
        dismiss()
        onLeave()
        if store.activeWorkspaceId != work.provenance.workspaceId {
            store.switchWorkspace(to: work.provenance.workspaceId, preserveRoute: true)
        }
        store.openWorkflow(work.provenance.workflowId)
    }
}

// MARK: - Nodes of a saved workflow

private struct SavedNodesEmptyState: View {
    let hasNodes: Bool

    var body: some View {
        PortalEmptyState(
            icon: hasNodes ? .search : .workflows, title: hasNodes ? "No matches" : "No nodes",
            message: hasNodes ? "Try a node name, type or number." : nil
        )
    }
}

struct SavedNodesPage: View {
    @EnvironmentObject private var store: AppStore
    let document: WorkflowDocument
    @State private var query = ""

    static func isSearched(_ document: WorkflowDocument) -> Bool { document.nodes.count > 7 }

    var body: some View {
        let order = WorkflowNodeOrder(workflow: document)
        let matches = WorkflowInspectionFormatter.matchingNodes(document, query: query, order: order)
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(matches, id: \.self) { id in
                    NavigationLink { SavedNodePage(document: document, nodeID: id) } label: { row(id, order, isFirst: id == matches.first) }
                        .buttonStyle(PortalRowHighlightStyle())
                        .accessibilityIdentifier("saved.node.\(id)")
                }
            }
            .padding(.bottom, PortalSpacing.xl)
        }
        .overlay { if matches.isEmpty { SavedNodesEmptyState(hasNodes: !document.nodes.isEmpty) } }
        .modifier(PortalOptionalSearch(isEnabled: Self.isSearched(document), text: $query, prompt: "Name, type or #ID"))
        .portalPage("All Nodes", keepsHeight: true)
    }

    @ViewBuilder
    private func row(_ id: String, _ order: WorkflowNodeOrder, isFirst: Bool) -> some View {
        if let node = document.nodes[id] {
            let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
            let schemas = WorkflowInspectionFormatter.schemas(document, nodeId: id, store: store)
            let name = WorkflowInspectionFormatter.safeText(order.title(node))
            let isTypeHit = !term.isEmpty && !name.localizedCaseInsensitiveContains(term) && node.classType.localizedCaseInsensitiveContains(term)
            let isOff = PortalBypassEngine.bypassedBy(id, bypassed: document.bypassedNodeIDs) != nil
            PortalListRow(
                glyph: isOff ? .bypass : NodeGlyph.of(node, inputs: schemas), title: name,
                detail: isTypeHit
                    ? WorkflowInspectionFormatter.safeText(node.classType)
                    : WorkflowInspectionFormatter.nodeSubtitle(document, nodeId: id, schemas: schemas),
                query: term, isOff: isOff, hasLine: !isFirst
            )
        }
    }
}

struct SavedNodePage: View {
    @EnvironmentObject private var store: AppStore
    let document: WorkflowDocument
    let nodeID: String

    var body: some View {
        let order = WorkflowNodeOrder(workflow: document)
        let schemas = WorkflowInspectionFormatter.schemas(document, nodeId: nodeID, store: store)
        let inputs = WorkflowInspectionFormatter.readOnlyEntries(document, nodeId: nodeID, schemas: schemas, order: order)
        let title = document.nodes[nodeID].map { WorkflowInspectionFormatter.safeText(order.title($0)) } ?? ""
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                rows(inputs.filter { !$0.linked })
                let linked = inputs.filter(\.linked)
                if !linked.isEmpty {
                    PortalListHeader(title: "Connected", isFirst: linked.count == inputs.count)
                    rows(linked)
                }
            }
            .padding(.bottom, PortalSpacing.xl)
        }
        .overlay { if inputs.isEmpty { PortalEmptyState(icon: .workflows, title: "Nothing to set here") } }
        .portalPage(title)
        .navigationSubtitle(document.nodes[nodeID].flatMap { WorkflowInspectionFormatter.typeCaption($0.classType, title: title) } ?? "")
    }

    private func rows(_ items: [WorkflowInspectionFormatter.SavedInput]) -> some View {
        ForEach(items) { item in
            PortalValueRow(label: item.label, value: item.display, hasLine: item.id != items.first?.id)
                .accessibilityIdentifier("saved.input.\(item.id)")
                .contextMenu {
                    if item.value != item.display {
                        Button {
                            UIPasteboard.general.string = item.value
                            PortalHaptics.selection()
                        } label: { PortalLabel("Copy “\(item.value)”", glyph: .copy) }
                    }
                }
        }
    }
}
