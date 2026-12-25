import CoreGraphics

// MARK: - Where results stand
// Everything on the stage follows from one number: the position between two results. A finger, a spring and a
// tap on the strip all move that number, so the pictures, the strip and the light can never disagree.

struct RunStageLayout: Equatable {
    /// Width of the column the stage lies in.
    let width: CGFloat
    /// Width over height of each result, newest first.
    let aspects: [CGFloat]
    /// Every result gets this frame. It has the edges and corners of the node plates below it.
    private(set) var frame: CGSize
    /// The height it has, or is on its way to. How a picture hangs in it is settled for this one.
    private let goal: CGFloat

    /// Between two frames.
    static let gap: CGFloat = 14
    /// A result with other proportions than the frame hangs in it whole, this far from its edges.
    static let mat: CGFloat = 10
    static let lowest: CGFloat = 196
    /// How far a finger moves the strip for one thumbnail.
    static let stripStep: CGFloat = 30
    static let stripHeight: CGFloat = 36
    /// Half the width in which the strip is readable. It fades out over the last 46 points.
    static let stripReach: CGFloat = 143

    /// `room` is the height the page can spare. A series of landscape pictures gets a lower frame, so its
    /// parameters move up.
    init(width: CGFloat, margin: CGFloat = PortalChrome.margin, room: CGFloat, aspects: [CGFloat]) {
        self.width = width
        self.aspects = aspects.map { $0.isFinite && $0 > 0 ? min(4, max(0.25, $0)) : 0.8 }
        let wide = max(120, width - 2 * margin), limit = max(120, room)
        let wanted = self.aspects.map { wide / $0 }.max() ?? limit
        goal = min(limit, max(min(Self.lowest, limit), wanted))
        frame = CGSize(width: wide, height: goal)
    }

    /// From one frame to the next. A finger moves them one to one.
    var step: CGFloat { frame.width + Self.gap }

    /// The same stage while its frame opens or closes to its new height.
    func opened(to height: CGFloat) -> RunStageLayout {
        var opened = self
        opened.frame.height = max(2 * Self.mat, height)
        return opened
    }

    // MARK: A picture in its frame

    struct Print: Equatable {
        /// Inside the frame.
        let rect: CGRect
        let radius: CGFloat
        /// The frame shows around the picture.
        let isMounted: Bool
    }

    /// A result is never cut. Only a cover, which stands for something else, always fills the frame.
    func print(of index: Int, fills: Bool = false) -> Print {
        let aspect = aspects.indices.contains(index) ? aspects[index] : 1
        let ratio = aspect * goal / frame.width
        // Encoders round to multiples of 8 or 16, so near enough is the same shape.
        guard !fills, min(ratio, 1 / ratio) < 0.97 else {
            return Print(rect: CGRect(origin: .zero, size: frame), radius: PortalRadius.large, isMounted: false)
        }
        let room = CGSize(width: frame.width - 2 * Self.mat, height: frame.height - 2 * Self.mat)
        let size = CGSize(width: min(room.width, room.height * aspect), height: min(room.height, room.width / aspect))
        return Print(
            rect: CGRect(
                x: (frame.width - size.width) / 2, y: (frame.height - size.height) / 2, width: size.width, height: size.height
            ),
            radius: PortalRadius.large - Self.mat, isMounted: true
        )
    }

    // MARK: Pictures

    struct Slot: Equatable, Identifiable {
        let id: Int
        /// Centre of the frame, from the leading edge of the stage.
        let x: CGFloat
        /// 0 in the middle, 1 for a neighbour.
        let near: CGFloat

        var scale: CGFloat { 1 - near * 0.05 }
        var opacity: CGFloat { 1 - near * 0.42 }
    }

    /// The two results the position lies between, and how far along it is.
    func between(_ position: CGFloat) -> (from: Int, to: Int, part: CGFloat) {
        guard !aspects.isEmpty else { return (0, 0, 0) }
        let from = min(aspects.count - 1, max(0, Int(position.rounded(.down))))
        return (from, min(from + 1, aspects.count - 1), position - CGFloat(from))
    }

    /// Only the frames near the position. A long history costs no more than a short one.
    func slots(at position: CGFloat) -> [Slot] {
        guard !aspects.isEmpty else { return [] }
        let from = between(position).from
        return (max(0, from - 1)...min(aspects.count - 1, from + 2)).compactMap { index in
            let away = CGFloat(index) - position
            let slot = Slot(id: index, x: width / 2 + away * step, near: min(1, abs(away)))
            // A neighbour waits just outside the column, so it is ready when the finger moves.
            return abs(away) * step - frame.width * slot.scale / 2 < width / 2 + 24 ? slot : nil
        }
    }

    // MARK: Strip

    struct Thumb: Equatable, Identifiable {
        let id: Int
        let width: CGFloat
        /// Centre, from the middle of the strip.
        let x: CGFloat
    }

    /// The strip opens up around the result in view.
    func thumbs(at position: CGFloat) -> [Thumb] {
        guard !aspects.isEmpty else { return [] }
        let (from, to, part) = between(position)
        let range = max(0, from - 8)...min(aspects.count - 1, from + 9)
        var edge: CGFloat = 0
        var thumbs = range.map { index in
            let open = PortalCurve.ease(1 - min(1, abs(CGFloat(index) - position)))
            let width = PortalCurve.lerp(20, Self.stripHeight * min(1.5, max(0.6, aspects[index])), open)
            let margin = 2.5 + open * 6
            defer { edge += width + 2 * margin }
            return Thumb(id: index, width: width, x: edge + margin + width / 2)
        }
        let first = range.lowerBound
        let past = part < 0 ? part : max(0, position - CGFloat(aspects.count - 1))
        let middle = PortalCurve.lerp(thumbs[from - first].x, thumbs[to - first].x, PortalCurve.clamp(part)) + past * 25
        thumbs = thumbs.map { Thumb(id: $0.id, width: $0.width, x: $0.x - middle) }
        return thumbs.filter { abs($0.x) < Self.stripReach + 30 }
    }

    /// The result whose thumbnail lies at `x`, counted from the middle of the strip.
    func thumb(at x: CGFloat, position: CGFloat) -> Int? {
        thumbs(at: position).first { abs($0.x - x) <= $0.width / 2 + 3 }?.id
    }

    // MARK: Finger

    /// Past either end the pictures follow with resistance.
    func dragged(from start: CGFloat, by translation: CGFloat) -> CGFloat {
        let next = start - translation / step, last = CGFloat(aspects.count - 1)
        if next < 0 { return next * 0.3 }
        return next > last ? last + (next - last) * 0.3 : next
    }

    /// One swipe, one result.
    func settled(from start: CGFloat, at position: CGFloat, velocity: CGFloat) -> Int {
        let origin = Int(start.rounded()), aim = Int((position - velocity * 0.0012).rounded())
        return min(aspects.count - 1, max(0, min(origin + 1, max(origin - 1, aim))))
    }

    /// A flick on the strip runs through several results.
    func stripSettled(at position: CGFloat, velocity: CGFloat) -> Int {
        min(aspects.count - 1, max(0, Int((position - velocity * 0.006).rounded())))
    }
}
