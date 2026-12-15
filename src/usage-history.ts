import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Usage } from "./claude";
import { CONFIG_DIR } from "./config";
import { moveInto } from "./platform";

// When each usage limit runs out at the current pace. `usage-limits.tsv` holds only the latest
// percentages, so this keeps a short history of them in `<config dir>/usage-history.json`:
// account ids, percentages and times, nothing else. All times here are epoch seconds.

/** One reading: when the status line wrote it, the percentage used, and when the limit resets. */
export type Sample = { t: number; v: number; r: number | null };

/**
 * `lasts`: the reset comes first. `runsOut`: it is used up before the reset, at about `at` (rounded).
 * `out`: used up now. `unknown`: not enough readings yet. No forecast at all is null: there is no such
 * limit, no reset time to compare with, or the numbers are old.
 */
export type Forecast = { kind: "lasts" } | { kind: "runsOut"; at: number } | { kind: "out" } | { kind: "unknown" };

type LimitId = "fiveHour" | "sevenDay";
const MIN = 60, HOUR = 3600;

/**
 * window: how far back the pace looks. span: the least time it must cover. old: numbers not updated for
 * this long get no forecast. beat: how often an unchanged percentage is noted again. keep: how long readings stay.
 */
const RULES: Record<LimitId, { window: number; span: number; old: number; beat: number; keep: number }> = {
  fiveHour: { window: HOUR, span: 15 * MIN, old: 15 * MIN, beat: 5 * MIN, keep: 2 * HOUR },
  sevenDay: { window: 24 * HOUR, span: 6 * HOUR, old: HOUR, beat: 30 * MIN, keep: 36 * HOUR },
};
/** Percentages are often whole numbers, so a rise of one point can be rounding. */
const MIN_RISE = 2;
/** Reset times closer together than this are the same reset. */
const SAME_RESET = 10 * MIN;
/** A lower percentage counts as a reset once it has lasted this long (see `sinceReset`). */
const SETTLE = 15 * MIN;
const MAX_SAMPLES = 600;

/**
 * The readings since the last reset. A later reset time starts over at once. A percentage that drops, or an
 * earlier reset time, is either a reset or an idle session's status line writing the older numbers it still
 * holds: those go in `back`, and become the new start only if nothing higher came for SETTLE.
 */
function sinceReset(samples: Sample[]): { run: Sample[]; back: Sample[] } {
  let run: Sample[] = [], back: Sample[] = [];
  for (const s of samples) {
    const last = run.at(-1);
    const moved = last?.r != null && s.r != null ? s.r - last.r : 0;
    if (!last || moved > SAME_RESET) [run, back] = [[s], []];
    else if (s.v >= last.v && moved >= -SAME_RESET) run.push(s), (back = []);
    else {
      back.push(s);
      if (s.t - back[0].t >= SETTLE) [run, back] = [back, []];
    }
  }
  return { run, back };
}

/**
 * The pace is how much the percentage rose over the last hour (5-hour limit) or the last 24 hours (weekly
 * limit), divided by that time; the limit runs out when the rest is used at that pace.
 * Pure: `samples` oldest first, `cur` the newest reading, `now` the clock.
 */
export function forecast(limit: LimitId, samples: Sample[], cur: Sample, now: number): Forecast | null {
  const { window, span: minSpan, old } = RULES[limit];
  if (cur.r == null || cur.r <= now) return null;
  if (cur.v >= 99.5) return { kind: "out" };
  if (now - cur.t > old) return null;

  const { run, back } = sinceReset([...samples.filter((s) => s.t < cur.t), cur]);
  const end = run[run.length - 1];
  // The newest reading is far below the rest: a reset, or old numbers. The next minutes tell.
  if (back.length && end.v - cur.v > 5) return { kind: "unknown" };
  const start = run.find((s) => s.t >= end.t - window)!;
  const span = end.t - start.t;
  if (span < minSpan) return { kind: "unknown" };

  const rise = end.v - start.v;
  const outAt = (points: number) => end.t + ((100 - end.v) / points) * span;
  if (rise < 1) return { kind: "lasts" };
  // Too small a rise to tell from rounding: it only counts when even the larger pace would last.
  if (rise < MIN_RISE) return outAt(MIN_RISE) >= cur.r ? { kind: "lasts" } : { kind: "unknown" };
  // Rounded, because an estimate is no finer than that and every change is sent to every open page.
  const raw = outAt(rise);
  const step = raw - end.t < 6 * HOUR ? 10 * MIN : HOUR;
  const at = Math.round(raw / step) * step;
  return at >= cur.r ? { kind: "lasts" } : { kind: "runsOut", at };
}

// ---------- the history file ----------

type History = Map<string, Record<LimitId, Sample[]>>;
type Store = { history: History; savedAt: number; dirty: boolean };
const SAVE_EVERY = MIN;

export const usageHistoryFile = () => join(CONFIG_DIR, "usage-history.json");
const stores = new Map<string, Store>();

const isSample = (s: any): s is Sample => Number.isFinite(s?.t) && Number.isFinite(s?.v) && (s.r === null || Number.isFinite(s.r));
const samplesOf = (x: unknown): Sample[] => (Array.isArray(x) ? x.filter(isSample).map(({ t, v, r }) => ({ t, v, r })).sort((a, b) => a.t - b.t).slice(-MAX_SAMPLES) : []);

/** A missing or damaged file is an empty history: it fills again by itself. */
function load(file: string): Store {
  const hit = stores.get(file);
  if (hit) return hit;
  const history: History = new Map();
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    for (const [id, x] of Object.entries<any>(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {})) history.set(id, { fiveHour: samplesOf(x?.fiveHour), sevenDay: samplesOf(x?.sevenDay) });
  } catch {}
  const s = { history, savedAt: 0, dirty: false };
  stores.set(file, s);
  return s;
}

/** Adds a reading when it says something new: at most one a minute, or one per `beat` while nothing changes. */
function note(limit: LimitId, list: Sample[], cur: Sample, now: number): Sample[] {
  const { beat, keep } = RULES[limit];
  // Readings from the future are left from a clock that was wrong.
  const kept = list.filter((s) => s.t >= now - keep && s.t <= now + MIN);
  const last = kept.at(-1);
  const same = last && last.v === cur.v && Math.abs((last.r ?? 0) - (cur.r ?? 0)) < SAME_RESET;
  if (last && cur.t - last.t < (same ? beat : MIN)) return kept;
  return [...kept, cur].slice(-MAX_SAMPLES);
}

/** The usage of every account with its forecasts, after noting the new readings. */
export function withForecasts(usage: Usage[], now = Date.now() / 1000, file = usageHistoryFile()): Usage[] {
  const store = load(file);
  const out = usage.map((u) => {
    const lists = store.history.get(u.account) ?? { fiveHour: [], sevenDay: [] };
    const one = (limit: LimitId, v: number | null, r: number | null) => {
      if (v == null || u.updatedAt == null || u.updatedAt > now + MIN) return null;
      const cur = { t: u.updatedAt, v, r };
      // After its reset time the 0% is worked out, not reported, and old numbers say nothing new.
      if ((r == null || r > now) && now - cur.t < RULES[limit].keep) {
        const next = note(limit, lists[limit], cur, now);
        if (next.at(-1) !== lists[limit].at(-1)) store.dirty = true;
        lists[limit] = next;
      }
      return forecast(limit, lists[limit], cur, now);
    };
    const next = { ...u, fiveHourForecast: one("fiveHour", u.fiveHour, u.fiveHourResetsAt), sevenDayForecast: one("sevenDay", u.sevenDay, u.sevenDayResetsAt) };
    store.history.set(u.account, lists);
    return next;
  });
  if (store.dirty && Math.abs(now - store.savedAt) >= SAVE_EVERY) save(file, store, usage.map((u) => u.account), now);
  return out;
}

function save(file: string, store: Store, accounts: string[], now: number) {
  // Set first, so a disk that refuses is tried again in a minute and not on every refresh.
  store.savedAt = now;
  for (const id of store.history.keys()) if (!accounts.includes(id)) store.history.delete(id);
  try {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(store.history)) + "\n", { mode: 0o600 });
    moveInto(tmp, file);
    store.dirty = false;
  } catch (e) {
    console.error("usage history not saved", e);
  }
}
