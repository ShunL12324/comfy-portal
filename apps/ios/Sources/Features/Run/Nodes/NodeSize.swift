import SwiftUI

/// Width and height over one ruler, and below them the shapes people ask for.
struct NodeSize: View {
    let bench: NodeBench
    var isUnderHeader = false

    var body: some View {
        VStack(spacing: 0) {
            NodeNumbers(bench: bench, numbers: bench.numbers(["width", "height"]), isUnderHeader: isUnderHeader)
            let shapes = NodeShape.offered(by: bench)
            if shapes.count > 1 {
                HStack(spacing: 0) {
                    ForEach(shapes) { shape in
                        NodeShapeButton(shape: shape, isOn: shape.matches(bench.node.editableDimensions(schemas: bench.schemas))) {
                            bench.change { inputs in
                                inputs["width"] = .int(shape.size.width)
                                inputs["height"] = .int(shape.size.height)
                            }
                            PortalHaptics.selection()
                        }
                    }
                }
                .padding(.horizontal, 10)
                .padding(.top, 2)
                .padding(.bottom, 10)
            }
        }
    }
}

/// A picture format with the size that models are trained on.
struct NodeShape: Identifiable {
    let name: String
    let size: NodeDimensionRules.Size
    var id: String { name }

    private static let pictures = [
        ("1:1", 1024, 1024), ("4:5", 1024, 1280), ("3:4", 864, 1152), ("2:3", 1024, 1536), ("9:16", 720, 1280), ("16:9", 1280, 720)
    ]
    private static let clips = [("16:9", 1280, 720), ("4:3", 960, 720), ("1:1", 960, 960), ("9:16", 720, 1280)]

    /// Fitted to the grid of the server. One that it would bend out of shape is not offered.
    @MainActor
    static func offered(by bench: NodeBench) -> [NodeShape] {
        guard let width = bench.number("width")?.scale.spec, let height = bench.number("height")?.scale.spec else { return [] }
        return offered(classType: bench.node.classType, rules: NodeDimensionRules(width: width, height: height))
    }

    static func offered(classType: String, rules: NodeDimensionRules) -> [NodeShape] {
        let type = classType.lowercased(), isClip = type.hasPrefix("wan") || type.contains("video")
        return (isClip ? clips : pictures).compactMap { name, width, height in
            let size = rules.preset(width: width, height: height), wanted = Double(width) / Double(height)
            guard let aspect = size.aspect, abs(aspect / wanted - 1) <= 0.025 else { return nil }
            return NodeShape(name: name, size: size)
        }
    }

    func matches(_ current: NodeDimensionRules.Size?) -> Bool {
        guard let own = size.aspect, let aspect = current?.aspect else { return false }
        return abs(aspect / own - 1) < 0.012
    }
}

private struct NodeShapeButton: View {
    let shape: NodeShape
    let isOn: Bool
    let action: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let outline = RoundedRectangle(cornerRadius: PortalRadius.micro - 1, style: .continuous)
        // Every shape covers the same area, so none looks more important.
        let unit = 25 / sqrt(Double(shape.size.width * shape.size.height))
        Button(action: action) {
            VStack(spacing: 6) {
                outline
                    .fill(isOn ? PortalTheme.ink : .clear)
                    .overlay { outline.strokeBorder(isOn ? PortalTheme.ink : PortalTheme.ink3, lineWidth: 1.6) }
                    .frame(width: Double(shape.size.width) * unit, height: Double(shape.size.height) * unit)
                    .scaleEffect(isOn ? 1.12 : 1)
                    .animation(PortalMotion.pop.animation(reduceMotion), value: isOn)
                Text(verbatim: shape.name)
                    .portalFont(.caption)
                    .monospacedDigit()
                    .foregroundStyle(isOn ? PortalTheme.ink : PortalTheme.ink2)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    // Six names share the row. One that shrinks alone leaves the line.
                    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            }
            .padding(.bottom, 5)
            .frame(maxWidth: .infinity, minHeight: 60, alignment: .bottom)
            .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle(scale: 0.92))
        .accessibilityLabel("\(shape.name), \(shape.size.width) by \(shape.size.height)")
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier("node.resolution.preset.\(shape.name)")
    }
}
