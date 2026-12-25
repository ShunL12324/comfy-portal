import SwiftUI

// MARK: - What a tool brought back
// The receipt the model reads is plain lines. Here they become rows: models with their picture, names with their
// value, everything else as it was said.

struct AgentToolOutput {
    enum Row: Equatable {
        case model(folder: String, name: String)
        case pair(name: String, value: String)
        case text(String)
    }

    let title: String
    let rows: [Row]
    /// As they were written, for copying and searching.
    let lines: [String]
    let countLabel: String?

    init(request: AgentToolRequest) {
        var lines = (request.resultText ?? "").split(whereSeparator: \.isNewline).map(String.init)
        let readsModels = request.toolName == "server_models"
        var folder: String?, count: Int?
        // A folder comes first with its number, then what is in it.
        if readsModels, lines.count > 1, let head = Self.pair(lines[0]), let total = Int(head.value), Self.pair(lines[1]) == nil {
            (folder, count) = (head.name, total)
            lines.removeFirst()
        }
        rows = lines.map { line in
            if let folder { return .model(folder: folder, name: line) }
            guard let pair = Self.pair(line) else { return .text(line) }
            if readsModels, NodeModelHelpers.fileExtensions.contains((pair.value as NSString).pathExtension.lowercased()) {
                return .model(folder: pair.name, name: pair.value)
            }
            return pair.value.count <= 24 ? .pair(name: pair.name, value: pair.value) : .text(line)
        }
        title = folder.map { "\(request.plainTitle) · \($0)" } ?? request.plainTitle
        self.lines = lines
        countLabel = (count ?? lines.count) > 1 ? String(count ?? lines.count) : nil
    }

    private static func pair(_ line: String) -> (name: String, value: String)? {
        let parts = line.components(separatedBy: " · ")
        return parts.count == 2 && !parts[0].isEmpty && !parts[1].isEmpty ? (parts[0], parts[1]) : nil
    }

    func matches(_ words: String) -> [Int] {
        let words = words.trimmingCharacters(in: .whitespacesAndNewlines)
        return words.isEmpty ? Array(lines.indices) : lines.indices.filter { lines[$0].localizedStandardContains(words) }
    }
}

struct AgentResults: View {
    let output: AgentToolOutput
    let connectionId: String?
    @State private var showsAll = false

    private static let most = 5

    var body: some View {
        if output.rows.count == 1, case .text(let line) = output.rows[0] {
            Text(verbatim: line)
                .portalFont(.detail)
                .lineSpacing(3)
                .foregroundStyle(PortalTheme.ink2)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.leading, PortalIconSize.sm.rawValue + 9)
        } else if !output.rows.isEmpty {
            let isLong = output.rows.count > Self.most + 1
            VStack(spacing: 0) {
                ForEach(output.rows.indices.prefix(isLong ? Self.most : output.rows.count), id: \.self) { index in
                    AgentResultRow(row: output.rows[index], connectionId: connectionId)
                        .padding(.horizontal, PortalSpacing.plate)
                        .overlay(alignment: .top) { if index > 0 { PortalHairline().padding(.horizontal, PortalSpacing.plate) } }
                        .contentShape(Rectangle())
                        .agentCopyMenu(output.lines[index])
                }
                if isLong { all }
            }
            .padding(.vertical, 5)
            .portalPlate()
            .sheet(isPresented: $showsAll) { AgentResultSheet(output: output, connectionId: connectionId) }
        }
    }

    private var all: some View {
        Button {
            PortalKeyboardHelper.dismiss()
            showsAll = true
        } label: {
            HStack {
                Text("Show All \(output.rows.count)").portalFont(.subheadline, weight: .medium).foregroundStyle(PortalTheme.ink)
                Spacer(minLength: 0)
                PortalIcon(.chevronRight, size: .xs, color: PortalTheme.ink3)
            }
            .padding(.horizontal, PortalSpacing.plate)
            .frame(minHeight: 48)
            .overlay(alignment: .top) { PortalHairline().padding(.horizontal, PortalSpacing.plate) }
            .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle(scale: 1, dim: 0.6))
        .accessibilityIdentifier("agent.tool.showAll")
    }
}

private struct AgentResultRow: View {
    @EnvironmentObject private var store: AppStore
    let row: AgentToolOutput.Row
    let connectionId: String?
    var query = ""
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            switch row {
            case .model(let folder, let name): model(folder, name)
            case .pair(let name, let value):
                HStack(alignment: .firstTextBaseline, spacing: PortalSpacing.md) {
                    words(name).foregroundStyle(PortalTheme.ink).frame(maxWidth: .infinity, alignment: .leading)
                    words(value).monospacedDigit().foregroundStyle(PortalTheme.ink2).multilineTextAlignment(.trailing)
                }
                .padding(.vertical, 11)
            case .text(let line):
                words(line).foregroundStyle(PortalTheme.ink).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 11)
            }
        }
        .lineSpacing(2)
        .accessibilityElement(children: .combine)
    }

    private func words(_ text: String) -> some View {
        PortalMatchText(text: text, query: query, wrapsFilename: true)
            .portalFont(.subheadline)
            .lineLimit(typeSize.isAccessibilitySize ? nil : 3)
            .truncationMode(.middle)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func model(_ folder: String, _ name: String) -> some View {
        let entry = connectionId.flatMap { id in
            store.serverModelsByConnection[id]?.first { $0.name == name && $0.folder == folder }
        }
        let split = NodeModelHelpers.splitModelLabel(name)
        return HStack(spacing: PortalSpacing.md) {
            if !typeSize.isAccessibilitySize {
                PortalThumb(.row) {
                    NodeModelThumb(entry: entry, isLora: folder == "loras", connection: store.connections.first { $0.id == connectionId })
                }
                .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 2) {
                PortalMatchText(text: NodeModelHelpers.displayStem(split.label), query: query, wrapsFilename: true)
                    .portalFont(.subheadline, weight: .medium)
                    .foregroundStyle(PortalTheme.ink)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    .truncationMode(.middle)
                Text(verbatim: split.folderDescription.map { "\(folder) · \($0)" } ?? folder)
                    .portalFont(.footnote)
                    .foregroundStyle(PortalTheme.ink2)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, PortalSpacing.xs)
    }
}

// MARK: - All of it

private struct AgentResultSheet: View {
    @Environment(\.dismiss) private var dismiss
    let output: AgentToolOutput
    let connectionId: String?
    @State private var query = ""

    var body: some View {
        let words = query.trimmingCharacters(in: .whitespacesAndNewlines), matches = output.matches(words)
        NavigationStack {
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(matches, id: \.self) { index in
                        AgentResultRow(row: output.rows[index], connectionId: connectionId, query: words)
                            .padding(.horizontal, PortalSpacing.xl)
                            .overlay(alignment: .top) {
                                if index != matches.first { PortalHairline().padding(.horizontal, PortalSpacing.xl) }
                            }
                            .contentShape(Rectangle())
                            .agentCopyMenu(output.lines[index])
                            .accessibilityAction(named: "Copy") { UIPasteboard.general.string = output.lines[index] }
                    }
                }
                .padding(.bottom, PortalSpacing.xl)
            }
            .overlay {
                if matches.isEmpty { PortalEmptyState(icon: .search, title: "No matches", message: "Try a different search.") }
            }
            .modifier(PortalOptionalSearch(isEnabled: true, text: $query, prompt: "Search"))
            .portalPage(output.title, keepsHeight: true)
            .toolbar { PortalSheetClose(identifier: "agent.tool.close") { dismiss() } }
        }
        .portalSheet(.large)
    }
}
