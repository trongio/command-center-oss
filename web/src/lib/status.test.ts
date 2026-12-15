import { expect, test } from "bun:test";
import type { Session } from "../../../src/types";
import { earlierNotices, liveActivity, tally, tallyWords } from "./status";

const s = (o: Partial<Session>): Session => ({ account: "a", kind: "background", cwd: "/x", startedAt: 0, needsYou: false, ...o }) as Session;

test("every session lands in exactly one list", () => {
  const list = [s({ needsYou: true, state: "blocked" }), s({ state: "working" }), s({ status: "busy" }), s({ state: "done" }), s({ state: "failed" }), s({ state: "stopped" }), s({})];
  const t = tally(list);
  expect([t.waiting.length, t.working.length, t.finished.length, t.failed.length, t.idle.length]).toEqual([1, 2, 1, 1, 2]);
  expect(t.waiting.length + t.working.length + t.finished.length + t.failed.length + t.idle.length).toBe(list.length);
});

test("a waiting session is never also counted as working or finished", () => {
  const t = tally([s({ needsYou: true, state: "done", status: "busy" })]);
  expect([t.waiting.length, t.working.length, t.finished.length]).toEqual([1, 0, 0]);
  expect(tallyWords(t)).toBe("1 waiting");
});

test("a notice is dropped once its session is listed, waiting or not", () => {
  const now = 1_000_000;
  const ev = (sessionId: string, at = now - 1000) => ({ at, account: "a", event: "Notification", sessionId });
  const sessions = [s({ sessionId: "blocked", needsYou: true }), s({ sessionId: "moved-on", state: "working" })];
  expect(earlierNotices([ev("blocked"), ev("moved-on"), ev("elsewhere")], sessions, now).map((e) => e.sessionId)).toEqual(["elsewhere"]);
  expect(earlierNotices([ev("elsewhere", now - 11 * 60_000)], sessions, now)).toEqual([]);
});

test("a notice from a folder where a session is working is dropped", () => {
  const now = 1_000_000;
  const ev = (cwd: string) => ({ at: now - 1000, account: "a", event: "Notification", sessionId: "gone", cwd });
  const sessions = [s({ cwd: "/busy", state: "working" }), s({ cwd: "/quiet", state: "done" })];
  expect(earlierNotices([ev("/busy"), ev("/quiet"), ev("/other")], sessions, now).map((e) => e.cwd)).toEqual(["/other", "/quiet"]);
});

test("activity drops a waiting notice once nothing there is waiting", () => {
  const ev = (event: string, cwd: string, sessionId?: string) => ({ at: 1, account: "a", event, cwd, sessionId });
  const sessions = [s({ cwd: "/asks", sessionId: "q", needsYou: true }), s({ cwd: "/works", sessionId: "w", state: "working" })];
  const kept = liveActivity([ev("Notification", "/asks", "q"), ev("Notification", "/works", "w"), ev("Notification", "/gone"), ev("Stop", "/works", "w")], sessions);
  expect(kept.map((e) => `${e.event} ${e.cwd}`)).toEqual(["Notification /asks", "Stop /works"]);
});
