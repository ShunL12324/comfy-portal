import SwiftUI

/// All nodes of the open workflow, and the page of each. The list keeps its search, its filter and its place
/// while a node is open.
struct NodesSheet: View {
    @EnvironmentObject private var store: AppStore

    let isPresented: Bool
    let workflow: WorkflowDocument
    let names: WorkflowNodeOrder
    let session: RunSessionDraft
    let server: RunServer
    /// Opens with the page of this node instead of the list.
    var node: String?
    let onClose: () -> Void

    @State private var path: [String] = []

    private struct Root: Identifiable {
        let node: String?
        var id: String { node.map { "node/\($0)" } ?? "all" }
    }

    var body: some View {
        Color.clear
            .sheet(item: Binding(
                get: { isPresented ? Root(node: node) : nil }, set: { if $0 == nil { onClose() } }
            ), onDismiss: { path.removeAll() }) { root in
                NavigationStack(path: $path) {
                    Group {
                        if let id = root.node { page(id, isRoot: true) } else {
                            NodeList(
                                workflow: workflow, names: names, directory: RunNodeDirectory(workflow, order: names), server: server,
                                open: { path.append($0) }, close: onClose
                            )
                        }
                    }
                    .navigationDestination(for: String.self) { page($0, isRoot: false) }
                }
                .portalSheet(.large)
            }
    }

    private func page(_ id: String, isRoot: Bool) -> some View {
        NodePage(
            nodeID: id, workflow: workflow, titles: names.titles, session: session, server: server,
            order: isRoot && (session.pendingSharedImageDeliveryId != nil || session.preselectedServerMedia != nil)
                ? .init(delivery: session.pendingSharedImageDeliveryId, file: session.preselectedServerMedia) : nil,
            isRoot: isRoot, open: { open($0, from: id) }, close: onClose
        )
    }

    /// Walking the graph never stacks a node twice: one that is already open is gone back to.
    private func open(_ next: String, from current: String) {
        guard next != current else { return }
        if next == node {
            path.removeAll()
        } else if let index = path.firstIndex(of: next) {
            path.removeLast(path.count - index - 1)
        } else {
            path.append(next)
        }
    }
}

/// The graph as a list, in its own groups.
private struct NodeList: View {
    @EnvironmentObject private var store: AppStore

    let workflow: WorkflowDocument
    let names: WorkflowNodeOrder
    /// Built once per change of the workflow, not for every letter of a search.
    let directory: RunNodeDirectory
    let server: RunServer
    let open: (String) -> Void
    let close: () -> Void

    @State private var query = ""
    @State private var filter = Filter.all
    /// A node taken off Run and put back at once returns to its place.
    @State private var places: [String: Int] = [:]

    private enum Filter: String, CaseIterable { case all = "All", pinned = "Pinned", bypassed = "Bypassed" }

    var body: some View {
        let sections = sections
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(Array(sections.enumerated()), id: \.element.id) { index, section in
                    if section.id != "ungrouped" || sections.count > 1 { header(section, isFirst: index == 0) }
                    ForEach(Array(section.nodeIDs.enumerated()), id: \.element) { place, id in
                        if let node = workflow.nodes[id] { row(node, hasLine: place > 0) }
                    }
                }
            }
            .padding(.bottom, PortalSpacing.xl)
        }
        .overlay { if sections.isEmpty { empty } }
        .portalPageHead { tools }
        .portalPage("All Nodes", keepsHeight: true)
        .toolbar { PortalSheetClose(action: close) }
    }

    // MARK: Search and filter

    private var tools: some View {
        VStack(spacing: PortalSpacing.xxs) {
            PortalSearchField(placeholder: "Search nodes or groups", text: $query)
            PortalChips(selection: $filter, choices: Filter.allCases.map { .init(value: $0, title: $0.rawValue, count: count($0)) })
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("nodes.summary")
        }
    }

    private func count(_ filter: Filter) -> Int {
        switch filter {
        case .all: return workflow.nodes.count
        case .pinned: return directory.pinned.count
        case .bypassed: return directory.bypassed.count
        }
    }

    private var sections: [WorkflowNodeGroup] {
        let found = Set(HaloRunWorkbenchLogic.filteredNodeIDs(
            in: workflow, query: query, orderedIDs: names.ids, titles: names.titles, groupNames: directory.groupNames
        ))
        return directory.groups.compactMap { group in
            var group = group
            group.nodeIDs = group.nodeIDs.filter { id in
                guard found.contains(id) else { return false }
                switch filter {
                case .all: return true
                case .pinned: return directory.pinned.contains(id)
                case .bypassed: return directory.bypassed[id] != nil
                }
            }
            return group.nodeIDs.isEmpty ? nil : group
        }
    }

    @ViewBuilder
    private var empty: some View {
        if !query.trimmingCharacters(in: .whitespaces).isEmpty {
            PortalEmptyState(icon: .search, title: "No matches", message: "Try a node, group or file name.")
        } else if filter == .pinned {
            PortalEmptyState(icon: .pin, title: "No pinned nodes", message: "Tap a pin in All to keep that node on Run.")
        } else if filter == .bypassed {
            PortalEmptyState(icon: .bypass, title: "No bypassed nodes", message: "All nodes are enabled.")
        } else {
            PortalEmptyState(icon: .layers, title: "No nodes", message: "This workflow has no editable nodes.")
        }
    }

    // MARK: Rows

    /// A subgraph is switched on and off as a whole.
    private func header(_ group: WorkflowNodeGroup, isFirst: Bool) -> some View {
        let prefix = group.subgraphPrefix
        let owner = prefix.flatMap { PortalBypassEngine.bypassedBy($0, bypassed: workflow.bypassedNodeIDs) }
        return PortalListHeader(title: owner == nil ? group.title : "\(group.title) · Bypassed", isFirst: isFirst)
            .overlay(alignment: .bottomTrailing) {
                if let prefix {
                    Button { toggle(owner ?? prefix) } label: {
                        PortalIcon(owner == nil ? .bypass : .play, size: .sm, color: PortalTheme.ink2)
                            .frame(width: PortalChrome.control, height: PortalChrome.control)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(PortalPressStyle(scale: 0.86))
                    .padding(.trailing, 11)
                    .offset(y: 8)
                    .accessibilityLabel(owner == nil ? "Bypass \(group.title)" : "Enable \(owner == prefix ? group.title : "parent subgraph")")
                    .accessibilityIdentifier("nodes.subgraph.bypass.\(prefix)")
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("nodes.group.\(group.id)")
    }

    private func row(_ node: WorkflowNode, hasLine: Bool) -> some View {
        let id = node.id, title = names.title(node), isPinned = directory.pinned.contains(id), owner = directory.bypassed[id]
        return Button { open(id) } label: {
            PortalListRow(
                glyph: NodeGlyph.of(node, schemas: server.schemas), title: title, detail: detail(node, owner: owner),
                query: query.trimmingCharacters(in: .whitespacesAndNewlines), isOff: owner != nil, hasLine: hasLine
            ) {
                Color.clear.frame(width: PortalSpacing.xl, height: 1)
            }
        }
        .buttonStyle(PortalRowHighlightStyle())
        .accessibilityHint("Edit inputs")
        .accessibilityIdentifier("nodes.row.\(id)")
        .contextMenu {
            Button { open(id) } label: { PortalLabel("Edit Node", glyph: .sliders) }
            if !PortalBypassEngine.uiOnlyClasses.contains(node.classType) {
                Button { toggle(owner ?? id) } label: {
                    PortalLabel(
                        owner == nil ? "Bypass Node" : owner == id ? "Enable Node" : "Enable Parent Subgraph", glyph: owner == nil ? .bypass : .play
                    )
                }
            }
            Button { pin(id, isPinned: isPinned) } label: {
                PortalLabel(isPinned ? "Unpin from Run" : "Pin to Run", glyph: isPinned ? .pinOff : .pin)
            }
        }
        .overlay(alignment: .trailing) {
            NodePinButton(isPinned: isPinned) { pin(id, isPinned: isPinned) }
                .padding(.trailing, 11)
                .accessibilityLabel(isPinned ? "Unpin \(title)" : "Pin \(title)")
                .accessibilityAddTraits(isPinned ? .isSelected : [])
                .accessibilityIdentifier("nodes.pin.\(id)")
        }
    }

    private func detail(_ node: WorkflowNode, owner: String?) -> String {
        if PortalBypassEngine.uiOnlyClasses.contains(node.classType) { return "Note" }
        let query = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if HaloRunWorkbenchLogic.shouldShowNodeIdBadge(nodeId: node.id, searchQuery: query) { return "#\(node.id)" }
        if let owner { return owner == node.id ? "Bypassed" : "Its subgraph is off" }
        if !query.isEmpty, !node.title.localizedCaseInsensitiveContains(query), node.classType.localizedCaseInsensitiveContains(query) {
            return node.classType
        }
        return node.inputSummary(schemas: server.schemas[node.classType] ?? [:])
    }

    // MARK: Changes

    private func toggle(_ id: String) {
        PortalHaptics.selection()
        store.toggleBypassNode(workflowId: workflow.id, nodeId: id)
    }

    private func pin(_ id: String, isPinned: Bool) {
        PortalHaptics.selection()
        if isPinned {
            places[id] = store.unpinNode(workflowId: workflow.id, nodeId: id)
        } else {
            store.pinNode(workflowId: workflow.id, nodeId: id, at: places.removeValue(forKey: id))
        }
    }
}

private struct NodePinButton: View {
    let isPinned: Bool
    let action: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pop = PortalSpringValue(1, PortalMotion.pop)

    var body: some View {
        Button {
            action()
            if !reduceMotion { pop.to(1, PortalMotion.pop, velocity: isPinned ? -3 : 5) }
        } label: {
            PortalIcon(.pin, size: .md, color: isPinned ? PortalTheme.ink : PortalTheme.ink3, isSelected: isPinned)
                .scaleEffect(pop.value)
                .frame(width: PortalChrome.control, height: PortalChrome.control)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

private extension WorkflowNodeGroup {
    /// The number that all nodes of a subgraph start with.
    var subgraphPrefix: String? {
        guard isSubgraph else { return nil }
        if id.hasPrefix("subgraph-") { return String(id.dropFirst("subgraph-".count)) }
        return nodeIDs.first.flatMap { first in first.firstIndex(of: ":").map { String(first[..<$0]) } }
    }
}
