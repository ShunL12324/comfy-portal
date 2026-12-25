import CoreGraphics
import Foundation
import ImageIO
import UIKit

// MARK: - Light taken from a work
// The artwork is the only thing in the app that owns colour. Four tones are read from it in OKLab, a space
// where equal steps look equal, then set to the brightness of the room: pale on paper, deep on graphite.

struct PortalLab: Equatable, Sendable {
    var l: Double
    var a: Double
    var b: Double

    var chroma: Double { (a * a + b * b).squareRoot() }

    func mixed(with other: PortalLab, _ t: Double) -> PortalLab {
        PortalLab(l: l + (other.l - l) * t, a: a + (other.a - a) * t, b: b + (other.b - b) * t)
    }

    init(l: Double, a: Double, b: Double) {
        self.l = l
        self.a = a
        self.b = b
    }

    /// From sRGB components in 0…1.
    init(red: Double, green: Double, blue: Double) {
        func linear(_ c: Double) -> Double { c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
        let r = linear(red), g = linear(green), bl = linear(blue)
        let long = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl)
        let medium = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl)
        let short = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl)
        l = 0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short
        a = 1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short
        b = 0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short
    }

    var uiColor: UIColor {
        let long = pow(l + 0.3963377774 * a + 0.2158037573 * b, 3)
        let medium = pow(l - 0.1055613458 * a - 0.0638541728 * b, 3)
        let short = pow(l - 0.0894841775 * a - 1.291485548 * b, 3)
        func encoded(_ c: Double) -> CGFloat {
            CGFloat(min(1, max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * pow(max(c, 0), 1 / 2.4) - 0.055)))
        }
        return UIColor(
            red: encoded(4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short),
            green: encoded(-1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short),
            blue: encoded(-0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short),
            alpha: 1
        )
    }
}

struct PortalPalette: Equatable, Sendable {
    /// Four tones, the most present and colourful first.
    let tones: [PortalLab]
    /// The colour of the ground at the foot of the picture. Captions are shaded with it, not with black.
    let ground: PortalLab
    /// The picture in `side` × `side` soft patches, top left first.
    let field: [PortalLab]
    static let side = 4

    static let neutral = PortalPalette(
        tones: Array(repeating: PortalLab(l: 0.6, a: 0, b: 0), count: 4), ground: PortalLab(l: 0.4, a: 0, b: 0),
        field: Array(repeating: PortalLab(l: 0.5, a: 0, b: 0), count: side * side)
    )

    /// Keep the hue of the work, set the lightness for the room.
    func room(dark: Bool) -> [PortalLab] {
        let lightness = dark ? [0.46, 0.40, 0.36, 0.33] : [0.835, 0.865, 0.885, 0.90]
        return tones.enumerated().map { index, tone in
            var tone = tone
            if dark && index > 1 {
                tone.a = tone.a + (tones[0].a - tone.a) * 0.5
                tone.b = tone.b + (tones[0].b - tone.b) * 0.5
            }
            let chroma = max(tone.chroma, 1e-4)
            let target = chroma < 0.018
                ? chroma
                : min(max(chroma * (dark ? 1 : 0.92) + (dark ? 0.012 : 0.016), 0), dark ? 0.118 : 0.092)
            return PortalLab(l: lightness[index], a: tone.a / chroma * target, b: tone.b / chroma * target)
        }
    }

    func mixed(with other: PortalPalette, _ t: Double) -> PortalPalette {
        PortalPalette(
            tones: zip(tones, other.tones).map { $0.mixed(with: $1, t) }, ground: ground.mixed(with: other.ground, t),
            field: zip(field, other.field).map { $0.mixed(with: $1, t) }
        )
    }

    /// The shade under a caption, in the picture's own ground colour.
    func shade(dark: Bool) -> UIColor {
        let chroma = max(ground.chroma, 1e-4), kept = min(chroma, 0.05)
        return PortalLab(l: dark ? 0.2 : 0.36, a: ground.a / chroma * kept, b: ground.b / chroma * kept).uiColor
    }

    /// A room so dark that only the picture gives light, with a trace of its colour.
    var night: UIColor {
        let tone = tones[0], chroma = max(tone.chroma, 1e-4), kept = min(chroma * 0.5, 0.028)
        return PortalLab(l: 0.155, a: tone.a / chroma * kept, b: tone.b / chroma * kept).uiColor
    }

    /// What a picture hangs on: its own colours where it has them, quieter than the picture itself.
    func wall(dark: Bool) -> [PortalLab] {
        field.map { patch in
            let chroma = max(patch.chroma, 1e-4), kept = min(chroma * (dark ? 0.9 : 0.62), dark ? 0.1 : 0.07)
            return PortalLab(
                l: dark ? 0.17 + 0.34 * patch.l : 0.68 + 0.25 * patch.l,
                a: patch.a / chroma * kept, b: patch.b / chroma * kept
            )
        }
    }

    // MARK: Reading a picture

    private static let columns = 28
    private static let rows = 35

    init(tones: [PortalLab], ground: PortalLab, field: [PortalLab]) {
        self.tones = tones
        self.ground = ground
        self.field = field
    }

    init?(image: CGImage) {
        let columns = Self.columns, rows = Self.rows
        var bytes = [UInt8](repeating: 0, count: columns * rows * 4)
        let drawn = bytes.withUnsafeMutableBytes { buffer -> Bool in
            guard let space = CGColorSpace(name: CGColorSpace.sRGB), let context = CGContext(
                data: buffer.baseAddress, width: columns, height: rows, bitsPerComponent: 8, bytesPerRow: columns * 4,
                space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            ) else { return false }
            context.interpolationQuality = .medium
            context.draw(image, in: CGRect(x: 0, y: 0, width: columns, height: rows))
            return true
        }
        guard drawn else { return nil }
        let pixels = stride(from: 0, to: bytes.count, by: 4).map { i in
            PortalLab(
                red: Double(bytes[i]) / 255, green: Double(bytes[i + 1]) / 255, blue: Double(bytes[i + 2]) / 255
            )
        }
        tones = Self.cluster(pixels)
        // Rows are stored top first. The caption sits on the last third.
        ground = Self.mean(pixels.suffix(columns * rows / 3))
        let side = Self.side
        field = (0..<side * side).map { patch in
            let across = patch % side * columns / side..<(patch % side + 1) * columns / side
            let down = patch / side * rows / side..<(patch / side + 1) * rows / side
            return Self.mean(down.flatMap { row in pixels[row * columns + across.lowerBound..<row * columns + across.upperBound] })
        }
    }

    private static func mean(_ pixels: some Collection<PortalLab>) -> PortalLab {
        let count = Double(max(pixels.count, 1))
        return PortalLab(
            l: pixels.reduce(0) { $0 + $1.l } / count,
            a: pixels.reduce(0) { $0 + $1.a } / count,
            b: pixels.reduce(0) { $0 + $1.b } / count
        )
    }

    /// A small k-means seeded far apart, so a small bright window still gets a voice.
    private static func cluster(_ pixels: [PortalLab]) -> [PortalLab] {
        guard let first = pixels.first else { return neutral.tones }
        func distance(_ p: PortalLab, _ q: PortalLab, _ light: Double, _ hue: Double) -> Double {
            let l = p.l - q.l, a = p.a - q.a, b = p.b - q.b
            return l * l * light + (a * a + b * b) * hue
        }
        var centres = [first]
        while centres.count < 5 {
            let next = pixels.max { p, q in
                (centres.map { distance(p, $0, 0.5, 6) }.min() ?? 0) < (centres.map { distance(q, $0, 0.5, 6) }.min() ?? 0)
            }
            centres.append(next ?? first)
        }
        var counts = [Int](repeating: 0, count: centres.count)
        for _ in 0..<8 {
            var sums = [PortalLab](repeating: PortalLab(l: 0, a: 0, b: 0), count: centres.count)
            counts = [Int](repeating: 0, count: centres.count)
            for pixel in pixels {
                var best = 0, bestDistance = Double.infinity
                for (index, centre) in centres.enumerated() {
                    let d = distance(pixel, centre, 0.6, 5)
                    if d < bestDistance { bestDistance = d; best = index }
                }
                sums[best].l += pixel.l
                sums[best].a += pixel.a
                sums[best].b += pixel.b
                counts[best] += 1
            }
            for index in centres.indices where counts[index] > 0 {
                let n = Double(counts[index])
                centres[index] = PortalLab(l: sums[index].l / n, a: sums[index].a / n, b: sums[index].b / n)
            }
        }
        var ranked = zip(centres, counts).filter { $0.1 > 6 }
            .sorted { Double($0.1) * (0.25 + $0.0.chroma * 9) > Double($1.1) * (0.25 + $1.0.chroma * 9) }
            .map(\.0)
        if ranked.isEmpty { ranked = [centres[0]] }
        while ranked.count < 4 { ranked.append(ranked[ranked.count - 1]) }
        return Array(ranked.prefix(4))
    }

    // MARK: Cache

    private final class Box {
        let palette: PortalPalette
        init(_ palette: PortalPalette) { self.palette = palette }
    }

    private static let cache = NSCache<NSString, Box>()

    private static func key(_ url: URL) -> NSString {
        "\(url.path)#\(PortalImageCache.fileStamp(forPath: url.path) ?? "0")" as NSString
    }

    static func cached(for url: URL) -> PortalPalette? {
        cache.object(forKey: key(url))?.palette
    }

    /// Reads any cover or result. A video is read from its poster frame. Nil when nothing can be decoded.
    static func of(_ url: URL) async -> PortalPalette? {
        let key = key(url)
        if let hit = cache.object(forKey: key) { return hit.palette }
        let picture: URL
        if PortalVideoCover.isVideo(url) {
            guard let poster = await PortalVideoPoster.poster(for: url) else { return nil }
            picture = poster
        } else {
            picture = url
        }
        let palette = await Task.detached(priority: .userInitiated) { () -> PortalPalette? in
            guard let source = CGImageSourceCreateWithURL(picture as CFURL, nil),
                  let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                      kCGImageSourceCreateThumbnailFromImageAlways: true,
                      kCGImageSourceThumbnailMaxPixelSize: 64,
                      kCGImageSourceCreateThumbnailWithTransform: true
                  ] as CFDictionary) else { return nil }
            return PortalPalette(image: image)
        }.value
        if let palette { cache.setObject(Box(palette), forKey: key) }
        return palette
    }
}
