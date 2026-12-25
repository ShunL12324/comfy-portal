import CryptoKit
import Foundation

// MARK: - Appearance

enum AppAppearance: String, Codable, CaseIterable, Identifiable {
    case system
    case light
    case dark

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .system: return "System"
        case .light: return "Light"
        case .dark: return "Dark"
        }
    }
}

// MARK: - Workspace & Connection (Strictly separated identities)

enum WorkspaceSection: String, Codable, Hashable, CaseIterable {
    case workflows
    case assets
    case gallery
    case agent
}

enum ComfyConnectionFailureReason: String, Codable, Hashable {
    case localNetworkDenied
    case timedOut
    case connectionRefused
    case hostNotFound
    case tlsError
    case unauthorized
    case serverError
    case unknown

    var shortTitle: String {
        switch self {
        case .localNetworkDenied: return "Local network blocked"
        case .timedOut: return "Server slow or busy"
        case .connectionRefused: return "Connection refused"
        case .hostNotFound: return "Address not found"
        case .tlsError: return "SSL/TLS error"
        case .unauthorized: return "Token rejected"
        case .serverError: return "Server error"
        case .unknown: return "Server offline"
        }
    }

    var userDetail: String {
        switch self {
        case .localNetworkDenied:
            return "Allow Local Network for Comfy Portal in the Settings app, then retry."
        case .timedOut:
            return "Server took too long to respond. It may be starting up or busy generating."
        case .connectionRefused:
            return "Port is not accepting connections. Check that ComfyUI is running on this port."
        case .hostNotFound:
            return "Could not resolve this host. Check the IP or hostname."
        case .tlsError:
            return "Secure connection failed. Check the certificate or use http:// for LAN servers."
        case .unauthorized:
            return "The server needs a valid token. Check the token in the server’s settings."
        case .serverError:
            return "Server returned an unexpected error."
        case .unknown:
            return "Couldn't reach this server. Check your network or address."
        }
    }
}

struct ServerConnection: Identifiable, Codable, Hashable {
    let id: String
    var name: String
    var host: String
    var useSSL: Bool
    var schemeExplicit: Bool = false
    var online: Bool
    var gpuName: String?
    var vramText: String?
    var vramUsedGB: Double? = nil
    var vramTotalGB: Double? = nil
    var comfyVersion: String?
    var latencyMs: Int? = nil
    var hasToken: Bool
    var revision: Int
    var lastFailureReason: ComfyConnectionFailureReason? = nil
    var lastFailureMessage: String? = nil

    init(
        id: String,
        name: String,
        host: String,
        useSSL: Bool,
        schemeExplicit: Bool = false,
        online: Bool,
        gpuName: String? = nil,
        vramText: String? = nil,
        vramUsedGB: Double? = nil,
        vramTotalGB: Double? = nil,
        comfyVersion: String? = nil,
        hasToken: Bool,
        revision: Int,
        lastFailureReason: ComfyConnectionFailureReason? = nil,
        lastFailureMessage: String? = nil
    ) {
        self.id = id
        self.name = name
        self.host = host
        self.useSSL = useSSL
        self.schemeExplicit = schemeExplicit
        self.online = online
        self.gpuName = gpuName
        self.vramText = vramText
        self.vramUsedGB = vramUsedGB
        self.vramTotalGB = vramTotalGB
        self.comfyVersion = comfyVersion
        self.hasToken = hasToken
        self.revision = revision
        self.lastFailureReason = lastFailureReason
        self.lastFailureMessage = lastFailureMessage
    }

    enum CodingKeys: String, CodingKey {
        case id, name, host, useSSL, schemeExplicit, online, gpuName, vramText, vramUsedGB, vramTotalGB, comfyVersion
        case hasToken, revision, lastFailureReason, lastFailureMessage
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        host = try c.decode(String.self, forKey: .host)
        useSSL = try c.decode(Bool.self, forKey: .useSSL)
        schemeExplicit = try c.decodeIfPresent(Bool.self, forKey: .schemeExplicit) ?? false
        online = try c.decode(Bool.self, forKey: .online)
        gpuName = try c.decodeIfPresent(String.self, forKey: .gpuName)
        vramText = try c.decodeIfPresent(String.self, forKey: .vramText)
        vramUsedGB = try c.decodeIfPresent(Double.self, forKey: .vramUsedGB)
        vramTotalGB = try c.decodeIfPresent(Double.self, forKey: .vramTotalGB)
        comfyVersion = try c.decodeIfPresent(String.self, forKey: .comfyVersion)
        hasToken = try c.decode(Bool.self, forKey: .hasToken)
        revision = try c.decode(Int.self, forKey: .revision)
        lastFailureReason = try c.decodeIfPresent(ComfyConnectionFailureReason.self, forKey: .lastFailureReason)
        lastFailureMessage = try c.decodeIfPresent(String.self, forKey: .lastFailureMessage)
    }

    /// Comfy joins devices with a middle dot. Remove the driver suffix from each
    /// device separately so a suffix on the first GPU never hides the rest.
    var hardwareSummaryText: String? {
        var models: [(name: String, count: Int)] = []
        for raw in gpuName?.components(separatedBy: " · ") ?? [] {
            let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: #"^[a-zA-Z]+:\d+\s*"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"^NVIDIA (?:GeForce )?"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"(?:\s+:\s+|\s*:\s*cuda\w+).*$"#, with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty else { continue }
            if let index = models.firstIndex(where: { $0.name == name }) {
                models[index].count += 1
            } else {
                models.append((name, 1))
            }
        }
        let gpu = models.map { $0.count > 1 ? "\($0.count)× \($0.name)" : $0.name }
            .joined(separator: " + ")
        let vramPart: String? = {
            if let total = vramTotalGB, total.isFinite, total > 0 {
                return String(format: "%.0f GB", total.rounded())
            }
            if let text = vramText?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
                return text.replacingOccurrences(of: " VRAM", with: "")
            }
            return nil
        }()
        guard !gpu.isEmpty else { return vramPart }
        guard let vramPart else { return gpu }
        let multiple = models.count > 1 || (models.first?.count ?? 0) > 1
        if !multiple, gpu.hasSuffix(" " + vramPart) || gpu.hasSuffix(" " + vramPart.replacingOccurrences(of: " ", with: "")) {
            return gpu
        }
        return gpu + " · " + vramPart + (multiple ? " total" : "")
    }

    var normalizedBaseURL: URL? {
        ServerConnection.buildBaseURL(hostInput: host, useSSL: useSSL)
    }

    /// Preserve an explicit HTTP or HTTPS choice across edits. An automatically
    /// negotiated server stays automatic, even if its latest probe chose HTTPS.
    var addressForEditing: String {
        guard schemeExplicit else { return host }
        return (useSSL ? "https://" : "http://") + host
    }

    func matchesAddress(_ input: String) -> Bool {
        guard let parsed = Self.parseHostInputWithSchemeInfo(input) else { return false }
        return host == parsed.host && schemeExplicit == parsed.explicitScheme
            && (!schemeExplicit || useSSL == parsed.useSSL)
    }

    static func parseHostInputWithSchemeInfo(_ raw: String) -> (host: String, useSSL: Bool, explicitScheme: Bool)? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !trimmed.contains(" ") else { return nil }
        let candidate: String
        let explicitScheme: Bool
        if trimmed.lowercased().hasPrefix("https://") || trimmed.lowercased().hasPrefix("http://") {
            candidate = trimmed
            explicitScheme = true
        } else {
            candidate = "http://\(trimmed)"
            explicitScheme = false
        }
        guard let url = EndpointValidator.canonicalize(candidate),
              let host = url.host, !host.isEmpty else {
            return nil
        }
        let portSuffix = url.port.map { ":\($0)" } ?? ""
        let pathSuffix = url.path == "/" ? "" : url.path
        let hostAndPath = "\(host)\(portSuffix)\(pathSuffix)"
        let ssl = explicitScheme ? (url.scheme == "https") : !ServerSchemeResolver.isPrivateHost(hostAndPath)
        return (hostAndPath, ssl, explicitScheme)
    }

    static func parseHostInput(_ raw: String) -> (host: String, useSSL: Bool)? {
        guard let info = parseHostInputWithSchemeInfo(raw) else { return nil }
        return (info.host, info.explicitScheme ? info.useSSL : false)
    }

    static func buildBaseURL(hostInput: String, useSSL: Bool) -> URL? {
        guard let parsed = parseHostInput(hostInput) else { return nil }
        let hasExplicit = hostInput.lowercased().hasPrefix("http://") || hostInput.lowercased().hasPrefix("https://")
        let scheme = hasExplicit ? (parsed.useSSL ? "https" : "http") : (useSSL ? "https" : "http")
        return EndpointValidator.canonicalize("\(scheme)://\(parsed.host)")
    }

    static func suggestName(from host: String) -> String {
        guard let parsed = parseHostInput(host) else { return "Studio" }
        let firstSegment = parsed.host
            .split(separator: ":")
            .first?
            .split(separator: ".")
            .first
            .map(String.init) ?? "Studio"
        if firstSegment.allSatisfy({ $0.isNumber }) || firstSegment.lowercased() == "localhost" {
            return "Studio"
        }
        return firstSegment.prefix(1).uppercased() + firstSegment.dropFirst()
    }
}

struct Workspace: Identifiable, Codable, Hashable {
    let id: String
    var name: String
    var connectionId: String
    var section: WorkspaceSection
    var recentWorkflowId: String?
    var activeConversationId: String?
    var createdAt: Date

    /// Equal apart from the page in view. A page has nothing new to show when another one comes forward.
    func matches(_ other: Self) -> Bool {
        var other = other
        other.section = section
        return self == other
    }
}

// MARK: - Workflow Graph & Nodes

enum NodeValue: Codable, Hashable {
    case string(String)
    case int(Int)
    case double(Double)
    case bool(Bool)
    case link(nodeId: String, outputIndex: Int)
    case array([NodeValue])
    case object([String: NodeValue])
    case null

    var isLink: Bool {
        if case .link = self { return true }
        return false
    }

    var linkValue: (nodeId: String, outputIndex: Int)? {
        if case .link(let nid, let idx) = self { return (nid, idx) }
        return nil
    }

    var objectValue: [String: NodeValue]? {
        if case .object(let dict) = self { return dict }
        return nil
    }

    var stringValue: String? {
        switch self {
        case .string(let s): return s
        case .int(let i): return String(i)
        case .double(let d): return String(d)
        case .bool(let b): return b ? "true" : "false"
        default: return nil
        }
    }

    var doubleValue: Double? {
        switch self {
        case .double(let d): return d
        case .int(let i): return Double(i)
        case .string(let s): return Double(s)
        default: return nil
        }
    }

    var intValue: Int? {
        switch self {
        case .int(let i): return i
        case .double(let d): return Int(exactly: d.rounded())
        case .string(let s): return Int(s)
        default: return nil
        }
    }

    var boolValue: Bool? {
        if case .bool(let b) = self { return b }
        return nil
    }

    /// Canonical string representation preserving nested object/array structure (sorted keys) for diffing.
    var canonicalSignature: String {
        switch self {
        case .string(let s): return "s:\(s)"
        case .int(let i): return "i:\(i)"
        case .double(let d): return "d:\(d)"
        case .bool(let b): return "b:\(b)"
        case .link(let nid, let idx): return "l:\(nid):\(idx)"
        case .array(let arr): return "[\(arr.map(\.canonicalSignature).joined(separator: ","))]"
        case .object(let dict):
            let body = dict.keys.sorted().map { k in "\(k)=\(dict[k]?.canonicalSignature ?? "null")" }.joined(separator: ",")
            return "{\(body)}"
        case .null: return "null"
        }
    }

    func toJSONObject() -> Any {
        switch self {
        case .string(let s): return s
        case .int(let i): return i
        case .double(let d): return d
        case .bool(let b): return b
        case .link(let nodeId, let index): return [nodeId, index]
        case .array(let items): return items.map { $0.toJSONObject() }
        case .object(let dict): return dict.mapValues { $0.toJSONObject() }
        case .null: return NSNull()
        }
    }

    /// Losslessly converts arbitrary JSON into `NodeValue`.
    /// Only a 2-element `[String, Int]` array (non-boolean integer >= 0) can represent a ComfyUI link;
    /// when `knownNodeIDs` is supplied, the target ID must exist in the graph (or schema must mark it `.link`)
    /// so ordinary 2-element arrays like `[512, 512]` or `["foo", 1]` are NEVER misclassified as links or turned into null.
    static func fromJSONObject(_ obj: Any, knownNodeIDs: Set<String>? = nil, allowLink: Bool = true) -> NodeValue {
        if obj is NSNull { return .null }
        if let dict = obj as? [String: Any] {
            var out: [String: NodeValue] = [:]
            out.reserveCapacity(dict.count)
            for (k, v) in dict {
                out[k] = fromJSONObject(v, knownNodeIDs: nil, allowLink: false)
            }
            return .object(out)
        }
        if let arr = obj as? [Any] {
            if allowLink,
               arr.count == 2,
               let nid = arr[0] as? String,
               let num = arr[1] as? NSNumber,
               CFGetTypeID(num) != CFBooleanGetTypeID() {
                let d = num.doubleValue
                if d.isFinite && d.rounded() == d && num.intValue >= 0 {
                    if knownNodeIDs == nil || knownNodeIDs!.contains(nid) {
                        return .link(nodeId: nid, outputIndex: num.intValue)
                    }
                }
            }
            return .array(arr.map { fromJSONObject($0, knownNodeIDs: nil, allowLink: false) })
        }
        if let n = obj as? NSNumber {
            if CFGetTypeID(n) == CFBooleanGetTypeID() {
                return .bool(n.boolValue)
            }
            let d = n.doubleValue
            let desc = String(describing: obj)
            if d.isFinite && d.rounded() == d && abs(d) < Double(Int.max / 2) && !desc.contains(".") && !desc.contains("e") && !desc.contains("E") {
                return .int(n.intValue)
            }
            return .double(d)
        }
        if let s = obj as? String { return .string(s) }
        return .null
    }

    // Custom Codable
    enum CodingKeys: String, CodingKey { case type, string, int, double, bool, nodeId, outputIndex, array, object }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let type = try c.decode(String.self, forKey: .type)
        switch type {
        case "string": self = .string(try c.decode(String.self, forKey: .string))
        case "int": self = .int(try c.decode(Int.self, forKey: .int))
        case "double": self = .double(try c.decode(Double.self, forKey: .double))
        case "bool": self = .bool(try c.decode(Bool.self, forKey: .bool))
        case "link":
            self = .link(
                nodeId: try c.decode(String.self, forKey: .nodeId),
                outputIndex: try c.decode(Int.self, forKey: .outputIndex)
            )
        case "array":
            self = .array(try c.decode([NodeValue].self, forKey: .array))
        case "object":
            self = .object(try c.decode([String: NodeValue].self, forKey: .object))
        default: self = .null
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .string(let s):
            try c.encode("string", forKey: .type); try c.encode(s, forKey: .string)
        case .int(let i):
            try c.encode("int", forKey: .type); try c.encode(i, forKey: .int)
        case .double(let d):
            try c.encode("double", forKey: .type); try c.encode(d, forKey: .double)
        case .bool(let b):
            try c.encode("bool", forKey: .type); try c.encode(b, forKey: .bool)
        case .link(let nodeId, let index):
            try c.encode("link", forKey: .type)
            try c.encode(nodeId, forKey: .nodeId)
            try c.encode(index, forKey: .outputIndex)
        case .array(let items):
            try c.encode("array", forKey: .type)
            try c.encode(items, forKey: .array)
        case .object(let dict):
            try c.encode("object", forKey: .type)
            try c.encode(dict, forKey: .object)
        case .null:
            try c.encode("null", forKey: .type)
        }
    }
}

struct WorkflowNode: Identifiable, Codable, Hashable {
    let id: String
    var classType: String
    var title: String
    var inputs: [String: NodeValue]
    /// Preserves raw JSON / schema input key order (f0e1550a 5736–5741). Empty for legacy records.
    var inputOrder: [String] = []

    init(
        id: String,
        classType: String,
        title: String,
        inputs: [String: NodeValue],
        inputOrder: [String] = []
    ) {
        self.id = id
        self.classType = classType
        self.title = title
        self.inputs = inputs
        self.inputOrder = inputOrder
    }

    enum CodingKeys: String, CodingKey {
        case id, classType, title, inputs, inputOrder
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        classType = try c.decode(String.self, forKey: .classType)
        title = try c.decode(String.self, forKey: .title)
        inputs = try c.decode([String: NodeValue].self, forKey: .inputs)
        inputOrder = try c.decodeIfPresent([String].self, forKey: .inputOrder) ?? []
    }

    /// Canonical fallback order when raw `inputOrder` is absent (matches ComfyUI KSampler / Loader / Prompt schemas).
    private static let canonicalOrderPriority: [String: Int] = [
        "text": 1, "prompt": 2, "positive": 3, "negative": 4,
        "ckpt_name": 5, "unet_name": 6, "lora_name": 7, "model_name": 8, "vae_name": 9,
        "image": 10, "video": 11, "audio": 12,
        "seed": 20, "noise_seed": 21, "steps": 22, "cfg": 23,
        "sampler_name": 24, "scheduler": 25, "denoise": 26,
        "width": 30, "height": 31, "batch_size": 32,
        "strength_model": 35, "strength_clip": 36,
        "add_noise": 40, "start_at_step": 41, "end_at_step": 42,
        "return_with_leftover_noise": 43, "control_after_generate": 44,
        "filename_prefix": 50
    ]

    /// Subgraph prefix if node ID uses `group:node` hierarchy (e.g. `10:2` -> `10`).
    var subgraphPrefix: String? {
        let parts = id.split(separator: ":")
        guard parts.count > 1 else { return nil }
        return parts.dropLast().joined(separator: ":")
    }

    /// Editable non-link input keys in preserved JSON/schema order (never forced alphabetical!).
    var editableInputKeys: [String] {
        orderedInputKeys(includeLinks: false)
    }

    func orderedInputKeys(includeLinks: Bool, schemaOrder: [String] = []) -> [String] {
        var pending = Set(inputs.compactMap { key, value in
            includeLinks || !value.isLink ? key : nil
        })
        guard !pending.isEmpty else { return [] }
        var ordered: [String] = []
        ordered.reserveCapacity(pending.count)
        // Prefer the document order. A schema can introduce additional keys.
        for key in inputOrder where pending.remove(key) != nil { ordered.append(key) }
        if pending.isEmpty { return ordered }
        for key in schemaOrder where pending.remove(key) != nil { ordered.append(key) }
        if pending.isEmpty { return ordered }
        let remaining = pending.sorted { a, b in
            let pa = Self.canonicalOrderPriority[a] ?? 999
            let pb = Self.canonicalOrderPriority[b] ?? 999
            if pa != pb { return pa < pb }
            return a < b
        }
        ordered.append(contentsOf: remaining)
        return ordered
    }

    /// Upstream node connections for HTML `Input sources` disclosure (f0e1550a 5722–5733).
    var linkedUpstreamInputs: [(inputKey: String, sourceNodeId: String, outputIndex: Int)] {
        var result: [(String, String, Int)] = []
        for k in orderedInputKeys(includeLinks: true) {
            if case .link(let sourceId, let outIdx) = inputs[k] {
                result.append((k, sourceId, outIdx))
            }
        }
        return result
    }
}

enum WorkflowSource: String, Codable, Hashable {
    case imported = "Imported"
    case server = "Server"
    case copied = "Copied"
}

/// Snapshot of a workflow synced from the ComfyUI Portal extension (ports legacy `ServerWorkflowSnapshot`).
struct ServerWorkflowSnapshot: Codable, Hashable {
    var name: String
    var nodes: [String: WorkflowNode]
    var modified: Double
    var size: Int
    var rawContent: String?
}

/// Server-sync metadata attached to `.server` workflows (ports legacy `ServerWorkflowSync`).
struct ServerWorkflowSyncState: Codable, Hashable {
    var filename: String
    var base: ServerWorkflowSnapshot?
    var incoming: ServerWorkflowSnapshot?
    var sourceMissing: Bool = false
    var lastSyncedAt: Date? = nil
}

/// The number of a repeated title is its position in the entire graph, even if
/// only one of those nodes is pinned. Resolve it once for cards, snapshots and connected inputs.
struct WorkflowNodeOrder {
    let ids: [String]
    let titles: [String: String]

    init(workflow: WorkflowDocument) {
        let ordered = workflow.orderedNodeIDs
        ids = ordered
        let byTitle = Dictionary(grouping: ordered) { workflow.nodes[$0]?.title ?? "" }
        var titles: [String: String] = [:]
        for (title, matches) in byTitle where matches.count > 1 {
            for (index, id) in matches.enumerated() { titles[id] = "\(title) · \(index + 1)" }
        }
        self.titles = titles
    }

    func title(_ node: WorkflowNode) -> String { titles[node.id] ?? node.title }
}

struct WorkflowDocument: Identifiable, Codable, Hashable {
    let id: String
    var workspaceId: String
    var title: String
    var source: WorkflowSource
    var nodes: [String: WorkflowNode]
    /// Independent from bypass (rule: node-visibility.md). Pinned nodes show directly in the Run editor.
    var pinnedNodeIDs: [String]
    /// Independent from pin (rule: node-visibility.md). Bypassed nodes are excluded when building prompt JSON.
    var bypassedNodeIDs: Set<String>
    /// Nodes whose seed should randomize on each generation (legacy node-level set).
    var randomizeSeedNodeIDs: Set<String>
    /// Per-(nodeId, inputKey) seed modes keyed by `"\(nodeId)\n\(inputKey)"` (`true` = Random, `false` = Fixed).
    /// Allows `seed` and `noise_seed` on the same node to stay independent.
    var seedModes: [String: Bool] = [:]
    var isFavorite: Bool
    var pinOrder: Int
    var isHidden: Bool
    var coverWorkId: String?
    /// Optional custom cover image saved in local media store (Add / Change cover).
    var coverImageFilename: String? = nil
    /// Explicit "Remove cover" state: suppresses fallback gallery cover so card renders clean print.
    var noCover: Bool = false
    /// Stable history identity grouping archived / live bindings of the same workflow record.
    var historyKey: String? = nil
    /// Optional ComfyUI graph group / subgraph metadata for grouped Nodes panel display.
    var groups: [WorkflowNodeGroup] = []
    /// Server-sync tracking metadata (ComfyUI Portal Extension `/api/cpe/workflow/list`).
    var serverSync: ServerWorkflowSyncState? = nil
    var revision: Int = 1
    var savedAt: Date

    init(
        id: String,
        workspaceId: String,
        title: String,
        source: WorkflowSource,
        nodes: [String: WorkflowNode],
        pinnedNodeIDs: [String],
        bypassedNodeIDs: Set<String>,
        randomizeSeedNodeIDs: Set<String>,
        seedModes: [String: Bool] = [:],
        isFavorite: Bool,
        pinOrder: Int,
        isHidden: Bool,
        coverWorkId: String?,
        coverImageFilename: String? = nil,
        noCover: Bool = false,
        historyKey: String? = nil,
        groups: [WorkflowNodeGroup] = [],
        serverSync: ServerWorkflowSyncState? = nil,
        revision: Int = 1,
        savedAt: Date
    ) {
        self.id = id
        self.workspaceId = workspaceId
        self.title = title
        self.source = source
        self.nodes = nodes
        self.pinnedNodeIDs = pinnedNodeIDs
        self.bypassedNodeIDs = bypassedNodeIDs
        self.randomizeSeedNodeIDs = randomizeSeedNodeIDs
        self.seedModes = seedModes
        self.isFavorite = isFavorite
        self.pinOrder = pinOrder
        self.isHidden = isHidden
        self.coverWorkId = coverWorkId
        self.coverImageFilename = coverImageFilename
        self.noCover = noCover
        self.historyKey = historyKey
        self.groups = groups
        self.serverSync = serverSync
        self.revision = revision
        self.savedAt = savedAt
    }

    enum CodingKeys: String, CodingKey {
        case id, workspaceId, title, source, nodes, pinnedNodeIDs, bypassedNodeIDs, randomizeSeedNodeIDs, seedModes
        case isFavorite, pinOrder, isHidden, coverWorkId, coverImageFilename, noCover, historyKey, groups, serverSync, revision, savedAt
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        workspaceId = try c.decode(String.self, forKey: .workspaceId)
        title = try c.decode(String.self, forKey: .title)
        source = try c.decode(WorkflowSource.self, forKey: .source)
        nodes = try c.decode([String: WorkflowNode].self, forKey: .nodes)
        pinnedNodeIDs = try c.decode([String].self, forKey: .pinnedNodeIDs)
        bypassedNodeIDs = try c.decode(Set<String>.self, forKey: .bypassedNodeIDs)
        randomizeSeedNodeIDs = try c.decode(Set<String>.self, forKey: .randomizeSeedNodeIDs)
        seedModes = try c.decodeIfPresent([String: Bool].self, forKey: .seedModes) ?? [:]
        isFavorite = try c.decode(Bool.self, forKey: .isFavorite)
        pinOrder = try c.decode(Int.self, forKey: .pinOrder)
        isHidden = try c.decode(Bool.self, forKey: .isHidden)
        coverWorkId = try c.decodeIfPresent(String.self, forKey: .coverWorkId)
        coverImageFilename = try c.decodeIfPresent(String.self, forKey: .coverImageFilename)
        noCover = try c.decodeIfPresent(Bool.self, forKey: .noCover) ?? false
        historyKey = try c.decodeIfPresent(String.self, forKey: .historyKey)
        groups = try c.decodeIfPresent([WorkflowNodeGroup].self, forKey: .groups) ?? []
        serverSync = try c.decodeIfPresent(ServerWorkflowSyncState.self, forKey: .serverSync)
        revision = try c.decodeIfPresent(Int.self, forKey: .revision) ?? 1
        savedAt = try c.decode(Date.self, forKey: .savedAt)
    }

    /// Canonical content signature ignoring dictionary key order (ports `contentKey` in `workflow-source.ts`).
    static func canonicalNodesSignature(_ nodes: [String: WorkflowNode]) -> String {
        nodes.keys.sorted().map { nid in
            guard let n = nodes[nid] else { return "" }
            let inputs = n.inputs.keys.sorted().map { k in
                let val = (n.inputs[k] ?? .null).canonicalSignature
                return "\(k)=\(val)"
            }.joined(separator: ",")
            return "\(nid):\(n.classType):\(n.title):[\(inputs)]"
        }.joined(separator: "|")
    }

    var hasLocalServerWorkflowChanges: Bool {
        guard source == .server else { return false }
        guard let base = serverSync?.base else { return true }
        return title != base.name || Self.canonicalNodesSignature(nodes) != Self.canonicalNodesSignature(base.nodes)
    }

    var serverSourceNotice: String? {
        if serverSync?.sourceMissing == true { return "Source removed" }
        if serverSync?.incoming != nil { return "Update available" }
        return nil
    }

    var effectiveHistoryKey: String {
        historyKey ?? id
    }

    var orderedNodeIDs: [String] {
        // Parse "12:7:2" once per key, not twice per comparison. Keep numeric
        // subgraph order and the natural-text tie breaker used by imported graphs.
        var paths = nodes.keys.map { id in
            (id: id, parts: Int(id).map { [$0] } ?? id.split(separator: ":").compactMap { Int($0) })
        }
        paths.sort { lhs, rhs in
            if !lhs.parts.isEmpty, !rhs.parts.isEmpty, lhs.parts != rhs.parts {
                return lhs.parts.lexicographicallyPrecedes(rhs.parts)
            }
            return lhs.id.localizedStandardCompare(rhs.id) == .orderedAscending
        }
        return paths.map(\.id)
    }

    var primarySeed: Int? {
        snapshotSummary.seed
    }

    /// Live parameter summary computed directly from non-bypassed snapshot nodes.
    var snapshotSummary: WorkflowSnapshotSummary {
        var seed: Int?
        var steps: Int?
        var cfg: Double?
        var width: Int?
        var height: Int?
        for id in orderedNodeIDs {
            guard let n = nodes[id], !bypassedNodeIDs.contains(id) else { continue }
            if seed == nil {
                seed = n.inputs["seed"]?.intValue ?? n.inputs["noise_seed"]?.intValue
            }
            if steps == nil {
                steps = n.inputs["steps"]?.intValue
            }
            if cfg == nil {
                cfg = n.inputs["cfg"]?.doubleValue
            }
            if width == nil, height == nil,
               let w = n.inputs["width"]?.intValue,
               let h = n.inputs["height"]?.intValue {
                width = w
                height = h
            }
        }
        return WorkflowSnapshotSummary(seed: seed, steps: steps, cfg: cfg, width: width, height: height)
    }

    var promptNodeIDs: [String] {
        orderedNodeIDs.filter { id in
            guard let n = nodes[id] else { return false }
            return n.inputs["text"] != nil && !n.inputs["text"]!.isLink
        }
    }

    var samplerNodeIDs: [String] {
        orderedNodeIDs.filter { id in
            guard let n = nodes[id] else { return false }
            return n.inputs["steps"] != nil && (n.inputs["seed"] != nil || n.inputs["noise_seed"] != nil)
        }
    }

    /// Bind a review to typed inputs, links, bypasses and effective randomization.
    /// Never copy the graph's prompts or private widget values into chat metadata.
    var graphFingerprint: String {
        struct Graph: Encodable {
            let nodes: [String: WorkflowNode]
            let bypassed: [String]
            let random: [String: [String]]
        }
        let random = nodes.mapValues { node in
            PortalSeedEngine.seedInputs(for: node).map(\.input).filter {
                PortalSeedEngine.isSeedRandom(workflow: self, nodeId: node.id, inputKey: $0)
            }
        }
        let graph = Graph(nodes: nodes, bypassed: bypassedNodeIDs.sorted(), random: random)
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        // An unencodable graph must never match another review.
        guard let data = try? encoder.encode(graph) else { return UUID().uuidString }
        return Data(SHA256.hash(data: data)).base64EncodedString()
    }

    /// Resolved grouping for the Halo `Nodes` panel: explicit ComfyUI groups + subgraph prefixes + remaining ungrouped nodes.
    var resolvedNodeGroups: [WorkflowNodeGroup] { resolveNodeGroups(in: orderedNodeIDs) }

    func resolveNodeGroups(in order: [String]) -> [WorkflowNodeGroup] {
        var assigned: Set<String> = []
        var result: [WorkflowNodeGroup] = []
        let orderIndex = Dictionary(uniqueKeysWithValues: order.enumerated().map { ($1, $0) })

        for grp in groups {
            let filtered = grp.nodeIDs
                .filter { orderIndex[$0] != nil && assigned.insert($0).inserted }
                .sorted { (orderIndex[$0] ?? .max) < (orderIndex[$1] ?? .max) }
            guard !filtered.isEmpty else { continue }
            result.append(WorkflowNodeGroup(
                id: grp.id,
                title: grp.title,
                nodeIDs: filtered,
                isSubgraph: grp.isSubgraph,
                colorHex: grp.colorHex
            ))
        }

        // Group any remaining subgraph nodes (IDs containing ":" like "10:2") by their outer subgraph prefix.
        var subgraphBuckets: [String: [String]] = [:]
        var subgraphOrder: [String] = []
        for nid in order where !assigned.contains(nid) {
            if let colon = nid.firstIndex(of: ":") {
                let prefix = String(nid[..<colon])
                if subgraphBuckets[prefix] == nil {
                    subgraphOrder.append(prefix)
                }
                subgraphBuckets[prefix, default: []].append(nid)
            }
        }
        for prefix in subgraphOrder {
            guard let members = subgraphBuckets[prefix], !members.isEmpty else { continue }
            assigned.formUnion(members)
            let subgraphTitle = nodes[prefix]?.title ?? "Subgraph #\(prefix)"
            result.append(WorkflowNodeGroup(
                id: "subgraph-\(prefix)",
                title: subgraphTitle,
                nodeIDs: members,
                isSubgraph: true,
                colorHex: nil
            ))
        }

        let remaining = order.filter { !assigned.contains($0) }
        if !remaining.isEmpty {
            result.append(WorkflowNodeGroup(
                id: "ungrouped",
                title: result.isEmpty ? "Nodes" : "Other nodes",
                nodeIDs: remaining,
                isSubgraph: false,
                colorHex: nil
            ))
        }
        return result
    }
}

/// Logical ComfyUI node group or subgraph bucket shown in the Run `Nodes` sheet.
struct WorkflowNodeGroup: Identifiable, Codable, Hashable {
    let id: String
    var title: String
    var nodeIDs: [String]
    var isSubgraph: Bool = false
    var colorHex: String? = nil
}

/// Preselected server-side asset input (e.g. from Workspace Assets `Use in workflow`) awaiting Apply
/// with zero re-upload and zero auto-run.
struct PreselectedServerMedia: Equatable {
    let nodeId: String
    let inputKey: String
    let filename: String
}

/// Non-destructive editing session for a workflow or a frozen gallery work snapshot.
/// Editing a snapshot NEVER mutates the original workflow or gallery work.
struct RunSessionDraft: Identifiable, Equatable {
    let id: String
    let workspaceId: String
    let sourceWorkflowId: String
    let sourceWorkId: String?
    var sourceConnectionId: String? = nil
    var sourceConnectionRevision: Int? = nil
    var document: WorkflowDocument

    var queueJobId: String? = nil
    var isQueueSnapshot = false
    /// Optional target node opened immediately when launching Run from Quick Action / Share / Use in workflow.
    var initialEditingNodeId: String? = nil
    /// Single-use in-memory handoff ID claimed by `NodeDetailEditorHost` for automatic draft upload (never auto-runs).
    var pendingSharedImageDeliveryId: String? = nil
    /// Resilient server-asset filename override for zero-reupload `Use in workflow` until Apply or editor dismiss.
    var preselectedServerMedia: PreselectedServerMedia? = nil

    var isSnapshotDraft: Bool { sourceWorkId != nil || isQueueSnapshot }
}

/// Staged incoming file from iOS Files / Open In / Share Extension / Gallery `Use in workflow` awaiting explicit confirmation.
struct PendingSharedImport: Identifiable, Equatable {
    let id: String
    let filename: String
    let ext: String
    let data: Data
    let isImage: Bool
    var isUnsupported: Bool = false
    /// True when the user had a saved Quick Action whose target is no longer available.
    var sourceStale: Bool = false
    let receivedAt: Date
}

/// Field-targeted failure diagnostic pointing directly to the responsible node/field without silent retry.
struct JobFailureDiagnostic: Codable, Hashable {
    enum Kind: String, Codable, Hashable {
        case missingModel
        case outOfMemory
        case generic
    }
    var kind: Kind
    var nodeId: String?
    var nodeTitle: String?
    var fieldName: String?
    var suggestion: String
}

/// Persisted ComfyUI output descriptor for `.partial` missing-item retry downloads (never re-submits `/prompt`).
struct PersistedOutputRef: Codable, Hashable {
    let filename: String
    let subfolder: String
    let type: String
    let nodeId: String?
    let orderIndex: Int
    var kind: MediaKind? = nil
}

// MARK: - ComfyUI Schema Info (from /object_info)

enum InputSchemaKind: String, Codable, Hashable {
    case int
    case float
    case string
    case multilineString
    case bool
    case combo
    case imageUpload
    case link
}

struct NodeInputSchema: Codable, Hashable {
    let name: String
    let kind: InputSchemaKind
    var min: Double?
    var max: Double?
    var step: Double?
    var options: [String] = []
    var defaultValue: NodeValue?
    var isSensitive: Bool = false
    /// Full `/object_info` metadata ported from legacy `src/services/node-schema.ts`
    var displayName: String? = nil
    var tooltip: String? = nil
    var hidden: Bool = false
    var advanced: Bool = false
    var labelOn: String? = nil
    var labelOff: String? = nil
    /// e.g. `"color"` for 0xRRGGBB INT widgets (EmptyImage)
    var displayHint: String? = nil
    var customCombo: Bool = false
    /// `COMFY_DYNAMICCOMBO_V3`: option -> childName -> childSchema (stored in workflow as `<combo>.<child>`)
    var dynamicChildren: [String: [String: NodeInputSchema]]? = nil
    /// VHS `formats`-style option widgets: option -> topLevelWidgetName -> schema
    var optionWidgets: [String: [String: NodeInputSchema]]? = nil
    /// Only number and boolean options need a mapping. Large filename lists stay string-only.
    var scalarOptions: [String: NodeValue]? = nil

    func choiceValue(_ title: String) -> NodeValue { scalarOptions?[title] ?? .string(title) }

    func choiceTitle(_ value: NodeValue) -> String? {
        guard let title = value.stringValue else { return nil }
        if case .string = value { return title }
        if scalarOptions?[title] == value { return title }
        return scalarOptions?.first { $0.value == value }?.key ?? title
    }
}

/// One input socket or widget in slot order (required then optional) for schema-aware bypass rewiring.
struct NodeInputIO: Codable, Hashable {
    let name: String
    let type: String
    let required: Bool
    let widget: Bool
}

/// Full per-class definition parsed from `/object_info` (inputs, display metadata, output types, output_node).
struct NodeClassSchema: Codable, Hashable {
    let classType: String
    var displayName: String?
    var description: String?
    var inputs: [String: NodeInputSchema]
    var inputIO: [NodeInputIO]
    var outputTypes: [String]
    var outputNode: Bool
}

// MARK: - Generation Jobs & Queue

enum JobOrigin: String, Codable, Hashable {
    case workflow
    case agent
}

enum JobPhase: String, Codable, Hashable {
    case submitting
    case waiting
    case generating
    case saving
    case done
    case partial
    case failed
    case cancelled
    case unknown

    var isOpen: Bool {
        switch self {
        case .submitting, .waiting, .generating, .saving, .unknown: return true
        case .done, .partial, .failed, .cancelled: return false
        }
    }

    var displayLabel: String {
        switch self {
        case .submitting: return "Submitting"
        case .waiting: return "Queued"
        case .generating: return "Generating"
        case .saving: return "Saving"
        case .done: return "Completed"
        case .partial: return "Partially saved"
        case .failed: return "Failed"
        case .cancelled: return "Cancelled"
        case .unknown: return "Checking queue"
        }
    }
}

struct GenerationJob: Identifiable, Codable, Hashable {
    let id: String
    var promptId: String?
    var requestedPromptId: String? = nil
    var workspaceId: String
    var connectionId: String
    var connectionRevision: Int
    var workflowId: String
    var workflowTitle: String
    var origin: JobOrigin
    var phase: JobPhase
    var progress: Double // Fraction of the active node, retained for existing job snapshots.
    /// Peak measured share of the submitted graph, separate from sampler and download progress.
    var workflowProgress: Double? = nil
    var downloadProgress: Double? = nil
    var stepValue: Int? = nil
    var stepMax: Int? = nil
    var completedNodes: Int? = nil
    var totalNodes: Int? = nil
    var queuePosition: Int? = nil
    var currentNodeId: String?
    var expectedCount: Int
    var savedWorkIds: [String]
    var missingOutputs: [PersistedOutputRef]? = nil
    var failureDiagnostic: JobFailureDiagnostic? = nil
    var errorMessage: String?
    var frozenWorkflow: WorkflowDocument
    var createdAt: Date
    var completedAt: Date? = nil
    var enqueueBatchId: String? = nil

    nonisolated static let serverUnreachableMessage =
        "Server unreachable. Reconnect to check if outputs finished."

    var isServerUnreachable: Bool {
        phase == .failed
            && errorMessage == Self.serverUnreachableMessage
            && (promptId ?? requestedPromptId) != nil
    }

    enum Recovery: Equatable {
        case checkStatus
        case download
        case rerun
    }

    /// A run without a confirmed outcome might still be running on the server.
    /// Download retries and status checks must never submit a second prompt.
    var recovery: Recovery? {
        guard phase == .partial || phase == .failed || phase == .done else { return nil }
        if !(missingOutputs ?? []).isEmpty { return .download }
        if isServerUnreachable { return .checkStatus }
        return phase == .failed ? .rerun : nil
    }

    var durationSeconds: TimeInterval? {
        guard let completedAt else { return nil }
        return max(0, completedAt.timeIntervalSince(createdAt))
    }
}

// MARK: - Global Gallery Work (Lives outside all workspaces)

enum MediaKind: String, Codable, Hashable {
    var displayName: String { rawValue.capitalized }
    case image
    case video
    case audio

    static func fromFilename(_ filename: String, fallback: Self = .image) -> Self {
        let ext = (filename as NSString).pathExtension.lowercased()
        if ["mp3", "wav", "flac", "ogg", "m4a", "aac", "opus", "aiff"].contains(ext) { return .audio }
        if ["mp4", "mov", "webm", "m4v", "gif"].contains(ext) { return .video }
        return fallback
    }
}

struct WorkProvenance: Codable, Hashable {
    var workspaceId: String
    var workspaceName: String
    var workspaceRemoved: Bool
    var connectionId: String? = nil
    var connectionRevision: Int? = nil
    var workflowId: String
    var workflowTitle: String
    var origin: JobOrigin
    var outputNodeId: String? = nil
    var outputNodeTitle: String? = nil
    var seed: Int?
    var steps: Int?
    var cfg: Double?
    var width: Int?
    var height: Int?

    var summaryLine: String {
        let wsPart = workspaceRemoved ? "\(workspaceName) (Removed)" : workspaceName
        let viaPart = origin == .agent ? "Agent" : nil
        return [wsPart, workflowTitle, viaPart].compactMap { $0 }.joined(separator: " · ")
    }
}

struct WorkflowSnapshotSummary: Equatable {
    var seed: Int?
    var steps: Int?
    var cfg: Double?
    var width: Int?
    var height: Int?
}

struct GalleryWork: Identifiable, Codable, Hashable {
    let id: String
    var jobId: String?
    var label: String
    var kind: MediaKind
    /// Relative filename inside app local media store.
    var localFilename: String
    var serverSubfolder: String? = nil
    var serverOutputType: String? = nil
    var serverFilename: String?
    var width: Int?
    var height: Int?
    var createdAt: Date
    var provenance: WorkProvenance
    var frozenWorkflow: WorkflowDocument?

    /// Derives parameter summary live from `frozenWorkflow` when present so review/parameters always match Run editing.
    var resolvedSummary: WorkflowSnapshotSummary {
        let snap = frozenWorkflow?.snapshotSummary
        return WorkflowSnapshotSummary(
            seed: snap?.seed ?? provenance.seed,
            steps: snap?.steps ?? provenance.steps,
            cfg: snap?.cfg ?? provenance.cfg,
            width: snap?.width ?? provenance.width ?? width,
            height: snap?.height ?? provenance.height ?? height
        )
    }
}

// MARK: - Workspace-Level Agent (Auto-context, zero manual picker)

struct AgentAttachment: Identifiable, Codable, Hashable {
    static let limit = 6

    let id: String
    var name: String
    var localFilename: String?
    var textPreview: String?
    var isImage: Bool
    /// The Gallery work this image came from, so the Agent can read its parameters.
    var sourceWorkId: String? = nil
}

struct AgentEditChange: Identifiable, Codable, Hashable {
    var id: String { "\(nodeId).\(inputKey)" }
    let nodeId: String
    let nodeTitle: String
    let inputKey: String
    let before: NodeValue
    let after: NodeValue
    /// Present only for a reviewed change to a seed. Older proposals never changed seed modes.
    var seedWasRandom: Bool?
    /// Seed mode after the change. `nil` means fixed, as in older saved proposals.
    var seedRandomAfter: Bool? = nil
}

/// Bypass and Run pin changes made by `workflow_edit`, undone with the values.
struct AgentEditToggle: Identifiable, Codable, Hashable {
    enum Kind: String, Codable, Hashable { case bypass, pin }
    var id: String { "\(kind.rawValue).\(nodeId)" }
    let nodeId: String
    let nodeTitle: String
    let kind: Kind
    let before: Bool
    let after: Bool
}

enum ProposalResolution: String, Codable, Hashable {
    case pending
    case applied
    case undone
    case declined
}

struct AgentProposalBinding: Codable, Hashable {
    let workspaceId: String
    let connectionId: String
    let connectionRevision: Int
    let workflowId: String
    let graphFingerprint: String
}

struct AgentEditProposal: Codable, Hashable {
    let workflowId: String
    let workspaceId: String
    var binding: AgentProposalBinding?
    var changes: [AgentEditChange]
    var resolution: ProposalResolution
    var issue: String?
    var toggles: [AgentEditToggle]? = nil

    var changeCount: Int { changes.count + (toggles?.count ?? 0) }
}

enum AgentToolKind: String, Codable, Hashable {
    case readServerModels
    case checkServerStatus
    case readNodes
    case readQueue
    case readHistory
    case readWorkflow
    case checkModelDownload
    /// A tool of `AgentToolkit`; `toolName` and `arguments` say which.
    case portal
}

struct AgentToolRequest: Codable, Hashable {
    let kind: AgentToolKind
    var title: String
    var detail: String
    let workspaceId: String
    var connectionId: String?
    var connectionRevision: Int?
    var resolution: ProposalResolution
    var resultText: String?
    var workflowId: String?
    var graphFingerprint: String?
    var issue: String?
    var toolName: String? = nil
    var arguments: String? = nil
    var needsConfirmation: Bool? = nil
    var failed: Bool? = nil

    /// A question that was answered is none any more.
    var plainTitle: String { title.hasSuffix("?") ? String(title.dropLast()) : title }
}

struct AgentRunProposal: Codable, Hashable {
    let workflowId: String
    let workspaceId: String
    var workflowTitle: String
    let summary: String
    var binding: AgentProposalBinding?
    var resolution: ProposalResolution
    var jobId: String?
    var issue: String?
}

struct AgentToolCall: Codable, Hashable {
    let id: String
    let name: String
    let arguments: String
    var signature: String?
    var reasoning: String?
}

struct AgentToolExchange: Codable, Hashable {
    let turnID: UUID
    let configurationID: String
    let format: AIAPIFormat
    let endpoint: String
    let model: String
    let call: AgentToolCall
    var result: String?
    var continued = false

    func matches(_ configuration: AIProviderConfig) -> Bool {
        configuration.id == configurationID && configuration.format == format
            && configuration.endpoint == endpoint && configuration.model == model
    }
}

/// What a model thought before it answered. Some models need it back with every later question.
struct AgentThinking: Codable, Hashable {
    let text: String
    let endpoint: String
    let model: String

    /// Only the model that thought it gets it back.
    func text(for config: AIProviderConfig) -> String? {
        config.format == .chatCompletions && config.endpoint == endpoint && config.model == model ? text : nil
    }
}

struct AgentMessage: Identifiable, Codable, Hashable {
    let id: String
    let isUser: Bool
    var text: String
    var attachments: [AgentAttachment]
    var logTitle: String?
    var logDetail: String?
    var editProposal: AgentEditProposal?
    var toolRequest: AgentToolRequest?
    var runProposal: AgentRunProposal?
    var toolExchange: AgentToolExchange?
    var thinking: AgentThinking?
    var isError: Bool
    var retryText: String?
    var retryToolTurnID: UUID?
    var noteForToolTurnID: UUID?
    var interruptedReply: String?
    var stopped: Bool?
    var createdAt: Date
}

struct AgentCheckpoint: Codable, Hashable {
    let summary: String
    let keepFrom: String
}

/// The draft and its attachments stay recoverable even when iOS ends a streaming turn.
struct AgentFollowUp: Identifiable, Codable, Hashable {
    enum Timing: String, Codable { case nextStep, afterReply }
    let id: UUID
    let text: String
    let attachments: [AgentAttachment]
    var timing: Timing
}

struct AgentConversation: Identifiable, Codable, Hashable {
    let id: String
    let workspaceId: String
    var title: String
    /// Automatically tracked workflow within `workspaceId` only (never manually mounted across workspaces).
    var trackedWorkflowId: String?
    var messages: [AgentMessage]
    var draftText: String
    var pendingAttachments: [AgentAttachment]
    var checkpoint: AgentCheckpoint?
    var updatedAt: Date
    var outbox: [AgentFollowUp]?

    var followUps: [AgentFollowUp] {
        get { outbox ?? [] }
        set { outbox = newValue.isEmpty ? nil : newValue }
    }

    var isBlank: Bool {
        messages.isEmpty && pendingAttachments.isEmpty && followUps.isEmpty
            && draftText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

// MARK: - Global Settings & AI Provider

enum AIAPIFormat: String, Codable, CaseIterable, Identifiable {
    case responses = "OpenAI Responses"
    case chatCompletions = "Chat Completions"
    case anthropic = "Anthropic Messages"
    case gemini = "Gemini generateContent"

    var id: String { rawValue }

    /// User-facing format name (Chat Completions shown as OpenAI compatible while keeping persisted rawValue).
    var displayName: String {
        switch self {
        case .chatCompletions: return "OpenAI compatible"
        default: return rawValue
        }
    }

    /// Whose key it is.
    var serviceName: String {
        switch self {
        case .responses, .chatCompletions: "OpenAI"
        case .anthropic: "Anthropic"
        case .gemini: "Gemini"
        }
    }

    /// Show the operation appended to Base URL, especially for the two
    /// formats that can share the same OpenAI address.
    var pickerSubtitle: String {
        switch self {
        case .responses: return "/responses"
        case .chatCompletions: return "Chat Completions · /chat/completions"
        case .anthropic: return "/messages"
        case .gemini: return "/models/{model}:generateContent"
        }
    }

    var defaultEndpoint: String {
        switch self {
        case .responses, .chatCompletions: return "https://api.openai.com/v1"
        case .anthropic: return "https://api.anthropic.com/v1"
        case .gemini: return "https://generativelanguage.googleapis.com/v1beta"
        }
    }

    func canonicalBaseURL(_ value: String) -> URL? {
        guard let base = EndpointValidator.canonicalize(value),
              var components = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        let operation: String
        switch self {
        case .responses: operation = "/responses"
        case .chatCompletions: operation = "/chat/completions"
        case .anthropic: operation = "/messages"
        case .gemini: operation = "/models"
        }
        if let suffix = [operation, "/models"].first(where: { components.percentEncodedPath.hasSuffix($0) }) {
            components.percentEncodedPath.removeLast(suffix.count)
        }
        if components.percentEncodedPath.isEmpty || components.percentEncodedPath == "/" {
            components.percentEncodedPath = self == .gemini ? "/v1beta" : "/v1"
        }
        return components.url
    }

    func requiresAPIKey(at endpoint: String) -> Bool {
        guard self == .chatCompletions else { return true }
        let host = canonicalBaseURL(endpoint)?.host?.lowercased()
        return host == "api.openai.com" || host?.hasSuffix(".openai.azure.com") == true
    }
}

struct AIProviderConfig: Codable, Hashable, Identifiable {
    var id = UUID().uuidString
    var format: AIAPIFormat
    var endpoint: String
    var model: String
    var temperature: Double
    var customSystemPrompt: String
    var hasAPIKey: Bool
    var isConfigured: Bool

    /// What it is called in a list and in a notice.
    var title: String { model.isEmpty ? URL(string: endpoint)?.host() ?? "No model" : model }

    static let unconfigured = AIProviderConfig(
        format: .responses,
        endpoint: AIAPIFormat.responses.defaultEndpoint,
        model: "",
        temperature: 0.4,
        customSystemPrompt: "",
        hasAPIKey: false,
        isConfigured: false
    )
}

enum ExternalKeyService: String, Codable, CaseIterable, Identifiable {
    case aiProvider = "AI Provider"
    case huggingFace = "Hugging Face"
    case civitai = "Civitai"

    var id: String { rawValue }

    /// Download hosts read their token from Environment Variables. Portal writes the first name;
    /// the rest are common aliases from other tools.
    var environmentNames: [String] {
        switch self {
        case .huggingFace: ["HF_TOKEN", "HUGGINGFACE_TOKEN", "HUGGING_FACE_HUB_TOKEN"]
        case .civitai: ["CIVITAI_API_TOKEN", "CIVITAI_TOKEN", "CIVITAI_API_KEY"]
        case .aiProvider: []
        }
    }

    /// The download host a variable name feeds, if any.
    static func downloadService(forEnvironmentName name: String) -> ExternalKeyService? {
        [.huggingFace, .civitai].first { $0.environmentNames.contains(name) }
    }
}

/// A notice. What it says can be taken back while it is on screen, when `undo` is set.
struct PortalToast: Identifiable, Equatable {
    let id = UUID()
    let message: String
    let undo: (@MainActor () -> Void)?
    let settled: (@MainActor () -> Void)?

    static func == (a: Self, b: Self) -> Bool { a.id == b.id }
}

struct WorkflowHistoryRecord: Identifiable, Codable, Hashable {
    let id: String
    var workflowTitle: String
    var workspaceName: String
    var savedAt: Date
    var workflow: WorkflowDocument
}

/// Captures both target workspace/connection and active home workspace revisions so
/// import/restore/copy operations detect workspace or connection changes before writing.
struct WorkspaceTargetSnapshot: Equatable, Hashable {
    let workspaceId: String
    let connectionId: String
    let connectionRevision: Int
    let activeWorkspaceId: String
    let activeConnectionRevision: Int
}

/// Unified Workflow History item shared across `Add workflow → From history` and `Settings → Workflow history`
/// (HTML f0e1550a lines 7904–7946).
struct WorkflowHistoryEntry: Identifiable, Hashable {
    /// Grouped by `WorkflowDocument.effectiveHistoryKey`.
    let id: String
    let workflow: WorkflowDocument
    let sourceWorkspaceName: String
    let connectedWorkspaceNames: [String]
    let savedAt: Date
    let stamp: String

    var nodeCountText: String {
        let n = workflow.nodes.count
        return "\(n) \(n == 1 ? "node" : "nodes")"
    }
}

/// Root-level presentation request for unified `studioFileReview` sheet (HTML 8149–8242):
/// Edit workflow, Copy settings to workspace (Viewer / Parameters), or Restore from history.
struct WorkflowReviewRequest: Identifiable, Equatable {
    enum Mode: Equatable {
        case editExisting(workflowId: String, expectedStamp: String)
        case copyFromWork(workId: String, expectedWorkStamp: String, crossWorkspace: Bool, sourceLabel: String)
        /// Shared from another app. It opens on Run once it has been added.
        case sharedImport(sourceLabel: String)
        /// From a file or from the clipboard.
        case imported(sourceLabel: String)
    }

    let id: String
    let mode: Mode
    let document: WorkflowDocument
    let targetWorkspaceId: String
    let targetSnapshot: WorkspaceTargetSnapshot
    let initialCoverWorkId: String?
    let initialCoverFilename: String?
    let initialNoCover: Bool
}

// MARK: - Root Persisted Snapshot

struct PortalPersistedState: Codable {
    var appearance: AppAppearance = .system
    var activeWorkspaceId: String? = nil
    var connections: [ServerConnection] = []
    var workspaces: [Workspace] = []
    var workflows: [WorkflowDocument] = []
    var galleryWorks: [GalleryWork] = []
    var conversations: [AgentConversation] = []
    var workflowHistory: [WorkflowHistoryRecord] = []
    var forgottenHistoryKeys: [String] = []
    var hiddenServerWorkflows: [String: [String]] = [:]
    var lastServerSyncByWorkspace: [String: Date] = [:]
    var jobs: [GenerationJob] = []
    var schemaVersion: Int = 2
    var aiConfigurations: [AIProviderConfig] = []
    var activeAIConfigurationID: String? = nil
    var quickAction: QuickAction? = nil
    /// The hosts of AI providers the agent may send to.
    var agentConsents: [String] = []

    enum CodingKeys: String, CodingKey {
        case appearance, activeWorkspaceId, connections, workspaces, workflows, galleryWorks
        case conversations, workflowHistory, forgottenHistoryKeys, hiddenServerWorkflows, lastServerSyncByWorkspace, jobs
        case schemaVersion, aiConfigurations, activeAIConfigurationID, quickAction, agentConsents
    }

    init(
        appearance: AppAppearance = .system,
        activeWorkspaceId: String? = nil,
        connections: [ServerConnection] = [],
        workspaces: [Workspace] = [],
        workflows: [WorkflowDocument] = [],
        galleryWorks: [GalleryWork] = [],
        conversations: [AgentConversation] = [],
        workflowHistory: [WorkflowHistoryRecord] = [],
        forgottenHistoryKeys: [String] = [],
        hiddenServerWorkflows: [String: [String]] = [:],
        lastServerSyncByWorkspace: [String: Date] = [:],
        jobs: [GenerationJob] = [],
        aiConfigurations: [AIProviderConfig] = [],
        activeAIConfigurationID: String? = nil,
        quickAction: QuickAction? = nil,
        agentConsents: [String] = []
    ) {
        self.appearance = appearance
        self.activeWorkspaceId = activeWorkspaceId
        self.connections = connections
        self.workspaces = workspaces
        self.workflows = workflows
        self.galleryWorks = galleryWorks
        self.conversations = conversations
        self.workflowHistory = workflowHistory
        self.forgottenHistoryKeys = forgottenHistoryKeys
        self.hiddenServerWorkflows = hiddenServerWorkflows
        self.lastServerSyncByWorkspace = lastServerSyncByWorkspace
        self.jobs = jobs
        self.aiConfigurations = aiConfigurations
        self.activeAIConfigurationID = activeAIConfigurationID
        self.quickAction = quickAction
        self.agentConsents = agentConsents
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        appearance = try c.decodeIfPresent(AppAppearance.self, forKey: .appearance) ?? .system
        activeWorkspaceId = try c.decodeIfPresent(String.self, forKey: .activeWorkspaceId)
        connections = try c.decodeIfPresent([ServerConnection].self, forKey: .connections) ?? []
        workspaces = try c.decodeIfPresent([Workspace].self, forKey: .workspaces) ?? []
        workflows = try c.decodeIfPresent([WorkflowDocument].self, forKey: .workflows) ?? []
        galleryWorks = try c.decodeIfPresent([GalleryWork].self, forKey: .galleryWorks) ?? []
        conversations = try c.decodeIfPresent([AgentConversation].self, forKey: .conversations) ?? []
        workflowHistory = try c.decodeIfPresent([WorkflowHistoryRecord].self, forKey: .workflowHistory) ?? []
        forgottenHistoryKeys = try c.decodeIfPresent([String].self, forKey: .forgottenHistoryKeys) ?? []
        hiddenServerWorkflows = try c.decodeIfPresent([String: [String]].self, forKey: .hiddenServerWorkflows) ?? [:]
        lastServerSyncByWorkspace = try c.decodeIfPresent([String: Date].self, forKey: .lastServerSyncByWorkspace) ?? [:]
        jobs = try c.decodeIfPresent([GenerationJob].self, forKey: .jobs) ?? []
        schemaVersion = try c.decode(Int.self, forKey: .schemaVersion)
        aiConfigurations = try c.decode([AIProviderConfig].self, forKey: .aiConfigurations)
        activeAIConfigurationID = try c.decodeIfPresent(String.self, forKey: .activeAIConfigurationID)
        quickAction = try c.decodeIfPresent(QuickAction.self, forKey: .quickAction)
        agentConsents = try c.decodeIfPresent([String].self, forKey: .agentConsents) ?? []
    }
}
