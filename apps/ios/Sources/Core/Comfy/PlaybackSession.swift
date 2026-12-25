import AVFoundation

// MARK: - Sound while something plays
// Films and sounds are what you came to hear, so they also sound with the silent switch on. Everything else in
// the app is silent and lets the music of other apps play on.

/// Everyone who plays holds the session. The last one to let go gives it back.
final class PlaybackSession: @unchecked Sendable {
    /// What is asked of the system. The calls can take a while, so they do not run on the main thread.
    struct System {
        var start: () -> Void
        var stop: () -> Void

        static let device = System(start: {
            let session = AVAudioSession.sharedInstance()
            try? session.setCategory(.playback, mode: .default)
            try? session.setActive(true)
        }, stop: {
            let session = AVAudioSession.sharedInstance()
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            try? session.setCategory(.ambient, options: .mixWithOthers)
        })
    }

    static let shared = PlaybackSession()

    private let system: System
    /// From one film to the next the music of another app must not come up in between.
    private let grace: TimeInterval
    private let queue = DispatchQueue(label: "comfy-portal.playback-session", qos: .userInitiated)
    private var holders = 0
    private var isOn = false

    init(system: System = .device, grace: TimeInterval = 0.4) {
        self.system = system
        self.grace = grace
    }

    /// Returns when the session is on.
    func hold() { queue.sync { take() } }

    /// Goes on, on the main thread, when the session is on.
    func hold(then go: @escaping @MainActor () -> Void) {
        queue.async { [self] in
            take()
            DispatchQueue.main.async { MainActor.assumeIsolated(go) }
        }
    }

    func release() {
        queue.async { [self] in
            holders = max(0, holders - 1)
            guard holders == 0 else { return }
            queue.asyncAfter(deadline: .now() + grace) { [self] in
                guard holders == 0, isOn else { return }
                isOn = false
                system.stop()
            }
        }
    }

    private func take() {
        holders += 1
        guard !isOn else { return }
        isOn = true
        system.start()
    }
}
