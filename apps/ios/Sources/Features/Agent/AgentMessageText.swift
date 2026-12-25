import SwiftUI

// MARK: - Yours

struct AgentUserMessage: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.portalLayout) private var layout
    let text: String

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: PortalRadius.large, style: .continuous)
        Text(verbatim: text)
            .portalFont(.callout)
            .foregroundStyle(PortalTheme.ink)
            .lineSpacing(3)
            .textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 17)
            .padding(.vertical, 12)
            .background(PortalTheme.plate, in: shape)
            .overlay { shape.strokeBorder(PortalTheme.plateEdge, lineWidth: 0.5) }
            .contentShape(.contextMenuPreview, shape)
            .agentCopyMenu(text)
            .containerRelativeFrame(.horizontal, alignment: .trailing) { width, _ in
                let available = min(AgentTranscript.readingWidth, max(0, width - 2 * layout.horizontalPadding))
                return available * (typeSize.isAccessibilitySize ? 0.94 : 0.85)
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

extension View {
    func agentCopyMenu(_ text: String) -> some View {
        contextMenu {
            Button {
                UIPasteboard.general.string = text
                PortalHaptics.selection()
            } label: {
                PortalLabel("Copy", glyph: .copy)
            }
        }
    }
}

// MARK: - The agent's

/// Both the streamed text and the saved message render the same blocks. A new
/// delta usually changes only the final block, leaving earlier paragraphs intact.
struct AgentReply: View, Equatable {
    let markdown: String
    var streaming = false
    /// It ends in the middle of a word or a mark.
    var isCut = false

    var body: some View {
        let blocks = PortalMarkdown.parseBlocks(markdown: markdown, keepsLines: true)
        VStack(alignment: .leading, spacing: 0) {
            ForEach(blocks) { block in
                ReplyBlock(block: block, streaming: streaming && block.id == blocks.last?.id, isCut: isCut && block.id == blocks.last?.id)
                    .equatable()
                    .padding(.top, Self.space(above: block, in: blocks))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .environment(\.openURL, OpenURLAction { url in
            guard let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
                  url.host != nil else { return .discarded }
            return .systemAction
        })
    }
}

extension AgentReply {
    /// The items of a list stand together, and a heading keeps its distance from what came before.
    static func space(above block: PortalMarkdown.Block, in blocks: [PortalMarkdown.Block]) -> CGFloat {
        guard let index = blocks.firstIndex(where: { $0.id == block.id }), index > 0 else { return 0 }
        switch block {
        case .h1, .h2: return 22
        case .h3, .h4: return 18
        case .bullet, .numbered:
            switch blocks[index - 1] {
            case .bullet, .numbered: return PortalSpacing.xs
            default: return 10
            }
        default: return 14
        }
    }
}

/// A stream can pause in the middle of an inline code span or a bold word.
/// Only the last, unfinished block gets temporary delimiters. Stored text,
/// copied text, completed links and fenced code stay unchanged.
enum AgentInlinePreview {
    static func render(_ text: String) -> String {
        guard text.contains("*") || text.contains("`") else { return text }
        var code = false
        var bold = false
        var index = text.startIndex
        while index < text.endIndex {
            let next = text.index(after: index)
            let character = text[index]
            if character == "\\" && next != text.endIndex {
                index = text.index(after: next)
                continue
            }
            if character == "`" {
                if !code && next == text.endIndex { return String(text[..<index]) + (bold ? "**" : "") }
                code.toggle()
            } else if !code && character == "*" {
                if next == text.endIndex {
                    if bold { return text + "*" }
                    if text[..<index].last?.isWhitespace != false { return String(text[..<index]) }
                } else if text[next] == "*" {
                    let after = text.index(after: next)
                    if !bold && after == text.endIndex { return String(text[..<index]) }
                    if bold || !text[after].isWhitespace { bold.toggle() }
                    index = after
                    continue
                }
            }
            index = next
        }
        return text + (code ? "`" : "") + (bold ? "**" : "")
    }
}

private struct ReplyBlock: View, Equatable {
    let block: PortalMarkdown.Block
    let streaming: Bool
    let isCut: Bool

    var body: some View {
        switch block {
        case .h1(_, let title):
            inline(title, style: .title3, weight: .semibold).accessibilityAddTraits(.isHeader)
        case .h2(_, let title):
            inline(title, style: .headline, weight: .semibold).accessibilityAddTraits(.isHeader)
        case .h3(_, let title), .h4(_, let title):
            inline(title, weight: .semibold)
                .accessibilityAddTraits(.isHeader)
        case .paragraph(_, let text):
            inline(text)
        case .bullet(_, let depth, let text):
            // A task has its box in the place of the dot.
            let box = text.hasPrefix("☐ ") || text.hasPrefix("☑ ")
            listItem(marker: box ? String(text.prefix(1)) : depth == 0 ? "•" : "◦", content: box ? String(text.dropFirst(2)) : text)
                .padding(.leading, CGFloat(depth) * PortalSpacing.md)
        case .numbered(_, let depth, let number, let text):
            listItem(marker: number, content: text)
                .padding(.leading, CGFloat(depth) * PortalSpacing.md)
        case .quote(_, let text):
            inline(text, tint: PortalTheme.ink2)
                .padding(.leading, PortalSpacing.sm)
                .overlay(alignment: .leading) {
                    Capsule().fill(PortalTheme.line).frame(width: 3)
                }
        case .code(_, let code):
            PortalCodeBlock(code: code)
        case .callout(_, let title, let text):
            VStack(alignment: .leading, spacing: PortalSpacing.xxs) {
                inline(title, style: .subheadline, weight: .semibold)
                inline(text, style: .subheadline, tint: PortalTheme.ink2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(PortalSpacing.sm)
            .background(PortalTheme.fill, in: .rect(cornerRadius: PortalRadius.medium))
        case .table(_, let headers, let rows, let columns):
            table(headers, rows: rows, columns: columns)
        case .divider:
            Divider()
        }
    }

    @ViewBuilder
    private func inline(
        _ text: String, style: PortalTextStyle = .callout, weight: Font.Weight = .regular, tint: Color = PortalTheme.ink
    ) -> some View {
        let source = PortalMarkdown.renderedInline(streaming || isCut ? AgentInlinePreview.render(text) : text, style: style)
        let words = Text(source).portalFont(style, weight: weight).foregroundStyle(tint).lineSpacing(style == .callout ? 5 : 3)
        if streaming {
            words.modifier(AgentInk(length: source.characters.count)).fixedSize(horizontal: false, vertical: true)
        } else {
            words.textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func listItem(marker: String, content: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: PortalSpacing.xs) {
            Text(marker)
                .portalFont(.callout)
                .monospacedDigit()
                .foregroundStyle(PortalTheme.ink2)
                .fixedSize(horizontal: true, vertical: false)
            inline(content)
        }
    }

    /// Fits the page whenever its columns stay readable. A wider table keeps them readable and scrolls sideways.
    private func table(_ headers: [String], rows: [[String]], columns: [HorizontalAlignment]) -> some View {
        ViewThatFits(in: .horizontal) {
            tableGrid(headers, rows: rows, columns: columns, fits: true)
            ScrollView(.horizontal) { tableGrid(headers, rows: rows, columns: columns, fits: false) }
                .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        }
    }

    private func tableGrid(_ headers: [String], rows: [[String]], columns: [HorizontalAlignment], fits: Bool) -> some View {
        // Models leave the header empty for a list of names and values.
        let hasHeader = headers.contains { !$0.isEmpty }
        return AgentTableLayout(columns: headers.count, alignment: columns, fits: fits) {
            if hasHeader {
                ForEach(headers.indices, id: \.self) { tableCell(headers[$0], weight: .semibold, side: columns[$0]) }
            }
            ForEach(rows.indices, id: \.self) { row in
                ForEach(rows[row].indices, id: \.self) { tableCell(rows[row][$0], weight: .regular, side: columns[$0]) }
            }
            ForEach(rows.indices.dropFirst(hasHeader ? 0 : 1), id: \.self) { _ in PortalHairline() }
        }
    }

    private func tableCell(_ text: String, weight: Font.Weight, side: HorizontalAlignment) -> some View {
        inline(text, style: .subheadline, weight: weight)
            .multilineTextAlignment(side == .trailing ? .trailing : side == .center ? .center : .leading)
            .padding(.vertical, PortalSpacing.xs)
    }
}

/// Cells row by row, then one line for each row below the first. Every cell is measured at the width its
/// column ends up with, so a row is as tall as its longest cell.
struct AgentTableLayout: Layout {
    let columns: Int
    var alignment: [HorizontalAlignment] = []
    /// Asked for its ideal size, it answers with the narrowest one, so `ViewThatFits` takes it while it can be read.
    var fits = true
    var gap: CGFloat = PortalSpacing.lg
    /// No column gets narrower than this, unless its words are shorter.
    var minimum: CGFloat = 96
    /// The widest column when nothing limits the table.
    var natural: CGFloat = 220

    struct Metrics {
        var widths: [CGFloat] = []
        var heights: [CGFloat] = []
        var width: CGFloat { widths.reduce(0, +) }
    }

    func metrics(in width: CGFloat?, subviews: Subviews) -> Metrics {
        guard columns > 0 else { return Metrics() }
        let rows = (subviews.count + 1) / (columns + 1)
        let ideal = (0..<columns).map { column in
            (0..<rows).map { subviews[$0 * columns + column].sizeThatFits(.unspecified).width.rounded(.up) }.max() ?? 0
        }
        let widths = Self.widths(ideal: ideal, room: (width ?? (fits ? 0 : nil)).map { $0 - gap * CGFloat(columns - 1) }, minimum: minimum, natural: natural)
        let heights = (0..<rows).map { row in
            (0..<columns).map { column in
                subviews[row * columns + column].sizeThatFits(.init(width: widths[column], height: nil)).height.rounded(.up)
            }.max() ?? 0
        }
        return Metrics(widths: widths, heights: heights)
    }

    /// Short columns take what they need. The long ones share the rest evenly.
    static func widths(ideal: [CGFloat], room: CGFloat?, minimum: CGFloat, natural: CGFloat) -> [CGFloat] {
        guard let room, room.isFinite else { return ideal.map { min($0, natural) } }
        var widths = ideal
        var left = room
        var open = ideal.count
        for column in ideal.indices.sorted(by: { ideal[$0] < ideal[$1] }) {
            widths[column] = max(min(ideal[column], minimum), min(ideal[column], left / CGFloat(open)))
            left -= widths[column]
            open -= 1
        }
        return widths
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let found = metrics(in: proposal.width, subviews: subviews)
        return CGSize(width: found.width + gap * CGFloat(max(0, columns - 1)), height: found.heights.reduce(0, +))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let found = metrics(in: proposal.width, subviews: subviews)
        var y = bounds.minY
        for (row, height) in found.heights.enumerated() {
            if row > 0 {
                subviews[found.heights.count * columns + row - 1].place(
                    at: CGPoint(x: bounds.minX, y: y), proposal: .init(width: bounds.width, height: nil)
                )
            }
            var x = bounds.minX
            for (column, width) in found.widths.enumerated() {
                let cell = subviews[row * columns + column], size = ProposedViewSize(width: width, height: nil)
                let spare = max(0, width - cell.sizeThatFits(size).width)
                let side = alignment.indices.contains(column) ? alignment[column] : .leading
                cell.place(
                    at: CGPoint(x: x + (side == .trailing ? spare : side == .center ? spare / 2 : 0), y: y), proposal: size
                )
                x += width + gap
            }
            y += height
        }
    }
}

// MARK: - An answer that did not come through

struct AgentReplyInterruption: View {
    @EnvironmentObject private var store: AppStore
    let message: AgentMessage
    let conversationId: String
    let isLatest: Bool
    let onSetup: () -> Void

    private var canRetry: Bool { isLatest && message.retryText != nil }
    private var needsProvider: Bool { canRetry && !store.aiProvider.isConfigured }

    var body: some View {
        let isStopped = message.stopped == true
        VStack(alignment: .leading, spacing: 0) {
            if let partial = isStopped ? message.text : message.interruptedReply, !partial.isEmpty {
                AgentReply(markdown: partial, isCut: true).equatable().agentCopyMenu(partial)
            }
            if isStopped {
                AgentStep(title: "Stopped", glyph: .stop)
            } else if needsProvider {
                AgentStep(title: "This message needs an AI provider", glyph: .provider)
            } else {
                AgentStep(
                    title: SecretRedactor.sanitizeErrorMessage(message.text, fallback: "The request failed."), glyph: .alert, isProblem: true
                )
                .textSelection(.enabled)
            }
            if canRetry {
                PortalButton(
                    title: needsProvider ? "Set Up AI Provider" : "Try Again", icon: needsProvider ? .provider : .refresh,
                    variant: .secondary, size: .small, fullWidth: false
                ) {
                    PortalHaptics.selection()
                    if needsProvider {
                        PortalKeyboardHelper.dismiss()
                        onSetup()
                    } else {
                        store.retryAgentReply(conversationId: conversationId, messageId: message.id)
                    }
                }
                .accessibilityIdentifier("agent.retry")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
