import AVKit
import AVFoundation
import Foundation

// MARK: - Injectable Audio Player Abstraction (for deterministic unit testing)

protocol AudioPreviewPlayerProtocol: AnyObject {
    var isMuted: Bool { get set }
    func setEventHandlers(
        onDuration: @escaping (Double?) -> Void,
        onTime: @escaping (Double) -> Void,
        onPlaying: @escaping (Bool) -> Void,
        onEnd: @escaping () -> Void,
        onError: @escaping () -> Void
    )
    func play()
    func pause()
    func seekToStart()
    func seek(to seconds: Double)
    func stopAndRelease()
}

extension AudioPreviewPlayerProtocol {
    /// A player that cannot move freely goes back to the start.
    func seek(to seconds: Double) { seekToStart() }
}

struct AudioSessionController {
    /// Turning the session on can take a while. The player starts after it, and nobody waits on the main thread.
    var activate: (_ then: @escaping () -> Void) -> Void
    var deactivateWithNotifyOthers: () -> Void

    static let system = AudioSessionController(
        activate: { then in PlaybackSession.shared.hold { then() } },
        deactivateWithNotifyOthers: { PlaybackSession.shared.release() }
    )
}

final class AVAudioPreviewPlayer: AudioPreviewPlayerProtocol {
    private let player: AVPlayer
    private let item: AVPlayerItem
    private let audioSession: AudioSessionController
    private var timeObserver: Any?
    private var statusObservation: NSKeyValueObservation?
    private var rateObservation: NSKeyValueObservation?
    private var endObserver: NSObjectProtocol?
    private var released = false
    private var didActivateAudioSession = false
    private var isSessionOn = false
    private var wantsToPlay = false

    private var onDuration: ((Double?) -> Void)?
    private var onTime: ((Double) -> Void)?
    private var onPlaying: ((Bool) -> Void)?
    private var onEnd: (() -> Void)?
    private var onError: (() -> Void)?

    var isMuted: Bool {
        get { player.isMuted }
        set { player.isMuted = newValue }
    }

    init(url: URL, headers: [String: String], audioSession: AudioSessionController = .system) {
        let asset: AVURLAsset
        if headers.isEmpty {
            asset = AVURLAsset(url: url)
        } else {
            asset = AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
        }
        self.item = AVPlayerItem(asset: asset)
        self.player = AVPlayer(playerItem: item)
        self.audioSession = audioSession
    }

    func setEventHandlers(
        onDuration: @escaping (Double?) -> Void,
        onTime: @escaping (Double) -> Void,
        onPlaying: @escaping (Bool) -> Void,
        onEnd: @escaping () -> Void,
        onError: @escaping () -> Void
    ) {
        self.onDuration = onDuration
        self.onTime = onTime
        self.onPlaying = onPlaying
        self.onEnd = onEnd
        self.onError = onError

        statusObservation = item.observe(\.status, options: [.initial, .new]) { [weak self] item, _ in
            guard let self, !self.released else { return }
            switch item.status {
            case .readyToPlay:
                let sec = item.duration.seconds
                let resolved = (sec.isFinite && sec > 0) ? sec : nil
                DispatchQueue.main.async { [weak self] in
                    guard let self, !self.released else { return }
                    self.onDuration?(resolved)
                }
            case .failed:
                DispatchQueue.main.async { [weak self] in
                    guard let self, !self.released else { return }
                    self.onError?()
                }
            default:
                break
            }
        }

        rateObservation = player.observe(\.timeControlStatus, options: [.new]) { [weak self] player, _ in
            guard let self, !self.released else { return }
            let playing = player.timeControlStatus == .playing
            DispatchQueue.main.async { [weak self] in
                guard let self, !self.released else { return }
                self.onPlaying?(playing)
            }
        }

        let interval = CMTime(seconds: 0.25, preferredTimescale: 600)
        timeObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
            guard let self, !self.released else { return }
            let sec = time.seconds
            if sec.isFinite && sec >= 0 {
                self.onTime?(sec)
            }
        }

        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: item,
            queue: .main
        ) { [weak self] _ in
            guard let self, !self.released else { return }
            self.player.pause()
            self.player.seek(to: .zero)
            self.onTime?(0)
            self.onPlaying?(false)
            self.onEnd?()
        }
    }

    func play() {
        guard !released else { return }
        wantsToPlay = true
        if didActivateAudioSession {
            if isSessionOn { player.play() }
            return
        }
        didActivateAudioSession = true
        audioSession.activate { [weak self] in
            guard let self, !released else { return }
            isSessionOn = true
            if wantsToPlay { player.play() }
        }
    }

    func pause() {
        guard !released else { return }
        wantsToPlay = false
        player.pause()
    }

    func seekToStart() {
        guard !released else { return }
        player.seek(to: .zero)
    }

    func seek(to seconds: Double) {
        guard !released, seconds.isFinite else { return }
        let time = CMTime(seconds: max(0, seconds), preferredTimescale: 600)
        player.seek(to: time, toleranceBefore: .zero, toleranceAfter: .zero)
    }

    func stopAndRelease() {
        guard !released else { return }
        released = true
        player.pause()
        if let obs = timeObserver {
            player.removeTimeObserver(obs)
            timeObserver = nil
        }
        statusObservation?.invalidate()
        statusObservation = nil
        rateObservation?.invalidate()
        rateObservation = nil
        if let end = endObserver {
            NotificationCenter.default.removeObserver(end)
            endObserver = nil
        }
        player.replaceCurrentItem(with: nil)
        if didActivateAudioSession {
            didActivateAudioSession = false
            audioSession.deactivateWithNotifyOthers()
        }
        onDuration = nil
        onTime = nil
        onPlaying = nil
        onEnd = nil
        onError = nil
    }
}

// MARK: - AudioPreviewService (Exact port of src/features/comfy-node/services/audio-preview.ts)

struct AudioPlaybackEvents {
    var onTime: (Double) -> Void
    var onPlaying: (Bool) -> Void
    var onDuration: (Double) -> Void = { _ in }
    var onEnd: () -> Void
    var onError: () -> Void
}

@MainActor
final class AudioPreviewPlayback {
    private let player: AudioPreviewPlayerProtocol
    private weak var service: AudioPreviewService?
    private let cacheKey: String
    private var released = false

    init(
        player: AudioPreviewPlayerProtocol,
        service: AudioPreviewService,
        cacheKey: String,
        events: AudioPlaybackEvents
    ) {
        self.player = player
        self.service = service
        self.cacheKey = cacheKey

        player.setEventHandlers(
            onDuration: { [weak self] dur in
                guard let self, !self.released, let dur, dur.isFinite, dur > 0 else { return }
                self.service?.rememberDuration(dur, forKey: self.cacheKey)
                events.onDuration(dur)
            },
            onTime: { [weak self] sec in
                guard let self, !self.released else { return }
                events.onTime(sec)
            },
            onPlaying: { [weak self] playing in
                guard let self, !self.released else { return }
                events.onPlaying(playing)
            },
            onEnd: { [weak self] in
                guard let self, !self.released else { return }
                events.onEnd()
            },
            onError: { [weak self] in
                guard let self, !self.released else { return }
                events.onError()
            }
        )
    }

    func play() {
        guard !released else { return }
        service?.activatePlayback(self)
        player.play()
    }

    func pause() {
        guard !released else { return }
        player.pause()
    }

    func seek(to seconds: Double) {
        guard !released else { return }
        player.seek(to: seconds)
    }

    func stopAndRelease() {
        guard !released else { return }
        released = true
        service?.deactivatePlayback(self)
        player.stopAndRelease()
    }
}

/// Manages Load Audio duration probing (one muted player released immediately on settle, cached per URL)
/// and single-active-player audio preview playback.
@MainActor
final class AudioPreviewService: ObservableObject {
    static let shared = AudioPreviewService()

    enum CachedDuration: Equatable {
        case known(Double)
        case unreadable
    }

    @Published private(set) var durations: [String: CachedDuration] = [:]

    private var pendingProbes: [String: Task<Double?, Never>] = [:]
    private weak var activePlayback: AudioPreviewPlayback?
    private let probeTimeoutSeconds: TimeInterval
    private let makePlayer: (URL, [String: String]) -> AudioPreviewPlayerProtocol

    init(
        probeTimeoutSeconds: TimeInterval = 15.0,
        makePlayer: @escaping (URL, [String: String]) -> AudioPreviewPlayerProtocol = { url, headers in
            AVAudioPreviewPlayer(url: url, headers: headers)
        }
    ) {
        self.probeTimeoutSeconds = probeTimeoutSeconds
        self.makePlayer = makePlayer
    }

    func peekDuration(forKey key: String) -> CachedDuration? {
        durations[key]
    }

    func forgetDuration(forKey key: String) {
        durations.removeValue(forKey: key)
    }

    func rememberDuration(_ duration: Double?, forKey key: String) {
        if let duration, duration.isFinite, duration > 0 {
            durations[key] = .known(duration)
        } else {
            durations[key] = .unreadable
        }
    }

    /// Probes audio duration once using a muted player that is released as soon as the duration is known.
    /// - Deduplicates concurrent probes for the same cache key.
    /// - Error settles on `nil` and caches `.unreadable`.
    /// - Timeout settles on `nil` WITHOUT caching so a later retry succeeds when the server returns.
    func probeDuration(url: URL, headers: [String: String] = [:], cacheKey: String) async -> Double? {
        if let cached = durations[cacheKey] {
            switch cached {
            case .known(let d): return d
            case .unreadable: return nil
            }
        }
        if let existing = pendingProbes[cacheKey] {
            return await existing.value
        }

        let player = makePlayer(url, headers)
        player.isMuted = true

        let task = Task<Double?, Never> { @MainActor [weak self] in
            guard let self else {
                player.stopAndRelease()
                return nil
            }
            return await withCheckedContinuation { continuation in
                var settled = false
                var timeoutTask: Task<Void, Never>?

                let finish: (Double?, Bool) -> Void = { duration, keep in
                    guard !settled else { return }
                    settled = true
                    timeoutTask?.cancel()
                    player.stopAndRelease()
                    self.pendingProbes.removeValue(forKey: cacheKey)
                    if keep {
                        self.rememberDuration(duration, forKey: cacheKey)
                    }
                    continuation.resume(returning: duration)
                }

                player.setEventHandlers(
                    onDuration: { dur in
                        let valid = dur.flatMap { $0.isFinite && $0 > 0 ? $0 : nil }
                        finish(valid, true)
                    },
                    onTime: { _ in },
                    onPlaying: { _ in },
                    onEnd: {},
                    onError: {
                        finish(nil, true)
                    }
                )

                let timeoutNs = UInt64(max(0.01, self.probeTimeoutSeconds) * 1_000_000_000)
                timeoutTask = Task { @MainActor in
                    try? await Task.sleep(nanoseconds: timeoutNs)
                    if !Task.isCancelled {
                        finish(nil, false)
                    }
                }
            }
        }

        pendingProbes[cacheKey] = task
        return await task.value
    }

    func createPlayback(
        url: URL,
        headers: [String: String] = [:],
        cacheKey: String,
        events: AudioPlaybackEvents
    ) -> AudioPreviewPlayback {
        let player = makePlayer(url, headers)
        return AudioPreviewPlayback(player: player, service: self, cacheKey: cacheKey, events: events)
    }

    fileprivate func activatePlayback(_ playback: AudioPreviewPlayback) {
        if let current = activePlayback, current !== playback {
            current.pause()
        }
        activePlayback = playback
    }

    fileprivate func deactivatePlayback(_ playback: AudioPreviewPlayback) {
        if activePlayback === playback {
            activePlayback = nil
        }
    }
}
