import SwiftUI

/// The parts of a list side by side. The chosen one is solid, the others stay fully readable.
struct PortalChips<Value: Hashable>: View {
    struct Choice {
        let value: Value
        let title: String
        var count: Int?
        var identifier: String = ""
    }

    @Binding var selection: Value
    let choices: [Choice]
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal) {
                HStack(spacing: 7) {
                    ForEach(choices, id: \.value) { choice in
                        let isOn = selection == choice.value
                        Button {
                            guard !isOn else { return }
                            PortalHaptics.selection()
                            withAnimation(PortalMotion.tap.animation(reduceMotion)) { selection = choice.value }
                        } label: {
                            PortalChip(title: choice.title, count: choice.count, isOn: isOn)
                        }
                        .buttonStyle(PortalPressStyle(scale: 0.95))
                        .accessibilityLabel(choice.title)
                        .accessibilityValue(choice.count.map { $0.formatted() } ?? "")
                        .accessibilityAddTraits(isOn ? .isSelected : [])
                        .accessibilityIdentifier(choice.identifier, isEnabled: !choice.identifier.isEmpty)
                        .id(choice.value)
                    }
                }
            }
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            .scrollIndicators(.hidden)
            .scrollClipDisabled()
            .onChange(of: selection) { _, choice in
                withAnimation(PortalMotion.tap.animation(reduceMotion)) { reader.scrollTo(choice) }
            }
        }
    }
}

struct PortalChip: View {
    /// Room for the finger above and below.
    static let slack: CGFloat = 5

    let title: String
    var count: Int?
    let isOn: Bool
    @Environment(\.accessibilityDifferentiateWithoutColor) private var differentiate

    var body: some View {
        HStack(spacing: 6) {
            if differentiate && isOn { PortalIcon(.check, size: .xs) }
            Text(verbatim: title).portalFont(.detail, weight: .medium)
            if let count {
                Text(count, format: .number).portalFont(.detail).monospacedDigit().opacity(0.6)
            }
        }
        .lineLimit(1)
        .fixedSize()
        .foregroundStyle(isOn ? PortalTheme.canvas : PortalTheme.ink)
        .padding(.horizontal, 13)
        .frame(minHeight: 34)
        .background(isOn ? PortalTheme.ink : PortalTheme.fill, in: Capsule())
        .padding(.vertical, Self.slack)
        .contentShape(Rectangle())
    }
}
