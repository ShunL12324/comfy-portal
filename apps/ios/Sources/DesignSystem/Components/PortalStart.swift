import SwiftUI

/// One of the ways on from a page that has nothing yet.
struct PortalNextStep: Identifiable {
    let id: String
    let glyph: PortalGlyph
    let title: String
    var detail: String?
    let action: () -> Void
}

/// The beginning of something: what is missing, the one thing to do about it, and the ways to get there.
struct PortalStart<Mark: View>: View {
    let title: String
    let message: String
    var button: PortalNextStep?
    var header: String?
    let steps: [PortalNextStep]
    @ViewBuilder let mark: () -> Mark

    var body: some View {
        ViewThatFits(in: .vertical) {
            panel
            ScrollView { panel }.scrollBounceBehavior(.basedOnSize)
        }
        .frame(maxWidth: 440)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var panel: some View {
        VStack(spacing: 0) {
            mark().padding(.bottom, PortalSpacing.lg).accessibilityHidden(true)
            VStack(spacing: PortalSpacing.xs) {
                Text(verbatim: title)
                    .portalFont(.title2)
                    .foregroundStyle(PortalTheme.ink)
                    .accessibilityAddTraits(.isHeader)
                Text(verbatim: message)
                    .portalFont(.subheadline)
                    .lineSpacing(3)
                    .foregroundStyle(PortalTheme.ink2)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: 320)
            .padding(.horizontal, PortalSpacing.xl)
            if let button {
                PortalButton(title: button.title, icon: button.glyph, action: button.action)
                    .accessibilityIdentifier(button.id)
                    .padding(.top, PortalSpacing.xl)
                    .padding(.horizontal, PortalSpacing.xl)
            }
            if let header { PortalListHeader(title: header) }
            VStack(spacing: 0) {
                ForEach(Array(steps.enumerated()), id: \.element.id) { index, step in
                    Button {
                        PortalHaptics.selection()
                        PortalKeyboardHelper.dismiss()
                        step.action()
                    } label: {
                        PortalListRow(glyph: step.glyph, title: step.title, detail: step.detail, hasLine: index > 0)
                    }
                    .buttonStyle(PortalPressStyle(scale: 0.982))
                    .accessibilityIdentifier(step.id)
                }
            }
            .padding(.top, header == nil ? PortalSpacing.lg : 0)
        }
        .padding(.vertical, PortalSpacing.md)
        .fixedSize(horizontal: false, vertical: true)
    }
}
