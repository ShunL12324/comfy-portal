import CryptoKit
import Foundation
import Security

protocol SecretStoring {
    func saveSecret(_ value: String, account: String) throws
    func readSecret(account: String) -> String?
    func checkReadableSecret(account: String) throws -> String?
    func deleteSecret(account: String)
    func hasSecret(account: String) -> Bool
}

extension SecretStoring {
    func checkReadableSecret(account: String) throws -> String? { readSecret(account: account) }

    /// Settings must not publish a successful removal when the device is locked or
    /// the Keychain is unavailable. A failed read cannot establish that a key is gone.
    func removeAndVerify(account: String) -> Bool {
        deleteSecret(account: account)
        do { return try checkReadableSecret(account: account) == nil }
        catch { return false }
    }
}

enum KeychainError: LocalizedError {
    case unexpectedStatus(OSStatus)
    case emptySecret
    case removalFailed
    case readFailed(OSStatus)

    var errorDescription: String? {
        switch self {
        case .unexpectedStatus(errSecMissingEntitlement), .readFailed(errSecMissingEntitlement):
            return "This build can’t access Keychain. Check the app’s signing settings."
        case .unexpectedStatus(errSecInteractionNotAllowed), .readFailed(errSecInteractionNotAllowed):
            return "Unlock the device and try again."
        case .unexpectedStatus(let status):
            return "Couldn't save to Keychain (status \(status))."
        case .readFailed(let status):
            return "Couldn’t read from Keychain (status \(status))."
        case .removalFailed:
            return "Couldn’t confirm removal from Keychain. Try again."
        case .emptySecret:
            return "Enter a non-empty key before saving."
        }
    }
}

/// Validates and canonicalizes server / AI provider endpoints:
/// - Rejects embedded userinfo (`user:pass@host`), query strings (`?`), and fragments (`#`).
/// - Requires `http` or `https` and a valid host.
/// - Preserves legitimate path prefixes (e.g. `/openai/v1`) while normalizing scheme/host casing and trailing slashes.
enum EndpointValidator {
    static func canonicalize(_ raw: String) -> URL? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !trimmed.contains(" ") else { return nil }
        guard var comps = URLComponents(string: trimmed),
              let scheme = comps.scheme?.lowercased(),
              (scheme == "http" || scheme == "https"),
              let host = comps.host?.lowercased(),
              !host.isEmpty else {
            return nil
        }
        // URLComponents accepts out-of-range ports. The editor must not
        // enable Save Offline for an endpoint URLSession cannot use.
        if comps.rangeOfPort != nil, !(1...65535).contains(comps.port ?? 0) { return nil }
        // Reject userinfo, credentials, query items, or fragments in base endpoints
        if comps.user != nil || comps.password != nil || comps.percentEncodedUser != nil || comps.percentEncodedPassword != nil {
            return nil
        }
        if comps.query != nil || comps.percentEncodedQuery != nil || comps.fragment != nil {
            return nil
        }
        comps.scheme = scheme
        comps.host = host
        // Preserve valid path prefix while normalizing trailing slashes
        var path = comps.path
        while path.count > 1 && path.hasSuffix("/") {
            path.removeLast()
        }
        if path == "/" { path = "" }
        comps.path = path
        return comps.url
    }

    static func canonicalString(_ raw: String) -> String? {
        canonicalize(raw)?.absoluteString
    }
}

/// URLSession delegate that guards credentials & request payloads across HTTP redirects:
/// - Cross-origin 307/308 or any non-GET / body-bearing request -> REFUSED (`nil`) so data is never forwarded cross-site.
/// - Cross-origin safe bodyless GET redirect -> strips `Authorization` and `x-api-key`.
final class SafeCredentialRedirectDelegate: NSObject, URLSessionTaskDelegate {
    static let shared = SafeCredentialRedirectDelegate()

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        let orig = task.originalRequest?.url
        let next = request.url
        let sameOrigin = orig?.scheme?.lowercased() == next?.scheme?.lowercased()
            && orig?.host?.lowercased() == next?.host?.lowercased()
            && orig?.port == next?.port

        if sameOrigin {
            completionHandler(request)
            return
        }

        let method = (request.httpMethod ?? task.originalRequest?.httpMethod ?? "GET").uppercased()
        let hasBody = request.httpBody != nil || request.httpBodyStream != nil
            || task.originalRequest?.httpBody != nil || task.originalRequest?.httpBodyStream != nil
        if response.statusCode == 307 || response.statusCode == 308 || method != "GET" || hasBody {
            // Refuse cross-origin redirects that could forward request bodies or non-GET mutations.
            completionHandler(nil)
            return
        }

        var sanitized = request
        sanitized.setValue(nil, forHTTPHeaderField: "Authorization")
        sanitized.setValue(nil, forHTTPHeaderField: "x-api-key")
        sanitized.setValue(nil, forHTTPHeaderField: "api-key")
        sanitized.setValue(nil, forHTTPHeaderField: "x-goog-api-key")
        completionHandler(sanitized)
    }
}

final class KeychainStore: SecretStoring {
    static let shared = KeychainStore()
    private let service: String

    init(service: String = "com.sillyl12324.comfy-portal.secrets") {
        self.service = service
    }

    static func serverTokenAccount(connectionId: String) -> String {
        "server-token.\(connectionId)"
    }

    static func aiProviderKeyAccount(format: AIAPIFormat, endpoint: String) -> String? {
        guard let canonical = format.canonicalBaseURL(endpoint)?.absoluteString else { return nil }
        let digest = SHA256.hash(data: Data("\(format.rawValue)|\(canonical)".utf8))
        let hex = digest.map { String(format: "%02x", $0) }.joined()
        return "ai-format.\(hex)"
    }

    static func legacyAIProviderKeyAccount(vendor: String, endpoint: String) -> String? {
        guard let canonical = EndpointValidator.canonicalString(endpoint) else { return nil }
        let digest = SHA256.hash(data: Data("\(vendor)|\(canonical)".utf8))
        let hex = digest.map { String(format: "%02x", $0) }.joined()
        return "ai-provider.\(vendor.lowercased()).\(hex.prefix(24))"
    }

    /// Where earlier builds kept the Hugging Face and Civitai keys. Only the environment migration reads it.
    static func externalKeyAccount(service: ExternalKeyService) -> String {
        "external-key.\(service.rawValue.lowercased().replacingOccurrences(of: " ", with: "-"))"
    }

    func saveSecret(_ value: String, account: String) throws {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw KeychainError.emptySecret }
        let data = Data(trimmed.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
        let updated = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if updated == errSecSuccess { return }
        guard updated == errSecItemNotFound else { throw KeychainError.unexpectedStatus(updated) }
        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(addQuery as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw KeychainError.unexpectedStatus(status)
        }
    }

    func readSecret(account: String) -> String? {
        try? checkReadableSecret(account: account)
    }

    func checkReadableSecret(account: String) throws -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data,
              let secret = String(data: data, encoding: .utf8) else {
            throw KeychainError.readFailed(status)
        }
        return secret
    }

    func deleteSecret(account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(query as CFDictionary)
    }

    func hasSecret(account: String) -> Bool {
        readSecret(account: account)?.isEmpty == false
    }
}

final class InMemorySecretStore: SecretStoring {
    private var storage: [String: String] = [:]
    var failNextSave = false
    var failNextDelete = false

    func saveSecret(_ value: String, account: String) throws {
        if failNextSave {
            failNextSave = false
            throw KeychainError.unexpectedStatus(errSecAuthFailed)
        }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw KeychainError.emptySecret }
        storage[account] = trimmed
    }

    func readSecret(account: String) -> String? {
        storage[account]
    }

    func deleteSecret(account: String) {
        if failNextDelete {
            failNextDelete = false
            return
        }
        storage.removeValue(forKey: account)
    }

    func hasSecret(account: String) -> Bool {
        storage[account]?.isEmpty == false
    }
}

/// Redacts sensitive field values, tokens, and credential patterns before exposing
/// workflow parameters to the Agent or surfacing error diagnostics.
enum SecretRedactor {
    private static let sensitiveKeyPattern = "(?:^|_)(?:token|api_?key|password|passphrase|authorization|secret|credentials|private_key|auth|bearer|cookie|access_key|headers)(?:_|$)"
    private static let sensitiveValuePattern = "(?:\\bBearer\\s+|\\bsk-[a-zA-Z0-9_-]{6,}|(?:api[_-]?key|access[_-]?token|token|password|secret|authorization)\\s*[=:])"

    static func isSensitiveFieldName(_ key: String) -> Bool {
        let normalized = key
            .replacingOccurrences(of: "([a-z])([A-Z])", with: "$1_$2", options: .regularExpression)
            .replacingOccurrences(of: "[ -]+", with: "_", options: .regularExpression)
            .lowercased()
        return normalized.range(of: sensitiveKeyPattern, options: .regularExpression) != nil
    }

    static func containsCredentialPattern(_ text: String) -> Bool {
        text.range(of: sensitiveValuePattern, options: [.regularExpression, .caseInsensitive]) != nil
    }

    static func sanitizedParameterDisplay(key: String, value: NodeValue, schema: NodeInputSchema? = nil) -> String {
        if schema?.isSensitive == true || isSensitiveFieldName(key) {
            return "Private"
        }
        guard let str = value.stringValue else {
            return value.isLink ? "Connected input" : "Empty"
        }
        if containsCredentialPattern(str) {
            return "Private"
        }
        return str
    }

    static func sanitizeErrorMessage(_ raw: String, fallback: String = "Server execution failed") -> String {
        if raw.contains("://") || containsCredentialPattern(raw) {
            return fallback
        }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? fallback : String(trimmed.prefix(240))
    }
}
