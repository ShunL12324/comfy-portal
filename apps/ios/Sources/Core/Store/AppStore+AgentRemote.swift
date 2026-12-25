import Foundation

/// The machine behind a server: SSH setup, commands, background jobs and outside HTTP requests.
extension AppStore {
    static let sshKeyAccount = "ssh.app-key"
    static func sshEndpointAccount(connectionId: String) -> String { "ssh.endpoint.\(connectionId)" }
    static let sshPasswordVariable = "SSH_PASSWORD"
    static let sshPrivateKeyVariable = "SSH_PRIVATE_KEY"

    // MARK: - Saved endpoint and credentials

    func remoteEndpoint(for conn: ServerConnection) -> RemoteEndpoint? {
        secrets.readSecret(account: Self.sshEndpointAccount(connectionId: conn.id))
            .flatMap { try? JSONDecoder().decode(RemoteEndpoint.self, from: Data($0.utf8)) }
    }

    func saveRemoteEndpoint(_ endpoint: RemoteEndpoint, for conn: ServerConnection) throws {
        let data = try JSONEncoder().encode(endpoint)
        try secrets.saveSecret(String(decoding: data, as: UTF8.self), account: Self.sshEndpointAccount(connectionId: conn.id))
    }

    /// The App's own key, made on first use and kept in Keychain.
    func appSSHKey() throws -> SSHPrivateKey {
        // A locked Keychain throws here, so it can never replace a key that machines already trust.
        if let saved = try secrets.checkReadableSecret(account: Self.sshKeyAccount), let raw = Data(base64Encoded: saved) {
            return .ed25519(raw)
        }
        let key = SSHPrivateKey.generate()
        guard case .ed25519(let raw) = key else { throw KeychainError.emptySecret }
        try secrets.saveSecret(raw.base64EncodedString(), account: Self.sshKeyAccount)
        return key
    }

    /// The saved password and key only go to machines the user confirmed. The App's own key opens nothing by itself.
    private func remoteCredentials(for endpoint: RemoteEndpoint) throws -> RemoteCredentials {
        var credentials = RemoteCredentials(keys: [try appSSHKey()])
        guard isConfirmedRemote(endpoint) else { return credentials }
        credentials.password = environmentVariables.value(Self.sshPasswordVariable)
        if let text = environmentVariables.value(Self.sshPrivateKeyVariable) {
            do { credentials.keys.append(try SSHPrivateKey.parse(text)) }
            catch { throw AgentToolFailure.unavailable("\(Self.sshPrivateKeyVariable): \(error.localizedDescription)") }
        }
        return credentials
    }

    // MARK: - Confirmed machines

    private static let confirmedAccount = "ssh.confirmed-machines"

    private func confirmedRemotes() -> [String] {
        secrets.readSecret(account: Self.confirmedAccount).flatMap { try? JSONDecoder().decode([String].self, from: Data($0.utf8)) } ?? []
    }

    func isConfirmedRemote(_ endpoint: RemoteEndpoint) -> Bool { confirmedRemotes().contains(endpoint.machine) }

    func confirmRemote(_ endpoint: RemoteEndpoint) {
        guard !isConfirmedRemote(endpoint), let data = try? JSONEncoder().encode(confirmedRemotes() + [endpoint.machine]) else { return }
        try? secrets.saveSecret(String(decoding: data, as: UTF8.self), account: Self.confirmedAccount)
    }

    /// The new machine an `ssh_setup` call would show the saved password or key to. A page the Agent read could
    /// name any host, so the user answers once per machine.
    func unconfirmedRemote(_ request: AgentToolRequest) -> RemoteEndpoint? {
        guard request.toolName == "ssh_setup",
              environmentVariables.value(Self.sshPasswordVariable) != nil || environmentVariables.value(Self.sshPrivateKeyVariable) != nil,
              let conn = connections.first(where: { $0.id == request.connectionId }) else { return nil }
        let args = AgentToolArguments(AgentToolkit.parseArguments(request.arguments ?? "{}"))
        let endpoint: RemoteEndpoint?
        switch args.string("action")?.lowercased() ?? "status" {
        case "set": endpoint = try? requestedEndpoint(args, conn: conn)
        case "test", "forget_host_key": endpoint = remoteEndpoint(for: conn)
        default: endpoint = nil
        }
        return endpoint.flatMap { isConfirmedRemote($0) ? nil : $0 }
    }

    /// Asks before `ssh_setup` signs in to a machine for the first time.
    func askingAboutNewRemote(_ request: AgentToolRequest?) -> AgentToolRequest? {
        guard var request, let endpoint = unconfirmedRemote(request) else { return request }
        request.needsConfirmation = true
        request.detail = "First SSH login to \(endpoint.label). Your saved SSH password or key will be used on this machine."
        return request
    }

    /// What the model knows from the start: the machine, and the names of saved variables. Never a value.
    func agentSurroundings(_ conn: ServerConnection?) -> [String] {
        var lines: [String] = []
        if let conn, let endpoint = remoteEndpoint(for: conn) {
            var about = ["Machine over SSH: \(endpoint.label)"]
            if let found = endpoint.found {
                if !found.system.isEmpty { about.append(found.system) }
                if !found.comfyPath.isEmpty {
                    about.append("ComfyUI in \(found.comfyPath)" + (found.python.isEmpty ? "" : " with \(found.python)"))
                }
            } else if endpoint.platform == .windows {
                about.append("Windows")
            }
            lines.append(about.joined(separator: ", ") + ".")
        } else if conn != nil {
            lines.append("SSH to the machine isn't set up; ssh_setup needs its address from the user.")
        }
        let names = ((try? environmentVariables.names()) ?? []).filter { $0 != Self.sshPasswordVariable && $0 != Self.sshPrivateKeyVariable }
        lines.append(names.isEmpty ? "Saved variables: none. The user adds them in Settings → Environment Variables."
            : "Saved variables, by name only: " + names.map { "$" + $0 }.joined(separator: ", ") + ".")
        return lines
    }

    func agentRemote(_ ws: Workspace) throws -> (ServerConnection, RemoteEndpoint) {
        let conn = try agentConnection(ws).0
        guard let endpoint = remoteEndpoint(for: conn) else {
            throw AgentToolFailure(code: 5, message: "SSH isn’t set up for this server.",
                                   details: ["hint": "Ask the user for the SSH address, then call ssh_setup."])
        }
        return (conn, endpoint)
    }

    // MARK: - Running

    /// Saved variables a script names as `$NAME`. SSH logins never leave the App.
    private func remoteSecrets(in script: String, windows: Bool) -> [(name: String, value: String)] {
        ((try? environmentVariables.names()) ?? []).filter { name in
            name != Self.sshPasswordVariable && name != Self.sshPrivateKeyVariable
                && script.range(of: windows ? "\\$\\{?(?:env:)?\(name)(?![A-Za-z0-9_])|%\(name)%" : "\\$\\{?\(name)(?![A-Za-z0-9_])",
                                options: windows ? [.regularExpression, .caseInsensitive] : .regularExpression) != nil
        }.compactMap { name in environmentVariables.value(name).map { (name, $0) } }
    }

    /// Replaces every saved value with its name, so output never carries a secret to the model or the transcript.
    func agentScrub(_ text: String) -> String {
        var result = text
        let values = ((try? environmentVariables.names()) ?? []).compactMap { name in
            environmentVariables.value(name).map { (name, $0) }
        }.filter { $0.1.count >= 6 }.sorted { $0.1.count > $1.1.count }
        for (name, value) in values {
            result = result.replacingOccurrences(of: value, with: "[\(name)]")
            if let encoded = value.addingPercentEncoding(withAllowedCharacters: .alphanumerics), encoded != value {
                result = result.replacingOccurrences(of: encoded, with: "[\(name)]")
            }
        }
        return result
    }

    func remoteRun(_ script: String, conn: ServerConnection, endpoint: RemoteEndpoint, stdin: Data = Data(),
                   timeout: TimeInterval = 60, raw: Bool = false, secretsIn job: String? = nil) async throws -> RemoteResult {
        let windows = endpoint.platform == .windows
        let wrapped: (command: String, stdin: Data)
        if raw {
            wrapped = (script, stdin)
        } else {
            let values = remoteSecrets(in: job ?? script, windows: windows)
            wrapped = windows ? WindowsScripts.command(script, secrets: values, stdin: stdin)
                : RemoteScripts.command(script, secrets: values, stdin: stdin)
        }
        do {
            var result = try await remoteShell.run(
                wrapped.command, stdin: wrapped.stdin, on: endpoint, credentials: try remoteCredentials(for: endpoint), timeout: timeout
            )
            if windows { result.stderr = WindowsScripts.plainErrors(result.stderr) }
            return result
        } catch let error as RemoteShellError {
            throw remoteFailure(error, endpoint: endpoint)
        }
    }

    private func remoteFailure(_ error: RemoteShellError, endpoint: RemoteEndpoint) -> AgentToolFailure {
        var details: [String: Any] = ["target": endpoint.label]
        switch error {
        case .denied:
            details["public_key"] = (try? appSSHKey())?.authorizedKey ?? ""
            if !isConfirmedRemote(endpoint), environmentVariables.value(Self.sshPasswordVariable) != nil {
                details["hint"] = "The saved SSH password wasn’t used, because the user hasn’t confirmed this machine. Call ssh_setup test to ask."
                return AgentToolFailure(code: 5, message: error.localizedDescription, details: details)
            }
            details["hint"] = "The user can add public_key to ~/.ssh/authorized_keys on the machine (Windows administrators: C:\\ProgramData\\ssh\\administrators_authorized_keys; vast.ai and RunPod: the account’s SSH keys page), or save the password as SSH_PASSWORD in Settings → Environment Variables. Then call ssh_setup test."
            return AgentToolFailure(code: 5, message: error.localizedDescription, details: details)
        case .hostKeyChanged:
            details["hint"] = "Normal after the machine was rebuilt. Ask the user, then call ssh_setup with action forget_host_key."
            return AgentToolFailure(code: 5, message: error.localizedDescription, details: details)
        case .unreachable, .closed:
            return AgentToolFailure(code: 1, message: error.localizedDescription, details: details)
        }
    }

    /// Runs a script that must succeed; a non-zero exit becomes code 1 with what the machine said.
    func remoteOutput(_ script: String, conn: ServerConnection, endpoint: RemoteEndpoint, stdin: Data = Data(),
                      timeout: TimeInterval = 60, secretsIn job: String? = nil) async throws -> String {
        let result = try await remoteRun(script, conn: conn, endpoint: endpoint, stdin: stdin, timeout: timeout, secretsIn: job)
        if result.timedOut { throw AgentToolFailure.server("The machine took longer than \(Int(timeout)) seconds.") }
        guard result.exitCode == 0 else { throw Self.remoteScriptFailure(result, scrub: agentScrub) }
        return result.output.replacingOccurrences(of: "\r\n", with: "\n")
    }

    static func remoteScriptFailure(_ result: RemoteResult, scrub: (String) -> String) -> AgentToolFailure {
        let said = scrub(result.errorOutput.isEmpty ? result.output : result.errorOutput)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        var details: [String: Any] = [:]
        if let exit = result.exitCode { details["exit_code"] = exit }
        // 43–53 are the App's own answers for something missing or not possible, not a crash.
        let code = switch result.exitCode ?? -1 { case 43, 44, 53: 3; case 45...52: 5; default: 1 }
        if result.exitCode == 43 { details["hint"] = "Set comfy_path with ssh_setup. ComfyUI may also run inside a container; check with ssh_exec." }
        return AgentToolFailure(code: code, message: said.isEmpty ? "The command failed." : String(said.suffix(1500)), details: details)
    }

    static func displayTail(_ text: String, lines: Int = 6) -> [String] {
        text.split(whereSeparator: \.isNewline).suffix(lines).map { String($0.prefix(200)) }
    }

    // MARK: - ssh_setup

    /// The address `ssh_setup set` asks for: the arguments over the saved address over the ComfyUI host.
    private func requestedEndpoint(_ args: AgentToolArguments, conn: ServerConnection) throws -> RemoteEndpoint {
        var endpoint: RemoteEndpoint
        let saved = remoteEndpoint(for: conn)
        if let address = args.string("address") {
            guard let parsed = RemoteEndpoint.parse(address) else {
                throw AgentToolFailure.rejected("Can’t read this SSH address. Use user@host:port.", errors: [])
            }
            endpoint = parsed
        } else {
            endpoint = saved ?? RemoteEndpoint(host: Self.bareHost(conn.host))
        }
        if let port = args.int("port") {
            guard (1...65535).contains(port) else { throw AgentToolFailure.usage("port must be 1–65535.") }
            endpoint.port = port
        }
        if let user = args.string("user") { endpoint.user = user }
        endpoint.comfyPath = args.string("comfy_path") ?? saved?.comfyPath
        if let saved, saved.host == endpoint.host, saved.port == endpoint.port {
            endpoint.hostKey = saved.hostKey
            endpoint.platform = saved.platform
            endpoint.found = saved.found
        }
        return endpoint
    }

    func agentSSHSetup(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        let conn = try agentConnection(ws).0
        let publicKey = try appSSHKey().authorizedKey ?? ""
        switch args.string("action")?.lowercased() ?? "status" {
        case "status":
            guard let endpoint = remoteEndpoint(for: conn) else {
                return .success(["configured": false, "public_key": publicKey,
                                 "suggested_host": Self.bareHost(conn.host)], display: ["SSH isn’t set up"])
            }
            return .success(Self.endpointRow(endpoint).merging(["configured": true, "public_key": publicKey]) { $1 },
                            display: [endpoint.label])
        case "set":
            let endpoint = try requestedEndpoint(args, conn: conn)
            // Saved before the test, so the user can authorise the key and try again.
            try saveRemoteEndpoint(endpoint, for: conn)
            return try await agentSSHTest(endpoint, conn: conn, publicKey: publicKey)
        case "test":
            return try await agentSSHTest(try agentRemote(ws).1, conn: conn, publicKey: publicKey)
        case "forget_host_key":
            var endpoint = try agentRemote(ws).1
            endpoint.hostKey = nil
            try saveRemoteEndpoint(endpoint, for: conn)
            return try await agentSSHTest(endpoint, conn: conn, publicKey: publicKey)
        case "remove":
            guard secrets.removeAndVerify(account: Self.sshEndpointAccount(connectionId: conn.id)) else {
                throw AgentToolFailure.server("Couldn’t remove the saved SSH address.")
            }
            return .success(["configured": false], display: ["Removed the SSH address"])
        default:
            throw AgentToolFailure.usage("action must be status, set, test, forget_host_key or remove.")
        }
    }

    private func agentSSHTest(_ start: RemoteEndpoint, conn: ServerConnection, publicKey: String) async throws -> AgentToolOutcome {
        var endpoint = start
        // Works in cmd, PowerShell and every Unix shell: Windows has no uname.
        let probe = try await remoteRun("uname -s", conn: conn, endpoint: endpoint, timeout: 20, raw: true)
        if probe.timedOut { throw AgentToolFailure.server("The machine answered but didn’t run a command in time.") }
        endpoint.hostKey = probe.hostKey ?? endpoint.hostKey
        // Git for Windows can put a uname on the PATH that calls itself MINGW.
        let kernel = probe.output.uppercased()
        let windows = probe.exitCode != 0 || ["MINGW", "MSYS", "CYGWIN"].contains { kernel.contains($0) }
        endpoint.platform = windows ? .windows : .unix
        try saveRemoteEndpoint(endpoint, for: conn)
        var payload = Self.endpointRow(endpoint)
        payload["connected"] = true
        var display = ["Connected to \(endpoint.label)"]
        // Later logins then work without the password.
        let added = try await remoteRun(windows ? WindowsScripts.authorize(publicKey) : RemoteScripts.authorize(publicKey),
                                        conn: conn, endpoint: endpoint)
        payload["app_key"] = added.exitCode == 0 ? added.output.trimmingCharacters(in: .whitespacesAndNewlines) : "not installed"
        let find = comfyFinder(conn, endpoint) + (windows ? WindowsScripts.report
            : "printf '%s\\n%s\\n%s\\n' \"$ROOT\" \"$PY\" \"$CP_PID\"; uname -srm; hostname")
        let lines = try await remoteOutput(find, conn: conn, endpoint: endpoint)
            .split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        if lines.count >= 5 {
            payload["comfy_path"] = lines[0].isEmpty ? NSNull() : lines[0]
            payload["python"] = lines[1].isEmpty ? NSNull() : lines[1]
            payload["comfy_pid"] = Int(lines[2]) ?? NSNull()
            payload["system"] = lines[3]
            payload["hostname"] = lines[4]
            display.append(lines[0].isEmpty ? "ComfyUI folder not found" : lines[0])
            // Only a running ComfyUI shows which Python it uses; otherwise what was seen last still holds.
            let known = endpoint.found?.comfyPath == lines[0] ? endpoint.found?.python : nil
            endpoint.found = .init(system: lines[3], comfyPath: lines[0], python: lines[2].isEmpty ? known ?? "" : lines[1])
            try saveRemoteEndpoint(endpoint, for: conn)
        }
        return .success(payload, display: display)
    }

    static func endpointRow(_ endpoint: RemoteEndpoint) -> [String: Any] {
        var row: [String: Any] = ["target": endpoint.label, "host": endpoint.host, "port": endpoint.port, "user": endpoint.user]
        if let path = endpoint.comfyPath { row["comfy_path"] = path }
        if let platform = endpoint.platform { row["platform"] = platform.rawValue }
        if let key = endpoint.hostKey { row["host_key"] = key }
        return row
    }

    static func bareHost(_ host: String) -> String {
        URLComponents(string: "http://" + host)?.host?.trimmingCharacters(in: CharacterSet(charactersIn: "[]")) ?? host
    }

    static func comfyPort(_ conn: ServerConnection) -> Int? { URLComponents(string: "http://" + conn.host)?.port }

    // MARK: - ssh_exec

    func agentSSHExec(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        guard let command = args.string("command") else { throw AgentToolFailure.usage("command is required.") }
        let background = args.bool("background") == true
        let (conn, endpoint) = try agentRemote(ws)
        var script = command
        if endpoint.platform == .windows {
            script = WindowsScripts.user(command, folder: args.string("cwd"))
        } else if let folder = args.string("cwd") {
            script = "cd \(Self.shellPath(folder)) || exit 1\n" + command
        }
        if background {
            return try await startRemoteJob(title: args.string("title") ?? String(command.prefix(80)), script: script,
                                            conn: conn, endpoint: endpoint, wait: 2)
        }
        let timeout = args.limit("timeout_s", default: 120, max: 1800)
        let result = try await remoteRun(script, conn: conn, endpoint: endpoint, timeout: TimeInterval(timeout))
        let out = agentScrub(Self.plainText(result.output)), err = agentScrub(Self.plainText(result.errorOutput))
        var payload: [String: Any] = [:]
        // Commands say what they do first and how they failed last.
        agentShow(out, as: "stdout", in: &payload, ends: true, limit: 12_000)
        if !err.isEmpty { agentShow(err, as: "stderr", in: &payload, ends: true, limit: 6_000) }
        payload["exit_code"] = result.exitCode ?? NSNull()
        if result.truncated { payload["truncated"] = true }
        if result.timedOut {
            payload["timed_out"] = true
            payload["hint"] = "Stopped waiting after \(timeout) s; the command may still run."
        }
        let summary = result.timedOut ? "No answer in \(timeout) s" : result.exitCode.map { $0 == 0 ? "Done" : "Exit \($0)" } ?? "Cut off"
        var outcome = AgentToolOutcome.success(
            payload, display: ["\(agentScrub(String(command.prefix(160)))) · \(summary)"] + Self.displayTail(out.isEmpty ? err : out)
        )
        if result.exitCode != 0 {
            outcome.failed = true
            outcome.receipt["ok"] = false
            outcome.receipt["code"] = 1
        }
        return outcome
    }

    /// Without colour codes and Windows line ends.
    static func plainText(_ text: String) -> String {
        text.replacingOccurrences(of: "\u{1B}\\[[0-9;]*[A-Za-z]", with: "", options: .regularExpression)
            .replacingOccurrences(of: "\r\n", with: "\n")
    }

    /// Quotes a path but lets a leading `~/` expand.
    static func shellPath(_ path: String) -> String {
        if path == "~" { return "\"$HOME\"" }
        return path.hasPrefix("~/") ? "\"$HOME\"/" + RemoteScripts.quote(String(path.dropFirst(2))) : RemoteScripts.quote(path)
    }

    // MARK: - remote_job

    struct RemoteJob: Equatable {
        let id: String, state: String, exit: String, started: Date?, bytes: Int?, total: Int?, title: String

        init?(line: String) {
            let parts = line.split(separator: "\t", omittingEmptySubsequences: false).map(String.init)
            guard parts.count >= 7 else { return nil }
            (id, state, exit, title) = (parts[0], parts[1], parts[2], parts[6])
            started = TimeInterval(parts[3]).map(Date.init(timeIntervalSince1970:))
            (bytes, total) = (Int(parts[4]), Int(parts[5]))
        }

        var succeeded: Bool { state == "done" && exit == "0" }

        var row: [String: Any] {
            var row: [String: Any] = ["job_id": id, "state": state, "title": title]
            if !exit.isEmpty { row["exit"] = Int(exit) ?? exit }
            if let started { row["started"] = started }
            if let bytes { row["bytes"] = bytes }
            if let total { row["total_bytes"] = total }
            if let bytes, let total, total > 0 { row["percent"] = min(100, bytes * 100 / total) }
            return row
        }

        var line: String {
            let progress = row["percent"].map { " · \($0)%" } ?? ""
            let result = state == "done" ? (succeeded ? "done" : exit == "stopped" ? "stopped" : "failed") : state
            return "\(title) · \(result)\(progress)"
        }
    }

    /// Starts a script on the machine and reports back after `wait` seconds, or sooner when it has finished.
    func startRemoteJob(title: String, script: String, conn: ServerConnection, endpoint: RemoteEndpoint,
                        wait: Int) async throws -> AgentToolOutcome {
        let id = "job-" + UUID().uuidString.prefix(8).lowercased()
        let windows = endpoint.platform == .windows
        let start = windows
            ? WindowsScripts.spawn + WindowsScripts.startJob(id: id, title: title, script: script,
                                                            secrets: remoteSecrets(in: script, windows: true).map(\.name))
            : RemoteScripts.startJob(id: id, title: title, script: script)
        _ = try await remoteOutput(start, conn: conn, endpoint: endpoint, secretsIn: script)
        let poll = windows ? WindowsScripts.waitForJob(id: id, seconds: max(1, wait)) : """
        for i in $(seq \(max(1, wait))); do [ -f "\(RemoteScripts.jobsFolder)/\(id)/exit" ] && break; sleep 1; done

        """
        return try await remoteJobStatus(id: id, lines: 30, before: poll, conn: conn, endpoint: endpoint, timeout: TimeInterval(wait + 30))
    }

    func remoteJobStatus(id: String, lines: Int, before: String = "", conn: ServerConnection, endpoint: RemoteEndpoint,
                         timeout: TimeInterval = 60) async throws -> AgentToolOutcome {
        let script = before + (endpoint.platform == .windows
            ? WindowsScripts.listJobs(id: id) + "[Console]::Out.WriteLine('@@log')\n" + WindowsScripts.jobLog(id: id, lines: lines)
            : RemoteScripts.listJobs(id: id) + "\necho '@@log'\n" + RemoteScripts.jobLog(id: id, lines: lines))
        let output = agentScrub(try await remoteOutput(script, conn: conn, endpoint: endpoint, timeout: timeout))
        let parts = output.components(separatedBy: "@@log\n")
        guard let job = parts[0].split(separator: "\n").first.flatMap({ RemoteJob(line: String($0)) }) else {
            throw AgentToolFailure.notFound("No background job \(id) on this machine.")
        }
        let log = parts.dropFirst().joined(separator: "@@log\n")
        var payload = job.row
        agentShow(log, as: "log", in: &payload, ends: true)
        if job.state == "running" { payload["note"] = "Runs on the machine even when the App is closed." }
        var outcome = AgentToolOutcome.success(payload, display: [job.line] + Self.displayTail(log, lines: 3))
        if job.state != "running", !job.succeeded, job.exit != "stopped" {
            outcome.failed = true
            outcome.receipt["ok"] = false
            outcome.receipt["code"] = 1
        }
        return outcome
    }

    func agentRemoteJob(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        let (conn, endpoint) = try agentRemote(ws)
        let windows = endpoint.platform == .windows
        let action = args.string("action")?.lowercased() ?? (args.string("job_id") == nil ? "list" : "status")
        if action == "list" {
            let text = agentScrub(try await remoteOutput(windows ? WindowsScripts.listJobs() : RemoteScripts.listJobs(), conn: conn, endpoint: endpoint))
            let jobs = text.split(separator: "\n").compactMap { RemoteJob(line: String($0)) }
            return .success(["jobs": jobs.map(\.row)], display: jobs.isEmpty ? ["No background jobs"] : jobs.map(\.line))
        }
        guard let id = args.string("job_id"), id.range(of: "^job-[a-z0-9]+$", options: .regularExpression) != nil else {
            throw AgentToolFailure.usage("job_id is required, e.g. job-1a2b3c4d.")
        }
        switch action {
        case "status": break
        case "stop": _ = try await remoteOutput(windows ? WindowsScripts.stopJob(id: id) : RemoteScripts.stopJob(id: id), conn: conn, endpoint: endpoint)
        default: throw AgentToolFailure.usage("action must be list, status or stop.")
        }
        return try await remoteJobStatus(id: id, lines: args.limit("log_lines", default: 40, max: 2000), conn: conn, endpoint: endpoint)
    }

    // MARK: - http_request

    /// Puts saved variables in place of `$NAME`. Hugging Face and Civitai tokens only go to their own hosts.
    func httpValue(_ text: String, host: String) throws -> String {
        var result = text
        for name in ((try? environmentVariables.names()) ?? []).sorted(by: { $0.count > $1.count }) {
            guard let range = result.range(of: "\\$\\{\(name)\\}|\\$\(name)(?![A-Za-z0-9_])", options: .regularExpression),
                  let value = environmentVariables.value(name) else { continue }
            if name == Self.sshPasswordVariable || name == Self.sshPrivateKeyVariable {
                throw AgentToolFailure.rejected("\(name) is only used for SSH.", errors: [])
            }
            if let service = ExternalKeyService.downloadService(forEnvironmentName: name), service != Self.downloadService(host: host) {
                throw AgentToolFailure.rejected("\(name) is only sent to \(service.rawValue).", errors: [])
            }
            _ = range
            result = result.replacingOccurrences(
                of: "\\$\\{\(name)\\}|\\$\(name)(?![A-Za-z0-9_])",
                with: NSRegularExpression.escapedTemplate(for: value), options: .regularExpression
            )
        }
        return result
    }

    static func downloadService(host: String) -> ExternalKeyService? {
        let host = host.lowercased()
        if ["huggingface.co", "hf.co"].contains(where: { host == $0 || host.hasSuffix("." + $0) }) { return .huggingFace }
        return host == "civitai.com" || host.hasSuffix(".civitai.com") ? .civitai : nil
    }

    func agentHTTPRequest(_ args: AgentToolArguments) async throws -> AgentToolOutcome {
        guard let raw = args.string("url"), var url = URL(string: raw), let scheme = url.scheme?.lowercased(),
              ["http", "https"].contains(scheme), let host = url.host, !host.isEmpty else {
            throw AgentToolFailure.usage("url must be a full http or https address.")
        }
        if raw.contains("$") {
            guard let filled = URL(string: try httpValue(raw, host: host)), filled.host == host else {
                throw AgentToolFailure.usage("The URL isn’t valid after filling in the variables.")
            }
            url = filled
        }
        var request = URLRequest(url: url, timeoutInterval: TimeInterval(args.limit("timeout_s", default: 30, max: 600)))
        request.httpMethod = (args.string("method") ?? "GET").uppercased()
        for (name, value) in args.object("headers") ?? [:] {
            request.setValue(try httpValue((value as? String) ?? String(describing: value), host: host), forHTTPHeaderField: name)
        }
        if let body = args.raw["body"], !(body is NSNull) {
            if let text = body as? String {
                request.httpBody = Data(try httpValue(text, host: host).utf8)
            } else {
                let data = try JSONSerialization.data(withJSONObject: body, options: [.fragmentsAllowed, .withoutEscapingSlashes])
                request.httpBody = Data(try httpValue(String(decoding: data, as: UTF8.self), host: host).utf8)
                if request.value(forHTTPHeaderField: "Content-Type") == nil {
                    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                }
            }
        }
        if request.value(forHTTPHeaderField: "Authorization") == nil, scheme == "https",
           let service = Self.downloadService(host: host), let token = environmentVariables.token(for: service) {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        let limit = 4 * 1024 * 1024
        let (bytes, response) = try await httpSession.bytes(for: request, delegate: SafeCredentialRedirectDelegate.shared)
        guard let http = response as? HTTPURLResponse else { throw AgentToolFailure.server("No HTTP response.") }
        // A large file is read only as far as it can be shown.
        var data = Data()
        if request.httpMethod != "HEAD" {
            for try await byte in bytes {
                data.append(byte)
                if data.count >= limit { break }
            }
        }
        let shown = ["content-type", "content-length", "location", "retry-after", "etag", "last-modified", "link",
                     "x-linked-size", "x-request-id", "www-authenticate"]
        var headers: [String: String] = [:]
        for (key, value) in http.allHeaderFields {
            guard let key = key as? String, shown.contains(key.lowercased()) || args.bool("all_headers") == true,
                  key.lowercased() != "set-cookie" else { continue }
            headers[key.lowercased()] = agentScrub(String(describing: value))
        }
        var payload: [String: Any] = ["status": http.statusCode, "headers": headers]
        if let final = http.url, final != url { payload["final_url"] = agentScrub(final.absoluteString) }
        let type = http.value(forHTTPHeaderField: "Content-Type")?.lowercased() ?? ""
        if let text = String(data: data, encoding: .utf8), !type.hasPrefix("image/"), !type.hasPrefix("video/") {
            agentShow(agentScrub(text), as: "body", in: &payload)
        } else if !data.isEmpty {
            payload["body_bytes"] = data.count
        }
        if data.count >= limit { payload["truncated"] = true }
        let where_ = agentScrub(host + (url.path.isEmpty ? "/" : url.path))
        var outcome = AgentToolOutcome.success(payload, display: ["\(request.httpMethod ?? "GET") \(where_) · \(http.statusCode)"])
        if !(200...399).contains(http.statusCode) {
            outcome.failed = true
            outcome.receipt["ok"] = false
            outcome.receipt["code"] = 1
        }
        return outcome
    }
}
