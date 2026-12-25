// On the day version 2.0 is in the App Store, set OUT to true: that is all there is to change on this site.
// Until then the pages say, in one quiet line, that 2.0 is on its way and which version the store has.
// (README.md and README.zh.md say it, too: revert the commit "README: version 2.0 is coming soon …".)
export const OUT = false;

const soon = { en: 'Version 2.0 is coming soon. The App Store has 1.1.0 today.', zh: '2.0 即将推出，App Store 目前提供 1.1.0。' };

export const release = {
  en: {
    soon: soon.en,
    /** In a guide: the step that shows how the server is added in either version. */
    guide: (step: number) => `${soon.en} Step ${step} covers both.`,
    workflows: `${soon.en} In 1.1.0, open your server and tap **Import Workflow** or **Sync**.`,
    /** How a server is added in 1.1.0, which Android and earlier versions of iOS keep. */
    older: {
      title: 'In version 1.1.0',
      text: 'Tap the button with the plus sign. The address goes into two fields:',
      name: 'Any name. It can’t be empty.',
      never: 'Choose **Never**.',
    },
  },
  zh: {
    soon: soon.zh,
    guide: (step: number) => `${soon.zh}第 ${step} 步写明了两个版本的填写方式。`,
    workflows: `${soon.zh}在 1.1.0 中，请打开服务器，再轻点 **Import Workflow** 或 **Sync**。`,
    older: {
      title: '在 1.1.0 版中',
      text: '轻点加号按钮。地址分两栏填写：',
      name: '名称自取，不能留空。',
      never: '选择 **Never**。',
    },
  },
} as const;
