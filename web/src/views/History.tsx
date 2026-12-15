import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Menu, Sheet, useUi } from "../components/overlay";
import { RepoBadge } from "../components/repo";
import { AccountChip, Button, Chip, Icon, SectionHead, Segmented, Skeleton, cx } from "../components/ui";
import { api, call, errText } from "../lib/api";
import { useApp } from "../lib/ctx";
import { accountColor, accountOf } from "../lib/format";
import { type Conv, type Listing, type Msg, countWords, groupByAge, onHistoryAsked, sizeWords, whenWords } from "../lib/history";
import { readPref } from "../lib/prefs";
import { copyText } from "../lib/clipboard";

type Scope = "home" | "project" | "other" | "all";
const PAGE = 50;

/** Carries a past conversation on in a background session and opens its terminal. */
function useContinue() {
  const { st, attach } = useApp();
  const { toast } = useUi();
  return useCallback(
    async (c: Conv) => {
      const open = (account: string, id: string) => attach({ account, id, kind: "background", cwd: c.folder ?? "", startedAt: Date.now(), needsYou: false });
      // Already running here: go to it.
      if (c.live && !st.demo) return open(c.account, c.live);
      try {
        const r = await call(api.history[":acct"][":id"].continue.$post({ param: { acct: c.account, id: c.id }, json: { bypass: readPref("cc.bypass", false) } }));
        if (st.demo) toast("Demo mode: nothing was started");
        else if (!r.ok) toast("Could not continue that conversation", true, r.output);
        else if (r.id) open(r.account, r.id);
        else toast("Started. It will show in the list in a moment.");
      } catch (e) {
        toast("Could not continue that conversation", true, errText(e));
      }
    },
    [attach, st.demo, toast],
  );
}

const clock = (at: number) => (at ? new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

function Bubble({ m }: { m: Msg }) {
  if (m.role === "note")
    return (
      <li className="flex items-center gap-3 py-1 text-xs text-faint">
        <span className="h-px flex-1 bg-line" />
        {m.text}
        <span className="h-px flex-1 bg-line" />
      </li>
    );
  const you = m.role === "you";
  return (
    <li className={cx("flex flex-col gap-1", you && "items-end")}>
      <div className="flex items-baseline gap-2 text-xs text-faint">
        <span className={cx("font-semibold", you ? "text-accent" : "text-muted")}>{you ? "You" : "Claude"}</span>
        <span className="tabular">{clock(m.at)}</span>
      </div>
      {/* Text nodes only: whatever the conversation holds is shown as it was typed, never run as markup. */}
      {m.text && <div className={cx("max-w-full whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-[15px] leading-relaxed [overflow-wrap:anywhere]", you ? "bg-accent-soft text-fg sm:max-w-[85%]" : "bg-surface-2 text-fg")}>{m.text}</div>}
      {m.steps.length > 0 && (
        <details className="group/steps w-full rounded-xl border border-line px-3 py-1.5 text-[13px] text-muted">
          <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 font-medium hover:text-fg">
            <Icon name="chevron-right" className="text-[9px] transition-transform group-open/steps:rotate-90" />
            {m.steps.length} step{m.steps.length === 1 ? "" : "s"}
            <span className="min-w-0 flex-1 truncate font-normal text-faint group-open/steps:hidden">{m.steps[m.steps.length - 1]}</span>
          </summary>
          <ol className="mb-1.5 mt-1 grid gap-1 pl-5">
            {m.steps.map((s, i) => (
              <li key={i} className="break-words font-mono text-xs [overflow-wrap:anywhere]">
                {s}
              </li>
            ))}
          </ol>
        </details>
      )}
    </li>
  );
}

/** A past conversation to read: your messages and Claude's, tool calls folded away, newest at the bottom, older pages on request. */
function Reader({ conv, onClose, onContinue }: { conv: Conv | null; onClose: () => void; onContinue: (c: Conv) => void }) {
  const { st } = useApp();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [prev, setPrev] = useState<number | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "more" | "failed">("loading");
  const [error, setError] = useState("");
  const list = useRef<HTMLOListElement>(null);
  /** How far the list was from its end before older messages were put above it. */
  const keep = useRef<number | null>(null);
  const key = conv ? `${conv.account}:${conv.id}` : "";
  const scroller = () => list.current?.closest<HTMLElement>(".overflow-y-auto") ?? null;

  const load = useCallback(
    async (before?: number) => {
      if (!conv) return;
      setState(before == null ? "loading" : "more");
      try {
        const r = await call(api.history[":acct"][":id"].transcript.$get({ param: { acct: conv.account, id: conv.id }, query: before == null ? {} : { before: String(before) } }));
        const s = scroller();
        keep.current = before == null || !s ? null : s.scrollHeight - s.scrollTop;
        setMsgs((old) => (before == null ? r.messages : [...r.messages, ...old]));
        setPrev(r.prev);
        setState("ready");
      } catch (e) {
        setError(errText(e));
        setState("failed");
      }
    },
    [conv],
  );
  useEffect(() => {
    setMsgs([]);
    setPrev(null);
    if (key) void load();
    // A new conversation, not a new render of the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // The first page opens at its end; older pages go in above without moving what is being read.
  useLayoutEffect(() => {
    const s = scroller();
    if (!s || state !== "ready") return;
    s.scrollTop = keep.current == null ? s.scrollHeight : s.scrollHeight - keep.current;
  }, [msgs, state]);

  return (
    <Sheet
      open={!!conv}
      onClose={onClose}
      wide
      icon="file-lines"
      title={conv?.title ?? ""}
      footer={
        conv && (
          <>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5 truncate">
                <Icon name="folder" className="text-[11px] text-faint" /> {conv.where}
              </span>
              {st.accounts.length > 1 && <AccountChip label={accountOf(st, conv.account)?.label ?? conv.account} color={accountColor(st, conv.account)} />}
              <span className="tabular">
                {countWords(conv)}, {sizeWords(conv.bytes)}
              </span>
            </div>
            <Button variant="primary" icon="play" onClick={() => (onClose(), onContinue(conv))}>
              {conv.live ? "Open its terminal" : "Continue"}
            </Button>
          </>
        )
      }
    >
      {state === "loading" ? (
        <div className="grid gap-3 py-2" aria-busy="true">
          <Skeleton className="h-16 w-2/3 justify-self-end rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-12 w-1/2 justify-self-end rounded-2xl" />
        </div>
      ) : state === "failed" && !msgs.length ? (
        <p className="py-8 text-center text-sm text-muted">This conversation could not be read. {error}</p>
      ) : (
        <>
          <div className="mb-3 flex justify-center">
            {prev != null ? (
              <Button size="sm" variant="quiet" icon="arrow-up" busy={state === "more"} onClick={() => void load(prev)}>
                Show earlier messages
              </Button>
            ) : (
              <span className="text-xs text-faint">{msgs.length ? `Started ${clock(conv?.startedAt ?? 0)}` : "Nothing was said in this one."}</span>
            )}
          </div>
          <ol ref={list} className="grid gap-4" aria-label="Messages, oldest first">
            {msgs.map((m, i) => (
              <Bubble key={`${m.at}-${i}-${msgs.length}`} m={m} />
            ))}
          </ol>
        </>
      )}
    </Sheet>
  );
}

function Row({ c, showWhere, onRead, onContinue, onChanged, reload }: { c: Conv; showWhere: boolean; onRead: () => void; onContinue: () => void | Promise<void>; onChanged: (next: Conv | null) => void; reload: () => void }) {
  const { st } = useApp();
  const { toast } = useUi();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const target = { acct: c.account, id: c.id };

  const save = async () => {
    setEditing(false);
    const title = text.trim();
    if (title === c.title) return;
    try {
      await call(api.history[":acct"][":id"].title.$post({ param: target, json: { title } }));
      if (st.demo) return toast("Demo mode: nothing was changed");
      onChanged({ ...c, title: title || c.title, named: !!title });
    } catch (e) {
      toast("Could not rename it", true, errText(e));
    }
  };
  const hide = async (hidden: boolean) => {
    try {
      await call(api.history[":acct"][":id"].hidden.$post({ param: target, json: { hidden } }));
      if (st.demo) return toast("Demo mode: nothing was changed");
      onChanged(hidden ? null : { ...c, hidden: false });
      if (hidden) toast(`Hid "${c.title}"`, false, undefined, { label: "Undo", ms: 6000, run: () => void call(api.history[":acct"][":id"].hidden.$post({ param: target, json: { hidden: false } })).then(reload, reload) });
    } catch (e) {
      toast("Could not change it", true, errText(e));
    }
  };
  const go = async () => {
    setBusy(true);
    await onContinue();
    setBusy(false);
  };

  return (
    // The title is the button, stretched over the row; Continue and the menu are siblings above it.
    <li className={cx("group relative flex min-h-[64px] items-center gap-3 px-3 py-2.5 hover:bg-surface-2 sm:px-4", c.hidden && "opacity-60")}>
      <div className="min-w-0 flex-1">
        {editing ? (
          <input
            autoFocus
            className="field relative z-[1] text-[15px]"
            value={text}
            maxLength={80}
            aria-label="Name for this conversation"
            onChange={(e) => setText(e.target.value)}
            onBlur={() => void save()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") void save();
              else if (e.key === "Escape") setEditing(false);
            }}
          />
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <button data-nav-row onClick={onRead} className="stretched min-w-0 text-left text-[15px] font-medium leading-snug text-fg max-sm:line-clamp-2 max-sm:[overflow-wrap:anywhere] sm:truncate">
              {c.title}
              <span className="sr-only">. Opens it to read.</span>
            </button>
            {c.live && <span className="shrink-0 rounded-md bg-done-soft px-1.5 text-xs font-medium leading-5 text-done">Open now</span>}
            {c.automated && <span className="shrink-0 rounded-md bg-raised px-1.5 text-xs font-medium leading-5 text-muted">Automated</span>}
            {c.hidden && <span className="shrink-0 rounded-md bg-raised px-1.5 text-xs font-medium leading-5 text-muted">Hidden</span>}
          </div>
        )}
        {c.last && c.last !== c.title && <div className="mt-0.5 truncate text-[13px] text-muted">{c.last}</div>}
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-faint">
          <span className="tabular" title={`Started ${clock(c.startedAt)}, last message ${clock(c.lastAt)}`}>
            {whenWords(c.lastAt)}
          </span>
          {showWhere && (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              {c.repo ? <RepoBadge name={c.repo} size="xs" /> : <Icon name="folder" className="text-[10px]" />}
              <span className={cx("truncate", c.scope !== "home" && "font-mono")}>{c.where}</span>
            </span>
          )}
          {st.accounts.length > 1 && <AccountChip label={accountOf(st, c.account)?.label ?? c.account} color={accountColor(st, c.account)} className="shrink-0 !text-faint" />}
          <span className="tabular">{countWords(c)}</span>
          <span className="tabular max-sm:hidden">{sizeWords(c.bytes)}</span>
        </div>
      </div>
      <Button size="sm" variant="quiet" busy={busy} className="relative z-[1] shrink-0" title={c.folder ? `Carries on in ${c.where}, on ${accountOf(st, c.account)?.label ?? c.account}` : "The folder it ran in is not known"} disabled={!c.folder} onClick={() => void go()}>
        {c.live ? "Open" : "Continue"}
      </Button>
      <div className="relative z-[1]">
        <Menu
          label={`More actions for ${c.title}`}
          items={[
            { label: "Read", icon: "file-lines", onSelect: onRead },
            { label: "Rename", icon: "keyboard", onSelect: () => (setText(c.title), setEditing(true)) },
            { label: "Hide from the list", icon: "xmark", onSelect: () => void hide(true), hidden: c.hidden },
            { label: "Show in the list again", icon: "check", onSelect: () => void hide(false), hidden: !c.hidden },
          ]}
        />
      </div>
    </li>
  );
}

/**
 * Every conversation Claude Code has kept, running or not: the chats in the home folder first,
 * then projects and other folders. `repo` fixes the list to one project.
 */
export function HistoryList({ repo, className, bare }: { repo?: string; className?: string; /** Inside a sheet: no heading of its own. */ bare?: boolean }) {
  const { st } = useApp();
  const { toast } = useUi();
  const [scope, setScope] = useState<Scope>(repo ? "project" : "home");
  const [q, setQ] = useState("");
  const [needle, setNeedle] = useState("");
  const [automated, setAutomated] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [data, setData] = useState<Listing | null>(null);
  const [items, setItems] = useState<Conv[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState("");
  const [reading, setReading] = useState<Conv | null>(null);
  const [atHome, setAtHome] = useState<Conv | null>(null);
  const carryOn = useContinue();
  // Claude Code will not start a background session in the home folder, so those get their own choices.
  const goOn = useCallback(async (c: Conv) => (c.scope === "home" && !c.live ? setAtHome(c) : carryOn(c)), [carryOn]);
  const seq = useRef(0);

  useEffect(() => {
    const h = setTimeout(() => setNeedle(q.trim()), 250);
    return () => clearTimeout(h);
  }, [q]);

  const load = useCallback(
    async (offset: number) => {
      const mine = ++seq.current;
      setLoading(true);
      try {
        const r = await call(api.history.$get({ query: { scope, ...(repo ? { repo } : {}), ...(needle ? { q: needle } : {}), ...(automated ? { automated: "1" as const } : {}), ...(hidden ? { hidden: "1" as const } : {}), limit: String(PAGE), offset: String(offset) } }));
        if (mine !== seq.current) return;
        setData(r);
        setItems((old) => (offset ? [...old, ...r.items] : r.items));
        setFailed("");
      } catch (e) {
        if (mine === seq.current) setFailed(errText(e));
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    },
    [scope, repo, needle, automated, hidden],
  );
  useEffect(() => void load(0), [load]);

  // Demo mode only, for screenshots: #/chats?read=<id> opens that conversation in the reader.
  const demoDone = useRef(false);
  useEffect(() => {
    if (!st.demo || demoDone.current || !items.length) return;
    demoDone.current = true;
    const id = /[?&]read=([A-Za-z0-9._-]+)/.exec(location.hash)?.[1];
    const c = id && items.find((x) => x.id === id);
    if (c) setReading(c);
  }, [st.demo, items]);

  const changed = (c: Conv, next: Conv | null) => setItems((l) => (next ? l.map((x) => (x === c ? next : x)) : l.filter((x) => x !== c)));
  const counts = data?.counts;
  const projects = counts ? Object.values(counts.projects).reduce((a, b) => a + b, 0) : 0;
  const n = (v?: number) => (v ? ` ${v}` : "");
  const groups = groupByAge(items);
  const empty = !loading && !failed && items.length === 0;

  return (
    <section className={cx("flex min-w-0 flex-col gap-3", className)} aria-label={repo ? `History of ${repo}` : "History"}>
      {!bare && <SectionHead title="History" icon="clock" count={data?.total || undefined} />}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[12rem] flex-1 max-sm:basis-full">
          <Icon name="magnifying-glass" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[12px] text-faint" />
          <input className="field pl-9" type="search" placeholder="Find a past conversation" aria-label="Find a past conversation" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && q && (e.stopPropagation(), setQ(""))} />
        </div>
        <Chip on={automated} onClick={() => setAutomated(!automated)}>
          Show automated runs
        </Chip>
        <Chip on={hidden} onClick={() => setHidden(!hidden)}>
          Show hidden
        </Chip>
      </div>
      {!repo && (
        <Segmented
          label="Where the conversation ran"
          className="self-start max-sm:self-stretch"
          value={scope}
          onChange={setScope}
          options={[
            { value: "home", label: `Home${n(counts?.home)}` },
            { value: "project", label: `Projects${n(projects)}` },
            { value: "other", label: `Other folders${n(counts?.other)}` },
            { value: "all", label: `All${n(counts?.all)}` },
          ]}
        />
      )}
      {failed ? (
        <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-4 text-sm text-muted">
          <span className="min-w-0 flex-1">The history could not be loaded. {failed}</span>
          <Button size="sm" onClick={() => void load(0)}>
            Try again
          </Button>
        </div>
      ) : loading && !items.length ? (
        <div className="grid gap-2" aria-busy="true">
          <Skeleton className="h-16 rounded-2xl" />
          <Skeleton className="h-16 rounded-2xl" />
          <Skeleton className="h-16 rounded-2xl" />
        </div>
      ) : empty ? (
        <div className="rounded-2xl border border-line bg-surface px-4 py-6 text-sm text-muted">{needle ? `No past conversation matches "${needle}".` : scope === "home" ? "No past conversations in your home folder yet." : "No past conversations here yet."}</div>
      ) : (
        groups.map((g) => (
          <div key={g.label} className="flex flex-col gap-1.5">
            <h3 className="px-1 text-xs font-semibold uppercase tracking-wide text-faint">{g.label}</h3>
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {g.items.map((c) => (
                <Row key={`${c.account}:${c.id}`} c={c} showWhere={scope !== "home" && !(repo && c.where === repo)} onRead={() => setReading(c)} onContinue={() => goOn(c)} onChanged={(next) => changed(c, next)} reload={() => void load(0)} />
              ))}
            </ul>
          </div>
        ))
      )}
      {data && items.length < data.total && (
        <Button variant="quiet" className="self-center" busy={loading} onClick={() => void load(items.length)}>
          Show {Math.min(PAGE, data.total - items.length)} more of {data.total - items.length}
        </Button>
      )}
      <Reader conv={reading} onClose={() => setReading(null)} onContinue={(c) => void goOn(c).catch((e) => toast(errText(e), true))} />
      <HomeChat conv={atHome} onClose={() => setAtHome(null)} />
    </section>
  );
}

/**
 * A chat that ran in the home folder cannot go on in the background: Claude Code trusts the home
 * folder only for a window someone is watching. Say so, and offer what does work.
 */
function HomeChat({ conv, onClose }: { conv: Conv | null; onClose: () => void }) {
  const { newChat } = useApp();
  const { toast } = useUi();
  const command = conv ? `claude --resume ${conv.id}` : "";
  const fresh = () => {
    if (!conv) return;
    onClose();
    newChat({ name: conv.title.slice(0, 60), prompt: `Carry on from an earlier chat, "${conv.title}".${conv.last ? ` Where it ended: ${conv.last}` : ""}` });
  };
  return (
    <Sheet open={!!conv} onClose={onClose} icon="play" title="Continue this chat">
      {conv && (
        <div className="grid gap-4 text-[15px] leading-relaxed">
          <p>
            <strong className="font-semibold">{conv.title}</strong> ran in your home folder. Claude Code only carries those on in a terminal window you are watching, so it cannot be started from here.
          </p>
          <div className="grid gap-2">
            <Button variant="primary" icon="plus" onClick={fresh}>
              Start a new chat that picks it up
            </Button>
            <Button variant="outline" icon="copy" iconStyle="regular" onClick={() => void copyText(command).then((ok) => toast(ok ? "Copied. Paste it in a terminal on this computer." : "Could not copy it", !ok))}>
              Copy the command to resume it yourself
            </Button>
          </div>
          <p className="text-sm text-muted">
            The command is <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[13px] text-fg">{command}</code>, run from your home folder.
          </p>
        </div>
      )}
    </Sheet>
  );
}

/** Mounted once in the app: the history of one project in a sheet, opened by `openHistory({ repo })`. */
export function HistoryHost() {
  const [repo, setRepo] = useState<string | null>(null);
  useEffect(() => onHistoryAsked((ask) => setRepo(ask.repo ?? "")), []);
  return (
    <Sheet open={repo != null} onClose={() => setRepo(null)} wide icon="clock" title={repo ? `History of ${repo}` : "History"}>
      {repo != null && <HistoryList repo={repo || undefined} bare />}
    </Sheet>
  );
}
