import { OUT } from './release';
// The first page of the guide: where ComfyUI runs, and what comes after. The facts are those of docs/guide/index.md.
export const start = {
  en: {
    head: { title: 'Set up Comfy Portal', text: 'Comfy Portal runs your workflows on a ComfyUI server of your own. Choose where ComfyUI runs, and connect in a few steps.' },
    title: 'Where does |ComfyUI run?',
    lead: 'Comfy Portal runs your workflows on a ComfyUI server of your own. Choose where yours is.',
    places: [
      { row: 'wifi', name: 'On a computer on your Wi-Fi', text: 'Use the address of the computer', href: '/guide/local-server' },
      { row: 'away', name: 'At home, while you are away', text: 'Reach it through Tailscale', href: '/guide/remote-server#with-tailscale' },
      { row: 'cloud', name: 'On a host of your own on the internet', text: 'With HTTPS and a token', href: '/guide/remote-server#with-https-and-a-token' },
      { row: 'cloud', name: 'On a rented GPU at RunPod', text: 'With the address of the Pod', href: '/guide/remote-server-runpod' },
    ],
    then: {
      title: 'Then add |your workflows.',
      ways: [
        { row: 'sync', name: 'Sync from your server', text: 'All that are saved in ComfyUI', href: '/guide/workflow-json#sync-from-your-server' },
        { row: 'choose', name: 'Import a file', text: 'A single workflow, in the API format', href: '/guide/workflow-json#import-a-file' },
        { row: 'templates', name: 'Start from a template', text: 'Such as text to image', href: '/guide/workflow-json#start-from-a-template' },
      ],
    },
    note: OUT
      ? 'These guides are for Comfy Portal 2.0 on iPhone and iPad. On Android or an earlier iOS, see [Version 1.1.0](/guide/faq#version-1-1-0).'
      : 'These guides are for Comfy Portal 2.0, which is coming soon. The App Store has 1.1.0 today: see [Version 1.1.0](/guide/faq#version-1-1-0).',
  },
  zh: {
    head: { title: '设置 Comfy Portal', text: 'Comfy Portal 在你自己的 ComfyUI 服务器上运行工作流。选择 ComfyUI 运行的地方，几步就能连上。' },
    title: 'ComfyUI |在哪里运行？',
    lead: 'Comfy Portal 在你自己的 ComfyUI 服务器上运行工作流。请选择它所在的地方。',
    places: [
      { row: 'wifi', name: '同一 Wi-Fi 下的电脑', text: '填写电脑的地址', href: '/zh/guide/local-server' },
      { row: 'away', name: '家中的电脑，而你在外面', text: '通过 Tailscale 连接', href: '/zh/guide/remote-server#使用-tailscale' },
      { row: 'cloud', name: '自己的公网主机', text: '使用 HTTPS 和令牌', href: '/zh/guide/remote-server#使用-https-和令牌' },
      { row: 'cloud', name: 'RunPod 上租用的 GPU', text: '填写 Pod 的地址', href: '/zh/guide/remote-server-runpod' },
    ],
    then: {
      title: '再添加|你的工作流。',
      ways: [
        { row: 'sync', name: '从服务器同步', text: 'ComfyUI 中保存的全部工作流', href: '/zh/guide/workflow-json#从服务器同步' },
        { row: 'choose', name: '导入文件', text: 'API 格式的单个工作流', href: '/zh/guide/workflow-json#导入文件' },
        { row: 'templates', name: '从模板开始', text: '例如文生图', href: '/zh/guide/workflow-json#从模板开始' },
      ],
    },
    note: OUT
      ? '以上指南适用于 iPhone 与 iPad 上的 Comfy Portal 2.0。如果使用 Android 或较早版本的 iOS，请见 [1.1.0 版](/zh/guide/faq#_1-1-0-版)。'
      : '以上指南适用于即将推出的 Comfy Portal 2.0。App Store 目前提供 1.1.0，请见 [1.1.0 版](/zh/guide/faq#_1-1-0-版)。',
  },
} as const;
