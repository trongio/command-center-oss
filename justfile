# Command Center: one web page for every Claude Code session, account, task and Remote Control host.
default:
    @just --list

# Login link for this machine (sets the auth cookie once per browser)
url host="":
    @bash scripts/url.sh {{host}}

# Restart the web service after code changes (it installs deps and rebuilds the page if needed)
restart:
    systemctl --user restart command-center

logs:
    journalctl --user -u command-center -n 80 --no-pager -o cat

# Status of every Remote Control host
rc:
    @systemctl --user list-units 'claude-rc@*' --no-pager --plain --no-legend

# Automatic updates: `just updates` says, `just updates on` and `just updates off` switch
updates *state:
    @bash scripts/updates.sh {{state}}

# Take Command Center out again: hooks, services, launchers (add --config to delete its settings too)
uninstall *args:
    bash scripts/uninstall.sh {{args}}

# Re-run after adding an account so its sessions report here
hooks:
    bun scripts/install-hooks.ts

# Open the port in ufw to the allowedNets from config (asks for sudo)
firewall:
    sudo bash scripts/firewall.sh

# Login link using this machine's LAN address (phone on Wi-Fi or a home VPN)
phone:
    @bash scripts/url.sh "$(ip -4 route get 1.1.1.1 | awk '{for(i=1;i<NF;i++) if($i=="src") print $(i+1)}'):$(jq -r .port ~/.config/command-center/config.json)"

# Build the page into web/dist (the server also does this at startup when sources changed)
build:
    bun run build

# Type-check the server and the page, lint hooks, build the page, lint the shell scripts
check:
    bun x tsc --noEmit -p .
    bun run lint
    bun test web/src src
    bun run build
    shellcheck install.sh bin/* scripts/*.sh

# Desktop app (Electron window around the console); `just desktop --wall` opens the wall view
desktop *args:
    bash bin/command-center-desktop {{args}}

# Install the desktop app, its icon, menu entry and command-center-open launcher (--desktop: GNOME desktop copy too)
install-desktop *args:
    bash scripts/install-desktop.sh {{args}}

# Demo mode on port 8430 with sample data; never runs claude (link: just demo-url)
demo:
    mkdir -p -m 700 "$HOME/.cache/command-center-demo"
    [ -f "$HOME/.cache/command-center-demo/config.json" ] || echo '{"port":8430,"hookPort":8431}' > "$HOME/.cache/command-center-demo/config.json"
    COMMAND_CENTER_DIR="$HOME/.cache/command-center-demo" COMMAND_CENTER_DEMO=1 bun src/server.ts

demo-url:
    @echo "http://127.0.0.1:8430/?token=$(cat "$HOME/.cache/command-center-demo/token")"
