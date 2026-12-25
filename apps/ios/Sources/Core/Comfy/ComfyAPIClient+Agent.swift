import Foundation

/// Plain HTTP access for the Agent's tools: any endpoint, `/free`, and model folders.
extension ComfyAPIClient {
    struct RawResponse {
        let status: Int
        let data: Data
        let contentType: String?

        var json: Any? { try? JSONSerialization.jsonObject(with: data) }
        var text: String { String(decoding: data, as: UTF8.self) }
    }

    /// `path` may include a query string. Auth uses the server token, never the URL.
    func rawRequest(
        connection: ServerConnection, token: String?, method: String = "GET",
        path: String, body: Any? = nil, timeout: TimeInterval = 30
    ) async throws -> RawResponse {
        let trimmed = path.trimmingCharacters(in: .whitespacesAndNewlines)
        let parts = trimmed.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
        let route = parts.first.map(String.init) ?? "/"
        let queryItems = parts.count > 1 ? (URLComponents(string: "?" + parts[1])?.queryItems ?? []) : []
        let payload: Data? = try body.map { body in
            if let text = body as? String { return Data(text.utf8) }
            return try JSONSerialization.data(withJSONObject: body, options: [.fragmentsAllowed])
        }
        let request = try makeRequest(
            connection: connection, token: token, path: route, queryItems: queryItems,
            method: method.uppercased(), body: payload, contentType: payload == nil ? nil : "application/json",
            timeout: timeout
        )
        let (data, http) = try await perform(request, host: connection.host)
        return RawResponse(status: http.statusCode, data: data, contentType: http.value(forHTTPHeaderField: "Content-Type"))
    }

    func freeMemory(connection: ServerConnection, token: String?, unloadModels: Bool, freeMemory: Bool) async throws {
        let response = try await rawRequest(
            connection: connection, token: token, method: "POST", path: "/free",
            body: ["unload_models": unloadModels, "free_memory": freeMemory]
        )
        guard (200...299).contains(response.status) else {
            throw ComfyAPIError.serverError(response.status, "The server couldn’t free memory")
        }
    }

    /// Names in one model folder, in server order. Uses `/models/{folder}`, which every ComfyUI serves. That one lists
    /// a folder just as the loader of its files does.
    func listModelNames(
        connection: ServerConnection, token: String?, folder: String, from routes: [String] = ["/experiment/models", "/models"]
    ) async throws -> [String] {
        guard !folder.isEmpty, !folder.contains("/"), folder != ".", folder != ".." else { return [] }
        for route in routes {
            let response = try await rawRequest(connection: connection, token: token, path: "\(route)/\(folder)", timeout: 15)
            guard (200...299).contains(response.status), let items = response.json as? [Any] else { continue }
            var seen = Set<String>()
            return items.compactMap { item -> String? in
                let name = (item as? String) ?? ((item as? [String: Any])?["name"] as? String)
                guard let name, seen.insert(name).inserted else { return nil }
                return name
            }
        }
        throw ComfyAPIError.serverError(404, "The server didn’t list \(folder)")
    }

    /// Model folder names. Older servers only answer `/models`.
    func listModelFolders(connection: ServerConnection, token: String?) async throws -> [String] {
        if let folders = try? await fetchModelFolderNames(connection: connection, token: token), !folders.isEmpty {
            return folders
        }
        let response = try await rawRequest(connection: connection, token: token, path: "/models", timeout: 10)
        guard (200...299).contains(response.status), let items = response.json as? [String] else {
            throw ComfyAPIError.invalidResponse
        }
        return items
    }
}
