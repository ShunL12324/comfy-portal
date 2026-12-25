---
title: Questions and Answers
---

# Questions and Answers

## Connection

### Do I need to enter http:// or https://?

No. Enter the address and the port, such as `192.168.1.20:8188`, and the app finds out which one the server uses. If you do enter one of them, the app keeps to it.

### Why can't the app reach my server?

Open the same address in Safari on the same device. If Safari can't open it, see the guide for your [local](local-server#if-it-doesn-t-connect) or [remote server](remote-server#if-it-doesn-t-connect). If Safari can open it, check that **Local Network** is on for Comfy Portal in the iOS Settings app.

### My server asks for a user name and a password.

Comfy Portal can send a token, but it can't fill in a sign-in page. Put a [web server that checks a token](remote-server#with-https-and-a-token) in front of ComfyUI. On RunPod, the password of the official ComfyUI template works as the token.

## Workflows and runs

### Why doesn't my workflow import?

The app needs the API format. See [Import a file](workflow-json#import-a-file).

### Why does Sync from Server find nothing?

- The [Comfy Portal Endpoint](https://github.com/ShunL12324/comfy-portal-endpoint) extension has to be installed, and ComfyUI restarted after that.
- The workflow has to be saved in ComfyUI.
- An extension that puts a sign-in page in front of ComfyUI, such as ComfyUI-Login, stops the conversion.

You no longer need to keep a browser window open. Update the extension if it still asks for one.

### Why is there no preview during a run?

ComfyUI sends previews only when they are turned on. Start it with `--preview-method auto`.

### Does a run stop when I leave the app?

No. It runs on your server. The app gets the result when you come back.

## Agent

### What do I need to use Agent?

An account with an AI provider, and an API key from it. Tap the server name at the top left, then the settings button, then **AI Provider**. The provider may charge you.

### What does Agent send, and where?

Your messages and what is needed to answer them go directly from your device to the provider you chose. The app asks for your permission first. You can change it in **AI Provider**, under **Data Sharing**. See the [Privacy Policy](/privacy).

### Can I take back what Agent did?

You can undo its edits to a workflow with **Undo** in the conversation. This doesn't stop a run that has started.

## Version 1.1.0

### What moves over when I update from 1.1.0 to 2.0?

Your servers with their tokens, workflows, results, AI settings and appearance. It happens the first time you open 2.0. Conversations with Agent don't move over.

### I use Android or an earlier iOS. What is different?

Version 1.1.0 has a different design. To add a server there, tap the plus button and fill in **Host** without `http://`, and **Port** in a field of its own. If it doesn't connect, change **Use SSL**. The steps on the computer are the same.

## More help

[Open an issue](https://github.com/ShunL12324/comfy-portal/issues) or write to liushun0574@gmail.com.
