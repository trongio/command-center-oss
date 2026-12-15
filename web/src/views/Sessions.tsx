import { useEffect, useMemo, useRef, useState } from "react";
import type { Repo, Session } from "../../../src/types";
import { NowLine } from "../components/Activity";
import { activityKeyOf, openActivity } from "../lib/activity";
import { Menu } from "../components/overlay";
import { SessionPreview, previewKeyOf, usePeek } from "../components/Preview";
import { RepoBadge, repoFill } from "../components/repo";
import { SessionStatus } from "../components/StatusLine";
import { AccountChip, Button, Empty, Icon, SectionHead, StateGlyph, cx } from "../components/ui";
import { openAddFolder } from "./AddFolder";
import { useApp } from "../lib/ctx";
import { accountColor, accountOf, ago, canAttach, canStop, isChat, isMainChat, phaseOf, projectsOf, repoOf, sessionKey, sessionTitle } from "../lib/format";
import { useNow } from "../lib/live";
import { usePreview } from "../lib/preview";
import { popOut } from "../lib/router";
import { tally, tallyWords } from "../lib/status";
import { useOpenWindows } from "../lib/windows";
import { TERMINAL_WINDOW_HELP, agoWords, statusWords } from "../lib/words";
import { openHistory } from "../lib/history";

const ENDED = new Set(["done", "failed", "stopped"]);
const toneInk = { needs: "text-signal", working: "text-work", done: "text-done", failed: "text-fail", quiet: "text-muted" };

/** One session: its name, what it is doing in words, its status line and a live preview. Click opens its terminal. */
export function SessionRow({ s, showRepo, projectAccount }: { s: Session; showRepo?: boolean; projectAccount?: string }) {
  const { st, attach, logs, act, stopRemote, docking, density, continueHere } = useApp();
  const peek = usePeek();
  const now = useNow(15_000);
  const phase = phaseOf(s);
  const openable = canAttach(s);
  const compact = density === "compact";
  const p = usePreview(previewKeyOf(s));
  const words = statusWords(s, p, now);
  const repo = repoOf(s, st.repos);
  const inTerminal = s.kind === "interactive";
  // Background sessions by id, terminal and Remote Control ones by session id; never the main chat.
  const stoppable = canStop(st, s);
  const otherAccount = s.account !== projectAccount;
  const elsewhere = useOpenWindows().has(`${s.account}:${s.id}`) && openable;
  const row = useRef<HTMLDivElement>(null);
  // A working row shows its last lines under it; the status line need not say them again.
  const rest = !compact && phase === "working" && p?.lines.length ? undefined : words.rest;
  const actKey = s.pid ? activityKeyOf(s) : null;
  return (
    // The row itself is not a control. Its name is the button, stretched over the row (styles.css),
    // so the menu beside it is a sibling and never a button inside a button.
    <div ref={row} {...peek.bind(s)} className={cx("holdable group relative flex flex-col gap-2 px-3 sm:px-4", compact ? "py-1.5" : "py-2.5", openable && "hover:bg-surface-2")}>
      <div className={cx("flex items-center gap-3", compact ? "min-h-10" : "min-h-11")}>
        <StateGlyph phase={phase} small={compact} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            {openable ? (
              <button
                data-nav-row
                className="stretched min-w-[4rem] truncate text-left text-[15px] font-medium text-fg"
                onClick={() => !peek.held() && attach(s)}
                onBlur={peek.close}
                onKeyDown={(e) => {
                  if (e.key !== " ") return;
                  // Space previews; Enter opens.
                  e.preventDefault();
                  if (row.current) peek.toggle(s, row.current);
                }}
                onKeyUp={(e) => e.key === " " && e.preventDefault()}
              >
                {sessionTitle(s)}
                <span className="sr-only">
                  , {repo}. {words.lead}
                  {words.rest ? `: ${words.rest}` : ""}. Opens its terminal.
                </span>
              </button>
            ) : (
              <span className="min-w-0 truncate text-[15px] font-medium text-fg">{sessionTitle(s)}</span>
            )}
            {showRepo && (
              <>
                <RepoBadge name={repo} size="xs" />
                {/* The session's name keeps its width; the project's name beside it gives way first. */}
                <span className="hidden min-w-0 shrink-[20] truncate font-mono text-xs text-muted sm:inline">{repo}</span>
              </>
            )}
            {otherAccount && <AccountChip label={accountOf(st, s.account)?.label ?? s.account} color={accountColor(st, s.account)} className="shrink-0" />}
            {elsewhere && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-accent-soft px-1.5 text-xs font-medium leading-5 text-accent">
                <Icon name="window-restore" style="regular" className="text-[10px]" /> Open in another window
              </span>
            )}
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-faint tabular" title="Started">
              {ago(s.startedAt, now)}
            </span>
          </div>
          <div className="mt-0.5 flex min-w-0 items-baseline gap-1.5 text-[13px]" title={inTerminal ? TERMINAL_WINDOW_HELP : undefined}>
            <span className={cx("font-medium", inTerminal ? "min-w-0" : "shrink-0", toneInk[words.tone])}>
              {words.lead}
              {rest && ":"}
            </span>
            {rest && <span className="truncate text-muted">{rest}</span>}
          </div>
        </div>
        {inTerminal && s.sessionId && (
          <Button data-nav-row size="sm" variant="quiet" className="relative z-[1] shrink-0" title={TERMINAL_WINDOW_HELP} onClick={() => void continueHere(s)}>
            Continue here
          </Button>
        )}
        {(!inTerminal || stoppable) && (
          <div className="relative z-[1]">
            <Menu
              label={`More actions for ${sessionTitle(s)}`}
              items={[
                { label: elsewhere ? "Go to its window" : docking ? "Open in Terminals" : "Open terminal", icon: "terminal", onSelect: () => attach(s), hidden: !openable },
                { label: "Open in its own window", icon: "window-restore", onSelect: () => popOut({ kind: "term", acct: s.account, id: s.id! }), hidden: !openable || elsewhere },
                { label: "What it is doing", icon: "layer-group", onSelect: () => actKey && openActivity(actKey), hidden: !actKey },
                { label: "Show recent output", icon: "file-lines", onSelect: () => logs(s), hidden: !openable },
                { label: "Stop session", icon: "power-off", onSelect: () => act(s, "stop"), hidden: !stoppable, danger: true },
                { label: `Stop Remote Control for ${s.rcHost}`, icon: "tower-broadcast", onSelect: () => stopRemote(s), hidden: !s.rcHost, danger: true },
                { label: "Start again", icon: "rotate-right", onSelect: () => act(s, "respawn"), hidden: !openable || !!s.pid },
                // A session with no process left, whatever its last state said: clear it from the list.
                { label: "Remove from the list", icon: "trash", onSelect: () => act(s, "rm"), hidden: !openable || !!s.pid, danger: true },
              ]}
            />
          </div>
        )}
      </div>
      <NowLine s={s} className="-my-1 sm:ml-11" />
      {!compact && s.line && <SessionStatus s={s} className="sm:ml-11" />}
      {!compact && phase === "working" && <SessionPreview s={s} variant="row" className="mb-0.5 sm:ml-11" />}
    </div>
  );
}

/**
 * The two ways to start work in a project, side by side and both labelled. "New terminal" starts a
 * session and opens it, with nothing to fill in. "With a task" opens the New session sheet for this
 * project: say what to do, pick the account, start. It is the same sheet Tasks uses.
 */
export function NewTerminalButton({ repo, className }: { repo: string; className?: string }) {
  const { openTerminal, newSession } = useApp();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    await openTerminal(repo);
    setBusy(false);
  };
  const half = "inline-flex min-h-10 select-none items-center justify-center gap-2 whitespace-nowrap border border-line-strong bg-surface px-3 text-sm font-medium transition-colors hover:border-accent hover:bg-accent-soft hover:text-fg focus-visible:z-[1] disabled:opacity-60";
  return (
    <div className={cx("flex shrink-0 items-stretch", className)}>
      <button disabled={busy} onClick={() => void run()} title={`Start a session in ${repo} and open its terminal`} className={cx(half, "flex-1 rounded-l-lg text-fg")}>
        <Icon name={busy ? "circle-notch" : "terminal"} spin={busy} className="text-[13px] text-accent" />
        New terminal
        <span className="sr-only"> in {repo}</span>
      </button>
      <button onClick={() => newSession({ repo })} title={`Say what Claude should do in ${repo}, choose the account, then start`} aria-haspopup="dialog" className={cx(half, "-ml-px flex-1 rounded-r-lg text-muted")}>
        <Icon name="plus" className="text-[11px]" />
        With a task
        <span className="sr-only"> in {repo}</span>
      </button>
    </div>
  );
}

/** `all` is set when a search kept only some of its sessions: the summary still speaks for the whole project. */
type Project = { name: string; repo?: Repo; sessions: Session[]; all?: Session[]; needs: number; working: number; lastAt: number };

function summary(p: Project, now: number) {
  const busy = tallyWords(tally(p.all ?? p.sessions));
  if (busy) return busy;
  if (!p.sessions.length) return "Nothing running";
  return `Last started ${agoWords(p.lastAt, now)} ago`;
}

function ProjectCard({ p, open }: { p: Project; open: boolean }) {
  const { st, repoColor, density } = useApp();
  const now = useNow(30_000);
  const [showEnded, setShowEnded] = useState(false);
  const live = p.sessions.filter((s) => s.needsYou || !ENDED.has(s.state ?? ""));
  const ended = p.sessions.filter((s) => !live.includes(s));
  const acct = p.repo ? accountOf(st, p.repo.account) : undefined;
  const shown = showEnded || open ? p.sessions : live;
  return (
    <article className="overflow-hidden rounded-2xl border border-line bg-surface" aria-label={p.name}>
      <header className={cx("flex flex-wrap items-center gap-x-3 gap-y-2 px-3 sm:px-4", density === "compact" ? "py-2" : "py-3", shown.length > 0 || ended.length > 0 ? "border-b border-line" : "")} style={{ background: repoFill(repoColor(p.name), 7) }}>
        <RepoBadge name={p.name} size="lg" />
        <div className="min-w-[8rem] flex-1">
          <h3 className="truncate font-mono text-[15px] font-semibold leading-tight text-fg">{p.name}</h3>
          <div className="mt-0.5 flex min-w-0 items-center gap-2 text-[13px] text-muted">
            <span className={cx("truncate", p.needs > 0 && "font-medium text-signal")}>{summary(p, now)}</span>
            {acct && <AccountChip label={acct.label} color={acct.color ?? "#8f9bb0"} className="shrink-0 max-sm:hidden" />}
          </div>
        </div>
        {p.repo && (
          <button onClick={() => openHistory({ repo: p.name })} aria-haspopup="dialog" aria-label={`History of ${p.name}`} title={`History: past conversations in ${p.name}`} className="grid size-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-raised hover:text-fg">
            <Icon name="clock" className="text-[14px]" />
          </button>
        )}
        {p.repo && <NewTerminalButton repo={p.name} className="max-sm:basis-full" />}
      </header>
      {shown.length > 0 && (
        <div className="divide-y divide-line">
          {shown.map((s) => (
            <SessionRow key={sessionKey(s)} s={s} projectAccount={p.repo?.account} />
          ))}
        </div>
      )}
      {ended.length > 0 && !open && (
        <button
          className={cx("flex min-h-11 w-full items-center gap-2 px-3 text-left text-[13px] font-medium text-muted hover:bg-surface-2 hover:text-fg sm:px-4", shown.length > 0 && "border-t border-line")}
          aria-expanded={showEnded}
          onClick={() => setShowEnded(!showEnded)}
        >
          <Icon name="chevron-down" className={cx("text-[10px] transition-transform", !showEnded && "-rotate-90")} />
          {showEnded ? "Hide" : "Show"} {ended.length} finished
        </button>
      )}
    </article>
  );
}

/** Home: every project with what is running in it and one button to open a terminal there. */
export function ProjectsPanel({ className }: { className?: string }) {
  const { st } = useApp();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();

  const projects = useMemo(() => {
    const m = new Map<string, Project>();
    for (const r of projectsOf(st)) m.set(r.name, { name: r.name, repo: r, sessions: [], needs: 0, working: 0, lastAt: 0 });
    for (const s of st.sessions) {
      // The main chat has its own panel; it is not a project.
      if (isMainChat(st, s) || isChat(st, s)) continue;
      const name = repoOf(s, st.repos);
      const p = m.get(name) ?? { name, sessions: [], needs: 0, working: 0, lastAt: 0 };
      m.set(name, p);
      p.sessions.push(s);
      const phase = phaseOf(s);
      if (phase === "needs") p.needs++;
      else if (phase === "working") p.working++;
      p.lastAt = Math.max(p.lastAt, s.startedAt);
    }
    const list = [...m.values()].sort((a, b) => Number(b.needs > 0) - Number(a.needs > 0) || Number(b.working > 0) - Number(a.working > 0) || b.lastAt - a.lastAt || a.name.localeCompare(b.name));
    if (!needle) return list;
    // A search matches a project by name, or keeps only its sessions that match.
    return list.flatMap((p) => {
      if (p.name.toLowerCase().includes(needle)) return [p];
      const sessions = p.sessions.filter((s) => [s.name, s.id, s.waitingFor, s.line?.branch, accountOf(st, s.account)?.label].some((x) => x?.toLowerCase().includes(needle)));
      return sessions.length ? [{ ...p, sessions, all: p.sessions }] : [];
    });
  }, [st, needle]);

  // Typing in the search box should not leave a stale scroll position behind.
  useEffect(() => {
    if (needle) window.scrollTo({ top: 0 });
  }, [needle]);

  const errors = Object.entries(st.errors);

  return (
    <section className={cx("flex min-w-0 flex-col gap-3", className)} aria-label="Projects">
      <SectionHead title="Projects" count={projectsOf(st).length || undefined}>
        {(projectsOf(st).length > 3 || st.sessions.length > 6) && (
          <div className="relative w-[min(260px,52vw)]">
            <Icon name="magnifying-glass" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[12px] text-faint" />
            <input
              className="field pl-9 text-sm"
              type="search"
              data-session-search
              placeholder="Find a project or session"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && (setQ(""), e.currentTarget.blur())}
              aria-label="Find a project or session"
            />
          </div>
        )}
        <Button size="sm" variant="quiet" icon="folder-plus" onClick={openAddFolder}>
          Add a folder
        </Button>
      </SectionHead>

      {errors.map(([k, v]) => (
        <div key={k} className="flex items-start gap-3 rounded-xl border border-fail/35 bg-fail-soft px-4 py-3 text-sm">
          <Icon name="triangle-exclamation" className="mt-0.5 text-fail" />
          <div className="min-w-0">
            <div className="font-medium text-fg">Could not list sessions for {accountOf(st, k)?.label ?? k}</div>
            <div className="break-words font-mono text-xs text-muted">{v}</div>
          </div>
        </div>
      ))}

      {projectsOf(st).length === 0 && st.sessions.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface">
          <Empty
            icon="terminal"
            title="Add your first project"
            action={
              <Button variant="primary" icon="folder-plus" onClick={openAddFolder}>
                Add a folder
              </Button>
            }
          >
            A project is a folder with your code. Once it is here, one click opens a Claude Code terminal in it.
          </Empty>
        </div>
      ) : projects.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface">
          <Empty icon="inbox" title={`Nothing matches "${q}"`}>
            Try part of a project or session name.
          </Empty>
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,460px),1fr))] items-start gap-3">
          {projects.map((p) => (
            <ProjectCard key={p.name} p={p} open={!!needle} />
          ))}
        </div>
      )}
    </section>
  );
}
