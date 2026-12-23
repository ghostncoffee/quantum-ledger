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

# Apps find out the server's version this way. It is read from a file that has to be in the executable.
curl -sf -D - -o /dev/null "$url/api/session" -H "Authorization: Bearer smoke-test" | grep -qi '^x-quantum-version: [0-9]' || fail "says its version"
echo "OK: says its version"

# A made-up token: getting as far as Discord, or failing to reach it, shows that the bot itself runs.
curl -sf -X PATCH "$url/api/discord/bot" -H "Authorization: Bearer smoke-test" -H "Content-Type: application/json" \
  -d '{"token":"made.up.token","enabled":true}' >/dev/null || fail "accepts the bot settings"
bot_ran() { grep -qE '\[bot\] (Discord rejected the bot token|Could not connect to Discord)' "$log"; }
wait_for "starts the Discord bot" bot_ran
wait_for "keeps serving after the bot stopped" serves_dashboard

# Windows only: turn on starting with Windows, stop the server, and run what Windows would run at sign-in.
if [ "${OS:-}" = Windows_NT ]; then
  export MSYS_NO_PATHCONV=1
  run_key='HKCU\Software\Microsoft\Windows\CurrentVersion\Run'
  start_with_windows() {
    curl -sf -X PATCH "$url/api/start-with-windows" -H "Authorization: Bearer smoke-test" \
      -H "Content-Type: application/json" -d "{\"enabled\":$1}" >/dev/null
  }
  server_id() { curl -sf "$url/api/health" | grep -o '"serverId":"[^"]*"'; }
  id_before="$(server_id)"
  start_with_windows true || fail "turns on starting with Windows"
  kill $pid
  stopped() { ! curl -s "$url/api/health" >/dev/null; }
  wait_for "stops" stopped

  trap 'taskkill /f /im "$(basename "$exe")" >/dev/null 2>&1 || true' EXIT
  export DATA_DIR=data SERVER_PORT=3199 ADMIN_TOKEN=smoke-test
  powershell -NoProfile -Command '
    $run = (Get-Item "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run")
    $name = $run.GetValueNames() | Where-Object { $_ -like "Quantum Org Server (*" }
    Write-Host $run.GetValue($name)
    Set-Location C:\
    (New-Object -ComObject WScript.Shell).Run($run.GetValue($name), 0) | Out-Null' || fail "registers with Windows"
  wait_for "starts the way Windows starts it" serves_dashboard
  [ "$(server_id)" = "$id_before" ] || fail "uses the same data folder"

  start_with_windows false || fail "turns off starting with Windows"
  ! reg query "$run_key" | grep -q 'Quantum Org Server' || fail "removes itself from Windows"
  echo "OK: turns off starting with Windows"
fi
