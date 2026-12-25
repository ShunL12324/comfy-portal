import XCTest
@testable import ComfyPortal

final class ComfyPortalProgressFidelityTests: XCTestCase {

    private func sampleWorkflow() throws -> WorkflowDocument {
        let json = """
        {
          "1": { "class_type": "CheckpointLoaderSimple", "_meta": { "title": "Load Checkpoint" }, "inputs": { "ckpt_name": "sdxl.safetensors" } },
          "2": { "class_type": "CLIPTextEncode", "_meta": { "title": "Positive Prompt" }, "inputs": { "text": "misty harbour", "clip": ["1", 1] } },
          "3": { "class_type": "KSampler", "_meta": { "title": "KSampler" }, "inputs": { "seed": 4242, "steps": 20, "cfg": 7.0, "model": ["1", 0], "positive": ["2", 0] } },
          "4": { "class_type": "VAEDecode", "_meta": { "title": "VAE Decode" }, "inputs": { "samples": ["3", 0], "vae": ["1", 2] } },
          "5": { "class_type": "SaveImage", "_meta": { "title": "Save Image" }, "inputs": { "filename_prefix": "harbour", "images": ["4", 0] } }
        }
        """
        return try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "ws1", defaultTitle: "Harbour")
    }

    private func queuedJob(_ prompt: String) throws -> GenerationJob {
        let wf = try sampleWorkflow()
        return GenerationJob(
            id: "job-\(prompt)", promptId: prompt,
            workspaceId: "ws1", connectionId: "conn1", connectionRevision: 1,
            workflowId: wf.id, workflowTitle: wf.title, origin: .workflow,
            phase: .waiting, progress: 0, totalNodes: wf.nodes.count, expectedCount: 1,
            savedWorkIds: [], frozenWorkflow: wf, createdAt: Date(), enqueueBatchId: "batch"
        )
    }

    func testOnlyExplicitCompletionAndValidStepFramesChangeTheRun() throws {
        var tracker = PortalRunProgressTracker(promptId: "a", nodeCount: 5)
        func accept(_ frame: String) {
            if let event = ComfyAPIClient.parseWSFrame(frame) { tracker.apply(event: event) }
        }
        accept(#"{"type":"executing","data":{"prompt_id":"a","node":3}}"#)
        accept(#"{"type":"progress","data":{"prompt_id":"a","value":6.0,"max":20}}"#)
        accept(#"{"type":"executing","data":{"prompt_id":"a"}}"#)
        accept(#"{"type":"executing","data":{"prompt_id":"a","node":{}}}"#)
        accept(#"{"type":"progress","data":{"prompt_id":"a","max":20}}"#)
        accept(#"{"type":"progress","data":{"prompt_id":"a","value":true,"max":20}}"#)
        accept(#"{"type":"progress","data":{"prompt_id":"a","value":21,"max":20}}"#)
        accept(#"{"type":"progress_state","data":{"prompt_id":"a","nodes":{"1":{"state":"finished"},"2":null}}}"#)
        accept(#"{"type":"execution_cached","data":{"prompt_id":"a","nodes":[true,false,"",1,null]}}"#)
        XCTAssertFalse(tracker.terminalCompleted)
        XCTAssertEqual(tracker.completedNodeCount, 1)
        XCTAssertEqual(tracker.currentNodeId, "3")
        XCTAssertEqual(tracker.stepValue, 6)
        accept(#"{"type":"executing","data":{"prompt_id":"a","node":null}}"#)
        XCTAssertTrue(tracker.terminalCompleted)
    }

    func testWorkflowAndNodeAreIndependentAcrossCacheHitsAndOutOfOrderFinishes() throws {
        var job = try queuedJob("a")
        var tracker = PortalRunProgressTracker(promptId: "a", nodeCount: 5)
        func readout() -> PortalJobReadout {
            tracker.sync(into: &job)
            return PortalJobReadout(job: job)
        }
        tracker.apply(event: .started(promptId: "a"))
        XCTAssertNil(readout().workflowFraction)
        tracker.apply(event: .executionCached(promptId: "a", nodes: ["1", "2", "1"]))
        XCTAssertEqual(readout().workflowFraction, 0.4)
        XCTAssertFalse(tracker.apply(event: .executed(promptId: "a", nodeId: "2", outputs: [])))
        tracker.apply(event: .progress(promptId: "a", value: 12, max: 20, nodeId: "3"))
        let sampling = readout()
        XCTAssertEqual(sampling.workflowFraction, 0.52)
        XCTAssertEqual(sampling.determinateFraction, 0.6)
        XCTAssertEqual(sampling.nodeName, "KSampler")
        XCTAssertEqual(sampling.nodeCountText, "2 / 5 nodes")
        XCTAssertEqual(sampling.stepText, "12 / 20 steps")
        tracker.apply(event: .nodeExecuting(promptId: "a", nodeId: "4"))
        XCTAssertNil(readout().stepText)
        XCTAssertEqual(readout().workflowFraction, 0.52, "Late finish frames must not rewind the ring")
        tracker.apply(event: .executed(promptId: "a", nodeId: "3", outputs: []))
        XCTAssertEqual(readout().workflowFraction, 0.6)
        XCTAssertEqual(readout().nodeName, "VAE Decode")
        XCTAssertFalse(tracker.apply(event: .progress(promptId: "a", value: 20, max: 20, nodeId: "3")))
        tracker.apply(event: .progress(promptId: "a", value: 1, max: 2, nodeId: "4"))
        XCTAssertEqual(readout().workflowFraction, 0.7)
        tracker.apply(event: .executionCached(promptId: "a", nodes: ["4", "4"]))
        XCTAssertNil(readout().stepText)
        XCTAssertNil(readout().nodeName)
        XCTAssertEqual(readout().workflowFraction, 0.8, "A finished node has no additional partial contribution")
        tracker.apply(event: .executionSuccess(promptId: "a"))
        XCTAssertEqual(readout().workflowFraction, 1)
        XCTAssertFalse(tracker.apply(event: .progress(promptId: "a", value: 2, max: 3, nodeId: "5")))
        let file = ComfyOutputFile(filename: "frame.png", subfolder: "", type: "output", kind: .image)
        tracker.apply(event: .executed(promptId: "a", nodeId: "5", outputs: [file]))
        XCTAssertEqual(tracker.observedFiles, [file])
        XCTAssertEqual(readout().workflowFraction, 1)
    }

    func testSnapshotsSupplyRealStepsButKeepTheActiveParallelNode() throws {
        var tracker = PortalRunProgressTracker(promptId: "a", nodeCount: 5)
        var job = try queuedJob("a")
        tracker.apply(event: .nodeExecuting(promptId: "a", nodeId: "3"))
        let state = [
            ComfyNodeProgressState(nodeId: "1", state: "finished", value: 1, max: 1),
            ComfyNodeProgressState(nodeId: "2", state: "running", value: 0, max: 1),
            ComfyNodeProgressState(nodeId: "3", state: "running", value: 5, max: 20)
        ]
        XCTAssertTrue(tracker.apply(event: .progressState(promptId: "a", nodes: state)))
        XCTAssertFalse(tracker.apply(event: .progressState(promptId: "a", nodes: state.reversed())))
        tracker.sync(into: &job)
        XCTAssertEqual(job.currentNodeId, "3")
        XCTAssertEqual(job.workflowProgress, 0.25)
        XCTAssertEqual(job.stepValue, 5)
        tracker.apply(event: .progress(promptId: "a", value: 8, max: 20, nodeId: "3"))
        XCTAssertFalse(tracker.apply(event: .progressState(promptId: "a", nodes: state)))
        XCTAssertEqual(tracker.stepValue, 8)
        tracker.apply(event: .progressState(promptId: "a", nodes: [
            .init(nodeId: "3", state: "finished", value: 20, max: 20), state[1]
        ]))
        XCTAssertEqual(tracker.currentNodeId, "2")
        XCTAssertNil(tracker.determinateStepFraction)
        tracker.apply(event: .progressState(promptId: "a", nodes: [
            .init(nodeId: "2", state: "running", value: .infinity, max: .nan)
        ]))
        XCTAssertNil(tracker.determinateStepFraction)
    }

    func testSlowSamplerStepsAreNotHiddenByPercentageThrottling() throws {
        for snapshotOnly in [false, true] {
            let t0 = Date(timeIntervalSince1970: 1_000)
            var tracker = PortalRunProgressTracker(promptId: "a", nodeCount: 5, now: t0)
            var job = try queuedJob("a")
            func step(_ n: Int, after time: TimeInterval) -> Bool {
                let event: ComfyExecutionEvent = snapshotOnly
                    ? .progressState(promptId: "a", nodes: [
                        .init(nodeId: "3", state: "running", value: Double(n), max: 100)
                    ])
                    : .progress(promptId: "a", value: n, max: 100, nodeId: "3")
                return tracker.apply(event: event, now: t0.addingTimeInterval(time))
            }
            XCTAssertTrue(step(1, after: 0))
            XCTAssertFalse(step(2, after: 0.01)) // Merge a high-frequency burst.
            XCTAssertTrue(step(3, after: 0.5))
            // Preview traffic says the socket is alive, not that the step changed.
            XCTAssertFalse(tracker.apply(event: .preview(ComfyPreviewFrame(Data(count: 300))), now: t0.addingTimeInterval(4.99)))
            XCTAssertTrue(step(4, after: 5))
            XCTAssertFalse(step(4, after: 7)) // A duplicate still costs no redraw.
            tracker.sync(into: &job)
            XCTAssertEqual(job.stepValue, 4)
            XCTAssertEqual(job.workflowProgress ?? 0, 0.04 / 5, accuracy: 0.00001)
            XCTAssertTrue(step(100, after: 7.01))
        }
    }

    func testBatchTracksOnlyItsRunnerAndPreservesWaitingBadgeBetweenNodes() throws {
        var running = try queuedJob("a")
        var waiting = try queuedJob("b")
        var first = PortalRunProgressTracker(promptId: "a", nodeCount: 5)
        var second = PortalRunProgressTracker(promptId: "b", nodeCount: 5)
        let snapshot = ComfyQueueSnapshot(runningPromptIDs: ["a"], pendingPromptIDs: ["b"])
        first.applyQueueSnapshot(snapshot)
        second.applyQueueSnapshot(snapshot)
        for frame in [
            ComfyExecutionEvent.executionCached(promptId: "a", nodes: ["1"]),
            .progress(promptId: "a", value: 10, max: 20, nodeId: "3")
        ] {
            XCTAssertTrue(first.apply(event: frame))
            XCTAssertFalse(second.apply(event: frame))
        }
        XCTAssertFalse(second.apply(event: .progress(promptId: nil, value: 10, max: 20, nodeId: "3")))
        second.sync(into: &waiting)
        XCTAssertNil(waiting.workflowProgress)
        XCTAssertEqual(waiting.queuePosition, 2)
        func ring() -> PortalQueueIndicator {
            first.sync(into: &running)
            return PortalQueueIndicator(.init(workspaceId: "ws1", runningJob: running, waitingJobs: [waiting]))
        }
        let before = ring()
        XCTAssertEqual(before.fraction, 0.3)
        XCTAssertTrue(before.accessibilityValue.contains("30 percent"))
        XCTAssertEqual(before.countText, "1")
        first.apply(event: .executed(promptId: "a", nodeId: "3", outputs: []))
        first.apply(event: .nodeExecuting(promptId: "a", nodeId: "4"))
        XCTAssertEqual(ring().fraction, 0.4)
        XCTAssertTrue(ring().accessibilityValue.contains("40 percent"))
        XCTAssertEqual(ring().countText, "1")
        XCTAssertEqual(ring().phaseKey, before.phaseKey)
        second.apply(event: .started(promptId: "b"))
        second.sync(into: &waiting)
        XCTAssertNil(waiting.workflowProgress)
        XCTAssertNil(waiting.stepMax)
    }

    func testNoTotalNeverRepurposesTheStepReadingAsGraphProgress() throws {
        var tracker = PortalRunProgressTracker(promptId: "a", nodeCount: 0)
        var job = try queuedJob("a")
        tracker.apply(event: .progress(promptId: "a", value: 12, max: 20, nodeId: "3"))
        tracker.sync(into: &job)
        let readout = PortalJobReadout(job: job)
        XCTAssertEqual(readout.determinateFraction, 0.6)
        XCTAssertNil(readout.workflowFraction)
        XCTAssertNil(readout.overallFraction)
        let indicator = PortalQueueIndicator(.init(workspaceId: "ws1", runningJob: job, waitingJobs: []))
        XCTAssertTrue(indicator.hasRunner)
        XCTAssertNil(indicator.fraction)
        XCTAssertNil(PortalWorkflowProgress.fraction(completed: 10, total: 5, step: 0.6))
        XCTAssertNil(PortalWorkflowProgress.fraction(completed: 0, total: 5, step: .nan))
    }

    // MARK: - 1. Full WebSocket Event Sequence -> Exact Expo 1089 State Transitions

    func testEventSequenceQueuedModelLoadSamplingSaveAndPromptFiltering() throws {
        let t0 = Date(timeIntervalSince1970: 1_000)
        var tracker = PortalRunProgressTracker(promptId: "run-1", nodeCount: 5, now: t0)

        // Initial status frame updates queueRemaining without mutating tracker
        let statusEv = try XCTUnwrap(ComfyAPIClient.parseWSFrame(#"{"type":"status","data":{"status":{"exec_info":{"queue_remaining":3}},"sid":"cid-1"}}"#))
        XCTAssertEqual(statusEv, .status(queueRemaining: 3, sid: "cid-1"))
        XCTAssertFalse(tracker.apply(event: statusEv, now: t0))

        // Foreign prompt events MUST be strictly ignored
        let otherStart = try XCTUnwrap(ComfyAPIClient.parseWSFrame(#"{"type":"execution_start","data":{"prompt_id":"other-run"}}"#))
        XCTAssertFalse(tracker.apply(event: otherStart, now: t0))
        XCTAssertEqual(tracker.phase, .waiting)

        // Queue snapshot places run-1 behind 1 running job -> Position 2
        XCTAssertTrue(tracker.applyQueueSnapshot(ComfyQueueSnapshot(runningPromptIDs: ["other-run"], pendingPromptIDs: ["run-1"])))
        XCTAssertEqual(tracker.phase, .waiting)
        XCTAssertEqual(tracker.queuePosition, 2)

        // execution_start transitions to .generating, clears queuePosition, NO fake percentage!
        let startEv = try XCTUnwrap(ComfyAPIClient.parseWSFrame(#"{"type":"execution_start","data":{"prompt_id":"run-1"}}"#))
        XCTAssertTrue(tracker.apply(event: startEv, now: t0.addingTimeInterval(1)))
        XCTAssertEqual(tracker.phase, .generating)
        XCTAssertNil(tracker.queuePosition)
        XCTAssertNil(tracker.determinateStepFraction)

        // execution_cached marks node 1 finished
        let cachedEv = try XCTUnwrap(ComfyAPIClient.parseWSFrame(#"{"type":"execution_cached","data":{"prompt_id":"run-1","nodes":["1"]}}"#))
        XCTAssertTrue(tracker.apply(event: cachedEv, now: t0.addingTimeInterval(2)))
        XCTAssertEqual(tracker.completedNodeCount, 1)

        // executing node 2 (model/CLIP load): indeterminate (stepMax == 0), NO 0% fabrication
        let loadEv = try XCTUnwrap(ComfyAPIClient.parseWSFrame(#"{"type":"executing","data":{"prompt_id":"run-1","node":"2"}}"#))
        XCTAssertTrue(tracker.apply(event: loadEv, now: t0.addingTimeInterval(3)))
        XCTAssertEqual(tracker.currentNodeId, "2")
        XCTAssertNil(tracker.determinateStepFraction)

        // progress_state reports node 2 finished & node 3 (KSampler) running (with ComfyUI's value:0/max:1):
        // MUST advance currentNodeId to "3", mark "2" finished, and NEVER fabricate a fake overall percentage or suppress `progress`!
        let ps1 = try XCTUnwrap(ComfyAPIClient.parseWSFrame(
            #"{"type":"progress_state","data":{"prompt_id":"run-1","nodes":{"1":{"state":"finished"},"2":{"state":"finished"},"3":{"state":"running","value":0,"max":1}}}}"#
        ))
        XCTAssertTrue(tracker.apply(event: ps1, now: t0.addingTimeInterval(4)))
        XCTAssertEqual(tracker.currentNodeId, "3")
        XCTAssertEqual(tracker.completedNodeCount, 2)
        XCTAssertNil(tracker.determinateStepFraction)

        // Sampler `progress` events drive exact step fraction with Expo's 5% threshold + 1st/last step guaranteed
        let p1 = try XCTUnwrap(ComfyAPIClient.parseWSFrame(#"{"type":"progress","data":{"prompt_id":"run-1","node":"3","value":1,"max":50}}"#))
        XCTAssertTrue(tracker.apply(event: p1, now: t0.addingTimeInterval(5))) // value == 1 always publishes
        XCTAssertEqual(tracker.stepValue, 1)
        XCTAssertEqual(tracker.stepMax, 50)

        let p2 = try XCTUnwrap(ComfyAPIClient.parseWSFrame(#"{"type":"progress","data":{"prompt_id":"run-1","node":"3","value":2,"max":50}}"#))
        XCTAssertFalse(tracker.apply(event: p2, now: t0.addingTimeInterval(5.01))) // 4% - 2% = 2% < 5% threshold -> throttled

        let p4 = try XCTUnwrap(ComfyAPIClient.parseWSFrame(#"{"type":"progress","data":{"prompt_id":"run-1","node":"3","value":4,"max":50}}"#))
        XCTAssertTrue(tracker.apply(event: p4, now: t0.addingTimeInterval(5.02))) // 8% - 2% = 6% >= 5% -> publishes!
        XCTAssertEqual(tracker.determinateStepFraction ?? -1, 0.08, accuracy: 0.0001)

        // Repeated progress_state for the SAME running node "3" MUST preserve existing step progress (generation-context.test.ts:410)
        let psRepeat = try XCTUnwrap(ComfyAPIClient.parseWSFrame(
            #"{"type":"progress_state","data":{"prompt_id":"run-1","nodes":{"3":{"state":"running"}}}}"#
        ))
        XCTAssertFalse(tracker.apply(event: psRepeat, now: t0.addingTimeInterval(8)))
        XCTAssertEqual(tracker.stepValue, 4)
        XCTAssertEqual(tracker.stepMax, 50)

        // Binary preview frame refreshes liveness timestamp without altering step progress
        let tBinary = t0.addingTimeInterval(25)
        XCTAssertFalse(tracker.apply(event: .preview(ComfyPreviewFrame(Data(count: 14_320))), now: tBinary))
        XCTAssertEqual(tracker.lastActivityAt, tBinary)
        XCTAssertEqual(tracker.stepValue, 4)

        // Final step 50/50 always publishes even if delta < 5%
        let p49 = try XCTUnwrap(ComfyAPIClient.parseWSFrame(#"{"type":"progress","data":{"prompt_id":"run-1","node":"3","value":49,"max":50}}"#))
        XCTAssertTrue(tracker.apply(event: p49, now: t0.addingTimeInterval(26)))
        let p50 = try XCTUnwrap(ComfyAPIClient.parseWSFrame(#"{"type":"progress","data":{"prompt_id":"run-1","node":"3","value":50,"max":50}}"#))
        XCTAssertTrue(tracker.apply(event: p50, now: t0.addingTimeInterval(27)))
        XCTAssertEqual(tracker.stepValue, 50)

        // Switching to node 4 (VAE Decode) MUST immediately reset stepValue/stepMax so 100% never bleeds onto VAE Decode!
        let vaeEv = try XCTUnwrap(ComfyAPIClient.parseWSFrame(#"{"type":"executing","data":{"prompt_id":"run-1","node":"4"}}"#))
        XCTAssertTrue(tracker.apply(event: vaeEv, now: t0.addingTimeInterval(28)))
        XCTAssertEqual(tracker.currentNodeId, "4")
        XCTAssertNil(tracker.determinateStepFraction)

        // ExecutionBlocked custom-node branch error MUST NOT terminate or fail the run (comfy-client.ts:1167)
        let blockedEv = try XCTUnwrap(ComfyAPIClient.parseWSFrame(
            #"{"type":"execution_error","data":{"prompt_id":"run-1","exception_type":"comfy_execution.graph.ExecutionBlocked","exception_message":"Branch skipped"}}"#
        ))
        XCTAssertFalse(tracker.apply(event: blockedEv, now: t0.addingTimeInterval(29)))
        XCTAssertNil(tracker.errorMessage)

        // executed collects outputs + increments finishedNodes
        let executedEv = try XCTUnwrap(ComfyAPIClient.parseWSFrame(
            #"{"type":"executed","data":{"prompt_id":"run-1","node":"5","output":{"images":[{"filename":"out_1.png","subfolder":"","type":"output"}]}}}"#
        ))
        XCTAssertTrue(tracker.apply(event: executedEv, now: t0.addingTimeInterval(30)))
        XCTAssertEqual(tracker.observedFiles.count, 1)
        XCTAssertEqual(tracker.observedFiles.first?.filename, "out_1.png")

        // executing(node: null) marks authoritative completion
        let doneEv = try XCTUnwrap(ComfyAPIClient.parseWSFrame(#"{"type":"executing","data":{"prompt_id":"run-1","node":null}}"#))
        XCTAssertTrue(tracker.apply(event: doneEv, now: t0.addingTimeInterval(31)))
        XCTAssertTrue(tracker.terminalCompleted)
    }

    // MARK: - 2. Overall Multi-File Download Progress Folding (comfy-client.ts:82-93)

    func testDownloadProgressAggregatorFoldsMonotonicallyAndDeduplicatesIntegers() {
        var agg = PortalDownloadProgressAggregator(count: 2)
        var emitted: [Int] = []

        for f in [0.0, 0.001, 0.002, 0.5, 0.5, 1.0] {
            if let v = agg.update(index: 0, fraction: f) {
                emitted.append(Int((v * 100).rounded()))
            }
        }
        for f in [0.0, 0.001, 0.5, 0.5, 1.0] {
            if let v = agg.update(index: 1, fraction: f) {
                emitted.append(Int((v * 100).rounded()))
            }
        }

        XCTAssertEqual(emitted, emitted.sorted())
        XCTAssertEqual(Set(emitted).count, emitted.count, "Duplicate integer percentages must never be emitted")
        XCTAssertEqual(emitted.last, 100)
        XCTAssertEqual(emitted, [0, 25, 50, 75, 100])
    }

    // MARK: - 3. Unified UI Readout Across Every Stage (generation-status-indicator.test.tsx parity)

    func testJobReadoutMatchesExpoStagesAndNeverFabricatesZeroPercent() throws {
        let wf = try sampleWorkflow()
        var job = GenerationJob(
            id: "job-1",
            promptId: "a1b2c3d4-9999",
            workspaceId: "ws1",
            connectionId: "conn1",
            connectionRevision: 1,
            workflowId: wf.id,
            workflowTitle: wf.title,
            origin: .workflow,
            phase: .waiting,
            progress: 0,
            downloadProgress: nil,
            stepValue: nil,
            stepMax: nil,
            completedNodes: 0,
            totalNodes: 5,
            queuePosition: 2,
            currentNodeId: nil,
            expectedCount: 3,
            savedWorkIds: [],
            errorMessage: nil,
            frozenWorkflow: wf,
            createdAt: Date()
        )

        // Stage 1: Queued with position -> "Queued · Position 2", #a1b2c3, NO %, indeterminate track
        let queued = PortalJobReadout(job: job, outstandingCount: 1)
        XCTAssertEqual(queued.title, "Queued · Position 2")
        XCTAssertEqual(queued.shortJobTag, "#a1b2c3")
        XCTAssertNil(queued.nodeName)
        XCTAssertNil(queued.metric)
        XCTAssertNil(queued.determinateFraction)
        XCTAssertTrue(queued.isIndeterminate)

        // Stage 2: Model loading (executing node "1", no steps reported) -> "Generating", "Load Checkpoint", NO %, indeterminate!
        job.phase = .generating
        job.queuePosition = nil
        job.currentNodeId = "1"
        job.stepValue = nil
        job.stepMax = nil
        let loading = PortalJobReadout(job: job, outstandingCount: 1)
        XCTAssertEqual(loading.title, "Generating")
        XCTAssertEqual(loading.nodeName, "Load Checkpoint")
        XCTAssertNil(loading.metric, "Model loading MUST NOT display a fabricated 0%")
        XCTAssertNil(loading.determinateFraction)
        XCTAssertEqual(loading.compactSummary, "Generating · Load Checkpoint")

        // Stage 3: Sampling (node "3", 16 / 20 steps, 2 / 5 nodes) -> "Generating", "KSampler", "80%", determinate 0.8
        job.currentNodeId = "3"
        job.stepValue = 16
        job.stepMax = 20
        job.completedNodes = 2
        let sampling = PortalJobReadout(job: job, outstandingCount: 1)
        XCTAssertEqual(sampling.title, "Generating")
        XCTAssertEqual(sampling.nodeName, "KSampler")
        XCTAssertEqual(sampling.metric, "80%")
        XCTAssertEqual(sampling.determinateFraction ?? -1, 0.8, accuracy: 0.0001)
        XCTAssertEqual(sampling.phaseKey, "job-1:node:3")
        XCTAssertEqual(sampling.accessibilityValue, "16 / 20 steps, Nodes 2 / 5")
        XCTAssertEqual(sampling.compactSummary, "Generating · KSampler · 80%")

        // Stage 4: Saving / Downloading multi-image outputs (1 of 3 saved, 50% bytes downloaded) -> "Saving", NO node name, "1 of 3", 0.5
        job.phase = .saving
        job.currentNodeId = nil
        job.stepValue = nil
        job.stepMax = nil
        job.downloadProgress = 0.5
        job.savedWorkIds = ["w1"]
        job.expectedCount = 3
        let saving = PortalJobReadout(job: job, outstandingCount: 1)
        XCTAssertEqual(saving.title, "Saving")
        XCTAssertNil(saving.nodeName, "Saving phase must never display stale node name")
        XCTAssertEqual(saving.metric, "1 of 3")
        XCTAssertEqual(saving.determinateFraction ?? -1, 0.5, accuracy: 0.0001)
        XCTAssertEqual(saving.phaseKey, "job-1:saving")
        XCTAssertNotEqual(saving.phaseKey, sampling.phaseKey)
        XCTAssertEqual(saving.accessibilityValue, "50%")
        XCTAssertEqual(saving.compactSummary, "Saving · 1 of 3")

        // Stage 5: Invalid / NaN progress falls back cleanly to WaitingTrack without NaN or %
        job.downloadProgress = .nan
        job.expectedCount = 0
        let invalid = PortalJobReadout(job: job, outstandingCount: 1)
        XCTAssertNil(invalid.determinateFraction)
        XCTAssertNil(invalid.metric)
    }

    // MARK: - 4. Non-JSON / Primus Heartbeat Frames Ignored & Fallback Execution Success Parsed

    func testPrimusFramesIgnoredAndExecutionSuccessParsed() {
        XCTAssertNil(ComfyAPIClient.parseWSFrame("o"))
        XCTAssertNil(ComfyAPIClient.parseWSFrame("[]"))
        XCTAssertNil(ComfyAPIClient.parseWSFrame("primus::ping::1234"))
        XCTAssertEqual(
            ComfyAPIClient.parseWSFrame(#"{"type":"execution_success","data":{"prompt_id":"p-done"}}"#),
            .executionSuccess(promptId: "p-done")
        )
    }
}
