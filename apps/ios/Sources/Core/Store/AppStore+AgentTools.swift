import Foundation
import UniformTypeIdentifiers

/// Runs the Agent's tools. Every tool acts on the conversation's server only.
extension AppStore {
    func performAgentTool(name: String, arguments: [String: Any], conversationId: String) async -> AgentToolOutcome {
        guard let conversation = conversations.first(where: { $0.id == conversationId }),
              let ws = workspaces.first(where: { $0.id == conversation.workspaceId }) else {
            return .failure(.unavailable("This server is no longer available."))
        }
        let args = AgentToolArguments(arguments)
        do {
            switch name {
            case "workflow_list": return agentWorkflowList(args, ws: ws, conversation: conversation)
            case "workflow_inspect": return try await agentWorkflowInspect(args, ws: ws, conversationId: conversationId)
            case "node_schema": return try await agentNodeSchema(args, ws: ws)
            case "workflow_edit": return try await agentWorkflowEdit(args, ws: ws, conversation: conversation)
            case "asset_upload": return try await agentAssetUpload(args, ws: ws, conversation: conversation)
            case "server_models": return try await agentServerModels(args, ws: ws, conversation: conversation)
            case "queue_inspect": return try await agentQueueInspect(args, ws: ws)
            case "queue_cancel": return try await agentQueueCancel(args, ws: ws)
            case "workflow_run": return try agentWorkflowRun(args, ws: ws, conversation: conversation)
            case "server_status": return try await agentServerStatus(ws: ws)
            case "server_free_memory": return try await agentFreeMemory(args, ws: ws)
            case "workflow_import": return try await agentWorkflowImport(args, ws: ws, conversation: conversation)
            case "asset_list": return try await agentAssetList(args, ws: ws)
            case "asset_manage": return try await agentAssetManage(args, ws: ws)
            case "work_provenance": return try agentWorkProvenance(args, ws: ws, conversation: conversation)
            case "model_resolve_link": return try await agentResolveModelLink(args)
            case "env_vars_status": return agentEnvironmentStatus()
            case "workflow_manage": return try agentWorkflowManage(args, ws: ws, conversation: conversation)
            case "job_recover_outputs": return try await agentRecoverOutputs(args, ws: ws)
            case "comfy_api": return try await agentComfyAPI(args, ws: ws)
            case "ssh_setup": return try await agentSSHSetup(args, ws: ws)
            case "ssh_exec": return try await agentSSHExec(args, ws: ws)
            case "remote_job": return try await agentRemoteJob(args, ws: ws)
            case "machine_status": return try await agentMachineStatus(ws: ws)
            case "comfy_logs": return try await agentComfyLogs(args, ws: ws)
            case "comfy_restart": return try await agentComfyRestart(args, ws: ws)
            case "remote_file": return try await agentRemoteFile(args, ws: ws, conversation: conversation)
            case "model_download": return try await agentModelDownload(args, ws: ws)
            case "custom_nodes": return try await agentCustomNodes(args, ws: ws)
            case "http_request": return try await agentHTTPRequest(args)
            case "read_more": return try agentReadMore(args)
            default: throw AgentToolFailure.usage("Unknown tool \(name).")
            }
        } catch let failure as AgentToolFailure {
            return .failure(failure)
        } catch is CancellationError {
            return .failure(.unavailable("Stopped."))
        } catch {
            return .failure(.server(SecretRedactor.sanitizeErrorMessage(
                error.localizedDescription, fallback: "The server didn’t respond."
            )))
        }
    }

    // MARK: - read_more

    /// Keeps a long text for `read_more`, newest last. Only in memory: after a restart the model asks again.
    func agentKeep(_ text: String) -> String {
        let id = "r-" + UUID().uuidString.prefix(8).lowercased()
        agentLongResults.append((id, text))
        while agentLongResults.count > 1, agentLongResults.count > 24 || agentLongResults.reduce(0, { $0 + $1.text.utf16.count }) > 16_000_000 {
            agentLongResults.removeFirst()
        }
        return id
    }

    /// Puts a text into a receipt. A long one shows its start, or with `ends` its start and its end, and the whole
    /// waits for `read_more`.
    func agentShow(_ text: String, as key: String, in payload: inout [String: Any], ends: Bool = false, limit: Int = AgentToolkit.textLimit) {
        let whole = text as NSString
        guard whole.length > limit else { return payload[key] = text }
        func part(_ from: Int, _ length: Int) -> String {
            whole.substring(with: whole.rangeOfComposedCharacterSequences(for: NSRange(location: from, length: length)))
        }
        let id = agentKeep(text), head = ends ? limit / 4 : limit
        payload[key] = ends
            ? part(0, head) + "\n…(\(whole.length - limit) characters left out)…\n" + part(whole.length - (limit - head), limit - head)
            : part(0, head)
        payload["more"] = (payload["more"] as? [[String: Any]] ?? []) + [["of": key, "result_id": id, "characters": whole.length, "next_offset": head]]
    }

    func agentReadMore(_ args: AgentToolArguments) throws -> AgentToolOutcome {
        guard let id = args.string("result_id") else { throw AgentToolFailure.usage("result_id is required.") }
        guard let text = agentLongResults.first(where: { $0.id == id })?.text else {
            throw AgentToolFailure.notFound("This result is no longer kept.")
        }
        let whole = text as NSString
        var payload: [String: Any] = ["result_id": id, "characters": whole.length]
        if let search = args.string("search") {
            let options: NSRegularExpression.Options = [.caseInsensitive, .anchorsMatchLines]
            let pattern = try (try? NSRegularExpression(pattern: search, options: options))
                ?? NSRegularExpression(pattern: NSRegularExpression.escapedPattern(for: search), options: options)
            var count = 0, shownTo = 0, matches: [[String: Any]] = []
            pattern.enumerateMatches(in: text, range: NSRange(location: 0, length: whole.length)) { match, _, _ in
                guard let range = match?.range, range.length > 0 else { return }
                count += 1
                // What the one before already shows isn't repeated.
                guard matches.count < 20, range.location >= shownTo else { return }
                let start = max(shownTo, range.location - 200), end = min(whole.length, range.location + min(range.length, 400) + 300)
                let around = whole.rangeOfComposedCharacterSequences(for: NSRange(location: start, length: end - start))
                matches.append(["offset": range.location, "text": whole.substring(with: around)])
                shownTo = around.location + around.length
            }
            payload["matches"] = count
            payload["found"] = matches
            return .success(payload, display: ["\(count) matches for \(search)"])
        }
        let offset = min(max(0, args.int("offset") ?? 0), whole.length)
        let range = NSRange(location: offset, length: min(AgentToolkit.textLimit, whole.length - offset))
        let shown = range.length == 0 ? range : whole.rangeOfComposedCharacterSequences(for: range)
        payload["text"] = whole.substring(with: shown)
        if shown.location + shown.length < whole.length { payload["next_offset"] = shown.location + shown.length }
        return .success(payload, display: ["Characters \(shown.location)–\(shown.location + shown.length) of \(whole.length)"])
    }

    // MARK: - Shared lookups

    func agentWorkflows(in ws: Workspace, includeHidden: Bool = false) -> [WorkflowDocument] {
        workflows.filter { $0.workspaceId == ws.id && (includeHidden || !$0.isHidden) }
    }

    /// Lenient workflow lookup; omitted or "active" means the conversation's current workflow.
    func agentWorkflow(_ raw: String?, ws: Workspace, conversation: AgentConversation) throws -> WorkflowDocument {
        if raw == nil || ["active", "current"].contains(raw?.lowercased() ?? "") {
            guard let current = automaticWorkflow(for: conversation) else {
                throw AgentToolFailure.unavailable("This server has no workflows yet.")
            }
            return current
        }
        let all = agentWorkflows(in: ws, includeHidden: true)
        switch AgentToolkit.pick(raw ?? "", in: all, id: \.id, title: \.title) {
        case .found(let workflow): return workflow
        case .missing: throw AgentToolFailure.notFound("No workflow matches \(raw ?? "").", candidates: all.map(\.title))
        case .ambiguous(let matches):
            throw AgentToolFailure.notFound("\(raw ?? "") matches several workflows.", candidates: matches.map { "\($0.title) (\($0.id))" })
        }
    }

    func agentConnection(_ ws: Workspace) throws -> (ServerConnection, String?) {
        guard let conn = connection(for: ws) else { throw AgentToolFailure.unavailable("This server isn’t configured.") }
        return (conn, token(for: conn))
    }

    /// Widget schemas for edits and checks; fetched once when missing.
    func agentSchemas(_ conn: ServerConnection, refresh: Bool = false) async -> [String: [String: NodeInputSchema]] {
        if refresh || objectInfoByConnection[conn.id] == nil { await refreshObjectInfo(for: conn.id) }
        return objectInfoByConnection[conn.id] ?? [:]
    }

    func agentClassSchemas(_ conn: ServerConnection, token: String?) async throws -> [String: NodeClassSchema] {
        if let cached = nodeClassSchemasByConnection[conn.id], !cached.isEmpty { return cached }
        let classes = try await comfyClient.fetchObjectInfoClasses(connection: conn, token: token)
        if connections.contains(where: { $0.id == conn.id && $0.revision == conn.revision }) {
            nodeClassSchemasByConnection[conn.id] = classes
        }
        return classes
    }

    /// Seed, steps, CFG and size from the first node that sets each.
    static func agentSummary(_ workflow: WorkflowDocument) -> [String: Any] {
        var summary: [String: Any] = [:]
        let keys = ["seed": ["seed", "noise_seed"], "steps": ["steps"], "cfg": ["cfg"], "width": ["width"], "height": ["height"]]
        for id in workflow.orderedNodeIDs where !workflow.bypassedNodeIDs.contains(id) {
            guard let node = workflow.nodes[id] else { continue }
            for (name, inputs) in keys where summary[name] == nil {
                for input in inputs {
                    guard let value = node.inputs[input], !value.isLink, let number = value.doubleValue else { continue }
                    summary[name] = number.rounded() == number ? Int(exactly: number) ?? number : number
                    if name == "seed", PortalSeedEngine.isSeedRandom(workflow: workflow, nodeId: id, inputKey: input) {
                        summary[name] = "random"
                    }
                    break
                }
            }
        }
        return summary
    }

    // MARK: - workflow_list

    func agentWorkflowList(_ args: AgentToolArguments, ws: Workspace, conversation: AgentConversation) -> AgentToolOutcome {
        let query = args.string("query")?.lowercased()
        let items = agentWorkflows(in: ws, includeHidden: args.bool("include_hidden") ?? false)
            .filter { query == nil || $0.title.lowercased().contains(query ?? "") }
            .sorted { ($0.isFavorite ? 0 : 1, $0.title) < ($1.isFavorite ? 0 : 1, $1.title) }
        let active = automaticWorkflow(for: conversation)?.id
        let rows: [[String: Any]] = items.map { wf in
            var row: [String: Any] = [
                "id": wf.id, "title": wf.title, "source": wf.source.rawValue, "node_count": wf.nodes.count,
                "is_favorite": wf.isFavorite, "is_hidden": wf.isHidden, "summary": Self.agentSummary(wf),
                "saved_at": wf.savedAt,
            ]
            if let sync = wf.serverSync {
                if sync.sourceMissing { row["sync_notice"] = "Source removed" }
                else if sync.incoming != nil { row["sync_notice"] = "Update available" }
            }
            if wf.id == active { row["active"] = true }
            return row
        }
        return .success(
            ["active_workflow_id": active ?? NSNull(), "workflows": rows],
            display: items.map { "\($0.title) · \($0.nodes.count) nodes\($0.id == active ? " · current" : "")" }
        )
    }

    // MARK: - workflow_inspect

    func agentWorkflowInspect(_ args: AgentToolArguments, ws: Workspace, conversationId: String) async throws -> AgentToolOutcome {
        guard let conversation = conversations.first(where: { $0.id == conversationId }) else {
            throw AgentToolFailure.unavailable("The conversation ended.")
        }
        let wf = try agentWorkflow(args.string("workflow"), ws: ws, conversation: conversation)
        var outcome: AgentToolOutcome
        let ids = args.strings("node_ids")
        if ids.isEmpty {
            outcome = Self.agentWorkflowIndex(wf)
        } else {
            let schemas: [String: [String: NodeInputSchema]]
            if let conn = connection(for: ws) { schemas = await agentSchemas(conn) } else { schemas = [:] }
            outcome = try Self.agentNodeDetails(wf, ids: Array(ids.prefix(20)), schemas: schemas)
        }
        if args.bool("focus") == true, let ci = conversations.firstIndex(where: { $0.id == conversationId }) {
            conversations[ci].trackedWorkflowId = wf.id
            saveToDisk()
            outcome.receipt["focused"] = true
        }
        return outcome
    }

    static func agentWorkflowIndex(_ wf: WorkflowDocument) -> AgentToolOutcome {
        let nodes: [[String: Any]] = wf.orderedNodeIDs.compactMap { id in
            guard let node = wf.nodes[id] else { return nil }
            let links: [[String: Any]] = node.inputs.keys.sorted().compactMap { key in
                guard case .link(let source, let output) = node.inputs[key] else { return nil }
                return ["input_key": key, "source_node_id": source, "output_index": output]
            }
            var row: [String: Any] = [
                "id": id, "title": node.title, "class_type": node.classType, "editable_keys": node.editableInputKeys,
            ]
            if wf.pinnedNodeIDs.contains(id) { row["pinned"] = true }
            if wf.bypassedNodeIDs.contains(id) { row["bypassed"] = true }
            if !links.isEmpty { row["links"] = links }
            return row
        }
        let groups: [[String: Any]] = wf.groups.map { group in
            ["id": group.id, "title": group.title, "is_subgraph": group.isSubgraph, "node_ids": group.nodeIDs]
        }
        var payload: [String: Any] = [
            "workflow_id": wf.id, "title": wf.title, "graph_fingerprint": wf.graphFingerprint, "nodes": nodes,
        ]
        if !groups.isEmpty { payload["groups"] = groups }
        return .success(payload, display: ["\(wf.title) · \(nodes.count) nodes"])
    }

    static func agentNodeDetails(
        _ wf: WorkflowDocument, ids: [String], schemas: [String: [String: NodeInputSchema]]
    ) throws -> AgentToolOutcome {
        var missing: [String] = []
        let nodes: [[String: Any]] = ids.compactMap { id in
            guard let node = wf.nodes[id] else { missing.append(id); return nil }
            let classSchemas = schemas[node.classType] ?? [:]
            let seeds = Set(PortalSeedEngine.seedInputs(for: node).map(\.input))
            var inputs: [String: Any] = [:]
            for (key, value) in node.inputs {
                let schema = PortalDynamicInputs.resolveInputSpec(classSchemas: classSchemas, key: key, inputs: node.inputs)
                var entry: [String: Any] = [:]
                if case .link(let source, let output) = value {
                    entry["link"] = ["source_node_id": source, "output_index": output]
                } else if PortalDynamicInputs.isSensitiveField(classType: node.classType, key: key, schema: schema, value: value) {
                    entry["value"] = "[Private]"
                } else {
                    entry["value"] = clippedJSON(value)
                }
                if seeds.contains(key) {
                    entry["seed_mode"] = PortalSeedEngine.isSeedRandom(workflow: wf, nodeId: id, inputKey: key) ? "random" : "fixed"
                }
                if let schema { entry.merge(schemaSummary(schema, preview: 15)) { current, _ in current } }
                inputs[key] = entry
            }
            var row: [String: Any] = ["id": id, "title": node.title, "class_type": node.classType, "inputs": inputs]
            if wf.pinnedNodeIDs.contains(id) { row["pinned"] = true }
            if wf.bypassedNodeIDs.contains(id) { row["bypassed"] = true }
            return row
        }
        guard !nodes.isEmpty else {
            throw AgentToolFailure.notFound("No such nodes in \(wf.title).", candidates: Array(wf.orderedNodeIDs.prefix(40)))
        }
        var payload: [String: Any] = ["workflow_id": wf.id, "graph_fingerprint": wf.graphFingerprint, "nodes": nodes]
        if !missing.isEmpty { payload["missing_node_ids"] = missing }
        return .success(payload, display: nodes.compactMap { "\($0["id"] ?? "") · \($0["title"] ?? "")" })
    }

    static func clippedJSON(_ value: NodeValue, limit: Int = 4000) -> Any {
        if case .string(let text) = value, text.count > limit {
            return String(text.prefix(limit)) + "…(\(text.count) characters)"
        }
        return value.toJSONObject()
    }

    static func schemaSummary(_ schema: NodeInputSchema, preview: Int?, filter: String? = nil) -> [String: Any] {
        var entry: [String: Any] = ["kind": schema.kind.rawValue]
        if let min = schema.min { entry["min"] = min }
        if let max = schema.max { entry["max"] = max }
        if let step = schema.step { entry["step"] = step }
        if let value = schema.defaultValue { entry["default"] = value.toJSONObject() }
        if !schema.options.isEmpty {
            let options = filter.map { text in schema.options.filter { $0.localizedCaseInsensitiveContains(text) } } ?? schema.options
            entry["options_total"] = schema.options.count
            if let filter { entry["options_matching"] = options.count; entry["filter"] = filter }
            entry[preview == nil ? "options" : "options_preview"] = Array(options.prefix(preview ?? 300))
        }
        if let children = schema.dynamicChildren, !children.isEmpty { entry["dynamic_children"] = children.mapValues { Array($0.keys).sorted() } }
        return entry
    }

    // MARK: - node_schema

    func agentNodeSchema(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        let (conn, tok) = try agentConnection(ws)
        let classes = try await agentClassSchemas(conn, token: tok)
        guard let raw = args.string("class_type") else {
            let search = args.string("search")
            let matches = classes.values
                .filter { cls in
                    guard let search else { return true }
                    return cls.classType.localizedCaseInsensitiveContains(search)
                        || (cls.displayName?.localizedCaseInsensitiveContains(search) ?? false)
                }
                .sorted { $0.classType < $1.classType }
            let rows: [[String: Any]] = matches.prefix(search == nil ? 400 : 80).map { cls in
                var row: [String: Any] = ["class_type": cls.classType]
                if let name = cls.displayName, name != cls.classType { row["display_name"] = name }
                if cls.outputNode { row["output_node"] = true }
                return row
            }
            return .success(
                ["total_classes": classes.count, "matching": matches.count, "matches": rows],
                display: ["\(matches.count) node classes" + (search.map { " matching \($0)" } ?? "")]
                    + matches.prefix(20).map(\.classType)
            )
        }
        let cls: NodeClassSchema
        if let exact = classes[raw] {
            cls = exact
        } else if let folded = classes.values.first(where: { $0.classType.caseInsensitiveCompare(raw) == .orderedSame }) {
            cls = folded
        } else {
            let near = classes.keys.filter { $0.localizedCaseInsensitiveContains(raw) }.sorted()
            throw AgentToolFailure.notFound("\(raw) isn’t installed on this server.", candidates: near)
        }
        let focus = args.string("input_key")
        let filter = args.string("filter")
        var inputs: [String: Any] = [:]
        for (key, schema) in cls.inputs where focus == nil || key == focus {
            let full = key == focus || schema.options.count <= 30
            inputs[key] = Self.schemaSummary(schema, preview: full ? nil : 15, filter: filter)
        }
        if let focus, inputs.isEmpty {
            throw AgentToolFailure.notFound("\(cls.classType) has no input \(focus).", candidates: cls.inputs.keys.sorted())
        }
        var payload: [String: Any] = ["class_type": cls.classType, "output_types": cls.outputTypes, "inputs": inputs]
        if let name = cls.displayName { payload["display_name"] = name }
        if let description = cls.description, !description.isEmpty { payload["description"] = String(description.prefix(600)) }
        if cls.outputNode { payload["output_node"] = true }
        return .success(payload, display: ["\(cls.classType) · \(cls.inputs.count) inputs"])
    }

    // MARK: - workflow_edit

    func agentWorkflowEdit(_ args: AgentToolArguments, ws: Workspace, conversation: AgentConversation) async throws -> AgentToolOutcome {
        let wf = try agentWorkflow(args.string("workflow"), ws: ws, conversation: conversation)
        let schemas: [String: [String: NodeInputSchema]]
        if let conn = connection(for: ws) { schemas = await agentSchemas(conn) } else { schemas = [:] }
        let plan = try AgentWorkflowEdit.plan(args, workflow: wf, schemas: schemas)
        var outcome = try commitAgentEdit(plan, to: wf.id, ws: ws, reason: args.string("reason"))
        if schemas.isEmpty { outcome.receipt["unchecked"] = "The server sent no node definitions, so the values were not checked against it." }
        return outcome
    }

    /// Applies a validated plan right away and returns an undoable change card.
    func commitAgentEdit(_ plan: AgentWorkflowEdit.Plan, to workflowId: String, ws: Workspace, reason: String?) throws -> AgentToolOutcome {
        guard let index = workflows.firstIndex(where: { $0.id == workflowId && $0.workspaceId == ws.id }) else {
            throw AgentToolFailure.unavailable("The workflow is no longer on this server.")
        }
        let wf = workflows[index]
        guard !plan.isEmpty else {
            return .success(["workflow_id": wf.id, "changed": 0, "unchanged": plan.unchanged],
                            display: ["No changes needed in \(wf.title)"])
        }
        var proposal = AgentEditProposal(
            workflowId: wf.id, workspaceId: ws.id, binding: nil, changes: plan.changes,
            resolution: .applied, issue: nil, toggles: plan.toggles.isEmpty ? nil : plan.toggles
        )
        let updated: WorkflowDocument
        do {
            updated = try AgentWorkflowEdit.apply(proposal, to: wf, undo: false)
        } catch {
            throw AgentToolFailure.unavailable(error.localizedDescription)
        }
        workflows[index] = updated
        if activeRunSession?.isSnapshotDraft == false && activeRunSession?.sourceWorkflowId == wf.id {
            activeRunSession?.document = updated
        }
        saveToDisk()
        proposal.binding = connection(for: ws).map {
            AgentProposalBinding(workspaceId: ws.id, connectionId: $0.id, connectionRevision: $0.revision,
                                 workflowId: wf.id, graphFingerprint: updated.graphFingerprint)
        }
        let applied: [[String: Any]] = plan.changes.map { change in
            var row: [String: Any] = ["node_id": change.nodeId, "input_key": change.inputKey, "value": Self.clippedJSON(change.after, limit: 400)]
            if change.seedWasRandom != nil { row["seed_mode"] = change.seedRandomAfter == true ? "random" : "fixed" }
            return row
        }
        let toggles: [[String: Any]] = plan.toggles.map {
            ["node_id": $0.nodeId, $0.kind == .bypass ? "bypassed" : "pinned": $0.after]
        }
        var payload: [String: Any] = [
            "workflow_id": wf.id, "graph_fingerprint": updated.graphFingerprint, "applied": applied,
            "note": "Applied. The user can undo from the chat.",
        ]
        if !toggles.isEmpty { payload["toggles"] = toggles }
        if !plan.unchanged.isEmpty { payload["unchanged"] = plan.unchanged }
        if let reason { payload["reason"] = reason }
        var outcome = AgentToolOutcome.success(payload, display: [])
        outcome.edit = proposal
        return outcome
    }

    // MARK: - asset_upload

    func agentAttachment(_ raw: String, in conversation: AgentConversation) throws -> AgentAttachment {
        let all = conversation.messages.flatMap(\.attachments) + conversation.pendingAttachments
        var seen = Set<String>()
        let unique = all.reversed().filter { seen.insert($0.id).inserted }
        switch AgentToolkit.pick(raw, in: unique, id: \.id, title: \.name) {
        case .found(let attachment): return attachment
        case .ambiguous(let matches): return matches[0]
        case .missing: throw AgentToolFailure.notFound("No attachment matches \(raw).", candidates: unique.map { "\($0.name) (\($0.id))" })
        }
    }

    static func mimeType(for filename: String) -> String {
        UTType(filenameExtension: (filename as NSString).pathExtension.lowercased())?.preferredMIMEType ?? "application/octet-stream"
    }

    func agentAssetUpload(_ args: AgentToolArguments, ws: Workspace, conversation: AgentConversation) async throws -> AgentToolOutcome {
        guard let ref = args.string("attachment_id") else { throw AgentToolFailure.usage("attachment_id is required.") }
        let attachment = try agentAttachment(ref, in: conversation)
        guard let file = attachment.localFilename else {
            throw AgentToolFailure.unavailable("\(attachment.name) has no file to upload.")
        }
        let url = persistence.mediaDirectory.appendingPathComponent(file)
        var filename = args.string("filename") ?? attachment.name
        let ext = (file as NSString).pathExtension
        if (filename as NSString).pathExtension.isEmpty, !ext.isEmpty { filename += ".\(ext)" }
        let asset = try await uploadServerAsset(
            forWorkspaceId: ws.id, fileURL: url, filename: filename, mimeType: Self.mimeType(for: filename)
        )
        var payload: [String: Any] = ["asset": Self.assetRow(asset)]
        var display = ["Uploaded \(asset.displayTitle)"]
        var outcome = AgentToolOutcome.success(payload, display: display)
        if let bind = args.object("bind") {
            let bind = AgentToolArguments(bind)
            let wf = try agentWorkflow(bind.string("workflow"), ws: ws, conversation: conversation)
            guard let nodeId = bind.string("node_id"), let node = wf.nodes[nodeId] else {
                throw AgentToolFailure.notFound("Uploaded, but the node to bind wasn’t found.", candidates: Array(wf.orderedNodeIDs.prefix(40)))
            }
            let key = bind.string("input_key")
                ?? ["image", "video", "file", "upload", "audio"].first { node.inputs[$0] != nil }
                ?? node.editableInputKeys.first ?? "image"
            if let conn = connection(for: ws) {
                _ = await agentSchemas(conn)
                _ = rememberUploadedInput(asset.loaderPath, connection: conn, classType: node.classType, key: key)
            }
            let schemas = connection(for: ws).flatMap { objectInfoByConnection[$0.id] } ?? [:]
            let plan = try AgentWorkflowEdit.plan(
                AgentToolArguments(["changes": [["node_id": nodeId, "input_key": key, "value": asset.loaderPath]]]),
                workflow: wf, schemas: schemas
            )
            outcome = try commitAgentEdit(plan, to: wf.id, ws: ws, reason: "Use \(asset.displayTitle)")
            payload["bound"] = ["workflow_id": wf.id, "node_id": nodeId, "input_key": key]
            display.append("Set \(node.title) · \(key)")
            outcome.receipt.merge(payload) { _, new in new }
            outcome.display = display
        }
        return outcome
    }

    static func assetRow(_ asset: ServerAssetItem) -> [String: Any] {
        var row: [String: Any] = ["id": asset.id, "name": asset.displayTitle, "loader_path": asset.loaderPath, "kind": asset.kind.rawValue]
        if let width = asset.width { row["width"] = width }
        if let height = asset.height { row["height"] = height }
        if let duration = asset.durationSeconds { row["duration_sec"] = duration }
        if let size = asset.sizeBytes { row["size_bytes"] = size }
        return row
    }

    // MARK: - server_models

    static let modelFolderByInput: [String: String] = [
        "ckpt_name": "checkpoints", "lora_name": "loras", "vae_name": "vae", "control_net_name": "controlnet",
        "unet_name": "diffusion_models", "clip_name": "text_encoders", "clip_name1": "text_encoders",
        "clip_name2": "text_encoders", "model_name": "upscale_models", "style_model_name": "style_models",
        "clip_vision": "clip_vision", "gligen_name": "gligen", "hypernetwork_name": "hypernetworks",
    ]

    /// Model-like combo values that the server doesn't list, with nearby alternatives.
    static func missingModels(in wf: WorkflowDocument, schemas: [String: [String: NodeInputSchema]]) -> [[String: Any]] {
        wf.orderedNodeIDs.flatMap { id -> [[String: Any]] in
            guard !wf.bypassedNodeIDs.contains(id), let node = wf.nodes[id] else { return [] }
            return node.inputs.keys.sorted().compactMap { key in
                guard let value = node.inputs[key], case .string(let name) = value,
                      NodeModelHelpers.fileExtensions.contains((name as NSString).pathExtension.lowercased()) else { return nil }
                let schema = PortalDynamicInputs.resolveInputSpec(classSchemas: schemas[node.classType] ?? [:], key: key, inputs: node.inputs)
                guard let schema, schema.kind == .combo, !schema.options.contains(name) else { return nil }
                var row: [String: Any] = [
                    "node_id": id, "node_title": node.title, "input_key": key, "current_value": name,
                    "available_alternatives": AgentWorkflowEdit.suggestions(for: name, in: schema.options, limit: 10),
                ]
                if let folder = modelFolderByInput[key] { row["folder"] = folder }
                return row
            }
        }
    }

    func agentServerModels(_ args: AgentToolArguments, ws: Workspace, conversation: AgentConversation) async throws -> AgentToolOutcome {
        let (conn, tok) = try agentConnection(ws)
        let limit = args.limit("limit", default: 100, max: 300)
        let query = args.string("query")
        if let check = args.string("check_workflow") {
            let wf = try agentWorkflow(check, ws: ws, conversation: conversation)
            let schemas = await agentSchemas(conn, refresh: true)
            guard !schemas.isEmpty else { throw AgentToolFailure.server("Couldn’t read the server’s node list.") }
            let missing = Self.missingModels(in: wf, schemas: schemas)
            return .success(
                ["workflow_check": ["workflow_id": wf.id, "all_present": missing.isEmpty, "missing": missing]],
                display: missing.isEmpty ? ["\(wf.title): every model is on the server"]
                    : missing.map { "Missing \($0["current_value"] ?? "") · \($0["node_title"] ?? "")" }
            )
        }
        if let folder = args.string("folder") {
            let names = try await comfyClient.listModelNames(connection: conn, token: tok, folder: folder)
            let matches = query.map { q in names.filter { $0.localizedCaseInsensitiveContains(q) } } ?? names
            return .success(
                ["folder": folder, "total": names.count, "matching": matches.count, "models": Array(matches.prefix(limit))],
                display: ["\(folder) · \(matches.count)"] + matches.prefix(limit).map { $0 }
            )
        }
        let folders = try await comfyClient.listModelFolders(connection: conn, token: tok)
        let client = comfyClient
        let listed = await withTaskGroup(of: (String, [String]?).self) { group in
            for folder in folders {
                group.addTask { (folder, try? await client.listModelNames(connection: conn, token: tok, folder: folder)) }
            }
            var result: [String: [String]] = [:]
            for await (folder, names) in group { if let names { result[folder] = names } }
            return result
        }
        if let query {
            let models = listed.keys.sorted().flatMap { folder in
                (listed[folder] ?? []).filter { $0.localizedCaseInsensitiveContains(query) }.map { ["folder": folder, "name": $0] }
            }
            return .success(["query": query, "matching": models.count, "models": Array(models.prefix(limit))],
                            display: models.prefix(limit).map { "\($0["folder"] ?? "") · \($0["name"] ?? "")" })
        }
        let rows = folders.map { ["folder": $0, "count": listed[$0]?.count ?? 0] as [String: Any] }
        return .success(["folders": rows],
                        display: rows.filter { ($0["count"] as? Int ?? 0) > 0 }.map { "\($0["folder"] ?? "") · \($0["count"] ?? 0)" })
    }

    // MARK: - queue_inspect

    static func agentJobRow(_ job: GenerationJob, detailed: Bool = false) -> [String: Any] {
        var row: [String: Any] = [
            "job_id": job.id, "workflow_id": job.workflowId, "workflow_title": job.workflowTitle,
            "phase": job.phase.rawValue, "origin": job.origin.rawValue,
        ]
        if let prompt = job.promptId { row["prompt_id"] = prompt }
        if job.phase == .generating || job.phase == .saving {
            if let overall = agentRunProgress(job) { row["workflow_progress"] = (overall * 1000).rounded() / 1000 }
            row["node_progress"] = (job.progress * 1000).rounded() / 1000
            if let node = job.currentNodeId {
                row["current_node_id"] = node
                if let title = job.frozenWorkflow.nodes[node]?.title { row["current_node_title"] = title }
            }
            if let step = job.stepValue { row["step_value"] = step }
            if let max = job.stepMax { row["step_max"] = max }
            if let done = job.completedNodes { row["completed_nodes"] = done }
            if let total = job.totalNodes { row["total_nodes"] = total }
        }
        if let position = job.queuePosition { row["queue_position"] = position }
        if let duration = job.durationSeconds { row["duration_sec"] = Int(duration.rounded()) }
        if !job.savedWorkIds.isEmpty { row["saved_work_ids"] = job.savedWorkIds }
        if let error = job.errorMessage { row["error_message"] = String(error.prefix(800)) }
        if let diagnostic = job.failureDiagnostic {
            var info: [String: Any] = ["kind": diagnostic.kind.rawValue, "suggestion": diagnostic.suggestion]
            if let node = diagnostic.nodeId { info["node_id"] = node }
            if let title = diagnostic.nodeTitle { info["node_title"] = title }
            if let field = diagnostic.fieldName { info["field_name"] = field }
            row["diagnostic"] = info
        }
        if detailed {
            row["summary"] = agentSummary(job.frozenWorkflow)
            row["created_at"] = job.createdAt
            if let missing = job.missingOutputs, !missing.isEmpty { row["missing_outputs"] = missing.count }
        }
        return row
    }

    /// Whole-run progress: the recorded value, else completed nodes plus the current step.
    static func agentRunProgress(_ job: GenerationJob) -> Double? {
        if let overall = job.workflowProgress { return min(1, max(0, overall)) }
        let step: Double? = if let value = job.stepValue, let max = job.stepMax, max > 0 { Double(value) / Double(max) } else { nil }
        return PortalWorkflowProgress.fraction(completed: job.completedNodes, total: job.totalNodes, step: step)
    }

    func agentQueueInspect(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        let local = jobs.filter { $0.workspaceId == ws.id }.sorted { $0.createdAt > $1.createdAt }
        if let ref = args.string("job_id") {
            guard let job = local.first(where: { $0.id == ref || $0.promptId == ref }) else {
                throw AgentToolFailure.notFound("No run \(ref) on this server.", candidates: local.prefix(10).map(\.id))
            }
            return .success(["job": Self.agentJobRow(job, detailed: true)], display: ["\(job.workflowTitle) · \(job.phase.rawValue)"])
        }
        var payload: [String: Any] = [:]
        var display: [String] = []
        let open = local.filter(\.phase.isOpen)
        let running = open.filter { $0.phase == .generating || $0.phase == .saving }
        payload["running"] = running.map { Self.agentJobRow($0) }
        payload["waiting"] = open.filter { $0.phase != .generating && $0.phase != .saving }.map { Self.agentJobRow($0) }
        for job in running {
            let percent = Self.agentRunProgress(job).map { " · \(Int(($0 * 100).rounded()))%" } ?? ""
            display.append("Running \(job.workflowTitle)\(percent)")
        }
        if let conn = connection(for: ws), let queue = try? await comfyClient.fetchQueue(connection: conn, token: token(for: conn)) {
            let owned = Set(local.compactMap(\.promptId))
            let foreignRunning = queue.runningPromptIDs.filter { !owned.contains($0) }
            let foreignPending = queue.pendingPromptIDs.filter { !owned.contains($0) }
            payload["server_queue"] = [
                "running_count": queue.runningPromptIDs.count, "pending_count": queue.pendingPromptIDs.count,
                "other_clients": ["running_prompt_ids": foreignRunning, "pending_prompt_ids": Array(foreignPending.prefix(30))],
            ]
            display.append("Server queue · \(queue.runningPromptIDs.count) running · \(queue.pendingPromptIDs.count) pending")
        } else {
            payload["server_queue"] = NSNull()
            display.append("Server queue unavailable")
        }
        let limit = args.limit("history_limit", default: 10, max: 30)
        let recent = local.filter { !$0.phase.isOpen }.prefix(limit)
        payload["recent_jobs"] = recent.map { Self.agentJobRow($0) }
        display += recent.prefix(5).map { "\($0.workflowTitle) · \($0.phase.rawValue)" }
        return .success(payload, display: display)
    }

    // MARK: - queue_cancel

    func agentQueueCancel(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        guard let target = args.string("target") else { throw AgentToolFailure.usage("target is required.") }
        let (conn, tok) = try agentConnection(ws)
        let local = jobs.filter { $0.workspaceId == ws.id && $0.phase.isOpen }
        let queue = try? await comfyClient.fetchQueue(connection: conn, token: tok)
        let owned = Set(jobs.filter { $0.workspaceId == ws.id }.compactMap(\.promptId))
        var stopped: [String] = []
        var removed: [String] = []

        func stopRemote(_ promptId: String) async throws {
            let stats = try? await comfyClient.checkSystemStats(connection: conn, token: tok)
            if ComfyAPIClient.supportsTargetedInterrupt(version: stats?.comfyVersion) {
                try await comfyClient.interrupt(connection: conn, token: tok, promptId: promptId)
            } else {
                _ = try await comfyClient.rawRequest(connection: conn, token: tok, method: "POST", path: "/interrupt", body: [String: Any]())
            }
        }

        let lower = target.lowercased()
        if lower == "running" || lower == "all" {
            for job in local where job.phase == .generating || job.phase == .saving || job.phase == .unknown {
                if await cancelJob(job.id) { stopped.append(job.promptId ?? job.id) }
            }
            for prompt in queue?.runningPromptIDs ?? [] where !owned.contains(prompt) {
                try await stopRemote(prompt)
                stopped.append(prompt)
            }
        }
        if lower == "all_pending" || lower == "all" {
            let pending = local.filter { $0.phase == .waiting || $0.phase == .submitting }
            for job in pending where await cancelQueuedJob(job.id) { removed.append(job.promptId ?? job.id) }
            let foreign = (queue?.pendingPromptIDs ?? []).filter { !owned.contains($0) }
            if !foreign.isEmpty {
                try await comfyClient.deleteQueueItems(connection: conn, token: tok, promptIds: foreign)
                removed += foreign
            }
        }
        if !["running", "all", "all_pending"].contains(lower) {
            if let job = local.first(where: { $0.id == target || $0.promptId == target }) {
                let ok = job.phase == .waiting ? await cancelQueuedJob(job.id) : await cancelJob(job.id)
                guard ok else { throw AgentToolFailure.unavailable("\(job.workflowTitle) couldn’t be stopped right now.") }
                (job.phase == .waiting ? { removed.append(target) } : { stopped.append(target) })()
            } else if queue?.runningPromptIDs.contains(target) == true {
                try await stopRemote(target)
                stopped.append(target)
            } else if queue?.pendingPromptIDs.contains(target) == true {
                try await comfyClient.deleteQueueItems(connection: conn, token: tok, promptIds: [target])
                removed.append(target)
            } else {
                throw AgentToolFailure.notFound("\(target) isn’t running or queued.", candidates: local.map(\.id) + (queue?.pendingPromptIDs ?? []))
            }
        }
        await refreshQueue(workspaceId: ws.id)
        let display = (stopped.isEmpty && removed.isEmpty) ? ["Nothing to stop"]
            : ["Stopped \(stopped.count) · removed \(removed.count) from the queue"]
        return .success(["stopped": stopped, "removed": removed], display: display)
    }
}
