import SwiftUI

// MARK: - Starting and stopping a run
// The dock, its plus and the page share this. The store owns the jobs; this only remembers what a finger did
// here in the last moments.

@MainActor
@Observable
final class RunGeneration {
    /// What the capsule says and does.
    enum Face: Equatable {
        case ready(title: String, isEnabled: Bool)
        /// The server does not answer. A tap asks it again.
        case offline(isAsking: Bool)
        /// `detail` counts steps or places in the queue.
        case live(title: String, detail: String?, canStop: Bool, isWaiting: Bool)

        var isLive: Bool { if case .live = self { true } else { false } }
        /// Of a run: the node at work, or what happens before and after the nodes.
        var title: String? { if case .live(let title, _, _, _) = self { title } else { nil } }
    }

    /// The run last started here. Its failure notice and its results belong to this page.
    private(set) var submittedID: String?
    private(set) var stoppingID: String?
    /// A second tap on Generate must not stop the run it just started.
    private(set) var armedID: String?
    private(set) var isReconnecting = false
    private(set) var failures = 0
    private(set) var finishes = 0
    /// Which input kept a run from starting, and how often it was asked for.
    private(set) var missing: (node: String, count: Int) = ("", 0)

    // MARK: Reading

    static func isAvailable(_ session: RunSessionDraft, in store: AppStore) -> Bool {
        let workspace = store.workspaces.first { $0.id == session.workspaceId }
        return store.connection(for: workspace)?.online == true && !session.document.nodes.isEmpty
            && store.isSnapshotSessionSourceValid(session)
    }

    func face(for session: RunSessionDraft, active: GenerationJob?, position: Int?, isBusy: Bool, in store: AppStore) -> Face {
        guard let job = active else {
            let workspace = store.workspaces.first { $0.id == session.workspaceId }
            let isOnline = store.connection(for: workspace)?.online == true
            guard isOnline else { return .offline(isAsking: isReconnecting) }
            let isAvailable = Self.isAvailable(session, in: store)
            let title = !isAvailable ? "Unavailable"
                : HaloRunWorkbenchLogic.generateButtonTitle(isSubmitting: false, isWorkflowBusy: isBusy)
            return .ready(title: title, isEnabled: isAvailable)
        }
        if stoppingID == job.id {
            return .live(title: job.phase == .waiting ? "Cancelling" : "Stopping", detail: nil, canStop: false, isWaiting: false)
        }
        let run = RunProgress(job, position: position)
        return .live(title: run.title, detail: run.detail, canStop: run.canStop, isWaiting: job.phase == .waiting)
    }

    // MARK: Acting

    /// Starts a run, or adds one behind the run in progress.
    func submit(_ session: RunSessionDraft, in store: AppStore) -> (job: GenerationJob, isBehind: Bool)? {
        guard Self.isAvailable(session, in: store) else { return nil }
        let queue = store.workspaceQueueSnapshot(workspaceId: session.workspaceId)
        let isBehind = queue.activeJob(forWorkflowId: session.sourceWorkflowId) != nil
        PortalHaptics.impact()
        guard let job = store.submitGeneration(session: session) else { return nil }
        if !isBehind { submittedID = job.id }
        return (job, isBehind)
    }

    /// Asks the server again, and says why when it still does not answer.
    func reconnect(_ session: RunSessionDraft, in store: AppStore) {
        guard !isReconnecting else { return }
        isReconnecting = true
        PortalHaptics.selection()
        Task {
            defer { isReconnecting = false }
            @MainActor func connection() -> ServerConnection? {
                store.connection(for: store.workspaces.first { $0.id == session.workspaceId })
            }
            // A check already on its way answers for this one.
            while let id = connection()?.id, store.isCheckingConnection(id) { try? await Task.sleep(for: .milliseconds(200)) }
            if connection()?.online == false { await store.refreshConnection(for: session.workspaceId) }
            guard let server = connection() else { return }
            if server.online { PortalHaptics.success() } else {
                store.showToast(server.lastFailureMessage ?? "The server didn’t answer.")
            }
        }
    }

    func stop(_ job: GenerationJob, in store: AppStore) {
        guard stoppingID == nil, armedID == job.id else { return }
        stoppingID = job.id
        PortalHaptics.warning()
        Task {
            defer { stoppingID = nil }
            if job.phase == .waiting {
                _ = await store.cancelQueuedJob(job.id)
            } else {
                _ = await store.stopRunningJob(job.id)
            }
        }
    }

    func track(_ id: String) { submittedID = id }

    func arm(_ id: String?) { armedID = id }

    func ended(_ phase: JobPhase?) {
        if phase == .failed { failures += 1 } else if phase == .done { finishes += 1 }
    }

    func ask(for node: String) { missing = (node, missing.count + 1) }
}
