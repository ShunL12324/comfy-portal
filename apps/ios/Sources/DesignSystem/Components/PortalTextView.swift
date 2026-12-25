import SwiftUI
import UIKit

/// A growing multi-line text field whose binding always equals what is on screen.
///
/// SwiftUI's `TextField(axis: .vertical)` keeps its own copy of the text and does not publish every kind
/// of edit back to the binding: some input-method operations (a keyboard's "hold to clear", edits made
/// while text is still being composed) left the binding on the old text, and when the field ended editing
/// SwiftUI wrote that old text back — the cleared draft "came back". Here the UITextView is the source of
/// truth while editing: every change is pushed (`textViewDidChange`), the final text is pushed again when
/// editing ends, and outside changes (send, switching conversation) only replace the text when nothing is
/// being composed.
struct PortalTextView: UIViewRepresentable {
    @Binding var text: String
    var placeholder: String = ""
    var lines: ClosedRange<Int> = 1...5
    var lineSpacing: CGFloat = 0
    /// Let the parent supply a bounded, full-height viewport instead of growing by line count.
    var fillsEditor = false
    /// Code and data: the characters stay in columns.
    var isMono = false
    /// Mirrors editing; setting it to false ends editing, to true starts it.
    var isFocused: Binding<Bool>? = nil
    var autocapitalization: UITextAutocapitalizationType = .sentences
    var autocorrection: UITextAutocorrectionType = .default
    var accessibilityLabel: String? = nil
    var accessibilityIdentifier: String? = nil

    private var font: UIFont {
        guard isMono else { return .preferredFont(forTextStyle: .body) }
        return UIFontMetrics(forTextStyle: .footnote).scaledFont(for: .monospacedSystemFont(ofSize: 13, weight: .regular))
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.delegate = context.coordinator
        view.font = font
        view.adjustsFontForContentSizeCategory = true
        view.textColor = .label
        view.tintColor = PortalTheme.signalUIColor
        view.linkTextAttributes[.foregroundColor] = PortalTheme.inkUIColor
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.isScrollEnabled = fillsEditor
        view.showsVerticalScrollIndicator = fillsEditor
        view.keyboardDismissMode = fillsEditor ? .interactive : .none
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.setContentHuggingPriority(.defaultLow, for: .horizontal)
        view.text = text
        context.coordinator.applyParagraphSpacing(to: view)
        context.coordinator.placeholder.text = placeholder
        context.coordinator.attachPlaceholder(to: view)
        apply(to: view, isEnabled: context.environment.isEnabled)
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.parent = self
        // Outside changes win only when nothing is being composed, so an input method is never cut off.
        if view.text != text, view.markedTextRange == nil {
            view.text = text
            context.coordinator.applyParagraphSpacing(to: view)
            context.coordinator.invalidateMeasurements()
        }
        context.coordinator.showPlaceholder(placeholder, in: view)
        context.coordinator.refreshPlaceholder(view)
        apply(to: view, isEnabled: context.environment.isEnabled)
        context.coordinator.reconcileFocus(of: view)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView view: UITextView, context: Context) -> CGSize? {
        if fillsEditor {
            guard let width = proposal.width, let height = proposal.height, width.isFinite, height.isFinite else { return nil }
            return CGSize(width: max(0, width), height: max(0, height))
        }
        return context.coordinator.measuredSize(of: view, width: proposal.width ?? 280)
    }

    private func apply(to view: UITextView, isEnabled: Bool) {
        // UIKit remembers a field that was switched off with the keyboard on it, and gives it back with the switch.
        // Whether it comes back is for the page to say.
        if !isEnabled, view.isFirstResponder { view.resignFirstResponder() }
        // SwiftUI's hit-test mask doesn't automatically deactivate a
        // UITextView retained behind a folded toolbar.
        view.isUserInteractionEnabled = isEnabled
        view.accessibilityElementsHidden = !isEnabled
        view.autocapitalizationType = autocapitalization
        view.autocorrectionType = autocorrection
        view.accessibilityLabel = accessibilityLabel ?? placeholder
        view.accessibilityIdentifier = accessibilityIdentifier
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: PortalTextView
        let placeholder = UILabel()

        init(_ parent: PortalTextView) {
            self.parent = parent
        }

        // UIKit may start resigning before textViewDidEndEditing updates the
        // binding. Do not replay a focus request from the intervening keyboard
        // layout pass once the user has already left the field (or vice versa).
        private var pendingFocus: Bool?

        func reconcileFocus(of view: UITextView) {
            let requested = view.isUserInteractionEnabled ? parent.isFocused?.wrappedValue : false
            guard let requested, requested != view.isFirstResponder else {
                pendingFocus = nil
                return
            }
            guard pendingFocus != requested else { return }
            pendingFocus = requested
            DispatchQueue.main.async { [weak self, weak view] in
                guard let self, self.pendingFocus == requested else { return }
                self.pendingFocus = nil
                guard let view else { return }
                let current = view.isUserInteractionEnabled ? self.parent.isFocused?.wrappedValue : false
                guard current == requested, view.isFirstResponder != requested else { return }
                if requested {
                    if view.window != nil { view.becomeFirstResponder() }
                } else {
                    view.resignFirstResponder()
                }
            }
        }

        // SwiftUI proposes several widths in a single layout pass. Measuring the full
        // prompt through TextKit on each pass dominates scrolling long workflows.
        private var heights: [CGFloat: CGFloat] = [:]
        private var measuredFont: UIFont?
        private var pendingScroll: Bool?

        /// Apply paragraph attributes only to a fresh value. Replacing attributed
        /// text while typing discards marked text, selection and undo history.
        func applyParagraphSpacing(to view: UITextView) {
            guard parent.lineSpacing > 0, view.markedTextRange == nil else { return }
            let paragraph = NSMutableParagraphStyle()
            paragraph.lineSpacing = parent.lineSpacing
            if view.textStorage.length > 0 {
                view.textStorage.addAttribute(.paragraphStyle, value: paragraph,
                                              range: NSRange(location: 0, length: view.textStorage.length))
            }
            view.typingAttributes[.paragraphStyle] = paragraph
        }

        func invalidateMeasurements() { heights.removeAll(keepingCapacity: true) }

        func measuredSize(of view: UITextView, width: CGFloat) -> CGSize {
            if view.font != measuredFont {
                measuredFont = view.font
                invalidateMeasurements()
            }
            // Round each line separately to leave room for mixed CJK/Latin baselines.
            let line = ceil(view.font?.lineHeight ?? 22) + parent.lineSpacing
            let minimum = line * CGFloat(parent.lines.lowerBound)
            let maximum = (line + 1) * CGFloat(parent.lines.upperBound)
            // Infinite proposals probe flexibility. Do not run TextKit for these.
            if !width.isFinite { return CGSize(width: .greatestFiniteMagnitude, height: minimum) }
            guard width > 1 else { return CGSize(width: 0, height: minimum) }

            let fitting: CGFloat
            if let known = heights[width] {
                fitting = known
            } else {
                fitting = view.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
                if heights.count >= 4 { invalidateMeasurements() }
                heights[width] = fitting
            }
            // A layout pass can consider a narrow width, then settle on a wide one.
            // Coalesce those requests so stale proposals never re-enable scrolling.
            let scroll = fitting > maximum + 0.5
            if pendingScroll != nil {
                pendingScroll = scroll
            } else if view.isScrollEnabled != scroll {
                pendingScroll = scroll
                DispatchQueue.main.async { [weak self, weak view] in
                    guard let self, let enabled = self.pendingScroll else { return }
                    self.pendingScroll = nil
                    guard let view, view.isScrollEnabled != enabled else { return }
                    view.isScrollEnabled = enabled
                    if !enabled { view.setContentOffset(.zero, animated: false) }
                }
            }
            return CGSize(width: width, height: ceil(min(max(fitting, minimum), maximum)))
        }

        func attachPlaceholder(to view: UITextView) {
            placeholder.font = parent.font
            placeholder.adjustsFontForContentSizeCategory = true
            placeholder.textColor = UIColor(PortalTheme.ink2)
            placeholder.numberOfLines = parent.fillsEditor ? 0 : 1
            // One line has to say it all, in every text size.
            placeholder.adjustsFontSizeToFitWidth = !parent.fillsEditor
            placeholder.minimumScaleFactor = 0.6
            placeholder.isAccessibilityElement = false
            placeholder.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(placeholder)
            NSLayoutConstraint.activate([
                placeholder.leadingAnchor.constraint(equalTo: view.leadingAnchor),
                placeholder.topAnchor.constraint(equalTo: view.topAnchor),
                placeholder.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor),
            ])
            refreshPlaceholder(view)
        }

        /// Other words for the same field come in softly.
        func showPlaceholder(_ text: String, in view: UITextView) {
            guard placeholder.text != text else { return }
            guard view.window != nil, !placeholder.isHidden else { return placeholder.text = text }
            UIView.transition(with: placeholder, duration: 0.2, options: .transitionCrossDissolve) { [placeholder] in
                placeholder.text = text
            }
        }

        func refreshPlaceholder(_ view: UITextView) {
            placeholder.isHidden = !view.text.isEmpty || view.markedTextRange != nil
        }

        /// Every edit, from any keyboard or input method, including text still being composed.
        func textViewDidChange(_ view: UITextView) {
            if view.textStorage.length == 0 { applyParagraphSpacing(to: view) }
            invalidateMeasurements()
            push(view)
            refreshPlaceholder(view)
        }

        func textViewDidBeginEditing(_ view: UITextView) {
            pendingFocus = nil
            if parent.isFocused?.wrappedValue == false { parent.isFocused?.wrappedValue = true }
        }

        /// Whatever is on screen when editing ends is the text — nothing old is written back.
        func textViewDidEndEditing(_ view: UITextView) {
            pendingFocus = nil
            invalidateMeasurements()
            push(view)
            refreshPlaceholder(view)
            if parent.isFocused?.wrappedValue == true { parent.isFocused?.wrappedValue = false }
        }

        func push(_ view: UITextView) {
            let current = view.text ?? ""
            if parent.text != current { parent.text = current }
        }
    }
}

/// iOS offers to save what a masked field holds when its page leaves. A key belongs in the Keychain of this app
/// and not in Passwords, so the field is empty by then.
final class PortalSecretField: UITextField {
    private static let live = NSHashTable<PortalSecretField>.weakObjects()

    /// The keyboard is here or on its way.
    fileprivate(set) var isWanted = false
    static var holdsKeyboard: Bool { live.allObjects.contains { $0.isWanted || $0.isFirstResponder } }

    /// What was typed is kept, and its page is about to leave. The keyboard goes first: a masked field that
    /// changes under it leaves the next page with the room of a keyboard that is no longer there.
    static func forgetAll() {
        for field in live.allObjects {
            field.resignFirstResponder()
            field.forget()
        }
    }

    override func willMove(toWindow window: UIWindow?) {
        super.willMove(toWindow: window)
        if window == nil { forget() } else { Self.live.add(self) }
    }

    private func forget() {
        text = ""
        isSecureTextEntry = false
    }
}

/// A draft that can be shown in place. Swapping SwiftUI's SecureField
/// and TextField destroys the first responder and collapses its sheet.
struct PortalSecretInput: UIViewRepresentable {
    @Binding var text: String
    @Binding var focused: Bool
    let revealed: Bool
    let placeholder: String
    let label: String
    let identifier: String
    var onSubmit: (() -> Void)? = nil

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextField {
        let field = PortalSecretField()
        field.delegate = context.coordinator
        field.addTarget(context.coordinator, action: #selector(Coordinator.edited(_:)), for: .editingChanged)
        field.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: 17, weight: .medium))
        field.adjustsFontForContentSizeCategory = true
        field.textColor = PortalTheme.inkUIColor
        field.tintColor = PortalTheme.signalUIColor
        field.returnKeyType = .done
        // A key is not a sign-in. As a password iOS would offer to save it to the Passwords app, away from the
        // place this app promises to keep it. A code is never offered.
        field.textContentType = .oneTimeCode
        field.autocorrectionType = .no
        field.autocapitalizationType = .none
        field.smartDashesType = .no
        field.smartQuotesType = .no
        field.spellCheckingType = .no
        field.isSecureTextEntry = !revealed
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        field.setContentHuggingPriority(.defaultLow, for: .horizontal)
        field.accessibilityLabel = label
        field.accessibilityIdentifier = identifier
        return field
    }

    func updateUIView(_ field: UITextField, context: Context) {
        context.coordinator.parent = self
        if field.placeholder != placeholder {
            field.attributedPlaceholder = NSAttributedString(
                string: placeholder, attributes: [.foregroundColor: UIColor(PortalTheme.ink3)]
            )
        }
        if field.markedTextRange == nil, field.text != text { field.text = text }
        if field.isSecureTextEntry == revealed {
            context.coordinator.setSecure(!revealed, in: field)
        }
        context.coordinator.followFocusRequest(in: field)
    }

    final class Coordinator: NSObject, UITextFieldDelegate {
        var parent: PortalSecretInput
        private var restoring = false
        init(_ parent: PortalSecretInput) { self.parent = parent }

        // A keyboard can temporarily stop reporting a first responder while
        // UIKit is taking the app-switcher snapshot. Request focus only on an
        // external transition (e.g. Next), never inside that layout pass.
        private var wantsFocus = false

        func followFocusRequest(in field: UITextField) {
            guard wantsFocus != parent.focused else { return }
            wantsFocus = parent.focused
            (field as? PortalSecretField)?.isWanted = wantsFocus
            guard wantsFocus, !field.isFirstResponder else { return }
            DispatchQueue.main.async { [weak self, weak field] in
                guard let self, wantsFocus, parent.focused,
                      let field, !field.isFirstResponder,
                      field.window?.windowScene?.activationState == .foregroundActive else { return }
                field.becomeFirstResponder()
            }
        }

        func setSecure(_ secure: Bool, in field: UITextField) {
            let range = field.selectedTextRange
            if field.markedTextRange != nil { field.unmarkText() }
            field.isSecureTextEntry = secure
            if secure && field.isFirstResponder { restoreDraft(in: field) }
            if let range { field.selectedTextRange = range }
        }

        /// UIKit clears a previously masked string on the first new key.
        /// Reinsert only this session’s typed draft through UITextInput so
        /// the next edit continues at the caret without replacing that draft.
        private func restoreDraft(in field: UITextField) {
            guard let current = field.text, !current.isEmpty else { return }
            restoring = true
            defer { restoring = false }
            field.text = ""
            field.insertText(current)
        }

        @objc func edited(_ field: UITextField) {
            guard !restoring else { return }
            let value = field.text ?? ""
            if parent.text != value { parent.text = value }
        }

        func textFieldDidBeginEditing(_ field: UITextField) {
            wantsFocus = true
            (field as? PortalSecretField)?.isWanted = true
            if field.isSecureTextEntry { restoreDraft(in: field) }
            if !parent.focused { parent.focused = true }
        }

        func textFieldDidEndEditing(_ field: UITextField) {
            wantsFocus = false
            (field as? PortalSecretField)?.isWanted = false
            edited(field)
            if parent.focused { parent.focused = false }
        }

        func textFieldShouldReturn(_ field: UITextField) -> Bool {
            edited(field)
            field.resignFirstResponder()
            parent.onSubmit?()
            return true
        }
    }
}
