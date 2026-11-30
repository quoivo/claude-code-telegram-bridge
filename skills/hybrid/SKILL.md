---
name: hybrid
description: Telegram bridge: bật chế độ hybrid (terminal dùng bình thường, reply Telegram để đánh thức phiên)
disable-model-invocation: true
allowed-tools: Bash(node *)
---

!`node "${CLAUDE_PLUGIN_ROOT}/mode.mjs" hybrid`

Nhắc lại đúng dòng trạng thái ở trên cho người dùng trong một câu. Không làm gì khác.
