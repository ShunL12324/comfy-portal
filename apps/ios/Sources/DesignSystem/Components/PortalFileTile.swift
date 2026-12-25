import SwiftUI

/// A file in a grid: its picture, its name with both ends readable, one fact about it.
struct PortalFileTile<Picture: View>: View {
    let title: String
    var detail: String?
    /// Marks what was searched for.
    var query = ""
    /// The picture is on its way to the full screen, or back.
    var isAway = false
    @ViewBuilder let picture: () -> Picture
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Three on a phone.
    static func columns(_ typeSize: DynamicTypeSize) -> [GridItem] {
        [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 150 : 104), spacing: 10, alignment: .top)]
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: PortalRadius.medium, style: .continuous)
        VStack(alignment: .leading, spacing: 1) {
            Color.clear
                .aspectRatio(0.8, contentMode: .fit)
                .background(PortalTheme.fill)
                .overlay { picture() }
                .clipShape(shape)
                .overlay { shape.strokeBorder(PortalTheme.line, lineWidth: 0.5) }
                .portalAway(isAway)
                .padding(.bottom, 7)
            PortalMatchText(text: title, query: query)
                .portalFont(.caption)
                .foregroundStyle(PortalTheme.ink)
            if let detail, !detail.isEmpty {
                PortalMatchText(text: detail, query: query)
                    .portalFont(.caption, weight: .regular)
                    .monospacedDigit()
                    .foregroundStyle(PortalTheme.ink2)
            }
        }
        .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
        .truncationMode(.middle)
        .contentShape(Rectangle())
    }
}

/// The file in use now.
struct PortalTileCheck: View {
    var body: some View {
        PortalIcon(.check, size: .sm, color: PortalTheme.canvas)
            .frame(width: 24, height: 24)
            .background(PortalTheme.ink, in: Circle())
            .padding(7)
            .accessibilityHidden(true)
    }
}
