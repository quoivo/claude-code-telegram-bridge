#!/usr/bin/env bash
# Removes the launchd agent installed by install-macos.sh. Keeps config.env and runtime data.
set -euo pipefail
LABEL="com.quoioln.claude-telegram-bridge"
DATA_DIR="${TG_BRIDGE_HOME:-$HOME/.claude/tg-bridge}"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist" "$DATA_DIR/run-bridge.sh"
echo "✓ Bridge service removed. Config and data kept in $DATA_DIR (delete it to remove everything)."
