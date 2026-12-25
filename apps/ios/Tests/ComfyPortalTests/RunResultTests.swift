import UIKit
import XCTest
@testable import ComfyPortal

@MainActor
final class RunResultTests: XCTestCase {
    private var directory: URL!
    private var store: AppStore!

    override func setUp() async throws {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent("results-\(UUID().uuidString)", isDirectory: true)
        store = AppStore(persistence: PortalPersistence(directory: directory), secrets: InMemorySecretStore(), autoRecoverJobs: false)
        let json = #"{"5":{"class_type":"EmptyLatentImage","inputs":{"width":512,"height":512,"batch_size":3}}}"#
        let workflow = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "w", defaultTitle: "Batch")
        store.jobs = [GenerationJob(
            id: "job", promptId: "p", requestedPromptId: nil, workspaceId: "w", connectionId: "c", connectionRevision: 1,
            workflowId: workflow.id, workflowTitle: "Batch", origin: .workflow, phase: .saving, progress: 0, totalNodes: 1,
            currentNodeId: nil, expectedCount: 3, savedWorkIds: [], errorMessage: nil, frozenWorkflow: workflow, createdAt: Date()
        )]
    }

    override func tearDown() async throws {
        store = nil
        try? FileManager.default.removeItem(at: directory)
    }

    private func save(_ index: Int, size: PortalMediaSize? = nil) {
        let file = ComfyOutputFile(filename: "p\(index).png", subfolder: "", type: "output", kind: .image, nodeId: nil)
        store.appendGeneratedWork(jobId: "job", file: file, localFilename: "p\(index).png", index: index, size: size)
    }

    func testABatchStandsInOrderHoweverItsFilesArrive() {
        for index in [3, 1, 4, 2] { save(index) }
        let names = ["Batch #1", "Batch #2", "Batch #3", "Batch #4"]
        XCTAssertEqual(store.galleryWorks.map(\.label), names)
        XCTAssertEqual(store.galleryWorks.sorted { $0.createdAt > $1.createdAt }.map(\.label), names, "Gallery sorts by date")
    }

    func testAResultHasTheSizeOfItsFile() async throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let data = UIGraphicsImageRenderer(size: CGSize(width: 48, height: 32), format: format).pngData { $0.fill(CGRect(x: 0, y: 0, width: 48, height: 32)) }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("size-\(UUID().uuidString).png")
        try data.write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let size = await PortalMediaSize.of(.image, at: url)
        XCTAssertEqual(size, PortalMediaSize(width: 48, height: 32))
        save(1, size: size)
        XCTAssertEqual(store.galleryWorks.first?.width, 48)
        XCTAssertEqual(store.galleryWorks.first?.provenance.width, 512, "The canvas is still told in the parameters")
        let missing = await PortalMediaSize.of(.video, at: URL(fileURLWithPath: "/nowhere.mp4"))
        XCTAssertNil(missing)
    }
}
