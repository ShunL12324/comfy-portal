import Foundation

/// A question to the user: may the agent send to this AI provider? It holds what waits for the answer.
struct AgentConsentRequest: Identifiable, Equatable {
    enum Waiting: Equatable {
        /// What stands in the composer.
        case draft
        case text(String, [AgentAttachment])
        case retry(messageID: String)
    }

    let id = UUID()
    let conversationID: String
    let recipient: String
    let waiting: Waiting
}

/// Nothing of a conversation leaves the device before the user has allowed the AI provider that receives it.
/// The answer is for a host: another model or another key asks nothing, another host asks again.
extension AppStore {
    static func agentRecipient(of configuration: AIProviderConfig) -> String? {
        guard let url = configuration.format.canonicalBaseURL(configuration.endpoint), let host = url.host() else { return nil }
        return url.port.map { "\(host):\($0)" } ?? host
    }

    var agentRecipient: String? { Self.agentRecipient(of: aiProvider) }

    var mayAgentSend: Bool { agentRecipient.map(agentConsents.contains) ?? false }

    func askAgentConsent(conversationId: String, waiting: AgentConsentRequest.Waiting) {
        guard let agentRecipient else { return }
        agentConsentRequest = AgentConsentRequest(conversationID: conversationId, recipient: agentRecipient, waiting: waiting)
    }

    /// Allows the host that was named in the question, and sends what waited for it.
    func allowAgentConsent(_ request: AgentConsentRequest) {
        guard agentConsentRequest?.id == request.id else { return }
        agentConsentRequest = nil
        guard request.recipient == agentRecipient else { return }
        allowAgentRecipient(request.recipient)
        switch request.waiting {
        case .draft: sendAgentMessage(conversationId: request.conversationID)
        case .text(let text, let attachments):
            sendAgentMessage(conversationId: request.conversationID, overrideText: text, overrideAttachments: attachments)
        case .retry(let messageID): retryAgentReply(conversationId: request.conversationID, messageId: messageID)
        }
    }

    func allowAgentRecipient(_ recipient: String) {
        agentConsents.insert(recipient)
        saveToDisk()
    }

    /// Replies on their way stop as well.
    func withdrawAgentRecipient(_ recipient: String) {
        agentConsents.remove(recipient)
        agentConsentRequest = nil
        for chat in conversations { stopAgentTurn(conversationId: chat.id) }
        saveToDisk()
    }

    /// A host that no configuration names can't be seen in Settings, so it isn't remembered either.
    func forgetUnusedAgentConsents() {
        agentConsents.formIntersection(aiConfigurations.compactMap(Self.agentRecipient))
    }
}
