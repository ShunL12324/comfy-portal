import SwiftUI

// MARK: - Forms
// A name is small, what was typed is large, and every column starts on the same line. A hairline keeps the
// parts apart; there are no boxes around them.

enum PortalFormFieldKind {
    case regular, large, code, secret
}

/// Something to type.
struct PortalFormField<Accessory: View>: View {
    let label: String
    @Binding var text: String
    var placeholder = ""
    var kind = PortalFormFieldKind.regular
    var hint: String?
    var isError = false
    var keyboard: UIKeyboardType = .default
    var contentType: UITextContentType?
    var capitalization: TextInputAutocapitalization = .never
    var submitLabel: SubmitLabel = .done
    var hasLine = true
    var focus: Binding<Bool>?
    var selection: Binding<TextSelection?>?
    var identifier: String
    var onSubmit: (() -> Void)?
    /// Words at the end of the name: what else can fill the field.
    @ViewBuilder var accessory: () -> Accessory

    @State private var ownFocus = false

    private var focused: Binding<Bool> { focus ?? $ownFocus }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            PortalFormHeader(label: label, accessory: accessory)
            PortalFormInput(
                label: label, text: $text, placeholder: placeholder, kind: kind, keyboard: keyboard, contentType: contentType,
                capitalization: capitalization, submitLabel: submitLabel, focused: focused, selection: selection,
                identifier: identifier, onSubmit: onSubmit
            )
            if let hint, !hint.isEmpty {
                PortalFormHint(text: hint, isError: isError)
            }
        }
        .modifier(PortalFormCell(hasLine: hasLine))
        .onTapGesture { focused.wrappedValue = true }
    }
}

extension PortalFormField where Accessory == EmptyView {
    init(
        label: String, text: Binding<String>, placeholder: String = "", kind: PortalFormFieldKind = .regular, hint: String? = nil,
        isError: Bool = false, keyboard: UIKeyboardType = .default, contentType: UITextContentType? = nil,
        capitalization: TextInputAutocapitalization = .never, submitLabel: SubmitLabel = .done, hasLine: Bool = true,
        focus: Binding<Bool>? = nil, selection: Binding<TextSelection?>? = nil, identifier: String, onSubmit: (() -> Void)? = nil
    ) {
        self.init(
            label: label, text: text, placeholder: placeholder, kind: kind, hint: hint, isError: isError, keyboard: keyboard,
            contentType: contentType, capitalization: capitalization, submitLabel: submitLabel, hasLine: hasLine, focus: focus,
            selection: selection, identifier: identifier, onSubmit: onSubmit, accessory: { EmptyView() }
        )
    }
}

/// The room of one part of a form.
struct PortalFormCell: ViewModifier {
    var hasLine = true

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, hasLine ? 14 : 2)
            .padding(.bottom, 13)
            .padding(.horizontal, PortalSpacing.xl)
            .overlay(alignment: .top) { if hasLine { PortalHairline().padding(.horizontal, PortalSpacing.xl) } }
            .contentShape(Rectangle())
    }
}

struct PortalFormHeader<Accessory: View>: View {
    let label: String
    @ViewBuilder var accessory: () -> Accessory
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: PortalSpacing.sm))
        layout {
            Text(verbatim: label)
                .portalFont(.footnote, weight: .semibold)
                .foregroundStyle(PortalTheme.ink2)
                .frame(maxWidth: .infinity, alignment: .leading)
            // The finger gets its room without moving the line apart.
            accessory().frame(height: typeSize.isAccessibilitySize ? nil : 20)
        }
        .frame(minHeight: 20)
    }
}

struct PortalFormHint: View {
    let text: String
    var isError = false
    /// It says what to do now, not only what is good to know.
    var isAsking = false

    var body: some View {
        Text(verbatim: text)
            .portalFont(.footnote)
            .lineSpacing(2)
            .foregroundStyle(isError ? PortalTheme.errorText : isAsking ? PortalTheme.ink : PortalTheme.ink2)
            .fixedSize(horizontal: false, vertical: true)
            .contentTransition(.opacity)
    }
}

/// Words that do something, at the end of a name or below a form. Red takes something away for good.
struct PortalTextAction: View {
    let title: String
    var glyph: PortalGlyph?
    var isDestructive = false
    let action: () -> Void

    var body: some View {
        Button(action: action) { PortalTextActionFace(title: title, glyph: glyph, isDestructive: isDestructive) }
            .buttonStyle(PortalPressStyle(scale: 0.96))
    }
}

struct PortalTextActionFace: View {
    let title: String
    var glyph: PortalGlyph?
    var isDestructive = false

    var body: some View {
        HStack(spacing: 3) {
            Text(verbatim: title).portalFont(.subheadline, weight: .semibold)
            if let glyph { PortalIcon(glyph, size: .sm, color: PortalTheme.ink3) }
        }
        .foregroundStyle(isDestructive ? PortalTheme.errorText : PortalTheme.ink)
        .fixedSize(horizontal: false, vertical: true)
        .frame(minWidth: PortalChrome.control, minHeight: PortalChrome.control, alignment: .trailing)
        .contentShape(Rectangle())
    }
}

/// What can be taken away, below the form it belongs to.
struct PortalFormRemoval: View {
    let title: String
    let action: () -> Void

    var body: some View {
        PortalTextAction(title: title, isDestructive: true, action: action)
            .padding(.top, 10)
            .padding(.horizontal, PortalSpacing.xl)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .top) { PortalHairline().padding(.horizontal, PortalSpacing.xl) }
    }
}

/// Name left, the choice that holds now right. The label of a button, a menu or a link.
struct PortalChoiceRow: View {
    let label: String
    let value: String
    var glyph: PortalGlyph = .chevronRight
    /// Nothing is chosen yet.
    var isOpen = false
    var hasLine = true
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(spacing: PortalSpacing.sm))
        layout {
            Text(verbatim: label)
                .portalFont(.callout, weight: .regular)
                .foregroundStyle(PortalTheme.ink2)
                .layoutPriority(1)
            HStack(spacing: PortalSpacing.xs) {
                Text(verbatim: value)
                    .portalFont(.callout, weight: .medium)
                    .foregroundStyle(isOpen ? PortalTheme.signalText : PortalTheme.ink)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    .multilineTextAlignment(typeSize.isAccessibilitySize ? .leading : .trailing)
                    .contentTransition(.opacity)
                    .frame(maxWidth: .infinity, alignment: typeSize.isAccessibilitySize ? .leading : .trailing)
                PortalIcon(glyph, size: .sm, color: PortalTheme.ink3)
            }
        }
        .padding(.vertical, 10)
        .padding(.horizontal, PortalSpacing.xl)
        .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
        .overlay(alignment: .top) { if hasLine { PortalHairline().padding(.horizontal, PortalSpacing.xl) } }
        .contentShape(Rectangle())
        .animation(PortalMotion.swap.animation(reduceMotion), value: value)
        .accessibilityElement(children: .combine)
    }
}

/// A sentence that explains what stands above it.
struct PortalNote: View {
    let text: String
    var glyph: PortalGlyph?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 9) {
            if let glyph {
                PortalIcon(glyph, size: .sm, color: PortalTheme.ink2)
                    .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
            }
            Text(verbatim: text)
                .portalFont(.footnote)
                .lineSpacing(3)
                .foregroundStyle(PortalTheme.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.top, 14)
        .padding(.bottom, PortalSpacing.xxs)
        .padding(.horizontal, PortalSpacing.xl)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// What went wrong, and what can be done about it.
struct PortalFormProblem<Actions: View>: View {
    let message: String
    @ViewBuilder var actions: () -> Actions

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 9) {
                PortalIcon(.alert, size: .sm, color: PortalTheme.errorText)
                    .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
                Text(verbatim: message)
                    .portalFont(.subheadline)
                    .lineSpacing(3)
                    .foregroundStyle(PortalTheme.errorText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            HStack(spacing: PortalSpacing.lg, content: actions)
                .padding(.leading, PortalIconSize.sm.rawValue + 9)
        }
        .modifier(PortalFormCell())
    }
}

extension PortalFormProblem where Actions == EmptyView {
    init(message: String) {
        self.init(message: message) { EmptyView() }
    }
}

// MARK: - The line that is typed in

/// Long identifiers wrap instead of running out of sight. Return never puts a new line into them.
struct PortalFormInput: View {
    let label: String
    @Binding var text: String
    let placeholder: String
    let kind: PortalFormFieldKind
    let keyboard: UIKeyboardType
    let contentType: UITextContentType?
    let capitalization: TextInputAutocapitalization
    let submitLabel: SubmitLabel
    @Binding var focused: Bool
    var selection: Binding<TextSelection?>?
    let identifier: String
    let onSubmit: (() -> Void)?
    @FocusState private var isActive: Bool
    @State private var revealed = false
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        if kind == .secret { secret } else { plain }
    }

    private var font: PortalTextStyle {
        switch kind {
        case .large: .reading
        case .code: .mono
        case .regular, .secret: .headline
        }
    }

    private var plain: some View {
        field
            .portalFont(font, weight: .medium)
            .foregroundStyle(PortalTheme.ink)
            .tint(PortalTheme.signal)
            .lineLimit(1...)
            .fixedSize(horizontal: false, vertical: true)
            .keyboardType(keyboard)
            .textContentType(contentType)
            .textInputAutocapitalization(capitalization)
            .autocorrectionDisabled()
            .submitLabel(submitLabel)
            .focused($isActive)
            .onSubmit(commit)
            .frame(maxWidth: .infinity, minHeight: kind == .large ? 40 : 34, alignment: .leading)
            .accessibilityLabel(label)
            .accessibilityIdentifier(identifier)
            .onChange(of: isActive) { _, value in if focused != value { focused = value } }
            .onChange(of: focused, initial: true) { _, value in
                if value { if !isActive { isActive = true } } else { letGo() }
            }
    }

    /// The keyboard may have moved to a UIKit field, which SwiftUI learns a moment later. Letting go before
    /// that would take the keyboard away from the new field.
    private func letGo() {
        DispatchQueue.main.async { if !focused, isActive, !PortalSecretField.holdsKeyboard { isActive = false } }
    }

    @ViewBuilder
    private var field: some View {
        let prompt = Text(verbatim: placeholder).foregroundStyle(PortalTheme.ink3)
        if let selection {
            TextField(placeholder, text: singleLine, selection: selection, prompt: prompt, axis: .vertical)
        } else {
            TextField(placeholder, text: singleLine, prompt: prompt, axis: .vertical)
        }
    }

    /// Only what is typed now can be shown. What is saved stays in Keychain.
    private var secret: some View {
        HStack(spacing: PortalSpacing.xs) {
            PortalSecretInput(
                text: $text, focused: $focused, revealed: revealed && scenePhase == .active,
                placeholder: placeholder, label: label, identifier: identifier, onSubmit: onSubmit
            )
            .frame(minHeight: 34)
            .privacySensitive()
            if !text.isEmpty {
                PortalIconButton(
                    icon: revealed ? .eyeOff : .eye, label: revealed ? "Hide \(label)" : "Show \(label)", tint: PortalTheme.ink2
                ) { revealed.toggle() }
                .frame(height: 34)
                .padding(.trailing, -11)
                .accessibilityIdentifier("\(identifier).reveal")
            }
        }
        .onChange(of: scenePhase) { _, phase in if phase != .active { revealed = false } }
        .onDisappear { revealed = false }
    }

    private func commit() {
        if let onSubmit { onSubmit() } else { focused = false }
    }

    private var singleLine: Binding<String> {
        Binding(get: { text }, set: { next in
            guard next.contains(where: \.isNewline) else { text = next; return }
            let clean = next.filter { !$0.isNewline }
            if clean == text { commit() } else { text = clean }
        })
    }
}
