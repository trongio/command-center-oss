import { useEffect, useState } from "react";

export type Tab = "chat" | "sessions" | "terminals" | "chats" | "tasks" | "settings";
export type Route =
  /** `bare`: nothing in the URL, so the layout picks its own first screen. */
  | { kind: "tab"; tab: Tab; bare?: boolean }
  | { kind: "wall" }
  | { kind: "term"; acct: string; id: string };

const TABS: Tab[] = ["chat", "sessions", "terminals", "chats", "tasks", "settings"];

/**
 * Hash routes: #/sessions (the projects; the default on wide screens), #/chat (the main chat; the default on phones),
 * #/terminals (every terminal in a grid), #/chats, #/tasks, #/settings, and two full-window views
 * meant for a second monitor: #/wall (needs you and usage) and #/term/<account>/<session id>.
 * The older #settings form still works, and so does #/hosts: the Claude app switches it held are in Settings now.
 */
export function parse(hash: string): Route {
  const h = hash.replace(/^#\/?/, "");
  const parts = h.split("/").map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return "";
    }
  });
  if (parts[0] === "wall") return { kind: "wall" };
  if (parts[0] === "term" && parts[1] && parts[2]) return { kind: "term", acct: parts[1], id: parts[2] };
  const first = parts[0].split("?")[0];
  const tab = (first === "hosts" ? "settings" : first) as Tab;
  return { kind: "tab", tab: TABS.includes(tab) ? tab : "sessions", bare: !h };
}

export const hrefFor = (r: Route) =>
  r.kind === "wall" ? "#/wall" : r.kind === "term" ? `#/term/${encodeURIComponent(r.acct)}/${encodeURIComponent(r.id)}` : `#/${r.tab}`;

export function useRoute() {
  const [route, setRoute] = useState(() => parse(location.hash));
  useEffect(() => {
    const on = () => setRoute(parse(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export const go = (r: Route) => {
  location.hash = hrefFor(r);
};

/** Opens a view in its own window, sized for a side monitor. Reuses the window per view. */
export function popOut(r: Route) {
  const url = `${location.origin}${location.pathname}${hrefFor(r)}`;
  // The term window name is what lib/windows.ts looks for; keep the two in step.
  const name = r.kind === "term" ? `cc-term-${r.acct}-${r.id}` : r.kind === "tab" ? `cc-${r.tab}` : "cc-wall";
  const size = r.kind === "wall" ? "width=1080,height=1500" : r.kind === "tab" ? "width=1920,height=1080" : "width=1200,height=800";
  const w = window.open(url, name, `popup,${size}`);
  w?.focus();
}
