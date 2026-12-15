import { homedir } from "node:os";
import { Hono } from "hono";
import { z } from "zod";
import { bgArgs, repoAt, run, startedId } from "../claude";
import { type Config, loadConfig } from "../config";
import { demoConv, demoHistory, demoTranscript } from "../demo-history";
import { startFolder } from "../folders";
import { type World, findConv, listHistory, placeOf, transcriptPage } from "../history";
import { hiddenKeys, setHidden } from "../history-store";
import { accountOr400, demoAck, fail } from "../http";
import { DEMO, currentState, refreshSoon } from "../state";
import { setTitle, titleOf } from "../titles";
import { safeId, v } from "../validate";

const flag = z.enum(["0", "1"]).optional();
const listQuery = z.object({
  scope: z.enum(["all", "home", "project", "other"]).optional(),
  /** With `scope=project`: one configured project, by name. */
  repo: safeId.optional(),
  q: z.string().max(200).optional(),
  automated: flag,
  hidden: flag,
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
});
const target = z.object({ acct: safeId, id: safeId });

/** The accounts, the projects and what Command Center itself knows about conversations. */
function world(cfg: Config): World {
  const live = new Map<string, string>();
  for (const s of currentState().sessions) if (s.kind === "background" && s.id && s.pid && s.sessionId) live.set(`${s.account}:${s.sessionId}`, s.id);
  return {
    accounts: cfg.accounts,
    repos: cfg.repos,
    home: homedir(),
    titleOf: (key) => titleOf({ account: key.slice(0, key.indexOf(":")), sessionId: key.slice(key.indexOf(":") + 1) }),
    hidden: hiddenKeys(),
    live,
  };
}

/** Mounted on /api/history, behind guard(). The page names a conversation by account and session id only. */
export const history = new Hono()
  /** Past conversations of every account, newest first. */
  .get("/", v("query", listQuery), async (c) => {
    const q = c.req.valid("query");
    const query = { scope: q.scope, repo: q.repo, q: q.q, automated: q.automated === "1", hidden: q.hidden === "1", limit: q.limit, offset: q.offset };
    if (DEMO) return c.json(demoHistory(query));
    return c.json(await listHistory(world(loadConfig()), query));
  })
  /** One page of a conversation for the reader, backwards from `before` (a byte position), or from its end. */
  .get("/:acct/:id/transcript", v("param", target), v("query", z.object({ before: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional() })), async (c) => {
    const p = c.req.valid("param");
    const { before } = c.req.valid("query");
    if (DEMO) return c.json(demoTranscript(p.id, before) ?? fail("unknown conversation", 404));
    const a = accountOr400(loadConfig(), p.acct);
    const found = (await findConv(a, p.id)) ?? fail("unknown conversation", 404);
    return c.json((await transcriptPage(a, found.entry, found.meta.cwd, before)) ?? fail("That conversation could not be read.", 404));
  })
  /**
   * Carry a past conversation on: `claude --bg --resume <session id>` in the folder it ran in, as
   * the account it belongs to. One that is already open in a background session answers with that
   * session. The folder comes from the conversation file and must still pass the folder rules.
   */
  .post("/:acct/:id/continue", v("param", target), v("json", z.object({ bypass: z.boolean().optional() })), async (c) => {
    const p = c.req.valid("param");
    const b = c.req.valid("json");
    if (DEMO) return c.json({ ...demoAck, id: demoConv(p.id)?.live ?? null, account: p.acct });
    const cfg = loadConfig();
    const a = accountOr400(cfg, p.acct);
    const found = (await findConv(a, p.id)) ?? fail("unknown conversation", 404);
    const open = currentState().sessions.find((s) => s.account === a.id && s.sessionId === p.id && s.kind === "background" && s.id && s.pid);
    if (open) return c.json({ ok: true, id: open.id ?? null, account: a.id, output: "This conversation is already open." });
    const folder = placeOf(found.meta.cwd, found.entry.slug, { repos: cfg.repos, home: homedir() }).folder ?? fail("The folder this conversation ran in is not known, so it cannot be continued from here.", 409);
    // Claude Code trusts the home folder only for a session someone is watching, so `--bg` would refuse.
    if (folder === homedir()) fail("This chat ran in your home folder. Claude Code only continues those in a terminal window you are watching, so it cannot be started from here. Start a new chat that picks it up, or run claude --resume in your home folder.", 409);
    const at = await startFolder(cfg, folder);
    if ("error" in at) fail(`${at.error} Continue this one from a terminal window instead.`, 409);
    const r = await run(a, bgArgs({ repo: repoAt(cfg, at.path), resume: p.id, bypass: b.bypass }), at.path, 60_000);
    refreshSoon(800);
    const output = (r.out + r.err).trim();
    return c.json({ ok: r.code === 0, id: r.code === 0 ? startedId(output) : null, account: a.id, output });
  })
  /** A display title for a past conversation, kept in Command Center's own titles file. Empty clears it. */
  .post("/:acct/:id/title", v("param", target), v("json", z.object({ title: z.string().max(200) })), async (c) => {
    const p = c.req.valid("param");
    const { title } = c.req.valid("json");
    if (DEMO) return c.json({ ok: true, demo: true });
    (await findConv(accountOr400(loadConfig(), p.acct), p.id)) ?? fail("unknown conversation", 404);
    if (setTitle(`${p.acct}:${p.id}`, title)) refreshSoon(50);
    return c.json({ ok: true, demo: false });
  })
  /** Hide a conversation from the list, or show it again. The file itself is never touched. */
  .post("/:acct/:id/hidden", v("param", target), v("json", z.object({ hidden: z.boolean() })), async (c) => {
    const p = c.req.valid("param");
    const { hidden } = c.req.valid("json");
    if (DEMO) return c.json({ ok: true, demo: true });
    (await findConv(accountOr400(loadConfig(), p.acct), p.id)) ?? fail("unknown conversation", 404);
    setHidden(`${p.acct}:${p.id}`, hidden);
    return c.json({ ok: true, demo: false });
  });
