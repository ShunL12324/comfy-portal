import SwiftUI

// MARK: - Cached SVG Path Parser (Full SVG Path Grammar: M/L/H/V/C/S/Q/T/A/Z)

enum SVGPathParser {
    private static let cacheLock = NSLock()
    private static var pathCache: [String: Path] = [:]

    static func parse(_ d: String) -> Path {
        cacheLock.lock()
        if let cached = pathCache[d] {
            cacheLock.unlock()
            return cached
        }
        cacheLock.unlock()

        let built = buildPath(d)

        cacheLock.lock()
        pathCache[d] = built
        cacheLock.unlock()
        return built
    }

    private static func buildPath(_ d: String) -> Path {
        var path = Path()
        let chars = Array(d.unicodeScalars)
        let n = chars.count
        var i = 0

        func skipSep() {
            while i < n {
                let c = chars[i]
                if c == " " || c == "\t" || c == "\n" || c == "\r" || c == "," {
                    i += 1
                } else {
                    break
                }
            }
        }

        func isCommand(_ c: UnicodeScalar) -> Bool {
            (c >= "A" && c <= "Z") || (c >= "a" && c <= "z")
        }

        func readNumber() -> Double? {
            skipSep()
            guard i < n else { return nil }
            let start = i
            if chars[i] == "+" || chars[i] == "-" { i += 1 }
            var hasDigits = false
            while i < n && chars[i] >= "0" && chars[i] <= "9" { hasDigits = true; i += 1 }
            if i < n && chars[i] == "." {
                i += 1
                while i < n && chars[i] >= "0" && chars[i] <= "9" { hasDigits = true; i += 1 }
            }
            guard hasDigits else { i = start; return nil }
            if i < n && (chars[i] == "e" || chars[i] == "E") {
                let expStart = i
                i += 1
                if i < n && (chars[i] == "+" || chars[i] == "-") { i += 1 }
                var hasExp = false
                while i < n && chars[i] >= "0" && chars[i] <= "9" { hasExp = true; i += 1 }
                if !hasExp { i = expStart }
            }
            let s = String(String.UnicodeScalarView(chars[start..<i]))
            return Double(s)
        }

        func readFlag() -> Bool? {
            skipSep()
            guard i < n else { return nil }
            if chars[i] == "0" { i += 1; return false }
            if chars[i] == "1" { i += 1; return true }
            return nil
        }

        var cx: Double = 0, cy: Double = 0
        var sx: Double = 0, sy: Double = 0
        var lastCtrlX: Double = 0, lastCtrlY: Double = 0
        var lastCmd: Character = " "
        var cmd: Character = " "

        while i < n {
            skipSep()
            guard i < n else { break }
            if isCommand(chars[i]) {
                cmd = Character(chars[i])
                i += 1
            } else if cmd == " " {
                i += 1
                continue
            }

            switch cmd {
            case "M", "m":
                guard let x = readNumber(), let y = readNumber() else { cmd = " "; continue }
                if cmd == "m" { cx += x; cy += y } else { cx = x; cy = y }
                sx = cx; sy = cy
                path.move(to: CGPoint(x: cx, y: cy))
                lastCmd = cmd
                cmd = (cmd == "m") ? "l" : "L"

            case "L", "l":
                guard let x = readNumber(), let y = readNumber() else { cmd = " "; continue }
                if cmd == "l" { cx += x; cy += y } else { cx = x; cy = y }
                path.addLine(to: CGPoint(x: cx, y: cy))
                lastCmd = cmd

            case "H", "h":
                guard let x = readNumber() else { cmd = " "; continue }
                cx = (cmd == "h") ? (cx + x) : x
                path.addLine(to: CGPoint(x: cx, y: cy))
                lastCmd = cmd

            case "V", "v":
                guard let y = readNumber() else { cmd = " "; continue }
                cy = (cmd == "v") ? (cy + y) : y
                path.addLine(to: CGPoint(x: cx, y: cy))
                lastCmd = cmd

            case "C", "c":
                guard let x1 = readNumber(), let y1 = readNumber(),
                      let x2 = readNumber(), let y2 = readNumber(),
                      let x = readNumber(), let y = readNumber() else { cmd = " "; continue }
                let rel = (cmd == "c")
                let ax1 = rel ? cx + x1 : x1, ay1 = rel ? cy + y1 : y1
                let ax2 = rel ? cx + x2 : x2, ay2 = rel ? cy + y2 : y2
                let ax = rel ? cx + x : x, ay = rel ? cy + y : y
                path.addCurve(
                    to: CGPoint(x: ax, y: ay),
                    control1: CGPoint(x: ax1, y: ay1),
                    control2: CGPoint(x: ax2, y: ay2)
                )
                lastCtrlX = ax2; lastCtrlY = ay2
                cx = ax; cy = ay
                lastCmd = cmd

            case "S", "s":
                guard let x2 = readNumber(), let y2 = readNumber(),
                      let x = readNumber(), let y = readNumber() else { cmd = " "; continue }
                let rel = (cmd == "s")
                let ax1: Double
                let ay1: Double
                if lastCmd == "C" || lastCmd == "c" || lastCmd == "S" || lastCmd == "s" {
                    ax1 = 2 * cx - lastCtrlX
                    ay1 = 2 * cy - lastCtrlY
                } else {
                    ax1 = cx; ay1 = cy
                }
                let ax2 = rel ? cx + x2 : x2, ay2 = rel ? cy + y2 : y2
                let ax = rel ? cx + x : x, ay = rel ? cy + y : y
                path.addCurve(
                    to: CGPoint(x: ax, y: ay),
                    control1: CGPoint(x: ax1, y: ay1),
                    control2: CGPoint(x: ax2, y: ay2)
                )
                lastCtrlX = ax2; lastCtrlY = ay2
                cx = ax; cy = ay
                lastCmd = cmd

            case "Q", "q":
                guard let x1 = readNumber(), let y1 = readNumber(),
                      let x = readNumber(), let y = readNumber() else { cmd = " "; continue }
                let rel = (cmd == "q")
                let ax1 = rel ? cx + x1 : x1, ay1 = rel ? cy + y1 : y1
                let ax = rel ? cx + x : x, ay = rel ? cy + y : y
                path.addQuadCurve(
                    to: CGPoint(x: ax, y: ay),
                    control: CGPoint(x: ax1, y: ay1)
                )
                lastCtrlX = ax1; lastCtrlY = ay1
                cx = ax; cy = ay
                lastCmd = cmd

            case "T", "t":
                guard let x = readNumber(), let y = readNumber() else { cmd = " "; continue }
                let rel = (cmd == "t")
                let ax1: Double
                let ay1: Double
                if lastCmd == "Q" || lastCmd == "q" || lastCmd == "T" || lastCmd == "t" {
                    ax1 = 2 * cx - lastCtrlX
                    ay1 = 2 * cy - lastCtrlY
                } else {
                    ax1 = cx; ay1 = cy
                }
                let ax = rel ? cx + x : x, ay = rel ? cy + y : y
                path.addQuadCurve(
                    to: CGPoint(x: ax, y: ay),
                    control: CGPoint(x: ax1, y: ay1)
                )
                lastCtrlX = ax1; lastCtrlY = ay1
                cx = ax; cy = ay
                lastCmd = cmd

            case "A", "a":
                guard let rxIn = readNumber(), let ryIn = readNumber(),
                      let xRot = readNumber(),
                      let largeArc = readFlag(), let sweep = readFlag(),
                      let x = readNumber(), let y = readNumber() else { cmd = " "; continue }
                let rel = (cmd == "a")
                let ax = rel ? cx + x : x
                let ay = rel ? cy + y : y
                addArc(
                    to: &path,
                    x1: cx, y1: cy,
                    x2: ax, y2: ay,
                    rxIn: abs(rxIn), ryIn: abs(ryIn),
                    phiDeg: xRot,
                    largeArc: largeArc, sweep: sweep
                )
                cx = ax; cy = ay
                lastCmd = cmd

            case "Z", "z":
                path.closeSubpath()
                cx = sx; cy = sy
                lastCmd = cmd
                cmd = " "

            default:
                cmd = " "
            }
        }
        return path
    }

    private static func addArc(
        to path: inout Path,
        x1: Double, y1: Double,
        x2: Double, y2: Double,
        rxIn: Double, ryIn: Double,
        phiDeg: Double,
        largeArc: Bool, sweep: Bool
    ) {
        if (abs(x1 - x2) < 1e-6 && abs(y1 - y2) < 1e-6) || rxIn < 1e-6 || ryIn < 1e-6 {
            path.addLine(to: CGPoint(x: x2, y: y2))
            return
        }
        let phi = phiDeg * .pi / 180.0
        let cosP = cos(phi), sinP = sin(phi)
        let dx2 = (x1 - x2) / 2.0
        let dy2 = (y1 - y2) / 2.0
        let x1p = cosP * dx2 + sinP * dy2
        let y1p = -sinP * dx2 + cosP * dy2

        var rx = rxIn, ry = ryIn
        let lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry)
        if lam > 1.0 {
            let s = sqrt(lam)
            rx *= s; ry *= s
        }

        let num = max(0.0, rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p)
        let den = rx * rx * y1p * y1p + ry * ry * x1p * x1p
        let coef = (largeArc == sweep ? -1.0 : 1.0) * (den > 1e-12 ? sqrt(num / den) : 0.0)
        let cxp = coef * (rx * y1p / ry)
        let cyp = coef * (-ry * x1p / rx)

        let midX = (x1 + x2) / 2.0, midY = (y1 + y2) / 2.0
        let acx = cosP * cxp - sinP * cyp + midX
        let acy = sinP * cxp + cosP * cyp + midY

        func angle(_ ux: Double, _ uy: Double, _ vx: Double, _ vy: Double) -> Double {
            let dot = ux * vx + uy * vy
            let mag = sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy))
            let ratio = max(-1.0, min(1.0, mag > 1e-12 ? dot / mag : 1.0))
            let a = acos(ratio)
            return (ux * vy - uy * vx) < 0 ? -a : a
        }

        let ux = (x1p - cxp) / rx, uy = (y1p - cyp) / ry
        let vx = (-x1p - cxp) / rx, vy = (-y1p - cyp) / ry
        let theta1 = angle(1, 0, ux, uy)
        var dTheta = angle(ux, uy, vx, vy)
        if !sweep && dTheta > 0 { dTheta -= 2 * .pi }
        if sweep && dTheta < 0 { dTheta += 2 * .pi }

        let segs = max(1, Int(ceil(abs(dTheta) / (.pi / 2.0))))
        let delta = dTheta / Double(segs)
        let alpha = 4.0 / 3.0 * tan(delta / 4.0)

        for k in 0..<segs {
            let t1 = theta1 + Double(k) * delta
            let t2 = t1 + delta
            let cos1 = cos(t1), sin1 = sin(t1)
            let cos2 = cos(t2), sin2 = sin(t2)

            let e1x = cos1 - alpha * sin1, e1y = sin1 + alpha * cos1
            let e2x = cos2 + alpha * sin2, e2y = sin2 - alpha * cos2

            func mapPt(_ px: Double, _ py: Double) -> CGPoint {
                let sx = rx * px, sy = ry * py
                return CGPoint(
                    x: cosP * sx - sinP * sy + acx,
                    y: sinP * sx + cosP * sy + acy
                )
            }
            path.addCurve(to: mapPt(cos2, sin2), control1: mapPt(e1x, e1y), control2: mapPt(e2x, e2y))
        }
    }
}

// MARK: - PortalIcon

/// A Portal glyph drawn on the 24-unit grid for custom content. Sizes and strokes follow `PortalIconSize`.
/// With no `color` it draws in the current foreground style, so it follows `.foregroundStyle`, button tint
/// and disabled dimming like text does. In system chrome use `PortalLabel` / `glyph.image()` instead.
struct PortalIcon: View {
    let glyph: PortalGlyph
    var size: PortalIconSize = .md
    var color: Color? = nil
    var isSelected: Bool = false
    var scalesWithDynamicType: Bool = false
    /// A heavier or lighter line on the same grid. Nil keeps the optical weight of the size.
    var stroke: CGFloat? = nil

    @ScaledMetric(relativeTo: .body) private var dynamicScaleBase: CGFloat = 100

    init(
        _ glyph: PortalGlyph,
        size: PortalIconSize = .md,
        color: Color? = nil,
        isSelected: Bool = false,
        scalesWithDynamicType: Bool = false,
        stroke: CGFloat? = nil
    ) {
        self.glyph = glyph
        self.size = size
        self.color = color
        self.isSelected = isSelected
        self.scalesWithDynamicType = scalesWithDynamicType
        self.stroke = stroke
    }

    private var effectiveSize: CGFloat {
        guard scalesWithDynamicType else { return size.rawValue }
        let factor = min(1.45, max(0.92, dynamicScaleBase / 100.0))
        return (size.rawValue * factor).rounded()
    }

    var body: some View {
        Canvas { ctx, canvasSize in
            let scale = min(canvasSize.width, canvasSize.height) / 24.0
            let ox = (canvasSize.width - 24.0 * scale) / 2.0
            let oy = (canvasSize.height - 24.0 * scale) / 2.0
            let baseStroke = stroke ?? size.opticalStrokeWidth
            let shading: GraphicsContext.Shading = color.map { .color($0) } ?? .foreground

            ctx.translateBy(x: ox, y: oy)
            ctx.scaleBy(x: scale, y: scale)
            // Its own layer: a cut clears the glyph, never what is behind it.
            ctx.drawLayer { art in
                for layer in PortalGlyphPaths.layers(for: glyph) where layer.isShown(selected: isSelected) {
                    let path = SVGPathParser.parse(layer.d)
                    art.opacity = layer.opacity
                    art.blendMode = layer.kind == .cut ? .clear : .normal
                    if let width = layer.width(baseStroke) {
                        art.stroke(path, with: shading, style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round))
                    } else {
                        art.fill(path, with: shading)
                    }
                }
            }
        }
        .frame(width: effectiveSize, height: effectiveSize)
        .accessibilityHidden(true)
    }
}
