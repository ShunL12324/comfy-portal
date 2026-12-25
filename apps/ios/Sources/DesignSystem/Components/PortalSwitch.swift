import SwiftUI

/// On and off in ink. The row around it is the button; this only shows the state.
struct PortalSwitchMark: View {
    let isOn: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Capsule()
            .fill(isOn ? PortalTheme.ink : PortalTheme.fillStrong)
            .overlay {
                if contrast == .increased { Capsule().strokeBorder(PortalTheme.ink2, lineWidth: 1) }
            }
            .overlay(alignment: isOn ? .trailing : .leading) {
                Capsule()
                    .fill(isOn && scheme == .dark ? PortalTheme.canvas : Color.white)
                    .frame(width: 31, height: 27)
                    .shadow(color: .black.opacity(0.2), radius: 3, y: 2)
                    .padding(2)
            }
            .frame(width: 52, height: 31)
            .animation(PortalMotion.pop.animation(reduceMotion), value: isOn)
            .accessibilityHidden(true)
    }
}
