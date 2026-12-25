import Foundation
import Photos
import SwiftUI
import UIKit

extension AppStore {
    // MARK: - Real ComfyUI Execution, Verified Queue Ownership & Long-Job Recovery

    @discardableResult
    func submitGeneration(workflowId: String, origin: JobOrigin = .workflow) -> GenerationJob? {
        guard let wf = workflow(by: workflowId) else {
            showToast("Workflow unavailable")
            return nil
        }
        return submitDocument(wf, sourceWorkflowId: wf.id, updateStoredWorkflow: true, origin: origin)
    }

    /// Checks whether a snapshot draft's original workflow, source work, workspace, and server connection (ID + revision) are still intact.
    func isSnapshotSessionSourceValid(_ session: RunSessionDraft) -> Bool {
        guard session.isSnapshotDraft else { return true }
        guard activeWorkspaceId == session.workspaceId,
              let ws = workspaces.first(where: { $0.id == session.workspaceId }),
              let conn = connection(for: ws),
              workflows.contains(where: { $0.id == session.sourceWorkflowId && $0.workspaceId == session.workspaceId }) else {
            return false
        }
        if let srcWorkId = session.sourceWorkId,
           !galleryWorks.contains(where: { $0.id == srcWorkId }) {
            return false
        }
        if let expectedConnId = session.sourceConnectionId, conn.id != expectedConnId {
            return false
        }
        if let expectedRev = session.sourceConnectionRevision, conn.revision != expectedRev {
            return false
        }
        return true
    }

    @discardableResult
    func submitGeneration(session: RunSessionDraft, origin: JobOrigin = .workflow) -> GenerationJob? {
        if session.isSnapshotDraft && !isSnapshotSessionSourceValid(session) {
            showToast("Original workflow or server changed. Copy the settings to a connected server before generating.")
            return nil
        }
        return submitDocument(
            session.document,
            sourceWorkflowId: session.sourceWorkflowId,
            updateStoredWorkflow: !session.isSnapshotDraft,
            origin: origin
        )
    }

    func submitDocument(
        _ wf: WorkflowDocument,
        sourceWorkflowId: String,
        updateStoredWorkflow: Bool,
        origin: JobOrigin,
        randomizeSeeds: Bool = true
    ) -> GenerationJob? {
        guard let ws = workspaces.first(where: { $0.id == wf.workspaceId }),
              let conn = connection(for: ws) else {
            showToast("Server unavailable")
            return nil
        }

        if jobs.contains(where: {
            $0.workspaceId == ws.id && $0.connectionRevision == conn.revision && $0.workflowId == sourceWorkflowId
                && ($0.phase == .submitting || ($0.phase == .unknown && $0.promptId == nil))
        }) {
            showToast("Checking the previous submission. Open Queue for its status.")
            return nil
        }
        let classSchemas = nodeClassSchemasByConnection[conn.id] ?? [:]
        let preCheck = PortalBypassEngine.checkRunPrompt(workflow: wf, classSchemas: classSchemas)
        if let refusal = PortalBypassEngine.runRefusal(check: preCheck, workflow: wf, classSchemas: classSchemas) {
            showToast("\(refusal.title): \(refusal.message)")
            return nil
        }

        let (prompt, resolvedWorkflow) = ComfyWorkflowParser.buildExecutablePrompt(
            from: wf,
            objectInfo: objectInfoByConnection[conn.id] ?? [:],
            classSchemas: classSchemas,
            randomizeSeeds: randomizeSeeds
        )
        if updateStoredWorkflow, let idx = workflows.firstIndex(where: { $0.id == sourceWorkflowId }) {
            workflows[idx] = resolvedWorkflow
            if activeRunSession?.isSnapshotDraft == false && activeRunSession?.sourceWorkflowId == sourceWorkflowId {
                activeRunSession?.document = resolvedWorkflow
            }
        } else if randomizeSeeds, activeRunSession?.isSnapshotDraft == true && activeRunSession?.document.id == wf.id {
            activeRunSession?.document = resolvedWorkflow
        }

        let expectedBatch = resolvedWorkflow.nodes.values
            .compactMap { $0.inputs["batch_size"]?.intValue }
            .first ?? 1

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
            phase: .submitting,
            progress: 0,
            totalNodes: prompt.count,
            currentNodeId: nil,
            expectedCount: max(1, min(8, expectedBatch)),
            savedWorkIds: [],
            errorMessage: nil,
            frozenWorkflow: resolvedWorkflow,
            createdAt: Date()
        )
        jobs.insert(job, at: 0)
        guard saveToDisk() else {
            jobs.removeAll { $0.id == job.id }
            showToast("Couldn’t save this run locally. Nothing was submitted.")
            return nil
        }

        let jobId = job.id
        let tok = token(for: conn)
        let task = Task { [weak self] in
            guard let self else { return }
            await self.driveJobLifecycle(jobId: jobId, connection: conn, token: tok, prompt: prompt)
        }
        activeExecutionTasks[jobId] = task
        return job
    }

    func retryGeneration(jobId: String) -> GenerationJob? {
        guard let job = jobs.first(where: { $0.id == jobId }), job.recovery == .rerun,
              job.frozenWorkflow.workspaceId == job.workspaceId,
              let workspace = workspaces.first(where: { $0.id == job.workspaceId }),
              let server = connection(for: workspace),
              server.id == job.connectionId && server.revision == job.connectionRevision
        else {
            showToast("The original run or connection is unavailable.")
            return nil
        }
        return submitDocument(
            job.frozenWorkflow, sourceWorkflowId: job.workflowId,
            updateStoredWorkflow: false, origin: job.origin, randomizeSeeds: false
        )
    }

    /// What the server names comes first. Words are only read when it names nothing.
    static func diagnoseFailure(_ fault: ComfyRunFault, workflow: WorkflowDocument) -> JobFailureDiagnostic {
        // Running out of memory is seldom the fault of the node it happens in: the size of the picture decides.
        if fault.isOutOfMemory { return diagnoseFailure(errorText: "out of memory", workflow: workflow) }
        guard !isOutOfMemory(fault.message), let node = fault.nodeId.flatMap({ workflow.nodes[$0] }) else {
            return diagnoseFailure(errorText: fault.message, workflow: workflow)
        }
        let isModel = fault.isNotInList && fault.input.map {
            NodeModelHelpers.modelDescriptor(for: node, key: $0, schema: nil) != nil
        } == true
        return JobFailureDiagnostic(
            kind: isModel ? .missingModel : .generic, nodeId: node.id, nodeTitle: node.title, fieldName: fault.input,
            suggestion: isModel ? "A required model is missing on this server. Pick an available model in \(node.title)." : fault.message
        )
    }

    private static func isOutOfMemory(_ text: String) -> Bool {
        text.range(
            of: #"out ?of ?memory|\boom\b|allocation on device|not enough (gpu |cuda )?memory"#,
            options: [.regularExpression, .caseInsensitive]
        ) != nil
    }

    /// Classifies ComfyUI error messages into field-targeted diagnostics (missing model vs OOM) without silent retry.
    static func diagnoseFailure(errorText: String, workflow: WorkflowDocument) -> JobFailureDiagnostic {
        let lower = errorText.lowercased()
        if isOutOfMemory(errorText) {
            let sizeNode = workflow.orderedNodeIDs.compactMap { workflow.nodes[$0] }.first { node in
                (node.inputs["width"] != nil && node.inputs["height"] != nil)
                    || node.inputs["batch_size"] != nil
                    || (node.classType == "ResolutionSelector" && node.inputs["megapixels"] != nil)
            }
            if let sizeNode {
                let candidateFields = ["width", "height", "batch_size", "megapixels"].filter { sizeNode.inputs[$0] != nil }
                let fieldLabel = candidateFields.isEmpty ? nil : candidateFields.joined(separator: " / ")
                return JobFailureDiagnostic(
                    kind: .outOfMemory,
                    nodeId: sizeNode.id,
                    nodeTitle: sizeNode.title,
                    fieldName: fieldLabel,
                    suggestion: "Server ran out of memory. Reduce canvas size or batch count before trying again."
                )
            }
            return JobFailureDiagnostic(
                kind: .outOfMemory,
                nodeId: nil,
                nodeTitle: nil,
                fieldName: nil,
                suggestion: "Server ran out of memory. Try a smaller input or free GPU memory on the server before trying again."
            )
        }
        if lower.contains("missing model") || ["ckpt_name", "lora_name", "vae_name", "unet_name", "clip_name"].contains(where: lower.contains)
            || (lower.contains("checkpoint") && (lower.contains("not found") || lower.contains("missing"))) {
            let modelKeys = ["ckpt_name", "lora_name", "vae_name", "unet_name", "clip_name", "model_name"]
            var matchedNode: WorkflowNode? = nil
            var matchedField: String? = nil
            for nid in workflow.orderedNodeIDs {
                guard let node = workflow.nodes[nid] else { continue }
                for key in modelKeys where node.inputs[key] != nil {
                    if lower.contains(key) || (node.inputs[key]?.stringValue.map { lower.contains($0.lowercased()) } == true) {
                        matchedNode = node
                        matchedField = key
                        break
                    }
                    if matchedNode == nil {
                        matchedNode = node
                        matchedField = key
                    }
                }
                if matchedNode != nil && matchedField != nil && lower.contains(matchedField!) { break }
            }
            return JobFailureDiagnostic(
                kind: .missingModel,
                nodeId: matchedNode?.id,
                nodeTitle: matchedNode?.title ?? "Model Loader",
                fieldName: matchedField ?? "ckpt_name",
                suggestion: "A required model is missing on this server. Pick an available model in \(matchedNode?.title ?? "the loader node")."
            )
        }
        return JobFailureDiagnostic(
            kind: .generic,
            nodeId: nil,
            nodeTitle: nil,
            fieldName: nil,
            suggestion: errorText
        )
    }

    func applyJobFailure(_ jobId: String, message: String) {
        updateJob(jobId) { job in
            job.phase = .failed
            job.errorMessage = message
            job.failureDiagnostic = Self.diagnoseFailure(errorText: message, workflow: job.frozenWorkflow)
        }
        PortalHaptics.error()
    }

    /// The server has said which node could not go on.
    func applyJobFailure(_ jobId: String, fault: ComfyRunFault) {
        updateJob(jobId) { job in
            job.phase = .failed
            job.errorMessage = fault.message
            job.failureDiagnostic = Self.diagnoseFailure(fault, workflow: job.frozenWorkflow)
        }
        PortalHaptics.error()
    }

    /// A burst can sit locally while another socket is opening. Check the
    /// captured destination both before connecting and immediately before POST.
    private func canSubmit(_ jobId: String, to connection: ServerConnection) -> Bool {
        guard let job = jobs.first(where: { $0.id == jobId }), job.phase.isOpen, job.promptId == nil else {
            activeExecutionTasks[jobId] = nil
            return false
        }
        guard !Task.isCancelled, job.phase == .submitting else {
            updateJob(jobId) {
                $0.phase = .cancelled
                $0.errorMessage = "Stopped before submission."
            }
            activeExecutionTasks[jobId] = nil
            saveToDisk()
            return false
        }
        guard connections.contains(where: { $0.id == connection.id && $0.revision == connection.revision }) else {
            applyJobFailure(jobId, message: "Server address changed. Nothing was submitted.")
            activeExecutionTasks[jobId] = nil
            saveToDisk()
            return false
        }
        return true
    }

    func driveJobLifecycle(
        jobId: String,
        connection conn: ServerConnection,
        token tok: String?,
        prompt: [String: Any]
    ) async {
        guard canSubmit(jobId, to: conn) else { return }
        // Match Expo's ensureLive() before POST so early progress isn't lost.
        // finish() is safe before next(), after cancellation, or if the status
        // and the timeout arrive together. The socket keeps buffering events.
        let (registration, ready) = AsyncStream<Void>.makeStream()
        let wsStream = comfyClient.connectWebSocket(
            connection: conn,
            token: tok,
            executionClientId: jobId,
            onRegistered: { ready.finish() }
        )
        let timeout: Duration = autoRecoverJobs ? .milliseconds(1200) : .milliseconds(80)
        let deadline = Task {
            try await Task.sleep(for: timeout)
            ready.finish()
        }
        var registrationIterator = registration.makeAsyncIterator()
        _ = await registrationIterator.next()
        deadline.cancel()
        guard canSubmit(jobId, to: conn) else { return }
        let promptId: String
        do {
            guard let storedPromptId = jobs.first(where: { $0.id == jobId })?.requestedPromptId else { return }
            // Jobs saved by older builds carry an uppercase id; send (and remember) the canonical spelling so
            // ComfyUI accepts it and later history / interrupt lookups use the id the server stored.
            let requestedPromptId = PortalPromptID.canonical(storedPromptId) ?? PortalPromptID.make()
            if requestedPromptId != storedPromptId {
                updateJob(jobId) { $0.requestedPromptId = requestedPromptId }
            }
            promptId = try await PortalBackgroundTask.withBackgroundTime(name: "com.comfyportal.submitPrompt") {
                try await comfyClient.submitPrompt(
                    connection: conn, token: tok, prompt: prompt, requestedPromptId: requestedPromptId, executionClientId: jobId
                )
            }
            guard connections.contains(where: { $0.id == conn.id && $0.revision == conn.revision }) else {
                // The old server accepted the request while its address was being edited.
                // Retain the receipt, but don't attribute the response to the replacement.
                if jobs.contains(where: { $0.id == jobId && $0.phase.isOpen }) {
                    updateJob(jobId) { $0.promptId = promptId }
                    applyJobFailure(jobId, message: "Submitted to the previous server address. Check that server for results.")
                    saveToDisk()
                }
                activeExecutionTasks[jobId] = nil
                return
            }
            if Task.isCancelled {
                // Submission arrived right as user cancelled before receipt.
                updateJob(jobId) {
                    $0.promptId = promptId
                    $0.phase = .unknown
                    $0.errorMessage = "Submitted before stop completed. Check queue."
                }
                saveToDisk()
                activeExecutionTasks[jobId] = nil
                return
            }
            updateJob(jobId) {
                $0.promptId = promptId
                $0.phase = .waiting
                $0.totalNodes = prompt.count
            }
            lastReceiptJobId = jobId
            lastReceiptNonce += 1
            markConnectionReachable(conn.id, revision: conn.revision)
            saveToDisk()
        } catch {
            if Task.isCancelled {
                activeExecutionTasks[jobId] = nil
                return
            }
            switch error {
            case ComfyAPIError.refused(let fault):
                applyJobFailure(jobId, fault: fault)
                saveToDisk()
                activeExecutionTasks[jobId] = nil
                return
            case ComfyAPIError.rejected, ComfyAPIError.unauthorized, ComfyAPIError.invalidAddress:
                applyJobFailure(jobId, message: error.localizedDescription)
                saveToDisk()
                activeExecutionTasks[jobId] = nil
                return
            default:
                updateJob(jobId) {
                    $0.phase = .unknown
                    $0.errorMessage = "Checking whether the server received this run."
                }
                saveToDisk()
                activeExecutionTasks[jobId] = nil
                await recoverJob(jobId)
                return
            }
        }

        await monitorPromptUntilSettled(
            jobId: jobId,
            promptId: promptId,
            nodeCount: prompt.count,
            connection: conn,
            token: tok,
            wsStream: wsStream
        )
    }

    func monitorPromptUntilSettled(
        jobId: String,
        promptId: String,
        nodeCount: Int? = nil,
        connection conn: ServerConnection,
        token tok: String?,
        wsStream: AsyncStream<ComfyExecutionEvent>?
    ) async {
        defer {
            activeExecutionTasks[jobId] = nil
            generationLive.previews.clear(jobId)
        }
        let initialNodeCount = nodeCount
            ?? jobs.first(where: { $0.id == jobId })?.totalNodes
            ?? jobs.first(where: { $0.id == jobId })?.frozenWorkflow.nodes.count
            ?? 0
        var tracker = PortalRunProgressTracker(promptId: promptId, nodeCount: initialNodeCount)
        var terminalEvent = false
        var missingSince: Date?
        var consecutivePollFailures = 0
        var unreachableSince: Date?
        func stillTracking() -> Bool {
            guard !Task.isCancelled, jobs.contains(where: { $0.id == jobId && $0.phase.isOpen }) else { return false }
            guard connections.contains(where: { $0.id == conn.id && $0.revision == conn.revision }) else {
                applyJobFailure(jobId, message: "Server address changed. Check the previous server for results.")
                saveToDisk()
                return false
            }
            return true
        }

        let socketTask = Task {
            var nextStream = wsStream
            var wsConsecutiveDisconnects = 0
            while stillTracking() {
                let stream = nextStream ?? comfyClient.connectWebSocket(connection: conn, token: tok, executionClientId: jobId)
                nextStream = nil
                var receivedAnyEvent = false
                for await event in stream {
                    guard stillTracking() else { return }
                    receivedAnyEvent = true
                    wsConsecutiveDisconnects = 0
                    markConnectionReachable(conn.id, revision: conn.revision)
                    if case .status(let remaining, _) = event {
                        liveQueueRemainingByConnection[conn.id] = remaining
                        continue
                    }
                    if case .preview(let frame) = event, let image = frame.image {
                        generationLive.previews.receive(image, for: jobId)
                    }
                    let didChange = tracker.apply(event: event)
                    if tracker.terminalCompleted || tracker.interrupted || tracker.errorMessage != nil {
                        terminalEvent = true
                    }
                    if didChange {
                        applyLiveTrackerUpdate(jobId: jobId, tracker: tracker, promptId: promptId)
                    }
                }
                guard !Task.isCancelled else { return }
                wsConsecutiveDisconnects = receivedAnyEvent ? 1 : (wsConsecutiveDisconnects + 1)
                let wsDelay = PortalNetworkBackoff.delaySeconds(
                    forConsecutiveFailures: wsConsecutiveDisconnects,
                    base: wsReconnectBackoffBaseSeconds,
                    cap: wsReconnectBackoffCapSeconds
                )
                try? await Task.sleep(nanoseconds: UInt64(max(0.01, wsDelay) * 1_000_000_000))
            }
        }
        defer { socketTask.cancel() }

        var rounds = 0
        while stillTracking() {
            var roundHadSuccess = false
            let history = try? await comfyClient.fetchHistory(connection: conn, token: tok, promptId: promptId)
            guard stillTracking() else { return }
            if history != nil {
                roundHadSuccess = true
                markConnectionReachable(conn.id, revision: conn.revision)
            }
            switch history {
            case .success(let files):
                socketTask.cancel()
                updateJob(jobId) { $0.promptId = promptId }
                await downloadOutputs(
                    for: jobId,
                    files: Self.preferredOutputs(files + tracker.observedFiles),
                    connection: conn,
                    token: tok
                )
                return
            case .interrupted:
                socketTask.cancel()
                await finishInterrupted(jobId, files: tracker.observedFiles, connection: conn, token: tok)
                return
            case .interruptedWithOutputs(let files):
                socketTask.cancel()
                await finishInterrupted(
                    jobId,
                    files: Self.preferredOutputs(files + tracker.observedFiles),
                    connection: conn,
                    token: tok
                )
                return
            case .error(let fault):
                applyJobFailure(jobId, fault: fault)
                saveToDisk()
                return
            case .pending, .none:
                break
            }
            if rounds % 5 == 0 || terminalEvent {
                let queue = try? await comfyClient.fetchQueue(connection: conn, token: tok)
                guard stillTracking() else { return }
                if let queue {
                    roundHadSuccess = true
                    markConnectionReachable(conn.id, revision: conn.revision)
                    liveQueueRemainingByConnection[conn.id] = queue.runningPromptIDs.count + queue.pendingPromptIDs.count
                    if queue.runningPromptIDs.contains(promptId) || queue.pendingPromptIDs.contains(promptId) {
                        missingSince = nil
                        // HTTP snapshots can predate the socket's latest event.
                        // A rejected snapshot must not overwrite the live phase.
                        if tracker.applyQueueSnapshot(queue),
                           applyLiveTrackerUpdate(jobId: jobId, tracker: tracker, promptId: promptId) {
                            saveToDisk()
                        }
                    } else if history == .pending {
                        if let since = missingSince, Date().timeIntervalSince(since) >= 60 {
                            applyJobFailure(jobId, message: "The server no longer lists this run in its queue or history.")
                            saveToDisk()
                            return
                        }
                        if missingSince == nil { missingSince = Date() }
                    } else {
                        missingSince = nil
                    }
                } else {
                    // Count only consecutive successful absences; a broken read is inconclusive.
                    missingSince = nil
                }
                terminalEvent = false
            }

            if roundHadSuccess {
                consecutivePollFailures = 0
                unreachableSince = nil
                rounds += 1
                try? await Task.sleep(for: rounds < 30 ? .milliseconds(500) : .seconds(2))
            } else {
                consecutivePollFailures += 1
                if unreachableSince == nil {
                    unreachableSince = Date()
                }
                if let since = unreachableSince,
                   Date().timeIntervalSince(since) >= unreachableJobTimeoutSeconds {
                    socketTask.cancel()
                    updateJob(jobId) {
                        $0.phase = .failed
                        $0.errorMessage = GenerationJob.serverUnreachableMessage
                        $0.failureDiagnostic = nil
                    }
                    if let cIdx = connections.firstIndex(where: { $0.id == conn.id && $0.revision == conn.revision }),
                       connections[cIdx].online {
                        connections[cIdx].online = false
                        connections[cIdx].lastFailureReason = .unknown
                        connections[cIdx].lastFailureMessage = ComfyConnectionFailureReason.unknown.userDetail
                    }
                    saveToDisk()
                    return
                }
                let backoff = PortalNetworkBackoff.delaySeconds(
                    forConsecutiveFailures: consecutivePollFailures,
                    base: pollFailureBackoffBaseSeconds,
                    cap: pollFailureBackoffCapSeconds
                )
                rounds += 1
                try? await Task.sleep(nanoseconds: UInt64(max(0.01, backoff) * 1_000_000_000))
            }
        }
    }

    func noteQueuePresence(jobId: String, promptId: String, phase: JobPhase) {
        guard let current = jobs.first(where: { $0.id == jobId }),
              current.phase != phase || current.promptId == nil else { return }
        updateJob(jobId) {
            $0.phase = phase
            $0.promptId = promptId
            $0.errorMessage = nil
        }
        saveToDisk()
    }

    func finishInterrupted(
        _ jobId: String, files: [ComfyOutputFile], connection: ServerConnection, token: String?
    ) async {
        if !files.isEmpty {
            await downloadOutputs(for: jobId, files: files, connection: connection, token: token)
        }
        guard !Task.isCancelled else { return }
        updateJob(jobId) {
            $0.phase = $0.savedWorkIds.isEmpty && ($0.missingOutputs ?? []).isEmpty ? .cancelled : .partial
            $0.errorMessage = "Run stopped."
        }
        saveToDisk()
    }

    static func preferredOutputs(_ files: [ComfyOutputFile]) -> [ComfyOutputFile] {
        let formal = files.filter { $0.type == "output" }
        let candidates = formal.isEmpty ? files : formal
        var seen = Set<[String]>()
        return candidates.filter { seen.insert([$0.type, $0.subfolder, $0.filename]).inserted }
    }

    func downloadOutputs(
        for jobId: String, files: [ComfyOutputFile], connection: ServerConnection, token: String?
    ) async {
        let refs = files.enumerated().map { index, file in
            PersistedOutputRef(
                filename: file.filename, subfolder: file.subfolder, type: file.type,
                nodeId: file.nodeId, orderIndex: index + 1, kind: file.kind
            )
        }
        guard !refs.isEmpty else {
            applyJobFailure(jobId, message: "The run finished without a picture, video or sound to save.")
            saveToDisk()
            return
        }
        await downloadOutputs(for: jobId, refs: refs, connection: connection, token: token)
    }

    func downloadOutputs(
        for jobId: String, refs: [PersistedOutputRef], connection: ServerConnection, token: String?
    ) async {
        await PortalBackgroundTask.withBackgroundTime(name: "com.comfyportal.downloadOutputs") {
            await performDownloadOutputs(for: jobId, refs: refs, connection: connection, token: token)
        }
    }

    func performDownloadOutputs(
        for jobId: String, refs: [PersistedOutputRef], connection: ServerConnection, token: String?
    ) async {
        let targets = refs.filter { ref in
            !galleryWorks.contains(where: {
                $0.jobId == jobId && ($0.serverSubfolder ?? "") == ref.subfolder
                    && ($0.serverOutputType ?? "output") == ref.type && $0.serverFilename == ref.filename
            })
        }
        updateJob(jobId) {
            $0.phase = .saving
            $0.currentNodeId = nil
            $0.stepValue = nil
            $0.stepMax = nil
            $0.queuePosition = nil
            $0.expectedCount = max($0.expectedCount, refs.count)
            $0.missingOutputs = targets
            $0.downloadProgress = 0
        }
        downloadAggregators[jobId] = PortalDownloadProgressAggregator(count: targets.count)
        downloadOrderToIndex[jobId] = Dictionary(uniqueKeysWithValues: targets.enumerated().map { ($0.element.orderIndex, $0.offset) })
        defer {
            downloadAggregators[jobId] = nil
            downloadOrderToIndex[jobId] = nil
        }
        saveToDisk()

        let client = comfyClient
        let count = targets.count
        for offset in stride(from: 0, to: count, by: 3) {
            guard !Task.isCancelled else { break }
            let chunk = targets[offset..<min(count, offset + 3)]
            await withTaskGroup(of: (PersistedOutputRef, ComfyOutputFile, URL?).self) { group in
                for ref in chunk {
                    group.addTask { [weak self] in
                        let file = ComfyOutputFile(
                            filename: ref.filename, subfolder: ref.subfolder, type: ref.type,
                            kind: ref.kind ?? MediaKind.fromFilename(ref.filename), nodeId: ref.nodeId
                        )
                        let updateProgress: @Sendable (Double) -> Void = { [weak self] value in
                            Task { @MainActor in
                                self?.updateDownloadProgress(jobId, order: ref.orderIndex, value: value, count: count)
                            }
                        }
                        let url = try? await client.downloadOutput(
                            connection: connection, token: token, file: file, onProgress: updateProgress
                        )
                        return (ref, file, url)
                    }
                }
                for await (ref, file, url) in group {
                    updateDownloadProgress(jobId, order: ref.orderIndex, value: 1, count: count)
                    guard let url else { continue }
                    defer { try? FileManager.default.removeItem(at: url) }
                    guard !Task.isCancelled,
                          jobs.contains(where: { $0.id == jobId }),
                          connections.contains(where: { $0.id == connection.id && $0.revision == connection.revision }),
                          let localName = try? persistence.importDownloadedMedia(from: url, filename: file.filename)
                    else { continue }
                    let size = await PortalMediaSize.of(file.kind, at: persistence.mediaURL(for: localName))
                    // The run can have been removed while the file was read.
                    guard jobs.contains(where: { $0.id == jobId }) else { continue }
                    appendGeneratedWork(jobId: jobId, file: file, localFilename: localName, index: ref.orderIndex, size: size)
                    updateJob(jobId) { $0.missingOutputs?.removeAll { $0 == ref } }
                    saveToDisk()
                }
            }
        }

        var finalPhase: JobPhase? = nil
        updateJob(jobId) { job in
            let missing = job.missingOutputs?.count ?? 0
            job.missingOutputs = missing == 0 ? nil : job.missingOutputs
            if Task.isCancelled {
                job.phase = job.savedWorkIds.isEmpty ? .failed : .partial
                job.errorMessage = "Download stopped."
            } else if missing == 0 {
                job.phase = .done
                job.downloadProgress = 1
                job.errorMessage = nil
                job.failureDiagnostic = nil
            } else {
                job.phase = job.savedWorkIds.isEmpty ? .failed : .partial
                job.errorMessage = job.savedWorkIds.isEmpty
                    ? "Generated outputs could not be downloaded."
                    : "Saved \(job.savedWorkIds.count) of \(job.expectedCount) outputs."
            }
            finalPhase = job.phase
        }
        if finalPhase == .done {
            PortalHaptics.success()
        } else if finalPhase == .failed {
            PortalHaptics.error()
        }
        saveToDisk()
    }

    func updateDownloadProgress(_ jobId: String, order: Int, value: Double, count: Int) {
        guard count > 0,
              var aggregator = downloadAggregators[jobId],
              let idx = downloadOrderToIndex[jobId]?[order] else { return }
        if let nextProgress = aggregator.update(index: idx, fraction: value) {
            downloadAggregators[jobId] = aggregator
            setLiveDownloadProgress(jobId: jobId, fraction: nextProgress)
        } else {
            downloadAggregators[jobId] = aggregator
        }
    }

    func retryDownload(jobId: String) async {
        guard let job = jobs.first(where: { $0.id == jobId }),
              job.recovery == .download, let refs = job.missingOutputs,
              activeExecutionTasks[jobId] == nil else { return }
        guard let connection = connections.first(where: { $0.id == job.connectionId && $0.revision == job.connectionRevision })
        else {
            showToast("Server changed. The original outputs can’t be downloaded.")
            return
        }
        let token = token(for: connection)
        let task = Task { [weak self] in
            guard let self else { return }
            defer { self.activeExecutionTasks[jobId] = nil }
            await self.downloadOutputs(for: jobId, refs: refs, connection: connection, token: token)
        }
        activeExecutionTasks[jobId] = task
        await task.value
    }

    /// Automatically retries missing outputs when the app returns to the foreground:
    /// 1) Jobs with persisted `missingOutputs` (e.g. interrupted/timed-out video downloads), and
    /// 2) Completed `GalleryWork` records whose local media file is missing on disk while the original server is still available.
    func retryMissingOutputsOnForeground() async {
        // 1. Jobs with recorded missing output refs
        let missingJobIDs = jobs
            .filter { job in
                (job.phase == .partial || job.phase == .failed || job.phase == .done)
                    && !(job.missingOutputs?.isEmpty ?? true)
                    && activeExecutionTasks[job.id] == nil
                    && connections.contains(where: { $0.id == job.connectionId && $0.revision == job.connectionRevision })
            }
            .map(\.id)
        for jobId in missingJobIDs {
            await retryDownload(jobId: jobId)
        }

        // 2. Completed gallery works whose local media file is missing on disk
        let missingWorks: [(GalleryWork, ServerConnection)] = galleryWorks.compactMap { work in
            guard let serverFilename = work.serverFilename, !serverFilename.isEmpty,
                  let connId = work.provenance.connectionId,
                  let connRev = work.provenance.connectionRevision,
                  !redownloadingWorkIDs.contains(work.id),
                  let conn = connections.first(where: { $0.id == connId && $0.revision == connRev }) else {
                return nil
            }
            let localURL = persistence.mediaURL(for: work.localFilename)
            let attrs = try? FileManager.default.attributesOfItem(atPath: localURL.path)
            let size = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
            guard size <= 0 else { return nil }
            return (work, conn)
        }

        guard !missingWorks.isEmpty else { return }
        let client = comfyClient
        for (work, conn) in missingWorks {
            guard redownloadingWorkIDs.insert(work.id).inserted else { continue }
            defer { redownloadingWorkIDs.remove(work.id) }
            guard let serverFilename = work.serverFilename else { continue }
            let file = ComfyOutputFile(
                filename: serverFilename,
                subfolder: work.serverSubfolder ?? "",
                type: work.serverOutputType ?? "output",
                kind: work.kind,
                nodeId: work.provenance.outputNodeId
            )
            let tok = token(for: conn)
            guard let downloadedURL = try? await client.downloadOutput(
                connection: conn,
                token: tok,
                file: file,
                onProgress: { _ in }
            ) else {
                continue
            }
            defer { try? FileManager.default.removeItem(at: downloadedURL) }
            guard galleryWorks.contains(where: { $0.id == work.id }),
                  connections.contains(where: { $0.id == conn.id && $0.revision == conn.revision }) else {
                continue
            }
            let destURL = persistence.mediaURL(for: work.localFilename)
            let restored: Bool = await Task.detached(priority: .utility) {
                let fm = FileManager.default
                try? fm.createDirectory(at: destURL.deletingLastPathComponent(), withIntermediateDirectories: true)
                try? fm.removeItem(at: destURL)
                do {
                    try fm.moveItem(at: downloadedURL, to: destURL)
                    return true
                } catch {
                    return false
                }
            }.value
            if restored {
                markConnectionReachable(conn.id, revision: conn.revision)
                objectWillChange.send()
                if work.kind == .image {
                    await PortalImageCache.shared.prewarm(urls: [destURL], maxPixelSize: PortalImageCache.Preset.gridThumbnail)
                }
            }
        }
    }

    /// Reconciles an open, persisted, or previously unreachable job via `/queue` and `/history/{promptId}` without ever re-submitting.
    func recoverJob(_ jobId: String) async {
        guard let job = jobs.first(where: { $0.id == jobId }),
              (job.phase.isOpen || job.isServerUnreachable),
              activeExecutionTasks[jobId] == nil, recoveringJobIDs.insert(jobId).inserted
        else { return }
        defer { recoveringJobIDs.remove(jobId) }
        let wasUnreachable = job.isServerUnreachable
        guard let conn = connections.first(where: { $0.id == job.connectionId }),
              conn.revision == job.connectionRevision else {
            applyJobFailure(jobId, message: "Server address changed after this run was submitted.")
            saveToDisk()
            return
        }
        guard let promptId = job.promptId ?? job.requestedPromptId else {
            applyJobFailure(jobId, message: "The server did not confirm receipt of this run.")
            saveToDisk()
            return
        }
        let tok = token(for: conn)
        if let history = try? await comfyClient.fetchHistory(connection: conn, token: tok, promptId: promptId) {
            markConnectionReachable(conn.id, revision: conn.revision)
            switch history {
            case .success(let files):
                updateJob(jobId) {
                    $0.promptId = promptId
                    $0.errorMessage = nil
                }
                await downloadOutputs(for: jobId, files: Self.preferredOutputs(files), connection: conn, token: tok)
                return
            case .interrupted:
                await finishInterrupted(jobId, files: [], connection: conn, token: tok)
                return
            case .interruptedWithOutputs(let files):
                await finishInterrupted(jobId, files: Self.preferredOutputs(files), connection: conn, token: tok)
                return
            case .error(let fault):
                applyJobFailure(jobId, fault: fault)
                saveToDisk()
                return
            case .pending:
                break
            }
        }

        var foundInQueue = false
        if let queue = try? await comfyClient.fetchQueue(connection: conn, token: tok) {
            markConnectionReachable(conn.id, revision: conn.revision)
            liveQueueRemainingByConnection[conn.id] = queue.runningPromptIDs.count + queue.pendingPromptIDs.count
            if queue.runningPromptIDs.contains(promptId) {
                foundInQueue = true
                noteQueuePresence(jobId: jobId, promptId: promptId, phase: .generating)
                updateJob(jobId) { $0.queuePosition = nil }
            } else if let idx = queue.pendingPromptIDs.firstIndex(of: promptId) {
                foundInQueue = true
                noteQueuePresence(jobId: jobId, promptId: promptId, phase: .waiting)
                let pos = queue.runningPromptIDs.count + idx + 1
                updateJob(jobId) { $0.queuePosition = pos }
            }
        }
        // If a previously unreachable job is still not reachable / not in queue, do not restart background polling.
        if wasUnreachable && !foundInQueue { return }
        guard autoRecoverJobs, !Task.isCancelled, jobs.contains(where: { $0.id == jobId && $0.phase.isOpen }) else { return }
        activeExecutionTasks[jobId] = Task { [weak self] in
            await self?.monitorPromptUntilSettled(jobId: jobId, promptId: promptId, connection: conn, token: tok, wsStream: nil)
        }
    }

    func recoverOpenJobs() async {
        let recoverableIds = jobs.filter { $0.phase.isOpen || $0.isServerUnreachable }.map(\.id)
        for id in recoverableIds {
            await recoverJob(id)
        }
    }

    func recoverRecoverableJobs(forConnectionId connectionId: String) async {
        let ids = jobs
            .filter { $0.connectionId == connectionId && ($0.phase.isOpen || $0.isServerUnreachable) }
            .map(\.id)
        for id in ids {
            await recoverJob(id)
        }
    }

    func openQueueRun(_ job: GenerationJob) {
        guard workspaces.contains(where: { $0.id == job.workspaceId }) else { return }
        if activeWorkspaceId != job.workspaceId {
            switchWorkspace(to: job.workspaceId, preserveRoute: true)
        }
        let live = workflows.first { $0.id == job.workflowId && $0.workspaceId == job.workspaceId }
        let useSnapshot = live == nil
        let document = live ?? job.frozenWorkflow
        activeRunSession = RunSessionDraft(
            id: useSnapshot ? "queue-\(job.id)" : document.id,
            workspaceId: job.workspaceId,
            sourceWorkflowId: job.workflowId,
            sourceWorkId: nil,
            sourceConnectionId: useSnapshot ? job.connectionId : nil,
            sourceConnectionRevision: useSnapshot ? job.connectionRevision : nil,
            document: document,
            queueJobId: job.id,
            isQueueSnapshot: useSnapshot
        )
    }

    func removeOwnedPendingJobs(workspaceId: String, jobIDs: Set<String>) async {
        guard let workspace = workspaces.first(where: { $0.id == workspaceId }),
              let connection = connection(for: workspace) else { return }
        let token = token(for: connection)
        do {
            let queue = try await comfyClient.fetchQueue(connection: connection, token: token)
            guard connections.contains(where: { $0.id == connection.id && $0.revision == connection.revision })
            else { return }
            markConnectionReachable(connection.id, revision: connection.revision)
            let pending = Set(queue.pendingPromptIDs)
            let targets = jobs.filter {
                jobIDs.contains($0.id) && $0.workspaceId == workspaceId
                    && $0.connectionId == connection.id && $0.connectionRevision == connection.revision
                    && $0.phase.isOpen && $0.promptId.map(pending.contains) == true
            }
            let promptIDs = targets.compactMap(\.promptId)
            guard !promptIDs.isEmpty else {
                showToast("No pending jobs to remove")
                return
            }
            try await comfyClient.deleteQueueItems(connection: connection, token: token, promptIds: promptIDs)
            let after = try await comfyClient.fetchQueue(connection: connection, token: token)
            let stillQueued = Set(after.pendingPromptIDs + after.runningPromptIDs)
            var removedCount = 0
            for target in targets {
                guard let promptID = target.promptId, !stillQueued.contains(promptID),
                      case .pending = try await comfyClient.fetchHistory(connection: connection, token: token, promptId: promptID),
                      connections.contains(where: { $0.id == connection.id && $0.revision == connection.revision }),
                      jobs.contains(where: { $0.id == target.id && $0.phase.isOpen && $0.phase != .saving })
                else { continue }
                activeExecutionTasks[target.id]?.cancel()
                activeExecutionTasks[target.id] = nil
                updateJob(target.id) {
                    $0.phase = .cancelled
                    $0.errorMessage = "Removed from queue."
                }
                removedCount += 1
                saveToDisk()
            }
            showToast(removedCount == 1 ? "Removed 1 queued job" : "Removed \(removedCount) queued jobs")
        } catch {
            showToast("Couldn’t verify queued job removal")
        }
        await refreshQueue(workspaceId: workspaceId)
    }

    /// Queries real server `/queue` to populate read-only foreign jobs and reconcile our open jobs.
    func refreshQueue(workspaceId: String) async {
        guard let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connection(for: ws) else { return }
        let requestID = UUID()
        queueRefreshIDs[workspaceId] = requestID
        queueLoadStates[workspaceId] = .loading
        do {
            let snapshot = try await comfyClient.fetchQueue(connection: conn, token: token(for: conn))
            guard !Task.isCancelled, queueRefreshIDs[workspaceId] == requestID,
                  connections.contains(where: { $0.id == conn.id && $0.revision == conn.revision })
            else { return }
            markConnectionReachable(conn.id, revision: conn.revision)
            let ownedPromptIds = Set(
                jobs.filter { $0.workspaceId == workspaceId && $0.connectionRevision == conn.revision }
                    .compactMap(\.promptId)
            )
            foreignQueueByWorkspace[workspaceId] = ForeignQueueSnapshot(
                running: snapshot.runningPromptIDs.filter { !ownedPromptIds.contains($0) },
                pending: snapshot.pendingPromptIDs.filter { !ownedPromptIds.contains($0) }
            )
            var positions: [String: Int] = [:]
            for (index, promptID) in snapshot.pendingPromptIDs.enumerated() {
                positions[promptID] = index + 1
            }
            queuePositions[workspaceId] = positions
            liveQueueRemainingByConnection[conn.id] = snapshot.runningPromptIDs.count + snapshot.pendingPromptIDs.count
            let running = Set(snapshot.runningPromptIDs)
            for job in activeJobs(in: workspaceId) where job.connectionRevision == conn.revision && job.phase == .waiting {
                guard let pid = job.promptId else { continue }
                if running.contains(pid) {
                    updateJob(job.id) {
                        $0.phase = .generating
                        $0.queuePosition = nil
                    }
                } else if let rank = positions[pid] {
                    let position = snapshot.runningPromptIDs.count + rank
                    if resolvedJob(job).queuePosition != position {
                        updateJob(job.id) { $0.queuePosition = position }
                    }
                }
            }
            queueLoadStates[workspaceId] = .loaded
        } catch {
            guard queueRefreshIDs[workspaceId] == requestID else { return }
            queueLoadStates[workspaceId] = .failed
            return
        }
        let openIds = jobs.filter { $0.workspaceId == workspaceId && $0.phase.isOpen }.map(\.id)
        for id in openIds {
            await recoverJob(id)
        }
    }

    /// Traces upstream links from an output node ID to find the responsible sampler & canvas size node.
    /// Returns nil when multiple branches exist without an unambiguous upstream match (never fabricates metadata).
    func resolveUpstreamNodes(for outputNodeId: String?, in frozen: WorkflowDocument) -> (sampler: WorkflowNode?, size: WorkflowNode?) {
        let allSamplers = frozen.samplerNodeIDs.compactMap { frozen.nodes[$0] }
        let allSizes = frozen.orderedNodeIDs.compactMap { id -> WorkflowNode? in
            guard let n = frozen.nodes[id], n.inputs["width"] != nil && n.inputs["height"] != nil else { return nil }
            return n
        }

        if let startId = outputNodeId, frozen.nodes[startId] != nil {
            var visited: Set<String> = []
            var queue: [String] = [startId]
            var foundSamplers: [WorkflowNode] = []
            var foundSizes: [WorkflowNode] = []

            while !queue.isEmpty {
                let nid = queue.removeFirst()
                guard !visited.contains(nid), let node = frozen.nodes[nid] else { continue }
                visited.insert(nid)
                if node.inputs["steps"] != nil && (node.inputs["seed"] != nil || node.inputs["noise_seed"] != nil) {
                    foundSamplers.append(node)
                }
                if node.inputs["width"] != nil && node.inputs["height"] != nil {
                    foundSizes.append(node)
                }
                for val in node.inputs.values {
                    if case .link(let upstreamId, _) = val, !visited.contains(upstreamId) {
                        queue.append(upstreamId)
                    }
                }
            }
            let resolvedSampler = foundSamplers.first ?? (allSamplers.count == 1 ? allSamplers.first : nil)
            let resolvedSize = foundSizes.first ?? (allSizes.count == 1 ? allSizes.first : nil)
            return (resolvedSampler, resolvedSize)
        }

        // No output node ID: only attach sampler/size if unambiguous (single sampler / single size node).
        return (allSamplers.count == 1 ? allSamplers.first : nil, allSizes.count == 1 ? allSizes.first : nil)
    }

    func appendGeneratedWork(
        jobId: String,
        file: ComfyOutputFile,
        localFilename: String,
        index: Int,
        size: PortalMediaSize? = nil
    ) {
        guard let job = jobs.first(where: { $0.id == jobId }) else { return }
        if galleryWorks.contains(where: {
            $0.jobId == jobId && ($0.serverSubfolder ?? "") == file.subfolder
                && ($0.serverOutputType ?? "output") == file.type && $0.serverFilename == file.filename
        }) {
            return
        }
        let wsName = workspaces.first(where: { $0.id == job.workspaceId })?.name ?? "Server"
        let frozen = job.frozenWorkflow
        let (samplerNode, sizeNode) = resolveUpstreamNodes(for: file.nodeId, in: frozen)

        let provenance = WorkProvenance(
            workspaceId: job.workspaceId,
            workspaceName: wsName,
            workspaceRemoved: false,
            connectionId: job.connectionId,
            connectionRevision: job.connectionRevision,
            workflowId: job.workflowId,
            workflowTitle: job.workflowTitle,
            origin: job.origin,
            outputNodeId: file.nodeId,
            outputNodeTitle: file.nodeId.flatMap { frozen.nodes[$0]?.title },
            seed: samplerNode?.inputs["seed"]?.intValue ?? samplerNode?.inputs["noise_seed"]?.intValue,
            steps: samplerNode?.inputs["steps"]?.intValue,
            cfg: samplerNode?.inputs["cfg"]?.doubleValue,
            width: sizeNode?.inputs["width"]?.intValue,
            height: sizeNode?.inputs["height"]?.intValue
        )

        // Files of one run arrive in any order. They stand in the order the run made them, first one first.
        let siblings = galleryWorks.filter { $0.jobId == jobId }
        let start = siblings.first.map { $0.createdAt.addingTimeInterval(Double(Self.place(of: $0)) / 1000) }
        let stamp = (start ?? Date()).addingTimeInterval(-Double(index) / 1000)

        let work = GalleryWork(
            id: UUID().uuidString,
            jobId: jobId,
            label: "\(job.workflowTitle) #\(index)",
            kind: file.kind,
            localFilename: localFilename,
            serverSubfolder: file.subfolder.isEmpty ? nil : file.subfolder,
            serverOutputType: file.type,
            serverFilename: file.filename,
            // What the file is, not what the canvas was: an upscale or a crop changes it on the way.
            width: size?.width ?? provenance.width,
            height: size?.height ?? provenance.height,
            createdAt: stamp,
            provenance: provenance,
            frozenWorkflow: frozen
        )
        let before = galleryWorks.firstIndex { $0.jobId == jobId && Self.place(of: $0) > index }
        let after = galleryWorks.lastIndex { $0.jobId == jobId }.map { $0 + 1 }
        galleryWorks.insert(work, at: before ?? after ?? 0)
        updateJob(jobId) { $0.savedWorkIds.append(work.id) }

        if file.kind == .image, let wfIdx = workflows.firstIndex(where: { $0.id == job.workflowId }) {
            workflows[wfIdx].coverWorkId = work.id
        }
        saveToDisk()
    }

    /// Which result of its run a work is. The label ends with it.
    private static func place(of work: GalleryWork) -> Int {
        work.label.split(separator: "#").last.flatMap { Int($0) } ?? 0
    }

    /// Safe ownership-verified cancellation:
    /// - NEVER sends `/interrupt` during `.submitting` or `.saving` (would kill another user's job).
    /// - Checks `connectionRevision` and live `/queue` ownership before calling `deleteFromQueue` or `interrupt`.
    /// - NEVER claims `.cancelled` when the server HTTP call fails.
    @discardableResult
    func cancelJob(_ jobId: String) async -> Bool {
        guard let job = jobs.first(where: { $0.id == jobId }), job.phase.isOpen else { return false }

        // Phase 1: Submitting (no prompt_id receipt yet) -> cancel local submit only, never /interrupt.
        if job.phase == .submitting || job.promptId == nil {
            updateJob(jobId) {
                $0.phase = .unknown
                $0.errorMessage = "Waiting for confirmation from the server."
            }
            saveToDisk()
            showToast("Checking whether the server received this run")
            return false
        }

        // Phase 2: Saving (server already finished; downloading locally) -> cancel local download only, never /interrupt!
        if job.phase == .saving {
            activeExecutionTasks[jobId]?.cancel()
            activeExecutionTasks[jobId] = nil
            updateJob(jobId) { j in
                if j.savedWorkIds.isEmpty {
                    j.phase = .cancelled
                    j.errorMessage = "Stopped local download."
                } else {
                    j.phase = .partial
                    j.errorMessage = "Stopped local download (\(j.savedWorkIds.count) saved)."
                }
            }
            saveToDisk()
            showToast("Stopped local download")
            return true
        }

        guard let pid = job.promptId,
              let conn = connections.first(where: { $0.id == job.connectionId }),
              conn.revision == job.connectionRevision else {
            activeExecutionTasks[jobId]?.cancel()
            activeExecutionTasks[jobId] = nil
            updateJob(jobId) {
                $0.phase = .unknown
                $0.errorMessage = "Server changed since submission; cannot cancel remotely."
            }
            saveToDisk()
            showToast("Server changed; cannot cancel remotely")
            return false
        }

        let tok = token(for: conn)
        do {
            let queue = try await comfyClient.fetchQueue(connection: conn, token: tok)
            if queue.pendingPromptIDs.contains(pid) {
                try await comfyClient.deleteFromQueue(connection: conn, token: tok, promptId: pid)
                let after = try await comfyClient.fetchQueue(connection: conn, token: tok)
                guard !after.runningPromptIDs.contains(pid), !after.pendingPromptIDs.contains(pid),
                      case .pending = try await comfyClient.fetchHistory(connection: conn, token: tok, promptId: pid),
                      jobs.contains(where: { $0.id == jobId && ($0.phase == .waiting || $0.phase == .unknown) })
                else {
                    await recoverJob(jobId)
                    return false
                }
                activeExecutionTasks[jobId]?.cancel()
                activeExecutionTasks[jobId] = nil
                updateJob(jobId) {
                    $0.phase = .cancelled
                    $0.errorMessage = "Removed from queue."
                }
                saveToDisk()
                await refreshQueue(workspaceId: job.workspaceId)
                showToast("Removed from queue")
                return true
            } else if queue.runningPromptIDs.contains(pid) {
                try await comfyClient.interrupt(connection: conn, token: tok, promptId: pid)
                await recoverJob(jobId)
                await refreshQueue(workspaceId: job.workspaceId)
                showToast("Stop requested")
                return true
            } else {
                // Job is no longer in server queue; reconcile via history instead of sending blind /interrupt!
                await recoverJob(jobId)
                return false
            }
        } catch {
            showToast("Couldn't cancel on server: \(error.localizedDescription)")
            return false
        }
    }

    func updateJob(_ jobId: String, mutate: (inout GenerationJob) -> Void) {
        guard let idx = jobs.firstIndex(where: { $0.id == jobId }) else { return }
        let wasOpen = jobs[idx].phase.isOpen
        if let live = generationLive.liveTelemetryByJob[jobId] {
            live.apply(into: &jobs[idx])
        }
        mutate(&jobs[idx])
        if wasOpen && !jobs[idx].phase.isOpen {
            if jobs[idx].completedAt == nil { jobs[idx].completedAt = Date() }
            generationLive.recordQueueFinish(jobs[idx])
        }
        if !jobs[idx].phase.isOpen {
            generationLive.liveTelemetryByJob.removeValue(forKey: jobId)
        } else if generationLive.liveTelemetryByJob[jobId] != nil {
            generationLive.liveTelemetryByJob[jobId] = LiveJobTelemetry(job: jobs[idx])
        }
    }

    // MARK: - Global Gallery & Non-Destructive Explicit Cross-Workspace Reuse

    /// Takes results out of Gallery and run history at once. Their files stay until the notice is gone.
    func deleteGalleryWorks(ids: Set<String>) {
        let removed = galleryWorks.enumerated().filter { ids.contains($0.element.id) }
        guard !removed.isEmpty else { return }
        let covers = workflows.filter { $0.coverWorkId.map(ids.contains) == true }.map { ($0.id, $0.coverWorkId) }
        let files = Set(removed.map(\.element.localFilename))
        galleryWorks.removeAll { ids.contains($0.id) }
        for (id, _) in covers {
            if let idx = workflows.firstIndex(where: { $0.id == id }) { workflows[idx].coverWorkId = nil }
        }
        saveToDisk()
        showToast(removed.count == 1 ? "Deleted" : "Deleted \(removed.count)", undo: { [weak self] in
            guard let self else { return }
            mediaHeldForUndo.subtract(files)
            for (index, work) in removed { galleryWorks.insert(work, at: min(index, galleryWorks.count)) }
            for (id, cover) in covers {
                guard let idx = workflows.firstIndex(where: { $0.id == id }), workflows[idx].coverWorkId == nil else { continue }
                workflows[idx].coverWorkId = cover
            }
            saveToDisk()
        }, settled: { [weak self] in
            self?.mediaHeldForUndo.subtract(files)
            self?.releaseUnusedMedia(files)
        })
        mediaHeldForUndo.formUnion(files)
    }

    /// Explicitly copies a work's frozen workflow parameters into the currently active workspace
    /// and opens the Run editor in Edit mode WITHOUT auto-submitting.
    @discardableResult
    func copyWorkParametersToActiveWorkspace(_ work: GalleryWork) -> WorkflowDocument? {
        guard let targetWsId = activeWorkspaceId,
              let frozen = work.frozenWorkflow else {
            showToast("Saved parameters are unavailable")
            return nil
        }
        let targetWsName = activeWorkspace?.name ?? "server"
        let copied = WorkflowDocument(
            id: UUID().uuidString,
            workspaceId: targetWsId,
            title: "\(work.provenance.workflowTitle) copy",
            source: .copied,
            nodes: frozen.nodes,
            pinnedNodeIDs: frozen.pinnedNodeIDs,
            bypassedNodeIDs: frozen.bypassedNodeIDs,
            randomizeSeedNodeIDs: [],
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: nil,
            groups: frozen.groups,
            savedAt: Date()
        )
        workflows.insert(copied, at: 0)
        if let idx = workspaces.firstIndex(where: { $0.id == targetWsId }) {
            workspaces[idx].section = .workflows
        }
        openWorkflow(copied.id)
        saveToDisk()
        showToast("Copied to \(targetWsName)")
        return copied
    }

    /// Checks whether a work's original workspace, workflow, and server connection revision are still intact
    /// so opening a non-destructive snapshot draft will never silently target a different server.
    func canEditWorkSnapshotDirectly(_ work: GalleryWork) -> Bool {
        guard !work.provenance.workspaceRemoved,
              let ws = workspaces.first(where: { $0.id == work.provenance.workspaceId }),
              workflow(by: work.provenance.workflowId)?.workspaceId == ws.id,
              work.frozenWorkflow != nil else {
            return false
        }
        if let boundConnId = work.provenance.connectionId, let boundRev = work.provenance.connectionRevision {
            guard let conn = connection(for: ws), conn.id == boundConnId, conn.revision == boundRev else {
                return false
            }
        }
        return true
    }

    /// Explicitly switches to the work's source workspace and opens an INDEPENDENT snapshot draft
    /// from `work.frozenWorkflow` (fixed seed, WITHOUT auto-submitting and NEVER overwriting the original workflow!).
    /// Refuses silently reusing if original workspace/workflow was deleted or server host changed.
    @discardableResult
    func switchToSourceWorkspaceAndEdit(_ work: GalleryWork) -> RunSessionDraft? {
        guard canEditWorkSnapshotDirectly(work),
              let frozen = work.frozenWorkflow else {
            showToast("Original workflow or server changed; copy to reuse")
            return nil
        }
        switchWorkspace(to: work.provenance.workspaceId, section: .workflows, preserveRoute: true)

        let draftDoc = WorkflowDocument(
            id: "snapshot-\(work.id)",
            workspaceId: work.provenance.workspaceId,
            title: work.provenance.workflowTitle,
            source: frozen.source,
            nodes: frozen.nodes,
            pinnedNodeIDs: frozen.pinnedNodeIDs,
            bypassedNodeIDs: frozen.bypassedNodeIDs,
            randomizeSeedNodeIDs: [], // Fixed seed for exact snapshot reuse
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: work.id,
            savedAt: work.createdAt
        )
        let wsConn = workspaces.first(where: { $0.id == work.provenance.workspaceId }).flatMap { connection(for: $0) }
        let session = RunSessionDraft(
            id: draftDoc.id,
            workspaceId: work.provenance.workspaceId,
            sourceWorkflowId: work.provenance.workflowId,
            sourceWorkId: work.id,
            sourceConnectionId: work.provenance.connectionId ?? wsConn?.id,
            sourceConnectionRevision: work.provenance.connectionRevision ?? wsConn?.revision,
            document: draftDoc
        )
        activeRunSession = session
        showToast("Opened saved parameters in \(work.provenance.workspaceName)")
        return session
    }

}
