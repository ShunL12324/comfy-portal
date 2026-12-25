import AVKit
import SwiftUI

/// Keep the filtered order of the grid that was tapped. The server identity
/// includes the address so changing a connection invalidates the presentation.
@MainActor
@Observable
final class ServerAssetViewerSession {
    struct Preview {
        var initial: ServerAssetItem
        var items: [ServerAssetItem]
        let source: AssetsSource
    }

    let places = TilePlaces()
    let requests = ServerAssetPreviewRequests()
    private(set) var preview: Preview?
    private(set) var activeID: String?

    func open(_ item: ServerAssetItem, items: [ServerAssetItem], source: AssetsSource) {
        guard items.contains(where: { $0.id == item.id }) else { return }
        activeID = item.id
        preview = Preview(initial: item, items: items, source: source)
    }

    func replace(_ id: String, with updated: ServerAssetItem, source: AssetsSource) {
        guard var preview, preview.source == source,
              let index = preview.items.firstIndex(where: { $0.id == id }) else { return }
        preview.items[index] = updated
        if preview.initial.id == id { preview.initial = updated }
        self.preview = preview
        if activeID == id { activeID = updated.id }
    }

    func remove(_ ids: Set<String>, source: AssetsSource) {
        guard !ids.isEmpty, var preview, preview.source == source,
              let index = preview.items.firstIndex(where: { $0.id == activeID }) else { return }
        preview.items.removeAll { ids.contains($0.id) }
        guard !preview.items.isEmpty else { close(); return }
        let next = preview.items[min(index, preview.items.count - 1)]
        if ids.contains(preview.initial.id) { preview.initial = next }
        self.preview = preview
        if let activeID, ids.contains(activeID) { self.activeID = next.id }
    }

    func select(_ id: String) {
        guard preview?.items.contains(where: { $0.id == id }) == true else { return }
        activeID = id
    }

    func close() {
        if preview != nil { preview = nil }
        if activeID != nil { activeID = nil }
    }
}

/// Cells beginning work together share a single keychain read. Release the
/// task immediately after the read so returning to the page checks again.
@MainActor
final class ServerAssetPreviewRequests {
    private var pending: [AssetsSource: Task<String?, Never>] = [:]

    func token(for scope: AssetsSource, read: @escaping @MainActor () -> String?) async -> String? {
        if let running = pending[scope] { return await running.value }
        let task = Task { read() }
        pending[scope] = task
        defer { pending[scope] = nil }
        return await task.value
    }
}

@MainActor
struct ServerAssetMediaSource {
    let scope: AssetsSource
    let store: AppStore
    let requests: ServerAssetPreviewRequests

    func request(for asset: ServerAssetItem, thumbnail: Bool) async -> (url: URL, headers: [String: String])? {
        guard !Task.isCancelled, let workspace = scope.workspace(in: store),
              let connection = store.connection(for: workspace) else { return nil }
        let token = await requests.token(for: scope) { store.token(for: connection) }
        guard !Task.isCancelled, scope.workspace(in: store) != nil else { return nil }
        return store.serverAssetMediaRequestInfo(connection: connection, token: token, asset: asset, thumbnail: thumbnail)
    }

    func cached(_ asset: ServerAssetItem, pixels: Int) -> UIImage? {
        let key = asset.previewCacheKey(source: scope, pixels: pixels)
        return asset.kind == .video
            ? NodeMediaPreviewCache.shared.image(forKey: key)
            : PortalImageCache.shared.cachedImage(forKey: key, maxPixelSize: pixels)
    }

    /// The picture of a file, or a frame of a film together with its length.
    func load(_ asset: ServerAssetItem, pixels: Int, readsLength: Bool = false) async -> (image: UIImage?, seconds: Double?) {
        let key = asset.previewCacheKey(source: scope, pixels: pixels)
        if let hit = cached(asset, pixels: pixels) { return (hit, NodeMediaPreviewCache.shared.duration(forKey: key)) }
        let isSmall = asset.kind == .image && pixels <= PortalImageCache.Preset.gridThumbnail
        guard let info = await request(for: asset, thumbnail: isSmall) else { return (nil, nil) }
        if asset.kind == .video {
            let preview = await NodeVideoPosterLoader.preview(
                url: info.url, headers: info.headers, cacheKey: key, readDuration: readsLength
            )
            return (preview.image, preview.duration)
        }
        var request = URLRequest(url: info.url)
        request.timeoutInterval = 20
        request.allHTTPHeaderFields = info.headers
        guard let (data, response) = try? await store.comfyClient.session.data(for: request),
              let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
              !data.isEmpty, !Task.isCancelled else { return (nil, nil) }
        return (await PortalImageCache.shared.loadImage(from: data, cacheKey: key, maxPixelSize: pixels), nil)
    }

    /// Protected headers are read when the player is made, never for a redraw.
    func player(for asset: ServerAssetItem) -> AVPlayer? {
        guard scope.workspace(in: store) != nil,
              let info = store.serverAssetMediaRequestInfo(forWorkspaceId: scope.workspaceID, asset: asset) else { return nil }
        guard !info.headers.isEmpty else { return AVPlayer(url: info.url) }
        return AVPlayer(playerItem: AVPlayerItem(asset: AVURLAsset(
            url: info.url, options: ["AVURLAssetHTTPHeaderFieldsKey": info.headers]
        )))
    }
}

extension ServerAssetItem {
    func previewCacheKey(source: AssetsSource, pixels: Int) -> String {
        // Process-local cache. Keep addresses and credentials out of the key,
        // and distinguish replacements made within the same second.
        let stamp = (updatedAt ?? createdAt)?.timeIntervalSinceReferenceDate.bitPattern ?? 0
        return "srvAsset::\(source.hashValue)::\(id)::\(loaderPath)#\(stamp):\(sizeBytes ?? -1)@\(pixels)"
    }

    // Never pass the authenticated remote link or a server-controlled path to the share sheet.
    var shareFilename: String {
        let leaf = filenameOnly.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !leaf.isEmpty, leaf != ".", leaf != "..", !leaf.contains("/"), !leaf.contains("\0") else {
            return kind == .video ? "Video.mp4" : "Image.png"
        }
        return leaf
    }
}

// MARK: - A file on the server in the full screen

struct ServerFileViewer: View {
    @EnvironmentObject private var store: AppStore
    let preview: ServerAssetViewerSession.Preview
    let workspace: Workspace
    let session: ServerAssetViewerSession

    @State private var model: ViewerModel
    @State private var isSharing = false
    @State private var isDeleting = false
    @State private var renaming: ServerAssetItem?

    init(preview: ServerAssetViewerSession.Preview, workspace: Workspace, session: ServerAssetViewerSession) {
        self.preview = preview
        self.workspace = workspace
        self.session = session
        _model = State(initialValue: ViewerModel(items: preview.items.map(Self.item), first: preview.initial.id))
    }

    private static func item(_ file: ServerAssetItem) -> ViewerItem {
        ViewerItem(
            id: file.id, kind: file.kind == .video ? .video : .image, aspect: PortalMediaAspect.of(width: file.width, height: file.height)
        )
    }

    private var source: ServerAssetMediaSource {
        ServerAssetMediaSource(scope: preview.source, store: store, requests: session.requests)
    }

    private var gates: WorkspaceAssetsCapabilityGates {
        WorkspaceAssetsCapabilityGates(
            connection: store.connection(for: workspace), snapshot: store.serverAssetsSnapshot(forWorkspaceId: workspace.id)
        )
    }

    var body: some View {
        Viewer(
            model: model, media: media, caption: caption, home: { session.places.home(of: $0) },
            onShow: { session.select($0) }, onCover: { session.places.follow($0) }, onClosed: session.close
        ) { item in
            if let file = file(item.id) { actions(file) }
        } more: { _ in
            Color.clear.frame(width: PortalChrome.control, height: PortalChrome.control)
        } settings: { _ in
            EmptyView()
        }
        .onChange(of: preview.items.map(Self.item)) { _, items in model.show(items) }
        .sheet(item: $renaming) { file in
            RenameFileSheet(asset: file, source: preview.source) { updated in
                session.replace(file.id, with: updated, source: preview.source)
            }
        }
    }

    private func file(_ id: String) -> ServerAssetItem? { preview.items.first { $0.id == id } }

    private func caption(_ id: String) -> ViewerCaption {
        guard let file = file(id) else { return ViewerCaption(title: "", detail: "") }
        let detail = WorkspaceAssetsFormatter.resolutionString(width: file.width, height: file.height)
            ?? WorkspaceAssetsFormatter.byteSizeString(file.sizeBytes)
        return ViewerCaption(title: file.displayTitle, detail: detail ?? workspace.name)
    }

    private var media: ViewerMedia {
        ViewerMedia(
            poster: { id in
                guard let file = file(id) else { return nil }
                return source.cached(file, pixels: PortalImageCache.Preset.fullViewer)
                    ?? source.cached(file, pixels: PortalImageCache.Preset.gridThumbnail)
            },
            picture: { id in
                guard let file = file(id) else { return nil }
                return await source.load(file, pixels: PortalImageCache.Preset.fullViewer).image
            },
            player: { id in file(id).flatMap(source.player) }
        )
    }

    // MARK: Actions

    private func actions(_ file: ServerAssetItem) -> some View {
        let isLow = model.layout.isLow, gates = gates
        let height = isLow ? PortalChrome.control : ViewerLayout.actions
        let part = ((isLow ? 232 : ViewerLayout.actionsWidth) - 2 * PortalSpacing.xs) / 3
        return HStack(spacing: 0) {
            Button { share(file) } label: { face(.share, isBusy: isSharing, part, height) }
                .disabled(isSharing)
                .accessibilityLabel(isSharing ? "Preparing file" : "Share")
                .accessibilityIdentifier("assets.preview.share")
            if gates.canRename(file) {
                Button { renaming = file } label: { face(.edit, part, height) }
                    .accessibilityLabel("Rename")
                    .accessibilityIdentifier("assets.preview.rename")
            }
            if gates.canDelete(file) {
                // Gone for good, so the menu asks once.
                Menu {
                    Button(role: .destructive) { delete(file) } label: { PortalLabel("Delete from Server", glyph: .trash) }
                        .accessibilityIdentifier("assets.preview.delete.confirm")
                } label: {
                    face(.trash, isBusy: isDeleting, part, height)
                }
                .disabled(isDeleting)
                .accessibilityLabel(isDeleting ? "Deleting" : "Delete from Server")
                .accessibilityIdentifier("assets.preview.delete")
            }
        }
        .buttonStyle(PortalPressStyle(scale: 1.14))
        .padding(.horizontal, PortalSpacing.xs)
        .portalLiquidGlass(in: Capsule(), interactive: true)
    }

    private func face(_ glyph: PortalGlyph, isBusy: Bool = false, _ width: CGFloat, _ height: CGFloat) -> some View {
        ZStack {
            if isBusy {
                ProgressView().tint(PortalTheme.onMedia)
            } else {
                PortalIcon(glyph, size: .md, color: PortalTheme.onMedia)
            }
        }
        .frame(width: width, height: height)
        .contentShape(Rectangle())
    }

    private func delete(_ file: ServerAssetItem) {
        guard !isDeleting, let removal = ServerAssetRemoval([file], source: preview.source, store: store) else { return }
        isDeleting = true
        Task {
            let removed = await removal.apply(to: store)
            isDeleting = false
            guard !removed.isEmpty else { return }
            let isLast = preview.items.allSatisfy { removed.contains($0.id) }
            if !isLast, model.current?.id == file.id {
                model.remove { session.remove(removed, source: removal.source) }
            } else if isLast {
                store.forceLightStatusBar = false
                model.close(to: { nil }) { session.remove(removed, source: removal.source) }
            } else {
                session.remove(removed, source: removal.source)
            }
        }
    }

    private func share(_ file: ServerAssetItem) {
        guard !isSharing else { return }
        isSharing = true
        Task {
            defer { isSharing = false }
            let manager = FileManager.default
            let directory = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            do {
                guard preview.source.workspace(in: store) != nil,
                      let info = store.serverAssetMediaRequestInfo(forWorkspaceId: workspace.id, asset: file)
                else { throw URLError(.badURL) }
                var request = URLRequest(url: info.url)
                request.allHTTPHeaderFields = info.headers
                let (download, response) = try await store.comfyClient.mediaSession.download(for: request)
                defer { try? manager.removeItem(at: download) }
                guard session.activeID == file.id, preview.source.workspace(in: store) != nil else { return }
                guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                      (try download.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0) > 0 else {
                    throw URLError(.badServerResponse)
                }
                try manager.createDirectory(at: directory, withIntermediateDirectories: false)
                let local = directory.appendingPathComponent(file.shareFilename)
                try manager.moveItem(at: download, to: local)
                PortalSharePresenter.present(items: [local]) { try? manager.removeItem(at: directory) }
            } catch {
                try? manager.removeItem(at: directory)
                store.showToast("Couldn’t prepare the file for sharing")
            }
        }
    }
}
