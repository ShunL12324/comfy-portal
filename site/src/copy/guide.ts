// Words that the guides share.
export const PORT = '8188';

export const shared = {
  en: {
    where: 'How you connect',
    places: [
      { name: 'At home', href: '/guide/local-server' },
      { name: 'From anywhere', href: '/guide/remote-server' },
      { name: 'On RunPod', href: '/guide/remote-server-runpod' },
    ],
    add: 'In Comfy Portal, tap the server name at the top left, then **Add Server**.',
    enter: 'Enter the address here',
    keeps: 'This page then shows it wherever you need it, and sends it nowhere.',
    optional: 'Optional',
    empty: 'Leave it empty',
    trouble: 'If it doesn’t connect',
    next: { title: 'Connected? |Bring your workflows.', links: [{ name: 'Add workflows', href: '/guide/workflow-json' }, { name: 'Questions and answers', href: '/guide/faq' }] },
  },
  zh: {
    where: '连接方式',
    places: [
      { name: '在家连接', href: '/zh/guide/local-server' },
      { name: '随处连接', href: '/zh/guide/remote-server' },
      { name: '连接 RunPod', href: '/zh/guide/remote-server-runpod' },
    ],
    add: '在 Comfy Portal 中，轻点左上角的服务器名称，再轻点 **Add Server**。',
    enter: '在这里填写地址',
    keeps: '填好后，本页会在用到它的地方直接显示。地址不会发送到任何地方。',
    optional: '名称，可不填',
    empty: '留空',
    trouble: '如果无法连接',
    next: { title: '连上了？|带上你的工作流。', links: [{ name: '添加工作流', href: '/zh/guide/workflow-json' }, { name: '常见问题', href: '/zh/guide/faq' }] },
  },
} as const;
