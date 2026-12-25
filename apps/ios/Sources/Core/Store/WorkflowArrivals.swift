import Foundation

/// When each workflow that a sync brought may show itself. Those that come together follow each other closely,
/// and however many there are, none waits longer than `longestWait`.
struct WorkflowArrivals {
    static let step: TimeInterval = 0.04
    static let longestWait: TimeInterval = 0.24

    /// Grows with every arrival, so a page can tell one from any other change of its list.
    private(set) var count = 0
    private var moments: [String: Date] = [:]
    private var last = Date.distantPast

    func moment(of id: String) -> Date? { moments[id] }

    mutating func add(_ id: String, at now: Date) {
        // What came in long ago has been seen.
        moments = moments.filter { now.timeIntervalSince($0.value) < 2 }
        last = min(max(now, last.addingTimeInterval(Self.step)), now.addingTimeInterval(Self.longestWait))
        moments[id] = last
        count += 1
    }
}
