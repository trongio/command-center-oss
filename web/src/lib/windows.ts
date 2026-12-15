import { useSyncExternalStore } from "react";

/**
 * Which sessions have a terminal open in a window of their own. The pop-out windows say so on a
 * BroadcastChannel, so the main page can point at the window instead of opening a second copy,
 * and can offer the terminal back when the window closes.
 */
type Msg = { t: "here" | "gone" | "who" | "focus" | "dock"; key?: string };

const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("cc-windows");
const open = new Set<string>();
let snapshot = "";
const listeners = new Set<() => void>();
const closedListeners = new Set<(key: string) => void>();
const dockListeners = new Set<(key: string) => void>();
/** Set in a pop-out window: the session it shows. */
let mine: string | null = null;

const changed = () => {
  snapshot = [...open].sort().join("|");
  listeners.forEach((l) => l());
};

channel?.addEventListener("message", (e: MessageEvent<Msg>) => {
  const m = e.data;
  if (!m || typeof m !== "object") return;
  if (m.t === "who" && mine) channel.postMessage({ t: "here", key: mine } satisfies Msg);
  else if (m.t === "focus" && mine && m.key === mine) window.focus();
  else if (m.t === "dock" && m.key && !mine) dockListeners.forEach((l) => l(m.key!));
  else if (m.t === "here" && m.key && !open.has(m.key)) (open.add(m.key), changed());
  else if (m.t === "gone" && m.key && open.delete(m.key)) (changed(), closedListeners.forEach((l) => l(m.key!)));
});
channel?.postMessage({ t: "who" } satisfies Msg);

export const windowName = (acct: string, id: string) => `cc-term-${acct}-${id}`;
/** True in a window that was opened as a pop-out (router.popOut names it). */
export const isPopOut = () => typeof window !== "undefined" && window.name.startsWith("cc-term-");

/** Called by a pop-out window while it shows a session. Returns the cleanup. */
export function announceWindow(key: string) {
  mine = key;
  channel?.postMessage({ t: "here", key } satisfies Msg);
  const bye = () => channel?.postMessage({ t: "gone", key } satisfies Msg);
  window.addEventListener("pagehide", bye);
  return () => {
    window.removeEventListener("pagehide", bye);
    bye();
    mine = null;
  };
}

/** The sessions ("account:id") open in another window. */
export function useOpenWindows() {
  const s = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => snapshot,
  );
  return new Set(s ? s.split("|") : []);
}

export const inOtherWindow = (acct: string, id: string) => open.has(`${acct}:${id}`);

/** Brings a session's own window to the front. False when it has none. */
export function focusWindow(acct: string, id: string) {
  if (!open.has(`${acct}:${id}`)) return false;
  channel?.postMessage({ t: "focus", key: `${acct}:${id}` } satisfies Msg);
  try {
    // An empty URL reuses the named window without reloading it.
    window.open("", windowName(acct, id))?.focus();
  } catch {}
  return true;
}

/** Runs `cb` when a pop-out window closes. Returns the cleanup. */
export function onWindowClosed(cb: (key: string) => void) {
  closedListeners.add(cb);
  return () => void closedListeners.delete(cb);
}

/** Called in a pop-out window that is about to close: asks the main page to show its terminal again. */
export const askToDock = (key: string) => channel?.postMessage({ t: "dock", key } satisfies Msg);

/** Runs `cb` when a pop-out window asks to be put back on the main page. Returns the cleanup. */
export function onDockAsked(cb: (key: string) => void) {
  dockListeners.add(cb);
  return () => void dockListeners.delete(cb);
}

type ShellMsg = { t: "cc-shell"; repo: string; cmd?: string };

/**
 * Called in a terminal's own window: asks the page that opened it to run a shell, so this window keeps
 * showing its session. False when there is no such page to ask.
 */
export function askForShell(repo: string, cmd?: string) {
  const main = isPopOut() ? (window.opener as Window | null) : null;
  if (!main || main.closed) return false;
  try {
    main.postMessage({ t: "cc-shell", repo, cmd } satisfies ShellMsg, location.origin);
    main.focus();
    return true;
  } catch {
    return false;
  }
}

/** Runs `cb` when one of this page's terminal windows asks for a shell. Returns the cleanup. */
export function onShellAsked(cb: (repo: string, cmd?: string) => void) {
  const on = (e: MessageEvent) => {
    if (e.origin !== location.origin || isPopOut()) return;
    const m = e.data as Partial<ShellMsg> | null;
    if (!m || m.t !== "cc-shell" || typeof m.repo !== "string" || (m.cmd !== undefined && typeof m.cmd !== "string")) return;
    cb(m.repo, m.cmd);
  };
  window.addEventListener("message", on);
  return () => window.removeEventListener("message", on);
}
