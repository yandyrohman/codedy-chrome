#!/usr/bin/env bash
# Installs Codedy Browser: the host command, the MCP server entry of every Codedy CLI
# (all accounts) and the codedy-browser skill. The Chrome extension is loaded by hand
# (chrome://extensions → Load unpacked → the extension/ folder).
#
#   ./install.sh               as the desktop user (uses sudo)
#   ./install.sh --uninstall   remove everything again
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
if [ "$(id -u)" -ne 0 ]; then
    exec sudo TARGET_USER="$(id -un)" "$0" "$@"
fi
TARGET_USER="${TARGET_USER:-${SUDO_USER:-yandi}}"
BIN=/usr/local/bin/codedy-browser
NAME=codedy-browser
export HOME=/root PATH="/root/.local/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

CLAUDE=/root/.local/bin/claude
AGY=/root/.local/bin/agy
CODEX="$(command -v codex || true)"
OPENCODE="$(command -v opencode || true)"
SKILL_DIRS=(/root/.claude/skills /root/.codex/skills /root/.gemini/config/skills /root/.config/opencode/skills)

say() { printf '\033[1m%s\033[0m\n' "$*"; }
quiet() { "$@" </dev/null >/dev/null 2>&1; }

claude_homes() {
    echo default
    for d in /root/.codedy/accounts/claude/*/; do [ -d "$d" ] && echo "${d%/}"; done
}

claude_mcp() {   # claude_mcp add|remove
    [ -x "$CLAUDE" ] || return 0
    while read -r home; do
        local env=()
        [ "$home" = default ] || env=(CLAUDE_CONFIG_DIR="$home")
        quiet env "${env[@]}" "$CLAUDE" mcp remove -s user "$NAME" || true
        if [ "$1" = add ]; then
            env "${env[@]}" "$CLAUDE" mcp add -s user "$NAME" -- "$BIN" mcp </dev/null >/dev/null \
                && echo "  Claude Code ($( [ "$home" = default ] && echo default || basename "$home"))"
        fi
    done < <(claude_homes)
}

if [ "${1:-}" = --uninstall ]; then
    say "Removing Codedy Browser"
    claude_mcp remove
    [ -n "$CODEX" ] && quiet "$CODEX" mcp remove "$NAME" || true
    [ -x "$AGY" ] && quiet "$AGY" mcp remove "$NAME" || true
    [ -n "$OPENCODE" ] && echo "OpenCode has no 'mcp remove': delete \"$NAME\" from \"mcp\" in /root/.config/opencode/opencode.jsonc."
    for d in "${SKILL_DIRS[@]}"; do rm -rf "$d/$NAME"; done
    pkill -f "$BIN hub" || true
    rm -rf "$BIN" /run/codedy-browser
    say "Done. Remove the extension in chrome://extensions yourself."
    exit 0
fi

python3 -c 'import websockets.asyncio.server' 2>/dev/null || {
    say "Installing python3-websockets"
    apt-get install -y python3-websockets
}

say "Host command → $BIN"
install -m 755 "$HERE/host/codedy-browser" "$BIN"
pkill -f "$BIN hub" 2>/dev/null || true      # the next agent starts the new version

say "MCP server for every CLI"
claude_mcp add
if [ -n "$CODEX" ]; then
    quiet "$CODEX" mcp remove "$NAME" || true
    "$CODEX" mcp add "$NAME" -- "$BIN" mcp </dev/null >/dev/null && echo "  Codex (all accounts share config.toml)"
fi
if [ -x "$AGY" ]; then
    mcp_json=/root/.gemini/config/mcp_config.json
    [ -s "$mcp_json" ] || echo '{"mcpServers": {}}' > "$mcp_json"   # agy chokes on an empty file
    "$AGY" mcp add "$NAME" "$BIN" mcp </dev/null >/dev/null && echo "  Antigravity (all accounts share ~/.gemini/config)"
fi
if [ -n "$OPENCODE" ]; then
    if grep -q "\"$NAME\"" /root/.config/opencode/opencode.jsonc 2>/dev/null; then
        echo "  OpenCode (already there)"
    elif timeout 60 "$OPENCODE" mcp add --global "$NAME" -- "$BIN" mcp </dev/null >/dev/null 2>&1; then
        echo "  OpenCode"
    else
        echo "  OpenCode: could not add it, add to /root/.config/opencode/opencode.jsonc:"
        echo "    \"mcp\": { \"$NAME\": { \"type\": \"local\", \"command\": [\"$BIN\", \"mcp\"] } }"
    fi
fi

say "Skill codedy-browser"
for d in "${SKILL_DIRS[@]}"; do
    mkdir -p "$d"
    rm -rf "${d:?}/$NAME"
    cp -r "$HERE/skill/$NAME" "$d/$NAME"
    echo "  $d/$NAME"
done

chown -R "$TARGET_USER:" "$HERE/extension" 2>/dev/null || true

say "Chrome extension"
cat <<EOF
  1. Open chrome://extensions and switch on Developer mode (top right).
  2. Load unpacked → $HERE/extension
  3. Pin "Codedy Browser" to the toolbar. Its number shows how many agents are connected.
  Agents that are already running need a restart (or /mcp) to load the new tools.
EOF
