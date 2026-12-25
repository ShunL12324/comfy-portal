import SwiftUI

/// Connects the numbers of a group with the one dial they share.
@MainActor
struct NumberLink {
    let bench: NodeBench
    let dial: NumberDial

    func isOpen(_ number: NodeNumber) -> Bool { dial.isOpen && dial.key == number.key }

    func toggle(_ number: NodeNumber) {
        if isOpen(number) { close() } else { open(number) }
    }

    func open(_ number: NodeNumber) {
        PortalKeyboardHelper.dismiss()
        bench.edits.open = bench.field(number.key)
        dial.open(number.key, scale: number.scale, value: number.value) { bench.turn(number, to: $0) }
    }

    func close() {
        guard dial.isOpen else { return }
        if bench.edits.open == dial.key.map(bench.field) { bench.edits.open = nil }
        dial.close()
    }

    /// A finger across the number itself turns it without opening anything first.
    func drag(_ touch: PortalPan.Touch, _ number: NodeNumber) {
        if touch.phase == .began, !isOpen(number) { open(number) }
        dial.drag(touch, pitch: NumberDial.scrubPitch)
    }

    func step(_ number: NodeNumber, by ticks: Int) {
        if isOpen(number) { return dial.step(by: ticks) }
        bench.turn(number, to: number.scale.stepped(number.value, by: ticks))
    }
}

extension View {
    /// Keeps the dial in step with the page: one open ruler at a time, and the values as they are now.
    func numberDial(_ link: NumberLink, _ numbers: [NodeNumber]) -> some View {
        onChange(of: link.bench.edits.open) { _, open in
            if link.dial.isOpen, open != link.dial.key.map(link.bench.field) { link.dial.close() }
        }
        .onChange(of: numbers) { _, numbers in
            for number in numbers { link.dial.update(number.key, scale: number.scale, value: number.value) }
        }
        .onDisappear { link.close() }
    }

    /// The same gestures and the same words for VoiceOver wherever a number stands.
    func numberControl(_ link: NumberLink, _ number: NodeNumber) -> some View {
        contentShape(Rectangle())
            .onTapGesture { link.toggle(number) }
            .gesture(PortalPan { link.drag($0, number) })
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(number.name)
            .accessibilityValue(number.spoken)
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: link.step(number, by: 1)
                case .decrement: link.step(number, by: -1)
                @unknown default: break
                }
            }
            .accessibilityAction(named: "Type Value") { link.bench.type(number) }
            .accessibilityIdentifier(number.identifier)
    }
}

/// Two or three numbers over one ruler.
struct NodeNumbers: View {
    let bench: NodeBench
    let numbers: [NodeNumber]
    /// Below a header the numbers move up to its line.
    var isUnderHeader = false

    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var dial = NumberDial()

    var body: some View {
        let link = NumberLink(bench: bench, dial: dial)
        let isStacked = typeSize.isAccessibilitySize
        let layout = isStacked ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
        VStack(spacing: 0) {
            layout {
                ForEach(Array(numbers.enumerated()), id: \.element.key) { index, number in
                    NumberCell(number: number, link: link)
                        .overlay(alignment: .leading) {
                            if index > 0, !isStacked { divider(isSwap: isPair) }
                        }
                }
            }
            let open = numbers.first { $0.key == dial.key }
            NumberTray(dial: dial, name: open?.name ?? "", identifier: open?.identifier ?? "")
        }
        .padding(.top, isUnderHeader ? -PortalSpacing.xxs : 0)
        .numberDial(link, numbers)
    }

    /// Width and height, x and y: two values that can change places.
    private var isPair: Bool { numbers.count == 2 && bench.isPair(numbers[0].key, numbers[1].key) }

    @ViewBuilder
    private func divider(isSwap: Bool) -> some View {
        if isSwap {
            Button { bench.swap(numbers[0].key, numbers[1].key) } label: {
                PortalIcon(.swap, size: .sm, color: PortalTheme.ink3)
                    .frame(width: 34, height: PortalChrome.control)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PortalPressStyle(scale: 0.86))
            .accessibilityLabel("Swap Values")
            .accessibilityIdentifier("\(numbers[0].identifier).swap")
            .offset(x: -17, y: -PortalSpacing.md)
        } else {
            Rectangle()
                .fill(PortalTheme.line)
                .frame(width: 0.5)
                .padding(.top, 6)
                .padding(.bottom, 17)
                .accessibilityHidden(true)
        }
    }
}

/// The value is loud, its name is quiet, and a fine line shows how far up its usual range it stands.
private struct NumberCell: View {
    let number: NodeNumber
    let link: NumberLink

    @ScaledMetric(relativeTo: .title2) private var scale: CGFloat = 1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let isOpen = link.isOpen(number)
        VStack(alignment: .leading, spacing: 2) {
            reading(isOpen: isOpen)
                .frame(height: 30 * scale)
                .padding(.trailing, isOpen ? PortalSpacing.xl : 0)
            Text(verbatim: number.name)
                .portalFont(.footnote)
                .foregroundStyle(PortalTheme.ink2)
                .lineLimit(1)
                .minimumScaleFactor(0.85)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 3)
        .padding(.bottom, 28)
        .nodeMargins()
        .overlay(alignment: .bottom) {
            if let share = number.scale.share(of: number.value) {
                NumberLevel(share: share, isOn: isOpen)
                    .animation(link.dial.isRunning ? nil : PortalMotion.tap.animation(reduceMotion), value: share)
                    .nodeMargins()
                    .padding(.bottom, 15)
            }
        }
        .numberControl(link, number)
        .overlay(alignment: .topTrailing) { NumberTypeButton(number: number, link: link) }
    }

    /// A zero that stands for something says so until it is turned.
    @ViewBuilder
    private func reading(isOpen: Bool) -> some View {
        if let word = number.word, !isOpen {
            Text(verbatim: word).portalFont(.title3).foregroundStyle(PortalTheme.ink).lineLimit(1).minimumScaleFactor(0.6)
        } else {
            NumberDigits(number: number, link: link, style: .number)
        }
    }
}

/// How far a value stands up its range.
struct NumberLevel: View {
    let share: Double
    let isOn: Bool

    private struct Bar: Shape {
        var share: Double
        var animatableData: Double {
            get { share }
            set { share = newValue }
        }

        func path(in rect: CGRect) -> Path {
            guard share > 0 else { return Path() }
            return Capsule().path(in: CGRect(x: 0, y: 0, width: max(rect.height, rect.width * share), height: rect.height))
        }
    }

    var body: some View {
        Capsule()
            .fill(PortalTheme.ink4)
            .overlay { Bar(share: share).fill(isOn ? PortalTheme.signal : PortalTheme.ink) }
            .frame(height: 3)
            .accessibilityHidden(true)
    }
}

/// The digits roll to a new value. While a finger turns them they switch: rolling digits would never be still.
struct NumberDigits: View {
    let number: NodeNumber
    let link: NumberLink
    let style: PortalTextStyle
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let isRunning = link.dial.isRunning && link.dial.key == number.key
        Text(verbatim: number.reading)
            .portalFont(style)
            .monospacedDigit()
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .foregroundStyle(link.isOpen(number) ? PortalTheme.signalText : PortalTheme.ink)
            .contentTransition(isRunning ? .identity : .numericText(value: number.value))
            .animation(isRunning ? nil : PortalMotion.tap.animation(reduceMotion), value: number.value)
    }
}

/// Appears beside an open number: some values are quicker typed than turned.
struct NumberTypeButton: View {
    let number: NodeNumber
    let link: NumberLink

    var body: some View {
        let shown = link.dial.key == number.key ? PortalCurve.clamp(link.dial.reveal.value) : 0
        if shown > 0.01 {
            Button { link.bench.type(number) } label: {
                // An image for the same reason as minus and plus at the ruler.
                PortalGlyph.keyboard.image(.sm)
                    .foregroundStyle(PortalTheme.ink2)
                    .accessibilityHidden(true)
                    .frame(width: PortalChrome.control, height: PortalChrome.control)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PortalPressStyle(scale: 0.86))
            .opacity(shown)
            .scaleEffect(PortalCurve.lerp(0.7, 1, shown))
            .accessibilityHidden(true)
            .accessibilityIdentifier("\(number.identifier).type")
            .offset(y: -4)
        }
    }
}
