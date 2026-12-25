import SwiftUI

/// A seed stays, or is new for every run. Its number only matters while it stays.
struct NodeSeedRow: View {
    let bench: NodeBench
    let key: String
    let name: String
    let seed: Int
    var style = NodeRow.Style.single

    var body: some View {
        let isRandom = bench.isRandom(key), reading = isRandom ? "Random" : String(seed)
        PortalRowMenu {
            NodeSeedMenu(bench: bench, key: key, name: name, seed: seed)
        } row: {
            NodeLine(name: name, style: style) {
                HStack(spacing: PortalSpacing.xs) {
                    NodeValueText(reading, isLoud: style == .line)
                    PortalIcon(.dice, size: .sm, color: PortalTheme.ink3)
                }
            }
        }
        .accessibilityLabel(name)
        .accessibilityValue(isRandom ? "Random" : "Fixed, \(seed)")
        .accessibilityIdentifier("seed.mode.\(bench.node.id)")
    }
}

struct NodeSeedMenu: View {
    let bench: NodeBench
    let key: String
    let name: String
    let seed: Int

    var body: some View {
        let isRandom = bench.isRandom(key)
        Section {
            Toggle("Fixed", isOn: Binding(get: { !isRandom }, set: { _ in bench.setSeed(nil, isRandom: false, for: key) }))
            Toggle(isOn: Binding(get: { isRandom }, set: { _ in bench.setSeed(nil, isRandom: true, for: key) })) {
                Text("Random")
                Text("A new seed for every run")
            }
        }
        Button { bench.setSeed(bench.newSeed(key), isRandom: false, for: key) } label: { PortalLabel("New Seed", glyph: .dice) }
        Button { bench.typeSeed(seed, for: key, named: name) } label: { PortalLabel("Enter Seed", glyph: .keyboard) }
    }
}

/// The system's own colour well, and the hex value beside it.
struct NodeColorRow: View {
    let bench: NodeBench
    let key: String
    let name: String
    let color: Int
    var style = NodeRow.Style.single
    @Environment(\.nodeMargin) private var margin

    var body: some View {
        let hex = PortalColorValue.colorIntToHex(color)
        Button { bench.typeColor(color, for: key, named: name) } label: {
            NodeLine(name: name, remark: bench.remark(key), style: style) {
                NodeValueText(hex, isLoud: style == .line).padding(.trailing, 28 + PortalSpacing.xs)
            }
        }
        .buttonStyle(PortalRowHighlightStyle())
        .accessibilityLabel(name)
        .accessibilityValue(hex)
        .accessibilityIdentifier("node.color.hex")
        .overlay(alignment: .trailing) {
            ColorPicker(name, selection: well, supportsOpacity: false)
                .labelsHidden()
                .frame(minWidth: PortalChrome.control, minHeight: PortalChrome.control)
                .padding(.trailing, margin - PortalSpacing.xs)
                .accessibilityIdentifier("node.color.picker")
        }
    }

    private var well: Binding<Color> {
        Binding {
            PortalColorValue.color(color)
        } set: { next in
            if let value = PortalColorValue.integer(next) { bench.write(.int(value), to: key) }
        }
    }
}

extension PortalColorValue {
    static func color(_ value: Int) -> Color { Color(uiColor: UIColor(rgb: UInt32(clamping: min(maxColor, max(0, value))))) }

    static func integer(_ color: Color) -> Int? {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0
        guard UIColor(color).getRed(&red, green: &green, blue: &blue, alpha: nil) else { return nil }
        let parts = [red, green, blue].map { Int((min(1, max(0, $0)) * 255).rounded()) }
        return parts[0] << 16 | parts[1] << 8 | parts[2]
    }
}

/// What a value comes to, or what is wrong with it.
struct NodeRemark: Equatable {
    let text: String
    var isProblem = false
}

extension NodeBench {
    func remark(_ key: String) -> NodeRemark? {
        if case .choice(_, let current, let takesOwn) = control(key), !takesOwn, !current.isEmpty,
           let offered = schema(key)?.options, !offered.isEmpty, !offered.contains(current) {
            return NodeRemark(text: "Not offered by this server", isProblem: true)
        }
        if let text = NodeNote.of(key, in: node) { return NodeRemark(text: text) }
        return place == .page ? hint(key).map { NodeRemark(text: $0) } : nil
    }

    func typeSeed(_ seed: Int, for key: String, named name: String) {
        let range = seedRange(key)
        actions.desk.entry = NodeEntry(
            title: name, text: String(seed),
            hint: "\(range.lowerBound.formatted(.number.grouping(.never))) – \(range.upperBound.formatted(.number.grouping(.never)))",
            keyboard: range.lowerBound < 0 ? .numbersAndPunctuation : .numberPad, identifier: "seed.input.\(node.id)",
            accepts: { Int($0.trimmingCharacters(in: .whitespaces)).map(range.contains) == true }
        ) { text in
            setSeed(Int(text.trimmingCharacters(in: .whitespaces)), isRandom: false, for: key)
        }
    }

    func typeColor(_ color: Int, for key: String, named name: String) {
        actions.desk.entry = NodeEntry(
            title: name, text: PortalColorValue.colorIntToHex(color), placeholder: "#FFFFFF", keyboard: .asciiCapable,
            accepts: { PortalColorValue.parseHexColor($0) != nil }
        ) { text in
            if let next = PortalColorValue.parseHexColor(text) { set(.int(next), to: key) }
        }
    }
}
