import { defineConfig } from 'vitepress'

export default defineConfig({
  title: "Comfy Portal",
  description: "ComfyUI on iPhone and iPad. Connect to your own server, run your workflows and keep every result.",
  cleanUrls: true,
  // base: '/comfy-portal/', // Comment out for local dev, uncomment for deployment
  
  themeConfig: {
    logo: '/icon.png',
    socialLinks: [
      { icon: 'github', link: 'https://github.com/ShunL12324/comfy-portal' }
    ],
    footer: {
      message: 'Released under the Comfy Portal Source Available License.',
      copyright: 'Copyright © 2026 Lotusfino Inc.'
    }
  },

  locales: {
    root: {
      label: 'English',
      lang: 'en',
      themeConfig: {
        nav: [
          { text: 'Guide', link: '/guide/' },
          { text: 'Privacy', link: '/privacy' },
          { text: 'Terms', link: '/terms' }
        ],
        sidebar: [
          {
            text: 'Guide',
            items: [
              { text: 'Set Up a Server', link: '/guide/' },
              { text: 'Local Server', link: '/guide/local-server' },
              { text: 'Remote Server', link: '/guide/remote-server' },
              { text: 'RunPod', link: '/guide/remote-server-runpod' },
              { text: 'Add Workflows', link: '/guide/workflow-json' },
              { text: 'Questions and Answers', link: '/guide/faq' }
            ]
          }
        ]
      }
    },
    zh: {
      label: '简体中文',
      lang: 'zh',
      description: 'ComfyUI，尽在 iPhone 与 iPad。连接你自己的服务器，运行工作流，收好每一幅作品。',
      link: '/zh/',
      themeConfig: {
        outline: { label: '本页内容' },
        docFooter: { prev: '上一篇', next: '下一篇' },
        sidebarMenuLabel: '菜单',
        returnToTopLabel: '返回顶部',
        darkModeSwitchLabel: '外观',
        nav: [
          { text: '指南', link: '/zh/guide/' },
          { text: '隐私政策', link: '/zh/privacy' },
          { text: '服务条款', link: '/zh/terms' }
        ],
        sidebar: [
          {
            text: '指南',
            items: [
              { text: '设置服务器', link: '/zh/guide/' },
              { text: '本地服务器', link: '/zh/guide/local-server' },
              { text: '远程服务器', link: '/zh/guide/remote-server' },
              { text: 'RunPod', link: '/zh/guide/remote-server-runpod' },
              { text: '添加工作流', link: '/zh/guide/workflow-json' },
              { text: '常见问题', link: '/zh/guide/faq' }
            ]
          }
        ]
      }
    }
  }
})
