// The guide for a server away from home. The facts are those of docs/guide/remote-server.md; `code` and **names in the app** are marked.
import { START } from './home';
import { shared } from './guide';
export const TAILNET = '100.101.102.103';
export const DOMAIN = 'comfy.example.com';
const install = 'https://tailscale.com/download';
const caddy = 'https://caddyserver.com/docs/install';
const alone = 'python main.py --port 8188';

export const remote = {
  en: {
    head: { title: 'Connect to ComfyUI from anywhere: Comfy Portal', text: 'Reach ComfyUI from anywhere: through Tailscale, or through a web server that adds HTTPS and checks a token.' },
    title: 'Connect |from anywhere.',
    lead: 'ComfyUI has no password of its own, so never open its port to the internet without protection. Anyone who finds it could use your machine. These two ways keep it yours.',
    choice: 'Your server',
    tailscale: {
      id: 'with-tailscale',
      choice: 'A computer at home',
      title: 'With Tailscale',
      text: 'For a computer at home or in the studio. Tailscale puts your devices in a private network. Nothing is open to the internet.',
      install: { title: 'Install Tailscale', text: `Install [Tailscale](${install}) on the computer and on your iPhone or iPad. Sign in with the same account on both.` },
      start: { title: 'Start ComfyUI', text: 'Run this on the computer:', code: START },
      find: { title: 'Find the Tailscale address', text: 'This shows the address of the computer in your private network:', code: 'tailscale ip -4', hint: `It starts with 100. ${shared.en.keeps}`, wrong: `Enter only the address, for example ${TAILNET}.` },
      add: { title: 'Add the server', text: shared.en.add, fields: [{ name: 'ComfyUI Address' }, { name: 'Name', value: shared.en.optional }, { name: 'Server Token', value: shared.en.empty }], then: 'Tap **Add**. Keep Tailscale on while you use the app.' },
    },
    https: {
      id: 'with-https-and-a-token',
      choice: 'A host with a domain',
      title: 'With HTTPS and a token',
      text: `A web server in front of ComfyUI adds HTTPS and checks a token. This example uses [Caddy](${caddy}), which gets the certificate by itself. You need a domain name that points to the host, with ports 80 and 443 open.`,
      start: { title: 'Start ComfyUI', text: 'Start it without `--listen`, so that only the host itself can reach it:', code: alone },
      token: { title: 'Make a token', text: 'Run this and keep what it prints:', code: 'openssl rand -hex 24' },
      caddy: {
        title: 'Put Caddy in front',
        text: 'Put this in the Caddyfile, with your domain name and your token, and reload Caddy:',
        label: 'Enter your domain name here',
        hint: shared.en.keeps.replace('This page then shows it', 'This page then puts it'),
        wrong: `Enter only the name, for example ${DOMAIN}.`,
        other: 'If you use another web server, let it pass WebSocket connections and large uploads.',
      },
      add: {
        title: 'Add the server',
        text: shared.en.add,
        fields: [{ name: 'ComfyUI Address' }, { name: 'Name', value: shared.en.optional }, { name: 'Server Token', value: 'Tap **Add** next to it and enter the token.', note: 'The app sends it with every request and keeps it in Keychain.' }],
        token: 'Enter the token.',
        then: 'A browser doesn’t send the token, so this address answers only to the app. To open ComfyUI in a browser, use a tunnel such as this one:',
      },
    },
    alt: 'The Add Server screen of the app with the address and the token filled in.',
    trouble: {
      id: 'if-it-doesn-t-connect',
      title: shared.en.trouble,
      text: 'The app tells you what is wrong.',
      cases: [
        { app: 'Token rejected', text: 'The server doesn’t accept the token. Edit the server and enter it again.' },
        { app: 'Address not found', text: 'Check the domain name, and whether Tailscale is on.' },
        { app: 'Connection refused', text: 'Check that ComfyUI is running on this port.' },
        { app: 'SSL/TLS error', text: 'Check the certificate.' },
      ],
    },
  },
  zh: {
    head: { title: '无论身在何处，都能连上 ComfyUI：Comfy Portal', text: '通过 Tailscale，或通过提供 HTTPS 并检查令牌的网页服务器，随处连上你的 ComfyUI。' },
    title: '无论身在何处，|都能连上。',
    lead: 'ComfyUI 本身没有密码，请勿在没有保护的情况下，将它的端口开放到互联网。任何人找到它，都能使用你的机器。下面两种方式，让它只为你所用。',
    choice: '你的服务器',
    tailscale: {
      id: '使用-tailscale',
      choice: '家中或工作室的电脑',
      title: '使用 Tailscale',
      text: 'Tailscale 将你的设备放进同一个私有网络，无需向互联网开放任何端口。',
      install: { title: '安装 Tailscale', text: `在电脑和 iPhone 或 iPad 上安装 [Tailscale](${install})，并登录同一个账户。` },
      start: { title: '启动 ComfyUI', text: '在电脑上运行：', code: START },
      find: { title: '查看 Tailscale 地址', text: '运行下面的命令，就能看到电脑在私有网络中的地址：', code: 'tailscale ip -4', hint: `以 100. 开头。${shared.zh.keeps}`, wrong: `只填写地址即可，例如 ${TAILNET}。` },
      add: { title: '添加服务器', text: shared.zh.add, fields: [{ name: 'ComfyUI Address' }, { name: 'Name', value: shared.zh.optional }, { name: 'Server Token', value: shared.zh.empty }], then: '轻点 **Add**。使用 App 时，请保持 Tailscale 开启。' },
    },
    https: {
      id: '使用-https-和令牌',
      choice: '拥有域名的主机',
      title: '使用 HTTPS 和令牌',
      text: `在 ComfyUI 前面放一个网页服务器，由它提供 HTTPS 并检查令牌。这里以 [Caddy](${caddy}) 为例，它会自动获取证书。你需要一个指向主机的域名，并开放 80 和 443 端口。`,
      start: { title: '启动 ComfyUI', text: '启动时不加 `--listen`，这样只有主机自己能访问它：', code: alone },
      token: { title: '生成一个令牌', text: '运行下面的命令，收好它给出的内容：', code: 'openssl rand -hex 24' },
      caddy: {
        title: '让 Caddy 守在前面',
        text: '将以下内容写入 Caddyfile，换成你的域名和令牌，然后重新载入 Caddy：',
        label: '在这里填写域名',
        hint: '填好后，本页会在用到它的地方直接换上。域名不会发送到任何地方。',
        wrong: `只填写域名即可，例如 ${DOMAIN}。`,
        other: '如果使用其他网页服务器，请允许 WebSocket 连接和大文件上传。',
      },
      add: {
        title: '添加服务器',
        text: shared.zh.add,
        fields: [{ name: 'ComfyUI Address' }, { name: 'Name', value: shared.zh.optional }, { name: 'Server Token', value: '轻点旁边的 **Add**，填入令牌。', note: 'App 每次请求都会带上令牌，并将它存于钥匙串。' }],
        token: '填入令牌。',
        then: '浏览器不会带上令牌，因此这个地址只回应 App。需要在浏览器中打开 ComfyUI 时，可以使用隧道，例如：',
      },
    },
    alt: 'App 的 Add Server 页面，地址和令牌都已填好。',
    trouble: {
      id: '如果无法连接',
      title: shared.zh.trouble,
      text: '问题出在哪里，App 会告诉你。',
      cases: [
        { app: 'Token rejected', text: '服务器不接受这个令牌。请编辑服务器，重新填写。' },
        { app: 'Address not found', text: '检查域名是否正确，以及 Tailscale 是否开启。' },
        { app: 'Connection refused', text: '确认 ComfyUI 正在这个端口上运行。' },
        { app: 'SSL/TLS error', text: '检查证书。' },
      ],
    },
  },
} as const;

/** The Caddyfile of the example. The domain name stands where 0 is. */
export const caddyfile = (domain: string) => [domain, ' {\n\t@app header Authorization "Bearer YOUR_TOKEN"\n\thandle @app {\n\t\treverse_proxy 127.0.0.1:8188\n\t}\n\thandle {\n\t\trespond 401\n\t}\n}'] as const;
