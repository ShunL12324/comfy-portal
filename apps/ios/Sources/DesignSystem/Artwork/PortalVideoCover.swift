import AVFoundation
import CryptoKit
import SwiftUI
import UIKit

// MARK: - Video covers
// A workflow cover can be a video (a generated video, a Gallery video, or one picked from Photos / Files).
// Covers keep pointing at the media file; whether it is a video follows from the file. Everywhere a cover is
// a still (lists, search, Run, Queue, server rows, the Home glow) the video shows its poster frame, written
// once to Caches and reused. Only the Recent card the shelf has settled on plays the video itself: muted,
// looping, video track only (it never takes the audio session), and not with Reduce Motion or Low Power.

enum PortalVideoCover {
    static let videoExtensions: Set<String> = ["mp4", "mov", "m4v", "webm", "mkv", "avi", "3gp"]

    static func isVideo(_ url: URL?) -> Bool {
        guard let url else { return false }
        return videoExtensions.contains(url.pathExtension.lowercased())
    }

    static func isVideo(filename: String?) -> Bool {
        guard let filename else { return false }
        return videoExtensions.contains((filename as NSString).pathExtension.lowercased())
    }

    /// Whether the Recent card may play now (system settings that ask apps to calm down).
    static var allowsPlayback: Bool {
        !UIAccessibility.isReduceMotionEnabled && !ProcessInfo.processInfo.isLowPowerModeEnabled
    }
}

/// Poster frames for video covers: one JPEG per video file (path + file stamp) in Caches.
enum PortalVideoPoster {
    private static let directory: URL = {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let dir = caches.appendingPathComponent("CoverPosters", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    /// Where the poster of `video` lives (whether or not it exists yet). Changes when the file changes.
    static func posterURL(for video: URL, stamp knownStamp: String? = nil) -> URL {
        let stamp = knownStamp ?? PortalImageCache.fileStamp(forPath: video.path) ?? "0"
        let digest = SHA256.hash(data: Data("\(video.path)#\(stamp)".utf8))
        let name = digest.prefix(12).map { String(format: "%02x", $0) }.joined()
        return directory.appendingPathComponent("\(name).jpg")
    }

    /// The poster if it has been written already.
    static func cachedPoster(for video: URL) -> URL? {
        let url = posterURL(for: video)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    /// The poster, writing it first if needed. Nil when the file cannot be decoded (e.g. WebM on iOS).
    static func poster(for video: URL) async -> URL? {
        if let cached = cachedPoster(for: video) { return cached }
        return await Generator.shared.poster(for: video, at: posterURL(for: video))
    }

    static func remove(for video: URL) {
        try? FileManager.default.removeItem(at: posterURL(for: video))
    }

    /// One generation per file at a time.
    private actor Generator {
        static let shared = Generator()
        private var inFlight: [URL: Task<URL?, Never>] = [:]

        func poster(for video: URL, at target: URL) async -> URL? {
            if let running = inFlight[target] { return await running.value }
            let task = Task.detached(priority: .utility) { () -> URL? in
                await PortalVideoPoster.render(video: video, to: target)
            }
            inFlight[target] = task
            let result = await task.value
            inFlight[target] = nil
            return result
        }
    }

    static func render(video: URL, to target: URL) async -> URL? {
        let asset = AVURLAsset(url: video)
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 1600, height: 1600)
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = CMTime(seconds: 0.5, preferredTimescale: 600)
        var frame: CGImage?
        for seconds in [0.1, 0.0] where frame == nil {
            frame = try? await generator.image(at: CMTime(seconds: seconds, preferredTimescale: 600)).image
        }
        guard let frame, let data = UIImage(cgImage: frame).jpegData(compressionQuality: 0.86) else { return nil }
        do {
            try data.write(to: target, options: .atomic)
            return target
        } catch {
            return nil
        }
    }
}

// MARK: - The first frame of a film

extension AVPlayerLayer {
    /// AVFoundation brings a new film from its own size in pixels to the size of the layer with an animation of
    /// 0.25 s, so the first frames are seen too large. This ends it: call it as the film is shown.
    func settleFilm() { Self.settle(self) }

    private static func settle(_ layer: CALayer) {
        layer.sublayers?.forEach {
            $0.removeAllAnimations()
            settle($0)
        }
    }
}

// MARK: - Looping player (the settled Recent card)

/// Muted, looping, aspect-filled video. It plays a video-only copy of the item, so it never claims the
/// audio session or stops the user's music, and fades in only once the first frame is on screen (the poster
/// underneath stays visible until then — no black flash).
struct PortalLoopingVideoView: UIViewRepresentable {
    let url: URL

    func makeUIView(context: Context) -> PlayerView {
        let view = PlayerView()
        view.play(url)
        return view
    }

    func updateUIView(_ view: PlayerView, context: Context) {
        if view.currentURL != url { view.play(url) }
    }

    static func dismantleUIView(_ view: PlayerView, coordinator: ()) {
        view.stop()
    }

    final class PlayerView: UIView {
        override class var layerClass: AnyClass { AVPlayerLayer.self }
        private var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
        private var player: AVQueuePlayer?
        private var looper: AVPlayerLooper?
        private var readyObservation: NSKeyValueObservation?
        private var loadTask: Task<Void, Never>?
        private(set) var currentURL: URL?

        override init(frame: CGRect) {
            super.init(frame: frame)
            isUserInteractionEnabled = false
            playerLayer.videoGravity = .resizeAspectFill
            playerLayer.opacity = 0
        }

        required init?(coder: NSCoder) { nil }

        func play(_ url: URL) {
            stop()
            currentURL = url
            loadTask = Task { @MainActor [weak self] in
                guard let item = await Self.videoOnlyItem(url), !Task.isCancelled, let self else { return }
                let player = AVQueuePlayer()
                player.isMuted = true
                player.preventsDisplaySleepDuringVideoPlayback = false
                self.looper = AVPlayerLooper(player: player, templateItem: item)
                self.player = player
                self.playerLayer.player = player
                self.readyObservation = self.playerLayer.observe(\.isReadyForDisplay, options: [.initial, .new]) { layer, _ in
                    guard layer.isReadyForDisplay else { return }
                    DispatchQueue.main.async {
                        layer.settleFilm()
                        CATransaction.begin()
                        CATransaction.setAnimationDuration(PortalMotion.crossfadeDuration)
                        layer.opacity = 1
                        CATransaction.commit()
                    }
                }
                player.play()
            }
        }

        func stop() {
            loadTask?.cancel()
            loadTask = nil
            readyObservation = nil
            player?.pause()
            looper?.disableLooping()
            looper = nil
            player = nil
            playerLayer.player = nil
            playerLayer.opacity = 0
            currentURL = nil
        }

        private static func videoOnlyItem(_ url: URL) async -> AVPlayerItem? {
            let asset = AVURLAsset(url: url)
            guard let track = try? await asset.loadTracks(withMediaType: .video).first,
                  let duration = try? await asset.load(.duration), duration.seconds > 0 else { return nil }
            let composition = AVMutableComposition()
            guard let videoTrack = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
                return nil
            }
            do {
                try videoTrack.insertTimeRange(CMTimeRange(start: .zero, duration: duration), of: track, at: .zero)
            } catch {
                return nil
            }
            videoTrack.preferredTransform = (try? await track.load(.preferredTransform)) ?? .identity
            return AVPlayerItem(asset: composition)
        }
    }
}

// MARK: - Movies from Photos

/// A movie picked in Photos, copied to a temporary file the app owns.
struct PortalPickedMovie: Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(contentType: .movie) { movie in
            SentTransferredFile(movie.url)
        } importing: { received in
            let ext = received.file.pathExtension.isEmpty ? "mov" : received.file.pathExtension
            let copy = FileManager.default.temporaryDirectory
                .appendingPathComponent("cover-\(UUID().uuidString)")
                .appendingPathExtension(ext)
            try FileManager.default.copyItem(at: received.file, to: copy)
            return PortalPickedMovie(url: copy)
        }
    }
}
