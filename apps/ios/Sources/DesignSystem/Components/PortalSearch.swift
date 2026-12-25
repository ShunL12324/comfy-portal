import SwiftUI

/// Every list on a sheet is searched the same way. Clearing the words keeps the keyboard.
struct PortalSearchField: View {
    let placeholder: String
    @Binding var text: String
    @FocusState private var focused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: PortalChrome.control / 2, style: .continuous)
        HStack(spacing: 9) {
            PortalIcon(.search, size: .sm, color: focused ? PortalTheme.ink : PortalTheme.ink2)
                .accessibilityHidden(true)
            TextField(placeholder, text: $text, prompt: Text(verbatim: placeholder).foregroundStyle(PortalTheme.ink2))
                .textFieldStyle(.plain)
                .portalFont(.callout, weight: .regular)
                .foregroundStyle(PortalTheme.ink)
                .tint(PortalTheme.signal)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .onSubmit { focused = false }
                .focused($focused)
                .accessibilityIdentifier("search.field")
            if !text.isEmpty {
                Button {
                    text = ""
                    focused = true
                } label: {
                    PortalIcon(.close, size: .sm, color: PortalTheme.ink2)
                        .frame(width: PortalChrome.control, height: PortalChrome.control)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PortalPressStyle(scale: 0.86))
                .padding(.trailing, -15)
                .accessibilityLabel("Clear search")
                .accessibilityIdentifier("search.clear")
                .transition(PortalHandover(scale: 0.5))
            }
        }
        .padding(.horizontal, 15)
        .frame(minHeight: PortalChrome.control)
        .background(PortalTheme.fill, in: shape)
        .overlay {
            if contrast == .increased { shape.strokeBorder(PortalTheme.ink2, lineWidth: 1) }
        }
        .contentShape(shape)
        .onTapGesture { focused = true }
        .animation(PortalMotion.tap.animation(reduceMotion), value: text.isEmpty)
        .onDisappear { focused = false }
    }
}

/// The search of a sheet stays above its list.
struct PortalOptionalSearch: ViewModifier {
    let isEnabled: Bool
    @Binding var text: String
    let prompt: String

    func body(content: Content) -> some View {
        content.portalPageHead(isShown: isEnabled) { PortalSearchField(placeholder: prompt, text: $text) }
    }
}

/// Match emphasis for search results without changing the original spelling.
struct PortalMatchText: View {
    let text: String
    let query: String

    var wrapsFilename = false

    var body: some View {
        if wrapsFilename {
            Group {
                if query.isEmpty {
                    Text(verbatim: Self.wrappingPath(text))
                } else {
                    Text(Self.highlightedPath(text, query: query))
                }
            }
            .accessibilityLabel(Text(verbatim: text))
        } else {
            Text(Self.highlighted(AttributedString(text), query: query))
        }
    }

    /// Prefer breaks between filename components. Never put the extra break
    /// points into the underlying value, VoiceOver, or the search string.
    static func wrappingPath(_ value: String) -> String {
        var label = ""
        for character in value {
            label.append(character)
            if character == "_" || character == "/" || character == "\\" {
                label.append("\u{200B}")
            }
        }
        return label
    }

    /// Keep the line breaks when highlighting a query across separators. Only
    /// the visual comparison uses these break points, never the real filter.
    static func highlightedPath(_ value: String, query: String) -> AttributedString {
        highlighted(AttributedString(wrappingPath(value)), query: wrappingPath(query))
    }

    static func highlighted(_ source: AttributedString, query: String) -> AttributedString {
        var result = source
        let query = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return result }
        var start = result.startIndex
        while start < result.endIndex,
              let match = result[start...].range(of: query, options: [.caseInsensitive, .diacriticInsensitive]),
              match.upperBound > start {
            result[match].foregroundColor = PortalTheme.ink
            result[match].inlinePresentationIntent = .stronglyEmphasized
            start = match.upperBound
        }
        return result
    }
}
