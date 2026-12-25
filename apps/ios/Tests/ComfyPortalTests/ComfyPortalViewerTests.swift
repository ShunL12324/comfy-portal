import AVFoundation
import SwiftUI
import UIKit
import XCTest
@testable import ComfyPortal

/// The full screen: a picture leaves its tile, is looked at, and goes back.
@MainActor
final class ComfyPortalViewerTests: XCTestCase {
    private var wasManual = false
    private let phone = ViewerLayout(size: CGSize(width: 393, height: 852), safe: EdgeInsets(top: 59, leading: 0, bottom: 34, trailing: 0))
    private let tile = ViewerHome(frame: CGRect(x: 16, y: 300, width: 176, height: 220), radius: 13)

    override func setUp() async throws {
        wasManual = PortalClock.shared.isManual
        PortalClock.shared.isManual = true
    }

    override func tearDown() async throws {
        PortalClock.shared.advance(5)
        PortalClock.shared.isManual = wasManual
    }

    private func model(_ ids: [String] = ["a", "b", "c"], first: String = "b", settings: Bool = true) -> ViewerModel {
        let model = ViewerModel(items: ids.map { ViewerItem(id: $0, kind: .image, aspect: 0.8, hasSettings: settings) }, first: first)
        model.layout = phone
        return model
    }

    private func opened(_ ids: [String] = ["a", "b", "c"], first: String = "b", settings: Bool = true) -> ViewerModel {
        let model = model(ids, first: first, settings: settings)
        model.enter(from: tile)
        PortalClock.shared.advance(2)
        return model
    }

    private func front(_ model: ViewerModel) -> ViewerModel.Place? { model.places.first(where: \.isCurrent) }

    private func assertEqual(_ a: CGRect?, _ b: CGRect, _ slack: CGFloat = 0.5, file: StaticString = #filePath, line: UInt = #line) {
        guard let a else { return XCTFail("No picture", file: file, line: line) }
        for (x, y) in [(a.minX, b.minX), (a.minY, b.minY), (a.width, b.width), (a.height, b.height)] {
            XCTAssertEqual(x, y, accuracy: slack, file: file, line: line)
        }
    }

    // MARK: Places

    func testPicturesStandBetweenTheControlsOnEveryScreen() {
        let screens: [(CGSize, EdgeInsets)] = [
            (CGSize(width: 375, height: 667), EdgeInsets(top: 20, leading: 0, bottom: 0, trailing: 0)),
            (CGSize(width: 393, height: 852), EdgeInsets(top: 59, leading: 0, bottom: 34, trailing: 0)),
            (CGSize(width: 440, height: 956), EdgeInsets(top: 62, leading: 0, bottom: 34, trailing: 0)),
            (CGSize(width: 1024, height: 1366), EdgeInsets(top: 24, leading: 0, bottom: 20, trailing: 0)),
            (CGSize(width: 1366, height: 1024), EdgeInsets(top: 24, leading: 0, bottom: 20, trailing: 0)),
            (CGSize(width: 852, height: 393), EdgeInsets(top: 0, leading: 59, bottom: 21, trailing: 59))
        ]
        for (size, safe) in screens {
            let layout = ViewerLayout(size: size, safe: safe)
            for aspect: CGFloat in [0.1, 0.56, 0.8, 1, 1.78, 6] {
                let rest = layout.rest(aspect)
                XCTAssertTrue(CGRect(origin: .zero, size: size).insetBy(dx: -0.5, dy: -0.5).contains(rest))
                XCTAssertEqual(rest.width / rest.height, aspect, accuracy: 0.001)
                if !layout.isLow {
                    XCTAssertGreaterThanOrEqual(rest.minY, layout.barBottom)
                    XCTAssertLessThanOrEqual(rest.maxY, size.height - layout.actionsRest - ViewerLayout.actions)
                }
                let info: CGFloat = 430, aside = layout.aside(aspect, info: info)
                XCTAssertLessThanOrEqual(aside.width, rest.width + 0.5)
                XCTAssertFalse(aside.insetBy(dx: 1, dy: 1).intersects(layout.infoRect(info)), "\(size) \(aspect)")
            }
            XCTAssertGreaterThanOrEqual(layout.barTop, safe.top - 4)
        }
        XCTAssertEqual(ViewerLayout.fit(.nan, in: CGRect(x: 0, y: 0, width: 80, height: 100)).width, 80, accuracy: 0.01)
    }

    func testPictureLeavesItsTileAndGoesBackToWhereverTheTileIsNow() {
        let model = model()
        model.enter(from: tile)
        assertEqual(front(model)?.frame, tile.frame)
        XCTAssertEqual(front(model)?.radius ?? 0, tile.radius, accuracy: 0.01)
        PortalClock.shared.advance(2)
        assertEqual(front(model)?.frame, phone.rest(0.8))
        XCTAssertEqual(front(model)?.radius ?? 1, 0, accuracy: 0.1)
        XCTAssertEqual(model.night, 1, accuracy: 0.01)
        XCTAssertEqual(model.chrome, 1, accuracy: 0.01)

        var closed = 0
        let scrolled = ViewerHome(frame: tile.frame.offsetBy(dx: 0, dy: -90), radius: 13)
        model.close(to: { scrolled }) { closed += 1 }
        model.close(to: { [tile] in tile }) { closed += 1 }
        PortalClock.shared.advance(2)
        XCTAssertEqual(closed, 1)
        assertEqual(front(model)?.frame, scrolled.frame)
        XCTAssertEqual(model.night, 0, accuracy: 0.01)
    }

    func testPictureWithoutATileShrinksAwayInsteadOfFlyingNowhere() {
        let model = opened()
        model.close(to: { nil }) {}
        PortalClock.shared.advance(2)
        XCTAssertEqual(front(model)?.opacity ?? 1, 0, accuracy: 0.01)
        XCTAssertEqual(front(model)?.frame.midX ?? 0, phone.rest(0.8).midX, accuracy: 0.5)
    }

    func testAPictureLandsOnItsTileEvenIfThePageMovesOnTheWay() {
        let model = opened()
        var place: ViewerHome? = tile
        model.close(to: { place }) {}
        PortalClock.shared.advance(0.1)
        // A new result came in above, and later the tile was not there for a moment.
        let moved = ViewerHome(frame: tile.frame.offsetBy(dx: 185, dy: 40), radius: 13)
        place = moved
        PortalClock.shared.advance(0.1)
        place = nil
        PortalClock.shared.advance(2)
        assertEqual(front(model)?.frame, moved.frame)
        XCTAssertEqual(front(model)?.opacity, 1)
    }

    func testAPictureCaughtOnItsWayToTheNextOneGoesHomeAlone() {
        let model = opened()
        model.go(1)
        while model.position.value < 1.3 { PortalClock.shared.advance(1.0 / 120) }
        model.close(to: { [tile] in tile }) {}
        for _ in 0..<120 {
            PortalClock.shared.advance(1.0 / 60)
            XCTAssertEqual(model.current?.id, "b")
        }
        assertEqual(front(model)?.frame, tile.frame)
    }

    func testThePageBelowMayMoveOnlyWhileNobodySeesIt() {
        let model = model()
        model.enter(from: tile)
        while !model.isCovered {
            XCTAssertLessThan(model.night, 1)
            PortalClock.shared.advance(1.0 / 120)
        }
        XCTAssertLessThan(model.open.value, 0.9, "As soon as it is dark, not when the picture has come to rest")
        PortalClock.shared.advance(2)
        XCTAssertTrue(model.isCovered)

        // Pulled down, the picture shows the page.
        model.grab(CGPoint(x: 0, y: 500))
        model.move(CGSize(width: 0, height: 160))
        XCTAssertFalse(model.isCovered)
        model.move(CGSize(width: 0, height: 30))
        XCTAssertFalse(model.release(CGSize(width: 0, height: 30), velocity: .zero))
        PortalClock.shared.advance(2)
        XCTAssertTrue(model.isCovered)

        model.close(to: { [tile] in tile }) {}
        for _ in 0..<60 {
            XCTAssertFalse(model.isCovered)
            PortalClock.shared.advance(1.0 / 60)
        }
    }

    func testWithReduceMotionTheFullScreenFadesWhereItStands() {
        let model = ViewerModel(items: [ViewerItem(id: "a", kind: .image, aspect: 0.8)], first: "a", travels: false)
        model.layout = phone
        model.enter(from: tile)
        XCTAssertEqual(front(model)?.opacity, 0)
        var closed = 0, last: CGFloat = 0
        for _ in 0..<60 {
            PortalClock.shared.advance(1.0 / 60)
            assertEqual(front(model)?.frame, phone.rest(0.8), 0.01)
            XCTAssertGreaterThanOrEqual(front(model)?.opacity ?? 0, last)
            last = front(model)?.opacity ?? 0
        }
        XCTAssertEqual(last, 1, accuracy: 0.01)
        XCTAssertTrue(model.isCovered)
        model.close(to: { [tile] in tile }) { closed += 1 }
        XCTAssertEqual(closed, 0)
        for _ in 0..<60 {
            PortalClock.shared.advance(1.0 / 60)
            assertEqual(front(model)?.frame, phone.rest(0.8), 0.01)
        }
        XCTAssertEqual(front(model)?.opacity ?? 1, 0, accuracy: 0.01)
        XCTAssertEqual(model.night, 0, accuracy: 0.01)
        XCTAssertEqual(closed, 1)
    }

    func testMeasuredProportionsNeverOverruleWrittenOnes() {
        let model = ViewerModel(items: [ViewerItem(id: "a", kind: .image), ViewerItem(id: "b", kind: .image, aspect: 2)], first: "a")
        model.measure("a", CGSize(width: 300, height: 200))
        model.measure("b", CGSize(width: 300, height: 200))
        model.measure("a", .zero)
        XCTAssertEqual(model.items.map(model.aspect), [1.5, 2])
    }

    // MARK: Finger

    func testOneSwipeTurnsOnePictureAndTheEndsResist() {
        let model = opened()
        model.grab(CGPoint(x: -900, y: 40))
        XCTAssertEqual(model.drag, .page)
        model.move(CGSize(width: -380, height: 12))
        XCTAssertFalse(model.release(CGSize(width: -380, height: 12), velocity: CGPoint(x: -4000, y: 0)))
        PortalClock.shared.advance(2)
        XCTAssertEqual(model.current?.id, "c")

        model.grab(CGPoint(x: -900, y: 0))
        model.move(CGSize(width: -200, height: 0))
        XCTAssertEqual(model.position.value, 2 + 200 / phone.step * 0.3, accuracy: 0.001)
        _ = model.release(CGSize(width: -200, height: 0), velocity: .zero)
        PortalClock.shared.advance(2)
        XCTAssertEqual(model.position.value, 2, accuracy: 0.001)

        // A short, slow one stays.
        model.grab(CGPoint(x: 200, y: 0))
        model.move(CGSize(width: 60, height: 0))
        _ = model.release(CGSize(width: 60, height: 0), velocity: CGPoint(x: 30, y: 0))
        PortalClock.shared.advance(2)
        XCTAssertEqual(model.current?.id, "c")
    }

    func testFirstMovementDecidesBetweenSettingsAndPulling() {
        let model = opened()
        model.grab(CGPoint(x: 0, y: -300))
        XCTAssertEqual(model.drag, .settings)
        model.move(CGSize(width: 0, height: -220))
        XCTAssertFalse(model.release(CGSize(width: 0, height: -220), velocity: .zero))
        PortalClock.shared.advance(2)
        XCTAssertTrue(model.showsSettings)
        XCTAssertLessThan(front(model)?.frame.maxY ?? 0, model.settingsRect.minY + 1)

        // With the settings up, down puts them away first.
        model.grab(CGPoint(x: 0, y: 300))
        XCTAssertEqual(model.drag, .settings)
        model.move(CGSize(width: 0, height: 240))
        XCTAssertFalse(model.release(CGSize(width: 0, height: 240), velocity: .zero))
        PortalClock.shared.advance(2)
        XCTAssertFalse(model.showsSettings)

        model.grab(CGPoint(x: 0, y: 300))
        XCTAssertEqual(model.drag, .pull)
        model.move(CGSize(width: 20, height: 60))
        XCTAssertLessThan(model.chrome, 0.05)
        XCTAssertFalse(model.release(CGSize(width: 20, height: 60), velocity: .zero))
        PortalClock.shared.advance(2)
        assertEqual(front(model)?.frame, phone.rest(0.8))

        model.grab(CGPoint(x: 0, y: 300))
        model.move(CGSize(width: 0, height: 140))
        XCTAssertTrue(model.release(CGSize(width: 0, height: 140), velocity: .zero))
    }

    func testAFileWithoutSettingsIsPulledInBothDirections() {
        let model = opened(settings: false)
        model.grab(CGPoint(x: 0, y: -300))
        XCTAssertEqual(model.drag, .pull)
        model.cancelDrag()
        PortalClock.shared.advance(2)
        XCTAssertNil(model.drag)
        assertEqual(front(model)?.frame, phone.rest(0.8))
    }

    func testAZoomedPictureKeepsTheFingerAndHidesTheControls() {
        let model = opened()
        model.zoomed(true)
        PortalClock.shared.advance(1)
        XCTAssertFalse(model.canDrag)
        XCTAssertEqual(model.chrome, 0, accuracy: 0.01)
        model.go(1)
        model.toggleSettings()
        PortalClock.shared.advance(1)
        XCTAssertEqual(model.current?.id, "b")
        XCTAssertFalse(model.showsSettings)
        model.zoomed(false)
        PortalClock.shared.advance(1)
        XCTAssertEqual(model.chrome, 1, accuracy: 0.01)
        XCTAssertTrue(model.canDrag)
    }

    func testATapPutsTheSettingsAwayBeforeItHidesTheControls() {
        let model = opened()
        model.toggleSettings()
        PortalClock.shared.advance(1)
        XCTAssertTrue(model.showsSettings)
        model.tap()
        PortalClock.shared.advance(1)
        XCTAssertFalse(model.showsSettings)
        XCTAssertEqual(model.chrome, 1, accuracy: 0.01)
        model.tap()
        PortalClock.shared.advance(1)
        XCTAssertEqual(model.chrome, 0, accuracy: 0.01)
    }

    // MARK: Changes while it is open

    func testANewResultComesInAheadWithoutMovingThePictureInFront() {
        let model = opened()
        let before = front(model)?.frame ?? .zero
        model.show(["new", "a", "b", "c"].map { ViewerItem(id: $0, kind: .image, aspect: 0.8, hasSettings: true) })
        XCTAssertEqual(model.current?.id, "b")
        assertEqual(front(model)?.frame, before)
        model.go(-1)
        PortalClock.shared.advance(2)
        XCTAssertEqual(model.current?.id, "a")
    }

    func testADeletedPictureMakesWayForTheNextAndTheLastForTheOneBefore() {
        let model = opened()
        func delete(_ id: String) {
            model.remove { model.show(model.items.filter { $0.id != id }) }
            PortalClock.shared.advance(2)
        }
        delete("b")
        XCTAssertEqual(model.current?.id, "c")
        XCTAssertEqual(front(model)?.opacity ?? 0, 1, accuracy: 0.01)
        delete("c")
        XCTAssertEqual(model.current?.id, "a")
        assertEqual(front(model)?.frame, phone.rest(0.8))
    }

    // MARK: Films

    func testAFilmPlaysInFrontAndGoesOnWhereItWasLeft() {
        final class Player: AVPlayer {
            nonisolated(unsafe) var plays = 0
            nonisolated(unsafe) var pauses = 0
            override func play() { plays += 1 }
            override func pause() { pauses += 1 }
        }
        let playback = ViewerPlayback(), first = Player(), second = Player()
        playback.show("a") { first }
        XCTAssertTrue(playback.isPlaying)
        XCTAssertEqual(first.plays, 1)
        playback.show("a") { XCTFail("It has a player already"); return nil }

        // Paused by you: coming back to the App does not start it.
        playback.toggle()
        playback.sceneChanged(.background)
        playback.sceneChanged(.active)
        XCTAssertFalse(playback.isPlaying)
        XCTAssertEqual(first.plays, 1)
        playback.toggle()
        playback.sceneChanged(.background)
        XCTAssertFalse(playback.isPlaying)
        playback.sceneChanged(.active)
        XCTAssertTrue(playback.isPlaying)

        let pauses = first.pauses
        playback.show("b") { second }
        XCTAssertEqual(first.pauses, pauses + 1)
        XCTAssertEqual(second.plays, 1)
        XCTAssertEqual(playback.id, "b")
        playback.stop()
        XCTAssertNil(playback.player)
        XCTAssertFalse(playback.isPlaying)

        playback.show("c", inBackground: true) { first }
        XCTAssertFalse(playback.isPlaying)
        playback.sceneChanged(.active)
        XCTAssertTrue(playback.isPlaying)
        playback.stop()
    }

    func testAFilmThatCannotBePlayedSaysSoAndCanBeAskedForAgain() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("broken-\(UUID().uuidString).mp4")
        try Data("not a film".utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let playback = ViewerPlayback()
        playback.show("a") { AVPlayer(url: url) }
        try await wait("It says so") { playback.failed == "a" }
        XCTAssertFalse(playback.isPlaying)
        playback.retry("a") { nil }
        XCTAssertEqual(playback.failed, "a", "There is nothing to play")
        playback.show("b") { AVPlayer() }
        XCTAssertNil(playback.failed, "The next one starts clean")
        playback.stop()
    }

    func testASoundWithoutALengthCannotBeScrubbed() {
        let sound = PortalSound()
        sound.scrub(to: 0.5)
        XCTAssertEqual(sound.seconds(at: .now), 0)
    }

    /// What the system was asked for, in order.
    private final class Asked: @unchecked Sendable {
        private let lock = NSLock()
        private var list: [String] = []
        func add(_ word: String) { lock.withLock { list.append(word) } }
        var words: [String] { lock.withLock { list } }
        var system: PlaybackSession.System { .init(start: { self.add("start") }, stop: { self.add("stop") }) }
    }

    /// Half a second of a tone.
    private func tone() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("tone-\(UUID().uuidString).caf")
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 44_100, channels: 1))
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 22_050))
        buffer.frameLength = 22_050
        for index in 0..<22_050 { buffer.floatChannelData?[0][index] = 0.01 * sin(Float(index) / 16) }
        try AVAudioFile(forWriting: url, settings: format.settings).write(from: buffer)
        return url
    }

    private func wait(_ note: String, for condition: () -> Bool) async throws {
        for _ in 0..<300 where !condition() { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(condition(), note)
    }

    /// Issue of build 79: with the silent switch on, films had no sound.
    func testAFilmWithSoundTurnsTheSessionOnAndGivesItBack() async throws {
        let url = try tone()
        defer { try? FileManager.default.removeItem(at: url) }
        let asked = Asked(), playback = ViewerPlayback(session: PlaybackSession(system: asked.system, grace: 0.05))
        let player = AVPlayer(url: url)
        playback.show("a") { player }
        try await wait("It plays") { player.rate > 0 }
        XCTAssertEqual(asked.words, ["start"], "Before the first sound")

        // Another film right after it: the session stays on.
        playback.show("b") { AVPlayer(url: url) }
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(asked.words, ["start"])
        playback.toggle()
        playback.toggle()
        XCTAssertEqual(asked.words, ["start"])

        playback.sceneChanged(.background)
        try await wait("Other apps go on") { asked.words == ["start", "stop"] }
        playback.sceneChanged(.active)
        try await wait("And it is back") { asked.words == ["start", "stop", "start"] }
        playback.stop()
        try await wait("The viewer is closed") { asked.words == ["start", "stop", "start", "stop"] }
    }

    func testAFilmWithoutSoundLeavesTheMusicOfOtherAppsAlone() async throws {
        let asked = Asked(), playback = ViewerPlayback(session: PlaybackSession(system: asked.system, grace: 0))
        let silent = AVMutableComposition()
        _ = silent.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)
        final class Player: AVPlayer {
            nonisolated(unsafe) var plays = 0
            override func play() { plays += 1 }
        }
        let player = Player(playerItem: AVPlayerItem(asset: silent))
        playback.show("a") { player }
        try await wait("It plays") { player.plays == 1 }
        playback.stop()
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(asked.words, [])
    }

    func testTheLastOneThatPlaysGivesTheSessionBack() async throws {
        let asked = Asked(), session = PlaybackSession(system: asked.system, grace: 0.02)
        session.hold()
        session.hold()
        session.release()
        try await Task.sleep(for: .milliseconds(80))
        XCTAssertEqual(asked.words, ["start"], "A sound that ends does not silence a film")
        session.release()
        session.release()
        try await wait("It is given back once") { asked.words == ["start", "stop"] }
        session.hold()
        XCTAssertEqual(asked.words, ["start", "stop", "start"])
    }

    func testTheDeviceSoundsWithTheSilentSwitchOnlyWhileSomethingPlays() async throws {
        let session = PlaybackSession(grace: 0)
        session.hold()
        XCTAssertEqual(AVAudioSession.sharedInstance().category, .playback)
        session.release()
        try await wait("Silent again") { AVAudioSession.sharedInstance().category == .ambient }
        XCTAssertTrue(AVAudioSession.sharedInstance().categoryOptions.contains(.mixWithOthers))
    }

    // MARK: Words and values

    func testFactsTellThePositivePromptAndTheValuesInReadingOrder() throws {
        let json = """
        {
          "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "portraits/analog_v2.safetensors"}},
          "2": {"class_type": "CLIPTextEncode", "inputs": {"text": "blurry, low quality", "clip": ["1", 1]}},
          "3": {"class_type": "CLIPTextEncode", "inputs": {"text": "  a quiet harbour at dawn ", "clip": ["1", 1]}},
          "4": {"class_type": "KSampler", "inputs": {"seed": 42, "steps": 28, "cfg": 5.5, "sampler_name": "euler", "scheduler": "karras",
                "denoise": 1, "model": ["1", 0], "positive": ["3", 0], "negative": ["2", 0]}},
          "5": {"class_type": "SaveImage", "inputs": {"filename_prefix": "x", "images": ["4", 0]}}
        }
        """
        let workflow = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "ws", defaultTitle: "Study")
        let work = GalleryWork(
            id: "w", jobId: nil, label: "Harbour", kind: .image, localFilename: "h.png", serverSubfolder: "", serverFilename: "h.png",
            width: 832, height: 1216, createdAt: Date(),
            provenance: WorkProvenance(
                workspaceId: "ws", workspaceName: "Studio", workspaceRemoved: false, workflowId: "wf", workflowTitle: "Study", origin: .workflow
            ),
            frozenWorkflow: workflow
        )
        let facts = WorkFacts(work: work, size: CGSize(width: 832, height: 1216))
        XCTAssertEqual(facts.prompt, "a quiet harbour at dawn")
        XCTAssertEqual(Array(facts.values.map(\.label).prefix(6)), ["Steps", "CFG", "Sampler", "Scheduler", "Seed", "Size"])
        XCTAssertEqual(facts.values.first { $0.label == "CFG" }?.value, "5.5")
        XCTAssertEqual(facts.values.first { $0.label == "Size" }?.value, "832 × 1216")
        XCTAssertLessThanOrEqual(facts.values.count, WorkFacts.limit)
        XCTAssertEqual(Set(facts.values.map(\.id)).count, facts.values.count)
    }

    // MARK: Tiles

    func testATileIsHomeOnlyWhileEnoughOfItCanBeSeen() {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
        let page = UIView(frame: CGRect(x: 0, y: 120, width: 393, height: 600)), mark = UIView(frame: CGRect(x: 12, y: 30, width: 170, height: 200))
        window.addSubview(page)
        page.addSubview(mark)
        let places = TilePlaces(radius: 13)
        places.markRoom(page)
        places.mark("photo", mark)
        XCTAssertEqual(places.home(of: "photo"), ViewerHome(frame: CGRect(x: 12, y: 150, width: 170, height: 200), radius: 13))
        XCTAssertNil(places.edge(for: "photo"), "In full view")
        page.bounds.origin.y = -420
        XCTAssertEqual(places.edge(for: "photo"), .bottom)
        page.bounds.origin.y = 130
        XCTAssertNotNil(places.home(of: "photo"))
        XCTAssertEqual(places.edge(for: "photo"), .top)
        page.bounds.origin.y = 200
        XCTAssertNil(places.home(of: "photo"))
        mark.removeFromSuperview()
        XCTAssertNil(places.frame(of: "photo"))
        XCTAssertNil(places.home(of: "other"))
        XCTAssertEqual(places.edge(for: "other"), .center)
    }

    /// Tiles report where they are in the window. The full screen has to count from the same corner.
    func testTheFullScreenCountsFromTheCornerOfTheWindow() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = AppStore(persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let model = ViewerModel(items: [ViewerItem(id: "a", kind: .image, aspect: 0.8)], first: "a")
        let media = ViewerMedia(poster: { _ in nil }, picture: { _ in nil }, player: { _ in nil })
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: Viewer(
            model: model, media: media, caption: { _ in ViewerCaption(title: "A", detail: "") }, home: { _ in nil }, onShow: { _ in }, onClosed: {}
        ) { _ in EmptyView() } more: { _ in EmptyView() } settings: { _ in EmptyView() }.environmentObject(store))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        XCTAssertEqual(model.layout.size, window.bounds.size)
        XCTAssertEqual(model.layout.safe.top, window.safeAreaInsets.top, accuracy: 0.5)
        func find(_ view: UIView) -> ViewerCanvasView? {
            (view as? ViewerCanvasView) ?? view.subviews.lazy.compactMap(find).first
        }
        let canvas = try XCTUnwrap(find(window))
        assertEqual(canvas.convert(canvas.bounds, to: nil), window.bounds)
    }

    /// Build 87: a film came in 1.5 times too large and shrank to its place.
    func testAFilmHasItsSizeFromItsFirstFrame() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).mp4")
        defer { try? FileManager.default.removeItem(at: url) }
        try await writeFilm(to: url, size: CGSize(width: 720, height: 720))
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        let rest = CGRect(x: 0, y: 200, width: 300, height: 300)
        let place = ViewerModel.Place(
            item: ViewerItem(id: "film", kind: .video, aspect: 1), frame: rest, rest: rest, radius: 0, opacity: 1, edge: 0, isCurrent: true
        )
        func moves(_ layer: CALayer) -> Bool {
            layer.sublayers?.contains { $0.animationKeys()?.isEmpty == false || moves($0) } ?? false
        }
        // The second time the film is known already and shows sooner.
        for _ in 0..<2 {
            let page = ViewerPageView(frame: window.bounds)
            window.addSubview(page)
            let player = AVPlayer(url: url)
            page.show(place, player: player)
            player.play()
            let film = try XCTUnwrap(page.picture.subviews.first { $0.layer is AVPlayerLayer })
            let end = Date().addingTimeInterval(10)
            while film.isHidden, Date() < end { try await Task.sleep(for: .milliseconds(4)) }
            XCTAssertFalse(film.isHidden, "The film never showed")
            for _ in 0..<40 {
                XCTAssertFalse(moves(film.layer), "The film still moves to its size")
                try await Task.sleep(for: .milliseconds(8))
            }
            page.show(place, player: nil)
            page.removeFromSuperview()
        }
    }

    private func writeFilm(to url: URL, size: CGSize) async throws {
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: size.width, AVVideoHeightKey: size.height
        ])
        let frames = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
        writer.add(input)
        XCTAssertTrue(writer.startWriting())
        writer.startSession(atSourceTime: .zero)
        var buffer: CVPixelBuffer?
        CVPixelBufferCreate(nil, Int(size.width), Int(size.height), kCVPixelFormatType_32BGRA, nil, &buffer)
        let picture = try XCTUnwrap(buffer)
        for frame in 0..<30 {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(5)) }
            XCTAssertTrue(frames.append(picture, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: 30)))
        }
        input.markAsFinished()
        await writer.finishWriting()
        XCTAssertEqual(writer.status, .completed)
    }
}
