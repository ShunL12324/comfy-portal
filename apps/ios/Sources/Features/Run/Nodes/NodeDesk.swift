import SwiftUI

/// A model input waiting for a choice.
struct RunModelTarget: Equatable {
    let node: String
    let request: ModelPickerRequest
}

struct RunUpload: Equatable {
    let node: String
    let key: String
}

/// What opens behind a control: a typed value, a long text, a list, a model, a file. It hangs on the page, so
/// a page opens one at a time.
@MainActor
@Observable
final class NodeDesk {
    var entry: NodeEntry?
    var text: NodeText?
    var choices: NodeChoices?
    var model: RunModelTarget?
    var media: NodeMediaTarget?
    fileprivate(set) var uploading: RunUpload?
}

extension AppStore {
    /// The workflow as it is being edited: the open snapshot, or the workflow itself.
    func editedWorkflow(_ id: String) -> WorkflowDocument? {
        if let session = activeRunSession, session.isSnapshotDraft, session.document.id == id { return session.document }
        return workflow(by: id)
    }
}

struct NodeSheets: ViewModifier {
    @EnvironmentObject private var store: AppStore
    @Bindable var desk: NodeDesk
    let edits: RunEdits
    let workflow: WorkflowDocument
    let server: RunServer
    /// A file that is still waiting for a confirmation takes the place of the input.
    var incoming: NodeIncoming?

    func body(content: Content) -> some View {
        content
            .sheet(item: $desk.entry) { NodeEntrySheet(entry: $0) }
            .background { Color.clear.sheet(item: $desk.text) { NodeTextPage(text: $0) } }
            .background { Color.clear.sheet(item: $desk.choices) { NodeChoiceSheet(choices: $0) } }
            .background { models }
            .background { files }
    }

    private var models: some View {
        ModelPickerSheet(
            request: desk.model?.request,
            currentValue: desk.model.map { $0.request.currentName(in: workflow.nodes[$0.node]?.inputs ?? [:]) } ?? "",
            schema: desk.model?.request.schema(in: server.schemas), connection: server.connection,
            onSelect: choose, onClose: { desk.model = nil }
        )
    }

    private var files: some View {
        Color.clear.sheet(item: $desk.media) { target in
            LibraryPickerSheet(
                target: target, connection: server.connection, classType: workflow.nodes[target.nodeId]?.classType ?? "",
                currentValue: incoming?.name(for: target) ?? workflow.nodes[target.nodeId]?.inputs[target.key]?.stringValue ?? ""
            ) { name in
                place(name, at: target)
            } onFile: { file in
                Task { await upload(file, to: target) }
            }
        }
    }

    /// The node can have changed while the list was open. A link is never replaced by a choice.
    private func choose(_ name: String) {
        edits.settle(store)
        guard let target = desk.model, let node = store.editedWorkflow(workflow.id)?.nodes[target.node],
              node.classType == target.request.classType,
              let value = target.request.applying(name, to: node.inputs[target.request.key]) else { return }
        store.updateNodeInput(workflowId: workflow.id, nodeId: node.id, inputKey: target.request.key, value: value)
        PortalHaptics.selection()
    }

    @discardableResult
    private func place(_ name: String, at target: NodeMediaTarget) -> Bool {
        if let incoming, incoming.replace(with: name, at: target) { return true }
        edits.settle(store)
        guard let node = store.editedWorkflow(workflow.id)?.nodes[target.nodeId], node.inputs[target.key]?.isLink != true else { return false }
        store.updateNodeInput(workflowId: workflow.id, nodeId: node.id, inputKey: target.key, value: .string(name))
        PortalHaptics.selection()
        return true
    }

    private func upload(_ file: NodeMediaFile, to target: NodeMediaTarget) async {
        defer { file.cleanup() }
        let kept = "The input changed. The current value was kept."
        guard let connection = server.connection, let node = store.editedWorkflow(workflow.id)?.nodes[target.nodeId],
              node.inputs[target.key]?.isLink != true else { return store.showToast(kept) }
        let upload = RunUpload(node: target.nodeId, key: target.key), session = store.activeRunSession?.id
        desk.uploading = upload
        defer { if desk.uploading == upload { desk.uploading = nil } }
        do {
            let name = try await store.comfyClient.uploadMediaFile(
                connection: connection, token: store.token(for: connection), fileURL: file.url, filename: file.name, mimeType: file.mime
            )
            // A file picked meanwhile for the same input is newer than this one.
            guard desk.uploading == upload, store.activeRunSession?.id == session,
                  store.rememberUploadedInput(name, connection: connection, classType: node.classType, key: target.key),
                  place(name, at: target) else { return store.showToast(kept) }
            PortalHaptics.success()
            store.showToast("Uploaded \(NodeMediaHelpers.displayedMediaName(name))")
        } catch {
            PortalHaptics.error()
            store.showToast("Upload failed")
        }
    }
}
