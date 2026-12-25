## 1. Network Setup

Ensure your phone and the computer running ComfyUI are on the same local network (connected to the same WiFi/router).

To find your computer's IP address:
- Windows: Open Command Prompt and type "ipconfig"
- macOS: Open Terminal and type "ifconfig" or go to System Settings → Network
- Linux: Open Terminal and type "ip addr" or "ifconfig"

> Look for IPv4 address, usually starting with 192.168.x.x or 10.0.x.x

## 2. Start the Server

After installation, start the ComfyUI server with network access enabled:

```bash
python main.py --listen 0.0.0.0 --port 8188
```

This will start the server on port 8188 and make it accessible from other devices on your network.

## 3. Connect to the Server
1. Tap **Add connection** below.
2. Enter the computer’s local IP address and port together in **Host**, for example\
`192.168.1.100:8188`
3. **Name** is optional.
4. Tap **Connect**.

For troubleshooting and additional setup options, visit:

[ComfyUI GitHub Repository →](https://github.com/comfyanonymous/ComfyUI)

[ComfyUI Installation Guide →](https://github.com/comfyanonymous/ComfyUI#installing)
