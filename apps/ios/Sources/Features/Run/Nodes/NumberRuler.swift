import SwiftUI

/// The ruler under a number. It opens where the value stands, the scale passes a fixed needle, and minus and
/// plus wait at both ends.
struct NumberTray: View {
    let dial: NumberDial
    let name: String
    let identifier: String
    @Environment(PortalSheetFit.self) private var fit: PortalSheetFit?
    @State private var id = UUID()

    static let height: CGFloat = 76

    var body: some View {
        let open = dial.reveal.value
        Color.clear
            .frame(height: Self.height * max(0, open))
            .frame(maxWidth: .infinity)
            .overlay(alignment: .top) {
                if open > 0.001 {
                    HStack(spacing: 4) {
                        NumberStepButton(dial: dial, ticks: -1, label: "Decrease \(name)")
                            .accessibilityIdentifier("\(identifier).minus")
                        NumberRuler(dial: dial).accessibilityHidden(true)
                        NumberStepButton(dial: dial, ticks: 1, label: "Increase \(name)")
                            .accessibilityIdentifier("\(identifier).plus")
                    }
                    .nodeMargins()
                    .opacity(PortalCurve.eased(open, 0.04, 0.5))
                    .offset(y: (open - 1) * 32)
                }
            }
            .clipped()
            .accessibilityHidden(!dial.isOpen)
            .holdsNodeMenu(dial.isOpen)
            .onAppear {
                fit?.follow(id) { [dial] in Self.height * ((dial.isOpen ? 1 : 0) - max(0, dial.reveal.value)) }
            }
            .onDisappear { fit?.follow(id, left: nil) }
    }
}

private struct NumberRuler: View {
    let dial: NumberDial
    @Environment(\.colorSchemeContrast) private var contrast

    private static let height: CGFloat = 68
    private static let line: CGFloat = 32

    var body: some View {
        // Read here: a Canvas does not observe what its drawing reads.
        let place = dial.position.value, open = PortalCurve.clamp(dial.reveal.value)
        GeometryReader { proxy in
            Canvas { context, size in
                guard let scale = dial.scale else { return }
                draw(scale, at: place, open: open, in: &context, size: size)
            }
            .contentShape(Rectangle())
            .gesture(PortalPan { dial.drag($0, pitch: -NumberDial.pitch) })
            .onTapGesture { point in
                guard let scale = dial.scale else { return }
                dial.go(to: scale.value(at: Double(place + (point.x - proxy.size.width / 2) / NumberDial.pitch)))
            }
        }
        .frame(height: Self.height)
    }

    private func draw(
        _ scale: NumberScale, at place: CGFloat, open: CGFloat, in context: inout GraphicsContext, size: CGSize
    ) {
        let middle = size.width / 2, reach = middle / NumberDial.pitch
        guard middle > 0, place.isFinite else { return }
        let limits = scale.limits, strong = contrast == .increased
        let first = max(limits.lowerBound.rounded(.up), Double((place - reach).rounded(.down)))
        let last = min(limits.upperBound.rounded(.down), Double((place + reach).rounded(.up)))
        for tick in stride(from: first, through: max(first, last), by: 1) {
            guard tick <= last else { break }
            let x = middle + (CGFloat(tick) - place) * NumberDial.pitch, distance = abs(x - middle)
            let fade = PortalCurve.clamp((middle - distance) / 42)
            // The ticks swell towards the needle and stand up from the middle outwards.
            let swell = exp(-pow(distance / 27, 2))
            let rise = PortalCurve.clamp(open * 1.7 - distance / middle * 0.7)
            let label = scale.label(at: tick)
            let base: CGFloat = label == nil ? (strong ? 0.5 : 0.26) : (strong ? 0.8 : 0.58)
            let height = ((label == nil ? 8 : 15) + 9 * swell) * rise
            let bar = CGRect(x: x - 0.75, y: Self.line - height / 2, width: 1.5, height: height)
            context.fill(
                Capsule().path(in: bar),
                with: .color(PortalTheme.ink.opacity((base + 0.3 * swell) * fade * rise))
            )
            if let label {
                // The value at the needle is already written large above.
                let clear = 1 - exp(-pow(distance / 16, 2))
                let text = Text(verbatim: label).font(.system(size: 11, weight: .medium).monospacedDigit())
                    .foregroundStyle(PortalTheme.ink.opacity((strong ? 0.85 : 0.62) * fade * PortalCurve.part(rise, 0.6, 1) * clear))
                context.draw(text, at: CGPoint(x: x, y: 58))
            }
        }
        let needle = CGRect(x: middle - 1.5, y: Self.line - 17 * open, width: 3, height: 34 * open)
        context.fill(Capsule().path(in: needle), with: .color(PortalTheme.signal))
    }
}

/// Acts while it is held, slowly at first. The dial is asked on every beat, so the value is never an old one.
private struct NumberStepButton: View {
    let dial: NumberDial
    let ticks: Int
    let label: String
    @State private var isPressed = false
    @State private var beat: UUID?
    @State private var beats = 0

    var body: some View {
        let open = PortalCurve.clamp(dial.reveal.value)
        // An image and not a `PortalIcon`: beside the ruler, a Canvas that is drawn anew on every frame, the system
        // now and then showed one Canvas in the place of another, and plus was a minus for a frame.
        (ticks > 0 ? PortalGlyph.plus : .minus).image(.md)
            .foregroundStyle(PortalTheme.ink)
            .accessibilityHidden(true)
            .frame(width: PortalChrome.control, height: PortalChrome.control)
            .background(isPressed ? PortalTheme.fillStrong : PortalTheme.fill, in: Circle())
            .contentShape(Circle())
            .scaleEffect(open * (isPressed ? 1.1 : 1))
            .animation(PortalMotion.tap.animation, value: isPressed)
            .onLongPressGesture(minimumDuration: 3600, maximumDistance: 40) {} onPressingChanged: { pressing in
                isPressed = pressing
                PortalClock.shared.cancel(beat)
                guard pressing else { return }
                beats = 0
                step()
            }
            .onDisappear { PortalClock.shared.cancel(beat) }
            .accessibilityElement()
            .accessibilityLabel(label)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { dial.step(by: ticks) }
    }

    private func step() {
        dial.step(by: ticks)
        beats += 1
        beat = PortalClock.shared.after(beats == 1 ? 0.38 : beats < 9 ? 0.11 : 0.045) { step() }
    }
}
