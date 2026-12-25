import SwiftUI

// MARK: - What the page and the controls around it share while a workflow is open

/// The dock and the title belong to the shell, the stage and the nodes to the page. Both work on this.
@MainActor
@Observable
final class RunDesk {
    let id: String
    let generation = RunGeneration()
    let stage = RunStageModel()
    let drops = RunDrops()
    var showsNodes = false
    /// Counts taps on the small picture beside the title.
    private(set) var toTop = 0
    /// Kept up to date by the shell, so the dock can still draw this run while it folds back.
    @ObservationIgnored fileprivate(set) var session: RunSessionDraft

    fileprivate init(_ session: RunSessionDraft) {
        id = session.id
        self.session = session
    }

    func scrollToTop() { toTop += 1 }

    /// Starts a run unless an input still has to be chosen. A run added behind another one is seen on its
    /// way to the Queue button.
    func generate(in store: AppStore, animated: Bool) {
        guard let current = store.activeRunSession, current.id == id else { return }
        if let node = RunReadiness.missingModel(in: current, store: store) {
            PortalHaptics.warning()
            generation.ask(for: node)
            store.showToast("Choose an installed model first")
            return
        }
        guard let job = generation.submit(current, in: store) else { return }
        if job.isBehind {
            if animated { drops.send() }
        } else {
            stage.expectsRun = true
        }
    }
}

/// Holds the desk of the workflow that is open, and the last one until the next opens.
@MainActor
final class RunDesks {
    private(set) var last: RunDesk?

    func desk(for session: RunSessionDraft) -> RunDesk {
        if let last, last.id == session.id {
            last.session = session
            return last
        }
        let desk = RunDesk(session)
        last = desk
        return desk
    }
}

// MARK: - Ready to run?

enum RunReadiness {
    /// The first node in use whose model the server does not have. The list is read again in the background,
    /// so a model installed a moment ago needs no more than a second tap.
    @MainActor
    static func missingModel(in session: RunSessionDraft, store: AppStore) -> String? {
        let workspace = store.workspaces.first { $0.id == session.workspaceId }
        guard let connection = store.connection(for: workspace), connection.online,
              let schemas = store.objectInfoByConnection[connection.id] else { return nil }
        let document = session.isSnapshotDraft ? session.document : store.workflow(by: session.sourceWorkflowId) ?? session.document
        guard let node = missingModel(in: document, schemas: schemas) else { return nil }
        Task { await store.loadObjectInfo(for: connection, forceRefresh: true) }
        return node
    }

    static func missingModel(in workflow: WorkflowDocument, schemas: [String: [String: NodeInputSchema]]) -> String? {
        workflow.pinnedNodeIDs.first { id in
            guard let node = workflow.nodes[id], let inputs = schemas[node.classType],
                  PortalBypassEngine.bypassedBy(id, bypassed: workflow.bypassedNodeIDs) == nil else { return false }
            return node.pinnedModels(schemas: inputs).contains { request in
                let options = request.schema(in: schemas)?.options ?? []
                return NodeModelHelpers.isMissingModel(
                    value: request.currentName(in: node.inputs), options: options, fromServer: !options.isEmpty,
                    isOptional: request.descriptor.isOptional
                )
            }
        }
    }
}

// MARK: - A drop on its way to the Queue button

@MainActor
@Observable
final class RunDrops {
    struct Drop: Identifiable {
        let id: Int
        let way: PortalSpringValue
    }

    private(set) var flying: [Drop] = []
    /// Runs the badge does not count yet, because their drop has not landed.
    private(set) var inFlight = 0
    /// The Queue button gives a little when a drop lands in it.
    let pop = PortalSpringValue(1, PortalMotion.pop)
    @ObservationIgnored private var count = 0

    func send() {
        count += 1
        let drop = Drop(id: count, way: PortalSpringValue(0, PortalMotion.drop))
        flying.append(drop)
        inFlight += 1
        drop.way.to(1) { [weak self] in self?.flying.removeAll { $0.id == drop.id } }
        PortalClock.shared.after(0.43) { [weak self] in
            guard let self else { return }
            inFlight = max(0, inFlight - 1)
            pop.to(1, PortalMotion.pop, velocity: 2.6)
        }
    }
}

/// Where the plus and the Queue button are, in the window. Measured, not observed: only a drop needs them.
@MainActor
final class RunDropPlaces {
    var plus = CGRect.zero
    var queue = CGRect.zero
}

struct RunDropLayer: View {
    let drops: RunDrops
    let places: RunDropPlaces

    var body: some View {
        GeometryReader { proxy in
            let origin = proxy.frame(in: .global).origin
            ForEach(drops.flying) { drop in
                let way = PortalCurve.clamp(drop.way.value)
                Circle()
                    .fill(PortalTheme.signal)
                    .frame(width: 14, height: 14)
                    // It leaves flat and round and is drawn long on the way, as a drop is.
                    .scaleEffect(x: 1 - 0.45 * sin(way * .pi), y: 1 + 1.5 * sin(way * .pi))
                    .position(
                        x: PortalCurve.lerp(places.plus.midX, places.queue.midX, way) + sin(way * .pi) * 26 - origin.x,
                        y: PortalCurve.lerp(places.plus.midY, places.queue.midY, way) - origin.y
                    )
                    .opacity(way > 0.97 ? 0 : 1)
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
