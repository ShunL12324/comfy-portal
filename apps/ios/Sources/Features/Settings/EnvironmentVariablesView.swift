import SwiftUI

/// Names and values kept in Keychain, for downloads and for the agent. The list shows names only.
struct EnvironmentVariablesView: View {
    @EnvironmentObject private var store: AppStore
    @State private var names: [String] = []
    @State private var state = State.loading

    private enum State { case loading, ready, unreadable }

    var body: some View {
        PortalPage("Environment Variables") {
            switch state {
            case .loading:
                Color.clear.frame(height: 58)
            case .unreadable:
                PortalFormProblem(message: "Couldn’t read Keychain. Unlock this device and try again.") {
                    PortalTextAction(title: "Try Again", action: reload)
                }
            case .ready:
                if names.isEmpty {
                    PortalInfoRow(
                        glyph: .variable, title: "No variables", text: "Save a token or setting by giving it a name and a value."
                    )
                }
                ForEach(names, id: \.self) { name in
                    NavigationLink(value: SettingsView.Destination.variable(name)) { row(name) }
                        .buttonStyle(PortalRowHighlightStyle())
                        .accessibilityIdentifier("env.row.\(name)")
                }
                PortalNote(
                    text: "Values stay in Keychain on this device. For model downloads, use HF_TOKEN for Hugging Face or CIVITAI_API_TOKEN for Civitai.",
                    glyph: .shield
                )
            }
        } foot: {
            if state == .ready {
                NavigationLink(value: SettingsView.Destination.variable(nil)) {
                    PortalButtonFace(title: "Add Variable", icon: .plus, variant: .glass, fillsWidth: true)
                }
                .buttonStyle(PortalPressStyle(scale: 0.97))
                .accessibilityIdentifier("env.add")
            }
        }
        .onAppear(perform: reload)
        // Undo brings a name back while the page is open.
        .onChange(of: store.toast) { if state == .ready { reload() } }
    }

    private func row(_ name: String) -> some View {
        HStack(spacing: PortalSpacing.sm) {
            PortalMatchText(text: name, query: "", wrapsFilename: true)
                .portalFont(.mono, weight: .medium)
                .foregroundStyle(PortalTheme.ink)
                .lineSpacing(3)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            PortalListChevron()
        }
        .padding(.vertical, 11)
        .padding(.horizontal, PortalSpacing.xl)
        .frame(minHeight: 54)
        .overlay(alignment: .top) { if name != names.first { PortalHairline().padding(.horizontal, PortalSpacing.xl) } }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name)
    }

    private func reload() {
        do {
            names = try store.environmentVariables.names()
            state = .ready
        } catch {
            names = []
            state = .unreadable
        }
    }
}

/// What is typed here lives only on this page. A saved value never fills the field: left empty it stays as it
/// is, so a new name needs no new value.
struct EnvironmentVariableForm: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let original: String?
    let onDone: () -> Void

    @State private var isLoaded = false
    @State private var existing: [String] = []
    @State private var name = ""
    @State private var value = ""
    @State private var shown: String?
    @State private var focus: Field?
    @State private var check: Task<Void, Never>?
    @State private var testing = PortalCommitButton.Phase.ready
    @State private var failure: String?

    private enum Field { case name, value }

    private var draft: String { value.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var service: ExternalKeyService? { ExternalKeyService.downloadService(forEnvironmentName: name) }

    private var issue: String? {
        guard !name.isEmpty else { return nil }
        if !PortalEnvironmentVariables.isValidName(name) { return EnvironmentVariableError.invalidName.errorDescription }
        if name != original, existing.contains(name) { return EnvironmentVariableError.duplicateName(name).errorDescription }
        return nil
    }

    private var canSave: Bool {
        guard !name.isEmpty, issue == nil else { return false }
        return !draft.isEmpty || (original != nil && name != original)
    }

    var body: some View {
        PortalPage(original == nil ? "New Variable" : "Edit Variable") {
            VStack(alignment: .leading, spacing: 0) {
                PortalFormField(
                    label: "Name", text: $name, placeholder: "API_TOKEN", kind: .code,
                    hint: issue ?? service.map { "Portal uses this for \($0.rawValue) downloads." }, isError: issue != nil,
                    keyboard: .asciiCapable, submitLabel: .next, hasLine: false, focus: focused(.name), identifier: "env.name",
                    onSubmit: { focus = .value }
                )
                PortalFormField(
                    label: "Value", text: $value, placeholder: original == nil ? "Paste or type a value" : "New value", kind: .secret,
                    hint: original == nil ? nil : "Leave blank to keep the saved value.", focus: focused(.value), identifier: "env.value"
                )
                if original != nil { saved }
                if let failure { PortalFormProblem(message: failure) }
                if original != nil {
                    PortalFormRemoval(title: "Delete Variable", action: delete).accessibilityIdentifier("env.delete")
                }
            }
            .animation(PortalMotion.unfold.animation(reduceMotion), value: failure)
        } foot: {
            HStack(spacing: 10) {
                if service != nil {
                    PortalCommitButton(
                        title: "Test", variant: .secondary, phase: testing, isEnabled: issue == nil && (!draft.isEmpty || original != nil),
                        action: test
                    )
                    .accessibilityIdentifier("env.test")
                }
                PortalCommitButton(title: "Save", isEnabled: canSave, action: save).accessibilityIdentifier("env.save")
            }
            .animation(PortalMotion.unfold.animation(reduceMotion), value: service == nil)
        }
        .onChange(of: name) { _, raw in
            let normal = PortalEnvironmentVariables.normalizedName(raw)
            if normal != raw { name = normal }
            stopTest()
        }
        .onChange(of: value) { stopTest() }
        .onChange(of: scenePhase) { _, phase in if phase != .active { shown = nil } }
        .onAppear(perform: load)
        .onDisappear {
            stopTest()
            shown = nil
        }
    }

    /// The value that is kept, masked until it is asked for.
    private var saved: some View {
        VStack(alignment: .leading, spacing: 2) {
            PortalFormHeader(label: "Saved Value") {
                PortalTextAction(title: shown == nil ? "Show" : "Hide", action: toggle).accessibilityIdentifier("env.reveal")
            }
            Text(verbatim: shown ?? String(repeating: "•", count: 10))
                .portalFont(.mono)
                .foregroundStyle(shown == nil ? PortalTheme.ink3 : PortalTheme.ink)
                .lineSpacing(3)
                .privacySensitive()
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
                .accessibilityLabel(shown ?? "Hidden")
        }
        .modifier(PortalFormCell())
    }

    private func focused(_ field: Field) -> Binding<Bool> {
        Binding(get: { focus == field }, set: { isOn in
            if isOn { focus = field } else if focus == field { focus = nil }
        })
    }

    private func load() {
        guard !isLoaded else { return }
        isLoaded = true
        name = original ?? ""
        existing = (try? store.environmentVariables.names()) ?? []
    }

    private func toggle() {
        if shown != nil {
            shown = nil
        } else if let original, let value = store.environmentVariables.value(original) {
            shown = value
        } else {
            failure = "Couldn’t read this value from Keychain."
        }
    }

    private func save() {
        guard canSave else { return }
        stopTest()
        do {
            try store.saveEnvironmentVariable(name: name, value: draft, replacing: original)
            PortalSecretField.forgetAll()
            onDone()
        } catch let error as EnvironmentVariableError {
            failure = error.errorDescription
        } catch {
            failure = SecretRedactor.sanitizeErrorMessage(error.localizedDescription, fallback: "Couldn’t save this variable.")
        }
    }

    private func delete() {
        guard let original else { return }
        stopTest()
        if store.deleteEnvironmentVariable(original) {
            onDone()
        } else {
            failure = "Couldn’t confirm removal from Keychain. Try again."
        }
    }

    private func stopTest() {
        check?.cancel()
        check = nil
        testing = .ready
        failure = nil
    }

    private func test() {
        guard check == nil, service != nil, !draft.isEmpty || original != nil else { return }
        PortalKeyboardHelper.dismiss()
        stopTest()
        let submitted = draft, submittedName = name
        testing = .working("Testing")
        check = Task {
            do {
                _ = try await store.testModelHostKey(name: submittedName, draft: submitted, saved: original)
                guard !Task.isCancelled else { return }
                PortalHaptics.success()
                testing = .done("Passed")
                try? await Task.sleep(for: .seconds(2.2))
                guard !Task.isCancelled else { return }
                testing = .ready
            } catch {
                guard !Task.isCancelled else { return }
                testing = .ready
                failure = SecretRedactor.sanitizeErrorMessage(error.localizedDescription, fallback: "Couldn’t check this value.")
                PortalHaptics.error()
            }
            check = nil
        }
    }
}
