import ImageIO
import UIKit
import UniformTypeIdentifiers

/// Decode one item at a time. Keep the file type used by the multimodal request in sync
/// with the bytes, even when Photos exports a representation with a different extension.
struct AgentAttachmentPayload {
    let data: Data
    let name: String
    let ext: String
    let isImage: Bool

    static func photo(_ data: Data, name: String? = nil) throws -> Self {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              CGImageSourceGetCount(source) > 0,
              let rawType = CGImageSourceGetType(source),
              let type = UTType(rawType as String),
              CGImageSourceCopyPropertiesAtIndex(source, 0, nil) != nil
        else { throw CocoaError(.fileReadCorruptFile) }

        let ext: String
        switch type {
        case .jpeg: ext = "jpg"
        case .png: ext = "png"
        case .webP: ext = "webp"
        case .gif: ext = "gif"
        case .heic: ext = "heic"
        case .heif: ext = "heif"
        default:
            guard let converted = UIImage(data: data)?.jpegData(compressionQuality: 0.92) else {
                throw CocoaError(.fileReadUnsupportedScheme)
            }
            let stem = name.map { ($0 as NSString).deletingPathExtension } ?? "Photo"
            return Self(data: converted, name: stem + ".jpg", ext: "jpg", isImage: true)
        }
        return Self(data: data, name: name ?? "Photo." + ext, ext: ext, isImage: true)
    }

    static func file(at url: URL) throws -> Self {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let data = try Data(contentsOf: url)
        let type = UTType(filenameExtension: url.pathExtension)
        if type?.conforms(to: .image) == true {
            return try photo(data, name: url.lastPathComponent)
        }
        guard !data.isEmpty, !data.contains(0), String(data: data, encoding: .utf8) != nil else {
            throw CocoaError(.fileReadInapplicableStringEncoding)
        }
        return Self(data: data, name: url.lastPathComponent, ext: type == .json ? "json" : "txt", isImage: false)
    }
}

extension AppStore {
    /// Stage a complete ordered selection before publishing. A cleared or deleted chat
    /// invalidates its token so a delayed iCloud download cannot recreate the draft.
    func importAgentAttachments(
        to id: String,
        count: Int,
        load: (Int) async throws -> AgentAttachmentPayload
    ) async {
        guard count > 0, agentLive.attachmentImports[id] == nil,
              let conversation = conversations.first(where: { $0.id == id }) else { return }
        guard count <= AgentAttachment.limit - conversation.pendingAttachments.count else {
            showToast("Up to \(AgentAttachment.limit) attachments per message")
            return
        }
        let token = UUID()
        agentLive.attachmentImports[id] = token
        var staged = [AgentAttachment]()
        defer {
            if agentLive.attachmentImports[id] == token { agentLive.attachmentImports[id] = nil }
            for file in staged.compactMap(\.localFilename) { persistence.deleteMedia(filename: file) }
        }
        do {
            for index in 0..<count {
                guard agentLive.attachmentImports[id] == token else { return }
                let item = try await load(index)
                try Task.checkCancellation()
                guard agentLive.attachmentImports[id] == token else { return }
                let file = try await persistence.saveMediaAsync(data: item.data, preferredExtension: item.ext)
                staged.append(.init(id: UUID().uuidString, name: item.name, localFilename: file, isImage: item.isImage))
            }
            guard !Task.isCancelled, agentLive.attachmentImports[id] == token,
                  addAttachments(staged, to: id) else { return }
            staged.removeAll()
        } catch {
            if !Task.isCancelled, agentLive.attachmentImports[id] == token {
                showToast(count == 1 ? "Couldn’t read this attachment" : "Couldn’t read all files. Nothing was added.")
            }
        }
    }
}
