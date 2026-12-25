import SwiftUI

// MARK: - Lists on a sheet
// Rows lie on the sheet itself, without a box around them. A hairline that starts under the words keeps them
// apart, a quiet heading keeps groups apart.

struct PortalListHeader: View {
    let title: String
    var isFirst = false

    var body: some View {
        Text(verbatim: title)
            .portalFont(.footnote, weight: .semibold)
            .monospacedDigit()
            .foregroundStyle(PortalTheme.ink2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, isFirst ? 6 : 26)
            .padding(.bottom, 6)
            .padding(.horizontal, PortalSpacing.xl)
            .accessibilityAddTraits(.isHeader)
    }
}

/// What a row is, what belongs to it, and what stands at its end.
struct PortalListRow<Lead: View, Trail: View>: View {
    let title: String
    var detail: String?
    var detailColor = PortalTheme.ink2
    /// Marks what was searched for.
    var query = ""
    /// Switched off: the name steps back, the line below says why.
    var isOff = false
    /// A row below another one.
    var hasLine = false
    /// The room before the words. The line above the row starts behind it.
    let leadWidth: CGFloat
    @ViewBuilder let lead: () -> Lead
    @ViewBuilder let trailing: () -> Trail
    @Environment(\.dynamicTypeSize) private var typeSize

    static var gap: CGFloat { 14 }

    /// Large text takes the whole width.
    private var showsLead: Bool { leadWidth > 0 && !typeSize.isAccessibilitySize }

    var body: some View {
        HStack(spacing: Self.gap) {
            if showsLead {
                lead()
                    .opacity(isOff ? 0.42 : 1)
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 3) {
                PortalMatchText(text: title, query: query, wrapsFilename: true)
                    .portalFont(.callout)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    .foregroundStyle(PortalTheme.ink)
                    .opacity(isOff ? 0.42 : 1)
                    .lineSpacing(2)
                if let detail, !detail.isEmpty {
                    PortalMatchText(text: detail, query: query, wrapsFilename: true)
                        .portalFont(.footnote)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                        .monospacedDigit()
                        .foregroundStyle(detailColor)
                        .lineSpacing(2)
                }
            }
            .truncationMode(.middle)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            trailing()
        }
        .padding(.vertical, 11)
        .padding(.horizontal, PortalSpacing.xl)
        .frame(minHeight: 58)
        .overlay(alignment: .top) {
            if hasLine {
                PortalHairline()
                    .padding(.leading, PortalSpacing.xl + (showsLead ? leadWidth + Self.gap : 0))
                    .padding(.trailing, PortalSpacing.xl)
            }
        }
        .contentShape(Rectangle())
    }
}

extension PortalListRow where Lead == PortalListGlyph {
    init(
        glyph: PortalGlyph? = nil, title: String, detail: String? = nil, query: String = "", isOff: Bool = false,
        hasLine: Bool = false, @ViewBuilder trailing: @escaping () -> Trail
    ) {
        self.init(
            title: title, detail: detail, query: query, isOff: isOff, hasLine: hasLine,
            leadWidth: glyph == nil ? 0 : PortalSpacing.lg, lead: { PortalListGlyph(glyph: glyph) }, trailing: trailing
        )
    }
}

extension PortalListRow where Lead == PortalListGlyph, Trail == PortalListChevron {
    init(glyph: PortalGlyph? = nil, title: String, detail: String? = nil, query: String = "", isOff: Bool = false, hasLine: Bool = false) {
        self.init(glyph: glyph, title: title, detail: detail, query: query, isOff: isOff, hasLine: hasLine) { PortalListChevron() }
    }
}

extension PortalListRow {
    /// A small picture stands for the row.
    init<Picture: View>(
        title: String, detail: String? = nil, detailColor: Color = PortalTheme.ink2, query: String = "", isOff: Bool = false,
        hasLine: Bool = false, size: PortalThumbSize = .row, @ViewBuilder thumb: @escaping () -> Picture,
        @ViewBuilder trailing: @escaping () -> Trail
    ) where Lead == PortalThumb<Picture> {
        self.init(
            title: title, detail: detail, detailColor: detailColor, query: query, isOff: isOff, hasLine: hasLine,
            leadWidth: size.width, lead: { PortalThumb(size, picture: thumb) }, trailing: trailing
        )
    }
}

/// Something to read: a quiet name over what it says.
struct PortalValueRow: View {
    let label: String
    let value: String
    var hasLine = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(verbatim: label)
                .portalFont(.footnote)
                .foregroundStyle(PortalTheme.ink2)
            Text(verbatim: value)
                .portalFont(.callout)
                .monospacedDigit()
                .lineSpacing(3)
                .foregroundStyle(PortalTheme.ink)
                .textSelection(.enabled)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 11)
        .padding(.horizontal, PortalSpacing.xl)
        .overlay(alignment: .top) { if hasLine { PortalHairline().padding(.horizontal, PortalSpacing.xl) } }
        .accessibilityElement(children: .combine)
    }
}

struct PortalListGlyph: View {
    let glyph: PortalGlyph?

    var body: some View {
        if let glyph {
            PortalIcon(glyph, size: .md, color: PortalTheme.ink).frame(width: PortalSpacing.lg)
        }
    }
}

struct PortalThumbSize {
    let width: CGFloat, height: CGFloat, radius: CGFloat

    /// In a list, for a file or a model, for the run in progress.
    static let row = Self(width: 40, height: 50, radius: 10)
    static let file = Self(width: 54, height: 66, radius: PortalRadius.medium)
    static let hero = Self(width: 72, height: 90, radius: 15)
}

/// A picture with the edge every small picture has.
struct PortalThumb<Picture: View>: View {
    let size: PortalThumbSize
    let picture: () -> Picture

    init(_ size: PortalThumbSize, @ViewBuilder picture: @escaping () -> Picture) {
        self.size = size
        self.picture = picture
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size.radius, style: .continuous)
        PortalTheme.fill
            .overlay { picture() }
            .frame(width: size.width, height: size.height)
            .clipShape(shape)
            .overlay { shape.strokeBorder(PortalTheme.line, lineWidth: 0.5) }
    }
}

/// The choice that holds now.
struct PortalListCheck: View {
    let isOn: Bool

    var body: some View {
        PortalIcon(.check, size: .md, color: PortalTheme.ink)
            .opacity(isOn ? 1 : 0)
            .accessibilityHidden(true)
    }
}

/// The row opens a page.
struct PortalListChevron: View {
    var body: some View {
        PortalIcon(.chevronRight, size: .sm, color: PortalTheme.ink3).accessibilityHidden(true)
    }
}

/// What holds now, before the way to the page that changes it.
struct PortalListValue: View {
    enum Tone { case plain, missing, wrong }

    let text: String
    var tone = Tone.plain
    var glyph: PortalGlyph = .chevronRight

    var body: some View {
        HStack(spacing: 6) {
            Text(verbatim: text)
                .portalFont(.subheadline)
                .monospacedDigit()
                .lineLimit(1)
                .foregroundStyle(tone == .plain ? PortalTheme.ink2 : tone == .missing ? PortalTheme.signalText : PortalTheme.errorText)
            PortalIcon(glyph, size: .sm, color: PortalTheme.ink3).accessibilityHidden(true)
        }
        .fixedSize()
    }
}

/// Something to know: a picture for the eye, a name, and two or three sentences.
struct PortalInfoRow: View {
    let glyph: PortalGlyph
    let title: String
    let text: String
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            if !typeSize.isAccessibilitySize {
                PortalIcon(glyph, size: .md, color: PortalTheme.ink).frame(width: PortalSpacing.lg).padding(.top, 1)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: title).portalFont(.callout, weight: .semibold).foregroundStyle(PortalTheme.ink)
                Text(verbatim: text).portalFont(.subheadline).lineSpacing(3).foregroundStyle(PortalTheme.ink2)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.top, PortalSpacing.xs)
        .padding(.bottom, PortalSpacing.md)
        .padding(.horizontal, PortalSpacing.xl)
        .accessibilityElement(children: .combine)
    }
}

/// A row that opens a menu. A menu that comes from something as wide as its sheet takes the place of the whole
/// sheet while it is open, so what opens it ends short of both edges. The row looks and lights up as wide as any other.
struct PortalRowMenu<Items: View, Row: View>: View {
    @ViewBuilder let items: () -> Items
    @ViewBuilder let row: () -> Row

    private var short: CGFloat { PortalSpacing.md }

    var body: some View {
        Menu(content: items) { row().padding(.horizontal, -short) }
            .buttonStyle(PortalRowHighlightStyle(overhang: short))
            .padding(.horizontal, short)
    }
}

/// One of several, in a menu: its name, what it means, and a check at the one that holds.
struct PortalMenuChoice: View {
    let title: String
    var detail: String?
    let isOn: Bool
    let action: () -> Void

    var body: some View {
        Toggle(isOn: Binding(get: { isOn }, set: { _ in if !isOn { action() } })) {
            Text(verbatim: title)
            if let detail { Text(verbatim: detail) }
        }
    }
}

/// The whole row turns the switch.
struct PortalSwitchRow: View {
    var glyph: PortalGlyph?
    let title: String
    var detail: String?
    let isOn: Bool
    var hasLine = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            PortalListRow(glyph: glyph, title: title, detail: detail, hasLine: hasLine) { PortalSwitchMark(isOn: isOn) }
        }
        .buttonStyle(PortalRowHighlightStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([title, detail].compactMap { $0 }.joined(separator: ", "))
        .accessibilityValue(isOn ? "On" : "Off")
        .accessibilityAddTraits([.isButton, .isToggle])
    }
}

// MARK: - Rows that can be pulled aside

extension View {
    /// A system list that looks like any other page: no lines, no ground of its own.
    func portalPlainList() -> some View {
        listStyle(.plain)
            .scrollContentBackground(.hidden)
            .environment(\.defaultMinListRowHeight, 0)
            .environment(\.defaultMinListHeaderHeight, 0)
            .contentMargins(.vertical, 0, for: .scrollContent)
    }

    /// A row of such a list brings its own room and its own line.
    func portalPlainRow() -> some View {
        listRowInsets(EdgeInsets())
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
    }
}
