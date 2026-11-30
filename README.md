# claude-code-telegram-bridge

Drive your local [Claude Code](https://code.claude.com) sessions from Telegram while you are away from the keyboard.
It uses only Claude Code [hooks](https://code.claude.com/docs/en/hooks), a Telegram bot and Node.js. It has no dependencies,
needs no Bun and no cloud service.

- **Notifications**: when Claude waits for you, you get the session name, your last prompt and Claude's last reply.
- **Reply into the live session**: reply to a message and the text goes into the *same* terminal session, and
  Claude continues working there.
- **Two modes**:
  - `/away`: everything is answered from Telegram, and the terminal waits.
  - `/hybrid`: the terminal stays fully usable, and a Telegram reply wakes the session.
- **Buttons for dialogs**:
  - `AskUserQuestion`: single choice, multi-select, or free-text "Other".
  - Plan approval (`ExitPlanMode`): approve, or reply with feedback.
  - Tool permission prompts: allow or deny with a reason.
  - MCP elicitation forms.
- **Headless mode**: when no session is waiting, a message runs `claude -p` in a folder you choose.

> Not affiliated with Anthropic. If your organization manages Claude Code (Remote Control, Channels and so on), check
> your policy before using this.

## How it works

```
 Claude Code session (terminal)              bridge.mjs (single Telegram poller)
 ├─ Notification hook ─ notify.mjs ──send──▶ Telegram ◀──getUpdates── replies / button taps
 └─ Stop / PermissionRequest / Elicitation                                │
        hook ─ tg-hook.mjs ──send question──▶ Telegram                    │
                  ▲  waits for  pending/<msg>.json                        ▼
                  └──────────── inbox/<msg>.json ◀── bridge writes the answer
```

- `tg-hook.mjs` does nothing unless a mode is on. Otherwise it exits immediately and the terminal works as usual.
- **Hybrid mode** (`/hybrid`):
  - A second `Stop` hook runs with `asyncRewake`. It sends Claude's reply and waits in the background, so you can
    keep typing in the terminal.
  - When a Telegram reply arrives, the hook exits with code 2 and Claude Code wakes the session with your text.
  - Typing a prompt in the terminal (seen by the `UserPromptSubmit` hook), or a newer turn of the same session,
    cancels the wait.
  - Permission prompts and questions stay in the terminal. Telegram only notifies you, because a hook cannot answer
    a dialog without holding it.
- **Away mode** (`/away`) works as follows.
- On `Stop` it sends Claude's reply and waits for your answer. When the answer arrives, the hook returns
  `{"decision":"block","reason":"<your text>"}` and Claude keeps going in the same session.
- On `PermissionRequest` and `Elicitation` it answers the dialog for you.
- If nothing arrives before the timeout, or you send `/back`, the hook returns nothing and the normal terminal
  dialog takes over.
- `bridge.mjs` is the only process that polls the bot. It routes each reply or button tap to the waiting hook
  through small files in the data folder.

## Requirements

- Node.js 18 or later
- Claude Code with hooks support (tested on 2.1.x)
- A Telegram bot: create one with [@BotFather](https://t.me/BotFather)

## Install as a Claude Code plugin (recommended)

### 1. Create the bot

Message [@BotFather](https://t.me/BotFather), send `/newbot`, and keep the token. You enter it in step 3, so there is
no need to edit any file.

### 2. Install the plugin (this registers all hooks)

In Claude Code:

```text
/plugin marketplace add quoioln/claude-code-telegram-bridge
/plugin install telegram-bridge@quoioln-telegram-bridge
```

Start a new session, or run `/reload-plugins`. To be guided through the remaining steps, run
`/telegram-bridge:setup`.

### 3. Run the bridge in the background

- **macOS**: run this in Terminal.
  ```sh
  bash "$(ls -td ~/.claude/plugins/cache/*/telegram-bridge/*/ | head -1)scripts/install-macos.sh"
  ```
  The installer does the following:
  - Asks for the **bot token**. The input is hidden.
  - Asks for your **chat id**. Leave it empty and send `/start` to your bot, and the installer reads the id for you.
  - Checks both with Telegram, sends a test message, and saves them to `~/.claude/tg-bridge/config.env` (mode 600).
  - Installs a launchd agent. It starts at login, restarts on crash, and always runs the newest plugin version, so
    plugin updates need no reinstall.

  When the script runs without a terminal (for example when Claude runs it for you), macOS shows input dialogs
  instead, with the token field hidden. The token never passes through the chat.

  Options:
  - Add `--reconfigure` to enter a new token or chat id.
  - The log is at `~/.claude/tg-bridge/bridge.log`.
  - To uninstall, run `scripts/uninstall-macos.sh` the same way.
- **Linux**:
  1. Run `bash <plugin dir>/scripts/configure.sh`. It uses the same prompts.
  2. Run `node <plugin dir>/bridge.mjs` under `systemd --user`, tmux, or similar.
- **Windows**:
  1. Run `setx TG_BOT_TOKEN ...` and `setx TG_CHAT_ID ...` (get the id from [@userinfobot](https://t.me/userinfobot)).
  2. Run `<plugin dir>\start-bridge.cmd`, for example from Task Scheduler at logon.

The bot greets you with 🟢. Send `/help`.

### 4. Recommended setting

Add `"CLAUDE_CODE_STOP_HOOK_BLOCK_CAP": "200"` to the `env` block of `~/.claude/settings.json`. This keeps long
Telegram conversations from being cut off after 8 automatic continuations. Plugins cannot set it for you.

## Manual install (without the plugin system)

1. Clone the repo: `git clone https://github.com/quoioln/claude-code-telegram-bridge.git`
2. Copy the hooks from [`examples/settings.hooks.json`](examples/settings.hooks.json) into `~/.claude/settings.json`.
   Replace `<BRIDGE_DIR>` with the clone path, using forward slashes on Windows, and merge with your existing hooks.
3. Run `scripts/install-macos.sh` (macOS), or `scripts/configure.sh` followed by `./start-bridge.sh` (Linux), or
   `setx` followed by `start-bridge.cmd` (Windows).

Use either the plugin or the manual hooks, not both, or every event fires twice.

## Usage (in Telegram)

| Command / action | Effect |
|---|---|
| `/away` | Away mode. Sessions send their replies and dialogs to Telegram, and the terminal waits for you. |
| `/hybrid` | Hybrid mode. The terminal stays usable, replies are sent to Telegram, and a Telegram reply wakes the session. Dialogs are only notified. |
| `/back` | Both modes off. Waiting sessions return to the terminal immediately. |
| Reply to a session message | Text goes into that session, and Claude continues. |
| Plain message, while a session waits | Goes to the most recent waiting session. |
| Tap a button | Answers the question, plan approval, permission or form field. |
| Reply with text to a question | Free-text answer ("Other"). On a plan or permission prompt, it denies with your text as feedback. |
| Plain message, nothing waiting | Runs headless `claude -p` (see below). |
| `/status` | Away mode, waiting sessions, headless state. |
| `/cd <dir>` `/new` `/resume <id>` `/mode <mode>` `/stop` | Headless controls: folder (relative to `TG_BRIDGE_ROOT`), new session, resume, permission mode, kill. |

### From the terminal

The modes can also be switched inside Claude Code: `/telegram-bridge:hybrid`, `/telegram-bridge:away`,
`/telegram-bridge:back` and `/telegram-bridge:status`. Without the plugin, use `node mode.mjs hybrid|away|off|status`.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `TG_BOT_TOKEN`, `TG_CHAT_ID` | (required) | Bot token and the only chat allowed to control it. Each setting is read from the environment, then `~/.claude/tg-bridge/config.env`, then (Windows) user-level values set with `setx`. |
| `TG_BRIDGE_HOME` | `~/.claude/tg-bridge` | Runtime data: `state.json`, `pending/`, `inbox/`, `away.flag`. |
| `TG_BRIDGE_ROOT` | home folder | Base folder for headless runs and `/cd`. |
| `TG_BRIDGE_MODE` | `default` | Initial permission mode for headless runs (`default`, `acceptEdits`, `plan`, `auto`, `dontAsk`). |
| `CLAUDE_BIN` | auto-detected | Path to the Claude Code executable. |
| `TG_STOP_WAIT_MIN` | `30` | Minutes a finished turn waits for your reply in away mode. |
| `TG_HYBRID_WAIT_MIN` | `120` | Minutes a hybrid-mode message stays answerable. |
| `TG_PERM_WAIT_MIN` | `10` | Minutes a question, plan or permission waits before falling back to the terminal. |
| `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP` | `8` (Claude Code) | Raise it (the example sets 200) so long back-and-forth conversations from Telegram are not cut off. |
| `TG_NOTIFY_DEBUG` | unset | Print errors from the hooks to stderr. |

## Security notes

- Only messages and button taps from `TG_CHAT_ID` in a private chat are accepted. Everything else is ignored.
- Telegram messages pass through Telegram's servers. **Do not send passwords, tokens or production data** through
  the bot. If an MCP form asks for a secret, decline it from Telegram and fill it in at the terminal.
- Notifications include parts of your conversation. Turn them off (remove the `Notification` hook) for sessions
  that handle sensitive data.
- Headless runs use the permission mode you choose. Prefer `default` or `plan` unless you trust the scope.
- If your bot token leaks, revoke it in @BotFather (`/revoke`) and update `TG_BOT_TOKEN`.

## Limitations

- In away mode a finished turn keeps the terminal busy until you reply, the timeout passes, or you send `/back`.
  Pressing Esc in the terminal also works.
- Run only one bridge per bot token, because Telegram allows a single `getUpdates` consumer. The official Claude Code
  Telegram channel plugin polls the same way, so do not run both on one bot.
- URL-mode MCP elicitations (browser sign-in) are only announced. They must be completed on the machine.
- Do not `/resume` a session from headless mode while it is open in a terminal. The two processes would fork the
  history.

## License

[MIT](LICENSE)
