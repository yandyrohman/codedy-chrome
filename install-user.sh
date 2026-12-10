#!/usr/bin/env bash
# Sets up Codedy Browser for one user's own CLIs: claude, codex, agy and opencode that you
# start yourself, without Codedy and without root. Run it as that user.
#
#   ./install-user.sh               no Codedy: host in ~/.local/bin, it starts its own hub
#   ./install-user.sh --bin PATH    use an installed host whose hub is Codedy's
#                                   (install.sh --allow-user runs this for you)
#   ./install-user.sh --uninstall   remove it again
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
NAME=codedy-browser
BIN="$HOME/.local/bin/$NAME"
OWN_HUB=1
UNINSTALL=0
while [ $# -gt 0 ]; do
    case "$1" in
        --bin) BIN="$2"; OWN_HUB=0; shift 2 ;;
        --uninstall) UNINSTALL=1; shift ;;
        --standalone) shift ;;
        *) echo "Unknown option: $1" >&2; exit 2 ;;
    esac
done
if [ "$(id -u)" -eq 0 ]; then
    echo "Run this as your own user, not root (Codedy's CLIs use ./install.sh)." >&2
    exit 1
fi
export PATH="$HOME/.local/bin:$PATH"

say() { printf '\033[1m%s\033[0m\n' "$*"; }
quiet() { "$@" </dev/null >/dev/null 2>&1; }

CLAUDE="$(command -v claude || true)"
CODEX="$(command -v codex || true)"
AGY="$(command -v agy || true)"
OPENCODE="$(command -v opencode || true)"
# A CLI's skill folder, if that CLI is set up for this user
skill_dirs() {
    [ -d "$HOME/.claude" ] && echo "$HOME/.claude/skills"
    [ -d "$HOME/.codex" ] && echo "$HOME/.codex/skills"
    [ -d "$HOME/.gemini" ] && echo "$HOME/.gemini/config/skills"
    [ -d "$HOME/.config/opencode" ] && echo "$HOME/.config/opencode/skills"
    return 0
}

if [ "$UNINSTALL" = 1 ]; then
    say "Removing Codedy Browser for $(id -un)"
    [ -n "$CLAUDE" ] && quiet "$CLAUDE" mcp remove -s user "$NAME" || true
    [ -x "$BIN" ] && "$BIN" hooks remove --claude "$HOME/.claude/settings.json" --codex "$HOME/.codex/config.toml" || true
    [ -n "$CODEX" ] && quiet "$CODEX" mcp remove "$NAME" || true
    [ -n "$AGY" ] && quiet "$AGY" mcp remove "$NAME" || true
    [ -n "$OPENCODE" ] && echo "OpenCode has no 'mcp remove': delete \"$NAME\" from \"mcp\" in ~/.config/opencode/opencode.jsonc."
    while read -r d; do rm -rf "${d:?}/$NAME"; done < <(skill_dirs)
    if [ "$OWN_HUB" = 1 ]; then
        pkill -u "$(id -u)" -f "$NAME hub" || true
        rm -f "$BIN"
    fi
    say "Done."
    exit 0
fi

if [ "$OWN_HUB" = 1 ]; then
    python3 -c 'import websockets.asyncio.server' 2>/dev/null || {
        echo "The hub needs Python's websockets (13 or newer). Install it, then run this again:" >&2
        echo "  sudo apt install python3-websockets     # or: pip install --user websockets" >&2
        exit 1
    }
    say "Host command → $BIN"
    mkdir -p "$(dirname "$BIN")"
    install -m 755 "$HERE/host/$NAME" "$BIN"
    pkill -u "$(id -u)" -f "$NAME hub" 2>/dev/null || true   # the next agent starts the new version
fi

say "MCP server"
if [ -n "$CLAUDE" ]; then
    quiet "$CLAUDE" mcp remove -s user "$NAME" || true
    "$CLAUDE" mcp add -s user "$NAME" -- "$BIN" mcp </dev/null >/dev/null && echo "  Claude Code"
fi
if [ -n "$CODEX" ]; then
    quiet "$CODEX" mcp remove "$NAME" || true
    "$CODEX" mcp add "$NAME" -- "$BIN" mcp </dev/null >/dev/null && echo "  Codex"
fi
if [ -n "$AGY" ]; then
    mcp_json="$HOME/.gemini/config/mcp_config.json"
    mkdir -p "$(dirname "$mcp_json")"
    [ -s "$mcp_json" ] || echo '{"mcpServers": {}}' > "$mcp_json"   # agy chokes on an empty file
    "$AGY" mcp add "$NAME" "$BIN" mcp </dev/null >/dev/null && echo "  Antigravity"
fi
if [ -n "$OPENCODE" ]; then
    if grep -q "\"$NAME\"" "$HOME/.config/opencode/opencode.jsonc" 2>/dev/null; then
        echo "  OpenCode (already there)"
    elif timeout 60 "$OPENCODE" mcp add --global "$NAME" -- "$BIN" mcp </dev/null >/dev/null 2>&1; then
        echo "  OpenCode"
    else
        echo "  OpenCode: could not add it, add to ~/.config/opencode/opencode.jsonc:"
        echo "    \"mcp\": { \"$NAME\": { \"type\": \"local\", \"command\": [\"$BIN\", \"mcp\"] } }"
    fi
fi
[ -z "$CLAUDE$CODEX$AGY$OPENCODE" ] && echo "  No claude, codex, agy or opencode found in PATH."

say "End-of-prompt hooks"
hook_args=()
[ -n "$CLAUDE" ] && hook_args+=(--claude "$HOME/.claude/settings.json")
[ -n "$CODEX" ] && hook_args+=(--codex "${CODEX_HOME:-$HOME/.codex}/config.toml")
[ ${#hook_args[@]} -gt 0 ] && "$BIN" hooks add "${hook_args[@]}"

say "Skill $NAME"
while read -r d; do
    mkdir -p "$d"
    rm -rf "${d:?}/$NAME"
    cp -r "$HERE/skill/$NAME" "$d/$NAME"
    echo "  $d/$NAME"
done < <(skill_dirs)

if [ "$OWN_HUB" = 1 ]; then
    say "Chrome extension"
    cat <<EOF
  1. Open chrome://extensions and switch on Developer mode (top right).
  2. Load unpacked → $HERE/extension
  3. Pin "Codedy Browser" to the toolbar.
  Restart running CLIs (or /mcp) to load the tools.
EOF
fi
