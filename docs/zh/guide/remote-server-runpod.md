---
title: RunPod
lang: zh
---

# RunPod

在 [RunPod](https://www.runpod.io) 租用 GPU 运行 ComfyUI，并通过 HTTPS 连接。Pod 运行期间，RunPod 会收取费用。

## 1. 部署 ComfyUI

在 RunPod 控制台中，选择官方的 ComfyUI 模板和一款 GPU。

部署之前，打开 **Edit Template**，再打开 **Environment Variables**，将 `COMFYUI_PASSWORD` 设为至少 12 个字符的密码。没有密码，ComfyUI 不会启动。

如果使用其他模板，请确认 **Expose HTTP Ports** 中有 `8188`，并且 ComfyUI 以 `--listen 0.0.0.0 --port 8188` 启动。这类模板可能没有密码，任何人知道 Pod 的地址，都能使用它。

## 2. 复制地址

等待 Pod 的日志显示 ComfyUI 已就绪。首次启动最长可能需要 30 分钟。

打开 Pod，选择 **Connect**，再打开 8188 端口的 HTTP 服务。浏览器中的地址类似这样：

```text
https://abc123xyz-8188.proxy.runpod.net
```

## 3. 添加服务器

在 Comfy Portal 中，轻点左上角的服务器名称，再轻点 **Add Server**。

- **ComfyUI Address：** 填写 Pod 的地址。无需填写端口，`8188` 已经包含在地址中。
- **Name：** 名称，可不填。
- **Server Token：** 轻点旁边的 **Add**，填写你的 `COMFYUI_PASSWORD`。如果模板没有密码，请留空。

每个新 Pod 都有新的地址。重新部署后，请在 App 中编辑服务器。

## 如果无法连接

- **Token rejected：** 密码不正确，或没有填写。
- **Server error：** ComfyUI 可能还在启动。请等待两三分钟，再试一次。

用完后，请停止 Pod。停止期间，RunPod 仍会收取存储费用。

更多内容，请见 RunPod 文档：[在 Pod 上运行 ComfyUI](https://docs.runpod.io/tutorials/pods/comfyui)、[开放端口](https://docs.runpod.io/pods/configuration/expose-ports)。
