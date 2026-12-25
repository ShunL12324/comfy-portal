import Foundation

/// In-memory authorization for automatic follow-ups. A restored draft or changed destination
/// always needs the user to send it again, even if a new reply finishes in this conversation.
struct AgentFollowUpTarget: Equatable {
    let provider: AIProviderConfig
    let workspaceID: String
    let connectionID: String?
    let connectionRevision: Int?
    let workflowID: String?
}

extension AppStore {
    func followUpTarget(for chat: AgentConversation) -> AgentFollowUpTarget {
        let workspace = workspaces.first { $0.id == chat.workspaceId }
        let server = workspace.flatMap { connection(for: $0) }
        return AgentFollowUpTarget(
            provider: aiProvider, workspaceID: chat.workspaceId,
            connectionID: server?.id, connectionRevision: server?.revision,
            workflowID: automaticWorkflow(for: chat)?.id
        )
    }

    func enqueueAgentMessage(conversationId: String, stopCurrent: Bool) {
        if stopCurrent {
            guard let draft = conversations.first(where: { $0.id == conversationId }),
                  agentLive.attachmentImports[conversationId] == nil,
                  !draft.pendingAttachments.isEmpty || !draft.draftText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            else { return }
            stopAgentTurn(conversationId: conversationId)
            sendAgentMessage(conversationId: conversationId)
        } else {
            storeFollowUp(in: conversationId, timing: .afterReply)
        }
    }

    func steerAgentTurn(conversationId: String) {
        storeFollowUp(in: conversationId, timing: .nextStep)
    }

    private func storeFollowUp(in id: String, timing: AgentFollowUp.Timing) {
        guard let index = conversations.firstIndex(where: { $0.id == id }),
              agentLive.attachmentImports[id] == nil else { return }
        let chat = conversations[index]
        let text = chat.draftText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty || !chat.pendingAttachments.isEmpty,
              timing == .afterReply || chat.pendingAttachments.isEmpty else { return }
        // A menu can still be open while the reply finishes.
        guard agentLive.isWorking(id) else {
            sendAgentMessage(conversationId: id)
            return
        }

        let item = AgentFollowUp(id: UUID(), text: text, attachments: chat.pendingAttachments, timing: timing)
        followUpTargets[item.id] = followUpTarget(for: chat)
        conversations[index].followUps.append(item)
        conversations[index].draftText = ""
        conversations[index].pendingAttachments = []
        conversations[index].updatedAt = Date()
        saveToDisk()
    }

    func moveToDraft(_ itemID: UUID, in id: String) {
        guard let index = conversations.firstIndex(where: { $0.id == id }),
              let item = conversations[index].followUps.first(where: { $0.id == itemID }) else { return }
        guard agentLive.attachmentImports[id] == nil else {
            showToast("Finish adding the current attachments first.")
            return
        }
        let draft = conversations[index]
        guard draft.pendingAttachments.count + item.attachments.count <= AgentAttachment.limit else {
            showToast("Remove an attachment to make room.")
            return
        }
        followUpTargets[itemID] = nil
        conversations[index].followUps.removeAll { $0.id == itemID }
        conversations[index].draftText = [item.text, draft.draftText].filter { !$0.isEmpty }.joined(separator: "\n\n")
        conversations[index].pendingAttachments = item.attachments + draft.pendingAttachments
        conversations[index].updatedAt = Date()
        saveToDisk()
    }

    func changeDeliveryTime(_ itemID: UUID, in id: String) {
        guard let index = conversations.firstIndex(where: { $0.id == id }),
              let position = conversations[index].followUps.firstIndex(where: { $0.id == itemID }),
              followUpTargets[itemID] == followUpTarget(for: conversations[index]) else { return }
        let item = conversations[index].followUps[position]
        guard item.attachments.isEmpty else { return }
        conversations[index].followUps[position].timing = item.timing == .nextStep ? .afterReply : .nextStep
        saveToDisk()
    }

    func pauseFollowUps(in id: String, restoreNotes: Bool = false) {
        guard let index = conversations.firstIndex(where: { $0.id == id }),
              !conversations[index].followUps.isEmpty else { return }
        let items = conversations[index].followUps
        let target = followUpTarget(for: conversations[index])
        let notes = items.filter { $0.timing == .nextStep && followUpTargets[$0.id] == target }
        for item in items { followUpTargets[item.id] = nil }
        guard restoreNotes, !notes.isEmpty else { return }
        let draft = conversations[index].draftText
        let parts = notes.map(\.text) + [draft]
        conversations[index].draftText = parts.filter { !$0.isEmpty }.joined(separator: "\n\n")
        let restored = Set(notes.map(\.id))
        conversations[index].followUps.removeAll { restored.contains($0.id) }
        saveToDisk()
    }

    /// Notes are delivered together, before a tool continuation or as the next user turn.
    func takeAgentNotes(at index: Int) -> String? {
        let chat = conversations[index]
        guard !chat.followUps.isEmpty else { return nil }
        let target = followUpTarget(for: chat)
        let notes = chat.followUps.filter { $0.timing == .nextStep && followUpTargets[$0.id] == target }
        guard !notes.isEmpty else { return nil }
        let ids = Set(notes.map(\.id))
        for id in ids { followUpTargets[id] = nil }
        conversations[index].followUps.removeAll { ids.contains($0.id) }
        return notes.map(\.text).joined(separator: "\n\n")
    }

    func sendNextQueuedAgentMessage(conversationId id: String) {
        guard !agentLive.isWorking(id),
              let index = conversations.firstIndex(where: { $0.id == id }),
              !conversations[index].followUps.isEmpty else { return }
        let chat = conversations[index]
        guard !chat.messages.contains(where: { $0.toolExchange?.continued == false }) else { return }
        // They stay in the queue, to be sent by hand.
        if aiProvider.isConfigured, !mayAgentSend { return pauseFollowUps(in: id) }
        let target = followUpTarget(for: chat)
        for item in chat.followUps where followUpTargets[item.id] != nil && followUpTargets[item.id] != target {
            followUpTargets[item.id] = nil
        }
        if let note = takeAgentNotes(at: index) {
            sendAgentMessage(conversationId: id, overrideText: note)
            return
        }
        guard let next = chat.followUps.first(where: { followUpTargets[$0.id] == target }) else { return }
        followUpTargets[next.id] = nil
        conversations[index].followUps.removeAll { $0.id == next.id }
        sendAgentMessage(conversationId: id, overrideText: next.text, overrideAttachments: next.attachments)
    }
}
