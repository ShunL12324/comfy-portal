import AVFoundation
import SwiftUI
import UIKit

// MARK: - Pictures in the full screen
// One view per picture from the tile to the last zoom level, so nothing is swapped on the way. It stands where
// its place says. At rest the scroll view takes over for zooming, and only the picture takes part in that.

/// Where the viewer gets its pictures and players.
@MainActor
struct ViewerMedia {
    /// What the page below shows already. It is there in the first frame.
    let poster: (String) -> UIImage?
    /// The picture in full, nil when it cannot be read.
    let picture: (String) async -> UIImage?
    var player: (String) -> AVPlayer? = { _ in nil }
    /// A sound lies on its picture as a strip to play.
    var sound: (String) -> URL? = { _ in nil }
}

/// The picture as it is seen, asked for when a magnified one goes home.
@MainActor
final class ViewerSight {
    fileprivate weak var canvas: ViewerCanvasView?
    var frame: CGRect? { canvas?.visibleFrame }
}

struct ViewerCanvas: UIViewRepresentable {
    let model: ViewerModel
    let places: [ViewerModel.Place]
    let sight: ViewerSight
    let media: ViewerMedia
    let player: AVPlayer?
    /// Asks again for a picture that could not be read.
    let attempt: Int
    let onPicture: (String, UIImage?) -> Void
    /// A tap on the words and values under the picture.
    let onSettings: () -> Void
    let onClose: () -> Void

    func makeUIView(context: Context) -> ViewerCanvasView { ViewerCanvasView(model: model) }

    func updateUIView(_ view: ViewerCanvasView, context: Context) {
        sight.canvas = view
        view.onPicture = onPicture
        view.onClose = onClose
        view.onSettings = onSettings
        view.show(places, media: media, player: player, attempt: attempt)
    }

    static func dismantleUIView(_ view: ViewerCanvasView, coordinator: ()) { view.clear() }
}

final class ViewerCanvasView: UIView, UIGestureRecognizerDelegate {
    var onPicture: (String, UIImage?) -> Void = { _, _ in }
    var onClose: () -> Void = {}
    var onSettings: () -> Void = {}

    private let model: ViewerModel
    private var pages: [String: ViewerPageView] = [:]
    private var attempt = 0
    private let pan = UIPanGestureRecognizer()
    private let tap = UITapGestureRecognizer()
    private let doubleTap = UITapGestureRecognizer()

    init(model: ViewerModel) {
        self.model = model
        super.init(frame: .zero)
        backgroundColor = .clear
        clipsToBounds = true
        pan.addTarget(self, action: #selector(panned))
        pan.maximumNumberOfTouches = 1
        pan.delegate = self
        tap.addTarget(self, action: #selector(tapped))
        doubleTap.addTarget(self, action: #selector(doubleTapped))
        doubleTap.numberOfTapsRequired = 2
        tap.require(toFail: doubleTap)
        [pan, tap, doubleTap].forEach(addGestureRecognizer)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    private var front: ViewerPageView? { model.current.flatMap { pages[$0.id] } }

    func show(_ places: [ViewerModel.Place], media: ViewerMedia, player: AVPlayer?, attempt: Int) {
        let near = Set(places.map(\.id))
        for (id, page) in pages where !near.contains(id) {
            page.cancel()
            page.removeFromSuperview()
            pages[id] = nil
        }
        let again = attempt != self.attempt
        self.attempt = attempt
        for place in places {
            let page = pages[place.id] ?? add(place.id, media: media)
            if again { load(page, place.id, media: media) }
            if page.frame != bounds { page.frame = bounds }
            page.show(place, player: place.isCurrent ? player : nil)
            if place.isCurrent, subviews.last !== page { bringSubviewToFront(page) }
        }
    }

    func clear() {
        pages.values.forEach { $0.cancel() }
        pages = [:]
    }

    /// What is seen of the picture in front, zoomed or not.
    var visibleFrame: CGRect? { front.map { $0.picture.convert($0.picture.bounds, to: self) } }

    private func add(_ id: String, media: ViewerMedia) -> ViewerPageView {
        let page = ViewerPageView(frame: bounds)
        page.onZoom = { [weak self] zoomed in
            if self?.model.current?.id == id { self?.model.zoomed(zoomed) }
        }
        pages[id] = page
        addSubview(page)
        if let poster = media.poster(id) { page.image = poster }
        load(page, id, media: media)
        return page
    }

    private func load(_ page: ViewerPageView, _ id: String, media: ViewerMedia) {
        page.cancel()
        page.loading = Task { [weak self, weak page] in
            if let poster = page?.image { self?.onPicture(id, poster) }
            let image = await media.picture(id)
            guard !Task.isCancelled, let self, let page else { return }
            if let image { page.image = image }
            onPicture(id, image ?? page.image)
        }
    }

    // MARK: Finger

    override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        recognizer === pan ? model.canDrag && front?.isZooming != true : true
    }

    @objc private func panned() {
        let offset = pan.translation(in: self), velocity = pan.velocity(in: self)
        let size = CGSize(width: offset.x, height: offset.y)
        switch pan.state {
        case .began:
            model.grab(velocity)
            model.move(size)
        case .changed:
            model.move(size)
        case .ended:
            let before = model.index
            if model.release(size, velocity: velocity) { onClose() }
            if model.index != before || model.position.target != CGFloat(before) { PortalHaptics.selection() }
        case .cancelled, .failed:
            model.cancelDrag()
        default: break
        }
    }

    @objc private func tapped() {
        if model.showsSettings, model.settingsRect.contains(tap.location(in: self)) { onSettings() } else { model.tap() }
    }

    @objc private func doubleTapped() {
        guard model.canDrag || model.isZoomed else { return }
        if model.showsSettings { return model.tap() }
        front?.toggleZoom(at: doubleTap.location(in: self))
    }
}

// MARK: - One picture

final class ViewerPageView: UIScrollView, UIScrollViewDelegate {
    let picture = UIView()
    var onZoom: (Bool) -> Void = { _ in }
    var loading: Task<Void, Never>?

    private let still = UIImageView()
    private let film = ViewerFilmView()
    /// The shadow it has on the page it came from. It lies under the picture, which cuts off everything outside.
    private let shade = UIView()
    private var place: ViewerModel.Place?

    static let doubleTapScale: CGFloat = 2.2

    override init(frame: CGRect) {
        super.init(frame: frame)
        delegate = self
        minimumZoomScale = 1
        maximumZoomScale = 5
        contentInsetAdjustmentBehavior = .never
        showsHorizontalScrollIndicator = false
        showsVerticalScrollIndicator = false
        clipsToBounds = false
        // At rest one finger belongs to the viewer. Two may always zoom.
        panGestureRecognizer.isEnabled = false
        shade.isUserInteractionEnabled = false
        shade.layer.shadowOpacity = 0
        shade.layer.shadowColor = UIColor(PortalTheme.shadow).cgColor
        shade.layer.shadowRadius = 20
        shade.layer.shadowOffset = CGSize(width: 0, height: 12)
        picture.clipsToBounds = true
        picture.layer.cornerCurve = .continuous
        picture.isAccessibilityElement = false
        still.contentMode = .scaleAspectFill
        [still, film].forEach {
            $0.frame = picture.bounds
            $0.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            picture.addSubview($0)
        }
        addSubview(shade)
        addSubview(picture)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    var image: UIImage? {
        get { still.image }
        set { still.image = newValue }
    }

    var isMagnified: Bool { abs(zoomScale - 1) > 0.01 }

    func cancel() {
        loading?.cancel()
        loading = nil
    }

    func show(_ place: ViewerModel.Place, player: AVPlayer?) {
        film.player = player
        if alpha != place.opacity { alpha = place.opacity }
        isHidden = place.opacity < 0.01
        self.place = place
        guard !isZooming, !isZoomBouncing else { return }
        if isMagnified {
            // A magnified picture belongs to the scroll view until it goes home or out of sight.
            guard !place.isCurrent || place.opacity < 0.01 || place.radius > 0.5 else { return }
            setZoomScale(1, animated: false)
        }
        settle(place)
    }

    private static func isNear(_ a: CGRect, _ b: CGRect) -> Bool {
        max(abs(a.minX - b.minX), abs(a.minY - b.minY), abs(a.width - b.width), abs(a.height - b.height)) < 0.5
    }

    private func settle(_ place: ViewerModel.Place) {
        let rest = place.rest, isResting = place.isCurrent && Self.isNear(place.frame, rest)
        pinchGestureRecognizer?.isEnabled = isResting
        let insets = UIEdgeInsets(top: rest.minY, left: rest.minX, bottom: bounds.height - rest.maxY, right: bounds.width - rest.maxX)
        if contentInset != insets || contentSize != rest.size {
            contentInset = insets
            contentSize = rest.size
        }
        let origin = CGPoint(x: -rest.minX, y: -rest.minY)
        if contentOffset != origin { contentOffset = origin }
        picture.frame = (isResting ? rest : place.frame).offsetBy(dx: -rest.minX, dy: -rest.minY)
        picture.layer.cornerRadius = min(place.radius, min(place.frame.width, place.frame.height) / 2)
        picture.layer.borderWidth = place.edge > 0.01 ? 0.5 : 0
        picture.layer.borderColor = UIColor.white.withAlphaComponent(0.24 * place.edge).cgColor
        shade.layer.shadowOpacity = Float(place.edge)
        if place.edge > 0.01 {
            shade.frame = picture.frame
            shade.layer.shadowPath = UIBezierPath(roundedRect: shade.bounds, cornerRadius: place.radius).cgPath
        }
    }

    // MARK: Zoom

    /// The point under the finger stays under it.
    func toggleZoom(at point: CGPoint) {
        let onScreen = CGPoint(x: point.x - frame.minX, y: point.y - frame.minY)
        UIView.animate(springDuration: PortalMotion.viewerZoom.duration, bounce: PortalMotion.viewerZoom.bounce) {
            if isMagnified {
                setZoomScale(1, animated: false)
            } else {
                let scale = min(maximumZoomScale, Self.doubleTapScale)
                let spot = convert(CGPoint(x: onScreen.x + contentOffset.x, y: onScreen.y + contentOffset.y), to: picture)
                zoom(
                    to: CGRect(
                        x: spot.x - onScreen.x / scale, y: spot.y - onScreen.y / scale,
                        width: bounds.width / scale, height: bounds.height / scale
                    ),
                    animated: false
                )
            }
            recentre()
        } completion: { [weak self] _ in self?.report() }
        report()
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { picture }

    func scrollViewDidZoom(_ scrollView: UIScrollView) {
        recentre()
        report()
    }

    func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
        report()
        if !isMagnified, let place { settle(place) }
    }

    /// A picture smaller than the screen stays in the middle of its place.
    private func recentre() {
        guard let rest = place?.rest else { return }
        let size = picture.frame.size
        let free = CGSize(width: max(0, bounds.width - size.width), height: max(0, bounds.height - size.height))
        let left = PortalCurve.clamp(rest.midX - size.width / 2, 0, free.width)
        let top = PortalCurve.clamp(rest.midY - size.height / 2, 0, free.height)
        let insets = UIEdgeInsets(top: top, left: left, bottom: free.height - top, right: free.width - left)
        if contentInset != insets { contentInset = insets }
    }

    private func report() {
        let magnified = zoomScale > 1.01
        if panGestureRecognizer.isEnabled != magnified { panGestureRecognizer.isEnabled = magnified }
        onZoom(magnified)
    }
}

/// The film lies on its own still, so there is no empty frame while it loads.
private final class ViewerFilmView: UIView {
    override class var layerClass: AnyClass { AVPlayerLayer.self }

    private var screen: AVPlayerLayer? { layer as? AVPlayerLayer }
    private var ready: NSKeyValueObservation?

    var player: AVPlayer? {
        get { screen?.player }
        set {
            guard screen?.player !== newValue else { return }
            screen?.videoGravity = .resizeAspectFill
            screen?.player = newValue
            isHidden = true
            ready = newValue == nil ? nil : screen?.observe(\.isReadyForDisplay, options: [.initial, .new]) { [weak self] layer, _ in
                let isReady = layer.isReadyForDisplay
                Task { @MainActor in
                    if isReady { self?.screen?.settleFilm() }
                    self?.isHidden = !isReady
                }
            }
        }
    }
}
