import SwiftUI

/// The last opened workflow as a cover, the others as rows on the same ground, pinned ones first.
struct WorkflowsPage: View, Equatable {
    @EnvironmentObject private var store: AppStore
    @Environment(\.portalLayout) private var layout
    @Environment(\.portalHalo) private var halo
    @Environment(\.portalScrollToTop) private var toTop
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let workspace: Workspace
    let transitionState: PortalRunTransitionState
    /// What `onOpen` was made for: it holds on to the appearance and the size of its moment.
    var setting = Setting()
    let onOpen: (String) -> Void

    struct Setting: Equatable {
        var isDark = false
        var isCompact = false
        var reduceMotion = false
        var layout: PortalLayoutMetrics?
    }

    @State private var query = ""
    @State private var showsHidden = false
    @State private var restingY: CGFloat = 0

    private enum Anchor { case first }

    nonisolated static func == (a: Self, b: Self) -> Bool {
        a.workspace.matches(b.workspace) && a.setting == b.setting
    }

    private var hiddenCount: Int {
        store.hiddenWorkflowCount(in: workspace.id) + store.hiddenServerOnlyFilenames(in: workspace.id).count
    }

    var body: some View {
        let content = WorkflowHomeContent(
            workflows: store.workflows(in: workspace.id), recentWorkflowId: workspace.recentWorkflowId, query: query
        )
        ScrollViewReader { proxy in
            list(content)
                .modifier(PortalPullToRefresh(scope: workspace.id) { await store.runProtectedRefresh(for: workspace.id) })
                .onChange(of: toTop) { _, _ in
                    withAnimation(PortalMotion.paging.animation(reduceMotion)) { proxy.scrollTo(Anchor.first, anchor: .top) }
                }
                .onChange(of: store.activeRunSession?.id) { _, session in
                    // Behind Run the opened workflow becomes the cover. It has to be in view when the picture returns.
                    guard session != nil else { return }
                    query = ""
                    proxy.scrollTo(Anchor.first, anchor: .top)
                }
        }
        .onScrollGeometryChange(for: CGFloat.self) { geometry in
            // In steps, so a slow scroll does not repaint the light for every point.
            (max(-PortalRefreshMotion.threshold, geometry.contentOffset.y + geometry.contentInsets.top) / 9).rounded() * 9
        } action: { _, y in
            guard store.isInView(.workflows) else { return }
            // Pulling lets a little more of the light in.
            halo?.dim(to: y < 0 ? 1 - y / 400 : 1 - min(y / 900, 0.45), animated: false)
        }
        .portalTop(PortalTop(
            action: .init(
                glyph: .workflowAdd, label: "Add Workflow", identifier: "workflows.addButton",
                menu: AnyView(WorkflowAddMenu())
            ),
            search: .init(prompt: "Search workflows", text: $query, hint: "Searches names and models")
        ))
        .sheet(isPresented: $showsHidden) { HiddenWorkflowsSheet(workspaceId: workspace.id) }
        .modifier(PortalPageTask(section: .workflows, id: content.rows.prefix(12).map(\.id)) {
            let prints = content.rows.prefix(12)
                .compactMap { store.latestCoverURL(for: $0) }
                .filter { !PortalVideoCover.isVideo($0) }
            await PortalImageCache.shared.prewarm(urls: prints, maxPixelSize: PortalImageCache.Preset.microThumbnail)
        })
        .onChange(of: workspace.id) { _, _ in
            query = ""
            showsHidden = false
        }
    }

    // MARK: List

    /// On a wide window the column keeps a readable width.
    private var margin: CGFloat { max(layout.horizontalPadding, (layout.width - 720) / 2) }

    private func list(_ content: WorkflowHomeContent) -> some View {
        List {
            Group {
                // Without insets of its own a row gets the system's, and the cover would start 30 points too low.
                Color.clear.frame(height: 0).id(Anchor.first).listRowInsets(EdgeInsets()).accessibilityHidden(true)
                if !content.isSearching {
                    syncFailure(isEmpty: content.featured == nil)
                    if let workflow = content.featured { cover(workflow, isLastOpened: content.isLastOpened) }
                }
                ForEach(content.rows) { row($0) }
                if !content.isSearching && hiddenCount > 0 { hidden }
            }
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
        }
        // Only for what a sync brings. A search or another server is there at once.
        .animation(PortalMotion.unfold.animation(reduceMotion), value: store.workflowArrivals.count)
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .environment(\.defaultMinListRowHeight, 0)
        .contentMargins(.vertical, 0, for: .scrollContent)
        .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minY } action: { restingY = $0 }
        .overlay {
            // It is gone when the workflows come: their names stand where its words were.
            empty(content)
                .transition(.opacity)
                .animation(content.featured == nil ? PortalMotion.crossfade : nil, value: content.featured == nil)
        }
    }

    private func insets(top: CGFloat = 0, bottom: CGFloat = 0, side: CGFloat = 0) -> EdgeInsets {
        EdgeInsets(top: top, leading: margin + side, bottom: bottom, trailing: margin + side)
    }

    // MARK: Cover

    private func cover(_ workflow: WorkflowDocument, isLastOpened: Bool) -> some View {
        let width = layout.width - 2 * margin
        let art = store.latestCoverURL(for: workflow)
        return WorkflowCover(
            workflow: workflow, art: art, video: playable(art),
            height: min(width * 1.092, max(240, layout.height * 0.47)), restingY: restingY,
            status: status(workflow),
            place: PortalTransitionAnchorView(
                id: .workflow(workflow.id), cornerRadius: PortalRadius.xlarge, overscan: WorkflowCover.overscan,
                registry: transitionState.anchors
            ),
            isAway: transitionState.flight.carries(workflow.id), isLastOpened: isLastOpened,
            onOpen: { onOpen(workflow.id) }
        )
        .modifier(PortalRowArrival(at: store.workflowArrivals.moment(of: workflow.id)))
        .listRowInsets(insets(bottom: 7))
    }

    private func playable(_ art: URL?) -> URL? {
        guard PortalVideoCover.allowsPlayback, !reduceMotion, let art, PortalVideoCover.isVideo(art),
              PortalImageCache.fileStamp(forPath: art.path) != nil else { return nil }
        return art
    }

    // MARK: Rows

    private func row(_ workflow: WorkflowDocument) -> some View {
        Button { onOpen(workflow.id) } label: {
            WorkflowRow(
                title: workflow.title, subtitle: workflow.serverSourceNotice ?? workflow.listSubtitle, query: query,
                coverURL: store.latestCoverURL(for: workflow), coverSeed: workflow.id, coverKind: .infer(workflow),
                isPinned: workflow.isFavorite, status: status(workflow),
                place: PortalTransitionAnchorView(
                    id: .workflow(workflow.id), cornerRadius: PortalRadius.medium, registry: transitionState.anchors
                ),
                hidesPrint: transitionState.flight.carries(workflow.id)
            )
        }
        .buttonStyle(PortalPressStyle(scale: 0.982))
        .modifier(PortalRowArrival(at: store.workflowArrivals.moment(of: workflow.id)))
        .contextMenu { WorkflowMenuItems(workflow: workflow) }
        .swipeActions(edge: .leading) {
            Button {
                PortalHaptics.selection()
                store.toggleWorkflowFavorite(workflow.id)
            } label: {
                PortalLabel(workflow.isFavorite ? "Unpin" : "Pin", glyph: workflow.isFavorite ? .pinOff : .pin)
            }
            .tint(PortalTheme.ink)
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button(role: .destructive) { store.deleteWorkflow(workflow.id) } label: {
                PortalLabel("Delete", glyph: .trash)
            }
            .tint(PortalTheme.danger)
            Button { store.hideWorkflow(workflow.id) } label: { PortalLabel("Hide", glyph: .eyeOff) }
                .tint(Color(uiColor: .darkGray))
        }
        .accessibilityIdentifier("workflow.card.\(workflow.title)")
        .listRowInsets(insets(side: 2))
    }

    /// A run of this workflow writes itself into the line under the name.
    private func status(_ workflow: WorkflowDocument) -> AnyView? {
        let jobs = store.activeJobs(in: workspace.id).filter { $0.workflowId == workflow.id }
        guard !jobs.isEmpty else { return nil }
        return AnyView(WorkflowLiveLine(
            live: store.generationLive, workflowID: workflow.id, jobs: jobs,
            positions: store.queuePositions[workspace.id] ?? [:], fallback: workflow.listSubtitle
        ).portalFont(.footnote).foregroundStyle(PortalTheme.ink2))
    }

    private var hidden: some View {
        Button {
            PortalKeyboardHelper.dismiss()
            showsHidden = true
        } label: {
            HStack(spacing: 15) {
                PortalIcon(.eyeOff, size: .md, color: PortalTheme.ink3)
                    .frame(width: WorkflowRow.printSize.width)
                Text("Hidden Workflows").portalFont(.callout, weight: .medium)
                Spacer(minLength: 0)
                Text(hiddenCount, format: .number).monospacedDigit()
            }
            .portalFont(.footnote)
            .foregroundStyle(PortalTheme.ink2)
            .frame(minHeight: 52)
            .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle(scale: 0.982))
        .accessibilityIdentifier("workflows.hidden")
        .listRowInsets(insets(side: 2))
    }

    // MARK: Nothing to show, or something wrong

    @ViewBuilder
    private func syncFailure(isEmpty: Bool) -> some View {
        if !isEmpty, case .failed(let message) = store.serverSyncStatus(for: workspace.id),
           store.connection(for: workspace)?.online == true {
            PortalProblem(message: message, actionTitle: "Try Again") { sync() }
                .listRowInsets(insets(bottom: PortalSpacing.sm))
        }
    }

    @ViewBuilder
    private func empty(_ content: WorkflowHomeContent) -> some View {
        let status = store.serverSyncStatus(for: workspace.id)
        if content.isSearching {
            if content.rows.isEmpty {
                PortalEmptyState(icon: .search, title: "No matches", message: "Try a workflow or model name.")
            }
        } else if content.featured == nil {
            if store.isReadingServerWorkflows(for: workspace) {
                PortalEmptyState(icon: .workflows, title: "Reading workflows…", isSpinning: true)
            } else if case .failed(let message) = status, store.connection(for: workspace)?.online == true {
                PortalEmptyState(
                    icon: .alert, title: "Couldn’t load workflows", message: message, buttonTitle: "Try Again", action: sync
                )
            } else if hiddenCount == 0 {
                PortalStart(
                    title: "Add your first workflow",
                    message: "A workflow is what you run here. Bring one of yours or begin with a template.",
                    steps: ways
                ) {
                    PortalIcon(.workflows, size: .hero, color: PortalTheme.ink3)
                }
            }
        }
    }

    private var ways: [PortalNextStep] {
        func adds(_ entry: WorkflowImportEntry) -> () -> Void { { store.importEntry = entry } }
        return [
            .init(id: "workflows.start.sync", glyph: .refresh, title: "Sync from Server", detail: "Everything saved in ComfyUI") {
                Task { await store.syncWorkflowsOnRequest(for: workspace.id) }
            },
            .init(id: "workflows.start.file", glyph: .fileJson, title: "Choose JSON File", action: adds(.file)),
            .init(id: "workflows.start.paste", glyph: .paste, title: "Paste JSON", action: adds(.clipboard)),
            .init(id: "workflows.start.template", glyph: .grid, title: "Starter Templates", action: adds(.templates))
        ]
    }

    private func sync() {
        PortalKeyboardHelper.dismiss()
        Task { await store.syncServerWorkflows(for: workspace.id, showUserFeedback: true) }
    }
}
