import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// Focus & responder lifecycle policy for the keep-alive Workspace Agent composer.
enum AgentComposerFocusPolicy {
    /// Returns true only when the Agent section is the visible foreground screen on Home
    /// with no pushed Run / Gallery / Settings route covering it.
    static func isAgentForegroundActive(
        workspaceSection: WorkspaceSection,
        activeRoute: GlobalRoute,
        hasActiveRunSession: Bool
    ) -> Bool {
        workspaceSection == .agent && activeRoute == .home && !hasActiveRunSession
    }
}

/// The conversation with the server in use. Its composer is the Agent circle of the dock, unfolded.
struct WorkspaceAgentView: View, Equatable {
    @EnvironmentObject var store: AppStore
    let workspace: Workspace
    var isActive: Bool = true

    nonisolated static func == (a: Self, b: Self) -> Bool {
        a.workspace.matches(b.workspace) && a.isActive == b.isActive
    }

    @State private var showProviderSheet = false
    @State private var confirmRestart = false
    @State private var galleryTarget: AgentConversation?
    @State private var showPhotosPicker = false
    @State private var showCameraPicker = false
    @State private var showFileImporter = false
    @State private var attachmentTarget: String?
    @State private var chosenPhotos: [PhotosPickerItem] = []

    var body: some View {
        if let conversation = store.selectedConversation(in: workspace.id) {
            page(conversation).portalTop(top(conversation))
        } else {
            Color.clear
                .portalTop(PortalTop(leading: .queue))
                .task(id: isActive ? workspace.id : nil) {
                    guard isActive, store.activeWorkspaceId == workspace.id else { return }
                    store.ensureActiveConversation(for: workspace.id)
                }
        }
    }

    /// The title is the workflow the next message is about.
    private func top(_ conversation: AgentConversation) -> PortalTop {
        let online = store.connection(for: workspace)?.online == true
        return PortalTop(
            leading: .queue,
            title: store.automaticWorkflow(for: conversation)?.title ?? "Agent",
            subtitle: online ? workspace.name : workspace.name + " · Offline",
            action: .init(
                glyph: .chatRestart, label: "Start Over", identifier: "agent.restart",
                isEnabled: !conversation.isBlank && !store.agentLive.isWorking(conversation.id)
            ) { confirmRestart = true }
        )
    }

    private func page(_ conv: AgentConversation) -> some View {
        AgentTranscript(workspace: workspace, conversation: conv, isActive: isActive, onSetup: { showProviderSheet = true })
            .id(conv.id)
            .alert("Start Over?", isPresented: $confirmRestart) {
                Button("Start Over", role: .destructive) {
                    PortalHaptics.warning()
                    store.restartConversation(in: workspace.id)
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("This conversation with \(workspace.name) is cleared. It can't be restored.")
            }
            .onReceive(NotificationCenter.default.publisher(for: .portalAgentAttachRequested)) { notification in
                guard isActive, let request = notification.object as? AgentAttachmentRequest,
                      request.conversationID == conv.id else { return }
                attach(request.source, to: conv)
            }
            .sheet(isPresented: $showProviderSheet) {
                NavigationStack {
                    AIProviderSettingsView().toolbar { PortalSheetClose { showProviderSheet = false } }
                }
                .portalSheet()
            }
            .sheet(item: consentRequest(in: conv)) { AgentConsentSheet(request: $0) }
            .sheet(item: $galleryTarget) { target in
                LibraryPickerSheet(pendingAttachments: target.pendingAttachments) { works in
                    store.addAttachments(works.map {
                        AgentAttachment(id: UUID().uuidString, name: $0.label, localFilename: $0.localFilename, isImage: true, sourceWorkId: $0.id)
                    }, to: target.id)
                }
            }
            .photosPicker(
                isPresented: $showPhotosPicker,
                selection: $chosenPhotos,
                maxSelectionCount: max(1, AgentAttachment.limit - conv.pendingAttachments.count),
                selectionBehavior: .ordered,
                matching: .images
            )
            .onChange(of: chosenPhotos) { _, items in
                guard !items.isEmpty, let target = attachmentTarget else { return }
                chosenPhotos = []
                Task {
                    await store.importAgentAttachments(to: target, count: items.count) { index in
                        guard let data = try await items[index].loadTransferable(type: Data.self) else {
                            throw CocoaError(.fileReadCorruptFile)
                        }
                        return try await Task.detached(priority: .userInitiated) {
                            try AgentAttachmentPayload.photo(data)
                        }.value
                    }
                }
            }
            .camera(isPresented: $showCameraPicker) { image in
                guard let target = attachmentTarget else { return }
                Task {
                    await store.importAgentAttachments(to: target, count: 1) { _ in
                        try await Task.detached(priority: .userInitiated) {
                            guard let data = image.jpegData(compressionQuality: 0.88) else {
                                throw CocoaError(.fileReadCorruptFile)
                            }
                            return AgentAttachmentPayload(data: data, name: "Camera.jpg", ext: "jpg", isImage: true)
                        }.value
                    }
                }
            }
            .fileImporter(
                isPresented: $showFileImporter,
                allowedContentTypes: [.json, .plainText, .image],
                allowsMultipleSelection: true
            ) { result in
                guard let target = attachmentTarget else { return }
                switch result {
                case .success(let urls):
                    Task {
                        await store.importAgentAttachments(to: target, count: urls.count) { index in
                            try await Task.detached(priority: .userInitiated) {
                                try AgentAttachmentPayload.file(at: urls[index])
                            }.value
                        }
                    }
                case .failure(let error):
                    if (error as? CocoaError)?.code != .userCancelled { store.showToast("Couldn’t open these files") }
                }
            }
    }

    private func consentRequest(in conversation: AgentConversation) -> Binding<AgentConsentRequest?> {
        Binding(
            get: { isActive && store.agentConsentRequest?.conversationID == conversation.id ? store.agentConsentRequest : nil },
            set: { if $0 == nil { store.agentConsentRequest = nil } }
        )
    }

    private func attach(_ source: AgentAttachmentSource, to conversation: AgentConversation) {
        PortalKeyboardHelper.dismiss()
        attachmentTarget = conversation.id
        switch source {
        case .gallery: galleryTarget = conversation
        case .library: showPhotosPicker = true
        case .camera: showCameraPicker = true
        case .files: showFileImporter = true
        }
    }
}
