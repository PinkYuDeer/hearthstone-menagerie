#!/bin/bash
# Run from Zoo.app/Contents/Resources to enable or disable login launch for this user.
set -euo pipefail
label=asia.pinkyudeer.zoo.companion
domain="gui/$(id -u)"
folder="$HOME/Library/LaunchAgents"
plist="$folder/$label.plist"
case "${1:-}" in
  enable)
    bundle=$(cd "$(dirname "$0")/../.." && pwd)
    [[ -x "$bundle/Contents/MacOS/Zoo.Desktop" ]] || { echo "请使用 Zoo.app 内的脚本。" >&2; exit 1; }
    mkdir -p "$folder"
    tmp=$(mktemp "$folder/.$label.XXXXXX")
    trap 'rm -f "$tmp"' EXIT
    plutil -create xml1 "$tmp"
    plutil -insert Label -string "$label" "$tmp"
    plutil -insert ProgramArguments -array "$tmp"
    plutil -insert ProgramArguments.0 -string /usr/bin/open "$tmp"
    plutil -insert ProgramArguments.1 -string "$bundle" "$tmp"
    plutil -insert RunAtLoad -bool YES "$tmp"
    plutil -lint "$tmp"
    if launchctl print "$domain/$label" >/dev/null 2>&1; then launchctl bootout "$domain/$label"; fi
    mv "$tmp" "$plist"
    launchctl bootstrap "$domain" "$plist"
    ;;
  disable)
    if launchctl print "$domain/$label" >/dev/null 2>&1; then launchctl bootout "$domain/$label"; fi
    rm -f "$plist"
    ;;
  *) echo "用法：mac-login-item.sh enable|disable" >&2; exit 2 ;;
esac
