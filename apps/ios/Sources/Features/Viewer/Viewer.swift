import AVFoundation
import SwiftUI

// MARK: - The full screen
// Ground, picture, settings and controls, for results and for files on the server alike. What can be done
// with a picture is up to whoever opens it.

struct ViewerCaption: Hashable {
    let title: String
    let detail: String
}

struct Viewer<Actions: View, More: View, Settings: View>: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.scenePhase) private var scenePhase

    let model: ViewerModel
    let media: ViewerMedia
    let caption: (String) -> ViewerCaption
    /// The tile of a picture on the page below, nil when it is out of sight.
    let home: (String) -> ViewerHome?
    /// The page below hides the tile of the picture in front.
    let onShow: (String) -> Void
    /// Nobody can see the page below: it may go to the tile of the picture in front.
    var onCover: (String) -> Void = { _ in }
    var onSettings: (String) -> Void = { _ in }
    let onClosed: () -> Void
    @ViewBuilder let actions: (ViewerItem) -> Actions
    @ViewBuilder let more: (ViewerItem) -> More
    @ViewBuilder let settings: (ViewerItem) -> Settings

    @State private var playback = ViewerPlayback()
    @State private var sight = ViewerSight()
    @State private var nights: [String: Color] = [:]
    @State private var missing: Set<String> = []
    @State private var attempt = 0

    var body: some View {
        GeometryReader { proxy in
            let safe = proxy.safeAreaInsets
            let layout = ViewerLayout(
                size: CGSize(
                    width: proxy.size.width + safe.leading + safe.trailing, height: proxy.size.height + safe.top + safe.bottom
                ),
                safe: safe
            )
            layers
                .frame(width: layout.size.width, height: layout.size.height)
                .ignoresSafeArea()
                .onChange(of: layout, initial: true) { _, layout in model.layout = layout }
        }
        .ignoresSafeArea(.keyboard)
        .environment(\.colorScheme, .dark)
        .tint(PortalTheme.onMedia)
        .allowsHitTesting(!model.isClosing)
        .onAppear(perform: enter)
        .onChange(of: model.current, initial: true) { _, item in
            guard let item, !model.isClosing else { return }
            onShow(item.id)
            playback.show(item.kind == .video ? item.id : nil, inBackground: scenePhase == .background) { media.player(item.id) }
        }
        .onChange(of: playback.size) { _, size in
            if let id = playback.id { model.measure(id, size) }
        }
        .onChange(of: model.isCovered ? model.current?.id : nil) { _, id in
            if let id { onCover(id) }
        }
        .onChange(of: scenePhase) { _, phase in playback.sceneChanged(phase) }
        .onDisappear {
            playback.stop()
            store.forceLightStatusBar = false
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape, close)
    }

    @ViewBuilder
    private var layers: some View {
        if let item = model.current {
            ZStack {
                ViewerGround(model: model, color: nights[item.id] ?? Self.plain)
                ViewerPictures(
                    model: model, sight: sight, media: media, player: playback.player, attempt: attempt, caption: caption(item.id),
                    onPicture: arrived, onSettings: { onSettings(item.id) }, onClose: close
                )
                if isAbsent(item) { absent(item) }
                if let sound = media.sound(item.id) {
                    ViewerSound(model: model, url: sound)
                        .id(item.id)
                }
                ViewerSettingsLayer(model: model, content: settings)
                ViewerControls(
                    model: model, item: item, caption: caption(item.id), playback: item.kind == .video && !isAbsent(item) ? playback : nil,
                    actions: actions, more: more, onClose: close
                )
            }
        }
    }

    private static var plain: Color { Color(uiColor: PortalPalette.neutral.night) }

    /// A film without a still can play all the same.
    private func isAbsent(_ item: ViewerItem) -> Bool {
        item.kind == .video ? playback.failed == item.id : missing.contains(item.id)
    }

    private func absent(_ item: ViewerItem) -> some View {
        VStack(spacing: PortalSpacing.sm) {
            Text(item.kind == .video ? "Couldn’t play this video" : "Couldn’t load this file")
                .portalFont(.subheadline)
                .foregroundStyle(PortalTheme.onMedia)
            Button {
                missing.remove(item.id)
                attempt += 1
                if item.kind == .video { playback.retry(item.id) { media.player(item.id) } }
            } label: {
                Text("Retry")
                    .portalFont(.subheadline, weight: .semibold)
                    .padding(.horizontal, PortalSpacing.lg)
                    .frame(minHeight: PortalChrome.control)
                    .portalLiquidGlass(in: Capsule())
                    .contentShape(Capsule())
            }
            .buttonStyle(PortalPressStyle())
            .accessibilityIdentifier("viewer.retry")
        }
    }

    // MARK: Coming and going

    private func enter() {
        guard model.open.target == 0, !model.isClosing, let item = model.current else { return }
        if let poster = media.poster(item.id) { model.measure(item.id, poster.size) }
        store.forceLightStatusBar = true
        model.enter(from: home(item.id))
    }

    private func close() {
        guard !model.isClosing, let item = model.current else { return }
        store.forceLightStatusBar = false
        model.close(to: { home(item.id) }, from: model.isZoomed ? sight.frame : nil, then: onClosed)
    }

    private func arrived(_ id: String, _ image: UIImage?) {
        guard let image else {
            missing.insert(id)
            return
        }
        missing.remove(id)
        model.measure(id, image.size)
        guard nights[id] == nil, let picture = image.cgImage else { return }
        Task {
            guard let palette = await Task.detached(operation: { PortalPalette(image: picture) }).value else { return }
            nights[id] = Color(uiColor: palette.night)
        }
    }
}

// MARK: - Layers
// Each reads the springs it needs, so a frame redraws no more than what moves.

private struct ViewerGround: View {
    let model: ViewerModel
    let color: Color

    var body: some View {
        color
            .animation(PortalMotion.lightLevel.animation, value: color)
            .opacity(model.night)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

private struct ViewerPictures: View {
    let model: ViewerModel
    let sight: ViewerSight
    let media: ViewerMedia
    let player: AVPlayer?
    let attempt: Int
    let caption: ViewerCaption
    let onPicture: (String, UIImage?) -> Void
    let onSettings: () -> Void
    let onClose: () -> Void

    var body: some View {
        ViewerCanvas(
            model: model, places: model.places, sight: sight, media: media, player: player, attempt: attempt,
            onPicture: onPicture, onSettings: onSettings, onClose: onClose
        )
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(caption.title), \(caption.detail)")
        .accessibilityValue(model.items.count > 1 ? "\(model.index + 1) of \(model.items.count)" : "")
        .accessibilityAddTraits(.isImage)
        .accessibilityAdjustableAction { direction in model.go(direction == .increment ? 1 : -1) }
        .accessibilityAction { model.tap() }
        .accessibilityIdentifier("viewer.picture")
    }
}

private struct ViewerSound: View {
    let model: ViewerModel
    let url: URL

    var body: some View {
        if let frame = model.places.first(where: \.isCurrent)?.frame {
            let shown = min(model.chrome, PortalCurve.part(model.open.value, 0.75, 1))
            PortalSoundStrip(url: url, isActive: !model.isClosing)
                .frame(width: min(340, max(200, frame.width - 20)))
                .position(x: frame.midX, y: frame.maxY - 34)
                .opacity(shown)
                .allowsHitTesting(shown > 0.5)
        }
    }
}

/// The words and values of each picture move with it: up from below with the finger, sideways with the page.
private struct ViewerSettingsLayer<Content: View>: View {
    let model: ViewerModel
    @ViewBuilder let content: (ViewerItem) -> Content

    var body: some View {
        let layout = model.layout, shown = model.settings.value
        let near = (max(0, model.index - 1)...max(0, model.index + 1)).filter { model.items.indices.contains($0) && model.items[$0].hasSettings }
        let fade = PortalCurve.clamp(shown * 1.4 - 0.3) * (model.isClosing ? PortalCurve.clamp(min(model.controls.value, model.open.value)) : 1)
        ZStack(alignment: layout.isWide ? .topTrailing : .bottom) {
            Color.clear
            ForEach(near.map { model.items[$0] }) { item in
                let away = CGFloat(model.items.firstIndex(of: item) ?? 0) - model.position.value
                content(item)
                    .padding(.top, PortalSpacing.xxs)
                    .padding(.horizontal, PortalSpacing.xl)
                    .padding(.bottom, layout.infoFoot)
                    .frame(width: max(0, layout.infoWidth), alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { model.reserve($0, for: item.id) }
                    .offset(
                        x: away * layout.step + (layout.isWide ? (1 - shown) * layout.infoWidth * 0.5 : 0),
                        y: layout.isWide ? 0 : (1 - shown) * 400
                    )
                    .opacity(fade * (1 - PortalCurve.clamp(abs(away) * 1.4)))
            }
        }
        .padding(.top, layout.isWide ? layout.barBottom + PortalSpacing.md : 0)
        .padding(.trailing, layout.isWide ? layout.safe.trailing : 0)
        // Large type belongs to the page with all settings. Here the picture keeps its room.
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .allowsHitTesting(false)
        .accessibilityHidden(!model.showsSettings)
    }
}

private struct ViewerControls<Actions: View, More: View>: View {
    let model: ViewerModel
    let item: ViewerItem
    let caption: ViewerCaption
    let playback: ViewerPlayback?
    @ViewBuilder let actions: (ViewerItem) -> Actions
    @ViewBuilder let more: (ViewerItem) -> More
    let onClose: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let layout = model.layout, shown = model.chrome
        ZStack(alignment: .bottom) {
            HStack(spacing: PortalSpacing.sm) {
                PortalMediaIconButton(icon: .close, label: "Close", action: onClose)
                    .keyboardShortcut(.cancelAction)
                    .accessibilityIdentifier("viewer.close")
                title(isLeading: layout.isLow)
                if layout.isLow { actions(item) }
                more(item)
                    .frame(minWidth: layout.isLow ? 0 : PortalChrome.control)
            }
            .containerCornerOffset(.leading, sizeToFit: true)
            .padding(.top, layout.barTop)
            .padding(.leading, max(PortalChrome.margin, layout.safe.leading))
            .padding(.trailing, max(PortalChrome.margin, layout.safe.trailing))
            .frame(maxHeight: .infinity, alignment: .top)

            if let playback {
                ViewerSeekLine(playback: playback)
                    .frame(width: min(ViewerLayout.actionsWidth, layout.size.width - 2 * PortalSpacing.xl), height: PortalSpacing.xl)
                    .padding(.bottom, layout.lineRest)
                    .opacity(1 - PortalCurve.clamp(model.settings.value))
            }
            if !layout.isLow {
                actions(item)
                    .padding(.bottom, layout.actionsRest)
                    .offset(y: (1 - PortalCurve.clamp(model.controls.value)) * 20)
            }
        }
        .foregroundStyle(PortalTheme.onMedia)
        .opacity(shown)
        .allowsHitTesting(shown > 0.5)
        .accessibilityHidden(shown < 0.5)
    }

    private func title(isLeading: Bool) -> some View {
        ZStack(alignment: isLeading ? .leading : .center) {
            VStack(alignment: isLeading ? .leading : .center, spacing: 0) {
                Text(caption.title)
                    .portalFont(.subheadline, weight: .semibold)
                    .truncationMode(.middle)
                Text(caption.detail)
                    .portalFont(.footnote)
                    .monospacedDigit()
                    .foregroundStyle(PortalTheme.onMedia.opacity(0.72))
            }
            .id(caption)
            .transition(.opacity)
        }
        .lineLimit(1)
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .animation(PortalMotion.title.animation(reduceMotion), value: caption)
        .frame(maxWidth: .infinity, alignment: isLeading ? .leading : .center)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}
