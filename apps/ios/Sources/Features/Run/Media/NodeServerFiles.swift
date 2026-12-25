import SwiftUI
import UIKit

/// The files a server offers to an input.
struct NodeServerFiles: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    let descriptor: NodeMediaInputDescriptor
    let connection: ServerConnection?
    let classType: String
    let currentValue: String
    let query: String
    let onSelect: (String) -> Void

    @State private var isRefreshing = false
    @State private var hasFailed = false
    /// Until the first look has ended there is nothing to say about what is missing.
    @State private var hasLooked = false

    private var kind: NodeMediaKind { descriptor.kind }

    private var files: [NodeMediaHelpers.ServerFile]? {
        guard let connection, let options = store.objectInfoByConnection[connection.id]?[classType]?[descriptor.inputKey]?.options else {
            return nil
        }
        return NodeMediaHelpers.serverFiles(in: options, emptyValue: descriptor.emptyValue)
    }

    var body: some View {
        let all = files, words = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches = all?.filter { $0.matches(words) } ?? []
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: PortalSpacing.sm) {
                    if hasFailed && all?.isEmpty == false {
                        PortalNote(text: "Couldn’t refresh. These are the last known files.", glyph: .alert)
                    }
                    if let connection {
                        if kind == .audio { sounds(matches, words) } else { pictures(matches, connection, words) }
                    }
                }
                .padding(.bottom, PortalSpacing.xl)
            }
            .scrollDismissesKeyboard(.interactively)
            .refreshable { await refresh() }
            .onAppear {
                if let index = matches.firstIndex(where: { $0.value == currentValue }), index > 8 {
                    proxy.scrollTo(matches[index].id, anchor: .center)
                }
            }
        }
        .overlay { if matches.isEmpty { empty(isLoading: all == nil && (isRefreshing || !hasLooked), isSearching: !words.isEmpty) } }
        .task {
            if files == nil { await refresh() }
            hasLooked = true
        }
    }

    @ViewBuilder
    private func empty(isLoading: Bool, isSearching: Bool) -> some View {
        let noun = kind.pluralNoun
        if connection == nil {
            PortalEmptyState(icon: .wifiOff, title: "Server unavailable")
        } else if isLoading {
            PortalEmptyState(icon: .folder, title: "Loading \(noun)…", isSpinning: true)
        } else if isSearching {
            PortalEmptyState(icon: .search, title: "No matches", message: "Try another file name.")
        } else if hasFailed {
            PortalEmptyState(icon: .wifiOff, title: "Files unavailable", message: "Check the server connection.", buttonTitle: "Retry") {
                Task { await refresh() }
            }
        } else {
            PortalEmptyState(icon: .folder, title: "No \(noun) on server", message: "Use Upload to add one.")
        }
    }

    private func pictures(_ files: [NodeMediaHelpers.ServerFile], _ connection: ServerConnection, _ words: String) -> some View {
        let fetched = store.objectInfoLoadedAtByConnection[connection.id]?.fetchedAt.timeIntervalSinceReferenceDate ?? 0
        return LazyVGrid(columns: PortalFileTile<EmptyView>.columns(typeSize), spacing: PortalSpacing.plate) {
            ForEach(files) { file in
                let isOn = currentValue == file.value
                Button { choose(file) } label: {
                    PortalFileTile(title: file.name, detail: file.folder, query: words) {
                        ServerMediaThumbnail(kind: kind, connection: connection, filename: file.value, fetched: fetched)
                            .overlay(alignment: .topTrailing) { if isOn { PortalTileCheck() } }
                    }
                }
                .buttonStyle(PortalPressStyle(scale: 0.97))
                .accessibilityAddTraits(isOn ? .isSelected : [])
                .accessibilityIdentifier(identifier(file))
            }
        }
        .padding(.horizontal, PortalSpacing.xl)
    }

    private func sounds(_ files: [NodeMediaHelpers.ServerFile], _ words: String) -> some View {
        LazyVStack(spacing: 0) {
            ForEach(Array(files.enumerated()), id: \.element.id) { index, file in
                let isOn = currentValue == file.value
                Button { choose(file) } label: {
                    PortalListRow(glyph: .audio, title: file.name, detail: file.folder, query: words, hasLine: index > 0) {
                        PortalListCheck(isOn: isOn)
                    }
                }
                .buttonStyle(PortalRowHighlightStyle())
                .accessibilityAddTraits(isOn ? .isSelected : [])
                .accessibilityIdentifier(identifier(file))
            }
        }
    }

    private func identifier(_ file: NodeMediaHelpers.ServerFile) -> String {
        "server.media.option." + (file.name == file.value ? file.name : "item-\(file.index)")
    }

    private func choose(_ file: NodeMediaHelpers.ServerFile) {
        guard let connection,
              store.connections.contains(where: { $0.id == connection.id && $0.revision == connection.revision }),
              files?.contains(where: { $0.value == file.value }) == true else {
            hasFailed = true
            return
        }
        onSelect(file.value)
        dismiss()
    }

    private func refresh() async {
        guard let connection, !isRefreshing else { return }
        isRefreshing = true
        defer { isRefreshing = false }
        let isDone = await store.refreshObjectInfo(for: connection.id)
        guard !Task.isCancelled else { return }
        hasFailed = !isDone
    }
}

private struct ServerMediaThumbnail: View {
    @EnvironmentObject private var store: AppStore
    let kind: NodeMediaKind
    let connection: ServerConnection
    let filename: String
    let fetched: TimeInterval

    @State private var image: UIImage?

    private var cacheKey: String {
        "picker::\(kind.rawValue)::\(connection.id)@\(connection.revision)::\(filename)::\(fetched)"
    }

    var body: some View {
        Color.clear
            .overlay {
                if let image {
                    Image(uiImage: image).resizable().scaledToFill().transition(.opacity)
                } else {
                    PortalIcon(kind == .video ? .video : .assets, size: .lg, color: PortalTheme.ink3)
                }
            }
            .animation(PortalMotion.crossfade, value: image == nil)
            .accessibilityHidden(true)
            .task(id: cacheKey) {
                let key = cacheKey
                let thumbnail = await loadThumbnail(key)
                guard !Task.isCancelled else { return }
                image = thumbnail
            }
    }

    private func loadThumbnail(_ key: String) async -> UIImage? {
        let pixels = PortalImageCache.Preset.gridThumbnail
        if let cached = PortalImageCache.shared.cachedImage(forKey: key, maxPixelSize: pixels)
            ?? NodeMediaPreviewCache.shared.image(forKey: key) {
            return cached
        }
        let token = store.token(for: connection)
        let type = kind == .video ? NodeMediaHelpers.videoPreviewKind(for: filename) : .image
        switch type {
        case .image:
            guard let data = try? await store.comfyClient.fetchInputMediaData(
                connection: connection, token: token, value: filename, preview: "webp;70"
            ), !Task.isCancelled else { return nil }
            return await PortalImageCache.shared.loadImage(from: data, cacheKey: key, maxPixelSize: pixels)
        case .video:
            guard let endpoint = store.comfyClient.inputViewURLAndHeaders(
                connection: connection, token: token, value: filename
            ), !Task.isCancelled else { return nil }
            return await NodeVideoPosterLoader.loadPoster(url: endpoint.url, headers: endpoint.headers, cacheKey: key)
        case .none:
            return nil
        }
    }
}
