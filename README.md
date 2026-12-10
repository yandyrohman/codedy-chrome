# Codedy Browser

A Chrome extension plus a small host command that let the AI CLIs you run in
[Codedy](../codedy) use your real Chrome: Claude Code, Codex, Antigravity (`agy`) and
OpenCode, with every Codedy account. The extension shows which CLI and which account is using
the browser right now.

## What you see

- **Toolbar button**: the number of connected agents. While one works, the badge takes the
  CLI's colour.
- **Popup**: every connected agent with its CLI, account (the Codedy label, else the email),
  folder and what it is doing now. Per agent: **Show tab**, **Block** (its calls are refused),
  **Disconnect**. **Pause** refuses every call. Below that, a log of every call: what, who, how long, and errors.
- **Tab groups**: each agent's tabs are in a group named `Claude · you@example.com`
  (orange Claude, blue Codex, purple Antigravity, green OpenCode). When the agent quits, the
  group gets "(done)" and the tabs stay open.
- **Frame and pointer**: while an agent acts in a tab, the tab gets a glowing frame in the
  CLI's gradient (Claude coral, Codex blue, Antigravity Gemini blue-violet-rose, OpenCode green)
  that drifts slowly around the edge while its glow breathes. A pointer with a solid label "Codedy Claude"
  (or Codex, Antigravity, OpenCode) glides to each element before it is clicked, hovered or
  typed into, with a ripple on click. Both stay on, also across page loads, until the
  agent's prompt is done: install.sh adds a Claude Code Stop hook and a Codex `notify` that
  run `codedy-browser done`. Other CLIs, or a prompt you interrupt, lose them after 5 quiet
  minutes. Both are left out of screenshots.

## How it works

```
 Claude Code ─┐  (MCP over stdio,                           ┌──────────────┐
 Codex ───────┤   or `codedy-browser call` from a skill)    │  Chrome      │
 Antigravity ─┼──► codedy-browser mcp ──► hub ◄── ws://127.0.0.1:47321 ── extension │
 OpenCode ────┘        (one per CLI)    /run/codedy-browser/hub.sock (root only)    └──────────────┘
```

- `codedy-browser mcp` is the MCP server each CLI starts. It works out who started it: the CLI
  from the process tree, the account from `CODEDY_CLI`/`CODEDY_ACCOUNT` (set by
  `codedy-account exec`) or from the account folder in the CLI's environment
  (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `HOME`, `XDG_DATA_HOME` under `/root/.codedy/accounts`).
  The name shown is the Codedy label from `~/.config/codedy/accounts.json`, else the email from
  `/run/codedy/status.json`.
- The first agent starts the hub (`codedy-browser hub`, detached). Agents reach it through a
  Unix socket only root can open; the extension reaches it through a WebSocket on 127.0.0.1
  that accepts only the extension's own origin (`chrome-extension://gnaommgfnlpogbjojpdmbfcmaegjdimo`,
  fixed by the `key` in `manifest.json`).
- The extension drives tabs through `chrome.debugger` (Chrome DevTools Protocol): real mouse and
  keyboard events, screenshots, console messages. Chrome shows its "started debugging this
  browser" bar while it does.
- An agent's MCP session and its shell calls (`codedy-browser call`, from the skill) share
  one tab and group: they are keyed by CLI + account + the CLI's process id.
  Each shell call is its own short connection, so the hub keeps a shell-only agent listed
  after the call ends, for as long as that CLI process is alive: its current tab, group and
  `tab_select` carry over to the next call.

## Tools

`tabs`, `tab_open`, `tab_select`, `tab_close`, `navigate`, `back`, `forward`, `reload`,
`snapshot` (page as text with refs like `[ref=e12]`), `click`, `type`, `press`, `hover`,
`select`, `scroll`, `screenshot`, `text`, `evaluate`, `wait`, `console`.
`codedy-browser tools` lists them with their arguments.

## Install

```bash
./install.sh             # as the desktop user (uses sudo); see "Without Codedy" below
```

It installs `/usr/local/bin/codedy-browser`, adds the MCP server `codedy-browser` to:

| CLI | Where | Accounts |
|---|---|---|
| Claude Code | `claude mcp add -s user` | default and every extra account (each has its own `.claude.json`) |
| Codex | `codex mcp add` → `/root/.codex/config.toml` | shared by all accounts |
| Antigravity | `agy mcp add` → `/root/.gemini/config/mcp_config.json` | shared by all accounts |
| OpenCode | `opencode mcp add --global` | one config |

and the skill `codedy-browser` to `/root/.claude/skills`, `/root/.codex/skills`,
`/root/.gemini/config/skills` and `/root/.config/opencode/skills`.

Then load the extension: `chrome://extensions` → Developer mode → **Load unpacked** →
the `extension/` folder. Restart running CLIs so they load the tools.

A Claude account added to Codedy **after** installing gets the MCP server from root's
`.claude.json` when Codedy creates it; otherwise run `./install.sh` again.

```bash
codedy-browser status      # hub, extension, connected agents
codedy-browser whoami      # who an agent would show up as from this shell
./install.sh --uninstall
```

## Without Codedy

The CLIs don't have to come from Codedy. Pick the case that fits:

**No Codedy on this machine.** Set it up for your own user, no root:

```bash
./install.sh --standalone          # same as ./install-user.sh
./install.sh --standalone --uninstall
```

It puts the host in `~/.local/bin/codedy-browser`, adds the MCP server to whichever of
`claude`, `codex`, `agy` and `opencode` are in your `PATH` (your own configs, e.g.
`~/.claude.json`), and copies the skill into their skill folders. The hub runs as you, on a
socket in `/run/user/<uid>/codedy-browser/`. Then load the extension as above. It needs
Python's `websockets` 13 or newer (`sudo apt install python3-websockets` or
`pip install --user websockets`).

**Codedy is installed, and you also run CLIs yourself** (as your user, outside Codedy):

```bash
./install.sh --allow-user "$USER"
```

Codedy's hub then also listens on `/run/codedy-browser-users/<user>.sock`, owned by that user
and readable only by them, and runs as the `codedy-browser-hub` systemd service (your own CLIs
can't start a root process). The MCP server and skill are added to that user's CLIs too.
Note that any program running as that user can then drive your Chrome, as Codedy's CLIs can.
`./install.sh --uninstall` removes all of it.

Don't use `--standalone` on a machine that has Codedy: both hubs want the same port
(`127.0.0.1:47321`), so whichever starts second fails.

An agent outside Codedy shows up with its signed-in email (Claude Code) or else the Unix user
it runs as.

**macOS and Windows** are not supported yet: the host reads `/proc` to tell which CLI called
it, and the installer uses systemd. The extension itself would work in any Chrome.

## Developing

- Reload the extension in `chrome://extensions` after changing it; the hub is replaced by
  `install.sh` (it kills the old one, the next agent starts the new one).
- Test without your own Chrome: run the hub with `CODEDY_BROWSER_SOCK` and
  `CODEDY_BROWSER_PORT` set to test values, change `PORT` in a copy of the extension, and start
  a Chromium that still accepts `--load-extension` (Playwright's) with `--headless=new`.
  Branded Chrome 137+ ignores `--load-extension`.
- The hub log is `/run/codedy-browser/hub.log`.
