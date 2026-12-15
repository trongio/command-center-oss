import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Usage } from "./claude";
import { type Sample, forecast, withForecasts } from "./usage-history";

const NOW = 1_800_000_000; // a whole 10 minutes and a whole hour
const M = 60, H = 3600, D = 24 * H;

/** Readings every `every` seconds from `from` ago until now, with the percentage given by seconds ago. */
const line = (from: number, every: number, v: (ago: number) => number, r: number | null): Sample[] => {
  const out: Sample[] = [];
  for (let ago = from; ago >= 0; ago -= every) out.push({ t: NOW - ago, v: v(ago), r });
  return out;
};
const five = (s: Sample[], now = NOW) => forecast("fiveHour", s.slice(0, -1), s[s.length - 1], now);
const week = (s: Sample[], now = NOW) => forecast("sevenDay", s.slice(0, -1), s[s.length - 1], now);

describe("pace", () => {
  test("a steady pace that ends before the reset", () => {
    // 20 points an hour, 40 left: two hours, with three to the reset.
    expect(five(line(H, 5 * M, (ago) => 60 - (20 * ago) / H, NOW + 3 * H))).toEqual({ kind: "runsOut", at: NOW + 2 * H });
  });
  test("the same pace lasts when the reset comes first", () => {
    expect(five(line(H, 5 * M, (ago) => 60 - (20 * ago) / H, NOW + 1.5 * H))).toEqual({ kind: "lasts" });
  });
  test("weekly: the last 24 hours, rounded to the hour", () => {
    expect(week(line(30 * H, 30 * M, (ago) => 70 - (15 * ago) / D, NOW + 3 * D))).toEqual({ kind: "runsOut", at: NOW + 2 * D });
    expect(week(line(30 * H, 30 * M, (ago) => 70 - (15 * ago) / D, NOW + 1.9 * D))).toEqual({ kind: "lasts" });
  });
  test("acceleration: the last hour counts, not the average since the window began", () => {
    // 2 points an hour before, 30 in the last one. The average would last, the pace now does not.
    const r = NOW + 2.5 * H;
    const s = line(2.5 * H, 5 * M, (ago) => (ago >= H ? 13 - (2 * (ago - H)) / H : 43 - (30 * ago) / H), r);
    expect(five(s)).toEqual({ kind: "runsOut", at: NOW + 1 * H + 50 * M });
  });
  test("slowing down: a fast start over an hour ago no longer counts", () => {
    expect(five(line(2 * H, 5 * M, (ago) => (ago >= H ? 70 - (60 * (ago - H)) / H : 70), NOW + 2 * H))).toEqual({ kind: "lasts" });
  });
  test("the estimate is rounded, so it holds still while time passes", () => {
    const s = line(H, 5 * M, (ago) => Math.floor(60 - (21 * ago) / H), NOW + 3 * H);
    const first = five(s);
    expect(first?.kind).toBe("runsOut");
    expect((first as { at: number }).at % (10 * M)).toBe(0);
    for (let later = 0; later <= 10 * M; later += 3) expect(five(s, NOW + later)).toEqual(first);
  });
});

describe("too little to go on", () => {
  test("no history, and less than the least span", () => {
    expect(five([{ t: NOW, v: 30, r: NOW + H }])).toEqual({ kind: "unknown" });
    expect(five(line(10 * M, M, (ago) => 40 - ago / M, NOW + 3 * H))).toEqual({ kind: "unknown" });
    expect(week(line(5 * H, 30 * M, (ago) => 40 - ago / H, NOW + 3 * D))).toEqual({ kind: "unknown" });
  });
  test("idle: no rise lasts until the reset, however full", () => {
    expect(five(line(H, 5 * M, () => 96, NOW + 4 * H))).toEqual({ kind: "lasts" });
    expect(week(line(D, 30 * M, () => 96, NOW + 5 * D))).toEqual({ kind: "lasts" });
  });
  test("a rise of one point can be rounding: no date from it", () => {
    const r = NOW + 4 * H;
    expect(five(line(H, 5 * M, (ago) => (ago > 20 * M ? 30 : 31), r))).toEqual({ kind: "lasts" });
    expect(five(line(H, 5 * M, (ago) => (ago > 20 * M ? 95 : 96), r))).toEqual({ kind: "unknown" });
  });
  test("whole percentages give about the same time as exact ones", () => {
    const exact = (ago: number) => 60 - (20 * ago) / H;
    const at = (s: Sample[]) => (five(s) as { at: number }).at;
    expect(Math.abs(at(line(H, 5 * M, (a) => Math.round(exact(a)), NOW + 3 * H)) - at(line(H, 5 * M, exact, NOW + 3 * H)))).toBeLessThanOrEqual(10 * M);
  });
});

describe("resets", () => {
  test("a later reset time starts over, also when the percentage is not lower", () => {
    const before = line(H, 5 * M, (ago) => 2 + (H - ago) / (5 * M), NOW + M).slice(0, -2);
    const after = { t: NOW, v: 20, r: NOW + 5 * H };
    expect(five([...before, after])).toEqual({ kind: "unknown" });
  });
  test("after a reset only the new readings count", () => {
    const old = line(H, 5 * M, () => 90, NOW - 20 * M).filter((s) => s.t < NOW - 20 * M);
    const fresh = line(20 * M, 5 * M, (ago) => 20 - ago / M, NOW + 4 * H + 40 * M);
    // 20 points in 20 minutes: 80 left is 80 minutes.
    expect(five([...old, ...fresh])).toEqual({ kind: "runsOut", at: NOW + 80 * M });
  });
  test("a drop without a new reset time is a reset once it lasts, and no forecast meanwhile", () => {
    const r = NOW + 4 * H;
    const s = (low: number) => line(H, M, (ago) => (ago > low ? 80 - ago / M / 4 : 10), r);
    expect(five(s(5 * M))).toEqual({ kind: "unknown" });
    expect(five(s(30 * M))).toEqual({ kind: "lasts" });
  });
  test("an idle session that writes its older numbers now and then does not spoil the pace", () => {
    const r = NOW + 3 * H;
    const s = line(H, M, (ago) => ((ago / M) % 7 === 3 ? 30 : 60 - (20 * ago) / H), r);
    expect(five(s)).toEqual({ kind: "runsOut", at: NOW + 2 * H });
  });
  test("reset times a few seconds apart are the same reset", () => {
    const s = line(H, 5 * M, (ago) => 60 - (20 * ago) / H, NOW + 3 * H).map((x, i) => ({ ...x, r: x.r! + (i % 3) }));
    expect(five(s)).toEqual({ kind: "runsOut", at: NOW + 2 * H });
  });
});

describe("gaps, old numbers, edges", () => {
  test("a gap inside the window: both ends are known, so the pace is", () => {
    const r = NOW + 3 * H;
    expect(five([{ t: NOW - 50 * M, v: 40, r }, { t: NOW, v: 60, r }])).toEqual({ kind: "runsOut", at: NOW + 100 * M });
  });
  test("a gap longer than the window leaves nothing to compare with", () => {
    const r = NOW + 3 * H;
    expect(five([{ t: NOW - 100 * M, v: 10, r }, { t: NOW - M, v: 60, r }, { t: NOW, v: 60, r }])).toEqual({ kind: "unknown" });
  });
  test("numbers that stopped updating get no forecast", () => {
    const s = line(H, 5 * M, (ago) => 60 - (20 * ago) / H, NOW + 3 * H);
    expect(five(s, NOW + 14 * M)).not.toBeNull();
    expect(five(s, NOW + 16 * M)).toBeNull();
    const w = line(D, 30 * M, (ago) => 70 - (15 * ago) / D, NOW + 3 * D);
    expect(week(w, NOW + 50 * M)).not.toBeNull();
    expect(week(w, NOW + 61 * M)).toBeNull();
  });
  test("100% is used up until the reset, also from old numbers", () => {
    expect(five([{ t: NOW, v: 100, r: NOW + H }])).toEqual({ kind: "out" });
    expect(five([{ t: NOW, v: 100, r: NOW + H }], NOW + 50 * M)).toEqual({ kind: "out" });
    expect(five([{ t: NOW, v: 100, r: NOW + H }], NOW + H)).toBeNull();
  });
  test("no reset time, or one that has passed: no forecast", () => {
    expect(five(line(H, 5 * M, (ago) => 60 - (20 * ago) / H, null))).toBeNull();
    expect(five([{ t: NOW, v: 100, r: null }])).toBeNull();
    expect(five(line(H, 5 * M, (ago) => 60 - (20 * ago) / H, NOW))).toBeNull();
  });
});

describe("the history file", () => {
  const dir = mkdtempSync(join(tmpdir(), "cc-usage-history-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  let n = 0;
  const fresh = () => join(dir, `h${n++}.json`);
  const u = (at: number, o: Partial<Usage> = {}): Usage => ({ account: "a", updatedAt: at, fiveHour: 10, sevenDay: 20, fiveHourResetsAt: NOW + 4 * H, sevenDayResetsAt: NOW + 5 * D, ...o });
  const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));

  test("collects readings into a forecast, in a private file", () => {
    const f = fresh();
    let last: Usage[] = [];
    for (let s = 0; s <= 30 * M; s += 3) last = withForecasts([u(NOW + s, { fiveHour: 10 + Math.floor(s / M) })], NOW + s, f);
    expect(last[0].fiveHourForecast).toEqual({ kind: "runsOut", at: NOW + 90 * M });
    expect(last[0].sevenDayForecast).toEqual({ kind: "unknown" });
    expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(existsSync(`${f}.tmp`)).toBe(false);
    expect(read(f).a.fiveHour.length).toBeLessThanOrEqual(31);
    expect(read(f).a.sevenDay.length).toBe(2); // unchanged: once per half hour
  });
  test("written at most once a minute, and not while nothing changes", () => {
    const f = fresh();
    withForecasts([u(NOW)], NOW, f);
    const first = readFileSync(f, "utf8");
    withForecasts([u(NOW + 59, { fiveHour: 50 })], NOW + 59, f);
    withForecasts([u(NOW + 2 * M)], NOW + 2 * M, f);
    withForecasts([u(NOW)], NOW + 4 * M, f);
    expect(readFileSync(f, "utf8")).toBe(first);
    withForecasts([u(NOW + 5 * M)], NOW + 5 * M, f);
    expect(read(f).a.fiveHour.length).toBe(2);
  });
  test("a damaged file is an empty history and is replaced", () => {
    for (const bad of ["{oops", "null", "[1,2]", '{"a":{"fiveHour":"x","sevenDay":[null,{"t":"1","v":2,"r":3}]}}', '{"a":7}']) {
      const f = fresh();
      writeFileSync(f, bad);
      expect(withForecasts([u(NOW)], NOW, f)[0].fiveHourForecast).toEqual({ kind: "unknown" });
      expect(read(f).a.fiveHour).toEqual([{ t: NOW, v: 10, r: NOW + 4 * H }]);
    }
  });
  test("a history from before a restart is used; old readings, wrong clocks and removed accounts go", () => {
    const f = fresh();
    const r = NOW + 4 * H;
    writeFileSync(f, JSON.stringify({ gone: { fiveHour: [], sevenDay: [] }, a: { fiveHour: [{ t: NOW - 3 * H, v: 1, r }, { t: NOW - 30 * M, v: 40, r }, { t: NOW + 9 * H, v: 99, r }], sevenDay: [] } }));
    expect(withForecasts([u(NOW, { fiveHour: 70 })], NOW, f)[0].fiveHourForecast).toEqual({ kind: "runsOut", at: NOW + 30 * M });
    expect(Object.keys(read(f))).toEqual(["a"]);
    expect(read(f).a.fiveHour.map((s: Sample) => s.t)).toEqual([NOW - 30 * M, NOW]);
  });
  test("bounded in count and in age", () => {
    const f = fresh();
    for (let s = 0; s <= 30 * H; s += M) withForecasts([u(NOW + s, { sevenDay: 20 + ((s / M) % 2), fiveHourResetsAt: NOW + 31 * H })], NOW + s, f);
    expect(read(f).a.sevenDay.length).toBeLessThanOrEqual(600);
    expect(read(f).a.fiveHour.every((s: Sample) => s.t >= NOW + 28 * H - M)).toBe(true);
  });
  test("a missing limit, no data, and a reset that has passed note nothing and forecast nothing", () => {
    const f = fresh();
    const [a, b] = withForecasts([u(NOW, { fiveHour: null, sevenDay: 0, sevenDayResetsAt: NOW - 5 }), u(NOW, { account: "b", updatedAt: null, fiveHour: null, sevenDay: null })], NOW, f);
    expect([a.fiveHourForecast, a.sevenDayForecast, b.fiveHourForecast, b.sevenDayForecast]).toEqual([null, null, null, null]);
    expect(existsSync(f)).toBe(false);
  });
  test("a folder that cannot be written does not stop the refresh", () => {
    const err = console.error;
    console.error = () => {};
    try {
      expect(withForecasts([u(NOW)], NOW, join(dir, "nowhere", "h.json"))[0].fiveHourForecast).toEqual({ kind: "unknown" });
    } finally {
      console.error = err;
    }
  });
});
