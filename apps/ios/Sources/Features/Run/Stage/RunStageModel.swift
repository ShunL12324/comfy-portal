import SwiftUI

// MARK: - What stands on the stage

/// One place on the stage. A run keeps its place when its first result arrives, so the picture resolves where
/// it was being made.
struct RunStageItem: Identifiable, Equatable {
    enum Content: Equatable {
        /// Before the first result: the cover of the workflow.
        case cover
        case running(String)
        case result(GalleryWork)
    }

    let id: String
    let content: Content
    let aspect: CGFloat

    var work: GalleryWork? {
        if case .result(let work) = content { work } else { nil }
    }

    var job: String? {
        if case .running(let id) = content { id } else { nil }
    }

    /// A cover stands for something else, also for a sound, and may be cut. A result is shown whole.
    var isCover: Bool { content == .cover || work?.kind == .audio }

    /// Whose colours it has. A run keeps its place when its result arrives, the colours are new.
    var light: String { work?.id ?? id }

    /// A run gets its place when the server starts on it. One that waits has nothing to show yet.
    static func shows(_ job: GenerationJob) -> Bool {
        job.phase == .generating || job.phase == .saving
    }

    /// `measure` reads a file whose proportions were not recorded, `planned` is what the workflow asks for.
    /// Only the front of a long history is measured.
    static func list(
        works: [GalleryWork], jobs: [GenerationJob], running: GenerationJob?, planned: CGFloat?, cover: CGFloat,
        measure: (GalleryWork) -> CGFloat?
    ) -> [RunStageItem] {
        var places: [String: String] = [:]
        for job in jobs { if let first = job.savedWorkIds.first { places[first] = "run-\(job.id)" } }
        var items = works.enumerated().map { index, work in
            let known = work.kind == .audio ? 1
                : PortalMediaAspect.of(width: work.width, height: work.height) ?? (index < 60 ? measure(work) : nil)
            return RunStageItem(id: places[work.id] ?? work.id, content: .result(work), aspect: known ?? cover)
        }
        if let running, running.savedWorkIds.isEmpty {
            let aspect = planned ?? items.first?.aspect ?? cover
            items.insert(.init(id: "run-\(running.id)", content: .running(running.id), aspect: aspect), at: 0)
        }
        return items.isEmpty ? [.init(id: "cover", content: .cover, aspect: cover)] : items
    }
}

/// The position on the stage and what moves it.
@MainActor
@Observable
final class RunStageModel {
    private(set) var items: [RunStageItem] = []
    let position = PortalSpringValue(0, PortalMotion.paging, tolerance: 0.0004)
    /// The strip is there once there is more than one result to choose from.
    let strip = PortalSpringValue(0, PortalMotion.unfold)
    @ObservationIgnored private var start: CGFloat = 0
    /// Set when a run was asked for here: its picture comes into view wherever you had swiped to.
    @ObservationIgnored var expectsRun = false

    var index: Int { items.isEmpty ? 0 : min(items.count - 1, max(0, Int(position.target.rounded()))) }
    var current: RunStageItem? { items.isEmpty ? nil : items[index] }

    /// `first` is in view when the page opens: the result whose settings were taken up again.
    func show(_ next: [RunStageItem], first: String? = nil) {
        guard next != items else { return }
        let here = index, held = items.isEmpty ? nil : items[here].id
        let isNewRun = !items.contains { $0.id == next[0].id }
        items = next
        let many: CGFloat = next.count > 1 ? 1 : 0
        guard let held else {
            strip.set(many)
            position.set(CGFloat(next.firstIndex { $0.work != nil && $0.work?.id == first } ?? 0))
            return
        }
        if strip.target != many { strip.to(many, PortalMotion.paging) }
        if let found = next.firstIndex(where: { $0.id == held }) {
            shift(by: found - here)
        } else {
            // The result in view is gone. The one that took its place moves in.
            position.to(CGFloat(min(here, next.count - 1)), PortalMotion.paging)
        }
        if isNewRun, here == 0 || expectsRun {
            expectsRun = false
            position.to(0, PortalMotion.arrival)
        }
    }

    /// Results that come in ahead move the count along with them, not the pictures.
    private func shift(by places: Int) {
        guard places != 0 else { return }
        let target = position.target, moves = position.isMoving, speed = position.velocity
        position.set(position.value + CGFloat(places))
        start += CGFloat(places)
        if moves { position.to(target + CGFloat(places), nil, velocity: speed) }
    }

    func go(to index: Int) {
        guard items.indices.contains(index) else { return }
        position.to(CGFloat(index), PortalMotion.paging)
    }

    func go(to work: String) {
        guard let index = items.firstIndex(where: { $0.work?.id == work }) else { return }
        go(to: index)
    }

    // MARK: Finger

    func grab() {
        position.isHeld = true
        start = position.value
        position.set(start)
    }

    func drag(_ translation: CGFloat, in layout: RunStageLayout) {
        position.set(layout.dragged(from: start, by: translation))
    }

    func release(velocity: CGFloat, in layout: RunStageLayout) {
        let aim = layout.settled(from: start, at: position.value, velocity: velocity)
        position.to(CGFloat(aim), PortalMotion.paging, velocity: -velocity / layout.step)
        position.isHeld = false
    }

    func dragStrip(_ translation: CGFloat) {
        let last = CGFloat(items.count - 1)
        position.set(min(last + 0.3, max(-0.3, start - translation / RunStageLayout.stripStep)))
    }

    func releaseStrip(velocity: CGFloat, in layout: RunStageLayout) {
        position.to(CGFloat(layout.stripSettled(at: position.value, velocity: velocity)), PortalMotion.paging)
        position.isHeld = false
    }

    /// The system took the touch.
    func letGo() {
        position.to(position.value.rounded(), PortalMotion.paging)
        position.isHeld = false
    }
}
