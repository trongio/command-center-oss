<img src="docs/logo/command-center.svg" alt="" width="72">

# Command Center

![The projects page: the main chat on the left, two sessions waiting with their answers as buttons on the right](docs/images/home.png)

A self-hosted web console for Claude Code. One page shows every session on your machine, in every
project: what is working, what is waiting for you and with which question, and how much of your limits is
used. Open any background session in a live terminal in the browser, from your desk or from your phone.

It does this by running the official `claude` program and reading what it prints. No SDK, no proxy, no
patched client, no stored credentials.

> Command Center is an independent project for [Claude Code](https://code.claude.com/docs). It is not an
> Anthropic product and is not endorsed by or affiliated with Anthropic. It comes with no warranty and
> best-effort support.

## Before you install

Read this first; [docs/KNOWN-RISKS.md](docs/KNOWN-RISKS.md) has all of it, with what to do about each point.

- **It is a remote control for your computer.** Whoever opens the page with your sign-in link can start
  Claude, open a shell and run any command as you. It listens on this computer only until you change that.
  If you open it to your Wi-Fi or a VPN, the connection is plain HTTP: anyone who can read that network's
  traffic can take the link's key. Never put it on the internet.
- **It updates itself.** After each start it fetches the newest signed commit of this project, tests it
  and restarts into it, without asking. That runs our code on your computer. Switch it off with
  `--no-updates` when installing, in Settings, or with `just updates off`. [How it works](docs/UPDATES.md).
- **It changes Claude Code's settings, if you say yes:** hooks and a status line in `settings.json` (a copy
  of the file is kept), and the "this folder is trusted" mark when you let Claude work in a folder.
  `install.sh --uninstall` takes the hooks and the status line out again. The marks and the copies stay;
  [Undo](docs/KNOWN-RISKS.md#undo) says how to remove them.
- **Files you add to a message are read by Claude,** and a file can contain instructions meant for it.
- **It reads your Claude Code conversation files** to show history and what sessions are doing. They stay
  on your machine and go only to a signed-in page.
- **Claude asks before it edits or runs things,** unless your own Claude settings or the project's allow it.
  "Let Claude work without asking" is off until you switch it on. With it on, Claude can do anything you can, including by mistake or because a file told it to.
- **Sessions work in the project folder itself,** so two sessions in one project can overwrite each other's
  edits. Settings has a Worktrees switch per project that gives each session a copy of its own.
- **Sessions cost usage.** Every session, and the main chat if you switch it on, counts against your plan's
  limits or your API bill, also while you are not looking.
- **Several accounts are your responsibility.** You can show more than one Claude login. You always choose
  which one a session uses; nothing is picked by what is left. Check Anthropic's terms for your case
  ([what they say](docs/KNOWN-RISKS.md#several-accounts-and-anthropics-terms)).
- **A Claude Code update can break it.** It reads Claude Code's screens and files that are not a documented
  interface. Tested with Claude Code 2.1.347.
- **Made for Linux,** tested on Ubuntu 24.04 and one desktop running a newer Ubuntu. **The Windows version
  is experimental and has never been run on a real Windows PC** ([docs/WINDOWS.md](docs/WINDOWS.md)). macOS does
  not work.
- The security audit behind this release was done by an AI agent, not by an independent firm.

## Install

You need Linux, `git`, `jq`, `curl` and [Claude Code](https://code.claude.com/docs/en/setup), signed in
once. [Bun](https://bun.sh) 1.3.5 or newer runs it (tested on 1.3.14); the installer offers to install it.

```bash
curl -fsSL https://raw.githubusercontent.com/trongio/command-center-oss/main/install.sh | bash
```

It says what it will create, asks before each change, uses no `sudo`, and ends with the sign-in link.
Running it again is safe. Prefer to read it first:

```bash
curl -fsSLo install.sh https://raw.githubusercontent.com/trongio/command-center-oss/main/install.sh
less install.sh
bash install.sh
```

**Windows: experimental, never run on a real Windows PC.** Parts of it may not work, the protections included. Read
[docs/WINDOWS.md](docs/WINDOWS.md) first, and do not use it on a computer that matters.

```powershell
irm https://raw.githubusercontent.com/trongio/command-center-oss/main/install.ps1 | iex
```

| Option (Linux) | What it does |
|---|---|
| `--no-updates` | automatic updates off |
| `--no-hooks`, `--no-statusline` | leave Claude Code's settings alone |
| `--dir DIR` | install somewhere other than `~/command-center` |
| `--yes` | ask nothing |
| `--uninstall` | take it out again (`--config` deletes its settings too) |

By hand, the same thing is: clone this repository, `bun install --frozen-lockfile`,
`bash scripts/install-services.sh`, then optionally `bun scripts/install-hooks.ts` and
`bun scripts/install-statusline.ts`. Without systemd, run `bun src/server.ts` and keep it running, then
`bash scripts/url.sh` for the link.

Then press **Add a folder**, pick a project, and press **New terminal** in it.

## What it does

- **Projects.** Every project with what is running in it. **New terminal** starts a Claude Code session
  there and opens it; **With a task** asks what to do first. **Add a folder** makes a project of any folder
  under your home folder, or of several repositories at once.
- **Waiting for you.** A session that asks something comes first, with its question as the heading and its
  choices as buttons. A click presses that number in the session, after checking the screen still shows
  that exact question.
- **Live terminals.** Every Claude Code key works, files can be pasted, dropped or picked, and commands, paths and links
  in the output can be copied, run or opened. The Terminals view puts several side by side.

  ![Four sessions side by side in the Terminals view](docs/images/terminals.png)

- **What a session is doing.** The current step, its agents and its to-do list, in words.
- **Usage.** How much of each limit your accounts have is used, from your own status line, and an estimate of
  when it runs out at the pace you are going.
- **History.** Every past conversation, with search, a reader and Continue.
- **Main chat** (off by default). One long-lived session that is always one click away.
- **Tasks.** Cards from each project's `tasks/*.md` and items of your GitHub Projects (through `gh`).
- **Claude app.** A switch per project keeps Claude Code's Remote Control running, so you can start
  sessions there from claude.ai/code and the Claude app.
- **New project** sets up a folder with a template, git and, if you ask, a private GitHub repository.

<p>
<img src="docs/images/phone-home.png" alt="Phone: two sessions waiting, with answer buttons" width="240">
<img src="docs/images/phone-chat.png" alt="Phone: the main chat" width="240">
<img src="docs/images/settings.png" alt="Settings: accounts, projects, main chat and updates" width="430">
</p>

## On your phone

It answers on this computer only until you open it up, and then over plain HTTP. Do this only on a network
you trust (your home Wi-Fi, or a VPN that ends at home), and never forward the port to the internet.

1. In `~/.config/command-center/config.json` set `"bind": "0.0.0.0"`, add your network to `allowedNets`
   (for example `"192.168.1.0/24"`) and the address you will type to `allowedHosts` (for example
   `"192.168.1.20:8420"`).
2. `just restart`, and `just firewall` if you use ufw.
3. `just phone` prints a link. Open it on the phone once. It holds the key to your computer.

**Android app.** `android/` is a small app around the same page with notifications when a session waits.
There is no download: you build it (`cd android && ./gradlew assembleRelease`, needs the Android SDK and
Java 17 or newer) and install `app/build/outputs/apk/release/app-release.apk` with `adb install`, or open
`/api/mobile/apk` in the phone's signed-in browser. After that it offers newer builds from your computer.

**Desktop app.** `bash scripts/install-desktop.sh` installs an Electron window, in which Ctrl+W, Ctrl+T and
Ctrl+N reach Claude Code instead of the browser. On Ubuntu 24.04 and later add `--apparmor` (asks for sudo)
or it runs without Chromium's own sandbox.

## Everyday commands

[`just`](https://just.systems) is optional; each recipe is a line in the `justfile`.

| Command | What it does |
|---|---|
| `just url` | sign-in link for a browser on this computer |
| `just phone` | sign-in link with this machine's network address |
| `just restart`, `just logs` | restart the service; its last log lines |
| `just updates on`, `just updates off` | automatic updates |
| `just hooks` | hooks for accounts added later |
| `just rc` | state of the Claude app (Remote Control) services |
| `just desktop` | the desktop app |
| `just demo`, `just demo-url` | try it with sample data, without Claude Code |
| `just uninstall` | take out hooks, services and launchers |

## Configuration

`~/.config/command-center/config.json`. Settings on the page edits accounts, projects, the main chat and
updates; edit the rest by hand and run `just restart`.

| Key | Default | Meaning |
|---|---|---|
| `port`, `hookPort` | `8420`, `8421` | the page; the hook listener, always on 127.0.0.1 |
| `bind` | `127.0.0.1` | where the page listens. `0.0.0.0` is every network, filtered by `allowedNets` |
| `allowedNets` | `["127.0.0.0/8"]` | IPv4 networks that may connect |
| `allowedHosts` | `[]` | extra addresses (`host:port`) the page answers to |
| `reposRoot` | `~/code` | where New project creates folders |
| `accounts[]` | one, your normal login | `{id, label, configDir, color}`; `configDir: null` is the normal login |
| `repos[]` | `[]` | projects: `{name, path, account, remoteControl, rcSpawn?, color?, tint?, logo?}`; `rcSpawn: "worktree"` gives each session a git worktree |
| `conductor` | off | main chat: `{enabled, account, dir, bypass}` |
| `chats` | | `{repo, starters}`: add a `repos` entry named `general` to get a place for chats that belong to no project |
| `githubProjects[]` | `[]` | `{owner, number, label}`, shown under Tasks |
| `hub` | `null` | `{owner, project, repo}` for the `bin/hub` command |
| `updates` | on | `{enabled}` |
| `androidApk` | | path of the app build offered to phones, when not the one in `android/` |

Remote Control services read `CC_RC_MODE` (default `default`: Claude asks first; `bypassPermissions` skips
that), `CC_RC_SPAWN` and `CC_RC_CAPACITY` from their environment
(`systemctl --user edit claude-rc@<project>`).

A second account is a second Claude Code config folder: sign in once with
`CLAUDE_CONFIG_DIR=~/.claude-work claude`, then add it in Settings and run `just hooks`. Leave
`CLAUDE_CONFIG_DIR` unset for the normal login; pointing it at `~/.claude` makes Claude Code start signed
out.

## More

- [docs/KNOWN-RISKS.md](docs/KNOWN-RISKS.md): what can go wrong, and how to undo everything
- [docs/SECURITY.md](docs/SECURITY.md): what it protects against and how
- [docs/UPDATES.md](docs/UPDATES.md): the updater, for users and for the maintainer
- [docs/STATUSLINE.md](docs/STATUSLINE.md): usage and per-session numbers from your status line
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how it works, with every endpoint
- [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) to report a problem privately

It reads the task cards that [claude-workflow](https://github.com/trongio/claude-workflow) writes, and works
without it.

## Contributors

[trongio](https://github.com/trongio), [babutsa](https://github.com/babutsa)

## License

[Apache License 2.0](LICENSE). Third-party notices are in [NOTICE](NOTICE). The icons are
[Font Awesome Free](https://fontawesome.com/license/free). "Claude" and "Claude Code" are trademarks of
Anthropic; this project is not affiliated with Anthropic.
