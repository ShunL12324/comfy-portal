import SwiftUI

/// Results by day. Every work keeps its own proportions: a row is filled from edge to edge, and the works in
/// it share one height.
struct GalleryWall: Equatable {
    struct Row: Identifiable, Equatable {
        let works: [GalleryWork]
        let widths: [CGFloat]
        let height: CGFloat
        var id: String { works.first?.id ?? "" }
    }

    struct Day: Identifiable, Equatable {
        let id: String
        let title: String
        let count: Int
        let rows: [Row]
    }

    static let gap: CGFloat = 6
    let days: [Day]

    init(groups: [GalleryDateGroup], width: CGFloat, target: CGFloat) {
        days = groups.map { group in
            let ratios = group.works.map(Self.aspectRatio)
            return Day(id: group.id, title: group.title, count: group.works.count, rows: Self.rows(
                ratios: ratios, width: width, target: target
            ).map { range, height in
                Row(works: Array(group.works[range]), widths: ratios[range].map { $0 * height }, height: height)
            })
        }
    }

    /// The row that shows a work. Only rows are known to the scroll view before they appear.
    func rowID(for workID: String) -> String? {
        days.lazy.flatMap(\.rows).first { $0.works.contains { $0.id == workID } }?.id
    }

    /// Breaks a day into rows close to `target` high.
    static func rows(ratios: [CGFloat], width: CGFloat, target: CGFloat) -> [(Range<Int>, CGFloat)] {
        var rows: [(Range<Int>, CGFloat)] = []
        var start = 0, sum: CGFloat = 0
        func height(_ count: Int, _ sum: CGFloat) -> CGFloat { (width - gap * CGFloat(count - 1)) / sum }
        for (index, ratio) in ratios.enumerated() {
            if index > start, height(index - start + 1, sum + ratio) < target * 0.78 {
                rows.append((start..<index, height(index - start, sum)))
                start = index
                sum = 0
            }
            sum += ratio
            if height(index - start + 1, sum) <= target * 1.12 {
                rows.append((start..<(index + 1), height(index - start + 1, sum)))
                start = index + 1
                sum = 0
            }
        }
        if start < ratios.count {
            // A short last row keeps the size of the row above it.
            let natural = height(ratios.count - start, sum)
            rows.append((start..<ratios.count, natural > target * 1.25 ? min(natural, rows.last?.1 ?? target) : natural))
        }
        return rows
    }

    private static let fallbackRatios: [CGFloat] = [0.74, 0.94, 0.80, 1.06, 0.72, 0.86]

    static func aspectRatio(for work: GalleryWork) -> CGFloat {
        if work.kind == .audio { return 1.32 }
        // Use measured media proportions, including 9:16 and 16:9. The workflow summary is only a prediction.
        if let w = work.width, let h = work.height, w > 0, h > 0 {
            return min(3, max(0.4, CGFloat(w) / CGFloat(h)))
        }
        let summary = work.resolvedSummary
        if let w = work.width ?? summary.width, let h = work.height ?? summary.height, w > 0, h > 0 {
            return min(2.1, max(0.5, CGFloat(w) / CGFloat(h)))
        }
        let hash = work.id.utf16.reduce(UInt32(2166136261)) { ($0 ^ UInt32($1)) &* 16777619 }
        return fallbackRatios[Int(hash % UInt32(fallbackRatios.count))]
    }
}
