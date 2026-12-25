import PhotosUI
import SwiftUI

/// Where the file of a node comes from.
enum NodeMediaSource: String {
    case server = "Server"
    case photos = "Photos"
    case gallery = "Gallery"

    /// A sound is not in Photos. It comes in through Upload.
    static func choices(for kind: NodeMediaKind) -> [Self] {
        kind == .audio ? [.server, .gallery] : [.server, .photos, .gallery]
    }
}

/// A file for a node: one the server has, a photo, or a result of an earlier run. Upload brings in anything else.
struct NodeMediaPicker<Gallery: View>: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let node: LibraryPickerSheet.NodeDestination
    @Binding var galleryQuery: String
    @ViewBuilder let gallery: () -> Gallery

    @State private var source = NodeMediaSource.server
    @State private var serverQuery = ""
    @State private var photo: PhotosPickerItem?
    @State private var showsFiles = false
    @State private var showsCamera = false
    @State private var capture: UIImage?
    @State private var failure: String?
    @State private var pending: Import?

    private struct Import: Identifiable {
        let id = UUID()
        let load: @Sendable () async throws -> NodeMediaFile
    }

    private var kind: NodeMediaKind { node.target.descriptor.kind }

    var body: some View {
        content
            .portalPage(node.target.descriptor.pickerTitle.capitalized, keepsHeight: true)
            .toolbar { toolbar }
            .disabled(pending != nil)
            .overlay {
                if pending != nil {
                    ProgressView("Preparing file…")
                        .portalFont(.subheadline)
                        .padding(PortalSpacing.lg)
                        .portalLiquidGlass(in: .rect(cornerRadius: PortalRadius.large, style: .continuous), interactive: false)
                }
            }
            .onChange(of: source) { _, _ in PortalKeyboardHelper.dismiss() }
            .fileImporter(isPresented: $showsFiles, allowedContentTypes: kind.acceptedFileTypes) { result in
                switch result {
                case .success(let url):
                    let kind = kind
                    pending = Import { try NodeMediaFile.importFile(url, kind: kind) }
                case .failure(let error):
                    if (error as NSError).code != NSUserCancelledError { failure = "Choose another file and try again." }
                }
            }
            .camera(isPresented: $showsCamera, onDismiss: takeCapture) { capture = $0 }
            .task(id: pending?.id) {
                guard let request = pending else { return }
                await prepare(request)
            }
            .alert("File Unavailable", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
                Button("OK", role: .cancel) {}
            } message: { Text(failure ?? "") }
    }

    private var content: some View {
        Group {
            switch source {
            case .server:
                NodeServerFiles(
                    descriptor: node.target.descriptor, connection: node.connection, classType: node.classType,
                    currentValue: node.currentValue, query: serverQuery, onSelect: node.onServerFile
                )
            case .photos: photos
            case .gallery: gallery()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .portalPageHead { tools }
    }

    /// What to look through, then what to look for in it.
    private var tools: some View {
        VStack(spacing: PortalSpacing.xxs) {
            PortalChips(selection: $source, choices: NodeMediaSource.choices(for: kind).map {
                .init(value: $0, title: $0.rawValue, identifier: "node.media.source.\($0.rawValue.lowercased())")
            })
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("node.media.sources")
            if source == .server {
                PortalSearchField(placeholder: "Filename or folder", text: $serverQuery)
            } else if source == .gallery {
                PortalSearchField(placeholder: "Workflow or seed", text: $galleryQuery)
            }
        }
    }

    private var photos: some View {
        PhotosPicker(
            selection: $photo, matching: kind == .video ? .videos : .images, preferredItemEncoding: .current
        ) { Text("Choose from Photos") }
            .photosPickerStyle(.inline)
            .photosPickerDisabledCapabilities(.selectionActions)
            .onChange(of: photo) { _, item in
                guard let item else { return }
                let kind = kind
                pending = Import { try await NodeMediaFile.photo(item, kind: kind) }
            }
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            upload
                .tint(PortalTheme.ink)
                .accessibilityIdentifier("node.media.upload")
                .disabled(node.connection == nil || pending != nil)
        }
        PortalSheetClose { dismiss() }
    }

    @ViewBuilder
    private var upload: some View {
        if kind == .audio {
            Button { showsFiles = true } label: { PortalLabel("Upload from Files", glyph: .upload) }
        } else {
            Menu {
                if source != .photos {
                    Button { source = .photos } label: { PortalLabel("Photos", glyph: .gallery) }
                }
                Button { showsFiles = true } label: { PortalLabel("Files", glyph: .folder) }
                if kind == .image && CameraPage.isAvailable {
                    Button { showsCamera = true } label: { PortalLabel("Camera", glyph: .camera) }
                }
            } label: {
                PortalLabel("Upload", glyph: .upload)
            }
        }
    }

    private func takeCapture() {
        guard let image = capture else { return }
        capture = nil
        pending = Import {
            guard let data = image.jpegData(compressionQuality: 0.92) else { throw CocoaError(.fileReadCorruptFile) }
            return try NodeMediaFile.image(data: data)
        }
    }

    @MainActor private func prepare(_ request: Import) async {
        defer {
            if pending?.id == request.id {
                photo = nil
                pending = nil
            }
        }
        do {
            let file = try await Task.detached(priority: .userInitiated, operation: request.load).value
            guard !Task.isCancelled, request.id == pending?.id else { file.cleanup(); return }
            guard node.isCurrent(in: store) else {
                file.cleanup()
                failure = "The server changed. Reopen the input to choose a file."
                return
            }
            node.onFile(file)
            dismiss()
        } catch {
            if !Task.isCancelled { failure = "Choose another file and try again." }
        }
    }
}
