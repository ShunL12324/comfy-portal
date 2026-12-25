import SwiftUI

// MARK: - The dock
// Two pieces of system Liquid Glass in one container, so the system draws the neck between them as they
// part. Their frames come from `PortalDockForm`; this view puts the content of each form inside them.

struct PortalDock<Composer: View, Generate: View, Batch: View>: View {
    let model: PortalDockModel
    let width: CGFloat
    /// The round button leads back to the tabs, or to All Nodes on Run.
    let round: Round
    let onTab: (Int) -> Void
    let onAgent: () -> Void
    let onPlus: () -> Void
    /// Tells where the plus is on screen: runs that wait set off from it.
    let onPlusFrame: (CGRect) -> Void
    let composer: Composer
    let generate: Generate
    let batch: Batch

    struct Round {
        /// Nil names the tab it leads back to.
        let label: String?
        let identifier: String
        let action: () -> Void
    }

    @GestureState private var isTouching = false
    @State private var hovered: Int?

    init(
        model: PortalDockModel, width: CGFloat, round: Round,
        onTab: @escaping (Int) -> Void, onAgent: @escaping () -> Void, onPlus: @escaping () -> Void,
        onPlusFrame: @escaping (CGRect) -> Void,
        @ViewBuilder composer: () -> Composer, @ViewBuilder generate: () -> Generate, @ViewBuilder batch: () -> Batch
    ) {
        self.model = model
        self.width = width
        self.round = round
        self.onTab = onTab
        self.onAgent = onAgent
        self.onPlus = onPlus
        self.onPlusFrame = onPlusFrame
        self.composer = composer()
        self.generate = generate()
        self.batch = batch()
    }

    /// Room for the long piece beside the round button.
    private var room: CGFloat { width - PortalDockForm.budStep }

    /// The composer grows with a long draft; every other form is one line high.
    private var restingHeight: CGFloat {
        model.kind == .agent ? model.composer.resting(width: room).height : PortalChrome.dockTabs
    }

    var body: some View {
        let form = model.form(width: width)
        let sink = (PortalChrome.dockTabs - form.height) / 2
        let draft = PortalCurve.lerp(model.composer.form(width: room).height, PortalChrome.dockCompact, model.share)
        let tall = PortalCurve.lerp(form.height, draft, PortalCurve.eased(form.folded, 0.4, 1))
        ZStack(alignment: .bottomLeading) {
            GlassEffectContainer(spacing: PortalDockForm.gap) {
                ZStack(alignment: .bottomLeading) {
                    leading(form)
                        .portalLiquidGlass(in: Capsule(), interactive: false)
                    long(form, height: tall)
                        .portalLiquidGlass(
                            in: RoundedRectangle(
                                cornerRadius: min(tall, PortalCurve.lerp(PortalChrome.dockTabs, PortalChrome.dockCompact, form.folded)) / 2,
                                style: .continuous
                            ),
                            interactive: false
                        )
                        .offset(x: form.trailing.minX + model.shake.value * 10)
                    if let plus = form.plus {
                        plusGlyph(form)
                            .frame(width: plus.width, height: form.height)
                            .portalLiquidGlass(in: Capsule(), interactive: false)
                            .glassEffectTransition(.identity)
                            .offset(x: plus.minX)
                    }
                }
                .padding(.bottom, sink)
            }
            targets(form)
                .frame(width: width, height: PortalChrome.dockTabs)
        }
        .frame(width: width, height: max(restingHeight + PortalChrome.dockTabs - PortalChrome.dockCompact, PortalChrome.dockTabs), alignment: .bottomLeading)
    }

    // MARK: Glass content

    private func leading(_ form: PortalDockForm) -> some View {
        ZStack(alignment: .leading) {
            PortalDockTabs(model: model, width: width)
            if model.share > 0.001 {
                let shown = form.long * model.share
                PortalIcon(.layers, size: .lg)
                    .foregroundStyle(PortalTheme.ink)
                    .scaleEffect(PortalCurve.lerp(0.5, 1, shown))
                    .opacity(shown)
                    .frame(width: PortalChrome.dockCompact)
            }
            if form.select > 0.01 {
                batch
                    .frame(width: width, height: PortalChrome.dockTabs)
                    .opacity(PortalCurve.eased(form.select, 0.4, 1))
                    .offset(y: (1 - PortalCurve.eased(form.select, 0.3, 1)) * 12)
                    .allowsHitTesting(model.isSelecting)
            }
        }
        .frame(width: form.leading.width, height: form.height, alignment: .leading)
    }

    private func long(_ form: PortalDockForm, height: CGFloat) -> some View {
        let start = PortalDockForm.budStep, room = room
        // The composer is uncovered by the travelling seam. It is never faded in over the tabs.
        let edge = max(0, form.seam - PortalDockForm.roundSeam)
        return ZStack(alignment: .bottomLeading) {
            composer
                .frame(width: room)
                .mask {
                    if edge < 1 {
                        Rectangle()
                    } else {
                        LinearGradient(
                            stops: [
                                .init(color: .clear, location: min(1, edge / room)),
                                .init(color: .black, location: min(1, (edge + 74) / room))
                            ],
                            startPoint: .leading, endPoint: .trailing
                        )
                    }
                }
                // While the dock unfolds, the glass is not yet as tall as a long draft.
                .frame(width: room, height: height, alignment: .bottom)
                .clipped()
                .offset(x: start - form.trailing.minX + min(26, edge * 0.1))
                .opacity(form.folded > 0.04 ? (1 - form.covered) * (1 - model.share) : 0)
                .allowsHitTesting(model.kind == .agent)
                .accessibilityHidden(model.kind != .agent)
            if model.share > 0.001 {
                generate
                    .frame(width: max(0, room - PortalDockForm.budStep * form.bud), height: PortalChrome.dockCompact)
                    .offset(x: start - form.trailing.minX)
                    .opacity(model.tint.value)
                    .allowsHitTesting(model.kind == .run)
                    .accessibilityHidden(model.kind != .run)
            }
            PortalIcon(.agent, size: .lg)
                .foregroundStyle(PortalTheme.ink)
                .scaleEffect(PortalCurve.lerp(1, 0.6, PortalCurve.eased(form.folded, 0, 0.5)))
                .opacity(form.agent * (1 - PortalCurve.eased(form.select, 0, 0.4)))
                .frame(width: PortalChrome.dockTabs, height: form.height)
                .offset(x: width - PortalChrome.dockTabs - form.trailing.minX)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
        .frame(width: form.trailing.width, height: height, alignment: .bottomLeading)
    }

    private func plusGlyph(_ form: PortalDockForm) -> some View {
        let shown = PortalCurve.eased(form.bud, 0.3, 1)
        return PortalIcon(.plus, size: .lg)
            .foregroundStyle(PortalTheme.ink)
            .rotationEffect(.degrees(Double(1 - PortalCurve.clamp(form.bud)) * -90))
            .scaleEffect(PortalCurve.lerp(0.5, 1, shown))
            .opacity(shown)
    }

    // MARK: Touch and VoiceOver

    @ViewBuilder
    private func targets(_ form: PortalDockForm) -> some View {
        let open = model.kind == .tabs && !model.isSelecting
        ZStack(alignment: .leading) {
            tabTargets(form)
                .allowsHitTesting(open)
                .accessibilityHidden(!open)
            Button(action: onAgent) {
                Color.clear
                    .frame(width: PortalChrome.dockTabs, height: PortalChrome.dockTabs)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PortalDockPress())
            .accessibilityLabel("Agent")
            .accessibilityIdentifier("dock.agent")
            .accessibilityShowsLargeContentViewer { PortalLabel("Agent", glyph: .agent) }
            .offset(x: width - PortalChrome.dockTabs)
            .allowsHitTesting(open)
            .accessibilityHidden(!open)

            Button(action: round.action) {
                Color.clear
                    .frame(width: PortalChrome.dockCompact, height: PortalChrome.dockTabs)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PortalDockPress())
            .modifier(PortalDockWayBack(model: model, label: round.label))
            .accessibilityIdentifier(round.identifier)
            .allowsHitTesting(model.kind != .tabs)
            .accessibilityHidden(model.kind == .tabs)

            if model.kind == .run, model.bud.target == 1 {
                Button(action: onPlus) {
                    Color.clear
                        .frame(width: PortalChrome.dockCompact, height: PortalChrome.dockTabs)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PortalDockPress())
                .accessibilityLabel("Queue Another")
                .accessibilityIdentifier("run.queueAnother")
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { onPlusFrame($0) }
                .offset(x: width - PortalChrome.dockCompact)
            }
        }
        .frame(width: width, alignment: .leading)
    }

    private func tabTargets(_ form: PortalDockForm) -> some View {
        HStack(spacing: 0) {
            ForEach(PortalShellTab.dockTabs.indices, id: \.self) { index in
                PortalDockTab(model: model, index: index) { onTab(index) }
            }
        }
        .frame(width: form.tabsWidth, height: PortalChrome.dockTabs)
        .contentShape(Capsule())
        .gesture(
            DragGesture(minimumDistance: 0)
                .updating($isTouching) { _, state, _ in state = true }
                .onChanged { touch in
                    let slot = touch.location.x / max(form.slot, 1)
                    if model.isDragging || abs(touch.translation.width) > 6 {
                        model.drag(slot: slot, speed: touch.velocity.width / max(form.slot, 1))
                        let index = form.tab(at: touch.location.x)
                        if let hovered, hovered != index { PortalHaptics.selection() }
                        hovered = index
                    } else if touch.translation == .zero {
                        model.press(slot: slot)
                    }
                }
                .onEnded { touch in
                    hovered = nil
                    if model.isDragging {
                        onTab(model.release(
                            slot: touch.location.x / max(form.slot, 1), speed: touch.velocity.width / max(form.slot, 1)
                        ))
                    } else if abs(touch.translation.height) < PortalChrome.dockTabs {
                        onTab(form.tab(at: touch.location.x))
                    }
                }
        )
        .onChange(of: isTouching) { _, touching in
            // A gesture taken over by the system ends without telling anyone.
            if !touching { model.cancel() }
        }
    }
}

/// One tab for VoiceOver. It follows the chosen tab by itself, so the dock with its glass is not drawn for it.
private struct PortalDockTab: View {
    let model: PortalDockModel
    let index: Int
    let onTab: () -> Void

    var body: some View {
        let tab = PortalShellTab.dockTabs[index]
        Color.clear
            .contentShape(Rectangle())
            .accessibilityElement()
            .accessibilityLabel(tab.title)
            .accessibilityAddTraits(index == model.tab ? [.isButton, .isSelected] : .isButton)
            .accessibilityIdentifier("dock.\(tab.title.lowercased())")
            .accessibilityAction(.default, onTab)
            .accessibilityShowsLargeContentViewer { PortalLabel(tab.title, glyph: tab.glyph) }
    }
}

private struct PortalDockWayBack: ViewModifier {
    let model: PortalDockModel
    let label: String?

    func body(content: Content) -> some View {
        content.accessibilityLabel(label ?? "Show tabs, back to \(PortalShellTab.dockTabs[model.tab].title)")
    }
}

/// Feedback for the round pieces: the glass brightens under the finger.
private struct PortalDockPress: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background {
                Capsule()
                    .fill(PortalTheme.fillStrong)
                    .padding(PortalSpacing.xxs)
                    .scaleEffect(configuration.isPressed || reduceMotion ? 1 : 0.7)
                    .opacity(configuration.isPressed ? 1 : 0)
            }
            .animation(PortalMotion.tap.animation(reduceMotion), value: configuration.isPressed)
    }
}
