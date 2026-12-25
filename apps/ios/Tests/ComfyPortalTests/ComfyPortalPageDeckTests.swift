import SwiftUI
import XCTest
@testable import ComfyPortal

/// The pages of the four tabs, and the step from one to the next.
@MainActor
final class ComfyPortalPageDeckTests: XCTestCase {
    private struct Page: View, Equatable {
        let words: String
        let onDraw: () -> Void

        nonisolated static func == (a: Self, b: Self) -> Bool { a.words == b.words }

        var body: some View {
            onDraw()
            return Text(words)
        }
    }

    private var drawn: [PortalShellTab: Int] = [:]
    private var window: UIWindow?

    override func setUp() async throws {
        drawn = [:]
        PortalClock.shared.isManual = true
    }

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
        PortalClock.shared.advance(2)
        PortalClock.shared.isManual = false
    }

    private func deck(start: PortalShellTab) throws -> PortalPageDeckController {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let deck = PortalPageDeckController()
        feed(deck, start: start)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = deck
        window.isHidden = false
        window.layoutIfNeeded()
        self.window = window
        return deck
    }

    private func feed(_ deck: PortalPageDeckController, server: String = "a", start: PortalShellTab, words: String = "", toTop: Int = 0) {
        deck.feed(
            workspaceID: server, start: start,
            page: { tab in
                PortalDeckPage(id: server, view: Page(words: tab.title + words) { [weak self] in self?.drawn[tab, default: 0] += 1 })
            },
            dress: { $1 },
            room: { room, _ in room.set(PortalPageInsets(top: 100, bottom: 80), PortalLayoutMetrics(), toTop: toTop) }
        )
    }

    func testPagesArePreparedWithWorkflowsAndStayAlive() throws {
        let deck = try deck(start: .workflows)
        XCTAssertEqual(deck.mounted, [.workflows, .assets, .gallery])
        XCTAssertEqual(deck.view(of: .workflows)?.alpha, 1)
        XCTAssertEqual(deck.view(of: .gallery)?.alpha, 0)
        XCTAssertEqual(deck.view(of: .gallery)?.accessibilityElementsHidden, true)

        deck.show(.agent, animated: false)
        XCTAssertEqual(deck.mounted, Set(PortalShellTab.allCases))
        let gallery = deck.view(of: .gallery)
        deck.show(.gallery, animated: false)
        XCTAssertTrue(deck.view(of: .gallery) === gallery)
        XCTAssertEqual(deck.view(of: .agent)?.isUserInteractionEnabled, false)
    }

    /// The clock stands still here: a step does not wait for the next frame.
    func testAStepMovesBothPagesAtOnce() throws {
        let deck = try deck(start: .assets)
        deck.show(.gallery, animated: true)
        let old = try XCTUnwrap(deck.view(of: .assets)), new = try XCTUnwrap(deck.view(of: .gallery))
        XCTAssertEqual(deck.front, .gallery)
        let comes = try XCTUnwrap(new.layer.animation(forKey: "page.slide") as? CASpringAnimation)
        let goes = try XCTUnwrap(old.layer.animation(forKey: "page.slide") as? CASpringAnimation)
        XCTAssertEqual(comes.fromValue as? CGFloat, 32)
        XCTAssertEqual(comes.toValue as? CGFloat, 0)
        XCTAssertEqual(goes.fromValue as? CGFloat, 0)
        XCTAssertEqual(goes.toValue as? CGFloat, -32)
        XCTAssertEqual(comes.stiffness, goes.stiffness, accuracy: 0.001)
        XCTAssertTrue(new.superview?.subviews.last === new, "The page that comes lies on top")
        XCTAssertEqual(new.transform, .identity, "Only the layer travels, or the safe area would change on the way")
        XCTAssertTrue(new.isUserInteractionEnabled)
        XCTAssertFalse(old.isUserInteractionEnabled)

        deck.show(.assets, animated: true)
        XCTAssertEqual((new.layer.animation(forKey: "page.slide") as? CASpringAnimation)?.toValue as? CGFloat, 32, "Back is mirrored")
    }

    func testTheLastOfTwoQuickTapsWins() throws {
        let deck = try deck(start: .workflows)
        deck.show(.assets, animated: true)
        deck.show(.gallery, animated: true)
        XCTAssertEqual(deck.front, .gallery)
        XCTAssertEqual(deck.view(of: .assets)?.alpha, 0)
        XCTAssertEqual(deck.view(of: .workflows)?.alpha, 0)
        XCTAssertEqual(deck.view(of: .gallery)?.alpha, 1)
    }

    /// Two layers of one ground: what still shows of it is (1 - new) * (1 - old).
    func testTheGroundIsNeverBareDuringAStep() {
        func ease(_ curve: PortalFade.Curve, _ t: Double) -> Double {
            let (a, b) = curve == .easeOut ? ((0.0, 0.0), (0.58, 1.0)) : ((0.42, 0.0), (0.58, 1.0))
            var low = 0.0, high = 1.0
            func point(_ s: Double, _ p: Double, _ q: Double) -> Double { 3 * s * (1 - s) * (1 - s) * p + 3 * s * s * (1 - s) * q + s * s * s }
            for _ in 0..<30 {
                let middle = (low + high) / 2
                if point(middle, a.0, b.0) < t { low = middle } else { high = middle }
            }
            return point(low, a.1, b.1)
        }
        func done(_ fade: PortalFade, _ time: Double) -> Double {
            ease(fade.curve, min(1, max(0, (time - fade.delay) / fade.duration)))
        }
        for frame in 0...30 {
            let time = Double(frame) / 240
            let ground = (1 - done(PortalMotion.pageFadeIn, time)) * done(PortalMotion.pageFadeOut, time)
            XCTAssertLessThan(ground, 0.12, "At \(time) s")
        }
    }

    func testAPageIsDrawnAgainOnlyForItsOwnSake() throws {
        let deck = try deck(start: .workflows)
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        let before = drawn
        XCTAssertGreaterThan(before[.assets] ?? 0, 0)
        deck.show(.assets, animated: true)
        PortalClock.shared.advance(0.1)
        feed(deck, start: .assets, toTop: 1)
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        XCTAssertEqual(drawn, before, "Neither a step nor new room draws a page again")
        feed(deck, start: .assets, words: "!")
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        XCTAssertGreaterThan(drawn[.assets] ?? 0, before[.assets] ?? 0)
    }

    func testAnotherServerStartsWithItsOwnPages() throws {
        let deck = try deck(start: .workflows)
        let old = deck.view(of: .assets)
        feed(deck, server: "b", start: .assets)
        XCTAssertEqual(deck.front, .assets)
        XCTAssertEqual(deck.mounted, [.assets])
        XCTAssertFalse(deck.view(of: .assets) === old)
        XCTAssertNil(old?.superview)
        XCTAssertEqual(deck.view(of: .assets)?.alpha, 1)
    }

    // MARK: The drop in the dock

    /// Layers play the way of the drop on their own. It has to be the way its springs go, or a touch would find it
    /// somewhere else than it is seen.
    func testTheDropIsShownWhereItsSpringsAre() {
        let dock = PortalDockModel()
        dock.show(.tabs, tab: 0, animated: false)
        dock.show(.tabs, tab: 2)
        let course = dock.dropCourse()
        XCTAssertEqual(course.first, PortalDropEdges(left: 0, right: 1, lift: 0))
        XCTAssertEqual(course.last, PortalDropEdges(left: 2, right: 3, lift: 0))
        for (step, shown) in course.enumerated().dropFirst() {
            PortalClock.shared.advance(PortalDockModel.dropStep)
            XCTAssertEqual(shown.left, dock.left.value, accuracy: 0.001, "Step \(step)")
            XCTAssertEqual(shown.right, dock.right.value, accuracy: 0.001, "Step \(step)")
            XCTAssertEqual(shown.lift, dock.lift.value, accuracy: 0.1, "Step \(step)")
        }
    }

    func testTheDropSetsOffAtOnceAndFollowsAFinger() {
        let dock = PortalDockModel()
        dock.show(.tabs, tab: 0, animated: false)
        var ways: [[PortalDropEdges]] = [], places: [PortalDropEdges] = []
        dock.onDrop = { move in
            switch move {
            case .along(let course): ways.append(course)
            case .at(let edges): places.append(edges)
            }
        }
        dock.show(.tabs, tab: 2)
        XCTAssertEqual(ways.count, 1)
        XCTAssertEqual(ways.first?.last?.left, 2)
        PortalClock.shared.advance(0.4)
        XCTAssertEqual(ways.count, 1)
        XCTAssertTrue(places.isEmpty, "Its layers are on their way, nothing moves them on top of that")

        dock.drag(slot: 1.4, speed: -2)
        PortalClock.shared.advance(0.5)
        XCTAssertEqual(ways.count, 1)
        XCTAssertEqual(places.last.map { ($0.left + $0.right) / 2 } ?? 0, 1.4, accuracy: 0.05)

        XCTAssertEqual(dock.release(slot: 1.4, speed: 0), 1)
        XCTAssertEqual(ways.count, 2)
        XCTAssertEqual(ways.last?.last?.left, 1)
    }

    func testTheDockPlaysTheDropOnItsLayers() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let dock = PortalDockModel()
        dock.show(.tabs, tab: 0, animated: false)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: PortalDockTabs(model: dock, width: 370))
        window.isHidden = false
        window.layoutIfNeeded()
        self.window = window
        func all<V: UIView>(_ type: V.Type, in view: UIView) -> [V] {
            (view as? V).map { [$0] } ?? view.subviews.flatMap { all(type, in: $0) }
        }
        let drop = try XCTUnwrap(all(PortalDropBodyView.self, in: window).first?.layer.sublayers?.first)
        XCTAssertEqual(all(PortalDropGlyphView.self, in: window).count, 3)
        let form = PortalDockForm(width: 370)
        XCTAssertEqual(drop.position.x, form.tabCentre(0), accuracy: 0.01)
        XCTAssertEqual(drop.bounds.width, form.slot - 6, accuracy: 0.01)

        dock.show(.tabs, tab: 2)
        let way = try XCTUnwrap(drop.animation(forKey: "position.x") as? CAKeyframeAnimation)
        XCTAssertEqual(try XCTUnwrap(way.values?.first as? CGFloat), form.tabCentre(0), accuracy: 0.01)
        XCTAssertEqual(drop.position.x, form.tabCentre(2), accuracy: 0.1, "The layer is at its goal, the animation shows the way")

        dock.show(.agent, tab: 2)
        XCTAssertNil(drop.animation(forKey: "position.x"), "The folding dock carries the drop itself")
    }

    /// With the first server the dock appears at its full width at once. Its glyphs used to stay behind their masks.
    func testADockThatAppearsAtItsFullWidthShowsEveryTab() {
        let host = UIHostingController(rootView: PortalDockTabs(model: PortalDockModel(), width: 370))
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 400, height: 100))
        window.rootViewController = host
        window.isHidden = false
        window.layoutIfNeeded()
        func glyphs(in view: UIView) -> [PortalDropGlyphView] {
            view.subviews.flatMap { ($0 as? PortalDropGlyphView).map { [$0] } ?? glyphs(in: $0) }
        }
        let found = glyphs(in: host.view)
        XCTAssertEqual(found.count, PortalShellTab.dockTabs.count)
        for glyph in found {
            for face in glyph.subviews {
                XCTAssertGreaterThan(face.layer.mask?.sublayers?.first?.bounds.width ?? 0, 0)
            }
        }
        window.isHidden = true
    }
}
