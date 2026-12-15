# Known risks

What you take on when you run Command Center, said as plainly as we can, and what to do about each point.
How it defends itself is in [SECURITY.md](SECURITY.md). The last section says how to undo everything.

There is no warranty ([LICENSE](../LICENSE), sections 7 and 8), support is best effort, and the project is
not affiliated with Anthropic.

## Whoever can open the page can run commands as you

The sign-in link holds a token. With it, and a network path to the port, someone can open a shell, start
Claude without permission prompts, read every conversation and change the settings. There is one token, no
user accounts, no second factor and no log of who did what.

- By default it listens on 127.0.0.1 only. Leave it there if you can.
- Treat the link like a password: it stays in browser history and terminal scrollback. Do not paste it into
  chats or screenshots.
- New token: delete `~/.config/command-center/token`, run `just restart`, then `just hooks` and `just url`.
  Every browser and phone has to sign in again.
- Any program running as you can read the token file. Command Center does not protect you from software you
  already run as yourself, Claude sessions included.
- On a computer you share with other people, another user could wait on the port while Command Center is
  stopped (while it runs, it holds the port on 127.0.0.1 and [::1]) and collect what your browser sends to it, which includes the sign-in cookie. Do not run it on a
  machine whose other users you do not trust.

**Plain HTTP.** Traffic is not encrypted. On this computer that does not matter. Over Wi-Fi or a LAN,
anyone who can read the traffic gets the token and everything you see and type. Use a VPN (WireGuard,
Tailscale) for anything beyond your own cable, or put a TLS proxy you trust in front. Never forward the
port to the internet.

**Cookies ignore ports.** A browser sends the sign-in cookie for `192.168.1.20` to every server on that
address, whatever its port. If you open the page over the network, do not browse to other people's servers
on the same machine. On the computer itself the link uses a name of its own, like
`cc-1a2b3c4d5e6f7a8b.localhost`, different on every install, which keeps the cookie away from other things on
`localhost`. The name is made from the token, so a new token also means a new name. It is not a secret worth
the token, but do not publish it.

## Claude working without asking

Off unless you switch it on, in three separate places: for sessions (the switch in New session and
Settings, remembered per browser), for the main chat (Settings), and for the Claude app services
(`CC_RC_MODE=bypassPermissions`). On means `--dangerously-skip-permissions`: Claude edits and deletes files,
runs commands and uses the network as you, with no question. A web page, an issue, a README or an uploaded
file can contain text that talks Claude into something you did not want. There is no sandbox around it.

With prompts on, a session waits until you answer. Answer buttons only press a number after checking that
the screen still shows the question you saw, but the question itself is text from the session: read it.

Once you say yes to "Let Claude work in this folder?", that account works there without asking again, also
outside Command Center.

## Several sessions in one folder

Sessions work in the project folder itself. Two of them in one project can overwrite each other's edits and
commit each other's half-finished work, with no warning.

Claude Code on its own makes a background session move to a git worktree before its first edit. For the
sessions it starts, Command Center switches that off with a setting on the command line
(`worktree.bgIsolation: "none"`), valid for that one session; it writes no settings file. This also wins
over the same setting in your project. To get isolation back, switch on **Worktrees** for the project in
Settings (or `"rcSpawn": "worktree"` in `config.json`): background sessions then isolate themselves as Claude
Code intends and Claude app sessions get a worktree each. Their changes then live in
`.claude/worktrees/` on a branch of their own until you merge them, and Claude Code may remove old ones.

## Usage and cost

Each session uses your plan's limits, or money if you use an API key, whether or not you watch it. The main
chat, if you switch it on, is kept running and started again when it ends. Claude app services run all the
time but use nothing until a session starts in them. Switching the main chat off does not end the session
that is running: stop it from its menu or with `claude stop`.

## Several accounts, and Anthropic's terms

You can list more than one Claude login. Command Center always uses the one you chose for the project or
picked in the form. It has no "use whichever has room left" and will not switch for you.

What Anthropic's pages said on 15 December 2026, quoted so you can judge for yourself. This is not legal
advice, and the pages can change.

- [Claude Code, Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance): "Advertised
  usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent
  SDK." The page also says "The Claude Code binary must not be modified" and that developers may not "route
  requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users".
- [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) (effective 8 October 2025): "You may not
  share your Account login information, Anthropic API key, or Account credentials with anyone else." and
  "You also may not make your Account available to anyone else." They also restrict access "through automated
  or non-human means, whether through a bot, script, or otherwise", except with an API key or where
  Anthropic explicitly permits it.
- [Usage Policy](https://www.anthropic.com/legal/aup) (effective 8 December 2026) names, among what is not
  allowed, "create multiple accounts, to avoid detection", "Circumvent a ban through the use of a different
  account" and to "Intentionally bypass or interfere with capabilities, restrictions, or guardrails
  established within our products".

We found no sentence in those pages that allows or forbids one person having several accounts as such, or
that speaks of switching between them when a limit is reached. A personal and a work login are the case this
was built for. Using more accounts to get around limits is the case to be careful with. If you are unsure,
ask Anthropic or use one account. Letting somebody else use your page is letting them use your account.

Command Center starts the unmodified `claude` you installed and signed in to. It never handles the login.

## It depends on things Claude Code does not promise

It reads the text on Claude Code's screens, `claude agents --json`, conversation files and one flag in
`.claude.json`. None of these is a documented, stable interface. After a Claude Code update, questions may
not be recognised, History may be empty, or sessions may not start from the page until Command Center is
adapted. Sessions themselves are not affected: `claude agents` and `claude attach <id>` always work.

Tested with Claude Code **2.1.347**.

## What was tested, and what was not

| | |
|---|---|
| Tested | Ubuntu 24.04 in a container with systemd (installer, second run, uninstall, service; Claude Code installed but not signed in); one x86-64 desktop with Ubuntu; Chrome; the updater against a local repository (normal update, changed files, diverged branch, failed build, crash after the switch, offline, bad signature); answering, refusing and typing into a real Claude Code permission question |
| Built, checked by reading, not run on a device for this release | the Android app; the desktop app |
| Not tested | a signed-in Claude Code in a clean container; that a background session in a git project really skips the worktree with the setting passed on the command line (Claude Code documents it, we did not watch it); the updater against GitHub itself; other distributions; ARM; Firefox and Safari; screen readers |
| Experimental, never run on a real Windows PC | The Windows version: written without one, tried only as far as tests on Linux and Wine go ([WINDOWS.md](WINDOWS.md)) |
| Does not work | macOS |

## It updates itself

Covered in full in [UPDATES.md](UPDATES.md). In short: on by default, after each start it contacts GitHub
(and the npm registry when there is something new), and runs what it got as you. What stands between you
and a bad update is the maintainer's signing key and their care. A stolen key, a mistake in a signed commit
or a malicious npm package in the lockfile would reach every install that has updates on. If that is more
trust than you want to give, run `just updates off` and read `git log -p` before you pull.

The first install is not protected by that signature. `curl ... | bash` trusts GitHub, HTTPS and the
project's account at that moment; so does Bun's installer, if you let it run.

## Network contact

| What | When | With whom |
|---|---|---|
| Updater: `git fetch` | after each start, and Update now | the address in `src/update-source.ts` (GitHub) |
| Packages | first start, and each time an update is prepared (from Bun's cache when it can) | the npm registry |
| Electron | when you run `scripts/install-desktop.sh` | the npm registry and GitHub |
| Bun's installer | only if Bun is missing and you say yes | bun.sh and GitHub |
| `gh` | when you use GitHub Projects, or ask for a GitHub repository | GitHub, as you |
| New project templates | when you create one | npm, Packagist, GitHub |
| `claude` | whenever a session runs | Anthropic, by Claude Code itself |

There is no telemetry. The page loads nothing from other sites.

## What it reads and writes

Reads, besides its own files: conversation files under each account's `projects/`; `session-status/` and
`usage-limits.tsv`, which your status line writes; the trust flags in `.claude.json`; folder names under
your home folder when you browse or add folders; logos and `tasks/*.md` in your projects; `/proc` for the
processes of listed sessions. It does not open `.credentials.json`, keychains or API keys.

| Writes | When |
|---|---|
| `~/.config/command-center/` | always: settings, token, titles, hidden conversations, logos, uploads (kept a week), updater state |
| `settings.json` of each account | hooks and status line, after your yes in the installer or `just hooks`. A copy `settings.json.cc-backup-<time>` stays beside it |
| `.claude.json` of an account | one trust flag per folder, after your yes, or when New project makes the folder from a template. The state before is kept in `.claude.json.cc-backup` |
| `~/.config/systemd/user/` | `command-center.service`, `claude-rc@.service` |
| `~/.local/bin/` | `cc-rc`; with the desktop app also `command-center-open` |
| `session-status/`, `usage-limits.tsv` in an account's folder | by the status line script, while Claude Code runs |
| a new project's folder | when you create one: files, git, `CLAUDE.md` |
| Windows: the scheduled task "Command Center <number>", or a value of that name in your sign-in programs; `logs` and `run` in the config folder | at install, and while it runs |
| `.update/`, `node_modules/` and `web/dist/` in its own folder | first start and updates |
| `~/conductor` | when you switch the main chat on (another folder if you set one) |
| `~/.local/share/applications/`, `~/.local/share/icons/`, `~/.local/share/command-center-chrome` | with the desktop app: its menu entry, its icon, and a Chrome profile when Chrome is used instead of Electron. With `--desktop` also a copy on the desktop |

Claude Code itself rewrites `.claude.json` often. Command Center changes one flag and swaps the file in one
step, but a change Claude Code makes in the same few milliseconds can be lost.

Removing a project takes it off the list. It never deletes files.

## Session output, files and the clipboard

- **Files you add to a message are read by Claude.** A document, a log, a saved web page or the text in a
  picture can hold instructions meant for Claude, and with permission prompts off it may follow them. Only
  the name and size are checked. Files stay in `~/.config/command-center/uploads/`, readable to every
  session of yours, until the next upload after a week; delete sensitive ones yourself.
- What a session prints is not trusted. It is shown as text. A program in a terminal can set your clipboard
  within three seconds of your own click or key press there (Claude Code copies that way), so look at what
  you paste into a shell.
- Links in a terminal open in your browser when clicked. Read them first.
- Opening a file from a terminal starts your editor on it. Some editors run code from a project they open;
  that is between you and the editor.
- The deny list for folders (`~/.ssh`, `~/.gnupg`, `~/.claude*`, cloud tools, browsers, password stores and
  more) is a list. A secret you keep somewhere else under your home folder is not covered.

## The Android app

You build it yourself and install it outside Google Play. It is signed with the debug key on your computer,
so only builds from that computer update it; keep `~/.android/debug.keystore` private, because whoever has
it can make an update your phone accepts.

It asks for: network access, notifications, running in the background with a permanent notification, starting
with the phone, vibration, and installing packages (for its own updates, which Android confirms with you
each time). It asks for no camera, storage, contacts or location permission. It allows plain HTTP, because
the console speaks it. It keeps the token in its private storage, and shows project and session names in
notifications, also on the lock screen unless you tell Android otherwise. A lost unlocked phone is a lost
key: make a new token.

## The desktop app

A browser window around the page. It reads the token file to sign in. On Ubuntu 24.04 and later it runs
without Chromium's own sandbox unless you install the AppArmor profile (`--apparmor`). Its Electron version
changes only when you run `scripts/install-desktop.sh` again.

## The audit, and its limits

Before this release an AI agent (Claude) audited the code: the server, page, installer, updater, desktop and
Android apps, with separate agents looking for problems and checking each other's findings. It was not done
by an independent firm or a person, it looked at the source and at local tests only, and it can have missed
things.

It confirmed 15 problems, 10 of medium and 5 of low severity, and had 5 suspicions it could not prove. All were
fixed before this release, and most have a test that fails without the fix. The main ones:

- A quick answer could reach another question than the one you read, and a card could leave out part of a
  command. Answers are now bound to the exact screen, and what cannot be read for certain has to be answered in
  the terminal.
- On a computer shared with other users, another user could be sent the sign-in cookie. The page now has a host
  name of its own and holds its port on both local addresses.
- Pasted text could run by itself, an empty token file let anyone in, and a cloned project was trusted without
  asking.

Not tested: anything on a real Windows, the Android app on a phone, Firefox and Safari, a computer with two real user accounts, Claude Code
versions other than 2.1.347. What stays open by design is on this page: programs that run as you, plain HTTP, the
port while Command Center is stopped, and one signing key for updates. Someone who can push to the project but
not sign can hold updates back or make your computer download data it then refuses; there is no size limit on
that download.

## Windows

**The Windows version is experimental and has never been run on a real Windows PC.** Everything on this page counts
there too, and more can go wrong:

- The things that protect you were written for both systems, but on Windows they were only tested as rules, not on
  the real thing: the private folder, the refused folders, finding the right program, stopping the right process.
- Sessions that run in the background are Claude Code's own work. Whether they live on when Command Center restarts
  on Windows has not been seen.
- Stopping a session in a terminal window ends it at once, without a chance to tidy up.
- Antivirus programs and SmartScreen may complain: nothing here is signed by a company Windows knows.
- It starts through a scheduled task with your normal rights, and runs as long as you are signed in.

## Undo

`bash install.sh --uninstall` takes out the hooks, the status line, both services and the launchers, then asks
before deleting the program's folder. With `--yes` it does not ask, but a folder that may hold work of yours
is always kept. `just uninstall` does the same without any question and leaves the folder. Add `--config` to
delete `~/.config/command-center` as well. By hand:

1. `bun scripts/install-hooks.ts --remove` and `bun scripts/install-statusline.ts --remove`, or delete the
   entries with `127.0.0.1:8421` and `cc-statusline` from each account's `settings.json` (or put a
   `.cc-backup-` copy back).
2. `systemctl --user disable --now command-center`, and the same for each service that
   `systemctl --user list-units --all 'claude-rc@*'` shows. Delete the two unit files from
   `~/.config/systemd/user/`, then `systemctl --user daemon-reload`.
3. Delete `~/.local/bin/cc-rc`, and if present `~/.local/bin/command-center-open`,
   `~/.local/share/applications/command-center.desktop` and `~/.local/share/icons/command-center.svg`.
4. Trusted folders: in each account's `.claude.json`, set `hasTrustDialogAccepted` to `false` for folders you
   no longer want Claude in.
5. `sudo ufw status numbered` and `sudo ufw delete <number>` if you used `just firewall`;
   `/etc/apparmor.d/command-center-desktop` if you used `--apparmor`.
6. Sessions keep running: `claude agents`, then `claude stop <id>`.
7. Delete the program's folder, `~/.config/command-center`, and `session-status/`, `usage-limits.tsv` and the
   `.cc-backup` files in each account's folder. If they are there: `~/conductor`,
   `~/.local/share/command-center-chrome` and the copy on your desktop.
