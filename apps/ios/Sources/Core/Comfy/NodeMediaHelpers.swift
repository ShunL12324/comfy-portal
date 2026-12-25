import AVKit
import Foundation

// MARK: - Media Input Kinds & Classification

enum NodeMediaKind: String, Codable, Hashable {
    case image
    case video
    case audio

    var menuTitle: String {
        switch self {
        case .image: return "Choose image"
        case .video: return "Choose video"
        case .audio: return "Choose audio"
        }
    }

    var noun: String {
        switch self {
        case .image: return "image"
        case .video: return "video"
        case .audio: return "audio"
        }
    }

    var pluralNoun: String {
        switch self {
        case .image: return "images"
        case .video: return "videos"
        case .audio: return "audio files"
        }
    }

    var defaultExt: String {
        switch self {
        case .image: return "jpg"
        case .video: return "mp4"
        case .audio: return "wav"
        }
    }

    var defaultMime: String {
        switch self {
        case .image: return "image/jpeg"
        case .video: return "video/mp4"
        case .audio: return "audio/wav"
        }
    }
}

/// Describes a recognized media-loader input on a workflow node (ports LoadImage, LoadVideo, LoadAudio,
/// VHS_LoadVideo*, MiniMaxLoadImageOptional, MiniMaxLoadVideoOptional, and schema-detected loaders).
struct NodeMediaInputDescriptor: Equatable {
    let kind: NodeMediaKind
    let inputKey: String
    /// Value representing "no file" (`""` for required loaders, `"none"` for MiniMax optional loaders).
    let emptyValue: String
    /// Whether this node can be configured as the Share Quick Action target.
    let supportsQuickAction: Bool
    var isMask = false

    var noun: String { isMask ? "mask" : kind.noun }
    var pickerTitle: String { isMask ? "Choose mask" : kind.menuTitle }
    var isOptional: Bool { !emptyValue.isEmpty }
}

enum NodeMediaPreviewKind: Equatable {
    case video
    case image
    case none
}

enum NodeMediaFieldState: Equatable {
    case empty
    case selected(filename: String)
    case missing(filename: String)
    case uploading(filename: String?)

    var filename: String? {
        switch self {
        case .empty: return nil
        case .selected(let f), .missing(let f): return f
        case .uploading(let f): return f
        }
    }
}

struct InputVideoSource: Equatable {
    let duration: Double
    let fps: Double
    let width: Int?
    let height: Int?
}

struct VideoLoadParams: Equatable {
    var startTime: Double?
    var skipFirstFrames: Double?
    var duration: Double?
    var maxSeconds: Double?
    var frameLoadCap: Double?
    var forceRate: Double?
    var selectEveryNth: Double?
}

/// Pure helpers porting `input-video.ts`, `input-audio.ts`, `run-nodes.ts` (`sharedImageTarget`, `displayedParameter`),
/// and `selectors/model/{picker-title,use-model-options}.ts`.
enum NodeMediaHelpers {
    // MARK: - Media Node Recognition

    static let sharedImageLoaderClasses: Set<String> = [
        "LoadImage",
        "MiniMaxLoadImageOptional"
    ]

    static let videoLoaderSpecs: [String: (key: String, emptyValue: String)] = [
        "LoadVideo": ("file", ""),
        "MiniMaxLoadVideoOptional": ("file", "none"),
        "VHS_LoadVideo": ("video", ""),
        "VHS_LoadVideoFFmpeg": ("video", ""),
        "VHS_LoadVideoTrimSeek": ("video", "")
    ]

    static func mediaDescriptor(for node: WorkflowNode, key: String, schema: NodeInputSchema?) -> NodeMediaInputDescriptor? {
        // Explicit known loaders first (exact 1089 semantics including emptyValue = "none")
        if node.classType == "LoadImage" && key == "image" {
            return NodeMediaInputDescriptor(kind: .image, inputKey: key, emptyValue: "", supportsQuickAction: true)
        }
        if node.classType == "MiniMaxLoadImageOptional" && key == "image" {
            return NodeMediaInputDescriptor(kind: .image, inputKey: key, emptyValue: "none", supportsQuickAction: true)
        }
        if let spec = videoLoaderSpecs[node.classType], spec.key == key {
            return NodeMediaInputDescriptor(kind: .video, inputKey: key, emptyValue: spec.emptyValue, supportsQuickAction: false)
        }
        if node.classType == "LoadAudio" && key == "audio" {
            return NodeMediaInputDescriptor(kind: .audio, inputKey: key, emptyValue: "", supportsQuickAction: false)
        }

        // Generic fallback matching schema / naming conventions
        let lowerClass = node.classType.lowercased()
        let lowerKey = key.lowercased()
        let optionalEmpty = (lowerClass.contains("optional") && (schema?.options.contains("none") == true)) ? "none" : ""

        // A mask socket elsewhere in the graph is often a link, not a file.
        // Only offer the image picker for a known loader or a declared upload widget.
        let maskKey = ["mask", "mask_image", "mask_file"].contains(lowerKey)
        let maskLoader = lowerClass.contains("loadmask") || lowerClass.contains("loadimagemask")
        let maskFile = maskLoader && (maskKey || ["image", "file", "filename"].contains(lowerKey))
        if (maskFile || (maskKey && schema?.kind == .imageUpload)),
           case .string = node.inputs[key] {
            return NodeMediaInputDescriptor(
                kind: .image, inputKey: key, emptyValue: optionalEmpty, supportsQuickAction: false, isMask: true
            )
        }
        if schema?.kind == .imageUpload || (lowerClass.contains("loadimage") && lowerKey == "image") {
            let supportsQA = sharedImageLoaderClasses.contains(node.classType)
            return NodeMediaInputDescriptor(kind: .image, inputKey: key, emptyValue: optionalEmpty, supportsQuickAction: supportsQA)
        }
        if (lowerClass.contains("video") && (lowerKey == "video" || lowerKey == "file" || lowerKey == "filename"))
            || (lowerClass.contains("load") && lowerKey == "video") {
            return NodeMediaInputDescriptor(kind: .video, inputKey: key, emptyValue: optionalEmpty, supportsQuickAction: false)
        }
        if (lowerClass.contains("audio") && (lowerKey == "audio" || lowerKey == "file" || lowerKey == "filename"))
            || (lowerClass.contains("load") && lowerKey == "audio") {
            return NodeMediaInputDescriptor(kind: .audio, inputKey: key, emptyValue: optionalEmpty, supportsQuickAction: false)
        }
        return nil
    }

    /// Returns the unlinked image loader node if `nodeId` is a valid Share / Quick Action image target.
    /// Ports `sharedImageTarget` (`src/features/workflow/utils/run-nodes.ts:65-70`).
    static func sharedImageTarget(in workflow: WorkflowDocument, nodeId: String) -> WorkflowNode? {
        guard let node = workflow.nodes[nodeId],
              sharedImageLoaderClasses.contains(node.classType),
              node.inputs["image"]?.isLink != true else {
            return nil
        }
        return node
    }

    /// Lists all unlinked image target node IDs in `workflow` (in deterministic node order).
    static func sharedImageTargetNodeIDs(in workflow: WorkflowDocument) -> [String] {
        workflow.orderedNodeIDs.filter { sharedImageTarget(in: workflow, nodeId: $0) != nil }
    }

    /// Lists all unlinked compatible media targets in `workflow` for `kind` (used by Gallery `Use in workflow`).
    static func compatibleMediaTargets(in workflow: WorkflowDocument, kind: NodeMediaKind) -> [(node: WorkflowNode, inputKey: String)] {
        workflow.orderedNodeIDs.compactMap { nid in
            guard let node = workflow.nodes[nid] else { return nil }
            if kind == .image {
                guard let target = sharedImageTarget(in: workflow, nodeId: nid) else { return nil }
                return (target, "image")
            }
            if kind == .video {
                if let spec = videoLoaderSpecs[node.classType],
                   node.inputs[spec.key] != nil,
                   node.inputs[spec.key]?.isLink != true {
                    return (node, spec.key)
                }
                return nil
            }
            if kind == .audio {
                if node.classType == "LoadAudio",
                   node.inputs["audio"] != nil,
                   node.inputs["audio"]?.isLink != true {
                    return (node, "audio")
                }
                return nil
            }
            return nil
        }
    }

    // MARK: - Path, Field State, Preview & Duration Formatting

    /// Splits `"clips/a.mp4"` into `("a.mp4", "clips")`.
    static func splitInputPath(_ value: String) -> (filename: String, subfolder: String) {
        let normalized = value.replacingOccurrences(of: "\\", with: "/")
        guard let slash = normalized.lastIndex(of: "/") else {
            return (normalized, "")
        }
        let filename = String(normalized[normalized.index(after: slash)...])
        let subfolder = String(normalized[..<slash])
        return (filename, subfolder)
    }

    /// Paths shown to the user may contain a relative folder. Never display credentials,
    /// URL fragments, drive roots or a local absolute path, including in VoiceOver labels.
    static func displayPath(_ raw: String) -> (name: String, folder: String?) {
        let value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return ("", nil) }
        let parts = splitInputPath(value)
        guard !value.hasPrefix("/"), !value.hasPrefix("\\"),
              !value.contains(":"), !value.contains("?"), !value.contains("#"),
              value.rangeOfCharacter(from: .controlCharacters) == nil,
              !parts.subfolder.split(separator: "/").contains(".."),
              !parts.filename.isEmpty else { return ("Media reference", nil) }
        return (parts.filename, parts.subfolder.isEmpty ? nil : parts.subfolder)
    }

    /// Safe one-line display name for a media filename (never exposes URLs, absolute paths, or query params).
    static func displayedMediaName(_ raw: String) -> String {
        displayPath(raw).name
    }

    struct ServerFile: Identifiable, Equatable {
        let value: String
        let name: String
        let folder: String?
        let index: Int
        var id: String { value }

        func matches(_ query: String) -> Bool {
            query.isEmpty || name.localizedCaseInsensitiveContains(query)
                || folder?.localizedCaseInsensitiveContains(query) == true
        }
    }

    static func serverFiles(in options: [String], emptyValue: String) -> [ServerFile] {
        var seen = Set<String>()
        return options.enumerated().compactMap { index, value in
            guard value != emptyValue, seen.insert(value).inserted else { return nil }
            let label = displayPath(value)
            guard !label.name.isEmpty else { return nil }
            return ServerFile(value: value, name: label.name, folder: label.folder, index: index)
        }
    }

    /// Evaluates whether the media field is empty, selected, missing from server, or uploading.
    /// Ports `videoFieldState` (`src/features/comfy-node/utils/input-video.ts:69-79`).
    static func mediaFieldState(
        value: String?,
        emptyValue: String = "",
        serverFiles: [String]?,
        isUploading: Bool,
        hasUploadedPreview: Bool = false
    ) -> NodeMediaFieldState {
        let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let filename: String? = (trimmed.isEmpty || trimmed == emptyValue) ? nil : trimmed
        if isUploading {
            return .uploading(filename: filename)
        }
        guard let filename else {
            return .empty
        }
        // The local preview is installed only after a successful upload. Object info may still
        // contain the previous file list until the server finishes indexing the new input.
        if !hasUploadedPreview, let serverFiles, !serverFiles.isEmpty, !serverFiles.contains(filename) {
            return .missing(filename: filename)
        }
        return .selected(filename: filename)
    }

    /// Ports `previewKindFor(filename, 'ios')`: GIF -> image, WebM/MKV -> none on iOS, otherwise video.
    static func videoPreviewKind(for filename: String) -> NodeMediaPreviewKind {
        let ext = (filename as NSString).pathExtension.lowercased()
        if ext == "gif" { return .image }
        if ext == "webm" || ext == "mkv" { return .none }
        return .video
    }

    /// Ports `audioPlayableOn(filename, 'ios')`: iOS AVPlayer does not support ogg/oga/opus/webm/mkv/wma.
    static func isAudioPlayableOnIOS(_ filename: String) -> Bool {
        let ext = (filename as NSString).pathExtension.lowercased()
        return !["ogg", "oga", "opus", "webm", "mkv", "wma"].contains(ext)
    }

    /// Formats duration as `0:03`, `12:40`, or `1:02:03`.
    static func formatDuration(_ seconds: Double) -> String {
        guard seconds.isFinite else { return "0:00" }
        let total = max(0, Int(seconds.rounded()))
        let h = total / 3600
        let m = (total % 3600) / 60
        let s = total % 60
        let sStr = String(format: "%02d", s)
        if h > 0 {
            return "\(h):\(String(format: "%02d", m)):\(sStr)"
        }
        return "\(m):\(sStr)"
    }

    /// Ports `audioTimeLabel(position, duration)`:
    /// `1:03` before playing, `0:12 / 1:03` while/after playing, `0:12` if length unknown, `""` if neither known.
    static func audioTimeLabel(position: Double?, duration: Double?) -> String {
        let total = (duration.flatMap { $0.isFinite && $0 > 0 ? formatDuration($0) : nil })
        guard let position else { return total ?? "" }
        if let total {
            return "\(formatDuration(position)) / \(total)"
        }
        return formatDuration(position)
    }

    /// Ports `audioProgress(position, duration)`: 0...1; 0 when duration unknown.
    static func audioProgress(position: Double?, duration: Double?) -> Double {
        guard let position, let duration, position.isFinite, duration.isFinite, duration > 0 else {
            return 0
        }
        return min(1, max(0, position / duration))
    }

    // MARK: - VHS Video Info & Frame Estimation

    static func parseVideoInfo(data: Data) -> InputVideoSource? {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let source = root["source"] as? [String: Any] else { return nil }
        guard let duration = (source["duration"] as? NSNumber)?.doubleValue,
              let fps = (source["fps"] as? NSNumber)?.doubleValue,
              duration.isFinite, fps.isFinite, duration > 0, fps > 0 else {
            return nil
        }
        var width: Int?
        var height: Int?
        if let size = source["size"] as? [Any], size.count == 2,
           let w = (size[0] as? NSNumber)?.intValue,
           let h = (size[1] as? NSNumber)?.intValue,
           w > 0, h > 0 {
            width = w
            height = h
        }
        return InputVideoSource(duration: duration, fps: fps, width: width, height: height)
    }

    static func readLoadParams(from inputs: [String: NodeValue]) -> VideoLoadParams? {
        let map: [(String, WritableKeyPath<VideoLoadParams, Double?>)] = [
            ("start_time", \.startTime),
            ("skip_first_frames", \.skipFirstFrames),
            ("duration", \.duration),
            ("max_seconds", \.maxSeconds),
            ("frame_load_cap", \.frameLoadCap),
            ("force_rate", \.forceRate),
            ("select_every_nth", \.selectEveryNth)
        ]
        var params = VideoLoadParams()
        for (key, kp) in map {
            guard let val = inputs[key] else { continue }
            if val.isLink { return nil }
            if let num = val.doubleValue, num.isFinite {
                params[keyPath: kp] = num
            }
        }
        return params
    }

    static func estimateLoadedFrames(source: InputVideoSource, params: VideoLoadParams) -> Int {
        let fps = (params.forceRate ?? 0) > 0 ? params.forceRate! : source.fps
        var seconds = source.duration - max(0, params.startTime ?? 0)
        seconds -= max(0, params.skipFirstFrames ?? 0) / fps
        if let d = params.duration, d > 0 { seconds = min(seconds, d) }
        if let m = params.maxSeconds, m > 0 { seconds = min(seconds, m) }
        let frames = max(0, Int((seconds * fps).rounded()))
        let nth = max(1, Int((params.selectEveryNth ?? 1).rounded()))
        var kept = Int(ceil(Double(frames) / Double(nth)))
        if let cap = params.frameLoadCap, cap > 0 {
            kept = min(kept, Int(cap.rounded()))
        }
        return kept
    }

    static func describeVideo(source: InputVideoSource, params: VideoLoadParams?) -> String {
        var parts: [String] = []
        if let w = source.width, let h = source.height {
            parts.append("\(w)×\(h)")
        }
        let fpsFormatted = String(format: "%g", (source.fps * 100).rounded() / 100)
        parts.append("\(fpsFormatted) fps")
        if let params {
            let frames = estimateLoadedFrames(source: source, params: params)
            parts.append("≈\(frames) \(frames == 1 ? "frame" : "frames")")
        }
        return parts.joined(separator: " · ")
    }
}

// MARK: - Model Input Classification & Titles (Ports selectors/model/*)

struct NodeModelInputDescriptor: Equatable {
    let folders: [String]
    let title: String
    let searchNoun: String
    let isOptional: Bool
}

enum NodeModelHelpers {
    static let fileExtensions: Set<String> = ["safetensors", "ckpt", "pt", "pth", "bin", "gguf", "sft", "onnx", "pkl"]

    /// Strip only a known format. A period in a model version isn't an extension.
    static func displayStem(_ name: String) -> String {
        let file = name as NSString
        return fileExtensions.contains(file.pathExtension.lowercased()) ? file.deletingPathExtension : name
    }

    static let targetModelFolders: [String] = [
        "checkpoints",
        "loras",
        "vae",
        "diffusion_models",
        "text_encoders",
        "upscale_models",
        "controlnet",
        "clip_vision",
        "clip"
    ]

    private static let folderTitles: [String: String] = [
        "checkpoints": "Checkpoint",
        "loras": "LoRA",
        "diffusion_models": "Diffusion model",
        "unet": "Diffusion model",
        "text_encoders": "Text encoder",
        "clip": "Text encoder",
        "vae": "VAE",
        "upscale_models": "Upscale model",
        "clip_vision": "CLIP vision model",
        "controlnet": "ControlNet",
        "embeddings": "Embedding"
    ]

    static func pickerTitle(for folders: [String]) -> String {
        let folder = folders.first ?? ""
        if let known = folderTitles[folder] { return known }
        var words = folder.replacingOccurrences(of: "_", with: " ").replacingOccurrences(of: "-", with: " ").trimmingCharacters(in: .whitespaces)
        if words.hasSuffix("s") && words.count > 1 {
            words.removeLast()
        }
        guard let first = words.first else { return "Model" }
        return String(first).uppercased() + words.dropFirst()
    }

    static func searchNoun(for folders: [String]) -> String {
        switch folders.first ?? "" {
        case "checkpoints": return "checkpoints"
        case "loras": return "LoRAs"
        case "clip", "text_encoders": return "text encoders"
        case "vae": return "VAEs"
        case "unet", "diffusion_models": return "diffusion models"
        case "upscale_models": return "upscale models"
        case "clip_vision": return "CLIP vision models"
        case "controlnet": return "ControlNets"
        default: return "models"
        }
    }

    static func modelDescriptor(for node: WorkflowNode, key: String, schema: NodeInputSchema?) -> NodeModelInputDescriptor? {
        let cls = node.classType
        let lowerKey = key.lowercased()

        // Explicit loader mappings matching 1089 node types
        if cls == "CheckpointLoaderSimple" && key == "ckpt_name" {
            return makeDescriptor(folders: ["checkpoints"], optional: false)
        }
        if (cls == "UNETLoader" || cls == "DiffusionModelLoader") && (key == "unet_name" || key == "model_name") {
            return makeDescriptor(folders: ["diffusion_models", "unet"], optional: false)
        }
        if cls == "OptionalModelSelector" && (key == "unet_name" || key == "model_name") {
            return makeDescriptor(folders: ["diffusion_models", "unet"], optional: true)
        }
        if (cls == "LoraLoader" || cls == "LoraLoaderModelOnly") && key == "lora_name" {
            return makeDescriptor(folders: ["loras"], optional: false)
        }
        if cls == "VAELoader" && key == "vae_name" {
            return makeDescriptor(folders: ["vae"], optional: false)
        }
        if cls == "CLIPVisionLoader" && key == "clip_name" {
            return makeDescriptor(folders: ["clip_vision"], optional: false)
        }
        if ["CLIPLoader", "DualCLIPLoader", "TripleCLIPLoader", "QuadrupleCLIPLoader"].contains(cls),
           lowerKey.hasPrefix("clip_name") {
            return makeDescriptor(folders: ["text_encoders", "clip"], optional: false)
        }
        if cls == "MiniMaxH3AdaptiveLoader" || cls == "MiniMaxH3EasyLoader" {
            if lowerKey.contains("vae") { return makeDescriptor(folders: ["vae"], optional: lowerKey.contains("optional")) }
            if lowerKey.contains("lora") { return makeDescriptor(folders: ["loras"], optional: true) }
            if lowerKey.contains("clip") || lowerKey.contains("text") { return makeDescriptor(folders: ["text_encoders", "clip"], optional: false) }
            if lowerKey.contains("unet") || lowerKey.contains("model") || lowerKey.contains("dit") || lowerKey.contains("high") || lowerKey.contains("low") {
                return makeDescriptor(folders: ["diffusion_models", "unet"], optional: lowerKey.contains("optional") || cls == "MiniMaxH3EasyLoader")
            }
        }

        // Generic model key inference (for other custom loaders)
        switch lowerKey {
        case "ckpt_name", "checkpoint_name":
            return makeDescriptor(folders: ["checkpoints"], optional: false)
        case "lora_name":
            return makeDescriptor(folders: ["loras"], optional: false)
        case "vae_name":
            return makeDescriptor(folders: ["vae"], optional: false)
        case "unet_name":
            return makeDescriptor(folders: ["diffusion_models", "unet"], optional: false)
        case "clip_name", "clip_name1", "clip_name2", "clip_name3", "clip_name4", "text_encoder_name":
            return makeDescriptor(folders: ["text_encoders", "clip"], optional: false)
        case "control_net_name", "controlnet_name":
            return makeDescriptor(folders: ["controlnet"], optional: false)
        case "clip_vision_name":
            return makeDescriptor(folders: ["clip_vision"], optional: false)
        case "upscale_model", "upscale_model_name":
            return makeDescriptor(folders: ["upscale_models"], optional: false)
        case "model_name":
            if cls.lowercased().contains("controlnet") {
                return makeDescriptor(folders: ["controlnet"], optional: false)
            }
            if cls.lowercased().contains("upscale") {
                return makeDescriptor(folders: ["upscale_models"], optional: false)
            }
            if cls.lowercased().contains("loader") || (schema?.kind == .combo && (schema?.options.contains(where: { $0.contains(".safetensors") || $0.contains(".ckpt") || $0.contains(".gguf") || $0.contains(".pth") }) == true)) {
                return makeDescriptor(folders: ["diffusion_models", "checkpoints", "upscale_models"], optional: cls.lowercased().contains("optional"))
            }
            return nil
        default:
            return nil
        }
    }

    private static func makeDescriptor(folders: [String], optional: Bool) -> NodeModelInputDescriptor {
        NodeModelInputDescriptor(
            folders: folders,
            title: pickerTitle(for: folders),
            searchNoun: searchNoun(for: folders),
            isOptional: optional
        )
    }

    static func splitModelLabel(_ raw: String) -> (label: String, folderDescription: String?) {
        let stripped = raw.split(whereSeparator: { $0 == "?" || $0 == "#" }).first.map(String.init) ?? raw
        let parts = stripped.replacingOccurrences(of: "\\", with: "/")
            .split(separator: "/")
            .map(String.init)
            .filter { !$0.isEmpty }
        guard let last = parts.last else { return ("Model", nil) }
        let dirs = parts.dropLast()
        return (last, dirs.isEmpty ? nil : dirs.joined(separator: " / "))
    }

    static func isNoneModelValue(_ value: String) -> Bool {
        ["none", "None", "无", ""].contains(value)
    }

    /// Ports `isMissing` in `src/components/common/selectors/model/selector.tsx:137-142`.
    static func isMissingModel(
        value: String,
        options: [String],
        fromServer: Bool,
        isOptional: Bool
    ) -> Bool {
        guard fromServer, !value.isEmpty else { return false }
        if value == "None" { return false }
        if isOptional && isNoneModelValue(value) { return false }
        return !options.contains(value)
    }
}
