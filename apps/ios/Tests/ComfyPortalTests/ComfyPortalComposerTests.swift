import SwiftUI
import UIKit
import XCTest
@testable import ComfyPortal

/// The composer: one line between two equal buttons, or the whole width above them.
@MainActor
final class ComfyPortalComposerTests: XCTestCase {
    private let width: CGFloat = 302
    private typealias Need = AgentComposerModel.Need

    private func form(_ need: Need) -> AgentComposerForm { AgentComposerModel.resting(need, width: width) }

    /// Every part on its way from one shape to another, as the springs move them together.
    private func between(_ a: Need, _ b: Need, _ t: CGFloat) -> AgentComposerForm {
        let from = form(a)
        var form = form(b)
        form.stack = PortalCurve.lerp(from.stack, form.stack, t)
        form.more = PortalCurve.lerp(from.more, form.more, t)
        form.files = PortalCurve.lerp(from.files, form.files, t)
        form.second = PortalCurve.lerp(from.second, form.second, t)
        return form
    }

    // MARK: At rest

    func testOneLineSharesItsCentreWithBothButtons() {
        for text: CGFloat in [21, 24] {
            let form = form(Need(text: text))
            XCTAssertEqual(form.height, PortalChrome.dockCompact, "A line of any script keeps the height of the dock")
            XCTAssertEqual(form.words.midY, form.height / 2, accuracy: 0.001)
            XCTAssertEqual(form.words.height, text, accuracy: 0.001)
            XCTAssertEqual(form.buttonY, form.height / 2, accuracy: 0.001)
            XCTAssertEqual(form.attachX, width - form.sendX, "Both ends weigh the same")
            XCTAssertEqual(form.attachX, form.height / 2, "A circle and the end of the glass share a centre")
            XCTAssertEqual(form.words.midX, width / 2, accuracy: 0.001)
        }
    }

    func testVeryLargeTextStaysCentred() {
        let form = form(Need(line: 58, text: 58))
        XCTAssertEqual(form.height, 58 + 2 * AgentComposerForm.inset)
        XCTAssertEqual(form.words.midY, form.buttonY, accuracy: 0.001)
    }

    func testLongDraftsHaveTheWholeWidthAboveTheButtons() {
        let one = form(Need(isStacked: true)), five = form(Need(text: 105, isStacked: true))
        XCTAssertEqual(five.height - one.height, 84, accuracy: 0.001)
        for form in [one, five] {
            XCTAssertEqual(form.words.width, width - 2 * AgentComposerForm.side)
            XCTAssertEqual(form.words.minY, AgentComposerForm.head)
            XCTAssertEqual(
                form.buttonY - AgentComposerForm.button / 2 - form.words.maxY, AgentComposerForm.foot, accuracy: 0.001
            )
            XCTAssertEqual(form.height - form.buttonY, form.attachX, accuracy: 0.001, "The buttons sit in the corners")
        }
    }

    func testOnAPhoneOnItsSideTheLastLineStaysWithTheButtons() {
        let form = form(Need(text: 42))
        XCTAssertEqual(form.words.maxY - 10.5, form.buttonY, accuracy: 0.001)
        XCTAssertEqual(form.words.height, 42, accuracy: 0.001)
    }

    func testStoppingMovesAsideForSending() {
        let form = form(Need(hasSecond: true))
        XCTAssertEqual(form.sendX - form.secondX, AgentComposerForm.button + AgentComposerForm.gap)
        XCTAssertLessThan(form.words.maxX, form.secondX - AgentComposerForm.button / 2)
        XCTAssertEqual(form.buttonY, form.height / 2, accuracy: 0.001)
    }

    // MARK: On the way

    func testTheGlassGrowsWithoutAJumpAndNeverCutsTheFirstLine() {
        let shapes = [
            Need(), Need(isStacked: true), Need(text: 105, isStacked: true), Need(isStacked: true, hasFiles: true),
            Need(text: 63, isStacked: true, hasFiles: true, hasSecond: true), Need(hasSecond: true)
        ]
        for a in shapes {
            for b in shapes where a != b {
                let grows = form(b).height >= form(a).height
                var last = form(a).height
                for step in 1...50 {
                    let form = between(a, b, CGFloat(step) / 50)
                    XCTAssertTrue(grows ? form.height >= last - 0.001 : form.height <= last + 0.001)
                    XCTAssertLessThan(abs(form.height - last), 8)
                    XCTAssertGreaterThanOrEqual(form.words.height, 20.999)
                    XCTAssertGreaterThanOrEqual(form.words.minY, 15.9)
                    XCTAssertLessThanOrEqual(form.words.maxY, form.height)
                    last = form.height
                }
            }
        }
    }

    func testFilesPushNothingAroundAndLinesRiseWithTheGlass() {
        let draft = Need(isStacked: true), withFiles = Need(isStacked: true, hasFiles: true)
        let longer = Need(text: 42, isStacked: true)
        for t: CGFloat in [0, 0.3, 0.7, 1] {
            let files = between(draft, withFiles, t), lines = between(draft, longer, t)
            XCTAssertEqual(files.height - files.words.minY, form(draft).height - form(draft).words.minY, accuracy: 0.001)
            XCTAssertEqual(files.height - files.filesY, form(withFiles).height, accuracy: 0.001)
            XCTAssertEqual(lines.words.minY, AgentComposerForm.head, accuracy: 0.001)
        }
    }

    func testOutOfSightItChangesAtOnce() {
        let model = AgentComposerModel(), long = Need(text: 63, isStacked: true)
        model.take(long, animated: false)
        XCTAssertEqual(model.form(width: width), form(long))
        model.take(Need(), animated: true)
        XCTAssertEqual(model.resting(width: width), form(Need()))
        XCTAssertGreaterThan(model.form(width: width).height, PortalChrome.dockCompact, "In sight it takes its time")
        PortalClock.shared.advance(2)
        XCTAssertEqual(model.form(width: width).height, PortalChrome.dockCompact, accuracy: 0.05)
    }

    // MARK: The real thing

    private struct Stand: View {
        @EnvironmentObject var store: AppStore
        let model: AgentComposerModel

        var body: some View {
            Group {
                if let conversation = store.conversations.first {
                    AgentComposer(
                        agentLive: store.agentLive, model: model, conversation: conversation, width: 302, isLive: true,
                        isFocused: .constant(false), onAttach: { _ in }
                    )
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .ignoresSafeArea()
        }
    }

    private func field(in view: UIView) -> UITextView? {
        (view as? UITextView) ?? view.subviews.lazy.compactMap { self.field(in: $0) }.first
    }

    func testTheFieldLiesOnTheCentreLineAndMovesAboveTheButtonsForALongDraft() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = AppStore(
            persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(), autoRecoverJobs: false
        )
        store.conversations = [AgentConversation(
            id: "chat", workspaceId: "ws-1", title: "", trackedWorkflowId: nil, messages: [], draftText: "",
            pendingAttachments: [], checkpoint: nil, updatedAt: Date(), outbox: nil
        )]
        let model = AgentComposerModel()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: Stand(model: model).environmentObject(store))
        window.isHidden = false
        defer { window.isHidden = true }

        func place(_ draft: String) throws -> CGRect {
            store.updateConversationDraft("chat", text: draft)
            RunLoop.main.run(until: Date().addingTimeInterval(0.9))
            let field = try XCTUnwrap(field(in: window))
            XCTAssertEqual(field.text, draft)
            return field.convert(field.bounds, to: window)
        }
        for draft in ["", "Make it warmer", "把天空调暖一点"] {
            let place = try place(draft)
            XCTAssertEqual(model.form(width: width).height, PortalChrome.dockCompact, accuracy: 0.05)
            XCTAssertEqual(place.midY, PortalChrome.dockCompact / 2, accuracy: 0.6, draft)
            XCTAssertEqual(place.minX, AgentComposerForm.beside, accuracy: 0.1)
        }
        let long = try place("Make the sky warmer, keep the lighthouse sharp and add a few birds on the left side")
        let form = model.form(width: width)
        XCTAssertEqual(long.minX, AgentComposerForm.side, accuracy: 0.1)
        XCTAssertEqual(long.minY, AgentComposerForm.head, accuracy: 0.6)
        XCTAssertEqual(long.width, width - 2 * AgentComposerForm.side, accuracy: 0.1)
        XCTAssertGreaterThan(long.height, 40, "It takes more than one line")
        XCTAssertLessThanOrEqual(long.maxY, form.buttonY - AgentComposerForm.button / 2)
        XCTAssertEqual(try place("").midY, PortalChrome.dockCompact / 2, accuracy: 0.6, "Sending folds it back")

        // A file lies above the words. Words and buttons keep their distance from the foot of the glass.
        store.conversations[0].pendingAttachments = [AgentAttachment(id: "file", name: "notes.txt", isImage: false)]
        let noted = try place("Read this")
        XCTAssertEqual(noted.minY, AgentComposerForm.filesRow + AgentComposerForm.gap, accuracy: 0.6)
        XCTAssertEqual(noted.minX, AgentComposerForm.side, accuracy: 0.1)
        XCTAssertEqual(
            model.form(width: width).height - noted.maxY,
            AgentComposerForm.foot + AgentComposerForm.button + AgentComposerForm.inset, accuracy: 0.6
        )
    }

    // MARK: Words

    func testOnlyShortDraftsLieBesideTheButtons() {
        let font = UIFont.systemFont(ofSize: 17)
        XCTAssertTrue(AgentComposerForm.fits("", in: 186, font: font))
        XCTAssertTrue(AgentComposerForm.fits("Make it warmer", in: 186, font: font))
        XCTAssertTrue(AgentComposerForm.fits("把天空调暖一点", in: 186, font: font))
        XCTAssertFalse(AgentComposerForm.fits("Make the sky warmer and keep it", in: 186, font: font))
        XCTAssertFalse(AgentComposerForm.fits("One\nTwo", in: 186, font: font))
        XCTAssertFalse(AgentComposerForm.fits(String(repeating: "i", count: 4000), in: 186, font: font))
    }
}
