import SwiftUI
import UIKit

/// Uses the system paste control so reading the user's clipboard always follows
/// a deliberate tap. UIPasteControl composites onto an opaque base and resolves
/// colours at creation, so rebuild the control when appearance changes.
struct PortalTextPasteButton: View {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    var background: UIColor = PortalTheme.canvasUIColor
    let onPaste: (String) -> Void

    var body: some View {
        TextPasteControl(dark: scheme == .dark, highContrast: contrast == .increased, background: background, onPaste: onPaste)
            .id(scheme)
            .id(contrast == .increased)
            .frame(minWidth: PortalTheme.minTouchTarget, minHeight: PortalTheme.minTouchTarget)
    }
}

private struct TextPasteControl: UIViewRepresentable {
    let dark: Bool
    let highContrast: Bool
    let background: UIColor
    @Environment(\.isEnabled) private var enabled
    let onPaste: (String) -> Void

    final class Target: UIResponder {
        var receive: ((String) -> Void)?

        override init() {
            super.init()
            pasteConfiguration = UIPasteConfiguration(forAccepting: NSString.self)
        }

        override func paste(itemProviders: [NSItemProvider]) {
            let item = itemProviders.first { $0.canLoadObject(ofClass: NSString.self) }
            item?.loadObject(ofClass: NSString.self) { [weak self] value, _ in
                guard let text = value as? String else { return }
                Task { @MainActor in self?.receive?(text) }
            }
        }
    }

    func makeCoordinator() -> Target { Target() }

    func makeUIView(context: Context) -> UIPasteControl {
        let configuration = UIPasteControl.Configuration()
        let traits = UITraitCollection { attributes in
            // Both the import and connection editors are presented in sheets.
            // Resolve system backgrounds at that elevation before UIPasteControl flattens them.
            attributes.userInterfaceLevel = .elevated
            attributes.userInterfaceStyle = dark ? .dark : .light
            attributes.accessibilityContrast = highContrast ? .high : .normal
        }
        configuration.baseBackgroundColor = background.resolvedColor(with: traits)
        configuration.baseForegroundColor = PortalTheme.inkUIColor.resolvedColor(with: traits)
        configuration.displayMode = .labelOnly
        let control = UIPasteControl(configuration: configuration)
        control.target = context.coordinator
        control.setContentHuggingPriority(.required, for: .horizontal)
        control.setContentCompressionResistancePriority(.required, for: .horizontal)
        return control
    }

    func updateUIView(_ control: UIPasteControl, context: Context) {
        context.coordinator.receive = enabled ? onPaste : nil
        control.isUserInteractionEnabled = enabled
    }
}
