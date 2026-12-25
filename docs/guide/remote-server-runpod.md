---
title: RunPod
---

# RunPod

Run ComfyUI on a rented GPU at [RunPod](https://www.runpod.io) and connect to it over HTTPS. RunPod charges you while the Pod runs.

## 1. Deploy ComfyUI

In the RunPod console, choose the official ComfyUI template and a GPU.

Before you deploy, open **Edit Template**, then **Environment Variables**, and set `COMFYUI_PASSWORD` to a password of at least 12 characters. ComfyUI doesn't start without it.

With another template, make sure that port `8188` is listed under **Expose HTTP Ports**, and that ComfyUI starts with `--listen 0.0.0.0 --port 8188`. Such a template may have no password. Then anyone who knows the address of the Pod can use it.

## 2. Copy the address

Wait until the log of the Pod says that ComfyUI is ready. The first start can take up to 30 minutes.

Open the Pod, choose **Connect**, and open the HTTP service on port 8188. The address in the browser looks like this:

```text
https://abc123xyz-8188.proxy.runpod.net
```

## 3. Add the server

In Comfy Portal, tap the server name at the top left, then **Add Server**.

- **ComfyUI Address:** the address of the Pod. It needs no port, because `8188` is already part of the name.
- **Name:** optional.
- **Server Token:** tap **Add** next to it and enter your `COMFYUI_PASSWORD`. Leave it empty if your template has no password.

A new Pod has a new address. Edit the server in the app when you deploy again.

## If it doesn't connect

- **Token rejected:** the password is wrong or missing.
- **Server error:** ComfyUI may still be starting. Wait two or three minutes and try again.

Stop the Pod when you are done. RunPod still charges for storage while it is stopped.

More at RunPod: [ComfyUI on a Pod](https://docs.runpod.io/tutorials/pods/comfyui) and [Expose ports](https://docs.runpod.io/pods/configuration/expose-ports).
