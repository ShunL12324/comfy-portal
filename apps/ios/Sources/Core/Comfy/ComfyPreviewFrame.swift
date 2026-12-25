import Observation
import UIKit

/// A binary message from the server while it samples. Every one shows that work goes on. Some carry a picture
/// of the latent: only servers with previews switched on send those.
struct ComfyPreviewFrame: Equatable {
    let byteCount: Int
    /// JPEG or PNG data, without the header in front of it.
    let image: Data?

    init(_ data: Data) {
        byteCount = data.count
        image = Self.picture(in: data)
    }

    private static let largest = 8 << 20
    private static let signatures: [[UInt8]] = [[0xFF, 0xD8, 0xFF], [0x89, 0x50, 0x4E, 0x47]]

    /// The first four bytes name the message: 1 is a picture, 4 is a picture behind a block of metadata.
    /// Video nodes put a few fields of their own in front of the picture, so it is found by its signature.
    private static func picture(in data: Data) -> Data? {
        guard data.count <= largest, let kind = number(in: data, at: 0) else { return nil }
        let start: Int
        switch kind {
        case 1:
            start = 4
        case 4:
            guard let length = number(in: data, at: 4), length < data.count - 8 else { return nil }
            start = 8 + length
        default:
            return nil
        }
        let body = data.dropFirst(start)
        for offset in 0..<min(48, body.count) {
            let rest = body.dropFirst(offset)
            if signatures.contains(where: rest.starts(with:)) { return Data(rest) }
        }
        return nil
    }

    private static func number(in data: Data, at offset: Int) -> Int? {
        guard data.count >= offset + 4 else { return nil }
        return data.dropFirst(offset).prefix(4).reduce(0) { $0 << 8 | Int($1) }
    }
}

/// What each run looks like right now. Only the picture that shows it reads this, so a frame redraws nothing else.
@MainActor
@Observable
final class GenerationPreviews {
    private(set) var images: [String: UIImage] = [:]
    @ObservationIgnored private var decoding: Set<String> = []

    /// Decodes away from the main thread. A frame that arrives in the meantime is skipped, the next one is newer.
    func receive(_ data: Data, for job: String) {
        guard decoding.insert(job).inserted else { return }
        Task {
            let image = await Task.detached(priority: .userInitiated) {
                UIImage(data: data)?.preparingForDisplay()
            }.value
            // Cleared in the meantime: the run is over.
            guard decoding.remove(job) != nil, let image else { return }
            images[job] = image
        }
    }

    func clear(_ job: String) {
        decoding.remove(job)
        if images[job] != nil { images[job] = nil }
    }
}
