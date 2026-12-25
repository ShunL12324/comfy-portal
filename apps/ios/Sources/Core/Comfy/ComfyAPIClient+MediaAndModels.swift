import Foundation

/// ComfyUI API extensions for node media preview/streaming, VHS video metadata,
/// per-folder model listing (`/experiment/models/{folder}`), and model preview images.
extension ComfyAPIClient {
    // MARK: - Input Media Requests (/view, HEAD /view, /vhs/queryvideo)

    func inputViewRequest(
        connection: ServerConnection,
        token: String?,
        value: String,
        preview: String? = nil,
        method: String = "GET",
        timeout: TimeInterval = 20
    ) throws -> URLRequest {
        let parts = NodeMediaHelpers.splitInputPath(value)
        var items: [URLQueryItem] = [
            URLQueryItem(name: "filename", value: parts.filename),
            URLQueryItem(name: "type", value: "input"),
            URLQueryItem(name: "subfolder", value: parts.subfolder)
        ]
        if let preview, !preview.isEmpty {
            items.append(URLQueryItem(name: "preview", value: preview))
        }
        return try makeRequest(
            connection: connection,
            token: token,
            path: "/view",
            queryItems: items,
            method: method,
            timeout: timeout
        )
    }

    func inputViewURLAndHeaders(
        connection: ServerConnection,
        token: String?,
        value: String
    ) -> (url: URL, headers: [String: String])? {
        guard let req = try? inputViewRequest(connection: connection, token: token, value: value),
              let url = req.url else { return nil }
        var headers: [String: String] = [:]
        if let auth = req.value(forHTTPHeaderField: "Authorization") {
            headers["Authorization"] = auth
        }
        return (url, headers)
    }

    func fetchInputMediaData(
        connection: ServerConnection,
        token: String?,
        value: String,
        preview: String? = nil
    ) async throws -> Data {
        let req = try inputViewRequest(
            connection: connection,
            token: token,
            value: value,
            preview: preview,
            method: "GET",
            timeout: 25
        )
        let (data, http) = try await perform(req, host: connection.host)
        guard (200...299).contains(http.statusCode), !data.isEmpty else {
            throw ComfyAPIError.serverError(http.statusCode, "Could not load input media")
        }
        return data
    }

    /// Queries VideoHelperSuite's `/vhs/queryvideo` for duration, FPS, and pixel size.
    func fetchVideoInfo(
        connection: ServerConnection,
        token: String?,
        value: String
    ) async -> InputVideoSource? {
        let parts = NodeMediaHelpers.splitInputPath(value)
        guard let req = try? makeRequest(
            connection: connection,
            token: token,
            path: "/vhs/queryvideo",
            queryItems: [
                URLQueryItem(name: "filename", value: parts.filename),
                URLQueryItem(name: "type", value: "input"),
                URLQueryItem(name: "subfolder", value: parts.subfolder)
            ],
            timeout: 8
        ) else { return nil }
        guard let (data, http) = try? await perform(req, host: connection.host),
              http.statusCode == 200 else {
            return nil
        }
        return NodeMediaHelpers.parseVideoInfo(data: data)
    }

    // MARK: - Per-Folder Model Listing & Previews (Ports src/features/server/utils/server-sync.ts)

    struct ScannedModelFolder {
        let folder: String
        let models: [ServerModelEntry]?
    }

    func fetchModelFolderNames(connection: ServerConnection, token: String?) async throws -> [String] {
        let req = try makeRequest(connection: connection, token: token, path: "/experiment/models", timeout: 10)
        let (data, http) = try await perform(req, host: connection.host)
        guard (200...299).contains(http.statusCode),
              let items = try? JSONSerialization.jsonObject(with: data) as? [Any] else {
            throw ComfyAPIError.invalidResponse
        }
        return items.compactMap { item in
            (item as? String) ?? ((item as? [String: Any])?["name"] as? String)
        }
    }

    func fetchSystemIsWindows(connection: ServerConnection, token: String?) async -> Bool {
        guard let req = try? makeRequest(connection: connection, token: token, path: "/system_stats", timeout: 8),
              let (data, http) = try? await perform(req, host: connection.host),
              (200...299).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let sys = json["system"] as? [String: Any],
              let os = sys["os"] as? String else {
            return false
        }
        return os == "nt"
    }

    func fetchModelPreview(
        connection: ServerConnection,
        token: String?,
        entry: ServerModelEntry
    ) async -> Data? {
        guard !Task.isCancelled else { return nil }
        // makeRequest assigns URLComponents.path and performs the one required encoding pass.
        guard let req = try? makeRequest(
            connection: connection, token: token,
            path: "/experiment/models/preview/\(entry.folder)/\(entry.pathIndex)/\(entry.name)",
            timeout: 10
        ), let (data, http) = try? await perform(req, host: connection.host),
           (200...299).contains(http.statusCode), !data.isEmpty, !Task.isCancelled else { return nil }
        return data
    }

    /// Scans one ComfyUI model folder (`/experiment/models/{folder}`) and fetches preview images
    /// (`/experiment/models/preview/{folder}/{pathIndex}/{name}`) for models not yet cached or when `refreshPreviews` is true.
    /// Returns `nil` when the folder listing itself fails so callers preserve the existing cache.
    func scanModelFolder(
        connection: ServerConnection,
        token: String?,
        folder: String,
        isWindowsServer: Bool,
        known: [ServerModelEntry],
        refreshPreviews: Bool,
        deferPreviews: Bool = false,
        isCurrent: @escaping @Sendable () -> Bool,
        savePreview: @escaping @Sendable (_ folder: String, _ modelName: String, _ data: Data) -> String?
    ) async -> [ServerModelEntry]? {
        guard !folder.isEmpty, !folder.contains("/"), folder != ".", folder != ".." else { return nil }
        guard isCurrent() else { return nil }
        guard let req = try? makeRequest(
            connection: connection,
            token: token,
            path: "/experiment/models/\(folder)",
            timeout: 12
        ) else { return nil }

        guard let (data, http) = try? await perform(req, host: connection.host),
              (200...299).contains(http.statusCode),
              let rawItems = try? JSONSerialization.jsonObject(with: data) as? [Any] else {
            return nil
        }

        // A server can expose the same relative name through multiple search paths.
        // A node only accepts the name, so keep the first match in server order.
        let previousByName = Dictionary(known.map { ($0.name, $0) }, uniquingKeysWith: { first, _ in first })
        var seen = Set<String>()
        var results: [ServerModelEntry] = []

        for raw in rawItems {
            guard !Task.isCancelled, isCurrent() else { return nil }
            let name: String
            let pathIndex: Int
            if let dict = raw as? [String: Any],
               let n = dict["name"] as? String, !n.isEmpty {
                name = n
                pathIndex = (dict["pathIndex"] as? NSNumber)?.intValue ?? 0
            } else if let s = raw as? String, !s.isEmpty {
                name = s
                pathIndex = 0
            } else {
                continue
            }

            // Ports legacy rule: skip checkpoints nested in subdirectories
            if folder == "checkpoints" && (name.contains("/") || (isWindowsServer && name.contains("\\"))) {
                continue
            }

            guard seen.insert(name).inserted else { continue }
            if let cached = previousByName[name], cached.pathIndex == pathIndex, !refreshPreviews {
                results.append(cached)
                continue
            }

            var entry = ServerModelEntry(folder: folder, name: name, pathIndex: pathIndex, hasPreview: false, previewFilename: nil)
            if !deferPreviews, let previewData = await fetchModelPreview(connection: connection, token: token, entry: entry),
               isCurrent(),
               let saved = savePreview(folder, name, previewData) {
                entry.hasPreview = true
                entry.previewFilename = saved
            }
            results.append(entry)
        }

        return results
    }

    func syncServerModels(
        connection: ServerConnection,
        token: String?,
        folders: [String]?,
        knownModels: [ServerModelEntry],
        refreshPreviews: Bool,
        deferPreviews: Bool = false,
        isCurrent: @escaping @Sendable () -> Bool,
        savePreview: @escaping @Sendable (_ folder: String, _ modelName: String, _ data: Data) -> String?
    ) async -> [ScannedModelFolder]? {
        let wanted = Set(folders ?? NodeModelHelpers.targetModelFolders)
        let isWin = await fetchSystemIsWindows(connection: connection, token: token)
        guard isCurrent() else { return nil }

        guard let availableFolders = try? await fetchModelFolderNames(connection: connection, token: token),
              isCurrent() else {
            return nil
        }

        var seen = Set<String>()
        let targets = availableFolders.filter { wanted.contains($0) && seen.insert($0).inserted }
        return await withTaskGroup(of: ScannedModelFolder.self) { group in
            for folder in targets {
                let knownForFolder = knownModels.filter { $0.folder == folder }
                group.addTask {
                    let scanned = await self.scanModelFolder(
                        connection: connection,
                        token: token,
                        folder: folder,
                        isWindowsServer: isWin,
                        known: knownForFolder,
                        refreshPreviews: refreshPreviews,
                        deferPreviews: deferPreviews,
                        isCurrent: isCurrent,
                        savePreview: savePreview
                    )
                    return ScannedModelFolder(folder: folder, models: scanned)
                }
            }
            var scans: [ScannedModelFolder] = []
            for await item in group {
                scans.append(item)
            }
            return scans
        }
    }
}
