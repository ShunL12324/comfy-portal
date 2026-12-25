---
title: 远程服务器
lang: zh
---

# 远程服务器

无论身在何处，都能连上你的 ComfyUI。ComfyUI 本身没有密码，请勿在没有保护的情况下，将它的端口开放到互联网。任何人找到它，都能使用你的机器。

| 你的服务器 | 推荐方式 |
| :-- | :-- |
| 家中或工作室的电脑 | [Tailscale](#使用-tailscale) |
| 拥有域名的主机 | [HTTPS 和令牌](#使用-https-和令牌) |

## 使用 Tailscale

Tailscale 将你的设备放进同一个私有网络，无需向互联网开放任何端口。

1. 在电脑和 iPhone 或 iPad 上安装 [Tailscale](https://tailscale.com/download)，并登录同一个账户。
2. 在电脑上启动 ComfyUI：

```bash
python main.py --listen 0.0.0.0 --port 8188
```

3. 查看电脑的 Tailscale 地址：

```bash
tailscale ip -4
```

4. 在 Comfy Portal 中，轻点左上角的服务器名称，再轻点 **Add Server**。填写地址和端口，例如 `100.101.102.103:8188`。

使用 App 时，请保持 Tailscale 开启。

## 使用 HTTPS 和令牌

在 ComfyUI 前面放一个网页服务器，由它提供 HTTPS 并检查令牌。这里以 [Caddy](https://caddyserver.com/docs/install) 为例，它会自动获取证书。你需要一个指向主机的域名，并开放 80 和 443 端口。

1. 启动 ComfyUI，不加 `--listen`，这样只有主机自己能访问它：

```bash
python main.py --port 8188
```

2. 生成一个令牌：

```bash
openssl rand -hex 24
```

3. 将以下内容写入 Caddyfile，换成你的域名和令牌，然后重新载入 Caddy：

```text
comfy.example.com {
	@app header Authorization "Bearer YOUR_TOKEN"
	handle @app {
		reverse_proxy 127.0.0.1:8188
	}
	handle {
		respond 401
	}
}
```

4. 在 Comfy Portal 中，轻点左上角的服务器名称，再轻点 **Add Server**。填写域名，例如 `comfy.example.com`，再轻点 **Server Token** 旁的 **Add**，填入令牌。

App 每次请求都会带上令牌，并将它存于钥匙串。浏览器不会带上令牌，因此这个地址只回应 App。需要在浏览器中打开 ComfyUI 时，可以使用隧道，例如 `ssh -L 8188:127.0.0.1:8188 you@comfy.example.com`。

如果使用其他网页服务器，请允许 WebSocket 连接和大文件上传。

## 如果无法连接

- **Token rejected：** 服务器不接受这个令牌。请编辑服务器，重新填写。
- **Address not found：** 检查域名是否正确，以及 Tailscale 是否开启。
- **Connection refused：** 确认 ComfyUI 正在这个端口上运行。
- **SSL/TLS error：** 检查证书。
