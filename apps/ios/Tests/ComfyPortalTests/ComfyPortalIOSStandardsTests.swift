import XCTest
import UIKit
import SwiftUI
@testable import ComfyPortal

@MainActor
final class ComfyPortalIOSStandardsTests: XCTestCase {
    func testAppAccentIsTheInkOfTheAppInEveryAppearance() throws {
        // One signal colour only works while nothing else in the app is coloured.
        let asset = try XCTUnwrap(UIColor(named: "AccentColor"))
        for style in [UIUserInterfaceStyle.light, .dark] {
            for contrast in [UIAccessibilityContrast.normal, .high] {
                let traits = UITraitCollection { traits in
                    traits.userInterfaceStyle = style
                    traits.accessibilityContrast = contrast
                }
                func rgb(_ color: UIColor) -> [Int] {
                    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
                    XCTAssertTrue(color.resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: &a))
                    XCTAssertEqual(a, 1)
                    return [r, g, b].map { Int(($0 * 255).rounded()) }
                }
                XCTAssertEqual(rgb(asset), rgb(PortalTheme.inkUIColor))
            }
        }
    }

    func testFieldExampleTextKeepsContrastOnCardsAndPlainPages() {
        for style in [UIUserInterfaceStyle.light, .dark] {
            for contrast in [UIAccessibilityContrast.normal, .high] {
                let traits = UITraitCollection { values in
                    values.userInterfaceStyle = style
                    values.accessibilityContrast = contrast
                }
                func composite(_ color: Color, over base: [CGFloat] = [0, 0, 0]) -> [CGFloat] {
                    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, alpha: CGFloat = 0
                    XCTAssertTrue(UIColor(color).resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: &alpha))
                    return zip([r, g, b], base).map { $0 * alpha + $1 * (1 - alpha) }
                }
                func luminance(_ rgb: [CGFloat]) -> CGFloat {
                    let c = rgb.map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
                    return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722
                }
                let ground = composite(PortalTheme.canvas)
                for surface in [ground, composite(PortalTheme.plate, over: ground), composite(PortalTheme.sheet)] {
                    let box = composite(PortalTheme.fill, over: surface)
                    let text = composite(PortalTheme.ink2, over: box)
                    let a = luminance(box), b = luminance(text)
                    XCTAssertGreaterThanOrEqual((max(a, b) + 0.05) / (min(a, b) + 0.05), 4.5)
                }
            }
        }
    }

    func testRowsGrowForLongDetailsAndLargeTypeWithoutWideningThePage() {
        func size(_ text: String, type: DynamicTypeSize = .large) -> CGSize {
            let row = PortalListRow(glyph: .provider, title: "AI Provider", detail: text)
                .dynamicTypeSize(type)
                .fixedSize(horizontal: false, vertical: true)
                .frame(width: 292)
            return UIHostingController(rootView: row).sizeThatFits(in: CGSize(width: 292, height: 1200))
        }
        let short = size("Qwen 32B")
        let longName = "A long model name that must move under its title while keeping its own readable lines"
        let long = size(longName)
        let accessible = size(longName, type: .accessibility2)
        XCTAssertGreaterThanOrEqual(short.height, PortalTheme.minTouchTarget)
        XCTAssertGreaterThan(long.height, short.height)
        XCTAssertGreaterThan(accessible.height, long.height)
        XCTAssertEqual(long.width, short.width, accuracy: 1)
        XCTAssertEqual(accessible.width, short.width, accuracy: 1)
    }

    func testCompactActionsKeepAFullTouchTargetAndAllowLargeTitlesToWrap() {
        func measure(_ variant: PortalButton.Variant, _ size: PortalButton.Size, type: DynamicTypeSize) -> CGSize {
            let button = PortalButton(title: "Apply", variant: variant, size: size, fullWidth: false) {}
                .dynamicTypeSize(type)
            return UIHostingController(rootView: button).sizeThatFits(in: CGSize(width: 205, height: 600))
        }
        for variant: PortalButton.Variant in [.primary, .secondary, .plain] {
            for size: PortalButton.Size in [.small, .medium, .large] {
                let button = measure(variant, size, type: .large)
                XCTAssertGreaterThanOrEqual(button.width, PortalTheme.minTouchTarget, "\(variant) \(size)")
                XCTAssertGreaterThanOrEqual(button.height, PortalTheme.minTouchTarget, "\(variant) \(size)")
            }
        }
        let accessible = PortalButton(title: "Show All Media", size: .large, fullWidth: false) {}
            .dynamicTypeSize(.accessibility5)
        let measured = UIHostingController(rootView: accessible).sizeThatFits(in: CGSize(width: 264, height: 600))
        XCTAssertLessThanOrEqual(measured.width, 265)
        XCTAssertGreaterThan(measured.height, 50)
    }

    /// A row is as tall as its longest cell, and no cell reaches into the next row.
    func testAgentTableRowsGrowWithWrappedCells() {
        let cells = [
            "项目", "值", "GPU", "NVIDIA RTX PRO 6000 Blackwell Server Edition (cudaMallocAsync)",
            "显存", "94.97 GB 总 / 0.55 GB 已用（几乎全空），没有其他客户端占用这台机器", "队列", "空闲"
        ]
        final class Frames { var all: [Int: CGRect] = [:] }
        for (room, columns, fits) in [(361.0, 2, true), (240, 2, true), (361, 4, true), (900, 2, false)] {
            let frames = Frames(), rows = cells.count / columns
            let table = AgentTableLayout(columns: columns, fits: fits) {
                ForEach(cells.indices, id: \.self) { index in
                    Text(cells[index]).fixedSize(horizontal: false, vertical: true)
                        .onGeometryChange(for: CGRect.self) { $0.frame(in: .named("table")) } action: { frames.all[index] = $0 }
                }
                ForEach(1..<rows, id: \.self) { _ in PortalHairline() }
            }
            .coordinateSpace(.named("table"))
            let window = UIWindow(frame: CGRect(x: 0, y: 0, width: room, height: 700))
            window.rootViewController = UIHostingController(rootView: table.frame(width: room, alignment: .leading))
            window.isHidden = false
            window.layoutIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.1))
            XCTAssertEqual(frames.all.count, cells.count)
            for (index, frame) in frames.all {
                let whole = UIHostingController(rootView: Text(cells[index]))
                    .sizeThatFits(in: CGSize(width: frame.width + 0.5, height: 2000))
                XCTAssertGreaterThanOrEqual(frame.height, whole.height - 1, "\(room) \(cells[index])")
                for (other, next) in frames.all where other != index {
                    XCTAssertFalse(frame.insetBy(dx: 0.5, dy: 0.5).intersects(next.insetBy(dx: 0.5, dy: 0.5)), "\(room) \(cells[index]) / \(cells[other])")
                }
                if fits { XCTAssertLessThanOrEqual(frame.maxX, max(room, 4 * 96 + 3 * PortalSpacing.lg) + 0.5) }
            }
            window.isHidden = true
        }
    }

    func testEveryPortalGlyphHasDistinctToolbarArtwork() throws {
        // Check actual rendered templates to catch identical art under different names.
        var templates = [Data: PortalGlyph]()
        for glyph in PortalGlyph.allCases {
            let data = try XCTUnwrap(glyph.uiImage(.md).pngData())
            if let other = templates.updateValue(glyph, forKey: data) {
                XCTFail("\(glyph) duplicates \(other) in the toolbar")
            }
        }
        for glyph in PortalGlyph.allCases {
            for layer in PortalGlyphPaths.layers(for: glyph) {
                let bounds = SVGPathParser.parse(layer.d).boundingRect
                XCTAssertTrue(CGRect(x: 1, y: 1, width: 22, height: 22).contains(bounds), "\(glyph) \(bounds)")
            }
        }
        for glyph in [PortalGlyph.settings, .sliders] {
            let bounds = PortalGlyphPaths.layers(for: glyph).reduce(CGRect.null) {
                $0.union(SVGPathParser.parse($1.d).boundingRect)
            }
            XCTAssertGreaterThan(bounds.width, 15)
            XCTAssertGreaterThan(bounds.height, 15)
            XCTAssertTrue(CGRect(x: 1, y: 1, width: 22, height: 22).contains(bounds))
        }
    }

    func testBackgroundTaskEndsExactlyOnceOnSuccessFailureAndExpiration() async {
        let original = PortalBackgroundTask.hooks
        defer { PortalBackgroundTask.hooks = original }

        var begunNames: [String] = []
        var endedIds: [UIBackgroundTaskIdentifier] = []
        var capturedExpiration: (@MainActor @Sendable () -> Void)? = nil
        var nextRaw = 100

        PortalBackgroundTask.hooks = .init(
            begin: { name, expiration in
                begunNames.append(name)
                capturedExpiration = expiration
                nextRaw += 1
                return UIBackgroundTaskIdentifier(rawValue: nextRaw)
            },
            end: { id in
                endedIds.append(id)
            }
        )

        // 1. Normal completion
        let result = await PortalBackgroundTask.withBackgroundTime(name: "submit") { 42 }
        XCTAssertEqual(result, 42)
        XCTAssertEqual(begunNames, ["submit"])
        XCTAssertEqual(endedIds.count, 1)

        // 2. Thrown error still ends background task
        enum SampleError: Error { case boom }
        do {
            _ = try await PortalBackgroundTask.withBackgroundTime(name: "download") {
                throw SampleError.boom
            }
            XCTFail("Expected throw")
        } catch {}
        XCTAssertEqual(begunNames, ["submit", "download"])
        XCTAssertEqual(endedIds.count, 2)

        // 3. Expiration handler firing before return must not double-end
        await PortalBackgroundTask.withBackgroundTime(name: "expire") {
            capturedExpiration?()
            await Task.yield()
        }
        XCTAssertEqual(endedIds.count, 3, "endBackgroundTask must be called once even when expiration fires")
    }

    func testHapticsDispatcherEmitsExpectedSemanticEvents() {
        var events: [String] = []
        PortalHaptics.testObserver = { events.append($0) }
        defer { PortalHaptics.testObserver = nil }

        PortalHaptics.selection()
        PortalHaptics.impact(.medium)
        PortalHaptics.success()
        PortalHaptics.warning()
        PortalHaptics.error()

        XCTAssertEqual(events, [
            "selection",
            "impact:\(UIImpactFeedbackGenerator.FeedbackStyle.medium.rawValue)",
            "success",
            "warning",
            "error"
        ])
    }

    // MARK: - Scroll-Safe Touch Delay, Delayed Press Feedback & Swipe Row Direction Guard

    func testDelayedPressStateSuppressesScrollCancelAndShowsAfterHoldThreshold() async {
        XCTAssertGreaterThanOrEqual(PortalScrollTouchPolicy.pressVisualDelaySeconds, 0.075)
        XCTAssertLessThanOrEqual(PortalScrollTouchPolicy.pressVisualDelaySeconds, 0.090)

        let state = PortalDelayedPressState(delaySeconds: 0.085)
        XCTAssertFalse(state.isVisuallyPressed)

        // 1) Scroll-cancelled short press (< 85ms): must NEVER enter visual pressed state
        state.update(isPressed: true)
        XCTAssertFalse(state.isVisuallyPressed, "Must not flash visually pressed at 0ms")
        try? await Task.sleep(nanoseconds: 30_000_000)
        XCTAssertFalse(state.isVisuallyPressed)
        state.update(isPressed: false)
        try? await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertFalse(state.isVisuallyPressed, "Cancelled press must never flicker after delay expires")

        // 2) Deliberate hold (>= 85ms): enters visual pressed state and clears immediately on release
        state.update(isPressed: true)
        try? await Task.sleep(nanoseconds: 120_000_000)
        XCTAssertTrue(state.isVisuallyPressed, "Hold past delay threshold must show press feedback")
        state.update(isPressed: false)
        XCTAssertFalse(state.isVisuallyPressed, "Releasing must immediately clear press feedback")

        // 3) Mid-hold cancel() cancels pending press cleanly
        state.update(isPressed: true)
        state.cancel()
        try? await Task.sleep(nanoseconds: 110_000_000)
        XCTAssertFalse(state.isVisuallyPressed)
    }

    func testScrollTouchGuardConfiguresStandardScrollViewsAndExcludesZoomTextAndPaging() {
        PortalScrollTouchGuard.install()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))

        // Standard SwiftUI-like UIScrollView starting with delaysContentTouches = false
        let listScroll = UIScrollView(frame: window.bounds)
        listScroll.delaysContentTouches = false
        listScroll.canCancelContentTouches = false
        XCTAssertTrue(PortalScrollTouchPolicy.shouldDelayContentTouches(for: listScroll))
        window.addSubview(listScroll)
        XCTAssertTrue(listScroll.delaysContentTouches, "Mounted scroll views must delay content touches")
        XCTAssertTrue(listScroll.canCancelContentTouches, "Mounted scroll views must allow cancelling content touches")

        // Full-screen zoomable image canvas must NOT delay touches (preserves 0ms double-tap & pinch)
        let zoomCanvas = ViewerPageView(frame: window.bounds)
        zoomCanvas.minimumZoomScale = 1.0
        zoomCanvas.maximumZoomScale = 4.0
        zoomCanvas.delaysContentTouches = true
        XCTAssertFalse(PortalScrollTouchPolicy.shouldDelayContentTouches(for: zoomCanvas))
        window.addSubview(zoomCanvas)
        XCTAssertFalse(zoomCanvas.delaysContentTouches)
        XCTAssertTrue(zoomCanvas.canCancelContentTouches)

        // UITextView, paging TabView scroll view, and generic zoomable scroll views must be excluded
        let textView = UITextView(frame: CGRect(x: 0, y: 0, width: 300, height: 100))
        XCTAssertFalse(PortalScrollTouchPolicy.shouldDelayContentTouches(for: textView))

        let pagingScroll = UIScrollView(frame: window.bounds)
        pagingScroll.isPagingEnabled = true
        XCTAssertFalse(PortalScrollTouchPolicy.shouldDelayContentTouches(for: pagingScroll))

        let zoomableScroll = UIScrollView(frame: window.bounds)
        zoomableScroll.minimumZoomScale = 1.0
        zoomableScroll.maximumZoomScale = 3.0
        XCTAssertFalse(PortalScrollTouchPolicy.shouldDelayContentTouches(for: zoomableScroll))
    }
}
