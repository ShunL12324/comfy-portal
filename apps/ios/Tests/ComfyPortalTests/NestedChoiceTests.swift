import XCTest
@testable import ComfyPortal

/// SaveVideo of ComfyUI 0.43: the format brings a codec, the codec an encoding, the encoding a quality.
final class NestedChoiceTests: XCTestCase {
    private func schemas() throws -> [String: NodeInputSchema] {
        func combo(_ options: String) -> String { #"["COMFY_DYNAMICCOMBO_V3",{"options":[\#(options)]}]"# }
        func option(_ key: String, _ inputs: String = "") -> String { #"{"key":"\#(key)","inputs":{"required":{\#(inputs)}}}"# }
        let quality = #""crf":["FLOAT",{"default":18.0,"min":0.0,"max":51.0,"step":1.0}]"#
        let encoding = #""encoding":"# + combo([option("auto"), option("re-encode", quality)].joined(separator: ","))
        let mp4 = #""codec":"# + combo([option("auto"), option("h264", encoding)].joined(separator: ","))
        let webm = #""codec":"# + combo([option("auto"), option("av1", encoding)].joined(separator: ","))
        let json = #"{"SaveVideo":{"input":{"required":{"format":\#(combo([option("mp4", mp4), option("webm", webm)].joined(separator: ",")))}},"output":[]}}"#
        return try XCTUnwrap(ComfyWorkflowParser.parseObjectInfo(Data(json.utf8))["SaveVideo"])
    }

    func testEveryLevelIsKnownAndFollowsTheOneAbove() throws {
        let schemas = try schemas()
        var inputs: [String: NodeValue] = ["format": .string("mp4"), "format.codec": .string("auto")]
        func choose(_ value: String, for key: String) {
            PortalDynamicInputs.select(value, for: key, classType: "SaveVideo", schemas: schemas, inputs: &inputs)
        }
        choose("h264", for: "format.codec")
        XCTAssertEqual(inputs["format.codec.encoding"], .string("auto"))
        choose("re-encode", for: "format.codec.encoding")
        XCTAssertEqual(inputs["format.codec.encoding.crf"]?.doubleValue, 18)
        let quality = PortalDynamicInputs.resolveInputSpec(classSchemas: schemas, key: "format.codec.encoding.crf", inputs: inputs)
        XCTAssertEqual(quality?.max, 51)

        choose("mp4", for: "format")
        XCTAssertEqual(inputs["format.codec.encoding.crf"]?.doubleValue, 18, "The same choice again changes nothing")
        choose("webm", for: "format")
        XCTAssertEqual(inputs, ["format": .string("webm"), "format.codec": .string("auto")], "Nothing of the old codec is left behind")
    }
}
