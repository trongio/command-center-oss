#!/usr/bin/env bash
# Switches automatic updates on or off in config.json: updates.sh on|off [--quiet]
# The same switch is in Settings, Updates. A running service is restarted so it takes effect.
set -euo pipefail
dir=${COMMAND_CENTER_DIR:-$HOME/.config/command-center}
cfg=$dir/config.json
case ${1:-} in
  on) want=true ;;
  off) want=false ;;
  *)
    echo "Automatic updates are $(jq -r 'if .updates.enabled == false then "off" else "on" end' "$cfg" 2>/dev/null || echo on). Use: updates.sh on|off"
    exit 0
    ;;
esac
mkdir -p "$dir" && chmod 700 "$dir"
[ -f "$cfg" ] || echo '{}' >"$cfg"
tmp=$(mktemp "$dir/config.XXXXXX")
jq --argjson on "$want" '.updates.enabled = $on' "$cfg" >"$tmp"
mv "$tmp" "$cfg"
# Off also drops an update that was prepared and is waiting for the next start.
if [ "$want" = false ] && [ -f "$dir/update.json" ]; then
  tmp=$(mktemp "$dir/update.XXXXXX")
  jq 'del(.ready)' "$dir/update.json" >"$tmp" && mv "$tmp" "$dir/update.json"
fi
[ "${2:-}" = --quiet ] && exit 0
systemctl --user try-restart command-center.service 2>/dev/null || true
echo "Automatic updates are $1."
