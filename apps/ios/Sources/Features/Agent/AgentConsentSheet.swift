import SwiftUI

/// Asked before the first message to an AI provider. Closing it any other way than Allow sends nothing.
struct AgentConsentSheet: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let request: AgentConsentRequest

    var body: some View {
        NavigationStack {
            PortalPage("Allow Agent to Send Data?") {
                AgentDataRows(
                    recipient: request.recipient, choice: "Your choice",
                    consequence: "Agent sends nothing without your permission. You can change it at any time in Settings, under AI Provider."
                )
            } foot: {
                HStack(spacing: 10) {
                    PortalButton(title: "Not Now", variant: .secondary) { dismiss() }
                        .accessibilityIdentifier("agent.consent.decline")
                    PortalButton(title: "Allow") {
                        PortalHaptics.success()
                        store.allowAgentConsent(request)
                    }
                    .accessibilityIdentifier("agent.consent.allow")
                }
            }
        }
        .portalSheet()
    }
}

/// What is sent, and who receives it. The question and Settings say the same.
struct AgentDataRows: View {
    let recipient: String
    let choice: String
    let consequence: String

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            PortalInfoRow(
                glyph: .provider, title: "Sent to \(recipient)",
                text: "This is the AI provider you set up. Its privacy policy covers how your data is used."
            )
            PortalInfoRow(
                glyph: .chat, title: "What’s sent",
                text: "Your messages and attachments, the workflow in use, details of your server, and what Agent’s tools return, such as files and command output."
            )
            PortalInfoRow(glyph: .shield, title: choice, text: consequence)
        }
    }
}

/// The same in Settings, where the answer can be changed.
struct AgentDataPage: View {
    @EnvironmentObject private var store: AppStore

    var body: some View {
        let recipient = store.agentRecipient ?? ""
        let isAllowed = store.mayAgentSend
        PortalPage("Data Sharing") {
            AgentDataRows(
                recipient: recipient, choice: isAllowed ? "Allowed" : "Not allowed",
                consequence: isAllowed ? "If you stop sharing, Agent stops at once and sends nothing more."
                    : "Agent sends nothing. It asks again before your next message."
            )
        } foot: {
            PortalButton(title: isAllowed ? "Stop Sharing" : "Allow", variant: isAllowed ? .secondary : .primary) {
                PortalHaptics.selection()
                if isAllowed { store.withdrawAgentRecipient(recipient) } else { store.allowAgentRecipient(recipient) }
            }
            .accessibilityIdentifier("provider.sharing.change")
        }
    }
}
