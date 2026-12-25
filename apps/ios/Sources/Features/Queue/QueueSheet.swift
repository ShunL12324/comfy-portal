import SwiftUI

/// What a server is making, what waits for it, and what it has made.
struct QueueSheet: View {
    @EnvironmentObject private var store: AppStore
    let isPresented: Bool
    let workspaceId: String
    /// Opens the workflow of a run. A finished picture opens where it is.
    let onOpenJob: (GenerationJob) -> Void
    let onClose: () -> Void

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .sheet(isPresented: Binding(get: { isPresented }, set: { if !$0 && isPresented { onClose() } })) {
                NavigationStack {
                    QueueList(workspaceId: workspaceId, store: store, onOpenJob: onOpenJob)
                        .portalPage("Queue")
                        .navigationSubtitle(server)
                        .toolbar { PortalSheetClose(action: onClose) }
                }
                .workViewerCover()
                .portalSheet(.half)
                .onAppear { store.generationLive.acknowledgeQueue(workspaceId) }
                .onDisappear { store.generationLive.acknowledgeQueue(workspaceId) }
            }
    }

    /// Named only when it is not the server all other pages show.
    private var server: String {
        workspaceId == store.activeWorkspaceId ? "" : store.workspaces.first { $0.id == workspaceId }?.name ?? ""
    }
}

private struct QueueList: View {
    let workspaceId: String
    @ObservedObject var store: AppStore
    let onOpenJob: (GenerationJob) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let active = store.activeJobs(in: workspaceId)
        let history = QueueRunHistory(workspaceID: workspaceId, jobs: store.jobs, works: store.galleryWorks)
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if !active.isEmpty {
                    QueueActivity(workspaceId: workspaceId, live: store.generationLive, store: store, onOpenJob: onOpenJob)
                }
                ForEach(Array(history.days.enumerated()), id: \.element.id) { index, day in
                    Group {
                        PortalListHeader(title: GalleryDateFormatting.groupTitle(for: day.id), isFirst: index == 0 && active.isEmpty)
                        ForEach(Array(day.rows.enumerated()), id: \.element.id) { place, row in
                            QueueFinishedRow(row: row, hasLine: place > 0) { onOpenJob(row.job) }
                        }
                    }
                    .transition(.queueRow(after: 0.25))
                }
            }
            .padding(.bottom, PortalSpacing.xl)
            .animation(PortalMotion.unfold.animation(reduceMotion), value: active.map(\.id))
        }
        .overlay {
            if active.isEmpty && history.days.isEmpty {
                PortalEmptyState(icon: .queue, title: "Queue is empty", message: "Runs you start appear here.")
            }
        }
    }
}

private extension AnyTransition {
    /// The others close up or make room at once. A row that leaves is gone before they reach it. A new one stands in
    /// its place from the start, so it shows when that place is free.
    static func queueRow(after delay: Double = 0.08) -> AnyTransition {
        .asymmetric(
            insertion: .opacity.animation(PortalMotion.crossfade.delay(delay)), removal: .opacity.animation(.easeOut(duration: 0.08))
        )
    }
}

/// A run that goes on to the next part of the list is another row there. With one name in two parts, a lazy list
/// takes the old row along and leaves it as it was.
private extension GenerationJob {
    var runningRow: String { "running \(id)" }
    var waitingRow: String { "waiting \(id)" }
}

/// Only this part follows the steps of a run. One more step never sorts the whole history again.
private struct QueueActivity: View {
    let workspaceId: String
    @ObservedObject var live: GenerationLiveState
    @ObservedObject var store: AppStore
    let onOpenJob: (GenerationJob) -> Void

    @State private var stopping: Set<String> = []

    var body: some View {
        let jobs = store.workspaceQueueSnapshot(workspaceId: workspaceId).activeJobs
        // One run can start while the one before it is still saving. Each keeps its place.
        let running = jobs.filter { $0.phase != .waiting }.sorted { $0.createdAt < $1.createdAt }
        let waiting = jobs.filter { $0.phase == .waiting }
        Group {
            if !running.isEmpty {
                PortalListHeader(title: "In Progress", isFirst: true)
                ForEach(running, id: \.runningRow) { job in
                    QueueRunningRow(
                        job: job, cover: cover(of: job), live: live, isStopping: stopping.contains(job.id),
                        open: { onOpenJob(job) }, stop: { stop(job) }
                    )
                }
            }
            if !waiting.isEmpty {
                PortalListHeader(title: "Waiting · \(waiting.count)", isFirst: running.isEmpty)
                ForEach(Array(waiting.enumerated()), id: \.element.waitingRow) { place, job in
                    QueueWaitingRow(
                        job: job, cover: cover(of: job), isCancelling: stopping.contains(job.id), hasLine: place > 0,
                        open: { onOpenJob(job) }, cancel: { stop(job) }
                    )
                    .equatable()
                }
            }
        }
        .transition(.queueRow())
    }

    private func cover(of job: GenerationJob) -> PortalPicture {
        let workflow = store.workflow(by: job.workflowId) ?? job.frozenWorkflow
        return PortalPicture(url: store.latestCoverURL(for: workflow), of: workflow)
    }

    /// The row leaves when the server has answered.
    private func stop(_ job: GenerationJob) {
        guard stopping.insert(job.id).inserted else { return }
        PortalHaptics.warning()
        Task {
            defer { stopping.remove(job.id) }
            if job.phase == .waiting {
                _ = await store.cancelQueuedJob(job.id)
            } else {
                _ = await store.stopRunningJob(job.id)
            }
        }
    }
}
