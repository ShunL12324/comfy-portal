import SwiftUI

/// The last opened workflow, as large as the page allows. The name sits on the picture's own ground colour,
/// so the shade never looks like a grey film.
struct WorkflowCover: View {
    nonisolated static let overscan: CGFloat = 14

    let workflow: WorkflowDocument
    /// A picture or a video. Its first frame stands in until the video plays.
    let art: URL?
    let video: URL?
    let height: CGFloat
    /// Where the cover rests on screen, for the slow drift of the picture inside its frame.
    let restingY: CGFloat
    var status: AnyView?
    let place: PortalTransitionAnchorView
    let isAway: Bool
    let isLastOpened: Bool
    let onOpen: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: PortalRadius.xlarge, style: .continuous)
        let base = restingY
        ZStack(alignment: .bottomTrailing) {
            Button(action: onOpen) {
                Color.clear
                    .frame(maxWidth: .infinity)
                    .frame(height: height)
                    .overlay {
                        picture
                            .padding(.vertical, -Self.overscan)
                            .visualEffect { content, proxy in
                                content.offset(y: Self.drift(minY: proxy.frame(in: .global).minY + Self.overscan, base: base))
                            }
                    }
                    .overlay { WorkflowCoverCaption(workflow: workflow, art: art, status: status) }
                    .clipShape(shape)
                    .overlay { shape.strokeBorder(PortalTheme.mediaLine, lineWidth: 0.5) }
                    .contentShape(shape)
                    .contentShape(.contextMenuPreview, shape)
            }
            .buttonStyle(PortalPressStyle(scale: 0.985))
            .contextMenu { WorkflowMenuItems(workflow: workflow) }
            .accessibilityLabel(workflow.title)
            .accessibilityValue([
                isLastOpened ? "Last opened" : nil, workflow.isFavorite ? "Pinned" : nil,
                workflow.serverSourceNotice, workflow.listSubtitle
            ].compactMap { $0 }.joined(separator: ", "))
            .accessibilityIdentifier("workflow.card.\(workflow.title)")

            Menu {
                WorkflowMenuItems(workflow: workflow)
            } label: {
                PortalIcon(.more, size: .lg, color: PortalTheme.onMedia)
                    .frame(width: PortalChrome.control, height: PortalChrome.control)
                    .contentShape(Rectangle())
            }
            .menuIndicator(.hidden)
            .buttonStyle(.plain)
            .padding(EdgeInsets(top: 0, leading: 0, bottom: 17, trailing: 7))
            .accessibilityLabel("More for \(workflow.title)")
        }
        .background { place }
        .opacity(isAway ? 0 : 1)
        .shadow(color: PortalTheme.shadow, radius: 22, y: 12)
    }

    private var picture: some View {
        PortalLocalImage(
            fileURL: art, focalY: PortalWorkflowTransitionSpec.homeCardFocalY,
            maxPixelSize: PortalImageCache.Preset.cardStage, coverSeed: workflow.id, coverKind: .infer(workflow)
        )
        .overlay {
            if let video { WorkflowCoverVideo(url: video) }
        }
        .accessibilityHidden(true)
    }

    /// The picture lags a little behind its frame.
    nonisolated static func drift(minY: CGFloat, base: CGFloat) -> CGFloat {
        min(overscan, max(-overscan, (base - minY) * 0.035))
    }
}

/// The video only plays while its page is in view.
private struct WorkflowCoverVideo: View {
    @EnvironmentObject private var store: AppStore
    let url: URL

    var body: some View {
        if store.isInView(.workflows) { PortalLoopingVideoView(url: url) }
    }
}

/// Name, one quiet line and the soft ground under them. It also travels with the picture to Run.
struct WorkflowCoverCaption: View {
    let workflow: WorkflowDocument
    let art: URL?
    var status: AnyView?
    @Environment(\.colorScheme) private var scheme
    @State private var palette: PortalPalette?

    /// The file the colours are read from: the cover, or the print drawn for this workflow.
    private var source: URL? {
        art ?? PortalDefaultCovers.url(seed: workflow.id, kind: .infer(workflow), dark: scheme == .dark)
    }

    var body: some View {
        let isDark = scheme == .dark
        let known = palette ?? source.flatMap(PortalPalette.cached(for:))
        let shade = Color(uiColor: (known ?? .neutral).shade(dark: isDark))
        ZStack(alignment: .bottomLeading) {
            // The lower part of the picture melts, so the name never fights with detail.
            PortalLocalImage(
                fileURL: art, focalY: PortalWorkflowTransitionSpec.homeCardFocalY,
                maxPixelSize: PortalImageCache.Preset.microThumbnail, coverSeed: workflow.id, coverKind: .infer(workflow)
            )
            .blur(radius: 20, opaque: true)
            .mask { LinearGradient(stops: Self.melt, startPoint: .top, endPoint: .bottom) }
            GeometryReader { proxy in
                LinearGradient(
                    stops: [
                        .init(color: shade.opacity(0), location: 0),
                        .init(color: shade.opacity(isDark ? 0.60 : 0.50), location: 0.55),
                        .init(color: shade.opacity(isDark ? 0.84 : 0.74), location: 1)
                    ],
                    startPoint: .top, endPoint: .bottom
                )
                .frame(height: proxy.size.height * 0.52)
                .frame(maxHeight: .infinity, alignment: .bottom)
            }
            VStack(alignment: .leading, spacing: PortalSpacing.xxs) {
                Text(workflow.title)
                    .portalFont(.hero)
                    .lineLimit(2)
                    .truncationMode(.middle)
                Group {
                    if let status { status } else { Text(workflow.serverSourceNotice ?? workflow.listSubtitle) }
                }
                .portalFont(.detail, weight: .medium)
                .lineLimit(1)
                .opacity(0.88)
            }
            .multilineTextAlignment(.leading)
            .foregroundStyle(PortalTheme.onMedia)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(EdgeInsets(top: 0, leading: 22, bottom: 21, trailing: 76))
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        }
        .task(id: source) {
            guard let source else { return }
            palette = await PortalPalette.of(source)
        }
    }

    private static let melt: [Gradient.Stop] = [
        .init(color: .clear, location: 0.48), .init(color: .black, location: 0.86)
    ]
}
