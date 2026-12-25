import SwiftUI

// MARK: - A page and the controls around it
// Pages lie on one canvas under fixed controls. A page says what the controls should offer with
// `.portalTop` and `.portalBatch`; the shell shows the words of the page in view.

private struct PortalTopKey: PreferenceKey {
    static let defaultValue: PortalTop? = nil
    static func reduce(value: inout PortalTop?, nextValue: () -> PortalTop?) { value = nextValue() ?? value }
}

private struct PortalBatchKey: PreferenceKey {
    static let defaultValue: PortalBatch? = nil
    static func reduce(value: inout PortalBatch?, nextValue: () -> PortalBatch?) { value = nextValue() ?? value }
}

private struct PortalPromptsKey: PreferenceKey {
    static let defaultValue: PromptCaret? = nil
    static func reduce(value: inout PromptCaret?, nextValue: () -> PromptCaret?) { value = nextValue() ?? value }
}

/// What can be done with the items chosen on a page. The dock turns into this bar.
struct PortalBatch: Equatable {
    struct Item: Identifiable {
        let id: String
        let glyph: PortalGlyph
        let title: String
        var isEnabled = true
        var isBusy = false
        var isDestructive = false
        let run: () -> Void
    }

    let selection: Set<String>
    /// How many items the page offers for selection.
    let total: Int
    let items: [Item]

    /// The actions hold on to the items they were made with, so a changed selection or page is a new bar.
    static func == (a: Self, b: Self) -> Bool {
        a.selection == b.selection && a.total == b.total && a.items.count == b.items.count
            && zip(a.items, b.items).allSatisfy {
                $0.id == $1.id && $0.title == $1.title && $0.isEnabled == $1.isEnabled && $0.isBusy == $1.isBusy
            }
    }
}

extension View {
    /// The title, search and page action while this page is in view.
    func portalTop(_ top: PortalTop) -> some View {
        preference(key: PortalTopKey.self, value: top)
    }

    /// Turns the dock into actions for a selection. Nil gives it its tabs back.
    func portalBatch(_ batch: PortalBatch?) -> some View {
        preference(key: PortalBatchKey.self, value: batch)
    }

    /// A page that is typed on: the row above the keyboard goes through its prompts and ends the typing.
    func portalPrompts(_ caret: PromptCaret) -> some View {
        preference(key: PortalPromptsKey.self, value: caret)
    }

    /// Puts a page under the shell's controls and hands them its words.
    func portalPageChrome(_ insets: PortalPageInsets, onTop: @escaping (PortalTop?) -> Void) -> some View {
        modifier(PortalPageChrome(insets: insets))
            .onPreferenceChange(PortalTopKey.self) { top in onTop(top) }
    }

    /// What a page on the deck asks of the controls.
    func portalPageWords(onTop: @escaping (PortalTop?) -> Void, onBatch: @escaping (PortalBatch?) -> Void) -> some View {
        onPreferenceChange(PortalTopKey.self) { top in onTop(top) }
            .onPreferenceChange(PortalBatchKey.self) { batch in onBatch(batch) }
    }
}

extension AppStore {
    /// The page is what you look at: chosen in the dock, with nothing pushed or opened over it.
    func isInView(_ section: WorkspaceSection) -> Bool {
        shownPage.section == section && activeRoute == .home && activeRunSession == nil
    }
}

/// Work a page does while it is in view. Only this modifier follows the page in view: a list that asked for
/// itself would be laid out twice on every change of page.
struct PortalPageTask<ID: Equatable>: ViewModifier {
    @EnvironmentObject private var store: AppStore
    let section: WorkspaceSection
    /// A page under Run or Settings still counts.
    var evenCovered = false
    let id: ID
    var priority = TaskPriority.utility
    var onChange: (Bool) -> Void = { _ in }
    let work: () async -> Void

    func body(content: Content) -> some View {
        let isInView = evenCovered ? store.shownPage.section == section : store.isInView(section)
        content
            .task(id: isInView ? id : nil, priority: priority) {
                guard isInView else { return }
                await work()
            }
            .onChange(of: isInView, initial: true) { _, shown in onChange(shown) }
    }
}

/// Follows the page in view for one part of the shell. The shell itself does not ask for it: every change of page
/// would then lay out all of its parts again.
struct PortalPageReader<Content: View>: View {
    let page: ShownPageState
    @ViewBuilder let content: (PortalShellTab) -> Content

    var body: some View { content(PortalShellTab(page.section)) }
}

/// Counts the taps on the tab already in view. Pages answer by going back to their first row.
private struct PortalScrollToTopKey: EnvironmentKey {
    static let defaultValue = 0
}

extension EnvironmentValues {
    var portalScrollToTop: Int {
        get { self[PortalScrollToTopKey.self] }
        set { self[PortalScrollToTopKey.self] = newValue }
    }
}

// MARK: - Room and turns

/// Room that floating controls take from a page, beyond its safe area.
struct PortalPageInsets: Equatable {
    var top: CGFloat
    var bottom: CGFloat
    /// Below the lowest control at the top: what scrolls up is gone when it reaches that control.
    var topFade = PortalChrome.contentGap
    /// At the bottom a page is whole down to the upper end and gone at the lower one. Behind the dock it lies in
    /// the upper half, so that nothing is read around it.
    var bottomFade = PortalChrome.dockFade
}

/// Words above the pages that change over with them.
struct PortalPageFade: Transition {
    func body(content: Content, phase: TransitionPhase) -> some View {
        content
            .opacity(phase.isIdentity ? 1 : 0)
            .animation(
                phase == .didDisappear ? PortalMotion.pageFadeOut.animation : PortalMotion.pageFadeIn.animation, value: phase
            )
    }
}

/// The old page leaves first, the new one comes up behind it. Only the picture flies.
struct PortalPageTurn: Transition {
    func body(content: Content, phase: TransitionPhase) -> some View {
        content
            .opacity(phase.isIdentity ? 1 : 0)
            .animation(
                phase == .didDisappear ? PortalMotion.pageOut.animation : PortalMotion.pageIn.animation.delay(0.1), value: phase
            )
            .allowsHitTesting(phase.isIdentity)
    }
}

/// Holds the place of the shell's controls and lets a page fade out before it reaches them. They float over the bare
/// canvas: words are never read behind other words, and there is no plate either.
struct PortalPageChrome: ViewModifier {
    let insets: PortalPageInsets
    @Environment(\.portalLayout) private var layout

    func body(content: Content) -> some View {
        content
            .safeAreaBar(edge: .top, spacing: 0) { hold(insets.top, unseen: insets.top - insets.topFade, edge: .top) }
            .safeAreaBar(edge: .bottom, spacing: 0) { hold(insets.bottom, unseen: insets.bottomFade.lowerBound, edge: .bottom) }
            .scrollEdgeEffectHidden(true, for: .vertical)
            .mask { PortalPageSight(insets: insets) }
            .overlayPreferenceValue(PortalPromptsKey.self, alignment: .bottom) { caret in
                if let caret { KeyboardRow(caret: caret).padding(.horizontal, layout.horizontalPadding) }
            }
    }

    /// A tap next to a control does not open what has faded out there.
    private func hold(_ height: CGFloat, unseen: CGFloat, edge: Edge) -> some View {
        Color.clear
            .frame(height: max(0, height))
            .allowsHitTesting(false)
            .overlay(alignment: edge == .top ? .top : .bottom) {
                Color.clear
                    .frame(height: max(0, unseen))
                    .contentShape(Rectangle())
                    .onTapGesture {}
            }
            .accessibilityHidden(true)
    }
}

/// The part of a page that is seen.
private struct PortalPageSight: View {
    let insets: PortalPageInsets

    var body: some View {
        GeometryReader { page in
            let safe = page.safeAreaInsets, bottom = insets.bottomFade
            VStack(spacing: 0) {
                Color.clear.frame(height: max(0, safe.top + insets.top - insets.topFade))
                LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom).frame(height: insets.topFade)
                Rectangle()
                LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom)
                    .frame(height: bottom.upperBound - bottom.lowerBound)
                Color.clear.frame(height: max(0, safe.bottom + bottom.lowerBound))
            }
            // The whole screen. `ignoresSafeArea` ends somewhat above it while a keyboard is up.
            .frame(
                width: page.size.width + safe.leading + safe.trailing, height: page.size.height + safe.top + safe.bottom
            )
            .offset(x: -safe.leading, y: -safe.top)
        }
    }
}

// MARK: - Batch bar

struct PortalBatchBar: View {
    let batch: PortalBatch
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 0) {
            VStack(spacing: 1) {
                Text(batch.selection.count, format: .number)
                    .portalFont(.title2, weight: .medium)
                    .monospacedDigit()
                    .contentTransition(reduceMotion ? .opacity : .numericText(value: Double(batch.selection.count)))
                    .animation(PortalMotion.tap.animation(reduceMotion), value: batch.selection.count)
                    .frame(height: 24)
                Text("Selected")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(PortalTheme.ink2)
            }
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .combine)
            ForEach(batch.items) { item in
                Button {
                    PortalHaptics.selection()
                    item.run()
                } label: {
                    VStack(spacing: 3) {
                        ZStack {
                            if item.isBusy {
                                ProgressView().controlSize(.small).transition(.opacity)
                            } else {
                                PortalIcon(item.glyph, size: .md).transition(.opacity)
                            }
                        }
                        .frame(height: 24)
                        Text(item.title).font(.caption2.weight(.semibold))
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .contentShape(Rectangle())
                }
                .buttonStyle(PortalPressStyle(scale: 0.92))
                .foregroundStyle(item.isDestructive ? PortalTheme.danger : PortalTheme.ink)
                .opacity(item.isEnabled ? 1 : 0.3)
                .disabled(!item.isEnabled || item.isBusy)
                .accessibilityIdentifier(item.id)
            }
        }
        .foregroundStyle(PortalTheme.ink)
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .padding(.horizontal, PortalSpacing.xs)
        .animation(PortalMotion.tap.animation(reduceMotion), value: batch)
    }
}
