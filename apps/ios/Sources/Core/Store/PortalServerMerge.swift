import Foundation

// MARK: - One server, one set of workflows
// The app shows one concept, the server. Internally a `Workspace` still holds a server's workflows,
// conversations and recents, so a server and its workspace must stay one-to-one. Older data could point
// several workspaces at the same server; on load they are merged into the oldest one. Nothing is
// dropped: workflows, conversations, jobs, gallery provenance, hidden server files and the quick action
// all move to the surviving workspace (same-named workflows are kept side by side, never overwritten).

enum PortalServerMerge {
    struct Result {
        var state: PortalPersistedState
        /// Workspaces folded into another one.
        var mergedCount: Int
    }

    /// Scheme + host (+ port) in lower case: the identity of a server.
    static func endpointKey(_ connection: ServerConnection) -> String {
        endpointKey(host: connection.host, useSSL: connection.useSSL)
    }

    static func endpointKey(host: String, useSSL: Bool) -> String {
        let host = host
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return (useSSL ? "https://" : "http://") + host
    }

    static func merge(_ input: PortalPersistedState) -> Result {
        var state = input
        var connectionById: [String: ServerConnection] = [:]
        for conn in state.connections where connectionById[conn.id] == nil {
            connectionById[conn.id] = conn
        }

        // Oldest workspace per server survives.
        var survivorForKey: [String: String] = [:]
        var remap: [String: String] = [:]
        let oldestFirst = state.workspaces.enumerated().sorted {
            ($0.element.createdAt, $0.offset) < ($1.element.createdAt, $1.offset)
        }.map(\.element)
        for ws in oldestFirst {
            guard let conn = connectionById[ws.connectionId] else { continue }
            let key = endpointKey(conn)
            if let survivor = survivorForKey[key] {
                remap[ws.id] = survivor
            } else {
                survivorForKey[key] = ws.id
            }
        }
        guard !remap.isEmpty else { return Result(state: state, mergedCount: 0) }

        func target(_ id: String) -> String { remap[id] ?? id }
        let removed = state.workspaces.filter { remap[$0.id] != nil }
        let survivorName: [String: String] = Dictionary(
            state.workspaces.filter { remap[$0.id] == nil }.map { ($0.id, $0.name) },
            uniquingKeysWith: { a, _ in a }
        )

        // Survivors inherit a recent workflow / conversation when they had none.
        var survivors = state.workspaces.filter { remap[$0.id] == nil }
        for old in removed {
            guard let idx = survivors.firstIndex(where: { $0.id == target(old.id) }) else { continue }
            if survivors[idx].recentWorkflowId == nil { survivors[idx].recentWorkflowId = old.recentWorkflowId }
            if survivors[idx].activeConversationId == nil { survivors[idx].activeConversationId = old.activeConversationId }
        }
        state.workspaces = survivors

        state.workflows = state.workflows.map { wf in
            var next = wf
            next.workspaceId = target(wf.workspaceId)
            return next
        }
        state.jobs = state.jobs.map { job in
            var next = job
            next.workspaceId = target(job.workspaceId)
            return next
        }
        state.galleryWorks = state.galleryWorks.map { work in
            var next = work
            let newId = target(work.provenance.workspaceId)
            if newId != work.provenance.workspaceId {
                next.provenance.workspaceId = newId
                next.provenance.workspaceName = survivorName[newId] ?? work.provenance.workspaceName
            }
            return next
        }
        state.conversations = state.conversations.map { conv in
            let newId = target(conv.workspaceId)
            guard newId != conv.workspaceId else { return conv }
            return AgentConversation(
                id: conv.id,
                workspaceId: newId,
                title: conv.title,
                trackedWorkflowId: conv.trackedWorkflowId,
                messages: conv.messages,
                draftText: conv.draftText,
                pendingAttachments: conv.pendingAttachments,
                checkpoint: conv.checkpoint,
                updatedAt: conv.updatedAt,
                outbox: conv.outbox
            )
        }

        var hidden: [String: [String]] = [:]
        for (wsId, files) in state.hiddenServerWorkflows {
            let key = target(wsId)
            var merged = hidden[key] ?? []
            for file in files where !merged.contains(file) { merged.append(file) }
            hidden[key] = merged
        }
        state.hiddenServerWorkflows = hidden

        var lastSync: [String: Date] = [:]
        for (wsId, date) in state.lastServerSyncByWorkspace {
            let key = target(wsId)
            lastSync[key] = max(lastSync[key] ?? .distantPast, date)
        }
        state.lastServerSyncByWorkspace = lastSync

        if var qa = state.quickAction {
            qa.workspaceId = target(qa.workspaceId)
            if let ws = state.workspaces.first(where: { $0.id == qa.workspaceId }) {
                qa.connectionId = ws.connectionId
            }
            state.quickAction = qa
        }
        state.activeWorkspaceId = state.activeWorkspaceId.map(target)

        // Drop connection records no surviving workspace uses.
        let usedConnections = Set(state.workspaces.map(\.connectionId))
        state.connections = state.connections.filter { usedConnections.contains($0.id) }

        return Result(state: state, mergedCount: removed.count)
    }
}
