import SwiftUI
import UIKit

// MARK: - Covers
// Actual media is the cover. Without media, the same frame shows a plate and one centred workflow glyph.

/// Neutral cover for a workflow or work that has no media yet: a plate and one quiet 36-pt glyph, centred.
struct PortalCoverPlaceholder: View {
    var glyph: PortalGlyph = .workflows

    var body: some View {
        PortalTheme.plate
            .overlay {
                PortalIcon(glyph, size: .hero, color: PortalTheme.ink3)
            }
            .accessibilityHidden(true)
    }

    /// The same placeholder as an image, for UIKit image views and cover flights. 4:5, and the glyph is
    /// 12 % of the width, so on a 300-pt hero card it matches the 36-pt SwiftUI glyph.
    static func uiImage(colorScheme: ColorScheme = .dark) -> UIImage {
        let key = colorScheme == .light ? "light" : "dark"
        lock.lock()
        if let hit = cache[key] {
            lock.unlock()
            return hit
        }
        lock.unlock()

        let traits = UITraitCollection(userInterfaceStyle: colorScheme == .light ? .light : .dark)
        let ground = PortalTheme.canvasUIColor.resolvedColor(with: traits)
        let fill = PortalTheme.plateUIColor.resolvedColor(with: traits)
        let ink = UIColor.tertiaryLabel.resolvedColor(with: traits)
        let size = CGSize(width: 640, height: 800)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true

        let image = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
            for colour in [ground, fill] {
                colour.setFill()
                ctx.fill(CGRect(origin: .zero, size: size), blendMode: .normal)
            }

            let side = size.width * 0.12
            let cg = ctx.cgContext
            cg.translateBy(x: (size.width - side) / 2, y: (size.height - side) / 2)
            cg.scaleBy(x: side / 24, y: side / 24)
            cg.setStrokeColor(ink.cgColor)
            cg.setFillColor(ink.cgColor)
            PortalGlyphPaths.draw(.workflows, in: cg, lineWidth: PortalIconSize.hero.opticalStrokeWidth)
        }

        lock.lock()
        cache[key] = image
        lock.unlock()
        return image
    }

    private static let lock = NSLock()
    private static var cache: [String: UIImage] = [:]
}
