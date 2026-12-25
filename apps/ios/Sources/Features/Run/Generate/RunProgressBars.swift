import SwiftUI

/// Two levels: the whole run above, the node at work below.
struct RunProgressBars: View {
    let run: RunProgress
    /// Another run, or another node, starts its bar anew.
    let id: String
    @State private var reached: CGFloat = 0

    var body: some View {
        VStack(spacing: 6) {
            RunBar(share: reached, height: 5, color: PortalTheme.signal)
            ZStack {
                if let part = run.part {
                    RunBar(share: part, height: 2, color: PortalTheme.ink).transition(.opacity)
                } else {
                    RunSweep().transition(.opacity)
                }
            }
            .id(run.title)
        }
        .animation(PortalMotion.levelRise.animation, value: reached)
        .animation(PortalMotion.crossfade, value: run.part == nil)
        .onChange(of: id, initial: true) { _, _ in reached = run.total ?? 0 }
        // Nodes found on the way can lower the share that is done. The bar never runs back within a run.
        .onChange(of: run.total) { _, total in if let total, total > reached { reached = total } }
        .accessibilityElement()
        .accessibilityLabel("Workflow progress")
        .accessibilityValue(run.total.map { "\(Int(($0 * 100).rounded())) percent" } ?? "")
    }
}

private struct RunBar: View {
    let share: CGFloat
    let height: CGFloat
    let color: Color

    var body: some View {
        GeometryReader { proxy in
            Capsule().fill(PortalTheme.ink4)
            Capsule().fill(color).frame(width: share <= 0 ? 0 : max(height, proxy.size.width * min(1, share)))
        }
        .frame(height: height)
        .clipShape(Capsule())
        .animation(PortalMotion.levelRise.animation, value: share)
    }
}

/// The server is at work and gives no measure: a light passes along the bar.
private struct RunSweep: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { proxy in
            Capsule().fill(PortalTheme.ink4)
            TimelineView(.animation(minimumInterval: 1.0 / 60, paused: reduceMotion)) { context in
                let time = context.date.timeIntervalSinceReferenceDate / 1.5, share = CGFloat(time - time.rounded(.down))
                let width = proxy.size.width * 0.34
                Capsule()
                    .fill(LinearGradient(
                        colors: [PortalTheme.ink.opacity(0), PortalTheme.ink, PortalTheme.ink.opacity(0)], startPoint: .leading, endPoint: .trailing
                    ))
                    .frame(width: width)
                    .offset(x: -width + (proxy.size.width + width) * PortalCurve.eased(share, 0, 1))
                    .opacity(reduceMotion ? 0 : 1)
            }
        }
        .frame(height: 2)
        .clipShape(Capsule())
    }
}
