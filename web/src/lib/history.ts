import type { Conv } from "../../../src/history";

export type { Conv, Listing, Msg, TranscriptPage } from "../../../src/history";

export type Group = { label: "Today" | "This week" | "Older"; items: Conv[] };

/** Conversations under Today, This week (the six days before today) and Older, in the order they came. */
export function groupByAge(items: Conv[], now = Date.now()): Group[] {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const today = midnight.getTime();
  const week = today - 6 * 86400_000;
  const groups: Group[] = [
    { label: "Today", items: [] },
    { label: "This week", items: [] },
    { label: "Older", items: [] },
  ];
  for (const c of items) groups[c.lastAt >= today ? 0 : c.lastAt >= week ? 1 : 2].items.push(c);
  return groups.filter((g) => g.items.length);
}

/** A file size in words: "640 KB", "2.9 MB", "1.4 GB". */
export function sizeWords(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

export const countWords = (c: Pick<Conv, "messages" | "approx">) => `${c.approx ? "about " : ""}${c.messages.toLocaleString("en")} message${c.messages === 1 ? "" : "s"}`;

/** When something happened, for a row: the time today, the weekday this week, the date before that. */
export function whenWords(at: number, now = Date.now()): string {
  const d = new Date(at);
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  if (at >= midnight.getTime()) return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (at >= midnight.getTime() - 6 * 86400_000) return d.toLocaleDateString(undefined, { weekday: "long" });
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}

const EVENT = "cc:history";
export type HistoryAsk = { repo?: string; read?: { account: string; id: string } };
/** Opens the history of one project (or of everything) from anywhere. */
export const openHistory = (ask: HistoryAsk = {}) => window.dispatchEvent(new CustomEvent<HistoryAsk>(EVENT, { detail: ask }));
export const onHistoryAsked = (fn: (ask: HistoryAsk) => void) => {
  const on = (e: Event) => fn((e as CustomEvent<HistoryAsk>).detail ?? {});
  window.addEventListener(EVENT, on);
  return () => window.removeEventListener(EVENT, on);
};

const FOLDER_EVENT = "cc:folder-terminal";
/** Opens "New terminal in a folder", at a folder when one is given. */
export const openFolderTerminal = (path?: string) => window.dispatchEvent(new CustomEvent<string | undefined>(FOLDER_EVENT, { detail: path }));
export const onFolderTerminalAsked = (fn: (path?: string) => void) => {
  const on = (e: Event) => fn((e as CustomEvent<string | undefined>).detail);
  window.addEventListener(FOLDER_EVENT, on);
  return () => window.removeEventListener(FOLDER_EVENT, on);
};
