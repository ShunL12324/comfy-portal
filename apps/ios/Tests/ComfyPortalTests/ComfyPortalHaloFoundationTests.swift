import Foundation
import SwiftUI
import XCTest
@testable import ComfyPortal

private final class HaloFoundationMockURLProtocol: URLProtocol {
    static var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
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
}

final class ComfyPortalHaloFoundationTests: XCTestCase {

    override func tearDown() {
        HaloFoundationMockURLProtocol.handler = nil
        super.tearDown()
    }

    // MARK: - /system_stats Hardware Telemetry & Graceful Degradation

    func testSystemStatsParsesFullGPUAndVRAMAndFormatsHeaderSummary() {
        let gib: Int64 = 1_073_741_824
        let total = 32 * gib
        let free = 20 * gib
        let json = """
        {
          "system": { "comfyui_version": "0.3.18" },
          "devices": [
            {
              "name": "cuda:0 NVIDIA GeForce RTX 5090 : cudaMallocAsync",
              "vram_total": \(total),
              "vram_free": \(free)
            }
          ]
        }
        """
        let stats = ComfyAPIClient.parseSystemStats(data: Data(json.utf8), latencyMs: 14)
        XCTAssertEqual(stats.comfyVersion, "0.3.18")
        XCTAssertEqual(stats.gpuName, "cuda:0 NVIDIA GeForce RTX 5090 : cudaMallocAsync")
        XCTAssertEqual(stats.vramText, "32 GB VRAM")
        XCTAssertEqual(stats.vramTotalBytes, total)
        XCTAssertEqual(stats.vramUsedBytes, 12 * gib)
        XCTAssertEqual(stats.vramTotalGB ?? 0, 32.0, accuracy: 0.01)
        XCTAssertEqual(stats.vramUsedGB ?? 0, 12.0, accuracy: 0.01)
        XCTAssertEqual(stats.latencyMs, 14)

        let conn = ServerConnection(
            id: "c1",
            name: "Studio",
            host: "192.168.1.50:8188",
            useSSL: false,
            online: true,
            gpuName: "NVIDIA GeForce RTX 5090 : cudaMallocAsync",
            vramText: stats.vramText,
            vramUsedGB: stats.vramUsedGB,
            vramTotalGB: stats.vramTotalGB,
            comfyVersion: stats.comfyVersion,
            hasToken: false,
            revision: 1
        )
        XCTAssertEqual(conn.hardwareSummaryText, "RTX 5090 · 32 GB")
    }

    func testSystemStatsGracefullyHandlesMissingHardwareAndMalformedJSON() async {
        let emptyDevicesJSON = #"{"system":{"comfyui_version":"0.3.18"},"devices":[]}"#
        let emptyStats = ComfyAPIClient.parseSystemStats(data: Data(emptyDevicesJSON.utf8), latencyMs: 9)
        XCTAssertEqual(emptyStats.comfyVersion, "0.3.18")
        XCTAssertNil(emptyStats.gpuName)
        XCTAssertNil(emptyStats.vramText)
        XCTAssertNil(emptyStats.vramTotalGB)
        XCTAssertNil(emptyStats.vramUsedGB)

        let bareConn = ServerConnection(
            id: "c-bare",
            name: "Cloud",
            host: "cloud.example.com",
            useSSL: true,
            online: true,
            hasToken: false,
            revision: 1
        )
        XCTAssertNil(bareConn.hardwareSummaryText)

        let invalidStats = ComfyAPIClient.parseSystemStats(data: Data("not-json".utf8), latencyMs: 5)
        XCTAssertNil(invalidStats.gpuName)
        XCTAssertNil(invalidStats.vramText)
        XCTAssertNil(invalidStats.comfyVersion)

        // Non-blocking probe returns nil when server fails instead of throwing.
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [HaloFoundationMockURLProtocol.self]
        let session = URLSession(configuration: cfg)
        let client = ComfyAPIClient(session: session)
        HaloFoundationMockURLProtocol.handler = { _ in
            throw URLError(.cannotConnectToHost)
        }
        let offlineResult = await client.probeSystemStats(connection: bareConn, token: nil, timeout: 2)
        XCTAssertNil(offlineResult)
    }

    // MARK: - ComfyUI Groups Metadata & Subgraph Resolution

    func testWorkflowParserExtractsExplicitGroupsMetaGroupsAndSubgraphs() throws {
        let json = """
        {
          "prompt": {
            "1": { "class_type": "CheckpointLoaderSimple", "_meta": { "title": "Model" }, "inputs": { "ckpt_name": "flux.safetensors" } },
            "2": { "class_type": "CLIPTextEncode", "_meta": { "title": "Positive", "group": "Prompting" }, "inputs": { "text": "Sunset", "clip": ["1", 1] } },
            "10:1": { "class_type": "LoraLoader", "_meta": { "title": "Style LoRA" }, "inputs": { "lora_name": "a.safetensors", "strength_model": 0.7 } },
            "10:2": { "class_type": "KSampler", "_meta": { "title": "Sampler" }, "inputs": { "seed": 42, "steps": 24, "cfg": 5.5 } },
            "99": { "class_type": "SaveImage", "_meta": { "title": "Save" }, "inputs": { "images": ["10:2", 0] } }
          },
          "groups": [
            { "id": "grp-load", "title": "Loaders", "node_ids": ["1"], "color": "#FFA36B" }
          ]
        }
        """
        let doc = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "ws1", defaultTitle: "Grouped.json")
        XCTAssertEqual(doc.groups.count, 2)
        XCTAssertEqual(doc.groups[0].title, "Loaders")
        XCTAssertEqual(doc.groups[0].nodeIDs, ["1"])
        XCTAssertEqual(doc.groups[0].colorHex, "#FFA36B")
        XCTAssertEqual(doc.groups[1].title, "Prompting")
        XCTAssertEqual(doc.groups[1].nodeIDs, ["2"])

        let resolved = doc.resolvedNodeGroups
        XCTAssertEqual(resolved.map(\.title), ["Loaders", "Prompting", "Subgraph #10", "Other nodes"])
        XCTAssertEqual(resolved[2].isSubgraph, true)
        XCTAssertEqual(resolved[2].nodeIDs, ["10:1", "10:2"])
        XCTAssertEqual(resolved[3].nodeIDs, ["99"])

        // Backward-compatible roundtrip when persisted JSON omits `groups`.
        let encoded = try JSONEncoder().encode(doc)
        var obj = try XCTUnwrap(try JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        obj.removeValue(forKey: "groups")
        let strippedData = try JSONSerialization.data(withJSONObject: obj)
        let decoded = try JSONDecoder().decode(WorkflowDocument.self, from: strippedData)
        XCTAssertEqual(decoded.groups, [])
    }

    // MARK: - Unified ×N Multi-Submit Queue Snapshots & Non-Destructive History Reuse

    @MainActor
    func testUnifiedMultiSubmitFreezesIndependentSnapshotsWithoutMutatingBatchSize() async throws {
        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("HaloFoundation-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [HaloFoundationMockURLProtocol.self]
        let session = URLSession(configuration: cfg)
        let client = ComfyAPIClient(session: session)

        HaloFoundationMockURLProtocol.handler = { req in
            let url = req.url!
            let http = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
            if url.path == "/queue" {
                return (http, Data(#"{"queue_running":[],"queue_pending":[]}"#.utf8))
            }
            if url.path == "/system_stats" {
                return (http, Data(#"{"system":{"comfyui_version":"0.3.18"},"devices":[]}"#.utf8))
            }
            // Hold /prompt slightly or reject cleanly so pre-dispatch waiting items remain testable deterministically
            throw URLError(.timedOut)
        }

        let store = AppStore(
            persistence: PortalPersistence(directory: tempDir),
            secrets: InMemorySecretStore(),
            comfyClient: client,
            autoRecoverJobs: false
        )

        let conn = ServerConnection(
            id: "conn-1",
            name: "Studio",
            host: "192.168.1.99:8188",
            useSSL: false,
            online: true,
            hasToken: false,
            revision: 1
        )
        let ws1 = Workspace(
            id: "ws-1",
            name: "Studio",
            connectionId: conn.id,
            section: .workflows,
            recentWorkflowId: nil,
            activeConversationId: nil,
            createdAt: Date()
        )
        let ws2 = Workspace(
            id: "ws-2",
            name: "Lab",
            connectionId: conn.id,
            section: .workflows,
            recentWorkflowId: nil,
            activeConversationId: nil,
            createdAt: Date()
        )
        let wfJSON = """
        {
          "1": { "class_type": "EmptyLatentImage", "_meta": { "title": "Latent" }, "inputs": { "width": 1024, "height": 1024, "batch_size": 1 } },
          "2": { "class_type": "KSampler", "_meta": { "title": "KSampler" }, "inputs": { "seed": 1001, "steps": 20, "cfg": 6.5, "latent_image": ["1", 0] } }
        }
        """
        let wf = try ComfyWorkflowParser.parse(data: Data(wfJSON.utf8), workspaceId: ws1.id, defaultTitle: "Portrait.json")
        store.connections = [conn]
        store.workspaces = [ws1, ws2]
        store.activeWorkspaceId = ws1.id
        store.workflows = [wf]

        // Enqueue ×3 runs via unified queue API
        let submitted = store.submitWorkflowRuns(workflowId: wf.id, count: 3)
        XCTAssertEqual(submitted.count, 3)
        XCTAssertNotNil(submitted[0].enqueueBatchId)
        XCTAssertEqual(Set(submitted.compactMap(\.enqueueBatchId)).count, 1)

        // EmptyLatentImage.batch_size MUST remain untouched (1), NEVER mutated to 3!
        for job in submitted {
            XCTAssertEqual(job.frozenWorkflow.nodes["1"]?.inputs["batch_size"]?.intValue, 1)
            XCTAssertEqual(job.frozenWorkflow.nodes["2"]?.inputs["steps"]?.intValue, 20)
        }
        // Random seed mode freezes distinct seeds per queued job
        let seeds = Set(submitted.compactMap { $0.frozenWorkflow.nodes["2"]?.inputs["seed"]?.intValue })
        XCTAssertGreaterThanOrEqual(seeds.count, 2, "Independent ×3 runs should freeze distinct random seeds")

        // Mutating the live workflow AFTER submission must NEVER alter frozen queued snapshots!
        store.workflows[0].nodes["2"]?.inputs["steps"] = .int(55)
        for job in submitted {
            let stored = try XCTUnwrap(store.jobs.first(where: { $0.id == job.id }))
            XCTAssertEqual(stored.frozenWorkflow.nodes["2"]?.inputs["steps"]?.intValue, 20)
        }

        // Unified workspaceQueueSnapshot sees all 3 in ws-1 and 0 in ws-2
        let snap1 = store.workspaceQueueSnapshot(workspaceId: ws1.id)
        XCTAssertEqual(snap1.activeCount, 3)
        XCTAssertNotNil(snap1.runningJob)
        XCTAssertEqual(snap1.waitingCount, 2)
        XCTAssertEqual(snap1.waitingCount(forWorkflowId: wf.id), 2)
        XCTAssertEqual(store.workspaceQueueSnapshot(workspaceId: ws2.id).activeCount, 0)

        // Cancel the 3rd pre-dispatch queued job -> immediately cancelled & decrements unified queue count
        let cancelled = await store.cancelQueuedJob(submitted[2].id)
        XCTAssertTrue(cancelled)
        let afterCancelJob = try XCTUnwrap(store.jobs.first(where: { $0.id == submitted[2].id }))
        XCTAssertEqual(afterCancelJob.phase, .cancelled)
        XCTAssertNotNil(afterCancelJob.completedAt)
        XCTAssertEqual(store.workspaceQueueSnapshot(workspaceId: ws1.id).waitingCount, 1)

        // Reuse History settings restores steps=20 onto live workflow (currently 55) without auto-running
        let work = GalleryWork(
            id: "work-1",
            jobId: submitted[0].id,
            label: "Portrait",
            kind: .image,
            localFilename: "sample.png",
            createdAt: Date(),
            provenance: WorkProvenance(
                workspaceId: ws1.id,
                workspaceName: ws1.name,
                workspaceRemoved: false,
                workflowId: wf.id,
                workflowTitle: wf.title,
                origin: .workflow,
                seed: 1001,
                steps: 20,
                cfg: 6.5,
                width: 1024,
                height: 1024
            ),
            frozenWorkflow: submitted[0].frozenWorkflow
        )
        let jobCountBeforeReuse = store.jobs.count
        let reused = store.reuseHistorySettings(from: work, into: wf.id)
        XCTAssertTrue(reused)
        XCTAssertEqual(store.workflows[0].nodes["2"]?.inputs["steps"]?.intValue, 20)
        XCTAssertEqual(store.jobs.count, jobCountBeforeReuse, "Reuse settings must NEVER auto-run")

        // Cancel any background dispatch tasks before teardown
        for (_, task) in store.activeExecutionTasks { task.cancel() }
    }

    // MARK: - Unified Hand-Drawn PortalGlyph Catalog Integrity


    // MARK: - Opus Flagship Unified PortalTheme Palette, Single-Copper Focus & 12 Spring Constants
}
