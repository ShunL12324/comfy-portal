import SwiftUI
import UIKit

// MARK: - The drop, drawn by Core Animation
// From tab to tab only the drop moves. Its whole way is worked out as it sets off and played outside the app.
// Drawn by SwiftUI, every frame of it drew the dock and its glass again.

/// Hands the moves of the drop to the layers that show them: the drop itself and the glyphs under it.
@MainActor
final class PortalDropStage {
    private let parts = NSHashTable<PortalDropPart>.weakObjects()
    private weak var model: PortalDockModel?
    private var form = PortalDockForm(width: 0)
    /// A part that came after the last move does not know yet where the drop is.
    private var hasNewPart = false

    fileprivate func add(_ part: PortalDropPart, of model: PortalDockModel) {
        parts.add(part)
        hasNewPart = true
        self.model = model
        model.onDrop = { [weak self] in self?.show($0) }
    }

    /// The dock got another width, or it folds. Anything else leaves the drop on its way.
    fileprivate func fit(_ form: PortalDockForm) {
        guard let model, hasNewPart || form.slot != self.form.slot || form.folded != self.form.folded else { return }
        hasNewPart = false
        self.form = form
        show(.at(model.edges))
    }

    private func show(_ move: PortalDropMove) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        switch move {
        case .at(let edges):
            let drop = PortalDockDrop(edges, form: form)
            for part in parts.allObjects { part.show(drop, film: nil) }
        case .along(let course):
            let film = PortalDropFilm(course.map { PortalDockDrop($0, form: form) })
            guard let rest = film.drops.last else { return }
            for part in parts.allObjects { part.show(rest, film: film) }
        }
    }
}

/// One way of the drop as animations. The parts share them.
@MainActor
private final class PortalDropFilm {
    let drops: [PortalDockDrop]
    private var capsules: [CGFloat: [CAKeyframeAnimation]] = [:]

    init(_ drops: [PortalDockDrop]) { self.drops = drops }

    func track(_ keyPath: String, _ value: (PortalDockDrop) -> Any) -> CAKeyframeAnimation {
        let track = CAKeyframeAnimation(keyPath: keyPath)
        track.values = drops.map(value)
        track.duration = Double(max(1, drops.count - 1)) * PortalDockModel.dropStep
        track.preferredFrameRateRange = CAFrameRateRange(minimum: 80, maximum: 120, preferred: 120)
        return track
    }

    func capsule(outset: CGFloat) -> [CAKeyframeAnimation] {
        if let known = capsules[outset] { return known }
        let tracks = [
            track("position.x") { $0.x },
            track("bounds.size") { DropCapsule.size($0, outset) },
            track("cornerRadius") { DropCapsule.size($0, outset).height / 2 }
        ]
        capsules[outset] = tracks
        return tracks
    }
}

/// A layer round the drop, larger or smaller by the same length on every side.
@MainActor
private struct DropCapsule {
    let layer: CALayer
    let outset: CGFloat

    static func size(_ drop: PortalDockDrop, _ outset: CGFloat) -> CGSize {
        CGSize(width: max(0, drop.width + 2 * outset), height: max(0, drop.height + 2 * outset))
    }

    func show(_ drop: PortalDockDrop, film: PortalDropFilm?) {
        let size = Self.size(drop, outset)
        layer.position = CGPoint(x: drop.x, y: PortalChrome.dockTabs / 2)
        layer.bounds.size = size
        layer.cornerRadius = size.height / 2
        layer.play(film?.capsule(outset: outset))
    }
}

private extension CALayer {
    /// Starts these animations in place of the ones before. Nil leaves the layer where it is.
    func play(_ tracks: [CAKeyframeAnimation]?) {
        removeAllAnimations()
        for track in tracks ?? [] { add(track, forKey: track.keyPath) }
    }
}

/// A view with layers that move with the drop.
class PortalDropPart: UIView {
    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        // The dock names its tabs for VoiceOver itself.
        accessibilityElementsHidden = true
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Puts the layers where the drop is, or comes to rest, and lets the film play on the way there.
    fileprivate func show(_ drop: PortalDockDrop, film: PortalDropFilm?) {}
}

// MARK: - The drop itself

/// A film on the glass. Off the glass it catches the light on its rim.
struct PortalDropBody: UIViewRepresentable {
    let model: PortalDockModel
    let stage: PortalDropStage
    let form: PortalDockForm

    func makeUIView(context: Context) -> PortalDropBodyView {
        let view = PortalDropBodyView()
        stage.add(view, of: model)
        return view
    }

    func updateUIView(_ view: PortalDropBodyView, context: Context) {
        view.fill = PortalTheme.fillStrong.resolve(in: context.environment).cgColor
        stage.fit(form)
    }
}

final class PortalDropBodyView: PortalDropPart {
    private let body = DropCapsule(layer: CALayer(), outset: 0)
    private let light = DropCapsule(layer: CAGradientLayer(), outset: 0)
    private let line = DropCapsule(layer: CALayer(), outset: 0)
    private let rim = CALayer()

    var fill: CGColor? {
        didSet { body.layer.backgroundColor = fill }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        let gradient = light.layer as? CAGradientLayer
        gradient?.colors = [0.55, 0.08, 0.22].map { UIColor.white.withAlphaComponent($0).cgColor }
        line.layer.borderWidth = 1
        line.layer.borderColor = UIColor.black.cgColor
        let mask = CALayer()
        mask.addSublayer(line.layer)
        rim.mask = mask
        rim.addSublayer(light.layer)
        layer.addSublayer(body.layer)
        layer.addSublayer(rim)
    }

    override fileprivate func show(_ drop: PortalDockDrop, film: PortalDropFilm?) {
        for capsule in [body, light, line] { capsule.show(drop, film: film) }
        rim.opacity = Float(drop.lift)
        rim.play(film.map { [$0.track("opacity") { $0.lift }] })
    }
}

// MARK: - A glyph under it

/// The glyph of one tab: quiet beside the drop, strong and a little larger inside it.
struct PortalDropGlyph: UIViewRepresentable {
    let model: PortalDockModel
    let stage: PortalDropStage
    let form: PortalDockForm
    let index: Int
    /// Nil on the tabs, where the drop sorts the glyphs. Folded, the chosen one is strong and the rest quiet.
    let isChosen: Bool?

    func makeUIView(context: Context) -> PortalDropGlyphView {
        let view = PortalDropGlyphView(PortalShellTab.dockTabs[index])
        stage.add(view, of: model)
        return view
    }

    func updateUIView(_ view: PortalDropGlyphView, context: Context) {
        let environment = context.environment
        view.dress(
            ink: PortalTheme.ink.resolve(in: environment).cgColor, quiet: PortalTheme.ink2.resolve(in: environment).cgColor,
            font: environment.dynamicTypeSize.isAccessibilitySize ? nil : PortalDockNames.font(
                Font.caption2.weight(.semibold).resolve(in: environment.fontResolutionContext).ctFont, room: form.nameRoom
            ),
            scale: environment.displayScale
        )
        view.fit(form, index: index, isChosen: isChosen)
        stage.fit(form)
    }
}

/// The names stand in the drop, so they are all as large as the longest of them can be there: the text size of the
/// phone, or a little less on a narrow one.
@MainActor
enum PortalDockNames {
    private static let smallest: CGFloat = 10
    private static var last: (wanted: CTFont, room: CGFloat, font: CTFont)?

    static func font(_ wanted: CTFont, room: CGFloat) -> CTFont {
        if let last, last.room == room, CFEqual(last.wanted, wanted) { return last.font }
        var font = wanted
        // Small type is set wider, so the size does not follow from the width.
        while width(in: font) > room, CTFontGetSize(font) > smallest {
            font = CTFontCreateCopyWithAttributes(font, max(smallest, CTFontGetSize(font) - 0.5), nil, nil)
        }
        last = (wanted, room, font)
        return font
    }

    /// Of the longest name.
    static func width(in font: CTFont) -> CGFloat {
        PortalShellTab.dockTabs.map { ($0.title as NSString).size(withAttributes: [.font: font as UIFont]).width }.max() ?? 0
    }
}

final class PortalDropGlyphView: PortalDropPart {
    /// So wide a border that it covers the row: what it leaves open is the drop.
    private static let surround: CGFloat = 400

    private let quiet: Face
    private let strong: Face
    private let lens = DropCapsule(layer: CALayer(), outset: -1)
    private let around = DropCapsule(layer: CALayer(), outset: surround - 1)
    private let lensMask = CALayer()
    private let aroundMask = CALayer()
    private let glass = UIView()
    private var centre: CGFloat = 0

    init(_ tab: PortalShellTab) {
        quiet = Face(tab, stroke: PortalIconSize.lg.opticalStrokeWidth)
        strong = Face(tab, stroke: 2)
        super.init(frame: .zero)
        lens.layer.backgroundColor = UIColor.black.cgColor
        around.layer.borderColor = UIColor.black.cgColor
        around.layer.borderWidth = Self.surround
        lensMask.addSublayer(lens.layer)
        aroundMask.addSublayer(around.layer)
        glass.addSubview(strong)
        addSubview(quiet)
        addSubview(glass)
    }

    func dress(ink: CGColor, quiet tone: CGColor, font: CTFont?, scale: CGFloat) {
        strong.dress(color: ink, font: font, scale: scale)
        quiet.dress(color: tone, font: font, scale: scale)
    }

    func fit(_ form: PortalDockForm, index: Int, isChosen: Bool?) {
        let size = CGSize(width: form.slot, height: PortalChrome.dockTabs)
        centre = form.tabCentre(index)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        glass.frame = CGRect(origin: .zero, size: size)
        for face in [quiet, strong] { face.fit(size, sink: form.glyphDrop, labels: form.labels) }
        // The drop is measured in the row, this view shows one slot of it.
        for mask in [lensMask, aroundMask] { mask.position = CGPoint(x: size.width / 2 - centre, y: 0) }
        glass.layer.mask = isChosen == nil ? lensMask : nil
        quiet.layer.mask = isChosen == nil ? aroundMask : nil
        glass.isHidden = isChosen == false
        quiet.isHidden = isChosen == true
        CATransaction.commit()
    }

    override fileprivate func show(_ drop: PortalDockDrop, film: PortalDropFilm?) {
        lens.show(drop, film: film)
        around.show(drop, film: film)
        let centre = centre, scale = drop.lens(at: centre)
        strong.layer.transform = CATransform3DMakeScale(scale, scale, 1)
        strong.layer.play(film.map { [$0.track("transform.scale") { $0.lens(at: centre) }] })
    }
}

/// Glyph and label in one colour.
private final class Face: UIView {
    private let glyph: PortalGlyph
    private let stroke: CGFloat
    private let icon = CALayer()
    private let label = UILabel()
    private var color: CGColor?
    private var scale: CGFloat = 0
    private var hasLabel = true

    init(_ tab: PortalShellTab, stroke: CGFloat) {
        glyph = tab.glyph
        self.stroke = stroke
        super.init(frame: .zero)
        layer.addSublayer(icon)
        label.text = tab.title
        label.textAlignment = .center
        addSubview(label)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func dress(color: CGColor, font: CTFont?, scale: CGFloat) {
        hasLabel = font != nil
        label.isHidden = !hasLabel
        if let font { label.font = font as UIFont }
        guard color != self.color || scale != self.scale else { return }
        self.color = color
        self.scale = scale
        label.textColor = UIColor(cgColor: color)
        icon.contentsScale = scale
        icon.contents = picture(color)
    }

    private func picture(_ color: CGColor) -> CGImage? {
        let side = PortalIconSize.lg.rawValue
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        format.opaque = false
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { context in
            let cg = context.cgContext
            cg.scaleBy(x: side / 24, y: side / 24)
            cg.setStrokeColor(color)
            cg.setFillColor(color)
            PortalGlyphPaths.draw(glyph, in: cg, lineWidth: stroke)
        }.cgImage
    }

    /// Placed by centre and size: the lens scales this view.
    func fit(_ size: CGSize, sink: CGFloat, labels: CGFloat) {
        let side = PortalIconSize.lg.rawValue
        bounds.size = size
        center = CGPoint(x: size.width / 2, y: size.height / 2)
        let words = hasLabel ? label.intrinsicContentSize.height : 0
        let top = (size.height - side - (hasLabel ? 2 + words : 0)) / 2
        icon.frame = CGRect(x: (size.width - side) / 2, y: top + (hasLabel ? sink : 0), width: side, height: side)
        label.frame = CGRect(x: 0, y: top + side + 2, width: size.width, height: words)
        label.alpha = labels
    }
}
