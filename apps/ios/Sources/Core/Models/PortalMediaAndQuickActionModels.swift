import Foundation

// MARK: - Quick Action (Share-to-Node Shortcut)

/// Single active Quick Action binding incoming shared images to a specific image-loader node.
/// Ports `src/features/quick-action/types.ts` and `quick-action-store.ts`.
/// `connectionRevision` acts as the destination revision guard (legacy `tokenSlot`):
/// changing the server address or token invalidates the saved shortcut until re-enabled.
struct QuickAction: Identifiable, Codable, Hashable {
    let id: String
    var name: String
    var workspaceId: String
    var connectionId: String
    var connectionRevision: Int
    var workflowId: String
    var targetNodeId: String
    var createdAt: Date
}

// MARK: - Server Model Catalogue Entry (Folder Scan + Preview Cache)

/// One model file discovered via `/experiment/models/{folder}` with optional cached preview image.
/// Ports `Model` in `src/features/server/types.ts` and `server-sync.ts`.
struct ServerModelEntry: Identifiable, Codable, Hashable {
    var id: String { "\(folder)::\(name)" }
    let folder: String
    let name: String
    let pathIndex: Int
    var hasPreview: Bool
    var previewFilename: String?
}

// MARK: - Single-Use Shared Media Handoff (In-Memory Only)

/// Opaque, single-use in-memory handoff for delivering a shared image (from Photos/Files/Quick Action)
/// or a local Gallery work (`Use in workflow`) into a specific node editor draft.
/// Never auto-generates; leaves the uploaded filename in the node draft awaiting explicit Apply.
struct StagedSharedMediaDelivery: Equatable {
    let id: String
    let workspaceId: String
    let connectionId: String
    let connectionRevision: Int
    let workflowId: String
    let targetNodeId: String
    let targetInputKey: String
    let mediaKind: NodeMediaKind
    let filename: String
    let ext: String
    let data: Data
    /// Set when originating from a saved Quick Action; validated live against `store.quickAction`.
    let quickActionId: String?
    /// Snapshot of the target node at staging time to detect concurrent sync/edits before upload.
    let targetNodeSnapshot: WorkflowNode
    /// Set when delivering an asset that already exists on the ComfyUI server (`ServerAssetItem.loaderPath`).
    /// When present, the node editor selects this server filename directly without re-uploading.
    var preuploadedServerFilename: String? = nil
}
