import PhotosUI
import SwiftUI

// MARK: - What is being set

/// Which picture stands for a workflow. With nothing chosen it is always the latest result.
struct WorkflowCoverDraft: Equatable {
    var filename: String?
    var workID: String?
    /// The default print, even when there are results.
    var cleared = false

    var isAutomatic: Bool { filename == nil && workID == nil && !cleared }
}

/// The name, the cover and the server of a workflow while its form is open.
@MainActor
@Observable
final class WorkflowFormModel: Identifiable, Hashable {
    let request: WorkflowReviewRequest
    var name = "" { didSet { if name != oldValue { failure = nil } } }
    var failure: String?
    private(set) var server: String
    private(set) var cover: WorkflowCoverDraft
    /// Files that were chosen while the form was open. What is not taken in the end is thrown away.
    private(set) var files: [String] = []
    private(set) var isReading = false

    /// The workflow to come. Its print is drawn from this, here and later on.
    @ObservationIgnored let newID = UUID()
    @ObservationIgnored private var suggested = ""
    @ObservationIgnored private var target: WorkspaceTargetSnapshot
    @ObservationIgnored private var isLoaded = false
    @ObservationIgnored private var reading: Task<Void, Never>?

    init(_ request: WorkflowReviewRequest) {
        self.request = request
        server = request.targetWorkspaceId
        target = request.targetSnapshot
        cover = WorkflowCoverDraft(
            filename: request.initialCoverFilename, workID: request.initialCoverWorkId, cleared: request.initialNoCover
        )
    }

    nonisolated static func == (one: WorkflowFormModel, other: WorkflowFormModel) -> Bool { one === other }
    nonisolated func hash(into hasher: inout Hasher) { hasher.combine(ObjectIdentifier(self)) }

    // MARK: Reading

    var isEditing: Bool { if case .editExisting = request.mode { true } else { false } }

    /// The settings of a result go to another server than the one it was made on.
    var isLeaving: Bool {
        guard case .copyFromWork(_, _, let isCross, _) = request.mode else { return false }
        return server == request.targetWorkspaceId ? isCross : server != request.document.workspaceId
    }

    var choosesServer: Bool {
        switch request.mode {
        case .copyFromWork, .sharedImport: true
        case .editExisting, .imported: false
        }
    }

    var title: String {
        switch request.mode {
        case .editExisting: "Edit Name & Cover"
        case .copyFromWork: isLeaving ? "Copy Workflow" : "Restore Workflow"
        case .sharedImport, .imported: "Add Workflow"
        }
    }

    var action: String {
        switch request.mode {
        case .editExisting: "Save"
        case .copyFromWork: isLeaving ? "Copy" : "Restore"
        case .sharedImport, .imported: "Add"
        }
    }

    /// Where it comes from.
    var source: String? {
        switch request.mode {
        case .editExisting: nil
        case .copyFromWork(_, _, _, let label), .sharedImport(let label), .imported(let label): label.isEmpty ? nil : label
        }
    }

    var printSeed: String { isEditing ? request.document.id : newID.uuidString }

    var canSave: Bool { !isReading && !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    func coverURL(_ store: AppStore) -> URL? {
        if cover.cleared { return nil }
        if let file = cover.filename { return store.persistence.mediaURL(for: file) }
        if let id = cover.workID, let work = store.galleryWorks.first(where: { $0.id == id }) {
            return store.persistence.mediaURL(for: work.localFilename)
        }
        guard isEditing else { return nil }
        var automatic = request.document
        automatic.coverImageFilename = nil
        automatic.coverWorkId = nil
        automatic.noCover = false
        return store.latestCoverURL(for: automatic)
    }

    // MARK: Changing

    func load(_ store: AppStore) {
        guard !isLoaded else { return }
        isLoaded = true
        files = [cover.filename].compactMap { $0 }
        suggested = isEditing
            ? request.document.title : store.nextAvailableWorkflowName(base: request.document.title, inWorkspaceId: server)
        name = suggested
    }

    func setServer(_ id: String, _ store: AppStore) {
        guard id != server else { return }
        server = id
        target = store.captureTargetSnapshot(workspaceId: id)
        failure = nil
        guard name == suggested else { return }
        suggested = store.nextAvailableWorkflowName(base: request.document.title, inWorkspaceId: id)
        name = suggested
    }

    func setCover(_ next: WorkflowCoverDraft) {
        cover = next
        failure = nil
    }

    func readCover(_ store: AppStore, _ load: @escaping @MainActor () async throws -> String) {
        reading?.cancel()
        isReading = true
        reading = Task {
            defer { if !Task.isCancelled { isReading = false } }
            do {
                let file = try await load()
                guard !Task.isCancelled else { return store.persistence.deleteMedia(filename: file) }
                files.insert(file, at: 0)
                setCover(WorkflowCoverDraft(filename: file))
            } catch {
                if !Task.isCancelled { failure = error.localizedDescription }
            }
        }
    }

    // MARK: Leaving

    /// Without `keeping` nothing was saved. The cover that was there before is not one of ours to delete.
    func throwAway(_ store: AppStore, keeping: String? = nil) {
        reading?.cancel()
        store.releaseUnusedMedia(Set(files).subtracting([keeping, request.initialCoverFilename].compactMap { $0 }))
        files = []
    }

    func save(_ store: AppStore) -> Bool {
        let result: Result<WorkflowDocument, AppStore.WorkflowCommitError>
        switch request.mode {
        case .editExisting(let id, let stamp):
            result = store.commitWorkflowEdits(
                workflowId: id, expectedStamp: stamp, name: name, coverImageFilename: cover.filename, coverWorkId: cover.workID,
                clearCover: cover.cleared
            )
        case .copyFromWork(let work, let stamp, _, _): result = add(to: store, opens: true, work: work, stamp: stamp)
        case .sharedImport: result = add(to: store, opens: true)
        case .imported: result = add(to: store, opens: false)
        }
        switch result {
        case .success:
            throwAway(store, keeping: cover.filename)
            return true
        case .failure(let reason):
            failure = reason.localizedDescription
            PortalHaptics.error()
            return false
        }
    }

    private func add(
        to store: AppStore, opens: Bool, work: String? = nil, stamp: String? = nil
    ) -> Result<WorkflowDocument, AppStore.WorkflowCommitError> {
        store.commitReviewedWorkflow(
            document: request.document, newWorkflowID: newID, name: name, targetWorkspaceId: server, targetSnapshot: target,
            coverImageFilename: cover.filename, coverWorkId: cover.workID, clearCover: cover.cleared, openInRunEdit: opens,
            isCrossWorkspace: isLeaving, sourceWorkId: work, expectedWorkStamp: stamp
        )
    }
}

// MARK: - The page

/// A workflow's name and its cover: for one that is there, and for one that is about to be added.
struct WorkflowForm: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Bindable var model: WorkflowFormModel
    let onDone: () -> Void
    @State private var isNaming = false

    var body: some View {
        PortalPage(model.title) {
            VStack(alignment: .leading, spacing: 0) {
                WorkflowCoverStage(url: model.coverURL(store), seed: model.printSeed, kind: .infer(model.request.document))
                    .padding(.bottom, PortalSpacing.xs)
                PortalFormField(
                    label: "Name", text: $model.name, placeholder: "Workflow name", kind: .large, capitalization: .words, hasLine: false,
                    focus: $isNaming, identifier: "review.name.field"
                )
                if model.choosesServer, store.workspaces.count > 1 { serverRow }
                WorkflowCoverStrip(model: model)
                if !model.isEditing {
                    NavigationLink { SavedNodesPage(document: model.request.document) } label: {
                        PortalListRow(
                            glyph: .layers, title: WorkflowInspectionFormatter.nodeCountLabel(model.request.document), detail: model.source
                        )
                    }
                    .buttonStyle(PortalRowHighlightStyle())
                    .overlay(alignment: .top) { PortalHairline().padding(.horizontal, PortalSpacing.xl) }
                    .accessibilityIdentifier("review.nodes.seeAll")
                }
                if let failure = model.failure { PortalFormProblem(message: failure).accessibilityIdentifier("review.error") }
            }
            .animation(PortalMotion.unfold.animation(reduceMotion), value: model.failure)
        } foot: {
            PortalCommitButton(title: model.action, isEnabled: model.canSave) {
                PortalKeyboardHelper.dismiss()
                if model.save(store) { onDone() }
            }
            .accessibilityIdentifier("review.submit")
        }
        .onAppear { model.load(store) }
    }

    private var serverRow: some View {
        PortalRowMenu {
            ForEach(store.workspaces) { server in
                PortalMenuChoice(title: server.name, isOn: server.id == model.server) { model.setServer(server.id, store) }
            }
        } row: {
            PortalChoiceRow(label: "Server", value: store.workspaces.first { $0.id == model.server }?.name ?? "", glyph: .chevronDown)
        }
        .accessibilityIdentifier("review.target.picker")
    }
}

/// The form on a sheet of its own.
struct WorkflowFormSheet: View {
    @EnvironmentObject private var store: AppStore
    let onClose: () -> Void
    @State private var model: WorkflowFormModel

    init(request: WorkflowReviewRequest, onClose: @escaping () -> Void) {
        self.onClose = onClose
        _model = State(initialValue: WorkflowFormModel(request))
    }

    var body: some View {
        NavigationStack {
            WorkflowForm(model: model, onDone: onClose).toolbar { PortalSheetClose(action: onClose) }
        }
        .portalSheet()
        .onDisappear { model.throwAway(store) }
    }
}

/// Where a request to copy, add or edit a workflow turns up as a sheet.
struct WorkflowFormHost: View {
    @Binding var request: WorkflowReviewRequest?

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .sheet(item: $request) { request in
                WorkflowFormSheet(request: request) { self.request = nil }.id(request.id)
            }
    }
}

// MARK: - The cover

private struct WorkflowCoverStage: View {
    let url: URL?
    let seed: String
    let kind: PortalCoverKind
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Counts the pictures, so that a new one lies above the one before.
    @State private var layers = [Layer(id: 0, url: nil)]
    @State private var hasPicture = false

    private struct Layer: Identifiable, Equatable {
        let id: Int
        let url: URL?
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: PortalRadius.large, style: .continuous)
        ZStack {
            ForEach(layers) { layer in
                PortalLocalImage(fileURL: layer.url, maxPixelSize: PortalImageCache.Preset.cardStage, coverSeed: seed, coverKind: kind)
                    .frame(width: 171, height: 214)
                    .clipShape(shape)
                    .transition(AsymmetricTransition(insertion: CoverArrival(), removal: IdentityTransition()))
                    .zIndex(Double(layer.id))
            }
        }
        .frame(width: 171, height: 214)
        .background { shape.fill(PortalTheme.fill).shadow(color: .black.opacity(0.26), radius: 20, y: 14) }
        .overlay { shape.strokeBorder(PortalTheme.line, lineWidth: 0.5) }
        .frame(maxWidth: .infinity)
        .padding(.top, 2)
        .accessibilityElement()
        .accessibilityLabel("Cover")
        .onChange(of: url, initial: true) { _, url in show(url) }
    }

    private func show(_ url: URL?) {
        guard hasPicture else {
            hasPicture = true
            layers = [Layer(id: 0, url: url)]
            return
        }
        let next = Layer(id: (layers.last?.id ?? 0) + 1, url: url)
        // The one below leaves once it is covered.
        withAnimation(PortalSpring(0.40).animation(reduceMotion)) {
            layers.append(next)
        } completion: {
            layers.removeAll { $0.id < next.id }
        }
    }
}

/// Comes into place from slightly too large.
private struct CoverArrival: Transition {
    func body(content: Content, phase: TransitionPhase) -> some View {
        content.opacity(phase.isIdentity ? 1 : 0).scaleEffect(phase.isIdentity ? 1 : 1.08)
    }
}

/// What this workflow has made comes first. Everything else is behind the plus.
private struct WorkflowCoverStrip: View {
    @EnvironmentObject private var store: AppStore
    let model: WorkflowFormModel
    @State private var works: [GalleryWork] = []
    @State private var photo: PhotosPickerItem?
    @State private var opens: Source?

    private enum Source { case photos, files, gallery }

    private struct Choice: Identifiable {
        let id: String
        let url: URL?
        let draft: WorkflowCoverDraft
        let label: String
    }

    private static let shown = 5

    var body: some View {
        let current = model.coverURL(store)
        VStack(alignment: .leading, spacing: 9) {
            PortalFormHeader(label: "Cover") { EmptyView() }
            ScrollView(.horizontal) {
                HStack(spacing: 9) {
                    ForEach(choices(current)) { choice in button(choice, isOn: choice.url == current) }
                    more(current)
                }
            }
            .scrollIndicators(.hidden)
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            .scrollClipDisabled()
        }
        .modifier(PortalFormCell())
        .onAppear(perform: collect)
        .modifier(Pickers(opens: $opens, photo: $photo, server: model.server, readFile: read, readPhoto: read, take: take))
    }

    private func collect() {
        guard works.isEmpty else { return }
        let document = model.request.document
        let own = model.isEditing ? store.galleryWorks.filter {
            $0.provenance.workflowId == document.id && $0.provenance.workspaceId == document.workspaceId
                && ($0.kind == .image || $0.kind == .video)
        } : []
        works = Array(own.prefix(Self.shown))
        if let id = model.cover.workID { join(id) }
    }

    /// A picture from Gallery joins the others.
    private func join(_ id: String) {
        guard !works.contains(where: { $0.id == id }), let work = store.galleryWorks.first(where: { $0.id == id }) else { return }
        works.insert(work, at: 0)
    }

    private func take(_ work: GalleryWork) {
        join(work.id)
        model.setCover(WorkflowCoverDraft(workID: work.id))
    }

    private func choices(_ current: URL?) -> [Choice] {
        var list = model.files.map {
            Choice(id: $0, url: store.persistence.mediaURL(for: $0), draft: WorkflowCoverDraft(filename: $0), label: "Chosen picture")
        }
        list += works.map {
            Choice(id: $0.id, url: store.persistence.mediaURL(for: $0.localFilename), draft: WorkflowCoverDraft(workID: $0.id), label: "Result")
        }
        if current == nil || list.isEmpty {
            list.append(Choice(id: "print", url: nil, draft: WorkflowCoverDraft(cleared: model.isEditing), label: "Default print"))
        }
        return list
    }

    private func button(_ choice: Choice, isOn: Bool) -> some View {
        let shape = RoundedRectangle(cornerRadius: PortalRadius.medium, style: .continuous)
        return Button {
            guard !isOn else { return }
            PortalHaptics.selection()
            model.setCover(choice.draft)
        } label: {
            PortalLocalImage(
                fileURL: choice.url, maxPixelSize: PortalImageCache.Preset.microThumbnail, coverSeed: model.printSeed,
                coverKind: .infer(model.request.document)
            )
            .frame(width: 48, height: 60)
            .clipShape(shape)
            .overlay { shape.strokeBorder(PortalTheme.ink, lineWidth: 2.5).opacity(isOn ? 1 : 0) }
            .animation(PortalMotion.tap.animation, value: isOn)
        }
        .buttonStyle(PortalPressStyle(scale: 0.94))
        .accessibilityLabel(choice.label)
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier("review.cover.\(choice.id)")
    }

    private func more(_ current: URL?) -> some View {
        Menu {
            Section {
                Button { open(.photos) } label: { PortalLabel("Photo Library", glyph: .assets) }
                Button { open(.files) } label: { PortalLabel("Files", glyph: .folder) }
                Button { open(.gallery) } label: { PortalLabel("Gallery", glyph: .gallery) }
            }
            Section {
                if model.isEditing, !model.cover.isAutomatic, !works.isEmpty {
                    Button { model.setCover(WorkflowCoverDraft()) } label: { PortalLabel("Always Latest Result", glyph: .refresh) }
                }
                if current != nil {
                    Button { model.setCover(WorkflowCoverDraft(cleared: model.isEditing)) } label: {
                        PortalLabel("Use Default Print", glyph: .reset)
                    }
                    .accessibilityIdentifier("review.cover.clear")
                }
            }
        } label: {
            ZStack {
                if model.isReading {
                    ProgressView().controlSize(.small)
                } else {
                    PortalIcon(.plus, size: .md, color: PortalTheme.ink)
                }
            }
            .frame(width: 48, height: 60)
            .background(PortalTheme.fill, in: .rect(cornerRadius: PortalRadius.medium, style: .continuous))
            .contentShape(Rectangle())
        }
        .disabled(model.isReading)
        .accessibilityLabel("More covers")
        .accessibilityIdentifier("review.cover.pick")
    }

    private func open(_ source: Source) {
        PortalKeyboardHelper.dismiss()
        opens = source
    }

    // MARK: Files

    private func read(_ file: URL) {
        model.readCover(store) {
            if PortalVideoCover.isVideo(file) { return try await store.saveCustomCoverVideo(from: file) }
            let data = try await Task.detached(priority: .userInitiated) { () throws -> Data in
                let accessed = file.startAccessingSecurityScopedResource()
                defer { if accessed { file.stopAccessingSecurityScopedResource() } }
                return try Data(contentsOf: file)
            }.value
            return try await store.saveCustomCoverImageData(data)
        }
    }

    private func read(_ photo: PhotosPickerItem) {
        model.readCover(store) {
            if photo.supportedContentTypes.contains(where: { $0.conforms(to: .movie) }) {
                guard let movie = try await photo.loadTransferable(type: PortalPickedMovie.self) else {
                    throw AppStore.WorkflowCommitError.invalidCover
                }
                defer { try? FileManager.default.removeItem(at: movie.url) }
                try Task.checkCancellation()
                return try await store.saveCustomCoverVideo(from: movie.url)
            }
            guard let data = try await photo.loadTransferable(type: Data.self) else { throw AppStore.WorkflowCommitError.invalidCover }
            try Task.checkCancellation()
            return try await store.saveCustomCoverImageData(data)
        }
    }

    /// The system's own pickers, and ours for Gallery.
    private struct Pickers: ViewModifier {
        @Binding var opens: Source?
        @Binding var photo: PhotosPickerItem?
        let server: String
        let readFile: (URL) -> Void
        let readPhoto: (PhotosPickerItem) -> Void
        let take: (GalleryWork) -> Void

        private func isOpen(_ source: Source) -> Binding<Bool> {
            Binding(get: { opens == source }, set: { if !$0, opens == source { opens = nil } })
        }

        func body(content: Content) -> some View {
            content
                .photosPicker(isPresented: isOpen(.photos), selection: $photo, matching: .any(of: [.images, .videos]))
                .fileImporter(isPresented: isOpen(.files), allowedContentTypes: [.image, .movie]) { result in
                    if case .success(let url) = result { readFile(url) }
                }
                .sheet(isPresented: isOpen(.gallery)) { LibraryPickerSheet(coverWorkspaceID: server, onPick: take) }
                .onChange(of: photo) { _, item in
                    guard let item else { return }
                    photo = nil
                    readPhoto(item)
                }
        }
    }
}
