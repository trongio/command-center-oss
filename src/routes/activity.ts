import { Hono } from "hono";
import { z } from "zod";
import { type Activity, activityOf, agentDetail } from "../activity";
import { loadConfig } from "../config";
import { demoActivity, demoAgentDetail } from "../demo-activity";
import { accountOr400, fail } from "../http";
import { DEMO, currentState } from "../state";
import { safeId, v } from "../validate";

const target = z.object({ acct: safeId, id: safeId });
const agentTarget = target.extend({ agent: z.string().regex(/^[A-Za-z0-9]{1,64}$/, "must be 1-64 letters or digits") });

/** Up to 24 sessions in one request, as `<account>:<id>` joined by commas: the ones the page is showing. */
const MAX_KEYS = 24;
const batch = z.object({
  keys: z
    .string()
    .min(1, "keys required")
    .max(MAX_KEYS * 162)
    .regex(/^[A-Za-z0-9._-]{1,80}:[A-Za-z0-9._-]{1,80}(,[A-Za-z0-9._-]{1,80}:[A-Za-z0-9._-]{1,80})*$/, "must be account:id pairs joined by commas")
    .refine((k) => k.split(",").length <= MAX_KEYS, `at most ${MAX_KEYS} sessions at once`),
});

/**
 * A session the account lists right now, by its short id or its session id (a session that runs
 * in a terminal window has only the second). Nothing the page sends becomes part of a path: the
 * conversation file is found from this listed session alone.
 */
const listed = (acct: string, id: string) => currentState().sessions.find((x) => x.account === acct && (x.id === id || x.sessionId === id));

/** Mounted on /api/sessions beside the other session routes, behind the same guard(). */
export const activity = new Hono()
  /** What several sessions are doing, keyed as asked. A session with nothing to show is null. */
  .get("/activity", v("query", batch), async (c) => {
    const keys = [...new Set(c.req.valid("query").keys.split(","))];
    const out: Record<string, Activity | null> = {};
    if (DEMO) {
      for (const k of keys) out[k] = demoActivity(k.slice(k.indexOf(":") + 1));
      return c.json({ activity: out });
    }
    const cfg = loadConfig();
    await Promise.all(
      keys.map(async (k) => {
        const at = k.indexOf(":");
        const a = cfg.accounts.find((x) => x.id === k.slice(0, at));
        const s = a && listed(a.id, k.slice(at + 1));
        out[k] = a && s ? await activityOf(a, s).catch(() => null) : null;
      }),
    );
    return c.json({ activity: out });
  })
  /** What one session is doing: the current step, its agents, its to-do list and its last steps. */
  .get("/:acct/:id/activity", v("param", target), async (c) => {
    const p = c.req.valid("param");
    if (DEMO) return c.json({ activity: demoActivity(p.id) ?? fail("unknown session", 404) });
    const a = accountOr400(loadConfig(), p.acct);
    const s = listed(p.acct, p.id) ?? fail("unknown session", 404);
    return c.json({ activity: (await activityOf(a, s)) ?? fail("This session has not written anything yet.", 404) });
  })
  /** One agent of a session, read only: its task, its current step, its last steps and the last thing it said. */
  .get("/:acct/:id/activity/agents/:agent", v("param", agentTarget), async (c) => {
    const p = c.req.valid("param");
    if (DEMO) return c.json({ detail: demoAgentDetail(p.id, p.agent) ?? fail("unknown agent", 404) });
    const a = accountOr400(loadConfig(), p.acct);
    const s = listed(p.acct, p.id) ?? fail("unknown session", 404);
    return c.json({ detail: (await agentDetail(a, s, p.agent)) ?? fail("unknown agent", 404) });
  });
