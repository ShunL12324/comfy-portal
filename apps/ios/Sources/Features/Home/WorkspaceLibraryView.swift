import SwiftUI

struct GalleryRequest: Equatable {
    let workID: String
    let workspaceID: String
}

/// Keep Gallery search local, without publishing keystrokes through AppStore.
/// The full-screen viewer and the grid read the same live catalog, including after deletion.
@MainActor
@Observable
final class LibrarySession {
    var generatedQuery = ""
    var mediaFilter = GalleryMediaFilter.all
    var focusID: String?
    var viewingWork: GalleryWork?
    var activeViewingID: String?
    let places = TilePlaces()
    private var cache = GalleryCatalogCache()
    @ObservationIgnored private var lastWall: (groups: [GalleryDateGroup], size: CGSize, wall: GalleryWall)?

    func catalog(works: [GalleryWork], workspaceID: String) -> GalleryCatalogSnapshot {
        cache.snapshot(
            works: works, filter: mediaFilter, searchQuery: generatedQuery,
            workspaceFilterId: workspaceID
        )
    }

    /// The rows only change with the results or the width of the page, never with a selection.
    func wall(for catalog: GalleryCatalogSnapshot, width: CGFloat, target: CGFloat) -> GalleryWall {
        let size = CGSize(width: width, height: target)
        if let lastWall, lastWall.size == size, lastWall.groups == catalog.groupedWorks { return lastWall.wall }
        let wall = GalleryWall(groups: catalog.groupedWorks, width: width, target: target)
        lastWall = (catalog.groupedWorks, size, wall)
        return wall
    }

    /// Reconcile only this server's pending jobs. A change of server stops further requests.
    func refreshGenerated(store: AppStore, workspaceID: String) async {
        let pending = store.jobs.filter {
            $0.workspaceId == workspaceID && ($0.phase.isOpen || $0.isServerUnreachable)
        }.map(\.id)
        for id in pending {
            guard !Task.isCancelled, store.activeWorkspace?.id == workspaceID else { return }
            await store.recoverJob(id)
        }
        cache = GalleryCatalogCache()
    }

    func open(_ request: GalleryRequest, workspaceID: String?) {
        guard request.workspaceID == workspaceID else { return }
        closeViewer()
        focusID = request.workID
        generatedQuery = ""
        mediaFilter = .all
    }

    func changeServer() {
        closeViewer()
        focusID = nil
        generatedQuery = ""
        mediaFilter = .all
    }

    func show(_ work: GalleryWork) {
        PortalKeyboardHelper.dismiss()
        activeViewingID = work.id
        viewingWork = work
    }

    func closeViewer() {
        if viewingWork != nil { viewingWork = nil }
        if activeViewingID != nil { activeViewingID = nil }
    }
}

/// Tap and long press are mutually exclusive. A completed hold selects exactly
/// once, including when the finger stays down as the selection chrome appears.
struct LibraryTileInteraction: ViewModifier {
    let tap: () -> Void
    let select: (() -> Void)?

    func body(content: Content) -> some View {
        content
            .gesture(
                LongPressGesture(minimumDuration: 0.38, maximumDistance: 10)
                    .exclusively(before: TapGesture())
                    .onEnded { outcome in
                        switch outcome {
                        case .first: (select ?? tap)()
                        case .second: tap()
                        }
                    }
            )
            .hoverEffect(.lift)
            .accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { tap() }
            .accessibilityActions {
                if let select { Button("Select", action: select) }
            }
    }
}
