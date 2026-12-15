import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Session, Usage } from "../../../src/types";
import type { IconName } from "../icon-names";
import { RepoBadge } from "../components/repo";
import { Icon, cx } from "../components/ui";
import { useApp } from "../lib/ctx";
import { accountColor, accountOf, ago, canAttach, repoOf, sessionKey, sessionTitle } from "../lib/format";
import { useNow } from "../lib/live";
import { tallyOf } from "../lib/status";
import { limitsOf, usageOld } from "../lib/usage";
import { SessionRow } from "./Sessions";
import { RunsOut } from "./Usage";

/** What the home shows under the status pills: everything, or only the waiting, working or finished sessions. */
export type HomeFilter = "waiting" | "working" | "finished" | null;
let homeFilter: HomeFilter = null;
const filterSubs = new Set<() => void>();
const setHomeFilter = (f: HomeFilter) => ((homeFilter = f), filterSubs.forEach((l) => l()));
/** The home's filter, shared by the pills and the sections under them. Kept for this page load only. */
export const useHomeFilter = () =>
  useSyncExternalStore(
    (l) => (filterSubs.add(l), () => void filterSubs.delete(l)),
    () => homeFilter,
  );

/**
 * "2 waiting · 3 working · 1 finished" at the top of the projects home, with the working sessions
 * named beside it, so what is running shows without scrolling. Each count is a filter: pressed, the
 * page under it shows only those sessions, until it is pressed again or Show everything is.
 */
export function StatusStrip({ className }: { className?: string }) {
  const { st, attach } = useApp();
  const t = tallyOf(st);
  const open = useHomeFilter();
  const list: Session[] = open === "working" ? t.working : open === "finished" ? t.finished : [];
  // A filter whose sessions are all gone lets go by itself, so the home never sits empty.
  const left = open ? t[open].length : 1;
  useEffect(() => {
    if (!left) setHomeFilter(null);
  }, [left]);
  const pill = (f: Exclude<HomeFilter, null>, n: number, word: string, icon: IconName, tone: string) => {
    const on = open === f;
    return (
      <button
        aria-pressed={on}
        disabled={!n && !on}
        title={on ? "Show everything again" : n ? `Show only the ${n} ${word}` : `Nothing is ${word === "finished" ? "finished" : word}`}
        onClick={() => setHomeFilter(on ? null : f)}
        className={cx(
          "inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-medium tabular transition-colors",
          on ? "border-accent/60 bg-accent-soft text-fg" : n ? "border-line-strong bg-surface text-fg hover:border-accent" : "border-line text-muted",
        )}
      >
        <Icon name={icon} spin={icon === "circle-notch" && n > 0} className={cx("text-[12px]", n > 0 && tone)} />
        {n} {word}
      </button>
    );
  };
  // The names beside the counts: only whole chips show. Those that do not fit wrap out of sight; the working pill lists them all.
  const names = useRef<HTMLDivElement>(null);
  // Not even the first name fits: then none shows.
  const [none, setNone] = useState(false);
  const showNames = !open && t.working.length > 0;
  useLayoutEffect(() => {
    const el = names.current;
    if (!el) return;
    const count = () => setNone((el.firstElementChild as HTMLElement).offsetWidth > el.clientWidth + 1);
    count();
    const ro = new ResizeObserver(count);
    ro.observe(el);
    return () => ro.disconnect();
  }, [showNames, t.working.length]);
  return (
    <section className={cx("flex min-w-0 flex-col gap-2", className)} aria-label="What is running">
      <div className="flex min-w-0 items-start gap-2">
        {pill("waiting", t.waiting.length, "waiting", "hand", "text-signal")}
        {pill("working", t.working.length, "working", "circle-notch", "text-work")}
        {pill("finished", t.finished.length, "finished", "circle-check", "text-done")}
        {showNames && (
          <div ref={names} className={cx("flex h-9 min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-4 overflow-hidden", none && "invisible")} aria-label="Working now">
            {t.working.map((s) => {
              const repo = repoOf(s, st.repos);
              const body = (
                <>
                  <RepoBadge name={repo} size="xs" />
                  <span className="max-w-[180px] truncate">{sessionTitle(s)}</span>
                </>
              );
              const cls = "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium text-muted";
              return canAttach(s) ? (
                <button key={sessionKey(s)} className={cx(cls, "hover:bg-raised hover:text-fg")} title={`Working in ${repo}. Opens its terminal.`} onClick={() => attach(s)}>
                  {body}
                </button>
              ) : (
                <span key={sessionKey(s)} className={cls} title={`Working in ${repo}, in a terminal window on this PC`}>
                  {body}
                </span>
              );
            })}
          </div>
        )}
      </div>
      {open && (
        <div className="flex min-h-11 items-center gap-2 text-sm text-muted" role="status">
          <Icon name="filter" className="text-[12px] text-accent" />
          <span className="min-w-0 flex-1">
            Showing only {open === "waiting" ? "what is waiting for you" : open === "working" ? "what is working" : "what has finished"}.
          </span>
          <button onClick={() => setHomeFilter(null)} className="inline-flex min-h-11 items-center rounded-lg px-3 font-medium text-accent hover:bg-raised">
            Show everything
          </button>
        </div>
      )}
      {(open === "working" || open === "finished") && (
        <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
          {list.length === 0 && <div className="px-4 py-4 text-sm text-muted">{open === "working" ? "Nothing is working right now." : "Nothing has finished yet."}</div>}
          {list.map((s) => (
            <SessionRow key={sessionKey(s)} s={s} showRepo />
          ))}
        </div>
      )}
    </section>
  );
}

/** Phone: how much of the week (or of the 5 hours, without a weekly limit) each account has used, at the top. A tap goes to the full meters. */
export function UsageChips() {
  const { st } = useApp();
  if (!st.usage.length) return null;
  return (
    <div className="no-scrollbar -mx-4 -mb-2 flex gap-2 overflow-x-auto px-4" aria-label="Usage">
      {st.usage.map((u) => (
        <UsageChip key={u.account} u={u} />
      ))}
    </div>
  );
}

function UsageChip({ u }: { u: Usage }) {
  const { st } = useApp();
  const now = useNow(30_000);
  const tone = (v: number) => (v >= 85 ? "text-fail" : v >= 60 ? "text-signal" : "text-fg");
  const l = limitsOf(u).at(-1);
  return (
    <button
      onClick={() => document.getElementById("usage")?.scrollIntoView({ block: "center", behavior: "smooth" })}
      className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-sm text-muted"
    >
      <span className="size-2 rounded-full" style={{ background: accountColor(st, u.account) }} />
      <span className="font-medium text-fg">{accountOf(st, u.account)?.label ?? u.account}</span>
      {l ? <span className={cx("font-semibold tabular", tone(l.used))}>{Math.round(l.used)}% {l.id === "sevenDay" ? "used" : "of 5 hours used"}</span> : <span>no data yet</span>}
      {l?.id === "sevenDay" && <span className="sr-only">this week</span>}
      {l && <RunsOut u={u} limit={l.id} any now={now} />}
      {usageOld(u, now) && u.updatedAt && <span className="text-xs italic tabular">{ago(u.updatedAt * 1000, now)} ago</span>}
      <span className="sr-only">. Shows the usage meters.</span>
    </button>
  );
}
