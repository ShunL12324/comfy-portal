import SwiftUI

/// The store hands over the newest first. Each row and each tie keeps that order when a search narrows the
/// list, also across midnight.
struct WorkflowHistoryDay: Identifiable {
    let id: Date
    var entries: [WorkflowHistoryEntry]

    static func groups(_ entries: [WorkflowHistoryEntry], calendar: Calendar) -> [Self] {
        var groups = [Self]()
        for entry in entries {
            if let day = groups.last?.id, calendar.isDate(entry.savedAt, inSameDayAs: day) {
                groups[groups.count - 1].entries.append(entry)
            } else {
                groups.append(Self(id: calendar.startOfDay(for: entry.savedAt), entries: [entry]))
            }
        }
        return groups
    }

    func title(in calendar: Calendar) -> String {
        if calendar.isDateInToday(id) { return "Today" }
        if calendar.isDateInYesterday(id) { return "Yesterday" }
        return id.formatted(date: .abbreviated, time: .omitted)
    }
}

/// Every workflow there ever was, on any server. One tap brings one back to the server in use.
struct WorkflowHistoryPage: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.calendar) private var calendar
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let onInspect: (WorkflowDocument) -> Void
    @State private var query = ""
    /// What was brought back while the page is open, with the copy it became.
    @State private var restored: [String: String] = [:]

    var body: some View {
        let snapshot = store.cachedWorkflowHistorySnapshot()
        let copies = Set(restored.values)
        let all = snapshot.entries.filter { restored[$0.id] != nil || !copies.contains($0.workflow.id) }
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let found = term.isEmpty ? all : all.filter { snapshot.searchHaystackById[$0.id]?.contains(term) == true }
        List {
            ForEach(WorkflowHistoryDay.groups(found, calendar: calendar)) { day in
                PortalListHeader(title: day.title(in: calendar), isFirst: day.entries.first?.id == found.first?.id).portalPlainRow()
                ForEach(day.entries) { entry in row(entry).portalPlainRow() }
            }
        }
        .portalPlainList()
        .animation(PortalMotion.unfold.animation(reduceMotion), value: found.map(\.id))
        .overlay {
            if found.isEmpty {
                PortalEmptyState(
                    icon: all.isEmpty ? .history : .search, title: all.isEmpty ? "No workflow history" : "No matches",
                    message: all.isEmpty ? "Workflows you add or edit appear here." : "Try a workflow or server name."
                )
            }
        }
        .modifier(PortalOptionalSearch(isEnabled: !all.isEmpty, text: $query, prompt: "Workflow or server"))
        .portalPage("Workflow History", keepsHeight: true)
    }

    private func row(_ entry: WorkflowHistoryEntry) -> some View {
        let place = entry.connectedWorkspaceNames.isEmpty ? entry.sourceWorkspaceName : entry.connectedWorkspaceNames.joined(separator: ", ")
        return Button { onInspect(entry.workflow) } label: {
            PortalListRow(
                title: entry.workflow.title, detail: [place, entry.nodeCountText].filter { !$0.isEmpty }.joined(separator: " · "), query: query
            ) {
                PortalLocalImage(
                    fileURL: store.latestCoverURL(for: entry.workflow), maxPixelSize: PortalImageCache.Preset.microThumbnail,
                    coverSeed: entry.workflow.id, coverKind: .infer(entry.workflow)
                )
            } trailing: { restore(entry) }
        }
        .buttonStyle(PortalRowHighlightStyle())
        .accessibilityHint("Shows its nodes")
        .accessibilityIdentifier("history.row.\(entry.id)")
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button { delete(entry) } label: { PortalLabel("Delete", glyph: .trash) }.tint(PortalTheme.danger)
        }
        .contextMenu {
            if canRestore(entry) { Button { bringBack(entry) } label: { PortalLabel("Restore", glyph: .restore) } }
            Button(role: .destructive) { delete(entry) } label: { PortalLabel("Delete", glyph: .trash) }
        }
    }

    /// Nothing to bring back when the server in use has it.
    private func canRestore(_ entry: WorkflowHistoryEntry) -> Bool {
        guard restored[entry.id] == nil, let server = store.activeWorkspaceId else { return false }
        return !store.workflows.contains { $0.workspaceId == server && $0.effectiveHistoryKey == entry.id }
    }

    @ViewBuilder
    private func restore(_ entry: WorkflowHistoryEntry) -> some View {
        if restored[entry.id] != nil {
            PortalIcon(.check, size: .sm, color: PortalTheme.ink2).transition(.opacity).accessibilityLabel("Restored")
        } else if canRestore(entry) {
            Button { bringBack(entry) } label: { PortalButtonFace(title: "Restore", variant: .secondary, size: .small) }
                .buttonStyle(PortalPressStyle(scale: 1.05))
                .accessibilityIdentifier("history.restore.\(entry.id)")
        }
    }

    private func bringBack(_ entry: WorkflowHistoryEntry) {
        PortalKeyboardHelper.dismiss()
        guard let workflow = store.restoreWorkflowFromHistory(entry.id) else { return }
        PortalHaptics.success()
        withAnimation(PortalMotion.swap.animation(reduceMotion)) { restored[entry.id] = workflow.id }
    }

    private func delete(_ entry: WorkflowHistoryEntry) {
        PortalHaptics.impact(.light)
        store.deleteWorkflowFromHistory(entry.id)
    }
}

/// The history on its own sheet, from the menu that adds workflows.
struct WorkflowHistorySheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var path: [WorkflowDocument] = []

    var body: some View {
        NavigationStack(path: $path) {
            WorkflowHistoryPage { path.append($0) }
                .toolbar { PortalSheetClose { dismiss() } }
                .navigationDestination(for: WorkflowDocument.self) { SavedNodesPage(document: $0) }
        }
        .portalSheet(.large)
    }
}
