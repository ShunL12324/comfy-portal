import SwiftUI

/// A print from the collection that comes with the app.
struct IntroPrint: Hashable {
    let group: PortalDefaultCovers.Group
    let number: Int

    static let lead = IntroPrint(group: .image, number: 2)
    /// Behind the first one, from the nearest to the farthest.
    static let fan = [
        IntroPrint(group: .upscale, number: 1), IntroPrint(group: .image, number: 1),
        IntroPrint(group: .video, number: 2), IntroPrint(group: .video, number: 1)
    ]
    /// The room takes its colour from these, page by page.
    static let lights = [lead, IntroPrint(group: .image, number: 1), IntroPrint(group: .video, number: 1)]

    func url(dark: Bool) -> URL? { PortalDefaultCovers.url(group, number: number, dark: dark) }
}

/// The picture of the Intro. Every place in it follows from where the pages stand, so it can be turned back at
/// any moment. Only the run on the second page has a time of its own.
struct IntroScene: View {
    let place: PortalSpringValue
    let page: Int
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme
    /// The fan opens once.
    @State private var opened: CGFloat = 0
    /// How far the run has come.
    @State private var run: CGFloat = 0

    var body: some View {
        GeometryReader { room in
            let form = IntroForm(size: room.size, at: place.value)
            ZStack(alignment: .topLeading) {
                fan(form)
                stage(form)
                controls(form)
                answer(form)
            }
        }
        .frame(maxWidth: 420, maxHeight: 560)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityHidden(true)
        .allowsHitTesting(false)
        .onAppear { withAnimation(PortalMotion.arrival.animation(reduceMotion)?.delay(0.12)) { opened = 1 } }
        .task(id: page) { await start() }
    }

    /// The run starts when its page has arrived. On the last page it is finished, whichever way it was reached.
    private func start() async {
        guard page == 1 else {
            withAnimation(PortalMotion.pageIn.animation(reduceMotion)) { run = page == 0 ? 0 : 1 }
            return
        }
        guard run < 1 else { return }
        try? await Task.sleep(for: .milliseconds(420))
        guard !Task.isCancelled else { return }
        withAnimation(reduceMotion ? nil : PortalMotion.demoRun) { run = 1 }
    }

    // MARK: First page

    private func fan(_ form: IntroForm) -> some View {
        ForEach(Array(IntroPrint.fan.enumerated().reversed()), id: \.offset) { index, item in
            let side: CGFloat = index.isMultiple(of: 2) ? 1 : -1
            let depth = CGFloat(index / 2 + 1)
            let away = form.leaves(depth)
            print(item)
                .frame(width: form.card.width, height: form.card.height)
                .clipShape(.rect(cornerRadius: PortalRadius.xlarge, style: .continuous))
                .scaleEffect(1 - 0.09 * depth * opened)
                .rotationEffect(.degrees(Double(side * depth * 7.5 * opened)))
                .offset(
                    x: side * (form.card.width * 0.27 * depth * opened + form.size.width * 0.8 * away),
                    y: 9 * depth * depth * opened
                )
                .opacity(1 - Double(away))
                .position(x: form.card.midX, y: form.card.midY)
        }
    }

    // MARK: The print that stays

    private func stage(_ form: IntroForm) -> some View {
        let frame = form.lead
        let shape = RoundedRectangle(cornerRadius: form.leadRadius, style: .continuous)
        return print(.lead)
            .frame(width: frame.width, height: frame.height)
            .modifier(IntroNoise(run: run, strength: form.stage))
            .clipShape(shape)
            .overlay { shape.strokeBorder(PortalTheme.line, lineWidth: 0.5) }
            .shadow(color: PortalTheme.shadow, radius: 24 * form.lift, y: 14 * form.lift)
            .position(x: frame.midX, y: frame.midY)
    }

    private func print(_ item: IntroPrint) -> some View {
        PortalLocalImage(fileURL: item.url(dark: scheme == .dark))
    }

    // MARK: Second page

    private func controls(_ form: IntroForm) -> some View {
        let turn = PortalCurve.eased(place.value, 0.5, 1.02)
        return ZStack(alignment: .topLeading) {
            IntroDial(value: turn)
                .frame(width: form.dial.width, height: form.dial.height)
                .portalPlate()
                .position(x: form.dial.midX, y: form.dial.midY)
            IntroGenerate(run: run)
                .frame(width: form.generate.width, height: form.generate.height)
                .position(x: form.generate.midX, y: form.generate.midY)
        }
        .opacity(form.stage)
        .offset(y: (1 - form.stage) * 34)
    }

    // MARK: Third page

    private func answer(_ form: IntroForm) -> some View {
        ZStack(alignment: .topLeading) {
            IntroServer()
                .frame(width: form.server.width, height: form.server.height)
                .portalPlate()
                .position(x: form.server.midX, y: form.server.midY)
                .modifier(IntroArrival(at: PortalCurve.eased(place.value, 1.35, 1.75)))
            Text("Run it again, then free the GPU")
                .portalFont(.subheadline)
                .foregroundStyle(PortalTheme.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .padding(.horizontal, PortalSpacing.md)
                .frame(height: form.question.height)
                .background(PortalTheme.fillStrong, in: Capsule())
                .frame(width: form.question.width, alignment: .trailing)
                .position(x: form.question.midX, y: form.question.midY)
                .modifier(IntroArrival(at: PortalCurve.eased(place.value, 1.5, 1.88)))
            VStack(alignment: .leading, spacing: 3) {
                Text("Finished in 18 s").portalFont(.callout).foregroundStyle(PortalTheme.ink)
                Text("21 GB of video memory is free again")
                    .portalFont(.footnote)
                    .lineSpacing(2)
                    .foregroundStyle(PortalTheme.ink2)
            }
            .frame(width: form.words.width, height: form.words.height, alignment: .leading)
            .position(x: form.words.midX, y: form.words.midY)
            .modifier(IntroArrival(at: PortalCurve.eased(place.value, 1.65, 2)))
        }
    }
}

// MARK: - Places

/// Where everything stands for a place of the pages between 0 and 2.
struct IntroForm {
    let size: CGSize
    let at: CGFloat

    private static let gap: CGFloat = 12
    private static let dialHeight: CGFloat = 104
    private static let generateHeight: CGFloat = 56
    private static let serverHeight: CGFloat = 78
    private static let questionHeight: CGFloat = 42
    private static let thumb: CGFloat = 76

    /// 1 on the second page, 0 on its neighbours.
    var stage: CGFloat { PortalCurve.eased(at, 0.45, 1) * (1 - PortalCurve.eased(at, 1, 1.42)) }
    /// The shadow of a print that floats.
    var lift: CGFloat { 1 - 0.7 * PortalCurve.eased(at, 1, 2) }

    /// The outer prints leave first.
    func leaves(_ depth: CGFloat) -> CGFloat { PortalCurve.eased(at, 0.16 - 0.08 * depth, 0.95 - 0.12 * depth) }

    var card: CGRect {
        let width = max(40, min(size.width * 0.56, size.height * 0.62, 270))
        return centred(CGSize(width: width, height: width * 1.25), y: size.height / 2)
    }

    private var picture: CGRect {
        let below = Self.gap * 2 + Self.dialHeight + Self.generateHeight
        let height = max(60, min(size.width * 0.72, size.height - below))
        return CGRect(x: 0, y: max(0, (size.height - height - below) / 2), width: size.width, height: height)
    }

    var dial: CGRect {
        CGRect(x: 0, y: picture.maxY + Self.gap, width: size.width, height: Self.dialHeight)
    }

    var generate: CGRect {
        CGRect(x: 0, y: dial.maxY + Self.gap, width: size.width, height: Self.generateHeight)
    }

    var server: CGRect {
        let total = Self.serverHeight + Self.questionHeight + Self.thumb + 2 * PortalSpacing.xl
        return CGRect(x: 0, y: max(0, (size.height - total) / 2), width: size.width, height: Self.serverHeight)
    }

    var question: CGRect {
        CGRect(x: 0, y: server.maxY + PortalSpacing.xl, width: size.width, height: Self.questionHeight)
    }

    private var small: CGRect {
        CGRect(x: 0, y: question.maxY + PortalSpacing.xl, width: Self.thumb, height: Self.thumb)
    }

    var words: CGRect {
        CGRect(x: small.maxX + 14, y: small.minY, width: max(0, size.width - small.maxX - 14), height: Self.thumb)
    }

    /// The first print, on its way from the fan to the stage to the answer.
    var lead: CGRect {
        let near = at <= 1
        let from = near ? card : picture, to = near ? picture : small
        let t = near ? PortalCurve.eased(at, 0, 1) : PortalCurve.eased(at, 1, 2)
        return CGRect(
            x: PortalCurve.lerp(from.minX, to.minX, t), y: PortalCurve.lerp(from.minY, to.minY, t),
            width: PortalCurve.lerp(from.width, to.width, t), height: PortalCurve.lerp(from.height, to.height, t)
        )
    }

    var leadRadius: CGFloat {
        at <= 1
            ? PortalCurve.lerp(PortalRadius.xlarge, PortalRadius.large, PortalCurve.clamp(at))
            : PortalCurve.lerp(PortalRadius.large, PortalRadius.medium, PortalCurve.clamp(at - 1))
    }

    private func centred(_ box: CGSize, y: CGFloat) -> CGRect {
        CGRect(x: (size.width - box.width) / 2, y: y - box.height / 2, width: box.width, height: box.height)
    }
}

// MARK: - Parts

private struct IntroArrival: ViewModifier {
    let at: CGFloat

    func body(content: Content) -> some View {
        content.opacity(at).offset(y: (1 - at) * 30)
    }
}

/// The picture comes out of a blur while it is made.
private struct IntroNoise: ViewModifier, Animatable {
    var run: CGFloat
    let strength: CGFloat

    nonisolated var animatableData: CGFloat {
        get { run }
        set { run = newValue }
    }

    func body(content: Content) -> some View {
        content.blur(radius: 26 * (1 - run) * strength, opaque: true)
    }
}

/// A number and its ruler, as on a node.
private struct IntroDial: View {
    /// 0 to 1.
    let value: CGFloat

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Steps").portalFont(.footnote).foregroundStyle(PortalTheme.ink2)
            Text(verbatim: "\(Int(PortalCurve.lerp(8, 28, value).rounded()))")
                .portalFont(.number)
                .monospacedDigit()
                .foregroundStyle(PortalTheme.ink)
            Spacer(minLength: 0)
            GeometryReader { room in
                let reach = max(8, room.size.width * PortalCurve.lerp(0.14, 0.56, value))
                ZStack(alignment: .leading) {
                    Capsule().fill(PortalTheme.ink4)
                    Capsule().fill(PortalTheme.signal).frame(width: reach)
                }
            }
            .frame(height: 5)
        }
        .padding(PortalSpacing.plate)
    }
}

private struct IntroGenerate: View, Animatable {
    var run: CGFloat

    nonisolated var animatableData: CGFloat {
        get { run }
        set { run = newValue }
    }

    var body: some View {
        GeometryReader { room in
            Capsule()
                .fill(PortalTheme.signal.opacity(0.2))
                .overlay(alignment: .leading) {
                    Rectangle().fill(PortalTheme.signal).frame(width: room.size.width * (run < 0.001 ? 1 : run))
                }
                .clipShape(Capsule())
        }
        .overlay {
            Text("Generate").portalFont(.headline).foregroundStyle(PortalTheme.onSignal)
        }
    }
}

private struct IntroServer: View {
    var body: some View {
        HStack(spacing: PortalSpacing.sm) {
            PortalServerRack(activity: .idle)
            VStack(alignment: .leading, spacing: 3) {
                Text("Studio").portalFont(.headline).foregroundStyle(PortalTheme.ink)
                Text("RTX 4090").portalFont(.footnote).foregroundStyle(PortalTheme.ink2)
            }
            Spacer(minLength: PortalSpacing.xs)
            VStack(alignment: .trailing, spacing: 3) {
                Text("3 GB").portalFont(.reading).monospacedDigit().foregroundStyle(PortalTheme.ink)
                Text("of 24 GB in use").portalFont(.footnote).foregroundStyle(PortalTheme.ink2)
            }
        }
        .lineLimit(1)
        .padding(.leading, PortalSpacing.sm)
        .padding(.trailing, PortalSpacing.plate)
    }
}
