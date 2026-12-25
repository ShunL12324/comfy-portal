import Foundation

/// The memory servers use right now. Kept apart from the store: nothing but its readers draws again for it.
@MainActor
final class ServerUsageState: ObservableObject {
    @Published var byConnection: [String: ServerUsage] = [:]
}

// MARK: - Live readings

extension AppStore {
    /// Asks a server for its memory again and again, for as long as somebody looks at it.
    func followServerUsage(of connectionID: String, every interval: Duration = .seconds(1.5)) async {
        var misses = 0
        while !Task.isCancelled {
            guard let connection = connections.first(where: { $0.id == connectionID }) else { return }
            // Coming back online needs more than a reading. That is the work of a whole refresh.
            if connection.online {
                let stats = await comfyClient.probeSystemStats(connection: connection, token: token(for: connection))
                guard !Task.isCancelled else { return }
                misses = stats == nil ? misses + 1 : 0
                // One answer can get lost. After two the server is asked why, and the page says so.
                if misses > 1 {
                    misses = 0
                    await checkReachability(of: connectionID)
                }
                guard let stats else {
                    try? await Task.sleep(for: interval)
                    continue
                }
                let usage = ServerUsage(stats)
                if !usage.isEmpty, serverUsage.byConnection[connectionID] != usage { serverUsage.byConnection[connectionID] = usage }
                if connection.gpuName != stats.gpuName { noteServerStats(stats, of: connection) }
            }
            try? await Task.sleep(for: interval)
        }
    }

    /// Asks a server that is not in use whether it is there. Nothing but the answer is loaded.
    func checkReachability(of connectionID: String) async {
        guard let connection = connections.first(where: { $0.id == connectionID }), !isCheckingConnection(connectionID) else { return }
        if !connection.online { checkingConnectionIDs.insert(connectionID) }
        defer { checkingConnectionIDs.remove(connectionID) }
        do {
            let stats = try await comfyClient.checkSystemStats(connection: connection, token: token(for: connection), timeout: 6)
            noteServerStats(stats, of: connection)
            if !connection.online && autoRecoverJobs { await recoverRecoverableJobs(forConnectionId: connectionID) }
        } catch {
            recordConnectionNetworkFailure(
                error, forConnectionId: connectionID, expectedRevision: connection.revision, expectedHost: connection.host
            )
        }
    }

    /// Keeps what a server says about itself.
    func noteServerStats(_ stats: ComfyServerStats, of connection: ServerConnection) {
        guard let index = connections.firstIndex(where: { $0.id == connection.id && $0.revision == connection.revision }) else { return }
        var next = connections[index]
        next.online = true
        next.lastFailureReason = nil
        next.lastFailureMessage = nil
        if let gpu = stats.gpuName { next.gpuName = gpu }
        if let vram = stats.vramText { next.vramText = vram }
        next.vramUsedGB = stats.vramUsedGB
        next.vramTotalGB = stats.vramTotalGB
        if let version = stats.comfyVersion { next.comfyVersion = version }
        next.latencyMs = stats.latencyMs
        let usage = ServerUsage(stats)
        if !usage.isEmpty { serverUsage.byConnection[connection.id] = usage }
        guard next != connections[index] else { return }
        connections[index] = next
        saveToDisk()
    }
}

// MARK: - Removing a server

/// A server that was taken away, with everything only this device knew about it.
private struct RemovedServer {
    let workspace: Workspace
    let place: Int
    let connection: ServerConnection?
    let token: String?
    let sshEndpoint: String?
    let workflows: [(Int, WorkflowDocument)]
    let conversations: [AgentConversation]
    let jobs: [(Int, GenerationJob)]
    let works: Set<String>
    /// Records its workflows had before the removal wrote new ones.
    let replacedRecords: [WorkflowHistoryRecord]
    let newRecords: Set<String>
    let wasActive: Bool
}

extension AppStore {
    /// Takes a server and everything that belongs to it away at once. Results stay in Gallery, workflows stay in
    /// Workflow History. Files of its conversation stay until the notice is gone: until then one tap brings
    /// the whole server back.
    func removeWorkspace(workspaceId: String) {
        guard let place = workspaces.firstIndex(where: { $0.id == workspaceId }) else { return }
        let workspace = workspaces[place], connectionID = workspace.connectionId
        let account = KeychainStore.serverTokenAccount(connectionId: connectionID)

        stopVisibleConnectionObserver(for: workspaceId)
        activeRefreshTasks.removeValue(forKey: workspaceId)?.cancel()
        activeServerAssetsRefreshTasks.removeValue(forKey: workspaceId)?.cancel()
        for job in jobs where job.workspaceId == workspaceId && job.phase.isOpen {
            activeExecutionTasks.removeValue(forKey: job.id)?.cancel()
            generationLive.liveTelemetryByJob.removeValue(forKey: job.id)
        }
        // An answer that is being written stops here. What it has said so far stays in the conversation.
        for conversation in conversations where conversation.workspaceId == workspaceId {
            cancelAgentResources(for: conversation.id)
        }

        let ownWorkflows = workflows.enumerated().filter { $0.element.workspaceId == workspaceId }.map { ($0.offset, $0.element) }
        let recordsBefore = workflowHistory
        for (_, workflow) in ownWorkflows { recordWorkflowHistory(workflow) }
        let recordIDs = Set(workflowHistory.map(\.id))
        let removed = RemovedServer(
            workspace: workspace, place: place, connection: connections.first { $0.id == connectionID },
            token: secrets.readSecret(account: account),
            sshEndpoint: secrets.readSecret(account: Self.sshEndpointAccount(connectionId: connectionID)), workflows: ownWorkflows,
            conversations: conversations.filter { $0.workspaceId == workspaceId },
            jobs: jobs.enumerated().filter { $0.element.workspaceId == workspaceId }.map { ($0.offset, $0.element) },
            works: Set(galleryWorks.filter { $0.provenance.workspaceId == workspaceId && !$0.provenance.workspaceRemoved }.map(\.id)),
            replacedRecords: recordsBefore.filter { !recordIDs.contains($0.id) },
            newRecords: recordIDs.subtracting(recordsBefore.map(\.id)), wasActive: activeWorkspaceId == workspaceId
        )
        let files = removed.conversations.reduce(into: Set<String>()) { $0.formUnion(attachmentFiles(in: $1)) }

        secrets.deleteSecret(account: account)
        secrets.deleteSecret(account: Self.sshEndpointAccount(connectionId: connectionID))
        jobs.removeAll { $0.workspaceId == workspaceId }
        workflows.removeAll { $0.workspaceId == workspaceId }
        conversations.removeAll { $0.workspaceId == workspaceId }
        for index in galleryWorks.indices where removed.works.contains(galleryWorks[index].id) {
            galleryWorks[index].provenance.workspaceRemoved = true
        }
        forgetQueue(of: workspaceId)
        forgetServerData(of: connectionID)
        connections.removeAll { $0.id == connectionID }
        workspaces.remove(at: place)
        if removed.wasActive {
            activeWorkspaceId = (workspaces.first { self.connection(for: $0)?.online == true } ?? workspaces.first)?.id
        }
        if activeRunSession?.workspaceId == workspaceId { activeRunSession = nil }
        saveToDisk()

        showToast("Removed \(workspace.name)", undo: { [weak self] in
            self?.mediaHeldForUndo.subtract(files)
            self?.restore(removed)
        }, settled: { [weak self] in
            self?.mediaHeldForUndo.subtract(files)
            self?.releaseUnusedMedia(files)
            self?.hiddenServerWorkflows[workspaceId] = nil
        })
        mediaHeldForUndo.formUnion(files)
    }

    private func restore(_ removed: RemovedServer) {
        let id = removed.workspace.id
        guard !workspaces.contains(where: { $0.id == id }) else { return }
        if var connection = removed.connection {
            if let token = removed.token {
                connection.hasToken = (try? secrets.saveSecret(token, account: KeychainStore.serverTokenAccount(connectionId: connection.id))) != nil
            }
            if let endpoint = removed.sshEndpoint {
                try? secrets.saveSecret(endpoint, account: Self.sshEndpointAccount(connectionId: connection.id))
            }
            connections.append(connection)
        }
        workspaces.insert(removed.workspace, at: min(removed.place, workspaces.count))
        for (index, workflow) in removed.workflows { workflows.insert(workflow, at: min(index, workflows.count)) }
        for (index, job) in removed.jobs { jobs.insert(job, at: min(index, jobs.count)) }
        conversations.append(contentsOf: removed.conversations)
        for index in galleryWorks.indices where removed.works.contains(galleryWorks[index].id) {
            galleryWorks[index].provenance.workspaceRemoved = false
        }
        workflowHistory.removeAll { removed.newRecords.contains($0.id) }
        workflowHistory.append(contentsOf: removed.replacedRecords)
        workflowHistory.sort { $0.savedAt > $1.savedAt }
        if removed.wasActive { activeWorkspaceId = id }
        saveToDisk()
        guard autoRecoverJobs else { return }
        // Nodes, models and runs that still go on are asked for again.
        Task {
            await refreshConnection(for: id)
            await recoverRecoverableJobs(forConnectionId: removed.workspace.connectionId)
        }
    }
}
