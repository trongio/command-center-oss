import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session } from "../../src/types";
import { UiProvider, useUi } from "./components/overlay";
import { PageShortcuts, Palette, usePageKeys } from "./components/Palette";
import { PeekProvider } from "./components/Preview";
import { ActivityHost } from "./components/Activity";
import { Icon, IconButton, SectionHead, Skeleton, cx } from "./components/ui";
import { api, call, errText } from "./lib/api";
import { chime, notifyAllowed, soundOn } from "./lib/alerts";
import { Ctx, type AppCtx, type Density, type Docked, type Preset, type Tile, isShell, tileKey, useApp } from "./lib/ctx";
import { tally, tallyOf } from "./lib/status";
import { endPlan, forceAsk, rcStopAsk } from "./lib/end";
import { askForShell, focusWindow, onDockAsked, onShellAsked, onWindowClosed } from "./lib/windows";
import { assignColors, hashColor } from "./lib/repo";
import { canAttach, isChat, repoOf, sentence, sessionTitle } from "./lib/format";
import { useLive, useMedia } from "./lib/live";
import { readPref, usePref, writePref } from "./lib/prefs";
import { type Tab, parse, useRoute } from "./lib/router";
import { AlertsBell, BottomTabs, LiveStatus, NewMenu, ReconnectBanner, Sidebar, TopBar, TABS } from "./views/Chrome";
import { OutputSheet } from "./views/Hosts";
import { NeedsYou } from "./views/NeedsYou";
import { StatusStrip, UsageChips, useHomeFilter } from "./views/StatusStrip";
import { AddFolderHost } from "./views/AddFolder";
import { NewProjectHost } from "./views/NewProject";
import { NewSessionSheet } from "./views/NewSession";
import { ProjectsPanel } from "./views/Sessions";
import { SettingsView } from "./views/Settings";
import { NextUp, TasksView, cardPrompt, useTasks } from "./views/Tasks";
import { MainChat, TermOverlay, TermPage } from "./views/Terminals";
import type { TerminalApi } from "./components/Terminal";
import { UsagePanel } from "./views/Usage";
import { Mark, WallView } from "./views/Wall";
import { ChatsView, NewChatSheet, useChats } from "./views/Chats";
import { HistoryHost } from "./views/History";
import { FolderTerminalHost } from "./views/FolderTerminal";
import { Workspace, WorkspacePhone } from "./views/Workspace";

export function App() {
  return (
    <UiProvider>
      <Root />
    </UiProvider>
  );
}

function Root() {
  const { toast } = useUi();
  // The server restarted with a newer page while this one was on screen: one tap loads it.
  const { state, conn } = useLive((reload) => toast("A newer version of this page is ready", false, undefined, { label: "Reload", ms: 120_000, run: reload }));
  if (conn === "signed-out") return <SignedOut />;
  if (!state) return <Connecting />;
  return <Console st={state} conn={conn} />;
}

function SignedOut() {
  return (
    <div className="grid min-h-dvh place-items-center px-6">
      <div className="flex max-w-md flex-col items-start gap-4">
        <Mark className="size-12" />
        <h1 className="text-2xl font-semibold tracking-[-0.02em]">Sign in with your link</h1>
        <p className="text-muted">
          This browser is not signed in yet. On your computer, run <code className="font-mono text-[14px] text-fg">just phone</code> in the Command Center folder and open the link it shows on this device. You only do this once.
        </p>
        <p className="text-sm text-muted">
          On the computer itself, <code className="font-mono text-[13px] text-fg">just url</code> gives the link for its own browser (on Windows: <code className="font-mono text-[13px] text-fg">bun scripts/win.ts url</code>).
        </p>
      </div>
    </div>
  );
}

function Connecting() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 pt-[max(24px,env(safe-area-inset-top))]" aria-busy="true">
      <div className="flex items-center gap-3">
        <Mark className="size-9 animate-pulse" />
        <span className="text-muted">Connecting to the console</span>
      </div>
      <Skeleton className="h-40 rounded-2xl" />
      <div className="grid grid-cols-2 gap-3">
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-28 rounded-2xl" />
      </div>
      <Skeleton className="h-64 rounded-2xl" />
    </div>
  );
}

const DEMO_PRESET: Preset = {
  repo: "storefront",
  name: "sf-418-reorder",
  prompt: cardPrompt({ repo: "storefront", id: "SF-418", title: "", status: "todo", priority: 2, file: "tasks/SF-418.md" }),
};

function Console({ st, conn }: { st: AppCtx["st"]; conn: AppCtx["conn"] }) {
  const route = useRoute();
  const { toast, confirm } = useUi();
  const docking = useMedia("(min-width: 2200px)");
  const desktop = useMedia("(min-width: 1024px)");
  const [overlay, setOverlay] = useState<Docked | null>(null);
  const [sheet, setSheet] = useState<{ preset?: Preset } | null>(null);
  const [logOut, setLogOut] = useState<{ title: string; text: string } | null>(null);
  const [asideOpen, setAsideOpen] = usePref("cc.aside", true);
  const [density, setDensity] = usePref<Density>("cc.density", "comfortable");
  const [palette, setPalette] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const tasks = useTasks();
  // The Terminals view: sessions stay open across reloads; a plain shell lives only as long as the page.
  const [tiles, setTilesState] = useState<Tile[]>(() => readPref<Tile[]>("cc.tiles", []).filter((t) => t && !isShell(t) && typeof t.acct === "string" && typeof t.id === "string"));
  const setTiles = useCallback((next: Tile[] | ((l: Tile[]) => Tile[])) => setTilesState(next), []);
  useEffect(() => writePref("cc.tiles", tiles.filter((t) => !isShell(t))), [tiles]);
  const [wanted, setWanted] = useState<{ key: string; n: number } | null>(null);
  const want = useCallback((key: string) => setWanted((w) => ({ key, n: (w?.n ?? 0) + 1 })), []);

  const colors = useMemo(() => assignColors(st.repos), [st.repos]);
  const repoColor = useCallback((name: string) => colors.get(name) ?? hashColor(name), [colors]);

  const show = useCallback(
    (d: Docked) => {
      const same = (x: Tile) => !isShell(x) && x.acct === d.acct && x.id === d.id;
      const r = parse(location.hash);
      // The Terminals view is the one place for several terminals: there, and on a very wide screen,
      // a session opens as a tile. Elsewhere it opens over the page.
      if ((r.kind === "tab" && r.tab === "terminals") || docking) {
        setTiles((l) => (l.some(same) ? l : [...l, d]));
        setOverlay(null);
        if (!(r.kind === "tab" && r.tab === "terminals")) location.hash = "#/terminals";
        want(tileKey(d));
      } else setOverlay(d);
    },
    [docking, setTiles, want],
  );

  const openShell = useCallback(
    (repo: string, cmd?: string) => {
      const r = parse(location.hash);
      // A terminal in a window of its own keeps showing its session: the page that opened it runs the shell.
      if (r.kind === "term" && askForShell(repo, cmd)) return void toast("The shell opened on the main page");
      const tile: Tile = { shell: repo, key: Math.random().toString(36).slice(2, 10), cmd };
      // With no page to ask, this window becomes the Terminals view, its session still in it.
      const here = r.kind === "term" ? { acct: r.acct, id: r.id } : null;
      setTiles((l) => [...l, ...(here && !l.some((x) => !isShell(x) && x.acct === here.acct && x.id === here.id) ? [here] : []), tile]);
      setOverlay(null);
      location.hash = "#/terminals";
      want(tileKey(tile));
    },
    [setTiles, want, toast],
  );
  useEffect(() => onShellAsked(openShell), [openShell]);

  const openInEditor = useCallback(
    async (repo: string, path: string, line?: number) => {
      try {
        const r = await call(api.repos[":name"].open.$post({ param: { name: repo }, json: { path, line } }));
        toast(st.demo ? "Demo mode: nothing was opened" : `Opened ${path.split(/[\\/]/).pop()} in ${r.editor}`);
      } catch (e) {
        toast(`Could not open ${path}`, true, errText(e));
      }
    },
    [toast, st.demo],
  );

  const sendToChat = useCallback(
    async (text: string) => {
      const c = st.conductor;
      if (!c?.account || !c.id || !text.trim()) return;
      try {
        await call(api.sessions[":acct"][":id"].input.$post({ param: { acct: c.account, id: c.id }, json: { text: text.slice(0, 8000), submit: false } }));
        toast(st.demo ? "Demo mode: nothing was sent" : "It is in the main chat's input box, ready to send");
      } catch (e) {
        toast("Could not reach the main chat", true, errText(e));
      }
    },
    [st.conductor, st.demo, toast],
  );

  const rename = useCallback(
    async (s: Session, title: string, auto?: boolean) => {
      if (!s.id) return;
      try {
        await call(api.sessions[":acct"][":id"].title.$post({ param: { acct: s.account, id: s.id }, json: { title: title.slice(0, 200), auto } }));
        if (!auto && st.demo) toast("Demo mode: nothing was changed");
      } catch (e) {
        if (!auto) toast("Could not rename it", true, errText(e));
      }
    },
    [toast, st.demo],
  );

  const logoUrl = useCallback((repo: string) => (st.logos?.[repo] ? `/api/repos/${encodeURIComponent(repo)}/logo?v=${encodeURIComponent(st.logos[repo])}` : undefined), [st.logos]);

  const attach = useCallback(
    (s: Session) => {
      if (!canAttach(s)) {
        toast("This one runs in a terminal window on this PC. Type into it there, or use Continue here.");
        return;
      }
      // Already open in a window of its own: go to that window instead of opening a second copy.
      if (focusWindow(s.account, s.id!)) return void toast(`${sessionTitle(s)} is open in another window`);
      show({ acct: s.account, id: s.id! });
    },
    [show, toast],
  );

  const openTerminal = useCallback(
    async (repo: string, prompt?: string) => {
      try {
        const r = await call(api.sessions.$post({ json: { repo, account: "repo", prompt: prompt?.trim() || undefined, bypass: readPref("cc.bypass", false) } }));
        if (st.demo) toast("Demo mode: nothing was started");
        else if (r.id) show({ acct: r.account, id: r.id });
        else toast(`Started in ${repo}. It will show in the list in a moment.`);
      } catch (e) {
        toast(`Could not start a terminal in ${repo}`, true, errText(e));
      }
    },
    [show, toast, st.demo],
  );

  // New chat opens a box for the first message; nothing starts until it is sent from there.
  const [chatDraft, setChatDraft] = useState<{ prompt?: string; name?: string } | null>(null);
  const newChat = useCallback((starter?: { prompt?: string; name?: string }) => setChatDraft(starter ?? {}), []);

  const continueHere = useCallback(
    async (s: Session) => {
      if (!s.sessionId) return;
      if (!(await confirm({ title: `Continue ${sessionTitle(s)} here?`, body: "This opens a copy of the conversation in Command Center, with everything said so far. The one in your terminal window keeps running on its own.", action: "Continue here" }))) return;
      try {
        const r = await call(api.sessions[":acct"].continue.$post({ param: { acct: s.account }, json: { sessionId: s.sessionId } }));
        if (st.demo) toast("Demo mode: nothing was started");
        else if (r.id) show({ acct: s.account, id: r.id });
        else toast("Started. It will show in the list in a moment.");
      } catch (e) {
        toast("Could not continue that conversation here", true, errText(e));
      }
    },
    [confirm, show, toast, st.demo],
  );

  const answer = useCallback(
    async (s: Session, question: string, choice: { key: string; label: string }, screen: string) => {
      const send = async () => {
        try {
          await call(api.sessions[":acct"][":id"].reply.$post({ param: { acct: s.account, id: s.id! }, json: { key: choice.key, question, label: choice.label, screen } }));
          toast(st.demo ? "Demo mode: nothing was sent" : `Answered ${sessionTitle(s)}: ${choice.label}`);
        } catch (e) {
          toast(errText(e), true);
        }
      };
      // An answer that keeps applying ("don't ask again") waits five seconds, so a slip can be undone.
      if (STANDING_ANSWER.test(choice.label)) return void toast(`Answering "${choice.label}" in 5 seconds`, false, undefined, { label: "Undo", ms: 5000, run: () => toast("Not sent"), onExpire: () => void send() });
      await send();
    },
    [toast, st.demo],
  );

  const logs = useCallback(
    async (s: Session) => {
      try {
        const r = await call(api.sessions[":acct"][":id"].logs.$get({ param: { acct: s.account, id: s.id! } }));
        setLogOut({ title: `${repoOf(s, st.repos)}: ${sessionTitle(s)}`, text: r.output });
      } catch (e) {
        toast(errText(e), true);
      }
    },
    [st.repos, toast],
  );

  /**
   * Stop a session from its own live process state (src/end.ts): ask, stop, and only when that did not
   * end it, offer Force kill. A session with no process left is offered for removal instead.
   */
  const endSession = useCallback(
    async (s: Session) => {
      const name = sessionTitle(s);
      const ref = s.kind === "background" && s.id ? { id: s.id } : s.sessionId ? { sessionId: s.sessionId } : null;
      if (!ref) return toast(`${name} cannot be stopped from here`, true);
      try {
        const live = await call(api.sessions[":acct"].process.$get({ param: { acct: s.account }, query: ref }));
        const plan = endPlan(name, live, !!s.id);
        if (plan.step === "blocked") return toast(plan.message, true);
        if (plan.step === "gone") {
          if (!plan.remove) return toast(plan.message);
          if (!(await confirm(plan.remove))) return;
          const r = await call(api.sessions[":acct"][":id"][":action"].$post({ param: { acct: s.account, id: s.id!, action: "rm" } }));
          return r.ok ? toast(st.demo ? "Demo mode: nothing ran" : `Removed ${name}`) : toast(`Could not remove ${name}`, true, r.output);
        }
        if (!(await confirm(plan.ask))) return;
        let r = await call(api.sessions[":acct"].end.$post({ param: { acct: s.account }, json: ref }));
        if (r.alive) {
          if (!(await confirm(forceAsk(name, live.pid)))) return toast(`${name} is still running`, true, r.output);
          r = await call(api.sessions[":acct"].end.$post({ param: { acct: s.account }, json: { ...ref, force: true } }));
        }
        r.ok ? toast(st.demo ? "Demo mode: nothing ran" : `Stopped ${name}`) : toast(`Could not stop ${name}`, true, r.output);
      } catch (e) {
        toast(errText(e), true);
      }
    },
    [confirm, toast, st.demo],
  );

  /** Switch off the Remote Control host that started this session; it ends every session it started. */
  const stopRemote = useCallback(
    async (s: Session) => {
      const repo = s.rcHost;
      if (!repo) return;
      const count = st.sessions.filter((x) => x.rcHost === repo && x.pid).length;
      if (!(await confirm(rcStopAsk(repo, count)))) return;
      try {
        const r = await call(api.rc[":repo"].$post({ param: { repo }, json: { wanted: false } }));
        r.ok ? toast(st.demo ? "Demo mode: nothing ran" : `Stopped Remote Control for ${repo}`) : toast(`Could not stop Remote Control for ${repo}`, true, r.output);
      } catch (e) {
        toast(errText(e), true);
      }
    },
    [confirm, toast, st.demo, st.sessions],
  );

  const act = useCallback(
    async (s: Session, action: "stop" | "respawn" | "rm") => {
      const name = sessionTitle(s);
      if (action === "stop") return void (await endSession(s));
      if (action === "rm" && !(await confirm({ title: `Remove ${name}?`, body: "It disappears from the list. Its logs go with it.", action: "Remove", danger: true }))) return;
      try {
        const r = await call(api.sessions[":acct"][":id"][":action"].$post({ param: { acct: s.account, id: s.id!, action } }));
        const done = { stop: `Stopped ${name}`, respawn: `Started ${name} again`, rm: `Removed ${name}` }[action];
        const failed = { stop: `Could not stop ${name}`, respawn: `Could not start ${name} again`, rm: `Could not remove ${name}` }[action];
        r.ok ? toast(st.demo ? "Demo mode: nothing ran" : done) : toast(failed, true, r.output);
      } catch (e) {
        toast(errText(e), true);
      }
    },
    [confirm, toast, st.demo, endSession],
  );

  // A terminal's own window closed: offer it back here.
  const sessionsRef = useRef(st.sessions);
  sessionsRef.current = st.sessions;
  useEffect(
    () =>
      onWindowClosed((key) => {
        const s = sessionsRef.current.find((x) => `${x.account}:${x.id}` === key);
        if (s?.id && !docked.current.has(key)) toast(`The window of ${sessionTitle(s)} closed`, false, undefined, { label: "Open it here", ms: 8000, run: () => show({ acct: s.account, id: s.id! }) });
      }),
    [toast, show],
  );

  // A terminal's own window asked to come back: show it here, and say nothing about the window closing.
  const docked = useRef(new Set<string>());
  useEffect(
    () =>
      onDockAsked((key) => {
        const s = sessionsRef.current.find((x) => `${x.account}:${x.id}` === key);
        if (!s?.id) return;
        docked.current.add(key);
        setTimeout(() => docked.current.delete(key), 3000);
        show({ acct: s.account, id: s.id });
      }),
    [show],
  );

  // When something new needs you: a chime if it is on, and a notification while this tab is hidden.
  // Whatever was already waiting when the page loaded stays quiet.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const first = !seen.current;
    seen.current ??= new Set();
    let rang = false;
    for (const s of tallyOf(st).waiting) {
      const key = `${s.account}:${s.sessionId ?? s.id}:${s.waitingFor ?? s.state}`;
      if (seen.current.has(key)) continue;
      seen.current.add(key);
      if (first) continue;
      if (!rang && soundOn()) (chime(), (rang = true));
      if (document.hidden && notifyAllowed()) {
        const where = isChat(st, s) ? sessionTitle(s) : repoOf(s, st.repos);
        const n = new Notification(`${where} is waiting for you`, { body: sentence(s.waitingFor ?? "Claude has a question"), tag: key, icon: logoUrl(repoOf(s, st.repos)) });
        n.onclick = () => {
          window.focus();
          attach(s);
          n.close();
        };
      }
    }
  }, [st, attach, logoUrl]);

  // The tab title carries the count, so a waiting session shows from any other tab.
  const waitingCount = tallyOf(st).waiting.length;
  useEffect(() => {
    if (route.kind !== "term") document.title = `${waitingCount ? `(${waitingCount}) ` : ""}Command Center`;
  }, [waitingCount, route.kind]);

  // Marks the page while a text field or a terminal has the keyboard, so a phone can hide its tab bar (styles.css).
  useEffect(() => {
    const typing = (el: Element | null) => !!el && (el.matches("textarea, [contenteditable]") || (el instanceof HTMLInputElement && !["checkbox", "radio", "button", "file", "range", "color", "submit"].includes(el.type)));
    const sync = () => (typing(document.activeElement) ? (document.documentElement.dataset.typing = "") : delete document.documentElement.dataset.typing);
    // focusout fires before the next element has the focus; look again once it has settled.
    const later = () => setTimeout(sync, 0);
    document.addEventListener("focusin", sync);
    document.addEventListener("focusout", later);
    return () => {
      document.removeEventListener("focusin", sync);
      document.removeEventListener("focusout", later);
      delete document.documentElement.dataset.typing;
    };
  }, []);

  const chatRef = useRef<TerminalApi>(null);
  const focusChat = useCallback(() => {
    if (!window.matchMedia("(min-width: 1024px)").matches) return void (location.hash = "#/chat");
    if (parseHash() !== "sessions") location.hash = "#/sessions";
    setTimeout(() => chatRef.current?.focus(), 60);
  }, []);
  const togglePalette = useCallback(() => setPalette((p) => !p), []);
  const openShortcuts = useCallback(() => setShortcuts(true), []);
  const openNew = useCallback(() => setSheet({}), []);
  usePageKeys({ togglePalette, openShortcuts, newSession: openNew, focusChat });

  // Demo mode only, for screenshots: #new opens the new-session sheet, #dock opens two sessions in the Terminals view.
  const demoDone = useRef(false);
  useEffect(() => {
    if (!st.demo || demoDone.current) return;
    demoDone.current = true;
    if (location.hash === "#new") setSheet({ preset: DEMO_PRESET });
    if (location.hash === "#dock") {
      if (!readPref<Tile[]>("cc.tiles", []).length) setTiles(st.sessions.filter((s) => canAttach(s)).slice(0, window.innerWidth >= 4000 ? 3 : 2).map((s) => ({ acct: s.account, id: s.id! })));
      location.hash = "#/terminals";
    }
  }, [st, setTiles]);

  const ctx = useMemo<AppCtx>(
    () => ({ st, conn, attach, openTerminal, continueHere, answer, logs, act, stopRemote, newSession: (preset) => setSheet({ preset }), docking, repoColor, density, setDensity, openPalette: () => setPalette(true), openShortcuts, focusChat, tiles, setTiles, wanted, openShell, openInEditor, sendToChat, newChat, rename, logoUrl }),
    [st, conn, attach, openTerminal, continueHere, answer, logs, act, stopRemote, docking, repoColor, density, setDensity, openShortcuts, focusChat, tiles, setTiles, wanted, openShell, openInEditor, sendToChat, newChat, rename, logoUrl],
  );

  // With nothing in the URL a phone lands on the main chat; wider screens land on the projects.
  const tab: Tab = route.kind === "tab" ? (route.bare && !desktop && st.conductor?.enabled ? "chat" : route.tab) : "sessions";
  let body: ReactNode;
  if (route.kind === "wall") body = <WallView />;
  else if (route.kind === "term") body = <TermPage acct={route.acct} id={route.id} />;
  else if (tab === "terminals")
    body = desktop ? (
      <div className="app-shell relative flex h-dvh overflow-hidden">
        <Sidebar tab={tab} />
        <Workspace />
      </div>
    ) : (
      <WorkspacePhone
        chrome={(list) => (
          <div className="min-h-dvh pb-[calc(88px+env(safe-area-inset-bottom))]">
            <TopBar tab={tab} />
            <main id="main" tabIndex={-1} className="outline-none">
              {list}
            </main>
            <BottomTabs tab={tab} />
          </div>
        )}
      />
    );
  else if (desktop) body = <Desktop tab={tab === "chat" ? "sessions" : tab} tasks={tasks} chatRef={chatRef} roomy={docking} asideOpen={asideOpen} toggleAside={() => setAsideOpen(!asideOpen)} />;
  else body = <Phone tab={tab} tasks={tasks} chatRef={chatRef} />;

  return (
    <Ctx.Provider value={ctx}>
      <PeekProvider>
        <SkipLink />
        {/* Said once when the connection drops or comes back, not on every refresh. */}
        <span className="sr-only" role="status">
          {conn === "live" ? "Connected" : conn === "reconnecting" ? "Connection lost. Reconnecting." : ""}
        </span>
        {body}
        <TermOverlay d={overlay} onClose={() => setOverlay(null)} />
        <NewSessionSheet open={!!sheet} preset={sheet?.preset} onClose={() => setSheet(null)} />
        <NewChatSheet draft={chatDraft} onClose={() => setChatDraft(null)} onStarted={(r) => (r.id ? show({ acct: r.account, id: r.id }) : toast("Started. It will show under Chats in a moment."))} />
        <NewProjectHost />
        <AddFolderHost />
        <HistoryHost />
        <FolderTerminalHost />
        <OutputSheet out={logOut} onClose={() => setLogOut(null)} />
        <ActivityHost />
        <Palette open={palette} onClose={() => setPalette(false)} tasks={tasks.data} />
        <PageShortcuts open={shortcuts} onClose={() => setShortcuts(false)} />
      </PeekProvider>
    </Ctx.Provider>
  );
}

type TasksState = ReturnType<typeof useTasks>;

/** First stop of the Tab key: jumps past the navigation. It moves the keyboard, not the hash (the hash is the route). */
function SkipLink() {
  return (
    <a
      href="#main"
      className="skip-link"
      onClick={(e) => {
        e.preventDefault();
        document.querySelector<HTMLElement>("main")?.focus();
      }}
    >
      Skip to the main content
    </a>
  );
}

/** What a standing answer looks like: it changes what Claude may do from now on, not only this once. */
const STANDING_ANSWER = /don.t ask again|always allow|allow all|for (the rest of )?this session/i;

function TabBody({ tab, tasks, dense }: { tab: Tab; tasks: TasksState; dense?: boolean }) {
  if (tab === "tasks") return <TasksView tasks={tasks} />;
  if (tab === "settings") return <SettingsView />;
  if (tab === "chats") return <ChatsView />;
  return dense ? <ProjectsPanel /> : null;
}

const parseHash = () => location.hash.replace(/^#\/?/, "").split("/")[0] || "sessions";

function AllQuiet() {
  const { st } = useApp();
  const t = tallyOf(st);
  if (t.waiting.length) return null;
  const working = t.working.length;
  return (
    <div className="flex items-center gap-2.5 text-sm text-muted">
      <Icon name="check" className="text-[12px] text-done" />
      Nothing is waiting for you{working ? `. ${working} session${working === 1 ? " is" : "s are"} working.` : "."}
    </div>
  );
}

function Phone({ tab, tasks, chatRef }: { tab: Tab; tasks: TasksState; chatRef: React.Ref<TerminalApi> }) {
  // Braces matter: scrollTo can return a promise, and React would call that as the cleanup.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [tab]);
  if (tab === "chat")
    return (
      <div className="phone-chat flex h-dvh flex-col pb-[calc(64px+env(safe-area-inset-bottom))]">
        <ChatSwitch on="chat" />
        <ReconnectBanner />
        <main id="main" tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
          <MainChat apiRef={chatRef} keys className="min-h-0 flex-1" />
        </main>
        <BottomTabs tab={tab} />
      </div>
    );
  // Past chats sit beside the main chat, under the same two tabs.
  if (tab === "chats")
    return (
      <div className="min-h-dvh pb-[calc(88px+env(safe-area-inset-bottom))]">
        <ChatSwitch on="chats" />
        <ReconnectBanner />
        <main id="main" tabIndex={-1} className="flex flex-col gap-6 px-4 pt-4 outline-none">
          <ChatsView />
        </main>
        <BottomTabs tab={tab} />
      </div>
    );
  return (
    <div className="min-h-dvh pb-[calc(88px+env(safe-area-inset-bottom))]">
      <TopBar tab={tab}>{tab === "sessions" && <PhoneStart />}</TopBar>
      <main id="main" tabIndex={-1} className="flex flex-col gap-6 px-4 pt-4 outline-none">
        {tab === "sessions" ? (
          <>
            <UsageChips />
            <NeedsYou columns={false} />
            <AllQuiet />
            <ProjectsPanel />
            <UsageStrip />
          </>
        ) : (
          <TabBody tab={tab} tasks={tasks} />
        )}
      </main>
      <BottomTabs tab={tab} />
    </div>
  );
}

/** Under the phone's Projects heading: one button to start anything, always in reach. */
function PhoneStart() {
  return (
    <div className="px-4 pb-2.5">
      <NewMenu className="w-full" />
    </div>
  );
}

/**
 * Top of the phone's Chat screens: the main chat and the other chats are two tabs, so past chats
 * are one tap away and you can see they are there. A new chat, the live mark and the bell sit beside them.
 */
function ChatSwitch({ on }: { on: "chat" | "chats" }) {
  const { st, newChat } = useApp();
  const chats = useChats();
  const mainId = st.conductor?.id;
  const others = chats.filter((s) => s.id !== mainId);
  const waiting = tally(others).waiting.length;
  const tab = (to: "chat" | "chats", label: string, extra?: ReactNode) => (
    <a
      href={`#/${to}`}
      aria-current={on === to ? "page" : undefined}
      className={cx("inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[15px] font-medium", on === to ? "bg-raised text-fg" : "text-muted hover:text-fg")}
    >
      {label}
      {extra}
    </a>
  );
  return (
    <header className="sticky top-0 z-30 flex shrink-0 items-center gap-1 border-b border-line bg-surface pb-1.5 pl-2 pr-1 pt-[calc(6px+env(safe-area-inset-top))]">
      <h1 className="sr-only">{on === "chat" ? "Main chat" : "Chats"}</h1>
      <nav aria-label="Chats" className="flex min-w-0 items-center gap-1">
        {tab("chat", "Main chat")}
        {st.chats?.repo &&
          tab(
            "chats",
            "Chats",
            waiting > 0 ? (
              <span className="rounded-md bg-signal px-1.5 text-xs font-semibold leading-5 text-signal-ink">
                {waiting}
                <span className="sr-only"> waiting for you</span>
              </span>
            ) : others.length > 0 ? (
              <span className="text-[13px] font-normal text-faint tabular">{others.length}</span>
            ) : null,
          )}
      </nav>
      <div className="min-w-0 flex-1" />
      {st.chats?.repo && <IconButton icon="plus" label="New chat" aria-haspopup="dialog" onClick={() => newChat()} />}
      <LiveStatus compact />
      <AlertsBell />
    </header>
  );
}

/** Phone usage: one card per account, each the full width of the screen. */
function UsageStrip() {
  return (
    <section className="flex flex-col gap-2">
      <SectionHead title="Usage" icon="gauge-high" />
      <div id="usage" className="scroll-mt-20">
        <UsagePanel />
      </div>
    </section>
  );
}


/** The narrowest the main chat gets, and the room the columns beside it always keep. */
const CHAT_MIN = 360;
const BESIDE_MIN = 420;
const CHAT_AUTO = 0.42;
const clampShare = (f: number) => Math.round(Math.min(0.75, Math.max(0.2, f)) * 1000) / 1000;

/**
 * Every desktop width has the same order, left to right: sidebar, main chat, the section (on home:
 * status, what waits for you, projects), then usage and next up. A narrower window only narrows the
 * regions; when the last column no longer fits it folds under the section, in the same order. Nothing
 * changes sides. Widths are shares of the window, so there is no jump at any particular width, and
 * the chat's share can be dragged; it is remembered.
 * `roomy` (2200px and wider) keeps the chat and the side column on screen in the other sections too.
 */
function Desktop({ tab, tasks, chatRef, roomy, asideOpen, toggleAside }: { tab: Tab; tasks: TasksState; chatRef: React.Ref<TerminalApi>; roomy: boolean; asideOpen: boolean; toggleAside: () => void }) {
  const { st } = useApp();
  const title = TABS.find((t) => t.tab === tab)?.label;
  const home = tab === "sessions";
  const chat = !!st.conductor?.enabled && (home || roomy);
  const waiting = tallyOf(st).waiting.length > 0;
  const filter = useHomeFilter();
  // Away from home the side column can be folded away, but never while something waits for you.
  const canFold = roomy && !home && !waiting;
  const side = home || (roomy && (asideOpen || waiting));
  // The chat's share of the room right of the sidebar; null follows the window by itself.
  const [share, setShare] = usePref<number | null>("cc.chatShare", null);
  const main = useRef<HTMLElement>(null);
  const chatBox = useRef<HTMLDivElement>(null);
  const shareNow = () => share ?? (main.current && chatBox.current ? chatBox.current.offsetWidth / main.current.offsetWidth : CHAT_AUTO);
  const drag = (e: React.PointerEvent) => {
    const box = main.current?.getBoundingClientRect();
    if (!box || e.button !== 0) return;
    e.preventDefault();
    // No text gets selected while the column is dragged.
    document.body.style.userSelect = "none";
    const move = (ev: PointerEvent) => setShare(clampShare((ev.clientX - box.left) / box.width));
    const up = () => ((document.body.style.userSelect = ""), window.removeEventListener("pointermove", move), window.removeEventListener("pointerup", up));
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const chatWidth = `clamp(${CHAT_MIN}px, ${((share ?? CHAT_AUTO) * 100).toFixed(1)}%, ${share == null ? `min(1400px, 100% - ${BESIDE_MIN}px)` : `calc(100% - ${BESIDE_MIN}px)`})`;
  return (
    <div className="app-shell relative flex h-dvh overflow-hidden">
      <Sidebar tab={tab} asideOpen={asideOpen} toggleAside={canFold ? toggleAside : undefined} />
      <main id="main" ref={main} tabIndex={-1} className="flex min-w-0 flex-1 outline-none">
        <h1 className="sr-only">{title}</h1>
        {chat && (
          <>
            <div ref={chatBox} data-region="chat" className="min-w-0 shrink-0 py-6 pl-6" style={{ width: chatWidth }}>
              <MainChat apiRef={chatRef} className="term-tile h-full overflow-hidden rounded-2xl border border-line-strong" />
            </div>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the main chat (arrow keys; Home for the automatic width)"
              title="Drag to resize. Double-click for the automatic width."
              aria-valuenow={Math.round(shareNow() * 100)}
              aria-valuemin={20}
              aria-valuemax={75}
              tabIndex={0}
              onPointerDown={drag}
              onDoubleClick={() => setShare(null)}
              onKeyDown={(e) => {
                if (e.key === "Home") return void (e.preventDefault(), setShare(null));
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                setShare(clampShare(shareNow() + (e.key === "ArrowLeft" ? -0.02 : 0.02)));
              }}
              className="group flex w-3 shrink-0 cursor-col-resize select-none items-center justify-center"
            >
              <span className="h-16 w-1 rounded-full bg-line group-hover:bg-accent group-focus-visible:bg-accent" />
            </div>
          </>
        )}
        <div className="scroll-thin @container/page relative h-dvh min-w-0 flex-1 overflow-y-auto">
          <ReconnectBanner />
          {/* Two columns that wrap: the second sits beside the first while both fit, and under it when they do not. */}
          <div className={cx("flex flex-wrap items-start gap-x-6 gap-y-7 py-6", chat ? "pl-3 pr-6" : "mx-auto px-6", !chat && (side ? "max-w-[2200px]" : "max-w-[1680px] xl:px-10 xl:py-8"))}>
            <div data-region="section" className={cx("flex min-w-0 flex-col gap-7", side ? "flex-[3_1_460px]" : "flex-[1_1_100%]")}>
              {home ? (
                <>
                  <div data-region="status" className="contents">
                    <StatusStrip />
                  </div>
                  {/* The status pills filter what is under them: waiting keeps only these cards, working and finished list their own. */}
                  {(!filter || filter === "waiting") && (
                    <div data-region="needs" className="contents">
                      <NeedsYou />
                    </div>
                  )}
                  {!filter && <AllQuiet />}
                  {!filter && (
                    <div data-region="projects" className="contents">
                      <ProjectsPanel />
                    </div>
                  )}
                </>
              ) : (
                <TabBody tab={tab} tasks={tasks} />
              )}
            </div>
            {side && (
              <aside data-region="side" className="flex min-w-0 flex-[2_1_340px] flex-col gap-7" aria-label={home ? "Usage and tasks" : "Waiting for you, usage and tasks"}>
                {!home && <NeedsYou columns={false} />}
                {!home && <AllQuiet />}
                {/* Usage, then next up: side by side while this column is wide enough for both, stacked otherwise. */}
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))] items-start gap-7">
                  <section id="usage" data-region="usage" className="flex min-w-0 flex-col gap-2">
                    <SectionHead title="Usage" icon="gauge-high" />
                    <UsagePanel />
                  </section>
                  {tab !== "tasks" && (
                    <div data-region="nextup" className="min-w-0">
                      <NextUp tasks={tasks} />
                    </div>
                  )}
                </div>
              </aside>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
