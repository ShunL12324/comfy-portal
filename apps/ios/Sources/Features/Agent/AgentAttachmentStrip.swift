import SwiftUI

// MARK: - Files of a message

/// What goes along with the next message lies in the composer and can be taken off. What was sent stays.
struct AgentAttachmentStrip: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var image: AgentAttachment?
    @State private var document: AgentAttachment?
    @State private var places = TilePlaces()
    /// The picture in the full screen is out of its tile.
    @State private var away: String?

    private let items: [AgentAttachment]
    private let draftID: String?
    private let trailing: Bool
    /// On the glass of the composer. Without room there the files lie above the dock, on their own.
    private let isInComposer: Bool

    init(draft: AgentConversation, isInComposer: Bool) {
        items = draft.pendingAttachments
        draftID = draft.id
        trailing = false
        self.isInComposer = isInComposer
    }

    init(message: AgentMessage) {
        items = message.attachments
        draftID = nil
        trailing = message.isUser
        isInComposer = false
    }

    private var pending: Bool { draftID != nil }

    var body: some View {
        Group {
            if pending {
                draftStrip
            } else {
                messageFiles
            }
        }
        .fullScreenCover(item: $image) { item in
            InputViewer(
                files: items.filter(\.isImage).map { InputFile(id: $0.id, name: $0.name, localURL: url(for: $0)) },
                first: item.id, home: { places.home(of: $0) }, onShow: { away = $0 }
            ) {
                withoutMotion { image = nil }
                away = nil
            }
            .presentationBackground(.clear)
        }
        .sheet(item: $document) { item in
            AgentDocumentSheet(item: item, url: url(for: item))
        }
    }

    /// Keep every sent file visible. With up to six attachments a conversation
    /// needs at most two rows of photos, with documents aligned below them.
    private var messageFiles: some View {
        let photos = items.filter(\.isImage)
        let documents = items.filter { !$0.isImage }
        let columns = photos.count == 4 ? 2 : 3
        return VStack(alignment: trailing ? .trailing : .leading, spacing: PortalSpacing.xs) {
            ForEach(Array(stride(from: 0, to: photos.count, by: columns)), id: \.self) { start in
                HStack(spacing: PortalSpacing.xs) {
                    ForEach(photos.dropFirst(start).prefix(columns)) { item in
                        tile(item)
                    }
                }
            }
            ForEach(documents) { item in
                tile(item)
            }
        }
        .frame(maxWidth: .infinity, alignment: trailing ? .trailing : .leading)
    }

    private var draftStrip: some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal) {
                HStack(spacing: PortalSpacing.xs) {
                    ForEach(items) { item in
                        tile(item)
                            .id(item.id)
                    }
                }
                .padding(.top, isInComposer ? PortalSpacing.sm : 0)
            }
            // As far from the side of the glass as from its top.
            .contentMargins(.horizontal, isInComposer ? PortalSpacing.sm : 0, for: .scrollContent)
            .scrollIndicators(.hidden)
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            .onChange(of: items.count) { old, new in
                guard new > old, let id = items.last?.id else { return }
                withAnimation(reduceMotion ? nil : .snappy) { reader.scrollTo(id, anchor: .trailing) }
            }
        }
    }

    private func url(for item: AgentAttachment) -> URL? {
        item.localFilename.map { store.persistence.mediaURL(for: $0) }
    }

    private func tile(_ item: AgentAttachment) -> some View {
        ZStack(alignment: .topTrailing) {
            Button {
                PortalKeyboardHelper.dismiss()
                if item.isImage {
                    guard let url = url(for: item), PortalImageCache.fileStamp(forPath: url.path) != nil else {
                        store.showToast("This image is unavailable.")
                        return
                    }
                    withoutMotion { image = item }
                    away = item.id
                } else {
                    document = item
                }
            } label: {
                Group {
                    if item.isImage {
                        photo(item)
                    } else {
                        file(item)
                    }
                }
                .contentShape(.rect(cornerRadius: PortalRadius.medium))
                .portalAway(away == item.id)
                .background { TileMark(item.id, in: places) }
            }
            .buttonStyle(PortalPressStyle())
            .accessibilityLabel("Preview \(item.name)")
            .accessibilityIdentifier("agent.attachment.preview.\(item.id)")

            if let draftID {
                Button {
                    PortalHaptics.selection()
                    withAnimation(reduceMotion ? nil : .snappy) {
                        store.removeAttachment(item.id, from: draftID)
                    }
                } label: {
                    PortalIcon(.close, size: .xs, color: PortalTheme.canvas)
                        .frame(width: 22, height: 22)
                        .background(PortalTheme.ink, in: Circle())
                        .padding(5)
                        .frame(width: PortalTheme.minTouchTarget, height: PortalTheme.minTouchTarget, alignment: .topTrailing)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PortalPressStyle())
                .accessibilityLabel("Remove \(item.name)")
                .accessibilityIdentifier("agent.attachment.remove.\(item.id)")
            }
        }
    }

    private func photo(_ item: AgentAttachment) -> some View {
        let size: CGSize
        switch pending ? 0 : items.filter(\.isImage).count {
        case 0: size = CGSize(width: 72, height: 72)
        case 1: size = CGSize(width: 162, height: 180)
        case 2: size = CGSize(width: 122, height: 146)
        case 4: size = CGSize(width: 122, height: 122)
        default: size = CGSize(width: 84, height: 96)
        }
        let url = url(for: item)
        return Group {
            if let url, PortalImageCache.fileStamp(forPath: url.path) != nil {
                PortalLocalImage(fileURL: url, maxPixelSize: PortalImageCache.Preset.gridThumbnail)
            } else {
                PortalCoverPlaceholder(glyph: .gallery)
            }
        }
        .frame(width: size.width, height: size.height)
        .clipShape(.rect(cornerRadius: PortalRadius.medium))
    }

    /// Above the dock a file lies over the conversation, so it is glass there. The composer is glass already.
    @ViewBuilder
    private func file(_ item: AgentAttachment) -> some View {
        let shape = RoundedRectangle(cornerRadius: PortalRadius.medium, style: .continuous)
        if pending, !isInComposer {
            fileName(item).portalLiquidGlass(in: shape, interactive: false)
        } else {
            fileName(item).background(isInComposer ? PortalTheme.fill : PortalTheme.plate, in: shape)
        }
    }

    private func fileName(_ item: AgentAttachment) -> some View {
        HStack(spacing: PortalSpacing.xs) {
            PortalIcon(.file, size: .md, color: PortalTheme.ink2)
            Text(verbatim: item.name)
                .portalFont(.footnote, weight: .medium)
                .lineSpacing(2)
                .foregroundStyle(PortalTheme.ink)
                .lineLimit(typeSize.isAccessibilitySize ? 3 : 2)
                .truncationMode(.middle)
                .fixedSize(horizontal: false, vertical: true)
                .multilineTextAlignment(.leading)
        }
        .padding(PortalSpacing.sm)
        .padding(.trailing, pending ? PortalSpacing.lg : 0)
        .frame(width: pending ? (typeSize.isAccessibilitySize ? 224 : 188) : nil, alignment: .leading)
        .frame(maxWidth: pending ? nil : 268, minHeight: pending ? 72 : 52, alignment: .leading)
    }
}
