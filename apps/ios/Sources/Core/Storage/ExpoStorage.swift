import CryptoKit
import Foundation
import Security

/// What the app before 2.0 (React Native, same bundle id) left in the shared sandbox. Read only, apart from
/// `removePlainSecrets`: its files stay as they are for one more version.
struct ExpoStorage: Sendable {
    /// AsyncStorage: `manifest.json` holds short values, longer ones are files named by the MD5 of their key.
    let storageDirectory: URL
    let documentsDirectory: URL
    /// expo-secure-store. Only builds after 1.1.0 kept anything there.
    let readKeychain: @Sendable (String) throws -> String?

    static let standard: ExpoStorage? = {
        let files = FileManager.default
        guard let support = files.urls(for: .applicationSupportDirectory, in: .userDomainMask).first,
              let documents = files.urls(for: .documentDirectory, in: .userDomainMask).first else { return nil }
        return ExpoStorage(
            storageDirectory: support.appendingPathComponent("com.sillyl12324.comfy-portal/RCTAsyncLocalStorage_V1", isDirectory: true),
            documentsDirectory: documents, readKeychain: secureStoreItem
        )
    }()

    var worksDirectory: URL { documentsDirectory.appendingPathComponent("server", isDirectory: true) }
    var poolDirectory: URL { documentsDirectory.appendingPathComponent("media-v2", isDirectory: true) }
    private var manifestURL: URL { storageDirectory.appendingPathComponent("manifest.json") }

    var exists: Bool {
        [manifestURL, worksDirectory, poolDirectory].contains { FileManager.default.fileExists(atPath: $0.path) }
    }

    // MARK: Values

    private func manifest() throws -> [String: Any] {
        guard FileManager.default.fileExists(atPath: manifestURL.path) else { return [:] }
        guard let object = try JSONSerialization.jsonObject(with: Data(contentsOf: manifestURL)) as? [String: Any] else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return object
    }

    func fileURL(for key: String) -> URL {
        let name = Insecure.MD5.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        return storageDirectory.appendingPathComponent(name)
    }

    /// Nil for a key that was never saved. Throws when it was and can't be read.
    func value(_ key: String) throws -> Data? {
        guard let entry = try manifest()[key] else { return nil }
        if let text = entry as? String { return Data(text.utf8) }
        return try Data(contentsOf: fileURL(for: key))
    }

    /// The `state` of a persisted store.
    func state(_ key: String) throws -> JSONSlice? {
        guard let data = try value(key) else { return nil }
        guard let state = JSONSlice(data)["state"], state.dictionary != nil else { throw CocoaError(.fileReadCorruptFile) }
        return state
    }

    /// A saved file path. The app's container moves with every update, so only what follows Documents counts.
    func document(at saved: String) -> URL? {
        let path = saved.hasPrefix("file://") ? saved.dropFirst(7).removingPercentEncoding ?? "" : saved
        guard let range = path.range(of: "/Documents/") else { return nil }
        let parts = path[range.upperBound...].split(separator: "/")
        guard !parts.isEmpty, !parts.contains("..") else { return nil }
        let url = parts.reduce(documentsDirectory) { $0.appendingPathComponent(String($1)) }
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    // MARK: Plain secrets

    /// Up to 1.1.0 server tokens and the AI key were saved as plain text. Takes out those that are in Keychain now.
    func removePlainSecrets(servers: Set<String>, aiKey: Bool) throws {
        if !servers.isEmpty {
            try rewrite("servers-storage") { state in
                guard var list = state["servers"] as? [[String: Any]] else { return }
                for index in list.indices where servers.contains(list[index]["id"] as? String ?? "") {
                    list[index]["token"] = nil
                }
                state["servers"] = list
            }
        }
        if aiKey {
            try rewrite("ai-assistant-storage") { state in
                guard var provider = state["provider"] as? [String: Any] else { return }
                provider["apiKey"] = nil
                state["provider"] = provider
            }
        }
    }

    private func rewrite(_ key: String, _ change: (inout [String: Any]) -> Void) throws {
        guard let data = try value(key),
              var envelope = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              var state = envelope["state"] as? [String: Any] else { return }
        change(&state)
        envelope["state"] = state
        try save(JSONSerialization.data(withJSONObject: envelope, options: [.withoutEscapingSlashes]), for: key)
    }

    private func save(_ changed: Data, for key: String) throws {
        var entries = try manifest()
        if entries[key] is String {
            entries[key] = String(decoding: changed, as: UTF8.self)
            try JSONSerialization.data(withJSONObject: entries).write(to: manifestURL, options: .atomic)
        } else {
            try changed.write(to: fileURL(for: key), options: .atomic)
        }
    }

    /// The record of a work notes where it was downloaded from, and that address could carry the server's token.
    /// Takes out the credentials and nothing else. Returns how many records couldn't be changed.
    func removeCredentialsFromRecords() -> Int {
        var failed = 0
        for folder in [worksDirectory, poolDirectory] {
            let files = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: nil)
            while let url = files?.nextObject() as? URL {
                guard url.pathExtension.lowercased() == "json" else { continue }
                do {
                    if let clean = Self.withoutCredentials(try Data(contentsOf: url)) { try clean.write(to: url, options: .atomic) }
                } catch { failed += 1 }
            }
        }
        do {
            if let clean = try value("cp-media-v2").flatMap(Self.withoutCredentials) { try save(clean, for: "cp-media-v2") }
        } catch { failed += 1 }
        return failed
    }

    /// Nil when there is nothing to take out. Works on the text, so all the rest stays byte for byte.
    static func withoutCredentials(_ record: Data) -> Data? {
        guard let text = String(data: record, encoding: .utf8),
              let field = try? NSRegularExpression(pattern: #""originalUrl"\s*:\s*"(?:[^"\\]|\\.)*""#) else { return nil }
        let result = NSMutableString(string: text)
        var changed = false
        // From the end, so the places found before stay right.
        for match in field.matches(in: text, range: NSRange(location: 0, length: result.length)).reversed() {
            let address = result.substring(with: match.range)
            let clean = address
                .replacingOccurrences(of: #"://[^/?#"]*@"#, with: "://", options: .regularExpression)
                .replacingOccurrences(
                    of: #"(?<=[?&])[^=&#?"]*(?:token|key|secret|passw|auth|signature)[^=&#?"]*=[^&#"]*&?"#, with: "",
                    options: [.regularExpression, .caseInsensitive]
                )
                .replacingOccurrences(of: #"[?&]+(?=[#"])"#, with: "", options: .regularExpression)
            guard clean != address else { continue }
            result.replaceCharacters(in: match.range, with: clean)
            changed = true
        }
        return changed ? Data((result as String).utf8) : nil
    }

    /// The account of an item is the key as data, and the service got a suffix in a later version.
    @Sendable private static func secureStoreItem(_ key: String) throws -> String? {
        for service in ["app:no-auth", "app"] {
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                kSecAttrAccount as String: Data(key.utf8), kSecReturnData as String: true,
                kSecMatchLimit as String: kSecMatchLimitOne,
            ]
            var item: CFTypeRef?
            let status = SecItemCopyMatching(query as CFDictionary, &item)
            if status == errSecItemNotFound { continue }
            guard status == errSecSuccess, let data = item as? Data else { throw KeychainError.readFailed(status) }
            return String(data: data, encoding: .utf8)
        }
        return nil
    }
}

/// A part of a JSON text, cut out as it was written. Decoding and encoding again would lose the order of a node's inputs.
struct JSONSlice: Sendable {
    let data: Data

    init(_ data: Data) { self.data = data }

    var object: Any? { try? JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed) }
    var dictionary: [String: Any]? { object as? [String: Any] }

    subscript(_ key: String) -> JSONSlice? { members.last { $0.key == key }?.value }

    /// Of an object, in the order they were written.
    var members: [(key: String, value: JSONSlice)] {
        parts(open: "{", close: "}").compactMap { part in
            let bytes = part.data
            guard let end = Self.endOfString(bytes, from: bytes.startIndex),
                  let key = try? JSONDecoder().decode(String.self, from: Data(bytes[bytes.startIndex..<end])),
                  let colon = bytes[end...].firstIndex(of: UInt8(ascii: ":")) else { return nil }
            return (key, JSONSlice(Self.trimmed(bytes[(colon + 1)...])))
        }
    }

    /// Of an array.
    var elements: [JSONSlice] { parts(open: "[", close: "]") }

    private func parts(open: Unicode.Scalar, close: Unicode.Scalar) -> [JSONSlice] {
        let bytes = Self.trimmed(data)
        guard bytes.first == UInt8(ascii: open), bytes.last == UInt8(ascii: close), bytes.count > 2 else { return [] }
        var result: [JSONSlice] = [], depth = 0
        let last = bytes.endIndex - 1
        var index = bytes.startIndex + 1, start = index
        func add(_ end: Int) {
            let part = Self.trimmed(bytes[start..<end])
            if !part.isEmpty { result.append(JSONSlice(part)) }
        }
        while index < last {
            switch bytes[index] {
            case UInt8(ascii: "\""):
                guard let end = Self.endOfString(bytes, from: index) else { return result }
                index = end
                continue
            case UInt8(ascii: "{"), UInt8(ascii: "["): depth += 1
            case UInt8(ascii: "}"), UInt8(ascii: "]"): depth -= 1
            case UInt8(ascii: ",") where depth == 0:
                add(index)
                start = index + 1
            default: break
            }
            index += 1
        }
        add(last)
        return result
    }

    /// The place after the closing quote of the string that starts at `start`.
    private static func endOfString(_ bytes: Data, from start: Int) -> Int? {
        guard start < bytes.endIndex, bytes[start] == UInt8(ascii: "\"") else { return nil }
        var index = start + 1
        while index < bytes.endIndex {
            if bytes[index] == UInt8(ascii: "\\") { index += 2; continue }
            if bytes[index] == UInt8(ascii: "\"") { return index + 1 }
            index += 1
        }
        return nil
    }

    private static func trimmed(_ bytes: Data) -> Data {
        func isSpace(_ byte: UInt8) -> Bool { byte == 0x20 || (0x09...0x0D).contains(byte) }
        var bytes = bytes
        while let first = bytes.first, isSpace(first) { bytes.removeFirst() }
        while let last = bytes.last, isSpace(last) { bytes.removeLast() }
        return bytes
    }
}
