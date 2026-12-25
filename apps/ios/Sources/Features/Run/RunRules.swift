import SwiftUI

// MARK: - What Run knows about a workflow

enum HaloRunWorkbenchLogic {
    /// Display the main model in the navigation subtitle.
    static func inferredModelBadge(
        for workflow: WorkflowDocument, allSchemas: [String: [String: NodeInputSchema]] = [:],
        nodeOrder: [String]? = nil
    ) -> (icon: PortalGlyph, label: String) {
        let order = nodeOrder ?? workflow.orderedNodeIDs
        let classes = order.compactMap { nid -> String? in
            guard PortalBypassEngine.bypassedBy(nid, bypassed: workflow.bypassedNodeIDs) == nil else { return nil }
            return workflow.nodes[nid]?.classType
        }
        func has(_ names: String...) -> Bool {
            classes.contains { type in names.contains { type.localizedCaseInsensitiveContains($0) } }
        }
        // "PreviewAny" has the letters of "wan" in it, but not the name.
        let isVideo = has("videocombine", "savevideo") || classes.contains { $0.contains("Wan") || $0.contains("WAN") || $0.hasPrefix("wan") }
        let isAudio = !isVideo && has("saveaudio", "previewaudio") && !has("saveimage", "previewimage")
        let fallbackIcon: PortalGlyph = isVideo ? .video : isAudio ? .audio : .assets

        let modelPriorityKeys = ["unet_name", "ckpt_name", "model_name", "diffusion_model", "checkpoint"]
        for key in modelPriorityKeys {
            for nid in order {
                guard let node = workflow.nodes[nid], PortalBypassEngine.bypassedBy(nid, bypassed: workflow.bypassedNodeIDs) == nil else { continue }
                if let raw = node.inputs[key]?.stringValue,
                   allSchemas[node.classType]?[key]?.hidden != true,
                   !PortalDynamicInputs.isSensitiveField(classType: node.classType, key: key, schema: allSchemas[node.classType]?[key], value: node.inputs[key]),
                   !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                   !NodeModelHelpers.isNoneModelValue(raw) {
                    let pretty = prettyModelBadgeLabel(raw)
                    if !pretty.isEmpty {
                        return (fallbackIcon, pretty)
                    }
                }
            }
        }
        return (fallbackIcon, isVideo ? "Video" : isAudio ? "Audio" : "Image")
    }

    static func prettyModelBadgeLabel(_ raw: String) -> String {
        let base = NodeModelHelpers.splitModelLabel(raw).label
        // A descriptor after a spaced separator is often a credit or a
        // training note. Keep the actual model and version as the subtitle.
        // UIKit knows the available width, including rotation and iPad.
        let name = NodeModelHelpers.displayStem(base)
        let primary = [" · ", " — ", " | "].reduce(name) { value, separator in
            guard let range = value.range(of: separator), range.lowerBound != value.startIndex else { return value }
            return String(value[..<range.lowerBound])
        }
        return primary.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func generateButtonTitle(isSubmitting: Bool, isWorkflowBusy: Bool) -> String {
        if isSubmitting { return "Submitting" }
        return isWorkflowBusy ? "Queue" : "Generate"
    }

    /// Strict `rules/node-pin-design.md` rule: never show raw `#id` at rest; show `#id` ONLY when search explicitly hits node ID.
    static func shouldShowNodeIdBadge(nodeId: String, searchQuery: String) -> Bool {
        let trimmed = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        let normalized = trimmed.hasPrefix("#") ? String(trimmed.dropFirst()) : trimmed
        guard !normalized.isEmpty else { return false }
        return nodeId.caseInsensitiveCompare(normalized) == .orderedSame
    }

    /// Filters workflow node IDs by title, classType, or raw `#id` (strip leading `#`).
    static func filteredNodeIDs(
        in workflow: WorkflowDocument, query: String, orderedIDs: [String]? = nil,
        titles: [String: String] = [:], groupNames: [String: String] = [:]
    ) -> [String] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalized = trimmed.hasPrefix("#") ? String(trimmed.dropFirst()) : trimmed
        let order = orderedIDs ?? workflow.orderedNodeIDs
        guard !normalized.isEmpty else { return order }
        if trimmed.hasPrefix("#") {
            if workflow.nodes[normalized] != nil { return [normalized] }
            return order.filter { $0.hasPrefix(normalized) }
        }
        return order.filter { id in
            guard let n = workflow.nodes[id] else { return false }
            return (titles[id] ?? n.title).localizedCaseInsensitiveContains(normalized)
                || groupNames[id]?.localizedCaseInsensitiveContains(normalized) == true
                || n.classType.localizedCaseInsensitiveContains(normalized)
                || id.localizedCaseInsensitiveContains(normalized)
        }
    }

    /// Resolves clean reset baseline values for `NodeDetailEditorHost` `Reset` button.
    static func resetBaselineValues(
        for nodeId: String,
        in workflow: WorkflowDocument,
        fallbackInitial: [String: NodeValue]
    ) -> [String: NodeValue] {
        if let serverBase = workflow.serverSync?.base?.nodes[nodeId] {
            return serverBase.inputs
        }
        return fallbackInitial
    }

    /// Detects non-bypassed media loader nodes whose referenced file is missing from server object_info + assets cache.
    static func missingMediaIssues(
        in workflow: WorkflowDocument,
        allSchemas: [String: [String: NodeInputSchema]],
        cachedAssets: [ServerAssetItem],
        nodeOrder: [String]? = nil
    ) -> [(nodeId: String, nodeTitle: String, inputKey: String, filename: String)] {
        var issues: [(String, String, String, String)] = []
        guard !allSchemas.isEmpty else { return [] }
        for nid in nodeOrder ?? workflow.orderedNodeIDs {
            guard let node = workflow.nodes[nid], let classSchemas = allSchemas[node.classType],
                  !classSchemas.isEmpty,
                  PortalBypassEngine.bypassedBy(nid, bypassed: workflow.bypassedNodeIDs) == nil else { continue }
            for key in node.orderedInputKeys(includeLinks: false) {
                guard let value = node.inputs[key], case .string(let raw) = value,
                      let spec = PortalDynamicInputs.resolveInputSpec(classSchemas: classSchemas, key: key, inputs: node.inputs),
                      !spec.hidden, !spec.options.isEmpty,
                      let desc = NodeMediaHelpers.mediaDescriptor(for: node, key: key, schema: spec),
                      !PortalDynamicInputs.isSensitiveField(classType: node.classType, key: key, schema: spec, value: value)
                else { continue }
                // Only consult the asset index for a path missing from object_info.
                // Large server file lists never need to be merged just to test one path.
                let state = NodeMediaHelpers.mediaFieldState(
                    value: raw, emptyValue: desc.emptyValue, serverFiles: spec.options, isUploading: false
                )
                if case .missing(let filename) = state,
                   !cachedAssets.contains(where: { $0.kind.nodeMediaKind == desc.kind && $0.loaderPath == filename }) {
                    issues.append((nid, node.title, key, filename))
                }
            }
        }
        return issues
    }
}

struct RunInputIndex {
    struct Card: Identifiable {
        let node: WorkflowNode
        let title: String
        var id: String { node.id }
    }

    let cards: [Card]
    let nodes: WorkflowNodeOrder
    let model: String
    let missing: [(nodeId: String, nodeTitle: String, inputKey: String, filename: String)]

    init(workflow: WorkflowDocument, schemas: [String: [String: NodeInputSchema]], assets: [ServerAssetItem]) {
        let names = WorkflowNodeOrder(workflow: workflow)
        nodes = names
        let order = names.ids
        model = HaloRunWorkbenchLogic.inferredModelBadge(
            for: workflow, allSchemas: schemas, nodeOrder: order
        ).label
        missing = HaloRunWorkbenchLogic.missingMediaIssues(
            in: workflow, allSchemas: schemas, cachedAssets: assets, nodeOrder: order
        )
        var seen = Set<String>()
        cards = workflow.pinnedNodeIDs.compactMap { id in
            guard let node = workflow.nodes[id], seen.insert(id).inserted else { return nil }
            return Card(node: node, title: names.title(node))
        }
    }
}

/// Results of one workflow on one server, newest first. The stage, the history sheet and the full-screen
/// viewer show the same sequence.
enum RunPreviewSequence {
    static func works(in gallery: [GalleryWork], workspaceID: String, workflowID: String) -> [GalleryWork] {
        gallery.filter { $0.provenance.workspaceId == workspaceID && $0.provenance.workflowId == workflowID }
    }
}
