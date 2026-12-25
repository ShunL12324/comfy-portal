import Foundation

enum ShareHandoffError: LocalizedError, Equatable {
    case containerUnavailable
    case invalidToken
    case payloadNotFound
    case cancelled

    var errorDescription: String? {
        switch self {
        case .containerUnavailable:
            return "Open this file directly from Files using Open in Comfy Portal."
        case .invalidToken:
            return "Invalid share handoff token."
        case .payloadNotFound:
            return "Shared file could not be found or has already been imported."
        case .cancelled:
            return "Share was cancelled."
        }
    }
}

struct StagedShareManifest: Codable, Equatable {
    let token: String
    let filename: String
    let ext: String
    let byteCount: Int
    let createdAt: Date
}

/// Private file-based handoff between `ComfyPortalShareExtension` and `ComfyPortal`.
/// - Never embeds file contents in `comfyportal://share` URLs (URL carries ONLY an opaque UUID token).
/// - Supports arbitrarily large images and workflow JSON files with zero 256 KB cap.
/// - Protects staged files with `.completeFileProtection` and deletes them immediately on consume or cancel.
enum ShareHandoffStore {
    static let appGroupIdentifier = "group.com.sillyl12324.comfy-portal"
    static let urlScheme = "comfyportal"
    static let inboxFolderName = "ShareInbox"

    static func resolveContainerRoot(override: URL? = nil) -> URL? {
        if let override { return override }
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupIdentifier)
    }

    static func inboxDirectory(containerRoot: URL) -> URL {
        containerRoot.appendingPathComponent(inboxFolderName, isDirectory: true)
    }

    static func stagePayload(
        data: Data,
        filename: String,
        ext: String,
        containerRootOverride: URL? = nil
    ) throws -> (token: String, handoffURL: URL) {
        guard let root = resolveContainerRoot(override: containerRootOverride) else {
            throw ShareHandoffError.containerUnavailable
        }
        let token = UUID().uuidString.lowercased()
        let entryDir = inboxDirectory(containerRoot: root).appendingPathComponent(token, isDirectory: true)
        try FileManager.default.createDirectory(
            at: entryDir,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700]
        )

        let cleanName = (filename as NSString).lastPathComponent.isEmpty ? "SharedFile.\(ext)" : (filename as NSString).lastPathComponent
        let cleanExt = ext.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        let payloadURL = entryDir.appendingPathComponent("payload.bin")
        let manifestURL = entryDir.appendingPathComponent("manifest.json")

        let writeOpts: Data.WritingOptions = [.atomic, .completeFileProtection]
        try data.write(to: payloadURL, options: writeOpts)

        let manifest = StagedShareManifest(
            token: token,
            filename: cleanName,
            ext: cleanExt,
            byteCount: data.count,
            createdAt: Date()
        )
        let manifestData = try JSONEncoder().encode(manifest)
        try manifestData.write(to: manifestURL, options: writeOpts)

        var comps = URLComponents()
        comps.scheme = urlScheme
        comps.host = "share"
        comps.queryItems = [URLQueryItem(name: "token", value: token)]
        guard let handoffURL = comps.url else {
            cancelStaged(token: token, containerRootOverride: containerRootOverride)
            throw ShareHandoffError.invalidToken
        }
        return (token, handoffURL)
    }

    static func cancelStaged(token: String, containerRootOverride: URL? = nil) {
        guard UUID(uuidString: token) != nil,
              let root = resolveContainerRoot(override: containerRootOverride) else { return }
        let entryDir = inboxDirectory(containerRoot: root).appendingPathComponent(token.lowercased(), isDirectory: true)
        try? FileManager.default.removeItem(at: entryDir)
    }

    static func consumePayload(
        from url: URL,
        containerRootOverride: URL? = nil
    ) throws -> (data: Data, filename: String, ext: String)? {
        guard url.scheme?.lowercased() == urlScheme,
              url.host?.lowercased() == "share" else {
            return nil
        }
        guard let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let token = comps.queryItems?.first(where: { $0.name == "token" })?.value?.lowercased(),
              UUID(uuidString: token) != nil else {
            throw ShareHandoffError.invalidToken
        }
        guard let root = resolveContainerRoot(override: containerRootOverride) else {
            throw ShareHandoffError.containerUnavailable
        }
        let entryDir = inboxDirectory(containerRoot: root).appendingPathComponent(token, isDirectory: true)
        let manifestURL = entryDir.appendingPathComponent("manifest.json")
        let payloadURL = entryDir.appendingPathComponent("payload.bin")

        defer {
            try? FileManager.default.removeItem(at: entryDir)
        }

        guard FileManager.default.fileExists(atPath: manifestURL.path),
              FileManager.default.fileExists(atPath: payloadURL.path) else {
            throw ShareHandoffError.payloadNotFound
        }
        let manifestData = try Data(contentsOf: manifestURL)
        let manifest = try JSONDecoder().decode(StagedShareManifest.self, from: manifestData)
        let payloadData = try Data(contentsOf: payloadURL)
        return (payloadData, manifest.filename, manifest.ext)
    }
}
