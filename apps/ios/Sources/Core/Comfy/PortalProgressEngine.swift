import Foundation

// MARK: - Expo 1089 Progress & Status Engine
// Mirrors:
//   - src/services/comfy-client.ts (overallProgress, handleMessage, binary liveness, ExecutionBlocked)
//   - src/features/generation/context/generation-context.tsx (5% sampler threshold, node reset, saving files)
//   - src/features/generation/components/generation-status-indicator.tsx & task-line.tsx & result-placeholder.tsx

struct ComfyNodeProgressState: Equatable, Hashable {
    let nodeId: String
    let state: String // "running" | "finished" | "pending" | ...
    let value: Double?
    let max: Double?
}

/// Folds per-file download fractions `[0...1]` into one `0...100` integer for the whole result set,
/// emitting a new value ONLY when the rounded integer changes (ports `overallProgress`, comfy-client.ts:82-93).
struct PortalDownloadProgressAggregator {
    let count: Int
    private var fractions: [Double]
    private var lastPercent: Int = -1

    init(count: Int) {
        let safeCount = max(0, count)
        self.count = safeCount
        self.fractions = Array(repeating: 0, count: safeCount)
    }

    /// Updates `index` (0-based) with `fraction` clamped to `0...1`.
    /// Returns the new normalized progress `0...1` if the rounded integer percentage changed, else `nil`.
    mutating func update(index: Int, fraction: Double) -> Double? {
        guard count > 0, index >= 0, index < count else { return nil }
        let clamped = fraction.isFinite ? min(1, max(0, fraction)) : 0
        fractions[index] = max(fractions[index], clamped)
        let sum = fractions.reduce(0, +)
        let pct = Int(((sum / Double(count)) * 100.0).rounded())
        guard pct != lastPercent else { return nil }
        lastPercent = pct
        return Double(pct) / 100.0
    }
}

/// Each completed node contributes one unit. An unfinished node with a real
/// step reading contributes a partial unit. This is not an estimate of time left.
enum PortalWorkflowProgress {
    static func fraction(completed: Int?, total: Int?, step: Double?) -> Double? {
        guard let total, total > 0, let completed, (0...total).contains(completed) else { return nil }
        let partial = step.flatMap { (0...1).contains($0) ? $0 : nil } ?? 0
        guard completed > 0 || partial > 0 else { return nil }
        return min(1, (Double(completed) + partial) / Double(total))
    }
}

/// One tracker per prompt. The WebSocket client ID is also unique to that job.
struct PortalRunProgressTracker {
    /// Coalesce dense bursts as in Expo, but report slow steps even when each is well below 5%.
    static let progressThresholdPercent: Double = 5.0
    private static let minimumStepInterval: TimeInterval = 0.25

    var promptId: String
    var nodeCount: Int
    private(set) var finishedNodes: Set<String> = []
    private(set) var phase: JobPhase = .waiting
    private(set) var currentNodeId: String? = nil
    private(set) var stepValue: Int = 0
    private(set) var stepMax: Int = 0
    private(set) var lastStepPercent: Double = 0
    private var lastPublishedStepAt = Date.distantPast
    private var hasExplicitSteps = false
    private(set) var queuePosition: Int? = nil
    private(set) var observedFiles: [ComfyOutputFile] = []
    private(set) var terminalCompleted: Bool = false
    private(set) var interrupted: Bool = false
    private(set) var errorMessage: String? = nil
    private(set) var errorNodeId: String? = nil
    private(set) var lastActivityAt: Date
    private(set) var started: Bool = false

    init(promptId: String, nodeCount: Int, now: Date = Date()) {
        self.promptId = promptId
        self.nodeCount = max(0, nodeCount)
        self.lastActivityAt = now
    }

    var completedNodeCount: Int { finishedNodes.count }

    var effectiveTotalNodes: Int {
        guard nodeCount > 0 else { return 0 }
        return max(nodeCount, finishedNodes.count + (currentNodeId == nil ? 0 : 1))
    }

    /// Valid determinate sampler fraction (`0...1`), or `nil` when current node has not reported steps (e.g. model load).
    var determinateStepFraction: Double? {
        guard phase == .generating, stepMax > 0, stepValue >= 0, stepValue <= stepMax else { return nil }
        return Double(stepValue) / Double(stepMax)
    }

    private func matches(_ eventPromptId: String?) -> Bool {
        if let eventPromptId {
            return eventPromptId == promptId
        }
        // Older servers omit prompt_id on this job's socket. An explicitly
        // queued sibling must not claim the running prompt's untagged ticks.
        return started || queuePosition == nil
    }

    private mutating func selectNode(_ id: String?) {
        currentNodeId = id
        stepValue = 0
        stepMax = 0
        lastStepPercent = 0
        lastPublishedStepAt = .distantPast
        hasExplicitSteps = false
    }

    private mutating func startGenerating() {
        started = true
        phase = .generating
        queuePosition = nil
    }

    private mutating func onNodeStart(_ nodeId: String) -> Bool {
        guard !nodeId.isEmpty, !finishedNodes.contains(nodeId), currentNodeId != nodeId else { return false }
        startGenerating()
        selectNode(nodeId)
        return true
    }

    private mutating func finishNode(_ id: String) -> Bool {
        guard !id.isEmpty, finishedNodes.insert(id).inserted else { return false }
        startGenerating()
        if currentNodeId == id { selectNode(nil) }
        return true
    }

    /// Ordinary step frames are authoritative. Some servers only send steps
    /// inside progress_state, where 0/1 is also used for a node without steps.
    private mutating func sample(_ value: Int, maximum: Int, explicit: Bool, now: Date) -> Bool {
        guard maximum > 0, explicit || (!hasExplicitSteps && maximum > 1) else { return false }
        if explicit { hasExplicitSteps = true }
        let value = min(maximum, max(0, value))
        guard stepValue != value || stepMax != maximum else { return false }
        let percent = Double(value) / Double(maximum) * 100
        guard stepMax != maximum || value == 1 || value == maximum
            || abs(percent - lastStepPercent) >= Self.progressThresholdPercent
            || now.timeIntervalSince(lastPublishedStepAt) >= Self.minimumStepInterval else { return false }
        startGenerating()
        stepValue = value
        stepMax = maximum
        lastStepPercent = percent
        lastPublishedStepAt = now
        return true
    }

    private mutating func updateNodes(_ nodes: [ComfyNodeProgressState], now: Date) -> Bool {
        var changed = false
        if nodes.count > nodeCount && (nodeCount > 0 || nodes.contains(where: { $0.state == "pending" })) {
            nodeCount = nodes.count
            changed = true
        }
        // Keep a current running node stable across unordered/parallel snapshots.
        // Avoid resetting every runner while scanning a single WebSocket frame.
        var running: ComfyNodeProgressState?
        for node in nodes {
            switch node.state {
            case "finished", "cached":
                if finishNode(node.nodeId) { changed = true }
            case "running" where !node.nodeId.isEmpty && !finishedNodes.contains(node.nodeId):
                if let previous = running {
                    if previous.nodeId == currentNodeId { continue }
                    if node.nodeId != currentNodeId && previous.nodeId < node.nodeId { continue }
                }
                running = node
            default: break
            }
        }
        guard let running, !finishedNodes.contains(running.nodeId) else { return changed }
        if onNodeStart(running.nodeId) { changed = true }
        if let rawValue = running.value, let rawMax = running.max,
           let value = Int(exactly: rawValue), let maximum = Int(exactly: rawMax),
           value >= 0, value <= maximum, sample(value, maximum: maximum, explicit: false, now: now) {
            changed = true
        }
        return changed
    }

    /// Applies one WebSocket event. Returns `true` if observable job state changed and should publish to `GenerationJob`.
    @discardableResult
    mutating func apply(event: ComfyExecutionEvent, now: Date = Date()) -> Bool {
        if terminalCompleted || interrupted || errorMessage != nil {
            // A few servers send final outputs after the completion notification.
            guard case .executed(let id, _, let files) = event, matches(id), !files.isEmpty else { return false }
            observedFiles = Self.mergePreferredOutputs(observedFiles + files)
            return false
        }
        switch event {
        case .status:
            return false

        case .preview:
            // Binary preview frames prove the server is actively sampling even when text frames pause.
            if started {
                lastActivityAt = now
            }
            return false

        case .started(let id):
            guard id == promptId else { return false }
            lastActivityAt = now
            started = true
            if phase == .waiting || phase == .submitting || phase == .unknown {
                phase = .generating
                queuePosition = nil
                return true
            }
            return false

        case .nodeExecuting(let id, let nodeId):
            guard matches(id) else { return false }
            if let nodeId {
                lastActivityAt = now
                return onNodeStart(nodeId)
            } else {
                // `executing(node: null)` is authoritative ONLY when its `prompt_id` explicitly matches ours.
                guard id == promptId else { return false }
                lastActivityAt = now
                terminalCompleted = true
                return true
            }

        case .progress(let id, let value, let maximum, let nodeId):
            guard matches(id), maximum > 0 else { return false }
            lastActivityAt = now
            var changed = false
            if let nodeId, !nodeId.isEmpty {
                guard !finishedNodes.contains(nodeId) else { return false }
                changed = onNodeStart(nodeId)
            }
            return sample(value, maximum: maximum, explicit: true, now: now) || changed

        case .progressState(let id, let nodes):
            guard matches(id), !nodes.isEmpty else { return false }
            lastActivityAt = now
            return updateNodes(nodes, now: now)

        case .executionCached(let id, let nodes):
            guard matches(id) else { return false }
            lastActivityAt = now
            var changed = false
            for node in nodes {
                if finishNode(node) { changed = true }
            }
            return changed

        case .executed(let id, let nodeId, let files):
            guard matches(id) else { return false }
            lastActivityAt = now
            let changed = nodeId.map { finishNode($0) } ?? false
            guard !files.isEmpty else { return changed }
            let merged = Self.mergePreferredOutputs(observedFiles + files)
            guard merged != observedFiles else { return changed }
            observedFiles = merged
            return true

        case .executionSuccess(let id):
            guard id == promptId else { return false }
            lastActivityAt = now
            terminalCompleted = true
            return true

        case .interrupted(let id):
            guard id == promptId else { return false }
            lastActivityAt = now
            interrupted = true
            return true

        case .error(let id, let nodeId, let nodeType, let exceptionType, let message):
            // ComfyUI `ExecutionBlocked` (switch/conditional branch) is NOT terminal (`comfy-client.ts:1167`).
            if exceptionType == "ExecutionBlocked" { return false }
            guard id == promptId else { return false }
            lastActivityAt = now
            errorNodeId = nodeId
            if let nodeType, !nodeType.isEmpty, !message.hasPrefix("[\(nodeType)]") {
                errorMessage = "[\(nodeType)] \(message)"
            } else {
                errorMessage = message
            }
            return true
        }
    }

    /// Reconciles live `/queue` snapshot (`queue_running`, `queue_pending`) to update 1-based queue position
    /// or promote a queued job to `.generating` when it enters `queue_running` (`generation-context.tsx:296-302`).
    @discardableResult
    mutating func applyQueueSnapshot(_ snapshot: ComfyQueueSnapshot) -> Bool {
        guard !terminalCompleted, !interrupted, errorMessage == nil else { return false }
        if snapshot.runningPromptIDs.contains(promptId) {
            started = true
            let changed = (phase != .generating || queuePosition != nil)
            phase = .generating
            queuePosition = nil
            return changed
        }
        if let pendingIdx = snapshot.pendingPromptIDs.firstIndex(of: promptId) {
            let pos = snapshot.runningPromptIDs.count + pendingIdx + 1
            // Never demote a job that already received live socket execution events back to queued.
            if started && phase == .generating { return false }
            let changed = (phase != .waiting || queuePosition != pos)
            phase = .waiting
            queuePosition = pos
            return changed
        }
        return false
    }

    /// Writes tracked progress back into a persisted `GenerationJob`.
    func sync(into job: inout GenerationJob) {
        if job.phase != .saving {
            job.phase = phase
        }
        let active = job.phase == .generating && !terminalCompleted
        job.currentNodeId = active ? currentNodeId : nil
        job.stepValue = active && stepMax > 0 ? stepValue : nil
        job.stepMax = active && stepMax > 0 ? stepMax : nil
        job.progress = active ? determinateStepFraction ?? 0 : 0
        job.completedNodes = max(finishedNodes.count, job.completedNodes ?? 0)
        job.totalNodes = effectiveTotalNodes
        if terminalCompleted {
            job.workflowProgress = 1
        } else if active, let measured = PortalWorkflowProgress.fraction(
            completed: finishedNodes.count, total: effectiveTotalNodes, step: determinateStepFraction
        ) {
            // A transition can arrive before the preceding node's finish frame.
            // Keep the last measurement until the confirmed count catches up.
            job.workflowProgress = max(job.workflowProgress ?? 0, measured)
        }
        job.queuePosition = (job.phase == .waiting) ? queuePosition : nil
    }

    static func mergePreferredOutputs(_ files: [ComfyOutputFile]) -> [ComfyOutputFile] {
        let formal = files.filter { $0.type == "output" }
        let candidates = formal.isEmpty ? files : formal
        var seen = Set<[String]>()
        return candidates.filter { seen.insert([$0.type, $0.subfolder, $0.filename]).inserted }
    }
}

// MARK: - Expo 1089 Unified UI Readout (`generation-status-indicator.tsx` + `task-line.tsx` + `result-placeholder.tsx`)

struct PortalJobReadout: Equatable {
    let title: String
    let nodeName: String?
    let shortJobTag: String?
    let metric: String?
    let determinateFraction: Double?
    let workflowFraction: Double?
    /// Compact controls report the whole graph. A sampler step alone cannot tell how much is left.
    let overallFraction: Double?
    let nodeCountText: String?
    let stepText: String?
    let phaseKey: String
    let accessibilityLabel: String
    let accessibilityValue: String?
    let compactSummary: String

    var isIndeterminate: Bool { determinateFraction == nil }

    static func shortId(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let compact = trimmed.replacingOccurrences(of: "-", with: "")
        return String(compact.prefix(6))
    }

    init(job: GenerationJob, queuePositionOverride: Int? = nil, outstandingCount: Int = 1) {
        let effectivePos = queuePositionOverride ?? job.queuePosition
        let short = Self.shortId(job.promptId ?? job.requestedPromptId ?? job.id)
        let tag = short.map { "#\($0)" }
        self.shortJobTag = tag

        let activeNodeName: String? = {
            guard job.phase == .generating, let nid = job.currentNodeId, !nid.isEmpty else { return nil }
            if let title = job.frozenWorkflow.nodes[nid]?.title, !title.isEmpty {
                return title
            }
            return "Node \(nid)"
        }()
        self.nodeName = activeNodeName

        let resolvedTitle: String = {
            switch job.phase {
            case .submitting:
                return "Submitting"
            case .waiting:
                if let pos = effectivePos, pos > 0 {
                    return "Queued · Position \(pos)"
                }
                return "Queued"
            case .generating:
                return "Generating"
            case .saving:
                return "Saving"
            case .unknown:
                return job.promptId != nil ? "Checking outputs" : "Checking queue"
            case .done:
                return "Completed"
            case .partial:
                return "Partially saved"
            case .failed:
                return job.isServerUnreachable ? "Server unreachable" : "Failed"
            case .cancelled:
                return "Cancelled"
            }
        }()
        self.title = resolvedTitle

        // Determinate fraction & metric (Expo `readout()` + `ServerStatus`, generation-status-indicator.tsx:21-65):
        // NEVER fabricate 0% or 4% when the server has not reported a real fraction!
        let fraction: Double?
        let metricText: String?
        let stepA11y: String?

        switch job.phase {
        case .saving:
            if let dl = job.downloadProgress, dl.isFinite, dl >= 0, dl <= 1 {
                fraction = dl
                let pct = "\(Int((dl * 100).rounded()))%"
                stepA11y = pct
                if job.expectedCount > 0 {
                    metricText = "\(min(job.savedWorkIds.count, job.expectedCount)) of \(job.expectedCount)"
                } else {
                    metricText = pct
                }
            } else {
                fraction = nil
                stepA11y = nil
                metricText = job.expectedCount > 0
                    ? "\(min(job.savedWorkIds.count, job.expectedCount)) of \(job.expectedCount)"
                    : nil
            }

        case .generating:
            if let sv = job.stepValue, let sm = job.stepMax, sm > 0, sv >= 0, sv <= sm {
                let ratio = Double(sv) / Double(sm)
                fraction = ratio
                metricText = "\(Int((ratio * 100).rounded()))%"
                stepA11y = "\(sv) / \(sm) steps"
            } else {
                // Model loading / CLIP encoding / VAE decode / non-sampling nodes:
                // NO fake percentage, use indeterminate WaitingTrack!
                fraction = nil
                metricText = nil
                stepA11y = nil
            }

        default:
            fraction = nil
            metricText = nil
            stepA11y = nil
        }

        self.determinateFraction = fraction
        self.stepText = job.phase == .generating ? stepA11y : nil
        if job.phase == .generating {
            let reported = job.workflowProgress.flatMap { (0...1).contains($0) ? $0 : nil }
            self.workflowFraction = reported ?? PortalWorkflowProgress.fraction(
                completed: job.completedNodes, total: job.totalNodes, step: fraction
            )
            if let completed = job.completedNodes, let total = job.totalNodes,
               total > 0, (0...total).contains(completed) {
                self.nodeCountText = "\(completed) / \(total) nodes"
            } else {
                self.nodeCountText = nil
            }
        } else {
            self.workflowFraction = nil
            self.nodeCountText = nil
        }
        self.overallFraction = job.phase == .generating ? workflowFraction : fraction
        self.metric = metricText
        self.phaseKey = "\(job.id):\(job.phase == .saving ? "saving" : "node:\(job.currentNodeId ?? "steps")")"

        let nodeDetail: String? = {
            guard job.phase == .generating,
                  let completed = job.completedNodes,
                  let total = job.totalNodes,
                  total > 0 else { return nil }
            return "Nodes \(completed) / \(total)"
        }()

        let a11yValParts = [stepA11y, nodeDetail].compactMap { $0 }
        self.accessibilityValue = a11yValParts.isEmpty ? nil : a11yValParts.joined(separator: ", ")

        let jobLabel = short.map { "Job \($0)" }
        let countLabel = outstandingCount > 1 ? "\(outstandingCount) active jobs" : nil
        self.accessibilityLabel = [
            resolvedTitle,
            activeNodeName,
            (activeNodeName == nil || countLabel != nil) ? jobLabel : nil,
            countLabel,
            "open queue"
        ].compactMap { $0 }.joined(separator: ", ")

        // Compact one-line summary for Queue rows, Home dock, and Agent run cards.
        switch job.phase {
        case .generating:
            if let node = activeNodeName, let m = metricText {
                self.compactSummary = "Generating · \(node) · \(m)"
            } else if let m = metricText {
                self.compactSummary = "Generating · \(m)"
            } else if let node = activeNodeName {
                self.compactSummary = "Generating · \(node)"
            } else {
                self.compactSummary = "Generating"
            }
        case .saving:
            if let m = metricText {
                self.compactSummary = "Saving · \(m)"
            } else {
                self.compactSummary = "Saving"
            }
        case .waiting:
            self.compactSummary = resolvedTitle
        default:
            self.compactSummary = resolvedTitle
        }
    }
}
