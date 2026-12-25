import Photos
import SwiftUI
import UIKit

/// Gallery contains generated results only. The shell owns the controls around it and the viewer.
struct GeneratedLibraryView: View, Equatable {
    @EnvironmentObject private var store: AppStore
    @Environment(LibrarySession.self) private var library
    @Environment(\.portalLayout) private var layout
    @Environment(\.portalScrollToTop) private var toTop
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let workspaceID: String
    let isPadLayout: Bool

    @State private var hasVisited = false
    @State private var isSelecting = false
    @State private var selectedIDs: Set<String> = []
    @State private var saving = false
    @State private var rest = PortalScrollRest()

    private enum Anchor { case first }

    nonisolated static func == (a: Self, b: Self) -> Bool {
        a.workspaceID == b.workspaceID && a.isPadLayout == b.isPadLayout
    }

    var body: some View {
        // The page may be prepared before the first visit. It stays alive after it, so the position survives.
        // Asks for the page in view until the first visit only, so later changes of page pass it by.
        let isRead = hasVisited || store.shownPage.section == .gallery
        let catalog = library.catalog(works: isRead ? store.galleryWorks : [], workspaceID: workspaceID)
        // Prepared without its results, it does not say that there are none: it is seen like this as it comes in.
        let isAhead = !isRead && !store.galleryWorks.isEmpty
        let width = max(1, layout.width - 2 * layout.horizontalPadding)
        let wall = library.wall(for: catalog, width: width, target: rowTarget(width))
        @Bindable var library = library
        page(catalog, wall, isAhead: isAhead)
            .portalTop(PortalTop(
                action: isSelecting
                    ? .init(glyph: .check, label: "Done", identifier: "gallery.selection.done",
                            isEnabled: !saving, run: endSelection)
                    : .init(glyph: .selectItems, label: "Select", identifier: "gallery.selectButton",
                            isEnabled: !catalog.filteredWorks.isEmpty, run: { beginSelection() }),
                search: .init(
                    prompt: "Search results", text: $library.generatedQuery, hint: "Searches workflows and seeds"
                )
            ))
            .portalBatch(isSelecting ? batch(catalog) : nil)
            .modifier(PortalPageTask(section: .gallery, evenCovered: true, id: catalog.prewarmIDs, onChange: { shown in
                if shown { hasVisited = true } else if isSelecting { endSelection() }
            }) {
                let urls = catalog.filteredWorks.prefix(24)
                    .filter { $0.kind == .image }
                    .map { store.persistence.mediaURL(for: $0.localFilename) }
                await PortalImageCache.shared.prewarm(urls: urls, maxPixelSize: PortalImageCache.Preset.gridThumbnail)
            })
            .onChange(of: isSelecting ? catalog.filteredWorks.map(\.id) : []) { _, ids in
                guard isSelecting else { return }
                selectedIDs.formIntersection(ids)
                if ids.isEmpty { endSelection() }
            }
    }

    /// Rows are about as high as a phone shows two portraits side by side.
    private func rowTarget(_ width: CGFloat) -> CGFloat {
        if verticalSize == .compact { return 150 }
        return isPadLayout ? 220 : 176 * width / 370
    }

    // MARK: Wall

    private func page(_ catalog: GalleryCatalogSnapshot, _ wall: GalleryWall, isAhead: Bool) -> some View {
        @Bindable var library = library
        return ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    LibraryFilterChips(media: $library.mediaFilter, counts: isAhead ? .unknown : .init(generated: catalog))
                        .disabled(isSelecting)
                        .opacity(isSelecting ? 0.4 : 1)
                        .padding(.vertical, -PortalChip.slack)
                        .padding(.bottom, 14)
                        .id(Anchor.first)
                    ForEach(wall.days) { day in
                        LibraryDayTitle(title: day.title, count: day.count, isFirst: day.id == wall.days.first?.id)
                        ForEach(day.rows) { row in
                            HStack(spacing: GalleryWall.gap) {
                                ForEach(Array(row.works.enumerated()), id: \.element.id) { index, work in
                                    tile(work).frame(width: row.widths[index], height: row.height)
                                }
                            }
                            .padding(.bottom, GalleryWall.gap)
                        }
                    }
                }
                .padding(.horizontal, layout.horizontalPadding)
                .padding(.bottom, PortalSpacing.md)
            }
            .modifier(PortalPullToRefresh(scope: workspaceID, isEnabled: !isSelecting) {
                await library.refreshGenerated(store: store, workspaceID: workspaceID)
            })
            .followsViewer(in: library.places) { id, edge in
                if let row = wall.rowID(for: id) { rest.bring(row, to: edge, top: Anchor.first, with: proxy) }
            }
            .portalScrollRest(rest)
            .overlay { if !isAhead { empty(catalog) } }
            .onChange(of: toTop) { _, _ in
                withAnimation(PortalMotion.paging.animation(reduceMotion)) { proxy.scrollTo(Anchor.first, anchor: .top) }
            }
            .task(id: library.focusID) {
                guard let id = library.focusID else { return }
                endSelection()
                await Task.yield()
                guard !Task.isCancelled, library.focusID == id else { return }
                if let row = wall.rowID(for: id) { rest.bring(row, to: .center, top: Anchor.first, with: proxy) }
                library.focusID = nil
            }
        }
    }

    private func tile(_ work: GalleryWork) -> some View {
        let selected = selectedIDs.contains(work.id)
        let shape = RoundedRectangle(cornerRadius: PortalRadius.medium, style: .continuous)
        return GalleryMediaThumbnail(
            work: work, url: store.persistence.mediaURL(for: work.localFilename), showDuration: true
        )
        .modifier(PortalMediaSelection(selecting: isSelecting, selected: selected))
        .clipShape(shape)
        .overlay { shape.strokeBorder(PortalTheme.line, lineWidth: 0.5) }
        .contentShape(shape)
        .portalAway(library.activeViewingID == work.id)
        .background(TileMark(work.id, in: library.places))
        .modifier(LibraryTileInteraction(tap: {
            if isSelecting {
                PortalHaptics.selection()
                selectedIDs.formSymmetricDifference([work.id])
            } else {
                library.show(work)
            }
        }, select: isSelecting ? nil : { beginSelection(with: work.id) }))
        .allowsHitTesting(!saving)
        .accessibilityIdentifier("gallery.tile")
        .accessibilityLabel("\(work.label), \(work.provenance.summaryLine)")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    @ViewBuilder
    private func empty(_ catalog: GalleryCatalogSnapshot) -> some View {
        if catalog.filteredWorks.isEmpty {
            if catalog.totalCount == 0 {
                PortalEmptyState(
                    icon: .gallery, title: "No results yet", message: "Finished runs appear here.", buttonTitle: "Go to Workflows"
                ) {
                    PortalHaptics.selection()
                    store.setWorkspaceSection(.workflows)
                }
            } else if library.generatedQuery.isEmpty {
                PortalEmptyState(icon: .gallery, title: "Nothing of this kind", buttonTitle: "Show All") {
                    library.mediaFilter = .all
                }
            } else {
                let isNarrowed = library.mediaFilter != .all
                PortalEmptyState(
                    icon: .search, title: "No matches", message: "Try another workflow name or seed.",
                    buttonTitle: isNarrowed ? "Search All Kinds" : nil
                ) { library.mediaFilter = .all }
            }
        }
    }

    // MARK: Selection

    private func beginSelection(with id: String? = nil) {
        PortalKeyboardHelper.dismiss()
        PortalHaptics.selection()
        withAnimation(PortalMotion.tap.animation(reduceMotion)) {
            selectedIDs = id.map { Set([$0]) } ?? []
            isSelecting = true
        }
    }

    private func endSelection() {
        withAnimation(PortalMotion.tap.animation(reduceMotion)) {
            isSelecting = false
            selectedIDs.removeAll()
        }
    }

    private func batch(_ catalog: GalleryCatalogSnapshot) -> PortalBatch {
        let works = catalog.filteredWorks.filter { selectedIDs.contains($0.id) }
        let all = works.count == catalog.filteredWorks.count
        return PortalBatch(selection: selectedIDs, total: catalog.filteredWorks.count, items: [
            .init(id: "gallery.selection.all", glyph: .selectItems, title: all ? "None" : "All", isEnabled: !saving) {
                selectedIDs = all ? [] : Set(catalog.filteredWorks.map(\.id))
            },
            .init(id: "gallery.selection.share", glyph: .share, title: "Share", isEnabled: !works.isEmpty && !saving) {
                share(works)
            },
            .init(id: "gallery.selection.save", glyph: .download, title: "Save",
                  isEnabled: GallerySelectionPolicy(works: works).canSave, isBusy: saving) { save(works) },
            .init(id: "gallery.selection.delete", glyph: .trash, title: "Delete",
                  isEnabled: !works.isEmpty && !saving, isDestructive: true) {
                store.deleteGalleryWorks(ids: Set(works.map(\.id)))
                endSelection()
            }
        ])
    }

    private func share(_ works: [GalleryWork]) {
        let files = works.map { store.persistence.mediaURL(for: $0.localFilename) }
            .filter { FileManager.default.fileExists(atPath: $0.path) }
        if files.isEmpty { return store.showToast("Couldn’t find these files") }
        PortalSharePresenter.present(items: files)
    }

    private func save(_ works: [GalleryWork]) {
        guard !saving else { return }
        saving = true
        Task {
            defer { saving = false }
            let saved = await saveGalleryMediaToPhotos(works, store: store)
            // What is left can be tried again without saving the others twice.
            if saved.count == works.count { endSelection() } else { selectedIDs.subtract(saved) }
        }
    }
}

struct GallerySelectionPolicy {
    let works: [GalleryWork]
    var canSave: Bool { !works.isEmpty && !works.contains { $0.kind == .audio } }
}

/// The name of a day and how much it holds.
struct LibraryDayTitle: View {
    let title: String
    let count: Int
    let isFirst: Bool

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 7) {
            Text(title).portalFont(.detail, weight: .semibold).foregroundStyle(PortalTheme.ink)
            Text(count, format: .number).portalFont(.detail).monospacedDigit().foregroundStyle(PortalTheme.ink2)
        }
        .padding(.top, isFirst ? 0 : 19)
        .padding(.bottom, 9)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// Returns the results that are in Photos now.
@MainActor
@discardableResult
func saveGalleryMediaToPhotos(_ works: [GalleryWork], store: AppStore) async -> Set<String> {
    guard !works.isEmpty else { return [] }
    guard works.allSatisfy({ $0.kind != .audio }) else {
        store.showToast("Photos can’t hold sounds. Share them to Files.")
        return []
    }
    let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
    guard status == .authorized || status == .limited else {
        store.showToast("Allow Photos access in Settings to save")
        return []
    }

    var saved: Set<String> = []
    for work in works {
        let url = store.persistence.mediaURL(for: work.localFilename)
        guard FileManager.default.fileExists(atPath: url.path) else { continue }
        let ok = await withCheckedContinuation { cont in
            PHPhotoLibrary.shared().performChanges({
                if work.kind == .video {
                    PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: url)
                } else {
                    PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: url)
                }
            }) { success, _ in
                cont.resume(returning: success)
            }
        }
        if ok { saved.insert(work.id) }
    }
    let savedCount = saved.count

    if savedCount == works.count {
        PortalHaptics.success()
        store.showToast(savedCount == 1 ? "Saved to Photos" : "Saved \(savedCount) items to Photos")
    } else if savedCount > 0 {
        PortalHaptics.success()
        store.showToast("Saved \(savedCount) of \(works.count) items to Photos")
    } else {
        PortalHaptics.error()
        store.showToast("Couldn’t save to Photos")
    }
    return saved
}
