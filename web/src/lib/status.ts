import type { HookEvent, Session, State } from "../../../src/types";
import { phaseOf } from "./format";

/**
 * The one status model. Every count and list on the page (the heading, the strip, project cards,
 * rows, the palette, the big-screen overview, the tab badges) reads from here, so they agree.
 * A session is in exactly one of these lists, by `phaseOf`.
 */
export type Tally = { waiting: Session[]; working: Session[]; finished: Session[]; failed: Session[]; idle: Session[] };

export function tally(sessions: Session[]): Tally {
  const t: Tally = { waiting: [], working: [], finished: [], failed: [], idle: [] };
  for (const s of sessions) {
    const p = phaseOf(s);
    if (p === "needs") t.waiting.push(s);
    else if (p === "working") t.working.push(s);
    else if (p === "done") t.finished.push(s);
    else if (p === "failed") t.failed.push(s);
    else t.idle.push(s);
  }
  return t;
}

/** The page's tally. The main chat is always there, so it only counts when it is waiting for you. */
export const tallyOf = (st: State) => {
  const c = st.conductor;
  return tally(st.sessions.filter((s) => s.needsYou || !(c?.id && s.id === c.id && s.account === c.account)));
};

/** "2 waiting", "1 working": the short form used in summaries. */
export function tallyWords(t: Pick<Tally, "waiting" | "working">) {
  return [t.waiting.length && `${t.waiting.length} waiting`, t.working.length && `${t.working.length} working`].filter(Boolean).join(", ");
}

/**
 * The activity list, agreeing with the status beside it: a "waiting for you" notice stays only while
 * its session, or a session in that folder on that account, is still waiting. One that has been
 * answered since would say "waiting" next to a session that is working.
 */
export function liveActivity(events: HookEvent[], sessions: Session[]) {
  const waiting = sessions.filter((s) => s.needsYou);
  const ids = new Set(waiting.map((s) => s.sessionId).filter(Boolean));
  const dirs = new Set(waiting.map((s) => `${s.account}:${s.cwd}`));
  return events.filter((e) => e.event !== "Notification" || (!!e.sessionId && ids.has(e.sessionId)) || (!!e.cwd && dirs.has(`${e.account}:${e.cwd}`)));
}

/**
 * Hook notifications that no listed session accounts for, newest first. A notice whose session is
 * listed is dropped: either that session is waiting (its card says so) or it is no longer blocked
 * (the notice is stale). So is a notice from a folder where a session of that account is working or
 * waiting right now: whatever it said, that session has moved on or shows it itself. What is left
 * came from somewhere the list cannot see, so it is shown as an earlier notification, never as
 * something waiting.
 */
export function earlierNotices(events: HookEvent[], sessions: Session[], now = Date.now()) {
  const listed = new Set(sessions.map((s) => s.sessionId).filter(Boolean));
  const busy = new Set(sessions.filter((s) => s.needsYou || phaseOf(s) === "working").map((s) => `${s.account}:${s.cwd}`));
  return events
    .filter((e) => e.event === "Notification" && now - e.at < 10 * 60_000 && !(e.sessionId && listed.has(e.sessionId)) && !(e.cwd && busy.has(`${e.account}:${e.cwd}`)))
    .slice(-3)
    .reverse();
}
