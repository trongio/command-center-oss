import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cleanPaste } from "../lib/paste";
import type { Terminal as XTerm } from "@xterm/xterm";
import type { IconName } from "../icon-names";
import { type Block, type BufLine, blockAt, cleanText, lastAnswer, plainSelection } from "../lib/blocks";
import { clipboardContents, copyText, readClipboard } from "../lib/clipboard";
import { useApp } from "../lib/ctx";
import { useLayer, useUi } from "./overlay";
import { Icon, cx } from "./ui";

/** Rows read above and below the pointer when looking for the block under it. */
const WINDOW = 80;

type Found = { block: Block; /** Buffer row of the block's first line. */ top: number; bottom: number };
type Cell = { row: number; col: number; cellW: number; cellH: number; left: number; top: number };

/** Sessions the owner said "do not ask again" for, until the page reloads. */
const trusted = new Set<string>();

export function bufferLines(term: XTerm, from: number, to: number): BufLine[] {
  const buf = term.buffer.active;
  const out: BufLine[] = [];
  for (let y = from; y <= to; y++) {
    const l = buf.getLine(y);
    out.push({ text: l?.translateToString(true) ?? "", wrapped: !!l?.isWrapped });
  }
  return out;
}

/** Everything in the buffer, scrollback included, as rows. */
export const allLines = (term: XTerm) => bufferLines(term, 0, term.buffer.active.length - 1);
/** Only what is on screen now. */
export const visibleLines = (term: XTerm) => bufferLines(term, term.buffer.active.viewportY, term.buffer.active.viewportY + term.rows - 1);

/** Copy actions any terminal offers from its bar. */
export function useTermCopy(termRef: RefObject<XTerm | null>) {
  const { toast } = useUi();
  const put = useCallback(
    async (text: string, what: string, none: string) => {
      if (!text) return toast(none);
      const ok = await copyText(text);
      toast(ok ? `Copied ${what}` : "The browser did not allow copying", !ok);
    },
    [toast],
  );
  return {
    put,
    lastAnswer: () => termRef.current && put(lastAnswer(allLines(termRef.current), termRef.current.cols), "the last answer", "No answer on this terminal yet"),
    visible: () => termRef.current && put(cleanText(visibleLines(termRef.current)), "what is on screen", "Nothing on screen yet"),
  };
}

type Action = { label: string; icon: IconName; run: () => void; primary?: boolean };

/**
 * The friendly layer over a terminal: point at a command, a code block, a diff, a file path or
 * a link and a small bar offers what you would do with it. Right click opens a menu; on a touch
 * screen a long press does both. Nothing here changes what the terminal shows or receives until
 * a button is pressed.
 */
export function SmartLayer({
  term,
  wrap,
  send,
  sessionKey,
  repo,
  onSearch,
  live,
  ready,
  onImage,
  onFiles,
}: {
  term: XTerm | null;
  /** The element that holds the terminal and this layer. */
  wrap: RefObject<HTMLDivElement | null>;
  send: (data: string) => void;
  /** `<account>:<id>` of the Claude session shown, when it is one (not a plain shell). */
  sessionKey?: string;
  repo?: string;
  onSearch: (text: string) => void;
  live: boolean;
  /** True while the session shows a list of choices, read from the terminal itself: Enter would pick one. */
  ready: () => boolean;
  /** Takes a picture pasted from the menu (uploads it and types its path); without it Paste is text only. */
  onImage?: (image: Blob) => void;
  /** Opens the file picker; without it the menu does not offer one. */
  onFiles?: () => void;
}) {
  const { openShell, openInEditor, sendToChat, st } = useApp();
  const { toast } = useUi();
  // Paste from the menu: the clipboard's picture when the session takes one, else its text.
  const pasteFromMenu = async (refused: string, focus: boolean) => {
    const got = onImage ? await clipboardContents() : await readClipboard().then((text) => (text == null ? null : { text }));
    if (!got) return toast(refused);
    if ("image" in got) return onImage?.(got.image);
    term?.paste(cleanPaste(got.text));
    if (focus) term?.focus();
  };
  const [hover, setHover] = useState<Found | null>(null);
  const [cell, setCell] = useState<Cell | null>(null);
  const [held, setHeld] = useState<Found | "menu" | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; selection: string } | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const [dontAsk, setDontAsk] = useState(false);
  // Bumped when the terminal scrolls, so the outline follows its rows.
  const [, setTick] = useState(0);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [barW, setBarW] = useState(300);
  useLayoutEffect(() => {
    const w = bar.current?.offsetWidth;
    if (w && Math.abs(w - barW) > 1) setBarW(w);
  });
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const cellAt = useCallback(
    (x: number, y: number): Cell | null => {
      const screen = wrap.current?.querySelector<HTMLElement>(".xterm-screen");
      const box = wrap.current?.getBoundingClientRect();
      if (!term || !screen || !box) return null;
      const r = screen.getBoundingClientRect();
      if (!r.width || !r.height || x < r.left || x >= r.right || y < r.top || y >= r.bottom) return null;
      const cellW = r.width / term.cols, cellH = r.height / term.rows;
      return { row: Math.floor((y - r.top) / cellH), col: Math.floor((x - r.left) / cellW), cellW, cellH, left: r.left - box.left, top: r.top - box.top };
    },
    [term, wrap],
  );

  const find = useCallback(
    (x: number, y: number): { found: Found | null; cell: Cell | null } => {
      const c = cellAt(x, y);
      if (!term || !c) return { found: null, cell: c };
      const at = term.buffer.active.viewportY + c.row;
      const from = Math.max(0, at - WINDOW);
      const block = blockAt(bufferLines(term, from, Math.min(term.buffer.active.length - 1, at + WINDOW)), at - from, c.col, term.cols);
      return { found: block ? { block, top: block.top + from, bottom: block.bottom + from } : null, cell: c };
    },
    [term, cellAt],
  );

  // Pointer: find the block under it, at most once a frame. Writes and scrolls look again.
  useEffect(() => {
    const el = wrap.current;
    if (!term || !el) return;
    let raf = 0;
    const look = () => {
      raf = 0;
      const p = pointer.current;
      if (!p) return;
      const { found, cell: c } = find(p.x, p.y);
      clearTimeout(hideTimer.current);
      if (found) {
        setCell(c);
        setHover((h) => (h && h.top === found.top && h.bottom === found.bottom && h.block.text === found.block.text && h.block.left === found.block.left ? h : found));
      } else hideTimer.current = setTimeout(() => setHover(null), 220);
    };
    const queue = () => (raf ||= requestAnimationFrame(look));
    const move = (e: MouseEvent) => {
      if ((e.target as Element).closest?.("[data-smart-bar]")) return void clearTimeout(hideTimer.current);
      if (e.buttons) return void setHover(null);
      pointer.current = { x: e.clientX, y: e.clientY };
      queue();
    };
    const leave = () => {
      pointer.current = null;
      clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => setHover(null), 220);
    };
    const context = (e: MouseEvent) => {
      // Shift+right click keeps the browser's own menu.
      if (e.shiftKey || (e.target as Element).closest?.("[data-smart-bar]")) return;
      e.preventDefault();
      setHover(null);
      // xterm selects the word under a right click on mousedown, so the selection is ready here.
      setMenu({ x: e.clientX, y: e.clientY, selection: term.getSelection() });
    };
    // Touch: a long press on a block offers the same actions with big buttons.
    let hold: ReturnType<typeof setTimeout> | undefined;
    let start: { x: number; y: number } | null = null;
    const tStart = (e: TouchEvent) => {
      clearTimeout(hold);
      if (e.touches.length !== 1 || (e.target as Element).closest?.("[data-smart-bar]")) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      hold = setTimeout(() => {
        if (!start) return;
        const { found } = find(start.x, start.y);
        navigator.vibrate?.(8);
        setHeld(found ?? "menu");
      }, 520);
    };
    const tMove = (e: TouchEvent) => {
      if (start && e.touches[0] && Math.hypot(e.touches[0].clientX - start.x, e.touches[0].clientY - start.y) > 10) (clearTimeout(hold), (start = null));
    };
    const tEnd = () => (clearTimeout(hold), (start = null));
    el.addEventListener("mousemove", move);
    el.addEventListener("mouseleave", leave);
    el.addEventListener("contextmenu", context);
    el.addEventListener("touchstart", tStart, { passive: true });
    el.addEventListener("touchmove", tMove, { passive: true });
    el.addEventListener("touchend", tEnd);
    el.addEventListener("touchcancel", tEnd);
    const sc = term.onScroll(() => (setTick((t) => t + 1), queue()));
    const wr = term.onWriteParsed(queue);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(hold);
      clearTimeout(hideTimer.current);
      el.removeEventListener("mousemove", move);
      el.removeEventListener("mouseleave", leave);
      el.removeEventListener("contextmenu", context);
      el.removeEventListener("touchstart", tStart);
      el.removeEventListener("touchmove", tMove);
      el.removeEventListener("touchend", tEnd);
      el.removeEventListener("touchcancel", tEnd);
      sc.dispose();
      wr.dispose();
    };
  }, [term, wrap, find]);

  useLayer(!!ask, () => (setAsk(null), term?.focus()));
  useLayer(!!held, () => setHeld(null));

  const copy = async (text: string, what = "") => {
    const ok = await copyText(text);
    toast(ok ? `Copied${what ? ` ${what}` : ""}` : "The browser did not allow copying", !ok);
  };

  const runHere = (cmd: string) => {
    if (!ready()) return toast("The session is asking something, or its input box is not on screen.", true);
    // "!" at the start of the input box is Claude Code's shell mode: it runs the command and sees the output.
    send("!");
    // Each step only while the input box is still there: no question has opened in the meantime.
    const stopped = () => (!ready() ? (toast("The session started asking something, so the command was not sent.", true), true) : false);
    setTimeout(() => {
      if (stopped()) return;
      send(cmd);
      setTimeout(() => !stopped() && send("\r"), 160);
    }, 140);
    toast("Sent to this session");
    term?.focus();
  };
  const askRun = (cmd: string) => (sessionKey && trusted.has(sessionKey) ? runHere(cmd) : (setDontAsk(false), setAsk(cmd)));

  const actionsFor = (f: Found): Action[] => {
    const b = f.block;
    const oneLine = !b.text.includes("\n");
    if (b.kind === "command")
      return [
        { label: "Copy", icon: "copy", run: () => copy(b.text, "the command") },
        ...(sessionKey && live && oneLine ? [{ label: "Run in this session", icon: "play" as const, run: () => askRun(b.text), primary: true }] : []),
        ...(repo && oneLine ? [{ label: "Run in a shell", icon: "terminal" as const, run: () => openShell(repo, b.text) }] : []),
      ];
    if (b.kind === "path")
      return [
        ...(repo ? [{ label: "Open in editor", icon: "arrow-up-right-from-square" as const, run: () => openInEditor(repo, b.text, b.line), primary: true }] : []),
        { label: "Copy path", icon: "copy", run: () => copy(b.line ? `${b.text}:${b.line}` : b.text, "the path") },
      ];
    if (b.kind === "url")
      return [
        { label: "Open", icon: "arrow-up-right-from-square", run: () => void window.open(b.text, "_blank", "noopener,noreferrer"), primary: true },
        { label: "Copy link", icon: "copy", run: () => copy(b.text, "the link") },
      ];
    return [{ label: b.kind === "diff" ? "Copy changes" : "Copy code", icon: "copy", run: () => copy(b.text, b.kind === "diff" ? "the changes" : "the code") }];
  };

  // Where the hovered block sits on screen right now (it moves when the terminal scrolls).
  const box = (() => {
    if (!hover || !cell || !term) return null;
    const vy = term.buffer.active.viewportY;
    const top = Math.max(hover.top - vy, 0), bottom = Math.min(hover.bottom - vy, term.rows - 1);
    if (bottom < 0 || top > term.rows - 1 || bottom < top) return null;
    const inline = hover.block.left != null;
    const width = wrap.current?.clientWidth ?? 0;
    // Where the block's text ends, so its actions sit right beside it and not at the far edge of a wide terminal.
    let end = 0;
    for (let y = hover.top; y <= hover.bottom; y++) end = Math.max(end, term.buffer.active.getLine(y)?.translateToString(true).length ?? 0);
    // The actions sit on the block's first line, past the end of its text and of the lines just above and below, so
    // they cover nothing that is written. Only when there is no room there do they go under the block.
    const len = (y: number) => (y >= 0 ? (term.buffer.active.getLine(y)?.translateToString(true).length ?? 0) : 0);
    const first = Math.max(hover.top, vy);
    const clearCol = Math.max(len(first - 1), len(first), len(first + 1));
    const beside = cell.left + clearCol * cell.cellW + 12;
    const fits = beside + barW <= width - 6;
    const BAR_H = 30;
    const under = cell.top + (bottom + 1) * cell.cellH + 4;
    return {
      barLeft: fits ? beside : Math.max(6, width - barW - 6),
      barTop: fits ? cell.top + top * cell.cellH + (cell.cellH - BAR_H) / 2 : under + BAR_H <= (wrap.current?.clientHeight ?? 0) - 4 ? under : Math.max(4, cell.top + top * cell.cellH - BAR_H - 4),
      textEnd: cell.left + end * cell.cellW,
      top: cell.top + top * cell.cellH,
      height: (bottom - top + 1) * cell.cellH,
      left: inline ? cell.left + hover.block.left! * cell.cellW - 3 : cell.left - 6,
      width: inline ? (hover.block.right! - hover.block.left!) * cell.cellW + 6 : width - cell.left - 4,
      inline,
      wrapWidth: width,
    };
  })();

  const kindLabel = { command: "Command", code: "Code", diff: "Changes", path: "File", url: "Link" } as const;
  const selection = menu?.selection ?? "";
  // Not offered in the main chat itself: it would type the selection back into the same chat.
  const hasChat = !!st.conductor?.enabled && !!st.conductor.id && sessionKey !== `${st.conductor.account}:${st.conductor.id}`;
  const menuItems: (Action & { off?: boolean })[] = menu
    ? [
        { label: "Copy", icon: "copy", off: !selection, run: () => (copy(selection), term?.clearSelection()) },
        { label: "Copy as plain text", icon: "file-lines", off: !selection, run: () => (copy(plainSelection(selection)), term?.clearSelection()) },
        { label: "Paste", icon: "arrow-down", run: () => pasteFromMenu("The browser did not allow pasting. Ctrl+V works.", true) },
        ...(onFiles ? [{ label: "Add files", icon: "plus", run: onFiles } as const] : []),
        { label: "Search for the selection", icon: "magnifying-glass", off: !selection.trim(), run: () => onSearch(selection.trim().split("\n")[0]) },
        { label: "Send the selection to the main chat", icon: "bolt", off: !selection.trim() || !hasChat, run: () => sendToChat(plainSelection(selection)) },
        { label: "Copy the last answer", icon: "copy", run: () => term && copy(lastAnswer(allLines(term), term.cols) || "", "the last answer") },
        { label: "Copy what is on screen", icon: "display", run: () => term && copy(cleanText(visibleLines(term)), "what is on screen") },
      ]
    : [];

  return (
    <>
      {box && hover && !menu && !ask && (
        <>
          <div
            aria-hidden
            className={cx("smart-outline pointer-events-none absolute z-[5]", box.inline && "smart-outline-inline")}
            style={{ top: box.top - 1, left: box.left, width: box.inline ? box.width : Math.min(box.width, box.textEnd - box.left + 14), height: box.height + 2 }}
          />
          <div
            ref={bar}
            data-smart-bar
            role="toolbar"
            aria-label={`${kindLabel[hover.block.kind]} actions`}
            className="smart-bar absolute z-[6] flex animate-pop items-center gap-0.5 rounded-lg border border-[var(--term-line)] bg-[var(--term-bar)] p-0.5 pl-2 text-[var(--term-fg)]"
            style={{ top: box.barTop, left: box.barLeft }}
            onMouseEnter={() => clearTimeout(hideTimer.current)}
            onMouseLeave={() => (hideTimer.current = setTimeout(() => setHover(null), 220))}
          >
            <span className="pr-1 text-[11.5px] font-medium text-[var(--term-muted)]">{kindLabel[hover.block.kind]}</span>
            {actionsFor(hover).map((a) => (
              <button
                key={a.label}
                onClick={() => (term?.focus(), a.run(), setHover(null))}
                className={cx("inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[12.5px] font-medium hover:bg-[var(--term-key)]", a.primary && "text-[var(--ansi-4)]")}
              >
                <Icon name={a.icon} className="text-[10.5px]" />
                {a.label}
              </button>
            ))}
          </div>
        </>
      )}

      {held && (
        <div data-smart-bar className="absolute inset-0 z-20 flex items-end bg-black/30" onClick={() => setHeld(null)}>
          <div className="w-full animate-sheet rounded-t-2xl border-t border-[var(--term-line)] bg-[var(--term-bar)] p-3 pb-4 text-[var(--term-fg)]" onClick={(e) => e.stopPropagation()}>
            {held !== "menu" && <div className="mb-2 max-h-16 overflow-hidden whitespace-pre-wrap break-all rounded-lg bg-[var(--term-bg)] px-3 py-2 font-mono text-[12px] text-[var(--term-muted)]">{held.block.text.split("\n").slice(0, 3).join("\n")}</div>}
            <div className="grid gap-1.5">
              {(held === "menu"
                ? ([
                    { label: "Copy the last answer", icon: "copy", run: () => term && copy(lastAnswer(allLines(term), term.cols) || "", "the last answer") },
                    { label: "Copy what is on screen", icon: "display", run: () => term && copy(cleanText(visibleLines(term)), "what is on screen") },
                    { label: "Paste", icon: "arrow-down", run: () => pasteFromMenu("The browser did not allow pasting", false) },
                  ] as Action[])
                : actionsFor(held)
              ).map((a) => (
                <button key={a.label} onClick={() => (setHeld(null), a.run())} className={cx("flex min-h-12 items-center gap-3 rounded-xl bg-[var(--term-key)] px-4 text-left text-[15px] font-medium", a.primary && "text-[var(--ansi-4)]")}>
                  <Icon name={a.icon} className="w-4 text-[14px]" />
                  {a.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {ask && (
        <div data-smart-bar role="alertdialog" aria-label="Run this command in the session?" className="absolute inset-x-3 bottom-3 z-20 flex animate-pop flex-col gap-2.5 rounded-2xl border border-[var(--term-line)] bg-[var(--term-bar)] p-3.5 text-[var(--term-fg)] shadow-[0_14px_40px_-12px_rgb(0_0_0/0.55)]">
          <div className="text-sm font-semibold">Run this in the session?</div>
          <code className="max-h-24 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[var(--term-bg)] px-3 py-2 font-mono text-[12.5px]">{ask}</code>
          <div className="text-[12.5px] text-[var(--term-muted)]">Claude runs it as a shell command and sees the output.</div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex min-h-9 flex-1 cursor-pointer items-center gap-2 text-[13px] text-[var(--term-muted)]">
              <input type="checkbox" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} className="size-4 accent-[var(--ansi-4)]" />
              Do not ask again for this session
            </label>
            {/* Cancel has the keyboard: a stray Enter never runs a command. The ring shows it, even when a click opened this. */}
            <button autoFocus className="min-h-9 rounded-lg px-3 text-[13px] font-medium outline-offset-2 hover:bg-[var(--term-key)] focus:outline-2 focus:outline-[var(--ansi-4)]" onClick={() => (setAsk(null), term?.focus())}>
              Cancel
            </button>
            <button
              className="min-h-9 rounded-lg bg-[var(--ansi-4)] px-3.5 text-[13px] font-semibold text-[var(--term-bg)] hover:brightness-110"
              onClick={() => {
                if (dontAsk && sessionKey) trusted.add(sessionKey);
                const cmd = ask;
                setAsk(null);
                runHere(cmd);
              }}
            >
              Run
            </button>
          </div>
        </div>
      )}

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => (setMenu(null), term?.focus())} />}
    </>
  );
}

/** A menu at the pointer. Arrow keys move, Enter picks, Escape closes. */
function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: (Action & { off?: boolean })[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayer(true, onClose);
  useLayoutEffect(() => {
    const el = box.current!;
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8)), top: Math.max(8, Math.min(y, window.innerHeight - el.offsetHeight - 8)) });
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [x, y]);
  const step = (dir: 1 | -1) => {
    const btns = [...(box.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const at = btns.indexOf(document.activeElement as HTMLButtonElement);
    btns[(at + dir + btns.length) % btns.length]?.focus();
  };
  return createPortal(
    <div className="fixed inset-0 z-[62]" onClick={onClose} onContextMenu={(e) => (e.preventDefault(), onClose())}>
      <div
        ref={box}
        role="menu"
        aria-label="Terminal actions"
        className={cx("absolute min-w-[250px] overflow-hidden rounded-xl border border-line-strong bg-surface-2 py-1 shadow-2xl", pos ? "animate-pop" : "opacity-0")}
        style={pos ?? { left: 0, top: 0 }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "ArrowDown") (e.preventDefault(), step(1));
          else if (e.key === "ArrowUp") (e.preventDefault(), step(-1));
        }}
      >
        {items.map((i, n) => (
          <button
            key={i.label}
            role="menuitem"
            disabled={i.off}
            onClick={() => (onClose(), i.run())}
            className={cx("flex min-h-9 w-full items-center gap-3 px-3.5 text-left text-[14px] text-fg hover:bg-raised focus-visible:bg-raised focus-visible:outline-none disabled:text-faint disabled:hover:bg-transparent", n === 5 && "mt-1 border-t border-line pt-1")}
          >
            <Icon name={i.icon} className="w-4 text-[12.5px] text-muted" />
            {i.label}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
