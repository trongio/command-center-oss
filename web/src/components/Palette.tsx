import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { IconName } from "../icon-names";
import type { Tasks } from "../../../src/types";
import { useApp } from "../lib/ctx";
import { phaseOf, projectsOf, repoOf, sessionKey, sessionTitle } from "../lib/format";
import { go, popOut } from "../lib/router";
import { cardPrompt, ghPrompt } from "../lib/tasks";
import { openAddFolder } from "../views/AddFolder";
import { openNewProject } from "../views/NewProject";
import { openFolderTerminal, openHistory } from "../lib/history";
import { flipTheme, useTheme } from "../lib/theme";
import { Sheet, useBackToClose, useDialog } from "./overlay";
import { RepoBadge } from "./repo";
import { Icon, Kbd, StateBadge, cx } from "./ui";

type Cmd = { id: string; group: string; label: string; detail?: string; lead: ReactNode; trail?: ReactNode; words: string; run: () => void };

const lead = (icon: IconName) => (
  <span className="grid size-[22px] shrink-0 place-items-center text-muted">
    <Icon name={icon} className="text-[13px]" />
  </span>
);

/** Ctrl+K: jump to a session, start one in a project, start a task, act on a session, change section, flip a setting. */
export function Palette({ open, onClose, tasks }: { open: boolean; onClose: () => void; tasks?: Tasks | null }) {
  const { st, attach, act, logs, newSession, newChat, openTerminal, focusChat, density, setDensity, openShortcuts } = useApp();
  const [, , shown] = useTheme();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useBackToClose(open, onClose);
  useDialog(box, open, onClose);
  useEffect(() => {
    if (open) (setQ(""), setActive(0));
  }, [open]);

  const all = useMemo<Cmd[]>(() => {
    if (!open) return [];
    const sessions: Cmd[] = st.sessions.filter((s) => !(st.conductor?.id && s.id === st.conductor.id && s.account === st.conductor.account)).map((s) => {
      const repo = repoOf(s, st.repos);
      return {
        id: `s-${sessionKey(s)}`,
        group: "Sessions",
        label: sessionTitle(s),
        detail: repo,
        lead: <RepoBadge name={repo} size="sm" />,
        trail: <StateBadge phase={phaseOf(s)} />,
        words: `${sessionTitle(s)} ${repo} ${s.id ?? ""} ${s.waitingFor ?? ""} ${s.line?.branch ?? ""} ${phaseOf(s)}`,
        run: () => attach(s),
      };
    });
    const start: Cmd[] = projectsOf(st).flatMap((r) => [
      { id: `t-${r.name}`, group: "Projects", label: `New terminal in ${r.name}`, lead: <RepoBadge name={r.name} size="sm" />, words: `new terminal open start ${r.name}`, run: () => void openTerminal(r.name) },
      { id: `n-${r.name}`, group: "Projects", label: `New session with a task in ${r.name}`, lead: <RepoBadge name={r.name} size="sm" />, words: `new session task prompt start ${r.name}`, run: () => newSession({ repo: r.name }) },
    ]);
    // What you can do to a session without opening it.
    const actions: Cmd[] = st.sessions
      .filter((s) => s.kind === "background" && !!s.id && !(st.conductor?.id && s.id === st.conductor.id && s.account === st.conductor.account))
      .flatMap((s) => {
        const repo = repoOf(s, st.repos);
        const one = (verb: string, icon: IconName, words: string, run: () => void): Cmd => ({ id: `a-${verb}-${sessionKey(s)}`, group: "Actions", label: `${verb} ${sessionTitle(s)}`, detail: repo, lead: lead(icon), words: `${verb} ${words} ${sessionTitle(s)} ${repo}`, run });
        return [
          one("Show recent output of", "file-lines", "logs output", () => logs(s)),
          ...(s.pid ? [one("Stop", "stop", "end kill", () => act(s, "stop"))] : [one("Start again", "rotate-right", "restart resume continue", () => act(s, "respawn"))]),
        ];
      });
    // Tasks that can be started: cards that are to do or in progress, and Agent-ready items.
    const todo: Cmd[] = [
      ...(tasks?.cards ?? [])
        .filter((c) => c.status === "todo" || c.status === "in-progress")
        .map((c): Cmd => ({ id: `k-${c.repo}-${c.id}`, group: "Tasks", label: `Start ${c.id}: ${c.title}`, detail: c.repo, lead: lead("list-check"), words: `task start ${c.id} ${c.title} ${c.repo} ${c.status}`, run: () => newSession({ repo: c.repo, name: c.id.toLowerCase(), prompt: cardPrompt(c) }) })),
      ...(tasks?.github ?? [])
        .filter((g) => g.status === "Agent-ready" && g.url && (g.project === "Hub" || st.repos.some((r) => r.name === g.repo)))
        .map((g): Cmd => ({ id: `h-${g.id}`, group: "Tasks", label: `Start ${g.repo ? `${g.repo}#${g.number ?? ""}` : g.project}: ${g.title}`, lead: lead("github"), words: `task start issue ${g.title} ${g.repo ?? ""} ${g.project}`, run: () => newSession({ repo: g.repo, name: `${g.repo ?? "hub"}-${g.number ?? ""}`, prompt: ghPrompt(g) }) })),
    ];
    const nav = (label: string, icon: IconName, run: () => void, words = ""): Cmd => ({ id: `g-${label}`, group: "Go to", label, lead: lead(icon), words: `${label} ${words}`, run });
    const dev = (label: string, icon: IconName, run: () => void, words = ""): Cmd => ({ id: `d-${label}`, group: "This device", label, lead: lead(icon), words: `${label} ${words}`, run });
    return [
      ...(st.conductor?.enabled ? [{ ...nav("Main chat", "bolt", focusChat, "conductor chief ask"), group: "Ask" }] : []),
      ...sessions,
      ...start,
      ...(st.chats?.repo ? [{ ...nav("New chat", "plus", () => void newChat(), "chat talk ask general question"), group: "Ask" }] : []),
      { id: "new-session", group: "Projects", label: "New session", lead: lead("plus"), words: "new session start task prompt", run: () => newSession() },
      ...todo,
      ...actions,
      nav("Projects", "folder", () => go({ kind: "tab", tab: "sessions" }), "sessions home"),
      nav("Terminals", "table-columns", () => go({ kind: "tab", tab: "terminals" }), "grid tiles monitor all workspace"),
      nav("Terminals in a new window", "window-restore", () => popOut({ kind: "tab", tab: "terminals" }), "grid monitor second screen"),
      ...(st.chats?.repo ? [nav("Chats", "mug-hot", () => go({ kind: "tab", tab: "chats" }), "general conversations")] : []),
      { id: "folder-terminal", group: "Projects", label: "New terminal in a folder…", lead: lead("folder"), words: "new terminal folder directory home custom path browse open anywhere", run: () => openFolderTerminal() },
      { id: "history", group: "Go to", label: "History: past conversations", lead: lead("clock"), words: "history past old conversations chats transcripts resume continue read search", run: () => openHistory() },
      { id: "add-folder", group: "Projects", label: "Add a folder as a project", lead: lead("folder-plus"), words: "add folder project existing repo directory import open", run: openAddFolder },
      { id: "new-project", group: "Projects", label: "New project", lead: lead("folder-plus"), words: "new project create repo folder scaffold laravel bun remotion clone", run: openNewProject },
      nav("Tasks", "list-check", () => go({ kind: "tab", tab: "tasks" })),
      nav("Settings", "gear", () => go({ kind: "tab", tab: "settings" }), "accounts projects repos colours theme alerts claude app remote control phone hosts main chat updates version"),
      nav("Big-screen overview in a new window", "window-restore", () => popOut({ kind: "wall" }), "wall monitor"),
      dev(shown === "light" ? "Switch to dark" : "Switch to light", shown === "light" ? "moon" : "sun", () => flipTheme(shown), "theme"),
      dev(density === "compact" ? "Comfortable rows, with previews" : "Compact rows", density === "compact" ? "expand" : "compress", () => setDensity(density === "compact" ? "comfortable" : "compact"), "density"),
      dev("Keyboard shortcuts", "keyboard", openShortcuts, "keys help"),
    ];
  }, [open, st, tasks, attach, act, logs, newSession, newChat, openTerminal, focusChat, density, setDensity, openShortcuts, shown]);

  const shownCmds = useMemo(() => {
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return all;
    return all
      .map((c, i) => ({ c, i, hay: c.words.toLowerCase() }))
      .filter((x) => tokens.every((t) => x.hay.includes(t)))
      .sort((a, b) => Number(b.c.label.toLowerCase().startsWith(tokens[0])) - Number(a.c.label.toLowerCase().startsWith(tokens[0])) || a.i - b.i)
      .map((x) => x.c);
  }, [all, q]);

  useEffect(() => {
    setActive(0);
  }, [q]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open) return null;
  const runCmd = (c: Cmd | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) (e.preventDefault(), setActive((a) => Math.min(shownCmds.length - 1, a + 1)));
    else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) (e.preventDefault(), setActive((a) => Math.max(0, a - 1)));
    else if (e.key === "Enter") (e.preventDefault(), runCmd(shownCmds[active]));
  };
  let lastGroup = "";
  return createPortal(
    <div className="fixed inset-0 z-[65] flex items-start justify-center px-3 pt-[max(12px,10dvh)]">
      <div className="absolute inset-0 animate-fade bg-[var(--c-scrim)]" onClick={onClose} />
      <div ref={box} role="dialog" aria-modal="true" aria-label="Search and commands" className="relative flex max-h-[min(560px,76dvh)] w-full max-w-[620px] animate-drop flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-[0_24px_70px_-16px_rgb(0_0_0/0.55)]" onKeyDown={onKey}>
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Icon name="magnifying-glass" className="text-[14px] text-faint" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find a session, task, action or place"
            aria-label="Find a session, a task, an action or a place"
            className="h-[52px] min-w-0 flex-1 bg-transparent text-[16px] text-fg outline-none placeholder:text-faint"
            role="combobox"
            aria-expanded="true"
            aria-controls="cc-palette-list"
            aria-activedescendant={shownCmds[active] ? `cc-cmd-${active}` : undefined}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
          />
          <Kbd className="max-sm:hidden">Esc</Kbd>
        </div>
        <div ref={list} id="cc-palette-list" role="listbox" className="scroll-thin min-h-0 flex-1 overflow-y-auto p-1.5">
          {shownCmds.length === 0 && <div className="px-3 py-8 text-center text-sm text-muted">Nothing matches "{q}". Try a session, a project, a task or a section.</div>}
          {shownCmds.map((c, i) => {
            const head = c.group !== lastGroup;
            lastGroup = c.group;
            return (
              <div key={c.id}>
                {head && <div className={cx("px-2.5 pb-1 text-xs font-semibold text-faint", i > 0 ? "pt-3" : "pt-1.5")}>{c.group}</div>}
                <button
                  id={`cc-cmd-${i}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === active}
                  onPointerMove={() => i !== active && setActive(i)}
                  onClick={() => runCmd(c)}
                  className={cx("flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[14.5px]", i === active ? "bg-raised text-fg" : "text-fg/90")}
                >
                  {c.lead}
                  <span className="min-w-0 truncate font-medium">{c.label}</span>
                  {c.detail && <span className="min-w-0 shrink-[2] truncate font-mono text-xs text-muted">{c.detail}</span>}
                  <span className="flex-1" />
                  {c.trail}
                </button>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-4 border-t border-line px-4 py-2 text-xs text-muted max-sm:hidden">
          <span className="inline-flex items-center gap-1.5">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> move
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Kbd>Enter</Kbd> open
          </span>
          <span className="flex-1" />
          <span>Terminals keep Ctrl+K for Claude Code.</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const PAGE_KEYS: [string[], string][] = [
  [["Ctrl", "K"], "Search sessions and commands"],
  [["J"], "Next session or waiting card"],
  [["K"], "Previous session or waiting card"],
  [["Enter"], "Open the focused session"],
  [["Space"], "Preview the focused session"],
  [["/"], "Search the session list"],
  [["C"], "Type in the main chat"],
  [["N"], "New session"],
  [["Alt", "1-9"], "Terminals: go to that terminal"],
  [["Ctrl", "Alt", "arrows"], "Terminals: go to the one beside it"],
  [["Alt", "0"], "Terminals: make the focused one large, or small again"],
  [["Alt", "Shift", "Left/Right"], "Terminals: move the focused one a place left or right"],
  [["Ctrl", "Alt", "PgUp/PgDn"], "Terminals: previous or next page"],
  [["F6"], "Leave a terminal for its toolbar; again for the next terminal"],
  [["Esc"], "Close a dialog or menu (inside a terminal it goes to Claude Code)"],
  [["?"], "This list"],
];

export function PageShortcuts({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Keyboard shortcuts" icon="keyboard">
      {/* Focusable, so the list can be scrolled with the keyboard when the window is short. */}
      <dl tabIndex={0} aria-label="Keyboard shortcuts" className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-5 gap-y-2.5 rounded-lg text-[15px]">
        {PAGE_KEYS.map(([keys, what]) => (
          <div key={what} className="contents">
            <dt className="flex gap-1">
              {keys.map((k) => (
                <Kbd key={k} className="h-6 min-w-6 px-1.5 text-xs">
                  {k}
                </Kbd>
              ))}
            </dt>
            <dd className="text-muted">{what}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 rounded-xl bg-surface-2 p-3 text-sm text-muted">These work while the page has focus. With a terminal focused every key goes to Claude Code, so press F6 first to leave it. Claude Code's own keys are behind the keyboard button in the terminal toolbar.</p>
    </Sheet>
  );
}

/** Page-level keys. They never fire from a terminal or a text field (Ctrl+K excepted, outside terminals). */
export function usePageKeys({ togglePalette, openShortcuts, newSession, focusChat }: { togglePalette: () => void; openShortcuts: () => void; newSession: () => void; focusChat: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target instanceof Element ? e.target : null;
      // Terminals stop their key events before they get here; this is the second lock on that door.
      if (t?.closest(".xterm")) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        togglePalette();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (t?.closest("input, textarea, select, [contenteditable]")) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (e.key === "j" || e.key === "k") {
        const rows = [...document.querySelectorAll<HTMLElement>("[data-nav-row]")].filter((r) => r.offsetParent !== null);
        if (!rows.length) return;
        const at = rows.indexOf(document.activeElement as HTMLElement);
        const next = rows[at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + (e.key === "j" ? 1 : -1)))];
        e.preventDefault();
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: "nearest" });
      } else if (e.key === "/") {
        const input = document.querySelector<HTMLInputElement>("[data-session-search]");
        if (input) (e.preventDefault(), input.focus());
      } else if (e.key === "n") (e.preventDefault(), newSession());
      else if (e.key === "c") (e.preventDefault(), focusChat());
      else if (e.key === "?") (e.preventDefault(), openShortcuts());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePalette, openShortcuts, newSession, focusChat]);
}
