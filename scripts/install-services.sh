#!/usr/bin/env bash
# Installs the cc-rc launcher and the systemd user units, and starts the web service. Does not switch
# any project on for the Claude app: do that per project in Settings.
#   --no-updates   start with automatic updates off
# scripts/uninstall.sh takes everything back out.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
for tool in bun jq systemctl claude; do
  command -v "$tool" >/dev/null || PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH" command -v "$tool" >/dev/null || {
    echo "install: $tool is not on the PATH. See Requirements in README.md." >&2
    exit 1
  }
done
updates=on
for a in "$@"; do
  case $a in
    --no-updates) updates=off ;;
    *)
      echo "usage: install-services.sh [--no-updates]" >&2
      exit 2
      ;;
  esac
done

units=$HOME/.config/systemd/user
mkdir -p "$HOME/.local/bin" "$units"
ln -sfn "$here/bin/cc-rc" "$HOME/.local/bin/cc-rc"
cp "$here/systemd/claude-rc@.service" "$units/"
unit=$(<"$here/systemd/command-center.service")
# A percent sign in the folder's name would be read as a systemd specifier.
root=${here//%/%%}
printf '%s\n' "${unit//@ROOT@/"$root"}" >"$units/command-center.service"

[ "$updates" = off ] && bash "$here/scripts/updates.sh" off --quiet

systemctl --user daemon-reload
systemctl --user enable command-center.service
systemctl --user restart command-center.service

cfg=${COMMAND_CENTER_DIR:-$HOME/.config/command-center}
echo "Starting. The first start installs packages and builds the page, which can take a minute."
for _ in $(seq 1 120); do
  port=$(jq -r '.port' "$cfg/config.json" 2>/dev/null || echo "")
  [ -n "$port" ] && (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null && break
  sleep 1
done
[ -s "$cfg/token" ] || {
  echo "It has not started. Look at: journalctl --user -u command-center -n 50" >&2
  exit 1
}

if [ "$updates" = on ]; then
  cat <<'NOTE'

Automatic updates are ON. After each start Command Center fetches the newest signed commit of the
project's main branch, builds and tests it beside this version, and restarts into it. That runs the
project's code on this computer without asking you each time.
  Switch it off:  just updates off     (or Settings, Updates; or install with --no-updates)
  What it does and its risks:  docs/UPDATES.md
NOTE
else
  echo "Automatic updates are OFF. Switch them on in Settings, Updates."
fi
cat <<NOTE

Open this link once in your browser. It holds the key to this computer's Claude sessions: do not share it.
  $(bash "$here/scripts/url.sh")
NOTE
