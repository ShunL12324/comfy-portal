import SwiftUI
import UIKit

/// Icon size tiers. Every Portal icon is one of these five sizes — nothing in between.
enum PortalIconSize: CGFloat, CaseIterable, Hashable, Sendable {
    /// 12 — inline with caption text, badges
    case xs = 12
    /// 16 — inline with body text, field icons, small buttons
    case sm = 16
    /// 20 — row leading icons, toolbar / menu items
    case md = 20
    /// 24 — tab bar, sidebar, prominent single actions
    case lg = 24
    /// 36 — empty states
    case hero = 36

    /// Stroke on the 24×24 grid. Small sizes get a slightly heavier line so they stay legible.
    var opticalStrokeWidth: CGFloat {
        switch self {
        case .xs: return 2.0
        case .sm: return 1.85
        case .md, .lg: return 1.75
        case .hero: return 1.5
        }
    }
}

/// Single strongly-typed vector icon catalog, drawn from the Expo app's icons. No SF Symbols anywhere.
enum PortalGlyph: String, CaseIterable, Hashable, Sendable {
    // MARK: - Primary Navigation & Top Chrome (8)
    case workflows
    case assets
    case agent
    case gallery
    case queue
    case settings
    case search
    case server

    // MARK: - Directional & Modal Controls (8)
    case chevronLeft
    case chevronRight
    case chevronUp
    case chevronDown
    case arrowRight
    case arrowUpRight
    case swap
    case close

    // MARK: - Core Actions (12)
    case plus
    case minus
    case more
    case check
    case selectItems
    case edit
    case trash
    case copy
    case share
    case download
    case upload
    case refresh
    /// New conversation: Agent prompt bubble with a plus in the open corner.
    case chatRestart
    /// Bottom-row primary action on Workflows: three-node branch with its own small plus.
    case workflowAdd
    /// Bottom-row primary action on Assets: picture outline with a separate upward arrow.
    case imageUpload
    case send

    // MARK: - Distinct commands and destinations
    case paste
    case duplicate
    case restore
    case reset
    case workflowCover
    case provider
    case model
    case temperature
    case prompt
    case afterReply
    case paperclip

    // MARK: - Generation & Node Workbench (12)
    case generate
    case play
    case stop
    case pause
    case pin
    case pinOff
    case bypass
    case sliders
    /// Types an exact value instead of turning it.
    case keyboard
    case layers
    case dice
    case history
    case expand

    // MARK: - Media & Files (9)
    case camera
    case video
    case audio
    case file
    case fileJson
    case folder
    case grid
    case branch
    /// Source code: `</>`, as in the Expo app's About page.
    case code

    // MARK: - System, Connection & Security (14)
    case alert
    case info
    case wifiOff
    case key
    case variable
    case shield
    case globe
    case book
    case appearance
    case chat
    case star
    case eye
    case eyeOff
}

// MARK: - Glyphs inside system chrome
// Tab bars, toolbars, menus, context menus, swipe actions and `Label`s only accept images. These render
// the same geometry into a cached template image, so the system tints it (accent when selected,
// label colour otherwise) exactly like an SF Symbol.

extension PortalGlyph {
    /// Template `Image` for system chrome: `Label("Queue") { PortalGlyph.queue.image() }`.
    func image(_ size: PortalIconSize = .md, selected: Bool = false) -> Image {
        Image(uiImage: uiImage(size, selected: selected))
            .renderingMode(.template)
    }

    func uiImage(_ size: PortalIconSize = .md, selected: Bool = false) -> UIImage {
        PortalGlyphImageCache.image(for: self, size: size, selected: selected)
    }
}

/// `Label` with a Portal glyph — use for every toolbar button, menu item and tab.
struct PortalLabel: View {
    let title: String
    let glyph: PortalGlyph
    var size: PortalIconSize = .md

    init(_ title: String, glyph: PortalGlyph, size: PortalIconSize = .md) {
        self.title = title
        self.glyph = glyph
        self.size = size
    }

    var body: some View {
        Label {
            Text(title)
        } icon: {
            glyph.image(size)
        }
    }
}

extension PortalGlyphPaths {
    /// Draws in the context's stroke and fill colours, on the 24-unit grid. Cuts clear what is under them,
    /// so the glyph is composed on its own layer.
    static func draw(_ glyph: PortalGlyph, in cg: CGContext, lineWidth: CGFloat, selected: Bool = false) {
        cg.saveGState()
        defer { cg.restoreGState() }
        cg.setLineCap(.round)
        cg.setLineJoin(.round)
        cg.beginTransparencyLayer(auxiliaryInfo: nil)
        for layer in layers(for: glyph) where layer.isShown(selected: selected) {
            cg.addPath(SVGPathParser.parse(layer.d).cgPath)
            cg.setAlpha(layer.opacity)
            cg.setBlendMode(layer.kind == .cut ? .clear : .normal)
            if let width = layer.width(lineWidth) {
                cg.setLineWidth(width)
                cg.strokePath()
            } else {
                cg.fillPath()
            }
        }
        cg.endTransparencyLayer()
    }
}

enum PortalGlyphImageCache {
    private static let lock = NSLock()
    private static var cache: [String: UIImage] = [:]

    static func image(for glyph: PortalGlyph, size: PortalIconSize, selected: Bool) -> UIImage {
        let key = "\(glyph.rawValue)-\(size.rawValue)-\(selected)"
        lock.lock()
        if let hit = cache[key] {
            lock.unlock()
            return hit
        }
        lock.unlock()

        let side = size.rawValue
        let format = UIGraphicsImageRendererFormat.preferred()
        format.opaque = false
        let rendered = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { ctx in
            let cg = ctx.cgContext
            let scale = side / 24.0
            cg.scaleBy(x: scale, y: scale)
            cg.setStrokeColor(UIColor.black.cgColor)
            cg.setFillColor(UIColor.black.cgColor)
            PortalGlyphPaths.draw(glyph, in: cg, lineWidth: size.opticalStrokeWidth, selected: selected)
        }
        let template = rendered.withRenderingMode(.alwaysTemplate)

        lock.lock()
        cache[key] = template
        lock.unlock()
        return template
    }
}
