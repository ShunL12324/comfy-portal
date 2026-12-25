import Foundation

/// Materialise group membership once per workflow change, outside the search text's view.
struct RunNodeDirectory {
    let order: WorkflowNodeOrder
    let groups: [WorkflowNodeGroup]
    let groupNames: [String: String]
    let pinned: Set<String>
    let bypassed: [String: String]

    init(_ workflow: WorkflowDocument, order: WorkflowNodeOrder) {
        self.order = order
        pinned = Set(workflow.pinnedNodeIDs.filter { workflow.nodes[$0] != nil })
        var owners: [String: String] = [:]
        if !workflow.bypassedNodeIDs.isEmpty {
            for id in order.ids {
                if let owner = PortalBypassEngine.bypassedBy(id, bypassed: workflow.bypassedNodeIDs) { owners[id] = owner }
            }
        }
        bypassed = owners
        var sections = workflow.resolveNodeGroups(in: order.ids)
        let unnamed = sections.indices.filter { index in
            let section = sections[index]
            guard section.isSubgraph, section.id.hasPrefix("subgraph-") else { return false }
            let prefix = section.id.dropFirst("subgraph-".count)
            return section.title == "Subgraph #\(prefix)" || section.title == "Subgraph \(prefix)"
        }
        for (number, index) in unnamed.enumerated() {
            sections[index].title = unnamed.count == 1 ? "Subgraph" : "Subgraph · \(number + 1)"
        }
        groups = sections
        var titles: [String: String] = [:]
        for section in sections where section.id != "ungrouped" {
            for id in section.nodeIDs { titles[id] = section.title }
        }
        groupNames = titles
    }
}
