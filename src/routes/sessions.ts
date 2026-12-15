import { type Context, Hono } from "hono";
import { z } from "zod";
import { loadConfig } from "../config";
import { bgArgs, repoAt, run, startedId } from "../claude";
import { DEMO, currentState, refreshSoon } from "../state";
import { reply, replyTyped, sendText } from "../reply";
import { demoLogs } from "../demo";
import { previewNow, previewSnapshot } from "../preview";
import { accountOr400, demoAck, fail } from "../http";
import { safeId, v } from "../validate";
import { cleanTitle, setTitle, titleKey } from "../titles";
import { startFolder, trustState } from "../folders";
import { trustFile } from "../projects";
import { demoUpload, saveUpload } from "../uploads";
import { endSession, protectedReason, resolve } from "../end";
import type { LiveProcess } from "../types";

const newSession = z.object({
  repo: safeId,
  /** Empty or absent: a terminal with nothing asked yet (`claude --bg` with no prompt). */
  prompt: z.string().trim().max(20_000).optional(),
  /** An account id. Empty, absent or `repo`: the account the project is set to. */
  account: z.union([z.literal("repo"), z.literal(""), safeId]).optional(),
  name: z.union([z.literal(""), safeId]).optional(),
  /** Skip permission prompts. Only `true` does; absent means Claude asks. */
  bypass: z.boolean().optional(),
});

const target = z.object({ acct: safeId, id: safeId });

/** A background session by its short id, or one in a terminal or started by Remote Control by its session id. */
const sessionRef = z.object({ id: safeId.optional(), sessionId: safeId.optional() }).refine((r) => !!r.id !== !!r.sessionId, "give id or sessionId");

/** What the demo says about a listed session's process; never reads the machine. */
function demoLive(acct: string, ref: { id?: string; sessionId?: string }): LiveProcess {
  const st = currentState();
  const s = st.sessions.find((x) => x.account === acct && (ref.id ? x.id === ref.id : x.sessionId === ref.sessionId));
  if (!s) return { listed: false, kind: null, alive: false, pid: null, via: null, rcHost: null, blocked: null };
  return { listed: true, kind: s.kind, alive: !!s.pid, pid: s.pid ?? null, via: s.pid ? (s.via ?? (s.kind === "background" ? "background" : "terminal")) : null, rcHost: s.rcHost ?? null, blocked: protectedReason(s, st.conductor) };
}

const answer = z.object({
  key: z.string().regex(/^[1-9]$/, "must be a digit from 1 to 9"),
  question: z.string().min(1).max(500),
  label: z.string().min(1).max(500),
  /** The whole screen the answer was given on, as screenKey() in src/prompt.ts writes it. */
  screen: z.string({ error: "Nothing was pressed: this answer does not say which screen it was given on." }).min(1).max(20_000),
});

/** Text for a session's input box: printable characters, tabs and line breaks only. */
const input = z.object({
  text: z
    .string()
    .min(1, "text required")
    .max(8_000)
    .refine((t) => !/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(t), "text must not contain control characters"),
  submit: z.boolean().optional(),
});

/** The name of a pasted, dropped or chosen file. Any text: what is stored is made safe by `storedName()`. */
const fileName = z.object({ name: z.string().max(1000).default("") });

/** The longest one file may take to arrive. */
const UPLOAD_MS = 15 * 60_000;

/** Keeps the request's body, the file's bytes as they are, and answers with its path. */
async function receive(c: Context, name: string) {
  if (c.req.header("content-type") !== "application/octet-stream") fail("send the file's bytes as application/octet-stream", 415);
  // A phone's connection can go quiet for longer than Bun's 10 seconds.
  (c.env as { timeout?: (r: Request, seconds: number) => void } | undefined)?.timeout?.(c.req.raw, 60);
  const length = c.req.header("content-length") ?? "";
  const file = { name, declared: /^\d{1,15}$/.test(length) ? Number(length) : null, signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(UPLOAD_MS)]) };
  return c.json({ ok: true, path: await (DEMO ? demoUpload : saveUpload)(c.req.raw.body, file) });
}

export const sessions = new Hono()
  /** `claude --bg [--name] [--dangerously-skip-permissions] [prompt]` in the repo, as the chosen account. */
  .post("/", v("json", newSession), async (c) => {
    const b = c.req.valid("json");
    const cfg = loadConfig();
    if (DEMO) return c.json({ ...demoAck, id: null as string | null, account: b.account && b.account !== "repo" ? b.account : "personal" });
    const repo = cfg.repos.find((r) => r.name === b.repo) ?? fail("unknown repo");
    const a = accountOr400(cfg, !b.account || b.account === "repo" ? repo.account : b.account);
    const r = await run(a, bgArgs({ repo, name: b.name, bypass: b.bypass, prompt: b.prompt }), repo.path, 60_000);
    refreshSoon(800);
    const output = (r.out + r.err).trim();
    if (r.code !== 0 && (/not trusted/i.test(output) || trustState(trustFile(a), repo.path) !== "trusted")) fail(`${a.label} has not been allowed to work in ${repo.name} yet. Open it once with New, Terminal in a folder: it asks you first.`, 409);
    return c.json({ ok: r.code === 0, id: r.code === 0 ? startedId(output) : null, account: a.id, output }, r.code === 0 ? 200 : 500);
  })
  /** Every cached session preview, keyed `<account>:<session id>`. The page gets the same over SSE. */
  .get("/previews", (c) => c.json({ previews: previewSnapshot() }))
  /**
   * Continue a conversation that runs in a terminal window as a background session:
   * `claude --bg --resume <session id>` in its folder. Claude Code starts a copy when the
   * original is still running. Only sessions currently listed for the account are accepted.
   */
  .post("/:acct/continue", v("param", z.object({ acct: safeId })), v("json", z.object({ sessionId: safeId })), async (c) => {
    const { acct } = c.req.valid("param");
    const { sessionId } = c.req.valid("json");
    if (DEMO) return c.json({ ...demoAck, id: null as string | null });
    const cfg = loadConfig();
    const a = accountOr400(cfg, acct);
    const s = currentState().sessions.find((x) => x.account === acct && x.sessionId === sessionId) ?? fail("unknown session", 404);
    const at = await startFolder(cfg, s.cwd);
    if ("error" in at) fail(at.error, 409);
    const r = await run(a, bgArgs({ repo: repoAt(cfg, at.path), resume: sessionId }), at.path, 60_000);
    refreshSoon(800);
    const output = (r.out + r.err).trim();
    return c.json({ ok: r.code === 0, id: r.code === 0 ? startedId(output) : null, output }, r.code === 0 ? 200 : 500);
  })
  /** A session's process as it stands now, read fresh, before the page asks to stop it (src/end.ts). */
  .get("/:acct/process", v("param", z.object({ acct: safeId })), v("query", sessionRef), async (c) => {
    const { acct } = c.req.valid("param");
    const ref = c.req.valid("query");
    if (DEMO) return c.json(demoLive(acct, ref));
    const a = accountOr400(loadConfig(), acct);
    try {
      return c.json((await resolve(a, ref, currentState().conductor)).live);
    } catch (e) {
      fail(`Could not read the session list: ${(e as Error).message}`, 500);
    }
  })
  /**
   * Stop a session: `claude stop` for a background one, SIGTERM to its own PID for one in a terminal or
   * started by Remote Control. `force` sends SIGKILL; the page offers it only after a stop did not end it.
   */
  .post("/:acct/end", v("param", z.object({ acct: safeId })), v("json", sessionRef.extend({ force: z.boolean().optional() })), async (c) => {
    const { acct } = c.req.valid("param");
    const { force, ...ref } = c.req.valid("json");
    if (DEMO) {
      // The terminal-window session in the demo does not end on a plain stop, so the force step can be seen.
      const live = demoLive(acct, ref);
      const stubborn = !force && live.via === "terminal";
      return c.json({ ok: !stubborn && !live.blocked, alive: stubborn, output: live.blocked ?? (stubborn ? "Demo mode: it is still running." : demoAck.output) });
    }
    const a = accountOr400(loadConfig(), acct);
    const r = await endSession(a, ref, !!force, currentState().conductor);
    refreshSoon(300);
    return c.json(r);
  })
  /** One session's preview, read again if the cached one is stale and a process slot is free. */
  .get("/:acct/:id/preview", v("param", target), async (c) => {
    const p = c.req.valid("param");
    if (!DEMO) accountOr400(loadConfig(), p.acct);
    return c.json({ preview: await previewNow(p.acct, p.id) });
  })
  /**
   * Type a message into a background session without opening its terminal, and send it unless
   * `submit` is false. Only sessions listed for the account with a live process are accepted.
   */
  .post("/:acct/:id/input", v("param", target), v("json", input), async (c) => {
    const p = c.req.valid("param");
    const b = c.req.valid("json");
    if (DEMO) return c.json({ ok: true, demo: true });
    const a = accountOr400(loadConfig(), p.acct);
    const s = currentState().sessions.find((x) => x.account === p.acct && x.id === p.id && x.kind === "background") ?? fail("unknown session", 404);
    if (!s.pid) fail("This session is not running. Start it again first.", 409);
    const r = await sendText(a, p.id, b.text.replace(/\r\n?/g, "\n"), b.submit !== false);
    refreshSoon(600);
    if (!r.ok) fail(r.error, 409);
    return c.json({ ok: true });
  })
  /** Press one numbered choice in a waiting session, if its screen still shows that question (src/reply.ts). */
  .post("/:acct/:id/reply", v("param", target), v("json", answer), async (c) => {
    const p = c.req.valid("param");
    const b = c.req.valid("json");
    if (DEMO) return c.json({ ok: true, demo: true });
    const a = accountOr400(loadConfig(), p.acct);
    const s = currentState().sessions.find((x) => x.account === p.acct && x.id === p.id && x.kind === "background") ?? fail("unknown session", 404);
    if (!s.needsYou) fail("This session is not waiting for an answer.", 409);
    const r = await reply(a, p.id, b);
    refreshSoon(600);
    if (!r.ok) fail(r.error, 409);
    return c.json({ ok: true });
  })
  /**
   * Answer a waiting session's question in your own words: its "Type something" choice is picked,
   * then the text is typed and sent, if the screen still shows that question (src/reply.ts).
   */
  .post("/:acct/:id/reply-text", v("param", target), v("json", answer.extend({ text: input.shape.text.max(2_000) })), async (c) => {
    const p = c.req.valid("param");
    const b = c.req.valid("json");
    if (DEMO) return c.json({ ok: true, demo: true });
    const a = accountOr400(loadConfig(), p.acct);
    const s = currentState().sessions.find((x) => x.account === p.acct && x.id === p.id && x.kind === "background") ?? fail("unknown session", 404);
    if (!s.needsYou) fail("This session is not waiting for an answer.", 409);
    const r = await replyTyped(a, p.id, b, b.text.trim());
    refreshSoon(600);
    if (!r.ok) fail(r.error, 409);
    return c.json({ ok: true });
  })
  /**
   * Give a listed session a title, or clear it with an empty one. `auto` is the page naming a chat
   * after its first message: it never replaces a title that is already there.
   */
  .post("/:acct/:id/title", v("param", target), v("json", z.object({ title: z.string().max(200), auto: z.boolean().optional() })), (c) => {
    const p = c.req.valid("param");
    const b = c.req.valid("json");
    if (DEMO) return c.json({ ok: true, demo: true });
    accountOr400(loadConfig(), p.acct);
    const s = currentState().sessions.find((x) => x.account === p.acct && x.id === p.id) ?? fail("unknown session", 404);
    if (b.auto && !cleanTitle(b.title)) return c.json({ ok: true });
    if (setTitle(titleKey(s), b.title, b.auto)) refreshSoon(50);
    return c.json({ ok: true });
  })
  /**
   * Keep a file for a message that has no session yet (the New chat box) and answer with its path,
   * which goes into the first message. The body is the file itself; same checks as below.
   */
  .post("/file", v("query", fileName), (c) => receive(c, c.req.valid("query").name))
  /**
   * Keep a file that was pasted, dropped or picked for a session's terminal and answer with its path,
   * which the page types into the prompt. Any type, at most 50 MB (a picture 8 MB), streamed to disk.
   */
  .post("/:acct/:id/file", v("param", target), v("query", fileName), (c) => {
    const p = c.req.valid("param");
    if (!DEMO) {
      accountOr400(loadConfig(), p.acct);
      currentState().sessions.find((x) => x.account === p.acct && x.id === p.id) ?? fail("unknown session", 404);
    }
    return receive(c, c.req.valid("query").name);
  })
  .get("/:acct/:id/logs", v("param", target), async (c) => {
    const p = c.req.valid("param");
    if (DEMO) return c.json({ output: demoLogs(p.id) });
    const r = await run(accountOr400(loadConfig(), p.acct), ["logs", p.id]);
    return c.json({ output: (r.out + r.err).slice(-30000) });
  })
  /** `claude stop|respawn|rm <id>` as that account. */
  .post("/:acct/:id/:action", v("param", target.extend({ action: z.enum(["stop", "respawn", "rm"]) })), async (c) => {
    const p = c.req.valid("param");
    if (DEMO) return c.json(demoAck);
    // Before the first list is read nobody can tell which one is the main chat.
    if (p.action !== "respawn" && !currentState().updatedAt) fail("Command Center is still starting. Try again in a moment.", 409);
    const s = currentState().sessions.find((x) => x.account === p.acct && x.id === p.id);
    const no = p.action !== "respawn" && s ? protectedReason(s, currentState().conductor) : null;
    if (no) fail(no, 409);
    const r = await run(accountOr400(loadConfig(), p.acct), [p.action, p.id]);
    refreshSoon(500);
    return c.json({ ok: r.code === 0, output: (r.out + r.err).trim() });
  });
