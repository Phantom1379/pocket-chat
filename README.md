# Pocket Chat

A personal, private AI chat app for iPhone. Runs a language model entirely on the
device (WebGPU), keeps every chat and setting local, and can fall back to an
online model when you want one. The on-device models include uncensored
open-weight fine-tunes (the Hermes family by default); the app adds no
filtering of its own.

## Install
1. Host this folder (e.g. GitHub Pages).
2. Open the URL in Safari, tap Share > Add to Home Screen.
3. First launch on wifi: pick a model and let it download (~2 GB).
   After that it works offline.

## Chat history sync
Chats auto-sync to a private GitHub repo (set it in the app's Settings: repo
name plus a fine-grained token with Contents read/write on that repo). The
phone keeps a working copy for offline use; the cloud copy is the permanent
one and syncs across devices. Direct iCloud Drive access is not possible from
a web app (Apple restricts it to native apps).

## Notes
- Needs iOS 26 or later for WebGPU (Safari). Older iOS: use Online mode.
- Online fallback speaks the OpenAI-compatible chat API; paste your own key in
  the app's Model sheet. The key stays on the device.
