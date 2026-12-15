import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Session } from "../../../src/types";
import type { IconName } from "../icon-names";
import { type Activity, type AgentInfo, type Now, type Step, type StepKind, activityKeyOf, agentTree, agentsWord, closeActivity, closeAgent, justEnded, openActivity, openAgent, useActivity, useAgentDetail, useOpenActivity, useSeen } from "../lib/activity";
import { useApp } from "../lib/ctx";
import { ago, canAttach, isMainChat, repoOf, sessionTitle } from "../lib/format";
import { useMedia, useNow } from "../lib/live";
import { usePref } from "../lib/prefs";
import { Sheet, useBackToClose, useDialog } from "./overlay";
import { Button, Icon, IconButton, cx } from "./ui";

/**
 * What a session is doing, without opening its terminal: the current step, its agents, its to-do
 * list and its last steps. The server reads all of it from the end of the conversation file
 * Claude Code writes (src/activity.ts), so it works for a session in a terminal window too.
 * Every string here came out of a conversation: it is shown as text, never as markup.
 */

const stepIcon: Record<StepKind, IconName> = { run: "terminal", edit: "file-lines", read: "file-lines", search: "magnifying-glass", web: "link", agent: "layer-group", todo: "list-check", ask: "hand", message: "arrow-right", other: "bolt" };
const nowInk: Record<Now["kind"], string> = { working: "text-work", thinking: "text-work", waiting: "text-signal", idle: "text-muted", ended: "text-muted" };
const nowIcon = (n: Now): { name: IconName; spin?: boolean } => (n.kind === "working" || n.kind === "thinking" ? { name: "circle-notch", spin: true } : n.kind === "waiting" ? { name: "hand" } : n.kind === "ended" ? { name: "power-off" } : { name: "circle-pause" });

/** "for 42s" under a minute matters only where it ticks; lists say it from a minute on. */
const span = (since: number | null, now: number, live?: boolean) => (since && (live || now - since >= 60_000) ? ago(since, now) : null);

function agentNote(a: AgentInfo, now: number) {
  if (a.status === "working") return a.step ?? "Working";
  const when = a.endedAt ? ` ${ago(a.endedAt, now)} ago` : "";
  return a.status === "failed" ? `Failed${when}` : a.status === "stopped" ? `Stopped${when}` : `Finished${when}`;
}

function AgentGlyph({ a, className }: { a: AgentInfo; className?: string }) {
  if (a.status === "working") return <Icon name="circle-notch" spin className={cx("text-work", className)} />;
  if (a.status === "failed") return <Icon name="circle-xmark" className={cx("text-fail", className)} />;
  if (a.status === "stopped") return <Icon name="circle-pause" className={cx("text-faint", className)} />;
  return <Icon name="circle-check" className={cx("text-done", className)} />;
}

/** The count of agents, and for a moment the one that just finished or failed. */
function AgentsChip({ a, now, className }: { a: Activity; now: number; className?: string }) {
  const just = a.agents.filter((x) => justEnded(x, now));
  const failed = just.filter((x) => x.status === "failed").length;
  if (!a.working && !just.length) return null;
  const tone = failed ? "bg-fail-soft text-fail" : just.length ? "bg-done-soft text-done" : "bg-accent-soft text-accent";
  // On a phone the count and one word; the step beside it needs the room.
  const [n, word] = failed ? [failed, "failed"] : just.length && !a.working ? [just.length, "finished"] : [a.working, "working"];
  return (
    // The key changes when an agent ends, so the chip pops once: that is the whole notice.
    <span key={`${failed}:${just.length}`} className={cx("inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full px-2 text-xs font-medium tabular", tone, just.length > 0 && "animate-pop motion-reduce:animate-none", className)}>
      <Icon name={failed ? "circle-xmark" : just.length && !a.working ? "circle-check" : "layer-group"} className="text-[10px]" />
      <span>
        {n}
        <span className="max-sm:sr-only"> agent{n === 1 ? "" : "s"}</span> {word}
      </span>
      {just.length > 0 && a.working > 0 && !failed && <span className="font-normal opacity-80 max-sm:hidden">, {just.length} just finished</span>}
    </span>
  );
}

/**
 * The line on a session card that says what it is doing right now, and how many agents it has
 * working. It is a button of its own, above the card's stretched one, and opens the activity panel.
 * A card says its status once: while the session waits for you, is idle or has ended, the card's
 * own status line and preview already say so, so this shows only the agents chip (when agents run).
 * `fallback` takes this line's place when there is nothing to add (a card that merges the two).
 * Only sessions with a live process are asked about, and only while the card is on screen.
 */
export function NowLine({ s, className, fallback }: { s: Session; className?: string; fallback?: ReactNode }) {
  const key = s.pid ? activityKeyOf(s) : null;
  const ref = useRef<HTMLDivElement>(null);
  const seen = useSeen(ref);
  const a = useActivity(key, seen);
  const now = useNow(15_000);
  if (!key) return fallback ? <>{fallback}</> : null;
  const n = a?.now;
  const icon = n ? nowIcon(n) : null;
  const time = n ? span(n.since, now) : null;
  const line = !!(a && n && icon) && n.kind !== "waiting" && n.kind !== "idle" && n.kind !== "ended";
  const chip = !!a && (a.working > 0 || a.agents.some((x) => justEnded(x, now)));
  return (
    // Stays mounted while empty: it is how the card learns it is on screen.
    <div ref={ref} className={!line && !chip && !fallback ? "pointer-events-none absolute left-0 top-0 size-px" : cx("min-w-0", className)}>
      {line && a && n && icon ? (
        <button
          type="button"
          onClick={() => openActivity(key)}
          aria-haspopup="dialog"
          title="See what it is doing: its steps, agents and to-do list"
          className="group/now relative z-[1] -mx-1.5 flex min-h-8 w-[calc(100%+0.75rem)] min-w-0 items-center gap-2 rounded-lg px-1.5 text-left text-[13px] hover:bg-raised"
        >
          <Icon name={icon.name} spin={icon.spin} className={cx("w-3.5 shrink-0 text-center text-[11px]", nowInk[n.kind])} />
          <span className="min-w-0 flex-1 truncate text-fg">{n.label}</span>
          {time && <span className="shrink-0 text-xs text-faint tabular max-sm:hidden">{time}</span>}
          <AgentsChip a={a} now={now} />
          <Icon name="chevron-right" className="shrink-0 text-[10px] text-faint transition-transform group-hover/now:translate-x-0.5" />
        </button>
      ) : (
        (fallback || chip) && (
          <div className="flex min-w-0 items-center gap-2">
            <div className="min-w-0 flex-1">{fallback}</div>
            {chip && a && (
              <button type="button" onClick={() => openActivity(key)} aria-haspopup="dialog" title="See its agents, steps and to-do list" className="relative z-[1] -my-1 rounded-full">
                <AgentsChip a={a} now={now} />
              </button>
            )}
          </div>
        )
      )}
    </div>
  );
}

// ---------- the parts of the panel ----------
function Section({ title, count, children }: { title: string; count?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="flex items-baseline gap-2 text-[13px] font-semibold text-fg">
        {title}
        {count != null && <span className="font-normal text-muted tabular">{count}</span>}
      </h3>
      {children}
    </section>
  );
}

function StepRow({ s, now }: { s: Step; now: number }) {
  return (
    <li className="flex min-h-7 min-w-0 items-center gap-2.5 text-[13px]">
      <Icon name={stepIcon[s.kind]} style={s.kind === "read" ? "regular" : "solid"} className="w-4 shrink-0 text-center text-[11px] text-faint" />
      <span className={cx("min-w-0 flex-1 truncate", s.state === "running" ? "font-medium text-fg" : "text-muted")} title={s.label}>
        {s.label}
      </span>
      {s.state === "running" ? (
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-work tabular">
          <Icon name="circle-notch" spin className="text-[10px]" /> {ago(s.at, now)}
        </span>
      ) : s.state === "failed" ? (
        <span className="shrink-0 text-xs font-medium text-fail">did not work</span>
      ) : (
        <span className="shrink-0 text-xs text-faint tabular">{s.at ? ago(s.at, now) : ""}</span>
      )}
    </li>
  );
}

function MarkRow({ kind, at, now }: { kind: "compacted" | "continued"; at: number; now: number }) {
  return (
    <li className="flex min-h-7 min-w-0 items-center gap-2.5 text-[13px] text-muted">
      <Icon name="arrows-rotate" className="w-4 shrink-0 text-center text-[11px] text-faint" />
      <span className="min-w-0 flex-1 truncate italic">{kind === "compacted" ? "Tidied up its memory to make room" : "Carried on from an earlier conversation"}</span>
      <span className="shrink-0 text-xs text-faint tabular">{at ? ago(at, now) : ""}</span>
    </li>
  );
}

/** Steps and marks together, newest first. */
function Feed({ feed, marks, now }: { feed: Step[]; marks?: Activity["marks"]; now: number }) {
  const rows = [...feed.map((s) => ({ at: s.at, s, m: null as null | Activity["marks"][number] })), ...(marks ?? []).map((m) => ({ at: m.at, s: null as null | Step, m }))].sort((x, y) => y.at - x.at);
  return (
    <ul className="flex flex-col">
      {rows.map((r, i) => (r.s ? <StepRow key={i} s={r.s} now={now} /> : <MarkRow key={i} kind={r.m!.kind} at={r.m!.at} now={now} />))}
    </ul>
  );
}

function AgentRow({ a, depth, now, onOpen }: { a: AgentInfo; depth: number; now: number; onOpen: () => void }) {
  const fresh = justEnded(a, now);
  const about = [a.type, a.model, !a.background && a.status === "working" ? "the session waits for it" : null].filter(Boolean).join(" · ");
  return (
    <li style={{ paddingLeft: depth * 26 }} className="flex min-w-0 items-stretch">
      <button
        type="button"
        onClick={onOpen}
        aria-haspopup="dialog"
        title="See this agent's own steps"
        className={cx("group/agent flex min-h-11 min-w-0 flex-1 items-start gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-raised", fresh && (a.status === "failed" ? "bg-fail-soft" : "bg-done-soft"), fresh && "animate-pop motion-reduce:animate-none")}
      >
        <AgentGlyph a={a} className="mt-[3px] w-4 shrink-0 text-center text-[13px]" />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="line-clamp-2 min-w-0 break-words text-[14px] font-medium leading-snug text-fg">{a.name}</span>
            {a.status === "working" && a.startedAt && <span className="shrink-0 text-xs text-faint tabular">{ago(a.startedAt, now)}</span>}
          </span>
          <span className={cx("block truncate text-[13px]", a.status === "failed" ? "font-medium text-fail" : a.status === "working" ? "text-fg/85" : "text-muted")}>{agentNote(a, now)}</span>
          {about && <span className="block truncate text-xs text-faint">{about}</span>}
        </span>
        <Icon name="chevron-right" className="mt-1.5 shrink-0 text-[10px] text-faint transition-transform group-hover/agent:translate-x-0.5" />
      </button>
    </li>
  );
}

const todoGlyph = { done: "circle-check", doing: "circle-notch", todo: "circle" } as const;

/** Everything known about what a session is doing. `lead` is false where the current step is already said beside it. */
export function ActivityBody({ a, skey, lead = true, className }: { a: Activity | null | undefined; skey: string; lead?: boolean; className?: string }) {
  const now = useNow(1000);
  if (a === undefined)
    return (
      <div className={cx("flex flex-col gap-2.5", className)} aria-busy="true">
        <div className="h-5 w-3/4 animate-pulse rounded bg-raised" />
        <div className="h-4 w-1/2 animate-pulse rounded bg-raised" />
        <div className="h-4 w-2/3 animate-pulse rounded bg-raised" />
        <span className="sr-only">Loading what it is doing</span>
      </div>
    );
  if (a === null)
    return (
      <p className={cx("text-sm text-muted", className)}>
        Nothing to show yet. Claude Code writes down what a session does once its first message is sent.
      </p>
    );
  const icon = nowIcon(a.now);
  const time = span(a.now.since, now, true);
  const tree = agentTree(a.agents);
  const doneTodos = a.todos.filter((t) => t.state === "done").length;
  const hidden = a.working - a.agents.filter((x) => x.status === "working").length;
  return (
    <div className={cx("flex flex-col gap-5", className)}>
      {lead && (
        <div className="flex flex-col gap-2">
          <div className="flex min-w-0 items-start gap-2.5" role="status">
            <Icon name={icon.name} spin={icon.spin} className={cx("mt-[5px] w-4 shrink-0 text-center text-[14px]", nowInk[a.now.kind])} />
            <p className={cx("min-w-0 flex-1 break-words text-[16px] font-semibold leading-snug", a.now.kind === "waiting" ? "text-signal" : a.now.kind === "idle" || a.now.kind === "ended" ? "text-muted" : "text-fg")}>{a.now.label}</p>
            {time && <span className="mt-[3px] shrink-0 text-[13px] text-muted tabular">{time}</span>}
          </div>
          {(a.prompt || a.said) && (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 pl-[26px] text-[13px]">
              {a.prompt && (
                <>
                  <dt className="text-muted">You asked</dt>
                  <dd className="line-clamp-2 break-words text-fg/90">{a.prompt.text}</dd>
                </>
              )}
              {a.said && (
                <>
                  <dt className="text-muted">It said</dt>
                  <dd className="line-clamp-2 break-words text-fg/90">{a.said.text}</dd>
                </>
              )}
            </dl>
          )}
        </div>
      )}

      {tree.length > 0 && (
        <Section title="Agents" count={a.working ? `${a.working} working` : "none working"}>
          <ul className="-mx-2 flex flex-col gap-0.5">
            {tree.map(({ a: x, depth }) => (
              <AgentRow key={x.id} a={x} depth={depth} now={now} onOpen={() => openAgent(skey, x.id)} />
            ))}
          </ul>
          {hidden > 0 && <p className="text-xs text-muted">and {hidden} more working</p>}
        </Section>
      )}

      {a.todos.length > 0 && (
        <Section title="To-do list" count={`${doneTodos} of ${a.todos.length} done`}>
          <ul className="flex flex-col">
            {a.todos.map((t, i) => (
              <li key={i} className="flex min-h-7 min-w-0 items-start gap-2.5 py-[3px] text-[13px]">
                <Icon name={todoGlyph[t.state]} style={t.state === "todo" ? "regular" : "solid"} spin={t.state === "doing"} className={cx("mt-[3px] w-4 shrink-0 text-center text-[12px]", t.state === "done" ? "text-done" : t.state === "doing" ? "text-work" : "text-faint")} />
                <span className={cx("min-w-0 flex-1 break-words", t.state === "done" ? "text-muted line-through decoration-line-strong" : t.state === "doing" ? "font-medium text-fg" : "text-fg/90")}>{t.text}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {(a.feed.length > 0 || a.marks.length > 0) && (
        <Section title="Last steps">
          <Feed feed={a.feed} marks={a.marks} now={now} />
        </Section>
      )}
    </div>
  );
}

// ---------- the panel: a sheet on a phone, a panel on the right from `sm` up ----------
function SidePanel({ open, onClose, title, sub, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; sub?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useBackToClose(open, onClose);
  useDialog(panel, open, onClose);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-x-0 top-[var(--vvt,0px)] z-50 flex h-[var(--vvh,100dvh)] items-end justify-center sm:items-stretch sm:justify-end">
      <div className="absolute inset-0 animate-fade bg-[var(--c-scrim)]" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative flex max-h-[calc(var(--vvh,100dvh)*0.9)] w-full animate-sheet flex-col rounded-t-[22px] border border-line-strong bg-surface shadow-2xl outline-none sm:max-h-none sm:w-[440px] sm:animate-fade sm:rounded-none sm:border-y-0 sm:border-r-0"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line-strong sm:hidden" />
        <div className="flex shrink-0 items-start gap-3 border-b border-line px-5 pb-3 pt-2 sm:pt-4">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="truncate text-[17px] font-semibold">
              {title}
            </h2>
            {sub && <div className="truncate text-[13px] text-muted">{sub}</div>}
          </div>
          <IconButton icon="xmark" label="Close" onClick={onClose} className="-mr-2 -mt-1" data-dialog-close />
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

const sessionOf = (sessions: Session[], key: string | null) => (key ? sessions.find((s) => activityKeyOf(s) === key) : undefined);

/** One agent, read only: its task, what it is doing, its last steps and the last thing it said. */
function AgentSheet() {
  const { agent: target } = useOpenActivity();
  const state = useAgentDetail(target);
  const now = useNow(1000);
  const [whole, setWhole] = useState(false);
  useEffect(() => setWhole(false), [target?.agent]);
  const d = state?.detail;
  const a = d?.agent;
  return (
    <Sheet open={!!target} onClose={closeAgent} title="Agent" icon="layer-group">
      {!state ? (
        <ActivityBody a={undefined} skey="" />
      ) : !d || !a ? (
        <p className="text-sm text-muted">This agent is no longer there to look at.</p>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex min-w-0 items-start gap-2.5" role="status">
            <AgentGlyph a={a} className="mt-[4px] w-4 shrink-0 text-center text-[14px]" />
            <div className="min-w-0 flex-1">
              <p className="break-words text-[16px] font-semibold leading-snug text-fg">{a.name}</p>
              <p className={cx("mt-0.5 break-words text-[14px]", a.status === "failed" ? "font-medium text-fail" : a.status === "working" ? "text-fg/90" : "text-muted")}>{a.status === "working" ? d.now.label : agentNote(a, now)}</p>
              <p className="mt-0.5 text-[13px] text-muted">{[a.type, a.model, a.startedAt ? (a.status === "working" ? `working for ${ago(a.startedAt, now)}` : `started ${ago(a.startedAt, now)} ago`) : null, a.background ? "runs beside the session" : "the session waits for it"].filter(Boolean).join(" · ")}</p>
            </div>
          </div>
          {d.task && (
            <Section title="Its task">
              <p className={cx("whitespace-pre-wrap break-words rounded-xl bg-surface-2 px-3.5 py-3 text-[13px] leading-relaxed text-fg/90", !whole && "line-clamp-5")}>{d.task}</p>
              {d.task.length > 280 && (
                <button type="button" onClick={() => setWhole(!whole)} aria-expanded={whole} className="min-h-9 self-start rounded-lg px-2 text-[13px] font-medium text-accent hover:bg-accent-soft">
                  {whole ? "Show less" : "Show all of it"}
                </button>
              )}
            </Section>
          )}
          {d.said && (
            <Section title="Last thing it said">
              <p className="break-words text-[14px] text-fg/90">{d.said.text}</p>
            </Section>
          )}
          {d.feed.length > 0 && (
            <Section title="Last steps">
              <Feed feed={d.feed} now={now} />
            </Section>
          )}
          <p className="text-xs text-muted">You can watch an agent here, not steer it. To stop one, tell its session, or stop the session.</p>
        </div>
      )}
    </Sheet>
  );
}

/** Mounted once: the activity panel of whichever session was asked for, and the agent sheet over it. */
export function ActivityHost() {
  const { st, attach, continueHere, focusChat } = useApp();
  const { key } = useOpenActivity();
  const s = sessionOf(st.sessions, key);
  const a = useActivity(s ? key : null);
  // The session left the list: nothing to show any more.
  useEffect(() => {
    if (key && !s) closeActivity();
  }, [key, s]);
  const main = !!s && isMainChat(st, s);
  return (
    <>
      <SidePanel
        open={!!s}
        onClose={closeActivity}
        title={s ? (main ? "Main chat" : sessionTitle(s)) : ""}
        sub={s && !main ? `${repoOf(s, st.repos)}${s.kind === "interactive" ? " · in a terminal window on this PC" : ""}` : undefined}
        footer={
          s && (
            <>
              {main ? (
                <Button variant="primary" icon="bolt" onClick={() => (closeActivity(), focusChat())}>
                  Go to the main chat
                </Button>
              ) : canAttach(s) ? (
                <Button variant="primary" icon="terminal" onClick={() => (closeActivity(), attach(s))}>
                  Open its terminal
                </Button>
              ) : s.sessionId ? (
                <Button variant="outline" onClick={() => (closeActivity(), void continueHere(s))} title="Opens a copy of the conversation in Command Center">
                  Continue here
                </Button>
              ) : null}
              <span className="flex-1" />
              <span className="text-xs text-muted">Updates by itself</span>
            </>
          )
        }
      >
        {key && <ActivityBody a={a} skey={key} />}
      </SidePanel>
      <AgentSheet />
    </>
  );
}

// ---------- beside an open terminal ----------
const ASIDE_PREF = "cc.activity.open";
/** Wide enough for a terminal and a column beside it. */
const ASIDE_MEDIA = "(min-width: 1280px)";

/** Open or closed is remembered; until it was ever chosen, it is open where there is plenty of room. */
function useAsideOpen() {
  const [pref, setPref] = usePref<boolean | null>(ASIDE_PREF, null);
  const fits = useMedia(ASIDE_MEDIA);
  const roomy = useMedia("(min-width: 1600px)");
  return { fits, open: fits && (pref ?? roomy), setOpen: setPref };
}

/**
 * The button in a terminal's bar. Where a column fits beside the terminal it shows and hides
 * that column; on a phone or a narrow window it opens the same thing as a sheet over the terminal.
 */
export function ActivityToggle({ s, className }: { s?: Session; className?: string }) {
  const key = s ? activityKeyOf(s) : null;
  const a = useActivity(key);
  const now = useNow(5000);
  const { fits, open, setOpen } = useAsideOpen();
  if (!key) return null;
  const just = a?.agents.filter((x) => justEnded(x, now)) ?? [];
  const failed = just.some((x) => x.status === "failed");
  const n = a?.working ?? 0;
  return (
    <button
      type="button"
      onClick={() => (fits ? setOpen(!open) : openActivity(key))}
      aria-pressed={fits ? open : undefined}
      aria-haspopup={fits ? undefined : "dialog"}
      title={fits ? (open ? "Hide the activity column" : "Show what it is doing beside the terminal: steps, agents, to-do list") : "See what it is doing: steps, agents, to-do list"}
      className={cx("relative ml-1 inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium hover:bg-[var(--term-key)]", open ? "bg-[var(--term-key)] text-[var(--term-fg)]" : "text-[var(--term-muted)] hover:text-[var(--term-fg)]", className)}
    >
      <Icon name="layer-group" className="text-[12px]" />
      <span className="@max-[880px]/term:sr-only">Activity</span>
      {n > 0 && <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[var(--ansi-4)] px-1 text-[11px] font-semibold leading-none text-[var(--term-bg)] tabular">{n}</span>}
      {just.length > 0 && <span key={just.length} aria-hidden className={cx("absolute right-1 top-1 size-2 animate-pop rounded-full motion-reduce:animate-none", failed ? "bg-[var(--ansi-1)]" : "bg-[var(--ansi-2)]")} />}
      <span className="sr-only">{n > 0 ? `, ${agentsWord(n)} working` : ""}{just.length ? `, ${agentsWord(just.length)} just ${failed ? "failed" : "finished"}` : ""}</span>
    </button>
  );
}

/** The column beside a terminal: the same content as the panel, always in view while you type. */
export function ActivityAside({ s, className }: { s?: Session; className?: string }) {
  const key = s ? activityKeyOf(s) : null;
  const { open, setOpen } = useAsideOpen();
  const a = useActivity(open ? key : null);
  if (!key || !open) return null;
  return (
    <aside aria-label="What it is doing" className={cx("flex w-[360px] shrink-0 flex-col overflow-hidden border-line bg-surface text-fg", className)}>
      <div className="flex min-h-[52px] shrink-0 items-center gap-2 border-b border-line pl-4 pr-1.5">
        <Icon name="layer-group" className="text-[13px] text-accent" />
        <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold">Activity</h2>
        <IconButton icon="xmark" label="Hide the activity column" onClick={() => setOpen(false)} />
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <ActivityBody a={a} skey={key} />
      </div>
    </aside>
  );
}

/**
 * A thin strip under a terminal's bar, there only while the session has agents or a to-do list:
 * "3 agents · reviewer: Running tests · implementer: Editing app.ts · +1". Click opens the whole tree.
 */
export function ActivityStrip({ s, aside }: { s?: Session; /** This terminal has the activity column: the strip steps back while that is open. */ aside?: boolean }) {
  const key = s?.pid ? activityKeyOf(s) : null;
  const column = useAsideOpen();
  const ref = useRef<HTMLDivElement>(null);
  const seen = useSeen(ref);
  const a = useActivity(key, seen);
  const now = useNow(5000);
  const [open, setOpen] = useState(false);
  // Where the list opens: under the strip, over whatever is below. A small tile would cut it off, so it is not drawn inside the tile.
  const [at, setAt] = useState<{ left: number; top: number; width: number; room: number } | null>(null);
  const pop = useRef<HTMLDivElement>(null);
  const just = a?.agents.filter((x) => justEnded(x, now)) ?? [];
  const working = a?.agents.filter((x) => x.status === "working") ?? [];
  const doing = a?.todos.find((t) => t.state === "doing") ?? a?.todos.find((t) => t.state === "todo");
  const has = !!a && (a.working > 0 || just.length > 0 || a.todos.length > 0);
  useEffect(() => {
    if (!has) setOpen(false);
  }, [has]);
  // A click anywhere else closes it; Escape too, but only while the keyboard is in it (in the terminal, Escape is Claude Code's).
  useEffect(() => {
    if (!open) return;
    const r = ref.current?.getBoundingClientRect();
    if (r) setAt({ left: Math.max(8, r.left + 8), top: r.bottom + 4, width: Math.min(420, r.width - 16, window.innerWidth - 16), room: Math.max(160, window.innerHeight - r.bottom - 16) });
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      // A sheet opened from the list (one agent) is not "somewhere else".
      if (!ref.current?.contains(t) && !pop.current?.contains(t) && !t.closest?.('[role="dialog"][aria-modal="true"]')) setOpen(false);
    };
    const away = () => setOpen(false);
    document.addEventListener("pointerdown", down, true);
    window.addEventListener("resize", away);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      window.removeEventListener("resize", away);
    };
  }, [open]);
  if (!key || (aside && column.open)) return null;
  const failed = just.some((x) => x.status === "failed");
  const shown = working.slice(0, 2);
  return (
    <div ref={ref} className="relative" onKeyDown={(e) => e.key === "Escape" && open && (e.stopPropagation(), setOpen(false))}>
      {has && a && (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          title="Agents and to-do list of this session"
          className="flex h-7 w-full min-w-0 items-center gap-2 border-b border-[var(--term-line)] bg-[var(--term-bar)] px-3 text-left text-[12px] text-[var(--term-muted)] hover:text-[var(--term-fg)]"
        >
          {a.working > 0 || just.length > 0 ? (
            <>
              <span key={just.length} className={cx("inline-flex shrink-0 items-center gap-1.5 font-medium tabular", just.length > 0 && "animate-pop motion-reduce:animate-none", failed ? "text-[var(--ansi-1)]" : just.length && !a.working ? "text-[var(--ansi-2)]" : "text-[var(--ansi-4)]")}>
                <Icon name={failed ? "circle-xmark" : just.length && !a.working ? "circle-check" : "layer-group"} className="text-[10px]" />
                {failed ? `${agentsWord(just.filter((x) => x.status === "failed").length)} failed` : a.working ? agentsWord(a.working) : `${agentsWord(just.length)} finished`}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {shown.map((x, i) => (
                  <span key={x.id}>
                    {i > 0 && <span className="opacity-50"> · </span>}
                    <span className="text-[var(--term-fg)]">{x.name}</span>
                    {x.step && <span>: {x.step}</span>}
                  </span>
                ))}
                {a.working > shown.length && <span className="opacity-70"> · +{a.working - shown.length}</span>}
                {!shown.length && just[0] && <span>{just[0].name}</span>}
              </span>
            </>
          ) : (
            <>
              <span className="inline-flex shrink-0 items-center gap-1.5 font-medium tabular">
                <Icon name="list-check" className="text-[10px]" />
                To-do {a.todos.filter((t) => t.state === "done").length} of {a.todos.length}
              </span>
              <span className="min-w-0 flex-1 truncate">{doing?.text}</span>
            </>
          )}
          <Icon name="chevron-down" className={cx("shrink-0 text-[9px] transition-transform", open && "rotate-180")} />
        </button>
      )}
      {open && has && at &&
        createPortal(
          <div
            ref={pop}
            role="group"
            aria-label="Agents and to-do list"
            onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setOpen(false))}
            style={{ left: at.left, top: at.top, width: at.width, maxHeight: Math.min(520, at.room) }}
            className="scroll-thin fixed z-50 animate-drop overflow-y-auto rounded-xl bg-surface p-4 text-fg shadow-[0_18px_48px_-12px_rgb(0_0_0/0.55)] ring-1 ring-line-strong"
          >
            <ActivityBody a={a} skey={key} lead={false} />
          </div>,
          document.body,
        )}
    </div>
  );
}
