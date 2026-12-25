import SwiftUI
import UIKit

// MARK: - The deck of pages
// Workflows, Assets, Gallery and Agent lie on top of each other, each in a view of its own. Core Animation
// carries them over, outside the app: the step from one page to the next stays even while the app works on it.
// In one SwiftUI tree with the controls every change of page also laid out all the others again.

/// What lies on the deck for one tab. A page is only drawn again when it is not equal to the one before.
struct PortalDeckPage {
    /// Another identity starts the page anew.
    let id: AnyHashable
    let view: any View & Equatable

    func matches(_ other: PortalDeckPage) -> Bool {
        func same<V: View & Equatable>(_ view: V) -> Bool { view == other.view as? V }
        return id == other.id && same(view)
    }
}

/// What a page gets from the shell around it.
@MainActor
@Observable
final class PortalPageRoom {
    fileprivate(set) var insets = PortalPageInsets(top: 0, bottom: 0)
    fileprivate(set) var layout = PortalLayoutMetrics()
    /// Taps on the tab already in view.
    fileprivate(set) var toTop = 0

    func set(_ insets: PortalPageInsets, _ layout: PortalLayoutMetrics, toTop: Int) {
        if self.insets != insets { self.insets = insets }
        if self.layout != layout { self.layout = layout }
        if self.toTop != toTop { self.toTop = toTop }
    }
}

/// Turns the pages. The shell calls it in the moment of the tap, before anything else learns of the new page.
@MainActor
final class PortalPageTurner {
    fileprivate weak var deck: PortalPageDeckController?

    func show(_ tab: PortalShellTab) { deck?.show(tab, animated: true) }
}

struct PortalPageDeck<Dressed: View>: UIViewControllerRepresentable {
    let workspaceID: String
    let turner: PortalPageTurner
    /// The page to begin with, on a new deck and for another server. After that the turner says what is shown.
    let start: PortalShellTab
    let layout: PortalLayoutMetrics
    let insets: (PortalShellTab) -> PortalPageInsets
    let toTop: (PortalShellTab) -> Int
    let page: (PortalShellTab) -> PortalDeckPage
    /// Gives a page the objects of the shell, which do not reach into another hosting view by themselves.
    let dress: (PortalShellTab, AnyView) -> Dressed

    func makeUIViewController(context: Context) -> PortalPageDeckController {
        let deck = PortalPageDeckController()
        turner.deck = deck
        feed(deck)
        return deck
    }

    func updateUIViewController(_ deck: PortalPageDeckController, context: Context) {
        turner.deck = deck
        feed(deck)
    }

    private func feed(_ deck: PortalPageDeckController) {
        deck.feed(
            workspaceID: workspaceID, start: start, page: page, dress: { AnyView(dress($0, $1)) },
            room: { $0.set(insets($1), layout, toTop: toTop($1)) }
        )
    }
}

final class PortalPageDeckController: UIViewController {
    private struct Sheet {
        let host: UIHostingController<PortalDeckRoot>
        let room: PortalPageRoom
        var page: PortalDeckPage
    }

    private enum Move {
        static let slide = "page.slide"
        static let fade = "page.fade"
    }

    private var sheets: [PortalShellTab: Sheet] = [:]
    private(set) var front: PortalShellTab?
    private var workspaceID: String?
    private var page: ((PortalShellTab) -> PortalDeckPage)?
    private var dress: ((PortalShellTab, AnyView) -> AnyView)?
    private var room: ((PortalPageRoom, PortalShellTab) -> Void)?

    var mounted: Set<PortalShellTab> { Set(sheets.keys) }

    func view(of tab: PortalShellTab) -> UIView? { sheets[tab]?.host.view }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
    }

    // MARK: Content

    func feed(
        workspaceID: String, start: PortalShellTab, page: @escaping (PortalShellTab) -> PortalDeckPage,
        dress: @escaping (PortalShellTab, AnyView) -> AnyView, room: @escaping (PortalPageRoom, PortalShellTab) -> Void
    ) {
        self.page = page
        self.dress = dress
        self.room = room
        if self.workspaceID != workspaceID {
            // Pages of another server do not stay behind the new ones.
            self.workspaceID = workspaceID
            sheets.values.forEach(remove)
            sheets = [:]
            front = start
            mount(for: start)
        }
        for (tab, sheet) in sheets {
            room(sheet.room, tab)
            let next = page(tab)
            guard !next.matches(sheet.page) else { continue }
            sheets[tab]?.page = next
            sheet.host.rootView = root(next, tab, sheet.room)
        }
    }

    private func root(_ page: PortalDeckPage, _ tab: PortalShellTab, _ room: PortalPageRoom) -> PortalDeckRoot {
        PortalDeckRoot(room: room, content: dress?(tab, AnyView(AnyView(page.view).id(page.id))) ?? AnyView(EmptyView()))
    }

    private func mount(for tab: PortalShellTab) {
        for next in PortalShellTab.allCases where next.shouldMount(selected: tab) && sheets[next] == nil {
            guard let page = page?(next) else { continue }
            let room = PortalPageRoom()
            self.room?(room, next)
            let host = UIHostingController(rootView: root(page, next, room))
            host.view.backgroundColor = .clear
            host.view.frame = view.bounds
            host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            addChild(host)
            view.insertSubview(host.view, at: 0)
            host.didMove(toParent: self)
            sheets[next] = Sheet(host: host, room: room, page: page)
            set(host.view, isShown: next == front)
        }
    }

    private func remove(_ sheet: Sheet) {
        sheet.host.willMove(toParent: nil)
        sheet.host.view.removeFromSuperview()
        sheet.host.removeFromParent()
    }

    // MARK: Turning

    /// Both pages set off at once. Who calls hands this to the screen before anything that takes time.
    func show(_ tab: PortalShellTab, animated: Bool) {
        guard tab != front else { return }
        mount(for: tab)
        let old = front
        front = tab
        guard let next = sheets[tab]?.host.view else { return }
        guard animated, view.window != nil, let old, let last = sheets[old]?.host.view else {
            if let old, let last = sheets[old]?.host.view { set(last, isShown: false) }
            return set(next, isShown: true)
        }
        // The page being uncovered is the opaque one, whichever way the step goes.
        view.bringSubviewToFront(next)
        let step = UIAccessibility.isReduceMotionEnabled ? 0 : PortalMotion.pageStepLength * (tab.rawValue > old.rawValue ? 1 : -1)
        move(next, from: step, to: 0, isShown: true)
        move(last, from: 0, to: -step, isShown: false)
    }

    private func set(_ page: UIView, isShown: Bool) {
        page.alpha = isShown ? 1 : 0
        page.isUserInteractionEnabled = isShown
        page.accessibilityElementsHidden = !isShown
    }

    /// The view itself stays where it is, so its safe area and its layout do too. Only its layer travels.
    /// A page that can still be seen goes on from where it is.
    private func move(_ page: UIView, from start: CGFloat, to end: CGFloat, isShown: Bool) {
        let layer = page.layer, now = layer.presentation()
        let isMidway = layer.animation(forKey: isShown ? Move.fade : Move.slide) != nil
        let x = isMidway ? now?.value(forKeyPath: "transform.translation.x") as? CGFloat ?? start : start
        let opacity = now?.opacity ?? layer.opacity
        set(page, isShown: isShown)

        let slide = PortalMotion.pageStep.layerAnimation("transform.translation.x")
        slide.fromValue = x
        slide.toValue = end
        // A page that leaves is out of sight long before it would snap back.
        layer.add(slide, forKey: Move.slide)

        let curve = isShown ? PortalMotion.pageFadeIn : PortalMotion.pageFadeOut
        let fade = curve.layerAnimation("opacity")
        fade.fromValue = opacity
        fade.toValue = isShown ? 1 : 0
        fade.beginTime = layer.convertTime(CACurrentMediaTime(), from: nil) + curve.delay
        fade.fillMode = .backwards
        layer.add(fade, forKey: Move.fade)
    }
}

/// The page with the room it has under the controls.
struct PortalDeckRoot: View {
    let room: PortalPageRoom
    let content: AnyView

    var body: some View {
        content
            .modifier(PortalPageChrome(insets: room.insets))
            .environment(\.portalLayout, room.layout)
            .environment(\.portalScrollToTop, room.toTop)
    }
}
