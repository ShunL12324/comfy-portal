import SwiftUI

extension GenerationJob.Recovery {
    /// Download and Check never enqueue a run. Preserve that distinction
    /// even on a narrow phone where the full action name would not fit.
    func actionTitle(compact: Bool) -> String {
        switch self {
        case .checkStatus: return compact ? "Check" : "Check Status"
        case .download: return compact ? "Download" : "Retry Download"
        case .rerun: return compact ? "Rerun" : "Rerun Original"
        }
    }
}

/// Run, history and queue use the same operation for a given job.
struct JobRecoveryButton: View {
    @EnvironmentObject private var store: AppStore
    @State private var working = false

    let job: GenerationJob
    var compact = false
    var onResubmit: ((GenerationJob) -> Void)? = nil

    var body: some View {
        if let action = job.recovery {
            let server = store.connections.first { $0.id == job.connectionId && $0.revision == job.connectionRevision }
            if let server, server.online || action == .checkStatus {
                Button {
                    guard !working else { return }
                    PortalHaptics.selection()
                    working = true
                    Task {
                        defer { working = false }
                        switch action {
                        case .checkStatus:
                            await store.recoverJob(job.id)
                            if store.jobs.first(where: { $0.id == job.id })?.isServerUnreachable == true {
                                store.showToast("The server hasn’t confirmed this run yet.")
                            }
                        case .download:
                            await store.retryDownload(jobId: job.id)
                            if let updated = store.jobs.first(where: { $0.id == job.id }),
                               updated.recovery == .download {
                                let count = updated.missingOutputs?.count ?? 0
                                store.showToast(count == 1 ? "One file still couldn’t be downloaded." : "\(count) files still couldn’t be downloaded.")
                            }
                        case .rerun:
                            if let next = store.retryGeneration(jobId: job.id) { onResubmit?(next) }
                        }
                    }
                } label: {
                    PortalButtonFace(title: action.actionTitle(compact: compact), variant: .secondary, size: .small, isLoading: working)
                }
                .buttonStyle(PortalPressStyle(scale: 0.95))
                .accessibilityLabel(action.actionTitle(compact: compact))
                .accessibilityHint(action == .rerun ? "Uses the original settings and seed." : "Does not start a new run.")
            } else {
                Text(server == nil ? "Original server unavailable" : "Reconnect to retry")
                    .portalFont(.footnote)
                    .foregroundStyle(PortalTheme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
