import SwiftUI

// MARK: - Plate
// The one raised surface in Portal. It carries the nodes on Run; lists and settings lie on the canvas.

extension View {
    /// A plate, or the part of one that stands between others.
    func portalPlate(top: Bool = true, bottom: Bool = true) -> some View {
        let shape = PortalPlateShape(top: top, bottom: bottom)
        return background(PortalTheme.plate, in: shape)
            .overlay {
                PortalPlateEdge(shape: shape, width: 0.5)
                    .stroke(PortalTheme.plateEdge, lineWidth: 0.5)
                    .clipped()
                    .allowsHitTesting(false)
            }
    }
}

/// Round at an end of the plate, straight where the next part follows.
struct PortalPlateShape: Shape {
    var top: CGFloat
    var bottom: CGFloat

    init(top: Bool, bottom: Bool) {
        self.top = top ? PortalRadius.large : 0
        self.bottom = bottom ? PortalRadius.large : 0
    }

    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { AnimatablePair(top, bottom) }
        set { (top, bottom) = (newValue.first, newValue.second) }
    }

    func path(in rect: CGRect) -> Path {
        UnevenRoundedRectangle(
            topLeadingRadius: top, bottomLeadingRadius: bottom, bottomTrailingRadius: bottom, topTrailingRadius: top, style: .continuous
        ).path(in: rect)
    }
}

/// The line around a plate. It leaves out the sides where parts meet.
private struct PortalPlateEdge: Shape {
    var shape: PortalPlateShape
    let width: CGFloat

    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { shape.animatableData }
        set { shape.animatableData = newValue }
    }

    func path(in rect: CGRect) -> Path {
        var outer = rect.insetBy(dx: width / 2, dy: 0)
        // A straight side lies outside of the part, where it is cut away.
        let above = shape.top > 0 ? -width / 2 : 1, below = shape.bottom > 0 ? -width / 2 : 1
        outer.origin.y -= above
        outer.size.height += above + below
        return shape.path(in: outer)
    }
}

/// Parts of one plate, rows of one list.
struct PortalHairline: View {
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        Rectangle()
            .fill(PortalTheme.line)
            .frame(height: 1 / max(1, displayScale))
            .accessibilityHidden(true)
    }
}
