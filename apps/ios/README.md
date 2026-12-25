# Comfy Portal for iPhone and iPad

The native app, in Swift and SwiftUI, for iOS and iPadOS 26.1 or later. It shares no code with the Expo app in `apps/react-native`.

## Where things are

**`Sources/Features`, the pages**
- `Root`: one frame for iPhone and iPad with the light, the pages, the top bar and the dock. The dock turns from tabs into the Agent's text field or into Generate.
- `Run`: the stage, Generate and one control for each kind of node. `NodeBench` is what every node control works on.
- `Queue`, `Gallery`, `Assets` and `Viewer`: what the server is making, what it has made, and the full-screen viewer they share.
- `Agent`: the conversation, its tool steps, and changes that can be undone.

**`Sources/DesignSystem`**: colours and type (`PortalTheme`), named motion (`PortalMotion`), the light (`PortalHalo`), the `PortalGlyph` icons, and the shared rows, forms, sheets and notices. `scripts/ios-build.sh lint` rejects SF Symbols, literal colours and springs written anywhere else.

**`Sources/Core`**
- `Comfy`: the client for ComfyUI over HTTP and WebSocket, the workflow parser, and the rules for slider or stepper.
- `Agent`: the client for the AI provider the user chose, and the tools the Agent can use. Edits to a workflow apply at once and can be undone; a deletion asks first.
- `Remote`: SSH to the machine behind a server, only where the user has set it up.
- `Secrets`: tokens and keys, in Keychain only. They are taken out of logs, and never follow a redirect to another host.
- `Storage`: workflows, results and settings as local files. `ExpoStorage` and `ExpoImport` take over the data of version 1.1.0 on the first launch.

**`ShareExtension`** receives workflows and pictures from other apps. Version 2.0 does not include it yet.

`Resources/PrivacyInfo.xcprivacy` also speaks for Sentry, which is linked in as source. Keep it in line with what `configureCrashReporting` sends.

## Build and test

You need Xcode 27. `ComfyPortal.xcodeproj` is made from `project.yml` by [XcodeGen](https://github.com/yonaskolb/XcodeGen) and is in the repository, so XcodeGen is only needed when files come or go.

```bash
bash scripts/ios-build.sh build              # simulator app in apps/ios/build
bash scripts/ios-build.sh test               # tests in the simulator
bash scripts/ios-build.sh archive-unsigned   # a Release build without a signature
```

`archive-signed` and `export-store` need the certificates of this app's team. To run your own copy on a device, set your team, bundle ID and App Group in `project.yml`, and the same App Group in `ShareHandoffStore.swift`.

## Try it without a ComfyUI server

```bash
python3 shared/scripts/mock-comfy-server.py --port 18188
```

Add the server `127.0.0.1:18188` in the simulator and import `shared/fixtures/cabin-workflow.json`. For previews, results and an Agent that answers from a script, use the [demo server](../../shared/demo-server).
