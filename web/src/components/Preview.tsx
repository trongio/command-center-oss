import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Session } from "../../../src/types";
import { parseAnsi, plain } from "../lib/ansi";
import { api, call } from "../lib/api";
import { useApp } from "../lib/ctx";
import { ago, canAttach, phaseOf, repoOf, sessionTitle } from "../lib/format";
import { useNow } from "../lib/live";
import { type Row, dialogOf, findPrompt, plainRow, promptOf, readScreen, setPreview, unbox, unwrapRows, usePreview } from "../lib/preview";
import { readable } from "../lib/tint";
import { useLightTerm } from "./Terminal";
import { Sheet } from "./overlay";
import { RepoBadge } from "./repo";
import { Button, Icon, StateBadge, cx } from "./ui";

export const previewKeyOf = (s: Session) => (canAttach(s) ? `${s.account}:${s.id}` : null);

function Line({ raw, className, wrap }: { raw: string; className?: string; /** Long rows wrap instead of ending in an ellipsis. */ wrap?: boolean }) {
  const light = useLightTerm();
  // 24-bit colours were picked by Claude Code for its own ground; lift the ones that would wash out on ours.
  const spans = useMemo(() => parseAnsi(raw).map((sp) => (sp.fg && !sp.bg ? { ...sp, fg: readable(sp.fg, light ? "#fbfcfe" : "#080d16", light ? "#1b2333" : "#dfe5ef") } : sp)), [raw, light]);
  return (
    <div className={cx(wrap ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "truncate whitespace-pre", className)}>
      {spans.length === 0 && " "}
      {spans.map((sp, i) => {
        const style: CSSProperties = {};
        if (sp.fg) style.color = sp.fg;
        if (sp.bg) style.background = sp.bg;
        if (sp.bold) style.fontWeight = 600;
        if (sp.dim) style.opacity = 0.78;
        if (sp.italic) style.fontStyle = "italic";
        if (sp.underline) style.textDecoration = "underline";
        return (
          <span key={i} style={style}>
            {sp.text}
          </span>
        );
      })}
    </div>
  );
}

/** A terminal-coloured inset. It follows the page theme the way the real terminals do. */
function Well({ children, className }: { children: ReactNode; className?: string }) {
  const light = useLightTerm();
  return <div className={cx("term-colors preview-well", light && "term-light", className)}>{children}</div>;
}

/** The rows to show small: the question and its choices when the session asks, else its last rows. */
function pick(rows: Row[], max: number, context: number, asking: boolean) {
  const prompt = asking ? findPrompt(rows) : null;
  if (!prompt) return { rows: rows.slice(-max), question: -1 };
  // The question and every choice always show; context above them fills what is left of `max`.
  const room = Math.max(max, prompt.end - prompt.start);
  const from = Math.max(prompt.start - context, prompt.end - room, 0);
  return { rows: rows.slice(from, prompt.end), question: prompt.start - from };
}

/** What led to a question: Claude's last paragraph if it is right above, else the dialog's own first rows. */
function lead(before: Row[]) {
  const rows = before.filter((r) => !/^\s*[☐☑☒]/.test(r.text)).slice(-4);
  const said = rows.findLastIndex((r) => /^\s*[⏺●]/.test(r.text));
  return said >= 0 ? rows.slice(said) : rows.slice(-3);
}

/**
 * The live preview inside a card: `row` is three rows under a session row, `need` is the
 * question with what led to it. Renders nothing until the session has a preview.
 */
export function SessionPreview({ s, variant, className }: { s: Session; variant: "row" | "need"; className?: string }) {
  const p = usePreview(previewKeyOf(s));
  const screen = useMemo(() => (p ? readScreen(p.lines) : { rows: [], inputBox: false }), [p]);
  // Every hook before the first return: a preview that goes from empty to full must not add one (React error 310).
  const cols = useMemo(() => Math.max(0, ...(p?.lines ?? []).map((l) => plainRow(l).replace(/\s+$/, "").length)), [p]);
  const rows = screen.rows;
  if (!rows.length) return null;
  const waiting = phaseOf(s) === "needs";
  // On a card that already prints the question as its heading, show what led to it instead.
  const prompt = waiting && !screen.inputBox ? findPrompt(rows) : null;
  const picked = waiting ? pick(rows, 4, 0, !screen.inputBox) : { rows: rows.slice(-3), question: -1 };
  // On the card the question is the heading; the well shows what it is about (not the tab label above it).
  // Quoted on a card, a paragraph the terminal broke to fit its own width (`cols`) is one paragraph again and wraps to the card.
  // For a permission question that is all of it, the whole command included: the buttons under it approve exactly this.
  const dialog = variant === "need" && prompt ? dialogOf(p!.lines) : null;
  // Row by row as it stands, none filtered and none joined. Only a question that has nothing but its tab label shows what led to it.
  const about = dialog && !dialog.about.every((r) => /^\s*[☐☑☒]\s+\S+(\s\S+){0,3}$/.test(r.text)) ? dialog.about : [];
  const shown = about.length ? about : variant === "need" ? unwrapRows(prompt ? lead(rows.slice(0, prompt.start)) : rows.slice(-5), cols) : picked.rows;
  const question = variant === "need" ? -1 : picked.question;
  if (!shown.length) return null;
  const last = shown[shown.length - 1];
  return (
    <Well className={className}>
      {shown.map((r, i) =>
        i === question ? (
          <div key={i} className="preview-question truncate whitespace-pre">
            {r.text.trim()}
          </div>
        ) : (
          <Line key={i === shown.length - 1 ? `last-${last.text}` : i} raw={r.raw} wrap={variant === "need"} className={i === shown.length - 1 && !waiting ? "preview-fresh" : undefined} />
        ),
      )}
    </Well>
  );
}

/** The whole cached screen, box drawing and all, with the question marked. */
export function FullPreview({ s, className }: { s: Session; className?: string }) {
  const p = usePreview(previewKeyOf(s));
  const now = useNow(5000);
  const lines = p?.lines ?? [];
  const question = useMemo(() => (phaseOf(s) === "needs" ? promptOf(lines)?.question : undefined), [lines, s]);
  if (!p || !lines.length)
    return (
      <div className={cx("flex items-center gap-2 px-1 py-2 text-sm text-muted", className)}>
        <Icon name="terminal" style="regular" /> {canAttach(s) ? (s.pid ? "Reading the terminal" : "No terminal output is kept for a session that is not running.") : "Previews cover background sessions. This one runs in a terminal."}
      </div>
    );
  return (
    <div className={cx("flex min-w-0 flex-col gap-1.5", className)}>
      <Well className="preview-full">
        {lines.map((l, i) => {
          const isQ = !!question && plain(unbox(l)).trim() === question;
          return <Line key={i} raw={l} className={isQ ? "preview-question-row" : undefined} />;
        })}
      </Well>
      <div className="px-1 text-xs text-faint tabular">Screen last changed {ago(p.at, now)} ago</div>
    </div>
  );
}

// ---------- peek: hover on desktop, press and hold on touch ----------
type Peek = { s: Session; rect: DOMRect } | null;
type PeekApi = {
  /** Spread on the row element. */
  bind: (s: Session) => {
    onPointerEnter: (e: React.PointerEvent) => void;
    onPointerLeave: (e: React.PointerEvent) => void;
    onPointerDown: (e: React.PointerEvent) => void;
    onPointerUp: () => void;
    onPointerMove: (e: React.PointerEvent) => void;
    onPointerCancel: () => void;
    onContextMenu: (e: React.MouseEvent) => void;
  };
  /** True once after a press and hold, so the row can ignore the click that follows it. */
  held: () => boolean;
  toggle: (s: Session, el: Element) => void;
  close: () => void;
};

const PeekCtx = createContext<PeekApi | null>(null);
export const usePeek = () => useContext(PeekCtx)!;

const HOVER_MS = 380;
const HOLD_MS = 480;

export function PeekProvider({ children }: { children: ReactNode }) {
  const { attach, logs } = useApp();
  const [hover, setHover] = useState<Peek>(null);
  const [sheet, setSheet] = useState<Session | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const start = useRef<{ x: number; y: number } | null>(null);
  const wasHeld = useRef(false);

  const refresh = (s: Session) => {
    if (!canAttach(s)) return;
    call(api.sessions[":acct"][":id"].preview.$get({ param: { acct: s.account, id: s.id! } }))
      .then((r) => r.preview && setPreview(`${s.account}:${s.id}`, r.preview))
      .catch(() => {});
  };
  const clear = () => clearTimeout(timer.current);
  const close = useCallback(() => {
    clear();
    setHover(null);
  }, []);

  const api_ = useMemo<PeekApi>(
    () => ({
      bind: (s) => ({
        onPointerEnter: (e) => {
          if (e.pointerType !== "mouse") return;
          const el = e.currentTarget;
          clear();
          timer.current = setTimeout(() => {
            setHover({ s, rect: el.getBoundingClientRect() });
            refresh(s);
          }, HOVER_MS);
        },
        onPointerLeave: (e) => e.pointerType === "mouse" && close(),
        onPointerDown: (e) => {
          wasHeld.current = false;
          if (e.pointerType === "mouse") return close();
          start.current = { x: e.clientX, y: e.clientY };
          clear();
          timer.current = setTimeout(() => {
            wasHeld.current = true;
            navigator.vibrate?.(8);
            setSheet(s);
            refresh(s);
          }, HOLD_MS);
        },
        onPointerMove: (e) => {
          const p = start.current;
          if (e.pointerType !== "mouse" && p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) clear();
        },
        onPointerUp: () => {
          if (start.current) clear();
          start.current = null;
        },
        onPointerCancel: () => {
          clear();
          start.current = null;
        },
        onContextMenu: (e) => {
          // A long press on touch also fires contextmenu; ours replaces the browser's.
          if (wasHeld.current || start.current) e.preventDefault();
        },
      }),
      held: () => {
        const h = wasHeld.current;
        wasHeld.current = false;
        return h;
      },
      toggle: (s, el) => {
        clear();
        setHover((h) => (h ? null : { s, rect: el.getBoundingClientRect() }));
        refresh(s);
      },
      close,
    }),
    [close],
  );

  // A hover preview never outlives a scroll or a route change.
  useEffect(() => {
    if (!hover) return;
    const off = () => setHover(null);
    window.addEventListener("scroll", off, true);
    return () => window.removeEventListener("scroll", off, true);
  }, [hover]);
  // A route change also cancels one that was about to open: its row is gone and can no longer say the pointer left.
  useEffect(() => {
    window.addEventListener("hashchange", close);
    return () => window.removeEventListener("hashchange", close);
  }, [close]);

  return (
    <PeekCtx.Provider value={api_}>
      {children}
      {hover && <PeekPopover peek={hover} />}
      <Sheet
        open={!!sheet}
        onClose={() => setSheet(null)}
        title={sheet ? <PeekTitle s={sheet} /> : null}
        footer={
          sheet && canAttach(sheet) ? (
            <>
              <Button variant="primary" icon="terminal" className="flex-1" onClick={() => (attach(sheet), setSheet(null))}>
                Open terminal
              </Button>
              <Button icon="file-lines" iconStyle="regular" onClick={() => (logs(sheet), setSheet(null))}>
                More output
              </Button>
            </>
          ) : undefined
        }
      >
        {sheet && <FullPreview s={sheet} />}
      </Sheet>
    </PeekCtx.Provider>
  );
}

function PeekTitle({ s }: { s: Session }) {
  const { st } = useApp();
  const repo = repoOf(s, st.repos);
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <RepoBadge name={repo} size="md" />
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-semibold leading-tight">{sessionTitle(s)}</span>
        <span className="block truncate font-mono text-xs font-normal leading-tight text-muted">{repo}</span>
      </span>
    </span>
  );
}

const POP_W = 620;

/** The hover preview: beside the row when there is room, else under or over it. Never takes the pointer. */
function PeekPopover({ peek }: { peek: NonNullable<Peek> }) {
  const { st } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  // The row can re-render with a fresh session object; show the current one.
  const s = st.sessions.find((x) => x.account === peek.s.account && (x.id ?? x.name) === (peek.s.id ?? peek.s.name)) ?? peek.s;
  useLayoutEffect(() => {
    const r = peek.rect;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(POP_W, vw - 24);
    const h = box.current?.offsetHeight ?? 320;
    let left: number;
    let top: number;
    if (vw - r.right >= width + 20) {
      left = r.right + 10;
      top = r.top - 8;
    } else if (r.left >= width + 20) {
      left = r.left - width - 10;
      top = r.top - 8;
    } else {
      left = Math.min(Math.max(12, r.left), vw - width - 12);
      top = vh - r.bottom >= h + 16 || r.top < h + 16 ? r.bottom + 8 : r.top - h - 8;
    }
    setPos({ left, top: Math.max(12, Math.min(top, vh - h - 12)), width });
  }, [peek, s]);
  return createPortal(
    <div
      ref={box}
      role="tooltip"
      className={cx("pointer-events-none fixed z-[55] flex flex-col gap-2.5 rounded-2xl border border-line-strong bg-surface p-3 shadow-[0_18px_50px_-12px_rgb(0_0_0/0.45)]", pos ? "animate-pop" : "opacity-0")}
      style={pos ?? { left: 0, top: 0, width: POP_W }}
    >
      <div className="flex min-w-0 items-center gap-2.5 px-1">
        <PeekTitle s={s} />
        <span className="flex-1" />
        <StateBadge phase={phaseOf(s)} />
      </div>
      <FullPreview s={s} />
    </div>,
    document.body,
  );
}
