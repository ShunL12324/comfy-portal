import SwiftUI
import UniformTypeIdentifiers

/// A picture that arrives from another app, or a file chosen on another page. It stands in its input for one
/// look and is kept only when it is confirmed.
@MainActor
@Observable
final class NodeIncoming {
    struct Order: Equatable {
        var delivery: String?
        var file: PreselectedServerMedia?
    }

    private(set) var key: String?
    private(set) var name: String?
    private(set) var isUploading = false
    private(set) var hasFailed = false
    @ObservationIgnored private var claimed: String?
    @ObservationIgnored private var parcel: StagedSharedMediaDelivery?

    var isWaiting: Bool { key != nil }
    var isReady: Bool { name != nil && !isUploading }

    func name(for target: NodeMediaTarget) -> String? { target.key == key ? name : nil }

    /// Another file picked for the same input still waits for the confirmation.
    func replace(with name: String, at target: NodeMediaTarget) -> Bool {
        guard target.key == key else { return false }
        take(name, for: target.key)
        return true
    }

    private func take(_ name: String, for key: String) {
        (self.key, self.name) = (key, name)
        isUploading = false
        hasFailed = false
    }

    func claim(_ order: Order, node: String, workflow: WorkflowDocument, connection: ServerConnection?, store: AppStore) {
        guard !isUploading else { return }
        let file = order.file.flatMap { $0.nodeId == node && !$0.filename.isEmpty ? $0 : nil }
        if let id = order.delivery, claimed != id {
            claimed = id
            if !store.wasSharedMediaDeliveryConsumed(id) {
                guard let delivery = store.consumeSharedMediaDelivery(
                    id: id, workspaceId: workflow.workspaceId, workflowId: workflow.id, targetNodeId: node
                ) else {
                    if let file { take(file.filename, for: file.inputKey) } else { store.showToast("Image share expired. Share the image again.") }
                    return
                }
                if let name = delivery.preuploadedServerFilename, !name.isEmpty {
                    store.finishSharedMediaDelivery(id)
                    take(name, for: delivery.targetInputKey)
                } else {
                    parcel = delivery
                    send(connection, classType: workflow.nodes[node]?.classType, store: store)
                }
                return
            }
        }
        // The page can be built again after the file was handed over.
        if !isWaiting, let file { take(file.filename, for: file.inputKey) }
    }

    func send(_ connection: ServerConnection?, classType: String?, store: AppStore) {
        guard let parcel, !isUploading else { return }
        key = parcel.targetInputKey
        name = nil
        hasFailed = false
        guard let connection else {
            hasFailed = true
            return
        }
        isUploading = true
        Task {
            let file = await Self.staged(parcel)
            defer { file?.cleanup() }
            var sent: String?
            if let file {
                sent = try? await store.comfyClient.uploadMediaFile(
                    connection: connection, token: store.token(for: connection), fileURL: file.url, filename: file.name, mimeType: file.mime
                )
            }
            isUploading = false
            guard let sent else {
                hasFailed = true
                return
            }
            let isCurrent = store.isSharedMediaDeliveryCurrent(parcel.id)
            store.finishSharedMediaDelivery(parcel.id)
            self.parcel = nil
            guard isCurrent, let classType, store.rememberUploadedInput(sent, connection: connection, classType: classType, key: parcel.targetInputKey) else {
                key = nil
                store.showToast("The input changed. The current value was kept.")
                return
            }
            take(sent, for: parcel.targetInputKey)
            if await store.refreshObjectInfo(for: connection.id) {
                store.rememberUploadedInput(sent, connection: connection, classType: classType, key: parcel.targetInputKey)
            }
        }
    }

    private static func staged(_ parcel: StagedSharedMediaDelivery) async -> NodeMediaFile? {
        await Task.detached(priority: .userInitiated) {
            if parcel.mediaKind == .image { return try? NodeMediaFile.image(data: parcel.data, name: parcel.filename) }
            let ext = (parcel.filename as NSString).pathExtension
            return try? NodeMediaFile.staged(parcel.data, name: parcel.filename, ext: ext.isEmpty ? parcel.mediaKind.defaultExt : ext, kind: parcel.mediaKind)
        }.value
    }
}
