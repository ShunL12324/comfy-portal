import SwiftUI
import UIKit
import XCTest
@testable import ComfyPortal

/// The multi-line field's binding always ends up equal to what is on screen.
@MainActor
final class ComfyPortalTextViewSyncTests: XCTestCase {
    private final class Box {
        var text: String
        var focused = false
        init(_ text: String) { self.text = text }
    }

    private func make(_ box: Box) -> (PortalTextView.Coordinator, UITextView) {
        let field = PortalTextView(
            text: Binding(get: { box.text }, set: { box.text = $0 }),
            placeholder: "Message Agent…",
            isFocused: Binding(get: { box.focused }, set: { box.focused = $0 })
        )
        let coordinator = field.makeCoordinator()
        let view = UITextView()
        view.delegate = coordinator
        view.text = box.text
        coordinator.attachPlaceholder(to: view)
        return (coordinator, view)
    }

    private final class EditingSecret: UITextField {
        override var isFirstResponder: Bool { true }
    }

    func testToggleSecureEntryPreservesTheDraftCaretAndNextEdit() throws {
        let box = Box("abcd")
        let input = PortalSecretInput(
            text: Binding(get: { box.text }, set: { box.text = $0 }),
            focused: Binding(get: { box.focused }, set: { box.focused = $0 }),
            revealed: true, placeholder: "Enter", label: "Value", identifier: "test"
        )
        let coordinator = input.makeCoordinator()
        let field = EditingSecret()
        field.text = box.text
        coordinator.textFieldDidBeginEditing(field)
        let point = try XCTUnwrap(field.position(from: field.beginningOfDocument, offset: 2))
        field.selectedTextRange = field.textRange(from: point, to: point)
        coordinator.setSecure(true, in: field)
        XCTAssertTrue(field.isSecureTextEntry)
        XCTAssertEqual(field.text, "abcd")
        XCTAssertEqual(box.text, "abcd")
        XCTAssertTrue(box.focused)
        field.insertText("X")
        coordinator.edited(field)
        coordinator.setSecure(false, in: field)
        XCTAssertFalse(field.isSecureTextEntry)
        XCTAssertEqual(field.text, "abXcd")
        XCTAssertEqual(box.text, "abXcd")
        field.text = ""
        coordinator.textFieldDidEndEditing(field)
        XCTAssertEqual(box.text, "")
        XCTAssertFalse(box.focused)
    }

    func testSecretReturnCommitsFinalFieldContentsBeforeSubmitting() {
        let box = Box("previous")
        var applied: [String] = []
        let input = PortalSecretInput(
            text: Binding(get: { box.text }, set: { box.text = $0 }),
            focused: Binding(get: { box.focused }, set: { box.focused = $0 }),
            revealed: false, placeholder: "", label: "Value", identifier: "test",
            onSubmit: { applied.append(box.text) }
        )
        let coordinator = input.makeCoordinator()
        let field = UITextField()
        field.text = "replaced"
        XCTAssertTrue(coordinator.textFieldShouldReturn(field))
        coordinator.textFieldDidEndEditing(field)
        XCTAssertEqual(applied, ["replaced"])
        XCTAssertEqual(box.text, "replaced")
    }

    private func flushMainQueue() async {
        await withCheckedContinuation { continuation in
            DispatchQueue.main.async { continuation.resume() }
        }
    }

    private final class FocusSecret: UITextField {
        var focusCalls = 0
        override func becomeFirstResponder() -> Bool { focusCalls += 1; return true }
    }

    func testSecretCannotReclaimFocusWhileUIKitTakesASnapshot() async throws {
        let box = Box("draft")
        let input = PortalSecretInput(
            text: Binding(get: { box.text }, set: { box.text = $0 }),
            focused: Binding(get: { box.focused }, set: { box.focused = $0 }),
            revealed: false, placeholder: "", label: "Value", identifier: "test"
        )
        let coordinator = input.makeCoordinator()
        let field = FocusSecret()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.addSubview(field)
        defer { field.removeFromSuperview() }
        // UIKit temporarily reports no first responder without ending editing.
        coordinator.textFieldDidBeginEditing(field)
        XCTAssertTrue(box.focused)
        XCTAssertFalse(field.isFirstResponder)
        coordinator.followFocusRequest(in: field)
        await flushMainQueue()
        XCTAssertEqual(field.focusCalls, 0)
        coordinator.textFieldDidEndEditing(field)
        box.focused = true
        coordinator.followFocusRequest(in: field)
        XCTAssertEqual(field.focusCalls, 0)
        coordinator.textFieldDidEndEditing(field)
        await flushMainQueue()
        XCTAssertEqual(field.focusCalls, 0)
    }

    private final class FocusTextView: UITextView {
        var active = false
        var focusCalls = 0
        override var isFirstResponder: Bool { active }
        override func becomeFirstResponder() -> Bool { focusCalls += 1; active = true; return true }
        override func resignFirstResponder() -> Bool { active = false; return true }
    }

    func testObsoleteFocusRequestsCannotReopenOrDropTheKeyboard() async throws {
        let box = Box("edit")
        let (coordinator, _) = make(box)
        let view = FocusTextView()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.addSubview(view)
        defer { view.removeFromSuperview() }

        box.focused = true
        coordinator.reconcileFocus(of: view)
        coordinator.textViewDidEndEditing(view)
        await flushMainQueue()
        XCTAssertEqual(view.focusCalls, 0)
        XCTAssertFalse(box.focused)

        box.focused = true
        coordinator.reconcileFocus(of: view)
        coordinator.reconcileFocus(of: view)
        await flushMainQueue()
        XCTAssertEqual(view.focusCalls, 1)

        box.focused = false
        coordinator.reconcileFocus(of: view)
        coordinator.textViewDidBeginEditing(view)
        await flushMainQueue()
        XCTAssertTrue(view.isFirstResponder)
        XCTAssertTrue(box.focused)
        box.focused = false
        coordinator.reconcileFocus(of: view)
        await flushMainQueue()
        XCTAssertFalse(view.isFirstResponder)
    }

    func testHiddenComposerRejectsPendingFocusAndResignsWithoutChangingItsDraft() async throws {
        let box = Box("unsent")
        let (coordinator, _) = make(box)
        let view = FocusTextView()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.addSubview(view)
        defer { view.removeFromSuperview() }

        box.focused = true
        coordinator.reconcileFocus(of: view)
        view.isUserInteractionEnabled = false
        await flushMainQueue()
        XCTAssertEqual(view.focusCalls, 0)

        view.active = true
        coordinator.reconcileFocus(of: view)
        await flushMainQueue()
        XCTAssertFalse(view.isFirstResponder)
        XCTAssertEqual(box.text, "unsent")
    }

    private final class CountingTextView: UITextView {
        var measurementCount = 0
        override func sizeThatFits(_ size: CGSize) -> CGSize {
            measurementCount += 1
            return CGSize(width: size.width, height: CGFloat(text.count * 10))
        }
    }

    func testMeasurementsReuseWidthsUntilTextOrFontChanges() {
        let box = Box("short")
        let (coordinator, _) = make(box)
        let view = CountingTextView()
        view.text = box.text
        view.font = UIFont.systemFont(ofSize: 16)
        let first = coordinator.measuredSize(of: view, width: 280)
        _ = coordinator.measuredSize(of: view, width: 0)
        _ = coordinator.measuredSize(of: view, width: 220)
        XCTAssertEqual(coordinator.measuredSize(of: view, width: 280), first)
        XCTAssertEqual(view.measurementCount, 2)
        view.text = "长文本的测量需要在更改后更新"
        coordinator.textViewDidChange(view)
        XCTAssertGreaterThan(coordinator.measuredSize(of: view, width: 280).height, first.height)
        XCTAssertEqual(view.measurementCount, 3)
        view.font = UIFont.systemFont(ofSize: 26)
        _ = coordinator.measuredSize(of: view, width: 280)
        XCTAssertEqual(view.measurementCount, 4)
        view.text = ""
        coordinator.textViewDidEndEditing(view)
        XCTAssertLessThan(coordinator.measuredSize(of: view, width: 280).height, first.height)
        XCTAssertEqual(box.text, "")
    }

    func testPromptLineSpacingDoesNotReplaceTheSelectionOrReintroduceClearedText() {
        let box = Box("First line\n山间晨雾")
        let (coordinator, view) = make(box)
        coordinator.parent.lineSpacing = 3
        let range = NSRange(location: 3, length: 2)
        view.selectedRange = range
        coordinator.applyParagraphSpacing(to: view)
        XCTAssertEqual(view.selectedRange, range)
        XCTAssertEqual(view.text, box.text)
        let paragraph = view.textStorage.attribute(.paragraphStyle, at: 1, effectiveRange: nil) as? NSParagraphStyle
        XCTAssertEqual(paragraph?.lineSpacing, 3)
        view.text = ""
        coordinator.textViewDidChange(view)
        coordinator.textViewDidEndEditing(view)
        XCTAssertEqual(box.text, "")
        XCTAssertEqual((view.typingAttributes[.paragraphStyle] as? NSParagraphStyle)?.lineSpacing, 3)
    }

    func testEveryEditIsPushed() {
        let box = Box("Check the server")
        let (coordinator, view) = make(box)
        view.text = "Check the"
        coordinator.textViewDidChange(view)
        XCTAssertEqual(box.text, "Check the")
        // A keyboard's "hold to clear" removes everything in one edit.
        view.text = ""
        coordinator.textViewDidChange(view)
        XCTAssertEqual(box.text, "")
    }

    func testEndingEditingKeepsWhatIsOnScreenNotTheOldDraft() {
        // The input method cleared the text without the field hearing about it.
        let box = Box("Check the server and list the checkpoints")
        let (coordinator, view) = make(box)
        coordinator.textViewDidBeginEditing(view)
        XCTAssertTrue(box.focused)
        view.text = ""
        coordinator.textViewDidEndEditing(view)
        XCTAssertEqual(box.text, "", "dismissing the keyboard must not bring the cleared draft back")
        XCTAssertFalse(box.focused)
    }

    func testComposedTextCountsAsText() {
        let box = Box("")
        let (coordinator, view) = make(box)
        view.text = "你好 shi"
        coordinator.textViewDidChange(view)
        XCTAssertEqual(box.text, "你好 shi")
        coordinator.textViewDidEndEditing(view)
        XCTAssertEqual(box.text, "你好 shi")
    }

    func testPlaceholderFollowsTheText() {
        let box = Box("")
        let (coordinator, view) = make(box)
        XCTAssertFalse(coordinator.placeholder.isHidden)
        view.text = "a"
        coordinator.textViewDidChange(view)
        XCTAssertTrue(coordinator.placeholder.isHidden)
        view.text = ""
        coordinator.textViewDidChange(view)
        XCTAssertFalse(coordinator.placeholder.isHidden)
    }

    func testStoreDraftFollowsTheFieldThroughClearAndDismiss() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-369-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let conn = ServerConnection(id: "c-369", name: "Studio", host: "127.0.0.1:18369", useSSL: false, online: false, hasToken: false, revision: 1)
        let ws = Workspace(id: "ws-369", name: "Studio", connectionId: conn.id, section: .agent, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = ws.id
        let chat = store.ensureActiveConversation(for: ws.id)
        store.updateConversationDraft(chat.id, text: "old draft")

        let field = PortalTextView(text: Binding(
            get: { store.conversations.first { $0.id == chat.id }?.draftText ?? "" },
            set: { store.updateConversationDraft(chat.id, text: $0) }
        ))
        let coordinator = field.makeCoordinator()
        let view = UITextView()
        view.text = "old draft"
        view.text = ""
        coordinator.textViewDidEndEditing(view)
        XCTAssertEqual(store.conversations.first { $0.id == chat.id }?.draftText, "")
    }
}
