import SwiftUI

// MARK: - One canvas
// The light lies at the back, the pages on it, the shared controls and the dock above them, and a work that
// is opened to the full screen on top. Nothing is pushed: pages change under controls that stay.

struct PortalAppShell: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.portalLayout) private var layout
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.colorScheme) private var scheme
    let isPadLayout: Bool
    let transitionState: PortalRunTransitionState
    let onOpenServers: () -> Void

    @State private var dock = PortalDockModel()
    @State private var halo = PortalHalo()
    @State private var tops: [PortalShellTab: PortalTop] = [:]
    @State private var batches: [PortalShellTab: PortalBatch] = [:]
    /// The bar on screen. It outlives the selection until the glass has turned back.
    @State private var batch: PortalBatch?
    @State private var topTaps: [PortalShellTab: Int] = [:]
    @State private var turner = PortalPageTurner()
    /// How far the buttons of the window reach into the top bar.
    @State private var windowButtons: CGFloat = 0
    @State private var safeArea = EdgeInsets()
    @State private var dockHeight = PortalChrome.dockTabs
    @State private var isKeyboardUp = false
    /// The composer rides the keyboard. The tabs stay where they are, behind it.
    @State private var ridesKeyboard = false
    @State private var isComposing = false

    @State private var showQueue = false
    /// Run shares its dock with the pages below it.
    @State private var desks = RunDesks()
    @State private var runTop: PortalTop?
    @State private var runWork: GalleryWork?
    @State private var dropPlaces = RunDropPlaces()
    /// How far the open page follows a swipe from the edge.
    @State private var pull = PortalSpringValue(0, PortalMotion.capsule)
    @State private var library = LibrarySession()
    @State private var assetViewer = ServerAssetViewerSession()
    /// A result opened from a conversation.
    @State private var results = WorkViewerSession()
    /// The picture in the full screen is on its way to Run, where its settings open.
    @State private var isHandingOver = false

    /// The page in view, for actions. The saved section also drives shortcuts, server switches and restoration.
    /// Drawing never reads it: what changes with the page sits in a `PortalPageReader` of its own.
    private var tab: PortalShellTab {
        PortalShellTab(store.activeWorkspace?.section ?? .workflows)
    }

    private var isRunning: Bool { store.activeRunSession != nil }
    private var isAgentShown: Bool { store.shownPage.isAgent && !isRunning }
    private var isViewing: Bool {
        runWork != nil || library.viewingWork != nil || assetViewer.preview != nil || results.show != nil
    }

    /// What a closure of this view holds on to: the appearance and the size of its moment.
    private var setting: WorkflowsPage.Setting {
        .init(isDark: scheme == .dark, isCompact: verticalSize == .compact, reduceMotion: reduceMotion, layout: layout)
    }

    var body: some View {
        followingKeyboard(followingStore(layers))
            .environment(library)
            .environment(assetViewer)
            .environment(results)
            .environment(\.portalHalo, halo)
            .onAppear { syncDock(tab: tab == .agent ? nil : tab, animated: false) }
            // Made again when the room changes. The one from the launch would send home the cover of that hour.
            .onChange(of: setting, initial: true) { _, _ in transitionState.onClose = { closeRun() } }
    }

    private var layers: some View {
        ZStack {
            PortalHaloCanvas(halo: halo)
            if let workspace = store.activeWorkspace {
                canvas(workspace)
                    .allowsHitTesting(!isViewing)
                    .accessibilityHidden(isViewing)
            } else {
                PortalFirstServerView()
                    .onChange(of: scheme, initial: true) { _, scheme in
                        halo.show(url: IntroPrint.lights.last?.url(dark: scheme == .dark))
                        halo.dim(to: PortalHalo.Level.gallery)
                    }
            }
            PortalFlightLayer(flight: transitionState.flight, anchors: transitionState.anchors)
            if let drops = desks.last?.drops { RunDropLayer(drops: drops, places: dropPlaces).ignoresSafeArea() }
            viewers
        }
        .background { hosts }
        .overlay(alignment: .bottom) { notices }
    }

    private func followingStore(_ content: some View) -> some View {
        content
            .onChange(of: store.activeWorkspace?.id) { _, _ in
                library.changeServer()
                assetViewer.close()
                results.close()
            }
            .onChange(of: assetsSource) { _, source in
                if let preview = assetViewer.preview, preview.source != source { assetViewer.close() }
            }
            .onChange(of: store.galleryRequest, initial: true) { _, request in
                guard let request else { return }
                showQueue = false
                library.open(request, workspaceID: store.activeWorkspace?.id)
                store.galleryRequest = nil
            }
            .onChange(of: store.activeRunSession?.id) { _, session in
                showQueue = false
                if !isHandingOver { closeViewers() }
                runChanged()
                guard session != nil else { return }
                if store.activeRoute != .home { store.navigate(to: .home) }
            }
    }

    private var assetsSource: AssetsSource? {
        store.activeWorkspace.map { AssetsSource(workspace: $0, store: store) }
    }

    private func followingKeyboard(_ content: some View) -> some View {
        let center = NotificationCenter.default
        return content
            .onReceive(center.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in isKeyboardUp = true }
            .onReceive(center.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in isKeyboardUp = false }
            .onReceive(center.publisher(for: UIResponder.keyboardDidHideNotification)) { _ in
                if !isAgentShown { ridesKeyboard = false }
            }
    }

    // MARK: Pages

    private func canvas(_ workspace: Workspace) -> some View {
        ZStack(alignment: .top) {
            PortalPageDeck(
                workspaceID: workspace.id, turner: turner, start: PortalShellTab(workspace.section), layout: layout,
                insets: insets, toTop: { topTaps[$0, default: 0] }, page: { page($0, workspace: workspace) }, dress: dress
            )
            .ignoresSafeArea()
            // Under Run the page fades where it lies.
            .opacity(isRunning ? 0 : 1)
            .animation(
                isRunning ? PortalMotion.pageOut.animation : PortalMotion.pageIn.animation.delay(reduceMotion ? 0 : 0.055),
                value: isRunning
            )
            .allowsHitTesting(!isRunning)
            .accessibilityHidden(isRunning)
            ZStack {
                if let session = store.activeRunSession {
                    run(session).id(session.id).transition(PortalPageTurn())
                }
            }
            .animation(PortalMotion.pageIn.animation, value: store.activeRunSession?.id)
            chrome(workspace)
        }
        .background {
            GeometryReader { proxy in
                Color.clear.onChange(of: proxy.safeAreaInsets, initial: true) { _, value in safeArea = value }
            }
            .ignoresSafeArea(.keyboard)
        }
        .background { PortalPageReader(page: store.shownPage) { followingPage($0, workspace) } }
        // A cold start can restore any page, including Agent. The connection belongs to the server in use.
        .task(id: workspace.id) {
            guard !Task.isCancelled, store.activeWorkspace?.id == workspace.id else { return }
            store.startVisibleConnectionObserver(for: workspace.id)
        }
        // Read once as soon as the server is there, whoever found that out.
        .task(id: store.connection(for: workspace)?.online == true ? workspace.id : nil) {
            guard !Task.isCancelled, store.activeWorkspace?.id == workspace.id, store.connection(for: workspace)?.online == true,
                  store.serverSyncStatus(for: workspace.id) == .idle else { return }
            await store.syncServerWorkflows(for: workspace.id)
        }
        .onDisappear { store.stopVisibleConnectionObserver(for: workspace.id) }
    }

    /// What the shell does when another page comes into view. It draws nothing.
    private func followingPage(_ page: PortalShellTab, _ workspace: Workspace) -> some View {
        Color.clear
            .onChange(of: page) { previous, next in tabChanged(from: previous, to: next) }
            .onChange(of: batches[page]) { _, next in
                if let next { batch = next }
                dock.setSelecting(next != nil)
            }
            .onChange(of: lightSource(workspace, page), initial: true) { _, source in halo.show(url: source.url) }
            .onChange(of: page, initial: true) { _, page in if !isRunning { halo.dim(to: page.light) } }
    }

    private func page(_ page: PortalShellTab, workspace: Workspace) -> PortalDeckPage {
        switch page {
        case .workflows:
            return PortalDeckPage(id: page, view: WorkflowsPage(
                workspace: workspace, transitionState: transitionState,
                setting: setting,
                onOpen: openWorkflow
            ))
        case .assets:
            let source = AssetsSource(workspace: workspace, store: store)
            return PortalDeckPage(id: source, view: WorkspaceAssetsView(
                workspace: workspace, connection: store.connection(for: workspace), source: source
            ))
        case .gallery:
            return PortalDeckPage(id: workspace.id, view: GeneratedLibraryView(workspaceID: workspace.id, isPadLayout: isPadLayout))
        case .agent:
            return PortalDeckPage(id: page, view: PortalAgentPage(
                workspace: workspace, isCompact: verticalSize == .compact && isKeyboardUp && isComposing
            ))
        }
    }

    private func dress(_ page: PortalShellTab, _ view: AnyView) -> some View {
        view
            .portalPageWords(onTop: { tops[page] = $0 }, onBatch: { batches[page] = $0 })
            .tint(PortalTheme.ink)
            .environment(\.portalHalo, halo)
            .environment(library)
            .environment(assetViewer)
            .environment(results)
            .environmentObject(store)
            .environmentObject(store.generationLive)
            .environmentObject(store.connectionLive)
            .environmentObject(store.agentLive)
    }

    /// The colours in the room: the work on Run, the newest result in Gallery, the cover everywhere else.
    private struct LightSource: Equatable {
        let url: URL?
        let stamp: String?
    }

    private func lightSource(_ workspace: Workspace, _ page: PortalShellTab) -> LightSource {
        var url: URL?
        if isRunning {
            url = transitionState.stage?.source(dark: scheme == .dark)
        } else if page == .gallery {
            url = store.galleryWorks
                .first { $0.provenance.workspaceId == workspace.id && $0.kind != .audio }
                .map { store.persistence.mediaURL(for: $0.localFilename) }
        }
        if url == nil {
            let featured = workspace.recentWorkflowId.flatMap { store.workflow(by: $0) }
                .flatMap { $0.workspaceId == workspace.id && !$0.isHidden ? $0 : nil }
                ?? store.workflows(in: workspace.id).first
            // Without a workflow the light of the first page stays on.
            url = featured.map { cover(of: $0).source(dark: scheme == .dark) } ?? IntroPrint.lights.last?.url(dark: scheme == .dark)
        }
        return LightSource(url: url, stamp: url.flatMap { PortalImageCache.fileStamp(forPath: $0.path) })
    }

    // MARK: Controls

    private func topLayout(hasSearch: Bool) -> PortalTopLayout {
        PortalTopLayout(
            width: max(0, layout.width - 2 * layout.horizontalPadding), safeTop: safeArea.top,
            isCompact: verticalSize == .compact, hasSearch: hasSearch
        )
    }

    private func insets(for page: PortalShellTab) -> PortalPageInsets {
        if page == .agent {
            // Over the words in the composer the transcript is gone.
            let composer = dockHeight + dockRest, room = topLayout(hasSearch: false)
            return PortalPageInsets(
                top: room.inset, bottom: composer + PortalSpacing.xs, topFade: room.gap,
                bottomFade: max(0, composer - 14)...max(0, composer)
            )
        }
        return roomForDock(topLayout(hasSearch: true))
    }

    private var runInsets: PortalPageInsets {
        var room = roomForDock(topLayout(hasSearch: false))
        if isKeyboardUp {
            room.bottom = PortalChrome.keyboardRoom
            room.bottomFade = PortalChrome.keyboardFade
        }
        return room
    }

    /// Behind the keyboard there is no dock to clear.
    private func roomForDock(_ top: PortalTopLayout) -> PortalPageInsets {
        let fade = PortalChrome.dockFade, safe = safeArea.bottom
        return PortalPageInsets(
            top: top.inset, bottom: isKeyboardUp ? PortalSpacing.md : PortalChrome.dockRoom - safe, topFade: top.gap,
            bottomFade: isKeyboardUp ? 0...PortalSpacing.xs : (fade.lowerBound - safe)...(fade.upperBound - safe)
        )
    }

    /// Distance of the dock from its safe area.
    private var dockRest: CGFloat {
        isKeyboardUp && isAgentShown ? PortalChrome.dockKeyboardGap : PortalChrome.dockBottom - safeArea.bottom
    }

    private func topBar(_ workspace: Workspace, _ tab: PortalShellTab) -> some View {
        let top = isRunning ? runTop ?? PortalTop(leading: .back) : tops[tab] ?? PortalTop(leading: tab == .agent ? .queue : .server)
        var place = topLayout(hasSearch: top.search != nil)
        place.lead = windowButtons
        return PortalTopBar(
            top: top, workspace: workspace, connectionLive: store.connectionLive, layout: place,
            drops: isRunning ? desks.last?.drops : nil,
            onServers: onOpenServers, onQueue: { showQueue = true }, onBack: { transitionState.close() },
            onQueueFrame: { dropPlaces.queue = $0 }
        )
        .background(alignment: .topLeading) { PortalWindowButtons(width: $windowButtons) }
        .padding(.top, place.controls - place.safeTop)
        // A phone on its side needs the height for the draft and the transcript.
        .opacity(verticalSize == .compact && isKeyboardUp && isComposing ? 0 : 1)
    }

    private func chrome(_ workspace: Workspace) -> some View {
        ZStack(alignment: .top) {
            // The controls come with the first page that says what it wants of them. Drawn before, they would make
            // room for it while the app opens.
            if isRunning || !tops.isEmpty {
                PortalPageReader(page: store.shownPage) { topBar(workspace, $0) }
            }
            dockArea(workspace)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                .ignoresSafeArea(.keyboard, edges: ridesKeyboard ? [] : .bottom)
        }
    }

    private func dockArea(_ workspace: Workspace) -> some View {
        let conversation = store.selectedConversation(in: workspace.id)
        let isAgentLive = isAgentShown && store.activeRoute == .home
        let desk = store.activeRunSession.map(desks.desk) ?? desks.last
        let width = min(PortalChrome.dockMaxWidth, layout.width - 2 * PortalChrome.margin)
        let written = width - PortalDockForm.budStep
        let isWaiting = conversation.map {
            AgentWaiting.shows($0, holdsFiles: AgentComposer.holdsFiles(typeSize, verticalSize))
        } ?? false
        return VStack(spacing: PortalSpacing.xs) {
            if isAgentShown, isWaiting, let conversation {
                AgentWaiting(conversation: conversation, isEditing: isKeyboardUp && isComposing)
                    .id(conversation.id)
                    .frame(width: width)
                    // It rides on the composer while that grows.
                    .animation(PortalMotion.draft.animation(reduceMotion), value: dock.composer.resting(width: written).height)
                    .transition(reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .bottom)))
            }
            PortalDock(
                model: dock, width: width,
                round: isRunning
                    ? .init(label: "All Nodes", identifier: "run.allNodesLink") {
                        PortalHaptics.selection()
                        PortalKeyboardHelper.dismiss()
                        desk?.showsNodes = true
                    }
                    : .init(label: nil, identifier: "dock.unfold") {
                        PortalHaptics.selection()
                        select(PortalShellTab.dockTabs[dock.tab])
                    },
                onTab: { select(PortalShellTab.dockTabs[$0]) },
                onAgent: {
                    PortalHaptics.selection()
                    select(.agent)
                },
                onPlus: { desk?.generate(in: store, animated: !reduceMotion) },
                onPlusFrame: { dropPlaces.plus = $0 },
                composer: {
                    if let conversation {
                        AgentComposer(
                            agentLive: store.agentLive, model: dock.composer, conversation: conversation,
                            width: written, isLive: isAgentLive, isFocused: $isComposing,
                            onAttach: { source in
                                NotificationCenter.default.post(
                                    name: .portalAgentAttachRequested,
                                    object: AgentAttachmentRequest(conversationID: conversation.id, source: source)
                                )
                            }
                        )
                        .id(conversation.id)
                        .allowsHitTesting(isAgentLive)
                    }
                },
                generate: {
                    if let desk {
                        RunGenerateButton(
                            live: store.generationLive, session: desk.session, generation: desk.generation, dock: dock,
                            onGenerate: { desk.generate(in: store, animated: !reduceMotion) }
                        )
                        .id(desk.id)
                    }
                },
                batch: { if let batch { PortalBatchBar(batch: batch) } }
            )
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
            if abs(height - dockHeight) > 0.5 { dockHeight = height }
        }
        .padding(.bottom, dockRest)
        .animation(PortalMotion.unfold.animation(reduceMotion), value: isWaiting)
        .onChange(of: conversation?.id) { _, _ in isComposing = false }
        .onChange(of: isAgentLive) { _, active in if !active { isComposing = false } }
    }

    // MARK: Moving between pages

    private func select(_ next: PortalShellTab) {
        guard next != tab else {
            topTaps[next, default: 0] += 1
            return
        }
        if isKeyboardUp || isComposing { PortalKeyboardHelper.dismiss() }
        // The pages and the drop leave in the frame of the tap. Core Animation carries them from there, while the
        // views learn of the new page: that takes a few frames, and everything would wait for them.
        turner.show(next)
        turnDock(to: next, from: tab)
        CATransaction.flush()
        if next == .agent {
            ridesKeyboard = true
            if let id = store.activeWorkspaceId { store.ensureActiveConversation(for: id) }
        }
        store.setWorkspaceSection(next.section)
    }

    /// A shortcut or a change of server can get here without `select(_:)`.
    private func tabChanged(from previous: PortalShellTab, to next: PortalShellTab) {
        turner.show(next)
        if !isHandingOver { closeViewers() }
        if !isAgentShown, !isKeyboardUp { ridesKeyboard = false }
        if previous != .agent && PortalKeyboardHelper.hasActiveTextInput() { PortalKeyboardHelper.dismiss() }
        ridesKeyboard = ridesKeyboard || isAgentShown
        turnDock(to: next, from: previous)
    }

    /// The dock remembers the page Agent was opened from. The round button leads back to it.
    private func turnDock(to next: PortalShellTab, from previous: PortalShellTab) {
        showDock(next, place: next != .agent ? next : previous != .agent ? previous : nil, animated: true)
    }

    private func syncDock(tab place: PortalShellTab? = nil, animated: Bool) {
        ridesKeyboard = ridesKeyboard || isAgentShown
        showDock(tab, place: place, animated: animated)
    }

    private func showDock(_ page: PortalShellTab, place: PortalShellTab?, animated: Bool) {
        dock.show(
            isRunning ? .run : page == .agent ? .agent : .tabs,
            tab: place.flatMap { PortalShellTab.dockTabs.firstIndex(of: $0) } ?? dock.tab, animated: animated
        )
    }

    // MARK: Run

    private func runChanged() {
        if !isKeyboardUp { ridesKeyboard = false }
        pull.set(0)
        syncDock(animated: true)
        halo.dim(to: isRunning ? PortalHalo.Level.run : tab.light)
    }

    private func cover(of workflow: WorkflowDocument) -> PortalPicture {
        PortalPicture(url: store.latestCoverURL(for: workflow), of: workflow)
    }

    /// The cover or the print of a row leaves its place and becomes the picture on Run.
    private func openWorkflow(_ id: String) {
        guard store.activeRunSession == nil, let workflow = store.workflow(by: id) else { return }
        PortalKeyboardHelper.dismiss()
        if !reduceMotion, let from = homePlace(of: id) {
            let isCover = from.overscan > 0, picture = cover(of: workflow)
            transitionState.flight.start(
                .init(
                    workflowID: id, image: picture.image(dark: scheme == .dark),
                    caption: isCover ? AnyView(WorkflowCoverCaption(workflow: workflow, art: picture.url)) : nil,
                    isOpening: true
                ),
                from: from, to: { transitionState.stage == nil ? nil : stagePlace }
            ) {
                transitionState.stage.flatMap { $0 == picture ? nil : $0.image(dark: scheme == .dark) }
            }
        }
        store.openWorkflow(id)
    }

    /// Going back always ends on the cover: the workflow just used is the last opened one.
    private func closeRun() {
        guard let session = store.activeRunSession else { return }
        PortalKeyboardHelper.dismiss()
        let flight = transitionState.flight, id = session.sourceWorkflowId
        let start = flight.visible ?? transitionState.stage.flatMap { stage in
            stagePlace.map { ($0, stage.image(dark: scheme == .dark)) }
        }
        flight.end()
        if !reduceMotion, !session.isSnapshotDraft, tab == .workflows, let workflow = store.workflow(by: id),
           let start, start.place.frame.maxY > safeArea.top + 60 {
            let picture = cover(of: workflow), isSame = transitionState.stage == picture
            flight.start(
                .init(
                    workflowID: id, image: start.image,
                    caption: AnyView(WorkflowCoverCaption(workflow: workflow, art: picture.url)), isOpening: false
                ),
                from: start.place, to: { homePlace(of: id).flatMap { $0.overscan > 0 ? $0 : nil } }
            ) {
                isSame ? nil : picture.image(dark: scheme == .dark)
            }
        }
        store.closeRunSession()
    }

    private func homePlace(of id: String) -> PortalFlight.Place? {
        guard var place = transitionState.anchors.place(of: .workflow(id), relativeTo: .flightHost) else { return nil }
        place.focalY = PortalWorkflowTransitionSpec.homeCardFocalY
        if place.overscan > 0 {
            place.drift = WorkflowCover.drift(minY: place.frame.minY, base: topLayout(hasSearch: true).content)
        }
        return place
    }

    private var stagePlace: PortalFlight.Place? {
        guard var place = transitionState.anchors.place(of: .runStage, relativeTo: .flightHost),
              let print = transitionState.stagePrint else { return nil }
        place.frame = print.rect.offsetBy(dx: place.frame.minX, dy: place.frame.minY)
        place.radius = print.radius
        return place
    }

    private func run(_ session: RunSessionDraft) -> some View {
        let insets = runInsets, drawn = PortalCurve.clamp(pull.value)
        return RunPage(
            session: session, desk: desks.desk(for: session), transitionState: transitionState,
            restingY: safeArea.top + insets.top, isViewing: runWork != nil || isHandingOver, onOpen: { runWork = $0 }
        )
        .portalPageChrome(insets) { runTop = $0 }
        .offset(x: drawn * 44)
        .opacity(1 - drawn * 0.45)
        .gesture(PortalEdgeSwipe { swipe in
            switch swipe {
            case .moved(let x):
                pull.set(PortalCurve.eased(x, 0, 260))
            case .ended(let isBack):
                if isBack { transitionState.close() } else { pull.to(0) }
            }
        })
        .onAppear { store.markWorkflowAsRecentlyOpened(session.sourceWorkflowId) }
    }

    // MARK: Above the canvas

    @ViewBuilder
    private var viewers: some View {
        if let work = runWork {
            WorkViewer(
                first: work,
                works: RunPreviewSequence.works(
                    in: store.galleryWorks, workspaceID: work.provenance.workspaceId, workflowID: work.provenance.workflowId
                ),
                linksToGallery: true, home: { _ in stageHome }, onShow: { desks.last?.stage.go(to: $0) }, onReuse: handOver,
                onClosed: { runWork = nil }
            )
        } else if let preview = assetViewer.preview, let workspace = preview.source.workspace(in: store) {
            ServerFileViewer(preview: preview, workspace: workspace, session: assetViewer)
        } else if let work = library.viewingWork {
            WorkViewer(
                first: work, works: library.catalog(works: store.galleryWorks, workspaceID: work.provenance.workspaceId).filteredWorks,
                home: { library.places.home(of: $0) }, onShow: { library.activeViewingID = $0 },
                onCover: { library.places.follow($0) }, onReuse: handOver, onClosed: { library.closeViewer() }
            )
        } else if let show = results.show {
            WorkViewer(
                first: show.work, works: show.work.runSiblings(in: store.galleryWorks), linksToGallery: true,
                home: { show.places.home(of: $0) }, onShow: { results.front($0) }, onReuse: handOver, onClosed: { results.close() }
            )
        }
    }

    private func closeViewers() {
        if runWork != nil { runWork = nil }
        library.closeViewer()
        assetViewer.close()
        results.close()
    }

    /// The picture on Run, where the full screen takes it up and puts it back.
    private var stageHome: ViewerHome? {
        stagePlace.map { ViewerHome(frame: $0.frame, radius: $0.radius, isRaised: true) }
    }

    /// The picture you are looking at becomes the result on Run, and its settings come with it.
    private func handOver(_ work: GalleryWork, _ viewer: ViewerModel) {
        isHandingOver = true
        guard store.switchToSourceWorkspaceAndEdit(work) != nil else {
            isHandingOver = false
            return
        }
        store.forceLightStatusBar = false
        land(work.id, viewer, frames: 30)
    }

    /// Run needs a moment to lay out its stage. Without one the picture fades where it is.
    private func land(_ work: String, _ viewer: ViewerModel, frames: Int) {
        PortalClock.shared.after(1.0 / 60) {
            let isReady = transitionState.stage != nil && desks.last?.stage.current?.work?.id == work
            let hasPlace = isReady && stageHome != nil
            guard hasPlace || frames == 0 else { return land(work, viewer, frames: frames - 1) }
            viewer.close(to: { hasPlace ? stageHome : nil }) {
                closeViewers()
                isHandingOver = false
            }
        }
    }

    private var hosts: some View {
        ZStack {
            QueueSheet(
                isPresented: showQueue && store.activeWorkspace != nil,
                workspaceId: store.activeWorkspace?.id ?? "",
                onOpenJob: { job in
                    showQueue = false
                    store.openQueueRun(job)
                },
                onClose: { showQueue = false }
            )
        }
    }

    private var notices: some View {
        VStack(spacing: PortalSpacing.xs) {
            if let message = store.storageCorruptionMessage {
                PortalProblem(message: message, actionTitle: "Start Fresh", isDestructive: true, isFloating: true) {
                    store.resetCorruptedStorageAndStartFresh()
                }
            }
            PortalToastLayer()
        }
        .padding(.horizontal, layout.horizontalPadding)
        .padding(.bottom, max(
            PortalChrome.toastBottom - safeArea.bottom,
            isAgentShown ? dockHeight + dockRest + PortalSpacing.xs : 0
        ))
    }
}

/// Agent on the deck. It works only while it is what you look at.
private struct PortalAgentPage: View, Equatable {
    @EnvironmentObject private var store: AppStore
    let workspace: Workspace
    let isCompact: Bool

    nonisolated static func == (a: Self, b: Self) -> Bool {
        a.workspace.matches(b.workspace) && a.isCompact == b.isCompact
    }

    var body: some View {
        WorkspaceAgentView(
            workspace: workspace,
            isActive: AgentComposerFocusPolicy.isAgentForegroundActive(
                workspaceSection: store.shownPage.section, activeRoute: store.activeRoute,
                hasActiveRunSession: store.activeRunSession != nil
            )
        )
        .equatable()
        .environment(\.portalCompactAgentInput, isCompact)
    }
}

// MARK: - Environment

private struct PortalHaloKey: EnvironmentKey {
    static let defaultValue: PortalHalo? = nil
}

extension EnvironmentValues {
    /// The light behind every page. Pages steer it while a finger moves.
    var portalHalo: PortalHalo? {
        get { self[PortalHaloKey.self] }
        set { self[PortalHaloKey.self] = newValue }
    }
}

/// The system says how far a view has to move to clear the buttons of its window, but only moves it. The top bar
/// has to know, or its other end leaves the window.
private struct PortalWindowButtons: View {
    @Binding var width: CGFloat
    @State private var edge: CGFloat = 0
    @State private var moved: CGFloat = 0

    var body: some View {
        Color.clear
            .frame(width: PortalChrome.control, height: PortalChrome.control)
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minX } action: { moved = $0 }
            .containerCornerOffset(.leading, sizeToFit: false)
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minX } action: { edge = $0 }
            .onChange(of: moved - edge, initial: true) { _, next in width = next > 0.5 ? next + PortalSpacing.xs : 0 }
            .accessibilityHidden(true)
    }
}
