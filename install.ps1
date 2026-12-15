# Installs Command Center, a web console for Claude Code, on Windows for the user who runs it. EXPERIMENTAL: it
# has never been run on a real Windows PC. docs/WINDOWS.md says what has been tried. No administrator rights.
#
#   irm https://raw.githubusercontent.com/trongio/command-center-oss/main/install.ps1 | iex
#
# With options:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/trongio/command-center-oss/main/install.ps1))) -NoUpdates
#
#   -Dir FOLDER      where to put it (default: command-center in your user folder)
#   -Yes             ask nothing: hooks and status line are added, missing programs are not installed
#   -NoUpdates       switch automatic updates off
#   -NoHooks         leave Claude Code's settings alone: no hooks
#   -NoStatusline    no status line either
#   -From URL        take the code from another address (a fork, a local copy)
#   -Uninstall       take everything out again, keeping your settings and projects (-Config: those settings too)
#
# Everything is in one function and the last line starts it, so a download that is cut off runs nothing.
param(
  [string]$Dir = '', [string]$From = '', [switch]$Yes, [switch]$NoUpdates, [switch]$NoHooks, [switch]$NoStatusline, [switch]$Uninstall, [switch]$Config
)

function Install-CommandCenter {
  param([string]$Dir, [string]$From, [bool]$Yes, [bool]$NoUpdates, [bool]$NoHooks, [bool]$NoStatusline, [bool]$Uninstall, [bool]$Config)
  $ErrorActionPreference = 'Stop'
  # Where the code comes from. scripts/set-repo.sh changes this line together with install.sh.
  $RepoUrl = 'https://github.com/trongio/command-center-oss.git'
  # The Bun version this was tested with; only used when Bun is missing and you say yes to installing it.
  $BunVersion = '1.3.14'
  $BunAtLeast = [version]'1.3.5'

  function Stop-With([string]$Why) { throw "install: $Why" }
  function Confirm-Step([string]$Question) {
    if ($Yes) { return $true }
    $answer = Read-Host "$Question [Y/n]"
    return ($answer -eq '' -or $answer -match '^[Yy]')
  }
  # A real .exe on PATH. A .cmd (npm makes those) is never used: cmd.exe would read its arguments a second time.
  function Find-Exe([string]$Name) {
    $c = Get-Command "$Name.exe" -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return $c.Source }
    return $null
  }
  function Invoke-Program([string]$Exe, [string[]]$Arguments) {
    # Shown, not returned: what a function prints would become part of its answer.
    & $Exe @Arguments | Out-Host
    return ($LASTEXITCODE -eq 0)
  }

  if ($env:OS -ne 'Windows_NT') { Stop-With 'this is for Windows. On Linux use install.sh.' }
  if ($PSVersionTable.PSVersion -lt [version]'5.1') { Stop-With 'PowerShell 5.1 or newer is needed.' }
  if (-not [Environment]::Is64BitOperatingSystem) { Stop-With 'a 64-bit Windows is needed.' }
  if ([Environment]::OSVersion.Version.Build -lt 17763) { Stop-With 'Windows 10 version 1809 or newer is needed.' }
  $who = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if ($who.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Stop-With 'do not run this as administrator: Command Center runs as you. Open a normal PowerShell window.' }

  $homeDir = [Environment]::GetFolderPath('UserProfile')
  if (-not $Dir) { $Dir = Join-Path $homeDir 'command-center' }
  if (-not [IO.Path]::IsPathRooted($Dir)) { $Dir = Join-Path (Get-Location).Path $Dir }
  $Dir = [IO.Path]::GetFullPath($Dir)
  $Dir = $Dir.TrimEnd('\')
  # Elsewhere on a drive other users may usually change files, and this program starts each time you sign in.
  if (-not $Dir.StartsWith($homeDir.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { Stop-With "choose a folder inside your user folder ($homeDir)." }
  if (-not $From) { $From = $RepoUrl }
  $env:PATH = (Join-Path $homeDir '.local\bin') + ';' + (Join-Path $homeDir '.bun\bin') + ';' + $env:PATH

  if ($Uninstall) {
    $bun = Find-Exe 'bun'
    if (-not $bun) { Stop-With 'bun.exe is gone, so this cannot run. docs\WINDOWS.md says how to take it out by hand.' }
    if (-not (Test-Path -LiteralPath (Join-Path $Dir 'scripts\win.ts'))) { Stop-With "there is no Command Center in $Dir (say where with -Dir)." }
    Write-Host 'This takes out the scheduled task and what was added to Claude Code''s settings.'
    Write-Host 'Your projects, Claude Code, its sessions and your accounts stay.'
    if ($Config) { Write-Host 'Command Center''s own settings are deleted too.' } else { Write-Host 'Command Center''s own settings stay (-Config deletes them too).' }
    if (-not (Confirm-Step 'Go on?')) { Stop-With 'Nothing was changed.' }
    $arguments = @((Join-Path $Dir 'scripts\win.ts'), 'uninstall')
    if ($Config) { $arguments += '--config' }
    if (Confirm-Step "Delete the program's folder $Dir too, when nothing in it is yours?") { $arguments += '--delete' }
    Set-Location -LiteralPath $homeDir
    if (-not (Invoke-Program $bun $arguments)) { Stop-With 'it was not taken out completely; see above.' }
    return
  }
  if ($From -match 'github\.com/OWNER/') { Stop-With 'this copy has no address to download from yet. Give one with -From.' }

  Write-Host 'EXPERIMENTAL: the Windows version has never been run on a real Windows PC. Parts of it may not work, its' -ForegroundColor Yellow
  Write-Host 'protections included. docs\WINDOWS.md says what has been tried.' -ForegroundColor Yellow
  Write-Host "Command Center will be set up for $env:USERNAME, on this computer only (http://127.0.0.1)."
  Write-Host ''
  Write-Host 'It creates:'
  Write-Host "  $Dir  (the program, from $From)"
  Write-Host "  $homeDir\.config\command-center  (its settings and the key for the sign-in link, readable by you only)"
  Write-Host '  a scheduled task "Command Center"  (starts it when you sign in, with normal rights)'
  Write-Host ''
  Write-Host 'It asks before it changes Claude Code''s own settings (hooks, status line) and keeps a copy of the file.'
  if (-not $NoUpdates) {
    Write-Host ''
    Write-Host 'Automatic updates are ON: after each start it fetches the newest signed version, tests it and restarts'
    Write-Host 'into it, without asking. Off: -NoUpdates now, or later in Settings.'
  }
  Write-Host ''

  $git = Find-Exe 'git'
  if (-not $git) { Stop-With 'Git is not installed. Install Git for Windows (https://git-scm.com/download/win), open a new window, then run this again.' }
  if (-not (Find-Exe 'claude')) { Stop-With 'Claude Code (claude.exe) is not installed. Install it with its own installer and sign in once (run: claude), then run this again: https://code.claude.com/docs/en/setup' }
  $bun = Find-Exe 'bun'
  $have = $null
  if ($bun) { $have = [version]((& $bun --version) -replace '[^0-9.].*$', '') }
  if (-not $bun -or $have -lt $BunAtLeast) {
    if ($bun) { Write-Host "Bun $have is older than $BunAtLeast, which Command Center needs." } else { Write-Host 'Bun, the program that runs Command Center, is not installed.' }
    if ($Yes) { Stop-With 'install Bun first (https://bun.sh/docs/installation), then run this again.' }
    if (-not (Confirm-Step "Install Bun $BunVersion into $homeDir\.bun with the official installer from bun.sh?")) { Stop-With 'Command Center needs Bun. Nothing was changed.' }
    & ([scriptblock]::Create((Invoke-RestMethod 'https://bun.sh/install.ps1'))) -Version $BunVersion
    $bun = Join-Path $homeDir '.bun\bin\bun.exe'
    if (-not (Test-Path -LiteralPath $bun)) { Stop-With 'Bun''s installer did not put bun.exe in place.' }
  }
  if (-not (Confirm-Step 'Go on with the experimental version?')) { Stop-With 'Nothing was changed.' }

  if (Test-Path -LiteralPath (Join-Path $Dir '.git')) {
    if (-not (Test-Path -LiteralPath (Join-Path $Dir 'src\update-source.ts'))) { Stop-With "$Dir is another git repository. Choose a different folder with -Dir." }
  } else {
    if ((Test-Path -LiteralPath $Dir) -and (Get-ChildItem -LiteralPath $Dir -Force | Select-Object -First 1)) { Stop-With "$Dir is not empty. Choose a different folder with -Dir." }
    $env:GIT_TERMINAL_PROMPT = '0'
    # Files exactly as they were published: the updater refuses a copy whose files look changed.
    if (-not (Invoke-Program $git @('clone', '--quiet', '--branch', 'main', '--config', 'core.autocrlf=false', '--config', 'core.longpaths=true', '--', $From, $Dir))) { Stop-With "could not download the code from $From." }
  }
  Push-Location -LiteralPath $Dir
  try {
    if (-not (Invoke-Program $bun @('install', '--frozen-lockfile'))) { Stop-With 'installing its packages failed. Run this again to retry.' }
    if (-not $NoHooks -and (Confirm-Step 'Add hooks to Claude Code''s settings.json, so the page shows at once when a session waits for you?')) { [void](Invoke-Program $bun @('scripts/install-hooks.ts')) }
    if (-not $NoStatusline -and (Confirm-Step 'Set a status line in Claude Code, so the page shows usage, model and cost? One you already have is kept.')) { [void](Invoke-Program $bun @('scripts/install-statusline.ts')) }
    $arguments = @('scripts/win.ts', 'setup')
    if ($NoUpdates) { $arguments += '--no-updates' }
    if (-not (Invoke-Program $bun $arguments)) { Stop-With 'it was installed but does not run; see above.' }
  } finally { Pop-Location }
  Write-Host ''
  Write-Host "Before you rely on it, read what it can do and its risks: $Dir\docs\KNOWN-RISKS.md"
  Write-Host "Take it out again with: powershell -ExecutionPolicy Bypass -File `"$Dir\install.ps1`" -Uninstall -Dir `"$Dir`""
}

Install-CommandCenter -Dir $Dir -From $From -Yes $Yes.IsPresent -NoUpdates $NoUpdates.IsPresent -NoHooks $NoHooks.IsPresent -NoStatusline $NoStatusline.IsPresent -Uninstall $Uninstall.IsPresent -Config $Config.IsPresent
