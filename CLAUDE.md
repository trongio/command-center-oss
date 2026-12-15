# Command Center: notes for coding agents

A Bun server plus one React page that drives the official `claude` CLI for
one or several accounts. Read `docs/ARCHITECTURE.md` for the data flow and the
endpoint table, `docs/SECURITY.md` before touching anything in the request
path, and `docs/UPDATES.md` before touching the updater. This is a public
repository, and installs run what lands on `main`.

## Map

- `src/server.ts`: bootstrap (version switch, bun install if the lockfile changed, vite build if the page changed), then it replaces its own process with `src/run.ts`, which loads `src/main.ts`
- `src/app.ts`: Hono app, mounts every route, exports `ApiType` for the page's `hc` client
- `src/security.ts`: `SAFE_ID`, the token, `HOOK_TOKEN` (made from the token, opens only the hook listener), `LOCAL_NAME`, `guard()` (source net, Host, token, Origin), `secureHeaders()`
- `src/validate.ts`: `v()` Zod validator (400 `{error}`), `safeId`; `src/http.ts`: `fail()`, `accountOr400()`, `demoAck`
- `src/config.ts`: config types, defaults, load and save, the token; `src/state.ts`: refresh loop, SSE, hook events, `DEMO`; `src/types.ts`: shapes shared with the page
- `src/claude.ts`: `envFor()`, `run()`, `listSessions()`, `readUsage()`, `chosenAccount()`, `repoAt()`, `isolationArgs()`, `bgArgs()` (the argv of every background start)
- `src/routes/`: `sessions.ts` (start, continue, previews, reply, input, pictures), `activity.ts`, `conductor.ts`, `config.ts` (accounts, projects, logos, open in editor), `hosts.ts` (Remote Control), `folders.ts`, `history.ts`, `projects.ts`, `updates.ts`, `mobile.ts`, `attach.ts` (WebSocket PTY), `shell.ts` (plain shell PTY in a project folder), `pages.ts` (login redirect and assets)
- `src/preview.ts` (preview scheduler), `src/screen.ts` (terminal screen model), `src/prompt.ts` (reads a screen; shared with the page), `src/reply.ts` (keys into a session through a short attach), `src/statusline.ts` (status snapshots), `src/activity.ts` (what a session is doing), `src/conductor.ts` (keeps the main chat running while it is on), `src/termsize.ts` (which device sets a session's size)
- `src/procs.ts`, `src/end.ts`: stopping a session by its process, checked against `/proc`
- `src/logos.ts` (project logos), `src/titles.ts` (session titles), `src/uploads.ts` and `src/upload-rules.ts` (files added to a message), `src/usage-history.ts` (when a limit runs out), `src/services.ts` (systemd), `src/tasks.ts`
- `src/hooks.ts`: hook receiver (127.0.0.1)
- `src/demo.ts`, `src/demo-activity.ts`, `src/demo-history.ts`: sample data for demo mode
- Folders: `src/folders.ts` (`safeFolder()`, the folder list, `trustState()`, `projectName()`, `findRepos()`), `src/routes/folders.ts`, `web/src/components/FolderBrowser.tsx`, `web/src/views/AddFolder.tsx` (existing folders become projects), `web/src/views/FolderTerminal.tsx`
- New project: `src/routes/projects.ts`, `src/projects.ts` (the create job and `trustFolder()`; everything outside the new folder comes in as `Env`), `src/project-rules.ts` (names, links, templates; shared with the page), `web/src/views/NewProject.tsx`
- History: `src/history.ts` (list, reader paging), `src/history-store.ts` (`history.json`), `src/routes/history.ts`, `web/src/views/History.tsx`, `web/src/lib/history.ts`
- Updater: `src/update-source.ts` (where updates come from), `update-signers` (who may sign them), `src/update-core.ts` (check, build beside, switch, go back), `src/update-boot.ts` (runs before each launch), `src/update.ts` (while the server runs), `src/routes/updates.ts`, `web/src/views/SettingsUpdates.tsx`
- Install: `install.sh`, `scripts/install-services.sh`, `scripts/uninstall.sh`, `scripts/updates.sh`, `scripts/url.sh`, `scripts/firewall.sh`; `scripts/install-hooks.ts` and `scripts/install-statusline.ts` change Claude Code's settings through `scripts/claude-settings.ts`
- `web/src/`: the page (React 19, Tailwind 4, xterm.js)
  - `App.tsx`: shell and layouts
  - `views/`: `Sessions.tsx` is the projects home, `Terminals.tsx` the terminal frames and main chat, `Workspace.tsx` the Terminals view (session list and grid), `Chats.tsx` the chats, `Chrome.tsx` the sidebar, tabs and New menu, `Wall.tsx` the second-monitor view
  - `components/`: `ui.tsx`, `overlay.tsx` (sheets, menus, toasts), `Terminal.tsx`, `TermSmart.tsx` (bar and menu over terminal output), `Activity.tsx`, `Preview.tsx`, `StatusLine.tsx`, `repo.tsx`, `Palette.tsx`
  - `lib/`: `api.ts` typed client, `live.ts` SSE, `preview.ts` and `activity.ts` stores, `status.ts` the one status model, `words.ts` status in words, `windows.ts` pop-out windows, `router.ts`, `prefs.ts`, `theme.ts`, `keys.ts` terminal key map, `grid.ts` tile layout, `blocks.ts` commands, code, paths and links in terminal text, `ansi.ts`, `repo.ts` and `tint.ts` project colours, `clipboard.ts`, `paste.ts` (pasted text without control characters)
  - phone: `lib/phonekeys.ts` (the key row and its defaults), `lib/scroll.ts` (wheel and finger scrolling), `lib/image.ts` (pictures made ready to upload), `lib/alerts.ts` (alerts and mute), `lib/native.ts` (the Android bridge)
  - `icon-names.ts`: the Font Awesome Free icons in use; add a name there to use it, and its test checks the npm package has it
- Windows (experimental): `src/platform.ts` (every difference, with `win` as an argument so it is tested anywhere; `src/names.ts`), `src/win/` (`supervisor.ts` does systemd's job, `control.ts` the files it is asked through, `acl.ts`, `procs.ts`, `task.ts`, `untouched.ts`), `scripts/win.ts` (command line), `scripts/statusline.ts`, `scripts/windows-check.ts` (self-check for a tester), `install.ps1`, `docs/WINDOWS.md`. Start programs through `command()`, compare paths with `within()` and `samePath()`, replace files with `moveInto()`, end terminals with `endPty()`
- `bin/cc-rc` (Remote Control launcher), `bin/cc-statusline` (status line that writes the usage and status files), `bin/hub` (GitHub Project queue); `systemd/`: unit files (`KillMode=process`: a restart must not end the Claude daemon and its sessions)
- `desktop/`: Electron window (`main.cjs`, `preload.cjs`), own `package.json`; `bin/command-center-desktop` starts it, `scripts/install-desktop.sh` installs it
- `android/`: WebView app (`MainActivity.kt` page, pairing, pictures, offline retry; `WatchService.kt` notifications; `Bridge.kt` `window.CCNative`; `Updater.kt` self-update from `src/routes/mobile.ts`; `MuteReceiver.kt`). After changing it raise `versionCode` in `android/app/build.gradle.kts` and run `cd android && ./gradlew assembleRelease`; the phone then offers the update
- `docs/logo/`: the logo; the page mark (`Mark` in `web/src/views/Wall.tsx`), favicon, `desktop/icon.*` and the Android drawables are copies of it

## Commands

```bash
bun install
just check                              # types, lint, tests, build, shellcheck. There is no CI: run it before a pull request, and `bun audit` after changing a dependency
bun x tsc --noEmit -p .                 # server and page types
bun run lint                            # rules of hooks (oxlint; bun test runs it too)
bun test web/src src                    # all tests
bun test src/update.test.ts             # one file
bun run build                           # vite build into web/dist
just demo                               # demo on :8430 (COMMAND_CENTER_DIR=~/.cache/command-center-demo COMMAND_CENTER_DEMO=1)
just demo-url                           # its login link
# add #new (New session) or #dock (two sessions in the Terminals view) to the URL in demo mode;
# also #addfolder, #addfolder-browse, #newproject, #newproject-2, #newproject-3, #newproject-run
# #/wall and #/term/<acct>/<id> are the single-view windows; #/terminals is the grid
# tiles for a grid screenshot: set localStorage cc.tiles to [{"acct":"work","id":"7c5dcf5d"}, ...]
shellcheck install.sh bin/* scripts/*.sh
```

Most tests cover pure parts. `src/server.test.ts` runs the server in demo mode
(who gets in, headers, file modes), `src/add-folder.test.ts` runs the real
server with a temp home folder and a stand-in for `claude`,
`src/start.test.ts` pins the argv of a session start, and `src/update.test.ts`
runs the updater against a git repository on disk (it needs `git` and
`ssh-keygen`). A change in the request path, the updater or the installer
needs a test that shows what it refuses.

Check everything else in demo mode, which never runs `claude` and changes
nothing outside its own config dir. The server rebuilds the page at startup only when sources
changed, so restart it after editing `web/`. Stop the demo server by PID
(`ss -ltnp | rg 8430`, then `kill <pid>`), never `pkill -f`.
Screenshots: headless Chrome at 390x844, 1440x900, 3440x1440 and 1080x1920; check density at 1280x800, 1720x1440 and 2560x1440 too.
The desktop app against the demo: `CC_URL=http://127.0.0.1:8430/ COMMAND_CENTER_DIR=~/.cache/command-center-demo bin/command-center-desktop`.

## Rules

- **Official binary only.** Every Claude action is a `claude` subcommand run
  with `run()` or `Bun.spawn(["claude", ...])`. Do not add the Anthropic SDK,
  direct API calls, a proxy, or anything that patches or wraps the client's
  traffic.
- **Never read credentials.** Do not open `.credentials.json`, keychains,
  OAuth tokens or API keys, and do not add code that does. Usage comes only
  from `usage-limits.tsv`, and per-session status only from
  `session-status/<session id>.json` (docs/STATUSLINE.md).
- **Accounts are never picked by usage.** The request names the account, or it
  is the project's own. `chosenAccount()` fills it in only when there is a
  single one; with several, ask. Do not add a fallback, a rotation or a
  "most room left" choice.
- **Nothing skips permission prompts unless asked.** Only `bypass: true` in
  the request, `conductor.bypass` or `CC_RC_MODE` turns them off. The default
  stays off everywhere, and the page says in words what it does.
- **Every background start goes through `bgArgs()`.** It holds the rules for
  permission prompts, worktrees and prompts that start with a dash. Sessions
  work in the project folder itself unless the project has Worktrees on; that
  is passed with `--settings` for the one session, never written to a settings
  file.
- **Every folder that becomes a project goes through `safeFolder()` and the
  trust question.** So does a folder a terminal starts in. The trust flag is
  set only after a yes, for that folder and that account. The one exception is
  New project, which trusts the folder it has just made in `reposRoot`.
- **A path from a request never reaches the disk as given.** Resolve it
  (`realpathSync`) and check it still sits inside the project or the
  config dir, the way `src/logos.ts` and the open-in-editor route do.
- **Argv arrays, never shell strings.** Validate every body, param and query
  with Zod through `v()`; ids use `safeId` (`SAFE_ID`) before they reach a
  command.
- **No new unauthenticated route.** Add a route under `api` in `src/app.ts`,
  which applies `guard()` (source, Host, token, Origin) to all of `/api`. Only
  `/` does its own login, and the hook listener, on 127.0.0.1, takes only
  `HOOK_TOKEN`.
- **The updater's source lives only in `src/update-source.ts`.** It stays
  https and signed: no config key, environment variable, request field or page
  control may change the address, the branch, the transport or the signature
  check. `src/update-core.ts` imports only builtins, because it runs before
  dependencies are installed.
- **`install.sh`, `src/update-source.ts` and `README.md` name the same
  repository.** `scripts/set-repo.sh` keeps them in step; do not edit the
  address by hand in one of them.
- **Remote Control is off until someone switches it on**, for new and added
  projects alike: it makes a project reachable from outside the computer.
- **The default account leaves `CLAUDE_CONFIG_DIR` unset.** `configDir: null`
  means default. Never set `CLAUDE_CONFIG_DIR=~/.claude`: the CLI would read
  `~/.claude/.claude.json` and start logged out. Spawn through `envFor()`,
  which strips inherited Claude variables; keep `bin/cc-rc` in step.
- **Claude Code's settings change only through `scripts/claude-settings.ts`**,
  after the person said yes, with a copy kept, and `scripts/uninstall.sh` must
  be able to take the change out again.
- **Session output is untrusted.** Previews reach the page only through
  `renderScreen()` (text and colour, nothing else), conversation text only
  through `src/activity.ts` and `src/history.ts`, and all of it is rendered as
  text nodes. Outside an open terminal, keys go into a session only through
  `src/reply.ts`. An answer carries the screen it was given on (`screenKey()`),
  and the server presses nothing when the session shows another one.
- **No inline script.** The content security policy in `secureHeaders()`
  allows only the page's own files; `web/public/theme.js` is a file for that
  reason.
- **An effect returns a cleanup function or nothing.** Write
  `useEffect(() => { call(); }, [])`, never `useEffect(() => call(), [])`: a
  returned promise or value is called as the cleanup and blanks the page.
- **Every hook runs before the first `return`.** A hook after an early
  return or inside a condition crashes the page with React #310 when the
  condition flips. `bun run lint` (oxlint `rules-of-hooks`) enforces it.
- **One status model.** Counts and lists of waiting, working and finished
  sessions come from `tally()` in `web/src/lib/status.ts`, never from a filter
  written in a view.
- **Dialogs use `useDialog()`** (`web/src/components/overlay.tsx`) for focus, Tab and
  Escape, and get a name (`aria-labelledby` or `aria-label`). A row that opens
  something keeps its controls as siblings of a real button (`.stretched`),
  never a button inside `role="button"`.
- **Touch targets are 44 px.** The page's rem is 15 px, so `min-h-11` is
  41 px; the `(pointer: coarse)` rules in `web/src/styles.css` lift controls to 44.
- **Plain words on primary surfaces.** Say project, session, terminal, open,
  waiting for you. Keep attach, background, Remote Control host and other
  Claude Code terms for Settings, tooltips and docs.
- **Demo mode stays inert.** Demo-only behaviour is keyed on `DEMO` in the
  server or `st.demo` in the page; every action route returns early in demo
  mode, and demo data never comes from the real machine.
- **Pin exact versions** in `package.json` (no `^`), at least two weeks old.
- **Do not touch your own install** while developing, if you have one: the
  `command-center.service` unit, `~/.config/command-center`, or any account's
  config dir. Use demo mode, or `COMMAND_CENTER_DIR` with a temp dir and other
  ports.
- **No personal data** in code, docs or screenshots: no real usernames, home
  paths, IP addresses, repo or company names. Screenshots come from demo mode.
- **Writing style:** plain and specific. Do not use the em dash character.
