import SwiftUI

/// Everything taken off the Workflows page. One tap brings an item back.
struct HiddenWorkflowsSheet: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let workspaceId: String

    var body: some View {
        let hidden = store.workflows(in: workspaceId, includeHidden: true).filter(\.isHidden)
        let files = store.hiddenServerOnlyFilenames(in: workspaceId)
        NavigationStack {
            List {
                ForEach(hidden) { workflow in
                    row(workflow).portalPlainRow()
                }
                ForEach(files, id: \.self) { filename in
                    file(filename).portalPlainRow()
                }
            }
            .portalPlainList()
            .animation(PortalMotion.unfold.animation(reduceMotion), value: hidden.map(\.id) + files)
            .overlay {
                if hidden.isEmpty && files.isEmpty { PortalEmptyState(icon: .eyeOff, title: "Nothing is hidden") }
            }
            .portalPage("Hidden Workflows")
            .toolbar { PortalSheetClose(identifier: "hidden.close") { dismiss() } }
        }
        .portalSheet()
    }

    private func row(_ workflow: WorkflowDocument) -> some View {
        Button {
            PortalHaptics.selection()
            store.toggleWorkflowHidden(workflow.id)
        } label: {
            PortalListRow(title: workflow.title, detail: workflow.listSubtitle) {
                PortalLocalImage(
                    fileURL: store.latestCoverURL(for: workflow), maxPixelSize: PortalImageCache.Preset.microThumbnail,
                    coverSeed: workflow.id, coverKind: .infer(workflow)
                )
            } trailing: {
                PortalButtonFace(title: "Unhide", variant: .secondary, size: .small)
            }
        }
        .buttonStyle(PortalRowHighlightStyle())
        .accessibilityIdentifier("workflows.unhide.\(workflow.id)")
    }

    /// A file on the server that never became a workflow here has no picture, only its folder.
    private func file(_ filename: String) -> some View {
        let folder = filename.lastIndex { $0 == "/" || $0 == "\\" }.map { String(filename[..<$0]) }
        return Button {
            PortalHaptics.selection()
            store.restoreHiddenServerWorkflow(workspaceId: workspaceId, filename: filename)
        } label: {
            PortalListRow(title: AppStore.workflowTitleFromServerFilename(filename), detail: folder ?? "On the server") {
                PortalIcon(.server, size: .md, color: PortalTheme.ink2)
            } trailing: {
                PortalButtonFace(title: "Unhide", variant: .secondary, size: .small)
            }
        }
        .buttonStyle(PortalRowHighlightStyle())
    }
}
