import SwiftUI
import UIKit

// MARK: - One picture on the stage

/// A result, the cover before the first one, or a run in progress. When the run ends its result comes out of
/// the noise in the same place. A run that showed its picture all along only hands it over: what was clear
/// already never blurs again.
struct RunStagePicture: View {
    @EnvironmentObject private var store: AppStore
    let item: RunStageItem
    let cover: PortalPicture
    /// The run shown here, with its progress.
    let job: GenerationJob?
    let palette: PortalPalette
    /// Only the picture in the middle moves.
    let isLive: Bool

    /// 0 while the run works, 1 when the picture stands clear.
    @State private var clear = PortalSpringValue(1, PortalMotion.resolve)
    /// Stays under the noise until the result has taken over.
    @State private var frame: UIImage?

    var body: some View {
        let shown = item.job == nil ? PortalCurve.clamp(clear.value) : 0
        let haze = frame == nil ? 1 - shown : 0
        ZStack {
            switch item.content {
            case .cover:
                still(url: cover.url)
            case .result(let work):
                result(work)
                    .blur(radius: haze * 34, opaque: true)
                    .saturation(1 + haze * 0.6)
                    .scaleEffect(1 + haze * 0.22)
            case .running:
                Color.clear
            }
            if shown < 1 {
                RunLatentPicture(frame: frame, job: job, live: store.generationLive, palette: palette)
                    .opacity(1 - PortalCurve.eased(shown, 0, 0.5))
                    .allowsHitTesting(false)
            }
        }
        .onChange(of: item.job, initial: true) { _, running in
            if running != nil { clear.set(0) } else if clear.target != 1 { resolve() }
        }
        .onChange(of: item.job.flatMap { store.generationLive.previews.images[$0] }, initial: true) { _, next in
            if let next { frame = next }
        }
    }

    /// The result is read before the picture of the run leaves, so nothing else shows between them.
    private func resolve() {
        let work = item.work
        Task {
            if let work, work.kind != .audio {
                let file = store.persistence.mediaURL(for: work.localFilename)
                let still = work.kind == .video ? await PortalVideoPoster.poster(for: file) : file
                if let still {
                    _ = await PortalImageCache.shared.loadImage(from: still, maxPixelSize: PortalImageCache.Preset.cardStage)
                }
            }
            clear.to(1) { frame = nil }
        }
    }

    @ViewBuilder
    private func result(_ work: GalleryWork) -> some View {
        let url = store.persistence.mediaURL(for: work.localFilename)
        switch work.kind {
        case .image:
            still(url: url)
        case .video:
            still(url: url).overlay {
                if isLive, PortalVideoCover.allowsPlayback { PortalLoopingVideoView(url: url) }
            }
        case .audio:
            // Its control lies on top, outside the filters: glass needs the picture behind it.
            still(url: cover.url)
        }
    }

    private func still(url: URL?) -> some View {
        PortalLocalImage(
            fileURL: url, maxPixelSize: PortalImageCache.Preset.cardStage, coverSeed: cover.seed, coverKind: cover.kind
        )
    }
}

// MARK: - The run in progress

/// A server with previews switched on sends pictures of what it is sampling, and they show here. Any other run
/// shows moving colour from the last work. Neither pretends to know the result.
struct RunLatentPicture: View {
    let frame: UIImage?
    let job: GenerationJob?
    @ObservedObject var live: GenerationLiveState
    let palette: PortalPalette

    /// How much of its noise a run has shaken off. One that fetches its files, or has ended, is through: the noise
    /// does not come back while the result is on its way.
    static func reached(by job: GenerationJob?) -> CGFloat {
        guard let job, job.phase.isOpen else { return 1 }
        return RunProgress(job).total ?? 0
    }

    var body: some View {
        let reached = Self.reached(by: job.map { live.resolved($0) })
        ZStack {
            if let frame {
                RunPreviewFrame(image: frame)
                    .blur(radius: 5 * (1 - reached) + 1, opaque: true)
                    .transition(.opacity)
            } else {
                RunLatentField(palette: palette)
                    .transition(.opacity)
            }
            RunNoise()
                .opacity(frame == nil ? 0.85 - 0.25 * reached : 0.5 * (1 - reached))
        }
        .animation(.easeOut(duration: 0.4), value: frame == nil)
        .animation(PortalMotion.unfold.animation, value: reached)
        .accessibilityHidden(true)
    }
}

/// Consecutive frames dissolve into each other instead of flickering.
private struct RunPreviewFrame: UIViewRepresentable {
    let image: UIImage

    func makeUIView(context: Context) -> UIImageView {
        let view = UIImageView(image: image)
        view.contentMode = .scaleAspectFill
        view.clipsToBounds = true
        view.setContentHuggingPriority(.defaultLow, for: .horizontal)
        view.setContentHuggingPriority(.defaultLow, for: .vertical)
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        return view
    }

    func updateUIView(_ view: UIImageView, context: Context) {
        guard view.image !== image else { return }
        let fade = CATransition()
        fade.type = .fade
        fade.duration = 0.24
        view.layer.add(fade, forKey: "frame")
        view.image = image
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UIImageView, context: Context) -> CGSize? {
        proposal.replacingUnspecifiedDimensions()
    }
}

/// Slow colour out of the last work.
private struct RunLatentField: View {
    let palette: PortalPalette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let tones = palette.tones.map { Color(uiColor: $0.uiColor) } + [Color(uiColor: palette.ground.uiColor)]
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: reduceMotion)) { context in
            let time = context.date.timeIntervalSinceReferenceDate
            MeshGradient(
                width: 3, height: 3, points: Self.points(at: time),
                colors: [0, 1, 2, 3, 4, 0, 1, 3, 4].map { tones[$0] }
            )
        }
    }

    /// The corners hold the frame. The other points wander, those on an edge along it.
    private static func points(at time: Double) -> [SIMD2<Float>] {
        func sway(_ speed: Double, _ phase: Double) -> Float { Float(sin(time * speed + phase)) }
        return [
            [0, 0], [0.5 + 0.2 * sway(0.5, 0), 0], [1, 0],
            [0, 0.5 + 0.2 * sway(0.42, 2)], [0.5 + 0.24 * sway(0.6, 1), 0.5 + 0.24 * sway(0.47, 3)], [1, 0.5 + 0.2 * sway(0.55, 4)],
            [0, 1], [0.5 + 0.2 * sway(0.38, 5), 1], [1, 1]
        ]
    }
}

/// Sampling noise: one small picture, turned over a few times a second.
struct RunNoise: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 12, paused: reduceMotion)) { context in
            let tick = Int(context.date.timeIntervalSinceReferenceDate * 12)
            if !Self.grains.isEmpty {
                Image(decorative: Self.grains[tick % Self.grains.count], scale: 1)
                    .resizable()
                    .scaleEffect(x: tick & 2 == 0 ? 1 : -1, y: tick & 4 == 0 ? 1 : -1)
            }
        }
        .blendMode(.overlay)
        .allowsHitTesting(false)
    }

    private static let grains: [CGImage] = [11, 47].compactMap(draw(seed:))

    /// Gaussian grain with a little colour in it, like the latent it stands for.
    private static func draw(seed: UInt64) -> CGImage? {
        let width = 150, height = 188
        var state = seed
        func roll() -> Double {
            state = state * 16_807 % 2_147_483_647
            return Double(state) / 2_147_483_647
        }
        func bell() -> Double { (roll() + roll() + roll() - 1.5) / 1.5 }
        func byte(_ value: Double) -> UInt8 { UInt8(min(255, max(0, value))) }
        var bytes = [UInt8](repeating: 255, count: width * height * 4)
        for index in stride(from: 0, to: bytes.count, by: 4) {
            let light = 128 + bell() * 118, a = bell() * 34, b = bell() * 34
            bytes[index] = byte(light + a)
            bytes[index + 1] = byte(light - a * 0.5 + b * 0.3)
            bytes[index + 2] = byte(light - b)
        }
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let data = CGDataProvider(data: Data(bytes) as CFData) else { return nil }
        return CGImage(
            width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4, space: space,
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: data, decode: nil,
            shouldInterpolate: true, intent: .defaultIntent
        )
    }
}
