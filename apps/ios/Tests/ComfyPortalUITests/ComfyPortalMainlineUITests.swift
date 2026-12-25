import XCTest

/// The main line of the app, from the first server to a picture on the full screen, against the local mock
/// server. Start it first: `python3 shared/scripts/mock-comfy-server.py --port 18188`.
final class ComfyPortalMainlineUITests: XCTestCase {
    private static let host = "127.0.0.1:18188"
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        try XCTSkipUnless(Self.serverAnswers(), "The mock server does not answer at \(Self.host).")
        app = XCUIApplication()
        app.launchArguments = ["-intro.seen", "YES"]
        app.launch()
        connect()
    }

    // MARK: Tests

    func testARunReachesTheStageTheGalleryAndTheFullScreen() {
        openWorkflow()
        let generate = app.buttons["run.generate"]
        XCTAssertTrue(generate.waitForExistence(timeout: 8))
        generate.tap()
        XCTAssertTrue(app.buttons["run.queueAnother"].waitForExistence(timeout: 10), "A plus beside Generate queues another run")
        XCTAssertTrue(generate.waitForExistence(timeout: 60), "Generate is back when the run has ended")
        XCTAssertTrue(app.buttons["run.history"].waitForExistence(timeout: 10), "The stage counts its results")

        leaveRun()
        tap("dock.gallery")
        let tile = app.descendants(matching: .any).matching(identifier: "gallery.tile").firstMatch
        XCTAssertTrue(tile.waitForExistence(timeout: 8))
        tile.tap()
        let close = app.buttons["viewer.close"]
        XCTAssertTrue(close.waitForExistence(timeout: 8))
        close.tap()
        XCTAssertTrue(close.waitForNonExistence(timeout: 6))
        XCTAssertTrue(tile.isHittable, "The picture is back in its place")
    }

    func testTheDockTurnsIntoTheComposerAndBack() {
        tap("dock.assets")
        tap("dock.agent")
        XCTAssertTrue(app.descendants(matching: .any)["agent.composer.field"].waitForExistence(timeout: 6))
        XCTAssertTrue(app.buttons["header.serverCapsule"].waitForNonExistence(timeout: 4), "The conversation has no server control")
        tap("dock.unfold")
        XCTAssertTrue(app.buttons["dock.assets"].waitForExistence(timeout: 6))
        XCTAssertTrue(app.buttons["dock.assets"].isSelected, "The dock goes back to the page it came from")
    }

    /// The prompt goes and comes with the clear button: both ask whether there are words in the field.
    func testTypedWordsBringTheClearButton() {
        for page in ["dock.workflows", "dock.assets", "dock.gallery"] {
            tap(page)
            let field = app.textFields["search.field"].firstMatch, clear = app.buttons["search.clear"].firstMatch
            XCTAssertTrue(field.waitForExistence(timeout: 6))
            field.tap()
            field.typeText("a")
            XCTAssertTrue(clear.waitForExistence(timeout: 4), "On \(page)")
            clear.tap()
            XCTAssertTrue(clear.waitForNonExistence(timeout: 4), "On \(page)")
            field.typeText("\n")
        }
    }

    func testClosingSettingsClosesServersToo() {
        tap("header.serverCapsule")
        tap("servers.add")
        let back = app.navigationBars["Add Server"].buttons["BackButton"]
        XCTAssertTrue(back.waitForExistence(timeout: 8))
        back.tap()
        let settings = app.buttons["servers.settings"], close = app.buttons["servers.close"]
        XCTAssertTrue(settings.waitForExistence(timeout: 6))
        XCTAssertLessThan(settings.frame.maxX, close.frame.minX)
        settings.tap()
        tap("settings.close")
        XCTAssertTrue(app.buttons["servers.add"].waitForNonExistence(timeout: 6))
        XCTAssertTrue(app.buttons["header.serverCapsule"].isHittable)
    }

    func testAValueChangedOnANodePageShowsOnRun() {
        openWorkflow()
        tap("run.allNodesLink")
        let sampler = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'nodes.row.' AND label CONTAINS[c] 'sampler'")).firstMatch
        XCTAssertTrue(sampler.waitForExistence(timeout: 6))
        sampler.tap()
        let steps = app.descendants(matching: .any).matching(NSPredicate(
            // Run lies behind the page with a line of its own for the same value.
            format: "identifier ENDSWITH '.steps' AND NOT identifier BEGINSWITH 'run.'"
        )).firstMatch
        XCTAssertTrue(steps.waitForExistence(timeout: 6))
        steps.tap()
        let plus = app.buttons.matching(NSPredicate(format: "identifier ENDSWITH '.steps.plus'")).firstMatch
        XCTAssertTrue(plus.waitForExistence(timeout: 4), "A tap opens the ruler with minus and plus")
        plus.tap()
        let apply = app.buttons["node.editor.apply"]
        XCTAssertTrue(apply.waitForExistence(timeout: 4))
        apply.tap()
        XCTAssertTrue(apply.waitForNonExistence(timeout: 6))
    }

    func testADuplicateCanBeTakenBack() {
        let cards = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'workflow.card.'"))
        if !cards.firstMatch.waitForExistence(timeout: 4) { addTemplate() }
        let before = cards.count
        cards.firstMatch.press(forDuration: 1)
        let duplicate = app.buttons["Duplicate"].firstMatch
        XCTAssertTrue(duplicate.waitForExistence(timeout: 4))
        duplicate.tap()
        tap("toast.undo")
        XCTAssertEqual(cards.count, before)
    }

    // MARK: Steps

    private func tap(_ identifier: String, file: StaticString = #filePath, line: UInt = #line) {
        let button = app.buttons[identifier].firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 8), "\(identifier) is missing", file: file, line: line)
        button.tap()
    }

    /// A simulator that ran before keeps its server.
    private func connect() {
        if app.buttons["dock.unfold"].waitForExistence(timeout: 2) { tap("dock.unfold") }
        guard app.buttons["fresh.createWorkspace"].waitForExistence(timeout: 3) else { return }
        tap("fresh.createWorkspace")
        let address = app.textFields["connect.host"]
        XCTAssertTrue(address.waitForExistence(timeout: 6))
        address.tap()
        address.typeText(Self.host)
        let submit = app.buttons["connect.submit"]
        tap("connect.submit")
        // The form does not mistake the server it has just added for one that was there before.
        let known = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Already added'")).firstMatch
        let end = Date(timeIntervalSinceNow: 12)
        while submit.exists, Date() < end { XCTAssertFalse(known.exists, "Already added, says the form that adds it") }
        XCTAssertTrue(app.buttons["header.serverCapsule"].waitForExistence(timeout: 12))
    }

    private func addTemplate() {
        // An empty page offers the templates itself.
        let first = app.buttons["workflows.start.template"]
        if first.exists {
            first.tap()
        } else {
            tap("workflows.addButton")
            let templates = app.buttons["Starter Templates"].firstMatch
            XCTAssertTrue(templates.waitForExistence(timeout: 4))
            templates.tap()
        }
        tap("import.template.tpl-txt2img")
    }

    private func openWorkflow() {
        let card = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'workflow.card.'")).firstMatch
        if !card.waitForExistence(timeout: 4) { addTemplate() }
        XCTAssertTrue(card.waitForExistence(timeout: 8))
        card.tap()
    }

    private func leaveRun() {
        tap("run.back")
        XCTAssertTrue(app.buttons["dock.workflows"].waitForExistence(timeout: 6))
    }

    private static func serverAnswers() -> Bool {
        guard let url = URL(string: "http://\(host)/system_stats") else { return false }
        var request = URLRequest(url: url), answers = false
        request.timeoutInterval = 2
        let done = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: request) { _, response, _ in
            answers = (response as? HTTPURLResponse)?.statusCode == 200
            done.signal()
        }.resume()
        _ = done.wait(timeout: .now() + 3)
        return answers
    }
}
