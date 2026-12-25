import CoreGraphics

/// What a run says about itself: on Generate, in the queue, in a conversation.
struct RunProgress: Equatable {
    /// The node at work, or what happens before and after the nodes.
    let title: String
    /// Steps of that node, files saved, or the place in the queue.
    let detail: String?
    /// How much of the whole run is done. Nil while the server gives no measure.
    let total: CGFloat?
    /// The same for the node at work.
    let part: CGFloat?
    let canStop: Bool

    init(_ job: GenerationJob, position: Int? = nil) {
        let readout = PortalJobReadout(job: job, queuePositionOverride: position)
        func share(_ value: Double?) -> CGFloat? {
            value.flatMap { $0.isFinite ? CGFloat(min(1, max(0, $0))) : nil }
        }
        switch job.phase {
        case .waiting:
            title = "Queued"
            detail = (position ?? job.queuePosition).flatMap { $0 > 0 ? "Position \($0)" : nil }
            (total, part, canStop) = (0, nil, true)
        case .generating:
            title = readout.nodeName ?? "Generating"
            part = share(readout.determinateFraction)
            detail = part == nil ? nil : job.stepValue.flatMap { value in job.stepMax.map { "\(value) / \($0)" } }
            (total, canStop) = (share(readout.workflowFraction), true)
        case .saving:
            (title, detail) = ("Saving", readout.metric)
            (total, part, canStop) = (1, share(readout.determinateFraction), true)
        case .unknown:
            (title, detail) = ("Checking", nil)
            (total, part, canStop) = (0, nil, false)
        default:
            (title, detail) = ("Submitting", nil)
            (total, part, canStop) = (0, nil, false)
        }
    }
}
