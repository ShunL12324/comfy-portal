import SwiftUI

// MARK: - Markdown
// The documents that come with the app and the agent's answers are read by the same rules.

enum PortalMarkdown {
    enum Block: Identifiable, Equatable {
        case h1(Int, String)
        case h2(Int, String)
        case h3(Int, String)
        case h4(Int, String)
        case code(Int, String)
        case callout(Int, String, String)
        case quote(Int, String)
        /// Depth in its list, text.
        case bullet(Int, Int, String)
        /// Depth in its list, number, text.
        case numbered(Int, Int, String, String)
        /// Headers, rows, and how each column is set.
        case table(Int, [String], [[String]], [HorizontalAlignment])
        case divider(Int)
        case paragraph(Int, String)

        var anchor: String { "article.\(id)" }

        var id: Int {
            switch self {
            case .h1(let i, _), .h2(let i, _), .h3(let i, _), .h4(let i, _),
                 .code(let i, _), .callout(let i, _, _), .quote(let i, _),
                 .bullet(let i, _, _), .numbered(let i, _, _, _), .table(let i, _, _, _),
                 .divider(let i), .paragraph(let i, _):
                return i
            }
        }
    }

    private static func splitTableRow(_ line: String) -> [String] {
        var s = line.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("|") { s.removeFirst() }
        if s.hasSuffix("|") { s.removeLast() }
        var cells: [String] = []
        var current = ""
        var escaped = false
        for ch in s {
            if escaped {
                // `\|` belongs to the table. Every other escape is left for the text inside.
                if ch != "|" { current.append("\\") }
                current.append(ch)
                escaped = false
            } else if ch == "\\" {
                escaped = true
            } else if ch == "|" {
                cells.append(current.trimmingCharacters(in: .whitespaces))
                current = ""
            } else {
                current.append(ch)
            }
        }
        if escaped { current.append("\\") }
        cells.append(current.trimmingCharacters(in: .whitespaces))
        return cells
    }

    /// The line of dashes under the headers, one entry for each column.
    private static func tableColumns(_ line: String) -> [HorizontalAlignment]? {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard trimmed.contains("|"), trimmed.contains("-") else { return nil }
        var columns: [HorizontalAlignment] = []
        for cell in splitTableRow(trimmed) {
            guard cell.range(of: #"^:?-+:?$"#, options: .regularExpression) != nil else { return nil }
            columns.append(!cell.hasSuffix(":") ? .leading : cell.hasPrefix(":") ? .center : .trailing)
        }
        return columns
    }

    /// The mark that opens or closes a block of code, and what follows it.
    private static func fence(_ line: String) -> (mark: Character, count: Int, info: String)? {
        guard let mark = line.first, mark == "`" || mark == "~" else { return nil }
        let count = line.prefix { $0 == mark }.count
        let info = line.dropFirst(count).trimmingCharacters(in: .whitespaces)
        guard count >= 3, mark == "~" || !info.contains("`") else { return nil }
        return (mark, count, info)
    }

    /// `keepsLines` leaves a line break where the writer made one, as people do in a chat. A document is
    /// wrapped in its source, so its lines run on.
    static func parseBlocks(markdown: String, skipLeadingH1: Bool = false, keepsLines: Bool = false) -> [Block] {
        let joint = keepsLines ? "\n" : " "
        var out: [Block] = []
        let lines = markdown.components(separatedBy: .newlines)
        var i = 0
        var idx = 0
        var openFence: (mark: Character, count: Int, info: String)?
        var fenceIndent = 0
        /// Indents of the lists that are open, outermost first.
        var lists: [Int] = []
        var afterBlank = false
        var codeLines: [String] = []
        var paraLines: [String] = []
        var calloutTitle: String? = nil
        var calloutLines: [String] = []
        var quoteLines: [String] = []

        func flushPara() {
            let joined = paraLines.joined(separator: joint).trimmingCharacters(in: .whitespacesAndNewlines)
            if !joined.isEmpty {
                out.append(.paragraph(idx, joined))
                idx += 1
            }
            paraLines.removeAll()
        }

        func flushQuote() {
            let joined = quoteLines.joined(separator: joint).trimmingCharacters(in: .whitespacesAndNewlines)
            if !joined.isEmpty {
                out.append(.quote(idx, joined))
                idx += 1
            }
            quoteLines.removeAll()
        }

        func depth(at indent: Int) -> Int {
            while let last = lists.last, indent < last { lists.removeLast() }
            if lists.last.map({ indent >= $0 + 2 }) ?? true { lists.append(indent) }
            return min(3, lists.count - 1)
        }

        /// A line that goes on under a list item belongs to it.
        func extendItem(with text: String, separator: String) -> Bool {
            switch out.last {
            case .bullet(let id, let depth, let body): out[out.count - 1] = .bullet(id, depth, body + separator + text)
            case .numbered(let id, let depth, let number, let body): out[out.count - 1] = .numbered(id, depth, number, body + separator + text)
            default: return false
            }
            return true
        }

        while i < lines.count {
            let line = lines[i]
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            let leadingSpaces = line.prefix(while: { $0 == " " || $0 == "\t" })
                .reduce(0) { $0 + ($1 == "\t" ? 2 : 1) }

            if let open = openFence {
                if let close = fence(trimmed), close.mark == open.mark, close.count >= open.count, close.info.isEmpty {
                    out.append(.code(idx, codeLines.joined(separator: "\n")))
                    idx += 1
                    codeLines.removeAll()
                    openFence = nil
                } else {
                    let own = line.prefix(fenceIndent).prefix { $0 == " " || $0 == "\t" }.count
                    codeLines.append(String(line.dropFirst(own)))
                }
            } else if calloutTitle == nil, let open = fence(trimmed) {
                flushPara()
                flushQuote()
                openFence = open
                fenceIndent = leadingSpaces
            } else if let activeCallout = calloutTitle {
                if trimmed == ":::" {
                    let body = calloutLines.joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines)
                    if !body.isEmpty {
                        out.append(.callout(idx, activeCallout, body))
                        idx += 1
                    }
                    calloutTitle = nil
                    calloutLines.removeAll()
                } else if !trimmed.isEmpty {
                    calloutLines.append(trimmed)
                }
            } else if trimmed.hasPrefix(":::") {
                flushPara()
                flushQuote()
                let rest = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                if !rest.isEmpty {
                    let parts = rest.split(separator: " ", maxSplits: 1)
                    let label = parts.count > 1 ? String(parts[1]) : String(parts[0]).capitalized
                    calloutTitle = label
                    calloutLines.removeAll()
                }
            } else if trimmed.contains("|"), i + 1 < lines.count, let columns = tableColumns(lines[i + 1]),
                      columns.count == splitTableRow(trimmed).count {
                flushPara()
                flushQuote()
                lists.removeAll()
                let headers = splitTableRow(trimmed)
                i += 2 // skip header + separator
                var rows: [[String]] = []
                while i < lines.count, lines[i].contains("|") {
                    var cells = splitTableRow(lines[i])
                    if cells.count < headers.count {
                        cells.append(contentsOf: Array(repeating: "", count: headers.count - cells.count))
                    } else if cells.count > headers.count {
                        cells = Array(cells.prefix(headers.count))
                    }
                    rows.append(cells)
                    i += 1
                }
                out.append(.table(idx, headers, rows, columns))
                idx += 1
                continue
            } else if trimmed.range(of: #"^([-*_])(\s*\1){2,}$"#, options: .regularExpression) != nil {
                flushPara()
                flushQuote()
                out.append(.divider(idx))
                idx += 1
            } else if trimmed.hasPrefix(">") {
                flushPara()
                let q = String(trimmed.drop { $0 == ">" || $0 == " " })
                if !q.isEmpty {
                    let isItem = q.hasPrefix("- ") || q.hasPrefix("* ")
                    quoteLines.append(isItem ? "• " + q.dropFirst(2) : q)
                }
            } else if trimmed.isEmpty {
                flushPara()
                flushQuote()
            } else if let mark = trimmed.range(of: #"^#{1,6}\s+"#, options: .regularExpression) {
                flushPara()
                flushQuote()
                lists.removeAll()
                let title = trimmed[mark.upperBound...].replacingOccurrences(of: #"\s+#+$"#, with: "", options: .regularExpression)
                switch trimmed.prefix(while: { $0 == "#" }).count {
                case 1:
                    if skipLeadingH1 && out.isEmpty { idx -= 1 } else { out.append(.h1(idx, title)) }
                case 2: out.append(.h2(idx, title))
                case 3: out.append(.h3(idx, title))
                default: out.append(.h4(idx, title))
                }
                idx += 1
            } else if let mark = trimmed.range(of: #"^[-*+•]\s+"#, options: .regularExpression) {
                flushPara()
                flushQuote()
                var body = String(trimmed[mark.upperBound...])
                if body.hasPrefix("[ ] ") { body = "☐ " + body.dropFirst(4) }
                if body.lowercased().hasPrefix("[x] ") { body = "☑ " + body.dropFirst(4) }
                out.append(.bullet(idx, depth(at: leadingSpaces), body))
                idx += 1
            } else if let range = trimmed.range(of: #"^\d{1,9}[.)]\s+"#, options: .regularExpression) {
                flushPara()
                flushQuote()
                let num = String(trimmed[range]).trimmingCharacters(in: .whitespaces)
                let body = String(trimmed[range.upperBound...]).trimmingCharacters(in: .whitespaces)
                out.append(.numbered(idx, depth(at: leadingSpaces), num, body))
                idx += 1
            } else if paraLines.isEmpty, quoteLines.isEmpty, !lists.isEmpty, !afterBlank || leadingSpaces >= 2,
                      extendItem(with: trimmed, separator: afterBlank ? "\n" : joint) {
                // Taken by the item above.
            } else {
                flushQuote()
                if leadingSpaces < 2 { lists.removeAll() }
                paraLines.append(trimmed)
            }
            afterBlank = trimmed.isEmpty
            i += 1
        }
        flushPara()
        flushQuote()
        if let activeCallout = calloutTitle {
            let body = calloutLines.joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines)
            if !body.isEmpty {
                out.append(.callout(idx, activeCallout, body))
            }
        }
        if openFence != nil && !codeLines.isEmpty {
            out.append(.code(idx, codeLines.joined(separator: "\n")))
        }
        return out
    }

    static func renderedInline(_ raw: String, style: PortalTextStyle = .body) -> AttributedString {
        if var attr = try? AttributedString(markdown: prepared(raw), options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) {
            while let seam = attr.range(of: String(seam)) { attr.removeSubrange(seam) }
            for run in attr.runs {
                if let picture = run.imageURL, run.link == nil {
                    attr[run.range].link = picture
                    attr[run.range].underlineStyle = .single
                }
                if let intent = run.inlinePresentationIntent {
                    if intent.contains(.code) {
                        attr[run.range].font = PortalTheme.font(.mono)
                        attr[run.range].foregroundColor = PortalTheme.ink
                    } else if intent.contains(.stronglyEmphasized) {
                        attr[run.range].font = PortalTheme.font(style, weight: .semibold)
                        attr[run.range].foregroundColor = PortalTheme.ink
                    }
                }
                if run.link != nil {
                    attr[run.range].underlineStyle = .single
                    attr[run.range].foregroundColor = PortalTheme.ink
                }
            }
            return attr
        }
        return AttributedString(raw)
    }

    /// A letter to the parser, taken out again before anything is shown.
    private static let seam: Character = "\u{E000}"

    /// The standard rules for `**` expect spaces between words. Chinese has none, so `**重点：**内容` would show its
    /// stars, and an address would take the comma and the sentence after it along.
    private static func prepared(_ raw: String) -> String {
        guard raw.contains("**") || raw.contains("://") || raw.contains("<") || raw.contains("www.") else { return raw }
        let text = Array(raw)
        var out = ""
        var i = 0
        var isBold = false
        func isMark(_ c: Character) -> Bool { c.isPunctuation || c.isSymbol }
        func starts(_ word: String) -> Bool { text[i...].starts(with: word) { $0.lowercased() == $1.lowercased() } }
        while i < text.count {
            let c = text[i]
            if c == "\\", i + 1 < text.count {
                out += String(text[i...(i + 1)])
                i += 2
            } else if c == "`" {
                let count = text[i...].prefix { $0 == "`" }.count
                var end = i + count
                while end < text.count {
                    guard text[end] == "`" else { end += 1; continue }
                    let run = text[end...].prefix { $0 == "`" }.count
                    if run == count { break }
                    end += run
                }
                let stop = end < text.count ? end + count : i + count
                out += String(text[i..<stop])
                i = stop
            } else if c == "*" {
                let count = text[i...].prefix { $0 == "*" }.count
                let before = i > 0 ? text[i - 1] : " ", after = i + count < text.count ? text[i + count] : " "
                if count == 2, isBold, !before.isWhitespace {
                    out += (isMark(before) ? String(seam) : "") + "**"
                    isBold = false
                } else if count == 2, !isBold, !after.isWhitespace {
                    out += "**" + (isMark(after) ? String(seam) : "")
                    isBold = true
                } else {
                    out += String(text[i..<(i + count)])
                }
                i += count
            } else if c == "<", let tag = ["<br>", "<br/>", "<br />"].first(where: starts) {
                out += "\n"
                i += tag.count
            } else if (c == "h" || c == "H" || c == "w"), starts("http://") || starts("https://") || starts("www."),
                      i == 0 || !(text[i - 1].isLetter && text[i - 1].isASCII) {
                var end = i
                while end < text.count, text[end].isASCII, !text[end].isWhitespace, !"<>`*|\"".contains(text[end]) { end += 1 }
                let isBare = i == 0 || !"(<[".contains(text[i - 1])
                if isBare, end < text.count, !text[end].isASCII {
                    let address = String(text[i..<end])
                    out += c == "w" ? "[\(address)](https://\(address))" : "<\(address)>"
                } else {
                    out += String(text[i..<end])
                }
                i = end
            } else {
                out.append(c)
                i += 1
            }
        }
        return out
    }
}
