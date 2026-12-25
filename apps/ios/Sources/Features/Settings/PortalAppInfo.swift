import SwiftUI

/// What the app says about itself.
enum PortalAppInfo {
    private static func value(_ key: String) -> String { Bundle.main.infoDictionary?[key] as? String ?? "" }

    static var version: String { value("CFBundleShortVersionString") }
    static var build: String { value("CFBundleVersion") }
}

/// The icon of the app. The system gives an app only a small copy of its own icon, so this is a picture of it,
/// exported from `AppIcon.icon` at the size of the About page.
struct PortalAppIcon: View {
    let size: CGFloat

    var body: some View {
        Image("AppMark")
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .clipShape(.rect(cornerRadius: size * 0.2237, style: .continuous))
            .accessibilityHidden(true)
    }
}
