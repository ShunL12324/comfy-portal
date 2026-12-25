import SwiftUI

/// One workflow in a list: its print, its name and one quiet line.
struct WorkflowRow: View {
    static let printSize = CGSize(width: 52, height: 64)

    let title: String
    let subtitle: String
    var query = ""
    let coverURL: URL?
    var coverSeed: String?
    var coverKind: PortalCoverKind = .unknown
    var isPinned = false
    /// Takes the place of the subtitle while a run is open.
    var status: AnyView?
    /// Marks where the print sits, so it can fly to Run.
    var place: PortalTransitionAnchorView?
    var hidesPrint = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // Keep the matching fragment in view, even in the middle of a long name.
        let wraps = typeSize.isAccessibilitySize || !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        HStack(spacing: 15) {
            thumbnail
            VStack(alignment: .leading, spacing: 3) {
                PortalMatchText(text: title, query: query)
                    .portalFont(.callout, weight: .semibold)
                    .foregroundStyle(PortalTheme.ink)
                    .lineLimit(wraps ? nil : 2)
                    .truncationMode(.middle)
                if let status {
                    status
                } else {
                    PortalMatchText(text: subtitle, query: query)
                        .portalFont(.footnote)
                        .foregroundStyle(PortalTheme.ink2)
                        .lineLimit(wraps ? nil : 2)
                }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            if isPinned {
                PortalIcon(.pin, size: .sm, color: PortalTheme.ink3).accessibilityLabel("Pinned")
            }
        }
        .padding(.vertical, 7)
        .contentShape(Rectangle())
    }

    private var thumbnail: some View {
        PortalLocalImage(
            fileURL: coverURL, focalY: PortalWorkflowTransitionSpec.homeCardFocalY,
            maxPixelSize: PortalImageCache.Preset.microThumbnail, coverSeed: coverSeed, coverKind: coverKind
        )
        .frame(width: Self.printSize.width, height: Self.printSize.height)
        .clipShape(.rect(cornerRadius: PortalRadius.medium))
        .overlay {
            RoundedRectangle(cornerRadius: PortalRadius.medium, style: .continuous)
                .strokeBorder(PortalTheme.line, lineWidth: 0.5)
        }
        .opacity(hidesPrint ? 0 : 1)
        .background { place }
        .accessibilityHidden(true)
    }
}

/// The line under a workflow while it runs. Only this line listens to the sampler.
struct WorkflowLiveLine: View {
    @ObservedObject var live: GenerationLiveState
    let workflowID: String
    let jobs: [GenerationJob]
    let positions: [String: Int]
    let fallback: String

    var body: some View {
        if let badge = PortalWorkflowCardLiveBadge.evaluate(
            workflowId: workflowID, jobs: jobs, resolved: { live.resolved($0) },
            queuePositionFallback: { $0.promptId.flatMap { positions[$0] } }
        ) {
            HStack(spacing: 6) {
                if let progress = badge.progress {
                    PortalProgressRing(progress: progress, size: 12, lineWidth: 2, fillColor: PortalTheme.signal)
                } else if badge.isPulsing {
                    ProgressView().controlSize(.mini)
                }
                Text(badge.text)
                    .monospacedDigit()
                    .contentTransition(.numericText())
            }
            .lineLimit(1)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(badge.text)
            .accessibilityIdentifier("workflow.card.liveStatus.\(workflowID)")
        } else {
            Text(fallback).lineLimit(1)
        }
    }
}
