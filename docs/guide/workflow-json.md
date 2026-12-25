---
title: Add Workflows
---

# Add Workflows

There are three ways to bring a workflow into Comfy Portal. Each starts at the button with the plus sign at the top right of the Workflows page.

![The Add Workflow menu](../assets/images/add-workflow.webp){.shot}

## Sync from your server

This is the easiest way when you have many workflows. It needs the [Comfy Portal Endpoint](https://github.com/ShunL12324/comfy-portal-endpoint) extension on the server.

1. In ComfyUI Manager, search for `comfy-portal-endpoint` and install it. Or clone it:

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/ShunL12324/comfy-portal-endpoint
```

2. Restart ComfyUI. The first start takes longer, because the extension installs a small browser that converts the workflows.
3. In Comfy Portal, choose **Sync from Server**.

The app shows every workflow that is saved in ComfyUI.

## Import a file

1. Open the workflow in ComfyUI and check that it runs.
2. Choose **File**, then **Export Workflow (API)**. In some versions, the menu is called **Workflow** and the item **Export (API)**. If you can't find it, turn on **Dev Mode** in the settings of ComfyUI.
3. Bring the file to your iPhone or iPad, for example with AirDrop or iCloud Drive.
4. In Comfy Portal, choose **Choose JSON File**. If you copied the text of the file instead, choose **Paste JSON**.

::: tip
The app needs the API format. A file from the plain **Export** item doesn't work.
:::

## Start from a template

Choose **Starter Templates** for a simple workflow, such as text to image. Your server needs the model that the template uses. You can choose another model on the workflow page.
