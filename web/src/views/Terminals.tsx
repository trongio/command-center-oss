import { useEffect, useRef, useState, type Ref } from "react";
import type { Session } from "../../../src/types";
import { Menu, useBackToClose, useDialog, useUi } from "../components/overlay";
import { previewKeyOf } from "../components/Preview";
import { RepoBadge } from "../components/repo";
import { SessionStatus } from "../components/StatusLine";
import { ActivityAside, ActivityStrip, ActivityToggle } from "../components/Activity";
import { type TerminalApi, TerminalPane, termAction, termKill, useTextSizeItems } from "../components/Terminal";
import { Icon, IconButton, cx } from "../components/ui";
import { api, call, errText } from "../lib/api";
import { type Docked, useApp } from "../lib/ctx";
import { isChat, isMainChat, repoOf, sessionTitle } from "../lib/format";
import { useNow } from "../lib/live";
import { meaningful, usePreview } from "../lib/preview";
import { popOut } from "../lib/router";
import { announceWindow, askToDock, isPopOut } from "../lib/windows";
import { statusWords } from "../lib/words";

export function findSession(sessions: Session[], d: Docked) {
  return sessions.find((s) => s.account === d.acct && s.id === d.id);
}

const toneInk = { needs: "text-[var(--ansi-3)]", working: "text-[var(--ansi-6)]", done: "text-[var(--ansi-2)]", failed: "text-[var(--ansi-1)]", quiet: "text-[var(--term-muted)]" };

/** What the session is doing, in words, for a terminal bar. */
function StatePill({ s }: { s: Session }) {
  const p = usePreview(previewKeyOf(s));
  const now = useNow(15_000);
  const w = statusWords(s, p, now);
  return (
    // On a narrow bar only the dot stays, so the session's name keeps the room.
    <span title={w.lead} className={cx("inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full bg-[var(--term-key)] px-2.5 text-xs font-medium @max-[520px]/term:px-2", toneInk[w.tone])}>
      {w.tone === "working" ? <Icon name="circle-notch" spin className="text-[10px]" /> : <span className="size-1.5 rounded-full bg-current" />}
      <span className="@max-[520px]/term:sr-only">{w.lead}</span>
    </span>
  );
}

/** Terminal bar title: the project tile, the session name and what it is doing, then its status line. */
export function TermHead({ d, s, title }: { d: Docked; s?: Session; title?: string }) {
  const { st } = useApp();
  const chat = !!s && isChat(st, s);
  const repo = s ? repoOf(s, st.repos) : null;
  return (
    <div className="flex min-w-0 items-center gap-2.5 py-1.5">
      {title ? (
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-[var(--term-key)] text-[var(--ansi-4)]">
          <Icon name="bolt" className="text-[12px]" />
        </span>
      ) : (
        repo && <RepoBadge name={repo} size="md" />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate text-[14px] font-semibold leading-tight text-[var(--term-fg)]">{title ?? (s ? sessionTitle(s) : d.id)}</span>
          {!title && repo && !chat && <span className="truncate font-mono text-[11.5px] text-[var(--term-muted)] @max-[560px]/term:hidden">{repo}</span>}
          {s && <StatePill s={s} />}
        </div>
        {s?.line ? <SessionStatus s={s} variant="bar" className="mt-0.5" /> : <div className="mt-0.5 truncate font-mono text-[11.5px] leading-tight text-[var(--term-muted)]">{s ? (title ? "Ask it anything about your projects" : "Close keeps it running") : "Not in the session list"}</div>}
      </div>
    </div>
  );
}

/** Stop, as its own confirmed action. Close never stops anything. */
function useStop(s: Session | undefined) {
  const { act, st } = useApp();
  // Offered whatever the cached list says: pressing it reads the live process first (lib/end.ts).
  return s && !isMainChat(st, s) ? () => act(s, "stop") : undefined;
}

/** Bar actions shared by every terminal: find lives in the pane; here are pop out, stop and close. */
function TermActions({ d, s, onClose, closeLabel = "Close", popOutToo, onDock }: { d: Docked; s?: Session; onClose?: () => void; closeLabel?: string; popOutToo?: boolean; /** In a window of its own: puts the terminal back on the main page. */ onDock?: () => void }) {
  const stop = useStop(s);
  const textSize = useTextSizeItems();
  const pop = () => (popOut({ kind: "term", ...d }), onClose?.());
  return (
    <>
      <div className="contents @max-[880px]/term:hidden">
        {popOutToo && <IconButton icon="window-restore" iconStyle="regular" label="Move to its own window" className={termAction} onClick={pop} />}
      </div>
      <div className="contents @min-[880px]/term:hidden">
        <Menu
          className={termAction}
          label="More"
          items={[
            ...textSize,
            { label: "Move to its own window", icon: "window-restore", onSelect: pop, hidden: !popOutToo },
          ]}
        />
      </div>
      {stop && <IconButton icon="power-off" label={`Stop ${s ? sessionTitle(s) : "this session"}. Asks first; its conversation is kept.`} className={termKill} onClick={stop} />}
      {onDock && (
        <button onClick={onDock} title="Closes this window and opens the terminal on the main page again" className="ml-1 inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-[var(--term-fg)] hover:bg-[var(--term-key)]">
          <Icon name="arrow-left" className="text-[11px]" /> <span className="@max-[640px]/term:hidden">Back to the main page</span>
        </button>
      )}
      {onClose && (
        <button onClick={onClose} title="Closes this view; the session keeps running. F6 moves the keyboard between the terminal and these buttons." className="ml-1 inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--term-key)] px-3 text-[13px] font-medium text-[var(--term-fg)] hover:brightness-110">
          <Icon name="xmark" className="text-[11px]" /> <span className="@max-[640px]/term:hidden">{closeLabel}</span>
        </button>
      )}
    </>
  );
}

/** Offered when a terminal has closed: a fresh one in the same project. */
function EndedActions({ s }: { s?: Session }) {
  const { st, openTerminal } = useApp();
  const repo = s ? repoOf(s, st.repos) : null;
  if (!repo || !st.repos.some((r) => r.name === repo && !r.chat)) return null;
  return (
    <button className="min-h-10 rounded-lg bg-[var(--term-key)] px-3.5 font-medium hover:brightness-110" onClick={() => void openTerminal(repo)}>
      New terminal in {repo}
    </button>
  );
}

/** What a session's project gives its terminal: colour, wash strength, the repo for files and shells, and context used. */
function usePane(s?: Session) {
  const { st, repoColor } = useApp();
  const repo = s ? st.repos.find((r) => r.name === repoOf(s, st.repos)) : undefined;
  const project = repo && !repo.chat ? repo : undefined;
  return { accent: project ? repoColor(project.name) : undefined, tint: project?.tint, repo: project?.name, ctxPct: s?.line?.ctxPct };
}

/** Full-screen terminal on phones, a large panel on desktops narrower than the dock breakpoint. */
export function TermOverlay({ d, onClose }: { d: Docked | null; onClose: () => void }) {
  const { st } = useApp();
  const box = useRef<HTMLDivElement>(null);
  useBackToClose(!!d, onClose);
  // Escape typed in the terminal belongs to Claude Code (the layer stack never touches keys from .xterm). From its
  // toolbar (F6 goes there) Escape closes this, like Close, the backdrop and Back. The terminal takes the keyboard itself.
  useDialog(box, !!d, onClose, { initialFocus: false });
  const s = d ? findSession(st.sessions, d) : undefined;
  const pane = usePane(s);
  if (!d) return null;
  return (
    <div ref={box} className="fixed inset-0 z-40 flex animate-fade bg-[var(--c-scrim)] lg:p-6" role="dialog" aria-modal="true" aria-label={s ? `Terminal of ${sessionTitle(s)}` : "Terminal"} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <TerminalPane
        key={`${d.acct}:${d.id}`}
        acct={d.acct}
        id={d.id}
        {...pane}
        waiting={!!s?.needsYou}
        keys={window.matchMedia("(pointer: coarse), (max-width: 1023px)").matches}
        className="flex-1 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] lg:rounded-2xl lg:border lg:border-[var(--term-line)] lg:pt-0 lg:pb-0 lg:shadow-2xl"
        head={<TermHead d={d} s={s} />}
        banner={<ActivityStrip s={s} aside />}
        actions={
          <>
            <ActivityToggle s={s} />
            <TermActions d={d} s={s} onClose={onClose} popOutToo />
          </>
        }
        ended={<EndedActions s={s} />}
      />
      <ActivityAside s={s} className="lg:ml-3 lg:rounded-2xl lg:border lg:shadow-2xl" />
    </div>
  );
}

/** The session behind the main chat, once it is listed. */
export function useConductor() {
  const { st } = useApp();
  const c = st.conductor;
  const d = c?.account && c.id ? { acct: c.account, id: c.id } : null;
  return { info: c, d, s: d ? findSession(st.sessions, d) : undefined };
}

const STARTERS = ["What's going on?", "What needs me?"];

/**
 * The main chat: the conductor session's terminal with a friendlier frame. It is always there,
 * it cannot be closed, and the first time it offers a few things to say.
 */
export function MainChat({ className, keys, autoFocus, apiRef }: { className?: string; keys?: boolean; autoFocus?: boolean; apiRef?: Ref<TerminalApi> }) {
  const { st, toast } = useAppWithToast();
  const { info, d, s } = useConductor();
  const own = useRef<TerminalApi>(null);
  const term = (apiRef as React.RefObject<TerminalApi | null> | undefined) ?? own;
  const p = usePreview(d ? `${d.acct}:${d.id}` : null);
  const [busy, setBusy] = useState(false);
  // Starters show while the conversation is still empty.
  const empty = !!p && meaningful(p.lines).length === 0;
  const project = st.repos.find((r) => !r.chat)?.name;
  const textSize = useTextSizeItems();
  // A starter is typed into the input box and waits there: change it, add to it, then press Enter.
  const say = (text: string) => {
    term.current?.send(text);
    term.current?.focus();
  };
  const restart = async () => {
    setBusy(true);
    try {
      const r = await call(api.conductor.restart.$post());
      toast(st.demo ? "Demo mode: nothing ran" : r.output, !r.ok);
    } catch (e) {
      toast(errText(e), true);
    } finally {
      setBusy(false);
    }
  };

  if (!info?.enabled) return null;
  if (!d || info.status !== "running")
    return (
      <div className={cx("term-colors grid place-items-center bg-[var(--term-bg)] p-6 text-center text-[var(--term-fg)]", className)}>
        <div className="flex max-w-sm flex-col items-center gap-3">
          <Icon name={info.status === "error" || info.status === "stopped" ? "plug" : "circle-notch"} spin={info.status === "starting"} className="text-[22px] text-[var(--ansi-4)]" />
          <div className="text-[16px] font-semibold">{info.status === "starting" ? "Starting the main chat" : "The main chat is not running"}</div>
          {info.error && /not trusted/i.test(info.error) ? (
            <div className="text-sm text-[var(--term-muted)]">
              Claude needs you to trust its folder once. In a terminal window run <code className="font-mono text-[var(--term-fg)]">cd ~/conductor &amp;&amp; claude</code>, press 1 or Enter at the trust question, then come back and start it here.
            </div>
          ) : info.error ? (
            <div className="break-words font-mono text-xs text-[var(--term-muted)]">{info.error}</div>
          ) : (
            <div className="text-sm text-[var(--term-muted)]">{info.status === "starting" ? "One moment. It opens here by itself." : "Start it again to talk to it."}</div>
          )}
          {info.status !== "starting" && (
            <button disabled={busy} onClick={restart} className="min-h-10 rounded-lg bg-[var(--ansi-4)] px-4 font-medium text-[var(--term-bg)] hover:brightness-110 disabled:opacity-60">
              Start the main chat
            </button>
          )}
        </div>
      </div>
    );
  return (
    <div className={cx("flex min-h-0 min-w-0 flex-col", className)}>
      <TerminalPane
        key={`${d.acct}:${d.id}`}
        acct={d.acct}
        id={d.id}
        api={term}
        ctxPct={s?.line?.ctxPct}
        waiting={!!s?.needsYou}
        keys={keys}
        autoFocus={autoFocus ?? false}
        className="min-h-0 flex-1"
        head={<TermHead d={d} s={s} title="Main chat" />}
        below={
          // A row of its own under the screen, never on top of it: Claude Code's input box and status line stay readable.
          empty && (
            <div className={cx("flex shrink-0 flex-wrap items-center gap-1.5 border-t border-[var(--term-line)] bg-[var(--term-bar)] px-2", keys ? "py-2" : "py-1.5")} role="group" aria-label="Things to say: typed for you, Enter sends">
              <span className="shrink-0 pr-1 text-[11.5px] text-[var(--term-muted)] @max-[640px]/term:hidden">Start with</span>
              {[...STARTERS, ...(project ? [`Start work on ${project}`] : [])].map((t) => (
                <button
                  key={t}
                  title={`Types "${t}" for you. Press Enter to send it.`}
                  onClick={() => say(t.startsWith("Start work on") ? `${t}: ` : t)}
                  className={cx("inline-flex max-w-full shrink-0 items-center truncate rounded-full border border-[var(--term-line)] font-medium text-[var(--term-fg)] hover:border-[var(--ansi-4)] hover:bg-[var(--term-key)]", keys ? "h-11 px-4 text-sm" : "h-7 px-3 text-[12.5px]")}
                >
                  {t}
                </button>
              ))}
            </div>
          )
        }
        banner={<ActivityStrip s={s} />}
        actions={
          <Menu
            className={termAction}
            label="More"
            items={[
              ...textSize,
              { label: "Open in its own window", icon: "window-restore", onSelect: () => popOut({ kind: "term", ...d }) },
              { label: "Restart the main chat", icon: "rotate-right", onSelect: restart },
            ]}
          />
        }
      />
    </div>
  );
}

function useAppWithToast() {
  const app = useApp();
  const { toast } = useUi();
  return { ...app, toast };
}

/** #/term/<acct>/<id>: one terminal filling its own window. */
export function TermPage({ acct, id }: Docked) {
  const { st } = useApp();
  const d = { acct, id };
  const s = findSession(st.sessions, d);
  const pane = usePane(s);
  const chat = st.conductor?.account === acct && st.conductor.id === id;
  // The window title says which session this is, and when it is waiting for you.
  const name = chat ? "Main chat" : s ? `${sessionTitle(s)} · ${repoOf(s, st.repos)}` : id;
  useEffect(() => {
    document.title = `${s?.needsYou ? "● Waiting: " : ""}${name}`;
  }, [name, s?.needsYou]);
  // A window of its own tells the main page it is here, so the session's row points at it.
  useEffect(() => {
    if (isPopOut()) return announceWindow(`${acct}:${id}`);
  }, [acct, id]);
  return (
    <main id="main" className="flex h-dvh bg-[var(--term-bg)]">
      <h1 className="sr-only">{name}</h1>
      <TerminalPane
        acct={acct}
        id={id}
        {...pane}
        waiting={!!s?.needsYou}
        keys={window.matchMedia("(pointer: coarse)").matches}
        className="flex-1 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
        head={<TermHead d={d} s={s} title={chat ? "Main chat" : undefined} />}
        banner={<ActivityStrip s={s} aside />}
        actions={
          <>
            <ActivityToggle s={s} />
            <TermActions d={d} s={chat ? undefined : s} onDock={isPopOut() && window.opener ? () => (askToDock(`${acct}:${id}`), window.close()) : undefined} onClose={() => (window.opener ? window.close() : (location.hash = "#/sessions"))} closeLabel="Close window" />
          </>
        }
        ended={<EndedActions s={s} />}
      />
      <ActivityAside s={s} className="border-l" />
    </main>
  );
}
