import Foundation

/// What a workflow does, as far as its node classes tell.
enum PortalCoverKind: String, CaseIterable, Sendable {
    case textToImage
    case imageToImage
    case video
    case audio
    case upscale
    case unknown

    /// Reads node class names only (cheap, no schema).
    static func infer(classTypes: [String]) -> PortalCoverKind {
        let names = classTypes.map { $0.lowercased() }
        func has(_ needles: [String]) -> Bool {
            names.contains { name in needles.contains { name.contains($0) } }
        }
        if has(["audio", "stableaudio", "acestep", "ace_step", "tts", "speech"]) { return .audio }
        if has(["video", "vhs_", "animatediff", "wanvideo", "wan_", "hunyuanvideo", "ltxv", "cogvideo", "mochi", "svd_img2vid", "imagetovideo"]) {
            return .video
        }
        let samples = has(["ksampler", "samplercustom", "sampler"])
        if has(["upscale", "esrgan", "ultimatesd", "supir", "realesr"]) && !has(["emptylatentimage"]) {
            return .upscale
        }
        if has(["loadimage", "vaeencode", "inpaint", "controlnetapply", "ipadapter"]) && samples {
            return .imageToImage
        }
        if samples || has(["emptylatentimage", "emptysd3latentimage", "fluxguidance"]) {
            return .textToImage
        }
        return .unknown
    }
}

extension PortalCoverKind {
    private static let cache = NSCache<NSString, NSString>()

    /// Kind of a workflow from its node classes (memoised per workflow id and node count).
    static func infer(_ workflow: WorkflowDocument) -> PortalCoverKind {
        let key = "\(workflow.id)#\(workflow.nodes.count)" as NSString
        if let hit = cache.object(forKey: key), let kind = PortalCoverKind(rawValue: hit as String) {
            return kind
        }
        let kind = infer(classTypes: workflow.nodes.values.map(\.classType))
        cache.setObject(kind.rawValue as NSString, forKey: key)
        return kind
    }
}
