#!/bin/bash
# Run after building Uni. Usage: bash scripts/canvas-digest-macos.sh install|status|remove
set -eu
[[ $(uname -s) == Darwin ]] || exit 1
cd "$(dirname "$0")/.."
label=local.uni.canvas-digest
domain="gui/$(id -u)"
plist="$HOME/Library/LaunchAgents/$label.plist"
electron="$PWD/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
case "${1:-status}" in
  install)
    [[ -x "$electron" && -f out/main/index.cjs ]] || { echo '请先安装依赖并构建 Uni'; exit 1; }
    mkdir -p "$HOME/Library/LaunchAgents"
    tmp=$(mktemp)
    trap 'rm -f "$tmp"' EXIT
    plutil -create xml1 "$tmp"
    plutil -insert Label -string "$label" "$tmp"
    plutil -insert ProgramArguments -array "$tmp"
    plutil -insert ProgramArguments.0 -string "$electron" "$tmp"
    plutil -insert ProgramArguments.1 -string "$PWD" "$tmp"
    plutil -insert ProgramArguments.2 -string '--uni-digest-worker' "$tmp"
    plutil -insert ProcessType -string Background "$tmp"
    plutil -insert RunAtLoad -bool YES "$tmp"
    plutil -insert StartCalendarInterval -dictionary "$tmp"
    plutil -insert StartCalendarInterval.Hour -integer 10 "$tmp"
    plutil -insert StartCalendarInterval.Minute -integer 0 "$tmp"
    plutil -lint "$tmp"
    launchctl bootout "$domain/$label" 2>/dev/null || true
    install -m 600 "$tmp" "$plist"
    launchctl bootstrap "$domain" "$plist"
    ;;
  remove)
    launchctl bootout "$domain/$label" 2>/dev/null || true
    rm -f "$plist"
    ;;
  status) launchctl print "$domain/$label" ;;
  *) echo 'Usage: install | status | remove'; exit 2 ;;
esac
