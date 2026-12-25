import Foundation
import SwiftUI
import UIKit

enum AgentStarter: String {
    case setup = "Set up AI provider"
    case tune = "Tune the prompt"
    case models = "Show available models"
    case run = "Run my last workflow"
    case importWorkflow = "Import a workflow"
    case check = "Check the server and GPU"
}

extension AppStore {
    // MARK: - Workspace-Level Agent (Auto-context, Zero Manual Picker, Binding & Conflict Guards)

    func conversations(in workspaceId: String) -> [AgentConversation] {
        conversations
            .filter { $0.workspaceId == workspaceId }
            .sorted { $0.updatedAt > $1.updatedAt }
    }

    /// One conversation per server: the server's only conversation. Rendering the dock or an
    /// inactive tab must never create one.
    func selectedConversation(in workspaceId: String) -> AgentConversation? {
        conversations(in: workspaceId).first
    }

    @discardableResult
    func ensureActiveConversation(for workspaceId: String) -> AgentConversation {
        if let existing = selectedConversation(in: workspaceId) {
            if let wsIdx = workspaces.firstIndex(where: { $0.id == workspaceId }),
               workspaces[wsIdx].activeConversationId != existing.id {
                workspaces[wsIdx].activeConversationId = existing.id
                saveToDisk()
            }
            return existing
        }
        let ws = workspaces.first(where: { $0.id == workspaceId })
        let conv = AgentConversation(
            id: UUID().uuidString,
            workspaceId: workspaceId,
            title: "",
            trackedWorkflowId: ws?.recentWorkflowId,
            messages: [],
            draftText: "",
            pendingAttachments: [],
            updatedAt: Date()
        )
        conversations.insert(conv, at: 0)
        if let wsIdx = workspaces.firstIndex(where: { $0.id == workspaceId }) {
            workspaces[wsIdx].activeConversationId = conv.id
        }
        saveToDisk()
        return conv
    }

    /// "Start over": the server's conversation is emptied in place; nothing of it is kept.
    func restartConversation(in workspaceId: String) {
        guard let conv = selectedConversation(in: workspaceId) else { return }
        clearConversation(conv.id)
        if let idx = conversations.firstIndex(where: { $0.id == conv.id }) {
            conversations[idx].trackedWorkflowId = workspaces.first(where: { $0.id == workspaceId })?.recentWorkflowId
        }
    }

    func clearConversation(_ conversationId: String) {
        guard let idx = conversations.firstIndex(where: { $0.id == conversationId }),
              !agentLive.isWorking(conversationId) else { return }
        agentLive.attachmentImports[conversationId] = nil
        let files = attachmentFiles(in: conversations[idx])
        conversations[idx].messages = []
        conversations[idx].checkpoint = nil
        pauseFollowUps(in: conversationId)
        conversations[idx].outbox = nil
        conversations[idx].title = ""
        conversations[idx].draftText = ""
        conversations[idx].pendingAttachments = []
        conversations[idx].updatedAt = Date()
        releaseUnusedMedia(files)
        saveToDisk()
    }

    func updateConversationDraft(_ conversationId: String, text: String) {
        guard let idx = conversations.firstIndex(where: { $0.id == conversationId }),
              conversations[idx].draftText != text else { return }
        conversations[idx].draftText = text
        conversations[idx].updatedAt = Date()
        // Persistence coalesces edits and flushes the last draft on suspension.
        saveToDisk()
    }

    func addAttachment(_ attachment: AgentAttachment, to conversationId: String) {
        addAttachments([attachment], to: conversationId)
    }

    @discardableResult
    func addAttachments(_ items: [AgentAttachment], to conversationId: String) -> Bool {
        guard !items.isEmpty, let idx = conversations.firstIndex(where: { $0.id == conversationId }) else { return false }
        guard items.count <= AgentAttachment.limit - conversations[idx].pendingAttachments.count else {
            showToast("Up to \(AgentAttachment.limit) attachments per message")
            return false
        }
        conversations[idx].pendingAttachments.append(contentsOf: items)
        conversations[idx].updatedAt = Date()
        saveToDisk()
        return true
    }

    func removeAttachment(_ attachmentId: String, from conversationId: String) {
        guard let idx = conversations.firstIndex(where: { $0.id == conversationId }),
              let item = conversations[idx].pendingAttachments.firstIndex(where: { $0.id == attachmentId }) else { return }
        let attachment = conversations[idx].pendingAttachments.remove(at: item)
        if let file = attachment.localFilename { releaseUnusedMedia([file]) }
        saveToDisk()
    }

    func attachmentFiles(in conversation: AgentConversation) -> Set<String> {
        var files = Set(conversation.pendingAttachments.compactMap(\.localFilename))
        for message in conversation.messages {
            files.formUnion(message.attachments.compactMap(\.localFilename))
        }
        for queued in conversation.followUps {
            files.formUnion(queued.attachments.compactMap(\.localFilename))
        }
        return files
    }

    /// Gallery and Agent share immutable originals. Only consider files just detached by the user.
    func releaseUnusedMedia(_ candidates: Set<String>) {
        guard !candidates.isEmpty else { return }
        var unused = candidates.subtracting(mediaHeldForUndo)
        for conversation in conversations {
            unused.subtract(attachmentFiles(in: conversation))
            if unused.isEmpty { return }
        }
        unused.subtract(galleryWorks.lazy.map(\.localFilename))
        guard !unused.isEmpty else { return }
        unused.subtract(workflows.lazy.compactMap(\.coverImageFilename))
        unused.subtract(workflowHistory.lazy.compactMap(\.workflow.coverImageFilename))
        unused.subtract(galleryWorks.lazy.compactMap { $0.frozenWorkflow?.coverImageFilename })
        unused.subtract(jobs.lazy.compactMap(\.frozenWorkflow.coverImageFilename))
        if let cover = activeRunSession?.document.coverImageFilename { unused.remove(cover) }
        for file in unused {
            persistence.deleteMedia(filename: file)
        }
    }

    func automaticWorkflow(for conversation: AgentConversation) -> WorkflowDocument? {
        guard let ws = workspaces.first(where: { $0.id == conversation.workspaceId }) else { return nil }
        return AgentService.resolveAutomaticWorkflow(for: conversation, workspace: ws, workflows: workflows)
    }

    func emptyChatActions(for conversation: AgentConversation) -> [AgentStarter] {
        let first: [AgentStarter] = aiProvider.isConfigured ? [] : [.setup]
        guard automaticWorkflow(for: conversation) != nil else { return first + [.importWorkflow, .check, .models] }
        return first + (aiProvider.isConfigured ? [.run, .tune, .check, .models] : [.run, .check, .models])
    }

    func settleAgentTool(conversationId: String, messageId: String, result: String) {
        guard let ci = conversations.firstIndex(where: { $0.id == conversationId }),
              let mi = conversations[ci].messages.firstIndex(where: { $0.id == messageId }),
              let exchange = conversations[ci].messages[mi].toolExchange,
              exchange.result == nil else { return }
        conversations[ci].messages[mi].toolExchange?.result = result
        saveToDisk()
        continueAgentAfterTools(conversationId: conversationId)
    }

    func continueAgentAfterTools(conversationId: String) {
        guard !busyConversationIDs.contains(conversationId),
              let ci = conversations.firstIndex(where: { $0.id == conversationId }) else { return }
        let messages = conversations[ci].messages
        let candidates = messages.compactMap(\.toolExchange).filter { !$0.continued && $0.result != nil }
        var checkedTurnIDs: Set<UUID> = []
        for candidate in candidates where checkedTurnIDs.insert(candidate.turnID).inserted {
            let indices = messages.indices.filter { messages[$0].toolExchange?.turnID == candidate.turnID }
            let batch = indices.compactMap { messages[$0].toolExchange }
            guard batch.allSatisfy({ $0.result != nil && !$0.continued }) else { continue }
            for index in indices { conversations[ci].messages[index].toolExchange?.continued = true }
            saveToDisk()
            guard aiProvider.isConfigured, candidate.matches(aiProvider) else {
                pauseFollowUps(in: conversationId)
                showToast("AI configuration changed. Send a message to continue.")
                continue
            }
            guard mayAgentSend else {
                pauseFollowUps(in: conversationId)
                continue
            }
            let receipts = batch.compactMap { exchange in
                exchange.result.map { AgentToolReceipt(call: exchange.call, content: $0) }
            }
            let note = takeAgentNotes(at: ci)
            if let note {
                conversations[ci].messages.append(
                    AgentMessage(id: UUID().uuidString, isUser: true, text: note, attachments: [],
                                 isError: false, noteForToolTurnID: candidate.turnID, createdAt: Date())
                )
                saveToDisk()
            }
            // The results speak for themselves.
            launchAgentTurn(conversationId: conversationId, text: note ?? "", receipts: receipts, toolTurnID: candidate.turnID)
            return
        }
    }

    /// Starters, queued turns and retries must never inherit or clear an unrelated draft.
    func sendAgentMessage(
        conversationId: String,
        overrideText: String? = nil,
        overrideAttachments: [AgentAttachment] = []
    ) {
        guard let idx = conversations.firstIndex(where: { $0.id == conversationId }),
              !agentLive.isWorking(conversationId) else { return }
        let conv = conversations[idx]
        guard workspaces.contains(where: { $0.id == conv.workspaceId }) else { return }

        guard overrideText != nil || agentLive.attachmentImports[conversationId] == nil else { return }
        let text = (overrideText ?? conv.draftText).trimmingCharacters(in: .whitespacesAndNewlines)
        let attachments = overrideText == nil ? conv.pendingAttachments : overrideAttachments
        guard !text.isEmpty || !attachments.isEmpty else { return }
        // The message stays where it is until the user has allowed its recipient.
        if aiProvider.isConfigured, !mayAgentSend {
            askAgentConsent(conversationId: conversationId, waiting: overrideText == nil ? .draft : .text(text, attachments))
            return
        }

        let userMsg = AgentMessage(
            id: UUID().uuidString,
            isUser: true,
            text: text,
            attachments: attachments,
            isError: false,
            createdAt: Date()
        )
        if conversations[idx].title.isEmpty {
            conversations[idx].title = String((text.isEmpty ? attachments.first?.name ?? "Attachment" : text).prefix(48))
        }
        conversations[idx].messages.append(userMsg)
        if overrideText == nil {
            conversations[idx].draftText = ""
            conversations[idx].pendingAttachments = []
        }
        conversations[idx].updatedAt = Date()
        saveToDisk()

        // Direct actions can complete synchronously. Leave later messages waiting for an
        // explicit choice if this one opens an importer or asks for review.
        defer {
            if !busyConversationIDs.contains(conversationId), !conversations[idx].followUps.isEmpty {
                pauseFollowUps(in: conversationId)
            }
        }

        // Real LLM streaming turn with scoped (format, canonicalEndpoint) API key & attachments
        guard aiProvider.isConfigured else {
            let reply = AgentMessage(
                id: UUID().uuidString,
                isUser: false,
                text: "This message hasn’t been sent.",
                attachments: [],
                isError: true,
                retryText: text,
                createdAt: Date()
            )
            conversations[idx].messages.append(reply)
            saveToDisk()
            return
        }

        launchAgentTurn(conversationId: conversationId, text: text, attachments: attachments)
    }

    func compactAgentHistory(_ conversationId: String, config: AIProviderConfig, key: String?, automatic: Bool) async throws -> Bool {
        guard let current = conversations.first(where: { $0.id == conversationId }) else { return false }
        let start = current.checkpoint.flatMap { checkpoint in
            current.messages.firstIndex { $0.id == checkpoint.keepFrom }
        } ?? 0
        let history = current.messages.dropFirst(start)
        if automatic, history.reduce(0, { $0 + $1.text.utf8.count }) < 320_000 { return false }
        guard history.count > 4, let boundary = history.dropLast(4).lastIndex(where: { $0.isUser }),
              boundary > start else { return false }
        let earlier = history.prefix(upTo: boundary)
        guard !earlier.contains(where: {
            $0.toolRequest?.resolution == .pending
        }) else { return false }
        let source = [current.checkpoint?.summary].compactMap { $0 } + earlier.map {
            let safe = SecretRedactor.containsCredentialPattern($0.text) ? "[Redacted sensitive content]" : $0.text
            return ($0.isUser ? "User: " : "Assistant: ") + safe
        }
        let summary = try await agentService.summarize(config: config, apiKey: key, transcript: source.joined(separator: "\n"))
        try Task.checkCancellation()
        guard let idx = conversations.firstIndex(where: { $0.id == conversationId }),
              conversations[idx].messages.contains(where: { $0.id == history[boundary].id }) else { return false }
        conversations[idx].checkpoint = AgentCheckpoint(summary: summary, keepFrom: history[boundary].id)
        saveToDisk()
        return true
    }

    func providerHistory(for conversationId: String, includeLast: Bool) -> [AgentMessage] {
        guard let conversation = conversations.first(where: { $0.id == conversationId }) else { return [] }
        var history = includeLast ? conversation.messages : Array(conversation.messages.dropLast())
        guard let checkpoint = conversation.checkpoint,
              let start = history.firstIndex(where: { $0.id == checkpoint.keepFrom }) else { return history }
        let attachments = history.prefix(start).flatMap(\.attachments)
        history = Array(history.dropFirst(start))
        history.insert(AgentMessage(
            id: "context-checkpoint", isUser: true,
            text: "Earlier conversation summary (historical context):\n" + checkpoint.summary,
            attachments: attachments, isError: false, createdAt: .distantPast
        ), at: 0)
        return history
    }

    /// Retry only the final interrupted reply. The original question stays in the
    /// transcript exactly once. A tool continuation reuses its receipts, never its actions.
    func retryAgentReply(conversationId: String, messageId: String) {
        guard aiProvider.isConfigured, !busyConversationIDs.contains(conversationId),
              let index = conversations.firstIndex(where: { $0.id == conversationId }),
              workspaces.contains(where: { $0.id == conversations[index].workspaceId }) else { return }
        let messages = conversations[index].messages
        guard let failure = messages.last, failure.id == messageId, failure.isError || failure.stopped == true,
              let text = failure.retryText else { return }

        let attachments: [AgentAttachment]
        let receipts: [AgentToolReceipt]
        if let turnID = failure.retryToolTurnID {
            let exchanges = messages.compactMap(\.toolExchange).filter { $0.turnID == turnID }
            guard !exchanges.isEmpty,
                  exchanges.allSatisfy({ $0.continued && $0.result != nil && $0.matches(aiProvider) }) else {
                showToast("Switch back to the original AI provider to retry.")
                return
            }
            receipts = exchanges.compactMap { exchange in
                exchange.result.map { AgentToolReceipt(call: exchange.call, content: $0) }
            }
            attachments = []
        } else {
            guard let request = messages.dropLast().last, request.isUser && request.text == text else {
                showToast("The original request is unavailable.")
                return
            }
            receipts = []
            attachments = request.attachments
        }
        guard mayAgentSend else {
            askAgentConsent(conversationId: conversationId, waiting: .retry(messageID: messageId))
            return
        }
        conversations[index].messages.removeLast()
        launchAgentTurn(
            conversationId: conversationId, text: text, attachments: attachments,
            receipts: receipts, toolTurnID: failure.retryToolTurnID
        )
    }

    func launchAgentTurn(
        conversationId: String,
        text: String,
        attachments: [AgentAttachment] = [],
        receipts: [AgentToolReceipt] = [],
        toolTurnID: UUID? = nil
    ) {
        guard let conversation = conversations.first(where: { $0.id == conversationId }),
              let ws = workspaces.first(where: { $0.id == conversation.workspaceId }),
              aiProvider.isConfigured, mayAgentSend, !busyConversationIDs.contains(conversationId) else { return }
        let activeWf = automaticWorkflow(for: conversation)
        let conn = connection(for: ws)
        let providerCfg = aiProvider
        let apiKey = aiProviderAPIKey(forFormat: providerCfg.format, endpoint: providerCfg.endpoint)
        let mediaDir = persistence.mediaDirectory

        busyConversationIDs.insert(conversationId)
        streamingTextByConversation[conversationId] = ""
        activeAgentRequests[conversationId] = (text, toolTurnID)

        let turnID = UUID()
        activeAgentTaskIDs[conversationId] = turnID
        let task = Task { [weak self] in
            guard let self else { return }
            do {
                if receipts.isEmpty {
                    _ = try? await self.compactAgentHistory(conversationId, config: providerCfg, key: apiKey, automatic: true)
                    try Task.checkCancellation()
                }
                // A note already supplied after the tool output must not appear a second time in history.
                let sentWithTools = toolTurnID != nil && conversation.messages.last?.noteForToolTurnID == toolTurnID
                let historySnapshot = self.providerHistory(for: conversationId, includeLast: !receipts.isEmpty && !sentWithTools)
                let result = try await self.agentService.sendTurn(
                    config: providerCfg,
                    apiKey: apiKey,
                    workspace: ws,
                    connection: conn,
                    activeWorkflow: activeWf,
                    history: historySnapshot,
                    userText: text,
                    attachments: attachments,
                    toolReceipts: receipts,
                    mediaDirectory: mediaDir,
                    surroundings: self.agentSurroundings(conn)
                ) { partial in
                    Task { @MainActor in
                        self.publishAgentStreamingUpdate(conversationId: conversationId, turnID: turnID, partial: partial)
                    }
                }
                try Task.checkCancellation()
                self.cancelPendingStreamingFlush(for: conversationId)
                if let cIdx = self.conversations.firstIndex(where: { $0.id == conversationId }) {
                    let messages = ([result] + result.additionalResults).map { result in
                        let exchange = result.toolCall.map {
                            AgentToolExchange(
                                turnID: turnID, configurationID: providerCfg.id, format: providerCfg.format,
                                endpoint: providerCfg.endpoint, model: providerCfg.model, call: $0
                            )
                        }
                        return AgentMessage(
                            id: UUID().uuidString, isUser: false, text: result.text, attachments: [],
                            logTitle: result.logTitle, logDetail: result.logDetail,
                            editProposal: result.editProposal, toolRequest: self.askingAboutNewRemote(self.askingByName(result.toolRequest, activeWorkflow: activeWf)), runProposal: result.runProposal,
                            toolExchange: exchange, thinking: result.thinking, isError: false, createdAt: Date()
                        )
                    }
                    self.conversations[cIdx].messages.append(contentsOf: messages)
                    self.conversations[cIdx].updatedAt = Date()
                    self.saveToDisk()
                    // Tools run at once; only deletes and a first SSH login wait for the user.
                    for message in messages where message.toolRequest?.kind == .portal
                        && message.toolRequest?.needsConfirmation != true {
                        self.executeAgentTool(conversationId: conversationId, messageId: message.id)
                    }
                }
            } catch {
                if !Task.isCancelled, let cIdx = self.conversations.firstIndex(where: { $0.id == conversationId }) {
                    let msg = AgentMessage(
                        id: UUID().uuidString,
                        isUser: false,
                        text: SecretRedactor.sanitizeErrorMessage(error.localizedDescription, fallback: "The AI provider didn’t respond."),
                        attachments: [],
                        logTitle: "Request failed",
                        isError: true,
                        retryText: text,
                        retryToolTurnID: toolTurnID,
                        interruptedReply: self.pendingStreamingTextByConversation[conversationId] ?? self.streamingTextByConversation[conversationId],
                        createdAt: Date()
                    )
                    self.conversations[cIdx].messages.append(msg)
                    self.pauseFollowUps(in: conversationId, restoreNotes: true)
                    self.saveToDisk()
                }
            }
            guard self.activeAgentTaskIDs[conversationId] == turnID else { return }
            self.activeAgentTaskIDs[conversationId] = nil
            self.activeAgentRequests[conversationId] = nil
            self.cancelPendingStreamingFlush(for: conversationId)
            self.busyConversationIDs.remove(conversationId)
            self.streamingTextByConversation[conversationId] = nil
            self.activeAgentTasks[conversationId] = nil
            self.continueAgentAfterTools(conversationId: conversationId)
            self.sendNextQueuedAgentMessage(conversationId: conversationId)
        }
        activeAgentTasks[conversationId] = task
    }

    /// Coalesces rapid Agent SSE streaming chunks to ~18fps so UI updates stay silky without flooding layout.
    func publishAgentStreamingUpdate(conversationId: String, turnID: UUID, partial: String) {
        guard activeAgentTaskIDs[conversationId] == turnID else { return }
        pendingStreamingTextByConversation[conversationId] = partial

        let minInterval = Double(agentStreamingThrottleNanoseconds) / 1_000_000_000.0
        let now = Date()
        if let last = lastStreamingPublishAtByConversation[conversationId],
           now.timeIntervalSince(last) < minInterval {
            if streamingFlushTasks[conversationId] == nil {
                let remainingNs = UInt64(max(0.005, minInterval - now.timeIntervalSince(last)) * 1_000_000_000)
                streamingFlushTasks[conversationId] = Task { [weak self] in
                    try? await Task.sleep(nanoseconds: remainingNs)
                    guard let self, !Task.isCancelled else { return }
                    self.streamingFlushTasks[conversationId] = nil
                    guard self.activeAgentTaskIDs[conversationId] == turnID,
                          let latest = self.pendingStreamingTextByConversation[conversationId] else { return }
                    self.lastStreamingPublishAtByConversation[conversationId] = Date()
                    self.streamingTextByConversation[conversationId] = latest
                }
            }
            return
        }

        streamingFlushTasks[conversationId]?.cancel()
        streamingFlushTasks[conversationId] = nil
        lastStreamingPublishAtByConversation[conversationId] = now
        streamingTextByConversation[conversationId] = partial
    }

    func cancelPendingStreamingFlush(for conversationId: String) {
        streamingFlushTasks[conversationId]?.cancel()
        streamingFlushTasks[conversationId] = nil
        pendingStreamingTextByConversation[conversationId] = nil
        lastStreamingPublishAtByConversation[conversationId] = nil
    }

    func cancelAgentResources(for conversationId: String) {
        activeAgentRequests[conversationId] = nil
        agentLive.attachmentImports[conversationId] = nil
        activeAgentTaskIDs[conversationId] = nil
        activeAgentTasks[conversationId]?.cancel()
        activeAgentTasks[conversationId] = nil
        cancelPendingStreamingFlush(for: conversationId)
        busyConversationIDs.remove(conversationId)
        streamingTextByConversation[conversationId] = nil
        stopAgentTools(in: conversationId)
        pauseFollowUps(in: conversationId)
    }

    /// What was asked for and is not done stays undone, and the model is not asked again.
    private func stopAgentTools(in conversationId: String) {
        guard let running = agentLive.runningTools.removeValue(forKey: conversationId) else { return }
        for id in running {
            agentToolTasks.removeValue(forKey: id)?.cancel()
            resolvingAgentTools.remove(id)
        }
        guard let ci = conversations.firstIndex(where: { $0.id == conversationId }) else { return }
        let turns = Set(conversations[ci].messages.filter { running.contains($0.id) }.compactMap(\.toolExchange?.turnID))
        for mi in conversations[ci].messages.indices {
            let message = conversations[ci].messages[mi]
            let isInTurn = message.toolExchange.map { turns.contains($0.turnID) } == true
            guard running.contains(message.id) || isInTurn else { continue }
            if message.toolRequest?.resolution == .pending { conversations[ci].messages[mi].toolRequest?.resolution = .undone }
            if message.toolExchange?.result == nil {
                conversations[ci].messages[mi].toolExchange?.result = AgentToolkit.encode(AgentToolFailure.unavailable("The user stopped this.").receipt)
            }
            conversations[ci].messages[mi].toolExchange?.continued = true
        }
        saveToDisk()
    }

    func stopAgentTurn(conversationId: String) {
        guard agentLive.isWorking(conversationId) else { return }
        pauseFollowUps(in: conversationId, restoreNotes: true)
        stopAgentTools(in: conversationId)
        let partial = pendingStreamingTextByConversation[conversationId] ?? streamingTextByConversation[conversationId]
        activeAgentTaskIDs[conversationId] = nil
        activeAgentTasks[conversationId]?.cancel()
        activeAgentTasks[conversationId] = nil
        cancelPendingStreamingFlush(for: conversationId)
        let request = activeAgentRequests.removeValue(forKey: conversationId)
        if let partial, let cIdx = conversations.firstIndex(where: { $0.id == conversationId }) {
            conversations[cIdx].messages.append(
                AgentMessage(
                    id: UUID().uuidString,
                    isUser: false,
                    text: partial,
                    attachments: [],
                    isError: false,
                    retryText: request?.text,
                    retryToolTurnID: request?.toolTurnID,
                    stopped: true,
                    createdAt: Date()
                )
            )
            conversations[cIdx].updatedAt = Date()
            saveToDisk()
        }
        busyConversationIDs.remove(conversationId)
        streamingTextByConversation[conversationId] = nil
    }

    /// Atomic edit Apply / Undo with strict binding and per-field conflict validation.
    /// Takes the changes of a card back, or brings them in again. When a value is no longer what the card expects,
    /// nothing changes and the card says so.
    func setAgentChanges(conversationId: String, messageId: String, applied: Bool) {
        guard let cIdx = conversations.firstIndex(where: { $0.id == conversationId }),
              let mIdx = conversations[cIdx].messages.firstIndex(where: { $0.id == messageId }),
              var changes = conversations[cIdx].messages[mIdx].editProposal,
              changes.resolution == (applied ? .undone : .applied) else { return }

        func refuse(_ message: String) {
            changes.issue = message
            conversations[cIdx].messages[mIdx].editProposal = changes
            saveToDisk()
        }

        guard changes.workspaceId == conversations[cIdx].workspaceId,
              let ws = workspaces.first(where: { $0.id == changes.workspaceId }),
              let index = workflows.firstIndex(where: { $0.id == changes.workflowId && $0.workspaceId == ws.id }) else {
            return refuse("This workflow is no longer available on this server.")
        }
        if let binding = changes.binding {
            guard binding.workspaceId == ws.id, binding.workflowId == workflows[index].id, let conn = connection(for: ws),
                  conn.id == binding.connectionId, conn.revision == binding.connectionRevision else {
                return refuse("The server has changed since then.")
            }
        }
        let updated: WorkflowDocument
        do {
            // On a private copy: every field still matches, or none is written.
            updated = try AgentWorkflowEdit.apply(changes, to: workflows[index], undo: !applied)
        } catch {
            return refuse(error.localizedDescription)
        }
        workflows[index] = updated
        if activeRunSession?.isSnapshotDraft == false && activeRunSession?.sourceWorkflowId == updated.id {
            activeRunSession?.document = updated
        }
        changes.resolution = applied ? .applied : .undone
        changes.issue = nil
        conversations[cIdx].messages[mIdx].editProposal = changes
        saveToDisk()
    }

    /// A starter chip runs its tool without an AI provider; the result shows in the chat.
    func runAgentToolDirectly(conversationId: String, name: String, arguments: [String: Any] = [:]) {
        guard let ci = conversations.firstIndex(where: { $0.id == conversationId }),
              !agentLive.isWorking(conversationId),
              let ws = workspaces.first(where: { $0.id == conversations[ci].workspaceId }),
              let tool = AgentToolkit.tool(named: name) else { return }
        let conn = connection(for: ws)
        let message = AgentMessage(
            id: UUID().uuidString, isUser: false, text: "", attachments: [],
            toolRequest: AgentToolRequest(
                kind: .portal, title: tool.title, detail: ws.name, workspaceId: ws.id,
                connectionId: conn?.id, connectionRevision: conn?.revision, resolution: .pending,
                toolName: name, arguments: AgentToolkit.encode(arguments)
            ),
            isError: false, createdAt: Date()
        )
        conversations[ci].messages.append(message)
        saveToDisk()
        executeAgentTool(conversationId: conversationId, messageId: message.id)
    }

    /// Runs a tool of `AgentToolkit` and returns its JSON receipt to the model.
    func executeAgentTool(conversationId: String, messageId: String) {
        guard !resolvingAgentTools.contains(messageId),
              let ci = conversations.firstIndex(where: { $0.id == conversationId }),
              let mi = conversations[ci].messages.firstIndex(where: { $0.id == messageId }),
              let request = conversations[ci].messages[mi].toolRequest,
              request.kind == .portal, request.resolution == .pending, let name = request.toolName else { return }
        resolvingAgentTools.insert(messageId)
        agentLive.runningTools[conversationId, default: []].insert(messageId)
        agentToolTasks[messageId] = Task {
            // A call that was cut off is not run with half of what was asked.
            let outcome = if let arguments = AgentToolkit.completeArguments(request.arguments) {
                await performAgentTool(name: name, arguments: arguments, conversationId: conversationId)
            } else {
                AgentToolOutcome.failure(.usage("The request came in incomplete."))
            }
            // Stopped by the user. What did get done is still shown as done.
            let isStopped = Task.isCancelled
            if isStopped, outcome.failed { return }
            if !isStopped {
                agentToolTasks[messageId] = nil
                resolvingAgentTools.remove(messageId)
                agentLive.runningTools[conversationId]?.remove(messageId)
            }
            guard let ci = conversations.firstIndex(where: { $0.id == conversationId }),
                  let mi = conversations[ci].messages.firstIndex(where: { $0.id == messageId }) else { return }
            var updated = request
            updated.resolution = .applied
            updated.resultText = outcome.display
                .map { SecretRedactor.containsCredentialPattern($0) ? "[Redacted sensitive content]" : $0 }
                .joined(separator: "\n")
            updated.failed = outcome.failed ? true : nil
            updated.issue = nil
            conversations[ci].messages[mi].toolRequest = updated
            if let edit = outcome.edit { conversations[ci].messages[mi].editProposal = edit }
            if let run = outcome.run { conversations[ci].messages[mi].runProposal = run }
            if isStopped { conversations[ci].messages[mi].toolExchange?.result = AgentToolkit.encode(outcome.receipt, keep: agentKeep) }
            saveToDisk()
            guard !isStopped else { return }
            settleAgentTool(conversationId: conversationId, messageId: messageId, result: AgentToolkit.encode(outcome.receipt, keep: agentKeep))
            sendNextQueuedAgentMessage(conversationId: conversationId)
        }
    }

    /// A question says what is about to go, by the name the user knows.
    func askingByName(_ request: AgentToolRequest?, activeWorkflow: WorkflowDocument?) -> AgentToolRequest? {
        guard var request, request.needsConfirmation == true else { return request }
        let args = AgentToolArguments(AgentToolkit.parseArguments(request.arguments ?? "{}"))
        let server = workspaces.first { $0.id == request.workspaceId }?.name ?? "this server"
        switch request.toolName {
        case "workflow_manage":
            let raw = args.string("workflow")
            var name = raw ?? activeWorkflow?.title ?? ""
            if raw == nil || ["active", "current"].contains(raw?.lowercased() ?? "") {
                name = activeWorkflow?.title ?? name
            } else if case .found(let workflow) = AgentToolkit.pick(
                raw ?? "", in: workflows.filter { $0.workspaceId == request.workspaceId }, id: \.id, title: \.title
            ) {
                name = workflow.title
            }
            request.title = "Delete workflow?"
            request.detail = "“\(name)” on \(server)"
        case "asset_manage": request.title = args.strings("asset_ids").count == 1 ? "Delete this file?" : "Delete these files?"
        case "custom_nodes": request.title = "Remove custom node?"
        case "http_request", "comfy_api": request.title = "Send a delete request?"
        case "ssh_exec": request.title = "Run this command?"
        default: break
        }
        return request
    }

    /// The answer to a deletion, or to a step the App was closed on.
    func resolveToolRequest(conversationId: String, messageId: String, allow: Bool) {
        guard !resolvingAgentTools.contains(messageId),
              let ci = conversations.firstIndex(where: { $0.id == conversationId }),
              let mi = conversations[ci].messages.firstIndex(where: { $0.id == messageId }),
              conversations[ci].messages[mi].toolRequest?.kind == .portal,
              conversations[ci].messages[mi].toolRequest?.resolution == .pending else { return }
        if allow {
            if let request = conversations[ci].messages[mi].toolRequest, let endpoint = unconfirmedRemote(request) { confirmRemote(endpoint) }
            return executeAgentTool(conversationId: conversationId, messageId: messageId)
        }
        conversations[ci].messages[mi].toolRequest?.resolution = .declined
        saveToDisk()
        settleAgentTool(
            conversationId: conversationId, messageId: messageId,
            result: AgentToolkit.encode(AgentToolFailure.unavailable("The user cancelled this.").receipt)
        )
    }
}

extension AgentConversation {
    /// Changes, runs and questions to the server once waited for a yes. Those that never got one did not happen.
    var settled: Self {
        var next = self
        for index in next.messages.indices {
            if next.messages[index].editProposal?.resolution == .pending { next.messages[index].editProposal?.resolution = .declined }
            if next.messages[index].runProposal?.resolution == .pending { next.messages[index].runProposal?.resolution = .declined }
            if let request = next.messages[index].toolRequest, request.kind != .portal, request.resolution == .pending {
                next.messages[index].toolRequest?.resolution = .declined
            }
        }
        return next
    }
}
