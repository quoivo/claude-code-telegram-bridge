#!/usr/bin/env bash
# Asks for the bot token and chat id, checks them against Telegram and saves them to config.env (mode 600).
# Input: the terminal if there is one (token typed hidden); otherwise, on macOS, a dialog box (osascript).
# Chat id can be left empty: the script then waits for you to message the bot and reads the id itself.
# Non-interactive use: TG_SETUP_TOKEN / TG_SETUP_CHAT_ID env vars. Flag --reconfigure ignores the saved values.
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${TG_BRIDGE_HOME:-$HOME/.claude/tg-bridge}"
CONFIG="$DATA_DIR/config.env"
HELPER="$SRC_DIR/scripts/tg-setup.mjs"
NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
RECONFIGURE=0; [ "${1:-}" = "--reconfigure" ] && RECONFIGURE=1

die() { echo "✗ $*" >&2; exit 1; }
[ -n "$NODE_BIN" ] || die "node not found in PATH (Node.js 18+ required)."
mkdir -p "$DATA_DIR"

cfg_get() { grep -E "^(export[[:space:]]+)?$1=" "$CONFIG" 2>/dev/null | tail -1 | cut -d= -f2- | sed -e "s/^[\"']//" -e "s/[\"']$//" || true; }
helper() { TG_SETUP_TOKEN="$TOKEN" "$NODE_BIN" "$HELPER" "$@"; }

HAS_TTY=0; if (exec </dev/tty) 2>/dev/null; then HAS_TTY=1; fi
HAS_DIALOG=0; if [ "$(uname -s)" = "Darwin" ] && command -v osascript >/dev/null; then HAS_DIALOG=1; fi

# ask "<prompt>" <hidden 0|1> -> prints the answer. Exit 1 if the user cancels or no input method exists.
ask() {
  local prompt="$1" hidden="$2" ans=""
  if [ "$HAS_TTY" = 1 ]; then
    printf '%s ' "$prompt" > /dev/tty
    if [ "$hidden" = 1 ]; then IFS= read -rs ans < /dev/tty; printf '\n' > /dev/tty; else IFS= read -r ans < /dev/tty; fi
  elif [ "$HAS_DIALOG" = 1 ]; then
    local hide=""; [ "$hidden" = 1 ] && hide=" with hidden answer"
    ans="$(osascript -e 'on run argv' \
      -e "set r to display dialog (item 1 of argv) default answer \"\" with title \"Claude Code Telegram bridge\" buttons {\"Huỷ\", \"OK\"} default button \"OK\" cancel button \"Huỷ\"$hide" \
      -e 'return text returned of r' -e 'end run' "$prompt" 2>/dev/null)" || return 1
  else
    return 1
  fi
  printf '%s' "$ans" | tr -d '[:space:]'
}

say() { # message to the user: terminal, or a macOS notification dialog when there is no terminal
  echo "$1"
  if [ "$HAS_TTY" = 0 ] && [ "$HAS_DIALOG" = 1 ] && [ "${2:-}" = "dialog" ]; then
    osascript -e 'on run argv' -e 'display dialog (item 1 of argv) with title "Claude Code Telegram bridge" buttons {"OK"} default button "OK" giving up after 120' -e 'end run' "$1" >/dev/null 2>&1 || true
  fi
}

TOKEN="${TG_SETUP_TOKEN:-}"; CHAT="${TG_SETUP_CHAT_ID:-}"
if [ "$RECONFIGURE" = 0 ]; then
  [ -n "$TOKEN" ] || TOKEN="$(cfg_get TG_BOT_TOKEN)"
  [ -n "$CHAT" ] || CHAT="$(cfg_get TG_CHAT_ID)"
fi

# 1. Token
BOT=""
for attempt in 1 2 3; do
  if [ -n "$TOKEN" ] && BOT="$(helper getme 2>/tmp/tg-setup.err)"; then break; fi
  [ -n "$TOKEN" ] && echo "✗ Token không dùng được: $(cat /tmp/tg-setup.err 2>/dev/null)" >&2
  [ "$attempt" = 3 ] && die "Không có token hợp lệ."
  TOKEN="$(ask "Bot token (lấy từ @BotFather, ô nhập sẽ ẩn ký tự):" 1)" || die "Đã huỷ, hoặc không có terminal/hộp thoại để nhập. Chạy lại trong Terminal."
  BOT=""
done
rm -f /tmp/tg-setup.err
echo "✓ Token hợp lệ, bot: @$BOT"

# 2. Chat id (empty = detect from the next message sent to the bot)
for attempt in 1 2 3; do
  if [ -z "$CHAT" ]; then
    CHAT="$(ask "Chat id của bạn (để trống rồi bấm OK/Enter: mình sẽ tự lấy khi bạn nhắn /start cho @$BOT):" 0)" || die "Đã huỷ."
  fi
  if [ -z "$CHAT" ]; then
    say "→ Mở Telegram, nhắn /start (hoặc bất kỳ) cho @$BOT trong 2 phút tới. Link: https://t.me/$BOT" dialog
    DETECTED="$(helper detect-chat 120)" || die "Chưa nhận được tin nào gửi cho bot."
    CHAT="${DETECTED%%$'\t'*}"
    echo "✓ Nhận tin từ: ${DETECTED#*$'\t'} (chat id $CHAT)"
  fi
  [[ "$CHAT" =~ ^-?[0-9]+$ ]] || { echo "✗ Chat id phải là số." >&2; CHAT=""; continue; }
  if helper test "$CHAT" 2>/tmp/tg-setup.err; then break; fi
  echo "✗ Không gửi được tin cho chat $CHAT: $(cat /tmp/tg-setup.err). Bạn đã bấm Start trong @$BOT chưa?" >&2
  CHAT=""
  [ "$attempt" = 3 ] && die "Không có chat id dùng được."
done
rm -f /tmp/tg-setup.err
echo "✓ Đã gửi tin thử tới Telegram."

# 3. Save (keep other keys), mode 600
umask 077
TMP="$(mktemp "$DATA_DIR/.config.XXXXXX")"
{ grep -vE '^(export[[:space:]]+)?(TG_BOT_TOKEN|TG_CHAT_ID)=' "$CONFIG" 2>/dev/null || true
  printf 'TG_BOT_TOKEN=%s\nTG_CHAT_ID=%s\n' "$TOKEN" "$CHAT"; } > "$TMP"
mv "$TMP" "$CONFIG"
chmod 600 "$CONFIG"
echo "✓ Đã lưu vào $CONFIG"
