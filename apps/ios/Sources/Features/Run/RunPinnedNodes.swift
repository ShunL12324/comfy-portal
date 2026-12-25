import SwiftUI

/// The pinned nodes in the order they were pinned. Each one draws its own part of a plate, so a node keeps
/// its place on screen while plates split and join around it.
struct RunPinnedNodes: View {
    let session: RunSessionDraft
    let workflow: WorkflowDocument
    let index: RunInputIndex
    let server: RunServer
    let running: GenerationJob?
    let uploading: RunUpload?
    let desk: RunDesk
    let edits: RunEdits
    let actions: NodeActions

    @EnvironmentObject private var store: AppStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The first nodes arrive with the page, the ones below the screen after it.
    @State private var hasArrived = false
    @State private var isComplete = false

    private static let first = 6

    var body: some View {
        let parts = RunPlatePart.parts(of: index.cards, schemas: server.schemas)
        VStack(spacing: 0) {
            ForEach(isComplete ? parts : Array(parts.prefix(Self.first))) { part in
                RunPinnedNode(
                    part: part, session: session, workflow: workflow, server: server, uploading: uploading, desk: desk, edits: edits,
                    actions: actions, run: running.map { NodeRun(live: store.generationLive, job: $0.id) },
                    unpin: { unpin(part.id) }
                )
                .padding(.top, part.startsPlate && part.place > 0 ? 10 : 0)
                .offset(y: hasArrived || reduceMotion ? 0 : 24 + CGFloat(min(part.place, Self.first)) * 9)
                .animation(PortalMotion.rise.animation(reduceMotion), value: hasArrived)
                .transition(.opacity.animation(PortalMotion.crossfade))
            }
        }
        .animation(PortalMotion.fold.animation(reduceMotion), value: index.cards.map(\.id))
        .animation(PortalMotion.fold.animation(reduceMotion), value: workflow.bypassedNodeIDs)
        .onAppear {
            hasArrived = true
            PortalClock.shared.after(isComplete ? 0 : 0.5) { isComplete = true }
        }
    }

    private func unpin(_ node: String) {
        edits.settle(store)
        let id = workflow.id
        guard let place = store.unpinNode(workflowId: id, nodeId: node) else { return }
        PortalHaptics.impact(.light)
        store.showToast("Unpinned from Run", undo: { [store] in store.pinNode(workflowId: id, nodeId: node, at: place) })
    }
}

/// Where a node stands on its plate. Nodes of one kind that follow each other share one: a prompt and its
/// negative, the models, the lone values.
struct RunPlatePart: Identifiable {
    let card: RunInputIndex.Card
    let face: NodeFace
    let place: Int
    let startsPlate: Bool
    let endsPlate: Bool

    var id: String { card.id }

    static func parts(of cards: [RunInputIndex.Card], schemas: [String: [String: NodeInputSchema]]) -> [RunPlatePart] {
        let faces = cards.map { NodeFace(node: $0.node, title: $0.title, schemas: schemas[$0.node.classType] ?? [:]) }
        func joins(_ first: Int, _ second: Int) -> Bool {
            guard faces.indices.contains(first), faces.indices.contains(second), faces[first].family == faces[second].family else { return false }
            return faces[first].family != .other && faces[first].family != .media
        }
        return cards.indices.map { place in
            RunPlatePart(
                card: cards[place], face: faces[place], place: place,
                startsPlate: !joins(place - 1, place), endsPlate: !joins(place, place + 1)
            )
        }
    }
}

/// Listens to the numbers under way in this node, so a ruler redraws one node and not the page.
private struct RunPinnedNode: View {
    let part: RunPlatePart
    let session: RunSessionDraft
    let workflow: WorkflowDocument
    let server: RunServer
    let uploading: RunUpload?
    let desk: RunDesk
    let edits: RunEdits
    let actions: NodeActions
    let run: NodeRun?
    let unpin: () -> Void

    @EnvironmentObject private var store: AppStore

    var body: some View {
        let bench = NodeBench(
            place: .run, session: session, workflow: workflow, node: part.card.node, title: part.card.title, server: server,
            uploading: uploading?.node == part.id ? uploading : nil, edits: edits, store: store, actions: actions
        )
        VStack(spacing: 0) {
            if !part.startsPlate { PortalHairline().padding(.horizontal, PortalSpacing.plate) }
            NodePart(bench: bench, face: part.face, run: run, unpin: unpin)
                .modifier(RunRefusal(desk: desk, node: part.id))
        }
        .portalPlate(top: part.startsPlate, bottom: part.endsPlate)
        .nodeMenu(
            NodeMenu(
                bench: bench, hidden: part.face.hidden,
                owner: PortalBypassEngine.bypassedBy(part.id, bypassed: workflow.bypassedNodeIDs), unpin: unpin
            ),
            shape: PortalPlateShape(top: part.startsPlate, bottom: part.endsPlate)
        )
        .id(part.id)
    }
}

/// The node that keeps a run from starting shakes its head once the page has brought it into view.
private struct RunRefusal: ViewModifier {
    let desk: RunDesk
    let node: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shake = PortalSpringValue(0, PortalMotion.refuse)

    func body(content: Content) -> some View {
        content
            .offset(x: shake.value * 10)
            .onChange(of: desk.generation.missing.count) { _, _ in
                guard desk.generation.missing.node == node, !reduceMotion else { return }
                PortalClock.shared.after(0.32) { shake.to(0, PortalMotion.refuse, velocity: 26) }
            }
    }
}
