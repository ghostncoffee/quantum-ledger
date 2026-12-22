#!/usr/bin/env bash
# Starts each portable app in release/ and checks that it opens its database and
# serves its pages. Used by the release workflow, so a broken build isn't published.
#
# Usage: bash scripts/smoke-test.sh   (after building for the current system)
set -euo pipefail
cd "$(dirname "$0")/../release"

url=http://127.0.0.1:3001
log="$(mktemp)"

fail() {
  echo "FAILED: $1"
  cat "$log"
  exit 1
}

# start_and_check <name> <command to stop it> <command to start it...>
start_and_check() {
  local name="$1" stop="$2"
  shift 2
  if curl -s -o /dev/null "$url"; then fail "port 3001 is already in use"; fi

  "$@" >"$log" 2>&1 &
  local ok=
  for _ in $(seq 90); do
    # The app only answers once its database has opened.
    if curl -sf "$url/api/health" >/dev/null && curl -sf "$url/" | grep -q '<div id="root"'; then
      ok=1
      break
    fi
    sleep 1
  done
  [ -n "$ok" ] || fail "$name did not start"

  # Still running a little later, so it didn't crash while opening its window.
  sleep 5
  curl -sf "$url/api/health" >/dev/null || fail "$name stopped by itself"
  echo "OK: $name"

  eval "$stop" >/dev/null 2>&1 || true
  for _ in $(seq 20); do
    curl -s -o /dev/null "$url" || return 0
    sleep 1
  done
  fail "$name did not stop"
}

shopt -s nullglob
case "$(uname -s)" in
  Linux)
    for app in *.AppImage; do
      # Works without FUSE, and on Ubuntu 24.04+, which blocks Electron's sandbox in AppImages.
      start_and_check "$app" "pkill -x quantum-ledger" \
        xvfb-run -a "./$app" --appimage-extract-and-run --no-sandbox
      count=1
    done
    ;;
  Darwin)
    for zip in *.zip; do
      dir="$(mktemp -d)"
      ditto -xk "$zip" "$dir"
      if [[ "$zip" == *-arm64.zip && "$(uname -m)" != arm64 ]]; then
        # An Intel Mac can't start it. Apple Silicon refuses an app without a valid signature.
        codesign --verify --deep --strict "$dir/Quantum Ledger.app" || fail "$zip has no valid signature"
        lipo -archs "$dir/Quantum Ledger.app/Contents/MacOS/Quantum Ledger" | grep -qx arm64 || fail "$zip is not an Apple Silicon app"
        echo "NOT STARTED (needs an Apple Silicon Mac), signature OK: $zip"
        continue
      fi
      start_and_check "$zip" "pkill -x 'Quantum Ledger'" \
        "$dir/Quantum Ledger.app/Contents/MacOS/Quantum Ledger"
      count=1
    done
    ;;
  *)
    for app in *-Portable-*.exe; do
      start_and_check "$app" "taskkill //F //T //IM 'Quantum Ledger.exe'" "./$app"
      count=1
    done
    ;;
esac
[ -n "${count:-}" ] || fail "no portable app found in release/"
