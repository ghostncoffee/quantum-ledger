#!/usr/bin/env bash
# Checks that an installed app can update itself: builds this code as version 0.0.1,
# lets it install the newest public release, and checks that the release then runs.
# A broken updater can't be fixed by an update, so the release workflow runs this
# before it publishes one. Uses the real releases and publishes nothing.
#
# Usage: bash scripts/update-test.sh   (on Windows or Linux, after `npm run build`,
#        prepare-electron.js and installing the electron deps)
set -euo pipefail
cd "$(dirname "$0")/.."

url=http://127.0.0.1:3001
log="$(mktemp)"
work="$(mktemp -d)"
old="$PWD/release/old"

fail() {
  echo "FAILED: $1"
  cat "$log"
  exit 1
}
api() { curl -sf -m 30 -H 'X-Quantum-Ledger: 1' -H 'Content-Type: application/json' "$url/api/$1" "${@:2}"; }
field() { node -pe "JSON.parse(require('fs').readFileSync(0, 'utf-8')).$1"; }
sha() { sha256sum <"$1" | cut -d' ' -f1; }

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
is_ready() {
  local state
  state="$(api updates | field state)" || return 1
  [ "$state" != failed ] || fail "$name could not download the update"
  [ "$state" = ready ]
}

# update <name> <command that checks for the new version> <command to stop it> <command to start it...>
# With close_with set to a command that closes the app, it does that instead of asking it to restart.
update() {
  name="$1"
  local is_new="$2" stop="$3"
  shift 3
  is_down || fail "port 3001 is already in use"
  "$@" >"$log" 2>&1 &
  wait_for "$name did not start" 90 is_up

  if [ "$(api updates | field version)" = null ]; then
    # GitHub limits how often one address may ask, and build machines share theirs.
    echo "::warning::$name was not tested, because GitHub didn't say which version is newest"
  else
    [ "$(api updates | field canInstall)" = true ] || fail "$name can't install the newest release"
    released="$(api updates | field version)"
    ! $is_new || fail "$name is already the newest release"
    api crew -d '{"gameId":1,"name":"Still here"}' >/dev/null || fail "$name could not save anything"
    api updates/install -d '{}' >/dev/null || fail "$name refused to download the update"
    wait_for "$name did not finish the download" 300 is_ready
    if [ -n "${close_with:-}" ]; then
      eval "$close_with"
      wait_for "$name did not close" 30 is_down
      wait_for "$name did not install the update after closing" 60 eval "$is_new"
      echo "OK: $name updated itself after closing"
      return 0
    fi
    api updates/restart -d '{}' >/dev/null || fail "$name refused to install the update"
    wait_for "$name did not close" 30 is_down
    wait_for "$name did not open again" 180 is_up
    $is_new || fail "$name opened again without the update"
    # The update runs the old version's uninstaller, which can also delete all data.
    api crew | grep -q "Still here" || fail "$name lost its data in the update"
    sleep 5
    is_up || fail "the updated $name stopped by itself"
    echo "OK: $name updated itself"
  fi
  eval "$stop" >/dev/null 2>&1 || true
  wait_for "$name did not stop" 30 is_down
}

# is_release <file> <ending of its name>: whether the file is the one from the newest release
is_release() {
  [ -f "$1" ] || return 1
  local digest
  digest="$(curl -sf https://api.github.com/repos/ghostncoffee/quantum-ledger/releases/latest |
    field "assets.find(a => a.name.endsWith('$2')).digest")"
  [ "sha256:$(sha "$1")" = "$digest" ]
}

rm -rf "$old"
(cd electron && npx electron-builder --publish never -c.extraMetadata.version=0.0.1 -c.directories.output="$old" \
  $([ "$(uname -s)" = Linux ] && echo --linux AppImage))

if [ "$(uname -s)" = Linux ]; then
  app="$work/Quantum.Ledger-0.0.1-Portable-x86_64.AppImage"
  cp "$old"/*.AppImage "$app"
  appimage_is_new() { [ ! -e "$app" ] && is_release "$work/Quantum.Ledger-$released-Portable-x86_64.AppImage" -Portable-x86_64.AppImage; }
  # Works without FUSE, and on Ubuntu 24.04+, which blocks Electron's sandbox in AppImages.
  export APPIMAGE_EXTRACT_AND_RUN=1
  Xvfb :97 -screen 0 1280x800x24 >/dev/null 2>&1 &
  trap "kill $!" EXIT
  export DISPLAY=:97
  update AppImage appimage_is_new "pkill -x quantum-ledger" "$app" --no-sandbox
else
  stop="taskkill //F //T //IM 'Quantum Ledger.exe'"

  app="$work/My Ledger.exe"
  cp "$old"/*-Portable-x64.exe "$app"
  portable_is_new() { is_release "$app" -Portable-x64.exe; }
  shortcut="$(powershell -NoProfile -Command "[Environment]::GetFolderPath('Desktop')" | tr -d '\r')\\Ledger test.lnk"
  make_shortcut() { powershell -NoProfile -Command "\$s = (New-Object -ComObject WScript.Shell).CreateShortcut('$shortcut'); \$s.TargetPath = '$(cygpath -w "$1")'; \$s.Arguments = '--kept'; \$s.Save()"; }
  shortcut_opens() { powershell -NoProfile -Command "\$s = (New-Object -ComObject WScript.Shell).CreateShortcut('$shortcut'); [IO.Path]::GetFileName(\$s.TargetPath) + ' ' + \$s.Arguments" | tr -d '\r'; }
  opens() { [ "$(shortcut_opens)" = "$1 --kept" ]; }

  # A file that still has the name of a download gets the new version in its name.
  named="$work/Quantum.Ledger-0.0.1-Portable-x64.exe"
  cp "$old"/*-Portable-x64.exe "$named"
  make_shortcut "$named"
  renamed_is_new() { [ ! -e "$named" ] && is_release "$work/Quantum.Ledger-$released-Portable-x64.exe" -Portable-x64.exe; }
  update "renamed portable app" renamed_is_new "$stop" "$named"
  if [ -n "${released:-}" ]; then
    opens "Quantum.Ledger-$released-Portable-x64.exe" || fail "the shortcut doesn't open the renamed portable app, but $(shortcut_opens)"
  fi

  # An older version left the old name behind, which is corrected on closing.
  misnamed="$work/Quantum.Ledger-0.0.0-Portable-x64.exe"
  cp "$old"/*-Portable-x64.exe "$misnamed"
  make_shortcut "$misnamed"
  "$misnamed" >"$log" 2>&1 &
  wait_for "the misnamed portable app did not start" 90 is_up
  sleep 5
  taskkill //IM 'Quantum Ledger.exe'
  wait_for "the misnamed portable app did not close" 30 is_down
  wait_for "the misnamed portable app did not get its own version in its name" 60 test -f "$named"
  [ ! -e "$misnamed" ] || fail "the misnamed portable app is still there"
  opens "$(basename "$named")" || fail "the shortcut doesn't open the corrected portable app, but $(shortcut_opens)"
  echo "OK: portable app corrected its name after closing"

  update "portable app" portable_is_new "$stop" "$app"
  # Windows frees the file a moment after the app has closed.
  copy_old_again() { cp "$old"/*-Portable-x64.exe "$app" 2>/dev/null; }
  wait_for "the portable app's file is still in use" 30 copy_old_again
  close_with="taskkill //IM 'Quantum Ledger.exe'" update "portable app" portable_is_new "$stop" "$app"

  # The Start menu shortcut is made for the user, so this is the usual installation.
  # Git Bash turns //S into /S, and /S into a path, which would open the installer's window.
  timeout 120 "$old"/*-Setup-x64.exe //S || fail "the installer did not finish"
  installed="$(cygpath "$LOCALAPPDATA")/Programs/Quantum Ledger/Quantum Ledger.exe"
  wait_for "the installer did not install the app" 60 test -f "$installed"
  installed_version() { powershell -NoProfile -Command "(Get-Item '$(cygpath -w "$installed")').VersionInfo.ProductVersion"; }
  [[ "$(installed_version)" == 0.0.1* ]] || fail "unexpected installed version $(installed_version)"
  installed_is_new() { [[ "$(installed_version)" != 0.0.1* ]]; }
  update "installed app" installed_is_new "$stop" "$installed"
fi
