import XCTest
@testable import ComfyPortal

/// Runs real workflows on a real ComfyUI with a Stable Diffusion 1.5 checkpoint. Skipped without a server:
/// `TEST_RUNNER_COMFY_LIVE=192.168.1.20:8188 xcodebuild … -only-testing:ComfyPortalTests/LiveServerTests test`
/// What it made stays in the container at `Documents/live`, ready to be opened by the app.
@MainActor
final class LiveServerTests: XCTestCase {
    private var store: AppStore!
    private var server: ServerConnection!
    private static let base = """
    "4":{"class_type":"CheckpointLoaderSimple","_meta":{"title":"Base model"},"inputs":{"ckpt_name":"v1-5-pruned-emaonly-fp16.safetensors"}},
    "6":{"class_type":"CLIPTextEncode","_meta":{"title":"Prompt"},"inputs":{"text":"a small red cabin by a lake, morning fog","clip":["4",1]}},
    "7":{"class_type":"CLIPTextEncode","_meta":{"title":"Negative prompt"},"inputs":{"text":"blurry, text","clip":["4",1]}},
    "8":{"class_type":"VAEDecode","_meta":{"title":"Decode"},"inputs":{"samples":["3",0],"vae":["4",2]}}
    """

    private static func canvas(_ size: Int, _ batch: Int) -> String {
        #""5":{"class_type":"EmptyLatentImage","_meta":{"title":"Canvas"},"inputs":{"width":\#(size),"height":\#(size),"batch_size":\#(batch)}}"#
    }

    private static func sampler(_ steps: Int, latent: String = "5", denoise: String = "1", model: String = "4") -> String {
        #""3":{"class_type":"KSampler","_meta":{"title":"Sampler"},"inputs":{"seed":42,"steps":\#(steps),"cfg":7,"sampler_name":"euler","scheduler":"normal","denoise":\#(denoise),"model":["\#(model)",0],"positive":["6",0],"negative":["7",0],"latent_image":["\#(latent)",0]}}"#
    }

    private static func save(_ prefix: String, _ from: String = "8") -> String {
        #""9":{"class_type":"SaveImage","_meta":{"title":"Save"},"inputs":{"filename_prefix":"lumen/\#(prefix)","images":["\#(from)",0]}}"#
    }

    override func setUp() async throws {
        guard let host = ProcessInfo.processInfo.environment["COMFY_LIVE"] else { throw XCTSkip("Set COMFY_LIVE to the address of a server.") }
        let place = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("live", isDirectory: true)
        store = AppStore(persistence: PortalPersistence(directory: place), secrets: InMemorySecretStore())
        server = ServerConnection(id: "live", name: "Test server", host: host, useSSL: false, schemeExplicit: true, online: true, hasToken: false, revision: 1)
        store.connections = [server]
        store.workspaces = [Workspace(id: "w", name: "Test server", connectionId: "live", section: .workflows, createdAt: Date())]
        store.activeWorkspaceId = "w"
        await store.loadObjectInfo(for: server, forceRefresh: true)
        XCTAssertGreaterThan(store.objectInfoByConnection["live"]?.count ?? 0, 100, "The server describes its nodes")
    }

    override func tearDown() async throws {
        store?.saveToDisk()
        store?.persistence.flushPendingSaves()
    }

    private func add(_ title: String, _ nodes: String...) throws -> WorkflowDocument {
        if let old = store.workflows.first(where: { $0.title == title }) { return old }
        let document = try ComfyWorkflowParser.parse(data: Data("{\(nodes.joined(separator: ","))}".utf8), workspaceId: "w", defaultTitle: title)
        store.workflows.append(document)
        return document
    }

    private func start(_ workflow: WorkflowDocument) throws -> String {
        try XCTUnwrap(store.submitGeneration(workflowId: workflow.id), store.toast.map { "\($0)" } ?? "").id
    }

    private func job(_ id: String) throws -> GenerationJob { try XCTUnwrap(store.jobs.first { $0.id == id }).resolved(in: store) }

    @discardableResult
    private func wait(_ id: String, _ seconds: Double = 150, until isThere: (GenerationJob) -> Bool = { !$0.phase.isOpen }) async throws -> GenerationJob {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            let now = try job(id)
            if isThere(now) { return now }
            try await Task.sleep(for: .milliseconds(60))
        }
        XCTFail("Still \(try job(id).phase) after \(seconds) s")
        return try job(id)
    }

    private func works(_ id: String) -> [GalleryWork] { store.galleryWorks.filter { $0.jobId == id } }

    // MARK: Runs

    func testPicturesOneBehindTheOtherAndFromEachOther() async throws {
        let text = try add("Cabin", Self.base, Self.canvas(512, 2), Self.sampler(15), Self.save("t2i"))
        let first = try start(text)
        try await wait(first) { $0.phase != .submitting }
        let second = try start(text)
        var steps = Set<Int>(), nodes = Set<String>(), last = 0.0
        try await wait(first) { job in
            if let step = job.stepValue { steps.insert(step) }
            if let node = job.currentNodeId { nodes.insert(node) }
            let share = job.workflowProgress ?? 0
            if job.phase == .generating { XCTAssertGreaterThanOrEqual(share, last); last = share }
            return !job.phase.isOpen
        }
        let end = try job(first)
        XCTAssertEqual(end.phase, .done, end.errorMessage ?? "")
        XCTAssertGreaterThan(steps.count, 3, "The steps are followed: \(steps.sorted())")
        XCTAssertTrue(nodes.contains("3"), "\(nodes)")
        XCTAssertEqual(works(first).map(\.width), [512, 512])
        let next = try await wait(second)
        XCTAssertEqual(next.phase, .done, next.errorMessage ?? "")
        XCTAssertEqual(works(second).count, 2)

        // Picture to picture, a size larger, with a LoRA.
        let file = store.persistence.mediaURL(for: try XCTUnwrap(works(first).first).localFilename)
        var names: [String] = []
        for source in [file, store.persistence.mediaURL(for: works(second)[0].localFilename)] {
            names.append(try await store.comfyClient.uploadMediaFile(connection: server, token: nil, fileURL: source, filename: "lumen-source.png", mimeType: "image/png"))
        }
        XCTAssertNotEqual(names[0], names[1], "Another picture of the same name replaces nothing")
        for name in names { store.rememberUploadedInput(name, connection: server, classType: "LoadImage", key: "image") }
        let redo = try add(
            "Repaint", Self.base, Self.sampler(12, latent: "11", denoise: "0.6", model: "12"), Self.save("i2i", "13"),
            #""10":{"class_type":"LoadImage","_meta":{"title":"Source"},"inputs":{"image":"\#(names[0])"}}"#,
            #""11":{"class_type":"VAEEncode","inputs":{"pixels":["10",0],"vae":["4",2]}}"#,
            #""12":{"class_type":"LoraLoader","_meta":{"title":"Relight"},"inputs":{"lora_name":"WanAnimate_relight_lora_fp16.safetensors","strength_model":0.8,"strength_clip":1,"model":["4",0],"clip":["4",1]}}"#,
            #""13":{"class_type":"ImageScaleBy","_meta":{"title":"Enlarge"},"inputs":{"upscale_method":"lanczos","scale_by":1.5,"image":["8",0]}}"#
        )
        let done = try await wait(start(redo))
        XCTAssertEqual(done.phase, .done, done.errorMessage ?? "")
        XCTAssertEqual(works(done.id).first?.width, 768, "The size of the file, not of the canvas")
    }

    func testVideoSoundAndWords() async throws {
        let clip = try add(
            "Clip", Self.base, Self.canvas(256, 8), Self.sampler(6),
            #""20":{"class_type":"VHS_VideoCombine","_meta":{"title":"Combine"},"inputs":{"images":["8",0],"frame_rate":8,"loop_count":0,"filename_prefix":"lumen/vhs","format":"video/h264-mp4","pix_fmt":"yuv420p","crf":19,"save_metadata":true,"trim_to_audio":false,"pingpong":false,"save_output":true}}"#,
            #""21":{"class_type":"CreateVideo","_meta":{"title":"Create"},"inputs":{"images":["8",0],"fps":8}}"#,
            #""22":{"class_type":"SaveVideo","_meta":{"title":"Save video"},"inputs":{"video":["21",0],"filename_prefix":"lumen/video","format":"mp4","format.codec":"h264"}}"#
        )
        let sound = try add(
            "Silence", #""1":{"class_type":"EmptyAudio","inputs":{"duration":2,"sample_rate":44100,"channels":2}}"#,
            #""2":{"class_type":"SaveAudio","inputs":{"audio":["1",0],"filename_prefix":"lumen/audio"}}"#
        )
        let words = try add(
            "Words", #""1":{"class_type":"PrimitiveString","inputs":{"value":"only words"}}"#,
            #""2":{"class_type":"PreviewAny","inputs":{"source":["1",0]}}"#
        )
        let runs = [try start(clip), try start(sound), try start(words)]
        let video = try await wait(runs[0])
        XCTAssertEqual(video.phase, .done, video.errorMessage ?? "")
        XCTAssertEqual(works(video.id).filter { $0.kind == .video && $0.width == 256 }.count, 2, "\(works(video.id).map { ($0.serverFilename, $0.kind, $0.width) })")
        let audio = try await wait(runs[1])
        XCTAssertEqual(audio.phase, .done, audio.errorMessage ?? "")
        XCTAssertEqual(works(audio.id).map(\.kind), [.audio])
        let text = try await wait(runs[2])
        XCTAssertEqual(text.phase, .failed)
        XCTAssertEqual(text.errorMessage, "The run finished without a picture, video or sound to save.")
    }

    func testRefusalsNameTheirNode() async throws {
        func refused(_ title: String, _ node: String, _ key: String, _ value: NodeValue?) async throws -> JobFailureDiagnostic {
            var broken = try add(title, Self.base, Self.canvas(512, 1), Self.sampler(4), Self.save("no"))
            broken.nodes[node]?.inputs[key] = value
            store.workflows[store.workflows.firstIndex { $0.id == broken.id }!] = broken
            let end = try await wait(start(broken), 20)
            XCTAssertEqual(end.phase, .failed)
            return try XCTUnwrap(end.failureDiagnostic)
        }
        let model = try await refused("No model", "4", "ckpt_name", .string("gone.safetensors"))
        XCTAssertEqual([model.kind.rawValue, model.nodeId, model.fieldName], ["missingModel", "4", "ckpt_name"])
        let sampler = try await refused("No sampler", "3", "sampler_name", .string("odd"))
        XCTAssertEqual([sampler.kind.rawValue, sampler.nodeId, sampler.fieldName], ["generic", "3", "sampler_name"])
        let steps = try await refused("No steps", "3", "steps", .int(0))
        XCTAssertEqual(steps.suggestion, "Value 0 smaller than min of 1.")
        // Accepted, and wrong only once it runs: a picture of 100 pixels against a mask of another kind.
        let late = try await refused("Wrong latent", "3", "latent_image", .link(nodeId: "6", outputIndex: 0))
        XCTAssertEqual(late.nodeId, "3")
    }

    func testStoppingAndTakingOutOfTheQueue() async throws {
        let slow = try add("Slow", Self.base, Self.canvas(512, 1), Self.sampler(150), Self.save("slow"))
        let running = try start(slow)
        try await wait(running) { $0.phase == .generating && ($0.stepValue ?? 0) > 1 }
        let waiting = try start(slow)
        let seen = try await wait(waiting, 20) { $0.queuePosition != nil || !$0.phase.isOpen }
        XCTAssertEqual(seen.queuePosition, 2)
        let isOut = await store.cancelQueuedJob(waiting)
        XCTAssertTrue(isOut)
        XCTAssertEqual(try job(waiting).phase, .cancelled)
        _ = await store.stopRunningJob(running)
        let stopped = try await wait(running, 30)
        XCTAssertEqual(stopped.phase, .cancelled)
    }
}

private extension GenerationJob {
    @MainActor func resolved(in store: AppStore) -> GenerationJob { store.resolvedJob(self) }
}
