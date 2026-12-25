import SwiftUI

// MARK: - Actions

/// An action in words. The main one of a sheet is ink, its peer lies on a quiet fill, one that floats over a
/// list is glass, one inside a text is words alone. Deletion is red. A menu wears the same face.
struct PortalButton: View {
    enum Variant { case primary, secondary, glass, plain }

    enum Size: CGFloat {
        case large = 52, medium = 44, small = 36
    }

    let title: String
    var icon: PortalGlyph? = nil
    var variant: Variant = .primary
    var role: ButtonRole? = nil
    var size: Size = .large
    /// Keeps the words, shows that it works and ignores further taps.
    var isLoading = false
    var isDisabled = false
    /// A large one takes the width there is.
    var fullWidth: Bool? = nil
    let action: () -> Void

    var body: some View {
        Button(role: role) {
            if !isLoading { action() }
        } label: {
            PortalButtonFace(
                title: title, icon: icon, variant: variant, isDestructive: role == .destructive, size: size,
                isLoading: isLoading, fillsWidth: fullWidth ?? (size == .large)
            )
        }
        .buttonStyle(PortalPressStyle(scale: 0.97))
        .disabled(isDisabled)
        .accessibilityValue(isLoading ? Text("In progress") : Text(""))
    }
}

struct PortalButtonFace: View {
    let title: String
    var icon: PortalGlyph?
    var variant = PortalButton.Variant.primary
    var isDestructive = false
    var size = PortalButton.Size.large
    var isLoading = false
    var fillsWidth = false
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.dynamicTypeSize) private var typeSize

    private var ground: Color {
        switch variant {
        case .primary: return isDestructive ? PortalTheme.danger : PortalTheme.ink
        case .secondary: return PortalTheme.fill
        case .glass, .plain: return .clear
        }
    }

    private var words: Color {
        if variant == .primary { return PortalTheme.canvas }
        return isDestructive ? PortalTheme.errorText : PortalTheme.ink
    }

    private var side: CGFloat {
        if variant == .plain { return PortalSpacing.xs }
        return size == .large ? PortalSpacing.xl : size == .medium ? PortalSpacing.lg : PortalSpacing.md
    }

    var body: some View {
        HStack(spacing: size == .small ? 6 : 9) {
            if isLoading {
                ProgressView().controlSize(.small).tint(words)
            } else if let icon {
                PortalIcon(icon, size: size == .small ? .sm : .md)
            }
            Text(verbatim: title)
                .portalFont(size == .large ? .headline : size == .medium ? .callout : .subheadline, weight: .semibold)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                .multilineTextAlignment(.center)
        }
        .foregroundStyle(words)
        .padding(.horizontal, side)
        .padding(.vertical, 6)
        .frame(maxWidth: fillsWidth ? .infinity : nil, minHeight: size.rawValue)
        .background(ground, in: .rect(cornerRadius: size.rawValue / 2, style: .continuous))
        .modifier(PortalGlassFace(isOn: variant == .glass, radius: size.rawValue / 2))
        // The finger gets its room when the button looks smaller.
        .frame(minHeight: PortalChrome.control)
        .contentShape(Rectangle())
        .opacity(isEnabled ? 1 : 0.34)
    }
}

private struct PortalGlassFace: ViewModifier {
    let isOn: Bool
    let radius: CGFloat

    func body(content: Content) -> some View {
        if isOn {
            content.portalLiquidGlass(in: RoundedRectangle(cornerRadius: radius, style: .continuous), interactive: true)
        } else {
            content
        }
    }
}

/// Icon-only button for custom content (clear field, remove attachment). Always ≥ 44 pt and labelled.
/// In toolbars use a system `Button` with `PortalLabel` instead; over media use `PortalMediaIconButton`.
struct PortalIconButton: View {
    let icon: PortalGlyph
    let label: String
    var tint: Color = PortalTheme.ink
    var size: PortalIconSize = .md
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            PortalIcon(icon, size: size, color: tint)
                .frame(width: PortalTheme.minTouchTarget, height: PortalTheme.minTouchTarget)
                .contentShape(Circle())
        }
        .buttonStyle(PortalPressStyle())
        .hoverEffect(.highlight)
        .accessibilityLabel(label)
    }
}

/// Round Liquid Glass icon button floating over photo or video media.
struct PortalMediaIconButton: View {
    let icon: PortalGlyph
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            PortalIcon(icon, size: .md)
                .frame(width: PortalChrome.control, height: PortalChrome.control)
                .portalLiquidGlass(in: Circle(), interactive: true)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// Small determinate ring for compact spots (toolbar Queue, card chips). iOS draws a circular
/// `ProgressView` as an indeterminate spinner, so measured progress in a tight spot uses this ring;
/// everywhere else use `ProgressView(value:)`.
struct PortalProgressRing: View {
    let progress: Double
    var size: CGFloat = 18
    var lineWidth: CGFloat = 2
    var fillColor: Color? = nil

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var clamped: CGFloat {
        CGFloat(progress.isFinite ? min(1, max(0, progress)) : 0)
    }

    var body: some View {
        ZStack {
            Circle()
                .stroke(PortalTheme.fillStrong, lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: clamped)
                .stroke(
                    fillColor.map(AnyShapeStyle.init) ?? AnyShapeStyle(.foreground),
                    style: StrokeStyle(lineWidth: lineWidth, lineCap: .round)
                )
                .rotationEffect(.degrees(-90))
                .animation(reduceMotion ? nil : PortalMotion.quick(), value: clamped)
        }
        .frame(width: size, height: size)
        .accessibilityElement()
        .accessibilityLabel("Progress")
        .accessibilityValue("\(Int((clamped * 100).rounded())) percent")
    }
}
