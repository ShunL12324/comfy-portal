/** Names that headings had on the site before, and where they lead now. The apps and other sites still link to some of them. */
export const old: Record<string, Record<string, string>> = {
  '/guide/local-server': { '_1-network-setup': '_1-start-comfyui', '_2-start-the-server': '_1-start-comfyui', '_3-connect-to-the-server': '_3-add-the-server' },
  '/zh/guide/local-server': { '安装步骤': '_1-启动-comfyui', '_3-启动服务器': '_1-启动-comfyui', '_4-配置-comfy-portal': '_3-添加服务器', '故障排除': '如果无法连接' },
  '/guide/remote-server': { '_2-https-setup-required': 'with-https-and-a-token', '_3-connect-to-the-server': 'with-https-and-a-token' },
  '/zh/guide/remote-server': { '_4-配置-nginx-反向代理': '使用-https-和令牌', '_5-设置-ssl-推荐': '使用-https-和令牌', '_7-配置-comfy-portal': '使用-https-和令牌', '故障排除': '如果无法连接' },
  '/guide/remote-server-runpod': { '_1-configure-runpod-template': '_1-deploy-comfyui', '_2-start-comfyui': '_2-copy-the-address', '_3-connect-to-the-server': '_3-add-the-server' },
  '/zh/guide/remote-server-runpod': { '_2-部署-comfyui-容器': '_1-部署-comfyui', '_3-访问-comfyui': '_2-复制地址', '_4-配置-comfy-portal': '_3-添加服务器', '故障排除': '如果无法连接' },
  '/guide/workflow-json': { 'step-1-enable-developer-mode': 'import-a-file', 'step-2-export-the-workflow': 'import-a-file', 'step-3-import-to-comfy-portal': 'import-a-file' },
  '/zh/guide/workflow-json': { '步骤-1-启用开发者模式': '导入文件', '步骤-2-导出工作流': '导入文件', '步骤-3-导入到-comfy-portal': '导入文件' },
  '/guide/faq': {
    'connection-settings': 'connection',
    'do-i-need-to-include-http-s-prefix-when-entering-the-host': 'do-i-need-to-enter-http-or-https',
    'i-cannot-connect-to-my-server-how-should-i-troubleshoot': 'why-can-t-the-app-reach-my-server',
    'i-cannot-sync-my-workflow-to-the-app-via-comfy-portal-endpoint-extension': 'why-does-sync-from-server-find-nothing',
  },
  '/zh/guide/faq': {
    '连接设置': '连接',
    '输入主机地址时需要包含-http-s-前缀吗': '需要填写-http-或-https-吗',
    '我无法连接到我的服务器-应该如何排查': '为什么-app-连不上我的服务器',
    '我无法通过-comfy-portal-endpoint-插件同步我的-workflow-到-app': '为什么-sync-from-server-没有找到工作流',
  },
};
