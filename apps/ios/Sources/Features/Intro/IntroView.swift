import SwiftUI

// MARK: - Intro
// Three pages about what the app is for, on one picture. The finger moves the picture itself: the fan of
// prints becomes a run, the run becomes an answer. It comes once, before there is a server, and again from
// the Connection Guide for whoever asks.

enum Intro {
    static let seenKey = "intro.seen"

    /// Someone who already has a server knows what the app is.
    static func shows(seen: Bool, hasServer: Bool) -> Bool { !seen && !hasServer }

    struct Page {
        let title: String
        let text: String
    }

    static let pages = [
        Page(title: "ComfyUI in your pocket", text: "Run the workflows of your own server from iPhone and iPad."),
        Page(title: "Tune it, run it", text: "Set the values that matter and watch the result arrive."),
        Page(title: "Agent does the rest", text: "It runs workflows, changes settings and looks after the server.")
    ]

    /// Where a finger that lets go sends the pages: one step at most, by distance or by speed.
    static func goal(from start: Int, at place: CGFloat, speed: CGFloat) -> Int {
        let ahead = place + speed * 0.18
        let next = Int(ahead.rounded())
        return min(max(next, start - 1, 0), start + 1, pages.count - 1)
    }

    /// Past the first and the last page it gives only a little.
    static func held(_ place: CGFloat) -> CGFloat {
        let last = CGFloat(pages.count - 1)
        if place < 0 { return place * 0.28 }
        if place > last { return last + (place - last) * 0.28 }
        return place
    }
}

struct IntroView: View {
    /// Asked for again: the last button only closes it.
    var isReplay = false
    let onDone: () -> Void

    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.verticalSizeClass) private var verticalSize
    @State private var place = PortalSpringValue(0, PortalMotion.paging)
    @State private var halo = PortalHalo()
    @State private var palettes: [PortalPalette] = []
    @State private var page = 0
    @State private var held: CGFloat?
    @State private var width: CGFloat = 393

    private var isLast: Bool { page == Intro.pages.count - 1 }

    var body: some View {
        ZStack {
            PortalHaloCanvas(halo: halo)
            VStack(spacing: 0) {
                skip
                content
            }
            .padding(.horizontal, PortalSpacing.xl)
            .padding(.bottom, PortalSpacing.md)
        }
        .contentShape(Rectangle())
        .gesture(swipe)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = max($0, 1) }
        .task(id: scheme) { await readColours() }
        .onAppear {
            halo.dim(to: 1)
            place.onChange = { light(at: $0) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityAction(.escape, onDone)
        .accessibilityIdentifier("intro")
    }

    private var skip: some View {
        HStack {
            Spacer()
            PortalButton(title: "Skip", variant: .plain, size: .small, action: onDone)
                .opacity(isLast || isReplay ? 0 : 1)
                .disabled(isLast || isReplay)
                .accessibilityHidden(isLast || isReplay)
                .animation(PortalMotion.tap.animation(reduceMotion), value: isLast)
                .accessibilityIdentifier("intro.skip")
            if isReplay {
                PortalIconButton(icon: .close, label: "Close", action: onDone).accessibilityIdentifier("intro.close")
            }
        }
        .frame(minHeight: PortalChrome.control)
    }

    @ViewBuilder
    private var content: some View {
        if typeSize.isAccessibilitySize {
            // The words need the whole page.
            ScrollView {
                IntroWords(page: Intro.pages[page]).frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollBounceBehavior(.basedOnSize)
            foot
        } else if verticalSize == .compact {
            HStack(spacing: PortalSpacing.xxl) {
                IntroScene(place: place, page: page)
                VStack(spacing: 0) {
                    Spacer(minLength: 0)
                    IntroPages(place: place, page: page)
                    Spacer(minLength: PortalSpacing.md)
                    foot
                }
                .frame(maxWidth: 340)
            }
        } else {
            IntroScene(place: place, page: page)
            IntroPages(place: place, page: page)
                .padding(.top, PortalSpacing.lg)
            foot.padding(.top, PortalSpacing.xl)
        }
    }

    private var foot: some View {
        VStack(spacing: PortalSpacing.lg) {
            IntroDots(place: place)
            PortalButton(title: isLast ? (isReplay ? "Done" : "Get Started") : "Continue") {
                PortalHaptics.selection()
                if isLast { onDone() } else { turn(to: page + 1) }
            }
            .accessibilityIdentifier("intro.next")
        }
        .frame(maxWidth: 420)
    }

    // MARK: Turning

    private var swipe: some Gesture {
        DragGesture(minimumDistance: 10)
            .onChanged { drag in
                guard !typeSize.isAccessibilitySize else { return }
                let start = held ?? place.value
                if held == nil {
                    held = start
                    place.isHeld = true
                }
                place.set(Intro.held(start - drag.translation.width / width))
            }
            .onEnded { drag in
                guard held != nil else { return }
                held = nil
                place.isHeld = false
                let speed = -drag.velocity.width / width
                turn(to: Intro.goal(from: page, at: place.value, speed: speed), speed: speed)
            }
    }

    private func turn(to next: Int, speed: CGFloat = 0) {
        page = next
        place.to(CGFloat(next), PortalMotion.paging, velocity: speed)
    }

    // MARK: Light

    private func readColours() async {
        var read: [PortalPalette] = []
        for print in IntroPrint.lights {
            guard let url = print.url(dark: scheme == .dark) else { return }
            read.append(await PortalPalette.of(url) ?? .neutral)
        }
        guard !Task.isCancelled else { return }
        palettes = read
        light(at: place.value)
    }

    private func light(at value: CGFloat) {
        guard palettes.count == Intro.pages.count else { return }
        let value = PortalCurve.clamp(value, 0, CGFloat(palettes.count - 1))
        let first = min(Int(value), palettes.count - 2)
        halo.follow(palettes[first], palettes[first + 1], value - CGFloat(first))
    }
}

// MARK: - Words

private struct IntroWords: View {
    let page: Intro.Page

    var body: some View {
        VStack(alignment: .leading, spacing: PortalSpacing.xs) {
            Text(verbatim: page.title)
                .portalFont(.title)
                .foregroundStyle(PortalTheme.ink)
                .accessibilityAddTraits(.isHeader)
            Text(verbatim: page.text)
                .portalFont(.body)
                .lineSpacing(3)
                .foregroundStyle(PortalTheme.ink2)
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// All three lie on the same spot, so the picture above keeps its height.
private struct IntroPages: View {
    let place: PortalSpringValue
    let page: Int

    var body: some View {
        ZStack(alignment: .topLeading) {
            ForEach(Intro.pages.indices, id: \.self) { index in
                let away = CGFloat(index) - place.value
                IntroWords(page: Intro.pages[index])
                    .opacity(1 - PortalCurve.eased(abs(away), 0.08, 0.5))
                    .offset(x: away * 120)
                    .accessibilityHidden(index != page)
            }
        }
        .frame(maxWidth: 420, alignment: .leading)
    }
}

private struct IntroDots: View {
    let place: PortalSpringValue

    var body: some View {
        HStack(spacing: 6) {
            ForEach(Intro.pages.indices, id: \.self) { index in
                let near = 1 - PortalCurve.clamp(abs(CGFloat(index) - place.value))
                Capsule()
                    .fill(PortalTheme.ink4)
                    .overlay { Capsule().fill(PortalTheme.ink).opacity(near) }
                    .frame(width: 6 + 16 * near, height: 6)
            }
        }
        .accessibilityHidden(true)
    }
}
