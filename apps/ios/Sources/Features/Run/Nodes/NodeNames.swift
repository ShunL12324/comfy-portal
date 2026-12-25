import Foundation

/// Formatting affects only the visible caption. The picker IDs, stored values
/// and wire payload always keep the exact server spelling.
enum NodeChoiceName {
    static func display(_ choice: String, key: String) -> String {
        guard key == "sampler_name" || key == "scheduler", !choice.isEmpty else { return choice }
        switch choice {
        case "simple", "karras", "normal", "exponential", "linear", "euler", "heun", "adaptive", "beta":
            return choice.capitalized
        case "euler_ancestral": return "Euler ancestral"
        case "euler_cfg_pp": return "Euler CFG++"
        case "sgm_uniform": return "SGM uniform"
        case "ddim_uniform": return "DDIM uniform"
        case "ddim", "lcm", "lms", "ipndm": return choice.uppercased()
        default:
            guard choice.hasPrefix("dpmpp_") else { return choice }
            let names = ["2m": "2M", "2s": "2S", "3m": "3M", "sde": "SDE", "gpu": "GPU",
                         "ancestral": "ancestral", "cfg": "CFG", "pp": "++"]
            let words = choice.dropFirst(6).split(separator: "_").map(String.init)
            guard !words.isEmpty, words.allSatisfy({ names[$0] != nil }) else { return choice }
            let suffix = words.compactMap { names[$0] }.joined(separator: " ").replacingOccurrences(of: "CFG ++", with: "CFG++")
            return "DPM++ " + suffix
        }
    }
}

/// One input takes its name from the node title, also for VoiceOver and
/// precision entry. Keep distinct names whenever there are several controls.
struct NodeFieldCaption: Equatable {
    let name: String
    let showsLabel: Bool

    init(title: String, field: String, count: Int, isPrimaryText: Bool = false) {
        let label = field.trimmingCharacters(in: .whitespacesAndNewlines)
        let generic = ["text", "string", "value", "prompt"].contains(label.lowercased())
        let repeatsTitle = title.localizedCaseInsensitiveCompare(label) == .orderedSame
        let useTitle = !title.isEmpty && (count == 1 || repeatsTitle || (isPrimaryText && generic))
        name = useTitle ? title : label
        showsLabel = !useTitle
    }
}
