import SwiftUI
import UIKit
import XCTest
@testable import ComfyPortal

/// The dock, the top controls, the flight of a picture and the wall of results.
@MainActor
final class ComfyPortalShellTests: XCTestCase {
    private var wasManual = false

    override func setUp() async throws {
        wasManual = PortalClock.shared.isManual
        PortalClock.shared.isManual = true
    }

    override func tearDown() async throws {
        PortalClock.shared.advance(5)
        PortalClock.shared.isManual = wasManual
    }

    // MARK: Dock

    func testDockFormsRestWithOneGapAndFullTouchTargets() {
        XCTAssertEqual(PortalShellTab.dockTabs, [.workflows, .assets, .gallery])
        for width: CGFloat in [288, 343, 370] {
            let tabs = PortalDockForm(width: width)
            XCTAssertEqual(tabs.trailing.width, PortalChrome.dockTabs, accuracy: 0.001)
            XCTAssertEqual(tabs.trailing.minX - tabs.leading.maxX, PortalDockForm.gap, accuracy: 0.001)
            XCTAssertEqual(tabs.leading.width, tabs.tabsWidth, accuracy: 0.001)
            XCTAssertGreaterThanOrEqual(tabs.slot, PortalChrome.control)

            let composer = PortalDockForm(width: width, split: 1)
            XCTAssertEqual(composer.leading.width, PortalChrome.dockCompact, accuracy: 0.001)
            XCTAssertEqual(composer.trailing.minX - composer.leading.maxX, PortalDockForm.gap, accuracy: 0.001)
            XCTAssertEqual(composer.trailing.maxX, width, accuracy: 0.001)

            let run = PortalDockForm(width: width, split: 1, bud: 1)
            let plus = try? XCTUnwrap(run.plus)
            XCTAssertEqual((plus?.minX ?? 0) - run.trailing.maxX, PortalDockForm.gap, accuracy: 0.001)
            XCTAssertEqual(plus?.width ?? 0, PortalChrome.dockCompact, accuracy: 0.001)
        }
    }

    func testDockIsOneBodyInTheMiddleOfAChangeAndNeverTurnsInsideOut() {
        // The spring itself passes its goal by about one percent, a quick reversal by a little more.
        for step in 0...104 {
            let form = PortalDockForm(width: 370, split: CGFloat(step) / 100)
            XCTAssertGreaterThan(form.leading.width, 40, "\(step)")
            XCTAssertGreaterThan(form.trailing.width, 40, "\(step)")
        }
        let middle = PortalDockForm(width: 370, split: 0.45)
        XCTAssertGreaterThan(middle.leading.maxX, middle.trailing.minX, "The pieces flow through each other")
        let selecting = PortalDockForm(width: 370, select: 1)
        XCTAssertGreaterThan(selecting.leading.maxX, selecting.trailing.minX)
        XCTAssertEqual(selecting.covered, 1)
    }

    func testUnchosenTabsLeaveBeforeTheChosenGlyphReachesThem() {
        let form = PortalDockForm(width: 370, split: 0.7)
        let x = form.ride(from: form.tabCentre(2))
        XCTAssertLessThan(form.presence(of: 1, chosen: 2, chosenX: x), 0.5)
        XCTAssertEqual(form.presence(of: 2, chosen: 2, chosenX: x), 1)
        XCTAssertEqual(PortalDockForm(width: 370).presence(of: 0, chosen: 2, chosenX: 300), 1)
    }

    func testDropStretchesOnItsWayAndSettlesInTheChosenSlot() {
        let dock = PortalDockModel()
        dock.show(.tabs, tab: 0, animated: false)
        dock.show(.tabs, tab: 2)
        var widest: CGFloat = 0, highest: CGFloat = 0
        for _ in 0..<60 {
            PortalClock.shared.advance(1.0 / 60)
            widest = max(widest, dock.right.value - dock.left.value)
            highest = max(highest, dock.lift.value)
        }
        XCTAssertGreaterThan(widest, 1.25)
        XCTAssertGreaterThan(highest, 0.7)
        PortalClock.shared.advance(2)
        XCTAssertEqual(dock.left.value, 2, accuracy: 0.001)
        XCTAssertEqual(dock.right.value, 3, accuracy: 0.001)
        XCTAssertEqual(dock.lift.value, 0, accuracy: 0.01)
    }

    func testDockTurnsRoundInTheMiddleWithoutAJump() {
        let dock = PortalDockModel()
        dock.show(.tabs, tab: 1, animated: false)
        dock.show(.agent, tab: 1)
        PortalClock.shared.advance(0.18)
        let before = dock.split.value
        XCTAssertGreaterThan(before, 0.1)
        dock.show(.tabs, tab: 1)
        PortalClock.shared.advance(1.0 / 60)
        XCTAssertEqual(dock.split.value, before, accuracy: 0.2)
        PortalClock.shared.advance(2)
        XCTAssertEqual(dock.split.value, 0, accuracy: 0.002)
        XCTAssertEqual(dock.kind, .tabs)
        XCTAssertEqual(dock.long, .agent, "The long piece keeps its content while it folds")
    }

    func testDraggedDropFollowsTheFingerAndAFlickReachesTheNextTab() {
        let dock = PortalDockModel()
        dock.show(.tabs, tab: 0, animated: false)
        dock.drag(slot: 0.6, speed: 2)
        XCTAssertTrue(dock.isDragging)
        dock.drag(slot: 1.4, speed: 2)
        PortalClock.shared.advance(0.5)
        XCTAssertEqual((dock.left.value + dock.right.value) / 2, 1.4, accuracy: 0.05)
        XCTAssertEqual(dock.release(slot: 1.9, speed: 4), 2)
        XCTAssertEqual(dock.release(slot: 9, speed: 0), 2)
        XCTAssertEqual(dock.release(slot: -3, speed: 0), 0)
        PortalClock.shared.advance(2)
        XCTAssertEqual(dock.left.value, 0, accuracy: 0.001)
    }

    func testSpringsDisappearWithReduceMotion() {
        XCTAssertNil(PortalMotion.liquid.animation(true))
        XCTAssertNotNil(PortalMotion.liquid.animation(false))
    }

    // MARK: Top controls

    func testSearchHasItsOwnRowUntilThePhoneIsOnItsSide() {
        let phone = PortalTopLayout(width: 370, safeTop: 62, isCompact: false, hasSearch: true)
        let field = phone.search(leading: 150, trailing: 96)
        XCTAssertEqual(field.minX, 0)
        XCTAssertEqual(field.width, 370)
        XCTAssertGreaterThanOrEqual(field.minY, PortalChrome.control + PortalChrome.gap)
        XCTAssertGreaterThan(phone.content, phone.controls + field.maxY)
        XCTAssertEqual(phone.inset, phone.content - 62)

        let side = PortalTopLayout(width: 734, safeTop: 0, isCompact: true, hasSearch: true)
        let inline = side.search(leading: 150, trailing: 96)
        XCTAssertEqual(inline.minY, 0)
        XCTAssertGreaterThanOrEqual(inline.minX, 150 + PortalChrome.gap)
        XCTAssertLessThanOrEqual(inline.maxX, 734 - 96 - PortalChrome.gap + 0.001)
        XCTAssertLessThan(side.content, phone.content)
        let plain = PortalTopLayout(width: 370, safeTop: 62, isCompact: false, hasSearch: false)
        XCTAssertLessThan(plain.content, phone.content)
        XCTAssertEqual(plain.content - plain.controls - PortalChrome.control, PortalChrome.margin, "As far as from the sides")
        XCTAssertEqual(phone.content - phone.controls - phone.search(leading: 0, trailing: 0).maxY, PortalChrome.margin)
    }

    /// On an iPad the buttons of the window stand in the first row. The search below them keeps the whole width.
    func testButtonsOfAWindowTakeRoomFromTheFirstRowOnly() {
        let window = PortalTopLayout(width: 340, safeTop: 0, isCompact: false, hasSearch: true, lead: 52)
        XCTAssertEqual(window.search(leading: 150, trailing: 96).minX, 0)
        XCTAssertEqual(window.search(leading: 150, trailing: 96).width, 340)
        let low = PortalTopLayout(width: 734, safeTop: 0, isCompact: true, hasSearch: true, lead: 52)
        let inline = low.search(leading: 150, trailing: 96)
        XCTAssertEqual(inline.minX, 52 + 150 + PortalChrome.gap)
        XCTAssertLessThanOrEqual(inline.maxX, 734 - 96 - PortalChrome.gap + 0.001)
    }

    func testLongServerNamesStopAtTheirLimit() {
        func width(_ text: String) -> CGFloat {
            let view = PortalNaturalWidth(limit: 120) { Text(text).lineLimit(1) }
            return UIHostingController(rootView: view).sizeThatFits(in: CGSize(width: 390, height: 80)).width
        }
        XCTAssertLessThan(width("Den"), 60)
        XCTAssertEqual(width(String(repeating: "Render Farm ", count: 9)), 120, accuracy: 1)
    }

    // MARK: A picture on its way

    private func image() -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: 8, height: 10)).image { _ in }
    }

    func testAnchorsReportPlacesRelativeToTheirHostWhileOnScreen() {
        let registry = PortalTransitionAnchorRegistry()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let host = UIView(frame: CGRect(x: 0, y: 62, width: 402, height: 778))
        let stage = UIView(frame: CGRect(x: 20, y: 60, width: 362, height: 420))
        host.addSubview(stage)
        window.addSubview(host)
        registry.register(id: .flightHost, view: host, cornerRadius: 0, overscan: 0)
        registry.register(id: .workflow("a"), view: stage, cornerRadius: PortalRadius.xlarge, overscan: 14)
        let place = registry.place(of: .workflow("a"), relativeTo: .flightHost)
        XCTAssertEqual(place?.frame, CGRect(x: 20, y: 60, width: 362, height: 420))
        XCTAssertEqual(place?.radius, PortalRadius.xlarge)
        XCTAssertEqual(place?.overscan, 14)
        XCTAssertNil(registry.place(of: .runStage, relativeTo: .flightHost))
        stage.removeFromSuperview()
        XCTAssertNil(registry.place(of: .workflow("a"), relativeTo: .flightHost), "Off screen there is nothing to fly to")
    }

    func testFlightWaitsForItsGoalThenLandsExactlyOnIt() {
        let flight = PortalFlight()
        let from = PortalFlight.Place(frame: CGRect(x: 16, y: 200, width: 52, height: 64), radius: 13)
        var goal = PortalFlight.Place(frame: CGRect(x: 38, y: 112, width: 326, height: 360), radius: 24)
        var isReady = false, last = from
        flight.start(.init(workflowID: "a", image: image(), isOpening: true), from: from, to: { isReady ? goal : nil })
        XCTAssertTrue(flight.carries("a"))
        PortalClock.shared.advance(0.1)
        XCTAssertEqual(flight.place, from, "The copy covers the original until the next page is there")
        isReady = true
        PortalClock.shared.advance(0.2)
        XCTAssertGreaterThan(flight.place.frame.width, from.frame.width)
        XCTAssertLessThan(flight.place.frame.minY, from.frame.minY)
        // A notice came in above the picture.
        goal.frame.origin.y += 60
        for _ in 0..<240 where flight.carries("a") {
            last = flight.place
            PortalClock.shared.advance(1.0 / 60)
        }
        XCTAssertFalse(flight.carries("a"))
        XCTAssertEqual(last.frame.minY, goal.frame.minY, accuracy: 0.5)
        XCTAssertEqual(last.frame.height, goal.frame.height, accuracy: 0.5)
    }

    func testFlightGivesUpWhenThePageNeverShowsItsPicture() {
        let flight = PortalFlight()
        let place = PortalFlight.Place(frame: CGRect(x: 0, y: 0, width: 50, height: 60), radius: 13)
        flight.start(.init(workflowID: "a", image: image(), isOpening: false), from: place, to: { nil })
        PortalClock.shared.advance(1)
        XCTAssertNil(flight.cargo)
        XCTAssertNil(flight.visible)
    }

    func testCropMovesFromTheCoverToTheStageWithoutLeavingItsRange() {
        let cover = PortalFlight.Place(
            frame: CGRect(x: 16, y: 180, width: 370, height: 404), radius: 30, overscan: 14, drift: -6, focalY: 0.47
        )
        let stage = PortalFlight.Place(frame: CGRect(x: 38, y: 112, width: 326, height: 360), radius: 24)
        let over = cover.mixed(with: stage, 1.06)
        XCTAssertLessThan(over.frame.width, stage.frame.width, "The frame may swing past its goal")
        XCTAssertEqual(over.overscan, 0)
        XCTAssertEqual(over.drift, 0)
        XCTAssertEqual(over.radius, 24)
        XCTAssertEqual(WorkflowCover.drift(minY: 180, base: 180), 0)
        XCTAssertEqual(WorkflowCover.drift(minY: -4000, base: 180), WorkflowCover.overscan)
    }

    // MARK: Walls

    func testWallRowsFillTheWidthAndStayCloseToTheirTarget() {
        let ratios: [CGFloat] = [0.8, 0.8, 1.5, 0.67, 1.78, 0.56, 0.8, 1, 1.2, 0.75, 3, 0.4, 0.9]
        for width: CGFloat in [338, 370, 706] {
            let rows = GalleryWall.rows(ratios: ratios, width: width, target: 176)
            XCTAssertEqual(rows.flatMap { Array($0.0) }, Array(ratios.indices), "Every work once, in order")
            for (range, height) in rows.dropLast() {
                let used = ratios[range].reduce(0, +) * height + GalleryWall.gap * CGFloat(range.count - 1)
                XCTAssertEqual(used, width, accuracy: 0.01)
                XCTAssertLessThan(height, 176 * 2)
            }
            if let last = rows.last {
                let used = ratios[last.0].reduce(0, +) * last.1 + GalleryWall.gap * CGFloat(last.0.count - 1)
                XCTAssertLessThanOrEqual(used, width + 0.01)
            }
        }
        XCTAssertTrue(GalleryWall.rows(ratios: [], width: 370, target: 176).isEmpty)
    }

    func testAssetsShowThreeOnAPhoneAndMoreOnAWiderWindow() {
        XCTAssertEqual(ServerAssetGridCard.columns(width: 288), 3)
        XCTAssertEqual(ServerAssetGridCard.columns(width: 370), 3)
        XCTAssertGreaterThan(ServerAssetGridCard.columns(width: 706), 4)
    }
}
