import SwiftUI

/// Any number of LoRAs, one line each: its name picks another one, its strength turns, its switch turns it off.
struct NodeLoras: View {
    let bench: NodeBench

    var body: some View {
        let stack = LoraStack(bench.node)
        VStack(spacing: 0) {
            ForEach(Array(stack.layers.enumerated()), id: \.element.id) { index, layer in
                if index > 0 { PortalHairline().nodeMargins() }
                NodeLoraRow(bench: bench, layer: layer, index: index)
            }
            if !stack.layers.isEmpty { PortalHairline().nodeMargins() }
            Button {
                bench.actions.desk.model = RunModelTarget(
                    node: bench.node.id, request: .layer(stack.next, classType: bench.node.classType, adding: true)
                )
            } label: {
                HStack(spacing: PortalSpacing.xs) {
                    PortalIcon(.plus, size: .sm)
                    Text("Add LoRA").portalFont(.subheadline, weight: .medium)
                }
                .foregroundStyle(PortalTheme.ink)
                .frame(maxWidth: .infinity, minHeight: 50, alignment: .leading)
                .nodeMargins()
                .contentShape(Rectangle())
            }
            .buttonStyle(PortalRowHighlightStyle())
            .accessibilityIdentifier("powerlora.add")
        }
    }
}

private struct NodeLoraRow: View {
    let bench: NodeBench
    let layer: LoraLayer
    let index: Int
    @State private var dial = NumberDial()

    var body: some View {
        let strength = bench.strength(of: layer, isClip: false), clip = layer.clip == nil ? nil : bench.strength(of: layer, isClip: true)
        let link = NumberLink(bench: bench, dial: dial)
        VStack(spacing: 0) {
            HStack(spacing: PortalSpacing.xxs) {
                name
                if clip == nil {
                    NumberDigits(number: strength, link: link, style: .reading)
                        .frame(minWidth: 54, minHeight: 50, alignment: .trailing)
                        .overlay(alignment: .leading) { NumberTypeButton(number: strength, link: link).offset(x: -PortalSpacing.xxl, y: 4) }
                        .padding(.horizontal, PortalSpacing.xs)
                        .numberControl(link, strength)
                }
                switchButton
            }
            .frame(minHeight: 58)
            if let clip {
                NodeNumbers(bench: bench, numbers: [strength, clip])
            } else {
                NumberTray(dial: dial, name: strength.name, identifier: strength.identifier)
            }
        }
        .opacity(layer.isOn ? 1 : 0.5)
        .numberDial(link, [strength])
        .contextMenu {
            Button { pick() } label: { PortalLabel("Change LoRA", glyph: .layers) }
            Button(role: .destructive) { bench.removeLayer(layer) } label: { PortalLabel("Remove", glyph: .trash) }
        }
        .dropsLiftOnResize()
    }

    private func pick() {
        PortalKeyboardHelper.dismiss()
        bench.actions.desk.model = RunModelTarget(node: bench.node.id, request: .layer(layer.place, classType: bench.node.classType))
    }

    private var name: some View {
        let request = ModelPickerRequest.layer(layer.place, classType: bench.node.classType)
        let options = request.schema(in: bench.server.schemas)?.options ?? []
        let isMissing = NodeModelHelpers.isMissingModel(value: layer.name, options: options, fromServer: !options.isEmpty, isOptional: true)
        let split = NodeModelHelpers.splitModelLabel(layer.name)
        let title = NodeModelHelpers.isNoneModelValue(layer.name) ? "Choose LoRA" : NodeModelHelpers.displayStem(split.label)
        return Button(action: pick) {
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: title)
                    .portalFont(.callout)
                    .foregroundStyle(PortalTheme.ink)
                    .lineLimit(2)
                    .truncationMode(.middle)
                if isMissing || split.folderDescription != nil {
                    Text(verbatim: isMissing ? "Not installed on server" : split.folderDescription ?? "")
                        .portalFont(.footnote)
                        .foregroundStyle(isMissing ? PortalTheme.errorText : PortalTheme.ink2)
                        .lineLimit(1)
                }
            }
            .lineSpacing(2)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.vertical, 10)
            .nodeMargins(.leading)
            .frame(maxWidth: .infinity, minHeight: 58, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle(dim: 0.6))
        .accessibilityLabel("LoRA \(index + 1), \(title)")
        .accessibilityValue(isMissing ? "Not installed on server" : "")
        .accessibilityAction(named: "Remove") { bench.removeLayer(layer) }
        .accessibilityIdentifier("powerlora.pick.\(layer.place.name)")
    }

    private var switchButton: some View {
        Button {
            PortalHaptics.selection()
            bench.setLayer(.isOn(!layer.isOn), layer)
        } label: {
            PortalSwitchMark(isOn: layer.isOn)
                .nodeMargins(.trailing)
                .frame(minHeight: 58)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("LoRA \(index + 1)")
        .accessibilityValue(layer.isOn ? "On" : "Off")
        .accessibilityAddTraits(.isToggle)
        .accessibilityIdentifier("powerlora.enable.\(layer.place.name)")
    }
}

extension NodeBench {
    func strength(of layer: LoraLayer, isClip: Bool) -> NodeNumber {
        let spec = NumberFieldSpec(
            value: isClip ? layer.clip ?? layer.strength : layer.strength, min: -100, max: 100, step: 0.01,
            decimalPlaces: 2, isInteger: false
        )
        let part = isClip ? "clip" : "model"
        return NodeNumber(
            key: "\(layer.place.name).\(part)", name: layer.clip == nil ? "Strength" : isClip ? "CLIP" : "Model", unit: nil, zero: nil,
            scale: NumberScale(name: "strength_\(part)", spec: spec), isText: false,
            identifier: "powerlora.\(part).\(layer.place.name)", layer: .init(place: layer.place, isClip: isClip)
        )
    }

    func setLayer(_ part: LoraStack.Change, _ layer: LoraLayer) {
        change { inputs in
            let stack = LoraStack(inputs: inputs, classType: node.classType)
            if let value = stack.setting(part, at: layer.place) { inputs[layer.place.key] = value }
        }
    }

    /// Gone at once, and back with one tap.
    func removeLayer(_ layer: LoraLayer) {
        guard let before = current?.inputs else { return }
        PortalHaptics.impact(.light)
        change { $0 = LoraStack(inputs: $0, classType: node.classType).removing(layer.place) }
        store.showToast("LoRA removed", undo: { change { $0 = before } })
    }
}
