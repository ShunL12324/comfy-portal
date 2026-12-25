import XCTest
@testable import ComfyPortal

// MARK: - Mock URLProtocol for Model Sync & Input Media HTTP Tests

private final class MediaQuickActionMockURLProtocol: URLProtocol {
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

// MARK: - Mock Audio Player for AudioPreviewService Tests (Ports audio-preview.test.ts)

private final class MockAudioPlayer: AudioPreviewPlayerProtocol {
    let url: URL
    let headers: [String: String]
    var isMuted: Bool = false
    private(set) var isPlaying: Bool = false
    private(set) var isReleased: Bool = false
    private(set) var seekToStartCount: Int = 0
    private(set) var hasHandlers: Bool = false

    private var onDuration: ((Double?) -> Void)?
    private var onTime: ((Double) -> Void)?
    private var onPlaying: ((Bool) -> Void)?
    private var onEnd: (() -> Void)?
    private var onError: (() -> Void)?

    init(url: URL, headers: [String: String]) {
        self.url = url
        self.headers = headers
    }

    func setEventHandlers(
        onDuration: @escaping (Double?) -> Void,
        onTime: @escaping (Double) -> Void,
        onPlaying: @escaping (Bool) -> Void,
        onEnd: @escaping () -> Void,
        onError: @escaping () -> Void
    ) {
        self.onDuration = onDuration
        self.onTime = onTime
        self.onPlaying = onPlaying
        self.onEnd = onEnd
        self.onError = onError
        self.hasHandlers = true
    }

    func play() {
        guard !isReleased else { return }
        isPlaying = true
        onPlaying?(true)
    }

    func pause() {
        guard !isReleased else { return }
        isPlaying = false
        onPlaying?(false)
    }

    func seekToStart() {
        seekToStartCount += 1
    }

    func stopAndRelease() {
        isReleased = true
        isPlaying = false
        onDuration = nil
        onTime = nil
        onPlaying = nil
        onEnd = nil
        onError = nil
    }

    func emitDuration(_ d: Double?) { onDuration?(d) }
    func emitTime(_ t: Double) { onTime?(t) }
    func emitEnd() {
        isPlaying = false
        seekToStartCount += 1
        onTime?(0)
        onPlaying?(false)
        onEnd?()
    }
    func emitError() { onError?() }
}

private final class InMemorySecretStore: SecretStoring {
    private var storage: [String: String] = [:]
    func saveSecret(_ value: String, account: String) throws { storage[account] = value }
    func readSecret(account: String) -> String? { storage[account] }
    func checkReadableSecret(account: String) throws -> String? { storage[account] }
    func deleteSecret(account: String) { storage.removeValue(forKey: account) }
    func hasSecret(account: String) -> Bool { storage[account] != nil }
}

final class ComfyPortalMediaAndQuickActionTests: XCTestCase {
    private var tempDirs: [URL] = []

    override func tearDown() {
        MediaQuickActionMockURLProtocol.handler = nil
        for dir in tempDirs {
            try? FileManager.default.removeItem(at: dir)
        }
        tempDirs.removeAll()
        super.tearDown()
    }

    private func makeTempDir() -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("portal-216-tests-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        tempDirs.append(dir)
        return dir
    }

    private func makeMockClient() -> ComfyAPIClient {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [MediaQuickActionMockURLProtocol.self]
        return ComfyAPIClient(session: URLSession(configuration: cfg))
    }

    @MainActor
    private func makeStore(dir: URL? = nil, client: ComfyAPIClient? = nil) -> AppStore {
        let root = dir ?? makeTempDir()
        return AppStore(
            persistence: PortalPersistence(directory: root),
            secrets: InMemorySecretStore(),
            comfyClient: client ?? makeMockClient(),
            autoRecoverJobs: false
        )
    }

    private func makeImageWorkflow(id: String = "wf-1", workspaceId: String = "w1", title: String = "Portrait") -> WorkflowDocument {
        WorkflowDocument(
            id: id,
            workspaceId: workspaceId,
            title: title,
            source: .imported,
            nodes: [
                "10": WorkflowNode(id: "10", classType: "LoadImage", title: "Load Image", inputs: ["image": .string("old.png")]),
                "11": WorkflowNode(id: "11", classType: "MiniMaxLoadImageOptional", title: "Optional Ref", inputs: ["image": .string("none")]),
                "12": WorkflowNode(id: "12", classType: "LoadImage", title: "Linked Image", inputs: ["image": .link(nodeId: "9", outputIndex: 0)]),
                "20": WorkflowNode(id: "20", classType: "SaveImage", title: "Save Image", inputs: ["images": .link(nodeId: "10", outputIndex: 0)])
            ],
            pinnedNodeIDs: ["10"],
            bypassedNodeIDs: [],
            randomizeSeedNodeIDs: [],
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: nil,
            savedAt: Date()
        )
    }

    // MARK: - 1. Media & Model Pure Helper Tests

    func testMaskLoaderUsesImagePickerWithItsOwnChannelAndProtectsLinks() throws {
        var mask = WorkflowNode(id: "2", classType: "LoadImageMask", title: "Mask",
                                inputs: ["image": .string("mask.png"), "channel": .string("alpha")])
        let desc = try XCTUnwrap(mask.pinnedMedia(schemas: [:])?.descriptor)
        XCTAssertEqual(desc.kind, .image)
        XCTAssertTrue(desc.isMask)
        XCTAssertFalse(desc.supportsQuickAction)
        let face = NodeFace(node: mask, title: "Mask", schemas: [:])
        XCTAssertEqual(face.blocks, [.file("image"), .row("channel")])
        XCTAssertEqual(face.hidden, 0)

        mask.classType = "CustomBlend"
        mask.inputs = ["mask": .string("brush.png")]
        XCTAssertNil(mask.pinnedMedia(schemas: [:]))
        let upload = NodeInputSchema(name: "mask", kind: .imageUpload)
        XCTAssertTrue(mask.pinnedMedia(schemas: ["mask": upload])?.descriptor.isMask == true)
        mask.inputs["mask"] = .link(nodeId: "4", outputIndex: 1)
        XCTAssertNil(mask.pinnedMedia(schemas: ["mask": upload]))
    }

    func testMediaDescriptorsCoverAllCoreVHSAndMiniMaxOptionalLoaders() {
        let loadImg = WorkflowNode(id: "1", classType: "LoadImage", title: "Load Image", inputs: ["image": .string("a.png")])
        let optImg = WorkflowNode(id: "2", classType: "MiniMaxLoadImageOptional", title: "Opt Img", inputs: ["image": .string("none")])
        let loadVid = WorkflowNode(id: "3", classType: "LoadVideo", title: "Load Video", inputs: ["file": .string("clip.mp4")])
        let optVid = WorkflowNode(id: "4", classType: "MiniMaxLoadVideoOptional", title: "Opt Vid", inputs: ["file": .string("none")])
        let vhsVid = WorkflowNode(id: "5", classType: "VHS_LoadVideoTrimSeek", title: "VHS Trim", inputs: ["video": .string("clip.mov")])
        let loadAud = WorkflowNode(id: "6", classType: "LoadAudio", title: "Load Audio", inputs: ["audio": .string("voice.mp3")])

        let dImg = NodeMediaHelpers.mediaDescriptor(for: loadImg, key: "image", schema: nil)
        XCTAssertEqual(dImg?.kind, .image)
        XCTAssertEqual(dImg?.emptyValue, "")
        XCTAssertEqual(dImg?.supportsQuickAction, true)

        let dOptImg = NodeMediaHelpers.mediaDescriptor(for: optImg, key: "image", schema: nil)
        XCTAssertEqual(dOptImg?.kind, .image)
        XCTAssertEqual(dOptImg?.emptyValue, "none")
        XCTAssertEqual(dOptImg?.supportsQuickAction, true)

        let dVid = NodeMediaHelpers.mediaDescriptor(for: loadVid, key: "file", schema: nil)
        XCTAssertEqual(dVid?.kind, .video)
        XCTAssertEqual(dVid?.emptyValue, "")

        let dOptVid = NodeMediaHelpers.mediaDescriptor(for: optVid, key: "file", schema: nil)
        XCTAssertEqual(dOptVid?.kind, .video)
        XCTAssertEqual(dOptVid?.emptyValue, "none")

        let dVhs = NodeMediaHelpers.mediaDescriptor(for: vhsVid, key: "video", schema: nil)
        XCTAssertEqual(dVhs?.kind, .video)
        XCTAssertEqual(dVhs?.emptyValue, "")

        let dAud = NodeMediaHelpers.mediaDescriptor(for: loadAud, key: "audio", schema: nil)
        XCTAssertEqual(dAud?.kind, .audio)
        XCTAssertEqual(dAud?.emptyValue, "")
    }

    @MainActor
    func testConfirmedUploadUpdatesOnlyTheCurrentInputAndServerRevision() {
        let store = makeStore()
        let connection = ServerConnection(
            id: "c", name: "Studio", host: "localhost:8188", useSSL: false, online: true, hasToken: false, revision: 3
        )
        store.connections = [connection]
        let old = NodeInputSchema(name: "image", kind: .combo, options: ["old.png"])
        store.objectInfoByConnection["c"] = ["LoadImage": ["image": old], "Other": ["image": old]]
        for _ in 0..<2 {
            XCTAssertTrue(store.rememberUploadedInput("new.jpg", connection: connection, classType: "LoadImage", key: "image"))
        }
        store.connections[0].revision += 1
        XCTAssertFalse(store.rememberUploadedInput("late.jpg", connection: connection, classType: "LoadImage", key: "image"))
        XCTAssertEqual(store.objectInfoByConnection["c"]?["LoadImage"]?["image"]?.options, ["old.png", "new.jpg"])
        XCTAssertEqual(store.objectInfoByConnection["c"]?["Other"]?["image"]?.options, ["old.png"])
    }

    func testCleaningUpRemovesNothingButOwnCopiesMadeForAnUpload() throws {
        let directory = FileManager.default.temporaryDirectory
        let name = ComfyAPIClient.uploadStagingPrefix + UUID().uuidString
        let owned = directory.appendingPathComponent(name + ".png")
        let borrowed = directory.appendingPathComponent(name + "-other.png")
        let unrelated = directory.appendingPathComponent(UUID().uuidString)
        for url in [owned, borrowed, unrelated] { try Data([1]).write(to: url) }
        defer { for url in [owned, borrowed, unrelated] { try? FileManager.default.removeItem(at: url) } }
        NodeMediaFile(url: owned, name: "a.png", kind: .image, ownsTempFile: true).cleanup()
        NodeMediaFile(url: borrowed, name: "b.png", kind: .image).cleanup()
        NodeMediaFile(url: unrelated, name: "c.png", kind: .image, ownsTempFile: true).cleanup()
        XCTAssertFalse(FileManager.default.fileExists(atPath: owned.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: borrowed.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: unrelated.path))
        let staged = try NodeMediaFile.staged(Data([7]), name: "clip.mp4", ext: "mp4", kind: .video)
        XCTAssertEqual(try Data(contentsOf: staged.url), Data([7]))
        staged.cleanup()
        XCTAssertFalse(FileManager.default.fileExists(atPath: staged.url.path))
    }

    func testPinnedMediaOnlySuppressesTheAlertForAnEditableVisibleInput() {
        var node = WorkflowNode(id: "14", classType: "LoadImage", title: "Reference", inputs: ["image": .string("gone.png")])
        XCTAssertEqual(node.pinnedMedia(schemas: [:])?.key, "image")
        let hidden = NodeInputSchema(name: "image", kind: .combo, options: ["lake.png"], hidden: true)
        XCTAssertNil(node.pinnedMedia(schemas: ["image": hidden]))
        let secret = NodeInputSchema(name: "image", kind: .combo, options: ["lake.png"], isSensitive: true)
        XCTAssertNil(node.pinnedMedia(schemas: ["image": secret]))
        node.inputs["image"] = .string("https://example.com/image?sig=sample")
        XCTAssertNil(node.pinnedMedia(schemas: [:]))
        node.inputs["image"] = .string("gone.png")
        // Nodes with canvas dimensions expose the resolution editor first.
        node.inputs["width"] = .int(768)
        node.inputs["height"] = .int(1024)
        XCTAssertNil(node.pinnedMedia(schemas: [:]))
    }

    func testServerInputCatalogKeepsDistinctFoldersAndHidesPrivatePaths() {
        let paths = [
            "", " ", "none", "dawn.png", "dawn.png", "Alpine/dawn.png", "Film\\Lake\\dawn.png",
            "https://private.example/photo.png?token=hidden", "/private/dawn.png",
            "C:\\Users\\private\\dawn.png", "../private/dawn.png"
        ]
        let choices = NodeMediaHelpers.serverFiles(in: paths, emptyValue: "none")
        XCTAssertEqual(choices.map(\.value), Array(paths[4...]))
        XCTAssertEqual(choices.filter { $0.matches("DAWN") }.count, 3)
        XCTAssertEqual(choices.filter { $0.matches("lake") }.map(\.value), ["Film\\Lake\\dawn.png"])
        XCTAssertEqual(choices[1].folder, "Alpine")
        XCTAssertEqual(choices[2].folder, "Film/Lake")
        XCTAssertFalse(choices.contains { $0.matches("private") || $0.matches("hidden") })
        XCTAssertTrue(choices.suffix(4).allSatisfy { $0.folder == nil && $0.name == "Media reference" })
    }

    func testMediaFieldStateMissingOptionalAndFormatting() {
        XCTAssertEqual(
            NodeMediaHelpers.mediaFieldState(value: "none", emptyValue: "none", serverFiles: ["a.png"], isUploading: false),
            .empty
        )
        XCTAssertEqual(
            NodeMediaHelpers.mediaFieldState(value: "gone.png", emptyValue: "", serverFiles: ["a.png"], isUploading: false),
            .missing(filename: "gone.png")
        )
        XCTAssertEqual(
            NodeMediaHelpers.mediaFieldState(
                value: "new.jpg", serverFiles: ["older.jpg"], isUploading: false, hasUploadedPreview: true
            ),
            .selected(filename: "new.jpg")
        )
        XCTAssertEqual(
            NodeMediaHelpers.mediaFieldState(value: "a.png", emptyValue: "", serverFiles: ["a.png"], isUploading: false),
            .selected(filename: "a.png")
        )
        XCTAssertEqual(
            NodeMediaHelpers.mediaFieldState(value: "gone.png", emptyValue: "", serverFiles: ["a.png"], isUploading: true),
            .uploading(filename: "gone.png")
        )

        XCTAssertEqual(NodeMediaHelpers.videoPreviewKind(for: "anim.gif"), .image)
        XCTAssertEqual(NodeMediaHelpers.videoPreviewKind(for: "clip.webm"), .none)
        XCTAssertEqual(NodeMediaHelpers.videoPreviewKind(for: "clip.mkv"), .none)
        XCTAssertEqual(NodeMediaHelpers.videoPreviewKind(for: "clip.mp4"), .video)

        XCTAssertTrue(NodeMediaHelpers.isAudioPlayableOnIOS("voice.mp3"))
        XCTAssertTrue(NodeMediaHelpers.isAudioPlayableOnIOS("voice.wav"))
        XCTAssertFalse(NodeMediaHelpers.isAudioPlayableOnIOS("voice.ogg"))
        XCTAssertFalse(NodeMediaHelpers.isAudioPlayableOnIOS("voice.opus"))
        XCTAssertFalse(NodeMediaHelpers.isAudioPlayableOnIOS("voice.wma"))

        XCTAssertEqual(NodeMediaHelpers.formatDuration(3), "0:03")
        XCTAssertEqual(NodeMediaHelpers.formatDuration(63.2), "1:03")
        XCTAssertEqual(NodeMediaHelpers.formatDuration(3723), "1:02:03")
        XCTAssertEqual(NodeMediaHelpers.audioTimeLabel(position: nil, duration: 63.2), "1:03")
        XCTAssertEqual(NodeMediaHelpers.audioTimeLabel(position: 12, duration: 63.2), "0:12 / 1:03")
        XCTAssertEqual(NodeMediaHelpers.audioTimeLabel(position: 12, duration: nil), "0:12")
        XCTAssertEqual(NodeMediaHelpers.audioProgress(position: 30, duration: 60), 0.5, accuracy: 0.001)

        XCTAssertEqual(NodeMediaHelpers.displayedMediaName("clips/sample.mp4"), "sample.mp4")
        XCTAssertEqual(NodeMediaHelpers.displayedMediaName("https://evil.example/a.png?token=abc"), "Media reference")
        XCTAssertEqual(NodeMediaHelpers.displayedMediaName("file:///private/var/a.png"), "Media reference")
    }

    func testVideoInfoParsingAndFrameEstimation() throws {
        let json = """
        {"source":{"duration":3.0,"fps":24,"size":[320,240]}}
        """
        let src = try XCTUnwrap(NodeMediaHelpers.parseVideoInfo(data: Data(json.utf8)))
        XCTAssertEqual(src.duration, 3.0)
        XCTAssertEqual(src.fps, 24)
        XCTAssertEqual(src.width, 320)
        XCTAssertEqual(src.height, 240)

        let params = NodeMediaHelpers.readLoadParams(from: [
            "skip_first_frames": .int(24),
            "select_every_nth": .int(2),
            "frame_load_cap": .int(20)
        ])
        XCTAssertEqual(NodeMediaHelpers.describeVideo(source: src, params: params), "320×240 · 24 fps · ≈20 frames")

        // Linked trim parameter disables estimation
        XCTAssertNil(NodeMediaHelpers.readLoadParams(from: ["duration": .link(nodeId: "5", outputIndex: 0)]))
    }

    func testModelPickerUsesAcceptedValuesAndKeepsTheServersEmptyOption() {
        let optional = NodeModelInputDescriptor(folders: ["loras"], title: "LoRA", searchNoun: "LoRAs", isOptional: true)
        let accepted = "Alpine/Film.safetensors"
        let scans = [
            ServerModelEntry(folder: "loras", name: accepted, pathIndex: 0, hasPreview: false, previewFilename: nil),
            ServerModelEntry(folder: "checkpoints", name: accepted, pathIndex: 1, hasPreview: true, previewFilename: "unrelated"),
            ServerModelEntry(folder: "loras", name: "detail", pathIndex: 2, hasPreview: false, previewFilename: nil)
        ]
        let catalog = NodeModelCatalog(
            descriptor: optional, options: [accepted, accepted, "无", "None", "partial", " "], scanned: scans
        )
        XCTAssertEqual(catalog.values, ["无", accepted, "partial"])
        XCTAssertEqual(catalog.emptyValue, "无")
        XCTAssertEqual(catalog.matches("alpine"), [accepted])
        XCTAssertEqual(catalog.entries[accepted]?.folder, "loras")
        XCTAssertNil(catalog.entries[accepted]?.previewFilename)
        let fallback = NodeModelCatalog(descriptor: optional, options: [], scanned: scans + scans)
        XCTAssertEqual(fallback.values, ["None", accepted, "detail"])
    }

    func testModelHelpersClassifyLoadersAndDetectMissingModels() {
        let ckpt = WorkflowNode(id: "1", classType: "CheckpointLoaderSimple", title: "Load Checkpoint", inputs: ["ckpt_name": .string("sub/sdxl.safetensors")])
        let optUnet = WorkflowNode(id: "2", classType: "OptionalModelSelector", title: "Opt UNET", inputs: ["unet_name": .string("None")])
        let lora = WorkflowNode(id: "3", classType: "LoraLoader", title: "Load LoRA", inputs: ["lora_name": .string("style.safetensors")])

        XCTAssertEqual(NodeModelHelpers.modelDescriptor(for: ckpt, key: "ckpt_name", schema: nil)?.folders, ["checkpoints"])
        XCTAssertEqual(NodeModelHelpers.modelDescriptor(for: optUnet, key: "unet_name", schema: nil)?.isOptional, true)
        XCTAssertEqual(NodeModelHelpers.modelDescriptor(for: lora, key: "lora_name", schema: nil)?.title, "LoRA")

        XCTAssertTrue(NodeModelHelpers.isMissingModel(value: "missing.safetensors", options: ["installed.safetensors"], fromServer: true, isOptional: false))
        XCTAssertFalse(NodeModelHelpers.isMissingModel(value: "missing.safetensors", options: ["installed.safetensors"], fromServer: false, isOptional: false))
        XCTAssertFalse(NodeModelHelpers.isMissingModel(value: "None", options: ["installed.safetensors"], fromServer: true, isOptional: true))
        XCTAssertFalse(NodeModelHelpers.isMissingModel(value: "none", options: ["installed.safetensors"], fromServer: true, isOptional: true))

        let split = NodeModelHelpers.splitModelLabel("flux/schnell/model.safetensors")
        XCTAssertEqual(split.label, "model.safetensors")
        XCTAssertEqual(split.folderDescription, "flux / schnell")
    }

    // MARK: - 2. AudioPreviewService Tests (Exact port of tests/features/comfy-node/services/audio-preview.test.ts)

    @MainActor
    func testAudioDurationProbeDedupCachesAndForgets() async throws {
        var players: [MockAudioPlayer] = []
        let service = AudioPreviewService(probeTimeoutSeconds: 5.0) { url, headers in
            let p = MockAudioPlayer(url: url, headers: headers)
            players.append(p)
            return p
        }
        let url = URL(string: "https://box.local/view?filename=voice.mp3")!
        let key = "voice.mp3"

        let firstTask = Task { await service.probeDuration(url: url, cacheKey: key) }
        let secondTask = Task { await service.probeDuration(url: url, cacheKey: key) }
        for _ in 0..<40 where players.first?.hasHandlers != true {
            try? await Task.sleep(nanoseconds: 5_000_000)
        }

        XCTAssertEqual(players.count, 1)
        let player = try XCTUnwrap(players.first)
        XCTAssertTrue(player.isMuted)

        player.emitDuration(63.2)
        let d1 = await firstTask.value
        let d2 = await secondTask.value
        XCTAssertEqual(d1, 63.2)
        XCTAssertEqual(d2, 63.2)
        XCTAssertTrue(player.isReleased)
        XCTAssertEqual(service.peekDuration(forKey: key), .known(63.2))

        // Cached hit does not allocate a new player
        let d3 = await service.probeDuration(url: url, cacheKey: key)
        XCTAssertEqual(d3, 63.2)
        XCTAssertEqual(players.count, 1)

        service.forgetDuration(forKey: key)
        XCTAssertNil(service.peekDuration(forKey: key))
    }

    @MainActor
    func testAudioProbeErrorCachesUnreadableAndTimeoutDoesNotCache() async throws {
        var players: [MockAudioPlayer] = []
        let service = AudioPreviewService(probeTimeoutSeconds: 0.05) { url, headers in
            let p = MockAudioPlayer(url: url, headers: headers)
            players.append(p)
            return p
        }

        let brokenURL = URL(string: "https://box.local/view?filename=broken.wav")!
        let errTask = Task { await service.probeDuration(url: brokenURL, cacheKey: "broken") }
        for _ in 0..<40 where players.first?.hasHandlers != true {
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
        let p0 = try XCTUnwrap(players.first)
        p0.emitError()
        let brokenRes = await errTask.value
        XCTAssertNil(brokenRes)
        XCTAssertTrue(p0.isReleased)
        XCTAssertEqual(service.peekDuration(forKey: "broken"), .unreadable)

        let slowURL = URL(string: "https://box.local/view?filename=slow.wav")!
        let slowRes = await service.probeDuration(url: slowURL, cacheKey: "slow")
        XCTAssertNil(slowRes)
        XCTAssertEqual(players.count, 2)
        XCTAssertTrue(players[1].isReleased)
        XCTAssertNil(service.peekDuration(forKey: "slow"), "Timed-out probe must not be cached")
    }

    @MainActor
    func testAudioPlaybackSingleActivePlayerTimeEndAndDoubleRelease() {
        var players: [MockAudioPlayer] = []
        let service = AudioPreviewService { url, headers in
            let p = MockAudioPlayer(url: url, headers: headers)
            players.append(p)
            return p
        }
        var lastTime: Double?
        var ended = false
        let events = AudioPlaybackEvents(
            onTime: { lastTime = $0 },
            onPlaying: { _ in },
            onEnd: { ended = true },
            onError: {}
        )

        let first = service.createPlayback(url: URL(fileURLWithPath: "/tmp/a.mp3"), cacheKey: "a", events: events)
        let second = service.createPlayback(url: URL(fileURLWithPath: "/tmp/b.mp3"), cacheKey: "b", events: events)

        first.play()
        XCTAssertTrue(players[0].isPlaying)
        second.play()
        XCTAssertFalse(players[0].isPlaying, "Starting second audio must pause first")
        XCTAssertTrue(players[1].isPlaying)

        players[1].emitTime(1.5)
        XCTAssertEqual(lastTime, 1.5)
        players[1].emitDuration(9.0)
        XCTAssertEqual(service.peekDuration(forKey: "b"), .known(9.0))

        players[1].emitEnd()
        XCTAssertFalse(players[1].isPlaying)
        XCTAssertEqual(lastTime, 0)
        XCTAssertTrue(ended)

        second.stopAndRelease()
        second.stopAndRelease()
        XCTAssertTrue(players[1].isReleased)
        players[1].emitTime(4.0)
        XCTAssertEqual(lastTime, 0, "Events after release must be ignored")
        first.stopAndRelease()
    }

    // MARK: - 3. Quick Action, Single-Use Shared Media & Stale Target Tests (Ports shared-image.test.ts)

    @MainActor
    func testQuickActionPersistsRoutesDirectlyWithoutAutoRunningAndDetectsStaleRevision() throws {
        let dir = makeTempDir()
        let store = makeStore(dir: dir)
        let conn = ServerConnection(id: "c1", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "Studio", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        let wf = makeImageWorkflow()
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = "w1"
        store.workflows = [wf]

        // Only unlinked LoadImage / MiniMaxLoadImageOptional are valid shared image targets
        XCTAssertEqual(NodeMediaHelpers.sharedImageTargetNodeIDs(in: wf), ["10", "11"])

        XCTAssertTrue(store.setQuickAction(workspaceId: "w1", workflowId: "wf-1", nodeId: "10"))
        XCTAssertTrue(store.isQuickActionActive(workspaceId: "w1", workflowId: "wf-1", nodeId: "10"))

        // Reload from disk verifies QuickAction persistence
        let reloaded = makeStore(dir: dir)
        XCTAssertEqual(reloaded.quickAction?.targetNodeId, "10")
        XCTAssertTrue(reloaded.hasValidQuickActionTarget(try XCTUnwrap(reloaded.quickAction)))

        // Sharing an image opens the workflow + target node directly with a single-use delivery, NEVER auto-generating
        let imgData = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        reloaded.routeIncomingSharedPayload(data: imgData, filename: "photo%20A.png", ext: "png")
        XCTAssertNil(reloaded.pendingSharedImport)
        XCTAssertEqual(reloaded.activeRunSession?.sourceWorkflowId, "wf-1")
        XCTAssertEqual(reloaded.activeRunSession?.initialEditingNodeId, "10")
        XCTAssertTrue(reloaded.jobs.isEmpty, "Shared image must NEVER auto-run generation")
        let deliveryId = try XCTUnwrap(reloaded.activeRunSession?.pendingSharedImageDeliveryId)

        // Single-use consumption
        let consumed = reloaded.consumeSharedMediaDelivery(id: deliveryId, workspaceId: "w1", workflowId: "wf-1", targetNodeId: "10")
        XCTAssertEqual(consumed?.filename, "photo A.png")
        XCTAssertTrue(reloaded.wasSharedMediaDeliveryConsumed(deliveryId))
        XCTAssertTrue(reloaded.isSharedMediaDeliveryCurrent(deliveryId))
        // Second consume returns nil
        XCTAssertNil(reloaded.consumeSharedMediaDelivery(id: deliveryId, workspaceId: "w1", workflowId: "wf-1", targetNodeId: "10"))

        // Changing connection revision invalidates both in-flight delivery and saved shortcut!
        reloaded.connections[0].revision = 2
        XCTAssertFalse(reloaded.isSharedMediaDeliveryCurrent(deliveryId))
        XCTAssertFalse(reloaded.hasValidQuickActionTarget(try XCTUnwrap(reloaded.quickAction)))

        // Next share with stale shortcut falls back to manual chooser with sourceStale = true
        reloaded.routeIncomingSharedPayload(data: imgData, filename: "second.png", ext: "png")
        XCTAssertEqual(reloaded.pendingSharedImport?.isImage, true)
        XCTAssertEqual(reloaded.pendingSharedImport?.sourceStale, true)
    }

    @MainActor
    func testSharedMediaInvalidatedOnWrongTargetNodeEditOrNewShare() throws {
        let store = makeStore()
        let conn = ServerConnection(id: "c1", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "Studio", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = "w1"
        store.workflows = [makeImageWorkflow()]
        XCTAssertTrue(store.setQuickAction(workspaceId: "w1", workflowId: "wf-1", nodeId: "10"))
        let qa = try XCTUnwrap(store.quickAction)
        let bytes = Data("img".utf8)

        // Wrong target node invalidates handoff
        let id1 = try XCTUnwrap(store.stageSharedImageFromQuickAction(qa, data: bytes, filename: "a.png", ext: "png"))
        XCTAssertNil(store.consumeSharedMediaDelivery(id: id1, workspaceId: "w1", workflowId: "wf-1", targetNodeId: "11"))
        XCTAssertFalse(store.wasSharedMediaDeliveryConsumed(id1))
        XCTAssertNil(store.consumeSharedMediaDelivery(id: id1, workspaceId: "w1", workflowId: "wf-1", targetNodeId: "10"))

        // Concurrent node edit before consume invalidates handoff
        let id2 = try XCTUnwrap(store.stageSharedImageFromQuickAction(qa, data: bytes, filename: "b.png", ext: "png"))
        store.workflows[0].nodes["10"]?.inputs["image"] = .string("picked.png")
        XCTAssertNil(store.consumeSharedMediaDelivery(id: id2, workspaceId: "w1", workflowId: "wf-1", targetNodeId: "10"))

        // Second share supersedes earlier staged share
        let staleId = try XCTUnwrap(store.stageSharedImageFromQuickAction(qa, data: bytes, filename: "stale.png", ext: "png"))
        let latestId = try XCTUnwrap(store.stageSharedImageFromQuickAction(qa, data: bytes, filename: "latest.png", ext: "png"))
        XCTAssertNil(store.consumeSharedMediaDelivery(id: staleId, workspaceId: "w1", workflowId: "wf-1", targetNodeId: "10"))
        XCTAssertEqual(store.consumeSharedMediaDelivery(id: latestId, workspaceId: "w1", workflowId: "wf-1", targetNodeId: "10")?.filename, "latest.png")
    }

    // MARK: - 4. Shared Picture & Shared Workflow JSON Review Tests

    @MainActor
    func testSharedPictureOpensTheChosenInputWithoutAQuickAction() throws {
        let store = makeStore()
        let conn = ServerConnection(id: "c1", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "Studio", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = "w1"
        store.workflows = [makeImageWorkflow()]

        store.routeIncomingSharedPayload(data: Data([0xFF, 0xD8, 0xFF, 0xD9]), filename: "portrait_01.jpg", ext: "jpg")
        XCTAssertEqual(store.pendingSharedImport?.filename, "portrait_01.jpg")
        XCTAssertTrue(store.isPendingImportSourceValid(try XCTUnwrap(store.pendingSharedImport)))

        // Manual choice opens target node without installing a Quick Action
        XCTAssertTrue(store.openPendingMediaInWorkflow(workspaceId: "w1", workflowId: "wf-1", targetNodeId: "11", targetInputKey: "image"))
        XCTAssertNil(store.pendingSharedImport)
        XCTAssertNil(store.quickAction, "Manual choice must never create a Quick Action")
        let deliveryId = try XCTUnwrap(store.activeRunSession?.pendingSharedImageDeliveryId)
        XCTAssertEqual(store.activeRunSession?.initialEditingNodeId, "11")
        XCTAssertNotNil(store.consumeSharedMediaDelivery(id: deliveryId, workspaceId: "w1", workflowId: "wf-1", targetNodeId: "11"))
        XCTAssertTrue(store.isSharedMediaDeliveryCurrent(deliveryId))
    }

    @MainActor
    func testSharedWorkflowJSONOpensUnifiedReviewAndRejectsInvalidJSON() async throws {
        let store = makeStore()
        let conn = ServerConnection(id: "c1", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "Studio", connectionId: "c1", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        let destination = ServerConnection(
            id: "c2", name: "Film", host: "127.0.0.1:8189", useSSL: false, online: false, hasToken: false, revision: 5
        )
        let film = Workspace(
            id: "w2", name: "Film", connectionId: "c2", section: .workflows,
            recentWorkflowId: nil, activeConversationId: nil, createdAt: Date()
        )
        store.connections = [conn, destination]
        store.workspaces = [ws, film]
        store.activeWorkspaceId = "w1"

        // Invalid JSON stays in pendingSharedImport and reports error
        store.routeIncomingSharedPayload(data: Data("not-json".utf8), filename: "Broken.json", ext: "json")
        if case .success = await store.beginReviewPendingSharedWorkflow(targetWorkspaceId: film.id) {
            XCTFail("Invalid JSON must fail review")
        }
        XCTAssertNotNil(store.pendingSharedImport)
        XCTAssertNil(store.activeWorkflowReview)

        // Valid API JSON transitions into WorkflowReviewRequest(.sharedImport)
        let validJSON = """
        {"10":{"class_type":"LoadImage","inputs":{"image":"a.png"},"_meta":{"title":"Input"}}}
        """
        store.routeIncomingSharedPayload(data: Data(validJSON.utf8), filename: "Coast.json", ext: "json")
        let pendingID = store.pendingSharedImport?.id
        let cancelled = Task { @MainActor in
            await store.beginReviewPendingSharedWorkflow(targetWorkspaceId: film.id)
        }
        cancelled.cancel()
        if case .success = await cancelled.value { XCTFail("A cancelled import must never open a review") }
        XCTAssertEqual(store.pendingSharedImport?.id, pendingID)
        XCTAssertNil(store.activeWorkflowReview)

        if case .failure(let err) = await store.beginReviewPendingSharedWorkflow(targetWorkspaceId: film.id) {
            XCTFail("Expected review to open, got: \(err)")
        }
        XCTAssertNil(store.pendingSharedImport)
        let review = try XCTUnwrap(store.activeWorkflowReview)
        XCTAssertEqual(review.mode, .sharedImport(sourceLabel: "Coast.json"))
        XCTAssertEqual(review.document.title, "Coast")
        XCTAssertTrue(store.workflows.isEmpty, "Must not save workflow before explicit confirmation in Review")

        XCTAssertEqual(review.targetWorkspaceId, film.id)
        XCTAssertEqual(store.activeWorkspaceId, ws.id, "Cancel or review alone must leave the user on the starting server")
        XCTAssertTrue(store.isTargetSnapshotValid(review.targetSnapshot))
        let added = try store.commitReviewedWorkflow(
            document: review.document, name: review.document.title, targetWorkspaceId: review.targetWorkspaceId,
            targetSnapshot: review.targetSnapshot, coverImageFilename: nil, coverWorkId: nil, clearCover: false,
            openInRunEdit: true, isCrossWorkspace: false
        ).get()
        XCTAssertEqual(added.workspaceId, film.id)
        XCTAssertEqual(added.source, .imported)
        XCTAssertEqual(store.activeWorkspaceId, film.id)
        XCTAssertEqual(store.activeRunSession?.document.id, added.id)
        XCTAssertTrue(store.jobs.isEmpty)

        // Unsupported local file produces unsupported state instead of throwing or importing
        store.routeIncomingSharedPayload(data: Data("zip".utf8), filename: "archive.zip", ext: "zip")
        XCTAssertEqual(store.pendingSharedImport?.isUnsupported, true)
    }

    // MARK: - 5. Per-Folder Model Sync & Preview Image Caching Tests

    @MainActor
    func testDeferredModelScanDeduplicatesSearchPathsAndOnlyLoadsRequestedPreviews() async throws {
        let store = makeStore(client: makeMockClient())
        let connection = ServerConnection(
            id: "model-picker", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1
        )
        store.connections = [connection]
        var previews: [String] = []
        MediaQuickActionMockURLProtocol.handler = { request in
            let url = try XCTUnwrap(request.url)
            let ok = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
            switch url.path {
            case "/system_stats": return (ok, Data(#"{"system":{"os":"posix"}}"#.utf8))
            case "/experiment/models": return (ok, Data(#"["loras","loras"]"#.utf8))
            case "/experiment/models/loras":
                return (ok, Data(#"[{"name":"First layer","pathIndex":1},{"name":"First layer","pathIndex":2},"other"]"#.utf8))
            default:
                previews.append(url.path)
                return (ok, Data([1, 2, 3]))
            }
        }
        let scanned = await store.syncModels(for: connection.id, folders: ["loras"], deferPreviews: true)
        XCTAssertTrue(scanned)
        let entries = try XCTUnwrap(store.serverModelsByConnection[connection.id])
        XCTAssertEqual(entries.map(\.name), ["First layer", "other"])
        XCTAssertEqual(entries[0].pathIndex, 1)
        XCTAssertTrue(previews.isEmpty)
        await store.loadModelPreview(for: entries[0], connection: connection)
        let updated = try XCTUnwrap(store.serverModelsByConnection[connection.id]?.first)
        XCTAssertTrue(updated.hasPreview)
        let local = try XCTUnwrap(store.modelPreviewURL(for: updated, connectionId: connection.id))
        defer { try? FileManager.default.removeItem(at: local) }
        await store.loadModelPreview(for: updated, connection: connection)
        XCTAssertEqual(previews, ["/experiment/models/preview/loras/1/First layer"])
        store.connections[0].revision += 1
        await store.loadModelPreview(for: entries[1], connection: connection)
        XCTAssertEqual(previews.count, 1)
    }

    @MainActor
    func testSyncModelsFetchesPerFolderCataloguePreviewsAndPreservesCacheOnFailure() async throws {
        let client = makeMockClient()
        let store = makeStore(client: client)
        let conn = ServerConnection(id: "c-models", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)
        let ws = Workspace(id: "w1", name: "Studio", connectionId: "c-models", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        store.connections = [conn]
        store.workspaces = [ws]

        var failCheckpoints = false
        let samplePreviewBytes = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x01, 0x02])

        MediaQuickActionMockURLProtocol.handler = { req in
            let path = req.url?.path ?? ""
            let ok: (Data) -> (HTTPURLResponse, Data) = { data in
                (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, data)
            }
            if path == "/system_stats" {
                return ok(Data(#"{"system":{"os":"posix","comfyui_version":"0.3.60"}}"#.utf8))
            }
            if path == "/experiment/models" {
                return ok(Data(#"[{"name":"checkpoints"},{"name":"loras"}]"#.utf8))
            }
            if path == "/experiment/models/checkpoints" {
                if failCheckpoints {
                    return (HTTPURLResponse(url: req.url!, statusCode: 500, httpVersion: nil, headerFields: nil)!, Data())
                }
                return ok(Data(#"[{"name":"sdxl.safetensors","pathIndex":0},{"name":"nested/skip.safetensors","pathIndex":0}]"#.utf8))
            }
            if path == "/experiment/models/loras" {
                return ok(Data(#"[{"name":"sub/detail.safetensors","pathIndex":0}]"#.utf8))
            }
            if path.hasPrefix("/experiment/models/preview/checkpoints/0/") {
                return ok(samplePreviewBytes)
            }
            if path == "/object_info" {
                return ok(Data(#"{"CheckpointLoaderSimple":{"input":{"required":{"ckpt_name":[["sdxl.safetensors"]]}}}}"#.utf8))
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let ok1 = await store.syncModels(for: "c-models", folders: ["checkpoints", "loras"], refreshPreviews: true)
        XCTAssertTrue(ok1)

        let models = store.serverModelsByConnection["c-models"] ?? []
        XCTAssertEqual(models.filter { $0.folder == "checkpoints" }.map(\.name), ["sdxl.safetensors"], "Subdirectory checkpoints must be filtered like legacy 1089")
        XCTAssertEqual(models.filter { $0.folder == "loras" }.map(\.name), ["sub/detail.safetensors"])
        let ckptEntry = try XCTUnwrap(models.first(where: { $0.name == "sdxl.safetensors" }))
        XCTAssertTrue(ckptEntry.hasPreview)
        XCTAssertNotNil(store.modelPreviewURL(for: ckptEntry, connectionId: "c-models"))
        XCTAssertEqual(store.objectInfoByConnection["c-models"]?["CheckpointLoaderSimple"]?["ckpt_name"]?.options, ["sdxl.safetensors"])

        // When checkpoints folder fails later, previously cached checkpoints remain intact
        failCheckpoints = true
        let ok2 = await store.syncModels(for: "c-models", folders: ["checkpoints"], refreshPreviews: false)
        XCTAssertTrue(ok2)
        XCTAssertEqual(store.serverModelsByConnection["c-models"]?.filter { $0.folder == "checkpoints" }.map(\.name), ["sdxl.safetensors"])
    }

    // MARK: - 5. Large Media Streaming Upload/Download, Temp Cleanup & Foreground Redownload

    func testStreamingMultipartFileFormatAndMediaSessionTimeoutSeparation() throws {
        // Default client must isolate long-timeout media session (900s) from short API session (120s)
        let defaultClient = ComfyAPIClient()
        XCTAssertEqual(defaultClient.apiResourceTimeoutInterval, 120, accuracy: 0.01)
        XCTAssertEqual(defaultClient.mediaResourceTimeoutInterval, 900, accuracy: 0.01)

        let dir = makeTempDir()
        // Build a 600 KB binary payload (> 2x 256 KB streaming chunk size) to verify multi-chunk fidelity
        var payload = Data(count: 600 * 1024)
        payload.withUnsafeMutableBytes { raw in
            guard let ptr = raw.bindMemory(to: UInt8.self).baseAddress else { return }
            for i in 0..<(600 * 1024) {
                ptr[i] = UInt8((i * 31 + 7) & 0xFF)
            }
        }
        let sourceURL = dir.appendingPathComponent("clip_4k.mp4")
        try payload.write(to: sourceURL)

        let boundary = "TestBoundary-247"
        let multipart = try ComfyAPIClient.buildMultipartFile(
            sourceFileURL: sourceURL,
            filename: "clip_4k.mp4",
            mimeType: "video/mp4",
            boundary: boundary,
            directory: dir
        )
        defer { try? FileManager.default.removeItem(at: multipart.fileURL) }

        XCTAssertTrue(multipart.fileURL.lastPathComponent.hasPrefix(ComfyAPIClient.multipartTempPrefix))
        let body = try Data(contentsOf: multipart.fileURL)
        XCTAssertEqual(Int64(body.count), multipart.contentLength)

        let preambleLines = [
            "--\(boundary)\r\n",
            "Content-Disposition: form-data; name=\"type\"\r\n\r\ninput\r\n",
            "--\(boundary)\r\n",
            "Content-Disposition: form-data; name=\"overwrite\"\r\n\r\nfalse\r\n",
            "--\(boundary)\r\n",
            "Content-Disposition: form-data; name=\"image\"; filename=\"clip_4k.mp4\"\r\n",
            "Content-Type: video/mp4\r\n\r\n"
        ]
        let expectedPreamble = Data(preambleLines.joined().utf8)
        let expectedTrailer = Data("\r\n--\(boundary)--\r\n".utf8)
        XCTAssertEqual(body.prefix(expectedPreamble.count), expectedPreamble)
        XCTAssertEqual(body.suffix(expectedTrailer.count), expectedTrailer)

        let extractedPayload = body.subdata(in: expectedPreamble.count..<(body.count - expectedTrailer.count))
        XCTAssertEqual(extractedPayload, payload, "Multi-chunk streamed multipart payload must match source byte-for-byte")
    }

    func testUploadMediaFileStreamsAndCleansUpTempFilesOnSuccessAndFailure() async throws {
        let dir = makeTempDir()
        let videoBytes = Data(repeating: 0x5A, count: 300 * 1024)
        let sourceURL = dir.appendingPathComponent("sample_clip.mp4")
        try videoBytes.write(to: sourceURL)

        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [MediaQuickActionMockURLProtocol.self]
        let session = URLSession(configuration: cfg)
        let client = ComfyAPIClient(session: session)
        let conn = ServerConnection(id: "c-stream", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)

        var shouldFail = false
        var observedStreamBytes = 0
        var observedContentType = ""
        MediaQuickActionMockURLProtocol.handler = { req in
            observedContentType = req.value(forHTTPHeaderField: "Content-Type") ?? ""
            var data = req.httpBody ?? Data()
            if data.isEmpty, let stream = req.httpBodyStream {
                stream.open()
                defer { stream.close() }
                var buf = [UInt8](repeating: 0, count: 16 * 1024)
                while stream.hasBytesAvailable {
                    let n = stream.read(&buf, maxLength: buf.count)
                    if n <= 0 { break }
                    data.append(buf, count: n)
                }
            }
            observedStreamBytes = data.count
            if shouldFail {
                return (HTTPURLResponse(url: req.url!, statusCode: 500, httpVersion: nil, headerFields: nil)!, Data())
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"name":"sample_clip.mp4"}"#.utf8))
        }

        let beforeMultipart = (try? FileManager.default.contentsOfDirectory(at: FileManager.default.temporaryDirectory, includingPropertiesForKeys: nil))?
            .filter { $0.lastPathComponent.hasPrefix(ComfyAPIClient.multipartTempPrefix) } ?? []

        // 1. Success path streams full body and removes temp multipart file
        let uploaded = try await client.uploadMediaFile(
            connection: conn,
            token: nil,
            fileURL: sourceURL,
            filename: "sample_clip.mp4",
            mimeType: "video/mp4"
        )
        XCTAssertEqual(uploaded, "sample_clip.mp4")
        XCTAssertTrue(observedContentType.hasPrefix("multipart/form-data; boundary="))
        XCTAssertGreaterThan(observedStreamBytes, videoBytes.count)

        let afterSuccessMultipart = (try? FileManager.default.contentsOfDirectory(at: FileManager.default.temporaryDirectory, includingPropertiesForKeys: nil))?
            .filter { $0.lastPathComponent.hasPrefix(ComfyAPIClient.multipartTempPrefix) } ?? []
        XCTAssertEqual(afterSuccessMultipart.count, beforeMultipart.count, "Multipart temp file must be deleted after upload success")

        // 2. Failure path also cleans up temp multipart file
        shouldFail = true
        do {
            _ = try await client.uploadMediaFile(
                connection: conn,
                token: nil,
                fileURL: sourceURL,
                filename: "sample_clip.mp4",
                mimeType: "video/mp4"
            )
            XCTFail("Expected HTTP 500 upload error")
        } catch {
            // expected
        }
        let afterFailMultipart = (try? FileManager.default.contentsOfDirectory(at: FileManager.default.temporaryDirectory, includingPropertiesForKeys: nil))?
            .filter { $0.lastPathComponent.hasPrefix(ComfyAPIClient.multipartTempPrefix) } ?? []
        XCTAssertEqual(afterFailMultipart.count, beforeMultipart.count, "Multipart temp file must be deleted after upload failure")

        // 3. Cold-start stale temp sweeper deletes portal-upload/multipart/download files and preserves unrelated files
        let staleUpload = dir.appendingPathComponent("\(ComfyAPIClient.uploadStagingPrefix)old.mp4")
        let staleMultipart = dir.appendingPathComponent("\(ComfyAPIClient.multipartTempPrefix)old.tmp")
        let staleDownload = dir.appendingPathComponent("\(ComfyAPIClient.downloadTempPrefix)old")
        let unrelated = dir.appendingPathComponent("keep-me.txt")
        try Data([1]).write(to: staleUpload)
        try Data([2]).write(to: staleMultipart)
        try Data([3]).write(to: staleDownload)
        try Data([4]).write(to: unrelated)

        let removed = ComfyAPIClient.cleanupStaleTemporaryFiles(in: dir)
        XCTAssertEqual(removed, 3)
        XCTAssertFalse(FileManager.default.fileExists(atPath: staleUpload.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: staleMultipart.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: staleDownload.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: unrelated.path))
    }

    func testDownloadOutputStreamsToFileWithProgress() async throws {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [MediaQuickActionMockURLProtocol.self]
        let session = URLSession(configuration: cfg)
        let client = ComfyAPIClient(session: session)
        let conn = ServerConnection(id: "c-dl", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 1)

        let expectedVideo = Data((0..<(256 * 1024)).map { UInt8($0 & 0xFF) })
        MediaQuickActionMockURLProtocol.handler = { req in
            XCTAssertEqual(req.url?.path, "/view")
            let resp = HTTPURLResponse(
                url: req.url!,
                statusCode: 200,
                httpVersion: nil,
                headerFields: ["Content-Length": "\(expectedVideo.count)"]
            )!
            return (resp, expectedVideo)
        }

        final class ProgressBox: @unchecked Sendable {
            private let lock = NSLock()
            private var values: [Double] = []
            func append(_ v: Double) { lock.withLock { values.append(v) } }
            func maxValue() -> Double { lock.withLock { values.max() ?? 0 } }
        }
        let progressBox = ProgressBox()
        let outputFile = ComfyOutputFile(filename: "big_render.mp4", subfolder: "", type: "output", kind: .video, nodeId: "9")
        let downloadedURL = try await client.downloadOutput(connection: conn, token: nil, file: outputFile) { p in
            progressBox.append(p)
        }
        defer { try? FileManager.default.removeItem(at: downloadedURL) }

        XCTAssertTrue(downloadedURL.lastPathComponent.hasPrefix(ComfyAPIClient.downloadTempPrefix))
        let diskBytes = try Data(contentsOf: downloadedURL)
        XCTAssertEqual(diskBytes, expectedVideo)
        XCTAssertEqual(progressBox.maxValue(), 1.0, accuracy: 0.001)
    }

    @MainActor
    func testForegroundRetryRedownloadsMissingJobOutputsAndMissingLocalGalleryFiles() async throws {
        let dir = makeTempDir()
        let store = makeStore(dir: dir)
        let conn = ServerConnection(id: "c-fg", name: "Studio", host: "127.0.0.1:8188", useSSL: false, online: true, hasToken: false, revision: 2)
        let ws = Workspace(id: "w-fg", name: "Studio", connectionId: "c-fg", section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date())
        let wf = makeImageWorkflow()
        store.connections = [conn]
        store.workspaces = [ws]
        store.activeWorkspaceId = "w-fg"
        store.workflows = [wf]

        // 1) Partial job with a missing output ref (e.g. video timed out before backgrounding)
        let missingRef = PersistedOutputRef(
            filename: "clip_missing.mp4",
            subfolder: "",
            type: "output",
            nodeId: "9",
            orderIndex: 1,
            kind: .video
        )
        let partialJob = GenerationJob(
            id: "job-partial",
            promptId: "pid-partial",
            requestedPromptId: "pid-partial",
            workspaceId: "w-fg",
            connectionId: "c-fg",
            connectionRevision: 2,
            workflowId: wf.id,
            workflowTitle: wf.title,
            origin: .workflow,
            phase: .partial,
            progress: 1.0,
            currentNodeId: nil,
            expectedCount: 1,
            savedWorkIds: [],
            missingOutputs: [missingRef],
            errorMessage: nil,
            frozenWorkflow: wf,
            createdAt: Date()
        )
        store.jobs = [partialJob]

        // 2) Completed gallery work whose local file is missing on disk
        let healedWork = GalleryWork(
            id: "work-healed",
            jobId: "job-old-done",
            label: "Healed clip",
            kind: .video,
            localFilename: "healed_local.mp4",
            serverSubfolder: "",
            serverOutputType: "output",
            serverFilename: "healed_clip.mp4",
            width: 1280,
            height: 720,
            createdAt: Date(),
            provenance: WorkProvenance(
                workspaceId: "w-fg",
                workspaceName: "Studio",
                workspaceRemoved: false,
                connectionId: "c-fg",
                connectionRevision: 2,
                workflowId: wf.id,
                workflowTitle: wf.title,
                origin: .workflow
            ),
            frozenWorkflow: wf
        )
        store.galleryWorks = [healedWork]
        let healedLocalURL = store.persistence.mediaURL(for: healedWork.localFilename)
        XCTAssertFalse(FileManager.default.fileExists(atPath: healedLocalURL.path))

        let missingClipBytes = Data("MISSING_CLIP_MP4_PAYLOAD".utf8)
        let healedClipBytes = Data("HEALED_CLIP_MP4_PAYLOAD".utf8)
        MediaQuickActionMockURLProtocol.handler = { req in
            let comps = URLComponents(url: req.url!, resolvingAgainstBaseURL: false)
            let name = comps?.queryItems?.first(where: { $0.name == "filename" })?.value ?? ""
            if req.url?.path == "/view" && name == "clip_missing.mp4" {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Length": "\(missingClipBytes.count)"])!, missingClipBytes)
            }
            if req.url?.path == "/view" && name == "healed_clip.mp4" {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Length": "\(healedClipBytes.count)"])!, healedClipBytes)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        await store.retryMissingOutputsOnForeground()

        // Job A must now be .done with missingOutputs cleared and saved media on disk
        let updatedJob = try XCTUnwrap(store.jobs.first(where: { $0.id == "job-partial" }))
        XCTAssertEqual(updatedJob.phase, .done)
        XCTAssertNil(updatedJob.missingOutputs)
        XCTAssertEqual(updatedJob.savedWorkIds.count, 1)
        let recoveredWork = try XCTUnwrap(store.galleryWorks.first(where: { $0.id == updatedJob.savedWorkIds[0] }))
        XCTAssertEqual(try Data(contentsOf: store.persistence.mediaURL(for: recoveredWork.localFilename)), missingClipBytes)

        // GalleryWork B must have its local file restored without creating a duplicate GalleryWork entry
        XCTAssertEqual(store.galleryWorks.filter { $0.id == "work-healed" }.count, 1)
        XCTAssertEqual(try Data(contentsOf: healedLocalURL), healedClipBytes)
    }
}

// MARK: - Starter templates use the server's models

final class ComfyPortalStarterTemplateTests: XCTestCase {
    override func tearDown() {
        MediaQuickActionMockURLProtocol.handler = nil
        super.tearDown()
    }

    private func document(_ id: String = "tpl-txt2img") throws -> WorkflowDocument {
        let template = try XCTUnwrap(StarterTemplate.all.first { $0.id == id })
        return try ComfyWorkflowParser.parse(data: Data(template.json.utf8), workspaceId: "ws", defaultTitle: template.title)
    }

    private func checkpoints(_ files: [String]) -> [String: [String: NodeInputSchema]] {
        ["CheckpointLoaderSimple": ["ckpt_name": NodeInputSchema(name: "ckpt_name", kind: .combo, options: files)]]
    }

    private func checkpoint(with files: [String]) throws -> NodeValue? {
        StarterTemplate.usingInstalledModels(try document(), schemas: checkpoints(files)).nodes["1"]?.inputs["ckpt_name"]
    }

    func testAnInstalledModelStays() throws {
        XCTAssertEqual(try checkpoint(with: ["a.safetensors", "sd_xl_base_1.0.safetensors"]), .string("sd_xl_base_1.0.safetensors"))
    }

    func testAMissingModelBecomesOneTheServerHas() throws {
        XCTAssertEqual(try checkpoint(with: ["v1-5-pruned-emaonly-fp16.safetensors"]), .string("v1-5-pruned-emaonly-fp16.safetensors"))
        XCTAssertEqual(try checkpoint(with: ["b.safetensors", "a.ckpt"]), .string("b.safetensors"), "the first one listed")
        XCTAssertEqual(
            try checkpoint(with: ["sd_xl_refiner_1.0.safetensors", "v1-5.safetensors", "SDXL\\juggernautXL.safetensors"]),
            .string("SDXL\\juggernautXL.safetensors"), "another SDXL model comes first, with its folder"
        )
        XCTAssertEqual(try checkpoint(with: ["sd_xl_refiner_1.0.safetensors"]), .string("sd_xl_refiner_1.0.safetensors"))
    }

    func testWithoutAnyModelTheTemplateKeepsItsOwn() throws {
        let original = try document()
        XCTAssertEqual(StarterTemplate.usingInstalledModels(original, schemas: checkpoints([])), original)
        XCTAssertEqual(StarterTemplate.usingInstalledModels(original, schemas: checkpoints(["None"])), original)
        XCTAssertEqual(StarterTemplate.usingInstalledModels(original, schemas: [:]), original)
    }

    func testOnlyTheModelChanges() throws {
        let original = try document("tpl-upscale")
        let schemas: [String: [String: NodeInputSchema]] = [
            "UpscaleModelLoader": ["model_name": NodeInputSchema(name: "model_name", kind: .combo, options: ["2x-a.pth", "RealESRGAN_4x.pth"])],
            "LoadImage": ["image": NodeInputSchema(name: "image", kind: .combo, options: ["mine.png"])],
        ]
        var expected = original
        expected.nodes["2"]?.inputs["model_name"] = .string("RealESRGAN_4x.pth")
        XCTAssertEqual(StarterTemplate.usingInstalledModels(original, schemas: schemas), expected)
    }

    // MARK: The size goes with the model

    private func size(of document: WorkflowDocument?) -> [NodeValue?] {
        [document?.nodes["4"]?.inputs["width"], document?.nodes["4"]?.inputs["height"]]
    }

    func testAStableDiffusion15ModelBringsItsSize() throws {
        let original = try document()
        XCTAssertEqual(size(of: original), [.int(1024), .int(1024)])
        func resized(by file: String) -> [NodeValue?] {
            size(of: StarterTemplate.usingInstalledModels(original, schemas: checkpoints([file])))
        }
        for file in ["v1-5-pruned-emaonly-fp16.safetensors", "SD1.5\\dreamshaper_8.safetensors", "models/v1-5-pruned.ckpt", "lcm_sd15.safetensors"] {
            XCTAssertEqual(resized(by: file), [.int(512), .int(512)], file)
        }
        for file in [
            "juggernautXL_v1.5.safetensors", "sd15_xl_merge.safetensors", "sd3.5_large.safetensors", "dreamshaper_8.safetensors",
            "other_v1.5.safetensors", "sd_xl_refiner_1.0.safetensors",
        ] {
            XCTAssertEqual(resized(by: file), [.int(1024), .int(1024)], file)
        }
    }

    func testAnInstalledModelOrAnotherSizeKeepsTheSize() throws {
        var original = try document()
        let both = checkpoints(["sd_xl_base_1.0.safetensors", "v1-5-pruned.safetensors"])
        XCTAssertEqual(StarterTemplate.usingInstalledModels(original, schemas: both), original)
        original.nodes["4"]?.inputs["width"] = .int(832)
        let changed = StarterTemplate.usingInstalledModels(original, schemas: checkpoints(["v1-5-pruned.safetensors"]))
        XCTAssertEqual(size(of: changed), [.int(832), .int(1024)])
        XCTAssertEqual(changed.nodes["1"]?.inputs["ckpt_name"], .string("v1-5-pruned.safetensors"))
    }

    @MainActor
    func testTheSizeComesLaterOnlyWithTheModel() async throws {
        let store = try await makeStore(failures: 2, model: "v1-5-pruned.safetensors")
        let json = Data(StarterTemplate.all[0].json.utf8)
        let untouched = try store.importWorkflow(data: json, title: "Untouched")
        let chosen = try store.importWorkflow(data: json, title: "Chosen")
        let resized = try store.importWorkflow(data: json, title: "Resized")
        let fills = [untouched, chosen, resized].map { store.fillTemplateModelsLater($0.id, pause: .milliseconds(20)) }
        store.updateNodeInput(workflowId: chosen.id, nodeId: "1", inputKey: "ckpt_name", value: .string("picked.safetensors"))
        store.updateNodeInput(workflowId: resized.id, nodeId: "4", inputKey: "height", value: .int(768))
        for fill in fills { await fill.value }
        XCTAssertEqual(size(of: store.workflow(by: untouched.id)), [.int(512), .int(512)])
        XCTAssertEqual(size(of: store.workflow(by: chosen.id)), [.int(1024), .int(1024)], "the user's model keeps its size")
        XCTAssertEqual(size(of: store.workflow(by: resized.id)), [.int(1024), .int(768)], "the user's size stays")
        XCTAssertEqual(store.workflow(by: resized.id)?.nodes["1"]?.inputs["ckpt_name"], .string("v1-5-pruned.safetensors"))
    }

    /// A server whose first `failures` answers about its nodes never come.
    @MainActor
    private func makeStore(failures: Int = 0, model: String = "mine.safetensors") async throws -> AppStore {
        let lock = NSLock()
        var left = failures
        MediaQuickActionMockURLProtocol.handler = { request in
            let url = try XCTUnwrap(request.url)
            let isAsking = url.path == "/object_info"
            let fails = lock.withLock { () -> Bool in
                guard isAsking, left > 0 else { return false }
                left -= 1
                return true
            }
            if fails { throw URLError(.timedOut) }
            let body = isAsking
                ? #"{"CheckpointLoaderSimple":{"input":{"required":{"ckpt_name":[["\#(model)"],{}]}},"output":["MODEL"]}}"# : "{}"
            return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MediaQuickActionMockURLProtocol.self]
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal-432-\(UUID().uuidString)", isDirectory: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: dir) }
        let store = AppStore(
            persistence: PortalPersistence(directory: dir), secrets: InMemorySecretStore(),
            comfyClient: ComfyAPIClient(session: URLSession(configuration: configuration)), autoRecoverJobs: false
        )
        _ = try await store.createWorkspace(name: "Studio", hostInput: "templates.local:8188", token: nil)
        return store
    }

    @MainActor
    func testTheServerIsAskedOnlyWhenItCanAnswer() async throws {
        let store = try await makeStore()
        let index = try XCTUnwrap(store.connections.indices.first)
        store.connections[index].online = true
        let answered = await store.nodeInputs(of: store.connections[index], patience: .seconds(30))
        XCTAssertEqual(answered["CheckpointLoaderSimple"]?["ckpt_name"]?.options, ["mine.safetensors"])

        var offline = store.connections[index]
        offline.online = false
        store.objectInfoByConnection = [:]
        let silent = await store.nodeInputs(of: offline)
        XCTAssertTrue(silent.isEmpty)
        let none = await store.nodeInputs(of: nil)
        XCTAssertTrue(none.isEmpty)
    }

    /// The list of what every node accepts is megabytes. A folder is a few names.
    @MainActor
    func testATemplateAsksOnlyForItsOwnFolder() async throws {
        let store = try await makeStore()
        let index = try XCTUnwrap(store.connections.indices.first), lock = NSLock()
        // Connecting asks for everything by itself. That is over before the template asks.
        await store.loadObjectInfo(for: store.connections[index])
        var asked: [String] = []
        MediaQuickActionMockURLProtocol.handler = { request in
            let url = try XCTUnwrap(request.url)
            lock.withLock { asked.append(url.path) }
            let isFolder = url.path == "/models/checkpoints"
            return (
                HTTPURLResponse(url: url, statusCode: isFolder ? 200 : 404, httpVersion: nil, headerFields: nil)!,
                Data(#"["mine.safetensors"]"#.utf8)
            )
        }
        store.connections[index].online = true
        store.objectInfoByConnection = [:]
        let answer = await store.nodeInputs(of: store.connections[index], for: try document(), patience: .seconds(30))
        XCTAssertEqual(answer["CheckpointLoaderSimple"]?["ckpt_name"]?.options, ["mine.safetensors"])
        XCTAssertEqual(lock.withLock { asked.filter { $0.hasPrefix("/models") || $0 == "/object_info" } }, ["/models/checkpoints"])
        // The upscaler's folder is not there. Then everything is asked for, and that says nothing either.
        let none = await store.nodeInputs(of: store.connections[index], for: try document("tpl-upscale"), patience: .seconds(30))
        XCTAssertTrue(none.isEmpty)
        XCTAssertTrue(lock.withLock { asked.contains("/object_info") })
    }

    @MainActor
    func testABusyServerFillsTheModelInLater() async throws {
        let store = try await makeStore(failures: 3)
        let json = Data(StarterTemplate.all[0].json.utf8)
        let untouched = try store.importWorkflow(data: json, title: "Untouched")
        let chosen = try store.importWorkflow(data: json, title: "Chosen")
        store.openWorkflow(untouched.id)
        let first = store.fillTemplateModelsLater(untouched.id, pause: .milliseconds(20))
        let second = store.fillTemplateModelsLater(chosen.id, pause: .milliseconds(20))
        store.updateNodeInput(workflowId: chosen.id, nodeId: "1", inputKey: "ckpt_name", value: .string("picked.safetensors"))
        await first.value
        await second.value
        XCTAssertEqual(store.workflow(by: untouched.id)?.nodes["1"]?.inputs["ckpt_name"], .string("mine.safetensors"))
        XCTAssertEqual(store.activeRunSession?.document.nodes["1"]?.inputs["ckpt_name"], .string("mine.safetensors"), "the open Run page follows")
        XCTAssertEqual(store.workflow(by: chosen.id)?.nodes["1"]?.inputs["ckpt_name"], .string("picked.safetensors"), "the user's choice stays")
    }
}
