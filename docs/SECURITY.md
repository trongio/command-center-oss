# Security

Command Center can start Claude Code sessions, type into them and open a shell. Anyone who can use the page
can do the same, as you. This page says what stands between the page and everyone else, and what it does not
try to protect against. What that means for you, and how to undo things, is in
[KNOWN-RISKS.md](KNOWN-RISKS.md). To report a problem see [SECURITY.md](../SECURITY.md).

## What it never does

- **It never reads, copies or stores credentials.** It does not open `.credentials.json`, the system keychain,
  OAuth tokens or API keys. Accounts sign in with Claude Code's own `/login`. To change its own entries it
  does read and rewrite `.claude.json` and `settings.json` whole and keeps a copy beside them: a key you put
  in those files yourself is in the copy too.
- **It never calls the Anthropic API** and never proxies, intercepts or replays Claude traffic. It runs the
  unmodified `claude` on your `PATH` with its normal subcommands.
- **It never builds shell strings.** Every command the server runs is an argv array. The status line in
  `settings.json` is the one command line, quoted, because Claude Code runs it in a shell.
- **It never skips permission prompts unless you asked,** and never picks an account by how much is left. The
  permission mode and allow rules in your own Claude settings and in a project's still apply.
- **It sends nothing about you anywhere.** No telemetry, and the page loads nothing from other sites. It does
  contact GitHub for updates (below and [UPDATES.md](UPDATES.md)), the npm registry for its packages, and
  whatever `gh`, `git` and project templates contact when you use them.

## Who is trusted

Trusted: you, programs you already run as yourself, the `claude`, `gh`, `bun`, `git` and `systemctl` you
installed, the maintainer's signing key, and the networks you list in `allowedNets`.

Not trusted: every other host, other users of the computer, every other website open in your browser, what
sessions print, what is in conversation files and cloned repositories, names of files you add, and anyone
without the signing key who can push to the public repository.

There is one role. Whoever has the token can do everything; nothing below limits the token's holder.

## Controls

| Threat | Control |
|---|---|
| Another host connects | It listens on 127.0.0.1 unless you change `bind`. `allowedNets` (IPv4) refuses every other source with 403 before anything else; `just firewall` adds matching ufw rules. Listening wider is logged as a warning and shown in Settings |
| A website points its name at your computer (DNS rebinding) | `Host` must be this install's own name, `localhost` or `127.0.0.1` with the port, or an entry in `allowedHosts` |
| Another site sends requests or opens a socket | The cookie is `SameSite=Strict`, and any API request, event stream, WebSocket or built file with an `Origin` that does not match `Host` is refused. `/` itself returns only the page and checks source and `Host` |
| Another server on this computer is sent the cookie (cookies ignore the port) | On this computer, signing in happens only on a name made for this install, `cc-<16 characters>.localhost`; on `localhost` and `127.0.0.1` no cookie is set. Whatever `bind` is, the port is taken on `127.0.0.1` and on `[::1]`, where a browser looks first; when another program has it, the server does not start. An address you add to `allowedHosts` does get the cookie, so other servers on that address can receive it |
| Another site frames the page or reads its files | On every answer: `X-Frame-Options: DENY`, same-origin resource and opener policies, no `Referer`; and `frame-ancestors 'none'`, except on logos, which have a sandboxing policy of their own |
| Script getting into the page | `script-src 'self'` with no inline script; session output is only ever text nodes with a colour; the cookie is `HttpOnly` |
| Guessing or damaging the token | 24 random bytes, compared in constant time. The file is written whole or not at all, and one that is empty, shorter than 32 hex characters or holds anything else is replaced, never accepted |
| Another program faking hook events | The hook listener is on 127.0.0.1 and has a secret of its own, made from the token. That secret sits in Claude Code's `settings.json` (which the installer makes readable by you only) and opens nothing else |
| A request value read as an option or a path | Zod on every body, parameter and query; ids never start with a dash and are never `.` or `..`; a prompt that starts with a dash is passed as text; `--` before links |
| A quick answer landing on another question | The page sends the whole screen you answered from. The server presses the key only if the session's screen still reads the same, and compares the dialog, command included, once more right before the key. A question that does not fit on the screen can only be answered in the terminal |
| An approval that hides part of a command | The card shows every row of the dialog, and characters that cannot be seen are shown as marks. A question with characters that terminals do not all count alike (those, loose accents, joined emoji, rare symbols), or one Claude Code says it cannot show in full, is answered in the terminal |
| Typed text, a command or a file path answering an open question | Messages and commands go out only while the session's own input box is on screen; paths wait while a list of choices is |
| A paste that runs by itself | Control characters other than tabs and line breaks are removed from pasted text, and from text a program copies to your clipboard, so a paste cannot end early. In a program that does not know bracketed paste, a line break in the text still counts as Enter |
| Session output reaching the page as terminal codes | Previews are rebuilt by a small screen model (`src/screen.ts`) that keeps text and colour only. The live terminal is xterm.js; a program may set the clipboard only within three seconds of your click or key there, and can never read it |
| A folder used where it should not be | `safeFolder()`: links resolved first, then inside your home folder and not in a place that holds sign-ins and keys. It guards browsing, adding, starting in a folder you pick, and continuing a conversation outside your projects. Inside a project you added, the project is the limit |
| Claude working in a folder you did not agree to | A folder you open or add waits until you say yes to "Let Claude work in this folder?". A project made from a template is allowed without a question; a cloned one is listed, but asks first. For New session and Continue, Claude Code itself refuses a folder that was not allowed. The Claude app cannot be switched on before the yes. Yes sets one flag for each folder named in the question, for one account, and covers folders inside it that are not repositories of their own |
| A conversation or status file naming another file | Conversation files are found by listing Claude Code's own folders; reads refuse links and stop at fixed sizes; the folder in a conversation counts only if it matches where the file is kept. A status file is opened by its session's checked id, and only a few checked fields of it are used |
| A cloned repository reading or writing outside itself | Logos and task cards must really sit inside the project, and only a card's plain id and file name (letters, digits, dots, dashes, underscores) or a checked github.com address reach a prompt; the create job never writes through a link the repository brought |
| A hostile SVG logo | Shown in an `<img>` only, served with a sandboxing policy; uploads with script in them are refused |
| A hostile upload | See Added files |
| "Open in editor" opening something else | The file must really be inside the project, and only an editor is started (PhpStorm, VS Code, VSCodium, Cursor), never the desktop's default application |
| Stopping the wrong process | The PID comes from Claude Code, and user, program and start time are checked again right before the signal |
| A changed update | See Updates |

## Updates

The updater runs code from the internet as you, so it trusts one thing: a signature by the maintainer's key.

- The address is fixed in `src/update-source.ts`; no setting, request or environment variable changes it.
  Only HTTPS, no redirects, and your user-wide and machine-wide git settings, hooks and credential helpers
  are not used. Settings in this copy's own `.git/config` and proxy variables do apply; the signature is
  checked whatever they say.
- The newest commit must have a good SSH signature by a key in the `update-signers` file **of the installed
  version**. Any other signature, PGP included, counts as none. It is checked when found and again at the
  switch.
- It only moves forward, only on an unchanged `main`, and never writes over a file of yours, ignored files
  included. Going back uses `git reset --keep`, which refuses to touch changed files.
- The new version is built and started beside the running one, in demo mode with a config folder of its own,
  before anything is replaced. Two failed starts bring the old version back.
- Off means off: an update that was waiting is dropped at the next start.

Limits: everything it installs runs with your rights, including packages' code during the build; the first
install is not covered by the signature; someone who can push but not sign can hold updates back, or make
installs download data that is then refused.

## Added files

Files you pick, paste or drop are streamed to `~/.config/command-center/uploads/` (readable by you only) and
their path is typed into the message. Names are rebuilt from letters, digits, dots, dashes and underscores
plus a random part, so a path is safe to type. Limits: 50 MB a file, 8 MB a picture, 1 GB for the
folder, and 512 MB must stay free on the disk. The server takes 4 files at a time, and the page lets you add
20 in one go. Pictures must start like the picture they claim to be. Nothing
is run, unpacked or served back. Files older than a week are removed when the next one is added.

**Claude reads what is in the file.** A document can hold instructions meant for Claude. Nothing here checks
for that: add files you trust, and keep permission prompts on for the others.

## Folders

`safeFolder()` refuses, with everything inside them: every `~/.claude*` folder and each account's folder,
Command Center's own config, and the usual homes of keys, sign-ins and autostart entries (`.ssh`, `.gnupg`,
cloud and container tools, password stores, browser profiles, `gh`, `rclone`, `.local/bin`, systemd and
autostart folders and more; the list is `DENIED` in `src/folders.ts`), plus any folder named `.ssh`,
`.gnupg`, `.git`, `secrets` or `.secrets`. It is a list: a secret you keep elsewhere is not covered. Listings
hold folder names only, at most 400. The search for repositories looks three levels deep, skips hidden
folders and follows no links.

## Conversation files

The activity view reads the end of the files of sessions that are listed right now; History reads the start
and end of every conversation file, and one you open in steps of 384 KB, at most 3 MB for a page. What leaves
the server is titles, times, folders, your messages and Claude's answers as plain text, to-do lists, agents'
names, tasks and last message, and tool calls as one-line labels. Tool results and thinking are left out.
Only titles are copied to disk, which for a chat can be the start of its first message. A conversation file
is never changed.

## Desktop app

A browser window: context isolation and sandbox on, no Node in the page, one call to the app (`setTheme`),
other sites open in your browser, and only notifications, clipboard and full screen are allowed. It signs in
from the token file. On Linux, for an address on this computer, it does so only after checking that the
server on that port is run by you; an address you set in `CC_URL` on another machine is trusted as given. On Ubuntu 24.04 and
later it runs without Chromium's sandbox until you install the AppArmor profile.

## Android app

It loads the paired console only; other links open in the browser, and other kinds of links do nothing. A
pairing link asks first and shows the address. The page can reach five calls: read and set the mute, the
app's version, look for an update, and the clipboard's picture. None returns the token. Updates come only
from the paired console, must be this app and newer, and Android refuses any build not signed with the same
key. The token is kept in the app's private storage, out of backups and phone transfers.

## Windows

Experimental, and never run on a real Windows PC ([WINDOWS.md](WINDOWS.md)), so take this as how it is meant to work.
The same controls, with Windows' own means: an access list on the config
folder instead of file modes, read back at every start, and no start when anyone else is let in; only `.exe` programs by full
path; plain drive paths only; a longer list of refused folders; the owner of a process checked by SID and start time.
The server, its supervisor and the command line talk through files in the private config folder, not through a port.

## Not protected against

- Programs that already run as you, Claude included. They can read the token and change the code.
- Someone who reads the traffic when you use it over a network: it is plain HTTP.
- Another user of the computer who listens on the port while Command Center is stopped: your browser would
  send them the sign-in cookie. Over a network, any other server on the same address gets it too.
- A person at your unlocked phone or computer.
- A mistake or ill will of the maintainer, or a stolen signing key.
- What Claude does once you let it work without asking.
