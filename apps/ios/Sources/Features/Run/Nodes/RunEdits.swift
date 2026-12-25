import SwiftUI

/// One input on the page.
struct NodeField: Hashable {
    let node: String
    let key: String
}

/// Values of one node that the store has, but has not announced yet.
@MainActor
@Observable
final class NodeLive {
    fileprivate(set) var values: [String: NodeValue] = [:]

    func applied(to node: WorkflowNode) -> WorkflowNode {
        guard !values.isEmpty else { return node }
        var node = node
        for (key, value) in values where node.inputs[key]?.isLink != true { node.inputs[key] = value }
        return node
    }
}

/// Editing on an open workflow. Every tick of a ruler and every letter goes into the store at once, so Generate
/// always takes what is on screen. The rest of the app hears of it when the finger rests: a number under way
/// redraws its own node and nothing else.
@MainActor
@Observable
final class RunEdits {
    /// The number whose ruler is open. There is one at a time.
    var open: NodeField?
    let caret = PromptCaret()
    @ObservationIgnored private var nodes: [String: NodeLive] = [:]
    @ObservationIgnored private var pause: Task<Void, Never>?

    func live(_ node: String) -> NodeLive {
        if let known = nodes[node] { return known }
        let live = NodeLive()
        nodes[node] = live
        return live
    }

    func write(_ value: NodeValue, to field: NodeField, session: String, store: AppStore) {
        guard store.updateRunInput(sessionID: session, nodeID: field.node, key: field.key, value: value) else { return }
        live(field.node).values[field.key] = value
        pause?.cancel()
        pause = Task { [weak self, weak store] in
            try? await Task.sleep(for: .milliseconds(620))
            guard !Task.isCancelled, let self, let store else { return }
            settle(store)
        }
    }

    /// Announces what was written. Also called before a change that is announced at once.
    func settle(_ store: AppStore) {
        pause?.cancel()
        pause = nil
        store.finishRunInputEditing()
        for live in nodes.values where !live.values.isEmpty { live.values = [:] }
    }
}
