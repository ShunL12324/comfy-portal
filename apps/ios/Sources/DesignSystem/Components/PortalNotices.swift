import SwiftUI

// MARK: - Empty and loading

/// A compact shared state that can also sit inside a sheet or a list.
struct PortalEmptyState: View {
    let icon: PortalGlyph
    let title: String
    var message: String? = nil
    var isSpinning: Bool = false
    var buttonTitle: String? = nil
    /// The button opens this menu instead of acting.
    var menu: AnyView? = nil
    var action: (() -> Void)? = nil

    var body: some View {
        // In a search overlay, the keyboard can leave much less than one
        // screen. Keep the message and action reachable even at AX sizes.
        ViewThatFits(in: .vertical) {
            panel(showSymbol: true)
            if !isSpinning {
                panel(showSymbol: false)
            }
            ScrollView {
                panel(showSymbol: isSpinning)
            }
            .scrollDismissesKeyboard(.immediately)
        }
        .portalPageMiddle(buttonTitle == nil ? 208 : 266)
    }

    private func panel(showSymbol: Bool) -> some View {
        VStack(spacing: PortalSpacing.xs) {
            if showSymbol {
                if isSpinning {
                    ProgressView().controlSize(.regular).accessibilityHidden(true)
                } else {
                    PortalIcon(icon, size: .hero, color: icon == .alert ? PortalTheme.danger : PortalTheme.ink3)
                        .accessibilityHidden(true)
                }
            }
            Text(verbatim: title)
                .portalFont(.headline)
                .foregroundStyle(PortalTheme.ink)
                .lineSpacing(2)
                .padding(.top, showSymbol ? PortalSpacing.xxs : 0)
                .accessibilityAddTraits(.isHeader)
            if let message, !message.isEmpty {
                Text(verbatim: message)
                    .portalFont(.subheadline)
                    .foregroundStyle(PortalTheme.ink2)
                    .lineSpacing(3)
            }
            if let buttonTitle, let menu {
                Menu { menu } label: { PortalButtonFace(title: buttonTitle, size: .medium) }
                    .menuOrder(.fixed)
                    .buttonStyle(PortalPressStyle(scale: 0.97))
                    .padding(.top, PortalSpacing.xs)
            } else if let buttonTitle, let action {
                PortalButton(title: buttonTitle, size: .medium, action: action)
                    .padding(.top, PortalSpacing.xs)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: 340)
        .padding(PortalSpacing.md)
        .frame(maxWidth: .infinity)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .contain)
    }
}

/// Something is wrong with a whole page: what it is, and the one thing that can be done about it.
struct PortalProblem: View {
    let message: String
    let actionTitle: String
    var isDestructive = false
    /// Over the page instead of on it.
    var isFloating = false
    let action: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if isFloating {
            line
                .padding(.leading, PortalSpacing.plate)
                .padding(.trailing, PortalSpacing.xs)
                .portalLiquidGlass(in: RoundedRectangle(cornerRadius: PortalRadius.large, style: .continuous), interactive: false)
        } else {
            line
        }
    }

    private var line: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: PortalSpacing.xs)) : AnyLayout(HStackLayout(spacing: PortalSpacing.sm))
        return layout {
            HStack(alignment: .firstTextBaseline, spacing: 9) {
                PortalIcon(.alert, size: .sm, color: PortalTheme.errorText)
                    .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
                Text(verbatim: message)
                    .portalFont(.subheadline)
                    .lineSpacing(2)
                    .foregroundStyle(PortalTheme.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: action) {
                PortalButtonFace(title: actionTitle, variant: .secondary, isDestructive: isDestructive, size: .small)
                    .frame(minHeight: PortalChrome.control)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PortalPressStyle())
        }
        .padding(.vertical, PortalSpacing.xs)
        .accessibilityElement(children: .contain)
    }
}

/// A notice above the dock. What it reports can be taken back while it is on screen.
struct PortalToastBanner: View {
    let toast: PortalToast
    let onUndo: () -> Void

    var body: some View {
        HStack(spacing: PortalSpacing.xs) {
            Text(toast.message)
                .portalFont(.subheadline, weight: .medium)
                .lineLimit(3)
                .truncationMode(.middle)
                .foregroundStyle(PortalTheme.ink)
                .padding(.vertical, PortalSpacing.sm)
            if toast.undo != nil {
                Button("Undo", action: onUndo)
                    .portalFont(.subheadline, weight: .semibold)
                    .foregroundStyle(PortalTheme.signalText)
                    .frame(minWidth: PortalChrome.control, minHeight: PortalChrome.control)
                    .contentShape(Rectangle())
                    .buttonStyle(PortalPressStyle(scale: 0.94))
                    .accessibilityIdentifier("toast.undo")
            }
        }
        .padding(.leading, 18)
        .padding(.trailing, toast.undo == nil ? 18 : 12)
        .frame(minHeight: PortalChrome.control)
        .portalLiquidGlass(in: RoundedRectangle(cornerRadius: 24, style: .continuous), interactive: false)
        .accessibilityElement(children: .contain)
    }
}

/// The notice of the store, for the shell and for sheets that cover it.
struct PortalToastLayer: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack(alignment: .bottom) {
            if let toast = store.toast {
                PortalToastBanner(toast: toast) {
                    PortalHaptics.selection()
                    store.undoToast()
                }
                .transition(PortalRise())
                .id(toast.id)
            }
        }
        .animation(
            (store.toast == nil ? PortalMotion.toastOut : PortalMotion.toastIn).animation(reduceMotion),
            value: store.toast
        )
    }
}

/// A notice comes up out of the dock and goes back into it.
struct PortalRise: Transition {
    func body(content: Content, phase: TransitionPhase) -> some View {
        content
            .opacity(phase.isIdentity ? 1 : 0)
            .scaleEffect(phase.isIdentity ? 1 : 0.86)
            .offset(y: phase.isIdentity ? 0 : 26)
            .blur(radius: phase.isIdentity ? 0 : 6)
    }
}
