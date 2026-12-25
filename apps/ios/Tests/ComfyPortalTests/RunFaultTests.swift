import XCTest
@testable import ComfyPortal

/// The answers are those of ComfyUI's own `validate_prompt` and `execution_error`.
@MainActor
final class RunFaultTests: XCTestCase {
    private func workflow() throws -> WorkflowDocument {
        let json = """
        {"4":{"class_type":"CheckpointLoaderSimple","_meta":{"title":"Base model"},"inputs":{"ckpt_name":"gone.safetensors"}},
         "3":{"class_type":"KSampler","_meta":{"title":"Sampler"},"inputs":{"steps":20,"cfg":8,"sampler_name":"odd","model":["4",0]}},
         "5":{"class_type":"EmptyLatentImage","_meta":{"title":"Canvas"},"inputs":{"width":512,"height":512,"batch_size":1}},
         "10":{"class_type":"LoadImage","_meta":{"title":"Source"},"inputs":{"image":"photo.png"}}}
        """
        return try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: "w", defaultTitle: "Test")
    }

    private func refusal(_ node: String, _ fault: String) throws -> ComfyRunFault {
        let json = """
        {"error":{"type":"prompt_outputs_failed_validation","message":"Prompt outputs failed validation","details":"","extra_info":{}},
         "node_errors":{"\(node)":{"errors":[\(fault)],"dependent_outputs":["9"],"class_type":"X"}}}
        """
        return try XCTUnwrap(ComfyRunFault(refusal: Data(json.utf8)))
    }

    func testAMissingModelIsNamedWithItsNode() throws {
        let fault = try refusal("4", """
        {"type":"value_not_in_list","message":"Value not in list","details":"ckpt_name: 'gone.safetensors' not in ['a.safetensors']",
         "extra_info":{"input_name":"ckpt_name","received_value":"gone.safetensors"}}
        """)
        let found = AppStore.diagnoseFailure(fault, workflow: try workflow())
        XCTAssertEqual(found.kind, .missingModel)
        XCTAssertEqual(found.nodeId, "4")
        XCTAssertEqual(found.fieldName, "ckpt_name")
    }

    func testAnotherMissingChoiceIsNotCalledAModel() throws {
        let fault = try refusal("3", """
        {"type":"value_not_in_list","message":"Value not in list","details":"sampler_name: 'odd' not in ['euler']",
         "extra_info":{"input_name":"sampler_name","received_value":"odd"}}
        """)
        let found = AppStore.diagnoseFailure(fault, workflow: try workflow())
        XCTAssertEqual(found.kind, .generic)
        XCTAssertEqual(found.nodeId, "3")
        XCTAssertEqual(found.suggestion, "“odd” is not on this server. Choose another one.")
    }

    func testTheReasonStandsWithoutTheInputInFront() throws {
        let fault = try refusal("10", """
        {"type":"custom_validation_failed","message":"Custom validation failed for node",
         "details":"image - Invalid image file: photo.png","extra_info":{"input_name":"image","received_value":"photo.png"}}
        """)
        XCTAssertEqual(fault.nodeId, "10")
        XCTAssertEqual(fault.message, "Custom validation failed for node: Invalid image file: photo.png")
    }

    func testAValueOutOfRangeAndAMissingInputAreExplained() throws {
        let small = try refusal("3", #"{"type":"value_smaller_than_min","message":"Value 0 smaller than min of 1","details":"steps","extra_info":{"input_name":"steps"}}"#)
        XCTAssertEqual(small.message, "Value 0 smaller than min of 1.")
        let missing = try refusal("3", #"{"type":"required_input_missing","message":"Required input is missing","details":"positive","extra_info":{"input_name":"positive"}}"#)
        XCTAssertEqual(missing.input, "positive")
        XCTAssertTrue(missing.message.hasPrefix("This input is missing"))
    }

    func testASecretIsNeverRepeated() throws {
        let fault = try refusal("3", #"{"type":"value_not_in_list","message":"Value not in list","details":"","extra_info":{"input_name":"api_key","received_value":"abc123"}}"#)
        XCTAssertFalse(fault.message.contains("abc123"))
    }

    func testAnUnknownNodeTypePointsAtTheNode() throws {
        let json = #"{"error":{"type":"missing_node_type","message":"Node 'Foo' not found. The custom node may not be installed.","details":"Node ID '#3'","extra_info":{"node_id":"3","class_type":"Foo"}},"node_errors":{}}"#
        let fault = try XCTUnwrap(ComfyRunFault(refusal: Data(json.utf8)))
        XCTAssertEqual(fault.nodeId, "3")
        XCTAssertTrue(fault.message.contains("custom node may not be installed"))
        XCTAssertNil(ComfyRunFault(refusal: Data("<html>".utf8)))
    }

    func testAFailureWhileRunningKeepsItsNode() throws {
        let entry: [String: Any] = ["status": ["status_str": "error", "messages": [
            ["execution_start", ["prompt_id": "p"]],
            ["execution_error", ["node_id": "3", "node_type": "KSampler", "exception_type": "RuntimeError",
                                 "exception_message": "Expected all tensors on the same device, cuda:0 and cpu, in zoom room"]]
        ]], "outputs": [:]]
        guard case .error(let fault) = ComfyAPIClient.classifyHistoryEntry(entry) else { return XCTFail("no error") }
        let found = AppStore.diagnoseFailure(fault, workflow: try workflow())
        XCTAssertEqual(found.kind, .generic, "cuda, zoom and room are not a lack of memory")
        XCTAssertEqual(found.nodeId, "3")
    }

    func testMemoryIsRecognisedByTypeAndByWords() throws {
        let typed = ComfyRunFault(execution: ["node_id": "3", "exception_type": "torch.OutOfMemoryError", "exception_message": "Allocation failed"])
        XCTAssertEqual(AppStore.diagnoseFailure(typed, workflow: try workflow()).kind, .outOfMemory)
        XCTAssertEqual(AppStore.diagnoseFailure(typed, workflow: try workflow()).nodeId, "5")
        for words in ["CUDA out of memory.", "Allocation on device 0 would exceed allowed memory", "process killed: OOM"] {
            XCTAssertEqual(AppStore.diagnoseFailure(errorText: words, workflow: try workflow()).kind, .outOfMemory, words)
        }
    }
}
