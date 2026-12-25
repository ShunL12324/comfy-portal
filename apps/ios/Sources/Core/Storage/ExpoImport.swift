import CryptoKit
import Foundation

/// Turns what the app before 2.0 saved into today's models. Reads two layouts: the store versions up to 1.1.0 and
/// the later one that never reached the store.
enum ExpoImport {
    struct Library {
        var state = PortalPersistedState()
        /// Workflow id → its cover picture, not copied yet.
        var covers: [String: URL] = [:]
        /// What was left behind and why. Names no address and no secret.
        var notes: [String] = []
    }

    // MARK: Servers, workflows, settings

    static func library(from storage: ExpoStorage) throws -> Library {
        var library = Library()
        let studio = try? storage.state("studio-preferences")?.dictionary
        try addServers(from: storage, to: &library)
        try addWorkflows(from: storage, favorites: studio?["pinned"] as? [String] ?? [], to: &library)

        // Settings are worth less than what is above: one that can't be read doesn't hold the rest back.
        if let preference = (try? storage.state("theme-storage")?.dictionary)?["preference"] as? String {
            library.state.appearance = AppAppearance(rawValue: preference) ?? .system
        }
        if let provider = provider(from: storage) {
            library.state.aiConfigurations = [provider]
            library.state.activeAIConfigurationID = provider.id
        }
        library.state.quickAction = quickAction(from: storage, state: library.state)

        let recents = studio?["recent"] as? [String: String] ?? [:]
        for index in library.state.workspaces.indices {
            let id = library.state.workspaces[index].id
            let own = library.state.workflows.filter { $0.workspaceId == id }
            library.state.workspaces[index].recentWorkflowId = own.first { $0.id == recents[id] }?.id
                ?? own.max { $0.savedAt < $1.savedAt }?.id
        }
        let known = Set(library.state.workspaces.map(\.id))
        library.state.activeWorkspaceId = [
            studio?["selectedId"] as? String,
            library.state.workflows.max { $0.savedAt < $1.savedAt }?.workspaceId,
        ].compactMap { $0 }.first(where: known.contains) ?? library.state.workspaces.first?.id
        return library
    }

    private static func addServers(from storage: ExpoStorage, to library: inout Library) throws {
        let schemes = (try? storage.value("server-schemes-v1")).flatMap { JSONSlice($0).dictionary } ?? [:]
        for (index, server) in try servers(in: storage).enumerated() {
            guard let id = server["id"] as? String, !id.isEmpty,
                  let host = (server["host"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !host.isEmpty else {
                library.notes.append("A server without an address was left out.")
                continue
            }
            guard !library.state.connections.contains(where: { $0.id == id }) else { continue }
            let connection = connection(id: id, host: host, server: server, schemes: schemes)
            library.state.connections.append(connection)
            // The list keeps its order, and of two entries for one address the first stays.
            library.state.workspaces.append(Workspace(
                id: id, name: connection.name, connectionId: id, section: .workflows, recentWorkflowId: nil,
                activeConversationId: nil, createdAt: Date(timeIntervalSince1970: 1_700_000_000 + Double(index))
            ))
        }
    }

    static func servers(in storage: ExpoStorage) throws -> [[String: Any]] {
        try storage.state("servers-storage")?.dictionary?["servers"] as? [[String: Any]] ?? []
    }

    private static func connection(id: String, host: String, server: [String: Any], schemes: [String: Any]) -> ServerConnection {
        let port = (server["port"] as? NSNumber)?.intValue ?? (server["port"] as? String).flatMap(Int.init)
        let bare = host.replacingOccurrences(of: "^https?://", with: "", options: [.regularExpression, .caseInsensitive])
        // An IPv6 address needs its brackets once a port follows.
        let name = bare.filter { $0 == ":" }.count > 1 && !bare.hasPrefix("[") ? "[\(bare)]" : bare
        let address = name + (port.map { ":\($0)" } ?? "")
        let choice = server["useSSL"] as? String
        let prefix = choice == "Always" ? "https://" : choice == "Never" ? "http://" : ""
        let parsed = ServerConnection.parseHostInputWithSchemeInfo(prefix + address)
        var useSSL = parsed?.useSSL ?? (choice == "Always")
        if parsed?.explicitScheme != true,
           let found = (schemes["\(host.lowercased()):\(port ?? 0)"] as? [String: Any])?["scheme"] as? String {
            useSSL = found == "https"
        }
        let title = (server["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return ServerConnection(
            id: id, name: title.isEmpty ? ServerConnection.suggestName(from: address) : title, host: parsed?.host ?? address,
            useSSL: useSSL, schemeExplicit: parsed?.explicitScheme ?? false, online: false,
            gpuName: server["gpuName"] as? String, hasToken: false, revision: 1
        )
    }

    private static func addWorkflows(from storage: ExpoStorage, favorites: [String], to library: inout Library) throws {
        let known = Set(library.state.workspaces.map(\.id))
        let displays = (try? storage.state("workflow-node-display")?.dictionary)?["displays"] as? [String: [String: Any]] ?? [:]
        var skipped = 0
        func add(_ record: [String: Any], graph: JSONSlice?, sync: ServerWorkflowSyncState?) {
            guard let id = record["id"] as? String, let server = record["serverId"] as? String, let graph,
                  !library.state.workflows.contains(where: { $0.id == id }) else { return skipped += 1 }
            let created = date(record["createdAt"]) ?? Date(timeIntervalSince1970: 0)
            guard var workflow = workflow(
                id: id, workspaceId: server, title: record["name"] as? String ?? "", graph: graph,
                source: record["addMethod"] as? String == "server-sync" ? .server : .imported,
                savedAt: date(record["lastUsed"]) ?? created
            ) else { return skipped += 1 }
            workflow.serverSync = sync
            if let place = favorites.firstIndex(of: id) {
                workflow.isFavorite = true
                workflow.pinOrder = place
            }
            if let display = displays[id] { apply(display, to: &workflow) }
            if let saved = record["thumbnail"] as? String, let cover = storage.document(at: saved) { library.covers[id] = cover }
            if known.contains(server) {
                library.state.workflows.append(workflow)
            } else {
                // Its server is gone. Workflow History is where it can still be found.
                library.state.workflowHistory.append(WorkflowHistoryRecord(
                    id: id, workflowTitle: workflow.title, workspaceName: "Removed server", savedAt: workflow.savedAt, workflow: workflow
                ))
            }
        }

        if let current = try storage.state("cp-workflows-v2") {
            // The later layout: contents and the servers they run on, apart.
            let assets = Dictionary((current["assets"]?.elements ?? []).compactMap { slice in
                (slice.dictionary?["id"] as? String).map { ($0, slice) }
            }, uniquingKeysWith: { first, _ in first })
            for slice in current["bindings"]?.elements ?? [] {
                guard var record = slice.dictionary, let asset = (record["assetId"] as? String).flatMap({ assets[$0] }),
                      let content = asset.dictionary else { skipped += 1; continue }
                for key in ["name", "thumbnail", "createdAt"] { record[key] = content[key] }
                add(record, graph: asset["data"], sync: slice["serverSync"].flatMap(sync) ?? oldSync(record))
            }
            for (server, files) in current.dictionary?["hiddenServerWorkflows"] as? [String: [String]] ?? [:] where known.contains(server) {
                library.state.hiddenServerWorkflows[server] = files
            }
        } else {
            for slice in try storage.state("workflows-storage")?["workflow"]?.elements ?? [] {
                guard let record = slice.dictionary else { skipped += 1; continue }
                add(record, graph: slice["data"], sync: oldSync(record))
            }
        }
        if skipped > 0 { library.notes.append("\(skipped) workflows without a readable graph were left out.") }
    }

    static func workflow(id: String, workspaceId: String, title: String, graph: JSONSlice, source: WorkflowSource, savedAt: Date) -> WorkflowDocument? {
        guard let parsed = try? ComfyWorkflowParser.parse(
            data: graph.data, workspaceId: workspaceId, defaultTitle: title, source: source
        ) else { return nil }
        return WorkflowDocument(
            id: id, workspaceId: workspaceId, title: title.isEmpty ? parsed.title : title, source: source, nodes: parsed.nodes,
            pinnedNodeIDs: parsed.pinnedNodeIDs, bypassedNodeIDs: [], randomizeSeedNodeIDs: parsed.randomizeSeedNodeIDs,
            isFavorite: false, pinOrder: 0, isHidden: false, coverWorkId: nil, historyKey: id, groups: parsed.groups, savedAt: savedAt
        )
    }

    /// Up to 1.1.0 nobody noted whether a synced workflow was edited here. A base without nodes keeps an unchanged file
    /// from being read again, and has a changed one offered as an update instead of written over the user's version.
    private static func oldSync(_ record: [String: Any]) -> ServerWorkflowSyncState? {
        guard record["addMethod"] as? String == "server-sync", let metadata = record["metadata"] as? [String: Any],
              let filename = metadata["originalFilename"] as? String else { return nil }
        return ServerWorkflowSyncState(filename: filename, base: ServerWorkflowSnapshot(
            name: AppStore.workflowTitleFromServerFilename(filename), nodes: [:],
            modified: (metadata["serverFileModified"] as? NSNumber)?.doubleValue ?? 0,
            size: (metadata["serverFileSize"] as? NSNumber)?.intValue ?? 0, rawContent: metadata["raw_content"] as? String
        ), lastSyncedAt: date(metadata["lastSyncedAt"]))
    }

    private static func sync(_ slice: JSONSlice) -> ServerWorkflowSyncState? {
        guard let fields = slice.dictionary, let filename = fields["filename"] as? String else { return nil }
        func snapshot(_ key: String) -> ServerWorkflowSnapshot? {
            guard let part = slice[key], let fields = part.dictionary, let graph = part["data"],
                  let parsed = try? ComfyWorkflowParser.parse(data: graph.data, workspaceId: "", defaultTitle: "") else { return nil }
            return ServerWorkflowSnapshot(
                name: fields["name"] as? String ?? "", nodes: parsed.nodes, modified: (fields["modified"] as? NSNumber)?.doubleValue ?? 0,
                size: (fields["size"] as? NSNumber)?.intValue ?? 0, rawContent: fields["rawContent"] as? String
            )
        }
        return ServerWorkflowSyncState(
            filename: filename, base: snapshot("base"), incoming: snapshot("incoming"),
            sourceMissing: fields["sourceMissing"] as? Bool ?? false
        )
    }

    private static func apply(_ display: [String: Any], to workflow: inout WorkflowDocument) {
        if let pinned = display["pinnedIds"] as? [String] {
            workflow.pinnedNodeIDs = pinned.filter { workflow.nodes[$0] != nil }
        }
        // A key can also name a whole subgraph.
        for key in display["bypassed"] as? [String] ?? [] {
            workflow.bypassedNodeIDs.formUnion(workflow.nodes.keys.filter { $0 == key || $0.hasPrefix(key + ":") })
        }
    }

    private static func quickAction(from storage: ExpoStorage, state: PortalPersistedState) -> QuickAction? {
        guard let action = ((try? storage.state("quick-action-storage")?.dictionary)?["actions"] as? [[String: Any]])?.first,
              let id = action["id"] as? String, let server = action["serverId"] as? String, let node = action["targetNodeId"] as? String,
              let workflow = state.workflows.first(where: { $0.id == action["workflowId"] as? String && $0.workspaceId == server }),
              workflow.nodes[node] != nil else { return nil }
        return QuickAction(
            id: id, name: action["name"] as? String ?? workflow.title, workspaceId: server, connectionId: server, connectionRevision: 1,
            workflowId: workflow.id, targetNodeId: node, createdAt: date(action["createdAt"]) ?? Date()
        )
    }

    // MARK: AI provider

    private static func savedProvider(in storage: ExpoStorage) -> (provider: [String: Any], type: String, prompt: String)? {
        guard let state = try? storage.state("ai-assistant-storage")?.dictionary,
              let provider = state["provider"] as? [String: Any] else { return nil }
        // 1.0.x knew only compatible endpoints and saved no type.
        return (provider, provider["type"] as? String ?? "openai-compatible", state["customPrompt"] as? String ?? "")
    }

    static func provider(from storage: ExpoStorage) -> AIProviderConfig? {
        guard let (provider, type, prompt) = savedProvider(in: storage),
              let (format, address) = endpoint(type: type, saved: provider["endpointUrl"] as? String ?? ""),
              let endpoint = format.canonicalBaseURL(address)?.absoluteString else { return nil }
        return AIProviderConfig(
            id: provider["id"] as? String ?? UUID().uuidString, format: format, endpoint: endpoint,
            model: provider["modelName"] as? String ?? "", temperature: (provider["temperature"] as? NSNumber)?.doubleValue ?? 0.4,
            customSystemPrompt: prompt, hasAPIKey: false, isConfigured: false
        )
    }

    /// The old app had a client for each service. All but three speak Chat Completions at an address of their own.
    private static func endpoint(type: String, saved: String) -> (AIAPIFormat, String)? {
        let services = [
            "xai": "https://api.x.ai/v1", "mistral": "https://api.mistral.ai/v1", "groq": "https://api.groq.com/openai/v1",
            "deepseek": "https://api.deepseek.com/v1", "cerebras": "https://api.cerebras.ai/v1",
            "togetherai": "https://api.together.xyz/v1", "fireworks": "https://api.fireworks.ai/inference/v1",
            "deepinfra": "https://api.deepinfra.com/v1/openai", "cohere": "https://api.cohere.ai/compatibility/v1",
            "moonshotai": "https://api.moonshot.ai/v1", "alibaba": "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
            "minimax": "https://api.minimax.io/v1", "baseten": "https://inference.baseten.co/v1",
        ]
        switch type {
        case "openai": return (.responses, AIAPIFormat.responses.defaultEndpoint)
        case "anthropic": return (.anthropic, AIAPIFormat.anthropic.defaultEndpoint)
        case "google": return (.gemini, AIAPIFormat.gemini.defaultEndpoint)
        case "azure":
            let base = saved.trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
            return (.chatCompletions, base.hasSuffix("/v1") ? base : base + "/v1")
        default: return (.chatCompletions, services[type] ?? saved)
        }
    }

    // MARK: Secrets

    /// Later builds kept them in Keychain; what is still written in plain text is older.
    static func aiKey(in storage: ExpoStorage) throws -> (value: String, isPlain: Bool)? {
        guard let (provider, type, _) = savedProvider(in: storage) else { return nil }
        return try secret(keychain: "ai.\(type)", plain: provider["apiKey"], storage: storage)
    }

    static func token(of server: [String: Any], in storage: ExpoStorage) throws -> (value: String, isPlain: Bool)? {
        guard let id = server["id"] as? String else { return nil }
        let slot = (server["tokenSlot"] as? String).map { ".slot.\($0)" } ?? ""
        return try secret(keychain: "server.\(id)\(slot)", plain: server["token"], storage: storage)
    }

    private static func secret(keychain id: String, plain: Any?, storage: ExpoStorage) throws -> (value: String, isPlain: Bool)? {
        let plain = (plain as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if let saved = try storage.readKeychain("cp.secret.\(id)")?.trimmingCharacters(in: .whitespacesAndNewlines), !saved.isEmpty {
            return (saved, !plain.isEmpty)
        }
        return plain.isEmpty ? nil : (plain, true)
    }

    /// Keys of services and of the user's own variables, by the name they have today.
    static func variables(in storage: ExpoStorage) throws -> [(name: String, value: String)] {
        let services = ["vast": "VAST_API_KEY", "runpod": "RUNPOD_API_KEY", "hf": "HF_TOKEN", "civitai": "CIVITAI_API_TOKEN"]
        let entries = try storage.state("key-index")?.dictionary?["entries"] as? [String: Any] ?? [:]
        return try entries.keys.sorted().compactMap { id in
            let name = services[id] ?? (id.hasPrefix("var.") ? PortalEnvironmentVariables.normalizedName(String(id.dropFirst(4))) : "")
            guard PortalEnvironmentVariables.isValidName(name), let value = try storage.readKeychain("cp.secret.\(id)"),
                  !value.isEmpty else { return nil }
            return (name, value)
        }
    }

    // MARK: Works

    /// A saved picture or video that has not been read yet.
    struct WorkFile: Sendable {
        let id: String
        let url: URL
        let serverId: String
        let workflowId: String
        let date: Date
        /// The later layout keeps its details in one index. Before that each file has a JSON beside it.
        var details: JSONSlice?
    }

    /// Newest first.
    static func workFiles(in storage: ExpoStorage) throws -> [WorkFile] {
        var files: [WorkFile] = []
        for asset in try storage.state("cp-media-v2")?["assets"]?.elements ?? [] {
            guard let fields = asset.dictionary, let id = fields["id"] as? String, let metadata = asset["metadata"],
                  let url = (fields["path"] as? String).flatMap(storage.document) else { continue }
            files.append(WorkFile(
                id: id, url: url, serverId: fields["serverId"] as? String ?? "", workflowId: fields["workflowId"] as? String ?? "",
                date: date(metadata.dictionary?["timestamp"]) ?? fileDate(url), details: metadata
            ))
        }
        for server in contents(of: storage.worksDirectory) {
            for workflow in contents(of: server.appendingPathComponent("workflows")) {
                for url in contents(of: workflow.appendingPathComponent("generated")) where isMedia(url) {
                    // Named by the moment it was saved: 2026-08-24T03:17:07.123Z-<uuid>.png
                    let stamp = url.lastPathComponent.range(of: #"^\d{4}-\d\d-\d\dT[\d:.]+Z"#, options: .regularExpression)
                        .map { String(url.lastPathComponent[$0]) }
                    files.append(WorkFile(
                        id: stableID("\(server.lastPathComponent)/\(workflow.lastPathComponent)/\(url.lastPathComponent)"), url: url,
                        serverId: server.lastPathComponent, workflowId: workflow.lastPathComponent, date: date(stamp) ?? fileDate(url)
                    ))
                }
            }
        }
        return files.sorted { $0.date > $1.date }
    }

    struct Names: Sendable {
        /// Server id → where its works belong today.
        var servers: [String: (workspaceId: String, connectionId: String, name: String)] = [:]
        var workflows: [String: String] = [:]
    }

    /// `graphBudget` counts down by the size of every graph that is kept: they are all part of one state file.
    static func work(_ file: WorkFile, names: Names, storage: ExpoStorage, mediaDirectory: URL, graphBudget: inout Int) async throws -> GalleryWork {
        let filename = "\(file.id).\(file.url.pathExtension.lowercased())"
        let target = mediaDirectory.appendingPathComponent(filename)
        if !FileManager.default.fileExists(atPath: target.path) {
            // On the same volume this shares the bytes, so the old file stays without taking space twice.
            try FileManager.default.copyItem(at: file.url, to: target)
        }
        let details = file.details ?? (try? Data(contentsOf: file.url.appendingPathExtension("json"))).map(JSONSlice.init)
        let fields = details?.dictionary ?? [:], origin = fields["producedBy"] as? [String: Any]
        let place = names.servers[file.serverId]
        let title = names.workflows[file.workflowId] ?? origin?["workflowName"] as? String ?? "Workflow"
        let graph = try details?["workflow"] ?? (fields["workflowKey"] as? String).flatMap {
            try storage.value("cp-media-workflow:\($0)").map(JSONSlice.init)
        }
        let workflow = graph.flatMap {
            workflow(id: file.workflowId, workspaceId: place?.workspaceId ?? file.serverId, title: title, graph: $0, source: .copied, savedAt: file.date)
        }
        let kind = MediaKind.fromFilename(filename)
        let size = await PortalMediaSize.of(kind, at: target), summary = workflow?.snapshotSummary
        // Only the name on the server is taken over: the address can carry a token.
        let query = (fields["originalUrl"] as? String).flatMap { URLComponents(string: $0)?.queryItems } ?? []
        func item(_ name: String) -> String? { query.first { $0.name == name }?.value.flatMap { $0.isEmpty ? nil : $0 } }
        let output = fields["outputNode"] as? [String: Any]
        var kept: WorkflowDocument?
        if let graph, workflow != nil, graphBudget > 0 {
            graphBudget -= graph.data.count
            kept = workflow
        }
        return GalleryWork(
            id: file.id, jobId: fields["promptId"] as? String, label: title, kind: kind, localFilename: filename,
            serverSubfolder: item("subfolder"), serverOutputType: item("type"), serverFilename: item("filename"),
            width: size?.width ?? summary?.width, height: size?.height ?? summary?.height, createdAt: file.date,
            provenance: WorkProvenance(
                workspaceId: place?.workspaceId ?? file.serverId, workspaceName: place?.name ?? origin?["serverName"] as? String ?? "Removed server",
                workspaceRemoved: place == nil, connectionId: place?.connectionId, connectionRevision: place == nil ? nil : 1,
                workflowId: file.workflowId, workflowTitle: title, origin: .workflow, outputNodeId: output?["id"] as? String,
                outputNodeTitle: output?["title"] as? String, seed: summary?.seed, steps: summary?.steps, cfg: summary?.cfg,
                width: summary?.width, height: summary?.height
            ),
            frozenWorkflow: kept
        )
    }

    // MARK: Small parts

    /// The same file gets the same id again, so an interrupted import goes on where it stopped.
    private static func stableID(_ text: String) -> String {
        let bytes = Array(SHA256.hash(data: Data(text.utf8)).prefix(16))
        return bytes.withUnsafeBytes { NSUUID(uuidBytes: $0.baseAddress!.assumingMemoryBound(to: UInt8.self)).uuidString }
    }

    private static func isMedia(_ url: URL) -> Bool {
        ["png", "jpg", "jpeg", "webp", "gif", "mp4", "mov", "webm", "m4v"].contains(url.pathExtension.lowercased())
    }

    private static func contents(of folder: URL) -> [URL] {
        (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? []
    }

    private static func fileDate(_ url: URL) -> Date {
        (try? url.resourceValues(forKeys: [.creationDateKey]))?.creationDate ?? Date(timeIntervalSince1970: 0)
    }

    static func date(_ value: Any?) -> Date? {
        if let milliseconds = value as? NSNumber { return Date(timeIntervalSince1970: milliseconds.doubleValue / 1000) }
        guard let text = value as? String else { return nil }
        return (try? Date(text, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)))
            ?? (try? Date(text, strategy: .iso8601))
    }
}
