## 1. Network Requirements

Ensure your remote server meets these requirements:
- A public IP address or domain name
- Port 8188 (or your chosen port) is open and accessible
- Firewall configured to allow incoming connections

## 2. HTTPS Setup (Required)

Due to Apple's security restrictions, **HTTPS is required** for all remote connections. You must configure SSL/TLS on your server.
- Follow ComfyUI's built-in SSL/TLS setup guide: [ComfyUI TLS/SSL Setup Guide →](https://github.com/comfyanonymous/ComfyUI?tab=readme-ov-file#how-to-use-tlsssl)

Alternatively, you can use Nginx or similar web servers as a reverse proxy to handle HTTPS.

## 3. Connect to the Server
1. Tap **Add connection** below.
2. Enter the HTTPS address in **Host**. Include any custom port, as in this example.\
`https://comfy.example.com:8443`
3. **Name** is optional.
4. Tap **Connect**.

For troubleshooting and additional setup options, visit:

[ComfyUI GitHub Repository →](https://github.com/comfyanonymous/ComfyUI)

[ComfyUI Installation Guide →](https://github.com/comfyanonymous/ComfyUI#installing)
