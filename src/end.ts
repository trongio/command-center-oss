import type { Account } from "./config";
import { type Session, listAccount, run } from "./claude";
import { isConductor } from "./conductor";
import { ancestors, checkTarget, myUid, reader, sameProcAlive, waitGone } from "./procs";
import type { ConductorInfo, LiveProcess } from "./types";

/** Which session: a background one by its short id, one in a terminal or started by Remote Control by its session id. */
export type SessionRef = { id?: string; sessionId?: string };

const matches = (s: Session, r: SessionRef) => (r.id ? s.id === r.id : !!r.sessionId && s.sessionId === r.sessionId);

/** Why this session is never stopped from here, or null. */
export function protectedReason(s: Session, conductor: ConductorInfo): string | null {
  if (!conductor.enabled) return null; // switched off: nothing starts it again, so it may be ended like any other
  if (isConductor(s) || (!!conductor.id && s.id === conductor.id && s.account === conductor.account)) return "This is the main chat. Restart it from its own terminal instead.";
  return null;
}

type Resolved = { s: Session | null; live: LiveProcess; start: string | null };

/** Lists the account again and reads the session's process from /proc. Nothing cached is trusted. */
export async function resolve(a: Account, ref: SessionRef, conductor: ConductorInfo): Promise<Resolved> {
  const none: LiveProcess = { listed: false, kind: null, alive: false, pid: null, via: null, rcHost: null, blocked: null };
  const { sessions, error } = await listAccount(a);
  if (error) throw new Error(error);
  const s = sessions.find((x) => matches(x, ref)) ?? null;
  if (!s) return { s, live: none, start: null };
  const base: LiveProcess = { ...none, listed: true, kind: s.kind, blocked: protectedReason(s, conductor) };
  if (!s.pid) return { s, live: base, start: null };
  const read = await reader([s.pid]);
  const p = read(s.pid);
  const c = checkTarget({ pid: s.pid, kind: s.kind }, p, p ? read(p.ppid) : null, { uid: myUid(), protectedPids: ancestors(process.pid, read) });
  if (!p) return { s, live: base, start: null };
  if (!c.ok) return { s, live: { ...base, alive: true, pid: s.pid, blocked: base.blocked ?? c.error }, start: null };
  return { s, live: { ...base, alive: true, pid: c.pid, via: c.via, rcHost: c.rcHost }, start: c.start };
}

export type EndResult = { ok: boolean; alive: boolean; already?: boolean; output: string };

/**
 * Ends a session. Stop: `claude stop <id>` for a background session, SIGTERM to its own PID for one in a
 * terminal or started by Remote Control (Windows has no such signal: there it ends at once). Force: SIGKILL to its PID. The PID is checked again right before
 * the signal; a process that changed in between is left alone.
 */
export async function endSession(a: Account, ref: SessionRef, force: boolean, conductor: ConductorInfo): Promise<EndResult> {
  const r = await resolve(a, ref, conductor);
  if (!r.s || !r.live.listed) return { ok: false, alive: false, output: "That session is no longer listed." };
  if (r.live.blocked) return { ok: false, alive: r.live.alive, output: r.live.blocked };
  if (!r.live.alive || !r.live.pid || !r.start) return { ok: true, alive: false, already: true, output: "It had already ended." };
  const pid = r.live.pid;
  const start = r.start;
  let output = "";
  if (!force && r.s.kind === "background" && r.s.id) {
    const res = await run(a, ["stop", r.s.id]);
    output = (res.out + res.err).trim();
  } else {
    // Same PID, same start time, same rules: otherwise the PID was reused and nothing is sent.
    const read = await reader([pid]);
    const again = read(pid);
    const c = checkTarget({ pid, kind: r.s.kind }, again, again ? read(again.ppid) : null, { uid: myUid(), protectedPids: ancestors(process.pid, read) });
    if (!c.ok || c.start !== start) return { ok: false, alive: sameProcAlive(pid, start, read), output: c.ok ? "The process changed. Nothing was stopped." : c.error };
    try {
      process.kill(pid, force ? "SIGKILL" : "SIGTERM");
    } catch (e) {
      output = String((e as Error).message ?? e);
    }
  }
  const gone = await waitGone(pid, start, force ? 2_000 : 5_000);
  return { ok: gone, alive: !gone, output: output || (gone ? "" : `Process ${pid} is still running.`) };
}
