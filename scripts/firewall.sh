#!/usr/bin/env bash
# Open the Command Center port in ufw to the networks listed in config "allowedNets" (except localhost).
# Run once: sudo bash scripts/firewall.sh
set -euo pipefail
cfg=${COMMAND_CENTER_DIR:-${SUDO_USER:+/home/$SUDO_USER}/.config/command-center}/config.json
[[ -f $cfg ]] || cfg=$HOME/.config/command-center/config.json
port=$(jq -r '.port' "$cfg")
jq -r '.allowedNets[]' "$cfg" | grep -v '^127\.' | while read -r net; do
  ufw allow from "$net" to any port "$port" proto tcp comment "command-center from $net"
done
ufw status | grep -E "^$port" || true
