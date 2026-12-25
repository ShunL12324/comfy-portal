import SwiftUI

/// The sheet owns its destination until an upload starts. Dismissing the sheet
/// clears the presentation binding, so an action must not look up the target there.
struct NodeMediaTarget: Identifiable {
    let id = UUID()
    let nodeId: String
    let key: String
    let descriptor: NodeMediaInputDescriptor
}

/// The typed picker preserves the caller's draft. A node can select a compatible
/// upload by path or send a local result to its server. Covers and Agent only
/// accept local results and never offer a remote path they cannot consume.
struct LibraryPickerSheet: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    struct NodeDestination {
        let target: NodeMediaTarget
        let connection: ServerConnection?
        let classType: String
        let currentValue: String
        let onServerFile: (String) -> Void
        let onFile: (NodeMediaFile) -> Void

        @MainActor func isCurrent(in store: AppStore) -> Bool {
            guard let connection else { return false }
            return store.connections.contains { $0.id == connection.id && $0.revision == connection.revision }
        }
    }

    private enum Destination {
        case node(NodeDestination)
        case conversation(limit: Int, add: ([GalleryWork]) -> Void)
        case cover(workspaceID: String, pick: (GalleryWork) -> Void)
    }

    private let mediaKind: NodeMediaKind
    private let destination: Destination
    private var attachedFiles = Set<String>()
    @State private var selectedIDs: [String] = []
    @State private var catalog = GalleryCatalogCache()
    @State private var query = ""
    @State private var unavailable = false

    init(
        target: NodeMediaTarget, connection: ServerConnection?, classType: String, currentValue: String,
        onServerFile: @escaping (String) -> Void, onFile: @escaping (NodeMediaFile) -> Void
    ) {
        mediaKind = target.descriptor.kind
        destination = .node(NodeDestination(
            target: target, connection: connection, classType: classType, currentValue: currentValue,
            onServerFile: onServerFile, onFile: onFile
        ))
    }

    init(coverWorkspaceID: String, onPick: @escaping (GalleryWork) -> Void) {
        mediaKind = .image
        destination = .cover(workspaceID: coverWorkspaceID, pick: onPick)
    }

    init(pendingAttachments: [AgentAttachment], onAttach: @escaping ([GalleryWork]) -> Void) {
        mediaKind = .image
        destination = .conversation(limit: max(0, AgentAttachment.limit - pendingAttachments.count), add: onAttach)
        attachedFiles = Set(pendingAttachments.compactMap(\.localFilename))
    }

    private var limit: Int? {
        guard case .conversation(let limit, _) = destination else { return nil }
        return limit
    }

    private var subtitle: String {
        switch destination {
        case .node: return ""
        case .cover: return "Choose a cover"
        case .conversation(let limit, _):
            if !selectedIDs.isEmpty { return "\(selectedIDs.count) of \(limit) selected" }
            return limit == 1 ? "Choose one image" : "Choose up to \(limit) images"
        }
    }

    private var filter: GalleryMediaFilter {
        // A cover can be an image or a video.
        if case .cover = destination { return .all }
        switch mediaKind {
        case .image: return .images
        case .video: return .videos
        case .audio: return .audio
        }
    }

    private func count(in snapshot: GalleryCatalogSnapshot) -> Int {
        if case .cover = destination { return snapshot.imageCount + snapshot.videoCount }
        switch mediaKind {
        case .image: return snapshot.imageCount
        case .video: return snapshot.videoCount
        case .audio: return snapshot.audioCount
        }
    }

    private var works: [GalleryWork] {
        if case .cover(let id, _) = destination {
            return store.galleryWorks.filter { $0.provenance.workspaceId == id && ($0.kind == .image || $0.kind == .video) }
        }
        return store.galleryWorks
    }

    var body: some View {
        NavigationStack {
            Group {
                if case .node(let node) = destination {
                    NodeMediaPicker(node: node, galleryQuery: $query) { results }
                } else {
                    results
                        .modifier(PortalOptionalSearch(isEnabled: true, text: $query, prompt: "Workflow or seed"))
                        .portalPage("Gallery") {
                            if !selectedIDs.isEmpty {
                                PortalCommitButton(
                                    title: selectedIDs.count == 1 ? "Add Image" : "Add \(selectedIDs.count) Images", action: addSelection
                                )
                                .transition(PortalRise())
                                .accessibilityIdentifier("agent.gallery.add")
                            }
                        }
                        .animation(PortalMotion.unfold.animation(reduceMotion), value: selectedIDs.isEmpty)
                        .navigationSubtitle(subtitle)
                        .toolbar { PortalSheetClose { dismiss() } }
                }
            }
        }
        .portalSheet(.large)
        .alert("File Unavailable", isPresented: $unavailable) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Choose another item from Gallery.")
        }
    }

    // MARK: Results of earlier runs

    private var results: some View {
        let snapshot = catalog.snapshot(works: works, filter: filter, searchQuery: query, workspaceFilterId: destinationWorkspaceID)
        let found = snapshot.filteredWorks
        return ScrollView {
            Group {
                if mediaKind == .audio {
                    LazyVStack(spacing: 0) {
                        ForEach(Array(found.enumerated()), id: \.element.id) { index, work in sound(work, hasLine: index > 0) }
                    }
                } else {
                    LazyVGrid(columns: PortalFileTile<EmptyView>.columns(typeSize), spacing: PortalSpacing.plate) {
                        ForEach(found) { tile($0) }
                    }
                    .padding(.horizontal, PortalSpacing.xl)
                }
            }
            .padding(.bottom, PortalSpacing.xl)
        }
        .scrollDismissesKeyboard(.interactively)
        .overlay {
            if !found.isEmpty {
                EmptyView()
            } else if count(in: snapshot) == 0 {
                PortalEmptyState(icon: .gallery, title: "No results yet", message: "Finished runs appear here.")
            } else {
                PortalEmptyState(icon: .search, title: "No matches", message: "Try another workflow name or seed.")
            }
        }
    }

    private var destinationWorkspaceID: String? {
        if case .cover(let id, _) = destination { return id }
        return store.activeWorkspace?.id
    }

    private func tile(_ work: GalleryWork) -> some View {
        let isAttached = attachedFiles.contains(work.localFilename), isChosen = isAttached || selectedIDs.contains(work.id)
        let isEnabled = !isAttached && (limit.map { isChosen || selectedIDs.count < $0 } ?? true)
        return Button { choose(work) } label: {
            PortalFileTile(title: work.provenance.workflowTitle, detail: GalleryDateFormatting.moment(work.createdAt), query: query) {
                GalleryMediaThumbnail(work: work, url: store.persistence.mediaURL(for: work.localFilename), showDuration: true)
                    .modifier(PortalMediaSelection(selecting: limit != nil, selected: isChosen, enabled: isEnabled || isAttached))
            }
        }
        .buttonStyle(PortalPressStyle(scale: 0.97))
        .disabled(!isEnabled)
        .accessibilityAddTraits(isChosen ? .isSelected : [])
        .accessibilityValue(isAttached ? "Already attached" : "")
        .accessibilityLabel("\(work.label), \(work.provenance.workflowTitle), \(work.createdAt.formatted())")
        .accessibilityIdentifier("gallery.input.pick.\(work.id)")
    }

    private func sound(_ work: GalleryWork, hasLine: Bool) -> some View {
        Button { choose(work) } label: {
            PortalListRow(
                glyph: .audio, title: work.provenance.workflowTitle, detail: GalleryDateFormatting.moment(work.createdAt),
                query: query, hasLine: hasLine
            ) { EmptyView() }
        }
        .buttonStyle(PortalRowHighlightStyle())
        .accessibilityIdentifier("gallery.input.pick.\(work.id)")
    }

    // MARK: Choosing

    private func availableURL(for work: GalleryWork) -> URL? {
        let url = store.persistence.mediaURL(for: work.localFilename)
        guard work.provenance.workspaceId == destinationWorkspaceID,
              store.galleryWorks.contains(where: { $0.id == work.id && $0.localFilename == work.localFilename }),
              let values = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]),
              values.isRegularFile == true, (values.fileSize ?? 0) > 0 else { return nil }
        return url
    }

    private func choose(_ work: GalleryWork) {
        if let index = selectedIDs.firstIndex(of: work.id) {
            PortalHaptics.selection()
            selectedIDs.remove(at: index)
            return
        }
        guard let url = availableURL(for: work) else {
            unavailable = true
            return
        }
        switch destination {
        case .node(let node):
            let name = NodeMediaHelpers.displayedMediaName(work.serverFilename ?? "")
            guard node.isCurrent(in: store) else { unavailable = true; return }
            let filename = name.isEmpty || name == "Media reference" ? url.lastPathComponent : name
            node.onFile(NodeMediaFile(url: url, name: filename, kind: mediaKind))
            dismiss()
        case .cover(let workspaceID, let pick):
            guard (work.kind == .image || work.kind == .video) && work.provenance.workspaceId == workspaceID else { return }
            pick(work)
            dismiss()
        case .conversation(let limit, _):
            guard selectedIDs.count < limit, work.kind == .image else { return }
            PortalHaptics.selection()
            selectedIDs.append(work.id)
        }
    }

    private func addSelection() {
        guard case .conversation(let limit, let add) = destination,
              !selectedIDs.isEmpty, selectedIDs.count <= limit else { return }
        let items = selectedIDs.compactMap { id in
            store.galleryWorks.first { $0.id == id && $0.kind == .image }
        }.filter { availableURL(for: $0) != nil }
        guard items.count == selectedIDs.count else {
            selectedIDs = items.map(\.id)
            unavailable = true
            return
        }
        add(items)
        dismiss()
    }
}
