import { type RefObject, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { Activity, AgentDetail, AgentInfo } from "../../../src/activity";
import type { Session } from "../../../src/types";
import { api, call } from "./api";

export type { Activity, AgentDetail, AgentInfo, Mark, Now, Step, StepKind, Todo } from "../../../src/activity";

/** How a session is asked for: its short id, or its session id when it runs in a terminal window and has no short one. */
export const activityKeyOf = (s: Session) => {
  const id = s.id ?? s.sessionId;
  return id ? `${s.account}:${id}` : null;
};

// ---------- store ----------
// What each session on screen is doing. Only sessions some component is showing right now are
// asked for, in one request every few seconds, and never while the page is hidden.
const POLL_MS = 2500;
const BATCH = 24;
const data = new Map<string, Activity | null>();
const subs = new Map<string, Set<() => void>>();
let timer: ReturnType<typeof setInterval> | undefined;
let soon: ReturnType<typeof setTimeout> | undefined;
let busy = false;

async function poll() {
  if (busy || document.visibilityState !== "visible") return;
  const keys = [...subs.keys()];
  if (!keys.length) return;
  busy = true;
  try {
    for (let i = 0; i < keys.length; i += BATCH) {
      const chunk = keys.slice(i, i + BATCH);
      const r = await call(api.sessions.activity.$get({ query: { keys: chunk.join(",") } }));
      for (const k of chunk) {
        const next = (r.activity as Record<string, Activity | null>)[k] ?? null;
        // The same answer again changes nothing, so nothing re-renders.
        if (data.has(k) && JSON.stringify(data.get(k)) === JSON.stringify(next)) continue;
        data.set(k, next);
        subs.get(k)?.forEach((l) => l());
      }
    }
  } catch {
    // A missed round is not worth a message; the next one tries again.
  } finally {
    busy = false;
  }
}

function subscribe(key: string, l: () => void) {
  const set = subs.get(key) ?? new Set();
  subs.set(key, set);
  set.add(l);
  timer ??= setInterval(poll, POLL_MS);
  clearTimeout(soon);
  soon = setTimeout(poll, 40);
  return () => {
    set.delete(l);
    if (set.size) return;
    subs.delete(key);
    if (!subs.size) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => void poll());

/**
 * What a session is doing, kept fresh while `on` is true (the thing showing it is on screen).
 * `undefined`: not known yet. `null`: nothing to show.
 */
export function useActivity(key: string | null, on = true): Activity | null | undefined {
  // One subscription per key: a new function on every render would leave and join the poll each time.
  const sub = useCallback((l: () => void) => (key && on ? subscribe(key, l) : () => {}), [key, on]);
  return useSyncExternalStore(sub, () => (key ? data.get(key) : undefined));
}

/** True while the element is on screen. */
export function useSeen(ref: RefObject<Element | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return setSeen(true);
    const io = new IntersectionObserver((es) => setSeen(es.some((e) => e.isIntersecting)), { rootMargin: "120px" });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return seen;
}

/** One agent of a session, asked again every few seconds while its sheet is open. */
export function useAgentDetail(target: { key: string; agent: string } | null) {
  const [state, setState] = useState<{ for: string; detail: AgentDetail | null } | null>(null);
  const id = target ? `${target.key}/${target.agent}` : null;
  useEffect(() => {
    if (!target || !id) return;
    let gone = false;
    const at = target.key.indexOf(":");
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await call(api.sessions[":acct"][":id"].activity.agents[":agent"].$get({ param: { acct: target.key.slice(0, at), id: target.key.slice(at + 1), agent: target.agent } }));
        if (!gone) setState({ for: id, detail: r.detail as AgentDetail });
      } catch {
        if (!gone) setState((s) => (s?.for === id ? s : { for: id, detail: null }));
      }
    };
    void load();
    const h = setInterval(load, POLL_MS);
    return () => {
      gone = true;
      clearInterval(h);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return state?.for === id ? state : null;
}

// ---------- which panel is open ----------
type Open = { key: string | null; agent: { key: string; agent: string } | null };
let open: Open = { key: null, agent: null };
const openSubs = new Set<() => void>();
const setOpen = (next: Open) => {
  open = next;
  openSubs.forEach((l) => l());
};
/** Opens the activity panel of a session. */
export const openActivity = (key: string) => setOpen({ ...open, key });
export const closeActivity = () => setOpen({ ...open, key: null });
/** Opens one agent of a session, on top of whatever is showing. */
export const openAgent = (key: string, agent: string) => setOpen({ ...open, agent: { key, agent } });
export const closeAgent = () => setOpen({ ...open, agent: null });
const subOpen = (l: () => void) => (openSubs.add(l), () => void openSubs.delete(l));
export const useOpenActivity = () => useSyncExternalStore(subOpen, () => open);

// ---------- words ----------
/** An agent that ended moments ago still gets a mark, so its finish is noticed. */
export const JUST_MS = 45_000;
export const justEnded = (a: AgentInfo, now: number) => a.status !== "working" && a.endedAt != null && now - a.endedAt < JUST_MS;

export const agentsWord = (n: number) => `${n} agent${n === 1 ? "" : "s"}`;

/** The agents as a tree: an agent started by another agent sits under it. */
export function agentTree(agents: AgentInfo[]): { a: AgentInfo; depth: number }[] {
  const ids = new Set(agents.map((a) => a.id));
  const out: { a: AgentInfo; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const a of agents) {
      const p = a.parent && ids.has(a.parent) && a.parent !== a.id ? a.parent : null;
      if (p !== parent || out.some((x) => x.a === a)) continue;
      out.push({ a, depth });
      if (depth < 4) walk(a.id, depth + 1);
    }
  };
  walk(null, 0);
  // Anything a loop of parents kept out still shows, at the top level.
  for (const a of agents) if (!out.some((x) => x.a === a)) out.push({ a, depth: 0 });
  return out;
}
