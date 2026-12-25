import SwiftUI

// MARK: - The shape of the dock
// One piece of liquid with four forms:
//
//   tabs      [ Workflows · Assets · Gallery ]   ( Agent )
//   composer  ( back )   [ Message Agent ]
//   run       ( nodes )  [ Generate ]   ( + )
//   select    [ 3 Selected · Share · Save · Delete ]
//
// Everything is worked out here from three springs, in the dock's own space: x from its left edge.

struct PortalDockForm: Equatable {
    struct Piece: Equatable {
        var minX: CGFloat
        var maxX: CGFloat
        var width: CGFloat { max(0, maxX - minX) }
        var midX: CGFloat { (minX + maxX) / 2 }
    }

    /// Air between two pieces at rest. Closer than this, the glass flows together.
    static let gap: CGFloat = 12
    /// How far two pieces overlap while the liquid is one body.
    private static let overlap: CGFloat = 64
    /// Room left of the seam for the round button, right of it for the Agent button.
    static let roundSeam = PortalChrome.dockCompact + gap / 2
    static let agentSeam = PortalChrome.dockTabs + gap / 2
    static let budStep = PortalChrome.dockCompact + gap

    let width: CGFloat
    /// 0 the tabs and Agent, 1 the round button and the long piece.
    var split: CGFloat = 0
    /// 0 Generate alone, 1 a + button has budded off its right end.
    var bud: CGFloat = 0
    /// 1 the pieces are one bar that acts on a selection.
    var select: CGFloat = 0

    var folded: CGFloat { PortalCurve.clamp(split) }
    var height: CGFloat {
        PortalCurve.lerp(PortalChrome.dockTabs, PortalChrome.dockCompact, folded)
    }

    /// Where the liquid parts. It travels from beside Agent to beside the round button.
    var seam: CGFloat {
        PortalCurve.lerp(width - Self.agentSeam, Self.roundSeam, split)
    }

    /// The pieces first run together, then pinch apart at the other end.
    var opening: CGFloat {
        let together = PortalCurve.eased(split, 0, 0.3) * (1 - PortalCurve.eased(split, 0.6, 1))
        var opening = Self.gap - (Self.gap + Self.overlap) * together
        if split > 1 { opening += (split - 1) * 90 }
        if split < 0 { opening -= split * 90 }
        return PortalCurve.lerp(opening, -Self.overlap, select)
    }

    var leading: Piece { Piece(minX: 0, maxX: seam - opening / 2) }

    var trailing: Piece {
        Piece(minX: seam + opening / 2, maxX: PortalCurve.lerp(width, width - Self.budStep, bud))
    }

    var plus: Piece? {
        bud > 0.004 ? Piece(minX: width - PortalChrome.dockCompact, maxX: width) : nil
    }

    // MARK: Tabs

    static let tabCount = 3
    /// The tab piece at rest. Tabs keep these places while the glass moves over them.
    var tabsWidth: CGFloat { width - Self.agentSeam - Self.gap / 2 }
    var slot: CGFloat { tabsWidth / CGFloat(Self.tabCount) }
    static let dropHeight: CGFloat = 54
    /// Between the drop and its slot, each side.
    static let dropInset: CGFloat = 3
    /// The ends of the drop are round. A name keeps this far from them.
    static let nameInset: CGFloat = 10
    var nameRoom: CGFloat { slot - 2 * (Self.dropInset + Self.nameInset) }

    func tabCentre(_ index: Int) -> CGFloat { (CGFloat(index) + 0.5) * slot }

    func tab(at x: CGFloat) -> Int {
        min(Self.tabCount - 1, max(0, Int((x / max(slot, 1)).rounded(.down))))
    }

    /// The chosen glyph rides ahead of the pinch into the round button.
    func ride(from x: CGFloat) -> CGFloat {
        PortalCurve.lerp(x, PortalChrome.dockCompact / 2, folded)
    }

    /// How much of an unchosen tab is left while the seam sweeps over it, or the chosen glyph passes.
    func presence(of index: Int, chosen: Int, chosenX: CGFloat) -> CGFloat {
        guard index != chosen else { return 1 }
        let centre = tabCentre(index)
        let ahead = PortalCurve.part(seam - centre, 12, 52)
        guard index < chosen, folded > 0 else { return PortalCurve.ease(ahead) }
        return PortalCurve.ease(min(ahead, PortalCurve.part(chosenX - centre, 46, 96)))
    }

    /// Labels leave first and arrive last.
    var labels: CGFloat { 1 - PortalCurve.eased(folded, 0.04, 0.3) }
    /// Glyphs sink to the middle as their labels go.
    var glyphDrop: CGFloat { PortalCurve.eased(folded, 0.05, 0.6) * 7.5 }
    /// A selection covers every form.
    var covered: CGFloat { PortalCurve.eased(select, 0, 0.5) }
    var agent: CGFloat { 1 - PortalCurve.eased(folded, 0.1, 0.42) }
    var long: CGFloat { PortalCurve.eased(folded, 0.5, 0.95) }
}

// MARK: - The shape of the drop

/// The drop under the chosen tab, in the space of the tab piece.
struct PortalDockDrop: Equatable {
    let x: CGFloat
    let width: CGFloat
    let height: CGFloat
    let lift: CGFloat

    /// Folding, it closes round the chosen glyph and rides with it.
    init(_ edges: PortalDropEdges, form: PortalDockForm) {
        let from = edges.left * form.slot + PortalDockForm.dropInset
        let to = edges.right * form.slot - PortalDockForm.dropInset
        let rest = form.slot - 2 * PortalDockForm.dropInset
        // A drop pulled long is a little thinner, as liquid would be.
        let thin = PortalCurve.clamp((to - from - rest) * 0.12, -3, 9)
        lift = PortalCurve.clamp(edges.lift)
        x = form.ride(from: (from + to) / 2)
        width = max(1, PortalCurve.lerp(to - from, 44, form.folded))
        height = PortalCurve.lerp(PortalDockForm.dropHeight - thin + lift * 7, 44, form.folded)
    }

    /// How large the lens shows a glyph it passes.
    func lens(at centre: CGFloat) -> CGFloat {
        1 + 0.15 * lift * PortalCurve.clamp(1 - abs(centre - x) / 70)
    }
}
