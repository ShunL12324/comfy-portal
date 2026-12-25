import Foundation

/// One row per local run, with only its own outputs. A server can return the same
/// prompt identifiers after it is replaced, and Gallery items can be deleted.
struct QueueRunHistory {
    struct Day: Identifiable {
        let id: Date
        var rows: [Row]
    }

    struct Row: Identifiable {
        let job: GenerationJob
        let result: GalleryWork?
        let resultCount: Int

        var id: String { job.id }
        var timestamp: Date { job.completedAt ?? job.createdAt }

        var status: String {
            if job.isServerUnreachable { return "Not confirmed" }
            if job.recovery == .download || job.phase == .partial {
                let saved = job.savedWorkIds.count
                let total = max(job.expectedCount, saved + (job.missingOutputs?.count ?? 0))
                return saved > 0 && total > saved ? "\(saved) of \(total) saved" : "Download incomplete"
            }
            if job.phase == .failed {
                switch job.failureDiagnostic?.kind {
                case .outOfMemory: return "Not enough memory"
                case .missingModel: return "Model unavailable"
                default: return "Failed"
                }
            }
            guard job.phase == .done else { return job.phase.displayLabel }
            return resultCount > 1 ? "\(resultCount) results" : "Completed"
        }

        /// What came of it, when, and how long it took.
        var line: String {
            let time = timestamp.formatted(date: .omitted, time: .shortened)
            guard job.phase == .done, job.recovery == nil else { return "\(status) · \(time)" }
            guard let seconds = job.durationSeconds, seconds.isFinite, seconds >= 1 else { return "\(status) at \(time)" }
            let elapsed = Duration.seconds(seconds).formatted(.units(allowed: [.hours, .minutes, .seconds], width: .narrow))
            return "\(status) at \(time) · \(elapsed)"
        }
    }

    let days: [Day]
    init(workspaceID: String, jobs: [GenerationJob], works: [GalleryWork], calendar: Calendar = .current) {
        let completed = jobs.filter { $0.workspaceId == workspaceID && !$0.phase.isOpen }
        let workByID = Dictionary(grouping: works.lazy.filter { $0.provenance.workspaceId == workspaceID }, by: \.id)
        let rows = completed.map { job in
            let results = job.savedWorkIds.compactMap { id in
                workByID[id]?.first { $0.runGroupID.matches(job) }
            }
            return Row(job: job, result: results.max { $0.createdAt < $1.createdAt }, resultCount: results.count)
        }.sorted { $0.timestamp > $1.timestamp }
        var sections: [Day] = []
        for row in rows {
            let day = calendar.startOfDay(for: row.timestamp)
            if sections.last?.id == day {
                sections[sections.count - 1].rows.append(row)
            } else {
                sections.append(Day(id: day, rows: [row]))
            }
        }
        days = sections
    }
}
