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

## 2. Credentials

Never ask the user to paste the bot token into the chat. Tell them to do this themselves:

1. Create a bot with @BotFather (`/newbot`). Press **Start** in the new bot.
2. Get their numeric user id from @userinfobot. It is the chat id.
3. Create the config file in their own terminal:

   ```sh
   mkdir -p ~/.claude/tg-bridge && umask 077 && cat > ~/.claude/tg-bridge/config.env <<'EOF'
   TG_BOT_TOKEN=<token from BotFather>
   TG_CHAT_ID=<numeric id>
   EOF
   ```

   On Windows they can instead use `setx TG_BOT_TOKEN ...` and `setx TG_CHAT_ID ...`.

Optional keys in the same file: `TG_BRIDGE_ROOT` (base folder for headless runs, default home) and
`TG_BRIDGE_MODE` (headless permission mode, default `default`).

## 3. Run the bridge in the background

- **macOS**: `bash "${CLAUDE_PLUGIN_ROOT}/scripts/install-macos.sh"`. It installs a launchd agent that starts at
  login, restarts if it crashes, and always runs the newest installed plugin version. Logs are in
  `~/.claude/tg-bridge/bridge.log`. Uninstall with `bash "${CLAUDE_PLUGIN_ROOT}/scripts/uninstall-macos.sh"`.
- **Linux**: run `node "${CLAUDE_PLUGIN_ROOT}/bridge.mjs"` under systemd `--user`, tmux or similar.
- **Windows**: run `"${CLAUDE_PLUGIN_ROOT}/start-bridge.cmd"`, for example from Task Scheduler at logon.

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
