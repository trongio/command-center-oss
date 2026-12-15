// The scheduled task that starts Command Center when the owner signs in to Windows, and the program line in it.
import { powershellCommand, powershellEnv, system32 } from "../platform";

/** Task names are shared by all users of a computer, so it carries the last part of the owner's SID. */
export const taskName = (sid: string) => `Command Center ${sid.split("-").at(-1)}`;
export const RUN_VALUE = "Command Center";
const xml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * conhost --headless gives the programs a console without a window, so nothing flashes up and the terminals inside
 * have what they need. Paths are quoted; a path cannot hold a quote on Windows.
 */
export const programLine = (bun: string, script: string, config?: string) => ({ exe: system32("conhost.exe"), args: `--headless "${bun}" "${script}"${config ? ` "${config}"` : ""}` });

/**
 * Starts a program line now, the way the task does. conhost --headless takes its standard handles as the pipes of a
 * pseudo console, so started from Bun (which always gives it handles, if only NUL) it reads the end at once and quits
 * without running anything. Start-Process gives it none. The line goes in through the environment, never into the script.
 */
export const startHidden = (l: { exe: string; args: string }, cwd: string) => ({
  argv: powershellCommand("Start-Process -FilePath $env:CC_START_EXE -ArgumentList $env:CC_START_ARGS -WorkingDirectory $env:CC_START_CWD -WindowStyle Hidden"),
  env: { ...powershellEnv(), CC_START_EXE: l.exe, CC_START_ARGS: l.args, CC_START_CWD: cwd },
});

/** Only for this user, with normal rights, when they sign in; never ended for running long or on battery. A second start is
 * allowed, because the supervisor itself lets only one run: something it once started may keep the first one "running". */
export function taskXml(o: { sid: string; exe: string; args: string; cwd: string }): string {
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Runs Command Center, the web console for your Claude Code sessions, while you are signed in.</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${xml(o.sid)}</UserId></LogonTrigger></Triggers>
  <Principals><Principal id="Owner"><UserId>${xml(o.sid)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>Parallel</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>false</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
    <RestartOnFailure><Interval>PT1M</Interval><Count>10</Count></RestartOnFailure>
  </Settings>
  <Actions Context="Owner"><Exec><Command>${xml(o.exe)}</Command><Arguments>${xml(o.args)}</Arguments><WorkingDirectory>${xml(o.cwd)}</WorkingDirectory></Exec></Actions>
</Task>
`;
}

/**
 * The status line command. Claude Code runs it in Git Bash, or in PowerShell when that is missing, so the line has to
 * mean the same in both: plain words without quotes, with forward slashes. A path with a space or another special
 * character cannot be written that way; then it goes through PowerShell, inside single quotes.
 */
export function statuslineCommand(bun: string, script: string): string | null {
  const [b, s] = [bun, script].map((p) => p.replace(/\\/g, "/"));
  if ([b, s].every((p) => /^[A-Za-z]:[A-Za-z0-9/._-]+$/.test(p))) return `${b} ${s}`;
  if ([b, s].every((p) => /^[A-Za-z]:[\p{L}\p{N}/._ ()-]+$/u.test(p))) return `powershell -NoProfile -Command "& '${b}' '${s}'"`;
  return null;
}
/** Exactly what this writes, from this folder or an earlier one: never a longer command of your own that uses the script. */
export const oursOnWindows = (c: string | undefined) => /^([A-Za-z]:[^\s'"]+bun\.exe [A-Za-z]:[^\s'"]+\/scripts\/statusline\.ts|powershell -NoProfile -Command "& '[^'"]+bun\.exe' '[^'"]+\/scripts\/statusline\.ts'")$/i.test(c ?? "");
