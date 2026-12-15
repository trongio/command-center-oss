import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { closeSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, rmSync, symlinkSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activityOf, agentDetail, clean, describe as say, locate, modelName, nowOf, parseLines, readTail } from "./activity";
import type { Account } from "./config";

// ---------- building conversation lines ----------
let clock = Date.parse("2026-01-05T10:00:00Z");
const tick = () => new Date((clock += 1000)).toISOString();
const line = (o: object) => JSON.stringify({ timestamp: tick(), ...o });
const use = (id: string, name: string, input: object = {}) => ({ type: "tool_use", id, name, input });
const assistant = (content: object[], more: object = {}) => line({ type: "assistant", message: { role: "assistant", model: "claude-opus-5-5", content, ...more } });
const result = (id: string, error = false, more: object = {}) => line({ type: "user", message: { role: "user", content: [{ tool_use_id: id, type: "tool_result", content: "ok", is_error: error }] }, ...more });
const human = (text: string) => line({ type: "user", message: { role: "user", content: text }, origin: { kind: "human" } });
const noise = (n = 400) => `{"type":"data-flow-records","records":"${"x".repeat(n)}"}`;
const doc = (...lines: string[]) => lines.join("\n") + "\n";

describe("clean", () => {
  test("drops control characters, escapes and direction overrides", () => {
    expect(clean("a\x1b[31mb\x00c\u202edcba\u2066", 80)).toBe("a [31mb c dcba");
    expect(clean("  two\n\nlines\t here ", 80)).toBe("two lines here");
  });
  test("cuts long text and takes only strings", () => {
    expect(clean("x".repeat(500), 20)).toHaveLength(20);
    expect(clean("x".repeat(500), 20).endsWith("…")).toBe(true);
    expect(clean({ toString: () => "<b>" }, 20)).toBe("");
    expect(clean(42, 20)).toBe("");
  });
});

describe("describe", () => {
  test("says each tool in plain words", () => {
    expect(say("Bash", { command: "bun test src/checkout" }).label).toBe("Running: bun test src/checkout");
    expect(say("Edit", { file_path: "/work/shop/src/x.ts" }, "/work/shop").label).toBe("Editing src/x.ts");
    expect(say("Read", { file_path: "/somewhere/else/deep/notes.md" }, "/work/shop").label).toBe("Reading deep/notes.md");
    expect(say("WebSearch", { query: "bun sqlite wal" }).label).toBe("Searching the web: bun sqlite wal");
    expect(say("WebFetch", { url: "https://example.org/a/b?c=1" }).label).toBe("Reading a web page: example.org");
    expect(say("Agent", { description: "Review the change", run_in_background: "true" }).label).toBe("Starting an agent: Review the change");
    expect(say("Task", { description: "Review the change" }).label).toBe("Waiting for an agent: Review the change");
    expect(say("mcp__playwright__browser_click", {}).label).toBe("Using the browser: click");
    expect(say("SomethingNew", {}).label).toBe("Using SomethingNew");
  });
  test("a hostile command is one short line of text", () => {
    const l = say("Bash", { command: `echo hi\n\x1b]0;title\x07 && ${"y".repeat(900)}` }).label;
    expect(l.length).toBeLessThanOrEqual(120);
    expect(l).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);
  });
  test("odd input does not throw", () => {
    expect(say("Bash", null).label).toBe("Running");
    expect(say("Read", { file_path: 7 }).label).toBe("Reading a file");
    expect(say("AskUserQuestion", { questions: "no" }).kind).toBe("ask");
  });
});

describe("modelName", () => {
  test("reads model ids and short names", () => {
    expect(modelName("claude-opus-5-5")).toBe("Opus 5.5");
    expect(modelName("claude-sonnet-5")).toBe("Sonnet 5");
    expect(modelName("haiku")).toBe("Haiku");
    expect(modelName(undefined)).toBeNull();
  });
});

describe("parseLines", () => {
  test("pairs tool calls with their results", () => {
    const p = parseLines(doc(human("fix it"), assistant([use("t1", "Read", { file_path: "/w/a.ts" })]), result("t1"), assistant([use("t2", "Bash", { command: "bun test" })])), "/w");
    expect(p.calls.map((c) => [c.label, c.done])).toEqual([
      ["Reading a.ts", true],
      ["Running: bun test", false],
    ]);
    expect(nowOf(p, { alive: true })).toMatchObject({ kind: "working", label: "Running: bun test" });
    expect(p.prompt?.text).toBe("fix it");
  });
  test("a failed result marks the step failed", () => {
    const p = parseLines(doc(assistant([use("t1", "Bash", { command: "false" })]), result("t1", true)));
    expect(p.calls[0]).toMatchObject({ done: true, failed: true });
    expect(p.failedCalls).toEqual(["t1"]);
  });
  test("several open reads are said as one", () => {
    const p = parseLines(doc(assistant([use("a", "Read", { file_path: "/w/1" }), use("b", "Read", { file_path: "/w/2" }), use("c", "Read", { file_path: "/w/3" })])));
    expect(nowOf(p, { alive: true }).label).toBe("Reading 3 files");
  });
  test("mixed open steps name the first and count the rest", () => {
    const p = parseLines(doc(assistant([use("a", "Bash", { command: "ls" }), use("b", "Read", { file_path: "/w/2" })])));
    expect(nowOf(p, { alive: true }).label).toBe("Running: ls, and 1 more");
  });
  test("a half line at the start and a cut line at the end are skipped", () => {
    const whole = doc(assistant([use("t1", "Bash", { command: "one" })]), result("t1"), assistant([use("t2", "Bash", { command: "two" })]));
    const cut = whole.slice(40) + '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t3","na';
    const p = parseLines(cut);
    expect(p.calls.map((c) => c.id)).toEqual(["t2"]);
  });
  test("a result whose call is outside the tail is ignored", () => {
    const p = parseLines(doc(result("gone"), assistant([{ type: "text", text: "All done." }], { stop_reason: "end_turn" })));
    expect(p.calls).toEqual([]);
    expect(nowOf(p, { alive: true })).toMatchObject({ kind: "idle" });
  });
  test("the end of a turn closes whatever was open", () => {
    const p = parseLines(doc(assistant([use("t1", "Bash", { command: "sleep 9" })]), line({ type: "system", subtype: "turn_duration", durationMs: 5 })));
    expect(p.calls[0].done).toBe(true);
    expect(nowOf(p, { alive: true }).kind).toBe("idle");
  });
  test("thinking between steps, idle after the turn, not running without a process", () => {
    const mid = parseLines(doc(human("go"), assistant([use("t1", "Read", { file_path: "/w/a" })]), result("t1")));
    expect(nowOf(mid, { alive: true }).kind).toBe("thinking");
    expect(nowOf(mid, { alive: true, busy: false }).kind).toBe("idle");
    expect(nowOf(mid, { alive: false })).toMatchObject({ kind: "ended", label: "Not running" });
  });
  test("a question waits for the owner", () => {
    const p = parseLines(doc(assistant([use("q", "AskUserQuestion", { questions: [{ question: "Ship it today?", options: [] }] })])));
    expect(nowOf(p, { alive: true })).toMatchObject({ kind: "waiting", label: "Waiting for you: Ship it today?" });
  });
  test("a permission prompt waits on the open step", () => {
    const p = parseLines(doc(assistant([use("t1", "Bash", { command: "rm -rf build" })])));
    expect(nowOf(p, { alive: true, needsYou: true })).toMatchObject({ kind: "waiting", label: "Waiting for you to allow: Running: rm -rf build" });
  });
  test("idle with agents still working says so", () => {
    const p = parseLines(doc(assistant([{ type: "text", text: "Started two agents." }], { stop_reason: "end_turn" })));
    expect(nowOf(p, { alive: true, agentsWorking: 2 })).toMatchObject({ kind: "working", label: "Waiting for its 2 agents to finish" });
  });
  test("the last message each way, one line each", () => {
    const p = parseLines(doc(human("first"), human("  second\nwith more  "), assistant([{ type: "text", text: "\n## **Done**\nDetails follow" }])));
    expect(p.prompt?.text).toBe("second with more");
    expect(p.said?.text).toBe("Done");
  });
  test("machine messages are not the owner's prompt", () => {
    const p = parseLines(
      doc(
        human("real one"),
        line({ type: "user", message: { role: "user", content: "<task-notification>\n<task-id>abc123</task-id>\n<status>failed</status>\n</task-notification>" }, origin: { kind: "task-notification" } }),
        line({ type: "user", message: { role: "user", content: "[Image: original 10x10]" }, isMeta: true }),
        line({ type: "user", message: { role: "user", content: "<bash-input>ls</bash-input>" } }),
      ),
    );
    expect(p.prompt?.text).toBe("real one");
    expect(p.ended).toEqual({ abc123: "failed" });
  });
  test("a slash command and pasted text read short", () => {
    expect(parseLines(doc(human("<command-name>/compact</command-name><command-args></command-args>"))).prompt?.text).toBe("/compact");
    expect(parseLines(doc(human('look <pasted_content id="1">\nSECRET\n</pasted_content> here'))).prompt?.text).toBe("look (pasted text) here");
  });
  test("todo list: the latest TodoWrite wins", () => {
    const p = parseLines(
      doc(
        assistant([use("a", "TodoWrite", { todos: [{ content: "one", status: "pending" }] })]),
        result("a"),
        assistant([use("b", "TodoWrite", { todos: [{ content: "one", status: "completed" }, { content: "two", status: "in_progress" }, { content: "three", status: "pending" }] })]),
        result("b"),
      ),
    );
    expect(p.todos).toEqual([
      { text: "one", state: "done" },
      { text: "two", state: "doing" },
      { text: "three", state: "todo" },
    ]);
  });
  test("todo list from task tools", () => {
    const p = parseLines(
      doc(
        assistant([use("a", "TaskCreate", { subject: "Write tests" })]),
        result("a", false, { toolUseResult: { task: { id: "7" } } }),
        assistant([use("b", "TaskCreate", { subject: "Ship" })]),
        line({ type: "user", message: { role: "user", content: [{ tool_use_id: "b", type: "tool_result", content: "Task #8 created" }] } }),
        assistant([use("c", "TaskUpdate", { taskId: "7", status: "completed" })]),
        result("c"),
        assistant([use("d", "TaskUpdate", { taskId: 8, status: "in_progress" })]),
      ),
    );
    expect(p.todos).toEqual([
      { text: "Write tests", state: "done" },
      { text: "Ship", state: "doing" },
    ]);
  });
  test("memory tidy-ups and continued conversations are marked", () => {
    const p = parseLines(doc(line({ type: "system", subtype: "compact_boundary", content: "Conversation compacted" }), line({ type: "user", isCompactSummary: true, message: { role: "user", content: "This session is being continued from a previous conversation" } }), human("carry on")));
    expect(p.marks.map((m) => m.kind)).toEqual(["compacted", "continued"]);
    expect(p.prompt?.text).toBe("carry on");
  });
  test("request records and broken lines are skipped", () => {
    const blob = JSON.stringify({ type: "api-request-blob", message: { role: "assistant", content: [use("ghost", "Bash", { command: "never ran" })] } });
    const p = parseLines(doc(noise(), blob, "{not json", "", "null", "[1,2]", assistant([use("t1", "Bash", { command: "real" })])));
    expect(p.calls.map((c) => c.label)).toEqual(["Running: real"]);
  });
  test("a line too long to parse still pairs its result and keeps its call", () => {
    const big = "A".repeat(400_000);
    const hugeResult = JSON.stringify({ type: "user", message: { role: "user", content: [{ tool_use_id: "t1", type: "tool_result", content: big }] }, timestamp: tick() });
    const hugeCall = JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t2", name: "Write", input: { file_path: "/w/big.txt", content: big } }] }, timestamp: tick() });
    const p = parseLines(doc(assistant([use("t1", "Bash", { command: "cat big" })]), hugeResult, hugeCall), "/w");
    expect(p.calls.map((c) => [c.label, c.done])).toEqual([
      ["Running: cat big", true],
      ["Writing big.txt", false],
    ]);
  });
  test("the same call seen twice is one step", () => {
    const a = assistant([use("t1", "Bash", { command: "once" })]);
    expect(parseLines(doc(a, a)).calls).toHaveLength(1);
  });
});

// ---------- files ----------
describe("files", () => {
  let home: string;
  let acct: Account;
  const sid = "11111111-2222-3333-4444-555555555555";
  const cwd = "/work/my shop.v2";
  let dir: string;

  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), "cc-activity-"));
    acct = { id: "t", label: "T", configDir: home } as Account;
    dir = join(home, "projects", "-work-my-shop-v2");
    mkdirSync(join(dir, sid, "subagents"), { recursive: true });
    writeFileSync(
      join(dir, `${sid}.jsonl`),
      doc(
        human("build the thing"),
        assistant([use("ag1", "Agent", { description: "Write the tests", run_in_background: true })]),
        result("ag1", false, { toolUseResult: { isAsync: true, status: "async_launched", agentId: "aaa111" } }),
        assistant([use("ag2", "Agent", { description: "Old one" })]),
        result("ag2", true),
        assistant([use("t9", "Bash", { command: "bun run build" })]),
      ),
    );
    const sub = join(dir, sid, "subagents");
    writeFileSync(join(sub, "agent-aaa111.meta.json"), JSON.stringify({ agentType: "implementer", description: "Write the tests", toolUseId: "ag1", requestShape: "background", model: "sonnet" }));
    writeFileSync(join(sub, "agent-aaa111.jsonl"), doc(line({ type: "user", isSidechain: true, message: { role: "user", content: "Write tests for the cart.\nReport back." } }), assistant([{ type: "text", text: "On it." }, use("s1", "Edit", { file_path: `${cwd}/src/cart.test.ts` })])));
    writeFileSync(join(sub, "agent-bbb222.meta.json"), JSON.stringify({ agentType: "Explore", description: "Old one", toolUseId: "ag2", requestShape: "foreground", finished: true, parentAgentId: "aaa111" }));
    writeFileSync(join(sub, "agent-bbb222.jsonl"), doc(assistant([{ type: "text", text: "Could not do it." }])));
    writeFileSync(join(sub, "agent-ccc333.jsonl"), doc(assistant([{ type: "text", text: "no meta file" }])));
    writeFileSync(join(home, "secret.jsonl"), doc(human("must never be read")));
  });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  test("readTail drops the cut first line and reads only the end", async () => {
    const f = join(home, "tail.txt");
    writeFileSync(f, "first line\nsecond line\nthird line\n");
    expect((await readTail(f, 18))?.text).toBe("third line\n");
    expect((await readTail(f, 1000))?.text).toBe("first line\nsecond line\nthird line\n");
    expect((await readTail(f, 15, "start"))?.text).toBe("first line");
    expect(await readTail(join(home, "nope"), 10)).toBeNull();
    expect(await readTail(home, 10)).toBeNull();
  });

  test("a huge file costs only its tail", async () => {
    const f = join(home, "huge.jsonl");
    const fd = openSync(f, "w");
    ftruncateSync(fd, 3 * 1024 * 1024 * 1024); // 3 GB of holes: no disk used
    const end = doc(noise(2000), assistant([use("t1", "Bash", { command: "at the very end" })]));
    writeSync(fd, end, 3 * 1024 * 1024 * 1024);
    closeSync(fd);
    const before = process.memoryUsage().rss;
    const t0 = performance.now();
    const t = await readTail(f, 1024 * 1024);
    const ms = performance.now() - t0;
    expect(t!.size).toBeGreaterThan(3 * 1024 * 1024 * 1024);
    expect(t!.text.length).toBeLessThanOrEqual(1024 * 1024);
    expect(parseLines(t!.text).calls.map((c) => c.label)).toEqual(["Running: at the very end"]);
    expect(ms).toBeLessThan(500);
    expect(process.memoryUsage().rss - before).toBeLessThan(64 * 1024 * 1024);
  });

  test("finds the file from the folder and the session id", async () => {
    const w = await locate(acct, { sessionId: sid, cwd });
    expect(w?.file).toBe(join(dir, `${sid}.jsonl`));
  });
  test("finds a session that was started in another folder", async () => {
    expect((await locate(acct, { sessionId: sid, cwd: "/work/elsewhere" }))?.file).toBe(join(dir, `${sid}.jsonl`));
  });
  test("ids that are not ids find nothing", async () => {
    for (const bad of ["..", "../secret", "a/b", ".", "", "x".repeat(81), "../../secret"]) expect(await locate(acct, { sessionId: bad, cwd })).toBeNull();
    expect(await locate(acct, { cwd })).toBeNull();
  });
  test("a link that leaves the projects folder is refused", async () => {
    const out = "99999999-0000-0000-0000-000000000000";
    writeFileSync(join(home, "outside.jsonl"), doc(human("outside")));
    symlinkSync(join(home, "outside.jsonl"), join(dir, `${out}.jsonl`));
    expect(await locate(acct, { sessionId: out, cwd })).toBeNull();
    expect(await activityOf(acct, { sessionId: out, cwd, pid: 1 })).toBeNull();
  });

  test("activity: now, agents with their step, and what failed", async () => {
    const a = (await activityOf(acct, { sessionId: sid, cwd, pid: 1, status: "busy" }))!;
    expect(a.now).toMatchObject({ kind: "working", label: "Running: bun run build" });
    expect(a.prompt?.text).toBe("build the thing");
    expect(a.working).toBe(1);
    const [w, old] = a.agents;
    expect(w).toMatchObject({ id: "aaa111", name: "Write the tests", type: "implementer", model: "Sonnet", background: true, status: "working", step: "Editing src/cart.test.ts", parent: null });
    expect(old).toMatchObject({ id: "bbb222", status: "failed", background: false, parent: "aaa111", step: null });
    expect(a.agents).toHaveLength(2);
    expect(a.feed.map((s) => s.state)).toEqual(["done", "failed", "running"]);
  });
  test("without a process nothing is working", async () => {
    const a = (await activityOf(acct, { sessionId: sid, cwd }))!;
    expect(a.now.kind).toBe("ended");
    expect(a.agents.find((x) => x.id === "aaa111")?.status).toBe("stopped");
    expect(a.working).toBe(0);
  });
  test("one agent: its task, its steps, read only", async () => {
    const d = (await agentDetail(acct, { sessionId: sid, cwd, pid: 1 }, "aaa111"))!;
    expect(d.task).toBe("Write tests for the cart.\nReport back.");
    expect(d.now).toMatchObject({ kind: "working", label: "Editing src/cart.test.ts" });
    expect(d.said?.text).toBe("On it.");
    expect(d.feed).toHaveLength(1);
  });
  test("agent ids that are not ids, or have no files, find nothing", async () => {
    for (const bad of ["../aaa111", "..", "aaa111/../bbb222", "nope", "ccc333", ""]) expect(await agentDetail(acct, { sessionId: sid, cwd, pid: 1 }, bad)).toBeNull();
  });
  test("an agent file that links outside is refused", async () => {
    const sub = join(dir, sid, "subagents");
    writeFileSync(join(sub, "agent-ddd444.meta.json"), JSON.stringify({ description: "linked" }));
    symlinkSync(join(home, "secret.jsonl"), join(sub, "agent-ddd444.jsonl"));
    expect(await agentDetail(acct, { sessionId: sid, cwd, pid: 1 }, "ddd444")).toBeNull();
  });
});
