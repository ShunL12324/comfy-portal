import SwiftUI

// MARK: - What Run shares with the shell

enum PortalWorkflowTransitionSpec {
    /// Vertical focal point of a workflow cover, in every size it is cropped to.
    static let homeCardFocalY: CGFloat = 0.47
}

/// A picture as covers and Run show it: a file, or the print drawn for a workflow without one.
struct PortalPicture: Equatable {
    let url: URL?
    let seed: String
    let kind: PortalCoverKind

    init(url: URL?, of workflow: WorkflowDocument) {
        self.url = url
        seed = workflow.id
        kind = .infer(workflow)
    }

    init(url: URL?, seed: String, kind: PortalCoverKind) {
        self.url = url
        self.seed = seed
        self.kind = kind
    }

    /// The file its colours are read from.
    func source(dark: Bool) -> URL? { url ?? PortalDefaultCovers.url(seed: seed, kind: kind, dark: dark) }

    @MainActor
    func image(dark: Bool) -> UIImage {
        PortalLocalImage.resolveUIImage(fileURL: url, coverSeed: seed, coverKind: kind, colorScheme: dark ? .dark : .light)
    }

    /// Width over height, from the header of the file where there is one.
    @MainActor
    var aspect: CGFloat {
        let still = PortalVideoCover.isVideo(url) ? url.flatMap { PortalVideoPoster.cachedPoster(for: $0) } : url
        if let still, let known = PortalMediaAspect.of(imageAt: still) { return known }
        if let print = PortalDefaultCovers.url(seed: seed, kind: kind, dark: true),
           let known = PortalMediaAspect.of(imageAt: print) { return known }
        let size = image(dark: true).size
        return size.width > 0 && size.height > 0 ? size.width / size.height : 0.8
    }
}

@MainActor
@Observable
final class PortalRunTransitionState {
    @ObservationIgnored let anchors = PortalTransitionAnchorRegistry()
    let flight = PortalFlight()
    /// What the large stage on Run shows. The light and the way back start from it.
    var stage: PortalPicture?
    /// Where the picture is in its frame there.
    @ObservationIgnored var stagePrint: RunStageLayout.Print?
    /// Set by the shell: closes Run and sends its picture back to the cover.
    @ObservationIgnored var onClose: (() -> Void)?

    func close() { onClose?() }
}

/// Outputs from the same job belong together only on the same server and workflow.
/// Legacy outputs without a job ID are individual runs, even if a work ID matches a job ID.
struct RunOutputGroupID: Hashable {
    private let workspace: String
    private let workflow: String
    private let connection: String?
    private let revision: Int?
    private let job: String?
    private let standalone: String?

    init(_ work: GalleryWork) {
        workspace = work.provenance.workspaceId
        workflow = work.provenance.workflowId
        connection = work.provenance.connectionId
        revision = work.provenance.connectionRevision
        job = work.jobId
        standalone = work.jobId == nil ? work.id : nil
    }

    func matches(_ candidate: GenerationJob) -> Bool {
        candidate.id == job && candidate.workspaceId == workspace && candidate.workflowId == workflow
            && (connection == nil || candidate.connectionId == connection)
            && (revision == nil || candidate.connectionRevision == revision)
    }
}

extension GalleryWork {
    var runGroupID: RunOutputGroupID { RunOutputGroupID(self) }

    func runSiblings(in works: [GalleryWork]) -> [GalleryWork] {
        guard jobId != nil else { return [self] }
        let group = runGroupID
        return works.filter { $0.runGroupID == group }.reversed()
    }
}
