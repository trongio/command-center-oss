import { expect, test } from "bun:test";
import type { Usage } from "../../../src/types";
import { firstOut, forecastWords, limitsOf, usageOld, usageSentence, usedWords } from "./usage";

const NOW = 1_800_000_000_000;
const u = (o: Partial<Usage>): Usage => ({ account: "a", updatedAt: NOW / 1000 - 10, fiveHour: 18, sevenDay: 41, fiveHourResetsAt: NOW / 1000 + 600, sevenDayResetsAt: NOW / 1000 + 6000, ...o });
const none = u({ updatedAt: null, fiveHour: null, sevenDay: null, fiveHourResetsAt: null, sevenDayResetsAt: null });

test("a limit the account does not report is left out", () => {
  expect(limitsOf(u({})).map((l) => l.label)).toEqual(["Next 5 hours", "This week"]);
  expect(limitsOf(u({ fiveHour: null })).map((l) => l.id)).toEqual(["sevenDay"]);
  expect(limitsOf(u({ sevenDay: null })).map((l) => l.id)).toEqual(["fiveHour"]);
});

test("0% is a limit, not a missing one", () => {
  expect(limitsOf(u({ fiveHour: 0, sevenDay: 0 })).map((l) => l.used)).toEqual([0, 0]);
});

test("no numbers at all is no data, with or without a file", () => {
  expect(limitsOf(none)).toEqual([]);
  expect(limitsOf(u({ fiveHour: null, sevenDay: null }))).toEqual([]);
});

test("numbers from over an hour ago are old; no data is not old", () => {
  expect(usageOld(u({}), NOW)).toBe(false);
  expect(usageOld(u({ updatedAt: NOW / 1000 - 3590 }), NOW)).toBe(false);
  expect(usageOld(u({ updatedAt: NOW / 1000 - 3700 }), NOW)).toBe(true);
  expect(usageOld(u({ updatedAt: NOW / 1000 - 3700, fiveHour: null }), NOW)).toBe(true);
  expect(usageOld(none, NOW)).toBe(false);
});

test("the one-line form names the limit it is about", () => {
  expect(usedWords(u({}))).toBe("41% of week used");
  expect(usedWords(u({ sevenDay: null }))).toBe("18% of 5 hours used");
  expect(usedWords(none)).toBe("No usage data yet");
  expect(usedWords(undefined)).toBe("No usage data yet");
});

const at = (iso: string) => Date.parse(iso) / 1000;
const says = (from: string, to: string, tz: string) => forecastWords({ kind: "runsOut", at: at(to) }, Date.parse(from), tz);

test("a forecast in words, as an estimate", () => {
  expect(forecastWords(null)).toBeNull();
  expect(forecastWords({ kind: "lasts" })).toBe("Lasts until the reset at this pace");
  expect(forecastWords({ kind: "unknown" })).toBe("Not enough data yet to say when it runs out");
  expect(forecastWords({ kind: "out" })).toBe("Used up until the reset");
  expect(says("2026-12-15T09:00:00Z", "2026-12-15T14:00:00Z", "UTC")).toBe("Runs out about 14:00");
  expect(says("2026-12-15T09:00:00Z", "2026-12-16T14:00:00Z", "UTC")).toBe("Runs out tomorrow about 14:00");
  expect(says("2026-12-15T09:00:00Z", "2026-12-17T14:00:00Z", "UTC")).toBe("Runs out Thu about 14:00");
  expect(says("2026-12-15T13:58:00Z", "2026-12-15T14:00:00Z", "UTC")).toBe("Could run out any minute");
  expect(says("2026-12-15T14:05:00Z", "2026-12-15T14:00:00Z", "UTC")).toBe("Could run out any minute");
});

test("the day is the reader's calendar day, also across midnight and a clock change", () => {
  expect(says("2026-12-15T19:30:00Z", "2026-12-15T20:30:00Z", "Asia/Dubai")).toBe("Runs out tomorrow about 00:30");
  // New York: clocks go back on 1 Nov 2026 (a 25-hour day) and forward on 14 Mar 2027 (23 hours).
  expect(says("2026-11-01T04:30:00Z", "2026-11-02T04:30:00Z", "America/New_York")).toBe("Runs out about 23:30");
  expect(says("2027-03-14T05:30:00Z", "2027-03-15T04:10:00Z", "America/New_York")).toBe("Runs out tomorrow about 00:10");
});

test("the short warning names the limit that runs out first, and only when one does", () => {
  const now = Date.parse("2026-12-15T09:00:00Z");
  const week = { kind: "runsOut" as const, at: at("2026-12-17T14:00:00Z") };
  expect(firstOut(u({ fiveHourForecast: { kind: "lasts" }, sevenDayForecast: { kind: "unknown" } }), now, "UTC")).toBeNull();
  expect(firstOut(u({}), now, "UTC")).toBeNull();
  expect(firstOut(u({ fiveHourForecast: { kind: "lasts" }, sevenDayForecast: week }), now, "UTC")).toEqual({ id: "sevenDay", words: "runs out Thu ~14:00" });
  expect(firstOut(u({ fiveHourForecast: { kind: "runsOut", at: at("2026-12-15T10:30:00Z") }, sevenDayForecast: week }), now, "UTC")).toEqual({ id: "fiveHour", words: "runs out ~10:30" });
  expect(firstOut(u({ fiveHourForecast: week, sevenDayForecast: { kind: "out" } }), now, "UTC")).toEqual({ id: "sevenDay", words: "used up" });
  expect(firstOut(u({ fiveHour: null, fiveHourForecast: { kind: "out" } }), now, "UTC")).toBeNull();
});

test("the tooltip has every limit with its forecast", () => {
  expect(usageSentence(u({ fiveHourForecast: { kind: "lasts" } }), NOW, "UTC")).toBe("Next 5 hours: 18% used. Lasts until the reset at this pace. This week: 41% used");
  expect(usageSentence(none, NOW)).toBe("No usage data yet");
});
