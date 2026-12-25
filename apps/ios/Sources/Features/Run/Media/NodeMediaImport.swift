import ImageIO
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

extension NodeMediaKind {
    var acceptedFileTypes: [UTType] {
        switch self {
        case .image: [.image]
        case .video: [.movie, .video, .mpeg4Movie, .quickTimeMovie]
        case .audio: [.audio, .mp3, .wav, .mpeg4Audio]
        }
    }
}

/// Files from Gallery are borrowed. Picker copies belong to the uploader until a preview takes over.
struct NodeMediaFile: Sendable {
    let url: URL
    let name: String
    let mime: String
    let ownsTempFile: Bool

    init(url: URL, name: String, kind: NodeMediaKind, ownsTempFile: Bool = false) {
        self.url = url
        self.name = name
        let ext = (name as NSString).pathExtension
        mime = UTType(filenameExtension: ext.isEmpty ? url.pathExtension : ext)?.preferredMIMEType ?? kind.defaultMime
        self.ownsTempFile = ownsTempFile
    }

    func cleanup() {
        if ownsTempFile { Self.remove(staged: url) }
    }

    /// Deletes nothing but copies that were made for an upload.
    static func remove(staged url: URL) {
        guard url.isFileURL, url.lastPathComponent.hasPrefix(ComfyAPIClient.uploadStagingPrefix),
              url.deletingLastPathComponent().standardizedFileURL.path == FileManager.default.temporaryDirectory.standardizedFileURL.path
        else { return }
        try? FileManager.default.removeItem(at: url)
    }

    static func staged(_ data: Data, name: String, ext: String, kind: NodeMediaKind) throws -> Self {
        let url = temporaryURL(ext: ext)
        do {
            try data.write(to: url, options: .atomic)
            return Self(url: url, name: name, kind: kind, ownsTempFile: true)
        } catch {
            remove(staged: url)
            throw error
        }
    }

    private static func temporaryURL(ext: String) -> URL {
        FileManager.default.temporaryDirectory
            .appendingPathComponent("\(ComfyAPIClient.uploadStagingPrefix)\(UUID().uuidString).\(ext)")
    }

    static func importFile(_ source: URL, kind: NodeMediaKind) throws -> Self {
        let access = source.startAccessingSecurityScopedResource()
        defer { if access { source.stopAccessingSecurityScopedResource() } }
        let ext = source.pathExtension.isEmpty ? kind.defaultExt : source.pathExtension.lowercased()
        if kind == .image, !["jpg", "jpeg", "png", "gif", "webp"].contains(ext) {
            return try image(data: Data(contentsOf: source, options: .mappedIfSafe), name: source.lastPathComponent)
        }
        let destination = temporaryURL(ext: ext)
        do {
            try FileManager.default.copyItem(at: source, to: destination)
            let values = try destination.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
            guard values.isRegularFile == true, (values.fileSize ?? 0) > 0 else { throw CocoaError(.fileReadCorruptFile) }
            return Self(url: destination, name: source.lastPathComponent, kind: kind, ownsTempFile: true)
        } catch {
            remove(staged: destination)
            throw error
        }
    }

    /// Use the same staging policy for Photos, Files and the share extension.
    /// Re-encoding a PNG as JPEG erases the mask. Inspect the type without
    /// decoding pixels and only transcode unsupported camera formats.
    static func image(data: Data, name: String? = nil) throws -> Self {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              CGImageSourceGetCount(source) > 0,
              let type = CGImageSourceGetType(source) as String? else { throw CocoaError(.fileReadCorruptFile) }
        let ext: String
        let payload: Data
        switch type {
        case UTType.png.identifier: (ext, payload) = ("png", data)
        case UTType.jpeg.identifier: (ext, payload) = ("jpg", data)
        case UTType.webP.identifier: (ext, payload) = ("webp", data)
        case UTType.gif.identifier: (ext, payload) = ("gif", data)
        default:
            guard let image = UIImage(data: data) else { throw CocoaError(.fileReadCorruptFile) }
            switch image.cgImage?.alphaInfo {
            case .some(.none), .noneSkipFirst, .noneSkipLast:
                guard let jpeg = image.jpegData(compressionQuality: 0.92) else { throw CocoaError(.fileReadCorruptFile) }
                (ext, payload) = ("jpg", jpeg)
            default:
                guard let png = image.pngData() else { throw CocoaError(.fileReadCorruptFile) }
                (ext, payload) = ("png", png)
            }
        }
        let stem = ((name ?? "") as NSString).lastPathComponent as NSString
        let base = stem.deletingPathExtension
        let filename = base.isEmpty ? "image_\(UUID().uuidString.prefix(8)).\(ext)" : "\(base).\(ext)"
        let url = temporaryURL(ext: ext)
        try payload.write(to: url, options: .atomic)
        return Self(url: url, name: filename, kind: .image, ownsTempFile: true)
    }

    static func photo(_ item: PhotosPickerItem, kind: NodeMediaKind) async throws -> Self {
        if kind == .video, let video = try await item.loadTransferable(type: ServerAssetPickedMovieFile.self) {
            return Self(url: video.url, name: "video_\(UUID().uuidString.prefix(8)).\(video.url.pathExtension)",
                        kind: kind, ownsTempFile: true)
        }
        guard kind == .image, let data = try await item.loadTransferable(type: Data.self) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return try image(data: data)
    }
}
