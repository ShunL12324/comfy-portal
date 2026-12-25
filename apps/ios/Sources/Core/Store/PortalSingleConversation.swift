import Foundation

/// Agent keeps one conversation per server. Saved state from earlier builds can
/// hold several per server; only the most recently updated one is kept and becomes the server's
/// conversation. Idempotent: collapsing a collapsed state changes nothing.
enum PortalSingleConversation {
    struct Result {
        var state: PortalPersistedState
        /// Conversations removed (their attachment files are released by the caller).
        var dropped: [AgentConversation]
    }

    static func collapse(_ state: PortalPersistedState) -> Result {
        var kept: [String: AgentConversation] = [:]
        for conversation in state.conversations {
            guard let current = kept[conversation.workspaceId] else {
                kept[conversation.workspaceId] = conversation
                continue
            }
            if conversation.updatedAt > current.updatedAt
                || (conversation.updatedAt == current.updatedAt && conversation.id > current.id) {
                kept[conversation.workspaceId] = conversation
            }
        }
        let keptIDs = Set(kept.values.map(\.id))
        var next = state
        next.conversations = state.conversations.filter { keptIDs.contains($0.id) }
        for index in next.workspaces.indices {
            next.workspaces[index].activeConversationId = kept[next.workspaces[index].id]?.id
        }
        return Result(state: next, dropped: state.conversations.filter { !keptIDs.contains($0.id) })
    }
}
