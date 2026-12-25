import XCTest
@testable import ComfyPortal

/// What the conversation shows of the agent's work.
@MainActor
final class ComfyPortalConversationTests: XCTestCase {
    // MARK: Words

    private func kinds(_ change: AgentWordChange) -> [AgentWordChange.Kind] { change.pieces.map(\.kind) }

    private func text(_ pieces: [AgentWordChange.Piece], without kind: AgentWordChange.Kind) -> String {
        pieces.filter { $0.kind != kind }.map(\.text).joined()
    }

    func testChangedWordsAreFoundInsideALongPrompt() {
        let old = "a quiet harbour at dawn, soft light, film grain"
        let more = AgentWordChange(from: old, to: old + ", long shadows")
        XCTAssertEqual(kinds(more), [.same, .added])
        XCTAssertEqual(more.pieces.last?.text, ", long shadows")

        let other = AgentWordChange(from: old, to: old.replacingOccurrences(of: "soft light", with: "hard light"))
        XCTAssertEqual(kinds(other), [.same, .removed, .added, .same])
        XCTAssertEqual(other.pieces[1].text, "soft ")
        XCTAssertEqual(other.pieces[2].text, "hard ")

        XCTAssertEqual(kinds(AgentWordChange(from: old, to: old)), [.same])
        XCTAssertEqual(kinds(AgentWordChange(from: "", to: old)), [.added])
        XCTAssertEqual(kinds(AgentWordChange(from: old, to: "")), [.removed])
    }

    func testEveryComparisonGivesBothTextsBack() {
        let texts = [
            "", "one", "a quiet harbour at dawn", "a loud harbour, at dusk (rain:1.2), 35mm", "清晨的海港，柔光", "黄昏的海港，硬光，胶片颗粒",
            "line one\nline two\n", "line one\n\nline 2", String(repeating: "word ", count: 700)
        ]
        for old in texts {
            for new in texts {
                let change = AgentWordChange(from: old, to: new)
                XCTAssertEqual(text(change.pieces, without: .added), old)
                XCTAssertEqual(text(change.pieces, without: .removed), new)
            }
        }
        XCTAssertEqual(AgentWordChange.words("(rain:1.2), 雨 now"), ["(", "rain", ":", "1.2", ")", ", ", "雨 ", "now"])
    }

    func testAnExcerptKeepsAFewWordsAroundAChange() throws {
        let words = (1...60).map { "w\($0)" }
        var next = words
        next[30] = "new"
        let change = AgentWordChange(from: words.joined(separator: " "), to: next.joined(separator: " "))
        let short = change.excerpt
        XCTAssertEqual(short.map(\.kind), [.same, .removed, .added, .same])
        XCTAssertEqual(short.first?.text, "…w24 w25 w26 w27 w28 w29 w30 ")
        XCTAssertEqual(short.last?.text, "w32 w33 w34 w35 w36 w37 w38 … ".trimmingCharacters(in: .whitespaces) + " ")
        let brief = AgentWordChange(from: "a red boat", to: "a blue boat")
        XCTAssertEqual(brief.excerpt, brief.pieces)
    }

    // MARK: Change cards

    func testChangeLinesTakeTheNamesOfTheirControls() throws {
        let json = """
        {
          "3": {"class_type": "KSampler", "_meta": {"title": "KSampler"}, "inputs": {"steps": 20, "cfg": 8, "sampler_name": "euler", "seed": 7}},
          "4": {"class_type": "KSampler", "_meta": {"title": "Refine"}, "inputs": {"steps": 10, "cfg": 5, "sampler_name": "euler", "seed": 7}},
          "6": {"class_type": "CLIPTextEncode", "_meta": {"title": "Prompt"}, "inputs": {"text": "a quiet harbour at dawn, soft light, film grain"}},
          "8": {"class_type": "LoraLoader", "_meta": {"title": "LoRA"}, "inputs": {"lora_name": "styles/ink.safetensors", "strength_model": 1, "strength_clip": 1}}
        }
        """
        let workflow = try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "w", defaultTitle: "Study")
        func change(_ node: String, _ key: String, _ before: NodeValue, _ after: NodeValue) -> AgentEditChange {
            AgentEditChange(nodeId: node, nodeTitle: "Old title", inputKey: key, before: before, after: after)
        }
        var proposal = AgentEditProposal(workflowId: workflow.id, workspaceId: "w", changes: [
            change("3", "steps", .int(20), .int(28)), change("4", "steps", .int(10), .int(12)),
            change("3", "cfg", .double(8), .double(6.5)), change("3", "sampler_name", .string("euler"), .string("dpmpp_2m")),
            change("6", "text", .string("a quiet harbour at dawn, soft light, film grain"), .string("a quiet harbour at dawn, hard light, film grain")),
            change("8", "lora_name", .string("styles/ink.safetensors"), .string("styles/wash.safetensors"))
        ], resolution: .applied)
        proposal.toggles = [AgentEditToggle(nodeId: "8", nodeTitle: "LoRA", kind: .bypass, before: true, after: false)]
        let lines = AgentChangeLine.all(proposal, workflow: workflow, schemas: [:])
        XCTAssertEqual(lines.count, 7)
        XCTAssertEqual(Set(lines.map(\.label)).count, 7, "Two controls never share a name: \(lines.map(\.label))")
        let steps = lines.filter { $0.label.hasSuffix("Steps") }
        XCTAssertEqual(steps.map(\.change), [.value(from: "20", to: "28"), .value(from: "10", to: "12")])
        XCTAssertTrue(steps[1].label.hasPrefix("Refine"))
        XCTAssertTrue(lines.contains { $0.change == .value(from: "8", to: "6.5") })
        XCTAssertTrue(lines.contains { $0.change == .value(from: "Euler", to: "DPM++ 2M") })
        XCTAssertTrue(lines.contains { $0.change == .value(from: "ink", to: "wash") })
        XCTAssertTrue(lines.contains { $0.change == .value(from: "On", to: "Off") })
        XCTAssertTrue(lines.contains { if case .text = $0.change { true } else { false } })
    }

    // MARK: Results of a tool

    private func output(_ tool: String, _ lines: [String]) -> AgentToolOutput {
        AgentToolOutput(request: AgentToolRequest(
            kind: .portal, title: "Server models", detail: "Studio", workspaceId: "w", resolution: .applied,
            resultText: lines.joined(separator: "\n"), toolName: tool
        ))
    }

    func testReceiptsBecomeRowsToRead() {
        let folder = output("server_models", ["loras · 2", "styles/ink.safetensors", "wash.safetensors"])
        XCTAssertEqual(folder.rows, [.model(folder: "loras", name: "styles/ink.safetensors"), .model(folder: "loras", name: "wash.safetensors")])
        XCTAssertEqual(folder.title, "Server models · loras")
        XCTAssertEqual(folder.countLabel, "2")
        XCTAssertEqual(folder.matches("INK"), [0])

        let folders = output("server_models", ["checkpoints · 12", "loras · 30"])
        XCTAssertEqual(folders.rows, [.pair(name: "checkpoints", value: "12"), .pair(name: "loras", value: "30")])

        let found = output("server_models", ["loras · ink.safetensors", "vae · ink_vae.pt"])
        XCTAssertEqual(found.rows, [.model(folder: "loras", name: "ink.safetensors"), .model(folder: "vae", name: "ink_vae.pt")])

        let said = output("queue_inspect", ["Study · a very long remark that is no value at all", "One · two · three"])
        XCTAssertEqual(said.rows, [.text("Study · a very long remark that is no value at all"), .text("One · two · three")])
        XCTAssertNil(output("server_status", ["Everything is fine"]).countLabel)
    }

    // MARK: Rows of the conversation

    private func message(_ id: String, user: Bool = false, _ text: String = "", tool: ProposalResolution? = nil, failed: Bool = false) -> AgentMessage {
        AgentMessage(
            id: id, isUser: user, text: text, attachments: [],
            toolRequest: tool.map {
                AgentToolRequest(
                    kind: .portal, title: "Read", detail: "Studio", workspaceId: "w", resolution: $0, toolName: "queue_inspect", failed: failed ? true : nil
                )
            },
            toolExchange: tool == nil ? nil : AgentToolExchange(
                turnID: UUID(), configurationID: "c", format: .chatCompletions, endpoint: "", model: "",
                call: AgentToolCall(id: id, name: "queue_inspect", arguments: "{}")
            ),
            isError: false, createdAt: Date()
        )
    }

    func testStepsInARowAreOneLineAndEverythingElseStaysAlone() {
        let messages = [
            message("q", user: true, "Hello"), message("1", tool: .applied), message("2", tool: .applied), message("3", tool: .applied),
            message("4", tool: .applied, failed: true), message("5", tool: .applied), message("6", tool: .pending), message("a", "Done")
        ]
        let items = AgentTranscriptItem.list(messages, working: [])
        XCTAssertEqual(items.map { $0.messages.map(\.id) }, [["q"], ["1", "2", "3"], ["4"], ["5"], ["6"], ["a"]])
        XCTAssertEqual(items.first?.space, 0)
        XCTAssertEqual(items.map(\.id), ["q", "1", "4", "5", "6", "a"])
        // One that still works is not folded away.
        XCTAssertEqual(AgentTranscriptItem.list(messages, working: ["2"]).map { $0.messages.count }, [1, 1, 1, 1, 1, 1, 1, 1])
    }
}
