import SwiftUI

enum ProviderStep: Hashable { case key, model, prompt, sharing }

/// The service that answers the agent.
struct AIProviderSettingsView: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var draft = ProviderDraft()
    @State private var focus: Field?
    @State private var step: ProviderStep?
    @State private var explains = false

    private enum Field { case address, model }

    private var isConnected: Bool { store.aiProvider.isConfigured && store.activeAIConfigurationID == draft.id }

    var body: some View {
        PortalPage("AI Provider") {
            VStack(alignment: .leading, spacing: 0) {
                addressField
                formatRow
                keyRow
                modelField
                ProviderTuning(draft: draft) { open(.prompt) }
                if let failure = draft.failure { PortalFormProblem(message: failure).accessibilityIdentifier("provider.failure") }
                if isConnected {
                    sharingRow
                    PortalFormRemoval(title: "Disconnect", action: disconnect).accessibilityIdentifier("provider.disconnect")
                }
            }
            .animation(PortalMotion.unfold.animation(reduceMotion), value: draft.failure)
        } foot: {
            VStack(alignment: .leading, spacing: 10) {
                if let asked = draft.asked {
                    PortalFormHint(text: asked.message, isError: true).accessibilityIdentifier("provider.missing")
                }
                HStack(spacing: 10) {
                    PortalCommitButton(title: "Test", variant: .secondary, phase: draft.testing) {
                        PortalKeyboardHelper.dismiss()
                        draft.startTest(store)
                        showMissing()
                    }
                    .accessibilityIdentifier("provider.test")
                    PortalCommitButton(title: "Save", phase: draft.saving, action: save)
                        .accessibilityIdentifier("provider.save")
                }
            }
        }
        .toolbar {
            SettingsInfoButton(title: "How Agent Works", identifier: "provider.help") {
                PortalKeyboardHelper.dismiss()
                explains = true
            }
        }
        .navigationDestination(item: $step) { step in
            switch step {
            case .key: ProviderKeyPage(draft: draft)
            case .model: ProviderModelPage(draft: draft)
            case .prompt: ProviderPromptPage(draft: draft)
            case .sharing: AgentDataPage()
            }
        }
        .sheet(isPresented: $explains) { AgentExplanation() }
        .onAppear(perform: load)
        .onDisappear { draft.stopTest() }
        .task(id: draft.account) { await readKey() }
        // Undo brings a key back while the page is open.
        .onChange(of: store.toast) { draft.readKey(store) }
        // And a configuration that was taken off the list.
        .onChange(of: store.activeAIConfigurationID) { _, id in
            if id != nil, id != draft.id, draft.isBlank { show(store.aiProvider) }
        }
    }

    private func load() {
        guard !draft.isLoaded else { return }
        if store.activeAIConfigurationID == nil { draft.begin() } else { draft.load(store.aiProvider) }
        draft.readKey(store)
    }

    /// Keychain is asked once the typed address rests.
    private func readKey() async {
        guard draft.account != nil else { return draft.readKey(store) }
        try? await Task.sleep(for: .milliseconds(220))
        if !Task.isCancelled { draft.readKey(store) }
    }

    /// The keyboard leaves before the page does. A field that still has it takes it back when the next page closes, and
    /// the card is measured with a keyboard that is on its way out.
    private func open(_ next: ProviderStep) {
        focus = nil
        PortalKeyboardHelper.dismiss()
        step = next
    }

    private func focused(_ field: Field) -> Binding<Bool> {
        Binding(get: { focus == field }, set: { isOn in
            if isOn { focus = field } else if focus == field { focus = nil }
        })
    }

    // MARK: Address

    private var addressField: some View {
        let hint = draft.hasWrongAddress && focus != .address
            ? "Enter an HTTP or HTTPS address without credentials, a query or a fragment."
            : draft.otherKeyHost.map { "Your key is for \($0). Open API Key to use it here or add another." }
        return PortalFormField(
            label: "Base URL", text: Binding(get: { draft.address }, set: { draft.setAddress($0) }), placeholder: draft.format.defaultEndpoint,
            hint: hint, isError: draft.hasWrongAddress && focus != .address, keyboard: .URL, contentType: .URL, submitLabel: .next,
            hasLine: false, focus: focused(.address), identifier: "provider.url", onSubmit: { focus = .model }
        ) {
            if !store.aiConfigurations.isEmpty { saved }
        }
    }

    private var saved: some View {
        Menu {
            ForEach(store.aiConfigurations) { configuration in
                PortalMenuChoice(
                    title: configuration.title,
                    detail: "\(configuration.format.displayName), temperature \(configuration.temperature.formatted(.number.precision(.fractionLength(1))))",
                    isOn: configuration.id == draft.id
                ) {
                    store.selectAIConfiguration(configuration.id)
                    show(configuration)
                }
            }
            Divider()
            Button { draft.begin() } label: { PortalLabel("New Configuration", glyph: .plus) }
            if let shown = store.aiConfigurations.first(where: { $0.id == draft.id }) {
                Button(role: .destructive, action: remove) {
                    PortalLabel("Remove", glyph: .trash)
                    Text(verbatim: shown.title)
                }
            }
        } label: {
            PortalTextActionFace(title: "Saved (\(store.aiConfigurations.count))", glyph: .chevronDown)
        }
        .accessibilityIdentifier("provider.configurations")
    }

    private func show(_ configuration: AIProviderConfig) {
        draft.load(configuration)
        draft.readKey(store)
    }

    /// The one on the page. An empty form takes its place; the others stay in the menu.
    private func remove() {
        PortalKeyboardHelper.dismiss()
        guard store.removeAIConfiguration(draft.id) else { return draft.failure = KeychainError.removalFailed.localizedDescription }
        draft.begin()
        draft.readKey(store)
    }

    // MARK: Format and key

    private var formatRow: some View {
        PortalRowMenu {
            ForEach(AIAPIFormat.allCases) { format in
                PortalMenuChoice(title: format.displayName, detail: format.pickerSubtitle, isOn: format == draft.format) {
                    // The keyboard would come back after the menu and cover the rows below.
                    focus = nil
                    PortalKeyboardHelper.dismiss()
                    draft.setFormat(format)
                }
            }
        } row: {
            PortalChoiceRow(label: "API Format", value: draft.format.displayName, glyph: .chevronDown)
        }
        .accessibilityIdentifier("provider.format")
    }

    private var keyRow: some View {
        let hasKey = draft.hasKey
        let value = draft.endpoint == nil ? "Check URL" : hasKey ? "Saved" : draft.needsKey ? "Add" : "Optional"
        return Button { open(.key) } label: {
            PortalChoiceRow(label: "API Key", value: value, isOpen: draft.endpoint != nil && draft.needsKey && !hasKey)
        }
        .buttonStyle(PortalRowHighlightStyle())
        .disabled(draft.endpoint == nil)
        .accessibilityIdentifier("provider.key")
    }

    // MARK: Model

    private var modelField: some View {
        PortalFormField(
            label: "Model ID", text: Binding(get: { draft.model }, set: { draft.setModel($0) }), placeholder: "Enter model ID", kind: .large,
            focus: focused(.model), identifier: "provider.model"
        ) {
            if draft.canAsk {
                PortalTextAction(title: "Browse", glyph: .chevronRight) { open(.model) }
                    .accessibilityIdentifier("provider.browseModels")
            }
        }
    }

    // MARK: Sharing

    private var sharingRow: some View {
        Button { open(.sharing) } label: {
            PortalChoiceRow(label: "Data Sharing", value: store.mayAgentSend ? "Allowed" : "Not Allowed")
        }
        .buttonStyle(PortalRowHighlightStyle())
        .accessibilityIdentifier("provider.sharing")
    }

    // MARK: Leaving

    private func save() {
        PortalKeyboardHelper.dismiss()
        guard draft.save(store) else { return showMissing() }
        Task {
            try? await Task.sleep(for: .milliseconds(620))
            dismiss()
        }
    }

    /// The field that has to be filled first.
    private func showMissing() {
        switch draft.missing {
        case .address: focus = .address
        case .model: focus = .model
        case .key, nil: break
        }
    }

    private func disconnect() {
        PortalKeyboardHelper.dismiss()
        store.disconnectAIProvider()
        dismiss()
    }
}

// MARK: - Temperature and prompt

/// Two readings side by side, as on a node: a number to turn and a text to open.
private struct ProviderTuning: View {
    let draft: ProviderDraft
    let openPrompt: () -> Void
    @State private var dial = NumberDial()
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo: .title2) private var scale: CGFloat = 1

    private static let key = "temperature"
    private static let ruler = NumberScale(
        name: key, spec: NumberFieldSpec(value: 0.4, min: 0, max: 2, step: 0.1, decimalPlaces: 1, isInteger: false)
    )

    var body: some View {
        let isStacked = typeSize.isAccessibilitySize
        let layout = isStacked ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(alignment: .top, spacing: 0))
        VStack(spacing: 0) {
            layout {
                temperature
                Button(action: openPrompt) { prompt }
                    .buttonStyle(PortalPressStyle(scale: 1, dim: 0.55))
                    .accessibilityIdentifier("provider.prompt")
                    .overlay(alignment: .leading) {
                        if !isStacked { Rectangle().fill(PortalTheme.line).frame(width: 0.5).padding(.top, 6).padding(.bottom, 17) }
                    }
            }
            NumberTray(dial: dial, name: "Temperature", identifier: "provider.temperature")
        }
        .padding(.top, 14)
        .environment(\.nodeMargin, PortalSpacing.xl)
        .overlay(alignment: .top) { PortalHairline().padding(.horizontal, PortalSpacing.xl) }
        .onChange(of: draft.temperature) { _, value in dial.update(Self.key, scale: Self.ruler, value: value) }
        .onDisappear { dial.close() }
    }

    private var temperature: some View {
        let value = draft.temperature
        return cell("Temperature") {
            Text(verbatim: Self.ruler.reading(value))
                .portalFont(.number)
                .monospacedDigit()
                .foregroundStyle(dial.isOpen ? PortalTheme.signalText : PortalTheme.ink)
                .contentTransition(dial.isRunning ? .identity : .numericText(value: value))
                .animation(dial.isRunning ? nil : PortalMotion.tap.animation(reduceMotion), value: value)
        }
        .overlay(alignment: .bottom) {
            NumberLevel(share: Self.ruler.share(of: value) ?? 0, isOn: dial.isOpen)
                .animation(dial.isRunning ? nil : PortalMotion.tap.animation(reduceMotion), value: value)
                .nodeMargins()
                .padding(.bottom, 15)
        }
        .contentShape(Rectangle())
        .onTapGesture { if dial.isOpen { dial.close() } else { open() } }
        .gesture(PortalPan { touch in
            if touch.phase == .began, !dial.isOpen { open() }
            dial.drag(touch, pitch: NumberDial.scrubPitch)
        })
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Temperature")
        .accessibilityValue(Self.ruler.reading(value))
        .accessibilityAdjustableAction { direction in
            draft.setTemperature(Self.ruler.stepped(value, by: direction == .increment ? 1 : -1))
        }
        .accessibilityIdentifier("provider.temperature")
    }

    private func open() {
        PortalKeyboardHelper.dismiss()
        dial.open(Self.key, scale: Self.ruler, value: draft.temperature) { draft.setTemperature($0) }
    }

    private var prompt: some View {
        cell("Custom Prompt") {
            HStack(spacing: PortalSpacing.xxs) {
                Text(draft.hasPrompt ? "Custom" : "Default").portalFont(.headline).foregroundStyle(PortalTheme.ink)
                Spacer(minLength: 0)
                PortalListChevron()
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Custom Prompt")
        .accessibilityValue(draft.hasPrompt ? "Custom" : "Default")
    }

    private func cell(_ name: String, @ViewBuilder value: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            value().frame(minHeight: 30 * scale)
            Text(verbatim: name).portalFont(.footnote).foregroundStyle(PortalTheme.ink2).lineLimit(1).minimumScaleFactor(0.85)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 3)
        .padding(.bottom, 28)
        .nodeMargins()
    }
}

// MARK: - Its pages

private struct ProviderKeyPage: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let draft: ProviderDraft
    @State private var key = ""
    @State private var isFocused = false
    @State private var failure: String?

    private var typed: String { key.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        PortalPage("API Key") {
            VStack(alignment: .leading, spacing: 0) {
                PortalFormField(
                    label: draft.keyOwner, text: $key, placeholder: draft.hasSavedKey ? "Enter a replacement key" : "Paste API key",
                    kind: .secret, hint: draft.endpoint, hasLine: false, focus: $isFocused, identifier: "provider.key.input", onSubmit: save
                )
                PortalNote(
                    text: "The key is kept in Keychain on this device. It’s shared by configurations with this URL and API format.",
                    glyph: .shield
                )
                .padding(.bottom, PortalSpacing.sm)
                if let failure { PortalFormProblem(message: failure).accessibilityIdentifier("provider.key.failure") }
                if let host = draft.otherKeyHost {
                    PortalTextAction(title: "Use the Key for \(host)") { keep { try draft.useLastKey(store) } }
                        .padding(.horizontal, PortalSpacing.xl)
                        .accessibilityIdentifier("provider.key.useLast")
                }
                if draft.hasSavedKey {
                    PortalFormRemoval(title: "Remove Saved Key") {
                        if draft.removeKey(store) { dismiss() } else { failure = KeychainError.removalFailed.localizedDescription }
                    }
                    .accessibilityIdentifier("provider.key.remove")
                }
            }
            .animation(PortalMotion.unfold.animation(reduceMotion), value: failure)
        } foot: {
            PortalCommitButton(title: "Save Key", isEnabled: !typed.isEmpty, action: save).accessibilityIdentifier("provider.key.save")
        }
        .portalTyping($isFocused)
    }

    private func save() {
        guard !typed.isEmpty else { return }
        keep { try draft.saveKey(typed, store) }
    }

    private func keep(_ write: () throws -> Void) {
        do {
            try write()
            PortalSecretField.forgetAll()
            PortalHaptics.success()
            dismiss()
        } catch {
            failure = error.localizedDescription
            PortalHaptics.error()
        }
    }
}

/// The models the service offers. Any other name can be typed.
private struct ProviderModelPage: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let draft: ProviderDraft
    @State private var search = ""
    @State private var models: [String] = []
    @State private var state = State.loading
    @State private var attempt = 0

    private enum State: Equatable { case loading, ready, failed(String) }

    private var query: String { search.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        let query = query
        let found = query.isEmpty ? models : models.filter { $0.localizedCaseInsensitiveContains(query) }
        ScrollView {
            LazyVStack(spacing: 0) {
                if !query.isEmpty, !models.contains(where: { $0.caseInsensitiveCompare(query) == .orderedSame }) {
                    Button { choose(query) } label: { PortalListRow(glyph: .plus, title: "Use “\(query)”") { EmptyView() } }
                        .buttonStyle(PortalRowHighlightStyle())
                        .accessibilityIdentifier("model.custom")
                }
                ForEach(found, id: \.self) { model in
                    let isOn = model == draft.modelName
                    Button { choose(model) } label: {
                        PortalListRow(title: model, query: query) { PortalListCheck(isOn: isOn) }
                    }
                    .buttonStyle(PortalRowHighlightStyle())
                    .accessibilityAddTraits(isOn ? .isSelected : [])
                    .accessibilityIdentifier("provider.model.\(model)")
                }
                if models.isEmpty { waiting }
            }
            .frame(maxWidth: 640)
            .padding(.bottom, PortalSpacing.lg)
            .frame(maxWidth: .infinity)
        }
        .refreshable { await load() }
        .modifier(PortalOptionalSearch(isEnabled: true, text: $search, prompt: "Search or enter a model ID"))
        .portalPage("Model", keepsHeight: true)
        .task(id: attempt) { await load() }
    }

    @ViewBuilder
    private var waiting: some View {
        switch state {
        case .loading:
            PortalServerPulse(activity: .connecting)
                .frame(maxWidth: .infinity, minHeight: 180)
                .accessibilityLabel("Loading models")
        case .failed(let reason):
            PortalFormProblem(message: reason) {
                PortalTextAction(title: "Try Again") {
                    state = .loading
                    attempt += 1
                }
            }
        case .ready:
            PortalInfoRow(glyph: .model, title: "No models listed", text: "Enter the model ID above.")
        }
    }

    private func choose(_ model: String) {
        PortalHaptics.selection()
        draft.setModel(model)
        dismiss()
    }

    private func load() async {
        guard let configuration = draft.configuration else { return }
        do {
            let list = try await store.agentService.listModels(config: configuration, apiKey: draft.key(store))
            guard !Task.isCancelled else { return }
            models = list
            state = .ready
        } catch {
            guard !Task.isCancelled else { return }
            state = .failed(draft.message(for: error, fallback: "Couldn’t load the list."))
        }
    }
}

private struct ProviderPromptPage: View {
    @Environment(\.dismiss) private var dismiss
    let draft: ProviderDraft
    @State private var text = ""
    @State private var isFocused = false

    var body: some View {
        PortalPage("Custom Prompt") {
            PortalTextView(
                text: $text, placeholder: "Describe the style or language you prefer.", lineSpacing: 5, isFocused: $isFocused,
                accessibilityLabel: "Custom instructions", accessibilityIdentifier: "provider.prompt.editor"
            )
            .frame(maxWidth: .infinity, minHeight: 160, alignment: .topLeading)
            .padding(.top, PortalSpacing.xxs)
            .padding(.horizontal, PortalSpacing.xl)
        } foot: {
            PortalCommitButton(title: "Done") {
                draft.setPrompt(text.trimmingCharacters(in: .whitespacesAndNewlines))
                PortalKeyboardHelper.dismiss()
                dismiss()
            }
            .accessibilityIdentifier("provider.prompt.done")
        }
        .onAppear { text = draft.prompt }
        .portalTyping($isFocused)
    }
}

private struct AgentExplanation: View {
    var body: some View {
        SettingsInfoSheet(title: "How Agent Works") {
            PortalInfoRow(glyph: .chat, title: "Chats by server", text: "Switch servers to return to that server’s conversation.")
            PortalInfoRow(
                glyph: .layers, title: "Tools run immediately",
                text: "Agent can edit nodes, start or stop runs, and call the server API without asking first."
            )
            PortalInfoRow(
                glyph: .restore, title: "Undo an edit",
                text: "Tap Undo on an edit in the chat to restore the previous settings. This won’t stop a run."
            )
        }
    }
}
