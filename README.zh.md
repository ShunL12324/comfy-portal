<div align="center">
  <a href="https://shunl12324.github.io/comfy-portal/zh/#film"><img src="repo-assets/readme/film.webp" width="100%" alt="App 图标化为一圈圈光环，肖像从噪点中成形，作品环绕在它四周。点按可观看影片。"></a>
  <h1>Comfy Portal</h1>
  <p><b>ComfyUI，尽在 iPhone 与 iPad</b></p>
  <p>
    <a href="https://apps.apple.com/us/app/comfy-portal/id6741044736"><img src="repo-assets/badges/app-store.svg" alt="在 App Store 下载" height="44"></a>
    <br><sub>2.0 即将推出，App Store 目前提供 1.1.0。</sub>
  </p>
  <p>
    <a href="https://shunl12324.github.io/comfy-portal/zh/#film">观看影片</a> ·
    <a href="https://shunl12324.github.io/comfy-portal/zh/">官网</a> ·
    <a href="https://shunl12324.github.io/comfy-portal/zh/guide/">指南</a> ·
    <a href="README.md">English</a>
  </p>
</div>

Comfy Portal 连接你自己的 [ComfyUI](https://github.com/comfyanonymous/ComfyUI) 服务器。家中、工作室，或是云端。打开工作流，调好要紧的，然后生成。运算交给服务器，作品来到你手中。

需搭配自有 ComfyUI 服务器使用。App 不含服务器，也不含 AI 模型。

## 整个工作流，一页掌握

常用的参数固定在眼前，其余的收起来。提示词、模型、尺寸、种子、图片，各有顺手的控件。运行到哪一步，一目了然。服务器开启预览后，还能看着画面成形。多个任务依次排队，谁在等候，清清楚楚。

<p align="center">
  <img src="repo-assets/readme/01-in-your-hand-zh.webp" width="32%" alt="服务器上的工作流，最近使用的一个带着大图排在最前">
  <img src="repo-assets/readme/05-set-what-matters-zh.webp" width="32%" alt="一个工作流：提示词、步数刻度、LoRA，以及 Generate 按钮">
  <img src="repo-assets/readme/02-take-shape-zh.webp" width="32%" alt="一幅肖像从噪点中显现，进行到第 15 步，共 20 步">
</p>

## 每一幅作品，井然有序

图片与视频同在一处，按日期排好。每件作品用了什么参数，随时可查。运行时离开 App 也无妨，回来时，结果已在等你。存到照片，或分享出去。

<p align="center">
  <img src="repo-assets/readme/03-in-order-zh.webp" width="97%" alt="iPad 上的图库，图片与视频按日期排列">
</p>

## 出了状况？问问 Agent

它会查明运行为何失败，修改工作流，查看服务器状态。它对工作流的改动，可以撤销。AI 服务商由你选择，使用你自己的 API 密钥。令牌与密钥，存于钥匙串。

<p align="center">
  <img src="repo-assets/readme/06-ask-the-agent-zh.webp" width="32%" alt="Agent 发现缺少模型，换上另一个，并重新运行">
  <img src="repo-assets/readme/04-connect-zh.webp" width="32%" alt="服务器列表，以及当前服务器的显存用量">
</p>

## 2.0 即将推出

Comfy Portal 2.0，为 iPhone 与 iPad 全新原生打造。全新设计，浅色深色皆宜。新增任务队列，图库与 Agent 焕然一新。首次打开时，1.1 版的服务器、工作流、作品与设置将自动搬过来。App 界面目前为英文。

| 你的设备 | 版本 | 下载 |
| :-- | :-- | :-- |
| iOS 26.1 及更高版本的 iPhone 与 iPad | **2.0** | 即将登陆 App Store |
| iOS 15.1 及更高版本的 iPhone 与 iPad | 1.1.0，目前的 App | [App Store](https://apps.apple.com/us/app/comfy-portal/id6741044736) |
| Android | 1.1.0，目前的 App | [Releases 中的 APK](https://github.com/ShunL12324/comfy-portal/releases/tag/release-v1.1.0) |

1.1.0 的设计与功能，和此处所示有所不同，[添加服务器的步骤](<https://shunl12324.github.io/comfy-portal/zh/guide/faq#_1-1-0-版>)也略有差别。各版本的更新内容，请见 [Releases](https://github.com/ShunL12324/comfy-portal/releases)。

## 连上你的服务器

1. **启动 ComfyUI**，并允许其他设备访问：
   ```bash
   python main.py --listen 0.0.0.0 --port 8188
   ```
2. **填写地址。** 在 App 中轻点 Add Server，填入地址，例如 `192.168.1.20:8188`。
3. **带上工作流。** 从文件或剪贴板导入，也可从模板开始。

详细步骤，请见对应指南：[在家中](https://shunl12324.github.io/comfy-portal/zh/guide/local-server)、[在自己的主机上](https://shunl12324.github.io/comfy-portal/zh/guide/remote-server)、[在 RunPod 上](https://shunl12324.github.io/comfy-portal/zh/guide/remote-server-runpod)。

### 同步服务器上的工作流

安装 ComfyUI 扩展 [Comfy Portal Endpoint](https://github.com/ShunL12324/comfy-portal-endpoint)，服务器上保存的工作流，无需导出即可打开。在 ComfyUI Manager 中搜索 `comfy-portal-endpoint`，或克隆到 `custom_nodes`。

## 疑问与反馈

请先查看[常见问题](https://shunl12324.github.io/comfy-portal/zh/guide/faq)。如需反馈问题或提出建议，欢迎[提交 Issue](https://github.com/ShunL12324/comfy-portal/issues)，或写信至 liushun0574@gmail.com。

## 开发

| 文件夹 | 内容 |
| :-- | :-- |
| [`apps/ios`](apps/ios) | iPhone 与 iPad 上的 Comfy Portal 2.0，使用 Swift 与 SwiftUI |
| [`apps/react-native`](apps/react-native) | Expo 版：1.1.0 及其后续改动，Android 仍使用此版本 |
| [`shared`](shared) | 小型演示服务器、示例工作流与设计变量 |
| [`site`](site) 与 [`docs`](docs) | 官网、隐私政策与服务条款 |

**iPhone 与 iPad**：需要 Xcode 27。在模拟器中运行，无需开发者账户：

```bash
bash scripts/ios-build.sh build   # 构建 App
bash scripts/ios-build.sh test    # 运行测试
```

如需运行 App，请用 Xcode 打开 `apps/ios/ComfyPortal.xcodeproj`。如需装到自己的设备，请改用你自己的团队、Bundle ID 与 App Group。[代码说明（英文）](apps/ios/README.md)

**Android**：需要 Node.js 22、pnpm 10 与 Android Studio：

```bash
cd apps/react-native
pnpm install
npx expo run:android
```

## 许可

个人与教育用途免费。商业用途需另行取得许可，详见 [LICENSE](LICENSE)。

Comfy Portal 是独立开发的 App，与 ComfyUI 官方无关联。[隐私政策](https://shunl12324.github.io/comfy-portal/zh/privacy) · [服务条款](https://shunl12324.github.io/comfy-portal/zh/terms)
