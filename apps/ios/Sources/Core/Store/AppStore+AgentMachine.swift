import Foundation

/// Everyday work on the machine behind a server: health, logs, restart, files, models and custom nodes.
extension AppStore {
    func comfyFinder(_ conn: ServerConnection, _ endpoint: RemoteEndpoint) -> String {
        if endpoint.platform == .windows {
            return WindowsScripts.findComfy(port: Self.comfyPort(conn), savedPath: endpoint.comfyPath)
        }
        return RemoteScripts.findComfy(port: Self.comfyPort(conn), savedPath: endpoint.comfyPath)
    }

    // MARK: - machine_status

    func agentMachineStatus(ws: Workspace) async throws -> AgentToolOutcome {
        let (conn, endpoint) = try agentRemote(ws)
        let text = agentScrub(try await remoteOutput(
            endpoint.platform == .windows ? WindowsScripts.machineStatus : RemoteScripts.machineStatus, conn: conn, endpoint: endpoint
        ))
        let payload = Self.machineReport(text)
        var display = [endpoint.label]
        for gpu in payload["gpus"] as? [[String: Any]] ?? [] {
            display.append("\(gpu["name"] ?? "GPU") · \(gpu["utilization_percent"] ?? 0)% · VRAM \(gpu["memory_used_mb"] ?? 0) / \(gpu["memory_total_mb"] ?? 0) MB")
        }
        if let memory = payload["memory"] as? [String: Any], let total = memory["total_gb"] {
            display.append(memory["available_gb"].map { "Memory \($0) GB free of \(total) GB" } ?? "Memory \(total) GB")
        }
        for disk in (payload["disks"] as? [[String: Any]] ?? []).prefix(4) {
            display.append("Disk \(disk["mount"] ?? "/") · \(disk["free_gb"] ?? 0) GB free of \(disk["total_gb"] ?? 0) GB")
        }
        return .success(payload, display: display)
    }

    static func machineReport(_ text: String) -> [String: Any] {
        let parts = RemoteScripts.sections(text)
        func gigabytes(_ kilobytes: Double) -> Double { (kilobytes / 1_048_576 * 10).rounded() / 10 }
        func fields(_ line: String) -> [String] { line.components(separatedBy: ", ").map { $0.trimmingCharacters(in: .whitespaces) } }
        var report: [String: Any] = [:]
        if let os = parts["os"] { report["system"] = os.joined(separator: " · ") }
        if let host = parts["host"]?.first { report["hostname"] = host }
        if let load = parts["load"], load.count >= 2 {
            report["load_average"] = load[0].split(separator: " ").prefix(3).compactMap { Double($0) }
            report["cpu_count"] = Int(load[1]) ?? NSNull()
            if load.count > 2 { report["uptime"] = load[2].trimmingCharacters(in: .whitespaces) }
        }
        // Windows has a momentary percentage instead of a load average.
        if let cpu = parts["cpu"], cpu.count >= 2 {
            report["cpu_percent"] = Int(cpu[0]) ?? NSNull()
            report["cpu_count"] = Int(cpu[1]) ?? NSNull()
            if cpu.count > 2 { report["uptime"] = cpu[2] }
        }
        var memory: [String: Any] = [:]
        let names = ["MemTotal:": "total_gb", "MemAvailable:": "available_gb", "SwapTotal:": "swap_total_gb", "SwapFree:": "swap_free_gb"]
        for line in parts["mem"] ?? [] {
            let words = line.split(separator: " ").map(String.init)
            if words.count >= 2, let name = names[words[0]], let value = Double(words[1]) { memory[name] = gigabytes(value) }
        }
        report["memory"] = memory
        var seen = Set<String>()
        report["disks"] = (parts["disk"] ?? []).compactMap { line -> [String: Any]? in
            let words = line.split(separator: " ", maxSplits: 5, omittingEmptySubsequences: true).map(String.init)
            guard words.count == 6, let total = Double(words[1]), let free = Double(words[3]), total > 0,
                  seen.insert(words[0] + words[1]).inserted else { return nil }
            return ["mount": words[5].trimmingCharacters(in: .whitespaces), "total_gb": gigabytes(total),
                    "free_gb": gigabytes(free), "used": words[4]]
        }
        report["gpus"] = (parts["gpu"] ?? []).compactMap { line -> [String: Any]? in
            let words = fields(line)
            guard words.count >= 8 else { return nil }
            var row: [String: Any] = ["index": Int(words[0]) ?? 0, "name": words[1], "driver": words[7]]
            for (index, name) in [(2, "utilization_percent"), (3, "memory_used_mb"), (4, "memory_total_mb"), (5, "temperature_c"), (6, "power_w")] {
                if let value = Double(words[index]) { row[name] = Int(value) }
            }
            return row
        }
        report["gpu_processes"] = (parts["gpuproc"] ?? []).compactMap { line -> [String: Any]? in
            let words = fields(line)
            guard words.count >= 3, let pid = Int(words[0]) else { return nil }
            return ["pid": pid, "memory_mb": Int(words[1]) ?? NSNull(), "name": words[2]]
        }
        report["top_processes"] = (parts["proc"] ?? []).compactMap { line -> [String: Any]? in
            let words = line.split(separator: " ", maxSplits: 4, omittingEmptySubsequences: true).map(String.init)
            guard words.count == 5, let pid = Int(words[0]) else { return nil }
            return ["pid": pid, "cpu_percent": Double(words[1]) ?? 0, "memory_percent": Double(words[2]) ?? 0,
                    "running_for": words[3], "command": words[4]]
        }
        return report
    }

    // MARK: - comfy_logs

    func agentComfyLogs(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        let (conn, tok) = try agentConnection(ws)
        let limit = args.limit("lines", default: 200, max: 5000)
        let filter = args.string("filter")
        var source = "ComfyUI", lines: [String] = []
        // ComfyUI keeps its latest output in memory, so most servers need no SSH here.
        if let response = try? await comfyClient.rawRequest(connection: conn, token: tok, path: "/internal/logs/raw", timeout: 10),
           (200...299).contains(response.status), let entries = (response.json as? [String: Any])?["entries"] as? [[String: Any]], !entries.isEmpty {
            lines = Self.logLines(entries.compactMap { $0["m"] as? String }.joined())
        } else {
            guard let endpoint = remoteEndpoint(for: conn) else {
                throw AgentToolFailure.unavailable("This server doesn’t share its log over HTTP. Set up SSH with ssh_setup to read the log file.")
            }
            let count = filter == nil ? limit : 20_000
            let text = try await remoteOutput(
                comfyFinder(conn, endpoint) + (endpoint.platform == .windows ? WindowsScripts.comfyLog(lines: count) : RemoteScripts.comfyLog(lines: count)),
                conn: conn, endpoint: endpoint
            )
            lines = Self.logLines(text)
            if !lines.isEmpty { source = lines.removeFirst() }
        }
        if let filter { lines = lines.filter { $0.localizedCaseInsensitiveContains(filter) } }
        let shown = agentScrub(lines.suffix(limit).joined(separator: "\n"))
        var payload: [String: Any] = ["source": source, "matching_lines": lines.count]
        agentShow(shown, as: "log", in: &payload, ends: true)
        return .success(payload, display: ["\(min(lines.count, limit)) lines from \(source)"] + Self.displayTail(shown, lines: 4))
    }

    /// Progress bars rewrite one line with carriage returns; only the last state counts.
    static func logLines(_ text: String) -> [String] {
        text.replacingOccurrences(of: "\u{1B}\\[[0-9;]*[A-Za-z]", with: "", options: .regularExpression)
            .replacingOccurrences(of: "\r\n", with: "\n")
            .components(separatedBy: "\n")
            .map { $0.components(separatedBy: "\r").last { !$0.trimmingCharacters(in: .whitespaces).isEmpty } ?? "" }
            .filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    }

    // MARK: - comfy_restart

    func agentComfyRestart(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        let (conn, tok) = try agentConnection(ws)
        if args.bool("force") != true, let queue = try? await comfyClient.rawRequest(connection: conn, token: tok, path: "/queue", timeout: 10),
           let json = queue.json as? [String: Any] {
            let running = (json["queue_running"] as? [Any])?.count ?? 0, pending = (json["queue_pending"] as? [Any])?.count ?? 0
            if running + pending > 0 {
                throw AgentToolFailure(code: 5, message: "A restart would lose \(running) running and \(pending) waiting runs.",
                                       details: ["running": running, "pending": pending, "hint": "Ask the user, then pass force."])
            }
        }
        var method = "ComfyUI-Manager"
        if try await !restartThroughManager(conn, token: tok) {
            guard let endpoint = remoteEndpoint(for: conn) else {
                throw AgentToolFailure.unavailable("ComfyUI-Manager can’t restart this server. Set up SSH with ssh_setup, or restart it on the machine.")
            }
            method = try await remoteOutput(
                comfyFinder(conn, endpoint) + (endpoint.platform == .windows ? WindowsScripts.restart : RemoteScripts.restart),
                conn: conn, endpoint: endpoint, timeout: 90
            )
                .trimmingCharacters(in: .whitespacesAndNewlines)
        }
        let started = Date()
        var back = false
        for _ in 0..<args.limit("wait_s", default: 90, max: 900) / 3 {
            try await Task.sleep(for: restartPollInterval)
            if (try? await comfyClient.checkSystemStats(connection: conn, token: tok)) != nil { back = true; break }
        }
        guard back else {
            throw AgentToolFailure(code: 1, message: "Restarted, but ComfyUI isn’t answering yet.",
                                   details: ["method": method, "hint": "Custom nodes can take minutes to load."])
        }
        markConnectionReachable(conn.id, revision: conn.revision)
        nodeClassSchemasByConnection[conn.id] = nil
        await refreshObjectInfo(for: conn.id)
        let seconds = Int(Date().timeIntervalSince(started))
        return .success(["method": method, "ready_after_s": seconds], display: ["ComfyUI is back after \(seconds) s"])
    }

    /// Manager moved its route and method between versions. A dropped connection means the server went down as asked.
    private func restartThroughManager(_ conn: ServerConnection, token: String?) async throws -> Bool {
        // A server that is already down can't restart itself, and its silence proves nothing.
        guard (try? await comfyClient.checkSystemStats(connection: conn, token: token)) != nil else { return false }
        for (method, path) in [("GET", "/v2/manager/reboot"), ("GET", "/manager/reboot"), ("POST", "/v2/manager/reboot"), ("POST", "/manager/reboot")] {
            do {
                let response = try await comfyClient.rawRequest(connection: conn, token: token, method: method, path: path, timeout: 15)
                if (200...299).contains(response.status) { return true }
                if response.status == 403 { return false }
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                // An older Manager replaces the process before it answers.
                return (try? await comfyClient.checkSystemStats(connection: conn, token: token)) == nil
                    || (error as? URLError)?.code == .networkConnectionLost
            }
        }
        return false
    }

    // MARK: - remote_file

    func agentRemoteFile(_ args: AgentToolArguments, ws: Workspace, conversation: AgentConversation) async throws -> AgentToolOutcome {
        let (conn, endpoint) = try agentRemote(ws)
        guard let path = args.string("path") else { throw AgentToolFailure.usage("path is required.") }
        // Relative paths start at the ComfyUI folder: models/loras, custom_nodes, output.
        let windows = endpoint.platform == .windows
        let absolute = windows ? WindowsScripts.isAbsolute(path) : path.hasPrefix("/") || path.hasPrefix("~")
        let prefix = absolute ? "" : comfyFinder(conn, endpoint) + (windows ? WindowsScripts.requireRoot : RemoteScripts.requireRoot)
        let target = windows ? (absolute ? WindowsScripts.path(path) : "(Join-Path $BASE \(WindowsScripts.quote(path)))")
            : (absolute ? Self.shellPath(path) : "\"$ROOT\"/" + RemoteScripts.quote(path))
        switch args.string("action")?.lowercased() ?? "list" {
        case "list":
            let limit = args.limit("limit", default: 200, max: 2000)
            let script = prefix + (windows ? WindowsScripts.list(target: target, limit: limit) : """
            P=\(target); [ -e "$P" ] || { echo "No such path: $P" >&2; exit 53; }
            echo "$P"; ls -lAhL "$P" 2>/dev/null | grep -v '^total ' > /tmp/.cp-ls.$$; wc -l < /tmp/.cp-ls.$$; head -\(limit) /tmp/.cp-ls.$$; rm -f /tmp/.cp-ls.$$
            """)
            var lines = agentScrub(try await remoteOutput(script, conn: conn, endpoint: endpoint)).split(separator: "\n").map(String.init)
            guard lines.count >= 2 else { throw AgentToolFailure.server("The folder couldn’t be read.") }
            let folder = lines.removeFirst(), total = Int(lines.removeFirst().trimmingCharacters(in: .whitespaces)) ?? lines.count
            return .success(["path": folder, "total": total, "entries": lines], display: ["\(folder) · \(total) items"])
        case "read":
            let limit = 1_000_000, offset = max(0, args.int("offset") ?? 0)
            let script = prefix + (windows ? WindowsScripts.read(target: target, offset: offset, limit: limit) : """
            P=\(target); [ -f "$P" ] || { echo "No such file: $P" >&2; exit 53; }
            wc -c < "$P"; tail -c +\(offset + 1) "$P" | head -c \(limit)
            """)
            let result = try await remoteRun(script, conn: conn, endpoint: endpoint)
            guard result.exitCode == 0, let split = result.stdout.firstIndex(of: 10) else {
                throw Self.remoteScriptFailure(result, scrub: agentScrub)
            }
            let size = Int(String(decoding: result.stdout[..<split], as: UTF8.self).trimmingCharacters(in: .whitespaces)) ?? 0
            let data = Data(result.stdout[result.stdout.index(after: split)...])
            guard !data.contains(0) else { throw AgentToolFailure.unavailable("\(path) isn’t a text file (\(size) bytes).") }
            var payload: [String: Any] = ["path": path, "bytes": size]
            agentShow(agentScrub(String(decoding: data, as: UTF8.self)), as: "content", in: &payload)
            if offset + data.count < size { payload["next_offset"] = offset + data.count }
            return .success(payload, display: ["\(path) · \(size) bytes"])
        case "write", "upload":
            let content: Data
            if let ref = args.string("attachment_id") {
                let attachment = try agentAttachment(ref, in: conversation)
                if let file = attachment.localFilename {
                    content = try Data(contentsOf: persistence.mediaDirectory.appendingPathComponent(file), options: .mappedIfSafe)
                } else if let text = attachment.textPreview {
                    content = Data(text.utf8)
                } else {
                    throw AgentToolFailure.unavailable("\(attachment.name) has no file to upload.")
                }
            } else if let text = args.raw["content"] as? String {
                content = Data(text.utf8)
            } else {
                throw AgentToolFailure.usage("content or attachment_id is required.")
            }
            let overwrite = args.bool("overwrite") == true
            let guardExisting = overwrite ? "" : "[ -e \"$P\" ] && { echo \"Already there: $P. Pass overwrite to replace it.\" >&2; exit 51; }\n"
            // The size check keeps a dropped connection from leaving half a file in place.
            let script = prefix + (windows ? WindowsScripts.write(target: target, bytes: content.count, overwrite: overwrite) : """
            P=\(target); [ -d "$P" ] && { echo "$P is a folder" >&2; exit 51; }
            \(guardExisting)mkdir -p "$(dirname "$P")" && cat > "$P.cp-part" || exit 1
            [ "$(wc -c < "$P.cp-part" | tr -d ' ')" = \(content.count) ] || { rm -f "$P.cp-part"; echo "The upload was cut off" >&2; exit 1; }
            if [ -e "$P" ]; then cat "$P.cp-part" > "$P" && rm -f "$P.cp-part"; else mv "$P.cp-part" "$P"; fi && echo "$P"
            """)
            let saved = try await remoteOutput(script, conn: conn, endpoint: endpoint, stdin: content, timeout: 600)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            return .success(["path": saved, "bytes": content.count], display: ["Saved \(saved) · \(content.count) bytes"])
        default:
            throw AgentToolFailure.usage("action must be list, read or write.")
        }
    }

    // MARK: - model_download

    struct ModelDownload: Equatable {
        var url: String
        var filename: String
        var folder: String?
        var tokenName: String?
        var bytes: Int?
    }

    static func isPlainName(_ name: String) -> Bool {
        !name.isEmpty && !name.hasPrefix(".") && !name.contains("/") && !name.contains("\\") && !name.contains(where: \.isNewline)
    }

    /// Civitai’s model types to ComfyUI folders.
    static let civitaiFolders = [
        "checkpoint": "checkpoints", "lora": "loras", "locon": "loras", "dora": "loras", "vae": "vae", "controlnet": "controlnet",
        "textualinversion": "embeddings", "upscaler": "upscale_models", "hypernetwork": "hypernetworks", "motionmodule": "animatediff_models",
    ]

    func resolveModelDownload(_ raw: String) async throws -> ModelDownload {
        guard let target = AgentService.modelDownloadTarget(raw) else {
            guard let url = URL(string: raw), ["http", "https"].contains(url.scheme?.lowercased() ?? ""), let host = url.host else {
                throw AgentToolFailure.usage("url must be a download link.")
            }
            if Self.downloadService(host: host) != nil {
                throw AgentToolFailure.rejected("This is a page, not a file. Use a Hugging Face file link, or a Civitai link with modelVersionId.", errors: [])
            }
            return ModelDownload(url: raw, filename: url.lastPathComponent)
        }
        let names = target.service.environmentNames
        let tokenName = names.first { environmentVariables.value($0) != nil }
        guard target.service == .civitai else {
            return ModelDownload(url: target.url.absoluteString, filename: target.url.lastPathComponent, tokenName: tokenName)
        }
        var request = URLRequest(url: target.url, timeoutInterval: 20)
        if let tokenName, let token = environmentVariables.value(tokenName) {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        let (data, response) = try await httpSession.data(for: request, delegate: SafeCredentialRedirectDelegate.shared)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200, let version = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let files = version["files"] as? [[String: Any]] else {
            throw AgentToolFailure.server("Civitai returned HTTP \(status) for this version.")
        }
        func id(_ file: [String: Any]) -> String { (file["id"] as? NSNumber)?.stringValue ?? "" }
        let picked = target.fileID.map { wanted in files.first { id($0) == wanted } }
            ?? files.first { $0["primary"] as? Bool == true } ?? files.first
        guard let file = picked, let name = file["name"] as? String else {
            throw AgentToolFailure.notFound("Civitai no longer lists this file.", candidates: files.map { "\($0["name"] ?? "") (fileId \(id($0)))" })
        }
        let type = ((version["model"] as? [String: Any])?["type"] as? String)?.lowercased() ?? ""
        // A pinned file id keeps Civitai from choosing another precision.
        return ModelDownload(
            url: "https://civitai.com/api/download/models/\(target.url.lastPathComponent)?fileId=\(id(file))", filename: name,
            folder: Self.civitaiFolders[type], tokenName: tokenName
        )
    }

    func agentModelDownload(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        guard let raw = args.string("url") else { throw AgentToolFailure.usage("url is required.") }
        let (conn, endpoint) = try agentRemote(ws)
        let resolved = try await resolveModelDownload(raw)
        let filename = args.string("filename") ?? resolved.filename.removingPercentEncoding ?? resolved.filename
        guard Self.isPlainName(filename) else { throw AgentToolFailure.usage("filename must be a plain file name.") }
        let directory = args.string("directory")
        let folder = args.string("folder") ?? resolved.folder
        guard directory != nil || folder != nil else {
            throw AgentToolFailure.usage("folder is required for this link, e.g. diffusion_models, loras, vae or text_encoders.")
        }
        if let folder, folder.hasPrefix("/") || folder.split(separator: "/").contains("..") {
            throw AgentToolFailure.usage("folder is inside models. Use directory for any other place.")
        }
        let download = endpoint.platform == .windows ? WindowsScripts.download : RemoteScripts.download
        let script = (directory == nil ? comfyFinder(conn, endpoint) : "")
            + download(resolved.url, folder, directory, filename, resolved.tokenName, resolved.bytes, args.bool("overwrite") == true)
        var outcome = try await startRemoteJob(title: "Download \(filename)", script: script, conn: conn, endpoint: endpoint, wait: 6)
        outcome.receipt["filename"] = filename
        outcome.receipt["folder"] = directory ?? "models/\(folder ?? "")"
        if resolved.tokenName == nil, Self.downloadService(host: URL(string: resolved.url)?.host ?? "") != nil {
            outcome.receipt["token"] = "No saved token; gated files need one in Settings → Environment Variables."
        }
        return outcome
    }

    // MARK: - custom_nodes

    func agentCustomNodes(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        let (conn, endpoint) = try agentRemote(ws)
        let windows = endpoint.platform == .windows
        let find = comfyFinder(conn, endpoint) + (windows ? WindowsScripts.requireRoot : RemoteScripts.requireRoot)
        let name = args.string("name")
        if let name, !Self.isPlainName(name) { throw AgentToolFailure.usage("name must be a folder name in custom_nodes.") }
        switch args.string("action")?.lowercased() ?? "list" {
        case "list":
            let text = agentScrub(try await remoteOutput(find + (windows ? WindowsScripts.listNodes : RemoteScripts.listNodes), conn: conn, endpoint: endpoint))
            let nodes = text.split(separator: "\n").map { line -> [String: Any] in
                let parts = line.split(separator: "\t", omittingEmptySubsequences: false).map(String.init)
                var row: [String: Any] = ["name": parts[0]]
                for (index, key) in ["url", "commit", "date"].enumerated() where parts.count > index + 1 && !parts[index + 1].isEmpty {
                    row[key] = parts[index + 1]
                }
                if parts[0].hasSuffix(".disabled") { row["disabled"] = true }
                return row
            }
            return .success(["count": nodes.count, "nodes": nodes],
                            display: ["\(nodes.count) custom nodes"] + nodes.prefix(20).compactMap { $0["name"] as? String })
        case "install":
            guard let raw = args.string("url"), let url = URL(string: raw), url.scheme?.lowercased() == "https", url.host != nil else {
                throw AgentToolFailure.usage("url must be an https git address, e.g. https://github.com/owner/repo.")
            }
            let repo = url.lastPathComponent.replacingOccurrences(of: "\\.git$", with: "", options: .regularExpression)
            let folder = name ?? repo
            guard Self.isPlainName(folder), folder != "/" else { throw AgentToolFailure.usage("Can’t tell the folder name from this address. Pass name.") }
            let install = windows ? WindowsScripts.installNode : RemoteScripts.installNode
            return try await startRemoteJob(
                title: "Install \(folder)", script: find + install(raw, folder, args.string("branch")),
                conn: conn, endpoint: endpoint, wait: 20
            )
        case "update":
            return try await startRemoteJob(title: name.map { "Update \($0)" } ?? "Update all custom nodes",
                                            script: find + (windows ? WindowsScripts.updateNodes(name: name) : RemoteScripts.updateNodes(name: name)), conn: conn, endpoint: endpoint, wait: 20)
        case "remove":
            guard let name else { throw AgentToolFailure.usage("name is required.") }
            let path = try await remoteOutput(find + (windows ? WindowsScripts.removeNode(name: name) : RemoteScripts.removeNode(name: name)), conn: conn, endpoint: endpoint)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            return .success(["removed": path, "note": "Restart ComfyUI to unload it."], display: ["Removed \(name)"])
        default:
            throw AgentToolFailure.usage("action must be list, install, update or remove.")
        }
    }
}
