import SwiftUI

// MARK: - Bringing a row into view
// SwiftUI keeps the last `scrollTo` and may carry it out again when the page is laid out anew, for one when a
// sheet opens. That time it does not stop at the ends of the content: a first row that cannot reach the middle
// pulls the whole page down after it. So a page that came to rest at its top is told to stay at its top.

@MainActor
final class PortalScrollRest {
    fileprivate(set) var isAtTop = true
    private var settling: Task<Void, Never>?

    /// `top` is the first thing on the page.
    func bring<ID: Hashable, Top: Hashable>(_ id: ID, to anchor: UnitPoint, top: Top, with proxy: ScrollViewProxy) {
        proxy.scrollTo(id, anchor: anchor)
        settling?.cancel()
        settling = Task { @MainActor [weak self] in
            // The page has to be laid out where it went.
            try? await Task.sleep(for: .milliseconds(50))
            guard !Task.isCancelled, self?.isAtTop == true else { return }
            proxy.scrollTo(top, anchor: .top)
        }
    }
}

extension View {
    /// For the scroll view that `rest` moves.
    func portalScrollRest(_ rest: PortalScrollRest) -> some View {
        onScrollGeometryChange(for: Bool.self) { geometry in
            geometry.contentOffset.y + geometry.contentInsets.top < 0.5
        } action: { _, isAtTop in
            rest.isAtTop = isAtTop
        }
    }
}
