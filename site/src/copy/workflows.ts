// How a workflow comes into the app. The facts are those of docs/guide/workflow-json.md; `code` and **names on a screen** are marked.
import { ENDPOINT } from './home';
const clone = `cd ComfyUI/custom_nodes\ngit clone ${ENDPOINT}`;

export const workflows = {
  en: {
    head: { title: 'Add workflows: Comfy Portal', text: 'Three ways to bring a workflow into Comfy Portal: sync from your server, import a file, or start from a template.' },
    where: 'Three ways',
    title: 'Bring your |workflows.',
    lead: 'There are three ways. Each starts at the button with the plus sign at the top right of the Workflows page.',
    alt: 'The Workflows page of the app with the menu of the plus button open.',
    sync: {
      id: 'sync-from-your-server',
      name: 'Sync',
      title: 'Sync from your server',
      text: `This is the easiest way when you have many workflows. It needs the [Comfy Portal Endpoint](${ENDPOINT}) extension on the server.`,
      install: 'Install the extension.',
      choice: 'How you install the extension',
      terminal: 'Terminal',
      ways: [
        { id: 'manager', name: 'In ComfyUI Manager', text: 'Search for this and install it:', code: 'comfy-portal-endpoint' },
        { id: 'git', name: 'With Git', text: 'Run this in the folder that ComfyUI is in:', code: clone },
      ],
      restart: 'Restart ComfyUI. The first start takes longer, because the extension installs a small browser that converts the workflows.',
      choose: 'In Comfy Portal, choose **Sync from Server**.',
      then: 'The app shows every workflow that is saved in ComfyUI.',
    },
    file: {
      id: 'import-a-file',
      name: 'A file',
      title: 'Import a file',
      text: 'For a single workflow. The app needs it in the API format.',
      steps: [
        'Open the workflow in ComfyUI and check that it runs.',
        'Choose **File**, then **Export Workflow (API)**.',
        'Bring the file to your iPhone or iPad, for example with AirDrop or iCloud Drive.',
        'In Comfy Portal, choose **Choose JSON File**. If you copied the text of the file instead, choose **Paste JSON**.',
      ],
      missing: { title: 'If you can’t find the item', text: 'In some versions, the menu is called **Workflow** and the item **Export (API)**. If it isn’t there either, turn on **Dev Mode** in the settings of ComfyUI. A file from the plain **Export** item doesn’t work.' },
    },
    template: {
      id: 'start-from-a-template',
      name: 'A template',
      title: 'Start from a template',
      text: 'Choose **Starter Templates** for a simple workflow, such as text to image.',
      then: 'Your server needs the model that the template uses. You can choose another model on the workflow page.',
    },
    next: { title: 'All set. |Make something.', links: [{ name: 'Questions and answers', href: '/guide/faq' }, { name: 'Connect another server', href: '/guide/' }] },
  },
  zh: {
    head: { title: '添加工作流：Comfy Portal', text: '将工作流带到 Comfy Portal 的三种方式：从服务器同步、导入文件，或从模板开始。' },
    where: '三种方式',
    title: '带上你的|工作流。',
    lead: '有三种方式。每一种都从 Workflows 页面右上角带加号的按钮开始。',
    alt: 'App 的 Workflows 页面，加号按钮的菜单已经打开。',
    sync: {
      id: '从服务器同步',
      name: '同步',
      title: '从服务器同步',
      text: `工作流较多时，这是最省事的方式。服务器上需安装 [Comfy Portal Endpoint](${ENDPOINT}) 扩展。`,
      install: '安装扩展。',
      choice: '扩展的安装方式',
      terminal: '终端',
      ways: [
        { id: 'manager', name: '在 ComfyUI Manager 中', text: '搜索下面的名称并安装：', code: 'comfy-portal-endpoint' },
        { id: 'git', name: '使用 Git', text: '在 ComfyUI 所在的目录中运行：', code: clone },
      ],
      restart: '重新启动 ComfyUI。首次启动会久一些，因为扩展要安装一个用来转换工作流的小型浏览器。',
      choose: '在 Comfy Portal 中，选择 **Sync from Server**。',
      then: 'ComfyUI 中保存的工作流，都会出现在 App 里。',
    },
    file: {
      id: '导入文件',
      name: '文件',
      title: '导入文件',
      text: '适合单个工作流。App 需要 API 格式的文件。',
      steps: [
        '在 ComfyUI 中打开工作流，确认它能运行。',
        '选择 **File**，再选择 **Export Workflow (API)**。',
        '将文件传到 iPhone 或 iPad，例如使用隔空投送或 iCloud 云盘。',
        '在 Comfy Portal 中，选择 **Choose JSON File**。如果拷贝的是文件中的文本，请选择 **Paste JSON**。',
      ],
      missing: { title: '如果找不到这个选项', text: '在部分版本中，菜单叫 **Workflow**，选项叫 **Export (API)**。如果仍然找不到，请在 ComfyUI 的设置中打开 **Dev Mode**。用普通的 **Export** 导出的文件无法使用。' },
    },
    template: {
      id: '从模板开始',
      name: '模板',
      title: '从模板开始',
      text: '选择 **Starter Templates**，挑一个简单的工作流，例如文生图。',
      then: '模板用到的模型，服务器上需要有。你也可以在工作流页面换成其他模型。',
    },
    next: { title: '一切就绪，|开始创作。', links: [{ name: '常见问题', href: '/zh/guide/faq' }, { name: '连接另一台服务器', href: '/zh/guide/' }] },
  },
} as const;
