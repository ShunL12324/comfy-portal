import Foundation

struct ComfyServerStats: Equatable {
    let comfyVersion: String?
    let gpuName: String?
    let vramText: String?
    var latencyMs: Int? = nil
    var vramUsedBytes: Int64? = nil
    var vramTotalBytes: Int64? = nil
    var vramUsedGB: Double? = nil
    var vramTotalGB: Double? = nil
    var ramUsedGB: Double? = nil
    var ramTotalGB: Double? = nil
    /// The graphics have no memory of their own.
    var sharesMemory = false
}

struct ComfyOutputFile: Equatable, Hashable {
    let filename: String
    let subfolder: String
    let type: String
    let kind: MediaKind
    var nodeId: String? = nil
}

struct ComfyQueueSnapshot: Equatable {
    let runningPromptIDs: [String]
    let pendingPromptIDs: [String]
}

enum ComfyExecutionEvent: Equatable {
    case status(queueRemaining: Int, sid: String?)
    case started(promptId: String)
    case nodeExecuting(promptId: String?, nodeId: String?)
    case progress(promptId: String?, value: Int, max: Int, nodeId: String?)
    case progressState(promptId: String?, nodes: [ComfyNodeProgressState])
    case executionCached(promptId: String?, nodes: [String])
    case executed(promptId: String?, nodeId: String?, outputs: [ComfyOutputFile])
    case executionSuccess(promptId: String)
    case interrupted(promptId: String)
    case error(promptId: String, nodeId: String?, nodeType: String?, exceptionType: String?, message: String)
    case preview(ComfyPreviewFrame)
}

struct ServerWorkflowFile: Codable, Equatable {
    let filename: String
    let modified: Double
    let size: Int
    let rawContent: String?
}

enum ComfyAPIError: LocalizedError, Equatable {
    case invalidAddress
    case unauthorized
    case extensionUnavailable
    case rejected(String)
    /// ComfyUI refused a prompt and said why.
    case refused(ComfyRunFault)
    case serverError(Int, String)
    case localNetworkDenied
    case timedOut
    case connectionRefused
    case hostNotFound
    case tlsError(String)
    case unreachable(String)
    case invalidResponse
    case cancelled

    /// Returns true for Swift structured concurrency cancellation (`CancellationError`),
    /// `URLSession` cancellation (`URLError.cancelled` / `NSURLErrorCancelled` -999),
    /// or `ComfyAPIError.cancelled` — including wrapped underlying errors.
    static func isCancellationError(_ error: Error) -> Bool {
        if error is CancellationError { return true }
        if let api = error as? ComfyAPIError, api == .cancelled { return true }
        if let urlErr = error as? URLError, urlErr.code == .cancelled { return true }
        let nsErr = error as NSError
        if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled { return true }
        if let underlying = nsErr.userInfo[NSUnderlyingErrorKey] as? Error {
            return isCancellationError(underlying)
        }
        return false
    }

    var failureReason: ComfyConnectionFailureReason {
        switch self {
        case .localNetworkDenied: return .localNetworkDenied
        case .timedOut: return .timedOut
        case .connectionRefused: return .connectionRefused
        case .hostNotFound: return .hostNotFound
        case .tlsError: return .tlsError
        case .unauthorized: return .unauthorized
        case .serverError: return .serverError
        default: return .unknown
        }
    }

    var errorDescription: String? {
        switch self {
        case .invalidAddress:
            return "Enter a valid ComfyUI server address (for example studio.local:8188)."
        case .unauthorized:
            return ComfyConnectionFailureReason.unauthorized.userDetail
        case .extensionUnavailable:
            return "Comfy Portal extension is not installed on this server."
        case .rejected(let msg):
            return msg
        case .refused(let fault):
            return fault.message
        case .serverError(let code, let msg):
            return "Server returned HTTP \(code): \(msg)"
        case .localNetworkDenied:
            return ComfyConnectionFailureReason.localNetworkDenied.userDetail
        case .timedOut:
            return ComfyConnectionFailureReason.timedOut.userDetail
        case .connectionRefused:
            return ComfyConnectionFailureReason.connectionRefused.userDetail
        case .hostNotFound:
            return ComfyConnectionFailureReason.hostNotFound.userDetail
        case .tlsError(let detail):
            return detail.isEmpty ? ComfyConnectionFailureReason.tlsError.userDetail : detail
        case .unreachable(let msg):
            return msg
        case .invalidResponse:
            return "Unexpected response from ComfyUI server."
        case .cancelled:
            return "Request cancelled."
        }
    }

    /// Classifies raw `URLError` / POSIX network errors into actionable causes.
    static func classifyNetworkError(_ error: Error, host: String) -> ComfyAPIError {
        if isCancellationError(error) { return .cancelled }
        if let api = error as? ComfyAPIError { return api }
        let nsErr = error as NSError
        let isPrivate = ServerSchemeResolver.isPrivateHost(host)

        // Inspect underlying POSIX / Network framework error codes
        func extractPOSIXCode(_ err: NSError) -> Int? {
            if err.domain == NSPOSIXErrorDomain { return err.code }
            if let under = err.userInfo[NSUnderlyingErrorKey] as? NSError {
                if let nested = extractPOSIXCode(under) { return nested }
            }
            if let streamCode = err.userInfo["_kCFStreamErrorCodeKey"] as? Int,
               let domain = err.userInfo["_kCFStreamErrorDomainKey"] as? Int,
               domain == 1 { // POSIX domain
                return streamCode
            }
            return nil
        }

        let posix = extractPOSIXCode(nsErr)
        let desc = nsErr.localizedDescription.lowercased()

        // iOS Local Network Privacy denial surfaces as POSIX EPERM(1), ENETUNREACH(51), EHOSTUNREACH(65),
        // or NSURLErrorCannotConnectToHost / NotConnectedToInternet with "local network" / EPERM on private LAN IPs.
        if isPrivate, (posix == 1 || posix == 51 || posix == 65 || desc.contains("local network") || desc.contains("operation not permitted")) {
            return .localNetworkDenied
        }
        if posix == 61 { // ECONNREFUSED
            return .connectionRefused
        }
        if nsErr.domain == NSURLErrorDomain {
            switch nsErr.code {
            case NSURLErrorTimedOut:
                return .timedOut
            case NSURLErrorCannotFindHost, NSURLErrorDNSLookupFailed:
                return .hostNotFound
            case NSURLErrorSecureConnectionFailed,
                 NSURLErrorServerCertificateHasBadDate,
                 NSURLErrorServerCertificateUntrusted,
                 NSURLErrorServerCertificateHasUnknownRoot,
                 NSURLErrorServerCertificateNotYetValid,
                 NSURLErrorClientCertificateRejected,
                 NSURLErrorClientCertificateRequired:
                return .tlsError(ComfyConnectionFailureReason.tlsError.userDetail)
            case NSURLErrorCannotConnectToHost:
                return .connectionRefused
            case NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost:
                if isPrivate && posix == 1 {
                    return .localNetworkDenied
                }
                return .unreachable("Network unavailable. Check Wi-Fi and try again.")
            default:
                break
            }
        }
        return .unreachable("Couldn't reach this server. Check the address or save offline.")
    }
}

/// Per-download task delegate that preserves `SafeCredentialRedirectDelegate` redirect safety
/// and forwards throttled progress updates while `URLSession.download(for:delegate:)` streams straight to disk.
private final class MediaDownloadProgressDelegate: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    private let onProgress: @Sendable (Double) -> Void
    private let lock = NSLock()
    private var lastReportedFraction: Double = -1
    private var lastReportedUptime: TimeInterval = 0

    init(onProgress: @escaping @Sendable (Double) -> Void) {
        self.onProgress = onProgress
    }

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        SafeCredentialRedirectDelegate.shared.urlSession(
            session,
            task: task,
            willPerformHTTPRedirection: response,
            newRequest: request,
            completionHandler: completionHandler
        )
    }

    func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didWriteData bytesWritten: Int64,
        totalBytesWritten: Int64,
        totalBytesExpectedToWrite: Int64
    ) {
        guard totalBytesExpectedToWrite > 0 else { return }
        let fraction = min(1.0, max(0.0, Double(totalBytesWritten) / Double(totalBytesExpectedToWrite)))
        let now = ProcessInfo.processInfo.systemUptime
        let shouldEmit: Bool = {
            lock.lock()
            defer { lock.unlock() }
            let delta = fraction - lastReportedFraction
            if lastReportedFraction < 0 || fraction >= 1.0 || delta >= 0.01 || (now - lastReportedUptime) >= 0.05 {
                lastReportedFraction = fraction
                lastReportedUptime = now
                return true
            }
            return false
        }()
        if shouldEmit {
            onProgress(fraction)
        }
    }

    func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didFinishDownloadingTo location: URL
    ) {
        // Async `URLSession.download(for:delegate:)` returns the file URL directly.
    }
}

/// Real ComfyUI HTTP & WebSocket client supporting HTTP/HTTPS, Bearer/query token auth,
/// `/system_stats`, `/object_info`, `/prompt`, `/queue`, `/interrupt`, `/history/{id}`,
/// `/view`, streaming multipart `/upload/image`, and `/ws?clientId=...` real-time execution streaming.
final class ComfyAPIClient {
    static let apiRequestTimeout: TimeInterval = 15
    static let apiResourceTimeout: TimeInterval = 120
    static let mediaRequestTimeout: TimeInterval = 60
    static let mediaResourceTimeout: TimeInterval = 900

    static let uploadStagingPrefix = "portal-upload-"
    static let multipartTempPrefix = "portal-multipart-"
    static let downloadTempPrefix = "portal-download-"

    let session: URLSession
    let mediaSession: URLSession
    let clientId: String

    var apiResourceTimeoutInterval: TimeInterval { session.configuration.timeoutIntervalForResource }
    var mediaResourceTimeoutInterval: TimeInterval { mediaSession.configuration.timeoutIntervalForResource }

    init(session: URLSession? = nil, mediaSession: URLSession? = nil, clientId: String = UUID().uuidString) {
        if let session {
            self.session = session
        } else {
            let cfg = URLSessionConfiguration.default
            cfg.timeoutIntervalForRequest = Self.apiRequestTimeout
            cfg.timeoutIntervalForResource = Self.apiResourceTimeout
            self.session = URLSession(configuration: cfg, delegate: SafeCredentialRedirectDelegate.shared, delegateQueue: nil)
        }
        if let mediaSession {
            self.mediaSession = mediaSession
        } else if let session {
            // Preserve MockURLProtocol / custom session injection in unit tests.
            self.mediaSession = session
        } else {
            let mediaCfg = URLSessionConfiguration.default
            mediaCfg.timeoutIntervalForRequest = Self.mediaRequestTimeout
            mediaCfg.timeoutIntervalForResource = Self.mediaResourceTimeout
            self.mediaSession = URLSession(configuration: mediaCfg, delegate: SafeCredentialRedirectDelegate.shared, delegateQueue: nil)
        }
        self.clientId = clientId
    }

    /// Removes stale temporary staging/multipart/download files left over from interrupted transfers.
    @discardableResult
    static func cleanupStaleTemporaryFiles(
        in directory: URL = FileManager.default.temporaryDirectory,
        prefixes: [String] = [uploadStagingPrefix, multipartTempPrefix, downloadTempPrefix]
    ) -> Int {
        guard let entries = try? FileManager.default.contentsOfDirectory(
            at: directory,
            includingPropertiesForKeys: nil,
            options: [.skipsSubdirectoryDescendants]
        ) else {
            return 0
        }
        var removed = 0
        for fileURL in entries {
            let name = fileURL.lastPathComponent
            guard prefixes.contains(where: { name.hasPrefix($0) }) else { continue }
            if (try? FileManager.default.removeItem(at: fileURL)) != nil {
                removed += 1
            }
        }
        return removed
    }

    // MARK: - Helpers

    func makeRequest(
        connection: ServerConnection,
        token: String?,
        path: String,
        queryItems: [URLQueryItem] = [],
        method: String = "GET",
        body: Data? = nil,
        contentType: String? = nil,
        timeout: TimeInterval = 15
    ) throws -> URLRequest {
        guard let base = connection.normalizedBaseURL,
              var comps = URLComponents(url: base, resolvingAgainstBaseURL: false) else {
            throw ComfyAPIError.invalidAddress
        }
        let basePath = comps.path == "/" ? "" : comps.path
        let cleanPath = path.hasPrefix("/") ? path : "/\(path)"
        comps.path = basePath + cleanPath
        // Never place bearer tokens into URL query strings (keeps tokens out of system URL error logs).
        if !queryItems.isEmpty { comps.queryItems = queryItems }
        guard let url = comps.url else { throw ComfyAPIError.invalidAddress }

        var req = URLRequest(url: url, timeoutInterval: timeout)
        req.httpMethod = method
        if let token, !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let contentType {
            req.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        req.httpBody = body
        return req
    }

    func perform(_ request: URLRequest, host: String = "") async throws -> (Data, HTTPURLResponse) {
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else {
                throw ComfyAPIError.invalidResponse
            }
            if http.statusCode == 401 || http.statusCode == 403 {
                throw ComfyAPIError.unauthorized
            }
            return (data, http)
        } catch let err as ComfyAPIError {
            throw err
        } catch {
            if ComfyAPIError.isCancellationError(error) || Task.isCancelled {
                throw CancellationError()
            }
            let effectiveHost = host.isEmpty ? (request.url?.host ?? "") : host
            throw ComfyAPIError.classifyNetworkError(error, host: effectiveHost)
        }
    }

    // MARK: - Server Discovery, Schema & Extension Workflow Sync

    func checkSystemStats(connection: ServerConnection, token: String?, timeout: TimeInterval = 12) async throws -> ComfyServerStats {
        let req = try makeRequest(connection: connection, token: token, path: "/system_stats", timeout: timeout)
        let started = ProcessInfo.processInfo.systemUptime
        let (data, http) = try await perform(req, host: connection.host)
        let latency = Int(((ProcessInfo.processInfo.systemUptime - started) * 1_000).rounded())
        guard (200...299).contains(http.statusCode) else {
            throw ComfyAPIError.serverError(http.statusCode, "Could not read system stats")
        }
        return Self.parseSystemStats(data: data, latencyMs: latency)
    }

    /// Lightweight non-blocking `/system_stats` probe for Halo header hardware telemetry.
    /// Returns `nil` when unreachable or unsupported without throwing or disrupting the UI.
    func probeSystemStats(connection: ServerConnection, token: String?, timeout: TimeInterval = 5) async -> ComfyServerStats? {
        try? await checkSystemStats(connection: connection, token: token, timeout: timeout)
    }

    /// Pure parser for ComfyUI `/system_stats` JSON. Gracefully returns `nil` hardware fields
    /// when a server omits `devices` or memory stats (so UI falls back to plain "Online").
    static func parseSystemStats(data: Data, latencyMs: Int? = nil) -> ComfyServerStats {
        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return ComfyServerStats(comfyVersion: nil, gpuName: nil, vramText: nil, latencyMs: latencyMs)
        }
        let sys = json["system"] as? [String: Any]
        let rawVersion = (sys?["comfyui_version"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let version = (rawVersion?.isEmpty == false) ? rawVersion : nil

        let devices = json["devices"] as? [[String: Any]] ?? []
        let names = devices
            .compactMap { ($0["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        let gpu = names.isEmpty ? nil : names.joined(separator: " · ")

        let totals = devices.compactMap { dev -> Double? in
            if let v = (dev["vram_total"] as? NSNumber)?.doubleValue, v.isFinite, v > 0 { return v }
            if let tv = (dev["torch_vram_total"] as? NSNumber)?.doubleValue, tv.isFinite, tv > 0 { return tv }
            return nil
        }
        let frees = devices.compactMap { dev -> Double? in
            if let v = (dev["vram_free"] as? NSNumber)?.doubleValue, v.isFinite, v >= 0 { return v }
            if let tv = (dev["torch_vram_free"] as? NSNumber)?.doubleValue, tv.isFinite, tv >= 0 { return tv }
            return nil
        }

        let gib = 1_073_741_824.0
        var vramTotalBytes: Int64? = nil
        var vramUsedBytes: Int64? = nil
        var vramTotalGB: Double? = nil
        var vramUsedGB: Double? = nil
        var vramText: String? = nil

        if !devices.isEmpty && totals.count == devices.count {
            let totalSum = totals.reduce(0, +)
            if totalSum.isFinite && totalSum > 0 {
                vramTotalBytes = Int64(totalSum.rounded())
                let totalGB = totalSum / gib
                vramTotalGB = totalGB
                vramText = String(format: "%.0f GB VRAM", totalGB)
                if frees.count == devices.count {
                    let freeSum = frees.reduce(0, +)
                    let usedSum = max(0, totalSum - freeSum)
                    vramUsedBytes = Int64(usedSum.rounded())
                    vramUsedGB = usedSum / gib
                }
            }
        }

        func ram(_ key: String) -> Double? {
            guard let bytes = (sys?[key] as? NSNumber)?.doubleValue, bytes.isFinite, bytes >= 0 else { return nil }
            return bytes / gib
        }
        let ramTotal = ram("ram_total")
        let kinds = devices.compactMap { ($0["type"] as? String)?.lowercased() }

        return ComfyServerStats(
            comfyVersion: version,
            gpuName: gpu,
            vramText: vramText,
            latencyMs: latencyMs,
            vramUsedBytes: vramUsedBytes,
            vramTotalBytes: vramTotalBytes,
            vramUsedGB: vramUsedGB,
            vramTotalGB: vramTotalGB,
            ramUsedGB: ram("ram_free").flatMap { free in ramTotal.map { max(0, $0 - free) } },
            ramTotalGB: ramTotal,
            sharesMemory: !kinds.isEmpty && kinds.allSatisfy { $0 == "mps" || $0 == "cpu" }
        )
    }

    /// Ports legacy `listWorkflows` (`src/services/comfy-api.ts:206-252`):
    /// `GET /api/cpe/workflow/list` (Bearer token, 10s timeout, 404/405 -> `.extensionUnavailable`).
    func listServerWorkflows(connection: ServerConnection, token: String?) async throws -> [ServerWorkflowFile] {
        let req = try makeRequest(
            connection: connection,
            token: token,
            path: "/api/cpe/workflow/list",
            contentType: "application/json",
            timeout: 10
        )
        let (data, http) = try await perform(req, host: connection.host)
        if http.statusCode == 404 || http.statusCode == 405 {
            throw ComfyAPIError.extensionUnavailable
        }
        guard (200...299).contains(http.statusCode) else {
            let body = String(data: data, encoding: .utf8) ?? ""
            throw ComfyAPIError.serverError(http.statusCode, body.isEmpty ? "Failed to list workflows" : body)
        }
        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              (json["status"] as? String) == "success",
              let rawList = json["workflows"] as? [[String: Any]] else {
            throw ComfyAPIError.serverError(http.statusCode, "Server reported an error listing workflows")
        }
        var results: [ServerWorkflowFile] = []
        for item in rawList {
            guard let filename = item["filename"] as? String,
                  !filename.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  let modifiedNum = item["modified"] as? NSNumber,
                  modifiedNum.doubleValue.isFinite,
                  let sizeNum = item["size"] as? NSNumber,
                  sizeNum.doubleValue.isFinite else {
                throw ComfyAPIError.invalidResponse
            }
            if let rawAny = item["raw_content"], !(rawAny is NSNull), !(rawAny is String) {
                throw ComfyAPIError.invalidResponse
            }
            results.append(ServerWorkflowFile(
                filename: filename,
                modified: modifiedNum.doubleValue,
                size: sizeNum.intValue,
                rawContent: item["raw_content"] as? String
            ))
        }
        return results
    }

    /// Ports legacy `getAndConvertWorkflow` (`src/services/comfy-api.ts:270-315`):
    /// `GET /cpe/workflow/get-and-convert?filename=...` (Bearer token, 10s timeout).
    func getAndConvertServerWorkflow(connection: ServerConnection, token: String?, filename: String) async throws -> Data {
        let req = try makeRequest(
            connection: connection,
            token: token,
            path: "/cpe/workflow/get-and-convert",
            queryItems: [URLQueryItem(name: "filename", value: filename)],
            contentType: "application/json",
            timeout: 10
        )
        let (data, http) = try await perform(req, host: connection.host)
        if http.statusCode == 404 || http.statusCode == 405 {
            throw ComfyAPIError.extensionUnavailable
        }
        guard (200...299).contains(http.statusCode) else {
            var details = String(data: data, encoding: .utf8) ?? ""
            if let errJson = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let msg = errJson["message"] as? String {
                details = msg
                if let extra = errJson["details"] as? String, !extra.isEmpty {
                    details += " (\(extra))"
                }
            }
            throw ComfyAPIError.serverError(http.statusCode, details.isEmpty ? "Failed to convert workflow" : details)
        }
        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              (json["status"] as? String) == "success",
              let payload = json["data"] as? [String: Any],
              let workflowObj = payload["workflow"],
              JSONSerialization.isValidJSONObject(workflowObj),
              let workflowData = try? JSONSerialization.data(withJSONObject: workflowObj) else {
            let msg = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["message"] as? String
            throw ComfyAPIError.rejected(msg ?? "Converted workflow is empty.")
        }
        return workflowData
    }

    func fetchObjectInfoClasses(connection: ServerConnection, token: String?) async throws -> [String: NodeClassSchema] {
        let req = try makeRequest(connection: connection, token: token, path: "/object_info", timeout: 20)
        let (data, http) = try await perform(req, host: connection.host)
        guard (200...299).contains(http.statusCode) else {
            throw ComfyAPIError.serverError(http.statusCode, "Could not load node schema")
        }
        return ComfyWorkflowParser.parseObjectInfoClasses(data)
    }

    func fetchObjectInfo(connection: ServerConnection, token: String?) async throws -> [String: [String: NodeInputSchema]] {
        let classes = try await fetchObjectInfoClasses(connection: connection, token: token)
        var out: [String: [String: NodeInputSchema]] = [:]
        for (ct, cls) in classes {
            let nonLink = cls.inputs.filter { $0.value.kind != .link }
            if !nonLink.isEmpty { out[ct] = nonLink }
        }
        return out
    }

    // MARK: - Prompt Submission, Queue, Interrupt, History, View, Upload

    func submitPrompt(
        connection: ServerConnection, token: String?, prompt: [String: Any],
        requestedPromptId: String? = nil, executionClientId: String? = nil
    ) async throws -> String {
        var payload: [String: Any] = [
            "prompt": prompt,
            "client_id": executionClientId ?? clientId
        ]
        // ComfyUI rejects anything but a canonical lowercase UUID; an id that is not a UUID at all is left
        // out so the server mints one (the receipt below carries it back).
        if let promptId = PortalPromptID.canonical(requestedPromptId) { payload["prompt_id"] = promptId }
        let body = try JSONSerialization.data(withJSONObject: payload)
        let req = try makeRequest(
            connection: connection,
            token: token,
            path: "/prompt",
            method: "POST",
            body: body,
            contentType: "application/json",
            timeout: 20
        )
        let (data, http) = try await perform(req)
        if http.statusCode == 400 {
            throw ComfyAPIError.refused(ComfyRunFault(refusal: data) ?? ComfyRunFault(message: "The server rejected this workflow."))
        }
        guard (200...299).contains(http.statusCode),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let promptId = obj["prompt_id"] as? String else {
            throw ComfyAPIError.serverError(http.statusCode, parseRejectionReason(data) ?? "Prompt submission failed")
        }
        return promptId
    }

    func fetchQueue(connection: ServerConnection, token: String?) async throws -> ComfyQueueSnapshot {
        let req = try makeRequest(connection: connection, token: token, path: "/queue", timeout: 10)
        let (data, http) = try await perform(req)
        guard (200...299).contains(http.statusCode),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw ComfyAPIError.invalidResponse
        }
        guard let runningItems = obj["queue_running"] as? [[Any]],
              let pendingItems = obj["queue_pending"] as? [[Any]] else {
            throw ComfyAPIError.invalidResponse
        }
        let running = runningItems.compactMap { $0.count > 1 ? $0[1] as? String : nil }
        let pending = pendingItems.sorted {
            let left = ($0.first as? NSNumber)?.doubleValue ?? .infinity
            let right = ($1.first as? NSNumber)?.doubleValue ?? .infinity
            return left < right
        }.compactMap { $0.count > 1 ? $0[1] as? String : nil }
        guard running.count == runningItems.count, pending.count == pendingItems.count else {
            throw ComfyAPIError.invalidResponse
        }
        return ComfyQueueSnapshot(runningPromptIDs: running, pendingPromptIDs: pending)
    }

    static func supportsTargetedInterrupt(version: String?) -> Bool {
        guard let version,
              let prefix = version.trimmingCharacters(in: .whitespacesAndNewlines)
                .range(of: #"^v?[0-9]+\.[0-9]+(\.[0-9]+)?"#, options: .regularExpression) else { return false }
        let trimmed = version.trimmingCharacters(in: .whitespacesAndNewlines)
        let parts = trimmed[prefix].drop(while: { $0 == "v" }).split(separator: ".")
        guard let major = Int(parts[0]), let minor = Int(parts[1]) else { return false }
        let patch = parts.count == 3 ? Int(parts[2]) ?? 0 : 0
        return (major, minor, patch) >= (0, 3, 57)
    }

    func interrupt(connection: ServerConnection, token: String?, promptId: String) async throws {
        let stats = try await checkSystemStats(connection: connection, token: token)
        guard Self.supportsTargetedInterrupt(version: stats.comfyVersion) else {
            throw ComfyAPIError.rejected("Stopping a running job requires ComfyUI 0.3.57 or newer.")
        }
        let body = try JSONSerialization.data(withJSONObject: ["prompt_id": promptId])
        let req = try makeRequest(
            connection: connection, token: token, path: "/interrupt", method: "POST",
            body: body, contentType: "application/json", timeout: 10
        )
        let (_, http) = try await perform(req)
        guard (200...299).contains(http.statusCode) else {
            throw ComfyAPIError.serverError(http.statusCode, "Interrupt failed")
        }
    }

    func deleteFromQueue(connection: ServerConnection, token: String?, promptId: String) async throws {
        try await deleteQueueItems(connection: connection, token: token, promptIds: [promptId])
    }

    func deleteQueueItems(connection: ServerConnection, token: String?, promptIds: [String]) async throws {
        guard !promptIds.isEmpty else { return }
        let body = try JSONSerialization.data(withJSONObject: ["delete": promptIds])
        let req = try makeRequest(
            connection: connection,
            token: token,
            path: "/queue",
            method: "POST",
            body: body,
            contentType: "application/json",
            timeout: 10
        )
        let (_, http) = try await perform(req)
        guard (200...299).contains(http.statusCode) else {
            throw ComfyAPIError.serverError(http.statusCode, "Could not remove pending item")
        }
    }

    enum HistoryOutcome: Equatable {
        case pending
        case success([ComfyOutputFile])
        case interrupted
        case interruptedWithOutputs([ComfyOutputFile])
        case error(ComfyRunFault)
    }

    func fetchHistory(connection: ServerConnection, token: String?, promptId: String) async throws -> HistoryOutcome {
        let req = try makeRequest(connection: connection, token: token, path: "/history/\(promptId)", timeout: 12)
        let (data, http) = try await perform(req)
        guard (200...299).contains(http.statusCode),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw ComfyAPIError.invalidResponse
        }
        guard let entry = root[promptId] as? [String: Any] else {
            return .pending
        }
        return Self.classifyHistoryEntry(entry)
    }

    static func classifyHistoryEntry(_ entry: [String: Any]) -> HistoryOutcome {
        let status = entry["status"] as? [String: Any]
        let statusStr = status?["status_str"] as? String
        let messages = status?["messages"] as? [[Any]] ?? []
        let outputsDict = entry["outputs"] as? [String: Any] ?? [:]
        var files: [ComfyOutputFile] = []
        for (nodeId, nodeOut) in outputsDict.sorted(by: { $0.key.localizedStandardCompare($1.key) == .orderedAscending }) {
            guard let dict = nodeOut as? [String: Any] else { continue }
            files.append(contentsOf: Self.extractOutputFiles(from: dict, nodeId: nodeId))
        }
        if statusStr == "error" {
            if messages.contains(where: { ($0.first as? String) == "execution_interrupted" }) {
                return files.isEmpty ? .interrupted : .interruptedWithOutputs(files)
            }
            if !messages.contains(where: { ($0.first as? String) == "execution_success" }) {
                let errPayload = messages.first(where: { ($0.first as? String) == "execution_error" })?.dropFirst().first as? [String: Any]
                return .error(ComfyRunFault(execution: errPayload ?? [:]))
            }
        }
        return .success(files)
    }

    static func extractOutputFiles(from outputDict: [String: Any], nodeId: String? = nil) -> [ComfyOutputFile] {
        var result: [ComfyOutputFile] = []
        let groups: [(String, MediaKind)] = [("images", .image), ("gifs", .video), ("videos", .video), ("audio", .audio), ("audios", .audio)]
        for (key, kind) in groups {
            guard let arr = outputDict[key] as? [[String: Any]] else { continue }
            for item in arr {
                guard let filename = item["filename"] as? String, !filename.isEmpty else { continue }
                let subfolder = item["subfolder"] as? String ?? ""
                let type = item["type"] as? String ?? "output"
                let resolvedKind = MediaKind.fromFilename(filename, fallback: kind)
                result.append(ComfyOutputFile(filename: filename, subfolder: subfolder, type: type, kind: resolvedKind, nodeId: nodeId))
            }
        }
        return result
    }

    func downloadOutput(
        connection: ServerConnection, token: String?, file: ComfyOutputFile,
        onProgress: @escaping @Sendable (Double) -> Void
    ) async throws -> URL {
        let req = try makeRequest(
            connection: connection,
            token: token,
            path: "/view",
            queryItems: [
                URLQueryItem(name: "filename", value: file.filename),
                URLQueryItem(name: "subfolder", value: file.subfolder),
                URLQueryItem(name: "type", value: file.type)
            ],
            timeout: Self.mediaRequestTimeout
        )
        let progressDelegate = MediaDownloadProgressDelegate(onProgress: onProgress)
        let tempURL: URL
        let response: URLResponse
        do {
            (tempURL, response) = try await mediaSession.download(for: req, delegate: progressDelegate)
        } catch let err as ComfyAPIError {
            throw err
        } catch {
            if ComfyAPIError.isCancellationError(error) || Task.isCancelled {
                throw CancellationError()
            }
            throw ComfyAPIError.classifyNetworkError(error, host: connection.host)
        }

        guard let http = response as? HTTPURLResponse else {
            try? FileManager.default.removeItem(at: tempURL)
            throw ComfyAPIError.invalidResponse
        }
        if http.statusCode == 401 || http.statusCode == 403 {
            try? FileManager.default.removeItem(at: tempURL)
            throw ComfyAPIError.unauthorized
        }
        guard (200...299).contains(http.statusCode) else {
            try? FileManager.default.removeItem(at: tempURL)
            throw ComfyAPIError.invalidResponse
        }

        let destURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("\(Self.downloadTempPrefix)\(UUID().uuidString)")
        do {
            try FileManager.default.moveItem(at: tempURL, to: destURL)
            let attrs = try FileManager.default.attributesOfItem(atPath: destURL.path)
            let fileSize = (attrs[.size] as? NSNumber)?.int64Value ?? 0
            guard fileSize > 0 else {
                try? FileManager.default.removeItem(at: destURL)
                throw ComfyAPIError.invalidResponse
            }
            onProgress(1.0)
            return destURL
        } catch {
            try? FileManager.default.removeItem(at: tempURL)
            try? FileManager.default.removeItem(at: destURL)
            throw error
        }
    }

    /// Streams a source file into a temporary RFC 7578 multipart/form-data file in fixed 256 KB chunks
    /// so uploading large videos uses constant memory (zero double-buffering).
    static func buildMultipartFile(
        sourceFileURL: URL,
        filename: String,
        mimeType: String,
        boundary: String = "ComfyPortalBoundary-\(UUID().uuidString)",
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

            // A file of the same name on the server stays. The server then gives this one a new name, and answers with it.
            let preamble =
                "--\(boundary)\r\n" +
                "Content-Disposition: form-data; name=\"type\"\r\n\r\ninput\r\n" +
                "--\(boundary)\r\n" +
                "Content-Disposition: form-data; name=\"overwrite\"\r\n\r\nfalse\r\n" +
                "--\(boundary)\r\n" +
                "Content-Disposition: form-data; name=\"image\"; filename=\"\(safeFilename)\"\r\n" +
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

    /// Streams an on-disk media file to ComfyUI's `/upload/image` endpoint using `URLSession.upload(for:fromFile:)`
    /// over the long-timeout `mediaSession`, always cleaning up the temporary multipart body file.
    func uploadMediaFile(
        connection: ServerConnection,
        token: String?,
        fileURL: URL,
        filename: String,
        mimeType: String
    ) async throws -> String {
        let multipart = try await Task.detached(priority: .userInitiated) {
            try Self.buildMultipartFile(
                sourceFileURL: fileURL,
                filename: filename,
                mimeType: mimeType
            )
        }.value
        defer { try? FileManager.default.removeItem(at: multipart.fileURL) }

        var req = try makeRequest(
            connection: connection,
            token: token,
            path: "/upload/image",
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
        guard (200...299).contains(http.statusCode),
              let obj = try? JSONSerialization.jsonObject(with: respData) as? [String: Any],
              let uploadedName = obj["name"] as? String else {
            throw ComfyAPIError.serverError(http.statusCode, "Image upload failed")
        }
        return uploadedName
    }

    /// Shared multipart upload for LoadImage, LoadVideo, and LoadAudio inputs into ComfyUI's `input` folder.
    /// Writes in-memory data to a temporary file and streams via `uploadMediaFile` so the payload is never duplicated in RAM.
    func uploadMedia(
        connection: ServerConnection,
        token: String?,
        data: Data,
        filename: String,
        mimeType: String
    ) async throws -> String {
        let ext = (filename as NSString).pathExtension
        let stagingURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("\(Self.uploadStagingPrefix)\(UUID().uuidString)\(ext.isEmpty ? "" : ".\(ext)")")
        try await Task.detached(priority: .userInitiated) {
            try data.write(to: stagingURL, options: .atomic)
        }.value
        defer { try? FileManager.default.removeItem(at: stagingURL) }

        return try await uploadMediaFile(
            connection: connection,
            token: token,
            fileURL: stagingURL,
            filename: filename,
            mimeType: mimeType
        )
    }

    // MARK: - Real-time WebSocket Stream

    func connectWebSocket(
        connection: ServerConnection,
        token: String?,
        executionClientId: String? = nil,
        onRegistered: (@Sendable () -> Void)? = nil
    ) -> AsyncStream<ComfyExecutionEvent> {
        AsyncStream { continuation in
            guard let base = connection.normalizedBaseURL,
                  var comps = URLComponents(url: base, resolvingAgainstBaseURL: false) else {
                continuation.finish()
                return
            }
            let basePath = comps.path == "/" ? "" : comps.path
            comps.scheme = (comps.scheme == "https") ? "wss" : "ws"
            comps.path = basePath + "/ws"
            comps.queryItems = [URLQueryItem(name: "clientId", value: executionClientId ?? clientId)]
            guard let wsURL = comps.url else {
                continuation.finish()
                return
            }

            var req = URLRequest(url: wsURL)
            if let token, !token.isEmpty {
                req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            }
            let task = session.webSocketTask(with: req)
            task.resume()

            let expectedSid = executionClientId ?? clientId
            let reader = Task {
                var notifiedRegistration = false
                while !Task.isCancelled {
                    do {
                        let message = try await task.receive()
                        switch message {
                        case .string(let text):
                            if let event = Self.parseWSFrame(text) {
                                if case .status(_, let sid) = event, !notifiedRegistration,
                                   sid == nil || sid == expectedSid {
                                    notifiedRegistration = true
                                    onRegistered?()
                                }
                                continuation.yield(event)
                            }
                        case .data(let data):
                            continuation.yield(.preview(ComfyPreviewFrame(data)))
                        @unknown default:
                            break
                        }
                    } catch {
                        break
                    }
                }
                task.cancel(with: .normalClosure, reason: nil)
                continuation.finish()
            }

            continuation.onTermination = { _ in
                reader.cancel()
                task.cancel(with: .normalClosure, reason: nil)
            }
        }
    }

    static func parseWSFrame(_ text: String) -> ComfyExecutionEvent? {
        if text.hasPrefix("o") || text == "[]" || text.hasPrefix("primus") {
            return nil
        }
        guard let data = text.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = obj["type"] as? String else {
            return nil
        }
        let payload = obj["data"] as? [String: Any] ?? [:]

        if type == "status" {
            let statusObj = payload["status"] as? [String: Any]
            let execInfo = statusObj?["exec_info"] as? [String: Any]
            let remaining = (execInfo?["queue_remaining"] as? NSNumber)?.intValue ?? 0
            let sid = payload["sid"] as? String
            return .status(queueRemaining: max(0, remaining), sid: sid)
        }

        let promptId = payload["prompt_id"] as? String

        // JSON booleans also bridge to NSNumber. Never treat true as node 1
        // or a missing step as zero, which would reset a running sampler.
        func number(_ value: Any?) -> NSNumber? {
            guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
            return n
        }
        func nodeID(_ value: Any?) -> String? {
            if let text = value as? String { return text.isEmpty ? nil : text }
            return number(value)?.stringValue
        }

        switch type {
        case "execution_start":
            guard let promptId else { return nil }
            return .started(promptId: promptId)

        case "executing":
            // Only an explicit null signals completion, never a missing or malformed node.
            if payload["node"] is NSNull {
                return .nodeExecuting(promptId: promptId, nodeId: nil)
            }
            guard let node = nodeID(payload["node"]) else { return nil }
            return .nodeExecuting(promptId: promptId, nodeId: node)

        case "progress":
            guard let rawValue = number(payload["value"]), let rawMax = number(payload["max"]),
                  let value = Int(exactly: rawValue), let maximum = Int(exactly: rawMax),
                  maximum > 0, value >= 0, value <= maximum else { return nil }
            return .progress(promptId: promptId, value: value, max: maximum, nodeId: nodeID(payload["node"]))

        case "progress_state":
            guard let nodes = payload["nodes"] as? [String: Any], !nodes.isEmpty else { return nil }
            let states: [ComfyNodeProgressState] = nodes.compactMap { nid, entry in
                guard !nid.isEmpty, let info = entry as? [String: Any], let state = info["state"] as? String else { return nil }
                let val = number(info["value"])?.doubleValue
                let maxV = number(info["max"])?.doubleValue
                return ComfyNodeProgressState(nodeId: nid, state: state, value: val, max: maxV)
            }.sorted { $0.nodeId < $1.nodeId }
            guard !states.isEmpty else { return nil }
            return .progressState(promptId: promptId, nodes: states)

        case "execution_cached":
            let rawNodes = payload["nodes"] as? [Any] ?? []
            let nodeIDs = rawNodes.compactMap(nodeID)
            return .executionCached(promptId: promptId, nodes: nodeIDs)

        case "executed":
            let outDict = payload["output"] as? [String: Any] ?? [:]
            let nodeId = nodeID(payload["node"])
            return .executed(promptId: promptId, nodeId: nodeId, outputs: extractOutputFiles(from: outDict, nodeId: nodeId))

        case "execution_success":
            guard let promptId else { return nil }
            return .executionSuccess(promptId: promptId)

        case "execution_interrupted":
            guard let promptId else { return nil }
            return .interrupted(promptId: promptId)

        case "execution_error":
            guard let promptId else { return nil }
            let exceptionType = (payload["exception_type"] as? String)?.split(separator: ".").last.map(String.init)
            let nodeId = (payload["node_id"] as? String) ?? (payload["node_id"] as? NSNumber)?.stringValue
            let nodeType = payload["node_type"] as? String
            let raw = (payload["exception_message"] as? String) ?? (payload["error"] as? String) ?? "Server execution failed"
            return .error(
                promptId: promptId,
                nodeId: nodeId,
                nodeType: nodeType,
                exceptionType: exceptionType,
                message: SecretRedactor.sanitizeErrorMessage(raw)
            )

        default:
            return nil
        }
    }

    private func parseRejectionReason(_ data: Data) -> String? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        if let err = obj["error"] as? [String: Any], let msg = err["message"] as? String {
            return SecretRedactor.sanitizeErrorMessage(msg, fallback: "Prompt validation failed")
        }
        if let err = obj["error"] as? String {
            return SecretRedactor.sanitizeErrorMessage(err, fallback: "Prompt validation failed")
        }
        return nil
    }
}
