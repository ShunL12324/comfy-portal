import SwiftUI

/// What a workflow card says about its open runs.
struct PortalWorkflowCardLiveBadge: Equatable {
    let text: String
    let isPulsing: Bool
    var progress: Double? = nil

    static func evaluate(
        workflowId: String,
        jobs: [GenerationJob],
        resolved: (GenerationJob) -> GenerationJob,
        queuePositionFallback: (GenerationJob) -> Int?
    ) -> PortalWorkflowCardLiveBadge? {
        let matching = jobs.filter { $0.workflowId == workflowId && $0.phase.isOpen }.map(resolved)
        func position(_ job: GenerationJob) -> Int {
            job.queuePosition ?? queuePositionFallback(job) ?? Int.max
        }
        // A burst is stored newest first. Prefer its running sampler over a pending
        // request or an earlier download, and use the same job for both label and ring.
        let waiting = matching.filter { $0.phase == .waiting }.min { position($0) < position($1) }
        guard let active = matching.first(where: { $0.phase == .generating })
            ?? matching.first(where: { $0.phase == .saving })
            ?? matching.first(where: { $0.phase == .submitting })
            ?? waiting ?? matching.first else { return nil }
        switch active.phase {
        case .submitting:
            return Self(text: "Starting…", isPulsing: true)
        case .waiting:
            let pos = position(active)
            let label = pos > 0 && pos < Int.max ? "Queued · #\(pos)" : "Queued"
            return Self(text: label, isPulsing: false)
        case .generating:
            let readout = PortalJobReadout(job: active)
            let label = readout.workflowFraction.map { "Generating · \(Int(($0 * 100).rounded()))%" } ?? "Generating…"
            return Self(text: label, isPulsing: true, progress: readout.workflowFraction)
        case .saving:
            let readout = PortalJobReadout(job: active)
            let count = min(active.savedWorkIds.count, active.expectedCount)
            let label = active.expectedCount > 0 ? "Saving · \(count)/\(active.expectedCount)" : "Saving…"
            return Self(text: label, isPulsing: true, progress: readout.determinateFraction)
        case .unknown:
            return Self(text: "Checking queue…", isPulsing: false)
        case .done, .partial, .failed, .cancelled:
            return nil
        }
    }
}
