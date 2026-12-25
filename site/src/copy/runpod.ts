// The guide for ComfyUI on a rented GPU. The facts are those of docs/guide/remote-server-runpod.md; `code` and **names on a screen** are marked.
import { shared } from './guide';
export const POD = 'abc123xyz';
export const TAIL = '-8188.proxy.runpod.net';

export const runpod = {
  en: {
    head: { title: 'Connect to ComfyUI on RunPod: Comfy Portal', text: 'Run ComfyUI on a rented GPU at RunPod and connect to it from your iPhone or iPad over HTTPS.' },
    title: 'Connect |to RunPod.',
    lead: 'Run ComfyUI on a rented GPU at [RunPod](https://www.runpod.io) and connect to it over HTTPS. RunPod charges you while the Pod runs.',
    deploy: {
      id: '_1-deploy-comfyui',
      title: 'Deploy ComfyUI',
      text: 'In the RunPod console, choose the official ComfyUI template and a GPU.',
      then: 'Before you deploy, open **Edit Template**, then **Environment Variables**, and set `COMFYUI_PASSWORD` to a password of at least 12 characters. ComfyUI doesn’t start without it.',
      other: { title: 'With another template', text: 'Make sure that port `8188` is listed under **Expose HTTP Ports**, and that ComfyUI starts with `--listen 0.0.0.0 --port 8188`. Such a template may have no password. Then anyone who knows the address of the Pod can use it.' },
    },
    copy: {
      id: '_2-copy-the-address',
      title: 'Copy the address',
      text: 'Wait until the log of the Pod says that ComfyUI is ready. The first start can take up to 30 minutes.',
      then: 'Open the Pod, choose **Connect**, and open the HTTP service on port 8188. Copy the address from the browser.',
      label: 'Paste the address here',
      hint: shared.en.keeps,
      wrong: `The address of a Pod looks like this: https://${POD}${TAIL}`,
    },
    add: {
      id: '_3-add-the-server',
      title: 'Add the server',
      text: shared.en.add,
      fields: [
        { name: 'ComfyUI Address', note: 'It needs no port, because `8188` is already part of the name.' },
        { name: 'Name', value: shared.en.optional },
        { name: 'Server Token', value: 'Tap **Add** next to it and enter your `COMFYUI_PASSWORD`.', note: 'Leave it empty if your template has no password.' },
      ],
      token: 'Enter your `COMFYUI_PASSWORD`.',
      then: 'A new Pod has a new address. Edit the server in the app when you deploy again.',
      alt: 'The Add Server screen of the app with the address of the Pod and the password filled in.',
    },
    done: { title: 'When you are done', text: 'Stop the Pod. RunPod still charges for storage while it is stopped.', more: 'More at RunPod: [ComfyUI on a Pod](https://docs.runpod.io/tutorials/pods/comfyui) and [Expose ports](https://docs.runpod.io/pods/configuration/expose-ports).' },
    trouble: {
      id: 'if-it-doesn-t-connect',
      title: shared.en.trouble,
      text: 'The app tells you what is wrong.',
      cases: [
        { app: 'Token rejected', text: 'The password is wrong or missing.' },
        { app: 'Server error', text: 'ComfyUI may still be starting. Wait two or three minutes and try again.' },
      ],
    },
  },
  zh: {
    head: { title: '连上 RunPod 上的 ComfyUI：Comfy Portal', text: '在 RunPod 租用 GPU 运行 ComfyUI，用 iPhone 或 iPad 通过 HTTPS 连接。' },
    title: '连上 |RunPod。',
    lead: '在 [RunPod](https://www.runpod.io) 租用 GPU 运行 ComfyUI，并通过 HTTPS 连接。Pod 运行期间，RunPod 会收取费用。',
    deploy: {
      id: '_1-部署-comfyui',
      title: '部署 ComfyUI',
      text: '在 RunPod 控制台中，选择官方的 ComfyUI 模板和一款 GPU。',
      then: '部署之前，打开 **Edit Template**，再打开 **Environment Variables**，将 `COMFYUI_PASSWORD` 设为至少 12 个字符的密码。没有密码，ComfyUI 不会启动。',
      other: { title: '如果使用其他模板', text: '请确认 **Expose HTTP Ports** 中有 `8188`，并且 ComfyUI 以 `--listen 0.0.0.0 --port 8188` 启动。这类模板可能没有密码，任何人知道 Pod 的地址，都能使用它。' },
    },
    copy: {
      id: '_2-复制地址',
      title: '拷贝地址',
      text: '等待 Pod 的日志显示 ComfyUI 已就绪。首次启动最长可能需要 30 分钟。',
      then: '打开 Pod，选择 **Connect**，再打开 8188 端口的 HTTP 服务。然后从浏览器中拷贝地址。',
      label: '在这里粘贴地址',
      hint: shared.zh.keeps,
      wrong: `Pod 的地址类似这样：https://${POD}${TAIL}`,
    },
    add: {
      id: '_3-添加服务器',
      title: '添加服务器',
      text: shared.zh.add,
      fields: [
        { name: 'ComfyUI Address', note: '无需填写端口，`8188` 已经包含在地址中。' },
        { name: 'Name', value: shared.zh.optional },
        { name: 'Server Token', value: '轻点旁边的 **Add**，填写你的 `COMFYUI_PASSWORD`。', note: '如果模板没有密码，请留空。' },
      ],
      token: '填写你的 `COMFYUI_PASSWORD`。',
      then: '每个新 Pod 都有新的地址。重新部署后，请在 App 中编辑服务器。',
      alt: 'App 的 Add Server 页面，Pod 的地址和密码都已填好。',
    },
    done: { title: '用完之后', text: '请停止 Pod。停止期间，RunPod 仍会收取存储费用。', more: '更多内容，请见 RunPod 文档：[在 Pod 上运行 ComfyUI](https://docs.runpod.io/tutorials/pods/comfyui)、[开放端口](https://docs.runpod.io/pods/configuration/expose-ports)。' },
    trouble: {
      id: '如果无法连接',
      title: shared.zh.trouble,
      text: '问题出在哪里，App 会告诉你。',
      cases: [
        { app: 'Token rejected', text: '密码不正确，或没有填写。' },
        { app: 'Server error', text: 'ComfyUI 可能还在启动。请等待两三分钟，再试一次。' },
      ],
    },
  },
} as const;
