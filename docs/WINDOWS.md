# Windows (experimental)

**This has never been run on a real Windows PC.** Parts of it may not work, the protections included. Do not use it on
a computer that matters.

Command Center was written on Linux and for Linux. The Windows version was written without a Windows computer:
its rules are covered by tests that run on any system. If you try it, `bun scripts/windows-check.ts` says in a
minute what works on your computer.

It is native Windows: no WSL, no virtual machine.

## What you need

- Windows 10 version 1809 or newer, 64-bit. Windows 11 24H2 or newer is better: older ones pass on no mouse
  (Windows 10) and can take a moment to close a terminal.
- [Claude Code](https://code.claude.com/docs/en/setup) from its own installer, signed in once. Installed with npm
  it is a `.cmd` file, which Command Center does not start (see Security below).
- [Git for Windows](https://git-scm.com/download/win).
- A normal PowerShell window, not one that runs as administrator.

## Install

```powershell
irm https://raw.githubusercontent.com/trongio/command-center-oss/main/install.ps1 | iex
```

With options, or to read it first:

```powershell
irm https://raw.githubusercontent.com/trongio/command-center-oss/main/install.ps1 -OutFile install.ps1
notepad install.ps1
powershell -ExecutionPolicy Bypass -File install.ps1 -NoUpdates
```

`-NoUpdates`, `-NoHooks`, `-NoStatusline`, `-Dir FOLDER`, `-Yes`, `-From URL`, `-Uninstall` (with `-Config` for
its settings too). Running it again is safe.

## Use

In the program's folder (`command-center` in your user folder):

| Command | |
|---|---|
| `bun scripts/win.ts url` | the sign-in link |
| `bun scripts/win.ts status` | is it running |
| `bun scripts/win.ts restart`, `stop`, `start` | |
| `bun scripts/win.ts logs` | also `logs supervisor`, `logs rc-<project>` |
| `bun scripts/win.ts updates off` | automatic updates |
| `bun scripts/win.ts hooks` | after adding an account |

## What is different from Linux

| Linux | Windows |
|---|---|
| systemd user services | a scheduled task, "Command Center", starts `src/win/supervisor.ts` when you sign in. It keeps the server and the Claude app services running, and writes logs to `logs` in the config folder. If the task cannot be made, an entry in your sign-in programs does it |
| `bash -l` as the plain terminal | PowerShell 7 if you have it, else Windows PowerShell |
| terminals through a PTY | through ConPTY, which redraws in its own way |
| files for the owner only (mode 0600) | an access list on the config folder: you and Windows itself (SYSTEM). An administrator can still take it |
| processes from `/proc` | from Windows' own list (CIM), through PowerShell, which takes about a second when you stop a session |
| stopping a session in a terminal window asks it to end | it ends at once: Windows has no such request |
| `bin/cc-statusline` | `scripts/statusline.ts`, the same line and files |
| desktop app, `bin/hub`, `just` commands, firewall script | not there. Use the page in a browser |

Everything else, the page included, is the same code.

## Security

[SECURITY.md](SECURITY.md) and [KNOWN-RISKS.md](KNOWN-RISKS.md) apply here too. In addition:

- **Only real `.exe` programs are started,** found in a full folder on `PATH`, never in the current one. A `.cmd`
  or `.bat` file is run by `cmd.exe`, which reads the arguments a second time: a prompt or a file name could then
  run a command. So `claude`, `gh` and others installed as `.cmd` count as missing.
- **Folders:** only plain drive paths. Network shares, device paths (`\\?\`, `\\.\`), paths relative to a drive
  (`C:x`), streams (`file:x`) and names Windows reads as another one (`nul`, `x.`) are refused. Links, junctions
  and short names (`PROGRA~1`) are followed first and then checked, without regard to case.
- **Refused folders** are those of Linux plus all of `AppData`, OneDrive's Personal Vault, and the folders of
  PowerShell profiles (`WindowsPowerShell` anywhere, `PowerShell` in a Documents folder).
- **The port** is taken on `127.0.0.1` and `[::1]`, as on Linux, and not shared: another program that asks for the
  same port should be refused. Nothing is opened to the network, so Windows
  Firewall should not ask.
- **It lives in your user folder,** and the installer accepts no other place: elsewhere on a drive other users may
  usually change files, and this program starts each time you sign in.
- **The config folder** has to belong to you and let in nobody but you and SYSTEM. That is read back at every start,
  and the server does not start otherwise. Reading it needs Windows PowerShell, so on a computer where a company
  blocks that, Command Center does not run.
- **Antivirus** can hold files for a moment. Writes are tried again; an update that cannot move its files goes
  back to the version before.

## Take it out

```powershell
powershell -ExecutionPolicy Bypass -File "$HOME\command-center\install.ps1" -Uninstall
```

By hand: `bun scripts/install-statusline.ts --remove`, `bun scripts/install-hooks.ts --remove`,
`bun scripts/win.ts stop`, delete the task "Command Center" with a number behind it in Task Scheduler (and the value of the same name under
`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, if it is there), then the program's folder and
`.config\command-center` in your user folder.

## What has been tried

| | |
|---|---|
| On Linux, with Windows rules | paths, refused folders, finding programs, command lines, process checks, the scheduled task's text, the status line, the uninstall check, the supervisor with stand-ins and with the real server in demo mode |
| PowerShell 7 on Linux | `install.ps1` is read without errors and uses only what Windows PowerShell 5.1 knows |
| Under Wine on Linux, which is not Windows | Bun's Windows build runs the server: it builds the page, starts, restarts and stops through the supervisor, refuses the folders it should, asks about trust, and starts sessions, a Claude app service and a live terminal with a stand-in for `claude.exe`. Wine has no PowerShell, no access lists and no scheduled tasks, so those parts were not reached |
| On Windows Server 2025, once, the tests only | 177 tests passed. **The server refused to start:** it makes its config folder private and found that others still had access to it. That step was written anew since (`src/win/acl.ts`) and has not been tried again |
| On a real Windows PC | nothing yet. Start with `bun scripts/windows-check.ts` |
