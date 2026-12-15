#!/usr/bin/env bash
# Prints the login link (sets the auth cookie once per browser). The link holds the token: whoever has it
# and can reach the server can run commands as you.
#   url.sh [host:port]   for another address; without it, this install's own local name
#   url.sh --page        the page's address alone, without the token
set -euo pipefail
cfg=${COMMAND_CENTER_DIR:-$HOME/.config/command-center}
port=$(jq -r '.port' "$cfg/config.json")
token=$(<"$cfg/token")
# The same name as localName() in src/config.ts. The token goes in on stdin, never on a command line.
name() { TOKEN_FILE="$cfg/token" bun -e 'const t = (await Bun.file(process.env.TOKEN_FILE).text()).trim(); console.log("cc-" + new Bun.CryptoHasher("sha256", t).update("command-center name").digest("hex").slice(0, 16) + ".localhost")'; }
PATH=$HOME/.local/bin:$HOME/.bun/bin:$PATH
case ${1:-} in
  --page) echo "http://$(name):$port/" ;;
  "") echo "http://$(name):$port/?token=$token" ;;
  *) echo "http://$1/?token=$token" ;;
esac
