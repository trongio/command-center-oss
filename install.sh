#!/usr/bin/env bash
# Installs Command Center, a web console for Claude Code, for the user who runs it. No sudo.
#
#   curl -fsSL https://raw.githubusercontent.com/trongio/command-center-oss/main/install.sh | bash
#
# Options (after `bash -s --` when piped):
#   --dir DIR         where to put it (default: ~/command-center)
#   --yes             ask nothing: hooks and status line are added, missing programs are not installed
#   --no-updates      switch automatic updates off
#   --no-hooks        leave Claude Code's settings alone: no hooks
#   --no-statusline   no status line either
#   --from URL        take the code from another address (a fork, a local copy)
#   --uninstall       take everything out again, keeping your settings and projects (--config: those settings too)
#
# Everything is in functions and the last line starts it, so a download that is cut off runs nothing.

# Where the code comes from. scripts/set-repo.sh changes this line together with src/update-source.ts and README.md.
REPO_URL="https://github.com/trongio/command-center-oss.git"
# The Bun version this was tested with; only used when Bun is missing and you say yes to installing it.
BUN_VERSION="1.3.14"
BUN_AT_LEAST="1.3.5"

say() { printf '%s\n' "$*"; }
die() {
  printf 'install: %s\n' "$*" >&2
  exit 1
}

# Asks on the terminal even when the script itself comes through a pipe. $2 is the answer for Enter.
ask() {
  local answer
  if [ "$yes" = 1 ]; then return 0; fi
  printf '%s [%s] ' "$1" "$([ "$2" = y ] && echo Y/n || echo y/N)" >/dev/tty
  read -r answer </dev/tty || answer=n
  case ${answer:-$2} in [Yy]*) return 0 ;; *) return 1 ;; esac
}

older() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -n1)" = "$1" ]; }

install_hint() {
  if command -v apt-get >/dev/null; then
    say "sudo apt-get install $*"
  elif command -v dnf >/dev/null; then
    say "sudo dnf install $*"
  elif command -v pacman >/dev/null; then
    say "sudo pacman -S $*"
  else say "install with your package manager: $*"; fi
}

check_programs() {
  local missing=() p
  for p in git jq curl; do command -v "$p" >/dev/null || missing+=("$p"); done
  if [ ${#missing[@]} -gt 0 ]; then
    say "Missing: ${missing[*]}. Install them, then run this again:"
    say "  $(install_hint "${missing[@]}")"
    exit 1
  fi
  if ! command -v claude >/dev/null; then
    say "Claude Code is not installed. Install it and sign in once (run: claude), then run this again:"
    say "  https://code.claude.com/docs/en/setup"
    exit 1
  fi
  if command -v bun >/dev/null && ! older "$(bun --version)" "$BUN_AT_LEAST"; then return; fi
  if command -v bun >/dev/null; then say "Bun $(bun --version) is older than $BUN_AT_LEAST, which Command Center needs."; else say "Bun, the program that runs Command Center, is not installed."; fi
  if [ "$yes" = 1 ] || ! command -v unzip >/dev/null; then
    command -v unzip >/dev/null || say "Its installer needs unzip: $(install_hint unzip)"
    die "install Bun first (https://bun.sh/docs/installation), then run this again."
  fi
  ask "Install Bun $BUN_VERSION into ~/.bun with the official installer from bun.sh?" y || die "Command Center needs Bun. Nothing was changed."
  curl -fsSL https://bun.sh/install | bash -s "bun-v$BUN_VERSION" || die "Bun's installer failed."
  command -v bun >/dev/null || die "Bun was installed but is not in ~/.bun/bin."
}

# systemd for this user, reachable from here (not inside a plain container or over su).
has_systemd() { command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1; }

show_plan() {
  local cfg=${COMMAND_CENTER_DIR:-$HOME/.config/command-center}
  say "Command Center will be set up for $(id -un), on this computer only (http://127.0.0.1)."
  say ""
  say "It creates:"
  if [ -d "$dir/.git" ]; then say "  $dir  (already there, kept as it is)"; else say "  $dir  (the program, from $repo)"; fi
  say "  $cfg  (its settings and the key for the sign-in link)"
  if [ "$systemd" = 1 ]; then
    say "  ~/.config/systemd/user/command-center.service and claude-rc@.service  (starts it when you log in)"
    say "  ~/.local/bin/cc-rc  (a link into the program's folder)"
  else
    say "  no service: systemd is not available here, so you start it yourself"
  fi
  say ""
  say "It asks before it changes Claude Code's own settings (hooks, status line) and keeps a copy of the file."
  if [ "$updates" = on ]; then
    say ""
    say "Automatic updates are ON: after each start it fetches the newest signed version, tests it and restarts"
    say "into it, without asking. Off: --no-updates now, or later in Settings or with: just updates off"
  fi
  say ""
}

get_code() {
  if [ -d "$dir/.git" ]; then
    [ -f "$dir/src/update-source.ts" ] || die "$dir is another git repository. Choose a different folder with --dir."
    return
  fi
  if [ -e "$dir" ] && [ -n "$(ls -A "$dir" 2>/dev/null)" ]; then die "$dir is not empty. Choose a different folder with --dir."; fi
  GIT_TERMINAL_PROMPT=0 git clone --quiet --branch main -- "$repo" "$dir" || die "could not download the code from $repo."
}

# Puts the hooks and the status line into Claude Code's settings, each only after a yes.
claude_settings() {
  if [ "$hooks" = 1 ] && ask "Add hooks to Claude Code's settings.json, so the page shows at once when a session waits for you?" y; then bun "$dir/scripts/install-hooks.ts"; fi
  if [ "$statusline" = 1 ] && ask "Set a status line in Claude Code, so the page shows usage, model and cost? One you already have is kept." y; then bun "$dir/scripts/install-statusline.ts"; fi
}

# True only when git can read the folder and nothing in it is the owner's: no changed, new or ignored files besides
# what Command Center builds there, no stash, no other worktree, and no commit, on any branch, tag or none, that
# did not come from the official branch (updates are fetched to refs/command-center/update).
untouched() {
  local s own
  s=$(git -C "$1" status --porcelain --ignored --untracked-files=normal 2>/dev/null) || return 1
  s=$(grep -vE '^!! (node_modules|web/dist|\.update|desktop/node_modules|android/(\.gradle|\.kotlin|build|app/build))/$' <<<"$s" || true)
  [ -z "$s" ] || return 1
  # Changes git was told not to mention.
  ! git -C "$1" ls-files -v 2>/dev/null | grep -q '^[a-zS]' || return 1
  [ -z "$(git -C "$1" stash list 2>/dev/null)" ] || return 1
  [ "$(git -C "$1" worktree list --porcelain 2>/dev/null | grep -c '^worktree ')" = 1 ] || return 1
  own=$(git -C "$1" log --format=%h -n 1 HEAD --branches --tags --reflog --not --remotes --glob=refs/command-center/ 2>/dev/null) || return 1
  [ -z "$own" ]
}

uninstall() {
  [ -f "$dir/scripts/uninstall.sh" ] || die "there is no Command Center in $dir (say where with --dir)."
  say "This takes out the service, the launchers and what was added to Claude Code's settings."
  say "Your projects, Claude Code, its sessions and your accounts stay."
  if [ "$config" = 1 ]; then say "Command Center's own settings are deleted too."; else say "Command Center's own settings stay (--config deletes them too)."; fi
  ask "Go on?" y || die "Nothing was changed."
  if [ "$config" = 1 ]; then bash "$dir/scripts/uninstall.sh" --config; else bash "$dir/scripts/uninstall.sh"; fi
  if ! untouched "$dir"; then
    say "$dir may hold work of yours (changed files, commits or a stash), so it was kept."
  elif ask "Delete the program's folder $dir?" y; then
    rm -rf -- "$dir"
    say "Deleted $dir."
  fi
}

main() {
  set -euo pipefail
  dir=$HOME/command-center repo=$REPO_URL yes=0 updates=on hooks=1 statusline=1 remove=0 config=0 systemd=0
  while [ $# -gt 0 ]; do
    case $1 in
      --dir) dir=${2:?--dir needs a folder} && shift ;;
      --from) repo=${2:?--from needs an address} && shift ;;
      --yes | -y) yes=1 ;;
      --no-updates) updates=off ;;
      --no-hooks) hooks=0 ;;
      --no-statusline) statusline=0 ;;
      --uninstall) remove=1 ;;
      --config) config=1 ;;
      *) die "unknown option $1 (--dir, --yes, --no-updates, --no-hooks, --no-statusline, --from, --uninstall, --config)" ;;
    esac
    shift
  done
  case $dir in /*) ;; *) dir=$PWD/$dir ;; esac
  PATH=$HOME/.local/bin:$HOME/.bun/bin:$PATH
  export PATH

  [ "$(id -u)" != 0 ] || die "do not run this as root or with sudo: Command Center runs as you."
  [ "$(uname -s)" = Linux ] || die "only Linux is supported. Command Center reads /proc and has not been made to work elsewhere."
  if [ "$yes" = 0 ] && ! (: </dev/tty) 2>/dev/null; then die "there is no terminal to ask on. Add --yes to install without questions."; fi
  if [ "$remove" = 1 ]; then
    uninstall
    return
  fi
  case $repo in *github.com/OWNER/*) die "this copy has no address to download from yet. Give one with --from." ;; esac
  if has_systemd; then systemd=1; fi

  show_plan
  check_programs
  ask "Go on?" y || die "Nothing was changed."
  get_code
  (cd "$dir" && bun install --frozen-lockfile) || die "installing its packages failed. Run this again to retry."

  if [ "$systemd" = 1 ]; then
    claude_settings
    if [ "$updates" = off ]; then bash "$dir/scripts/install-services.sh" --no-updates; else bash "$dir/scripts/install-services.sh"; fi
  else
    if [ "$updates" = off ]; then bash "$dir/scripts/updates.sh" off --quiet; fi
    claude_settings
    say ""
    say "Installed. There is no systemd here, so start it yourself and leave it running:"
    say "  cd $(printf %q "$dir") && bun src/server.ts"
    say "Then get the sign-in link, from another terminal:"
    say "  bash $(printf %q "$dir/scripts/url.sh")"
  fi
  say ""
  say "Before you rely on it, read what it can do and its risks: $dir/docs/KNOWN-RISKS.md"
  say "Take it out again with: bash $(printf %q "$dir/install.sh") --uninstall --dir $(printf %q "$dir")"
}

main "$@"
