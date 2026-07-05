# Marinara Social Lite

A drop-in Marinara extension that adds a Twitter-style social feed to the
running Marinara page — no rebuild, no branch switch.

## Install

1. Open Marinara → **Settings → Extensions**.
2. Click **Import Extension** and choose `social-lite.json` from this folder.
3. A floating **#** button appears in the bottom-right of the page. Click it.

To uninstall, remove the extension from the same Settings panel.

## What you get

- A floating button that opens a Twitter-like overlay.
- A timeline of posts authored by you or generated for any of your
  characters.
- Likes and comments (yours and AI characters').
- AI text generation through your existing default chat connection — no
  extra keys or setup.

## What's intentionally missing

This lite extension is a thin client-only wrapper. For the full experience,
use the `claude/marinara-twitter-extension-FQ9Kv` branch, which adds:

| Feature                              | Lite extension | Full branch |
| ------------------------------------ | -------------- | ----------- |
| Twitter-like UI                      | ✅              | ✅           |
| User posts, likes, comments          | ✅ localStorage | ✅ database  |
| AI text posts and replies            | ✅              | ✅           |
| Image attachments on AI posts        | ❌              | ✅           |
| **Autonomous "live" simulation**     | ❌              | ✅           |
| **Cross-context bridge** (chars know what they posted in other chats / vice-versa) | ❌ | ✅ |
| Multi-device sync                    | ❌              | ✅           |

Posts, likes, and comments are stored in `localStorage` under
`marinara-social-lite-v1` — they live in this browser only and won't sync
across devices.

## How AI generation works

The extension cannot register new server routes, so it can't call an LLM
directly. Instead, when you click **Generate**, it:

1. Finds or creates a hidden chat per character named `[social-lite] scratch`
   (one per character — they appear in your chats list).
2. Posts a short "write a Twitter post in character" steering message into
   that chat.
3. Calls `/api/generate` and reads back the assistant reply via SSE.
4. Deletes both the steering message and the reply so the scratch chat
   stays empty for next time.

This means the extension uses whichever LLM connection is currently your
default. Generation cost is the same as one short chat reply.

## Build

The installable JSON is rebuilt from `src.js` and `src.css` with:

```bash
node build.mjs
```

This writes `social-lite.json` next to the source files. The Marinara
extension format is a single JSON object with `name`, `description`, `css`,
`js`, and `enabled` fields — open `social-lite.json` to see the result.

## Limits

- CSS is capped at 256 KiB and JS at 1 MiB by the Marinara extension
  loader. The current bundle is well under both.
- Extensions cannot reach `/api/extensions/*` or `/api/admin/*` — this is
  enforced by the host. The lite extension does not need either.
