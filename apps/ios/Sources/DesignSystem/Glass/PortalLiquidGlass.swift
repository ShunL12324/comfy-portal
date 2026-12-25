import SwiftUI

// MARK: - Liquid Glass (system only)
// Sheets and menus get their glass from the system. Our own glass is only for controls that float over the
// light or over media: the top controls, the dock, Generate, the viewer. Neighbours share a
// `GlassEffectContainer` so they blend and part like drops.
// Never put a fill, stroke or shadow under or over glass, and never put glass on glass.

extension View {
    /// System Liquid Glass in a shape, for a custom floating control.
    func portalLiquidGlass<S: Shape>(
        in shape: S = Capsule(),
        interactive: Bool = true,
        tint: Color? = nil
    ) -> some View {
        var glass: Glass = .regular
        if let tint { glass = glass.tint(tint) }
        if interactive { glass = glass.interactive() }
        return glassEffect(glass, in: shape)
    }
}
