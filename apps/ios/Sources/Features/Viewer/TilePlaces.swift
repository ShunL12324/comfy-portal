import SwiftUI
import UIKit

// MARK: - Where the tiles of a page are
// A picture leaves from its tile and goes back to it. Empty UIKit views mark the tiles; they are asked at the
// moment of a flight, so scrolling costs nothing.

@MainActor
final class TilePlaces {
    private struct Mark { weak var view: UIView? }

    private var tiles: [String: Mark] = [:]
    private weak var room: UIView?
    private var scroll: ((String, UnitPoint) -> Void)?
    let radius: CGFloat

    init(radius: CGFloat = PortalRadius.medium) { self.radius = radius }

    func mark(_ id: String, _ view: UIView) { tiles[id] = Mark(view: view) }

    func forget(_ id: String, _ view: UIView) {
        if tiles[id]?.view === view || tiles[id]?.view == nil { tiles[id] = nil }
    }

    func markRoom(_ view: UIView, scroll: ((String, UnitPoint) -> Void)? = nil) {
        room = view
        self.scroll = scroll
    }

    /// In the window, as the full screen counts.
    func frame(of id: String) -> CGRect? {
        guard let tile = tiles[id]?.view, tile.window != nil, tile.bounds.width > 10, tile.bounds.height > 10 else { return nil }
        return tile.convert(tile.bounds, to: nil)
    }

    /// What a page shows between its controls. The mark lies in its safe area, so nothing is taken off here.
    private func room(of id: String) -> CGRect? {
        guard let window = tiles[id]?.view?.window else { return nil }
        let page = room.flatMap { $0.window === window ? $0.convert($0.bounds, to: nil) : nil } ?? window.bounds
        return page.intersection(window.bounds)
    }

    /// Nil when less than a quarter of the tile is on screen: then there is no place to go back to.
    func home(of id: String) -> ViewerHome? {
        guard let frame = frame(of: id), let room = room(of: id) else { return nil }
        let seen = frame.intersection(room)
        guard !seen.isNull, seen.width * seen.height >= frame.width * frame.height * 0.25 else { return nil }
        return ViewerHome(frame: frame, radius: radius)
    }

    /// The edge a tile has to go to so that all of it can be seen. Nil when it can be already.
    func edge(for id: String) -> UnitPoint? {
        // Without a tile the picture lies far down the page.
        guard let frame = frame(of: id), let room = room(of: id) else { return .center }
        if frame.minY < room.minY - 1 { return .top }
        return frame.maxY > room.maxY + 1 ? .bottom : nil
    }

    /// The page goes along with the full screen, so there is a tile to come back to. It moves by the shortest way.
    /// Only while nobody can see it: `ViewerModel.isCovered`.
    func follow(_ id: String) {
        if room?.window != nil, let edge = edge(for: id) { scroll?(id, edge) }
    }
}

extension View {
    /// For the scroll view that holds the tiles. Give the edge on to `scrollTo`: without one it also moves a grid sideways.
    func followsViewer(in places: TilePlaces, scroll: @escaping (String, UnitPoint) -> Void) -> some View {
        background { TileMark(roomOf: places, scroll: scroll) }
    }
}

/// Goes behind a tile, or behind the scroll view that holds the tiles.
struct TileMark: UIViewRepresentable {
    enum Role: Equatable {
        case tile(String)
        case room
    }

    let role: Role
    let places: TilePlaces
    private var scroll: ((String, UnitPoint) -> Void)?

    init(_ id: String, in places: TilePlaces) {
        role = .tile(id)
        self.places = places
    }

    init(roomOf places: TilePlaces, scroll: @escaping (String, UnitPoint) -> Void) {
        role = .room
        self.places = places
        self.scroll = scroll
    }

    func makeUIView(context: Context) -> MarkView {
        let view = MarkView()
        view.isUserInteractionEnabled = false
        view.backgroundColor = .clear
        return view
    }

    func updateUIView(_ view: MarkView, context: Context) {
        if view.role != role || view.places !== places { view.leave() }
        view.role = role
        view.places = places
        view.scroll = scroll
        view.enter()
    }

    static func dismantleUIView(_ view: MarkView, coordinator: ()) { view.leave() }

    final class MarkView: UIView {
        var role: Role?
        weak var places: TilePlaces?
        var scroll: ((String, UnitPoint) -> Void)?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            if window == nil { leave() } else { enter() }
        }

        func enter() {
            guard window != nil else { return }
            switch role {
            case .tile(let id): places?.mark(id, self)
            case .room: places?.markRoom(self, scroll: scroll)
            case nil: break
            }
        }

        func leave() {
            if case .tile(let id) = role { places?.forget(id, self) }
        }
    }
}

// MARK: - A result opened from a page

/// The shell shows it over its pages, a sheet over itself.
@MainActor
@Observable
final class WorkViewerSession {
    struct Show: Identifiable {
        let id = UUID()
        let work: GalleryWork
        let places: TilePlaces
    }

    private(set) var show: Show?
    /// The result whose picture is out of its tile.
    private(set) var away: String?

    func open(_ work: GalleryWork, from places: TilePlaces) {
        PortalKeyboardHelper.dismiss()
        away = work.id
        withoutMotion { show = Show(work: work, places: places) }
    }

    func front(_ id: String) { away = id }

    func close() {
        // Every page change closes viewers. Writing nil over nil would still redraw whoever reads it.
        if show != nil { withoutMotion { show = nil } }
        if away != nil { away = nil }
    }

    func isAway(_ id: String, in places: TilePlaces) -> Bool { away == id && show?.places === places }
}

private struct WorkViewerCover: ViewModifier {
    @EnvironmentObject private var store: AppStore
    @State private var session = WorkViewerSession()

    func body(content: Content) -> some View {
        content
            .environment(session)
            .fullScreenCover(item: Binding(get: { session.show }, set: { if $0 == nil { session.close() } })) { show in
                WorkViewer(
                    first: show.work, works: show.work.runSiblings(in: store.galleryWorks), linksToGallery: true,
                    home: { show.places.home(of: $0) }, onShow: { session.front($0) }, onClosed: { session.close() }
                )
                .overlay(alignment: .bottom) { PortalToastLayer().padding(.bottom, PortalChrome.toastBottom) }
                .presentationBackground(.clear)
            }
    }
}

extension View {
    /// Opens results over a sheet. Pages in the shell use the viewer of the shell.
    func workViewerCover() -> some View { modifier(WorkViewerCover()) }
}
