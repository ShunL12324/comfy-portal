---
title: 本地服务器
lang: zh
---

# 本地服务器

连接同一 Wi-Fi 下电脑上的 ComfyUI。如果还没有 ComfyUI，请先[安装](https://docs.comfy.org/zh/get_started)。

## 1. 启动 ComfyUI

默认情况下，只有电脑自己能访问 ComfyUI。启动时加上 `--listen`，同一网络中的其他设备才能连接。在 ComfyUI 目录中运行：

```bash
python main.py --listen 0.0.0.0 --port 8188
```

如果使用 Comfy Desktop，请打开所用 Build 的页面，在 **Startup arguments** 中加入 `--listen 0.0.0.0`，然后重新启动。

想在运行时看着画面成形，再加上 `--preview-method auto`。

## 2. 查看电脑的地址

| 系统 | 命令 |
| :-- | :-- |
| Windows | `ipconfig` |
| macOS | `ipconfig getifaddr en0` |
| Linux | `hostname -I` |

地址通常以 `192.168.` 或 `10.` 开头。

## 3. 添加服务器

在 Comfy Portal 中，轻点左上角的服务器名称，再轻点 **Add Server**。首次使用时，**Add Server** 就在屏幕中间。

- **ComfyUI Address：** 填写地址和端口，例如 `192.168.1.20:8188`。`http://` 可以省略。
- **Name：** 名称，可不填。
- **Server Token：** 留空。

![Add Server 页面](../../assets/images/add-server.webp){.shot}

轻点 **Add**。iOS 询问时，请允许 Comfy Portal 查找本地网络中的设备。

## 如果无法连接

- 在 iPhone 的 Safari 浏览器中打开同一个地址。如果也打不开，问题出在电脑或网络上。
- 确认两台设备连接的是同一个 Wi-Fi。访客网络通常不允许设备互相访问。
- 在电脑的防火墙中放行 8188 端口。
- 前往 iOS 的“设置”，确认已为 Comfy Portal 打开“本地网络”。

过一段时间，路由器可能会为电脑分配新的地址。遇到这种情况，可以在路由器设置中为电脑保留固定地址。
