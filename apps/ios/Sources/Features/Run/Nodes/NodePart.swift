import SwiftUI

/// One node on the page: its name, its values, and what can be done with it. Switched off it folds to one line.
struct NodePart: View {
    let bench: NodeBench
    let face: NodeFace
    let run: NodeRun?
    let unpin: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isOpen = false

    private var workflow: WorkflowDocument { bench.workflow }
    /// A subgraph that is switched off takes its nodes with it. Only its owner can be switched on again.
    private var owner: String? { PortalBypassEngine.bypassedBy(bench.node.id, bypassed: workflow.bypassedNodeIDs) }

    var body: some View {
        let isOff = owner != nil, hasHeader = face.hasHeader
        VStack(spacing: 0) {
            if hasHeader || isOff { header(isOff: isOff) }
            blocks(isUnderHeader: hasHeader)
                .frame(height: isOff ? 0 : nil, alignment: .top)
                .clipShape(NodeFoldEdge())
                .opacity(isOff ? 0 : 1)
                .allowsHitTesting(!isOff)
                .accessibilityHidden(isOff)
        }
        .animation(PortalMotion.fold.animation(reduceMotion), value: isOff)
        .onChange(of: isOff) { _, off in if off { isOpen = false } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("run.card.\(bench.node.id)")
    }

    // MARK: Header

    private func header(isOff: Bool) -> some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 7) {
                    Text(verbatim: bench.title)
                        .portalFont(.footnote, weight: .semibold)
                        .foregroundStyle(PortalTheme.ink2)
                        .lineLimit(1)
                        .opacity(isOff ? 0.6 : 1)
                    if let run, !isOff { NodeLiveDot(run: run, node: bench.node.id) }
                }
                if isOff, let remark = NodeOff.remark(workflow, node: bench.node.id, owner: owner, classes: bench.server.classes) {
                    Text(verbatim: remark.text)
                        .portalFont(.footnote)
                        .foregroundStyle(remark.isProblem ? PortalTheme.errorText : PortalTheme.ink2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let owner { NodeEnableButton(bench: bench, owner: owner) } else {
                if isOpen { foldButton }
                Menu {
                    NodeMenu(bench: bench, hidden: face.hidden, owner: owner, unpin: unpin)
                } label: {
                    PortalIcon(.more, size: .md, color: PortalTheme.ink3)
                        .frame(width: PortalChrome.control, height: 42)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PortalPressStyle(scale: 0.86))
                .accessibilityLabel("Options for \(bench.title)")
                .accessibilityIdentifier("run.card.options.\(bench.node.id)")
            }
        }
        .padding(.leading, PortalSpacing.plate)
        .padding(.trailing, isOff ? PortalSpacing.plate : 7)
        .padding(.top, isOff ? 0 : PortalSpacing.xxs)
        .frame(minHeight: isOff ? 50 : 46)
        .contentShape(Rectangle())
        .transition(.opacity)
    }

    private var foldButton: some View {
        Button { isOpen = false } label: {
            PortalIcon(.chevronUp, size: .sm, color: PortalTheme.ink3)
                .frame(width: PortalChrome.control, height: 42)
                .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle(scale: 0.86))
        .transition(.opacity.animation(PortalMotion.crossfade))
        .accessibilityLabel("Fewer Settings")
        .accessibilityIdentifier("run.card.fewerInputs.\(bench.node.id)")
    }

    // MARK: Blocks

    private func blocks(isUnderHeader: Bool) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(face.blocks.enumerated()), id: \.element.id) { index, block in
                if index > 0, NodeFace.needsLine(between: face.blocks[index - 1], and: block) { PortalHairline().nodeMargins() }
                NodeBlockView(
                    bench: bench, block: block, title: isUnderHeader ? nil : bench.title, isNamed: face.texts > 1,
                    isUnderHeader: isUnderHeader && index == 0, isOpen: $isOpen
                )
            }
        }
        .frame(maxWidth: .infinity)
    }
}

/// Cuts a node that folds along its lower edge. The weight of a phrase may stand above the first line.
private struct NodeFoldEdge: Shape {
    func path(in rect: CGRect) -> Path {
        Path(CGRect(x: rect.minX - 60, y: rect.minY - 120, width: rect.width + 120, height: rect.height + 120))
    }
}

/// The way back for a node that is off. A subgraph is switched on as a whole.
struct NodeEnableButton: View {
    let bench: NodeBench
    let owner: String

    var body: some View {
        Button { bench.toggleBypass(owner) } label: {
            Text("Enable")
                .portalFont(.footnote, weight: .semibold)
                .foregroundStyle(PortalTheme.ink)
                .padding(.horizontal, 14)
                .frame(minHeight: PortalSpacing.xxl)
                .background(PortalTheme.fillStrong, in: Capsule())
                .padding(.vertical, 6)
                .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle())
        .accessibilityLabel(owner == bench.node.id ? "Enable \(bench.title)" : "Enable Parent Subgraph")
        .accessibilityIdentifier("run.node.enable.\(bench.node.id)")
    }
}
