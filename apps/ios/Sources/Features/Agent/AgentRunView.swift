import SwiftUI

// MARK: - A run the agent started
// It resolves right in the conversation: noise while the server works, the picture when it is done.

struct AgentRunView: View {
    @EnvironmentObject private var store: AppStore
    let proposal: AgentRunProposal
    let workspace: Workspace
    /// The page can be seen, so a clip may play.
    let isActive: Bool

    private var job: GenerationJob? {
        proposal.jobId.flatMap { id in
            store.jobs.first { $0.id == id && $0.workspaceId == workspace.id && $0.workflowId == proposal.workflowId }
        }
    }

    var body: some View {
        Group {
            if proposal.resolution != .applied {
                AgentStep(title: "Not started", glyph: .close)
            } else if let job {
                AgentRunResult(job: job, live: store.generationLive, isActive: isActive)
            } else {
                AgentStep(title: "\(proposal.workflowTitle) is no longer in the history", glyph: .history)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("agent.run")
    }
}

private struct AgentRunResult: View {
    @EnvironmentObject private var store: AppStore
    @Environment(WorkViewerSession.self) private var viewer
    @Environment(\.colorScheme) private var scheme
    let job: GenerationJob
    @ObservedObject var live: GenerationLiveState
    let isActive: Bool
    @State private var places = TilePlaces(radius: PortalRadius.large)
    @State private var palette = PortalPalette.neutral
    @State private var isStopping = false

    var body: some View {
        let now = live.resolved(job), works = works
        VStack(alignment: .leading, spacing: PortalSpacing.sm) {
            if !works.isEmpty || RunStageItem.shows(now) {
                pictures(now, works)
            }
            if job.phase.isOpen {
                progress(now).transition(.opacity)
            } else {
                ending(hasPictures: !works.isEmpty)
            }
        }
        .animation(PortalMotion.unfold.animation, value: job.phase.isOpen)
        .task(id: job.workflowId) {
            guard job.phase.isOpen, let url = cover.source(dark: scheme == .dark), let read = await PortalPalette.of(url) else { return }
            palette = read
        }
    }

    private var works: [GalleryWork] {
        let byID = Dictionary(store.galleryWorks.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return job.savedWorkIds.compactMap { byID[$0] }.filter { $0.runGroupID.matches(job) }
    }

    private var cover: PortalPicture {
        let workflow = store.workflow(by: job.workflowId) ?? job.frozenWorkflow
        return PortalPicture(url: store.latestCoverURL(for: workflow), of: workflow)
    }

    // MARK: Pictures

    private func pictures(_ now: GenerationJob, _ works: [GalleryWork]) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: PortalSpacing.xs) {
                // The first one keeps its place from the noise to the result.
                front(now, works.first)
                ForEach(works.dropFirst()) { work in
                    button(work, size: size(aspect(work))) { thumbnail(work) }
                }
            }
        }
        .scrollIndicators(.hidden)
        .scrollClipDisabled()
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
    }

    @ViewBuilder
    private func front(_ now: GenerationJob, _ work: GalleryWork?) -> some View {
        let summary = job.frozenWorkflow.snapshotSummary
        let planned = PortalMediaAspect.of(width: summary.width, height: summary.height)
        let size = size(work.map(aspect) ?? planned ?? 0.8)
        if let work, work.kind == .audio {
            button(work, size: size) { thumbnail(work) }
        } else {
            let item = RunStageItem(id: job.id, content: work.map { .result($0) } ?? .running(job.id), aspect: size.width / size.height)
            button(work, size: size) {
                RunStagePicture(item: item, cover: cover, job: now, palette: palette, isLive: isActive && work.map { !isAway($0) } == true)
            }
        }
    }

    private func thumbnail(_ work: GalleryWork) -> some View {
        GalleryMediaThumbnail(work: work, url: store.persistence.mediaURL(for: work.localFilename), showDuration: true)
    }

    private func button(_ work: GalleryWork?, size: CGSize, @ViewBuilder picture: () -> some View) -> some View {
        let shape = RoundedRectangle(cornerRadius: places.radius, style: .continuous)
        return Button {
            if let work { viewer.open(work, from: places) }
        } label: {
            picture()
                .frame(width: size.width, height: size.height)
                .clipShape(shape)
                .overlay { shape.strokeBorder(PortalTheme.line, lineWidth: 0.5) }
                .contentShape(shape)
        }
        .buttonStyle(PortalPressStyle())
        .allowsHitTesting(work != nil)
        .portalAway(work.map(isAway) == true)
        .background { if let work { TileMark(work.id, in: places) } }
        .accessibilityLabel(work == nil ? "Generating" : "Result of \(job.workflowTitle)")
        .accessibilityIdentifier("agent.run.picture")
    }

    private func isAway(_ work: GalleryWork) -> Bool { viewer.isAway(work.id, in: places) }

    private func aspect(_ work: GalleryWork) -> CGFloat {
        work.kind == .audio ? 2.4 : work.outputAspect(at: store.persistence.mediaURL(for: work.localFilename)) ?? 0.8
    }

    private func size(_ aspect: CGFloat) -> CGSize {
        let aspect = PortalCurve.clamp(aspect, 0.5, 2.4), width: CGFloat = aspect > 1.1 ? 236 : 152
        return CGSize(width: width, height: (width / aspect).rounded())
    }

    // MARK: Words

    private func progress(_ now: GenerationJob) -> some View {
        let position = now.promptId.flatMap { store.queuePositions[now.workspaceId]?[$0] }
        let run = RunProgress(now, position: position)
        return HStack(spacing: PortalSpacing.xs) {
            VStack(alignment: .leading, spacing: PortalSpacing.xs) {
                HStack(spacing: PortalSpacing.xs) {
                    Text(verbatim: isStopping ? "Stopping" : run.title).lineLimit(1).truncationMode(.middle)
                    if let detail = run.detail, !isStopping {
                        Text(verbatim: detail).monospacedDigit().fixedSize().contentTransition(.numericText())
                    }
                }
                .portalFont(.footnote)
                .foregroundStyle(PortalTheme.ink2)
                .animation(PortalMotion.quick(), value: run.detail)
                if RunStageItem.shows(now) { RunProgressBars(run: run, id: job.id) }
            }
            .frame(width: 236, alignment: .leading)
            if run.canStop {
                PortalIconButton(icon: now.phase == .waiting ? .close : .stop, label: now.phase == .waiting ? "Cancel" : "Stop", action: stop)
                    .disabled(isStopping)
                    .accessibilityIdentifier("run.task.stop")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("run.progress")
    }

    private func stop() {
        guard !isStopping else { return }
        isStopping = true
        PortalHaptics.warning()
        Task {
            defer { isStopping = false }
            if job.phase == .waiting { _ = await store.cancelQueuedJob(job.id) } else { _ = await store.stopRunningJob(job.id) }
        }
    }

    /// A picture needs no words. Anything else does.
    @ViewBuilder
    private func ending(hasPictures: Bool) -> some View {
        if job.phase == .done, job.recovery == nil {
            if !hasPictures { AgentStep(title: job.savedWorkIds.isEmpty ? "Finished without a file" : "Finished. Its files were deleted.") }
        } else if job.phase == .cancelled {
            AgentStep(title: "Stopped", glyph: .close)
        } else {
            VStack(alignment: .leading, spacing: 0) {
                AgentStep(title: PortalJobReadout(job: job).title, glyph: .alert, isProblem: true)
                if let reason {
                    Text(verbatim: reason)
                        .portalFont(.detail)
                        .lineSpacing(3)
                        .foregroundStyle(PortalTheme.ink2)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.leading, PortalIconSize.sm.rawValue + 9)
                        .padding(.bottom, PortalSpacing.xs)
                }
                // What is there already can be fetched again. A new run is a new question.
                if job.recovery == .download || job.recovery == .checkStatus { JobRecoveryButton(job: job) }
            }
        }
    }

    private var reason: String? {
        if job.isServerUnreachable { return "The server may still be generating. Check before you try again." }
        guard let words = job.failureDiagnostic?.suggestion ?? job.errorMessage else { return nil }
        return SecretRedactor.sanitizeErrorMessage(words, fallback: "Open the queue to see this run.")
    }
}
