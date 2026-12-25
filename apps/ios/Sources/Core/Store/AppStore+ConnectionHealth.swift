import Foundation
import Network
import SwiftUI
import UIKit

enum PortalNetworkBackoff {
    /// Exponential backoff delay in seconds: `base * 2^(failures - 1)` capped at `cap` (default 2s → 4s → 8s → … → 60s).
    static func delaySeconds(
        forConsecutiveFailures failures: Int,
        base: TimeInterval = 2.0,
        cap: TimeInterval = 60.0
    ) -> TimeInterval {
        guard failures > 0 else { return 0 }
        let exponent = Double(min(failures - 1, 10))
        return min(cap, base * pow(2.0, exponent))
    }
}

/// Slow-server tolerant health checks, actionable Offline failure reasons,
/// Auto HTTP/HTTPS scheme probing with HTTPS pinning, active-generation busy protection,
/// automatic offline-to-online recovery (`NWPathMonitor` + API success), and background-gated foreground refresh.
extension AppStore {
    /// Runs a user-initiated refresh (such as SwiftUI `.refreshable`) inside an unstructured task
    /// so releasing the pull-to-refresh gesture or a mid-refresh view update NEVER cancels the
    /// `/system_stats` probe or the subsequent server workflow sync.
    func runProtectedRefresh(for workspaceId: String, triggerServerSync: Bool = true) async {
        let task: Task<Void, Never>
        if let existing = activeRefreshTasks[workspaceId] {
            task = existing
        } else {
            let created = Task { @MainActor [weak self] in
                defer { self?.activeRefreshTasks[workspaceId] = nil }
                await self?.refreshConnectionWithDiagnostics(
                    for: workspaceId,
                    triggerServerSync: triggerServerSync
                )
            }
            activeRefreshTasks[workspaceId] = created
            task = created
        }
        await task.value
    }

    func isCheckingConnection(_ connectionId: String) -> Bool {
        checkingConnectionIDs.contains(connectionId)
    }

    /// Marks a connection online as soon as ANY ComfyUI API or WebSocket response succeeds.
    /// No-ops cleanly when the connection is already online with no failure metadata (0 `AppStore.objectWillChange`).
    func markConnectionReachable(_ connectionId: String, revision: Int) {
        guard let cIdx = connections.firstIndex(where: { $0.id == connectionId && $0.revision == revision }) else {
            return
        }
        let wasOffline = !connections[cIdx].online
        guard wasOffline || connections[cIdx].lastFailureReason != nil || connections[cIdx].lastFailureMessage != nil else {
            return
        }
        connections[cIdx].online = true
        connections[cIdx].lastFailureReason = nil
        connections[cIdx].lastFailureMessage = nil
        saveToDisk()

        if wasOffline && autoRecoverJobs {
            Task { [weak self] in
                await self?.recoverRecoverableJobs(forConnectionId: connectionId)
            }
        }
    }

    /// Marks a connection offline when a real connection-level network error occurs (e.g. from health probe
    /// or Assets refresh/upload), obeying the cancellation rule (NEVER flip offline on cancellation / `-999`) and
    /// active-generation busy protection (NEVER flip offline on `.timedOut` while generating).
    func recordConnectionNetworkFailure(
        _ error: Error,
        forConnectionId connectionId: String,
        expectedRevision: Int,
        expectedHost: String
    ) {
        if ComfyAPIError.isCancellationError(error) || Task.isCancelled {
            return
        }
        let apiErr = ComfyAPIError.classifyNetworkError(error, host: expectedHost)
        guard apiErr != .cancelled else { return }
        switch apiErr {
        case .unreachable, .timedOut, .connectionRefused, .hostNotFound, .localNetworkDenied, .tlsError, .unauthorized:
            break
        default:
            // Non-connection-level errors (HTTP 4xx/5xx validation, rejected, invalidResponse) prove the server
            // responded — keep current online status intact.
            return
        }
        guard let cIdx = connections.firstIndex(where: { $0.id == connectionId }),
              connections[cIdx].revision == expectedRevision,
              connections[cIdx].host == expectedHost else {
            return
        }
        // Active generation keeps server busy — do NOT falsely flip to Offline on timeout while generating!
        let hasActiveGeneration = jobs.contains { $0.connectionId == connectionId && $0.phase.isOpen }
        if apiErr == .timedOut && hasActiveGeneration {
            if !connections[cIdx].online ||
                connections[cIdx].lastFailureReason != nil ||
                connections[cIdx].lastFailureMessage != nil {
                connections[cIdx].online = true
                connections[cIdx].lastFailureReason = nil
                connections[cIdx].lastFailureMessage = nil
            }
            return
        }
        if connections[cIdx].online ||
            connections[cIdx].lastFailureReason != apiErr.failureReason ||
            connections[cIdx].lastFailureMessage != apiErr.errorDescription {
            connections[cIdx].online = false
            connections[cIdx].lastFailureReason = apiErr.failureReason
            connections[cIdx].lastFailureMessage = apiErr.errorDescription
            saveToDisk()
        }
    }

    /// Executes `/system_stats` with slow-server backoff retries and Auto scheme fallback (never downgrading pinned HTTPS).
    func checkSystemStatsWithTolerance(
        connection initialConnection: ServerConnection,
        token: String?,
        schemeResolver: ServerSchemeResolver = .shared,
        retryBackoffNanoseconds: [UInt64] = [1_500_000_000, 3_000_000_000]
    ) async throws -> (ServerConnection, ComfyServerStats) {
        var conn = initialConnection
        if !conn.schemeExplicit {
            let resolved = await schemeResolver.resolveScheme(normalizedHost: conn.host, explicitScheme: nil)
            conn.useSSL = (resolved == .https)
        }

        var lastError: ComfyAPIError = .unreachable(ComfyConnectionFailureReason.unknown.userDetail)
        let totalAttempts = 1 + retryBackoffNanoseconds.count

        for attempt in 0..<totalAttempts {
            let timeout: TimeInterval = (attempt == 0) ? 12 : 15
            do {
                let stats = try await comfyClient.checkSystemStats(connection: conn, token: token, timeout: timeout)
                await schemeResolver.noteSuccess(normalizedHost: conn.host, scheme: conn.useSSL ? .https : .http)
                conn.online = true
                conn.gpuName = stats.gpuName
                conn.vramText = stats.vramText
                conn.comfyVersion = stats.comfyVersion
                conn.lastFailureReason = nil
                conn.lastFailureMessage = nil
                return (conn, stats)
            } catch {
                if ComfyAPIError.isCancellationError(error) || Task.isCancelled {
                    throw CancellationError()
                }
                let apiErr = ComfyAPIError.classifyNetworkError(error, host: conn.host)
                lastError = apiErr

                // Immediate non-retryable failures: auth rejected, local network denied, invalid address
                switch apiErr {
                case .unauthorized, .localNetworkDenied, .invalidAddress:
                    throw apiErr
                default:
                    break
                }

                // In Auto mode (not explicit scheme, and NOT pinned HTTPS), try probing alternate scheme once!
                if !conn.schemeExplicit && attempt == 0 {
                    let pinnedHTTPS = await schemeResolver.isPinnedHTTPS(for: conn.host)
                    // Both schemes were tried a moment ago. Trying them again only makes the wait longer.
                    let isSilent = await schemeResolver.wasSilent(normalizedHost: conn.host)
                    if !pinnedHTTPS, !isSilent {
                        await schemeResolver.schemeFailed(normalizedHost: conn.host)
                        if let alt = await schemeResolver.probeScheme(normalizedHost: conn.host, forceRefresh: true),
                           (alt == .https) != conn.useSSL {
                            conn.useSSL = (alt == .https)
                            do {
                                let stats = try await comfyClient.checkSystemStats(connection: conn, token: token, timeout: 12)
                                await schemeResolver.noteSuccess(normalizedHost: conn.host, scheme: alt)
                                conn.online = true
                                conn.gpuName = stats.gpuName
                                conn.vramText = stats.vramText
                                conn.comfyVersion = stats.comfyVersion
                                conn.lastFailureReason = nil
                                conn.lastFailureMessage = nil
                                return (conn, stats)
                            } catch {
                                if ComfyAPIError.isCancellationError(error) || Task.isCancelled {
                                    throw CancellationError()
                                }
                                lastError = ComfyAPIError.classifyNetworkError(error, host: conn.host)
                            }
                        }
                    }
                }

                // Only backoff-retry on timeout / transient server slowness
                if apiErr == .timedOut, attempt < retryBackoffNanoseconds.count {
                    try? await Task.sleep(nanoseconds: retryBackoffNanoseconds[attempt])
                    if Task.isCancelled { throw CancellationError() }
                    continue
                }
                throw apiErr
            }
        }
        throw lastError
    }

    func refreshConnectionWithDiagnostics(
        for workspaceId: String,
        triggerServerSync: Bool = true,
        schemeResolver: ServerSchemeResolver = .shared,
        retryBackoffNanoseconds: [UInt64] = [1_500_000_000, 3_000_000_000]
    ) async {
        guard let ws = workspaces.first(where: { $0.id == workspaceId }),
              let conn = connections.first(where: { $0.id == ws.connectionId }) else { return }

        if checkingConnections.contains(conn.id) { return }
        checkingConnections.insert(conn.id)
        checkingConnectionIDs.insert(conn.id)
        defer {
            checkingConnections.remove(conn.id)
            checkingConnectionIDs.remove(conn.id)
        }

        let expectedRevision = conn.revision
        let expectedHost = conn.host
        let tok = token(for: conn)

        do {
            let (updated, stats) = try await checkSystemStatsWithTolerance(
                connection: conn,
                token: tok,
                schemeResolver: schemeResolver,
                retryBackoffNanoseconds: retryBackoffNanoseconds
            )
            guard let cIdx = connections.firstIndex(where: { $0.id == conn.id }),
                  connections[cIdx].revision == expectedRevision,
                  connections[cIdx].host == expectedHost else {
                return
            }
            connectionLive.latencyMsByConnection[conn.id] = stats.latencyMs

            let structuralChanged =
                connections[cIdx].useSSL != updated.useSSL ||
                connections[cIdx].online != true ||
                connections[cIdx].gpuName != stats.gpuName ||
                connections[cIdx].vramText != stats.vramText ||
                connections[cIdx].comfyVersion != stats.comfyVersion ||
                connections[cIdx].lastFailureReason != nil ||
                connections[cIdx].lastFailureMessage != nil

            let wasOffline = !connections[cIdx].online
            if structuralChanged {
                connections[cIdx].useSSL = updated.useSSL
                connections[cIdx].online = true
                connections[cIdx].gpuName = stats.gpuName
                connections[cIdx].vramText = stats.vramText
                connections[cIdx].comfyVersion = stats.comfyVersion
                connections[cIdx].latencyMs = stats.latencyMs
                connections[cIdx].lastFailureReason = nil
                connections[cIdx].lastFailureMessage = nil
                saveToDisk()
            }

            let liveConn = connections[cIdx]
            async let schemaTask: Void = loadObjectInfo(for: liveConn, forceRefresh: false)
            if triggerServerSync {
                async let syncTask: Void = syncServerWorkflows(for: workspaceId)
                _ = await (schemaTask, syncTask)
            } else {
                await schemaTask
            }
            if wasOffline && autoRecoverJobs {
                await recoverRecoverableJobs(forConnectionId: liveConn.id)
            }
        } catch {
            // Cancelled probes (e.g. SwiftUI .refreshable / view task cancellation / NSURLErrorCancelled -999)
            // MUST NEVER flip online status or record an offline error.
            recordConnectionNetworkFailure(
                error,
                forConnectionId: conn.id,
                expectedRevision: expectedRevision,
                expectedHost: expectedHost
            )
        }
    }

    /// Tracks app lifecycle transitions so Control Center / Notification Center (`.inactive` → `.active`)
    /// never triggers redundant `/object_info` or server workflow refreshes.
    func handleScenePhaseChange(to phase: ScenePhase) {
        switch phase {
        case .background:
            didEnterBackgroundSinceLastActive = true
            // The system may end the app from here. Finish a deletion that waits for its notice.
            dismissToast()
            flushPersistence()
        case .inactive:
            flushPersistence()
        case .active:
            guard didEnterBackgroundSinceLastActive else { return }
            didEnterBackgroundSinceLastActive = false
            handleAppBecameActive()
        @unknown default:
            break
        }
    }

    /// Re-checks the active workspace connection health AND reconciles any open/recoverable jobs
    /// when returning from background (after switching apps, unlocking, or returning from iOS Settings).
    func handleAppBecameActive() {
        foregroundRefreshCount += 1
        Task { [weak self] in
            guard let self else { return }
            if let wsId = self.activeWorkspaceId {
                await self.refreshConnectionWithDiagnostics(for: wsId, triggerServerSync: true)
            }
            await self.recoverOpenJobs()
            await self.retryMissingOutputsOnForeground()
        }
    }

    /// Starts observing `NWPathMonitor` for network recovery or interface changes (e.g. cellular → Wi-Fi).
    func startNetworkPathMonitor() {
        guard networkPathMonitor == nil else { return }
        let monitor = NWPathMonitor()
        let queue = DispatchQueue(label: "com.comfyportal.network.path", qos: .utility)
        monitor.pathUpdateHandler = { [weak self] path in
            let satisfied = (path.status == .satisfied)
            var interfaces: Set<NWInterface.InterfaceType> = []
            for kind in [NWInterface.InterfaceType.wifi, .cellular, .wiredEthernet] where path.usesInterfaceType(kind) {
                interfaces.insert(kind)
            }
            Task { @MainActor [weak self] in
                guard let self else { return }
                let previous = self.lastNetworkPathSignature
                self.lastNetworkPathSignature = (satisfied: satisfied, interfaces: interfaces)
                guard let previous else { return }
                if satisfied && (!previous.satisfied || previous.interfaces != interfaces) {
                    self.handleNetworkPathRestored()
                }
            }
        }
        networkPathMonitor = monitor
        monitor.start(queue: queue)
    }

    func handleNetworkPathRestored() {
        Task { [weak self] in
            guard let self else { return }
            if let wsId = self.activeWorkspaceId {
                await self.refreshConnectionWithDiagnostics(for: wsId, triggerServerSync: false)
            }
            await self.recoverOpenJobs()
            await self.retryMissingOutputsOnForeground()
        }
    }

    /// Lightweight periodic health observer for visible Home / Workspaces screens.
    /// Cancels observers for any other workspace and probes immediately when already offline (no 25s blind wait).
    func startVisibleConnectionObserver(for workspaceId: String) {
        cancelHealthObservers(except: workspaceId)
        activeHealthObservers[workspaceId]?.cancel()
        activeHealthObservers[workspaceId] = Task { [weak self] in
            if !Task.isCancelled, let strongSelf = self,
               let ws = strongSelf.workspaces.first(where: { $0.id == workspaceId }),
               let conn = strongSelf.connections.first(where: { $0.id == ws.connectionId }),
               !conn.online {
                await strongSelf.refreshConnectionWithDiagnostics(for: workspaceId, triggerServerSync: true)
            }
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 25_000_000_000)
                guard !Task.isCancelled, let strongSelf = self else { break }
                guard strongSelf.activeWorkspaceId == workspaceId,
                      strongSelf.activeRoute == .home else {
                    continue
                }
                if let ws = strongSelf.workspaces.first(where: { $0.id == workspaceId }),
                   let conn = strongSelf.connections.first(where: { $0.id == ws.connectionId }) {
                    if !conn.online {
                        await strongSelf.refreshConnectionWithDiagnostics(for: workspaceId, triggerServerSync: true)
                    } else if await strongSelf.comfyClient.probeSystemStats(connection: conn, token: strongSelf.token(for: conn)) == nil,
                              !Task.isCancelled {
                        // A server that went away while nobody asked it for anything.
                        await strongSelf.checkReachability(of: conn.id)
                    }
                }
            }
        }
    }

    func stopVisibleConnectionObserver(for workspaceId: String) {
        activeHealthObservers[workspaceId]?.cancel()
        activeHealthObservers[workspaceId] = nil
    }

    func cancelHealthObservers(except keptWorkspaceId: String? = nil) {
        for (wsId, task) in activeHealthObservers where wsId != keptWorkspaceId {
            task.cancel()
            activeHealthObservers[wsId] = nil
        }
    }

    func hasActiveHealthObserver(for workspaceId: String) -> Bool {
        activeHealthObservers[workspaceId] != nil
    }

    func openSystemAppSettings() {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        UIApplication.shared.open(url)
    }
}
