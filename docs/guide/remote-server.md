---
title: Remote Server
---

# Remote Server

Reach ComfyUI from anywhere. ComfyUI has no password of its own, so never open its port to the internet without protection. Anyone who finds it could use your machine.

| Your server | Use |
| :-- | :-- |
| A computer at home or in the studio | [Tailscale](#with-tailscale) |
| A host with its own domain name | [HTTPS and a token](#with-https-and-a-token) |

## With Tailscale

Tailscale puts your devices in a private network. Nothing is open to the internet.

1. Install [Tailscale](https://tailscale.com/download) on the computer and on your iPhone or iPad. Sign in with the same account on both.
2. Start ComfyUI on the computer:

```bash
python main.py --listen 0.0.0.0 --port 8188
```

3. Show the Tailscale address of the computer:

```bash
tailscale ip -4
```

4. In Comfy Portal, tap the server name at the top left, then **Add Server**. Enter the address and the port, for example `100.101.102.103:8188`.

Keep Tailscale on while you use the app.

## With HTTPS and a token

A web server in front of ComfyUI adds HTTPS and checks a token. This example uses [Caddy](https://caddyserver.com/docs/install), which gets the certificate by itself. You need a domain name that points to the host, with ports 80 and 443 open.

1. Start ComfyUI without `--listen`, so that only the host itself can reach it:

```bash
python main.py --port 8188
```

2. Make a token:

```bash
openssl rand -hex 24
```

3. Put this in the Caddyfile, with your domain name and your token, and reload Caddy:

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

4. In Comfy Portal, tap the server name at the top left, then **Add Server**. Enter the domain name, for example `comfy.example.com`, then tap **Add** next to **Server Token** and enter the token.

The app sends the token with every request and keeps it in Keychain. A browser doesn't send it, so this address answers only to the app. To open ComfyUI in a browser, use a tunnel such as `ssh -L 8188:127.0.0.1:8188 you@comfy.example.com`.

If you use another web server, let it pass WebSocket connections and large uploads.

## If it doesn't connect

- **Token rejected:** the server doesn't accept the token. Edit the server and enter it again.
- **Address not found:** check the domain name, and whether Tailscale is on.
- **Connection refused:** check that ComfyUI is running on this port.
- **SSL/TLS error:** check the certificate.
