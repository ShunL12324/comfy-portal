import SwiftUI

/// Settings that are rarely touched fold into one line of words. Opening it moves the same words into their
/// rows, so nothing has to be read twice.
struct NodeMore: View {
    let bench: NodeBench
    let keys: [String]
    @Binding var isOpen: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var scale: CGFloat = 1
    @State private var spread: CGFloat = 0
    @State private var showsRows = false
    /// The words have arrived and the rows show their own.
    @State private var isSettled = false
    @State private var width: CGFloat = 0

    var body: some View {
        let words = keys.map { NodeWord($0, on: bench) }
        let shown = NodeWord.fitting(words, in: width - 66, scale: scale), isPlain = typeSize.isAccessibilitySize
        Group {
            SpreadLayout(spread: spread, count: keys.count, line: 46 * scale, showsRows: showsRows) {
                if showsRows {
                    ForEach(Array(keys.enumerated()), id: \.element) { index, key in row(key, index) }
                }
                ForEach(Array(words.enumerated()), id: \.element.key) { index, word in
                    Text(verbatim: word.text)
                        .portalFont(.subheadline, weight: .medium)
                        .monospacedDigit()
                        .foregroundStyle(PortalTheme.ink)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .frame(maxWidth: 190)
                        .fixedSize()
                        .modifier(WordFade(spread: spread, isShown: shown.contains(word.key), travels: word.travels && !isPlain))
                        .opacity(isSettled ? 0 : 1)
                }
                ForEach(Array(words.enumerated()), id: \.element.key) { index, word in
                    let next = words[(index + 1)...].first { !$0.text.isEmpty }
                    Text(verbatim: "·")
                        .portalFont(.subheadline, weight: .medium)
                        .foregroundStyle(PortalTheme.ink3)
                        .modifier(SpreadFade(spread: spread, from: 0.25, to: 0))
                        .opacity(shown.contains(word.key) && next.map { shown.contains($0.key) } == true ? 1 : 0)
                }
            }
            .accessibilityHidden(!isOpen)
            .overlay(alignment: .topLeading) {
                if shown.isEmpty, width > 0 {
                    Text(verbatim: "\(keys.count) settings")
                        .portalFont(.subheadline)
                        .foregroundStyle(PortalTheme.ink2)
                        .frame(height: 46 * scale)
                        .padding(.leading, PortalSpacing.plate)
                        .modifier(SpreadFade(spread: spread, from: 0.3, to: 0))
                        .accessibilityHidden(true)
                }
            }
            .overlay(alignment: .topTrailing) {
                PortalIcon(.chevronDown, size: .sm, color: PortalTheme.ink3)
                    .rotationEffect(.degrees(180 * min(1, spread)))
                    .modifier(SpreadFade(spread: spread, from: 0.7, to: 0.3))
                    .frame(width: PortalChrome.control, height: 46 * scale)
                    .accessibilityHidden(true)
            }
            .overlay { if !isOpen { opener(words) } }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .onChange(of: isOpen) { _, open in move(open) }
        .onAppear { if isOpen { spread = 1; showsRows = true; isSettled = true } }
    }

    private func row(_ key: String, _ index: Int) -> some View {
        NodeRow(bench: bench, key: key, name: bench.label(key), style: .line)
            .environment(\.hidesNodeValue, !isSettled && !typeSize.isAccessibilitySize)
            .overlay(alignment: .top) {
                if index > 0 { PortalHairline().nodeMargins() }
            }
            .modifier(RowArrival(spread: spread, index: index))
            .allowsHitTesting(isOpen)
            .transition(.identity)
    }

    private func opener(_ words: [NodeWord]) -> some View {
        Button { isOpen = true } label: { Color.clear.contentShape(Rectangle()) }
            .buttonStyle(PortalRowHighlightStyle())
            .accessibilityLabel("More Settings")
            .accessibilityValue(words.map(\.text).filter { !$0.isEmpty }.joined(separator: ", "))
            .accessibilityIdentifier("run.card.moreInputs.\(bench.node.id)")
    }

    private func move(_ open: Bool) {
        if open {
            PortalKeyboardHelper.dismiss()
            showsRows = true
        }
        isSettled = false
        withAnimation(PortalMotion.spread.animation(reduceMotion), completionCriteria: .logicallyComplete) {
            spread = open ? 1 : 0
        } completion: {
            guard isOpen == open else { return }
            isSettled = open
            showsRows = open
        }
    }
}

/// The word a setting folds into.
struct NodeWord: Equatable {
    let key: String
    let text: String
    /// The row shows the very same word, so it can travel there. A switch has no word in its row.
    let travels: Bool

    init(key: String, text: String, travels: Bool) {
        self.key = key
        self.text = text
        self.travels = travels
    }

    @MainActor
    init(_ key: String, on bench: NodeBench) {
        self.key = key
        switch bench.control(key) {
        case .number:
            let number = bench.number(key)
            // Settings left at "nothing special" are not worth a word.
            text = number?.word == nil ? number?.spoken ?? "" : ""
            travels = true
        case .choice(_, let current, _): (text, travels) = (current.isEmpty ? "" : bench.words(current, for: key), true)
        case .pair(let off, let on, let isOn): (text, travels) = (isOn ? on : off, true)
        case .seed(let seed): (text, travels) = (bench.isRandom(key) ? "Random" : String(seed), true)
        case .toggle(let isOn, _, _): (text, travels) = (isOn ? bench.label(key) : "", false)
        case .color(let color): (text, travels) = (PortalColorValue.colorIntToHex(color), false)
        case .line(let line):
            (text, travels) = (line.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces), true)
        default: (text, travels) = ("", false)
        }
    }

    /// The words that find room beside each other. The rest wait in their rows.
    static func fitting(_ words: [NodeWord], in width: CGFloat, scale: CGFloat) -> Set<String> {
        let base = UIFont.monospacedDigitSystemFont(ofSize: 15 * scale, weight: .medium)
        var x: CGFloat = 0, shown = Set<String>()
        for word in words where !word.text.isEmpty {
            let size = min(190, ceil((word.text as NSString).size(withAttributes: [.font: base]).width))
            guard x + size <= width else { break }
            shown.insert(word.key)
            x += size + SpreadLayout.gap
        }
        return shown
    }
}

/// Places the words in one line, in their rows, and everywhere between.
private struct SpreadLayout: Layout {
    static let gap: CGFloat = 17

    var spread: CGFloat
    let count: Int
    let line: CGFloat
    let showsRows: Bool

    var animatableData: CGFloat {
        get { spread }
        set { spread = newValue }
    }

    private func heights(_ subviews: Subviews, width: CGFloat) -> [CGFloat] {
        guard showsRows, subviews.count >= count else { return [] }
        return subviews[0..<count].map { $0.sizeThatFits(.init(width: width, height: nil)).height }
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 370, rows = heights(subviews, width: width)
        return CGSize(width: width, height: rows.isEmpty ? line : max(0, PortalCurve.lerp(line, rows.reduce(0, +), spread)))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let rows = heights(subviews, width: bounds.width), first = showsRows ? count : 0
        guard subviews.count >= first + count * 2 else { return }
        // Sideways the words set off late and catch up: they rise out of the line instead of cutting across it.
        let lead = spread - sin(.pi * PortalCurve.clamp(spread)) * 0.22
        var x = PortalSpacing.plate, y: CGFloat = 0
        for index in 0..<count {
            let word = subviews[first + index], size = word.sizeThatFits(.unspecified)
            let isEmpty = size.width < 1
            if rows.indices.contains(index) {
                subviews[index].place(at: CGPoint(x: bounds.minX, y: bounds.minY + y), proposal: .init(width: bounds.width, height: rows[index]))
            }
            let end = CGPoint(x: bounds.width - 42 - size.width, y: y + (50 - size.height) / 2)
            word.place(
                at: CGPoint(
                    x: bounds.minX + PortalCurve.lerp(x, end.x, rows.isEmpty ? 0 : lead),
                    y: bounds.minY + PortalCurve.lerp((line - size.height) / 2, end.y, rows.isEmpty ? 0 : spread)
                ),
                proposal: .unspecified
            )
            subviews[first + count + index].place(
                at: CGPoint(x: bounds.minX + x + size.width + Self.gap / 2, y: bounds.minY + line / 2), anchor: .center,
                proposal: .unspecified
            )
            if !isEmpty { x += size.width + Self.gap }
            if rows.indices.contains(index) { y += rows[index] }
        }
    }
}

/// Opacity over a stretch of the movement. `from` above `to` fades out.
private struct SpreadFade: ViewModifier, Animatable {
    var spread: CGFloat
    let from: CGFloat
    let to: CGFloat
    var animatableData: CGFloat {
        get { spread }
        set { spread = newValue }
    }

    func body(content: Content) -> some View {
        content.opacity(from > to ? 1 - PortalCurve.eased(spread, to, from) : PortalCurve.eased(spread, from, to))
    }
}

private struct WordFade: ViewModifier, Animatable {
    var spread: CGFloat
    let isShown: Bool
    let travels: Bool
    var animatableData: CGFloat {
        get { spread }
        set { spread = newValue }
    }

    func body(content: Content) -> some View {
        let arriving = PortalCurve.clamp(spread), leaving = 1 - PortalCurve.eased(spread, 0, 0.35)
        content.opacity(travels ? (isShown ? 1 : arriving) : (isShown ? leaving : 0))
    }
}

private struct RowArrival: ViewModifier, Animatable {
    var spread: CGFloat
    let index: Int
    var animatableData: CGFloat {
        get { spread }
        set { spread = newValue }
    }

    func body(content: Content) -> some View {
        content
            .opacity(PortalCurve.eased(spread, min(0.8, 0.42 + CGFloat(index) * 0.06), 0.95))
            .offset(x: (1 - PortalCurve.eased(spread, 0.1, 1)) * -10)
    }
}

private struct HidesNodeValueKey: EnvironmentKey { static let defaultValue = false }

extension EnvironmentValues {
    /// Its word is still on the way.
    var hidesNodeValue: Bool {
        get { self[HidesNodeValueKey.self] }
        set { self[HidesNodeValueKey.self] = newValue }
    }
}
