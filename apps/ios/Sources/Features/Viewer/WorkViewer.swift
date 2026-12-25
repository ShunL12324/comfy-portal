import AVFoundation
import SwiftUI

// MARK: - A result in the full screen
// Share, save, and its settings one tap or one swipe away. From there they go back to Run with the picture.

struct WorkViewer: View {
    @EnvironmentObject private var store: AppStore

    let works: [GalleryWork]
    let home: (String) -> ViewerHome?
    let onShow: (String) -> Void
    let onCover: (String) -> Void
    /// Opened away from Gallery: the menu leads there.
    let linksToGallery: Bool
    /// Takes the picture along to Run. Where that is out of reach the viewer closes first.
    let onReuse: ((GalleryWork, ViewerModel) -> Void)?
    let onClosed: () -> Void

    @State private var model: ViewerModel
    @State private var lengths: [String: Double] = [:]
    @State private var copying: WorkflowReviewRequest?
    @State private var exporting: URL?
    @State private var reading: GalleryWork?

    init(
        first: GalleryWork, works: [GalleryWork], linksToGallery: Bool = false, home: @escaping (String) -> ViewerHome?,
        onShow: @escaping (String) -> Void = { _ in }, onCover: @escaping (String) -> Void = { _ in },
        onReuse: ((GalleryWork, ViewerModel) -> Void)? = nil, onClosed: @escaping () -> Void
    ) {
        self.works = works
        self.linksToGallery = linksToGallery
        self.home = home
        self.onShow = onShow
        self.onCover = onCover
        self.onReuse = onReuse
        self.onClosed = onClosed
        _model = State(initialValue: ViewerModel(items: (works.isEmpty ? [first] : works).map(Self.item), first: first.id))
    }

    static func item(_ work: GalleryWork) -> ViewerItem {
        ViewerItem(
            id: work.id, kind: work.kind,
            aspect: work.kind == .audio ? 1 : PortalMediaAspect.of(width: work.width, height: work.height),
            hasSettings: work.frozenWorkflow != nil
        )
    }

    var body: some View {
        Viewer(
            model: model, media: media, caption: caption, home: home, onShow: onShow, onCover: onCover,
            onSettings: { reading = work($0) }, onClosed: onClosed
        ) { item in
            if let work = work(item.id) {
                WorkActions(
                    model: model, savesToFiles: work.kind == .audio, hasSettings: item.hasSettings, reuseTitle: reuseTitle(work),
                    share: { PortalSharePresenter.present(items: [file(work)], sourceRect: $0) },
                    save: { save(work) }, reuse: { reuse(work) }
                )
            }
        } more: { item in
            if let work = work(item.id) { menu(work) }
        } settings: { item in
            if let work = work(item.id) {
                WorkFactsView(facts: WorkFacts(work: work, size: size(of: work), seconds: lengths[work.id]), lines: model.layout.promptLines)
            }
        }
        .onChange(of: works.map(Self.item)) { _, items in
            if items.isEmpty { onClosed() } else { model.show(items) }
        }
        .onChange(of: store.dismissGalleryViewerNonce) { _, _ in
            copying = nil
            onClosed()
        }
        .task(id: model.current?.id) {
            guard let work = model.current.flatMap({ self.work($0.id) }), work.kind == .audio, lengths[work.id] == nil,
                  let time = try? await AVURLAsset(url: file(work)).load(.duration), time.seconds.isFinite else { return }
            lengths[work.id] = time.seconds
        }
        .background { WorkflowFormHost(request: $copying) }
        .sheet(item: $reading) { WorkSettingsSheet(work: $0, onLeave: onClosed) }
        .sheet(isPresented: Binding(get: { exporting != nil }, set: { if !$0 { exporting = nil } })) {
            if let exporting { GalleryFileExport(url: exporting) }
        }
    }

    // MARK: Reading

    private func work(_ id: String) -> GalleryWork? { works.first { $0.id == id } }

    private func file(_ work: GalleryWork) -> URL { store.persistence.mediaURL(for: work.localFilename) }

    private func caption(_ id: String) -> ViewerCaption {
        guard let work = work(id) else { return ViewerCaption(title: "", detail: "") }
        return ViewerCaption(title: work.provenance.workflowTitle, detail: GalleryDateFormatting.moment(work.createdAt))
    }

    private func size(of work: GalleryWork) -> CGSize? {
        if work.kind == .video, work.width == nil { return GalleryVideoPreview.cached(for: file(work))?.image?.size }
        return work.outputSize(at: file(work))
    }

    private var media: ViewerMedia {
        ViewerMedia(
            poster: { id in
                guard let work = work(id) else { return nil }
                switch work.kind {
                case .image:
                    return PortalImageCache.shared.cachedImage(
                        for: file(work), maxPixelSize: PortalImageCache.Preset.fullViewer, allowFallbackBucket: true
                    )
                case .video: return GalleryVideoPreview.cached(for: file(work))?.image
                case .audio: return work.soundPicture(in: store).image(dark: true)
                }
            },
            picture: { id in
                guard let work = work(id) else { return nil }
                switch work.kind {
                case .image:
                    return await PortalImageCache.shared.loadImage(from: file(work), maxPixelSize: PortalImageCache.Preset.fullViewer)
                case .video:
                    guard let source = GalleryVideoPreview.Source(file(work)) else { return nil }
                    return await GalleryVideoPreview.load(for: source)?.image
                case .audio: return work.soundPicture(in: store).image(dark: true)
                }
            },
            player: { id in work(id).map { AVPlayer(url: file($0)) } },
            sound: { id in work(id).flatMap { $0.kind == .audio ? file($0) : nil } }
        )
    }

    // MARK: Doing

    private func save(_ work: GalleryWork) {
        if work.kind == .audio {
            exporting = file(work)
        } else {
            Task { await saveGalleryMediaToPhotos([work], store: store) }
        }
    }

    private func isDirect(_ work: GalleryWork) -> Bool {
        work.provenance.workspaceId == store.activeWorkspaceId && store.canEditWorkSnapshotDirectly(work)
    }

    private func reuseTitle(_ work: GalleryWork) -> String {
        store.activeWorkspace == nil ? "Add Server" : isDirect(work) ? "Reuse Settings" : "Copy Settings"
    }

    /// Opens a draft. Generating stays a separate step on Run.
    private func reuse(_ work: GalleryWork) {
        guard let server = store.activeWorkspace else {
            onClosed()
            store.showConnectSheet = true
            return
        }
        guard isDirect(work) else {
            copying = store.makeCopyWorkReviewRequest(
                work: work, crossWorkspace: work.provenance.workspaceId != server.id, targetWorkspaceId: server.id
            )
            return
        }
        PortalHaptics.success()
        if let onReuse { return onReuse(work, model) }
        onClosed()
        store.switchToSourceWorkspaceAndEdit(work)
    }

    /// The next result takes its place. The notice brings it back.
    private func delete(_ work: GalleryWork) {
        if works.count > 1 {
            model.remove { store.deleteGalleryWorks(ids: [work.id]) }
        } else {
            store.forceLightStatusBar = false
            model.close(to: { nil }) {
                store.deleteGalleryWorks(ids: [work.id])
                onClosed()
            }
        }
    }

    // MARK: Menu

    private func menu(_ work: GalleryWork) -> some View {
        Menu {
            if work.kind != .audio {
                Button { exporting = file(work) } label: { PortalLabel("Save to Files", glyph: .file) }
            }
            if work.kind == .image {
                Button { copy(work) } label: { PortalLabel("Copy Image", glyph: .copy) }
            }
            if work.kind != .audio, let workflow = store.workflow(by: work.provenance.workflowId),
               workflow.workspaceId == work.provenance.workspaceId {
                let isCover = workflow.coverWorkId == work.id && workflow.coverImageFilename == nil && !workflow.noCover
                Button { store.showWorkAsCover(work) } label: {
                    PortalLabel(isCover ? "Is the Workflow Cover" : "Set as Workflow Cover", glyph: .workflowCover)
                }
                .disabled(isCover)
                .accessibilityIdentifier(isCover ? "params.currentCover" : "params.setCover")
            }
            Button { reading = work } label: { PortalLabel("Details", glyph: .info) }
                .accessibilityIdentifier("params.details")
            if linksToGallery, store.activeWorkspaceId == work.provenance.workspaceId {
                Button {
                    onClosed()
                    store.openGallery(work: work)
                } label: { PortalLabel("View in Gallery", glyph: .gallery) }
                .accessibilityIdentifier("viewer.library")
            }
            Divider()
            Button(role: .destructive) { delete(work) } label: { PortalLabel("Delete", glyph: .trash) }
        } label: {
            ViewerCircle(glyph: .more)
        }
        .accessibilityLabel("More")
        .accessibilityIdentifier("viewer.more")
    }

    private func copy(_ work: GalleryWork) {
        let url = file(work)
        Task {
            let image = await PortalImageCache.shared.loadImage(from: url, maxPixelSize: PortalImageCache.Preset.fullViewer)
            if let image {
                UIPasteboard.general.image = image
                PortalHaptics.selection()
            } else {
                PortalHaptics.error()
            }
            store.showToast(image == nil ? "Couldn’t copy image" : "Image copied")
        }
    }
}

extension GalleryWork {
    /// A sound has no picture of its own. It stands on the cover of the workflow that made it.
    @MainActor
    func soundPicture(in store: AppStore) -> PortalPicture {
        guard let workflow = store.workflow(by: provenance.workflowId) ?? frozenWorkflow else {
            return PortalPicture(url: nil, seed: provenance.workflowId, kind: .audio)
        }
        return PortalPicture(url: store.latestCoverURL(for: workflow), of: workflow)
    }
}

extension AppStore {
    /// The cover can be put back while the notice is up.
    func showWorkAsCover(_ work: GalleryWork) {
        guard let before = workflow(by: work.provenance.workflowId) else { return }
        switch setWorkflowCover(from: work) {
        case .success(let after):
            PortalHaptics.success()
            showToast("Cover updated", undo: { [weak self] in
                guard let self, let now = workflow(by: after.id) else { return }
                _ = commitWorkflowEdits(
                    workflowId: now.id, expectedStamp: workflowStamp(for: now), name: now.title,
                    coverImageFilename: before.coverImageFilename, coverWorkId: before.coverWorkId, clearCover: before.noCover
                )
            })
        case .failure(let error):
            PortalHaptics.error()
            showToast(error.localizedDescription)
        }
    }
}

// MARK: - Parts

struct ViewerCircle: View {
    let glyph: PortalGlyph

    var body: some View {
        PortalIcon(glyph, size: .md, color: PortalTheme.onMedia)
            .frame(width: PortalChrome.control, height: PortalChrome.control)
            .portalLiquidGlass(in: Circle(), interactive: true)
            .contentShape(Circle())
    }
}

/// Three places in one capsule. With the settings open the first two become one: take them to Run.
private struct WorkActions: View {
    let model: ViewerModel
    let savesToFiles: Bool
    let hasSettings: Bool
    let reuseTitle: String
    let share: (CGRect) -> Void
    let save: () -> Void
    let reuse: () -> Void

    @State private var shareFrame = CGRect.zero

    var body: some View {
        let isLow = model.layout.isLow
        let height = isLow ? PortalChrome.control : ViewerLayout.actions
        let part = ((isLow ? 232 : ViewerLayout.actionsWidth) - 2 * PortalSpacing.xs) / 3
        let open = hasSettings ? PortalCurve.clamp(model.settings.value) : 0
        ZStack(alignment: .leading) {
            HStack(spacing: 0) {
                button(.share, "Share", id: "viewer.share", width: part, height: height) { share(shareFrame) }
                    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { shareFrame = $0 }
                button(.download, savesToFiles ? "Save to Files" : "Save to Photos", id: "viewer.save", width: part, height: height, action: save)
            }
            .offset(x: -22 * open)
            .opacity(1 - PortalCurve.part(open, 0, 0.5))
            .allowsHitTesting(open < 0.5)
            .accessibilityHidden(open >= 0.5)
            if hasSettings {
                Button(action: reuse) {
                    HStack(spacing: 9) {
                        PortalIcon(.reset, size: .md)
                        Text(reuseTitle)
                            .portalFont(.callout, weight: .semibold)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                    }
                    .frame(width: 2 * part, height: height)
                    .contentShape(Capsule())
                }
                .buttonStyle(PortalPressStyle(scale: 1.04))
                .offset(x: 26 * (1 - open))
                .opacity(PortalCurve.eased(open, 0.4, 1))
                .allowsHitTesting(open >= 0.5)
                .accessibilityHidden(open < 0.5)
                .accessibilityIdentifier("params.reuse")
                button(.sliders, "Parameters", id: "viewer.reuse", width: part, height: height) {
                    PortalHaptics.selection()
                    model.toggleSettings()
                }
                .background { Circle().fill(PortalTheme.onMedia.opacity(0.18 * open)).frame(width: height - 12, height: height - 12) }
                .accessibilityAddTraits(model.showsSettings ? .isSelected : [])
                .offset(x: 2 * part)
            }
        }
        .frame(width: (hasSettings ? 3 : 2) * part, height: height, alignment: .leading)
        .padding(.horizontal, PortalSpacing.xs)
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
        .portalLiquidGlass(in: Capsule(), interactive: true)
    }

    private func button(
        _ glyph: PortalGlyph, _ label: String, id: String, width: CGFloat, height: CGFloat, action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            PortalIcon(glyph, size: .md)
                .frame(width: width, height: height)
                .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle(scale: 1.14))
        .accessibilityLabel(label)
        .accessibilityIdentifier(id)
    }
}

/// The values speak, their names stay quiet.
struct WorkFactsView: View {
    let facts: WorkFacts
    let lines: Int

    var body: some View {
        VStack(alignment: .leading, spacing: PortalSpacing.lg) {
            if let prompt = facts.prompt {
                Text(verbatim: prompt)
                    .portalFont(.subheadline)
                    .lineSpacing(4)
                    .lineLimit(lines)
                    .foregroundStyle(PortalTheme.onMedia.opacity(0.92))
            }
            if !facts.values.isEmpty {
                Grid(alignment: .topLeading, horizontalSpacing: PortalSpacing.lg, verticalSpacing: PortalSpacing.md) {
                    ForEach(Array(stride(from: 0, to: facts.values.count, by: 2)), id: \.self) { index in
                        GridRow {
                            cell(facts.values[index])
                            if index + 1 < facts.values.count { cell(facts.values[index + 1]) } else { Color.clear.gridCellUnsizedAxes([.horizontal, .vertical]) }
                        }
                    }
                }
            }
        }
    }

    private func cell(_ value: WorkFacts.Value) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(verbatim: value.value)
                .portalFont(.headline, weight: .medium)
                .monospacedDigit()
                .minimumScaleFactor(0.8)
                .truncationMode(.middle)
                .foregroundStyle(PortalTheme.onMedia)
            Text(verbatim: value.label)
                .portalFont(.footnote)
                .foregroundStyle(PortalTheme.onMedia.opacity(0.64))
        }
        .lineLimit(1)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Save to Files

struct GalleryFileExport: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        UIDocumentPickerViewController(forExporting: [url], asCopy: true)
    }

    func updateUIViewController(_ controller: UIDocumentPickerViewController, context: Context) {}
}
