import AVFoundation
import SwiftUI

// MARK: - A film in the full screen
// It plays as soon as it is in front and starts over at its end. Only one has a player at a time. A film you
// swipe back to goes on where it was.

@MainActor
@Observable
final class ViewerPlayback {
    private(set) var player: AVPlayer?
    private(set) var id: String?
    private(set) var isPlaying = false
    private(set) var seconds: Double = 0
    private(set) var length: Double = 0
    /// As it is seen, known once the film is read.
    private(set) var size = CGSize.zero
    /// The film that cannot be played.
    private(set) var failed: String?

    @ObservationIgnored private var left: [String: Double] = [:]
    @ObservationIgnored private var ticks: Any?
    @ObservationIgnored private var ending: NSObjectProtocol?
    @ObservationIgnored private var watches: [NSKeyValueObservation] = []
    /// Paused by the system or by a finger on the line, not by you.
    @ObservationIgnored private var resumes = false
    @ObservationIgnored private var isSeeking = false
    @ObservationIgnored private var wanted: Double?
    @ObservationIgnored private let session: PlaybackSession
    @ObservationIgnored private var holdsSession = false
    /// Nil until the film has been asked.
    @ObservationIgnored private var hasSound: Bool?

    init(session: PlaybackSession = .shared) { self.session = session }

    func show(_ next: String?, inBackground: Bool = false, _ make: () -> AVPlayer?) {
        guard next != id else { return }
        stop()
        guard let next else { return }
        guard let player = make() else {
            failed = next
            return
        }
        id = next
        self.player = player
        player.actionAtItemEnd = .none
        ticks = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 30), queue: .main) { [weak self] time in
            MainActor.assumeIsolated { self?.tick(time.seconds) }
        }
        ending = NotificationCenter.default.addObserver(
            forName: AVPlayerItem.didPlayToEndTimeNotification, object: player.currentItem, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.player?.seek(to: .zero)
                if self?.isPlaying == true { self?.player?.play() }
            }
        }
        watch(player)
        if let place = left[next] { player.seek(to: CMTime(seconds: place, preferredTimescale: 600)) }
        if inBackground { resumes = true } else { play() }
    }

    private func watch(_ player: AVPlayer) {
        watches = [player.observe(\.timeControlStatus) { [weak self, weak player] _, _ in
            Task { @MainActor in if let player { self?.settled(player) } }
        }]
        guard let item = player.currentItem else { return }
        watches += [
            item.observe(\.status) { [weak self, weak item] _, _ in
                Task { @MainActor in
                    guard let self, let item, item.status == .failed, item === self.player?.currentItem else { return }
                    self.pause()
                    self.failed = self.id
                }
            },
            item.observe(\.presentationSize) { [weak self, weak item] _, _ in
                Task { @MainActor in
                    guard let self, let item, item === self.player?.currentItem else { return }
                    self.size = item.presentationSize
                }
            }
        ]
    }

    /// Headphones came out: the system paused the film, and the button says so. A call takes the whole App
    /// away; after that the film goes on.
    private func settled(_ player: AVPlayer) {
        guard player === self.player, isPlaying, player.rate == 0, player.timeControlStatus == .paused,
              UIApplication.shared.applicationState == .active else { return }
        isPlaying = false
    }

    /// Asks for the film once more.
    func retry(_ id: String, _ make: () -> AVPlayer?) {
        stop()
        show(id, make)
    }

    private func tick(_ now: Double) {
        let whole = player?.currentItem?.duration.seconds ?? 0
        if whole.isFinite, whole > 0, whole != length { length = whole }
        if now.isFinite, !isSeeking, wanted == nil { seconds = max(0, now) }
    }

    var part: CGFloat { length > 0 ? PortalCurve.clamp(CGFloat(seconds / length)) : 0 }

    func toggle() {
        resumes = false
        if isPlaying { pause() } else { play() }
    }

    private func play() {
        guard let player else { return }
        isPlaying = true
        guard !holdsSession, hasSound != false, let asset = player.currentItem?.asset else { return player.play() }
        // A film without sound leaves the music of other apps alone.
        guard hasSound == true else {
            Task { [weak self] in
                let tracks = try? await asset.loadTracks(withMediaType: .audio)
                guard let self, self.player === player, hasSound == nil else { return }
                hasSound = tracks?.isEmpty != true
                if isPlaying { play() }
            }
            return
        }
        holdsSession = true
        session.hold { [weak self] in
            if let self, self.player === player, isPlaying { player.play() }
        }
    }

    private func releaseSession() {
        guard holdsSession else { return }
        holdsSession = false
        session.release()
    }

    private func pause() {
        isPlaying = false
        player?.pause()
    }

    func sceneChanged(_ phase: ScenePhase) {
        guard player != nil else { return }
        if phase == .background {
            resumes = resumes || isPlaying
            pause()
            releaseSession()
        } else if phase == .active, resumes {
            resumes = false
            play()
        } else if phase == .active, isPlaying, player?.rate == 0 {
            play()
        }
    }

    func stop() {
        failed = nil
        guard let player else { return }
        if let id { left[id] = seconds }
        pause()
        if let ticks { player.removeTimeObserver(ticks) }
        if let ending { NotificationCenter.default.removeObserver(ending) }
        (ticks, ending) = (nil, nil)
        watches = []
        player.replaceCurrentItem(with: nil)
        releaseSession()
        hasSound = nil
        self.player = nil
        id = nil
        seconds = 0
        length = 0
        size = .zero
        resumes = false
        isSeeking = false
        wanted = nil
    }

    // MARK: Line

    func grab() {
        resumes = isPlaying
        pause()
    }

    func scrub(to part: CGFloat) {
        guard length > 0 else { return }
        seconds = length * Double(PortalCurve.clamp(part))
        wanted = seconds
        chase()
    }

    func release() {
        if resumes { play() }
        resumes = false
    }

    /// One seek at a time. The next one goes to wherever the finger is by then.
    private func chase() {
        guard !isSeeking, let next = wanted, let player else { return }
        isSeeking = true
        wanted = nil
        player.seek(
            to: CMTime(seconds: next, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: CMTime(value: 1, timescale: 30)
        ) { [weak self] _ in
            Task { @MainActor in
                self?.isSeeking = false
                self?.chase()
            }
        }
    }
}

/// Time, a line to pull and the length, above the actions.
struct ViewerSeekLine: View {
    let playback: ViewerPlayback

    @State private var width: CGFloat = 1
    @State private var isHeld = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 10) {
            Button {
                PortalHaptics.selection()
                playback.toggle()
            } label: {
                ZStack {
                    PortalIcon(playback.isPlaying ? .pause : .play, size: .sm, isSelected: true)
                        .id(playback.isPlaying)
                        .transition(PortalHandover(scale: 0.5))
                }
                .frame(width: 24, height: PortalChrome.control)
                .contentShape(.rect.inset(by: -10))
            }
            .buttonStyle(PortalPressStyle(scale: 0.88))
            .animation(PortalMotion.tap.animation(reduceMotion), value: playback.isPlaying)
            .accessibilityLabel(playback.isPlaying ? "Pause" : "Play")
            .accessibilityIdentifier("viewer.play")
            time(playback.seconds)
            track
            time(playback.length)
        }
        .foregroundStyle(PortalTheme.onMedia)
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }

    private func time(_ seconds: Double) -> some View {
        Text(PortalSoundStrip.clock(seconds))
            .portalFont(.caption, weight: .semibold)
            .monospacedDigit()
            .fixedSize()
            .accessibilityHidden(true)
    }

    private var track: some View {
        let height: CGFloat = isHeld ? 8 : 3
        return Capsule()
            .fill(PortalTheme.onMedia.opacity(0.26))
            .overlay(alignment: .leading) {
                Rectangle().fill(PortalTheme.onMedia).frame(width: width * playback.part)
            }
            .clipShape(Capsule())
            .frame(height: height)
            .frame(maxWidth: .infinity, minHeight: PortalChrome.control)
            .contentShape(Rectangle())
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = max(1, $0) }
            .animation(PortalMotion.tap.animation(reduceMotion), value: isHeld)
            .gesture(PortalPan { touch in
                switch touch.phase {
                case .began:
                    isHeld = true
                    playback.grab()
                    playback.scrub(to: touch.location.x / width)
                case .changed: playback.scrub(to: touch.location.x / width)
                case .ended, .cancelled:
                    isHeld = false
                    playback.release()
                }
            })
            .accessibilityElement()
            .accessibilityLabel("Position")
            .accessibilityValue(PortalSoundStrip.clock(playback.seconds))
            .accessibilityAdjustableAction { direction in
                guard playback.length > 0 else { return }
                playback.scrub(to: playback.part + (direction == .increment ? 0.1 : -0.1))
            }
            .accessibilityIdentifier("viewer.position")
    }
}
