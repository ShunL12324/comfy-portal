import SwiftUI

// MARK: - Tabs on the leading glass
// The drop under the chosen tab works like a lens. While it travels it comes off the glass, and the glyphs
// it passes grow in it. Folding, the chosen glyph rides into the round button and stays there.

struct PortalDockTabs: View {
    let model: PortalDockModel
    let width: CGFloat
    @State private var stage = PortalDropStage()

    var body: some View {
        let form = model.form(width: width)
        let height = PortalChrome.dockTabs
        // On the tabs nothing here follows the chosen one: the drop goes there by itself.
        let chosen = form.folded < 0.01 ? nil : model.tab
        ZStack {
            PortalDropBody(model: model, stage: stage, form: form)
                .frame(width: form.tabsWidth, height: height)
                .opacity((1 - PortalCurve.eased(form.folded, 0.35, 0.8)) * (1 - form.covered))
            ForEach(PortalShellTab.dockTabs.indices, id: \.self) { index in
                glyph(index, form: form, chosen: chosen)
            }
        }
        .frame(width: form.tabsWidth, height: height)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func glyph(_ index: Int, form: PortalDockForm, chosen: Int?) -> some View {
        let isChosen = index == chosen
        let centre = form.tabCentre(index)
        let presence = form.presence(
            of: index, chosen: chosen ?? index, chosenX: form.ride(from: form.tabCentre(chosen ?? index))
        )
        let handover = isChosen ? form.long * model.share : 0
        return PortalDropGlyph(
            model: model, stage: stage, form: form, index: index, isChosen: chosen.map { $0 == index }
        )
        .frame(width: form.slot, height: PortalChrome.dockTabs)
        .scaleEffect(isChosen ? 1 - 0.5 * handover : PortalCurve.lerp(0.7, 1, presence))
        .blur(radius: isChosen ? 0 : (1 - presence) * 5)
        .opacity(presence * (1 - form.covered) * (1 - handover))
        .position(
            x: isChosen ? PortalCurve.lerp(centre, PortalChrome.dockCompact / 2, form.folded) : centre,
            y: PortalChrome.dockTabs / 2
        )
        .zIndex(isChosen ? 1 : 0)
    }
}
