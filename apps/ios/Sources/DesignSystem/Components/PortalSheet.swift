import SwiftUI

// MARK: - Sheets
// A sheet is one surface. Its pages lie on it without boxes and end below the title, the bar under it and the
// buttons at the foot. What a page is for waits at that foot. A short sheet is as high as the page that is open.
//
// The system draws a sheet below the full height as a card with a margin around it, and one at the full height
// from edge to edge. A sheet that crosses that line by itself changes its shape under the eyes, so none does. A sheet
// is a card as high as what stands on it, ends below that line and scrolls when there is more. Only a finger pulls
// it to the top. The keyboard counts as a part of the sheet, so a card gets shorter when the keyboard comes.
// `.large` is for a long list that is searched and for a page to write on: they need the whole screen.

enum PortalSheetSize {
    /// A card as high as the open page.
    case fits
    /// A card over a part of the screen, for what grows while it is open.
    case half
    /// From edge to edge, from the start. It never depends on what the sheet loads.
    case large
}

extension View {
    /// The sheet itself, around the stack of its pages.
    func portalSheet(_ size: PortalSheetSize = .fits) -> some View {
        modifier(PortalSheetSurface(size: size))
    }

    /// A page made of a scroll view or a list. One that is searched keeps its height, so that the field stays
    /// under the finger while the list gets shorter.
    func portalPage(_ title: String, keepsHeight: Bool = false) -> some View {
        modifier(PortalPageFrame(title: title, foot: EmptyView(), keepsHeight: keepsHeight))
    }

    func portalPage<Foot: View>(_ title: String, @ViewBuilder foot: () -> Foot) -> some View {
        modifier(PortalPageFrame(title: title, foot: foot()))
    }
}

/// A page that is written from top to bottom.
struct PortalPage<Content: View, Foot: View>: View {
    let title: String
    let content: Content
    let foot: Foot

    init(_ title: String, @ViewBuilder content: () -> Content, @ViewBuilder foot: () -> Foot) {
        self.title = title
        self.content = content()
        self.foot = foot()
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) { content }
                .frame(maxWidth: PortalPageFrame<Foot>.width, alignment: .leading)
                .frame(maxWidth: .infinity)
                .padding(.bottom, PortalSpacing.lg)
        }
        .modifier(PortalPageFrame(title: title, foot: foot))
    }
}

extension PortalPage where Foot == EmptyView {
    init(_ title: String, @ViewBuilder content: () -> Content) {
        self.init(title, content: content, foot: { EmptyView() })
    }
}

/// The way out of a sheet.
struct PortalSheetClose: ToolbarContent {
    var identifier = "sheet.close"
    let action: () -> Void

    var body: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Button(action: action) { PortalLabel("Close", glyph: .close) }
                .accessibilityIdentifier(identifier)
        }
    }
}

// MARK: - Height

/// The title bar of a sheet and the grabber above it. The largest phones give it a few points more, so every page
/// measures its own; until one has, it is as high as on the others.
@MainActor @Observable
final class PortalSheetBar {
    static let shared = PortalSheetBar()
    nonisolated static let usual: CGFloat = 70

    private(set) var height = PortalSheetBar.usual

    func measure(_ next: CGFloat) {
        // A page on its way in or out answers with something else.
        guard (60...90).contains(next), abs(next - height) >= 0.5 else { return }
        height = next
    }
}

/// The highest a sheet gets and still is a card. The system goes over to the full width some 10 to 24 points below
/// the full height, depending on the phone, and counts the keyboard as a part of the sheet. An iPad never does: there
/// a card can take the room up to the top while somebody types, which is little when the iPad lies on its side.
enum PortalCardLimit {
    static func height(_ height: CGFloat, room: CGFloat, keyboard: CGFloat, isPhone: Bool = true) -> CGFloat {
        max(0, min(height, room - max(40, keyboard + (isPhone ? 28 : -12))))
    }
}

/// A card as high as its page. The system asks for the height again in the same step in which it moves the sheet
/// with the keyboard, so the card gets shorter on its way up: it scrolls in what is left and stays a card.
struct PortalCardDetent<let place: Int>: CustomPresentationDetent {
    static func height(in context: Context) -> CGFloat? {
        PortalCardLimit.height(PortalCardHeights.all[place], room: context.maxDetentValue, keyboard: PortalSheetKeyboard.height, isPhone: PortalSheetKeyboard.isPhone)
    }
}

/// The full height of a sheet on an iPad. It is on the list all the time and as high as the card while somebody types:
/// an iPad puts a sheet without it in the middle of the screen, and in a small window what lies behind such a sheet
/// takes touches.
struct PortalTallDetent: CustomPresentationDetent {
    static let detent = PresentationDetent.custom(Self.self)

    static func height(in context: Context) -> CGFloat? {
        guard PortalSheetKeyboard.isTyping else { return context.maxDetentValue }
        return PortalCardLimit.height(
            PortalCardHeights.last, room: context.maxDetentValue, keyboard: PortalSheetKeyboard.height, isPhone: false
        )
    }
}

/// The heights of one sheet. A detent is a type and knows nothing about the sheet that uses it, so every sheet that
/// is open has two of its own. Two, because a sheet moves only from one of its detents to another.
@MainActor
final class PortalCardHeights {
    /// Asked for by the system while it lays a sheet out, always on the main thread.
    nonisolated(unsafe) fileprivate static var all = [CGFloat](repeating: 344, count: 16)
    /// Of the sheet in front.
    nonisolated(unsafe) static private(set) var last: CGFloat = 344
    /// Of the cards that wait for a page.
    private static var later: [Int: CGFloat] = [:]
    private static let detents: [PresentationDetent] = [
        .custom(PortalCardDetent<0>.self), .custom(PortalCardDetent<1>.self), .custom(PortalCardDetent<2>.self),
        .custom(PortalCardDetent<3>.self), .custom(PortalCardDetent<4>.self), .custom(PortalCardDetent<5>.self),
        .custom(PortalCardDetent<6>.self), .custom(PortalCardDetent<7>.self), .custom(PortalCardDetent<8>.self),
        .custom(PortalCardDetent<9>.self), .custom(PortalCardDetent<10>.self), .custom(PortalCardDetent<11>.self),
        .custom(PortalCardDetent<12>.self), .custom(PortalCardDetent<13>.self), .custom(PortalCardDetent<14>.self),
        .custom(PortalCardDetent<15>.self)
    ]
    private static var taken: Set<Int> = []

    private var place: Int?
    private var isOther = false
    private var index: Int? { place.map { $0 * 2 + (isOther ? 1 : 0) } }

    /// The height of the page that is on its way in. The card gets it when the page has arrived.
    var waiting: CGFloat? {
        get { index.flatMap { Self.later[$0] } }
        set { if let index { Self.later[index] = newValue } }
    }

    /// The keyboard can come before the page has arrived. The card takes both steps as one then. After each other it
    /// would hop: down to a lower page, and up again with the keyboard.
    fileprivate static func meetKeyboard() {
        for (index, height) in later { (all[index], last) = (height, height) }
        later = [:]
    }

    /// For the detent that is not in use now. It is the one in use from here on.
    func next(_ height: CGFloat) -> PresentationDetent {
        waiting = nil
        let place = place ?? take()
        isOther.toggle()
        let index = place * 2 + (isOther ? 1 : 0)
        Self.all[index] = height
        Self.last = height
        return Self.detents[index]
    }

    private func take() -> Int {
        let free = (0..<Self.all.count / 2).first { !Self.taken.contains($0) } ?? 0
        Self.taken.insert(free)
        place = free
        return free
    }

    isolated deinit {
        waiting = nil
        if let place { Self.taken.remove(place) }
    }
}

/// The keyboard, from the moment a field asks for it. The system takes a sheet to the largest of its heights when
/// the keyboard comes, and has decided before the keyboard says so.
@MainActor @Observable
final class PortalSheetKeyboard: NSObject {
    static let shared = PortalSheetKeyboard()
    nonisolated static let isPhone = MainActor.assumeIsolated { UIDevice.current.userInterfaceIdiom == .phone }
    /// From the bottom of the window. Asked for by the system while it lays a sheet out, always on the main thread.
    nonisolated(unsafe) static private(set) var height: CGFloat = 0

    /// It is there or on its way.
    private(set) var isWanted = false { didSet { Self.isTyping = isWanted } }
    /// The same for the detents.
    nonisolated(unsafe) static private(set) var isTyping = false
    /// Asked for a moment ago, and not there yet.
    @ObservationIgnored private(set) var isComing = false
    @ObservationIgnored private weak var field: UIView?
    @ObservationIgnored private var patience: Task<Void, Never>?

    /// What the page of a card leaves free for it, above the room it has at the bottom of the screen anyway.
    private(set) var room: CGFloat = 0

    override private init() {
        super.init()
        let center = NotificationCenter.default
        for name in [UITextField.textDidBeginEditingNotification, UITextView.textDidBeginEditingNotification] {
            center.addObserver(self, selector: #selector(begins), name: name, object: nil)
        }
        for name in [UITextField.textDidEndEditingNotification, UITextView.textDidEndEditingNotification] {
            center.addObserver(self, selector: #selector(ends), name: name, object: nil)
        }
        center.addObserver(self, selector: #selector(moves), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        center.addObserver(self, selector: #selector(stands), name: UIResponder.keyboardDidShowNotification, object: nil)
        center.addObserver(self, selector: #selector(leaves), name: UIResponder.keyboardWillHideNotification, object: nil)
        center.addObserver(self, selector: #selector(left), name: UIResponder.keyboardDidHideNotification, object: nil)
    }

    @objc private func begins(_ note: Notification) {
        field = note.object as? UIView
        expect()
    }

    /// A page made for typing says so on its way in. The sheet has its heights for the keyboard by the time it comes.
    func expect() {
        if !isWanted { isWanted = true }
        guard Self.height == 0 else { return }
        isComing = true
        patience?.cancel()
        patience = Task {
            // None comes while one is connected to the device.
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            isComing = false
            left()
        }
    }

    /// The next field has it by then.
    @objc private func ends() { DispatchQueue.main.async { [self] in left() } }

    @objc private func moves(_ note: Notification) {
        guard let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect,
              // A phone that folds has two. The main one is the one outside, also while the app is on the other.
              let screen = note.object as? UIScreen ?? field?.window?.screen else { return }
        // An app on an iPad can have a window that ends above the edge of the screen.
        let window = field?.window.map { $0.convert($0.bounds, to: $0.screen.coordinateSpace) }
        guard let height = Self.height(of: frame, on: screen.bounds, over: window ?? screen.bounds) else { return }
        // What the card already has below its buttons at the bottom of the screen.
        let gap = Self.isPhone ? 30 : field?.window?.safeAreaInsets.bottom ?? 0
        if height > 0, Self.height == 0 { PortalCardHeights.meetKeyboard() }
        // On an iPad all of it can go but the bar above it.
        Self.height = height < Self.height - 120 ? height : max(Self.height, height)
        guard height > 0 else { return leaves() }
        room = max(0, height - gap)
        isComing = false
        DispatchQueue.main.async { [self] in rest(animated: false) }
    }

    /// How much of the window it takes, from below. One that floats covers no edge. One that gets lower stands there
    /// still when the sheet asks, so the room it had is not given out before it has left.
    static func height(of keyboard: CGRect, on screen: CGRect, over window: CGRect) -> CGFloat? {
        guard keyboard.maxY >= screen.maxY, keyboard.width >= screen.width else { return nil }
        return max(0, min(window.maxY, screen.maxY) - keyboard.minY)
    }

    @objc private func stands() { rest(animated: true) }

    /// The page scrolls to the field while the sheet still has its old height. It can be past its end then.
    private func rest(animated: Bool) {
        var next = field?.superview
        while let view = next {
            next = view.superview
            guard let page = view as? UIScrollView, page.isScrollEnabled else { continue }
            let inset = page.adjustedContentInset, top = -inset.top
            let lowest = max(top, page.contentSize.height + inset.bottom - page.bounds.height)
            if page.contentOffset.y > lowest + 0.5 {
                page.setContentOffset(CGPoint(x: page.contentOffset.x, y: lowest), animated: animated && !UIAccessibility.isReduceMotionEnabled)
            }
        }
    }

    @objc private func leaves() {
        Self.height = 0
        room = 0
    }

    @objc private func left() {
        // An iPad that is turned takes the keyboard away and brings it back to the same field.
        guard Self.height == 0, !isComing, Self.isPhone || field?.isFirstResponder != true else { return }
        isWanted = false
    }
}

/// What the open page needs. Pages of a stack come and go; the one that appeared last decides.
@MainActor @Observable
final class PortalSheetFit {
    struct Size: Equatable {
        /// Between the title and the page: a search, a choice of filters.
        var head: CGFloat = 0
        var body: CGFloat = 0
        var foot: CGFloat = 0
        /// For what stands in the middle of a page without rows.
        var middle: CGFloat = 0

        var total: CGFloat { max(body, middle) > 1 ? head + max(body, middle) + foot : 0 }
    }

    private(set) var size = Size()
    /// Its page makes room for the keyboard by itself.
    var isCard = false

    /// What opens and closes by itself on a page, and how far each still has to go.
    @ObservationIgnored private var moving: [UUID: () -> CGFloat] = [:]
    @ObservationIgnored private var open: [UUID] = []
    @ObservationIgnored private var sizes: [UUID: Size] = [:]

    /// The height of the sheet without the room the system adds below it.
    var height: CGFloat { Self.height(size.total, bar: PortalSheetBar.shared.height) }

    /// With the title bar and the grabber above the page.
    nonisolated static func height(_ page: CGFloat, bar: CGFloat = PortalSheetBar.usual) -> CGFloat {
        guard page.isFinite, page > 1 else { return 344 }
        return max(156, page.rounded(.up) + bar.rounded(.up))
    }

    func appear(_ page: UUID) {
        open.removeAll { $0 == page }
        open.append(page)
        update()
    }

    /// A swipe back that is not finished lets the page below appear for a moment.
    func disappear(_ page: UUID) {
        open.removeAll { $0 == page }
        update()
    }

    /// Something opens or closes by itself. The sheet goes to the end of that way at once instead of taking
    /// every step with it.
    func follow(_ part: UUID, left: (() -> CGFloat)?) { moving[part] = left }

    /// Taller than any screen: what lies beyond makes no difference.
    static let tallest: CGFloat = 1600

    func measure(_ page: UUID, body: CGFloat, keepsHeight: Bool = false) {
        let known = sizes[page]?.body ?? 0
        let body = min(max(moving.values.reduce(body) { $0 + $1() }, keepsHeight ? known : 0), Self.tallest)
        guard abs(known - body) >= 0.5 else { return }
        sizes[page, default: Size()].body = body
        update()
    }

    func measure(_ page: UUID, foot: CGFloat) { set(\.foot, to: foot, of: page) }
    func measure(_ page: UUID, head: CGFloat) { set(\.head, to: head, of: page) }
    func measure(_ page: UUID, middle: CGFloat) { set(\.middle, to: middle, of: page) }

    private func set(_ part: WritableKeyPath<Size, CGFloat>, to height: CGFloat, of page: UUID) {
        guard abs((sizes[page]?[keyPath: part] ?? 0) - height) >= 0.5 else { return }
        sizes[page, default: Size()][keyPath: part] = height
        update()
    }

    private func update() {
        guard let page = open.last, let next = sizes[page], next.total > 1, next != size else { return }
        size = next
    }
}

/// The pages of the sheet in front.
@MainActor
private enum PortalSheetPages {
    /// There while one page takes the place of another.
    static var coordinator: (any UIViewControllerTransitionCoordinator)? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        var front = scenes.first { $0.activationState == .foregroundActive }?.keyWindow?.rootViewController
        while let next = front?.presentedViewController { front = next }
        guard let front, !front.isBeingPresented, !front.isBeingDismissed else { return nil }
        return pages(in: front)?.transitionCoordinator
    }

    private static func pages(in controller: UIViewController) -> UINavigationController? {
        if let pages = controller as? UINavigationController { return pages }
        for child in controller.children { if let pages = pages(in: child) { return pages } }
        return nil
    }
}

private struct PortalSheetSurface: ViewModifier {
    let size: PortalSheetSize
    @State private var fit = PortalSheetFit()
    @State private var heights = PortalCardHeights()
    /// The height that holds, and for as long as the sheet is on its way also the one it leaves.
    @State private var cards: Set<PresentationDetent> = []
    @State private var card: PresentationDetent?
    /// Pulled to the top by hand.
    @State private var isPulled = false
    @State private var settling: Task<Void, Never>?
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var isLarge: Bool { size == .large || typeSize.isAccessibilitySize }
    private var needs: CGFloat { size == .half ? 520 : fit.height }

    private var detents: Set<PresentationDetent> {
        // A sheet that could be as high as the screen would go there with the keyboard.
        guard !isLarge else { return [.large] }
        let own = cards.isEmpty ? [.height(needs)] : cards
        guard PortalSheetKeyboard.isPhone else { return own.union([isPulled ? .large : PortalTallDetent.detent]) }
        return isPulled || !PortalSheetKeyboard.shared.isWanted ? own.union([.large]) : own
    }

    private var selection: Binding<PresentationDetent> {
        Binding(get: { isLarge || isPulled ? .large : card ?? .height(needs) }, set: {
            isPulled = $0 == .large || ($0 == PortalTallDetent.detent && !PortalSheetKeyboard.isTyping)
        })
    }

    /// A page on its way in keeps the size it started with. A sheet that got another height meanwhile showed its
    /// buttons in the wrong place, or below its edge. So the page comes first and the height after it.
    private func afterPages(_ action: @escaping () -> Void) {
        guard card != nil, let coordinator = PortalSheetPages.coordinator else { return action() }
        heights.waiting = needs
        coordinator.animate(alongsideTransition: nil) { _ in arrive() }
    }

    /// Unless the keyboard has taken the card there, or is about to. The page can have another height by then.
    private func arrive() {
        guard heights.waiting != nil else { return }
        guard PortalSheetKeyboard.shared.isComing else { return move(to: needs) }
        settling?.cancel()
        settling = Task {
            // None comes while one is connected to the device.
            try? await Task.sleep(for: .seconds(1))
            if !Task.isCancelled { arrive() }
        }
    }

    /// A sheet jumps when its only height is replaced by another one. It moves when it goes from one of its
    /// heights to another, so both are there until it has arrived.
    private func move(to height: CGFloat) {
        settling?.cancel()
        let last = card, next = heights.next(height)
        card = next
        guard let last, !reduceMotion, !isPulled else {
            cards = [next]
            return
        }
        cards = [last, next]
        settling = Task {
            try? await Task.sleep(for: .milliseconds(700))
            if !Task.isCancelled { cards = [next] }
        }
    }

    func body(content: Content) -> some View {
        content
            .environment(fit)
            .tint(PortalTheme.ink)
            .overlay(alignment: .bottom) {
                PortalToastLayer()
                    .padding(.horizontal, PortalSpacing.md)
                    .padding(.bottom, fit.size.foot + PortalSpacing.md)
            }
            .onChange(of: isLarge || isPulled, initial: true) { _, isTop in fit.isCard = !isTop }
            .onChange(of: needs, initial: true) { _, next in afterPages { move(to: next) } }
            .presentationDetents(detents, selection: selection)
            .presentationBackground(PortalTheme.sheet)
            .presentationDragIndicator(.visible)
    }
}

// MARK: - Arrival

extension View {
    /// Runs once, when the sheet or the page this view belongs to has arrived. A keyboard that comes earlier makes
    /// the sheet as high as the screen, and it stays that high.
    func portalArrival(_ action: @escaping () -> Void) -> some View {
        background { PortalArrival(action: action).accessibilityHidden(true) }
    }

    /// A page made for typing, on top of another one. The keyboard waits until the page has slid in: it would squeeze
    /// a page that is still on its way.
    func portalTyping(_ isFocused: Binding<Bool>) -> some View {
        onAppear { PortalSheetKeyboard.shared.expect() }
            .portalArrival {
                PortalSheetKeyboard.shared.expect()
                isFocused.wrappedValue = true
            }
    }
}

private struct PortalArrival: UIViewControllerRepresentable {
    let action: () -> Void

    final class Controller: UIViewController {
        var action: (() -> Void)?

        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            let action = action
            self.action = nil
            action?()
        }
    }

    func makeUIViewController(context: Context) -> Controller {
        let controller = Controller()
        controller.action = action
        controller.view.isUserInteractionEnabled = false
        return controller
    }

    func updateUIViewController(_ controller: Controller, context: Context) {}
}

// MARK: - Pages

extension EnvironmentValues {
    /// The page of a sheet this view stands on.
    @Entry fileprivate var portalPageID: UUID?
}

extension View {
    /// A bar between the title and the page: a search, a choice of filters. Rows end below it. A page that has
    /// none for now says so, and nothing is kept free for it.
    func portalPageHead<Head: View>(isShown: Bool = true, @ViewBuilder _ head: () -> Head) -> some View {
        modifier(PortalPageHead(isShown: isShown, head: head()))
    }

    /// Stands in the middle of a page that has nothing else. A sheet as high as its page keeps that much open.
    func portalPageMiddle(_ height: CGFloat) -> some View { modifier(PortalPageMiddle(height: height)) }

    /// As high as a card gets. What is chosen at the top of the page stays under the finger while the parts below it
    /// differ in length.
    func portalPageFull() -> some View { portalPageMiddle(PortalSheetFit.tallest) }
}

private struct PortalPageMiddle: ViewModifier {
    let height: CGFloat
    @Environment(PortalSheetFit.self) private var fit: PortalSheetFit?
    @Environment(\.portalPageID) private var page

    func body(content: Content) -> some View {
        content
            .onAppear { if let page { fit?.measure(page, middle: height) } }
            .onDisappear { if let page { fit?.measure(page, middle: 0) } }
    }
}

private struct PortalPageHead<Head: View>: ViewModifier {
    let isShown: Bool
    let head: Head
    @Environment(PortalSheetFit.self) private var fit: PortalSheetFit?
    @Environment(\.portalPageID) private var page

    func body(content: Content) -> some View {
        content.safeAreaBar(edge: .top, spacing: 0) {
            VStack(spacing: 0) {
                if isShown {
                    head
                        .frame(maxWidth: .infinity)
                        .padding(.horizontal, PortalSpacing.xl)
                        .padding(.bottom, PortalHeadGround.fade)
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                if let page { fit?.measure(page, head: height) }
            }
            .onDisappear { if let page { fit?.measure(page, head: 0) } }
            .background { PortalHeadGround() }
        }
    }
}

struct PortalPageFrame<Foot: View>: ViewModifier {
    /// Lines of text stay readable on a wide sheet.
    static var width: CGFloat { 640 }

    let title: String
    let foot: Foot
    var keepsHeight = false
    @Environment(PortalSheetFit.self) private var fit: PortalSheetFit?
    @State private var id = UUID()

    func body(content: Content) -> some View {
        let isCard = fit?.isCard == true
        content
            .environment(\.portalPageID, id)
            .onScrollGeometryChange(for: CGFloat?.self) { page in
                // A new sheet lays its page out in a strip 80 points wide first, where every line breaks. That height is
                // of no use, and the right one can be lost behind it: the system passes on two changes in a frame.
                page.containerSize.width > 200 ? page.contentSize.height : nil
            } action: { _, height in
                if let height { fit?.measure(id, body: height, keepsHeight: keepsHeight) }
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
            .safeAreaBar(edge: .bottom, spacing: 0) {
                if Foot.self != EmptyView.self {
                    foot
                        .frame(maxWidth: Self.width)
                        .padding(.horizontal, PortalSpacing.xl)
                        .padding(.top, PortalFootGround.fade)
                        .padding(.bottom, PortalSpacing.xs)
                        .frame(maxWidth: .infinity)
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { fit?.measure(id, foot: $0) }
                        .background { PortalFootGround() }
                }
            }
            .safeAreaBar(edge: .top, spacing: 0) {
                Color.clear.frame(height: 0).background(alignment: .bottom) { PortalHeadGround() }
            }
            // The system gives the sheet its new height first and takes the keyboard out of the page after it, step by
            // step: the buttons would jump up the page and come down again. A card keeps that room free by itself.
            .safeAreaPadding(.bottom, isCard ? PortalSheetKeyboard.shared.room : 0)
            // The system still counts the keyboard here. A page that is low without it would be too high then and move
            // up under the title by half of that.
            .frame(minHeight: 0, maxHeight: .infinity, alignment: .top)
            .ignoresSafeArea(isCard ? .keyboard : [], edges: .bottom)
            .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { PortalSheetBar.shared.measure($0) }
            .scrollEdgeEffectHidden(true, for: Foot.self == EmptyView.self ? .top : .vertical)
            .scrollEdgeEffectStyle(.soft, for: .bottom)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .containerBackground(PortalTheme.sheet, for: .navigation)
            .onAppear { fit?.appear(id) }
            .onDisappear { fit?.disappear(id) }
    }
}

/// The title and the bar below it stand on the sheet itself. A page that scrolls is gone before it reaches them:
/// it fades in the gap below, so a page at rest is untouched.
private struct PortalHeadGround: View {
    static let fade: CGFloat = PortalSpacing.sm

    var body: some View {
        PortalTheme.sheet
            .ignoresSafeArea(edges: .top)
            .overlay(alignment: .bottom) {
                LinearGradient(colors: [PortalTheme.sheet, PortalTheme.sheet.opacity(0)], startPoint: .top, endPoint: .bottom)
                    .frame(height: Self.fade)
                    .offset(y: Self.fade)
            }
            .offset(y: -Self.fade)
            .onTapGesture {}
            .accessibilityHidden(true)
    }
}

/// The buttons at the foot stand on the sheet itself. A page that is longer than its room is gone before it reaches
/// them: it fades in the gap above. The line that is typed in stops at that gap, so it is always whole. A tap beside
/// or on a button that is off does not reach what lies below.
struct PortalFootGround: View {
    static let fade: CGFloat = PortalSpacing.sm

    var body: some View {
        PortalTheme.sheet
            .padding(.top, Self.fade)
            .overlay(alignment: .top) {
                LinearGradient(
                    stops: [.init(color: PortalTheme.sheet.opacity(0), location: 0), .init(color: PortalTheme.sheet, location: 0.8)],
                    startPoint: .top, endPoint: .bottom
                )
                .frame(height: Self.fade)
            }
            .ignoresSafeArea(edges: .bottom)
            .contentShape(Rectangle())
            .onTapGesture {}
            .accessibilityHidden(true)
    }
}
