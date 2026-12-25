// The guide for a computer on the same Wi-Fi. The facts are those of docs/guide/local-server.md; `code` and **names in the app** are marked.
import { START } from './home';
export const EXAMPLE = '192.168.1.20';
export const PORT = '8188';

export const places = {
  en: [
    { name: 'At home', href: '/guide/local-server' },
    { name: 'On your own host', href: '/guide/remote-server' },
    { name: 'On RunPod', href: '/guide/remote-server-runpod' },
  ],
  zh: [
    { name: '在家中', href: '/zh/guide/local-server' },
    { name: '在自己的主机上', href: '/zh/guide/remote-server' },
    { name: '在 RunPod 上', href: '/zh/guide/remote-server-runpod' },
  ],
} as const;

export const local = {
  en: {
    head: { title: 'Connect to ComfyUI at home: Comfy Portal', text: 'Start ComfyUI so that your iPhone or iPad can reach it, find the address of the computer and add it in Comfy Portal.' },
    where: 'Where ComfyUI runs',
    title: 'Connect |at home.',
    lead: 'For ComfyUI on a computer that is on the same Wi-Fi as your iPhone or iPad. If you don’t have ComfyUI yet, [install it](https://docs.comfy.org/get_started) first.',
    start: {
      id: '_1-start-comfyui',
      title: 'Start ComfyUI',
      text: 'By default, only the computer itself can reach ComfyUI. Start it with `--listen` so that other devices on your network can, too.',
      choice: 'How you start ComfyUI',
      ways: [
        { id: 'folder', name: 'In its folder', text: 'Run this in the ComfyUI folder:', code: START },
        { id: 'desktop', name: 'In Comfy Desktop', text: 'Open the page of your build, add this under **Startup arguments**, and restart the build:', code: '--listen 0.0.0.0' },
      ],
      preview: 'See the image take shape during a run',
    },
    find: {
      id: '_2-find-the-address-of-the-computer',
      title: 'Find the computer’s address',
      text: 'Run this on the computer that ComfyUI runs on:',
      choice: 'System of the computer',
      systems: [
        { id: 'windows', name: 'Windows', code: 'ipconfig', before: 'IPv4 Address. . . . . . . . . . . : ' },
        { id: 'mac', name: 'macOS', code: 'ipconfig getifaddr en0', before: '' },
        { id: 'linux', name: 'Linux', code: 'hostname -I', before: '' },
      ],
      label: 'Enter the address here',
      hint: 'It usually starts with 192.168. or 10. This page then shows it wherever you need it, and sends it nowhere.',
      wrong: 'Enter only the address, for example 192.168.1.20.',
    },
    add: {
      id: '_3-add-the-server',
      title: 'Add the server',
      text: 'In Comfy Portal, tap the server name at the top left, then **Add Server**. The first time, **Add Server** is in the middle of the screen.',
      fields: [
        { name: 'ComfyUI Address', value: '', note: 'You can leave out `http://`.' },
        { name: 'Name', value: 'Optional', note: '' },
        { name: 'Server Token', value: 'Leave it empty', note: '' },
      ],
      then: 'Tap **Add**. When iOS asks, allow Comfy Portal to find devices on your local network.',
      alt: 'The Add Server screen of the app with the address filled in.',
    },
    trouble: {
      id: 'if-it-doesn-t-connect',
      title: 'If it doesn’t connect',
      text: 'Open the same address in Safari on your iPhone.',
      ask: 'Enter the address in step 2. Then this code opens it on your iPhone.',
      here: 'Enter the address in step 2 to open it from here.',
      scan: 'Scan the code with the camera of your iPhone. It opens',
      open: 'Open',
      code: 'QR code for',
      no: { title: 'Safari can’t open it either', text: 'The cause is on the computer or the network.', list: ['Check that both devices are on the same Wi-Fi. Guest networks often keep devices apart.', 'Allow port 8188 in the firewall of the computer.'] },
      yes: { title: 'Safari opens it, the app doesn’t', text: 'In the iOS Settings app, check that **Local Network** is on for Comfy Portal.', list: [] },
      later: { title: 'It worked before', text: 'The router may give the computer a new address after a while. If so, reserve the address in the settings of the router.', list: [] },
    },
    next: { title: 'Connected? |Bring your workflows.', links: [{ name: 'Add workflows', href: '/guide/workflow-json' }, { name: 'Questions and answers', href: '/guide/faq' }] },
  },
  zh: {
    head: { title: '连上家里的 ComfyUI：Comfy Portal', text: '启动 ComfyUI，让 iPhone 或 iPad 能够访问；找到电脑的地址，然后添加到 Comfy Portal。' },
    where: 'ComfyUI 在哪里运行',
    title: '连上家里的 |ComfyUI。',
    lead: '适用于同一 Wi-Fi 下电脑上的 ComfyUI。还没有 ComfyUI？请先[安装](https://docs.comfy.org/zh/get_started)。',
    start: {
      id: '_1-启动-comfyui',
      title: '启动 ComfyUI',
      text: '默认情况下，只有电脑自己能访问 ComfyUI。启动时加上 `--listen`，同一网络中的其他设备才能连接。',
      choice: 'ComfyUI 的启动方式',
      ways: [
        { id: 'folder', name: '在 ComfyUI 目录中', text: '在 ComfyUI 目录中运行：', code: START },
        { id: 'desktop', name: '在 Comfy Desktop 中', text: '打开所用 Build 的页面，在 **Startup arguments** 中加入下面的内容，然后重新启动：', code: '--listen 0.0.0.0' },
      ],
      preview: '运行时看着画面成形',
    },
    find: {
      id: '_2-查看电脑的地址',
      title: '查看电脑的地址',
      text: '在运行 ComfyUI 的电脑上，运行：',
      choice: '电脑的系统',
      systems: [
        { id: 'windows', name: 'Windows', code: 'ipconfig', before: 'IPv4 地址 . . . . . . . . . . . . : ' },
        { id: 'mac', name: 'macOS', code: 'ipconfig getifaddr en0', before: '' },
        { id: 'linux', name: 'Linux', code: 'hostname -I', before: '' },
      ],
      label: '在这里填写地址',
      hint: '通常以 192.168. 或 10. 开头。填好后，本页会在用到它的地方直接显示。地址不会发送到任何地方。',
      wrong: '只填写地址即可，例如 192.168.1.20。',
    },
    add: {
      id: '_3-添加服务器',
      title: '添加服务器',
      text: '在 Comfy Portal 中，轻点左上角的服务器名称，再轻点 **Add Server**。首次使用时，**Add Server** 就在屏幕中间。',
      fields: [
        { name: 'ComfyUI Address', value: '', note: '`http://` 可以省略。' },
        { name: 'Name', value: '名称，可不填', note: '' },
        { name: 'Server Token', value: '留空', note: '' },
      ],
      then: '轻点 **Add**。iOS 询问时，请允许 Comfy Portal 查找本地网络中的设备。',
      alt: 'App 的 Add Server 页面，地址已经填好。',
    },
    trouble: {
      id: '如果无法连接',
      title: '如果无法连接',
      text: '在 iPhone 的 Safari 浏览器中打开同一个地址。',
      ask: '先在第 2 步填好地址，再用 iPhone 的相机扫描这个二维码，即可打开。',
      here: '先在第 2 步填好地址，即可从这里打开。',
      scan: '用 iPhone 的相机扫描二维码，即可打开',
      open: '打开',
      code: '二维码：',
      no: { title: 'Safari 也打不开', text: '问题出在电脑或网络上。', list: ['确认两台设备连接的是同一个 Wi-Fi。访客网络通常不允许设备互相访问。', '在电脑的防火墙中放行 8188 端口。'] },
      yes: { title: 'Safari 能打开，App 连不上', text: '前往 iOS 的“设置”，确认已为 Comfy Portal 打开**“本地网络”**。', list: [] },
      later: { title: '之前还能连接', text: '过一段时间，路由器可能会为电脑分配新的地址。遇到这种情况，可以在路由器设置中为电脑保留固定地址。', list: [] },
    },
    next: { title: '连上了？|带上你的工作流。', links: [{ name: '添加工作流', href: '/zh/guide/workflow-json' }, { name: '常见问题', href: '/zh/guide/faq' }] },
  },
} as const;
