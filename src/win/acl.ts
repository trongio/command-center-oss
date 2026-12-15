// Files only the owner can read, the Windows way. File modes (0600) mean nothing there: access lists do, and new
// files take the one of their folder.
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { powershellCommand, powershellEnv, system32 } from "../platform";

const SID = /^S-1-5-21(-\d{1,10}){3,14}$|^S-1-12-1(-\d{1,10}){4}$/;
/** The SID in the answer of `whoami /user /fo csv /nh`: `"pc\name","S-1-5-21-..."`. */
export function sidIn(out: string): string | null {
  const sid = /"(S-[0-9-]+)"\s*$/.exec(out.trim())?.[1] ?? "";
  return SID.test(sid) ? sid : null;
}

let cached: string | null = null;
export function mySid(): string | null {
  if (cached) return cached;
  const r = Bun.spawnSync([system32("whoami.exe"), "/user", "/fo", "csv", "/nh"], { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 10_000 });
  return (cached = r.exitCode === 0 ? sidIn(r.stdout.toString()) : null);
}

/**
 * Gives the folder a new access list with two entries, the owner and Windows itself (S-1-5-18), and nothing from above.
 * The whole list is replaced: icacls can only add and take away entries, and what it did not know of stayed (seen on
 * Windows Server 2025).
 */
const LOCK = `$ErrorActionPreference='Stop'
$s=[Security.AccessControl.DirectorySecurity]::new(); $s.SetAccessRuleProtection($true,$false)
foreach($id in $env:CC_ACL_SID,'S-1-5-18'){ $s.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($id),'FullControl','ContainerInherit,ObjectInherit','None','Allow')) }
[IO.Directory]::SetAccessControl($env:CC_ACL_PATHS,$s)`;

const OTHERS = "it belongs to someone else";
/**
 * What is wrong with a security descriptor (SDDL), or null: it belongs to the owner (or the administrators), nothing is inherited from above
 * (for the folder itself), and nobody but the owner and Windows itself is let in.
 */
export function sddlProblem(sddl: string, sid: string, folder: boolean): string | null {
  // Windows writes the built-in administrator account as LA.
  const me = (s: string) => s === sid || (s === "LA" && sid.endsWith("-500"));
  const owner = /^O:([A-Z]{2}|S-[0-9-]+)/.exec(sddl)?.[1] ?? "";
  // What an administrator makes belongs to all of them. They can open anything anyway, and nobody else can make such a folder.
  if (!me(owner) && owner !== "BA") return OTHERS;
  // The list has to be understood to its end: an entry in another form could let someone in.
  const dacl = /D:([A-Z]*)((?:\([^()]*\))+)(?:S:.*)?$/.exec(sddl);
  if (!dacl) return "its access list is missing or not understood";
  if (folder && !dacl[1].includes("P")) return "it takes rights from the folder above";
  let mine = false;
  const others: string[] = [];
  for (const [, ace] of dacl[2].matchAll(/\(([^()]*)\)/g)) {
    const [type, , rights, , , who] = ace.split(";");
    if (type !== "A") return "its access list has an entry that is not understood";
    if (me(who)) mine ||= rights === "FA";
    else if (who !== "SY") others.push(who);
  }
  if (others.length) return `others have access to it (${[...new Set(others)].join(", ")})`;
  return mine ? null : "you do not have full access to it";
}

/**
 * The security descriptors of some paths, in order, or null. The paths go in through the environment, which is Unicode on
 * Windows (stdin is not), and .NET is asked directly, because the cmdlets for this do not load everywhere.
 */
const READ = `$ErrorActionPreference='Stop'
foreach($p in $env:CC_ACL_PATHS.Split([char]10)){ if([IO.Directory]::Exists($p)){$a=[IO.Directory]::GetAccessControl($p)}else{$a=[IO.File]::GetAccessControl($p)}; $a.GetSecurityDescriptorSddlForm('Owner,Group,Access') }`;
function sddlOf(paths: string[]): string[] | null {
  const r = Bun.spawnSync(powershellCommand(READ), { env: { ...powershellEnv(), CC_ACL_PATHS: paths.join("\n") }, stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 30_000 });
  const lines = r.stdout.toString().split(/\r?\n/).filter(Boolean);
  return r.exitCode === 0 && lines.length === paths.length ? lines : null;
}

/** True in an administrator window: what is made there belongs to the administrators, not to the owner. */
export function elevated(): boolean {
  const r = Bun.spawnSync([system32("whoami.exe"), "/groups", "/fo", "csv", "/nh"], { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 10_000 });
  return /S-1-16-(12288|16384)\b/.test(r.stdout.toString());
}

/** Makes a folder private and looks whether it is. Returns why not, or null. `secrets`: files in it that must be private too. */
export function lockDown(dir: string, secrets: string[] = []): string | null {
  const sid = mySid();
  if (!sid) return "Windows did not say who you are (whoami /user).";
  if (lstatSync(dir).isSymbolicLink()) return "it is a link";
  const paths = [dir, ...secrets.map((f) => join(dir, f)).filter((f) => existsSync(f))];
  const wrong = () => {
    const got = sddlOf(paths);
    return got ? (got.map((s, i) => sddlProblem(s, sid, i === 0)).find(Boolean) ?? null) : "its access list could not be read (PowerShell, Get-Acl)";
  };
  const before = wrong();
  if (!before) return null;
  // Someone else's folder can be opened again by them at any time, so it is not taken over.
  if (before === OTHERS) return before;
  // The folder first, so that nobody gets in meanwhile, then what is in it takes its rights from the folder.
  const locked = Bun.spawnSync(powershellCommand(LOCK), { env: { ...powershellEnv(), CC_ACL_PATHS: dir, CC_ACL_SID: sid }, stdin: "ignore", stdout: "ignore", stderr: "pipe", timeout: 30_000 });
  if (locked.exitCode !== 0) return `its access list could not be set (PowerShell ended with ${locked.exitCode})`;
  if (readdirSync(dir).length) {
    const r = Bun.spawnSync([system32("icacls.exe"), join(dir, "*"), "/reset", "/t", "/c", "/q"], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 60_000 });
    if (r.exitCode !== 0) return (r.stderr.toString() + r.stdout.toString()).trim().split("\n")[0] || `icacls ended with ${r.exitCode}`;
  }
  return wrong();
}
