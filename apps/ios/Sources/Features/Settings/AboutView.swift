import SwiftUI

struct AboutView: View {
    let open: (SettingsView.Destination) -> Void

    private struct Address {
        static let store = URL(string: "https://apps.apple.com/us/app/comfy-portal/id6741044736")
        static let source = URL(string: "https://github.com/ShunL12324/comfy-portal")
    }

    var body: some View {
        PortalPage("About") {
            VStack(spacing: 0) {
                PortalAppIcon(size: 84)
                    .shadow(color: .black.opacity(0.22), radius: 13, y: 9)
                    .padding(.bottom, 15)
                Text("Comfy Portal")
                    .portalFont(.title3)
                    .foregroundStyle(PortalTheme.ink)
                Text("Version \(PortalAppInfo.version) (\(PortalAppInfo.build))")
                    .portalFont(.detail)
                    .monospacedDigit()
                    .foregroundStyle(PortalTheme.ink2)
                    .textSelection(.enabled)
                    .padding(.top, 2)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, PortalSpacing.xs)
            .padding(.bottom, PortalSpacing.xl)

            document("Privacy Policy", topic: "Privacy policy", glyph: .shield, hasLine: false)
            document("Terms of Service", topic: "Terms of service", glyph: .file, hasLine: true)
            link("Rate Comfy Portal", glyph: .star, to: Address.store)
            link("Source Code", glyph: .code, to: Address.source)
        }
    }

    private func document(_ title: String, topic: String, glyph: PortalGlyph, hasLine: Bool) -> some View {
        Button { open(.document(topic: topic, title: title)) } label: {
            PortalListRow(glyph: glyph, title: title, hasLine: hasLine)
        }
        .buttonStyle(PortalRowHighlightStyle())
    }

    @ViewBuilder
    private func link(_ title: String, glyph: PortalGlyph, to url: URL?) -> some View {
        if let url {
            Link(destination: url) {
                PortalListRow(glyph: glyph, title: title, hasLine: true) {
                    PortalIcon(.arrowUpRight, size: .sm, color: PortalTheme.ink3).accessibilityHidden(true)
                }
            }
            .buttonStyle(PortalRowHighlightStyle())
        }
    }
}
