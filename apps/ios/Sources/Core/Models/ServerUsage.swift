import Foundation

/// How much of its memory a server uses. Read while somebody looks at it and never saved.
struct ServerUsage: Equatable {
    struct Reading: Equatable {
        /// In GB.
        let used: Double
        let total: Double

        var share: Double { total > 0 ? min(1, max(0, used / total)) : 0 }

        /// One decimal matters below a hundred, above it only takes room.
        var usedText: String { used.formatted(.number.precision(.fractionLength(used < 100 ? 1 : 0))) }
        var totalText: String { "of \(total.rounded().formatted(.number.precision(.fractionLength(0)))) GB" }

        init?(used: Double?, total: Double?) {
            guard let used, let total, used.isFinite, total.isFinite, total > 0 else { return nil }
            self.used = min(max(0, used), total)
            self.total = total
        }
    }

    var video: Reading?
    var system: Reading?

    /// A machine whose graphics share the memory of the system has only one of them.
    init(video: Reading?, system: Reading?, isShared: Bool = false) {
        self.video = isShared && system != nil ? nil : video
        self.system = system
    }

    init(_ stats: ComfyServerStats) {
        self.init(
            video: Reading(used: stats.vramUsedGB, total: stats.vramTotalGB),
            system: Reading(used: stats.ramUsedGB, total: stats.ramTotalGB), isShared: stats.sharesMemory
        )
    }

    var isEmpty: Bool { video == nil && system == nil }
}
