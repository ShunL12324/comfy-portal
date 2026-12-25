import Foundation

/// What was taken over from the app before 2.0, kept beside the state. While it says something isn't done, the next
/// launch goes on with it.
struct ExpoImportReport: Codable, Equatable {
    var library = false
    var secrets = false
    var works = false
    /// Launches that tried without getting further.
    var attempts = 0
    var servers = 0, workflows = 0, savedKeys = 0, savedWorks = 0
    var finishedAt: Date?
    var notes: [String] = []

    static let mostAttempts = 5
    var isDone: Bool { library && secrets && works }
}

/// 2.0 replaces the React Native app in place. Its servers, workflows, settings and keys are there on the first
/// screen; the works follow in the background.
extension AppStore {
    private var expoReportURL: URL { persistence.baseDirectory.appendingPathComponent("expo-import.json") }

    var expoImportReport: ExpoImportReport? {
        (try? Data(contentsOf: expoReportURL)).flatMap { try? JSONDecoder().decode(ExpoImportReport.self, from: $0) }
    }

    private func write(_ report: ExpoImportReport) {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try? encoder.encode(report).write(to: expoReportURL, options: .atomic)
    }

    func importFromExpo(_ storage: ExpoStorage) {
        var report = expoImportReport ?? ExpoImportReport()
        guard !report.isDone, report.attempts < ExpoImportReport.mostAttempts, storage.exists,
              storageCorruptionMessage == nil else { return }
        // Counted before anything is read: what brings the app down is not tried for ever.
        report.attempts += 1
        write(report)

        if !report.library {
            do {
                let library = try ExpoImport.library(from: storage)
                take(library, into: &report)
                guard saveNow() else { return }
                report.library = true
            } catch {
                report.notes = ["The saved library couldn’t be read (\((error as NSError).domain) \((error as NSError).code))."]
                write(report)
                return
            }
            write(report)
        }
        if !report.secrets {
            do {
                try takeSecrets(from: storage, into: &report)
                report.secrets = true
            } catch {
                // Keychain is closed while the device is locked. That says nothing about the data, so it is always tried again.
                report.attempts = 0
                let note = "Some keys couldn’t be moved to Keychain yet."
                if !report.notes.contains(note) { report.notes.append(note) }
            }
            write(report)
        }
        guard !report.works else { return write(report) }
        expoImportTask = Task { [weak self] in await self?.takeWorks(from: storage) }
    }

    private func saveNow() -> Bool {
        let before = persistence.completedWriteCount
        guard saveToDisk() else { return false }
        flushPersistence()
        return persistence.completedWriteCount > before
    }

    // MARK: Servers, workflows, settings

    private func take(_ library: ExpoImport.Library, into report: inout ExpoImportReport) {
        let state = PortalServerMerge.merge(library.state).state
        let isFirst = workspaces.isEmpty
        connections += state.connections.filter { new in !connections.contains { $0.id == new.id } }
        workspaces += state.workspaces.filter { new in !workspaces.contains { $0.id == new.id } }
        var added = state.workflows.filter { new in !workflows.contains { $0.id == new.id } }
        for index in added.indices { added[index].coverImageFilename = cover(for: added[index].id, in: library) }
        workflows += added.sorted { $0.savedAt > $1.savedAt }
        var records = state.workflowHistory.filter { new in !workflowHistory.contains { $0.id == new.id } }
        for index in records.indices { records[index].workflow.coverImageFilename = cover(for: records[index].id, in: library) }
        workflowHistory += records
        hiddenServerWorkflows.merge(state.hiddenServerWorkflows) { current, _ in current }
        if isFirst {
            appearance = state.appearance
            activeWorkspaceId = state.activeWorkspaceId
        }
        if quickAction == nil { quickAction = state.quickAction }
        if aiConfigurations.isEmpty {
            aiConfigurations = state.aiConfigurations
            activeAIConfigurationID = state.activeAIConfigurationID
        }
        report.servers = state.workspaces.count
        report.workflows = added.count
        report.notes = library.notes
    }

    private func cover(for id: String, in library: ExpoImport.Library) -> String? {
        guard let url = library.covers[id] else { return nil }
        let name = "\(UUID().uuidString).\(url.pathExtension.lowercased())"
        return (try? FileManager.default.copyItem(at: url, to: persistence.mediaURL(for: name))) == nil ? nil : name
    }

    // MARK: Keys

    /// The plain copies go once Keychain gives the same value back and the state that refers to it is on disk.
    private func takeSecrets(from storage: ExpoStorage, into report: inout ExpoImportReport) throws {
        var plainServers: Set<String> = [], plainAIKey = false, saved = 0
        func save(_ value: String, account: String) throws {
            // One that is there already was typed into this version, and stays.
            guard try secrets.checkReadableSecret(account: account) == nil else { return }
            try secrets.saveSecret(value, account: account)
            guard try secrets.checkReadableSecret(account: account) == value else { throw KeychainError.emptySecret }
            saved += 1
        }

        let servers = try ExpoImport.servers(in: storage), places = try expoPlaces(in: storage)
        for server in servers {
            guard let id = server["id"] as? String, let (token, isPlain) = try ExpoImport.token(of: server, in: storage),
                  let place = places[id], let index = connections.firstIndex(where: { $0.id == place.connectionId }) else { continue }
            try save(token, account: KeychainStore.serverTokenAccount(connectionId: place.connectionId))
            connections[index].hasToken = true
            if isPlain { plainServers.insert(id) }
        }
        if let (key, isPlain) = try ExpoImport.aiKey(in: storage), let provider = ExpoImport.provider(from: storage),
           let account = KeychainStore.aiProviderKeyAccount(format: provider.format, endpoint: provider.endpoint) {
            try save(key, account: account)
            plainAIKey = isPlain
        }
        for index in aiConfigurations.indices {
            aiConfigurations[index].hasAPIKey = hasAIProviderAPIKey(forFormat: aiConfigurations[index].format, endpoint: aiConfigurations[index].endpoint)
            aiConfigurations[index].isConfigured = computeProviderConfigured(aiConfigurations[index])
        }
        for (name, value) in try ExpoImport.variables(in: storage) where try !environmentVariables.names().contains(name) {
            try environmentVariables.save(name: name, value: value)
            saved += 1
        }
        report.savedKeys += saved
        guard saveNow() else { throw CocoaError(.fileWriteUnknown) }
        try storage.removePlainSecrets(servers: plainServers, aiKey: plainAIKey)
    }

    /// Where the things of an old server belong. Two entries for one address became one server.
    private func expoPlaces(in storage: ExpoStorage) throws -> [String: (workspaceId: String, connectionId: String, name: String)] {
        let old = try ExpoImport.library(from: storage).state.connections
        return old.reduce(into: [:]) { places, connection in
            let key = PortalServerMerge.endpointKey(connection)
            let workspace = workspaces.first { $0.id == connection.id }
                ?? workspaces.first { self.connection(for: $0).map(PortalServerMerge.endpointKey) == key }
            if let workspace { places[connection.id] = (workspace.id, workspace.connectionId, workspace.name) }
        }
    }

    // MARK: Works

    private func takeWorks(from storage: ExpoStorage) async {
        do {
            let titles = Dictionary(workflows.map { ($0.id, $0.title) } + workflowHistory.map { ($0.workflow.id, $0.workflowTitle) },
                                    uniquingKeysWith: { first, _ in first })
            let names = ExpoImport.Names(servers: try expoPlaces(in: storage), workflows: titles)
            let folder = persistence.mediaDirectory, known = Set(galleryWorks.map(\.id))
            let files = try await Task.detached(priority: .userInitiated) { try ExpoImport.workFiles(in: storage) }.value
                .filter { !known.contains($0.id) }
            var budget = 6_000_000, failed = 0
            for start in stride(from: 0, to: files.count, by: 50) {
                let batch = Array(files[start..<min(start + 50, files.count)]), left = budget
                let (works, rest, missed) = await Task.detached(priority: .userInitiated) {
                    var works: [GalleryWork] = [], rest = left, missed = 0
                    for file in batch {
                        do {
                            works.append(try await ExpoImport.work(file, names: names, storage: storage, mediaDirectory: folder, graphBudget: &rest))
                        } catch { missed += 1 }
                    }
                    return (works, rest, missed)
                }.value
                budget = rest
                failed += missed
                galleryWorks += works
                guard saveNow() else { return }
                var report = expoImportReport ?? ExpoImportReport()
                report.savedWorks += works.count
                report.attempts = 0
                write(report)
            }
            // Everything that came along is on disk now.
            let unchanged = await Task.detached(priority: .utility) { storage.removeCredentialsFromRecords() }.value
            var report = expoImportReport ?? ExpoImportReport()
            guard unchanged == 0 else {
                let note = "Some old records may still hold an address with a token."
                if !report.notes.contains(note) { report.notes.append(note) }
                return write(report)
            }
            if failed > 0 { report.notes.append("\(failed) works couldn’t be copied.") }
            if budget <= 0 { report.notes.append("Older works came without their workflow, to keep the saved state small.") }
            report.works = true
            report.finishedAt = Date()
            write(report)
        } catch {
            var report = expoImportReport ?? ExpoImportReport()
            report.notes.append("The list of works couldn’t be read.")
            write(report)
        }
    }
}
