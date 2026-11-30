---
name: setup
description: Set up or check the Telegram bridge for Claude Code (bot token, chat id, background service on macOS, Linux or Windows). Use when the user asks to install, configure, start, stop or troubleshoot the Telegram bridge.
---

# Telegram bridge setup

The plugin's hooks are already active once the plugin is installed. What remains is the bot credentials and a
running bridge process (the single Telegram poller).

- Plugin root (code): `${CLAUDE_PLUGIN_ROOT}`
- Data and config folder: `~/.claude/tg-bridge` (or `$TG_BRIDGE_HOME`)

## 1. Check the current state

Run these, and never print the token value:

```sh
ls -la ~/.claude/tg-bridge/config.env 2>/dev/null && grep -c '^TG_BOT_TOKEN=' ~/.claude/tg-bridge/config.env
grep '^TG_CHAT_ID=' ~/.claude/tg-bridge/config.env 2>/dev/null | sed 's/=.*/=<set>/'
```

On macOS, check the service with `launchctl list | grep claude-telegram-bridge`. On Windows, check for a running
`node ... bridge.mjs` process.

## 2. Credentials and background service

Never ask the user to paste the bot token into the chat, and never pass it on a command line you run. The scripts
below collect it themselves.

The user needs a bot from @BotFather (`/newbot`). That is all. The chat id can be detected automatically.

- **macOS**: run `bash "${CLAUDE_PLUGIN_ROOT}/scripts/install-macos.sh"` with the Bash tool. With no terminal
  attached, the script shows macOS dialog boxes:
  1. A dialog for the bot token (hidden input).
  2. A dialog for the chat id. Tell the user to leave it empty and send `/start` to the bot, and the id is detected.

  It checks both with Telegram, sends a test message, and saves them to `~/.claude/tg-bridge/config.env` (mode 600).
  Then it installs a launchd agent that starts at login, restarts if it crashes, and always runs the newest installed
  plugin version.

  Tell the user to watch for the dialogs before you run it. Add `--reconfigure` to replace saved credentials. Logs are
  in `~/.claude/tg-bridge/bridge.log`. Uninstall with `bash "${CLAUDE_PLUGIN_ROOT}/scripts/uninstall-macos.sh"`.
- **Linux**: Linux has no dialog, so the user runs `bash "${CLAUDE_PLUGIN_ROOT}/scripts/configure.sh"` in their own
  terminal (they can type `! bash ...` here only if it is interactive; otherwise a separate terminal). Then run
  `node "${CLAUDE_PLUGIN_ROOT}/bridge.mjs"` under systemd `--user`, tmux or similar.
- **Windows**: the user runs `setx TG_BOT_TOKEN ...` and `setx TG_CHAT_ID ...` themselves (the id comes from
  @userinfobot). Then run `"${CLAUDE_PLUGIN_ROOT}/start-bridge.cmd"`, for example from Task Scheduler at logon.

Optional keys in `config.env`: `TG_BRIDGE_ROOT` (base folder for headless runs, default home) and `TG_BRIDGE_MODE`
(headless permission mode, default `default`).

When the bridge starts, the bot sends "🟢 Bridge đã chạy".

## 4. Recommended setting

So that long back-and-forth conversations from Telegram are not cut off after 8 automatic continuations, add this
to `~/.claude/settings.json`, merging with the existing `env`:

```json
{ "env": { "CLAUDE_CODE_STOP_HOOK_BLOCK_CAP": "200" } }
```

## 5. Use

In Telegram, send `/help`. Use `/hybrid` while at the computer (the terminal stays usable), `/away` when away (answer
everything from Telegram), and `/back` to turn both off.

## Rules

- Only one bridge may run per bot token. Do not also enable the official `telegram@claude-plugins-official` plugin on
  the same bot.
- If the user configured these hooks manually in settings.json earlier, remove those entries, or each event fires
  twice.
