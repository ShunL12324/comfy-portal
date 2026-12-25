import SwiftUI

/// The models of the server that fit an input.
struct ModelPickerSheet: View {
    let request: ModelPickerRequest?
    let currentValue: String
    let schema: NodeInputSchema?
    let connection: ServerConnection?
    let onSelect: (String) -> Void
    let onClose: () -> Void

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .sheet(item: Binding(get: { request }, set: { if $0 == nil { onClose() } })) { target in
                ModelBrowser(request: target, currentValue: currentValue, schema: schema, connection: connection, onClose: onClose) { value in
                    onSelect(value)
                    onClose()
                }
            }
    }
}

private struct ModelBrowser: View {
    @EnvironmentObject private var store: AppStore
    let request: ModelPickerRequest
    let currentValue: String
    let schema: NodeInputSchema?
    let connection: ServerConnection?
    let onClose: () -> Void
    let onSelect: (String) -> Void

    var body: some View {
        let updated = connection.flatMap { store.objectInfoByConnection[$0.id] }.flatMap(request.schema(in:))
        let scanned = connection.flatMap { store.serverModelsByConnection[$0.id] } ?? []
        ModelList(
            descriptor: request.descriptor,
            models: NodeModelCatalog(descriptor: request.descriptor, options: (updated ?? schema)?.options ?? [], scanned: scanned),
            connection: connection, currentValue: currentValue, onClose: onClose, onSelect: onSelect
        )
    }
}

/// Searching, or looking at a picture, does not read the whole catalogue again.
private struct ModelList: View {
    @EnvironmentObject private var store: AppStore
    let descriptor: NodeModelInputDescriptor
    let models: NodeModelCatalog
    let connection: ServerConnection?
    let currentValue: String
    let onClose: () -> Void
    let onSelect: (String) -> Void

    @State private var search = ""
    @State private var preview: String?
    @State private var isRefreshing = false
    @State private var hasFailed = false
    /// Until the first look has ended there is nothing to say about what is missing.
    @State private var hasLooked = false
    @State private var refreshID = 0

    var body: some View {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        NavigationStack {
            list(models.matches(query), query: query)
                .modifier(PortalOptionalSearch(isEnabled: true, text: $search, prompt: "Search \(descriptor.searchNoun)"))
                .portalPage(descriptor.title, keepsHeight: true)
                .toolbar { toolbar }
                .navigationDestination(item: $preview) { name in
                    ModelPreviewPage(name: name, url: url(of: name)) { onSelect(name) }
                }
        }
        .portalSheet(.large)
        .task(id: refreshID) {
            if refreshID > 0 || models.entries.isEmpty { await refresh(force: refreshID > 0) }
            hasLooked = true
        }
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        if connection != nil {
            ToolbarItem(placement: .topBarLeading) {
                Button { refreshID += 1 } label: {
                    if isRefreshing {
                        ProgressView().controlSize(.small)
                    } else {
                        PortalLabel("Refresh \(descriptor.searchNoun)", glyph: .refresh)
                    }
                }
                .tint(PortalTheme.ink)
                .disabled(isRefreshing)
                .accessibilityIdentifier("model.picker.refresh")
            }
        }
        PortalSheetClose(action: onClose)
    }

    private func list(_ matches: [String], query: String) -> some View {
        let isNew = !query.isEmpty && !matches.contains { $0.caseInsensitiveCompare(query) == .orderedSame }
        return ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if hasFailed && !models.values.isEmpty {
                        PortalNote(text: "Couldn’t refresh. These are the last known models.", glyph: .alert)
                    }
                    ForEach(Array(matches.enumerated()), id: \.element) { index, value in
                        row(value, query: query, hasLine: index > 0).id(value)
                    }
                    if isNew {
                        Button { onSelect(query) } label: {
                            PortalListRow(glyph: .plus, title: "Use “\(query)”", detail: "Custom model name", hasLine: !matches.isEmpty) { EmptyView() }
                        }
                        .buttonStyle(PortalRowHighlightStyle())
                        .accessibilityIdentifier("model.picker.custom")
                    }
                }
                .padding(.bottom, matches.isEmpty && !isNew ? 0 : PortalSpacing.lg)
            }
            .overlay { if matches.isEmpty && !isNew { empty } }
            .refreshable { await refresh(force: true) }
            .onAppear {
                if let index = matches.firstIndex(of: currentValue), index > 4 { proxy.scrollTo(currentValue, anchor: .center) }
            }
        }
    }

    @ViewBuilder
    private var empty: some View {
        if isRefreshing || !hasLooked {
            PortalEmptyState(icon: .model, title: "Loading \(descriptor.searchNoun)…", isSpinning: true)
        } else if hasFailed {
            PortalEmptyState(icon: .wifiOff, title: "Models unavailable", message: "Check the server connection or enter a model name.")
        } else {
            PortalEmptyState(icon: .model, title: "No \(descriptor.searchNoun) found", message: "Refresh the list or enter a model name.")
        }
    }

    // MARK: Rows

    private func url(of name: String) -> URL? {
        guard let entry = models.entries[name], let connection else { return nil }
        return store.modelPreviewURL(for: entry, connectionId: connection.id)
    }

    private func row(_ value: String, query: String, hasLine: Bool) -> some View {
        let isNone = models.emptyValue == value
        let isSelected = value == currentValue || (isNone && NodeModelHelpers.isNoneModelValue(currentValue))
        let split = NodeModelHelpers.splitModelLabel(value), format = (split.label as NSString).pathExtension.uppercased()
        let detail = [split.folderDescription, models.mixedFormats && !format.isEmpty ? format : nil].compactMap { $0 }.joined(separator: " · ")
        return Button { onSelect(value) } label: {
            PortalListRow(
                title: isNone ? "None" : NodeModelHelpers.displayStem(split.label), detail: isNone ? nil : detail,
                query: query, hasLine: hasLine, size: .file
            ) {
                NodeModelThumb(entry: isNone ? nil : models.entries[value], isLora: descriptor.folders == ["loras"], connection: connection)
            } trailing: {
                PortalListCheck(isOn: isSelected)
            }
        }
        .buttonStyle(PortalRowHighlightStyle())
        .accessibilityLabel(isNone ? "None" : value)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityIdentifier("model.option.select.\(value)")
        .overlay(alignment: .leading) { if !isNone, url(of: value) != nil { opener(value, name: split.label) } }
    }

    /// The picture itself opens large, the rest of the row picks the model.
    private func opener(_ value: String, name: String) -> some View {
        Button {
            PortalKeyboardHelper.dismiss()
            preview = value
        } label: {
            Color.clear
                .frame(width: PortalSpacing.xl + PortalThumbSize.file.width, height: PortalThumbSize.file.height)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Preview \(name)")
        .accessibilityIdentifier("model.option.preview.\(value)")
    }

    private func refresh(force: Bool) async {
        guard let connection, !isRefreshing else { return }
        isRefreshing = true
        defer { isRefreshing = false }
        let isDone = await store.syncModels(for: connection.id, folders: descriptor.folders, refreshPreviews: force, deferPreviews: true)
        guard !Task.isCancelled else { return }
        hasFailed = !isDone
    }
}

private struct ModelPreviewPage: View {
    let name: String
    let url: URL?
    let use: () -> Void

    var body: some View {
        let split = NodeModelHelpers.splitModelLabel(name)
        ScrollView {
            VStack(alignment: .leading, spacing: PortalSpacing.lg) {
                Color.clear
                    .aspectRatio(0.88, contentMode: .fit)
                    .frame(maxWidth: .infinity, maxHeight: 540)
                    .overlay {
                        PortalAsyncFileImage(fileURL: url, maxPixelSize: PortalImageCache.Preset.cardStage, contentMode: .fit) {
                            PortalEmptyState(icon: .model, title: "Preview unavailable")
                        }
                        .clipShape(.rect(cornerRadius: PortalRadius.large, style: .continuous))
                    }
                VStack(alignment: .leading, spacing: PortalSpacing.xxs) {
                    Text(verbatim: split.label)
                        .portalFont(.headline)
                        .foregroundStyle(PortalTheme.ink)
                    if let folder = split.folderDescription {
                        Text(verbatim: folder)
                            .portalFont(.footnote)
                            .foregroundStyle(PortalTheme.ink2)
                    }
                }
                .lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
            }
            .padding(.horizontal, PortalSpacing.xl)
            .padding(.vertical, PortalSpacing.xs)
        }
        .portalPage("Model Preview") {
            PortalCommitButton(title: "Use Model", action: use).accessibilityIdentifier("model.preview.use")
        }
    }
}
