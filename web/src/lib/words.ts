import type { Preview, Session } from "../../../src/types";
import { ago, phaseOf, sentence } from "./format";
import { askedInText, headline, promptOf } from "./preview";

export type Words = { tone: "needs" | "working" | "done" | "failed" | "quiet"; lead: string; rest?: string };

/** Compact age in words: "5 min", "3 h", "2 days". */
export function agoWords(ms: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "a moment";
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86400);
  return `${d} day${d === 1 ? "" : "s"}`;
}

/** Strips the spinner glyph and the timing hints from a "✻ Doing something… (12s · esc to interrupt)" row. */
const tidy = (line: string) =>
  line
    .replace(/^[^\p{L}\p{N}"'`(\[]+/u, "")
    .replace(/\s*\((?:[^()]*·)?\s*esc to interrupt[^()]*\)\s*$/i, "")
    .replace(/[….]+$/, "")
    .trim();

/** What a session is doing, in plain words, from its state and (when there is one) its preview. */
export function statusWords(s: Session, p: Preview | undefined, now = Date.now()): Words {
  const phase = phaseOf(s);
  if (s.kind === "interactive") {
    if (phase === "needs") return { tone: "needs", lead: "Waiting for you", rest: "in a terminal window on this PC" };
    return { tone: "quiet", lead: s.status === "busy" ? "Working in a terminal window on this PC" : "In a terminal window on this PC" };
  }
  if (phase === "needs") {
    const q = p ? (promptOf(p.lines)?.question ?? askedInText(p.lines) ?? undefined) : undefined;
    return { tone: "needs", lead: "Waiting for you", rest: q ?? (s.waitingFor ? sentence(s.waitingFor) : undefined) };
  }
  if (phase === "working") return { tone: "working", lead: "Working", rest: (p && tidy(headline(p.lines))) || undefined };
  if (phase === "failed") return { tone: "failed", lead: "Failed" };
  if (phase === "stopped") return { tone: "quiet", lead: "Stopped" };
  const at = s.line?.updatedAt ?? p?.at;
  if (phase === "done") return { tone: "done", lead: at ? `Finished ${agoWords(at, now)} ago` : "Finished", rest: s.pid ? "Open it to keep going" : undefined };
  // A background session nobody has typed in yet, or one waiting between messages.
  return { tone: "quiet", lead: s.state === "blocked" || !at ? "Ready for your first message" : `Idle for ${ago(at, now)}` };
}

export const TERMINAL_WINDOW_HELP = "Started by running claude in a terminal window, so you can only type into it there. Continue here opens a copy of the conversation in Command Center.";
