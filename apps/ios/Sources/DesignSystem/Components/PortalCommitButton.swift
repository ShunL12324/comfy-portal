import SwiftUI

/// The main button of a form. It says what it is doing: first the act, then that it is under way, then that it
/// worked.
struct PortalCommitButton: View {
    enum Phase: Equatable {
        case ready
        case working(String)
        case done(String)
    }

    let title: String
    var variant = PortalButton.Variant.primary
    var phase = Phase.ready
    var isEnabled = true
    let action: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize

    private var words: String {
        switch phase {
        case .ready: title
        case .working(let text), .done(let text): text
        }
    }

    private var tint: Color { variant == .primary ? PortalTheme.canvas : PortalTheme.ink }

    var body: some View {
        Button {
            if phase == .ready { action() }
        } label: {
            ZStack {
                label.portalWords(words, reduceMotion)
            }
            .foregroundStyle(tint)
            .padding(.horizontal, PortalSpacing.md)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, minHeight: PortalButton.Size.large.rawValue)
            .background(
                variant == .primary ? PortalTheme.ink : PortalTheme.fill,
                in: .rect(cornerRadius: PortalButton.Size.large.rawValue / 2, style: .continuous)
            )
            .contentShape(Rectangle())
            .opacity(isEnabled || phase != .ready ? 1 : 0.34)
            .animation(PortalMotion.swap.animation(reduceMotion), value: words)
        }
        .buttonStyle(PortalPressStyle(scale: phase == .ready ? 0.97 : 1))
        .disabled(!isEnabled && phase == .ready)
        .accessibilityLabel(words)
    }

    private var label: some View {
        HStack(spacing: 9) {
            switch phase {
            case .ready: EmptyView()
            case .working: PortalServerPulse(activity: .busy, tint: tint)
            case .done: PortalIcon(.check, size: .md)
            }
            Text(verbatim: words)
                .portalFont(.headline)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                .minimumScaleFactor(0.8)
        }
    }
}

extension View {
    /// Other words in the same place. The old ones are gone before the new ones can be read, so two never lie on each
    /// other. Both stand there for a moment, so the place is a stack. In a modifier the old ones would change as well.
    func portalWords(_ words: String, _ reduceMotion: Bool) -> some View {
        id(words).transition(AsymmetricTransition(
            insertion: PortalWordRise().animation(reduceMotion ? nil : PortalMotion.wordIn),
            removal: OpacityTransition().animation(reduceMotion ? nil : PortalMotion.wordOut.animation)
        ))
    }
}

/// New words come up from below and into focus.
struct PortalWordRise: Transition {
    var distance: CGFloat = 9

    func body(content: Content, phase: TransitionPhase) -> some View {
        content
            .opacity(phase.isIdentity ? 1 : 0)
            .offset(y: phase.isIdentity ? 0 : distance)
            .blur(radius: phase.isIdentity ? 0 : 4)
    }
}
