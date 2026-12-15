#!/usr/bin/env bash
# For the maintainer, once, before publishing: writes the public repository's address everywhere it is needed
# (src/update-source.ts, install.sh, install.ps1, README.md and the docs).   scripts/set-repo.sh https://github.com/<owner>/<repo>
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
url=${1:-}
url=${url%/}
url=${url%.git}
[[ $url =~ ^https://github\.com/[A-Za-z0-9-]+/[A-Za-z0-9._-]+$ ]] || {
  echo "usage: set-repo.sh https://github.com/<owner>/<repo>" >&2
  exit 2
}
path=${url#https://github.com/}
now=$(sed -nE 's#^export const UPDATE_URL = "https://github.com/(.+)\.git";#\1#p' "$root/src/update-source.ts")
[ -n "$now" ] || {
  echo "set-repo: the address in src/update-source.ts does not look as expected" >&2
  exit 1
}
for f in src/update-source.ts install.sh install.ps1 README.md SECURITY.md CONTRIBUTING.md docs/UPDATES.md docs/WINDOWS.md; do
  [ -f "$root/$f" ] && sed -i "s#$now#$path#g" "$root/$f"
done
echo "Set to $url. Next: put the signing key in update-signers (docs/UPDATES.md)."
