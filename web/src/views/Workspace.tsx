import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Session } from "../../../src/types";
import { Menu, useBackToClose, useLayer, useUi } from "../components/overlay";
import { SessionPreview, previewKeyOf } from "../components/Preview";
import { RepoBadge, repoFill } from "../components/repo";
import { SessionStatus } from "../components/StatusLine";
import { ActivityStrip, NowLine } from "../components/Activity";
import { activityKeyOf, openActivity } from "../lib/activity";
import { type TerminalApi, TerminalPane, termAction, termKill, useTextSizeItems } from "../components/Terminal";
import { Icon, IconButton, Kbd, cx } from "../components/ui";
import { type Tile, isShell, tileKey, useApp } from "../lib/ctx";
import { accountColor, accountOf, ago, canAttach, canStop, isChat, isMainChat, phaseOf, projectsOf, repoOf, sessionKey, sessionTitle } from "../lib/format";
import { type Area, MIN_TILE_HEIGHT, layoutPage, minTileWidth, neighbour, paginate, reorder } from "../lib/grid";
import { type Nav, navKey } from "../lib/keys";
import { useNow } from "../lib/live";
import { usePref } from "../lib/prefs";
import { type Choice, askedInText, dialogOf, oneKey, screenKey, tellChoice, usePreview } from "../lib/preview";
import { api, call, errText } from "../lib/api";
import { popOut } from "../lib/router";
import { tallyOf } from "../lib/status";
import { limitsOf, usageOld, usageSentence } from "../lib/usage";
import { useOpenWindows } from "../lib/windows";
import { TERMINAL_WINDOW_HELP, statusWords } from "../lib/words";
import { LiveStatus } from "./Chrome";
import { NewTerminalButton } from "./Sessions";
import { RunsOut } from "./Usage";

const ENDED = new Set(["done", "failed", "stopped"]);
const GAP = 8;
const toneInk = { needs: "text-signal", working: "text-work", done: "text-done", failed: "text-fail", quiet: "text-muted" };
const termTone = { needs: "text-[var(--ansi-3)]", working: "text-[var(--ansi-6)]", done: "text-[var(--ansi-2)]", failed: "text-[var(--ansi-1)]", quiet: "text-[var(--term-muted)]" };

type Filter = "all" | "waiting" | "working";

/** A session that has stopped for good: nothing is running and it is not asking anything. */
const hasEnded = (s: Session) => !s.pid && !s.needsYou && ENDED.has(s.state ?? "");

// ---------- the list on the left ----------

/** One session in the list: what it is doing, its last lines, its status line. Click opens it in the grid. */
const RailTile = memo(function RailTile({ s, open, showRepo, onOpen }: { s: Session; open: boolean; showRepo?: boolean; onOpen: (s: Session) => void }) {
  const { st, continueHere, act, stopRemote } = useApp();
  const now = useNow(15_000);
  const p = usePreview(previewKeyOf(s));
  const w = statusWords(s, p, now);
  const repo = repoOf(s, st.repos);
  const waiting = phaseOf(s) === "needs";
  const openable = canAttach(s);
  const elsewhere = useOpenWindows().has(`${s.account}:${s.id}`) && openable;
  const stoppable = canStop(st, s);
  const removable = openable && !s.pid && !isMainChat(st, s);
  // The preview shows the question and the last lines; the status line need not say them again.
  const rest = p?.lines.length && (waiting || w.tone === "working") ? undefined : w.rest;
  const actKey = s.pid ? activityKeyOf(s) : null;
  return (
    // Not a control itself: the name is the button, stretched over the tile (styles.css).
    <div
      className={cx(
        "rail-tile group relative flex flex-col gap-1.5 rounded-xl border px-3 py-2.5 text-left transition-colors",
        waiting ? "border-signal-line bg-signal-soft" : open ? "border-accent/55 bg-accent-soft/50" : "border-line bg-surface",
        openable && !waiting && !open && "hover:border-line-strong hover:bg-surface-2",
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        {showRepo && <RepoBadge name={repo} size="sm" />}
        {openable ? (
          <button data-rail-key={`${s.account}:${s.id}`} aria-pressed={open} onClick={() => onOpen(s)} className="stretched min-w-0 flex-1 truncate text-left text-[14px] font-medium text-fg">
            {sessionTitle(s)}
            <span className="sr-only">
              , {repo}. {w.lead}
              {w.rest ? `: ${w.rest}` : ""}. {elsewhere ? "Goes to its window." : open ? "Goes to its terminal." : "Opens its terminal."}
            </span>
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-fg">{sessionTitle(s)}</span>
        )}
        {elsewhere ? (
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent">
            <Icon name="window-restore" style="regular" className="text-[10px]" /> Open in another window
          </span>
        ) : open ? (
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent">
            <Icon name="check" className="text-[10px]" /> Open
          </span>
        ) : (
          <span className="shrink-0 text-xs text-faint tabular">{ago(s.startedAt, now)}</span>
        )}
        {(stoppable || removable || !!s.rcHost || !!actKey) && (
          <Menu
            className="relative z-[1] -my-2 -mr-1.5 !size-8"
            label={`More actions for ${sessionTitle(s)}`}
            items={[
              { label: "What it is doing", icon: "layer-group", onSelect: () => actKey && openActivity(actKey), hidden: !actKey },
              { label: "Stop session", icon: "power-off", onSelect: () => act(s, "stop"), hidden: !stoppable, danger: true },
              { label: `Stop Remote Control for ${s.rcHost}`, icon: "tower-broadcast", onSelect: () => stopRemote(s), hidden: !s.rcHost, danger: true },
              { label: "Remove from the list", icon: "trash", onSelect: () => act(s, "rm"), hidden: !removable, danger: true },
            ]}
          />
        )}
      </div>
      {/* One status line: what it is doing right now when that says more, else its status in words. The preview under it shows the question or the last lines, so they are not repeated here. */}
      <NowLine
        s={s}
        className="-my-1"
        fallback={
          <div className="flex min-w-0 items-baseline gap-1.5 text-[13px]">
            {waiting && <span className="size-1.5 shrink-0 translate-y-[-1px] animate-beacon rounded-full bg-signal" aria-hidden />}
            <span className={cx("font-medium", openable ? "shrink-0" : "min-w-0", toneInk[w.tone])}>
              {w.lead}
              {rest && ":"}
            </span>
            {rest && <span className="truncate text-muted">{rest}</span>}
          </div>
        }
      />
      <SessionPreview s={s} variant="row" className="!px-2 !py-1.5" />
      {s.line && <SessionStatus s={s} />}
      {!openable && s.sessionId && (
        <div className="relative z-[1] mt-0.5 flex flex-wrap items-center gap-2">
          <button title={TERMINAL_WINDOW_HELP} onClick={() => void continueHere(s)} className="inline-flex min-h-9 items-center rounded-lg bg-raised px-3 text-[13px] font-medium text-fg hover:bg-line-strong/60">
            Continue here
          </button>
          {stoppable && (
            <button title="Ends this session. Asks first." onClick={() => act(s, "stop")} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium text-fail hover:bg-fail/10">
              <Icon name="power-off" className="text-[11px]" /> Stop
              <span className="sr-only"> {sessionTitle(s)}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});

function GroupHead({ children, tone }: { children: ReactNode; tone?: "signal" }) {
  return <div className={cx("flex min-h-8 items-center gap-2 px-1 pt-1 text-[13px] font-semibold", tone === "signal" ? "text-signal" : "text-muted")}>{children}</div>;
}

/** Every session, grouped: what waits for you first, then the chats, then each project. */
function Rail({ onOpen, openKeys, filter, setFilter, className }: { onOpen: (s: Session) => void; openKeys: Set<string>; filter: Filter; setFilter: (f: Filter) => void; className?: string }) {
  const { st, repoColor } = useApp();
  const [q, setQ] = useState("");
  const [showEnded, setShowEnded] = useState(false);
  const needle = q.trim().toLowerCase();

  const view = useMemo(() => {
    const match = (s: Session) => !needle || [sessionTitle(s), s.id, repoOf(s, st.repos), s.line?.branch, s.waitingFor].some((x) => x?.toLowerCase().includes(needle));
    const all = st.sessions.filter(match);
    const live = all.filter((s) => !hasEnded(s));
    const ended = all.filter(hasEnded);
    const shown = (filter === "working" ? live.filter((s) => phaseOf(s) === "working") : filter === "waiting" ? [] : [...live, ...(showEnded || needle ? ended : [])]).filter((s) => !s.needsYou);
    const groups = new Map<string, Session[]>();
    for (const r of projectsOf(st)) if (filter === "all" && (!needle || r.name.toLowerCase().includes(needle))) groups.set(r.name, []);
    const chats: Session[] = [];
    for (const s of shown) {
      if (isMainChat(st, s) || isChat(st, s)) chats.push(s);
      else {
        const name = repoOf(s, st.repos);
        groups.set(name, [...(groups.get(name) ?? []), s]);
      }
    }
    const rank = (list: Session[]) => (list.some((s) => phaseOf(s) === "working") ? 0 : list.length ? 1 : 2);
    return {
      waiting: filter === "working" ? [] : all.filter((s) => s.needsYou),
      chats: chats.sort((a, b) => Number(isMainChat(st, b)) - Number(isMainChat(st, a)) || b.startedAt - a.startedAt),
      projects: [...groups.entries()].sort((a, b) => rank(a[1]) - rank(b[1]) || a[0].localeCompare(b[0])),
      ended: ended.length,
    };
  }, [st, needle, filter, showEnded]);

  const t = tallyOf(st);
  const counts = { waiting: t.waiting.length, working: t.working.length };
  const isOpen = (s: Session) => canAttach(s) && openKeys.has(`${s.account}:${s.id}`);
  const nothing = !view.waiting.length && !view.chats.length && !view.projects.some(([, l]) => l.length) && (filter !== "all" || !!needle);
  const chip = (f: Filter, label: string, n?: number) => (
    <button
      role="radio"
      aria-checked={filter === f}
      onClick={() => setFilter(f)}
      className={cx("seg inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-[13px] font-medium transition-colors", filter === f ? "seg-on" : "text-muted hover:text-fg")}
    >
      {label}
      {n != null && <span className={cx("tabular", f === "waiting" && n > 0 ? "font-semibold text-signal" : "text-muted")}>{n}</span>}
    </button>
  );

  return (
    <aside className={cx("flex min-h-0 flex-col", className)} aria-label="Sessions">
      <div className="flex shrink-0 flex-col gap-2 px-3 pb-2 pt-3">
        <div className="relative">
          <Icon name="magnifying-glass" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[12px] text-faint" />
          <input
            className="field pl-9 text-sm"
            type="search"
            data-session-search
            placeholder="Find a session"
            aria-label="Find a session"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && (setQ(""), e.currentTarget.blur())}
          />
        </div>
        <div className="flex rounded-lg border border-line bg-surface-2 p-0.5" role="radiogroup" aria-label="Show">
          {chip("all", "All")}
          {chip("waiting", "Waiting", counts.waiting)}
          {chip("working", "Working", counts.working)}
        </div>
      </div>
      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 pb-4">
        {view.waiting.length > 0 && (
          <>
            <GroupHead tone="signal">
              <Icon name="hand" className="text-[11px]" /> Waiting for you
            </GroupHead>
            {view.waiting.map((s) => (
              <RailTile key={sessionKey(s)} s={s} open={isOpen(s)} showRepo onOpen={onOpen} />
            ))}
          </>
        )}
        {view.chats.length > 0 && (
          <>
            <GroupHead>
              <Icon name="mug-hot" style="regular" className="text-[13px]" /> Chats
            </GroupHead>
            {view.chats.map((s) => (
              <RailTile key={sessionKey(s)} s={isMainChat(st, s) ? { ...s, title: "Main chat" } : s} open={isOpen(s)} onOpen={onOpen} />
            ))}
          </>
        )}
        {view.projects.map(([name, list]) => (
          <section key={name} className="flex flex-col gap-1.5" aria-label={name}>
            <div className="mt-1 flex min-h-10 items-center gap-2 rounded-lg px-1.5" style={{ background: repoFill(repoColor(name), 8) }}>
              <RepoBadge name={name} size="sm" />
              <span className="min-w-0 flex-1 truncate font-mono text-[13px] font-semibold text-fg">{name}</span>
              {st.repos.some((r) => r.name === name) && <RailNewTerminal repo={name} />}
            </div>
            {list.map((s) => (
              <RailTile key={sessionKey(s)} s={s} open={isOpen(s)} onOpen={onOpen} />
            ))}
          </section>
        ))}
        {nothing && <div className="px-2 py-8 text-center text-sm text-muted">{needle ? `Nothing matches "${q}".` : filter === "waiting" ? "Nothing is waiting for you." : "Nothing is working right now."}</div>}
        {filter === "all" && !needle && view.ended > 0 && (
          <button className="mt-1 flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-2 text-left text-[13px] font-medium text-muted hover:bg-surface-2 hover:text-fg" aria-expanded={showEnded} onClick={() => setShowEnded(!showEnded)}>
            <Icon name="chevron-down" className={cx("text-[10px] transition-transform", !showEnded && "-rotate-90")} />
            {showEnded ? "Hide" : "Show"} {view.ended} ended {view.ended === 1 ? "session" : "sessions"}
          </button>
        )}
      </div>
    </aside>
  );
}

/** "New terminal" in a project's row of the list: one click, it opens as a tile. */
function RailNewTerminal({ repo }: { repo: string }) {
  const { openTerminal } = useApp();
  const [busy, setBusy] = useState(false);
  return (
    <button
      disabled={busy}
      title={`Start a session in ${repo} and open its terminal`}
      onClick={async () => {
        setBusy(true);
        await openTerminal(repo);
        setBusy(false);
      }}
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-muted hover:bg-surface hover:text-fg disabled:opacity-60"
    >
      <Icon name={busy ? "circle-notch" : "plus"} spin={busy} className="text-[10px]" />
      New terminal
    </button>
  );
}

// ---------- a tile of the grid ----------

function StatePill({ s }: { s: Session }) {
  const p = usePreview(previewKeyOf(s));
  const now = useNow(15_000);
  const w = statusWords(s, p, now);
  return (
    <span className={cx("inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full bg-[var(--term-key)] px-2 text-[11.5px] font-medium", termTone[w.tone])}>
      {w.tone === "working" ? <Icon name="circle-notch" spin className="text-[9px]" /> : <span className="size-1.5 rounded-full bg-current" />}
      {w.lead}
    </span>
  );
}

/** One row: grip, project, session, what it is doing, then its status line when there is room. */
function TileHead({ s, title, repo, icon, grip = true, named }: { s?: Session; title: string; repo?: string | null; icon?: ReactNode; grip?: boolean; /** The name already shows right above (the phone's row of open terminals): here the project stands in for it. */ named?: boolean }) {
  const quiet = named && !!repo;
  return (
    <div className="flex min-w-0 items-center gap-2">
      {grip && <Icon name="grip-vertical" className="shrink-0 cursor-grab text-[11px] text-[var(--term-muted)] opacity-50" />}
      {icon ?? (repo && <RepoBadge name={repo} size="sm" />)}
      <span className={quiet ? "sr-only" : "min-w-0 shrink truncate text-[13.5px] font-semibold text-[var(--term-fg)]"}>{title}</span>
      {repo && <span className={cx("min-w-0 truncate font-mono", quiet ? "max-w-[50%] shrink-0 text-[13px] font-medium text-[var(--term-fg)]" : "shrink-[3] text-[11.5px] text-[var(--term-muted)] @max-[520px]/term:hidden")}>{repo}</span>}
      {s && <StatePill s={s} />}
      {s?.line && <SessionStatus s={s} variant="bar" className="ml-1 min-w-0 flex-1" />}
    </div>
  );
}

/**
 * The question a waiting session asks, with its answers as buttons when one key answers it.
 * The answers are never cut short: they wrap onto lines of their own, and the question gives way first.
 */
function WaitingBanner({ s, onType }: { s: Session; onType: () => void }) {
  const { st, answer } = useApp();
  const { toast } = useUi();
  const p = usePreview(previewKeyOf(s));
  const dialog = useMemo(() => (p ? dialogOf(p.lines) : null), [p]);
  const prompt = dialog?.prompt ?? null;
  const seen = useMemo(() => (p ? screenKey(p.lines) : ""), [p]);
  const [answered, setAnswered] = useState<string | null>(null);
  // A question Claude asked in plain words, with no dialog: shown so the banner says what it asked.
  const asked = useMemo(() => (p && !prompt ? askedInText(p.lines) : null), [p, prompt]);
  const [sending, setSending] = useState<string | null>(null);
  // "No, and tell Claude what to do differently" was picked: a field opens here for the words.
  const [telling, setTelling] = useState<Choice | null>(null);
  const [text, setText] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const choices = dialog?.cut ? [] : (prompt?.options.filter(oneKey) ?? []);
  const resting = !!answered && answered === seen;
  const more = !prompt || choices.length < prompt.options.length;
  const tell = telling && prompt?.options.find((o) => o.key === telling.key && o.label === telling.label);
  const press = async (c: Choice) => {
    setSending(c.key);
    await answer(s, prompt!.question, c, seen);
    setAnswered(seen);
    setTimeout(() => setAnswered(null), 25_000);
    setSending(null);
    setTelling(null);
  };
  const say = async () => {
    const t = text.trim();
    if (!t || !tell || sending) return;
    setSending("text");
    try {
      await call(api.sessions[":acct"][":id"]["reply-text"].$post({ param: { acct: s.account, id: s.id! }, json: { key: tell.key, question: prompt!.question, label: tell.label, screen: seen, text: t.slice(0, 2000) } }));
      toast(st.demo ? "Demo mode: nothing was sent" : `Sent to ${sessionTitle(s)}`);
      setText("");
      setTelling(null);
    } catch (e) {
      toast("Could not send your answer", true, errText(e));
    } finally {
      setSending(null);
    }
  };
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-[var(--preview-q-bg)] bg-[var(--preview-q-bg)] px-3 py-1.5 text-[13px]" role="status">
      <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-[var(--preview-q)]">
        <span className="size-2 animate-beacon rounded-full bg-[var(--preview-q)]" aria-hidden />
        Waiting for you
      </span>
      <span className="min-w-[6rem] flex-1 truncate font-medium text-[var(--term-fg)]" title={prompt?.question ?? asked ?? undefined}>
        {prompt?.question ?? asked ?? (s.waitingFor ? `${s.waitingFor[0].toUpperCase()}${s.waitingFor.slice(1)}` : "Claude has a question")}
      </span>
      <span className="flex min-w-0 max-w-full flex-wrap items-stretch gap-1.5">
        {choices.map((c) => (
          <button
            key={c.key}
            disabled={!!sending || resting}
            aria-expanded={tellChoice(c) ? !!tell : undefined}
            onClick={() => {
              if (!tellChoice(c)) return void press(c);
              setTelling(c);
              setTimeout(() => field.current?.focus(), 0);
            }}
            className={cx("inline-flex min-h-7 min-w-0 max-w-full items-center gap-1.5 rounded-md border bg-[var(--term-bar)] px-2 py-[3px] text-left text-[12.5px] font-medium leading-5 text-[var(--term-fg)] hover:border-[var(--preview-q)] disabled:opacity-60", tell && tellChoice(c) ? "border-[var(--preview-q)]" : "border-[var(--term-line)]")}
          >
            {sending === c.key ? <Icon name="circle-notch" spin className="text-[10px]" /> : <Kbd className="shrink-0 border-transparent bg-[var(--preview-q-bg)] text-[var(--preview-q)]">{c.key}</Kbd>}
            <span className="min-w-0 [overflow-wrap:anywhere]">{c.label.replace(/\s*\(esc\)\s*$/i, "")}</span>
          </button>
        ))}
        {more && (
          <button onClick={onType} className="inline-flex min-h-7 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-[var(--term-muted)] hover:bg-[var(--term-key)] hover:text-[var(--term-fg)]">
            {choices.length ? "Type an answer" : "Answer in the terminal"}
          </button>
        )}
      </span>
      {tell && (
        <form
          className="flex basis-full flex-wrap items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void say();
          }}
        >
          <input
            ref={field}
            value={text}
            maxLength={2000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => (e.stopPropagation(), e.key === "Escape" && setTelling(null))}
            placeholder="Tell Claude what to do instead"
            aria-label={`Tell ${sessionTitle(s)} what to do instead`}
            enterKeyHint="send"
            autoCapitalize="sentences"
            className="h-8 min-w-0 flex-1 basis-40 rounded-md border border-[var(--term-line)] bg-[var(--term-bg)] px-2.5 text-[13px] text-[var(--term-fg)] outline-none placeholder:text-[var(--term-muted)] focus:border-[var(--preview-q)] max-sm:text-[16px]"
          />
          <button type="submit" disabled={!text.trim() || !!sending} className="inline-flex h-8 items-center rounded-md bg-[var(--preview-q)] px-3 text-[12.5px] font-semibold text-[var(--term-bg)] disabled:opacity-50">
            Send
          </button>
          <button type="button" disabled={!!sending || resting} onClick={() => void press(tell)} className="inline-flex h-8 items-center rounded-md px-2 text-[12.5px] font-medium text-[var(--term-muted)] hover:bg-[var(--term-key)] hover:text-[var(--term-fg)]">
            Just say no
          </button>
        </form>
      )}
    </div>
  );
}

type TileProps = {
  tile: Tile;
  s?: Session;
  /** Just opened: the list may not have it yet. */
  fresh: boolean;
  focused: boolean;
  zoomed: boolean;
  onPage: boolean;
  phone?: boolean;
  style?: CSSProperties;
  onFocus: (key: string) => void;
  onClose: (key: string) => void;
  onZoom: (key: string) => void;
  onNav: (nav: Nav) => void;
  onDrop: (from: string, to: string) => void;
  /** Moves the tile one place left or right in the grid; absent where there is nowhere to go. */
  onMove?: (key: string, step: 1 | -1) => void;
  canMove?: { left: boolean; right: boolean };
  register: (key: string, api: TerminalApi | null) => void;
};

const GridTile = memo(function GridTile({ tile, s, fresh, focused, zoomed, onPage, phone, style, onFocus, onClose, onZoom, onNav, onDrop, onMove, canMove, register }: TileProps) {
  const { st, repoColor, openTerminal, act, setTiles } = useApp();
  const textSize = useTextSizeItems();
  const key = tileKey(tile);
  const shell = isShell(tile);
  const repoName = shell ? tile.shell : s ? repoOf(s, st.repos) : (tile.repo ?? null);
  // Remember the project while the session is listed, so the tile still knows it once the session is gone.
  const known = !shell && s ? repoOf(s, st.repos) : null;
  useEffect(() => {
    if (known && !isShell(tile) && tile.repo !== known) setTiles((l) => l.map((x) => (tileKey(x) === key ? { ...x, repo: known } : x)));
  }, [known, key, tile, setTiles]);
  const repo = st.repos.find((r) => r.name === repoName);
  const chat = !!s && (isChat(st, s) || isMainChat(st, s));
  const accent = repo && !repo.chat ? repoColor(repo.name) : undefined;
  const api = useRef<TerminalApi>(null);
  const [over, setOver] = useState(false);
  // One pulse when the session starts waiting. Not on load, and not again until it has stopped waiting.
  const [pulse, setPulse] = useState(0);
  const was = useRef(!!s?.needsYou);
  useEffect(() => {
    if (s?.needsYou && !was.current) setPulse((n) => n + 1);
    was.current = !!s?.needsYou;
  }, [s?.needsYou]);
  useEffect(() => {
    register(key, { send: (d) => api.current?.send(d), focus: () => api.current?.focus() });
    return () => register(key, null);
  }, [key, register]);

  const ended = !shell && !fresh && (!s || hasEnded(s));
  const title = shell ? "Shell" : s ? (isMainChat(st, s) ? "Main chat" : sessionTitle(s)) : (tile as { id: string }).id;
  const drag = phone
    ? undefined
    : {
        draggable: true,
        onDragStart: (e: React.DragEvent) => {
          e.dataTransfer.setData("text/cc-tile", key);
          e.dataTransfer.effectAllowed = "move";
        },
        onDoubleClick: (e: React.MouseEvent) => !(e.target as Element).closest("button") && onZoom(key),
        className: "cursor-grab active:cursor-grabbing",
      };
  const dropProps = {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes("text/cc-tile")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setOver(true);
    },
    onDragLeave: (e: React.DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false),
    onDrop: (e: React.DragEvent) => {
      setOver(false);
      const from = e.dataTransfer.getData("text/cc-tile");
      if (from) (e.preventDefault(), onDrop(from, key));
    },
  };
  const frame = cx("term-tile relative min-h-0 min-w-0", !phone && "overflow-hidden rounded-xl border border-line-strong", zoomed && "term-zoomed", over && "tile-drop");
  const closeBtn = <IconButton icon="xmark" label={shell ? "Close this shell" : "Close; the session keeps running. F6 moves the keyboard between the terminal and these buttons."} className={termAction} onClick={() => onClose(key)} />;
  // Stop sits beside Close but looks nothing like it. It reads the live process when pressed, not this tile's state.
  const killable = !shell && !!s && !isMainChat(st, s);
  const killBtn = killable && <IconButton icon="power-off" label={`Stop ${sessionTitle(s!)}. Asks first.`} className={termKill} onClick={() => act(s!, "stop")} />;

  if (ended)
    return (
      <div className={cx(frame, "term-colors flex flex-col bg-[var(--term-bg)] text-[var(--term-fg)]")} style={style} {...dropProps}>
        <div {...drag} className={cx("flex min-h-[44px] items-center gap-1 border-b border-[var(--term-line)] bg-[var(--term-bar)] pl-2.5 pr-1", drag?.className)}>
          <div className="min-w-0 flex-1">
            <TileHead title={title} repo={chat ? null : repoName} s={s} grip={!phone} named={phone} />
          </div>
          {closeBtn}
        </div>
        <div className="grid min-h-0 flex-1 place-items-center p-6 text-center">
          <div className="flex max-w-sm flex-col items-center gap-3">
            <Icon name="circle-check" className="text-[22px] text-[var(--term-muted)]" />
            <div className="text-[15px] font-semibold">{s ? "This session has finished" : "This session has ended"}</div>
            <div className="text-sm text-[var(--term-muted)]">{s ? "Its conversation is kept. Start it again to keep going." : "It is no longer in the list."}</div>
            <div className="flex flex-wrap justify-center gap-2">
              {s && (
                <button className="min-h-10 rounded-lg bg-[var(--term-key)] px-3.5 text-sm font-medium hover:brightness-110" onClick={() => act(s, "respawn")}>
                  Start it again
                </button>
              )}
              {repo && !repo.chat && (
                <button className="min-h-10 rounded-lg bg-[var(--ansi-4)] px-3.5 text-sm font-medium text-[var(--term-bg)] hover:brightness-110" onClick={() => (onClose(key), void openTerminal(repo.name))}>
                  Open a new terminal here
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );

  return (
    <div className={frame} style={{ ...style, ...(accent ? ({ "--tile-accent": accent } as CSSProperties) : {}) }} {...dropProps}>
      <TerminalPane
        acct={shell ? "shell" : tile.acct}
        id={shell ? tile.key : tile.id}
        url={shell ? `/ws/shell?repo=${encodeURIComponent(tile.shell)}` : undefined}
        initialInput={shell ? tile.cmd : undefined}
        api={api}
        accent={accent}
        tint={repo?.tint}
        repo={repo && !repo.chat ? repo.name : undefined}
        compact={!phone}
        ctxPct={s?.line?.ctxPct}
        waiting={!!s?.needsYou}
        keys={phone}
        autoFocus={focused}
        gpu={onPage}
        scrollback={focused ? 10_000 : 2_500}
        onFocusChange={(f) => f && onFocus(key)}
        onNav={phone ? undefined : onNav}
        barProps={drag}
        className="size-full"
        head={<TileHead s={s} title={title} grip={!phone} named={phone} repo={chat ? null : repoName} icon={shell ? <span className="grid size-[22px] shrink-0 place-items-center rounded-md bg-[var(--term-key)] text-[var(--term-muted)]"><Icon name="terminal" className="text-[10px]" /></span> : undefined} />}
        banner={
          <>
            {s?.needsYou && <WaitingBanner s={s} onType={() => api.current?.focus()} />}
            {!shell && <ActivityStrip s={s} />}
          </>
        }
        actions={
          <>
            {!phone && <IconButton icon={zoomed ? "compress" : "expand"} label={zoomed ? "Back to the grid (Alt+0)" : "Make it large (Alt+0)"} className={termAction} onClick={() => onZoom(key)} />}
            {!shell && <IconButton icon="window-restore" iconStyle="regular" label="Move to its own window" className={cx(termAction, "@max-[620px]/term:hidden")} onClick={() => (popOut({ kind: "term", acct: tile.acct, id: tile.id }), onClose(key))} />}
            <Menu
              className={termAction}
              label="More"
              items={[
                { label: "Move left", icon: "arrow-left", onSelect: () => onMove?.(key, -1), hidden: !onMove || !canMove?.left },
                { label: "Move right", icon: "arrow-right", onSelect: () => onMove?.(key, 1), hidden: !onMove || !canMove?.right },
                ...textSize,
                { label: "Move to its own window", icon: "window-restore", onSelect: () => !shell && (popOut({ kind: "term", acct: tile.acct, id: tile.id }), onClose(key)), hidden: shell },
              ]}
            />
            {killBtn}
            {closeBtn}
          </>
        }
      />
      {pulse > 0 && <div key={pulse} aria-hidden className="tile-pulse" />}
    </div>
  );
});

// ---------- the strip on top ----------

function UsagePills() {
  const { st } = useApp();
  const now = useNow(30_000);
  const level = (v: number) => (v >= 85 ? "text-fail" : v >= 60 ? "text-signal" : "text-fg");
  return (
    <div className="flex min-w-0 items-center gap-2 overflow-hidden">
      {st.usage.map((u) => (
        <span key={u.account} className="inline-flex h-8 shrink-0 items-center gap-2 rounded-full border border-line px-3 text-[12.5px] text-muted tabular" title={`${accountOf(st, u.account)?.label ?? u.account}: ${usageSentence(u, now)}`}>
          <span className="size-2 rounded-full" style={{ background: accountColor(st, u.account) }} />
          <span className="font-medium text-fg">{accountOf(st, u.account)?.label ?? u.account}</span>
          {limitsOf(u).map((l) => (
            <span key={l.id}>
              {l.label} <span className={cx("font-semibold", level(l.used))}>{Math.round(l.used)}%</span>
              <RunsOut u={u} limit={l.id} now={now} className="ml-1.5" />
            </span>
          ))}
          {limitsOf(u).length === 0 && <span>No data yet</span>}
          {usageOld(u, now) && u.updatedAt && <span className="italic">{ago(u.updatedAt * 1000, now)} ago</span>}
        </span>
      ))}
    </div>
  );
}

function Counts({ setFilter }: { setFilter: (f: Filter) => void }) {
  const { st } = useApp();
  const t = tallyOf(st);
  const waiting = t.waiting.length, working = t.working.length, finished = t.finished.length;
  const pill = "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium tabular";
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <button onClick={() => setFilter("waiting")} className={cx(pill, waiting ? "border-signal-line bg-signal-soft text-signal" : "border-line text-muted hover:text-fg")}>
        <Icon name="hand" className="text-[11px]" />
        {waiting} waiting
      </button>
      <button onClick={() => setFilter("working")} className={cx(pill, "border-line hover:text-fg", working ? "text-work" : "text-muted")}>
        <Icon name="circle-notch" spin={working > 0} className="text-[11px]" />
        {working} working
      </button>
      <span className={cx(pill, "border-line text-muted max-xl:hidden")}>
        <Icon name="circle-check" className={cx("text-[11px]", finished > 0 && "text-done")} />
        {finished} finished
      </span>
    </div>
  );
}

// ---------- the view ----------

/** What the grid and the phone view share: the open tiles, which one has the keyboard, opening and closing. */
function useTiles() {
  const { st, tiles, setTiles, wanted, attach } = useApp();
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const apis = useRef(new Map<string, TerminalApi>());
  const register = useCallback((key: string, api: TerminalApi | null) => void (api ? apis.current.set(key, api) : apis.current.delete(key)), []);
  // Tiles opened in this visit are trusted to exist for a moment, until the session list catches up.
  const opened = useRef(new Map<string, number>());
  const known = useRef(new Set(tiles.map(tileKey)));
  for (const t of tiles) {
    const k = tileKey(t);
    if (!known.current.has(k)) (known.current.add(k), opened.current.set(k, Date.now()));
  }
  const now = useNow(5_000);
  const fresh = (key: string) => now - (opened.current.get(key) ?? 0) < 25_000;
  const sessionOf = (t: Tile) => (isShell(t) ? undefined : st.sessions.find((s) => s.account === t.acct && s.id === t.id));
  const close = useCallback(
    (key: string) => {
      setTiles((l) => l.filter((t) => tileKey(t) !== key));
      // The keyboard goes back to the session's row in the list, where it was opened from.
      setTimeout(() => document.querySelector<HTMLElement>(`[data-rail-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true }), 0);
    },
    [setTiles],
  );
  const focus = useCallback((key: string) => {
    setFocusKey(key);
    // The pane may be mounting or changing page; give it a frame.
    setTimeout(() => apis.current.get(key)?.focus(), 60);
  }, []);
  return { st, tiles, setTiles, wanted, attach, focusKey, setFocusKey, register, fresh, sessionOf, close, focus, apis };
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const read = () => setSize((s) => (s.width === el.clientWidth && s.height === el.clientHeight ? s : { width: el.clientWidth, height: el.clientHeight }));
    read();
    // One layout pass per frame, however many resize notifications arrive.
    const ro = new ResizeObserver(() => (raf ||= requestAnimationFrame(() => ((raf = 0), read()))));
    ro.observe(el);
    return () => (ro.disconnect(), cancelAnimationFrame(raf));
  }, []);
  return [ref, size] as const;
}

/** #/terminals on a wide screen: the session list, and every open terminal arranged in a grid. */
/** The most an empty Terminals view opens by itself. */
export const OPEN_WAITING_MAX = 3;
export const OPEN_WAITING_PREF = "cc.openWaiting";

/**
 * Arriving at an empty Terminals view while sessions wait for you opens them (the ones waiting
 * longest, at most three), and says so with a way to close them again. Once per visit: closing
 * them all does not bring them back. Settings can turn it off.
 */
function useOpenWaiting() {
  const { st, tiles, setTiles } = useApp();
  const { toast } = useUi();
  const [on] = usePref(OPEN_WAITING_PREF, true);
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    if (!on || tiles.length) return;
    const waiting = tallyOf(st)
      .waiting.filter((s) => canAttach(s) && !isMainChat(st, s))
      .sort((a, b) => a.startedAt - b.startedAt)
      .slice(0, OPEN_WAITING_MAX);
    if (!waiting.length) return;
    const opened: Tile[] = waiting.map((s) => ({ acct: s.account, id: s.id! }));
    const keys = new Set(opened.map(tileKey));
    setTiles(opened);
    const n = opened.length;
    toast(`Opened ${n === 1 ? "the session" : `the ${n} sessions`} waiting for you`, false, undefined, { label: n === 1 ? "Close it" : "Close them", ms: 8000, run: () => setTiles((l) => l.filter((t) => !keys.has(tileKey(t)))) });
    // Only on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

export function Workspace() {
  const t = useTiles();
  const { st, tiles, setTiles, wanted, attach, focusKey } = t;
  const [railOpen, setRailOpen] = usePref("cc.railOpen", true);
  const [openWaiting] = usePref(OPEN_WAITING_PREF, true);
  const [filter, setFilter] = useState<Filter>("all");
  const [fontSize] = usePref("cc.termFont", window.innerWidth >= 2200 ? 14 : 13);
  const [zoom, setZoom] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [gridRef, size] = useSize<HTMLElement>();

  const area: Area = { width: size.width, height: size.height, minW: minTileWidth(fontSize), minH: MIN_TILE_HEIGHT, gap: GAP };
  const { perPage, pages } = paginate(tiles.length, area);
  const at = Math.min(page, pages - 1);
  const pageTiles = tiles.slice(at * perPage, (at + 1) * perPage);
  const layout = layoutPage(pageTiles.length, area);
  const keys = tiles.map(tileKey);
  const openKeys = useMemo(() => new Set(keys), [keys.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => void (zoom && !keys.includes(zoom) && setZoom(null)), [zoom, keys]);
  useOpenWaiting();

  const goTo = useCallback(
    (key: string) => {
      const i = keys.indexOf(key);
      if (i < 0) return;
      setPage(Math.floor(i / perPage));
      setZoom((z) => (z && z !== key ? null : z));
      t.focus(key);
    },
    [keys.join("|"), perPage, t.focus], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // A tile asked for from elsewhere (the list, the palette, a new terminal) takes the keyboard.
  const seen = useRef(wanted?.n ?? 0);
  useEffect(() => {
    if (!wanted || wanted.n === seen.current) return;
    seen.current = wanted.n;
    goTo(wanted.key);
  }, [wanted, goTo]);

  const onNav = useCallback(
    (nav: Nav) => {
      if (nav.to === "index") return void (keys[nav.index] && goTo(keys[nav.index]));
      if (nav.to === "page") return void setPage((p) => Math.max(0, Math.min(pages - 1, Math.min(p, pages - 1) + nav.step)));
      const current = focusKey && keys.includes(focusKey) ? focusKey : keys[at * perPage];
      if (!current) return;
      if (nav.to === "move") return void onMoveRef.current(current, nav.step);
      if (nav.to === "zoom") return void (setZoom((z) => (z === current ? null : current)), t.focus(current));
      const on = pageTiles.map(tileKey);
      const next = on[neighbour(on.indexOf(current), nav.dir, layout)];
      if (next) (setZoom((z) => (z ? next : z)), t.focus(next));
    },
    [keys.join("|"), focusKey, at, perPage, pages, layout.cols, layout.rows, pageTiles.length, goTo, t.focus], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Escape puts a large tile back (with the keyboard in a terminal, Escape is Claude Code's; Alt+0 does it there).
  useLayer(!!zoom, () => setZoom(null));
  // The same keys while no terminal has the keyboard.
  const navRef = useRef(onNav);
  navRef.current = onNav;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.target as Element | null)?.closest?.("input, textarea, select, [role='dialog'], [role='menu']")) return;
      const nav = navKey(e);
      if (nav) (e.preventDefault(), navRef.current(nav));
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const onZoom = useCallback((key: string) => (setZoom((z) => (z === key ? null : key)), t.focus(key)), [t.focus]); // eslint-disable-line react-hooks/exhaustive-deps
  // A dragged tile takes the place it was dropped on; the ones between shift by one.
  const onDrop = useCallback((from: string, to: string) => setTiles((l) => reorder(l, l.findIndex((x) => tileKey(x) === from), l.findIndex((x) => tileKey(x) === to))), [setTiles]);
  const onMove = useCallback(
    (key: string, step: 1 | -1) => {
      setTiles((l) => {
        const i = l.findIndex((x) => tileKey(x) === key);
        return reorder(l, i, i + step);
      });
      t.focus(key);
    },
    [setTiles, t.focus], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const waitingElsewhere = (p: number) => tiles.slice(p * perPage, (p + 1) * perPage).some((x) => t.sessionOf(x)?.needsYou);

  // Tiles keep their place in the DOM (sorted by key) and are arranged with `order`, so moving one never remounts a terminal.
  const stable = useMemo(() => [...tiles].sort((a, b) => tileKey(a).localeCompare(tileKey(b))), [tiles]);

  return (
    <div className="relative flex h-dvh min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex h-[52px] shrink-0 items-center gap-3 border-b border-line px-3">
        <IconButton icon="bars-staggered" label={railOpen ? "Hide the session list" : "Show the session list"} aria-pressed={railOpen} onClick={() => setRailOpen(!railOpen)} className={cx("size-9", railOpen && "text-accent")} />
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Terminals</h1>
        <Counts setFilter={(f) => (setFilter(f), setRailOpen(true))} />
        <div className="min-w-0 flex-1" />
        <div className="min-w-0 max-2xl:hidden">
          <UsagePills />
        </div>
        {pages > 1 && (
          <nav className="flex shrink-0 items-center gap-1" aria-label="Pages of terminals">
            <IconButton icon="chevron-left" label="Previous page (Ctrl+Alt+PageUp)" className="size-9" disabled={at === 0} onClick={() => setPage(at - 1)} />
            {Array.from({ length: pages }, (_, p) => (
              <button
                key={p}
                aria-current={p === at ? "page" : undefined}
                aria-label={`Page ${p + 1} of ${pages}${waitingElsewhere(p) ? ", one is waiting for you" : ""}`}
                onClick={() => setPage(p)}
                className={cx("relative grid h-8 min-w-8 place-items-center rounded-md px-2 text-[13px] font-semibold tabular", p === at ? "bg-raised text-fg" : "text-muted hover:bg-raised/60 hover:text-fg")}
              >
                {p + 1}
                {p !== at && waitingElsewhere(p) && <span className="absolute right-0.5 top-0.5 size-2 animate-beacon rounded-full bg-signal" />}
              </button>
            ))}
            <IconButton icon="chevron-right" label="Next page (Ctrl+Alt+PageDown)" className="size-9" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} />
          </nav>
        )}
        <LiveStatus compact />
      </header>
      <div className="flex min-h-0 flex-1">
        {railOpen && <Rail onOpen={attach} openKeys={openKeys} filter={filter} setFilter={setFilter} className="w-[340px] shrink-0 border-r border-line bg-surface/40 min-[1700px]:w-[372px] 3xl:w-[404px]" />}
        <main id="main" tabIndex={-1} ref={gridRef} className="relative m-2 min-w-0 flex-1 outline-none" aria-label="Open terminals">
          {tiles.length === 0 ? (
            <div className="grid h-full place-items-center rounded-2xl border border-dashed border-line-strong">
              <div className="flex w-full max-w-lg flex-col items-center gap-4 px-6 text-center">
                <Icon name="table-columns" className="text-[30px] text-faint" />
                <div className="text-[19px] font-semibold tracking-[-0.01em]">Click a session to open it here</div>
                <div className="text-muted">
                  Open as many as you like. They arrange themselves and keep running live side by side.
                  {openWaiting && " When sessions wait for you, they open here as you arrive (Settings can turn that off)."}
                </div>
                {projectsOf(st).length > 0 && (
                  <div className="grid gap-2 pt-1 text-left">
                    {projectsOf(st)
                      .slice(0, 4)
                      .map((r) => (
                        <div key={r.name} className="flex items-center gap-2.5">
                          <RepoBadge name={r.name} size="md" />
                          <span className="min-w-0 flex-1 truncate font-mono text-[14px] font-medium text-fg">{r.name}</span>
                          <NewTerminalButton repo={r.name} />
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="grid size-full" style={{ gap: GAP, gridTemplateColumns: `repeat(${layout.tracks}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${layout.rows}, minmax(0, 1fr))` }}>
              {stable.map((tile) => {
                const key = tileKey(tile);
                const i = keys.indexOf(key);
                const onPage = i >= at * perPage && i < (at + 1) * perPage;
                const zoomed = zoom === key;
                // A large tile covers the grid; the ones under it stay where they are and keep running.
                const style: CSSProperties = zoomed ? { position: "absolute", inset: 0, zIndex: 10 } : onPage ? { order: i, gridColumn: `span ${layout.spans[i - at * perPage] ?? 1}` } : { display: "none" };
                return (
                  <GridTile
                    key={key}
                    tile={tile}
                    s={t.sessionOf(tile)}
                    fresh={t.fresh(key)}
                    focused={focusKey === key}
                    zoomed={zoomed}
                    onPage={onPage || zoomed}
                    style={style}
                    onFocus={t.setFocusKey}
                    onClose={t.close}
                    onZoom={onZoom}
                    onNav={onNav}
                    onDrop={onDrop}
                    onMove={onMove}
                    canMove={{ left: i > 0, right: i < keys.length - 1 }}
                    register={t.register}
                  />
                );
              })}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

/** #/terminals on a phone: the list is the screen; an open terminal fills it, with the others one tap away. */
export function WorkspacePhone({ chrome }: { chrome: (list: ReactNode) => ReactNode }) {
  const t = useTiles();
  const { st, tiles, wanted, attach, focusKey } = t;
  const [filter, setFilter] = useState<Filter>("all");
  const [active, setActive] = useState<string | null>(null);
  const keys = tiles.map(tileKey);
  const seen = useRef(wanted?.n ?? 0);
  useEffect(() => {
    if (!wanted || wanted.n === seen.current) return;
    seen.current = wanted.n;
    setActive(wanted.key);
  }, [wanted]);
  useEffect(() => void (active && !keys.includes(active) && setActive(keys[0] ?? null)), [active, keys]);
  const openKeys = useMemo(() => new Set(keys), [keys.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const tile = tiles.find((x) => tileKey(x) === active);
  const noop = useCallback(() => {}, []);
  // The open-terminals screen owns a history entry: Back closes it and stays on this tab.
  useBackToClose(!!tile, () => setActive(null));

  return (
    <>
      {chrome(
        <>
          {tiles.length > 0 && (
            <button onClick={() => setActive(focusKey && keys.includes(focusKey) ? focusKey : keys[0])} className="mx-3 mt-3 flex min-h-12 items-center gap-3 rounded-xl border border-accent/50 bg-accent-soft px-4 text-left text-[15px] font-medium">
              <Icon name="terminal" className="text-accent" />
              <span className="flex-1">
                {tiles.length} open terminal{tiles.length === 1 ? "" : "s"}
              </span>
              <Icon name="chevron-right" className="text-[12px] text-muted" />
            </button>
          )}
          <Rail onOpen={attach} openKeys={openKeys} filter={filter} setFilter={setFilter} />
        </>,
      )}
      {tile && (
        <div className="fixed inset-0 z-40 flex flex-col bg-[var(--term-bg)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]" role="dialog" aria-modal="true" aria-label="Open terminals">
          <div className="no-scrollbar flex h-[52px] shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line bg-surface px-1.5">
            <IconButton icon="chevron-left" label="Back to the list" onClick={() => setActive(null)} />
            {tiles.map((x) => {
              const k = tileKey(x);
              const s = t.sessionOf(x);
              const repo = isShell(x) ? x.shell : s ? repoOf(s, st.repos) : null;
              return (
                <button
                  key={k}
                  aria-current={k === active ? "true" : undefined}
                  onClick={() => setActive(k)}
                  className={cx("inline-flex h-11 max-w-[46vw] shrink-0 items-center gap-2 rounded-lg border px-2.5 text-[13px] font-medium", k === active ? "border-accent/60 bg-accent-soft text-fg" : "border-line text-muted")}
                >
                  {repo && <RepoBadge name={repo} size="xs" />}
                  <span className="truncate">{isShell(x) ? "Shell" : s ? (isMainChat(st, s) ? "Main chat" : sessionTitle(s)) : x.id}</span>
                  {s?.needsYou && <span className="size-2 shrink-0 animate-beacon rounded-full bg-signal" />}
                </button>
              );
            })}
          </div>
          <div className="flex min-h-0 flex-1">
            <GridTile
              key={tileKey(tile)}
              tile={tile}
              s={t.sessionOf(tile)}
              fresh={t.fresh(tileKey(tile))}
              focused
              zoomed={false}
              onPage
              phone
              style={{ flex: 1 }}
              onFocus={t.setFocusKey}
              onClose={t.close}
              onZoom={noop}
              onNav={noop}
              onDrop={noop}
              register={t.register}
            />
          </div>
        </div>
      )}
    </>
  );
}
