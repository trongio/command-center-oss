import type { Forecast, Usage } from "../../../src/types";

// Which usage limits an account has, in one place, so every card, pill and menu agrees. An account
// whose status line reports no percentage for a limit does not have that limit: it is left out,
// never shown as an empty meter. No number at all is something else: nothing was reported yet.

export type Limit = { id: "fiveHour" | "sevenDay"; label: string; used: number; resetsAt: number | null; forecast: Forecast | null };

/** The limits this account has, the shorter one first. Empty: no data from this account yet. */
export function limitsOf(u: Usage): Limit[] {
  const all = [
    { id: "fiveHour" as const, label: "Next 5 hours", used: u.fiveHour, resetsAt: u.fiveHourResetsAt, forecast: u.fiveHourForecast ?? null },
    { id: "sevenDay" as const, label: "This week", used: u.sevenDay, resetsAt: u.sevenDayResetsAt, forecast: u.sevenDayForecast ?? null },
  ];
  return all.filter((l): l is Limit => l.used != null);
}

/** Older than this, the numbers are marked: they only move while a session of the account draws its status line. */
export const USAGE_OLD_MS = 60 * 60_000;

/** True when there are numbers, but from a while ago. `updatedAt` is in seconds. */
export const usageOld = (u: Usage, now = Date.now()) => limitsOf(u).length > 0 && (u.updatedAt == null || now - u.updatedAt * 1000 > USAGE_OLD_MS);

/** One line for a place with room for one limit: the week, or the 5 hours when the account has no weekly limit. */
export function usedWords(u: Usage | undefined): string {
  if (u?.sevenDay != null) return `${Math.round(u.sevenDay)}% of week used`;
  if (u?.fiveHour != null) return `${Math.round(u.fiveHour)}% of 5 hours used`;
  return "No usage data yet";
}

// ---------- when a limit runs out ----------

/** "14:00", "tomorrow 14:00" or "Thu 14:00". Days are counted on the calendar, so a clock change does not shift them. */
function clockWords(at: number, now: number, about: string, timeZone?: string): string {
  const day = (ms: number) => Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms));
  const days = Math.round((day(at * 1000) - day(now)) / 86400_000);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(at * 1000);
  const name = days <= 0 ? "" : days === 1 ? "tomorrow " : `${new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short" }).format(at * 1000)} `;
  return `${name}${about}${time}`;
}

const soon = (at: number, now: number) => at * 1000 - now < 5 * 60_000;

/** The forecast of one limit as a line of its own, worded as an estimate, or null when there is none. */
export function forecastWords(f: Forecast | null, now = Date.now(), timeZone?: string): string | null {
  if (!f) return null;
  if (f.kind === "out") return "Used up until the reset";
  if (f.kind === "unknown") return "Not enough data yet to say when it runs out";
  if (f.kind === "lasts") return "Lasts until the reset at this pace";
  return soon(f.at, now) ? "Could run out any minute" : `Runs out ${clockWords(f.at, now, "about ", timeZone)}`;
}

/** The limit to warn about where there is room for a few words: the one that runs out first, or null when all last. */
export function firstOut(u: Usage, now = Date.now(), timeZone?: string): { id: Limit["id"]; words: string } | null {
  const out = limitsOf(u).flatMap(({ id, forecast: f }) => (f?.kind === "out" ? [{ id, at: 0 }] : f?.kind === "runsOut" ? [{ id, at: f.at }] : []));
  const first = out.sort((a, b) => a.at - b.at)[0];
  if (!first) return null;
  return { id: first.id, words: first.at === 0 ? "used up" : soon(first.at, now) ? "may run out any minute" : `runs out ${clockWords(first.at, now, "~", timeZone)}` };
}

/** Every limit with its forecast, for a tooltip. */
export const usageSentence = (u: Usage, now = Date.now(), timeZone?: string) =>
  limitsOf(u)
    .flatMap((l) => [`${l.label}: ${Math.round(l.used)}% used`, forecastWords(l.forecast, now, timeZone)])
    .filter(Boolean)
    .join(". ") || "No usage data yet";
