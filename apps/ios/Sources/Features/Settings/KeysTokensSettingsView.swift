import SwiftUI

/// Where every key and token is, and whether it is there. A saved one is never shown.
struct KeysTokensSettingsView: View {
    @EnvironmentObject private var store: AppStore
    let onServers: () -> Void
    @State private var variableCount = 0
    @State private var tokens: [String: ServerTokenStatus] = [:]
    @State private var explainsStorage = false

    var body: some View {
        let servers = store.workspaces.filter { store.connection(for: $0)?.hasToken == true }
        PortalPage("Keys & Tokens") {
            PortalListHeader(title: "Services", isFirst: true)
            link(.provider, id: "keys.provider") {
                PortalListRow(
                    glyph: .provider, title: "AI Provider", detail: store.aiProvider.isConfigured ? store.aiProvider.model : nil
                ) { providerValue }
            }
            link(.environment, id: "keys.environment") {
                PortalListRow(
                    glyph: .variable, title: "Environment Variables", detail: "Hugging Face, Civitai and other services", hasLine: true
                ) { PortalListValue(text: "\(variableCount)") }
            }
            PortalListHeader(title: "Server Tokens")
            ForEach(Array(servers.enumerated()), id: \.element.id) { place, server in
                link(.server(server.id), id: "keys.server.\(server.connectionId)") {
                    let status = tokens[server.connectionId]
                    PortalListRow(glyph: .server, title: server.name, detail: store.connection(for: server)?.host, hasLine: place > 0) {
                        PortalListValue(text: status?.title ?? "", tone: status?.requiresAttention == true ? .wrong : .plain)
                    }
                }
            }
            Button(action: onServers) {
                PortalListRow(
                    glyph: .sliders, title: "Manage Servers", detail: servers.isEmpty ? "Edit a server to add its token." : nil,
                    hasLine: !servers.isEmpty
                )
            }
            .buttonStyle(PortalRowHighlightStyle())
            .accessibilityIdentifier("keys.manageServers")
            PortalNote(text: "Keys and tokens stay in Keychain on this device.", glyph: .shield)
        }
        .toolbar { SettingsInfoButton(title: "About Storage", identifier: "keys.storage") { explainsStorage = true } }
        .onAppear(perform: read)
        .sheet(isPresented: $explainsStorage) {
            SettingsInfoSheet(title: "About Storage") {
                PortalInfoRow(glyph: .shield, title: "On this device", text: "Portal keeps keys, tokens and environment variables in Keychain.")
                PortalInfoRow(
                    glyph: .agent, title: "Agent access", text: "Agent can check which variables are set. Saved values stay out of the chat."
                )
                PortalInfoRow(
                    glyph: .key, title: "Replacing a key", text: "Open the service and enter a new key. You don’t need to reveal the old one."
                )
            }
            .environmentObject(store)
        }
    }

    private var providerValue: PortalListValue {
        if store.aiProvider.hasAPIKey { return PortalListValue(text: "Saved") }
        return store.aiProvider.isConfigured ? PortalListValue(text: "Optional") : PortalListValue(text: "Set Up", tone: .missing)
    }

    private func link<Row: View>(_ page: SettingsView.Destination, id: String, @ViewBuilder row: () -> Row) -> some View {
        NavigationLink(value: page, label: row)
            .buttonStyle(PortalRowHighlightStyle())
            .accessibilityIdentifier(id)
    }

    /// Only whether something is there. Nothing saved is read into the page.
    private func read() {
        variableCount = (try? store.environmentVariables.names().count) ?? 0
        tokens = Dictionary(uniqueKeysWithValues: store.connections.filter(\.hasToken).map {
            ($0.id, ServerTokenStatus(connection: $0, store: store))
        })
    }
}

enum ServerTokenStatus: Equatable {
    case saved
    case missing
    case unavailable(String)

    var title: String {
        switch self {
        case .saved: "Saved"
        case .missing: "Missing"
        case .unavailable: "Unavailable"
        }
    }

    var requiresAttention: Bool { self != .saved }

    @MainActor init(connection: ServerConnection, store: AppStore) {
        self.init { try store.checkSavedServerToken(for: connection) }
    }

    init(check: () throws -> Bool) {
        do {
            self = try check() ? .saved : .missing
        } catch let error as KeychainError {
            self = .unavailable(error.localizedDescription)
        } catch {
            self = .unavailable("Couldn’t read Keychain. Try again.")
        }
    }
}
