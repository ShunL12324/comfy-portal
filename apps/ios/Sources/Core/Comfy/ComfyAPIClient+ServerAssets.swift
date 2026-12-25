import Foundation

// MARK: - Server Assets Domain Models

/// Media kinds permitted inside Workspace Server Assets (strictly images and videos — no audio/models/outputs).
enum ServerAssetMediaKind: String, Codable, Hashable, Sendable {
    case image
    case video

    var nodeMediaKind: NodeMediaKind {
        switch self {
        case .image: return .image
        case .video: return .video
        }
    }

    static let imageExtensions: Set<String> = [
        "png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "heic", "heif", "gif"
    ]

    static let videoExtensions: Set<String> = [
        "mp4", "mov", "m4v", "webm", "mkv", "avi"
    ]

    /// Classifies an asset strictly as `.image` or `.video`, returning `nil` for audio, models, JSON, or unknown files.
    static func classify(mimeType: String?, filename: String) -> ServerAssetMediaKind? {
        if let rawMime = mimeType?
            .split(separator: ";")
            .first
            .map({ String($0).trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }),
           !rawMime.isEmpty,
           rawMime != "application/octet-stream" {
            if rawMime.hasPrefix("image/") {
                // Reject active SVG documents as workspace media assets
                if rawMime == "image/svg+xml" { return nil }
                return .image
            }
            if rawMime.hasPrefix("video/") {
                return .video
            }
            // Explicit non-image/non-video MIME (audio/*, application/*, text/*, etc.)
            return nil
        }

        let ext = (filename as NSString).pathExtension.lowercased()
        if videoExtensions.contains(ext) { return .video }
        if imageExtensions.contains(ext) { return .image }
        return nil
    }
}

/// Detected server capability for Workspace Assets management.
enum ServerAssetsCapability: String, Codable, Hashable, Sendable {
    case unknown
    /// Official ComfyUI `/api/assets` endpoints are enabled and reachable (`--enable-assets`).
    case full
    /// Older ComfyUI or `--enable-assets` disabled: lists via `/object_info`, uploads via `/upload/image`, previews via `/view?type=input`.
    case fallbackLegacy

    var canUpload: Bool {
        self == .full || self == .fallbackLegacy
    }

    var canRename: Bool {
        self == .full
    }

    var canDelete: Bool {
        self == .full
    }
}

/// A single image or video asset stored on the workspace's ComfyUI server (`input` folder).
struct ServerAssetItem: Identifiable, Codable, Hashable, Sendable {
    let id: String
    var name: String
    /// Path consumed directly by ComfyUI `LoadImage` / `LoadVideo` nodes (e.g. `"photo.png"` or `"sub/clip.mp4"`).
    var loaderPath: String
    let kind: ServerAssetMediaKind
    var mimeType: String?
    var sizeBytes: Int64?
    var durationSeconds: Double?
    var width: Int?
    var height: Int?
    /// Relative server path for thumbnail preview (e.g. `"/api/assets/<id>/content"` or `"/view?..."`).
    var previewPath: String?
    /// Relative server path for full-resolution content or video playback.
    var contentPath: String
    var tags: [String]
    var isImmutable: Bool
    var isLegacyFallback: Bool
    var createdAt: Date?
    var updatedAt: Date?

    var displayTitle: String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { return trimmed }
        return (loaderPath as NSString).lastPathComponent
    }

    var subfolder: String {
        let normalized = loaderPath.replacingOccurrences(of: "\\", with: "/")
        let parts = normalized.split(separator: "/", omittingEmptySubsequences: true)
        guard parts.count > 1 else { return "" }
        return parts.dropLast().joined(separator: "/")
    }

    var filenameOnly: String {
        let normalized = loaderPath.replacingOccurrences(of: "\\", with: "/")
        return normalized.split(separator: "/", omittingEmptySubsequences: true).last.map(String.init) ?? normalized
    }

    var canMutateOnServer: Bool {
        !isLegacyFallback && !isImmutable
    }

    func matchesSearch(_ rawQuery: String) -> Bool {
        let q = rawQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return true }
        if name.localizedCaseInsensitiveContains(q) { return true }
        if loaderPath.localizedCaseInsensitiveContains(q) { return true }
        if displayTitle.localizedCaseInsensitiveContains(q) { return true }
        if tags.contains(where: { $0.localizedCaseInsensitiveContains(q) }) { return true }
        if let mimeType, mimeType.localizedCaseInsensitiveContains(q) { return true }
        return false
    }
}

struct ServerAssetsPageResult: Equatable, Sendable {
    let assets: [ServerAssetItem]
    let capability: ServerAssetsCapability
    let totalCount: Int
    let hasMore: Bool
    let nextCursor: String?
}

struct ServerAssetsBatchDeleteResult: Equatable, Sendable {
    let deletedIDs: [String]
    let failed: [String: String]

    var isCompleteSuccess: Bool { failed.isEmpty }
    var isPartialFailure: Bool { !deletedIDs.isEmpty && !failed.isEmpty }
}

/// Per-server shared snapshot of Workspace Server Assets (persisted for offline viewing).
struct ServerAssetsSnapshot: Codable, Equatable, Sendable {
    let serverKey: String
    var capability: ServerAssetsCapability
    var assets: [ServerAssetItem]
    var totalCount: Int
    var hasMore: Bool
    var nextCursor: String?
    var lastSyncedAt: Date?
    var lastError: String?
    var isLoading: Bool = false
    var isLoadingMore: Bool = false

    enum CodingKeys: String, CodingKey {
        case serverKey, capability, assets, totalCount, hasMore, nextCursor, lastSyncedAt
    }

    init(
        serverKey: String,
        capability: ServerAssetsCapability = .unknown,
        assets: [ServerAssetItem] = [],
        totalCount: Int = 0,
        hasMore: Bool = false,
        nextCursor: String? = nil,
        lastSyncedAt: Date? = nil,
        lastError: String? = nil,
        isLoading: Bool = false,
        isLoadingMore: Bool = false
    ) {
        self.serverKey = serverKey
        self.capability = capability
        self.assets = assets
        self.totalCount = totalCount
        self.hasMore = hasMore
        self.nextCursor = nextCursor
        self.lastSyncedAt = lastSyncedAt
        self.lastError = lastError
        self.isLoading = isLoading
        self.isLoadingMore = isLoadingMore
    }
}

// MARK: - ComfyUI /api/assets Protocol & Graceful Legacy Fallback

extension ComfyAPIClient {
    private static let excludedSystemTags: Set<String> = ["missing", "preview", "models", "output"]

    /// Builds a resolved server URL from a relative path (with optional query string) returned by ComfyUI.
    func resolvedAssetURL(connection: ServerConnection, relativePath: String) -> URL? {
        guard let base = connection.normalizedBaseURL else { return nil }
        if relativePath.lowercased().hasPrefix("http://") || relativePath.lowercased().hasPrefix("https://") {
            return URL(string: relativePath)
        }
        guard var baseComps = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        let basePath = baseComps.path == "/" ? "" : baseComps.path

        let splitParts = relativePath.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
        let rawPath = String(splitParts[0])
        let cleanPath = rawPath.hasPrefix("/") ? rawPath : "/\(rawPath)"
        baseComps.path = basePath + cleanPath
        if splitParts.count > 1 {
            baseComps.percentEncodedQuery = String(splitParts[1])
        } else {
            baseComps.query = nil
        }
        return baseComps.url
    }

    func assetContentURL(connection: ServerConnection, asset: ServerAssetItem) -> URL? {
        resolvedAssetURL(connection: connection, relativePath: asset.contentPath)
    }

    func assetPreviewURL(connection: ServerConnection, asset: ServerAssetItem) -> URL? {
        let path = asset.previewPath ?? asset.contentPath
        return resolvedAssetURL(connection: connection, relativePath: path)
    }

    /// HTTP headers for thumbnail loading or `AVURLAsset` video streaming.
    /// Including `Sec-Fetch-Dest` lets ComfyUI skip per-thumbnail DB access writes (`routes.py:560`).
    func assetAuthHeaders(token: String?, destination: String? = nil) -> [String: String] {
        var headers: [String: String] = [:]
        if let token, !token.isEmpty {
            headers["Authorization"] = "Bearer \(token)"
        }
        if let destination, !destination.isEmpty {
            headers["Sec-Fetch-Dest"] = destination
        }
        return headers
    }

    /// Detects whether ComfyUI lacks `/api/assets` (404/405/501) or has `--enable-assets` disabled (503 `SERVICE_DISABLED`).
    static func isAssetsFeatureUnavailable(statusCode: Int, data: Data) -> Bool {
        if statusCode == 404 || statusCode == 405 || statusCode == 501 {
            return true
        }
        if statusCode == 503 {
            if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let err = obj["error"] as? [String: Any] {
                let code = (err["code"] as? String ?? "").uppercased()
                if code == "SERVICE_DISABLED" || code == "DEPENDENCY_MISSING" || code == "BACKEND_UNSUPPORTED" {
                    return true
                }
                let msg = (err["message"] as? String ?? "").lowercased()
                if msg.contains("assets") && (msg.contains("disabled") || msg.contains("enable-assets")) {
                    return true
                }
            }
            if let text = String(data: data, encoding: .utf8)?.lowercased(),
               text.contains("assets") && text.contains("disabled") {
                return true
            }
        }
        return false
    }

    /// Extracts a human-readable message from ComfyUI's `{"error": {"code", "message"}}` envelope.
    static func parseAssetErrorMessage(from data: Data, fallback: String) -> String {
        if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let err = obj["error"] as? [String: Any],
           let msg = err["message"] as? String,
           !msg.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return msg
        }
        return fallback
    }

    /// Lists server `input` image & video assets via `GET /api/assets`, automatically falling back
    /// to `/object_info` enumeration when `/api/assets` is unavailable or disabled (`--enable-assets` off).
    func fetchServerAssets(
        connection: ServerConnection,
        token: String?,
        limit: Int = 200,
        after cursor: String? = nil,
        nameContains: String? = nil,
        cachedObjectInfo: [String: [String: NodeInputSchema]]? = nil
    ) async throws -> ServerAssetsPageResult {
        var queryItems: [URLQueryItem] = [
            URLQueryItem(name: "include_tags", value: "input"),
            URLQueryItem(name: "exclude_tags", value: "missing,preview"),
            URLQueryItem(name: "limit", value: String(min(500, max(1, limit)))),
            URLQueryItem(name: "sort", value: "created_at"),
            URLQueryItem(name: "order", value: "desc")
        ]
        if let cursor, !cursor.isEmpty {
            queryItems.append(URLQueryItem(name: "after", value: cursor))
        }
        if let nameContains, !nameContains.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            queryItems.append(URLQueryItem(name: "name_contains", value: nameContains.trimmingCharacters(in: .whitespacesAndNewlines)))
        }

        let req = try makeRequest(
            connection: connection,
            token: token,
            path: "/api/assets",
            queryItems: queryItems,
            method: "GET",
            timeout: Self.apiRequestTimeout
        )
        let (data, http) = try await perform(req, host: connection.host)

        if (200...299).contains(http.statusCode) {
            return try Self.parseOfficialAssetsListResponse(data)
        }

        if Self.isAssetsFeatureUnavailable(statusCode: http.statusCode, data: data) {
            let objectInfo: [String: [String: NodeInputSchema]]
            if let cachedObjectInfo, !cachedObjectInfo.isEmpty {
                objectInfo = cachedObjectInfo
            } else {
                objectInfo = try await fetchObjectInfo(connection: connection, token: token)
            }
            let legacyItems = Self.buildLegacyFallbackAssets(from: objectInfo)
            return ServerAssetsPageResult(
                assets: legacyItems,
                capability: .fallbackLegacy,
                totalCount: legacyItems.count,
                hasMore: false,
                nextCursor: nil
            )
        }

        throw ComfyAPIError.serverError(
            http.statusCode,
            Self.parseAssetErrorMessage(from: data, fallback: "Failed to load server assets.")
        )
    }

    /// Streams an on-disk image or video into a temporary RFC 7578 multipart body matching ComfyUI's
    /// `POST /api/assets` contract (`tags`, `name`, `mime_type`, `file`) in 256 KB chunks (zero double memory).
    static func buildAssetMultipartFile(
        sourceFileURL: URL,
        filename: String,
        mimeType: String,
        tags: [String] = ["input"],
        boundary: String = "ComfyPortalAssetBoundary-\(UUID().uuidString)",
        directory: URL = FileManager.default.temporaryDirectory
    ) throws -> (fileURL: URL, boundary: String, contentLength: Int64) {
        let safeFilename = filename
            .replacingOccurrences(of: "\"", with: "_")
            .replacingOccurrences(of: "\r", with: "")
            .replacingOccurrences(of: "\n", with: "")
        let destURL = directory.appendingPathComponent("\(multipartTempPrefix)\(UUID().uuidString).tmp")
        guard FileManager.default.createFile(atPath: destURL.path, contents: nil) else {
            throw CocoaError(.fileWriteUnknown)
        }

        do {
            let outputHandle = try FileHandle(forWritingTo: destURL)
            defer { try? outputHandle.close() }
            let inputHandle = try FileHandle(forReadingFrom: sourceFileURL)
            defer { try? inputHandle.close() }

            var totalBytes: Int64 = 0
            func writeChunk(_ data: Data) throws {
                guard !data.isEmpty else { return }
                try outputHandle.write(contentsOf: data)
                totalBytes += Int64(data.count)
            }

            let tagsJSONData = (try? JSONSerialization.data(withJSONObject: tags)) ?? Data("[\"input\"]".utf8)
            let tagsJSONString = String(data: tagsJSONData, encoding: .utf8) ?? "[\"input\"]"

            let preamble =
                "--\(boundary)\r\n" +
                "Content-Disposition: form-data; name=\"tags\"\r\n\r\n\(tagsJSONString)\r\n" +
                "--\(boundary)\r\n" +
                "Content-Disposition: form-data; name=\"name\"\r\n\r\n\(safeFilename)\r\n" +
                "--\(boundary)\r\n" +
                "Content-Disposition: form-data; name=\"mime_type\"\r\n\r\n\(mimeType)\r\n" +
                "--\(boundary)\r\n" +
                "Content-Disposition: form-data; name=\"file\"; filename=\"\(safeFilename)\"\r\n" +
                "Content-Type: \(mimeType)\r\n\r\n"
            try writeChunk(Data(preamble.utf8))

            let chunkSize = 256 * 1024
            while true {
                let chunk: Data? = try autoreleasepool {
                    try inputHandle.read(upToCount: chunkSize)
                }
                guard let chunk, !chunk.isEmpty else { break }
                try writeChunk(chunk)
            }

            let trailer = "\r\n--\(boundary)--\r\n"
            try writeChunk(Data(trailer.utf8))
            return (destURL, boundary, totalBytes)
        } catch {
            try? FileManager.default.removeItem(at: destURL)
            throw error
        }
    }

    /// Uploads an image or video file via streaming `POST /api/assets` over the 900s `mediaSession`,
    /// automatically falling back to streaming `POST /upload/image` if the server lacks `/api/assets`.
    func uploadServerAssetFile(
        connection: ServerConnection,
        token: String?,
        fileURL: URL,
        filename: String,
        mimeType: String,
        capability: ServerAssetsCapability = .unknown
    ) async throws -> (asset: ServerAssetItem, capability: ServerAssetsCapability) {
        guard let mediaKind = ServerAssetMediaKind.classify(mimeType: mimeType, filename: filename) else {
            throw ComfyAPIError.rejected("Only image and video assets can be uploaded here.")
        }

        if capability != .fallbackLegacy {
            let multipart = try await Task.detached(priority: .userInitiated) {
                try Self.buildAssetMultipartFile(
                    sourceFileURL: fileURL,
                    filename: filename,
                    mimeType: mimeType,
                    tags: ["input"]
                )
            }.value
            defer { try? FileManager.default.removeItem(at: multipart.fileURL) }

            var req = try makeRequest(
                connection: connection,
                token: token,
                path: "/api/assets",
                method: "POST",
                body: nil,
                contentType: "multipart/form-data; boundary=\(multipart.boundary)",
                timeout: Self.mediaRequestTimeout
            )
            req.setValue(String(multipart.contentLength), forHTTPHeaderField: "Content-Length")

            let respData: Data
            let response: URLResponse
            do {
                (respData, response) = try await mediaSession.upload(for: req, fromFile: multipart.fileURL)
            } catch let err as ComfyAPIError {
                throw err
            } catch {
                if ComfyAPIError.isCancellationError(error) || Task.isCancelled {
                    throw CancellationError()
                }
                throw ComfyAPIError.classifyNetworkError(error, host: connection.host)
            }

            guard let http = response as? HTTPURLResponse else {
                throw ComfyAPIError.invalidResponse
            }
            if http.statusCode == 401 || http.statusCode == 403 {
                throw ComfyAPIError.unauthorized
            }
            if (200...299).contains(http.statusCode) {
                let parsed = try Self.parseSingleOfficialAssetResponse(
                    respData,
                    fallbackFilename: filename,
                    fallbackKind: mediaKind,
                    fallbackMimeType: mimeType
                )
                return (parsed, .full)
            }
            if !Self.isAssetsFeatureUnavailable(statusCode: http.statusCode, data: respData) {
                throw ComfyAPIError.serverError(
                    http.statusCode,
                    Self.parseAssetErrorMessage(from: respData, fallback: "Asset upload failed.")
                )
            }
            // Fall through to legacy /upload/image when /api/assets is disabled or absent.
        }

        let uploadedName = try await uploadMediaFile(
            connection: connection,
            token: token,
            fileURL: fileURL,
            filename: filename,
            mimeType: mimeType
        )
        let sizeBytes = ((try? FileManager.default.attributesOfItem(atPath: fileURL.path))?[.size] as? NSNumber)?.int64Value
        let legacyItem = Self.makeLegacyAssetItem(
            loaderPath: uploadedName,
            kind: mediaKind,
            mimeType: mimeType,
            sizeBytes: sizeBytes,
            createdAt: Date()
        )
        return (legacyItem, .fallbackLegacy)
    }

    /// Renames a server asset via `PUT /api/assets/{id}`.
    func renameServerAsset(
        connection: ServerConnection,
        token: String?,
        assetId: String,
        newName: String
    ) async throws -> ServerAssetItem {
        let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw ComfyAPIError.rejected("Asset name cannot be empty.")
        }
        let payload = try JSONSerialization.data(withJSONObject: ["name": trimmed])
        let encodedId = assetId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? assetId
        let req = try makeRequest(
            connection: connection,
            token: token,
            path: "/api/assets/\(encodedId)",
            method: "PUT",
            body: payload,
            contentType: "application/json",
            timeout: Self.apiRequestTimeout
        )
        let (data, http) = try await perform(req, host: connection.host)
        if (200...299).contains(http.statusCode) {
            return try Self.parseSingleOfficialAssetResponse(
                data,
                fallbackFilename: trimmed,
                fallbackKind: nil,
                fallbackMimeType: nil
            )
        }
        if Self.isAssetsFeatureUnavailable(statusCode: http.statusCode, data: data) {
            throw ComfyAPIError.serverError(http.statusCode, "Server does not support renaming assets.")
        }
        throw ComfyAPIError.serverError(
            http.statusCode,
            Self.parseAssetErrorMessage(from: data, fallback: "Couldn't rename asset.")
        )
    }

    /// Deletes a server asset via `DELETE /api/assets/{id}` (HTTP 204 or 200).
    func deleteServerAsset(
        connection: ServerConnection,
        token: String?,
        assetId: String
    ) async throws {
        let encodedId = assetId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? assetId
        let req = try makeRequest(
            connection: connection,
            token: token,
            path: "/api/assets/\(encodedId)",
            method: "DELETE",
            timeout: Self.apiRequestTimeout
        )
        let (data, http) = try await perform(req, host: connection.host)
        if (200...299).contains(http.statusCode) {
            return
        }
        if Self.isAssetsFeatureUnavailable(statusCode: http.statusCode, data: data) {
            throw ComfyAPIError.serverError(http.statusCode, "Server does not support deleting assets.")
        }
        throw ComfyAPIError.serverError(
            http.statusCode,
            Self.parseAssetErrorMessage(from: data, fallback: "Couldn't delete asset.")
        )
    }

    // MARK: - Parsing & Legacy Builders

    private static let isoDateFormatterWithFraction: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static let isoDateFormatterPlain: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    static func parseISODate(_ raw: String?) -> Date? {
        guard let raw, !raw.isEmpty else { return nil }
        if let d = isoDateFormatterWithFraction.date(from: raw) { return d }
        if let d = isoDateFormatterPlain.date(from: raw) { return d }
        // Handle naive UTC ISO strings without timezone suffix (e.g. "2026-12-16T12:00:00")
        if !raw.hasSuffix("Z") && !raw.contains("+") {
            if let d = isoDateFormatterWithFraction.date(from: raw + "Z") { return d }
            if let d = isoDateFormatterPlain.date(from: raw + "Z") { return d }
        }
        return nil
    }

    static func parseOfficialAssetsListResponse(_ data: Data) throws -> ServerAssetsPageResult {
        guard let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let rawAssets = obj["assets"] as? [[String: Any]] else {
            throw ComfyAPIError.invalidResponse
        }
        let items = rawAssets.compactMap { parseOfficialAssetDict($0, requireInputScope: true) }
        let total = (obj["total"] as? Int) ?? items.count
        let hasMore = (obj["has_more"] as? Bool) ?? false
        let nextCursor = obj["next_cursor"] as? String
        return ServerAssetsPageResult(
            assets: items,
            capability: .full,
            totalCount: total,
            hasMore: hasMore,
            nextCursor: nextCursor
        )
    }

    static func parseSingleOfficialAssetResponse(
        _ data: Data,
        fallbackFilename: String,
        fallbackKind: ServerAssetMediaKind?,
        fallbackMimeType: String?
    ) throws -> ServerAssetItem {
        guard let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw ComfyAPIError.invalidResponse
        }
        if let parsed = parseOfficialAssetDict(obj, requireInputScope: false, fallbackKind: fallbackKind, fallbackMimeType: fallbackMimeType) {
            return parsed
        }
        throw ComfyAPIError.invalidResponse
    }

    private static func parseOfficialAssetDict(
        _ dict: [String: Any],
        requireInputScope: Bool,
        fallbackKind: ServerAssetMediaKind? = nil,
        fallbackMimeType: String? = nil
    ) -> ServerAssetItem? {
        guard let id = dict["id"] as? String, !id.isEmpty else { return nil }
        let name = (dict["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let loaderPath = (dict["loader_path"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let displayName = (dict["display_name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedName = !name.isEmpty ? name : (displayName ?? loaderPath ?? id)
        let resolvedLoaderPath = (loaderPath?.isEmpty == false ? loaderPath! : resolvedName)

        let tags = (dict["tags"] as? [String])?.map { $0.lowercased() } ?? []
        if requireInputScope {
            // Strictly exclude missing, preview, models, and output assets
            if tags.contains(where: { excludedSystemTags.contains($0) }) {
                return nil
            }
            if !tags.isEmpty && !tags.contains("input") {
                return nil
            }
        }

        let mimeType = (dict["mime_type"] as? String) ?? fallbackMimeType
        guard let kind = ServerAssetMediaKind.classify(mimeType: mimeType, filename: resolvedLoaderPath)
            ?? ServerAssetMediaKind.classify(mimeType: mimeType, filename: resolvedName)
            ?? fallbackKind else {
            return nil
        }

        let sizeBytes: Int64? = {
            if let n = dict["size"] as? NSNumber { return n.int64Value }
            if let i = dict["size"] as? Int { return Int64(i) }
            return nil
        }()

        let sysMeta = dict["metadata"] as? [String: Any]
        let userMeta = dict["user_metadata"] as? [String: Any]
        let durationSeconds = extractDouble(keys: ["duration", "duration_seconds", "length"], from: sysMeta, userMeta)
        let width = extractInt(keys: ["width", "w"], from: sysMeta, userMeta)
        let height = extractInt(keys: ["height", "h"], from: sysMeta, userMeta)

        let encodedId = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let contentPath = "/api/assets/\(encodedId)/content?disposition=inline"
        let previewURL = (dict["preview_url"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedPreviewPath = (previewURL?.isEmpty == false) ? previewURL : contentPath

        let isImmutable = (dict["is_immutable"] as? Bool) ?? false
        let createdAt = parseISODate(dict["created_at"] as? String)
        let updatedAt = parseISODate(dict["updated_at"] as? String)

        return ServerAssetItem(
            id: id,
            name: resolvedName,
            loaderPath: resolvedLoaderPath,
            kind: kind,
            mimeType: mimeType,
            sizeBytes: sizeBytes,
            durationSeconds: durationSeconds,
            width: width,
            height: height,
            previewPath: resolvedPreviewPath,
            contentPath: contentPath,
            tags: tags.isEmpty ? ["input"] : tags,
            isImmutable: isImmutable,
            isLegacyFallback: false,
            createdAt: createdAt,
            updatedAt: updatedAt
        )
    }

    private static func extractDouble(keys: [String], from dicts: [String: Any]?...) -> Double? {
        for dict in dicts {
            guard let dict else { continue }
            for key in keys {
                if let n = dict[key] as? NSNumber {
                    let val = n.doubleValue
                    if val.isFinite && val > 0 { return val }
                }
                if let s = dict[key] as? String, let val = Double(s), val.isFinite && val > 0 {
                    return val
                }
            }
        }
        return nil
    }

    private static func extractInt(keys: [String], from dicts: [String: Any]?...) -> Int? {
        for dict in dicts {
            guard let dict else { continue }
            for key in keys {
                if let n = dict[key] as? NSNumber {
                    let val = n.intValue
                    if val > 0 { return val }
                }
            }
        }
        return nil
    }

    /// Enumerates known input images & videos from `/object_info` loader schemas when `/api/assets` is unavailable.
    static func buildLegacyFallbackAssets(from objectInfo: [String: [String: NodeInputSchema]]) -> [ServerAssetItem] {
        var candidates: [String] = []
        var seen = Set<String>()

        func collect(_ options: [String]?) {
            guard let options else { return }
            for raw in options {
                let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty, trimmed.lowercased() != "none" else { continue }
                if seen.insert(trimmed).inserted {
                    candidates.append(trimmed)
                }
            }
        }

        // Image loaders
        for cls in ["LoadImage", "LoadImageMask", "MiniMaxLoadImageOptional"] {
            collect(objectInfo[cls]?["image"]?.options)
        }
        // Video loaders
        for (cls, spec) in NodeMediaHelpers.videoLoaderSpecs {
            collect(objectInfo[cls]?[spec.key]?.options)
        }
        // Any additional custom imageUpload schemas
        for (cls, inputs) in objectInfo {
            let lowerCls = cls.lowercased()
            if lowerCls.contains("audio") { continue }
            for (key, schema) in inputs {
                if schema.kind == .imageUpload {
                    collect(schema.options)
                } else if lowerCls.contains("loadvideo") && (key == "video" || key == "file") {
                    collect(schema.options)
                }
            }
        }

        return candidates.compactMap { path in
            guard let kind = ServerAssetMediaKind.classify(mimeType: nil, filename: path) else {
                return nil
            }
            return makeLegacyAssetItem(loaderPath: path, kind: kind, mimeType: nil, sizeBytes: nil, createdAt: nil)
        }
    }

    static func makeLegacyAssetItem(
        loaderPath: String,
        kind: ServerAssetMediaKind,
        mimeType: String?,
        sizeBytes: Int64?,
        createdAt: Date?
    ) -> ServerAssetItem {
        let normalized = loaderPath.replacingOccurrences(of: "\\", with: "/")
        let parts = normalized.split(separator: "/", omittingEmptySubsequences: true)
        let filename = parts.last.map(String.init) ?? normalized
        let subfolder = parts.count > 1 ? parts.dropLast().joined(separator: "/") : ""

        var comps = URLComponents()
        comps.path = "/view"
        comps.queryItems = [
            URLQueryItem(name: "filename", value: filename),
            URLQueryItem(name: "subfolder", value: subfolder),
            URLQueryItem(name: "type", value: "input")
        ]
        let viewPath = comps.string ?? "/view?filename=\(filename)&type=input"

        return ServerAssetItem(
            id: "legacy::\(normalized)",
            name: filename,
            loaderPath: normalized,
            kind: kind,
            mimeType: mimeType,
            sizeBytes: sizeBytes,
            durationSeconds: nil,
            width: nil,
            height: nil,
            previewPath: viewPath,
            contentPath: viewPath,
            tags: ["input"],
            isImmutable: true,
            isLegacyFallback: true,
            createdAt: createdAt,
            updatedAt: createdAt
        )
    }
}
