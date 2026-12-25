import Foundation

enum EnvironmentVariableError: LocalizedError, Equatable {
    case invalidName
    case duplicateName(String)
    case emptyValue

    var errorDescription: String? {
        switch self {
        case .invalidName: "Use capital letters, digits and underscores. Don’t start with a digit."
        case .duplicateName(let name): "\(name) already exists."
        case .emptyValue: "Enter a value."
        }
    }
}

/// User-defined environment variables. Names and values both live in Keychain, so they never reach
/// app state, logs or Agent messages, and the list stays in step with its values after a reinstall.
/// Model download hosts read their token from here by convention name.
struct PortalEnvironmentVariables {
    static let indexAccount = "env.index"

    let secrets: SecretStoring

    static func account(_ name: String) -> String { "env.var.\(name)" }

    static func isValidName(_ name: String) -> Bool {
        name.range(of: "^[A-Z_][A-Z0-9_]*$", options: .regularExpression) != nil
    }

    /// Typing helper: letters become capitals and spaces or dashes become underscores.
    static func normalizedName(_ raw: String) -> String {
        raw.uppercased().replacingOccurrences(of: "[ -]", with: "_", options: .regularExpression)
    }

    /// Sorted names. Throws when Keychain can’t be read, so callers never mistake a locked device for an empty list.
    func names() throws -> [String] {
        guard let raw = try secrets.checkReadableSecret(account: Self.indexAccount),
              let decoded = try? JSONDecoder().decode([String].self, from: Data(raw.utf8)) else { return [] }
        return Array(Set(decoded.filter(Self.isValidName))).sorted()
    }

    func value(_ name: String) -> String? {
        guard Self.isValidName(name), let value = secrets.readSecret(account: Self.account(name)), !value.isEmpty else {
            return nil
        }
        return value
    }

    /// The first variable set for a host, in the order of `ExternalKeyService.environmentNames`.
    func token(for service: ExternalKeyService) -> String? {
        service.environmentNames.lazy.compactMap(value).first
    }

    /// Saves `name`. An empty `value` keeps the saved value of `original`, so a rename needs no retyping.
    func save(name: String, value: String?, replacing original: String? = nil) throws {
        guard Self.isValidName(name) else { throw EnvironmentVariableError.invalidName }
        if name != original, try names().contains(name) { throw EnvironmentVariableError.duplicateName(name) }
        let typed = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let resolved: String
        if !typed.isEmpty {
            resolved = typed
        } else if let original, let saved = try secrets.checkReadableSecret(account: Self.account(original)), !saved.isEmpty {
            resolved = saved
        } else {
            throw EnvironmentVariableError.emptyValue
        }
        try write(name, value: resolved, replacing: original)
    }

    /// Returns false when Keychain can’t confirm the value is gone; the name then stays listed.
    func remove(_ name: String) -> Bool {
        guard secrets.removeAndVerify(account: Self.account(name)) else { return false }
        do {
            try saveIndex(names().filter { $0 != name })
            return true
        } catch {
            return false
        }
    }

    /// Moves the Hugging Face and Civitai keys saved by earlier builds into `HF_TOKEN` and `CIVITAI_API_TOKEN`.
    /// Safe to run on every launch: a moved key is deleted, and a variable the user already set wins.
    /// A locked Keychain leaves everything in place for the next launch.
    @discardableResult
    func migrateLegacyKeys() -> [String] {
        var migrated: [String] = []
        for service in [ExternalKeyService.huggingFace, .civitai] {
            let legacy = KeychainStore.externalKeyAccount(service: service)
            guard let saved = try? secrets.checkReadableSecret(account: legacy), !saved.isEmpty,
                  let name = service.environmentNames.first else { continue }
            do {
                if token(for: service) == nil {
                    try write(name, value: saved, replacing: nil)
                    migrated.append(name)
                }
                secrets.deleteSecret(account: legacy)
            } catch {
                continue
            }
        }
        return migrated
    }

    private func write(_ name: String, value: String, replacing original: String?) throws {
        try secrets.saveSecret(value, account: Self.account(name))
        var index = try names().filter { $0 != original }
        if !index.contains(name) { index.append(name) }
        try saveIndex(index)
        if let original, original != name { secrets.deleteSecret(account: Self.account(original)) }
    }

    private func saveIndex(_ names: [String]) throws {
        let sorted = Array(Set(names)).sorted()
        guard !sorted.isEmpty else {
            secrets.deleteSecret(account: Self.indexAccount)
            return
        }
        let data = try JSONEncoder().encode(sorted)
        try secrets.saveSecret(String(decoding: data, as: UTF8.self), account: Self.indexAccount)
    }
}
