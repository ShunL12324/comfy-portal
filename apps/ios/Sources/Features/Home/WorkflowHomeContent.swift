import Foundation

/// What the Workflows page shows. Input is the visible, pin-ordered collection of one server. Search still
/// includes the featured item.
struct WorkflowHomeContent {
    let featured: WorkflowDocument?
    let isLastOpened: Bool
    let rows: [WorkflowDocument]
    let isSearching: Bool

    init(workflows: [WorkflowDocument], recentWorkflowId: String?, query: String = "") {
        let recent = recentWorkflowId.flatMap { id in workflows.first { $0.id == id } }
        let cover = recent ?? workflows.first
        featured = cover
        isLastOpened = recent != nil
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        isSearching = !term.isEmpty
        if term.isEmpty {
            rows = workflows.filter { $0.id != cover?.id }
        } else {
            rows = workflows
                .filter { $0.title.localizedStandardContains(term) || $0.mainModelName?.localizedStandardContains(term) == true }
                .sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        }
    }
}

extension WorkflowDocument {
    private static let modelInputs = ["unet_name", "ckpt_name", "model_name", "diffusion_model", "checkpoint"]

    /// The main model by its readable name. A server list has many workflows, so only loaders are looked at.
    var mainModelName: String? {
        let loaders = nodes.filter { _, node in Self.modelInputs.contains { node.inputs[$0] != nil } }
        guard !loaders.isEmpty else { return nil }
        let order = loaders.keys.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
        for key in Self.modelInputs {
            for id in order where PortalBypassEngine.bypassedBy(id, bypassed: bypassedNodeIDs) == nil {
                guard let node = loaders[id], let raw = node.inputs[key]?.stringValue,
                      !NodeModelHelpers.isNoneModelValue(raw),
                      !PortalDynamicInputs.isSensitiveField(
                          classType: node.classType, key: key, schema: nil, value: node.inputs[key]
                      ) else { continue }
                let name = HaloRunWorkbenchLogic.prettyModelBadgeLabel(raw)
                if !name.isEmpty { return name }
            }
        }
        return nil
    }

    /// The line under a title: "Flux 1 Dev · 14 nodes".
    var listSubtitle: String {
        let count = nodes.count == 1 ? "1 node" : "\(nodes.count) nodes"
        return mainModelName.map { "\($0) · \(count)" } ?? count
    }
}
