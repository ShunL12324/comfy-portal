import Foundation

/// Quick Action, single-use shared media handoff, incoming share workflow review,
/// Gallery `Use in workflow`, and per-folder model catalogue/preview syncing.
extension AppStore {
    // MARK: - Quick Action Management (Single Active Shortcut)

    func isQuickActionActive(workspaceId: String, workflowId: String, nodeId: String) -> Bool {
        guard let action = quickAction,
              let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connection(for: ws) else {
            return false
        }
        return action.workspaceId == workspaceId
            && action.workflowId == workflowId
            && action.targetNodeId == nodeId
            && action.connectionId == conn.id
            && action.connectionRevision == conn.revision
    }

    func hasValidQuickActionTarget(_ action: QuickAction) -> Bool {
        guard let ws = workspaces.first(where: { $0.id == action.workspaceId }),
              let conn = connection(for: ws),
              conn.id == action.connectionId,
              conn.revision == action.connectionRevision,
              let wf = workflows.first(where: { $0.id == action.workflowId && $0.workspaceId == ws.id }),
              NodeMediaHelpers.sharedImageTarget(in: wf, nodeId: action.targetNodeId) != nil else {
            return false
        }
        return true
    }

    static func isSameQuickAction(_ lhs: QuickAction?, _ rhs: QuickAction?) -> Bool {
        guard let lhs, let rhs else { return false }
        return lhs.id == rhs.id
            && lhs.workspaceId == rhs.workspaceId
            && lhs.connectionId == rhs.connectionId
            && lhs.connectionRevision == rhs.connectionRevision
            && lhs.workflowId == rhs.workflowId
            && lhs.targetNodeId == rhs.targetNodeId
    }

    /// Only one input at a time receives the pictures other apps share. Taking over from another one can be undone.
    @discardableResult
    func setQuickAction(workspaceId: String, workflowId: String, nodeId: String) -> Bool {
        guard let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connection(for: ws),
              let wf = workflows.first(where: { $0.id == workflowId && $0.workspaceId == workspaceId }),
              let node = NodeMediaHelpers.sharedImageTarget(in: wf, nodeId: nodeId) else {
            return false
        }
        let name = "\(wf.title) - \(node.title)"
        let previous = quickAction.flatMap { hasValidQuickActionTarget($0) ? $0 : nil }
        let next = QuickAction(
            id: UUID().uuidString,
            name: name,
            workspaceId: workspaceId,
            connectionId: conn.id,
            connectionRevision: conn.revision,
            workflowId: workflowId,
            targetNodeId: nodeId,
            createdAt: Date()
        )
        quickAction = next
        saveToDisk()
        if let previous {
            showToast("Moved here from “\(previous.name)”", undo: { [weak self] in
                guard let self, quickAction?.id == next.id else { return }
                quickAction = previous
                saveToDisk()
            })
        }
        return true
    }

    func clearQuickAction() {
        guard quickAction != nil else { return }
        quickAction = nil
        saveToDisk()
    }

    // MARK: - Single-Use Shared Media Handoff (Ports src/features/quick-action/services/shared-image.ts)

    func invalidateSharedMediaDelivery() {
        pendingSharedMediaDelivery = nil
        consumedSharedMediaDelivery = nil
    }

    func isStagedDeliveryStillValid(_ delivery: StagedSharedMediaDelivery) -> Bool {
        guard let ws = workspaces.first(where: { $0.id == delivery.workspaceId }),
              let conn = connection(for: ws),
              conn.id == delivery.connectionId,
              conn.revision == delivery.connectionRevision,
              let wf = workflows.first(where: { $0.id == delivery.workflowId && $0.workspaceId == ws.id }),
              let liveNode = wf.nodes[delivery.targetNodeId],
              liveNode == delivery.targetNodeSnapshot else {
            return false
        }

        if delivery.mediaKind == .image {
            let classSchema = objectInfoByConnection[conn.id]?[liveNode.classType] ?? [:]
            let isValidImageTarget = NodeMediaHelpers.sharedImageTarget(in: wf, nodeId: delivery.targetNodeId) != nil
                || NodeMediaHelpers.mediaDescriptor(
                    for: liveNode,
                    key: delivery.targetInputKey,
                    schema: classSchema[delivery.targetInputKey]
                )?.kind == .image
            guard isValidImageTarget, liveNode.inputs[delivery.targetInputKey]?.isLink != true else {
                return false
            }
        } else {
            guard liveNode.inputs[delivery.targetInputKey]?.isLink != true else {
                return false
            }
        }

        if let qaId = delivery.quickActionId {
            guard let activeQA = quickAction,
                  activeQA.id == qaId,
                  hasValidQuickActionTarget(activeQA) else {
                return false
            }
        }

        return true
    }

    @discardableResult
    func stageSharedImageFromQuickAction(
        _ action: QuickAction,
        data: Data,
        filename: String,
        ext: String
    ) -> String? {
        invalidateSharedMediaDelivery()
        guard hasValidQuickActionTarget(action),
              Self.isSameQuickAction(action, quickAction),
              let wf = workflows.first(where: { $0.id == action.workflowId && $0.workspaceId == action.workspaceId }),
              let node = wf.nodes[action.targetNodeId] else {
            return nil
        }
        let delivery = StagedSharedMediaDelivery(
            id: UUID().uuidString,
            workspaceId: action.workspaceId,
            connectionId: action.connectionId,
            connectionRevision: action.connectionRevision,
            workflowId: action.workflowId,
            targetNodeId: action.targetNodeId,
            targetInputKey: "image",
            mediaKind: .image,
            filename: filename,
            ext: ext,
            data: data,
            quickActionId: action.id,
            targetNodeSnapshot: node
        )
        pendingSharedMediaDelivery = delivery
        return delivery.id
    }

    @discardableResult
    func stageChosenMedia(
        workspaceId: String,
        workflowId: String,
        targetNodeId: String,
        targetInputKey: String,
        mediaKind: NodeMediaKind,
        data: Data,
        filename: String,
        ext: String
    ) -> String? {
        invalidateSharedMediaDelivery()
        guard let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connection(for: ws),
              let wf = workflows.first(where: { $0.id == workflowId && $0.workspaceId == workspaceId }),
              let node = wf.nodes[targetNodeId] else {
            return nil
        }
        if mediaKind == .image {
            guard NodeMediaHelpers.sharedImageTarget(in: wf, nodeId: targetNodeId) != nil else { return nil }
        } else {
            guard node.inputs[targetInputKey]?.isLink != true else { return nil }
        }
        let delivery = StagedSharedMediaDelivery(
            id: UUID().uuidString,
            workspaceId: workspaceId,
            connectionId: conn.id,
            connectionRevision: conn.revision,
            workflowId: workflowId,
            targetNodeId: targetNodeId,
            targetInputKey: targetInputKey,
            mediaKind: mediaKind,
            filename: filename,
            ext: ext,
            data: data,
            quickActionId: nil,
            targetNodeSnapshot: node
        )
        pendingSharedMediaDelivery = delivery
        return delivery.id
    }

    func consumeSharedMediaDelivery(
        id: String,
        workspaceId: String,
        workflowId: String,
        targetNodeId: String
    ) -> StagedSharedMediaDelivery? {
        guard let pending = pendingSharedMediaDelivery, pending.id == id else {
            return nil
        }
        pendingSharedMediaDelivery = nil
        guard pending.workspaceId == workspaceId,
              pending.workflowId == workflowId,
              pending.targetNodeId == targetNodeId,
              isStagedDeliveryStillValid(pending) else {
            return nil
        }
        consumedSharedMediaDelivery = (id: pending.id, delivery: pending)
        return pending
    }

    func wasSharedMediaDeliveryConsumed(_ id: String) -> Bool {
        consumedSharedMediaDelivery?.id == id
    }

    func isSharedMediaDeliveryCurrent(_ id: String) -> Bool {
        guard let consumed = consumedSharedMediaDelivery,
              consumed.id == id,
              let delivery = consumed.delivery else {
            return false
        }
        return isStagedDeliveryStillValid(delivery)
    }

    func finishSharedMediaDelivery(_ id: String) {
        if consumedSharedMediaDelivery?.id == id {
            consumedSharedMediaDelivery = (id: id, delivery: nil)
        }
    }

    func clearActiveRunPreselectedServerMedia() {
        guard activeRunSession?.preselectedServerMedia != nil else { return }
        activeRunSession?.preselectedServerMedia = nil
    }

    /// Opens the target workflow straight to `targetNodeId` so the shared image uploads into the draft
    /// awaiting Apply (never auto-generates).
    @discardableResult
    func openWorkflowForSharedMedia(
        workspaceId: String,
        workflowId: String,
        targetNodeId: String,
        deliveryId: String,
        preserveCurrentRoute: Bool = false,
        preselectedServerMedia: PreselectedServerMedia? = nil
    ) -> Bool {
        guard let wf = workflows.first(where: { $0.id == workflowId && $0.workspaceId == workspaceId }),
              wf.nodes[targetNodeId] != nil else {
            invalidateSharedMediaDelivery()
            return false
        }
        if activeWorkspaceId != workspaceId {
            switchWorkspace(to: workspaceId, preserveRoute: preserveCurrentRoute)
        }
        if !preserveCurrentRoute {
            setWorkspaceSection(.workflows)
            activeRoute = .home
        }
        activeRunSession = RunSessionDraft(
            id: UUID().uuidString,
            workspaceId: workspaceId,
            sourceWorkflowId: wf.id,
            sourceWorkId: nil,
            document: wf,
            initialEditingNodeId: targetNodeId,
            pendingSharedImageDeliveryId: deliveryId,
            preselectedServerMedia: preselectedServerMedia
        )
        return true
    }

    // MARK: - Incoming Share Routing & Workflow JSON Review

    func routeIncomingSharedPayload(data: Data, filename: String, ext: String) {
        invalidateSharedMediaDelivery()
        let cleanName = Self.cleanSharedDisplayName(filename, fallbackExt: ext)
        let lowerExt = ext.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        let isImage = ["png", "jpg", "jpeg", "webp", "heic", "heif"].contains(lowerExt)
        let isJSON = lowerExt == "json"

        if isImage {
            if let action = quickAction, hasValidQuickActionTarget(action),
               let deliveryId = stageSharedImageFromQuickAction(action, data: data, filename: cleanName, ext: lowerExt),
               openWorkflowForSharedMedia(
                workspaceId: action.workspaceId,
                workflowId: action.workflowId,
                targetNodeId: action.targetNodeId,
                deliveryId: deliveryId
               ) {
                pendingSharedImport = nil
                return
            }
            // No valid Quick Action (none saved, or saved target became stale) -> open manual chooser
            pendingSharedImport = PendingSharedImport(
                id: UUID().uuidString,
                filename: cleanName,
                ext: lowerExt,
                data: data,
                isImage: true,
                isUnsupported: false,
                sourceStale: quickAction != nil,
                receivedAt: Date()
            )
            return
        }

        if isJSON {
            pendingSharedImport = PendingSharedImport(
                id: UUID().uuidString,
                filename: cleanName,
                ext: "json",
                data: data,
                isImage: false,
                isUnsupported: false,
                sourceStale: false,
                receivedAt: Date()
            )
            return
        }

        pendingSharedImport = PendingSharedImport(
            id: UUID().uuidString,
            filename: cleanName,
            ext: lowerExt,
            data: Data(),
            isImage: false,
            isUnsupported: true,
            sourceStale: false,
            receivedAt: Date()
        )
    }

    static func cleanSharedDisplayName(_ raw: String, fallbackExt: String) -> String {
        let stripped = raw.split(whereSeparator: { $0 == "?" || $0 == "#" }).first.map(String.init) ?? raw
        let lastComponent = stripped.replacingOccurrences(of: "\\", with: "/")
            .split(separator: "/")
            .last
            .map(String.init) ?? ""
        let decoded = lastComponent.removingPercentEncoding ?? lastComponent
        let clean = decoded.split(whereSeparator: { $0 == "?" || $0 == "#" }).first.map(String.init) ?? decoded
        let final = clean.replacingOccurrences(of: "\\", with: "/")
            .split(separator: "/")
            .last
            .map(String.init)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !final.isEmpty { return final }
        return fallbackExt.isEmpty ? "File" : "Shared.\(fallbackExt)"
    }

    func isPendingImportSourceValid(_ item: PendingSharedImport) -> Bool {
        pendingSharedImport?.id == item.id
    }

    /// Reads a shared workflow file and goes on to the form that names it.
    func beginReviewPendingSharedWorkflow(targetWorkspaceId: String) async -> Result<Void, Error> {
        guard let item = pendingSharedImport, !item.isImage, !item.isUnsupported else {
            return .failure(WorkflowParseError.unsupportedFormat("Choose a workflow JSON file or an image."))
        }
        guard workspaces.contains(where: { $0.id == targetWorkspaceId }) else {
            return .failure(WorkflowParseError.unsupportedFormat("Selected server is no longer available."))
        }
        let snap = captureTargetSnapshot(workspaceId: targetWorkspaceId)
        let stem = (item.filename as NSString).deletingPathExtension.trimmingCharacters(in: .whitespacesAndNewlines)
        let defaultTitle = stem.isEmpty ? "Workflow" : stem
        do {
            let parsed = try await Task.detached(priority: .userInitiated) {
                try ComfyWorkflowParser.parse(
                    data: item.data,
                    workspaceId: targetWorkspaceId,
                    defaultTitle: defaultTitle,
                    source: .imported
                )
            }.value
            try Task.checkCancellation()
            guard pendingSharedImport?.id == item.id, activeWorkflowReview == nil else {
                return .failure(CancellationError())
            }
            guard isTargetSnapshotValid(snap) else {
                return .failure(WorkflowParseError.unsupportedFormat("The server changed. Open the file again."))
            }
            // Review must preserve the active workspace recorded in the snapshot.
            // Confirmation switches to the destination after validating both connections.
            pendingSharedImport = nil
            activeWorkflowReview = WorkflowReviewRequest(
                id: UUID().uuidString,
                mode: .sharedImport(sourceLabel: item.filename),
                document: parsed,
                targetWorkspaceId: targetWorkspaceId,
                targetSnapshot: snap,
                initialCoverWorkId: nil,
                initialCoverFilename: nil,
                initialNoCover: false
            )
            return .success(())
        } catch {
            return .failure(error)
        }
    }

    /// Confirms a manually chosen media destination (`Connection -> Workflow -> Media input`),
    /// stages a single-use delivery, and navigates directly into that node editor (never auto-runs).
    @discardableResult
    func openPendingMediaInWorkflow(
        workspaceId: String,
        workflowId: String,
        targetNodeId: String,
        targetInputKey: String
    ) -> Bool {
        guard let item = pendingSharedImport,
              item.isImage,
              isPendingImportSourceValid(item) else {
            return false
        }
        guard let deliveryId = stageChosenMedia(
            workspaceId: workspaceId,
            workflowId: workflowId,
            targetNodeId: targetNodeId,
            targetInputKey: targetInputKey,
            mediaKind: .image,
            data: item.data,
            filename: item.filename,
            ext: item.ext
        ) else {
            return false
        }
        let opened = openWorkflowForSharedMedia(
            workspaceId: workspaceId,
            workflowId: workflowId,
            targetNodeId: targetNodeId,
            deliveryId: deliveryId
        )
        if opened {
            pendingSharedImport = nil
        }
        return opened
    }

    // MARK: - Per-Folder Model Catalogue & Preview Cache

    private func modelPreviewsBaseDirectory(connectionId: String) -> URL {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return caches
            .appendingPathComponent("ModelPreviews", isDirectory: true)
            .appendingPathComponent(connectionId, isDirectory: true)
    }

    func modelPreviewURL(for entry: ServerModelEntry, connectionId: String) -> URL? {
        guard entry.hasPreview, let filename = entry.previewFilename, !filename.isEmpty else { return nil }
        let url = modelPreviewsBaseDirectory(connectionId: connectionId)
            .appendingPathComponent(entry.folder, isDirectory: true)
            .appendingPathComponent(filename)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    nonisolated private static func writeModelPreviewOffMain(
        connectionId: String,
        folder: String,
        modelName: String,
        data: Data
    ) -> String? {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let dir = caches
            .appendingPathComponent("ModelPreviews", isDirectory: true)
            .appendingPathComponent(connectionId, isDirectory: true)
            .appendingPathComponent(folder, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let safeStem = modelName
                .replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "\\", with: "_")
            let filename = "\(safeStem).preview"
            try data.write(to: dir.appendingPathComponent(filename), options: .atomic)
            return filename
        } catch {
            return nil
        }
    }

    @discardableResult
    func syncModels(
        for connectionId: String,
        folders: [String]? = nil,
        refreshPreviews: Bool = false,
        deferPreviews: Bool = false
    ) async -> Bool {
        guard let conn = connections.first(where: { $0.id == connectionId }) else { return false }
        let expectedRevision = conn.revision
        let tok = token(for: conn)
        let folderSet = Set(folders ?? NodeModelHelpers.targetModelFolders)

        var activeSet = refreshingModelFoldersByConnection[connectionId] ?? []
        activeSet.formUnion(folderSet)
        refreshingModelFoldersByConnection[connectionId] = activeSet
        defer {
            var remaining = refreshingModelFoldersByConnection[connectionId] ?? []
            remaining.subtract(folderSet)
            refreshingModelFoldersByConnection[connectionId] = remaining
        }

        let known = serverModelsByConnection[connectionId] ?? []
        let isCurrent: () -> Bool = { [weak self] in
            guard let self else { return false }
            return MainActor.assumeIsolated {
                self.connections.contains(where: { $0.id == connectionId && $0.revision == expectedRevision })
            }
        }

        let scans = await comfyClient.syncServerModels(
            connection: conn,
            token: tok,
            folders: folders,
            knownModels: known,
            refreshPreviews: refreshPreviews,
            deferPreviews: deferPreviews,
            isCurrent: { !Task.isCancelled },
            savePreview: { folder, modelName, data in
                Self.writeModelPreviewOffMain(
                    connectionId: connectionId,
                    folder: folder,
                    modelName: modelName,
                    data: data
                )
            }
        )

        guard !Task.isCancelled, isCurrent(), let scans else { return false }

        var merged = serverModelsByConnection[connectionId] ?? []
        for scan in scans {
            // Preserve existing cache if this folder failed to scan; replace if it succeeded (even if empty).
            guard let models = scan.models else { continue }
            merged.removeAll { $0.folder == scan.folder }
            merged.append(contentsOf: models)
        }
        serverModelsByConnection[connectionId] = merged
        modelCountsByConnection[connectionId] = Set(merged.map(\.id)).count

        if refreshPreviews {
            await loadObjectInfo(for: conn, forceRefresh: true)
        }
        return true
    }

    /// Called only for visible rows. Folder scanning can finish before the first preview arrives.
    func loadModelPreview(for entry: ServerModelEntry, connection: ServerConnection) async {
        guard !Task.isCancelled, modelPreviewURL(for: entry, connectionId: connection.id) == nil,
              connections.contains(where: { $0.id == connection.id && $0.revision == connection.revision }),
              let data = await comfyClient.fetchModelPreview(connection: connection, token: token(for: connection), entry: entry),
              !Task.isCancelled else { return }
        let filename = await Task.detached(priority: .utility) {
            Self.writeModelPreviewOffMain(
                connectionId: connection.id, folder: entry.folder, modelName: entry.name, data: data
            )
        }.value
        guard !Task.isCancelled, let filename,
              connections.contains(where: { $0.id == connection.id && $0.revision == connection.revision }),
              let index = serverModelsByConnection[connection.id]?.firstIndex(of: entry) else { return }
        var updated = entry
        updated.hasPreview = true
        updated.previewFilename = filename
        serverModelsByConnection[connection.id]?[index] = updated
    }

    /// The upload response is authoritative for this input, even if object_info is still indexing
    /// the file. The next independent catalogue refresh replaces these in-memory options.
    @discardableResult
    func rememberUploadedInput(
        _ filename: String, connection: ServerConnection, classType: String, key: String
    ) -> Bool {
        guard connections.contains(where: { $0.id == connection.id && $0.revision == connection.revision }) else {
            return false
        }
        guard let options = objectInfoByConnection[connection.id]?[classType]?[key]?.options,
              !options.isEmpty, !options.contains(filename) else { return true }
        objectInfoByConnection[connection.id]?[classType]?[key]?.options.append(filename)
        return true
    }

    @discardableResult
    func refreshObjectInfo(for connectionId: String) async -> Bool {
        guard let conn = connections.first(where: { $0.id == connectionId }) else { return false }
        let expectedRevision = conn.revision
        let tok = token(for: conn)
        guard let schemas = try? await comfyClient.fetchObjectInfo(connection: conn, token: tok) else {
            return false
        }
        guard connections.contains(where: { $0.id == connectionId && $0.revision == expectedRevision }) else {
            return false
        }
        objectInfoByConnection[connectionId] = schemas
        markObjectInfoLoaded(connectionId: connectionId, revision: expectedRevision)
        markConnectionReachable(connectionId, revision: expectedRevision)
        return true
    }
}
