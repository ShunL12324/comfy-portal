import SwiftUI
import UniformTypeIdentifiers

enum AssetFilename {
    /// Select only the stem of a media filename. A dot in a display label
    /// ("Sunset v1.2") is meaningful, and the suffix remains freely editable.
    static func initialSelection(_ name: String) -> Range<String.Index> {
        let whole = name.startIndex..<name.endIndex
        guard let dot = name.lastIndex(of: "."), dot > name.startIndex,
              let type = UTType(filenameExtension: String(name[name.index(after: dot)...])),
              type.conforms(to: .image) || type.conforms(to: .movie) else { return whole }
        return name.startIndex..<dot
    }

    static func failureMessage(_ error: Error) -> String {
        switch error as? ComfyAPIError {
        case .serverError(409, _): "That name conflicts with another file. Try a different name."
        case .serverError(403, _): "This server doesn’t allow you to rename the file."
        case .serverError(404, _): "This file is no longer available. Refresh Assets."
        default: error.localizedDescription
        }
    }

    static func changedName(_ draft: String, original: String) -> String? {
        let trimmed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != original else { return nil }
        return trimmed
    }
}

/// A new name for a file on the server.
struct RenameFileSheet: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let asset: ServerAssetItem
    let source: AssetsSource
    let onRename: (ServerAssetItem) -> Void
    @State private var name: String
    @State private var selection: TextSelection?
    @State private var isNaming = false
    @State private var phase = PortalCommitButton.Phase.ready
    @State private var failure: String?

    init(asset: ServerAssetItem, source: AssetsSource, onRename: @escaping (ServerAssetItem) -> Void = { _ in }) {
        self.asset = asset
        self.source = source
        self.onRename = onRename
        _name = State(initialValue: asset.displayTitle)
    }

    private var isSaving: Bool { phase != .ready }
    private var newName: String? { AssetFilename.changedName(name, original: asset.displayTitle) }

    /// The keyboard stays while the server answers. Without it the sheet would move twice when the answer is no.
    private var editable: Binding<String> {
        Binding(get: { name }, set: { if !isSaving { name = $0 } })
    }

    var body: some View {
        NavigationStack {
            PortalPage("Rename") {
                PortalFormField(
                    label: "File name", text: editable, placeholder: asset.displayTitle, kind: .large, hint: failure ?? asset.loaderPath,
                    isError: failure != nil, hasLine: false, focus: $isNaming, selection: $selection, identifier: "assets.rename.name",
                    onSubmit: rename
                )
            } foot: {
                PortalCommitButton(title: "Rename", phase: phase, isEnabled: newName != nil, action: rename)
                    .accessibilityIdentifier("assets.rename.apply")
            }
            .toolbar { PortalSheetClose { dismiss() } }
        }
        .portalSheet()
        .interactiveDismissDisabled(isSaving)
        .onChange(of: name) { failure = nil }
        .portalArrival {
            isNaming = true
            Task {
                await Task.yield()
                if name == asset.displayTitle { selectStem() }
            }
        }
    }

    private func selectStem() {
        selection = TextSelection(range: AssetFilename.initialSelection(name))
    }

    private func rename() {
        guard let newName, !isSaving else { return }
        phase = .working("Renaming")
        failure = nil
        Task {
            guard source.workspace(in: store) != nil else {
                failure = "The server changed. Open this file again to rename it."
                phase = .ready
                return
            }
            do {
                let updated = try await store.renameServerAsset(forWorkspaceId: source.workspaceID, assetId: asset.id, newName: newName)
                phase = .done("Renamed")
                dismiss()
                guard source.workspace(in: store) != nil else { return }
                onRename(updated)
                PortalHaptics.success()
            } catch {
                PortalHaptics.error()
                phase = .ready
                failure = AssetFilename.failureMessage(error)
                isNaming = true
                selectStem()
            }
        }
    }
}
