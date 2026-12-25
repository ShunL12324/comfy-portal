import Foundation

// MARK: - Server Asset Workflow Target (Zero-Reupload Delivery)

struct ServerAssetWorkflowTarget: Identifiable, Equatable {
    var id: String { "\(workflow.id)::\(node.id)::\(inputKey)" }
    let workspaceId: String
    let workflow: WorkflowDocument
    let node: WorkflowNode
    let inputKey: String

    var nodeLabel: String {
        node.title.isEmpty ? node.classType : node.title
    }

    private var inputSuffix: String {
        let filename = NodeMediaHelpers.displayedMediaName(node.inputs[inputKey]?.stringValue ?? "")
        var text = ""
        if !["image", "video", "audio"].contains(inputKey) { text += " · \(inputKey)" }
        if !filename.isEmpty, filename != "none" { text += " · \(filename)" }
        return text
    }

    var inputMetadata: String { "#\(node.id)\(inputSuffix)" }
    var inputDescription: String { "#\(node.id) · \(nodeLabel)\(inputSuffix)" }

    func matches(_ query: String) -> Bool {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty || text == "#" { return true }
        if text.hasPrefix("#") { return node.id == text.dropFirst() }
        return workflow.title.localizedCaseInsensitiveContains(text)
            || inputDescription.localizedCaseInsensitiveContains(text)
            || node.classType.localizedCaseInsensitiveContains(text)
            || inputKey.localizedCaseInsensitiveContains(text)
    }
}

extension ServerAssetsSnapshot {
    /// The server has not been asked yet, so having no files says nothing.
    var isUnread: Bool { assets.isEmpty && !isLoading && lastSyncedAt == nil && lastError == nil }

    /// Explicit pull-to-refresh always starts from page one. Automatic refresh
    /// should preserve a deeper page and avoid refetching a just-opened grid.
    func shouldRevalidateOnReturn(now: Date = Date()) -> Bool {
        guard !isLoading, !isLoadingMore, assets.count <= 200 else { return false }
        guard let lastSyncedAt, lastError == nil else { return true }
        return now.timeIntervalSince(lastSyncedAt) >= 60
    }
}

// MARK: - AppStore Workspace Server Assets State & Actions

extension AppStore {
    /// Canonical shared cache key for a ComfyUI server so multiple workspaces pointing to the
    /// same server address automatically share one live Server Assets snapshot.
    static func serverAssetsKey(for connection: ServerConnection) -> String {
        if let url = connection.normalizedBaseURL {
            var comps = URLComponents(url: url, resolvingAgainstBaseURL: false)
            comps?.query = nil
            comps?.fragment = nil
            if let path = comps?.path, path.hasSuffix("/") {
                comps?.path = String(path.dropLast())
            }
            if let canonical = comps?.url?.absoluteString.lowercased(), !canonical.isEmpty {
                return canonical
            }
        }
        let cleanedHost = connection.host
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let scheme = connection.useSSL ? "https" : "http"
        return cleanedHost.isEmpty ? connection.id : "\(scheme)://\(cleanedHost)"
    }

    private var serverAssetsCacheFileURL: URL {
        persistence.baseDirectory.appendingPathComponent("server-assets-cache.json")
    }

    /// Loads persisted offline Server Assets snapshots once on first access without touching `PortalPersistence.swift`.
    func ensureServerAssetsCacheLoaded() {
        guard !hasLoadedServerAssetsDiskCache else { return }
        hasLoadedServerAssetsDiskCache = true
        guard let data = try? Data(contentsOf: serverAssetsCacheFileURL) else { return }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        guard let decoded = try? decoder.decode([String: ServerAssetsSnapshot].self, from: data) else {
            return
        }
        for (key, snap) in decoded where serverAssetsByServerKey[key] == nil {
            serverAssetsByServerKey[key] = snap
        }
    }

    /// Persists the shared Server Assets snapshots off the main thread for offline display.
    func persistServerAssetsCacheAsync() {
        let snapshotsToSave = serverAssetsByServerKey
        let fileURL = serverAssetsCacheFileURL
        Task.detached(priority: .utility) {
            let encoder = JSONEncoder()
            encoder.dateEncodingStrategy = .iso8601
            guard let data = try? encoder.encode(snapshotsToSave) else { return }
            try? FileManager.default.createDirectory(
                at: fileURL.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            try? data.write(to: fileURL, options: .atomic)
        }
    }

    /// Synchronous cache flush for deterministic unit tests.
    func flushServerAssetsCacheSync() {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        guard let data = try? encoder.encode(serverAssetsByServerKey) else { return }
        try? FileManager.default.createDirectory(
            at: serverAssetsCacheFileURL.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try? data.write(to: serverAssetsCacheFileURL, options: .atomic)
    }

    /// Resolves the `ServerConnection` for `workspaceId` and returns its shared `ServerAssetsSnapshot`.
    func serverAssetsSnapshot(forWorkspaceId workspaceId: String) -> ServerAssetsSnapshot? {
        ensureServerAssetsCacheLoaded()
        guard let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connection(for: ws) else {
            return nil
        }
        return serverAssetsSnapshot(for: conn)
    }

    func serverAssetsSnapshot(for connection: ServerConnection) -> ServerAssetsSnapshot {
        ensureServerAssetsCacheLoaded()
        let key = Self.serverAssetsKey(for: connection)
        return serverAssetsByServerKey[key] ?? ServerAssetsSnapshot(serverKey: key)
    }

    /// Mixed image + video asset list for `workspaceId`, filtered by `query` (no type tabs per `rules/workspace-assets.md`).
    func filteredServerAssets(forWorkspaceId workspaceId: String, query: String = "") -> [ServerAssetItem] {
        guard let snapshot = serverAssetsSnapshot(forWorkspaceId: workspaceId) else {
            return []
        }
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return snapshot.assets }
        return snapshot.assets.filter { $0.matchesSearch(trimmed) }
    }

    /// Returns resolved URL + Bearer auth headers for displaying thumbnails or streaming videos in `WorkspaceAssetsView`.
    func serverAssetMediaRequestInfo(
        forWorkspaceId workspaceId: String,
        asset: ServerAssetItem,
        thumbnail: Bool = false
    ) -> (url: URL, headers: [String: String])? {
        guard let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connection(for: ws) else {
            return nil
        }
        return serverAssetMediaRequestInfo(connection: conn, token: token(for: conn), asset: asset, thumbnail: thumbnail)
    }

    func serverAssetMediaRequestInfo(
        connection conn: ServerConnection, token: String?, asset: ServerAssetItem, thumbnail: Bool
    ) -> (url: URL, headers: [String: String])? {
        let url = thumbnail
            ? comfyClient.assetPreviewURL(connection: conn, asset: asset)
            : comfyClient.assetContentURL(connection: conn, asset: asset)
        guard let url else { return nil }
        let dest = (thumbnail || asset.kind == .image) ? "image" : "video"
        let headers = comfyClient.assetAuthHeaders(token: token, destination: dest)
        return (url, headers)
    }

    // MARK: - Fetch, Pagination & Offline Preservation

    /// Runs a user-initiated Assets pull-to-refresh inside an unstructured task so releasing the
    /// `.refreshable` gesture never cancels the request mid-flight (`-999`), while real network failures
    /// immediately surface offline state.
    func runProtectedServerAssetsRefresh(forWorkspaceId workspaceId: String, limit: Int = 200) async {
        let task: Task<Void, Never>
        if let existing = activeServerAssetsRefreshTasks[workspaceId] {
            task = existing
        } else {
            let created = Task { @MainActor [weak self] in
                defer { self?.activeServerAssetsRefreshTasks[workspaceId] = nil }
                await self?.refreshServerAssets(forWorkspaceId: workspaceId, limit: limit)
            }
            activeServerAssetsRefreshTasks[workspaceId] = created
            task = created
        }
        await task.value
    }

    /// Refreshes the first page of server input assets (images & videos only) for `workspaceId`.
    /// On network failure, preserves previously cached assets and `lastSyncedAt` for offline browsing
    /// AND updates connection online state (strictly ignoring cancellation / `-999`).
    func refreshServerAssets(forWorkspaceId workspaceId: String, limit: Int = 200) async {
        ensureServerAssetsCacheLoaded()
        guard let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connection(for: ws) else {
            return
        }
        let key = Self.serverAssetsKey(for: conn)
        var current = serverAssetsByServerKey[key] ?? ServerAssetsSnapshot(serverKey: key)
        current.isLoading = true
        current.lastError = nil
        serverAssetsByServerKey[key] = current

        let tok = token(for: conn)
        let cachedObjInfo = objectInfoByConnection[conn.id]
        do {
            let page = try await comfyClient.fetchServerAssets(
                connection: conn,
                token: tok,
                limit: limit,
                after: nil,
                cachedObjectInfo: cachedObjInfo
            )
            markConnectionReachable(conn.id, revision: conn.revision)
            var updated = serverAssetsByServerKey[key] ?? ServerAssetsSnapshot(serverKey: key)
            updated.capability = page.capability
            updated.assets = page.assets
            updated.totalCount = page.totalCount
            updated.hasMore = page.hasMore
            updated.nextCursor = page.nextCursor
            updated.lastSyncedAt = Date()
            updated.lastError = nil
            updated.isLoading = false
            updated.isLoadingMore = false
            serverAssetsByServerKey[key] = updated
            persistServerAssetsCacheAsync()
        } catch {
            if ComfyAPIError.isCancellationError(error) || Task.isCancelled {
                var unchanged = serverAssetsByServerKey[key] ?? ServerAssetsSnapshot(serverKey: key)
                unchanged.isLoading = false
                serverAssetsByServerKey[key] = unchanged
                return
            }
            // Preserve offline cache intact and mark connection offline on real network failures
            var preserved = serverAssetsByServerKey[key] ?? ServerAssetsSnapshot(serverKey: key)
            preserved.isLoading = false
            preserved.lastError = error.localizedDescription
            serverAssetsByServerKey[key] = preserved
            recordConnectionNetworkFailure(
                error,
                forConnectionId: conn.id,
                expectedRevision: conn.revision,
                expectedHost: conn.host
            )
        }
    }

    /// Loads the next cursor page of assets when `snapshot.hasMore` and `snapshot.nextCursor` are present.
    func loadMoreServerAssets(forWorkspaceId workspaceId: String, limit: Int = 200) async {
        ensureServerAssetsCacheLoaded()
        guard let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connection(for: ws) else {
            return
        }
        let key = Self.serverAssetsKey(for: conn)
        guard var current = serverAssetsByServerKey[key],
              current.capability == .full,
              current.hasMore,
              let cursor = current.nextCursor, !cursor.isEmpty,
              !current.isLoading,
              !current.isLoadingMore else {
            return
        }

        current.isLoadingMore = true
        current.lastError = nil
        serverAssetsByServerKey[key] = current

        let tok = token(for: conn)
        do {
            let page = try await comfyClient.fetchServerAssets(
                connection: conn,
                token: tok,
                limit: limit,
                after: cursor
            )
            markConnectionReachable(conn.id, revision: conn.revision)
            var updated = serverAssetsByServerKey[key] ?? current
            var existingIDs = Set(updated.assets.map(\.id))
            for item in page.assets where existingIDs.insert(item.id).inserted {
                updated.assets.append(item)
            }
            updated.totalCount = max(page.totalCount, updated.assets.count)
            updated.hasMore = page.hasMore
            updated.nextCursor = page.nextCursor
            updated.lastSyncedAt = Date()
            updated.lastError = nil
            updated.isLoadingMore = false
            serverAssetsByServerKey[key] = updated
            persistServerAssetsCacheAsync()
        } catch {
            if ComfyAPIError.isCancellationError(error) || Task.isCancelled {
                var unchanged = serverAssetsByServerKey[key] ?? current
                unchanged.isLoadingMore = false
                serverAssetsByServerKey[key] = unchanged
                return
            }
            var preserved = serverAssetsByServerKey[key] ?? current
            preserved.isLoadingMore = false
            preserved.lastError = error.localizedDescription
            serverAssetsByServerKey[key] = preserved
            recordConnectionNetworkFailure(
                error,
                forConnectionId: conn.id,
                expectedRevision: conn.revision,
                expectedHost: conn.host
            )
        }
    }

    // MARK: - Streaming Upload, Rename & Concurrency-Limited Batch Delete

    /// Streams an on-disk image or video file to the workspace's ComfyUI server (900s `mediaSession`, zero double memory)
    /// and updates the shared per-server asset cache for all workspaces pointing to that server.
    @discardableResult
    func uploadServerAsset(
        forWorkspaceId workspaceId: String,
        fileURL: URL,
        filename: String,
        mimeType: String
    ) async throws -> ServerAssetItem {
        ensureServerAssetsCacheLoaded()
        guard let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connection(for: ws) else {
            throw ComfyAPIError.invalidAddress
        }
        guard conn.online else {
            throw ComfyAPIError.unreachable("Server is offline. Reconnect to upload assets.")
        }

        let key = Self.serverAssetsKey(for: conn)
        let currentCapability = serverAssetsByServerKey[key]?.capability ?? .unknown
        let tok = token(for: conn)

        let uploaded: ServerAssetItem
        let resolvedCapability: ServerAssetsCapability
        do {
            (uploaded, resolvedCapability) = try await PortalBackgroundTask.withBackgroundTime(name: "com.comfyportal.uploadServerAsset") {
                try await comfyClient.uploadServerAssetFile(
                    connection: conn,
                    token: tok,
                    fileURL: fileURL,
                    filename: filename,
                    mimeType: mimeType,
                    capability: currentCapability
                )
            }
        } catch {
            recordConnectionNetworkFailure(
                error,
                forConnectionId: conn.id,
                expectedRevision: conn.revision,
                expectedHost: conn.host
            )
            throw error
        }

        markConnectionReachable(conn.id, revision: conn.revision)
        var snapshot = serverAssetsByServerKey[key] ?? ServerAssetsSnapshot(serverKey: key)
        snapshot.capability = resolvedCapability
        snapshot.assets.removeAll { $0.id == uploaded.id || $0.loaderPath == uploaded.loaderPath }
        snapshot.assets.insert(uploaded, at: 0)
        snapshot.totalCount = max(snapshot.totalCount + 1, snapshot.assets.count)
        snapshot.lastSyncedAt = Date()
        snapshot.lastError = nil
        serverAssetsByServerKey[key] = snapshot
        persistServerAssetsCacheAsync()

        // Keep loader dropdown schemas fresh in the background
        Task { [weak self] in
            _ = await self?.refreshObjectInfo(for: conn.id)
        }
        return uploaded
    }

    /// Renames a server asset via `PUT /api/assets/{id}` and updates all workspaces sharing the server.
    @discardableResult
    func renameServerAsset(
        forWorkspaceId workspaceId: String,
        assetId: String,
        newName: String
    ) async throws -> ServerAssetItem {
        ensureServerAssetsCacheLoaded()
        guard let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connection(for: ws) else {
            throw ComfyAPIError.invalidAddress
        }
        guard conn.online else {
            throw ComfyAPIError.unreachable("Server is offline. Reconnect to rename assets.")
        }
        let key = Self.serverAssetsKey(for: conn)
        if let snap = serverAssetsByServerKey[key], snap.capability == .fallbackLegacy {
            throw ComfyAPIError.rejected("This server does not support renaming assets.")
        }
        if let existing = serverAssetsByServerKey[key]?.assets.first(where: { $0.id == assetId }),
           !existing.canMutateOnServer {
            throw ComfyAPIError.rejected("This asset cannot be renamed on the server.")
        }

        let updated: ServerAssetItem
        do {
            updated = try await comfyClient.renameServerAsset(
                connection: conn,
                token: token(for: conn),
                assetId: assetId,
                newName: newName
            )
        } catch {
            recordConnectionNetworkFailure(
                error,
                forConnectionId: conn.id,
                expectedRevision: conn.revision,
                expectedHost: conn.host
            )
            throw error
        }
        markConnectionReachable(conn.id, revision: conn.revision)

        var snapshot = serverAssetsByServerKey[key] ?? ServerAssetsSnapshot(serverKey: key, capability: .full)
        if let idx = snapshot.assets.firstIndex(where: { $0.id == assetId }) {
            snapshot.assets[idx] = updated
        } else {
            snapshot.assets.insert(updated, at: 0)
        }
        snapshot.lastSyncedAt = Date()
        snapshot.lastError = nil
        serverAssetsByServerKey[key] = snapshot
        persistServerAssetsCacheAsync()
        return updated
    }

    /// Deletes one or more server assets via `DELETE /api/assets/{id}` with bounded concurrency,
    /// removing succeeded items from the shared cache and summarizing any partial failures.
    func deleteServerAssets(
        forWorkspaceId workspaceId: String,
        assetIDs: [String],
        maxConcurrency: Int = 4
    ) async -> ServerAssetsBatchDeleteResult {
        ensureServerAssetsCacheLoaded()
        let uniqueIDs = Array(NSOrderedSet(array: assetIDs).compactMap { $0 as? String })
        guard !uniqueIDs.isEmpty else {
            return ServerAssetsBatchDeleteResult(deletedIDs: [], failed: [:])
        }
        guard let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connection(for: ws) else {
            let errMap = Dictionary(uniqueKeysWithValues: uniqueIDs.map { ($0, "Server unavailable.") })
            return ServerAssetsBatchDeleteResult(deletedIDs: [], failed: errMap)
        }
        guard conn.online else {
            let errMap = Dictionary(uniqueKeysWithValues: uniqueIDs.map { ($0, "Server is offline.") })
            return ServerAssetsBatchDeleteResult(deletedIDs: [], failed: errMap)
        }

        let key = Self.serverAssetsKey(for: conn)
        if let snap = serverAssetsByServerKey[key], snap.capability == .fallbackLegacy {
            let errMap = Dictionary(uniqueKeysWithValues: uniqueIDs.map { ($0, "This server does not support deleting assets.") })
            return ServerAssetsBatchDeleteResult(deletedIDs: [], failed: errMap)
        }

        let tok = token(for: conn)
        let client = comfyClient
        let limit = max(1, min(8, maxConcurrency))
        var deletedIDs: [String] = []
        var failed: [String: String] = [:]
        var firstNetworkError: Error? = nil

        for start in stride(from: 0, to: uniqueIDs.count, by: limit) {
            let chunk = Array(uniqueIDs[start..<min(uniqueIDs.count, start + limit)])
            await withTaskGroup(of: (String, Error?).self) { group in
                for id in chunk {
                    group.addTask {
                        do {
                            try await client.deleteServerAsset(connection: conn, token: tok, assetId: id)
                            return (id, nil)
                        } catch {
                            return (id, error)
                        }
                    }
                }
                for await (id, err) in group {
                    if let err {
                        failed[id] = err.localizedDescription
                        if firstNetworkError == nil {
                            firstNetworkError = err
                        }
                    } else {
                        deletedIDs.append(id)
                    }
                }
            }
        }

        if !deletedIDs.isEmpty {
            markConnectionReachable(conn.id, revision: conn.revision)
            let deletedSet = Set(deletedIDs)
            var snapshot = serverAssetsByServerKey[key] ?? ServerAssetsSnapshot(serverKey: key, capability: .full)
            snapshot.assets.removeAll { deletedSet.contains($0.id) }
            snapshot.totalCount = max(0, snapshot.totalCount - deletedIDs.count)
            snapshot.lastSyncedAt = Date()
            snapshot.lastError = nil
            serverAssetsByServerKey[key] = snapshot
            persistServerAssetsCacheAsync()
        } else if let firstNetworkError {
            recordConnectionNetworkFailure(
                firstNetworkError,
                forConnectionId: conn.id,
                expectedRevision: conn.revision,
                expectedHost: conn.host
            )
        }

        return ServerAssetsBatchDeleteResult(deletedIDs: deletedIDs, failed: failed)
    }

    // MARK: - Zero-Reupload "Use in workflow" Delivery

    /// Lists all unlinked `Load Image` / `Load Video` node targets in `workspaceId` compatible with `asset.kind`.
    func eligibleWorkflowTargets(
        for asset: ServerAssetItem,
        inWorkspaceId workspaceId: String
    ) -> [ServerAssetWorkflowTarget] {
        guard let ws = workspaces.first(where: { $0.id == workspaceId }) else { return [] }
        let schemasByClass = connection(for: ws).flatMap { objectInfoByConnection[$0.id] } ?? [:]
        let wsWorkflows = workflows
            .filter { $0.workspaceId == workspaceId && !$0.isHidden }
            .sorted { lhs, rhs in
                if lhs.savedAt != rhs.savedAt { return lhs.savedAt > rhs.savedAt }
                return lhs.title.localizedCaseInsensitiveCompare(rhs.title) == .orderedAscending
            }

        var targets: [ServerAssetWorkflowTarget] = []
        for wf in wsWorkflows {
            let orderedNodeIDs = wf.nodes.keys.sorted {
                if let a = Int($0), let b = Int($1) { return a < b }
                return $0 < $1
            }
            for nodeId in orderedNodeIDs {
                guard let node = wf.nodes[nodeId], !wf.bypassedNodeIDs.contains(nodeId) else { continue }
                let classSchema = schemasByClass[node.classType] ?? [:]
                let candidateKeys = Array(Set(node.inputs.keys).union(classSchema.keys)).sorted()
                for key in candidateKeys {
                    if node.inputs[key]?.isLink == true { continue }
                    guard let desc = NodeMediaHelpers.mediaDescriptor(for: node, key: key, schema: classSchema[key]),
                          desc.kind == asset.kind.nodeMediaKind else {
                        continue
                    }
                    targets.append(
                        ServerAssetWorkflowTarget(
                            workspaceId: workspaceId,
                            workflow: wf,
                            node: node,
                            inputKey: key
                        )
                    )
                }
            }
        }
        return targets
    }

    /// Stages a server asset that ALREADY exists on the ComfyUI server into a single-use delivery
    /// with `preuploadedServerFilename = asset.loaderPath` so the node editor selects it without re-uploading.
    @discardableResult
    func stageServerAssetForWorkflow(
        asset: ServerAssetItem,
        workspaceId: String,
        workflowId: String,
        targetNodeId: String,
        targetInputKey: String
    ) -> String? {
        invalidateSharedMediaDelivery()
        guard let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connection(for: ws),
              let wf = workflows.first(where: { $0.id == workflowId && $0.workspaceId == workspaceId }),
              let node = wf.nodes[targetNodeId],
              !asset.loaderPath.isEmpty else {
            return nil
        }
        let mediaKind = asset.kind.nodeMediaKind
        if mediaKind == .image {
            let classSchema = objectInfoByConnection[conn.id]?[node.classType] ?? [:]
            let isValidImageTarget = NodeMediaHelpers.sharedImageTarget(in: wf, nodeId: targetNodeId) != nil
                || NodeMediaHelpers.mediaDescriptor(for: node, key: targetInputKey, schema: classSchema[targetInputKey])?.kind == .image
            guard isValidImageTarget, node.inputs[targetInputKey]?.isLink != true else { return nil }
        } else {
            guard node.inputs[targetInputKey]?.isLink != true else { return nil }
        }

        let ext = (asset.loaderPath as NSString).pathExtension.lowercased()
        let delivery = StagedSharedMediaDelivery(
            id: UUID().uuidString,
            workspaceId: workspaceId,
            connectionId: conn.id,
            connectionRevision: conn.revision,
            workflowId: workflowId,
            targetNodeId: targetNodeId,
            targetInputKey: targetInputKey,
            mediaKind: mediaKind,
            filename: asset.filenameOnly,
            ext: ext.isEmpty ? mediaKind.defaultExt : ext,
            data: Data(),
            quickActionId: nil,
            targetNodeSnapshot: node,
            preuploadedServerFilename: asset.loaderPath
        )
        pendingSharedMediaDelivery = delivery
        return delivery.id
    }

    /// Sends a `ServerAssetItem` directly into the target workflow's `Load Image` / `Load Video` node editor
    /// without re-uploading the file, leaving the draft awaiting explicit Apply (never auto-runs).
    @discardableResult
    func openServerAssetInWorkflow(
        asset: ServerAssetItem,
        workspaceId: String,
        workflowId: String,
        targetNodeId: String,
        targetInputKey: String,
        preserveCurrentRoute: Bool = true
    ) -> Bool {
        guard let deliveryId = stageServerAssetForWorkflow(
            asset: asset,
            workspaceId: workspaceId,
            workflowId: workflowId,
            targetNodeId: targetNodeId,
            targetInputKey: targetInputKey
        ) else {
            return false
        }
        return openWorkflowForSharedMedia(
            workspaceId: workspaceId,
            workflowId: workflowId,
            targetNodeId: targetNodeId,
            deliveryId: deliveryId,
            preserveCurrentRoute: preserveCurrentRoute,
            preselectedServerMedia: PreselectedServerMedia(
                nodeId: targetNodeId,
                inputKey: targetInputKey,
                filename: asset.loaderPath
            )
        )
    }
}
