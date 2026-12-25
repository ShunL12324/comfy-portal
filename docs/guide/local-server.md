---
title: Local Server
---

# Local Server

Connect to ComfyUI on a computer that is on the same Wi-Fi as your iPhone or iPad. If you don't have ComfyUI yet, [install it](https://docs.comfy.org/get_started) first.

## 1. Start ComfyUI

By default, only the computer itself can reach ComfyUI. Start it with `--listen` so that other devices on your network can, too. Run this in the ComfyUI folder:

```bash
python main.py --listen 0.0.0.0 --port 8188
```

In Comfy Desktop, open the page of your build, add `--listen 0.0.0.0` under **Startup arguments**, and restart the build.

To see the image take shape during a run, add `--preview-method auto` as well.

## 2. Find the address of the computer

| System | Command |
| :-- | :-- |
| Windows | `ipconfig` |
| macOS | `ipconfig getifaddr en0` |
| Linux | `hostname -I` |

The address usually starts with `192.168.` or `10.`.

## 3. Add the server

In Comfy Portal, tap the server name at the top left, then **Add Server**. The first time, **Add Server** is in the middle of the screen.

- **ComfyUI Address:** the address and the port, for example `192.168.1.20:8188`. You can leave out `http://`.
- **Name:** optional.
- **Server Token:** leave it empty.

![The Add Server screen](../assets/images/add-server.webp){.shot}

Tap **Add**. When iOS asks, allow Comfy Portal to find devices on your local network.

## If it doesn't connect

- Open the same address in Safari on your iPhone. If Safari can't open it either, the cause is on the computer or the network.
- Check that both devices are on the same Wi-Fi. Guest networks often keep devices apart.
- Allow port 8188 in the firewall of the computer.
- In the iOS Settings app, check that **Local Network** is on for Comfy Portal.

The router may give the computer a new address after a while. If so, reserve the address in the settings of the router.
