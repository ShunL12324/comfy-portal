import SwiftUI

// MARK: - Documents that come with the app

struct PortalDocEntry: Codable {
    let path: String
    let title: String
    let markdown: String
}

enum PortalDocsStore {
    private static let cached: [String: [String: PortalDocEntry]] = {
        guard let url = Bundle.main.url(forResource: "PortalDocsBundle", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let decoded = try? JSONDecoder().decode([String: [String: PortalDocEntry]].self, from: data) else {
            return [:]
        }
        return decoded
    }()

    /// The language the documents were last read in.
    static let languageKey = "docs.language"

    static func entry(topic: String, lang: String) -> PortalDocEntry? {
        cached[lang]?[topic] ?? cached["en"]?[topic]
    }

    // Only bundled articles are eligible. A topic shares its parsed text and
    // anchors with the chapter menu and keeps them across appearance changes.
    @MainActor private static var articles: [String: PortalArticle] = [:]

    @MainActor static func article(topic: String, lang: String) -> PortalArticle? {
        guard let entry = entry(topic: topic, lang: lang) else { return nil }
        if let existing = articles[entry.path] { return existing }
        let value = PortalArticle(entry: entry)
        articles[entry.path] = value
        return value
    }
}

struct PortalArticle {
    struct Chapter: Identifiable {
        let id: String
        let title: String
    }

    let entry: PortalDocEntry
    let blocks: [PortalMarkdown.Block]
    let chapters: [Chapter]

    @MainActor init(entry: PortalDocEntry) {
        self.entry = entry
        blocks = PortalMarkdown.parseBlocks(markdown: entry.markdown, skipLeadingH1: true)
        chapters = blocks.compactMap { block in
            guard case let .h2(_, name) = block else { return nil }
            return Chapter(id: block.anchor, title: name)
        }
    }
}

private extension PortalDocEntry {
    var webAddress: URL? { URL(string: "https://shunl12324.github.io/comfy-portal/\(path)") }
}

// MARK: - Reading one

struct DocumentPage: View {
    let topic: String
    let title: String
    @AppStorage(PortalDocsStore.languageKey) private var language = "en"

    var body: some View {
        let article = PortalDocsStore.article(topic: topic, lang: language)
        ScrollViewReader { reader in
            ScrollView {
                if let article {
                    DocumentText(article: article)
                } else {
                    PortalEmptyState(icon: .file, title: language == "zh" ? "文档暂不可用" : "Document unavailable")
                        .padding(.top, PortalSpacing.lg)
                }
            }
            .id(language)
            .accessibilityIdentifier("docs.reader")
            .portalPage(article?.entry.title ?? title)
            .toolbar { DocumentTools(article: article, language: $language, reader: reader) }
        }
    }
}

/// The way to a chapter stays in the bar, also at the end of a long document.
private struct DocumentTools: ToolbarContent {
    let article: PortalArticle?
    @Binding var language: String
    let reader: ScrollViewProxy
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some ToolbarContent {
        if let article, !article.chapters.isEmpty {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    ForEach(article.chapters) { chapter in
                        Button(chapter.title) {
                            withAnimation(PortalMotion.paging.animation(reduceMotion)) { reader.scrollTo(chapter.id, anchor: .top) }
                        }
                    }
                } label: {
                    PortalLabel(language == "zh" ? "目录" : "Contents", glyph: .book)
                }
                .accessibilityIdentifier("docs.contents")
            }
        }
        DocumentLanguageMenu(language: $language, entry: article?.entry)
    }
}

struct DocumentLanguageMenu: ToolbarContent {
    @Binding var language: String
    var entry: PortalDocEntry?

    var body: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                Picker(language == "zh" ? "语言" : "Language", selection: $language) {
                    Text("English").tag("en")
                    Text("简体中文").tag("zh")
                }
                if let url = entry?.webAddress {
                    Divider()
                    Link(destination: url) { PortalLabel(language == "zh" ? "在浏览器中打开" : "Open in Browser", glyph: .arrowUpRight) }
                }
            } label: {
                PortalLabel(language == "zh" ? "语言和链接" : "Language and Links", glyph: .globe)
            }
            .accessibilityIdentifier("docs.language")
        }
    }
}

private struct DocumentText: View {
    let article: PortalArticle

    var body: some View {
        LazyVStack(alignment: .leading, spacing: 14) {
            ForEach(article.blocks, id: \.anchor) { block in
                DocumentBlock(block: block, isFirst: block.id == article.blocks.first?.id)
            }
        }
        .frame(maxWidth: 640, alignment: .leading)
        .padding(.top, PortalSpacing.xxs)
        .padding(.bottom, PortalSpacing.xxl)
        .padding(.horizontal, PortalSpacing.xl)
        .frame(maxWidth: .infinity)
    }
}

private struct DocumentBlock: View {
    let block: PortalMarkdown.Block
    let isFirst: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        switch block {
        case .h1(_, let title), .h2(_, let title): heading(title, .title3, above: isFirst ? 0 : 20)
        case .h3(_, let title): heading(title, .headline, above: isFirst ? 0 : 10)
        case .h4(_, let title): heading(title, .callout, above: isFirst ? 0 : 4)
        case .paragraph(_, let text):
            if isFirst && Self.isDate(text) { words(text, .footnote, PortalTheme.ink2) } else { words(text) }
        case .bullet(_, let depth, let text):
            item(text) {
                Circle().fill(PortalTheme.ink3).frame(width: 5, height: 5)
                    .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
            }
            .padding(.leading, CGFloat(depth) * PortalSpacing.md)
        case .numbered(_, let depth, let number, let text):
            item(text) { Text(verbatim: number).portalFont(.callout).monospacedDigit().foregroundStyle(PortalTheme.ink2) }
                .padding(.leading, CGFloat(depth) * PortalSpacing.md)
        case .quote(_, let text):
            words(text, .callout, PortalTheme.ink2)
                .padding(.leading, 14)
                .overlay(alignment: .leading) { Capsule().fill(PortalTheme.line).frame(width: 3) }
        case .callout(_, let title, let text):
            VStack(alignment: .leading, spacing: PortalSpacing.xxs) {
                Text(verbatim: title).portalFont(.subheadline, weight: .semibold).foregroundStyle(PortalTheme.ink)
                words(text, .subheadline)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(PortalTheme.fill, in: .rect(cornerRadius: PortalRadius.medium, style: .continuous))
        case .code(_, let code): PortalCodeBlock(code: code)
        case .table(_, let headers, let rows, _):
            table(headers, rows)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("docs.markdown.table")
        case .divider: PortalHairline().padding(.vertical, 6)
        }
    }

    private static func isDate(_ text: String) -> Bool {
        let text = text.trimmingCharacters(in: CharacterSet(charactersIn: "*_"))
        return text.hasPrefix("Last updated") || text.hasPrefix("最后更新")
    }

    private func heading(_ title: String, _ style: PortalTextStyle, above: CGFloat) -> some View {
        Text(PortalMarkdown.renderedInline(title, style: style))
            .portalFont(style, weight: .semibold)
            .foregroundStyle(PortalTheme.ink)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.top, above)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier(block.anchor)
    }

    private func words(
        _ text: String, _ style: PortalTextStyle = .callout, _ tint: Color = PortalTheme.ink, weight: Font.Weight = .regular
    ) -> some View {
        Text(PortalMarkdown.renderedInline(text, style: style))
            .portalFont(style, weight: weight)
            .foregroundStyle(tint)
            .lineSpacing(style == .callout ? 5 : 3)
            .textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func item(_ text: String, @ViewBuilder mark: () -> some View) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: PortalSpacing.sm) {
            mark().accessibilityHidden(true)
            words(text)
        }
    }

    /// Two columns read as names with their values. More of them keep their grid and scroll sideways.
    @ViewBuilder
    private func table(_ headers: [String], _ rows: [[String]]) -> some View {
        if headers.count == 2, rows.allSatisfy({ $0.count == 2 }) {
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: PortalSpacing.xxs))
                : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: PortalSpacing.md))
            VStack(spacing: 0) {
                ForEach(rows.indices, id: \.self) { index in
                    layout {
                        words(rows[index][0], .subheadline, PortalTheme.ink2)
                            .frame(width: typeSize.isAccessibilitySize ? nil : 104)
                        words(rows[index][1], .subheadline)
                    }
                    .padding(.vertical, 10)
                    .overlay(alignment: .top) { if index > 0 { PortalHairline() } }
                    .accessibilityElement(children: .combine)
                }
            }
        } else {
            ScrollView(.horizontal) {
                Grid(alignment: .topLeading, horizontalSpacing: PortalSpacing.lg, verticalSpacing: PortalSpacing.sm) {
                    ForEach(Array(([headers] + rows).enumerated()), id: \.offset) { index, row in
                        GridRow {
                            ForEach(row.indices, id: \.self) { column in
                                words(row[column], .subheadline, weight: index == 0 ? .semibold : .regular).frame(maxWidth: 240)
                            }
                        }
                    }
                }
            }
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        }
    }
}
