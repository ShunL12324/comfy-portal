import SwiftUI

/// Where a file from another app turns up. A workflow goes straight on to the form that names it. A picture
/// asks which input it is meant for, and is kept there only once that input's page has confirmed it.
struct SharedFileHost: View {
    @EnvironmentObject private var store: AppStore
    /// What was decided on the sheet. It happens when the sheet has gone: the next one would be dropped.
    @State private var next: SharedFileStep?
    @State private var problem: Problem?

    private struct Problem { let file: String, text: String }
    private struct Reading: Equatable { let file: String, server: String }

    /// The form of a server or of a workflow takes the place of this sheet. The file waits.
    private var file: PendingSharedImport? {
        store.showConnectSheet || store.activeWorkflowReview != nil ? nil : store.pendingSharedImport
    }

    private var reading: Reading? {
        guard let file, !file.isImage, !file.isUnsupported, problem?.file != file.id,
              let server = store.activeWorkspace ?? store.workspaces.first else { return nil }
        return Reading(file: file.id, server: server.id)
    }

    private var shown: Binding<PendingSharedImport?> {
        Binding(
            get: { next == nil && reading == nil ? file : nil },
            set: { if $0 == nil, next == nil, reading == nil, file != nil { store.cancelPendingShareImport() } }
        )
    }

    var body: some View {
        let reading = reading
        Color.clear
            .frame(width: 0, height: 0)
            .sheet(item: shown, onDismiss: goOn) { file in
                SharedFileSheet(file: file, problem: problem?.file == file.id ? problem?.text : nil) { next = $0 }
            }
            .task(id: reading) {
                guard let reading, store.pendingSharedImport?.id == reading.file else { return }
                let result = await store.beginReviewPendingSharedWorkflow(targetWorkspaceId: reading.server)
                if case .failure(let error) = result, !Task.isCancelled, store.pendingSharedImport?.id == reading.file {
                    problem = Problem(file: reading.file, text: error.localizedDescription)
                }
            }
    }

    private func goOn() {
        guard let step = next else { return }
        defer { next = nil }
        guard let file = store.pendingSharedImport else { return }
        switch step {
        case .addServer:
            store.editingWorkspaceId = nil
            store.showConnectSheet = true
        case .use(let target, let connection):
            let now = store.workspaces.first { $0.id == target.workspaceId }.flatMap { store.connection(for: $0) }
            let workflow = store.workflow(by: target.workflow.id)
            guard now?.id == connection.id, now?.revision == connection.revision, workflow?.isHidden == false,
                  workflow?.nodes[target.node.id] == target.node,
                  store.openPendingMediaInWorkflow(
                    workspaceId: target.workspaceId, workflowId: target.workflow.id, targetNodeId: target.node.id, targetInputKey: target.inputKey
                  ) else {
                problem = Problem(file: file.id, text: "The server or the workflow has changed. Choose again.")
                return
            }
        }
    }
}

private enum SharedFileStep {
    case addServer
    case use(ServerAssetWorkflowTarget, on: ServerConnection)
}

private struct SharedFileSheet: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let file: PendingSharedImport
    let problem: String?
    let onNext: (SharedFileStep) -> Void

    var body: some View {
        NavigationStack {
            page.toolbar { PortalSheetClose { dismiss() } }
        }
        .portalSheet()
    }

    @ViewBuilder
    private var page: some View {
        if file.isUnsupported || (!file.isImage && problem != nil) {
            PortalPage(file.isUnsupported ? "Open File" : "Add Workflow") {
                SharedFileRow(file: file)
                PortalFormProblem(message: problem ?? "Only pictures and workflow files in JSON format can be opened here.")
                    .accessibilityIdentifier("share.issue")
            }
        } else if store.workspaces.isEmpty {
            PortalPage(file.isImage ? "Use in Workflow" : "Add Workflow") {
                SharedFileRow(file: file)
                PortalNote(text: "Add a server first. The file waits here.")
            } foot: {
                PortalCommitButton(title: "Add Server") { onNext(.addServer) }.accessibilityIdentifier("share.accept")
            }
        } else {
            SharedPictureInputs(file: file, problem: problem) { onNext(.use($0, on: $1)) }
        }
    }
}

private struct SharedFileRow: View {
    let file: PendingSharedImport

    var body: some View {
        PortalListRow(
            title: file.filename, detail: file.data.isEmpty ? file.ext.uppercased() : file.data.count.formatted(.byteCount(style: .file)),
            size: file.isImage ? .hero : .row
        ) {
            if file.isImage {
                PortalAsyncDataImage(
                    data: file.data, cacheKey: "incoming-share::\(file.id)", maxPixelSize: PortalImageCache.Preset.gridThumbnail
                ) { Color.clear }
            } else {
                PortalIcon(file.isUnsupported ? .file : .fileJson, size: .md, color: PortalTheme.ink2)
            }
        } trailing: { EmptyView() }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - The input it is meant for

/// Recent workflows first, and the inputs of one in the order of its graph.
struct WorkflowInputGroup: Identifiable {
    let workflow: WorkflowDocument
    var inputs: [ServerAssetWorkflowTarget]
    var id: String { workflow.id }

    static func matching(_ targets: [ServerAssetWorkflowTarget], query: String) -> [Self] {
        var groups: [Self] = []
        var positions: [String: Int] = [:]
        for target in targets where target.matches(query) {
            let id = target.workflow.id
            if let position = positions[id] {
                groups[position].inputs.append(target)
            } else {
                positions[id] = groups.count
                groups.append(Self(workflow: target.workflow, inputs: [target]))
            }
        }
        return groups
    }
}

private struct SharedPictureInputs: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let file: PendingSharedImport
    let problem: String?
    let onChoose: (ServerAssetWorkflowTarget, ServerConnection) -> Void
    @State private var serverID: String?
    @State private var query = ""

    private var server: Workspace? {
        serverID.flatMap { id in store.workspaces.first { $0.id == id } } ?? store.activeWorkspace ?? store.workspaces.first
    }

    private func targets(on server: Workspace?) -> [ServerAssetWorkflowTarget] {
        guard let server else { return [] }
        return store.workflows(in: server.id).flatMap { workflow in
            NodeMediaHelpers.compatibleMediaTargets(in: workflow, kind: .image).map { node, key in
                ServerAssetWorkflowTarget(workspaceId: server.id, workflow: workflow, node: node, inputKey: key)
            }
        }
    }

    /// The input that was set up for shared pictures has gone.
    private var notice: String? {
        problem ?? (file.sourceStale ? "The input saved for shared pictures is no longer there. Choose another one." : nil)
    }

    var body: some View {
        let server = server
        let targets = targets(on: server)
        let groups = WorkflowInputGroup.matching(targets, query: query)
        let isSearching = !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if !isSearching {
                    SharedFileRow(file: file)
                    if let notice { PortalFormProblem(message: notice).accessibilityIdentifier("share.issue") }
                    if store.workspaces.count > 1 { serverRow(server) }
                    if !targets.isEmpty { PortalListHeader(title: "Choose an input") }
                }
                ForEach(groups) { rows($0, connection: store.connection(for: server)) }
                if groups.isEmpty { nothing(isSearching) }
            }
            .animation(PortalMotion.unfold.animation(reduceMotion), value: isSearching)
        }
        .modifier(PortalOptionalSearch(isEnabled: targets.count > 7, text: $query, prompt: "Workflow, node or #ID"))
        .portalPage("Use in Workflow", keepsHeight: true)
    }

    private func serverRow(_ server: Workspace?) -> some View {
        PortalRowMenu {
            ForEach(store.workspaces) { choice in
                PortalMenuChoice(title: choice.name, isOn: choice.id == server?.id) {
                    serverID = choice.id
                    query = ""
                }
            }
        } row: {
            PortalChoiceRow(label: "Server", value: server?.name ?? "", glyph: .chevronDown)
        }
        .accessibilityIdentifier("share.choice.connection")
    }

    /// A workflow with one input is one row. One with several stands above its inputs.
    @ViewBuilder
    private func rows(_ group: WorkflowInputGroup, connection: ServerConnection?) -> some View {
        if group.inputs.count == 1, let only = group.inputs.first {
            button(only, connection) {
                PortalListRow(title: group.workflow.title, detail: only.inputDescription, query: query, thumb: { cover(group.workflow) }) {
                    PortalListChevron()
                }
            }
        } else {
            PortalListRow(
                title: group.workflow.title, detail: "\(group.inputs.count) inputs", query: query, thumb: { cover(group.workflow) }
            ) { EmptyView() }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            ForEach(group.inputs) { target in
                button(target, connection) {
                    PortalListRow(
                        title: target.nodeLabel, detail: target.inputMetadata, query: query, hasLine: true, leadWidth: PortalThumbSize.row.width,
                        lead: { Color.clear.frame(width: PortalThumbSize.row.width, height: 1) }, trailing: { PortalListChevron() }
                    )
                }
            }
        }
    }

    private func button<Row: View>(
        _ target: ServerAssetWorkflowTarget, _ connection: ServerConnection?, @ViewBuilder row: () -> Row
    ) -> some View {
        Button {
            guard let connection else { return }
            PortalKeyboardHelper.dismiss()
            PortalHaptics.selection()
            onChoose(target, connection)
        } label: { row() }
        .buttonStyle(PortalRowHighlightStyle())
        .disabled(connection == nil)
        .accessibilityLabel("\(target.workflow.title), \(target.inputDescription)")
        .accessibilityIdentifier("share.input.\(target.workflow.id).\(target.node.id).\(target.inputKey)")
    }

    private func cover(_ workflow: WorkflowDocument) -> some View {
        PortalLocalImage(
            fileURL: store.latestCoverURL(for: workflow), maxPixelSize: PortalImageCache.Preset.microThumbnail,
            coverSeed: workflow.id, coverKind: .infer(workflow)
        )
    }

    private func nothing(_ isSearching: Bool) -> some View {
        PortalEmptyState(
            icon: isSearching ? .search : .workflows, title: isSearching ? "No matches" : "No picture inputs",
            message: isSearching ? "Try a workflow name or a node ID." : "No workflow on this server takes a picture."
        )
        .frame(maxWidth: .infinity)
        .padding(.vertical, PortalSpacing.xl)
    }
}
