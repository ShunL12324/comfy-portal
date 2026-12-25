import SwiftUI
import UIKit

// MARK: - Portal design language · foundations
// The work owns the colour, the interface owns the order. Chrome is pure graphite: black, white and grey.
// One signal (orange) marks what is generating, how far it is and the value under your finger. Red is only
// for errors and deletion. Values are loud, names are quiet.

/// Window-scoped layout metrics measured once at the root container and propagated via Environment.
struct PortalLayoutMetrics: Equatable {
    var width: CGFloat = 393
    var height: CGFloat = 852

    /// Height is ignored so keyboard show / hide never rebuilds whole screens.
    static func == (lhs: PortalLayoutMetrics, rhs: PortalLayoutMetrics) -> Bool {
        abs(lhs.width - rhs.width) < 0.5 && lhs.isNarrow == rhs.isNarrow
    }

    var isNarrow: Bool {
        width > 0 && width < 370
    }

    /// Align the content edge with the floating controls.
    var horizontalPadding: CGFloat {
        width >= 600 ? PortalSpacing.lg : PortalSpacing.md
    }
}

private struct PortalLayoutMetricsKey: EnvironmentKey {
    static let defaultValue = PortalLayoutMetrics()
}

extension EnvironmentValues {
    var portalLayout: PortalLayoutMetrics {
        get { self[PortalLayoutMetricsKey.self] }
        set { self[PortalLayoutMetricsKey.self] = newValue }
    }
}

// MARK: - Type

/// SF Pro throughout. Roles that match an iOS text style use it; the few display roles between two styles
/// scale with the style they sit next to. Every role follows Dynamic Type and Bold Text.
enum PortalTextStyle: CaseIterable {
    /// 26 semibold — the name on a cover.
    case hero
    /// 28 medium — a value on a node card.
    case number
    /// 22 medium — a value on a single line, a figure in the Settings board.
    case reading
    /// 28 semibold — onboarding or a full-page empty state.
    case title
    /// 22 semibold — a standalone heading.
    case title2
    /// 20 semibold — a heading inside a page.
    case title3
    /// 17 semibold — row title, sheet title.
    case headline
    /// 17 regular — body copy, input, row label.
    case body
    /// 16 medium — a compact action, a secondary value.
    case callout
    /// 15 regular — supporting text.
    case subheadline
    /// 14 regular — the line under a row title.
    case detail
    /// 13 regular — names of values, metadata, messages.
    case footnote
    /// 12 medium — badge, counter, unit.
    case caption
    /// 13 monospaced — host, seed or ID when fixed-width characters aid reading.
    case mono

    var systemStyle: Font.TextStyle {
        switch self {
        case .hero, .number, .title2, .reading: return .title2
        case .title: return .title
        case .title3: return .title3
        case .headline: return .headline
        case .body: return .body
        case .callout: return .callout
        case .subheadline: return .subheadline
        case .detail, .footnote, .mono: return .footnote
        case .caption: return .caption
        }
    }

    /// Point size at the Large content size.
    var pointSize: CGFloat {
        switch self {
        case .title, .number: return 28
        case .hero: return 26
        case .title2, .reading: return 22
        case .title3: return 20
        case .headline, .body: return 17
        case .callout: return 16
        case .subheadline: return 15
        case .detail: return 14
        case .footnote, .mono: return 13
        case .caption: return 12
        }
    }

    var defaultWeight: Font.Weight {
        switch self {
        case .hero, .title, .title2, .title3, .headline: return .semibold
        case .number, .reading, .callout, .caption: return .medium
        default: return .regular
        }
    }

    /// Large type sits a little tighter than SF Pro's own tracking.
    var tracking: CGFloat {
        switch self {
        case .hero: return -0.55
        case .number: return -0.7
        case .title: return -0.6
        case .reading, .title2: return -0.4
        case .title3: return -0.2
        default: return 0
        }
    }

    /// Sizes that no text style has. They are scaled by hand next to `systemStyle`.
    var isBetweenStyles: Bool {
        switch self {
        case .hero, .number, .detail: return true
        default: return false
        }
    }

    var isMonospace: Bool {
        self == .mono
    }
}

// MARK: - Spacing, radius

/// Spacing tiers. Use these, never literals.
enum PortalSpacing {
    /// 4 — tightly coupled text (title over subtitle, caption lines).
    static let xxs: CGFloat = 4
    /// 8 — icon to label, compact stacks.
    static let xs: CGFloat = 8
    /// 12 — row vertical padding, card caption inset.
    static let sm: CGFloat = 12
    /// 16 — page margin.
    static let md: CGFloat = 16
    /// 18 — inset inside a node plate. Every value on Run starts here.
    static let plate: CGFloat = 18
    /// 20 — roomier standalone screens.
    static let lg: CGFloat = 20
    /// 24 — sheet margin, between sections.
    static let xl: CGFloat = 24
    /// 32 — around a full-page empty state.
    static let xxl: CGFloat = 32
}

/// Corner radius tiers (always `style: .continuous`). Native controls and sheets set their own corners.
enum PortalRadius {
    /// 5 — film strip frames, aspect ratio swatches.
    static let micro: CGFloat = 5
    /// 8 — inline thumbnails.
    static let small: CGFloat = 8
    /// 13 — list thumbnails, tiles, fields.
    static let medium: CGFloat = 13
    /// 20 — a small picture of a whole page.
    static let page: CGFloat = 20
    /// 24 — node plates, a result on Run.
    static let large: CGFloat = 24
    /// 30 — the cover on Workflows.
    static let xlarge: CGFloat = 30
}

/// Floating chrome. The top controls, the dock and every page inset are derived from these.
enum PortalChrome {
    static let control: CGFloat = 44
    static let margin: CGFloat = 16
    /// Between two neighbouring glass controls.
    static let gap: CGFloat = 8
    /// Between the control row and the search field.
    static let searchGap: CGFloat = 10
    /// Between the lowest top control and the page content.
    static let contentGap: CGFloat = 16
    /// Where the controls at the top of a screen start. The safe area below an island keeps a distance of its own. A
    /// plain status bar ends right where it does.
    static func controlsTop(_ safeTop: CGFloat) -> CGFloat { safeTop > 24 ? safeTop - PortalSpacing.xxs : safeTop + PortalSpacing.xxs }
    static let dockTabs: CGFloat = 62
    static let dockCompact: CGFloat = 56
    /// Distance from the screen bottom to the dock, as the system tab bar sits.
    static let dockBottom: CGFloat = 21
    /// Between the dock and the keyboard.
    static let dockKeyboardGap: CGFloat = 8
    /// What a page keeps free at the screen bottom, dock included.
    static let dockRoom: CGFloat = 124
    /// A page goes out of sight from the upper edge of the dock to its middle, counted from the screen bottom.
    static let dockFade: ClosedRange<CGFloat> = (dockBottom + dockTabs / 2)...(dockBottom + dockTabs + 4)
    /// The row with Done stands in the place of the dock while someone types. A page goes out of sight above it.
    static let keyboardFade: ClosedRange<CGFloat> = (dockKeyboardGap + control)...(dockKeyboardGap + control + 16)
    /// What a page keeps free above the keyboard, that row included. The line that is written stays above it.
    static let keyboardRoom: CGFloat = 72
    /// A notice floats this far above the screen bottom.
    static let toastBottom: CGFloat = 104
    /// The dock never grows wider than a phone.
    static let dockMaxWidth: CGFloat = 370
}

// MARK: - Colour

/// Semantic colour roles, resolved per appearance and for increased contrast.
enum PortalTheme {
    private static func dynamic(_ light: UIColor, _ dark: UIColor, strong: (UIColor, UIColor)? = nil) -> UIColor {
        UIColor { traits in
            let isDark = traits.userInterfaceStyle == .dark
            if let strong, traits.accessibilityContrast == .high { return isDark ? strong.1 : strong.0 }
            return isDark ? dark : light
        }
    }

    /// Black on paper, near-white on graphite, at one strength per appearance.
    private static func inkTone(_ light: CGFloat, _ dark: CGFloat, strong: CGFloat) -> UIColor {
        dynamic(
            UIColor(rgb: 0x0D0D0F, alpha: light), UIColor(rgb: 0xF5F5F6, alpha: dark),
            strong: (UIColor(rgb: 0x0D0D0F, alpha: strong), UIColor(rgb: 0xF5F5F6, alpha: strong))
        )
    }

    // MARK: Ground
    /// The ground under every page. The light of the work is painted on top of it.
    static let canvasUIColor = dynamic(UIColor(rgb: 0xF3F3F4), UIColor(rgb: 0x0A0A0B), strong: (.white, .black))
    static let canvas = Color(uiColor: canvasUIColor)
    /// A node plate. It lets the light through.
    static let plateUIColor = dynamic(
        UIColor(white: 1, alpha: 0.72), UIColor(rgb: 0x222226, alpha: 0.60),
        strong: (.white, UIColor(rgb: 0x1C1C1F))
    )
    static let plate = Color(uiColor: plateUIColor)
    static let plateEdge = Color(uiColor: dynamic(
        UIColor(rgb: 0x0D0D0F, alpha: 0.05), UIColor(white: 1, alpha: 0.055),
        strong: (UIColor(rgb: 0x0D0D0F, alpha: 0.4), UIColor(white: 1, alpha: 0.4))
    ))
    /// An opaque step above the ground: sheets, a lifted part of a control.
    static let raise = Color(uiColor: dynamic(.white, UIColor(rgb: 0x29292C)))
    /// Sheets sit on the ground colour, one step brighter in the dark.
    static let sheetUIColor = dynamic(UIColor(rgb: 0xF6F6F7), UIColor(rgb: 0x161618), strong: (.white, .black))
    static let sheet = Color(uiColor: sheetUIColor)

    // MARK: Text
    static let inkUIColor = inkTone(1, 1, strong: 1)
    static let ink = Color(uiColor: inkUIColor)
    /// Names, supporting text, unselected tabs.
    static let ink2 = Color(uiColor: inkTone(0.62, 0.62, strong: 0.82))
    /// Chevrons and quiet marks. Never the only carrier of meaning.
    static let ink3 = Color(uiColor: inkTone(0.40, 0.38, strong: 0.62))
    /// Tracks under a value.
    static let ink4 = Color(uiColor: inkTone(0.14, 0.17, strong: 0.34))

    // MARK: Fills & separators
    static let line = Color(uiColor: dynamic(
        UIColor(rgb: 0x0D0D0F, alpha: 0.09), UIColor(white: 1, alpha: 0.09),
        strong: (UIColor(rgb: 0x0D0D0F, alpha: 0.42), UIColor(white: 1, alpha: 0.42))
    ))
    static let fill = Color(uiColor: dynamic(UIColor(rgb: 0x0D0D0F, alpha: 0.055), UIColor(white: 1, alpha: 0.075)))
    static let fillStrong = Color(uiColor: dynamic(UIColor(rgb: 0x0D0D0F, alpha: 0.10), UIColor(white: 1, alpha: 0.13)))

    // MARK: Signal (the only colour the interface owns)
    /// Generate, progress and the value being adjusted. Never decoration, never selection.
    static let signalUIColor = dynamic(UIColor(rgb: 0xEA5414), UIColor(rgb: 0xF2601F))
    static let signal = Color(uiColor: signalUIColor)
    static let signalHigh = Color(uiColor: dynamic(UIColor(rgb: 0xFF7F42), UIColor(rgb: 0xFF9258)))
    /// Signal-coloured text, deep enough to read on paper.
    static let signalText = Color(uiColor: dynamic(
        UIColor(rgb: 0xC4460F), UIColor(rgb: 0xFF9563), strong: (UIColor(rgb: 0x9A3208), UIColor(rgb: 0xFFB08A))
    ))
    static let onSignal = Color.white

    // MARK: Errors and deletion
    static let dangerUIColor = dynamic(
        UIColor(rgb: 0xCF3027), UIColor(rgb: 0xFF6F63), strong: (UIColor(rgb: 0x8E1A14), UIColor(rgb: 0xFFA9A1))
    )
    static let danger = Color(uiColor: dangerUIColor)
    static let errorText = danger

    // MARK: Over media
    static let onMedia = Color.white
    static let mediaOverlay = Color.black.opacity(0.45)
    static let mediaLine = Color.white.opacity(0.24)
    static let shadow = Color.black.opacity(0.12)

    // MARK: Type
    /// For places that need a `Font` value. Views use `.portalFont`, which also scales the display roles.
    static func font(_ style: PortalTextStyle, weight: Font.Weight? = nil) -> Font {
        let design: Font.Design = style.isMonospace ? .monospaced : .default
        let weight = weight ?? style.defaultWeight
        return style.isBetweenStyles
            ? .system(size: style.pointSize, weight: weight, design: design)
            : .system(style.systemStyle, design: design, weight: weight)
    }

    // MARK: Targets
    /// Every interactive target is at least 44 × 44.
    static let minTouchTarget: CGFloat = 44
}

extension UIColor {
    convenience init(rgb: UInt32, alpha: CGFloat = 1) {
        self.init(
            red: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: alpha
        )
    }
}

private struct PortalTypeModifier: ViewModifier {
    private let style: PortalTextStyle
    private let weight: Font.Weight?
    @ScaledMetric private var size: CGFloat

    init(style: PortalTextStyle, weight: Font.Weight?) {
        self.style = style
        self.weight = weight
        _size = ScaledMetric(wrappedValue: style.pointSize, relativeTo: style.systemStyle)
    }

    func body(content: Content) -> some View {
        content
            .font(style.isBetweenStyles
                ? .system(size: size, weight: weight ?? style.defaultWeight)
                : PortalTheme.font(style, weight: weight))
            .tracking(style.tracking)
    }
}

extension View {
    /// The only way to set text style in Portal: a role from the ramp, scaled with Dynamic Type.
    func portalFont(_ style: PortalTextStyle, weight: Font.Weight? = nil) -> some View {
        modifier(PortalTypeModifier(style: style, weight: weight))
    }
}
