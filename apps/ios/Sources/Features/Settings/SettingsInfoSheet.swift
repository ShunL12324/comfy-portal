import SwiftUI

/// A short explanation next to the page it belongs to.
struct SettingsInfoSheet<Content: View>: View {
    let title: String
    @ViewBuilder let content: () -> Content
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PortalPage(title, content: content)
                .toolbar { PortalSheetClose { dismiss() } }
        }
        .portalSheet()
    }
}

/// Opens an explanation from the bar of a page.
struct SettingsInfoButton: ToolbarContent {
    let title: String
    let identifier: String
    let action: () -> Void

    var body: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Button(action: action) { PortalLabel(title, glyph: .info) }
                .accessibilityIdentifier(identifier)
        }
    }
}
