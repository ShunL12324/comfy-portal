import SwiftUI

/// Avoid presenting the first page of a server listing as the complete library.
struct LibraryFilterCounts: Equatable {
    let total: Int?
    let images: Int?
    let videos: Int?
    let audio: Int?

    static let unknown = LibraryFilterCounts(uploads: nil)

    init(generated catalog: GalleryCatalogSnapshot) {
        total = catalog.totalCount
        images = catalog.imageCount
        videos = catalog.videoCount
        audio = catalog.audioCount
    }

    init(uploads snapshot: ServerAssetsSnapshot?) {
        guard let snapshot, !snapshot.assets.isEmpty || (!snapshot.isLoading && !snapshot.isUnread && snapshot.lastError == nil) else {
            total = nil
            images = nil
            videos = nil
            audio = nil
            return
        }
        let files = snapshot.assets
        let knownTotal = max(files.count, snapshot.totalCount)
        let partial = snapshot.hasMore || knownTotal > files.count
        total = partial && knownTotal == files.count ? nil : knownTotal
        let loadedImages = partial ? nil : files.count { $0.kind == .image }
        images = loadedImages
        videos = loadedImages.map { files.count - $0 }
        audio = nil
    }

    func choices(including selected: GalleryMediaFilter) -> [GalleryMediaFilter] {
        var choices: [GalleryMediaFilter] = [.all, .images, .videos]
        // Leave Audio reachable when a deletion or server change empties its results.
        if let audio, audio > 0 || selected == .audio { choices.append(.audio) }
        return choices
    }

    subscript(_ filter: GalleryMediaFilter) -> Int? {
        switch filter {
        case .all: total
        case .images: images
        case .videos: videos
        case .audio: audio
        }
    }
}

/// One media kind each, with its count.
struct LibraryFilterChips: View {
    @Binding var media: GalleryMediaFilter
    let counts: LibraryFilterCounts
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        PortalChips(selection: $media, choices: counts.choices(including: media).map {
            .init(value: $0, title: $0.rawValue, count: counts[$0], identifier: "library.filter.\($0.rawValue.lowercased())")
        })
        .accessibilityHidden(!enabled)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("library.filters")
    }
}
