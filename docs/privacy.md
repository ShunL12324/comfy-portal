---
title: Privacy Policy
permalink: /privacy/
---

# Privacy Policy

Last updated: December 25, 2026

Comfy Portal connects your device to ComfyUI servers that you choose. We do not run those servers, and we do not receive your prompts, workflows, pictures or keys.

## What stays on your device

Server addresses, workflows, results, conversations and settings are stored on your device. In version 2.0 and later, server tokens, API keys and SSH credentials are stored in Keychain. In version 1.1 and earlier, they are kept in the app’s own storage on your device. Deleting a server, a result or a key in the app removes it from the app. Items in Keychain can remain after you delete the app, so remove keys in the app first.

## What we receive: crash reports

When the app crashes, it sends a report to [Sentry](https://sentry.io/privacy/), which stores it for us. We use it only to fix the app.

- **Version 2.0 and later:** the report contains the technical trace of the crash and the version of iOS and of the app. It contains no names, prompts, pictures, server addresses or keys. The app does not record the screen.
- **Version 1.1 and earlier:** reports also contain error logs, the device model and, for some sessions, a replay of the screen in which text and pictures are masked.

Like any internet service, Sentry sees the IP address a report comes from. We do not use it to identify you. Sentry deletes reports after its retention period. To ask for deletion earlier, write to us.

We use no analytics and no advertising, and we do not track you.

## What goes to services you choose

- **Your ComfyUI server** receives the workflows you run, with their prompts, and the pictures, videos and sound you use as input or upload.
- **Your AI provider**, if you set one up, receives your messages to Agent, the files and pictures you attach, the workflow in use, details of your server, and what Agent's tools return, such as files and command output. This goes directly from your device, with your own API key. From version 2.0, the app asks for your permission first, and you can withdraw it in Settings, under AI Provider.
- **Hugging Face and Civitai** receive the token you saved for them when you check it or download a model.
- **Your own computer**, if you set up SSH, receives the commands that Agent runs, and a Hugging Face or Civitai token when it downloads a model that needs one.
- **Other websites** receive a request when you ask Agent to fetch something from them.

Each of these has its own privacy policy and decides how long it keeps your data. Use servers and providers you trust. You can remove a server, a provider or a key in the app at any time.

## Permissions

- **Local Network:** to reach a ComfyUI server on your network.
- **Camera and Photos:** to use a picture as input or attach it for Agent, and to save results. A picture you choose is sent to your ComfyUI server or your AI provider, depending on where you use it.

## Age

The app is not intended for people under 13. It contains no AI models, but the models on your server may create content for adults.

## Changes and contact

We post changes on this page. Questions and requests: liushun0574@gmail.com
