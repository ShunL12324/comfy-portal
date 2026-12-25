import Foundation

/// How the Agent reaches the machine behind a server. Saved per server in Keychain with the pinned host key.
struct RemoteEndpoint: Codable, Equatable {
    enum Platform: String, Codable { case unix, windows }

    var host: String
    var port = 22
    var user = "root"
    /// `ssh-ed25519 AAAA…`, trusted on the first connection and required afterwards.
    var hostKey: String?
    var platform: Platform?
    /// The ComfyUI folder, when it can’t be found from the running process.
    var comfyPath: String?
    /// What the last test found there.
    var found: Found?

    struct Found: Codable, Equatable { var system: String, comfyPath: String, python: String }

    var label: String { "\(user)@\(host)" + (port == 22 ? "" : ":\(port)") }

    /// Which machine this is, whoever logs in.
    var machine: String { "\(host.lowercased()):\(port)" }

    /// `[user@]host[:port]`, `ssh://…`, or a pasted `ssh -p 2222 root@host -L …` command.
    static func parse(_ raw: String) -> RemoteEndpoint? {
        var words = raw.split(whereSeparator: \.isWhitespace).map(String.init)
        if words.first == "ssh" { words.removeFirst() }
        var user: String?, port: Int?, target: String?
        var index = 0
        while index < words.count {
            let word = words[index]
            if word.hasPrefix("-"), word.count >= 2 {
                let flag = word[word.index(after: word.startIndex)]
                if "bcDEeFIiJLlmOopQRSWw".contains(flag) {
                    var value = String(word.dropFirst(2))
                    if value.isEmpty {
                        index += 1
                        value = index < words.count ? words[index] : ""
                    }
                    if flag == "p" { port = Int(value) ?? -1 }
                    if flag == "l" { user = value }
                }
            } else if target == nil {
                target = word
            }
            index += 1
        }
        guard var rest = target else { return nil }
        if rest.lowercased().hasPrefix("ssh://") { rest = String(rest.dropFirst(6)) }
        while rest.hasSuffix("/") { rest.removeLast() }
        if let at = rest.lastIndex(of: "@") {
            user = String(rest[..<at])
            rest = String(rest[rest.index(after: at)...])
        }
        if rest.hasPrefix("["), let close = rest.firstIndex(of: "]") {
            let tail = rest[rest.index(after: close)...]
            if tail.hasPrefix(":") { port = Int(tail.dropFirst()) ?? -1 }
            rest = String(rest[rest.index(after: rest.startIndex)..<close])
        } else {
            let parts = rest.split(separator: ":", omittingEmptySubsequences: false)
            if parts.count == 2 {
                port = Int(parts[1]) ?? -1
                rest = String(parts[0])
            }
        }
        let resolvedPort = port ?? 22
        guard !rest.isEmpty, !rest.contains("/"), (1...65535).contains(resolvedPort), user?.isEmpty != true else { return nil }
        return RemoteEndpoint(host: rest, port: resolvedPort, user: user ?? "root")
    }
}

struct RemoteCredentials {
    var keys: [SSHPrivateKey] = []
    var password: String?
}

struct RemoteResult {
    var stdout = Data()
    var stderr = Data()
    /// Nil when the command was killed or cut off.
    var exitCode: Int?
    var timedOut = false
    var truncated = false
    /// The host key the machine presented.
    var hostKey: String?

    var output: String { String(decoding: stdout, as: UTF8.self) }
    var errorOutput: String { String(decoding: stderr, as: UTF8.self) }
}

enum RemoteShellError: LocalizedError, Equatable {
    case unreachable(String)
    case denied(String)
    case hostKeyChanged(String)
    case closed

    var errorDescription: String? {
        switch self {
        case .unreachable(let reason): "Couldn’t reach the machine over SSH: \(reason)"
        case .denied(let target): "\(target) refused the login."
        case .hostKeyChanged(let host): "\(host) presented a different host key than before."
        case .closed: "The SSH connection closed before the command finished."
        }
    }
}

/// Runs one command per connection. Tests replace it.
protocol RemoteShell {
    func run(
        _ command: String, stdin: Data, on endpoint: RemoteEndpoint,
        credentials: RemoteCredentials, timeout: TimeInterval
    ) async throws -> RemoteResult
}
