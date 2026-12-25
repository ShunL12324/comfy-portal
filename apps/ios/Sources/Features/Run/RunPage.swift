import SwiftUI

// MARK: - Run
// The work on its own light, and below it the nodes that make it. The title, Generate and Queue belong to the
// shell and stay in place.

struct RunPage: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.portalLayout) private var layout
    @Environment(\.portalHalo) private var halo
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    let session: RunSessionDraft
    let desk: RunDesk
    let transitionState: PortalRunTransitionState
    /// Where content starts, from the top of the screen.
    let restingY: CGFloat
    let isViewing: Bool
    let onOpen: (GalleryWork) -> Void

    @State private var scroll = ScrollPosition(edge: .top)
    @State private var isPastStage = false
    @State private var showsHistory = false
    @State private var editingNode: String?
    @State private var edits = RunEdits()
    @State private var nodeDesk = NodeDesk()

    private var current: RunSessionDraft {
        store.activeRunSession.flatMap { $0.id == session.id ? $0 : nil } ?? session
    }

    private var isWide: Bool { layout.width >= 820 }

    var body: some View {
        let current = current
        let desk = desk
        let server = RunServer(session: current, store: store)
        let document = current.isSnapshotDraft ? current.document : store.workflow(by: current.sourceWorkflowId) ?? current.document
        let index = RunInputIndex(workflow: document, schemas: server.schemas, assets: server.assets)
        let queue = store.workspaceQueueSnapshot(workspaceId: current.workspaceId)
        let active = queue.activeJob(forWorkflowId: current.sourceWorkflowId)
        let running = active.flatMap { RunStageItem.shows($0) ? $0 : nil }
        let items = items(for: document, in: current, running: running)
        // The stage takes its results in after the first pass. It has to have their height already in this one, or
        // the nodes slide up below it while the page opens.
        let stage = RunStageLayout(
            width: stageWidth, margin: layout.horizontalPadding, room: room,
            aspects: (desk.stage.items.isEmpty ? items : desk.stage.items).map(\.aspect)
        )

        ScrollViewReader { proxy in
            columns {
                RunStage(
                    workflow: document, model: desk.stage, layout: stage, isColumn: isWide, running: running, restingY: restingY,
                    transitionState: transitionState, isViewing: isViewing, hasIncomplete: hasIncomplete(current),
                    onOpen: onOpen, onHistory: { showsHistory = true }
                )
            } nodes: {
                VStack(alignment: .leading, spacing: 10) {
                    notices(document, index: index, session: current, active: active, schemas: server.schemas)
                    RunPinnedNodes(
                        session: current, workflow: document, index: index, server: server, running: running,
                        uploading: nodeDesk.uploading, desk: desk, edits: edits,
                        actions: NodeActions(edit: { editingNode = $0 }, desk: nodeDesk)
                    )
                }
                // They stand on the lower edge of the stage and move with it.
                .animation(PortalMotion.unfold.animation(reduceMotion), value: stage.aspects)
            }
            .onChange(of: desk.generation.missing.count) { _, _ in
                withAnimation(PortalMotion.unfold.animation(reduceMotion)) {
                    proxy.scrollTo(desk.generation.missing.node, anchor: UnitPoint(x: 0.5, y: 0.3))
                }
            }
        }
        .onScrollGeometryChange(for: Scrolled.self) { geometry in
            let y = geometry.contentOffset.y + geometry.contentInsets.top
            return Scrolled(isPastStage: !isWide && y > stage.frame.height - 30, dimmed: (PortalCurve.clamp(y / 1400, 0, 0.4) * 50).rounded() / 50)
        } action: { _, now in
            isPastStage = now.isPastStage
            halo?.dim(to: PortalHalo.Level.run - now.dimmed, animated: false)
        }
        .scrollDismissesKeyboard(.interactively)
        .portalPrompts(edits.caret)
        .portalTop(top(document, model: index.model, session: current))
        .onChange(of: items, initial: true) { _, items in desk.stage.show(items, first: session.sourceWorkId) }
        .onChange(of: desk.toTop) { _, _ in
            withAnimation(PortalMotion.flight.animation(reduceMotion)) { scroll.scrollTo(edge: .top) }
        }
        .modifier(RunFollowing(session: current, desk: desk, onEdit: { editingNode = $0 }))
        .sheet(isPresented: $showsHistory) {
            RunHistoryView(session: current, selectedWorkID: Binding(
                get: { desk.stage.current?.work?.id }, set: { if let id = $0 { desk.stage.go(to: id) } }
            ))
        }
        .background {
            NodesSheet(
                isPresented: desk.showsNodes || editingNode != nil, workflow: document, names: index.nodes, session: current,
                server: server, node: editingNode
            ) {
                if editingNode != nil { store.clearActiveRunPreselectedServerMedia() }
                editingNode = nil
                desk.showsNodes = false
            }
        }
        .modifier(NodeSheets(desk: nodeDesk, edits: edits, workflow: document, server: server))
        .onDisappear { edits.settle(store) }
    }

    private struct Scrolled: Equatable {
        let isPastStage: Bool
        let dimmed: CGFloat
    }

    // MARK: Layout

    private var stageWidth: CGFloat {
        isWide ? min(560, max(340, layout.width * 0.42)) : layout.width
    }

    /// Height the page can spare for the pictures.
    private var room: CGFloat {
        if isWide { return min(560, max(240, layout.height - restingY - 220)) }
        if verticalSize == .compact { return max(140, layout.height - restingY - PortalChrome.dockRoom) }
        return layout.height * 0.485
    }

    /// An iPad has room for the work beside its nodes.
    @ViewBuilder
    private func columns(@ViewBuilder stage: () -> some View, @ViewBuilder nodes: () -> some View) -> some View {
        if isWide {
            HStack(alignment: .top, spacing: 0) {
                // On a large phone on its side the strip can end below the page. It may not push the controls apart.
                stage().frame(minHeight: 0, maxHeight: .infinity, alignment: .top)
                ScrollView {
                    nodes().padding(.trailing, layout.horizontalPadding).padding(.bottom, PortalSpacing.lg)
                }
                .scrollPosition($scroll)
            }
        } else {
            ScrollView {
                VStack(spacing: 0) {
                    stage()
                    nodes().padding(.horizontal, layout.horizontalPadding)
                }
                .padding(.bottom, PortalSpacing.lg)
            }
            .scrollPosition($scroll)
        }
    }

    // MARK: Stage

    private func items(for document: WorkflowDocument, in current: RunSessionDraft, running: GenerationJob?) -> [RunStageItem] {
        let works = RunPreviewSequence.works(
            in: store.galleryWorks, workspaceID: current.workspaceId, workflowID: current.sourceWorkflowId
        )
        let cover = PortalPicture(url: store.latestCoverURL(for: document), of: document).aspect
        let planned = running?.frozenWorkflow.snapshotSummary
        return RunStageItem.list(
            works: works,
            jobs: store.jobs.filter { $0.workflowId == current.sourceWorkflowId && $0.workspaceId == current.workspaceId },
            running: running, planned: PortalMediaAspect.of(width: planned?.width, height: planned?.height), cover: cover
        ) { work in
            work.kind == .image ? PortalMediaAspect.of(imageAt: store.persistence.mediaURL(for: work.localFilename)) : nil
        }
    }

    private func hasIncomplete(_ current: RunSessionDraft) -> Bool {
        store.jobs.contains {
            RunHistoryTimeline.needsRecovery($0, workspaceID: current.workspaceId, workflowID: current.sourceWorkflowId)
        }
    }

    // MARK: Title

    private func top(_ document: WorkflowDocument, model: String, session current: RunSessionDraft) -> PortalTop {
        let isRepeated = model.localizedCaseInsensitiveCompare(document.title) == .orderedSame
        var top = PortalTop(leading: .back, title: document.title, subtitle: isRepeated ? nil : model)
        if let picture = desk.stage.current.map({ RunStage.picture(of: $0, among: desk.stage.items, workflow: document, store: store) }) {
            top.print = .init(picture: picture, isShown: isPastStage, page: session.id, run: { [desk] in
                PortalHaptics.selection()
                desk.scrollToTop()
            })
        }
        if !current.isSnapshotDraft {
            let id = current.sourceWorkflowId, store = store
            top.action = .init(
                glyph: .more, label: "More", identifier: "run.titleMenu",
                menu: AnyView(RunTitleMenu(workflowID: id, isPinned: document.isFavorite, store: store)),
                menuState: "\(id) \(document.isFavorite)".hashValue
            )
        }
        return top
    }

    // MARK: Notices

    /// The run in progress, else the one started here, else the last one of this workflow.
    private func latestJob(_ current: RunSessionDraft) -> GenerationJob? {
        if let id = desk.generation.submittedID, let job = store.jobs.first(where: { $0.id == id }) { return job }
        return store.jobs.first { $0.workflowId == current.sourceWorkflowId && $0.workspaceId == current.workspaceId }
    }

    @ViewBuilder
    private func notices(
        _ document: WorkflowDocument, index: RunInputIndex, session current: RunSessionDraft, active: GenerationJob?,
        schemas: [String: [String: NodeInputSchema]]
    ) -> some View {
        if current.isSnapshotDraft {
            RunRemark(glyph: .history, text: "Saved parameters. The original workflow is unchanged.")
        }
        if active == nil, let job = latestJob(current), RunFailureNotice.isNeeded(for: job) {
            RunFailureNotice(job: job, workflow: document, editNode: { editingNode = $0 }) { desk.generation.track($0.id) }
                .id(job.id)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("run.failureCard")
        } else if let issue = index.missing.first(where: { issue in
            // A pinned node asks for its own file where it stands.
            guard document.pinnedNodeIDs.contains(issue.nodeId), let node = document.nodes[issue.nodeId] else { return true }
            return node.pinnedMedia(schemas: schemas[node.classType] ?? [:])?.key != issue.inputKey
        }) {
            RunMissingFileNotice(nodeTitle: issue.nodeTitle, filename: issue.filename) { editingNode = issue.nodeId }
        }
        if index.cards.isEmpty {
            RunRemark(glyph: .pin, text: "Pin nodes in All Nodes to edit them here.")
        }
    }
}

// MARK: - Pieces

/// What the server of this session says about its nodes and files.
struct RunServer {
    let connection: ServerConnection?
    let schemas: [String: [String: NodeInputSchema]]
    let classes: [String: NodeClassSchema]
    let assets: [ServerAssetItem]

    @MainActor
    init(session: RunSessionDraft, store: AppStore) {
        let workspace = store.workspaces.first { $0.id == session.workspaceId } ?? store.activeWorkspace
        let connection = store.connection(for: workspace)
        self.connection = connection
        schemas = connection.flatMap { store.objectInfoByConnection[$0.id] } ?? [:]
        classes = connection.flatMap { store.nodeClassSchemasByConnection[$0.id] } ?? [:]
        assets = connection.flatMap { store.serverAssetsByServerKey[AppStore.serverAssetsKey(for: $0)]?.assets } ?? []
    }
}

private struct RunTitleMenu: View {
    let workflowID: String
    let isPinned: Bool
    let store: AppStore

    var body: some View {
        Section {
            Button { store.presentEditWorkflowReview(workflowId: workflowID) } label: {
                PortalLabel("Edit Name & Cover", glyph: .edit)
            }
            Button { store.duplicateWorkflow(workflowID) } label: {
                PortalLabel("Duplicate", glyph: .duplicate)
            }
            Button { store.toggleWorkflowFavorite(workflowID) } label: {
                PortalLabel(isPinned ? "Unpin" : "Pin to Top", glyph: isPinned ? .pinOff : .pin)
            }
        }
        Button(role: .destructive) { store.deleteWorkflow(workflowID) } label: {
            PortalLabel("Delete Workflow", glyph: .trash)
        }
    }
}

/// The parts of a session that arrive from elsewhere: a node to open, a run chosen in Queue.
private struct RunFollowing: ViewModifier {
    @EnvironmentObject private var store: AppStore
    let session: RunSessionDraft
    let desk: RunDesk
    let onEdit: (String) -> Void

    func body(content: Content) -> some View {
        content
            .task(id: session.id) {
                if let node = session.initialEditingNodeId, session.document.nodes[node] != nil { onEdit(node) }
                // A restored server can open Run before its first check has read the inputs.
                let workspace = store.workspaces.first { $0.id == session.workspaceId }
                if let connection = store.connection(for: workspace), connection.online,
                   store.objectInfoByConnection[connection.id] == nil {
                    await store.loadObjectInfo(for: connection)
                }
            }
            .task(id: session.queueJobId) {
                guard let id = session.queueJobId, let job = store.jobs.first(where: { $0.id == id }) else { return }
                desk.generation.track(id)
                if let work = job.savedWorkIds.first { desk.stage.go(to: work) }
            }
    }
}
