import Foundation

enum PersistenceLoadResult {
    case empty
    case loaded(PortalPersistedState)
    case corrupted(backupURL: URL?, reason: String)
}

final class PortalPersistence {
    private final class WeakBox {
        weak var value: PortalPersistence?
        init(_ value: PortalPersistence) { self.value = value }
    }

    private static let registryLock = NSLock()
    private static var activeInstancesByPath: [String: [WeakBox]] = [:]

    let baseDirectory: URL
    let mediaDirectory: URL
    private let stateURL: URL
    private let canonicalStatePath: String
    private let decoder: JSONDecoder

    /// Dedicated serial background queue for all JSON encoding & atomic disk I/O.
    /// What is written here is what the user just did. At `.utility` a busy device kept the first write after a launch
    /// waiting for seconds, and an app that was ended meanwhile came back without it.
    private let writeQueue = DispatchQueue(label: "com.comfyportal.persistence.write", qos: .userInitiated)
    private let writerContext = DispatchSpecificKey<Bool>()
    private let lock = NSLock()
    private var pendingState: PortalPersistedState? = nil
    private var pendingWorkItem: DispatchWorkItem? = nil
    private var _writeProtectedDueToCorruption: Bool = false
    private var _completedWriteCount: Int = 0

    /// Default coalescing debounce window for background state persistence (150ms).
    let defaultDebounceInterval: TimeInterval

    /// When true, `saveState` / `scheduleSaveState` refuses to overwrite a corrupted on-disk store until explicitly acknowledged.
    var writeProtectedDueToCorruption: Bool {
        lock.lock()
        defer { lock.unlock() }
        return _writeProtectedDueToCorruption
    }

    /// Number of completed atomic state writes performed on `writeQueue` (useful for coalescing verification in tests).
    var completedWriteCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return _completedWriteCount
    }

    init(directory: URL? = nil, debounceInterval: TimeInterval = 0.15) {
        let root: URL
        if let directory {
            root = directory
        } else {
            let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? FileManager.default.temporaryDirectory
            root = appSupport.appendingPathComponent("ComfyPortalSwift", isDirectory: true)
        }
        self.baseDirectory = root
        self.mediaDirectory = root.appendingPathComponent("Media", isDirectory: true)
        self.stateURL = root.appendingPathComponent("state-v1.json")
        self.canonicalStatePath = self.stateURL.standardizedFileURL.path
        self.defaultDebounceInterval = max(0, debounceInterval)

        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        self.decoder = dec

        try? FileManager.default.createDirectory(at: baseDirectory, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: mediaDirectory, withIntermediateDirectories: true)

        writeQueue.setSpecific(key: writerContext, value: true)
        Self.register(self, forPath: canonicalStatePath)
    }

    deinit {
        flushPendingSaves()
        Self.unregister(forPath: canonicalStatePath)
    }

    private static func makeEncoder() -> JSONEncoder {
        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .iso8601
        enc.outputFormatting = [.sortedKeys]
        return enc
    }

    private static func register(_ instance: PortalPersistence, forPath path: String) {
        registryLock.lock()
        var boxes = activeInstancesByPath[path]?.filter { $0.value != nil } ?? []
        boxes.append(WeakBox(instance))
        activeInstancesByPath[path] = boxes
        registryLock.unlock()
    }

    private static func unregister(forPath path: String) {
        registryLock.lock()
        if let boxes = activeInstancesByPath[path] {
            let live = boxes.filter { $0.value != nil }
            if live.isEmpty {
                activeInstancesByPath.removeValue(forKey: path)
            } else {
                activeInstancesByPath[path] = live
            }
        }
        registryLock.unlock()
    }

    static func flushPendingWrites(for stateURL: URL) {
        let path = stateURL.standardizedFileURL.path
        registryLock.lock()
        let instances = activeInstancesByPath[path]?.compactMap(\.value) ?? []
        registryLock.unlock()
        for instance in instances {
            instance.flushPendingSaves()
        }
    }

    /// Inspect the version in the decoder that will read the graph. Only the
    /// legacy migration needs a mutable Foundation dictionary of the entire store.
    private enum StoredSnapshot: Decodable {
        case legacy
        case current(PortalPersistedState)

        init(from decoder: Decoder) throws {
            let keys = try decoder.container(keyedBy: PortalPersistedState.CodingKeys.self)
            // The original state-v1.json used the filename as the schema marker.
            let version = keys.contains(.schemaVersion) ? try keys.decode(Int.self, forKey: .schemaVersion) : 1
            switch version {
            case 1: self = .legacy
            case 2: self = .current(try PortalPersistedState(from: decoder))
            default:
                throw DecodingError.dataCorruptedError(
                    forKey: .schemaVersion, in: keys, debugDescription: "Unsupported saved state version."
                )
            }
        }
    }

    func loadStateSafely(secrets: SecretStoring) -> PersistenceLoadResult {
        Self.flushPendingWrites(for: stateURL)
        guard FileManager.default.fileExists(atPath: stateURL.path) else {
            return .empty
        }
        do {
            let data = try Data(contentsOf: stateURL, options: .mappedIfSafe)
            let state: PortalPersistedState
            switch try decoder.decode(StoredSnapshot.self, from: data) {
            case .current(let decoded):
                state = decoded
            case .legacy:
                guard var snapshot = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    throw CocoaError(.coderInvalidValue)
                }
                try migrateAIConfiguration(snapshot: &snapshot, secrets: secrets)
                let migrated = try JSONSerialization.data(withJSONObject: snapshot)
                state = try decoder.decode(PortalPersistedState.self, from: migrated)
                try Self.makeEncoder().encode(state).write(to: stateURL, options: .atomic)
            }
            lock.lock()
            _writeProtectedDueToCorruption = false
            lock.unlock()
            return .loaded(state)
        } catch {
            // Never silently overwrite a corrupted store with an empty state!
            lock.lock()
            _writeProtectedDueToCorruption = true
            pendingState = nil
            pendingWorkItem?.cancel()
            pendingWorkItem = nil
            lock.unlock()
            let backupName = "state-v1.corrupt.\(Int(Date().timeIntervalSince1970)).json"
            let backupURL = baseDirectory.appendingPathComponent(backupName)
            try? FileManager.default.copyItem(at: stateURL, to: backupURL)
            return .corrupted(backupURL: FileManager.default.fileExists(atPath: backupURL.path) ? backupURL : nil, reason: error.localizedDescription)
        }
    }

    private func migrateAIConfiguration(snapshot: inout [String: Any], secrets: SecretStoring) throws {
        snapshot["schemaVersion"] = 2
        snapshot["aiConfigurations"] = []
        guard let legacy = snapshot.removeValue(forKey: "aiProvider") else { return }
        guard var provider = legacy as? [String: Any],
              let vendor = provider.removeValue(forKey: "vendor") as? String,
              let oldEndpoint = provider["endpoint"] as? String,
              let canonical = EndpointValidator.canonicalString(oldEndpoint) else {
            throw CocoaError(.coderInvalidValue)
        }

        let format: AIAPIFormat
        var endpoint = canonical
        switch vendor {
        case "Anthropic":
            format = .anthropic
        case "Google Gemini":
            format = .gemini
            if endpoint.hasSuffix("/openai") { endpoint.removeLast("/openai".count) }
        default:
            format = .chatCompletions
        }

        guard let base = format.canonicalBaseURL(endpoint) else { throw CocoaError(.coderInvalidValue) }
        endpoint = base.absoluteString
        let oldAccount = KeychainStore.legacyAIProviderKeyAccount(vendor: vendor, endpoint: oldEndpoint)
        let newAccount = KeychainStore.aiProviderKeyAccount(format: format, endpoint: endpoint)
        if let oldAccount, let newAccount,
           let key = try secrets.checkReadableSecret(account: oldAccount),
           try secrets.checkReadableSecret(account: newAccount) == nil {
            try secrets.saveSecret(key, account: newAccount)
        }
        let hasKey = try newAccount.flatMap { try secrets.checkReadableSecret(account: $0) } != nil
        let isFactoryDraft = vendor == "OpenAI" && canonical == "https://api.openai.com/v1"
            && provider["model"] as? String == "gpt-4.1-mini"
            && provider["temperature"] as? Double == 0.4
            && provider["customSystemPrompt"] as? String == ""
            && provider["isConfigured"] as? Bool != true && !hasKey
        guard !isFactoryDraft else { return }
        let id = UUID().uuidString
        provider["id"] = id
        provider["format"] = format.rawValue
        provider["endpoint"] = endpoint
        provider["hasAPIKey"] = hasKey
        snapshot["aiConfigurations"] = [provider]
        snapshot["activeAIConfigurationID"] = id
    }

    func unlockAfterCorruptionReset() {
        lock.lock()
        _writeProtectedDueToCorruption = false
        lock.unlock()
    }

    /// Coalesces state writes onto the dedicated background `writeQueue` after `debounceInterval` (default 150ms)
    /// so UI interactions NEVER block the main thread on JSON encoding or atomic file replacement.
    @discardableResult
    func scheduleSaveState(_ state: PortalPersistedState, debounceInterval: TimeInterval? = nil) -> Bool {
        let delay = debounceInterval ?? defaultDebounceInterval
        lock.lock()
        if _writeProtectedDueToCorruption {
            lock.unlock()
            return false
        }
        pendingState = state
        pendingWorkItem?.cancel()
        let item = DispatchWorkItem { [weak self] in
            self?.performPendingWriteOnQueue()
        }
        pendingWorkItem = item
        lock.unlock()

        if delay <= 0 {
            writeQueue.async(execute: item)
        } else {
            writeQueue.asyncAfter(deadline: .now() + delay, execute: item)
        }
        return true
    }

    /// Synchronously drains any pending debounced state write to disk on `writeQueue`.
    /// Call on app backgrounding / resign-active / termination to guarantee zero data loss.
    func flushPendingSaves() {
        lock.lock()
        pendingWorkItem?.cancel()
        pendingWorkItem = nil
        lock.unlock()

        // The writer takes pendingState *before* encoding. Join the queue even
        // if the slot is empty so a reader or app suspension sees the atomic
        // replacement. Releasing the last reference on this queue can itself
        // call flush from deinit, in which case we already own it.
        if DispatchQueue.getSpecific(key: writerContext) == true {
            performPendingWriteOnQueue()
        } else {
            writeQueue.sync { _ = self.performPendingWriteOnQueue() }
        }
    }

    /// Immediate synchronous atomic write on `writeQueue` (preserves compatibility with direct callers).
    @discardableResult
    func saveState(_ state: PortalPersistedState) -> Bool {
        lock.lock()
        if _writeProtectedDueToCorruption {
            lock.unlock()
            return false
        }
        pendingWorkItem?.cancel()
        pendingWorkItem = nil
        pendingState = state
        lock.unlock()

        return writeQueue.sync {
            self.performPendingWriteOnQueue()
        }
    }

    @discardableResult
    private func performPendingWriteOnQueue() -> Bool {
        lock.lock()
        guard !_writeProtectedDueToCorruption, let snapshot = pendingState else {
            lock.unlock()
            return false
        }
        pendingState = nil
        pendingWorkItem = nil
        lock.unlock()

        do {
            let data = try Self.makeEncoder().encode(snapshot)
            try data.write(to: stateURL, options: .atomic)
            lock.lock()
            _completedWriteCount += 1
            lock.unlock()
            return true
        } catch {
            return false
        }
    }

    func saveMedia(data: Data, preferredExtension: String = "png") throws -> String {
        let ext = preferredExtension.trimmingCharacters(in: CharacterSet(charactersIn: ".")).isEmpty ? "png" : preferredExtension
        let name = "\(UUID().uuidString).\(ext)"
        let url = mediaDirectory.appendingPathComponent(name)
        try data.write(to: url, options: .atomic)
        return name
    }

    /// Off-main-thread atomic media file write on the dedicated background I/O queue.
    func saveMediaAsync(data: Data, preferredExtension: String = "png") async throws -> String {
        let dir = mediaDirectory
        return try await withCheckedThrowingContinuation { cont in
            writeQueue.async {
                do {
                    let ext = preferredExtension.trimmingCharacters(in: CharacterSet(charactersIn: ".")).isEmpty ? "png" : preferredExtension
                    let name = "\(UUID().uuidString).\(ext)"
                    let url = dir.appendingPathComponent(name)
                    try data.write(to: url, options: .atomic)
                    cont.resume(returning: name)
                } catch {
                    cont.resume(throwing: error)
                }
            }
        }
    }

    func importDownloadedMedia(from url: URL, filename: String) throws -> String {
        let ext = (filename as NSString).pathExtension
        let localName = "\(UUID().uuidString).\(ext.isEmpty ? "png" : ext)"
        try FileManager.default.moveItem(at: url, to: mediaURL(for: localName))
        return localName
    }

    func mediaURL(for filename: String) -> URL {
        mediaDirectory.appendingPathComponent(filename)
    }

    func deleteMedia(filename: String) {
        guard !filename.isEmpty, filename != ".", filename != "..", !filename.contains("/") else { return }
        let url = mediaDirectory.appendingPathComponent(filename)
        GalleryVideoPreview.remove(for: url)
        PortalVideoPoster.remove(for: url)
        writeQueue.async {
            guard (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true else { return }
            try? FileManager.default.removeItem(at: url)
        }
    }
}
