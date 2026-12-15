#!/usr/bin/env bash
# Installs the desktop app for this user: Electron (into desktop/node_modules), the icon, a
# command-center-open launcher in ~/.local/bin (falls back to a Chrome app window without Electron),
# and a menu entry. --desktop also puts a trusted copy of the entry on the GNOME desktop.
# --apparmor (asks for sudo) adds an AppArmor profile so Electron keeps its Chromium sandbox on
# Ubuntu 24.04 and later; without it the launcher runs Electron with --no-sandbox.
set -euo pipefail
root=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
apps="$HOME/.local/share/applications"
icons="$HOME/.local/share/icons"
bin="$HOME/.local/bin"
mkdir -p "$apps" "$icons" "$bin"

(cd "$root/desktop" && bun install --frozen-lockfile)
cp "$root/desktop/icon.svg" "$icons/command-center.svg"

cat >"$bin/command-center-open" <<OPEN
#!/usr/bin/env bash
# Opens Command Center: the desktop app when it is installed, otherwise a Chrome app window.
# Pass --wall (or wall) for the wall view.
wall=""
case "\${1:-}" in --wall | wall) wall=1 ;; esac
app="$root/bin/command-center-desktop"
if [ -x "$root/desktop/node_modules/electron/dist/electron" ]; then
  exec "\$app" \${wall:+--wall}
fi
# No token here: a command line can be read by every user of the machine. Sign this window in once with the
# link from 'just url'.
page=\$(bash "$root/scripts/url.sh" --page)
exec google-chrome --user-data-dir="\$HOME/.local/share/command-center-chrome" \\
  --class=command-center --no-first-run --no-default-browser-check --start-maximized \\
  --app="\${page}\${wall:+#/wall}"
OPEN
chmod +x "$bin/command-center-open"

entry="$apps/command-center.desktop"
cat >"$entry" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Command Center
Comment=All Claude Code sessions, accounts and tasks
Exec=$bin/command-center-open
Icon=$icons/command-center.svg
Terminal=false
Categories=Development;
StartupWMClass=command-center
StartupNotify=true
Actions=wall;

[Desktop Action wall]
Name=Open wall view (second monitor)
Exec=$bin/command-center-open --wall
DESKTOP
update-desktop-database "$apps" 2>/dev/null || true

desktop=""
apparmor=""
for a in "$@"; do
  case "$a" in --desktop) desktop=1 ;; --apparmor) apparmor=1 ;; esac
done

if [ -n "$apparmor" ]; then
  sudo tee /etc/apparmor.d/command-center-desktop >/dev/null <<PROFILE
# Lets the Command Center desktop app (Electron) create the user namespaces its sandbox needs.
abi <abi/4.0>,
include <tunables/global>

profile command-center-desktop $root/desktop/node_modules/electron/dist/electron flags=(unconfined) {
  userns,
  include if exists <local/command-center-desktop>
}
PROFILE
  sudo apparmor_parser -r /etc/apparmor.d/command-center-desktop
fi

if [ -n "$desktop" ]; then
  desk=$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")
  cp "$entry" "$desk/command-center.desktop"
  chmod +x "$desk/command-center.desktop"
  gio set "$desk/command-center.desktop" metadata::trusted true 2>/dev/null || true
fi
echo "Installed. Open Command Center from the app grid, or run command-center-open."
