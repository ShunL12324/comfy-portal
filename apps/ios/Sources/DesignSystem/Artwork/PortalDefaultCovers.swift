import ImageIO
import SwiftUI
import UIKit

// MARK: - Default covers
// Paired paper prints. A workflow's kind shifts its starting point in the collection, but every kind
// can use the entire set so a library of similar graphs still has distinguishable thumbnails.
enum PortalDefaultCovers {
    enum Group: String, CaseIterable {
        case image
        case video
        case upscale
        case audio
        case general

        init(_ kind: PortalCoverKind) {
            switch kind {
            case .textToImage, .imageToImage: self = .image
            case .video: self = .video
            case .upscale: self = .upscale
            case .audio: self = .audio
            case .unknown: self = .general
            }
        }
    }

    // Interleave cool and warm inks, including across groups. Consecutive IDs
    // alternate between even and odd slots in this twelve-print collection.
    private static let prints: [(Group, Int)] = [
        (.image, 1), (.image, 2), (.image, 3), (.video, 1),
        (.audio, 2), (.upscale, 1), (.general, 1), (.general, 2),
        (.upscale, 2), (.image, 4), (.audio, 1), (.video, 2)
    ]

    private static let files: [String: URL] = {
        var result: [String: URL] = [:]
        for (group, number) in prints {
            for dark in [true, false] {
                let name = fileName(group: group, number: number, dark: dark)
                result[name] = bundleURL(named: name)
            }
        }
        return result
    }()

    private static let collection = prints.filter { group, number in
        [true, false].allSatisfy { dark in
            files[fileName(group: group, number: number, dark: dark)] != nil
        }
    }

    static func fileName(group: Group, number: Int, dark: Bool) -> String {
        String(format: "%@-%02d-%@", group.rawValue, number, dark ? "dark" : "light")
    }

    /// Renaming a workflow or changing the order of the list preserves the print.
    static func name(seed: String, kind: PortalCoverKind, dark: Bool) -> String? {
        guard !collection.isEmpty else { return nil }
        let group = Group(kind)
        let start = collection.firstIndex { $0.0 == group } ?? 0
        let offset = Int(stableHash(seed) % UInt64(collection.count))
        let index = (start + offset) % collection.count
        let (family, variant) = collection[index]
        return fileName(group: family, number: variant, dark: dark)
    }

    static func url(seed: String, kind: PortalCoverKind, dark: Bool) -> URL? {
        guard let name = name(seed: seed, kind: kind, dark: dark) else { return nil }
        return files[name]
    }

    /// One particular print.
    static func url(_ group: Group, number: Int, dark: Bool) -> URL? {
        files[fileName(group: group, number: number, dark: dark)]
    }

    private static func bundleURL(named name: String) -> URL? {
        Bundle.main.url(forResource: name, withExtension: "jpg")
            ?? Bundle.main.url(forResource: name, withExtension: "jpg", subdirectory: "DefaultCovers")
    }

    /// FNV-1a, 64-bit.
    static func stableHash(_ text: String) -> UInt64 {
        var hash: UInt64 = 0xcbf2_9ce4_8422_2325
        for byte in text.utf8 {
            hash ^= UInt64(byte)
            hash = hash &* 0x0000_0100_0000_01b3
        }
        return hash
    }
}
