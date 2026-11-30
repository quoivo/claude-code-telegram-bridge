---
name: away
description: Telegram bridge: bật chế độ away (trả lời mọi thứ trên Telegram, terminal chờ)
disable-model-invocation: true
allowed-tools: Bash(node *)
---

!`node "${CLAUDE_PLUGIN_ROOT}/mode.mjs" away`

Nhắc lại đúng dòng trạng thái ở trên cho người dùng trong một câu. Không làm gì khác.
