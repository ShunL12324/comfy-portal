import Foundation

/// Client-chosen ComfyUI prompt (job) ids.
///
/// Current ComfyUI only accepts a client-supplied `prompt_id` in the canonical lowercase hyphenated UUID
/// form (`comfy_execution/jobs.py`, `validate_job_id`: `str(uuid.UUID(value)) == value`) and answers
/// anything else with "prompt_id must be a valid UUID". Foundation's `UUID().uuidString` is uppercase, so
/// every id we send goes through here.
enum PortalPromptID {
    /// A new id in the form ComfyUI accepts.
    static func make() -> String {
        UUID().uuidString.lowercased()
    }

    /// The canonical spelling of `raw`, or nil when `raw` is not a UUID at all.
    static func canonical(_ raw: String?) -> String? {
        guard let raw, let uuid = UUID(uuidString: raw.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            return nil
        }
        return uuid.uuidString.lowercased()
    }

    /// True when ComfyUI would accept `raw` unchanged.
    static func isCanonical(_ raw: String) -> Bool {
        canonical(raw) == raw
    }
}
