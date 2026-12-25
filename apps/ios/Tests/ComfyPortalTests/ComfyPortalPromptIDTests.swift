import XCTest
@testable import ComfyPortal

/// Every prompt we send must carry a `prompt_id` ComfyUI accepts — a canonical lowercase hyphenated
/// UUID (`comfy_execution/jobs.py` `validate_job_id`), or none at all.
private final class PromptIDMockURLProtocol: URLProtocol {
    static var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))?
    static var promptBodies: [[String: Any]] = []
    private static let lock = NSLock()

    static func record(_ body: [String: Any]) {
        lock.lock()
        promptBodies.append(body)
        lock.unlock()
    }

    static func recorded() -> [[String: Any]] {
        lock.lock()
        defer { lock.unlock() }
        return promptBodies
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        if request.url?.path == "/prompt", let data = Self.bodyData(of: request),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            Self.record(json)
        }
        guard let handler = Self.handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
            return
        }
        do {
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}

    private static func bodyData(of request: URLRequest) -> Data? {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let read = stream.read(&buffer, maxLength: buffer.count)
            if read <= 0 { break }
            data.append(buffer, count: read)
        }
        return data
    }
}

final class ComfyPortalPromptIDTests: XCTestCase {
    /// ComfyUI's rule, restated: `str(uuid.UUID(value)) == value`.
    private func comfyAccepts(_ value: String) -> Bool {
        let pattern = #"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"#
        return value.range(of: pattern, options: .regularExpression) != nil
    }

    override func tearDown() {
        PromptIDMockURLProtocol.handler = nil
        PromptIDMockURLProtocol.promptBodies = []
        super.tearDown()
    }

    private func mockClient() -> ComfyAPIClient {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [PromptIDMockURLProtocol.self]
        return ComfyAPIClient(session: URLSession(configuration: cfg))
    }

    /// Answers like ComfyUI: rejects a non-canonical prompt_id, echoes the accepted one.
    private func installComfyLikeServer() {
        PromptIDMockURLProtocol.handler = { req in
            let url = req.url!
            if url.path == "/prompt" {
                let body = PromptIDMockURLProtocol.recorded().last ?? [:]
                if let id = body["prompt_id"] as? String {
                    guard self.comfyAccepts(id) else {
                        let error = #"{"error":{"type":"invalid_prompt_id","message":"prompt_id must be a valid UUID"},"node_errors":{}}"#
                        return (HTTPURLResponse(url: url, statusCode: 400, httpVersion: nil, headerFields: nil)!, Data(error.utf8))
                    }
                    return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!,
                            Data(#"{"prompt_id":"\#(id)","number":1,"node_errors":{}}"#.utf8))
                }
                let minted = UUID().uuidString.lowercased()
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!,
                        Data(#"{"prompt_id":"\#(minted)","number":1,"node_errors":{}}"#.utf8))
            }
            if url.path == "/system_stats" {
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"system":{},"devices":[]}"#.utf8))
            }
            return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
        }
    }

    // MARK: PortalPromptID

    func testNewIDsAreCanonicalLowercase() {
        for _ in 0..<50 {
            let id = PortalPromptID.make()
            XCTAssertTrue(comfyAccepts(id), id)
            XCTAssertTrue(PortalPromptID.isCanonical(id))
        }
    }

    func testCanonicalLowercasesAndRejectsNonUUIDs() {
        XCTAssertEqual(
            PortalPromptID.canonical("4F2C1A9E-8B7D-4C3E-9A1B-2C3D4E5F6A7B"),
            "4f2c1a9e-8b7d-4c3e-9a1b-2c3d4e5f6a7b"
        )
        XCTAssertEqual(PortalPromptID.canonical("4f2c1a9e-8b7d-4c3e-9a1b-2c3d4e5f6a7b"), "4f2c1a9e-8b7d-4c3e-9a1b-2c3d4e5f6a7b")
        XCTAssertNil(PortalPromptID.canonical("pid-partial"))
        XCTAssertNil(PortalPromptID.canonical(""))
        XCTAssertNil(PortalPromptID.canonical(nil))
        XCTAssertFalse(PortalPromptID.isCanonical("4F2C1A9E-8B7D-4C3E-9A1B-2C3D4E5F6A7B"))
    }

    // MARK: API client

    func testClientSendsCanonicalIDEvenWhenGivenUppercase() async throws {
        installComfyLikeServer()
        let conn = ServerConnection(id: "c", name: "Studio", host: "127.0.0.1:18361", useSSL: false, online: true, hasToken: false, revision: 1)
        let upper = UUID().uuidString
        let receipt = try await mockClient().submitPrompt(connection: conn, token: nil, prompt: ["1": ["class_type": "SaveImage", "inputs": [:]]], requestedPromptId: upper)
        let sent = try XCTUnwrap(PromptIDMockURLProtocol.recorded().last?["prompt_id"] as? String)
        XCTAssertEqual(sent, upper.lowercased())
        XCTAssertEqual(receipt, upper.lowercased())
    }

    func testClientOmitsAnIDThatIsNotAUUID() async throws {
        installComfyLikeServer()
        let conn = ServerConnection(id: "c", name: "Studio", host: "127.0.0.1:18361", useSSL: false, online: true, hasToken: false, revision: 1)
        let receipt = try await mockClient().submitPrompt(connection: conn, token: nil, prompt: ["1": ["class_type": "SaveImage", "inputs": [:]]], requestedPromptId: "pid-partial")
        XCTAssertNil(PromptIDMockURLProtocol.recorded().last?["prompt_id"], "a non-UUID id is left out so the server mints one")
        XCTAssertTrue(comfyAccepts(receipt))
    }

    // MARK: Store submission paths (Run, Generate ×N, retry)

    private let workflowJSON = """
    {
      "3": {"class_type": "KSampler", "_meta": {"title": "Sampler"}, "inputs": {"seed": 7, "steps": 4, "cfg": 5.0}},
      "9": {"class_type": "SaveImage", "_meta": {"title": "Save"}, "inputs": {"images": ["3", 0]}}
    }
    """

    @MainActor
    private func makeStore() async throws -> (AppStore, WorkflowDocument, URL) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-361-\(UUID().uuidString)", isDirectory: true)
        let store = AppStore(persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(), comfyClient: mockClient(), autoRecoverJobs: false)
        _ = try await store.createWorkspace(name: "Studio", hostInput: "prompt-id.local:8188", token: nil)
        let wf = try store.importWorkflow(data: Data(workflowJSON.utf8), title: "Portrait")
        return (store, wf, dir)
    }

    /// Waits for this run's own POST. Runs queued by other tests may still be submitting, so a count of
    /// recorded bodies doesn't say whose they are.
    @MainActor
    private func waitForPrompt(_ id: String, file: StaticString = #filePath, line: UInt = #line) async throws {
        let deadline = ContinuousClock.now + .seconds(20)
        while !PromptIDMockURLProtocol.recorded().contains(where: { $0["prompt_id"] as? String == id }) {
            guard ContinuousClock.now < deadline else {
                XCTFail("The run \(id) was never sent.", file: file, line: line)
                return
            }
            try await Task.sleep(for: .milliseconds(50))
        }
    }

    @MainActor
    func testAddressChangeBeforeRegistrationDoesNotSubmitTheCapturedRun() async throws {
        installComfyLikeServer()
        let (store, wf, dir) = try await makeStore()
        defer { try? FileManager.default.removeItem(at: dir) }

        let job = try XCTUnwrap(store.submitGeneration(workflowId: wf.id))
        let requestID = try XCTUnwrap(job.requestedPromptId)
        let task = try XCTUnwrap(store.activeExecutionTasks[job.id])
        let index = try XCTUnwrap(store.connections.firstIndex { $0.id == job.connectionId })
        store.connections[index].revision += 1
        store.connections[index].online = false
        await task.value
        let result = try XCTUnwrap(store.jobs.first { $0.id == job.id })
        XCTAssertFalse(PromptIDMockURLProtocol.recorded().contains { $0["prompt_id"] as? String == requestID })
        XCTAssertFalse(store.connections[index].online)
        XCTAssertEqual(result.phase, .failed)
        XCTAssertNil(result.promptId)
        XCTAssertNil(store.activeExecutionTasks[job.id])
    }

    @MainActor
    func testChangingAddressDuringPostKeepsTheOriginalReceiptWithoutMarkingNewServerOnline() async throws {
        installComfyLikeServer()
        let (store, wf, dir) = try await makeStore()
        defer { try? FileManager.default.removeItem(at: dir) }

        let job = try XCTUnwrap(store.submitGeneration(workflowId: wf.id))
        let requestID = try XCTUnwrap(job.requestedPromptId)
        let task = try XCTUnwrap(store.activeExecutionTasks[job.id])
        let index = try XCTUnwrap(store.connections.firstIndex { $0.id == job.connectionId })
        let received = expectation(description: "Captured the actual POST")
        let release = DispatchSemaphore(value: 0)
        let answer = try XCTUnwrap(PromptIDMockURLProtocol.handler)
        PromptIDMockURLProtocol.handler = { request in
            let response = try answer(request)
            if request.url?.path == "/prompt", String(decoding: response.1, as: UTF8.self).contains(requestID) {
                received.fulfill()
                _ = release.wait(timeout: .now() + 3)
            }
            return response
        }
        await fulfillment(of: [received], timeout: 3)
        store.connections[index].revision += 1
        store.connections[index].online = false
        release.signal()
        await task.value
        let result = try XCTUnwrap(store.jobs.first { $0.id == job.id })
        XCTAssertFalse(store.connections[index].online)
        XCTAssertEqual(result.phase, .failed)
        XCTAssertEqual(result.promptId, requestID)
        XCTAssertNil(store.activeExecutionTasks[job.id])
    }

    @MainActor
    func testLocalStopBeforeRegistrationDoesNotSubmit() async throws {
        installComfyLikeServer()
        let (store, wf, dir) = try await makeStore()
        defer { try? FileManager.default.removeItem(at: dir) }
        let job = try XCTUnwrap(store.submitGeneration(workflowId: wf.id))
        let task = try XCTUnwrap(store.activeExecutionTasks[job.id])
        let requestID = try XCTUnwrap(job.requestedPromptId)
        _ = await store.cancelJob(job.id)
        await task.value
        XCTAssertFalse(PromptIDMockURLProtocol.recorded().contains { $0["prompt_id"] as? String == requestID })
        XCTAssertEqual(store.jobs.first { $0.id == job.id }?.phase, .cancelled)
        XCTAssertNil(store.activeExecutionTasks[job.id])
    }

    @MainActor
    func testLateQueuePollDoesNotHideLiveSamplerProgress() async throws {
        installComfyLikeServer()
        let (store, wf, dir) = try await makeStore()
        defer { try? FileManager.default.removeItem(at: dir) }
        let conn = try XCTUnwrap(store.connections.first)
        let job = GenerationJob(
            id: "late-job", promptId: "live", workspaceId: wf.workspaceId, connectionId: conn.id,
            connectionRevision: conn.revision, workflowId: wf.id, workflowTitle: wf.title, origin: .workflow,
            phase: .waiting, progress: 0, totalNodes: 5, expectedCount: 1,
            savedWorkIds: [], frozenWorkflow: wf, createdAt: Date()
        )
        store.jobs = [job]
        let answer = try XCTUnwrap(PromptIDMockURLProtocol.handler)
        PromptIDMockURLProtocol.handler = { request in
            if let url = request.url, url.path == "/queue" {
                let body = #"{"queue_running":[[0,"other"]],"queue_pending":[[1,"live"]]}"#
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
            }
            return try answer(request)
        }
        let (socket, events) = AsyncStream<ComfyExecutionEvent>.makeStream()
        events.yield(.progress(promptId: "live", value: 6, max: 20, nodeId: "3"))
        store.liveQueueRemainingByConnection[conn.id] = 0
        let monitor = Task {
            await store.monitorPromptUntilSettled(jobId: job.id, promptId: "live", connection: conn, token: nil, wsStream: socket)
        }
        defer { monitor.cancel(); events.finish() }
        for _ in 0..<60 where store.liveQueueRemainingByConnection[conn.id] != 2 {
            try await Task.sleep(for: .milliseconds(20))
        }
        monitor.cancel()
        await monitor.value
        XCTAssertEqual(store.liveQueueRemainingByConnection[conn.id], 2, "The HTTP queue must actually arrive.")
        let queue = store.workspaceQueueSnapshot(workspaceId: wf.workspaceId)
        XCTAssertEqual(queue.runningJob?.phase, .generating)
        XCTAssertEqual(queue.runningJob?.stepValue, 6)
        XCTAssertEqual(queue.runningJob?.workflowProgress ?? 0, 0.06, accuracy: 0.00001)
        XCTAssertTrue(queue.waitingJobs.isEmpty)

        store.connections[0].revision += 1
        store.connections[0].online = false
        await store.monitorPromptUntilSettled(jobId: job.id, promptId: "live", connection: conn, token: nil, wsStream: nil)
        XCTAssertTrue(store.activeJobs(in: wf.workspaceId).isEmpty)
        XCTAssertFalse(store.connections[0].online)
    }

    @MainActor
    func testSingleRunSendsCanonicalID() async throws {
        installComfyLikeServer()
        let (store, wf, dir) = try await makeStore()
        defer { try? FileManager.default.removeItem(at: dir) }

        let job = try XCTUnwrap(store.submitGeneration(workflowId: wf.id))
        let requestID = try XCTUnwrap(job.requestedPromptId)
        XCTAssertTrue(comfyAccepts(requestID))
        try await waitForPrompt(requestID)
        let sent = PromptIDMockURLProtocol.recorded().compactMap { $0["prompt_id"] as? String }
        for id in sent {
            XCTAssertTrue(comfyAccepts(id), id)
        }
    }

    @MainActor
    func testQueuedRunsEachGetACanonicalID() async throws {
        installComfyLikeServer()
        let (store, wf, dir) = try await makeStore()
        defer { try? FileManager.default.removeItem(at: dir) }

        let jobs = store.submitWorkflowRuns(workflowId: wf.id, count: 3)
        XCTAssertEqual(jobs.count, 3)
        let ids = jobs.compactMap(\.requestedPromptId)
        XCTAssertEqual(ids.count, 3)
        XCTAssertEqual(Set(ids).count, 3, "each run has its own id")
        for id in ids {
            XCTAssertTrue(comfyAccepts(id), id)
        }
    }

    @MainActor
    func testRetryOfAJobSavedByAnOlderBuildSendsACanonicalID() async throws {
        installComfyLikeServer()
        let (store, wf, dir) = try await makeStore()
        defer { try? FileManager.default.removeItem(at: dir) }

        let first = try XCTUnwrap(store.submitGeneration(workflowId: wf.id))
        try await waitForPrompt(try XCTUnwrap(first.requestedPromptId))
        // A failed job persisted by an older build (uppercase id); Retry re-runs it.
        if let idx = store.jobs.firstIndex(where: { $0.id == first.id }) {
            store.jobs[idx].requestedPromptId = UUID().uuidString
            store.jobs[idx].phase = .failed
        }
        let retried = store.retryGeneration(jobId: first.id)
        let retriedJob = try XCTUnwrap(retried)
        let retriedID = try XCTUnwrap(retriedJob.requestedPromptId)
        XCTAssertTrue(comfyAccepts(retriedID))
        try await waitForPrompt(retriedID)
        for body in PromptIDMockURLProtocol.recorded() {
            let sent = try XCTUnwrap(body["prompt_id"] as? String)
            XCTAssertTrue(comfyAccepts(sent), sent)
        }
    }
}
