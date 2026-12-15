import type { Account, Repo, Session, State } from "../../../src/types";

/** Compact age: 42s, 7m, 3h, 2d. */
export function ago(ms: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/** Time until an epoch-seconds instant: "2h 14m", "3d 4h", or null when unknown. */
export function until(epochSec: number | null, now = Date.now()) {
  if (!epochSec) return null;
  const s = Math.round(epochSec - now / 1000);
  if (s <= 0) return "now";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(1, m)}m`;
}

/** The last part of a path, whichever slash it is written with. */
export const lastPart = (path: string) => path.split(/^[A-Za-z]:[\\/]/.test(path) ? /[\\/]/ : "/").filter(Boolean).at(-1) ?? path;

/** For comparing: a Windows path with one kind of slash and no capitals, any other as it is. */
export const plainPath = (path: string) => (/^[A-Za-z]:[\\/]/.test(path) ? path.replace(/\\/g, "/").toLowerCase() : path);

export function repoOf(s: { cwd?: string }, repos: Repo[]) {
  const cwd = s.cwd ?? "";
  const here = plainPath(cwd);
  // The chats folder is usually a home folder: only sessions started right in it belong to it.
  const r = repos.filter((r) => here === plainPath(r.path) || (!r.chat && here.startsWith(`${plainPath(r.path)}/`))).sort((a, b) => b.path.length - a.path.length)[0];
  return r?.name ?? lastPart(cwd);
}

export type Phase = "needs" | "working" | "idle" | "done" | "failed" | "stopped";

export function phaseOf(s: Session): Phase {
  if (s.needsYou) return "needs";
  if (s.state === "failed") return "failed";
  if (s.state === "done") return "done";
  if (s.state === "stopped") return "stopped";
  if (s.state === "working" || s.status === "busy") return "working";
  return "idle";
}

export const phaseLabel: Record<Phase, string> = {
  needs: "Waiting for you",
  working: "Working",
  idle: "Ready",
  done: "Finished",
  failed: "Failed",
  stopped: "Stopped",
};

/** "permission prompt" -> "Permission prompt". */
export const sentence = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export const sessionKey = (s: Session) => `${s.account}:${s.id ?? s.sessionId ?? s.name ?? s.pid ?? s.cwd}`;
export const sessionTitle = (s: Session) => s.title ?? s.name ?? s.id ?? "session";

/** True for a chat: a session started in the chats folder (never the main chat). */
export const isChat = (st: State, s: Session) => !!st.chats?.repo && st.repos.some((r) => r.chat && plainPath(r.path) === plainPath(s.cwd)) && !isMainChat(st, s);
/** Offered a Stop: it runs, it can be named to the server, and it is not the main chat. */
export const canStop = (st: State, s: Session) => !!s.pid && (s.kind === "interactive" ? !!s.sessionId : canAttach(s)) && !isMainChat(st, s);
export const isMainChat = (st: State, s: Session) => !!st.conductor?.id && s.id === st.conductor.id && s.account === st.conductor.account;
/** The repos that are code projects: everything but the chats folder. */
export const projectsOf = (st: State) => st.repos.filter((r) => !r.chat);
export const canAttach = (s: Session) => s.kind === "background" && !!s.id;

export const accountOf = (st: State, id: string): Account | undefined => st.accounts.find((a) => a.id === id);
export const accountColor = (st: State, id: string) => accountOf(st, id)?.color ?? "#8f9bb0";
