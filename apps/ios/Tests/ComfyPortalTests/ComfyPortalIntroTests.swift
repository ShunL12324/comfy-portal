@testable import ComfyPortal
import XCTest

@MainActor
final class ComfyPortalIntroTests: XCTestCase {
    func testTheIntroComesOnceAndOnlyBeforeTheFirstServer() {
        XCTAssertTrue(Intro.shows(seen: false, hasServer: false))
        XCTAssertFalse(Intro.shows(seen: true, hasServer: false))
        XCTAssertFalse(Intro.shows(seen: false, hasServer: true), "An update does not interrupt someone with a server")
    }

    func testASwipeTurnsOnePageAtMostAndStaysInside() {
        XCTAssertEqual(Intro.goal(from: 0, at: 0.2, speed: 0), 0)
        XCTAssertEqual(Intro.goal(from: 0, at: 0.2, speed: 3), 1)
        XCTAssertEqual(Intro.goal(from: 0, at: 0.9, speed: 9), 1)
        XCTAssertEqual(Intro.goal(from: 2, at: 2.2, speed: 4), 2)
        XCTAssertEqual(Intro.goal(from: 0, at: -0.2, speed: -4), 0)
        XCTAssertEqual(Intro.goal(from: 2, at: 1.6, speed: -2), 1)
    }

    func testTheScenePartsNeverOverlapNorLeaveTheirRoom() {
        for size in [CGSize(width: 327, height: 300), CGSize(width: 354, height: 470), CGSize(width: 420, height: 560)] {
            let run = IntroForm(size: size, at: 1)
            XCTAssertLessThan(run.lead.maxY, run.dial.minY)
            XCTAssertLessThan(run.dial.maxY, run.generate.minY)
            XCTAssertLessThanOrEqual(run.generate.maxY, size.height + 0.5, "\(size)")
            let answer = IntroForm(size: size, at: 2)
            XCTAssertLessThan(answer.server.maxY, answer.question.minY)
            XCTAssertLessThan(answer.question.maxY, answer.lead.minY)
            XCTAssertLessThanOrEqual(answer.lead.maxY, size.height + 0.5, "\(size)")
        }
    }

    func testThePrintsOfTheIntroAreInTheApp() {
        for print in IntroPrint.fan + IntroPrint.lights {
            for dark in [true, false] { XCTAssertNotNil(print.url(dark: dark), "\(print)") }
        }
    }

    func testEveryPlaceInTheGuideEndsWithAnAddressAndItsDocumentsExist() {
        for isChinese in [true, false] {
            let guide = ConnectionGuide(isChinese: isChinese)
            for place in ConnectionGuide.Place.allCases {
                let steps = guide.steps(for: place)
                XCTAssertEqual(steps.map(\.id), [1, 2, 3])
                XCTAssertNotNil(steps.last?.example)
                for document in guide.more(for: place) {
                    XCTAssertNotNil(PortalDocsStore.entry(topic: document.topic, lang: isChinese ? "zh" : "en"))
                }
            }
        }
    }
}
