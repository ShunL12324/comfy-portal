import CoreGraphics
import ImageIO
import XCTest
@testable import ComfyPortal

/// Default cover pick and the Home glow tone.
final class ComfyPortalDefaultCoverTests: XCTestCase {
    // MARK: Cover pick

    func testGroupFollowsWorkflowKind() {
        XCTAssertEqual(PortalDefaultCovers.Group(.textToImage), .image)
        XCTAssertEqual(PortalDefaultCovers.Group(.imageToImage), .image)
        XCTAssertEqual(PortalDefaultCovers.Group(.video), .video)
        XCTAssertEqual(PortalDefaultCovers.Group(.upscale), .upscale)
        XCTAssertEqual(PortalDefaultCovers.Group(.audio), .audio)
        XCTAssertEqual(PortalDefaultCovers.Group(.unknown), .general)
    }

    func testSameWorkflowAlwaysGetsTheSamePicture() {
        let a = PortalDefaultCovers.name(seed: "wf-123", kind: .textToImage, dark: true)
        let b = PortalDefaultCovers.name(seed: "wf-123", kind: .textToImage, dark: true)
        XCTAssertEqual(a, b)
        XCTAssertNotNil(a)
    }

    func testDarkAndLightAreTwinsOfOnePicture() {
        let dark = PortalDefaultCovers.name(seed: "wf-9", kind: .video, dark: true)
        let light = PortalDefaultCovers.name(seed: "wf-9", kind: .video, dark: false)
        XCTAssertEqual(dark?.replacingOccurrences(of: "-dark", with: ""), light?.replacingOccurrences(of: "-light", with: ""))
        XCTAssertTrue(dark?.hasSuffix("-dark") == true)
        XCTAssertTrue(light?.hasSuffix("-light") == true)
    }

    func testAllPrintsAreAvailableToEveryWorkflowKind() throws {
        for kind in PortalCoverKind.allCases {
            let names = try Set((0..<240).map { index in
                try XCTUnwrap(PortalDefaultCovers.name(seed: "workflow-\(index)", kind: kind, dark: false))
            })
            XCTAssertEqual(names.count, 12, "Check the light and dark resource pairs for \(kind)")
        }
    }

    func testEachBundledLightAndDarkPairDecodesAtTheSameSize() throws {
        var checked = Set<URL>()
        for index in 0..<240 {
            let seed = "workflow-\(index)"
            let light = try XCTUnwrap(PortalDefaultCovers.url(seed: seed, kind: .textToImage, dark: false))
            guard checked.insert(light).inserted else { continue }
            let dark = try XCTUnwrap(PortalDefaultCovers.url(seed: seed, kind: .textToImage, dark: true))
            XCTAssertEqual(light.lastPathComponent.replacingOccurrences(of: "-light.", with: "-dark."), dark.lastPathComponent)
            func size(_ url: URL) throws -> CGSize {
                let source = try XCTUnwrap(CGImageSourceCreateWithURL(url as CFURL, nil))
                let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
                return CGSize(width: image.width, height: image.height)
            }
            let daylight = try size(light)
            XCTAssertEqual(daylight, try size(dark))
            XCTAssertGreaterThan(daylight.width, 0)
            XCTAssertGreaterThan(daylight.height, 0)
        }
        XCTAssertEqual(checked.count, 12)
    }

    func testFileNameFormat() {
        XCTAssertEqual(PortalDefaultCovers.fileName(group: .upscale, number: 2, dark: false), "upscale-02-light")
    }

    // MARK: Light

    /// Grey canvas with an optional coloured patch (fraction of the area, top-left).
    private func image(grey: CGFloat, patch: (r: CGFloat, g: CGFloat, b: CGFloat)?, patchFraction: CGFloat) -> CGImage {
        let size = 64
        let ctx = CGContext(
            data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: size * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )!
        ctx.setFillColor(CGColor(red: grey, green: grey, blue: grey, alpha: 1))
        ctx.fill(CGRect(x: 0, y: 0, width: size, height: size))
        if let patch {
            let side = CGFloat(size) * patchFraction.squareRoot()
            ctx.setFillColor(CGColor(red: patch.r, green: patch.g, blue: patch.b, alpha: 1))
            ctx.fill(CGRect(x: 0, y: 0, width: side, height: side))
        }
        return ctx.makeImage()!
    }

    private func palette(_ image: CGImage) throws -> PortalPalette { try XCTUnwrap(PortalPalette(image: image)) }

    private func degrees(_ tone: PortalLab) -> Double {
        let angle = atan2(tone.b, tone.a) * 180 / .pi
        return angle < 0 ? angle + 360 : angle
    }

    func testAGreyPictureGivesGreyLight() throws {
        let light = try palette(image(grey: 0.35, patch: nil, patchFraction: 0))
        XCTAssertEqual(light.tones.count, 4)
        for tone in light.room(dark: true) + light.room(dark: false) { XCTAssertLessThan(tone.chroma, 0.02) }
    }

    func testASmallColourfulFocusLeadsOverALargeGreyField() throws {
        let small = try palette(image(grey: 0.2, patch: (0.72, 0.42, 0.24), patchFraction: 0.06))
        XCTAssertTrue(small.tones.contains { $0.chroma > 0.05 }, "Even a small window gets a voice")
        let light = try palette(image(grey: 0.2, patch: (0.72, 0.42, 0.24), patchFraction: 0.25))
        let lead = try XCTUnwrap(light.tones.first)
        XCTAssertGreaterThan(lead.chroma, 0.05)
        XCTAssertGreaterThan(degrees(lead), 30)
        XCTAssertLessThan(degrees(lead), 80)
    }

    func testTheRoomKeepsTheHueAndCapsTheColour() throws {
        let light = try palette(image(grey: 0.5, patch: (0.0, 0.3, 1.0), patchFraction: 0.5))
        for dark in [true, false] {
            let room = light.room(dark: dark)
            let lead = try XCTUnwrap(room.first)
            XCTAssertLessThanOrEqual(lead.chroma, (dark ? 0.118 : 0.092) + 0.0001)
            XCTAssertGreaterThan(degrees(lead), 230)
            XCTAssertLessThan(degrees(lead), 290)
            XCTAssertEqual(lead.l, dark ? 0.46 : 0.835, accuracy: 0.0001)
        }
    }

    /// A result of another shape hangs on its own colours, each where the picture has it.
    func testTheWallHasEachColourWhereThePictureHasIt() throws {
        // The patch covers the quarter at the lower left.
        let light = try palette(image(grey: 0.2, patch: (0.0, 0.3, 1.0), patchFraction: 0.25))
        XCTAssertEqual(light.field.count, PortalPalette.side * PortalPalette.side)
        for (index, patch) in light.field.enumerated() {
            if index % 4 < 2 && index / 4 >= 2 {
                XCTAssertGreaterThan(patch.chroma, 0.12)
            } else {
                XCTAssertLessThan(patch.chroma, 0.06)
            }
        }
        // Deep on graphite, pale on paper, and never louder than the picture.
        XCTAssertTrue(light.wall(dark: true).allSatisfy { $0.l < 0.52 && $0.chroma <= 0.1001 })
        XCTAssertTrue(light.wall(dark: false).allSatisfy { $0.l > 0.67 && $0.chroma <= 0.0701 })
        XCTAssertEqual(light.mixed(with: .neutral, 1).field, PortalPalette.neutral.field)
    }

    func testCaptionsAreShadedWithTheGroundOfThePictureItself() throws {
        // White text needs the shade dark enough in both appearances.
        let light = try palette(image(grey: 0.9, patch: nil, patchFraction: 0))
        for dark in [true, false] {
            var white: CGFloat = 0, alpha: CGFloat = 0
            light.shade(dark: dark).getWhite(&white, alpha: &alpha)
            XCTAssertLessThan(white, 0.32)
        }
        XCTAssertEqual(light.mixed(with: .neutral, 0), light)
        XCTAssertEqual(light.mixed(with: .neutral, 1).ground, PortalPalette.neutral.ground)
    }

}
