import SwiftUI

enum ServerFormResult {
    /// The server was added, or the address belonged to one that is there already. It is in use now.
    case inUse
    case saved
    case removed
}

/// What a server that wants a token says about the one it got. That holds for this token only: nobody has asked yet
/// about what is typed after it.
enum ServerTokenAnswer {
    case needed
    case refused

    init?(sent: String?, typed: String) {
        guard typed.trimmingCharacters(in: .whitespacesAndNewlines) == sent ?? "" else { return nil }
        self = sent == nil ? .needed : .refused
    }
}

/// Adds a server or changes one. Nothing is kept before the server has answered. A saved token is never shown.
struct ServerForm: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let workspaceID: String?
    let onDone: (ServerFormResult) -> Void

    private enum Field { case address, name, token }
    private enum TokenDraft { case untouched, typing, removing }

    @State private var isLoaded = false
    @State private var original: ServerConnection?
    @State private var address = ""
    @State private var name = ""
    @State private var token = ""
    @State private var tokenDraft = TokenDraft.untouched
    @State private var tokenStatus: ServerTokenStatus?
    @State private var phase = PortalCommitButton.Phase.ready
    /// The name the server gets. Held from the button on: once the server is added, the next one would be suggested.
    @State private var suggestion: String?
    @State private var submission: Task<Void, Never>?
    @State private var failure: (any Error)?
    /// The token that was typed for the request that failed.
    @State private var sentToken: String?
    @State private var focus: Field?

    private var isEditing: Bool { workspaceID != nil }
    private var trimmed: String { address.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var isValid: Bool { ServerConnection.parseHostInputWithSchemeInfo(trimmed) != nil }
    private var hasNewAddress: Bool { original.map { !$0.matchesAddress(trimmed) } ?? false }
    /// Not looked for once the button is pressed: the server that is being added would be its own twin.
    private var twin: Workspace? { phase == .ready ? store.workspace(atAddress: trimmed, excluding: workspaceID) : nil }
    private var suggestedName: String { isValid ? store.suggestedServerName(for: trimmed, excluding: workspaceID) : "Optional" }
    private var hasSavedToken: Bool { original?.hasToken == true && !hasNewAddress }
    private var isTokenWanted: Bool { failure as? ComfyAPIError == .unauthorized }
    /// It stands at the field, as long as that is open.
    private var tokenAnswer: ServerTokenAnswer? {
        isTokenWanted && tokenDraft == .typing ? ServerTokenAnswer(sent: sentToken, typed: token) : nil
    }

    var body: some View {
        let twin = twin
        PortalPage(isEditing ? "Edit Server" : "Add Server") {
            VStack(alignment: .leading, spacing: 0) {
                addressField(twin)
                if twin == nil {
                    PortalFormField(
                        label: "Name", text: $name, placeholder: suggestion ?? suggestedName,
                        capitalization: .words, focus: focused(.name), identifier: "connect.name"
                    )
                    tokenCell
                }
                if hasProblem, let failure { problem(failure) }
                if let workspaceID, twin == nil {
                    PortalFormRemoval(title: "Remove Server") { remove(workspaceID) }
                        .accessibilityIdentifier("connect.remove")
                }
            }
            // Also while the sheet leaves: a field that can be used again takes the keyboard back.
            .disabled(phase != .ready)
            .animation(PortalMotion.unfold.animation(reduceMotion), value: layoutKey)
        } foot: {
            PortalCommitButton(title: buttonTitle(twin), phase: phase, isEnabled: isValid && (!isEditing || twin == nil)) { submit() }
                .accessibilityIdentifier("connect.submit")
        }
        .interactiveDismissDisabled(submission != nil)
        .onAppear(perform: load)
        .onDisappear { submission?.cancel() }
    }

    /// What makes the form longer or shorter.
    private var layoutKey: [Bool] { [twin == nil, tokenDraft == .typing, tokenDraft == .removing, hasProblem] }

    private func load() {
        guard !isLoaded else { return }
        isLoaded = true
        guard let workspace = store.workspaces.first(where: { $0.id == workspaceID }) else { return }
        original = store.connection(for: workspace)
        name = workspace.name
        address = original?.addressForEditing ?? ""
        if let original, original.hasToken { tokenStatus = ServerTokenStatus(connection: original, store: store) }
    }

    private func focused(_ field: Field) -> Binding<Bool> {
        Binding(get: { focus == field }, set: { isOn in
            if isOn { focus = field } else if focus == field { focus = nil }
        })
    }

    private func buttonTitle(_ twin: Workspace?) -> String {
        if isEditing { return "Save" }
        if twin != nil { return "Switch" }
        // With a token it is another request, not the same one again.
        return failure == nil || isTokenWanted ? "Add" : "Retry"
    }

    // MARK: Address

    private func addressField(_ twin: Workspace?) -> some View {
        let isWrong = !trimmed.isEmpty && !isValid && focus != .address
        var hint = isEditing ? nil : "Enter a host and port or a full URL."
        if isWrong {
            hint = "Check the host and port (1–65535), for example studio.local:8188."
        } else if let twin {
            hint = isEditing
                ? AppStore.ServerEditError.duplicate(twin.name).localizedDescription : "Already added as “\(twin.name)”. Switch to use this server."
        } else if hasNewAddress {
            hint = "Runs will use this address. The new server needs the same models and files."
        }
        return PortalFormField(
            label: "ComfyUI Address", text: $address, placeholder: "studio.local:8188", kind: .large, hint: hint,
            isError: isWrong || (isEditing && twin != nil), keyboard: .URL, contentType: .URL,
            submitLabel: twin == nil ? .next : .done, hasLine: false, focus: focused(.address), identifier: "connect.host",
            onSubmit: { focus = isValid && twin == nil ? .name : nil }
        ) {
            PortalTextPasteButton(background: PortalTheme.sheetUIColor) { pasted in
                let value = pasted.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !value.isEmpty else { return }
                address = value
                PortalHaptics.selection()
            }
            .accessibilityLabel("Paste address")
            .accessibilityIdentifier("connect.paste")
        }
        .onChange(of: address) {
            guard isLoaded else { return }
            // A token was typed for the address that stood here.
            token = ""
            tokenDraft = .untouched
            failure = nil
        }
    }

    // MARK: Token

    private var tokenCell: some View {
        VStack(alignment: .leading, spacing: 2) {
            PortalFormHeader(label: "Server Token") {
                ZStack(alignment: .trailing) {
                    PortalTextAction(title: tokenAction, action: toggleToken)
                        .accessibilityIdentifier("connect.addToken")
                        .portalWords(tokenAction, reduceMotion)
                }
            }
            if tokenDraft == .typing {
                VStack(alignment: .leading, spacing: 2) {
                    PortalFormInput(
                        label: "Server Token", text: $token, placeholder: "Bearer token", kind: .secret, keyboard: .default, contentType: nil,
                        capitalization: .never, submitLabel: .done, focused: focused(.token), identifier: "connect.token", onSubmit: nil
                    )
                    PortalFormHint(text: tokenHint, isError: tokenAnswer == .refused, isAsking: tokenAnswer == .needed)
                        .animation(PortalMotion.swap.animation(reduceMotion), value: tokenHint)
                    if hasSavedToken {
                        PortalTextAction(title: tokenStatus == .missing ? "Clear Token Warning" : "Remove Saved Token", isDestructive: true) {
                            token = ""
                            tokenDraft = .removing
                        }
                        .accessibilityIdentifier("connect.removeToken")
                    }
                }
                .transition(PortalFieldReveal())
                .task {
                    // It is open by then. The keyboard holds everything up for a moment when it is asked for.
                    try? await Task.sleep(for: .milliseconds(340))
                    if !Task.isCancelled { focus = .token }
                }
            } else {
                tokenState.transition(PortalFieldReveal())
            }
        }
        .modifier(PortalFormCell())
    }

    private var tokenHint: String {
        switch tokenAnswer {
        case .needed: "This server needs a token."
        case .refused: "The server doesn’t accept this token."
        case nil: "The token will be saved in Keychain on this device."
        }
    }

    @ViewBuilder
    private var tokenState: some View {
        if tokenDraft == .removing {
            PortalFormHint(text: tokenStatus == .missing ? "The warning will be cleared when you save." : "The token will be removed when you save.")
        } else if original?.hasToken == true && hasNewAddress {
            PortalFormHint(text: "The saved token won’t be sent to this address.")
        } else {
            switch tokenStatus {
            case .saved:
                Text("Saved")
                    .portalFont(.headline, weight: .medium)
                    .foregroundStyle(PortalTheme.ink)
                    .frame(minHeight: 34)
            case .missing: PortalFormHint(text: "The token is missing from Keychain.", isError: true)
            case .unavailable(let reason): PortalFormHint(text: reason, isError: true)
            case nil: PortalFormHint(text: "For servers that require a bearer token.")
            }
        }
    }

    private var tokenAction: String {
        switch tokenDraft {
        case .typing: "Cancel"
        case .removing: "Undo"
        case .untouched: hasSavedToken && tokenStatus != .missing ? "Replace" : "Add"
        }
    }

    private func toggleToken() {
        token = ""
        if focus == .token { focus = nil }
        tokenDraft = tokenDraft == .untouched ? .typing : .untouched
    }

    // MARK: Saving

    /// At the end of the form. While the field for the token is open, only the way out for a refused one is left here,
    /// and it makes room for the keyboard.
    private var hasProblem: Bool {
        guard isTokenWanted, tokenDraft == .typing else { return failure != nil }
        return tokenAnswer == .refused && focus != .token
    }

    @ViewBuilder
    private func problem(_ error: any Error) -> some View {
        if tokenAnswer == .refused {
            saveOffline(.unauthorized).modifier(PortalFormCell())
        } else {
            PortalFormProblem(message: message(for: error)) {
                if let reason = error as? ComfyAPIError, reason != .invalidAddress {
                    if reason == .localNetworkDenied {
                        PortalTextAction(title: "Open Settings") { store.openSystemAppSettings() }
                    }
                    saveOffline(reason)
                }
            }
        }
    }

    private func saveOffline(_ reason: ComfyAPIError) -> some View {
        PortalTextAction(title: "Save Offline") { submit(offlineReason: reason) }
            .accessibilityIdentifier("connect.offline")
    }

    private func message(for error: any Error) -> String {
        guard isTokenWanted else { return error.localizedDescription }
        return tokenDraft == .untouched && hasSavedToken
            ? "The server doesn’t accept this token." : "This server needs a token. Enter it above, then try again."
    }

    private func remove(_ id: String) {
        focus = nil
        onDone(.removed)
        Task {
            // The list is back before its row leaves.
            try? await Task.sleep(for: .milliseconds(300))
            store.removeWorkspace(workspaceId: id)
        }
    }

    private func succeed(_ words: String) {
        guard !Task.isCancelled else { return }
        PortalHaptics.success()
        phase = .done(words)
    }

    private func submit(offlineReason: ComfyAPIError? = nil) {
        guard submission == nil, phase == .ready, isValid else { return }
        // Before the form is off: a field that is typed in then takes the keyboard back once the form is on again, and
        // the keyboard would lie over what went wrong.
        PortalKeyboardHelper.dismiss()
        focus = nil
        if !isEditing, let twin {
            store.switchWorkspace(to: twin.id)
            store.leaveServerForm()
            return onDone(.inUse)
        }
        failure = nil
        let typed = tokenDraft == .typing ? token.trimmingCharacters(in: .whitespacesAndNewlines) : ""
        let newToken = typed.isEmpty ? nil : typed
        suggestion = suggestedName
        phase = .working("Connecting")
        let start = ContinuousClock.now
        submission = Task {
            do {
                var added: String?
                if let workspaceID {
                    guard let original, let current = store.connections.first(where: { $0.id == original.id }),
                          current.revision == original.revision else { throw AppStore.ServerEditError.changed }
                    try await store.updateWorkspace(
                        workspaceId: workspaceID, name: name, hostInput: trimmed, newToken: newToken,
                        clearToken: tokenDraft == .removing, offlineReason: offlineReason
                    )
                } else {
                    let known = Set(store.workspaces.map(\.id))
                    let server = try await store.createWorkspace(name: name, hostInput: trimmed, token: newToken, offlineReason: offlineReason) {
                        // It is said first: the first server keeps the app busy for a moment, and nothing moves meanwhile.
                        succeed(offlineReason == nil ? "Connected" : "Saved")
                        try? await Task.sleep(for: .milliseconds(480))
                    }
                    if !known.contains(server.id) { added = server.name }
                }
                guard !Task.isCancelled else { return }
                if case .done = phase {} else { succeed(isEditing ? "Saved" : "Connected") }
                try await Task.sleep(for: .milliseconds(isEditing ? 620 : 240))
                submission = nil
                PortalSecretField.forgetAll()
                if !isEditing { store.leaveServerForm() }
                onDone(isEditing ? .saved : .inUse)
                if let added { store.showToast("Added \(added)") }
            } catch {
                // A server nearby answers at once. The keyboard has left by then, and the button could be read.
                try? await Task.sleep(until: start + .milliseconds(500), clock: .continuous)
                guard !Task.isCancelled else { return }
                submission = nil
                phase = .ready
                suggestion = nil
                failure = error
                sentToken = newToken
                // The place for the token opens where one is asked for.
                if error as? ComfyAPIError == .unauthorized, tokenDraft == .untouched, !hasSavedToken { tokenDraft = .typing }
                PortalHaptics.error()
            }
        }
    }
}

/// The form on its own, where the servers are not open.
struct ServerFormSheet: View {
    @Environment(\.dismiss) private var dismiss
    var workspaceID: String?

    var body: some View {
        NavigationStack {
            ServerForm(workspaceID: workspaceID) { _ in dismiss() }
                .toolbar { PortalSheetClose(identifier: "sheet.cancel") { dismiss() } }
        }
        .portalSheet()
    }
}
