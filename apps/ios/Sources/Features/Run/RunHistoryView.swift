import SwiftUI

/// Run's history grid and pager use the same server, workflow and ordering.
struct RunHistoryTimeline {
    let works: [GalleryWork]
    let days: [GalleryDateGroup]
    let incomplete: [GenerationJob]

    static func needsRecovery(_ job: GenerationJob, workspaceID: String, workflowID: String) -> Bool {
        guard job.workspaceId == workspaceID, job.workflowId == workflowID else { return false }
        return job.phase == .partial || ((job.phase == .failed || job.phase == .done) && job.missingOutputs?.isEmpty == false)
    }

    init(works: [GalleryWork], jobs: [GenerationJob], workspaceID: String, workflowID: String) {
        self.works = RunPreviewSequence.works(in: works, workspaceID: workspaceID, workflowID: workflowID)
        days = GalleryDateGroup.sections(for: self.works)
        incomplete = jobs.filter { Self.needsRecovery($0, workspaceID: workspaceID, workflowID: workflowID) }
    }
}

/// A long wall has an estimated height until its rows appear. Only a short, complete history sets the size
/// of its sheet. It opens as a card.
enum RunHistorySheetLayout {
    static let extended = PresentationDetent.fraction(0.72)

    static func fitsContent(works: Int, days: Int, incomplete: Int) -> Bool {
        (1...6).contains(works) && (1...2).contains(days) && incomplete == 0
    }

    static func shortDetent(body: CGFloat, bar: CGFloat = PortalSheetBar.usual, screen: CGFloat) -> PresentationDetent? {
        guard body.isFinite, body >= 88 else { return nil }
        let height = PortalSheetFit.height(body, bar: bar)
        return height >= screen * 0.72 ? extended : .height(height)
    }
}

/// Every result of one workflow, by day. A tap brings it to the stage; holding one shows what else it can do.
struct RunHistoryView: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.portalLayout) private var layout

    let session: RunSessionDraft
    @Binding var selectedWorkID: String?

    @State private var exportURL: URL?
    @State private var width: CGFloat = 0
    @State private var rest = PortalScrollRest()
    @State private var short: PresentationDetent?

    private static let margin = PortalSpacing.xl

    private func fits(_ timeline: RunHistoryTimeline) -> Bool {
        !typeSize.isAccessibilitySize && RunHistorySheetLayout.fitsContent(
            works: timeline.works.count, days: timeline.days.count, incomplete: timeline.incomplete.count
        )
    }

    private func detents(for timeline: RunHistoryTimeline) -> Set<PresentationDetent> {
        if timeline.works.isEmpty && timeline.incomplete.isEmpty { return [.height(280)] }
        if typeSize.isAccessibilitySize { return [.large] }
        return [fits(timeline) ? short ?? .medium : RunHistorySheetLayout.extended, .large]
    }

    private enum Anchor { case all }

    var body: some View {
        let timeline = RunHistoryTimeline(
            works: store.galleryWorks, jobs: store.jobs,
            workspaceID: session.workspaceId, workflowID: session.sourceWorkflowId
        )
        NavigationStack {
            content(timeline)
                .portalPage("History")
                .toolbar { PortalSheetClose(identifier: "history.close") { dismiss() } }
        }
        .overlay(alignment: .bottom) { PortalToastLayer().padding(.bottom, PortalSpacing.md) }
        .presentationDetents(detents(for: timeline))
        .presentationBackground(PortalTheme.sheet)
        .presentationDragIndicator(.visible)
        .sheet(isPresented: Binding(get: { exportURL != nil }, set: { if !$0 { exportURL = nil } })) {
            if let exportURL { GalleryFileExport(url: exportURL) }
        }
        .onChange(of: timeline.works.map(\.id), initial: true) { _, ids in
            if let selectedWorkID, !ids.contains(selectedWorkID) { self.selectedWorkID = nil }
        }
    }

    @ViewBuilder
    private func content(_ timeline: RunHistoryTimeline) -> some View {
        if timeline.works.isEmpty && timeline.incomplete.isEmpty {
            PortalEmptyState(icon: .history, title: "No runs yet", message: "Finished runs appear here.")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            let inner = max(1, width - 2 * Self.margin)
            let wall = GalleryWall(groups: timeline.days, width: inner, target: min(168, 138 * inner / 338))
            let current = selectedWorkID ?? timeline.works.first?.id
            let measures = fits(timeline), screen = layout.height, bar = PortalSheetBar.shared.height
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(timeline.incomplete) { missingOutputs($0) }
                        ForEach(wall.days) { day in
                            LibraryDayTitle(title: day.title, count: day.count, isFirst: day.id == wall.days.first?.id)
                            ForEach(day.rows) { row in
                                HStack(spacing: GalleryWall.gap) {
                                    ForEach(Array(row.works.enumerated()), id: \.element.id) { index, work in
                                        tile(work, isCurrent: work.id == current)
                                            .frame(width: row.widths[index], height: row.height)
                                    }
                                }
                                .padding(.bottom, GalleryWall.gap)
                            }
                        }
                    }
                    .opacity(width > 0 ? 1 : 0)
                    .padding(.horizontal, Self.margin)
                    .padding(.bottom, PortalSpacing.lg)
                    .id(Anchor.all)
                    .onGeometryChange(for: PresentationDetent?.self) { geometry in
                        guard measures else { return nil }
                        return RunHistorySheetLayout.shortDetent(body: geometry.size.height, bar: bar, screen: screen)
                    } action: { detent in
                        if let detent, width > 0 { short = detent }
                    }
                }
                .portalScrollRest(rest)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                .task(id: width > 0) {
                    guard width > 0, let selectedWorkID, selectedWorkID != timeline.works.first?.id,
                          let row = wall.rowID(for: selectedWorkID) else { return }
                    await Task.yield()
                    guard !Task.isCancelled else { return }
                    rest.bring(row, to: .center, top: Anchor.all, with: proxy)
                }
            }
        }
    }

    // MARK: One result

    private func tile(_ work: GalleryWork, isCurrent: Bool) -> some View {
        let shape = RoundedRectangle(cornerRadius: PortalRadius.medium, style: .continuous)
        return Button { open(work.id) } label: {
            GalleryMediaThumbnail(
                work: work, url: store.persistence.mediaURL(for: work.localFilename), showDuration: true
            )
            .clipShape(shape)
            .overlay {
                if isCurrent {
                    shape.strokeBorder(PortalTheme.sheet, lineWidth: 4)
                    shape.strokeBorder(PortalTheme.ink, lineWidth: 2)
                } else {
                    shape.strokeBorder(PortalTheme.line, lineWidth: 0.5)
                }
            }
            .contentShape(shape)
            .contentShape(.contextMenuPreview, shape)
        }
        .buttonStyle(PortalPressStyle())
        .contextMenu { actions(work) }
        .accessibilityLabel("\(work.label), \(work.createdAt.formatted(date: .abbreviated, time: .shortened))")
        .accessibilityAddTraits(isCurrent ? .isSelected : [])
        .accessibilityIdentifier("history.work.\(work.id)")
    }

    @ViewBuilder
    private func actions(_ work: GalleryWork) -> some View {
        let url = store.persistence.mediaURL(for: work.localFilename)
        Section {
            if work.frozenWorkflow != nil {
                Button { reuse(work) } label: { PortalLabel("Reuse Settings", glyph: .restore) }
                    .accessibilityIdentifier("history.reuse.\(work.id)")
            }
            Button {
                if work.kind == .audio {
                    exportURL = url
                } else {
                    Task { await saveGalleryMediaToPhotos([work], store: store) }
                }
            } label: {
                PortalLabel(work.kind == .audio ? "Save to Files" : "Save to Photos", glyph: .download)
            }
            Button { PortalSharePresenter.present(items: [url]) } label: { PortalLabel("Share", glyph: .share) }
        }
        Section {
            Button(role: .destructive) { store.deleteGalleryWorks(ids: [work.id]) } label: {
                PortalLabel("Delete", glyph: .trash)
            }
        }
    }

    private func reuse(_ work: GalleryWork) {
        guard var active = store.activeRunSession, active.id == session.id else { return }
        let applied: Bool
        if active.isSnapshotDraft {
            applied = store.reuseHistorySettings(from: work, into: &active)
            if applied { store.activeRunSession = active }
        } else {
            applied = store.reuseHistorySettings(from: work, into: session.sourceWorkflowId)
        }
        guard applied else { return }
        PortalHaptics.selection()
        open(work.id)
    }

    private func open(_ id: String) {
        selectedWorkID = id
        dismiss()
    }

    // MARK: A run whose files did not all arrive

    private func missingOutputs(_ job: GenerationJob) -> some View {
        let count = job.missingOutputs?.count ?? 0
        return HStack(spacing: PortalSpacing.sm) {
            PortalIcon(.alert, size: .md, color: PortalTheme.ink2)
            VStack(alignment: .leading, spacing: 2) {
                Text(count == 0 ? "Partially saved" : count == 1 ? "1 file missing" : "\(count) files missing")
                    .portalFont(.callout, weight: .medium)
                    .foregroundStyle(PortalTheme.ink)
                Text(job.createdAt.formatted(date: .abbreviated, time: .shortened))
                    .portalFont(.footnote)
                    .foregroundStyle(PortalTheme.ink2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            JobRecoveryButton(job: job, compact: true)
                .accessibilityIdentifier("history.retry.\(job.id)")
        }
        .frame(minHeight: 58)
        .padding(.bottom, PortalSpacing.xs)
    }
}
