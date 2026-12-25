import SwiftUI

// MARK: - Where a picture stands in the full screen
// Everything follows from the size of the screen and a few numbers between 0 and 1. A finger, a spring and a
// test read the same places, so nothing can drift apart.

struct ViewerItem: Identifiable, Equatable {
    let id: String
    let kind: MediaKind
    /// Width over height, where somebody wrote it down. Else the picture is measured when it arrives.
    var aspect: CGFloat?
    /// Results carry the settings they were made with. A file on the server does not.
    var hasSettings = false
}

struct ViewerLayout: Equatable {
    var size = CGSize.zero
    var safe = EdgeInsets()

    static let actions: CGFloat = 58
    static let actionsWidth: CGFloat = 270
    /// Between two pictures as they pass.
    static let gap: CGFloat = 18
    /// How far a finger travels to bring the settings up.
    static let reach: CGFloat = 330

    /// Wider than high: the settings stand beside the picture instead of under it.
    var isWide: Bool { size.width > size.height }
    /// A phone on its side has one row of controls and gives the picture everything else.
    var isLow: Bool { isWide && size.height < 500 }

    var barTop: CGFloat { max(PortalSpacing.sm, PortalChrome.controlsTop(safe.top)) }
    var barBottom: CGFloat { barTop + PortalChrome.control }
    /// From the edge of the screen to the actions.
    var actionsRest: CGFloat { max(PortalSpacing.md, safe.bottom - PortalSpacing.xs) }
    /// From the edge of the screen to the line of a video.
    var lineRest: CGFloat { isLow ? max(PortalSpacing.sm, safe.bottom) : actionsRest + Self.actions + 14 }

    // MARK: Pictures

    /// The room between the controls.
    private var room: CGRect {
        guard !isLow else { return CGRect(origin: .zero, size: size) }
        let top = barBottom + 6
        return CGRect(
            x: 0, y: top, width: size.width, height: max(120, size.height - top - actionsRest - Self.actions - 40)
        )
    }

    func rest(_ aspect: CGFloat) -> CGRect { Self.fit(aspect, in: room) }

    /// A picture makes room for its settings. It never grows for that.
    func aside(_ aspect: CGFloat, info height: CGFloat) -> CGRect {
        let rest = rest(aspect), top = barBottom + PortalSpacing.md
        let room = isWide
            ? CGRect(
                x: safe.leading + PortalSpacing.xl, y: top, width: max(110, infoRect(height).minX - safe.leading - 2 * PortalSpacing.xl),
                height: max(110, size.height - top - (isLow ? PortalSpacing.md : actionsRest + Self.actions + PortalSpacing.xl))
            )
            : CGRect(x: 0, y: top, width: size.width, height: max(110, size.height - height - top - 23))
        let scale = min(1, room.width / rest.width, room.height / rest.height)
        return Self.centred(CGSize(width: rest.width * scale, height: rest.height * scale), at: CGPoint(x: room.midX, y: room.midY))
    }

    /// From one picture to the next.
    var step: CGFloat { size.width + Self.gap }

    static func fit(_ aspect: CGFloat, in room: CGRect) -> CGRect {
        let aspect = aspect.isFinite && aspect > 0 ? min(12, max(1 / 12, aspect)) : 0.8
        let wide = room.height * aspect
        let size = wide > room.width
            ? CGSize(width: room.width, height: room.width / aspect)
            : CGSize(width: wide, height: room.height)
        return centred(size, at: CGPoint(x: room.midX, y: room.midY))
    }

    static func centred(_ size: CGSize, at point: CGPoint) -> CGRect {
        CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height)
    }

    static func between(_ a: CGRect, _ b: CGRect, _ t: CGFloat) -> CGRect {
        CGRect(
            x: PortalCurve.lerp(a.minX, b.minX, t), y: PortalCurve.lerp(a.minY, b.minY, t),
            width: max(1, PortalCurve.lerp(a.width, b.width, t)), height: max(1, PortalCurve.lerp(a.height, b.height, t))
        )
    }

    // MARK: Settings

    var infoWidth: CGFloat { isWide ? min(420, max(300, size.width * 0.4)) : min(560, size.width) }

    /// `height` counts from the first line to the edge of the screen.
    func infoRect(_ height: CGFloat) -> CGRect {
        if isWide {
            let top = barBottom + PortalSpacing.md
            return CGRect(x: size.width - safe.trailing - infoWidth, y: top, width: infoWidth, height: max(80, size.height - top))
        }
        return CGRect(x: (size.width - infoWidth) / 2, y: size.height - height, width: infoWidth, height: height)
    }

    /// Room the settings keep free for the actions below them.
    var infoFoot: CGFloat { isLow ? max(PortalSpacing.md, safe.bottom) : actionsRest + Self.actions + 21 }

    /// A small screen shows less of a long prompt, so the picture keeps its size.
    var promptLines: Int { size.height < 700 ? 2 : size.height < 790 ? 3 : 4 }

    // MARK: Finger

    /// Past either end the pictures follow with resistance.
    func paged(from start: CGFloat, by translation: CGFloat, count: Int) -> CGFloat {
        let next = start - translation / step, last = CGFloat(max(0, count - 1))
        if next < 0 { return next * 0.3 }
        return next > last ? last + (next - last) * 0.3 : next
    }

    /// One swipe, one picture.
    static func settled(from start: CGFloat, at position: CGFloat, velocity: CGFloat, count: Int) -> Int {
        let origin = Int(start.rounded()), aim = Int((position - velocity * 0.0008).rounded())
        return min(max(0, count - 1), max(0, min(origin + 1, max(origin - 1, aim))))
    }

    /// How much a picture is off its place under a finger, 0…1.
    static func pulled(_ offset: CGSize) -> CGFloat { PortalCurve.clamp(hypot(offset.width, offset.height) / 420) }

    static func closes(_ offset: CGSize, velocity: CGFloat) -> Bool {
        hypot(offset.width, offset.height) > 110 || velocity > 700
    }
}
