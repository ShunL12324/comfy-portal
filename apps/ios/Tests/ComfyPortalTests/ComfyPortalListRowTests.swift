import SwiftUI
import XCTest
@testable import ComfyPortal

/// Rows that can be pulled aside sit on a container of the system. It must not show: behind a row lies the
/// sheet, or the light of the page.
@MainActor
final class ComfyPortalListRowTests: XCTestCase {
    private func pixel(_ view: some View, at point: CGPoint, style: UIUserInterfaceStyle) async throws -> [Int] {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 300, height: 400)
        window.overrideUserInterfaceStyle = style
        window.rootViewController = UIHostingController(rootView: view.ignoresSafeArea())
        window.isHidden = false
        defer { window.isHidden = true }
        for _ in 0..<12 { try await Task.sleep(for: .milliseconds(50)) }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.preferredRange = .standard
        let image = UIGraphicsImageRenderer(size: window.bounds.size, format: format).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        var bytes = [UInt8](repeating: 0, count: 4)
        let context = try XCTUnwrap(CGContext(
            data: &bytes, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ))
        let cg = try XCTUnwrap(image.cgImage)
        context.draw(cg, in: CGRect(x: -point.x, y: point.y - CGFloat(cg.height) + 1, width: CGFloat(cg.width), height: CGFloat(cg.height)))
        return bytes.prefix(3).map(Int.init)
    }

    private func list(swipes: Bool) -> some View {
        List {
            ForEach(0..<3, id: \.self) { _ in
                Color.clear
                    .frame(height: 60)
                    .swipeActions(edge: .trailing) { if swipes { Button("Delete") {} } }
                    .portalPlainRow()
            }
        }
        .portalPlainList()
        .background(Color(red: 0, green: 0.5, blue: 1))
    }

    func testTheGroundOfThePageShowsThroughRowsThatSwipe() async throws {
        for style in [UIUserInterfaceStyle.light, .dark] {
            let still = try await pixel(list(swipes: false), at: CGPoint(x: 150, y: 90), style: style)
            let swiping = try await pixel(list(swipes: true), at: CGPoint(x: 150, y: 90), style: style)
            XCTAssertEqual(still, swiping, "style \(style.rawValue)")
            XCTAssertLessThan(swiping[0], 40, "style \(style.rawValue): \(swiping)")
            XCTAssertGreaterThan(swiping[2], 200, "style \(style.rawValue): \(swiping)")
        }
    }
}
