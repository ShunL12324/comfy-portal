import SwiftUI
import UIKit

/// A prompt that reads like text and edits like text. A tap puts the caret where it lands.
struct PromptField: UIViewRepresentable {
    enum Look: Equatable {
        case prompt, quiet, page

        var size: CGFloat { self == .prompt ? 16.5 : self == .page ? 18 : 15 }
        var lineHeight: CGFloat { self == .prompt ? 24 : self == .page ? 26 : 21 }
        var ink: UIColor { self == .quiet ? UIColor(PortalTheme.ink2) : PortalTheme.inkUIColor }
    }

    @Binding var text: String
    @Binding var isEditing: Bool
    var look = Look.prompt
    /// How many lines are shown while nobody types.
    var lines: Int?
    var placeholder = ""
    let label: String
    let identifier: String

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> PromptTextView {
        let view = PromptTextView(usingTextLayoutManager: false)
        view.delegate = context.coordinator
        view.backgroundColor = .clear
        view.tintColor = PortalTheme.signalUIColor
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.textContainer.lineBreakMode = .byTruncatingTail
        view.isScrollEnabled = false
        view.isEditable = false
        view.isSelectable = false
        view.autocapitalizationType = .none
        view.autocorrectionType = .no
        view.smartQuotesType = .no
        view.smartDashesType = .no
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.setContentHuggingPriority(.defaultLow, for: .horizontal)
        view.addGestureRecognizer(context.coordinator.tap)
        view.onActivate = { [weak coordinator = context.coordinator] in coordinator?.begin(at: nil) }
        context.coordinator.view = view
        context.coordinator.addPlaceholder(to: view)
        // Listens from the first prompt on, so it knows the keyboard before anyone types.
        _ = PortalKeyboard.shared
        return view
    }

    func updateUIView(_ view: PromptTextView, context: Context) {
        let coordinator = context.coordinator
        coordinator.parent = self
        coordinator.typeSize = context.environment.dynamicTypeSize
        view.accessibilityIdentifier = identifier
        view.accessibilityLabel = label
        coordinator.refresh()
        coordinator.followFocus()
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView view: PromptTextView, context: Context) -> CGSize? {
        guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
        return CGSize(width: width, height: context.coordinator.height(for: width))
    }

    final class PromptTextView: UITextView {
        var onActivate: (() -> Void)?

        override func accessibilityActivate() -> Bool {
            guard !isEditable else { return super.accessibilityActivate() }
            onActivate?()
            return true
        }
    }

    @MainActor
    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: PromptField
        weak var view: PromptTextView?
        var typeSize = DynamicTypeSize.large
        private(set) lazy var tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
        private let placeholder = UILabel()
        /// All lines show, and the screen is ahead of the page.
        private var isWriting = false
        private var drawn: Drawn?
        private var heights: [CGFloat: CGFloat] = [:]

        private struct Drawn: Equatable {
            let text: String
            let look: Look
            let lines: Int?
            let typeSize: DynamicTypeSize
        }

        init(_ parent: PromptField) { self.parent = parent }

        // MARK: Drawing

        private func scaled(_ value: CGFloat) -> CGFloat {
            UIFontMetrics(forTextStyle: .body).scaledValue(for: value, compatibleWith: view?.traitCollection)
        }

        private func font(_ size: CGFloat) -> UIFont {
            UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: size), compatibleWith: view?.traitCollection)
        }

        private var base: [NSAttributedString.Key: Any] {
            let font = font(parent.look.size), paragraph = NSMutableParagraphStyle()
            paragraph.lineSpacing = max(0, scaled(parent.look.lineHeight) - font.lineHeight)
            // A truncated line is the last one the reader sees, not every line of a paragraph.
            paragraph.lineBreakMode = !isWriting && parent.lines == 1 ? .byTruncatingTail : .byWordWrapping
            return [.font: font, .foregroundColor: parent.look.ink, .paragraphStyle: paragraph]
        }

        func refresh() {
            guard let view else { return }
            if isWriting {
                // The screen is the truth while someone types. Another writer wins only between two words of an
                // input method.
                if view.text != parent.text, view.markedTextRange == nil { draw() }
                return
            }
            let next = Drawn(text: parent.text, look: parent.look, lines: parent.lines, typeSize: typeSize)
            guard next != drawn else { return }
            drawn = next
            draw()
            view.accessibilityHint = "Double-tap to edit"
        }

        private func draw() {
            guard let view else { return }
            let caret = view.selectedRange.location
            view.textContainer.maximumNumberOfLines = isWriting ? 0 : parent.lines ?? 0
            view.attributedText = NSAttributedString(string: parent.text, attributes: base)
            if isWriting {
                view.typingAttributes = base
                view.selectedRange = NSRange(location: min(caret, view.text.utf16.count), length: 0)
            }
            showsPlaceholder(parent.text.isEmpty)
            changed()
        }

        func addPlaceholder(to view: UITextView) {
            placeholder.numberOfLines = 1
            placeholder.isAccessibilityElement = false
            placeholder.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(placeholder)
            NSLayoutConstraint.activate([
                placeholder.topAnchor.constraint(equalTo: view.topAnchor),
                placeholder.leadingAnchor.constraint(equalTo: view.leadingAnchor)
            ])
        }

        private func showsPlaceholder(_ isEmpty: Bool) {
            placeholder.isHidden = !isEmpty
            placeholder.text = parent.placeholder
            placeholder.font = font(parent.look.size)
            placeholder.textColor = UIColor(PortalTheme.ink3)
        }

        // MARK: Size

        private func changed() {
            heights.removeAll(keepingCapacity: true)
            view?.invalidateIntrinsicContentSize()
        }

        func height(for width: CGFloat) -> CGFloat {
            if let known = heights[width] { return known }
            guard let view else { return 0 }
            let fitted = view.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
            let height = max(ceil(fitted), ceil(font(parent.look.size).lineHeight))
            heights[width] = height
            return height
        }

        // MARK: Touch and focus

        @objc private func tapped() {
            guard let view, !isWriting else { return }
            var fraction: CGFloat = 0
            let character = view.layoutManager.characterIndex(
                for: tap.location(in: view), in: view.textContainer, fractionOfDistanceBetweenInsertionPoints: &fraction
            )
            begin(at: character + (fraction > 0.5 ? 1 : 0))
        }

        /// Without a place the caret goes to the end.
        func begin(at offset: Int?) {
            guard let view, !isWriting else { return }
            isWriting = true
            drawn = nil
            tap.isEnabled = false
            view.isEditable = true
            view.isSelectable = true
            draw()
            let end = view.text.utf16.count
            view.selectedRange = NSRange(location: min(offset ?? end, end), length: 0)
            view.accessibilityHint = nil
            view.becomeFirstResponder()
            if !parent.isEditing { parent.isEditing = true }
        }

        /// The page can ask for the caret, and take it away.
        func followFocus() {
            guard let view else { return }
            let wanted = parent.isEditing
            guard wanted != isWriting else { return }
            DispatchQueue.main.async { [weak self] in
                guard let self, parent.isEditing == wanted, isWriting != wanted else { return }
                if wanted { begin(at: nil) } else { view.resignFirstResponder() }
            }
        }

        /// The page follows once it has made room for the keyboard, and then line by line.
        func textViewDidBeginEditing(_ view: UITextView) {
            let center = NotificationCenter.default
            center.addObserver(self, selector: #selector(keyboardMoves), name: UIResponder.keyboardWillShowNotification, object: nil)
            center.addObserver(self, selector: #selector(keyboardStands), name: UIResponder.keyboardDidShowNotification, object: nil)
        }

        @objc private func keyboardMoves() {
            DispatchQueue.main.async { [weak self] in self?.view?.keepCaretInView() }
        }

        @objc private func keyboardStands() { view?.keepCaretInView() }

        func textViewDidChangeSelection(_ view: UITextView) {
            guard isWriting, view.isFirstResponder else { return }
            DispatchQueue.main.async { [weak view] in view?.keepCaretInView() }
        }

        func textViewDidChange(_ view: UITextView) {
            showsPlaceholder(view.text.isEmpty)
            // An emptied field forgets how its text looks.
            if view.markedTextRange == nil { view.typingAttributes = base }
            changed()
            if parent.text != view.text { parent.text = view.text }
        }

        func textViewDidEndEditing(_ view: UITextView) {
            if parent.text != view.text { parent.text = view.text }
            let final = view.text ?? ""
            NotificationCenter.default.removeObserver(self)
            isWriting = false
            view.isEditable = false
            view.isSelectable = false
            tap.isEnabled = true
            parent.isEditing = false
            // The binding can still hold the previous letter here; then the next update brings it into step.
            if parent.text == final { refresh() }
        }
    }
}
