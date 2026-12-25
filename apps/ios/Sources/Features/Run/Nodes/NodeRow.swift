import SwiftUI

/// One input on one line: its name, its value, and the way to change it.
struct NodeRow: View {
    /// On its own a value takes the name of its node. In a list the names are quieter and the lines closer.
    enum Style { case single, line }

    let bench: NodeBench
    let key: String
    let name: String
    var style = Style.single
    @State private var dial = NumberDial()

    var body: some View {
        switch bench.control(key) {
        case .number: if let number = bench.number(key)?.named(name) { numberRow(number) }
        case .choice(let options, let current, let takesOwn): choiceRow(options, current: current, takesOwn: takesOwn)
        case .pair(let off, let on, let isOn): pairRow(off: off, on: on, isOn: isOn)
        case .toggle(let isOn, let on, let off): toggleRow(isOn: isOn) { bench.set(isOn ? off : on, to: key) }
        case .seed(let seed): NodeSeedRow(bench: bench, key: key, name: name, seed: seed, style: style)
        case .line(let text): textRow(text) { bench.type(text, for: key, named: name) }
        case .text: textRow(bench.node.inputs[key]?.stringValue ?? "") { bench.actions.desk.text = NodeText(key: key, title: name, bench: bench) }
        case .secret(let isSet): secretRow(isSet: isSet)
        case .color(let color): NodeColorRow(bench: bench, key: key, name: name, color: color, style: style)
        case .model(let request): NodeModelRow(bench: bench, request: request, name: name)
        case .media(let descriptor): NodeMediaRow(bench: bench, key: key, descriptor: descriptor, name: name)
        case .kept(let value): keptRow(value)
        case nil: EmptyView()
        }
    }

    private func line<Trailing: View>(@ViewBuilder _ trailing: @escaping () -> Trailing) -> some View {
        NodeLine(name: name, remark: bench.remark(key), style: style, trailing: trailing)
    }

    // MARK: Numbers

    private func numberRow(_ number: NodeNumber) -> some View {
        let link = NumberLink(bench: bench, dial: dial)
        return VStack(spacing: 0) {
            line {
                if style == .line {
                    HStack(spacing: PortalSpacing.xs) {
                        NodeValueText(number.spoken, isLoud: number.word == nil, color: link.isOpen(number) ? PortalTheme.signalText : nil)
                            .overlay(alignment: .leading) {
                                NumberTypeButton(number: number, link: link).offset(x: -PortalChrome.control, y: 4)
                            }
                        PortalIcon(.sliders, size: .sm, color: PortalTheme.ink3)
                    }
                } else if let word = number.word, !link.isOpen(number) {
                    NodeValueText(word)
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: 0) {
                        NumberDigits(number: number, link: link, style: .reading)
                        if let unit = number.unit {
                            Text(verbatim: unit)
                                .portalFont(.subheadline)
                                .foregroundStyle(PortalTheme.ink2)
                                .padding(.leading, unit.first?.isLetter == true ? 5 : 1)
                        }
                    }
                    .overlay(alignment: .leading) {
                        NumberTypeButton(number: number, link: link).offset(x: -PortalChrome.control, y: 4)
                    }
                }
            }
            .numberControl(link, number)
            NumberTray(dial: dial, name: number.name, identifier: number.identifier)
        }
        .numberDial(link, [number])
    }

    // MARK: Choices

    @ViewBuilder
    private func choiceRow(_ options: [String], current: String, takesOwn: Bool) -> some View {
        let reading = current.isEmpty ? "Choose" : bench.words(current, for: key)
        if takesOwn || options.count > 14 || options.isEmpty {
            Button { bench.pick(options, current: current, takesOwn: takesOwn, for: key, named: name) } label: {
                line { choice(reading) }
            }
            .buttonStyle(PortalRowHighlightStyle())
            .nodeValue(name, reading, bench.identifier(key))
        } else {
            menu(reading) {
                Picker(name, selection: Binding(get: { current }, set: { bench.choose($0, for: key) })) {
                    ForEach(options, id: \.self) { Text(verbatim: bench.words($0, for: key)).tag($0) }
                }
            }
        }
    }

    private func pairRow(off: String, on: String, isOn: Bool) -> some View {
        menu(isOn ? on : off) {
            Picker(name, selection: Binding(get: { isOn }, set: { next in
                PortalHaptics.selection()
                bench.set(.bool(next), to: key)
            })) {
                Text(verbatim: off).tag(false)
                Text(verbatim: on).tag(true)
            }
        }
    }

    private func menu<Items: View>(_ reading: String, @ViewBuilder items: @escaping () -> Items) -> some View {
        PortalRowMenu {
            items().pickerStyle(.inline).labelsHidden()
        } row: {
            line { choice(reading) }
        }
        .nodeValue(name, reading, bench.identifier(key))
    }

    private func choice(_ reading: String) -> some View {
        HStack(spacing: PortalSpacing.xs) {
            NodeValueText(reading, isLoud: style == .line)
            PortalIcon(.chevronDown, size: .sm, color: PortalTheme.ink3)
        }
    }

    private func toggleRow(isOn: Bool, change: @escaping () -> Void) -> some View {
        Button {
            PortalHaptics.selection()
            change()
        } label: {
            line { PortalSwitchMark(isOn: isOn) }
        }
        .buttonStyle(PortalRowHighlightStyle())
        .accessibilityLabel(name)
        .accessibilityValue(isOn ? "On" : "Off")
        .accessibilityAddTraits(.isToggle)
        .accessibilityIdentifier("run.bool.\(bench.node.id).\(key)")
    }

    // MARK: Words

    private func textRow(_ text: String, edit: @escaping () -> Void) -> some View {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: " ")
        return Button(action: edit) {
            line { NodeValueText(words.isEmpty ? "Not set" : words, isLoud: style == .line && !words.isEmpty) }
        }
        .buttonStyle(PortalRowHighlightStyle())
        .nodeValue(name, words.isEmpty ? "Not set" : words, "run.text.\(bench.node.id).\(key)")
    }

    private func secretRow(isSet: Bool) -> some View {
        Button { bench.typeSecret(for: key, named: name, isSet: isSet) } label: {
            line { NodeValueText(isSet ? "••••••••" : "Not set") }
        }
        .buttonStyle(PortalRowHighlightStyle())
        .nodeValue(name, isSet ? "Private" : "Not set", "run.private.\(bench.node.id).\(key)")
    }

    /// Lists and objects of a custom node are carried along. Their contents are never printed: they can hold
    /// anything, credentials included.
    private func keptRow(_ value: NodeValue) -> some View {
        let reading: String
        switch value {
        case .array(let items): reading = "\(items.count) item\(items.count == 1 ? "" : "s")"
        case .object(let fields): reading = "\(fields.count) field\(fields.count == 1 ? "" : "s")"
        default: reading = "Not set"
        }
        return line { NodeValueText(reading) }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(name)
            .accessibilityValue(reading)
            .accessibilityHint("Edited in ComfyUI")
    }
}

extension View {
    fileprivate func nodeValue(_ name: String, _ value: String, _ identifier: String) -> some View {
        accessibilityLabel(name).accessibilityValue(value).accessibilityIdentifier(identifier)
    }
}

/// A name on the left, a value on the right. With large type the value moves below.
struct NodeLine<Trailing: View>: View {
    let name: String
    var remark: NodeRemark?
    var style = NodeRow.Style.single
    @ViewBuilder let trailing: () -> Trailing
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: PortalSpacing.xxs))
            : AnyLayout(NodeLineLayout())
        layout {
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: name)
                    .portalFont(style == .single ? .callout : .subheadline)
                    .foregroundStyle(style == .single ? PortalTheme.ink : PortalTheme.ink2)
                if let remark {
                    Text(verbatim: remark.text)
                        .portalFont(.footnote)
                        .monospacedDigit()
                        .foregroundStyle(remark.isProblem ? PortalTheme.errorText : PortalTheme.ink2)
                }
            }
            .lineSpacing(2)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            trailing()
        }
        .padding(.vertical, PortalSpacing.sm)
        .nodeMargins()
        .frame(minHeight: style == .single ? 58 : 50)
        .contentShape(Rectangle())
    }
}

/// A name keeps its line for as long as its value can do with less. A value that is cut in the middle anyway gives
/// way first, down to two fifths of the line; only then the name takes a second line.
struct NodeLineLayout: Layout {
    static let gap: CGFloat = 14
    static let share: CGFloat = 0.42

    static func trailing(_ line: CGFloat, name: CGFloat, value: CGFloat) -> CGFloat {
        min(value, max(line - gap - name, line * share))
    }

    private func sizes(_ width: CGFloat?, _ parts: Subviews) -> (name: CGSize, value: CGSize, line: CGFloat) {
        guard let first = parts.first else { return (.zero, .zero, 0) }
        let name = first.sizeThatFits(.unspecified)
        guard parts.count > 1 else {
            let line = width ?? name.width
            return (first.sizeThatFits(.init(width: line, height: nil)), .zero, line)
        }
        let value = parts[1].sizeThatFits(.unspecified)
        let line = width ?? name.width + Self.gap + value.width
        let end = parts[1].sizeThatFits(.init(width: Self.trailing(line, name: name.width, value: value.width), height: nil))
        return (first.sizeThatFits(.init(width: max(0, line - Self.gap - end.width), height: nil)), end, line)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let sizes = sizes(proposal.width.flatMap { $0.isFinite ? $0 : nil }, subviews)
        return CGSize(width: sizes.line, height: max(sizes.name.height, sizes.value.height))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let sizes = sizes(bounds.width, subviews)
        for (part, isValue) in zip(subviews, [false, true]) {
            let size = isValue ? sizes.value : sizes.name
            part.place(
                at: CGPoint(x: isValue ? bounds.maxX : bounds.minX, y: bounds.midY), anchor: isValue ? .trailing : .leading,
                proposal: .init(width: size.width, height: nil)
            )
        }
    }
}

/// Words as a value. File names and seeds keep both ends.
struct NodeValueText: View {
    let text: String
    let isLoud: Bool
    let color: Color?
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.hidesNodeValue) private var isHidden

    init(_ text: String, isLoud: Bool = false, color: Color? = nil) {
        self.text = text
        self.isLoud = isLoud
        self.color = color
    }

    var body: some View {
        Text(verbatim: text)
            .portalFont(.subheadline, weight: isLoud ? .medium : .regular)
            .monospacedDigit()
            .foregroundStyle(color ?? (isLoud ? PortalTheme.ink : PortalTheme.ink2))
            .opacity(isHidden ? 0 : 1)
            .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
            .truncationMode(.middle)
            .frame(maxWidth: typeSize.isAccessibilitySize ? .infinity : 190, alignment: typeSize.isAccessibilitySize ? .leading : .trailing)
            .fixedSize(horizontal: false, vertical: true)
    }
}
