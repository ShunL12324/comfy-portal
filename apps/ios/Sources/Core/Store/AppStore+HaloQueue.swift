import Foundation

/// The toolbar, Queue sheet, workflow cards and Run all count the same jobs.
struct HaloWorkspaceQueueSnapshot: Equatable {
    let workspaceId: String
    let runningJob: GenerationJob?
    let waitingJobs: [GenerationJob]

    var activeJobs: [GenerationJob] {
        if let runningJob {
            return [runningJob] + waitingJobs
        }
        return waitingJobs
    }

    var activeCount: Int {
        waitingCount + (runningJob == nil ? 0 : 1)
    }

    var waitingCount: Int {
        waitingJobs.count
    }

    var isBusy: Bool {
        runningJob != nil || !waitingJobs.isEmpty
    }

    func activeJob(forWorkflowId workflowId: String) -> GenerationJob? {
        if let runningJob, runningJob.workflowId == workflowId {
            return runningJob
        }
        return waitingJobs.first { $0.workflowId == workflowId }
    }

    func waitingCount(forWorkflowId workflowId: String) -> Int {
        waitingJobs.filter { $0.workflowId == workflowId }.count
    }
}

extension AppStore {
    /// Returns the unified workspace-scoped queue snapshot (running first, waiting in FIFO order).
    /// Reads live telemetry from `generationLive` so every surface observes the exact same state.
    func workspaceQueueSnapshot(workspaceId: String) -> HaloWorkspaceQueueSnapshot {
        let openJobs = activeJobs(in: workspaceId).map { generationLive.resolved($0) }

        let running = openJobs
            .filter { $0.phase == .generating || $0.phase == .saving || $0.phase == .submitting }
            .min { lhs, rhs in
                let lp = Self.runningPriority(lhs.phase)
                let rp = Self.runningPriority(rhs.phase)
                if lp != rp { return lp < rp }
                return lhs.createdAt < rhs.createdAt
            }

        let waiting = openJobs
            .filter { $0.id != running?.id }
            .sorted { lhs, rhs in
                let lp = lhs.queuePosition ?? Int.max
                let rp = rhs.queuePosition ?? Int.max
                if lp != rp { return lp < rp }
                return lhs.createdAt < rhs.createdAt
            }

        return HaloWorkspaceQueueSnapshot(
            workspaceId: workspaceId,
            runningJob: running,
            waitingJobs: waiting
        )
    }

    private static func runningPriority(_ phase: JobPhase) -> Int {
        switch phase {
        case .generating: return 0
        case .saving: return 1
        case .submitting: return 2
        default: return 3
        }
    }

    /// Submits `count` (clamped `1...10`) sequential independent ComfyUI `/prompt` runs for a workflow
    /// without ever mutating `EmptyLatentImage.batch_size`.
    /// Each queued item freezes its own `WorkflowDocument` snapshot (with independent random seeds if Random mode).
    @discardableResult
    func submitWorkflowRuns(
        workflowId: String,
        count: Int,
        origin: JobOrigin = .workflow
    ) -> [GenerationJob] {
        guard let wf = workflow(by: workflowId) else {
            showToast("Workflow unavailable")
            return []
        }
        return submitDocumentRuns(
            wf,
            sourceWorkflowId: wf.id,
            updateStoredWorkflow: true,
            count: count,
            origin: origin
        )
    }

    /// Submits `count` (clamped `1...10`) sequential independent runs from an active `RunSessionDraft`.
    @discardableResult
    func submitWorkflowRuns(
        session: RunSessionDraft,
        count: Int,
        origin: JobOrigin = .workflow
    ) -> [GenerationJob] {
        if session.isSnapshotDraft && !isSnapshotSessionSourceValid(session) {
            showToast("Original workflow or server changed. Copy the settings to a connected server before generating.")
            return []
        }
        return submitDocumentRuns(
            session.document,
            sourceWorkflowId: session.sourceWorkflowId,
            updateStoredWorkflow: !session.isSnapshotDraft,
            count: count,
            origin: origin
        )
    }

    private func submitDocumentRuns(
        _ wf: WorkflowDocument,
        sourceWorkflowId: String,
        updateStoredWorkflow: Bool,
        count: Int,
        origin: JobOrigin
    ) -> [GenerationJob] {
        let clampedCount = max(1, min(10, count))
        if clampedCount == 1 {
            if let job = submitDocument(
                wf,
                sourceWorkflowId: sourceWorkflowId,
                updateStoredWorkflow: updateStoredWorkflow,
                origin: origin
            ) {
                return [job]
            }
            return []
        }

        guard let ws = workspaces.first(where: { $0.id == wf.workspaceId }),
              let conn = connection(for: ws) else {
            showToast("Server unavailable")
            return []
        }

        let classSchemas = nodeClassSchemasByConnection[conn.id] ?? [:]
        let preCheck = PortalBypassEngine.checkRunPrompt(workflow: wf, classSchemas: classSchemas)
        if let refusal = PortalBypassEngine.runRefusal(check: preCheck, workflow: wf, classSchemas: classSchemas) {
            showToast("\(refusal.title): \(refusal.message)")
            return []
        }

        let objectInfo = objectInfoByConnection[conn.id] ?? [:]
        let batchId = UUID().uuidString
        let baseDate = Date()
        let existingOpenCount = jobs.filter {
            $0.workspaceId == ws.id && $0.connectionRevision == conn.revision && $0.phase.isOpen
        }.count

        var staged: [(job: GenerationJob, prompt: [String: Any])] = []
        var latestResolvedWorkflow = wf

        for index in 0..<clampedCount {
            let (prompt, resolvedWorkflow) = ComfyWorkflowParser.buildExecutablePrompt(
                from: wf,
                objectInfo: objectInfo,
                classSchemas: classSchemas,
                randomizeSeeds: true
            )
            latestResolvedWorkflow = resolvedWorkflow

            let expectedBatch = resolvedWorkflow.nodes.values
                .compactMap { $0.inputs["batch_size"]?.intValue }
                .first ?? 1

            let initialPhase: JobPhase = index == 0 ? .submitting : .waiting
            let initialPos: Int? = index == 0 ? nil : (existingOpenCount + index + 1)

            let job = GenerationJob(
                id: UUID().uuidString,
                promptId: nil,
                requestedPromptId: PortalPromptID.make(),
                workspaceId: ws.id,
                connectionId: conn.id,
                connectionRevision: conn.revision,
                workflowId: sourceWorkflowId,
                workflowTitle: wf.title,
                origin: origin,
                phase: initialPhase,
                progress: 0,
                totalNodes: prompt.count,
                queuePosition: initialPos,
                currentNodeId: nil,
                expectedCount: max(1, min(8, expectedBatch)),
                savedWorkIds: [],
                errorMessage: nil,
                frozenWorkflow: resolvedWorkflow,
                createdAt: baseDate.addingTimeInterval(Double(index) * 0.001),
                completedAt: nil,
                enqueueBatchId: batchId
            )
            staged.append((job, prompt))
        }

        if updateStoredWorkflow, let idx = workflows.firstIndex(where: { $0.id == sourceWorkflowId }) {
            workflows[idx] = latestResolvedWorkflow
            if activeRunSession?.isSnapshotDraft == false && activeRunSession?.sourceWorkflowId == sourceWorkflowId {
                activeRunSession?.document = latestResolvedWorkflow
            }
        }

        // Insert newest-first into `jobs` while preserving deterministic FIFO creation timestamps.
        for item in staged {
            jobs.insert(item.job, at: 0)
        }
        guard saveToDisk() else {
            let createdIDs = Set(staged.map(\.job.id))
            jobs.removeAll { createdIDs.contains($0.id) }
            showToast("Couldn’t save these runs locally. Nothing was submitted.")
            return []
        }

        let tok = token(for: conn)
        let firstJobId = staged[0].job.id
        let dispatcher = Task { [weak self] in
            guard let self else { return }
            for (idx, item) in staged.enumerated() {
                if Task.isCancelled || self.cancelledPreDispatchJobIDs.remove(item.job.id) != nil {
                    continue
                }
                guard self.jobs.contains(where: { $0.id == item.job.id && $0.phase.isOpen }) else {
                    continue
                }
                if idx > 0 {
                    self.updateJob(item.job.id) { j in
                        if j.phase == .waiting { j.phase = .submitting }
                    }
                }
                let child = Task { [weak self] in
                    guard let self else { return }
                    await self.driveJobLifecycle(
                        jobId: item.job.id,
                        connection: conn,
                        token: tok,
                        prompt: item.prompt
                    )
                }
                self.activeExecutionTasks[item.job.id] = child
                // Yield briefly so each sequential `/prompt` submission enters ComfyUI queue in order.
                if idx + 1 < staged.count {
                    try? await Task.sleep(nanoseconds: 120_000_000)
                }
            }
        }
        activeExecutionTasks[firstJobId] = dispatcher
        return staged.map(\.job)
    }

    /// Semantic Stop action for the actively executing ComfyUI job (sends `/interrupt`, never "pause").
    @discardableResult
    func stopRunningJob(_ jobId: String) async -> Bool {
        await cancelJob(jobId)
    }

    /// Cancels a queued waiting job cleanly — handles both locally staged pre-dispatch items from a `×N` burst
    /// and server-queued pending prompts via verified `/queue` deletion.
    @discardableResult
    func cancelQueuedJob(_ jobId: String) async -> Bool {
        guard let job = jobs.first(where: { $0.id == jobId }), job.phase.isOpen else {
            return false
        }
        // Pre-dispatch item from a `×N` burst (not yet POSTed to `/prompt`): cancel locally without touching server!
        if job.phase == .waiting && job.promptId == nil {
            cancelledPreDispatchJobIDs.insert(jobId)
            activeExecutionTasks[jobId]?.cancel()
            activeExecutionTasks[jobId] = nil
            updateJob(jobId) { j in
                j.phase = .cancelled
                j.queuePosition = nil
                j.errorMessage = "Removed from queue."
            }
            saveToDisk()
            showToast("Removed from queue")
            return true
        }
        return await cancelJob(jobId)
    }

    /// Restores editable parameter values, seed modes, and bypass state from a History `GalleryWork`'s frozen workflow
    /// into a live workflow without auto-running.
    @discardableResult
    func reuseHistorySettings(from work: GalleryWork, into workflowId: String) -> Bool {
        guard let frozen = work.frozenWorkflow,
              let idx = workflows.firstIndex(where: { $0.id == workflowId }) else {
            showToast("Saved parameters are unavailable")
            return false
        }
        var target = workflows[idx]
        guard Self.applyReusableParameters(from: frozen, into: &target) else {
            showToast("No matching parameters to reuse")
            return false
        }
        guard target != workflows[idx] else {
            showToast("Already using these settings")
            return true
        }
        let previous = workflows[idx]
        adopt(target, at: idx)
        showToast("Settings restored", undo: { [weak self] in
            guard let self, let idx = self.workflows.firstIndex(where: { $0.id == workflowId }) else { return }
            var target = self.workflows[idx]
            if Self.applyReusableParameters(from: previous, into: &target) { self.adopt(target, at: idx) }
        })
        return true
    }

    private func adopt(_ document: WorkflowDocument, at index: Int) {
        var document = document
        document.revision = workflows[index].revision + 1
        document.savedAt = Date()
        workflows[index] = document
        if activeRunSession?.isSnapshotDraft == false && activeRunSession?.sourceWorkflowId == document.id {
            activeRunSession?.document = document
        }
        saveToDisk()
    }

    /// Restores editable parameter values from a History `GalleryWork` directly into a `RunSessionDraft` without auto-running.
    @discardableResult
    func reuseHistorySettings(from work: GalleryWork, into session: inout RunSessionDraft) -> Bool {
        guard let frozen = work.frozenWorkflow else {
            showToast("Saved parameters are unavailable")
            return false
        }
        var updated = session.document
        guard Self.applyReusableParameters(from: frozen, into: &updated) else {
            showToast("No matching parameters to reuse")
            return false
        }
        guard updated != session.document else {
            showToast("Already using these settings")
            return true
        }
        let previous = session.document, id = session.id
        session.document = updated
        showToast("Settings restored", undo: { [weak self] in
            guard let self, var active = self.activeRunSession, active.id == id else { return }
            if Self.applyReusableParameters(from: previous, into: &active.document) { self.activeRunSession = active }
        })
        return true
    }

    private static func applyReusableParameters(from source: WorkflowDocument, into target: inout WorkflowDocument) -> Bool {
        var matched = false
        var bypassKeys: Set<String> = []
        for (id, saved) in source.nodes {
            guard var current = target.nodes[id], current.classType == saved.classType else { continue }
            bypassKeys.insert(id)
            bypassKeys.formUnion(PortalNodeTree.prefixChain(id))
            for (key, value) in saved.inputs where !value.isLink && current.inputs[key]?.isLink != true {
                matched = true
                current.inputs[key] = value
            }
            target.nodes[id] = current

            // Restoring only the integer would silently replace a fixed historical seed on
            // the next run. Respect both legacy per-node modes and newer per-input modes.
            let seeds = PortalSeedEngine.seedInputs(for: current)
            var modes: [String: Bool] = [:]
            var changed = false
            for field in seeds {
                let key = field.input
                let previous = PortalSeedEngine.isSeedRandom(workflow: target, nodeId: id, inputKey: key)
                let mode = saved.inputs[key]?.isLink == false
                    ? PortalSeedEngine.isSeedRandom(workflow: source, nodeId: id, inputKey: key) : previous
                modes[PortalSeedEngine.seedModeKey(nodeId: id, input: key)] = mode
                changed = changed || mode != previous
            }
            if changed {
                target.seedModes.merge(modes) { _, restored in restored }
                if modes.values.contains(true) { target.randomizeSeedNodeIDs.insert(id) }
                else { target.randomizeSeedNodeIDs.remove(id) }
            }
        }
        // A subgraph is represented by its prefix, which isn't itself a node ID.
        let previousBypass = target.bypassedNodeIDs
        target.bypassedNodeIDs.subtract(bypassKeys)
        target.bypassedNodeIDs.formUnion(source.bypassedNodeIDs.intersection(bypassKeys))
        return matched || previousBypass != target.bypassedNodeIDs
    }
}
