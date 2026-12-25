import Foundation

/// Ports legacy `src/services/server-scheme.ts` (1089) Auto HTTP/HTTPS scheme discovery with HTTPS pinning:
/// - Private / loopback / mDNS hosts try HTTP first, then HTTPS.
/// - Public hosts try HTTPS first, then HTTP.
/// - Once HTTPS answers at `(host, port)`, it is pinned and NEVER silently downgraded to HTTP on later errors.
actor ServerSchemeResolver {
    static let shared = ServerSchemeResolver()

    enum Scheme: String, Codable, Equatable {
        case http
        case https
    }

    struct SchemeRecord: Codable, Equatable {
        var scheme: Scheme
        var pinned: Bool
    }

    private let storageKey = "comfy.portal.serverSchemes.v1"
    private let unreachableRetrySeconds: TimeInterval = 15
    private var records: [String: SchemeRecord] = [:]
    private var unreachableUntil: [String: Date] = [:]
    private var inFlight: [String: Task<Scheme?, Never>] = [:]
    private var loaded = false
    private let defaults: UserDefaults
    private let probeSession: URLSession

    init(defaults: UserDefaults = .standard, session: URLSession? = nil) {
        self.defaults = defaults
        if let session {
            self.probeSession = session
        } else {
            let cfg = URLSessionConfiguration.ephemeral
            cfg.timeoutIntervalForRequest = 6
            cfg.timeoutIntervalForResource = 8
            self.probeSession = URLSession(configuration: cfg, delegate: SafeCredentialRedirectDelegate.shared, delegateQueue: nil)
        }
    }

    static func isPrivateHost(_ hostWithOptionalPortAndPath: String) -> Bool {
        let stripped = hostWithOptionalPortAndPath
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
            .split(separator: "/").first.map(String.init) ?? ""
        if stripped.hasPrefix("[") {
            let address = stripped.dropFirst().prefix { $0 != "]" }
            return address == "::1" || address.hasPrefix("fe80:") || address.hasPrefix("fc") || address.hasPrefix("fd")
        }
        let hostOnly = stripped.split(separator: ":").first.map(String.init) ?? stripped
        // A name without a dot can only be a machine nearby.
        if !hostOnly.contains(".") || [".local", ".lan", ".home.arpa", ".internal"].contains(where: hostOnly.hasSuffix) {
            return true
        }
        let parts = hostOnly.split(separator: ".").compactMap { Int($0) }
        guard parts.count == 4, parts.allSatisfy({ (0...255).contains($0) }) else {
            return false
        }
        let (a, b) = (parts[0], parts[1])
        // 100.64.0.0/10 is what Tailscale gives to its machines.
        return a == 10 || a == 127 || (a == 172 && (16...31).contains(b)) || (a == 192 && b == 168)
            || (a == 169 && b == 254) || (a == 100 && (64...127).contains(b))
    }

    private func loadIfNeeded() {
        guard !loaded else { return }
        loaded = true
        guard let data = defaults.data(forKey: storageKey),
              let saved = try? JSONDecoder().decode([String: SchemeRecord].self, from: data) else {
            return
        }
        for (k, v) in saved where records[k] == nil {
            records[k] = v
        }
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(records) {
            defaults.set(data, forKey: storageKey)
        }
    }

    private func cacheKey(for normalizedHost: String) -> String {
        normalizedHost.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    func isPinnedHTTPS(for normalizedHost: String) -> Bool {
        loadIfNeeded()
        return records[cacheKey(for: normalizedHost)]?.pinned == true
    }

    func seed(normalizedHost: String, scheme: Scheme) {
        loadIfNeeded()
        let key = cacheKey(for: normalizedHost)
        if records[key] == nil {
            records[key] = SchemeRecord(scheme: scheme, pinned: scheme == .https)
            persist()
        }
    }

    func noteSuccess(normalizedHost: String, scheme: Scheme) {
        loadIfNeeded()
        let key = cacheKey(for: normalizedHost)
        let prevPinned = records[key]?.pinned ?? false
        unreachableUntil.removeValue(forKey: key)
        records[key] = SchemeRecord(scheme: scheme, pinned: prevPinned || scheme == .https)
        persist()
    }

    /// Neither scheme answered a moment ago.
    func wasSilent(normalizedHost: String) -> Bool {
        unreachableUntil[cacheKey(for: normalizedHost)].map { $0 > Date() } ?? false
    }

    func schemeFailed(normalizedHost: String) {
        loadIfNeeded()
        let key = cacheKey(for: normalizedHost)
        if let rec = records[key], !rec.pinned {
            records.removeValue(forKey: key)
            persist()
        }
    }

    func probeScheme(normalizedHost: String, forceRefresh: Bool = false) async -> Scheme? {
        loadIfNeeded()
        let key = cacheKey(for: normalizedHost)
        if !forceRefresh, let existing = inFlight[key] {
            return await existing.value
        }
        let pinned = records[key]?.pinned ?? false
        let order: [Scheme] = pinned
            ? [.https]
            : (Self.isPrivateHost(normalizedHost) ? [.http, .https] : [.https, .http])

        let task = Task<Scheme?, Never> {
            for candidate in order {
                if await self.answers(scheme: candidate, normalizedHost: normalizedHost) {
                    return candidate
                }
            }
            return nil
        }
        inFlight[key] = task
        let result = await task.value
        inFlight.removeValue(forKey: key)

        if let found = result {
            unreachableUntil.removeValue(forKey: key)
            records[key] = SchemeRecord(scheme: found, pinned: pinned || found == .https)
            persist()
        } else {
            unreachableUntil[key] = Date().addingTimeInterval(unreachableRetrySeconds)
        }
        return result
    }

    func resolveScheme(normalizedHost: String, explicitScheme: Scheme?) async -> Scheme {
        if let explicitScheme {
            if explicitScheme == .https {
                noteSuccess(normalizedHost: normalizedHost, scheme: .https)
            }
            return explicitScheme
        }
        loadIfNeeded()
        let key = cacheKey(for: normalizedHost)
        if let known = records[key] {
            return known.scheme
        }
        let fallback: Scheme = Self.isPrivateHost(normalizedHost) ? .http : .https
        if let until = unreachableUntil[key], until > Date() {
            return fallback
        }
        return await probeScheme(normalizedHost: normalizedHost) ?? fallback
    }

    /// Probes `/system_stats` WITHOUT sending credentials. 401/403 or 200 JSON containing `"system"` confirms scheme.
    private func answers(scheme: Scheme, normalizedHost: String) async -> Bool {
        guard let base = EndpointValidator.canonicalize("\(scheme.rawValue)://\(normalizedHost)"),
              var comps = URLComponents(url: base, resolvingAgainstBaseURL: false) else {
            return false
        }
        let basePath = comps.path == "/" ? "" : comps.path
        comps.path = basePath + "/system_stats"
        guard let url = comps.url else { return false }

        var req = URLRequest(url: url, timeoutInterval: 6)
        req.httpMethod = "GET"
        do {
            let (data, response) = try await probeSession.data(for: req)
            guard let http = response as? HTTPURLResponse else { return false }
            if http.statusCode == 401 || http.statusCode == 403 {
                return true
            }
            guard (200...299).contains(http.statusCode) else { return false }
            if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               (obj["system"] != nil || obj["devices"] != nil) {
                return true
            }
            return false
        } catch {
            return false
        }
    }

}
