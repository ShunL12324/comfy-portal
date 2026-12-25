import SwiftUI

// MARK: - The stage
// The work stands on its own light: large, with the results before it one swipe away and all of them in the
// strip below. The strip appears with the second result.

struct RunStage: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme
    @Environment(\.portalHalo) private var halo
    let workflow: WorkflowDocument
    let model: RunStageModel
    let layout: RunStageLayout
    /// The nodes stand beside the stage, not below it.
    let isColumn: Bool
    let running: GenerationJob?
    /// Where the pictures rest on screen. They fade as they scroll under the title.
    let restingY: CGFloat
    let transitionState: PortalRunTransitionState
    let isViewing: Bool
    /// Files of an earlier run still wait on the server. They are listed with all results.
    let hasIncomplete: Bool
    let onOpen: (GalleryWork) -> Void
    let onHistory: () -> Void

    @State private var palettes: [String: PortalPalette] = [:]
    @State private var entrance = PortalSpringValue(0, PortalMotion.rise)

    static let stripRoom: CGFloat = 76
    static let plainRoom: CGFloat = 16

    var body: some View {
        let height = layout.frame.height, resting = restingY
        let cover = PortalPicture(url: store.latestCoverURL(for: workflow), of: workflow)
        ZStack(alignment: .top) {
            RunStagePages(
                height: height, workflowID: workflow.id, model: model, goal: layout, cover: cover, running: running,
                palettes: palettes, transitionState: transitionState, isViewing: isViewing, onOpen: onOpen
            )
            .frame(width: layout.width, height: height)
            .modifier(RunStageColumn(isColumn: isColumn, layout: layout))
            .contentShape(Rectangle())
            .gesture(swipe)
            .visualEffect { content, proxy in
                let y = resting - proxy.frame(in: .global).minY
                return content.opacity(1 - PortalCurve.part(y, height - 70, height))
            }
            RunStageStrip(model: model, layout: layout, cover: cover, palettes: palettes, rise: rise(0))
                .offset(y: height + 20)
            history
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.trailing, PortalChrome.margin)
                .offset(y: height + 18 + rise(1))
        }
        .frame(
            width: layout.width,
            height: height + PortalCurve.lerp(Self.plainRoom, Self.stripRoom, max(model.strip.value, hasIncomplete ? 1 : 0)),
            alignment: .top
        )
        .animation(PortalMotion.unfold.animation(reduceMotion), value: height)
        .onAppear { entrance.to(1) }
        .onChange(of: Shown(picture: picture, place: place), initial: true) { _, shown in
            transitionState.stagePrint = shown.place
            transitionState.stage = shown.picture
        }
        .onDisappear {
            // The stage of the next workflow may already be up.
            if transitionState.stage?.seed == workflow.id { transitionState.stage = nil }
        }
        .onChange(of: light, initial: true) { _, light in follow(light) }
        .onChange(of: running.flatMap { store.generationLive.previews.images[$0.id] }) { _, frame in glow(frame) }
        .task(id: model.items.map(\.light)) { await readPalettes(cover) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("run.resultBand")
    }

    private func rise(_ step: CGFloat) -> CGFloat { (1 - entrance.value) * (24 + step * 9) }

    private struct Shown: Equatable {
        let picture: PortalPicture?
        let place: RunStageLayout.Print?
    }

    private var place: RunStageLayout.Print? {
        model.current.map { layout.print(of: model.index, fills: $0.isCover) }
    }

    private var picture: PortalPicture? {
        model.current.map { Self.picture(of: $0, among: model.items, workflow: workflow, store: store) }
    }

    /// The still that stands for a place on the stage: a run and a sound borrow the last picture there is.
    static func picture(
        of item: RunStageItem, among items: [RunStageItem], workflow: WorkflowDocument, store: AppStore
    ) -> PortalPicture {
        let own = item.work.flatMap { $0.kind == .audio ? nil : $0 }
        let borrowed = item.job == nil ? nil : items.lazy.compactMap(\.work).first { $0.kind != .audio }
        guard let work = own ?? borrowed else { return PortalPicture(url: store.latestCoverURL(for: workflow), of: workflow) }
        return PortalPicture(url: store.persistence.mediaURL(for: work.localFilename), of: workflow)
    }

    private var swipe: PortalPan {
        PortalPan { touch in
            guard model.items.count > 1 else { return }
            switch touch.phase {
            case .began:
                PortalKeyboardHelper.dismiss()
                model.grab()
            case .changed:
                model.drag(touch.translation, in: layout)
            case .ended:
                let before = model.index
                model.release(velocity: touch.velocity, in: layout)
                if model.index != before { PortalHaptics.selection() }
            case .cancelled:
                model.letGo()
            }
        }
    }

    @ViewBuilder
    private var history: some View {
        let shown = hasIncomplete ? 1 : PortalCurve.eased(model.strip.value, 0.4, 1)
        if shown > 0.01 {
            Button {
                PortalKeyboardHelper.dismiss()
                PortalHaptics.selection()
                onHistory()
            } label: {
                PortalIcon(.grid, size: .md)
                    .foregroundStyle(PortalTheme.ink2)
                    .frame(width: PortalChrome.control, height: PortalChrome.control)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PortalPressStyle(scale: 0.9))
            .opacity(shown)
            .accessibilityLabel("All results")
            .accessibilityValue(hasIncomplete ? "Incomplete downloads" : "\(model.index + 1) of \(model.items.count)")
            .accessibilityIdentifier("run.history")
        }
    }

    // MARK: Light

    private struct Light: Equatable {
        let from: PortalPalette
        let to: PortalPalette
        let part: CGFloat
    }

    /// The light lies between the two works the finger is between.
    private var light: Light? {
        let at = layout.between(model.position.value)
        guard model.items.indices.contains(at.to), at.from != at.to,
              let from = palettes[model.items[at.from].light], let to = palettes[model.items[at.to].light] else { return nil }
        return Light(from: from, to: to, part: PortalCurve.clamp(at.part))
    }

    private func follow(_ light: Light?) {
        guard let light, model.position.isHeld || model.position.isMoving, transitionState.flight.cargo == nil else { return }
        halo?.follow(light.from, light.to, light.part)
    }

    /// The colours of a run in progress come into the room as they appear.
    private func glow(_ frame: UIImage?) {
        guard let frame, let id = running.map({ "run-\($0.id)" }), let image = frame.cgImage else { return }
        Task {
            guard let palette = await Task.detached(operation: { PortalPalette(image: image) }).value else { return }
            palettes[id] = palette
            if model.current?.id == id, !model.position.isMoving { halo?.show(palette) }
        }
    }

    private func readPalettes(_ cover: PortalPicture) async {
        let near = max(0, model.index - 3)...max(0, model.index + 12)
        for (index, item) in model.items.enumerated() where near.contains(index) && palettes[item.light] == nil {
            guard let url = source(of: item, cover: cover), let palette = await PortalPalette.of(url) else { continue }
            if Task.isCancelled { return }
            palettes[item.light] = palette
        }
    }

    /// A run borrows the light of the last result until it has its own.
    private func source(of item: RunStageItem, cover: PortalPicture) -> URL? {
        guard let work = item.work ?? model.items.first(where: { $0.work != nil })?.work, work.kind != .audio else {
            return cover.source(dark: scheme == .dark)
        }
        return store.persistence.mediaURL(for: work.localFilename)
    }
}

// MARK: - Pictures

/// Reads the position on every frame, so nothing around it has to. A run with other proportions than the picture
/// before it opens the frame with the picture inside, and the nodes below keep their distance to it.
private struct RunStagePages: View, Animatable {
    @EnvironmentObject private var store: AppStore
    var height: CGFloat
    let workflowID: String
    let model: RunStageModel
    /// Where the frame has its full height.
    let goal: RunStageLayout
    let cover: PortalPicture
    let running: GenerationJob?
    let palettes: [String: PortalPalette]
    let transitionState: PortalRunTransitionState
    let isViewing: Bool
    let onOpen: (GalleryWork) -> Void

    private struct Page: Identifiable {
        let item: RunStageItem
        let slot: RunStageLayout.Slot
        var id: String { item.id }
    }

    nonisolated var animatableData: CGFloat {
        get { height }
        set { height = newValue }
    }

    var body: some View {
        let layout = goal.opened(to: height)
        let pages = layout.slots(at: model.position.value).compactMap { slot in
            model.items.indices.contains(slot.id) ? Page(item: model.items[slot.id], slot: slot) : nil
        }
        let current = model.current?.id
        // The picture on its way to the full screen, or flying in from the cover, is not here.
        let isAway = isViewing || transitionState.flight.carries(workflowID)
        ZStack {
            PortalTransitionAnchorView(id: .runStage, cornerRadius: PortalRadius.large, registry: transitionState.anchors)
                .frame(width: goal.frame.width, height: goal.frame.height)
                .allowsHitTesting(false)
            ForEach(pages) { page in
                framed(page, in: layout, isCurrent: page.id == current, isAway: page.id == current && isAway)
                    .frame(width: layout.frame.width, height: layout.frame.height)
                    .scaleEffect(page.slot.scale)
                    .opacity(page.slot.opacity)
                    .position(x: page.slot.x, y: layout.frame.height / 2)
            }
        }
        .accessibilityElement(children: .contain)
    }

    /// While its picture is away an empty frame stays, and a picture that filled the frame leaves nothing.
    private func framed(_ page: Page, in layout: RunStageLayout, isCurrent: Bool, isAway: Bool) -> some View {
        let item = page.item, print = layout.print(of: page.slot.id, fills: item.isCover)
        let palette = palettes[item.light] ?? palettes[item.id] ?? .neutral
        let frame = RoundedRectangle(cornerRadius: PortalRadius.large, style: .continuous)
        let shape = RoundedRectangle(cornerRadius: print.radius, style: .continuous)
        let isPlaying = isCurrent && !isAway
        return Button {
            guard isCurrent else { return model.go(to: page.slot.id) }
            if let work = item.work { onOpen(work) }
        } label: {
            RunStagePicture(
                item: item, cover: cover, job: running?.id == item.job ? running : nil, palette: palette, isLive: isPlaying
            )
            .frame(width: print.rect.width, height: print.rect.height)
            .clipShape(shape)
            .overlay { shape.strokeBorder(PortalTheme.mediaLine, lineWidth: 0.5) }
            .shadow(color: print.isMounted ? PortalTheme.shadow : .clear, radius: 12, y: 6)
            .portalAway(isAway)
            .frame(width: layout.frame.width, height: layout.frame.height)
            .background { if print.isMounted { RunStageWall(palette: palette) } }
            .clipShape(frame)
            .overlay { if print.isMounted { frame.strokeBorder(PortalTheme.mediaLine, lineWidth: 0.5) } }
            .contentShape(frame)
        }
        .buttonStyle(PortalPressStyle(scale: isCurrent && item.work != nil ? 0.985 : 1))
        .background {
            // A neighbour waits outside the column. Its shadow must not reach in.
            frame.fill(PortalTheme.canvas)
                .shadow(color: PortalTheme.shadow.opacity(1 - page.slot.near), radius: 20, y: 12)
                .portalAway(isAway && !print.isMounted)
        }
        .overlay(alignment: .bottom) {
            // Only the strip fades. The picture has to be there in the moment its flying copy lands.
            ZStack {
                if isPlaying, let work = item.work, work.kind == .audio {
                    PortalSoundStrip(url: store.persistence.mediaURL(for: work.localFilename), isActive: true)
                        .frame(maxWidth: 340)
                        .padding(10)
                        .transition(.opacity)
                }
            }
            .animation(PortalMotion.crossfade, value: isPlaying)
        }
        .accessibilityHidden(!isCurrent)
        .accessibilityLabel(label(item))
        .accessibilityValue(model.items.count > 1 ? "\(page.slot.id + 1) of \(model.items.count)" : "")
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: model.go(to: model.index + 1)
            case .decrement: model.go(to: model.index - 1)
            @unknown default: break
            }
        }
        .accessibilityIdentifier(isCurrent ? "run.stage" : "run.stage.neighbour")
    }

    private func label(_ item: RunStageItem) -> String {
        switch item.content {
        case .cover: "Workflow cover, no results yet"
        case .running: "Run in progress"
        case .result(let work): "Open \(work.label)"
        }
    }
}

/// Beside the nodes a result leaves before it reaches them. On a phone it leaves over the edge of the screen.
private struct RunStageColumn: ViewModifier {
    let isColumn: Bool
    let layout: RunStageLayout

    func body(content: Content) -> some View {
        if isColumn {
            let edge = (layout.width - layout.frame.width) / 2 / layout.width
            content.mask {
                LinearGradient(
                    stops: [
                        .init(color: .clear, location: 0), .init(color: .black, location: edge),
                        .init(color: .black, location: 1 - edge), .init(color: .clear, location: 1)
                    ],
                    startPoint: .leading, endPoint: .trailing
                )
                // Room for the shadow under the frame.
                .padding(.vertical, -40)
            }
        } else {
            content
        }
    }
}

/// The light of a picture, each colour where the picture has it. Results of any shape hang on it.
private struct RunStageWall: View {
    let palette: PortalPalette
    @Environment(\.colorScheme) private var scheme

    private static let points: [SIMD2<Float>] = {
        let last = Float(PortalPalette.side - 1)
        return (0..<PortalPalette.side * PortalPalette.side).map {
            [Float($0 % PortalPalette.side) / last, Float($0 / PortalPalette.side) / last]
        }
    }()

    var body: some View {
        MeshGradient(
            width: PortalPalette.side, height: PortalPalette.side, points: Self.points,
            colors: palette.wall(dark: scheme == .dark).map { Color(uiColor: $0.uiColor) }
        )
        .animation(PortalMotion.crossfade, value: palette)
        .accessibilityHidden(true)
    }
}

// MARK: - Strip

private struct RunStageStrip: View {
    @EnvironmentObject private var store: AppStore
    let model: RunStageModel
    let layout: RunStageLayout
    let cover: PortalPicture
    let palettes: [String: PortalPalette]
    let rise: CGFloat

    var body: some View {
        let shown = PortalCurve.eased(model.strip.value, 0.4, 1)
        if shown > 0.01, model.items.count > 1 {
            let middle = layout.width / 2, reach = RunStageLayout.stripReach
            ZStack {
                ForEach(layout.thumbs(at: model.position.value)) { thumb in
                    if model.items.indices.contains(thumb.id) {
                        face(model.items[thumb.id])
                            .frame(width: thumb.width, height: RunStageLayout.stripHeight)
                            .clipShape(.rect(cornerRadius: PortalRadius.micro, style: .continuous))
                            .position(x: middle + thumb.x, y: 20)
                            .id(model.items[thumb.id].id)
                    }
                }
            }
            .frame(width: layout.width, height: 40)
            .mask {
                LinearGradient(
                    stops: [
                        .init(color: .clear, location: (middle - reach) / layout.width),
                        .init(color: .black, location: (middle - reach + 46) / layout.width),
                        .init(color: .black, location: (middle + reach - 46) / layout.width),
                        .init(color: .clear, location: (middle + reach) / layout.width)
                    ],
                    startPoint: .leading, endPoint: .trailing
                )
            }
            // The strip answers only where it can be seen. History has its own place beside it.
            .contentShape(Rectangle().size(width: reach * 2, height: 40).offset(x: middle - reach))
            .onTapGesture { point in
                guard let index = layout.thumb(at: point.x - middle, position: model.position.value) else { return }
                PortalHaptics.selection()
                model.go(to: index)
            }
            .gesture(PortalPan { touch in
                switch touch.phase {
                case .began: model.grab()
                case .changed: model.dragStrip(touch.translation)
                case .ended: model.releaseStrip(velocity: touch.velocity, in: layout)
                case .cancelled: model.letGo()
                }
            })
            .opacity(shown)
            .offset(y: rise)
            .accessibilityHidden(true)
        }
    }

    @ViewBuilder
    private func face(_ item: RunStageItem) -> some View {
        switch item.content {
        case .running:
            let tones = (palettes[item.id] ?? .neutral).tones.map { Color(uiColor: $0.uiColor) }
            LinearGradient(colors: [tones[0], tones[1], tones[2]], startPoint: .topLeading, endPoint: .bottomTrailing)
                .overlay { RunNoise().opacity(0.7) }
                .compositingGroup()
        case .result(let work) where work.kind != .audio:
            thumb(store.persistence.mediaURL(for: work.localFilename))
        default:
            thumb(cover.url)
        }
    }

    private func thumb(_ url: URL?) -> some View {
        PortalLocalImage(
            fileURL: url, maxPixelSize: PortalImageCache.Preset.microThumbnail, coverSeed: cover.seed, coverKind: cover.kind
        )
    }
}
