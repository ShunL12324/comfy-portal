import SwiftUI

// MARK: - Motion
// Every spring in the app is a duration and a bounce with a name here. The numbers are the ones settled in
// the prototype. Pages pick a name; the build rejects springs written anywhere else.

/// A spring by its two readable numbers.
struct PortalSpring: Equatable, Sendable {
    let duration: Double
    let bounce: Double

    init(_ duration: Double, _ bounce: Double = 0) {
        self.duration = duration
        self.bounce = bounce
    }

    var spring: Spring { Spring(duration: duration, bounce: bounce) }
    var animation: Animation { .spring(duration: duration, bounce: bounce) } // ios-lint:allow

    func animation(_ reduceMotion: Bool) -> Animation? { reduceMotion ? nil : animation }

    /// The same spring for a layer. Core Animation plays it outside the app.
    func layerAnimation(_ keyPath: String) -> CASpringAnimation {
        let motion = CASpringAnimation(perceptualDuration: duration, bounce: bounce)
        motion.keyPath = keyPath
        motion.duration = motion.settlingDuration
        motion.preferredFrameRateRange = CAFrameRateRange(minimum: 80, maximum: 120, preferred: 120)
        return motion
    }
}

/// A change of opacity too short for a spring.
struct PortalFade: Equatable, Sendable {
    enum Curve: Sendable { case easeOut, easeInOut }

    let duration: Double
    var delay: Double = 0
    let curve: Curve

    var animation: Animation {
        (curve == .easeOut ? Animation.easeOut(duration: duration) : .easeInOut(duration: duration)).delay(delay)
    }

    func layerAnimation(_ keyPath: String) -> CABasicAnimation {
        let motion = CABasicAnimation(keyPath: keyPath)
        motion.duration = duration
        motion.timingFunction = CAMediaTimingFunction(name: curve == .easeOut ? .easeOut : .easeInEaseOut)
        motion.preferredFrameRateRange = CAFrameRateRange(minimum: 80, maximum: 120, preferred: 120)
        return motion
    }
}

enum PortalMotion {
    // MARK: Pages
    /// From one tab to the next. Both pages step to the side like one sheet, on the spring of the tab drop's
    /// leading edge, and change over in the first eighth of a second. At no moment is the ground bare.
    static let pageStep = PortalSpring(0.36, 0.16)
    static let pageStepLength: CGFloat = 32
    static let pageFadeIn = PortalFade(duration: 0.12, curve: .easeOut)
    static let pageFadeOut = PortalFade(duration: 0.09, delay: 0.03, curve: .easeInOut)
    /// To Run and back.
    static let pageIn = PortalSpring(0.30)
    static let pageOut = PortalSpring(0.13)
    /// A picture on its way from one place to another.
    static let flight = PortalSpring(0.50, 0.12)
    static let paging = PortalSpring(0.46, 0.10)
    /// A new run comes in front of the results.
    static let arrival = PortalSpring(0.62, 0.12)
    /// A finished picture comes out of its noise.
    static let resolve = PortalSpring(1.10)
    /// Parts of a page rising into place one after the other.
    static let rise = PortalSpring(0.50, 0.10)

    // MARK: Chrome
    /// The dock changing form: tabs, composer, Generate.
    static let liquid = PortalSpring(0.50, 0.17)
    /// The edge of the tab drop that leads, and the one that follows.
    static let dropLead = PortalSpring(0.36, 0.16)
    static let dropTrail = PortalSpring(0.56, 0.16)
    /// The drop under a finger: the side it moves towards, and the side that catches up.
    static let heldLead = PortalSpring(0.12, 0.05)
    static let heldTrail = PortalSpring(0.24, 0.05)
    /// The drop comes off the glass, and settles back.
    static let lift = PortalSpring(0.16)
    static let land = PortalSpring(0.50, 0.10)
    static let fill = PortalSpring(0.20)
    static let drain = PortalSpring(0.30)
    static let batch = PortalSpring(0.46, 0.14)
    static let bud = PortalSpring(0.46, 0.20)
    /// The liquid in Generate: emptied by a new run, rising with it, full again.
    static let levelReset = PortalSpring(0.80, 0.10)
    static let levelRise = PortalSpring(0.70)
    static let levelFull = PortalSpring(0.60, 0.10)
    static let spark = PortalSpring(0.55, 0.35)
    /// A control that cannot do what was asked shakes its head.
    static let refuse = PortalSpring(0.50, 0.50)
    /// A run added behind the current one flies to the Queue button.
    static let drop = PortalSpring(0.62)
    static let pop = PortalSpring(0.40, 0.40)
    static let capsule = PortalSpring(0.42, 0.14)
    static let control = PortalSpring(0.34, 0.14)
    static let swap = PortalSpring(0.30, 0.10)
    /// Other words in the same place: the old ones leave, then the new ones come.
    static let wordOut = PortalFade(duration: 0.09, curve: .easeOut)
    static let wordIn = swap.animation.delay(0.06)
    static let title = PortalSpring(0.32, 0.06)

    // MARK: Content
    /// A state flip under the finger: chip, switch, selection.
    static let tap = PortalSpring(0.30, 0.10)
    /// Something unfolding in place and moving its neighbours.
    static let unfold = PortalSpring(0.42, 0.08)
    /// The composer making room for another line of its draft.
    static let draft = PortalSpring(0.34, 0.04)
    /// A node switched off folds to its first line; the row of values under a sampler spreads into rows.
    static let fold = PortalSpring(0.42, 0.06)
    static let spread = PortalSpring(0.44, 0.10)
    /// The ruler under a number, and its scale running out after a flick.
    static let trayOpen = PortalSpring(0.38, 0.06)
    static let trayClose = PortalSpring(0.32)
    static let coast = PortalSpring(0.50)
    // MARK: Full screen
    static let viewerOpen = PortalSpring(0.44, 0.10)
    static let viewerClose = PortalSpring(0.40, 0.10)
    static let viewerPage = PortalSpring(0.42, 0.06)
    static let viewerSettings = PortalSpring(0.46, 0.08)
    static let viewerZoom = PortalSpring(0.42, 0.10)
    static let viewerControls = PortalSpring(0.30)
    static let viewerControlsOut = PortalSpring(0.12)

    /// The run shown in the Intro. It is a clock, not a movement.
    static let demoRun = Animation.easeInOut(duration: 2.4)

    // MARK: Small things
    static let toastIn = PortalSpring(0.40, 0.20)
    static let toastOut = PortalSpring(0.24)
    /// The light changing hands from one work to the next.
    static let light = PortalSpring(0.90)
    static let lightLevel = PortalSpring(0.50)
    /// The first light of a launch.
    static let dawn = PortalSpring(1.10)

    static func standard(_ reduceMotion: Bool = false) -> Animation {
        reduceMotion ? .easeInOut(duration: 0.15) : unfold.animation
    }

    static func quick(_ reduceMotion: Bool = false) -> Animation {
        reduceMotion ? .easeInOut(duration: 0.12) : tap.animation
    }

    /// Content swap of the same frame (cover → first result image).
    static let crossfadeDuration: Double = 0.2
    static var crossfade: Animation { .easeOut(duration: crossfadeDuration) }
}

// MARK: - Curves used by choreography

enum PortalCurve {
    static func lerp(_ a: CGFloat, _ b: CGFloat, _ t: CGFloat) -> CGFloat { a + (b - a) * t }
    static func clamp(_ v: CGFloat, _ lo: CGFloat = 0, _ hi: CGFloat = 1) -> CGFloat { min(hi, max(lo, v)) }
    /// How far `v` is through the window from `a` to `b`.
    static func part(_ v: CGFloat, _ a: CGFloat, _ b: CGFloat) -> CGFloat { clamp((v - a) / (b - a)) }
    static func ease(_ t: CGFloat) -> CGFloat { t * t * (3 - 2 * t) }
    static func eased(_ v: CGFloat, _ a: CGFloat, _ b: CGFloat) -> CGFloat { ease(part(v, a, b)) }
}

// MARK: - Pictures that travel

private struct PortalAway: ViewModifier {
    let isAway: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View { content.opacity(isAway && !reduceMotion ? 0 : 1) }
}

extension View {
    /// The picture is in the full screen, or on its way, so its place here is empty. With Reduce Motion it never leaves.
    func portalAway(_ isAway: Bool) -> some View { modifier(PortalAway(isAway: isAway)) }
}

// MARK: - Press feedback

/// Custom tappable content: it gives a little under the finger. The change waits a beat so starting a
/// scroll on top of a card never flashes it.
struct PortalPressStyle: ButtonStyle {
    var scale: CGFloat = 0.975
    var dim: Double = 1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        PortalDelayedPressContent(isPressed: configuration.isPressed) { pressed in
            configuration.label
                .scaleEffect(pressed && !reduceMotion ? scale : 1)
                .opacity(pressed ? (reduceMotion ? 0.6 : dim) : 1)
                .animation(PortalMotion.tap.animation(reduceMotion), value: pressed)
        }
    }
}

/// Custom row outside a `List`: a quiet fill behind the full row while pressed.
struct PortalRowHighlightStyle: ButtonStyle {
    /// How far the row goes beyond its label on both sides.
    var overhang: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        PortalDelayedPressContent(isPressed: configuration.isPressed) { pressed in
            configuration.label
                .background {
                    PortalTheme.fill
                        .padding(.horizontal, -overhang)
                        .opacity(pressed ? 1 : 0)
                        .animation(reduceMotion || pressed ? nil : PortalMotion.crossfade, value: pressed)
                }
        }
    }
}
