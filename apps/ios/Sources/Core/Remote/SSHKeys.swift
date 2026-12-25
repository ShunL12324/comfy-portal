import CryptoKit
import Foundation

/// A private key the App can sign with. `swift-nio-ssh` has no RSA user keys, so the App makes its own Ed25519 key.
enum SSHPrivateKey: Equatable {
    case ed25519(Data)
    case p256(Data)
    case p384(Data)
    case p521(Data)

    enum ParseError: LocalizedError, Equatable {
        case notAKey, encrypted, unsupported(String)

        var errorDescription: String? {
            switch self {
            case .notAKey: "This isn’t an OpenSSH private key."
            case .encrypted: "This private key has a passphrase. Use one without a passphrase."
            case .unsupported(let type): "\(type) keys aren’t supported. Use Ed25519 or ECDSA."
            }
        }
    }

    static func generate() -> SSHPrivateKey { .ed25519(Curve25519.Signing.PrivateKey().rawRepresentation) }

    /// `ssh-ed25519 AAAA… comfy-portal`, ready for `authorized_keys`. Only the App's own key needs it.
    var authorizedKey: String? {
        guard case .ed25519(let raw) = self,
              let key = try? Curve25519.Signing.PrivateKey(rawRepresentation: raw) else { return nil }
        var blob = Data()
        for part in [Data("ssh-ed25519".utf8), key.publicKey.rawRepresentation] {
            withUnsafeBytes(of: UInt32(part.count).bigEndian) { blob.append(contentsOf: $0) }
            blob.append(part)
        }
        return "ssh-ed25519 \(blob.base64EncodedString()) comfy-portal"
    }

    /// Reads an unencrypted `openssh-key-v1` file. Line breaks may be lost: a settings field can flatten them.
    static func parse(_ text: String) throws -> SSHPrivateKey {
        let header = "-----BEGIN OPENSSH PRIVATE KEY-----", footer = "-----END OPENSSH PRIVATE KEY-----"
        guard let start = text.range(of: header), let end = text.range(of: footer), start.upperBound <= end.lowerBound else {
            if text.contains("BEGIN RSA PRIVATE KEY") { throw ParseError.unsupported("RSA") }
            throw ParseError.notAKey
        }
        let base64 = text[start.upperBound..<end.lowerBound].filter { !$0.isWhitespace }
        guard let data = Data(base64Encoded: String(base64)) else { throw ParseError.notAKey }
        var reader = Reader(data)
        guard reader.take(15) == Data("openssh-key-v1\0".utf8), let cipher = reader.string() else { throw ParseError.notAKey }
        guard cipher == Data("none".utf8) else { throw ParseError.encrypted }
        guard reader.string() != nil, reader.string() != nil, reader.uint32() == 1, reader.string() != nil,
              let secret = reader.string() else { throw ParseError.notAKey }
        var body = Reader(secret)
        guard let first = body.uint32(), first == body.uint32(), let typeData = body.string() else { throw ParseError.notAKey }
        let type = String(decoding: typeData, as: UTF8.self)
        switch type {
        case "ssh-ed25519":
            guard body.string() != nil, let pair = body.string(), pair.count == 64 else { throw ParseError.notAKey }
            return .ed25519(Data(pair.prefix(32)))
        case "ecdsa-sha2-nistp256", "ecdsa-sha2-nistp384", "ecdsa-sha2-nistp521":
            guard body.string() != nil, body.string() != nil, let scalar = body.string() else { throw ParseError.notAKey }
            func sized(_ count: Int) -> Data {
                let trimmed = Data(scalar.drop { $0 == 0 })
                return Data(repeating: 0, count: max(0, count - trimmed.count)) + trimmed
            }
            if type.hasSuffix("256") { return .p256(sized(32)) }
            return type.hasSuffix("384") ? .p384(sized(48)) : .p521(sized(66))
        default:
            throw ParseError.unsupported(type == "ssh-rsa" ? "RSA" : type)
        }
    }

    private struct Reader {
        private var data: Data
        init(_ data: Data) { self.data = Data(data) }

        mutating func take(_ count: Int) -> Data? {
            guard count >= 0, data.count >= count else { return nil }
            defer { data = Data(data.dropFirst(count)) }
            return Data(data.prefix(count))
        }

        mutating func uint32() -> UInt32? { take(4)?.reduce(0) { $0 << 8 | UInt32($1) } }

        mutating func string() -> Data? {
            guard let count = uint32() else { return nil }
            return take(Int(count))
        }
    }
}
