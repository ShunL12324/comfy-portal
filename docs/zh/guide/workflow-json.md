---
title: 添加工作流
lang: zh
---

# 添加工作流

将工作流带到 Comfy Portal，有三种方式。每一种都从 Workflows 页面右上角带加号的按钮开始。

![添加工作流的菜单](../../assets/images/add-workflow.webp){.shot}

## 从服务器同步

工作流较多时，这是最省事的方式。服务器上需安装 [Comfy Portal Endpoint](https://github.com/ShunL12324/comfy-portal-endpoint) 扩展。

1. 在 ComfyUI Manager 中搜索 `comfy-portal-endpoint` 并安装，或者克隆：

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/ShunL12324/comfy-portal-endpoint
```

2. 重新启动 ComfyUI。首次启动会久一些，因为扩展要安装一个用来转换工作流的小型浏览器。
3. 在 Comfy Portal 中，选择 **Sync from Server**。

ComfyUI 中保存的工作流，都会出现在 App 里。

## 导入文件

1. 在 ComfyUI 中打开工作流，确认它能运行。
2. 选择 **File**，再选择 **Export Workflow (API)**。在部分版本中，菜单叫 **Workflow**，选项叫 **Export (API)**。如果找不到，请在 ComfyUI 的设置中打开 **Dev Mode**。
3. 将文件传到 iPhone 或 iPad，例如使用隔空投送或 iCloud 云盘。
4. 在 Comfy Portal 中，选择 **Choose JSON File**。如果拷贝的是文件中的文本，请选择 **Paste JSON**。

::: tip 提示
App 需要 API 格式。用普通的 **Export** 导出的文件无法使用。
:::

## 从模板开始

选择 **Starter Templates**，挑一个简单的工作流，例如文生图。模板用到的模型，服务器上需要有。你也可以在工作流页面换成其他模型。
