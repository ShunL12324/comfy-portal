import SwiftUI
import UIKit
import XCTest
@testable import ComfyPortal

private final class ServerAssetsMockURLProtocol: URLProtocol {
    nonisolated(unsafe) static var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let handler = Self.handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        do {
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            if !data.isEmpty {
                client?.urlProtocol(self, didLoad: data)
            }
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

final class ComfyPortalServerAssetsTests: XCTestCase {
    private var tempDirs: [URL] = []

    override func tearDown() {
        ServerAssetsMockURLProtocol.handler = nil
        for dir in tempDirs {
            try? FileManager.default.removeItem(at: dir)
        }
        tempDirs.removeAll()
        super.tearDown()
    }

    private func makeTempDir() -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("comfy-assets-test-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        tempDirs.append(dir)
        return dir
    }

    @MainActor
    private func makeStore(dir: URL, token: String? = "secret-tok") -> (AppStore, ServerConnection, Workspace) {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [ServerAssetsMockURLProtocol.self]
        let session = URLSession(configuration: cfg)
        let client = ComfyAPIClient(session: session)
        let persistence = PortalPersistence(directory: dir)
        let secrets = InMemorySecretStore()
        let store = AppStore(persistence: persistence, secrets: secrets, comfyClient: client, autoRecoverJobs: false)

        let conn = ServerConnection(
            id: "conn-1",
            name: "Studio",
            host: "studio.local:8188",
            useSSL: false,
            online: true,
            hasToken: token != nil,
            revision: 1
        )
        if let token {
            try? secrets.saveSecret(token, account: KeychainStore.serverTokenAccount(connectionId: conn.id))
        }
        let ws = Workspace(
            id: "ws-1",
            name: "Studio",
            connectionId: conn.id,
            section: .workflows,
            recentWorkflowId: nil,
            activeConversationId: nil,
            createdAt: Date()
        )
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = ws.id
        return (store, conn, ws)
    }

    private func readRequestBody(_ req: URLRequest) -> Data {
        if let body = req.httpBody { return body }
        guard let stream = req.httpBodyStream else { return Data() }
        stream.open()
        defer { stream.close() }
        var out = Data()
        var buf = [UInt8](repeating: 0, count: 16 * 1024)
        while stream.hasBytesAvailable {
            let n = stream.read(&buf, maxLength: buf.count)
            if n <= 0 { break }
            out.append(buf, count: n)
        }
        return out
    }

    func testRenameSelectsMediaStemOnlyAndAllowsEditingFullDisplayTitles() {
        func selected(_ text: String) -> String { String(text[AssetFilename.initialSelection(text)]) }
        XCTAssertEqual(selected("Café.海岸.002.JPG"), "Café.海岸.002")
        XCTAssertEqual(selected("Coast.mp4"), "Coast")
        XCTAssertEqual(selected("Portrait v1.2"), "Portrait v1.2")
        XCTAssertEqual(selected("Broken."), "Broken.")
        XCTAssertEqual(selected(".jpg"), ".jpg")
        XCTAssertEqual(selected("No extension"), "No extension")
        XCTAssertEqual(AssetFilename.changedName("  Lake at dawn.png\n", original: "Beach.png"), "Lake at dawn.png")
        XCTAssertNil(AssetFilename.changedName("  original.png ", original: "original.png"))
        XCTAssertNil(AssetFilename.changedName("  ", original: "original.png"))
        XCTAssertTrue(AssetFilename.failureMessage(ComfyAPIError.serverError(409, "Duplicate")).contains("different name"))
        XCTAssertFalse(AssetFilename.failureMessage(ComfyAPIError.serverError(403, "Forbidden")).contains("403"))
    }

    // MARK: - 1. Official /api/assets Listing, Strict Image/Video Filtering & Cursor Pagination

    @MainActor
    func testOfficialAssetsListFiltersStrictlyToInputImagesAndVideosAndPaginates() async throws {
        let dir = makeTempDir()
        let (store, conn, ws) = makeStore(dir: dir)

        var requestedQueries: [String] = []
        var sawAuthHeader = false
        ServerAssetsMockURLProtocol.handler = { req in
            let url = req.url!
            if req.value(forHTTPHeaderField: "Authorization") == "Bearer secret-tok" {
                sawAuthHeader = true
            }
            let query = url.query ?? ""
            requestedQueries.append(query)

            if url.path == "/api/assets" && !query.contains("after=cursor-page-2") {
                let json = """
                {
                  "assets": [
                    {
                      "id": "11111111-1111-1111-1111-111111111111",
                      "name": "portrait.png",
                      "loader_path": "portrait.png",
                      "size": 102400,
                      "mime_type": "image/png",
                      "tags": ["input"],
                      "preview_url": "/api/assets/11111111-1111-1111-1111-111111111111/content",
                      "metadata": {"width": 1024, "height": 1280},
                      "created_at": "2026-12-16T10:00:00Z",
                      "updated_at": "2026-12-16T10:00:00Z"
                    },
                    {
                      "id": "22222222-2222-2222-2222-222222222222",
                      "name": "reel.mp4",
                      "loader_path": "clips/reel.mp4",
                      "size": 8450000,
                      "mime_type": "video/mp4",
                      "tags": ["input"],
                      "metadata": {"duration": 12.5, "width": 1920, "height": 1080},
                      "created_at": "2026-12-16T09:30:00Z",
                      "updated_at": "2026-12-16T09:30:00Z"
                    },
                    {
                      "id": "33333333-3333-3333-3333-333333333333",
                      "name": "voice.wav",
                      "loader_path": "voice.wav",
                      "mime_type": "audio/wav",
                      "tags": ["input"],
                      "created_at": "2026-12-16T09:00:00Z",
                      "updated_at": "2026-12-16T09:00:00Z"
                    },
                    {
                      "id": "44444444-4444-4444-4444-444444444444",
                      "name": "flux.safetensors",
                      "loader_path": "flux.safetensors",
                      "mime_type": "application/octet-stream",
                      "tags": ["models", "checkpoints"],
                      "created_at": "2026-12-16T08:00:00Z",
                      "updated_at": "2026-12-16T08:00:00Z"
                    },
                    {
                      "id": "55555555-5555-5555-5555-555555555555",
                      "name": "render_out.png",
                      "loader_path": "render_out.png",
                      "mime_type": "image/png",
                      "tags": ["output"],
                      "created_at": "2026-12-16T08:00:00Z",
                      "updated_at": "2026-12-16T08:00:00Z"
                    },
                    {
                      "id": "66666666-6666-6666-6666-666666666666",
                      "name": "thumb.png",
                      "loader_path": "thumb.png",
                      "mime_type": "image/png",
                      "tags": ["input", "preview"],
                      "created_at": "2026-12-16T08:00:00Z",
                      "updated_at": "2026-12-16T08:00:00Z"
                    },
                    {
                      "id": "77777777-7777-7777-7777-777777777777",
                      "name": "vector.svg",
                      "loader_path": "vector.svg",
                      "mime_type": "image/svg+xml",
                      "tags": ["input"],
                      "created_at": "2026-12-16T08:00:00Z",
                      "updated_at": "2026-12-16T08:00:00Z"
                    }
                  ],
                  "total": 3,
                  "has_more": true,
                  "next_cursor": "cursor-page-2"
                }
                """
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(json.utf8))
            }

            if url.path == "/api/assets" && query.contains("after=cursor-page-2") {
                let json = """
                {
                  "assets": [
                    {
                      "id": "88888888-8888-8888-8888-888888888888",
                      "name": "page2.jpg",
                      "loader_path": "page2.jpg",
                      "size": 50000,
                      "mime_type": "image/jpeg",
                      "tags": ["input"],
                      "created_at": "2026-12-15T10:00:00Z",
                      "updated_at": "2026-12-15T10:00:00Z"
                    }
                  ],
                  "total": 3,
                  "has_more": false
                }
                """
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(json.utf8))
            }
            return (HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        await store.refreshServerAssets(forWorkspaceId: ws.id)
        XCTAssertTrue(sawAuthHeader)
        XCTAssertTrue(requestedQueries.first?.contains("include_tags=input") == true)

        let snap1 = try XCTUnwrap(store.serverAssetsSnapshot(forWorkspaceId: ws.id))
        XCTAssertEqual(snap1.capability, .full)
        XCTAssertTrue(snap1.capability.canUpload)
        XCTAssertTrue(snap1.capability.canRename)
        XCTAssertTrue(snap1.capability.canDelete)
        XCTAssertTrue(snap1.hasMore)
        XCTAssertEqual(snap1.nextCursor, "cursor-page-2")
        // Audio, models, output, preview-tagged, and SVG must all be excluded
        XCTAssertEqual(snap1.assets.map(\.name), ["portrait.png", "reel.mp4"])
        XCTAssertEqual(snap1.assets[0].kind, .image)
        XCTAssertEqual(snap1.assets[0].width, 1024)
        XCTAssertEqual(snap1.assets[1].kind, .video)
        XCTAssertEqual(snap1.assets[1].loaderPath, "clips/reel.mp4")
        XCTAssertEqual(snap1.assets[1].subfolder, "clips")
        XCTAssertEqual(snap1.assets[1].durationSeconds, 12.5)

        // Verify URL & Bearer auth header helper for thumbnail & video playback
        let videoReqInfo = try XCTUnwrap(store.serverAssetMediaRequestInfo(forWorkspaceId: ws.id, asset: snap1.assets[1], thumbnail: false))
        XCTAssertEqual(videoReqInfo.url.path, "/api/assets/22222222-2222-2222-2222-222222222222/content")
        XCTAssertEqual(videoReqInfo.headers["Authorization"], "Bearer secret-tok")
        XCTAssertEqual(videoReqInfo.headers["Sec-Fetch-Dest"], "video")

        // Cursor pagination loads page 2
        await store.loadMoreServerAssets(forWorkspaceId: ws.id)
        let snap2 = try XCTUnwrap(store.serverAssetsSnapshot(forWorkspaceId: ws.id))
        XCTAssertEqual(snap2.assets.map(\.name), ["portrait.png", "reel.mp4", "page2.jpg"])
        XCTAssertFalse(snap2.hasMore)

        // Search filtering works across mixed image/video assets
        XCTAssertEqual(store.filteredServerAssets(forWorkspaceId: ws.id, query: "clips").map(\.name), ["reel.mp4"])
        XCTAssertEqual(store.filteredServerAssets(forWorkspaceId: ws.id, query: "page2").map(\.name), ["page2.jpg"])
        XCTAssertEqual(store.serverAssetsSnapshot(for: conn).assets.count, 3)
    }

    // MARK: - 2. Graceful Fallback When --enable-assets Is Disabled (503) or Absent (404)

    @MainActor
    func testDisabledAssetsFeatureGracefullyFallsBackToObjectInfoAndLegacyUpload() async throws {
        let dir = makeTempDir()
        let (store, _, ws) = makeStore(dir: dir)

        var sawLegacyUpload = false
        ServerAssetsMockURLProtocol.handler = { req in
            let url = req.url!
            if url.path == "/api/assets" {
                let disabled = #"{"error":{"code":"SERVICE_DISABLED","message":"Assets system is disabled. Start the server with --enable-assets."}}"#
                return (HTTPURLResponse(url: url, statusCode: 503, httpVersion: nil, headerFields: nil)!, Data(disabled.utf8))
            }
            if url.path == "/object_info" {
                let info = """
                {
                  "LoadImage": {
                    "input": { "required": { "image": [["hero.png", "sub/ref.jpg", "ignore.txt"]] } }
                  },
                  "VHS_LoadVideo": {
                    "input": { "required": { "video": [["motion.mp4", "none", "bad_audio.wav"]] } }
                  },
                  "LoadAudio": {
                    "input": { "required": { "audio": [["track.mp3"]] } }
                  }
                }
                """
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(info.utf8))
            }
            if url.path == "/upload/image" {
                sawLegacyUpload = true
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"name":"legacy_new.mp4"}"#.utf8))
            }
            return (HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        await store.refreshServerAssets(forWorkspaceId: ws.id)
        let snap = try XCTUnwrap(store.serverAssetsSnapshot(forWorkspaceId: ws.id))
        XCTAssertEqual(snap.capability, .fallbackLegacy)
        XCTAssertTrue(snap.capability.canUpload)
        XCTAssertFalse(snap.capability.canRename)
        XCTAssertFalse(snap.capability.canDelete)
        // Strictly images and videos only (no audio, no txt, no "none")
        XCTAssertEqual(Set(snap.assets.map(\.loaderPath)), Set(["hero.png", "sub/ref.jpg", "motion.mp4"]))
        XCTAssertTrue(snap.assets.allSatisfy { $0.isLegacyFallback && !$0.canMutateOnServer })

        let subRef = try XCTUnwrap(snap.assets.first(where: { $0.loaderPath == "sub/ref.jpg" }))
        let previewInfo = try XCTUnwrap(store.serverAssetMediaRequestInfo(forWorkspaceId: ws.id, asset: subRef, thumbnail: true))
        XCTAssertEqual(previewInfo.url.path, "/view")
        XCTAssertTrue(previewInfo.url.query?.contains("filename=ref.jpg") == true)
        XCTAssertTrue(previewInfo.url.query?.contains("subfolder=sub") == true)
        XCTAssertTrue(previewInfo.url.query?.contains("type=input") == true)

        // Upload in fallbackLegacy mode streams via POST /upload/image and updates shared list
        let uploadFile = dir.appendingPathComponent("legacy_new.mp4")
        try Data(repeating: 0x22, count: 8192).write(to: uploadFile)
        let uploaded = try await store.uploadServerAsset(
            forWorkspaceId: ws.id,
            fileURL: uploadFile,
            filename: "legacy_new.mp4",
            mimeType: "video/mp4"
        )
        XCTAssertTrue(sawLegacyUpload)
        XCTAssertEqual(uploaded.loaderPath, "legacy_new.mp4")
        XCTAssertEqual(uploaded.kind, .video)
        XCTAssertEqual(store.serverAssetsSnapshot(forWorkspaceId: ws.id)?.assets.first?.loaderPath, "legacy_new.mp4")

        // Rename & delete are cleanly blocked in fallbackLegacy mode
        do {
            _ = try await store.renameServerAsset(forWorkspaceId: ws.id, assetId: subRef.id, newName: "other.jpg")
            XCTFail("Expected rename rejection in fallbackLegacy mode")
        } catch {
            // expected
        }
        let delRes = await store.deleteServerAssets(forWorkspaceId: ws.id, assetIDs: [subRef.id])
        XCTAssertTrue(delRes.deletedIDs.isEmpty)
        XCTAssertEqual(delRes.failed.count, 1)
    }

    // MARK: - 3. Streaming Upload (POST /api/assets), Rename (PUT), Batch Delete (DELETE) with Partial Failure

    @MainActor
    func testStreamingAssetUploadRenameAndBatchDeleteWithPartialFailureSummary() async throws {
        let dir = makeTempDir()
        let (store, _, ws) = makeStore(dir: dir)

        // 1) Multi-chunk (600 KB) streaming multipart format verification for POST /api/assets
        var bigVideo = Data(count: 600 * 1024)
        bigVideo.withUnsafeMutableBytes { raw in
            guard let ptr = raw.bindMemory(to: UInt8.self).baseAddress else { return }
            for i in 0..<(600 * 1024) { ptr[i] = UInt8((i * 17 + 3) & 0xFF) }
        }
        let sourceURL = dir.appendingPathComponent("raw_clip.mp4")
        try bigVideo.write(to: sourceURL)

        let boundary = "AssetBoundary-264"
        let built = try ComfyAPIClient.buildAssetMultipartFile(
            sourceFileURL: sourceURL,
            filename: "raw_clip.mp4",
            mimeType: "video/mp4",
            tags: ["input"],
            boundary: boundary,
            directory: dir
        )
        defer { try? FileManager.default.removeItem(at: built.fileURL) }

        let builtData = try Data(contentsOf: built.fileURL)
        XCTAssertEqual(Int64(builtData.count), built.contentLength)
        let preambleLines = [
            "--\(boundary)\r\n",
            "Content-Disposition: form-data; name=\"tags\"\r\n\r\n[\"input\"]\r\n",
            "--\(boundary)\r\n",
            "Content-Disposition: form-data; name=\"name\"\r\n\r\nraw_clip.mp4\r\n",
            "--\(boundary)\r\n",
            "Content-Disposition: form-data; name=\"mime_type\"\r\n\r\nvideo/mp4\r\n",
            "--\(boundary)\r\n",
            "Content-Disposition: form-data; name=\"file\"; filename=\"raw_clip.mp4\"\r\n",
            "Content-Type: video/mp4\r\n\r\n"
        ]
        let expectedPreamble = Data(preambleLines.joined().utf8)
        let expectedTrailer = Data("\r\n--\(boundary)--\r\n".utf8)
        XCTAssertEqual(builtData.prefix(expectedPreamble.count), expectedPreamble)
        XCTAssertEqual(builtData.suffix(expectedTrailer.count), expectedTrailer)
        let extracted = builtData.subdata(in: expectedPreamble.count..<(builtData.count - expectedTrailer.count))
        XCTAssertEqual(extracted, bigVideo)

        // 2) Live store upload -> rename -> batch delete (2 succeed, 1 fails 403)
        let id1 = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1"
        let id2 = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2"
        let id3 = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3"
        var uploadBodySize = 0
        var renamePayloadName: String? = nil

        ServerAssetsMockURLProtocol.handler = { [weak self] req in
            let url = req.url!
            let method = req.httpMethod ?? "GET"
            if url.path == "/api/assets" && method == "POST" {
                uploadBodySize = self?.readRequestBody(req).count ?? 0
                let resp = """
                {
                  "id": "\(id1)",
                  "name": "raw_clip.mp4",
                  "loader_path": "raw_clip.mp4",
                  "size": \(bigVideo.count),
                  "mime_type": "video/mp4",
                  "tags": ["input"],
                  "created_new": true,
                  "created_at": "2026-12-16T12:00:00Z",
                  "updated_at": "2026-12-16T12:00:00Z"
                }
                """
                return (HTTPURLResponse(url: url, statusCode: 201, httpVersion: nil, headerFields: nil)!, Data(resp.utf8))
            }
            if url.path == "/api/assets/\(id1)" && method == "PUT" {
                let body = self?.readRequestBody(req) ?? Data()
                if let obj = try? JSONSerialization.jsonObject(with: body) as? [String: Any] {
                    renamePayloadName = obj["name"] as? String
                }
                let resp = """
                {
                  "id": "\(id1)",
                  "name": "renamed_clip.mp4",
                  "loader_path": "renamed_clip.mp4",
                  "size": \(bigVideo.count),
                  "mime_type": "video/mp4",
                  "tags": ["input"],
                  "created_at": "2026-12-16T12:00:00Z",
                  "updated_at": "2026-12-16T12:05:00Z"
                }
                """
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(resp.utf8))
            }
            if url.path == "/api/assets/\(id1)" && method == "DELETE" {
                return (HTTPURLResponse(url: url, statusCode: 204, httpVersion: nil, headerFields: nil)!, Data())
            }
            if url.path == "/api/assets/\(id2)" && method == "DELETE" {
                return (HTTPURLResponse(url: url, statusCode: 204, httpVersion: nil, headerFields: nil)!, Data())
            }
            if url.path == "/api/assets/\(id3)" && method == "DELETE" {
                let err = #"{"error":{"code":"FORBIDDEN","message":"Asset is locked on server"}}"#
                return (HTTPURLResponse(url: url, statusCode: 403, httpVersion: nil, headerFields: nil)!, Data(err.utf8))
            }
            if url.path == "/object_info" {
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
            }
            return (HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        // Upload
        let uploaded = try await store.uploadServerAsset(
            forWorkspaceId: ws.id,
            fileURL: sourceURL,
            filename: "raw_clip.mp4",
            mimeType: "video/mp4"
        )
        XCTAssertEqual(uploaded.id, id1)
        XCTAssertGreaterThan(uploadBodySize, bigVideo.count)

        // Seed two more items in snapshot to test batch deletion
        let key = AppStore.serverAssetsKey(for: store.connections[0])
        var seededSnap = try XCTUnwrap(store.serverAssetsByServerKey[key])
        seededSnap.assets.append(
            ServerAssetItem(id: id2, name: "a.png", loaderPath: "a.png", kind: .image, mimeType: "image/png", sizeBytes: 10, durationSeconds: nil, width: nil, height: nil, previewPath: nil, contentPath: "/api/assets/\(id2)/content", tags: ["input"], isImmutable: false, isLegacyFallback: false, createdAt: nil, updatedAt: nil)
        )
        seededSnap.assets.append(
            ServerAssetItem(id: id3, name: "locked.png", loaderPath: "locked.png", kind: .image, mimeType: "image/png", sizeBytes: 10, durationSeconds: nil, width: nil, height: nil, previewPath: nil, contentPath: "/api/assets/\(id3)/content", tags: ["input"], isImmutable: false, isLegacyFallback: false, createdAt: nil, updatedAt: nil)
        )
        seededSnap.totalCount = 3
        store.serverAssetsByServerKey[key] = seededSnap

        // Rename id1
        let renamed = try await store.renameServerAsset(forWorkspaceId: ws.id, assetId: id1, newName: "renamed_clip.mp4")
        XCTAssertEqual(renamePayloadName, "renamed_clip.mp4")
        XCTAssertEqual(renamed.name, "renamed_clip.mp4")
        XCTAssertEqual(store.serverAssetsSnapshot(forWorkspaceId: ws.id)?.assets.first(where: { $0.id == id1 })?.name, "renamed_clip.mp4")

        // Batch delete [id1, id2, id3] -> id1 & id2 deleted, id3 fails and remains in cache
        let batch = await store.deleteServerAssets(forWorkspaceId: ws.id, assetIDs: [id1, id2, id3], maxConcurrency: 2)
        XCTAssertEqual(Set(batch.deletedIDs), Set([id1, id2]))
        XCTAssertEqual(Array(batch.failed.keys), [id3])
        XCTAssertTrue(batch.isPartialFailure)
        XCTAssertEqual(store.serverAssetsSnapshot(forWorkspaceId: ws.id)?.assets.map(\.id), [id3])
    }

    // MARK: - 4. Shared Per-Server Cache Across Workspaces & Offline Preservation

    @MainActor
    func testTwoWorkspacesSharingSameServerShareLiveAssetsCacheAndPreserveOfflineCache() async throws {
        let dir = makeTempDir()
        let (store, _, ws1) = makeStore(dir: dir)

        // Add second workspace pointing to the SAME server via normalized address (with trailing slash & uppercase)
        let conn2 = ServerConnection(
            id: "conn-2",
            name: "Studio Mirror",
            host: "STUDIO.LOCAL:8188/",
            useSSL: false,
            online: true,
            hasToken: true,
            revision: 1
        )
        let ws2 = Workspace(
            id: "ws-2",
            name: "Video Lab",
            connectionId: conn2.id,
            section: .workflows,
            recentWorkflowId: nil,
            activeConversationId: nil,
            createdAt: Date()
        )
        store.connections.append(conn2)
        store.workspaces.append(ws2)

        XCTAssertEqual(AppStore.serverAssetsKey(for: store.connections[0]), AppStore.serverAssetsKey(for: conn2))

        var offline = false
        ServerAssetsMockURLProtocol.handler = { req in
            if offline {
                throw URLError(.cannotConnectToHost)
            }
            let json = """
            {
              "assets": [
                {
                  "id": "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1",
                  "name": "shared_bg.png",
                  "loader_path": "shared_bg.png",
                  "mime_type": "image/png",
                  "tags": ["input"],
                  "created_at": "2026-12-16T11:00:00Z",
                  "updated_at": "2026-12-16T11:00:00Z"
                }
              ],
              "total": 1,
              "has_more": false
            }
            """
            return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(json.utf8))
        }

        // Refresh from ws1 -> ws2 sees identical shared snapshot immediately
        await store.refreshServerAssets(forWorkspaceId: ws1.id)
        let ws2Snap = try XCTUnwrap(store.serverAssetsSnapshot(forWorkspaceId: ws2.id))
        XCTAssertEqual(ws2Snap.assets.map(\.name), ["shared_bg.png"])
        XCTAssertNotNil(ws2Snap.lastSyncedAt)
        let syncedAt = ws2Snap.lastSyncedAt

        // Flush cache to disk, then go offline and refresh -> cached assets + lastSyncedAt MUST remain intact
        store.flushServerAssetsCacheSync()
        offline = true
        await store.refreshServerAssets(forWorkspaceId: ws1.id)
        let offlineSnap = try XCTUnwrap(store.serverAssetsSnapshot(forWorkspaceId: ws1.id))
        XCTAssertEqual(offlineSnap.assets.map(\.name), ["shared_bg.png"], "Offline refresh must preserve cached assets")
        XCTAssertEqual(offlineSnap.lastSyncedAt, syncedAt)
        XCTAssertNotNil(offlineSnap.lastError)

        // Fresh AppStore cold-starting on the same persistence directory loads the offline disk cache
        let coldStore = AppStore(
            persistence: PortalPersistence(directory: dir),
            secrets: InMemorySecretStore(),
            comfyClient: store.comfyClient,
            autoRecoverJobs: false
        )
        coldStore.connections = store.connections
        coldStore.workspaces = store.workspaces
        let coldSnap = try XCTUnwrap(coldStore.serverAssetsSnapshot(forWorkspaceId: ws2.id))
        XCTAssertEqual(coldSnap.assets.map(\.name), ["shared_bg.png"])
        XCTAssertEqual(coldSnap.capability, .full)
    }

    @MainActor
    func testSharedInputChoicesGroupByWorkflowIdentityAndKeepNodeSelectionAcrossSearch() throws {
        let data = Data("""
        {"100":{"class_type":"LoadImage","inputs":{"image":"base.png"}},
         "104":{"class_type":"LoadImage","inputs":{"image":"style.png"}}}
        """.utf8)
        func targets() throws -> [ServerAssetWorkflowTarget] {
            let document = try ComfyWorkflowParser.parse(data: data, workspaceId: "a", defaultTitle: "Same title")
            return NodeMediaHelpers.compatibleMediaTargets(in: document, kind: .image).map { node, key in
                .init(workspaceId: "a", workflow: document, node: node, inputKey: key)
            }
        }

        let first = try targets()
        let second = try targets()
        let all = first + second
        let groups = WorkflowInputGroup.matching(all, query: "")
        XCTAssertEqual(groups.map(\.inputs), [first, second])
        XCTAssertEqual(WorkflowInputGroup.matching(all, query: "#").map(\.inputs), [first, second])
        let filtered = WorkflowInputGroup.matching(all, query: "#104")
        XCTAssertEqual(filtered.map(\.id), groups.map(\.id))
        XCTAssertEqual(filtered.flatMap(\.inputs).map(\.id), all.filter { $0.node.id == "104" }.map(\.id))
        XCTAssertEqual(filtered.first?.inputs.first?.inputMetadata, "#104 · style.png")
        XCTAssertTrue(WorkflowInputGroup.matching(all, query: "#1").isEmpty)
    }

    // MARK: - 5. Use In Workflow Delivers Server Asset Directly Without Re-Uploading

    @MainActor
    func testSendServerAssetToWorkflowTargetsSkipsReuploadAndAwaitsApply() throws {
        let dir = makeTempDir()
        let (store, _, ws) = makeStore(dir: dir)

        let wf = WorkflowDocument(
            id: "wf-media",
            workspaceId: ws.id,
            title: "Img2Vid",
            source: .imported,
            nodes: [
                "1": WorkflowNode(id: "1", classType: "LoadImage", title: "Load Reference", inputs: ["image": .string("old.png")]),
                "2": WorkflowNode(id: "2", classType: "LoadImage", title: "Linked Image", inputs: ["image": .link(nodeId: "9", outputIndex: 0)]),
                "3": WorkflowNode(id: "3", classType: "VHS_LoadVideo", title: "Load Video Clip", inputs: ["video": .string("")]),
                "4": WorkflowNode(id: "4", classType: "LoadAudio", title: "Load Audio", inputs: ["audio": .string("")])
            ],
            pinnedNodeIDs: ["1", "3"],
            bypassedNodeIDs: [],
            randomizeSeedNodeIDs: [],
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: nil,
            savedAt: Date()
        )
        store.workflows = [wf]

        let imageAsset = ServerAssetItem(
            id: "img-1",
            name: "hero.png",
            loaderPath: "sub/hero.png",
            kind: .image,
            mimeType: "image/png",
            sizeBytes: 1024,
            durationSeconds: nil,
            width: 512,
            height: 512,
            previewPath: "/api/assets/img-1/content",
            contentPath: "/api/assets/img-1/content?disposition=inline",
            tags: ["input"],
            isImmutable: false,
            isLegacyFallback: false,
            createdAt: Date(),
            updatedAt: Date()
        )
        let videoAsset = ServerAssetItem(
            id: "vid-1",
            name: "dance.mp4",
            loaderPath: "dance.mp4",
            kind: .video,
            mimeType: "video/mp4",
            sizeBytes: 4096,
            durationSeconds: 5.0,
            width: 1280,
            height: 720,
            previewPath: "/api/assets/vid-1/content",
            contentPath: "/api/assets/vid-1/content?disposition=inline",
            tags: ["input"],
            isImmutable: false,
            isLegacyFallback: false,
            createdAt: Date(),
            updatedAt: Date()
        )

        // Eligible targets strictly match kind and exclude linked inputs / LoadAudio
        let imageTargets = store.eligibleWorkflowTargets(for: imageAsset, inWorkspaceId: ws.id)
        XCTAssertEqual(imageTargets.map(\.node.id), ["1"])
        XCTAssertEqual(imageTargets.first?.inputKey, "image")
        let reference = try XCTUnwrap(imageTargets.first)
        XCTAssertEqual(reference.inputDescription, "#1 · Load Reference · old.png")
        for query in ["  #1 ", "img2vid", "Reference", "old.png", "LoadImage"] {
            XCTAssertTrue(reference.matches(query))
        }
        XCTAssertFalse(reference.matches("#10"))
        XCTAssertFalse(reference.matches("Linked Image"))

        let videoTargets = store.eligibleWorkflowTargets(for: videoAsset, inWorkspaceId: ws.id)
        XCTAssertEqual(videoTargets.map(\.node.id), ["3"])
        XCTAssertEqual(videoTargets.first?.inputKey, "video")

        // Fail test if any network call is attempted while staging/opening server asset
        var networkCalls = 0
        ServerAssetsMockURLProtocol.handler = { req in
            networkCalls += 1
            return (HTTPURLResponse(url: req.url!, statusCode: 500, httpVersion: nil, headerFields: nil)!, Data())
        }

        let opened = store.openServerAssetInWorkflow(
            asset: videoAsset,
            workspaceId: ws.id,
            workflowId: wf.id,
            targetNodeId: "3",
            targetInputKey: "video",
            preserveCurrentRoute: true
        )
        XCTAssertTrue(opened)
        XCTAssertEqual(networkCalls, 0, "Using an existing server asset must NOT trigger any upload network call")
        XCTAssertTrue(store.jobs.isEmpty, "Delivering an asset into a node must never auto-run the workflow")

        let session = try XCTUnwrap(store.activeRunSession)
        XCTAssertEqual(session.sourceWorkflowId, wf.id)
        XCTAssertEqual(session.initialEditingNodeId, "3")
        let deliveryId = try XCTUnwrap(session.pendingSharedImageDeliveryId)

        let consumed = try XCTUnwrap(
            store.consumeSharedMediaDelivery(id: deliveryId, workspaceId: ws.id, workflowId: wf.id, targetNodeId: "3")
        )
        XCTAssertEqual(consumed.preuploadedServerFilename, "dance.mp4")
        XCTAssertTrue(consumed.data.isEmpty, "Preuploaded server asset delivery must not duplicate bytes in memory")
        XCTAssertEqual(consumed.targetInputKey, "video")
        XCTAssertEqual(consumed.mediaKind, .video)
    }

    // MARK: - 10. Assets Use in workflow from .assets preserves route & preselected media awaiting Apply

    @MainActor
    func testAssetsUseInWorkflowFromAssetsSectionPreservesAssetsAndSetsPreselectedServerMedia() throws {
        let (store, _, ws) = makeStore(dir: makeTempDir())
        store.setWorkspaceSection(.assets)
        XCTAssertEqual(store.activeWorkspace?.section, .assets)

        let wf = WorkflowDocument(
            id: "wf-edit-photo",
            workspaceId: ws.id,
            title: "Edit Photo",
            source: .imported,
            nodes: [
                "1": WorkflowNode(id: "1", classType: "LoadImage", title: "Load Image", inputs: ["image": .string("example.png")])
            ],
            pinnedNodeIDs: ["1"],
            bypassedNodeIDs: [],
            randomizeSeedNodeIDs: [],
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: nil,
            savedAt: Date()
        )
        store.workflows = [wf]

        let imageAsset = ServerAssetItem(
            id: "asset-ref-13",
            name: "ref_13.png",
            loaderPath: "ref_13.png",
            kind: .image,
            mimeType: "image/png",
            sizeBytes: 17_408,
            durationSeconds: nil,
            width: 512,
            height: 512,
            previewPath: "/api/assets/asset-ref-13/content",
            contentPath: "/api/assets/asset-ref-13/content",
            tags: ["input"],
            isImmutable: false,
            isLegacyFallback: false,
            createdAt: Date(),
            updatedAt: Date()
        )

        var networkCalls = 0
        ServerAssetsMockURLProtocol.handler = { req in
            networkCalls += 1
            return (HTTPURLResponse(url: req.url!, statusCode: 500, httpVersion: nil, headerFields: nil)!, Data())
        }

        let opened = store.openServerAssetInWorkflow(
            asset: imageAsset,
            workspaceId: ws.id,
            workflowId: wf.id,
            targetNodeId: "1",
            targetInputKey: "image",
            preserveCurrentRoute: true
        )
        XCTAssertTrue(opened)
        XCTAssertEqual(networkCalls, 0, "Zero re-upload allowed when using an existing server asset")
        XCTAssertTrue(store.jobs.isEmpty, "Use in workflow must wait for Apply and never auto-run")
        XCTAssertEqual(store.activeWorkspace?.section, .assets, "Current Assets section must stay preserved underneath Run so Back returns to Assets")
        XCTAssertEqual(store.activeRoute, .home)
        XCTAssertEqual(store.workflow(by: wf.id)?.nodes["1"]?.inputs["image"]?.stringValue, "example.png", "Live workflow must remain untouched until Apply")

        let session = try XCTUnwrap(store.activeRunSession)
        XCTAssertEqual(session.initialEditingNodeId, "1")
        XCTAssertEqual(
            session.preselectedServerMedia,
            PreselectedServerMedia(nodeId: "1", inputKey: "image", filename: "ref_13.png")
        )

        let deliveryId = try XCTUnwrap(session.pendingSharedImageDeliveryId)
        let consumed = try XCTUnwrap(
            store.consumeSharedMediaDelivery(id: deliveryId, workspaceId: ws.id, workflowId: wf.id, targetNodeId: "1")
        )
        XCTAssertEqual(consumed.preuploadedServerFilename, "ref_13.png")
        store.finishSharedMediaDelivery(consumed.id)
        XCTAssertTrue(store.wasSharedMediaDeliveryConsumed(deliveryId))
        // Preselected server media remains available until Apply or editor dismiss even if view rebuilds
        XCTAssertEqual(store.activeRunSession?.preselectedServerMedia?.filename, "ref_13.png")

        store.clearActiveRunPreselectedServerMedia()
        XCTAssertNil(store.activeRunSession?.preselectedServerMedia)
    }

    // MARK: - 11. PortalNavigationHost drains Run push immediately after modal sheet dismissal


    // MARK: - 12. Assets refresh detects server offline while preserving cache & ignoring cancellation

    @MainActor
    func testRefreshServerAssetsMarksConnectionOfflineOnNetworkFailureButIgnoresCancellation() async throws {
        let (store, conn, ws) = makeStore(dir: makeTempDir())
        let key = AppStore.serverAssetsKey(for: conn)
        let syncedAt = Date(timeIntervalSince1970: 1_760_000_000)
        let busyWf = WorkflowDocument(
            id: "wf-1",
            workspaceId: ws.id,
            title: "Gen",
            source: .imported,
            nodes: [:],
            pinnedNodeIDs: [],
            bypassedNodeIDs: [],
            randomizeSeedNodeIDs: [],
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: nil,
            savedAt: syncedAt
        )
        let cachedAsset = ServerAssetItem(
            id: "cached-1",
            name: "ref_13.png",
            loaderPath: "ref_13.png",
            kind: .image,
            mimeType: "image/png",
            sizeBytes: 17_408,
            durationSeconds: nil,
            width: 512,
            height: 512,
            previewPath: "/api/assets/cached-1/content",
            contentPath: "/api/assets/cached-1/content",
            tags: ["input"],
            isImmutable: false,
            isLegacyFallback: false,
            createdAt: syncedAt,
            updatedAt: syncedAt
        )
        store.serverAssetsByServerKey[key] = ServerAssetsSnapshot(
            serverKey: key,
            capability: .full,
            assets: [cachedAsset],
            totalCount: 1,
            hasMore: false,
            nextCursor: nil,
            lastSyncedAt: syncedAt,
            lastError: nil,
            isLoading: false,
            isLoadingMore: false
        )

        // 1) Cancellation (-999 / URLError.cancelled) must NEVER flip connection offline
        ServerAssetsMockURLProtocol.handler = { _ in
            throw URLError(.cancelled)
        }
        await store.refreshServerAssets(forWorkspaceId: ws.id)
        let afterCancelConn = try XCTUnwrap(store.connection(for: ws))
        XCTAssertTrue(afterCancelConn.online, "URLError.cancelled (-999) must NEVER mark server offline")
        XCTAssertNil(afterCancelConn.lastFailureReason)

        // 2) Active-generation busy timeout must NOT falsely mark offline
        store.jobs = [
            GenerationJob(
                id: "active-job-1",
                promptId: "p-1",
                workspaceId: ws.id,
                connectionId: conn.id,
                connectionRevision: conn.revision,
                workflowId: busyWf.id,
                workflowTitle: busyWf.title,
                origin: .workflow,
                phase: .generating,
                progress: 0.4,
                currentNodeId: nil,
                expectedCount: 1,
                savedWorkIds: [],
                frozenWorkflow: busyWf,
                createdAt: Date()
            )
        ]
        ServerAssetsMockURLProtocol.handler = { _ in
            throw URLError(.timedOut)
        }
        await store.refreshServerAssets(forWorkspaceId: ws.id)
        XCTAssertTrue(store.connection(for: ws)?.online == true, "Timeout while an active job is running must not mark server offline")
        store.jobs = []

        // 3) Real connection failure (server stopped / cannotConnectToHost) MUST mark connection offline immediately
        ServerAssetsMockURLProtocol.handler = { _ in
            throw URLError(.cannotConnectToHost)
        }
        await store.runProtectedServerAssetsRefresh(forWorkspaceId: ws.id)
        let offlineConn = try XCTUnwrap(store.connection(for: ws))
        XCTAssertFalse(offlineConn.online, "Staying on Assets and refreshing against a down server must mark connection offline")
        XCTAssertEqual(offlineConn.lastFailureReason, .connectionRefused)
        XCTAssertNotNil(offlineConn.lastFailureMessage)

        let offlineSnap = try XCTUnwrap(store.serverAssetsSnapshot(forWorkspaceId: ws.id))
        XCTAssertEqual(offlineSnap.assets.map(\.id), ["cached-1"], "Cached assets must remain browsable while offline")
        XCTAssertEqual(offlineSnap.lastSyncedAt, syncedAt)
        let offlineGates = WorkspaceAssetsCapabilityGates(connection: offlineConn, snapshot: offlineSnap)
        XCTAssertFalse(offlineGates.isOnline)
        XCTAssertFalse(offlineGates.canUpload)
        XCTAssertFalse(offlineGates.canSelectForBatchDelete)

        // 4) Server recovery: next Assets refresh succeeds -> connection immediately returns online
        let okBody = """
        {
          "assets": [
            {
              "id": "cached-1",
              "name": "ref_13.png",
              "tags": ["input"],
              "mime_type": "image/png",
              "size": 17408
            }
          ],
          "total": 1,
          "has_more": false
        }
        """.data(using: .utf8)!
        ServerAssetsMockURLProtocol.handler = { req in
            return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, okBody)
        }
        await store.runProtectedServerAssetsRefresh(forWorkspaceId: ws.id)
        let recoveredConn = try XCTUnwrap(store.connection(for: ws))
        XCTAssertTrue(recoveredConn.online, "Successful Assets refresh must immediately restore online status")
        XCTAssertNil(recoveredConn.lastFailureReason)
        let recoveredGates = WorkspaceAssetsCapabilityGates(
            connection: recoveredConn,
            snapshot: store.serverAssetsSnapshot(forWorkspaceId: ws.id)
        )
        XCTAssertTrue(recoveredGates.isOnline)
        XCTAssertTrue(recoveredGates.canUpload)
        XCTAssertTrue(recoveredGates.canSelectForBatchDelete)
    }

    // MARK: - 13. Shared-server delete confirmation copy warns about other workspaces

    func testSharedServerDeleteConfirmationMessagesIncludeOtherWorkspaceWarning() {
        let soloSingle = WorkspaceAssetsSelectionState.singleDeleteConfirmationMessage(
            assetName: "ref_13.png",
            serverName: "Lab",
            sharedWorkspaceCount: 1
        )
        XCTAssertTrue(soloSingle.contains("ref_13.png"))
        XCTAssertTrue(soloSingle.contains("Lab"))
        XCTAssertFalse(soloSingle.contains("shared with"))

        let sharedTwoSingle = WorkspaceAssetsSelectionState.singleDeleteConfirmationMessage(
            assetName: "ref_13.png",
            serverName: "Lab",
            sharedWorkspaceCount: 2
        )
        XCTAssertTrue(sharedTwoSingle.contains("1 other server"))
        XCTAssertTrue(sharedTwoSingle.contains("lose access to this file"))

        let sharedThreeSingle = WorkspaceAssetsSelectionState.singleDeleteConfirmationMessage(
            assetName: "ref_13.png",
            serverName: "Lab",
            sharedWorkspaceCount: 3
        )
        XCTAssertTrue(sharedThreeSingle.contains("2 other servers"))

        var sel = WorkspaceAssetsSelectionState()
        sel.selectedIDs = ["a", "b"]
        let soloBatch = sel.deleteConfirmationMessage(serverName: "Lab", sharedWorkspaceCount: 1)
        XCTAssertTrue(soloBatch.contains("2 files"))
        XCTAssertFalse(soloBatch.contains("shared with"))

        let sharedBatch = sel.deleteConfirmationMessage(serverName: "Lab", sharedWorkspaceCount: 2)
        XCTAssertTrue(sharedBatch.contains("2 files"))
        XCTAssertTrue(sharedBatch.contains("1 other server"))
        XCTAssertTrue(sharedBatch.contains("lose access to these files"))
    }
}
