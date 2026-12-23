#!/usr/bin/env bash
# Starts a packaged org server, and checks that it serves the dashboard and can start its
# Discord bot. Used by the workflows, so a broken build isn't published.
#
# Usage: bash smoke-test.sh <path to the executable>
set -euo pipefail

exe="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
work="$(mktemp -d)"
log="$work/log"
url=http://127.0.0.1:3199

cd "$work"
DATA_DIR=data SERVER_PORT=3199 ADMIN_TOKEN=smoke-test "$exe" >"$log" 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null || true' EXIT

fail() {
  echo "FAILED: $1"
  cat "$log"
  exit 1
}

# wait_for <what> <command...>
wait_for() {
  local what="$1"
  shift
  for _ in $(seq 60); do
    if "$@"; then echo "OK: $what"; return; fi
    sleep 1
  done
  fail "$what"
}

serves_dashboard() { curl -sf "$url/api/health" >/dev/null && curl -sf "$url/" | grep 'id="dashboard"' >/dev/null; }
wait_for "serves the dashboard" serves_dashboard

# The server makes its own certificate, so curl can't check who signed it (-k).
curl -skf "${url/http:/https:}/api/health" >/dev/null || fail "serves HTTPS on the same port"
echo "OK: serves HTTPS on the same port"

# A made-up token: getting as far as Discord, or failing to reach it, shows that the bot itself runs.
curl -sf -X PATCH "$url/api/discord/bot" -H "Authorization: Bearer smoke-test" -H "Content-Type: application/json" \
  -d '{"token":"made.up.token","enabled":true}' >/dev/null || fail "accepts the bot settings"
bot_ran() { grep -qE '\[bot\] (Discord rejected the bot token|Could not connect to Discord)' "$log"; }
wait_for "starts the Discord bot" bot_ran
wait_for "keeps serving after the bot stopped" serves_dashboard
