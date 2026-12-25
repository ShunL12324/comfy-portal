import AVFoundation
import SwiftUI

// MARK: - A result you can hear
// Play, a waveform to scrub and the time, on the picture itself. Only the work in front of you may sound.

@MainActor
@Observable
final class PortalSound {
    private(set) var isPlaying = false
    private(set) var length: Double = 0
    /// Counts the times it could not be played.
    private(set) var failures = 0
    /// The last known moment. While it plays, the display runs on from here.
    private var mark: (seconds: Double, at: Date) = (0, .now)
    @ObservationIgnored private var playback: AudioPreviewPlayback?
    @ObservationIgnored private var resumes = false
    /// The player still stands somewhere else.
    @ObservationIgnored private var isBehind = false

    func seconds(at date: Date) -> Double {
        let run = isPlaying ? max(0, date.timeIntervalSince(mark.at)) : 0
        return length > 0 ? min(length, mark.seconds + run) : mark.seconds + run
    }

    /// Reads the length without starting a player.
    func measure(_ url: URL) async {
        guard let time = try? await AVURLAsset(url: url).load(.duration), time.seconds.isFinite else { return }
        length = max(0, time.seconds)
    }

    func toggle(_ url: URL) {
        if isPlaying { pause() } else { play(url) }
    }

    private func play(_ url: URL) {
        let player = playback ?? AudioPreviewService.shared.createPlayback(
            url: url, cacheKey: url.path,
            events: AudioPlaybackEvents(
                onTime: { [weak self] seconds in
                    guard let self, isPlaying else { return }
                    mark = (seconds, .now)
                },
                onPlaying: { [weak self] playing in
                    guard let self, playing != isPlaying else { return }
                    mark = (self.seconds(at: .now), .now)
                    isPlaying = playing
                },
                onDuration: { [weak self] in self?.length = $0 },
                onEnd: { [weak self] in
                    self?.isPlaying = false
                    self?.mark = (0, .now)
                },
                onError: { [weak self] in
                    self?.stop()
                    self?.failures += 1
                }
            )
        )
        playback = player
        if isBehind { player.seek(to: mark.seconds) }
        isBehind = false
        player.play()
    }

    private func pause() {
        mark = (seconds(at: .now), .now)
        isPlaying = false
        playback?.pause()
    }

    func stop() {
        playback?.stopAndRelease()
        playback = nil
        isPlaying = false
        resumes = false
        isBehind = false
        mark = (0, .now)
    }

    // MARK: Scrubbing

    func grab() {
        resumes = isPlaying
        if isPlaying { pause() }
    }

    func scrub(to part: CGFloat) {
        guard length > 0 else { return }
        mark = (length * Double(PortalCurve.clamp(part)), .now)
        isBehind = true
    }

    func release(_ url: URL, plays: Bool = false) {
        if resumes || plays { play(url) }
        resumes = false
    }
}

struct PortalSoundStrip: View {
    let url: URL
    let isActive: Bool

    @EnvironmentObject private var store: AppStore
    @State private var sound = PortalSound()
    @State private var peaks: [CGFloat] = []
    @State private var width: CGFloat = 1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let height: CGFloat = 48
    private static let bars = 46

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: !sound.isPlaying)) { context in
            let now = sound.seconds(at: context.date), length = sound.length
            HStack(spacing: 0) {
                play
                waveform(played: length > 0 ? CGFloat(now / length) : 0)
                Text(Self.clock(sound.isPlaying || now > 0 ? now : length))
                    .portalFont(.footnote, weight: .semibold)
                    .monospacedDigit()
                    .lineLimit(1)
                    .fixedSize()
                    .frame(minWidth: 56)
                    .padding(.trailing, PortalSpacing.xxs)
            }
        }
        .foregroundStyle(PortalTheme.onMedia)
        .frame(height: Self.height)
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .portalLiquidGlass(in: Capsule(), interactive: false, tint: PortalTheme.mediaOverlay)
        .environment(\.colorScheme, .dark)
        .task(id: url) {
            await sound.measure(url)
            let levels = await GalleryAudioLevels.sample(url, bars: Self.bars)
            if !Task.isCancelled { peaks = levels }
        }
        .onChange(of: isActive) { _, active in if !active { sound.stop() } }
        .onDisappear { sound.stop() }
        .onChange(of: sound.failures) { _, _ in
            PortalHaptics.error()
            store.showToast("Couldn’t play this sound")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("sound.strip")
    }

    private var play: some View {
        Button {
            PortalHaptics.selection()
            sound.toggle(url)
        } label: {
            ZStack {
                PortalIcon(sound.isPlaying ? .pause : .play, size: .md, isSelected: true)
                    .id(sound.isPlaying)
                    .transition(PortalHandover(scale: 0.5))
            }
            .frame(width: 50, height: Self.height)
            .contentShape(Rectangle())
        }
        .buttonStyle(PortalPressStyle(scale: 0.9))
        .animation(PortalMotion.tap.animation(reduceMotion), value: sound.isPlaying)
        .accessibilityLabel(sound.isPlaying ? "Pause" : "Play")
        .accessibilityIdentifier("sound.play")
    }

    private func waveform(played: CGFloat) -> some View {
        Canvas { context, size in
            let step = size.width / CGFloat(Self.bars), middle = size.height / 2
            for index in 0..<Self.bars {
                let peak = peaks.indices.contains(index) ? peaks[index] : 0
                let reach = max(0.6, pow(peak, 0.8) * 11.5), x = step * (CGFloat(index) + 0.5)
                var bar = Path()
                bar.move(to: CGPoint(x: x, y: middle - reach))
                bar.addLine(to: CGPoint(x: x, y: middle + reach))
                let isPlayed = (CGFloat(index) + 0.5) / CGFloat(Self.bars) <= played
                context.stroke(
                    bar, with: .color(PortalTheme.onMedia.opacity(isPlayed ? 1 : 0.42)),
                    style: StrokeStyle(lineWidth: 2.4, lineCap: .round)
                )
            }
        }
        .contentShape(Rectangle())
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = max(1, $0) }
        .onTapGesture { point in
            sound.scrub(to: point.x / width)
            sound.release(url, plays: true)
        }
        .gesture(PortalPan { touch in
            switch touch.phase {
            case .began:
                sound.grab()
                sound.scrub(to: touch.location.x / width)
            case .changed:
                sound.scrub(to: touch.location.x / width)
            case .ended, .cancelled:
                sound.release(url)
            }
        })
        .accessibilityElement()
        .accessibilityLabel("Position")
        .accessibilityValue(Self.clock(sound.seconds(at: .now)))
        .accessibilityAdjustableAction { direction in
            guard sound.length > 0 else { return }
            let now = sound.seconds(at: .now), jump = direction == .increment ? 5.0 : -5.0
            sound.grab()
            sound.scrub(to: CGFloat((now + jump) / sound.length))
            sound.release(url)
        }
    }

    static func clock(_ seconds: Double) -> String {
        let whole = seconds.isFinite ? Int(max(0, seconds)) : 0
        return "\(whole / 60):" + String(format: "%02d", whole % 60)
    }
}
