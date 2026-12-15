import { describe, expect, test } from "bun:test";
import type { LiveProcess } from "../../../src/types";
import { endPlan, forceAsk, rcStopAsk } from "./end";

const live = (o: Partial<LiveProcess>): LiveProcess => ({ listed: true, kind: "background", alive: true, pid: 4242, via: "background", rcHost: null, blocked: null, ...o });

describe("endPlan: the confirm flow", () => {
  test("a running background session asks first and names it", () => {
    const p = endPlan("invoice-pdf", live({}), true);
    expect(p.step).toBe("confirm");
    if (p.step !== "confirm") return;
    expect(p.ask.title).toBe("Stop invoice-pdf?");
    expect(p.ask.action).toBe("Stop session");
    expect(p.ask.danger).toBe(true);
    expect(p.ask.body).toContain("4242");
  });
  test("a Remote Control session says the host and its other sessions keep running", () => {
    const p = endPlan("tts-d0", live({ kind: "interactive", via: "remote-control", rcHost: "tts", pid: 9081 }), false);
    expect(p.step === "confirm" && p.ask.body).toContain("Remote Control started for tts");
    expect(p.step === "confirm" && p.ask.body).toContain("keep running");
  });
  test("a terminal window session says the window stays", () => {
    const p = endPlan("edge-9f", live({ kind: "interactive", via: "terminal" }), false);
    expect(p.step === "confirm" && p.ask.body).toContain("terminal window");
  });
  test("the live state wins over the card: no process means remove, not stop", () => {
    const p = endPlan("shop sf-418", live({ alive: false, pid: null, via: null }), true);
    expect(p.step).toBe("gone");
    expect(p.step === "gone" && p.remove?.action).toBe("Remove");
  });
  test("an interactive session with no process is not offered removal", () => {
    const p = endPlan("x", live({ kind: "interactive", alive: false, pid: null, via: null }), false);
    expect(p).toEqual({ step: "gone", message: "x has no running process.", remove: null });
  });
  test("a session that is no longer listed", () => {
    expect(endPlan("x", live({ listed: false, alive: false }), true).step).toBe("gone");
  });
  test("the main chat is blocked before anything is asked", () => {
    expect(endPlan("conductor", live({ blocked: "This is the main chat." }), true)).toEqual({ step: "blocked", message: "This is the main chat." });
  });
});

test("force kill names the process and is a danger action", () => {
  const a = forceAsk("tts-d0", 9081);
  expect(a.action).toBe("Force kill");
  expect(a.body).toContain("9081");
  expect(a.danger).toBe(true);
});

test("stopping Remote Control says it ends every session it started", () => {
  expect(rcStopAsk("tts", 3).body).toContain("all 3 sessions");
  expect(rcStopAsk("tts", 1).title).toBe("Stop Remote Control for tts?");
});
