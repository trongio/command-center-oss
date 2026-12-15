import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Account } from "./config";
import { TAIL_BYTES, type World, block, findConv, isAutomated, isTempSlug, listHistory, metaOf, parseTranscript, placeOf, scanAccount, titleFromMessage, transcriptPage } from "./history";
import { hiddenKeys, noteFolder, recentFolders, setHidden } from "./history-store";

// ---------- lines as Claude Code writes them ----------
let clock = Date.parse("2026-03-02T09:00:00Z");
const tick = () => new Date((clock += 60_000)).toISOString();
const user = (content: unknown, more: object = {}) => JSON.stringify({ parentUuid: null, isSidechain: false, promptId: "p", type: "user", message: { role: "user", content }, uuid: "u", timestamp: tick(), entrypoint: "cli", cwd: "/home/dev", ...more });
const said = (text: string) => JSON.stringify({ parentUuid: "u", isSidechain: false, message: { model: "claude-opus-5-5", id: "m", type: "message", role: "assistant", content: [{ type: "text", text }] }, type: "assistant", timestamp: tick() });
const tool = (name: string, input: object) => JSON.stringify({ parentUuid: "u", isSidechain: false, message: { model: "claude-opus-5-5", id: "m", type: "message", role: "assistant", content: [{ type: "tool_use", id: "t1", name, input }] }, type: "assistant", timestamp: tick() });
const result = () => user([{ tool_use_id: "t1", type: "tool_result", content: "ok" }]);
const turnEnd = (messageCount: number) => JSON.stringify({ parentUuid: "u", isSidechain: false, type: "system", subtype: "turn_duration", durationMs: 10, messageCount, timestamp: tick() });
const doc = (...lines: string[]) => lines.join("\n") + "\n";
const meta = (text: string, slug = "-home-dev") => metaOf(slug, text, text, true, text.length);

describe("titles", () => {
  test("a title from the first message: first line that says something, marks and picture paths dropped, cut at 80", () => {
    expect(titleFromMessage("\n\n## Why does **this** `stutter`?\nmore")).toBe("Why does this stutter?");
    expect(titleFromMessage("/home/dev/.config/command-center/uploads/ab12.png /tmp/x.jpeg what is on this picture")).toBe("what is on this picture");
    expect(titleFromMessage("x".repeat(300))).toHaveLength(80);
    expect(titleFromMessage("a\x1b[31m\x07b")).toBe("a [31m b");
    expect(titleFromMessage("")).toBe("");
  });
  test("Claude Code's own titles win over the first message: custom, then generated", () => {
    const base = [user("Help me move the photo library"), said("Sure.")];
    expect(meta(doc(...base)).title).toBe("Help me move the photo library");
    expect(meta(doc(...base, '{"type":"ai-title","aiTitle":"Move photo library","sessionId":"s"}')).title).toBe("Move photo library");
    expect(meta(doc(...base, '{"type":"ai-title","aiTitle":"Old","sessionId":"s"}', '{"type":"custom-title","customTitle":"Photos 2026","sessionId":"s"}', '{"type":"ai-title","aiTitle":"Newer","sessionId":"s"}')).title).toBe("Photos 2026");
    expect(meta(doc('{"type":"agent-name","agentName":"media","sessionId":"s"}', user("<command-name>/clear</command-name>"), result())).title).toBe("media");
  });
  test("slash commands and machine text are not the first message", () => {
    const m = meta(doc(user("<command-name>/model</command-name>"), user("<local-command-stdout>ok</local-command-stdout>"), user("<task-notification>x</task-notification>"), user([{ type: "text", text: "The real question" }, { type: "image", source: {} }]), said("An answer\nwith two lines")));
    expect(m.first).toBe("The real question");
    expect(m.title).toBe("The real question");
    expect(m.last).toBe("An answer with two lines");
  });
  test("text is cleaned on the way out", () => {
    const m = meta(doc(user("one\u0007two\u001b[2J <b>bold</b>"), said("fine")));
    expect(m.first).toBe("one two [2J <b>bold</b>");
  });
});

describe("one file's row", () => {
  test("times, the folder and the message count Claude Code noted", () => {
    const text = doc(user("first"), said("a"), tool("Bash", { command: "ls" }), result(), said("b"), turnEnd(9), user("second"), said("c"));
    const m = meta(text);
    expect(m.cwd).toBe("/home/dev");
    expect(m.messages).toBe(11);
    expect(m.approx).toBe(false);
    expect(m.lastAt).toBeGreaterThan(m.startedAt);
    expect(m.last).toBe("c");
  });
  test("without a noted count a whole file is counted and a large one estimated", () => {
    const text = doc(user("first"), said("a"), tool("Read", { file_path: "/x" }), result());
    expect(meta(text).messages).toBe(4);
    const big = metaOf("-home-dev", text, text, false, text.length * 10);
    expect(big.approx).toBe(true);
    expect(big.messages).toBe(40);
  });
  test("a folder in the file is believed only when the file sits in that folder's own directory", () => {
    const text = doc(user("hello", { cwd: "/etc" }), said("hi"));
    expect(meta(text, "-home-dev").cwd).toBeNull();
    expect(meta(text, "-etc").cwd).toBe("/etc");
    expect(meta(doc(user("hello", { cwd: "/home/dev/my_app.v2" }), said("hi")), "-home-dev-my-app-v2").cwd).toBe("/home/dev/my_app.v2");
  });
  test("a line that is not JSON or far too long is skipped", () => {
    const text = doc("{broken", user("x".repeat(400_000)), user("short one"), said("ok"));
    expect(meta(text).first).toBe("short one");
  });
});

describe("automated runs", () => {
  test("claude -p and the SDK are marked by their entrypoint", () => {
    expect(isAutomated("-home-dev", user("Summarize this", { entrypoint: "sdk-cli", promptSource: "sdk" }))).toBe(true);
    expect(isAutomated("-home-dev", user("Summarize this", { entrypoint: "sdk-ts" }))).toBe(true);
    expect(isAutomated("-home-dev", user("hello"))).toBe(false);
    expect(isAutomated("-home-dev", user("hello", { entrypoint: "claude-desktop" }))).toBe(false);
    expect(isAutomated("-home-dev", JSON.stringify({ type: "user", promptSource: "sdk" }))).toBe(true);
    expect(meta(doc(user("Summarize this", { entrypoint: "sdk-cli" }), said("ok"))).automated).toBe(true);
  });
  test("anything filed under a temp dir is automated, whatever it says", () => {
    for (const slug of ["-tmp", "-tmp-claude-1000-x", "-private-tmp-run", "-var-folders-ab-T"]) expect(isTempSlug(slug)).toBe(true);
    for (const slug of ["-home-dev", "-home-dev-tmp", "-home-dev-tmpl"]) expect(isTempSlug(slug)).toBe(false);
    expect(isAutomated("-tmp", user("hello"))).toBe(true);
  });
});

describe("the reader", () => {
  test("owner and Claude messages, tool calls as steps, results and thinking left out", () => {
    const msgs = parseTranscript(doc(user("Fix the test"), said("Looking."), tool("Bash", { command: "bun test" }), result(), tool("Edit", { file_path: "/home/dev/app/src/x.ts" }), result(), said("Done."), user("thanks"), '{"type":"ai-title","aiTitle":"x"}'), "/home/dev/app");
    expect(msgs.map((m) => m.role)).toEqual(["you", "claude", "you"]);
    expect(msgs[1].text).toBe("Looking.\n\nDone.");
    expect(msgs[1].steps).toEqual(["Running: bun test", "Editing src/x.ts"]);
    expect(msgs[2].text).toBe("thanks");
  });
  test("text keeps its lines and loses control characters and direction overrides", () => {
    const rlo = String.fromCharCode(0x202e);
    expect(block(`a\r\nb\x1b[31m${rlo}c\n\n\n\nd\x00`)).toBe("a\nb[31mc\n\nd");
    expect(block("x".repeat(10_000))).toHaveLength(6000);
    expect(block(12)).toBe("");
    const msgs = parseTranscript(doc(user("<script>alert(1)</script> is text"), said("**bold** stays as typed")));
    // Text that starts like a tag is what the machine adds; it is left out, never shown as markup.
    expect(msgs.map((m) => `${m.role}:${m.text}`)).toEqual(["claude:**bold** stays as typed"]);
    expect(parseTranscript(doc(user("see <b>this</b>")))[0].text).toBe("see <b>this</b>");
  });
  test("a summary by Claude Code shows as a note", () => {
    const msgs = parseTranscript(doc(user("a"), user("summary text", { isCompactSummary: true }), said("b")));
    expect(msgs.map((m) => m.role)).toEqual(["you", "note", "claude"]);
  });
});

// ---------- files on disk ----------
let root: string;
let acct: Account;
let other: Account;
let world: World;
const ID = "11111111-2222-3333-4444-555555555555";
const BIG = "99999999-2222-3333-4444-555555555555";

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "cc-history-"));
  acct = { id: "one", label: "One", configDir: join(root, "one") };
  other = { id: "two", label: "Two", configDir: join(root, "two") };
  const p = (a: Account, slug: string) => {
    const d = join(a.configDir!, "projects", slug);
    mkdirSync(d, { recursive: true });
    return d;
  };
  writeFileSync(join(p(acct, "-home-dev"), `${ID}.jsonl`), doc(user("Why does the film stutter?"), said("Let me look."), turnEnd(2)));
  writeFileSync(join(p(acct, "-home-dev"), "empty-one.jsonl"), doc('{"type":"mode","mode":"default"}', '{"type":"ai-title","aiTitle":"Nothing here"}'));
  writeFileSync(join(p(acct, "-home-dev"), "notes.txt"), "not a conversation");
  writeFileSync(join(p(acct, "-home-dev-code-shop"), "shop-1.jsonl"), doc(user("Add a reorder button", { cwd: "/home/dev/code/shop" }), said("On it."), turnEnd(2)));
  writeFileSync(join(p(acct, "-home-dev-code-shop"), "run-1.jsonl"), doc(user("Summarize the diff", { cwd: "/home/dev/code/shop", entrypoint: "sdk-cli" }), said("Short."), turnEnd(2)));
  writeFileSync(join(p(acct, "-tmp"), "tmp-1.jsonl"), doc(user("Write a reply", { cwd: "/tmp", entrypoint: "sdk-cli" }), said("Here."), turnEnd(2)));
  writeFileSync(join(p(other, "-home-dev-dotfiles"), "dots-1.jsonl"), doc(user("One prompt for both shells", { cwd: "/home/dev/dotfiles" }), said("Both read one file now."), turnEnd(2)));
  // A long conversation: the reader has to page through it.
  const many: string[] = [];
  for (let i = 0; i < 400; i++) many.push(user(`question ${i}`), tool("Bash", { command: `step ${i} ${"x".repeat(2000)}` }), result(), said(`answer ${i}`));
  writeFileSync(join(p(other, "-home-dev"), `${BIG}.jsonl`), doc(...many, turnEnd(1600)));
  // Things that must never be followed: a linked folder and a linked file.
  mkdirSync(join(root, "elsewhere"));
  writeFileSync(join(root, "elsewhere", "secret.jsonl"), doc(user("outside"), said("outside")));
  symlinkSync(join(root, "elsewhere"), join(acct.configDir!, "projects", "-home-dev-linked"));
  symlinkSync(join(root, "elsewhere", "secret.jsonl"), join(acct.configDir!, "projects", "-home-dev", "linked-file.jsonl"));
  world = { accounts: [acct, other], repos: [{ name: "shop", path: "/home/dev/code/shop", account: "one", remoteControl: false }], home: "/home/dev" };
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("the list", () => {
  test("every account's conversations, newest first, without automated runs, stubs, links or other files", async () => {
    const l = await listHistory(world);
    expect(l.items.map((c) => c.id).sort()).toEqual([ID, BIG, "dots-1", "shop-1"].sort());
    expect(l.counts).toEqual({ all: 4, home: 2, other: 1, projects: { shop: 1 } });
    expect([...l.items].sort((a, b) => b.lastAt - a.lastAt).map((c) => c.id)).toEqual(l.items.map((c) => c.id));
    const home = l.items.find((c) => c.id === ID)!;
    expect(home).toMatchObject({ account: "one", title: "Why does the film stutter?", where: "Home", scope: "home", folder: "/home/dev", messages: 2, automated: false, hidden: false, named: false, live: null });
    expect(l.items.find((c) => c.id === "shop-1")).toMatchObject({ scope: "project", repo: "shop", where: "shop" });
    expect(l.items.find((c) => c.id === "dots-1")).toMatchObject({ scope: "other", where: "~/dotfiles", account: "two" });
  });
  test("automated runs only when asked for", async () => {
    const l = await listHistory(world, { automated: true });
    expect(l.items.filter((c) => c.automated).map((c) => c.id).sort()).toEqual(["run-1", "tmp-1"]);
    expect((await scanAccount(acct, false)).some((e) => e.slug === "-tmp")).toBe(false);
  });
  test("scope, search, titles given here, hidden ones and paging", async () => {
    expect((await listHistory(world, { scope: "home" })).items.map((c) => c.id).sort()).toEqual([ID, BIG].sort());
    expect((await listHistory(world, { scope: "project", repo: "shop" })).total).toBe(1);
    expect((await listHistory(world, { scope: "project", repo: "nope" })).total).toBe(0);
    expect((await listHistory(world, { q: "FILM stutter" })).items.map((c) => c.id)).toEqual([ID]);
    expect((await listHistory(world, { q: "both shells one file" })).items.map((c) => c.id)).toEqual(["dots-1"]);
    expect((await listHistory(world, { q: "no such words" })).total).toBe(0);
    const w = { ...world, titleOf: (k: string) => (k === `one:${ID}` ? "Film night" : undefined), hidden: new Set(["two:dots-1"]), live: new Map([[`one:${ID}`, "ab12cd34"]]) };
    const l = await listHistory(w);
    expect(l.items.find((c) => c.id === ID)).toMatchObject({ title: "Film night", named: true, live: "ab12cd34" });
    expect(l.items.some((c) => c.id === "dots-1")).toBe(false);
    expect((await listHistory(w, { hidden: true })).items.find((c) => c.id === "dots-1")?.hidden).toBe(true);
    const page = await listHistory(world, { limit: 1, offset: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(4);
  });
  test("a conversation is found by account and id, never across accounts or through a link", async () => {
    expect((await findConv(acct, ID))?.entry.slug).toBe("-home-dev");
    expect(await findConv(other, ID)).toBeNull();
    expect((await findConv(acct, "tmp-1"))?.meta.automated).toBe(true);
    for (const bad of ["linked-file", "secret", "../elsewhere/secret", "..", ".hidden", "notes"]) expect(await findConv(acct, bad)).toBeNull();
  });
  test("where a conversation belongs", () => {
    const w = { home: "/home/dev", repos: world.repos };
    expect(placeOf(null, "-home-dev", w)).toMatchObject({ folder: "/home/dev", scope: "home" });
    expect(placeOf(null, "-home-dev-code-shop", w)).toMatchObject({ folder: "/home/dev/code/shop", scope: "project", repo: "shop" });
    expect(placeOf(null, "-srv-x", w)).toMatchObject({ folder: null, scope: "other" });
    expect(placeOf("/home/dev/code/shop/.claude/worktrees/a1", "x", w)).toMatchObject({ scope: "project", repo: "shop", where: "shop/.claude/worktrees/a1" });
  });
});

describe("paging through a file", () => {
  test("a small conversation comes whole", async () => {
    const found = (await findConv(acct, ID))!;
    const page = (await transcriptPage(acct, found.entry, found.meta.cwd))!;
    expect(page.prev).toBeNull();
    expect(page.messages.map((m) => `${m.role}:${m.text}`)).toEqual(["you:Why does the film stutter?", "claude:Let me look."]);
  });
  test("a long one comes from the end, page by page, with every message exactly once", async () => {
    const found = (await findConv(other, BIG))!;
    expect(found.entry.size).toBeGreaterThan(TAIL_BYTES * 3);
    expect(found.meta.messages).toBe(1600);
    const seen: string[] = [];
    let before: number | undefined;
    let pages = 0;
    for (;;) {
      const page = (await transcriptPage(other, found.entry, found.meta.cwd, before))!;
      pages++;
      seen.unshift(...page.messages.filter((m) => m.role === "you").map((m) => m.text));
      if (pages === 1) expect(page.messages.at(-1)?.text).toBe("answer 399");
      if (page.prev == null) break;
      expect(page.prev).toBeLessThan(before ?? page.size);
      before = page.prev;
    }
    expect(pages).toBeGreaterThan(2);
    expect(seen).toEqual(Array.from({ length: 400 }, (_, i) => `question ${i}`));
  });
  test("a file that is not there, or sits behind a link, is not read", async () => {
    expect(await transcriptPage(acct, { id: "nope", slug: "-home-dev" }, null)).toBeNull();
    expect(await transcriptPage(acct, { id: "linked-file", slug: "-home-dev" }, null)).toBeNull();
    expect(await transcriptPage(acct, { id: "secret", slug: "-home-dev-linked" }, null)).toBeNull();
    expect(await transcriptPage(acct, { id: "secret", slug: "../elsewhere" }, null)).toBeNull();
  });
});

describe("what Command Center remembers", () => {
  test("hidden conversations and recent folders, in its own file", () => {
    const file = join(root, "history.json");
    setHidden("one:a", true, file);
    setHidden("one:b", true, file);
    setHidden("one:a", true, file);
    setHidden("one:b", false, file);
    expect([...hiddenKeys(file)]).toEqual(["one:a"]);
    noteFolder("/home/dev/a", "one", file, 1);
    noteFolder("/home/dev/b", "two", file, 2);
    noteFolder("/home/dev/a", "two", file, 3);
    expect(recentFolders(file)).toEqual([{ path: "/home/dev/a", account: "two", at: 3 }, { path: "/home/dev/b", account: "two", at: 2 }]);
    for (let i = 0; i < 30; i++) noteFolder(`/home/dev/n${i}`, "one", file, 10 + i);
    expect(recentFolders(file)).toHaveLength(12);
    expect([...hiddenKeys(file)]).toEqual(["one:a"]);
  });
});
