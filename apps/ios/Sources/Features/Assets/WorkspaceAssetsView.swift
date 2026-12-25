import AVFoundation
import AVKit
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// MARK: - Pure Policy, Capability Gating & Selection State

enum WorkspaceAssetsDisplayMode: Equatable {
    case noServer
    /// Nothing is known yet. The page says nothing until the listing starts.
    case unread
    case initialLoading
    case empty
    case noSearchMatches
    case grid
}

struct WorkspaceAssetsCapabilityGates: Equatable {
    let canUpload: Bool
    let canSelectForBatchDelete: Bool
    let capability: ServerAssetsCapability
    let isOnline: Bool

    init(
        connection: ServerConnection?,
        snapshot: ServerAssetsSnapshot?
    ) {
        let cap = snapshot?.capability ?? .unknown
        let online = connection?.online == true
        let assets = snapshot?.assets ?? []
        self.capability = cap
        self.isOnline = online
        self.canUpload = (connection != nil) && online && (cap == .unknown || cap.canUpload)
        self.canSelectForBatchDelete = (connection != nil)
            && online
            && cap.canDelete
            && assets.contains(where: \.canMutateOnServer)
    }

    func canRename(_ asset: ServerAssetItem) -> Bool {
        isOnline && capability.canRename && asset.canMutateOnServer
    }

    func canDelete(_ asset: ServerAssetItem) -> Bool {
        isOnline && capability.canDelete && asset.canMutateOnServer
    }

    /// The server lists its files but has no assets system, so nothing can be renamed or deleted.
    var needsAssets: Bool { isOnline && capability == .fallbackLegacy }

    static func displayMode(
        connection: ServerConnection?,
        snapshot: ServerAssetsSnapshot?,
        filteredAssets: [ServerAssetItem]
    ) -> WorkspaceAssetsDisplayMode {
        guard connection != nil else { return .noServer }
        let allAssets = snapshot?.assets ?? []
        if allAssets.isEmpty {
            guard let snapshot, !snapshot.isUnread else { return .unread }
            if snapshot.isLoading {
                return .initialLoading
            }
            return .empty
        }
        if filteredAssets.isEmpty {
            return .noSearchMatches
        }
        return .grid
    }

}

struct WorkspaceAssetsSelectionState: Equatable {
    var isSelecting: Bool = false
    var selectedIDs: Set<String> = []

    mutating func begin(with asset: ServerAssetItem, gates: WorkspaceAssetsCapabilityGates) -> Bool {
        guard gates.canSelectForBatchDelete, gates.canDelete(asset) else { return false }
        selectedIDs = [asset.id]
        isSelecting = true
        return true
    }

    mutating func enterSelection() {
        isSelecting = true
    }

    mutating func exitSelection() {
        isSelecting = false
        selectedIDs.removeAll()
    }

    mutating func toggle(_ asset: ServerAssetItem) {
        guard asset.canMutateOnServer else { return }
        if selectedIDs.contains(asset.id) {
            selectedIDs.remove(asset.id)
        } else {
            selectedIDs.insert(asset.id)
        }
    }

    func selectableIDs(in assets: [ServerAssetItem]) -> Set<String> {
        Set(assets.filter(\.canMutateOnServer).map(\.id))
    }

    func isAllSelected(in assets: [ServerAssetItem]) -> Bool {
        let eligible = selectableIDs(in: assets)
        return !eligible.isEmpty && eligible.isSubset(of: selectedIDs)
    }

    mutating func toggleSelectAll(in assets: [ServerAssetItem]) {
        let eligible = selectableIDs(in: assets)
        if !eligible.isEmpty && eligible.isSubset(of: selectedIDs) {
            selectedIDs.subtract(eligible)
        } else {
            selectedIDs.formUnion(eligible)
        }
    }

    mutating func prune(keeping validAssets: [ServerAssetItem]) {
        let valid = selectableIDs(in: validAssets)
        selectedIDs.formIntersection(valid)
        if valid.isEmpty && isSelecting {
            isSelecting = false
        }
    }

    func deleteConfirmationTitle() -> String {
        selectedIDs.count == 1 ? "Delete 1 file from server?" : "Delete \(selectedIDs.count) files from server?"
    }

    static func singleDeleteConfirmationMessage(
        assetName: String, serverName: String, sharedWorkspaceCount: Int = 1
    ) -> String {
        deletionImpact("“\(assetName)”", server: serverName, shared: sharedWorkspaceCount, single: true)
    }

    func deleteConfirmationMessage(serverName: String, sharedWorkspaceCount: Int = 1) -> String {
        let count = selectedIDs.count
        return Self.deletionImpact(count == 1 ? "1 file" : "\(count) files",
                                   server: serverName, shared: sharedWorkspaceCount, single: count == 1)
    }

    private static func deletionImpact(_ subject: String, server: String, shared: Int, single: Bool) -> String {
        let target = server.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "the server" : server
        let text = "\(subject) will be permanently deleted from \(target)."
        if shared > 1 {
            let others = shared == 2 ? "1 other server" : "\(shared - 1) other servers"
            return text + " \(others) will also lose access to \(single ? "this file" : "these files")."
        }
        return text + (single ? " Workflows using it will lose this input." : " Workflows using them will lose these inputs.")
    }
}

/// Both the preview and selection bar bind the confirmation to the server
/// and file IDs that the user saw before the asynchronous delete.
struct ServerAssetRemoval: PortalRemoval {
    let source: AssetsSource
    let ids: [String]
    let title: String
    let message: String

    @MainActor
    init?(_ items: [ServerAssetItem], source: AssetsSource, store: AppStore) {
        guard let first = items.first, let workspace = source.workspace(in: store),
              let connection = store.connection(for: workspace), let serverKey = source.serverKey else { return nil }
        self.source = source
        ids = items.map(\.id)
        let count = store.workspaces.filter { ws in
            guard let conn = store.connection(for: ws) else { return false }
            return AppStore.serverAssetsKey(for: conn) == serverKey
        }.count
        if ids.count == 1 {
            title = "Delete from Server?"
            message = WorkspaceAssetsSelectionState.singleDeleteConfirmationMessage(
                assetName: first.displayTitle, serverName: connection.name, sharedWorkspaceCount: count
            )
        } else {
            let selection = WorkspaceAssetsSelectionState(isSelecting: true, selectedIDs: Set(ids))
            title = selection.deleteConfirmationTitle()
            message = selection.deleteConfirmationMessage(serverName: connection.name, sharedWorkspaceCount: count)
        }
    }

    @MainActor
    func apply(to store: AppStore) async -> Set<String> {
        guard source.workspace(in: store) != nil else { return [] }
        let result = await store.deleteServerAssets(forWorkspaceId: source.workspaceID, assetIDs: ids)
        guard source.workspace(in: store) != nil else { return [] }
        if result.isCompleteSuccess {
            let n = result.deletedIDs.count
            store.showToast(n == 1 ? "Deleted 1 file from server" : "Deleted \(n) files from server")
        } else if result.isPartialFailure {
            store.showToast("Deleted \(result.deletedIDs.count), failed \(result.failed.count)")
        } else {
            PortalHaptics.error()
            store.showToast(result.failed.values.first ?? "Couldn’t delete from server")
        }
        return Set(result.deletedIDs)
    }
}

struct WorkspaceAssetsSelectionDockActions: Equatable {
    let selectedCount: Int
    let singleAsset: ServerAssetItem?
    let canRename: Bool
    let canDelete: Bool

    static func resolve(
        items: [ServerAssetItem],
        selectedIDs: Set<String>,
        gates: WorkspaceAssetsCapabilityGates,
        isDeleting: Bool
    ) -> WorkspaceAssetsSelectionDockActions {
        let selectedItems = items.filter { selectedIDs.contains($0.id) }
        let single = selectedItems.count == 1 ? selectedItems.first : nil
        return WorkspaceAssetsSelectionDockActions(
            selectedCount: selectedItems.count,
            singleAsset: single,
            canRename: single.map { gates.canRename($0) } ?? false,
            canDelete: !selectedItems.isEmpty && !isDeleting && selectedItems.allSatisfy { gates.canDelete($0) }
        )
    }
}

enum WorkspaceAssetsFormatter {
    private static let byteFormatter: ByteCountFormatter = {
        let formatter = ByteCountFormatter()
        formatter.countStyle = .file
        formatter.allowedUnits = [.useKB, .useMB, .useGB]
        formatter.includesUnit = true
        formatter.includesCount = true
        return formatter
    }()

    static func byteSizeString(_ bytes: Int64?) -> String? {
        guard let bytes, bytes > 0 else { return nil }
        return byteFormatter.string(fromByteCount: bytes)
    }

    static func resolutionString(width: Int?, height: Int?) -> String? {
        guard let width, let height, width > 0, height > 0 else { return nil }
        return "\(width) × \(height)"
    }

    static func durationString(_ seconds: Double?) -> String? {
        guard let seconds else { return nil }
        return GalleryVideoPreview.durationLabel(seconds)
    }

}

// MARK: - Zero-Double-Memory Video Transferable

struct ServerAssetPickedMovieFile: Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(contentType: .movie) { movie in
            SentTransferredFile(movie.url)
        } importing: { received in
            let ext = received.file.pathExtension.isEmpty ? "mp4" : received.file.pathExtension.lowercased()
            let dest = FileManager.default.temporaryDirectory
                .appendingPathComponent("\(ComfyAPIClient.uploadStagingPrefix)\(UUID().uuidString).\(ext)")
            try FileManager.default.copyItem(at: received.file, to: dest)
            return Self(url: dest)
        }
    }
}

// MARK: - Workspace Server Assets View

/// Scope local selection and previews to one server, even when its address changes in place.
struct AssetsSource: Hashable {
    let workspaceID: String
    let serverKey: String?
    private let connectionID: String
    private let revision: Int?

    @MainActor init(workspace: Workspace, store: AppStore) {
        let connection = store.connection(for: workspace)
        workspaceID = workspace.id
        connectionID = workspace.connectionId
        serverKey = connection.map { AppStore.serverAssetsKey(for: $0) }
        revision = connection?.revision
    }

    @MainActor func workspace(in store: AppStore) -> Workspace? {
        guard let workspace = store.activeWorkspace, workspace.id == workspaceID,
              self == AssetsSource(workspace: workspace, store: store)
        else { return nil }
        return workspace
    }
}

extension GalleryMediaFilter {
    var serverFileKind: ServerAssetMediaKind? {
        switch self {
        case .images: .image
        case .videos: .video
        case .audio, .all: nil
        }
    }
}

struct WorkspaceAssetsView: View, Equatable {
    @EnvironmentObject var store: AppStore
    @Environment(\.portalLayout) private var layout
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.portalScrollToTop) private var toTop

    let workspace: Workspace
    let connection: ServerConnection?
    let source: AssetsSource

    @State private var loadedRevision: Int?
    @State private var canFetchPreviews = false
    @State private var searchQuery = ""
    @State private var mediaFilter = GalleryMediaFilter.all
    @State private var selection = WorkspaceAssetsSelectionState()
    @State private var showPhotosPicker = false
    @State private var showFileImporter = false
    @State private var pickedPhotos: [PhotosPickerItem] = []
    @State private var isUploading = false
    @State private var uploadingFilename: String? = nil

    @Environment(ServerAssetViewerSession.self) private var viewer
    @State private var renamingAsset: ServerAssetItem? = nil
    @State private var removal: ServerAssetRemoval?
    @State private var isDeleting = false

    private var snapshot: ServerAssetsSnapshot? {
        // A mounted but unvisited Assets tab must not decode or fetch thumbnails. It asks for the page in view
        // until the first visit only, so later changes of page pass it by.
        guard loadedRevision != nil || store.isInView(.assets), let key = source.serverKey else { return nil }
        return store.serverAssetsByServerKey[key] ?? ServerAssetsSnapshot(serverKey: key)
    }

    private func filteredAssets(in all: [ServerAssetItem]) -> [ServerAssetItem] {
        let trimmed = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        let kind = mediaFilter.serverFileKind
        guard !trimmed.isEmpty || kind != nil else { return all }
        return all.filter { (kind == nil || $0.kind == kind) && (trimmed.isEmpty || $0.matchesSearch(trimmed)) }
    }

    nonisolated static func == (a: Self, b: Self) -> Bool {
        a.workspace.matches(b.workspace) && a.connection == b.connection && a.source == b.source
    }

    var body: some View {
        let currentSnapshot = snapshot
        let allAssets = currentSnapshot?.assets ?? []
        let items = filteredAssets(in: allAssets)
        let gates = WorkspaceAssetsCapabilityGates(connection: connection, snapshot: currentSnapshot)
        let displayMode = WorkspaceAssetsCapabilityGates.displayMode(
            connection: connection, snapshot: currentSnapshot, filteredAssets: items
        )
        let canSelect = gates.canSelectForBatchDelete && items.contains(where: gates.canDelete)
        page(items, snapshot: currentSnapshot, gates: gates, displayMode: displayMode)
        .portalTop(PortalTop(
            action: selection.isSelecting
                ? .init(glyph: .check, label: "Done", identifier: "assets.selectDone", isEnabled: !isDeleting) {
                    withAnimation(PortalMotion.tap.animation(reduceMotion)) { selection.exitSelection() }
                }
                : .init(
                    glyph: .upload, label: "Upload", identifier: "assets.upload",
                    isEnabled: gates.canUpload && !isUploading, menu: AnyView(uploadMenu(canSelect: canSelect, needsAssets: gates.needsAssets)),
                    menuState: canSelect ? 1 : gates.needsAssets ? 2 : 0
                ),
            search: .init(prompt: "Search assets", text: $searchQuery)
        ))
        .portalBatch(selection.isSelecting ? batch(items, gates: gates) : nil)
        .confirmRemoval($removal) { request in
            guard !isDeleting else { return }
            isDeleting = true
            Task {
                defer { isDeleting = false }
                let removed = await request.apply(to: store)
                guard !removed.isEmpty, source == request.source else { return }
                selection.selectedIDs.subtract(removed)
                if selection.selectedIDs.isEmpty { selection.exitSelection() }
            }
        }
        .sheet(item: $renamingAsset) { item in
            RenameFileSheet(asset: item, source: source)
        }
        .photosPicker(
            isPresented: $showPhotosPicker,
            selection: $pickedPhotos,
            selectionBehavior: .ordered,
            matching: .any(of: [.images, .videos])
        )
        .onChange(of: pickedPhotos) { _, items in
            guard !items.isEmpty else { return }
            pickedPhotos = []
            Task { await upload(items.map(Pick.photo)) }
        }
        .fileImporter(
            isPresented: $showFileImporter,
            allowedContentTypes: [.image, .movie],
            allowsMultipleSelection: true
        ) { result in
            switch result {
            case .success(let urls): Task { await upload(urls.map(Pick.file)) }
            case .failure: store.showToast("Couldn’t open the file")
            }
        }
        // Once opened, Assets stays mounted. Only the visible page may start a file listing.
        .modifier(PortalPageTask(section: .assets, id: connection?.revision, priority: .userInitiated, onChange: { shown in
            if !shown && store.shownPage.section != .assets && selection.isSelecting { selection.exitSelection() }
        }) {
            guard let connection else { return }
            // A brief visit to another tab must not reset pagination or scroll.
            guard loadedRevision != connection.revision || snapshot?.shouldRevalidateOnReturn() == true else { return }
            if loadedRevision != nil {
                // The files are on screen. Asking the server again can wait until the page has settled.
                try? await Task.sleep(for: .milliseconds(600))
                guard !Task.isCancelled else { return }
            }
            loadedRevision = connection.revision
            store.ensureServerAssetsCacheLoaded()
            // Show disk metadata and warm posters immediately. Don't start a page
            // of downloads for obsolete files just as the first listing replaces
            // them. A slow list endpoint should not block usable cached URLs.
            let fallback = !canFetchPreviews && snapshot?.assets.isEmpty == false ? Task {
                try await Task.sleep(for: .milliseconds(350))
                canFetchPreviews = true
            } : nil
            defer { fallback?.cancel() }
            await store.runProtectedServerAssetsRefresh(forWorkspaceId: workspace.id)
            canFetchPreviews = true
        })
        .onChange(of: selection.isSelecting ? items.map(\.id) : []) { _, _ in
            if selection.isSelecting { selection.prune(keeping: items) }
        }
        .onChange(of: connection?.online ?? false) { _, online in
            if !online && selection.isSelecting {
                selection.exitSelection()
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("workspace.assetsHost")
    }

    // MARK: Page

    @State private var rest = PortalScrollRest()
    private enum Anchor { case first }

    private func page(
        _ items: [ServerAssetItem], snapshot: ServerAssetsSnapshot?, gates: WorkspaceAssetsCapabilityGates,
        displayMode: WorkspaceAssetsDisplayMode
    ) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    LibraryFilterChips(media: $mediaFilter, counts: .init(uploads: snapshot))
                        .disabled(selection.isSelecting)
                        .opacity(selection.isSelecting ? 0.4 : 1)
                        .padding(.vertical, -PortalChip.slack)
                        .padding(.bottom, 14)
                        .id(Anchor.first)
                    if isUploading {
                        HStack(spacing: PortalSpacing.xs) {
                            ProgressView().controlSize(.small)
                            Text("Uploading \(uploadingFilename ?? "media")…")
                                .portalFont(.footnote)
                                .foregroundStyle(PortalTheme.ink2)
                                .lineLimit(1)
                                .truncationMode(.middle)
                        }
                        .padding(.bottom, 14)
                        .accessibilityIdentifier("assets.uploadingBanner")
                    }
                    if displayMode == .grid {
                        LazyVGrid(columns: columns, alignment: .leading, spacing: 18) {
                            ForEach(items) { tile($0, items: items, gates: gates) }
                        }
                        .accessibilityIdentifier("assets.grid")
                        if snapshot?.hasMore == true && gates.isOnline && !selection.isSelecting {
                            ProgressView()
                                .opacity(snapshot?.isLoadingMore == true ? 1 : 0)
                                .frame(maxWidth: .infinity, minHeight: PortalChrome.control)
                                .modifier(PortalPageTask(section: .assets, id: snapshot?.nextCursor, priority: .userInitiated) {
                                    await store.loadMoreServerAssets(forWorkspaceId: workspace.id)
                                })
                        }
                        if gates.needsAssets {
                            PortalNote(text: "To rename or delete files here, turn on assets on the server: start ComfyUI with --enable-assets.", glyph: .info)
                                .padding(.horizontal, -PortalSpacing.xl)
                                .accessibilityIdentifier("assets.note")
                        }
                    }
                }
                .padding(.horizontal, layout.horizontalPadding)
                .padding(.bottom, PortalSpacing.md)
            }
            .modifier(PortalPullToRefresh(scope: workspace.id, isEnabled: !selection.isSelecting) {
                await store.runProtectedServerAssetsRefresh(forWorkspaceId: workspace.id)
            })
            .followsViewer(in: viewer.places) { rest.bring($0, to: $1, top: Anchor.first, with: proxy) }
            .portalScrollRest(rest)
            .overlay { emptyOverlay(displayMode: displayMode, currentGates: gates) }
            .onChange(of: toTop) { _, _ in
                withAnimation(PortalMotion.paging.animation(reduceMotion)) { proxy.scrollTo(Anchor.first, anchor: .top) }
            }
        }
    }

    /// Three on a phone. A wider window gets more of them, not larger ones.
    private var columns: [GridItem] {
        let count = ServerAssetGridCard.columns(width: layout.width - 2 * layout.horizontalPadding)
        return Array(repeating: GridItem(.flexible(), spacing: 10, alignment: .top), count: count)
    }

    private func tile(_ asset: ServerAssetItem, items: [ServerAssetItem], gates: WorkspaceAssetsCapabilityGates) -> some View {
        ServerAssetGridCard(
            media: ServerAssetMediaSource(scope: source, store: store, requests: viewer.requests), asset: asset,
            places: viewer.places, isAway: viewer.activeID == asset.id,
            isSelecting: selection.isSelecting, isSelected: selection.selectedIDs.contains(asset.id),
            selectable: gates.canDelete(asset),
            canFetchPreviews: canFetchPreviews,
            onTap: {
                if selection.isSelecting {
                    guard gates.canDelete(asset) else { return }
                    PortalHaptics.selection()
                    selection.toggle(asset)
                } else {
                    PortalKeyboardHelper.dismiss()
                    viewer.open(asset, items: items, source: source)
                }
            },
            onSelect: {
                guard selection.begin(with: asset, gates: gates) else { return }
                PortalKeyboardHelper.dismiss()
                PortalHaptics.selection()
            }
        )
        .id(asset.id)
        .allowsHitTesting(!isDeleting)
    }

    // MARK: Empty, loading

    @ViewBuilder
    private func emptyOverlay(displayMode: WorkspaceAssetsDisplayMode, currentGates: WorkspaceAssetsCapabilityGates) -> some View {
        switch displayMode {
        case .noServer:
            PortalEmptyState(icon: .folder, title: "No server", message: "Connect a server to see its input files.")
        case .initialLoading:
            PortalEmptyState(icon: .folder, title: "Loading assets…", isSpinning: true)
                .accessibilityIdentifier("assets.loading")
        case .empty:
            if !currentGates.isOnline || snapshot?.lastError != nil {
                PortalEmptyState(
                    icon: .folder, title: currentGates.isOnline ? "Couldn’t load assets" : "No assets saved here",
                    buttonTitle: "Retry"
                ) {
                    Task { await store.runProtectedServerAssetsRefresh(forWorkspaceId: workspace.id) }
                }
            } else {
                PortalEmptyState(
                    icon: .assets, title: "No assets yet",
                    message: "Images and videos here can be used in any workflow.",
                    buttonTitle: currentGates.canUpload && !isUploading ? "Upload" : nil,
                    menu: AnyView(uploadMenu(canSelect: false, needsAssets: currentGates.needsAssets))
                )
                .accessibilityIdentifier("assets.empty")
            }
        case .noSearchMatches:
            if currentGates.isOnline, snapshot?.hasMore == true {
                let loading = snapshot?.isLoadingMore == true
                PortalEmptyState(
                    icon: .search, title: loading ? "Searching…" : "No matches in the loaded files",
                    isSpinning: loading, buttonTitle: loading ? nil : "Load More"
                ) {
                    Task { await store.loadMoreServerAssets(forWorkspaceId: workspace.id) }
                }
            } else if searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, mediaFilter != .all {
                PortalEmptyState(icon: .assets, title: "Nothing of this kind", buttonTitle: "Show All") {
                    mediaFilter = .all
                }
            } else {
                PortalEmptyState(
                    icon: .search, title: "No matches", message: "Try another file name.",
                    buttonTitle: mediaFilter == .all ? nil : "Search All Kinds"
                ) { mediaFilter = .all }
                    .accessibilityIdentifier("assets.noMatches")
            }
        case .grid, .unread:
            EmptyView()
        }
    }

    // MARK: Upload and selection

    @ViewBuilder
    private func uploadMenu(canSelect: Bool, needsAssets: Bool) -> some View {
        Section {
            Button { showPhotosPicker = true } label: { PortalLabel("Photo Library", glyph: .gallery) }
            Button { showFileImporter = true } label: { PortalLabel("Files", glyph: .folder) }
        }
        if canSelect {
            Section {
                Button {
                    PortalKeyboardHelper.dismiss()
                    PortalHaptics.selection()
                    withAnimation(PortalMotion.tap.animation(reduceMotion)) { selection.enterSelection() }
                } label: {
                    PortalLabel("Select", glyph: .selectItems)
                }
                .accessibilityIdentifier("assets.selectButton")
            }
        } else if needsAssets {
            // Where Select would be.
            Section("Rename and delete need assets turned on.") {}
        }
    }

    private func batch(_ items: [ServerAssetItem], gates: WorkspaceAssetsCapabilityGates) -> PortalBatch {
        let actions = WorkspaceAssetsSelectionDockActions.resolve(
            items: items, selectedIDs: selection.selectedIDs, gates: gates, isDeleting: isDeleting
        )
        return PortalBatch(selection: selection.selectedIDs, total: items.count, items: [
            .init(id: "assets.selectBar.all", glyph: .selectItems,
                  title: selection.isAllSelected(in: items) ? "None" : "All", isEnabled: !isDeleting) {
                selection.toggleSelectAll(in: items)
            },
            .init(id: "assets.selectBar.rename", glyph: .edit, title: "Rename", isEnabled: actions.canRename) {
                guard let target = actions.singleAsset else { return }
                selection.exitSelection()
                renamingAsset = target
            },
            .init(id: "assets.batchDelete", glyph: .trash, title: "Delete", isEnabled: actions.canDelete,
                  isBusy: isDeleting, isDestructive: true) {
                let chosen = items.filter { selection.selectedIDs.contains($0.id) }
                removal = ServerAssetRemoval(chosen, source: source, store: store)
            }
        ])
    }

    // MARK: - Streaming Upload Helpers (Zero Double Memory)

    private enum Pick {
        case photo(PhotosPickerItem)
        case file(URL)

        /// A copy that belongs to the upload. A photo is only decoded when it has to be converted.
        func stage() async throws -> NodeMediaFile {
            switch self {
            case .photo(let item):
                let isVideo = item.supportedContentTypes.contains { $0.conforms(to: .movie) || $0.conforms(to: .video) }
                return try await NodeMediaFile.photo(item, kind: isVideo ? .video : .image)
            case .file(let url):
                guard let kind = ServerAssetMediaKind.classify(mimeType: nil, filename: url.lastPathComponent) else {
                    throw ComfyAPIError.rejected("Only images and videos can be uploaded")
                }
                return try NodeMediaFile.importFile(url, kind: kind.nodeMediaKind)
            }
        }
    }

    /// One after the other. A file that fails does not hold up the rest.
    private func upload(_ picks: [Pick]) async {
        guard !picks.isEmpty, !isUploading else { return }
        isUploading = true
        defer {
            isUploading = false
            uploadingFilename = nil
        }
        var done: [ServerAssetItem] = [], failure: Error?
        for (index, pick) in picks.enumerated() {
            let place = picks.count > 1 ? "\(index + 1) of \(picks.count)" : nil
            uploadingFilename = place ?? "file"
            do {
                let staged = try await Task.detached(priority: .userInitiated) { try await pick.stage() }.value
                defer { staged.cleanup() }
                uploadingFilename = place ?? staged.name
                done.append(try await store.uploadServerAsset(
                    forWorkspaceId: workspace.id, fileURL: staged.url, filename: staged.name, mimeType: staged.mime
                ))
            } catch {
                failure = error
            }
        }
        if let failure {
            PortalHaptics.error()
            store.showToast(done.isEmpty
                ? failure.localizedDescription : "Uploaded \(done.count) of \(picks.count). \(failure.localizedDescription)")
        } else {
            PortalHaptics.success()
            store.showToast(done.count == 1 ? "Uploaded \(done[0].displayTitle)" : "Uploaded \(done.count) files")
        }
    }
}

// MARK: - Tile

/// A file: its picture, its name with both ends readable, and its size in pixels.
struct ServerAssetGridCard: View {
    let media: ServerAssetMediaSource
    let asset: ServerAssetItem
    let places: TilePlaces
    let isAway: Bool
    let isSelecting: Bool
    let isSelected: Bool
    let selectable: Bool
    let canFetchPreviews: Bool
    let onTap: () -> Void
    let onSelect: () -> Void

    @State private var probedDuration: (key: String, seconds: Double)?

    static func columns(width: CGFloat) -> Int { max(3, Int(width / 128)) }

    var body: some View {
        let measured = probedDuration.flatMap { sample in
            sample.key == asset.previewCacheKey(source: media.scope, pixels: PortalImageCache.Preset.gridThumbnail)
                ? sample.seconds : nil
        }
        let duration = WorkspaceAssetsFormatter.durationString(asset.durationSeconds ?? measured)
        let detail = WorkspaceAssetsFormatter.resolutionString(width: asset.width, height: asset.height)
            ?? WorkspaceAssetsFormatter.byteSizeString(asset.sizeBytes)
        PortalFileTile(title: asset.displayTitle, detail: detail, isAway: isAway) {
            ServerAssetRemoteThumbnail(
                media: media, asset: asset, maxPixelSize: PortalImageCache.Preset.gridThumbnail,
                canFetchPreviews: canFetchPreviews,
                onDurationProbed: { probedDuration = ($0, $1) }
            )
            .overlay(alignment: .bottomTrailing) {
                if asset.kind == .video { PortalDurationBadge(label: duration ?? "Video") }
            }
            .modifier(PortalMediaSelection(selecting: isSelecting, selected: isSelected, enabled: selectable))
            .background(TileMark(asset.id, in: places))
        }
        .modifier(LibraryTileInteraction(tap: onTap, select: !isSelecting && selectable ? onSelect : nil))
        .disabled(isSelecting && !selectable)
        .accessibilityLabel(asset.displayTitle)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityIdentifier("assets.tile.\(asset.id)")
    }
}

// MARK: - Authenticated Downsampled Thumbnail Loader (PortalImageCache + Video Poster)

struct ServerAssetRemoteThumbnail: View {
    let media: ServerAssetMediaSource
    let asset: ServerAssetItem
    let maxPixelSize: Int
    var canFetchPreviews = true
    var onDurationProbed: ((String, Double) -> Void)? = nil

    @State private var loaded: (key: String, image: UIImage)?

    var body: some View {
        let key = asset.previewCacheKey(source: media.scope, pixels: maxPixelSize)
        let shown = loaded?.key == key ? loaded?.image : media.cached(asset, pixels: maxPixelSize)
        // The picture fills its place and takes no more room than that: the tile is where it goes back to.
        Color.clear.overlay {
            if let shown {
                Image(uiImage: shown).resizable().scaledToFill()
            } else {
                PortalIcon(asset.kind == .video ? .video : .assets, size: .lg, color: PortalTheme.ink3)
            }
        }
        .task(id: canFetchPreviews ? key : nil) {
            // Visible bitmaps stay even when the cache lets go of them.
            if let shown, loaded?.key != key { loaded = (key, shown) }
            guard canFetchPreviews || shown != nil else { return }
            let wantsLength = asset.kind == .video && asset.durationSeconds == nil && onDurationProbed != nil
            guard shown == nil || wantsLength else { return }
            // A busy server drops a request now and then. Without another try the tile stays empty.
            for pause in [0, 2, 6] {
                if pause > 0 { try? await Task.sleep(for: .seconds(pause)) }
                guard !Task.isCancelled else { return }
                let result = await media.load(asset, pixels: maxPixelSize, readsLength: wantsLength)
                guard !Task.isCancelled else { return }
                if wantsLength, let seconds = result.seconds { onDurationProbed?(key, seconds) }
                guard let image = result.image else { continue }
                loaded = (key, image)
                return
            }
        }
        .onDisappear { loaded = nil }
    }
}
