// Questions and answers. The facts are those of docs/guide/faq.md. An answer is made of paragraphs, and of lists where there is an array.
import { ENDPOINT, REPO } from './home';
import { OUT, release } from './release';
const APK = `${REPO}/releases/tag/release-v1.1.0`;
type Answer = (string | string[])[];
type Group = { name: string; list: { q: string; a: Answer }[] };
interface Page { head: { title: string; text: string }; title: string; where: string; groups: Group[]; more: { title: string; text: string } }

export const faq: Record<'en' | 'zh', Page> = {
  en: {
    head: { title: 'Questions and answers: Comfy Portal', text: 'Answers about connecting to ComfyUI, about workflows and runs, Agent, and version 1.1.0 of Comfy Portal.' },
    title: 'Questions |and answers.',
    where: 'Topics',
    groups: [
      {
        name: 'Connection',
        list: [
          { q: 'Do I need to enter http:// or https://?', a: ['No. Enter the address and the port, such as `192.168.1.20:8188`, and the app finds out which one the server uses. If you do enter one of them, the app keeps to it.'] },
          { q: 'Why can’t the app reach my server?', a: ['Open the same address in Safari on the same device. If Safari can’t open it, see the guide for your [local](/guide/local-server#if-it-doesn-t-connect) or [remote server](/guide/remote-server#if-it-doesn-t-connect). If Safari can open it, check that **Local Network** is on for Comfy Portal in the iOS Settings app.'] },
          { q: 'My server asks for a user name and a password.', a: ['Comfy Portal can send a token, but it can’t fill in a sign-in page. Put a [web server that checks a token](/guide/remote-server#with-https-and-a-token) in front of ComfyUI. On RunPod, the password of the official ComfyUI template works as the token.'] },
        ],
      },
      {
        name: 'Workflows and runs',
        list: [
          { q: 'Why doesn’t my workflow import?', a: ['The app needs the API format. See [Import a file](/guide/workflow-json#import-a-file).'] },
          { q: 'Why does Sync from Server find nothing?', a: [[`The [Comfy Portal Endpoint](${ENDPOINT}) extension has to be installed, and ComfyUI restarted after that.`, 'The workflow has to be saved in ComfyUI.', 'An extension that puts a sign-in page in front of ComfyUI, such as ComfyUI-Login, stops the conversion.'], 'You no longer need to keep a browser window open. Update the extension if it still asks for one.'] },
          { q: 'Why is there no preview during a run?', a: ['ComfyUI sends previews only when they are turned on. Start it with `--preview-method auto`.'] },
          { q: 'Does a run stop when I leave the app?', a: ['No. It runs on your server. The app gets the result when you come back.'] },
        ],
      },
      {
        name: 'Agent',
        list: [
          { q: 'What do I need to use Agent?', a: ['An account with an AI provider, and an API key from it. Tap the server name at the top left, then the settings button, then **AI Provider**. The provider may charge you.'] },
          { q: 'What does Agent send, and where?', a: ['Your messages and what is needed to answer them go directly from your device to the provider you chose. The app asks for your permission first. You can change it in **AI Provider**, under **Data Sharing**. See the [Privacy Policy](/privacy).'] },
          { q: 'Can I take back what Agent did?', a: ['You can undo its edits to a workflow with **Undo** in the conversation. This doesn’t stop a run that has started.'] },
        ],
      },
      {
        name: 'Version 1.1.0',
        list: [
          ...(OUT ? [] : [{ q: 'Can I get version 2.0 today?', a: [`Not yet. ${release.en.soon}`] }]),
          { q: 'What moves over when I update from 1.1.0 to 2.0?', a: ['Your servers with their tokens, workflows, results, AI settings and appearance. It happens the first time you open 2.0. Conversations with Agent don’t move over.'] },
          { q: OUT ? 'I use Android or an earlier iOS. What is different?' : 'I use version 1.1.0. What is different?', a: ['Version 1.1.0 has a different design. To add a server there, tap the plus button and fill in **Host** without `http://`, and **Port** in a field of its own. If it doesn’t connect, change **Use SSL**. The steps on the computer are the same.', `For Android, version 1.1.0 is an [APK on Releases](${APK}).`] },
        ],
      },
    ],
    more: { title: 'More help', text: `[Open an issue](${REPO}/issues) or write to liushun0574@gmail.com.` },
  },
  zh: {
    head: { title: '常见问题：Comfy Portal', text: '关于连接 ComfyUI、工作流与运行、Agent，以及 Comfy Portal 1.1.0 版的常见问题。' },
    title: '常见问题',
    where: '主题',
    groups: [
      {
        name: '连接',
        list: [
          { q: '需要填写 http:// 或 https:// 吗？', a: ['不需要。填写地址和端口即可，例如 `192.168.1.20:8188`，App 会自动判断服务器使用哪一种。如果你填写了，App 就只用你填的那一种。'] },
          { q: '为什么 App 连不上我的服务器？', a: ['在同一台设备的 Safari 浏览器中打开这个地址。如果也打不开，请查看[本地服务器](/zh/guide/local-server#如果无法连接)或[远程服务器](/zh/guide/remote-server#如果无法连接)指南。如果能打开，请前往 iOS 的“设置”，确认已为 Comfy Portal 打开“本地网络”。'] },
          { q: '我的服务器要求输入用户名和密码，怎么办？', a: ['Comfy Portal 可以发送令牌，但无法填写登录页面。请在 ComfyUI 前面放一个[检查令牌的网页服务器](/zh/guide/remote-server#使用-https-和令牌)。如果使用 RunPod 的官方 ComfyUI 模板，将它的密码填作令牌即可。'] },
        ],
      },
      {
        name: '工作流与运行',
        list: [
          { q: '为什么我的工作流无法导入？', a: ['App 需要 API 格式的文件。请见[导入文件](/zh/guide/workflow-json#导入文件)。'] },
          { q: '为什么 Sync from Server 没有找到工作流？', a: [[`服务器上需安装 [Comfy Portal Endpoint](${ENDPOINT}) 扩展，并在安装后重新启动 ComfyUI。`, '工作流需要先保存在 ComfyUI 中。', '如果有扩展在 ComfyUI 前面加了登录页面，例如 ComfyUI-Login，工作流将无法转换。'], '现在已无需让浏览器窗口保持打开。如果扩展仍有此要求，请更新扩展。'] },
          { q: '为什么运行时没有预览？', a: ['ComfyUI 开启预览后才会发送画面。启动时请加上 `--preview-method auto`。'] },
          { q: '离开 App，运行会停止吗？', a: ['不会。工作流在你的服务器上运行，回到 App 时，就能看到结果。'] },
        ],
      },
      {
        name: 'Agent',
        list: [
          { q: '使用 Agent 需要什么？', a: ['你需要一个 AI 服务商账户，以及它的 API 密钥。轻点左上角的服务器名称，再轻点设置按钮，然后选择 **AI Provider**。服务商可能收取费用。'] },
          { q: 'Agent 会发送什么？发给谁？', a: ['你的消息，以及回答所需的内容，会从你的设备直接发送给你选择的服务商。App 会先征得你的许可。你可以在 **AI Provider** 的 **Data Sharing** 中更改。详情请见[隐私政策](/zh/privacy)。'] },
          { q: 'Agent 的改动可以撤销吗？', a: ['它对工作流的改动，可以在对话中轻点 **Undo** 撤销。已经开始的运行不会因此停止。'] },
        ],
      },
      {
        name: '1.1.0 版',
        list: [
          ...(OUT ? [] : [{ q: '现在可以下载 2.0 吗？', a: [`还不可以。${release.zh.soon}`] }]),
          { q: '从 1.1.0 更新到 2.0，哪些内容会保留？', a: ['服务器及其令牌、工作流、作品、AI 设置和外观，都会在首次打开 2.0 时自动搬过来。与 Agent 的对话不会保留。'] },
          { q: OUT ? '我使用 Android 或较早版本的 iOS，有什么不同？' : '我使用 1.1.0 版，有什么不同？', a: ['1.1.0 的设计有所不同。添加服务器时，轻点加号按钮，在 **Host** 中填写不带 `http://` 的地址，**Port** 单独填写。如果连接失败，再调整 **Use SSL**。电脑上的步骤相同。', `Android 使用 1.1.0，请在 [Releases](${APK}) 下载 APK。`] },
        ],
      },
    ],
    more: { title: '更多帮助', text: `[提交 Issue](${REPO}/issues)，或写信至 liushun0574@gmail.com。` },
  },
};
