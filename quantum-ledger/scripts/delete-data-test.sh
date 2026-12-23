#!/usr/bin/env bash
# Checks "Delete all local data" in the packaged apps in release/: that everything in the
# app's folder goes, and that the app then opens again empty, or closes and leaves nothing.
#
# Usage: bash scripts/delete-data-test.sh   (after building for the current system)
# It deletes the app's real data, so outside CI it only runs where there is none.
set -euo pipefail
cd "$(dirname "$0")/../release"

url=http://127.0.0.1:3001
log="$(mktemp)"
work="$(mktemp -d)"

fail() {
  echo "FAILED: $1"
  cat "$log"
  exit 1
}
api() { curl -sf -m 30 -H 'X-Quantum-Ledger: 1' -H 'Content-Type: application/json' "$url/api/$1" "${@:2}"; }
field() { node -pe "JSON.parse(require('fs').readFileSync(0, 'utf-8')).$1"; }
wait_for() {
  local what="$1" seconds="$2"
  shift 2
  for _ in $(seq "$seconds"); do
    if "$@"; then return 0; fi
    sleep 1
  done
  fail "$what"
}
is_up() { curl -sf "$url/api/health" >/dev/null; }
is_down() { ! curl -s -o /dev/null "$url"; }
is_gone() { [ ! -e "$1" ]; }

# check <name> <command to stop it> <command to start it...>
check() {
  local name="$1" stop="$2"
  shift 2
  is_down || fail "port 3001 is already in use"
  "$@" >"$log" 2>&1 &
  wait_for "$name did not start" 90 is_up

  # What the app and its window make by themselves is there already. These are the rest.
  add_files() {
    mkdir -p "$folder/updates"
    echo x >"$folder/data/backup-before-update-4.db"
    echo x >"$folder/data/backup-before-restore-1.db"
    echo x >"$folder/updates/setup.exe"
    api crew -d "{\"gameId\":1,\"name\":\"Someone\"}" >/dev/null || fail "$name could not save anything"
  }
  add_files
  [ "$(api local-data | field canDelete)" = true ] || fail "$name can't delete its data"
  api local-data/delete -d '{"reopen":true}' >/dev/null || fail "$name refused to delete its data"
  wait_for "$name did not close" 30 is_down
  wait_for "$name did not open again" 180 is_up
  ! api crew | grep -q Someone || fail "$name still has its data"
  for left in data/backup-before-update-4.db data/backup-before-restore-1.db updates/setup.exe delete-all-data; do
    is_gone "$folder/$left" || fail "$name left $left"
  done
  # It must only happen once.
  add_files
  sleep 5
  api crew | grep -q Someone || fail "$name deleted its data again"
  echo "OK: $name deleted its data and opened again"

  api local-data/delete -d '{"reopen":false}' >/dev/null || fail "$name refused to delete its data"
  wait_for "$name did not close" 30 is_down
  if ! (wait_for "" 90 is_gone "$folder") >/dev/null; then
    ls -laR "$folder" | head -50
    fail "$name left its folder"
  fi
  sleep 3
  is_down || fail "$name opened again"
  is_gone "$folder" || fail "$name made its folder again"
  echo "OK: $name deleted its data and closed"
  eval "$stop" >/dev/null 2>&1 || true
}

own_computer_is_safe() {
  [ -n "${CI:-}" ] || is_gone "$folder" || fail "$folder holds real data"
}

case "$(uname -s)" in
  Linux)
    export XDG_CONFIG_HOME="$work/config"
    folder="$XDG_CONFIG_HOME/Quantum Ledger"
    cp ./*.AppImage "$work/My Ledger.AppImage"
    export APPIMAGE_EXTRACT_AND_RUN=1
    Xvfb :98 -screen 0 1280x800x24 >/dev/null 2>&1 &
    trap "kill $!" EXIT
    export DISPLAY=:98
    check AppImage "pkill -x quantum-ledger" "$work/My Ledger.AppImage" --no-sandbox
    ;;
  Darwin)
    folder="$HOME/Library/Application Support/Quantum Ledger"
    own_computer_is_safe
    ditto -xk ./*-x64.zip "$work"
    check "macOS app" "pkill -x 'Quantum Ledger'" "$work/Quantum Ledger.app/Contents/MacOS/Quantum Ledger"
    ;;
  *)
    folder="$(cygpath "$APPDATA")/Quantum Ledger"
    own_computer_is_safe
    stop="taskkill //F //T //IM 'Quantum Ledger.exe'"
    cp ./*-Portable-x64.exe "$work/My Ledger.exe"
    check "portable app" "$stop" "$work/My Ledger.exe"
    # Runs the same way as the installed app, which has no file of its own to replace.
    check "installed app" "$stop" "win-unpacked/Quantum Ledger.exe"
    ;;
esac
