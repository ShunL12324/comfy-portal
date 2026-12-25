import SwiftUI

/// What a server is doing, as far as its marks show it.
enum PortalServerActivity: Equatable {
    case idle, busy, connecting, offline
}

/// A server you can see breathing: three slabs, a lamp on each, and its activity running along them.
struct PortalServerRack: View {
    let activity: PortalServerActivity
    var size: CGFloat = 44
    /// Servers in a list must not breathe in step.
    var seed: Double = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var phase

    /// The slabs do not fill their square. Text beside them starts closer.
    static func bearing(_ size: CGFloat) -> CGFloat { size * 7 / 44 }

    private var isOn: Bool { activity != .offline }
    private var isWorking: Bool { activity == .busy || activity == .connecting }

    var body: some View {
        let moves = isOn && !reduceMotion && phase == .active
        TimelineView(.animation(minimumInterval: isWorking ? 1.0 / 30 : 1.0 / 15, paused: !moves)) { context in
            let time = moves ? context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 10_000) : 0.4
            Canvas(opaque: false) { canvas, bounds in
                canvas.scaleBy(x: bounds.width / 44, y: bounds.height / 44)
                for slab in 0..<3 { draw(slab, at: time, in: &canvas) }
            }
        }
        .frame(width: size, height: size)
        .opacity(isOn ? 1 : 0.42)
        .animation(reduceMotion ? nil : PortalMotion.unfold.animation, value: activity)
        .accessibilityHidden(true)
    }

    private func draw(_ slab: Int, at time: Double, in canvas: inout GraphicsContext) {
        let i = Double(slab), top = 6 + i * 11.7, middle = top + 4.3
        let ink = GraphicsContext.Shading.color(PortalTheme.ink)
        canvas.stroke(
            Path(roundedRect: CGRect(x: 7, y: top, width: 30, height: 8.6), cornerRadius: 3, style: .continuous), with: ink, lineWidth: 1.75
        )

        let beat = isOn ? 0.35 + 0.65 * pow(0.5 + 0.5 * sin(time * (isWorking ? 7 : 2.2) - i * 1.1), 2) : 0.4
        canvas.fill(
            Path(ellipseIn: CGRect(x: 10.55, y: middle - 1.45, width: 2.9, height: 2.9)),
            with: .color((isWorking ? PortalTheme.signal : PortalTheme.ink).opacity(beat))
        )

        let step = time * (isWorking ? 1.5 : 0.42) + i * 0.37 + seed * 0.21
        let length = isOn ? (isWorking ? 5 + 6 * abs(sin(step * 2.6)) : 3.5 + 1.5 * sin(step * 3)) : 2
        let start = 17.5 + (isOn ? (15 - length) * (0.5 + 0.5 * sin(step * 3.1)) : 0)
        var run = Path()
        run.move(to: CGPoint(x: start, y: middle))
        run.addLine(to: CGPoint(x: start + length, y: middle))
        canvas.stroke(run, with: .color(PortalTheme.ink.opacity(isOn ? 1 : 0.5)), style: StrokeStyle(lineWidth: 1.75, lineCap: .round))
    }
}
