import SwiftUI

/// A check in the corner of a picture. It is drawn over the media, so it reads on any of them.
struct PortalMediaSelection: ViewModifier {
    var selecting: Bool
    var selected: Bool
    var enabled: Bool = true
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .opacity(selected ? 0.72 : enabled || !selecting ? 1 : 0.4)
            .overlay(alignment: .topTrailing) {
                ZStack {
                    Circle().fill(selected ? AnyShapeStyle(PortalTheme.signal) : AnyShapeStyle(.black.opacity(0.18)))
                    Circle().strokeBorder(selected ? PortalTheme.signal : PortalTheme.onMedia, lineWidth: 1.5)
                    PortalIcon(.check, size: .sm, color: PortalTheme.onSignal).opacity(selected ? 1 : 0)
                }
                .frame(width: 24, height: 24)
                .scaleEffect(selecting && enabled ? 1 : 0.01)
                .opacity(selecting && enabled ? 1 : 0)
                .padding(8)
                .accessibilityHidden(true)
            }
            .animation(PortalMotion.tap.animation(reduceMotion), value: selected)
            .animation(PortalMotion.capsule.animation(reduceMotion), value: selecting)
            .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
