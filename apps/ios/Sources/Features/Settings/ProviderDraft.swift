import SwiftUI

/// The configuration as it stands on the page. A key is kept as soon as it is entered, the rest with Save. A key
/// goes along to another path of the same host, but to another host only when that is asked for.
@MainActor
@Observable
final class ProviderDraft {
    private(set) var id = UUID().uuidString
    private(set) var format = AIAPIFormat.responses
    private(set) var address = ""
    private(set) var model = ""
    private(set) var temperature = AIProviderConfig.unconfigured.temperature
    private(set) var prompt = ""
    private(set) var isLoaded = false

    private(set) var testing = PortalCommitButton.Phase.ready
    private(set) var saving = PortalCommitButton.Phase.ready
    var failure: String?
    /// What Test or Save found missing. It stands beside the buttons, where the keyboard does not cover it.
    private(set) var asked: Missing?

    /// The account Keychain has a key for.
    private var savedKeyAccount: String?
    /// Where the last key on this page is kept.
    private var keySource: KeySource?
    @ObservationIgnored private var test: Task<Void, Never>?

    private struct KeySource: Equatable {
        let format: AIAPIFormat
        let endpoint: String
    }

    enum Missing: Equatable {
        case address, key, model

        var message: String {
            switch self {
            case .address: "Enter a valid Base URL to continue."
            case .key: "Add an API key to continue."
            case .model: "Enter a model ID to continue."
            }
        }
    }

    // MARK: Reading

    private var typedAddress: String { address.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// Whose key it is: the service by its name, anything else by its host.
    var keyOwner: String {
        guard let host = endpoint.flatMap({ URL(string: $0)?.host() }), host != URL(string: format.defaultEndpoint)?.host() else {
            return format.serviceName
        }
        return host
    }
    var modelName: String { model.trimmingCharacters(in: .whitespacesAndNewlines) }
    var endpoint: String? { format.canonicalBaseURL(typedAddress)?.absoluteString }
    var account: String? { KeychainStore.aiProviderKeyAccount(format: format, endpoint: typedAddress) }
    var hasWrongAddress: Bool { !typedAddress.isEmpty && endpoint == nil }
    var hasSavedKey: Bool { savedKeyAccount != nil && savedKeyAccount == account }
    var needsKey: Bool { format.requiresAPIKey(at: typedAddress) }
    var hasPrompt: Bool { !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    /// There is an address to ask, and a key where one is needed.
    var canAsk: Bool { endpoint != nil && (!needsKey || hasKey) }
    var hasKey: Bool { hasSavedKey || sharesHost }
    var missing: Missing? { endpoint == nil ? .address : !canAsk ? .key : modelName.isEmpty ? .model : nil }
    var isComplete: Bool { missing == nil }

    /// The last key belongs to this host, only to another path or format of it.
    private var sharesHost: Bool {
        guard !hasSavedKey, let keySource, let origin = Self.origin(endpoint) else { return false }
        return origin == Self.origin(keySource.endpoint)
    }

    /// The host the last key belongs to, when that is not the one on the page.
    var otherKeyHost: String? {
        guard endpoint != nil, !hasKey, let keySource else { return nil }
        return URL(string: keySource.endpoint)?.host()
    }

    private static func origin(_ endpoint: String?) -> String? {
        guard let endpoint, let url = URL(string: endpoint), let scheme = url.scheme, let host = url.host() else { return nil }
        return "\(scheme)://\(host):\(url.port ?? (scheme == "https" ? 443 : 80))"
    }

    /// What the agent would use. Nil while the address is not one.
    var configuration: AIProviderConfig? {
        endpoint.map {
            AIProviderConfig(
                id: id, format: format, endpoint: $0, model: modelName, temperature: temperature, customSystemPrompt: prompt,
                hasAPIKey: hasKey, isConfigured: true
            )
        }
    }

    func key(_ store: AppStore) -> String? {
        let own = endpoint.flatMap { store.aiProviderAPIKey(forFormat: format, endpoint: $0) }
        return own ?? (sharesHost ? lastKey(store) : nil)
    }

    private func lastKey(_ store: AppStore) -> String? {
        keySource.flatMap { store.aiProviderAPIKey(forFormat: $0.format, endpoint: $0.endpoint) }
    }

    // MARK: Changing

    func load(_ configuration: AIProviderConfig) {
        id = configuration.id
        format = configuration.format
        address = configuration.endpoint
        model = configuration.model
        temperature = configuration.temperature
        prompt = configuration.customSystemPrompt
        keySource = nil
        isLoaded = true
        touch()
    }

    func begin() {
        var empty = AIProviderConfig.unconfigured
        empty.id = UUID().uuidString
        load(empty)
    }

    /// Nothing has been entered since `begin()`.
    var isBlank: Bool { modelName.isEmpty && !hasPrompt && address == AIProviderConfig.unconfigured.endpoint }

    func setFormat(_ next: AIAPIFormat) {
        guard next != format else { return }
        let isOwnAddress = !typedAddress.isEmpty && !AIAPIFormat.allCases.contains { $0.defaultEndpoint == endpoint }
        format = next
        // A gateway speaks more than one format. Its address and model were typed and stay.
        if !isOwnAddress {
            address = next.defaultEndpoint
            model = ""
        }
        touch()
    }

    func setAddress(_ next: String) {
        guard next != address else { return }
        address = next
        touch()
    }

    func setModel(_ next: String) {
        guard next != model else { return }
        model = next
        touch()
    }

    func setTemperature(_ next: Double) {
        guard next != temperature else { return }
        temperature = next
        touch()
    }

    func setPrompt(_ next: String) {
        guard next != prompt else { return }
        prompt = next
        touch()
    }

    /// What the last test said is about something else now.
    private func touch() {
        stopTest()
        saving = .ready
        failure = nil
        asked = nil
    }

    // MARK: Keychain

    func readKey(_ store: AppStore) {
        let hasKey = endpoint.map { store.hasAIProviderAPIKey(forFormat: format, endpoint: $0) } ?? false
        savedKeyAccount = hasKey ? account : nil
        if hasKey, let endpoint {
            keySource = KeySource(format: format, endpoint: endpoint)
        } else if lastKey(store) == nil {
            keySource = nil
        }
    }

    /// Into Keychain at once. Without a provider in use the address is kept with it, so both are there next time.
    func saveKey(_ key: String, _ store: AppStore) throws {
        guard let endpoint, let configuration else { throw AgentServiceError.invalidEndpoint }
        if store.aiProvider.isConfigured {
            try store.saveAIProviderAPIKey(key, forFormat: format, endpoint: endpoint)
        } else {
            try store.saveAIProvider(configuration, apiKey: key)
        }
        readKey(store)
        guard hasSavedKey else { throw KeychainError.readFailed(errSecItemNotFound) }
        touch()
    }

    /// The key of another host, because that was asked for.
    func useLastKey(_ store: AppStore) throws {
        guard let key = lastKey(store) else { throw KeychainError.readFailed(errSecItemNotFound) }
        try saveKey(key, store)
    }

    /// False when Keychain did not let it go.
    func removeKey(_ store: AppStore) -> Bool {
        guard let endpoint, store.deleteAIProviderAPIKey(forFormat: format, endpoint: endpoint) else { return false }
        touch()
        keySource = nil
        readKey(store)
        return true
    }

    // MARK: Test and save

    func stopTest() {
        test?.cancel()
        test = nil
        testing = .ready
    }

    func startTest(_ store: AppStore) {
        guard testing == .ready, isReady(store), let configuration else { return }
        failure = nil
        let key = key(store)
        testing = .working("Testing")
        test = Task {
            do {
                try await store.agentService.testConnection(config: configuration, apiKey: key)
                guard !Task.isCancelled else { return }
                PortalHaptics.success()
                testing = .done("Passed")
                try await Task.sleep(for: .seconds(2.2))
                testing = .ready
            } catch {
                guard !Task.isCancelled else { return }
                PortalHaptics.error()
                testing = .ready
                failure = message(for: error, fallback: "Check the address, key and model, then try again.")
            }
        }
    }

    /// The key is one tap away on this page, so the words point there and not to Settings.
    func message(for error: any Error, fallback: String) -> String {
        if case AgentServiceError.unauthorized = error {
            return hasKey ? "The provider doesn’t accept this key. Open API Key to replace it."
                : "The provider needs a key. Open API Key to add one."
        }
        return SecretRedactor.sanitizeErrorMessage(error.localizedDescription, fallback: fallback)
    }

    /// Says what is missing instead of doing nothing.
    private func isReady(_ store: AppStore) -> Bool {
        readKey(store)
        asked = missing
        guard missing != nil else { return true }
        failure = nil
        PortalHaptics.error()
        return false
    }

    func save(_ store: AppStore) -> Bool {
        guard saving == .ready, isReady(store), let configuration else { return false }
        stopTest()
        do {
            try store.saveAIProvider(configuration, apiKey: hasSavedKey ? nil : key(store))
        } catch {
            failure = error.localizedDescription
            PortalHaptics.error()
            return false
        }
        readKey(store)
        failure = nil
        saving = .done("Saved")
        PortalHaptics.success()
        return true
    }
}
