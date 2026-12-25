import XCTest
@testable import ComfyPortal

final class ComfyPortalWorkspaceAssetsViewTests: XCTestCase {

    private func makeConnection(online: Bool = true, name: String = "Studio", host: String = "127.0.0.1:8188") -> ServerConnection {
        ServerConnection(
            id: "conn-\(name)",
            name: name,
            host: host,
            useSSL: false,
            online: online,
            hasToken: false,
            revision: 1
        )
    }

    private func makeAsset(
        id: String,
        name: String,
        kind: ServerAssetMediaKind = .image,
        isImmutable: Bool = false,
        isLegacyFallback: Bool = false,
        durationSeconds: Double? = nil,
        width: Int? = 1024,
        height: Int? = 768,
        sizeBytes: Int64? = 2_400_000
    ) -> ServerAssetItem {
        ServerAssetItem(
            id: id,
            name: name,
            loaderPath: name,
            kind: kind,
            mimeType: kind == .video ? "video/mp4" : "image/png",
            sizeBytes: sizeBytes,
            durationSeconds: durationSeconds,
            width: width,
            height: height,
            previewPath: "/api/assets/\(id)/content",
            contentPath: "/api/assets/\(id)/content",
            tags: ["input"],
            isImmutable: isImmutable,
            isLegacyFallback: isLegacyFallback,
            createdAt: Date(),
            updatedAt: Date()
        )
    }

    // MARK: - 1. Mixed Image + Video Filtering & Display Modes (Zero Tabs)

    @MainActor
    func testUploadChipsKeepPartialCountsUnknownAndExcludeAudio() {
        let image = makeAsset(id: "one", name: "one.png")
        let video = makeAsset(id: "two", name: "two.mp4", kind: .video)
        var snapshot = ServerAssetsSnapshot(serverKey: "studio", assets: [image], totalCount: 2, hasMore: true)
        XCTAssertNil(LibraryFilterCounts(uploads: nil)[.all])
        XCTAssertNil(LibraryFilterCounts(uploads: ServerAssetsSnapshot(serverKey: "loading", isLoading: true))[.images])
        let first = LibraryFilterCounts(uploads: snapshot)
        XCTAssertEqual(first.choices(including: .all), [.all, .images, .videos])
        XCTAssertEqual(first[.all], 2)
        XCTAssertNil(first[.images])
        XCTAssertNil(first[.videos])
        snapshot.assets.append(video)
        snapshot.hasMore = false
        let complete = LibraryFilterCounts(uploads: snapshot)
        XCTAssertEqual(complete[.images], 1)
        XCTAssertEqual(complete[.videos], 1)
        XCTAssertNil(complete[.audio])
        XCTAssertEqual(GalleryMediaFilter.videos.serverFileKind, .video)
        XCTAssertEqual(GalleryMediaFilter.images.serverFileKind, .image)
        XCTAssertNil(GalleryMediaFilter.all.serverFileKind)
        XCTAssertNil(GalleryMediaFilter.audio.serverFileKind)
    }

    /// A server without the assets system offers uploads only. The page says why, once the server has answered.
    func testOnlyAServerWithoutAssetsGetsTheNote() {
        func needsAssets(_ capability: ServerAssetsCapability, online: Bool = true) -> Bool {
            WorkspaceAssetsCapabilityGates(
                connection: makeConnection(online: online), snapshot: ServerAssetsSnapshot(serverKey: "s", capability: capability)
            ).needsAssets
        }
        XCTAssertTrue(needsAssets(.fallbackLegacy))
        XCTAssertFalse(needsAssets(.fallbackLegacy, online: false))
        XCTAssertFalse(needsAssets(.full))
        XCTAssertFalse(needsAssets(.unknown))
    }

    @MainActor
    func testMixedMediaFilteringAndDisplayModes() {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-266-mix-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let conn = makeConnection(online: true)
        let ws = Workspace(id: "ws-266", name: "Studio", connectionId: conn.id, section: .assets, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]

        let key = AppStore.serverAssetsKey(for: conn)
        let img = makeAsset(id: "a1", name: "portrait_key.png", kind: .image)
        let vid = makeAsset(id: "a2", name: "portrait_motion.mp4", kind: .video, durationSeconds: 8.4)
        let other = makeAsset(id: "a3", name: "landscape.jpg", kind: .image)

        // No server -> .noServer
        XCTAssertEqual(
            WorkspaceAssetsCapabilityGates.displayMode(connection: nil, snapshot: nil, filteredAssets: []),
            .noServer
        )

        // Initial loading with empty cache -> .initialLoading
        var loadingSnap = ServerAssetsSnapshot(serverKey: key, capability: .unknown, assets: [], totalCount: 0, hasMore: false)
        loadingSnap.isLoading = true
        XCTAssertEqual(
            WorkspaceAssetsCapabilityGates.displayMode(connection: conn, snapshot: loadingSnap, filteredAssets: []),
            .initialLoading
        )

        // Not asked yet -> .unread, and no zeros on the chips
        let unread = ServerAssetsSnapshot(serverKey: key)
        for snapshot in [nil, unread] {
            XCTAssertEqual(WorkspaceAssetsCapabilityGates.displayMode(connection: conn, snapshot: snapshot, filteredAssets: []), .unread)
            XCTAssertNil(LibraryFilterCounts(uploads: snapshot)[.all])
        }
        // A listing that failed is not one that is still to come
        var failed = unread
        failed.lastError = "No answer"
        XCTAssertEqual(WorkspaceAssetsCapabilityGates.displayMode(connection: conn, snapshot: failed, filteredAssets: []), .empty)

        // Loaded empty -> .empty
        var emptySnap = ServerAssetsSnapshot(serverKey: key, capability: .full, assets: [], totalCount: 0, hasMore: false)
        emptySnap.lastSyncedAt = Date()
        XCTAssertEqual(LibraryFilterCounts(uploads: emptySnap)[.all], 0)
        XCTAssertEqual(
            WorkspaceAssetsCapabilityGates.displayMode(connection: conn, snapshot: emptySnap, filteredAssets: []),
            .empty
        )

        // Populated mixed image + video list (no tabs) -> query matches both kinds together
        let populated = ServerAssetsSnapshot(serverKey: key, capability: .full, assets: [img, vid, other], totalCount: 3, hasMore: false)
        store.serverAssetsByServerKey[key] = populated

        let allFiltered = store.filteredServerAssets(forWorkspaceId: ws.id, query: "")
        XCTAssertEqual(allFiltered.map(\.id), ["a1", "a2", "a3"])
        XCTAssertEqual(
            WorkspaceAssetsCapabilityGates.displayMode(connection: conn, snapshot: populated, filteredAssets: allFiltered),
            .grid
        )

        let portraitMatches = store.filteredServerAssets(forWorkspaceId: ws.id, query: "portrait")
        XCTAssertEqual(portraitMatches.map(\.kind), [.image, .video])

        let noMatches = store.filteredServerAssets(forWorkspaceId: ws.id, query: "nonexistent-xyz")
        XCTAssertTrue(noMatches.isEmpty)
        XCTAssertEqual(
            WorkspaceAssetsCapabilityGates.displayMode(connection: conn, snapshot: populated, filteredAssets: noMatches),
            .noSearchMatches
        )
    }

    // MARK: - 2. Capability Gating (Full vs Fallback Legacy vs Offline vs Immutable)

    func testCapabilityGatingAcrossFullLegacyAndOfflineStates() {
        let onlineConn = makeConnection(online: true)
        let offlineConn = makeConnection(online: false)
        let mutableImg = makeAsset(id: "m1", name: "hero.png", isImmutable: false, isLegacyFallback: false)
        let immutableImg = makeAsset(id: "m2", name: "locked.png", isImmutable: true, isLegacyFallback: false)
        let legacyImg = makeAsset(id: "m3", name: "legacy.png", isImmutable: false, isLegacyFallback: true)

        // 1. Full capability + online: upload/select/rename/delete enabled for mutable items, gated off for immutable items
        let fullSnap = ServerAssetsSnapshot(serverKey: "k", capability: .full, assets: [mutableImg, immutableImg], totalCount: 2, hasMore: false)
        let fullGates = WorkspaceAssetsCapabilityGates(connection: onlineConn, snapshot: fullSnap)
        XCTAssertTrue(fullGates.canUpload)
        XCTAssertTrue(fullGates.canSelectForBatchDelete)
        XCTAssertTrue(fullGates.canRename(mutableImg))
        XCTAssertTrue(fullGates.canDelete(mutableImg))
        XCTAssertFalse(fullGates.canRename(immutableImg))
        XCTAssertFalse(fullGates.canDelete(immutableImg))
        XCTAssertTrue(fullGates.isOnline)

        // 2. Fallback legacy + online: upload kept, rename/delete/select hidden
        let legacySnap = ServerAssetsSnapshot(serverKey: "k", capability: .fallbackLegacy, assets: [legacyImg], totalCount: 1, hasMore: false)
        let legacyGates = WorkspaceAssetsCapabilityGates(connection: onlineConn, snapshot: legacySnap)
        XCTAssertTrue(legacyGates.canUpload)
        XCTAssertFalse(legacyGates.canSelectForBatchDelete)
        XCTAssertFalse(legacyGates.canRename(legacyImg))
        XCTAssertFalse(legacyGates.canDelete(legacyImg))

        // 3. Offline with cached assets: preserve the grid, pause all mutations
        let offlineGates = WorkspaceAssetsCapabilityGates(connection: offlineConn, snapshot: fullSnap)
        XCTAssertFalse(offlineGates.isOnline)
        XCTAssertFalse(offlineGates.canUpload)
        XCTAssertFalse(offlineGates.canSelectForBatchDelete)
        XCTAssertFalse(offlineGates.canRename(mutableImg))
        XCTAssertFalse(offlineGates.canDelete(mutableImg))

        // 4. Offline with an empty cache
        let emptyOfflineSnap = ServerAssetsSnapshot(serverKey: "k", capability: .full, assets: [], totalCount: 0, hasMore: false)
        let emptyOfflineGates = WorkspaceAssetsCapabilityGates(connection: offlineConn, snapshot: emptyOfflineSnap)
        XCTAssertFalse(emptyOfflineGates.isOnline)
    }

    // MARK: - 3. Multi-Select, Immutable Exclusion & Batch Delete Confirmation State

    func testHoldingUploadSelectsOnlyThePressedMutableFileAndHonoursServerPermissions() {
        let image = makeAsset(id: "one", name: "one.png")
        let video = makeAsset(id: "two", name: "two.mp4", kind: .video)
        let locked = makeAsset(id: "three", name: "locked.png", isImmutable: true)
        let files = [image, video, locked]
        let snapshot = ServerAssetsSnapshot(serverKey: "k", capability: .full, assets: files)
        let allowed = WorkspaceAssetsCapabilityGates(connection: makeConnection(), snapshot: snapshot)
        let offline = WorkspaceAssetsCapabilityGates(connection: makeConnection(online: false), snapshot: snapshot)
        var selection = WorkspaceAssetsSelectionState()
        XCTAssertFalse(selection.begin(with: locked, gates: allowed))
        XCTAssertFalse(selection.begin(with: video, gates: offline))
        XCTAssertFalse(selection.isSelecting)
        XCTAssertTrue(selection.begin(with: video, gates: allowed))
        XCTAssertEqual(selection.selectedIDs, ["two"])
        selection.toggleSelectAll(in: files)
        XCTAssertEqual(selection.selectedIDs, ["one", "two"])
        let actions = WorkspaceAssetsSelectionDockActions.resolve(
            items: files, selectedIDs: selection.selectedIDs, gates: offline, isDeleting: false)
        XCTAssertFalse(actions.canDelete)
        selection.exitSelection()
        XCTAssertTrue(selection.selectedIDs.isEmpty)
    }

    func testSelectionStateAndBatchDeleteConfirmationCopy() {
        let a1 = makeAsset(id: "a1", name: "one.png")
        let a2 = makeAsset(id: "a2", name: "two.mp4", kind: .video)
        let locked = makeAsset(id: "a3", name: "locked.png", isImmutable: true)
        let assets = [a1, a2, locked]

        var state = WorkspaceAssetsSelectionState()
        state.enterSelection()
        XCTAssertTrue(state.isSelecting)

        // Immutable item cannot be selected
        state.toggle(locked)
        XCTAssertTrue(state.selectedIDs.isEmpty)

        // Single selection copy
        state.toggle(a1)
        XCTAssertEqual(state.selectedIDs, ["a1"])
        XCTAssertEqual(state.deleteConfirmationTitle(), "Delete 1 file from server?")
        XCTAssertTrue(state.deleteConfirmationMessage(serverName: "Studio").contains("Studio"))
        XCTAssertTrue(state.deleteConfirmationMessage(serverName: "Studio").contains("1 file"))

        // Select all picks all mutable items only
        state.toggleSelectAll(in: assets)
        XCTAssertEqual(state.selectedIDs, ["a1", "a2"])
        XCTAssertTrue(state.isAllSelected(in: assets))
        XCTAssertEqual(state.deleteConfirmationTitle(), "Delete 2 files from server?")
        XCTAssertTrue(state.deleteConfirmationMessage(serverName: "Studio").contains("2 files"))

        // Toggle select all again deselects all
        state.toggleSelectAll(in: assets)
        XCTAssertTrue(state.selectedIDs.isEmpty)
        XCTAssertFalse(state.isAllSelected(in: assets))

        // Pruning removes deleted IDs and exits selection when no selectable assets remain
        state.toggle(a1)
        state.toggle(a2)
        state.prune(keeping: [a2, locked])
        XCTAssertEqual(state.selectedIDs, ["a2"])
        XCTAssertTrue(state.isSelecting)

        state.prune(keeping: [locked])
        XCTAssertTrue(state.selectedIDs.isEmpty)
        XCTAssertFalse(state.isSelecting)
    }

    // MARK: - 4. Media Formatters

    func testMediaFormatters() {
        XCTAssertEqual(WorkspaceAssetsFormatter.resolutionString(width: 1920, height: 1080), "1920 × 1080")
        XCTAssertNil(WorkspaceAssetsFormatter.resolutionString(width: 0, height: 1080))
        XCTAssertEqual(WorkspaceAssetsFormatter.durationString(65), "1:05")
        XCTAssertNotNil(WorkspaceAssetsFormatter.byteSizeString(2_400_000))
    }

    @MainActor
    func testHaloAssetsUseInWorkflowZeroReuploadAndOfflineReadOnly() {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("halo-assets-293-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)

        let conn = makeConnection(online: false, name: "Studio", host: "127.0.0.1:8188")
        let ws = Workspace(id: "w-a293", name: "Studio", connectionId: conn.id, section: .assets, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        let imgNode = WorkflowNode(id: "7", classType: "LoadImage", title: "Face reference", inputs: ["image": .string("old.png")])
        let wf = WorkflowDocument(
            id: "wf-a293",
            workspaceId: ws.id,
            title: "Ember Portrait",
            source: .imported,
            nodes: ["7": imgNode],
            pinnedNodeIDs: ["7"],
            bypassedNodeIDs: [],
            randomizeSeedNodeIDs: [],
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: nil,
            savedAt: Date()
        )
        store.connections = [conn]
        store.workspaces = [ws]
        store.workflows = [wf]
        store.activeWorkspaceId = ws.id

        let asset = makeAsset(id: "asset-1", name: "amber_key.png", kind: .image, width: 1024, height: 1536, sizeBytes: 1_200_000)
        let snap = ServerAssetsSnapshot(serverKey: AppStore.serverAssetsKey(for: conn), capability: .full, assets: [asset], totalCount: 1, hasMore: false)
        let offlineGates = WorkspaceAssetsCapabilityGates(connection: conn, snapshot: snap)
        XCTAssertFalse(offlineGates.isOnline)
        XCTAssertFalse(offlineGates.canUpload, "Offline Assets must hide Upload")
        XCTAssertFalse(offlineGates.canSelectForBatchDelete, "Offline Assets must hide multi-select delete")
        XCTAssertEqual(WorkspaceAssetsCapabilityGates.displayMode(connection: conn, snapshot: snap, filteredAssets: [asset]), .grid)

        // Zero-reupload "Use in workflow" routes directly to LoadImage target with preselectedServerMedia awaiting Apply
        let targets = store.eligibleWorkflowTargets(for: asset, inWorkspaceId: ws.id)
        XCTAssertEqual(targets.count, 1)
        let target = targets[0]
        XCTAssertEqual(target.node.id, "7")
        XCTAssertEqual(target.inputKey, "image")
        XCTAssertTrue(
            store.openServerAssetInWorkflow(
                asset: asset,
                workspaceId: target.workspaceId,
                workflowId: target.workflow.id,
                targetNodeId: target.node.id,
                targetInputKey: target.inputKey,
                preserveCurrentRoute: true
            )
        )
        XCTAssertEqual(store.activeRunSession?.initialEditingNodeId, "7")
        XCTAssertEqual(store.activeRunSession?.preselectedServerMedia?.filename, "amber_key.png")
        XCTAssertTrue(store.jobs.isEmpty, "Use in workflow must never auto-run")
    }

    @MainActor
    func testAssetsPreviewTracksPagedItemAndRejectsStaleServer() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let first = makeConnection(online: false, name: "A", host: "127.0.0.1:1111")
        let second = makeConnection(online: false, name: "B", host: "127.0.0.1:2222")
        func workspace(_ connection: ServerConnection) -> Workspace {
            Workspace(id: connection.name, name: connection.name, connectionId: connection.id, section: .assets,
                      recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        }
        let a = workspace(first), b = workspace(second)
        store.connections = [first, second]
        store.workspaces = [a, b]
        store.activeWorkspaceId = a.id
        let source = AssetsSource(workspace: b, store: store)
        XCTAssertNil(source.workspace(in: store))
        store.switchWorkspace(to: b.id, section: .assets)
        XCTAssertEqual(source.workspace(in: store)?.id, b.id)
        let viewer = ServerAssetViewerSession()
        let image = makeAsset(id: "one", name: "one.png")
        let video = makeAsset(id: "two", name: "two.mp4", kind: .video)
        viewer.open(image, items: [video], source: source)
        XCTAssertNil(viewer.preview)
        viewer.open(image, items: [image, video], source: source)
        XCTAssertEqual(viewer.activeID, image.id)
        viewer.select("outside-filter")
        XCTAssertEqual(viewer.activeID, image.id)
        viewer.select(video.id)
        XCTAssertEqual(viewer.activeID, video.id)
        let key = image.previewCacheKey(source: source, pixels: 420)
        XCTAssertNotEqual(key, image.previewCacheKey(source: AssetsSource(workspace: a, store: store), pixels: 420))
        store.connections[1].host = "127.0.0.1:3333"
        XCTAssertNil(viewer.preview?.source.workspace(in: store))
        XCTAssertNotEqual(key, image.previewCacheKey(source: AssetsSource(workspace: b, store: store), pixels: 420))
        store.connections[1].host = second.host
        store.connections[1].revision += 1
        XCTAssertNil(source.workspace(in: store))
        XCTAssertNotEqual(key, image.previewCacheKey(source: AssetsSource(workspace: b, store: store), pixels: 420))
        var replaced = image
        replaced.updatedAt = Date(timeIntervalSince1970: 10.01)
        let originalKey = replaced.previewCacheKey(source: source, pixels: 420)
        replaced.updatedAt = Date(timeIntervalSince1970: 10.02)
        XCTAssertNotEqual(originalKey, replaced.previewCacheKey(source: source, pixels: 420))
        replaced.updatedAt = Date(timeIntervalSince1970: 10.01)
        replaced.sizeBytes = 465
        XCTAssertNotEqual(originalKey, replaced.previewCacheKey(source: source, pixels: 420))
        XCTAssertFalse(key.contains(second.host))
        let stale = AssetsSource(workspace: a, store: store)
        var renamed = video
        renamed.name = "Movie.mp4"
        viewer.replace(video.id, with: renamed, source: stale)
        viewer.remove([image.id, video.id], source: stale)
        XCTAssertEqual(viewer.preview?.items, [image, video])
        viewer.replace(video.id, with: renamed, source: source)
        XCTAssertEqual(viewer.preview?.items, [image, renamed])
        viewer.remove([video.id], source: source)
        XCTAssertEqual(viewer.activeID, image.id)
        viewer.remove([image.id], source: source)
        XCTAssertNil(viewer.preview)
        XCTAssertNil(viewer.activeID)
        viewer.open(image, items: [image, renamed], source: source)
        viewer.remove([image.id], source: source)
        XCTAssertEqual(viewer.preview?.initial.id, video.id)
        XCTAssertEqual(viewer.activeID, video.id)
        viewer.close()
        XCTAssertNil(viewer.preview)
        XCTAssertNil(viewer.activeID)
        XCTAssertNil(store.activeRunSession)
    }

    func testAssetShareUsesOnlyTheFilename() {
        var asset = makeAsset(id: "one", name: "one.png")
        asset.loaderPath = "../../private/sub/file.png"
        XCTAssertEqual(asset.shareFilename, "file.png")
        asset.loaderPath = ".."
        XCTAssertEqual(asset.shareFilename, "Image.png")
    }

    func testDurationProbeIsBoundToTheSamePosterAndRevision() {
        let cache = NodeMediaPreviewCache()
        let key = "video-rev1"
        cache.setDuration(.nan, forKey: key)
        cache.setDuration(0, forKey: key)
        XCTAssertNil(cache.duration(forKey: key))
        cache.setDuration(7.25, forKey: key)
        XCTAssertEqual(cache.duration(forKey: key), 7.25)
        XCTAssertNil(cache.duration(forKey: "video-rev2"))
        cache.removeImage(forKey: key)
        XCTAssertNil(cache.duration(forKey: key))
    }

    func testAssetsRevisitPreservesPagesAndRechecksStaleOrFailedListings() {
        let now = Date(timeIntervalSince1970: 500)
        var snap = ServerAssetsSnapshot(serverKey: "test")
        XCTAssertTrue(snap.shouldRevalidateOnReturn(now: now))
        snap.isLoading = true
        XCTAssertFalse(snap.shouldRevalidateOnReturn(now: now))
        snap.isLoading = false
        snap.lastSyncedAt = now
        XCTAssertFalse(snap.shouldRevalidateOnReturn(now: now))
        snap.lastError = "Offline"
        XCTAssertTrue(snap.shouldRevalidateOnReturn(now: now))
        snap.lastError = nil
        snap.lastSyncedAt = now.addingTimeInterval(-90)
        XCTAssertTrue(snap.shouldRevalidateOnReturn(now: now))
        snap.assets = (0..<300).map { makeAsset(id: "\($0)", name: "\($0).png") }
        XCTAssertFalse(snap.shouldRevalidateOnReturn(now: now))
    }

    @MainActor
    func testConcurrentAssetPreviewsShareOnlyThePendingReadAndRejectAnOldAddress() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let secrets = InMemorySecretStore()
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: secrets, autoRecoverJobs: false)
        let conn = makeConnection()
        let ws = Workspace(id: "a", name: "A", connectionId: conn.id, section: .assets,
                           recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = ws.id
        let requests = ServerAssetPreviewRequests()
        let source = AssetsSource(workspace: ws, store: store)
        var reads = 0
        let callers = (0..<10).map { _ in
            Task { @MainActor in
                await requests.token(for: source) {
                    reads += 1
                    return "batch"
                }
            }
        }
        for caller in callers {
            let value = await caller.value
            XCTAssertEqual(value, "batch")
        }
        XCTAssertEqual(reads, 1)
        let media = ServerAssetMediaSource(scope: source, store: store, requests: requests)
        let item = makeAsset(id: "1", name: "test.png")
        try secrets.saveSecret("updated", account: KeychainStore.serverTokenAccount(connectionId: conn.id))
        let info = await media.request(for: item, thumbnail: true)
        XCTAssertEqual(info?.headers["Authorization"], "Bearer updated")
        XCTAssertEqual(info?.headers["Sec-Fetch-Dest"], "image")
        store.connections[0].host = "new.local:8888"
        let stale = await media.request(for: item, thumbnail: true)
        XCTAssertNil(stale)
    }

    // MARK: - Run results and live status

    func testRunHistoryKeepsOutputOrderAndIsolatesLegacyWorksAndServerRevisions() {
        let now = Date()
        func work(_ id: String, job: String? = "job", revision: Int = 1) -> GalleryWork {
            GalleryWork(
                id: id, jobId: job, label: id, kind: .image, localFilename: "\(id).png", createdAt: now,
                provenance: WorkProvenance(
                    workspaceId: "studio", workspaceName: "Studio", workspaceRemoved: false,
                    connectionId: "local", connectionRevision: revision, workflowId: "lake",
                    workflowTitle: "Lake", origin: .workflow
                )
            )
        }
        let latest = work("second")
        let earlier = work("first")
        var priorServer = work("old", revision: 0)
        priorServer.createdAt = now.addingTimeInterval(-172800)
        let standalone = work("job", job: nil)
        var other = work("other")
        other.provenance.workspaceId = "another"
        let works = [latest, earlier, standalone, priorServer, other]
        let timeline = RunHistoryTimeline(works: works, jobs: [], workspaceID: "studio", workflowID: "lake")
        XCTAssertEqual(timeline.works.count, 4)
        XCTAssertEqual(timeline.days.count, 2)
        XCTAssertEqual(timeline.days.first?.works, [latest, earlier, standalone])
        XCTAssertEqual(timeline.days.last?.works, [priorServer])
        XCTAssertEqual(timeline.days.flatMap(\.works), timeline.works)
        XCTAssertEqual(latest.runSiblings(in: works), [earlier, latest])
        XCTAssertEqual(standalone.runSiblings(in: works), [standalone])
        XCTAssertNotEqual(standalone.runGroupID, latest.runGroupID)

        var anotherWorkflow = work("unrelated")
        anotherWorkflow.provenance.workflowId = "different"
        let pages = RunPreviewSequence.works(
            in: works + [anotherWorkflow], workspaceID: "studio", workflowID: "lake"
        )
        XCTAssertEqual(pages, timeline.works)
    }

    func testQueueHistoryUsesEachFinishedRunsOwnResultsAndCompletionDay() throws {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let workflow = WorkflowDocument(
            id: "wf", workspaceId: "w", title: "Cabin", source: .imported, nodes: [:], pinnedNodeIDs: [],
            bypassedNodeIDs: [], randomizeSeedNodeIDs: [], isFavorite: false, pinOrder: 0,
            isHidden: false, coverWorkId: nil, savedAt: now
        )
        func job(_ id: String, age: Double) -> GenerationJob {
            GenerationJob(
                id: id, workspaceId: "w", connectionId: "server", connectionRevision: 3,
                workflowId: "wf", workflowTitle: workflow.title, origin: .workflow, phase: .done, progress: 1,
                expectedCount: 1, savedWorkIds: [id], frozenWorkflow: workflow,
                createdAt: now.addingTimeInterval(-age - 3), completedAt: now.addingTimeInterval(-age)
            )
        }
        func work(_ id: String, run: String, revision: Int = 3, age: Double = 0) -> GalleryWork {
            GalleryWork(
                id: id, jobId: run, label: id, kind: .image, localFilename: "\(id).png",
                createdAt: now.addingTimeInterval(-age),
                provenance: .init(workspaceId: "w", workspaceName: "Studio", workspaceRemoved: false,
                                  connectionId: "server", connectionRevision: revision,
                                  workflowId: "wf", workflowTitle: workflow.title, origin: .workflow)
            )
        }
        var active = job("working", age: 0)
        active.phase = .generating
        var elsewhere = job("foreign", age: 0)
        elsewhere.workspaceId = "elsewhere"
        var last = job("current", age: 0)
        last.savedWorkIds = ["oldServer", "second", "deleted", "first"]
        var uncertain = job("uncertain", age: 5)
        uncertain.phase = .failed
        uncertain.errorMessage = GenerationJob.serverUnreachableMessage
        uncertain.promptId = "check"
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let history = QueueRunHistory(
            workspaceID: "w", jobs: [job("yesterday", age: 86400), active, elsewhere, uncertain, last],
            works: [work("oldServer", run: last.id, revision: 1), work("first", run: last.id, age: 2),
                    work("second", run: last.id, age: 1), work("yesterday", run: last.id)], calendar: calendar
        )
        XCTAssertEqual(history.days.count, 2)
        let rows = history.days.flatMap(\.rows)
        XCTAssertEqual(rows.map(\.id), ["current", "uncertain", "yesterday"])
        XCTAssertEqual(rows.first?.result?.id, "second")
        XCTAssertEqual(rows.first?.resultCount, 2)
        XCTAssertEqual(rows.first { $0.id == "uncertain" }?.status, "Not confirmed")
        XCTAssertNil(rows.last?.result)
    }

    func testCompactRecoveryActionsDistinguishGenerationFromDownload() {
        typealias Action = GenerationJob.Recovery
        XCTAssertEqual(Action.rerun.actionTitle(compact: true), "Rerun")
        XCTAssertEqual(Action.download.actionTitle(compact: true), "Download")
        XCTAssertEqual(Action.checkStatus.actionTitle(compact: true), "Check")
    }

    func testRunProgressTellsBothLevelsInEveryState() {
        let work = GalleryWork(
            id: "w-1",
            jobId: "j-1",
            label: "Ember Portrait #1",
            kind: .image,
            localFilename: "ember.jpg",
            width: 1024,
            height: 1280,
            createdAt: Date(),
            provenance: WorkProvenance(
                workspaceId: "ws-1",
                workspaceName: "Studio",
                workspaceRemoved: false,
                workflowId: "wf-1",
                workflowTitle: "Ember Portrait",
                origin: .workflow,
                seed: 1001,
                steps: 30,
                cfg: 3.5,
                width: 1024,
                height: 1280
            )
        )
        let wf = WorkflowDocument(
            id: "wf-1",
            workspaceId: "ws-1",
            title: "Ember Portrait",
            source: .imported,
            nodes: ["1": WorkflowNode(id: "1", classType: "KSampler", title: "KSampler", inputs: [:])],
            pinnedNodeIDs: ["1"],
            bypassedNodeIDs: [],
            randomizeSeedNodeIDs: [],
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: nil,
            savedAt: Date()
        )

        var unrelatedServer = work
        unrelatedServer.provenance.workspaceId = "ws-2"
        var unrelatedWorkflow = work
        unrelatedWorkflow.provenance.workflowId = "wf-2"
        var unrelatedJob = work
        unrelatedJob.jobId = "j-2"
        XCTAssertEqual(work.runSiblings(in: [unrelatedServer, unrelatedWorkflow, work, unrelatedJob]), [work])

        let genJob = GenerationJob(
            id: "j-gen",
            promptId: "p-1",
            workspaceId: "ws-1",
            connectionId: "conn-1",
            connectionRevision: 1,
            workflowId: "wf-1",
            workflowTitle: "Ember Portrait",
            origin: .workflow,
            phase: .generating,
            progress: 0.58,
            stepValue: 18,
            stepMax: 30,
            completedNodes: 5,
            totalNodes: 10,
            currentNodeId: "1",
            expectedCount: 1,
            savedWorkIds: [],
            errorMessage: nil,
            frozenWorkflow: wf,
            createdAt: Date()
        )
        let active = RunProgress(genJob)
        XCTAssertEqual([active.title, active.detail], ["KSampler", "18 / 30"])
        XCTAssertEqual(active.part ?? 0, 0.6, accuracy: 0.00001)
        XCTAssertEqual(active.total ?? 0, 0.56, accuracy: 0.00001)
        XCTAssertTrue(active.canStop)
        var job = genJob
        job.stepMax = nil
        let loading = RunProgress(job)
        XCTAssertNil(loading.part)
        XCTAssertNil(loading.detail)
        XCTAssertEqual(loading.total ?? 0, 0.5, accuracy: 0.00001)

        job.phase = .submitting
        XCTAssertEqual(RunProgress(job).title, "Submitting")
        XCTAssertFalse(RunProgress(job).canStop)
        job.phase = .waiting
        XCTAssertEqual(RunProgress(job, position: 2).detail, "Position 2")
        XCTAssertNil(RunProgress(job, position: 0).detail)
        XCTAssertTrue(RunProgress(job).canStop)

        job.phase = .saving
        for missing in [nil, .nan, .infinity] as [Double?] {
            job.downloadProgress = missing
            XCTAssertEqual(RunProgress(job).title, "Saving")
            XCTAssertNil(RunProgress(job).part)
        }
        job.downloadProgress = 0.8
        XCTAssertEqual(RunProgress(job).part ?? 0, 0.8, accuracy: 0.00001)
        XCTAssertEqual(RunProgress(job).total, 1)
        XCTAssertEqual(PortalJobReadout(job: job).overallFraction, 0.8)
        job.phase = .partial
        XCTAssertTrue(RunHistoryTimeline.needsRecovery(job, workspaceID: "ws-1", workflowID: "wf-1"))
        XCTAssertFalse(RunHistoryTimeline.needsRecovery(job, workspaceID: "ws-2", workflowID: "wf-1"))
        XCTAssertFalse(RunHistoryTimeline.needsRecovery(job, workspaceID: "ws-1", workflowID: "wf-2"))
    }
}
