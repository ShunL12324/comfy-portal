import AVFoundation
import SwiftUI

// MARK: - What goes into a run, in the full screen
// Files of a node and pictures attached to a message. Only to look at: the page below changes them.

struct InputFile: Identifiable, Equatable {
    let id: String
    let name: String
    let isFilm: Bool
    var localURL: URL?
    var connection: ServerConnection?
    var thumbnail: UIImage?

    init(id: String, name: String, isFilm: Bool = false, localURL: URL? = nil, connection: ServerConnection? = nil, thumbnail: UIImage? = nil) {
        self.id = id
        self.name = name
        // An animated picture has the ending of a film for some nodes, and no player for it.
        self.isFilm = isFilm && NodeMediaHelpers.videoPreviewKind(for: name) == .video
        self.localURL = localURL
        self.connection = connection
        self.thumbnail = thumbnail
    }
}

struct InputViewer: View {
    @EnvironmentObject private var store: AppStore
    let files: [InputFile]
    let home: (String) -> ViewerHome?
    let onShow: (String) -> Void
    let onClosed: () -> Void
    @State private var model: ViewerModel

    init(
        files: [InputFile], first: String, home: @escaping (String) -> ViewerHome?, onShow: @escaping (String) -> Void = { _ in },
        onClosed: @escaping () -> Void
    ) {
        self.files = files
        self.home = home
        self.onShow = onShow
        self.onClosed = onClosed
        _model = State(initialValue: ViewerModel(items: files.map { ViewerItem(id: $0.id, kind: $0.isFilm ? .video : .image) }, first: first))
    }

    var body: some View {
        Viewer(
            model: model, media: media, caption: caption, home: home, onShow: onShow, onClosed: onClosed
        ) { _ in
            EmptyView()
        } more: { _ in
            Color.clear.frame(width: PortalChrome.control, height: PortalChrome.control)
        } settings: { _ in
            EmptyView()
        }
    }

    private func file(_ id: String) -> InputFile? { files.first { $0.id == id } }

    private func caption(_ id: String) -> ViewerCaption {
        ViewerCaption(
            title: file(id).map { NodeMediaHelpers.displayedMediaName($0.name) } ?? "",
            detail: files.count > 1 ? "\((files.firstIndex { $0.id == id } ?? 0) + 1) of \(files.count)" : ""
        )
    }

    private var media: ViewerMedia {
        ViewerMedia(
            poster: { id in
                guard let file = file(id) else { return nil }
                let warm = file.localURL.flatMap {
                    PortalImageCache.shared.cachedImage(for: $0, maxPixelSize: PortalImageCache.Preset.fullViewer, allowFallbackBucket: true)
                }
                return warm ?? file.thumbnail
            },
            picture: { id in await file(id).asyncFlatMap(picture) },
            player: { id in file(id).flatMap(player) }
        )
    }

    private func picture(_ file: InputFile) async -> UIImage? {
        if file.isFilm { return file.thumbnail }
        if let url = file.localURL,
           let image = await PortalImageCache.shared.loadImage(from: url, maxPixelSize: PortalImageCache.Preset.fullViewer) { return image }
        guard let connection = file.connection, let data = try? await store.comfyClient.fetchInputMediaData(
            connection: connection, token: store.token(for: connection), value: file.name
        ) else { return nil }
        return await PortalImageCache.shared.loadImage(from: data, cacheKey: nil, maxPixelSize: PortalImageCache.Preset.fullViewer)
    }

    private func player(_ file: InputFile) -> AVPlayer? {
        guard file.isFilm else { return nil }
        if let url = file.localURL { return AVPlayer(url: url) }
        guard let connection = file.connection, let place = store.comfyClient.inputViewURLAndHeaders(
            connection: connection, token: store.token(for: connection), value: file.name
        ) else { return nil }
        guard !place.headers.isEmpty else { return AVPlayer(url: place.url) }
        return AVPlayer(playerItem: AVPlayerItem(asset: AVURLAsset(
            url: place.url, options: ["AVURLAssetHTTPHeaderFieldsKey": place.headers]
        )))
    }
}

private extension Optional {
    func asyncFlatMap<Result>(_ next: (Wrapped) async -> Result?) async -> Result? {
        guard let self else { return nil }
        return await next(self)
    }
}

/// The viewer has its own way in and out. The cover it lies in must not add another.
@MainActor
func withoutMotion(_ change: () -> Void) {
    var plain = Transaction()
    plain.disablesAnimations = true
    withTransaction(plain, change)
}
