import SwiftUI
import UIKit

// MARK: - The shape of the composer
// A short draft lies on one line between its two buttons. A longer one, or one with files, gets the whole
// width, and the buttons stay in the corners below it:
//
//   ( + )  Message Agent…      ( ↑ )        [ file ] [ file ]
//                                           Make the sky warmer, and keep
//                                           the lighthouse sharp
//                                           ( + )                  ( ↑ )
//
// Everything is worked out here from four springs, in the space of the glass: x and y from its top left.

struct AgentComposerForm: Equatable {
    /// The circles. Touch reaches from them to the edge of the glass.
    static let button: CGFloat = 40
    /// From a circle to the glass. Both curves share a centre.
    static let inset = (PortalChrome.dockCompact - button) / 2
    /// Between two circles, and between files and words.
    static let gap: CGFloat = 8
    /// From the edge of the glass to words beside a circle.
    static let beside = inset + button + 10
    /// Around words that have the whole width: at the sides, above, and to the circles below.
    static let side: CGFloat = 19
    static let head: CGFloat = 16
    static let foot: CGFloat = 6
    /// The row of files, with the air above it.
    static let filesRow: CGFloat = 84

    let width: CGFloat
    /// One line in the text size of the reader, as the font has it and as the draft measures.
    var line: CGFloat = 21
    var first: CGFloat = 21
    /// 0 the words lie beside the buttons, 1 they have the whole width above them.
    var stack: CGFloat = 0
    /// Height of the lines after the first.
    var more: CGFloat = 0
    /// 1 when files lie above the words.
    var files: CGFloat = 0
    /// 1 when stopping and sending have a button each.
    var second: CGFloat = 0

    /// The glass around one line. Only very large text makes it taller than the rest of the dock.
    private var single: CGFloat { max(PortalChrome.dockCompact, line + 2 * Self.inset) }
    private var top: CGFloat { Self.head + files * (Self.filesRow + Self.gap - Self.head) }
    private var under: CGFloat { Self.foot + Self.button + Self.inset }

    var height: CGFloat { PortalCurve.lerp(single + more, top + first + more + under, stack) }

    /// What shows of the words. Their first line keeps its distance from the top, so while the glass grows the
    /// lines rise with it and the new one comes into view below them.
    var words: CGRect {
        let air = (single - first) / 2
        let x = PortalCurve.lerp(Self.beside, Self.side, stack), y = PortalCurve.lerp(air, top, stack)
        let trailing = PortalCurve.lerp(Self.beside + second * (Self.button + Self.gap), Self.side, stack)
        let bottom = height - PortalCurve.lerp(air, under, stack)
        return CGRect(x: x, y: y, width: max(0, width - x - trailing), height: max(0, bottom - y))
    }

    /// The files stay where they are on screen, and the rising edge of the glass uncovers them.
    var filesY: CGFloat { (files - 1) * (Self.filesRow + Self.gap - Self.head) }

    // MARK: Centres of the buttons

    var buttonY: CGFloat { height - PortalCurve.lerp(single / 2, Self.inset + Self.button / 2, stack) }
    var attachX: CGFloat { Self.inset + Self.button / 2 }
    var sendX: CGFloat { width - Self.inset - Self.button / 2 }
    /// Stopping comes out from behind the button for sending.
    var secondX: CGFloat { sendX - second * (Self.button + Self.gap) }

    // MARK: Words

    /// Whether a draft is short enough to lie beside the buttons.
    static func fits(_ text: String, in width: CGFloat, font: UIFont) -> Bool {
        // No sixty letters are that narrow, so a long draft is never measured here.
        guard text.utf16.count <= 60, !text.contains(where: \.isNewline) else { return text.isEmpty }
        return (text as NSString).size(withAttributes: [.font: font]).width + 3 <= width
    }
}

/// Moves the composer from one shape to the next.
@MainActor
@Observable
final class AgentComposerModel {
    /// What the draft asks for.
    struct Need: Equatable {
        var line: CGFloat = 21
        /// Height of all the lines that show.
        var text: CGFloat = 21
        var isStacked = false
        var hasFiles = false
        var hasSecond = false
    }

    private(set) var need = Need()
    let stack = PortalSpringValue(0, PortalMotion.draft)
    let more = PortalSpringValue(0, PortalMotion.draft, tolerance: 0.05)
    let files = PortalSpringValue(0, PortalMotion.draft)
    let second = PortalSpringValue(0, PortalMotion.bud)

    /// Out of sight it changes at once.
    func take(_ next: Need, animated: Bool) {
        need = next
        for (value, target) in [
            (stack, next.isStacked ? 1 : 0), (more, Self.more(next)), (files, next.hasFiles ? 1 : 0), (second, next.hasSecond ? 1 : 0)
        ] where value.target != target {
            if animated { value.to(target) } else { value.set(target) }
        }
    }

    /// Some scripts are a little taller than the font says. That is not a second line.
    private static func isSingle(_ need: Need) -> Bool { need.text < need.line * 1.5 }
    private static func more(_ need: Need) -> CGFloat { isSingle(need) ? 0 : need.text - need.line }

    func form(width: CGFloat) -> AgentComposerForm {
        AgentComposerForm(
            width: width, line: need.line, first: Self.isSingle(need) ? max(need.line, need.text) : need.line,
            stack: stack.value, more: more.value, files: files.value, second: second.value
        )
    }

    /// Where it comes to rest.
    func resting(width: CGFloat) -> AgentComposerForm { Self.resting(need, width: width) }

    static func resting(_ need: Need, width: CGFloat) -> AgentComposerForm {
        AgentComposerForm(
            width: width, line: need.line, first: isSingle(need) ? max(need.line, need.text) : need.line,
            stack: need.isStacked ? 1 : 0, more: more(need), files: need.hasFiles ? 1 : 0, second: need.hasSecond ? 1 : 0
        )
    }
}
