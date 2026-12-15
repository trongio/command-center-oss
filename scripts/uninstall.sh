#!/usr/bin/env bash
# Takes Command Center out: its hooks, services, launchers and menu entry. Claude Code, its sessions,
# your projects and your accounts stay as they are.
#   --config   also delete Command Center's own folder (~/.config/command-center: token, settings, titles)
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
units=$HOME/.config/systemd/user
PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"

bun "$here/scripts/install-statusline.ts" --remove || echo "The status line could not be taken out; see docs/KNOWN-RISKS.md, Undo." >&2
bun "$here/scripts/install-hooks.ts" --remove || echo "The hooks could not be taken out; see docs/KNOWN-RISKS.md, Undo." >&2
systemd=1
systemctl --user show-environment >/dev/null 2>&1 || systemd=0
if [ "$systemd" = 1 ]; then
  systemctl --user list-units --all --plain --no-legend 'claude-rc@*' | awk '{print $1}' | while read -r unit; do
    systemctl --user disable --now "$unit" || true
  done
  systemctl --user disable --now command-center.service || true
fi
rm -f "$units/command-center.service" "$units/claude-rc@.service"
[ "$(readlink "$HOME/.local/bin/cc-rc" 2>/dev/null)" = "$here/bin/cc-rc" ] && rm -f "$HOME/.local/bin/cc-rc"
rm -f "$HOME/.local/bin/command-center-open" "$HOME/.local/share/applications/command-center.desktop" "$HOME/.local/share/icons/command-center.svg"
[ "$systemd" = 1 ] && systemctl --user daemon-reload
for a in "$@"; do
  [ "$a" = --config ] && rm -rf "${COMMAND_CENTER_DIR:-$HOME/.config/command-center}"
done
cat <<NOTE
Done. Still there, in case you want them gone too:
  - this folder: $here
  - firewall rules from 'just firewall':  sudo ufw status numbered
  - the AppArmor profile from install-desktop.sh --apparmor:  /etc/apparmor.d/command-center-desktop
  - Claude sessions started here keep running: claude agents, claude stop <id>
  - folders you said Claude may work in stay trusted in each account's .claude.json
NOTE
