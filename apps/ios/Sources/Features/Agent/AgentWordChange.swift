import Foundation

// MARK: - What changed in a text
// A prompt is long and a change in it is small. The card shows the new words, the ones that went, and a few
// around them, so nobody has to compare two paragraphs.

struct AgentWordChange: Equatable {
    enum Kind { case same, added, removed }

    struct Piece: Equatable {
        let kind: Kind
        var text: String
    }

    let pieces: [Piece]

    /// Words kept on either side of a change.
    static let around = 7
    /// Beyond this a comparison tells nothing any more, and takes long.
    private static let most = 900

    init(from old: String, to new: String) {
        let a = Self.words(old), b = Self.words(new)
        var head = 0
        while head < min(a.count, b.count), a[head] == b[head] { head += 1 }
        var tail = 0
        while tail < min(a.count, b.count) - head, a[a.count - 1 - tail] == b[b.count - 1 - tail] { tail += 1 }
        let old = Array(a[head..<(a.count - tail)]), new = Array(b[head..<(b.count - tail)])

        var runs: [(kind: Kind, words: [String])] = []
        func add(_ kind: Kind, _ words: [String]) {
            guard !words.isEmpty else { return }
            if runs.last?.kind == kind { runs[runs.count - 1].words += words } else { runs.append((kind, words)) }
        }
        add(.same, Array(a[..<head]))
        Self.compare(old, new).forEach { add($0.kind, $0.words) }
        add(.same, Array(a[(a.count - tail)...]))
        pieces = runs.map { Piece(kind: $0.kind, text: $0.words.joined()) }
    }

    /// The changes with some words around them. What lies further away becomes "…".
    var excerpt: [Piece] {
        let last = pieces.count - 1
        return pieces.enumerated().map { index, piece in
            guard piece.kind == .same else { return piece }
            let words = Self.words(piece.text), keep = Self.around
            let before = index > 0 ? keep : 0, after = index < last ? keep : 0
            guard words.count > before + after + 3 else { return piece }
            let start = words.prefix(before).joined().trimmingCharacters(in: .newlines)
            let end = words.suffix(after).joined().trimmingCharacters(in: .newlines)
            return Piece(kind: .same, text: start + (before > 0 ? "… " : "…") + end)
        }
    }

    // MARK: Words

    /// A word keeps the space after it. Marks and characters written without spaces stand alone.
    static func words(_ text: String) -> [String] {
        var words: [String] = [], word = "", wasPlain = true
        func close() {
            if !word.isEmpty { words.append(word) }
            word = ""
        }
        for character in text {
            if !character.isWhitespace {
                let isPlain = character.isASCII && (character.isLetter || character.isNumber) || "_-.'’".contains(character)
                if word.last?.isWhitespace == true || !isPlain || !wasPlain { close() }
                wasPlain = isPlain
            }
            word.append(character)
        }
        close()
        return words
    }

    /// Two or fewer unchanged words between changes are chance. They join the change.
    private static func compare(_ old: [String], _ new: [String]) -> [(kind: Kind, words: [String])] {
        guard !old.isEmpty, !new.isEmpty, old.count + new.count < most else {
            return [(.removed, old), (.added, new)]
        }
        let change = new.difference(from: old)
        var gone = Set<Int>(), fresh = Set<Int>()
        for step in change {
            switch step {
            case .remove(let offset, _, _): gone.insert(offset)
            case .insert(let offset, _, _): fresh.insert(offset)
            }
        }
        var result: [(kind: Kind, words: [String])] = [], dropped: [String] = [], brought: [String] = [], same: [String] = []
        func flush() {
            if !dropped.isEmpty { result.append((.removed, dropped)) }
            if !brought.isEmpty { result.append((.added, brought)) }
            (dropped, brought) = ([], [])
        }
        /// Unchanged words so far: a real stretch, or part of the change around them.
        func settle(_ isLast: Bool) {
            guard !same.isEmpty else { return }
            if same.count > 2 || isLast || (dropped.isEmpty && brought.isEmpty) {
                flush()
                result.append((.same, same))
            } else {
                dropped += same
                brought += same
            }
            same = []
        }
        var i = 0, j = 0
        while i < old.count || j < new.count {
            if i < old.count, gone.contains(i) {
                settle(false)
                dropped.append(old[i])
                i += 1
            } else if j < new.count, fresh.contains(j) {
                settle(false)
                brought.append(new[j])
                j += 1
            } else {
                same.append(old[i])
                i += 1
                j += 1
            }
        }
        settle(true)
        flush()
        return result
    }
}
