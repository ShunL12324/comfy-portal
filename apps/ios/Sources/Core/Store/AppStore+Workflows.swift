import Foundation
import SwiftUI
import UIKit

extension AppStore {
    // MARK: - Workflows & Run Sessions

    @discardableResult
    func importWorkflow(data: Data, title: String, source: WorkflowSource = .imported) throws -> WorkflowDocument {
        guard let wsId = activeWorkspaceId else {
            throw WorkflowParseError.unsupportedFormat("Add a server first.")
        }
        let doc = try ComfyWorkflowParser.parse(data: data, workspaceId: wsId, defaultTitle: title, source: source)
        workflows.insert(doc, at: 0)
        if let wsIdx = workspaces.firstIndex(where: { $0.id == wsId }) {
            workspaces[wsIdx].recentWorkflowId = doc.id
        }
        recordWorkflowHistory(doc)
        saveToDisk()
        showToast("Added \(doc.title)")
        return doc
    }

    func openWorkflow(_ workflowId: String) {
        guard let wf = workflow(by: workflowId) else { return }
        activeRunSession = RunSessionDraft(
            id: wf.id,
            workspaceId: wf.workspaceId,
            sourceWorkflowId: wf.id,
            sourceWorkId: nil,
            document: wf
        )
    }

    func markWorkflowAsRecentlyOpened(_ workflowId: String) {
        guard let wf = workflow(by: workflowId),
              let wsIdx = workspaces.firstIndex(where: { $0.id == wf.workspaceId }) else { return }
        if workspaces[wsIdx].recentWorkflowId != workflowId {
            workspaces[wsIdx].recentWorkflowId = workflowId
            saveToDisk()
        }
    }

    func closeRunSession() {
        if let session = activeRunSession, !session.isSnapshotDraft,
           let wsIdx = workspaces.firstIndex(where: { $0.id == session.workspaceId }) {
            // Ensure Home's "Last opened" order is updated even if closed without flight.
            if workspaces[wsIdx].recentWorkflowId != session.sourceWorkflowId {
                workspaces[wsIdx].recentWorkflowId = session.sourceWorkflowId
                saveToDisk()
            }
        }
        activeRunSession = nil
    }

    func toggleWorkflowFavorite(_ workflowId: String) {
        guard let idx = workflows.firstIndex(where: { $0.id == workflowId }) else { return }
        workflows[idx].isFavorite.toggle()
        if workflows[idx].isFavorite {
            let maxOrder = workflows.filter { $0.workspaceId == workflows[idx].workspaceId }.map(\.pinOrder).max() ?? 0
            workflows[idx].pinOrder = maxOrder + 1
        }
        saveToDisk()
    }

    func toggleWorkflowHidden(_ workflowId: String) {
        guard let idx = workflows.firstIndex(where: { $0.id == workflowId }) else { return }
        workflows[idx].isHidden.toggle()
        if workflows[idx].source == .server, let filename = workflows[idx].serverSync?.filename {
            let wsId = workflows[idx].workspaceId
            if workflows[idx].isHidden {
                recordHiddenServerFilename(filename, inWorkspaceId: wsId)
            } else {
                hiddenServerWorkflows[wsId] = (hiddenServerWorkflows[wsId] ?? []).filter { $0 != filename }
            }
        }
        saveToDisk()
    }

    func deleteWorkflow(_ workflowId: String) {
        guard let index = workflows.firstIndex(where: { $0.id == workflowId }) else { return }
        let wf = workflows[index]
        let hiddenFiles = hiddenServerWorkflows[wf.workspaceId]
        let history = workflowHistory
        let wasRecent = workspaces.contains { $0.id == wf.workspaceId && $0.recentWorkflowId == workflowId }
        if wf.source == .server, let filename = wf.serverSync?.filename {
            recordHiddenServerFilename(filename, inWorkspaceId: wf.workspaceId)
        }
        recordWorkflowHistory(wf)
        workflows.remove(at: index)
        if activeRunSession?.sourceWorkflowId == workflowId && activeRunSession?.isSnapshotDraft == false {
            activeRunSession = nil
        }
        if wasRecent, let wsIdx = workspaces.firstIndex(where: { $0.id == wf.workspaceId }) {
            workspaces[wsIdx].recentWorkflowId = workflows(in: wf.workspaceId).first?.id
        }
        saveToDisk()
        showToast("Deleted “\(wf.title)”", undo: { [weak self] in
            self?.undoDeleteWorkflow(wf, at: index, hiddenFiles: hiddenFiles, history: history, wasRecent: wasRecent)
        })
    }

    private func undoDeleteWorkflow(
        _ wf: WorkflowDocument, at index: Int, hiddenFiles: [String]?, history: [WorkflowHistoryRecord], wasRecent: Bool
    ) {
        guard workspaces.contains(where: { $0.id == wf.workspaceId }), workflow(by: wf.id) == nil else { return }
        workflows.insert(wf, at: min(index, workflows.count))
        if let filename = wf.serverSync?.filename, hiddenFiles?.contains(filename) != true {
            hiddenServerWorkflows[wf.workspaceId]?.removeAll { $0 == filename }
        }
        // The deletion replaced this workflow's record. Anything saved since then stays.
        workflowHistory.removeAll { $0.workflow.id == wf.id }
        workflowHistory.append(contentsOf: history.filter { $0.workflow.id == wf.id })
        workflowHistory.sort { $0.savedAt > $1.savedAt }
        if wasRecent, let wsIdx = workspaces.firstIndex(where: { $0.id == wf.workspaceId }) {
            workspaces[wsIdx].recentWorkflowId = wf.id
        }
        saveToDisk()
    }

    /// Hides a workflow from the list and offers to take it back.
    func hideWorkflow(_ workflowId: String) {
        guard let wf = workflow(by: workflowId), !wf.isHidden else { return }
        toggleWorkflowHidden(workflowId)
        showToast("Hid “\(wf.title)”", undo: { [weak self] in
            guard self?.workflow(by: workflowId)?.isHidden == true else { return }
            self?.toggleWorkflowHidden(workflowId)
        })
    }

    enum NodeEditCommitResult: Equatable {
        case applied(changedKeys: [String])
        case noChanges
        case missingNode
        case invalidTarget(String)
        case conflict(String)
    }

    /// Atomic field-level diff merge for NodeDetailEditorSheet (`Apply` button, f0e1550a lines 5768–5795).
    /// - Writes ONLY fields whose draft value differs from `initialValues`, never clobbering unrelated concurrent edits.
    /// - Rejects with `.conflict` if an external edit modified one of the same fields while the editor was open.
    /// - Validates target independently for regular workflows vs non-destructive snapshot reuse drafts.
    @discardableResult
    func applyNodeEdits(
        workflowId: String,
        isSnapshotDraft: Bool,
        nodeId: String,
        initialValues: [String: NodeValue],
        draftValues: [String: NodeValue],
        initialRandomSeed: Bool,
        draftRandomSeed: Bool,
        initialSeedModes: [String: Bool]? = nil,
        draftSeedModes: [String: Bool]? = nil
    ) -> NodeEditCommitResult {
        var changedKeys: [String] = []
        let allKeys = Set(initialValues.keys).union(draftValues.keys)
        for k in allKeys {
            let initVal = initialValues[k]
            let draftVal = draftValues[k]
            if initVal?.isLink == true || draftVal?.isLink == true { continue }
            let isSeedKey = (k == "seed" || k == "noise_seed")
            let keyIsRandom = draftSeedModes.map { $0[k] == true } ?? draftRandomSeed
            // HTML 5780: when Random is active for this seed input, don't overwrite stored seed value
            if isSeedKey && keyIsRandom { continue }
            if initVal != draftVal {
                changedKeys.append(k)
            }
        }
        let randomChanged = (draftRandomSeed != initialRandomSeed)
        let seedModesChanged: Bool = {
            guard let initialSeedModes, let draftSeedModes else { return false }
            return initialSeedModes != draftSeedModes
        }()

        if isSnapshotDraft {
            guard var session = activeRunSession,
                  session.isSnapshotDraft,
                  session.document.id == workflowId else {
                return .invalidTarget("This snapshot session is no longer active.")
            }
            guard isSnapshotSessionSourceValid(session) else {
                return .invalidTarget("This workflow or source connection changed. Reopen it before applying edits.")
            }
            guard var liveNode = session.document.nodes[nodeId] else {
                return .missingNode
            }
            let liveRandom = session.document.randomizeSeedNodeIDs.contains(nodeId)
            let fieldConflict = changedKeys.contains { k in
                liveNode.inputs[k] != initialValues[k] && liveNode.inputs[k] != draftValues[k]
            }
            let randomConflict = randomChanged && liveRandom != initialRandomSeed && liveRandom != draftRandomSeed
            if fieldConflict || randomConflict {
                return .conflict("This node changed while you were editing.")
            }
            guard !changedKeys.isEmpty || randomChanged || seedModesChanged else { return .noChanges }
            for k in changedKeys {
                liveNode.inputs[k] = draftValues[k]
            }
            session.document.nodes[nodeId] = liveNode
            if let draftSeedModes {
                for (inputKey, isRand) in draftSeedModes {
                    session.document.seedModes[PortalSeedEngine.seedModeKey(nodeId: nodeId, input: inputKey)] = isRand
                }
                if draftSeedModes.values.contains(true) {
                    session.document.randomizeSeedNodeIDs.insert(nodeId)
                } else {
                    session.document.randomizeSeedNodeIDs.remove(nodeId)
                }
            } else if randomChanged {
                if draftRandomSeed {
                    session.document.randomizeSeedNodeIDs.insert(nodeId)
                } else {
                    session.document.randomizeSeedNodeIDs.remove(nodeId)
                }
            }
            session.document.savedAt = Date()
            activeRunSession = session
            return .applied(changedKeys: changedKeys.sorted())
        } else {
            guard let idx = workflows.firstIndex(where: { $0.id == workflowId }) else {
                return .invalidTarget("This workflow is no longer available.")
            }
            guard var liveNode = workflows[idx].nodes[nodeId] else {
                return .missingNode
            }
            let liveRandom = workflows[idx].randomizeSeedNodeIDs.contains(nodeId)
            let fieldConflict = changedKeys.contains { k in
                liveNode.inputs[k] != initialValues[k] && liveNode.inputs[k] != draftValues[k]
            }
            let randomConflict = randomChanged && liveRandom != initialRandomSeed && liveRandom != draftRandomSeed
            if fieldConflict || randomConflict {
                return .conflict("This node changed while you were editing.")
            }
            guard !changedKeys.isEmpty || randomChanged || seedModesChanged else { return .noChanges }
            for k in changedKeys {
                liveNode.inputs[k] = draftValues[k]
            }
            workflows[idx].nodes[nodeId] = liveNode
            if let draftSeedModes {
                for (inputKey, isRand) in draftSeedModes {
                    workflows[idx].seedModes[PortalSeedEngine.seedModeKey(nodeId: nodeId, input: inputKey)] = isRand
                }
                if draftSeedModes.values.contains(true) {
                    workflows[idx].randomizeSeedNodeIDs.insert(nodeId)
                } else {
                    workflows[idx].randomizeSeedNodeIDs.remove(nodeId)
                }
            } else if randomChanged {
                if draftRandomSeed {
                    workflows[idx].randomizeSeedNodeIDs.insert(nodeId)
                } else {
                    workflows[idx].randomizeSeedNodeIDs.remove(nodeId)
                }
            }
            workflows[idx].savedAt = Date()
            if activeRunSession?.isSnapshotDraft == false && activeRunSession?.sourceWorkflowId == workflowId {
                activeRunSession?.document = workflows[idx]
            }
            saveToDisk()
            return .applied(changedKeys: changedKeys.sorted())
        }
    }

    func updateNodeInput(workflowId: String, nodeId: String, inputKey: String, value: NodeValue) {
        if var session = activeRunSession, session.isSnapshotDraft, session.document.id == workflowId {
            // Non-destructive snapshot draft: never mutate the original workflow on disk!
            guard var node = session.document.nodes[nodeId], node.inputs[inputKey] != value else { return }
            node.inputs[inputKey] = value
            session.document.nodes[nodeId] = node
            session.document.savedAt = Date()
            activeRunSession = session
            return
        }
        guard let idx = workflows.firstIndex(where: { $0.id == workflowId }),
              var node = workflows[idx].nodes[nodeId], node.inputs[inputKey] != value else { return }
        node.inputs[inputKey] = value
        var updated = workflows[idx]
        updated.nodes[nodeId] = node
        updated.savedAt = Date()
        workflows[idx] = updated
        if activeRunSession?.isSnapshotDraft == false && activeRunSession?.sourceWorkflowId == workflowId {
            activeRunSession?.document = workflows[idx]
        }
        saveToDisk()
    }

    func togglePinNode(workflowId: String, nodeId: String) {
        if unpinNode(workflowId: workflowId, nodeId: nodeId) == nil { pinNode(workflowId: workflowId, nodeId: nodeId) }
    }

    /// Returns the place the node had, so an undo can put it back there. Nil when it was not pinned.
    @discardableResult
    func unpinNode(workflowId: String, nodeId: String) -> Int? {
        var place: Int?
        editPins(workflowId: workflowId) { pins in
            place = pins.firstIndex(of: nodeId)
            pins.removeAll { $0 == nodeId }
        }
        return place
    }

    func pinNode(workflowId: String, nodeId: String, at place: Int? = nil) {
        editPins(workflowId: workflowId) { pins in
            guard !pins.contains(nodeId) else { return }
            pins.insert(nodeId, at: min(place ?? pins.count, pins.count))
        }
    }

    private func editPins(workflowId: String, _ edit: (inout [String]) -> Void) {
        if var session = activeRunSession, session.isSnapshotDraft, session.document.id == workflowId {
            edit(&session.document.pinnedNodeIDs)
            if session.document.pinnedNodeIDs != activeRunSession?.document.pinnedNodeIDs { activeRunSession = session }
            return
        }
        guard let idx = workflows.firstIndex(where: { $0.id == workflowId }) else { return }
        var pins = workflows[idx].pinnedNodeIDs
        edit(&pins)
        guard pins != workflows[idx].pinnedNodeIDs else { return }
        workflows[idx].pinnedNodeIDs = pins
        if activeRunSession?.isSnapshotDraft == false && activeRunSession?.sourceWorkflowId == workflowId {
            activeRunSession?.document = workflows[idx]
        }
        saveToDisk()
    }

    func toggleBypassNode(workflowId: String, nodeId: String) {
        if var session = activeRunSession, session.isSnapshotDraft, session.document.id == workflowId {
            if session.document.bypassedNodeIDs.contains(nodeId) {
                session.document.bypassedNodeIDs.remove(nodeId)
            } else {
                session.document.bypassedNodeIDs.insert(nodeId)
            }
            activeRunSession = session
            return
        }
        guard let idx = workflows.firstIndex(where: { $0.id == workflowId }) else { return }
        if workflows[idx].bypassedNodeIDs.contains(nodeId) {
            workflows[idx].bypassedNodeIDs.remove(nodeId)
        } else {
            workflows[idx].bypassedNodeIDs.insert(nodeId)
        }
        if activeRunSession?.isSnapshotDraft == false && activeRunSession?.sourceWorkflowId == workflowId {
            activeRunSession?.document = workflows[idx]
        }
        saveToDisk()
    }

    func toggleRandomizeSeed(workflowId: String, nodeId: String) {
        if var session = activeRunSession, session.isSnapshotDraft, session.document.id == workflowId {
            if session.document.randomizeSeedNodeIDs.contains(nodeId) {
                session.document.randomizeSeedNodeIDs.remove(nodeId)
            } else {
                session.document.randomizeSeedNodeIDs.insert(nodeId)
            }
            activeRunSession = session
            return
        }
        guard let idx = workflows.firstIndex(where: { $0.id == workflowId }) else { return }
        if workflows[idx].randomizeSeedNodeIDs.contains(nodeId) {
            workflows[idx].randomizeSeedNodeIDs.remove(nodeId)
        } else {
            workflows[idx].randomizeSeedNodeIDs.insert(nodeId)
        }
        if activeRunSession?.isSnapshotDraft == false && activeRunSession?.sourceWorkflowId == workflowId {
            activeRunSession?.document = workflows[idx]
        }
        saveToDisk()
    }

    enum WorkflowCommitError: LocalizedError, Equatable {
        case targetChanged
        case sourceUnavailable
        case recordChanged
        case invalidName(String)
        case invalidCover

        var errorDescription: String? {
            switch self {
            case .targetChanged:
                return "Connection changed. Reopen the workflow to continue."
            case .sourceUnavailable:
                return "The source is no longer available. Reopen it to continue."
            case .recordChanged:
                return "This workflow changed. Reopen it before saving."
            case .invalidName(let msg):
                return msg
            case .invalidCover:
                return "The image is unavailable. Choose another one."
            }
        }
    }

    func foldWorkflowName(_ raw: String) -> String {
        raw.precomposedStringWithCanonicalMapping
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
    }

    func nextAvailableWorkflowName(
        base: String,
        inWorkspaceId wsId: String,
        extraSeen: Set<String> = [],
        forceCopySuffix: Bool = false
    ) -> String {
        var seen = extraSeen
        for wf in workflows where wf.workspaceId == wsId {
            seen.insert(foldWorkflowName(wf.title))
        }
        let clean = base.trimmingCharacters(in: .whitespacesAndNewlines)
        let root = clean.isEmpty ? "Workflow" : clean
        if !forceCopySuffix && !seen.contains(foldWorkflowName(root)) {
            return root
        }
        let copyBase = "\(root) copy"
        var candidate = copyBase
        var index = 1
        while seen.contains(foldWorkflowName(candidate)) {
            index += 1
            candidate = "\(copyBase) \(index)"
        }
        return candidate
    }

    func workflowNameValidationError(
        _ rawName: String,
        inWorkspaceId wsId: String,
        excludingWorkflowId: String? = nil
    ) -> String? {
        let trimmed = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            return "Enter a workflow name."
        }
        let folded = foldWorkflowName(trimmed)
        let conflict = workflows.contains { wf in
            wf.workspaceId == wsId &&
            wf.id != excludingWorkflowId &&
            foldWorkflowName(wf.title) == folded
        }
        if conflict {
            return "That name is already in use on this server. Choose a different name."
        }
        return nil
    }

    func captureTargetSnapshot(workspaceId: String? = nil) -> WorkspaceTargetSnapshot {
        let targetWsId = workspaceId ?? activeWorkspaceId ?? ""
        let targetWs = workspaces.first(where: { $0.id == targetWsId })
        let targetConn = connection(for: targetWs)
        let homeWsId = activeWorkspaceId ?? ""
        let homeConn = connection(for: activeWorkspace)
        return WorkspaceTargetSnapshot(
            workspaceId: targetWsId,
            connectionId: targetConn?.id ?? "",
            connectionRevision: targetConn?.revision ?? 0,
            activeWorkspaceId: homeWsId,
            activeConnectionRevision: homeConn?.revision ?? 0
        )
    }

    func isTargetSnapshotValid(_ snap: WorkspaceTargetSnapshot, requireSameActiveWorkspace: Bool = true) -> Bool {
        guard let targetWs = workspaces.first(where: { $0.id == snap.workspaceId }),
              let targetConn = connection(for: targetWs),
              targetConn.id == snap.connectionId,
              targetConn.revision == snap.connectionRevision else {
            return false
        }
        if requireSameActiveWorkspace {
            guard activeWorkspaceId == snap.activeWorkspaceId,
                  let homeConn = connection(for: activeWorkspace),
                  homeConn.revision == snap.activeConnectionRevision else {
                return false
            }
        }
        return true
    }

    func workflowStamp(for doc: WorkflowDocument) -> String {
        let nodeSummary = doc.orderedNodeIDs.map { nid -> String in
            guard let n = doc.nodes[nid] else { return nid }
            let keys = n.inputs.keys.sorted().map { k in "\(k)=\(String(describing: n.inputs[k]))" }.joined(separator: ",")
            return "\(nid):\(n.classType):\(n.title):\(keys)"
        }.joined(separator: "|")
        return [
            doc.id,
            doc.workspaceId,
            String(doc.revision),
            String(Int(doc.savedAt.timeIntervalSince1970 * 1000)),
            doc.title,
            doc.coverWorkId ?? "",
            doc.coverImageFilename ?? "",
            doc.noCover ? "1" : "0",
            doc.pinnedNodeIDs.joined(separator: ","),
            doc.bypassedNodeIDs.sorted().joined(separator: ","),
            doc.randomizeSeedNodeIDs.sorted().joined(separator: ","),
            nodeSummary
        ].joined(separator: "#")
    }

    /// A video picked from Photos or Files becomes the cover file itself; the copy keeps its extension
    /// so the cover is recognised as a video, and its poster frame is written right away.
    func saveCustomCoverVideo(from source: URL) async throws -> String {
        let ext = source.pathExtension.isEmpty ? "mov" : source.pathExtension.lowercased()
        guard PortalVideoCover.videoExtensions.contains(ext) else { throw WorkflowCommitError.invalidCover }
        let data = try await Task.detached(priority: .userInitiated) { () throws -> Data in
            let accessed = source.startAccessingSecurityScopedResource()
            defer { if accessed { source.stopAccessingSecurityScopedResource() } }
            return try Data(contentsOf: source, options: .mappedIfSafe)
        }.value
        try Task.checkCancellation()
        let file = try await persistence.saveMediaAsync(data: data, preferredExtension: ext)
        guard await PortalVideoPoster.poster(for: persistence.mediaURL(for: file)) != nil else {
            persistence.deleteMedia(filename: file)
            throw WorkflowCommitError.invalidCover
        }
        return file
    }

    func saveCustomCoverImageData(_ data: Data) async throws -> String {
        let jpeg = try await Self.coverJPEG(data)
        try Task.checkCancellation()
        return try await persistence.saveMediaAsync(data: jpeg, preferredExtension: "jpg")
    }

    // Photo conversion can take multiple frames for large originals. Keep it
    // away from the main actor and write only verified JPEG data.
    nonisolated private static func coverJPEG(_ data: Data) async throws -> Data {
        try Task.checkCancellation()
        guard let image = await PortalImageCache.shared.loadImage(
            from: data, maxPixelSize: PortalImageCache.Preset.fullViewer
        ), let jpeg = image.jpegData(compressionQuality: 0.88) else {
            throw WorkflowCommitError.invalidCover
        }
        return jpeg
    }

    /// Unified Workflow History shared between `Add workflow → From history` and `Settings → Workflow history`
    /// (HTML f0e1550a lines 7904–7946), cached across renders and invalidated automatically on domain mutation.
    func unifiedWorkflowHistory(excludingWorkspaceId: String? = nil) -> [WorkflowHistoryEntry] {
        cachedWorkflowHistorySnapshot(excludingWorkspaceId: excludingWorkspaceId).entries
    }

    /// Settings needs only the number of distinct, visible history keys.
    /// Building restore stamps here would walk every input on every graph.
    var workflowHistoryCount: Int {
        if let cachedWorkflowHistoryCount { return cachedWorkflowHistoryCount }
        var keys = Set(workflows.lazy.map(\.effectiveHistoryKey))
        keys.formUnion(workflowHistory.lazy.map(\.workflow.effectiveHistoryKey))
        keys.formUnion(galleryWorks.lazy.compactMap { $0.frozenWorkflow?.effectiveHistoryKey })
        keys.subtract(forgottenHistoryKeys)
        cachedWorkflowHistoryCount = keys.count
        return keys.count
    }

    func cachedWorkflowHistorySnapshot(excludingWorkspaceId: String? = nil) -> CachedWorkflowHistorySnapshot {
        let cacheKey = excludingWorkspaceId ?? "__all__"
        if let existing = cachedHistorySnapshots[cacheKey] {
            return existing
        }
        workflowHistoryCacheRebuilds += 1

        var byKey: [String: (doc: WorkflowDocument, sourceWorkspaceName: String, savedAt: Date)] = [:]
        let workspaceNameById = Dictionary(uniqueKeysWithValues: workspaces.map { ($0.id, $0.name) })
        let connectionRevisionById = Dictionary(uniqueKeysWithValues: connections.map { ($0.id, $0.revision) })
        let workspaceConnRevById: [String: Int] = Dictionary(uniqueKeysWithValues: workspaces.map { ws in
            (ws.id, connectionRevisionById[ws.connectionId] ?? 0)
        })

        // 1. Frozen workflows attached to Gallery works
        for work in galleryWorks {
            guard let frozen = work.frozenWorkflow else { continue }
            let key = frozen.effectiveHistoryKey
            if byKey[key] == nil {
                byKey[key] = (frozen, work.provenance.workspaceName, work.createdAt)
            }
        }
        // 2. Archived / deleted workflow history records
        for rec in workflowHistory.reversed() {
            let key = rec.workflow.effectiveHistoryKey
            byKey[key] = (rec.workflow, rec.workspaceName, rec.savedAt)
        }
        // 3. Live workflows across all workspaces (newest overwrites archived copy for same key)
        var bindingsByKey: [String: [WorkflowDocument]] = [:]
        for wf in workflows {
            bindingsByKey[wf.effectiveHistoryKey, default: []].append(wf)
        }
        for wf in workflows.reversed() {
            let key = wf.effectiveHistoryKey
            let wsName = workspaceNameById[wf.workspaceId] ?? "On device"
            byKey[key] = (wf, wsName, wf.savedAt)
        }

        var entries: [WorkflowHistoryEntry] = []
        entries.reserveCapacity(byKey.count)
        for (key, item) in byKey {
            if forgottenHistoryKeys.contains(key) { continue }
            let bindings = bindingsByKey[key] ?? []
            if let excluded = excludingWorkspaceId,
               bindings.contains(where: { $0.workspaceId == excluded }) {
                continue
            }
            var connectedNames: [String] = []
            for b in bindings {
                let name = workspaceNameById[b.workspaceId] ?? "Unavailable server"
                if !connectedNames.contains(name) {
                    connectedNames.append(name)
                }
            }
            let bindingStamp = bindings.map { b in
                let rev = workspaceConnRevById[b.workspaceId] ?? 0
                return "\(b.id):\(b.workspaceId):\(rev):\(workflowStamp(for: b))"
            }.joined(separator: ";")
            let fullStamp = "\(workflowStamp(for: item.doc))@@\(bindingStamp)"
            entries.append(
                WorkflowHistoryEntry(
                    id: key,
                    workflow: item.doc,
                    sourceWorkspaceName: item.sourceWorkspaceName,
                    connectedWorkspaceNames: connectedNames,
                    savedAt: item.savedAt,
                    stamp: fullStamp
                )
            )
        }
        entries.sort {
            if $0.savedAt == $1.savedAt { return $0.id < $1.id }
            return $0.savedAt > $1.savedAt
        }

        // What a search looks through, built once per version instead of once per row.
        var searchHaystackById: [String: String] = [:]
        searchHaystackById.reserveCapacity(entries.count)
        for entry in entries {
            searchHaystackById[entry.id] = ([entry.workflow.title, entry.sourceWorkspaceName] + entry.connectedWorkspaceNames)
                .joined(separator: " ")
                .lowercased()
        }

        let snapshot = CachedWorkflowHistorySnapshot(entries: entries, searchHaystackById: searchHaystackById)
        cachedHistorySnapshots[cacheKey] = snapshot
        if excludingWorkspaceId == nil { cachedWorkflowHistoryCount = entries.count }
        return snapshot
    }

    func presentEditWorkflowReview(workflowId: String) {
        guard let wf = workflow(by: workflowId),
              let wsId = activeWorkspaceId,
              wf.workspaceId == wsId else {
            showToast("Workflow unavailable")
            return
        }
        activeWorkflowReview = WorkflowReviewRequest(
            id: UUID().uuidString,
            mode: .editExisting(workflowId: wf.id, expectedStamp: workflowStamp(for: wf)),
            document: wf,
            targetWorkspaceId: wsId,
            targetSnapshot: captureTargetSnapshot(workspaceId: wsId),
            initialCoverWorkId: wf.coverWorkId,
            initialCoverFilename: wf.coverImageFilename,
            initialNoCover: wf.noCover
        )
    }

    /// A second one on the same server. It makes its own results, so it starts with its own print unless a cover
    /// was chosen for the original.
    @discardableResult
    func duplicateWorkflow(_ workflowId: String) -> WorkflowDocument? {
        guard let original = workflow(by: workflowId), original.workspaceId == activeWorkspaceId else { return nil }
        let result = commitReviewedWorkflow(
            document: original,
            name: nextAvailableWorkflowName(base: original.title, inWorkspaceId: original.workspaceId, forceCopySuffix: true),
            targetWorkspaceId: original.workspaceId, targetSnapshot: captureTargetSnapshot(workspaceId: original.workspaceId),
            coverImageFilename: original.coverImageFilename, coverWorkId: original.coverWorkId, clearCover: original.noCover,
            openInRunEdit: false, isCrossWorkspace: false
        )
        switch result {
        case .success(let copy):
            showToast("Added “\(copy.title)”", undo: { [weak self] in
                guard let self, activeRunSession?.sourceWorkflowId != copy.id else { return }
                workflows.removeAll { $0.id == copy.id }
                workflowHistory.removeAll { $0.workflow.id == copy.id }
                saveToDisk()
            })
            return copy
        case .failure(let reason):
            showToast(reason.localizedDescription)
            return nil
        }
    }

    func makeCopyWorkReviewRequest(
        work: GalleryWork,
        crossWorkspace: Bool,
        targetWorkspaceId: String? = nil
    ) -> WorkflowReviewRequest? {
        guard let frozen = work.frozenWorkflow else {
            showToast("This workflow is unavailable.")
            return nil
        }
        let targetId = targetWorkspaceId ?? activeWorkspaceId ?? workspaces.first?.id ?? ""
        guard !targetId.isEmpty, workspaces.contains(where: { $0.id == targetId }) else {
            showConnectSheet = true
            return nil
        }
        var draftDoc = frozen
        draftDoc.randomizeSeedNodeIDs = []
        draftDoc.seedModes = [:]
        let srcParts = [work.provenance.workspaceName, work.provenance.workflowTitle].filter { !$0.isEmpty }
        var label = srcParts.joined(separator: " · ")
        if let seed = draftDoc.snapshotSummary.seed {
            label += " · Seed \(seed)"
        }
        return WorkflowReviewRequest(
            id: UUID().uuidString,
            mode: .copyFromWork(
                workId: work.id,
                expectedWorkStamp: workflowStamp(for: frozen),
                crossWorkspace: crossWorkspace,
                sourceLabel: label
            ),
            document: draftDoc,
            targetWorkspaceId: targetId,
            targetSnapshot: captureTargetSnapshot(workspaceId: targetId),
            initialCoverWorkId: work.id,
            initialCoverFilename: nil,
            initialNoCover: false
        )
    }

    /// Explicit separated commit for `Add workflow`, `Copy settings to workspace`, and `Restore workflow`
    /// (HTML `saveImported`, lines 8218–8243). Never auto-submits a generation!
    func commitReviewedWorkflow(
        document: WorkflowDocument,
        newWorkflowID: UUID = UUID(),
        name: String,
        targetWorkspaceId: String,
        targetSnapshot: WorkspaceTargetSnapshot,
        coverImageFilename: String?,
        coverWorkId: String?,
        clearCover: Bool,
        openInRunEdit: Bool,
        isCrossWorkspace: Bool,
        sourceWorkId: String? = nil,
        expectedWorkStamp: String? = nil
    ) -> Result<WorkflowDocument, WorkflowCommitError> {
        guard isTargetSnapshotValid(targetSnapshot, requireSameActiveWorkspace: true),
              targetSnapshot.workspaceId == targetWorkspaceId else {
            return .failure(.targetChanged)
        }
        if let workId = sourceWorkId {
            guard let w = galleryWorks.first(where: { $0.id == workId }),
                  let frozen = w.frozenWorkflow,
                  expectedWorkStamp == nil || workflowStamp(for: frozen) == expectedWorkStamp else {
                return .failure(.sourceUnavailable)
            }
        }
        if let nameIssue = workflowNameValidationError(name, inWorkspaceId: targetWorkspaceId) {
            return .failure(.invalidName(nameIssue))
        }
        let cleanTitle = name.trimmingCharacters(in: .whitespacesAndNewlines)
        // The review sheet already showed the print selected for this ID.
        let newId = newWorkflowID.uuidString
        guard !workflows.contains(where: { $0.id == newId }) else { return .failure(.recordChanged) }
        let restoring = sourceWorkId != nil
        let committed = WorkflowDocument(
            id: newId,
            workspaceId: targetWorkspaceId,
            title: cleanTitle,
            source: restoring ? .copied : .imported,
            nodes: document.nodes,
            pinnedNodeIDs: document.pinnedNodeIDs,
            bypassedNodeIDs: document.bypassedNodeIDs,
            randomizeSeedNodeIDs: restoring ? [] : document.randomizeSeedNodeIDs,
            seedModes: restoring ? [:] : document.seedModes,
            isFavorite: false,
            pinOrder: 0,
            isHidden: false,
            coverWorkId: clearCover ? nil : coverWorkId,
            coverImageFilename: clearCover ? nil : coverImageFilename,
            noCover: clearCover,
            historyKey: newId,
            revision: 1,
            savedAt: Date()
        )
        workflows.insert(committed, at: 0)
        recordWorkflowHistory(committed)

        let targetWsName = workspaces.first(where: { $0.id == targetWorkspaceId })?.name ?? "server"
        if let wsIdx = workspaces.firstIndex(where: { $0.id == targetWorkspaceId }) {
            workspaces[wsIdx].section = .workflows
            if openInRunEdit {
                workspaces[wsIdx].recentWorkflowId = committed.id
            }
        }

        if openInRunEdit {
            if activeWorkspaceId != targetWorkspaceId {
                cancelHealthObservers(except: targetWorkspaceId)
            }
            activeWorkspaceId = targetWorkspaceId
            dismissGalleryViewerNonce += 1
            openWorkflow(committed.id)
        }
        if isCrossWorkspace {
            showToast("Copied to \(targetWsName)")
        } else {
            showToast("Added “\(cleanTitle)”")
        }
        saveToDisk()
        return .success(committed)
    }

    @discardableResult
    func setWorkflowCover(from work: GalleryWork) -> Result<WorkflowDocument, WorkflowCommitError> {
        guard work.kind == .image || work.kind == .video, let workflow = workflow(by: work.provenance.workflowId),
              workflow.workspaceId == work.provenance.workspaceId,
              galleryWorks.contains(where: { $0.id == work.id }) else { return .failure(.sourceUnavailable) }
        return commitWorkflowEdits(
            workflowId: workflow.id,
            expectedStamp: workflowStamp(for: workflow),
            name: workflow.title,
            coverImageFilename: nil,
            coverWorkId: work.id,
            clearCover: false
        )
    }

    func commitWorkflowEdits(
        workflowId: String,
        expectedStamp: String,
        name: String,
        coverImageFilename: String?,
        coverWorkId: String?,
        clearCover: Bool
    ) -> Result<WorkflowDocument, WorkflowCommitError> {
        guard let idx = workflows.firstIndex(where: { $0.id == workflowId }) else {
            return .failure(.recordChanged)
        }
        guard workflowStamp(for: workflows[idx]) == expectedStamp else {
            return .failure(.recordChanged)
        }
        let wsId = workflows[idx].workspaceId
        if let nameIssue = workflowNameValidationError(name, inWorkspaceId: wsId, excludingWorkflowId: workflowId) {
            return .failure(.invalidName(nameIssue))
        }
        let cleanTitle = name.trimmingCharacters(in: .whitespacesAndNewlines)
        workflows[idx].title = cleanTitle
        workflows[idx].noCover = clearCover
        if clearCover {
            workflows[idx].coverImageFilename = nil
            workflows[idx].coverWorkId = nil
        } else {
            workflows[idx].coverImageFilename = coverImageFilename
            workflows[idx].coverWorkId = coverWorkId
        }
        workflows[idx].savedAt = Date()
        workflows[idx].revision += 1

        let updated = workflows[idx]
        if activeRunSession?.sourceWorkflowId == workflowId && activeRunSession?.isSnapshotDraft == false {
            activeRunSession?.document.title = updated.title
            activeRunSession?.document.coverImageFilename = updated.coverImageFilename
            activeRunSession?.document.coverWorkId = updated.coverWorkId
            activeRunSession?.document.noCover = updated.noCover
            activeRunSession?.document.revision = updated.revision
        }
        saveToDisk()
        return .success(updated)
    }

    /// Takes a workflow out of the history and off every server that has it. Its results stay in Gallery.
    @discardableResult
    func deleteWorkflowFromHistory(_ key: String) -> Bool {
        guard let entry = unifiedWorkflowHistory().first(where: { $0.id == key }) else { return false }
        let live = workflows.enumerated().filter { $0.element.effectiveHistoryKey == key }
        let ids = Set(live.map(\.element.id))
        let records = workflowHistory.filter { $0.workflow.effectiveHistoryKey == key || ids.contains($0.workflow.id) }
        let forgotten = ids.union([key]).subtracting(forgottenHistoryKeys)
        let recent = workspaces.compactMap { server in server.recentWorkflowId.flatMap { ids.contains($0) ? (server.id, $0) : nil } }
        let tracked = conversations.compactMap { talk in talk.trackedWorkflowId.flatMap { ids.contains($0) ? (talk.id, $0) : nil } }

        forgottenHistoryKeys.formUnion(forgotten)
        if let open = activeRunSession, !open.isSnapshotDraft, ids.contains(open.sourceWorkflowId) { activeRunSession = nil }
        workflows.removeAll { ids.contains($0.id) }
        workflowHistory.removeAll { $0.workflow.effectiveHistoryKey == key || ids.contains($0.workflow.id) }
        for (id, _) in recent { setRecentWorkflow(nil, on: id) }
        for (id, _) in tracked { trackWorkflow(nil, in: id) }
        saveToDisk()
        showToast("Deleted “\(entry.workflow.title)”\(live.isEmpty ? "" : " everywhere")", undo: { [weak self] in
            guard let self else { return }
            forgottenHistoryKeys.subtract(forgotten)
            for (index, workflow) in live where self.workflow(by: workflow.id) == nil && workspaces.contains(where: { $0.id == workflow.workspaceId }) {
                workflows.insert(workflow, at: min(index, workflows.count))
            }
            workflowHistory.append(contentsOf: records.filter { record in !self.workflowHistory.contains { $0.id == record.id } })
            workflowHistory.sort { $0.savedAt > $1.savedAt }
            for (id, workflow) in recent where workspaces.contains(where: { $0.id == id && $0.recentWorkflowId == nil }) {
                setRecentWorkflow(workflow, on: id)
            }
            for (id, workflow) in tracked where conversations.contains(where: { $0.id == id && $0.trackedWorkflowId == nil }) {
                trackWorkflow(workflow, in: id)
            }
            saveToDisk()
        })
        return true
    }

    private func setRecentWorkflow(_ workflow: String?, on server: String) {
        guard let index = workspaces.firstIndex(where: { $0.id == server }) else { return }
        workspaces[index].recentWorkflowId = workflow
    }

    private func trackWorkflow(_ workflow: String?, in conversation: String) {
        guard let index = conversations.firstIndex(where: { $0.id == conversation }) else { return }
        conversations[index].trackedWorkflowId = workflow
    }

    /// Brings a workflow back to the server in use. One that was removed from it returns as itself, together
    /// with its results. One that belongs to another server arrives as a copy.
    @discardableResult
    func restoreWorkflowFromHistory(_ key: String) -> WorkflowDocument? {
        guard let server = activeWorkspace, let entry = unifiedWorkflowHistory().first(where: { $0.id == key }) else { return nil }
        let saved = entry.workflow
        let isLive = workflows.contains { $0.effectiveHistoryKey == key }
        let isReturning = !isLive && saved.workspaceId == server.id && workflow(by: saved.id) == nil
        let id = isReturning ? saved.id : UUID().uuidString
        let restored = WorkflowDocument(
            id: id, workspaceId: server.id, title: nextAvailableWorkflowName(base: saved.title, inWorkspaceId: server.id),
            source: .copied, nodes: saved.nodes, pinnedNodeIDs: saved.pinnedNodeIDs, bypassedNodeIDs: saved.bypassedNodeIDs,
            randomizeSeedNodeIDs: saved.randomizeSeedNodeIDs, seedModes: saved.seedModes, isFavorite: false, pinOrder: 0, isHidden: false,
            coverWorkId: saved.coverWorkId, coverImageFilename: saved.coverImageFilename, noCover: saved.noCover,
            historyKey: isLive ? id : key, savedAt: entry.savedAt
        )
        workflows.insert(restored, at: 0)
        saveToDisk()
        showToast("Restored to \(server.name)")
        return restored
    }

    func recordWorkflowHistory(_ doc: WorkflowDocument) {
        let wsName = workspaces.first(where: { $0.id == doc.workspaceId })?.name ?? "Server"
        let rec = WorkflowHistoryRecord(
            id: UUID().uuidString,
            workflowTitle: doc.title,
            workspaceName: wsName,
            savedAt: Date(),
            workflow: doc
        )
        workflowHistory.removeAll { $0.workflow.effectiveHistoryKey == doc.effectiveHistoryKey }
        workflowHistory.insert(rec, at: 0)
    }

}
