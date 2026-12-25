import UIKit
import XCTest
@testable import ComfyPortal

/// 2.0 opens for the first time over what the React Native app left behind.
final class ComfyPortalExpoImportTests: XCTestCase {
    private var root: URL!
    private var secrets: InMemorySecretStore!

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: storageFolder, withIntermediateDirectories: true)
        secrets = InMemorySecretStore()
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: root)
    }

    private var storageFolder: URL { root.appendingPathComponent("AsyncStorage") }
    private var documents: URL { root.appendingPathComponent("Documents") }

    /// Lays a fixture out the way AsyncStorage does: short values in the manifest, long ones in files of their own.
    private func install(_ fixture: String, keychain: [String: String] = [:]) throws -> ExpoStorage {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: fixture, withExtension: "json"))
        var manifest: [String: Any] = [:]
        for (key, value) in JSONSlice(try Data(contentsOf: url)).members {
            if value.data.count <= 1024 {
                manifest[key] = String(decoding: value.data, as: UTF8.self)
            } else {
                manifest[key] = NSNull()
                try value.data.write(to: storageFolder.appendingPathComponent(md5(key)))
            }
        }
        try JSONSerialization.data(withJSONObject: manifest).write(to: storageFolder.appendingPathComponent("manifest.json"))
        return ExpoStorage(storageDirectory: storageFolder, documentsDirectory: documents) { keychain[$0] }
    }

    private func md5(_ key: String) -> String {
        // Worked out outside the app, so a change of the app's own hashing shows.
        ["workflows-storage": "8bb240b5c63c1602cd3e1e18a52d1f47"][key] ?? ExpoStorage(
            storageDirectory: storageFolder, documentsDirectory: documents, readKeychain: { _ in nil }
        ).fileURL(for: key).lastPathComponent
    }

    @discardableResult
    private func picture(_ path: String, size: CGSize = CGSize(width: 40, height: 60)) throws -> URL {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let data = UIGraphicsImageRenderer(size: size, format: format).pngData { context in
            UIColor.orange.setFill()
            context.fill(CGRect(origin: .zero, size: size))
        }
        let url = documents.appendingPathComponent(path)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: url)
        return url
    }

    @MainActor private func open(_ storage: ExpoStorage) -> AppStore {
        AppStore(
            persistence: PortalPersistence(directory: root.appendingPathComponent("Swift")), secrets: secrets,
            autoRecoverJobs: false, expoStorage: storage
        )
    }

    private func oldText(_ key: String, _ storage: ExpoStorage) throws -> String {
        String(decoding: try XCTUnwrap(storage.value(key)), as: UTF8.self)
    }

    // MARK: 1.1.0

    @MainActor func testServersOf110ComeWithTheirTokens() throws {
        let store = open(try install("expo-1.1.0"))
        XCTAssertEqual(store.workspaces.map(\.name), ["Home", "Cloud", "Lab", "Tunnel"])
        XCTAssertEqual(store.connections.map(\.host), [
            "192.168.1.20:8188", "comfy.example.com:443", "lab.example.com:8188", "tunnel.example.com:8443",
        ])
        XCTAssertEqual(store.connections.map(\.useSSL), [false, true, false, true])
        XCTAssertEqual(store.connections.map(\.hasToken), [true, true, false, false])
        XCTAssertEqual(secrets.readSecret(account: KeychainStore.serverTokenAccount(connectionId: "s-home")), "token-home-1")
        XCTAssertEqual(secrets.readSecret(account: KeychainStore.serverTokenAccount(connectionId: "s-cloud")), "token-cloud-2")
        XCTAssertEqual(store.appearance, .dark)
    }

    @MainActor func testWorkflowsOf110KeepTheirGraphCoverAndServer() throws {
        try picture("workflows/w-local/thumbnail.png")
        let store = open(try install("expo-1.1.0"))
        XCTAssertEqual(Set(store.workflows.map(\.id)), ["w-local", "w-sync"])
        let workflow = try XCTUnwrap(store.workflows.first { $0.id == "w-local" })
        XCTAssertEqual(workflow.title, "Lighthouse")
        XCTAssertEqual(workflow.workspaceId, "s-home")
        XCTAssertEqual(workflow.nodes.count, 7)
        XCTAssertEqual(workflow.snapshotSummary.seed, 77)
        let cover = try XCTUnwrap(workflow.coverImageFilename)
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.persistence.mediaURL(for: cover).path))
        XCTAssertEqual(store.activeWorkspaceId, "s-home")
        XCTAssertEqual(store.quickAction?.workflowId, "w-local")
        XCTAssertEqual(store.quickAction?.targetNodeId, "6")

        let synced = try XCTUnwrap(store.workflows.first { $0.id == "w-sync" })
        XCTAssertEqual(synced.source, .server)
        XCTAssertEqual(synced.serverSync?.filename, "sub/Synced.json")
        XCTAssertEqual(synced.serverSync?.base?.size, 4321)
        // Its server had been removed: Workflow History has it.
        XCTAssertEqual(store.workflowHistory.map(\.id), ["w-gone"])
        XCTAssertEqual(store.expoImportReport?.notes, ["1 workflows without a readable graph were left out."])
    }

    @MainActor func testTheAIProviderOf110ComesWithItsKey() throws {
        let store = open(try install("expo-1.1.0"))
        let provider = try XCTUnwrap(store.aiConfigurations.first)
        XCTAssertEqual(provider.format, .chatCompletions)
        XCTAssertEqual(provider.endpoint, "https://api.deepseek.com/v1")
        XCTAssertEqual(provider.model, "deepseek-chat")
        XCTAssertEqual(provider.temperature, 0.7)
        XCTAssertEqual(provider.customSystemPrompt, "Answer briefly.")
        XCTAssertTrue(provider.hasAPIKey)
        XCTAssertTrue(provider.isConfigured)
        let account = try XCTUnwrap(KeychainStore.aiProviderKeyAccount(format: provider.format, endpoint: provider.endpoint))
        XCTAssertEqual(secrets.readSecret(account: account), "ai-key-3")
    }

    @MainActor func testPlainKeysLeaveTheOldStorageAndNothingElseDoes() throws {
        let storage = try install("expo-1.1.0")
        let workflows = try storage.value("workflows-storage")
        _ = open(storage)
        let servers = try oldText("servers-storage", storage), provider = try oldText("ai-assistant-storage", storage)
        XCTAssertFalse(servers.contains("token-"))
        XCTAssertFalse(provider.contains("ai-key-3"))
        XCTAssertEqual(try ExpoImport.servers(in: storage).compactMap { $0["name"] as? String }, ["Home", "Cloud", "Lab", "Tunnel"])
        XCTAssertTrue(provider.contains("deepseek-chat"))
        XCTAssertEqual(try storage.value("workflows-storage"), workflows)
        for file in try FileManager.default.contentsOfDirectory(at: root.appendingPathComponent("Swift"), includingPropertiesForKeys: nil)
            where !file.hasDirectoryPath {
            let text = String(decoding: try Data(contentsOf: file), as: UTF8.self)
            XCTAssertFalse(text.contains("token-home-1") || text.contains("ai-key-3"), file.lastPathComponent)
        }
    }

    @MainActor func testAKeyStaysWhereItIsUntilKeychainTakesIt() throws {
        let storage = try install("expo-1.1.0")
        secrets.failNextSave = true
        let first = open(storage)
        XCTAssertEqual(first.workspaces.count, 4)
        XCTAssertEqual(first.expoImportReport?.secrets, false)
        XCTAssertTrue(try oldText("servers-storage", storage).contains("token-home-1"))

        let second = open(storage)
        XCTAssertEqual(second.expoImportReport?.secrets, true)
        XCTAssertEqual(second.workspaces.count, 4)
        XCTAssertEqual(second.connections.first?.hasToken, true)
        XCTAssertFalse(try oldText("servers-storage", storage).contains("token-"))
    }

    // MARK: Works

    @MainActor func testWorksOf110ComeWithSizeDateAndWorkflow() async throws {
        let storage = try install("expo-1.1.0")
        let folder = "server/s-home/workflows/w-local/generated/"
        let old = try picture(folder + "2026-02-01T09:31:00.250Z-aaa.png")
        try picture(folder + "2026-02-02T09:31:00.250Z-bbb.png")
        try picture("server/s-deleted/workflows/w-gone/generated/2026-01-07T11:00:00.000Z-ccc.png")
        let graph = try XCTUnwrap(storage.state("workflows-storage")?["workflow"]?.elements.first?["data"])
        let details = #"{"timestamp":"2026-02-01T09:31:00.250Z","promptId":"p-1","originalUrl":"file:///x.png","workflow":"#
        try (Data(details.utf8) + graph.data + Data("}".utf8)).write(to: old.appendingPathExtension("json"))

        let store = open(storage)
        await store.expoImportTask?.value
        XCTAssertEqual(store.galleryWorks.count, 3)
        XCTAssertEqual(store.galleryWorks.map(\.createdAt), store.galleryWorks.map(\.createdAt).sorted(by: >))
        let work = try XCTUnwrap(store.galleryWorks.first { $0.jobId == "p-1" })
        XCTAssertEqual(work.createdAt.timeIntervalSince1970, 1_769_938_260.25, accuracy: 0.01)
        XCTAssertEqual([work.width, work.height], [40, 60])
        XCTAssertEqual(work.provenance.workflowTitle, "Lighthouse")
        XCTAssertEqual(work.provenance.workspaceName, "Home")
        XCTAssertEqual(work.provenance.seed, 77)
        XCTAssertEqual(work.frozenWorkflow?.nodes.count, 7)
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.persistence.mediaURL(for: try XCTUnwrap(work.localFilename)).path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: old.path), "The old file stays for a way back")
        XCTAssertEqual(store.galleryWorks.filter(\.provenance.workspaceRemoved).map(\.provenance.workflowTitle), ["Old one"])
        XCTAssertEqual(store.expoImportReport?.savedWorks, 3)
        XCTAssertEqual(store.expoImportReport?.isDone, true)
    }

    @MainActor func testTokensLeaveTheAddressesInOldRecords() async throws {
        let storage = try install("expo-internal")
        let old = try picture("server/s-home/workflows/w-local/generated/2026-02-01T09:31:00.250Z-aaa.png")
        let record = old.appendingPathExtension("json")
        let head = #"{ "timestamp": "2026-02-01T09:31:00.250Z", "workflow": {"6":{"inputs":{"text":"a?token=stays 🌊"},"class_type":"CLIPTextEncode"}}, "originalUrl": "#
        let address = #""http://me:pass-1@192.168.1.20:8188/view?filename=a%20b.png&subfolder=&type=output&token=tok-1""#
        try Data((head + address + "}").utf8).write(to: record)

        let store = open(storage)
        await store.expoImportTask?.value
        XCTAssertEqual(store.expoImportReport?.isDone, true)
        let clean = #""http://192.168.1.20:8188/view?filename=a%20b.png&subfolder=&type=output""#
        XCTAssertEqual(try String(contentsOf: record, encoding: .utf8), head + clean + "}")
        XCTAssertEqual(store.galleryWorks.first { $0.serverFilename == "a b.png" }?.serverOutputType, "output")
        let index = try oldText("cp-media-v2", storage)
        XCTAssertFalse(index.contains("token-in-url"))
        XCTAssertTrue(index.contains("harbour_00001_.png&subfolder=day&type=output"))
    }

    func testOnlyCredentialsAreTakenOutOfAnAddress() {
        func clean(_ address: String) -> String? {
            ExpoStorage.withoutCredentials(Data("{\"originalUrl\":\"\(address)\"}".utf8)).map {
                JSONSlice($0).dictionary?["originalUrl"] as? String ?? "unreadable"
            }
        }
        XCTAssertEqual(clean("https://h/view?token=a&filename=x.png"), "https://h/view?filename=x.png")
        XCTAssertEqual(clean("https://h/view?filename=x.png&api_key=a&API-Key=b&type=temp"), "https://h/view?filename=x.png&type=temp")
        XCTAssertEqual(clean("https://h/view?access_token=a"), "https://h/view")
        XCTAssertEqual(clean("https://u:p@h:1/view?filename=x.png"), "https://h:1/view?filename=x.png")
        XCTAssertNil(clean("https://h/view?filename=token_key@2x.png&type=output"))
        XCTAssertNil(clean("file:///var/Documents/a.png"))
    }

    @MainActor func testARecordThatCannotBeChangedIsTriedAgain() async throws {
        let storage = try install("expo-1.1.0")
        let folder = try picture("server/s-home/workflows/w-local/generated/2026-02-01T09:31:00.250Z-aaa.png").deletingLastPathComponent()
        let record = folder.appendingPathComponent("2026-02-01T09:31:00.250Z-aaa.png.json")
        try Data(#"{"originalUrl":"https://h/view?filename=x.png&token=tok-1"}"#.utf8).write(to: record)
        let files = FileManager.default
        try files.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder.path)
        defer { try? files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path) }
        let first = open(storage)
        await first.expoImportTask?.value
        XCTAssertEqual(first.galleryWorks.count, 1)
        XCTAssertEqual(first.expoImportReport?.works, false)

        try files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path)
        let second = open(storage)
        await second.expoImportTask?.value
        XCTAssertEqual(second.galleryWorks.count, 1)
        XCTAssertEqual(second.expoImportReport?.isDone, true)
        XCTAssertFalse(try String(contentsOf: record, encoding: .utf8).contains("tok-1"))
    }

    // MARK: Once

    @MainActor func testItHappensOnce() async throws {
        let storage = try install("expo-1.1.0")
        try picture("server/s-home/workflows/w-local/generated/2026-02-01T09:31:00.250Z-aaa.png")
        let first = open(storage)
        await first.expoImportTask?.value
        first.workflows.removeAll { $0.id == "w-local" }
        first.galleryWorks = []
        first.appearance = .light
        XCTAssertTrue(first.saveToDisk())
        first.flushPersistence()
        let report = first.expoImportReport

        let second = open(storage)
        XCTAssertNil(second.expoImportTask)
        XCTAssertEqual(second.workflows.map(\.id), ["w-sync"])
        XCTAssertTrue(second.galleryWorks.isEmpty)
        XCTAssertEqual(second.appearance, .light)
        XCTAssertEqual(second.expoImportReport, report)
    }

    @MainActor func testWorksGoOnWhereTheyStopped() async throws {
        let storage = try install("expo-1.1.0")
        for day in 1...3 { try picture("server/s-home/workflows/w-local/generated/2026-02-0\(day)T09:31:00.250Z-aaa.png") }
        let first = open(storage)
        await first.expoImportTask?.value
        // As if the app had been closed after the first one.
        first.galleryWorks = Array(first.galleryWorks.prefix(1))
        XCTAssertTrue(first.saveToDisk())
        first.flushPersistence()
        var report = try XCTUnwrap(first.expoImportReport)
        report.works = false
        try JSONEncoder().encode(report).write(to: root.appendingPathComponent("Swift/expo-import.json"))

        let second = open(storage)
        await second.expoImportTask?.value
        XCTAssertEqual(second.galleryWorks.count, 3)
        XCTAssertEqual(Set(second.galleryWorks.map(\.id)).count, 3)
    }

    @MainActor func testWithoutOldDataNothingHappens() {
        let store = open(ExpoStorage(storageDirectory: storageFolder, documentsDirectory: documents) { _ in nil })
        XCTAssertTrue(store.workspaces.isEmpty)
        XCTAssertNil(store.expoImportReport)
    }

    @MainActor func testUnreadableOldDataLeavesAnEmptyAppThatOpens() throws {
        let storage = try install("expo-1.1.0")
        try Data("{\"state\":{\"workfl".utf8).write(to: storageFolder.appendingPathComponent(md5("workflows-storage")))
        for _ in 0..<7 {
            let store = open(storage)
            XCTAssertTrue(store.workspaces.isEmpty)
        }
        let store = open(storage)
        XCTAssertEqual(store.expoImportReport?.library, false)
        XCTAssertEqual(store.expoImportReport?.attempts, ExpoImportReport.mostAttempts)
        XCTAssertTrue(try oldText("servers-storage", storage).contains("token-home-1"), "What wasn't taken over stays")
    }

    // MARK: Other versions

    @MainActor func test10xHadNoProviderType() throws {
        let store = open(try install("expo-1.0.6"))
        XCTAssertEqual(store.workspaces.map(\.name), ["Home"])
        XCTAssertEqual(store.workflows.map(\.source), [.imported])
        XCTAssertEqual(store.aiConfigurations.first?.format, .chatCompletions)
        XCTAssertEqual(store.aiConfigurations.first?.endpoint, "https://llm.example.com/v1")
        XCTAssertEqual(store.aiConfigurations.first?.hasAPIKey, true)
    }

    @MainActor func testTheLaterLayoutWithKeysInKeychain() async throws {
        try picture("media-v2/m1.png")
        let storage = try install("expo-internal", keychain: [
            "cp.secret.server.s-cloud.slot.b2": "cloud-token", "cp.secret.server.s-home": "home-token", "cp.secret.ai.anthropic": "an-key",
            "cp.secret.hf": "hf-key", "cp.secret.vast": "vast-key", "cp.secret.var.MY_TOKEN": "my-value",
        ])
        let store = open(storage)
        await store.expoImportTask?.value

        XCTAssertEqual(store.connections.map(\.useSSL), [false, true])
        XCTAssertEqual(store.connections.map(\.hasToken), [true, true])
        XCTAssertEqual(secrets.readSecret(account: KeychainStore.serverTokenAccount(connectionId: "s-cloud")), "cloud-token")
        XCTAssertEqual(try store.environmentVariables.names(), ["HF_TOKEN", "MY_TOKEN", "VAST_API_KEY"])
        XCTAssertEqual(store.environmentVariables.value("MY_TOKEN"), "my-value")
        XCTAssertEqual(store.aiConfigurations.first?.format, .anthropic)
        XCTAssertEqual(store.aiConfigurations.first?.hasAPIKey, true)

        XCTAssertEqual(Set(store.workflows.map(\.id)), ["w-local", "w-local-2", "w-sync"])
        let workflow = try XCTUnwrap(store.workflows.first { $0.id == "w-local" })
        XCTAssertEqual(workflow.pinnedNodeIDs, ["6", "3"])
        XCTAssertEqual(workflow.bypassedNodeIDs, ["7"])
        let synced = try XCTUnwrap(store.workflows.first { $0.id == "w-sync" })
        XCTAssertTrue(synced.isFavorite)
        XCTAssertNotEqual(synced.nodes, synced.serverSync?.base?.nodes, "Edited here, and seen as edited")
        XCTAssertEqual(store.activeWorkspaceId, "s-cloud")
        XCTAssertEqual(store.workspaces.first?.recentWorkflowId, "w-sync")
        XCTAssertEqual(store.hiddenServerWorkflows, ["s-home": ["Hidden.json"]])

        let work = try XCTUnwrap(store.galleryWorks.first)
        XCTAssertEqual(work.id, "m1")
        XCTAssertEqual(work.provenance.seed, 1234)
        XCTAssertEqual(work.provenance.outputNodeId, "9")
        XCTAssertEqual(work.serverFilename, "harbour_00001_.png")
        XCTAssertEqual(work.serverSubfolder, "day")
        let state = try Data(contentsOf: root.appendingPathComponent("Swift/state-v1.json"))
        XCTAssertFalse(String(decoding: state, as: UTF8.self).contains("token-in-url"))
    }

    func testPartsOfAJSONTextStayAsTheyWereWritten() {
        let slice = JSONSlice(Data(#" { "z" : [1, "a,]\"}", {"b":2,"a":1}] , "a\"b":null} "#.utf8))
        XCTAssertEqual(slice.members.map(\.key), ["z", "a\"b"])
        XCTAssertEqual(slice["z"]?.elements.map { String(decoding: $0.data, as: UTF8.self) }, ["1", #""a,]\"}""#, #"{"b":2,"a":1}"#])
        XCTAssertTrue(JSONSlice(Data("{}".utf8)).members.isEmpty)
        XCTAssertTrue(JSONSlice(Data(#"{"a":"#.utf8)).members.isEmpty)
    }
}
