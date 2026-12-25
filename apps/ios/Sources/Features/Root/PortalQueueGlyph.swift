import SwiftUI

// MARK: - The Queue button's face
// At rest a stack of runs. When one starts, the card in front rounds into a ring that fills with its progress,
// and the badge counts what waits behind it. No percentage: the ring is it.

/// The ring tracks one job; VoiceOver reads its percentage. Only the corner badge counts waiting jobs.
struct PortalQueueIndicator: Equatable {
    let waitingCount: Int
    let hasRunner: Bool
    let fraction: Double?
    let phaseKey: String?
    let feedback: GenerationLiveState.QueueFeedback?

    /// `inFlight` runs are waiting already, but the drop that stands for them has not reached the button.
    init(_ queue: HaloWorkspaceQueueSnapshot, feedback: GenerationLiveState.QueueFeedback? = nil, inFlight: Int = 0) {
        waitingCount = max(0, queue.waitingCount - inFlight)
        hasRunner = queue.runningJob != nil
        let readout = queue.runningJob.map { PortalJobReadout(job: $0) }
        fraction = readout?.overallFraction
        if let job = queue.runningJob, job.phase == .generating {
            phaseKey = job.id + ":workflow"
        } else {
            phaseKey = readout?.phaseKey
        }
        self.feedback = queue.isBusy && feedback == .completed ? nil : feedback
    }

    var activeCount: Int { waitingCount + (hasRunner ? 1 : 0) }

    var countText: String? {
        guard waitingCount > 0 else { return nil }
        return waitingCount > 99 ? "99+" : String(waitingCount)
    }

    var accessibilityValue: String {
        var parts: [String] = []
        if hasRunner { parts.append("1 running") }
        if let fraction { parts.append("\(Int((fraction * 100).rounded())) percent") }
        if waitingCount > 0 { parts.append("\(waitingCount) waiting") }
        if feedback == .completed { parts.append("Completed") }
        if feedback == .needsAttention { parts.append("A run needs attention") }
        return parts.joined(separator: ", ")
    }
}

struct PortalQueueGlyph: View {
    let workspaceID: String
    @ObservedObject var live: GenerationLiveState
    let store: AppStore
    var inFlight = 0

    var body: some View {
        PortalQueueFace(state: PortalQueueIndicator(
            store.workspaceQueueSnapshot(workspaceId: workspaceID), feedback: live.queueFeedback[workspaceID],
            inFlight: inFlight
        ))
    }
}

struct PortalQueueFace: View {
    let state: PortalQueueIndicator
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let isDone = state.feedback == .completed, isRing = state.hasRunner || isDone
        ZStack {
            PortalQueueStack(isRing: isRing, isDone: isDone, lids: state.waitingCount > 1 ? 2 : 1)
            if isRing {
                ZStack {
                    if state.hasRunner {
                        PortalQueueProgress(progress: state.fraction)
                            // A new run starts its own ring. Nodes of one run share it.
                            .id(state.phaseKey)
                            .transition(.opacity)
                    }
                }
                // The progress has the size of the ring, so it is there only while the card is one.
                .transition(.asymmetric(
                    insertion: .opacity.animation(.easeOut(duration: 0.18).delay(0.16)),
                    removal: .opacity.animation(.easeOut(duration: 0.06))
                ))
            }
        }
        .foregroundStyle(PortalTheme.ink)
        .frame(width: PortalChrome.control, height: PortalChrome.control)
        .overlay(alignment: .topTrailing) {
            if state.feedback == .needsAttention {
                badge(Text(verbatim: "!"), fill: PortalTheme.danger)
            } else if let count = state.countText {
                badge(Text(verbatim: count), fill: PortalTheme.signal)
            }
        }
        .animation(PortalMotion.swap.animation(reduceMotion), value: state)
        .accessibilityElement()
        .accessibilityLabel("Queue")
        .accessibilityValue(state.accessibilityValue)
    }

    private func badge(_ text: Text, fill: Color) -> some View {
        text
            .font(.caption2.weight(.bold))
            .dynamicTypeSize(.large)
            .monospacedDigit()
            .lineLimit(1)
            .foregroundStyle(PortalTheme.onSignal)
            .contentTransition(reduceMotion ? .opacity : .numericText())
            .padding(.horizontal, PortalSpacing.xxs)
            .frame(minWidth: 17, minHeight: 17)
            .background(fill, in: Capsule())
            .fixedSize()
            .offset(x: 1, y: -1)
            .transition(.scale(scale: 0.2).combined(with: .opacity))
    }
}

/// The outline of the card in front, from the middle of its top edge and clockwise. With enough radius it is a ring.
private struct PortalQueueOutline: Shape {
    var radius: CGFloat

    var animatableData: CGFloat {
        get { radius }
        set { radius = newValue }
    }

    func path(in rect: CGRect) -> Path {
        let r = min(radius, min(rect.width, rect.height) / 2)
        var path = Path()
        path.move(to: CGPoint(x: rect.midX, y: rect.minY))
        path.addArc(tangent1End: CGPoint(x: rect.maxX, y: rect.minY), tangent2End: CGPoint(x: rect.maxX, y: rect.midY), radius: r)
        path.addArc(tangent1End: CGPoint(x: rect.maxX, y: rect.maxY), tangent2End: CGPoint(x: rect.midX, y: rect.maxY), radius: r)
        path.addArc(tangent1End: CGPoint(x: rect.minX, y: rect.maxY), tangent2End: CGPoint(x: rect.minX, y: rect.midY), radius: r)
        path.addArc(tangent1End: CGPoint(x: rect.minX, y: rect.minY), tangent2End: CGPoint(x: rect.midX, y: rect.minY), radius: r)
        path.closeSubpath()
        return path
    }

    static let ring: CGFloat = 28
    static let line: CGFloat = 2.6
}

/// The shapes of `PortalGlyph.queue`, each on its own so they can move.
private struct PortalQueueStack: View {
    let isRing: Bool
    let isDone: Bool
    let lids: Int

    /// One unit of the icon grid.
    private static let unit = PortalIconSize.md.rawValue / 24

    var body: some View {
        let unit = Self.unit, line = PortalIconSize.md.opticalStrokeWidth * unit
        let low: CGFloat = isRing ? 0 : lids > 1 ? 3.1 : 2
        let outline = PortalQueueOutline(radius: isRing ? PortalQueueOutline.ring / 2 : 3.6 * unit)
        ZStack {
            ForEach(0..<2, id: \.self) { lid in
                let isOut = !isRing && lid < lids
                Capsule()
                    .frame(width: (lid == 0 ? 13 : 7.6) * unit, height: line)
                    // The top of the ring takes them in. Inside it they would cross the play mark.
                    .offset(y: isOut ? (low - 6.4 - 3.4 * CGFloat(lid + 1)) * unit : isRing ? -PortalQueueOutline.ring / 2 : -4 * unit)
                    .opacity(isOut ? lid == 0 ? 1 : 0.6 : 0)
            }
            ZStack {
                outline.fill(.foreground.opacity(isRing ? 0 : 0.16))
                outline.stroke(
                    isDone ? AnyShapeStyle(PortalTheme.signal) : isRing ? AnyShapeStyle(PortalTheme.ink4) : AnyShapeStyle(PortalTheme.ink),
                    lineWidth: isRing ? PortalQueueOutline.line : line
                )
            }
            .frame(width: isRing ? PortalQueueOutline.ring : 18.2 * unit, height: isRing ? PortalQueueOutline.ring : 12.8 * unit)
            .offset(y: low * unit)
            if isDone {
                PortalIcon(.check, size: .sm, stroke: 2.4).transition(PortalHandover(scale: 0.5))
            } else {
                PortalQueuePlay()
                    .frame(width: 5.9 * unit, height: 6.4 * unit)
                    .scaleEffect(isRing ? 1.3 : 1)
                    .offset(x: 0.8 * unit, y: low * unit)
                    .transition(PortalHandover(scale: 0.5))
            }
        }
    }
}

private struct PortalQueuePlay: Shape {
    func path(in rect: CGRect) -> Path {
        SVGPathParser.parse("M10 11.4q0-1.02.9-.52l4.6 2.62q.88.5 0 1l-4.6 2.62q-.9.5-.9-.52Z")
            .applying(.init(translationX: -10, y: -10.8))
            .applying(.init(scaleX: rect.width / 5.9, y: rect.height / 6.4))
    }
}

private struct PortalQueueProgress: View {
    /// Nil while the server gives no measure, for example while it starts.
    let progress: Double?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let known = progress.flatMap { $0.isFinite ? CGFloat(min(1, max(0, $0))) : nil }
        TimelineView(.animation(minimumInterval: 1.0 / 60, paused: known != nil || reduceMotion)) { context in
            PortalQueueOutline(radius: PortalQueueOutline.ring / 2)
                .trim(from: 0, to: known ?? 0.22)
                .stroke(PortalTheme.signal, style: StrokeStyle(lineWidth: PortalQueueOutline.line, lineCap: .round))
                .rotationEffect(.degrees(
                    known == nil ? context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.4) / 1.4 * 360 : 0
                ))
                .animation(PortalMotion.unfold.animation(reduceMotion), value: known)
        }
        .frame(width: PortalQueueOutline.ring, height: PortalQueueOutline.ring)
    }
}
