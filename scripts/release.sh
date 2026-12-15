#!/usr/bin/env bash
# make release: puts work on main as one signed commit and pushes it. Every install takes it at its next start, so
# it shows what changed before it runs any of it, and pushes only what installs will accept.
set -euo pipefail
cd "$(dirname "$0")/.."
die() {
  echo "release: $*" >&2
  exit 1
}
ask() {
  local a
  read -r -p "$1 [y/N] " a </dev/tty || a=n
  [[ $a == [Yy]* ]]
}

[ "$(git symbolic-ref --quiet --short HEAD)" = main ] || die "switch to main first: git switch main"
[ -z "$(git diff --name-only)$(git ls-files --others --exclude-standard)" ] || die "there are changes that are not staged. Stage them (git add), stash them or undo them first."
[ "$(git config gpg.format)" = ssh ] && [ -n "$(git config user.signingkey)" ] || die "this clone is not set up to sign (docs/UPDATES.md, For the maintainer)."
git fetch --quiet origin main
git merge-base --is-ancestor origin/main HEAD || { git diff --cached --quiet && git merge --quiet --ff-only origin/main; } || die "main here and on GitHub have gone different ways. Sort that out first."

from=${BRANCH:-}
if [ -n "${PR:-}" ]; then
  [[ $PR =~ ^[0-9]+$ ]] || die "PR is a number."
  git fetch --quiet origin "pull/$PR/head"
  from=$(git rev-parse FETCH_HEAD)
elif [ -n "$from" ]; then
  git fetch --quiet origin
  ref=$(git rev-parse --verify --quiet "refs/remotes/origin/$from^{commit}" || git rev-parse --verify --quiet "refs/heads/$from^{commit}") || die "there is no branch $from."
  from=$ref
fi

squashed=0
# The tree was clean before the branch came in, so this takes away only the branch.
undo() { if [ "$squashed" = 1 ]; then git reset --quiet --hard HEAD && echo "Nothing was released, and main is as it was."; fi; }
trap undo EXIT
if [ -n "$from" ]; then
  git diff --cached --quiet || die "something is staged already. Release that first, or undo it."
  squashed=1
  git merge --squash "$from" >/dev/null || die "the branch does not fit on main without conflicts. Have it brought up to date first."
fi
if git diff --cached --quiet && [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ]; then die "there is nothing to release."; fi

echo "This will go to everyone who has Command Center installed:"
git log --format='  %h %s' origin/main..HEAD
git --no-pager diff --cached --stat origin/main
risky=$(git diff --cached --name-only origin/main -- update-signers 'src/update*' src/server.ts src/run.ts install.sh install.ps1 package.json bun.lock scripts | sed 's/^/  /')
if [ -n "$risky" ]; then printf 'Look at these with care. They decide what runs on other computers, or who may sign:\n%s\n' "$risky"; fi
ask "Show the whole change? (arrows to scroll, q to go on)" && GIT_PAGER="less -RX -P'q to go on'" git diff --cached --color origin/main </dev/tty >/dev/tty
ask "Have you read it, and may it run here for the checks?" || exit 1

bun install --frozen-lockfile >/dev/null
bun run typecheck
bun run lint
bun test web/src src
bun run build >/dev/null
bun audit || ask "bun audit found something. Go on anyway?" || exit 1
if command -v shellcheck >/dev/null; then shellcheck install.sh bin/cc-rc bin/hub bin/command-center-desktop bin/cc-statusline scripts/*.sh; else echo "shellcheck is not installed: the shell scripts were not checked."; fi

if ! git diff --cached --quiet; then
  if [ -n "${MSG:-}" ]; then git commit --quiet -S -m "$MSG"; else git commit --quiet -S; fi
fi
squashed=0
# The same check an install makes, with the keys that installs have now.
problem=$(git show origin/main:update-signers >"$(git rev-parse --git-dir)/release-signers" && git -c gpg.ssh.allowedSignersFile="$(git rev-parse --absolute-git-dir)/release-signers" log -1 --format=%G?)
[ "$problem" = G ] || die "the newest commit is not signed with a key that installs trust, so it was not pushed. Sign it: git commit --amend --no-edit -S"
ask "Signed. Push it to everyone now?" || {
  echo "Not pushed. It is committed on main here: run make release again when you want to."
  exit 0
}
git push origin main
echo "Released $(git rev-parse --short HEAD)."
