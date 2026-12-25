import SwiftUI

// MARK: - Words as they come in
// A stream arrives in lumps. The new characters come into focus one after the other instead.

struct AgentInk: ViewModifier {
    let length: Int
    @State private var reached: Double = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .textRenderer(Renderer(reached: reduceMotion ? .infinity : reached))
            .onChange(of: length, initial: true) { _, length in
                withAnimation(.linear(duration: 0.45)) { reached = Double(length) + Renderer.soft }
            }
    }

    struct Renderer: TextRenderer {
        /// Characters on their way at the same time.
        static let soft: Double = 14
        var reached: Double

        var animatableData: Double {
            get { reached }
            set { reached = newValue }
        }

        func draw(layout: Text.Layout, in context: inout GraphicsContext) {
            var place = 0
            for line in layout {
                let count = line.reduce(0) { $0 + $1.count }
                defer { place += count }
                // Lines that stand are drawn whole.
                if Double(place + count) + Self.soft <= reached {
                    context.draw(line)
                    continue
                }
                var index = place
                for glyph in line.joined() {
                    let part = min(1, max(0, (reached - Double(index)) / Self.soft))
                    index += 1
                    guard part > 0 else { continue }
                    var ink = context
                    ink.opacity = part
                    if part < 1 { ink.addFilter(.blur(radius: 4 * (1 - part))) }
                    ink.draw(glyph)
                }
            }
        }
    }
}
