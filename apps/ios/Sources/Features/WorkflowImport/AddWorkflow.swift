import SwiftUI
import UniformTypeIdentifiers

/// Every way to add a workflow has its own line in the menu.
enum WorkflowImportEntry: Hashable, Identifiable {
    case file
    case clipboard
    case templates
    case history

    var id: Self { self }
}

/// Answers the menu: the system's file browser, or one of three sheets.
struct AddWorkflowHost: View {
    @EnvironmentObject private var store: AppStore
    @State private var reading: Task<Void, Never>?

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .sheet(item: Binding(get: { store.importEntry == .file ? nil : store.importEntry }, set: { store.importEntry = $0 })) { entry in
                switch entry {
                case .clipboard, .file: PasteWorkflowSheet()
                case .templates: StarterTemplatesSheet()
                case .history: WorkflowHistorySheet()
                }
            }
            .fileImporter(
                isPresented: Binding(get: { store.importEntry == .file }, set: { if !$0, store.importEntry == .file { store.importEntry = nil } }),
                allowedContentTypes: [.json], onCompletion: open
            )
            .onDisappear { reading?.cancel() }
    }

    private func open(_ result: Result<URL, Error>) {
        guard case .success(let url) = result else { return store.showToast("This file can’t be read. Choose it again.") }
        reading?.cancel()
        reading = Task {
            do {
                let request = try await WorkflowReading.file(url).request(in: store)
                await Self.browserClosed()
                if !Task.isCancelled { store.activeWorkflowReview = request }
            } catch {
                if !Task.isCancelled { store.showToast(WorkflowReading.message(for: error)) }
            }
        }
    }

    /// UIKit drops a sheet that is presented while the file browser is still on its way out.
    private static func browserClosed() async {
        for _ in 0..<40 {
            let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
            guard window?.rootViewController?.presentedViewController != nil else { return }
            try? await Task.sleep(for: .milliseconds(50))
        }
    }
}

/// JSON that may become a workflow. A file provider may have to download it first, so it is read and parsed
/// away from the main actor.
enum WorkflowReading {
    case file(URL)
    case text(String)

    private var label: String {
        switch self {
        case .file(let url): url.lastPathComponent
        case .text: "Clipboard"
        }
    }

    static func message(for error: Error) -> String {
        (error as? WorkflowParseError)?.localizedDescription ?? "This file can’t be read. Choose it again."
    }

    @MainActor
    func request(in store: AppStore) async throws -> WorkflowReviewRequest {
        let target = store.captureTargetSnapshot()
        let document = try await load(for: target.workspaceId)
        guard store.isTargetSnapshotValid(target) else {
            throw WorkflowParseError.unsupportedFormat("The server changed. Add the workflow again to continue.")
        }
        return WorkflowReviewRequest(
            id: UUID().uuidString, mode: .imported(sourceLabel: label), document: document, targetWorkspaceId: target.workspaceId,
            targetSnapshot: target, initialCoverWorkId: nil, initialCoverFilename: nil, initialNoCover: false
        )
    }

    private nonisolated func load(for server: String) async throws -> WorkflowDocument {
        try Task.checkCancellation()
        let data: Data, title: String
        switch self {
        case .file(let url):
            let accessed = url.startAccessingSecurityScopedResource()
            defer { if accessed { url.stopAccessingSecurityScopedResource() } }
            data = try Data(contentsOf: url)
            title = url.deletingPathExtension().lastPathComponent
        case .text(let text):
            data = Data(text.utf8)
            title = "Imported Workflow"
        }
        try Task.checkCancellation()
        return try ComfyWorkflowParser.parse(data: data, workspaceId: server, defaultTitle: title)
    }
}

// MARK: - From the clipboard

/// The system's paste button is the only thing that reads the clipboard. What it brings is read at once.
private struct PasteWorkflowSheet: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var text = ""
    @State private var isTyping = false
    @State private var failure: String?
    @State private var reading: Task<Void, Never>?
    @State private var form: WorkflowFormModel?

    private var isEmpty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        NavigationStack {
            PortalPage("Paste JSON") {
                VStack(alignment: .leading, spacing: 0) {
                    VStack(alignment: .leading, spacing: PortalSpacing.sm) {
                        PortalFormHeader(label: "Workflow in API format") {
                            PortalTextPasteButton(background: PortalTheme.sheetUIColor) { pasted in
                                text = pasted
                                read()
                            }
                            .accessibilityIdentifier("import.clipboard.paste")
                        }
                        PortalTextView(
                            text: $text, placeholder: "{ }", lineSpacing: 3, fillsEditor: true, isMono: true, isFocused: $isTyping,
                            autocapitalization: .none, autocorrection: .no, accessibilityLabel: "Workflow JSON",
                            accessibilityIdentifier: "import.clipboard.editor"
                        )
                        .frame(height: 220)
                    }
                    .modifier(PortalFormCell(hasLine: false))
                }
                .disabled(reading != nil)
            } foot: {
                VStack(alignment: .leading, spacing: 10) {
                    // Beside the button, where the keyboard does not cover it.
                    if let failure { PortalFormHint(text: failure, isError: true).accessibilityIdentifier("import.clipboard.error") }
                    PortalCommitButton(title: "Continue", phase: reading == nil ? .ready : .working("Reading"), isEnabled: !isEmpty, action: read)
                        .accessibilityIdentifier("import.clipboard.review")
                }
                .animation(PortalMotion.unfold.animation(reduceMotion), value: failure)
            }
            .toolbar { PortalSheetClose { dismiss() } }
            .navigationDestination(item: $form) { WorkflowForm(model: $0) { dismiss() } }
        }
        .portalSheet()
        .onChange(of: text) { failure = nil }
        .onChange(of: form) { old, new in if new == nil { old?.throwAway(store) } }
        .onDisappear {
            reading?.cancel()
            form?.throwAway(store)
        }
    }

    private func read() {
        guard reading == nil else { return }
        guard !isEmpty else { return failure = "Copy a workflow in API format first." }
        isTyping = false
        failure = nil
        reading = Task {
            do {
                let request = try await WorkflowReading.text(text).request(in: store)
                if !Task.isCancelled { form = WorkflowFormModel(request) }
            } catch {
                if !Task.isCancelled {
                    failure = WorkflowReading.message(for: error)
                    PortalHaptics.error()
                }
            }
            reading = nil
        }
    }
}

// MARK: - Starter templates

private struct StarterTemplatesSheet: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    /// The print shown here is the one the workflow keeps.
    @State private var ids = Dictionary(uniqueKeysWithValues: StarterTemplate.all.map { ($0.id, UUID()) })
    /// The template waiting to hear which models the server has.
    @State private var pending: String?
    @State private var adding: Task<Void, Never>?

    var body: some View {
        NavigationStack {
            PortalPage("Starter Templates") {
                ForEach(StarterTemplate.all) { template in
                    let id = ids[template.id] ?? UUID()
                    Button { add(template, id) } label: {
                        PortalListRow(title: template.title, detail: "\(template.subtitle)\n\(template.nodeCount) nodes", size: .hero) {
                            PortalLocalImage(
                                fileURL: nil, maxPixelSize: PortalImageCache.Preset.gridThumbnail, coverSeed: id.uuidString, coverKind: template.kind
                            )
                        } trailing: {
                            PortalIcon(.plus, size: .md, color: PortalTheme.ink)
                                .opacity(pending == template.id ? 0 : 1)
                                .overlay { if pending == template.id { ProgressView().controlSize(.small) } }
                        }
                    }
                    .disabled(pending != nil)
                    .buttonStyle(PortalRowHighlightStyle())
                    .accessibilityIdentifier("import.template.\(template.id)")
                }
            }
            .toolbar { PortalSheetClose { dismiss() } }
        }
        .portalSheet()
        .onDisappear { adding?.cancel() }
    }

    private func add(_ template: StarterTemplate, _ id: UUID) {
        guard pending == nil, let server = store.activeWorkspaceId else { return }
        let target = store.captureTargetSnapshot()
        pending = template.id
        adding = Task {
            do {
                let parsed = try ComfyWorkflowParser.parse(data: Data(template.json.utf8), workspaceId: server, defaultTitle: template.title)
                let schemas = await store.nodeInputs(of: store.connection(for: store.activeWorkspace), for: parsed)
                guard !Task.isCancelled else { return }
                _ = try store.commitReviewedWorkflow(
                    document: StarterTemplate.usingInstalledModels(parsed, schemas: schemas), newWorkflowID: id,
                    name: store.nextAvailableWorkflowName(base: template.title, inWorkspaceId: server),
                    targetWorkspaceId: server, targetSnapshot: target, coverImageFilename: nil, coverWorkId: nil,
                    clearCover: false, openInRunEdit: false, isCrossWorkspace: false
                ).get()
                if schemas.isEmpty { store.fillTemplateModelsLater(id.uuidString) }
                PortalHaptics.success()
            } catch {
                store.showToast(error.localizedDescription)
            }
            dismiss()
        }
    }
}
