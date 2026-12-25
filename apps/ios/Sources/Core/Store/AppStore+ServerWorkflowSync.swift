import Foundation

enum ServerWorkflowSyncStatus: Equatable {
    case idle
    case syncing
    case ready(Date?)
    case unsupported
    case failed(String)

    var isSyncing: Bool {
        if case .syncing = self { return true }
        return false
    }
}

/// Ports legacy 1089 ComfyUI Portal Extension workflow sync (`sync-workflows.ts` & `workflow-store.ts`):
/// - `GET /api/cpe/workflow/list` (404/405 -> `.unsupported`, not an error)
/// - `GET /cpe/workflow/get-and-convert?filename=...`
/// - Single-flight per workspace, connection identity guard across every await
/// - Full list required to mark `sourceMissing`, skip unchanged via `(modified, size, rawContent)`,
///   preserve hidden server workflows, preserve local edits via `serverSync.incoming` ("Update available"),
///   surface partial failure with "Pull to retry".
extension AppStore {
    private struct SyncIdentity: Equatable {
        let workspaceId: String
        let connectionId: String
        let revision: Int
        let host: String
        let useSSL: Bool
    }

    private static var pendingSyncs: [String: (identity: SyncIdentity, task: Task<Void, Never>)] = [:]

    private func currentSyncIdentity(for workspaceId: String) -> SyncIdentity? {
        guard let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connections.first(where: { $0.id == ws.connectionId }) else {
            return nil
        }
        return SyncIdentity(
            workspaceId: ws.id,
            connectionId: conn.id,
            revision: conn.revision,
            host: conn.host,
            useSSL: conn.useSSL
        )
    }

    func serverSyncStatus(for workspaceId: String) -> ServerWorkflowSyncStatus {
        serverSyncStatusByWorkspace[workspaceId] ?? .idle
    }

    /// The list of a server is on its way, or about to be asked for: a server that is there is read once by itself.
    /// Until then having no workflows says nothing. A reading that was broken off is over.
    func isReadingServerWorkflows(for workspace: Workspace) -> Bool {
        guard let status = serverSyncStatusByWorkspace[workspace.id] else { return connection(for: workspace)?.online == true }
        return status.isSyncing
    }

    /// Synchronizes server-hosted workflows from the ComfyUI Portal extension (single-flight per workspace).
    /// "Sync from Server" in the add menu. It reconnects first when the server was away, and always answers.
    func syncWorkflowsOnRequest(for workspaceId: String) async {
        guard let workspace = workspaces.first(where: { $0.id == workspaceId }) else { return }
        if connection(for: workspace)?.online != true {
            showToast("Reconnecting…")
            await refreshConnectionWithDiagnostics(for: workspaceId, triggerServerSync: false)
            guard connection(for: workspace)?.online == true else {
                return showToast("Can’t reach this server. Check that ComfyUI is running.")
            }
        }
        let before = workflows(in: workspaceId).count
        await syncServerWorkflows(for: workspaceId, showUserFeedback: true)
        guard case .ready = serverSyncStatus(for: workspaceId) else { return }
        if !workflows(in: workspaceId).contains(where: { $0.source == .server && $0.serverSync?.sourceMissing != true }), hiddenWorkflowCount(in: workspaceId) == 0, hiddenServerOnlyFilenames(in: workspaceId).isEmpty {
            return showToast("Nothing saved on this server yet. Save a workflow in ComfyUI first.")
        }
        let added = max(0, workflows(in: workspaceId).count - before)
        PortalHaptics.success()
        showToast(added == 0 ? "Workflows are up to date" : "Synced \(added) new \(added == 1 ? "workflow" : "workflows")")
    }

    func syncServerWorkflows(for workspaceId: String, showUserFeedback: Bool = false) async {
        guard let startIdentity = currentSyncIdentity(for: workspaceId),
              let startConn = connections.first(where: { $0.id == startIdentity.connectionId }) else {
            return
        }

        if let existing = Self.pendingSyncs[workspaceId], existing.identity == startIdentity {
            await existing.task.value
            return
        }

        let task = Task { @MainActor [weak self] in
            guard let self else { return }
            self.serverSyncStatusByWorkspace[workspaceId] = .syncing
            let tok = self.token(for: startConn)

            let files: [ServerWorkflowFile]
            do {
                files = try await self.comfyClient.listServerWorkflows(connection: startConn, token: tok)
            } catch let apiErr as ComfyAPIError where apiErr == .extensionUnavailable {
                guard self.currentSyncIdentity(for: workspaceId) == startIdentity else { return }
                self.serverSyncStatusByWorkspace[workspaceId] = .unsupported
                if showUserFeedback {
                    self.showToast("Comfy Portal extension not installed on this server")
                }
                return
            } catch {
                guard self.currentSyncIdentity(for: workspaceId) == startIdentity else { return }
                if ComfyAPIError.isCancellationError(error) || Task.isCancelled {
                    if self.serverSyncStatusByWorkspace[workspaceId]?.isSyncing == true {
                        self.serverSyncStatusByWorkspace[workspaceId] = .idle
                    }
                    return
                }
                // A saved server can be marked online from its last session.
                // A transport failure invalidates that state. A slow or protected
                // extension, malformed payload or missing endpoint does not.
                if let failure = error as? ComfyAPIError {
                    switch failure {
                    case .unreachable, .connectionRefused, .hostNotFound, .localNetworkDenied, .tlsError:
                        self.recordConnectionNetworkFailure(
                            failure, forConnectionId: startConn.id,
                            expectedRevision: startConn.revision, expectedHost: startConn.host
                        )
                    default:
                        break
                    }
                }
                let msg = (error as? LocalizedError)?.errorDescription ?? "Could not read server workflows. Pull to retry."
                self.serverSyncStatusByWorkspace[workspaceId] = .failed(msg)
                if showUserFeedback {
                    self.showToast(msg)
                }
                return
            }

            guard self.currentSyncIdentity(for: workspaceId) == startIdentity else { return }
            self.markConnectionReachable(startConn.id, revision: startConn.revision)

            // Only a complete, successful directory listing can mark removed server sources!
            let allFilenames = files.map(\.filename)
            self.reconcileServerWorkflows(workspaceId: workspaceId, presentFilenames: allFilenames, syncedAt: nil)

            // The one edited last comes first and stays first: the others line up below it, now and after a restart.
            let startedAt = Date()
            var failures: [String] = []
            for (place, file) in Self.inOrderOfArrival(files).enumerated() {
                guard self.currentSyncIdentity(for: workspaceId) == startIdentity else { return }

                // Skip hidden server workflows (never pull back user-hidden items)
                if self.hiddenServerWorkflows[workspaceId]?.contains(file.filename) == true {
                    continue
                }

                // Skip conversion if already synced with identical (modified, size, rawContent)
                if let existing = self.workflows.first(where: {
                    $0.workspaceId == workspaceId && $0.source == .server && $0.serverSync?.filename == file.filename
                }),
                   let base = existing.serverSync?.base,
                   base.modified == file.modified,
                   base.size == file.size,
                   base.rawContent == file.rawContent {
                    continue
                }

                do {
                    let convertedData = try await self.comfyClient.getAndConvertServerWorkflow(
                        connection: startConn,
                        token: tok,
                        filename: file.filename
                    )
                    guard self.currentSyncIdentity(for: workspaceId) == startIdentity else { return }

                    let defaultTitle = Self.workflowTitleFromServerFilename(file.filename)
                    let parsed = try ComfyWorkflowParser.parse(
                        data: convertedData,
                        workspaceId: workspaceId,
                        defaultTitle: defaultTitle,
                        source: .server
                    )
                    guard !parsed.nodes.isEmpty else {
                        throw ComfyAPIError.rejected("Converted workflow is empty.")
                    }

                    // Re-read latest state AFTER await: user may have edited or hidden while in flight!
                    self.receiveServerWorkflow(
                        workspaceId: workspaceId,
                        filename: file.filename,
                        parsed: parsed,
                        file: file,
                        savedAt: startedAt.addingTimeInterval(-Double(place) / 1000)
                    )
                } catch {
                    if ComfyAPIError.isCancellationError(error) || Task.isCancelled {
                        if self.serverSyncStatusByWorkspace[workspaceId]?.isSyncing == true {
                            self.serverSyncStatusByWorkspace[workspaceId] = .idle
                        }
                        return
                    }
                    failures.append(file.filename)
                }
            }

            guard self.currentSyncIdentity(for: workspaceId) == startIdentity else { return }

            if !failures.isEmpty {
                let msg = "Could not sync \(failures.count) workflow(s). Pull to retry."
                self.serverSyncStatusByWorkspace[workspaceId] = .failed(msg)
                self.showToast(msg)
                return
            }

            let now = Date()
            self.reconcileServerWorkflows(workspaceId: workspaceId, presentFilenames: allFilenames, syncedAt: now)
            self.serverSyncStatusByWorkspace[workspaceId] = .ready(now)
        }

        Self.pendingSyncs[workspaceId] = (startIdentity, task)
        await task.value
        if Self.pendingSyncs[workspaceId]?.identity == startIdentity {
            Self.pendingSyncs.removeValue(forKey: workspaceId)
        }
    }

    /// Newest first. Files of the same moment keep the order of the server.
    static func inOrderOfArrival(_ files: [ServerWorkflowFile]) -> [ServerWorkflowFile] {
        files.enumerated()
            .sorted { $0.element.modified == $1.element.modified ? $0.offset < $1.offset : $0.element.modified > $1.element.modified }
            .map(\.element)
    }

    nonisolated static func workflowTitleFromServerFilename(_ filename: String) -> String {
        let leaf = filename.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? filename
        if leaf.lowercased().hasSuffix(".json") {
            let trimmed = String(leaf.dropLast(5))
            if !trimmed.isEmpty { return trimmed }
        }
        return leaf.isEmpty ? "Workflow" : leaf
    }

    func reconcileServerWorkflows(workspaceId: String, presentFilenames: [String], syncedAt: Date?) {
        let present = Set(presentFilenames)
        var changed = false
        for idx in workflows.indices {
            guard workflows[idx].workspaceId == workspaceId,
                  workflows[idx].source == .server,
                  var sync = workflows[idx].serverSync else {
                continue
            }
            let missing = !present.contains(sync.filename)
            let nextIncoming = missing ? nil : sync.incoming
            if sync.sourceMissing != missing || sync.incoming != nextIncoming {
                sync.sourceMissing = missing
                sync.incoming = nextIncoming
                workflows[idx].serverSync = sync
                changed = true
            }
        }
        if let syncedAt {
            lastServerSyncByWorkspace[workspaceId] = syncedAt
            changed = true
        }
        if changed {
            saveToDisk()
        }
    }

    func receiveServerWorkflow(
        workspaceId: String,
        filename: String,
        parsed: WorkflowDocument,
        file: ServerWorkflowFile,
        savedAt: Date? = nil
    ) {
        if hiddenServerWorkflows[workspaceId]?.contains(filename) == true {
            return
        }
        let now = Date()
        let baseTitle = Self.workflowTitleFromServerFilename(filename)
        let incomingSnap = ServerWorkflowSnapshot(
            name: baseTitle,
            nodes: parsed.nodes,
            modified: file.modified,
            size: file.size,
            rawContent: file.rawContent
        )

        if let idx = workflows.firstIndex(where: {
            $0.workspaceId == workspaceId && $0.source == .server && $0.serverSync?.filename == filename
        }) {
            let existing = workflows[idx]
            let base = existing.serverSync?.base
            let dirty = existing.hasLocalServerWorkflowChanges

            if base == nil || dirty {
                let differs = existing.title != incomingSnap.name ||
                    WorkflowDocument.canonicalNodesSignature(existing.nodes) != WorkflowDocument.canonicalNodesSignature(incomingSnap.nodes)
                let changedFromBase = base == nil ||
                    WorkflowDocument.canonicalNodesSignature(base!.nodes) != WorkflowDocument.canonicalNodesSignature(incomingSnap.nodes) ||
                    base!.name != incomingSnap.name
                workflows[idx].serverSync = ServerWorkflowSyncState(
                    filename: filename,
                    base: base ?? incomingSnap,
                    incoming: (changedFromBase && differs) ? incomingSnap : nil,
                    sourceMissing: false,
                    lastSyncedAt: now
                )
                saveToDisk()
                return
            }

            // Untouched local server workflow -> seamlessly update to latest server snapshot
            let uniqueTitle = nextAvailableWorkflowNameExcluding(base: incomingSnap.name, inWorkspaceId: workspaceId, excludingId: existing.id)
            workflows[idx].title = uniqueTitle
            workflows[idx].nodes = parsed.nodes
            workflows[idx].pinnedNodeIDs = parsed.pinnedNodeIDs
            workflows[idx].savedAt = now
            workflows[idx].revision += 1
            workflows[idx].serverSync = ServerWorkflowSyncState(
                filename: filename,
                base: ServerWorkflowSnapshot(
                    name: uniqueTitle,
                    nodes: parsed.nodes,
                    modified: file.modified,
                    size: file.size,
                    rawContent: file.rawContent
                ),
                incoming: nil,
                sourceMissing: false,
                lastSyncedAt: now
            )
            saveToDisk()
            return
        }

        // Brand-new server workflow
        let uniqueTitle = nextAvailableWorkflowName(base: baseTitle, inWorkspaceId: workspaceId)
        var doc = parsed
        doc.title = uniqueTitle
        doc.source = .server
        if let savedAt { doc.savedAt = savedAt }
        doc.serverSync = ServerWorkflowSyncState(
            filename: filename,
            base: ServerWorkflowSnapshot(
                name: uniqueTitle,
                nodes: parsed.nodes,
                modified: file.modified,
                size: file.size,
                rawContent: file.rawContent
            ),
            incoming: nil,
            sourceMissing: false,
            lastSyncedAt: now
        )
        workflowArrivals.add(doc.id, at: now)
        workflows.append(doc)
        recordWorkflowHistory(doc)
        saveToDisk()
    }

    private func nextAvailableWorkflowNameExcluding(base: String, inWorkspaceId wsId: String, excludingId: String) -> String {
        var seen = Set<String>()
        for wf in workflows where wf.workspaceId == wsId && wf.id != excludingId {
            seen.insert(foldWorkflowName(wf.title))
        }
        let clean = base.trimmingCharacters(in: .whitespacesAndNewlines)
        let root = clean.isEmpty ? "Workflow" : clean
        if !seen.contains(foldWorkflowName(root)) { return root }
        var idx = 1
        var candidate = "\(root) copy"
        while seen.contains(foldWorkflowName(candidate)) {
            idx += 1
            candidate = "\(root) copy \(idx)"
        }
        return candidate
    }

    /// Applies an incoming server update (optionally preserving local edits as an imported copy).
    func applyServerWorkflowUpdate(workflowId: String, keepLocalCopy: Bool = false) {
        guard let idx = workflows.firstIndex(where: { $0.id == workflowId }),
              let sync = workflows[idx].serverSync,
              let incoming = sync.incoming,
              !sync.sourceMissing else {
            return
        }
        let record = workflows[idx]
        let wsId = record.workspaceId

        if keepLocalCopy {
            let copyName = nextAvailableWorkflowName(base: "\(record.title) (local copy)", inWorkspaceId: wsId)
            let localCopy = WorkflowDocument(
                id: UUID().uuidString,
                workspaceId: wsId,
                title: copyName,
                source: .imported,
                nodes: record.nodes,
                pinnedNodeIDs: record.pinnedNodeIDs,
                bypassedNodeIDs: record.bypassedNodeIDs,
                randomizeSeedNodeIDs: record.randomizeSeedNodeIDs,
                isFavorite: false,
                pinOrder: 0,
                isHidden: false,
                coverWorkId: record.coverWorkId,
                coverImageFilename: record.coverImageFilename,
                noCover: record.noCover,
                historyKey: UUID().uuidString,
                serverSync: nil,
                revision: 1,
                savedAt: Date()
            )
            workflows.insert(localCopy, at: 0)
            recordWorkflowHistory(localCopy)
        }

        guard let liveIdx = workflows.firstIndex(where: { $0.id == workflowId }) else { return }
        let uniqueTitle = nextAvailableWorkflowNameExcluding(base: incoming.name, inWorkspaceId: wsId, excludingId: workflowId)
        workflows[liveIdx].title = uniqueTitle
        workflows[liveIdx].nodes = incoming.nodes
        workflows[liveIdx].savedAt = Date()
        workflows[liveIdx].revision += 1
        workflows[liveIdx].serverSync = ServerWorkflowSyncState(
            filename: sync.filename,
            base: ServerWorkflowSnapshot(
                name: uniqueTitle,
                nodes: incoming.nodes,
                modified: incoming.modified,
                size: incoming.size,
                rawContent: incoming.rawContent
            ),
            incoming: nil,
            sourceMissing: false,
            lastSyncedAt: Date()
        )
        saveToDisk()
        showToast(keepLocalCopy ? "Updated & saved local copy" : "Updated from server")
    }

    /// Detaches a server-synced workflow into an independent local Imported workflow and hides the server source filename.
    func keepServerWorkflowAsImported(workflowId: String) {
        guard let idx = workflows.firstIndex(where: { $0.id == workflowId }),
              let filename = workflows[idx].serverSync?.filename else {
            return
        }
        let wsId = workflows[idx].workspaceId
        workflows[idx].source = .imported
        workflows[idx].serverSync = nil
        workflows[idx].revision += 1
        recordHiddenServerFilename(filename, inWorkspaceId: wsId)
        saveToDisk()
        showToast("Kept as local workflow")
    }

    func recordHiddenServerFilename(_ filename: String, inWorkspaceId wsId: String) {
        var list = hiddenServerWorkflows[wsId] ?? []
        if !list.contains(filename) {
            list.append(filename)
            hiddenServerWorkflows[wsId] = list
        }
    }

    func restoreHiddenServerWorkflow(workspaceId: String, filename: String? = nil) {
        if let filename {
            hiddenServerWorkflows[workspaceId] = (hiddenServerWorkflows[workspaceId] ?? []).filter { $0 != filename }
        } else {
            hiddenServerWorkflows[workspaceId] = []
        }
        saveToDisk()
        Task { [weak self] in
            await self?.syncServerWorkflows(for: workspaceId)
        }
    }
}
