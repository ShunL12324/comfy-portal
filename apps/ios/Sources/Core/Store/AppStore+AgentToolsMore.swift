import Foundation

/// P1 and P2 Agent tools: runs, server health, imports, assets, provenance, links, library and raw API.
extension AppStore {
    // MARK: - workflow_run

    func agentWorkflowRun(_ args: AgentToolArguments, ws: Workspace, conversation: AgentConversation) throws -> AgentToolOutcome {
        let wf = try agentWorkflow(args.string("workflow"), ws: ws, conversation: conversation)
        let conn = try agentConnection(ws).0
        guard let job = submitGeneration(workflowId: wf.id, origin: .agent) else {
            throw AgentToolFailure.unavailable("Couldn’t submit \(wf.title). Check the workflow and the server.")
        }
        var outcome = AgentToolOutcome.success(
            ["job_id": job.id, "workflow_id": wf.id, "workflow_title": wf.title,
             "note": "Submitted. Use queue_inspect for progress."],
            display: []
        )
        outcome.run = AgentRunProposal(
            workflowId: wf.id, workspaceId: ws.id, workflowTitle: wf.title,
            summary: args.string("note") ?? "\(wf.nodes.count) nodes · \(conn.host)",
            binding: AgentProposalBinding(workspaceId: ws.id, connectionId: conn.id, connectionRevision: conn.revision,
                                          workflowId: wf.id, graphFingerprint: wf.graphFingerprint),
            resolution: .applied, jobId: job.id
        )
        return outcome
    }

    // MARK: - server_status / server_free_memory

    func agentServerStatus(ws: Workspace) async throws -> AgentToolOutcome {
        let (conn, tok) = try agentConnection(ws)
        let stats = try await comfyClient.checkSystemStats(connection: conn, token: tok)
        markConnectionReachable(conn.id, revision: conn.revision)
        let cpe = (try? await comfyClient.listServerWorkflows(connection: conn, token: tok)) != nil
        let assets = serverAssetsByServerKey[Self.serverAssetsKey(for: conn)]?.capability
        var payload: [String: Any] = [
            "online": true, "host": conn.host,
            "capabilities": [
                "assets_api": assets.map { String(describing: $0) } ?? "unknown",
                "cpe_workflow_sync": cpe,
                "targeted_interrupt": ComfyAPIClient.supportsTargetedInterrupt(version: stats.comfyVersion),
            ],
        ]
        if let latency = stats.latencyMs { payload["latency_ms"] = latency }
        if let version = stats.comfyVersion { payload["comfy_version"] = version }
        if let gpu = stats.gpuName { payload["gpu_name"] = gpu }
        if let used = stats.vramUsedGB { payload["vram_used_gb"] = (used * 100).rounded() / 100 }
        if let total = stats.vramTotalGB { payload["vram_total_gb"] = (total * 100).rounded() / 100 }
        return .success(payload, display: Self.statusLines(stats, of: conn))
    }

    /// First the graphics card and what is free on it, then where that is.
    static func statusLines(_ stats: ComfyServerStats, of connection: ServerConnection) -> [String] {
        var card = connection
        card.gpuName = stats.gpuName
        card.vramText = nil
        card.vramTotalGB = nil
        var memory = stats.vramText
        if let used = stats.vramUsedGB, let total = stats.vramTotalGB {
            memory = String(format: "%.1f of %.0f GB free", max(0, total - used), total)
        }
        return [
            [card.hardwareSummaryText, memory],
            [stats.comfyVersion.map { "ComfyUI \($0)" }, connection.host]
        ].map { $0.compactMap { $0 }.joined(separator: " · ") }.filter { !$0.isEmpty }
    }

    func agentFreeMemory(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        let (conn, tok) = try agentConnection(ws)
        try await comfyClient.freeMemory(
            connection: conn, token: tok,
            unloadModels: args.bool("unload_models") ?? true, freeMemory: args.bool("free_memory") ?? true
        )
        var payload: [String: Any] = [:]
        var display = ["Asked the server to free memory"]
        if let stats = try? await comfyClient.checkSystemStats(connection: conn, token: tok) {
            if let used = stats.vramUsedGB { payload["vram_used_after_gb"] = (used * 100).rounded() / 100 }
            if let text = stats.vramText { display.append("VRAM now \(text)") }
        }
        return .success(payload, display: display)
    }

    // MARK: - workflow_import

    func agentWorkflowImport(_ args: AgentToolArguments, ws: Workspace, conversation: AgentConversation) async throws -> AgentToolOutcome {
        switch args.string("mode")?.lowercased() {
        case "attachment":
            guard let ref = args.string("attachment_id") else { throw AgentToolFailure.usage("attachment_id is required.") }
            let attachment = try agentAttachment(ref, in: conversation)
            let data: Data
            if let file = attachment.localFilename,
               let stored = try? Data(contentsOf: persistence.mediaDirectory.appendingPathComponent(file)) {
                data = stored
            } else if let text = attachment.textPreview {
                data = Data(text.utf8)
            } else {
                throw AgentToolFailure.unavailable("\(attachment.name) has no readable content.")
            }
            guard activeWorkspaceId == ws.id else { throw AgentToolFailure.unavailable("Switch to \(ws.name) first.") }
            let base = args.string("title") ?? (attachment.name as NSString).deletingPathExtension
            let doc: WorkflowDocument
            do {
                doc = try importWorkflow(data: data, title: nextAvailableWorkflowName(base: base, inWorkspaceId: ws.id))
            } catch {
                throw AgentToolFailure.rejected("This file isn’t a ComfyUI workflow: \(error.localizedDescription)", errors: [])
            }
            return .success(["workflow_id": doc.id, "title": doc.title, "node_count": doc.nodes.count],
                            display: ["Added \(doc.title) · \(doc.nodes.count) nodes"])
        case "duplicate":
            let source = try agentWorkflow(args.string("source_workflow"), ws: ws, conversation: conversation)
            let name = nextAvailableWorkflowName(base: args.string("title") ?? source.title, inWorkspaceId: ws.id,
                                                 forceCopySuffix: args.string("title") == nil)
            let result = commitReviewedWorkflow(
                document: source, name: name, targetWorkspaceId: ws.id,
                targetSnapshot: captureTargetSnapshot(workspaceId: ws.id),
                coverImageFilename: source.coverImageFilename, coverWorkId: source.coverWorkId,
                clearCover: false, openInRunEdit: false, isCrossWorkspace: false
            )
            switch result {
            case .success(let doc):
                return .success(["workflow_id": doc.id, "title": doc.title, "node_count": doc.nodes.count],
                                display: ["Copied to \(doc.title)"])
            case .failure(let error):
                throw AgentToolFailure.unavailable(error.localizedDescription)
            }
        case "server_sync":
            await syncServerWorkflows(for: ws.id, showUserFeedback: false)
            let synced = agentWorkflows(in: ws, includeHidden: true).filter { $0.serverSync != nil }
            let updates = synced.filter { $0.serverSync?.incoming != nil }.map(\.title)
            return .success(["server_workflows": synced.count, "updates_available": updates,
                             "status": String(describing: serverSyncStatus(for: ws.id))],
                            display: ["\(synced.count) server workflows" + (updates.isEmpty ? "" : " · \(updates.count) updates")])
        default:
            throw AgentToolFailure.usage("mode must be attachment, duplicate or server_sync.")
        }
    }

    // MARK: - asset_list / asset_manage

    func agentAssetList(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        _ = try agentConnection(ws)
        if args.bool("refresh") == true || serverAssetsSnapshot(forWorkspaceId: ws.id) == nil {
            await refreshServerAssets(forWorkspaceId: ws.id)
        }
        let kind = args.string("kind")?.lowercased()
        let items = filteredServerAssets(forWorkspaceId: ws.id, query: args.string("query") ?? "")
            .filter { kind == nil || $0.kind.rawValue == kind }
        let limit = args.limit("limit", default: 50, max: 200)
        let capability = serverAssetsSnapshot(forWorkspaceId: ws.id)?.capability
        return .success(
            ["capability": capability.map { String(describing: $0) } ?? "unknown", "total_count": items.count,
             "assets": items.prefix(limit).map(Self.assetRow)],
            display: ["\(items.count) assets"] + items.prefix(limit).map { "\($0.displayTitle) · \($0.kind.rawValue)" }
        )
    }

    func agentAssets(_ refs: [String], ws: Workspace) async throws -> [ServerAssetItem] {
        if serverAssetsSnapshot(forWorkspaceId: ws.id) == nil { await refreshServerAssets(forWorkspaceId: ws.id) }
        let all = filteredServerAssets(forWorkspaceId: ws.id)
        return try refs.map { ref in
            switch AgentToolkit.pick(ref, in: all, id: \.id, title: \.displayTitle) {
            case .found(let asset): return asset
            case .missing: throw AgentToolFailure.notFound("No server asset matches \(ref).")
            case .ambiguous(let matches): throw AgentToolFailure.notFound("\(ref) matches several assets.", candidates: matches.map(\.displayTitle))
            }
        }
    }

    func agentAssetManage(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        _ = try agentConnection(ws)
        let refs = Array(args.strings("asset_ids").prefix(50))
        guard !refs.isEmpty else { throw AgentToolFailure.usage("asset_ids is required.") }
        let assets = try await agentAssets(refs, ws: ws)
        switch args.string("action")?.lowercased() {
        case "rename":
            guard let name = args.string("new_name"), let asset = assets.first else { throw AgentToolFailure.usage("new_name is required.") }
            let renamed = try await renameServerAsset(forWorkspaceId: ws.id, assetId: asset.id, newName: name)
            return .success(["renamed_asset": Self.assetRow(renamed)], display: ["Renamed to \(renamed.displayTitle)"])
        case "delete":
            let result = await deleteServerAssets(forWorkspaceId: ws.id, assetIDs: assets.map(\.id))
            var payload: [String: Any] = ["deleted_ids": result.deletedIDs]
            if !result.failed.isEmpty { payload["failed"] = result.failed }
            var outcome = AgentToolOutcome.success(payload, display: ["Deleted \(result.deletedIDs.count) of \(assets.count) files"])
            outcome.failed = result.deletedIDs.isEmpty
            return outcome
        default:
            throw AgentToolFailure.usage("action must be rename or delete.")
        }
    }

    // MARK: - work_provenance

    func agentWork(_ ref: String, ws: Workspace, conversation: AgentConversation) throws -> GalleryWork {
        if ref.lowercased() == "latest_agent_run" {
            let latest = jobs.filter { $0.workspaceId == ws.id && $0.origin == .agent && !$0.savedWorkIds.isEmpty }
                .max { $0.createdAt < $1.createdAt }
            guard let id = latest?.savedWorkIds.last, let work = galleryWorks.first(where: { $0.id == id }) else {
                throw AgentToolFailure.notFound("No saved result from an Agent run yet.")
            }
            return work
        }
        if let work = galleryWorks.first(where: { $0.id == ref }) { return work }
        let attachment = try agentAttachment(ref, in: conversation)
        guard let id = attachment.sourceWorkId, let work = galleryWorks.first(where: { $0.id == id }) else {
            throw AgentToolFailure.unavailable("\(attachment.name) wasn’t picked from the Gallery, so it has no saved parameters.")
        }
        return work
    }

    func agentWorkProvenance(_ args: AgentToolArguments, ws: Workspace, conversation: AgentConversation) throws -> AgentToolOutcome {
        guard let ref = args.string("work_ref") else { throw AgentToolFailure.usage("work_ref is required.") }
        let work = try agentWork(ref, ws: ws, conversation: conversation)
        let p = work.provenance
        var provenance: [String: Any] = ["workflow_title": p.workflowTitle, "workflow_id": p.workflowId, "server": p.workspaceName]
        if let seed = p.seed { provenance["seed"] = seed }
        if let steps = p.steps { provenance["steps"] = steps }
        if let frozen = work.frozenWorkflow { provenance["settings"] = Self.agentSummary(frozen) }
        var payload: [String: Any] = [
            "work_id": work.id, "label": work.label, "kind": String(describing: work.kind),
            "created_at": work.createdAt, "provenance": provenance,
        ]
        if let width = work.width { payload["width"] = width }
        if let height = work.height { payload["height"] = height }
        var display = ["\(work.label) · \(p.workflowTitle)"]
        let ids = args.strings("node_ids")
        if let frozen = work.frozenWorkflow, !ids.isEmpty {
            let details = try Self.agentNodeDetails(frozen, ids: Array(ids.prefix(20)), schemas: [:])
            payload["nodes"] = details.receipt["nodes"]
        }
        switch args.string("restore")?.lowercased() ?? "none" {
        case "into_workflow":
            let target = try agentWorkflow(args.string("target_workflow") ?? p.workflowId, ws: ws, conversation: conversation)
            guard reuseHistorySettings(from: work, into: target.id) else {
                throw AgentToolFailure.unavailable("These parameters don’t fit \(target.title).")
            }
            payload["restored_workflow_id"] = target.id
            display.append("Restored into \(target.title)")
        case "as_copy":
            guard let copy = copyWorkParametersToActiveWorkspace(work) else {
                throw AgentToolFailure.unavailable("Couldn’t copy these parameters to a new workflow.")
            }
            payload["restored_workflow_id"] = copy.id
            display.append("Saved as \(copy.title)")
        default:
            break
        }
        return .success(payload, display: display)
    }

    // MARK: - model_resolve_link / env_vars_status

    func agentResolveModelLink(_ args: AgentToolArguments) async throws -> AgentToolOutcome {
        guard let raw = args.string("url") else { throw AgentToolFailure.usage("url is required.") }
        guard let target = AgentService.modelDownloadTarget(raw) else {
            throw AgentToolFailure.usage("Only Hugging Face and Civitai links are supported.")
        }
        let token = environmentVariables.token(for: target.service)
        let names = target.service.environmentNames
        var payload: [String: Any] = [
            "service": target.service.rawValue, "url": target.url.absoluteString,
            "token_variable": token == nil ? NSNull() : (names.first { environmentVariables.value($0) != nil } ?? names[0]),
        ]
        do {
            let result = try await agentService.checkModelDownload(raw: raw, key: token)
            payload["access_ok"] = true
            payload["result"] = result
            return .success(payload, display: [result])
        } catch {
            payload["access_ok"] = false
            if token == nil { payload["missing_env_var_hint"] = "Add \(names[0]) in Settings → Environment Variables." }
            throw AgentToolFailure(code: 1, message: SecretRedactor.sanitizeErrorMessage(
                error.localizedDescription, fallback: "The link couldn’t be checked."
            ), details: payload)
        }
    }

    func agentEnvironmentStatus() -> AgentToolOutcome {
        let names = (try? environmentVariables.names()) ?? []
        let used = names.compactMap { name in
            ExternalKeyService.downloadService(forEnvironmentName: name).map { [name: $0.rawValue] }
        }.reduce(into: [String: String]()) { $0.merge($1) { _, new in new } }
        return .success(["configured_names": names, "used_for_downloads": used],
                        display: names.isEmpty ? ["No environment variables"] : names)
    }

    // MARK: - workflow_manage

    func agentWorkflowManage(_ args: AgentToolArguments, ws: Workspace, conversation: AgentConversation) throws -> AgentToolOutcome {
        let wf = try agentWorkflow(args.string("workflow"), ws: ws, conversation: conversation)
        let action = args.string("action")?.lowercased() ?? ""
        switch action {
        case "rename":
            guard let title = args.string("new_title") else { throw AgentToolFailure.usage("new_title is required.") }
            if let issue = workflowNameValidationError(title, inWorkspaceId: ws.id, excludingWorkflowId: wf.id) {
                throw AgentToolFailure.rejected(issue, errors: [])
            }
            let result = commitWorkflowEdits(
                workflowId: wf.id, expectedStamp: workflowStamp(for: wf), name: title,
                coverImageFilename: wf.coverImageFilename, coverWorkId: wf.coverWorkId, clearCover: false
            )
            if case .failure(let error) = result { throw AgentToolFailure.unavailable(error.localizedDescription) }
        case "favorite", "unfavorite":
            if wf.isFavorite != (action == "favorite") { toggleWorkflowFavorite(wf.id) }
        case "hide", "unhide":
            if wf.isHidden != (action == "hide") { toggleWorkflowHidden(wf.id) }
        case "delete":
            deleteWorkflow(wf.id)
        case "accept_sync":
            guard wf.serverSync?.incoming != nil else { throw AgentToolFailure.unavailable("\(wf.title) has no server update.") }
            applyServerWorkflowUpdate(workflowId: wf.id)
        default:
            throw AgentToolFailure.usage("Unknown action \(action).")
        }
        let current = workflows.first { $0.id == wf.id }
        return .success(["workflow_id": wf.id, "title": current?.title ?? wf.title, "action": action, "exists": current != nil],
                        display: ["\(action.capitalized) · \(current?.title ?? wf.title)"])
    }

    // MARK: - job_recover_outputs

    func agentRecoverOutputs(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        guard let ref = args.string("job_id"),
              let job = jobs.first(where: { $0.workspaceId == ws.id && ($0.id == ref || $0.promptId == ref) }) else {
            throw AgentToolFailure.notFound("No such run on this server.")
        }
        if job.phase == .partial || !(job.missingOutputs ?? []).isEmpty {
            await retryDownload(jobId: job.id)
        } else if job.phase.isOpen || job.isServerUnreachable {
            await recoverJob(job.id)
        }
        guard let updated = jobs.first(where: { $0.id == job.id }) else { throw AgentToolFailure.unavailable("The run was removed.") }
        return .success(
            ["job_id": updated.id, "phase": updated.phase.rawValue, "saved_work_ids": updated.savedWorkIds,
             "remaining_missing_count": updated.missingOutputs?.count ?? 0],
            display: ["\(updated.workflowTitle) · \(updated.phase.rawValue) · \(updated.savedWorkIds.count) saved"]
        )
    }

    // MARK: - comfy_api

    func agentComfyAPI(_ args: AgentToolArguments, ws: Workspace) async throws -> AgentToolOutcome {
        guard let path = args.string("path") else { throw AgentToolFailure.usage("path is required.") }
        let method = (args.string("method") ?? "GET").uppercased()
        let (conn, tok) = try agentConnection(ws)
        let response = try await comfyClient.rawRequest(
            connection: conn, token: tok, method: method, path: path, body: args.raw["body"].flatMap { $0 is NSNull ? nil : $0 },
            timeout: TimeInterval(args.limit("timeout_s", default: 30, max: 600))
        )
        var payload: [String: Any] = ["status": response.status]
        if let type = response.contentType { payload["content_type"] = type }
        if let json = response.json {
            // Short JSON stays an object. A long one is text the model can search and read on in.
            if response.data.count <= AgentToolkit.textLimit { payload["body"] = json } else { agentShow(agentScrub(response.text), as: "body_text", in: &payload) }
        } else if response.contentType?.hasPrefix("text") == true || response.contentType == nil {
            agentShow(agentScrub(response.text), as: "body_text", in: &payload)
        } else {
            payload["body_bytes"] = response.data.count
        }
        var outcome = AgentToolOutcome.success(payload, display: ["\(method) \(path) · \(response.status)"])
        outcome.failed = !(200...299).contains(response.status)
        if outcome.failed { outcome.receipt["ok"] = false }
        return outcome
    }
}
