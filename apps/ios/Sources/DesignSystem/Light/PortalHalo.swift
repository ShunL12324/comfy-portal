import SwiftUI
import UIKit

// MARK: - The light in the room
// One canvas lies behind every page. Four soft pools of light take their colours from the work in view: the
// last opened cover on Workflows, the newest result in Gallery, the picture under your finger on Run. It
// never restarts when a page changes, and it follows a swipe between two results.

@MainActor
final class PortalHalo {
    /// Resting strength per page. The light steps back where there is more to read.
    enum Level {
        static let home: CGFloat = 1
        static let assets: CGFloat = 0.5
        static let gallery: CGFloat = 0.7
        static let agent: CGFloat = 0.55
        static let run: CGFloat = 1
    }

    private var from = PortalPalette.neutral
    private var to = PortalPalette.neutral
    private let mix = PortalSpringValue(1, PortalMotion.light)
    /// A launch opens in the dark and the light comes up once.
    private let level = PortalSpringValue(0, PortalMotion.dawn)
    private var isLit = false
    private var isAwake = false
    private var request: Task<Void, Never>?
    private var requested: URL?
    fileprivate weak var view: PortalHaloUIView? {
        didSet { paint() }
    }

    init() {
        mix.onChange = { [weak self] _ in self?.paint() }
        level.onChange = { [weak self] _ in self?.paint() }
    }

    /// The colours on screen right now, also in the middle of a change.
    var current: PortalPalette { from.mixed(with: to, Double(PortalCurve.clamp(mix.value))) }

    func show(_ palette: PortalPalette) {
        guard isLit else {
            // The first light of a launch does not travel from grey.
            isLit = true
            from = palette
            to = palette
            mix.set(1)
            paint()
            return
        }
        guard palette != to || mix.target != 1 else { return }
        from = current
        to = palette
        mix.set(0)
        mix.to(1, PortalMotion.light)
    }

    /// Reads the colours of a file if needed, then shows them. The newest request wins.
    func show(url: URL?) {
        requested = url
        request?.cancel()
        guard let url else { return show(.neutral) }
        if let known = PortalPalette.cached(for: url) { return show(known) }
        request = Task { [weak self] in
            let palette = await PortalPalette.of(url)
            guard let self, !Task.isCancelled, self.requested == url else { return }
            self.show(palette ?? .neutral)
        }
    }

    /// The light follows the finger between two works.
    func follow(_ a: PortalPalette, _ b: PortalPalette, _ t: CGFloat) {
        request?.cancel()
        requested = nil
        isLit = true
        from = a
        to = b
        mix.set(PortalCurve.clamp(t))
        paint()
    }

    func dim(to value: CGFloat, animated: Bool = true) {
        guard isAwake else {
            isAwake = true
            level.to(value, PortalMotion.dawn)
            return
        }
        if animated { level.to(value, PortalMotion.lightLevel) } else { level.set(value) }
    }

    fileprivate func paint() {
        view?.paint(current, level: level.value)
    }
}

/// Four radial gradients drawn by Core Animation. Their slow drift runs in the render server at a low rate,
/// so an idle page costs the app nothing.
final class PortalHaloUIView: UIView {
    private struct Pool {
        let x: CGFloat
        let y: CGFloat
        let radius: CGFloat
        let light: CGFloat
        let dark: CGFloat
    }

    private static let pools = [
        Pool(x: 0.10, y: 0.06, radius: 0.74, light: 1, dark: 0.74),
        Pool(x: 0.94, y: 0.20, radius: 0.66, light: 0.92, dark: 0.60),
        Pool(x: 0.36, y: 0.46, radius: 0.72, light: 0.74, dark: 0.40),
        Pool(x: 0.92, y: 0.74, radius: 0.62, light: 0.56, dark: 0.26)
    ]
    private static let stops = (0...8).map { NSNumber(value: Double($0) / 8) }
    private static let falloff = (0...8).map { 1 - PortalCurve.ease(CGFloat($0) / 8) }

    private let gradients = PortalHaloUIView.pools.map { _ in CAGradientLayer() }
    private var painted: (palette: PortalPalette, level: CGFloat) = (.neutral, 1)

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        clipsToBounds = true
        backgroundColor = PortalTheme.canvasUIColor
        for gradient in gradients {
            gradient.type = .radial
            gradient.startPoint = CGPoint(x: 0.5, y: 0.5)
            gradient.endPoint = CGPoint(x: 1, y: 1)
            gradient.locations = Self.stops
            // A transaction of its own would commit on every step of a spring and wait there for SwiftUI's renderer.
            gradient.actions = ["colors": NSNull(), "bounds": NSNull(), "position": NSNull()]
            layer.addSublayer(gradient)
        }
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) {
            (view: PortalHaloUIView, _: UITraitCollection) in
            view.paint(view.painted.palette, level: view.painted.level)
        }
        NotificationCenter.default.addObserver(
            self, selector: #selector(drift), name: UIApplication.didBecomeActiveNotification, object: nil
        )
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        // On a wide window the pools keep a phone's proportion and spread out.
        let reach = min(bounds.width, 560) * 1.12
        for (pool, gradient) in zip(Self.pools, gradients) {
            let radius = pool.radius * 1.45 * reach
            gradient.bounds = CGRect(x: 0, y: 0, width: radius * 2, height: radius * 2)
            gradient.position = CGPoint(x: pool.x * bounds.width, y: pool.y * bounds.height)
        }
        drift()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        drift()
    }

    func paint(_ palette: PortalPalette, level: CGFloat) {
        painted = (palette, level)
        let dark = traitCollection.userInterfaceStyle == .dark
        let calm: CGFloat = traitCollection.accessibilityContrast == .high ? 0.45 : 1
        let tones = palette.room(dark: dark)
        for (index, gradient) in gradients.enumerated() {
            let pool = Self.pools[index]
            let strength = level * calm * (dark ? pool.dark : pool.light)
            let colour = tones[index].uiColor
            gradient.colors = Self.falloff.map { colour.withAlphaComponent(strength * $0).cgColor }
        }
    }

    /// The pools wander by a tenth of the width in about a minute.
    @objc private func drift() {
        gradients.forEach { $0.removeAllAnimations() }
        guard window != nil, bounds.width > 0, !UIAccessibility.isReduceMotionEnabled,
              !ProcessInfo.processInfo.isLowPowerModeEnabled else { return }
        for (index, gradient) in gradients.enumerated() {
            func wander(_ axis: String, _ reach: CGFloat, _ half: Double, _ phase: Double) {
                let motion = CABasicAnimation(keyPath: "position.\(axis)")
                motion.fromValue = -reach
                motion.toValue = reach
                motion.isAdditive = true
                motion.duration = half
                motion.autoreverses = true
                motion.repeatCount = .infinity
                motion.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
                motion.timeOffset = phase
                motion.preferredFrameRateRange = CAFrameRateRange(minimum: 8, maximum: 15, preferred: 10)
                gradient.add(motion, forKey: "drift.\(axis)")
            }
            wander("x", bounds.width * 0.08, 28, Double(index) * 11)
            wander("y", bounds.height * 0.04, 35, Double(index) * 17)
        }
    }
}

/// The ground of the app: the canvas colour, the light, and a grain so fine that it only keeps the wide
/// gradients from banding.
struct PortalHaloCanvas: View {
    let halo: PortalHalo
    var body: some View {
        Host(halo: halo)
            .overlay {
                Rectangle()
                    .fill(ImagePaint(image: Self.grain, scale: 1 / 3))
                    .opacity(0.5)
            }
            .ignoresSafeArea()
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    private struct Host: UIViewRepresentable {
        let halo: PortalHalo

        func makeUIView(context: Context) -> PortalHaloUIView {
            let view = PortalHaloUIView()
            halo.view = view
            return view
        }

        func updateUIView(_ view: PortalHaloUIView, context: Context) {
            if halo.view !== view { halo.view = view }
        }
    }

    /// 192 pixels of even noise, half black and half white, at a few percent.
    private static let grain: Image = {
        let side = 192
        var state: UInt32 = 7
        var bytes = [UInt8](repeating: 0, count: side * side * 4)
        for i in stride(from: 0, to: bytes.count, by: 4) {
            state = state &* 1_664_525 &+ 1_013_904_223
            let noise = Int((state >> 16) & 0xFF) - 128
            let alpha = UInt8(min(255, abs(noise) / 11))
            let tone: UInt8 = noise > 0 ? alpha : 0
            bytes[i] = tone
            bytes[i + 1] = tone
            bytes[i + 2] = tone
            bytes[i + 3] = alpha
        }
        let image = bytes.withUnsafeMutableBytes { buffer -> CGImage? in
            guard let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
            return CGContext(
                data: buffer.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            )?.makeImage()
        }
        guard let image else { return Image(uiImage: UIImage()) }
        return Image(decorative: image, scale: 1)
    }()
}
