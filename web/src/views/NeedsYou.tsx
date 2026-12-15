import { useMemo, useRef, useState } from "react";
import { useUi } from "../components/overlay";
import { api, call, errText } from "../lib/api";
import { earlierNotices, tallyOf } from "../lib/status";
import type { HookEvent, Session } from "../../../src/types";
import { FullPreview, SessionPreview, previewKeyOf } from "../components/Preview";
import { RepoBadge } from "../components/repo";
import { SessionStatus } from "../components/StatusLine";
import { NowLine } from "../components/Activity";
import { AccountChip, Button, Icon, Kbd, cx } from "../components/ui";
import { useApp } from "../lib/ctx";
import { accountColor, accountOf, ago, canAttach, lastPart, repoOf, sessionKey, sessionTitle } from "../lib/format";
import { useNow } from "../lib/live";
import { type Choice, askedInText, dialogOf, oneKey, readScreen, screenKey, tellChoice, typedChoice, usePreview } from "../lib/preview";
import { TERMINAL_WINDOW_HELP } from "../lib/words";

/** What Claude is asking, in plain words, when the screen itself cannot be read. */
function fallbackQuestion(s: Session) {
  const why = s.waitingFor ?? "";
  if (/permission/i.test(why)) return "Claude is asking for permission";
  if (/input|question/i.test(why)) return "Claude has a question for you";
  return "Claude is waiting for you";
}

/** `wall`: the short card of the big-screen overview: who is waiting, the question and its answers, nothing else. */
export function NeedCard({ s, big, wall }: { s: Session; big?: boolean; wall?: boolean }) {
  const { st, attach, answer, continueHere } = useApp();
  const now = useNow(15_000);
  const repo = repoOf(s, st.repos);
  const p = usePreview(previewKeyOf(s));
  const dialog = useMemo(() => (p ? dialogOf(p.lines) : null), [p]);
  const prompt = dialog?.prompt ?? null;
  // Part of the question is not on the screen we have, so nothing here may answer it.
  const cut = !!dialog?.cut;
  // An answered question stays on the card until the next look at the screen: its buttons rest until then.
  const [answered, setAnswered] = useState<string | null>(null);
  const seen = useMemo(() => (p ? screenKey(p.lines) : ""), [p]);
  const [sending, setSending] = useState<string | null>(null);
  const a = accountOf(st, s.account);
  const choices = cut ? [] : (prompt?.options.filter(oneKey) ?? []);
  const resting = !!answered && answered === seen;
  const card = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // "No, and tell Claude what to do differently" was picked: nothing is sent yet, the field below asks for the words.
  const [telling, setTelling] = useState<Choice | null>(null);
  const pick = async (c: Choice, plain = false) => {
    if (tellChoice(c) && !plain) {
      setTelling(c);
      // The field is drawn by this render; focus it once it is there.
      setTimeout(() => field.current?.focus(), 0);
      return;
    }
    setSending(c.key);
    const onward = nextCard();
    await answer(s, prompt!.question, c, seen);
    setAnswered(seen);
    setTimeout(() => setAnswered(null), 25_000);
    setSending(null);
    setTelling(null);
    onward();
  };
  // Once this card is answered the keyboard goes to the next waiting card (the one before, on the last), so several
  // can be answered in a row. Not when the keyboard has gone somewhere else in the meantime.
  const nextCard = () => {
    const cards = [...document.querySelectorAll<HTMLElement>("article[data-nav-row]")].filter((el) => el.offsetParent !== null);
    const at = cards.indexOf(card.current!);
    const next = cards[at + 1] ?? cards[at - 1];
    return () => {
      const now = document.activeElement;
      if (next?.isConnected && (!now || now === document.body || card.current?.contains(now))) next.focus({ preventScroll: true });
    };
  };
  const { toast } = useUi();
  const [text, setText] = useState("");
  // Typing here is offered only while Claude waits at its input box. With a list of choices on screen,
  // Enter would pick whichever choice is highlighted, so those are answered by button or in the terminal.
  const freeText = canAttach(s) && !!p && readScreen(p.lines).inputBox;
  // A question that offers "Type something": that choice is picked first, then the words are typed into its field.
  const typed = canAttach(s) && !cut ? ((telling && prompt?.options.find((o) => o.key === telling.key && o.label === telling.label)) || prompt?.options.find(typedChoice)) : undefined;
  const tell = !!typed && tellChoice(typed);
  const [whole, setWhole] = useState(false);
  // Long labels and choices with an explanation get a line each; short ones sit side by side.
  const stacked = choices.some((c) => c.description || c.label.length > 60);
  // The typed answer goes into the session's input box and is sent with Enter (the /input route).
  const type = async () => {
    const t = text.trim();
    if (!t || sending) return;
    setSending("text");
    const onward = nextCard();
    try {
      if (typed) await call(api.sessions[":acct"][":id"]["reply-text"].$post({ param: { acct: s.account, id: s.id! }, json: { key: typed.key, question: prompt!.question, label: typed.label, screen: seen, text: t.slice(0, 2000) } }));
      else await call(api.sessions[":acct"][":id"].input.$post({ param: { acct: s.account, id: s.id! }, json: { text: t.slice(0, 8000), submit: true } }));
      toast(st.demo ? "Demo mode: nothing was sent" : `Sent to ${sessionTitle(s)}`);
      setText("");
      setTelling(null);
      onward();
    } catch (e) {
      toast("Could not send your answer", true, errText(e));
    } finally {
      setSending(null);
    }
  };
  const question = prompt?.question ?? (p && askedInText(p.lines)) ?? fallbackQuestion(s);
  return (
    <article
      ref={card}
      data-nav-row
      tabIndex={-1}
      aria-label={`${repo}, ${sessionTitle(s)}: ${question}`}
      onKeyDown={(e) => e.target === e.currentTarget && e.key === "Enter" && canAttach(s) && attach(s)}
      className="flex min-w-0 shrink-0 scroll-mt-6 flex-col gap-3 overflow-hidden rounded-2xl border border-signal-line bg-signal-soft p-4 focus-visible:-outline-offset-2 sm:p-5"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <RepoBadge name={repo} size="md" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-sm font-semibold leading-tight text-fg">{repo}</div>
          <div className="truncate text-xs leading-tight text-muted">{sessionTitle(s)}</div>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-signal tabular" title="Waiting since it started, or longer">
          <span className="size-2 shrink-0 animate-beacon rounded-full bg-signal" aria-hidden />
          Waiting, started {ago(s.startedAt, now)} ago
        </span>
      </div>
      <h3 className={cx("font-semibold leading-tight tracking-[-0.015em] text-fg [text-wrap:balance]", big ? "text-[26px]" : "text-[20px]")}>{question}</h3>
      {!wall && (whole ? <FullPreview s={s} /> : <SessionPreview s={s} variant="need" />)}
      {!wall && canAttach(s) && !!p && (
        <button className="-my-1 inline-flex min-h-9 items-center gap-1.5 self-start rounded-lg px-1 text-[13px] font-medium text-muted hover:text-fg" aria-expanded={whole} onClick={() => setWhole(!whole)}>
          <Icon name="chevron-down" className={cx("text-[10px] transition-transform", !whole && "-rotate-90")} />
          {whole ? "Show less" : "Show everything Claude wrote"}
        </button>
      )}
      {cut && <p className="text-sm text-fg">This question is longer than what fits here. Open the terminal to read all of it and answer.</p>}
      {wall && prompt && dialog!.about.length > 0 && <SessionPreview s={s} variant="need" />}
      {canAttach(s) ? (
        <>
        <div className={cx("gap-2", stacked ? "grid" : "flex flex-wrap items-stretch")}>
          {choices.map((c) => (
            // The whole label, on as many lines as it needs, with what Claude said about the choice under it.
            <button
              key={c.key}
              disabled={!!sending || resting}
              aria-expanded={tellChoice(c) ? tell : undefined}
              onClick={() => pick(c)}
              className={cx("flex min-w-0 max-w-full items-start gap-2.5 rounded-lg border bg-surface px-3.5 text-left font-medium text-fg transition-colors hover:border-accent disabled:opacity-50", tell && tellChoice(c) ? "border-accent" : "border-line-strong", big ? "min-h-12 py-3 text-base" : "min-h-11 py-2.5 text-[15px]")}
            >
              {sending === c.key ? <Icon name="circle-notch" spin className="mt-1 text-[13px]" /> : <Kbd className="mt-0.5 shrink-0 border-signal-line bg-signal-soft text-signal">{c.key}</Kbd>}
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="block">{c.label.replace(/\s*\(esc\)\s*$/i, "")}</span>
                {c.description && <span className="mt-0.5 block text-sm font-normal text-muted">{c.description}</span>}
              </span>
            </button>
          ))}
          <Button variant={choices.length || freeText || typed ? "ghost" : "signal"} size={big ? "lg" : "md"} icon="terminal" className={stacked ? "justify-self-start" : undefined} onClick={() => attach(s)}>
            {choices.length || freeText || typed ? "Open terminal" : "Open and answer"}
          </Button>
        </div>
        {!cut && (!wall || tell) && (freeText || typed) && (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void type();
            }}
          >
            <input className="field min-w-0 flex-1 basis-48 !bg-surface" value={text} maxLength={typed ? 2000 : 8000} onChange={(e) => setText(e.target.value)} ref={field} placeholder={tell ? "Tell Claude what to do instead" : typed ? "Or type your own answer" : "Type an answer"} aria-label={tell ? `Tell ${sessionTitle(s)} what to do instead` : `Type an answer for ${sessionTitle(s)}`} enterKeyHint="send" autoCapitalize="sentences" onKeyDown={(e) => tell && e.key === "Escape" && (e.stopPropagation(), setTelling(null))} />
            <Button type="submit" variant="outline" className="shrink-0 bg-surface" busy={sending === "text"} disabled={!text.trim() || !!sending}>
              Send
            </Button>
            {tell && (
              // Saying no without a reason is still one tap.
              <Button type="button" variant="ghost" className="shrink-0" disabled={!!sending} onClick={() => void pick(typed!, true)}>
                Just say no
              </Button>
            )}
          </form>
        )}
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-[14rem] flex-1 text-sm text-muted" title={TERMINAL_WINDOW_HELP}>
            This one runs in a terminal window on this PC. Answer it there.
          </p>
          {s.sessionId && (
            <Button variant="outline" className="bg-surface" title={TERMINAL_WINDOW_HELP} onClick={() => void continueHere(s)}>
              Continue here
            </Button>
          )}
        </div>
      )}
      {!wall && <NowLine s={s} className="-my-1" />}
      {!wall && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <AccountChip label={a?.label ?? s.account} color={accountColor(st, s.account)} />
          <SessionStatus s={s} />
        </div>
      )}
    </article>
  );
}

/** A notification no listed session accounts for. Quiet on purpose: it is history, not something waiting. */
function NoticeRow({ e }: { e: HookEvent }) {
  const { st } = useApp();
  const now = useNow(15_000);
  const repo = e.cwd && lastPart(e.cwd);
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-dashed border-line-strong px-4 py-2.5">
      <Icon name="clock" style="regular" className="text-[14px] text-faint" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2 text-[13px]">
          <span className="shrink-0 font-medium text-muted">Earlier notification</span>
          <span className="truncate font-mono text-muted">{repo ?? "a session"}</span>
          <span className="shrink-0 text-xs text-faint tabular">{ago(e.at, now)} ago</span>
        </div>
        <div className="truncate text-sm text-muted">{e.message ?? e.type ?? "Notification"}</div>
      </div>
      <AccountChip label={accountOf(st, e.account)?.label ?? e.account} color={accountColor(st, e.account)} className="max-sm:hidden" />
    </div>
  );
}

/** Everything blocked on you: what Claude is asking, and the answers as buttons when it is a choice. */
export function NeedsYou({ big, columns = true }: { big?: boolean; columns?: boolean }) {
  const { st } = useApp();
  const needs = tallyOf(st).waiting;
  const notices = earlierNotices(st.events, st.sessions);

  if (!needs.length && !notices.length) return null;

  return (
    <section id="needs-you" tabIndex={-1} aria-label={needs.length ? "Waiting for you" : "Earlier notifications"} className="flex scroll-mt-6 flex-col gap-3 outline-none">
      {needs.length > 0 && <h2 className={cx("font-semibold tracking-[-0.02em]", big ? "text-[30px]" : "text-[22px]")}>{`${needs.length} ${needs.length === 1 ? "session is" : "sessions are"} waiting for you`}</h2>}
      {needs.length > 0 && (
        <div className={cx("grid gap-3", columns && "md:grid-cols-[repeat(auto-fit,minmax(min(100%,520px),1fr))]")}>
          {needs.map((s) => (
            <NeedCard key={sessionKey(s)} s={s} big={big} />
          ))}
        </div>
      )}
      {notices.length > 0 && (
        <div className="grid gap-2">
          {notices.map((e) => (
            <NoticeRow key={`${e.at}-${e.sessionId}`} e={e} />
          ))}
        </div>
      )}
    </section>
  );
}
