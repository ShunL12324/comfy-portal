import SwiftUI
import XCTest
@testable import ComfyPortal

@MainActor
final class ComfyPortalLiftTests: XCTestCase {
    /// Stands where the system puts its own: in the scroll view, over the view that was lifted.
    private final class PlatterView: UIView {}

    @Observable
    final class Size { var height: CGFloat = 100 }

    private struct Page: View {
        let size: Size

        var body: some View {
            ScrollView {
                VStack(spacing: 0) {
                    Color.red.frame(height: size.height).dropsLiftOnResize()
                    Color.blue.frame(height: 100).dropsLiftOnResize()
                }
            }
        }
    }

    func testAStandInGoesOnceItsViewChangesHeight() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene), size = Size()
        defer { window.isHidden = true }
        window.rootViewController = UIHostingController(rootView: Page(size: size))
        window.makeKeyAndVisible()
        wait(in: window)
        func find(in view: UIView) -> UIScrollView? { (view as? UIScrollView) ?? view.subviews.lazy.compactMap(find).first }
        let scroll = try XCTUnwrap(find(in: window))
        func lift(at y: CGFloat) -> UIView {
            let holder = UIView(frame: CGRect(x: 0, y: y, width: scroll.bounds.width, height: 100))
            holder.addSubview(PlatterView(frame: holder.bounds))
            scroll.addSubview(holder)
            return holder
        }
        let own = lift(at: 0), other = lift(at: 100), plain = UIView(frame: own.frame)
        scroll.addSubview(plain)
        wait(in: window)
        XCTAssertNotNil(own.superview, "a lifted view that keeps its height stays lifted")

        size.height = 120
        wait(in: window)
        XCTAssertNil(own.superview, "it would cut off what opens in the view")
        XCTAssertNotNil(other.superview, "another view is lifted")
        XCTAssertNotNil(plain.superview, "not a stand-in")
    }

    private func wait(in window: UIWindow) {
        window.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
    }
}
