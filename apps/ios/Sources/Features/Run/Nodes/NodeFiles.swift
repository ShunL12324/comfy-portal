import SwiftUI

/// A file a node works with: its picture, what it is for, its name.
struct NodeFileLine<Thumb: View, Accessory: View>: View {
    let label: String
    let name: String
    var detail: String?
    var isProblem = false
    @ViewBuilder let thumb: () -> Thumb
    @ViewBuilder let accessory: () -> Accessory
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(spacing: PortalSpacing.md) {
            PortalThumb(.file, picture: thumb)
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: label)
                    .portalFont(.footnote, weight: .semibold)
                    .foregroundStyle(PortalTheme.ink2)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                Text(verbatim: name)
                    .portalFont(.headline)
                    .foregroundStyle(PortalTheme.ink)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    .lineSpacing(2)
                    .truncationMode(.middle)
                if let detail {
                    Text(verbatim: detail)
                        .portalFont(.footnote)
                        .monospacedDigit()
                        .foregroundStyle(isProblem ? PortalTheme.errorText : PortalTheme.ink2)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                        .lineSpacing(2)
                }
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            accessory().frame(minWidth: 30)
        }
        .nodeMargins(.leading)
        .padding(.trailing, 6)
        .padding(.vertical, PortalSpacing.md)
        .contentShape(Rectangle())
    }
}

// MARK: - Model

/// A model, a LoRA, a text encoder: whatever the graph loads by name.
struct NodeModelRow: View {
    let bench: NodeBench
    let request: ModelPickerRequest
    let name: String

    var body: some View {
        let value = request.currentName(in: bench.node.inputs)
        NodeModelLine(
            label: name, value: value, descriptor: request.descriptor,
            options: request.schema(in: bench.server.schemas)?.options ?? [], server: bench.server, store: bench.store
        ) {
            PortalKeyboardHelper.dismiss()
            bench.actions.desk.model = RunModelTarget(node: bench.node.id, request: request)
        }
        .accessibilityIdentifier("node.model.pick.\(request.descriptor.folders.first ?? "model")")
    }
}

struct NodeModelLine: View {
    let label: String
    let value: String
    let descriptor: NodeModelInputDescriptor
    let options: [String]
    let server: RunServer
    let store: AppStore
    let open: () -> Void

    private var entry: ServerModelEntry? {
        guard let connection = server.connection else { return nil }
        return store.serverModelsByConnection[connection.id]?.first {
            $0.name == value && descriptor.folders.contains($0.folder)
        }
    }

    var body: some View {
        let isMissing = NodeModelHelpers.isMissingModel(
            value: value, options: options, fromServer: !options.isEmpty, isOptional: descriptor.isOptional
        )
        let isBlank = value.isEmpty || (descriptor.isOptional && NodeModelHelpers.isNoneModelValue(value))
        let split = NodeModelHelpers.splitModelLabel(value)
        let name = isBlank ? (descriptor.isOptional ? "None" : "Choose Model") : NodeModelHelpers.displayStem(split.label)
        let detail = isMissing ? "Not installed on server" : isBlank ? nil : split.folderDescription
        Button(action: open) {
            NodeFileLine(label: label, name: name, detail: detail, isProblem: isMissing) {
                NodeModelThumb(entry: isBlank || isMissing ? nil : entry, isLora: descriptor.folders == ["loras"], connection: server.connection)
            } accessory: {
                PortalIcon(.chevronRight, size: .sm, color: PortalTheme.ink3)
            }
        }
        .buttonStyle(PortalRowHighlightStyle())
        .accessibilityLabel("\(label), \(name)")
        .accessibilityValue(detail ?? "")
    }
}

struct NodeModelThumb: View {
    let entry: ServerModelEntry?
    let isLora: Bool
    let connection: ServerConnection?
    @EnvironmentObject private var store: AppStore

    var body: some View {
        let url = entry.flatMap { entry in connection.flatMap { store.modelPreviewURL(for: entry, connectionId: $0.id) } }
        PortalAsyncFileImage(fileURL: url, maxPixelSize: PortalImageCache.Preset.microThumbnail) {
            PortalIcon(isLora ? .layers : .model, size: .lg, color: PortalTheme.ink3)
        }
        .task(id: entry) {
            guard url == nil, let entry, entry.hasPreview, let connection else { return }
            await store.loadModelPreview(for: entry, connection: connection)
        }
    }
}

// MARK: - Media

/// A picture, a clip or a sound. The thumbnail opens or plays it, the rest of the line picks another one.
struct NodeMediaRow: View {
    let bench: NodeBench
    let key: String
    let descriptor: NodeMediaInputDescriptor
    let name: String

    @State private var loader = NodeMediaLoader()
    @State private var shown: InputFile?
    @State private var places = TilePlaces(radius: PortalThumbSize.file.radius)
    @Environment(\.nodeMargin) private var margin

    private var state: NodeMediaFieldState {
        NodeMediaHelpers.mediaFieldState(
            value: bench.node.inputs[key]?.stringValue ?? "", emptyValue: descriptor.emptyValue,
            serverFiles: bench.files(for: key, descriptor),
            isUploading: bench.uploading == RunUpload(node: bench.node.id, key: key), hasUploadedPreview: false
        )
    }

    var body: some View {
        let state = state, source = source(state), detail = detail(state, source)
        Button(action: pick) {
            NodeFileLine(label: name, name: title(state), detail: detail.text, isProblem: detail.isProblem) {
                thumb(source)
            } accessory: {
                if case .uploading = state {
                    ProgressView()
                } else if !canClear(state) {
                    PortalIcon(.chevronRight, size: .sm, color: PortalTheme.ink3)
                }
            }
        }
        .buttonStyle(PortalRowHighlightStyle())
        .accessibilityLabel("\(name), \(title(state))")
        .accessibilityValue(detail.text ?? "")
        .accessibilityIdentifier("node.media.pick.\(key)")
        .overlay(alignment: .leading) { if let source, canOpen(source) { opener(source) } }
        .overlay(alignment: .trailing) { if canClear(state) { clear } }
        .task(id: source) { await loader.load(source, store: bench.store) }
        .onDisappear { loader.stop() }
        .fullScreenCover(item: $shown) { file in
            InputViewer(files: [file], first: file.id, home: { places.home(of: $0) }) { withoutMotion { shown = nil } }
                .presentationBackground(.clear)
        }
    }

    private func pick() {
        PortalKeyboardHelper.dismiss()
        loader.stop()
        bench.actions.desk.media = NodeMediaTarget(nodeId: bench.node.id, key: key, descriptor: descriptor)
    }

    /// A node that also runs without a file can give it back, on its own page.
    private func canClear(_ state: NodeMediaFieldState) -> Bool {
        guard bench.place == .page else { return false }
        switch state {
        case .selected, .missing: return true
        case .empty, .uploading: return false
        }
    }

    private var clear: some View {
        Button {
            PortalHaptics.selection()
            loader.stop()
            bench.set(.string(descriptor.emptyValue), to: key)
        } label: {
            PortalIcon(.close, size: .sm, color: PortalTheme.ink3)
                .frame(width: PortalChrome.control, height: PortalChrome.control)
                .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle(scale: 0.86))
        .accessibilityLabel("Remove \(descriptor.noun.capitalized)")
        .accessibilityIdentifier("node.media.clear.\(key)")
    }

    // MARK: Words

    private func source(_ state: NodeMediaFieldState) -> NodeMediaLoader.Source? {
        guard case .selected(let file) = state else { return nil }
        return NodeMediaLoader.Source(descriptor: descriptor, file: file, connection: bench.server.connection)
    }

    private func title(_ state: NodeMediaFieldState) -> String {
        state.filename.map { NodeMediaHelpers.displayPath($0).name } ?? "Choose \(descriptor.noun.capitalized)"
    }

    private func detail(_ state: NodeMediaFieldState, _ source: NodeMediaLoader.Source?) -> (text: String?, isProblem: Bool) {
        switch state {
        case .missing: return ("File missing from server", true)
        case .uploading: return ("Uploading…", false)
        case .empty: return (nil, false)
        case .selected(let file):
            let folder = NodeMediaHelpers.displayPath(file).folder
            switch descriptor.kind {
            case .image: return (folder, false)
            case .audio:
                guard source?.isPlayableSound == true else { return ("Preview unavailable", false) }
                let time = NodeMediaHelpers.audioTimeLabel(position: loader.position, duration: loader.duration)
                return (time.isEmpty ? folder : time, false)
            case .video:
                if NodeMediaHelpers.videoPreviewKind(for: file) == .none { return ("Preview unavailable", false) }
                guard let video = loader.video else { return (folder, false) }
                return (NodeMediaHelpers.describeVideo(
                    source: video, params: NodeMediaHelpers.readLoadParams(from: bench.node.inputs)
                ), false)
            }
        }
    }

    // MARK: Thumbnail

    private func canOpen(_ source: NodeMediaLoader.Source) -> Bool {
        switch descriptor.kind {
        case .image: return loader.image != nil
        case .video: return NodeMediaHelpers.videoPreviewKind(for: source.file) != .none
        case .audio: return source.isPlayableSound
        }
    }

    private func thumb(_ source: NodeMediaLoader.Source?) -> some View {
        ZStack {
            if let image = loader.image, source != nil {
                if descriptor.isMask { NodeMaskGrid() }
                Color.clear.overlay { Image(uiImage: image).resizable().scaledToFill() }
                if source?.isVideoFile == true {
                    PortalIcon(.play, size: .sm, color: PortalTheme.onMedia)
                        .frame(width: 28, height: 28)
                        .background(PortalTheme.mediaOverlay, in: Circle())
                }
            } else if descriptor.kind == .audio, source?.isPlayableSound == true {
                sound
            } else {
                PortalIcon(glyph, size: .lg, color: PortalTheme.ink3)
            }
        }
        .opacity(shown == nil ? 1 : 0)
        .background { TileMark(key, in: places) }
    }

    private var glyph: PortalGlyph {
        switch descriptor.kind {
        case .image: return .assets
        case .video: return .video
        case .audio: return .audio
        }
    }

    private var sound: some View {
        PortalIcon(loader.isPlaying ? .pause : .play, size: .md, color: PortalTheme.ink)
            .contentTransition(.opacity)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .overlay(alignment: .bottomLeading) {
                Rectangle()
                    .fill(PortalTheme.signal)
                    .frame(
                        width: PortalThumbSize.file.width * NodeMediaHelpers.audioProgress(position: loader.position, duration: loader.duration),
                        height: 3
                    )
            }
    }

    private func show(_ source: NodeMediaLoader.Source) {
        withoutMotion {
            shown = InputFile(
                id: key, name: source.file, isFilm: source.isVideoFile, connection: source.connection, thumbnail: loader.image
            )
        }
    }

    private func opener(_ source: NodeMediaLoader.Source) -> some View {
        let isSound = descriptor.kind == .audio
        return Button {
            PortalKeyboardHelper.dismiss()
            if isSound { loader.togglePlayback(source, store: bench.store) } else { show(source) }
        } label: {
            Color.clear.contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .frame(width: margin + PortalThumbSize.file.width + PortalSpacing.xs)
        .accessibilityLabel(isSound ? (loader.isPlaying ? "Pause Audio" : "Play Audio") : source.isVideoFile ? "Play Video" : "Preview Image")
        .accessibilityIdentifier("node.media.preview.\(key)")
    }
}

/// Behind a mask: the parts that are cut out show the grid.
private struct NodeMaskGrid: View {
    var body: some View {
        Canvas { context, size in
            let side: CGFloat = 6
            for row in 0...Int(size.height / side) {
                for column in 0...Int(size.width / side) where (row + column).isMultiple(of: 2) {
                    context.fill(Path(CGRect(x: CGFloat(column) * side, y: CGFloat(row) * side, width: side, height: side)),
                                 with: .color(PortalTheme.ink4))
                }
            }
        }
        .accessibilityHidden(true)
    }
}
