import SwiftUI

// MARK: - In progress

/// The run at work: its picture as it comes, the node it is at, both levels of progress.
struct QueueRunningRow: View {
    let job: GenerationJob
    let cover: PortalPicture
    @ObservedObject var live: GenerationLiveState
    let isStopping: Bool
    let open: () -> Void
    let stop: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let run = RunProgress(job)
        HStack(spacing: PortalSpacing.md) {
            Button(action: open) {
                HStack(spacing: PortalSpacing.md) {
                    if !typeSize.isAccessibilitySize {
                        PortalThumb(.hero) { RunLiveThumb(job: job, cover: cover, live: live) }.accessibilityHidden(true)
                    }
                    VStack(alignment: .leading, spacing: PortalSpacing.xxs) {
                        Text(verbatim: job.workflowTitle)
                            .portalFont(.headline)
                            .foregroundStyle(PortalTheme.ink)
                            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                            .truncationMode(.middle)
                        words(run)
                        RunProgressBars(run: run, id: job.id).padding(.top, PortalSpacing.xs)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(PortalPressStyle())
            .accessibilityIdentifier("queue.running.open.\(job.id)")
            if run.canStop {
                QueueStopButton(label: job.phase == .saving ? "Stop download" : "Stop", glyph: .stop, isBusy: isStopping, action: stop)
                    .background(PortalTheme.fill, in: Circle())
                    .accessibilityIdentifier("queue.stop.\(job.id)")
            }
        }
        .padding(.horizontal, PortalSpacing.xl)
        .padding(.top, 2)
        .padding(.bottom, 14)
    }

    private func words(_ run: RunProgress) -> some View {
        HStack(spacing: PortalSpacing.xs) {
            Text(verbatim: isStopping ? "Stopping" : run.title)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                .truncationMode(.middle)
            if let detail = run.detail, !isStopping {
                Text(verbatim: detail).monospacedDigit().fixedSize().contentTransition(.numericText())
            }
        }
        .portalFont(.footnote)
        .foregroundStyle(PortalTheme.ink2)
        .animation(PortalMotion.quick(), value: run.detail)
    }
}

/// The same live picture as on the stage, small.
struct RunLiveThumb: View {
    let job: GenerationJob
    let cover: PortalPicture
    @ObservedObject var live: GenerationLiveState
    @State private var palette = PortalPalette.neutral
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        RunLatentPicture(frame: live.previews.images[job.id], job: job, live: live, palette: palette)
            .task(id: cover) {
                if let url = cover.source(dark: scheme == .dark), let read = await PortalPalette.of(url) { palette = read }
            }
    }
}

private struct QueueStopButton: View {
    let label: String
    let glyph: PortalGlyph
    let isBusy: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ZStack {
                if isBusy {
                    ProgressView().transition(.opacity)
                } else {
                    PortalIcon(glyph, size: .md, color: glyph == .stop ? PortalTheme.ink : PortalTheme.ink3)
                        .transition(PortalHandover(scale: 0.5))
                }
            }
            .frame(width: PortalChrome.control, height: PortalChrome.control)
            .contentShape(Rectangle())
            .animation(PortalMotion.tap.animation, value: isBusy)
        }
        .buttonStyle(PortalPressStyle(scale: 0.86))
        .disabled(isBusy)
        .accessibilityLabel(label)
    }
}

// MARK: - Waiting

/// What a submitted run will do cannot change, so its settings are not read again on every step of another one.
struct QueueWaitingRow: View, @MainActor Equatable {
    let job: GenerationJob
    let cover: PortalPicture
    let isCancelling: Bool
    let hasLine: Bool
    let open: () -> Void
    let cancel: () -> Void

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.job.id == rhs.job.id && lhs.cover == rhs.cover && lhs.isCancelling == rhs.isCancelling && lhs.hasLine == rhs.hasLine
    }

    var body: some View {
        HStack(spacing: 0) {
            Button(action: open) {
                PortalListRow(title: job.workflowTitle, detail: settings, hasLine: hasLine) {
                    PortalLocalImage(
                        fileURL: cover.url, maxPixelSize: PortalImageCache.Preset.microThumbnail, coverSeed: cover.seed, coverKind: cover.kind
                    )
                } trailing: {
                    Color.clear.frame(width: PortalSpacing.lg, height: 1)
                }
            }
            .buttonStyle(PortalRowHighlightStyle())
            .accessibilityIdentifier("queue.waiting.open.\(job.id)")
        }
        .overlay(alignment: .trailing) {
            QueueStopButton(label: "Cancel \(job.workflowTitle)", glyph: .close, isBusy: isCancelling, action: cancel)
                .padding(.trailing, PortalSpacing.sm)
                .accessibilityIdentifier("queue.cancel.\(job.id)")
        }
    }

    private var settings: String {
        let summary = job.frozenWorkflow.snapshotSummary
        let cfg = summary.cfg.map { "CFG \($0.formatted(.number.precision(.fractionLength(0...2))))" }
        let parts = [summary.steps.map { "\($0) steps" }, cfg].compactMap { $0 }
        return parts.isEmpty ? "Queued" : parts.joined(separator: " · ")
    }
}

// MARK: - Finished

struct QueueFinishedRow: View {
    @EnvironmentObject private var store: AppStore
    @Environment(WorkViewerSession.self) private var viewer
    let row: QueueRunHistory.Row
    let hasLine: Bool
    let open: () -> Void
    @State private var places = TilePlaces(radius: PortalThumbSize.row.radius)

    /// A run that can be asked for again, on the server it ran on.
    private var recovers: Bool {
        guard row.job.recovery != nil else { return false }
        let server = store.connections.first { $0.id == row.job.connectionId && $0.revision == row.job.connectionRevision }
        return server.map { $0.online || row.job.isServerUnreachable } ?? false
    }

    var body: some View {
        let hasFailed = row.job.recovery == .rerun
        HStack(spacing: 0) {
            Button {
                if let work = row.result { viewer.open(work, from: places) } else { open() }
            } label: {
                PortalListRow(
                    title: row.job.workflowTitle, detail: row.line, detailColor: hasFailed ? PortalTheme.errorText : PortalTheme.ink2,
                    hasLine: hasLine, thumb: { picture }
                ) { EmptyView() }
            }
            .buttonStyle(PortalRowHighlightStyle())
            .accessibilityIdentifier("queue.finished.open.\(row.id)")
            if recovers {
                JobRecoveryButton(job: row.job, compact: true)
                    .fixedSize()
                    .padding(.trailing, PortalSpacing.xl)
                    .accessibilityIdentifier("queue.retry.\(row.id)")
            }
        }
    }

    @ViewBuilder
    private var picture: some View {
        if let work = row.result {
            GalleryMediaThumbnail(work: work, url: store.persistence.mediaURL(for: work.localFilename))
                .portalAway(viewer.isAway(work.id, in: places))
                .background(TileMark(work.id, in: places))
        } else {
            PortalLocalImage(
                fileURL: row.job.frozenWorkflow.coverImageFilename.map { store.persistence.mediaURL(for: $0) },
                maxPixelSize: PortalImageCache.Preset.microThumbnail, coverSeed: row.job.workflowId, coverKind: .infer(row.job.frozenWorkflow)
            )
        }
    }
}
