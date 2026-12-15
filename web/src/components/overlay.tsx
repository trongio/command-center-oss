import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { IconName } from "../icon-names";
import { Button, Icon, IconButton, cx, type Variant } from "./ui";

// ---------- Back: one stack, so the phone's back button closes only what is on top ----------
type BackEntry = { marker: string; close: () => void };
const backStack: BackEntry[] = [];
/** history.back() calls made here on purpose (an overlay closed by its own button); their popstate closes nothing. */
let ownBacks = 0;
if (typeof window !== "undefined")
  window.addEventListener("popstate", () => {
    if (ownBacks > 0) return void ownBacks--;
    backStack.pop()?.close();
  });

/**
 * While an overlay is open it owns one history entry, so the phone's back button (and the
 * Android app's) closes the overlay instead of leaving the page. With several open, Back closes
 * the one on top and leaves the rest.
 */
export function useBackToClose(open: boolean, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const entry: BackEntry = { marker: Math.random().toString(36).slice(2), close: () => closeRef.current() };
    history.pushState({ ...(history.state ?? {}), cc: entry.marker }, "");
    backStack.push(entry);
    return () => {
      const i = backStack.indexOf(entry);
      // Already gone: Back closed it. Otherwise it was closed on the page, so its history entry goes too.
      if (i < 0) return;
      backStack.splice(i, 1);
      // The history entry on top should now belong to the overlay under this one, or to the page. When it
      // still carries an overlay's mark (this one's, or one that closed while another opened), step back over it.
      const under = backStack[backStack.length - 1]?.marker;
      if (history.state?.cc && history.state.cc !== under) (ownBacks++, history.back());
    };
  }, [open]);
}

// ---------- layers: one stack, so one Escape closes only what is on top ----------
/** `close` is what Escape does; a layer without it keeps Escape for itself (a terminal) and still shields what is under it. */
type Layer = { id: symbol; close?: () => void };
const layers: Layer[] = [];
const topLayer = () => layers[layers.length - 1];

/** Puts a layer on top of the stack. Returns what takes it off again. */
export function pushLayer(close?: () => void) {
  const layer: Layer = { id: Symbol(), close };
  layers.push(layer);
  return Object.assign(
    () => {
      const i = layers.indexOf(layer);
      if (i >= 0) layers.splice(i, 1);
    },
    { id: layer.id },
  );
}

// One listener for every layer, before anything else sees the key. Keys typed in a terminal are never touched.
if (typeof window !== "undefined")
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || e.defaultPrevented || !layers.length) return;
      if (e.target instanceof Element && e.target.closest(".xterm")) return;
      const top = topLayer();
      if (!top.close) return;
      e.preventDefault();
      e.stopPropagation();
      top.close();
    },
    true,
  );

/** Anything that Escape should close while it is open: a popover, a menu, a find bar, a tile made large. */
export function useLayer(open: boolean, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (open) return pushLayer(() => closeRef.current());
  }, [open]);
}

/** The last thing that had the keyboard outside every dialog and menu: what a dialog hands the keyboard back to. */
let lastOutside: HTMLElement | null = null;
if (typeof document !== "undefined")
  document.addEventListener("focusin", (e) => {
    if (e.target instanceof HTMLElement && !e.target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')) lastOutside = e.target;
  });

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
const focusablesIn = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null || x === document.activeElement);

/**
 * What every dialog shares: the keyboard starts inside it, Tab stays inside it, Escape closes the
 * one on top, and closing hands the keyboard back to whatever opened it.
 * `escape: false` leaves Escape alone (a terminal needs it); keys typed in a terminal are never touched.
 */
export function useDialog(ref: React.RefObject<HTMLElement | null>, open: boolean, onClose: () => void, opts: { escape?: boolean; initialFocus?: boolean } = {}) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const { escape = true, initialFocus = true } = opts;
  useEffect(() => {
    if (!open) return;
    // A field with autoFocus inside the dialog already has the keyboard by now, so it cannot be the opener.
    const now = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const opener = now && now !== document.body && !ref.current?.contains(now) ? now : lastOutside;
    const pop = pushLayer(escape ? () => closeRef.current() : undefined);
    const el = ref.current;
    if (el && initialFocus && !el.contains(document.activeElement)) {
      const all = focusablesIn(el);
      (el.querySelector<HTMLElement>("[data-autofocus]") ?? all.find((x) => !x.hasAttribute("data-dialog-close")) ?? all[0] ?? el).focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      if (topLayer()?.id !== pop.id || e.key !== "Tab" || !ref.current) return;
      if (e.target instanceof Element && e.target.closest(".xterm")) return;
      const all = focusablesIn(ref.current);
      if (!all.length) return void e.preventDefault();
      const first = all[0], last = all[all.length - 1];
      const at = document.activeElement;
      if (!ref.current.contains(at)) (e.preventDefault(), first.focus());
      else if (e.shiftKey && at === first) (e.preventDefault(), last.focus());
      else if (!e.shiftKey && at === last) (e.preventDefault(), first.focus());
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      pop();
      // Back to the opener, unless closing already put the keyboard somewhere on purpose.
      const back = () => {
        const at = document.activeElement;
        if (opener?.isConnected && (!at || at === document.body || !at.isConnected)) opener.focus({ preventScroll: true });
      };
      back();
      // Once more after the click that closed it has finished: a click on the backdrop moves the focus to the page.
      setTimeout(back, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, escape, initialFocus]);
}

// ---------- the visible viewport: what is left of the screen while a phone keyboard is up ----------
if (typeof window !== "undefined" && window.visualViewport) {
  const vv = window.visualViewport;
  const sync = () => {
    const root = document.documentElement;
    root.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
    root.style.setProperty("--vvt", `${Math.round(vv.offsetTop)}px`);
  };
  sync();
  vv.addEventListener("resize", sync);
  vv.addEventListener("scroll", sync);
}

/** Keeps the field being typed in on screen inside `ref`: when it takes the keyboard, and when the keyboard changes the room there is. */
export function useFieldInView(ref: React.RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const at = document.activeElement;
        if (at instanceof HTMLElement && el.contains(at) && at.matches("input:not([type=checkbox]):not([type=radio]), textarea, select")) at.scrollIntoView({ block: "center", behavior: "smooth" });
      }, 120);
    };
    el.addEventListener("focusin", show);
    window.visualViewport?.addEventListener("resize", show);
    return () => {
      clearTimeout(t);
      el.removeEventListener("focusin", show);
      window.visualViewport?.removeEventListener("resize", show);
    };
  }, [ref, open]);
}

/** Bottom sheet on phones, centred dialog from `sm` up. It fits the visible viewport, so a phone keyboard never covers its buttons. */
export function Sheet({ open, onClose, onEscape, title, icon, children, footer, wide }: { open: boolean; onClose: () => void; /** What Escape does instead of closing: a sheet on a later step goes back one step. */ onEscape?: () => void; title: ReactNode; icon?: IconName; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useBackToClose(open, onClose);
  useDialog(panel, open, onEscape ?? onClose);
  useFieldInView(panel, open);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-x-0 top-[var(--vvt,0px)] z-50 flex h-[var(--vvh,100dvh)] items-end justify-center sm:items-center sm:p-6">
      <div className="absolute inset-0 animate-fade bg-[var(--c-scrim)] backdrop-blur-[2px]" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          "relative flex max-h-[calc(var(--vvh,100dvh)*0.94)] w-full animate-sheet flex-col rounded-t-[22px] border border-line-strong bg-surface shadow-2xl outline-none sm:max-h-[calc(var(--vvh,100dvh)*0.86)] sm:rounded-2xl",
          wide ? "sm:max-w-4xl" : "sm:max-w-lg",
        )}
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line-strong sm:hidden" />
        <div className="flex shrink-0 items-center gap-3 px-5 pb-1 pt-2 sm:pt-4">
          {icon && <Icon name={icon} className="text-[16px] text-accent" />}
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-[17px] font-semibold">
            {title}
          </h2>
          <IconButton icon="xmark" label="Close" onClick={onClose} className="-mr-2" data-dialog-close />
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-2">{children}</div>
        {footer && (
          <div data-toast-clear className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ---------- overflow menu ----------
/** `hint`: one short line under the label, for a menu that says what each choice is for. */
export type MenuItem = { label: string; icon: IconName; onSelect: () => void; danger?: boolean; hidden?: boolean; hint?: string; /** A choice that is on or off: shown with a tick, said as checked. */ checked?: boolean };
/** A menu opened from a labelled button instead of an icon. */
export type MenuTrigger = { text: string; icon: IconName; variant?: Variant; size?: "sm" | "md" | "lg"; className?: string };

/**
 * A button that opens a list of actions. By default the button is an icon ("..."); `trigger` makes it
 * a labelled button. `align` says which edge of the button the list lines up with.
 */
export function Menu({ items, label = "More actions", className, icon = "ellipsis-vertical", iconStyle, badge, struck, trigger, align = "right" }: { items: MenuItem[]; label?: string; className?: string; icon?: IconName; iconStyle?: "solid" | "regular"; badge?: number; struck?: boolean; trigger?: MenuTrigger; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right?: number; left?: number }>({ right: 0 });
  const visible = items.filter((i) => !i.hidden);
  const hinted = visible.some((i) => i.hint);
  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) btn.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const side = align === "left" ? { left: Math.max(8, r.left) } : { right: Math.max(8, window.innerWidth - r.right) };
    const below = window.innerHeight - r.bottom;
    const rowH = hinted ? 64 : 48;
    setPos(below < 60 + visible.length * rowH ? { bottom: window.innerHeight - r.top + 4, ...side } : { top: r.bottom + 4, ...side });
  }, [open, visible.length, hinted, align]);
  // The menu sits on top of the layer stack while it is open, so Escape closes only the menu, and so does Back.
  useLayer(open, () => close());
  useBackToClose(open, () => close(false));
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus({ preventScroll: true });
  }, [open]);
  const onKey = (e: React.KeyboardEvent) => {
    const all = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => (e.preventDefault(), all[(i + all.length) % all.length]?.focus());
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at < 0 ? all.length - 1 : at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), close());
    else if (e.key === "Tab") (e.preventDefault(), close());
  };
  if (!visible.length) return null;
  return (
    <>
      {trigger ? (
        <Button ref={btn} variant={trigger.variant} size={trigger.size} icon={trigger.icon} onClick={(e) => (e.stopPropagation(), setOpen(true))} className={cx(trigger.className, className)} aria-haspopup="menu" aria-expanded={open}>
          {trigger.text}
        </Button>
      ) : (
        <IconButton ref={btn} icon={icon} iconStyle={iconStyle} badge={badge} struck={struck} label={label} onClick={(e) => (e.stopPropagation(), setOpen(true))} className={className} aria-haspopup="menu" aria-expanded={open} />
      )}
      {open &&
        createPortal(
          <div className="fixed inset-0 z-[60]" onClick={() => close(false)}>
            <div
              ref={menu}
              role="menu"
              aria-label={label}
              className={cx("absolute min-w-[200px] max-w-[calc(100vw-16px)] animate-pop overflow-hidden rounded-xl border border-line-strong bg-surface-2 py-1 shadow-2xl", hinted && "w-[320px]")}
              style={pos}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={onKey}
            >
              {visible.map((i) => (
                <button
                  key={i.label}
                  role={i.checked == null ? "menuitem" : "menuitemcheckbox"}
                  aria-checked={i.checked}
                  tabIndex={-1}
                  onClick={() => {
                    close();
                    i.onSelect();
                  }}
                  className={cx("flex min-h-11 w-full items-center gap-3 px-4 text-left text-[15px] hover:bg-raised focus-visible:bg-raised focus-visible:-outline-offset-2", i.hint && "py-2.5", i.danger ? "text-fail" : "text-fg")}
                >
                  <Icon name={i.checked ? "check" : i.icon} className={cx("w-4 shrink-0 text-[14px]", i.danger ? "text-fail" : i.checked ? "text-accent" : "text-muted", i.hint && "self-start pt-1")} />
                  {i.hint ? (
                    <span className="flex min-w-0 flex-col">
                      <span className="font-medium">{i.label}</span>
                      <span className="text-[13px] leading-snug text-muted">{i.hint}</span>
                    </span>
                  ) : (
                    i.label
                  )}
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

// ---------- toasts and confirm ----------
/** A button on a toast (Undo, Open it here). The toast stays for `ms`, then `onExpire` runs if it was not pressed. */
export type ToastAction = { label: string; run: () => void; ms?: number; onExpire?: () => void };
type Toast = { id: number; msg: string; bad?: boolean; detail?: string; action?: ToastAction };
type Confirm = { title: string; body?: ReactNode; action: string; danger?: boolean; resolve: (ok: boolean) => void };

const Ctx = createContext<{ toast: (msg: string, bad?: boolean, detail?: string, action?: ToastAction) => void; confirm: (c: Omit<Confirm, "resolve">) => Promise<boolean> }>({
  toast: () => {},
  confirm: async () => false,
});

export const useUi = () => useContext(Ctx);

export function UiProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [confirmState, setConfirm] = useState<Confirm | null>(null);
  const seq = useRef(0);
  /** What is showing right now, readable without waiting for a render (two toasts can be asked for in one tick). */
  const shownRef = useRef<Toast[]>([]);
  const timers = useRef(new Map<number, { h: ReturnType<typeof setTimeout>; onExpire?: () => void }>());
  /** Takes a toast down. `expire` runs what it was holding back (an answer waiting out its Undo). */
  const drop = useCallback((id: number, expire: boolean) => {
    const t = timers.current.get(id);
    if (!t) return;
    clearTimeout(t.h);
    timers.current.delete(id);
    if (expire) t.onExpire?.();
    shownRef.current = shownRef.current.filter((x) => x.id !== id);
    setToasts(shownRef.current);
  }, []);
  const toast = useCallback(
    (msg: string, bad = false, detail?: string, action?: ToastAction) => {
      const ms = action?.ms ?? (bad ? 6000 : 2600);
      // The same thing said twice is one toast: it just stays a little longer.
      const same = !action && shownRef.current.find((x) => !x.action && x.msg === msg && x.detail === detail && !!x.bad === bad);
      const held = same && timers.current.get(same.id);
      if (same && held) {
        clearTimeout(held.h);
        held.h = setTimeout(() => drop(same.id, true), ms);
        return;
      }
      const id = ++seq.current;
      // Two at most: a third pushes the oldest out (and lets it finish what it was holding).
      shownRef.current.slice(0, -1).forEach((x) => setTimeout(() => drop(x.id, true), 0));
      shownRef.current = [...shownRef.current.slice(-1), { id, msg, bad, detail, action }];
      setToasts(shownRef.current);
      timers.current.set(id, { h: setTimeout(() => drop(id, true), ms), onExpire: action?.onExpire });
    },
    [drop],
  );
  const confirm = useCallback((c: Omit<Confirm, "resolve">) => new Promise<boolean>((resolve) => setConfirm({ ...c, resolve })), []);
  // Where toasts go. A phone: just above whatever is pinned to the foot of the screen (the tab bar, the key bar and
  // message field of a terminal, the buttons of a sheet), so they never sit on the header's buttons. A wider
  // screen: the bottom right corner, clear of every toolbar.
  const [lift, setLift] = useState(0);
  const any = toasts.length > 0;
  useLayoutEffect(() => {
    if (!any) return;
    const place = () => {
      const vv = window.visualViewport;
      const foot = (vv?.offsetTop ?? 0) + (vv?.height ?? window.innerHeight);
      let top = foot;
      for (const el of document.querySelectorAll<HTMLElement>("[data-toast-clear]")) {
        const r = el.getBoundingClientRect();
        // Only what is on screen in the lower half counts: a bar at the foot, not a block further up the page.
        if (r.height > 0 && r.bottom > foot - 4 - 200 && r.top > foot / 2 && r.top < top) top = r.top;
      }
      setLift(Math.round(window.innerHeight - top));
    };
    place();
    const t = setTimeout(place, 120);
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
    };
  }, [any]);
  const settle = (ok: boolean) => {
    confirmState?.resolve(ok);
    setConfirm(null);
  };
  return (
    <Ctx.Provider value={{ toast, confirm }}>
      {children}
      <Sheet
        open={!!confirmState}
        onClose={() => settle(false)}
        title={confirmState?.title}
        footer={
          <>
            <Button variant="ghost" className="flex-1 sm:flex-none" data-autofocus={confirmState?.danger ? true : undefined} onClick={() => settle(false)}>
              Cancel
            </Button>
            <div className="hidden flex-1 sm:block" />
            <Button variant={confirmState?.danger ? "danger" : "primary"} className="flex-1 sm:flex-none" data-autofocus={confirmState?.danger ? undefined : true} onClick={() => settle(true)}>
              {confirmState?.action}
            </Button>
          </>
        }
      >
        <div className="text-[15px] text-muted">{confirmState?.body}</div>
      </Sheet>
      {createPortal(
        <div
          // On a phone only the newest shows, so the stack never grows up over the page's own buttons; one holding an Undo always stays.
          className="toasts pointer-events-none fixed z-[70] flex flex-col gap-2 max-lg:inset-x-0 max-lg:items-center max-lg:px-4 lg:right-5 lg:w-[min(28rem,calc(100vw-40px))] lg:items-end max-lg:[&>*:not(:last-child):not([data-held])]:hidden"
          style={{ "--toast-lift": `${lift}px` } as React.CSSProperties}
          role="status"
          aria-live="polite"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className={cx(
                "pointer-events-auto flex w-full max-w-md animate-toast items-center gap-3 rounded-xl border px-4 py-2.5 shadow-2xl",
                t.bad ? "border-fail/40 bg-[color-mix(in_oklab,var(--c-fail-soft)_92%,black)] text-fg light:bg-fail-soft" : "border-line-strong bg-raised text-fg",
              )}
              data-held={t.action ? "" : undefined}
              onClick={() => drop(t.id, true)}
            >
              <Icon name={t.bad ? "triangle-exclamation" : "circle-check"} className={cx("text-[15px]", t.bad ? "text-fail" : "text-done")} />
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-medium">{t.msg}</div>
                {t.detail && <div className="mt-0.5 line-clamp-3 break-words font-mono text-xs text-muted">{t.detail}</div>}
              </div>
              {t.action && (
                <button
                  className="-my-1 -mr-1.5 inline-flex min-h-11 shrink-0 items-center rounded-lg px-3 text-[15px] font-semibold text-accent hover:bg-surface-2"
                  onClick={(e) => {
                    e.stopPropagation();
                    drop(t.id, false);
                    t.action!.run();
                  }}
                >
                  {t.action.label}
                </button>
              )}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </Ctx.Provider>
  );
}
