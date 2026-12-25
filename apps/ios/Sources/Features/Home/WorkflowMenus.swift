import SwiftUI

/// Everything one can do with a workflow: the cover's button, a held row and the More menu on Run.
struct WorkflowMenuItems: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let workflow: WorkflowDocument

    var body: some View {
        Section {
            Button {
                PortalHaptics.selection()
                withAnimation(PortalMotion.unfold.animation(reduceMotion)) {
                    store.toggleWorkflowFavorite(workflow.id)
                }
            } label: {
                PortalLabel(workflow.isFavorite ? "Unpin" : "Pin to Top", glyph: workflow.isFavorite ? .pinOff : .pin)
            }
            Button {
                store.presentEditWorkflowReview(workflowId: workflow.id)
            } label: {
                PortalLabel("Edit Name & Cover", glyph: .edit)
            }
            Button {
                store.duplicateWorkflow(workflow.id)
            } label: {
                PortalLabel("Duplicate", glyph: .duplicate)
            }
            if !workflow.isHidden {
                Button {
                    PortalHaptics.selection()
                    withAnimation(PortalMotion.unfold.animation(reduceMotion)) { store.hideWorkflow(workflow.id) }
                } label: {
                    PortalLabel("Hide", glyph: .eyeOff)
                }
            }
        }
        if workflow.source == .server, let sync = workflow.serverSync, sync.incoming != nil || sync.sourceMissing {
            Section {
                if sync.incoming != nil && !sync.sourceMissing {
                    Button {
                        store.applyServerWorkflowUpdate(workflowId: workflow.id, keepLocalCopy: false)
                    } label: {
                        PortalLabel("Apply Server Update", glyph: .refresh)
                    }
                    Button {
                        store.applyServerWorkflowUpdate(workflowId: workflow.id, keepLocalCopy: true)
                    } label: {
                        PortalLabel("Update and Keep Local Copy", glyph: .duplicate)
                    }
                }
                Button {
                    store.keepServerWorkflowAsImported(workflowId: workflow.id)
                } label: {
                    PortalLabel("Keep as Local Workflow", glyph: .fileJson)
                }
            }
        }
        Section {
            Button(role: .destructive) {
                PortalHaptics.selection()
                withAnimation(PortalMotion.unfold.animation(reduceMotion)) { store.deleteWorkflow(workflow.id) }
            } label: {
                PortalLabel("Delete Workflow", glyph: .trash)
            }
        }
    }
}

/// Every way to bring a workflow in. Each line opens its own step.
struct WorkflowAddMenu: View {
    @EnvironmentObject private var store: AppStore

    var body: some View {
        Section {
            item("Choose JSON File", .fileJson, .file)
            item("Paste JSON", .paste, .clipboard)
        }
        Section {
            item("Starter Templates", .grid, .templates)
            item("Workflow History", .history, .history)
            Button {
                guard let id = store.activeWorkspaceId else { return }
                Task { await store.syncWorkflowsOnRequest(for: id) }
            } label: {
                PortalLabel("Sync from Server", glyph: .refresh)
            }
            .disabled(store.activeWorkspaceId.map { store.serverSyncStatus(for: $0).isSyncing } ?? true)
        }
    }

    private func item(_ title: String, _ glyph: PortalGlyph, _ entry: WorkflowImportEntry) -> some View {
        Button {
            PortalKeyboardHelper.dismiss()
            store.importEntry = entry
        } label: {
            PortalLabel(title, glyph: glyph)
        }
    }
}
