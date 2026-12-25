import Foundation

/// The Agent's tool catalog. Each tool maps to `portal <noun> <verb>`.
/// General tools first: any command, any request, any file. The model decides how to use them; a tool for one
/// chore is only a shortcut. Descriptions say what a tool does and returns, never when or in which order.
/// Tools run as soon as the model calls them. Only deleting server files or workflows asks first.
/// Every call returns a compact JSON receipt to the model; the transcript shows short lines instead.
enum AgentToolkit {
    struct Tool {
        let name: String
        let title: String
        let description: String
        let properties: [String: Any]
        var required: [String] = []
    }

    /// Receipts stay small so long sessions don't trigger compaction on every turn.
    static let receiptLimit = 24_000
    /// How much of one long text a receipt shows. The rest waits for `read_more`.
    static let textLimit = 16_000

    // MARK: Schema helpers

    private static func string(_ description: String) -> [String: Any] { ["type": "string", "description": description] }
    private static func integer(_ description: String) -> [String: Any] { ["type": "integer", "description": description] }
    private static func boolean(_ description: String) -> [String: Any] { ["type": "boolean", "description": description] }
    private static func strings(_ description: String) -> [String: Any] {
        ["type": "array", "items": ["type": "string"], "description": description]
    }
    private static func choice(_ values: [String], _ description: String) -> [String: Any] {
        ["type": "string", "enum": values, "description": description]
    }
    private static let workflowArg = string("Workflow id, exact title or unique title prefix. Defaults to the current workflow.")
    private static let anyValue: [String: Any] = [
        "description": "New value: string, number, boolean, or an array/object for widgets that store one.",
    ]

    private static let generalTools: [Tool] = [
        Tool(name: "ssh_exec", title: "Run command",
             description: "Run any command or script on the machine behind this server: bash, or PowerShell on Windows. Returns stdout, stderr and the exit code. There is no terminal to answer prompts. A saved variable such as $HF_TOKEN is filled in on the machine when the script names it.",
             properties: [
                "command": string("Command or multi-line script."),
                "cwd": string("Folder to run in. Default: the login folder."),
                "timeout_s": integer("How long to wait. Default 120, up to 1800."),
                "background": boolean("Keep it running on the machine after the App disconnects and return a job_id for remote_job."),
                "title": string("Name of a background job."),
             ], required: ["command"]),
        Tool(name: "remote_job", title: "Machine jobs",
             description: "Background jobs on the machine: list them, read one's state, progress and log, or stop it.",
             properties: [
                "action": choice(["list", "status", "stop"], "Default list, or status with a job_id."),
                "job_id": string("The job."),
                "log_lines": integer("Default 40, up to 2000."),
             ]),
        Tool(name: "remote_file", title: "Machine files",
             description: "List a folder, read a text file, or write one on the machine, from text or a chat attachment. Relative paths start at the ComfyUI folder.",
             properties: [
                "action": choice(["list", "read", "write"], "Default list."),
                "path": string("e.g. models/loras, extra_model_paths.yaml, ~/notes.txt or /workspace."),
                "content": string("Text to write."), "attachment_id": string("Chat attachment to write instead of content."),
                "overwrite": boolean("Replace an existing file."), "offset": integer("Start reading at this byte."),
                "limit": integer("Entries to list, default 200, up to 2000."),
             ], required: ["path"]),
        Tool(name: "comfy_api", title: "ComfyUI API",
             description: "Any HTTP request to this ComfyUI server, signed in with its token: ComfyUI's own endpoints (/system_stats, /object_info, /queue, /history, /free, /models, /internal/logs/raw…) and those of installed extensions. Returns the status and the body.",
             properties: [
                "method": string("Default GET."),
                "path": string("Path starting with /, query allowed."),
                "body": ["description": "An object sent as JSON, or text."],
                "timeout_s": integer("Default 30, up to 600."),
             ], required: ["path"]),
        Tool(name: "http_request", title: "Web request",
             description: "Any HTTP request to any address, like curl: Hugging Face, Civitai, GitHub, documentation, other services. $NAME in the URL, headers or body becomes the saved variable. Hugging Face and Civitai requests carry their saved token. Returns the status, headers and body.",
             properties: [
                "url": string("Full http or https URL."),
                "method": string("Default GET."),
                "headers": ["type": "object", "description": "Header names and values."],
                "body": ["description": "Text, or an object sent as JSON."],
                "all_headers": boolean("Return every response header."),
                "timeout_s": integer("Default 30, up to 600."),
             ], required: ["url"]),
        Tool(name: "read_more", title: "Read more",
             description: "The rest of a result that was too long to return whole. A long result carries a result_id: read on from any character, or search the whole text.",
             properties: [
                "result_id": string("From the long result."),
                "offset": integer("First character to read. Default 0."),
                "search": string("Text or regular expression. Returns the matches with their surroundings and offsets instead."),
             ], required: ["result_id"]),
        Tool(name: "ssh_setup", title: "SSH setup",
             description: "The SSH address of the machine behind this server, saved once per server. set saves and tests user@host:port or a pasted ssh command. Returns what was found there and the App's public_key, which the user can authorise on the machine. A password works once the user saves it as SSH_PASSWORD in Settings → Environment Variables; the App then installs its own key.",
             properties: [
                "action": choice(["status", "set", "test", "forget_host_key", "remove"], "Default status."),
                "address": string("user@host:port, ssh://…, or e.g. ssh -p 2222 root@1.2.3.4. The host defaults to the ComfyUI host."),
                "user": string("Default root."), "port": integer("Default 22."),
                "comfy_path": string("ComfyUI folder on the machine, when it isn't found automatically."),
             ]),
    ]

    /// What the model is offered.
    static let tools: [Tool] = generalTools + [
        // P0
        Tool(name: "workflow_list", title: "Workflows",
             description: "List every workflow on this server with ids, node counts, favourites, hidden state and key settings.",
             properties: [
                "query": string("Filter by title."),
                "include_hidden": boolean("Include hidden workflows."),
             ]),
        Tool(name: "workflow_inspect", title: "Workflow details",
             description: "Without node_ids: the full node index (all nodes, classes, pins, bypass, editable keys, links, groups). With node_ids: current values, seed modes and schema limits for those nodes.",
             properties: [
                "workflow": workflowArg,
                "node_ids": strings("Up to 20 node ids to read in full."),
                "focus": boolean("Make this the conversation's current workflow."),
             ]),
        Tool(name: "node_schema", title: "Node schema",
             description: "Read node definitions installed on the server: inputs, ranges, defaults and full option lists. Search installed node classes when class_type is omitted.",
             properties: [
                "class_type": string("Exact node class, e.g. KSampler."),
                "input_key": string("Return every option of this input."),
                "filter": string("Only options containing this text."),
                "search": string("Search installed classes by name when class_type is omitted."),
             ]),
        Tool(name: "workflow_edit", title: "Edit workflow",
             description: "Apply edits immediately: input values, seed mode (random/fixed), node bypass and Run pins. The user can undo from the chat. Invalid edits return code 4 with the reason and valid options.",
             properties: [
                "workflow": workflowArg,
                "reason": string("Short reason shown to the user."),
                "changes": [
                    "type": "array",
                    "items": [
                        "type": "object",
                        "properties": [
                            "node_id": ["type": "string"],
                            "input_key": ["type": "string"],
                            "value": anyValue,
                            "seed_mode": choice(["random", "fixed"], "For seed inputs: random picks a new seed each run."),
                        ],
                        "required": ["node_id", "input_key"],
                    ],
                ],
                "bypass": [
                    "type": "array",
                    "items": ["type": "object", "properties": [
                        "node_id": ["type": "string"], "bypassed": ["type": "boolean"],
                    ], "required": ["node_id", "bypassed"]],
                ],
                "pin": [
                    "type": "array",
                    "items": ["type": "object", "properties": [
                        "node_id": ["type": "string"], "pinned": ["type": "boolean"],
                    ], "required": ["node_id", "pinned"]],
                ],
             ]),
        Tool(name: "asset_upload", title: "Upload to server",
             description: "Upload an image or video attached in this chat to the server's input folder, optionally binding it to a LoadImage/LoadVideo node.",
             properties: [
                "attachment_id": string("Attachment id or file name from the chat."),
                "filename": string("Name to save on the server."),
                "bind": ["type": "object", "properties": [
                    "workflow": workflowArg, "node_id": ["type": "string"],
                    "input_key": string("Defaults to image or video."),
                ], "required": ["node_id"]],
             ], required: ["attachment_id"]),
        Tool(name: "server_models", title: "Server models",
             description: "List model folders and counts, list or search models in a folder, or check a workflow for models missing on this server with alternatives.",
             properties: [
                "folder": string("checkpoints, loras, vae, controlnet, unet, diffusion_models, clip, upscale_models, embeddings…"),
                "query": string("Case-insensitive file name search."),
                "check_workflow": string("Workflow to check for missing models, or \"active\"."),
                "limit": integer("Max models, default 100, up to 300."),
             ]),
        Tool(name: "queue_inspect", title: "Queue",
             description: "Live queue with whole-run and node progress, other clients' queue counts, and recent runs with errors and the failing node.",
             properties: [
                "history_limit": integer("Recent runs, default 10, up to 30."),
                "job_id": string("Read one run in full (job id or prompt id)."),
             ]),
        Tool(name: "queue_cancel", title: "Stop runs",
             description: "Stop a running prompt or remove pending prompts on this server.",
             properties: [
                "target": string("A job id or prompt id, \"running\", \"all_pending\", or \"all\" (running plus pending)."),
             ], required: ["target"]),
        // P1
        Tool(name: "workflow_run", title: "Run workflow",
             description: "Submit a workflow to the queue now. One submission per call.",
             properties: ["workflow": workflowArg, "note": string("Short note shown with the run.")]),
        Tool(name: "workflow_import", title: "Import workflow",
             description: "Import an API JSON attached in chat, duplicate a workflow, or sync workflows from the server extension.",
             properties: [
                "mode": choice(["attachment", "duplicate", "server_sync"], "What to import."),
                "attachment_id": string("For attachment."),
                "source_workflow": string("For duplicate."),
                "title": string("New title."),
             ], required: ["mode"]),
        Tool(name: "asset_list", title: "Server assets",
             description: "List or search images and videos in the server's input folder, with loader paths for workflow_edit.",
             properties: [
                "query": string("Name filter."), "kind": choice(["image", "video"], "Media kind."),
                "refresh": boolean("Reload from the server first."), "limit": integer("Default 50, up to 200."),
             ]),
        Tool(name: "asset_manage", title: "Manage server assets",
             description: "Rename or delete server input files. Deleting asks the user once.",
             properties: [
                "action": choice(["rename", "delete"], "Operation."),
                "asset_ids": strings("Asset ids or names (up to 50)."),
                "new_name": string("For rename."),
             ], required: ["action", "asset_ids"]),
        Tool(name: "work_provenance", title: "Work parameters",
             description: "Read the saved generation parameters of a Gallery work attached in chat or produced in this chat, and optionally restore them into a workflow or a copy.",
             properties: [
                "work_ref": string("Attachment id, work id, or \"latest_agent_run\"."),
                "node_ids": strings("Frozen nodes to read in full."),
                "restore": choice(["none", "into_workflow", "as_copy"], "Default none."),
                "target_workflow": string("For into_workflow."),
             ], required: ["work_ref"]),
        // P2
        Tool(name: "workflow_manage", title: "Manage workflow",
             description: "Rename, favourite, hide or delete a workflow, or accept a server update. Deleting asks the user once.",
             properties: [
                "workflow": workflowArg,
                "action": choice(["rename", "favorite", "unfavorite", "hide", "unhide", "delete", "accept_sync"], "Operation."),
                "new_title": string("For rename."),
             ], required: ["workflow", "action"]),
        Tool(name: "job_recover_outputs", title: "Recover outputs",
             description: "Download outputs a finished run is missing (never re-submits).",
             properties: ["job_id": string("Job id or prompt id.")], required: ["job_id"]),
        // Shortcuts on the machine
        Tool(name: "comfy_logs", title: "ComfyUI log",
             description: "Shortcut: the latest ComfyUI log lines, over HTTP when the server shares them, otherwise the log file over SSH.",
             properties: [
                "lines": integer("Default 200, up to 5000."), "filter": string("Only lines containing this text."),
             ]),
        Tool(name: "comfy_restart", title: "Restart ComfyUI",
             description: "Shortcut: restart ComfyUI through ComfyUI-Manager or over SSH with the same command line, and wait until it answers. Restarting loads newly installed nodes. Runs in the queue are lost; without force it refuses while there are any.",
             properties: [
                "force": boolean("Restart even though queued runs are lost."), "wait_s": integer("Default 90, up to 900."),
             ]),
        Tool(name: "model_download", title: "Download model",
             description: "Shortcut: download a file straight to the machine in the background, resuming after a drop, with the saved Hugging Face or Civitai token. Returns a job_id with progress.",
             properties: [
                "url": string("Hugging Face file link, Civitai link with modelVersionId (or civitai:<versionId>), or a direct link."),
                "folder": string("Folder in models: checkpoints, diffusion_models, loras, vae, text_encoders, controlnet… Civitai links fill it in."),
                "filename": string("Name to save as."), "directory": string("Any other folder on the machine, instead of models."),
                "overwrite": boolean("Replace an existing file."),
             ], required: ["url"]),
    ]

    /// Not offered: the general tools do the same. The App's own starter buttons and older chats still use them.
    private static let retired: [Tool] = [
        Tool(name: "server_status", title: "Server status",
             description: "Connection, latency, ComfyUI version, GPU, VRAM and server capabilities.",
             properties: [:]),
        Tool(name: "server_free_memory", title: "Free server memory",
             description: "Unload models and free VRAM on the server (POST /free).",
             properties: [
                "unload_models": boolean("Default true."), "free_memory": boolean("Default true."),
             ]),
        Tool(name: "model_resolve_link", title: "Model link",
             description: "Resolve a Hugging Face or Civitai link: files, sizes, suggested folder and whether the saved token can download it.",
             properties: ["url": string("Model, repo, version or file link.")], required: ["url"]),
        Tool(name: "env_vars_status", title: "Environment variables",
             description: "Names of environment variables saved in Settings (never values).",
             properties: [:]),
        Tool(name: "machine_status", title: "Machine status",
             description: "GPU load, VRAM, temperature, disk space, memory, CPU load and the busiest processes of the machine, over SSH.",
             properties: [:]),
        Tool(name: "custom_nodes", title: "Custom nodes",
             description: "List, install, update or remove ComfyUI custom nodes on the machine (git and pip, with ComfyUI's own Python). Restart ComfyUI afterwards. Removing asks the user once.",
             properties: [
                "action": choice(["list", "install", "update", "remove"], "Default list."),
                "url": string("https git address to install."), "branch": string("Branch or tag to install."),
                "name": string("Folder in custom_nodes. Omit with update to update all."),
             ]),
    ]

    static let names: Set<String> = Set(tools.map(\.name))

    static func tool(named name: String) -> Tool? { (tools + retired).first { $0.name == name } }

    static func definitions() -> [[String: Any]] {
        tools.map { tool in
            var parameters: [String: Any] = ["type": "object", "properties": tool.properties]
            if !tool.required.isEmpty { parameters["required"] = tool.required }
            return ["type": "function", "function": [
                "name": tool.name, "description": tool.description, "parameters": parameters,
            ]]
        }
    }

    /// Only irreversible deletes wait for the user.
    static func needsConfirmation(_ name: String, _ args: [String: Any]) -> Bool {
        switch name {
        case "asset_manage", "workflow_manage": (args["action"] as? String) == "delete"
        case "custom_nodes": (args["action"] as? String) == "remove"
        case "ssh_exec": isDestructive(args["command"] as? String ?? "")
        case "http_request", "comfy_api": (args["method"] as? String)?.uppercased() == "DELETE"
        default: false
        }
    }

    /// Commands that lose data or switch the machine off. A hint for one question, not a sandbox.
    static func isDestructive(_ command: String) -> Bool {
        let start = #"(?:^|[\s;&|(`'"/])"#
        let patterns = [
            start + #"(?:rm|rmdir|shred|wipefs|truncate|mkfs[.\w]*|fdisk|parted|shutdown|reboot|poweroff|halt|del|erase|rd|remove-item|ri|clear-content|clear-recyclebin|format-volume|clear-disk|stop-computer|restart-computer)(?=\s|$|[;&|)"'])"#,
            start + #"format\s+[a-z]:"#, start + #"dd\s[^\n]*\bof="#, #"\bfind\b[^\n]*\s-delete\b"#, #"\bgit\b[^\n;|&]*\s(?:clean|reset\s+--hard)\b"#,
            #"\b(?:docker|podman)\b[^\n;|&]*\s(?:rm|rmi|prune|kill|down)\b"#, #"\brsync\b[^\n]*--delete"#,
            #"\b(?:shutil\.rmtree|os\.(?:remove|unlink|rmdir))\b"#,
        ]
        return patterns.contains { command.range(of: $0, options: [.regularExpression, .caseInsensitive]) != nil }
    }

    static func parseArguments(_ json: String) -> [String: Any] {
        guard let data = json.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        return object
    }

    /// Nothing at all is an empty request. Something that is no object was cut off.
    static func completeArguments(_ json: String?) -> [String: Any]? {
        guard let json, !json.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return [:] }
        return (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any]
    }

    // MARK: Receipts

    /// The whole receipt, however long.
    static func json(_ object: [String: Any]) -> String? {
        let sanitized = jsonSafe(object)
        guard JSONSerialization.isValidJSONObject(sanitized),
              let data = try? JSONSerialization.data(withJSONObject: sanitized, options: [.sortedKeys, .withoutEscapingSlashes]) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// `keep` saves a text for `read_more` and returns its id.
    static func encode(_ object: [String: Any], keep: ((String) -> String)? = nil) -> String {
        guard let text = json(object) else { return #"{"ok":false,"code":1,"error":"Unencodable result"}"# }
        guard text.utf16.count > receiptLimit else { return text }
        // Escaping can grow the clipped text, so leave room and never re-check.
        var clipped: [String: Any] = [
            "ok": (object["ok"] as? Bool) ?? true, "truncated": true, "characters": text.utf16.count,
            "partial_json": String(text.prefix(receiptLimit / 2)),
        ]
        if let keep { clipped["result_id"] = keep(text) }
        guard let data = try? JSONSerialization.data(withJSONObject: clipped, options: [.sortedKeys, .withoutEscapingSlashes]),
              let short = String(data: data, encoding: .utf8) else { return #"{"ok":false,"code":1,"error":"Result too large"}"# }
        return short
    }

    /// Converts NodeValue and other Swift values into JSON-safe objects.
    static func jsonSafe(_ value: Any) -> Any {
        switch value {
        case let dict as [String: Any]: return dict.mapValues(jsonSafe)
        case let list as [Any]: return list.map(jsonSafe)
        case let node as NodeValue: return node.toJSONObject()
        case let date as Date: return ISO8601DateFormatter().string(from: date)
        case let double as Double: return double.isFinite ? double : NSNull()
        case is String, is Int, is Bool, is NSNull, is NSNumber: return value
        case Optional<Any>.none: return NSNull()
        default: return String(describing: value)
        }
    }

    // MARK: Lenient identifiers

    enum Pick<T> {
        case found(T)
        case missing
        case ambiguous([T])
    }

    /// Id, exact title (case-insensitive), unique title prefix, then unique substring.
    static func pick<T>(_ raw: String, in items: [T], id: (T) -> String, title: (T) -> String) -> Pick<T> {
        let query = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return .missing }
        if let exact = items.first(where: { id($0) == query }) { return .found(exact) }
        let folded = query.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
        func fold(_ text: String) -> String { text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil) }
        let named = items.filter { fold(title($0)) == folded }
        if named.count == 1 { return .found(named[0]) }
        if named.count > 1 { return .ambiguous(named) }
        let prefixed = items.filter { fold(title($0)).hasPrefix(folded) || id($0).hasPrefix(query) }
        if prefixed.count == 1 { return .found(prefixed[0]) }
        if prefixed.count > 1 { return .ambiguous(prefixed) }
        let contained = items.filter { fold(title($0)).contains(folded) }
        if contained.count == 1 { return .found(contained[0]) }
        return contained.isEmpty ? .missing : .ambiguous(contained)
    }
}

/// Exit-code semantics from `portal`: 1 network/server, 2 usage, 3 not found or ambiguous, 4 schema rejected, 5 not possible now.
struct AgentToolFailure: Error {
    let code: Int
    let message: String
    var details: [String: Any] = [:]

    static func usage(_ message: String) -> Self { Self(code: 2, message: message) }
    static func notFound(_ message: String, candidates: [String] = []) -> Self {
        Self(code: 3, message: message, details: candidates.isEmpty ? [:] : ["candidates": Array(candidates.prefix(12))])
    }
    static func rejected(_ message: String, errors: [[String: Any]]) -> Self {
        Self(code: 4, message: message, details: ["errors": errors])
    }
    static func unavailable(_ message: String) -> Self { Self(code: 5, message: message) }
    static func server(_ message: String) -> Self { Self(code: 1, message: message) }

    var receipt: [String: Any] {
        details.merging(["ok": false, "code": code, "error": message]) { _, new in new }
    }
}

/// What one tool call produced: the receipt for the model and the lines for the transcript.
struct AgentToolOutcome {
    var receipt: [String: Any]
    var display: [String]
    var failed = false
    var edit: AgentEditProposal? = nil
    var run: AgentRunProposal? = nil

    static func success(_ payload: [String: Any], display: [String]) -> Self {
        Self(receipt: payload.merging(["ok": true]) { _, new in new }, display: display)
    }

    static func failure(_ failure: AgentToolFailure) -> Self {
        // Which edits, not only that there were some.
        let reasons = (failure.details["errors"] as? [[String: Any]] ?? []).compactMap { $0["message"] as? String }
        let more = reasons.count > 2 ? ["And \(reasons.count - 2) more."] : []
        return Self(receipt: failure.receipt, display: [([failure.message] + reasons.prefix(2) + more).joined(separator: " ")], failed: true)
    }
}

/// Typed reads over a tool's JSON arguments. Models send numbers as strings and vice versa.
struct AgentToolArguments {
    let raw: [String: Any]

    init(_ raw: [String: Any]) { self.raw = raw }

    func string(_ key: String) -> String? {
        switch raw[key] {
        case let text as String:
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : trimmed
        case let number as NSNumber: return number.stringValue
        default: return nil
        }
    }

    func int(_ key: String) -> Int? {
        switch raw[key] {
        case let number as NSNumber: return number.intValue
        case let text as String: return Int(text.trimmingCharacters(in: .whitespaces))
        default: return nil
        }
    }

    func bool(_ key: String) -> Bool? {
        switch raw[key] {
        case let flag as Bool: return flag
        case let number as NSNumber: return number.boolValue
        case let text as String: return ["true", "yes", "1"].contains(text.lowercased()) ? true
            : (["false", "no", "0"].contains(text.lowercased()) ? false : nil)
        default: return nil
        }
    }

    func strings(_ key: String) -> [String] {
        switch raw[key] {
        case let list as [Any]: return list.compactMap { ($0 as? String) ?? ($0 as? NSNumber)?.stringValue }
        case let text as String: return text.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        case let number as NSNumber: return [number.stringValue]
        default: return []
        }
    }

    func objects(_ key: String) -> [[String: Any]] { raw[key] as? [[String: Any]] ?? [] }

    func object(_ key: String) -> [String: Any]? { raw[key] as? [String: Any] }

    func limit(_ key: String, default value: Int, max: Int) -> Int {
        Swift.max(1, Swift.min(int(key) ?? value, max))
    }
}
