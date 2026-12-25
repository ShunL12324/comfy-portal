import Foundation

/// A small workflow to begin with.
struct StarterTemplate: Identifiable {
    let id: String
    let title: String
    let subtitle: String
    let kind: PortalCoverKind
    let json: String

    var nodeCount: Int { json.components(separatedBy: "\"class_type\"").count - 1 }

    static let all = [
        StarterTemplate(
            id: "tpl-txt2img",
            title: "Text to Image",
            subtitle: "Generate an image from a prompt.",
            kind: .textToImage,
            json: """
            {
              "1": {"class_type": "CheckpointLoaderSimple", "_meta": {"title": "Load Checkpoint"}, "inputs": {"ckpt_name": "sd_xl_base_1.0.safetensors"}},
              "2": {"class_type": "CLIPTextEncode", "_meta": {"title": "Positive Prompt"}, "inputs": {"text": "cinematic studio portrait, soft rim light, crisp detail", "clip": ["1", 1]}},
              "3": {"class_type": "CLIPTextEncode", "_meta": {"title": "Negative Prompt"}, "inputs": {"text": "blurry, watermark, low quality", "clip": ["1", 1]}},
              "4": {"class_type": "EmptyLatentImage", "_meta": {"title": "Empty Latent Image"}, "inputs": {"width": 1024, "height": 1024, "batch_size": 1}},
              "5": {"class_type": "KSampler", "_meta": {"title": "KSampler"}, "inputs": {"seed": 48291042, "steps": 24, "cfg": 6.5, "sampler_name": "dpmpp_2m", "scheduler": "karras", "denoise": 1.0, "model": ["1", 0], "positive": ["2", 0], "negative": ["3", 0], "latent_image": ["4", 0]}},
              "6": {"class_type": "VAEDecode", "_meta": {"title": "VAE Decode"}, "inputs": {"samples": ["5", 0], "vae": ["1", 2]}},
              "7": {"class_type": "SaveImage", "_meta": {"title": "Save Image"}, "inputs": {"filename_prefix": "ComfyPortal", "images": ["6", 0]}}
            }
            """
        ),
        StarterTemplate(
            id: "tpl-img2img",
            title: "Image to Image",
            subtitle: "Rework an image with a prompt.",
            kind: .imageToImage,
            json: """
            {
              "1": {"class_type": "CheckpointLoaderSimple", "_meta": {"title": "Load Checkpoint"}, "inputs": {"ckpt_name": "sd_xl_base_1.0.safetensors"}},
              "2": {"class_type": "LoadImage", "_meta": {"title": "Reference Image"}, "inputs": {"image": "example.png", "upload": "image"}},
              "3": {"class_type": "VAEEncode", "_meta": {"title": "VAE Encode"}, "inputs": {"pixels": ["2", 0], "vae": ["1", 2]}},
              "4": {"class_type": "CLIPTextEncode", "_meta": {"title": "Positive Prompt"}, "inputs": {"text": "refined lighting, film grain, natural texture", "clip": ["1", 1]}},
              "5": {"class_type": "CLIPTextEncode", "_meta": {"title": "Negative Prompt"}, "inputs": {"text": "blurry, distorted, low quality", "clip": ["1", 1]}},
              "6": {"class_type": "KSampler", "_meta": {"title": "KSampler"}, "inputs": {"seed": 19402811, "steps": 20, "cfg": 6.0, "sampler_name": "euler", "scheduler": "normal", "denoise": 0.65, "model": ["1", 0], "positive": ["4", 0], "negative": ["5", 0], "latent_image": ["3", 0]}},
              "7": {"class_type": "VAEDecode", "_meta": {"title": "VAE Decode"}, "inputs": {"samples": ["6", 0], "vae": ["1", 2]}},
              "8": {"class_type": "SaveImage", "_meta": {"title": "Save Image"}, "inputs": {"filename_prefix": "ComfyPortal_Img2Img", "images": ["7", 0]}}
            }
            """
        ),
        StarterTemplate(
            id: "tpl-upscale",
            title: "4× Upscale",
            subtitle: "Enlarge an image with an upscale model.",
            kind: .upscale,
            json: """
            {
              "1": {"class_type": "LoadImage", "_meta": {"title": "Source Image"}, "inputs": {"image": "example.png", "upload": "image"}},
              "2": {"class_type": "UpscaleModelLoader", "_meta": {"title": "Load Upscale Model"}, "inputs": {"model_name": "4x-UltraSharp.pth"}},
              "3": {"class_type": "ImageUpscaleWithModel", "_meta": {"title": "Upscale Image"}, "inputs": {"upscale_model": ["2", 0], "image": ["1", 0]}},
              "4": {"class_type": "SaveImage", "_meta": {"title": "Save Image"}, "inputs": {"filename_prefix": "ComfyPortal_Upscale", "images": ["3", 0]}}
            }
            """
        )
    ]
}

// MARK: - Models the server has

extension StarterTemplate {
    /// Points each model input at a file this server has. One that is installed stays, and so does every value
    /// when the server lists nothing to use instead: the Run page then says it isn't installed.
    static func usingInstalledModels(
        _ document: WorkflowDocument, schemas: [String: [String: NodeInputSchema]]
    ) -> WorkflowDocument {
        var document = document
        for change in replacements(in: document, addedAs: document, schemas: schemas) {
            document.nodes[change.node]?.inputs[change.key] = change.value
        }
        return document
    }

    /// Only what still is as it was added changes. A Stable Diffusion 1.5 model brings its own size along: at
    /// 1024 it repeats and bends its subject.
    static func replacements(
        in document: WorkflowDocument, addedAs added: WorkflowDocument, schemas: [String: [String: NodeInputSchema]]
    ) -> [(node: String, key: String, value: NodeValue)] {
        let models = document.nodes.flatMap { id, node in
            node.inputs.compactMap { key, value -> (node: String, key: String, file: String)? in
                guard case .string(let wanted) = value, added.nodes[id]?.inputs[key] == value,
                      let schema = schemas[node.classType]?[key],
                      NodeModelHelpers.modelDescriptor(for: node, key: key, schema: schema) != nil,
                      !schema.options.contains(wanted), let file = bestModel(in: schema.options, insteadOf: wanted)
                else { return nil }
                return (id, key, file)
            }
        }
        var changes = models.map { (node: $0.node, key: $0.key, value: NodeValue.string($0.file)) }
        if models.contains(where: { isStableDiffusion15($0.file) }) {
            for (id, node) in document.nodes where node.classType == "EmptyLatentImage" {
                guard node.inputs["width"] == .int(1024), node.inputs["height"] == .int(1024) else { continue }
                changes += ["width", "height"].map { (node: id, key: $0, value: .int(512)) }
            }
        }
        return changes
    }

    /// Goes by the file's name, so only a plain one counts: `v1-5-pruned`, `sd15`, `SD1.5/…`. A bare "v1.5" is
    /// often the version of something else.
    static func isStableDiffusion15(_ file: String) -> Bool {
        let name = file.lowercased()
        guard !["xl", "refiner"].contains(where: name.contains) else { return false }
        let plain = #"(?<![a-z0-9])(sd|stable[ _-]?diffusion)[ _-]?v?1[._-]?5(?![0-9])|(^|[/\\])v1-5(?![0-9])"#
        return name.range(of: plain, options: .regularExpression) != nil
    }

    /// The first file of the same family (SDXL, 4×), then the first one made for ordinary use, then the first.
    private static func bestModel(in options: [String], insteadOf wanted: String) -> String? {
        let files = options.filter { NodeModelHelpers.fileExtensions.contains(($0 as NSString).pathExtension.lowercased()) }
        let ordinary = files.filter { file in
            !["refiner", "inpaint", "svd"].contains { file.localizedCaseInsensitiveContains($0) }
        }
        let family = ["xl", "4x"].first { wanted.localizedCaseInsensitiveContains($0) }
        return family.flatMap { family in ordinary.first { $0.localizedCaseInsensitiveContains(family) } }
            ?? ordinary.first ?? files.first
    }
}

extension AppStore {
    /// What the server's nodes accept, or at least the loaders of `document`. A server that is offline or slow to
    /// answer gives nothing: adding a template doesn't depend on it.
    func nodeInputs(
        of connection: ServerConnection?, for document: WorkflowDocument? = nil, patience: Duration = .seconds(8)
    ) async -> [String: [String: NodeInputSchema]] {
        guard let connection else { return [:] }
        if let known = objectInfoByConnection[connection.id] { return known }
        guard connection.online else { return [:] }
        var answer: [String: [String: NodeInputSchema]]?
        let load = Task { answer = await loadInputs(of: connection, for: document) }
        defer { load.cancel() }
        let deadline = ContinuousClock.now + patience
        while answer == nil, ContinuousClock.now < deadline, !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(50))
        }
        return answer ?? [:]
    }

    /// The model folders of a workflow are a few names. What all nodes accept is megabytes and keeps a busy server
    /// from everything else, so that is only asked of a server that doesn't list its folders.
    private func loadInputs(of connection: ServerConnection, for document: WorkflowDocument?) async -> [String: [String: NodeInputSchema]] {
        if let document, let files = await modelFiles(on: connection, for: document) { return files }
        await loadObjectInfo(for: connection)
        return objectInfoByConnection[connection.id] ?? [:]
    }

    /// The files that each loader of a workflow can open. Nil when the server doesn't list one of the folders.
    private func modelFiles(on connection: ServerConnection, for document: WorkflowDocument) async -> [String: [String: NodeInputSchema]]? {
        let token = token(for: connection)
        var schemas: [String: [String: NodeInputSchema]] = [:], folders: [String: [String]] = [:]
        for node in document.nodes.values {
            for (key, value) in node.inputs {
                guard case .string = value,
                      let folder = NodeModelHelpers.modelDescriptor(for: node, key: key, schema: nil)?.folders.first else { continue }
                if folders[folder] == nil {
                    folders[folder] = try? await comfyClient.listModelNames(connection: connection, token: token, folder: folder, from: ["/models"])
                }
                guard let files = folders[folder] else { return nil }
                schemas[node.classType, default: [:]][key] = NodeInputSchema(name: key, kind: .combo, options: files)
            }
        }
        return schemas.isEmpty ? nil : schemas
    }

    /// The server was too busy to list its models when this template was added. They are filled in once it
    /// does, unless the user has chosen one by then.
    @discardableResult
    func fillTemplateModelsLater(_ workflowID: String, pause: Duration = .seconds(3), tries: Int = 40) -> Task<Void, Never> {
        let added = workflow(by: workflowID)
        return Task { [weak self] in
            for _ in 0..<tries {
                guard let self, let added, workflow(by: workflowID) != nil,
                      let connection = connection(for: workspaces.first(where: { $0.id == added.workspaceId })) else { return }
                let schemas = await loadInputs(of: connection, for: added)
                if !schemas.isEmpty {
                    guard let current = workflow(by: workflowID) else { return }
                    for change in StarterTemplate.replacements(in: current, addedAs: added, schemas: schemas) {
                        updateNodeInput(workflowId: workflowID, nodeId: change.node, inputKey: change.key, value: change.value)
                    }
                    return
                }
                try? await Task.sleep(for: pause)
            }
        }
    }
}
