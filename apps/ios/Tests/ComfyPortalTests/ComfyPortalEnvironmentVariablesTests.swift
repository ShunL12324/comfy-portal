import XCTest
@testable import ComfyPortal

final class ComfyPortalEnvironmentVariablesTests: XCTestCase {
    private func legacy(_ service: ExternalKeyService) -> String { KeychainStore.externalKeyAccount(service: service) }

    func testNamesAcceptCapitalsDigitsAndUnderscoresOnly() {
        for name in ["HF_TOKEN", "_PRIVATE", "A1", "CIVITAI_API_TOKEN"] {
            XCTAssertTrue(PortalEnvironmentVariables.isValidName(name), name)
        }
        for name in ["", "hf_token", "1TOKEN", "HF-TOKEN", "HF TOKEN", "TOKÉN", "A.B"] {
            XCTAssertFalse(PortalEnvironmentVariables.isValidName(name), name)
        }
        XCTAssertEqual(PortalEnvironmentVariables.normalizedName("hf token-2"), "HF_TOKEN_2")
    }

    func testSaveListsSortedNamesAndRejectsDuplicatesAndInvalidNames() throws {
        let env = PortalEnvironmentVariables(secrets: InMemorySecretStore())
        try env.save(name: "ZED", value: "z")
        try env.save(name: "ALPHA", value: " a \n")
        XCTAssertEqual(try env.names(), ["ALPHA", "ZED"])
        XCTAssertEqual(env.value("ALPHA"), "a")
        XCTAssertThrowsError(try env.save(name: "ALPHA", value: "again")) {
            XCTAssertEqual($0 as? EnvironmentVariableError, .duplicateName("ALPHA"))
        }
        XCTAssertThrowsError(try env.save(name: "lower", value: "x")) {
            XCTAssertEqual($0 as? EnvironmentVariableError, .invalidName)
        }
        XCTAssertThrowsError(try env.save(name: "EMPTY", value: "  ")) {
            XCTAssertEqual($0 as? EnvironmentVariableError, .emptyValue)
        }
        XCTAssertEqual(try env.names(), ["ALPHA", "ZED"])
    }

    func testRenameKeepsSavedValueAndRemovesOldName() throws {
        let secrets = InMemorySecretStore()
        let env = PortalEnvironmentVariables(secrets: secrets)
        try env.save(name: "HUGGINGFACE_TOKEN", value: "hf-secret")
        try env.save(name: "HF_TOKEN", value: "", replacing: "HUGGINGFACE_TOKEN")
        XCTAssertEqual(try env.names(), ["HF_TOKEN"])
        XCTAssertEqual(env.value("HF_TOKEN"), "hf-secret")
        XCTAssertNil(secrets.readSecret(account: PortalEnvironmentVariables.account("HUGGINGFACE_TOKEN")))
        try env.save(name: "HF_TOKEN", value: "replaced", replacing: "HF_TOKEN")
        XCTAssertEqual(env.value("HF_TOKEN"), "replaced")
        XCTAssertEqual(try env.names(), ["HF_TOKEN"])
    }

    func testRemoveKeepsNameWhenKeychainCannotConfirm() throws {
        let secrets = InMemorySecretStore()
        let env = PortalEnvironmentVariables(secrets: secrets)
        try env.save(name: "ONE", value: "1")
        try env.save(name: "TWO", value: "2")
        secrets.failNextDelete = true
        XCTAssertFalse(env.remove("ONE"))
        XCTAssertEqual(try env.names(), ["ONE", "TWO"])
        XCTAssertTrue(env.remove("ONE"))
        XCTAssertTrue(env.remove("TWO"))
        XCTAssertEqual(try env.names(), [])
        XCTAssertNil(secrets.readSecret(account: PortalEnvironmentVariables.indexAccount))
    }

    func testDownloadTokensReadConventionNameThenAliases() throws {
        let env = PortalEnvironmentVariables(secrets: InMemorySecretStore())
        XCTAssertNil(env.token(for: .huggingFace))
        try env.save(name: "HUGGINGFACE_TOKEN", value: "alias")
        try env.save(name: "CIVITAI_TOKEN", value: "civ-alias")
        XCTAssertEqual(env.token(for: .huggingFace), "alias")
        XCTAssertEqual(env.token(for: .civitai), "civ-alias")
        try env.save(name: "HF_TOKEN", value: "primary")
        XCTAssertEqual(env.token(for: .huggingFace), "primary")
        XCTAssertNil(env.token(for: .aiProvider))
        XCTAssertEqual(ExternalKeyService.downloadService(forEnvironmentName: "CIVITAI_API_TOKEN"), .civitai)
        XCTAssertNil(ExternalKeyService.downloadService(forEnvironmentName: "OPENAI_API_KEY"))
    }

    func testMigrationMovesLegacyKeysOnceAndIsIdempotent() throws {
        let secrets = InMemorySecretStore()
        try secrets.saveSecret("hf-legacy", account: legacy(.huggingFace))
        try secrets.saveSecret("civ-legacy", account: legacy(.civitai))
        let env = PortalEnvironmentVariables(secrets: secrets)

        XCTAssertEqual(env.migrateLegacyKeys(), ["HF_TOKEN", "CIVITAI_API_TOKEN"])
        XCTAssertEqual(try env.names(), ["CIVITAI_API_TOKEN", "HF_TOKEN"])
        XCTAssertEqual(env.value("HF_TOKEN"), "hf-legacy")
        XCTAssertEqual(env.value("CIVITAI_API_TOKEN"), "civ-legacy")
        XCTAssertNil(secrets.readSecret(account: legacy(.huggingFace)))
        XCTAssertNil(secrets.readSecret(account: legacy(.civitai)))

        XCTAssertEqual(env.migrateLegacyKeys(), [])
        XCTAssertEqual(try env.names(), ["CIVITAI_API_TOKEN", "HF_TOKEN"])
        XCTAssertEqual(env.value("HF_TOKEN"), "hf-legacy")
    }

    func testMigrationKeepsVariableTheUserAlreadySet() throws {
        let secrets = InMemorySecretStore()
        let env = PortalEnvironmentVariables(secrets: secrets)
        try env.save(name: "HUGGINGFACE_TOKEN", value: "mine")
        try secrets.saveSecret("hf-legacy", account: legacy(.huggingFace))

        XCTAssertEqual(env.migrateLegacyKeys(), [])
        XCTAssertEqual(try env.names(), ["HUGGINGFACE_TOKEN"])
        XCTAssertEqual(env.token(for: .huggingFace), "mine")
        XCTAssertNil(secrets.readSecret(account: legacy(.huggingFace)))
    }

    func testMigrationRetriesWhenSavingFails() throws {
        let secrets = InMemorySecretStore()
        try secrets.saveSecret("civ-legacy", account: legacy(.civitai))
        let env = PortalEnvironmentVariables(secrets: secrets)
        secrets.failNextSave = true
        XCTAssertEqual(env.migrateLegacyKeys(), [])
        XCTAssertEqual(secrets.readSecret(account: legacy(.civitai)), "civ-legacy")
        XCTAssertEqual(env.migrateLegacyKeys(), ["CIVITAI_API_TOKEN"])
        XCTAssertEqual(env.token(for: .civitai), "civ-legacy")
    }

    @MainActor
    func testAppStoreMigratesOnLaunchAndAgentReadsVariables() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let secrets = InMemorySecretStore()
        try secrets.saveSecret("hf-legacy", account: legacy(.huggingFace))
        let store = AppStore(persistence: PortalPersistence(directory: directory), secrets: secrets, autoRecoverJobs: false)
        XCTAssertEqual(try store.environmentVariables.names(), ["HF_TOKEN"])
        XCTAssertEqual(store.environmentVariables.token(for: .huggingFace), "hf-legacy")
        XCTAssertNil(secrets.readSecret(account: legacy(.huggingFace)))
    }
}
