// Processes on Windows, read once for all of them through CIM (the counterpart of /proc in src/procs.ts).
// PowerShell takes a good part of a second, so the list is read only when a session is about to be stopped, and in
// the background for the "runs in a terminal window" label.
import type { Proc } from "../procs";
import { powershellCommand, powershellEnv } from "../platform";

/** Splits a command line the way Windows programs do (the rules of CommandLineToArgvW). */
export function splitCommandLine(line: string): string[] {
  const out: string[] = [];
  let i = 0;
  // The program's own name: quotes only, no escapes.
  if (line[0] === '"') {
    const end = line.indexOf('"', 1);
    out.push(line.slice(1, end < 0 ? undefined : end));
    i = end < 0 ? line.length : end + 1;
  } else {
    while (i < line.length && !/\s/.test(line[i])) i++;
    out.push(line.slice(0, i));
  }
  while (i < line.length) {
    while (i < line.length && /\s/.test(line[i])) i++;
    if (i >= line.length) break;
    let arg = "";
    let quoted = false;
    for (; i < line.length; i++) {
      let slashes = 0;
      while (line[i] === "\\") slashes++, i++;
      if (line[i] === '"') {
        arg += "\\".repeat(Math.floor(slashes / 2));
        if (slashes % 2) arg += '"';
        else if (quoted && line[i + 1] === '"') (arg += '"'), i++;
        else quoted = !quoted;
        continue;
      }
      arg += "\\".repeat(slashes);
      if (i >= line.length || (!quoted && /\s/.test(line[i]))) break;
      arg += line[i];
    }
    out.push(arg);
  }
  return out;
}

type Row = { p: number; q: number; e: string | null; c: string | null; t: string | null; m: boolean };

/** Reads every process. `m`: it belongs to the user who asks, by SID, looked up only for what has a readable command line. */
const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$want = @(WANT)
$rows = Get-CimInstance Win32_Process | ForEach-Object {
  $mine = $false
  if ($want -contains [int]$_.ProcessId) { $mine = ((Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid).Sid -eq $me) }
  $t = $null; if ($_.CreationDate) { $t = [string]$_.CreationDate.ToUniversalTime().Ticks }
  [pscustomobject]@{ p = [int]$_.ProcessId; q = [int]$_.ParentProcessId; e = $_.ExecutablePath; c = $_.CommandLine; t = $t; m = $mine }
}
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
ConvertTo-Json -Compress -InputObject @($rows)
`;

/** The user ids `checkTarget()` compares: 0 is the owner, 1 is anyone else or not known. */
export const ME = 0;

/** The table from the script's answer. A parent that started after its child is another process with a used number. */
export function parseTable(json: string): Map<number, Proc> {
  const out = new Map<number, Proc>();
  let rows: Row[] = [];
  try {
    const got = JSON.parse(json);
    rows = Array.isArray(got) ? got : [got];
  } catch {
    return out;
  }
  for (const r of rows) {
    if (!r || !Number.isInteger(r.p) || r.p <= 0) continue;
    out.set(r.p, { pid: r.p, ppid: Number(r.q) || 0, uid: r.m === true ? ME : 1, start: String(r.t ?? ""), argv: r.c ? splitCommandLine(r.c) : [], ...(r.e ? { exe: r.e } : {}) });
  }
  for (const p of out.values()) {
    const up = out.get(p.ppid);
    if (up && (!up.start || !p.start || BigInt(up.start) > BigInt(p.start))) p.ppid = 0;
  }
  return out;
}

/** Every process now, with the owner checked for the ones in `want`. Empty when PowerShell did not answer. */
export async function processTable(want: number[]): Promise<Map<number, Proc>> {
  const ids = want.filter((n) => Number.isInteger(n) && n > 0).join(",");
  const script = SCRIPT.replace("WANT", ids);
  // Not there, or not allowed to run on this computer: nothing is known about any process then, and nothing is ended.
  try {
    return await readTable(script);
  } catch {
    return new Map();
  }
}

async function readTable(script: string) {
  const p = Bun.spawn(powershellCommand(script), { env: powershellEnv(), stdin: "ignore", stdout: "pipe", stderr: "ignore", windowsHide: true });
  const timer = setTimeout(() => p.kill(), 15_000);
  const out = await new Response(p.stdout).text();
  clearTimeout(timer);
  return (await p.exited) === 0 ? parseTable(out) : new Map<number, Proc>();
}
