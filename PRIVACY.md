# Privacy Policy — Codedy Browser

**Last Updated:** December 12, 2026

Codedy Browser is a local developer tool that connects AI command-line interfaces (such as Claude Code, Codex, Antigravity, and OpenCode) running on your own computer to your local Chrome browser.

## 1. Data Collection & Transmission

**Codedy Browser does not collect, store on external servers, sell, or share any personal data.**

- **100% Local Communication:** The extension communicates exclusively with the local companion hub (`ws://127.0.0.1:47321`) running on your own machine (`localhost`). No browsing history, page content, screenshots, credentials, cookies, or telemetry are ever sent to Codedy servers or any third-party servers by this extension.
- **No Analytics or Tracking:** Codedy Browser contains zero analytics, advertising SDKs, crash reporters, or remote scripts.

## 2. How Browser Data Is Used Locally

When you explicitly run an AI CLI tool locally and allow it to connect to Codedy Browser, the extension performs only the browser actions requested by that local tool:
- Reading page structure, text, console logs, or taking screenshots of tabs you allow it to access.
- Navigating, clicking, typing, scrolling, and organizing agent-created tabs into labeled tab groups.

All such data stays strictly between Chrome and your local CLI process on your machine. Any data sent by your AI CLI to its respective AI model provider is governed by your CLI's and provider's own privacy policies, not by Codedy Browser.

## 3. Local Storage

The extension uses Chrome's built-in `chrome.storage.local` and `chrome.storage.session` solely to store:
- Your Pause toggle preference (`paused`).
- Ephemeral session state (active agent list, tab group IDs, and recent local activity log for the popup UI).

This data never leaves your browser.

## 4. User Control

You remain in full control at all times via the Codedy Browser toolbar popup:
- **Pause:** Immediately refuse all incoming calls from all local agents.
- **Block / Disconnect:** Block or disconnect individual agents at any time.
- **Visual Indicators:** Chrome's native debugging banner, per-agent tab groups, and on-page visual frame/pointer indicators clearly show when an agent is active.

## 5. Permissions

- `debugger`: Drives browser tabs via Chrome DevTools Protocol (clicks, typing, screenshots, DOM snapshots, console logs) for local AI CLIs.
- `tabs`: Lists, opens, selects, navigates, and closes tabs on behalf of connected local agents.
- `tabGroups`: Organizes each connected agent's tabs into its own color-coded, named tab group.
- `storage`: Saves the user's Pause setting locally and preserves session state across service worker restarts.
- `alarms`: Periodically keeps the local WebSocket hub connection alive and cleans up idle visual indicators.

## 6. Contact

If you have questions about this Privacy Policy or Codedy Browser, please open an issue at:
https://github.com/yandyrohman/codedy-chrome/issues
