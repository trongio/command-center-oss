# Architecture

Command Center is one Bun process with two HTTP listeners (Hono apps), a
React page built with Vite, a few shell launchers and two systemd user unit
files. What protects it is in [SECURITY.md](SECURITY.md), how it updates
itself in [UPDATES.md](UPDATES.md).

## Layout

| Path | Role |
|---|---|
| `src/server.ts` | entry point and bootstrap: finishes or makes a version switch, runs `bun install` when `package.json` or `bun.lock` changed, rebuilds `web/dist/` when the page sources changed, then replaces itself with `src/run.ts` |
| `src/run.ts` | loads `src/main.ts`; when a version just switched to cannot be loaded, goes back to the one before it |
| `src/main.ts` | starts the refresh and preview loops, the web listener, the hook listener and the updater |
| `src/app.ts` | the Hono app: mounts the API, `/events`, the two WebSockets and the page; exports `ApiType` for the page's typed client |
| `src/security.ts` | `SAFE_ID`, the token and the hook secret, the source, Host and Origin checks, the `guard()` middleware, `secureHeaders()`, `LOCAL_NAME` |
| `src/validate.ts`, `src/http.ts` | Zod validator helper that answers 400 `{error}`; `fail()`, account lookup that answers 400, the demo answer |
| `src/config.ts` | config types and defaults, load and atomic save of `config.json`, the auth token, `hookToken()`, account lookup, `accountHome()` |
| `src/state.ts` | live state, refresh loop, SSE clients, hook event buffer, the stopping flag, requests in flight, `DEMO` |
| `src/types.ts` | shapes shared with the page (`State`, `Session`, `Tasks`, ...) |
| `src/claude.ts` | runs the `claude` binary as an account (`envFor()`, `run()`), lists sessions, reads `usage-limits.tsv`; `chosenAccount()`, `repoAt()`, `isolationArgs()` and `bgArgs()`, the argv of every background start |
| `src/routes/sessions.ts` | new session or terminal, continue, stop, respawn, rm, logs, previews, quick reply, text input, titles, pictures |
| `src/procs.ts`, `src/end.ts` | ending a session by its process: what `/proc` says about a PID, the checks before a signal, stop and force |
| `src/conductor.ts`, `src/routes/conductor.ts` | keeps the main chat session running while it is switched on; its status, settings and restart |
| `src/preview.ts` | session previews: scheduler, cache, `preview` SSE events |
| `src/screen.ts` | terminal screen model: turns `claude logs` output into rows of text and colour |
| `src/prompt.ts` | reads a screen: meaningful rows, the question and its numbered choices (shared with the page) |
| `src/reply.ts` | writes keys into a session through a short-lived `claude attach` PTY |
| `src/statusline.ts` | reads the per-session status snapshots a status line script writes |
| `src/activity.ts`, `src/routes/activity.ts` | what a session is doing: reads the end of its conversation file and of its agents' files, and the three `activity` routes |
| `src/history.ts`, `src/routes/history.ts` | past conversations of every account: the list, the reader, continue, rename and hide |
| `src/history-store.ts` | what Command Center remembers itself: hidden conversations and recent folders (`history.json`) |
| `src/folders.ts`, `src/routes/folders.ts` | folders under the home folder: the path rules (`safeFolder()`), the folder list, the trust check, `projectName()`, `findRepos()`; a terminal in any folder, folders as projects |
| `src/routes/config.ts` | accounts and projects (Settings), project logos, opening a file in the editor |
| `src/services.ts`, `src/routes/hosts.ts` | Remote Control hosts through `systemctl --user` and `journalctl --user` on `claude-rc@<project>.service` |
| `src/projects.ts`, `src/project-rules.ts`, `src/routes/projects.ts` | New project: the create job, the rules shared with the page (names, links, templates), and its routes |
| `src/routes/attach.ts`, `src/termsize.ts` | the attach WebSocket: `claude attach` on a PTY; which client sets a session's size |
| `src/routes/shell.ts` | the shell WebSocket: `bash -l` on a PTY in a project's folder |
| `src/logos.ts` | project logos: the uploaded file, the configured one, or a common logo file found in the project |
| `src/titles.ts` | titles given to sessions in Command Center (`titles.json`) |
| `src/uploads.ts`, `src/upload-rules.ts` | files added to a message (`uploads/`, removed after a week): streaming, limits, names |
| `src/usage-history.ts` | readings of each limit over time, and when it runs out at the current pace |
| `src/tasks.ts` | markdown cards from `<project>/tasks/*.md`, GitHub Project items through `gh project item-list` (60 s cache) |
| `src/update-source.ts`, `update-signers` | where updates come from, and the keys that may sign them |
| `src/update-core.ts`, `src/update-boot.ts`, `src/update.ts`, `src/routes/updates.ts` | the updater: check, build beside, switch and go back; the step before each launch; the part that runs with the server; its routes |
| `src/mobile-app.ts`, `src/routes/mobile.ts` | the Android app's self-update: which APK this server has, its version, and the file |
| `src/routes/pages.ts` | `/` with the token login redirect, and the built assets |
| `src/hooks.ts` | hook receiver app (127.0.0.1 only) |
| `src/demo.ts`, `src/demo-activity.ts`, `src/demo-history.ts` | sample data for `COMMAND_CENTER_DEMO=1` |
| `web/index.html`, `web/public/`, `web/src/` | the page: React 19, Tailwind CSS 4, xterm.js; `App.tsx` is the shell, `views/` the sections and sheets, `components/` the parts they share, `lib/` the API client, SSE, router, prefs and pure logic |
| `web/src/icon-names.ts` | the Font Awesome Free icons the page uses; a test checks each one is in the npm package |
| `vite.config.ts` | builds `web/` into `web/dist/` |
| `desktop/` | Electron desktop window (`main.cjs`, `preload.cjs`, icon); its own `package.json`, so the server never installs Electron |
| `android/` | the Android app |
| `docs/logo/` | the logo (`command-center.svg`, white `command-center-mono.svg`) |
| `bin/cc-rc` | Remote Control launcher for one project; takes its account from the config and execs `claude remote-control` |
| `bin/cc-statusline` | a status line for Claude Code that also writes the usage and per-session files the page reads |
| `bin/command-center-desktop` | starts the desktop window (`--wall` for the wall view) |
| `bin/hub` | CLI for an optional cross-project GitHub Project queue |
| `install.sh` | installer: checks the programs needed, clones, asks before it changes Claude Code's settings, starts the service; `--uninstall` |
| `scripts/install-services.sh` | links `cc-rc` into `~/.local/bin`, installs both units, starts the web service |
| `scripts/install-hooks.ts`, `scripts/install-statusline.ts` | add or remove (`--remove`) the hooks and the status line in each account's `settings.json` |
| `scripts/claude-settings.ts` | how those two change a `settings.json`: read, change, keep a copy, replace with a rename |
| `scripts/uninstall.sh` | takes out hooks, status line, services, launchers and the menu entry (`--config`: the config dir too) |
| `scripts/updates.sh` | says whether automatic updates are on, and switches them |
| `scripts/set-repo.sh` | for the maintainer: writes the public repository's address everywhere it is needed |
| `scripts/url.sh` | prints the login link |
| `scripts/firewall.sh` | adds ufw rules for each non-loopback network in `allowedNets` |
| `scripts/install-desktop.sh` | installs Electron, the icon, a menu entry and `~/.local/bin/command-center-open` |
| `scripts/layout-check.mjs` | checks the home screen's order and widths in demo mode with Playwright, which is not a dependency |
| `systemd/command-center.service` | the web service (user unit) |
| `systemd/claude-rc@.service` | template unit, one instance per project with Remote Control on |
| `justfile` | everyday commands |

Tests sit beside what they test (`*.test.ts`, `*.test.tsx`). Most cover pure functions; these go further:
`src/server.test.ts` runs the server in demo mode and checks who gets in and what every answer
carries; `src/add-folder.test.ts` runs the real server with a home folder of its own and a stand-in
for `claude`; `src/start.test.ts` checks the argv sessions start with; `src/update.test.ts` runs the
updater against a git repository on disk.

## Processes

```mermaid
flowchart TB
  subgraph bun[bun src/server.ts, then src/run.ts]
    W[Web listener<br/>bind:port]
    K[Hook listener<br/>127.0.0.1:hookPort]
    R[refresh loop, every 3 s]
    P[preview loop, every 1 s, at most 2 at once]
    ST[(in-memory state<br/>+ last 200 hook events)]
  end
  R -->|"claude agents --json --all, per account"| CL[claude child processes]
  P -->|"claude logs id"| CL
  P --> ST
  R -->|"systemctl --user is-active"| SD[systemd user manager]
  R -->|read| UF[(usage-limits.tsv,<br/>session-status/)]
  R --> ST
  K --> ST
  ST -->|SSE on change| W
  W -->|"claude --bg / --bg --resume / logs / stop / respawn / rm"| CL
  W -->|"claude attach over a PTY"| CL
  W -->|"enable, disable, restart"| SD
  SD --> RC[claude-rc@project: cc-rc, then claude remote-control]
```

### Startup

1. `src/server.ts` runs `src/update-boot.ts` as a process of its own (not in demo mode): it finishes,
   undoes or makes a switch to another version.
2. It hashes `package.json` and `bun.lock`; if the hash differs from `node_modules/.cc-deps` it runs
   `bun install --frozen-lockfile`.
3. It hashes the page sources (`web/index.html`, `web/src`, `web/public`, `vite.config.ts`,
   `package.json`, `bun.lock`); if the hash differs from `web/dist/.cc-build` it runs `vite build`
   with Bun. A failed install or build stops the process, and systemd retries.
4. It replaces itself with `bun src/run.ts` (`process.execve`, same PID), so packages installed a
   moment ago are found. Where `execve` is missing it imports `src/run.ts` instead.
5. `src/run.ts` imports `src/main.ts`. If that fails it runs `src/update-boot.ts --failed`, which
   goes back to the version before the last switch, unless the port was taken, and exits.
6. The config dir is created with mode 0700, `<config dir>/token` (24 random bytes, hex, 0600) and
   `config.json` (defaults, 0600) if they do not exist. `loadConfig()` merges the file over the
   defaults.
7. The loops start, then both listeners, then the updater.

`bind` and `hookPort` are read once at startup; everything else is read from the cached config on
each request, and Settings writes go through `saveConfig()` (write to a temp file, then rename). A
`config.json` changed by hand, the port included, needs a restart.

### Configuration

`config.json` in the config dir (`~/.config/command-center`, or `COMMAND_CENTER_DIR`). Defaults:

| Key | Default |
|---|---|
| `port`, `hookPort` | 8420, 8421 |
| `bind`, `allowedNets`, `allowedHosts` | `127.0.0.1`, `["127.0.0.0/8"]`, `[]`: this computer only |
| `reposRoot` | `~/code`: where New project makes folders; a project added with Add a folder can be anywhere under the home folder |
| `accounts` | one, `main`, with `configDir: null` (the normal Claude login) |
| `repos` | none. Each is `{name, path, account, remoteControl, rcSpawn?, color?, tint?, logo?}` |
| `conductor` | `{enabled: false, account: null, dir: "~/conductor", bypass: false}`: the main chat |
| `chats` | `{repo: "general", starters: [...]}` |
| `updates` | `{enabled: true}` |
| `githubProjects`, `hub` | none |
| `androidApk` | unset: the release build under `android/` |

### Refresh loop

Every 3 seconds, and shortly after any action or hook event:

- `listSessions()` runs `claude agents --json --all` for every account in
  parallel. A non-zero exit or unparseable output becomes a per-account error
  shown on the page; the other accounts still show. How each session runs
  (background, Remote Control, a terminal window) is read from `/proc`.
- A session `needsYou` when its status is `waiting`, or its state is
  `blocked`, its status is not `idle` and it either has a live pid or started
  less than 3 days ago. A blocked session that is idle is a terminal nobody has
  typed in yet; an old one without a process is a leftover.
- `rcStatus()` asks systemd whether each project's unit is active.
- `readUsage()` reads each account's `usage-limits.tsv` (see Usage).
- `readStatusLine()` reads `<account dir>/session-status/<session id>.json`
  for each listed session ([STATUSLINE.md](STATUSLINE.md)) and attaches it as `line`.
- `ensureConductor()` checks the main chat session, when it is on.

The new state is compared, as text and without its timestamp, with what was
last sent, and pushed to every SSE client only if it changed. In demo mode the
loop serves `demoState()` instead and never runs a command.

### Running claude as an account

`envFor(account)` copies the server's environment, drops `CLAUDECODE`,
`CLAUDE_CONFIG_DIR` and every `CLAUDE_CODE_*` and `COMMAND_CENTER_*` variable,
sets `CLAUDE_CONFIG_DIR` only for non-default accounts, and puts `~/.local/bin`
first on `PATH`. `run()` spawns `claude <args>` with stdin closed and a
timeout (20 s by default, 60 s for `--bg`). `bin/cc-rc` follows the same rule
in shell: `unset CLAUDE_CONFIG_DIR CLAUDECODE`, then export it only when the
account has a dir.

**Which account.** The one the request names, or the project's own. `chosenAccount()` fills it in
only when there is a single account; with several and none chosen the answer is "Choose an account."
Usage never decides.

### Starting a session

Every background start (New session, Continue, History, a terminal in a folder, the main chat) takes
its argv from `bgArgs()`:

```
claude --bg [--resume <session id>] [--name <name>] [--dangerously-skip-permissions] [--settings <json>] [prompt]
```

- **Permission prompts stay on.** `--dangerously-skip-permissions` is there only when the request says
  `bypass: true`. The page sends that when "Let Claude work without asking" is on (`cc.bypass`, off
  until switched on, per browser).
- **Sessions work in the project folder itself.** Claude Code moves a background session into a git
  worktree before its first edit unless `worktree.bgIsolation` is `none`, so the server passes
  `--settings {"worktree":{"bgIsolation":"none"}}` for that one session and writes no settings file.
  A project with Worktrees on in Settings (`rcSpawn: "worktree"`) starts without it. `repoAt()` finds
  the project a folder belongs to.
- **A prompt is one argument.** One that starts with a dash gets a space in front, so it is never read
  as an option.

Remote Control sessions are started by `claude remote-control` in `bin/cc-rc`, not by the server:
`--spawn same-dir` (or `worktree` by the same switch) and `--permission-mode default` unless
`CC_RC_MODE` is set for the unit. A project has Remote Control only when you switched it on.

### Session previews

`src/preview.ts` keeps the last 24 rows of each live background session's
terminal. Once a second it looks at the session list and reads the sessions
that are due with `claude logs <id>`:

- Only while at least one page is connected to `/events`.
- Only background sessions with a live process. Ended sessions are never read.
- At most two `claude logs` processes at once; waiting sessions go first.
- Working sessions every 3 s, waiting ones every 4 s, idle ones every 30 s.
  A screen that did not change stretches the gap by half each time, up to
  9 s, 20 s and 2 min. A failed read backs off to once a minute.

`claude logs` prints one screen with cursor positioning and 24-bit colour.
`renderScreen()` in `src/screen.ts` replays the last 64 KB on a small screen
model (cursor moves, erases, carriage returns) and returns rows that contain
printable text and `ESC [ 0 ; ... m` colour sequences and nothing else: OSC,
DCS, mode switches and control bytes are consumed. Rows are capped at 240
columns and the whole preview at 16 KB (colour is dropped first). A changed
preview is pushed as a `preview` SSE event; a new client gets all of them in
one `previews` event.

`src/prompt.ts` reads those rows: it drops the logo, rules, key hints and
Claude Code's input box with the status line under it, and finds a question
with choices numbered from 1 (only when no input box is on screen and one
choice carries the cursor mark). The page uses it for the preview rows, the
question and the answer buttons; the server uses the same code to check a
quick reply.

### What a session is doing

Claude Code writes every session down as it goes, whether it runs here or in a terminal window:
`<account dir>/projects/<folder>/<session id>.jsonl`, one JSON object per line, and one file per
agent in `<session id>/subagents/agent-<id>.jsonl` with a small `agent-<id>.meta.json` beside it.
`src/activity.ts` turns the end of those files into plain words:

- **Now**: the last tool call that has no result yet ("Running: bun test src/checkout", "Editing
  src/x.ts"), "Thinking" between steps, "Waiting for you: ..." for an open question or a step it
  wants allowed, and "Idle" after a turn.
- Your last message and the first line of the last thing Claude said.
- **Agents**: up to 16, the working ones first, then those that ended in the last 30 minutes, with
  done, failed or stopped, who started each one, and for the newest eight working ones their own
  current step.
- The to-do list, the last 15 steps, and marks where Claude Code tidied up its memory or carried on
  from an earlier conversation.

The files can reach hundreds of megabytes, so the rules are fixed: only the last 1 MB of a session's
file and the last 192 KB of an agent's file are read (the first 64 KB of an agent's file for its
task, when its sheet is open); the first line of a read that starts mid-file is dropped; lines that
only record a request are skipped by their first bytes; a line over 300,000 characters is not
parsed, only its tool ids are picked out. At most four files are open at once. A file is read again
only when its size or modification time changed.

The file is found from the listed session alone: the account's dir, the session's folder with every
character outside `A-Z a-z 0-9` turned into a dash, and its session id. A session started somewhere
else (a worktree) is found by looking for `<session id>.jsonl` in each project folder, and the
answer is remembered. Nothing the page sends becomes part of a path. Every string that goes to the
page is stripped of control characters and cut short.

The page asks only for sessions it is showing (`web/src/lib/activity.ts`): every 2.5 s, up to 24
sessions in a request, none while the tab is hidden or a card is scrolled away.
`components/Activity.tsx` shows it as a "Now" line on cards, a panel (a sheet on a phone), a column
beside an open terminal from 1280 px, a thin strip under a terminal's bar while the session has
agents or a to-do list, and a read-only sheet for one agent. There is no "stop this agent": Claude
Code has a command to stop a session, not one of its agents.

### Writing into a session without a terminal

`src/reply.ts` runs `claude attach <id>` on a PTY, waits until the attached
screen has drawn and been quiet for 400 ms (6 s at most), writes its keys with
250 ms between chunks, and closes the PTY, which detaches. One writer per
session at a time. Three routes use it:

- `POST /api/sessions/:acct/:id/reply` `{key, question, label, screen}` presses one
  digit. `screen` is the whole screen the answer was given on, as `screenKey()` in `src/prompt.ts`
  writes it (words only, so a new width does not matter). Before attaching the server reads the screen
  again and refuses with 409 unless it says the same; right before the key it reads once more and
  compares the dialog, the command or file it is about included. A dialog whose top is not on the
  screen can only be answered in the terminal.
- `POST /api/sessions/:acct/:id/reply-text` `{key, question, label, screen, text}` answers in your own
  words: only when the choice on that key is "Type something" or "No, and tell Claude what to do
  differently", it presses the digit, types the text (one line) and presses Enter. Same two
  checks, same 409.
- `POST /api/sessions/:acct/:id/input` `{text, submit?}` types text into the
  input box as a bracketed paste, so line breaks stay inside one message, and
  presses Enter unless `submit` is false. Text is 1 to 8,000 characters with
  no control characters other than tab and line breaks. The session must be
  a listed background session with a live process, and not be showing a question
  (409 otherwise): Enter would pick the highlighted choice. This is also the route for
  your own scripts: call it with `Authorization: Bearer <token>`.

### Stopping a session

`src/end.ts` lists the account again, so nothing cached decides. A background session gets
`claude stop <id>`; one in a terminal window or started by Remote Control gets SIGTERM on its own
PID; `force` sends SIGKILL, and the page offers it only after a stop did not end the session. Right
before a signal `src/procs.ts` checks the PID against `/proc`: yours, the Claude binary, the same
start time, not a Remote Control host, not Command Center or one of its parents. The main chat is
never stopped from here while it is switched on.

### Windows

`src/platform.ts` holds what differs. There is no systemd, so a scheduled task starts `src/win/supervisor.ts` at
sign-in. It runs `src/server.ts` and one `claude remote-control` per project whose switch is on in the config,
starts what ends again (2 s, 4 s, up to 5 minutes), and writes `logs/*.log`. It writes `run/status.json` every two
seconds and takes requests as files, `run/<what>.ask` (`stop`, `server`, `rc-<project>`); `src/services.ts` and
`scripts/win.ts` write them. It ends the server by closing its stdin (`COMMAND_CENTER_PARENT_PIPE`), so terminals on
the page reconnect instead of ending. [WINDOWS.md](WINDOWS.md) has the rest.

### The main chat

Off until it is switched on in Settings, because it counts against an account's limits whenever it
works. It is a background session named `conductor` whose folder is `conductor.dir`. After every
refresh in which every account listed its sessions, `ensureConductor()` looks for it on any account
(the newest wins). If it is listed without a process it tries `claude respawn <id>`, then resuming
its conversation, then a fresh start. If none is listed it creates the folder if missing and starts
one with no prompt, as `conductor.account` or the only account there is. It asks for permission like
any session unless `conductor.bypass` is on. At most one attempt a minute. Switching it off does not
stop one that is running. The state carries
`conductor: {enabled, account, id, status, error, wants}`; a failed start (for example an untrusted
folder) shows its message in the panel with a Start button.

### Live terminal

`/ws/attach?acct=<id>&id=<session>` upgrades after the same checks as the
REST API (`guard()`, then Zod on the query). Once the page sends its first
size (or after 600 ms) the server spawns `claude attach <id>` with Bun's built-in
PTY (`Bun.spawn({ terminal })`), sends PTY output to the
browser as binary frames, and writes browser input to the PTY. Text frames
carry `{type: "input"}` and `{type: "resize", cols, rows, claim?}` (capped at 400x200),
validated with Zod; anything else is ignored. When the
socket closes, the PTY is closed and the attach process killed, which
detaches; the session itself keeps running. In demo mode nothing is spawned:
the socket plays a short transcript drawn for the session's width.

A session has one size, shared by every page attached to it (desktop tiles,
the phone). `src/termsize.ts` gives it to the device in use: one owner per
session; a resize with `claim: true` makes its client the owner and applies its
size, nudging the PTY one row and back when it already has that size so
Claude Code redraws; other clients' resizes are kept, not applied; when the
owner leaves, the latest claimer takes over. The server tells each page
`{type: "owner", owner}`. The page (`web/src/lib/termsize.ts`, `components/Terminal.tsx`)
claims when its window gains focus or is shown, on reconnect, and when a
tile is clicked or typed into while another client owns it. Clients the server
does not see (a real terminal, the Claude app) are not part of the rule.

An `{type: "exit"}` frame means the attach ended on the server (the session finished, or you
detached from inside it); the page then stops and offers Reopen. A socket that closes without
one is a dropped connection, and the page reconnects. When the server is told to stop it marks
itself stopping first, so an attach that dies with it never sends `exit`.

`/ws/shell?repo=<project>` is a plain `bash -l` in that project's folder, for running a command
without Claude. It ends when its socket closes.

### Restarts

`systemd/command-center.service` has `KillMode=process`: a stop or restart ends only the
server. Claude Code starts its background daemon from the first `claude` command that needs
one, so the daemon, the main chat and every session started from the page run in the service's
control group, and systemd's default (kill the whole group) would end them all. After a restart the
page and the Android app reconnect by themselves. Plain shells end with the server.

The unit sets `COMMAND_CENTER_SUPERVISED=1`, which tells the server that stopping is a restart.
Without it (no systemd) the updater prepares a version and waits for you to start the server again.

### Updates

[UPDATES.md](UPDATES.md) says what it does and what it trusts. In the code:

- `src/update-source.ts` holds the address, the branch, the allowed transport and whether a signature
  is needed. Nothing in the config, the page or the environment can change them. Until the address
  and a key are filled in, the updater contacts nothing.
- `src/update-core.ts` has the steps, with only builtins imported: `check()` fetches and looks at the
  signature, `stage()` builds the commit in `.update/` and starts it there in demo mode with a config
  dir of its own, `apply()` fast-forwards and moves `node_modules` and `web/dist` in, `rollback()`
  goes back, `confirm()` keeps it.
- `src/update-boot.ts` runs before every launch; `--check` is the same look as a process of its own,
  so git waiting on the network never holds up a terminal.
- `src/update.ts` looks once, 20 s after a launch, and restarts only while no plain shell is open, no
  project is being created and no writing request is in flight, within ten minutes of the launch. A
  new version counts as good after 15 s; one that does not stay up in two launches is undone.

### Project logos

`logoFor()` in `src/logos.ts` picks one image file per project, in this order: the uploaded file
(`<config dir>/logos/<project>.png|svg|webp|jpg`, from Settings or New project), the project's `logo`
path from `config.json` (relative to the project), then the first common logo or icon file found in
it (a square mark wins over a wordmark). The file must be a PNG, SVG, WebP, JPEG or ICO of at most
512 KB whose real path, links resolved, sits inside the project or the logos folder. The answer is
cached for five minutes. The state carries `logos: {project: version}`; a project without one keeps
its two-letter tile.

### Chats

Chats are sessions started in one configured entry, the chats folder (`chats.repo` in
`config.json`, `general` by default; add that entry to `repos` by hand, pointing at the folder you
want). The server marks it `chat: true` in the state. The page lists its sessions under Chats and
leaves it out of Projects, Settings and Remote Control, and counts only sessions whose folder is
exactly that folder. `chats.starters` fill in the New chat box; the session starts only when the
message is sent. A chat with no title is named after the first message seen on its screen
(`POST .../title` with `auto`).

### History

`src/history.ts` lists every conversation Claude Code has kept, running or not: each
`<account dir>/projects/<folder>/<session id>.jsonl` of every account. It is under the live chats
once a chats folder is set, behind History on each project card, and in the palette.

- **Finding the files** opens nothing: one `readdir` per folder and one `lstat` per file. Folders
  and files that are links are left out.
- **One row** costs at most two reads: the last 256 KB (Claude Code's own titles, the last message
  each way, the time, the message count) and, when the file is larger than that, the first 64 KB
  (the folder and the first thing you wrote). Rows are remembered until the file's size or
  modification time changes. Nothing is written to disk.
- **Title**: the one given here (`titles.json`), else Claude Code's own, else your first message
  cleaned and cut at 80 characters.
- **Message count** is Claude Code's own; a large file without one is estimated ("about").
- **The folder** is the `cwd` the file names, believed only when it turns into the name of the
  folder the file sits in. It decides Home, a project or Other folders.
- **Automated runs** stay out unless "Show automated runs" is on: `claude -p`, the SDK, and
  everything filed under a temp dir, of which only the newest 300 are read.
- **Search** looks in the title, the first and last message, the folder and the id of the rows. It
  never opens a file.
- **Read** pages backwards through the file 384 KB at a time: your messages, Claude's answers, and
  tool calls as one-line steps. Tool results and thinking are left out. A message is cut at 6,000
  characters.
- **Continue** resumes the conversation in a background session, in its own folder and as its
  account. One that is already open in a background session opens that. A folder that is no project
  has to pass the folder rules, and the home folder itself is refused.
- **Rename** stores a title in `titles.json`; **Hide** adds the conversation to `history.json`.
  Neither touches the conversation file.

### Folders and projects

Every folder the page names goes through `safeFolder()` in `src/folders.ts`: links resolved, inside
the home folder, and not one of the places that hold sign-ins and keys (SECURITY.md has the rules).
`components/FolderBrowser.tsx` is the picker both sheets below use: folder names only, the folders
used lately, and a field to type a path.

**Add a folder** (`views/AddFolder.tsx`: the New menu, the projects home, Settings, the palette) makes
folders that already exist projects. `GET /api/folders/suggest` offers git repositories found by
`findRepos()`: at most three levels under the home folder, no hidden folders, no links, at most 40.
Any other folder can be picked, except the home folder itself. `POST /api/folders/projects` takes up
to 40 paths for one account. When that account may not work in one of them yet it answers
`needsTrust` with those folders and adds nothing; the page asks "Let Claude work in this folder?",
and only `trust: true` sets the flag and adds them all. `projectName()` names a project after its
folder, with the folder above in front or a number when that name is taken. Nothing in the folder
changes, and Remote Control starts off.

**Terminal in a folder** (`views/FolderTerminal.tsx`) runs a session in any allowed folder without
making it a project. `GET /api/folders/check` says which accounts already trust it and which one to
have ready: the project's own, the one that last worked there, or the only one. Otherwise you choose.
`POST /api/folders/start` asks about trust the same way.

The trust flag is `hasTrustDialogAccepted` for that folder in that one account's `.claude.json`,
written by `trustFolder()` in `src/projects.ts`: a backup, then a rename.

**New project** (`views/NewProject.tsx`: the New menu, the palette) is a three-step sheet that posts
to `/api/projects` and polls the job every 400 ms. `runJob()` in `src/projects.ts` runs in order:
the folder in `reposRoot` (which must exist), the template (its installer, a `git clone`, or a small
skeleton), `CLAUDE.md` unless there is one, git and the first commit, a private GitHub repo when
ticked, the trust flag for the folder it just made, the config entry, and the `claude-rc@<name>` unit
when "Claude app" was ticked. A failure in the first four steps ends the job and removes the folder
it made; later steps are marked skipped with the reason and never undo the project. Everything
outside the new folder is passed in as `Env`, which is how the tests replace it; demo mode ticks
through the same steps on a timer.

### Uploads

A file pasted, dropped, picked or photographed goes to `POST .../file?name=` as raw bytes. `saveUpload()`
streams it to `<config dir>/uploads/`, counting as it arrives (Bun checks a size limit against
`Content-Length` only), and answers with the path, which the page types into the message: that is how Claude
Code takes files. `storedName()` in `src/upload-rules.ts` (shared with the page) rebuilds the name from
letters, digits, `.`, `_` and `-` plus a random part, `report-2026.a1b2c3d4e5f6.pdf`. Limits: 50 MB a file,
8 MB a picture (its first bytes must match), 1 GB for the folder, 512 MB kept free, four uploads at once,
20 files per pick, 15 minutes or 60 silent seconds per upload. A part of a file never stays. Files older than
a week are removed when the next one is added. `lib/image.ts` draws a larger picture, or one of another type,
again as a JPEG first. A path waits while the terminal is reconnecting or the session is asking something.

### Usage

Claude Code passes each account's 5-hour and 7-day usage to its status line command.
`bin/cc-statusline` writes them to `<account dir>/usage-limits.tsv` (time, 5-hour %, 7-day %, and the
two reset times); your own status line can do the same ([STATUSLINE.md](STATUSLINE.md)). `readUsage()`
only reads that file. A window whose reset time has passed reads as 0%. A limit the account does not
report is left out (`limitsOf()` in `web/src/lib/usage.ts`), which is not the same as an account with no
numbers yet. Numbers over an hour old are marked. Nothing in the server acts on them.

`src/usage-history.ts` says when a limit runs out: the pace is how much the percentage rose over the last
hour (5-hour limit) or the last 24 hours (weekly), divided by that time, and the limit runs out when the rest
is used at that pace. It needs 15 minutes of readings (weekly: 6 hours) and more than one point of rise,
otherwise it says "Not enough data yet". A later reset time starts over. Times are rounded, so the state does
not change with every tick. The readings are in `<config dir>/usage-history.json`, at most 600 per limit.

### Hooks

`scripts/install-hooks.ts` adds, for `Notification`, `Stop`, `SessionStart`
and `SessionEnd`, one hook group per account:

```json
{ "type": "http", "url": "http://127.0.0.1:8421/hooks/<account id>", "timeout": 3,
  "headers": { "Authorization": "Bearer <hook secret>" } }
```

The hook secret (`HOOK_TOKEN`) is an HMAC made from the token. It opens the hook listener and nothing
else, and the token cannot be worked out from it. The script removes its own earlier entries first,
so it is safe to rerun, and leaves every other hook alone. The receiver keeps `hook_event_name`,
`notification_type`, `message` (first 300 characters), `cwd` and `session_id`,
broadcasts the event and schedules a refresh 300 ms later.

## Endpoints

Web listener (`bind:port`). Every route except `/` goes through `guard()`,
the WebSockets included: source address in `allowedNets` and `Host` allowed
(else 403), token cookie or `Authorization: Bearer` (else 401), and an
`Origin`, when present, that matches `Host` (else 403). `/` checks source and
`Host` too and does its own login. Every body, path parameter and query is
then checked with Zod; a failure answers 400 `{"error": "<field>: <reason>"}`.
`secureHeaders()` puts a content security policy and the other headers on
every answer. In demo mode every action answers without running anything.

| Method | Path | Does |
|---|---|---|
| GET | `/` | with `?token=<token>`: sets the `cc_token` cookie and redirects to `/`; otherwise serves the page if authed, else a sign-in note (401) |
| GET | `/assets/*`, `/favicon.svg`, `/theme.js` | built files from `web/dist/`, authed; hashed `assets/` are cached for a year |
| GET | `/events` | server-sent events: `hello` (`{boot, build}`), `state` and `previews` on connect, `state` on every change, `preview` for each changed session preview, `hook` for each hook event, `ping` every 8 s |
| WS | `/ws/attach?acct=&id=` | live terminal on `claude attach <id>` |
| WS | `/ws/shell?repo=` | a plain shell (`bash -l`) in that project's folder |
| GET | `/api/state` | current state: accounts, projects, logos, sessions, errors, usage, Remote Control status, the main chat, chats, recent hook events, whether other devices can reach the server |
| GET | `/api/tasks` | markdown cards from every project plus GitHub Project items and their errors |
| POST | `/api/sessions` | `{repo, prompt?, account?, name?, bypass?}`: start a session in the project and answer with its `id`; no prompt gives a terminal ready to type in; `account` empty, absent or `repo` means the project's account; 409 when that account may not work there yet |
| POST | `/api/sessions/file?name=` | the bytes of a file (`application/octet-stream`) for a message that has no session yet; answers `{path}`. 413 too large, 415 other type, 429 too many at once, 507 no room |
| GET | `/api/sessions/previews` | every cached preview, keyed `<account>:<session id>` |
| GET | `/api/sessions/activity?keys=` | what up to 24 listed sessions are doing, asked as `<account>:<id>` joined by commas; a session with nothing to show is `null` |
| POST | `/api/sessions/:acct/continue` | `{sessionId}`: `claude --bg --resume <session id>` in that listed session's folder; Claude Code starts a copy when the original is still running |
| GET | `/api/sessions/:acct/process` (query `id` or `sessionId`) | the session's process now (`LiveProcess`): how it runs and whether it may be stopped |
| POST | `/api/sessions/:acct/end` | `{id}` or `{sessionId}`, `force?`: stop the session (see Stopping a session) |
| GET | `/api/sessions/:acct/:id/preview` | one preview, read again if it is older than 2 s and a process slot is free |
| GET | `/api/sessions/:acct/:id/activity` | what one listed session is doing (`:id` is the short id, or the session id of a session in a terminal window); 404 when it is not listed or has written nothing |
| GET | `/api/sessions/:acct/:id/activity/agents/:agent` | one agent of that session, read only: its task, current step, last steps and the last thing it said |
| POST | `/api/sessions/:acct/:id/reply` | `{key, question, label, screen}`: press one numbered choice if the session still shows that very screen (409 if not) |
| POST | `/api/sessions/:acct/:id/reply-text` | `{key, question, label, screen, text}`: answer a question in your own words, if the session still shows that very screen (409 if not) |
| POST | `/api/sessions/:acct/:id/input` | `{text, submit?}`: type a message into a running background session and send it; 409 while it shows a question |
| POST | `/api/sessions/:acct/:id/title` | `{title, auto?}`: give a listed session a title, or clear it; `auto` never replaces one |
| POST | `/api/sessions/:acct/:id/file?name=` | the same for a listed session |
| GET | `/api/sessions/:acct/:id/logs` | `claude logs <id>`, last 30,000 characters |
| POST | `/api/sessions/:acct/:id/:action` | `stop`, `respawn` or `rm`: `claude <action> <id>` as that account |
| GET | `/api/conductor` | the main chat: `{enabled, account, id, status, error, wants}` |
| POST | `/api/conductor/settings` | `{enabled?, account?, bypass?}`: switch it on or off, choose its account, whether it skips permission prompts; refused when it is switched on with several accounts and none chosen |
| POST | `/api/conductor/restart` | respawn the main chat session, or start one; refused while it is off |
| GET | `/api/history?scope=&repo=&q=&automated=1&hidden=1&limit=&offset=` | past conversations of every account, newest first: `{items, total, counts}`; `scope` is `home`, `project` (with `repo`), `other` or `all` |
| GET | `/api/history/:acct/:id/transcript?before=` | one page of a conversation for the reader, backwards from a byte position: `{messages, prev, size}` |
| POST | `/api/history/:acct/:id/continue` | `{bypass?}`: resume the conversation in its folder as its account; 409 when the folder is gone, unknown, off limits or the home folder |
| POST | `/api/history/:acct/:id/title` | `{title}`: a display title, kept in the config dir; empty clears it |
| POST | `/api/history/:acct/:id/hidden` | `{hidden}`: hide it from the list, or show it again |
| GET | `/api/folders?path=&hidden=1` | the folders inside a folder under the home folder (names only, at most 400), its trail, and the folders used lately |
| GET | `/api/folders/check?path=` | which accounts trust the folder, the account to suggest, whether it is a git folder or a project, and the name it would get as one |
| GET | `/api/folders/suggest` | git repositories under the home folder that are not projects yet: `{found}` |
| POST | `/api/folders/start` | `{path, account?, prompt?, name?, bypass?, trust?}`: start a session in that folder; answers `needsTrust` and starts nothing until `trust` is true |
| POST | `/api/folders/projects` | `{paths, account?, trust?}`: make up to 40 folders projects; answers `needsTrust` and adds nothing until `trust` is true |
| GET | `/api/projects/check?name=` | whether a new project's name is free: the naming rules, the config and the repos folder |
| POST | `/api/projects` | `{name, about, template, cloneUrl?, account?, github, remote?, color?, logo?}`: start the create job and answer `{jobId}`; one job at a time |
| GET | `/api/projects/jobs/:id` | the job: its steps with `pending`, `running`, `done`, `skipped` or `failed`, and `ok` once it ended |
| POST | `/api/projects/:name/github` | the GitHub step again for a project without an `origin` remote |
| POST | `/api/config/accounts` | add or update `{id, label, configDir?, color?}`; the dir must exist; only one default account |
| DELETE | `/api/config/accounts/:id` | remove; refused for the last account or one that still has projects |
| POST | `/api/config/repos` | change a project: `{name, account, remoteControl?, rcSpawn?, color?, tint?}` (`rcSpawn` `same-dir` or `worktree`, which needs git; `color` `#rrggbb`, or null for automatic; `tint` `off`, `subtle` or `strong`); 404 for one that is not configured; restarts its Remote Control host when the account or `rcSpawn` changed |
| DELETE | `/api/config/repos/:name` | remove it from the config; disables its Remote Control host first; the folder stays |
| GET | `/api/repos/:name/logo` | the project's logo image; 404 when it has none |
| POST | `/api/repos/:name/logo` | `{type, data}`: store an uploaded logo, `type` `png`, `svg`, `webp` or `jpg`, `data` base64, at most 512 KB |
| DELETE | `/api/repos/:name/logo` | remove the uploaded logo |
| POST | `/api/repos/:name/open` | `{path, line?}`: open a file of that project in the editor on the computer: the first of `phpstorm`, `code`, `codium` and `cursor` that is installed; the file must exist inside the project |
| POST | `/api/rc/:repo` | `{wanted}`: `systemctl --user enable --now` or `disable --now` on `claude-rc@<project>` and save the choice |
| POST | `/api/rc/:repo/restart` | restart that host |
| GET | `/api/rc/:repo/logs` | last 60 journal lines of that host |
| GET | `/api/updates` | the version that runs, the last check, what is ready or changed, how many plain shells are open |
| POST | `/api/updates/settings` | `{enabled}`: automatic updates on or off |
| POST | `/api/updates/run` | `{endShells?}`: check now, build a newer version and, under systemd, restart into it; it does not restart while a plain shell is open unless `endShells` is true. Answers at once |
| GET | `/api/mobile/version` | the Android build this server has: `{available, versionCode, versionName, size}`, read from Gradle's `output-metadata.json` beside the APK |
| GET | `/api/mobile/apk` | that APK (`android/app/build/outputs/apk/release/app-release.apk`, or `androidApk` in the config); 404 when there is none and in demo mode |

Session ids, account ids and names are 1 to 80 letters, digits, `.`, `_` or `-`, never start with a
dash and are never `.` or `..`. Commands are always argv arrays passed to `Bun.spawn`, never a shell
string.

Hook listener (`127.0.0.1:hookPort`):

| Method | Path | Does |
|---|---|---|
| POST | `/hooks/:account` | needs `Authorization: Bearer <hook secret>`; records the hook event, broadcasts it, refreshes; replies 204 |

## The page

`web/src` is a React 19 app with no router or state package.
`lib/live.ts` opens `/events`, keeps the latest state, and reopens the stream itself: after an
error (1 s doubling to 10 s), when nothing arrived for 20 s (a phone that slept or changed network
keeps a stream that looks open and is dead), and at once when the page is shown again or the network
comes back. After an error it probes `/api/state` once, so a 401 shows the sign-in screen instead of
retrying forever. When the stream is back it tells the terminals (`cc-back`), which re-attach at
once. `hello` carries the build of the page the server serves: when that changes while a page is
open, a phone reloads it when nobody is looking, and otherwise the page offers Reload. Actions go
through `lib/api.ts`, a Hono `hc` client typed from `ApiType`, and show a toast with the result.
Tasks load from `/api/tasks` on start and every 60 seconds.

The content security policy allows no inline script, so the saved theme is applied before the first
paint by a file, `web/public/theme.js`.

### Layouts

| Width | Layout |
|---|---|
| under 1024 px | top bar with the live mark, the theme and the alert bell; bottom tabs (Chat while the main chat is on, Projects, Terminals, Tasks, and More for Settings; hidden while a text field or terminal has the keyboard); bottom sheets; full-screen terminal with one row of keys |
| 1024 px and up | one order, left to right: sidebar, main chat when it is on, the section (home: status, what is waiting, projects), then usage and next tasks; a session's terminal opens as a large panel |
| 2200 px and up | the same, and the main chat and the last column (with what is waiting) stay on screen in the other sections; there the column can be hidden, but not while something waits |

`Desktop` in `App.tsx` is the one layout for every desktop width, and regions never change sides. The
main chat's width is a share of the room right of the sidebar, 42% unless dragged (`cc.chatShare`).
The last column sits beside the section while both fit and under it otherwise.
`scripts/layout-check.mjs` checks the order, the smoothness and the remembered width.

The Terminals view (`#/terminals`, `views/Workspace.tsx`) is a list of every session on the left (what
waits for you first, then chats, then each project) and the open terminals in a grid. `lib/grid.ts`
arranges them: one fills the area, two sit side by side (stacked when the area is tall), three are
two over one, then 2x2, 3x2 and 3x3. No tile goes under 80 columns of the current text size or 250 px
of height; what does not fit goes to more pages. Tiles keep their place in the DOM and are ordered
with CSS `order`, so moving, paging or enlarging one never remounts a terminal. Under 1024 px the
list is the screen and one open terminal fills it, with the others in a strip above. `show()` in
`App.tsx` opens a session as a tile there when that view is on screen or the window is 2200 px or
wider, and as an overlay otherwise.

Nothing floats over a terminal's screen for longer than a moment: quick replies, the reconnecting
notice and the closed notice are rows of their own.

Hash routes: `#/sessions` (the projects; the default), `#/chat` (the main chat; the default on a phone
while it is on), `#/terminals`, `#/chats`, `#/tasks`, `#/settings`, and two single-view windows for a
second monitor, `#/wall` and `#/term/<account>/<session id>`. `#/wall` is laid out for one screen in
either orientation, and a list that is too long for its share ends in "+N more"
(`components/FitList.tsx`); a window too small for that scrolls.

Per-browser preferences live in `localStorage` under `cc.*` and are optional: theme, terminal colours
and text size, row density, open tiles, column widths, working without asking, alerts and sound, copy
on select, phone keys.

In demo mode only, for screenshots, a URL hash opens a state: `#new` (New session prefilled), `#dock`
(two sessions in the Terminals view), `#addfolder` and `#addfolder-browse`, `#newproject`,
`#newproject-2`, `#newproject-3` and `#newproject-run`, `#/chats?read=<id>` (a conversation in the
reader) and `#/chats?folder=<path>` (the folder picker at that folder).

### One status model

`lib/status.ts` is the only place that sorts sessions into waiting, working, finished, failed and
idle (`tally()`, by `phaseOf()`). The strip on the projects home, project cards, the Terminals view,
the tab badges, the palette and the wall all read it, so they agree. The main chat counts only while
it waits. `earlierNotices()` keeps a hook notification only when no listed session accounts for it and
no session of that account is working or waiting in the same folder, and the page shows it as an
"Earlier notification", never as something waiting.

### Dialogs, menus and rows

`useDialog()` in `components/overlay.tsx` gives every dialog the same keyboard: the focus starts
inside (Cancel on a destructive confirm), Tab stays inside, Escape closes the one on top, and
closing returns the focus to what opened it. Keys typed in a terminal are never touched: Escape there
goes to Claude Code. Everything Escape can close sits on one stack (`pushLayer()`, `useLayer()`), so
one Escape never closes two things. Back works the same way (`useBackToClose()`): each open sheet,
menu or terminal holds one history entry. A sheet is sized to `visualViewport`, so a phone keyboard
never covers its buttons. Toasts sit above whatever is pinned to the foot of a phone screen
(`data-toast-clear`) and in the bottom right corner of a wider one, two at most. A session row is not
a control: its name is a real button stretched over the row (`.stretched` in `styles.css`), so the
menu beside it is a sibling. A pop-out terminal window announces itself on a `BroadcastChannel`
(`lib/windows.ts`); the main page focuses that window instead of opening a copy.

### Terminals

The terminal (`components/Terminal.tsx`) is xterm.js with IBM Plex Mono, two bundled Noto symbol fonts
for Claude Code's marks, and the search and Unicode 11 addons. The instance lives as long as the
pane; the socket reconnects by itself (0.8 s doubling to 15 s, and at once when the live stream is
back, the network returns or the page is shown again) and keeps the scrollback. Only an `exit` frame
from the server ends it. At most eight terminals draw with WebGL at once, and only on a 1x screen: on
a phone, a HiDPI screen or a zoomed page the WebGL canvas comes out at the wrong scale, so the DOM
renderer draws there. The PTY hears a new size whenever xterm's own size changes, whatever caused it.

**Keys.** `lib/keys.ts` decides what each keydown does. xterm.js already encodes Ctrl+letters, Alt as
an ESC prefix and modified arrows. The map adds what Claude Code needs beyond that: Shift+Enter,
Ctrl+Enter, Ctrl+Backspace, Ctrl+- and Ctrl+= as CSI u sequences (`ESC [ code ; mods u`), Alt+Enter
as ESC CR, copy on Ctrl+Shift+C, find on Ctrl+Shift+F, and paste on Ctrl+V, Ctrl+Shift+V and
Shift+Insert through the browser: Claude Code cannot read the clipboard itself, since the service has
no display and the page may be on another machine. F5, F11 and F12 go to the window. Key events in a
terminal stop propagating, so page shortcuts (`components/Palette.tsx`) never see them. A browser tab
cannot pass Ctrl+W, Ctrl+T or Ctrl+N; the desktop app can.

`F6` takes the keyboard out of a terminal (Tab belongs to Claude Code): to its toolbar, then to the
next terminal, and round again; Shift+F6 goes back. In the Terminals view `Alt+1` to `Alt+9` pick a
tile, `Ctrl+Alt+arrows` move to the one beside it, `Alt+0` makes the focused one large or small again,
`Ctrl+Alt+PageUp/PageDown` change page and `Alt+Shift+Left/Right` move the focused tile one place.

**Clipboard.** Control characters are taken out of pasted text (`lib/paste.ts`), so it cannot end the
bracketed paste early. A selection is copied as it is made (Settings can turn that off). When Claude Code has
the mouse it selects itself and sends the text as OSC 52, which is copied only within 3 seconds of
your own click or key in that terminal; a request to read the clipboard is ignored.

**Scrolling** (`lib/scroll.ts`). When the program asked for the mouse the wheel goes to it as mouse
reports; otherwise the terminal scrolls its own history. On the alternate screen without mouse
tracking a shell gets arrow keys (so `less` scrolls) and a Claude session gets nothing, since arrow
keys there walk the prompt history. On touch, one finger scrolls the same way, two fingers pinch the
text size, a tap focuses and a long press opens the menu.

**Phone keys** (`lib/phonekeys.ts`). One row at the terminal's foot: Ctrl+B, Ctrl+Enter, Esc, Tab,
Shift+Tab, Ctrl+C, the arrows and Enter, each sending the bytes the keyboard would. Which keys and
their order are kept per device (`cc.phoneKeys`) and edited in Settings. A picture button and the
keyboard button are pinned at the end.

**Commands, code and paths.** `components/TermSmart.tsx` reads the xterm buffer with `lib/blocks.ts`:
pointing at a command, a code block, a diff, a file path or a link shows a small bar with Copy and,
where it applies, Run in this session (after you confirm, and not while the session asks something, it
types `!`, the command and Enter, which is Claude Code's shell mode), Run in a shell (a shell tile with the command typed and not run), Open in
editor, or Open. Right click, or a long press on touch, offers the same.

**Colour.** `lib/repo.ts` gives each project one of twelve hues: its own `color`, or a stable hash of
the name stepping to the next free hue on a clash. `lib/tint.ts` moves a terminal's ground a few
percent toward it; tests check that text keeps its contrast at both strengths on both grounds.

### Alerts and mute

A chime (if on) and a browser notification (if allowed, while the tab is hidden) say that a
session started waiting. The bell in the phone's top bar, and Mute alerts in Settings, mute
both on that device for 1 hour, 8 hours, or until turned back on (`cc.alerts.mute`). What is waiting
still shows on the page. Inside the Android app the same value is handed to the app, which keeps its
own notifications quiet.

## Android app

`android/` is a WebView on the live page plus `WatchService`, a foreground service that holds
`/events` open and raises a notification when a session starts waiting. You build it yourself. It has
one dependency (`androidx.core`, for `FileProvider`).

- **Pairing.** Paste the login link. A `commandcenter://pair?url=...` link works too; the app then
  names the console and asks first, since any page or app can send one.
- **Bridge.** `window.CCNative` (`Bridge.kt`, `web/src/lib/native.ts`) has five calls:
  `getMute`, `setMute`, `appVersion`, `checkUpdate`, `clipboardImage`. The WebView loads only
  the paired console; other links open in the browser.
- **Mute.** The page's bell writes the mute into the app's preferences; the service reads it
  before every notification. Notifications have a "Mute 1 h" button (`MuteReceiver`, not exported).
- **Reconnecting.** The service reconnects 1 s after the stream ends, with a pause that grows to 15 s,
  and at once when the phone gets a network back; 25 s of silence counts as a dead stream. If the page
  itself cannot load, a "Reconnecting…" screen retries every 2 to 10 s.
- **Pictures.** File inputs work through `onShowFileChooser`: the gallery and the camera. The camera
  writes to a file in `cache/shared` handed out by the `FileProvider`. No camera or storage permission
  is needed.
- **Updates.** The page is served live, so a change under `web/` needs no install. The app itself asks
  `GET /api/mobile/version` on start; a build with a higher `versionCode` is offered, downloaded from
  `GET /api/mobile/apk`, checked to be this app and at least that version, and handed to Android's
  installer, which asks once more and refuses another signing key. To publish one, raise `versionCode`
  and `versionName` in `android/app/build.gradle.kts` and run
  `cd android && ./gradlew assembleRelease`.

## Desktop app

`desktop/main.cjs` sets the `cc_token` cookie for the console origin from
the token file, removes the application menu, and loads `CC_URL` (default
`http://127.0.0.1:8420/`). It is single instance: a second launch, or one
with `--wall`, focuses or opens the window it asked for. Window bounds,
maximized state and zoom are saved per window in `desktop-state.json`. Links
off the console origin open in the default browser; pop-outs on the origin
open as more desktop windows. The preload script exposes one call,
`ccDesktop.setTheme()`, so the window chrome follows the page theme. It runs
sandboxed with context isolation and no Node integration.

## Files it reads and writes

`<config dir>` is `~/.config/command-center` or `COMMAND_CENTER_DIR` (mode 0700). `<account dir>` is
the account's `configDir`, or `~/.claude` for the default account.

| File | Access |
|---|---|
| `<config dir>/config.json` | read and written (Settings, `scripts/updates.sh`); 0600 |
| `<config dir>/token` | created once (0600), then read, also by the desktop app and `scripts/url.sh` |
| `<config dir>/titles.json` | titles given to sessions and conversations; 0600 |
| `<config dir>/history.json` | hidden conversations and the folders a terminal was last started in; 0600 |
| `<config dir>/logos/<project>.<ext>` | uploaded logos; 0600 |
| `<config dir>/usage-history.json` | readings of each limit (mode 0600) |
| `<config dir>/uploads/` | files added to a message; folder 0700, files 0600, removed after a week |
| `<config dir>/update.json` | what the updater remembers; 0600 |
| `<config dir>/desktop-state.json` | written by the desktop app: window bounds, maximized, zoom |
| `<account dir>/usage-limits.tsv` | read only; written by a status line script such as `bin/cc-statusline` |
| `<account dir>/session-status/<session id>.json` | read only, up to 4 KB; written by the same script |
| `<account dir>/projects/<folder>/<session id>.jsonl` | read only: the last 1 MB for sessions the page is showing; for History the last 256 KB and the first 64 KB of each, and 384 KB pages of one that is being read |
| `<account dir>/projects/<folder>/<session id>/subagents/` | read only: the last 192 KB of an agent's file (and the first 64 KB for its task), the meta file up to 4 KB |
| `<account dir>/settings.json` | written only by `scripts/install-hooks.ts` and `scripts/install-statusline.ts`, after a copy to `settings.json.cc-backup-<time>` |
| `<account dir>/.claude.json` (`~/.claude.json` for the default account) | the trust flags are read; one is written when New project makes a folder or when you say yes to "Let Claude work in this folder?", after a backup to `.claude.json.cc-backup` |
| `<conductor.dir>` (default `~/conductor`) | created if missing when the main chat starts; it runs there |
| `<reposRoot>/<new project>/` | created by New project |
| `<project>/tasks/*.md` | read only; the first 4,000 characters of each are used, links are skipped |
| `<project>/<logo file>` | read only: the one configured or detected logo image, at most 512 KB |
| `android/app/build/outputs/apk/release/` (or `androidApk`) | read only: the APK and `output-metadata.json` |
| `web/dist/`, `node_modules/` | written at startup when the page sources or `bun.lock` changed, and by an update |
| `.update/` | the version being prepared, and the one to go back to |
