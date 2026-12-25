---
title: 常见问题
lang: zh
---

# 常见问题

## 连接

### 需要填写 http:// 或 https:// 吗？

不需要。填写地址和端口即可，例如 `192.168.1.20:8188`，App 会自动判断服务器使用哪一种。如果你填写了，App 就只用你填的那一种。

### 为什么 App 连不上我的服务器？

在同一台设备的 Safari 浏览器中打开这个地址。如果也打不开，请查看[本地服务器](local-server#如果无法连接)或[远程服务器](remote-server#如果无法连接)指南。如果能打开，请前往 iOS 的“设置”，确认已为 Comfy Portal 打开“本地网络”。

### 我的服务器要求输入用户名和密码，怎么办？

Comfy Portal 可以发送令牌，但无法填写登录页面。请在 ComfyUI 前面放一个[检查令牌的网页服务器](remote-server#使用-https-和令牌)。如果使用 RunPod 的官方 ComfyUI 模板，将它的密码填作令牌即可。

## 工作流与运行

### 为什么我的工作流无法导入？

App 需要 API 格式的文件。请见[导入文件](workflow-json#导入文件)。

### 为什么 Sync from Server 没有找到工作流？

- 服务器上需安装 [Comfy Portal Endpoint](https://github.com/ShunL12324/comfy-portal-endpoint) 扩展，并在安装后重新启动 ComfyUI。
- 工作流需要先保存在 ComfyUI 中。
- 如果有扩展在 ComfyUI 前面加了登录页面，例如 ComfyUI-Login，工作流将无法转换。

现在已无需让浏览器窗口保持打开。如果扩展仍有此要求，请更新扩展。

### 为什么运行时没有预览？

ComfyUI 开启预览后才会发送画面。启动时请加上 `--preview-method auto`。

### 离开 App，运行会停止吗？

不会。工作流在你的服务器上运行，回到 App 时，就能看到结果。

## Agent

### 使用 Agent 需要什么？

你需要一个 AI 服务商账户，以及它的 API 密钥。轻点左上角的服务器名称，再轻点设置按钮，然后选择 **AI Provider**。服务商可能收取费用。

### Agent 会发送什么？发给谁？

你的消息，以及回答所需的内容，会从你的设备直接发送给你选择的服务商。App 会先征得你的许可。你可以在 **AI Provider** 的 **Data Sharing** 中更改。详情请见[隐私政策](/zh/privacy)。

### Agent 的改动可以撤销吗？

它对工作流的改动，可以在对话中轻点 **Undo** 撤销。已经开始的运行不会因此停止。

## 1.1.0 版

### 从 1.1.0 更新到 2.0，哪些内容会保留？

服务器及其令牌、工作流、作品、AI 设置和外观，都会在首次打开 2.0 时自动搬过来。与 Agent 的对话不会保留。

### 我使用 Android 或较早版本的 iOS，有什么不同？

1.1.0 的设计有所不同。添加服务器时，轻点加号按钮，在 **Host** 中填写不带 `http://` 的地址，**Port** 单独填写。如果连接失败，再调整 **Use SSL**。电脑上的步骤相同。

## 更多帮助

[提交 Issue](https://github.com/ShunL12324/comfy-portal/issues)，或写信至 liushun0574@gmail.com。
