import Foundation
import Network
import SwiftUI

enum GlobalRoute: Hashable {
    case home
    case settings
}

enum QueueLoadState: Equatable {
    case loading
    case loaded
    case failed
}

struct ForeignQueueSnapshot: Equatable {
    var running: [String] = []
    var pending: [String] = []

    var totalCount: Int { running.count + pending.count }
}

/// Preserve Gallery order without scanning all results for every visible row.
/// Store only filenames and keys. Frozen workflows remain owned by Gallery.
private struct WorkflowCoverIndex {
    private struct Source: Hashable {
        let workspace: String
        let workflow: String
    }

    private var byWork: [String: String] = [:]
    private var latest: [Source: String] = [:]

    init(_ works: [GalleryWork]) {
        byWork.reserveCapacity(works.count)
        // A sound has no picture to lend.
        for work in works where work.kind != .audio {
            if byWork[work.id] == nil { byWork[work.id] = work.localFilename }
            let source = Source(workspace: work.provenance.workspaceId, workflow: work.provenance.workflowId)
            if latest[source] == nil { latest[source] = work.id }
        }
    }

    func workID(for workflow: WorkflowDocument) -> String? {
        guard !workflow.noCover, workflow.coverImageFilename?.isEmpty != false else { return nil }
        if let id = workflow.coverWorkId, byWork[id] != nil { return id }
        return latest[Source(workspace: workflow.workspaceId, workflow: workflow.id)]
    }

    func filename(for workflow: WorkflowDocument) -> String? {
        workID(for: workflow).flatMap { byWork[$0] }
    }
}

/// High-frequency per-job execution & download telemetry isolated from `AppStore`'s global `ObservableObject`.
struct LiveJobTelemetry: Equatable {
    var progress: Double
    var workflowProgress: Double?
    var downloadProgress: Double?
    var currentNodeId: String?
    var completedNodes: Int?
    var totalNodes: Int?
    var stepValue: Int?
    var stepMax: Int?
    var queuePosition: Int?

    init(job: GenerationJob) {
        self.progress = job.progress
        self.workflowProgress = job.workflowProgress
        self.downloadProgress = job.downloadProgress
        self.currentNodeId = job.currentNodeId
        self.completedNodes = job.completedNodes
        self.totalNodes = job.totalNodes
        self.stepValue = job.stepValue
        self.stepMax = job.stepMax
        self.queuePosition = job.queuePosition
    }

    func apply(into job: inout GenerationJob) {
        job.progress = progress
        job.workflowProgress = workflowProgress
        job.downloadProgress = downloadProgress
        job.currentNodeId = currentNodeId
        job.completedNodes = completedNodes
        job.totalNodes = totalNodes
        job.stepValue = stepValue
        job.stepMax = stepMax
        job.queuePosition = queuePosition
    }
}

/// Lightweight live sub-store for high-frequency WebSocket queue counts, sampling steps, and download progress.
@MainActor
final class GenerationLiveState: ObservableObject {
    @Published var liveQueueRemainingByConnection: [String: Int] = [:]
    @Published var liveTelemetryByJob: [String: LiveJobTelemetry] = [:]
    /// Observed on its own: a frame of a run redraws only the picture that shows it.
    let previews = GenerationPreviews()

    // Transient and shared between tabs. Loading saved jobs never replays old outcomes.
    enum QueueFeedback: Equatable { case completed, needsAttention }

    @Published private(set) var queueFeedback: [String: QueueFeedback] = [:]
    private var completionTimers: [String: Task<Void, Never>] = [:]

    func recordQueueFinish(_ job: GenerationJob) {
        let id = job.workspaceId
        // One successful item in a batch must not hide an unseen failure.
        guard queueFeedback[id] != .needsAttention else { return }
        completionTimers.removeValue(forKey: id)?.cancel()
        switch job.phase {
        case .failed, .partial:
            queueFeedback[id] = .needsAttention
        case .done:
            queueFeedback[id] = .completed
            completionTimers[id] = Task { [weak self] in
                do { try await Task.sleep(for: .seconds(2)) } catch { return }
                guard !Task.isCancelled else { return }
                self?.queueFeedback[id] = nil
                self?.completionTimers[id] = nil
            }
        default:
            queueFeedback[id] = nil
        }
    }

    func acknowledgeQueue(_ workspaceId: String) {
        completionTimers.removeValue(forKey: workspaceId)?.cancel()
        if queueFeedback[workspaceId] != nil { queueFeedback[workspaceId] = nil }
    }

    func resolved(_ job: GenerationJob) -> GenerationJob {
        guard let live = liveTelemetryByJob[job.id] else { return job }
        var merged = job
        live.apply(into: &merged)
        return merged
    }
}

/// The page in view. Almost every view listens to `AppStore`, and a change of page concerns only the shell and
/// the two pages it joins, so it is announced here and nowhere else.
@MainActor
@Observable
final class ShownPageState {
    private(set) var section = WorkspaceSection.workflows
    /// For parts that only change between browsing and the conversation.
    private(set) var isAgent = false

    fileprivate func follow(_ workspace: Workspace?) {
        let next = workspace?.section ?? .workflows
        if section != next { section = next }
        if isAgent != (next == .agent) { isAgent = next == .agent }
    }
}

/// Lightweight live sub-store for background server health checks and fluctuating latency readings.
@MainActor
final class ConnectionLiveState: ObservableObject {
    @Published var checkingConnectionIDs: Set<String> = []
    @Published var latencyMsByConnection: [String: Int] = [:]
}

/// Lightweight live sub-store for high-frequency Agent token streaming and busy indicators.
@MainActor
final class AgentLiveState: ObservableObject {
    @Published var streamingTextByConversation: [String: String] = [:]
    @Published var busyConversationIDs: Set<String> = []
    @Published var attachmentImports: [String: UUID] = [:]
    /// The tools at work, by conversation. The agent is busy until they are done, too.
    @Published var runningTools: [String: Set<String>] = [:]

    func isWorking(_ conversationID: String) -> Bool {
        busyConversationIDs.contains(conversationID) || runningTools[conversationID]?.isEmpty == false
    }
}

/// Precomputed, version-cached Workflow History snapshot avoiding O(n²) per-row rebuilding.
struct CachedWorkflowHistorySnapshot {
    let entries: [WorkflowHistoryEntry]
    let searchHaystackById: [String: String]
}

@MainActor
final class AppStore: ObservableObject {
    // MARK: - Isolated High-Frequency Live Sub-Stores
    let generationLive = GenerationLiveState()
    let connectionLive = ConnectionLiveState()
    let serverUsage = ServerUsageState()
    let agentLive = AgentLiveState()
    let shownPage = ShownPageState()
    // MARK: - Persisted Domain State
    @Published var appearance: AppAppearance = .system
    @Published var activeWorkspaceId: String? = nil {
        didSet { shownPage.follow(activeWorkspace) }
    }
    @Published var connections: [ServerConnection] = [] {
        didSet { invalidateWorkflowHistoryCache() }
    }
    var workspaces: [Workspace] = [] {
        willSet { if !isTurningPage { objectWillChange.send() } }
        didSet {
            if !isTurningPage { invalidateWorkflowHistoryCache() }
            shownPage.follow(activeWorkspace)
        }
    }
    private var isTurningPage = false
    var workflows: [WorkflowDocument] = [] {
        willSet { workflowWillChange() }
        didSet { invalidateWorkflowHistoryCache() }
    }
    /// Set just before a synced workflow is added, which is what redraws the page.
    var workflowArrivals = WorkflowArrivals()
    private var workflowCovers: WorkflowCoverIndex?
    @Published var galleryWorks: [GalleryWork] = [] {
        didSet {
            workflowCovers = nil
            invalidateWorkflowHistoryCache()
        }
    }
    @Published var conversations: [AgentConversation] = []
    @Published var workflowHistory: [WorkflowHistoryRecord] = [] {
        didSet { invalidateWorkflowHistoryCache() }
    }
    @Published var forgottenHistoryKeys: Set<String> = [] {
        didSet { invalidateWorkflowHistoryCache() }
    }
    @Published var hiddenServerWorkflows: [String: [String]] = [:]
    @Published var lastServerSyncByWorkspace: [String: Date] = [:]
    @Published var quickAction: QuickAction? = nil
    @Published var aiConfigurations: [AIProviderConfig] = []
    @Published var activeAIConfigurationID: String?
    @Published var agentConsents: Set<String> = []
    @Published var agentConsentRequest: AgentConsentRequest?

    private(set) var aiProvider: AIProviderConfig {
        get { aiConfigurations.first(where: { $0.id == activeAIConfigurationID }) ?? .unconfigured }
        set {
            if let index = aiConfigurations.firstIndex(where: { $0.id == newValue.id }) {
                aiConfigurations[index] = newValue
            } else {
                aiConfigurations.append(newValue)
            }
            activeAIConfigurationID = newValue.id
        }
    }
    private var openJobsByWorkspace: [String: [GenerationJob]]?
    @Published var jobs: [GenerationJob] = [] {
        didSet { openJobsByWorkspace = nil }
    }

    // MARK: - Runtime / Ephemeral State
    // Delivery is only automatic within this session and to the original provider.
    @Published var followUpTargets: [UUID: AgentFollowUpTarget] = [:]
    @Published var resolvingAgentTools: Set<String> = []
    var agentToolTasks: [String: Task<Void, Never>] = [:]
    @Published var modelCountsByConnection: [String: Int] = [:]
    @Published var serverModelsByConnection: [String: [ServerModelEntry]] = [:]
    @Published var refreshingModelFoldersByConnection: [String: Set<String>] = [:]
    @Published var objectInfoByConnection: [String: [String: [String: NodeInputSchema]]] = [:]
    var pendingSharedMediaDelivery: StagedSharedMediaDelivery? = nil
    var consumedSharedMediaDelivery: (id: String, delivery: StagedSharedMediaDelivery?)? = nil
    @Published var nodeClassSchemasByConnection: [String: [String: NodeClassSchema]] = [:]
    @Published var serverSyncStatusByWorkspace: [String: ServerWorkflowSyncStatus] = [:]
    @Published var queueLoadStates: [String: QueueLoadState] = [:]
    @Published var queuePositions: [String: [String: Int]] = [:]
    var queueRefreshIDs: [String: UUID] = [:]
    @Published var foreignQueueByWorkspace: [String: ForeignQueueSnapshot] = [:]
    @Published var activeRoute: GlobalRoute = .home

    /// Backwards-compatible non-`@Published` accessors forwarding to isolated live sub-stores.
    /// Mutating these fires ONLY the dedicated sub-store's `objectWillChange` (0 `AppStore.objectWillChange`).
    var checkingConnectionIDs: Set<String> {
        get { connectionLive.checkingConnectionIDs }
        set {
            if connectionLive.checkingConnectionIDs != newValue {
                connectionLive.checkingConnectionIDs = newValue
            }
        }
    }

    var liveQueueRemainingByConnection: [String: Int] {
        get { generationLive.liveQueueRemainingByConnection }
        set {
            if generationLive.liveQueueRemainingByConnection != newValue {
                generationLive.liveQueueRemainingByConnection = newValue
            }
        }
    }

    var streamingTextByConversation: [String: String] {
        get { agentLive.streamingTextByConversation }
        set {
            if agentLive.streamingTextByConversation != newValue {
                agentLive.streamingTextByConversation = newValue
            }
        }
    }

    var busyConversationIDs: Set<String> {
        get { agentLive.busyConversationIDs }
        set {
            if agentLive.busyConversationIDs != newValue {
                agentLive.busyConversationIDs = newValue
            }
        }
    }
    /// Monotonic counter incremented on explicit navigation requests so re-tapping an entry
    /// (e.g. Settings after an interrupted swipe-back) always reconciles the UIKit navigation stack.
    @Published var navigationRequestNonce: Int = 0
    var activeRunSession: RunSessionDraft? {
        willSet { workflowWillChange() }
    }

    // Keep autosave and Generate in sync with the visible input, without
    // invalidating the whole app for each keystroke or stepper repeat.
    private var writingRunInput = false
    private var hasUnpublishedRunInput = false

    private func workflowWillChange() {
        if writingRunInput {
            hasUnpublishedRunInput = true
        } else {
            hasUnpublishedRunInput = false
            objectWillChange.send()
        }
    }

    @discardableResult
    func updateRunInput(sessionID: String, nodeID: String, key: String, value: NodeValue) -> Bool {
        guard let session = activeRunSession, session.id == sessionID else { return false }
        let document = session.isSnapshotDraft ? session.document : workflow(by: session.sourceWorkflowId)
        guard let document, let old = document.nodes[nodeID]?.inputs[key], old != value else { return false }
        switch (old, value) {
        case (.string, .string), (.int, .int), (.double, .int):
            break
        case (.int, .double(let v)), (.double, .double(let v)):
            guard v.isFinite else { return false }
        default:
            // A delayed control must never replace a link, removed input or other field type.
            return false
        }
        writingRunInput = true
        defer { writingRunInput = false }
        updateNodeInput(workflowId: document.id, nodeId: nodeID, inputKey: key, value: value)
        return true
    }

    func finishRunInputEditing() {
        guard hasUnpublishedRunInput else { return }
        workflowWillChange()
    }

    func navigate(to route: GlobalRoute) {
        if activeRoute != route {
            activeRoute = route
        }
        navigationRequestNonce += 1
    }
    @Published var showConnectSheet: Bool = false
    @Published var editingWorkspaceId: String? = nil
    @Published var pendingSharedImport: PendingSharedImport? = nil
    @Published var importEntry: WorkflowImportEntry?
    @Published var showGuideSheet: Bool = false
    @Published var activeWorkflowReview: WorkflowReviewRequest? = nil
    @Published var galleryRequest: GalleryRequest?

    /// A viewer may finish dismissing after a server change. Never route that output
    /// into a different workspace or close its Run.
    func openGallery(work: GalleryWork) {
        guard let id = activeWorkspace?.id, id == work.provenance.workspaceId else { return }
        closeRunSession()
        navigate(to: .home)
        galleryRequest = GalleryRequest(workID: work.id, workspaceID: id)
        setWorkspaceSection(.gallery)
    }

    @Published var dismissGalleryViewerNonce: Int = 0
    /// Keeps the status bar readable over full-screen media even in light mode.
    @Published var forceLightStatusBar: Bool = false
    @Published private(set) var toast: PortalToast?
    /// Files of results that were just deleted. They go when the deletion can no longer be undone.
    var mediaHeldForUndo: Set<String> = []
    @Published var storageCorruptionMessage: String? = nil

    /// Fires strictly after `/prompt` returns a real `prompt_id` receipt so the Run UI
    /// plays the queue flight animation only on verified receipts.
    @Published var lastReceiptJobId: String? = nil
    @Published var lastReceiptNonce: Int = 0

    // MARK: - Dependencies
    let persistence: PortalPersistence
    let secrets: SecretStoring
    let comfyClient: ComfyAPIClient
    let agentService: AgentService
    /// SSH to the machines behind servers, and the Agent's requests to other hosts. Tests replace both.
    var remoteShell: RemoteShell = SSHRemoteShell()
    var httpSession = URLSession(configuration: .ephemeral)
    var restartPollInterval: Duration = .seconds(3)
    /// Long tool results the model can go on reading (`read_more`).
    var agentLongResults: [(id: String, text: String)] = []

    var activeExecutionTasks: [String: Task<Void, Never>] = [:]
    var cancelledPreDispatchJobIDs: Set<String> = []
    let autoRecoverJobs: Bool
    var downloadAggregators: [String: PortalDownloadProgressAggregator] = [:]
    var downloadOrderToIndex: [String: [Int: Int]] = [:]
    var recoveringJobIDs: Set<String> = []
    var activeAgentTaskIDs: [String: UUID] = [:]
    var activeAgentRequests: [String: (text: String, toolTurnID: UUID?)] = [:]
    var activeAgentTasks: [String: Task<Void, Never>] = [:]
    var pendingStreamingTextByConversation: [String: String] = [:]
    var lastStreamingPublishAtByConversation: [String: Date] = [:]
    var streamingFlushTasks: [String: Task<Void, Never>] = [:]
    var toastTask: Task<Void, Never>?
    /// Works of the app before 2.0 that are still coming in.
    var expoImportTask: Task<Void, Never>?

    // Connection health, network monitor, and cache state
    var checkingConnections: Set<String> = []
    var activeHealthObservers: [String: Task<Void, Never>] = [:]
    var activeRefreshTasks: [String: Task<Void, Never>] = [:]
    var activeServerAssetsRefreshTasks: [String: Task<Void, Never>] = [:]
    var networkPathMonitor: NWPathMonitor? = nil
    var lastNetworkPathSignature: (satisfied: Bool, interfaces: Set<NWInterface.InterfaceType>)? = nil
    var didEnterBackgroundSinceLastActive: Bool = false
    var foregroundRefreshCount: Int = 0
    private var schemaLoads: [String: (revision: Int, task: Task<Void, Never>)] = [:]
    var objectInfoCacheTTL: TimeInterval = 600
    var objectInfoLoadedAtByConnection: [String: (revision: Int, fetchedAt: Date)] = [:]
    var unreachableJobTimeoutSeconds: TimeInterval = 180
    var pollFailureBackoffBaseSeconds: TimeInterval = 2.0
    var pollFailureBackoffCapSeconds: TimeInterval = 60.0
    var wsReconnectBackoffBaseSeconds: TimeInterval = 2.0
    var wsReconnectBackoffCapSeconds: TimeInterval = 60.0
    var agentStreamingThrottleNanoseconds: UInt64 = 55_000_000
    var workflowHistoryCacheRebuilds: Int = 0
    var cachedWorkflowHistoryCount: Int?
    var cachedHistorySnapshots: [String: CachedWorkflowHistorySnapshot] = [:]
    var redownloadingWorkIDs: Set<String> = []
    /// Shared per-server cache of ComfyUI input media assets (images & videos only).
    @Published var serverAssetsByServerKey: [String: ServerAssetsSnapshot] = [:]
    var hasLoadedServerAssetsDiskCache: Bool = false

    init(
        persistence: PortalPersistence = PortalPersistence(),
        secrets: SecretStoring = KeychainStore.shared,
        comfyClient: ComfyAPIClient = ComfyAPIClient(),
        agentService: AgentService = AgentService(),
        autoRecoverJobs: Bool = true,
        expoStorage: ExpoStorage? = nil
    ) {
        self.persistence = persistence
        self.secrets = secrets
        self.comfyClient = comfyClient
        self.agentService = agentService
        self.autoRecoverJobs = autoRecoverJobs
        loadFromDisk()
        PortalEnvironmentVariables(secrets: secrets).migrateLegacyKeys()
        if let expoStorage { importFromExpo(expoStorage) }
        if autoRecoverJobs {
            Task.detached(priority: .background) {
                _ = ComfyAPIClient.cleanupStaleTemporaryFiles()
            }
            startNetworkPathMonitor()
            if jobs.contains(where: { $0.phase.isOpen }) {
                Task { [weak self] in
                    await self?.recoverOpenJobs()
                }
            }
        }
    }

    deinit {
        networkPathMonitor?.cancel()
    }

    func invalidateWorkflowHistoryCache() {
        cachedWorkflowHistoryCount = nil
        cachedHistorySnapshots.removeAll(keepingCapacity: true)
    }

    func markObjectInfoLoaded(connectionId: String, revision: Int) {
        objectInfoLoadedAtByConnection[connectionId] = (revision: revision, fetchedAt: Date())
    }

    func hasActiveAgentTask(for conversationId: String) -> Bool {
        activeAgentTasks[conversationId] != nil
    }

    func beginStreamingTurnForTesting(conversationId: String, turnID: UUID) {
        activeAgentTaskIDs[conversationId] = turnID
        busyConversationIDs.insert(conversationId)
        streamingTextByConversation[conversationId] = ""
        activeAgentTasks[conversationId] = Task {
            try? await Task.sleep(nanoseconds: 30_000_000_000)
        }
    }

    // MARK: - Persistence (Safe load: never silently overwrites corrupted disk state)

    func loadFromDisk() {
        switch persistence.loadStateSafely(secrets: secrets) {
        case .empty:
            storageCorruptionMessage = nil
        case .loaded(let loaded):
            storageCorruptionMessage = nil
            let merge = PortalServerMerge.merge(loaded)
            // One Agent conversation per server: older threads from previous builds are dropped.
            let single = PortalSingleConversation.collapse(merge.state)
            let state = single.state
            appearance = state.appearance
            activeWorkspaceId = state.activeWorkspaceId
            connections = state.connections
            workspaces = state.workspaces
            workflows = state.workflows
            galleryWorks = state.galleryWorks
            conversations = state.conversations.map(\.settled)
            workflowHistory = state.workflowHistory
            forgottenHistoryKeys = Set(state.forgottenHistoryKeys)
            hiddenServerWorkflows = state.hiddenServerWorkflows
            lastServerSyncByWorkspace = state.lastServerSyncByWorkspace
            quickAction = state.quickAction
            agentConsents = Set(state.agentConsents)
            jobs = state.jobs
            aiConfigurations = state.aiConfigurations.map { config in
                var updated = config
                updated.hasAPIKey = aiProviderAPIKey(forFormat: config.format, endpoint: config.endpoint) != nil
                updated.isConfigured = config.isConfigured && computeProviderConfigured(updated)
                return updated
            }
            activeAIConfigurationID = state.activeAIConfigurationID
            if activeWorkspaceId == nil, let first = workspaces.first {
                activeWorkspaceId = first.id
            }
            if !single.dropped.isEmpty {
                releaseUnusedMedia(single.dropped.reduce(into: Set<String>()) { $0.formUnion(attachmentFiles(in: $1)) })
            }
            if merge.mergedCount > 0 || !single.dropped.isEmpty {
                saveToDisk()
            }
        case .corrupted(let backupURL, _):
            let backupLabel = backupURL?.lastPathComponent ?? "local backup"
            storageCorruptionMessage = "Saved app data could not be read and was backed up to \(backupLabel). Writing is paused to protect your data."
        }
    }

    func resetCorruptedStorageAndStartFresh() {
        persistence.unlockAfterCorruptionReset()
        storageCorruptionMessage = nil
        saveToDisk()
        showToast("Started fresh local storage")
    }

    @discardableResult
    func saveToDisk() -> Bool {
        let retainedIDs = Set(jobs.prefix(40).map(\.id))
        let recentJobs = jobs
            .filter { $0.phase.isOpen || retainedIDs.contains($0.id) }
            .map { resolvedJob($0) }
        let snapshot = PortalPersistedState(
            appearance: appearance,
            activeWorkspaceId: activeWorkspaceId,
            connections: connections,
            workspaces: workspaces,
            workflows: workflows,
            galleryWorks: galleryWorks,
            conversations: conversations,
            workflowHistory: workflowHistory,
            forgottenHistoryKeys: Array(forgottenHistoryKeys).sorted(),
            hiddenServerWorkflows: hiddenServerWorkflows,
            lastServerSyncByWorkspace: lastServerSyncByWorkspace,
            jobs: recentJobs,
            aiConfigurations: aiConfigurations,
            activeAIConfigurationID: activeAIConfigurationID,
            quickAction: quickAction,
            agentConsents: agentConsents.sorted()
        )
        return persistence.scheduleSaveState(snapshot)
    }

    /// Synchronously drains any debounced background persistence writes before app suspension or termination.
    func flushPersistence() {
        persistence.flushPendingSaves()
    }

    /// Returns a job overlaid with the latest high-frequency live telemetry from `generationLive`.
    func resolvedJob(_ job: GenerationJob) -> GenerationJob {
        guard let live = generationLive.liveTelemetryByJob[job.id] else { return job }
        var merged = job
        live.apply(into: &merged)
        return merged
    }

    /// Returns the latest measured latency for a server connection, preferring isolated live telemetry.
    func latencyMs(for connection: ServerConnection) -> Int? {
        connectionLive.latencyMsByConnection[connection.id] ?? connection.latencyMs
    }

    /// Applies tracker updates, mutating `AppStore.jobs` ONLY on structural transitions (phase/promptId/error).
    /// High-frequency step/node/progress/queuePosition ticks write exclusively to `generationLive` (0 `AppStore.objectWillChange`).
    /// Returns `true` when a structural change occurred.
    @discardableResult
    func applyLiveTrackerUpdate(
        jobId: String,
        tracker: PortalRunProgressTracker,
        promptId: String
    ) -> Bool {
        guard let idx = jobs.firstIndex(where: { $0.id == jobId }) else { return false }
        let baseJob = jobs[idx]
        var candidate = resolvedJob(baseJob)
        tracker.sync(into: &candidate)
        candidate.promptId = promptId
        candidate.errorMessage = nil

        let structuralChanged =
            baseJob.phase != candidate.phase ||
            baseJob.promptId != candidate.promptId ||
            baseJob.errorMessage != candidate.errorMessage

        if structuralChanged {
            jobs[idx] = candidate
            if candidate.phase.isOpen {
                generationLive.liveTelemetryByJob[jobId] = LiveJobTelemetry(job: candidate)
            } else {
                generationLive.liveTelemetryByJob.removeValue(forKey: jobId)
            }
            return true
        }

        let nextTelemetry = LiveJobTelemetry(job: candidate)
        if generationLive.liveTelemetryByJob[jobId] != nextTelemetry {
            generationLive.liveTelemetryByJob[jobId] = nextTelemetry
        }
        return false
    }

    /// Publishes in-flight download progress exclusively to `generationLive` (0 `AppStore.objectWillChange`).
    func setLiveDownloadProgress(jobId: String, fraction: Double) {
        guard let baseJob = jobs.first(where: { $0.id == jobId }) else { return }
        var telemetry = generationLive.liveTelemetryByJob[jobId] ?? LiveJobTelemetry(job: baseJob)
        guard telemetry.downloadProgress != fraction else { return }
        telemetry.downloadProgress = fraction
        generationLive.liveTelemetryByJob[jobId] = telemetry
    }

    // MARK: - Computed Helpers

    var activeWorkspace: Workspace? {
        guard let id = activeWorkspaceId else { return nil }
        return workspaces.first(where: { $0.id == id })
    }

    func connection(for workspace: Workspace?) -> ServerConnection? {
        guard let cid = workspace?.connectionId else { return nil }
        return connections.first(where: { $0.id == cid })
    }

    func token(for connection: ServerConnection) -> String? {
        secrets.readSecret(account: KeychainStore.serverTokenAccount(connectionId: connection.id))
    }

    func checkSavedServerToken(for connection: ServerConnection) throws -> Bool {
        try secrets.checkReadableSecret(account: KeychainStore.serverTokenAccount(connectionId: connection.id)) != nil
    }

    /// Tests a download-host variable with the typed value, or the saved value of `saved` when nothing is typed.
    func testModelHostKey(name: String, draft: String, saved: String?) async throws -> String {
        guard let service = ExternalKeyService.downloadService(forEnvironmentName: name) else {
            throw AgentServiceError.requestFailed("Portal doesn’t use \(name) for downloads.")
        }
        let typed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let key = try typed.isEmpty
            ? saved.flatMap { try secrets.checkReadableSecret(account: PortalEnvironmentVariables.account($0)) }
            : typed
        guard let key, !key.isEmpty else {
            throw AgentServiceError.requestFailed("Enter a value before testing.")
        }
        return try await agentService.testModelHostKey(service: service, key: key)
    }

    func aiProviderAPIKey(forFormat format: AIAPIFormat, endpoint: String) -> String? {
        guard let account = KeychainStore.aiProviderKeyAccount(format: format, endpoint: endpoint) else {
            return nil
        }
        return secrets.readSecret(account: account)
    }

    func hasAIProviderAPIKey(forFormat format: AIAPIFormat, endpoint: String) -> Bool {
        aiProviderAPIKey(forFormat: format, endpoint: endpoint) != nil
    }

    @discardableResult
    func deleteAIProviderAPIKey(forFormat format: AIAPIFormat, endpoint: String) -> Bool {
        guard let account = KeychainStore.aiProviderKeyAccount(format: format, endpoint: endpoint) else { return false }
        let key = secrets.readSecret(account: account), before = aiConfigurations
        guard secrets.removeAndVerify(account: account) else { return false }
        for index in aiConfigurations.indices where
            KeychainStore.aiProviderKeyAccount(format: aiConfigurations[index].format, endpoint: aiConfigurations[index].endpoint) == account {
            aiConfigurations[index].hasAPIKey = false
            aiConfigurations[index].isConfigured = aiConfigurations[index].isConfigured
                && computeProviderConfigured(aiConfigurations[index])
        }
        saveToDisk()
        if let key {
            showToast("Removed key", undo: { [weak self] in self?.restoreAIProviderAPIKey(key, account: account, before: before) })
        }
        return true
    }

    /// The key works again for every configuration that had it. A key that was saved in the meantime stays.
    private func restoreAIProviderAPIKey(_ key: String, account: String, before: [AIProviderConfig]) {
        guard !secrets.hasSecret(account: account), (try? secrets.saveSecret(key, account: account)) != nil else { return }
        for index in aiConfigurations.indices {
            guard KeychainStore.aiProviderKeyAccount(
                format: aiConfigurations[index].format, endpoint: aiConfigurations[index].endpoint
            ) == account else { continue }
            aiConfigurations[index].hasAPIKey = true
            if before.first(where: { $0.id == aiConfigurations[index].id })?.isConfigured == true {
                aiConfigurations[index].isConfigured = computeProviderConfigured(aiConfigurations[index])
            }
        }
        saveToDisk()
    }

    func workflows(in workspaceId: String, includeHidden: Bool = false) -> [WorkflowDocument] {
        let list = workflows.filter { $0.workspaceId == workspaceId && (includeHidden || !$0.isHidden) }
        let favorites = list.filter(\.isFavorite).sorted { $0.pinOrder < $1.pinOrder }
        let rest = list.filter { !$0.isFavorite }.sorted { $0.savedAt > $1.savedAt }
        return favorites + rest
    }

    func hiddenWorkflowCount(in workspaceId: String) -> Int {
        workflows.filter { $0.workspaceId == workspaceId && $0.isHidden }.count
    }

    /// Server workflow filenames hidden/deleted that no longer have a hidden local `WorkflowDocument` in this workspace.
    /// Prevents showing a hidden server workflow twice (once as a hidden workflow row and once under "Hidden server files").
    func hiddenServerOnlyFilenames(in workspaceId: String) -> [String] {
        let existingHiddenServerNames = Set(
            workflows
                .filter { $0.workspaceId == workspaceId && $0.isHidden }
                .compactMap { $0.serverSync?.filename }
        )
        return (hiddenServerWorkflows[workspaceId] ?? []).filter { !existingHiddenServerNames.contains($0) }
    }

    func workflow(by id: String) -> WorkflowDocument? {
        workflows.first(where: { $0.id == id })
    }

    /// Membership changes with the structural job list. Live progress continues
    /// to be resolved at display time by the queue, toolbar and workflow badges.
    func activeJobs(in workspaceId: String) -> [GenerationJob] {
        if openJobsByWorkspace == nil {
            openJobsByWorkspace = Dictionary(grouping: jobs.lazy.filter { $0.phase.isOpen }, by: \.workspaceId)
        }
        return openJobsByWorkspace?[workspaceId] ?? []
    }

    func latestCoverURL(for workflow: WorkflowDocument) -> URL? {
        if workflow.noCover {
            return nil
        }
        if let customFile = workflow.coverImageFilename, !customFile.isEmpty {
            return persistence.mediaURL(for: customFile)
        }
        if workflowCovers == nil { workflowCovers = WorkflowCoverIndex(galleryWorks) }
        guard let filename = workflowCovers?.filename(for: workflow) else { return nil }
        return persistence.mediaURL(for: filename)
    }

    /// A short notice above the dock. With `undo` it waits long enough to take the change back. `settled`
    /// runs once that is no longer possible.
    func showToast(
        _ message: String, undo: (@MainActor () -> Void)? = nil, settled: (@MainActor () -> Void)? = nil
    ) {
        dismissToast()
        toast = PortalToast(message: message, undo: undo, settled: settled)
        toastTask = Task {
            try? await Task.sleep(for: .seconds(undo == nil ? 2.2 : 4.2))
            if !Task.isCancelled { dismissToast() }
        }
    }

    func dismissToast() {
        toastTask?.cancel()
        toastTask = nil
        let settled = toast?.settled
        toast = nil
        settled?()
    }

    func undoToast() {
        toastTask?.cancel()
        toastTask = nil
        let undo = toast?.undo
        toast = nil
        undo?()
    }

    // MARK: - Workspaces & Connections

    func workspace(atAddress input: String, excluding workspaceId: String? = nil) -> Workspace? {
        guard let parsed = ServerConnection.parseHostInputWithSchemeInfo(input) else { return nil }
        let key = PortalServerMerge.endpointKey(host: parsed.host, useSSL: parsed.useSSL)
        return workspaces.first { workspace in
            guard workspace.id != workspaceId, let connection = connection(for: workspace) else { return false }
            return PortalServerMerge.endpointKey(connection) == key
                || (!parsed.explicitScheme && !connection.schemeExplicit && connection.host == parsed.host)
        }
    }

    private func checkedServer(
        _ connection: ServerConnection, token: String?, allowOffline: Bool, offlineReason: ComfyAPIError? = nil
    ) async throws -> ServerConnection {
        try Task.checkCancellation()
        let failure: ComfyAPIError
        if let offlineReason {
            // The user chose Save Offline after this draft failed. Don't run the timeout sequence again.
            failure = offlineReason
        } else {
            do {
                // Somebody waits for this answer and can try again: one round is enough.
                let (checked, stats) = try await checkSystemStatsWithTolerance(
                    connection: connection, token: token, retryBackoffNanoseconds: []
                )
                var result = checked
                result.latencyMs = stats.latencyMs
                return result
            } catch {
                if ComfyAPIError.isCancellationError(error) || Task.isCancelled { throw CancellationError() }
                let reason = ComfyAPIError.classifyNetworkError(error, host: connection.host)
                guard allowOffline else { throw reason }
                failure = reason
            }
        }
        var offline = connection
        offline.online = false
        offline.lastFailureReason = failure.failureReason
        offline.lastFailureMessage = failure.errorDescription
        return offline
    }

    /// Most addresses are numbers and suggest the same name. The next one gets a number, so that two servers
    /// can be told apart.
    func suggestedServerName(for host: String, excluding workspaceId: String? = nil) -> String {
        let base = ServerConnection.suggestName(from: host)
        let taken = Set(workspaces.filter { $0.id != workspaceId }.map { $0.name.lowercased() })
        guard taken.contains(base.lowercased()) else { return base }
        var number = 2
        while taken.contains("\(base) \(number)".lowercased()) { number += 1 }
        return "\(base) \(number)"
    }

    /// The form that asked for the server stays open: it says how it went, then calls `leaveServerForm`.
    /// `beforeAdding` runs once the server has answered. The app builds its pages when it gets its first server.
    @discardableResult
    func createWorkspace(
        name: String,
        hostInput: String,
        token: String?,
        saveOfflineIfUnreachable: Bool = false,
        offlineReason: ComfyAPIError? = nil,
        beforeAdding: () async -> Void = {}
    ) async throws -> Workspace {
        guard let parsed = ServerConnection.parseHostInputWithSchemeInfo(hostInput) else {
            throw ComfyAPIError.invalidAddress
        }
        // One server, one entry: adding an address that is already here switches to it instead.
        try Task.checkCancellation()
        if let existing = workspace(atAddress: hostInput) {
            switchWorkspace(to: existing.id, keepsRoute: true)
            showToast("\(existing.name) is already added")
            return existing
        }
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedName = cleanName.isEmpty ? suggestedServerName(for: parsed.host) : cleanName
        let cleanToken = token?.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasValidToken = !(cleanToken?.isEmpty ?? true)

        let connId = UUID().uuidString
        var conn = ServerConnection(
            id: connId,
            name: resolvedName,
            host: parsed.host,
            useSSL: parsed.useSSL,
            schemeExplicit: parsed.explicitScheme,
            online: false,
            gpuName: nil,
            vramText: nil,
            comfyVersion: nil,
            hasToken: false,
            revision: 1
        )

        conn = try await checkedServer(
            conn, token: hasValidToken ? cleanToken : nil,
            allowOffline: saveOfflineIfUnreachable, offlineReason: offlineReason
        )
        try Task.checkCancellation()
        // Automatic scheme negotiation or a concurrent addition may have resolved to an existing server.
        if let existing = workspace(atAddress: PortalServerMerge.endpointKey(conn)) {
            switchWorkspace(to: existing.id, keepsRoute: true)
            showToast("\(existing.name) is already added")
            return existing
        }
        // Propagate Keychain write failures instead of falsely reporting token saved.
        if let tok = cleanToken, !tok.isEmpty {
            try secrets.saveSecret(tok, account: KeychainStore.serverTokenAccount(connectionId: connId))
            conn.hasToken = true
        }
        await beforeAdding()

        let ws = Workspace(
            id: UUID().uuidString,
            name: resolvedName,
            connectionId: connId,
            section: .workflows,
            recentWorkflowId: nil,
            activeConversationId: nil,
            createdAt: Date()
        )
        connections.append(conn)
        workspaces.append(ws)
        switchWorkspace(to: ws.id, keepsRoute: true)

        if conn.online {
            let liveConn = conn
            let wsId = ws.id
            Task {
                await loadObjectInfo(for: liveConn)
                await syncServerWorkflows(for: wsId)
            }
        }
        return ws
    }

    enum ServerEditError: LocalizedError {
        case changed

        case duplicate(String)

        var errorDescription: String? {
            switch self {
            case .changed: "This server changed. Reopen it before saving."
            case .duplicate(let name): "This address already belongs to “\(name)”."
            }
        }
    }

    func updateWorkspace(
        workspaceId: String,
        name: String,
        hostInput: String,
        newToken: String?,
        clearToken: Bool = false,
        saveOfflineIfUnreachable: Bool = false,
        offlineReason: ComfyAPIError? = nil
    ) async throws {
        guard let initialWs = workspaces.first(where: { $0.id == workspaceId }),
              let initialConn = connections.first(where: { $0.id == initialWs.connectionId }),
              let parsed = ServerConnection.parseHostInputWithSchemeInfo(hostInput) else {
            throw ComfyAPIError.invalidAddress
        }

        var conn = initialConn
        let hostChanged = !conn.matchesAddress(hostInput)
        if hostChanged, let existing = workspace(atAddress: hostInput, excluding: workspaceId) {
            throw ServerEditError.duplicate(existing.name)
        }
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedName = cleanName.isEmpty ? suggestedServerName(for: parsed.host, excluding: workspaceId) : cleanName
        let cleanNewToken = newToken?.trimmingCharacters(in: .whitespacesAndNewlines)

        // A name belongs to this device. The server is not asked for it and may be off.
        if !hostChanged, !clearToken, cleanNewToken?.isEmpty ?? true {
            rename(workspaceId, to: resolvedName)
            return
        }
        conn.name = resolvedName
        conn.host = parsed.host
        if hostChanged { conn.useSSL = parsed.useSSL }
        conn.schemeExplicit = parsed.explicitScheme
        if hostChanged { conn.revision += 1 }

        let effectiveToken: String?
        if clearToken {
            effectiveToken = nil
        } else if let tok = cleanNewToken, !tok.isEmpty {
            effectiveToken = tok
        } else if hostChanged {
            // Never reuse an old host's token on a new address.
            effectiveToken = nil
        } else {
            effectiveToken = secrets.readSecret(account: KeychainStore.serverTokenAccount(connectionId: conn.id))
        }

        conn = try await checkedServer(
            conn, token: effectiveToken, allowOffline: saveOfflineIfUnreachable, offlineReason: offlineReason
        )

        // The editor can close while the network check is in flight. Validate
        // the destination *before* changing either its token or its record.
        try Task.checkCancellation()
        guard let wsIdx = workspaces.firstIndex(where: { $0.id == workspaceId && $0.connectionId == conn.id }),
              let cIdx = connections.firstIndex(where: { $0.id == conn.id && $0.revision == initialConn.revision }) else {
            throw ServerEditError.changed
        }
        if hostChanged, let existing = workspace(atAddress: PortalServerMerge.endpointKey(conn), excluding: workspaceId) {
            throw ServerEditError.duplicate(existing.name)
        }
        let account = KeychainStore.serverTokenAccount(connectionId: conn.id)
        if clearToken || (hostChanged && (cleanNewToken?.isEmpty ?? true)) {
            if (initialConn.hasToken || secrets.hasSecret(account: account)) && !secrets.removeAndVerify(account: account) {
                throw KeychainError.removalFailed
            }
            conn.hasToken = false
        } else if let tok = cleanNewToken, !tok.isEmpty {
            try secrets.saveSecret(tok, account: account)
            conn.hasToken = true
        }

        connections[cIdx] = conn
        if hostChanged {
            forgetServerData(of: conn.id)
            forgetQueue(of: workspaceId)
        }
        workspaces[wsIdx].name = resolvedName
        saveToDisk()

        if conn.online {
            let liveConn = conn
            Task {
                await loadObjectInfo(for: liveConn)
                await syncServerWorkflows(for: workspaceId)
            }
        }
    }

    private func rename(_ workspaceId: String, to name: String) {
        guard let place = workspaces.firstIndex(where: { $0.id == workspaceId }) else { return }
        workspaces[place].name = name
        if let index = connections.firstIndex(where: { $0.id == workspaces[place].connectionId }) { connections[index].name = name }
        saveToDisk()
    }

    /// What the queue of a server looked like when it was asked last.
    func forgetQueue(of workspaceId: String) {
        foreignQueueByWorkspace[workspaceId] = nil
        queueLoadStates[workspaceId] = nil
        queuePositions[workspaceId] = nil
        queueRefreshIDs[workspaceId] = nil
    }

    /// Nodes, models and readings of a server that is gone or has another address.
    func forgetServerData(of connectionId: String) {
        modelCountsByConnection[connectionId] = nil
        serverModelsByConnection[connectionId] = nil
        objectInfoByConnection[connectionId] = nil
        objectInfoLoadedAtByConnection[connectionId] = nil
        schemaLoads.removeValue(forKey: connectionId)?.task.cancel()
        nodeClassSchemasByConnection[connectionId] = nil
        liveQueueRemainingByConnection[connectionId] = nil
        connectionLive.latencyMsByConnection[connectionId] = nil
        serverUsage.byConnection[connectionId] = nil
        checkingConnectionIDs.remove(connectionId)
    }

    func switchWorkspace(
        to workspaceId: String,
        section: WorkspaceSection? = nil,
        preserveRoute: Bool = false,
        keepsRoute: Bool = false
    ) {
        guard let idx = workspaces.firstIndex(where: { $0.id == workspaceId }) else { return }
        if activeWorkspaceId != workspaceId {
            // Sidebar selection, Settings and Add Server must not leave a
            // different server's Run onscreen. Queue and Gallery route explicitly.
            if !preserveRoute, let activeRunSession, activeRunSession.workspaceId != workspaceId {
                closeRunSession()
            }
            cancelHealthObservers(except: workspaceId)
        }
        activeWorkspaceId = workspaceId
        if let section {
            workspaces[idx].section = section
        }
        if !preserveRoute && !keepsRoute {
            activeRoute = .home
        }
        saveToDisk()
    }

    /// Closes what the form of a new server stood on: Settings or the Connection Guide.
    func leaveServerForm() {
        showGuideSheet = false
        activeRoute = .home
    }

    func setWorkspaceSection(_ section: WorkspaceSection) {
        guard let id = activeWorkspaceId,
              let idx = workspaces.firstIndex(where: { $0.id == id }),
              workspaces[idx].section != section else { return }
        isTurningPage = true
        workspaces[idx].section = section
        isTurningPage = false
        saveToDisk()
    }

    func refreshConnection(for workspaceId: String) async {
        await runProtectedRefresh(for: workspaceId, triggerServerSync: true)
    }

    func loadObjectInfo(for connection: ServerConnection, forceRefresh: Bool = false) async {
        if !forceRefresh,
           let cached = objectInfoLoadedAtByConnection[connection.id],
           cached.revision == connection.revision,
           objectInfoByConnection[connection.id] != nil,
           Date().timeIntervalSince(cached.fetchedAt) < objectInfoCacheTTL {
            return
        }
        // A foreground refresh, opening a workflow and connecting can all
        // request the same large schema before the first response populates the cache.
        let id = connection.id
        guard !Task.isCancelled, connections.contains(where: {
            $0.id == id && $0.revision == connection.revision && $0.host == connection.host
        }) else { return }
        if let pending = schemaLoads[id], pending.revision == connection.revision {
            await pending.task.value
            return
        }
        let tok = token(for: connection)
        let task = Task { [weak self] in
            guard let self else { return }
            defer {
                if self.schemaLoads[id]?.revision == connection.revision { self.schemaLoads[id] = nil }
            }
            guard !Task.isCancelled,
                  let classes = try? await comfyClient.fetchObjectInfoClasses(connection: connection, token: tok),
                  !Task.isCancelled,
                  connections.contains(where: { $0.id == connection.id && $0.revision == connection.revision }) else {
                return
            }
            nodeClassSchemasByConnection[connection.id] = classes
            var inputsMap: [String: [String: NodeInputSchema]] = [:]
            for (ct, cls) in classes {
                let nonLink = cls.inputs.filter { $0.value.kind != .link }
                if !nonLink.isEmpty { inputsMap[ct] = nonLink }
            }
            objectInfoByConnection[connection.id] = inputsMap
            markObjectInfoLoaded(connectionId: connection.id, revision: connection.revision)
            markConnectionReachable(connection.id, revision: connection.revision)
        }
        schemaLoads[id] = (connection.revision, task)
        await task.value
    }


    // MARK: - Global Settings & Keychain Secrets (Strictly Isolated by Format + Endpoint)

    func setAppearance(_ mode: AppAppearance) {
        appearance = mode
        saveToDisk()
    }

    func computeProviderConfigured(_ config: AIProviderConfig) -> Bool {
        config.format.canonicalBaseURL(config.endpoint) != nil
            && !config.model.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && (!config.format.requiresAPIKey(at: config.endpoint) || config.hasAPIKey)
    }

    func saveAIProvider(_ config: AIProviderConfig, apiKey: String?) throws {
        guard let canonicalEndpoint = config.format.canonicalBaseURL(config.endpoint)?.absoluteString else {
            throw AgentServiceError.invalidEndpoint
        }
        guard let account = KeychainStore.aiProviderKeyAccount(format: config.format, endpoint: canonicalEndpoint) else {
            throw AgentServiceError.invalidEndpoint
        }

        var updated = config
        updated.endpoint = canonicalEndpoint
        updated.model = config.model.trimmingCharacters(in: .whitespacesAndNewlines)

        if let rawKey = apiKey?.trimmingCharacters(in: .whitespacesAndNewlines), !rawKey.isEmpty {
            // Propagate Keychain failure: never mark hasAPIKey = true if save throws!
            try secrets.saveSecret(rawKey, account: account)
            updated.hasAPIKey = true
        } else {
            updated.hasAPIKey = secrets.hasSecret(account: account)
        }

        updated.isConfigured = computeProviderConfigured(updated)
        if updated.hasAPIKey {
            for index in aiConfigurations.indices where
                KeychainStore.aiProviderKeyAccount(format: aiConfigurations[index].format, endpoint: aiConfigurations[index].endpoint) == account {
                aiConfigurations[index].hasAPIKey = true
            }
        }
        aiProvider = updated
        forgetUnusedAgentConsents()
        saveToDisk()
    }

    /// Keeps a key without touching the configuration in use.
    func saveAIProviderAPIKey(_ key: String, forFormat format: AIAPIFormat, endpoint: String) throws {
        guard let account = KeychainStore.aiProviderKeyAccount(format: format, endpoint: endpoint) else {
            throw AgentServiceError.invalidEndpoint
        }
        try secrets.saveSecret(key, account: account)
        for index in aiConfigurations.indices where
            KeychainStore.aiProviderKeyAccount(format: aiConfigurations[index].format, endpoint: aiConfigurations[index].endpoint) == account {
            aiConfigurations[index].hasAPIKey = true
        }
        saveToDisk()
    }

    func selectAIConfiguration(_ id: String) {
        guard aiConfigurations.contains(where: { $0.id == id }) else { return }
        activeAIConfigurationID = id
        saveToDisk()
    }

    /// Takes a saved configuration off the list. Its key is shown nowhere else, so it leaves Keychain as well unless
    /// another configuration uses it. False when Keychain did not let it go.
    func removeAIConfiguration(_ id: String) -> Bool {
        func keyAccount(_ of: AIProviderConfig) -> String? { KeychainStore.aiProviderKeyAccount(format: of.format, endpoint: of.endpoint) }
        guard let index = aiConfigurations.firstIndex(where: { $0.id == id }) else { return false }
        let removed = aiConfigurations[index], wasActive = activeAIConfigurationID == id
        let account = keyAccount(removed), isShared = aiConfigurations.contains { $0.id != id && keyAccount($0) == account }
        let key = isShared ? nil : account.flatMap { secrets.readSecret(account: $0) }
        if let account, key != nil, !secrets.removeAndVerify(account: account) { return false }
        let consents = agentConsents
        aiConfigurations.remove(at: index)
        if wasActive { activeAIConfigurationID = nil }
        forgetUnusedAgentConsents()
        let forgotten = consents.subtracting(agentConsents)
        saveToDisk()
        showToast("Removed \(removed.title)", undo: { [weak self] in
            guard let self, !aiConfigurations.contains(where: { $0.id == id }) else { return }
            if let account, let key, !secrets.hasSecret(account: account) { try? secrets.saveSecret(key, account: account) }
            var back = removed
            back.hasAPIKey = account.map(secrets.hasSecret) ?? false
            back.isConfigured = removed.isConfigured && computeProviderConfigured(back)
            aiConfigurations.insert(back, at: min(index, aiConfigurations.count))
            if wasActive, activeAIConfigurationID == nil { activeAIConfigurationID = id }
            agentConsents.formUnion(forgotten)
            saveToDisk()
        })
        return true
    }

    func disconnectAIProvider() {
        guard let id = activeAIConfigurationID, aiProvider.isConfigured else { return }
        aiProvider.isConfigured = false
        saveToDisk()
        showToast("Disconnected", undo: { [weak self] in
            guard let self, let index = aiConfigurations.firstIndex(where: { $0.id == id }) else { return }
            aiConfigurations[index].isConfigured = computeProviderConfigured(aiConfigurations[index])
            saveToDisk()
        })
    }

    // MARK: - Environment Variables

    var environmentVariables: PortalEnvironmentVariables { PortalEnvironmentVariables(secrets: secrets) }

    func saveEnvironmentVariable(name: String, value: String?, replacing original: String?) throws {
        try environmentVariables.save(name: name, value: value, replacing: original)
        showToast("\(name) saved")
    }

    @discardableResult
    func deleteEnvironmentVariable(_ name: String) -> Bool {
        let value = environmentVariables.value(name)
        guard environmentVariables.remove(name) else { return false }
        showToast("Deleted \(name)", undo: value.map { value in
            { [weak self] in try? self?.environmentVariables.save(name: name, value: value) }
        })
        return true
    }

    // MARK: - Incoming Shared Files / URLs (Strict Local-Only + Explicit Workspace Confirmation)

    func handleIncomingFileURL(_ url: URL) {
        if url.scheme?.lowercased() == ShareHandoffStore.urlScheme {
            // The scheme is the one of the Expo app: links from that time have no page here and only open the app.
            guard url.host?.lowercased() == "share" else { return }
            do {
                if let handoff = try ShareHandoffStore.consumePayload(from: url) {
                    stageIncomingPayload(data: handoff.data, filename: handoff.filename, ext: handoff.ext)
                }
            } catch {
                showToast(error.localizedDescription)
            }
            return
        }
        // Strictly reject non-local URLs (NEVER call Data(contentsOf:) on remote http(s):// or untrusted schemes!)
        guard url.isFileURL else {
            showToast("Only local files can be imported into Comfy Portal")
            return
        }
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url), !data.isEmpty else {
            showToast("Couldn't read shared file")
            return
        }
        stageIncomingPayload(data: data, filename: url.lastPathComponent, ext: url.pathExtension.lowercased())
    }

    func stageIncomingPayload(data: Data, filename: String, ext: String) {
        routeIncomingSharedPayload(data: data, filename: filename, ext: ext)
    }

    func cancelPendingShareImport() {
        pendingSharedImport = nil
    }
}
