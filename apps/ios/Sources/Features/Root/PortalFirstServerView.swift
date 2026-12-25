import SwiftUI

/// Before there is a server: the way to add one, and help for each place where ComfyUI can run.
struct PortalFirstServerView: View {
    @EnvironmentObject private var store: AppStore
    @AppStorage(ConnectionGuide.placeKey) private var place = ConnectionGuide.Place.local

    var body: some View {
        PortalStart(
            title: "Connect to ComfyUI",
            message: "Add the address of the computer it runs on.",
            button: .init(id: "fresh.createWorkspace", glyph: .plus, title: "Add Server") {
                store.editingWorkspaceId = nil
                store.showConnectSheet = true
            },
            header: "Where does ComfyUI run?",
            steps: ConnectionGuide.Place.allCases.map { choice in
                .init(id: "fresh.guide.\(choice.rawValue)", glyph: choice.glyph, title: choice.question, detail: choice.hint) {
                    place = choice
                    store.showGuideSheet = true
                }
            }
        ) {
            PortalServerRack(activity: .idle, size: 76)
        }
    }
}
