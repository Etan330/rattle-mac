#!/usr/bin/env bash
set -euo pipefail

# Remote Linux idle auto-shutdown watchdog (default: 15 minutes idle).
# Refuses to power off while SSH users or bazel/antt/rattle processes are active.

IDLE_LIMIT="${IDLE_MINUTES:-15}"
STATE_FILE="${RATTLEMAC_WATCHDOG_STATE:-/var/run/rattlemac-last-active}"

if ! [[ "$IDLE_LIMIT" =~ ^[0-9]+$ ]] || [[ "$IDLE_LIMIT" -eq 0 ]]; then
  exit 0
fi

NOW="$(date +%s)"

if pgrep -x bazel >/dev/null 2>&1 \
  || pgrep -x antt >/dev/null 2>&1 \
  || pgrep -x rattle >/dev/null 2>&1 \
  || who | grep -q .; then
  echo "$NOW" > "$STATE_FILE"
  exit 0
fi

LAST="$(cat "$STATE_FILE" 2>/dev/null || echo "$NOW")"
ELAPSED="$((NOW - LAST))"
LIMIT_SEC="$((IDLE_LIMIT * 60))"

if [[ "$ELAPSED" -ge "$LIMIT_SEC" ]]; then
  logger -t rattlemac-watchdog "Idle for ${ELAPSED}s (>= ${LIMIT_SEC}s); powering off to prevent idle billing." || true
  /sbin/poweroff
fi
