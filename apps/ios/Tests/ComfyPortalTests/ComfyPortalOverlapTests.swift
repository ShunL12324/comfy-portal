import SwiftUI
import UIKit
import XCTest
@testable import ComfyPortal

/// Nothing a page scrolls may be read behind the controls that float over it. Real sheets are shown, scrolled and
/// looked at.
@MainActor
final class ComfyPortalOverlapTests: XCTestCase {
    private var directory: URL!
    private var store: AppStore!
    private var window: UIWindow!

    override func setUp() async throws {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent("overlap-\(UUID().uuidString)", isDirectory: true)
        store = AppStore(persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        window = UIWindow(windowScene: scene)
        window.overrideUserInterfaceStyle = .light
    }

    override func tearDown() async throws {
        window.rootViewController?.dismiss(animated: false)
        window.isHidden = true
        window = nil
        store = nil
        try? FileManager.default.removeItem(at: directory)
    }

    private func wait(_ seconds: TimeInterval) {
        RunLoop.main.run(until: Date().addingTimeInterval(seconds))
    }

    private func find<Found: UIView>(_ type: Found.Type, in view: UIView) -> Found? {
        (view as? Found) ?? view.subviews.lazy.compactMap { self.find(type, in: $0) }.first
    }

    /// Red rows, so that every trace of them can be told from the sheet.
    private struct Rows: View {
        var rows = 40
        var body: some View {
            ForEach(0..<rows, id: \.self) { _ in Color(red: 1, green: 0, blue: 0).frame(height: 40).padding(.bottom, 1) }
        }
    }

    private func present(_ sheet: some View) throws -> UIScrollView {
        let sheet = sheet.environmentObject(store)
        window.rootViewController = UIHostingController(rootView: Color.clear.sheet(isPresented: .constant(true)) { sheet })
        window.makeKeyAndVisible()
        let end = Date().addingTimeInterval(6)
        var list: UIScrollView?
        while list == nil || Date() < end.addingTimeInterval(-4.4), Date() < end {
            wait(0.1)
            list = window.rootViewController?.presentedViewController.flatMap { find(UIScrollView.self, in: $0.view) }
        }
        return try XCTUnwrap(list)
    }

    /// How much red is left in a strip across the sheet, 0 for none.
    private func red(_ strip: CGRect) throws -> CGFloat { try most(in: strip) { red, green, _ in Int(red) - Int(green) } }

    /// The darkest point of an area, 0 for white.
    private func ink(_ area: CGRect) throws -> CGFloat { try most(in: area) { 255 - max(Int($0), Int($1), Int($2)) } }

    private func most(in strip: CGRect, _ measure: (UInt8, UInt8, UInt8) -> Int) throws -> CGFloat {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let picture = UIGraphicsImageRenderer(bounds: strip, format: format).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let image = try XCTUnwrap(picture.cgImage), width = image.width, height = image.height
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let context = try XCTUnwrap(CGContext(
            data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ))
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        var most = 0
        for at in stride(from: 0, to: pixels.count, by: 4) { most = max(most, measure(pixels[at], pixels[at + 1], pixels[at + 2])) }
        return CGFloat(most) / 255
    }

    private func frame(of list: UIScrollView) -> CGRect { list.convert(list.bounds, to: window) }

    // MARK: - Sheets

    private func page(rows: Int = 40, hasHead: Bool) -> some View {
        NavigationStack {
            ScrollView { VStack(spacing: 0) { Rows(rows: rows) } }
                .modifier(PortalOptionalSearch(isEnabled: hasHead, text: .constant(""), prompt: "Search"))
                .portalPage("Title") { Text("Foot").frame(height: 50) }
                .toolbar { PortalSheetClose {} }
        }
    }

    func testRowsEndBelowTheTitleAndTheSearch() throws {
        for hasHead in [false, true] {
            let list = try present(page(hasHead: hasHead).portalSheet(.large))
            let rest = frame(of: list).minY + list.adjustedContentInset.top
            XCTAssertGreaterThan(try red(CGRect(x: 0, y: rest + 2, width: window.bounds.width, height: 20)), 0.9, "At rest the rows are whole")
            list.setContentOffset(CGPoint(x: 0, y: 400), animated: false)
            wait(0.3)
            XCTAssertGreaterThan(try red(CGRect(x: 0, y: rest + 2, width: window.bounds.width, height: 20)), 0.9)
            // Up to the button that closes: glass picks up a little of what is near it.
            let clear = CGRect(x: 0, y: frame(of: list).minY + 30, width: window.bounds.width - 80, height: rest - 13 - frame(of: list).minY - 30)
            XCTAssertLessThan(try red(clear), 0.03, "Nothing shows behind the title, search: \(hasHead)")
            let end = frame(of: list).maxY - list.adjustedContentInset.bottom
            XCTAssertGreaterThan(try red(CGRect(x: 0, y: end - 4, width: window.bounds.width, height: 3)), 0.9, "The line above the buttons is whole")
            XCTAssertLessThan(try red(CGRect(x: 0, y: end + 14, width: window.bounds.width, height: 48)), 0.03, "Nothing shows beside them")
            window.rootViewController?.dismiss(animated: false)
            wait(0.3)
        }
    }

    func testAPageThatFitsDoesNotScroll() throws {
        for (rows, hasHead) in [(5, false), (7, true)] {
            let list = try present(page(rows: rows, hasHead: hasHead).portalSheet())
            let inset = list.adjustedContentInset
            let spare = list.bounds.height - inset.top - inset.bottom - list.contentSize.height
            XCTAssertGreaterThanOrEqual(spare, -0.01, "All of it is in view")
            XCTAssertLessThanOrEqual(spare, 6, "And no more")
            window.rootViewController?.dismiss(animated: false)
            wait(0.3)
        }
    }

    /// A new sheet lays its page out in a narrow strip first, where a name breaks into many lines. The sheet kept that
    /// height, and with the keyboard it filled the screen.
    func testASheetIsAsHighAsItsPageNotAsItsFirstDraft() throws {
        for text in ["24", "video-gen/output"] {
            let list = try present(NodeEntrySheet(entry: NodeEntry(title: "Name", text: text) { _ in }))
            wait(1)
            window.endEditing(true)
            wait(0.8)
            let inset = list.adjustedContentInset
            let spare = list.bounds.height - inset.top - inset.bottom - list.contentSize.height
            XCTAssertGreaterThanOrEqual(spare, -0.01, text)
            XCTAssertLessThanOrEqual(spare, 6, text)
            window.rootViewController?.dismiss(animated: false)
            wait(0.3)
        }
    }

    // MARK: - Pages

    func testAPageIsGoneBeforeItReachesTheControls() throws {
        let insets = PortalPageInsets(top: 118, bottom: 90, bottomFade: 18...53)
        window.rootViewController = UIHostingController(rootView: ScrollView { Rows() }.portalPageChrome(insets) { _ in })
        window.makeKeyAndVisible()
        wait(0.5)
        let list = try XCTUnwrap(find(UIScrollView.self, in: window))
        let size = window.bounds.size, rest = window.safeAreaInsets.top + insets.top, end = size.height - window.safeAreaInsets.bottom
        func strip(_ from: CGFloat, _ to: CGFloat) throws -> CGFloat { try red(CGRect(x: 0, y: from, width: size.width, height: to - from)) }
        XCTAssertGreaterThan(try strip(rest + 1, rest + 12), 0.9, "At rest the first row is whole")
        list.setContentOffset(CGPoint(x: 0, y: 500), animated: false)
        wait(0.3)
        XCTAssertLessThan(try strip(0, rest - insets.topFade - 1), 0.02, "Nothing behind the title and the search")
        XCTAssertGreaterThan(try strip(rest + 1, end - 60), 0.9)
        XCTAssertGreaterThan(try strip(end - 100, end - 55), 0.9, "Whole down to the dock")
        XCTAssertLessThan(try strip(end - 17, size.height), 0.02, "Nothing below its middle")
    }

    func testControlsKeepOffAPlainStatusBar() {
        let small = PortalTopLayout(width: 343, safeTop: 20, isCompact: false, hasSearch: true)
        XCTAssertGreaterThanOrEqual(small.controls, 24)
        XCTAssertEqual(PortalTopLayout(width: 370, safeTop: 62, isCompact: false, hasSearch: true).controls, 58)
        XCTAssertEqual(PortalTopLayout(width: 734, safeTop: 0, isCompact: true, hasSearch: true).controls, 8)
    }

    // MARK: - Typing

    private struct Writing: View {
        @State private var text = Array(repeating: "A quiet harbour before sunrise, mist on the water.", count: 8).joined(separator: " ")
        @State private var isEditing = false

        var body: some View {
            ScrollView {
                VStack(spacing: 0) {
                    Color.clear.frame(height: 420)
                    PromptField(text: $text, isEditing: $isEditing, label: "Prompt", identifier: "prompt")
                    Color.clear.frame(height: 1200)
                }
            }
        }
    }

    /// The page follows the line that is written, and never runs away from it.
    func testTheLineThatIsWrittenStaysInView() throws {
        window.rootViewController = UIHostingController(rootView: Writing())
        window.makeKeyAndVisible()
        wait(0.6)
        let field = try XCTUnwrap(find(UITextView.self, in: window))
        XCTAssertTrue(field.accessibilityActivate())
        wait(1.4)
        for word in [" warm", " light", "\nsnow"] {
            field.insertText(word)
            wait(0.6)
            let caret = field.convert(field.caretRect(for: try XCTUnwrap(field.selectedTextRange?.end)), to: window)
            XCTAssertGreaterThanOrEqual(caret.minY, window.safeAreaInsets.top, "Below the status bar after \(word)")
            XCTAssertLessThanOrEqual(caret.maxY, PortalKeyboard.shared.top(in: window) ?? window.bounds.maxY, "Above the keyboard after \(word)")
        }
        XCTAssertTrue(field.resignFirstResponder())
    }

    /// A page of red rows with a prompt at its start, under the insets that Run has while someone types.
    private struct Typed: View {
        @State private var text = "A quiet harbour."
        @State private var isEditing = false

        var body: some View {
            ScrollView {
                VStack(spacing: 0) {
                    PromptField(text: $text, isEditing: $isEditing, label: "Prompt", identifier: "prompt")
                    Rows()
                }
            }
            .portalPageChrome(
                PortalPageInsets(top: 60, bottom: PortalChrome.keyboardRoom, bottomFade: PortalChrome.keyboardFade)
            ) { _ in }
        }
    }

    /// Words behind the row with Done could not be told from the words on it.
    func testAPageIsGoneBeforeItReachesTheRowAboveTheKeyboard() throws {
        window.rootViewController = UIHostingController(rootView: Typed())
        window.makeKeyAndVisible()
        wait(0.6)
        let field = try XCTUnwrap(find(UITextView.self, in: window))
        XCTAssertTrue(field.accessibilityActivate())
        wait(1.4)
        let keyboard = try XCTUnwrap(PortalKeyboard.shared.top(in: window), "The keyboard is there")
        func strip(_ above: CGFloat, _ height: CGFloat) throws -> CGFloat {
            try red(CGRect(x: 0, y: keyboard - above, width: window.bounds.width, height: height))
        }
        let row = PortalChrome.dockKeyboardGap + PortalChrome.control
        XCTAssertLessThan(try strip(row - 1, row - 1), 0.03, "Nothing shows behind the row")
        XCTAssertGreaterThan(try strip(PortalChrome.keyboardRoom + 2, 2), 0.9, "The line that is written is whole")
        XCTAssertTrue(field.resignFirstResponder())
    }

    /// The keyboard waits for the sheet, so the sheet keeps its height, and the old value is marked: what is typed
    /// takes its place. It came too early once, and "9" typed over 1280 became 19280.
    func testATypedValueTakesThePlaceOfTheOldOne() throws {
        var kept: String?
        let entry = NodeEntry(title: "Width", text: "1280", keyboard: .numberPad) { kept = $0 }
        _ = try present(NodeEntrySheet(entry: entry))
        wait(1.2)
        let sheet = try XCTUnwrap(window.rootViewController?.presentedViewController?.view)
        let field = try XCTUnwrap(find(UITextView.self, in: sheet))
        XCTAssertTrue(field.isFirstResponder)
        XCTAssertEqual(field.selectedRange, NSRange(location: 0, length: 4))
        field.insertText("9")
        wait(0.3)
        XCTAssertEqual(field.text, "9")
        XCTAssertNil(kept, "Nothing is kept before Done")
        XCTAssertTrue(field.resignFirstResponder())
    }

    @MainActor private final class Switch: ObservableObject { @Published var isOff = false }

    private struct Switched: View {
        @ObservedObject var model: Switch
        @State private var text = "{ }"
        @State private var isFocused = true

        var body: some View {
            PortalTextView(text: $text, fillsEditor: true, isFocused: $isFocused)
                .disabled(model.isOff)
                .onChange(of: model.isOff) { _, isOff in if isOff { isFocused = false } }
        }
    }

    /// Paste JSON switches its field off while it reads. The keyboard came back with it and covered what was wrong.
    func testAFieldThatWasSwitchedOffDoesNotBringTheKeyboardBack() throws {
        let model = Switch()
        window.rootViewController = UIHostingController(rootView: Switched(model: model))
        window.makeKeyAndVisible()
        wait(1)
        let field = try XCTUnwrap(find(UITextView.self, in: window))
        XCTAssertTrue(field.isFirstResponder)
        model.isOff = true
        wait(0.4)
        XCTAssertFalse(field.isFirstResponder)
        model.isOff = false
        wait(0.6)
        XCTAssertTrue(field.isUserInteractionEnabled)
        XCTAssertFalse(field.isFirstResponder)
    }

    // MARK: - Queue

    /// A run goes from Waiting to In Progress to Today. The list took the old row along: the next run showed no
    /// progress, and a finished one was still saving, with a button to stop it.
    func testARunInTheQueueLooksLikeThePartItIsIn() throws {
        let workflow = try ComfyWorkflowParser.parse(
            data: Data(#"{"1":{"class_type":"SaveImage","inputs":{"filename_prefix":"a"}}}"#.utf8), workspaceId: "w", defaultTitle: "Cabin"
        )
        func job(_ id: String, _ phase: JobPhase) -> GenerationJob {
            var job = GenerationJob(
                id: id, promptId: id, workspaceId: "w", connectionId: "c", connectionRevision: 1, workflowId: workflow.id,
                workflowTitle: "Cabin", origin: .workflow, phase: phase, progress: 0, currentNodeId: "1",
                expectedCount: 1, savedWorkIds: [], errorMessage: nil, frozenWorkflow: workflow, createdAt: Date()
            )
            if phase == .done { job.completedAt = Date() }
            if phase == .generating { (job.completedNodes, job.totalNodes) = (3, 4) }
            return job
        }
        store.jobs = [job("a", .generating), job("b", .waiting)]
        window.rootViewController = UIHostingController(
            rootView: QueueSheet(isPresented: true, workspaceId: "w", onOpenJob: { _ in }, onClose: {}).environmentObject(store)
        )
        window.makeKeyAndVisible()
        wait(1.6)
        let sheet = try XCTUnwrap(window.rootViewController?.presentedViewController?.view), top = sheet.convert(CGPoint.zero, to: window).y + 70
        // The bar of a run is the only colour between the pictures and the buttons.
        func bar(_ from: CGFloat, _ to: CGFloat) throws -> CGFloat {
            try red(CGRect(x: 120, y: top + from, width: window.bounds.width - 230, height: to - from))
        }
        XCTAssertGreaterThan(try bar(0, 120), 0.3)
        XCTAssertLessThan(try bar(140, 320), 0.1)
        store.jobs = [job("a", .done), job("b", .waiting)]
        wait(1.2)
        XCTAssertLessThan(try bar(0, 320), 0.1, "Nothing runs for a moment")
        store.jobs = [job("a", .done), job("b", .generating)]
        wait(1.2)
        XCTAssertGreaterThan(try bar(0, 120), 0.3, "The next run shows how far it is")
        XCTAssertLessThan(try bar(140, 320), 0.1, "The finished one no longer does")
        store.jobs = [job("a", .done), job("b", .done)]
        wait(1.2)
        XCTAssertLessThan(try bar(0, 320), 0.1)
    }

    // MARK: - Search

    /// The bar is not drawn again when a word is typed. The field has to see to it itself.
    private struct TopBar: View {
        let store: AppStore
        @State private var text = ""

        var body: some View {
            PortalTopBar(
                top: PortalTop(leading: .queue, search: .init(prompt: "Search workflows", text: $text)),
                workspace: Workspace(
                    id: "w", name: "Studio", connectionId: "c", section: .workflows, recentWorkflowId: nil, activeConversationId: nil,
                    createdAt: Date()
                ),
                connectionLive: store.connectionLive,
                layout: PortalTopLayout(width: 343, safeTop: 62, isCompact: false, hasSearch: true), drops: nil,
                onServers: {}, onQueue: {}, onBack: {}, onQueueFrame: { _ in }
            )
            .environmentObject(store)
        }
    }

    func testThePromptLeavesWhenAWordIsTyped() throws {
        window.rootViewController = UIHostingController(rootView: TopBar(store: store).frame(maxHeight: .infinity, alignment: .top))
        window.makeKeyAndVisible()
        wait(0.6)
        let field = try XCTUnwrap(find(UITextField.self, in: window))
        func words() -> CGRect { field.convert(field.bounds, to: window) }
        let empty = try ink(words())
        // A blank draws nothing itself, so whatever is left is the prompt.
        field.becomeFirstResponder()
        field.insertText(" ")
        wait(0.4)
        field.resignFirstResponder()
        wait(0.6)
        let typed = try ink(words())
        XCTAssertGreaterThan(empty, 0.25, "An empty field says what it is for")
        XCTAssertLessThan(typed, empty / 3, "Typed words stand alone")
    }

    // MARK: - Dock

    func testEveryNameInTheDockEndsInsideTheDrop() {
        func name(_ size: CGFloat, _ width: CGFloat) -> CTFont {
            PortalDockNames.font(UIFont.systemFont(ofSize: size, weight: .semibold) as CTFont, room: PortalDockForm(width: width).nameRoom)
        }
        for width in [343, 361, 370] as [CGFloat] {
            for size in [11, 13, 15, 17] as [CGFloat] {
                XCTAssertLessThanOrEqual(
                    PortalDockNames.width(in: name(size, width)), PortalDockForm(width: width).nameRoom, "\(size) points on a dock of \(width)"
                )
            }
        }
        // The narrowest phone, with its display zoomed: the names stay readable and still end inside the drop.
        let zoomed = PortalDockForm(width: 288)
        XCTAssertEqual(CTFontGetSize(name(17, 288)), 10)
        XCTAssertLessThan(PortalDockNames.width(in: name(17, 288)), zoomed.slot - 2 * PortalDockForm.dropInset - 10)
        XCTAssertEqual(CTFontGetSize(name(11, 343)), 11, "The usual size is the phone's own, on the smallest phone too")
        XCTAssertGreaterThan(CTFontGetSize(name(17, 343)), 11, "Larger text is larger here as well")
    }

    // MARK: - Node lines

    func testANameKeepsItsLineWhenTheValueIsShort() {
        // "Attention mode" beside "sdpa": both whole. A long value gives way before the name does.
        XCTAssertEqual(NodeLineLayout.trailing(300, name: 105, value: 60), 60)
        XCTAssertEqual(NodeLineLayout.trailing(300, name: 112, value: 190), 174)
        XCTAssertEqual(NodeLineLayout.trailing(300, name: 260, value: 190), 126, accuracy: 0.01)
        XCTAssertEqual(NodeLineLayout.trailing(300, name: 400, value: 40), 40)
    }
}
