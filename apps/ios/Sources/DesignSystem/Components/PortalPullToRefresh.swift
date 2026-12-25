import SwiftUI

// MARK: - Pull to refresh

/// Any vertical list or scroll view, with the app's own marks between the search field and the content.
struct PortalPullToRefresh: ViewModifier {
    let scope: String?
    var isEnabled = true
    let refresh: @MainActor () async -> Void
    @State private var motion = PortalRefreshMotion()

    init(scope: String?, isEnabled: Bool = true, refresh: @escaping @MainActor () async -> Void) {
        self.scope = scope
        self.isEnabled = isEnabled
        self.refresh = refresh
    }

    func body(content: Content) -> some View {
        content
            .scrollBounceBehavior(.always, axes: .vertical)
            .scrollDismissesKeyboard(.immediately)
            .onScrollGeometryChange(for: CGFloat.self) { geometry in
                PortalRefreshMotion.overscroll(geometry)
            } action: { _, value in
                update(value)
            }
            .onScrollGeometryChange(for: Bool.self) { geometry in
                geometry.contentOffset.y + geometry.contentInsets.top > 4
            } action: { _, isCovered in
                motion.isCovered = isCovered
            }
            .onScrollPhaseChange { old, phase, context in
                if phase == .interacting {
                    guard isEnabled else { return }
                    motion.begin()
                    update(PortalRefreshMotion.overscroll(context.geometry))
                } else if old == .interacting && (phase == .decelerating || phase == .idle) {
                    // Sample at lift even when a quick pull crossed the threshold between frames.
                    update(PortalRefreshMotion.overscroll(context.geometry))
                    if motion.release(), isEnabled { motion.start(refresh) }
                } else if phase == .idle || old == .interacting {
                    motion.cancelDrag()
                }
            }
            .overlay(alignment: .top) {
                PortalRefreshMarks(motion: motion).allowsHitTesting(false)
            }
            .accessibilityAction(named: "Refresh") {
                if isEnabled { motion.start(refresh) }
            }
            .onChange(of: scope) { _, _ in motion.reset() }
            .onChange(of: isEnabled) { _, enabled in
                if !enabled { motion.cancelDrag() }
            }
            .onDisappear { motion.cancelDrag() }
    }

    private func update(_ distance: CGFloat) {
        if motion.move(to: distance) { PortalHaptics.impact(.light) }
    }
}

/// Only the marks observe these values. Covers, search, and grids never read scroll offsets.
@MainActor
@Observable
final class PortalRefreshMotion {
    struct Run {
        let id = UUID()
        let started = Date()
        var finished: Date?
    }

    static let threshold: CGFloat = 64
    private(set) var distance: CGFloat = 0
    private(set) var run: Run?
    /// The content has been scrolled into the gap where the marks stand.
    var isCovered = false
    @ObservationIgnored private var tracking = false
    @ObservationIgnored private var pulsed = false

    /// Measure the native rubber band, including any top safe area. Deep scrolling always yields zero.
    nonisolated static func overscroll(_ geometry: ScrollGeometry) -> CGFloat {
        min(120, max(0, -geometry.contentOffset.y - geometry.contentInsets.top))
    }

    func begin() {
        tracking = run == nil
        pulsed = false
    }

    /// A rebound may close the gap, but can never arm a new refresh.
    func move(to value: CGFloat) -> Bool {
        guard tracking || distance > 0 else { return false }
        distance = tracking ? value : min(value, distance)
        guard tracking, !pulsed, distance >= Self.threshold else { return false }
        pulsed = true
        return true
    }

    func release() -> Bool {
        defer { tracking = false }
        return tracking && distance >= Self.threshold
    }

    func cancelDrag() {
        tracking = false
        distance = 0
    }

    func reset() {
        cancelDrag()
        run = nil
    }

    /// The task owns the released refresh. Navigating away must not interrupt a server sync.
    func start(_ refresh: @escaping @MainActor () async -> Void) {
        guard run == nil else { return }
        tracking = false
        let current = Run()
        run = current
        Task { @MainActor [weak self] in
            let minimum = ContinuousClock.now.advanced(by: .milliseconds(440))
            await refresh()
            try? await Task.sleep(until: minimum, clock: .continuous)
            guard self?.run?.id == current.id else { return }
            let finished = Date()
            self?.run?.finished = finished
            let rest = PortalRefreshWave.rest(after: finished.timeIntervalSince(current.started))
            try? await Task.sleep(for: .seconds(rest))
            guard self?.run?.id == current.id else { return }
            self?.run = nil
        }
    }
}

// MARK: - The marks
// A row of fine marks. Pulling raises them in the middle, letting go sends what you raised out to both ends,
// over and over while the server answers. The last wave takes the marks with it.

struct PortalRefreshWave: Equatable {
    /// 0 a dot, 1 the crest.
    var height: CGFloat
    var ink: CGFloat
    /// The crest carries the signal colour.
    var signal: CGFloat

    /// Marks on each side of the middle one.
    static let reach = 14
    /// One wave, from the middle to the ends.
    static let lap: TimeInterval = 0.9

    private init(height: CGFloat, ink: CGFloat, signal: CGFloat) {
        self.height = height
        self.ink = ink
        self.signal = signal
    }

    /// `x` runs from 0 in the middle to 1 at the ends, where the row fades out.
    private init(x: CGFloat, crest: CGFloat, signal: CGFloat = 1) {
        height = crest
        ink = PortalCurve.lerp(0.34 * (1 - 0.7 * x * x), 1, min(1, crest * 1.4))
        self.signal = PortalCurve.eased(crest, 0.5, 0.95) * signal
    }

    private static func place(_ index: Int) -> CGFloat { CGFloat(abs(index)) / CGFloat(reach) }

    private static func hill(_ x: CGFloat, _ width: CGFloat) -> CGFloat { exp(-(x / width) * (x / width)) }

    /// The finger lays out the marks from the middle and raises them. The colour says that letting go is enough.
    static func pulled(_ index: Int, distance: CGFloat) -> Self {
        let x = place(index), part = PortalCurve.clamp(distance / PortalRefreshMotion.threshold)
        var mark = Self(x: x, crest: hill(x, 0.3) * part, signal: PortalCurve.eased(part, 0.86, 1))
        mark.ink *= PortalCurve.eased(part * 1.2 - x, 0, 0.2)
        return mark
    }

    static func running(_ index: Int, elapsed: TimeInterval, finished: TimeInterval?) -> Self {
        let x = place(index), lapsBefore = ((finished ?? elapsed) / lap).rounded(.down)
        let front = PortalCurve.lerp(-0.2, 1.4, PortalCurve.ease(PortalCurve.clamp(CGFloat(elapsed / lap - lapsBefore))))
        // It is highest where it starts, which is what the finger had raised.
        let wave = hill(x - front, 0.17) * (1 - 0.35 * x)
        let raised = hill(x, 0.3) * (1 - PortalCurve.eased(CGFloat(elapsed), 0, 0.24))
        var mark = Self(x: x, crest: max(wave, raised))
        if let finished {
            mark.ink *= 1 - PortalCurve.clamp(CGFloat((elapsed - finished) / 0.2)) * PortalCurve.eased(front - x, 0, 0.3)
        }
        return mark
    }

    /// With Reduce Motion the row stands still.
    static func still(_ index: Int) -> Self {
        let x = place(index)
        return Self(height: 0, ink: 0.9 * (1 - 0.7 * x * x), signal: 0)
    }

    /// The wave that is on its way when the answer comes is the last one, and it still runs to the ends.
    static func rest(after elapsed: TimeInterval) -> TimeInterval {
        max(0.24, lap - elapsed.truncatingRemainder(dividingBy: lap))
    }
}

/// The list springs back on its own. The marks stand in the gap it leaves under the search field, so they never
/// cover the first picture.
private struct PortalRefreshMarks: View {
    let motion: PortalRefreshMotion
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.verticalSizeClass) private var verticalSize

    private static let dot: CGFloat = 2.5
    private static let pitch: CGFloat = 6
    private static let room = CGSize(width: CGFloat(2 * PortalRefreshWave.reach) * pitch + dot, height: 20)

    var body: some View {
        let distance = motion.distance
        let gap = (verticalSize == .compact ? PortalChrome.searchGap : PortalChrome.contentGap) + distance
        ZStack {
            if let run = motion.run {
                Group {
                    if reduceMotion {
                        row(gap) { .still($0) }
                    } else {
                        TimelineView(.animation) { context in
                            let elapsed = max(0, context.date.timeIntervalSince(run.started))
                            let finished = run.finished.map { $0.timeIntervalSince(run.started) }
                            row(gap) { .running($0, elapsed: elapsed, finished: finished) }
                        }
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Refreshing")
                .transition(reduceMotion ? .opacity : .identity)
            } else if distance > 0 {
                row(gap) { index in
                    var mark = PortalRefreshWave.pulled(index, distance: distance)
                    if reduceMotion { mark.height = 0 }
                    return mark
                }
                .accessibilityHidden(true)
                .transition(.identity)
            }
        }
        .animation(PortalMotion.crossfade, value: motion.run == nil)
        .opacity(motion.isCovered ? 0 : 1)
        .animation(PortalMotion.crossfade, value: motion.isCovered)
        // The middle of the gap, seen from the resting edge of the content.
        .offset(y: distance - (gap + Self.room.height) / 2)
    }

    private func row(_ gap: CGFloat, mark: @escaping (Int) -> PortalRefreshWave) -> some View {
        // Air above and below the crest, however narrow the gap is.
        let crest = min(18, max(6, gap - 5))
        return Canvas { context, size in
            for index in -PortalRefreshWave.reach...PortalRefreshWave.reach {
                let mark = mark(index)
                guard mark.ink > 0.01 else { continue }
                let height = PortalCurve.lerp(Self.dot, crest, mark.height)
                let shape = Path(
                    roundedRect: CGRect(
                        x: size.width / 2 + CGFloat(index) * Self.pitch - Self.dot / 2, y: (size.height - height) / 2,
                        width: Self.dot, height: height
                    ),
                    cornerRadius: Self.dot / 2
                )
                context.fill(shape, with: .color(PortalTheme.ink.opacity(mark.ink)))
                if mark.signal > 0.01 { context.fill(shape, with: .color(PortalTheme.signal.opacity(mark.signal * mark.ink))) }
            }
        }
        .frame(width: Self.room.width, height: Self.room.height)
    }
}
