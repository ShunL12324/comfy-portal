import SwiftUI

// MARK: - Generate
// The capsule is a glass tube. Full means ready. A run empties it and the liquid rises with the whole run,
// while the words name the node at work. The front of the liquid moves for as long as the server does.

struct RunGenerateButton: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ObservedObject var live: GenerationLiveState
    let session: RunSessionDraft
    let generation: RunGeneration
    let dock: PortalDockModel
    /// The page looks for missing inputs first.
    let onGenerate: () -> Void

    @State private var level = PortalSpringValue(1, PortalMotion.levelRise)
    @State private var spark = PortalSpringValue(1, PortalMotion.spark)
    @State private var flow = RunLiquidFlow()
    @State private var words = RunWords()
    @State private var isFlowing = false
    @State private var settling: UUID?

    private struct Drive: Equatable {
        let job: String?
        let level: CGFloat?
    }

    var body: some View {
        let queue = store.workspaceQueueSnapshot(workspaceId: session.workspaceId)
        let active = queue.activeJob(forWorkflowId: session.sourceWorkflowId).map(live.resolved)
        let position = active.flatMap { job in
            job.queuePosition ?? job.promptId.flatMap { store.queuePositions[session.workspaceId]?[$0] }
        }
        let face = generation.face(for: session, active: active, position: position, isBusy: queue.isBusy, in: store)
        let label = RunGenerateLabel(face: words.face ?? face, spark: spark)
        TimelineView(.animation(paused: !isFlowing)) { context in
            let wave = flow.advance(to: context.date, speed: level.velocity, isLive: face.isLive && !reduceMotion)
            GeometryReader { proxy in
                liquid(wave, width: proxy.size.width, label: label, isLive: face.isLive)
            }
        }
        .frame(height: PortalChrome.dockCompact)
        .overlay(alignment: .leading) { targets(face, active: active) }
        .onChange(of: Drive(job: active?.id, level: target(face, active)), initial: true) { was, now in
            drive(from: was, to: now, isFirst: was == now)
        }
        .onChange(of: RunWords.Moment(active, face), initial: true) { _, now in words.follow(now) }
        .onChange(of: face.isLive && !reduceMotion, initial: true) { _, moves in keepFlowing(moves) }
        .onChange(of: canQueue(active), initial: true) { _, shown in dock.setBud(shown) }
        .onChange(of: dock.kind) { _, _ in dock.setBud(canQueue(active)) }
        .onChange(of: active?.id) { was, now in
            guard now == nil, let was else { return }
            let phase = store.jobs.first { $0.id == was }?.phase
            generation.ended(phase)
            if phase == .failed { dock.refuse() } else { spark.set(0); spark.to(1) }
        }
        .task(id: active?.id) {
            generation.arm(nil)
            guard let id = active?.id else { return }
            do { try await Task.sleep(for: .milliseconds(420)) } catch { return }
            generation.arm(id)
        }
    }

    private func canQueue(_ job: GenerationJob?) -> Bool {
        guard let job, generation.stoppingID == nil else { return false }
        return job.phase == .waiting || job.phase == .generating || job.phase == .saving
    }

    // MARK: Level

    /// Nil keeps the liquid where it is: the server has given no measure yet.
    private func target(_ face: RunGeneration.Face, _ job: GenerationJob?) -> CGFloat? {
        switch face {
        case .ready(_, let isEnabled): return isEnabled ? 1 : 0
        case .offline: return 0
        case .live: break
        }
        return job.flatMap { RunProgress($0).total }
    }

    private func drive(from was: Drive, to now: Drive, isFirst: Bool) {
        if isFirst { return level.set(now.level ?? 0) }
        if now.job != nil, now.job != was.job {
            level.to(now.level ?? 0, PortalMotion.levelReset)
        } else if let next = now.level {
            // Nodes found on the way can lower the share that is done. The liquid never runs back within a run.
            if now.job != nil, next < level.target { return }
            level.to(next, now.job == nil || next == 1 ? PortalMotion.levelFull : PortalMotion.levelRise)
        }
    }

    /// The wave dies down before the clock stops.
    private func keepFlowing(_ moves: Bool) {
        PortalClock.shared.cancel(settling)
        settling = nil
        if moves {
            isFlowing = true
        } else if isFlowing {
            settling = PortalClock.shared.after(1) { isFlowing = false }
        }
    }

    // MARK: Drawing

    private func liquid(_ wave: RunLiquidFlow.Wave, width: CGFloat, label: RunGenerateLabel, isLive: Bool) -> some View {
        let front = -8 + (width + 16) * PortalCurve.clamp(level.value, 0, 1.02)
        let inside = RunLiquidShape(front: front, wave: wave, isInside: true)
        return ZStack {
            inside.fill(LinearGradient(
                stops: [.init(color: PortalTheme.signalHigh, location: 0), .init(color: PortalTheme.signal, location: 0.5)],
                startPoint: .top, endPoint: .bottom
            ))
            .opacity(0.94)
            // Light gathers at the front while it moves.
            inside.fill(LinearGradient(
                colors: [PortalTheme.onSignal.opacity(0), PortalTheme.onSignal.opacity(0.42)],
                startPoint: UnitPoint(x: (front - 26) / max(width, 1), y: 0.5), endPoint: UnitPoint(x: front / max(width, 1), y: 0.5)
            ))
            .opacity(isLive ? 1 : 0)
            .animation(PortalMotion.crossfade, value: isLive)
            RunTubeSheen().mask { inside }
            label.foregroundStyle(PortalTheme.ink)
                .mask { RunLiquidShape(front: front, wave: wave, isInside: false) }
            label.foregroundStyle(PortalTheme.onSignal)
                .mask { inside }
        }
        .clipShape(Capsule())
        .accessibilityHidden(true)
    }

    // MARK: Touch and VoiceOver

    @ViewBuilder
    private func targets(_ face: RunGeneration.Face, active: GenerationJob?) -> some View {
        switch face {
        case .ready(let title, let isEnabled):
            Button(action: onGenerate) {
                Capsule().fill(.clear).contentShape(Capsule())
            }
            .buttonStyle(RunCapsulePress())
            // The capsule is still drawn while the dock folds back to its tabs.
            .disabled(!isEnabled || dock.kind != .run)
            .keyboardShortcut(.return, modifiers: .command)
            .accessibilityLabel(title)
            .accessibilityIdentifier("run.generate")
        case .offline(let isAsking):
            Button { generation.reconnect(session, in: store) } label: {
                Capsule().fill(.clear).contentShape(Capsule())
            }
            .buttonStyle(RunCapsulePress())
            .disabled(isAsking || dock.kind != .run)
            .accessibilityLabel(isAsking ? "Connecting" : "Reconnect")
            .accessibilityHint("The server is offline.")
            .accessibilityIdentifier("run.reconnect")
        case .live(let title, let detail, let canStop, let isWaiting):
            HStack(spacing: 0) {
                Button {
                    if let active { generation.stop(active, in: store) }
                } label: {
                    Color.clear.frame(width: 62).contentShape(Rectangle())
                }
                .buttonStyle(RunCapsulePress())
                .disabled(!canStop || generation.armedID != active?.id)
                .accessibilityLabel(isWaiting ? "Cancel" : "Stop")
                .accessibilityIdentifier("run.task.stop")
                Color.clear
                    .accessibilityElement()
                    .accessibilityLabel("Workflow progress")
                    .accessibilityValue(progressValue(title: title, detail: detail, job: active))
                    .accessibilityIdentifier("run.progress")
            }
        }
    }

    private func progressValue(title: String, detail: String?, job: GenerationJob?) -> String {
        let overall = job.flatMap { PortalJobReadout(job: $0).workflowFraction }.map { "\(Int(($0 * 100).rounded())) percent" }
        return [overall, title, detail].compactMap { $0 }.joined(separator: ", ")
    }
}

/// The liquid brightens under the finger.
private struct RunCapsulePress: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background {
                Capsule()
                    .fill(PortalTheme.onSignal.opacity(0.24))
                    .padding(PortalSpacing.xxs)
                    .opacity(configuration.isPressed ? 1 : 0)
            }
            .animation(PortalMotion.tap.animation(reduceMotion), value: configuration.isPressed)
    }
}

// MARK: - Liquid

/// Where the wave is. It moves with the clock and swells with the speed of the level.
@MainActor
final class RunLiquidFlow {
    struct Wave: Equatable {
        var phase: CGFloat = 0
        var height: CGFloat = 0
    }

    private(set) var wave = Wave()
    private var last: Date?

    func advance(to date: Date, speed: CGFloat, isLive: Bool) -> Wave {
        let dt = CGFloat(min(0.05, max(0, last.map(date.timeIntervalSince) ?? 0)))
        last = date
        guard dt > 0 else { return wave }
        let aim: CGFloat = isLive ? min(7, 1.6 + abs(speed) * 16) : 0
        wave.phase += dt * 5
        wave.height += (aim - wave.height) * (1 - exp(-dt * 6))
        if !isLive, wave.height < 0.05 { wave.height = 0 }
        return wave
    }
}

/// The part of the tube the liquid has reached, or the part it has not.
struct RunLiquidShape: Shape {
    let front: CGFloat
    let wave: RunLiquidFlow.Wave
    let isInside: Bool

    private static let points = 16

    func path(in rect: CGRect) -> Path {
        let side = isInside ? rect.minX - 20 : rect.maxX + 40, top = rect.minY - 4, bottom = rect.maxY + 4
        var path = Path()
        path.move(to: CGPoint(x: side, y: top))
        for index in 0...Self.points {
            let part = CGFloat(index), y = top + (bottom - top) * part / CGFloat(Self.points)
            let x = front + sin(part * 0.52 + wave.phase) * wave.height + sin(part * 0.3 - wave.phase * 1.7) * wave.height / 2
            path.addLine(to: CGPoint(x: x, y: y))
        }
        path.addLine(to: CGPoint(x: side, y: bottom))
        path.closeSubpath()
        return path
    }
}

/// Light along the inside of the glass, above and below the liquid.
private struct RunTubeSheen: View {
    var body: some View {
        let light = PortalTheme.onSignal
        ZStack {
            Capsule()
                .strokeBorder(light.opacity(0.55), lineWidth: 5)
                .blur(radius: 4)
                .mask { LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .center) }
            Capsule()
                .strokeBorder(light.opacity(0.34), lineWidth: 6)
                .blur(radius: 5)
                .mask { LinearGradient(colors: [.clear, .black], startPoint: .center, endPoint: .bottom) }
            Capsule()
                .strokeBorder(
                    LinearGradient(
                        stops: [
                            .init(color: light.opacity(0.9), location: 0), .init(color: light.opacity(0.26), location: 0.24),
                            .init(color: light.opacity(0.18), location: 0.74), .init(color: light.opacity(0.7), location: 1)
                        ],
                        startPoint: .topLeading, endPoint: .bottomTrailing
                    ),
                    lineWidth: 1.2
                )
        }
        .clipShape(Capsule())
        .allowsHitTesting(false)
    }
}

// MARK: - Words

/// What the capsule says. The name of a node stays until it has been read; quick nodes are left out. What is said
/// between two nodes, or while files are saved, has to last to be said at all. A new run, its end and what a finger did
/// are said at once.
@MainActor @Observable
final class RunWords {
    struct Moment: Equatable {
        let job: String?
        let face: RunGeneration.Face
        let isNode: Bool

        init(_ job: GenerationJob?, _ face: RunGeneration.Face) {
            (self.job, self.face) = (job?.id, face)
            isNode = job?.phase == .generating && job?.currentNodeId?.isEmpty == false
        }

        fileprivate func canWait(for said: Moment) -> Bool {
            guard job == said.job, said.face.isLive, case .live(let title, _, let canStop, _) = face else { return false }
            return canStop && title != said.face.title
        }
    }

    nonisolated static let stay: TimeInterval = 0.42

    private var said: Moment?
    @ObservationIgnored private var next: Moment?
    /// Until the words that are there can go, and until those that wait have lasted.
    @ObservationIgnored private var staying: UUID?
    @ObservationIgnored private var lasting: UUID?

    var face: RunGeneration.Face? { said?.face }

    func follow(_ now: Moment) {
        guard let said, now.canWait(for: said) else { return say(now) }
        let isKnown = next?.face.title == now.face.title
        next = now
        if now.isNode {
            PortalClock.shared.cancel(lasting)
            lasting = nil
        } else if !isKnown {
            PortalClock.shared.cancel(lasting)
            lasting = PortalClock.shared.after(Self.stay) { [weak self] in
                self?.lasting = nil
                self?.go()
            }
        }
        go()
    }

    private func go() {
        if let next, staying == nil, lasting == nil { say(next) }
    }

    private func say(_ now: Moment) {
        // Steps are counted as they come. They do not make the name of their node stay longer.
        let isOther = said?.job != now.job || said?.face.title != now.face.title
        PortalClock.shared.cancel(lasting)
        (said, next, lasting) = (now, nil, nil)
        guard isOther else { return }
        PortalClock.shared.cancel(staying)
        staying = PortalClock.shared.after(Self.stay) { [weak self] in
            self?.staying = nil
            self?.go()
        }
    }
}

private struct RunGenerateLabel: View {
    let face: RunGeneration.Face
    let spark: PortalSpringValue
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            idle.animation(pace(leaves: face.isLive), value: face.isLive)
            running.animation(pace(leaves: !face.isLive), value: face.isLive)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }

    /// What was said is gone before the other can be read.
    private func pace(leaves: Bool) -> Animation? {
        reduceMotion ? nil : leaves ? PortalMotion.wordOut.animation : PortalMotion.wordIn
    }

    private var idle: some View {
        var title = "Generate", isEnabled = true, glyph = PortalGlyph.generate
        if case .ready(let text, let enabled) = face { (title, isEnabled) = (text, enabled) }
        if case .offline(let isAsking) = face { (title, isEnabled, glyph) = (isAsking ? "Connecting" : "Reconnect", !isAsking, .refresh) }
        let turn = PortalCurve.clamp(spark.value, 0, 1.3)
        return HStack(spacing: 9) {
            PortalIcon(glyph, size: .lg)
                .rotationEffect(.degrees(Double(turn - 1) * 140))
                .scaleEffect(max(0.1, turn))
            Text(title)
        }
        .portalFont(.headline)
        .lineLimit(1)
        .opacity(face.isLive ? 0 : isEnabled ? 1 : 0.5)
        .scaleEffect(face.isLive ? 0.92 : 1)
        .blur(radius: face.isLive ? 3 : 0)
    }

    private var running: some View {
        var title = "", detail: String?, canStop = false, isWaiting = false
        if case .live(let a, let b, let c, let d) = face { (title, detail, canStop, isWaiting) = (a, b, c, d) }
        return HStack(spacing: 3) {
            ZStack {
                PortalIcon(isWaiting ? .close : .stop, size: .md)
                    .opacity(canStop ? 1 : 0.4)
                    .id(isWaiting)
                    .transition(PortalHandover(scale: 0.5))
            }
            .frame(width: 52)
            ZStack(alignment: .leading) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(title)
                        .portalFont(.callout, weight: .semibold)
                        .truncationMode(.middle)
                    if let detail {
                        Text(detail)
                            .portalFont(.footnote, weight: .medium)
                            .monospacedDigit()
                            .contentTransition(reduceMotion ? .opacity : .numericText())
                            .opacity(0.86)
                            .transition(.opacity)
                    }
                }
                // A name takes its steps along when it leaves.
                .portalWords(title, reduceMotion)
            }
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.trailing, PortalSpacing.md)
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.3), value: face)
        .opacity(face.isLive ? 1 : 0)
    }
}
