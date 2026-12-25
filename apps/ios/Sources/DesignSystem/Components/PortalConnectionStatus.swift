import SwiftUI
import UIKit

// The top capsule summarizes the connection. The switcher is where users can retry.
enum PortalConnectionState: Equatable {
    case noServer
    case online(detail: String?)
    case checking(host: String)
    case offline(title: String, detail: String, needsSystemSettings: Bool)

    static func evaluate(connection: ServerConnection?, isChecking: Bool) -> PortalConnectionState {
        guard let conn = connection else { return .noServer }
        if conn.online {
            return .online(detail: conn.hardwareSummaryText)
        }
        if isChecking {
            return .checking(host: conn.host)
        }
        return .offline(
            title: conn.lastFailureReason?.shortTitle ?? "Server offline",
            detail: conn.host,
            needsSystemSettings: conn.lastFailureReason == .localNetworkDenied
        )
    }

    /// A background health check must not displace the active server's name.
    var toolbarDetail: String? {
        switch self {
        case .checking: "Connecting…"
        case .offline: "Offline"
        case .online, .noServer: nil
        }
    }

    /// Why the server cannot be used.
    var trouble: String? {
        switch self {
        case .offline(let title, _, _): title
        case .noServer: "No address"
        case .online, .checking: nil
        }
    }

    var progress: String? {
        if case .checking = self { return "Connecting…" }
        return nil
    }

    var needsSystemSettings: Bool {
        if case .offline(_, _, let needsSettings) = self { return needsSettings }
        return false
    }

    func activity(isBusy: Bool) -> PortalServerActivity {
        switch self {
        case .online: isBusy ? .busy : .idle
        case .checking: .connecting
        case .offline, .noServer: .offline
        }
    }
}

extension ConnectionLiveState {
    func status(for connection: ServerConnection?) -> PortalConnectionState {
        .evaluate(
            connection: connection,
            isChecking: connection.map { checkingConnectionIDs.contains($0.id) } ?? false
        )
    }
}

extension ComfyConnectionFailureReason {
    var requiresAttention: Bool {
        switch self {
        case .localNetworkDenied, .hostNotFound, .tlsError, .unauthorized, .serverError: true
        case .timedOut, .connectionRefused, .unknown: false
        }
    }
}

extension AppStore {
    func serversMatching(_ query: String) -> [Workspace] {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !term.isEmpty else { return workspaces }
        return workspaces.filter {
            $0.name.localizedCaseInsensitiveContains(term)
            || connection(for: $0)?.host.localizedCaseInsensitiveContains(term) == true
        }
    }
}
