import SwiftUI

// MARK: - What stands between you and the next run
// One notice at a time, above the nodes: what happened, where, and what to do about it.

struct RunNotice<Actions: View>: View {
    let title: String
    var place: String?
    var detail: String?
    var isError = true
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            PortalIcon(.alert, size: .lg)
                .foregroundStyle(isError ? PortalTheme.danger : PortalTheme.ink2)
                .frame(height: 22)
            VStack(alignment: .leading, spacing: 5) {
                Text(title)
                    .portalFont(.headline)
                    .foregroundStyle(PortalTheme.ink)
                if let place {
                    Text(verbatim: place)
                        .portalFont(.footnote, weight: .medium)
                        .foregroundStyle(PortalTheme.ink2)
                }
                if let detail {
                    Text(detail)
                        .portalFont(.subheadline)
                        .foregroundStyle(PortalTheme.ink2)
                        .lineSpacing(3)
                }
                actions()
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(PortalSpacing.plate)
        .portalPlate()
    }
}

/// The original run is immutable. Corrections go to the current workflow, while a
/// retry uses the old settings and never overwrites an edit made after submission.
struct RunFailureNotice: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let job: GenerationJob
    let workflow: WorkflowDocument
    let editNode: ((String) -> Void)?
    let onResubmit: (GenerationJob) -> Void

    static func isNeeded(for job: GenerationJob) -> Bool {
        job.phase == .failed || job.phase == .partial || job.recovery == .download
    }

    private var status: (title: String, detail: String?) {
        if job.recovery == .download || job.phase == .partial {
            let count = job.savedWorkIds.count
            let expected = max(job.expectedCount, count + (job.missingOutputs?.count ?? 0))
            if count > 0 && expected > count { return ("\(count) of \(expected) results saved", nil) }
            return ("Download incomplete", nil)
        }
        if job.isServerUnreachable {
            return ("Run not confirmed", "It may still be running on the server.")
        }
        let message = job.failureDiagnostic?.suggestion ?? job.errorMessage ?? ""
        switch job.failureDiagnostic?.kind {
        case .outOfMemory:
            return ("Not enough memory", "Reduce the image size or batch count before generating again.")
        case .missingModel:
            return ("Model unavailable", "Choose an installed model before generating again.")
        default:
            let detail = SecretRedactor.sanitizeErrorMessage(message, fallback: "")
            return ("Run failed", detail.isEmpty ? nil : detail)
        }
    }

    private var place: String? {
        guard job.recovery == .rerun, let diagnostic = job.failureDiagnostic else { return nil }
        let node = diagnostic.nodeTitle ?? diagnostic.nodeId.map { "Node \($0)" }
        let parts = [node, field(diagnostic)].compactMap { $0 }.filter { !$0.isEmpty }
        let value = SecretRedactor.sanitizeErrorMessage(parts.joined(separator: " · "), fallback: "")
        return value.isEmpty ? nil : value
    }

    /// The input under the name it has on its node.
    private func field(_ diagnostic: JobFailureDiagnostic) -> String? {
        guard let name = diagnostic.fieldName, let node = diagnostic.nodeId.flatMap({ job.frozenWorkflow.nodes[$0] }) else {
            return diagnostic.fieldName
        }
        return name.components(separatedBy: " / ").map {
            PortalDynamicInputs.editorLabel(key: $0, classType: node.classType, spec: nil, inputs: node.inputs)
        }.joined(separator: " / ")
    }

    private var brokenNode: WorkflowNode? {
        guard editNode != nil, job.recovery == .rerun, let id = job.failureDiagnostic?.nodeId, let node = workflow.nodes[id],
              node.classType == job.frozenWorkflow.nodes[id]?.classType else { return nil }
        return node
    }

    var body: some View {
        let info = status
        RunNotice(title: info.title, place: place, detail: info.detail, isError: !job.isServerUnreachable) {
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
                : AnyLayout(HStackLayout(spacing: PortalSpacing.lg))
            layout {
                if let node = brokenNode {
                    Button { editNode?(node.id) } label: {
                        Text("Open Node")
                            .portalFont(.subheadline, weight: .semibold)
                            .frame(minHeight: PortalChrome.control)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(PortalPressStyle())
                    .foregroundStyle(PortalTheme.ink)
                    .accessibilityLabel("Open \(node.title)")
                    .accessibilityIdentifier("run.failure.openNode")
                }
                JobRecoveryButton(job: job, onResubmit: onResubmit)
                    .accessibilityIdentifier("run.failure.recover")
            }
            .padding(.bottom, -PortalSpacing.sm)
        }
    }
}

/// A file a node needs is not on the server any more.
struct RunMissingFileNotice: View {
    let nodeTitle: String
    let filename: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 14) {
                PortalIcon(.alert, size: .lg).foregroundStyle(PortalTheme.danger)
                VStack(alignment: .leading, spacing: 3) {
                    Text(verbatim: nodeTitle)
                        .portalFont(.headline)
                        .foregroundStyle(PortalTheme.ink)
                        .lineLimit(1)
                    Text("Missing file · \(NodeMediaHelpers.displayedMediaName(filename))")
                        .portalFont(.footnote)
                        .foregroundStyle(PortalTheme.ink2)
                        .lineLimit(2)
                        .truncationMode(.middle)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                PortalIcon(.chevronRight, size: .sm, color: PortalTheme.ink3)
            }
            .padding(PortalSpacing.plate)
            .portalPlate()
            .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle(scale: 0.985))
        .accessibilityIdentifier("run.missingFile.openNode")
    }
}

/// A quiet line on the canvas.
struct RunRemark: View {
    let glyph: PortalGlyph
    let text: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            PortalIcon(glyph, size: .sm).foregroundStyle(PortalTheme.ink2)
            Text(text)
                .portalFont(.subheadline)
                .foregroundStyle(PortalTheme.ink2)
                .lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, PortalSpacing.plate)
        .frame(maxWidth: .infinity, minHeight: PortalChrome.control, alignment: .leading)
    }
}
