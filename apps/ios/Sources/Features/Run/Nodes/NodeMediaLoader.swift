import SwiftUI

/// The picture, the facts and the sound of a file that a node reads.
@MainActor
@Observable
final class NodeMediaLoader {
    struct Source: Equatable {
        let descriptor: NodeMediaInputDescriptor
        let file: String
        let connection: ServerConnection?
        /// The node's own page has room for a large picture.
        var isLarge = false

        var cacheKey: String {
            let server = connection.map { "\($0.id)@\($0.revision)" } ?? "local"
            let place = (isLarge ? "::large" : "") + (descriptor.isMask ? "::mask" : "")
            return "\(descriptor.kind.rawValue)::\(server)::\(file)::\(place)"
        }

        var isVideoFile: Bool { descriptor.kind == .video && NodeMediaHelpers.videoPreviewKind(for: file) == .video }
        var isPlayableSound: Bool { descriptor.kind == .audio && NodeMediaHelpers.isAudioPlayableOnIOS(file) }

        static func == (lhs: Source, rhs: Source) -> Bool { lhs.cacheKey == rhs.cacheKey }
    }

    private(set) var image: UIImage?
    private(set) var video: InputVideoSource?
    private(set) var duration: Double?
    private(set) var position: Double?
    private(set) var isPlaying = false
    @ObservationIgnored private var playback: AudioPreviewPlayback?

    /// Nothing is shown for a file that is gone.
    func load(_ source: Source?, store: AppStore) async {
        stop()
        guard let source else {
            (image, video, duration) = (nil, nil, nil)
            return
        }
        switch source.descriptor.kind {
        case .image:
            await show(source, store: store)
        case .video:
            if source.isVideoFile { await poster(source, store: store) } else { await show(source, store: store) }
            await facts(source, store: store)
        case .audio:
            image = nil
            guard source.isPlayableSound, let place = place(of: source, store: store) else { return }
            let seconds = await AudioPreviewService.shared.probeDuration(
                url: place.url, headers: place.headers, cacheKey: source.cacheKey
            )
            if !Task.isCancelled { duration = seconds }
        }
    }

    private func place(of source: Source, store: AppStore) -> (url: URL, headers: [String: String])? {
        guard let connection = source.connection else { return nil }
        return store.comfyClient.inputViewURLAndHeaders(connection: connection, token: store.token(for: connection), value: source.file)
    }

    private func show(_ source: Source, store: AppStore) async {
        let size = source.isLarge ? PortalImageCache.Preset.cardStage : PortalImageCache.Preset.gridThumbnail
        let cache = PortalImageCache.shared, key = source.cacheKey
        if let known = cache.cachedImage(forKey: key, maxPixelSize: size) ?? NodeMediaPreviewCache.shared.image(forKey: key) {
            image = known
            return
        }
        image = nil
        // A mask lives in the alpha channel, which a preview would drop. A video poster frame has no preview at all.
        guard let connection = source.connection,
              NodeMediaHelpers.videoPreviewKind(for: source.file) != .none || source.descriptor.kind == .image,
              let data = try? await store.comfyClient.fetchInputMediaData(
                connection: connection, token: store.token(for: connection), value: source.file,
                preview: source.descriptor.isMask ? nil : "webp;70"
              ),
              let loaded = await cache.loadImage(from: data, cacheKey: key, maxPixelSize: size), !Task.isCancelled
        else { return }
        NodeMediaPreviewCache.shared.setImage(loaded, forKey: key)
        image = loaded
    }

    private func poster(_ source: Source, store: AppStore) async {
        if NodeMediaPreviewCache.shared.image(forKey: source.cacheKey) == nil { image = nil }
        guard let place = place(of: source, store: store) else { return }
        let frame = await NodeVideoPosterLoader.loadPoster(url: place.url, headers: place.headers, cacheKey: source.cacheKey)
        if !Task.isCancelled { image = frame }
    }

    private func facts(_ source: Source, store: AppStore) async {
        let cache = NodeMediaPreviewCache.shared
        if let known = cache.videoInfo(forKey: source.cacheKey) {
            video = known
            return
        }
        video = nil
        guard let connection = source.connection,
              let found = await store.comfyClient.fetchVideoInfo(
                connection: connection, token: store.token(for: connection), value: source.file
              ), !Task.isCancelled else { return }
        cache.setVideoInfo(found, forKey: source.cacheKey)
        video = found
    }

    // MARK: Sound

    func togglePlayback(_ source: Source, store: AppStore) {
        if playback == nil {
            guard let place = place(of: source, store: store) else { return }
            playback = AudioPreviewService.shared.createPlayback(
                url: place.url, headers: place.headers, cacheKey: source.cacheKey,
                events: AudioPlaybackEvents(
                    onTime: { [weak self] in self?.position = $0 },
                    onPlaying: { [weak self] in self?.isPlaying = $0 },
                    onEnd: { [weak self] in
                        self?.isPlaying = false
                        self?.position = 0
                    },
                    onError: { [weak self, weak store] in
                        self?.stop()
                        store?.showToast("Could not play this audio file")
                    }
                )
            )
        }
        if isPlaying { playback?.pause() } else { playback?.play() }
        isPlaying.toggle()
    }

    func stop() {
        playback?.stopAndRelease()
        playback = nil
        if isPlaying { isPlaying = false }
        if position != nil { position = nil }
    }
}
