#!/usr/bin/env sh
# Starts the Telegram bridge (macOS / Linux / WSL).
exec node "$(dirname "$0")/bridge.mjs"
