import { describe, expect, test } from "bun:test";
import type { AgentInfo } from "../../../src/activity";
import { activityKeyOf, agentTree, agentsWord, justEnded } from "./activity";

const agent = (id: string, parent: string | null = null, more: Partial<AgentInfo> = {}): AgentInfo => ({ id, name: id, type: null, model: null, background: true, status: "working", startedAt: 1, endedAt: null, step: null, parent, ...more });

describe("agentTree", () => {
  test("an agent started by another sits under it", () => {
    const t = agentTree([agent("a"), agent("b", "a"), agent("c", "b"), agent("d")]);
    expect(t.map((x) => [x.a.id, x.depth])).toEqual([
      ["a", 0],
      ["b", 1],
      ["c", 2],
      ["d", 0],
    ]);
  });
  test("a parent that is not shown leaves the agent at the top", () => {
    expect(agentTree([agent("b", "gone")]).map((x) => x.depth)).toEqual([0]);
  });
  test("parents that point at each other still show every agent once", () => {
    const t = agentTree([agent("a", "b"), agent("b", "a"), agent("c", "c")]);
    expect(t.map((x) => x.a.id).sort()).toEqual(["a", "b", "c"]);
  });
});

describe("words", () => {
  test("one agent, several agents", () => {
    expect(agentsWord(1)).toBe("1 agent");
    expect(agentsWord(3)).toBe("3 agents");
  });
  test("an agent counts as just ended for a short while", () => {
    const now = 1_000_000;
    expect(justEnded(agent("a", null, { status: "done", endedAt: now - 5_000 }), now)).toBe(true);
    expect(justEnded(agent("a", null, { status: "failed", endedAt: now - 120_000 }), now)).toBe(false);
    expect(justEnded(agent("a"), now)).toBe(false);
  });
  test("a session in a terminal window is asked for by its session id", () => {
    expect(activityKeyOf({ account: "work", id: "ab12", sessionId: "long" } as never)).toBe("work:ab12");
    expect(activityKeyOf({ account: "work", sessionId: "long" } as never)).toBe("work:long");
    expect(activityKeyOf({ account: "work" } as never)).toBeNull();
  });
});
