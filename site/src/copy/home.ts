import { OUT } from './release';
// The words of the home page. A title may only break where a | stands.
export type Lang = 'en' | 'zh';
export const APP_STORE = 'https://apps.apple.com/us/app/comfy-portal/id6741044736';
export const REPO = 'https://github.com/ShunL12324/comfy-portal';
export const ENDPOINT = 'https://github.com/ShunL12324/comfy-portal-endpoint';
export const START = 'python main.py --listen 0.0.0.0 --port 8188';

export const home = {
  en: {
    head: { title: 'Comfy Portal: ComfyUI on iPhone and iPad', text: 'Comfy Portal connects your iPhone and iPad to the ComfyUI server you run. Open a workflow, set what matters and generate.' },
    title: 'ComfyUI, |in your hand.',
    lead: 'Comfy Portal connects your iPhone and iPad |to the ComfyUI server you run.',
    watch: 'Watch the film',
    stage: 'An iPhone with the Comfy Portal gallery stands in front of a row of pictures.',
    page: {
      title: 'Your workflow, |on one page.',
      text: 'Pin the settings you use and leave the rest out of sight. Prompts, models, seeds and images each get a control that fits.',
      alt: 'A small workflow floats in the dark. Its threads run into the phone, and three of its nodes settle on one page in the app: the prompt, the sampler and a LoRA.',
    },
    shape: {
      title: 'Watch it |take shape.',
      text: 'Follow every step of a run, with a preview when your server provides one. Leave the app if you like. Your result is there when you come back.',
      alt: 'Noise fills the window and becomes the portrait of a woman in profile. A thin line of warm light runs down her face.',
    },
    gallery: {
      title: 'Every result, in order.',
      text: 'Images and videos in one gallery, sorted by date, |each with the settings behind it.',
      alt: 'The portrait hangs among other works in the gallery on an iPad.',
    },
    agent: {
      title: 'Something fails? |Ask the agent.',
      text: 'It finds out why, changes the workflow and runs it again. You can undo its edits.',
      more: 'Agent works with the AI provider you choose, using your own API key.',
      you: 'Why did Night Street fail?',
      failed: 'Failed',
      did: ['Queue', 'Server models'],
      change: { name: 'Night Street', node: 'Load Checkpoint', from: 'flux1-krea-dev', to: 'flux1-dev-fp8', undo: 'Undo' },
      reply: 'The checkpoint was not on this server. I switched to `flux1-dev-fp8`, which is, and started the run again.',
      alt: 'Night Street, the picture of the run that works again: a woman with a clear umbrella in a narrow street, lanterns and rain.',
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
        { name: 'From anywhere', href: '/guide/remote-server' },
        { name: 'On RunPod', href: '/guide/remote-server-runpod' },
      ],
    },
    questions: {
      title: 'Questions, |answered.',
      list: [
        { q: 'Why can’t the app reach my server?', a: 'Open the same address in Safari on the same device. If Safari can’t open it, the cause is on the computer or the network. If it can, check that Local Network is on for Comfy Portal in the iOS Settings app.' },
        { q: 'Does a run stop when I leave the app?', a: 'No. It runs on your server. The app gets the result when you come back.' },
        { q: 'What does Agent send, and where?', a: 'Your messages and what is needed to answer them go directly from your device to the provider you chose. The app asks for your permission first.' },
      ],
      all: 'All questions',
      href: '/guide/faq',
    },
    end: {
      title: 'Your server |is waiting.',
      need: `${OUT ? 'Requires' : 'Version 2.0 is coming soon. |It requires'} iOS 26.1 or iPadOS 26.1 or later, |and your own ComfyUI server.`,
      older: { ...(OUT ? { text: 'On an earlier iOS, or on Android?', link: 'Version 1.1.0' } : { text: 'The App Store has 1.1.0 today.', link: 'About version 1.1.0' }), href: '/guide/faq#version-1-1-0' },
    },
  },
  zh: {
    head: { title: 'Comfy Portal：ComfyUI，尽在 iPhone 与 iPad', text: 'Comfy Portal 让 iPhone 与 iPad 连上你自己的 ComfyUI 服务器。打开工作流，调好要紧的，然后生成。' },
    title: 'ComfyUI，|握在手中。',
    lead: 'Comfy Portal 让 iPhone 与 iPad |连上你自己的 ComfyUI 服务器。',
    watch: '观看影片',
    stage: '一部 iPhone 立在一排作品前面，屏幕上是 Comfy Portal 的图库。',
    page: {
      title: '整个工作流，|一页掌握。',
      text: '常用的参数固定在眼前，其余的收起来。|提示词、模型、种子、图片，|各有顺手的控件。',
      alt: '一个小小的工作流浮在暗处，连线收进手机，其中三个节点落到 App 的一页里：提示词、采样器和 LoRA。',
    },
    shape: {
      title: '看它，|渐渐成形。',
      text: '运行到哪一步，一目了然。|服务器开启预览后，还能看着画面成形。|离开 App 也无妨，回来时，结果已在等你。',
      alt: '噪点铺满窗口，渐渐变成一位女性的侧脸，一线暖光沿着她的脸庞落下。',
    },
    gallery: {
      title: '每一幅作品，|井然有序。',
      text: '图片与视频同在一处，按日期排好。|每件作品用了什么参数，随时可查。',
      alt: '这幅肖像与其他作品一起，挂在 iPad 的图库里。',
    },
    agent: {
      title: '出了状况？|问问 Agent。',
      text: '它会查明原因，改好工作流，再运行一次。它对工作流的改动，可以撤销。',
      more: 'AI 服务商由你选择，使用你自己的 API 密钥。',
      you: 'Night Street 为什么失败了？',
      failed: '运行失败',
      did: ['队列', '服务器上的模型'],
      change: { name: 'Night Street', node: 'Load Checkpoint', from: 'flux1-krea-dev', to: 'flux1-dev-fp8', undo: '撤销' },
      reply: '这台服务器上没有原来的模型。我换成了 `flux1-dev-fp8`，并重新开始运行。',
      alt: 'Night Street 重新运行后的作品：雨夜窄巷里，灯笼亮着，一位女性撑着透明的伞。',
    },
    connect: {
      title: '连上|你的服务器。',
      steps: [
        { name: '启动 ComfyUI', text: '在电脑上运行，并允许其他设备访问。', code: START },
        { name: '填写地址', text: '在 App 中轻点 Add Server，填入地址，例如 192.168.1.20:8188。', code: '' },
        { name: '带上工作流', text: '导入文件，或安装 Comfy Portal Endpoint 扩展，从服务器同步。', code: '' },
      ],
      where: '分步指南',
      links: [
        { name: '在家连接', href: '/zh/guide/local-server' },
        { name: '随处连接', href: '/zh/guide/remote-server' },
        { name: '连接 RunPod', href: '/zh/guide/remote-server-runpod' },
      ],
    },
    questions: {
      title: '你想知道的，|都在这里。',
      list: [
        { q: '为什么 App 连不上我的服务器？', a: '在同一台设备的 Safari 浏览器中打开这个地址。如果也打不开，问题出在电脑或网络上。如果能打开，请前往 iOS 的“设置”，确认已为 Comfy Portal 打开“本地网络”。' },
        { q: '离开 App，运行会停止吗？', a: '不会。工作流在你的服务器上运行，回到 App 时，就能看到结果。' },
        { q: 'Agent 会发送什么？发给谁？', a: '你的消息，以及回答所需的内容，会从你的设备直接发送给你选择的服务商。App 会先征得你的许可。' },
      ],
      all: '全部问题',
      href: '/zh/guide/faq',
    },
    end: {
      title: '你的服务器，|在等你。',
      need: `${OUT ? '' : '2.0 即将推出，|'}需要 iOS 26.1 或 iPadOS 26.1 及更高版本，|以及你自己的 ComfyUI 服务器。|App 界面目前为英文。`,
      older: { ...(OUT ? { text: '使用较早版本的 iOS，或 Android？', link: '1.1.0 版' } : { text: 'App Store 目前提供 1.1.0。', link: '进一步了解 1.1.0' }), href: '/zh/guide/faq#_1-1-0-版' },
    },
  },
} as const;

export const frame = {
  en: {
    skip: 'Skip to content',
    guide: 'Guide',
    questions: 'Questions',
    /** A phone shows the first part. */
    get: ['Get', ' the app'],
    stars: [', ', ' stars'],
    badge: 'Download on the App Store',
    /** The other language, and how a phone writes it. */
    other: ['中文', '中文'],
    close: 'Close',
    copy: 'Copy',
    copied: 'Copied',
    columns: [
      { name: 'Set up', links: [{ name: 'At home', href: '/guide/local-server' }, { name: 'From anywhere', href: '/guide/remote-server' }, { name: 'On RunPod', href: '/guide/remote-server-runpod' }, { name: 'Add workflows', href: '/guide/workflow-json' }] },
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
    get: ['获取', ' App'],
    stars: ['，', ' 颗星'],
    badge: '在 App Store 下载',
    other: ['English', 'EN'],
    close: '关闭',
    copy: '拷贝',
    copied: '已拷贝',
    columns: [
      { name: '设置', links: [{ name: '在家连接', href: '/zh/guide/local-server' }, { name: '随处连接', href: '/zh/guide/remote-server' }, { name: '连接 RunPod', href: '/zh/guide/remote-server-runpod' }, { name: '添加工作流', href: '/zh/guide/workflow-json' }] },
      { name: '帮助', links: [{ name: '常见问题', href: '/zh/guide/faq' }, { name: '反馈问题', href: `${REPO}/issues` }] },
      { name: 'App', links: [{ name: 'App Store', href: APP_STORE }, { name: 'GitHub', href: REPO }, { name: 'Endpoint 扩展', href: ENDPOINT }] },
      { name: '条款', links: [{ name: '隐私政策', href: '/zh/privacy' }, { name: '服务条款', href: '/zh/terms' }] },
    ],
    note: 'Comfy Portal 是独立开发的\u00a0App，与 ComfyUI 官方无关联。',
  },
} as const;

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
/** An address of this site, or one outside. */
export const to = (href: string) => (href.startsWith('/') ? base + href : href);
export const outside = (href: string) => !href.startsWith('/');
/** A title or text as parts that stay together on a line. */
export const parts = (text: string) => text.split('|');
