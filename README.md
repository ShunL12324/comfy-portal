<div align="center">
  <a href="https://shunl12324.github.io/comfy-portal/#film"><img src="repo-assets/readme/film.webp" width="100%" alt="The app icon opens into rings of light, a portrait takes shape out of noise, and pictures gather around it. Opens the film."></a>
  <h1>Comfy Portal</h1>
  <p><b>ComfyUI on iPhone and iPad</b></p>
  <p>
    <a href="https://apps.apple.com/us/app/comfy-portal/id6741044736"><img src="repo-assets/badges/app-store.svg" alt="Download on the App Store" height="44"></a>
    <br><sub>Version 2.0 is coming soon. The App Store has 1.1.0 today.</sub>
  </p>
  <p>
    <a href="https://shunl12324.github.io/comfy-portal/#film">Watch the film</a> ·
    <a href="https://shunl12324.github.io/comfy-portal/">Website</a> ·
    <a href="https://shunl12324.github.io/comfy-portal/guide/">Guide</a> ·
    <a href="README.zh.md">简体中文</a>
  </p>
</div>

Comfy Portal connects to the [ComfyUI](https://github.com/comfyanonymous/ComfyUI) server you run: at home, in the studio or in the cloud. Open a workflow, set what matters and generate. The work happens on your server. The result comes to your hand.

You need your own ComfyUI server. The app does not include one, and it contains no AI models.

## Your workflow, on one page

Pin the settings you use and leave the rest out of sight. Prompts, models, sizes, seeds and images each have a control made for them. Follow each step of a run, with a preview when your server provides one, and line up several runs in the queue.

<p align="center">
  <img src="repo-assets/readme/01-in-your-hand-en.webp" width="32%" alt="The workflows on a server, the latest one with its picture on top">
  <img src="repo-assets/readme/05-set-what-matters-en.webp" width="32%" alt="A workflow with its prompt, a dial for the steps, a LoRA and the Generate button">
  <img src="repo-assets/readme/02-take-shape-en.webp" width="32%" alt="A portrait appears out of noise at step 15 of 20">
</p>

## Every result, in order

Images and videos in one gallery, sorted by date, each with the settings behind it. Leave the app during a run and find the results when you come back. Save them to Photos or share them.

<p align="center">
  <img src="repo-assets/readme/03-in-order-en.webp" width="97%" alt="The gallery on iPad, with images and videos sorted by date">
</p>

## Something fails? Ask the agent

The agent finds out why a run failed, changes the workflow and checks the server. You can undo the edits it makes to a workflow. It works with the AI provider you choose, using your own API key. Keys and server tokens are kept in Keychain.

<p align="center">
  <img src="repo-assets/readme/06-ask-the-agent-en.webp" width="32%" alt="The agent finds a missing model, switches to another one and runs the workflow again">
  <img src="repo-assets/readme/04-connect-en.webp" width="32%" alt="The list of servers, with the graphics memory of the one in use">
</p>

## Coming in 2.0

Comfy Portal 2.0 is a new native app for iPhone and iPad, with a new design in light and dark, a queue, a new gallery and new agent tools. Your servers, workflows, results and settings from 1.1 will move over the first time you open it.

| Your device | Version | Get it from |
| :-- | :-- | :-- |
| iPhone and iPad, iOS 26.1 or later | **2.0** | Coming soon to the App Store |
| iPhone and iPad, iOS 15.1 or later | 1.1.0, the current app | [App Store](https://apps.apple.com/us/app/comfy-portal/id6741044736) |
| Android | 1.1.0, the current app | [APK on Releases](https://github.com/ShunL12324/comfy-portal/releases/tag/release-v1.1.0) |

Version 1.1.0 has a different design and different features from those shown here, and [adds a server a little differently](https://shunl12324.github.io/comfy-portal/guide/faq#version-1-1-0). See [Releases](https://github.com/ShunL12324/comfy-portal/releases) for what changed in each version.

## Connect a server

1. **Start ComfyUI** so that other devices can reach it:
   ```bash
   python main.py --listen 0.0.0.0 --port 8188
   ```
2. **Add its address.** In the app, tap Add Server and enter the address, for example `192.168.1.20:8188`.
3. **Bring your workflows.** Import one from a file or the clipboard, or start from a template.

There is a guide for each place: [at home](https://shunl12324.github.io/comfy-portal/guide/local-server), [on your own host](https://shunl12324.github.io/comfy-portal/guide/remote-server) and [on RunPod](https://shunl12324.github.io/comfy-portal/guide/remote-server-runpod).

### Sync the workflows on your server

Install [Comfy Portal Endpoint](https://github.com/ShunL12324/comfy-portal-endpoint), a ComfyUI extension, to open the workflows saved on your server without exporting them. Search for `comfy-portal-endpoint` in ComfyUI Manager, or clone it into `custom_nodes`.

## Questions

Start with the [FAQ](https://shunl12324.github.io/comfy-portal/guide/faq). To report a problem or suggest something, [open an issue](https://github.com/ShunL12324/comfy-portal/issues) or write to liushun0574@gmail.com.

## Development

| Folder | What is in it |
| :-- | :-- |
| [`apps/ios`](apps/ios) | Comfy Portal 2.0 for iPhone and iPad, in Swift and SwiftUI |
| [`apps/react-native`](apps/react-native) | The Expo app: version 1.1.0 with later changes, still the app for Android |
| [`shared`](shared) | A small demo server, sample workflows and design tokens |
| [`site`](site) and [`docs`](docs) | The website, the privacy policy and the terms |

**iPhone and iPad.** You need Xcode 27. The simulator needs no developer account:

```bash
bash scripts/ios-build.sh build   # builds the app
bash scripts/ios-build.sh test    # runs the tests
```

To run the app, open `apps/ios/ComfyPortal.xcodeproj` in Xcode. For your own device, set your team, bundle ID and App Group. [More about the code](apps/ios/README.md)

**Android.** You need Node.js 22, pnpm 10 and Android Studio:

```bash
cd apps/react-native
pnpm install
npx expo run:android
```

## License

Free for personal and educational use. Commercial use needs a separate license. See [LICENSE](LICENSE).

Comfy Portal is an independent app. It is not affiliated with ComfyUI. [Privacy](https://shunl12324.github.io/comfy-portal/privacy) · [Terms](https://shunl12324.github.io/comfy-portal/terms)
