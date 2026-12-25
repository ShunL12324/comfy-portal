import SwiftUI

// MARK: - A document sent along

/// A long exported graph can be a single line of JSON. Lay it out a screenful
/// at a time, keep whole characters at block edges, and copy the original text.
struct AgentDocumentText: Sendable {
    let text: String
    let previewOnly: Bool
    let blocks: [Range<String.Index>]

    init(text: String, previewOnly: Bool = false) {
        self.text = text
        self.previewOnly = previewOnly
        var ranges: [Range<String.Index>] = []
        var start = text.startIndex
        while start < text.endIndex {
            let end = text.index(start, offsetBy: 2048, limitedBy: text.endIndex) ?? text.endIndex
            var split = end
            if end < text.endIndex {
                let tail = text[text.index(end, offsetBy: -512)..<end]
                if let lineBreak = tail.lastIndex(where: \.isNewline) {
                    split = text.index(after: lineBreak)
                } else if let space = tail.lastIndex(where: \.isWhitespace) {
                    split = text.index(after: space)
                }
            }
            ranges.append(start..<split)
            start = split
        }
        blocks = ranges
    }

    func displayedBlock(_ index: Int) -> String {
        var part = text[blocks[index]]
        // The next Text begins a new line of its own.
        if blocks[index].upperBound < text.endIndex, part.last?.isNewline == true { part = part.dropLast() }
        return String(part)
    }
}

struct AgentDocumentSheet: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let item: AgentAttachment
    let url: URL?
    @State private var contents: AgentDocumentText?
    @State private var isLoading = true

    var body: some View {
        NavigationStack {
            ScrollView {
                if let contents {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(contents.blocks.indices, id: \.self) { index in
                            Text(verbatim: contents.displayedBlock(index))
                                .portalFont(item.name.lowercased().hasSuffix(".json") ? .mono : .subheadline)
                                .foregroundStyle(PortalTheme.ink)
                                .lineSpacing(4)
                                .textSelection(.enabled)
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(.horizontal, PortalSpacing.xl)
                    .padding(.vertical, PortalSpacing.xs)
                }
            }
            .overlay { if isLoading { ProgressView() } else if contents?.text.isEmpty != false { nothing } }
            .portalPage(item.name)
            .toolbar {
                if let contents, !contents.text.isEmpty {
                    ToolbarItem(placement: .topBarLeading) {
                        Button {
                            UIPasteboard.general.string = contents.text
                            PortalHaptics.selection()
                            store.showToast(contents.previewOnly ? "Copied the part that was kept" : "Copied")
                        } label: { PortalLabel("Copy", glyph: .copy) }
                            .tint(PortalTheme.ink)
                            .accessibilityIdentifier("agent.document.copy")
                    }
                }
                PortalSheetClose(identifier: "agent.document.close") { dismiss() }
            }
        }
        .portalSheet(.half)
        .task(id: item.id) {
            contents = await Task.detached(priority: .userInitiated) { [url, kept = item.textPreview] in
                if let url, let file = try? String(contentsOf: url, encoding: .utf8) { return AgentDocumentText(text: file) }
                return kept.map { AgentDocumentText(text: $0, previewOnly: true) }
            }.value
            isLoading = false
        }
    }

    private var nothing: some View {
        contents == nil
            ? PortalEmptyState(icon: .file, title: "File not found", message: "It is no longer on this device.")
            : PortalEmptyState(icon: .file, title: "Nothing in it", message: "This file is empty.")
    }
}
