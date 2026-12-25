import SwiftUI

/// A list too long for a menu, or one that takes names of its own.
struct NodeChoices: Identifiable {
    struct Option: Identifiable, Hashable {
        /// What the node keeps. Its name may say it nicer.
        let id: String
        let title: String

        func matches(_ query: String) -> Bool {
            title.localizedCaseInsensitiveContains(query) || id.localizedCaseInsensitiveContains(query)
        }

        func represents(_ value: String) -> Bool {
            id.caseInsensitiveCompare(value) == .orderedSame || title.caseInsensitiveCompare(value) == .orderedSame
        }
    }

    let id = UUID()
    let title: String
    let options: [Option]
    let current: String
    let takesOwn: Bool
    let commit: (String) -> Void
}

/// One value out of a list. It opens where the value of now stands, and is searched when it no longer fits at a
/// glance.
struct NodeChoiceSheet: View {
    let choices: NodeChoices
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    private var isSearched: Bool { choices.takesOwn || choices.options.count > 7 }

    var body: some View {
        let words = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches = words.isEmpty ? choices.options : choices.options.filter { $0.matches(words) }
        let isNew = choices.takesOwn && !words.isEmpty && !choices.options.contains { $0.represents(words) }
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(Array(matches.enumerated()), id: \.element.id) { index, option in
                            row(option, query: words, hasLine: index > 0).id(option.id)
                        }
                        if isNew {
                            Button { choose(words) } label: {
                                PortalListRow(glyph: .plus, title: "Use “\(words)”", hasLine: !matches.isEmpty) { EmptyView() }
                            }
                            .buttonStyle(PortalRowHighlightStyle())
                            .accessibilityIdentifier("node.combo.custom")
                        }
                    }
                    .padding(.bottom, matches.isEmpty && !isNew ? 0 : PortalSpacing.sm)
                }
                .onAppear {
                    if let index = choices.options.firstIndex(where: { $0.id == choices.current }), index > 6 {
                        proxy.scrollTo(choices.current, anchor: .center)
                    }
                }
            }
            .overlay {
                if !words.isEmpty, matches.isEmpty, !isNew {
                    PortalEmptyState(icon: .search, title: "No matches", message: "Try a different search.")
                } else if choices.options.isEmpty, !isNew {
                    PortalEmptyState(icon: .search, title: "No options listed", message: "Enter a value in the search field.")
                }
            }
            .modifier(PortalOptionalSearch(isEnabled: isSearched, text: $query, prompt: "Search \(choices.title.lowercased())"))
            .portalPage(choices.title, keepsHeight: isSearched)
            .toolbar { PortalSheetClose { dismiss() } }
        }
        .portalSheet(isSearched ? .large : .fits)
    }

    private func row(_ option: NodeChoices.Option, query: String, hasLine: Bool) -> some View {
        let isOn = option.id == choices.current
        return Button { choose(option.id) } label: {
            PortalListRow(title: option.title, query: query, hasLine: hasLine) { PortalListCheck(isOn: isOn) }
        }
        .buttonStyle(PortalRowHighlightStyle())
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }

    private func choose(_ value: String) {
        if value != choices.current { choices.commit(value) }
        dismiss()
    }
}
