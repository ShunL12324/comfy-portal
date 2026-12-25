import XCTest
@testable import ComfyPortal

/// What acts at once can be taken back, and what a form shows is what it keeps.
@MainActor
final class ComfyPortalFormsAndUndoTests: XCTestCase {
    private var folder: URL!
    private var vault: InMemorySecretStore!
    private var store: AppStore!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("forms-\(UUID().uuidString)")
        vault = InMemorySecretStore()
        store = AppStore(persistence: PortalPersistence(directory: folder), secrets: vault, autoRecoverJobs: false)
        store.connections = [server("c1", "Studio", port: 8188), server("c2", "Film Lab", port: 8189)]
        store.workspaces = [workspace("w1", "Studio", "c1"), workspace("w2", "Film Lab", "c2")]
        store.activeWorkspaceId = "w1"
    }

    override func tearDown() async throws {
        store.persistence.flushPendingSaves()
        try? FileManager.default.removeItem(at: folder)
    }

    private func server(_ id: String, _ name: String, port: Int) -> ServerConnection {
        ServerConnection(id: id, name: name, host: "127.0.0.1:\(port)", useSSL: false, online: true, hasToken: false, revision: 1)
    }

    private func workspace(_ id: String, _ name: String, _ connection: String) -> Workspace {
        Workspace(
            id: id, name: name, connectionId: connection, section: .workflows, recentWorkflowId: nil, activeConversationId: nil, createdAt: Date()
        )
    }

    private func workflow(_ title: String, on server: String) throws -> WorkflowDocument {
        let json = #"{"1":{"class_type":"CheckpointLoaderSimple","inputs":{"ckpt_name":"a.safetensors"}},"5":{"class_type":"KSampler","inputs":{"seed":11,"steps":20,"model":["1",0]}}}"#
        return try ComfyWorkflowParser.parse(data: Data(json.utf8), workspaceId: server, defaultTitle: title)
    }

    // MARK: - Workflows

    func testDuplicateActsAtOnceAndCanBeTakenBack() throws {
        let cabin = try workflow("Cabin", on: "w1")
        store.workflows = [cabin]
        let copy = try XCTUnwrap(store.duplicateWorkflow(cabin.id))
        XCTAssertEqual(copy.title, "Cabin copy")
        XCTAssertNotEqual(copy.id, cabin.id)
        XCTAssertNotEqual(copy.effectiveHistoryKey, cabin.effectiveHistoryKey)
        XCTAssertNil(store.activeWorkflowReview)
        XCTAssertNil(store.activeRunSession)
        XCTAssertEqual(store.duplicateWorkflow(cabin.id)?.title, "Cabin copy 2")
        XCTAssertEqual(store.workflows.count, 3)

        store.undoToast()
        XCTAssertEqual(Set(store.workflows.map(\.title)), ["Cabin", "Cabin copy"])
        XCTAssertEqual(store.workflowHistoryCount, 2)
    }

    func testDeletingFromHistoryTakesItOffEveryServerAndUndoPutsItBackInItsPlace() throws {
        let cabin = try workflow("Cabin", on: "w1"), grain = try workflow("Grain", on: "w1"), film = try workflow("Film", on: "w2")
        store.workflows = [cabin, grain, film]
        store.workspaces[0].recentWorkflowId = grain.id
        let talk = store.ensureActiveConversation(for: "w1")
        let place = try XCTUnwrap(store.conversations.firstIndex { $0.id == talk.id })
        store.conversations[place].trackedWorkflowId = grain.id

        XCTAssertTrue(store.deleteWorkflowFromHistory(grain.effectiveHistoryKey))
        XCTAssertEqual(store.workflows.map(\.id), [cabin.id, film.id])
        XCTAssertFalse(store.unifiedWorkflowHistory().contains { $0.id == grain.effectiveHistoryKey })
        XCTAssertNil(store.workspaces[0].recentWorkflowId)
        XCTAssertNil(store.conversations[place].trackedWorkflowId)
        XCTAssertFalse(store.deleteWorkflowFromHistory(grain.effectiveHistoryKey))

        store.undoToast()
        XCTAssertEqual(store.workflows.map(\.id), [cabin.id, grain.id, film.id])
        XCTAssertTrue(store.unifiedWorkflowHistory().contains { $0.id == grain.effectiveHistoryKey })
        XCTAssertEqual(store.workspaces[0].recentWorkflowId, grain.id)
        XCTAssertEqual(store.conversations[place].trackedWorkflowId, grain.id)
    }

    func testAWorkflowThatWasDeletedReturnsAsItself() throws {
        let cabin = try workflow("Cabin", on: "w1")
        store.workflows = [cabin]
        store.deleteWorkflow(cabin.id)
        XCTAssertTrue(store.workflows.isEmpty)
        let back = try XCTUnwrap(store.restoreWorkflowFromHistory(cabin.effectiveHistoryKey))
        XCTAssertEqual(back.id, cabin.id)
        XCTAssertEqual(back.title, "Cabin")
        XCTAssertEqual(back.nodes, cabin.nodes)
        XCTAssertEqual(store.unifiedWorkflowHistory().filter { $0.id == cabin.effectiveHistoryKey }.count, 1)
    }

    func testAWorkflowOfAnotherServerArrivesAsACopy() throws {
        let film = try workflow("Film", on: "w2")
        store.workflows = [try workflow("Film", on: "w1"), film]
        let copy = try XCTUnwrap(store.restoreWorkflowFromHistory(film.effectiveHistoryKey))
        XCTAssertNotEqual(copy.id, film.id)
        XCTAssertEqual(copy.workspaceId, "w1")
        XCTAssertNotEqual(copy.title, "Film", "Two workflows of one server never share a name")
        XCTAssertEqual(store.workflows(in: "w2").map(\.id), [film.id])
    }

    func testHistoryDaysFollowTheOrderTheyGet() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        let noon = Date(timeIntervalSince1970: 1_800_014_400)
        let entries = try [noon, noon.addingTimeInterval(-3600), noon.addingTimeInterval(-86_400)].enumerated().map { index, date in
            WorkflowHistoryEntry(
                id: "\(index)", workflow: try workflow("\(index)", on: "w1"), sourceWorkspaceName: "Studio",
                connectedWorkspaceNames: [], savedAt: date, stamp: ""
            )
        }
        let days = WorkflowHistoryDay.groups(entries, calendar: calendar)
        XCTAssertEqual(days.map { $0.entries.map(\.id) }, [["0", "1"], ["2"]])
    }

    // MARK: - The form

    private func imported(_ title: String) throws -> WorkflowFormModel {
        WorkflowFormModel(WorkflowReviewRequest(
            id: UUID().uuidString, mode: .sharedImport(sourceLabel: "cabin.json"), document: try workflow(title, on: "w1"),
            targetWorkspaceId: "w1", targetSnapshot: store.captureTargetSnapshot(workspaceId: "w1"), initialCoverWorkId: nil,
            initialCoverFilename: nil, initialNoCover: false
        ))
    }

    func testTheSuggestedNameFollowsTheServerButATypedOneStays() throws {
        store.workflows = [try workflow("Cabin", on: "w1")]
        let form = try imported("Cabin")
        form.load(store)
        XCTAssertEqual(form.name, "Cabin copy")
        form.setServer("w2", store)
        XCTAssertEqual(form.name, "Cabin")
        form.name = "Lodge"
        form.setServer("w1", store)
        XCTAssertEqual(form.name, "Lodge")
        XCTAssertTrue(form.save(store))
        XCTAssertEqual(store.workflows(in: "w1").map(\.title).sorted(), ["Cabin", "Lodge"])
        XCTAssertTrue(store.workflows.contains { $0.id == form.newID.uuidString })
    }

    func testANameThatIsTakenKeepsTheFormOpen() throws {
        store.workflows = [try workflow("Cabin", on: "w1")]
        let form = try imported("Cabin")
        form.load(store)
        form.name = "cabin"
        XCTAssertFalse(form.save(store))
        XCTAssertNotNil(form.failure)
        form.name = "Cabin 2"
        XCTAssertNil(form.failure)
        form.name = "  "
        XCTAssertFalse(form.canSave)
    }

    func testPicturesThatWereNotTakenAreThrownAway() async throws {
        let picture = UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).pngData { $0.fill(CGRect(x: 0, y: 0, width: 8, height: 8)) }
        let form = try imported("Cabin")
        form.load(store)
        for _ in 0..<2 {
            let count = form.files.count
            form.readCover(store) { [store] in try await store!.saveCustomCoverImageData(picture) }
            for _ in 0..<100 where form.files.count == count { try await Task.sleep(for: .milliseconds(10)) }
        }
        let files = form.files
        XCTAssertEqual(files.count, 2)
        XCTAssertEqual(form.cover.filename, files.first)
        XCTAssertTrue(form.save(store))
        // A later write runs behind the deletions.
        _ = try await store.persistence.saveMediaAsync(data: Data([0]))
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.persistence.mediaURL(for: files[0]).path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: store.persistence.mediaURL(for: files[1]).path))
    }

    // MARK: - Servers

    func testARemovedServerComesBackWithItsWorkflowsAndItsToken() throws {
        let film = try workflow("Film", on: "w2")
        store.workflows = [try workflow("Cabin", on: "w1"), film]
        let account = KeychainStore.serverTokenAccount(connectionId: "c2")
        try vault.saveSecret("synthetic-fixture", account: account)
        store.removeWorkspace(workspaceId: "w2")
        XCTAssertEqual(store.workspaces.map(\.id), ["w1"])
        XCTAssertFalse(vault.hasSecret(account: account))
        XCTAssertFalse(store.workflows.contains { $0.id == film.id })

        store.undoToast()
        XCTAssertEqual(store.workspaces.map(\.id), ["w1", "w2"])
        XCTAssertEqual(vault.readSecret(account: account), "synthetic-fixture")
        XCTAssertEqual(store.workflows(in: "w2").map(\.id), [film.id])
        XCTAssertEqual(store.activeWorkspaceId, "w1")
    }

    func testWhatAServerSaysAboutATokenHoldsForThatTokenOnly() {
        // It asked for one. Nobody has refused what is typed after that.
        XCTAssertEqual(ServerTokenAnswer(sent: nil, typed: ""), .needed)
        XCTAssertNil(ServerTokenAnswer(sent: nil, typed: "a"))
        XCTAssertNil(ServerTokenAnswer(sent: nil, typed: "a-whole-token"))
        // It refused one.
        XCTAssertEqual(ServerTokenAnswer(sent: "first", typed: "first"), .refused)
        XCTAssertEqual(ServerTokenAnswer(sent: "first", typed: " first\n"), .refused, "It goes out without the space around it")
        XCTAssertNil(ServerTokenAnswer(sent: "first", typed: "firs"))
        XCTAssertNil(ServerTokenAnswer(sent: "first", typed: ""))
        XCTAssertNil(ServerTokenAnswer(sent: "first", typed: "second"))
    }

    func testMemoryReadings() {
        let gpu = Data(#"{"system":{"ram_total":68719476736,"ram_free":17179869184},"devices":[{"name":"cuda:0","type":"cuda","vram_total":25769803776,"vram_free":6442450944}]}"#.utf8)
        let usage = ServerUsage(ComfyAPIClient.parseSystemStats(data: gpu))
        XCTAssertEqual(usage.video?.used ?? 0, 18, accuracy: 0.01)
        XCTAssertEqual(usage.video?.share ?? 0, 0.75, accuracy: 0.001)
        XCTAssertEqual(usage.system?.used ?? 0, 48, accuracy: 0.01)

        // Graphics that live in the memory of the machine are not counted twice.
        let mac = Data(#"{"system":{"ram_total":34359738368,"ram_free":8589934592},"devices":[{"name":"mps","type":"mps","vram_total":34359738368,"vram_free":8589934592}]}"#.utf8)
        let shared = ServerUsage(ComfyAPIClient.parseSystemStats(data: mac))
        XCTAssertNil(shared.video)
        XCTAssertEqual(shared.system?.total ?? 0, 32, accuracy: 0.01)
        XCTAssertTrue(ServerUsage(ComfyAPIClient.parseSystemStats(data: Data("[]".utf8))).isEmpty)
    }

    // MARK: - Keys, variables and the provider

    func testADeletedVariableComesBackWithItsValue() throws {
        try store.saveEnvironmentVariable(name: "HF_TOKEN", value: "synthetic-fixture", replacing: nil)
        XCTAssertTrue(store.deleteEnvironmentVariable("HF_TOKEN"))
        XCTAssertNil(store.environmentVariables.value("HF_TOKEN"))
        store.undoToast()
        XCTAssertEqual(store.environmentVariables.value("HF_TOKEN"), "synthetic-fixture")
    }

    private func provider(_ address: String = "https://api.example.com/v1") -> AIProviderConfig {
        var configuration = AIProviderConfig.unconfigured
        configuration.id = "p1"
        configuration.format = .responses
        configuration.endpoint = address
        configuration.model = "model-a"
        return configuration
    }

    func testRemovingAKeyAndDisconnectingCanBeTakenBack() throws {
        try store.saveAIProvider(provider(), apiKey: "synthetic-fixture")
        XCTAssertTrue(store.aiProvider.isConfigured)
        XCTAssertTrue(store.deleteAIProviderAPIKey(forFormat: .responses, endpoint: "https://api.example.com/v1"))
        XCTAssertFalse(store.aiProvider.isConfigured)
        store.undoToast()
        XCTAssertTrue(store.aiProvider.isConfigured)
        XCTAssertEqual(store.aiProviderAPIKey(forFormat: .responses, endpoint: "https://api.example.com/v1"), "synthetic-fixture")

        store.disconnectAIProvider()
        XCTAssertFalse(store.aiProvider.isConfigured)
        store.undoToast()
        XCTAssertTrue(store.aiProvider.isConfigured)
    }

    func testRemovingASavedConfigurationCanBeTakenBack() throws {
        var second = provider("https://other.example.com/v1"), third = second
        second.id = "p2"
        second.model = "model-b"
        third.id = "p3"
        third.model = "model-c"
        try store.saveAIProvider(second, apiKey: "synthetic-second")
        try store.saveAIProvider(third, apiKey: nil)
        try store.saveAIProvider(provider(), apiKey: "synthetic-first")
        func key(_ address: String) -> String? { store.aiProviderAPIKey(forFormat: .responses, endpoint: address) }

        // The one in use: the agent has none then, and nothing is chosen in its place.
        XCTAssertTrue(store.removeAIConfiguration("p1"))
        XCTAssertEqual(store.aiConfigurations.map(\.id), ["p2", "p3"])
        XCTAssertNil(store.activeAIConfigurationID)
        XCTAssertFalse(store.aiProvider.isConfigured)
        XCTAssertNil(key("https://api.example.com/v1"), "Its key was shown nowhere else")
        store.undoToast()
        XCTAssertEqual(store.aiConfigurations.map(\.id), ["p2", "p3", "p1"])
        XCTAssertEqual(store.activeAIConfigurationID, "p1")
        XCTAssertTrue(store.aiProvider.isConfigured)
        XCTAssertEqual(key("https://api.example.com/v1"), "synthetic-first")

        // Two share one key. It stays as long as one of them does.
        XCTAssertTrue(store.removeAIConfiguration("p2"))
        XCTAssertEqual(key("https://other.example.com/v1"), "synthetic-second")
        XCTAssertEqual(store.activeAIConfigurationID, "p1", "The one in use is not touched")
        XCTAssertTrue(store.removeAIConfiguration("p3"))
        XCTAssertNil(key("https://other.example.com/v1"))
        XCTAssertFalse(store.removeAIConfiguration("p3"))
    }

    /// Issue of build 79: the key said Unsaved for as long as the model was missing, and was gone afterwards.
    func testAKeyIsKeptBeforeThereIsAModel() throws {
        let draft = ProviderDraft()
        draft.begin()
        draft.setAddress("https://api.deepseek.com/v1")
        try draft.saveKey("  synthetic-fixture ", store)
        XCTAssertTrue(draft.hasSavedKey)
        XCTAssertEqual(store.aiProviderAPIKey(forFormat: draft.format, endpoint: draft.address), "synthetic-fixture")
        XCTAssertFalse(store.aiProvider.isConfigured, "There is no model yet")

        XCTAssertFalse(draft.save(store))
        XCTAssertEqual(draft.asked, .model, "It says why nothing was saved")
        draft.setModel("m")
        XCTAssertNil(draft.asked)

        // The page is opened again.
        let next = ProviderDraft()
        next.load(store.aiProvider)
        next.readKey(store)
        XCTAssertEqual(next.address, "https://api.deepseek.com/v1")
        XCTAssertTrue(next.hasSavedKey)
        next.setModel("model-a")
        XCTAssertTrue(next.save(store))
        XCTAssertEqual(next.saving, .done("Saved"))
        XCTAssertTrue(store.aiProvider.isConfigured)
        XCTAssertEqual(store.aiConfigurations.count, 1)
    }

    func testAKeyForAnotherServiceLeavesTheOneInUseAlone() throws {
        try store.saveAIProvider(provider(), apiKey: "synthetic-fixture")
        let draft = ProviderDraft()
        draft.load(store.aiProvider)
        draft.setAddress("https://other.example.com/v1")
        try draft.saveKey("synthetic-second", store)
        XCTAssertEqual(store.aiProvider.endpoint, "https://api.example.com/v1")
        XCTAssertTrue(store.aiProvider.isConfigured)
    }

    func testAKeyFollowsItsHostAndGoesToAnotherOnlyWhenAsked() throws {
        let draft = ProviderDraft()
        draft.load(provider())
        try draft.saveKey("synthetic-fixture", store)
        // Another path of the same host, letter by letter.
        for address in ["https://api.example.com/v", "https://api.example.com/", "https://api.example.com/v2"] {
            draft.setAddress(address)
            draft.readKey(store)
            XCTAssertTrue(draft.isComplete, address)
            XCTAssertEqual(draft.key(store), "synthetic-fixture", address)
        }
        XCTAssertTrue(draft.save(store))
        XCTAssertEqual(store.aiProviderAPIKey(forFormat: .responses, endpoint: "https://api.example.com/v2"), "synthetic-fixture")

        for address in ["https://other.example.com/v2", "http://api.example.com/v2", "https://api.example.com:8443/v2"] {
            draft.setAddress(address)
            draft.readKey(store)
            XCTAssertEqual(draft.missing, .key, address)
            XCTAssertNil(draft.key(store), address)
            XCTAssertNotNil(draft.otherKeyHost, address)
        }
        try draft.useLastKey(store)
        XCTAssertNil(draft.otherKeyHost)
        XCTAssertEqual(draft.key(store), "synthetic-fixture")

        // Back at the first address the key is still there.
        draft.setAddress("https://api.example.com/v1")
        draft.readKey(store)
        XCTAssertTrue(draft.hasSavedKey)
    }

    func testAKeyOfItsOwnIsNotReplacedByTheOneOfTheSameHost() throws {
        try store.saveAIProviderAPIKey("synthetic-second", forFormat: .responses, endpoint: "https://api.example.com/v2")
        let draft = ProviderDraft()
        draft.load(provider())
        try draft.saveKey("synthetic-fixture", store)
        // Saved before Keychain was asked about the new address.
        draft.setAddress("https://api.example.com/v2")
        XCTAssertTrue(draft.save(store))
        XCTAssertEqual(store.aiProviderAPIKey(forFormat: .responses, endpoint: "https://api.example.com/v2"), "synthetic-second")
    }

    func testAnotherFormatStartsWithItsOwnAddress() {
        let draft = ProviderDraft()
        draft.begin()
        XCTAssertEqual(draft.keyOwner, "OpenAI")
        draft.setModel("m")
        draft.setFormat(.anthropic)
        XCTAssertEqual(draft.address, AIAPIFormat.anthropic.defaultEndpoint)
        XCTAssertEqual(draft.model, "")

        // A gateway keeps what was typed for it.
        draft.load(provider())
        let address = draft.address, model = draft.model
        draft.setFormat(.chatCompletions)
        XCTAssertEqual(draft.address, address)
        XCTAssertEqual(draft.model, model)
        XCTAssertEqual(draft.keyOwner, "api.example.com")
    }

    /// The real Keychain, under a name of its own.
    func testKeychainKeepsReplacesAndRemovesAKey() throws {
        let keychain = KeychainStore(service: "test.\(UUID().uuidString)")
        defer { keychain.deleteSecret(account: "a") }
        do { try keychain.saveSecret("synthetic-fixture", account: "a") } catch KeychainError.unexpectedStatus(errSecMissingEntitlement) {
            throw XCTSkip("An unsigned build has no Keychain")
        }
        XCTAssertEqual(try keychain.checkReadableSecret(account: "a"), "synthetic-fixture")
        try keychain.saveSecret("synthetic-second", account: "a")
        XCTAssertEqual(keychain.readSecret(account: "a"), "synthetic-second")
        XCTAssertTrue(keychain.removeAndVerify(account: "a"))
    }

    // MARK: - Sheets

    /// The system goes over to the full width close to the full height. A sheet that did both on its way jumped.
    func testASheetAsHighAsItsPageIsAlwaysACard() {
        for (page, keyboard, height): (CGFloat, CGFloat, CGFloat) in [
            (344, 0, 344), (738, 0, 738), (739, 0, 738), (1670, 0, 738),
            // The keyboard counts as a part of the sheet: together they stay below the line as well.
            (344, 329, 344), (441, 329, 421), (738, 329, 421), (738, 301, 449),
        ] {
            XCTAssertEqual(PortalCardLimit.height(page, room: 778, keyboard: keyboard), height, "\(page) above \(keyboard)")
        }
    }

    /// On its side an iPad mini has 704 points for a sheet, and its keyboard takes 428 of them.
    func testACardOnAnIPadUsesTheRoomAboveTheKeyboard() {
        XCTAssertEqual(PortalCardLimit.height(399, room: 1106, keyboard: 340, isPhone: false), 399)
        XCTAssertEqual(PortalCardLimit.height(399, room: 704, keyboard: 428, isPhone: false), 288)
        XCTAssertEqual(PortalCardLimit.height(1600, room: 1106, keyboard: 0, isPhone: false), 1066)
    }

    /// iPhone Duo, open: the keyboard belongs to the inner screen. Against the outer one it took 33 points, and the
    /// button of a sheet lay behind it.
    func testTheKeyboardIsMeasuredOnTheScreenItIsOn() {
        let keyboard = CGRect(x: 0, y: 645, width: 669, height: 306)
        let inner = CGRect(x: 0, y: 0, width: 669, height: 951), outer = CGRect(x: 0, y: 0, width: 466, height: 678)
        XCTAssertEqual(PortalSheetKeyboard.height(of: keyboard, on: inner, over: inner), 306)
        XCTAssertEqual(PortalSheetKeyboard.height(of: keyboard, on: outer, over: inner), 33)
        XCTAssertEqual(PortalSheetKeyboard.height(of: keyboard, on: inner, over: inner.insetBy(dx: 0, dy: 100)), 206, "A window on an iPad")
        XCTAssertNil(PortalSheetKeyboard.height(of: keyboard.insetBy(dx: 100, dy: 20), on: inner, over: inner), "One that floats")
        XCTAssertEqual(PortalSheetKeyboard.height(of: keyboard.offsetBy(dx: 0, dy: 306), on: inner, over: inner), 0)
    }

    private func moveKeyboard(to height: CGFloat) throws {
        let screen = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.screen }.first)
        let bounds = screen.bounds, frame = CGRect(x: 0, y: bounds.maxY - height, width: bounds.width, height: height)
        NotificationCenter.default.post(
            name: UIResponder.keyboardWillChangeFrameNotification, object: screen, userInfo: [UIResponder.keyboardFrameEndUserInfoKey: frame]
        )
    }

    func testACardThatWaitsForItsPageGoesThereWithTheKeyboard() throws {
        let keyboard = PortalSheetKeyboard.shared, heights = PortalCardHeights()
        heights.waiting = 300
        XCTAssertNil(heights.waiting, "A sheet without a height of its own does not wait")
        _ = heights.next(600)
        heights.waiting = 300
        XCTAssertEqual(PortalCardHeights.last, 600, "Not before the page has arrived")
        keyboard.expect()
        XCTAssertTrue(keyboard.isWanted && keyboard.isComing)
        try moveKeyboard(to: 336)
        XCTAssertFalse(keyboard.isComing)
        XCTAssertNil(heights.waiting)
        XCTAssertEqual(PortalCardHeights.last, 300, "One step for both")
        try moveKeyboard(to: 0)
        heights.waiting = 400
        _ = heights.next(420)
        XCTAssertNil(heights.waiting, "The page has another height by the time it arrives")
        XCTAssertEqual(PortalCardHeights.last, 420)
    }

    func testASheetIsAsHighAsThePageThatIsOpen() {
        let fit = PortalSheetFit(), first = UUID(), second = UUID()
        fit.appear(first)
        fit.measure(first, body: 420)
        fit.measure(first, foot: 66)
        XCTAssertEqual(fit.size, .init(body: 420, foot: 66))
        fit.appear(second)
        XCTAssertEqual(fit.size.body, 420, "Nothing moves before the new page is measured")
        fit.measure(second, body: 700)
        XCTAssertEqual(fit.size, .init(body: 700, foot: 0))
        fit.disappear(second)
        XCTAssertEqual(fit.size, .init(body: 420, foot: 66))
        fit.measure(first, body: 9000)
        XCTAssertEqual(fit.size.body, 1600)
    }

    func testTheSearchAndTheButtonCountForTheHeight() {
        let fit = PortalSheetFit(), page = UUID()
        fit.appear(page)
        fit.measure(page, head: 54)
        fit.measure(page, foot: 66)
        XCTAssertEqual(fit.height, 344, "The page itself is not measured yet")
        fit.measure(page, body: 400)
        XCTAssertEqual(fit.height, 54 + 400 + 66 + PortalSheetBar.shared.height)
        fit.measure(page, head: 0)
        XCTAssertEqual(fit.height, 400 + 66 + PortalSheetBar.shared.height)
        XCTAssertEqual(PortalSheetFit.height(.infinity), 344)
        XCTAssertEqual(PortalSheetFit.height(38), 156)
        XCTAssertEqual(PortalSheetFit.height(185.5), 256)
        XCTAssertEqual(PortalSheetFit.height(185.5, bar: 74), 260, "The largest phones have a higher title bar")
    }

    func testASheetGoesToTheEndOfAnOpeningAtOnceAndASearchedListNeverGetsShorter() {
        let fit = PortalSheetFit(), page = UUID()
        fit.appear(page)
        fit.measure(page, body: 400)
        let opening = UUID(), closing = UUID()
        fit.follow(opening) { 130 }
        fit.follow(closing) { -50 }
        fit.measure(page, body: 420)
        XCTAssertEqual(fit.size.body, 500)
        fit.follow(opening, left: nil)
        fit.follow(closing, left: nil)
        fit.measure(page, body: 500)
        XCTAssertEqual(fit.size.body, 500)
        fit.measure(page, body: 200, keepsHeight: true)
        XCTAssertEqual(fit.size.body, 500)
        fit.measure(page, body: 200)
        XCTAssertEqual(fit.size.body, 200)
    }
}
