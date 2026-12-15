import { readFileSync, readlinkSync, statSync } from "node:fs";
import { basename } from "node:path";
import { WIN } from "./platform";
import { ME, processTable } from "./win/procs";

/**
 * Ending a session by its process. A PID only ever comes from `claude agents --json` for that
 * account, read again right before the signal, and is checked against /proc first: it must be ours,
 * it must be the Claude binary, it must not be Command Center or one of its parents, and it must not
 * be the main chat. Nothing here matches processes by name.
 */

/** What /proc says about one process. Null when it is gone or unreadable. `exe` is where /proc/<pid>/exe points, when readable. */
export type Proc = { pid: number; ppid: number; uid: number; start: string; argv: string[]; exe?: string };

export function readProc(pid: number): Proc | null {
  if (!Number.isInteger(pid) || pid <= 1) return null;
  try {
    const argv = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean);
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // The name in brackets may hold spaces and parentheses; the fields after the last ")" do not.
    const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    let exe: string | undefined;
    try {
      exe = readlinkSync(`/proc/${pid}/exe`);
    } catch {}
    return { pid, ppid: Number(rest[1]), uid: statSync(`/proc/${pid}`).uid, start: rest[19] ?? "", argv, ...(exe ? { exe } : {}) };
  } catch {
    return null;
  }
}

/** Who this is, in the terms of `Proc.uid`. */
export const myUid = () => (WIN ? ME : (process.getuid?.() ?? -1));

/**
 * A way to read processes: /proc one by one, or on Windows the list of all of them as it was a moment ago. `want` are
 * the ones whose owner has to be known.
 */
export async function reader(want: number[]): Promise<(pid: number) => Proc | null> {
  if (!WIN) return readProc;
  const table = await processTable(want);
  return (pid) => table.get(pid) ?? null;
}

const nameOf = (path: string) => basename(path.replace(/\\/g, "/")).toLowerCase();

/** The Claude Code binary: `claude` on the PATH, or a version file it runs (`.../claude/versions/2.1.333`). */
export function isClaudeArgv(argv: string[]): boolean {
  const a0 = argv[0] ?? "";
  return basename(a0) === "claude" || nameOf(a0) === "claude.exe" || /[\\/]claude[\\/]versions[\\/][^\\/\s]+$/.test(a0);
}

/**
 * The binary itself is Claude Code: a version file (an updated install leaves the old one " (deleted)"), or on Windows
 * claude.exe. The Claude desktop app is called Claude.exe too and sits in folders of its own.
 */
export function isClaudeExe(exe: string | undefined): boolean {
  if (!exe) return false;
  if (nameOf(exe) === "claude.exe") return !/[\\/](AnthropicClaude|WindowsApps)[\\/]/i.test(exe);
  return /[\\/]claude[\\/]versions[\\/][^\\/\s]+( \(deleted\))?$/.test(exe);
}

/**
 * A Claude Code process. Background sessions from a pre-started spare rename themselves
 * (`claude bg-spare ...` as one argv[0]), so the binary behind /proc/<pid>/exe counts too.
 */
export function isClaudeProc(p: Pick<Proc, "argv" | "exe">): boolean {
  // On Windows the program's path comes from the system, and what a process says of itself does not count.
  if (p.exe && /^[A-Za-z]:\\/.test(p.exe)) return isClaudeExe(p.exe);
  return isClaudeArgv(p.argv) || isClaudeExe(p.exe);
}

/** `claude remote-control ... --name <repo>`: the host's name, or null when the argv is not a Remote Control host. */
export function rcHostName(argv: string[]): string | null {
  if (!isClaudeArgv(argv) || !argv.includes("remote-control")) return null;
  const i = argv.indexOf("--name");
  if (i >= 0 && argv[i + 1]) return argv[i + 1];
  const eq = argv.find((x) => x.startsWith("--name="));
  return eq ? eq.slice(7) : "";
}

/** How a listed session runs, read from its process and its parent. */
export type Via = "background" | "remote-control" | "terminal";

/** A session spawned by a Remote Control host: the Claude binary in print mode with an SDK URL, whose parent is the host. */
export function isRcChild(argv: string[], parentArgv: string[] | null): boolean {
  return isClaudeArgv(argv) && argv.includes("--print") && argv.some((x) => x === "--sdk-url" || x.startsWith("--sdk-url=")) && argv.some((x) => x === "--session-id" || x.startsWith("--session-id=")) && !!parentArgv && rcHostName(parentArgv) !== null;
}

export type Target = { pid: number; kind: "interactive" | "background" };
export type Checked = { ok: true; pid: number; start: string; via: Via; rcHost: string | null } | { ok: false; error: string };

/**
 * May this process be signalled as this session? Pure: everything it needs is passed in, so the rules
 * are tested without a real process. `protectedPids` holds Command Center and its parents.
 */
export function checkTarget(t: Target, p: Proc | null, parent: Proc | null, me: { uid: number; protectedPids: Set<number> }): Checked {
  if (!p) return { ok: false, error: "That process has already ended." };
  if (me.protectedPids.has(p.pid)) return { ok: false, error: "That process is Command Center itself. It is not stopped from here." };
  if (p.uid !== me.uid) return { ok: false, error: "That process belongs to another user." };
  if (!isClaudeProc(p)) return { ok: false, error: "That process is no longer a Claude session. Nothing was stopped." };
  if (rcHostName(p.argv) !== null) return { ok: false, error: "That process is a Remote Control host, not a session." };
  if (t.kind === "background") return { ok: true, pid: p.pid, start: p.start, via: "background", rcHost: null };
  if (isRcChild(p.argv, parent?.argv ?? null)) return { ok: true, pid: p.pid, start: p.start, via: "remote-control", rcHost: rcHostName(parent!.argv) || null };
  return { ok: true, pid: p.pid, start: p.start, via: "terminal", rcHost: null };
}

/** Command Center and every process above it, which nothing here may signal. */
export function ancestors(pid = process.pid, read: (pid: number) => Proc | null = readProc): Set<number> {
  const out = new Set<number>();
  for (let p: number | undefined = pid, i = 0; p && p > 1 && i < 64; i++) {
    out.add(p);
    p = read(p)?.ppid;
  }
  return out;
}

/** True while the same process (same PID and start time) is still there. A reused PID counts as gone. */
export function sameProcAlive(pid: number, start: string, read: (pid: number) => Proc | null = readProc): boolean {
  const p = read(pid);
  return !!p && p.start === start && !zombie(pid);
}

function zombie(pid: number): boolean {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) === "Z";
  } catch {
    return false;
  }
}

const inUse = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Waits up to `ms` for the process to end. */
export async function waitGone(pid: number, start: string, ms: number): Promise<boolean> {
  if (WIN) {
    // Asking for the whole list is slow here, so first only whether the number is in use.
    for (const until = Date.now() + ms; Date.now() < until; await Bun.sleep(200)) if (!inUse(pid)) return true;
    return !sameProcAlive(pid, start, await reader([pid]));
  }
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (!sameProcAlive(pid, start)) return true;
    await Bun.sleep(200);
  }
  return !sameProcAlive(pid, start);
}

/** How a session runs, for its card: read from /proc, cheap, never throws. */
export function viaOf(kind: "interactive" | "background", pid: number | undefined): { via?: Via; rcHost?: string } {
  if (!pid) return {};
  if (WIN) return viaWindows(kind, pid);
  return viaFrom(kind, pid, readProc);
}

function viaFrom(kind: "interactive" | "background", pid: number, read: (pid: number) => Proc | null): { via?: Via; rcHost?: string } {
  const p = read(pid);
  if (!p) return {};
  const c = checkTarget({ pid, kind }, p, read(p.ppid), { uid: p.uid, protectedPids: new Set() });
  return c.ok ? { via: c.via, ...(c.rcHost ? { rcHost: c.rcHost } : {}) } : {};
}

// On Windows the list is read in the background, at most every 20 seconds and when there is a process not seen before.
// One reading answers for all of them, and is forgotten after ten minutes: a number can be given out again.
const vias = new Map<string, { at: number; got: { via?: Via; rcHost?: string } }>();
const unknown = new Map<string, { kind: "interactive" | "background"; pid: number }>();
let asked = 0;
function viaWindows(kind: "interactive" | "background", pid: number) {
  const key = `${kind}:${pid}`;
  const known = vias.get(key);
  if (known && Date.now() - known.at < 600_000) return known.got;
  unknown.set(key, { kind, pid });
  if (Date.now() - asked > 20_000) {
    asked = Date.now();
    const wanted = [...unknown];
    unknown.clear();
    void reader([]).then((read) => {
      if (vias.size > 500) vias.clear();
      for (const [k, u] of wanted) {
        const got = viaFrom(u.kind, u.pid, read);
        // No answer is not kept: it is asked for again.
        if (got.via) vias.set(k, { at: Date.now(), got });
      }
    });
  }
  return known?.got ?? {};
}
