import CoreGraphics
import Foundation

// MARK: - What is worth reading under a result
// The words and up to eight values, in the order one looks for them. They come from the copy of the workflow
// that was kept with the result, not from the workflow as it is now.

struct WorkFacts: Equatable {
    struct Value: Identifiable, Equatable {
        let label: String
        let value: String
        var id: String { label }
    }

    let prompt: String?
    let values: [Value]

    static let limit = 8

    /// `size` and `seconds` are read from the file. They tell more than what the workflow asked for.
    init(work: GalleryWork, size: CGSize?, seconds: Double? = nil) {
        let document = work.frozenWorkflow, summary = work.resolvedSummary
        let nodes = document.map(Self.active) ?? []
        prompt = document.flatMap(Self.prompt)

        var found: [Value] = []
        func add(_ label: String, _ value: String?) {
            if let value, !value.isEmpty { found.append(Value(label: label, value: value)) }
        }
        func choice(_ key: String) -> String? { Self.text(key, in: nodes).map { NodeChoiceName.display($0, key: key) } }

        add("Steps", summary.steps.map(String.init))
        if let cfg = summary.cfg, cfg.isFinite {
            add("CFG", Self.number(cfg))
        } else {
            add("Guidance", Self.number("guidance", in: nodes).map(Self.number))
        }
        add("Sampler", choice("sampler_name"))
        add("Scheduler", choice("scheduler"))
        add("Seed", summary.seed.map(String.init))
        if work.kind == .audio {
            add("Length", seconds.flatMap { $0 > 0 ? PortalSoundStrip.clock($0) : nil })
        } else if let size, size.width > 0, size.height > 0 {
            add("Size", "\(Int(size.width)) × \(Int(size.height))")
        } else if let width = summary.width, let height = summary.height {
            add("Size", "\(width) × \(height)")
        }
        if let model = Self.model(in: nodes) { found.append(model) }
        if work.kind == .video { add("Frames", Self.frames(in: nodes)) }
        add("LoRA", Self.loras(in: nodes))
        add("Denoise", Self.number("denoise", in: nodes).flatMap { $0 < 1 || found.count % 2 == 1 ? Self.number($0) : nil })
        // Nothing was sampled: say what went in.
        if summary.steps == nil { add("Input", Self.input(in: nodes)) }
        values = Array(found.prefix(Self.limit))
    }

    // MARK: Reading

    private static func active(_ document: WorkflowDocument) -> [WorkflowNode] {
        document.orderedNodeIDs
            .filter { PortalBypassEngine.bypassedBy($0, bypassed: document.bypassedNodeIDs) == nil }
            .compactMap { document.nodes[$0] }
    }

    private static func text(_ key: String, in nodes: [WorkflowNode]) -> String? {
        nodes.lazy.compactMap { node -> String? in
            guard case .string(let value) = node.inputs[key], !value.isEmpty, !NodeModelHelpers.isNoneModelValue(value) else { return nil }
            return value
        }.first
    }

    private static func number(_ key: String, in nodes: [WorkflowNode]) -> Double? {
        nodes.lazy.compactMap { node -> Double? in
            guard let value = node.inputs[key], !value.isLink, let number = value.doubleValue, number.isFinite else { return nil }
            return number
        }.first
    }

    private static func number(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0...3)).grouping(.never))
    }

    private static func model(in nodes: [WorkflowNode]) -> Value? {
        let kinds = [("unet_name", "Diffusion Model"), ("ckpt_name", "Checkpoint"), ("diffusion_model", "Diffusion Model"), ("checkpoint", "Checkpoint")]
        for (key, label) in kinds {
            if let name = text(key, in: nodes) { return Value(label: label, value: HaloRunWorkbenchLogic.prettyModelBadgeLabel(name)) }
        }
        guard let node = nodes.first(where: { text("model_name", in: [$0]) != nil }), let name = text("model_name", in: [node]) else { return nil }
        return Value(
            label: node.classType.localizedCaseInsensitiveContains("upscale") ? "Upscale Model" : "Model",
            value: HaloRunWorkbenchLogic.prettyModelBadgeLabel(name)
        )
    }

    private static func frames(in nodes: [WorkflowNode]) -> String? {
        guard let count = ["length", "num_frames", "video_frames", "frames"].lazy.compactMap({ number($0, in: nodes) }).first else { return nil }
        let rate = ["fps", "frame_rate"].lazy.compactMap { number($0, in: nodes) }.first
        return rate.map { "\(Int(count)) at \(number($0)) fps" } ?? String(Int(count))
    }

    private static func loras(in nodes: [WorkflowNode]) -> String? {
        let names = nodes.flatMap { node -> [String] in
            if PortalPowerLora.isPowerLoraClass(node.classType) {
                return PortalPowerLora.entries(from: node.inputs).filter { $0.on && !NodeModelHelpers.isNoneModelValue($0.lora) }.map(\.lora)
            }
            return text("lora_name", in: [node]).map { [$0] } ?? []
        }
        guard let first = names.first else { return nil }
        let name = HaloRunWorkbenchLogic.prettyModelBadgeLabel(first)
        return names.count > 1 ? "\(name) + \(names.count - 1)" : name
    }

    private static func input(in nodes: [WorkflowNode]) -> String? {
        ["image", "video", "audio"].lazy
            .compactMap { key in text(key, in: nodes.filter { $0.classType.localizedCaseInsensitiveContains("load") }) }
            .first
            .map(NodeMediaHelpers.displayedMediaName)
    }

    // MARK: Prompt

    /// The words that lead to the positive side of the sampler, else the first ones in the workflow.
    static func prompt(in document: WorkflowDocument) -> String? {
        let start = active(document).lazy
            .compactMap { $0.inputs["positive"]?.linkValue?.nodeId ?? $0.inputs["conditioning"]?.linkValue?.nodeId }
            .first
        var next = start.map { [$0] } ?? [], seen: Set<String> = []
        while !next.isEmpty {
            let id = next.removeFirst()
            guard seen.insert(id).inserted, let node = document.nodes[id] else { continue }
            if let words = words(in: node) { return words }
            next += node.linkedUpstreamInputs.map(\.sourceNodeId)
        }
        return WorkPromptEntry.all(in: document).first?.text
    }

    private static func words(in node: WorkflowNode) -> String? {
        for key in ["text", "prompt", "positive_prompt", "text_g", "t5xxl", "string", "value"] {
            guard case .string(let value) = node.inputs[key] else { continue }
            let words = value.trimmingCharacters(in: .whitespacesAndNewlines)
            if !words.isEmpty { return SecretRedactor.containsCredentialPattern(words) ? "Private input" : words }
        }
        return nil
    }
}

// MARK: - Every prompt that was kept

struct WorkPromptEntry: Identifiable, Equatable {
    let id: String
    let title: String
    let text: String

    /// Number duplicate prompts in the same order as Saved Nodes, including linked siblings.
    static func all(in frozen: WorkflowDocument) -> [Self] {
        let order = WorkflowNodeOrder(workflow: frozen)
        return order.ids.compactMap { id in
            guard let node = frozen.nodes[id], let raw = node.inputs["text"]?.stringValue else { return nil }
            let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else { return nil }
            return Self(
                id: id, title: WorkflowInspectionFormatter.safeText(order.title(node)),
                text: SecretRedactor.containsCredentialPattern(text) ? "Private input" : text
            )
        }
    }
}
