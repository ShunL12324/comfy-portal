import UIKit
import UniformTypeIdentifiers

/// Native iOS Share Extension for Comfy Portal (`com.sillyl12324.comfy-portal.expo-sharing-extension`).
/// Hands off shared ComfyUI API JSON workflows or reference images (of any size) via the private App Group
/// container (`ShareHandoffStore`), passing ONLY an opaque UUID token in `comfyportal://share?token=...`.
/// Never embeds raw file contents in URLs and never silently drops large files.
final class ShareViewController: UIViewController {
    private var didStartHandling = false
    private var isCancelled = false
    private var stagedToken: String?

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !didStartHandling else { return }
        didStartHandling = true
        handleSharedItems()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if isBeingDismissed && stagedToken != nil && isCancelled {
            cleanupStaged()
        }
    }

    private func handleSharedItems() {
        guard let item = extensionContext?.inputItems.first as? NSExtensionItem,
              let providers = item.attachments, !providers.isEmpty else {
            cancelExtension()
            return
        }

        if let jsonProvider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.json.identifier) }) {
            loadAndStage(provider: jsonProvider, typeIdentifier: UTType.json.identifier, fallbackExt: "json")
        } else if let imageProvider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }) {
            loadAndStage(provider: imageProvider, typeIdentifier: UTType.image.identifier, fallbackExt: "png")
        } else {
            presentErrorAndCancel(message: "Only ComfyUI workflow JSON files and images can be imported into Comfy Portal.")
        }
    }

    private func loadAndStage(provider: NSItemProvider, typeIdentifier: String, fallbackExt: String) {
        provider.loadFileRepresentation(forTypeIdentifier: typeIdentifier) { [weak self] url, error in
            guard let self else { return }
            guard !self.isCancelled else { return }
            guard let url, let data = try? Data(contentsOf: url) else {
                let msg = error?.localizedDescription ?? "Couldn't read the shared file."
                DispatchQueue.main.async { self.presentErrorAndCancel(message: msg) }
                return
            }

            let ext = url.pathExtension.isEmpty ? fallbackExt : url.pathExtension.lowercased()
            let filename = url.lastPathComponent.isEmpty ? "Shared.\(ext)" : url.lastPathComponent

            do {
                let staged = try ShareHandoffStore.stagePayload(data: data, filename: filename, ext: ext)
                DispatchQueue.main.async {
                    guard !self.isCancelled else {
                        ShareHandoffStore.cancelStaged(token: staged.token)
                        return
                    }
                    self.stagedToken = staged.token
                    self.openHostApp(url: staged.handoffURL) { opened in
                        if opened {
                            self.stagedToken = nil
                            self.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
                        } else {
                            self.cleanupStaged()
                            self.presentErrorAndCancel(message: "Couldn't open Comfy Portal. Open the file directly in Comfy Portal from Files.")
                        }
                    }
                }
            } catch {
                DispatchQueue.main.async {
                    self.presentErrorAndCancel(message: error.localizedDescription)
                }
            }
        }
    }

    private func openHostApp(url: URL, completion: @escaping (Bool) -> Void) {
        // Use sanctioned extensionContext API only (never traverse responder chain for UIApplication in an extension).
        if let ctx = extensionContext {
            ctx.open(url, completionHandler: completion)
        } else {
            completion(false)
        }
    }

    private func presentErrorAndCancel(message: String) {
        let alert = UIAlertController(title: "Comfy Portal", message: message, preferredStyle: .alert)
        alert.view.tintColor = UIColor(named: "AccentColor") ?? .label
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
            self?.cancelExtension()
        })
        present(alert, animated: true)
    }

    private func cleanupStaged() {
        if let token = stagedToken {
            ShareHandoffStore.cancelStaged(token: token)
            stagedToken = nil
        }
    }

    private func cancelExtension() {
        isCancelled = true
        cleanupStaged()
        let err = NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError)
        extensionContext?.cancelRequest(withError: err)
    }
}
