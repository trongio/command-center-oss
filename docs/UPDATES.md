# Updates

Command Center updates itself from this project's `main` branch. It is on unless you switch it off, and it
means this: **whoever can put a signed commit on `main` can run code on your computer as you, without
asking you each time.** If you would rather read changes first, switch it off and update by hand.

| | |
|---|---|
| Switch it off | Settings, Updates; or `just updates off`; or install with `--no-updates` |
| Update now | Settings, Updates, **Update now** (works with the switch off too) |
| By hand | `git pull` in the folder, then `just restart` |
| See what it did | Settings, Updates; or `just logs` |

## What happens

About 20 seconds after each start (and never on a timer later), in the background:

1. **Can this copy be updated?** Only when the folder is on `main`, no file git tracks was changed, and it
   has no commits of its own that the official branch lacks. Otherwise it says why in Settings and leaves
   everything alone. It never resets or throws away your changes.
2. **Look.** `git fetch` over HTTPS from the address in `src/update-source.ts`, nothing else. Your user-wide and
   machine-wide git settings are ignored (those in this copy's `.git/config` are not), redirects and other transports are refused. GitHub sees your IP address and that
   git asked for this repository; nothing about you or your sessions is sent. Offline, the running version
   just keeps running.
3. **Check the signature.** The newest commit must carry a good SSH signature by a key listed in
   `update-signers` **of the version you already run**. Unsigned, or signed by another key: not installed.
4. **Build it beside the running version** in `.update/`: packages with the frozen lockfile (from the npm
   registry), the page, then a trial start in demo mode with a config folder of its own. If any of that
   fails the running version stays, Settings says what went wrong, and that commit is not tried again by
   itself.
5. **Switch.** The service restarts and the new version is put in place before the server starts. It never
   restarts by itself while a plain shell is open in the page or a project is being created, and it stops
   trying ten minutes after the start: the next start, or Update now, takes it then.
6. **Stay or go back.** If the new version cannot be loaded, or does not stay up 15 seconds in two starts,
   the previous version comes back with the packages it was built with, and Settings says so.

Claude sessions are not children of the page's server in the sense that matters: the service stops only
its own process (`KillMode=process`), so sessions keep running and the page attaches to them again. A plain
shell (Run in a shell) does end when the server restarts; that is why open shells hold an update back.

Your settings, token and titles in `~/.config/command-center` are not part of an update. `update.json`
there holds what the updater remembers.

On Windows the supervisor starts the new version, the same way systemd does. The supervisor itself is replaced
when you sign in again. Without systemd (you start `bun src/server.ts` yourself), an update is prepared and then waits: it is used
the next time you start it.

**Not covered:** the service files in `~/.config/systemd/user`, the Electron version of the desktop app,
and the Android app. Settings tells you when a change touches one of them. The desktop app's own code and
the page it shows do update with the folder. The Android app is built by you on your computer: after
`cd android && ./gradlew assembleRelease` the phone offers the new build by itself.

## What the signature does and does not give you

It stops someone who takes over the GitHub account or repository, or sits on the network, from reaching
your computer: they do not have the signing key. It does not protect you from the maintainer, from a
stolen signing key, from a mistake in a signed commit, or from a bad npm package that a signed lockfile
pins. Only the newest commit is checked, because a commit's signature covers all of its contents and
history. The **first** install is not covered either: it trusts GitHub and HTTPS.

Someone who can push but not sign can still keep updates from you, by moving `main` back or putting an
unsigned commit on top. Settings then says "newer than the official version" or "not signed".


## For the maintainer

Before publishing:

1. `scripts/set-repo.sh https://github.com/<owner>/<repo>` writes the address into
   `src/update-source.ts`, `install.sh` and the docs.
2. Make a signing key with a passphrase, or better on a hardware key, and keep it off GitHub:
   `ssh-keygen -t ed25519-sk -C command-center-updates -f ~/.ssh/command-center-updates`
3. Put its public half in `update-signers`: `maintainer namespaces="git" sk-ssh-ed25519@openssh.com AAAA...`
   (or `ssh-ed25519 AAAA...`). A second key kept offline, listed from the start, saves you if the first one
   is lost: installs only accept keys they already know, so a lost only key means every user reinstalls.
4. In the clone you release from: `git config gpg.format ssh`,
   `git config user.signingkey ~/.ssh/command-center-updates.pub`, `git config commit.gpgsign true`.

Until 1 and 3 are done the updater contacts nothing and Settings says it is not set up.

Every push to `main` ships. Its newest commit has to be signed with that key, so merge on your machine:
`make release BRANCH=name` (or `PR=12`) shows what changed, runs the checks, makes one signed commit of it, makes
sure installs will accept the signature, and pushes. GitHub's merge button signs with GitHub's
key, which installs refuse. Forgetting is harmless: installs say "not signed" and wait.

Sign only what may run on everybody's computer. Installs check the signature, not the branch: somebody who
can push but not sign could point `main` at any signed commit that follows the installed one, also one you
pushed to another branch half finished.

To change keys: add the new one to `update-signers` in a commit signed with the old one, wait until
installs have taken it, then sign with the new one and remove the old.

GitHub settings that belong with this: two-factor sign-in on every account that can push; a ruleset on
`main` that blocks force pushes and deletion, requires signed commits, and applies to
administrators; private vulnerability reporting, Dependabot alerts and secret
scanning switched on. Force pushing `main` strands every install (they see a diverged branch and stop).

To take signatures out, set `requireSigned` to `false` in `src/update-source.ts`. Then anyone who gets
push access to `main` runs code on every install.
