import SwiftUI

/// The three browsing pages and Agent, for the server in use.
enum PortalShellTab: Int, Hashable, CaseIterable {
    static let dockTabs: [Self] = [.workflows, .assets, .gallery]

    case workflows
    case assets
    case gallery
    case agent

    init(_ section: WorkspaceSection) {
        switch section {
        case .workflows: self = .workflows
        case .gallery: self = .gallery
        case .assets: self = .assets
        case .agent: self = .agent
        }
    }

    var glyph: PortalGlyph {
        switch self {
        case .workflows: return .workflows
        case .gallery: return .gallery
        case .assets: return .assets
        case .agent: return .agent
        }
    }

    var title: String {
        switch self {
        case .workflows: return "Workflows"
        case .gallery: return "Gallery"
        case .assets: return "Assets"
        case .agent: return "Agent"
        }
    }

    var section: WorkspaceSection {
        switch self {
        case .workflows: return .workflows
        case .gallery: return .gallery
        case .assets: return .assets
        case .agent: return .agent
        }
    }

    var light: CGFloat {
        switch self {
        case .workflows: return PortalHalo.Level.home
        case .assets: return PortalHalo.Level.assets
        case .gallery: return PortalHalo.Level.gallery
        case .agent: return PortalHalo.Level.agent
        }
    }

    /// Both media pages are prepared while Workflows is in view. Images, files and the transcript wait
    /// for the first visit.
    func shouldMount(selected: Self) -> Bool {
        self == selected || (selected == .workflows && (self == .assets || self == .gallery))
    }
}

extension Notification.Name {
    static let portalAgentAttachRequested = Notification.Name("PortalAgentAttachRequested")
}
