import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { Terminal as XTerm, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";
import { type Nav, SHORTCUTS, mapKey } from "../lib/keys";
import { type Tint, identityFor } from "../lib/tint";
import { type Picked, canReadClipboardImage, clipboardImage, copyText, filesIn } from "../lib/clipboard";
import { AddingCard, useAddFiles } from "./AddFiles";
import { Menu, type MenuItem, useLayer, useUi } from "./overlay";
import { SmartLayer, bufferLines, useTermCopy } from "./TermSmart";
import { linksIn } from "../lib/blocks";
import { readPref, usePref } from "../lib/prefs";
import { BACK_EVENT } from "../lib/live";
import { pictureFile } from "../lib/upload";
import { type PhoneKey, usePhoneKeys } from "../lib/phonekeys";
import { lineStepper, scrollTarget } from "../lib/scroll";
import { host as pc, typedPath } from "../lib/host";
import { cleanPaste } from "../lib/paste";
import { mayAsk, promptOf, readScreen, usePreview } from "../lib/preview";
import { useTheme } from "../lib/theme";
import { joinTile, leaveTile, mayClaim, touchTile } from "../lib/termsize";
import { Icon, IconButton, cx } from "./ui";

/** Rows read above and below a row when joining a link broken over several. */
const LINK_ROWS = 12;

/**
 * Terminal themes, tuned to the page palette. Claude Code picks most of its own colours as
 * 24-bit values (diff grounds, the orange mark, greys); these sixteen cover the rest, and the
 * selection, cursor and ground make it sit in the app. `minimumContrastRatio` lifts text that
 * Claude Code coloured for the other kind of ground.
 */
const dark: ITheme = {
  background: "#080d16",
  foreground: "#dfe5ef",
  cursor: "#a3b8ff",
  cursorAccent: "#080d16",
  selectionBackground: "#2b3f73",
  selectionInactiveBackground: "#1f2b47",
  scrollbarSliderBackground: "rgba(120,140,180,0.25)",
  scrollbarSliderHoverBackground: "rgba(120,140,180,0.4)",
  scrollbarSliderActiveBackground: "rgba(120,140,180,0.5)",
  black: "#1b2333",
  red: "#f2727a",
  green: "#4ccb8f",
  yellow: "#f4b43c",
  blue: "#7c9bff",
  magenta: "#c58af9",
  cyan: "#4fc3e8",
  white: "#dfe5ef",
  brightBlack: "#6b7890",
  brightRed: "#ff8d94",
  brightGreen: "#6fe0a8",
  brightYellow: "#ffcb66",
  brightBlue: "#a3b8ff",
  brightMagenta: "#d8a8ff",
  brightCyan: "#7dd8f2",
  brightWhite: "#ffffff",
};

/** Light ground for the light page theme. ANSI colours are darkened so they keep 4.5:1 on white. */
const light: ITheme = {
  background: "#fbfcfe",
  foreground: "#1b2333",
  cursor: "#3d5ce0",
  cursorAccent: "#fbfcfe",
  selectionBackground: "#c9d5fb",
  selectionInactiveBackground: "#dde3f3",
  scrollbarSliderBackground: "rgba(60,80,120,0.2)",
  scrollbarSliderHoverBackground: "rgba(60,80,120,0.32)",
  scrollbarSliderActiveBackground: "rgba(60,80,120,0.42)",
  black: "#1b2333",
  red: "#b42833",
  green: "#147a4a",
  yellow: "#8a5a00",
  blue: "#2f4fd1",
  magenta: "#8a3fc0",
  cyan: "#0a7396",
  white: "#5f6c83",
  brightBlack: "#5f6c83",
  brightRed: "#c63b46",
  brightGreen: "#148a56",
  brightYellow: "#9a6700",
  brightBlue: "#3d5ce0",
  brightMagenta: "#9b4dd0",
  brightCyan: "#0a84b0",
  brightWhite: "#1b2333",
};

/** The theme for a ground, with a project's wash, cursor and selection when it has one. */
function themeFor(lightTerm: boolean, accent?: string, tint?: Tint): ITheme {
  const base = lightTerm ? light : dark;
  const id = identityFor(accent, tint, lightTerm, { ground: base.background!, bar: lightTerm ? "#eef1f6" : "#0d1422", fg: base.foreground! });
  return id ? { ...base, background: id.ground, cursor: id.cursor, cursorAccent: id.ground, selectionBackground: id.selection, selectionInactiveBackground: id.selectionInactive } : base;
}

/** Plex Mono for text; the Noto symbol faces fill in Claude Code's marks (⏺ ✻ ⎿ ⏵) that Plex lacks. */
const TERM_FONT = '"IBM Plex Mono", "Noto Sans Symbols 2", "Noto Sans Symbols", ui-monospace, "DejaVu Sans Mono", Menlo, monospace';

/** Terminal colours: dark like a classic terminal (the default, easier on the eyes beside a light page), or following the page theme (Settings). */
export type TermColors = "match" | "dark";
export const useTermColors = () => usePref<TermColors>("cc.termColors", "dark");

/** True when terminals (and the previews drawn like them) use the light ground. */
export function useLightTerm() {
  const [, , shown] = useTheme();
  const [colors] = useTermColors();
  return shown === "light" && colors === "match";
}

function defaultFont() {
  const w = typeof window === "undefined" ? 1440 : window.innerWidth;
  return w < 640 ? 12 : w >= 2200 ? 14 : 13;
}

const FONT_MIN = 9, FONT_MAX = 20;
/** The terminal text size on this device, shared by every terminal. */
export const useTermFont = () => usePref("cc.termFont", defaultFont());
/** "Larger text" and "Smaller text" for a terminal's More menu (on a phone the toolbar has no room for them). */
export function useTextSizeItems(): MenuItem[] {
  const [size, setSize] = useTermFont();
  return [
    { label: "Larger text", icon: "magnifying-glass-plus", onSelect: () => setSize(Math.min(FONT_MAX, size + 1)), hidden: size >= FONT_MAX },
    { label: "Smaller text", icon: "magnifying-glass-minus", onSelect: () => setSize(Math.max(FONT_MIN, size - 1)), hidden: size <= FONT_MIN },
    // The way out if letters ever come out scrambled: draws every terminal's text again from scratch.
    { label: "Redraw the text", icon: "rotate-right", onSelect: redrawTerminals },
  ];
}

type Status = { kind: "connecting" } | { kind: "live" } | { kind: "reconnecting"; inMs: number } | { kind: "closed"; code: number | null };

export type TerminalApi = { send: (data: string) => void; focus: () => void };

/** What the owner types most, one click away. They are typed, not sent: Enter is still yours. */
const QUICK_REPLIES = ["continue", "what is left?", "run the tests", "wrap up"];
/** Scrollback kept by a terminal that has the keyboard, and by one that has not had it for a while. */
const SCROLLBACK = 10_000;

/**
 * A live `claude attach` over /ws/attach. Closing it (unmounting) detaches; the session keeps running.
 *
 * The xterm instance lives as long as the pane, so scrollback survives a dropped connection:
 * the socket reconnects by itself with a growing pause, and only an attach that ended on the
 * server side (the session finished, or you detached from inside it) stops and asks.
 * `head` and `actions` render in the top bar, `ended` under the "closed" notice, `keys` adds the
 * touch key bar.
 */
export function TerminalPane({
  acct,
  id,
  head,
  actions,
  ended,
  keys,
  autoFocus = true,
  className,
  accent,
  tint,
  api,
  onFocusChange,
  url,
  initialInput,
  banner,
  below,
  barProps,
  onNav,
  gpu = true,
  scrollback = SCROLLBACK,
  repo,
  compact,
  ctxPct,
  waiting,
}: {
  acct: string;
  id: string;
  head: ReactNode;
  actions?: ReactNode;
  /** What to offer when the attach has ended, next to Reopen. */
  ended?: ReactNode;
  keys?: boolean;
  autoFocus?: boolean;
  className?: string;
  /** Repo colour: a thin edge along the top of the bar, the cursor, the selection and a faint wash. */
  accent?: string;
  /** How strong that wash is; `off` leaves the plain terminal colours. */
  tint?: Tint;
  /** Socket path for something other than a session (a plain shell). `acct` and `id` then only name the pane. */
  url?: string;
  /** Typed into the terminal once it opens, without Enter. */
  initialInput?: string;
  /** A strip between the bar and the screen (the question a waiting session asks). */
  banner?: ReactNode;
  /** A row right under the screen (the main chat's first things to say). Like every extra here, it takes its own row and never covers the screen. */
  below?: ReactNode;
  /** Extra handlers for the bar (drag to reorder, double click). */
  barProps?: HTMLAttributes<HTMLDivElement>;
  /** Asks for the Terminals view keys (Alt+number and friends) instead of sending them to the session. */
  onNav?: (nav: Nav) => void;
  /** False draws with the DOM renderer and frees the WebGL context (terminals on a hidden page). */
  gpu?: boolean;
  /** Rows of history to keep. Lowering it waits a minute, so a quick look elsewhere loses nothing. */
  scrollback?: number;
  /** The project this terminal belongs to: files open in its editor, commands can run in a shell there. */
  repo?: string;
  /** A slimmer bar, for tiles. */
  compact?: boolean;
  /** Context window used, when known: past 70% the quick replies offer to compact. */
  ctxPct?: number | null;
  /** The session is waiting for an answer: the quick replies step aside, since typed text would land on the question. */
  waiting?: boolean;
  api?: Ref<TerminalApi>;
  onFocusChange?: (focused: boolean) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "connecting" });
  const [attempt, setAttempt] = useState(0);
  const [fontSize, setFontSize] = useTermFont();
  const lightTerm = useLightTerm();
  const theme = useMemo(() => themeFor(lightTerm, accent, tint), [lightTerm, accent, tint]);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const lightRef = useRef(lightTerm);
  lightRef.current = lightTerm;
  const navRef = useRef(onNav);
  navRef.current = onNav;
  const gpuRef = useRef(gpu);
  gpuRef.current = gpu;
  const webglRef = useRef<WebglAddon | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const typed = useRef(false);
  const [term, setTerm] = useState<XTerm | null>(null);
  const { toast } = useUi();
  const [phoneKeys] = usePhoneKeys();
  const refitRef = useRef<() => void>(() => {});
  const preview = usePreview(url ? null : `${acct}:${id}`);
  // A list of choices is on screen: anything typed now would pick or answer it.
  const asking = !!waiting || (!!preview && !!promptOf(preview.lines));
  const [dropping, setDropping] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [help, setHelp] = useState(false);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<{ at: number; of: number } | null>(null);
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const [scrolledUp, setScrolledUp] = useState(false);
  const [focused, setFocused] = useState(false);
  const autoFocusRef = useRef(autoFocus);
  const focusCb = useRef(onFocusChange);
  focusCb.current = onFocusChange;

  // The session's size goes to the device in use (src/termsize.ts, lib/termsize.ts). This tile claims it when its
  // page is focused or shown and it leads for its session here, and when it is clicked or typed into while the
  // server says another client has it. Shell terminals have one client each and never claim.
  const tile = useId();
  const sizeKey = url ? "" : `${acct}:${id}`;
  const ownerRef = useRef(false);
  const usedRef = useRef<() => void>(() => {});
  const claimNow = () => !!sizeKey && mayClaim(sizeKey, tile, document.visibilityState === "visible", document.hasFocus());
  const claimNowRef = useRef(claimNow);
  claimNowRef.current = claimNow;
  const sendSize = useCallback((claim: boolean) => {
    const term = termRef.current;
    const ws = wsRef.current;
    if (!term || ws?.readyState !== 1) return;
    ws.send(JSON.stringify(claim ? { type: "resize", cols: term.cols, rows: term.rows, claim } : { type: "resize", cols: term.cols, rows: term.rows }));
  }, []);
  useEffect(() => {
    if (!sizeKey) return;
    joinTile(sizeKey, tile);
    let t: ReturnType<typeof setTimeout> | undefined;
    const claim = () => {
      clearTimeout(t);
      t = setTimeout(() => claimNowRef.current() && sendSize(true), 120);
    };
    // The device came back into use: claim whatever the server last said (a same-size claim from the owner is free).
    const shown = () => document.visibilityState === "visible" && claim();
    // Clicked, focused or typed into: this tile leads; only ask the server when someone else has the size.
    const used = () => {
      touchTile(sizeKey, tile);
      if (!ownerRef.current) claim();
    };
    usedRef.current = used;
    const el = wrapRef.current;
    window.addEventListener("focus", shown);
    document.addEventListener("visibilitychange", shown);
    el?.addEventListener("pointerdown", used, true);
    el?.addEventListener("focusin", used, true);
    return () => {
      clearTimeout(t);
      usedRef.current = () => {};
      window.removeEventListener("focus", shown);
      document.removeEventListener("visibilitychange", shown);
      el?.removeEventListener("pointerdown", used, true);
      el?.removeEventListener("focusin", used, true);
      leaveTile(sizeKey, tile);
    };
  }, [sizeKey, tile, sendSize]);

  const send = useCallback((data: string) => {
    usedRef.current();
    if (wsRef.current?.readyState === 1) wsRef.current.send(JSON.stringify({ type: "input", data }));
  }, []);
  // What is on screen right now. Read from the terminal itself, not from the preview, which can be seconds old.
  const screenNow = useCallback(() => {
    const t = termRef.current;
    if (!t || url) return null;
    const b = t.buffer.active;
    return Array.from({ length: t.rows }, (_, i) => b.getLine(b.baseY + i)?.translateToString(true) ?? "");
  }, [url]);
  // True while a list of choices is on screen: a path typed then could answer it.
  const askingNow = useCallback(() => {
    const l = screenNow();
    return !!l && mayAsk(l);
  }, [screenNow]);
  // True only when the session's input box is there to take a command and Enter.
  const readyNow = useCallback(() => {
    const l = screenNow();
    return !!l && readScreen(l).inputBox;
  }, [screenNow]);
  // The path of a file that has arrived. Picking a file or taking a photo puts a phone's page in the background, so the
  // connection may only just be coming back: the path waits until the terminal can take it, instead of getting lost.
  const openedAt = useRef(0);
  const held = useRef({ text: "", t: undefined as ReturnType<typeof setTimeout> | undefined });
  const typeHeld = useCallback(() => {
    const h = held.current;
    clearTimeout(h.t);
    if (!h.text) return;
    // It also waits while the session asks something, so that a path never answers it.
    if (wsRef.current?.readyState !== 1 || Date.now() - openedAt.current < 600 || askingNow()) return void (h.t = setTimeout(typeHeld, 300));
    send(h.text);
    h.text = "";
  }, [send, askingNow]);
  useEffect(() => {
    const h = held.current;
    return () => {
      clearTimeout(h.t);
      h.text = "";
    };
  }, [acct, id]);
  useImperativeHandle(api, () => ({ send, focus: () => termRef.current?.focus() }), [send]);

  // The terminal itself: created once per session, kept across reconnects.
  useEffect(() => {
    const term = new XTerm({
      fontSize: readPref("cc.termFont", defaultFont()),
      fontFamily: TERM_FONT,
      fontWeight: "400",
      fontWeightBold: "600",
      lineHeight: 1.22,
      letterSpacing: 0,
      cursorBlink: true,
      cursorStyle: "bar",
      cursorWidth: 2,
      cursorInactiveStyle: "outline",
      theme: themeRef.current,
      minimumContrastRatio: lightRef.current ? 4.5 : 1,
      allowProposedApi: true,
      // Windows redraws and wraps lines in its own way; xterm.js knows how when it is told.
      ...(pc.windows ? { windowsPty: { backend: "conpty", buildNumber: pc.windows } as const } : {}),
      scrollback,
      // A double click takes a whole path, flag or URL; Alt+drag selects a column block.
      wordSeparator: " ()[]{}'\"`,;│",
      altClickMovesCursor: false,
      smoothScrollDuration: 0,
      // Alt is Meta on every platform, so Alt+P, Alt+T, Alt+B and friends reach Claude Code.
      macOptionIsMeta: true,
      // Claude Code draws its own selection in fullscreen mode; Shift+drag still selects here.
      rightClickSelectsWord: true,
      // Answer window and cell size queries (CSI 14 t, 16 t, 18 t).
      windowOptions: { getWinSizePixels: true, getCellSizePixels: true, getWinSizeChars: true },
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    // "3 of 12" beside the find box.
    search.onDidChangeResults((r) => setMatches({ at: r.resultIndex + 1, of: r.resultCount }));
    // Links open on click, whole even when the terminal or Claude Code broke them over rows.
    term.registerLinkProvider({
      provideLinks(y, done) {
        const at = y - 1, from = Math.max(0, at - LINK_ROWS);
        const lines = bufferLines(term, from, Math.min(term.buffer.active.length - 1, at + LINK_ROWS));
        const found = linksIn(lines, term.cols).filter((l) => l.parts.some((p) => p.row + from === at));
        done(
          found.map((l) => {
            const first = l.parts[0], last = l.parts[l.parts.length - 1];
            return {
              range: { start: { x: first.left + 1, y: first.row + from + 1 }, end: { x: last.right, y: last.row + from + 1 } },
              text: l.text,
              activate: () => void window.open(l.text, "_blank", "noopener,noreferrer"),
            };
          }),
        );
      },
    });
    try {
      term.loadAddon(new Unicode11Addon());
      term.unicode.activeVersion = "11";
    } catch {}
    term.open(host.current!);
    // GPU drawing: crisp text and box drawing that lines up cell to cell. Without WebGL (or after
    // the context is lost) xterm falls back to its DOM renderer by itself.
    if (gpuRef.current) webglRef.current = loadWebgl(term);
    termRef.current = term;
    setTerm(term);
    fitRef.current = fit;
    searchRef.current = search;

    // Every Claude Code key goes to the PTY; see lib/keys.ts for the few that need help.
    term.attachCustomKeyEventHandler((e) => {
      const a = mapKey(e, term.hasSelection(), !!navRef.current);
      if (a.kind === "xterm") return true;
      if (a.kind === "browser" || a.kind === "paste") return false;
      e.preventDefault();
      e.stopPropagation();
      if (a.kind === "find") setFinding(true);
      else if (a.kind === "nav") navRef.current?.(a.nav);
      else if (a.kind === "leave") stepPanes(host.current!, e.shiftKey, true);
      else if (a.kind === "copy") {
        void copyText(term.getSelection()).then((ok) => toastRef.current(ok ? "Copied" : "The browser did not allow copying", !ok));
        term.clearSelection();
      } else if (wsRef.current?.readyState === 1) {
        wsRef.current.send(JSON.stringify({ type: "input", data: a.data }));
        term.scrollToBottom();
      }
      return false;
    });
    // The wheel: to the program when it asked for the mouse (Claude Code's full-screen view scrolls itself), to the
    // history otherwise. xterm does both; the one case taken from it is a Claude session on the alternate screen
    // without the mouse, where it would send arrow keys and walk the prompt history (lib/scroll.ts).
    const target = () => scrollTarget(term.modes.mouseTrackingMode !== "none", term.buffer.active.type === "alternate", !!url);
    term.attachCustomWheelEventHandler((e) => {
      if (target() !== "none") return true;
      e.preventDefault();
      return false;
    });
    const safeFit = () => {
      // A terminal on a hidden page has no size; fitting it would shrink it to nothing.
      if (!host.current?.clientWidth || !host.current.clientHeight) return;
      try {
        fit.fit();
      } catch {}
    };
    refitRef.current = safeFit;
    // Whatever changed the size (the pane, the font, the renderer, the window), the PTY hears about it, so
    // Claude Code always draws for the width that is really there.
    // A tile that is not the one in use still reports its size; the server keeps it until the tile claims.
    const rs = term.onResize(() => sendSize(claimNowRef.current()));
    safeFit();
    // Once more after layout has settled: a pane that was just put back on the page can still be changing size.
    const settle = [requestAnimationFrame(safeFit), requestAnimationFrame(() => requestAnimationFrame(safeFit))];
    const late = setTimeout(safeFit, 400);
    const seen = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && safeFit());
    seen.observe(host.current!);
    const shown = () => document.visibilityState === "visible" && safeFit();
    document.addEventListener("visibilitychange", shown);
    window.addEventListener("resize", safeFit);
    // Web fonts may land after first paint: refit and redraw so columns and symbols line up.
    const sized = `${term.options.fontSize}px`;
    Promise.all([document.fonts?.load(`${sized} "IBM Plex Mono"`), document.fonts?.load(`600 ${sized} "IBM Plex Mono"`), document.fonts?.load(`${sized} "Noto Sans Symbols 2"`, "⏺✻⏵"), document.fonts?.load(`${sized} "Noto Sans Symbols"`, "⎿")])
      .catch(() => {})
      .then(() => {
        if (termRef.current !== term) return;
        safeFit();
        redrawTerminals();
        term.refresh(0, term.rows - 1);
      });

    const data = term.onData((d) => {
      usedRef.current();
      if (wsRef.current?.readyState === 1) wsRef.current.send(JSON.stringify({ type: "input", data: d }));
    });
    const atBottom = () => setScrolledUp(term.buffer.active.viewportY < term.buffer.active.baseY);
    const sc = term.onScroll(atBottom);
    const wr = term.onWriteParsed(atBottom);
    let copyTimer: ReturnType<typeof setTimeout> | undefined;
    const sel = term.onSelectionChange(() => {
      // On unless turned off in Settings, the way a terminal on the desktop copies a selection. Shift+drag selects
      // even while the program has the mouse (xterm forces a selection with Shift); copyText falls back to
      // execCommand on a plain http page.
      if (!readPref("cc.copyOnSelect", true)) return;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        void copyText(term.getSelection());
      }, 250);
    });
    // Copy from the program itself (OSC 52): Claude Code's full-screen view has the mouse, so it does the selecting
    // and sends the text this way on mouse release and on Ctrl+C. Session output is untrusted, so only a copy that
    // follows the owner's own click or key in this terminal is taken, and the clipboard is never read back ("?").
    let touched = 0;
    const touch = () => (touched = Date.now());
    host.current!.addEventListener("mouseup", touch, true);
    host.current!.addEventListener("keydown", touch, true);
    const osc52 = term.parser.registerOscHandler(52, (payload) => {
      const b64 = payload.slice(payload.indexOf(";") + 1);
      if (!b64 || b64 === "?" || Date.now() - touched > 3000) return true;
      try {
        const text = new TextDecoder().decode(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
        const clean = cleanPaste(text);
        // Says what was copied: the program chose it.
        if (clean) void copyText(clean).then((ok) => toastRef.current(ok ? `Copied: ${clean.trim().replace(/\s+/g, " ").slice(0, 60)}` : "The browser did not allow copying", !ok));
      } catch {}
      return true;
    });

    let t: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(() => {
      clearTimeout(t);
      t = setTimeout(safeFit, 110);
    });
    ro.observe(host.current!);

    const el = host.current!;
    // Keys typed into the terminal never reach page-level shortcuts (Escape closing a sheet, and so on).
    const stop = (e: KeyboardEvent) => e.stopPropagation();
    el.addEventListener("keydown", stop);
    el.addEventListener("keyup", stop);
    // Touch: one finger scrolls, two fingers pinch the text size. xterm has no touch scrolling of its own worth the
    // name, so a drag is turned into lines here: the history moves on the normal screen, and a program that asked
    // for the mouse gets wheel events, exactly as from a mouse. A tap still focuses, a long press still opens the menu.
    let pinch: { dist: number; size: number } | null = null;
    let drag: { x: number; y: number; on: boolean; step: (dy: number) => number; v: number; t: number } | null = null;
    let glide = 0;
    const dist = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const cellHeight = () => (term.element?.querySelector<HTMLElement>(".xterm-screen")?.clientHeight ?? 0) / Math.max(1, term.rows) || 16;
    const scrollBy = (lines: number, x: number, y: number) => {
      if (!lines) return;
      const to = target();
      if (to === "buffer") return term.scrollLines(lines);
      if (to === "none") return;
      // One wheel notch per line, at the finger, through xterm's own wheel path: it encodes the report the program asked for.
      const screen = term.element?.querySelector(".xterm-screen") ?? term.element;
      for (let i = 0; i < Math.min(6, Math.abs(lines)); i++) screen?.dispatchEvent(new WheelEvent("wheel", { deltaY: Math.sign(lines), deltaMode: WheelEvent.DOM_DELTA_LINE, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    };
    const tStart = (e: TouchEvent) => {
      cancelAnimationFrame(glide);
      if (e.touches.length === 2) {
        pinch = { dist: dist(e), size: term.options.fontSize ?? 13 };
        drag = null;
      } else if (e.touches.length === 1) drag = { x: e.touches[0].clientX, y: e.touches[0].clientY, on: false, step: lineStepper(cellHeight()), v: 0, t: e.timeStamp };
    };
    const tMove = (e: TouchEvent) => {
      if (pinch && e.touches.length === 2) {
        e.preventDefault();
        const next = Math.max(9, Math.min(20, Math.round(pinch.size * (dist(e) / pinch.dist))));
        if (next !== term.options.fontSize) setFontSize(next);
        return;
      }
      if (!drag || e.touches.length !== 1) return;
      const { clientX: x, clientY: y } = e.touches[0];
      const dy = y - drag.y;
      if (!drag.on) {
        // A drag starts once the finger has clearly moved up or down; until then it may still be a tap or a long press.
        if (Math.abs(dy) < 10 || Math.abs(dy) < Math.abs(x - drag.x)) return;
        drag.on = true;
      }
      e.preventDefault();
      const dt = Math.max(1, e.timeStamp - drag.t);
      drag.v = 0.7 * (dy / dt) + 0.3 * drag.v;
      drag.t = e.timeStamp;
      drag.y = y;
      drag.x = x;
      scrollBy(drag.step(dy), x, y);
    };
    const tEnd = (e: TouchEvent) => {
      pinch = null;
      const d = drag;
      drag = null;
      if (!d?.on || e.touches.length) return;
      // Let go while moving: it glides on and slows down, like every other list on the phone.
      let v = Math.abs(e.timeStamp - d.t) > 80 ? 0 : d.v;
      let last = performance.now();
      const frame = (now: number) => {
        const dt = Math.min(40, now - last);
        last = now;
        v *= 0.95 ** (dt / 16);
        if (Math.abs(v) < 0.04) return;
        scrollBy(d.step(v * dt), d.x, d.y);
        glide = requestAnimationFrame(frame);
      };
      if (Math.abs(v) > 0.25 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) glide = requestAnimationFrame(frame);
    };
    // Capture phase, so these see a finger first. Nothing is stopped: the long press (TermSmart) watches the same moves.
    el.addEventListener("touchstart", tStart, { passive: true, capture: true });
    el.addEventListener("touchmove", tMove, { passive: false, capture: true });
    el.addEventListener("touchend", tEnd, { capture: true });
    el.addEventListener("touchcancel", tEnd, { capture: true });
    return () => {
      el.removeEventListener("keydown", stop);
      el.removeEventListener("keyup", stop);
      el.removeEventListener("touchstart", tStart, { capture: true });
      el.removeEventListener("touchmove", tMove, { capture: true });
      el.removeEventListener("touchend", tEnd, { capture: true });
      el.removeEventListener("touchcancel", tEnd, { capture: true });
      cancelAnimationFrame(glide);
      clearTimeout(t);
      clearTimeout(copyTimer);
      clearTimeout(late);
      settle.forEach(cancelAnimationFrame);
      seen.disconnect();
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("resize", safeFit);
      refitRef.current = () => {};
      ro.disconnect();
      rs.dispose();
      data.dispose();
      sc.dispose();
      wr.dispose();
      sel.dispose();
      osc52.dispose();
      el.removeEventListener("mouseup", touch, true);
      el.removeEventListener("keydown", touch, true);
      gpuTerms.delete(term);
      webglRef.current = null;
      term.dispose();
      termRef.current = null;
      setTerm(null);
    };
    // The font size is applied live below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acct, id]);

  // The connection: opened per attempt, and kept. A dropped socket is retried for as long as the pane is there
  // (0.8 s doubling to 15 s), and at once when the live stream comes back, the network returns or the page is
  // shown again; the screen and its scrollback stay. Only an attach that ended on the server stops and asks.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    let ws: WebSocket | undefined;
    /** When the attach ended on the server, if it did. */
    let endedAt = 0;
    const connect = () => {
      clearTimeout(retry);
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const sock = new WebSocket(`${proto}://${location.host}${url ?? `/ws/attach?acct=${encodeURIComponent(acct)}&id=${encodeURIComponent(id)}`}`);
      ws = sock;
      wsRef.current = sock;
      sock.binaryType = "arraybuffer";
      let exited: number | null | undefined;
      sock.onopen = () => {
        tries = 0;
        openedAt.current = Date.now();
        setStatus({ kind: "live" });
        // A new or reconnected socket: the server starts the attach at this size if this page is the one in use.
        ownerRef.current = false;
        sendSize(claimNowRef.current());
        if (autoFocusRef.current) term.focus();
        // A command handed to a new shell is typed for you and waits for Enter.
        if (initialInput && !typed.current) {
          typed.current = true;
          setTimeout(() => sock.readyState === 1 && sock.send(JSON.stringify({ type: "input", data: initialInput })), 350);
        }
      };
      sock.onmessage = (e) => {
        if (typeof e.data === "string") {
          try {
            const m = JSON.parse(e.data);
            if (m.type === "exit") exited = typeof m.code === "number" ? m.code : null;
            if (m.type === "owner") ownerRef.current = m.owner === true;
          } catch {}
          return;
        }
        term.write(new Uint8Array(e.data));
      };
      sock.onclose = () => {
        // A socket that was replaced on purpose (below) has nothing more to say.
        if (!alive || ws !== sock) return;
        // The attach process ended on the server: the session finished or was detached from inside.
        if (exited !== undefined) {
          endedAt = Date.now();
          return setStatus({ kind: "closed", code: exited });
        }
        // The network dropped or the server restarted: try again, a little later each time, and keep what is on screen.
        const inMs = Math.min(15_000, 800 * 2 ** Math.min(tries++, 5));
        setStatus({ kind: "reconnecting", inMs });
        retry = setTimeout(connect, inMs);
      };
    };
    const again = (force: boolean) => {
      if (!alive) return;
      const open = ws?.readyState === WebSocket.OPEN || ws?.readyState === WebSocket.CONNECTING;
      // An attach that ended just before the server went away ended because of it: pick it up again.
      if (endedAt) {
        if (!force || Date.now() - endedAt > 60_000) return;
        endedAt = 0;
      } else if (open && !force) return;
      const old = ws;
      ws = undefined;
      try {
        old?.close();
      } catch {}
      if (!open) setStatus((st) => (st.kind === "live" ? st : { kind: "reconnecting", inMs: 0 }));
      connect();
    };
    // The live stream had to be reopened: this socket went through the same gap, even if it still looks open.
    const back = () => again(true);
    const soon = () => document.visibilityState === "visible" && again(false);
    window.addEventListener(BACK_EVENT, back);
    window.addEventListener("online", soon);
    document.addEventListener("visibilitychange", soon);
    setStatus({ kind: "connecting" });
    connect();
    return () => {
      alive = false;
      clearTimeout(retry);
      window.removeEventListener(BACK_EVENT, back);
      window.removeEventListener("online", soon);
      document.removeEventListener("visibilitychange", soon);
      ws?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acct, id, url, attempt]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = fontSize;
    refitRef.current();
  }, [fontSize]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.theme = theme;
    term.options.minimumContrastRatio = lightTerm ? 4.5 : 1;
    // A theme change redraws every glyph; fit again once it has, so rows and columns still match the pane.
    const raf = requestAnimationFrame(() => {
      redrawTerminals();
      refitRef.current();
      term.refresh(0, term.rows - 1);
    });
    return () => cancelAnimationFrame(raf);
  }, [lightTerm, theme]);

  // GPU drawing only while it is asked for: a terminal on a hidden page gives its WebGL context back.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    if (gpu && !webglRef.current) webglRef.current = loadWebgl(term);
    else if (!gpu && webglRef.current) {
      unloadWebgl(term, webglRef.current);
      webglRef.current = null;
      term.refresh(0, term.rows - 1);
    }
    // The two renderers size their cells a little differently.
    refitRef.current();
  }, [gpu, term]);

  // More history at once; less only after a minute, so glancing at another terminal trims nothing.
  useEffect(() => {
    const term = termRef.current;
    if (!term || term.options.scrollback === scrollback) return;
    if (scrollback > (term.options.scrollback ?? 0)) return void (term.options.scrollback = scrollback);
    const t = setTimeout(() => termRef.current === term && (term.options.scrollback = scrollback), 60_000);
    return () => clearTimeout(t);
  }, [scrollback, term]);

  // A pasted, dropped, picked or photographed file is kept on the PC and its path typed into the prompt, which is how
  // Claude Code takes files. A phone photo over 8 MB, or of a type Claude cannot look at, is made smaller first.
  const { adding, add, clear: stopAdding } = useAddFiles(
    acct,
    id,
    (path) => ((held.current.text += `${typedPath(path)} `), typeHeld()),
    // On a phone the keyboard stays where it is: focusing here would pop it up over the files just added.
    () => !keys && termRef.current?.focus(),
  );
  const addFiles = useCallback((picked: Picked) => void add(picked), [add]);
  const picked = (e: React.ChangeEvent<HTMLInputElement>) => {
    addFiles({ files: [...(e.target.files ?? [])], folders: [] });
    e.target.value = "";
  };
  // The picture on the clipboard, from a menu: the Android app hands it over itself; a browser needs a secure page.
  const canPasteImage = canReadClipboardImage();
  const pasteImage = async () => {
    const blob = await clipboardImage();
    blob ? addFiles(pictureFile(blob)) : toast("There is no picture on the clipboard", true);
  };
  // Every terminal, plain shells too: pasted text loses its control characters before xterm sees it (lib/paste.ts).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const clean = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData("text/plain") ?? "";
      const safe = cleanPaste(text);
      if (safe === text) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      termRef.current?.paste(safe);
    };
    el.addEventListener("paste", clean, true);
    return () => el.removeEventListener("paste", clean, true);
  }, []);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || url) return;
    // Ctrl+V and the browser's own paste land here before xterm. A file is uploaded instead of reaching the
    // session (Claude Code cannot read this PC's clipboard: the service has no display, and the page may be on
    // another machine); text goes on to xterm as a bracketed paste. A paste with neither still sends Ctrl+V,
    // so Claude Code can try the clipboard itself where it has one.
    const paste = (e: ClipboardEvent) => {
      const got = filesIn(e.clipboardData);
      const any = got.files.length + got.folders.length > 0;
      if (!any && e.clipboardData?.getData("text/plain")) return;
      e.preventDefault();
      e.stopPropagation();
      if (any) addFiles(got);
      else send("\x16");
    };
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => hasFiles(e) && (e.preventDefault(), setDropping(true));
    const leave = (e: DragEvent) => !el.contains(e.relatedTarget as Node | null) && setDropping(false);
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDropping(false);
      const got = filesIn(e.dataTransfer);
      got.files.length + got.folders.length ? addFiles(got) : toast("That could not be read as a file", true);
    };
    el.addEventListener("paste", paste, true);
    el.addEventListener("dragover", over);
    el.addEventListener("dragleave", leave);
    el.addEventListener("drop", drop);
    return () => {
      el.removeEventListener("paste", paste, true);
      el.removeEventListener("dragover", over);
      el.removeEventListener("dragleave", leave);
      el.removeEventListener("drop", drop);
    };
  }, [addFiles, url, toast, send]);
  const quick = url || asking ? [] : [...QUICK_REPLIES.map((t) => ({ label: t, text: t })), ...((ctxPct ?? 0) >= 70 ? [{ label: "compact now", text: "/compact" }] : [])];
  const say = (text: string) => (send(text), termRef.current?.focus());

  const copyApi = useTermCopy(termRef);
  const identity = useMemo(() => identityFor(accent, tint, lightTerm, { ground: lightTerm ? light.background! : dark.background!, bar: lightTerm ? "#eef1f6" : "#0d1422", fg: lightTerm ? light.foreground! : dark.foreground! }), [accent, tint, lightTerm]);

  const find = (dir: 1 | -1, text = query) => {
    const opts = { decorations: { matchOverviewRuler: "#f4b43c", activeMatchColorOverviewRuler: "#f4b43c", matchBackground: lightTerm ? "#ffe9b0" : "#4a3a12", activeMatchBackground: lightTerm ? "#ffcf5c" : "#8a6510" } };
    if (!text) return void (searchRef.current?.clearDecorations(), setMatches(null));
    dir === 1 ? searchRef.current?.findNext(text, opts) : searchRef.current?.findPrevious(text, opts);
  };
  const closeFind = () => {
    setFinding(false);
    // Find starts empty next time: an old word would show with no count and nothing marked.
    setQuery("");
    setMatches(null);
    searchRef.current?.clearDecorations();
    termRef.current?.focus();
  };
  useLayer(finding, closeFind);

  return (
    <div
      className={cx("term-colors @container/term relative flex min-h-0 min-w-0 flex-col overflow-clip bg-[var(--term-bg)]", lightTerm && "term-light", className)}
      style={{ ...(accent ? { "--tile-accent": accent } : {}), ...(identity ? { "--term-bg": identity.ground, "--term-bar": identity.bar, "--term-edge": identity.edge } : {}) } as React.CSSProperties}
      data-focused={focused || undefined}
      data-term-pane
      onKeyDown={(e) => {
        // Keys typed in the terminal never get here (they stop at its host); this is F6 from the toolbar and the rows around it.
        if (e.key !== "F6" || e.ctrlKey || e.altKey || e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        stepPanes(e.target as HTMLElement, e.shiftKey, false);
      }}
      onFocusCapture={() => (setFocused(true), focusCb.current?.(true))}
      onBlurCapture={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && (setFocused(false), focusCb.current?.(false))}
    >
      <div
        {...barProps}
        className={cx("term-bar flex items-center border-b border-[var(--term-line)] bg-[var(--term-bar)] text-[var(--term-fg)]", compact ? "min-h-[44px] gap-0 pl-2.5 pr-1 [&_button.size-11]:size-9" : "min-h-[52px] gap-1 pl-3 pr-1.5", barProps?.className)}
        style={accent ? { boxShadow: `inset 0 2px 0 ${accent}` } : undefined}
      >
        <div className="min-w-0 flex-1">{head}</div>
        {scrolledUp && status.kind !== "closed" && (
          // In the bar, not floating over the screen: nothing is drawn on top of what the terminal shows.
          <button
            aria-label="Jump to latest"
            title="Jump to latest"
            onClick={() => (termRef.current?.scrollToBottom(), termRef.current?.focus())}
            className="mr-1 inline-flex h-8 shrink-0 animate-pop items-center gap-1.5 rounded-full border border-[var(--term-line)] bg-[var(--term-key)] px-3 text-[12.5px] font-medium text-[var(--term-fg)] hover:brightness-110"
          >
            <Icon name="arrow-down" className="text-[11px]" /> <span className="@max-[520px]/term:hidden">Latest</span>
          </button>
        )}
        <Menu
          icon="copy"
          label="Copy from this terminal"
          // On a phone, copying lives in the long-press menu; Find keeps this place.
          className={cx(termAction, "@max-[420px]/term:hidden")}
          items={[
            { label: "Copy the last answer", icon: "copy", onSelect: () => void copyApi.lastAnswer(), hidden: !!url },
            { label: "Copy what is on screen", icon: "display", onSelect: () => void copyApi.visible() },
          ]}
        />
        <IconButton icon="magnifying-glass" label="Find in this terminal (Ctrl+Shift+F)" className={cx(termAction, "@max-[340px]/term:hidden")} aria-pressed={finding} onClick={() => (finding ? closeFind() : setFinding(true))} />
        <ShortcutsButton open={help} setOpen={(o) => (setHelp(o), !o && termRef.current?.focus())} hide={compact ? "@max-[900px]/term:hidden" : "@max-[560px]/term:hidden"} />
        <IconButton icon="magnifying-glass-minus" label="Smaller text" disabled={fontSize <= FONT_MIN} onClick={() => setFontSize((f) => Math.max(FONT_MIN, f - 1))} className={cx(termAction, compact ? "@max-[1000px]/term:hidden" : "@max-[880px]/term:hidden")} />
        <IconButton icon="magnifying-glass-plus" label="Larger text" disabled={fontSize >= FONT_MAX} onClick={() => setFontSize((f) => Math.min(FONT_MAX, f + 1))} className={cx(termAction, compact ? "@max-[1000px]/term:hidden" : "@max-[880px]/term:hidden")} />
        {actions}
      </div>
      {banner}
      {status.kind === "reconnecting" && (
        <div className="flex min-h-9 shrink-0 animate-fade items-center gap-2.5 border-b border-[var(--term-line)] bg-[var(--term-bar)] px-3 py-1 text-[13px] text-[var(--term-fg)]" role="status">
          <Icon name="circle-notch" spin className="text-[11px] text-[var(--ansi-3)]" />
          <span className="min-w-0 flex-1">Reconnecting… The session keeps running.</span>
          <button className="h-7 shrink-0 rounded-full bg-[var(--term-key)] px-2.5 font-medium hover:brightness-110" onClick={() => setAttempt((a) => a + 1)}>
            Now
          </button>
        </div>
      )}
      <div ref={wrapRef} className="relative min-h-0 flex-1">
        <div ref={host} className="absolute inset-0" />
        {identity && <div aria-hidden className={cx("term-glow", tint === "strong" && "term-glow-strong")} />}
        {dropping && (
          <div className="pointer-events-none absolute inset-2 z-[8] grid place-items-center rounded-xl border-2 border-dashed border-[var(--ansi-4)] bg-[color-mix(in_srgb,var(--term-bg)_82%,transparent)] text-[15px] font-semibold text-[var(--term-fg)]">Drop files to add them to your message</div>
        )}
        {/* At the top, so it never sits on Claude Code's input box and status line at the foot of the screen. */}
        {adding && <AddingCard adding={adding} onClose={stopAdding} />}
        {!url && <input ref={fileInput} data-pick="files" type="file" multiple hidden aria-label="Choose files" onChange={picked} />}
        <SmartLayer
          ready={readyNow}
          term={term}
          wrap={wrapRef}
          send={send}
          sessionKey={url ? undefined : `${acct}:${id}`}
          repo={repo}
          live={status.kind === "live"}
          onImage={url ? undefined : (image) => addFiles(pictureFile(image))}
          onFiles={url ? undefined : () => fileInput.current?.click()}
          onSearch={(text) => {
            setQuery(text);
            setFinding(true);
            setTimeout(() => find(1, text), 0);
          }}
        />
        {finding && (
          <form
            className="absolute right-3 top-3 z-10 flex animate-pop items-center gap-1 rounded-xl border border-[var(--term-line)] bg-[var(--term-bar)] p-1 pl-3 text-[var(--term-fg)] shadow-[0_10px_30px_-10px_rgb(0_0_0/0.5)]"
            onSubmit={(e) => (e.preventDefault(), find(1))}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && e.shiftKey) (e.preventDefault(), find(-1));
            }}
          >
            <Icon name="magnifying-glass" className="text-[12px] text-[var(--term-muted)]" />
            <input autoFocus value={query} onChange={(e) => (setQuery(e.target.value), find(1, e.target.value))} placeholder="Find" aria-label="Find in this terminal" className="h-9 w-[min(220px,40vw)] bg-transparent px-1.5 text-sm outline-none placeholder:text-[var(--term-muted)]" />
            <span className="shrink-0 whitespace-nowrap px-1 text-xs text-[var(--term-muted)] tabular" role="status">
              {!query ? "" : !matches ? "" : matches.of === 0 ? "No matches" : matches.at > 0 ? `${matches.at} of ${matches.of}` : `${matches.of} found`}
            </span>
            <IconButton type="button" icon="arrow-up" label="Previous match (Shift+Enter)" className={cx(termAction, "size-9")} onClick={() => find(-1)} />
            <IconButton type="button" icon="arrow-down" label="Next match (Enter)" className={cx(termAction, "size-9")} onClick={() => find(1)} />
            <IconButton type="button" icon="xmark" label="Close find (Esc)" className={cx(termAction, "size-9")} onClick={closeFind} />
          </form>
        )}
        {status.kind === "connecting" && (
          <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
            <span className="inline-flex h-8 animate-fade items-center gap-2 rounded-full border border-[var(--term-line)] bg-[var(--term-bar)] px-3 text-[13px] text-[var(--term-muted)]">
              <Icon name="circle-notch" spin className="text-[11px]" /> Opening the terminal
            </span>
          </div>
        )}
      </div>
      {status.kind === "closed" && (
        // A row under the screen, so the last lines the terminal printed stay readable.
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-[var(--term-line)] bg-[var(--term-bar)] px-4 py-2.5 text-sm text-[var(--term-fg)]" role="status">
          <Icon name="plug" className="text-[var(--ansi-3)]" />
          <span className="min-w-[12rem] flex-1">{url ? "This shell ended." : `${status.code === null ? "Could not reach this terminal." : "This terminal closed."} Nothing was lost: reopen it to pick up where it is.`}</span>
          {ended}
          <button className="min-h-10 rounded-lg bg-[var(--ansi-4)] px-3.5 font-medium text-[var(--term-bg)] hover:brightness-110" onClick={() => setAttempt((a) => a + 1)}>
            Reopen
          </button>
        </div>
      )}
      {below}
      {!keys && quick.length > 0 && status.kind === "live" && (
        // A row of its own under the screen: the replies never sit on top of what the terminal shows.
        <div className="no-scrollbar flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-t border-[var(--term-line)] bg-[var(--term-bar)] px-2 @max-[420px]/term:hidden" role="group" aria-label="Quick replies: typed for you, Enter sends">
          <span className="shrink-0 pr-1 text-[11.5px] text-[var(--term-muted)] @max-[640px]/term:hidden">Type for me</span>
          {quick.map((q) => (
            <button key={q.label} title={`Types "${q.text}". Press Enter to send it.`} onClick={() => say(q.text)} className={cx("h-6 shrink-0 whitespace-nowrap rounded-full border border-[var(--term-line)] px-2.5 text-[12px] font-medium hover:bg-[var(--term-key)]", q.text === "/compact" ? "text-[var(--ansi-3)]" : "text-[var(--term-muted)] hover:text-[var(--term-fg)]")}>
              {q.label}
            </button>
          ))}
        </div>
      )}
      {keys && (
        // One row at the foot of a phone's terminal: the keys a phone keyboard lacks, files, and the keyboard itself.
        <div role="toolbar" aria-label="Terminal keys" data-toast-clear className="term-keys flex shrink-0 items-center gap-1 border-t border-[var(--term-line)] bg-[var(--term-bar)] py-1.5 pl-[max(6px,env(safe-area-inset-left))] pr-[max(6px,env(safe-area-inset-right))]">
          <KeyRow keys={phoneKeys} onKey={(k) => (send(k.data), termRef.current?.scrollToBottom())} />
          {!url && (
            <>
              <Menu
                icon="plus"
                label="Add files"
                className="term-key !size-11 !text-[var(--term-fg)]"
                items={[
                  { label: "Choose files", icon: "folder", onSelect: () => fileInput.current?.click() },
                  { label: "Take a photo", icon: "circle", onSelect: () => cameraInput.current?.click() },
                  { label: "Paste picture", icon: "copy", onSelect: () => void pasteImage(), hidden: !canPasteImage },
                ]}
              />
              <input ref={cameraInput} data-pick="camera" type="file" accept="image/*" capture="environment" hidden aria-label="Take a photo" onChange={picked} />
            </>
          )}
          <button title="Type with the keyboard" aria-label="Type with the keyboard" onClick={() => termRef.current?.focus()} className="term-key w-11">
            <Icon name="keyboard" style="regular" />
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * GPU drawing: crisp text and box drawing that lines up. A browser keeps only so many WebGL
 * contexts alive and silently drops the oldest, which leaves a terminal with its ground and
 * cursor but no text. So at most GPU_MAX terminals draw with WebGL at once; the rest, and any
 * whose context is lost anyway, draw with xterm's DOM renderer and are repainted at once.
 */
const GPU_MAX = 8;
const gpuTerms = new Set<XTerm>();
const webglOf = new WeakMap<XTerm, WebglAddon>();

function loadWebgl(term: XTerm): WebglAddon | null {
  // On screens that are not 1x (phones, HiDPI, a zoomed page) the WebGL canvas comes out at the
  // wrong scale: magnified, cropped text. The DOM renderer is right at every scale, so it draws there.
  if (gpuTerms.size >= GPU_MAX || window.devicePixelRatio !== 1) return null;
  try {
    const webgl = new WebglAddon();
    const repaint = () => {
      try {
        term.refresh(0, term.rows - 1);
      } catch {}
    };
    webgl.onContextLoss(() => {
      gpuTerms.delete(term);
      try {
        webgl.dispose();
      } catch {}
      // The DOM renderer takes over; draw every row now so nothing stays blank.
      requestAnimationFrame(repaint);
    });
    term.loadAddon(webgl);
    gpuTerms.add(term);
    webglOf.set(term, webgl);
    return webgl;
  } catch {
    return null;
  }
}

function unloadWebgl(term: XTerm, webgl: WebglAddon | null) {
  gpuTerms.delete(term);
  try {
    webgl?.dispose();
  } catch {}
}

// The scale changed (the window moved to another screen, or the page was zoomed): terminals on
// WebGL hand over to the DOM renderer and repaint, instead of showing magnified text.
if (typeof window !== "undefined" && window.matchMedia)
  window.matchMedia("(resolution: 1dppx)").addEventListener?.("change", () => {
    if (window.devicePixelRatio === 1) return;
    for (const term of [...gpuTerms]) {
      gpuTerms.delete(term);
      webglOf.get(term)?.dispose();
      webglOf.delete(term);
      requestAnimationFrame(() => {
        try {
          term.refresh(0, term.rows - 1);
        } catch {}
      });
    }
  });

/**
 * Rebuilds the glyph textures of every terminal on WebGL and repaints them. Always all of them, never
 * one: the addon shares one glyph atlas between terminals with the same font size and colours, and a
 * terminal that clears it forgets only its own rows. The others keep pointing at spots in the atlas
 * that now hold other letters, and their text turns into scrambled glyphs. Clearing every terminal in
 * the same tick drops every row's old spots before anything is drawn again.
 */
export function redrawTerminals() {
  for (const term of gpuTerms)
    try {
      term.clearTextureAtlas();
    } catch {}
  for (const term of gpuTerms)
    try {
      term.refresh(0, term.rows - 1);
    } catch {}
}

if (typeof document !== "undefined") {
  // A tab that was hidden can come back with stale glyph textures: rebuild them and repaint.
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && redrawTerminals());
  // A font that lands later (a symbol font, a weight) would leave glyphs drawn with the fallback.
  let fontsTimer: ReturnType<typeof setTimeout> | undefined;
  document.fonts?.addEventListener?.("loadingdone", () => {
    clearTimeout(fontsTimer);
    fontsTimer = setTimeout(redrawTerminals, 100);
  });
}

const ARROW_ICON = { left: "arrow-left", up: "arrow-up", down: "arrow-down", right: "arrow-right" } as const;

/**
 * The scrolling part of the phone's key bar. When keys are out of sight on a side, that side fades
 * and shows a small arrow, so it is plain the row moves.
 */
function KeyRow({ keys, onKey }: { keys: PhoneKey[]; onKey: (k: PhoneKey) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const look = () => setMore({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    look();
    el.addEventListener("scroll", look, { passive: true });
    const ro = new ResizeObserver(look);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", look);
      ro.disconnect();
    };
  }, [keys]);
  return (
    <div className="relative min-w-0 flex-1">
      <div ref={row} data-key-row className={cx("no-scrollbar flex gap-1 overflow-x-auto overscroll-x-contain", more.left && more.right ? "key-fade-both" : more.left ? "key-fade-left" : more.right && "key-fade-right")}>
        {keys.map((k) => (
          <button key={k.id} data-key={k.id} title={k.title} aria-label={k.title} onPointerDown={(e) => e.preventDefault() /* the keyboard stays as it is */} onClick={() => onKey(k)} className={cx("term-key min-w-11 px-2.5", k.text && "!font-sans", k.tone === "go" && "term-key-go", k.tone === "stop" && "term-key-stop")}>
            {k.arrow ? <Icon name={ARROW_ICON[k.arrow]} /> : k.label}
          </button>
        ))}
      </div>
      {more.left && <Icon name="chevron-left" className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 text-[10px] text-[var(--term-fg)]" />}
      {more.right && <Icon name="chevron-right" className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 text-[10px] text-[var(--term-fg)]" />}
    </div>
  );
}

const PANE_CONTROLS = "a[href], button:not(:disabled), input:not(:disabled), select, textarea, [tabindex]:not([tabindex='-1'])";

/** The terminals F6 walks through: those on screen, in reading order (rows, then left to right). Inside a full-screen terminal, only that one. */
function panesAround(el: HTMLElement) {
  const scope: ParentNode = el.closest('[role="dialog"][aria-modal="true"]') ?? document;
  return [...scope.querySelectorAll<HTMLElement>("[data-term-pane]")]
    .filter((p) => p.offsetParent !== null && p.getClientRects().length > 0)
    .map((p) => ({ p, r: p.getBoundingClientRect() }))
    .sort((a, b) => (Math.abs(a.r.top - b.r.top) > 8 ? a.r.top - b.r.top : a.r.left - b.r.left))
    .map((x) => x.p);
}

const focusScreen = (pane: HTMLElement) => pane.querySelector<HTMLElement>(".xterm-helper-textarea")?.focus({ preventScroll: true });
function focusBar(pane: HTMLElement) {
  const first = [...pane.querySelectorAll<HTMLElement>(".term-bar :is(button:not(:disabled), a[href])")].find((el) => el.offsetParent !== null);
  (first ?? [...pane.querySelectorAll<HTMLElement>(PANE_CONTROLS)].find((el) => el.offsetParent !== null && !el.closest(".xterm")))?.focus({ preventScroll: true });
}

/**
 * F6 and Shift+F6: the keyboard walks terminal, its toolbar, the next terminal, its toolbar, and round again.
 * With one terminal on screen that is a toggle between the terminal and its toolbar.
 */
export function stepPanes(from: HTMLElement, back: boolean, inScreen: boolean) {
  const pane = from.closest<HTMLElement>("[data-term-pane]");
  if (!pane) return;
  const all = panesAround(pane);
  const at = Math.max(0, all.indexOf(pane));
  if (inScreen) {
    // Forward: this terminal's toolbar. Back: the toolbar of the terminal before it.
    focusBar(back ? all[(at - 1 + all.length) % all.length] ?? pane : pane);
  } else {
    // Forward: the next terminal. Back: this terminal.
    focusScreen(back ? pane : all[(at + 1) % all.length] ?? pane);
  }
}

// Marked important: the icon button's own page colour must never win here, or a dark terminal bar on a light page gets icons under 3:1.
export const termAction = "!text-[var(--term-muted)] hover:!bg-[var(--term-key)] hover:!text-[var(--term-fg)]";
/** A stop or kill control in a terminal bar: red, so it is never mistaken for Close. */
export const termKill = "!text-[var(--ansi-1)] hover:!bg-[var(--term-key)]";

/** True inside the desktop app, where the browser's own Ctrl+W, Ctrl+T and Ctrl+N are gone. */
const inDesktopApp = () => typeof window !== "undefined" && !!window.ccDesktop;

/** Toolbar button with the Claude Code shortcut list. */
function ShortcutsButton({ open, setOpen, hide }: { open: boolean; setOpen: (o: boolean) => void; hide: string }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number; maxHeight: number }>({ top: 0, right: 0, maxHeight: 400 });
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    setPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right), maxHeight: window.innerHeight - r.bottom - 20 });
  }, [open]);
  useLayer(open, () => setOpen(false));
  const desktop = inDesktopApp();
  return (
    <>
      <IconButton ref={btn} icon="keyboard" iconStyle="regular" label="Keyboard shortcuts" className={cx(termAction, hide)} aria-expanded={open} onClick={() => setOpen(!open)} />
      {open &&
        createPortal(
          <div className="fixed inset-0 z-[60]" onClick={() => setOpen(false)}>
            <div
              role="dialog"
              aria-label="Claude Code keyboard shortcuts"
              className="scroll-thin absolute w-[min(760px,calc(100vw-16px))] animate-pop overflow-y-auto rounded-xl border border-line-strong bg-surface-2 p-4 text-fg shadow-2xl"
              style={pos}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-1 flex items-center gap-2">
                <Icon name="keyboard" style="regular" className="text-accent" />
                <h3 className="flex-1 text-[15px] font-semibold">Claude Code shortcuts</h3>
                <IconButton icon="xmark" label="Close" className="-my-2 -mr-2 size-9" onClick={() => setOpen(false)} />
              </div>
              <p className="mb-3 text-[13px] text-muted">
                With the terminal focused, every key goes to Claude Code.
                {desktop ? " This desktop window passes them all." : <> In a browser tab, Ctrl+W, Ctrl+T and Ctrl+N stay with the browser (marked <span className="text-signal">*</span>); the desktop app passes them too.</>}
              </p>
              <div className="gap-x-8 sm:columns-2 [&>section]:mb-4 [&>section]:break-inside-avoid">
                {SHORTCUTS.map((g) => (
                  <section key={g.group}>
                    <h4 className="mb-1 text-[13px] font-semibold text-muted">{g.group}</h4>
                    <dl className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-[13px]">
                      {g.keys.map((k) => (
                        <div key={k.k} className="contents">
                          <dt className="font-mono text-[12px] leading-5 text-fg">
                            {k.k}
                            {k.web && !desktop && <span className="text-signal">*</span>}
                          </dt>
                          <dd className="text-muted">{k.d}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                ))}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

