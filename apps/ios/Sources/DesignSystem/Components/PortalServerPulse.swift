import SwiftUI

/// The mark of a server, the same everywhere one appears: four bars that breathe while it is reachable,
/// dance in the signal colour while it works, and lie flat when it is gone.
struct PortalServerPulse: View {
    let activity: PortalServerActivity
    /// Servers in a list must not breathe in step.
    var seed: Double = 0
    /// On a button it takes the colour of the words.
    var tint: Color?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var phase

    private static let rest: [Double] = [0.42, 0.78, 0.58, 0.34]

    var body: some View {
        let moves = activity != .offline && !reduceMotion && phase == .active
        TimelineView(.animation(minimumInterval: activity == .busy ? 1.0 / 30 : 1.0 / 12, paused: !moves)) { context in
            let time = context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 10_000)
            HStack(spacing: 2) {
                ForEach(0..<4, id: \.self) { bar in
                    Capsule()
                        .frame(width: 2.5, height: 14)
                        .scaleEffect(y: level(bar, at: moves ? time : 0))
                }
            }
            .animation(reduceMotion ? nil : PortalMotion.unfold.animation, value: activity)
        }
        .foregroundStyle(tint ?? (activity == .busy ? PortalTheme.signal : PortalTheme.ink))
        .opacity(activity == .offline ? 0.4 : 1)
        .frame(width: 16, height: 14)
        .accessibilityHidden(true)
    }

    private func level(_ bar: Int, at time: Double) -> CGFloat {
        let i = Double(bar)
        switch activity {
        case .offline: return 0.18
        case .busy: return CGFloat(0.42 + 0.5 * abs(sin(time * (4.1 + i * 0.9) + i * 1.9 + seed)))
        case .idle, .connecting: return CGFloat(Self.rest[bar] + 0.09 * sin(time * 1.5 + i * 1.4 + seed))
        }
    }
}
