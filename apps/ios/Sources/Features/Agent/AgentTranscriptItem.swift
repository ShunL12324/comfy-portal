import Foundation

// MARK: - A conversation, in rows

struct AgentTranscriptItem: Identifiable, Equatable {
    enum Kind { case question, words, step, card }

    let id: String
    let messages: [AgentMessage]
    /// Above this row. A step brings its own air: it is as high as a finger needs.
    var space: CGFloat = 0

    /// Steps in a row that nobody has to look at are one line.
    static func list(_ messages: [AgentMessage], working: Set<String>) -> [Self] {
        var items: [Self] = []
        for message in messages {
            if folds(message, working), let last = items.last, last.messages.allSatisfy({ folds($0, working) }) {
                items[items.count - 1] = Self(id: last.id, messages: last.messages + [message])
            } else {
                items.append(Self(id: message.id, messages: [message]))
            }
        }
        for index in items.indices.dropFirst() {
            items[index].space = space(from: items[index - 1].ends(false), to: items[index].ends(true))
        }
        return items
    }

    /// A finished step without words, a card or a problem.
    static func folds(_ message: AgentMessage, _ working: Set<String>) -> Bool {
        guard let request = message.toolRequest, request.resolution == .applied, request.failed != true else { return false }
        return !message.isUser && message.text.isEmpty && message.attachments.isEmpty && message.toolExchange != nil
            && message.editProposal == nil && message.runProposal == nil && message.logTitle == nil
            && !message.isError && message.stopped != true && !working.contains(message.id)
    }

    /// What this row shows at its top or at its bottom.
    private func ends(_ atTop: Bool) -> Kind {
        guard let message = messages.first else { return .words }
        if message.isUser { return .question }
        let hasWords = !message.text.isEmpty || !message.attachments.isEmpty || message.isError || message.stopped == true
        let hasCard = message.editProposal != nil || message.runProposal != nil
            || message.toolRequest.map { $0.resolution == .pending && $0.needsConfirmation == true } == true
        // A title without anything below it is not shown.
        let hasLog = message.logTitle != nil && message.logDetail != nil && message.editProposal == nil && !message.isError
        let hasStep = message.toolRequest != nil || hasLog
        if atTop { return hasLog ? .step : hasWords ? .words : hasCard ? .card : hasStep ? .step : .words }
        return hasCard ? .card : hasStep ? .step : .words
    }

    /// Above the answer that is coming in, as it will be above the finished one.
    static func space(above kind: Kind, after messages: [AgentMessage]) -> CGFloat {
        messages.last.map { space(from: Self(id: $0.id, messages: [$0]).ends(false), to: kind) } ?? 0
    }

    static func space(from above: Kind, to below: Kind) -> CGFloat {
        switch (above, below) {
        case (.question, .question): return 8
        case (_, .question): return above == .step ? 16 : 28
        case (.question, .step): return 10
        case (.question, _): return 22
        case (.step, .step): return 0
        case (.step, _), (_, .step): return 2
        default: return 16
        }
    }
}
