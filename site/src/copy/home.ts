// The words of the home page. A title may only break where a | stands.
export type Lang = 'en' | 'zh';
export const APP_STORE = 'https://apps.apple.com/us/app/comfy-portal/id6741044736';
export const REPO = 'https://github.com/ShunL12324/comfy-portal';
export const ENDPOINT = 'https://github.com/ShunL12324/comfy-portal-endpoint';
export const RELEASES = `${REPO}/releases/tag/release-v1.1.0`;
export const START = 'python main.py --listen 0.0.0.0 --port 8188';

export const home = {
  en: {
    head: { title: 'Comfy Portal: ComfyUI on iPhone and iPad', text: 'Comfy Portal connects your iPhone and iPad to the ComfyUI server you run. Open a workflow, set what matters and generate.' },
    title: 'ComfyUI, |in your hand.',
    lead: 'Comfy Portal connects your iPhone and iPad to the ComfyUI server you run. Open a workflow, set what matters and generate.',
    watch: 'Watch the film',
    stage: 'An iPhone with the Comfy Portal gallery stands in the middle of three rings of pictures.',
    page: {
      title: 'Your workflow, |on one page.',
      text: 'Pin the settings you use and leave the rest out of sight. Prompts, models, sizes, seeds and images each have a control made for them.',
      more: 'Import a workflow from a file or the clipboard, start from a template, or sync the ones saved on your server.',
      alt: 'The nodes of a workflow leave their cables and settle on one page in the app: the prompt, the sampler and a LoRA.',
    },
    shape: {
      title: 'Watch it |take shape.',
      text: 'Follow each step of a run, with a preview when your server provides one. Line up several and see what is waiting.',
      more: 'Leave the app if you like. Your results are there when you come back.',
      alt: 'A wall of noise settles from top to bottom and becomes the portrait of a woman.',
    },
    gallery: {
      title: 'Every result, in order.',
      text: 'Images and videos in one gallery, sorted by date, each with the settings behind it. Save them to Photos or share them.',
      alt: 'Loose pictures fly into the gallery on an iPad and lie there sorted by date.',
    },
    agent: {
      title: 'Something fails? |Ask the agent.',
      text: 'It finds out why a run failed, changes the workflow and checks the server. You can undo the edits it makes to a workflow.',
      more: 'It works with the AI provider you choose, using your own API key. Keys and tokens are kept in Keychain.',
      alt: 'The agent finds a missing model, switches the workflow to another one and runs it again.',
    },
    connect: {
      title: 'Connect a server.',
      steps: [
        { name: 'Start ComfyUI', text: 'On your computer, let other devices reach it.', code: START },
        { name: 'Add its address', text: 'In the app, tap Add Server and enter the address, for example 192.168.1.20:8188.', code: '' },
        { name: 'Bring your workflows', text: 'Import one, or install the Comfy Portal Endpoint extension to sync those saved on the server.', code: '' },
      ],
      where: 'Step by step',
      links: [
        { name: 'At home', href: '/guide/local-server' },
        { name: 'On your own host', href: '/guide/remote-server' },
        { name: 'On RunPod', href: '/guide/remote-server-runpod' },
      ],
      alt: 'The list of servers in the app: Studio with its graphics memory, Home and Cloud.',
    },
    versions: {
      title: 'Which version |you get.',
      rows: [
        { device: 'iPhone and iPad with iOS 26.1 or later', version: '2.0', text: 'The new app, as shown on this page', link: 'App Store', href: APP_STORE },
        { device: 'iPhone and iPad with an earlier iOS', version: '1.1.0', text: 'The previous app, if you have downloaded it before', link: 'App Store', href: APP_STORE },
        { device: 'Android', version: '1.1.0', text: 'The previous app, as an APK file', link: 'Releases', href: RELEASES },
      ],
    },
    questions: {
      title: 'Questions, |answered.',
      list: [
        { q: 'Why can’t the app reach my server?', a: 'Open the same address in Safari on the same device. If Safari can’t open it, the cause is on the computer or the network. If it can, check that Local Network is on for Comfy Portal in the iOS Settings app.' },
        { q: 'Does a run stop when I leave the app?', a: 'No. It runs on your server. The app gets the result when you come back.' },
        { q: 'What does Agent send, and where?', a: 'Your messages and what is needed to answer them go directly from your device to the provider you chose. The app asks for your permission first.' },
        { q: 'What moves over when I update from 1.1.0 to 2.0?', a: 'Your servers with their tokens, workflows, results, AI settings and appearance. Conversations with Agent don’t move over.' },
      ],
      all: 'All questions',
      href: '/guide/faq',
    },
    end: {
      title: 'Your server |is waiting.',
      need: 'Requires your own ComfyUI server, and iOS 26.1 or iPadOS 26.1, or later.',
      free: 'Comfy Portal is an independent app. It is not affiliated with ComfyUI.',
    },
  },
  zh: {
    head: { title: 'Comfy Portal：ComfyUI，尽在 iPhone 与 iPad', text: 'Comfy Portal 让 iPhone 与 iPad 连上你自己的 ComfyUI 服务器。打开工作流，调好要紧的，然后生成。' },
    title: 'ComfyUI，|握在手中。',
    lead: 'Comfy Portal 让 iPhone 与 iPad 连上你自己的 ComfyUI 服务器。|打开工作流，调好要紧的，然后生成。',
    watch: '观看影片',
    stage: '一部 iPhone 立在三圈作品中间，屏幕上是 Comfy Portal 的图库。',
    page: {
      title: '整个工作流，|一页掌握。',
      text: '常用的参数固定在眼前，其余的收起来。提示词、模型、尺寸、种子、图片，各有顺手的控件。',
      more: '从文件或剪贴板导入工作流，从模板开始，或者同步服务器上保存的工作流。',
      alt: '工作流的节点脱开连线，落到 App 的一页里：提示词、采样器和 LoRA。',
    },
    shape: {
      title: '看它，|渐渐成形。',
      text: '运行到哪一步，一目了然。服务器开启预览后，还能看着画面成形。多个任务依次排队，谁在等候，清清楚楚。',
      more: '离开 App 也无妨，回来时，结果已在等你。',
      alt: '一面噪点墙从上到下渐渐平息，变成一位女性的肖像。',
    },
    gallery: {
      title: '每一幅作品，|井然有序。',
      text: '图片与视频同在一处，按日期排好。每件作品用了什么参数，随时可查。|存到照片，或分享出去。',
      alt: '散落的作品飞进 iPad 上的图库，按日期排好。',
    },
    agent: {
      title: '出了状况？|问问 Agent。',
      text: '它会查明运行为何失败，修改工作流，查看服务器状态。它对工作流的改动，可以撤销。',
      more: 'AI 服务商由你选择，使用你自己的 API 密钥。令牌与密钥，存于钥匙串。',
      alt: 'Agent 发现缺少模型，为工作流换上另一个，并重新运行。',
    },
    connect: {
      title: '连上|你的服务器。',
      steps: [
        { name: '启动 ComfyUI', text: '在电脑上运行，并允许其他设备访问。', code: START },
        { name: '填写地址', text: '在 App 中轻点 Add Server，填入地址，例如 192.168.1.20:8188。', code: '' },
        { name: '带上工作流', text: '导入一个工作流，或安装 Comfy Portal Endpoint 扩展，同步服务器上保存的工作流。', code: '' },
      ],
      where: '分步指南',
      links: [
        { name: '在家中', href: '/zh/guide/local-server' },
        { name: '在自己的主机上', href: '/zh/guide/remote-server' },
        { name: '在 RunPod 上', href: '/zh/guide/remote-server-runpod' },
      ],
      alt: 'App 里的服务器列表：Studio 与它的显存用量，以及 Home 和 Cloud。',
    },
    versions: {
      title: '你的设备，|适用哪个版本。',
      rows: [
        { device: 'iOS 26.1 及更高版本的 iPhone 与 iPad', version: '2.0', text: '全新 App，即本页所示', link: 'App Store', href: APP_STORE },
        { device: '较早版本 iOS 的 iPhone 与 iPad', version: '1.1.0', text: '上一代 App，限以前下载过的账户', link: 'App Store', href: APP_STORE },
        { device: 'Android', version: '1.1.0', text: '上一代 App，提供 APK 安装包', link: 'Releases', href: RELEASES },
      ],
    },
    questions: {
      title: '你想知道的，|都在这里。',
      list: [
        { q: '为什么 App 连不上我的服务器？', a: '在同一台设备的 Safari 浏览器中打开这个地址。如果也打不开，问题出在电脑或网络上。如果能打开，请前往 iOS 的“设置”，确认已为 Comfy Portal 打开“本地网络”。' },
        { q: '离开 App，运行会停止吗？', a: '不会。工作流在你的服务器上运行，回到 App 时，就能看到结果。' },
        { q: 'Agent 会发送什么？发给谁？', a: '你的消息，以及回答所需的内容，会从你的设备直接发送给你选择的服务商。App 会先征得你的许可。' },
        { q: '从 1.1.0 更新到 2.0，哪些内容会保留？', a: '服务器及其令牌、工作流、作品、AI 设置和外观，都会在首次打开 2.0 时自动搬过来。与 Agent 的对话不会保留。' },
      ],
      all: '全部问题',
      href: '/zh/guide/faq',
    },
    end: {
      title: '你的服务器，|在等你。',
      need: '需搭配自有 ComfyUI 服务器使用，需要 iOS 26.1 或 iPadOS 26.1 及更高版本。',
      free: 'App 界面目前为英文。Comfy Portal 是独立开发的 App，与 ComfyUI 官方无关联。',
    },
  },
} as const;

export const frame = {
  en: {
    skip: 'Skip to content',
    guide: 'Guide',
    questions: 'Questions',
    get: 'Get the app',
    badge: 'Download on the App Store',
    other: '中文',
    close: 'Close',
    copy: 'Copy',
    copied: 'Copied',
    columns: [
      { name: 'Set up', links: [{ name: 'At home', href: '/guide/local-server' }, { name: 'On your own host', href: '/guide/remote-server' }, { name: 'On RunPod', href: '/guide/remote-server-runpod' }, { name: 'Add workflows', href: '/guide/workflow-json' }] },
      { name: 'Help', links: [{ name: 'Questions and answers', href: '/guide/faq' }, { name: 'Report a problem', href: `${REPO}/issues` }] },
      { name: 'App', links: [{ name: 'App Store', href: APP_STORE }, { name: 'GitHub', href: REPO }, { name: 'Endpoint extension', href: ENDPOINT }] },
      { name: 'Legal', links: [{ name: 'Privacy Policy', href: '/privacy' }, { name: 'Terms of Service', href: '/terms' }] },
    ],
    note: 'Comfy Portal is an independent app. It is not affiliated with ComfyUI.',
  },
  zh: {
    skip: '跳到正文',
    guide: '指南',
    questions: '常见问题',
    get: '获取 App',
    badge: '在 App Store 下载',
    other: 'English',
    close: '关闭',
    copy: '拷贝',
    copied: '已拷贝',
    columns: [
      { name: '设置', links: [{ name: '在家中', href: '/zh/guide/local-server' }, { name: '在自己的主机上', href: '/zh/guide/remote-server' }, { name: '在 RunPod 上', href: '/zh/guide/remote-server-runpod' }, { name: '添加工作流', href: '/zh/guide/workflow-json' }] },
      { name: '帮助', links: [{ name: '常见问题', href: '/zh/guide/faq' }, { name: '反馈问题', href: `${REPO}/issues` }] },
      { name: 'App', links: [{ name: 'App Store', href: APP_STORE }, { name: 'GitHub', href: REPO }, { name: 'Endpoint 扩展', href: ENDPOINT }] },
      { name: '条款', links: [{ name: '隐私政策', href: '/zh/privacy' }, { name: '服务条款', href: '/zh/terms' }] },
    ],
    note: 'Comfy Portal 是独立开发的 App，与 ComfyUI 官方无关联。',
  },
} as const;

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
/** An address of this site, or one outside. */
export const to = (href: string) => (href.startsWith('/') ? base + href : href);
export const outside = (href: string) => !href.startsWith('/');
/** A title or text as parts that stay together on a line. */
export const parts = (text: string) => text.split('|');
