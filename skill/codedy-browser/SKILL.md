---
name: codedy-browser
description: Use the user's real Chrome (their logins, their open tabs) through the Codedy Browser extension, to open pages, read them, click, type, take screenshots or check a web app. Use when the user asks to do something in the browser, look at a website, test a page in Chrome, or when the codedy-browser MCP tools are not loaded.
---

# Codedy Browser

The user's Chrome has the Codedy Browser extension. It shows the user which Codedy account
(Claude Code, Codex, Antigravity or OpenCode, and the account's name) is using the browser,
and puts your tabs in a tab group named after your account.

## Which way to call it

1. If tools named `codedy-browser` (e.g. `mcp__codedy-browser__snapshot`, `codedy-browser_snapshot`)
   are loaded, use them.
2. Otherwise call the same tools from the shell:

```bash
codedy-browser call navigate url=https://example.com
codedy-browser call snapshot
codedy-browser call click ref=e12
codedy-browser call type ref=e7 text="hello world" submit=true
codedy-browser call screenshot          # prints the path of the saved PNG: open it to look
codedy-browser call evaluate '{"expression": "document.title"}'
codedy-browser tools                    # every tool and its arguments
codedy-browser status                   # is the extension connected?
```

Arguments are `key=value` (numbers, `true`/`false` and JSON arrays are parsed) or one JSON object.

## How to work

- `navigate` opens a tab in your group if you have none. To use a page the user already has
  open, run `tabs`, then `tab_select tabId=…`.
- `snapshot` gives the page as text with refs like `[ref=e12]`. Use them with `click`, `type`,
  `hover`, `select`, `scroll`, `text`. After the page changes, take a new snapshot: old refs may
  be gone.
- Prefer `snapshot` over `screenshot` for finding things; use `screenshot` to check how it looks.
- `wait text="Saved"` waits for a text to appear; `console` shows the tab's console errors.
- If a call says the extension is not connected, paused or blocked, tell the user: they control
  this from the Codedy Browser button in Chrome. Do not retry in a loop.
- These are the user's real sessions. Ask before buying, sending messages, posting, deleting or
  changing account settings.
