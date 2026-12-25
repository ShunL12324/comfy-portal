// A title may only break where a | stands.
const endpoint = 'https://github.com/ShunL12324/comfy-portal-endpoint'
const releases = 'https://github.com/ShunL12324/comfy-portal/releases'
const start = 'python main.py --listen 0.0.0.0 --port 8188'

export const copy = {
  en: {
    title: 'ComfyUI, |in your hand.',
    lead: 'Comfy Portal connects your iPhone and iPad to the ComfyUI server you run. Open a workflow, set what matters and generate.',
    appStore: 'Download on the App Store',
    setUp: 'Set up a server',
    guide: '/guide/',
    need: 'Requires your own ComfyUI server, and iOS 26.1 or iPadOS 26.1, or later.',
    watch: 'Watch the film',
    page: {
      title: 'Your workflow, on one page.',
      text: 'Pin the settings you use and leave the rest out of sight. Prompts, models, sizes, seeds and images each have a control made for them.',
      more: 'Import a workflow from a file or the clipboard, start from a template, or sync the ones saved on your server.',
      alt: 'A workflow in Comfy Portal: the prompt, the sampler with a dial for its steps, a LoRA and the Generate button'
    },
    shape: {
      title: 'Watch it take shape.',
      text: 'Follow each step of a run, with a preview when your server provides one. Line up several and see what is waiting.',
      more: 'Leave the app if you like. Your results are there when you come back.',
      alt: 'A portrait appears out of noise while the Generate button counts the steps'
    },
    gallery: {
      title: 'Every result, in order.',
      text: 'Images and videos in one gallery, sorted by date, each with the settings behind it. Save them to Photos or share them.',
      alt: 'The gallery on iPad, with images and videos sorted by date'
    },
    agent: {
      title: 'Something fails? |Ask the agent.',
      text: 'It finds out why a run failed, changes the workflow and checks the server. You can undo the edits it makes to a workflow.',
      more: 'It works with the AI provider you choose, using your own API key. Keys and tokens are kept in Keychain.',
      alt: 'The agent finds a missing model, switches the workflow to another one and runs it again'
    },
    connect: {
      title: 'Connect a server.',
      steps: [
        { name: 'Start ComfyUI', text: 'On your computer, let other devices reach it.', code: start },
        { name: 'Add its address', text: 'In the app, tap Add Server and enter the address, for example 192.168.1.20:8188.', code: '' },
        { name: 'Bring your workflows', text: 'Import one, or install the Comfy Portal Endpoint extension to sync those saved on the server.', code: '' }
      ],
      links: [
        { name: 'At home', href: '/guide/local-server' },
        { name: 'On your own host', href: '/guide/remote-server' },
        { name: 'On RunPod', href: '/guide/remote-server-runpod' },
        { name: 'Get the extension', href: endpoint }
      ],
      alt: 'The list of servers: Studio with its graphics memory, Home and Cloud'
    },
    versions: {
      title: 'Which version you get.',
      rows: [
        { device: 'iPhone and iPad with iOS 26.1 or later', version: '2.0', text: 'The new app, as shown on this page', link: 'App Store', href: 'https://apps.apple.com/us/app/comfy-portal/id6741044736' },
        { device: 'iPhone and iPad with an earlier iOS', version: '1.1.0', text: 'The previous app, if you have downloaded it before', link: 'App Store', href: 'https://apps.apple.com/us/app/comfy-portal/id6741044736' },
        { device: 'Android', version: '1.1.0', text: 'The previous app, as an APK file', link: 'Releases', href: releases + '/tag/release-v1.1.0' }
      ]
    },
    faq: { name: 'Questions and answers', href: '/guide/faq' },
    end: {
      title: 'Your server is waiting.',
      text: 'Comfy Portal is an independent app. It is not affiliated with ComfyUI.',
      issues: 'Report a problem'
    }
  },
  zh: {
    title: 'ComfyUI，|握在手中。',
    lead: 'Comfy Portal 让 iPhone 与 iPad 连上你自己的 ComfyUI 服务器。打开工作流，调好要紧的，然后生成。',
    appStore: '在 App Store 下载',
    setUp: '设置服务器',
    guide: '/zh/guide/local-server',
    need: '需搭配自有 ComfyUI 服务器使用，需要 iOS 26.1 或 iPadOS 26.1 及更高版本。',
    watch: '观看影片',
    page: {
      title: '整个工作流，|一页掌握。',
      text: '常用的参数固定在眼前，其余的收起来。提示词、模型、尺寸、种子、图片，各有顺手的控件。',
      more: '从文件或剪贴板导入工作流，从模板开始，或者同步服务器上保存的工作流。',
      alt: 'Comfy Portal 里的工作流：提示词、带步数刻度的采样器、LoRA，以及 Generate 按钮'
    },
    shape: {
      title: '看它，|渐渐成形。',
      text: '运行到哪一步，一目了然。服务器开启预览后，还能看着画面成形。多个任务依次排队，谁在等候，清清楚楚。',
      more: '离开 App 也无妨，回来时，结果已在等你。',
      alt: '一幅肖像从噪点中显现，Generate 按钮显示进行到第几步'
    },
    gallery: {
      title: '每一幅作品，|井然有序。',
      text: '图片与视频同在一处，按日期排好。每件作品用了什么参数，随时可查。存到照片，或分享出去。',
      alt: 'iPad 上的图库，图片与视频按日期排列'
    },
    agent: {
      title: '出了状况？|问问 Agent。',
      text: '它会查明运行为何失败，修改工作流，查看服务器状态。它对工作流的改动，可以撤销。',
      more: 'AI 服务商由你选择，使用你自己的 API 密钥。令牌与密钥，存于钥匙串。',
      alt: 'Agent 发现缺少模型，为工作流换上另一个，并重新运行'
    },
    connect: {
      title: '连上|你的服务器。',
      steps: [
        { name: '启动 ComfyUI', text: '在电脑上运行，并允许其他设备访问。', code: start },
        { name: '填写地址', text: '在 App 中轻点 Add Server，填入地址，例如 192.168.1.20:8188。', code: '' },
        { name: '带上工作流', text: '导入一个工作流，或安装 Comfy Portal Endpoint 扩展，同步服务器上保存的工作流。', code: '' }
      ],
      links: [
        { name: '在家中', href: '/zh/guide/local-server' },
        { name: '在自己的主机上', href: '/zh/guide/remote-server' },
        { name: '在 RunPod 上', href: '/zh/guide/remote-server-runpod' },
        { name: '获取扩展', href: endpoint }
      ],
      alt: '服务器列表：Studio 与它的显存用量，以及 Home 和 Cloud'
    },
    versions: {
      title: '你的设备，|适用哪个版本。',
      rows: [
        { device: 'iOS 26.1 及更高版本的 iPhone 与 iPad', version: '2.0', text: '全新 App，即本页所示', link: 'App Store', href: 'https://apps.apple.com/us/app/comfy-portal/id6741044736' },
        { device: '较早版本 iOS 的 iPhone 与 iPad', version: '1.1.0', text: '上一代 App，限以前下载过的账户', link: 'App Store', href: 'https://apps.apple.com/us/app/comfy-portal/id6741044736' },
        { device: 'Android', version: '1.1.0', text: '上一代 App，提供 APK 安装包', link: 'Releases', href: releases + '/tag/release-v1.1.0' }
      ]
    },
    faq: { name: '常见问题', href: '/zh/guide/faq' },
    end: {
      title: '你的服务器，|在等你。',
      text: 'App 界面目前为英文。Comfy Portal 是独立开发的 App，与 ComfyUI 官方无关联。',
      issues: '反馈问题'
    }
  }
}
