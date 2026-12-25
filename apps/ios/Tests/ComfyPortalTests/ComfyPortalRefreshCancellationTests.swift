import Combine
import XCTest
@testable import ComfyPortal

private final class RefreshCancellationMockURLProtocol: URLProtocol {
    static var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let handler = Self.handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        do {
            let (resp, data) = try handler(request)
            client?.urlProtocol(self, didReceive: resp, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

private final class RefreshTestSecretStore: SecretStoring {
    private var storage: [String: String] = [:]
    func saveSecret(_ value: String, account: String) throws { storage[account] = value }
    func readSecret(account: String) -> String? { storage[account] }
    func deleteSecret(account: String) { storage.removeValue(forKey: account) }
    func hasSecret(account: String) -> Bool { storage[account] != nil }
}

final class ComfyPortalRefreshCancellationTests: XCTestCase {
    private var tempDirs: [URL] = []

    override func tearDown() {
        RefreshCancellationMockURLProtocol.handler = nil
        for dir in tempDirs {
            try? FileManager.default.removeItem(at: dir)
        }
        tempDirs.removeAll()
        super.tearDown()
    }

    private func makeTempDir() -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("portal-235-tests-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        tempDirs.append(dir)
        return dir
    }

    private func makeMockClient() -> ComfyAPIClient {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [RefreshCancellationMockURLProtocol.self]
        return ComfyAPIClient(session: URLSession(configuration: cfg))
    }

    @MainActor
    private func makeOnlineStore() -> (AppStore, String, String) {
        let store = AppStore(
            persistence: PortalPersistence(directory: makeTempDir()),
            secrets: RefreshTestSecretStore(),
            comfyClient: makeMockClient()
        )
        let connId = "conn-235"
        let wsId = "ws-235"
        store.connections = [
            ServerConnection(
                id: connId,
                name: "Studio",
                host: "192.168.1.50:8188",
                useSSL: false,
                schemeExplicit: true,
                online: true,
                gpuName: "RTX 4090",
                vramText: "24 GB",
                comfyVersion: "0.3.60",
                hasToken: false,
                revision: 1
            )
        ]
        store.workspaces = [
            Workspace(
                id: wsId,
                name: "Studio",
                connectionId: connId,
                section: .workflows,
                recentWorkflowId: nil,
                activeConversationId: nil,
                createdAt: Date()
            )
        ]
        store.activeWorkspaceId = wsId
        return (store, wsId, connId)
    }

    func testClassifyNetworkErrorRecognizesCancellationAndNeverMarksUnreachable() {
        let urlCancelled = URLError(.cancelled)
        let nsCancelled = NSError(domain: NSURLErrorDomain, code: NSURLErrorCancelled)
        let wrapped = NSError(domain: "TestWrapper", code: 1, userInfo: [NSUnderlyingErrorKey: nsCancelled])

        XCTAssertTrue(ComfyAPIError.isCancellationError(urlCancelled))
        XCTAssertTrue(ComfyAPIError.isCancellationError(nsCancelled))
        XCTAssertTrue(ComfyAPIError.isCancellationError(wrapped))
        XCTAssertTrue(ComfyAPIError.isCancellationError(CancellationError()))
        XCTAssertTrue(ComfyAPIError.isCancellationError(ComfyAPIError.cancelled))

        XCTAssertEqual(ComfyAPIError.classifyNetworkError(urlCancelled, host: "192.168.1.50:8188"), .cancelled)
        XCTAssertEqual(ComfyAPIError.classifyNetworkError(nsCancelled, host: "192.168.1.50:8188"), .cancelled)
        XCTAssertEqual(ComfyAPIError.classifyNetworkError(CancellationError(), host: "192.168.1.50:8188"), .cancelled)
    }

    /// When URLSession returns NSURLErrorCancelled (-999), refreshConnectionWithDiagnostics
    /// must NOT flip an online server to Offline or populate lastFailureReason / lastFailureMessage.
    @MainActor
    func testCancelledRefreshNeverFlipsOnlineStatusToOffline() async {
        let (store, wsId, connId) = makeOnlineStore()

        RefreshCancellationMockURLProtocol.handler = { _ in
            throw NSError(domain: NSURLErrorDomain, code: NSURLErrorCancelled)
        }

        await store.refreshConnectionWithDiagnostics(
            for: wsId,
            triggerServerSync: true,
            retryBackoffNanoseconds: []
        )

        let conn = store.connections.first(where: { $0.id == connId })
        XCTAssertEqual(conn?.online, true, "NSURLErrorCancelled (-999) must NEVER flip an online connection to Offline")
        XCTAssertNil(conn?.lastFailureReason)
        XCTAssertNil(conn?.lastFailureMessage)
    }

    /// Simulates SwiftUI `.refreshable` cancelling its outer task mid-gesture.
    /// `refreshConnection(for:)` must keep running in a protected task so `/system_stats` stays Online
    /// AND server workflow sync genuinely completes.
    @MainActor
    func testProtectedPullToRefreshCompletesWorkflowSyncEvenWhenOuterTaskCancels() async {
        let (store, wsId, connId) = makeOnlineStore()
        var syncedWorkflowRequested = false

        RefreshCancellationMockURLProtocol.handler = { req in
            let path = req.url?.path ?? ""
            let resp = HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
            if path == "/system_stats" {
                Thread.sleep(forTimeInterval: 0.08)
                let body = #"{"system":{"comfyui_version":"0.3.60"},"devices":[{"name":"RTX 4090","vram_total":25769803776}]}"#
                return (resp, Data(body.utf8))
            }
            if path == "/object_info" {
                return (resp, Data("{}".utf8))
            }
            if path == "/api/cpe/workflow/list" {
                let body = #"{"status":"success","workflows":[{"filename":"pulled_scene.json","modified":1700000000,"size":128}]}"#
                return (resp, Data(body.utf8))
            }
            if path == "/cpe/workflow/get-and-convert" {
                syncedWorkflowRequested = true
                let body = #"{"status":"success","data":{"workflow":{"1":{"class_type":"CLIPTextEncode","_meta":{"title":"Prompt"},"inputs":{"text":"hello"}}}}}"#
                return (resp, Data(body.utf8))
            }
            return (resp, Data("{}".utf8))
        }

        // Launch refreshConnection inside an outer task and cancel the outer task immediately (simulating SwiftUI .refreshable gesture end)
        let outerRefresh = Task { @MainActor in
            await store.refreshConnection(for: wsId)
        }
        try? await Task.sleep(nanoseconds: 15_000_000)
        outerRefresh.cancel()
        await outerRefresh.value

        // Allow the protected inner task to finish syncing
        for _ in 0..<40 {
            if store.workflows.contains(where: { $0.serverSync?.filename == "pulled_scene.json" }) {
                break
            }
            try? await Task.sleep(nanoseconds: 25_000_000)
        }

        let conn = store.connections.first(where: { $0.id == connId })
        XCTAssertEqual(conn?.online, true, "Protected refresh must remain Online when outer .refreshable task cancels")
        XCTAssertNil(conn?.lastFailureReason)
        XCTAssertTrue(syncedWorkflowRequested, "Protected refresh must still complete server workflow sync")
        XCTAssertTrue(
            store.workflows.contains(where: { $0.serverSync?.filename == "pulled_scene.json" }),
            "Synced server workflow must appear in workspace after pull-to-refresh"
        )
    }

    /// A sync brings the workflows one by one. The first stays on top and the others line up below it, in the
    /// order the list keeps when the sync is over and after a restart.
    @MainActor
    func testSyncedWorkflowsLineUpBelowTheFirstAndStayThere() async throws {
        let (store, wsId, _) = makeOnlineStore()
        RefreshCancellationMockURLProtocol.handler = { req in
            let resp = HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            if req.url?.path == "/api/cpe/workflow/list" {
                let files = [("old", 100), ("new", 300), ("middle", 200), ("twin", 200)]
                    .map { #"{"filename":"\#($0.0).json","modified":\#($0.1),"size":1}"# }
                return (resp, Data(#"{"status":"success","workflows":[\#(files.joined(separator: ","))]}"#.utf8))
            }
            let node = #"{"1":{"class_type":"CLIPTextEncode","inputs":{"text":"hello"}}}"#
            return (resp, Data(#"{"status":"success","data":{"workflow":\#(node)}}"#.utf8))
        }
        var seen: [[String]] = []
        let watch = store.objectWillChange.sink { _ in
            let titles = store.workflows(in: wsId).map(\.title)
            if seen.last != titles { seen.append(titles) }
        }
        await store.syncServerWorkflows(for: wsId)
        watch.cancel()

        let order = ["new", "middle", "twin", "old"]
        XCTAssertEqual(store.workflows(in: wsId).map(\.title), order)
        for titles in seen { XCTAssertEqual(titles, Array(order.prefix(titles.count))) }
        XCTAssertEqual(store.workflowArrivals.count, 4)

        let encoder = JSONEncoder(), decoder = JSONDecoder()
        encoder.dateEncodingStrategy = .iso8601
        decoder.dateDecodingStrategy = .iso8601
        store.workflows = try decoder.decode([WorkflowDocument].self, from: encoder.encode(store.workflows))
        XCTAssertEqual(store.workflows(in: wsId).map(\.title), order)

        await store.syncServerWorkflows(for: wsId)
        XCTAssertEqual(store.workflows(in: wsId).map(\.title), order)
        XCTAssertEqual(store.workflowArrivals.count, 4, "Nothing new came")
    }

    func testArrivalsFollowEachOtherAndNoneWaitsLong() throws {
        var arrivals = WorkflowArrivals()
        let now = Date()
        for id in 0..<50 { arrivals.add("\(id)", at: now) }
        let waits = try (0..<50).map { try XCTUnwrap(arrivals.moment(of: "\($0)")).timeIntervalSince(now) }
        XCTAssertEqual(waits[0], 0, accuracy: 0.001)
        XCTAssertEqual(waits[1], WorkflowArrivals.step, accuracy: 0.001)
        XCTAssertEqual(waits, waits.sorted())
        XCTAssertEqual(try XCTUnwrap(waits.last), WorkflowArrivals.longestWait, accuracy: 0.001)

        arrivals.add("later", at: now.addingTimeInterval(10))
        XCTAssertNil(arrivals.moment(of: "0"))
        XCTAssertTrue(PortalRowArrival.isDue(arrivals.moment(of: "later"), now: now.addingTimeInterval(10)))
        XCTAssertFalse(PortalRowArrival.isDue(arrivals.moment(of: "later"), now: now.addingTimeInterval(20)))
        XCTAssertFalse(PortalRowArrival.isDue(nil, now: now))
    }
}
