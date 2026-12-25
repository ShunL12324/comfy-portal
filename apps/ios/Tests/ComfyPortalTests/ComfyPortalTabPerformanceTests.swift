import os
import SwiftUI
import UIKit
import XCTest
@testable import ComfyPortal

/// What a change of page costs the main thread. It measures, it does not judge, so it only runs when asked. The
/// value is the number of rounds:
/// `TEST_RUNNER_PORTAL_PERF=5 xcodebuild … -only-testing:ComfyPortalTests/ComfyPortalTabPerformanceTests test`
@MainActor
final class ComfyPortalTabPerformanceTests: XCTestCase {
    /// Marks each change in an Instruments recording.
    private static let signposter = OSSignposter(subsystem: "comfy-portal.perf", category: .pointsOfInterest)
    private var directory: URL!

    override func setUp() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["PORTAL_PERF"] != nil, "Set PORTAL_PERF to measure")
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    }

    override func tearDown() async throws {
        if let directory { try? FileManager.default.removeItem(at: directory) }
    }

    func testTabChange() throws {
        let store = try library()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(
            rootView: RootContainerView()
                .environmentObject(store)
                .environmentObject(store.generationLive)
                .environmentObject(store.connectionLive)
                .environmentObject(store.agentLive)
        )
        window.isHidden = false
        defer { window.isHidden = true }
        spin(2)

        let probe = FrameProbe()
        let route: [WorkspaceSection] = [.assets, .gallery, .workflows, .gallery, .assets, .workflows]
        var report = ["PERF first visit"]
        for section in [WorkspaceSection.assets, .gallery, .workflows] { report.append(measure(section, store, probe).line) }
        let rounds = max(1, Int(ProcessInfo.processInfo.environment["PORTAL_PERF"] ?? "") ?? 1)
        report.append("PERF settled, \(rounds) rounds")
        var runs: [String: [FrameProbe.Result]] = [:]
        for _ in 0..<rounds {
            for section in route {
                let result = measure(section, store, probe)
                runs[result.name, default: []].append(result)
            }
        }
        for (_, results) in runs.sorted(by: { $0.key < $1.key }) { report.append(FrameProbe.median(results).line) }
        report.append("PERF agent")
        for section in [WorkspaceSection.agent, .workflows, .agent, .workflows] {
            report.append(measure(section, store, probe).line)
        }
        print(report.joined(separator: "\n"))
    }

    private func measure(_ section: WorkspaceSection, _ store: AppStore, _ probe: FrameProbe) -> FrameProbe.Result {
        let from = store.activeWorkspace?.section ?? .workflows
        probe.start()
        let mark = Self.signposter.beginInterval("switch", "\(from.rawValue) to \(section.rawValue)")
        store.setWorkspaceSection(section)
        spin(0.7)
        Self.signposter.endInterval("switch", mark)
        let result = probe.stop("\(from.rawValue) → \(section.rawValue)")
        spin(0.35)
        return result
    }

    private func spin(_ seconds: TimeInterval) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

    // MARK: A library of a normal size

    private func library() throws -> AppStore {
        let persistence = PortalPersistence(directory: directory)
        let store = AppStore(persistence: persistence, secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let server = ServerConnection(
            id: "local", name: "Studio", host: "127.0.0.1:9", useSSL: false, online: true, hasToken: false, revision: 1
        )
        store.connections = [server]
        store.workspaces = [Workspace(
            id: "ws", name: "Studio", connectionId: "local", section: .workflows,
            recentWorkflowId: "wf-3", activeConversationId: nil, createdAt: Date()
        )]
        store.workflows = (0..<60).map(workflow)
        let prints = try (0..<12).map(picture)
        store.galleryWorks = try (0..<240).map { index in
            let name = "work-\(index).png"
            let url = persistence.mediaURL(for: name)
            try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try prints[index % prints.count].write(to: url)
            return GalleryWork(
                id: "work-\(index)", jobId: nil, label: "Result \(index)", kind: .image, localFilename: name,
                width: index % 3 == 0 ? 1216 : 832, height: index % 3 == 0 ? 832 : 1216,
                createdAt: Date().addingTimeInterval(-Double(index) * 7200),
                provenance: WorkProvenance(
                    workspaceId: "ws", workspaceName: "Studio", workspaceRemoved: false, workflowId: "wf-\(index % 40)",
                    workflowTitle: "Workflow \(index % 40)", origin: .workflow, seed: index, steps: 20, cfg: 4
                ),
                frozenWorkflow: workflow(index % 40)
            )
        }
        let key = AppStore.serverAssetsKey(for: server)
        store.serverAssetsByServerKey[key] = ServerAssetsSnapshot(
            serverKey: key, capability: .full,
            assets: (0..<120).map { index in
                ServerAssetItem(
                    id: "asset-\(index)", name: "input_\(index).png", loaderPath: "input_\(index).png", kind: .image,
                    mimeType: "image/png", sizeBytes: 900_000, durationSeconds: nil, width: 832, height: 1216,
                    previewPath: "/api/assets/\(index)/content", contentPath: "/api/assets/\(index)/content", tags: ["input"],
                    isImmutable: false, isLegacyFallback: false, createdAt: Date(), updatedAt: Date()
                )
            },
            totalCount: 120, lastSyncedAt: Date()
        )
        store.activeWorkspaceId = "ws"
        return store
    }

    private func workflow(_ index: Int) -> WorkflowDocument {
        let nodes = Dictionary(uniqueKeysWithValues: (0..<30).map { n in
            ("\(n)", WorkflowNode(
                id: "\(n)", classType: n == 0 ? "UNETLoader" : "KSampler", title: "Node \(n)",
                inputs: n == 0
                    ? ["unet_name": .string("flux1-dev-fp8.safetensors")]
                    : ["seed": .int(n), "steps": .int(20), "cfg": .double(4), "model": .link(nodeId: "0", outputIndex: 0)]
            ))
        })
        return WorkflowDocument(
            id: "wf-\(index)", workspaceId: "ws", title: "Workflow \(index)", source: .imported, nodes: nodes,
            pinnedNodeIDs: ["1"], bypassedNodeIDs: [], randomizeSeedNodeIDs: [], isFavorite: index < 4, pinOrder: index,
            isHidden: index > 54, coverWorkId: nil, savedAt: Date().addingTimeInterval(-Double(index) * 3600)
        )
    }

    private func picture(_ index: Int) throws -> Data {
        let size = index % 3 == 0 ? CGSize(width: 1216, height: 832) : CGSize(width: 832, height: 1216)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).pngData { context in
            for step in 0..<400 {
                let s = CGFloat((step * 37 + index * 91) % 400) / 400, t = CGFloat((step * 53 + index * 17) % 400) / 400
                UIColor(hue: (s + CGFloat(index) / 12).truncatingRemainder(dividingBy: 1), saturation: 0.6, brightness: t, alpha: 0.7).setFill()
                context.cgContext.fillEllipse(in: CGRect(x: s * size.width - 90, y: t * size.height - 90, width: 220, height: 180))
            }
        }
    }
}

/// Main thread time per display frame.
@MainActor
private final class FrameProbe: NSObject {
    struct Result {
        let name: String
        /// The longest stretch in which the main thread took no events, waits for locks included, in ms.
        let block: Double
        /// Main thread time up to the first frame, the longest later frame, and everything together, in ms.
        let first: Double
        let worst: Double
        let total: Double
        /// Frames whose main thread work alone does not fit 120 Hz.
        let late: Double
        var line: String {
            "PERF \(name): longest block \(f(block)) ms, first \(f(first)) ms, worst later frame \(f(worst)) ms, total \(f(total)) ms, frames over 8.3 ms: \(f(late))"
        }
        private func f(_ value: Double) -> String { String(format: "%.1f", value) }
    }

    private var link: CADisplayLink?
    private var last = 0.0
    private var frames: [Double] = []
    private var observer: CFRunLoopObserver?
    private var awake = 0.0
    private var block = 0.0

    func start() {
        frames = []
        block = 0
        awake = CACurrentMediaTime()
        let activities = CFRunLoopActivity([.beforeWaiting, .afterWaiting]).rawValue
        // Behind every other observer, so the commit at the end of a turn counts.
        let observer = CFRunLoopObserverCreateWithHandler(nil, activities, true, .max) { [unowned self] _, activity in
            MainActor.assumeIsolated {
                if activity == .afterWaiting {
                    awake = CACurrentMediaTime()
                } else {
                    block = max(block, CACurrentMediaTime() - awake)
                }
            }
        }
        CFRunLoopAddObserver(CFRunLoopGetMain(), observer, .commonModes)
        self.observer = observer
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.add(to: .main, forMode: .common)
        self.link = link
        last = Self.mainThreadTime()
    }

    func stop(_ name: String) -> Result {
        link?.invalidate()
        link = nil
        if let observer { CFRunLoopObserverInvalidate(observer) }
        // The commit of the change belongs to the first two ticks.
        let first = frames.prefix(2).reduce(0, +), rest = frames.dropFirst(2)
        return Result(
            name: name, block: block * 1000, first: first, worst: rest.max() ?? 0, total: frames.reduce(0, +),
            late: Double(frames.filter { $0 > 8.3 }.count)
        )
    }

    static func median(_ results: [Result]) -> Result {
        func middle(_ key: (Result) -> Double) -> Double { results.map(key).sorted()[results.count / 2] }
        return Result(
            name: results[0].name, block: middle(\.block), first: middle(\.first), worst: middle(\.worst),
            total: middle(\.total), late: middle(\.late)
        )
    }

    @objc private func tick() {
        let now = Self.mainThreadTime()
        frames.append((now - last) * 1000)
        last = now
    }

    private static func mainThreadTime() -> Double {
        var info = thread_basic_info()
        var count = mach_msg_type_number_t(MemoryLayout<thread_basic_info>.size / MemoryLayout<integer_t>.size)
        let thread = mach_thread_self()
        defer { mach_port_deallocate(mach_task_self_, thread) }
        let status = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                thread_info(thread, thread_flavor_t(THREAD_BASIC_INFO), $0, &count)
            }
        }
        guard status == KERN_SUCCESS else { return 0 }
        return Double(info.user_time.seconds + info.system_time.seconds)
            + Double(info.user_time.microseconds + info.system_time.microseconds) / 1_000_000
    }
}
