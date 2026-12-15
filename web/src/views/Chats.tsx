import { NowLine } from "../components/Activity";
import { hide } from "../components/AddFiles";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "../../../src/types";
import { Menu, Sheet, useUi } from "../components/overlay";
import { previewKeyOf } from "../components/Preview";
import { AccountChip, Button, Empty, Icon, IconButton, Label, cx } from "../components/ui";
import { api, call, errText } from "../lib/api";
import { type Picked, filesIn } from "../lib/clipboard";
import { FILES_AT_ONCE } from "../../../src/upload-rules";
import { readPref } from "../lib/prefs";
import { useApp } from "../lib/ctx";
import { accountColor, accountOf, canAttach, isChat, phaseOf, sessionKey, sessionTitle } from "../lib/format";
import { useNow } from "../lib/live";
import { readScreen, usePreview } from "../lib/preview";
import { type Problem, accept, canShow, fileSize, showName, uploadFile } from "../lib/upload";
import { agoWords, statusWords } from "../lib/words";
import { openFolderTerminal } from "../lib/history";
import { HistoryList } from "./History";

const toneInk = { needs: "text-signal", working: "text-work", done: "text-muted", failed: "text-fail", quiet: "text-muted" };

/** The chats: sessions started in the chats folder, newest first. */
export function useChats() {
  const { st } = useApp();
  return useMemo(() => st.sessions.filter((s) => isChat(st, s)).sort((a, b) => b.startedAt - a.startedAt), [st]);
}

/** "New chat": opens the box to write the first message in. Nothing starts until it is sent. */
export function NewChatButton({ className, size = "md", variant = "primary" }: { className?: string; size?: "sm" | "md" | "lg"; variant?: "primary" | "outline" | "quiet" }) {
  const { st, newChat } = useApp();
  if (!st.chats?.repo) return null;
  return (
    <Button variant={variant} size={size} icon="plus" className={className} aria-haspopup="dialog" onClick={() => newChat()}>
      New chat
    </Button>
  );
}

/** A file waiting to go with the first message. `path` once it is on the PC, `why` when it could not be added. */
type Waiting = { key: number; file: File; url: string | null; path?: string; why?: string };
let waitingKey = 0;

/**
 * The first message of a new chat: a starter fills it in, you change it and add files, and the
 * chat starts when you press Start. Closing the box starts nothing.
 */
export function NewChatSheet({ draft, onClose, onStarted }: { draft: { prompt?: string; name?: string } | null; onClose: () => void; onStarted: (r: { account: string; id: string | null }) => void }) {
  const { st } = useApp();
  const { toast } = useUi();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Waiting[]>([]);
  const filesRef = useRef(files);
  filesRef.current = files;
  const [problems, setProblems] = useState<Problem[]>([]);
  const [sending, setSending] = useState<{ key: number; at: number; of: number; part: number } | null>(null);
  const [dropping, setDropping] = useState(false);
  const [busy, setBusy] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const open = !!draft;
  useEffect(() => {
    if (!open) return;
    setText(draft?.prompt ?? "");
    setProblems([]);
    // The cursor goes after the starter's words, ready for yours.
    setTimeout(() => field.current && (field.current.focus(), field.current.setSelectionRange(field.current.value.length, field.current.value.length)), 30);
    // Only when the box opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Closing the box stops what is being sent and lets the files go.
  useEffect(() => {
    if (!open) return;
    return () => {
      stop.current?.abort();
      filesRef.current.forEach((f) => f.url && URL.revokeObjectURL(f.url));
      setFiles([]);
    };
  }, [open]);
  const add = (picked: Picked) => {
    if (busy) return;
    const got = accept(picked, FILES_AT_ONCE - files.length);
    setProblems(got.problems);
    setFiles((l) => [...l, ...got.files.map((file) => ({ key: ++waitingKey, file, url: canShow(file) ? URL.createObjectURL(file) : null }))]);
  };
  const addRef = useRef(add);
  addRef.current = add;
  // The whole window takes a drop while the box is open: a file let go beside it would replace the page.
  useEffect(() => {
    if (!open) return;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => hasFiles(e) && (e.preventDefault(), setDropping(true));
    const leave = (e: DragEvent) => !e.relatedTarget && setDropping(false);
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDropping(false);
      addRef.current(filesIn(e.dataTransfer));
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      setDropping(false);
    };
  }, [open]);
  const remove = (f: Waiting) => (f.url && URL.revokeObjectURL(f.url), setFiles((l) => l.filter((x) => x.key !== f.key)));
  const start = async () => {
    const repo = st.chats?.repo;
    if (!repo || busy) return;
    const ctl = new AbortController();
    stop.current = ctl;
    setBusy(true);
    setProblems([]);
    try {
      // One after another. A file that is already on the PC from an earlier try is not sent twice.
      const paths: string[] = [];
      let failed = 0;
      for (const [i, f] of files.entries()) {
        const part = (n: number) => setSending({ key: f.key, at: i + 1, of: files.length, part: n });
        part(0);
        try {
          const path = f.path ?? (await uploadFile(null, f.file, { signal: ctl.signal, onProgress: part }));
          paths.push(path);
          setFiles((l) => l.map((x) => (x.key === f.key ? { ...x, path, why: undefined } : x)));
        } catch (e) {
          if (ctl.signal.aborted) return;
          failed++;
          setFiles((l) => l.map((x) => (x.key === f.key ? { ...x, why: errText(e) } : x)));
        }
      }
      setSending(null);
      if (ctl.signal.aborted) return;
      if (failed) return toast(failed === 1 ? "One file was not added, so nothing was sent" : `${failed} files were not added, so nothing was sent`, true, failed === 1 ? "Remove it or send again." : "Remove them or send again.");
      const prompt = [...paths, text.trim()].filter(Boolean).join(" ");
      const r = await call(api.sessions.$post({ json: { repo, account: "repo", name: draft?.name, prompt: prompt || undefined, bypass: readPref("cc.bypass", false) } }));
      onClose();
      if (st.demo) toast("Demo mode: nothing was started");
      else onStarted(r);
    } catch (e) {
      toast("Could not start the chat", true, errText(e));
    } finally {
      setSending(null);
      setBusy(false);
    }
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="New chat"
      icon="mug-hot"
      footer={
        <>
          <Button variant="ghost" icon="plus" onClick={() => picker.current?.click()} disabled={busy || files.length >= FILES_AT_ONCE}>
            Add files
          </Button>
          <input ref={picker} data-pick="files" type="file" multiple hidden aria-label="Choose files" onChange={(e) => (add({ files: [...(e.target.files ?? [])], folders: [] }), (e.target.value = ""))} />
          <div className="flex-1" />
          <Button variant="primary" size="lg" icon="arrow-up" busy={busy} onClick={start}>
            {text.trim() || files.length ? "Send" : "Open an empty chat"}
          </Button>
        </>
      }
    >
      <div className="grid gap-3" onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === "Enter" && (e.preventDefault(), void start())}>
        <label className="block">
          <Label hint="Nothing starts until you send it">What do you want to ask?</Label>
          <textarea
            ref={field}
            className="field min-h-[132px] resize-y"
            value={text}
            maxLength={8000}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const got = filesIn(e.clipboardData);
              if (got.files.length + got.folders.length) (e.preventDefault(), add(got));
            }}
            placeholder="What is the difference between TCP and UDP?"
          />
        </label>
        {files.length > 0 && (
          <ul className="grid gap-1.5" aria-label="Files in this message">
            {files.map((f) => {
              const going = sending?.key === f.key;
              return (
                <li key={f.key} className="flex min-w-0 items-center gap-3 rounded-xl border border-line bg-surface-2 p-1.5">
                  {f.url ? (
                    <img src={f.url} alt="" onError={hide} className="size-11 shrink-0 rounded-lg object-cover" />
                  ) : (
                    <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-raised text-muted">
                      <Icon name="file-lines" className="text-[16px]" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1 text-sm">
                    <div className="truncate font-medium">{showName(f.file.name)}</div>
                    <div className={cx("text-[13px] [overflow-wrap:anywhere]", f.why && !going ? "text-fail" : "text-muted")}>{going ? `Adding, ${Math.round(sending.part * 100)}%` : f.why ? `Not added. ${f.why}` : f.path ? "Added" : fileSize(f.file.size)}</div>
                  </div>
                  {!busy && <IconButton icon="xmark" label={`Remove ${showName(f.file.name)}`} onClick={() => remove(f)} />}
                </li>
              );
            })}
          </ul>
        )}
        {problems.length > 0 && (
          <ul role="alert" className="grid gap-1 text-sm text-fail">
            {problems.map((p, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                <span className="font-medium">{showName(p.name)}</span> was not added. {p.why}
              </li>
            ))}
          </ul>
        )}
        <p role="status" className="text-[13px] text-muted">
          {sending ? `Adding file ${sending.at} of ${sending.of}` : dropping ? "Let go to add the files" : "Paste or drop files here too. Claude reads what is in them, so add only files you trust."}
        </p>
      </div>
    </Sheet>
  );
}

/** How long ago, the same way on every row: "a moment", "9 min", "3 h", "2 days". */
const since = (ms: number, now: number) => `${agoWords(ms, now)} ago`;

/** The main chat, always first in the list: it is the one that knows about every project. */
function MainChatRow() {
  const { st, focusChat } = useApp();
  const c = st.conductor;
  const s = st.sessions.find((x) => x.id === c?.id && x.account === c?.account);
  const p = usePreview(s ? previewKeyOf(s) : null);
  const now = useNow(15_000);
  if (!c?.enabled) return null;
  const w = s ? statusWords(s, p, now) : null;
  return (
    <div className="group relative flex min-h-[60px] items-center gap-3 bg-accent-soft/40 px-3 py-2 hover:bg-accent-soft/70 sm:px-4">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
        <Icon name="bolt" className="text-[15px]" />
      </span>
      <div className="min-w-0 flex-1">
        <button data-nav-row onClick={focusChat} className="stretched min-w-0 truncate text-left text-[15px] font-medium text-fg">
          Main chat
          <span className="sr-only">. Opens the main chat.</span>
        </button>
        <div className="mt-0.5 truncate text-[13px] text-muted">{c.status !== "running" ? "Not running. Open it to start it again." : w?.tone === "needs" ? "Waiting for you" : w?.tone === "working" ? "Working" : "Knows about every project. Always here."}</div>
        {s && c.status === "running" && <NowLine s={s} />}
      </div>
      <span className="shrink-0 rounded-md bg-raised px-1.5 text-xs font-medium leading-5 text-muted">Always on</span>
    </div>
  );
}

function ChatRow({ s }: { s: Session }) {
  const { st, attach, act, rename } = useApp();
  const now = useNow(15_000);
  const p = usePreview(previewKeyOf(s));
  const w = statusWords(s, p, now);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const running = !!s.pid;
  const phase = phaseOf(s);
  const finished = phase === "done" || phase === "failed" || phase === "stopped" || !running;
  const last = s.line?.updatedAt ?? p?.at ?? s.startedAt;
  // The same words on every finished chat, whether its process is still around or not.
  const lead = finished ? (phase === "failed" ? "Failed" : phase === "stopped" ? "Stopped" : `Finished ${since(last, now)}`) : w.lead;
  // A chat with no title yet is named after the first thing you said in it.
  const first = useMemo(() => (p ? readScreen(p.lines).rows.map((r) => /^\s*❯\s+(\S.*)$/.exec(r.text)?.[1]).find(Boolean) : undefined), [p]);
  const named = useRef(false);
  useEffect(() => {
    if (s.title || !first || named.current || st.demo || st.chats.starters.some((x) => x.prompt && first.startsWith(x.prompt.slice(0, 30)))) return;
    named.current = true;
    void rename(s, first, true);
  }, [s, first, rename, st.demo, st.chats.starters]);
  const save = () => {
    setEditing(false);
    if (text.trim() !== sessionTitle(s)) void rename(s, text);
  };
  return (
    // The chat's name is the button, stretched over the row; the menu beside it is a sibling.
    <div className="group relative flex min-h-[60px] items-center gap-3 px-3 py-2 hover:bg-surface-2 sm:px-4">
      <span className={cx("grid size-9 shrink-0 place-items-center rounded-xl", w.tone === "needs" ? "bg-signal-soft text-signal" : "bg-raised text-muted")}>
        <Icon name="mug-hot" style="regular" className="text-[16px]" />
      </span>
      <div className="min-w-0 flex-1">
        {editing ? (
          <input
            autoFocus
            className="field relative z-[1] text-[15px]"
            value={text}
            maxLength={80}
            aria-label="Chat name"
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setText(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") save();
              else if (e.key === "Escape") setEditing(false);
            }}
          />
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            {/* On a phone the title gets two lines, and the account chip steps aside for it. */}
            <button data-nav-row onClick={() => attach(s)} className="stretched min-w-0 text-left text-[15px] font-medium leading-snug text-fg max-sm:line-clamp-2 max-sm:[overflow-wrap:anywhere] sm:truncate">
              {sessionTitle(s)}
              <span className="sr-only">. {lead}. Opens the chat.</span>
            </button>
            {st.accounts.length > 1 && <AccountChip label={accountOf(st, s.account)?.label ?? s.account} color={accountColor(st, s.account)} className="shrink-0 max-sm:hidden" />}
          </div>
        )}
        <div className="mt-0.5 flex min-w-0 items-baseline gap-1.5 text-[13px]">
          <span className={cx("shrink-0 font-medium", finished ? "text-muted" : toneInk[w.tone])}>
            {lead}
            {w.rest && !finished && ":"}
          </span>
          {w.rest && !finished && <span className="truncate text-muted">{w.rest}</span>}
          <span className="min-w-0 truncate text-faint tabular max-sm:hidden">Started {since(s.startedAt, now)}</span>
        </div>
        {!finished && <NowLine s={s} />}
      </div>
      {finished && canAttach(s) && (
        // Still around: open it and keep going. Gone: start it again first.
        <Button size="sm" variant="quiet" className="relative z-[1] shrink-0" onClick={() => (running ? attach(s) : act(s, "respawn"))}>
          Continue
        </Button>
      )}
      <div className="relative z-[1]">
        <Menu
          label={`More actions for ${sessionTitle(s)}`}
          items={[
            { label: "Rename", icon: "file-lines", onSelect: () => (setText(sessionTitle(s)), setEditing(true)) },
            { label: "Stop", icon: "stop", onSelect: () => act(s, "stop"), hidden: !running, danger: true },
            { label: "Delete", icon: "trash", onSelect: () => act(s, "rm"), hidden: running, danger: true },
          ]}
        />
      </div>
    </div>
  );
}

/** #/chats: conversations that belong to no project. One button starts one; the list brings old ones back. */
export function ChatsView({ className }: { className?: string }) {
  const { st, newChat } = useApp();
  const chats = useChats();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = needle ? chats.filter((s) => [s.title, s.name, s.id, accountOf(st, s.account)?.label].some((x) => x?.toLowerCase().includes(needle))) : chats;
  if (!st.chats?.repo)
    return (
      <section className={cx("mx-auto flex w-full max-w-[860px] flex-col gap-4", className)} aria-label="Chats">
        {st.conductor?.enabled && (
          <div className="overflow-hidden rounded-2xl border border-line bg-surface">
            <MainChatRow />
          </div>
        )}
        <div className="rounded-2xl border border-line bg-surface">
          <Empty icon="mug-hot" title="Chats are not set up yet">
            Chats start in one folder of your choice. Add an entry named <code className="font-mono text-[13px] text-fg">general</code> to the repos in config.json, pointing at that folder.
          </Empty>
        </div>
        <HistoryList className="mt-3" />
      </section>
    );
  return (
    <section className={cx("mx-auto flex w-full max-w-[860px] flex-col gap-4", className)} aria-label="Chats">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-[14rem] flex-1">
          <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Chats</h2>
          <p className="text-sm text-muted">Ask Claude anything. These belong to no project.</p>
        </div>
        <Button variant="outline" size="lg" icon="folder" aria-haspopup="dialog" title="Open a Claude Code terminal in any folder under your home folder" onClick={() => openFolderTerminal()}>
          Terminal in a folder
        </Button>
        <NewChatButton size="lg" />
      </div>
      {st.chats.starters.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {st.chats.starters.map((x) => (
            <button
              key={x.label}
              aria-haspopup="dialog"
              title={x.prompt ? `Opens a new chat box that starts with "${x.prompt.trim()}"` : "Opens a new chat box"}
              onClick={() => newChat({ prompt: x.prompt, name: x.name })}
              className="inline-flex h-11 items-center gap-2 rounded-full border border-line-strong bg-surface px-4 text-sm font-medium text-fg transition-colors hover:border-accent hover:bg-accent-soft"
            >
              {x.label}
            </button>
          ))}
        </div>
      )}
      {chats.length > 0 && (
        <div className="relative">
          <Icon name="magnifying-glass" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[12px] text-faint" />
          <input className="field pl-9" type="search" data-session-search placeholder="Find a chat" aria-label="Find a chat" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (setQ(""), e.currentTarget.blur())} />
        </div>
      )}
      <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
        {!needle && <MainChatRow />}
        {chats.length === 0 && <div className="px-4 py-6 text-sm text-muted">No chats yet. Start one above; it stays here so you can come back to it.</div>}
        {chats.length > 0 && shown.length === 0 && <div className="px-4 py-6 text-sm text-muted">No chat matches "{q}".</div>}
        {shown.map((s) => (
          <ChatRow key={sessionKey(s)} s={s} />
        ))}
      </div>
      <HistoryList className="mt-3" />
    </section>
  );
}
