import Foundation

/// Why a server did not start a run, or stopped it: in words, and where.
struct ComfyRunFault: Equatable, Sendable {
    var message: String
    var nodeId: String?
    /// The input at fault, in the server's own spelling.
    var input: String?
    /// A choice the server does not offer: a model, a sampler, a file.
    var isNotInList = false
    var isOutOfMemory = false

    init(message: String, nodeId: String? = nil, input: String? = nil) {
        self.message = message
        self.nodeId = nodeId
        self.input = input
    }

    /// The answer to a prompt that was turned down. ComfyUI says "Prompt outputs failed validation" for all of
    /// them; what is wrong stands with the nodes.
    init?(refusal data: Data) {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        let error = root["error"] as? [String: Any]
        guard let summary = error?["message"] as? String ?? root["error"] as? String else { return nil }
        self.init(message: SecretRedactor.sanitizeErrorMessage(summary, fallback: "The server rejected this workflow."))

        let nodes = root["node_errors"] as? [String: Any] ?? [:]
        let faults = nodes.keys.sorted(by: PortalNodeTree.compareNodeIds).flatMap { id in
            ((nodes[id] as? [String: Any])?["errors"] as? [[String: Any]] ?? []).map { (id, $0) }
        }
        // A node that could not be checked says less than the one it waits for.
        if let (id, fault) = faults.first(where: { ($0.1["type"] as? String)?.hasPrefix("exception") != true }) ?? faults.first {
            read(fault, of: id)
        } else if let extra = error?["extra_info"] as? [String: Any], let id = Self.text(extra["node_id"]) {
            // A node type the server does not have.
            nodeId = id
        }
    }

    /// The report of a node that failed while it ran.
    init(execution report: [String: Any]) {
        let raw = report["exception_message"] as? String ?? report["error"] as? String ?? ""
        self.init(message: SecretRedactor.sanitizeErrorMessage(raw), nodeId: Self.text(report["node_id"]))
        isOutOfMemory = (report["exception_type"] as? String)?.localizedCaseInsensitiveContains("OutOfMemory") == true
    }

    private mutating func read(_ fault: [String: Any], of node: String) {
        let extra = fault["extra_info"] as? [String: Any] ?? [:]
        nodeId = node
        input = extra["input_name"] as? String
        let words = fault["message"] as? String ?? "", details = fault["details"] as? String ?? ""
        let text: String
        switch fault["type"] as? String {
        case "value_not_in_list":
            isNotInList = true
            let isPrivate = input.map(SecretRedactor.isSensitiveFieldName) == true
            let value = isPrivate ? "" : Self.text(extra["received_value"]) ?? ""
            text = value.isEmpty ? "Choose a value for this input." : "“\(value)” is not on this server. Choose another one."
        case "required_input_missing":
            text = "This input is missing. Set or connect it before generating again."
        case "return_type_mismatch":
            text = "The connected node gives a different kind of data than this input takes."
        case "value_smaller_than_min", "value_bigger_than_max":
            text = words + "."
        default:
            // Details repeat the input in front: "image - Invalid image file: photo.png".
            let detail = input.map { details.hasPrefix("\($0) - ") ? String(details.dropFirst($0.count + 3)) : details } ?? details
            text = detail.isEmpty || detail == input ? words : words.isEmpty ? detail : "\(words): \(detail)"
        }
        message = SecretRedactor.sanitizeErrorMessage(text, fallback: message)
    }

    private static func text(_ value: Any?) -> String? {
        if let text = value as? String { return text.isEmpty ? nil : text }
        return (value as? NSNumber)?.stringValue
    }
}
