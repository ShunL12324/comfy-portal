import SwiftUI

/// Code or a command, set in mono on a quiet ground, with a button that takes it along.
struct PortalCodeBlock: View {
    let code: String
    var copyLabel = "Copy Code"
    /// What it is for, above the line.
    var caption: String?
    /// A command that has to be read whole goes on in the next line instead of off the edge.
    var wraps = false
    @State private var isCopied = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            if wraps {
                VStack(alignment: .leading, spacing: 2) {
                    if let caption { Text(verbatim: caption).portalFont(.footnote).foregroundStyle(PortalTheme.ink2) }
                    text.fixedSize(horizontal: false, vertical: true)
                }
                .padding(.vertical, caption == nil ? 13 : 9)
                .padding(.leading, 14)
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                ScrollView(.horizontal) {
                    text
                        .fixedSize()
                        .padding(.vertical, 13)
                        .padding(.leading, 14)
                }
                .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
                .scrollIndicators(.hidden)
            }
            Button {
                UIPasteboard.general.string = code
                PortalHaptics.selection()
                isCopied = true
            } label: {
                PortalCopyMark(isCopied: isCopied)
                    .frame(width: PortalChrome.control, height: PortalChrome.control)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PortalPressStyle())
            .accessibilityLabel(copyLabel)
            .accessibilityValue(isCopied ? "Copied" : "")
        }
        .frame(minHeight: PortalChrome.control)
        .background(PortalTheme.fill, in: .rect(cornerRadius: PortalRadius.medium, style: .continuous))
        .portalCopied($isCopied)
    }

    private var text: some View {
        Text(verbatim: code)
            .portalFont(.mono)
            .foregroundStyle(PortalTheme.ink)
            .lineSpacing(3)
            .textSelection(.enabled)
    }
}

/// Two sheets of paper that turn into a check.
struct PortalCopyMark: View {
    let isCopied: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            if isCopied {
                PortalIcon(.check, size: .sm, color: PortalTheme.ink).transition(AsymmetricTransition(insertion: PortalWordRise(), removal: OpacityTransition()))
            } else {
                PortalIcon(.copy, size: .sm, color: PortalTheme.ink2).transition(.opacity)
            }
        }
        .animation(PortalMotion.swap.animation(reduceMotion), value: isCopied)
        .accessibilityHidden(true)
    }
}

extension View {
    /// Takes the check back after a moment.
    func portalCopied(_ isCopied: Binding<Bool>) -> some View {
        task(id: isCopied.wrappedValue) {
            guard isCopied.wrappedValue else { return }
            try? await Task.sleep(for: .seconds(1.8))
            if !Task.isCancelled { isCopied.wrappedValue = false }
        }
    }
}
