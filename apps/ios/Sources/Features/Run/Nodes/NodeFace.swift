import Foundation

/// How a node is laid out: its blocks from top to bottom. On Run it shows what is set often and folds the rest
/// into one line of words; on its own page it shows everything.
struct NodeFace: Equatable {
    enum Block: Equatable, Identifiable {
        case prompt(String)
        /// What should not be in the picture. It keeps to one quiet line until it is edited.
        case negative(String)
        /// Two or three numbers over one ruler.
        case numbers([String])
        /// Width and height, with the ratios below.
        case size
        case row(String)
        /// A model or a picture, with its thumbnail.
        case file(String)
        /// Values that fold into a line of words.
        case more([String])
        case loras
        /// What follows from the inputs: the size of the picture, the wired sources.
        case note(String)
        /// Nothing to set: the node passes on what is wired into it.
        case empty

        var id: String {
            switch self {
            case .prompt(let key): return "prompt.\(key)"
            case .negative(let key): return "negative.\(key)"
            case .numbers(let keys): return "numbers.\(keys.joined(separator: "."))"
            case .size: return "size"
            case .row(let key): return "row.\(key)"
            case .file(let key): return "file.\(key)"
            case .more: return "more"
            case .loras: return "loras"
            case .note: return "note"
            case .empty: return "empty"
            }
        }

        /// The inputs it draws.
        var keys: [String] {
            switch self {
            case .prompt(let key), .negative(let key), .row(let key), .file(let key): return [key]
            case .numbers(let keys), .more(let keys): return keys
            case .size: return ["width", "height"]
            case .loras, .note, .empty: return []
            }
        }
    }

    /// Nodes of one kind stand on one plate when they follow each other.
    enum Family: Equatable { case prompt, model, media, single, other }

    let family: Family
    /// The value has a line to itself and the name of the node names it.
    let isSingle: Bool
    let blocks: [Block]
    /// How many inputs only the node's own page shows.
    let hidden: Int
    /// The sign of its kind, for lists.
    let glyph: PortalGlyph

    init(node: WorkflowNode, title: String, schemas: [String: NodeInputSchema]) {
        let inputs = NodeInputs(node, schemas: schemas)
        var left = inputs.main.isEmpty ? inputs.advanced : inputs.main
        let total = inputs.main.count + inputs.advanced.count
        var blocks: [Block] = [], family: Family?
        func take(_ keys: [String]) { left.removeAll(where: keys.contains) }

        if inputs.isStack {
            family = .model
            blocks.append(.loras)
        }
        let words = left.filter(inputs.isText)
        for key in words.prefix(2) {
            let name = words.count == 1 ? title : key
            blocks.append(name.localizedCaseInsensitiveContains("negative") ? .negative(key) : .prompt(key))
            family = family ?? .prompt
        }
        take(Array(words.prefix(2)))
        for key in left where inputs.isMedia(key) {
            blocks.append(.file(key))
            family = family ?? .media
        }
        for key in left where inputs.isModel(key) {
            blocks.append(.file(key))
            family = family ?? .model
        }
        left.removeAll { inputs.isMedia($0) || inputs.isModel($0) }
        if inputs.hasSize, left.contains("width"), left.contains("height") {
            blocks.append(.size)
            family = family ?? .other
            take(["width", "height"])
        }

        let isSingle = total <= 1 && blocks.isEmpty
        if total == 0, blocks.isEmpty {
            blocks.append(.empty)
        } else if isSingle {
            blocks += left.map(Block.row)
            left = []
        } else {
            let lead = inputs.lead(of: left, isAlone: blocks.isEmpty)
            blocks += lead.blocks
            take(lead.keys)
            if left.count <= 2 {
                blocks += left.map(Block.row)
                left = []
            } else {
                let folded = Array(left.prefix(8))
                blocks.append(.more(folded))
                take(folded)
            }
        }
        if let note = NodeNote.of(node) { blocks.append(.note(note)) }

        self.family = family ?? (isSingle ? .single : .other)
        self.isSingle = isSingle
        self.blocks = blocks
        hidden = left.count + (inputs.main.isEmpty ? 0 : inputs.advanced.count)
        glyph = inputs.glyph(of: blocks.first, isSingle: isSingle)
    }

    /// The name of the node stands above its values, unless a single value or file already carries it.
    var hasHeader: Bool {
        switch blocks.first {
        case .row: return !isSingle
        case .negative: return blocks.count > 1
        case .file: return !blocks.dropFirst().allSatisfy { if case .numbers = $0 { true } else { false } }
        case .prompt, .numbers, .size, .more, .loras: return true
        case .note, .empty, nil: return false
        }
    }

    var texts: Int { blocks.filter { if case .prompt = $0 { true } else if case .negative = $0 { true } else { false } }.count }

    /// Strengths belong to the file above them, a note to whatever it explains.
    static func needsLine(between first: Block, and second: Block) -> Bool {
        if case .note = second { return false }
        if case .file = first, case .numbers = second { return false }
        return true
    }

    /// Everything at once, in the order a node is read: words, files, numbers, then the rest. What an author
    /// calls advanced comes last.
    static func page(for node: WorkflowNode, schemas: [String: NodeInputSchema]) -> (main: [Block], advanced: [Block]) {
        let inputs = NodeInputs(node, schemas: schemas)
        var left = inputs.main.isEmpty ? inputs.advanced : inputs.main, blocks: [Block] = inputs.isStack ? [.loras] : []
        blocks += left.filter(inputs.isText).map(Block.prompt)
        blocks += left.filter { inputs.isMedia($0) || inputs.isModel($0) }.map(Block.file)
        left.removeAll { inputs.isText($0) || inputs.isMedia($0) || inputs.isModel($0) }
        if inputs.hasSize, left.contains("width"), left.contains("height") {
            blocks.append(.size)
            left.removeAll { ["width", "height"].contains($0) }
        }
        blocks += inputs.grouped(left)
        if let note = NodeNote.of(node) { blocks.append(.note(note)) }
        let advanced = inputs.main.isEmpty ? [] : inputs.advanced
        return (blocks.isEmpty && advanced.isEmpty ? [.empty] : blocks, advanced.map(Block.row))
    }
}

/// The inputs of a node that can be set here, sorted by what they are.
struct NodeInputs {
    let main: [String]
    let advanced: [String]
    let isStack: Bool
    let hasSize: Bool
    private let controls: [String: NodeControl]
    private let classType: String

    /// Settings that a graph usually sets once. A server that marks its own inputs knows better.
    private static let rare: Set<String> = [
        "start_at_step", "end_at_step", "return_with_leftover_noise", "add_noise", "control_after_generate",
        "crop_w", "crop_h", "target_width", "target_height", "weight_dtype", "save_output"
    ]

    /// The definition may come straight from the server: what Portal knows about the class is added here.
    init(_ node: WorkflowNode, schemas: [String: NodeInputSchema]) {
        let schemas = NodeCatalog.completed(schemas, for: node.classType)
        classType = node.classType
        isStack = PortalPowerLora.isPowerLoraClass(node.classType)
        hasSize = node.editableDimensions(schemas: schemas) != nil
        var controls: [String: NodeControl] = [:], main: [String] = [], advanced: [String] = []
        let layers = isStack ? LoraStack(node).keys : []
        let visible = node.orderedInputKeys(includeLinks: false).filter { key in
            if layers.contains(key) { return false }
            let schema = NodeControl.schema(key, in: node, schemas: schemas)
            return PortalDynamicInputs.isVisible(classType: node.classType, key: key, schema: schema, inputs: node.inputs)
        }
        for key in NodeCatalog.sorted(visible, of: node.classType) {
            guard let control = NodeControl.of(key, in: node, schemas: schemas) else { continue }
            controls[key] = control
            let isRare = NodeCatalog.field(key, of: node.classType) == nil && Self.rare.contains(key)
            if isRare || NodeCatalog.isAdvanced(key, of: node.classType, schema: schemas[key], inputs: node.inputs) {
                advanced.append(key)
            } else {
                main.append(key)
            }
        }
        self.controls = controls
        self.main = Self.asSampler(main)
        self.advanced = advanced
    }

    /// Custom samplers list their inputs in any order. They are all set the same way round.
    private static func asSampler(_ keys: [String]) -> [String] {
        guard keys.contains("steps"), keys.contains("cfg") else { return keys }
        let order = ["steps", "cfg", "sampler_name", "scheduler", "denoise", "seed", "noise_seed"]
        return order.filter(keys.contains) + keys.filter { !order.contains($0) }
    }

    fileprivate func glyph(of block: NodeFace.Block?, isSingle: Bool) -> PortalGlyph {
        switch block {
        case .prompt, .negative: return .prompt
        case .loras: return .layers
        case .size: return .expand
        case .numbers, .more: return .sliders
        case .row(let key):
            if case .seed = controls[key] { return .dice }
            return isSingle ? .variable : .sliders
        case .file(let key):
            guard case .media(let descriptor) = controls[key] else { return key == "lora_name" ? .layers : .model }
            switch descriptor.kind {
            case .image: return .assets
            case .video: return .video
            case .audio: return .audio
            }
        case .note, .empty, nil: return .branch
        }
    }

    func isText(_ key: String) -> Bool { if case .text = controls[key] { true } else { false } }
    func isMedia(_ key: String) -> Bool { if case .media = controls[key] { true } else { false } }
    func isModel(_ key: String) -> Bool { if case .model = controls[key] { true } else { false } }
    func isNumber(_ key: String) -> Bool { controls[key]?.isNumber == true }

    /// What stands open on Run before the folded line. Beside a prompt or a file that is nothing more than two
    /// strengths or a pair of numbers.
    fileprivate func lead(of keys: [String], isAlone: Bool) -> (blocks: [NodeFace.Block], keys: [String]) {
        if keys.contains("steps"), keys.contains("cfg"), isNumber("steps"), isNumber("cfg") {
            return ([.numbers(["steps", "cfg"])], ["steps", "cfg"])
        }
        if (2...6).contains(keys.count), keys.allSatisfy(isNumber) { return (grouped(keys), keys) }
        guard isAlone, keys.count > 2 else { return ([], []) }
        let numbers = keys.filter(isNumber)
        // Numbers are what a finger comes for; two switches would only push them down.
        let first = numbers.count > 1 && keys.prefix(3).contains(where: isNumber) ? Array(numbers.prefix(2)) : Array(keys.prefix(2))
        return (grouped(first), first)
    }

    /// Numbers that follow each other share a row and a ruler, a pair always does.
    func grouped(_ keys: [String]) -> [NodeFace.Block] {
        var blocks: [NodeFace.Block] = [], run: [String] = []
        func close() {
            for group in Self.rows(of: run) { blocks.append(group.count > 1 ? .numbers(group) : .row(group[0])) }
            run = []
        }
        for key in keys {
            guard isNumber(key) else {
                close()
                blocks.append(.row(key))
                continue
            }
            if let pair = Self.pair(of: key, classType: classType), keys.contains(pair), isNumber(pair) {
                close()
                blocks.append(.numbers([key, pair]))
            } else if !Self.fitsCell(key, classType: classType) {
                close()
                blocks.append(.row(key))
            } else if !keys.contains(where: { Self.pair(of: $0, classType: classType) == key }) {
                run.append(key)
            }
        }
        close()
        return blocks
    }

    /// "Use source frame rate" needs a line, "Auto" does not.
    private static func fitsCell(_ key: String, classType: String) -> Bool {
        (NodeCatalog.field(key, of: classType)?.zero?.count ?? 0) <= 8
    }

    static func pair(of key: String, classType: String) -> String? {
        if let known = NodeCatalog.field(key, of: classType)?.pair { return known }
        guard let dot = key.lastIndex(of: ".") else { return PortalDynamicInputs.pairedPartners[key] }
        let prefix = key[...dot], name = String(key[key.index(after: dot)...])
        return PortalDynamicInputs.pairedPartners[name].map { prefix + $0 }
    }

    /// Two or three beside each other, never one alone below a full row.
    static func rows(of keys: [String]) -> [[String]] {
        var rows: [[String]] = [], rest = keys[...]
        while !rest.isEmpty {
            let count = rest.count == 4 || rest.count == 2 ? 2 : min(3, rest.count)
            rows.append(Array(rest.prefix(count)))
            rest = rest.dropFirst(count)
        }
        return rows
    }
}

/// Says what a node works out from its inputs, the way the node itself does.
enum NodeNote {
    /// What one value comes to.
    static func of(_ key: String, in node: WorkflowNode) -> String? {
        let type = node.classType
        if key == "length", let frames = node.inputs[key]?.intValue,
           let rate = type == "WanImageToVideo" ? 16 : type.hasPrefix("MiniMaxH3") ? 24 : nil {
            let seconds = (Double(frames) / Double(rate) * 100).rounded() / 100
            return "\(seconds.formatted()) second\(seconds == 1 ? "" : "s") at \(rate) fps"
        }
        if type == "RTXVideoSuperResolution", key == "quality", let quality = node.inputs[key]?.stringValue,
           quality.hasPrefix("DENOISE") || quality.hasPrefix("DEBLUR") {
            return "Denoise and deblur keep the input size."
        }
        return nil
    }

    static func of(_ node: WorkflowNode) -> String? {
        let inputs = node.inputs
        switch node.classType {
        case "ResolutionSelector":
            guard case .string(let ratio) = inputs["aspect_ratio"], let area = inputs["megapixels"]?.doubleValue,
                  let multiple = (inputs["multiple"] ?? inputs["divisible_by"])?.intValue,
                  let size = PortalResolutionSelector.resolutionFor(aspectRatio: ratio, megapixels: area, multiple: multiple)
            else { return nil }
            return "\(size.width) × \(size.height)"
        case "MiniMaxH3Easy":
            return easySize(inputs)
        case "MiniMaxH3EasyMediaBridge":
            let kinds = [("image_count", "image"), ("video_count", "video"), ("audio_count", "audio clip")]
            let parts = kinds.compactMap { key, name -> String? in
                guard let count = inputs[key]?.intValue, count > 0 else { return nil }
                return "\(count) \(name)\(count == 1 ? "" : "s")"
            }
            return parts.isEmpty ? "No media sources" : "\(parts.joined(separator: ", ")). Connect them in ComfyUI."
        default:
            return nil
        }
    }

    private static func easySize(_ inputs: [String: NodeValue]) -> String? {
        guard let resolution = inputs["resolution"]?.stringValue, resolution != "custom", let short = Int(resolution.dropLast()),
              let (w, h) = inputs["aspect_ratio"]?.stringValue.flatMap(PortalResolutionSelector.parseAspectRatio) else { return nil }
        let long = Int((Double(short) * max(w, h) / min(w, h) / 32).rounded()) * 32
        return w > h ? "\(long) × \(short)" : "\(short) × \(long)"
    }
}
